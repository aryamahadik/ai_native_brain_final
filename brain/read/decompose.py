"""R1 — Decompose. Break the investigation question into 3-5 diagnostic sub-questions.

This is THE single biggest accuracy lever (StepChain: decomposition alone +15.56 EM,
bigger than graph retrieval itself). A human analyst never attacks "why are checkouts
dropping?" head-on — they ask: what changed? what's the error signature? who/what is
impacted? when did it start? Each sub-question gets its OWN scope + PPR recall, so the
graph is searched from several angles in parallel.

Mistral-Small, temperature=0 + fixed seed → the SAME query always decomposes the same
way. The sub-questions are GROUNDED in the actual query (not a hardcoded template); a
deterministic template only backs them up if the LLM is unavailable.
"""
import hashlib

from .. import config
from . import llm
from .scope import _hyp_cache_get as _cache_get, _hyp_cache_put as _cache_put

_SYSTEM = (
    "You are a senior product analyst breaking a root-cause question into the smaller "
    "questions you'd actually investigate across a company's 18 SaaS tools (code, tickets, "
    "payments, analytics, monitoring, docs, chat). Produce 3 to 5 SHORT, SPECIFIC, "
    "non-overlapping sub-questions that together would uncover the root cause. Ground each "
    "in the user's actual question — do NOT invent facts, names, or numbers. Cover these "
    "angles where relevant: (1) what changed / triggering event (a deploy, config, release), "
    "(2) the symptom or error signature, (3) impact — who/what/how much is affected, "
    "(4) timeline — when did it start and what preceded it. Reply with ONLY JSON: "
    "{\"sub_questions\": [\"...\", \"...\"]}.\n\n"
    "Example —\n"
    "Q: why are checkouts dropping?\n"
    "{\"sub_questions\": ["
    "\"What recent deploy, release, or config change touched checkout?\", "
    "\"What error or failure signature appears during checkout?\", "
    "\"Which customers, orders, or payments are affected and how many?\", "
    "\"When did the drop begin and what events immediately preceded it?\"]}"
)

_LANDSCAPE_SYSTEM = (
    "You are a voice-of-customer research analyst breaking a topic-landscape question into the "
    "small evidence searches needed to answer it accurately. Produce 3 to 5 SHORT, specific, non-"
    "overlapping sub-questions. Cover direct mentions of the subject, distinct discussion themes, "
    "positive versus negative experiences, alternatives/comparisons, and source coverage. Do NOT ask "
    "what caused an incident, infer a deploy, or invent a metric. Reply only with JSON: "
    "{\"sub_questions\":[\"...\"]}."
)


def _clean_list(items):
    out, seen = [], set()
    for x in items or []:
        s = str(x).strip().strip("-•* ").strip()
        if len(s) < 6:
            continue
        key = s.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(s if s.endswith("?") else s + "?")
    return out


def _fallback(query):
    q = (query or "the issue").strip().rstrip("?")
    return [
        f"What recent change, deploy, or release relates to {q}?",
        f"What error or failure signature is associated with {q}?",
        f"Who or what is impacted by {q}, and how much?",
        f"What is the timeline of events leading up to {q}?",
    ]


def _landscape_fallback(query):
    q = (query or "the subject").strip().rstrip("?")
    return [
        f"Which records directly discuss {q}?",
        f"What distinct themes do those records describe?",
        f"Which experiences are positive, negative, or mixed?",
        f"Which sources contributed direct evidence, and what coverage is missing?",
    ]


def decompose(query, context="", on_reasoning=None, cache_sig="", mode="causal"):
    """Return a list of 3-5 grounded sub-question strings. Never raises.

    DETERMINISM: the sub-questions feed scope/recall (the jury's candidate set), and they are
    made by hosted gpt-oss (non-deterministic). Cache them on a stable (query, context, KG-state)
    key so re-running the same query reuses the IDENTICAL sub-questions → identical candidate set.
    The hypothesis cache + this remove BOTH pre-jury hosted-LLM variance sources."""
    ctx = f"Recent conversation:\n{context}\n\n" if context else ""
    # decompose breaks down the QUESTION (not the data), so cache on (query, context) — no KG
    # sig needed (and decompose runs parallel to the KG load, before kg.stats exists anyway).
    _ck = None
    if getattr(config, "HYP_CACHE", True):
        _basis = (f"dec|{mode}|{(query or '').strip().lower()}|"
                  f"{hashlib.sha256((context or '').encode()).hexdigest()[:10]}|{config.READ_ROUTER_MODEL}")
        _ck = "dec" + hashlib.sha256(_basis.encode()).hexdigest()[:22]
        _cached = _cache_get(_ck)
        if isinstance(_cached, list) and len(_cached) >= 2:
            return _cached[:5]
    user = f"{ctx}Q: {query}\nJSON:"
    is_landscape = mode == "landscape"
    out = llm.complete_stream(user, model=config.READ_ROUTER_MODEL,
                            system=_LANDSCAPE_SYSTEM if is_landscape else _SYSTEM,
                            json_mode=True, max_tokens=256, on_reasoning=on_reasoning, default=None)
    subs = []
    if isinstance(out, dict):
        subs = _clean_list(out.get("sub_questions") or out.get("subquestions") or [])
    if len(subs) < 2:
        subs = _clean_list(_landscape_fallback(query) if is_landscape else _fallback(query))
    subs = subs[:5]
    if _ck and len(subs) >= 2:
        _cache_put(_ck, subs)
    return subs


if __name__ == "__main__":
    import json
    for q in ["why are checkouts dropping?",
              "what caused the promo code validation failures?",
              "why are customers churning to ninja transfers?"]:
        print(f"\nQ: {q}")
        print(json.dumps(decompose(q), indent=2))
