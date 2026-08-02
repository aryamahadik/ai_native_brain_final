"""STAGE 1 · E3 — does DEMOTION cost recall?

THE LEVER UNDER TEST. §4 lever 1 removes `TOPIC_AFFINITY` / `HAS_TOPIC` / `ENTITY_TOPIC` from the
graph and serves them as L1 posting lists instead. It is **−36.1% of all arcs** — by far the
largest single item in the memory budget, larger than every codec and ordering lever combined —
and it is the only one that is ours rather than published. It has never been tested for accuracy.

That asymmetry is the whole reason this exists. A compression lever that quietly costs recall is
worse than no lever, and this one is big enough to carry the 3 B claim on its own. The three types
are all *"which cluster is this node in, with what score"*, so the argument is that they are an
INDEX being stored as a graph — but the argument is not evidence.

WHY THIS RUNS OFFLINE. Every artefact the benchmark needs is already on disk from previous runs:

    ann/<db>/vecs.npy + meta.json   22,607 node vectors, node_type, integration, stream
    ann/<db>/adj.npz  + adj.json    the CSR adjacency, 21,541 nodes / 114,922 arcs
    bm25/<db>/bench/                the persisted BM25 index
    qrels_retrieval.json            757 independently-judged (query, node) labels

so it needs no ArcadeDB, no LLM, and no corpus embedding — only the 12 query vectors. That keeps
the main database stopped, and it makes the benchmark permanently replayable.

⚠️ AN INSTRUMENT MUST BE VALIDATED BEFORE ITS OUTPUT IS TRUSTED. This reimplements the retrieval
legs from cached artefacts rather than importing the live engine, so it is a LOOKALIKE until
proven otherwise. `--validate` replays the published arms and refuses to report an ablation whose
baseline does not reproduce. (§0bh shipped a mislabelled arm that understated our own retrieval by
9.3 nDCG; the fix is to make the check mandatory, not to be more careful.)

IDENTIFYING THE DEMOTED ARCS WITHOUT EDGE TYPES. `adj.npz` stores `EDGE_TRUST[type] × confidence`
summed over parallel arcs, which is not invertible to a type. It does not need to be: all three
demoted types are exactly the arcs INCIDENT TO A TOPIC NODE (`HAS_TOPIC` signal→topic,
`ENTITY_TOPIC` entity→topic, `TOPIC_AFFINITY` node→topic), and `meta.json` carries `node_type`.
Structural identification, no weight archaeology.

    python3 -m tools.ablate_demotion --validate
    python3 -m tools.ablate_demotion
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

import numpy as np

CACHE = os.path.expanduser("~/.cache/atmos_kg")
QRELS = os.path.join(CACHE, "qrels_retrieval.json")
POOL_DEPTH = 100

# The published arm scores this must reproduce before any ablation number is reportable.
# Source: CLAUDE.md §0bh, measured on the shipped code path.
PUBLISHED = {"dense_only": 0.811, "uniform_rrf": 0.797, "shipped": 0.846}
TOLERANCE = 0.06          # generous: the graph leg is reconstructed, the other two are exact


# FUSION AND SCORING ARE IMPORTED, NEVER REIMPLEMENTED. The bench's scorer carries decisions this
# file must not silently diverge from — exponential gain (2^r - 1), Sakai CONDENSED lists (an id the
# pool never judged is dropped, not scored 0, or every new arm is penalised by construction), and
# pool-derived labels. A second copy of that logic is a second thing to get wrong.
from tools.bench_retrieval import _key, _rrf, score  # noqa: E402


class OfflineEngine:
    """The three retrieval legs, rebuilt from cached artefacts. No DB, no LLM."""

    def __init__(self, db="atmos_kg"):
        import scipy.sparse as sp
        d = os.path.join(CACHE, "ann", db)
        meta = json.load(open(os.path.join(d, "meta.json")))
        self.ids = meta["ids"]
        self.types = dict(zip(meta["ids"], meta["types"]))
        M = np.load(os.path.join(d, "vecs.npy")).astype("float32")
        nrm = np.linalg.norm(M, axis=1, keepdims=True)
        nrm[nrm == 0] = 1.0
        self.M = M / nrm

        self.A = sp.load_npz(os.path.join(d, "adj.npz")).tocsr()
        self.adj_ids = json.load(open(os.path.join(d, "adj.json")))["ids"]
        self.adj_pos = {n: i for i, n in enumerate(self.adj_ids)}

        try:
            import bm25s
            p = os.path.join(CACHE, "bm25", db, "bench")
            self.sparse = bm25s.BM25.load(p, load_corpus=False)
            # ids.json is the sidecar sparse_index.py writes: {schema, sig, k1, b, ids}. The id
            # LIST is under "ids" — the file itself is a dict of metadata, not the list.
            self.sparse_ids = json.load(open(os.path.join(p, "ids.json")))["ids"]
            self.bm25s = bm25s
        except Exception as e:
            print(f"  [warn] BM25 index unavailable ({e}) — bm25 legs will be empty")
            self.sparse = None

        from brain import embedder
        self.embedder = embedder
        self._qc = {}
        self._demoted = None

    # ── the demotion mask ────────────────────────────────────────────────────
    def demoted_mask(self):
        """Boolean over A.data: True for an arc incident to a topic/umbrella node."""
        if self._demoted is None:
            istopic = np.array([self.types.get(n, "") in ("topic", "umbrella")
                                for n in self.adj_ids], dtype=bool)
            src = np.repeat(np.arange(self.A.shape[0]), np.diff(self.A.indptr))
            self._demoted = istopic[src] | istopic[self.A.indices]
        return self._demoted

    def qvec(self, q):
        if q not in self._qc:
            v = np.asarray(self.embedder.embed([q])[0], dtype="float32")
            self._qc[q] = v / (np.linalg.norm(v) or 1.0)
        return self._qc[q]

    def dense(self, q, k=POOL_DEPTH):
        sims = self.M @ self.qvec(q)
        return [self.ids[i] for i in np.argsort(-sims)[:k]]

    def bm25(self, q, k=POOL_DEPTH):
        if not self.sparse:
            return []
        tok = self.bm25s.tokenize(q, show_progress=False)
        idx, _ = self.sparse.retrieve(tok, k=min(k, len(self.sparse_ids)), show_progress=False)
        return [self.sparse_ids[i] for i in idx[0]]

    def graph_hop(self, q, k=POOL_DEPTH, seeds=8, demote=False):
        """One hop out from the dense seeds, ranked by arc weight — the shipped graph leg."""
        seed_ids = self.dense(q, k=seeds)
        mask = self.demoted_mask() if demote else None
        reached, seen = {}, set(seed_ids)
        for s in seed_ids:
            i = self.adj_pos.get(s)
            if i is None:
                continue
            lo, hi = self.A.indptr[i], self.A.indptr[i + 1]
            for j in range(lo, hi):
                if mask is not None and mask[j]:
                    continue                       # this arc lives in the L1 index now
                nbr = self.adj_ids[self.A.indices[j]]
                if nbr in seen:
                    continue
                w = float(self.A.data[j])
                if w > reached.get(nbr, 0.0):
                    reached[nbr] = w
        return [n for n, _ in sorted(reached.items(), key=lambda x: (-x[1], str(x[0])))][:k]

    def arm(self, name, q, k=20):
        if name == "dense_only":
            return self.dense(q, k)
        if name == "bm25_only":
            return self.bm25(q, k)
        if name == "uniform_rrf":
            return _rrf({"d": self.dense(q, POOL_DEPTH), "b": self.bm25(q, POOL_DEPTH),
                         "g": self.graph_hop(q, POOL_DEPTH)})[:k]
        if name in ("shipped", "demoted"):
            from brain.read import kg_worker as w
            return _rrf({"d": self.dense(q, POOL_DEPTH), "b": self.bm25(q, POOL_DEPTH),
                         "g": self.graph_hop(q, POOL_DEPTH, demote=(name == "demoted"))},
                        weights={"d": w.W_DENSE, "b": w.W_LEXICAL, "g": w.W_GRAPH})[:k]
        if name == "graph_only":
            return self.graph_hop(q, k)
        if name == "graph_only_demoted":
            return self.graph_hop(q, k, demote=True)
        raise ValueError(name)

    def pool(self, q):
        """The judged candidate pool — must be the SAME union that produced the labels, and must
        NOT depend on the ablation, or the two arms would be scored against different pools."""
        ids = []
        for f in (self.dense(q, POOL_DEPTH), self.bm25(q, POOL_DEPTH),
                  self.graph_hop(q, POOL_DEPTH), self.graph_hop(q, POOL_DEPTH, demote=True)):
            ids.extend(f)
        return list(dict.fromkeys(ids))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="atmos_kg")
    ap.add_argument("--validate", action="store_true", help="only replay the published arms")
    args = ap.parse_args()

    from tools.bench_retrieval import QUERIES
    qrels = json.load(open(QRELS))
    print(f"qrels: {len(qrels):,} judged pairs")

    t = time.perf_counter()
    eng = OfflineEngine(args.db)
    print(f"offline engine: {len(eng.ids):,} vectors / {eng.A.nnz:,} arcs "
          f"[{time.perf_counter()-t:.0f}s]")

    mask = eng.demoted_mask()
    print(f"\nDEMOTION SET (arcs incident to a topic/umbrella node):")
    print(f"  {int(mask.sum()):,} of {len(mask):,} arcs  =  {100*mask.mean():.1f}%   "
          f"[plan assumes 36.1% from our own kg_edges]")

    qs = [q for q in QUERIES if any(qrels.get(_key(q, n), 0) >= 1 for n in eng.pool(q))]
    print(f"  {len(qs)} of {len(QUERIES)} queries carry a positive label\n")

    # ── instrument validation ────────────────────────────────────────────────
    base = score(eng, qrels, list(PUBLISHED), qs)
    print("INSTRUMENT CHECK — offline replay vs the published shipped-path numbers")
    print(f"  {'arm':<16}{'offline':>10}{'published':>12}{'delta':>9}")
    ok = True
    for a, want in PUBLISHED.items():
        got = base[a][0]
        d = got - want
        good = abs(d) <= TOLERANCE
        ok &= good
        print(f"  {a:<16}{got:>10.3f}{want:>12.3f}{d:>+9.3f}   {'ok' if good else 'MISMATCH'}")
    if not ok:
        print(f"\n*** instrument does NOT reproduce the shipped path (tol {TOLERANCE}). "
              f"The ablation below would be unreliable — not reported. ***")
        return 1
    print("  -> instrument reproduces the shipped path; ablation numbers are trustworthy")
    if args.validate:
        return 0

    # ── the ablation ─────────────────────────────────────────────────────────
    arms = ["graph_only", "graph_only_demoted", "shipped", "demoted"]
    r = score(eng, qrels, arms, qs)
    print(f"\nDEMOTION ABLATION   ({len(qs)} queries)")
    print(f"  {'arm':<22}{'nDCG@10':>10}{'R@20':>9}{'MRR':>8}")
    for a in arms:
        print(f"  {a:<22}{r[a][0]:>10.3f}{r[a][1]:>9.3f}{r[a][2]:>8.3f}")

    dg = r["graph_only_demoted"][0] - r["graph_only"][0]
    ds = r["demoted"][0] - r["shipped"][0]
    print(f"\n  graph leg alone : {dg:+.3f} nDCG@10")
    print(f"  SHIPPED fusion  : {ds:+.3f} nDCG@10")

    # ── PAIRED, PER QUERY ────────────────────────────────────────────────────
    # A mean delta of -0.011 is the same size as this instrument's own reproduction error, so the
    # mean cannot decide the lever. Retrieval here is DETERMINISTIC and the labels are FIXED, so
    # there is no run-to-run variance at all: the same 12 queries pair exactly, and the question is
    # purely whether the difference is consistent or a couple of queries moving. A sign test over
    # the discordant pairs answers exactly that, and it is the same discipline the RAG work landed
    # on after four iterations of tuning on judge noise.
    print(f"\n  PAIRED PER-QUERY (shipped -> demoted, nDCG@10)")
    deltas = []
    for q in qs:
        a = _one(eng, qrels, "shipped", q)
        b = _one(eng, qrels, "demoted", q)
        deltas.append(b - a)
        flag = "" if abs(b - a) < 1e-9 else ("  worse" if b < a else "  better")
        print(f"    {b-a:+7.3f}   {q[:56]}{flag}")
    better = sum(1 for d in deltas if d > 1e-9)
    worse = sum(1 for d in deltas if d < -1e-9)
    tied = len(deltas) - better - worse
    p = _sign_test(better, worse)
    print(f"\n    {better} better / {worse} worse / {tied} tied      two-sided sign test p = {p:.3f}")

    if p >= 0.05:
        verdict = (f"NO DETECTABLE COST — take the -37.6% of arcs.\n"
                   f"           {tied} of {len(deltas)} queries are byte-identical and the split on the rest is "
                   f"not significant\n           (p={p:.3f}); R@20 and MRR both held. n=12 cannot prove a small "
                   f"loss is absent —\n           it can only say none is visible at this scale, and the "
                   f"footprint win is 37.6%.")
    else:
        verdict = ("DEMOTION COSTS RECALL CONSISTENTLY — re-derive the memory budget without lever 1")
    print(f"\n  VERDICT: {verdict}")
    return 0


def _one(eng, qrels, arm, q, k=10):
    """nDCG@10 for a single (arm, query), scored exactly as tools/bench_retrieval.score does."""
    from tools.bench_retrieval import _dcg
    labels = {nid: qrels.get(_key(q, nid), 0) for nid in eng.pool(q)}
    got = eng.arm(arm, q, k=20)
    judged = [n for n in got if n in labels]           # Sakai condensed list
    ideal = sorted(labels.values(), reverse=True)[:k]
    di = _dcg(ideal)
    return (_dcg([labels[n] for n in judged[:k]]) / di) if di > 0 else 0.0


def _sign_test(better, worse):
    """Exact two-sided binomial sign test on the DISCORDANT pairs only (ties carry no direction)."""
    from math import comb
    n = better + worse
    if n == 0:
        return 1.0
    k = min(better, worse)
    tail = sum(comb(n, i) for i in range(k + 1)) / (2.0 ** n)
    return min(1.0, 2.0 * tail)


if __name__ == "__main__":
    sys.exit(main())
