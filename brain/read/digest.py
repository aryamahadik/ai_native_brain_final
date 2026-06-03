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


def summarize(stage_name, payload, default=""):
    """Return a one-sentence factual digest of one stage, or `default` on failure.
    `payload` MUST already be compact (no full node data)."""
    if not config.READ_STAGE_DIGEST or not llm.have_keys():
        return default
    try:
        compact = json.dumps(payload, default=str)[:1600]
    except Exception:
        compact = str(payload)[:1600]
    user = f"STAGE: {stage_name}\nOUTPUT:\n{compact}\n\nOne-sentence summary:"
    out = llm.complete_safe(user, model=config.READ_ROUTER_MODEL, system=_SYSTEM,
                            max_tokens=config.STAGE_DIGEST_MAX_TOKENS, default=default)
    if not isinstance(out, str):
        return default
    return out.strip().strip('"').replace("\n", " ")[:400]


def format_log(digests):
    """Render the accumulated digests into a numbered STAGE LOG block for the synthesizer."""
    if not digests:
        return "  (no stage log)"
    return "\n".join(f"  S{i + 1} [{d['stage']}]: {d['summary']}"
                     for i, d in enumerate(digests) if d.get("summary"))
