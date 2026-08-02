"""Elias-Fano for the OFFSET column — the lever this plan under-rated by ~20x.

WHY IT MATTERS FAR MORE THAN THE PLAN SAID. §4 filed partitioned Elias-Fano as "-22% on the offset
term ... offsets are ~7% of the footprint, so this is worth about 1.5% overall". Measured on the
real L0 artifact built in `build_l0`:

    stream   147,353 B   10.26 bits/arc
    offsets   86,164 B    6.00 bits/arc   <- 37% OF THE ARTIFACT, not 7%
    total    233,517 B   16.26 bits/arc

The 7% figure is right for a WEB graph at degree 30+, where one 32-bit offset per node amortises
over 30 arcs. Our KG is degree **5.34**, so the same offset amortises over five, and the plan's own
post-demotion budget is **2.76 arcs/node** — at which point a 32-bit offset column costs **11.6
bits/arc, MORE than the gap stream it indexes**. Low degree is the regime a knowledge graph lives
in, and it inverts which term dominates.

THE STRUCTURE. For a monotone sequence v[0..n] with universe U, split each value at bit l:

    low[i]  = v[i] & (2^l - 1)                 stored flat, (n+1)*l bits
    high    = a bitvector with a 1 at (v[i] >> l) + i    (n+1) + (U >> l) bits

The high part is a unary-coded gap sequence — because the values are monotone, the +i makes the
positions strictly increasing, so the bitvector holds exactly one 1 per element. Reading v[i] is
`select_1(i)`, which is why this is a random-access structure and not merely a compressed blob:
an adjacency list must be reachable without decoding its predecessors.

Choosing l = floor(log2(U/(n+1))) balances the two halves and gives the classic n(2 + log2(U/n))
bits, within 2 bits/element of the information-theoretic minimum for a monotone sequence.

    python3 -m tools.elias_fano --selftest
"""
from __future__ import annotations

import argparse
import sys

import numpy as np


class EliasFano:
    """Monotone non-decreasing sequence, random-access by index."""

    def __init__(self, values):
        v = np.asarray(values, dtype=np.int64)
        if len(v) and (np.diff(v) < 0).any():
            raise ValueError("Elias-Fano requires a monotone non-decreasing sequence")
        self.n = len(v)
        self.U = int(v[-1]) if self.n else 0
        # l balances the flat low half against the unary high half
        self.l = max(0, int(np.floor(np.log2(max(self.U, 1) / max(self.n, 1))))) if self.n else 0
        mask = (1 << self.l) - 1
        self.low = (v & mask).astype(np.int64) if self.l else np.zeros(self.n, dtype=np.int64)
        hi = (v >> self.l) + np.arange(self.n, dtype=np.int64)
        self.hi_len = int(hi[-1]) + 1 if self.n else 0
        self.high = np.zeros((self.hi_len + 63) // 64, dtype=np.uint64)
        if self.n:
            np.bitwise_or.at(self.high, hi // 64,
                             (np.uint64(1) << (hi % 64).astype(np.uint64)))
        # SELECT SUPPORT. A real implementation uses a rank/select index over the bitvector; the
        # sampled-position array here is the same idea at a coarser granularity and is enough to
        # prove correctness and to price the structure honestly — the samples ARE counted in
        # size_bits, so this is not a size that quietly omits its own index.
        self._sample_every = 64
        self._samples = hi[::self._sample_every].copy() if self.n else np.zeros(0, dtype=np.int64)

    # ── size, counted honestly ───────────────────────────────────────────────
    def size_bits(self):
        return (self.n * self.l                       # low, flat
                + self.hi_len                          # high bitvector
                + len(self._samples) * 32)             # the select index, NOT omitted

    def size_bytes(self):
        return (self.size_bits() + 7) // 8

    # ── access ───────────────────────────────────────────────────────────────
    def __len__(self):
        return self.n

    def __getitem__(self, i):
        """v[i] = ((select_1(i) - i) << l) | low[i]."""
        if not 0 <= i < self.n:
            raise IndexError(i)
        s = i // self._sample_every
        pos = int(self._samples[s])                    # position of the (s*every)-th one
        seen = s * self._sample_every
        while seen < i:                                # walk forward to the i-th one
            pos += 1
            while not (int(self.high[pos // 64]) >> (pos % 64)) & 1:
                pos += 1
            seen += 1
        return ((pos - i) << self.l) | int(self.low[i])

    def to_array(self):
        """Whole sequence at once — the bulk path, O(n) rather than n select walks."""
        if not self.n:
            return np.zeros(0, dtype=np.int64)
        bits = np.unpackbits(self.high.view(np.uint8).reshape(-1, 8)[:, ::-1].reshape(-1),
                             bitorder="big").reshape(-1, 64)[:, ::-1].reshape(-1)
        ones = np.flatnonzero(bits[:self.hi_len])[:self.n]
        return ((ones - np.arange(self.n, dtype=np.int64)) << self.l) | self.low


def selftest():
    print("Elias-Fano selftest")
    rng = np.random.default_rng(29)
    ok, n_checks = True, 0

    def chk(c, m):
        nonlocal ok, n_checks
        n_checks += 1
        ok &= bool(c)
        print(f"  [{'PASS' if c else 'FAIL'}] {m}")

    cases = {
        "empty": np.zeros(0, dtype=np.int64),
        "single": np.array([0]),
        "all equal (zero-degree runs)": np.zeros(500, dtype=np.int64),
        "dense small": np.arange(1000),
        "sparse wide": np.sort(rng.choice(10_000_000, 5000, replace=False)),
        "realistic offsets": np.cumsum(np.r_[0, rng.integers(0, 90, 21_540)]),
        "heavy skew": np.cumsum(np.r_[0, (rng.pareto(1.1, 5000) * 20).astype(np.int64)]),
    }
    for name, v in cases.items():
        ef = EliasFano(v)
        bulk = ef.to_array()
        bulk_ok = len(bulk) == len(v) and np.array_equal(bulk, v)
        # random-access must agree with the bulk path, or the structure is only a compressed blob
        idx = rng.choice(len(v), min(200, len(v)), replace=False) if len(v) else []
        rnd_ok = all(ef[int(i)] == int(v[i]) for i in idx)
        plain = len(v) * 32
        ratio = plain / max(ef.size_bits(), 1)
        chk(bulk_ok and rnd_ok,
            f"{name:<30} n={len(v):>6}  {ef.size_bits():>9} bits vs {plain:>9} flat  {ratio:>5.2f}x")

    # monotonicity is a precondition, not a hint
    try:
        EliasFano([0, 5, 3])
        chk(False, "non-monotone input rejected")
    except ValueError:
        chk(True, "non-monotone input rejected")

    print(f"\n{n_checks} checks — {'PASS' if ok else 'FAIL'}")
    return 0 if ok else 1


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    sys.exit(selftest() if a.selftest else selftest())
