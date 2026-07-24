"""Read-path embedding via the RESIDENT kg_worker — the fix for "investigations are slow even on
small data". A fresh investigate_all subprocess otherwise cold-loads the ~1GB EmbeddingGemma
(~15-30s) on its first embed call, EVERY run, even though the resident kg_worker already has the
model warm behind its /embed endpoint. This routes the investigation's query/scope embeddings to
that warm worker instead.

Drop-in for `brain.embedder`: `embed()` calls the worker's /embed (L2-normalized, same 768-d space);
on ANY failure — worker down, 503 cold, timeout, shape mismatch — it FALLS BACK to the in-process
model, so there is zero regression (worst case = today's behavior). Every other attribute
(ensure_model / ready / warm / MODEL_LOAD_LOCK / …) forwards to the real embedder.

Only imported by INVESTIGATION-ONLY modules (investigate_all / scope / ppr), never by the worker
itself, so the worker never HTTP-calls its own /embed (no recursion, no self-lock). Knob
READ_EMBED_VIA_WORKER (default on); READ_EMBED_WORKER_TIMEOUT.
"""
from __future__ import annotations

import os
import time

import numpy as np

from .. import config
from .. import embedder as _real

_PORT = int(os.environ.get("AGENT_KG_WORKER_PORT", "8011"))
_URL = os.environ.get("KG_WORKER_URL") or f"http://127.0.0.1:{_PORT}"
_ON = os.environ.get("READ_EMBED_VIA_WORKER", "1") not in ("0", "false", "")
_TOKEN = os.environ.get("ATMOS_INTERNAL_TOKEN", "")
_TIMEOUT = float(os.environ.get("READ_EMBED_WORKER_TIMEOUT", "45"))
_RETRY_COOLDOWN = float(os.environ.get("READ_EMBED_WORKER_COOLDOWN", "20"))
# In the worker's OWN process, always use the real embedder (never route to self).
_IS_WORKER = os.environ.get("KG_WORKER_SELF") == "1"

_down_until = 0.0   # after a failure, skip the worker briefly so we don't add probe latency per call


def _headers():
    h = {"Content-Type": "application/json"}
    if _TOKEN:
        h["X-Atmos-Internal"] = _TOKEN     # the worker's internal-auth header (inherited via env)
    return h


def _via_worker(texts):
    global _down_until
    if time.time() < _down_until:
        return None
    try:
        import httpx
        r = httpx.post(f"{_URL}/embed", json={"texts": [str(t) for t in texts]},
                       headers=_headers(), timeout=_TIMEOUT)
        if r.status_code == 200:
            d = r.json()
            if d.get("ok") and d.get("vectors"):
                a = np.asarray(d["vectors"], dtype="float32")
                if a.ndim == 2 and a.shape[0] == len(texts) and a.shape[1] == config.EMBED_DIM:
                    return a
        # 503 = embedder cold on the worker → back off, fall back to the local model for now
    except Exception:
        pass
    _down_until = time.time() + _RETRY_COOLDOWN
    return None


def embed(texts, prompt_name=None, batch_size=None):
    """L2-normalized [n, 768] float32 — identical contract to brain.embedder.embed."""
    if _ON and not _IS_WORKER and texts is not None and len(texts) > 0:
        v = _via_worker(list(texts))
        if v is not None:
            return v
    return _real.embed(texts, prompt_name=prompt_name, batch_size=batch_size)


def __getattr__(name):
    """Forward everything else (ensure_model / ready / warm / MODEL_LOAD_LOCK / …) to the real embedder."""
    return getattr(_real, name)
