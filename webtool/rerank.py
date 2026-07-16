"""Cross-encoder RERANKER — the precision lever that makes our web search beat keyword ranking.

After SearXNG + RRF give us a candidate pool, a cross-encoder (BAAI/bge-reranker-v2-m3, cached locally)
scores each candidate's (query, title+snippet) pair for TRUE relevance — so the read budget is spent on
the most relevant pages, not just the most keyword-matched. This is exactly what Perplexity/Exa do with a
neural reranker. Model-local, free, fast (~ms/pair on MPS).

Lazy singleton (import is free; the model loads on first rerank), thread-safe, and FAIL-OPEN: any load or
scoring error returns the input order unchanged so a search NEVER breaks because of the reranker.
"""
import threading

from . import config

_model = None
# The PROCESS-WIDE torch model-load lock (defined in brain/embedder.py). It must be SHARED, not a local
# one: transformers loads via accelerate's `init_empty_weights()`, whose meta-device context is GLOBAL,
# not per-thread — so this CrossEncoder loading at the same moment as EmbeddingGemma made one of them come
# out on `meta` ("Cannot copy out of meta tensor", the reranker-unavailable error below). A private lock
# here excluded nothing. Import is lazy + fail-soft so webtool never hard-depends on brain at import time.
try:
    from brain.embedder import MODEL_LOAD_LOCK as _lock
except Exception:                                                 # pragma: no cover — degrade, don't crash
    _lock = threading.RLock()
_failed = False   # once the model fails to load, don't retry every call (degrade silently)


def _resolve_device(dev):
    if dev and dev != "auto":
        return dev
    try:
        import torch
        if torch.backends.mps.is_available():
            return "mps"
        if torch.cuda.is_available():
            return "cuda"
    except Exception:
        pass
    return "cpu"


def available():
    return bool(getattr(config, "RERANK_ENABLED", True)) and not _failed


def _get_model():
    global _model, _failed
    if _model is not None or _failed:
        return _model
    with _lock:
        if _model is not None or _failed:
            return _model
        try:
            from sentence_transformers import CrossEncoder
            _model = CrossEncoder(config.RERANK_MODEL, max_length=config.RERANK_MAX_LEN,
                                  device=_resolve_device(config.RERANK_DEVICE))
        except Exception as e:                                    # noqa: BLE001 — degrade, never crash a turn
            print(f"[webtool.rerank] reranker unavailable ({type(e).__name__}: {str(e)[:160]}) — "
                  f"falling back to RRF order", flush=True)
            _failed = True
            _model = None
    return _model


def _passage(r):
    """The text the reranker scores against the query: title + snippet (+ domain for authority signal)."""
    title = (r.get("title") or "").strip()
    snip = (r.get("snippet") or r.get("content") or "").strip()
    dom = (r.get("domain") or "").strip()
    txt = f"{title}\n{snip}".strip()
    if dom and dom not in txt:
        txt = f"[{dom}] {txt}"
    return txt[:1200] or (r.get("url") or "")


def rerank(query, results, top_k=None):
    """Reorder `results` by cross-encoder relevance to `query`. Returns a NEW list (best first); each result
    gets a `rerank_score` (0..1). Fail-open: on any error returns `results` unchanged. `top_k` caps how many
    are scored (the pool is already RRF-ranked, so scoring the top pool is enough)."""
    if not query or not results or not available():
        return results
    m = _get_model()
    if m is None:
        return results
    pool_n = top_k or getattr(config, "RERANK_POOL", 30)
    head = results[:pool_n]
    tail = results[pool_n:]
    try:
        scores = m.predict([(query, _passage(r)) for r in head])
    except Exception as e:                                        # noqa: BLE001
        print(f"[webtool.rerank] predict failed ({type(e).__name__}) — keeping RRF order", flush=True)
        return results
    for r, s in zip(head, scores):
        r["rerank_score"] = round(float(s), 4)
    ranked = sorted(head, key=lambda r: -r.get("rerank_score", 0.0))
    return ranked + tail




def warm():
    """Optionally pre-load the model in the background (so the first real query isn't slowed by the ~4s load)."""
    try:
        threading.Thread(target=_get_model, daemon=True).start()
    except Exception:
        pass
