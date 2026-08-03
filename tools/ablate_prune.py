"""E7 — CAN WE CUT ARCS? The lever that decides whether 2e9 fits 13 GB.

THE REFRAMING THAT PRODUCED THIS. Stage 1 spent itself on bits/arc and got 25.9 -> 26.6 projected at
2e9. The target is 11.8. No encoder reaches that: zeta_4 is worth -3.6%, reference coding -2.5%,
bisection -14% at our degree. But E5 measured bits/arc rising only **-1.38 per DOUBLING of degree**,
and that changes which knob matters:

    halve the ARC COUNT  -> arcs x0.5, bits/arc x1.05  ->  net **-47%**
    halve the bits/arc   -> impossible

    degree 3.33 -> 24.5 GB      degree 1.67 -> 14.7 GB      degree 1.20 -> 11.8 GB  FITS

So the question is no longer "how do we encode better" but **"how many arcs does retrieval actually
need?"** — which is an accuracy question, answerable today, offline, against 987 judged labels.

THREE WAYS TO CUT, all measured here against the same baseline:

  DIRECTED    keep one arc per edge instead of two. Worth EXACTLY 2x. The engine symmetrises by
              choice (`kgstore`: `for a, b in ((f, t), (t, f))`) and nobody ever tested the choice.
              ⚠️ The cached adjacency is ALREADY symmetrised, so the true direction is unrecoverable
              and this ORIENTS EACH EDGE AT RANDOM. That is a fair *lower bound* — a random
              orientation cannot be better than the semantically correct one — but it is NOT the
              real experiment, which needs ArcadeDB. Reported as a bound, not as the answer.

  WEIGHT      drop the lowest-trust arcs. The design spec (§5) already calls SIMILAR_TO and
              TEMPORAL_NEAR "rank-not-assert" weak edges; this asks whether they earn their bytes.

  DEGREE CAP  keep each node's top-k arcs by weight. This is what every graph ANN index does
              (DiskANN/Vamana cap out-degree, HNSW prunes by the RNG rule) and it bounds the worst
              case rather than the average, which is what a traversal budget actually cares about.

DISCIPLINE, inherited from `ablate_demotion` and non-negotiable: the instrument is validated against
the shipped path FIRST and the harness REFUSES to report if it does not reproduce; the judged pool
spans every arm so they are scored against one pool; the verdict rests on a PAIRED per-query sign
test, never on a mean that is the same size as the instrument's own error.

    python3 -m tools.ablate_prune
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys

import numpy as np

CACHE = os.path.expanduser("~/.cache/atmos_kg")
QRELS = os.path.join(CACHE, "qrels_retrieval.json")
GB = 1024 ** 3

from tools.ablate_demotion import OfflineEngine, PUBLISHED, TOLERANCE, _sign_test, _one  # noqa: E402
from tools.bench_retrieval import QUERIES, _key, _rrf, score                             # noqa: E402
from tools.ablate_demotion import POOL_DEPTH                                              # noqa: E402

# measured in E5/E6: bits/arc at 2e9 under bisection at degree 3.33, and the degree slope
BPA_AT_333, DEG_SLOPE = 26.6, -1.38
FIXED_GB = 3.85                     # Elias-Fano offsets + MPH + centroid share at 2e9


def gb_at_2e9(degree):
    """Footprint at 2e9 nodes for a given stored degree, using the measured degree slope.

    ⚠️ SIGN. E5 fits bpa(d) = bpa(d0) + slope*log2(d/d0) with slope = -1.38, so a LOWER degree gives
    a HIGHER bits/arc — a sparser list crosses the same id space in fewer, larger jumps. The first
    version of this function wrote `- DEG_SLOPE *`, which made bits/arc FALL as arcs were cut and
    reported every pruned arm ~1 GB cheaper than it is. Self-check below pins the direction, because
    the error is invisible in the output: the table still looked monotone and plausible.
    """
    bpa = BPA_AT_333 + DEG_SLOPE * math.log2(degree / 3.33)
    return (2e9 * degree * bpa / 8) / GB + FIXED_GB, bpa


# The sign error above survived a full run and three re-runs because a wrong-signed slope still
# produces a monotone, believable table. Assert the direction at import; it costs nothing.
assert gb_at_2e9(1.5)[1] > gb_at_2e9(3.33)[1] > gb_at_2e9(22.0)[1], \
    "degree slope inverted: lower degree MUST give higher bits/arc"


class PrunedEngine(OfflineEngine):
    """OfflineEngine with a pluggable arc mask on the graph leg."""

    def set_mask(self, mask, name):
        self._mask, self._mask_name = mask, name

    def graph_hop(self, q, k=100, seeds=8, demote=False):
        seed_ids = self.dense(q, k=seeds)
        dem = self.demoted_mask() if demote else None
        keep = getattr(self, "_mask", None)
        reached, seen = {}, set(seed_ids)
        for s in seed_ids:
            i = self.adj_pos.get(s)
            if i is None:
                continue
            for j in range(self.A.indptr[i], self.A.indptr[i + 1]):
                if dem is not None and dem[j]:
                    continue
                if keep is not None and not keep[j]:
                    continue
                nbr = self.adj_ids[self.A.indices[j]]
                if nbr in seen:
                    continue
                w = float(self.A.data[j])
                if w > reached.get(nbr, 0.0):
                    reached[nbr] = w
        return [n for n, _ in sorted(reached.items(), key=lambda x: (-x[1], str(x[0])))][:k]


# ── the three cuts ───────────────────────────────────────────────────────────
def mask_all(A):
    return np.ones(A.nnz, dtype=bool)


def mask_directed(A, seed=17):
    """Keep exactly one arc per undirected edge, orientation chosen at random.

    A LOWER BOUND on directed storage, not the real thing — see the module docstring.
    """
    src = np.repeat(np.arange(A.shape[0]), np.diff(A.indptr))
    dst = A.indices
    # A deterministic-but-arbitrary coin per undirected PAIR, so both arcs of one edge agree on
    # which survives. `seed` really varies it — an earlier version built an unused Generator and
    # hashed with a fixed multiplier, so every "seed" produced the IDENTICAL orientation and the
    # robustness check it existed for was silently a no-op.
    lo, hi = np.minimum(src, dst).astype(np.int64), np.maximum(src, dst).astype(np.int64)
    mult = np.int64(1000003 + 2 * seed)
    h = (lo * mult + hi * np.int64(31 + seed)) % np.int64(2 ** 31 - 1)
    coin = (h % 2).astype(bool)
    keep = np.where(coin, src < dst, src > dst)
    keep |= (src == dst)
    return keep


def mask_directed_semantic(A, types, ids, entity_first=False, seed=17):
    """Directed storage using the TRUE direction wherever the node types determine it.

    Measured on our graph: **72.7% of non-demoted arcs are signal<->entity**, and MENTIONS runs
    signal -> entity, so for nearly three quarters of the graph the original direction is known
    without touching the database. The remaining signal<->signal (23.7%) and entity<->entity (3.7%)
    are genuinely ambiguous and fall back to the random coin.

    THIS IS THE HARDER TEST, NOT THE EASIER ONE. A random orientation keeps roughly half of each
    direction, so every node retains some reach. Storing the true direction keeps ALL signal->entity
    and NO entity->signal, which means an entity can no longer reach the signals that mention it —
    and "which records mention this thing" is the single most common traversal this graph serves.
    `entity_first` flips it, because which direction you keep is itself a design decision.
    """
    src = np.repeat(np.arange(A.shape[0]), np.diff(A.indptr))
    dst = A.indices
    ts = np.asarray([types.get(i, "?") for i in ids])
    s_src, s_dst = ts[src] == "signal", ts[dst] == "signal"
    e_src, e_dst = ts[src] == "entity", ts[dst] == "entity"
    determined = (s_src & e_dst) | (e_src & s_dst)
    want = (e_src & s_dst) if entity_first else (s_src & e_dst)
    rand = mask_directed(A, seed=seed)
    return np.where(determined, want, rand)


def mask_weight(A, frac):
    """Drop the lowest-weight `1-frac` of arcs (symmetrically, so an edge is kept or dropped whole)."""
    src = np.repeat(np.arange(A.shape[0]), np.diff(A.indptr))
    dst = A.indices
    w = A.data
    thr = np.quantile(w, 1.0 - frac)
    keep = w >= thr
    # symmetrise the decision: an edge survives only if both its arcs would
    lo, hi = np.minimum(src, dst), np.maximum(src, dst)
    key = lo.astype(np.int64) * A.shape[0] + hi
    order = np.argsort(key, kind="stable")
    ks, kp = key[order], keep[order]
    both = np.ones(len(ks), dtype=bool)
    same = np.r_[False, ks[1:] == ks[:-1]]
    for i in np.flatnonzero(same):
        v = kp[i] and kp[i - 1]
        both[i] = both[i - 1] = v
    out = np.zeros(A.nnz, dtype=bool)
    out[order] = kp & both
    return out


def mask_degcap(A, cap):
    """Keep each node's top-`cap` arcs by weight — the DiskANN/Vamana shape."""
    keep = np.zeros(A.nnz, dtype=bool)
    for u in range(A.shape[0]):
        a, b = A.indptr[u], A.indptr[u + 1]
        if b - a <= cap:
            keep[a:b] = True
        else:
            top = np.argsort(-A.data[a:b], kind="stable")[:cap]
            keep[a + top] = True
    return keep



def _all_masks(A, eng):
    """The masks under comparison. Shared by the frozen pool and the results table so the pool can
    never be built from a different set of arms than it scores."""
    sem_f = mask_directed_semantic(A, eng.types, eng.adj_ids, entity_first=False)
    sem_e = mask_directed_semantic(A, eng.types, eng.adj_ids, entity_first=True)
    out = [("+ directed RANDOM (s17)", mask_directed(A, seed=17)),
           ("+ directed TRUE signal->entity", sem_f),
           ("+ directed TRUE entity->signal", sem_e)]
    for c in (64, 48, 32):
        out.append((f"+ TRUE sig->ent + cap {c}", sem_f & mask_degcap(A, c)))
        out.append((f"+ TRUE ent->sig + cap {c}", sem_e & mask_degcap(A, c)))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="atmos_kg")
    args = ap.parse_args()

    qrels = json.load(open(QRELS))
    eng = PrunedEngine(args.db)
    eng.set_mask(None, "full")
    A = eng.A
    dem = eng.demoted_mask()
    base_arcs = int((~dem).sum())
    n = A.shape[0]
    print(f"graph {n:,} nodes / {A.nnz:,} arcs; after demotion {base_arcs:,} "
          f"({base_arcs/n:.2f} arcs/node)")

    # ── FREEZE THE JUDGED POOL ACROSS EVERY ARM ──────────────────────────────
    # BUG THIS FIXES (found by the E8b review of this harness): OfflineEngine.pool calls
    # self.graph_hop, which in PrunedEngine RESPECTS THE ACTIVE MASK. So each cut was scored
    # against a pool it had itself shrunk — the ideal DCG shrank with it, and a cut that removes
    # reachable documents could therefore score HIGHER. Every pruned arm was flattered.
    # TREC pooling requires ONE pool, the union over all arms under comparison. Build it once.
    _cuts_for_pool = [None] + [m for _, m in _all_masks(A, eng)]
    frozen = {}
    for q in QUERIES:
        ids = list(eng.dense(q, POOL_DEPTH)) + list(eng.bm25(q, POOL_DEPTH))
        for m in _cuts_for_pool:
            eng.set_mask(m, "pool")
            for dem_flag in (False, True):
                ids.extend(eng.graph_hop(q, POOL_DEPTH, demote=dem_flag))
        frozen[q] = list(dict.fromkeys(ids))
    eng.set_mask(None, "full")
    eng.pool = lambda q: frozen[q]
    print(f"  frozen judged pool: {sum(len(v) for v in frozen.values()):,} candidates over "
          f"{len(frozen)} queries (union of every arm — one pool, not a moving one)")

    qs = [q for q in QUERIES if any(qrels.get(_key(q, x), 0) >= 1 for x in eng.pool(q))]
    base = score(eng, qrels, list(PUBLISHED), qs)
    print("\nINSTRUMENT CHECK")
    ok = True
    for a, want in PUBLISHED.items():
        got = base[a][0]
        good = abs(got - want) <= TOLERANCE
        ok &= good
        print(f"  {a:<14}{got:>8.3f} vs published {want:.3f}   {'ok' if good else 'MISMATCH'}")
    if not ok:
        print("*** instrument does not reproduce the shipped path — nothing reported ***")
        return 1

    ref = {q: _one(eng, qrels, "demoted", q) for q in qs}
    ref_mean = float(np.mean(list(ref.values())))
    # THE FUSED SCORE CAN HIDE THIS. The graph leg contributes only ~0.035 nDCG in total
    # (shipped 0.846 vs dense-only 0.811), so a cut that halves it moves the fused number by at
    # most ~0.02 — below what 12 queries can resolve. Scoring the graph leg ALONE removes the
    # RRF cushion and makes the cut's real effect visible, which is the number to judge on.
    refg = {q: _one(eng, qrels, "graph_only_demoted", q) for q in qs}
    refg_mean = float(np.mean(list(refg.values())))
    print(f"\n  graph leg alone, uncut: nDCG@10 {refg_mean:.3f}   "
          f"(fused {ref_mean:.3f}; dense-only 0.811 — the leg is worth ~0.035 fused)")

    cuts = [("full (demoted only)", mask_all(A))] + _all_masks(A, eng)

    print(f"\n{'cut':<26}{'arcs/nd':>8}{'FUSED':>8}{'delta':>7}{'p':>6}"
          f"{'GRAPH-ONLY':>12}{'delta':>8}{'p':>6}{'GB@2e9':>9}")
    print("-" * 92)
    for name, m in cuts:
        eng.set_mask(m if name != "full (demoted only)" else None, name)
        eng._demoted = dem
        deg = int((m & ~dem).sum()) / n
        row = f"{name:<26}{deg:>8.2f}"
        for arm, r, rm in (("demoted", ref, ref_mean), ("graph_only_demoted", refg, refg_mean)):
            per = {q: _one(eng, qrels, arm, q) for q in qs}
            mean = float(np.mean(list(per.values())))
            d = [per[q] - r[q] for q in qs]
            b = sum(1 for x in d if x > 1e-9)
            w = sum(1 for x in d if x < -1e-9)
            p = _sign_test(b, w)
            row += (f"{mean:>8.3f}{mean-rm:>+7.3f}{p:>6.2f}" if arm == "demoted"
                    else f"{mean:>12.3f}{mean-rm:>+8.3f}{p:>6.2f}")
        gb, _ = gb_at_2e9(max(deg, 0.05))
        print(row + f"{gb:>8.1f}G" + ("  FITS" if gb <= 13 else ""))

    print(f"\nbaseline nDCG@10 {ref_mean:.3f} over {len(qs)} queries; p is a two-sided sign test on")
    print("the discordant pairs. A cut is SAFE when p is high AND the mean has not moved —")
    print("a low p with a negative delta means the cut consistently costs accuracy.")
    print("\n⚠️ 'directed' orients each edge AT RANDOM because the cached adjacency is already")
    print("   symmetrised. It is a LOWER BOUND on real directed storage, not the answer.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
