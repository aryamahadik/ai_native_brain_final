"""R10 — Synthesize + R11 — NLI ground-gate.

Hybrid synthesis: Mistral-Medium writes a query-aware detective briefing in flowing
prose (structured markdown sections, @timestamps, F#/E# on every claim). Mandatory
evidence anchors + full dossier constrain the LLM. Falls back to deterministic
expanded prose if the LLM output is too short or missing citations.
"""
import re

from .. import config, verifier
from . import llm, detective as detective_mod, viz as viz_mod, casefile

from .reasoner_prompt import SYSTEM as _SYSTEM   # the verbatim ATMOSPHOR read-path reasoner prompt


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
    rows, pairs = [], []
    tmap = detective_mod.build_ref_time_map(pack)
    for c in chain:
        ref = c.get("cite")
        claim = str(c.get("claim", "")).strip()
        if not claim:
            continue
        gate = ref in valid
        rows.append((claim, ref if gate else None, gate))
        if gate:
            pairs.append((_premise_for(ref, pack, kg), claim))
    scores = verifier.entailment_scores(pairs)        # Phase 4: ONE batched pass
    si = 0
    for claim, ref, gate in rows:
        ok, score = None, None
        if gate:
            checked += 1
            score = round(scores[si], 3)
            si += 1
            ok = score >= config.ANSWER_NLI_ENTAIL_MIN
            entailed += int(ok)
        out.append({"claim": claim, "cite": ref,
                    "node_id": pack["ref_to_id"].get(ref), "entailed": ok, "nli_score": score,
                    "timestamp": tmap.get(ref)})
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


# Phase 1 (One Brain): the old _ruled_out_llm — a separate evidence-free LLM call that
# fabricated verification claims ("Investigation confirmed the flag is correctly set") and
# could contradict the final prose — is DELETED. The ruled-out panel now derives
# deterministically from R8's grounded per-hypothesis ledger via casefile.derive_ruled_out
# (statement + evidence_against refs + rationale, labeled per doctrine 10.9).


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
    # R8's statement is the PRE-narrative hypothesis — used to brief the model and as the
    # last-resort verdict fallback. The shipped root_cause is derived from the FINAL
    # narrative below (One Brain: the verdict widgets/memory must match the prose).
    r8_statement = str(primary.get("statement", "")).strip() or "Inconclusive."
    root_cause = r8_statement
    verdict_source = "hypothesis"
    fallback_narrative = detective_mod.build_expanded_narrative(pack, query, root_cause)
    fallback_chain = detective_mod.build_evidence_chain_from_pack(pack, query=query)

    narrative = fallback_narrative
    raw_chain = fallback_chain
    trailer = None
    ruled_out = casefile.derive_ruled_out(r8["hypotheses"], r8.get("primary"))
    synth_reasoning = ""        # gpt-oss live reasoning (the REAL chain-of-thought) — captured below
    evidence_payload = ""       # the ONE consolidated payload actually sent to the model

    synth_status = "no_llm"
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
            # Phase 2 measure-then-write: M-lines are EXACT DB counts measured from the
            # trigger-derived window AFTER reasoning — cite them verbatim like E-lines.
            + (("MEASURED COUNTS (M-lines — exact, receipt-backed; window: "
                + str((pack.get('measure_window') or {}).get('source', '')) + "):\n"
                + "\n".join(pack.get('measured') or []) + "\n\n")
               if pack.get('measured') else "")
            +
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
            f"[[CHART:ref]] markers from the menu where a visual aids understanding.\n\n"
            # The reader explicitly wants the what-came-before picture whenever it exists —
            # surface doctrine 14.1 as a standing expectation (packaging, not doctrine change).
            f"PRIOR-CONTEXT EXPECTATION: if any grounded records PREDATE the incident window "
            f"(earlier signals, background quality/process/fulfillment issues), include the "
            f"doctrine's brief prior-context element as its OWN clearly-titled section (e.g. "
            f"'Prior context') — descriptive only, never in the causal chain, per your "
            f"instructions. Omit it ONLY when no pre-incident records exist in the evidence.\n\n"
            # Phase 1 (One Brain): machine PACKAGING of the model's own conclusions, appended AFTER
            # the prose so widgets/memory consume the SAME verdict + record classification the reader
            # sees. This is harness output formatting — the doctrine system prompt is untouched.
            f"FINALLY — after your complete investigation, append EXACTLY ONE fenced block labeled "
            f"`casefile` containing ONLY this JSON (it is machine packaging of YOUR OWN text above; "
            f"introduce NOTHING new in it; it is stripped before display):\n"
            f"```casefile\n"
            f'{{"verdict": "<your final verdict, one or two sentences, copied faithfully from your '
            f'answer above>", "confidence": "<high|medium|low — the same label you stated>", '
            f'"ref_classes": {{"F1": "causal", "E1": "impact"}}}}\n'
            f"```\n"
            f"ref_classes is REQUIRED and must be NON-EMPTY: one entry for EVERY (F#)/(E#) ref you "
            f"cited above (plain keys like \"F3\"/\"E2\"), each value EXACTLY one of these five "
            f"strings: \"causal\" (part of the cause→effect account) | \"background\" (context, not "
            f"causal) | \"pre_trigger\" (predates the trigger; the trigger cannot explain it) | "
            f"\"falsifier\" (cited in what-could-break-this) | \"impact\" (telemetry/impact "
            f"measurement)."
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
        raw_out = out.strip() if isinstance(out, str) else ""
        # Phase 1: split the machine trailer off the prose BEFORE the quality gate — the
        # reader never sees it; the contract consumes it.
        cand, trailer = casefile.parse_trailer(raw_out)
        if cand and _narrative_quality_ok(cand, pack, query):
            narrative = cand
            synth_status = "ok"
        else:
            trailer = None              # never trust a trailer from rejected prose
            import re as _re2
            synth_status = ("empty" if not cand else
                            f"gate_failed:len={len(cand)},"
                            f"cites={len(_re2.findall(r'[(](?:F|E)[0-9]+[)]', cand))}")
            print(f"[synth] model narrative REJECTED → deterministic fallback "
                  f"({synth_status}; reasoning_chars={len(synth_reasoning)})", flush=True)

    narrative = detective_mod.polish_narrative_cites(narrative, pack)

    # ── One Brain: the shipped verdict comes from the FINAL narrative ──────────────
    # Priority: the model's own trailer verdict → the narrative's opening verdict
    # (answer-first doctrine) → R8's statement (deterministic-fallback runs only).
    _tv = casefile.strip_md((trailer or {}).get("verdict") or "")
    if len(_tv) >= 30:
        root_cause, verdict_source = _tv[:500], "trailer"
    elif narrative is not fallback_narrative:
        _nv = casefile.extract_verdict(narrative)
        if len(_nv) >= 30:
            root_cause, verdict_source = _nv, "narrative"

    chain, checked, entailed, pass_rate = _nli_gate_chain(raw_chain, pack, kg)

    # ── Narrative-level NLI (the gate finally checks the text users READ) ─────────
    valid_refs = set(pack["ref_to_id"]) | set(pack.get("event_premise") or {})
    nar_checked = nar_entailed = 0
    nar_pass = None
    if narrative is not fallback_narrative:
        nar_pairs = [( _premise_for(ref, pack, kg), sent)
                     for sent, ref in casefile.cited_sentences(narrative, valid_refs)]
        nar_pairs = [(p, s) for p, s in nar_pairs if p]
        nar_checked = len(nar_pairs)
        for sc_ in verifier.entailment_scores(nar_pairs):   # Phase 4: batched
            if sc_ >= config.ANSWER_NLI_ENTAIL_MIN:
                nar_entailed += 1
        nar_pass = round(nar_entailed / nar_checked, 2) if nar_checked else None

    # The model states its confidence per the verbatim prompt. Trailer label first (it is the
    # model's own statement, machine-readable), then the prose regex, then debate fallback.
    _tc = str((trailer or {}).get("confidence", "")).strip().lower()
    if _tc in ("high", "medium", "low"):
        confidence = _tc
    else:
        _mc = re.search(r"confidence[\s\S]{0,80}?\b(high|medium|low)\b", narrative, re.I)
        confidence = _mc.group(1).lower() if _mc else debate_out["confidence"]
    rc_score = 0.0
    if root_cause:
        all_facts = pack.get("facts") or []
        event_facts = pack.get("event_facts") or []
        rc_refs = [f["ref"] for f in all_facts[:14]] + [e["ref"] for e in event_facts[:8]]
        rc_pairs = [(p, root_cause) for p in (_premise_for(r, pack, kg) for r in rc_refs) if p]
        rc_scores = verifier.entailment_scores(rc_pairs)    # Phase 4: batched
        rc_score = max(rc_scores, default=0.0)

    rc_grounded = rc_score >= config.ANSWER_NLI_ENTAIL_MIN
    caveat = None
    # ── deterministic arithmetic post-check on the answer ("X of Y ... Z%") ────────
    arith_issues = casefile.check_arithmetic(narrative)
    if arith_issues:
        caveat = ("Arithmetic check: " + "; ".join(arith_issues[:2]) +
                  (" (and more)" if len(arith_issues) > 2 else "") + ".")
    # The weak-grounding caveat + badge stay keyed on the CHAIN pass rate — the metric the
    # ANSWER_GROUNDING_DOWNGRADE threshold was calibrated on. The narrative-level NLI is
    # measured and shipped (grounding.narrative_*) but INFORMATIONAL for now: DeBERTa-MNLI
    # at the chain threshold scores free prose near 0 (measured 0/8 on a correct answer) —
    # gating the narrative needs a claim-checking model calibrated for prose (the Phase-5
    # MiniCheck pilot), not a stricter screw on the wrong instrument.
    if pass_rate is not None and pass_rate < config.ANSWER_GROUNDING_DOWNGRADE:
        # Surface weak chain grounding as a CAVEAT, but DON'T override the model's stated confidence.
        # The badge must reflect the AI's OWN label (the verbatim prompt has it apply the inferred-
        # trigger / temporal caps in its own reasoning — it already says "medium" precisely because it
        # saw the inferred deploy). The deterministic chain also deliberately mixes in contrastive /
        # ruled-out items, so a low chain pass_rate ≠ a weak conclusion. A deterministic medium→low
        # downgrade here re-introduced the run-to-run confidence flip (rc_score wobbles 0.39↔0.56 with
        # the temp-0.73 root-cause wording). The medium ceiling below + investigate_all's high→medium
        # cap keep a causal claim from EVER over-stating as "high" — that's the firewall that matters.
        caveat = ((caveat + " ") if caveat else "") + \
            "Grounding is weak — several claims could not be verified against their sources."
    if root_cause and not rc_grounded and confidence == "high":
        confidence = "medium"
        caveat = (caveat + " " if caveat else "") + \
            "The root-cause statement is not directly entailed by a cited source."

    # ── the One-Brain contract — every widget/memory consumer reads THIS ───────────
    case_file = casefile.build(narrative, trailer, r8, valid_refs, confidence, verdict_source)
    case_file["arithmetic_issues"] = arith_issues
    case_file["synth_status"] = synth_status   # ok | empty | gate_failed:* | no_llm
    case_file["r8_statement"] = r8_statement

    return {
        "root_cause": root_cause,
        "confidence": confidence,
        "narrative": narrative,
        "evidence_chain": chain,
        "ruled_out": ruled_out,
        "missing_data": debate_out["missing_data"],
        "counter_evidence": debate_out["counter_evidence"],
        "caveat": caveat,
        "case_file": case_file,
        "grounding": {"checked": checked, "entailed": entailed, "pass_rate": pass_rate,
                      "narrative_checked": nar_checked, "narrative_entailed": nar_entailed,
                      "narrative_pass_rate": nar_pass,
                      "root_cause_entailed": rc_grounded, "root_cause_score": round(rc_score, 3)},
        "reasoning": synth_reasoning,
        "evidence_payload": evidence_payload,
    }
