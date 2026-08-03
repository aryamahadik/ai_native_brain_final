"""E8b — DROPPING ARCS BY TRUST TIER: the weak-tier cut, and what is left to cut instead.

E8 (`tools/census_arcs`) established that this graph contains **zero** `SIMILAR_TO` /
`TEMPORAL_NEAR` arcs — `config.WRITE_DEFERRED_EDGES` defaults off, so §3b never ran. The proposed
"drop the weak, rank-not-assert types" cut therefore has an empty mask and is a NO-OP by
construction. That is reported here as a null arm, deliberately, because a cut worth 0 GB that
LOOKS free is exactly the kind of thing that gets budgeted anyway.

What the census DID surface is a real block of provably redundant arcs: `SHARED_ENTITY` is
**23.65% of the post-demotion budget** and **99.3% of it is a 2-hop signal->entity->signal path
that is already stored**. `stage3_kg.py` says so itself — "the remaining same-entity signals still
co-connect through the shared entity node (MENTIONS)". So the arcs are a materialised shortcut, and
the question is whether the shortcut earns its bytes. Two readings, both measured:

  1-HOP  drop the arc, leave the traversal as shipped. The co-mentioning signal moves from 1 hop
         to 2, so the shipped one-hop graph leg simply cannot see it. The PESSIMISTIC reading.
  2-HOP  drop the arc and let the traversal take the extra hop. The HONEST reading of "the
         information is still there", and it carries a real cost this measures: the detour runs
         through the shared entity, whose fan-out is a median of 10 and a p99 of 226.

⚠️ ONE FIX TO THE INHERITED HARNESS. `OfflineEngine.pool` builds the judged candidate pool by
calling `self.graph_hop`, which in `PrunedEngine` RESPECTS THE ACTIVE MASK — so a cut shrinks the
pool it is then scored against, the ideal DCG shrinks with it, and a cut that loses documents can
score HIGHER. Here the pool is computed ONCE as the union over every arm and frozen, so all arms
are scored against one fixed set of labels. (`ablate_prune` scores against a moving pool; its
numbers are therefore optimistic for any cut that removes reachable nodes.)

    python3 -m tools.ablate_weak
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys

import numpy as np

CACHE = os.path.expanduser("~/.cache/atmos_kg")
QRELS = os.path.join(CACHE, "qrels_retrieval.json")
GB = 1024 ** 3
POOL_DEPTH = 100

from tools.ablate_demotion import OfflineEngine, PUBLISHED, TOLERANCE, _sign_test  # noqa: E402
from tools.bench_retrieval import QUERIES, _key, _rrf, _dcg                        # noqa: E402
from tools.census_arcs import gb_at_2e9                                            # noqa: E402


class CutEngine(OfflineEngine):
    """OfflineEngine with a pluggable arc mask and an optional second hop."""

    _mask = None
    _hop2 = False

    def set_cut(self, mask, hop2=False):
        self._mask, self._hop2 = mask, hop2

    def graph_hop(self, q, k=POOL_DEPTH, seeds=8, demote=False):
        seed_ids = self.dense(q, k=seeds)
        dem = self.demoted_mask() if demote else None
        keep = self._mask
        reached, seen = {}, set(seed_ids)

        def out(i, decay, clip=False):
            for j in range(self.A.indptr[i], self.A.indptr[i + 1]):
                if dem is not None and dem[j]:
                    continue
                if keep is not None and not keep[j]:
                    continue
                w = float(self.A.data[j])
                # ⚠️ THE WEIGHT IS A SUM OVER PARALLEL EDGES, NOT A TRUST IN [0,1]. Measured on this
                # graph it reaches 1.465 (MENTIONS+REL_ on one pair, 13,786 arcs), 2.13, and 63.7.
                # A single hop is fine — one factor, and the shipped leg ranks on it. A PRODUCT of
                # two is not: 1.465 x 1.465 = 2.15 outranks every genuine 1-hop arc, so the first
                # version of this 2-hop arm was ranked almost entirely by which pairs happened to
                # carry parallel edges. Clipping to 1.0 restores "trust" semantics for the product;
                # decay == 1.0 (the 1-hop pass) is left EXACTLY as shipped so the baseline arm is
                # byte-identical to `OfflineEngine`. `clip` is an explicit flag, NOT `decay == 1.0`
                # — a 2-hop whose first arc weighed exactly 1.0 would slip through that test.
                yield int(self.A.indices[j]), (min(w, 1.0) * decay if clip else w * decay)

        frontier = []
        for s in seed_ids:
            i = self.adj_pos.get(s)
            if i is None:
                continue
            for jx, w in out(i, 1.0):
                frontier.append((jx, w))
                nbr = self.adj_ids[jx]
                if nbr not in seen and w > reached.get(nbr, 0.0):
                    reached[nbr] = w
        if self._hop2:
            # The second hop is what makes "drop the shortcut" honest — and it is not free. It is
            # taken only through ENTITY nodes (the shortcut's own definition is co-MENTIONS of one
            # entity) and damped, so a hub entity cannot flood the ranking with everything it
            # touches. Damping is the shipped leg's own arc-weight ordering, one factor deeper.
            for jx, w in frontier:
                if self.types.get(self.adj_ids[jx], "") != "entity":
                    continue
                for kx, w2 in out(jx, min(w, 1.0), clip=True):
                    nbr = self.adj_ids[kx]
                    if nbr in seen:
                        continue
                    if w2 > reached.get(nbr, 0.0):
                        reached[nbr] = w2
        return [n for n, _ in sorted(reached.items(), key=lambda x: (-x[1], str(x[0])))][:k]


def build_masks(eng):
    """Every cut under test, as a boolean KEEP mask over A.data."""
    A, ts = eng.A, np.array([eng.types.get(n, "?") for n in eng.adj_ids])
    src = np.repeat(np.arange(A.shape[0]), np.diff(A.indptr))
    dst = A.indices
    w = np.round(A.data.astype("float64"), 6)
    ss = (ts[src] == "signal") & (ts[dst] == "signal")
    ee = (ts[src] == "entity") & (ts[dst] == "entity")
    shared = ss & (np.abs(w - 0.9) < 1e-9)                 # SHARED_ENTITY @ conf 1.0
    weak = ss & ~shared                                     # the ONLY place a weak arc could live
    keep = np.ones(A.nnz, dtype=bool)
    dem = eng.demoted_mask()

    def sym_random(target, seed):
        """A random cut of the SAME arc count, dropping whole undirected edges.

        THE CONTROL THAT DECIDES THIS EXPERIMENT. "Dropping SHARED_ENTITY costs nothing" is only a
        statement about SHARED_ENTITY if dropping an ARBITRARY 24% of arcs costs something. Without
        this row the same table would be produced by a graph leg that is simply insensitive, and
        the cut would be credited with a redundancy it does not have."""
        rng = np.random.default_rng(seed)
        lo = np.minimum(src, dst).astype(np.int64)
        hi = np.maximum(src, dst).astype(np.int64)
        key = lo * A.shape[0] + hi
        uk = np.unique(key[~dem])
        drop = set(rng.choice(uk, size=min(target // 2, len(uk)), replace=False).tolist())
        return ~np.isin(key, list(drop))

    tgt = int(shared.sum())
    return {
        "baseline (demotion only)":        (keep, False),
        "- WEAK (SIMILAR_TO/TEMPORAL_NEAR)": (~weak, False),
        "- SHARED_ENTITY, 1 hop":          (~shared, False),
        "- SHARED_ENTITY, 2 hops":         (~shared, True),
        "= RANDOM same size (control) s1": (sym_random(tgt, 1), False),
        "= RANDOM same size (control) s2": (sym_random(tgt, 2), False),
        "= RANDOM same size (control) s3": (sym_random(tgt, 3), False),
        "- REL_ entity<->entity":          (~ee, False),
    }, shared, ee, weak


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="atmos_kg")
    args = ap.parse_args()

    qrels = json.load(open(QRELS))
    eng = CutEngine(args.db)
    masks, shared, ee, weak = build_masks(eng)
    dem = eng.demoted_mask()
    n, base_arcs = eng.A.shape[0], int((~dem).sum())
    print(f"graph {n:,} nodes / {eng.A.nnz:,} arcs; post-demotion {base_arcs:,} "
          f"({base_arcs/n:.3f} arcs/node)")
    print(f"  SHARED_ENTITY {int((shared & ~dem).sum()):,}   REL_ e<->e {int((ee & ~dem).sum()):,}"
          f"   WEAK {int((weak & ~dem).sum()):,}")

    # ── FROZEN POOL: the union over every arm, computed once ─────────────────
    print("\nfreezing the judged pool over all arms ...", flush=True)
    pools = {}
    for q in QUERIES:
        ids = list(eng.dense(q, POOL_DEPTH)) + list(eng.bm25(q, POOL_DEPTH))
        for m, h2 in masks.values():
            eng.set_cut(m, h2)
            ids += eng.graph_hop(q, POOL_DEPTH)
            ids += eng.graph_hop(q, POOL_DEPTH, demote=True)
        eng.set_cut(None, False)
        pools[q] = list(dict.fromkeys(ids))
    labels = {q: {nid: qrels.get(_key(q, nid), 0) for nid in pools[q]} for q in QUERIES}
    qs = [q for q in QUERIES if any(v >= 1 for v in labels[q].values())]
    print(f"  pool {int(np.mean([len(p) for p in pools.values()]))} ids/query (frozen); "
          f"{len(qs)} of {len(QUERIES)} queries carry a positive label")

    def ndcg(arm, q, k=10):
        lab = labels[q]
        got = arm(q)
        judged = [x for x in got if x in lab]                 # Sakai condensed
        ideal = sorted(lab.values(), reverse=True)[:k]
        di = _dcg(ideal)
        return (_dcg([lab[x] for x in judged[:k]]) / di) if di > 0 else 0.0

    def recall(arm, q, k=20):
        """Fraction of the query's relevant set the arm returns in its top-k.

        nDCG is a RANKING metric and an arc cut is an INFORMATION question — a cut can improve
        ordering while losing documents outright, and only recall separates those. The denominator
        is the frozen pool's relevant set, identical for every arm."""
        lab = labels[q]
        rel = {x for x, v in lab.items() if v >= 1}
        if not rel:
            return 0.0
        return len(set(arm(q)[:k]) & rel) / len(rel)

    from brain.read import kg_worker as W

    def fused(q, demote=True):
        return _rrf({"d": eng.dense(q, POOL_DEPTH), "b": eng.bm25(q, POOL_DEPTH),
                     "g": eng.graph_hop(q, POOL_DEPTH, demote=demote)},
                    weights={"d": W.W_DENSE, "b": W.W_LEXICAL, "g": W.W_GRAPH})[:20]

    # ── instrument check ─────────────────────────────────────────────────────
    eng.set_cut(None, False)
    check = {"dense_only": lambda q: eng.dense(q, 20),
             "uniform_rrf": lambda q: _rrf({"d": eng.dense(q, POOL_DEPTH),
                                            "b": eng.bm25(q, POOL_DEPTH),
                                            "g": eng.graph_hop(q, POOL_DEPTH)})[:20],
             "shipped": lambda q: fused(q, demote=False)}
    print("\nINSTRUMENT CHECK — offline replay vs the published shipped-path numbers")
    ok = True
    for a, want in PUBLISHED.items():
        got = float(np.mean([ndcg(check[a], q) for q in qs]))
        good = abs(got - want) <= TOLERANCE
        ok &= good
        print(f"  {a:<14}{got:>8.3f} vs published {want:.3f}   {got-want:+.3f}   "
              f"{'ok' if good else 'MISMATCH'}")
    if not ok:
        print("\n*** instrument does not reproduce the shipped path — nothing reported ***")
        return 1
    print("  -> reproduces; ablation numbers are trustworthy")

    # ── the ablation ─────────────────────────────────────────────────────────
    # Two of the twelve queries have a DEGENERATE graph leg — measured: 'why are checkouts
    # dropping' puts 7 of its 8 dense seeds on isolated mixpanel signals and 'mobile safari
    # checkout issues' all 8, so the leg returns 1 and 0 nodes respectively and no arc cut can
    # move them. They are kept in the FUSED column (that is the real system) and excluded from the
    # graph-leg sign test, where they would be 2 guaranteed ties inflating every p toward 1.
    glive = [q for q in qs if len(_full_leg(eng, q)) >= 5]
    print(f"\ngraph leg is live on {len(glive)} of {len(qs)} queries "
          f"(the rest seed onto isolated nodes; excluded from the graph-leg test only)")

    ref = {}
    print(f"\n{'cut':<36}{'deg':>6}{'GB':>7}   {'GRAPH nDCG':>11}{'d':>7}{'p':>6}"
          f"{'  R@20':>7}   {'FUSED':>7}{'d':>7}{'p':>6}{'  R@20':>7}")
    print("-" * 112)
    for name, (m, h2) in masks.items():
        eng.set_cut(m, h2)
        g = {q: ndcg(lambda x: eng.graph_hop(x, 20, demote=True), q) for q in glive}
        gr = {q: recall(lambda x: eng.graph_hop(x, 20, demote=True), q) for q in glive}
        f = {q: ndcg(fused, q) for q in qs}
        fr = {q: recall(fused, q) for q in qs}
        if not ref:
            ref = {"g": g, "f": f, "gr": gr, "fr": fr}
        deg = int((m & ~dem).sum()) / n
        gb, _ = gb_at_2e9(max(deg, 0.02))
        out = f"{name:<36}{deg:>6.2f}{gb:>6.1f}G"
        for cur, rk, rr, wide in ((g, "g", gr, 11), (f, "f", fr, 7)):
            mean = float(np.mean(list(cur.values())))
            d = [cur[q] - ref[rk][q] for q in cur]
            b, ws = sum(1 for x in d if x > 1e-9), sum(1 for x in d if x < -1e-9)
            out += (f"   {mean:>{wide}.3f}"
                    f"{mean-float(np.mean(list(ref[rk].values()))):>+7.3f}"
                    f"{_sign_test(b, ws):>6.2f}{float(np.mean(list(rr.values()))):>7.3f}")
        print(out, flush=True)

    print(f"\np = exact two-sided sign test on the discordant pairs; graph n={len(glive)}, "
          f"fused n={len(qs)}.")
    print("GRAPH is the column to judge an ARC cut on: the fused score carries an RRF cushion that")
    print("hides anything under ~0.02 nDCG, which is below what 12 queries can resolve. R@20 is the")
    print("information question — a cut can tidy the ORDERING while dropping documents outright.")
    return 0


def _full_leg(eng, q):
    eng.set_cut(None, False)
    return eng.graph_hop(q, POOL_DEPTH, demote=True)


if __name__ == "__main__":
    sys.exit(main())
