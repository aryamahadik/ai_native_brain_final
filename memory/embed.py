"""
memory.embed — the SHARED EmbeddingGemma 768-d space (never a second embedder).

Reuses brain.embedder (the same vector space the KG uses; works because the server runs
on the framework python that has torch). Loaded lazily + warmed in the background so the
hot path never blocks: callers check `ready()` and skip gracefully if the model is cold.
Vectors are L2-normalized, so cosine == dot product.
"""

import os
import threading
from collections import OrderedDict

import numpy as np

_model_loaded = threading.Event()
_warming = threading.Event()

# ── per-text vector memo (the chat hot path embeds the SAME query 2-3x per turn) ──────────
# A chat turn's `memory.recall_context` embeds the user's query INDEPENDENTLY in
# facts.recall_facts, episodic.recall and (on a case-file thread) grounding — the identical
# string, 2-3 full EmbeddingGemma forward passes, synchronously, BEFORE the model API is even
# called. One forward pass is ~27-62ms on an idle machine and was MEASURED at ~1.6s under load,
# so the duplicates were pure added latency on every single turn.
# This memo is keyed on the EXACT text, so a repeat within a turn is a dict hit and the vector is
# computed exactly once. It is NOT a semantic cache: a different string always recomputes.
# Bounded LRU (EMBED_CACHE_MAX) — the write path (remember_turn) embeds many distinct fact texts,
# so an unbounded dict would grow forever. Guarded by a lock (daemon threads write here too).
EMBED_CACHE_MAX = int(os.environ.get("MEMORY_EMBED_CACHE", "512"))
_vec_cache: "OrderedDict[str, np.ndarray]" = OrderedDict()
_vec_lock = threading.Lock()


def _cache_get(text):
    if EMBED_CACHE_MAX <= 0:
        return None
    with _vec_lock:
        v = _vec_cache.get(text)
        if v is not None:
            _vec_cache.move_to_end(text)
        return v


def _cache_put(text, vec):
    if EMBED_CACHE_MAX <= 0:
        return
    # Freeze it: callers share ONE array object, so a mutation would silently corrupt every
    # later hit. Nothing in memory/ writes to a query vector (cosine only reads), and this
    # turns any future attempt into a loud error instead of a heisenbug.
    try:
        vec.flags.writeable = False
    except Exception:
        pass
    with _vec_lock:
        _vec_cache[text] = vec
        _vec_cache.move_to_end(text)
        while len(_vec_cache) > EMBED_CACHE_MAX:
            _vec_cache.popitem(last=False)


def clear_cache():
    with _vec_lock:
        _vec_cache.clear()


def _embedder():
    """Lazy import so merely importing the package never loads the (~1GB) model."""
    from brain import embedder
    return embedder


def ensure_model():
    """Load the model once (blocking). Call from background threads only."""
    if _model_loaded.is_set():
        return True
    try:
        _embedder().get_model()
        _model_loaded.set()
        return True
    except Exception as e:
        print("[memory] embedder load failed:", e)
        return False


def warm_async():
    """Kick a one-shot background load so the next turn can recall."""
    if _model_loaded.is_set() or _warming.is_set():
        return
    _warming.set()

    def _t():
        try:
            ensure_model()
        finally:
            _warming.clear()

    threading.Thread(target=_t, daemon=True).start()


def ready():
    return _model_loaded.is_set()


def embed(text):
    """L2-normalized float32 vector for one string (model must be loaded).

    Memoised per exact text (see EMBED_CACHE_MAX) — a chat turn asks for the SAME query vector
    from 2-3 independent recall tiers, and each miss is a full forward pass on the request thread.
    The returned array is shared and READ-ONLY; copy it before mutating."""
    v = _cache_get(text)
    if v is not None:
        return v
    v = _embedder().embed([text])[0]
    _cache_put(text, v)
    return v


def embed_many(texts):
    """L2-normalized float32 matrix [len(texts), dim] in one batched call."""
    texts = list(texts)
    if not texts:
        return np.zeros((0, 0), dtype="float32")
    return _embedder().embed(texts)


def cosine(a, b):
    """Dot product of two L2-normalized vectors == cosine similarity."""
    a = np.asarray(a, dtype="float32")
    b = np.asarray(b, dtype="float32")
    if a.size == 0 or b.size == 0:
        return 0.0
    return float(np.dot(a, b))
