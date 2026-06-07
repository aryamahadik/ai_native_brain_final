"""R9 — Debate (PM ⚔ Engineer). The trust gate that keeps the answer honest."""
from .. import config
from . import llm, detective as detective_mod

_SYSTEM = (
    "You are running a rigorous two-lens review of a PROPOSED root cause for data spanning 18 "
    "SaaS tools, using ONLY the provided grounded facts (F1..Fn), telemetry (E1..En), timeline, "
    "and graph chains. Do not invent anything — every claim must trace to a listed ref.\n\n"
    "• PM lens — assess real-world IMPACT: is the effect real, who/how many users/customers/"
    "accounts are affected, what is the business cost (revenue, churn, SLA), and is it "
    "widespread or isolated. Cite fact/telemetry refs and @times. If the impact figures are "
    "missing or weak, say so plainly rather than estimating.\n"
    "• ENGINEER lens — challenge the CAUSATION: is this genuinely CAUSAL or only CORRELATED? "
    "Apply three tests and state each verdict: (1) TIME ORDER — does the cause precede the "
    "effect in the timeline? (2) MECHANISM/LINK — do graph chains or literal text connect them "
    "(deploy→version→error, 'fixed in', 'caused by'), or is it just a shared entity / temporal "
    "coincidence? (3) ALTERNATIVES — what confounder or external cause could explain the same "
    "evidence? Then name the single most decisive piece of DATA THAT IS MISSING to confirm it.\n\n"
    "CONFIDENCE RUBRIC — reconcile into EXACTLY \"high\", \"medium\", or \"low\":\n"
    "  • \"high\" — cause precedes effect AND a literal-text/grounded-edge link exists AND it is "
    "corroborated across ≥2 DISTINCT tools, with no unrefuted counter-evidence.\n"
    "  • \"medium\" — supported but with a gap: correlation/time-order only, a single source, or "
    "a plausible alternative not yet excluded.\n"
    "  • \"low\" — thin, conflicting, or contradicted evidence, or the cause does not clearly "
    "precede the effect.\n"
    "Never claim \"high\" on correlation alone. counter_evidence must list REAL competing facts "
    "(refs/quotes), or [] if there are none.\n\n"
    "Reply with ONLY JSON: {\"pm_view\": \"...\", \"eng_view\": \"...\", "
    "\"counter_evidence\": [\"...\"], \"missing_data\": \"...\", \"confidence\": \"medium\"}"
)


def debate(query, primary_statement, evidence_pack):
    """Return {pm_view, eng_view, counter_evidence, missing_data, confidence}."""
    facts = evidence_pack["facts"]
    lines = []
    for f in facts:
        t = f"  @{f['time']}" if f["time"] else ""
        q = f' — "{f["quote"]}"' if f["quote"] else ""
        lines.append(f"{f['ref']} [{f['source']}]{t}: {f['label']}{q}")
    event_facts = evidence_pack.get("event_facts") or []
    events_block = ("\n".join(f"{e['ref']} [telemetry]: {e['line']}" for e in event_facts)
                    or "  (no telemetry scanned)")
    timeline_block = detective_mod.fmt_timeline_short(evidence_pack.get("timeline") or [])
    chains_block = detective_mod.fmt_chains_block(evidence_pack.get("graph_chains") or [])
    user = (
        f"QUESTION: {query}\n"
        f"PROPOSED ROOT CAUSE: {primary_statement}\n\n"
        f"CHRONOLOGICAL TIMELINE:\n{timeline_block}\n\n"
        f"GRAPH CHAINS (how records connect):\n{chains_block}\n\n"
        f"GROUNDED FACTS:\n" + "\n".join(lines) + "\n\n"
        f"TELEMETRY EVIDENCE (use for the PM impact lens — real user counts):\n"
        f"{events_block}\n\nJSON:"
    )
    # R9 debate feeds the pack (counter-evidence, confidence) → deterministic REASON_MODEL.
    out = llm.complete_safe(user, model=config.REASON_MODEL, system=_SYSTEM,
                            json_mode=True, max_tokens=800, default=None)
    if not isinstance(out, dict):
        return {"pm_view": "", "eng_view": "", "counter_evidence": [],
                "missing_data": "Review unavailable.", "confidence": "medium"}
    conf = str(out.get("confidence", "medium")).strip().lower()
    if conf not in ("high", "medium", "low"):
        conf = "medium"
    ce = out.get("counter_evidence") or []
    if isinstance(ce, str):
        ce = [ce]
    return {"pm_view": str(out.get("pm_view", ""))[:800],
            "eng_view": str(out.get("eng_view", ""))[:800],
            "counter_evidence": [str(x)[:200] for x in ce][:6],
            "missing_data": str(out.get("missing_data", ""))[:500],
            "confidence": conf}
