"""STAGE 1 · E2 — recursive graph bisection, done to the PUBLISHED objective.

WHY THIS IS A REWRITE, NOT A TUNE. My first bisection scored 19.96 bits/arc where Dhulipala
KDD'16 reports 10.73 on the same graph. The cause was not depth and not the codec: the gain
function was a MIN-CUT gain (`2*k - deg`, "how many of my edges cross?"). Minimising the cut is
not what compression wants. A compressed adjacency list pays for the SPREAD of its targets, so
the objective has to be the number of bits the split leaves behind, and BP's is:

    cost(d1, d2) = d1 * log2(n1 / (d1 + 1))  +  d2 * log2(n2 / (d2 + 1))

summed over every adjacency list, where d1/d2 are how many of that list's targets landed in each
half and n1/n2 are the half sizes. A list with all its targets on one side costs almost nothing;
a list split evenly costs the most. Min-cut and this objective agree often enough to look right
and disagree exactly on the hub vertices that dominate a power-law graph — which is why the wrong
one still produced a plausible-looking ordering that compressed badly.

THE MOVE. For each vertex v, gain(v) = the total cost change across every list that CONTAINS v
if v swaps sides. Compute gains for both halves, sort each descending, and swap pairs top-against-
top while gain(a) + gain(b) > 0. Swapping in pairs is what keeps |V1| = |V2| fixed, which in turn
is what lets n1/n2 stay constant inside a level.

EVERYTHING IS O(E) PER ITERATION AND VECTORISED. Two bincounts give every list's (d1, d2); one
more scatters the per-list gain back onto vertices. No Python loop touches an edge. Recursion is
an explicit stack, and each level's edge arrays are freed as soon as they are split, so peak
memory stays O(E) rather than O(E * depth).

    python3 -m tools.bisect_bp --edges <path.txt.gz> --sizes 320000
    python3 -m tools.bisect_bp --edges <path.txt.gz> --sizes 0        # 0 = the whole graph
"""
from __future__ import annotations

import argparse
import sys
import time

import numpy as np

from tools.measure_topology_scaling import (ORDERINGS, ball, build_csr, induce, load_edges, log)
from tools.measure_codecs import len_zeta
from tools.stage1_complete import gaps_vectorised


# ── the BP objective ─────────────────────────────────────────────────────────
def _cost(d, n):
    """d * log2(n / (d+1)) — the bits a half contributes for a list with d targets in it.

    Vectorised and safe at d = 0 (contributes 0) and at n = 0 (an empty half, which only happens
    for a degenerate |V| = 1 subproblem that we never recurse into).
    """
    # d is clamped at 0 because the "what if one more/one fewer" probes below evaluate d-1 at
    # d = 0. Those entries belong to lists that cannot contain the vertex being moved, so their
    # value is never read — clamping keeps them finite instead of inf so nothing can propagate.
    d = np.maximum(np.asarray(d, dtype=np.float64), 0.0)
    return d * np.log2(np.maximum(n, 1.0) / (d + 1.0))


def _refine(esrc_c, etgt_c, nlists, side, n1, n2, iters):
    """One level: swap vertices between the two halves until the objective stops improving.

    side is a bool array over the level's vertices (True = first half). Returns the number of
    swaps applied, so the caller can stop early on a level that has converged.
    """
    swapped_total = 0
    ones = np.ones(len(esrc_c), dtype=np.float64)
    for _ in range(iters):
        in1 = side[etgt_c].astype(np.float64)
        d1 = np.bincount(esrc_c, weights=in1, minlength=nlists)
        tot = np.bincount(esrc_c, weights=ones, minlength=nlists)
        d2 = tot - d1

        base = _cost(d1, n1) + _cost(d2, n2)
        # moving one target from half 1 to half 2, and the reverse
        g12 = base - (_cost(d1 - 1, n1) + _cost(d2 + 1, n2))
        g21 = base - (_cost(d1 + 1, n1) + _cost(d2 - 1, n2))

        # scatter each list's gain onto the vertices it contains
        gain12 = np.bincount(etgt_c, weights=g12[esrc_c], minlength=len(side))
        gain21 = np.bincount(etgt_c, weights=g21[esrc_c], minlength=len(side))

        i1 = np.flatnonzero(side)
        i2 = np.flatnonzero(~side)
        if len(i1) == 0 or len(i2) == 0:
            break
        a = i1[np.argsort(-gain12[i1], kind="stable")]
        b = i2[np.argsort(-gain21[i2], kind="stable")]
        m = min(len(a), len(b))
        pair = gain12[a[:m]] + gain21[b[:m]]
        k = int(np.searchsorted(-pair, 0.0, side="left"))   # pair is descending
        if k == 0:
            break
        side[a[:k]] = False
        side[b[:k]] = True
        swapped_total += k
    return swapped_total


def bisect_order(indptr, targets, n, min_part=16, iters=8, log_every=0):
    """Recursive graph bisection. Returns an ordering (array of original ids, best first)."""
    src = np.repeat(np.arange(n, dtype=np.int64), np.diff(indptr))
    tgt = targets.astype(np.int64)

    order = np.arange(n, dtype=np.int64)      # the layout, refined in place
    # stack entries: (lo, hi, esrc, etgt) — the vertex slice and the edges whose TARGET is in it
    stack = [(0, n, src, tgt)]
    del src, tgt
    levels = 0
    t0 = time.perf_counter()

    while stack:
        lo, hi, esrc, etgt = stack.pop()
        size = hi - lo
        if size <= min_part or len(etgt) == 0:
            del esrc, etgt
            continue
        levels += 1

        # compact the two endpoint spaces so bincount is over dense ranges
        pos = np.full(n, -1, dtype=np.int64)
        pos[order[lo:hi]] = np.arange(size, dtype=np.int64)
        etgt_c = pos[etgt]
        ulist, esrc_c = np.unique(esrc, return_inverse=True)

        h = size // 2
        side = np.zeros(size, dtype=bool)
        side[:h] = True                          # seed from the CURRENT layout, not at random:
        # the parent already grouped these vertices, so starting from its order converges in far
        # fewer swaps than a random split and makes the whole recursion deterministic.
        n1, n2 = h, size - h
        _refine(esrc_c, etgt_c, len(ulist), side, n1, n2, iters)

        # materialise the new layout for this slice: first half then second half
        seg = order[lo:hi]
        order[lo:hi] = np.concatenate([seg[side], seg[~side]])

        # split the edge set by which half each target landed in
        left = side[etgt_c]
        stack.append((lo + h, hi, esrc[~left], etgt[~left]))
        stack.append((lo, lo + h, esrc[left], etgt[left]))
        del esrc, etgt, etgt_c, esrc_c, ulist, pos, side, left
        if log_every and levels % log_every == 0:
            log(f"  bisect: {levels} splits, {time.perf_counter()-t0:.0f}s")
    return order


def bpa(indptr, targets, order, n, k=4):
    g = gaps_vectorised(indptr, targets, order, n)
    return float(len_zeta(g, k).sum()) / max(len(g), 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edges", required=True)
    ap.add_argument("--sizes", default="320000")
    ap.add_argument("--iters", type=int, default=8)
    ap.add_argument("--min-part", type=int, default=16)
    args = ap.parse_args()

    src, dst, N = load_edges(args.edges)
    indptr, targets = build_csr(src, dst, N)
    del src, dst
    log(f"CSR {N:,} nodes / {len(targets):,} arcs / degree {len(targets)/N:.2f}")

    for want in [int(s) for s in args.sizes.split(",")]:
        if want <= 0 or want >= N:
            ip, tg, n = indptr, targets, N
        else:
            keep = ball(indptr, targets, N, want)
            s2, d2, n = induce(indptr, targets, keep)
            ip, tg = build_csr(s2, d2, n)
            del s2, d2
        print(f"\n=== n={n:,}  arcs={len(tg):,}  degree={len(tg)/n:.2f}   (zeta_4 bits/arc) ===")

        base = None
        for oname in ("natural", "BFS", "community"):
            t0 = time.perf_counter()
            v = bpa(ip, tg, ORDERINGS[oname](ip, tg, n), n)
            base = v if oname == "natural" else base
            print(f"  {oname:<24}{v:>8.2f}          [{time.perf_counter()-t0:.0f}s]", flush=True)

        t0 = time.perf_counter()
        o = bisect_order(ip, tg, n, min_part=args.min_part, iters=args.iters,
                         log_every=0 if n < 1_000_000 else 2000)
        v = bpa(ip, tg, o, n)
        print(f"  {'recursive bisection':<24}{v:>8.2f}   {100*(v/base-1):+6.1f}% vs natural"
              f"   [{time.perf_counter()-t0:.0f}s]", flush=True)

    print("\nPUBLISHED TARGET (Dhulipala KDD'16 Table 2, soc-LiveJournal1, BV encoder, FULL graph):")
    print("  natural 14.61  ->  recursive bisection 10.73   (-26.6%)")
    print("Compare the PERCENTAGE, not the absolute: their encoder also carries reference/copy")
    print("coding and Elias-Fano offsets, which this measures separately.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
