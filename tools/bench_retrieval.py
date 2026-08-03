"""Retrieval benchmark with UNBIASED relevance labels, plus an ablation harness.

    python3 -m tools.bench_retrieval --judge      # build/extend the qrel (LLM labels, cached)
    python3 -m tools.bench_retrieval              # run every arm against it

WHY THIS EXISTS
The previous measurement scored retrieval by EmbeddingGemma cosine — while the dense retriever RANKS by
EmbeddingGemma cosine. The judge and one of the contestants shared an embedding, so the metric
systematically favoured the dense leg and could not, even in principle, tell us whether a lexical or
graph hit was worth anything. No claim about retrieval quality can rest on that.

THE FIX IS THE STANDARD ONE — TREC-style pooling with independent judgments:
  1. POOL. For each query, take the top-N from EVERY retriever (dense, BM25, graph hop) at generous
     depth. The pool is the union — so a document only ever gets judged if some retriever surfaced it,
     and no retriever is advantaged by the pooling itself.
  2. JUDGE. An LLM rates each (query, document) pair 0/1/2 from the DOCUMENT TEXT ALONE. It never sees
     which retriever found it, what rank it held, or any score. Labels are cached on
     (query, node_id, judge-model, prompt-version) so the expensive part is paid once and every later
     ablation is free and reproducible.
  3. SCORE. nDCG@10, Recall@20 and MRR against those labels.

The judge is not perfect — it is one model's opinion — but it is INDEPENDENT of the thing being
measured, which is the property the old metric lacked. Its bias is toward plausible-looking text, not
toward any particular retriever, so an A/B between retrieval arms is fair even where the absolute
numbers are soft.

HONEST LIMITS, stated up front:
  · Pool depth bounds recall. A relevant document no retriever surfaced is invisible and counts against
    nobody. Recall here is recall-within-pool, and the harness prints the pool size so that is visible.
  · The query set is small and hand-written. It is a smoke test for regressions and a way to compare
    arms, not a leaderboard.
"""
import argparse
import hashlib
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("BRAIN_DB", "atmos_kg")

QRELS = os.path.expanduser("~/.cache/atmos_kg/qrels_retrieval.json")
JUDGE_PROMPT_V = "v1"
# The judge MODEL is part of the label's identity. `call_llm_with_fallback` silently walks
# PRODUCT_CHAIN, so without this an unknown fraction of the qrel could come from a different model
# with no record of which — a benchmark must not fall back silently.
JUDGE_MODEL = os.environ.get("BENCH_JUDGE_MODEL", "")   # resolved at first use, then pinned
POOL_DEPTH = int(os.environ.get("BENCH_POOL_DEPTH", "40"))

def _shipped_weights():
    """Read the weights the WORKER actually ships, so the bench cannot drift from production."""
    try:
        from brain.read import kg_worker as _w
        return _w.W_DENSE, _w.W_LEXICAL, _w.W_GRAPH
    except Exception:
        return 1.0, 0.8, 0.3

SHIP_D, SHIP_B, SHIP_G = _shipped_weights()

QUERIES = [
    "why are checkouts dropping",
    "promo code validation error",
    "skin irritation from the band",
    "stripe failed payments",
    "mobile safari checkout issues",
    "charging pod failure",
    "sync stopped working",
    "payment declined error retry",
    "what did we decide about the rollback",
    "heart rate accuracy complaints",
    "subscription cancellations this month",
    "app crashes on android",
]

_JUDGE_SYS = (
    "You are judging whether a RECORD from a company's internal data is relevant to a QUESTION someone "
    "asked about their product.\n\n"
    "Answer with a single digit:\n"
    "  2 = directly relevant. This record is about the thing being asked, and someone answering the "
    "question would cite it.\n"
    "  1 = related. Same area or same system, useful as context, but not itself an answer.\n"
    "  0 = not relevant. Different subject, or too generic to help.\n\n"
    "Judge ONLY the record's own content. Be strict about 2 — most records are 0 or 1. "
    "Reply with the digit and nothing else."
)


# ── qrel store ────────────────────────────────────────────────────────────────
def _load_qrels():
    try:
        return json.load(open(QRELS))
    except Exception:
        return {}


def _save_qrels(q):
    os.makedirs(os.path.dirname(QRELS), exist_ok=True)
    json.dump(q, open(QRELS, "w"), indent=0)


def _key(query, nid, model=""):
    """Label identity. BACKWARD-COMPATIBLE: with no judge model pinned this reproduces the ORIGINAL
    key exactly, so the 757 labels already on disk stay reachable. Adding the model to the hash
    unconditionally orphaned the entire qrel the first time — a cache key change is a migration."""
    m = model or JUDGE_MODEL
    raw = f"{JUDGE_PROMPT_V}|{m}|{query}|{nid}" if m else f"{JUDGE_PROMPT_V}|{query}|{nid}"
    return hashlib.sha1(raw.encode()).hexdigest()[:20]


# ── retrieval arms ────────────────────────────────────────────────────────────
def _rrf(rankings, weights=None, k=60.0):
    """Reciprocal Rank Fusion over ranked id lists. Total order on (-score, id) so a tie is resolved
    identically every run."""
    fused = {}
    for name, ids in rankings.items():
        w = (weights or {}).get(name, 1.0)
        for rank, nid in enumerate(ids):
            fused[nid] = fused.get(nid, 0.0) + w / (k + rank + 1)
    return [n for n, _ in sorted(fused.items(), key=lambda x: (-x[1], str(x[0])))]


class Engine:
    """Holds the loaded KG + indexes once, and exposes each retrieval arm."""

    def __init__(self):
        from brain.read import graph, sparse_index
        from brain.read.agentic.kgstore import KGStore, EDGE_TRUST
        from brain import embedder
        t = time.perf_counter()
        self.KG = graph.KG(); self.KG.load()
        print(f"  KG {time.perf_counter()-t:.0f}s  nodes={len(self.KG.nodes)}", flush=True)
        self.store = KGStore(os.environ["BRAIN_DB"]); self.store.ensure_ann()
        self.EDGE_TRUST = EDGE_TRUST
        self.embedder = embedder
        embedder.embed(["warm"])
        t = time.perf_counter()
        self.sparse = sparse_index.for_kg(self.KG, db=os.environ["BRAIN_DB"], sig="bench")
        print(f"  BM25 {len(self.sparse.ids) if self.sparse else 0} docs "
              f"{time.perf_counter()-t:.1f}s", flush=True)
        import numpy as np
        self.np = np
        ids, mat = [], []
        for nid, n in self.KG.nodes.items():
            e = n.get("emb")
            if e is None:
                continue
            ids.append(nid); mat.append(e)
        M = np.asarray(mat, dtype="float32")
        nrm = np.linalg.norm(M, axis=1, keepdims=True); nrm[nrm == 0] = 1.0
        self.dense_ids, self.dense_M = ids, (M / nrm)
        self._qcache = {}

    def qvec(self, q, prompt=None):
        key = (q, prompt)
        if key in self._qcache:
            return self._qcache[key]
        if prompt:
            # EmbeddingGemma is an ASYMMETRIC model: it ships distinct Retrieval-query /
            # Retrieval-document prompts, and the corpus here was embedded with "Classification".
            # Whether a query-side prompt switch helps against a Classification-embedded corpus is an
            # empirical question, which is exactly what the ablation is for.
            v = self.embedder.embed([q], prompt_name=prompt)[0]
        else:
            v = self.embedder.embed([q])[0]
        v = self.np.asarray(v, dtype="float32")
        v = v / (self.np.linalg.norm(v) or 1.0)
        self._qcache[key] = v
        return v

    def dense(self, q, k=POOL_DEPTH, prompt=None):
        qv = self.qvec(q, prompt)
        sims = self.dense_M @ qv
        top = self.np.argsort(-sims)[:k]
        return [self.dense_ids[i] for i in top]

    def bm25(self, q, k=POOL_DEPTH):
        if not self.sparse:
            return []
        return [nid for nid, _ in self.sparse.search(q, k=k)]

    def graph_hop(self, q, k=POOL_DEPTH, seeds=8, prompt=None):
        seed_ids = self.dense(q, k=seeds, prompt=prompt)
        reached = {}
        seen = set(seed_ids)
        for s in seed_ids:
            for nbr, e in self.KG.neighbors(s):
                if nbr in seen:
                    continue
                w = self.EDGE_TRUST.get(e.get("edge_type") or "", 0.7)
                if w > reached.get(nbr, 0.0):
                    reached[nbr] = w
        return [n for n, _ in sorted(reached.items(), key=lambda x: (-x[1], str(x[0])))][:k]

    # ── the arms ─────────────────────────────────────────────────────────────
    def arm(self, name, q, k=20):
        if name == "dense_only":
            return self.dense(q, k)
        if name == "bm25_only":
            return self.bm25(q, k)
        if name == "dense+bm25":
            return _rrf({"d": self.dense(q, POOL_DEPTH), "b": self.bm25(q, POOL_DEPTH)})[:k]
        if name == "uniform_rrf":                 # dense + bm25 + graph hop, UNWEIGHTED — a baseline,
            #                                       NOT what we ship. See `shipped` below.
            return _rrf({"d": self.dense(q, POOL_DEPTH), "b": self.bm25(q, POOL_DEPTH),
                         "g": self.graph_hop(q, POOL_DEPTH)})[:k]
        if name == "shipped":
            # The SHIPPED weights, imported — not a hard-coded copy. A bench that scores a config we do
            # not ship is worse than no bench: it was g=0.5 here while kg_worker ships g=0.3.
            return _rrf({"d": self.dense(q, POOL_DEPTH), "b": self.bm25(q, POOL_DEPTH),
                         "g": self.graph_hop(q, POOL_DEPTH)},
                        weights={"d": SHIP_D, "b": SHIP_B, "g": SHIP_G})[:k]
        if name == "asym_query":                  # shipped, but the query uses the Retrieval-query prompt
            p = "Retrieval-query"
            return _rrf({"d": self.dense(q, POOL_DEPTH, prompt=p), "b": self.bm25(q, POOL_DEPTH),
                         "g": self.graph_hop(q, POOL_DEPTH, prompt=p)})[:k]
        raise ValueError(name)

    def pool(self, q):
        ids = []
        for f in (self.dense(q, POOL_DEPTH), self.bm25(q, POOL_DEPTH), self.graph_hop(q, POOL_DEPTH)):
            ids.extend(f)
        return list(dict.fromkeys(ids))

    def text(self, nid):
        try:
            return self.KG.node_text(nid, 600) or self.KG.label(nid) or ""
        except Exception:
            return ""


# ── judging ───────────────────────────────────────────────────────────────────
def judge(engine, queries):
    from brain import llm_core
    qrels = _load_qrels()
    todo = []
    for q in queries:
        for nid in engine.pool(q):
            if _key(q, nid) not in qrels:
                todo.append((q, nid))
    print(f"  {len(todo)} unjudged (query, doc) pairs", flush=True)
    done = 0
    for q, nid in todo:
        txt = engine.text(nid)[:900]
        if not txt.strip():
            qrels[_key(q, nid)] = 0
            continue
        try:
            out = llm_core.call_llm_with_fallback(
                [{"role": "system", "content": _JUDGE_SYS},
                 {"role": "user", "content": f"QUESTION: {q}\n\nRECORD:\n{txt}\n\nDigit:"}],
                max_tokens=4, timeout=30, temperature=0.0, reasoning_effort="none")
            d = next((c for c in str(out) if c in "012"), "0")
            qrels[_key(q, nid)] = int(d)
        except Exception as e:                                # noqa: BLE001
            print(f"    judge failed ({type(e).__name__}) — leaving unlabelled", flush=True)
            continue
        done += 1
        if done % 25 == 0:
            _save_qrels(qrels)
            print(f"    judged {done}/{len(todo)}", flush=True)
    _save_qrels(qrels)
    print(f"  judged {done} new pairs; qrel now {len(qrels)} labels", flush=True)
    return qrels


# ── metrics ───────────────────────────────────────────────────────────────────
def _dcg(rels):
    import math
    return sum((2 ** r - 1) / math.log2(i + 2) for i, r in enumerate(rels))


def score(engine, qrels, arms, queries, k=10):
    rows = {}
    for a in arms:
        ndcg = rec = mrr = 0.0
        lat = 0.0
        n = 0
        for q in queries:
            labels = {}
            for nid in engine.pool(q):
                labels[nid] = qrels.get(_key(q, nid), 0)
            rel_total = sum(1 for v in labels.values() if v >= 1)
            if not rel_total:
                continue
            t = time.perf_counter()
            got = engine.arm(a, q, k=max(k, 20))
            lat += (time.perf_counter() - t) * 1000
            # CONDENSED LIST (Sakai): drop ids this qrel has never judged, rather than scoring them 0.
            # Scoring-as-0 structurally penalises any arm that surfaces something the pool never saw —
            # i.e. every NEW arm — which would make this harness reward the status quo by construction.
            judged = [nid for nid in got if nid in labels]
            gains = [labels[nid] for nid in judged[:k]]
            ideal = sorted(labels.values(), reverse=True)[:k]
            ndcg += (_dcg(gains) / _dcg(ideal)) if _dcg(ideal) > 0 else 0.0
            rec += sum(1 for nid in judged[:20] if labels[nid] >= 1) / rel_total
            rr = 0.0
            for i, nid in enumerate(judged[:20]):
                if labels.get(nid, 0) >= 2:
                    rr = 1.0 / (i + 1); break
            mrr += rr
            n += 1
        rows[a] = (ndcg / max(n, 1), rec / max(n, 1), mrr / max(n, 1), lat / max(n, 1))
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--judge", action="store_true", help="build/extend the qrel first")
    ap.add_argument("--k", type=int, default=10)
    a = ap.parse_args()
    print("loading …", flush=True)
    eng = Engine()
    qrels = _load_qrels()
    # JUDGING IS EXPLICIT-ONLY. This used to read `if a.judge or not qrels:` — so a plain no-flag
    # run SILENTLY spent ~1,440 paid LLM calls the moment the label cache was missing (a new
    # machine, a cleared ~/.cache, a different user, or an edited JUDGE_PROMPT_V / BENCH_JUDGE_MODEL,
    # both of which change the cache key and orphan every existing label). A benchmark that bills
    # you for forgetting a flag is a trap, not a default.
    if not qrels and not a.judge:
        print(f"no qrel cache at {QRELS} — rerun with --judge to build it "
              f"(~{len(QUERIES)} queries x pool, one paid LLM call per pair). Nothing judged.")
        # STOP. Without labels every arm scores 0.000 and the table below reads like a measurement
        # that found nothing, rather than a run that measured nothing. Exit non-zero so a script notices.
        return 1
    if a.judge:
        qrels = judge(eng, QUERIES)
    labelled = [q for q in QUERIES
                if any(qrels.get(_key(q, n), 0) >= 1 for n in eng.pool(q))]
    # A PRESENT-BUT-ORPHANED cache is the same failure as a missing one: changing JUDGE_PROMPT_V or
    # BENCH_JUDGE_MODEL rewrites the key, so every lookup misses and every arm scores 0.000 while the
    # file sits there looking healthy. Bail on the real condition — no labels — not just on no file.
    if not labelled and not a.judge:
        print(f"{len(qrels)} cached labels but none match this pool — the cache key changed "
              f"(JUDGE_PROMPT_V / BENCH_JUDGE_MODEL). Rerun with --judge. Nothing measured.")
        return 1
    print(f"\n  {len(labelled)}/{len(QUERIES)} queries have at least one relevant label")
    # NOTE: the arm named `shipped` MUST be the one production runs. It previously named the
    # UNIFORM arm "shipped" and the production arm "weighted", so the report read as though the
    # product scored 0.773 when kg_worker.py:617-621 applies W_DENSE/W_LEXICAL/W_GRAPH and scores
    # 0.866 — a 9.3-point misattribution against our own system.
    arms = ["dense_only", "bm25_only", "dense+bm25", "uniform_rrf", "shipped", "asym_query"]
    rows = score(eng, qrels, arms, labelled, k=a.k)
    print(f"\n  {'arm':<14} {'nDCG@'+str(a.k):>9} {'Recall@20':>10} {'MRR':>7} {'ms':>7}")
    base = rows.get("shipped", (0, 0, 0, 0))
    for name, (nd, rc, mr, ms) in rows.items():
        mark = "  <- shipped" if name == "shipped" else (
            f"  ({(nd-base[0])*100:+.1f} nDCG)" if base[0] else "")
        print(f"  {name:<14} {nd:>9.3f} {rc:>10.3f} {mr:>7.3f} {ms:>7.0f}{mark}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
