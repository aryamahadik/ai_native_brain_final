"""Persistent embedding cache — the single biggest accuracy-free speedup for a rebuild.

THE INSIGHT
-----------
An embedding is a PURE FUNCTION of (model, prompt, dim, text). `integration_raw` payloads are
immutable and `normalize`/`enrich` are deterministic, so the SAME signal produces the SAME
768-d vector on every run, forever. Yet a full `run_all` recomputes all ~13,000 of them from
scratch every single time — and the user re-runs the brain constantly.

MEASURED on this box: EmbeddingGemma does 82 texts/s on MPS and **50 texts/s on CPU** (6
threads, batch 16 — the production shape). That is ~2.6 min of pure model time per rebuild on
MPS and ~4.3 min on CPU, repeated in full on every run, to recompute vectors that are
bit-for-bit what we already had.

With this cache a re-run costs a hash lookup instead: **the model only sees genuinely NEW text.**

ACCURACY: zero cost, by construction. We store exactly the float32 bytes the model emitted and
return them unchanged, so a cache hit is byte-identical to a recompute — not an approximation.
The key includes the model id, the prompt name and the dim, so changing ANY of those (a model
upgrade, a prompt change) misses every entry rather than silently mixing vector spaces — which
is the failure CLAUDE.md warns about for embedding migrations.

Storage is SQLite (one file, WAL, concurrent-safe) rather than one file per vector: at 500k
signals that would be 500k inodes. ~3 KB/row → ~1.5 GB at 500k, which is why there is a size
cap and a `--clear`.

Knobs: BRAIN_EMBED_CACHE (0 disables) · BRAIN_EMBED_CACHE_PATH · BRAIN_EMBED_CACHE_MAX_MB.
"""
import hashlib
import os
import sqlite3
import threading

import numpy as np

from . import config

_ENABLED = os.environ.get("BRAIN_EMBED_CACHE", "1") not in ("0", "false", "")
_PATH = os.environ.get(
    "BRAIN_EMBED_CACHE_PATH",
    os.path.expanduser("~/.cache/atmos_kg/embed_cache.sqlite3"))
_MAX_MB = int(os.environ.get("BRAIN_EMBED_CACHE_MAX_MB", "4096"))

_conn = None
_lock = threading.Lock()
_stats = {"hits": 0, "misses": 0, "writes": 0, "errors": 0}


def enabled():
    return _ENABLED


def stats():
    return dict(_stats)


def _db():
    global _conn
    if _conn is not None:
        return _conn
    with _lock:
        if _conn is None:
            os.makedirs(os.path.dirname(_PATH), exist_ok=True)
            # check_same_thread=False + our own lock: the pipeline embeds from one thread at a
            # time, but the server may call embed() from a threadpool worker.
            c = sqlite3.connect(_PATH, check_same_thread=False, timeout=30)
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("PRAGMA synchronous=NORMAL")   # durability of a CACHE is not critical
            c.execute("CREATE TABLE IF NOT EXISTS vec ("
                      "k TEXT PRIMARY KEY, v BLOB NOT NULL, n INTEGER NOT NULL)")
            c.commit()
            _conn = c
    return _conn


def key(text, model=None, prompt=None, dim=None):
    """Cache key. Includes model/prompt/dim so a change MISSES rather than mixing spaces."""
    h = hashlib.sha1()
    h.update((model or config.EMBED_MODEL).encode("utf-8"))
    h.update(b"\x00")
    h.update(str(prompt if prompt is not None else config.EMBED_PROMPT).encode("utf-8"))
    h.update(b"\x00")
    h.update(str(dim or config.EMBED_DIM).encode("utf-8"))
    h.update(b"\x00")
    h.update((text or "").encode("utf-8"))
    return h.hexdigest()


def get_many(texts, model=None, prompt=None, dim=None):
    """Return {index: vector} for texts already cached. Never raises."""
    out = {}
    if not _ENABLED or not texts:
        return out
    try:
        want = int(dim or config.EMBED_DIM)
        keys = [key(t, model, prompt, dim) for t in texts]
        by_key = {}
        for i, k in enumerate(keys):
            by_key.setdefault(k, []).append(i)
        db = _db()
        uniq = list(by_key)
        with _lock:
            for off in range(0, len(uniq), 800):     # SQLite parameter limit is ~999
                chunk = uniq[off:off + 800]
                q = f"SELECT k, v, n FROM vec WHERE k IN ({','.join('?' * len(chunk))})"
                for k, blob, n in db.execute(q, chunk):
                    if n != want:
                        continue
                    vec = np.frombuffer(blob, dtype="float32")
                    if vec.size != want:
                        continue
                    for i in by_key.get(k, ()):
                        out[i] = vec           # read-only view; embed() copies into its matrix
        _stats["hits"] += len(out)
        _stats["misses"] += len(texts) - len(out)
    except Exception:
        _stats["errors"] += 1
    return out


def put_many(texts, vecs, model=None, prompt=None, dim=None):
    """Store vectors for texts. Best-effort — a cache write must never break a run."""
    if not _ENABLED or not texts:
        return
    try:
        want = int(dim or config.EMBED_DIM)
        rows = []
        seen = set()
        for t, v in zip(texts, vecs):
            arr = np.asarray(v, dtype="float32")
            if arr.size != want:
                continue
            k = key(t, model, prompt, dim)
            if k in seen:
                continue
            seen.add(k)
            rows.append((k, arr.tobytes(), want))
        if not rows:
            return
        db = _db()
        with _lock:
            db.executemany("INSERT OR REPLACE INTO vec (k, v, n) VALUES (?, ?, ?)", rows)
            db.commit()
        _stats["writes"] += len(rows)
        _maybe_trim()
    except Exception:
        _stats["errors"] += 1


def _maybe_trim():
    """Keep the cache file under the cap. Cheap check; only acts when actually over."""
    try:
        if _MAX_MB <= 0 or not os.path.exists(_PATH):
            return
        mb = os.path.getsize(_PATH) / (1024 * 1024)
        if mb <= _MAX_MB:
            return
        db = _db()
        with _lock:
            # Drop the oldest ~25% by rowid (insertion order) — a plain LRU would need an access
            # column and a write on every hit, which would cost more than it saves.
            n = db.execute("SELECT count(*) FROM vec").fetchone()[0]
            db.execute("DELETE FROM vec WHERE rowid IN "
                       "(SELECT rowid FROM vec ORDER BY rowid LIMIT ?)", (max(1, n // 4),))
            db.commit()
            db.execute("VACUUM")
    except Exception:
        _stats["errors"] += 1


def clear():
    try:
        db = _db()
        with _lock:
            db.execute("DELETE FROM vec")
            db.commit()
            db.execute("VACUUM")
        return True
    except Exception:
        return False


def info():
    try:
        db = _db()
        with _lock:
            n = db.execute("SELECT count(*) FROM vec").fetchone()[0]
        mb = os.path.getsize(_PATH) / (1024 * 1024) if os.path.exists(_PATH) else 0.0
        return {"enabled": _ENABLED, "path": _PATH, "entries": n, "size_mb": round(mb, 1),
                "cap_mb": _MAX_MB, **_stats}
    except Exception as e:
        return {"enabled": _ENABLED, "path": _PATH, "error": f"{type(e).__name__}: {e}"}


def main():
    import argparse
    import json
    ap = argparse.ArgumentParser(description="Persistent embedding cache")
    ap.add_argument("--clear", action="store_true")
    args = ap.parse_args()
    if args.clear:
        print("cleared" if clear() else "clear failed")
    print(json.dumps(info(), indent=2))


if __name__ == "__main__":
    main()
