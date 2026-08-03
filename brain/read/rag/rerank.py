"""Cross-encoder reranking — choosing WHICH retrieved units are worth full text.

WHAT THIS REPLACES. After fusion we had to cut ~150 candidates down to the ~55 that get rendered
at full text, and that cut was made on dense cosine — the same signal that produced the candidate
list in the first place. Re-using the retriever's own score to decide what the retriever found
most useful adds no information; it just re-states the ranking. A cross-encoder reads the query
and the passage TOGETHER, which is a different and strictly better-informed judgement, and it is
the standard answer to exactly this step.

WHY IT IS HERE NOW AND WAS NOT BEFORE. The project has said for a long while that there is no
cross-encoder in production and none affordable without a GPU. That was true of self-hosting and
false of the account: `qwen3-reranker-8b` is one HTTP call on the same Fireworks key already in
use, ~200ms for a batch. The constraint was inherited rather than checked.

FAIL-OPEN, ALWAYS. If the endpoint errors, times out, or returns a short list, `order()` returns
None and every caller keeps its existing cosine ordering. A reranker is an improvement to a
working pipeline, never a dependency of one — the same rule the fact ledger follows.

⚠️ THE TRAP THIS IS BUILT AGAINST. "Drowning in Documents" measured rerankers going NEGATIVE as
the candidate pool grows: quality degrades past a point and several rerankers scored worse than
no reranking at large K. So the pool handed to it is CAPPED (`RERANK_POOL`), and the reranker is
used to ORDER a pool the retriever already vetted rather than to rescue a wide one.
"""
from __future__ import annotations

import hashlib
import json
import os

# ⚠️ RERANK IS FIREWORKS-ONLY, AND ONLY `RAG_RERANK` KEEPS IT OFF. Probed 2026-08-02: DeepInfra
# serves ZERO rerank models and has no /rerank endpoint — but that does NOT disable this path.
# `_RERANK_PROVIDER` below defaults to 'fireworks' REGARDLESS of LLM_PROVIDER, so `URL` resolves to
# the live https://api.fireworks.ai/inference/v1/rerank even on DeepInfra (measured). The single
# thing holding it shut is RAG_RERANK, which defaults to 0. Setting RAG_RERANK=1 is therefore NOT a
# no-op on DeepInfra: it spends a FIREWORKS_API_KEY. (An earlier version of this comment claimed
# the URL was empty on DeepInfra. It never was.)
from ... import provider as _provider

_RERANK_PROVIDER = os.environ.get("RAG_RERANK_PROVIDER", "fireworks").strip().lower()
MODEL = os.environ.get("RAG_RERANK_MODEL", "accounts/fireworks/models/qwen3-reranker-8b")
URL = os.environ.get("FIREWORKS_RERANK_URL") or _provider.rerank_url(_RERANK_PROVIDER)
ENABLED = os.environ.get("RAG_RERANK", "0") not in ("0", "", "false", "no")
POOL = int(os.environ.get("RAG_RERANK_POOL", "120"))
TIMEOUT = float(os.environ.get("RAG_RERANK_TIMEOUT", "45"))
DOC_CHARS = int(os.environ.get("RAG_RERANK_DOC_CHARS", "900"))
CACHE_DIR = os.path.expanduser(os.environ.get("RAG_RERANK_CACHE", "~/.cache/atmos_kg/rerank"))

_MEM: dict[str, list[float]] = {}


def _key(query, docs):
    h = hashlib.sha1()
    h.update(MODEL.encode())
    h.update(str(query).encode("utf-8", "ignore"))
    for d in docs:
        h.update(b"\x00")
        h.update(str(d)[:DOC_CHARS].encode("utf-8", "ignore"))
    return h.hexdigest()[:24]


def scores(query, docs):
    """-> list[float] aligned to docs, or None. Never raises."""
    docs = [str(d or "")[:DOC_CHARS] for d in docs]
    if not ENABLED or not docs or not str(query or "").strip():
        return None
    k = _key(query, docs)
    if k in _MEM:
        return _MEM[k]
    p = os.path.join(CACHE_DIR, f"{k}.json")
    if os.path.exists(p):
        try:
            v = json.load(open(p))
            if isinstance(v, list) and len(v) == len(docs):
                _MEM[k] = v
                return v
        except Exception:
            pass
    key = _provider.api_key(_RERANK_PROVIDER)
    if not key:
        return None
    try:
        import httpx
        r = httpx.post(URL, headers={"Authorization": f"Bearer {key}"}, timeout=TIMEOUT,
                       json={"model": MODEL, "query": str(query), "documents": docs})
        if r.status_code != 200:
            return None
        data = r.json().get("data") or []
        out = [0.0] * len(docs)
        for row in data:
            i = row.get("index")
            if isinstance(i, int) and 0 <= i < len(out):
                out[i] = float(row.get("relevance_score") or 0.0)
        # An endpoint that scored nothing is a failure wearing a success code.
        if not data or all(v == 0.0 for v in out):
            return None
    except Exception:
        return None
    _MEM[k] = out
    try:
        os.makedirs(CACHE_DIR, exist_ok=True)
        json.dump(out, open(p, "w"))
    except Exception:
        pass
    return out


def order(query, items, text_of, pool=None):
    """Reorder `items` best-first by cross-encoder score. Returns None if unavailable.

    Only the first `pool` items are sent — see the note above about rerankers degrading on wide
    pools. Anything past the cap keeps its incoming order and is appended after the reranked head,
    so the result is always a permutation of the input and never silently drops a candidate.
    """
    items = list(items)
    if not ENABLED or len(items) < 2:
        return None
    cap = int(pool or POOL)
    head, tail = items[:cap], items[cap:]
    sc = scores(query, [text_of(x) for x in head])
    if sc is None:
        return None
    ranked = [x for _, _, x in sorted(
        ((-s, i, x) for i, (s, x) in enumerate(zip(sc, head))))]
    return ranked + tail
