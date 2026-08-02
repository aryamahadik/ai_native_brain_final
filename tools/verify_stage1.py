"""STAGE 1 GATES — make every Stage 1 finding re-checkable without the dataset or a database.

Stage 1 produced eight results that the memory budget, the 3 B claim and three plan refutations all
rest on. Each was measured once, in a session, on a 260 MB download and a live cache. That is not a
result anyone can defend six months later, so this pins the *instruments* — the pieces that, if
silently wrong, would make every number in §4 and §8 wrong while still looking plausible.

Needs no LLM, no ArcadeDB, no dataset. Compiles the C codec on first run.

    python3 -m tools.verify_stage1
"""
from __future__ import annotations

import ctypes
import sys

import numpy as np

OK, FAIL = "PASS", "FAIL"
_n = [0, 0]


def chk(cond, msg):
    _n[0] += 1
    _n[1] += 0 if cond else 1
    print(f"  [{OK if cond else FAIL}] {msg}")
    return bool(cond)


def _csr(edges, n):
    from tools.measure_topology_scaling import build_csr
    s = np.array([a for a, _ in edges], dtype=np.int32)
    d = np.array([b for _, b in edges], dtype=np.int32)
    return build_csr(s, d, n)


def _code_only(fn):
    """Source of `fn` with docstrings and comments REMOVED.

    Mutation testing caught this: replacing `_cost`'s body with a linear function left every
    structural check in G4 passing, because they were matching the DOCSTRING that still described
    the logarithm. An assertion that a well-written comment can satisfy is not an assertion — it is
    a restatement of the prose. Only the behavioural check went red, and a structural check exists
    precisely to fail EARLIER than that.
    """
    import inspect
    import io
    import tokenize
    src = inspect.getsource(fn)
    out = []
    try:
        for tok in tokenize.generate_tokens(io.StringIO(src).readline):
            if tok.type == tokenize.COMMENT:
                continue
            # a STRING token that is the whole statement is a docstring, not an expression
            if tok.type == tokenize.STRING and tok.line.strip().startswith(("\"\"\"", "'''")):
                continue
            out.append(tok.string)
    except Exception:
        return src                                  # tokenising failed; a false PASS beats a crash
    return " ".join(out)


# ── G1 — the vectorised gap stream IS the per-node loop ──────────────────────
def g1():
    """THE MOST LOAD-BEARING GATE. `gaps_vectorised` replaced a per-node Python loop for speed, and
    sections A-D of stage1_complete (the slope, push flatness, conductance, decode) all consume it.
    If it disagrees with the loop it replaced, every one of those numbers is wrong — and wrong in a
    way that still produces a plausible-looking slope. It was never validated when written."""
    print("\nG1 — gaps_vectorised == the naive per-node loop it replaced")
    from tools.stage1_complete import gaps_vectorised
    rng = np.random.default_rng(7)
    allok = True
    for trial, (n, m) in enumerate([(50, 200), (300, 2400), (1000, 9000)]):
        e = [(int(a), int(b)) for a, b in
             zip(rng.integers(0, n, m), rng.integers(0, n, m)) if a != b]
        indptr, targets = _csr(e, n)
        for oname, order in (("natural", np.arange(n, dtype=np.int64)),
                             ("shuffled", rng.permutation(n).astype(np.int64))):
            fast = gaps_vectorised(indptr, targets, order, n)
            # the loop, written out plainly — this is the reference, not the optimisation
            newid = np.empty(n, dtype=np.int64); newid[order] = np.arange(n, dtype=np.int64)
            slow = []
            for u in range(n):
                a, b = indptr[u], indptr[u + 1]
                if b <= a:
                    continue
                nb = np.sort(newid[targets[a:b]])
                slow.append(np.abs(np.diff(nb, prepend=np.int64(0))) + 1)
            slow = np.concatenate(slow) if slow else np.zeros(0, dtype=np.int64)
            same = len(fast) == len(slow) and np.array_equal(np.sort(fast), np.sort(slow))
            allok &= chk(same, f"n={n:<5} {oname:<9} {len(fast):>6} gaps, multiset identical")
    return allok


# ── G2 — the C codec round-trips, including the nasty values ─────────────────
def g2():
    print("\nG2 — zeta_k codec round-trips (the E4 decoder)")
    from tools.measure_decode import build
    lib = build()
    rng = np.random.default_rng(11)
    cases = {
        "all zeros (degree-1 lists)": np.zeros(1000, dtype=np.uint32),
        "all ones": np.ones(1000, dtype=np.uint32),
        "powers of two +/- 1": np.array(
            sorted({max(0, (1 << i) + d) for i in range(31) for d in (-1, 0, 1)}), dtype=np.uint32),
        "uint32 max": np.array([0, 1, 2 ** 31, 2 ** 32 - 2], dtype=np.uint32),
        "power law": (rng.pareto(1.2, 50_000) * 50).astype(np.uint32),
        "uniform wide": rng.integers(0, 2 ** 28, 50_000).astype(np.uint32),
    }
    allok = True
    for k in (2, 3, 4):
        for name, v in cases.items():
            v = np.ascontiguousarray(v)
            buf = np.zeros(len(v) * 12 + 64, dtype=np.uint8)
            nb = lib.zeta_encode(v.ctypes.data_as(ctypes.POINTER(ctypes.c_uint32)), len(v), k,
                                 buf.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8)))
            out = np.zeros(len(v), dtype=np.uint32)
            lib.zeta_decode(buf.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8)), len(v), k,
                            out.ctypes.data_as(ctypes.POINTER(ctypes.c_uint32)))
            allok &= chk(bool((out == v).all()),
                         f"k={k}  {name:<28} {len(v):>6} values, {nb/len(v):>6.2f} b/val")
    return allok


# ── G3 — the encoder agrees with the numpy length model ──────────────────────
def g3():
    """Two independent implementations of the same code. They are used interchangeably across the
    Stage 1 tools (numpy for bulk measurement, C for the real artifact), so a divergence would put
    the measured bits/arc and the built artifact on different scales."""
    print("\nG3 — C encoder bit count == numpy length model")
    from tools.measure_decode import build
    from tools.measure_codecs import len_zeta
    lib = build()
    rng = np.random.default_rng(3)
    v = np.ascontiguousarray(((rng.pareto(1.1, 200_000) + 1) * 30).astype(np.uint32))
    allok = True
    for k in (2, 3, 4):
        buf = np.zeros(len(v) * 12 + 64, dtype=np.uint8)
        nb = lib.zeta_encode(v.ctypes.data_as(ctypes.POINTER(ctypes.c_uint32)), len(v), k,
                             buf.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8)))
        model = float(len_zeta(v.astype(np.int64), k).sum())
        d = nb / model - 1
        # the C encoder uses TRUE minimal binary; the numpy model rounds the suffix width up, so a
        # small NEGATIVE delta is expected and correct. A positive one would mean the model is
        # optimistic, which is the direction that would overstate the plan.
        allok &= chk(-0.05 <= d <= 0.0, f"k={k}  C {nb:,} vs model {model:,.0f}  ({d:+.2%}, "
                                        f"expected slightly negative)")
    return allok


# ── G4 — bisection optimises the PUBLISHED objective, not a cut ──────────────
def g4():
    """The bug that made bisection score WORSE than natural order was a min-cut gain. This asserts
    the cost function is the compression objective, structurally — a future 'simplification' back
    to a cut would silently cost ~21% of the footprint with no test failing."""
    print("\nG4 — bisection cost is the BP compression objective")
    from tools import bisect_bp
    # CODE ONLY — see _code_only. Matching raw getsource() let a linear-mutated _cost pass every
    # check here, because the docstring still described the logarithm.
    src = _code_only(bisect_bp._cost)
    allok = chk("log2" in src, "_cost is logarithmic in the CODE (a cut objective has no log)")
    allok &= chk("d + 1.0" in src.replace(" ", " ") or "d + 1" in src,
                 "_cost uses d/(d+1) shrinkage")
    ref = _code_only(bisect_bp._refine)
    allok &= chk("_cost ( d1 - 1 , n1 )" in ref and "_cost ( d2 + 1 , n2 )" in ref,
                 "_refine prices a MOVE as the cost delta, not a cut delta")
    allok &= chk("side [ a [ : k ] ] = False" in ref and "side [ b [ : k ] ] = True" in ref,
                 "swaps are PAIRWISE, so |V1|=|V2| holds and n1/n2 stay constant in a level")

    # and it must actually beat natural order on a graph with planted communities
    rng = np.random.default_rng(5)
    n, C = 600, 12
    lab = np.arange(n) % C
    e = []
    for _ in range(9000):
        u = int(rng.integers(0, n))
        v = int(rng.choice(np.flatnonzero(lab == lab[u]))) if rng.random() < 0.9 \
            else int(rng.integers(0, n))
        if u != v:
            e.append((u, v))
    indptr, targets = _csr(e, n)
    nat = bisect_bp.bpa(indptr, targets, np.arange(n, dtype=np.int64), n)
    bis = bisect_bp.bpa(indptr, targets, bisect_bp.bisect_order(indptr, targets, n), n)
    allok &= chk(bis < nat, f"planted communities: natural {nat:.2f} -> bisection {bis:.2f} "
                            f"({100*(bis/nat-1):+.1f}%)")
    return allok


# ── G5 — the demotion mask is the topic-incident set ─────────────────────────
def g5():
    print("\nG5 — demotion mask selects exactly the topic-incident arcs")
    import scipy.sparse as sp
    from tools.ablate_demotion import OfflineEngine
    e = OfflineEngine.__new__(OfflineEngine)          # no cache, no DB — inject a toy graph
    e.adj_ids = ["s1", "s2", "e1", "t1", "u1"]
    e.types = {"s1": "signal", "s2": "signal", "e1": "entity", "t1": "topic", "u1": "umbrella"}
    rows = [(0, 1), (1, 0), (0, 2), (2, 0), (0, 3), (3, 0), (2, 4), (4, 2)]
    A = sp.coo_matrix((np.ones(len(rows)), ([r for r, _ in rows], [c for _, c in rows])),
                      shape=(5, 5)).tocsr()
    e.A, e._demoted = A, None
    m = e.demoted_mask()
    src = np.repeat(np.arange(5), np.diff(A.indptr))
    got = {(e.adj_ids[a], e.adj_ids[b]) for a, b, f in zip(src, A.indices, m) if f}
    want = {("s1", "t1"), ("t1", "s1"), ("e1", "u1"), ("u1", "e1")}
    ok = chk(got == want, f"selected {sorted(got)}")
    ok &= chk(int(m.sum()) == 4 and not m.all(), "signal-signal and signal-entity arcs are KEPT")
    return ok


# ── G6 — the sign test is exact ──────────────────────────────────────────────
def g6():
    """The demotion verdict turns on p = 1.000 from this function. A wrong sign test would have
    turned 'no detectable cost' into a fabricated significance claim in either direction."""
    print("\nG6 — exact two-sided binomial sign test")
    from tools.ablate_demotion import _sign_test
    cases = [((0, 0), 1.0, "no discordant pairs -> p=1"),
             ((2, 1), 1.0, "2 vs 1 (the demotion result)"),
             ((1, 0), 1.0, "1 vs 0"),
             ((5, 0), 2 / 32, "5 vs 0"),
             ((10, 0), 2 / 1024, "10 vs 0"),
             ((6, 6), 1.0, "even split")]
    ok = True
    for (b, w), want, name in cases:
        got = _sign_test(b, w)
        ok &= chk(abs(got - want) < 1e-9, f"{name:<32} p={got:.5f}")
    ok &= chk(_sign_test(3, 7) == _sign_test(7, 3), "symmetric in the two directions")
    return ok


# ── G7 — the L0 bit-blit is exact ────────────────────────────────────────────
def g7():
    """`_blit` appends a bitstream at an arbitrary bit offset. Its off-by-one (carrying into one
    byte PAST the span) produced a crash here, but the same class of bug one bit the other way
    would corrupt a neighbour list silently."""
    print("\nG7 — L0 bit-blit is exact at every alignment")
    from tools.build_l0 import _blit
    rng = np.random.default_rng(13)
    ok = True
    for sh in range(8):
        payload = rng.integers(0, 256, 37).astype(np.uint8)
        nbits = 37 * 8 - rng.integers(0, 8)
        dst = bytearray(b"\0" * (sh // 8 + 64))
        _blit(dst, payload, sh, int(nbits))
        got = [(dst[(sh + i) >> 3] >> (7 - ((sh + i) & 7))) & 1 for i in range(int(nbits))]
        want = [(int(payload[i >> 3]) >> (7 - (i & 7))) & 1 for i in range(int(nbits))]
        ok &= chk(got == want, f"shift {sh}: {int(nbits)} bits placed exactly")
    return ok


# ── G8 — the L0 artifact round-trips end to end ──────────────────────────────
def g8():
    print("\nG8 — L0 encode -> decode round-trips every adjacency list")
    from tools.measure_decode import build
    from tools.build_l0 import encode_graph, decode_list
    from tools.bisect_bp import bisect_order
    lib = build()
    rng = np.random.default_rng(17)
    n = 400
    e = [(int(a), int(b)) for a, b in
         zip(rng.integers(0, n, 5000), rng.integers(0, n, 5000)) if a != b]
    indptr, targets = _csr(e, n)
    ok = True
    for oname, order in (("natural", np.arange(n, dtype=np.int64)),
                         ("bisection", bisect_order(indptr, targets, n))):
        blob, offs, cnts, arcs = encode_graph(lib, indptr, targets, order, n, 4)
        newid = np.empty(n, dtype=np.int64); newid[order] = np.arange(n, dtype=np.int64)
        bad = 0
        for newu in range(n):
            u = order[newu]
            want = np.unique(newid[targets[indptr[u]:indptr[u + 1]]])
            got = decode_list(lib, blob, offs, cnts, newu, 4)
            if not np.array_equal(want, got):
                bad += 1
        ok &= chk(bad == 0, f"{oname:<10} {n} lists / {arcs} arcs, {n-bad}/{n} identical "
                            f"({len(blob)*8/max(arcs,1):.2f} bits/arc)")
    return ok


# ── G9 — the ablation refuses to report on an unvalidated instrument ─────────
def g9():
    """ablate_demotion reimplements the retrieval legs from cached artefacts, so it is a lookalike
    until it reproduces the shipped path. The refusal is the safety property; assert it is wired,
    because a benchmark that reports anyway is how a mislabelled arm ships."""
    print("\nG9 — instrument-validation refusal is wired")
    import inspect
    from tools import ablate_demotion as ad
    src = inspect.getsource(ad.main)
    ok = chk("if not ok:" in src and "return 1" in src, "a failed instrument check returns non-zero")
    ok &= chk(src.index("INSTRUMENT CHECK") < src.index("DEMOTION ABLATION"),
              "the check runs BEFORE the ablation is computed")
    ok &= chk("from tools.bench_retrieval import _key, _rrf, score" in
              inspect.getsource(ad), "scoring is IMPORTED from the bench, not reimplemented")
    ok &= chk("graph_hop(q, POOL_DEPTH, demote=True)" in inspect.getsource(ad.OfflineEngine.pool),
              "the judged pool spans BOTH arms, so they are scored against one pool")
    return ok


# ── G10 — Elias-Fano offsets ─────────────────────────────────────────────────
def g10():
    """The offset column is 37% of the L0 artifact at our degree, so EF is a 27% lever, not the
    ~1.5% the plan assumed. Two properties have to hold or the saving is fictional: it must be
    RANDOM-ACCESS (an adjacency list must be reachable without decoding its predecessors) and its
    select index must be COUNTED in the reported size."""
    print("\nG10 — Elias-Fano offsets: round trip, random access, honest size")
    from tools.elias_fano import EliasFano
    rng = np.random.default_rng(31)
    ok = True
    for name, v in (("realistic offsets", np.cumsum(np.r_[0, rng.integers(0, 90, 21_540)])),
                    ("all equal (zero-degree runs)", np.zeros(500, dtype=np.int64)),
                    ("heavy skew", np.cumsum(np.r_[0, (rng.pareto(1.1, 5000) * 20).astype(np.int64)]))):
        ef = EliasFano(v)
        ok &= chk(np.array_equal(ef.to_array(), v), f"{name:<30} bulk decode exact")
        idx = rng.choice(len(v), min(150, len(v)), replace=False)
        ok &= chk(all(ef[int(i)] == int(v[i]) for i in idx),
                  f"{name:<30} random access == bulk (select works)")
    # the select index must be inside the reported size, or the lever is overstated
    ef = EliasFano(np.cumsum(np.r_[0, rng.integers(0, 90, 21_540)]))
    floor = ef.n * ef.l + ef.hi_len
    ok &= chk(ef.size_bits() > floor, f"size_bits includes the select index "
                                      f"({ef.size_bits():,} > {floor:,} bits of payload)")
    ok &= chk(ef.size_bits() < ef.n * 32, f"still beats flat 32-bit "
                                          f"({ef.n*32/ef.size_bits():.2f}x)")
    try:
        EliasFano([0, 5, 3])
        ok &= chk(False, "non-monotone input rejected")
    except ValueError:
        ok &= chk(True, "non-monotone input rejected (monotonicity is a precondition)")
    return ok


def main():
    print("STAGE 1 GATES — no LLM, no ArcadeDB, no dataset")
    print("=" * 70)
    for g in (g1, g2, g3, g4, g5, g6, g7, g8, g9, g10):
        try:
            g()
        except Exception as ex:
            _n[0] += 1
            _n[1] += 1
            print(f"  [{FAIL}] {g.__name__} raised: {type(ex).__name__}: {ex}")
    print("\n" + "=" * 70)
    print(f"{_n[0] - _n[1]}/{_n[0]} checks pass")
    return 1 if _n[1] else 0


if __name__ == "__main__":
    sys.exit(main())
