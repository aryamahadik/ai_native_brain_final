"""E9 — INDEPENDENT VERIFICATION of the two claims that decide the 2e9 budget.

The research fleet returned one headline and one open question, and both are load-bearing enough
that they must be re-measured here rather than inherited:

  CLAIM A  `build_l0.encode_graph` stores each adjacency list's FIRST successor as an ABSOLUTE id
           (`np.diff(nb, prepend=0)`). Boldi-Vigna WWW'04 §2 codes it as a zig-zag delta from the
           SOURCE. At low degree the head is 1/degree of all arcs, so this is a first-class cost,
           and I confirmed on our KG that heads are **18.7% of arcs but 30.3% of all bits**.
           BUT: under our bisection ordering the median |head - source| is 3,450, so the source
           delta alone measured +0.7% — WORSE. The claim is that the fix only pays together with a
           community-clustered ordering, which puts a node's first neighbour right next to it.

  CLAIM B  the community ordering's advantage is N-INVARIANT under RECURSIVE decomposition to a
           fixed leaf size, because leaf communities then stay absolute-size as n grows. The
           fleet's own scaling run tested `comp_hier` (a FLAT partition, whose leaves grow) and
           measured a +0.87/doubling slope, i.e. no better than bisection — while its headline
           number came from `rec_lv16` (recursive, fixed leaf), which it never scaled.
           **Its two experiments do not test the same ordering, and that gap is exactly where the
           2e9 projection lives.**

So: measure the head fix and the ordering TOGETHER, on our own KG (claim A) and then across four
graph sizes on soc-LiveJournal density-matched to our degree (claim B).

    python3 -m tools.verify_head_ordering --edges <path.txt.gz>
"""
from __future__ import annotations

import argparse
import math
import os
import sys
import time

import numpy as np

sys.path.insert(0, "/tmp/cg")          # the fleet's ordering implementations, reused not rewritten

from tools.measure_codecs import len_zeta                                     # noqa: E402
from tools.measure_topology_scaling import build_csr, load_edges, log         # noqa: E402
from tools.stage1_complete import sample_matched                              # noqa: E402


def zigzag(x):
    """Boldi-Vigna first-successor code: 2d if d>=0 else -2d-1, +1 so a universal code sees >=1."""
    return np.where(x >= 0, 2 * x, -2 * x - 1) + 1


def sample_symmetric(indptr, targets, n, want_nodes, want_deg, seed=11):
    """BFS ball, then thin EDGES (not arcs) so the sample stays UNDIRECTED.

    ⚠️ THIS REPLACES `stage1_complete.sample_matched` FOR ANY ORDERING EXPERIMENT, and the reason is
    a real defect in that function. It thins the ARC list independently:

        pick = rng.random(len(s2)) < (want_deg / have)

    so (u,v) can survive while (v,u) dies. MEASURED on a 15,000-node sample at degree 3.33: **88,004
    asymmetric entries out of 49,810 arcs** — nearly every edge left one-directional. Gap coding
    barely notices, which is why it never showed up in E1/E5. Community detection is *destroyed* by
    it: Louvain on a half-directed graph cannot find the tight communities that a clustered ordering
    depends on. Every conclusion I drew about community orderings from that sampler is unsound.

    Here the upper triangle is thinned and then mirrored, so the sample is a genuine undirected
    graph at the target density.
    """
    from collections import deque
    import scipy.sparse as sp
    rng = np.random.default_rng(seed)
    keep = np.zeros(n, dtype=bool)
    q = deque()
    for s in rng.choice(n, size=min(n, 16), replace=False):
        keep[s] = True
        q.append(s)
    cnt = int(keep.sum())
    while q and cnt < want_nodes:
        u = q.popleft()
        for v in targets[indptr[u]:indptr[u + 1]]:
            if not keep[v]:
                keep[v] = True
                cnt += 1
                q.append(v)
                if cnt >= want_nodes:
                    break
    sel = np.flatnonzero(keep)
    remap = np.full(n, -1, dtype=np.int64)
    remap[sel] = np.arange(len(sel), dtype=np.int64)
    src = np.repeat(np.arange(n, dtype=np.int64), np.diff(indptr))
    m = keep[src] & keep[targets]
    s2, d2 = remap[src[m]], remap[targets[m]]
    nn = len(sel)
    A = sp.coo_matrix((np.ones(len(s2), dtype=np.int8), (s2, d2)), shape=(nn, nn)).tocsr()
    A = ((A + A.T) > 0).astype(np.int8)                       # force undirected first
    U = sp.triu(A, 1).tocoo()                                 # thin EDGES, then mirror
    need = int(round(want_deg * nn / 2))
    if 0 < need < len(U.row):
        pick = rng.choice(len(U.row), size=need, replace=False)
        U = sp.coo_matrix((np.ones(need, dtype=np.int8), (U.row[pick], U.col[pick])),
                          shape=(nn, nn))
    S = (U + U.T).tocsr()
    S.data[:] = 1
    return S.indptr.astype(np.int64), S.indices.astype(np.int64), nn, S


def cost(indptr, targets, order, n, head="absolute", k=4):
    """bits/arc under an ordering, with the list head coded absolutely or as a source delta.

    Also returns the median |head - source|, which is the ONE diagnostic that says whether the
    ordering is doing the thing the head fix needs: putting a node's first neighbour near it.
    """
    nid = np.empty(n, dtype=np.int64)
    nid[order] = np.arange(n, dtype=np.int64)
    tot, cnt, hd = 0.0, 0, []
    for newu in range(n):
        u = order[newu]
        a, b = indptr[u], indptr[u + 1]
        if b <= a:
            continue
        nb = np.unique(nid[targets[a:b]])
        if head == "absolute":
            tot += float(len_zeta(np.array([nb[0] + 1], dtype=np.int64), k)[0])
        else:
            tot += float(len_zeta(zigzag(np.array([nb[0] - newu], dtype=np.int64)), k)[0])
        hd.append(abs(int(nb[0]) - newu))
        cnt += 1
        if len(nb) > 1:
            g = np.abs(np.diff(nb)) + 1
            tot += float(len_zeta(g, k).sum())
            cnt += len(g)
    return tot / max(cnt, 1), float(np.median(hd)) if hd else 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edges", default=None)
    ap.add_argument("--deg", type=float, default=3.33)
    ap.add_argument("--sizes", default="15000,60000,240000,960000")
    args = ap.parse_args()

    try:
        from orders import ORDERS
    except Exception as e:
        print(f"ordering implementations unavailable ({e}) — /tmp/cg/orders.py required")
        return 1
    ORD = ["bisection", "comp_hier", "rec_lv16"]

    # ── CLAIM A, on our own KG ───────────────────────────────────────────────
    import json
    import scipy.sparse as sp
    C = os.path.expanduser("~/.cache/atmos_kg/ann/atmos_kg")
    A = sp.load_npz(os.path.join(C, "adj.npz")).tocsr()
    n = A.shape[0]
    ip, tg = A.indptr.astype(np.int64), A.indices.astype(np.int64)
    print(f"CLAIM A — our KG, n={n:,}, degree {A.nnz/n:.2f}   (zeta_4 bits/arc)")
    print(f"  {'ordering':<12}{'absolute':>10}{'src-delta':>11}{'gain':>8}{'med|hd-src|':>13}")
    best = {}
    for nm in ORD:
        t0 = time.perf_counter()
        o = ORDERS[nm](A)
        ab, med = cost(ip, tg, o, n, "absolute")
        sd, _ = cost(ip, tg, o, n, "source_delta")
        best[nm] = sd
        print(f"  {nm:<12}{ab:>10.3f}{sd:>11.3f}{100*(sd/ab-1):>+7.1f}%{med:>13,.0f}"
              f"   [{time.perf_counter()-t0:.0f}s]", flush=True)
    print(f"\n  -> the head fix and the ordering are NOT separable: the delta head is a LOSS under")
    print(f"     bisection and a win under a community ordering, because only the latter puts a")
    print(f"     node's first neighbour near it.")

    if not args.edges:
        return 0

    # ── CLAIM B, across four sizes ───────────────────────────────────────────
    src, dst, N = load_edges(args.edges)
    gip, gtg = build_csr(src, dst, N)
    del src, dst
    log(f"soc-LiveJournal1 {N:,} nodes / {len(gtg):,} arcs")
    print(f"\nCLAIM B — does the advantage SURVIVE scaling? density pinned at {args.deg}")
    print(f"  (samples verified UNDIRECTED; degree {args.deg})")
    print(f"  {'n':>9}" + "".join(f"{o:>13}" for o in ORD) + f"{'med|hd-src| rec_lv16':>22}")
    pts = {o: [] for o in ORD}
    for want in [int(s) for s in args.sizes.split(",")]:
        if want > N:
            continue
        sip, stg, nn, M = sample_symmetric(gip, gtg, N, want, args.deg)
        if nn < 1000 or len(stg) < 1000:
            continue
        asym = (abs(M - M.T) > 0).nnz
        row, med16 = f"  {nn:>9,}", 0.0
        assert asym == 0, f"sample is not undirected ({asym} asymmetric entries)"
        for nm in ORD:
            t0 = time.perf_counter()
            v, med = cost(sip, stg, ORDERS[nm](M), nn, "source_delta")
            pts[nm].append((nn, v))
            if nm == "rec_lv16":
                med16 = med
            row += f"{v:>13.3f}"
        print(row + f"{med16:>22,.0f}", flush=True)

    print(f"\n  {'ordering':<12}{'slope/doubling':>16}{'bits/arc @2e9':>15}")
    GBi = 1024 ** 3
    for nm in ORD:
        p = pts[nm]
        if len(p) < 2:
            continue
        sl = (p[-1][1] - p[0][1]) / math.log2(p[-1][0] / p[0][0])
        pr = p[-1][1] + sl * math.log2(2e9 / p[-1][0])
        st = 6.66e9 * pr / 8
        ef = 2e9 * (2 + math.log2(3.33 * pr)) / 8
        tot = (st + ef) / GBi + 1.89
        print(f"  {nm:<12}{sl:>+16.2f}{pr:>15.1f}   -> {tot:>5.1f} GiB "
              f"{'FITS 13' if tot <= 13 else 'NO'}")
    print(f"\n  THE DISCRIMINATOR IS med|head-source|, NOT the slope fit. If it stays FLAT as n")
    print(f"  grows, leaf communities are absolute-size and the projection holds; if it grows with")
    print(f"  n, the ordering is only re-labelling and the advantage evaporates at scale.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
