"""STAGE 1 · E5 — bits/arc as a function of DEGREE, because the 2 B budget extrapolates across it.

THE PROBLEM THIS EXISTS TO CATCH. E1 measured the slope in N with density pinned at **14.00
arcs/node**, and the memory budget then applies that slope to a graph of **1.76 arcs/node** (2.76
before demotion, 0.639x after). Those are not the same regime, and the existing data already hints
which way the error runs:

    320 k nodes @ degree 35.5  ->  13.48 bits/arc
    4.85 M nodes @ degree 14.2  ->  16.25 bits/arc

N went UP and degree went DOWN, and E1 attributed all of that movement to N. Some of it is degree:
a sparser adjacency list means the same id space is crossed in fewer, therefore LARGER, jumps, so
bits/arc should RISE as degree falls. If so, the budget's degree-14 slope is **optimistic** for a
degree-1.76 graph, and the 2 B figure is soft in the unsafe direction.

So: hold N fixed, sweep degree, and read the second axis directly instead of arguing about it.
Uniform edge thinning preserves the gap DISTRIBUTION's shape while changing its density, which is
exactly the variable under test.

    python3 -m tools.measure_degree --edges <path.txt.gz>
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edges", required=True)
    ap.add_argument("--nodes", type=int, default=300_000)
    ap.add_argument("--degrees", default="1.5,2,3,5,8,14,22")
    ap.add_argument("-k", type=int, default=4)
    args = ap.parse_args()

    src, dst, N = load_edges(args.edges)
    indptr, targets = build_csr(src, dst, N)
    del src, dst
    log(f"CSR {N:,} nodes / {len(targets):,} arcs / degree {len(targets)/N:.2f}")

    print(f"\n=== bits/arc vs DEGREE at FIXED N ~ {args.nodes:,} (zeta_{args.k}) ===")
    print(f"  {'degree':>8}{'arcs':>12}{'natural':>10}{'bisection':>11}{'mean gap':>12}")
    pts = []
    from tools.bisect_bp import bisect_order
    for want_deg in [float(x) for x in args.degrees.split(",")]:
        t0 = time.perf_counter()
        s2, d2, n = sample_matched(indptr, targets, N, args.nodes, want_deg)
        if n < 1000 or len(s2) < 1000:
            continue
        ip, tg = build_csr(s2, d2, n)
        deg = len(tg) / n
        g = gaps_vectorised(ip, tg, np.arange(n, dtype=np.int64), n)
        nat = float(len_zeta(g, args.k).sum()) / len(g)
        o = bisect_order(ip, tg, n, min_part=16, iters=8)
        gb = gaps_vectorised(ip, tg, o, n)
        bis = float(len_zeta(gb, args.k).sum()) / len(gb)
        pts.append((deg, nat, bis))
        print(f"  {deg:>8.2f}{len(tg):>12,}{nat:>10.2f}{bis:>11.2f}{np.mean(g):>12,.0f}"
              f"   [{time.perf_counter()-t0:.0f}s]", flush=True)

    if len(pts) >= 2:
        print(f"\n  slope in log2(degree), N held fixed:")
        for idx, lab in ((1, "natural"), (2, "bisection")):
            lo, hi = pts[0], pts[-1]
            sl = (hi[idx] - lo[idx]) / math.log2(hi[0] / lo[0])
            print(f"    {lab:<10} {sl:+.2f} bits/arc per doubling of degree")
        # the budget's operating point
        ref = min(pts, key=lambda p: abs(p[0] - 14.0))
        tgt = 1.765
        for idx, lab in ((1, "natural"), (2, "bisection")):
            lo, hi = pts[0], pts[-1]
            sl = (hi[idx] - lo[idx]) / math.log2(hi[0] / lo[0])
            adj = ref[idx] + sl * math.log2(tgt / ref[0])
            print(f"    {lab:<10} at degree 14.00 = {ref[idx]:.2f}  ->  at degree {tgt} = "
                  f"{adj:.2f}   ({adj-ref[idx]:+.2f})")
        print(f"\n  READ THIS INTO THE BUDGET: the E1 slope in N was measured at degree 14.00 and")
        print(f"  the 2 B budget runs at degree {tgt} after demotion. The correction above is a")
        print(f"  SECOND axis the budget was not carrying — apply BOTH, or the figure is optimistic.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
