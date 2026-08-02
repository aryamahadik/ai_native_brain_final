"""E6 — THE SLOPE UNDER A LOCALITY-PRESERVING ORDERING. The measurement the budget needed and never had.

THE HOLE. E1 measured "+0.96 bits/arc per doubling of N" and the budget extrapolates that from
4.85e6 to 2e9 — 412x, nine doublings, +8.7 bits/arc. But E1 measured the slope under **natural and
BFS orderings only** (`stage1_complete.py:190`), and the artifact we actually ship is **bisection
ordered**. Nobody checked whether the slope survives a good ordering.

WHY IT ALMOST CERTAINLY DOES NOT. Under a bad ordering a neighbour is a uniformly random node, so
the mean gap is ~n/degree and bits/arc grows at exactly **+1.0 per doubling of n** — the id space
doubled, and that is the entire effect. Our measured +0.96 is that, and nothing else.

Under a locality-preserving ordering the picture is different in kind. An intra-community arc's gap
is bounded by the COMMUNITY size, which does not grow with n — a graph 1000x larger has 1000x more
communities, not larger ones. Only the cross-community fraction pays the id-space growth. We
measured 80.5% of edges staying inside a community, so the slope should be roughly

    0.195 x 1.0 = +0.2 bits/arc per doubling

not +0.96. If that holds, the 2e9 projection is overstated by ~7 bits/arc, which is **5.8 GB** on
the 2e9 budget — larger than every compression lever in the plan combined.

This measures it directly: density pinned, N swept, ordering = recursive bisection, same zeta_4.

    python3 -m tools.measure_slope_ordered --edges <path.txt.gz> --deg 3.33
"""
from __future__ import annotations

import argparse
import math
import sys
import time

import numpy as np

from tools.measure_topology_scaling import ORDERINGS, build_csr, load_edges, log
from tools.stage1_complete import gaps_vectorised, sample_matched
from tools.measure_codecs import len_zeta
from tools.bisect_bp import bisect_order


def bpa(indptr, targets, order, n, k=4):
    g = gaps_vectorised(indptr, targets, order, n)
    return float(len_zeta(g, k).sum()) / max(len(g), 1), float(np.mean(g))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edges", required=True)
    ap.add_argument("--deg", type=float, default=3.33, help="density to pin (our operating point)")
    ap.add_argument("--sizes", default="50000,200000,800000,3200000")
    ap.add_argument("-k", type=int, default=4)
    args = ap.parse_args()

    src, dst, N = load_edges(args.edges)
    indptr, targets = build_csr(src, dst, N)
    del src, dst
    log(f"CSR {N:,} nodes / {len(targets):,} arcs / degree {len(targets)/N:.2f}")

    print(f"\n=== slope in N, density pinned at {args.deg} arcs/node (zeta_{args.k}) ===")
    print(f"  {'N':>10}{'arcs':>11}{'deg':>7}{'natural':>10}{'BFS':>9}{'community':>11}"
          f"{'BISECTION':>11}{'mean gap':>12}")
    pts = {}
    for want in [int(s) for s in args.sizes.split(",")]:
        if want > N:
            continue
        t0 = time.perf_counter()
        s2, d2, n = sample_matched(indptr, targets, N, want, args.deg)
        if n < 1000 or len(s2) < 1000:
            continue
        ip, tg = build_csr(s2, d2, n)
        row = f"  {n:>10,}{len(tg):>11,}{len(tg)/n:>7.2f}"
        mg = 0
        for oname in ("natural", "BFS", "community"):
            v, mg = bpa(ip, tg, ORDERINGS[oname](ip, tg, n), n, args.k)
            pts.setdefault(oname, []).append((n, v))
            row += f"{v:>10.2f}" if oname != "community" else f"{v:>11.2f}"
        v, mg = bpa(ip, tg, bisect_order(ip, tg, n, min_part=16, iters=8), n, args.k)
        pts.setdefault("bisection", []).append((n, v))
        print(row + f"{v:>11.2f}{mg:>12,.0f}   [{time.perf_counter()-t0:.0f}s]", flush=True)

    print(f"\n  {'ordering':<12}{'slope /doubling':>17}{'bpa @ 2e9':>12}{'vs natural':>13}")
    proj = {}
    for o, p in pts.items():
        if len(p) < 2:
            continue
        sl = (p[-1][1] - p[0][1]) / math.log2(p[-1][0] / p[0][0])
        pr = p[-1][1] + sl * math.log2(2e9 / p[-1][0])
        proj[o] = pr
        base = proj.get("natural", pr)
        print(f"  {o:<12}{sl:>+16.2f}{pr:>12.1f}{100*(pr/base-1):>+12.1f}%")

    if "bisection" in proj and "natural" in proj:
        GB = 1024 ** 3
        arcs = 2e9 * 3.33
        d = proj["natural"] - proj["bisection"]
        print(f"\n  THE NUMBER THE BUDGET NEEDED: the budget used the NATURAL/BFS slope "
              f"({proj['natural']:.1f} bpa)")
        print(f"  but ships a BISECTION-ordered artifact ({proj['bisection']:.1f} bpa).")
        print(f"  Difference {d:.1f} bits/arc = {arcs*d/8/GB:.1f} GB at 2e9 nodes.")
        print(f"  stream at 2e9: {arcs*proj['bisection']/8/GB:.1f} GB "
              f"(+ 1.96 EF + 0.70 MPH + 1.19 centroids = "
              f"{arcs*proj['bisection']/8/GB + 3.85:.1f} GB total)")
        print(f"\n  ⚠️ A FLAT SLOPE IS THE CLAIM TO DISTRUST, NOT THE STEEP ONE. If bisection's")
        print(f"  slope came out near zero, check that the sampler is not handing every size the")
        print(f"  same effective community structure — the honest test is whether the slope is")
        print(f"  reproduced on a DIFFERENT graph.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
