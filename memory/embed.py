"""
memory.embed — the SHARED EmbeddingGemma 768-d space (never a second embedder).

Reuses brain.embedder (the same vector space the KG uses; works because the server runs
on the framework python that has torch). Loaded lazily + warmed in the background so the
hot path never blocks: callers check `ready()` and skip gracefully if the model is cold.
Vectors are L2-normalized, so cosine == dot product.
"""

import threading

import numpy as np

_model_loaded = threading.Event()
_warming = threading.Event()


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
    """L2-normalized float32 vector for one string (model must be loaded)."""
    return _embedder().embed([text])[0]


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
