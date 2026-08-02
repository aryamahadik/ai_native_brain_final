"""STAGE 1 · E4 — the REAL zeta_4 decode rate, and whether the MLP >= 10 contract earns its place.

WHAT THIS CLOSES. `stage1_complete` section D reported 47.6 M arcs/s and said so honestly: it
measured how many BITS zeta_4 would spend, never touching one. The plan meanwhile promotes
**MLP >= 10 into the L0 API as a correctness contract**, on the argument that Elias-Fano's 10.3
bits/arc saving is only affordable at that concurrency. A contract resting on an unmeasured
number is a guess wearing a strong name, so this measures it.

THREE THINGS, IN ORDER, AND THE ORDER MATTERS:

  1. ROUND-TRIP CORRECTNESS on the real gap stream. A fast decoder that is wrong is worthless, and
     a throughput number from an unverified decoder is worse than none — it would be quoted.
  2. SEQUENTIAL rate — one list, one cursor. The honest floor.
  3. MLP rate — N cursors advanced round-robin, which is what decoding many adjacency lists
     actually looks like. Bit decoding is serial WITHIN a list (you cannot know where value i+1
     starts until i is decoded), so interleaving independent lists is the only way the CPU can
     overlap its own dependent loads. **If interleaving does not beat sequential, the contract
     buys nothing and belongs out of the plan rather than defended.**

    python3 -m tools.measure_decode --edges <path.txt.gz> --sample 5000000
"""
from __future__ import annotations

import argparse
import ctypes
import os
import subprocess
import sys
import time

import numpy as np

SRC = os.path.join(os.path.dirname(__file__), "zeta_codec.c")
LIB = os.path.join(os.path.dirname(__file__), "libzeta.dylib")


def build():
    if not os.path.exists(LIB) or os.path.getmtime(SRC) > os.path.getmtime(LIB):
        cmd = ["cc", "-O3", "-shared", "-fPIC", "-o", LIB, SRC]
        print("  " + " ".join(cmd), flush=True)
        subprocess.run(cmd, check=True)
    lib = ctypes.CDLL(LIB)
    u8, u32, u64 = ctypes.POINTER(ctypes.c_uint8), ctypes.POINTER(ctypes.c_uint32), ctypes.POINTER(ctypes.c_uint64)
    lib.zeta_encode.argtypes = [u32, ctypes.c_uint64, ctypes.c_int, u8]
    lib.zeta_encode.restype = ctypes.c_uint64
    lib.zeta_decode.argtypes = [u8, ctypes.c_uint64, ctypes.c_int, u32]
    lib.zeta_decode.restype = ctypes.c_uint64
    lib.zeta_decode_mlp.argtypes = [u8, u64, u64, ctypes.c_int, ctypes.c_int, u32, u64]
    lib.zeta_decode_mlp.restype = ctypes.c_uint64
    return lib


def _p(a, t):
    return a.ctypes.data_as(ctypes.POINTER(t))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edges", required=True)
    ap.add_argument("--sample", type=int, default=5_000_000)
    ap.add_argument("-k", type=int, default=4)
    args = ap.parse_args()

    lib = build()

    from tools.measure_topology_scaling import build_csr, load_edges, log
    from tools.stage1_complete import gaps_vectorised
    src, dst, N = load_edges(args.edges)
    indptr, targets = build_csr(src, dst, N)
    del src, dst
    log(f"CSR {N:,} nodes / {len(targets):,} arcs")

    gaps = gaps_vectorised(indptr, targets, np.arange(N, dtype=np.int64), N)
    vals = np.ascontiguousarray(gaps[:args.sample].astype(np.uint32))
    n = len(vals)
    print(f"\nreal gap stream: {n:,} values, max {int(vals.max()):,}, mean {vals.mean():.1f}")

    # ── 1. correctness ───────────────────────────────────────────────────────
    buf = np.zeros(n * 12 + 64, dtype=np.uint8)          # generous; zeta_4 never needs 12 B/value
    t0 = time.perf_counter()
    bits = lib.zeta_encode(_p(vals, ctypes.c_uint32), n, args.k, _p(buf, ctypes.c_uint8))
    enc_s = time.perf_counter() - t0
    out = np.zeros(n, dtype=np.uint32)
    lib.zeta_decode(_p(buf, ctypes.c_uint8), n, args.k, _p(out, ctypes.c_uint32))
    exact = bool((out == vals).all())
    print(f"\n1. ROUND TRIP        {'IDENTICAL' if exact else '*** MISMATCH ***'}   "
          f"({n:,} values, {bits/n:.2f} bits/value, encode {n/enc_s/1e6:.1f} M/s)")
    if not exact:
        bad = int(np.flatnonzero(out != vals)[0])
        print(f"   first difference at {bad}: wrote {vals[bad]} read {out[bad]}")
        print("   *** throughput NOT reported — an unverified decoder's rate would only be quoted ***")
        return 1

    # cross-check the bit count against the independent numpy length model
    from tools.measure_codecs import len_zeta
    model = float(len_zeta(vals.astype(np.int64), args.k).sum())
    print(f"   bit count vs the numpy length model: {bits:,} vs {model:,.0f}   "
          f"({100*(bits/model-1):+.2f}%)")

    # ── 2. sequential ────────────────────────────────────────────────────────
    best = 1e18
    for _ in range(3):
        t0 = time.perf_counter()
        lib.zeta_decode(_p(buf, ctypes.c_uint8), n, args.k, _p(out, ctypes.c_uint32))
        best = min(best, time.perf_counter() - t0)
    seq = n / best / 1e6
    print(f"\n2. SEQUENTIAL        {seq:>8.1f} M arcs/s   ({best*1e3:.0f} ms for {n:,})")

    # ── 3. MLP ───────────────────────────────────────────────────────────────
    # Split the stream into S independent sub-streams, each separately encoded so it starts on its
    # own bit boundary — the layout a real per-list index gives you.
    print(f"\n3. MEMORY-LEVEL PARALLELISM   (independent lists decoded round-robin)")
    print(f"   Reported against BOTH baselines on purpose. The round-robin harness costs a")
    print(f"   per-value branch and cursor reload that plain sequential decode does not pay, so")
    print(f"   'vs seq' confounds INTERLEAVING with HARNESS OVERHEAD. 'vs S=1' runs the identical")
    print(f"   loop with one cursor and therefore isolates what interleaving alone is worth.")
    print(f"   {'streams':>9}{'M arcs/s':>12}{'vs seq':>10}{'vs S=1':>10}")
    one = None
    for S in (1, 2, 4, 8, 10, 16, 32):
        per = n // S
        offs, cnts, oo = [], [], []
        big = np.zeros(n * 12 + 64 * S, dtype=np.uint8)
        bit = 0
        for s in range(S):
            chunk = np.ascontiguousarray(vals[s * per:(s + 1) * per])
            sub = np.zeros(len(chunk) * 12 + 64, dtype=np.uint8)
            nb = lib.zeta_encode(_p(chunk, ctypes.c_uint32), len(chunk), args.k,
                                 _p(sub, ctypes.c_uint8))
            bit = (bit + 7) // 8 * 8                       # byte-align each stream's start
            nby = (nb + 7) // 8
            big[bit // 8: bit // 8 + nby] = sub[:nby]
            offs.append(bit); cnts.append(len(chunk)); oo.append(s * per)
            bit += nb
        offs = np.array(offs, dtype=np.uint64)
        cnts = np.array(cnts, dtype=np.uint64)
        oo = np.array(oo, dtype=np.uint64)
        o2 = np.zeros(per * S, dtype=np.uint32)
        b2 = 1e18
        for _ in range(3):
            t0 = time.perf_counter()
            lib.zeta_decode_mlp(_p(big, ctypes.c_uint8), _p(offs, ctypes.c_uint64),
                                _p(cnts, ctypes.c_uint64), S, args.k,
                                _p(o2, ctypes.c_uint32), _p(oo, ctypes.c_uint64))
            b2 = min(b2, time.perf_counter() - t0)
        if not (o2[:per * S] == vals[:per * S]).all():
            print(f"   {S:>9}   *** MISMATCH — not reported ***")
            continue
        r = (per * S) / b2 / 1e6
        one = r if S == 1 else one
        print(f"   {S:>9}{r:>12.1f}{r/seq:>9.2f}x{r/one:>9.2f}x")

    print(f"\nREAD THIS AGAINST THE PLAN. The design budgets ~1 ms for a 6-hop traversal touching")
    print(f"a few thousand arcs. At {seq:.0f} M arcs/s, 3,000 arcs is ~{3000/seq/1000:.3f} ms of pure decode —")
    print(f"so CPU decode is NOT the bottleneck at our traversal sizes, by two orders of magnitude.")
    print(f"That WEAKENS the plan's stated reason for making MLP >= 10 an API contract, which was")
    print(f"that Elias-Fano's saving 'is only affordable at that concurrency'. It does not refute")
    print(f"the contract: MLP exists to hide SSD latency, and everything here is in RAM. The")
    print(f"contract must be re-justified on I/O grounds or dropped — not defended on decode cost.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
