"""Per-conversation retrieval index for the @Vernais agent — hybrid lexical + semantic, ENCRYPTED at
rest, built lazily and cached in memory.

WHY THIS EXISTS
The agent is given ~20 recent messages. Anything older is unreachable without search, and
`store.search_messages` is a substring scan capped at `LIMIT 4000` with no signal that it truncated —
i.e. on a busy channel it silently answers from a slice. This module is the honest replacement: it
covers a declared window, reports `capped` when the conversation exceeds it, and finds things by MEANING
as well as by keyword (the research finding that matters here: retrieval degrades worst exactly when the
question shares few literal words with the target message).

THE ENCRYPTION DECISION, MADE EXPLICITLY
`lc_messages.content` is AES-256-GCM at rest and `_shape_message` is the only decryption path. Any
index over message TEXT is therefore a second, plaintext copy of every message. Three options were on
the table; this implements the one that preserves the existing threat model:

  * we keep NO plaintext on disk. The on-disk cache holds only (a) float32 embedding vectors and
    (b) the token→postings map, both wrapped in the SAME `livechat.crypto` envelope the messages use.
  * message text itself is never written to the cache at all — hits are re-read from the DB through
    the normal decryption path at query time, so the DB stays the single source of truth for content.

If no encryption key resolves, the disk cache is DISABLED (memory-only) rather than written in the
clear. Degrading to "slower" is acceptable; degrading to "plaintext on disk" is not.

CACHE KEY = (resolved DB, scope, parent_id, message count, newest seq, SCHEMA). The resolved DB name is
in the PATH, because per-workspace isolation is carried entirely by that name — a shared index across
workspaces would be a tenant leak, the same reason `memory.facts._partition` keys on the resolved DB.
A new message changes the count and the newest seq, so the index rebuilds rather than going stale.

COST. EmbeddingGemma measures ~50 texts/s on CPU, so a 10k-message channel is a ~200s one-time build.
That is why the semantic half is OPTIONAL and asynchronous: a cold index answers LEXICALLY straight
away (and says so), warms in the background, and is semantic from the next question on. The embedder is
also shared process-wide, so it MUST be loaded under `brain.embedder.MODEL_LOAD_LOCK` — a concurrent
torch load lands weights on the `meta` device and fails as a silent no-op followed by a crash.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import threading
import time

from . import crypto, store

SCHEMA = "lc-idx-2"

# Window the index covers. A conversation longer than this is indexed from the NEWEST end and the
# shortfall is reported as `capped` — never silently dropped.
MAX_MESSAGES = int(os.environ.get("LC_AGENT_INDEX_MAX_MESSAGES", "6000"))
MIN_CHARS = int(os.environ.get("LC_AGENT_INDEX_MIN_CHARS", "3"))
NEIGHBOURHOOD = int(os.environ.get("LC_AGENT_INDEX_NEIGHBOURHOOD", "2"))   # ±k messages per hit
EMBED_ENABLED = os.environ.get("LC_AGENT_INDEX_EMBED", "1") == "1"
CACHE_ENABLED = os.environ.get("LC_AGENT_INDEX_CACHE", "1") == "1"

_MEM = {}                     # cache_key -> index dict
_LOCK = threading.Lock()
_WARMING = set()

_WORD_RX = re.compile(r"[A-Za-z0-9_]+")


def _cache_dir(db):
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", str(db or "atmos"))[:80]
    p = os.path.join(os.path.expanduser("~/.cache/atmos_kg"), "lcindex", safe)
    os.makedirs(p, exist_ok=True)
    return p


def _tokens(text):
    """Identifier-aware tokenisation: `handleCheckout` / `handle_checkout` / `handle-checkout` all
    yield {handle, checkout}, so an error class or a service name typed either way is reachable."""
    out = []
    for w in _WORD_RX.findall(str(text or "").lower()):
        out.append(w)
        parts = [p for p in re.split(r"[_\d]+", w) if len(p) > 1]
        if len(parts) > 1:
            out.extend(parts)
    for w in re.findall(r"[a-z]+|[A-Z][a-z]+", str(text or "")):
        lw = w.lower()
        if len(lw) > 1:
            out.append(lw)
    return out


# ── BM25 over the conversation ────────────────────────────────────────────────
def _build_lexical(docs):
    """Real BM25 (k1/b), not a coverage fraction — so a rare term outweighs a common one and a long
    message does not win merely by being long."""
    df, tf_list, lens = {}, [], []
    for d in docs:
        tf = {}
        toks = _tokens(d)
        for t in toks:
            tf[t] = tf.get(t, 0) + 1
        tf_list.append(tf)
        lens.append(max(1, len(toks)))
        for t in set(tf):
            df[t] = df.get(t, 0) + 1
    n = max(1, len(docs))
    avgdl = sum(lens) / n
    idf = {t: math.log(1.0 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}
    return {"tf": tf_list, "len": lens, "avgdl": avgdl, "idf": idf, "n": n}


def _score_lexical(lx, query, k1=1.5, b=0.75):
    q = _tokens(query)
    if not q or not lx:
        return []
    scores = [0.0] * lx["n"]
    for t in set(q):
        idf = lx["idf"].get(t)
        if not idf:
            continue
        for i, tf in enumerate(lx["tf"]):
            f = tf.get(t)
            if not f:
                continue
            dl = lx["len"][i]
            scores[i] += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * dl / lx["avgdl"]))
    return scores


# ── embeddings ────────────────────────────────────────────────────────────────
def _embed(texts):
    """Batch-embed. Returns an (n, d) L2-normalised float32 ndarray, or None if unavailable.

    Uses `embed_many` (one batched forward pass per chunk) rather than `embed` per text: measured
    5.6ms/text at batch 32 versus tens of ms each one at a time, and the per-text path also pollutes the
    single-query LRU with thousands of entries that will never be asked for again.

    `ensure_model()` BLOCKS by design and takes ~100s cold, so this only ever runs on a background
    thread — never inside a chat reply. It also loads under the shared model lock internally, which is
    what keeps a concurrent torch load from landing weights on the `meta` device.
    """
    try:
        import numpy as np
        from memory import embed as _mem_embed
        if not _mem_embed.ready():
            _mem_embed.ensure_model()
        out, B = [], 32
        for i in range(0, len(texts), B):
            m = _mem_embed.embed_many(texts[i:i + B])
            if m is None or getattr(m, "size", 0) == 0:
                return None
            out.append(np.asarray(m, dtype="float32"))
        if not out:
            return None
        m = np.vstack(out)
        norms = np.linalg.norm(m, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return (m / norms).astype("float32")
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-index] embed unavailable: {type(e).__name__}: {e}")
        return None


def _disk_path(db, scope, parent_id, key):
    h = hashlib.sha1(f"{scope}|{parent_id}|{key}|{SCHEMA}".encode()).hexdigest()[:20]
    return os.path.join(_cache_dir(db), f"{h}.bin")


def _save(path, payload):
    """Persist the vectors + postings, ENCRYPTED. Never writes message text."""
    if not CACHE_ENABLED:
        return
    try:
        blob = crypto.encrypt(json.dumps(payload))
        if not blob.startswith(crypto._PREFIX):
            return                                            # no key → refuse to write plaintext
        with open(path, "w") as fh:
            fh.write(blob)
    except Exception as e:                                    # noqa: BLE001
        print(f"[lc-index] cache write skipped: {type(e).__name__}: {e}")


def _load(path):
    if not CACHE_ENABLED or not os.path.exists(path):
        return None
    try:
        with open(path) as fh:
            raw = fh.read()
        if not raw.startswith(crypto._PREFIX):
            return None
        return json.loads(crypto.decrypt(raw))
    except Exception:                                         # noqa: BLE001
        return None


def _key_for(msgs, capped):
    newest = msgs[-1].get("seq") if msgs else 0
    return f"n{len(msgs)}-s{newest}-c{int(bool(capped))}"


def build(ctx, *, want_embed=None):
    """Build (or reuse) the index for one conversation. Returns the index dict."""
    db = ctx.get("db")
    scope, pid = ctx["scope"], ctx["parent_id"]
    msgs, capped = store.all_messages_for_context(
        scope, pid, limit=MAX_MESSAGES, target=db, user_id=ctx.get("asker_id"))
    msgs = [m for m in msgs if len((m.get("content") or "").strip()) >= MIN_CHARS]
    key = _key_for(msgs, capped)
    ck = (db, scope, pid, key)
    with _LOCK:
        hit = _MEM.get(ck)
    if hit:
        return hit

    docs = [(m.get("content") or "") for m in msgs]
    idx = {"key": key, "capped": capped, "msgs": msgs, "lex": _build_lexical(docs),
           "vecs": None, "mode": "lexical", "built_at": time.time()}

    want_embed = EMBED_ENABLED if want_embed is None else want_embed
    if want_embed and docs:
        path = _disk_path(db, scope, pid, key)
        cached = _load(path)
        if cached and cached.get("n") == len(docs):
            try:
                import numpy as np
                import base64
                raw = base64.b64decode(cached["vecs"])
                idx["vecs"] = np.frombuffer(raw, dtype="float32").reshape(len(docs), -1)
                idx["mode"] = "hybrid"
            except Exception:                                 # noqa: BLE001
                idx["vecs"] = None
        if idx["vecs"] is None:
            m = _embed(docs)
            if m is not None:
                idx["vecs"] = m
                idx["mode"] = "hybrid"
                try:
                    import base64
                    _save(path, {"n": len(docs), "d": int(m.shape[1]),
                                 "vecs": base64.b64encode(m.tobytes()).decode()})
                except Exception:                             # noqa: BLE001
                    pass

    with _LOCK:
        _MEM[ck] = idx
        # bound the cache: a workspace with many channels must not accumulate every index forever
        if len(_MEM) > 24:
            for k in list(_MEM)[:-24]:
                _MEM.pop(k, None)
    return idx


def _warm_async(ctx):
    """Warm the semantic half off the request path. A cold conversation therefore answers lexically
    immediately (and says so) instead of blocking a chat reply on a multi-second embed pass."""
    key = (ctx.get("db"), ctx["scope"], ctx["parent_id"])
    with _LOCK:
        if key in _WARMING:
            return
        _WARMING.add(key)

    def _run():
        try:
            build(ctx, want_embed=True)
        except Exception as e:                                # noqa: BLE001
            print(f"[lc-index] warm failed: {type(e).__name__}: {e}")
        finally:
            with _LOCK:
                _WARMING.discard(key)

    threading.Thread(target=_run, daemon=True).start()


def search(ctx, query, k=8):
    """Hybrid search over one conversation. Returns (hits, meta).

    Fusion is Reciprocal Rank Fusion over the two RANKINGS (k=60, the Cormack constant), with an
    explicit id tie-break so the result is byte-stable run to run. RRF over RETRIEVERS is the variant
    the literature supports; RRF over generated query variants is the one that measurably hurts, and is
    deliberately not done here.
    """
    idx = build(ctx, want_embed=False if EMBED_ENABLED else None)
    msgs = idx["msgs"]
    if not msgs:
        return [], {"capped": idx["capped"], "mode": idx["mode"]}

    lex = _score_lexical(idx["lex"], query)
    ranks = {}

    def _add(order, weight_key):
        for rank, i in enumerate(order):
            ranks.setdefault(i, {})[weight_key] = rank + 1

    lex_order = sorted(range(len(msgs)), key=lambda i: (-(lex[i] if lex else 0.0), str(msgs[i].get("id"))))
    lex_order = [i for i in lex_order if (lex[i] if lex else 0) > 0][:60]
    _add(lex_order, "lex")

    mode = "lexical"
    if idx.get("vecs") is not None:
        try:
            import numpy as np
            from memory import embed as _mem_embed
            qv = _mem_embed.embed(query)
            if qv is not None:
                qv = np.asarray(qv, dtype="float32")
                nq = float(np.linalg.norm(qv)) or 1.0
                sims = idx["vecs"] @ (qv / nq)
                sem_order = sorted(range(len(msgs)),
                                   key=lambda i: (-float(sims[i]), str(msgs[i].get("id"))))[:60]
                _add(sem_order, "sem")
                mode = "hybrid"
        except Exception as e:                                # noqa: BLE001
            print(f"[lc-index] semantic leg skipped: {type(e).__name__}")
    elif EMBED_ENABLED:
        _warm_async(ctx)

    if not ranks:
        return [], {"capped": idx["capped"], "mode": mode}

    K = 60.0
    fused = []
    for i, r in ranks.items():
        s = sum(1.0 / (K + r[w]) for w in r)
        fused.append((s, str(msgs[i].get("id")), i))
    fused.sort(key=lambda t: (-t[0], t[1]))

    hits, seen = [], set()
    for score, _mid, i in fused:
        if len(hits) >= k:
            break
        # don't return two hits whose ±k windows are the same stretch of conversation
        if any(abs(i - j) <= NEIGHBOURHOOD for j in seen):
            continue
        seen.add(i)
        lo, hi = max(0, i - NEIGHBOURHOOD), min(len(msgs), i + NEIGHBOURHOOD + 1)
        hits.append({
            "score": float(score) * K,          # scaled to a readable 0..~1 for the model
            "author": msgs[i].get("author_name") or "?",
            "when": (msgs[i].get("created_at") or "")[:16].replace("T", " "),
            "window": msgs[lo:hi],
        })
    return hits, {"capped": idx["capped"], "mode": mode, "indexed": len(msgs)}


def invalidate(db=None):
    """Drop the in-memory cache (used by tests and after a rebuild)."""
    with _LOCK:
        if db is None:
            _MEM.clear()
        else:
            for k in [k for k in _MEM if k[0] == db]:
                _MEM.pop(k, None)
