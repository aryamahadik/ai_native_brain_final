"""E8c — WHAT CUT IS THIS INSTRUMENT ABLE TO DETECT AT ALL? A power curve, run before believing it.

WHY THIS EXISTS. `tools/ablate_weak` reported that dropping `SHARED_ENTITY` — 23.65% of the
post-demotion arc budget — costs nothing measurable. It also reported that dropping an equally
sized set of arcs AT RANDOM costs nothing measurable. Those two facts together do not say
SHARED_ENTITY is redundant; they say the instrument could not tell the difference, and a harness
that cannot detect the removal of a quarter of the graph cannot certify any arc cut.

So the question stops being "is this cut safe?" and becomes "**what is the smallest cut this
instrument can prove is unsafe?**" — its DETECTION FLOOR. Every offline accuracy claim about arc
removal, including the already-banked demotion lever, is bounded by that number.

The curve destroys graph arcs at 0/25/50/75/90/100% and reports where the harness first refuses
the null. 100% is the essential row: with no graph arcs at all the graph leg returns nothing, so it
is the largest effect that can possibly exist here. If the FUSED score survives even that, the
fused column has no power for ANY arc question and only the graph-leg column is admissible.

    python3 -m tools.power_arc_cuts
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np

CACHE = os.path.expanduser("~/.cache/atmos_kg")
QRELS = os.path.join(CACHE, "qrels_retrieval.json")
POOL_DEPTH = 100

from tools.ablate_demotion import PUBLISHED, TOLERANCE, _sign_test   # noqa: E402
from tools.ablate_weak import CutEngine                              # noqa: E402
from tools.bench_retrieval import QUERIES, _key, _rrf, _dcg          # noqa: E402


def main():
    qrels = json.load(open(QRELS))
    eng = CutEngine()
    A, dem = eng.A, eng.demoted_mask()
    n = A.shape[0]
    src = np.repeat(np.arange(n), np.diff(A.indptr))
    dst = A.indices
    lo = np.minimum(src, dst).astype(np.int64)
    hi = np.maximum(src, dst).astype(np.int64)
    key = lo * n + hi
    live = np.unique(key[~dem])
    base_arcs = int((~dem).sum())
    print(f"post-demotion graph: {base_arcs:,} arcs / {len(live):,} undirected edges")

    def cut(frac, seed):
        if frac <= 0:
            return np.ones(A.nnz, dtype=bool)
        rng = np.random.default_rng(seed)
        k = int(round(frac * len(live)))
        drop = rng.choice(live, size=k, replace=False)
        return ~np.isin(key, drop)

    # frozen pool over every arm
    arms = [(f, s) for f in (0.0, 0.25, 0.50, 0.75, 0.90, 1.0) for s in (1, 2, 3)]
    masks = {(f, s): cut(f, s) for f, s in arms}
    print("freezing the judged pool over all arms ...", flush=True)
    pools = {}
    for q in QUERIES:
        ids = list(eng.dense(q, POOL_DEPTH)) + list(eng.bm25(q, POOL_DEPTH))
        for m in masks.values():
            eng.set_cut(m, False)
            ids += eng.graph_hop(q, POOL_DEPTH, demote=True)
        eng.set_cut(None, False)
        pools[q] = list(dict.fromkeys(ids))
    labels = {q: {i: qrels.get(_key(q, i), 0) for i in pools[q]} for q in QUERIES}
    qs = [q for q in QUERIES if any(v >= 1 for v in labels[q].values())]
    eng.set_cut(None, False)
    glive = [q for q in qs if len(eng.graph_hop(q, POOL_DEPTH, demote=True)) >= 5]

    def ndcg(fn, q, k=10):
        lab = labels[q]
        j = [x for x in fn(q) if x in lab]
        di = _dcg(sorted(lab.values(), reverse=True)[:k])
        return (_dcg([lab[x] for x in j[:k]]) / di) if di > 0 else 0.0

    def rec(fn, q, k=20):
        lab = labels[q]
        rel = {x for x, v in lab.items() if v >= 1}
        return len(set(fn(q)[:k]) & rel) / len(rel) if rel else 0.0

    from brain.read import kg_worker as W

    def fused(q):
        return _rrf({"d": eng.dense(q, POOL_DEPTH), "b": eng.bm25(q, POOL_DEPTH),
                     "g": eng.graph_hop(q, POOL_DEPTH, demote=True)},
                    weights={"d": W.W_DENSE, "b": W.W_LEXICAL, "g": W.W_GRAPH})[:20]

    def leg(q):
        return eng.graph_hop(q, 20, demote=True)

    ref = None
    print(f"\n{'arcs destroyed':<18}{'deg':>6}   {'GRAPH nDCG':>11}{'d':>8}{'p':>6}{'R@20':>7}"
          f"   {'FUSED':>7}{'d':>8}{'p':>6}{'R@20':>7}")
    print("-" * 90)
    for f in (0.0, 0.25, 0.50, 0.75, 0.90, 1.0):
        acc = []
        for s in (1, 2, 3):
            eng.set_cut(masks[(f, s)], False)
            acc.append(({q: ndcg(leg, q) for q in glive}, {q: ndcg(fused, q) for q in qs},
                        {q: rec(leg, q) for q in glive}, {q: rec(fused, q) for q in qs}))
            if f == 0.0:
                break
        g = {q: float(np.mean([a[0][q] for a in acc])) for q in glive}
        fu = {q: float(np.mean([a[1][q] for a in acc])) for q in qs}
        gr = float(np.mean([np.mean(list(a[2].values())) for a in acc]))
        fr = float(np.mean([np.mean(list(a[3].values())) for a in acc]))
        if ref is None:
            ref = (g, fu)
        deg = int((masks[(f, 1)] & ~dem).sum()) / n
        out = f"{f*100:>13.0f}%    {deg:>6.2f}"
        for cur, r, wide in ((g, ref[0], 11), (fu, ref[1], 7)):
            mean = float(np.mean(list(cur.values())))
            d = [cur[q] - r[q] for q in cur]
            b = sum(1 for x in d if x > 1e-9)
            w = sum(1 for x in d if x < -1e-9)
            out += (f"   {mean:>{wide}.3f}{mean-float(np.mean(list(r.values()))):>+8.3f}"
                    f"{_sign_test(b, w):>6.2f}")
            out += f"{(gr if wide == 11 else fr):>7.3f}"
        print(out, flush=True)

    print(f"\ngraph n={len(glive)}, fused n={len(qs)}; each row is the mean of 3 random seeds.")
    print("Read the 100% row first: that is the LARGEST effect an arc cut can have here. Whatever")
    print("the fused column does at 100% is its entire dynamic range, and no cut can be certified")
    print("safe with a test whose range is smaller than the noise.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
