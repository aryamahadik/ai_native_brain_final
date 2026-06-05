"""Inter-stage DIGEST — a tiny, deterministic per-stage summary the final answer is
cross-checked against (the anti-hallucination ledger).

After each major stage of the investigation, we make ONE small temperature-0 LLM call
(Mistral-Small) that turns that stage's COMPACT output into a single factual sentence —
"what this stage actually established". The COST PRINCIPLE holds: we never send the bulk
(no full node dumps, no 200-candidate lists) — only the stage's already-distilled stats
and a handful of labels. Each digest is ≤ ~60 tokens.

These digests accumulate into a STAGE LOG that is (1) handed to R10 synthesis as a
ground-truth reference the final answer must not contradict, and (2) persisted with the
message so the whole reasoning ledger survives in the thread's memory. temperature=0 +
fixed seed → the same stage data yields the same digest (reproducible).
"""
import json

from .. import config
from . import llm

_SYSTEM = (
    "You are a meticulous note-taker inside an investigation pipeline. Given the name of "
    "ONE stage and its COMPACT output (already distilled — counts, labels, decisions), "
    "write ONE factual sentence stating what this stage established. RULES: use ONLY the "
    "data given; cite the concrete numbers/names present; never speculate, never add a "
    "cause that isn't in the data. Reply with ONLY the sentence (no preamble, no JSON)."
)


def _join(xs, n=3):
    xs = [str(x) for x in (xs or []) if x not in (None, "", [])][:n]
    return ", ".join(xs)


def _template(stage, p):
    """Build the one-sentence ledger digest deterministically from the stage's compact stats."""
    p = p if isinstance(p, dict) else {}
    if stage == "decompose":
        return f"Broke the question into {len(p.get('sub_questions', []))} sub-questions."
    if stage == "scope":
        parts = [f"Entered topics: {_join(p.get('topics')) or '—'}",
                 f"{p.get('scope_size', 0)} records in scope"]
        if p.get("named_integration"):
            parts.append(f"named tool {p['named_integration']}")
        if p.get("search_priority"):
            parts.append(f"search priority {_join(p['search_priority'])}")
        return "; ".join(parts) + "."
    if stage == "jury":
        st = p.get("stats") if isinstance(p.get("stats"), dict) else {}
        tail = f" (e.g. {_join(p.get('top_survivors'))})" if p.get("top_survivors") else ""
        return f"From {st.get('judged', 0)} judged records, {st.get('survivors', 0)} grounded survivors{tail}."
    if stage == "events":
        return (f"{p.get('total_events', 0)} scoped telemetry events — {p.get('failure_events', 0)} "
                f"failures across {p.get('distinct_actors', 0)} distinct users.")
    facts = [f"{k} {v}" for k, v in p.items()
             if isinstance(v, (str, int, float, bool)) and v not in (None, "", False)]
    return (f"{stage}: " + "; ".join(facts[:4]) + ".") if facts else ""


def summarize(stage_name, payload, default=""):
    """ONE factual sentence per stage for the anti-hallucination ledger — DETERMINISTIC
    (templated from the compact payload, NO LLM call). This previously made a per-stage
    Mistral-Small call, adding a serial round-trip to EVERY stage — the dominant cause of
    the slow "breaking down the question" / front-of-pipeline latency. The templated
    sentence is purely factual (from the stage's own stats), so the synthesis ledger is as
    reliable, with zero added latency."""
    if not config.READ_STAGE_DIGEST:
        return default
    try:
        return _template(stage_name, payload) or default
    except Exception:
        return default


def format_log(digests):
    """Render the accumulated digests into a numbered STAGE LOG block for the synthesizer."""
    if not digests:
        return "  (no stage log)"
    return "\n".join(f"  S{i + 1} [{d['stage']}]: {d['summary']}"
                     for i, d in enumerate(digests) if d.get("summary"))
