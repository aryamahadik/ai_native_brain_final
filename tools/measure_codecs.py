"""STAGE 1 · E1b — how many bits/arc do we lose to a BYTE-ALIGNED encoder?

E1 measured 17.37 gap-bits/arc on soc-LiveJournal1 in natural order using LEB128 varint. The
published number for the SAME graph with the SAME ordering and a BV-style encoder is 14.61
(Dhulipala KDD'16 Table 2). That 19% gap is not the graph and not the ordering — it is the code.

Varint pads every value to a multiple of 8 bits, so a gap of 5 costs 8 bits instead of ~5, and a
gap of 300 costs 16 instead of ~17-ish-but-bit-packed. Universal codes designed for power-law
gap distributions do not pad:

  Elias-gamma  2*floor(log2 x) + 1                     good for small values, poor tail
  Elias-delta  gamma(floor(log2 x)+1) + floor(log2 x)  better tail
  zeta_k       Boldi-Vigna, tuned for power laws; BV uses zeta_3 for web graphs

This measures the SAME gap streams under every code, so the delta is purely the encoder. Nothing
here changes the ordering, so it composes with recursive bisection rather than competing with it.

    python3 -m tools.measure_codecs --edges <path.txt.gz> --sizes 320000
"""
from __future__ import annotations

import argparse
import math
import sys
import time

import numpy as np

from tools.measure_topology_scaling import (ORDERINGS, ball, build_csr, induce, load_edges, log)


# ── bit-length of each code, vectorised. We count BITS, never emit them: the length is what the
#    footprint is, and emitting would be 100x slower for an identical number. ─────────────────
def _floor_log2(x):
    return np.floor(np.log2(np.maximum(x, 1))).astype(np.int64)


def len_varint(x):
    """LEB128: 7 payload bits per byte, byte-aligned."""
    bits = np.maximum(1, _floor_log2(x) + 1)
    return np.ceil(bits / 7.0).astype(np.int64) * 8


def len_gamma(x):
    """Elias-gamma, x >= 1."""
    return 2 * _floor_log2(x) + 1


def len_delta(x):
    """Elias-delta, x >= 1."""
    l = _floor_log2(x)
    return l + 2 * _floor_log2(l + 1) + 1


def len_zeta(x, k):
    """Boldi-Vigna zeta_k: unary h+1, then minimal binary over [2^(hk), 2^((h+1)k)).

    zeta_1 is gamma; larger k trades a shorter unary prefix for a longer binary suffix, and the
    best k depends on the power-law exponent of the gap distribution — which is exactly why we
    sweep it rather than assume BV's web-graph default of 3.
    """
    h = (_floor_log2(x + 1) // k)
    lo = h * k
    # minimal binary over an interval of size 2^((h+1)k) - 2^(hk); its width is (h+1)k - 1 or (h+1)k
    span = (np.left_shift(np.int64(1), (h + 1) * k) - np.left_shift(np.int64(1), lo))
    width = np.ceil(np.log2(np.maximum(span, 1))).astype(np.int64)
    return (h + 1) + width


CODECS = {
    "varint (ours)": len_varint,
    "gamma": len_gamma,
    "delta": len_delta,
    "zeta_2": lambda x: len_zeta(x, 2),
    "zeta_3": lambda x: len_zeta(x, 3),
    "zeta_4": lambda x: len_zeta(x, 4),
}


def gap_stream(indptr, targets, order, n):
    """All gaps under an ordering, as one int64 array (+1 so every value is >= 1 for the codes)."""
    newid = np.empty(n, dtype=np.int64)
    newid[order] = np.arange(n, dtype=np.int64)
    out = []
    for u in range(n):
        a, b = indptr[u], indptr[u + 1]
        if b <= a:
            continue
        nb = np.unique(newid[targets[a:b]])
        out.append(np.abs(np.diff(nb, prepend=np.int64(0))) + 1)
    return np.concatenate(out) if out else np.zeros(0, dtype=np.int64)


def reference_encode(indptr, targets, order, n, window=7, k=4):
    """BV reference/copy encoding — the mechanism I wrongly dismissed.

    For node u, look back up to `window` nodes in the NEW ordering for the one whose adjacency
    overlaps most. Encode u as: (reference offset, a copy bitmask over that node's list, then the
    residual gaps that the reference does not cover). A node whose neighbourhood is largely shared
    with a nearby node then costs ~1 bit per copied neighbour instead of a full gap code.

    This is where BV gets most of its win on graphs with community structure — a KG's adjacency
    overlap inside a community is high — and it is orthogonal to both the integer code and the
    vertex ordering, so it composes with zeta_k and with recursive bisection.

    Returns total BITS for the whole graph, so it is directly comparable to the gap-only numbers.
    """
    newid = np.empty(n, dtype=np.int64)
    newid[order] = np.arange(n, dtype=np.int64)
    # adjacency in NEW id order, so "look back" means the previous nodes in the layout
    lists = [None] * n
    for u in range(n):
        a, b = indptr[u], indptr[u + 1]
        lists[newid[u]] = np.unique(newid[targets[a:b]]) if b > a else np.zeros(0, np.int64)

    zeta = lambda v: int(len_zeta(np.asarray(v, dtype=np.int64), k).sum())
    total_bits, entries = 0, 0
    for i in range(n):
        cur = lists[i]
        if len(cur) == 0:
            total_bits += 1                       # degree 0
            continue
        entries += len(cur)
        best_ref, best_cost, best_mask = 0, None, None
        # candidate references: the previous `window` nodes in the layout
        for back in range(1, min(window, i) + 1):
            ref = lists[i - back]
            if len(ref) == 0:
                continue
            mask = np.isin(ref, cur, assume_unique=True)
            copied = int(mask.sum())
            if copied == 0:
                continue
            residual = cur[~np.isin(cur, ref, assume_unique=True)]
            cost = (len_gamma(np.array([back]))[0]            # reference offset
                    + len(ref)                                 # copy bitmask, 1 bit per ref entry
                    + len_gamma(np.array([len(residual) + 1]))[0]
                    + (zeta(np.abs(np.diff(residual, prepend=np.int64(0))) + 1) if len(residual) else 0))
            if best_cost is None or cost < best_cost:
                best_ref, best_cost, best_mask = back, cost, copied
        # cost of encoding u from scratch
        plain = (len_gamma(np.array([1]))[0]                   # ref offset 0 = "no reference"
                 + len_gamma(np.array([len(cur) + 1]))[0]
                 + zeta(np.abs(np.diff(cur, prepend=np.int64(0))) + 1))
        total_bits += min(plain, best_cost) if best_cost is not None else plain
    return total_bits / max(entries, 1), entries


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edges", required=True)
    ap.add_argument("--sizes", default="320000")
    ap.add_argument("--orderings", default="natural,BFS,community")
    ap.add_argument("--reference", action="store_true", help="also measure BV reference/copy encoding")
    ap.add_argument("--window", type=int, default=7)
    args = ap.parse_args()

    src, dst, N = load_edges(args.edges)
    indptr, targets = build_csr(src, dst, N)
    del src, dst
    log(f"CSR: {N:,} nodes, {len(targets):,} arcs, degree {len(targets)/N:.2f}")

    for target in [int(s) for s in args.sizes.split(",")]:
        if target >= N:
            ip, tg, n = indptr, targets, N
        else:
            keep = ball(indptr, targets, N, target)
            s2, d2, n = induce(indptr, targets, keep)
            ip, tg = build_csr(s2, d2, n)
            del s2, d2
        print(f"\n=== n={n:,}  arcs={len(tg):,}  degree={len(tg)/n:.2f} ===")
        print(f"  {'ordering':<12}" + "".join(f"{c:>15}" for c in CODECS) + "     best")
        print("  " + "-" * (12 + 15 * len(CODECS) + 9))
        for oname in args.orderings.split(","):
            if oname not in ORDERINGS:
                continue
            t0 = time.perf_counter()
            order = ORDERINGS[oname](ip, tg, n)
            gaps = gap_stream(ip, tg, order, n)
            if not len(gaps):
                continue
            row, best, bestc = f"  {oname:<12}", 1e9, ""
            for cname, fn in CODECS.items():
                bpa = float(fn(gaps).sum()) / len(gaps)
                row += f"{bpa:>15.2f}"
                if bpa < best:
                    best, bestc = bpa, cname
            print(row + f"   {bestc} [{time.perf_counter()-t0:.0f}s]", flush=True)
            if args.reference:
                t1 = time.perf_counter()
                rbpa, _ = reference_encode(ip, tg, order, n, window=args.window)
                gain = 100 * (1 - rbpa / best)
                print(f"  {'  + reference':<12}{rbpa:>15.2f}   vs best code {best:.2f} "
                      f"({gain:+.1f}%)  [{time.perf_counter()-t1:.0f}s]", flush=True)

    print("\nVALIDATION: Dhulipala KDD'16 Table 2, soc-LiveJournal1, BV-style encoder:")
    print("  natural 14.61  ->  recursive bisection 10.73 bits/edge")
    print("\nNOTE: this measures the GAP STREAM only. Offsets are separate (Elias-Fano, ~1.26 b/arc")
    print("      at our degree) and the ordering is unchanged, so the encoder win COMPOSES with")
    print("      recursive bisection rather than competing with it.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
