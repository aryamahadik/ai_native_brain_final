"""STAGE 1 · E1 — does bits/arc grow with N? The measurement that gates the CARTOGRAPH design.

THE QUESTION. Our whole L0 budget rests on 13.60 gap-bits/arc, measured on a 22,607-node graph
with a 15-bit id universe. At 2e9 the universe is 31-bit. Delta-coded adjacency costs ~log2(gap)
bits per neighbour, so if the vertex ordering carries NO locality the mean gap is ~N/d and
bits/arc tracks log2(N) — at which point 2 billion nodes does NOT fit 10 GB. If the ordering DOES
carry locality, gaps stay small and bits/arc is roughly FLAT in N. That is why web graphs hold
~3 bits/link at 118M nodes.

A single measurement at one N cannot tell these apart, and our own attempt to extrapolate from
22.6k was a confound (gaps grew while average degree also grew, and the two cancelled). So:
measure the SAME orderings on DENSITY-PRESERVING subgraphs of a real social graph across two
orders of magnitude and look at the slope.

DATASET. soc-LiveJournal1 (SNAP): 4.8M nodes / 69M edges. Social-shaped like a KG, unlike a web
crawl whose URL ordering gives it free locality. Chosen over twitter-2010 because 1.47B arcs is
~6 GB of CSR before any ordering work and this box has ~4.5 GB reclaimable — measuring a slope on
a graph that fits beats OOM-ing on one that does not.

VALIDATION TARGET, so we learn whether our IMPLEMENTATION is right and not just what it reports:
Dhulipala et al. KDD 2016, Table 2, same BV-style encoder — LiveJournal 14.61 -> 10.73 bits/edge
after recursive graph bisection. If our natural-order number is nowhere near 14.6, the harness is
wrong before any conclusion is drawn.

    python3 -m tools.measure_topology_scaling --edges <path.txt.gz>
"""
from __future__ import annotations

import argparse
import gzip
import math
import os
import sys
import time

import numpy as np


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


# ── loading ──────────────────────────────────────────────────────────────────
def load_edges(path):
    """SNAP edge list -> (src, dst) int32 arrays, ids compacted to 0..n-1."""
    log(f"reading {path} …")
    op = gzip.open if str(path).endswith(".gz") else open
    # np.loadtxt is ~100x too slow at 69M rows and allocates far more than the data. pandas'
    # C engine parses this in seconds; fall back only if pandas is missing.
    try:
        import pandas as pd
        with op(path, "rt") as fh:
            df = pd.read_csv(fh, sep=r"\s+", comment="#", header=None,
                             names=["s", "d"], dtype=np.int64, engine="c")
        src = df["s"].to_numpy()
        dst = df["d"].to_numpy()
        del df
    except ImportError:                                          # pragma: no cover
        with op(path, "rt") as fh:
            raw = np.loadtxt(fh, dtype=np.int64, comments="#")
        src, dst = raw[:, 0], raw[:, 1]
        del raw
    uniq, inv = np.unique(np.concatenate([src, dst]), return_inverse=True)
    m = len(src)
    src = inv[:m].astype(np.int32)
    dst = inv[m:].astype(np.int32)
    log(f"  {len(uniq):,} nodes, {m:,} arcs (ids compacted)")
    return src, dst, len(uniq)


def build_csr(src, dst, n):
    """Sorted-by-source CSR. indptr int64 (edge counts exceed int32 on big graphs)."""
    order = np.argsort(src, kind="stable")
    s, d = src[order], dst[order]
    counts = np.bincount(s, minlength=n)
    indptr = np.zeros(n + 1, dtype=np.int64)
    np.cumsum(counts, out=indptr[1:])
    return indptr, d


# ── the metric ───────────────────────────────────────────────────────────────
def _varint_bytes(v):
    """Bytes a LEB128 varint takes. Vectorised: 1 byte per 7 bits."""
    v = np.asarray(v, dtype=np.int64)
    bits = np.maximum(1, np.ceil(np.log2(np.maximum(v, 1) + 1)))
    return np.maximum(1, np.ceil(bits / 7.0))


def gap_bits(indptr, targets, order, n):
    """Gap-stream bits per arc under a vertex ordering, plus the mean gap.

    Offsets are reported SEPARATELY: at low average degree the offset array dominates (44.6% of
    the cost on our own KG at d=2.76), and mixing the two hides which lever is doing the work.
    """
    newid = np.empty(n, dtype=np.int64)
    newid[order] = np.arange(n, dtype=np.int64)
    total_bytes, entries, gapsum = 0, 0, 0
    # chunk over source nodes so we never materialise a second copy of the whole edge array
    CH = 200_000
    for lo in range(0, n, CH):
        hi = min(n, lo + CH)
        for u in range(lo, hi):
            a, b = indptr[u], indptr[u + 1]
            if b <= a:
                continue
            nb = np.unique(newid[targets[a:b]])
            gaps = np.diff(nb, prepend=np.int64(0))
            total_bytes += int(_varint_bytes(np.abs(gaps)).sum()) + int(_varint_bytes(len(nb))[()])
            gapsum += int(np.abs(gaps).sum())
            entries += len(nb)
    return (total_bytes * 8 / max(entries, 1)), (gapsum / max(entries, 1)), entries


# ── orderings ────────────────────────────────────────────────────────────────
def order_natural(indptr, targets, n):
    return np.arange(n, dtype=np.int64)


def order_degree(indptr, targets, n):
    deg = np.diff(indptr)
    return np.argsort(-deg, kind="stable").astype(np.int64)


def order_bfs(indptr, targets, n):
    deg = np.diff(indptr)
    seen = np.zeros(n, dtype=bool)
    out = np.empty(n, dtype=np.int64)
    k = 0
    from collections import deque
    for s in np.argsort(-deg, kind="stable"):
        if seen[s]:
            continue
        seen[s] = True
        q = deque([s])
        while q:
            u = q.popleft()
            out[k] = u
            k += 1
            nb = targets[indptr[u]:indptr[u + 1]]
            for v in nb[~seen[nb]]:
                if not seen[v]:
                    seen[v] = True
                    q.append(v)
    return out[:k] if k == n else np.concatenate([out[:k], np.flatnonzero(~seen)])


def order_community(indptr, targets, n, iters=6, rng=None):
    """Label propagation, then group by community with hubs first inside each."""
    rng = rng or np.random.default_rng(7)
    lab = np.arange(n, dtype=np.int64)
    deg = np.diff(indptr)
    for _ in range(iters):
        changed = 0
        for u in rng.permutation(n):
            a, b = indptr[u], indptr[u + 1]
            if b <= a:
                continue
            l, c = np.unique(lab[targets[a:b]], return_counts=True)
            best = l[np.argmax(c)]
            if best != lab[u]:
                lab[u] = best
                changed += 1
        if not changed:
            break
    # big communities first; hubs first within a community
    return np.lexsort((-deg, lab)).astype(np.int64)


def order_bisection(indptr, targets, n, depth=8):
    """Recursive graph bisection (Dhulipala et al. KDD 2016), depth-limited.

    Splits a vertex set in two and greedily swaps across the cut to minimise the BP move gain,
    then recurses. Depth-limited because the published version runs to singleton leaves, which is
    far more compute than this measurement needs to establish the SLOPE.
    """
    deg = np.diff(indptr)
    order = np.argsort(-deg, kind="stable").astype(np.int64)   # seed with a decent order

    # Membership MASK, not a set scan. The first version called np.isin(nb, other_half) per
    # vertex, which is O(deg * n/2) each and ~7e9 operations at only 20k nodes — it did not
    # finish. A boolean mask over the whole vertex space makes it O(deg).
    inother = np.zeros(n, dtype=bool)

    def gains(part):
        g = np.empty(len(part), dtype=np.int64)
        for i, u in enumerate(part):
            a, b = indptr[u], indptr[u + 1]
            if b <= a:
                g[i] = 0
                continue
            k = int(inother[targets[a:b]].sum())
            g[i] = 2 * k - (b - a)               # (in other) - (in own)
        return g

    def rec(vs, d):
        if d <= 0 or len(vs) < 64:
            return vs
        mid = len(vs) // 2
        left, right = vs[:mid].copy(), vs[mid:].copy()
        for _ in range(3):                       # BP does a handful of refinement rounds
            inother[:] = False
            inother[right] = True
            gl = gains(left)                     # left vertices: "other" is right
            inother[:] = False
            inother[left] = True
            gr = gains(right)                    # right vertices: "other" is left
            li, ri = np.argsort(-gl), np.argsort(-gr)
            k = min(len(left), len(right), max(1, len(vs) // 20))
            pairs = [(i, j) for i, j in zip(li[:k], ri[:k]) if gl[i] + gr[j] > 0]
            if not pairs:
                break
            for i, j in pairs:
                left[i], right[j] = right[j], left[i]
        return np.concatenate([rec(left, d - 1), rec(right, d - 1)])

    return rec(order, depth)


ORDERINGS = {
    "natural": order_natural,
    "degree": order_degree,
    "BFS": order_bfs,
    "community": order_community,
    "bisection": order_bisection,
}


# ── density-preserving subsampling ───────────────────────────────────────────
def ball(indptr, targets, n, target, seed=5):
    """BFS ball of `target` nodes. Random node sampling collapses edge density and makes the
    offset array dominate — that error produced a NEGATIVE slope in our first attempt."""
    from collections import deque
    rng = np.random.default_rng(seed)
    keep = np.zeros(n, dtype=bool)
    q = deque()
    for s in rng.choice(n, size=min(n, 16), replace=False):
        if not keep[s]:
            keep[s] = True
            q.append(s)
    cnt = int(keep.sum())
    while q and cnt < target:
        u = q.popleft()
        for v in targets[indptr[u]:indptr[u + 1]]:
            if not keep[v]:
                keep[v] = True
                cnt += 1
                q.append(v)
                if cnt >= target:
                    break
    return np.flatnonzero(keep)


def induce(indptr, targets, keep):
    """Induced subgraph on `keep`, renumbered 0..k-1."""
    n = len(indptr) - 1
    remap = np.full(n, -1, dtype=np.int64)
    remap[keep] = np.arange(len(keep), dtype=np.int64)
    src_l, dst_l = [], []
    for i, u in enumerate(keep):
        nb = targets[indptr[u]:indptr[u + 1]]
        nb = nb[remap[nb] >= 0]
        if len(nb):
            src_l.append(np.full(len(nb), i, dtype=np.int32))
            dst_l.append(remap[nb].astype(np.int32))
    if not src_l:
        return None, None, 0
    return np.concatenate(src_l), np.concatenate(dst_l), len(keep)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edges", required=True)
    ap.add_argument("--sizes", default="50000,200000,800000,2000000")
    ap.add_argument("--orderings", default="natural,degree,BFS,community,bisection")
    args = ap.parse_args()

    names = [o for o in args.orderings.split(",") if o in ORDERINGS]
    sizes = [int(s) for s in args.sizes.split(",")]

    src, dst, N = load_edges(args.edges)
    indptr, targets = build_csr(src, dst, N)
    del src, dst
    log(f"CSR built: {N:,} nodes, {len(targets):,} arcs, mean degree {len(targets)/N:.2f}")

    print(f"\n{'N':>10}{'arcs':>12}{'deg':>7} " + "".join(f"{o:>12}" for o in names)
          + "   (gap bits/arc)")
    print("-" * (31 + 12 * len(names)))
    curves = {o: [] for o in names}
    for target in sizes + [N]:
        t0 = time.perf_counter()
        if target >= N:
            ip, tg, n = indptr, targets, N
        else:
            keep = ball(indptr, targets, N, target)
            s2, d2, n = induce(indptr, targets, keep)
            if n == 0:
                continue
            ip, tg = build_csr(s2, d2, n)
            del s2, d2
        line = f"{n:>10,}{len(tg):>12,}{len(tg)/n:>7.2f} "
        for o in names:
            try:
                ordr = ORDERINGS[o](ip, tg, n)
                bpa, mg, _ = gap_bits(ip, tg, ordr, n)
                curves[o].append((n, bpa, mg))
                line += f"{bpa:>12.2f}"
            except Exception as e:                                  # noqa: BLE001
                line += f"{'ERR':>12}"
                log(f"  {o} failed at n={n}: {type(e).__name__}: {str(e)[:80]}")
        print(line + f"   [{time.perf_counter()-t0:.0f}s]", flush=True)

    print("\nSLOPE — gap bits/arc per doubling of N, and the projection to 2e9:")
    for o in names:
        pts = curves[o]
        if len(pts) < 2:
            continue
        (n0, v0, _), (n1, v1, _) = pts[0], pts[-1]
        slope = (v1 - v0) / math.log2(n1 / n0)
        proj = v1 + slope * math.log2(2e9 / n1)
        print(f"  {o:<12} now {v1:>6.2f}   slope {slope:>+5.2f}/doubling   -> {proj:>6.1f} bpa at 2e9")

    print("\nmean gap (a locality-preserving order keeps this ~flat as N grows):")
    for o in names:
        if curves[o]:
            print(f"  {o:<12} " + "  ".join(f"{n/1000:.0f}k:{mg:,.0f}" for n, _, mg in curves[o]))

    print("\nVALIDATION — Dhulipala KDD'16 Table 2 (same BV-style encoder), LiveJournal:")
    print("  natural 14.61  ->  recursive bisection 10.73 bits/edge")
    print("  If our natural-order number is far from ~14.6, the HARNESS is wrong, not the graph.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
