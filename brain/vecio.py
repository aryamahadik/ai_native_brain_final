"""ONE codec for stored embedding vectors — dual-format, backward compatible.

WHY
---
Embeddings are stored in ArcadeDB as text. The original format is a JSON array of floats
rounded to 6dp. MEASURED on a 768-d vector (min-of-300):

    json.dumps([round(float(x), 6) for x in v])   1122.3 us    7,587 bytes   lossy (~5e-7)
    base64(v.astype('float32').tobytes())             7.2 us    4,096 bytes   EXACT

That is 156x cheaper to write and 1.85x smaller at rest — and embeddings are by far the widest
column in the database, so halving them halves the I/O of every read that touches one. At 500k
signals the JSON form is ~3.8 GB of vector text; base64 is ~2.0 GB.

DESIGN — the part that makes this safe
--------------------------------------
`decode()` accepts BOTH formats and is what every reader now calls. A value that starts with
'[' is JSON; anything else is tried as base64. So:

  * existing JSON rows keep working forever — no migration required, no downtime;
  * the writer can be flipped per-deployment (BRAIN_VECTOR_FORMAT) and flipped BACK, because
    both formats remain readable either way;
  * a half-migrated database is a normal, supported state.

⚠️ DO NOT use `np.round(v, 6).tolist()` as a "faster JSON" — MEASURED: it is no faster
(977 us vs 1122 us) and produces a string TWICE as long (15,571 vs 7,587 bytes), because
rounding a float32 then widening to float64 for repr re-expands the digits
(0.12345600128173828). Either keep the float64 round or move to base64.
"""
import base64
import json

import numpy as np

from . import config

_B64_PREFIX = "b64:"


def encode(vec, fmt=None):
    """Serialize a vector for storage. fmt: 'json' | 'base64' (default from config)."""
    fmt = (fmt or getattr(config, "VECTOR_FORMAT", "json") or "json").lower()
    arr = np.asarray(vec, dtype="float32")
    if fmt in ("base64", "b64"):
        # Tagged so decode() never has to guess, and so a human reading the row can tell.
        return _B64_PREFIX + base64.b64encode(arr.tobytes()).decode("ascii")
    # JSON path: round in float64 so the 6dp rounding survives repr (see the module note).
    return json.dumps(np.asarray(vec, dtype="float64").round(6).tolist())


def decode(value, dim=None):
    """Parse a stored vector in EITHER format -> float32 ndarray, or None if unusable.

    Accepts: a tagged base64 string, an untagged base64 string, a JSON array string, an
    already-parsed list, or an ndarray. Never raises — a malformed value returns None, which
    every caller already treats as 'no vector'.
    """
    if value is None:
        return None
    want = int(dim or config.EMBED_DIM)

    if isinstance(value, np.ndarray):
        arr = value.astype("float32", copy=False)
        return arr if arr.size == want else None

    if isinstance(value, (list, tuple)):
        try:
            arr = np.asarray(value, dtype="float32")
        except Exception:
            return None
        return arr if arr.size == want else None

    if not isinstance(value, str):
        return None
    s = value.strip()
    if not s:
        return None

    if s.startswith(_B64_PREFIX):
        s = s[len(_B64_PREFIX):]
    elif s.startswith("["):
        try:
            arr = np.asarray(json.loads(s), dtype="float32")
        except Exception:
            return None
        return arr if arr.size == want else None

    # untagged: try base64, then fall back to JSON (covers any legacy shape)
    try:
        arr = np.frombuffer(base64.b64decode(s, validate=True), dtype="float32")
        if arr.size == want:
            return arr.copy()          # frombuffer is read-only; callers may mutate
    except Exception:
        pass
    try:
        arr = np.asarray(json.loads(s), dtype="float32")
        return arr if arr.size == want else None
    except Exception:
        return None


def decode_many(values, dim=None):
    """Decode a sequence, dropping unusable entries. Returns (ndarray[n, dim], kept_indices)."""
    vecs, keep = [], []
    for i, v in enumerate(values):
        d = decode(v, dim)
        if d is not None:
            vecs.append(d)
            keep.append(i)
    if not vecs:
        return np.zeros((0, int(dim or config.EMBED_DIM)), dtype="float32"), []
    return np.vstack(vecs), keep
