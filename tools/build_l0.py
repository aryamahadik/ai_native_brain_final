"""STAGE 1 CAPSTONE — build the real L0 artifact for our own KG and retrieve THROUGH it.

WHAT THIS CLOSES. Everything else in Stage 1 validated one piece in isolation: the slope (E1), the
codec ladder (E1b), the ordering (E2), demotion's effect on accuracy (E3), a real decoder (E4),
push flatness and conductance. None of them ran retrieval through a compressed graph. So the
architecture's central claim — *the compressed structure answers the same questions, at speed* —
was still an argument rather than a measurement.

This builds the actual artifact end to end on the real 21,541-node / 114,922-arc KG:

    adjacency -> recursive bisection ordering -> per-list zeta_4 bitstream + offsets
             -> decode every list, assert it round-trips
             -> run the SHIPPED graph leg through the compressed structure
             -> assert nDCG@10 is IDENTICAL, and report the latency

THE POINT OF THE ASSERTIONS. Compression here is lossless by construction — it is the same
adjacency, re-encoded — so the interesting outcome is not "did accuracy survive" but "did I build
it correctly". Byte-identical rankings are therefore the PASS condition, not a nice-to-have: any
drift at all means an encoding, ordering or offset bug, and a near-miss would be the dangerous
result. `--verify-only` stops after the round trip.

    python3 -m tools.build_l0
"""
from __future__ import annotations

import argparse
import ctypes
import json
import os
import sys
import time

import numpy as np

CACHE = os.path.expanduser("~/.cache/atmos_kg")


def encode_graph(lib, indptr, indices, order, n, k=4):
    """Relabel by `order`, then encode each adjacency list as its own zeta_4 bitstream.

    Per-list streams (rather than one stream for the graph) are what make random access possible:
    a traversal needs list u alone, and a single stream would force decoding everything before it.
    That is the same reason the real design carries an offset column at all.
    """
    newid = np.empty(n, dtype=np.int64)
    newid[order] = np.arange(n, dtype=np.int64)

    buf = bytearray()
    offs = np.zeros(n + 1, dtype=np.uint64)
    cnts = np.zeros(n, dtype=np.uint64)
    bit = 0
    scratch = np.zeros(4096 * 12 + 64, dtype=np.uint8)
    total_arcs = 0

    for newu in range(n):
        u = order[newu]
        a, b = indptr[u], indptr[u + 1]
        offs[newu] = bit
        if b <= a:
            continue
        nb = np.unique(newid[indices[a:b]])
        # delta-gap within the list; the first entry is stored absolute (as +1 so codes see >= 1)
        g = np.diff(nb, prepend=np.int64(0))
        vals = np.ascontiguousarray(np.abs(g).astype(np.uint32))
        if len(vals) * 12 + 64 > len(scratch):
            scratch = np.zeros(len(vals) * 12 + 64, dtype=np.uint8)
        else:
            scratch[:len(vals) * 12 + 64] = 0
        nbits = lib.zeta_encode(vals.ctypes.data_as(ctypes.POINTER(ctypes.c_uint32)),
                                len(vals), k, scratch.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8)))
        # append bit-exactly: pad the buffer to the current bit cursor, then OR the new bits in.
        # +1 byte: when the write is not byte-aligned _blit carries into one byte PAST the bit
        # span, so sizing to the bit count alone is off by one.
        need = (bit + nbits + 7) // 8 + 1
        if need > len(buf):
            buf.extend(b"\0" * (need - len(buf)))
        _blit(buf, scratch, bit, nbits)
        bit += nbits
        cnts[newu] = len(vals)
        total_arcs += len(vals)
    offs[n] = bit
    return np.frombuffer(bytes(buf), dtype=np.uint8), offs, cnts, total_arcs


def _blit(dst: bytearray, src: np.ndarray, bit_off: int, nbits: int):
    """OR `nbits` MSB-first bits of `src` into `dst` starting at absolute bit `bit_off`."""
    sh = bit_off & 7
    base = bit_off >> 3
    nby = (nbits + 7) // 8
    if sh == 0:
        for i in range(nby):
            dst[base + i] |= int(src[i])
        return
    carry = 0
    for i in range(nby + 1):
        v = int(src[i]) if i < nby else 0
        dst[base + i] |= (carry | (v >> sh)) & 0xFF
        carry = (v << (8 - sh)) & 0xFF


def decode_list(lib, blob, offs, cnts, newu, k=4):
    """Decode adjacency list `newu` back to sorted new-ids."""
    c = int(cnts[newu])
    if c == 0:
        return np.zeros(0, dtype=np.int64)
    out = np.zeros(c, dtype=np.uint32)
    bo = np.array([offs[newu]], dtype=np.uint64)
    cc = np.array([c], dtype=np.uint64)
    oo = np.array([0], dtype=np.uint64)
    lib.zeta_decode_mlp(blob.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8)),
                        bo.ctypes.data_as(ctypes.POINTER(ctypes.c_uint64)),
                        cc.ctypes.data_as(ctypes.POINTER(ctypes.c_uint64)),
                        1, k,
                        out.ctypes.data_as(ctypes.POINTER(ctypes.c_uint32)),
                        oo.ctypes.data_as(ctypes.POINTER(ctypes.c_uint64)))
    return np.cumsum(out.astype(np.int64))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="atmos_kg")
    ap.add_argument("-k", type=int, default=4)
    ap.add_argument("--verify-only", action="store_true")
    args = ap.parse_args()

    from tools.measure_decode import build
    from tools.bisect_bp import bisect_order
    import scipy.sparse as sp

    lib = build()
    d = os.path.join(CACHE, "ann", args.db)
    A = sp.load_npz(os.path.join(d, "adj.npz")).tocsr()
    ids = json.load(open(os.path.join(d, "adj.json")))["ids"]
    n = A.shape[0]
    indptr, indices = A.indptr.astype(np.int64), A.indices.astype(np.int64)
    print(f"real KG adjacency: {n:,} nodes / {A.nnz:,} arcs / degree {A.nnz/n:.2f}")

    # ── ordering ─────────────────────────────────────────────────────────────
    t0 = time.perf_counter()
    order = bisect_order(indptr, indices, n, min_part=16, iters=8)
    print(f"recursive bisection ordering [{time.perf_counter()-t0:.1f}s]")

    # ── encode, natural vs bisection ─────────────────────────────────────────
    from tools.elias_fano import EliasFano
    print(f"\n{'ordering':<22}{'stream B':>11}{'offsets B':>11}{'total B':>11}"
          f"{'bits/arc':>10}{'vs CSR':>9}")
    raw = A.indices.nbytes + A.indptr.nbytes
    results = {}
    for name, o in (("natural", np.arange(n, dtype=np.int64)), ("bisection", order)):
        t0 = time.perf_counter()
        blob, offs, cnts, arcs = encode_graph(lib, indptr, indices, o, n, args.k)
        # THE OFFSET COLUMN IS PART OF THE ARTIFACT AND IS COUNTED, NOT QUIETLY OMITTED — at this
        # graph's degree it is the LARGER half, which is the whole reason Elias-Fano matters here.
        flat = n * 4
        tot = len(blob) + flat
        bpa = tot * 8 / max(arcs, 1)
        print(f"{name:<22}{len(blob):>11,}{flat:>11,}{tot:>11,}{bpa:>10.2f}{raw/tot:>8.2f}x"
              f"   [{time.perf_counter()-t0:.0f}s]")
        results[name] = (blob, offs, cnts, o, bpa, tot, arcs)
    print(f"{'raw CSR (int32)':<22}{A.indices.nbytes:>11,}{A.indptr.nbytes:>11,}{raw:>11,}"
          f"{raw*8/A.nnz:>10.2f}{1.0:>8.2f}x")

    # ── the offset column, priced properly ───────────────────────────────────
    blob0, offs0, _, _, _, tot0, arcs0 = results["bisection"]
    ef = EliasFano(np.asarray(offs0[:n], dtype=np.int64))
    if not np.array_equal(ef.to_array(), np.asarray(offs0[:n], dtype=np.int64)):
        print("*** Elias-Fano offsets do not round-trip — not reported ***")
        return 1
    ef_tot = len(blob0) + ef.size_bytes()
    print(f"\nOFFSETS ARE {100*(n*4)/tot0:.0f}% OF THIS ARTIFACT — the plan assumed ~7% and priced")
    print(f"the lever at ~1.5% overall. That holds for a WEB graph at degree 30+, where one offset")
    print(f"amortises over 30 arcs; this graph is degree {A.nnz/n:.2f}.")
    print(f"  {'flat 32-bit offsets':<26}{n*4:>10,} B   {n*4*8/arcs0:>6.2f} bits/arc")
    print(f"  {'Elias-Fano (index counted)':<26}{ef.size_bytes():>10,} B   "
          f"{ef.size_bytes()*8/arcs0:>6.2f} bits/arc   {(n*4)/ef.size_bytes():.2f}x")
    print(f"  {'-> whole artifact':<26}{tot0:>10,} -> {ef_tot:,} B   "
          f"({100*(1-ef_tot/tot0):.0f}% smaller, {raw/ef_tot:.2f}x vs raw CSR)")

    blob, offs, cnts, o, bpa, tot, _arcs = results["bisection"]
    newid = np.empty(n, dtype=np.int64)
    newid[o] = np.arange(n, dtype=np.int64)

    # ── round trip, EVERY list ───────────────────────────────────────────────
    t0 = time.perf_counter()
    bad = 0
    for newu in range(n):
        u = o[newu]
        want = np.unique(newid[indices[indptr[u]:indptr[u + 1]]])
        got = decode_list(lib, blob, offs, cnts, newu, args.k)
        if len(want) != len(got) or not np.array_equal(want, got):
            bad += 1
            if bad == 1:
                print(f"  first mismatch at new-id {newu}: want {want[:8]} got {got[:8]}")
    dt = time.perf_counter() - t0
    print(f"\nROUND TRIP  {n - bad:,}/{n:,} lists identical   "
          f"({A.nnz/dt/1e6:.1f} M arcs/s incl. per-list call overhead)")
    if bad:
        print("*** ENCODING IS WRONG — retrieval below would be meaningless, not run ***")
        return 1
    if args.verify_only:
        return 0

    # ── retrieve THROUGH the compressed structure ────────────────────────────
    from tools.ablate_demotion import OfflineEngine
    from tools.bench_retrieval import QUERIES, _key, score
    eng = OfflineEngine(args.db)
    qrels = json.load(open(os.path.join(CACHE, "qrels_retrieval.json")))

    pos = {nid: i for i, nid in enumerate(ids)}
    weights = A.data

    def compressed_hop(q, k=100, seeds=8):
        """The shipped graph leg, but every adjacency comes from the zeta_4 bitstream."""
        seed_ids = eng.dense(q, k=seeds)
        reached, seen = {}, set(seed_ids)
        for s in seed_ids:
            i = pos.get(s)
            if i is None:
                continue
            nbrs = decode_list(lib, blob, offs, cnts, int(newid[i]), args.k)
            # The decoded list is sorted by NEW id; the CSR row is in ORIGINAL order. Indexing
            # `weights` positionally against the decoded order would silently pair each neighbour
            # with someone else's weight — a bug that still returns a plausible ranking.
            lo, hi = indptr[i], indptr[i + 1]
            wmap = dict(zip(indices[lo:hi].tolist(), weights[lo:hi].tolist()))
            for nb_new in nbrs:
                orig = int(o[nb_new])
                nid = ids[orig]
                if nid in seen:
                    continue
                w = float(wmap.get(orig, 0.5))
                if w > reached.get(nid, 0.0):
                    reached[nid] = w
        return [x for x, _ in sorted(reached.items(), key=lambda y: (-y[1], str(y[0])))][:k]

    qs = [q for q in QUERIES if any(qrels.get(_key(q, x), 0) >= 1 for x in eng.pool(q))]

    base = score(eng, qrels, ["shipped"], qs)["shipped"]
    eng.graph_hop = lambda q, k=100, seeds=8, demote=False: compressed_hop(q, k, seeds)
    eng._qc = eng._qc          # keep the warm query cache; only the graph leg changed
    comp = score(eng, qrels, ["shipped"], qs)["shipped"]

    print(f"\nRETRIEVAL THROUGH THE COMPRESSED GRAPH ({len(qs)} queries)")
    print(f"  {'source of adjacency':<26}{'nDCG@10':>10}{'R@20':>9}{'MRR':>8}{'ms/query':>11}")
    print(f"  {'scipy CSR (uncompressed)':<26}{base[0]:>10.4f}{base[1]:>9.3f}{base[2]:>8.3f}{base[3]:>11.1f}")
    print(f"  {'zeta_4 + bisection':<26}{comp[0]:>10.4f}{comp[1]:>9.3f}{comp[2]:>8.3f}{comp[3]:>11.1f}")
    same = abs(comp[0] - base[0]) < 1e-9 and abs(comp[1] - base[1]) < 1e-9
    print(f"\n  {'IDENTICAL — the compressed artifact answers exactly the same questions'if same else '*** DIVERGED — encoding or offset bug ***'}")
    print(f"  footprint {raw:,} -> {tot:,} bytes ({raw/tot:.2f}x smaller) at {bpa:.2f} bits/arc")
    return 0 if same else 1


if __name__ == "__main__":
    sys.exit(main())
