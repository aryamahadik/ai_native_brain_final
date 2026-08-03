"""A retrievable corpus: ordered units, indexed three ways.

WHY THREE INDEXES AND NOT TWO. Dense finds meaning, BM25 finds wording — that pair is the
shipped fast lane (§0bf/§0bg) and it is what every hybrid system runs. Both are RANKERS: they
answer "which units best match this query", and they answer it by returning a top-k. That is the
right primitive for "what is the user's shipping address" and the WRONG primitive for "list every
time the deploy was rolled back, in order", which needs EVERY mention and not the best ones.
Measured on BEAM-1M: event_ordering evidence recall 3.0% — the ranker was not broken, it was
being asked a question rankers cannot answer.

So this corpus also carries a POSTINGS index: a plain token -> unit-id map that supports an
uncapped, order-preserving scan. It costs one pass over the text at build time and no model.

Units are ORDERED and the ordinal is load-bearing. Conversations and documents both have an
arrow of time; supersession ("I switched to X"), ordering ("what happened first") and
contradiction ("you said you never did") are all statements ABOUT that arrow. Retrieval that
returns a set with no order throws the answer away before the model sees it.
"""
from __future__ import annotations

import hashlib
import os
import re
import unicodedata

import numpy as np

_WORD = re.compile(r"[A-Za-z0-9_.@/+-]+")
# Identifier-ish: run-together or delimited tokens we also index by their parts, so
# "PromoValidationError", "promo_validation_error" and "promo-validation-error" collide.
_CAMEL = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")
_SPLIT = re.compile(r"[_\-/.]+")

EMBED_BATCH = int(os.environ.get("RAG_EMBED_BATCH", "16"))
# MEASURED on LongBench v2, 60 items, engine held fixed, only this knob moved:
#     500 chars (~125 tok) -> 61.7%
#    1200 chars (~300 tok) -> 56.9%
#    2000 chars (~500 tok) -> 45.5%
# A 16-point spread from chunk size alone — larger than every other lever measured in this
# work combined, and in the direction the two reference pipelines already implied (DOS RAG
# chose 100 tokens, LongBench v2's own harness 512; we had sat between them and assumed it
# did not matter). Smaller units mean the retrieved budget is spent on the passage that
# actually answers rather than on the paragraphs adjacent to it.
UNIT_CHARS = int(os.environ.get("RAG_UNIT_CHARS", "500"))
# An anchor matching more than this share of the corpus is a hub, not a subject.
HUB_SHARE = float(os.environ.get("RAG_HUB_SHARE", "0.12"))
HUB_MIN_ABS = int(os.environ.get("RAG_HUB_MIN_ABS", "40"))
# Encoder quality is the largest single lever in the retrieval literature (13.3pp in one
# controlled re-run). We had assumed a stronger encoder needed a GPU we do not have; it is one
# API call on a key already in use. Unset = the local 768-d EmbeddingGemma, unchanged.
# Provider comes from the ONE registry (brain/provider.py) — NOT hardcoded. ⚠️ This used to POST to
# a hardcoded Fireworks URL regardless of which model you configured, so setting RAG_EMBED_MODEL to
# any other gateway's model silently sent it to the wrong provider.
# ⚠️ EMBEDDINGS RUN LOCALLY. `brain.embedder` is a local SentenceTransformer (EmbeddingGemma on
# MPS/CPU, no HTTP client in the module at all) and that is the ONLY path taken unless someone
# EXPLICITLY sets RAG_EMBED_MODEL. There is deliberately NO convenience flag that turns remote
# embedding on: embeddings are the highest-volume call in the system (every unit of every corpus),
# so an accidental remote default would be the single easiest way to run up a provider bill for
# something the machine already does for free.
# If you ever DO set RAG_EMBED_MODEL, it must stay in the SAME vector space as brain.embedder — a
# different embedding model silently invalidates the whole corpus (§0au). DeepInfra's
# `google/embeddinggemma-300m` is the same model (verified: 768-d, cosine(checkout,payroll)=0.304
# against the §6 ≈0.30 band), so it is the only safe remote value on that gateway.
from ... import provider as _provider

REMOTE_EMBED = os.environ.get("RAG_EMBED_MODEL", "").strip()


def norm(s: str) -> str:
    """Fold to a comparable surface form. NFKC so a curly quote matches a straight one."""
    return unicodedata.normalize("NFKC", str(s or "")).casefold()


def stem(w: str) -> str:
    """Crude English suffix strip. Deliberately crude — see the note in `surface_tokens`."""
    if len(w) < 5 or not w.isalpha():
        return w
    for suf, keep in (("ing", 3), ("ed", 2), ("es", 2), ("s", 1)):
        if w.endswith(suf) and len(w) - keep >= 3:
            base = w[: len(w) - keep]
            # "running" -> "runn" -> "run"; "stopped" -> "stopp" -> "stop"
            if len(base) > 3 and base[-1] == base[-2] and base[-1] not in "aeiou":
                base = base[:-1]
            return base
    return w


def surface_tokens(text: str) -> set[str]:
    """Tokens for the postings index: the word, its identifier parts, AND its stem.

    THE EXACT/STEMMED SPLIT IS DELIBERATE AND WAS EARNED. The first version indexed exact forms
    only, on the reasoning that this index exists to find a specific named thing (a version, an
    error class) and stemming trades precision away. That was right about the literal-phrase
    path and wrong about the token fallback: asked "have I ever cooked for my family", the
    planner produced the anchor `cook for family`, which appears nowhere literally, so the
    fallback ANDed {cook, family} — and the decisive unit says "I've never **cooked** for my
    family", which is indexed under `cooked`. The evidence was retrieved and the flag that
    needed it could not see it, over a two-letter suffix.

    So both forms are indexed. `phrase_hits` still tries the LITERAL phrase first and only falls
    back to stemmed tokens, which keeps `v2.2.1` and `PromoValidationError` exact while letting
    cook/cooked/cooking collide.
    """
    out: set[str] = set()
    for w in _WORD.findall(norm(text)):
        if len(w) < 2:
            continue
        out.add(w)
        s = stem(w)
        if s != w:
            out.add(s)
        parts = [p for p in _SPLIT.split(_CAMEL.sub(" ", w).replace(" ", "-")) if len(p) > 1]
        if len(parts) > 1:
            out.update(parts)
            out.update(stem(p) for p in parts)
    return out


def _local_embed(texts):
    from ... import embedder
    return embedder.embed(texts)


_REMOTE_CACHE: dict[str, list] = {}


def _remote_embed(texts):
    """Remote embeddings on the ACTIVE provider. Falls back to the local encoder on any failure —
    a retrieval upgrade must never become a way for retrieval to stop working."""
    import hashlib as _h
    import os as _os
    out, miss, midx = [None] * len(texts), [], []
    for i, t in enumerate(texts):
        k = _h.sha1((REMOTE_EMBED + "|" + str(t)).encode("utf-8", "ignore")).hexdigest()
        if k in _REMOTE_CACHE:
            out[i] = _REMOTE_CACHE[k]
        else:
            miss.append(t)
            midx.append((i, k))
    if miss:
        try:
            import httpx
            _url = _provider.embed_url()
            if not _url:
                return _local_embed(texts)          # this gateway has no embeddings endpoint
            r = httpx.post(_url,
                           headers={"Authorization": f"Bearer {_provider.api_key()}"},
                           json={"model": REMOTE_EMBED, "input": miss}, timeout=120)
            if r.status_code != 200:
                raise RuntimeError(r.status_code)
            got = [d["embedding"] for d in r.json()["data"]]
            if len(got) != len(miss):
                raise RuntimeError("length mismatch")
            for (i, k), v in zip(midx, got):
                _REMOTE_CACHE[k] = v
                out[i] = v
        except Exception:
            return _local_embed(texts)
    return out


class Unit:
    __slots__ = ("uid", "ordinal", "text", "block", "speaker", "ts", "meta")

    def __init__(self, uid, ordinal, text, block=None, speaker=None, ts=None, meta=None):
        self.uid = str(uid)
        self.ordinal = int(ordinal)
        self.text = str(text or "")
        self.block = block          # session / chapter / document section
        self.speaker = speaker
        self.ts = ts                # any sortable stamp, or None
        self.meta = meta or {}

    def label(self) -> str:
        bits = [f"#{self.ordinal}"]
        if self.block is not None:
            bits.append(f"session {self.block}")
        if self.ts:
            bits.append(str(self.ts))
        return " · ".join(bits)

    def rendered(self) -> str:
        head = self.label()
        body = f"{self.speaker}: {self.text}" if self.speaker else self.text
        return f"[{head}] {body}"


class Corpus:
    """Ordered units + dense + sparse + postings. Built once per document/conversation."""

    def __init__(self, name: str):
        self.name = name
        self.units: list[Unit] = []
        self.by_uid: dict[str, Unit] = {}
        self._mat: np.ndarray | None = None
        self._bm25 = None
        self._postings: dict[str, list[int]] = {}
        self._sig = ""

    # ---------------------------------------------------------------- build

    def add(self, text, block=None, speaker=None, ts=None, meta=None, uid=None):
        i = len(self.units)
        u = Unit(uid if uid is not None else i, i, text, block, speaker, ts, meta)
        self.units.append(u)
        self.by_uid[u.uid] = u
        return u

    @staticmethod
    def from_text(name, text, block=None, chars=None):
        """Slice a long document into units. Prefers paragraph and sentence boundaries.

        A hard character slice cuts mid-sentence, and a unit that begins mid-clause both embeds
        badly and reads badly in the prompt. We take the last paragraph/sentence break inside the
        window when there is one reasonably near the end, else fall back to the hard cut.
        """
        chars = int(chars or UNIT_CHARS)
        c = Corpus(name)
        t = str(text or "")
        i, n = 0, len(t)
        while i < n:
            end = min(i + chars, n)
            if end < n:
                win = t[i:end]
                cut = max(win.rfind("\n\n"), win.rfind("\n"))
                if cut < chars * 0.5:
                    m = max(win.rfind(". "), win.rfind("? "), win.rfind("! "))
                    cut = m + 1 if m > chars * 0.5 else -1
                if cut > 0:
                    end = i + cut
            c.add(t[i:end], block=block)
            i = max(end, i + 1)
        return c

    def signature(self) -> str:
        if not self._sig:
            h = hashlib.sha1()
            h.update(self.name.encode())
            h.update(str(len(self.units)).encode())
            for u in self.units[:: max(1, len(self.units) // 64 or 1)]:
                h.update(u.text[:200].encode("utf-8", "ignore"))
            self._sig = h.hexdigest()[:16]
        return self._sig

    def index(self, dense=True, sparse=True, postings=True):
        if postings:
            self._postings = {}
            for u in self.units:
                for tok in surface_tokens(u.text):
                    self._postings.setdefault(tok, []).append(u.ordinal)
        if sparse:
            try:
                from .. import sparse_index
                self._bm25 = sparse_index.SparseIndex(f"rag_{self.name}").build(
                    ((u.uid, u.text) for u in self.units), sig=self.signature())
            except Exception:
                self._bm25 = None
        if dense:
            rows = []
            enc = _remote_embed if REMOTE_EMBED else _local_embed
            for i in range(0, len(self.units), EMBED_BATCH):
                chunk = [u.text[:UNIT_CHARS] for u in self.units[i:i + EMBED_BATCH]]
                rows.append(np.asarray(enc(chunk), dtype="float32"))
            if rows:
                m = np.vstack(rows)
                nrm = np.linalg.norm(m, axis=1, keepdims=True)
                nrm[nrm == 0] = 1.0
                self._mat = m / nrm
        return self

    # ------------------------------------------------------------- retrieve

    def embed_query(self, q: str) -> np.ndarray:
        enc = _remote_embed if REMOTE_EMBED else _local_embed
        v = np.asarray(enc([str(q)[:UNIT_CHARS]])[0], dtype="float32")
        return v / (np.linalg.norm(v) or 1.0)

    def dense_rank(self, q, k=100) -> list[str]:
        if self._mat is None:
            return []
        sims = self._mat @ self.embed_query(q)
        k = min(k, len(self.units))
        idx = np.argpartition(-sims, k - 1)[:k] if k < len(sims) else np.arange(len(sims))
        idx = idx[np.argsort(-sims[idx])]
        return [self.units[i].uid for i in idx]

    def dense_scores(self, q) -> np.ndarray:
        if self._mat is None:
            return np.zeros(len(self.units), dtype="float32")
        return self._mat @ self.embed_query(q)

    def sparse_rank(self, q, k=100) -> list[str]:
        if self._bm25 is None:
            return []
        try:
            return [uid for uid, _ in self._bm25.search(str(q), k=k)]
        except Exception:
            return []

    def postings_hits(self, tokens) -> set[int]:
        """Every unit containing ANY of these tokens. Uncapped, exact, no model, O(hits)."""
        out: set[int] = set()
        for t in tokens:
            out.update(self._postings.get(t, ()))
        return out

    def is_hub(self, phrase, max_share=None) -> bool:
        """Does this phrase appear in so much of the corpus that sweeping it is meaningless?

        Measured motivation: asked "have I ever cooked for my family", the planner returned the
        anchor `family`, which matched 491 of 1894 units. The sweep then dragged in a quarter of
        the conversation, the contradiction flag fired on an unrelated negation inside that pile,
        and the model answered by listing forty-two ordinals. The anchor was not wrong, it was
        UNSELECTIVE — and an exhaustive strategy is only exhaustive of something if that
        something is small enough to be a subject.

        Same shape as the hub guard the topic stage already runs (§4/§0k): a term that points at
        everything points at nothing.
        """
        share = float(max_share if max_share is not None else HUB_SHARE)
        n = len(self.units) or 1
        # A RELATIVE test alone mislabels short corpora: in a 10-unit document a term appearing
        # twice is 20% and would be called a hub, which strips the framing from exactly the
        # documents where every mention matters. A hub is a term that is both a large SHARE of
        # the corpus and large in ABSOLUTE terms — below the floor there is no pile to drown in.
        hits = len(self.phrase_hits(phrase, _guard=False))
        return hits > share * n and hits >= HUB_MIN_ABS

    def phrase_hits(self, phrase, _guard=True) -> set[int]:
        """Units containing the phrase as a contiguous, word-bounded run.

        Falls back to the AND of its tokens when the literal phrase appears nowhere — a user
        rarely quotes the corpus verbatim, and an AND over content tokens is the honest
        approximation of "this unit is about that thing".
        """
        p = norm(phrase).strip()
        if not p:
            return set()
        # LITERAL AND TOKEN HITS ARE UNIONED, NOT SHORT-CIRCUITED.
        # Returning early on any literal match looks like a precision win and is a recall bug:
        # for the anchor `cook for family`, one unit contains that exact phrase, so the function
        # returned it and never ran the token path — which is where "I've never **cooked** for my
        # family", the whole point of the question, lives. One literal match must not be allowed
        # to hide every inflected one.
        lit = {u.ordinal for u in self.units if p in norm(u.text)}
        toks = [t for t in surface_tokens(p) if t not in _STOP]
        if not toks:
            return lit
        # Stem the QUERY side too, so `cook` reaches the `cooked` posting and vice versa.
        toks = sorted({stem(t) if stem(t) in self._postings else t for t in toks})
        sets = [set(self._postings.get(t, ())) for t in toks]
        sets = [s for s in sets if s]
        if not sets:
            return lit
        out = set.intersection(*sets) if len(sets) > 1 else sets[0]
        if not out and not lit:          # AND too strict and no literal -> the rarest token
            out = min(sets, key=len)
        return lit | out

    def window(self, ordinals, before=1, after=1) -> list[int]:
        """Expand a hit set by its neighbours. A pronoun's referent lives in the previous turn."""
        out = set()
        n = len(self.units)
        for o in ordinals:
            for j in range(max(0, o - before), min(n, o + after + 1)):
                out.add(j)
        return sorted(out)


_STOP = {
    "the", "a", "an", "of", "to", "in", "on", "for", "and", "or", "is", "are", "was", "were",
    "be", "been", "it", "its", "this", "that", "these", "those", "with", "as", "at", "by",
    "from", "did", "do", "does", "have", "has", "had", "i", "you", "we", "they", "he", "she",
    "my", "your", "our", "their", "me", "us", "them", "what", "when", "which", "who", "how",
    "about", "tell", "me", "can", "could", "would", "please", "any", "all", "more", "most",
}
