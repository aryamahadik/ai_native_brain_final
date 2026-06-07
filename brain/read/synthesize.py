"""R10 — Synthesize + R11 — NLI ground-gate.

Hybrid synthesis: Mistral-Medium writes a query-aware detective briefing in flowing
prose (structured markdown sections, @timestamps, F#/E# on every claim). Mandatory
evidence anchors + full dossier constrain the LLM. Falls back to deterministic
expanded prose if the LLM output is too short or missing citations.
"""
import re

from .. import config
from . import llm, detective as detective_mod, grounding

_SYSTEM = (
    "You are a senior investigator writing the FINAL ANSWER for a product manager.\n\n"
    "The user asked a specific question — OPEN by answering THAT question directly in "
    "2-3 sentences (mirror their wording). Then give the COMPLETE chronological account.\n\n"
    "FORMAT (markdown, exactly these sections):\n"
    "1) Opening paragraph — direct answer to the user's question.\n"
    "2) ## What happened — a COMPLETE, flowing chronological account. This is the core of the "
    "answer, so be THOROUGH, not brief:\n"
    "   • Write a beat for EVERY item in MANDATORY ANCHORS — do NOT summarize several events "
    "into one line, do NOT skip any, and when multiple events fall on the SAME DAY narrate each "
    "distinctly (a reader must see every dated event).\n"
    "   • Open each beat with the READABLE event time from the anchors (copy exactly, e.g. "
    "\"On May 20, 2026 at 11:24 PM UTC, …\") and end the claim with its (F#).\n"
    "   • LEAD WITH THE CORE INCIDENT — the deploy/change and the measurable failure (the "
    "success-rate drop, the first promo error). Signals that PREDATE the incident and are only "
    "loosely related (e.g. earlier inventory or unrelated complaints) are brief PRIOR CONTEXT — "
    "mention them as background, never as the opening beat.\n"
    "   • Group the story into stages: prior context → the change/deploy → the failure mode → "
    "customer + telemetry impact → confirmation/root-cause finding. Within each stage cover "
    "every relevant anchor in time order.\n"
    "3) ## Measured impact — quantify ALL the telemetry: users affected, the version split, top "
    "errors, $ at risk (label it sampled if it is). Cite (E#) for each figure.\n"
    "4) ## Verdict — one crisp root-cause sentence.\n\n"
    "RULES:\n"
    "• You MUST narrate EVERY mandatory anchor below as its own beat — completeness over brevity.\n"
    "• Write like a clear analyst — no \"plot thickened\", no vague summaries, no merging events.\n"
    "• Use ONLY provided facts — never invent versions, numbers, dates, or user ids.\n"
    "• Use readable UTC datetimes from the anchors — never raw ISO like 2026-04-19T11:53:00.\n"
    "• If a timestamp is missing, write \"time unknown\" and still cite (F#).\n"
    "• A shared-entity / temporal link is CORRELATION, not proof — say \"correlates with\", never "
    "assert cause unless a source literally states it.\n"
    "• evidence_chain: one row per anchor (every F#/E#), chronological — mirror the narrative.\n\n"
    "Reply ONLY JSON:\n"
    '{"root_cause":"...", "narrative":"...", "evidence_chain":[{"claim":"...","cite":"F1"}], '
    '"ruled_out":[{"hypothesis":"...","why":"..."}]}'
)

_Ruled_SYSTEM = (
    "Given competing hypotheses that were already assessed and NOT chosen as the primary cause, "
    "write a brief, concrete reason each was set aside — e.g. the evidence didn't support it, "
    "the timing was wrong (it came after the effect), it lacked a grounding link, or another "
    "hypothesis was better corroborated. Use ONLY the provided hypothesis text and assessments "
    "— do not invent facts, numbers, or new hypotheses, and keep each 'why' to one sentence. "
    "Reply ONLY JSON: {\"ruled_out\": [{\"hypothesis\": \"...\", \"why\": \"...\"}]}"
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


# ── WS2: deterministic confidence ceiling ───────────────────────────────────────
_CONF_RANK = {"low": 0, "medium": 1, "high": 2}
_CONF_NAME = {0: "low", 1: "medium", 2: "high"}


def _min_conf(a, b):
    return _CONF_NAME[min(_CONF_RANK.get(a, 1), _CONF_RANK.get(b, 1))]


def _confidence_ceiling(pass_rate, n_evidence, rc_grounded):
    """Deterministic cap: confidence can NEVER exceed what the evidence supports. '0/10
    grounding + high' is structurally impossible. 'high' requires strong grounding AND enough
    grounded evidence AND a grounded root cause."""
    pr = pass_rate if pass_rate is not None else 0.0
    if pr < config.CONF_MED_MIN_PASS:
        return "low"
    if (pr >= config.CONF_HIGH_MIN_PASS and n_evidence >= config.CONF_HIGH_MIN_SURV and rc_grounded):
        return "high"
    return "medium"


def _grounding_pool(pack, kg):
    """WS2 multi-premise: a pooled premise from the top-K grounded facts (+ telemetry lines) so
    a faithfully-AGGREGATED claim ("17 charges across 164 users") — which no single source
    entails — can still be grounded against the union. Real premises only; nothing invented."""
    prem = []
    for f in (pack.get("facts") or [])[:config.GROUNDING_POOL_K]:
        p = _premise_for(f.get("ref"), pack, kg)
        if p:
            prem.append(p)
    for line in (pack.get("event_premise") or {}).values():
        if line:
            prem.append(str(line))
    return " ".join(prem)[:2000] if prem else None


def _nli_gate_chain(chain, pack, kg):
    valid = set(pack["ref_to_id"]) | set(pack.get("event_premise") or {})
    multi = config.TRAVERSAL_V2 and config.GROUNDING_MULTI_PREMISE
    pool = _grounding_pool(pack, kg) if multi else None
    floor = grounding.min_score()
    out, checked, entailed = [], 0, 0
    for c in chain:
        ref = c.get("cite")
        claim = str(c.get("claim", "")).strip()
        if not claim:
            continue
        ok, score = None, None
        if ref in valid:
            checked += 1
            score = round(grounding.score(_premise_for(ref, pack, kg), claim), 3)
            if score < floor and pool:           # aggregate/paraphrased → check vs pooled premise
                score = max(score, round(grounding.score(pool, claim), 3))
            ok = score >= floor
            entailed += int(ok)
        out.append({"claim": claim, "cite": ref if ref in valid else None,
                    "node_id": pack["ref_to_id"].get(ref), "entailed": ok, "nli_score": score,
                    "timestamp": detective_mod.build_ref_time_map(pack).get(ref)})
    pass_rate = round(entailed / checked, 2) if checked else None
    return out, checked, entailed, pass_rate


def _narrative_quality_ok(text, pack, query):
    """Reject LLM output that is too short or under-cited. In COMPREHENSIVE mode the bar is
    higher (longer + must cover ~70% of anchors) — a compressed narrative fails and we fall back
    to the deterministic expanded narrative, which covers EVERY beat. So 'What happened' is always
    complete: either a comprehensive LLM write-up or the full deterministic one."""
    comp = config.TRAVERSAL_V2 and config.COMPREHENSIVE_NARRATIVE
    if not text or len(text) < (config.SYNTH_NARRATIVE_MIN_CHARS * 2 if comp
                                else config.SYNTH_NARRATIVE_MIN_CHARS):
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
        frac = 0.7 if comp else 0.5
        if hit < max(3, int(len(refs) * frac)):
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


def _canonical_spine(pack):
    """WS4 — the DETERMINISTIC ordered timeline the narrative MUST follow. Stable sort by
    (derived timestamp, signal id) so it's identical run-to-run and model-to-model; the LLM
    narrates this exact spine instead of choosing its own start/order (the D5 fix). Returns
    (numbered_block, ordered_refs) or ('', []) when there's no timeline."""
    rows = [r for r in (pack.get("timeline") or []) if isinstance(r, dict)]
    rows = sorted(rows, key=lambda r: (r.get("time") or "~", str(r.get("id") or "")))
    cap = (config.SYNTH_NARRATIVE_MAX_BEATS_FULL
           if (config.TRAVERSAL_V2 and config.COMPREHENSIVE_NARRATIVE)
           else int(getattr(config, "TIMELINE_SPINE_MAX", 14)))
    rows = rows[:cap]
    lines, refs = [], []
    for i, r in enumerate(rows, 1):
        ref = r.get("ref") or "?"
        refs.append(ref)
        lines.append(f"  {i}. [{ref}] {r.get('time') or 'time-unknown'} · "
                     f"{r.get('source') or '?'} — {str(r.get('label') or '')[:90]}")
    return "\n".join(lines), refs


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

    if llm.have_keys():
        dossier = detective_mod.build_dossier(
            kg, query, pack, bound or {}, r8, debate_out,
            agent_out=agent_out, stage_digests=stage_digests,
        )
        anchors = detective_mod.build_mandatory_anchors(pack, query)
        tel = detective_mod._telemetry_prose(pack)  # noqa: SLF001 — shared formatter
        # WS4 — pin the chain+dates to a deterministic spine so the narrative is consistent
        # across any model/run (it may not reselect/reorder/restart the timeline).
        spine_instr = ""
        if config.TRAVERSAL_V2 and config.TIMELINE_NARRATE_SPINE:
            spine_block, _spine_refs = _canonical_spine(pack)
            if spine_block:
                if config.COMPREHENSIVE_NARRATIVE:
                    spine_instr = (
                        "CANONICAL TIMELINE — your 'what happened' MUST cover EVERY item below "
                        "(do not skip, merge, or summarize away any; when several share a day, "
                        "give each its own beat). Keep each event on its OWN date (introduce no "
                        "new dates/events beyond this list). You MAY lead with the core incident "
                        "and treat pre-incident items as brief prior context — but include them "
                        "all:\n"
                        f"{spine_block}\n\n")
                else:
                    spine_instr = (
                        "CANONICAL TIMELINE — narrate the timeline in EXACTLY this order, starting "
                        "at item 1. Do NOT add, reorder, or change the starting event; describe "
                        "each item in sequence (introduce no new dates):\n"
                        f"{spine_block}\n\n")
        if config.TRAVERSAL_V2 and config.FACTS_LEDGER:
            # WS4 numbers discipline — pin every figure to the single source of truth.
            spine_instr += ("NUMBERS — cite ONLY counts/dates/amounts that appear in TELEMETRY "
                            "SUMMARY or the CANONICAL TIMELINE above; never introduce a different "
                            "number, total, or date.\n\n")
        if config.TRAVERSAL_V2 and config.METRIC_DISCIPLINE:
            # WS9c — keep distinct metrics distinct + label $ scope (audit #6c/#6d).
            spine_instr += ("TERMINOLOGY — keep these distinct, never interchangeable: 'success "
                            "rate' (succeeded ÷ total) ≠ 'conversion' (completed ÷ started) ≠ "
                            "'abandonment' (dropped ÷ started). Quote the version failure rate with "
                            "its ONE denominator from TELEMETRY SUMMARY. Any $ figure is SAMPLED "
                            "failed charges unless stated as the full total — say 'sampled' if unsure.\n\n")
        user = (
            f"USER QUESTION: {query}\n\n"
            f"MANDATORY ANCHORS (every one must appear in your narrative with its ref):\n"
            f"{anchors}\n\n"
            f"TELEMETRY SUMMARY:\n{tel or '(none)'}\n\n"
            f"{spine_instr}"
            f"PRIMARY HYPOTHESIS: {root_cause}\n"
            f"RULE OUT: {', '.join(h['id'] for h in ruled) or 'none'}\n\n"
            f"FULL DOSSIER:\n{dossier}\n\n"
            f"Write the JSON answer now."
        )
        _synth_max = (config.SYNTH_MAX_TOKENS_FULL
                      if (config.TRAVERSAL_V2 and config.COMPREHENSIVE_NARRATIVE)
                      else config.SYNTH_MAX_TOKENS)   # room for the full-coverage narrative
        if on_reasoning is not None:   # stream the model's live thinking to the card
            out = llm.complete_stream(user, model=config.SYNTH_MODEL, system=_SYSTEM,
                                      json_mode=True, max_tokens=_synth_max,
                                      on_reasoning=on_reasoning, default=None)
        else:
            out = llm.complete_safe(user, model=config.SYNTH_MODEL, system=_SYSTEM,
                                    json_mode=True, max_tokens=_synth_max,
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
                rc_score = max(rc_score, grounding.score(prem, root_cause))

    rc_grounded = rc_score >= grounding.min_score()
    caveat = None
    if config.TRAVERSAL_V2 and config.CONF_CEILING:
        # WS2 — deterministic ceiling: confidence = min(LLM verdict, what evidence supports).
        n_evidence = len(pack.get("facts") or [])
        ceiling = _confidence_ceiling(pass_rate, n_evidence, rc_grounded)
        capped = _min_conf(confidence, ceiling)
        if capped != confidence:
            caveat = (f"Confidence capped at {capped} — grounding "
                      f"{int((pass_rate or 0) * 100)}% over {n_evidence} grounded record(s)"
                      f"{'' if rc_grounded else ', root cause not directly entailed'}.")
        confidence = capped
    else:
        # legacy single-downgrade path (flag-off → byte-identical)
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
                      "root_cause_entailed": rc_grounded, "root_cause_score": round(rc_score, 3),
                      "backend": grounding.backend_name()},
    }
