"""Persistent cache for DETERMINISTIC model outputs (GLiNER2 extraction, NLI scores).

Same insight as brain/embed_cache, applied to the other two heavy models:

  * GLiNER2 NER+RE output is a pure function of (model, entity types, relation types,
    thresholds, text).
  * The NLI entailment score is a pure function of (model, premise, hypothesis).

`integration_raw` payloads are immutable and `normalize`/`verbalize` are deterministic, so a
rebuild re-runs both models over text whose answers it already computed. §2.T (GLiNER2) is the
single most expensive stage in the pipeline — it runs TWO encoder passes per text — and §2.V
re-scores every text-lane triple.

ACCURACY: zero cost. We store the model's own output verbatim (JSON) and return it unchanged, so
a hit is identical to a recompute — not an approximation. The key includes the model id and every
threshold, so changing any of them misses every entry instead of returning stale answers under
new settings.

Values are small JSON blobs (an entity/triple list, or one float), so SQLite handles this
comfortably at 500k rows.

Knobs: BRAIN_MODEL_CACHE (0 disables) · BRAIN_MODEL_CACHE_PATH · BRAIN_MODEL_CACHE_MAX_MB.
"""
import hashlib
import json
import os
import sqlite3
import threading

_ENABLED = os.environ.get("BRAIN_MODEL_CACHE", "1") not in ("0", "false", "")
_PATH = os.environ.get(
    "BRAIN_MODEL_CACHE_PATH",
    os.path.expanduser("~/.cache/atmos_kg/model_cache.sqlite3"))
_MAX_MB = int(os.environ.get("BRAIN_MODEL_CACHE_MAX_MB", "2048"))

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
            c = sqlite3.connect(_PATH, check_same_thread=False, timeout=30)
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("PRAGMA synchronous=NORMAL")
            c.execute("CREATE TABLE IF NOT EXISTS out (k TEXT PRIMARY KEY, v TEXT NOT NULL)")
            c.commit()
            _conn = c
    return _conn


def key(namespace, *parts):
    """Stable key over the namespace + every input that can change the output."""
    h = hashlib.sha1()
    h.update(str(namespace).encode("utf-8"))
    for p in parts:
        h.update(b"\x00")
        h.update((p if isinstance(p, str) else json.dumps(p, sort_keys=True, default=str))
                 .encode("utf-8"))
    return h.hexdigest()


def get_many(keys):
    """{key: value} for cached keys. Never raises."""
    out = {}
    if not _ENABLED or not keys:
        return out
    try:
        db = _db()
        uniq = list(dict.fromkeys(keys))
        with _lock:
            for off in range(0, len(uniq), 800):     # SQLite parameter limit
                chunk = uniq[off:off + 800]
                q = f"SELECT k, v FROM out WHERE k IN ({','.join('?' * len(chunk))})"
                for k, v in db.execute(q, chunk):
                    try:
                        out[k] = json.loads(v)
                    except Exception:
                        pass
        _stats["hits"] += len(out)
        _stats["misses"] += len(uniq) - len(out)
    except Exception:
        _stats["errors"] += 1
    return out


def put_many(items):
    """items: iterable of (key, json-serializable value). Best-effort."""
    if not _ENABLED:
        return
    try:
        rows = []
        for k, v in items:
            try:
                rows.append((k, json.dumps(v, default=str)))
            except Exception:
                continue
        if not rows:
            return
        db = _db()
        with _lock:
            db.executemany("INSERT OR REPLACE INTO out (k, v) VALUES (?, ?)", rows)
            db.commit()
        _stats["writes"] += len(rows)
        _maybe_trim()
    except Exception:
        _stats["errors"] += 1


def _maybe_trim():
    try:
        if _MAX_MB <= 0 or not os.path.exists(_PATH):
            return
        if os.path.getsize(_PATH) / (1024 * 1024) <= _MAX_MB:
            return
        db = _db()
        with _lock:
            n = db.execute("SELECT count(*) FROM out").fetchone()[0]
            db.execute("DELETE FROM out WHERE rowid IN "
                       "(SELECT rowid FROM out ORDER BY rowid LIMIT ?)", (max(1, n // 4),))
            db.commit()
            db.execute("VACUUM")
    except Exception:
        _stats["errors"] += 1


def clear():
    try:
        db = _db()
        with _lock:
            db.execute("DELETE FROM out")
            db.commit()
            db.execute("VACUUM")
        return True
    except Exception:
        return False


def info():
    try:
        db = _db()
        with _lock:
            n = db.execute("SELECT count(*) FROM out").fetchone()[0]
        mb = os.path.getsize(_PATH) / (1024 * 1024) if os.path.exists(_PATH) else 0.0
        return {"enabled": _ENABLED, "path": _PATH, "entries": n,
                "size_mb": round(mb, 1), "cap_mb": _MAX_MB, **_stats}
    except Exception as e:
        return {"enabled": _ENABLED, "path": _PATH, "error": f"{type(e).__name__}: {e}"}


def main():
    import argparse
    ap = argparse.ArgumentParser(description="Deterministic model-output cache")
    ap.add_argument("--clear", action="store_true")
    args = ap.parse_args()
    if args.clear:
        print("cleared" if clear() else "clear failed")
    print(json.dumps(info(), indent=2))


if __name__ == "__main__":
    main()
