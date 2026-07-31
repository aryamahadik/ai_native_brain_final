"""Retrieval strategies. One per intent, because one strategy cannot serve all of them.

The three primitives:

  rank()      dense + BM25 + weighted RRF. The shipped fast lane. Best-matching units, top-k.
              Right for `point` and as the seed for everything else.

  sweep()     COVERAGE-SATURATING RETRIEVAL — ours, and the answer to the 3.0% recall on
              event_ordering. Not a ranker. Starts from the question's anchors, takes EVERY unit
              that literally mentions them, then repeatedly mines the hit set for new surface
              forms that are frequent inside it and rare outside it (a lift test), sweeps those
              too, and stops when a round adds nothing new. Completeness is the stopping
              criterion instead of k. Truncation, if the budget forces it, is REPORTED, never
              silent — a bounded read that reports its cap as a total is how you get a confident
              wrong count.

  cover()     MMR-style diverse selection. For `summarize`, where taking the top-k of one tight
              cluster gives you one paragraph restated eight times and misses the other four
              topics entirely (measured: 18.8% evidence recall).

Everything returns ORDINALS, ascending. Order is information and we do not discard it.
"""
from __future__ import annotations

import os
import re
from collections import Counter

import numpy as np

from .corpus import _STOP, norm, surface_tokens

W_DENSE = float(os.environ.get("RAG_W_DENSE", "1.0"))
W_SPARSE = float(os.environ.get("RAG_W_SPARSE", "0.8"))
K_RRF = float(os.environ.get("RAG_K_RRF", "60"))

SWEEP_ROUNDS = int(os.environ.get("RAG_SWEEP_ROUNDS", "5"))
SWEEP_LIFT = float(os.environ.get("RAG_SWEEP_LIFT", "3.5"))
SWEEP_MIN_NEW = int(os.environ.get("RAG_SWEEP_MIN_NEW", "1"))
# RETRIEVAL BUDGET IS NOT PROMPT BUDGET, and coupling them cost most of our recall.
# The answer only ever sees the top ~55 units after the focus cap in frame.build, so how WIDE we
# retrieve is bounded by numpy and set operations — no model, no tokens, no context rot. It was
# capped at 260 purely by analogy with the prompt cap. Measured consequence: we returned ~257 of
# ~2500 units and the two cells whose gold sets average 23 and 26 ids scored 24.0% and 43.4%
# recall, while cells needing 2-3 ids scored 75-88%. The starving cells were starving on budget.
SWEEP_BUDGET = int(os.environ.get("RAG_SWEEP_BUDGET", "1800"))
SEED_PER_QUERY = int(os.environ.get("RAG_SEED_PER_QUERY", "450"))

_IDENT = re.compile(r"\b([A-Za-z][A-Za-z0-9._/-]{2,})\b")


def _rrf(rankings: list[tuple[list, float]]) -> dict:
    """Weighted reciprocal rank fusion. Weights measured in §0bh (uniform fusion scored WORSE
    than plain dense; the graph leg belongs at 0.3, not 1.0). Fuse on RANK, not score, so two
    retrievers with incomparable score scales can still vote."""
    f: dict = {}
    for lst, w in rankings:
        if not w:
            continue
        for r, x in enumerate(lst):
            f[x] = f.get(x, 0.0) + w / (K_RRF + 1.0 + r)
    return f


def rank(corpus, queries, k=30) -> list[int]:
    """Hybrid top-k over one or more query strings. Returns ordinals in ordinal order."""
    qs = [q for q in (queries if isinstance(queries, (list, tuple)) else [queries]) if q]
    if not qs:
        return []
    rankings = []
    for q in qs:
        rankings.append((corpus.dense_rank(q, k=max(k * 3, SEED_PER_QUERY)), W_DENSE))
        rankings.append((corpus.sparse_rank(q, k=max(k * 3, SEED_PER_QUERY)), W_SPARSE))
    fused = _rrf(rankings)
    top = sorted(fused.items(), key=lambda kv: (-kv[1], str(kv[0])))[:k]
    return sorted(corpus.by_uid[u].ordinal for u, _ in top if u in corpus.by_uid)


def _mine_anchors(corpus, ordinals, known, limit=6):
    """Find surface forms that are dense INSIDE the hit set and rare outside it.

    This is what lets a sweep follow an alias it was never told about: ask "when did the promo
    bug start" and the seed hits mention `PromoValidationError`, which then sweeps up the 40
    other units that name the error but never say "promo bug". Lift, not raw frequency —
    raw frequency just returns the corpus's most common words.
    """
    if not ordinals:
        return []
    n_all = max(len(corpus.units), 1)
    inside = Counter()
    for o in ordinals:
        for t in set(_IDENT.findall(corpus.units[o].text)):
            tl = norm(t)
            if len(tl) < 4 or tl in _STOP or tl in known:
                continue
            inside[t] += 1
    out = []
    n_in = max(len(ordinals), 1)
    for tok, c in inside.most_common(200):
        if c < 2:
            continue
        df = len(corpus._postings.get(norm(tok), ()))
        if df == 0:
            continue
        lift = (c / n_in) / (df / n_all)
        if lift >= SWEEP_LIFT and df <= n_all * 0.25:
            out.append((lift * c, tok))
    out.sort(reverse=True)
    return [t for _, t in out[:limit]]


def sweep(corpus, question, anchors, subqueries=(), budget=None, rounds=None):
    """Coverage-saturating retrieval. Returns (ordinals_in_order, report).

    report carries `saturated` and `truncated` so the caller — and the answer prompt — can tell
    "this is every mention" apart from "this is the first N of more".
    """
    budget = int(budget or SWEEP_BUDGET)
    rounds = int(rounds if rounds is not None else SWEEP_ROUNDS)

    # Drop hub anchors BEFORE sweeping. A term matching a quarter of the corpus turns an
    # exhaustive strategy into a scan of everything, and the flags computed over that pile fire
    # on unrelated text. If EVERY anchor is a hub we keep the least-common one rather than
    # sweeping nothing — a bad subject still beats no subject.
    ranked = sorted(anchors, key=lambda a: len(corpus.phrase_hits(a, _guard=False)))
    kept = [a for a in ranked if not corpus.is_hub(a)]
    dropped = [a for a in ranked if a not in kept]
    if not kept and ranked:
        kept = ranked[:1]
        dropped = ranked[1:]
    anchors = kept

    hits: set[int] = set()
    # 1. literal anchor sweep — uncapped, exact, no model.
    for a in anchors:
        hits |= corpus.phrase_hits(a)
    # 2. seed with the rankers so a question whose anchors are absent still retrieves.
    seeds = rank(corpus, [question, *subqueries], k=SEED_PER_QUERY)
    hits |= set(seeds)

    known = {norm(a) for a in anchors}
    saturated = False
    trail = [len(hits)]
    for _ in range(rounds):
        new_anchors = _mine_anchors(corpus, sorted(hits), known)
        if not new_anchors:
            saturated = True
            break
        before = len(hits)
        for a in new_anchors:
            known.add(norm(a))
            hits |= corpus.phrase_hits(a)
        trail.append(len(hits))
        if len(hits) - before < SWEEP_MIN_NEW:
            saturated = True
            break
        if len(hits) >= budget * 2:
            break
    else:
        saturated = len(trail) > 1 and trail[-1] == trail[-2]

    found = len(hits)
    truncated = 0
    ordinals = sorted(hits)
    if found > budget:
        # Completeness first, but we still have to fit. Cut by relevance to the question, then
        # RESTORE ORDER — an ordering question needs the sequence, not the ranking.
        sims = corpus.dense_scores(question)
        keep = sorted(ordinals, key=lambda o: -float(sims[o]))[:budget]
        ordinals = sorted(keep)
        truncated = found - budget
    return ordinals, {
        "found": found, "returned": len(ordinals), "truncated": truncated,
        "saturated": bool(saturated and not truncated), "anchors": list(anchors),
        "dropped_hubs": dropped,
        "mined": sorted(known - {norm(a) for a in anchors})[:12],
    }


def cover(corpus, question, k=40, lam=0.6):
    """Maximal-marginal-relevance selection: relevant BUT mutually diverse.

    lam trades relevance against novelty. At lam=1 this degenerates to top-k (and to the 18.8%
    recall it produced on summarization); at lam=0 it is a diversity sample that ignores the
    question. 0.6 keeps the question in charge while forcing the selection to spread.
    """
    if corpus._mat is None or not corpus.units:
        return rank(corpus, question, k=k)
    sims = corpus.dense_scores(question)
    k = min(k, len(corpus.units))
    pool = list(np.argsort(-sims)[: min(len(corpus.units), max(k * 6, 120))])
    chosen: list[int] = []
    best = np.full(len(corpus.units), -1.0, dtype="float32")
    while pool and len(chosen) < k:
        if not chosen:
            pick = pool[0]
        else:
            scores = [(lam * float(sims[i]) - (1 - lam) * float(best[i]), i) for i in pool]
            pick = max(scores)[1]
        chosen.append(pick)
        pool.remove(pick)
        if pool:
            d = corpus._mat[pool] @ corpus._mat[pick]
            for j, i in enumerate(pool):
                if d[j] > best[i]:
                    best[i] = d[j]
    return sorted(int(c) for c in chosen)


def multihop(corpus, question, subqueries, k=14, hops=2, anchors=()):
    """Retrieve for hop 1, mine what it names, use that to retrieve hop 2.

    The point is not more retrieval, it is retrieval CONDITIONED on what the first hop found —
    which is the only way to reach a unit that shares no wording with the question.

    ALSO sweeps the anchors, because a large class of multi-hop questions are secretly
    aggregations. Measured case: "how much have I reduced my average meal cost from my highest
    to my lowest" retrieved 181 units by ranking and answered "no higher or lower cost is
    reported" — the extremes of a series are only visible if you have the SERIES, and ranking
    returns the units most similar to the question, which the extremes need not be. A superlative
    over a series is an enumerate question wearing a multi-hop coat.
    """
    got = set(rank(corpus, [question, *subqueries], k=k))
    for a in anchors:
        if not corpus.is_hub(a):
            got |= corpus.phrase_hits(a)
    for _ in range(max(0, hops - 1)):
        bridges = _mine_anchors(corpus, sorted(got), set(), limit=4)
        if not bridges:
            break
        before = len(got)
        got |= set(rank(corpus, [f"{question} {b}" for b in bridges], k=k))
        for b in bridges:
            h = corpus.phrase_hits(b)
            if len(h) <= max(24, len(corpus.units) // 12):   # skip a hub term
                got |= h
        if len(got) == before:
            break
    return sorted(got)
