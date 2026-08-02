"""THE MEMORY BUDGET, computed from the Stage 1 measurements — one source of truth.

Every figure in this file traces to a measurement in `docs/MASTER_BUILD_FINAL_PLAN.md` §8, and the
provenance of each is printed alongside it. It exists because the budget was wrong three times in
one session, each time in the optimistic direction and each time because a term was carried from
an assumption instead of a measurement:

  1. bits/arc was taken as a constant when it GROWS with N            (E1:  +0.96 / doubling of N)
  2. the per-node OFFSET column was omitted entirely                  (build_l0: 37% of the artifact)
  3. the slope was measured at degree 14 and applied at degree 1.765  (E5:  -1.38 / doubling of deg)

⚠️ TWO EXTRAPOLATIONS COMPOUND HERE, and that is the dominant uncertainty in the whole plan.
Everything is measured at 3x10^5-4.8x10^6 nodes and 1.5-22 degree; the target is 2x10^9 nodes at
degree 1.765. Both axes are extrapolated, and the N-slope was only ever measured AT degree 14 — if
it is itself degree-dependent, these numbers move again. Two independent paths through the same
measurements are therefore computed and reported as a RANGE, not a point.

    python3 -m tools.budget
"""
from __future__ import annotations

import math
import sys

GB = 1024 ** 3

# ── measured inputs ──────────────────────────────────────────────────────────
M = {
    "slope_N":        (+0.96, "E1  bits/arc per doubling of N, density pinned at 14.00 arcs/node"),
    "slope_deg":      (-1.38, "E5  bits/arc per doubling of degree, N pinned at 300,000"),
    "bpa_deg14_2e9":  (27.40, "E1  zeta_4 natural, degree 14.00, extrapolated to 2e9"),
    "bpa_deg1765_300k": (16.87, "E5  zeta_4 + bisection, degree 1.765, N = 300,000"),
    "bis_gain_lowdeg": (-0.144, "E5  bisection at degree ~1.5-2 (it is -19.3% at degree 22)"),
    "demote":         (0.624, "E3  1 - 37.6% of arcs are topic-incident, measured structurally"),
    "arcs_per_node":  (5.34,  "build_l0  stored arcs/node on the real KG (both directions)"),
    "mph":            (0.375, "plan  minimal perfect hash, B/node — ASSUMED, not measured"),
    "centroid":       (0.640, "plan  centroid share, B/node — ASSUMED, not measured"),
}


def ef_bits_per_node(degree, bpa):
    """Elias-Fano offsets: n*(2 + log2(U/n)) with U = the stream's total bit length."""
    return 2.0 + math.log2(max(degree * bpa, 2.0))


def budget(nodes, bpa, degree, label):
    arcs = nodes * degree
    stream = arcs * bpa / 8
    ef = nodes * ef_bits_per_node(degree, bpa) / 8
    mph = nodes * M["mph"][0]
    cent = nodes * M["centroid"][0]
    tot = (stream + ef + mph + cent) / GB
    print(f"  {label:<34}{stream/GB:>8.2f}{ef/GB:>8.2f}{mph/GB:>7.2f}{cent/GB:>7.2f}"
          f"{tot:>9.1f} GB   {'FITS' if tot <= 13 else ('TIGHT' if tot <= 16 else 'NO')}")
    return tot


def main():
    print("MEMORY BUDGET — computed from Stage 1 measurements\n" + "=" * 78)
    for k, (v, src) in M.items():
        print(f"  {k:<20}{v:>9}   {src}")

    deg_stored = M["arcs_per_node"][0] * M["demote"][0]      # after demotion, both directions
    deg_plan = 2.76 * M["demote"][0]                          # the plan's own (one-direction) figure
    print(f"\ndegree after demotion: {deg_stored:.2f} stored arcs/node (measured KG, both "
          f"directions)\n{'':23}{deg_plan:.2f} if only one direction is stored (the plan's figure)")

    print("\n⚠️ TWO INDEPENDENT PATHS THROUGH THE SAME MEASUREMENTS — reported as a RANGE.")
    for deg in (deg_plan, deg_stored):
        # path A: start at the E5 point (N=300k, degree 1.765) and extrapolate in N
        a = M["bpa_deg1765_300k"][0] + M["slope_N"][0] * math.log2(2e9 / 3e5)
        a += M["slope_deg"][0] * math.log2(deg / 1.765)
        # path B: start at the E1 point (N=2e9, degree 14) and extrapolate in DEGREE
        b = M["bpa_deg14_2e9"][0] + M["slope_deg"][0] * math.log2(deg / 14.0)
        b *= (1 + M["bis_gain_lowdeg"][0])                    # apply bisection at LOW degree
        print(f"\n  degree {deg:.2f}:  path A (E5 -> N) = {a:.1f}   path B (E1 -> degree) = "
              f"{b:.1f}   bits/arc")
        print(f"  {'':34}{'stream':>8}{'EF':>8}{'MPH':>7}{'cent':>7}{'total':>12}")
        for nodes, nl in ((2e9, "2 B"), (3e9, "3 B")):
            lo, hi = min(a, b), max(a, b)
            budget(nodes, lo, deg, f"{nl} @ {lo:.1f} bpa (optimistic end)")
            budget(nodes, hi, deg, f"{nl} @ {hi:.1f} bpa (pessimistic end)")

    # ── the actionable number: what DOES fit ─────────────────────────────────
    print("\n" + "=" * 78)
    print("WHAT ACTUALLY FITS — solved, not assumed. bits/arc is itself a function of N, so this")
    print("is a fixed point: raise N, bits/arc rises, which raises the footprint again.")
    print(f"  {'RAM for the graph':<20}{'deg 1.72 (one dir)':>22}{'deg 3.33 (both dirs)':>24}")
    for cap in (8, 10, 13, 16, 24, 32, 48, 64):
        row = f"  {str(cap) + ' GB':<20}"
        for deg in (deg_plan, deg_stored):
            lo, hi = 1e6, 4e9
            for _ in range(60):                       # bisect on N until the budget hits `cap`
                mid = (lo + hi) / 2
                bpa = M["bpa_deg1765_300k"][0] + M["slope_N"][0] * math.log2(mid / 3e5) \
                    + M["slope_deg"][0] * math.log2(deg / 1.765)
                arcs = mid * deg
                tot = (arcs * bpa / 8 + mid * ef_bits_per_node(deg, bpa) / 8
                       + mid * (M["mph"][0] + M["centroid"][0])) / GB
                lo, hi = (mid, hi) if tot < cap else (lo, mid)
            row += f"{lo/1e6:>19,.0f} M{'':>4}"
        print(row)
    print("  (pessimistic path A; the optimistic path is ~1.15x larger at every row)")

    print("\n" + "=" * 78)
    print("READ THIS HONESTLY:")
    print("  * a 16 GB machine cannot give the process 16 GB. The OS, the embedder and the query")
    print("    encoder are also resident, so anything above ~13 GB is not viable in practice.")
    print("  * the plan SETTLED 'disk in traversal: zero', which forces FULL residency and is what")
    print("    caps this. The competing design streams compressed pages from SSD precisely so that")
    print("    it does not have to hold the graph. That is a DESIGN choice we ruled out, not a")
    print("    physical limit — and it is the honest lever left for 3 B.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
