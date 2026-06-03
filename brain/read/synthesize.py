"""R10 — Synthesize + R11 — NLI ground-gate. The final, cited, hallucination-checked answer.

R10 (Mistral-Medium) writes the answer from the WINNING hypothesis + its evidence: a
one-line root cause, an ordered evidence_chain where EVERY claim cites a fact ref, the
ruled-out alternatives, the confidence + missing-data from the debate. Citation is
required per claim.

R11 (DeBERTa-NLI, the same write-path verifier) is the last lock: each claim must be
ENTAILED by the source it cites. Claims that fail are flagged ungrounded and, if the
grounding rate is low, the confidence is downgraded and a caveat added — the system would
rather admit weakness than assert something its own evidence doesn't support.

Output = a case file: root cause + clickable evidence chain + ruled-out + confidence +
missing data + the grounding scorecard. Causality is DERIVED here, at query time, with its
doubts — never stored.
"""
from .. import config, verifier
from . import llm, digest as digest_mod

_SYSTEM = (
    "You are writing the final root-cause briefing for a product manager — like a sharp "
    "analyst presenting to leadership. You are given the QUESTION, the WINNING hypothesis, "
    "the GROUNDED FACTS (F1..Fn, each with a source + verbatim quote), the quantified "
    "TELEMETRY EVIDENCE (E1..En — real event counts: how many users, success vs failure, "
    "per-version splits), the ruled-out alternatives, and a review (confidence + missing "
    "data). Write a precise, honest, DETAILED answer that reads like a real investigation.\n"
    "RULES:\n"
    "• Every claim in the evidence_chain MUST cite a ref it is supported by (an F or an E).\n"
    "• Order the chain causally and CHRONOLOGICALLY (what changed first → what broke → who "
    "was hit → how many).\n"
    "• QUANTIFY with the telemetry: state the real numbers — how many distinct users hit "
    "the failure, the success-vs-failure split, and the per-version comparison (e.g. version "
    "X failed N% vs version Y at 0%). These E-facts are your strongest impact evidence.\n"
    "• Be specific: name the change/version, the exact error string, the affected event(s), "
    "the user/customer counts, and the timing — but ONLY when a ref supports it. Never "
    "invent names, versions, numbers, or user ids.\n"
    "• The narrative should be 4-8 sentences (a thorough paragraph or two): what happened, "
    "when, the mechanism, the measured impact (with counts), and the confidence.\n"
    "Reply with ONLY JSON: {\"root_cause\": \"<one sentence>\", \"evidence_chain\": "
    "[{\"claim\": \"...\", \"cite\": \"F1\"}], \"ruled_out\": [{\"hypothesis\": \"...\", "
    "\"why\": \"...\"}], \"narrative\": \"<4-8 sentence markdown briefing a PM can read>\"}"
)


def _fmt_facts(facts):
    out = []
    for f in facts:
        t = f"  @{f['time']}" if f["time"] else ""
        q = f' — "{f["quote"]}"' if f["quote"] else ""
        out.append(f"{f['ref']} [{f['source']}]{t}: {f['label']}{q}")
    return "\n".join(out)


def _premise_for(ref, pack, kg):
    """Source text a claim citing `ref` must be entailed by. Use the record's full text,
    but DE-DUPLICATE: the stored signal label is a prefix of normalized_text and the
    grounded span is a substring of it, so naively concatenating them feeds DeBERTa the
    SAME sentence 2-3× and corrupts the entailment score (measured: a clearly-entailed
    claim dropped from 0.74 to 0.001). Keep only non-redundant parts (longest first; drop
    any candidate already contained in a kept one)."""
    # telemetry refs (E1..En): the premise IS the computed aggregate line — a single event
    # row can't entail an aggregate count, but the line is itself a grounded fact (derived
    # deterministically from real rows), so we NLI-check the claim against it.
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


def synthesize(kg, query, r8, debate_out, stage_digests=None):
    """R10+R11. Returns the final case file dict.

    `stage_digests` is the per-stage cross-check ledger — independent one-line summaries
    of what each earlier stage established. It's handed to the writer as a ground-truth
    reference the answer must not contradict (a second anti-hallucination guard on top of
    the per-claim NLI gate)."""
    pack = r8["evidence_pack"]
    primary = next((h for h in r8["hypotheses"] if h["id"] == r8["primary"]),
                   r8["hypotheses"][0] if r8["hypotheses"] else None)
    if primary is None:                          # defensive — investigate always yields ≥1
        rc = "Inconclusive — no hypotheses could be formed from the evidence."
        return {"root_cause": rc, "confidence": "low", "narrative": rc, "evidence_chain": [],
                "ruled_out": [], "missing_data": debate_out.get("missing_data", ""),
                "counter_evidence": debate_out.get("counter_evidence", []), "caveat": None,
                "grounding": {"checked": 0, "entailed": 0, "pass_rate": None}}
    ruled = [h for h in r8["hypotheses"] if h is not primary]

    facts_for = [f for f in pack["facts"]
                 if not primary or f["ref"] in set(primary.get("evidence_for", []))] or pack["facts"][:8]
    # ALL telemetry facts are offered to synthesis — the numbers are the impact evidence.
    event_facts = pack.get("event_facts") or []
    events_txt = ("\n".join(f"{e['ref']} [telemetry]: {e['line']}" for e in event_facts)
                  or "  (no telemetry scanned)")
    ruled_txt = "\n".join(
        f"  {h['id']} ({h.get('assessment')}): {h.get('statement','')}" for h in ruled) or "  (none)"
    stage_log = digest_mod.format_log(stage_digests or [])
    user = (
        f"QUESTION: {query}\n\n"
        f"WINNING HYPOTHESIS: {primary.get('statement','') if primary else ''}\n\n"
        f"SUPPORTING FACTS:\n{_fmt_facts(facts_for)}\n\n"
        f"TELEMETRY EVIDENCE (cite as E#; quantify impact with these):\n{events_txt}\n\n"
        f"OTHER HYPOTHESES (rule out with a reason):\n{ruled_txt}\n\n"
        f"STAGE LOG (what each earlier stage established — your answer MUST be consistent "
        f"with these; do not contradict them or add facts none of them support):\n{stage_log}\n\n"
        f"REVIEW: confidence={debate_out['confidence']}; missing_data={debate_out['missing_data']}\n\nJSON:"
    )
    out = llm.complete_safe(user, model=config.SYNTH_MODEL, system=_SYSTEM,
                            json_mode=True, max_tokens=900, default=None)

    confidence = debate_out["confidence"]
    if not isinstance(out, dict):
        # deterministic fallback narrative from the structured pieces
        rc = primary.get("statement", "Inconclusive.") if primary else "Inconclusive."
        return {
            "root_cause": rc, "confidence": _downgrade(confidence),
            "narrative": f"**Likely root cause:** {rc}\n\n_Synthesis model was unavailable; "
                         f"this is the strongest grounded hypothesis._",
            "evidence_chain": [], "ruled_out": [{"hypothesis": h.get("statement", ""),
                                                 "why": h.get("rationale", "")} for h in ruled],
            "missing_data": debate_out["missing_data"],
            "counter_evidence": debate_out["counter_evidence"],
            "grounding": {"checked": 0, "entailed": 0, "pass_rate": None},
        }

    # ── R11 — NLI ground-gate every cited claim ──
    valid = set(pack["ref_to_id"]) | set(pack.get("event_premise") or {})
    chain = []
    checked = entailed = 0
    for c in (out.get("evidence_chain") or []):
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
        chain.append({"claim": claim, "cite": ref if ref in valid else None,
                      "node_id": pack["ref_to_id"].get(ref), "entailed": ok, "nli_score": score})

    pass_rate = round(entailed / checked, 2) if checked else None
    root_cause = str(out.get("root_cause", "")).strip() or primary.get("statement", "")

    # NLI-check the ROOT-CAUSE sentence itself (not only the chain) against its best source
    # (survivor facts AND telemetry aggregates).
    rc_score = 0.0
    if root_cause:
        rc_refs = [f["ref"] for f in facts_for[:10]] + [e["ref"] for e in event_facts[:6]]
        for ref in rc_refs:
            prem = _premise_for(ref, pack, kg)
            if prem:
                rc_score = max(rc_score, verifier.entailment_score(prem, root_cause))
    rc_grounded = rc_score >= config.ANSWER_NLI_ENTAIL_MIN

    # Honest, but STABLE: downgrade only when grounding is genuinely poor — a margin below
    # the typical ~0.8 — so one peripheral claim's wobble can't flip the label run-to-run;
    # and never claim "high" if the root-cause sentence itself isn't entailed by a source.
    caveat = None
    if pass_rate is not None and pass_rate < config.ANSWER_GROUNDING_DOWNGRADE:
        confidence = _downgrade(confidence)
        caveat = "Grounding is weak — several claims could not be verified against their sources."
    if root_cause and not rc_grounded and confidence == "high":
        confidence = "medium"
        caveat = (caveat + " " if caveat else "") + \
            "The root-cause statement is not directly entailed by a cited source."

    narrative = str(out.get("narrative", "")).strip() or root_cause
    return {
        "root_cause": root_cause,
        "confidence": confidence,
        "narrative": narrative,
        "evidence_chain": chain,
        "ruled_out": (out.get("ruled_out") or
                      [{"hypothesis": h.get("statement", ""), "why": h.get("rationale", "")} for h in ruled]),
        "missing_data": debate_out["missing_data"],
        "counter_evidence": debate_out["counter_evidence"],
        "caveat": caveat,
        "grounding": {"checked": checked, "entailed": entailed, "pass_rate": pass_rate,
                      "root_cause_entailed": rc_grounded, "root_cause_score": round(rc_score, 3)},
    }
