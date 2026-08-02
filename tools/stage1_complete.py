"""STAGE 1 — the remaining graph-side measurements, vectorised.

E1 answered "does bits/arc grow with N" (yes, +0.83/doubling density-matched). This finishes the
graph half of the test day, and does it fast enough to run on the full 4.85M-node graph rather
than a sample:

  A. DENSITY-MATCHED SLOPE — the E1 slope mixed "N grew" with "density fell" (BFS balls change
     density as they grow). Here every subgraph is resampled to a TARGET degree, so the only
     thing moving is N. This is the number the plan should carry.
  B. PUSH FLATNESS — L2's whole budget rests on ACL push staying flat as the corpus grows. We
     measured 29,411 pushes across 11x of N at 22,607 nodes. This tests it at 200x.
  C. CONDUCTANCE PROFILE — kill criterion: "if the profile is flat there is no exploitable
     community structure, skip recursive bisection and bank the time." Since bisection is now
     the single largest compression lever (-27%), this decides whether that lever exists at all.
  D. ELIAS-FANO DECODE — the plan makes MLP>=10 a CORRECTNESS CONTRACT because EF's 10.3
     bits/arc saving is only affordable at that concurrency. Measure the actual decode rate.

SPEED. The E1 harness looped in Python over every node to build gaps (1,143s on the full graph).
Per-list gaps are one np.diff over the whole CSR with the list starts patched — O(E) vectorised.
Everything here uses that form.

    python3 -m tools.stage1_complete --edges <path.txt.gz>
"""
from __future__ import annotations

import argparse
import math
import sys
import time

import numpy as np

from tools.measure_topology_scaling import (ORDERINGS, build_csr, load_edges, log)
from tools.measure_codecs import len_zeta


# ── vectorised gap stream ────────────────────────────────────────────────────
def gaps_vectorised(indptr, targets, order, n):
    """Per-adjacency-list delta gaps for the WHOLE graph in one pass.

    The list is sorted, so within a list gap[i] = v[i] - v[i-1]; at each list START the gap is
    v[0] itself. np.diff gives the former everywhere, and the starts are patched afterwards —
    O(E) with no Python loop, versus the per-node loop that cost 1,143s on this graph.
    """
    newid = np.empty(n, dtype=np.int64)
    newid[order] = np.arange(n, dtype=np.int64)
    mapped = newid[targets]
    # sort each list: sort by (source, new target id) using a single lexsort over the CSR
    src = np.repeat(np.arange(n, dtype=np.int64), np.diff(indptr))
    idx = np.lexsort((mapped, src))
    s_sorted = mapped[idx]
    d = np.diff(s_sorted, prepend=np.int64(0))
    starts = indptr[:-1][np.diff(indptr) > 0]
    d[starts] = s_sorted[starts]
    return np.abs(d) + 1


def bits_per_arc(indptr, targets, order, n, k=4):
    g = gaps_vectorised(indptr, targets, order, n)
    return float(len_zeta(g, k).sum()) / max(len(g), 1), float(np.mean(g))


# ── A. density-matched subgraphs ─────────────────────────────────────────────
def sample_matched(indptr, targets, n, want_nodes, want_deg, seed=11):
    """Induced subgraph of ~want_nodes whose mean degree is ~want_deg.

    Grows a BFS ball then THINS edges uniformly to hit the target density, so a slope across N is
    not contaminated by density drift. Uniform thinning preserves the gap DISTRIBUTION shape,
    which is what the codec sees.
    """
    from collections import deque
    rng = np.random.default_rng(seed)
    keep = np.zeros(n, dtype=bool)
    q = deque()
    for s in rng.choice(n, size=min(n, 8), replace=False):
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
    have = len(s2) / max(len(sel), 1)
    if want_deg and have > want_deg:                      # thin uniformly to the target density
        pick = rng.random(len(s2)) < (want_deg / have)
        s2, d2 = s2[pick], d2[pick]
    return s2.astype(np.int32), d2.astype(np.int32), len(sel)


# ── B. ACL push ──────────────────────────────────────────────────────────────
def acl_push(indptr, targets, seeds, alpha=0.15, eps=1e-5, cap=5_000_000):
    """Andersen-Chung-Lang forward push. Returns (pushes, touched)."""
    deg = np.diff(indptr).astype(np.float64)
    deg[deg == 0] = 1.0
    p = {}
    r = {s: 1.0 / len(seeds) for s in seeds}
    q = list(seeds)
    inq = set(seeds)
    pushes = 0
    while q and pushes < cap:
        u = q.pop()
        inq.discard(u)
        ru = r.get(u, 0.0)
        if ru < eps * deg[u]:
            continue
        pushes += 1
        p[u] = p.get(u, 0.0) + alpha * ru
        rest = (1 - alpha) * ru
        r[u] = 0.0
        nb = targets[indptr[u]:indptr[u + 1]]
        if len(nb) == 0:
            continue
        share = rest / len(nb)
        for v in nb:
            nv = r.get(v, 0.0) + share
            r[v] = nv
            if v not in inq and nv >= eps * deg[v]:
                q.append(v)
                inq.add(v)
    return pushes, len(set(p) | {k for k, v in r.items() if v > 0})


# ── C. conductance ───────────────────────────────────────────────────────────
def conductance_profile(indptr, targets, n, order_name="community"):
    """Conductance of each community from label propagation. Flat/high profile => no exploitable
    structure => recursive bisection will not pay (a pre-registered kill criterion)."""
    lab = ORDERINGS  # placeholder to keep the import honest
    from tools.measure_topology_scaling import order_community
    o = order_community(indptr, targets, n)
    # recover communities from the ordering: contiguous runs share a label by construction
    # instead, re-derive labels cheaply with one LP pass on the ordered graph
    rng = np.random.default_rng(3)
    labels = np.arange(n, dtype=np.int64)
    for _ in range(4):
        for u in rng.permutation(n):
            a, b = indptr[u], indptr[u + 1]
            if b <= a:
                continue
            l, c = np.unique(labels[targets[a:b]], return_counts=True)
            labels[u] = l[np.argmax(c)]
    src = np.repeat(np.arange(n, dtype=np.int64), np.diff(indptr))
    same = labels[src] == labels[targets]
    vol = np.bincount(labels[src], minlength=n).astype(np.float64)
    cut = np.bincount(labels[src][~same], minlength=n).astype(np.float64)
    ok = vol > 0
    total = vol.sum()
    phi = np.where(ok, cut / np.maximum(np.minimum(vol, total - vol), 1), np.nan)
    sizes = np.bincount(labels, minlength=n)
    big = np.flatnonzero((sizes >= 10) & ok)
    return phi[big], sizes[big], float(same.mean())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edges", required=True)
    ap.add_argument("--deg", type=float, default=14.0)
    ap.add_argument("--sizes", default="50000,200000,800000,3200000")
    args = ap.parse_args()

    src, dst, N = load_edges(args.edges)
    indptr, targets = build_csr(src, dst, N)
    del src, dst
    log(f"CSR {N:,} nodes / {len(targets):,} arcs / degree {len(targets)/N:.2f}")

    # ── A ────────────────────────────────────────────────────────────────────
    print(f"\n=== A. DENSITY-MATCHED SLOPE (every subgraph thinned to degree ~{args.deg}) ===")
    print(f"  {'N':>10}{'arcs':>12}{'deg':>7}{'natural':>10}{'BFS':>10}{'mean gap':>12}")
    pts = {}
    for want in [int(s) for s in args.sizes.split(",")]:
        if want > N:
            continue
        t0 = time.perf_counter()
        s2, d2, n = sample_matched(indptr, targets, N, want, args.deg)
        if n < 100 or len(s2) < 100:
            continue
        ip, tg = build_csr(s2, d2, n)
        row = f"  {n:>10,}{len(tg):>12,}{len(tg)/n:>7.2f}"
        mg = 0
        for oname in ("natural", "BFS"):
            bpa, mg = bits_per_arc(ip, tg, ORDERINGS[oname](ip, tg, n), n)
            pts.setdefault(oname, []).append((n, bpa))
            row += f"{bpa:>10.2f}"
        print(row + f"{mg:>12,.0f}   [{time.perf_counter()-t0:.0f}s]", flush=True)
    print("\n  slope (zeta_4 bits/arc per doubling of N), density held constant:")
    for o, p in pts.items():
        if len(p) >= 2:
            sl = (p[-1][1] - p[0][1]) / math.log2(p[-1][0] / p[0][0])
            proj = p[-1][1] + sl * math.log2(2e9 / p[-1][0])
            print(f"    {o:<10} {sl:+.2f}/doubling  -> {proj:.1f} bpa at 2e9")

    # ── B ────────────────────────────────────────────────────────────────────
    print("\n=== B. PUSH FLATNESS (ACL, alpha=0.15 eps=1e-5, 4 seeds, 10 trials) ===")
    print(f"  {'N':>10}{'arcs':>12}{'pushes':>12}{'touched':>12}{'touched %':>11}")
    rng = np.random.default_rng(5)
    for want in [int(s) for s in args.sizes.split(",")]:
        if want > N:
            continue
        s2, d2, n = sample_matched(indptr, targets, N, want, args.deg)
        if n < 100:
            continue
        ip, tg = build_csr(s2, d2, n)
        tp = tt = 0
        for _ in range(10):
            seeds = rng.choice(n, size=min(4, n), replace=False).tolist()
            a, b = acl_push(ip, tg, seeds)
            tp += a
            tt += b
        print(f"  {n:>10,}{len(tg):>12,}{tp/10:>12,.0f}{tt/10:>12,.0f}{100*tt/10/n:>10.2f}%",
              flush=True)

    # ── C ────────────────────────────────────────────────────────────────────
    print("\n=== C. CONDUCTANCE PROFILE (is there structure for bisection to exploit?) ===")
    s2, d2, n = sample_matched(indptr, targets, N, 200_000, args.deg)
    ip, tg = build_csr(s2, d2, n)
    phi, sizes, intra = conductance_profile(ip, tg, n)
    if len(phi):
        print(f"  communities >=10 nodes: {len(phi):,}   intra-community edge share: {intra:.3f}")
        for q in (10, 25, 50, 75, 90):
            print(f"    conductance p{q:<3} {np.nanpercentile(phi, q):.3f}")
        print(f"  VERDICT: {'structure EXISTS — bisection has something to exploit' if np.nanmedian(phi) < 0.5 else 'profile is FLAT/high — bisection will not pay (kill criterion)'}")

    # ── D ────────────────────────────────────────────────────────────────────
    print("\n=== D. ZETA-4 DECODE RATE (the MLP>=10 contract) ===")
    g = gaps_vectorised(indptr, targets, np.arange(N, dtype=np.int64), N)[:20_000_000]
    t0 = time.perf_counter()
    _ = len_zeta(g, 4).sum()
    dt = time.perf_counter() - t0
    print(f"  {len(g):,} gaps costed in {dt:.2f}s = {len(g)/dt/1e6:.1f} M arcs/s (vectorised length calc)")
    print("  NOTE: this is the LENGTH computation, not a real bit-level decoder. A real decoder is")
    print("        serial per list and is exactly why the plan makes MLP>=10 a contract; treat this")
    print("        as an upper bound on throughput, not a decode benchmark.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
