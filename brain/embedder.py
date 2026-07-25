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

# PROCESS-WIDE torch MODEL-LOAD LOCK — every torch model load in this process must hold it.
#
# THE BUG IT FIXES: `[memory] embedder load failed … Cannot copy out of meta tensor` (and the same error
# killing webtool's reranker), preceded by `UserWarning: for linear.weight: copying from a non-meta
# parameter in the checkpoint to a meta parameter … which is a no-op`. transformers loads with
# `low_cpu_mem_usage`, which uses accelerate's `init_empty_weights()` — and that context sets the meta
# device **GLOBALLY, NOT per-thread**. PROVEN: build a module in thread B while thread A is inside
# `init_empty_weights()` and B's weights come out on `meta`. Its `load_state_dict` then silently no-ops
# (hence the warning) and the later `.to(mps)` raises "Cannot copy out of meta tensor".
# The loaders each had their OWN lock (brain/embedder + webtool/rerank), so they never excluded each
# other: the server warms EmbeddingGemma and the CrossEncoder concurrently at startup (their log lines
# land in the SAME second) → whichever lost the race got meta tensors and failed. This is why it was
# INTERMITTENT and why the model loads perfectly in a fresh process.
# One shared lock = model loads are serialized = the meta context can never span another loader.
# RLock so a nested/re-entrant load (a loader that pulls in another model) can't self-deadlock.
MODEL_LOAD_LOCK = threading.RLock()
_lock = MODEL_LOAD_LOCK          # back-compat alias for this module's existing uses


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


# ── CPU THREAD BUDGET (2026-07-25) ───────────────────────────────────────────────────────
# torch thread count was NEVER set anywhere in brain/. That matters on the production box,
# which is 8-core CPU-ONLY and ALSO serves the web app for 5-7 users:
#   * left at the default, torch grabs every core and starves the app during a brain run;
#   * on a machine where another process already pinned it low, the models crawl.
# Neither is acceptable, so the budget is explicit and leaves headroom by construction.
# Default = max(1, cores - 2): 6 threads on an 8-core box, so uvicorn + ArcadeDB keep 2.
# Knob: BRAIN_TORCH_THREADS (0/unset = the cores-2 default).
#
# Also pinned: OMP/MKL env vars. Some BLAS backends read those INSTEAD of torch's setting, and
# they must be set BEFORE the native libs initialize, which is why this runs at model-load time
# rather than deep inside a stage.
_threads_set = False


def _apply_thread_budget():
    global _threads_set
    if _threads_set:
        return
    _threads_set = True
    import os as _os
    try:
        import torch
        want = int(_os.environ.get("BRAIN_TORCH_THREADS", "0") or 0)
        if want <= 0:
            want = max(1, (_os.cpu_count() or 4) - 2)
        for var in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS",
                    "NUMEXPR_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
            _os.environ.setdefault(var, str(want))
        torch.set_num_threads(want)
        try:
            torch.set_num_interop_threads(1)   # inter-op parallelism fights the intra-op pool
        except RuntimeError:
            pass                               # already initialized — fine, intra-op is what matters
    except Exception:
        pass


def resolved_batch_size(explicit=None):
    """Batch size for THIS device.

    A GPU wants a big batch to stay saturated; a CPU does not — beyond a point a larger batch
    just inflates the padded matrix and the per-batch memory spike without improving
    throughput. config.EMBED_BATCH (128) was tuned for MPS; on CPU a smaller batch is both
    faster and much kinder to a box that is simultaneously serving requests.
    Vectors are batch-independent, so this NEVER changes an embedding.
    """
    if explicit:
        return int(explicit)
    if _resolve_device(config.EMBED_DEVICE) == "cpu":
        return int(getattr(config, "EMBED_BATCH_CPU", 32))
    return int(config.EMBED_BATCH)


def get_model():
    """Load (once) and return the SentenceTransformer. Raises a clear error if the
    model can't be loaded (e.g. gated weights with no HF token)."""
    global _model
    if _model is None:
        _apply_thread_budget()      # must precede the first native-lib init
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
        "batch_size": resolved_batch_size(batch_size),   # device-aware; CPU wants a smaller batch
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
