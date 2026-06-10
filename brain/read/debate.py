"""R9 — Debate (PM ⚔ Engineer). The trust gate that keeps the answer honest."""
from .. import config
from . import llm, detective as detective_mod

_SYSTEM = (
    "You are running a rigorous two-lens review of a PROPOSED root cause, using ONLY the "
    "provided grounded facts (F1..Fn), telemetry (E1..En), timeline, and graph chains. "
    "Do not invent anything.\n"
    "• PM lens: assess the real-world IMPACT — is it real, who/how many are affected, what "
    "is the business cost — citing fact refs and @times from the timeline.\n"
    "• ENGINEER lens: challenge the causation — is this CAUSAL or only CORRELATED? Does the "
    "timeline show cause BEFORE effect? Do graph chains support the link (deploy→version→"
    "error)? Confounders? What specific DATA IS MISSING?\n"
    "Then reconcile into a single confidence of EXACTLY \"high\", \"medium\", or \"low\". "
    "Reply with ONLY JSON: {\"pm_view\": \"...\", \"eng_view\": \"...\", "
    "\"counter_evidence\": [\"...\"], \"missing_data\": \"...\", \"confidence\": \"medium\"}"
)


def debate(query, primary_statement, evidence_pack, on_reasoning=None):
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
    out = llm.complete_stream(user, model=config.SYNTH_MODEL, system=_SYSTEM,
                              json_mode=True, max_tokens=800,
                              on_reasoning=on_reasoning, default=None)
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
