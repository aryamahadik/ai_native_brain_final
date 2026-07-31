"""BM25 over the KG's FULL record text — the lexical leg the retriever never really had.

WHAT WAS WRONG
The "lexical" retriever matched `label.toLowerCase() LIKE …` against `kg_nodes.label`, and a signal's
label is `normalized_text[:120]`. So literal search reached the first 120 characters of a record and no
further. Worse, it was not a ranking function at all: the score was `hits / len(terms)` — a bare
coverage fraction with no IDF, no length normalisation and no term saturation, which the fusion step
then discarded anyway (it fuses on rank). A rare, decisive token like `PromoValidationError` scored
exactly the same as the word "the".

BM25 fixes precisely that: a rare term outweighs a common one, and a long record does not win merely by
being long. It is a 1994 baseline — being below it is not a defensible place for a retrieval system.

WHY bm25s AND NOT A SERVICE
`bm25s` is numpy/scipy only (both already present), builds a sparse matrix in memory, and measures
500-770 queries/sec single-threaded at 25-58k documents — roughly 2ms at our corpus size. There is no
server, no index to operate, and no second source of truth.

WHERE IT LIVES
Out of ArcadeDB, on disk, beside the ANN index — `signal_clean` has a hard no-index rule (a composite
index there once returned 3,127 rows against a ground truth of 15,872), and `lc_*`/`kg_*` follow the
same discipline. Built OFFLINE at the end of a brain run, loaded by the resident worker, keyed by the
same corpus signature the ANN uses so a rebuilt graph invalidates it rather than serving a stale index.

DEGRADE, NEVER DIE. Missing `bm25s`, a missing index, a corrupt file — every one returns an empty
result and the caller falls back to exactly the behaviour it had before this module existed.
"""
from __future__ import annotations

import json
import os
import re
import threading

_CACHE = {}
_LOCK = threading.Lock()

SCHEMA = "bm25-1"
# Long-document BM25. The defaults (k1=1.5, b=0.75) are tuned for short passages; our records are
# whole tickets, messages and stack traces, where a higher k1 and full length normalisation measured
# better on exactly this shape of corpus.
K1 = float(os.environ.get("KG_BM25_K1", "1.2"))
B = float(os.environ.get("KG_BM25_B", "0.75"))
ENABLED = os.environ.get("KG_BM25", "1") == "1"

_TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")


def tokenize(text):
    """Identifier-aware tokenisation.

    `PromoValidationError` / `promo_validation_error` / `promo-validation-error` must all reach the
    same postings, and a version like `v2.2.1` must survive as one token AND as its parts — the exact
    strings people search for in this product are identifiers, not prose.
    """
    out = []
    for w in _TOKEN.findall(str(text or "").lower()):
        out.append(w)
        parts = [p for p in re.split(r"[._\-]+", w) if len(p) > 1]
        if len(parts) > 1:
            out.extend(parts)
    # camelCase → its words
    for w in re.findall(r"[a-z]+|[A-Z][a-z]+", str(text or "")):
        lw = w.lower()
        if len(lw) > 2:
            out.append(lw)
    return out


def _cache_dir(db):
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", str(db or "atmos_kg"))[:80]
    p = os.path.join(os.path.expanduser("~/.cache/atmos_kg"), "bm25", safe)
    os.makedirs(p, exist_ok=True)
    return p


class SparseIndex:
    """BM25 over (node_id, text). Built from whatever text the caller considers the record."""

    def __init__(self, db):
        self.db = db
        self.ids = []
        self.retriever = None
        self.sig = ""

    # ── build ────────────────────────────────────────────────────────────────
    def build(self, pairs, sig=""):
        """`pairs` = iterable of (node_id, full_text). Returns self, or self with no retriever if
        bm25s is unavailable."""
        try:
            import bm25s
        except Exception as e:                                # noqa: BLE001
            print(f"[bm25] unavailable, lexical leg degrades: {type(e).__name__}: {e}", flush=True)
            return self
        ids, corpus = [], []
        for nid, txt in pairs:
            toks = tokenize(txt)
            if not toks:
                continue
            ids.append(nid)
            corpus.append(toks)
        if not ids:
            return self
        r = bm25s.BM25(k1=K1, b=B)
        r.index(corpus, show_progress=False)
        self.ids, self.retriever, self.sig = ids, r, sig
        return self

    # ── query ────────────────────────────────────────────────────────────────
    def search(self, query, k=100):
        """Top-k (node_id, score), highest first. Empty when the index is unavailable."""
        if self.retriever is None or not self.ids:
            return []
        toks = tokenize(query)
        if not toks:
            return []
        try:
            import numpy as np
            res, scores = self.retriever.retrieve(
                [toks], k=min(int(k), len(self.ids)), show_progress=False)
            out = []
            for pos, sc in zip(res[0], scores[0]):
                p = int(pos)
                if 0 <= p < len(self.ids) and float(sc) > 0:
                    out.append((self.ids[p], float(sc)))
            # Total order — (-score, id) — so identical queries rank identically run to run.
            out.sort(key=lambda x: (-x[1], str(x[0])))
            return out
        except Exception as e:                                # noqa: BLE001
            print(f"[bm25] query failed: {type(e).__name__}: {e}", flush=True)
            return []

    # ── persistence ──────────────────────────────────────────────────────────
    def save(self):
        if self.retriever is None:
            return False
        try:
            d = os.path.join(_cache_dir(self.db), self.sig or "current")
            os.makedirs(d, exist_ok=True)
            self.retriever.save(d)
            with open(os.path.join(d, "ids.json"), "w") as fh:
                json.dump({"schema": SCHEMA, "sig": self.sig, "k1": K1, "b": B, "ids": self.ids}, fh)
            return True
        except Exception as e:                                # noqa: BLE001
            print(f"[bm25] save skipped: {type(e).__name__}: {e}", flush=True)
            return False

    def load(self, sig):
        try:
            import bm25s
            d = os.path.join(_cache_dir(self.db), sig or "current")
            meta_p = os.path.join(d, "ids.json")
            if not os.path.exists(meta_p):
                return False
            meta = json.load(open(meta_p))
            # A knob change must MISS, not silently serve an index built under other settings.
            if (meta.get("schema") != SCHEMA or meta.get("sig") != sig
                    or float(meta.get("k1", -1)) != K1 or float(meta.get("b", -1)) != B):
                return False
            self.retriever = bm25s.BM25.load(d)
            self.ids = meta.get("ids") or []
            self.sig = sig
            return bool(self.ids)
        except Exception as e:                                # noqa: BLE001
            print(f"[bm25] load skipped: {type(e).__name__}: {e}", flush=True)
            return False


def for_kg(kg, db="atmos_kg", sig=""):
    """Get (building once, then cached) the BM25 index for an in-memory KG.

    Text per node = the node's full record text, NOT its 120-char label. That single difference is the
    whole point of this module.
    """
    if not ENABLED:
        return None
    key = (db, sig)
    with _LOCK:
        hit = _CACHE.get(key)
    if hit is not None:
        return hit
    idx = SparseIndex(db)
    if not idx.load(sig):
        def _pairs():
            for nid, n in kg.nodes.items():
                # node_text() gives the full normalized text for a signal and a rich label for an
                # entity/topic; label alone is the 120-char truncation we are escaping.
                try:
                    t = kg.node_text(nid, 4000)
                except Exception:                             # noqa: BLE001
                    t = n.get("label") or ""
                if t:
                    yield nid, t
        idx.build(_pairs(), sig=sig)
        idx.save()
    with _LOCK:
        _CACHE[key] = idx
    return idx
