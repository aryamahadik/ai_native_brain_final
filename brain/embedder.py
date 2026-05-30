"""Shared embedding model — ONE instance for Stage 1.4 (semantic dedup) and
Stage 2 (embed), which is the whole point of the EmbeddingGemma upgrade: one
model, one 768-d vector space, zero dimension drift.

The model is loaded lazily on first encode(), so merely importing this module
never triggers the (gated, ~1GB) download. Embeddings are L2-normalized so that
cosine similarity == dot product, which is what the HNSW 'cosine' space expects.
"""
import threading

import numpy as np

from . import config

_model = None
_lock = threading.Lock()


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


def get_model():
    """Load (once) and return the SentenceTransformer. Raises a clear error if the
    model can't be loaded (e.g. gated weights with no HF token)."""
    global _model
    if _model is None:
        with _lock:
            if _model is None:
                try:
                    from sentence_transformers import SentenceTransformer
                except ImportError as e:  # pragma: no cover
                    raise RuntimeError(
                        "sentence-transformers is required — install with: "
                        "pip install sentence-transformers"
                    ) from e
                try:
                    _model = SentenceTransformer(config.EMBED_MODEL, device=_resolve_device(config.EMBED_DEVICE))
                except Exception as e:
                    raise RuntimeError(
                        f"Could not load embedding model '{config.EMBED_MODEL}'. "
                        f"If it is a gated model (EmbeddingGemma), accept the license on "
                        f"HuggingFace and run `huggingface-cli login`. Underlying error: {e}"
                    ) from e
    return _model


def embed(texts, prompt_name=None, batch_size=None):
    """Return L2-normalized float32 embeddings as a numpy array [len(texts), dim]."""
    if not texts:
        return np.zeros((0, config.EMBED_DIM), dtype="float32")
    model = get_model()
    kwargs = {
        "normalize_embeddings": True,
        "batch_size": batch_size or config.EMBED_BATCH,
        "convert_to_numpy": True,
        "show_progress_bar": False,
    }
    prompt = prompt_name if prompt_name is not None else config.EMBED_PROMPT
    if prompt:
        try:
            return model.encode(texts, prompt_name=prompt, **kwargs).astype("float32")
        except (ValueError, KeyError):
            # model doesn't define this prompt name -> fall back to default encoding
            pass
    return model.encode(texts, **kwargs).astype("float32")
