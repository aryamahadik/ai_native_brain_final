"""Query analysis — decide the retrieval STRATEGY before retrieving.

THE PREMISE, and it is the whole reason this module exists. A retriever that runs the same
top-k for every question is answering a different question than the one asked. Measured on
BEAM-1M with a single fixed strategy:

    information_extraction   44.4% evidence recall   (top-k is the right tool)
    knowledge_update         81.8%                   (right tool, wrong FRAMING downstream)
    contradiction_resolution 58.9%                   (same)
    event_ordering            3.0%                   (WRONG TOOL — needs every mention, in order)
    instruction_following    12.5%                   (WRONG TOOL — the instruction was stated once,
                                                      long ago, and shares almost no wording with
                                                      the question that tests it)
    summarization            18.8%                   (WRONG TOOL — needs coverage, not the top of
                                                      one cluster)

Four of the ten abilities are not ranking problems. So the first thing we do is classify, and
the classification decides which retriever runs. One cheap LLM call, and it is the highest-
leverage call in the pipeline because it is the one that stops us bringing a ranker to a
set-completeness problem.

The classifier also returns ANCHORS — the concrete named things the question is about. Anchors
are what the postings index sweeps on, and they are the difference between "retrieve things
similar to this question" and "retrieve every place this thing was mentioned".
"""
from __future__ import annotations

import json
import os
import re

INTENTS = (
    "point",       # a single fact: retrieve the best evidence
    "enumerate",   # list/count every X: needs completeness, not ranking
    "order",       # temporal sequence: needs completeness AND order
    "update",      # what is the CURRENT value: needs the full history of that attribute
    "contradict",  # is there conflicting information: needs every claim about the anchor
    "summarize",   # synthesize a span: needs coverage
    "standing",    # a preference/instruction stated once, tested later: needs a wide sweep
    "multihop",    # combine facts from separate places
)
# Intents whose correctness depends on retrieving EVERY mention, not the best ones.
EXHAUSTIVE = {"enumerate", "order", "update", "contradict", "standing"}

MODEL_TIMEOUT = float(os.environ.get("RAG_ANALYZE_TIMEOUT", "45"))
MAX_TOKENS = int(os.environ.get("RAG_ANALYZE_MAX_TOKENS", "1200"))

_SYS = """You plan how to search a long history to answer a question. You do NOT answer it.

Return JSON only:
{"intent": "...", "anchors": ["..."], "subqueries": ["..."], "attribute": "...", "reason": "..."}

intent — pick exactly one:
  point       one specific fact. "What version am I on?" "Where did I say I studied?"
  enumerate   every instance / a count / a list. "How many times did I...", "list all..."
  order       a sequence in time. "What did I do first?", "in what order", "before/after"
  update      the CURRENT value of something that may have changed. "What am I using now?"
  contradict  whether the history conflicts with itself. "Have I ever...", "you said I never..."
  summarize   synthesize a span. "Summarize what we discussed about X"
  standing    a preference, rule or instruction the user stated once and expects honoured.
              "How should you format...", "What did I ask you to always do"
  multihop    requires joining facts stated in separate places.

anchors — the concrete named things to search for: entities, products, versions, error names,
  people, technologies, file names. Include obvious surface variants (an acronym and its
  expansion, a name with and without a version). 1-6 of them. These are matched LITERALLY, so
  give the form that would actually appear in the text, not a paraphrase. Never return a generic
  word like "project" or "thing" as an anchor.

attribute — for intent=update or contradict only: the single property whose value may have
  changed or conflicted (e.g. "the database they use", "whether they shipped the feature").
  Empty string otherwise.

subqueries — 1 to 4 literal search phrases likely to appear near the answer. For multihop, one
  per hop. Write them as statements the way the history would phrase them, not as questions."""


def _json(s: str):
    s = (s or "").strip()
    if s.startswith("```"):
        s = re.sub(r"^```[a-z]*\s*|\s*```$", "", s)
    try:
        return json.loads(s)
    except Exception:
        pass
    i, j = s.find("{"), s.rfind("}")
    if 0 <= i < j:
        try:
            return json.loads(s[i:j + 1])
        except Exception:
            return None
    return None


def _fallback(q: str) -> dict:
    """No model? Still route. Deliberately conservative: default to `point`, because a wrong
    exhaustive route is expensive and a wrong point route is merely ordinary."""
    lq = str(q or "").casefold()
    intent = "point"
    if re.search(r"\b(in what order|what order|chronolog|first|then|sequence|before|after)\b", lq):
        intent = "order"
    elif re.search(r"\b(how many|list all|every time|all of the|count|each time)\b", lq):
        intent = "enumerate"
    elif re.search(r"\b(currently|right now|these days|still using|now using|latest)\b", lq):
        intent = "update"
    elif re.search(r"\b(ever|never|contradict|conflict|you said i)\b", lq):
        intent = "contradict"
    elif re.search(r"\b(summar\w*|overview|recap|what did we discuss)\b", lq):
        intent = "summarize"
    elif re.search(r"\b(prefer|always|never mind|instruct|remind you|asked you to|should you)\b", lq):
        intent = "standing"
    caps = re.findall(r"\b([A-Z][A-Za-z0-9._-]{2,}(?:\s+[A-Z][A-Za-z0-9._-]{2,})?)\b", str(q or ""))
    return {"intent": intent, "anchors": caps[:4], "subqueries": [str(q or "")],
            "attribute": "", "reason": "heuristic fallback"}


def analyze(question: str, *, llm=None, seed: int = 7) -> dict:
    """Return {intent, anchors, subqueries, attribute, exhaustive}. Never raises."""
    plan = None
    if llm is not False:
        try:
            from ... import llm_core
            raw = llm_core.call_llm_with_fallback(
                [{"role": "system", "content": _SYS},
                 {"role": "user", "content": f"QUESTION: {question}\n\nJSON:"}],
                max_tokens=MAX_TOKENS, timeout=MODEL_TIMEOUT, temperature=0.0,
                seed=seed, reasoning_effort="none", json_mode=True)
            plan = _json(raw)
        except Exception:
            plan = None

    if not isinstance(plan, dict) or plan.get("intent") not in INTENTS:
        heur = _fallback(question)
        if isinstance(plan, dict):          # keep whatever the model DID give us
            heur["anchors"] = plan.get("anchors") or heur["anchors"]
            heur["subqueries"] = plan.get("subqueries") or heur["subqueries"]
            heur["attribute"] = plan.get("attribute") or ""
        plan = heur

    anchors = [str(a).strip() for a in (plan.get("anchors") or []) if str(a).strip()]
    # Drop anchors that are pure stopwords or a single short token — they sweep the whole corpus
    # and turn an exhaustive route into a no-op scan of everything.
    anchors = [a for a in anchors if len(a) > 2][:6]
    subs = [str(s).strip() for s in (plan.get("subqueries") or []) if str(s).strip()][:4]
    if not subs:
        subs = [str(question)]
    return {
        "intent": plan.get("intent", "point"),
        "anchors": anchors,
        "subqueries": subs,
        "attribute": str(plan.get("attribute") or ""),
        "exhaustive": plan.get("intent") in EXHAUSTIVE,
        "reason": str(plan.get("reason") or "")[:300],
    }
