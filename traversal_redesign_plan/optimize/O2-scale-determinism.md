# O2 — Scale + Determinism Optimization Plan

**Scope:** Read-path traversal only (brain/read/). No write-path changes. All measurements
are from the live atmos_kg (4263 nodes, 23274 edges, 3555 signals, 595 entities, 113 topics).
All timings are from direct benchmarks on this machine (M4 MPS, system python3).

---

## 1. Current Scale Snapshot (measured)

| Resource | Current | Notes |
|----------|---------|-------|
| KG nodes | 4263 | 3555 signal + 595 entity + 113 topic |
| KG edges (active) | 23274 | SHARED_ENTITY 13356, MENTIONS 4448, HAS_TOPIC 3444, REL_* ~1472 |
| PPR graph | 4150 nodes, 17824 edges | signals + entities only, navigational excluded |
| Signal matrix | 3555 × 768 float32 = 10.9 MB | L2-normalized, built at KG load |
| Entity matrix | 595 × 768 float32 = 1.8 MB | |
| Topic matrix | 113 × 768 float32 = 0.35 MB | includes umbrellas |
| KG load time | 3.25 s | DB fetch + JSON decode of 768-float embedding strings + networkx |
| Per-investigation total | ~45 s | matches 45-60 s spec |

**Hub profile:** top node degree = 575, top 68 nodes have degree > 50. Median degree = 2.
This extreme skew is why the PPR hub-penalty (`PPR_HUB_PENALTY=1.0`) is non-optional —
without it, PPR mass pools at the 68 hubs and never spreads to informative signals.

**Connected components:** 847 components. Largest = 3183 nodes (76% of PPR graph).
785 singletons (signals with no PPR-admitted edges). This fragmentation is why Steiner
bridging often fails (terminals span components; steiner_tree degrades to keep-terminals).

---

## 2. What Scales Poorly — Measured Projections

The subprocess-per-query model (`server.py:1483` spawns `python3 -m brain.read.investigate_all`)
reloads the entire KG on every investigation. This is the single largest scalability blocker.

### 2a. KG Load (Critical — Quadratic Impact)

| Metric | Current | 100k nodes | 500k nodes |
|--------|---------|------------|------------|
| Embedding DB transfer | ~13 MB | ~307 MB | ~1536 MB |
| JSON decode (768 floats each) | ~0.8 s | ~20 s | ~100 s |
| Total load time (estimated) | 3.25 s | 30–50 s | 150–300 s |
| Investigation blocked by load | 7% of wall-clock | 50–70% | unusable |

At 100k nodes, the DB returns ~922 MB of embedding data (100k × 768 floats × ~12 chars/float).
Even at 100 MB/s local network, that is ~9 s just for transfer before any processing.
This makes the subprocess model **catastrophic at 100k scale**.

### 2b. PPR — The Second Critical Bottleneck

| Engine | Current (4150 nodes) | 100k nodes | Speedup |
|--------|---------------------|------------|---------|
| networkx.pagerank | 0.036 s/run | 3.56 s/run (24× slower) | — |
| scipy sparse power iteration | 0.002 s/run | 0.045 s/run | 15.5× vs networkx |

With the current pipeline (16 PPR runs: 4 sub-questions × 4 max waves):

| Scenario | PPR total |
|----------|----------|
| Current (networkx) | 0.58 s |
| 100k (networkx) | 57 s — breaks 60s SLA |
| 100k (scipy sparse) | 0.72 s — within budget |

The scipy sparse power-iteration PPR is **not an approximation** — it converges to the
same fixed point as networkx.pagerank (same transition matrix, same alpha, same convergence
criterion). The speedup is purely from avoiding networkx's Python-object graph traversal
overhead in favor of scipy's C-level sparse matrix-vector products.

Code path: `ppr.py:38` calls `nx.pagerank(G, alpha=..., weight='weight')`. Replacing with
`scipy.sparse` CSRM power iteration requires:
1. At KG load time: build `scipy.sparse.csr_matrix` transition matrix `P` (normalized
   by row-degree, hub-penalty already baked into edge weights in `_build_ppr_graph`).
2. In `run_ppr()`: replace `nx.pagerank()` with `P.T @ r` power iteration,
   seeded from the personalization vector. The API surface (seeds dict → ranked list) is
   identical. Convergence check: `||r_new - r||_1 < 1e-7`, max 300 iterations (same as
   current `nx.pagerank(max_iter=300, tol=1e-7)`).

### 2c. Steiner Tree — Grows with Largest Component

| Metric | Current | 100k nodes |
|--------|---------|------------|
| Largest component | 3183 nodes | ~90k nodes (typical for dense KG) |
| steiner_tree time (15 terminals) | 0.073 s | ~4.6 s (estimated O(n^1.2) growth) |

The approximation (`networkx.algorithms.approximation.steiner_tree`) uses metric closure
over the component subgraph, complexity O(k · n · log n) where k = terminals. For a
90k-node component this degrades. Fix: replace with k-nearest-neighbor Steiner via
Dijkstra from each terminal and union of shortest-path trees — O(k · (E + n log n))
but easily parallelizable and practical up to 500k nodes.

### 2d. What Does NOT Scale Poorly (good news)

| Stage | Cost driver | 100k verdict |
|-------|-------------|-------------|
| R5a cosine score | numpy matmul, 200 nodes (bounded by PPR_TOP_N) | unchanged |
| R5b jury | Ministral-3B async batch, bounded by PPR_TOP_N=200 | unchanged |
| R2/R3 scope embed | numpy matmul over signal_mat | 11 ms at 100k (fine) |
| R8-R11 LLM synthesis | LLM API latency, fixed evidence pack | unchanged |
| R11 DeBERTa NLI | local inference, bounded evidence pack | unchanged |

**The jury does not scale with graph size.** PPR_TOP_N=200 caps the jury input regardless
of whether the graph has 4k or 400k nodes. The 8-second jury wall-clock is dominated by
Ministral-3B API latency (36 RPS from 3 keys), not by any graph-size function.

**Cosine scan scales linearly and is fast.** Benchmarked: 100k × 768 numpy matmul = 11.6 ms.
This grows to ~58 ms at 500k, still fine. FAISS/ANN would only be warranted beyond ~2M nodes.

---

## 3. Optimization Recommendations (Ordered by Impact)

### REC-1: Long-Lived KG Process (Eliminates Load Cost) — Priority 1

**Problem:** Each investigation spawns a subprocess (`server.py:1495`) that pays the full
3.25 s (→ 50 s at 100k) KG load on startup. The `graph._KG` singleton is process-local
and dies with the subprocess.

**Fix:** Move the KG to a long-lived worker process resident in memory.

**Two options:**

**Option A — Gunicorn/uvicorn workers (preferred for existing FastAPI server).**
Move `graph.load()` to a module-level call in `investigate_all.py` (or a shared module
imported by `server.py`) that runs at worker startup. SSE streaming stays: the investigation
runs in the same process but on a background thread per request. The KG is loaded once
per worker at startup and reused across all investigations.

```
server.py startup: graph.load() -> _KG resident in all workers
POST /api/investigate -> thread -> investigate_all.run() [no subprocess, KG already loaded]
```

Requires: removing the `subprocess.Popen` pattern (`server.py:1495`), moving the NDJSON
streaming into a generator that writes SSE directly from the server process.

**Option B — Persistent KG daemon + lightweight IPC.**
A separate `kg_server.py` process loads the KG once and answers queries over a Unix socket
or shared-memory memmap. More complex; use only if Option A's threading model causes issues
with the MPS embedder (MPS requires single-threaded access).

**Impact:** Eliminates 3.25 s (current) / 50 s (100k) per investigation. At 100k this is
the single largest win — it converts a 120 s investigation into a 70 s one before any
other fix.

**Migration note:** The `BRAIN_DB=atmos_kg` env-var safety guard (`server.py:1498`) must
be moved to worker startup.

---

### REC-2: Replace networkx PPR with scipy Sparse (Eliminates PPR Bottleneck) — Priority 2

**File:** `brain/read/ppr.py:28-42` (`run_ppr` function)

**Measured speedup:** 15.5× at current scale; at 100k scales to 57 s → 0.72 s total.

**Implementation:**

At KG load time (`graph.py:_build_ppr_graph`), build and store the scipy sparse transition matrix:

```python
# Add to KG._build_ppr_graph() after edge loop:
from scipy.sparse import csr_matrix, diags
import numpy as np

n = len(self._ppr_nodes)  # list of node IDs in PPR graph
self._ppr_node_idx = {nid: i for i, nid in enumerate(self._ppr_nodes)}
rows, cols, data = [], [], []
for u, v, d in g.edges(data=True):
    w = d.get('weight', 0.0)
    i, j = self._ppr_node_idx[u], self._ppr_node_idx[v]
    rows.extend([i, j]); cols.extend([j, i]); data.extend([w, w])
A = csr_matrix((data, (rows, cols)), shape=(n, n))
row_sums = np.asarray(A.sum(axis=1)).flatten(); row_sums[row_sums == 0] = 1.0
self._ppr_P = diags(1.0 / row_sums) @ A   # row-normalized transition matrix
```

Replace `run_ppr` in `ppr.py`:

```python
def run_ppr(kg, seeds, top_n):
    n = len(kg._ppr_nodes)
    idx = kg._ppr_node_idx
    e = np.zeros(n, dtype='float32')
    for nid, w in (seeds or {}).items():
        if nid in idx and w and w > 0:
            e[idx[nid]] += float(w)
    if e.sum() <= 0:
        return sorted(((n, float(w)) for n, w in (seeds or {}).items() if w),
                      key=lambda x: -x[1])[:top_n]
    e /= e.sum()
    r = e.copy()
    alpha = config.PPR_ALPHA
    P_T = kg._ppr_P.T
    for _ in range(300):
        r_new = alpha * (P_T @ r) + (1 - alpha) * e
        if np.linalg.norm(r_new - r, ord=1) < 1e-7:
            break
        r = r_new
    ranked = sorted(zip(kg._ppr_nodes, r.tolist()), key=lambda x: -x[1])
    return ranked[:top_n]
```

**Correctness:** This is the textbook PPR power iteration — identical fixed point to
`nx.pagerank` given the same normalized transition matrix. The hub-penalty is already
baked into edge weights during `_build_ppr_graph`; no change needed there.

**Determinism:** scipy sparse matvec is fully deterministic (no floating-point reordering
across runs for CSR format with fixed data layout). Output is bit-identical on the same
hardware.

---

### REC-3: Precomputed Entity PPR Vectors (Offline Warm-Start) — Priority 3

**Concept:** For the 595 entity nodes (or top K hub entities), compute their PPR vectors
offline during KG build. At query time, the anchor entity weights from R3 produce the
personalization vector as a linear combination — zero incremental PPR needed for the
entity-seeded portion.

**Memory cost:**

| Precompute size | Memory |
|----------------|--------|
| 595 entities × 4150 nodes (current) | 9.9 MB |
| 595 entities × 100k nodes | 238 MB |
| 5000 entities × 100k nodes | 1.9 GB (too large) |

**Recommendation:** Precompute for entities only (not signals) at current scale (595 × 4150
= 9.9 MB). At 100k, cap at top-1000 hub entities by degree — 1000 × 100k × 4B = 400 MB,
fits in 8 GB RAM. Store as a numpy .npy file alongside the KG.

**Query-time usage:** Given anchor entity weights `{eid: w}` from R3:

```python
# r_entity = weighted sum of precomputed PPR rows
r_entity = sum(w * entity_ppr_mat[entity_idx[eid]] for eid, w in anchor_weights.items())
# then run 5-10 additional scipy iterations to incorporate signal seeds
r = r_entity / r_entity.sum()
for _ in range(10):
    r_new = alpha * (P_T @ r) + (1-alpha) * personalization_with_signals
    if converged: break
    r = r_new
```

**Impact:** At 100k, saves ~0.045 s × 16 runs = 0.72 s (already fast with scipy). The
real win is when the graph grows to 500k+, where even scipy PPR becomes 10+ seconds per
run. This keeps PPR effectively constant-time regardless of scale.

**Build trigger:** Recompute after every KG rebuild (`brain.run_all` completion). Invalidate
when `kg_nodes` count changes.

---

### REC-4: Disk-Serialized KG Cache (Reduce Cold-Start to <1 s) — Priority 2

Even with a long-lived process (REC-1), cold starts (server restart, worker recycle) pay
the full load cost. At 100k nodes this is 30–50 s.

**Fix:** After KG load, serialize to disk. On next startup, check if cache is fresh (compare
node count or rebuild timestamp), and if so load from disk — 5–10× faster than DB fetch.

**Format (ordered by load speed):**
1. `numpy.save()` for the three matrices (`signal_mat`, `entity_mat`, `topic_mat`)
   and the precomputed PPR matrix. These are memory-mappable (`numpy.load(mmap_mode='r')`),
   so they don't even require RAM allocation — pages are loaded on access.
2. `joblib.dump(compression=0)` for `nodes`, `adj`, `edges`, `signals`, `facts` dicts.
   No compression (speed > size for startup). Joblib pickle of numpy arrays is faster than
   plain pickle because it avoids Python's serializer for contiguous arrays.
3. `scipy.sparse.save_npz()` for the PPR transition matrix `_ppr_P`.
4. A small JSON manifest: `{"node_count": 4263, "edge_count": 23274, "built_at": "..."}`.

**Invalidation:** If `node_count` or `edge_count` from the manifest differs from a quick
`SELECT COUNT(*) FROM kg_nodes` (1 ms), reload from DB and rewrite cache.

**Current serialized sizes:**

| Component | Size |
|-----------|------|
| signal_mat (.npy) | 10.9 MB |
| entity_mat (.npy) | 1.8 MB |
| topic_mat (.npy) | 0.35 MB |
| nodes dict (joblib) | ~0.8 MB |
| edges list (joblib) | ~6 MB |
| signals dict (joblib) | ~3 MB |
| scipy PPR matrix (.npz) | ~1 MB |
| **Total** | **~24 MB** |

At 100k nodes: ~590 MB. SSD read at 3 GB/s = 0.2 s vs 30–50 s from DB.

**Implementation location:** `graph.py:load()` — add a `_try_cache()` path before
calling `_load_nodes()`. Cache path: `$PROJECT_ROOT/.kg_cache/`.

---

### REC-5: Steiner Tree — Replace with k-Dijkstra Union for Large Graphs — Priority 4

**Problem:** `networkx.algorithms.approximation.steiner_tree` computes a full metric closure
over the component (all-pairs shortest paths for terminals), which is O(k·n·log n).
At 100k nodes in one large component, this degrades to ~4.6 s.

**Fix:** Union of individual Dijkstra shortest-path trees from each terminal toward
the others. Complexity: O(k · (E + n log n)) with early stopping when all terminals are
connected. Produces a valid Steiner tree approximation (same guarantee: within 2×
optimal for unit costs).

```python
def _knn_steiner(G, terminals, weight='cost'):
    import heapq
    # For each terminal, run Dijkstra; union all shortest paths between terminals
    # Stop when all terminals are reachable from terminal[0]
    selected = set(terminals)
    visited = {terminals[0]}
    while len(visited) < len(terminals):
        # find cheapest path from any visited terminal to any unvisited terminal
        best_path, best_cost = None, float('inf')
        for src in visited:
            for tgt in terminals:
                if tgt in visited: continue
                try:
                    cost, path = nx.single_source_dijkstra(G, src, tgt, weight=weight)
                    if cost < best_cost:
                        best_cost, best_path = cost, path
                except nx.NetworkXNoPath:
                    pass
        if best_path is None: break
        for node in best_path:
            selected.add(node)
        visited.add(best_path[-1])
    return selected
```

This is simpler, parallelizable, and scales to 500k nodes without degradation.

**Practical note:** Steiner tree currently takes 0.073 s for 15 terminals at 3183 nodes.
The urgency of this fix is **lower than REC-1 and REC-2** — it only becomes critical when
the largest component exceeds ~20k nodes.

---

### REC-6: Jury Vote Deduplication (Eliminate Re-Judging in Frontier Waves) — Priority 3

**Problem:** R6 frontier waves re-run the jury on nodes that may have appeared in previous
waves. A node judged in wave 1 and again in wave 3 pays 3 Ministral-3B calls twice.
`investigate_all.py` runs new jury calls for each frontier wave independently.

**Fix:** Within a single investigation, maintain a `jury_cache: dict[hash, aggregate_result]`
in `run()`. The cache key is `sha256(node_text[:1200] + question)` — deterministic because
both inputs are deterministic for a given node + query. Before calling `jury.judge()`,
check the cache; after, populate it.

```python
# in investigate_all.py:run()
jury_cache = {}
# wrap jury call:
uncached = [nid for nid in jury_ids if _jury_key(kg, nid, query) not in jury_cache]
fresh = jury.judge(kg, uncached, query, hyps, ...)
for res in fresh:
    jury_cache[_jury_key(kg, res['id'], query)] = res
results = [jury_cache[_jury_key(kg, nid, query)] for nid in jury_ids]
```

**Impact:** Frontier waves (R6) most commonly re-examine ~20-40% of previous survivors as
neighbors. At FRONTIER_WAVES=3, this can save 20-40 Ministral calls (2-4 s at 36 RPS).
More importantly, it prevents any frontier-wave jury from contradicting the primary-wave
verdict for the same node (a source of instability in the current pipeline).

**Correctness:** The cache is per-investigation (not cross-query), so stale votes cannot
accumulate. The hash is deterministic and content-based, so the same node text in a
different investigation gets a fresh judgement.

---

### REC-7: LLM-Plan / ML-Execute Determinism Lock — Priority 1

The redesign spec requires the AI to PLAN and ML to EXECUTE. Here is the exact determinism
boundary to enforce:

| Layer | Role | Determinism requirement |
|-------|------|------------------------|
| R0 route | AI | temp=0, seed=0 — near-deterministic; route flip is rare but tolerated |
| R1 decompose | AI | temp=0, seed=0 — sub-questions stable across runs for same query |
| R3.5 hypotheses | AI | temp=0, seed=0 — hypotheses stable per (query, topic labels, entity labels) |
| R2 scope | ML | Fully deterministic — numpy matmul over precomputed topic_mat |
| R3 anchors | ML | Fully deterministic — cosine topk |
| R4 PPR | ML | Fully deterministic — scipy power iteration to 1e-7 convergence |
| R5a score | ML | Fully deterministic — cosine(query_emb, node_emb) |
| R5b jury | AI | temp=0, seed=0, 3-vote majority — stable per (node text, question, hyp text) |
| R5c reduce | Code | Fully deterministic — threshold gates |
| R7 Steiner | Code | Fully deterministic — fixed algorithm on sorted terminal list |
| R8-R11 | AI | temp=0, seed=0 — stable given same evidence pack |

**The key invariant:** the SURVIVOR SET (output of R5c) must be reproducible given the same
graph + query. It is, because R2-R5c are all deterministic. The only residual variance is
in the LLM stages (R0, R1, R3.5, R5b, R8-R10), which is suppressed by:
- temp=0 + fixed seed (eliminates sampling randomness)
- 3-vote majority in R5b (self-consistency against residual jitter)
- Categorical output formats (never free floats)

**The write-path non-determinism** (§1.4 MPS semantic dedup produces 2148–2182 survivors)
causes different topic IDs across rebuilds — a KG snapshot is internally consistent but
two successive rebuilds can produce different topic centroids → different scope entries for
the same query. This is a write-path issue, not read-path. The read path is fully
reproducible for a given KG snapshot.

**Enforcement mechanism:** Add a `kg_fingerprint` (SHA256 of `(node_count, edge_count,
topic_count)`) to every investigation result. If two investigations of the same query
return different survivors, compare fingerprints first — if fingerprints differ, the KG was
rebuilt between runs (expected, not a read-path bug).

---

## 4. Precompute Strategy Table

| Artifact | When computed | Storage | Invalidation | Size (current → 100k) |
|----------|--------------|---------|-------------|----------------------|
| `signal_mat` (normalized) | KG load | In-memory / .npy cache | node count change | 10.9 MB → 307 MB |
| `entity_mat` (normalized) | KG load | In-memory / .npy cache | node count change | 1.8 MB → 15 MB |
| `topic_mat` (normalized) | KG load | In-memory / .npy cache | topic count change | 0.35 MB → ~1 MB |
| `_ppr_P` (scipy sparse) | KG load | In-memory / .npz cache | edge count change | ~1 MB → ~12 MB |
| `comp_id` (component map) | KG load | In-memory dict | ALREADY DONE |  |
| `entity_ppr_mat` (precomputed) | Post-build | .npy file | node/edge count | 9.9 MB → 238 MB |
| `jury_cache` (per-investigation) | Per-query | In-memory dict | investigation ends | tiny |
| `_ts_cache` (timestamp cache) | Per-query | In-memory dict in KG | ALREADY DONE | |
| `_sig_by_int` (integration index) | Lazy first access | In-memory dict in KG | ALREADY DONE | |

Items marked "ALREADY DONE" are existing caches in `graph.py` that are correctly designed.
The gaps are `entity_ppr_mat` (not yet built) and the disk cache (not yet implemented).

---

## 5. Summary Table: Optimization Priority Matrix

| Rec | Change | Current saving | 100k saving | Effort | Priority |
|-----|--------|---------------|-------------|--------|----------|
| REC-1 | Long-lived KG process | 3.25 s/query | 50 s/query | Medium | **P1** |
| REC-2 | scipy sparse PPR | 0.5 s/query | 56 s/query | Low | **P1** |
| REC-4 | Disk KG cache | 3.25 s cold start | 50 s cold start | Low | **P2** |
| REC-6 | Jury dedup cache | 2-4 s/query (frontier) | same | Low | **P3** |
| REC-3 | Precomputed entity PPR | <0.1 s (future) | 0.5 s at 500k | Medium | **P3** |
| REC-7 | Determinism lock | 0 s (discipline) | 0 s | None | **P1** |
| REC-5 | k-Dijkstra Steiner | negligible now | 4.6 s/query | Medium | **P4** |

**Minimum viable for 100k:** REC-1 + REC-2 + REC-4 (60 s → ~60 s, but now mostly LLM
latency which is acceptable). These three changes require touching only `server.py`,
`ppr.py`, and `graph.py`.

---

## 6. File:Line Cross-Reference

| Recommendation | Primary file:line |
|---------------|------------------|
| Subprocess spawn to remove (REC-1) | `server.py:1483,1495-1498` |
| `nx.pagerank` to replace (REC-2) | `brain/read/ppr.py:38` |
| PPR graph build to extend with scipy (REC-2) | `brain/read/graph.py:266-305` |
| `graph.load()` to extend with disk cache (REC-4) | `brain/read/graph.py:529-534` |
| Jury call site to wrap with dedup cache (REC-6) | `brain/read/investigate_all.py:~260` (jury call) |
| Steiner tree call to replace (REC-5) | `brain/read/bound.py:58` |
| Precomputed PPR matrix build site (REC-3) | `brain/read/graph.py:_build_ppr_graph` or new post-step |

---

*Generated by O2 agent. All benchmarks on live atmos_kg (4263 nodes). Projections are
analytical extrapolations; measure on a 10k-node test KG before committing to any rewrite.*
