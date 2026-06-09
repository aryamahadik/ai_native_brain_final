"""R10 — Synthesize + R11 — NLI ground-gate.

Hybrid synthesis: Mistral-Medium writes a query-aware detective briefing in flowing
prose (structured markdown sections, @timestamps, F#/E# on every claim). Mandatory
evidence anchors + full dossier constrain the LLM. Falls back to deterministic
expanded prose if the LLM output is too short or missing citations.
"""
import re

from .. import config, verifier
from . import llm, detective as detective_mod, viz as viz_mod

from .reasoner_prompt import SYSTEM as _SYSTEM   # the verbatim ATMOSPHOR read-path reasoner prompt

_Ruled_SYSTEM = (
    "Given grounded hypotheses already assessed, write brief ruled_out explanations. "
    "Use ONLY provided hypothesis text — do not invent. Reply ONLY JSON: "
    '{"ruled_out": [{"hypothesis": "...", "why": "..."}]}'
)


def _premise_for(ref, pack, kg):
    ep = (pack.get("event_premise") or {}).get(ref)
    if ep:
        return ep
    nid = pack["ref_to_id"].get(ref)
    if not nid:
        return ""
    cands = []
    if kg.is_signal(nid):
        s = kg.signals.get(nid, {})
        cands.append((s.get("normalized_text") or "").strip())
        cands.append((s.get("embed_text") or "").strip())
    cands.append(kg.label(nid))
    for f in pack["facts"]:
        if f["ref"] == ref and f.get("quote"):
            cands.append(str(f["quote"]).strip())
            break
    parts = []
    for c in sorted([c for c in cands if c], key=len, reverse=True):
        if any(c.lower() in p.lower() for p in parts):
            continue
        parts.append(c)
    return " ".join(parts)[:1000]


def _downgrade(conf):
    return {"high": "medium", "medium": "low", "low": "low"}.get(conf, "low")


def _nli_gate_chain(chain, pack, kg):
    valid = set(pack["ref_to_id"]) | set(pack.get("event_premise") or {})
    out, checked, entailed = [], 0, 0
    for c in chain:
        ref = c.get("cite")
        claim = str(c.get("claim", "")).strip()
        if not claim:
            continue
        ok, score = None, None
        if ref in valid:
            checked += 1
            score = round(verifier.entailment_score(_premise_for(ref, pack, kg), claim), 3)
            ok = score >= config.ANSWER_NLI_ENTAIL_MIN
            entailed += int(ok)
        out.append({"claim": claim, "cite": ref if ref in valid else None,
                    "node_id": pack["ref_to_id"].get(ref), "entailed": ok, "nli_score": score,
                    "timestamp": detective_mod.build_ref_time_map(pack).get(ref)})
    pass_rate = round(entailed / checked, 2) if checked else None
    return out, checked, entailed, pass_rate


def _narrative_quality_ok(text, pack, query):
    """Reject ONLY output that is too short or essentially un-grounded — then we fall back to the
    deterministic narrative. The investigator prompt is ADAPTIVE (Part 1/13): we do NOT require any
    fixed section header (e.g. '## What happened'), nor a minimum E-cite count (a sparse-telemetry
    incident legitimately cites no E#), nor half the anchors (it buckets unrelated records as
    background). We only require it to be substantive and grounded by a few citations."""
    if not text or len(text) < config.SYNTH_NARRATIVE_MIN_CHARS:
        return False
    cites = len(re.findall(r"\((?:F|E)\d+\)", text))
    return cites >= 3   # ≥3 grounded citations → trust the model's raw prose; else fall back


def _ruled_out_llm(ruled, primary_statement):
    if not ruled or not llm.have_keys():
        return [{"hypothesis": h.get("statement", ""), "why": h.get("rationale", "")}
                for h in ruled]
    user = (
        f"Primary (confirmed): {primary_statement}\n\n"
        "Rule out these alternatives:\n"
        + "\n".join(f"- {h.get('id')}: {h.get('statement')} ({h.get('assessment')})"
                    for h in ruled)
        + "\nJSON:"
    )
    out = llm.complete_safe(user, model=config.READ_ROUTER_MODEL, system=_Ruled_SYSTEM,
                            json_mode=True, max_tokens=400, default=None)
    if isinstance(out, dict) and out.get("ruled_out"):
        return out["ruled_out"]
    return [{"hypothesis": h.get("statement", ""), "why": h.get("rationale", "")}
            for h in ruled]


def synthesize(kg, query, r8, debate_out, stage_digests=None, bound=None, agent_out=None,
               on_reasoning=None):
    pack = r8["evidence_pack"]
    primary = next((h for h in r8["hypotheses"] if h["id"] == r8["primary"]),
                   r8["hypotheses"][0] if r8["hypotheses"] else None)
    if primary is None:
        rc = "Inconclusive — no hypotheses could be formed from the evidence."
        return {"root_cause": rc, "confidence": "low", "narrative": rc, "evidence_chain": [],
                "ruled_out": [], "missing_data": debate_out.get("missing_data", ""),
                "counter_evidence": debate_out.get("counter_evidence", []), "caveat": None,
                "grounding": {"checked": 0, "entailed": 0, "pass_rate": None}}

    ruled = [h for h in r8["hypotheses"] if h is not primary]
    root_cause = str(primary.get("statement", "")).strip() or "Inconclusive."
    fallback_narrative = detective_mod.build_expanded_narrative(pack, query, root_cause)
    fallback_chain = detective_mod.build_evidence_chain_from_pack(pack, query=query)

    narrative = fallback_narrative
    raw_chain = fallback_chain
    ruled_out = _ruled_out_llm(ruled, root_cause)
    synth_reasoning = ""        # gpt-oss live reasoning (the REAL chain-of-thought) — captured below
    evidence_payload = ""       # the ONE consolidated payload actually sent to the model

    if llm.have_keys():
        dossier = detective_mod.build_dossier(
            kg, query, pack, bound or {}, r8, debate_out,
            agent_out=agent_out, stage_digests=stage_digests,
        )
        anchors = detective_mod.build_mandatory_anchors(pack, query)
        tel = detective_mod._telemetry_prose(pack)  # noqa: SLF001 — shared formatter
        # GROUNDED chart menu — the real charts available for THIS investigation (data is
        # pre-computed by viz.py; the model only chooses WHICH + WHERE, never the data).
        menu = viz_mod.chart_menu(kg, query, pack, bound or {},
                                  r8.get("hypotheses"), pack.get("event_scan"))
        menu_text = ("\n".join(f"  [[CHART:{m['ref']}]] — {m['desc']}" for m in menu)
                     if menu else "  (no charts available for this question)")
        user = (
            f"USER QUESTION: {query}\n\n"
            f"GROUNDED RECORDS (cite the relevant ones by their (F#) ref; bucket unrelated "
            f"clusters as background per your instructions — do NOT force every one in):\n"
            f"{anchors}\n\n"
            f"TELEMETRY SUMMARY:\n{tel or '(none)'}\n\n"
            f"PRIMARY HYPOTHESIS: {root_cause}\n"
            f"RULE OUT: {', '.join(h['id'] for h in ruled) or 'none'}\n\n"
            f"FULL DOSSIER:\n{dossier}\n\n"
            f"VISUAL MENU — GROUNDED charts you MAY place (their data is REAL + pre-computed; you do "
            f"NOT author chart data). Where a chart genuinely helps the reader understand a point, put "
            f"its marker ON ITS OWN LINE right AFTER the paragraph it supports. Use ONLY these refs, "
            f"never invent a chart, and place one only when it adds understanding (skip if the prose is "
            f"already clear):\n{menu_text}\n\n"
            f"Write your investigation NOW — markdown prose (NO JSON), exactly per your system "
            f"instructions. Cite (F#)/(E#) from the evidence; readable UTC datetimes only; and place "
            f"[[CHART:ref]] markers from the menu where a visual aids understanding."
        )
        evidence_payload = user    # store the exact consolidated payload BEFORE it goes to the LLM
        _rbuf = []
        def _capture(delta):
            _rbuf.append(delta)
            if on_reasoning:
                try:
                    on_reasoning("".join(_rbuf))   # forward FULL accumulated reasoning (live CoT)
                except Exception:
                    pass
        # RAW PROSE — the model writes its investigation as markdown (json_mode=False), exactly per
        # the verbatim system prompt. NO JSON envelope. The model produces ONLY the narrative;
        # root_cause / evidence_chain / ruled_out stay DETERMINISTIC (from the pack above) so
        # grounding + confidence stay reproducible and the rendered text is the model's RAW output.
        # FINAL cited answer — Kimi K2.6 with max reasoning (thinking:true, set provider-side in
        # llm._body). Same verbatim system prompt, same evidence payload, same temp — model swap only.
        # reasoning_effort stays for the env-override path back to gpt-oss (kimi ignores it).
        out = llm.complete_stream(user, model=config.FINAL_MODEL, system=_SYSTEM,
                                  json_mode=False, max_tokens=config.SYNTH_MAX_TOKENS,
                                  temperature=config.SYNTH_TEMP, reasoning_effort="high",
                                  on_reasoning=_capture, default=None)
        synth_reasoning = "".join(_rbuf).strip()
        cand = out.strip() if isinstance(out, str) else ""
        if cand and _narrative_quality_ok(cand, pack, query):
            narrative = cand

    narrative = detective_mod.polish_narrative_cites(narrative, pack)

    chain, checked, entailed, pass_rate = _nli_gate_chain(raw_chain, pack, kg)

    # The model states its confidence per the verbatim prompt (Part 4 — it applies the inferred-
    # trigger / temporal-conflict caps in its own reasoning). Use the MODEL's stated label so the
    # badge matches the prose; fall back to the deterministic debate confidence if none is found.
    _mc = re.search(r"confidence[\s\S]{0,80}?\b(high|medium|low)\b", narrative, re.I)
    confidence = _mc.group(1).lower() if _mc else debate_out["confidence"]
    rc_score = 0.0
    if root_cause:
        all_facts = pack.get("facts") or []
        event_facts = pack.get("event_facts") or []
        rc_refs = [f["ref"] for f in all_facts[:14]] + [e["ref"] for e in event_facts[:8]]
        for ref in rc_refs:
            prem = _premise_for(ref, pack, kg)
            if prem:
                rc_score = max(rc_score, verifier.entailment_score(prem, root_cause))

    rc_grounded = rc_score >= config.ANSWER_NLI_ENTAIL_MIN
    caveat = None
    if pass_rate is not None and pass_rate < config.ANSWER_GROUNDING_DOWNGRADE:
        # Surface weak chain grounding as a CAVEAT, but DON'T override the model's stated confidence.
        # The badge must reflect the AI's OWN label (the verbatim prompt has it apply the inferred-
        # trigger / temporal caps in its own reasoning — it already says "medium" precisely because it
        # saw the inferred deploy). The deterministic chain also deliberately mixes in contrastive /
        # ruled-out items, so a low chain pass_rate ≠ a weak conclusion. A deterministic medium→low
        # downgrade here re-introduced the run-to-run confidence flip (rc_score wobbles 0.39↔0.56 with
        # the temp-0.73 root-cause wording). The medium ceiling below + investigate_all's high→medium
        # cap keep a causal claim from EVER over-stating as "high" — that's the firewall that matters.
        caveat = "Grounding is weak — several claims could not be verified against their sources."
    if root_cause and not rc_grounded and confidence == "high":
        confidence = "medium"
        caveat = (caveat + " " if caveat else "") + \
            "The root-cause statement is not directly entailed by a cited source."

    return {
        "root_cause": root_cause,
        "confidence": confidence,
        "narrative": narrative,
        "evidence_chain": chain,
        "ruled_out": ruled_out,
        "missing_data": debate_out["missing_data"],
        "counter_evidence": debate_out["counter_evidence"],
        "caveat": caveat,
        "grounding": {"checked": checked, "entailed": entailed, "pass_rate": pass_rate,
                      "root_cause_entailed": rc_grounded, "root_cause_score": round(rc_score, 3)},
        "reasoning": synth_reasoning,
        "evidence_payload": evidence_payload,
    }
