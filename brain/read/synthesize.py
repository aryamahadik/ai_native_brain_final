"""R10 — Synthesize + R11 — NLI ground-gate.

Hybrid synthesis: Mistral-Medium writes a query-aware detective briefing in flowing
prose (structured markdown sections, @timestamps, F#/E# on every claim). Mandatory
evidence anchors + full dossier constrain the LLM. Falls back to deterministic
expanded prose if the LLM output is too short or missing citations.
"""
import re

from .. import config, verifier
from . import llm, detective as detective_mod

_SYSTEM = (
    "You are a senior investigator writing the FINAL ANSWER for a product manager.\n\n"
    "The user asked a specific question — OPEN by answering THAT question directly in "
    "2-3 sentences (mirror their wording). Then walk the evidence chronologically.\n\n"
    "FORMAT (markdown, exactly these sections):\n"
    "1) Opening paragraph — direct answer to the user's question.\n"
    "2) ## What happened — 3-5 flowing PROSE paragraphs (NOT bullet lists). Walk "
    "oldest→newest. Each paragraph connects the dots: early signal → code change/deploy "
    "→ failure mode → customer impact. Open each beat with the READABLE event time "
    "from MANDATORY ANCHORS (copy exactly, e.g. \"On April 19, 2026 at 11:53 PM UTC, "
    "customers reported…\") and end the claim with (F#). Walk oldest→newest.\n"
    "3) ## Measured impact — 1-2 prose paragraphs quantifying users affected, version "
    "split, top errors. Cite (E#) telemetry facts.\n"
    "4) ## Verdict — one crisp root-cause sentence.\n\n"
    "RULES:\n"
    "• You MUST include EVERY mandatory anchor listed below — do not skip any.\n"
    "• Minimum 14 sentences total. Write like a clear analyst, not a novelist — no "
    "\"plot thickened\", no vague summaries.\n"
    "• Use ONLY provided facts — never invent versions, numbers, or user ids.\n"
    "• Use readable UTC datetimes from the anchors — never raw ISO like 2026-04-19T11:53:00.\n"
    "• If a timestamp is missing, write \"time unknown\" and still cite (F#).\n"
    "• evidence_chain: one row per major claim, chronological, each with cite F# or E#.\n\n"
    "Reply ONLY JSON:\n"
    '{"root_cause":"...", "narrative":"...", "evidence_chain":[{"claim":"...","cite":"F1"}], '
    '"ruled_out":[{"hypothesis":"...","why":"..."}]}'
)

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
    """Reject LLM output that is too short or under-cited."""
    if not text or len(text) < config.SYNTH_NARRATIVE_MIN_CHARS:
        return False
    if "## What happened" not in text:
        return False
    f_cites = len(re.findall(r"\(F\d+\)", text))
    e_cites = len(re.findall(r"\(E\d+\)", text))
    if f_cites < 4 or e_cites < 2:
        return False
    anchor_text = detective_mod.build_mandatory_anchors(pack, query)
    refs = re.findall(r"\(F\d+\)", anchor_text)
    if refs:
        hit = sum(1 for r in refs if r in text)
        if hit < max(3, len(refs) // 2):
            return False
    return True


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


def synthesize(kg, query, r8, debate_out, stage_digests=None, bound=None, agent_out=None):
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

    if llm.have_keys():
        dossier = detective_mod.build_dossier(
            kg, query, pack, bound or {}, r8, debate_out,
            agent_out=agent_out, stage_digests=stage_digests,
        )
        anchors = detective_mod.build_mandatory_anchors(pack, query)
        tel = detective_mod._telemetry_prose(pack)  # noqa: SLF001 — shared formatter
        user = (
            f"USER QUESTION: {query}\n\n"
            f"MANDATORY ANCHORS (every one must appear in your narrative with its ref):\n"
            f"{anchors}\n\n"
            f"TELEMETRY SUMMARY:\n{tel or '(none)'}\n\n"
            f"PRIMARY HYPOTHESIS: {root_cause}\n"
            f"RULE OUT: {', '.join(h['id'] for h in ruled) or 'none'}\n\n"
            f"FULL DOSSIER:\n{dossier}\n\n"
            f"Write the JSON answer now."
        )
        out = llm.complete_safe(user, model=config.SYNTH_MODEL, system=_SYSTEM,
                                json_mode=True, max_tokens=config.SYNTH_MAX_TOKENS,
                                default=None)
        if isinstance(out, dict):
            cand = str(out.get("narrative") or "").strip()
            if _narrative_quality_ok(cand, pack, query):
                narrative = cand
            if out.get("root_cause"):
                root_cause = str(out["root_cause"]).strip()
            if out.get("evidence_chain"):
                raw_chain = out["evidence_chain"]
            if out.get("ruled_out"):
                ruled_out = out["ruled_out"]

    narrative = detective_mod.polish_narrative_cites(narrative, pack)

    chain, checked, entailed, pass_rate = _nli_gate_chain(raw_chain, pack, kg)

    confidence = debate_out["confidence"]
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
        confidence = _downgrade(confidence)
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
    }
