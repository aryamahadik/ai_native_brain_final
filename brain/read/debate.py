"""R9 — Debate (PM ⚔ Engineer). The trust gate that keeps the answer honest.

The primary hypothesis is pressure-tested from two lenses before we commit:
  • PM lens       — is the IMPACT real? who/how many are affected, what's the business cost?
  • Engineer lens — is it CAUSAL or merely CORRELATED? technically plausible? confounders?
                    and crucially: what DATA IS MISSING to be certain?

The output confidence is CATEGORICAL (high / medium / low) — never a float — so it
reproduces at temperature=0 (the same consistency discipline as the jury). The Engineer
lens is what lets the system say "I'm not sure, and here's the gap" instead of
over-claiming — the trust feature no "chat with your data" tool ships.
"""
from .. import config
from . import llm

_SYSTEM = (
    "You are running a rigorous two-lens review of a PROPOSED root cause, using ONLY the "
    "provided grounded facts (F1..Fn). Do not invent anything.\n"
    "• PM lens: assess the real-world IMPACT — is it real, who/how many are affected, what "
    "is the business cost — citing fact refs.\n"
    "• ENGINEER lens: challenge the causation — is this CAUSAL or only CORRELATED? Is the "
    "timeline consistent (cause before effect)? Are there confounders or alternative "
    "explanations? What specific DATA IS MISSING to be certain (e.g. a feature-flag log, a "
    "rollback test)?\n"
    "Then reconcile into a single confidence of EXACTLY \"high\", \"medium\", or \"low\". "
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
    user = (f"QUESTION: {query}\n"
            f"PROPOSED ROOT CAUSE: {primary_statement}\n\n"
            f"GROUNDED FACTS:\n" + "\n".join(lines) + "\n\n"
            f"TELEMETRY EVIDENCE (use for the PM impact lens — real user counts):\n"
            f"{events_block}\n\nJSON:")
    out = llm.complete_safe(user, model=config.SYNTH_MODEL, system=_SYSTEM,
                            json_mode=True, max_tokens=600, default=None)
    if not isinstance(out, dict):
        return {"pm_view": "", "eng_view": "", "counter_evidence": [],
                "missing_data": "Review unavailable.", "confidence": "medium"}
    conf = str(out.get("confidence", "medium")).strip().lower()
    if conf not in ("high", "medium", "low"):
        conf = "medium"
    ce = out.get("counter_evidence") or []
    if isinstance(ce, str):
        ce = [ce]
    return {"pm_view": str(out.get("pm_view", ""))[:600],
            "eng_view": str(out.get("eng_view", ""))[:600],
            "counter_evidence": [str(x)[:200] for x in ce][:6],
            "missing_data": str(out.get("missing_data", ""))[:400],
            "confidence": conf}
