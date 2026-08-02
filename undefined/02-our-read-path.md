# 02 — OUR READ PATH, MAPPED EXACTLY

**Scope**: everything between "a question arrives" and "evidence is handed to a model," as it exists in
this repo on branch `cleanup/2026-08-deadcode`, 2026-08-02. This is the baseline a billion-node redesign
must beat.

**Provenance rule used throughout**: every number is labelled as one of

- **[MEASURED-HERE]** — I measured it this session, on this machine, against real artifacts on disk.
- **[MEASURED-CODE]** — a number recorded in a code comment or CLAUDE.md by whoever measured it. I did
  not re-run it. Treat as the author's measurement, not mine.
- **[DERIVED]** — arithmetic I did from a [MEASURED-HERE] number. The input is real; the extrapolation
  is arithmetic, not an observation.
- **unmeasured** — nobody has a number. Said plainly rather than guessed.

---

## 0. Current scale, measured from the live index artifacts

I read the persisted index files rather than trusting the docstrings. [MEASURED-HERE]

```
~/.cache/atmos_kg/ann/atmos_kg/
  meta.json    sig = "n22607-d768-v2"       1,500,567 B    66.4 B/node
  vecs.npy     (22607, 768) float32        69,448,704 B  3,072.0 B/node
  hnsw.bin     M=24, ef_c=180              74,252,756 B  3,284.5 B/node
  adj.npz      21,541 × 21,541, 114,922 nnz   282,896 B on disk (compressed)
  adj.json     sig = "21541-90171-12959"      861,680 B
~/.cache/atmos_kg/bm25/atmos_kg/22607-111047-13553/
  data.csc.index.npy      1,385,684 B   (346,421 postings, float32)
  indices.csc.index.npy   1,385,684 B
  indptr.csc.index.npy      350,048 B   (≈87,511 vocab terms)
  vocab.index.json          866,633 B
  ids.json                  904,360 B
  → ~4.9 MB total, ~217 B/node
~/.cache/atmos_kg/kg_atmos_kg_v2.pkl   188,908,702 B   (the WHOLE-graph pickle snapshot)
```

**Node-type mix inside the ANN index** [MEASURED-HERE]:
`signal 13,492 · entity 8,954 · topic 140 · umbrella 21` = **22,607 embedded nodes**.

**Graph signature at BM25 build time**: `22607-111047-13553` → 22,607 nodes / **111,047 active edges** /
13,553 signals. The CSR adjacency cache on disk is one generation older
(`21541-90171-12959`) — that is the edge-aware invalidation working as designed
(`kgstore.py:172-193`), not a bug.

**CSR resident cost** [MEASURED-HERE]: `data 459,688 + indices 459,688 + indptr 86,168 = 1,005,544 B`
≈ **1.0 MB** for 114,922 nnz → **8.75 B/nnz**. (The docstring at `lazykg.py:19` says "~7 MB"; the
real number today is 1.0 MB.)

**Whole-graph RSS**: 467 MB at 12,956 signals [MEASURED-CODE, `kgstore.py:7`]. The on-disk pickle is
188.9 MB [MEASURED-HERE]; unpickled RSS is larger (Python dicts + networkx) and I did not measure it.

---

## 1. The retrieval pipeline, as code

There are **three distinct retrieval systems** in this repo, not one. They do not share a retriever, a
fusion function, or a set of weights. This is the single most important structural fact about the read
path.

| # | System | Entry point | Substrate | Fusion |
|---|---|---|---|---|
| A | **Fast lane** (`graph_search`) | `kg_worker.py:470` | whole `graph.KG` in RAM | weighted RRF, K=60, d=1.0/b=0.8/g=0.3 |
| B | **Agentic investigator** (R0–R11 belt) | `agentic/controller.py:281` | `KGStore` + `LazyKG` (bounded) | unweighted RRF, k=60 |
| C | **rag/ engine** (documents/conversations) | `rag/engine.py:139` | a per-document `Corpus` object | weighted RRF, K=60, d=1.0/s=0.8 |

Plus a fourth, legacy path (`ppr.py::ppr_recall` → `_hybrid_fuse`) with its **own** RRF weights, still
reachable from `investigate_all.py:558`.

### 1A. The fast lane — `kg_worker._h_graph_search` (`kg_worker.py:470-663`)

Three legs, fused. This is the "gear one" documented in CLAUDE.md §0bf.

**Leg 1 — MEANING** (`kg_worker.py:509-537`)
```python
for nid, n in nodes.items():          # :518  ← EVERY node in the graph, EVERY call
    e = n.get("emb"); ...
    ids.append(nid); mat.append(e)
M = np.asarray(mat, dtype="float32")  # :527  ← a fresh (N,768) copy, EVERY call
nrm = np.linalg.norm(M, axis=1, keepdims=True)
sims = (M / nrm) @ qv                 # :530  ← a SECOND (N,768) allocation
sim_of = dict(zip(ids, sims.tolist()))# :533  ← a Python dict of N floats, EVERY call
top = np.argsort(-sims)[:max(k*4, 60)]# :534  ← full O(N log N) sort, not argpartition
```
No ANN, no HNSW, no index. It is a full brute-force matmul with **two full-corpus array allocations
and one N-entry Python dict per query**. `KGStore`'s HNSW index exists but the fast lane does not use it.

**Leg 2 — LITERAL** (`kg_worker.py:539-553`) → `sparse_index.SparseIndex.search` — real BM25
(`bm25s`, k1=1.2, b=0.75, `sparse_index.py:42-43`) over `kg.node_text(nid, 4000)`, i.e. the **full**
record text, not the 120-char label. Pulled top `max(k*4, 60)`.

**Leg 3 — GRAPH** (`kg_worker.py:555-600`) — one hop out from `dense[:6] + lex[:4]` seeds. Edge weight
is **query-conditioned** (QAFD-RAG form):
```
prior = EDGE_TRUST[et] * confidence * (0.75 + 0.25*edge_score)
w     = prior * (GRAPH_ALPHA + GRAPH_BETA * (sim(seed,q) + sim(nbr,q)))
        GRAPH_ALPHA=1.0, GRAPH_BETA=0.25, fanout GRAPH_FANOUT=25, pool max(k*2, 60)
```

**Fusion** (`kg_worker.py:602-626`): weighted RRF, `K = 60.0`, `score += w / (K + rank + 1)`, tie-broken
`(-score, str(node_id))`.

Weights (`kg_worker.py:130-132`), from a 36-point sweep against 757 independently-LLM-judged labels over
12 queries [MEASURED-CODE, `kg_worker.py:604-616`]:

| weights | nDCG@10 |
|---|---|
| d=1.0 b=0.8 **g=0.3** ← shipped | **0.866** |
| d=1.0 b=0.8 g=0.2 | 0.865 |
| d=1.0 b=0.4 g=0.0 | 0.858 |
| d=1.0 b=1.0 g=1.0 (uniform) | 0.773 |
| d=1.0 b=0.0 g=1.0 | 0.698 (worst) |
| dense alone | 0.811 |

**Uniform RRF was worse than plain dense search.** The three worst configurations in the sweep all had
g=1.0.

**Caps**: `limit` clamped to `[1, 40]` (`kg_worker.py:499`); dense pool `max(k*4,60)`; lexical pool
`max(k*4,60)`; graph pool `max(k*2,60)`; fanout 25/seed.

**Latency** [MEASURED-CODE]: dense matmul 0.75 ms @13.5k nodes, 2.65 ms @50k (`kg_worker.py:479-480`);
whole call 60–70 ms p50, 31 ms on a later measurement (CLAUDE.md §0bf/§0bh).

### 1B. The agentic investigator — `KGStore` (`agentic/kgstore.py`)

This is the only part of the codebase written *for* scale, and its docstring says so
(`kgstore.py:1-42`).

- **`semantic(query_vec, k=200, node_type, integrations, streams, ids)`** — `kgstore.py:300-351`.
  hnswlib `knn_query` with `ef = max(96, min(n, k*4))`. Filters are pushed **into** the index via the
  hnswlib `filter=` callable (`_ok`, `:320-329`) so a filtered search still returns k. `ids=` restricts
  to an explicit set inside the index — added because "global top-3k then intersect" returned zero
  inside a scope. Brute-force fallback at `:342-351` when hnswlib is absent.
- **`lexical(terms, k=200, ...)`** — `kgstore.py:353-407`. Server-side `label.toLowerCase() LIKE`,
  ≤6 terms, all filter values bound parameters. Score is `hits/len(terms)` — **a coverage fraction, not
  a ranking function**. 53–160 ms [MEASURED-CODE, `:357`]. (`sparse_index` BM25 is *not* wired into
  this leg — only into the fast lane and rag/.)
- **`expand(node_ids, edge_types, cap=6000)`** — `kgstore.py:410-494`. Neighbours of a whole frontier in
  **one** query per 300-id chunk. ~61 ms per 2000 edges [MEASURED-CODE, `:411`]. Carries the real
  `edge_type` **and** `score` (both used to be dropped — that bug silently discarded all 44,006
  `TOPIC_AFFINITY` edges against a 0.28 floor, `:451-456`). Adjacency sorted on the total order
  `(-weight, str(id))` for run-to-run stability (`:489-493`).
- **`fetch_nodes` / `fetch_signal_text`** — `kgstore.py:700-740`. 300/200-id chunks, text capped at
  `TEXT_CAP=1200` chars. Text is fetched only for the **surviving** set, never the candidate pool.

**Fusion in this lane** (`agentic/tools.py:572-578`) is **UNWEIGHTED** RRF, k=60:
```python
scores[nid] += 1.0 / (k + rank + 1)     # every list weighted 1.0
```
i.e. the agentic `search_kg` uses exactly the uniform fusion the fast lane's own sweep measured at
0.773 vs 0.811 for dense alone. **The measured weight fix was never propagated to this lane.**

`search_kg` pool sizes come from `tiers.py` (`agentic/tiers.py:70-110`): `narrow 60 · normal 200 ·
wide 400 · exhaustive 800`, widened to `min(k*3, 2000)` when a post-filter is present
(`tools.py:1358`).

### 1C. What is resident in RAM vs fetched

| | Fast lane (`kg_worker`) | Agentic (`KGStore`/`LazyKG`) |
|---|---|---|
| node metadata | **ALL** (`graph.KG.nodes`) | id/type/integration/stream arrays only; rows on demand |
| node embeddings | **ALL** as Python-dict `emb` values | hnsw.bin in RAM + `vecs.npy` mmap'd |
| edges | **ALL** (`graph.KG.edges` + `adj`) | `_adj_cache` for touched nodes; CSR when built |
| signal text + structured_fields | **ALL** (`graph.KG.signals`) | fetched per surviving id, capped 1200 chars |
| facts | **ALL** | fetched per hydrated id, `LIMIT 4000` per 200-id chunk |
| networkx graph | **ALL** (`_build_ppr_graph`) | induced over hydrated nodes only (`lazykg.py:382-396`) |
| BM25 | **ALL** (built over `kg.nodes.items()`) | not used |

**The resident worker that serves the fast lane runs the FULL load** — `kg_worker.py:778-779`
`KG = graph.KG(); KG.load()`. So the "scale-free" `KGStore` and the "load everything" `graph.KG` are
both live in production, in different processes.

### 1D. Documented latencies

| operation | number | source |
|---|---|---|
| `graph.KG.load()` @12,956 signals | 467 MB RSS / 1.0 s | [MEASURED-CODE] `kgstore.py:7-10` |
| same, from pickle snapshot | ~0.2 s (vs ~3.5 s rebuild) | [MEASURED-CODE] `graph.py:586-589` |
| bounded SQL pull | 53 ms @200 rows, 160 ms @5000 | [MEASURED-CODE] `kgstore.py:17-18` |
| batched edge expansion | 61 ms @2000 edges | [MEASURED-CODE] `kgstore.py:411` |
| bulk embedding fetch (why it's banned) | 500→392 ms/3.8 MB · 2,000→1,586 ms/15.3 MB · 5,000→3,195 ms/38.3 MB | [MEASURED-CODE] `kgstore.py:22-23` |
| dense matmul in fast lane | 0.75 ms @13.5k, 2.65 ms @50k | [MEASURED-CODE] `kg_worker.py:479-480` |
| whole `graph_search` | 60–70 ms p50 (also reported 31 ms) | [MEASURED-CODE] CLAUDE.md §0bf/§0bh |
| BM25 build | 2.6 s @22,607 nodes | [MEASURED-CODE] `kg_worker.py:796` |
| `local_ppr`, 24 seeds | **239 s** | [MEASURED-CODE] `probe.py:286` |
| `ppr` (exact, cached CSR) | "well under a second" | [MEASURED-CODE] `probe.py:287-288` |
| CSR adjacency build | **71 s** on a contended DB | [MEASURED-CODE] `probe.py:291` |
| `evidence_tools.field_index()` | 33.5 s warm / 127 s cold / 219–233 s (later) | [MEASURED-CODE] `controller.py:1702`, `probe.py:449`, CLAUDE.md §0bc |
| field_index after persistence | cold 35.1 s → fresh process **0.58 s** | [MEASURED-CODE] CLAUDE.md §0bc |
| `coverage` / `connect` / `contrast` / `describe_data` | 8.4 s / 3.1 s / 4.7 s / 1.4 s | [MEASURED-CODE] CLAUDE.md §0ba |
| full R0–R11 investigation | ~450 s (446.9 s on one live run) | [MEASURED-CODE] CLAUDE.md §0ba/§0bf |
| retrieval share of that | ~5–10 s | [MEASURED-CODE] `kg_worker.py:474-475` |

---

## 2. The ANN index

### Parameters (`kgstore.py:65-79`)

```
ANN_M            = 24      KGSTORE_ANN_M       (HNSW graph degree)
ANN_EF_CONSTRUCT = 180     KGSTORE_ANN_EF_C
ANN_EF_SEARCH    = 96      KGSTORE_ANN_EF_S    (raised per-query to max(96, min(n, k*4)))
ANN_BUILD_PAGE   = 1500    KGSTORE_ANN_PAGE    (rows per build page)
ANN_SCHEMA       = 2                            (bump to invalidate every cache)
space            = "cosine"
random_seed      = 100     (hardcoded, kgstore.py:282 — deliberate determinism)
```

### Build (`kgstore.py:237-297`)

Streams `kg_nodes` in `SKIP/LIMIT` pages of 1,500 ordered by `node_id`, parses each JSON-string
embedding (`_parse_vec`, `:98-117`), L2-normalizes, accumulates **the entire corpus in Python lists**
(`ids, vecs, types, integs, streams`), then one `idx.add_items(mat, arange(len(ids)))` and
`np.save(vec_p, mat)`.

Persisted as three files: `hnsw.bin`, `vecs.npy`, `meta.json` (`_index_paths`, `:196-199`).

### Load / paging (`kgstore.py:214-235`)

```python
self._mat = np.load(vec_p, mmap_mode="r")            # :225  mmap'd  ✅
idx.load_index(bin_p, max_elements=len(self._ids))   # :228  FULLY IN RAM  ❌
```
The docstring calls the index "memory-mapped-ish" (`:131`). **Only the float32 sidecar is mmap'd. The
HNSW graph itself is loaded whole into RAM** — hnswlib has no mmap mode for the index. And the
brute-force fallback at `:344` does `np.asarray(self._mat) @ q`, which **materializes the entire mmap**
back into RAM, defeating the mmap in exactly the degraded case where memory matters most.

### Signature / invalidation (`kgstore.py:172-193`) — a real, well-earned fix

Two separate signatures, because they depend on different things:
- `signature()` = `{nodes}-{edges}-{signals}-v{ANN_SCHEMA}` → used for the CSR adjacency and for
  external caches (hypotheses etc.).
- `ann_signature()` = `n{nodes}-d{dim}-v{ANN_SCHEMA}` → **nodes only**. The docstring records the bug:
  keying the vector index on the whole-KG signature meant a **single edge write** (`…-65491-…` →
  `…-65492-…`) discarded a valid 70 MB index and forced a 47–100 s rebuild, on essentially every run.

### Measured RAM at current scale [MEASURED-HERE]

| component | bytes | per node |
|---|---|---|
| hnsw.bin (resident) | 74,252,756 | 3,284.5 |
| vecs.npy (mmap, resident if touched) | 69,448,704 | 3,072.0 |
| meta.json → `_ids` list + `_pos` dict + 3 meta lists | 1.50 MB on disk | 66.4 B/node on disk |
| CSR adjacency | 1,005,544 | ~44 B/node (8.75 B/nnz) |
| BM25 (separate process) | ~4.9 MB | ~217 |

The 3,284.5 B/element decomposes as 3,072 B of float32 vector + **212.5 B of HNSW graph links**
(M=24 → maxM0=48 → 48×4 + 4 + 8 label = 204 B at level 0, plus upper layers). That 212.5 B does **not**
compress with the vectors — it is the graph, and it is the number that kills a graph ANN at 10^9.

### Honest extrapolation

All rows [DERIVED] from the per-node bytes measured above. Assumes the same 768-d float32 corpus and
the same ~4.9 edges/node density (111,047 / 22,607).

**As built today (hnswlib, float32, single process, no sharding):**

| | 22,607 (today) | 10^8 | 3×10^9 |
|---|---|---|---|
| raw vectors, float32 | 66 MiB | **307 GB** | **9.22 TB** |
| hnswlib index (RAM) | 71 MiB | **328 GB** | **9.85 TB** |
| — of which graph links only | 4.8 MiB | 21 GB | **638 GB** |
| `_ids` list + `_pos` dict (Python) † | ~4 MB | **~19 GB** | **~579 GB** |
| CSR adjacency ‡ | 1.0 MB | ~8.7 GB | **~378 GB** |
| BM25 sparse index | 4.9 MB | ~21.6 GB | **~649 GB** |
| whole-graph pickle (`graph.KG`) | 189 MB | **~835 GB** | **~25 TB** |

† A 36-char uuid `str` is ~85 B in CPython plus 8 B of list pointer, and a dict entry is ~100 B →
~193 B/node. At 3×10^9 the Python list *object headers alone* are 24 GB before any string content.
This is a pure-Python data structure with no alternative in the current code.
‡ At 3×10^9 nodes the CSR **indices dtype must be int64** — node ids exceed 2^31 — so 12 B/nnz not 8.

**With compression (none of which hnswlib supports — this requires FAISS / DiskANN / ScaNN / SPANN):**

| codec | B/vector | 10^8 | 3×10^9 |
|---|---|---|---|
| float32 768-d (today) | 3,072 | 307 GB | 9.22 TB |
| SQ8 (int8/dim), 4× | 768 | 76.8 GB | 2.30 TB |
| PQ m=96×8bit, 32× | 96 | 9.6 GB | 288 GB |
| PQ m=64×8bit, 48× | 64 | 6.4 GB | 192 GB |
| binary (1 bit/dim), 32× | 96 | 9.6 GB | 288 GB |
| Matryoshka-256 + binary, 96× | 32 | 3.2 GB | **96 GB** |

EmbeddingGemma is a Matryoshka model (768/512/256/128), so dimension truncation is available **without
re-embedding the corpus** — a real lever this repo already owns. **The accuracy cost of any of these on
this corpus is unmeasured.** Do not assume it is free: the repo has already measured one
textbook-correct embedding change (`Retrieval-query` prompt) as **−9.6 nDCG** here (CLAUDE.md §0bh).

**The load-bearing conclusion**: even at PQ-64, a *graph* index still needs its 212.5 B/node of links →
638 GB at 3×10^9, so a flat in-RAM HNSW is out regardless of vector compression. 3×10^9 needs either a
disk-resident graph (DiskANN/SPANN) or an IVF/clustering index with no per-vector graph, plus sharding
that `kgstore.py` has no concept of.

---

## 3. PPR

Three separate implementations, in three different files, with different algorithms.

### 3a. `KGStore.local_ppr` — Andersen-Chung-Lang local push (`kgstore.py:521-581`)

```
PPR_ALPHA     = 0.15    KGSTORE_PPR_ALPHA   (teleport)
PPR_EPS       = 1e-5    KGSTORE_PPR_EPS     (tolerance)
PPR_MAX_WAVES = 6       KGSTORE_PPR_WAVES   (round-trip cap)
PPR_MAX_TOUCH = 20000   KGSTORE_PPR_TOUCH   (hard node-touch ceiling)
```

Algorithm: residual `r`, mass `p`; per wave, `active = [u for u in r if r[u] > 0]`, **one batched
`store.expand(active)`** (`:549`), then push `alpha*r[u]` to `p[u]` and spread `(1-alpha)*r[u]` across
neighbours proportional to edge-trust weight. Push condition `r[u] >= eps * max(deg, 1)`. Residual
settled at `:572-574`. Hub penalty `p[u] /= (1 + ln(deg))` at `:575-579`. Final sort on the total order
`(-mass, str(id))`.

**Cost of a wave = exactly one batched SQL round-trip per 300 uncached ids** (`expand` chunks at
`kgstore.py:432`), with `LIMIT EXPAND_EDGE_CAP=6000` per chunk. So a wave over a 3,000-node frontier is
10 queries returning up to 60,000 edge rows.

**Measured: 239 s on 24 seeds** [MEASURED-CODE, `probe.py:286`]. The docstring's claim that work is
"O(1/(alpha·eps)) — INDEPENDENT of |V|" is *asymptotically* true and *operationally* misleading:
1/(0.15 × 1e-5) = **666,667 push operations**, and the frontier crossing a batched DB round-trip every
wave is what makes it 239 s rather than milliseconds. `probe.py:287-295` says this plainly and routes
around it.

### 3b. `KGStore.ppr` — exact power iteration on CSR (`kgstore.py:668-697`)

```python
s = np.zeros(n, dtype="float32"); s[idx] = 1.0/len(idx)
for _ in range(max_iter=100):
    nxt = a*s + (1-a) * (A.T @ (p / rs))
    if abs(nxt - p).sum() < tol(1e-6): break
p = p / (1 + log1p(max(deg-1, 0)))          # hub penalty
```
Dense length-N float32 vectors, `A.T` on a CSR (a transpose materialization per iteration unless scipy
elides it), 100 iterations max, `argpartition` for top-n. Falls back to `local_ppr` when scipy or the
adjacency is unavailable (`:674-679`).

`ensure_adjacency` (`kgstore.py:590-666`) pages **every active edge** in `LIMIT 20000` chunks into one
Python list `rows_all`, builds COO → CSR, `sum_duplicates()`, persists `adj.npz` + `adj.json`.
**Measured: 71 s** [MEASURED-CODE, `probe.py:291`].

The research correction at `kgstore.py:584-589` is worth preserving: the legacy "8.1 s/call at 500k"
figure was a **networkx** artifact, not an inherent PPR cost — HippoRAG-2/SPRIG measure exact sparse PPR
at 77–128 ms on a 335,477-node / 592,345-edge graph.

### 3c. `ppr.run_ppr` — `nx.pagerank` over the whole graph (`ppr.py:176-190`)

```python
pr = nx.pagerank(G, alpha=config.PPR_ALPHA, personalization=pers,
                 weight="weight", max_iter=300, tol=1.0e-7)
```
`G = kg.g` is the **full** networkx graph built at load. Pure Python, 300 iterations. Still live via
`investigate_all.py:558`.

### 3d. The tier mapping (`agentic/tiers.py:139-149`)

| depth | alpha | top_n | documented cost |
|---|---|---|---|
| "1" | 0.30 | 80 | shallow, ~15–25 ms |
| "2" (default) | 0.15 | 200 | ~15–50 ms |
| "3" | 0.07 | 400 | ~30–90 ms |

Those millisecond figures are the **exact-CSR** path. The `local_ppr` path is selected whenever an
`edge_types` filter is requested (`tools.py:1520-1524`) — and that path measured 239 s. **The tier's
advertised cost and the code's actual branch disagree by four orders of magnitude.**

### 3e. Coverage's PPR choice (`probe.py:285-305`) — the right call, recorded

`coverage` uses the CSR `ppr` **only if `store._adj` is already resident**, else a deliberately shallow
`local_ppr(max_waves=2, max_touch=4000)`, because "a coverage check must never be the call that pays a
one-time index build." And it states why the degradation is safe: a smaller capture set can only make
the recall estimate **more conservative**, never wrong.

---

## 4. The `rag/` engine

A separate retrieval stack for **documents and conversations** (LongMemEval / LoCoMo / BEAM /
LongBench), not for the KG. Built 2026-07-31, CLAUDE.md §0bn.

### Unit model (`rag/corpus.py:144-215`)

`Unit(uid, ordinal, text, block, speaker, ts, meta)` — `__slots__`-ed. **The ordinal is load-bearing**:
supersession, ordering and contradiction are all statements about the arrow of time, and a retriever
that returns an unordered set has thrown the answer away before the model sees it (`corpus.py:14-17`).

`UNIT_CHARS = 500` (`corpus.py:44`). This is **the largest single lever measured in the whole work**
[MEASURED-CODE, `corpus.py:35-43`], LongBench v2, 60 items, engine held fixed:

```
 500 chars (~125 tok) -> 61.7%
1200 chars (~300 tok) -> 56.9%
2000 chars (~500 tok) -> 45.5%
```

### Three indexes (`rag/corpus.py:225-249`)

1. **dense** — EmbeddingGemma (or a Fireworks remote model via `RAG_EMBED_MODEL`), batched at
   `EMBED_BATCH=16`, L2-normalized, stored as one `(N, D)` float32 `_mat`.
2. **sparse** — `sparse_index.SparseIndex` (bm25s).
3. **postings** — `{token: [ordinal, ...]}`, built with `surface_tokens` (word + identifier parts +
   crude stem). Supports an **uncapped, order-preserving scan**. This is the leg the KG path does not
   have, and it is the one that fixed event_ordering.

### Planner intents (`rag/planner.py:32-43`)

`point · enumerate · order · update · contradict · summarize · standing · multihop`.
`EXHAUSTIVE = {enumerate, order, update, contradict, standing}`.
One cheap LLM call (`reasoning_effort="none"`, `temperature=0`, `seed=7`, `max_tokens=1200`) returning
`{intent, anchors, subqueries, attribute, reason}`; a regex fallback (`_fallback`, `:95-114`) that
defaults conservatively to `point`.

The premise, with the numbers that earned it [MEASURED-CODE, `planner.py:5-15`] — BEAM-1M evidence
recall under one fixed top-30 hybrid:

```
information_extraction   44.4%   (top-k is the right tool)
knowledge_update         81.8%   (right tool, wrong FRAMING downstream)
contradiction_resolution 58.9%   (same)
event_ordering            3.0%   (WRONG TOOL)
instruction_following    12.5%   (WRONG TOOL)
summarization            18.8%   (WRONG TOOL)
```

### Retrievers (`rag/retrieve.py`)

- **`rank`** (`:65-76`) — weighted RRF, `W_DENSE=1.0`, `W_SPARSE=0.8`, `K_RRF=60`,
  `SEED_PER_QUERY=450`.
- **`sweep`** (`:112-177`) — the coverage-saturating retriever. Drops hub anchors first
  (`corpus.is_hub`, share > 0.12 **and** ≥40 absolute — a relative test alone mislabels short corpora),
  takes every literal `phrase_hits` for the surviving anchors, seeds with `rank`, then up to
  `SWEEP_ROUNDS=5` rounds of `_mine_anchors`: surface forms with **lift ≥ 3.5** inside the hit set and
  df ≤ 25% of the corpus. Stops on saturation (`< SWEEP_MIN_NEW=1` new). `SWEEP_BUDGET=1800`;
  truncation is **reported** (`truncated`, `saturated`), never silent.
- **`cover`** (`:180-207`) — MMR, `lam=0.6`, pool `max(k*6, 120)`.
- **`multihop`** (`:210-239`) — retrieve, mine what it names, retrieve again conditioned on that.

`engine.retrieve` (`rag/engine.py:50-136`) routes on intent, then **unions the anchor sweep in for
EVERY intent** (`:115-123`, bounded by `SAFETY_SWEEP_MAX=2200`) so recall does not depend on the
classifier being right — the measured failure was one arguable `summarize` classification producing one
completely wrong answer.

`K_POINT=320 · K_SUMMARIZE=800 · K_MULTIHOP=260 · K_MCQ=64 · MCQ_EVIDENCE=64 · OPTION_QUOTA=6`.

### Frame assembly and token budget (`rag/frame.py`)

```
EXCERPT      = 160   RAG_EXCERPT_CHARS
MAX_TIMELINE = 40    RAG_TIMELINE_MAX
MAX_EVIDENCE = 55    RAG_MAX_EVIDENCE     ← "past ~60 full-text units the model gets worse"
NEG_WINDOW   = 90    RAG_NEG_WINDOW
STANDING_MAX = 14    RAG_STANDING_MAX
char_budget  = 48000 (engine.ask default)
```

Three deterministic, model-free steps: **chronology** (corpus order with ordinals, never relevance
order), **timeline** (every mention of each anchor in sequence), **flags** (value-drift + polarity, each
a *pointer* — "these ordinals disagree, look" — never a conclusion).

The retrieval/prompt split is the important architectural line, and the comment at `retrieve.py:40-45`
states it: **retrieval budget is not prompt budget**, and coupling them cost most of the recall — the
sweep was capped at 260 purely by analogy with the prompt cap, returning ~257 of ~2,500 units while the
cells whose gold sets average 23–26 ids scored 24.0% and 43.4% recall.

### Measured results

**BEAM-1M** (6 conversations, 120 questions, paired, identical items both arms) [MEASURED-CODE, §0bn]:

| | baseline (fixed top-30 hybrid) | engine |
|---|---|---|
| evidence recall | 42.5% | **66.5%** (+24.0) |
| judged | 40.4% | **52.4%** (+12.0) |
| better / worse / tied | — | 35 / 17 / 68, **sign test p = 0.0175** |

Recall rose on all ten abilities. Largest: instruction_following +62.5, multi_session +30.1,
contradiction +25.0, temporal +23.2, event_ordering +18.8 (2.8 → 21.7, a 7.8× move).

**LongBench v2** [MEASURED-CODE, §0bn], 60 items, same shuffle:

| | chunk 500 | chunk 1200 | chunk 2000 |
|---|---|---|---|
| baseline (fixed top-30) | 46.7% | **57.4%** | — |
| engine (~64 units) | **61.7%** | 56.9% | 45.5% |

At matched chunk size the engine wins +15.0 (p=0.064). **Best-config vs best-config it is 61.7 vs 57.4
= +4.3, NOT significant at n=60** — that is the honest comparison. At the original 1200 chunk the engine
was a clean null (57.4 → 55.6, p=1.00) because every mechanism that wins on BEAM is a *conversation*
feature and LongBench v2 is single-document QA.

**LongMemEval-S** [MEASURED-CODE, §0bk], stratified 30/category × 6 = 180, ground truth = the dataset's
own human `answer_session_ids`, **no judge**:

| category | ours | supermemory | Zep |
|---|---|---|---|
| Temporal Reasoning | **100.0%** | 91% | 62.4% |
| Knowledge Update | **100.0%** | 99% | 83.3% |
| Single-session Assistant | 100.0% | 100% | 80.4% |
| Multi-session | **99.2%** | 93% | 57.9% |
| Single-session Preference | **96.7%** | 90% | 56.7% |
| Single-session User | 96.7% | 97% | 92.9% |
| **overall Recall@15** | **98.8%** | 95% | 71.2% |

The graph leg was **idle** for this (flat dialogue, no entity graph) — dense+BM25 alone. This is a floor
for us, not a ceiling. n=30/category, so anything under ~3pp is noise.

**LoCoMo** [MEASURED-CODE, §0bj/§0bm]: J-score 72.0% at depth 30 (n=200) → **85% at depth 60** (n=100).
Depth sweep: 30→80% · **60→85%** · 90→83% · 120→82% · **full context→82%**. Retrieval at depth 60 beats
handing the model the entire conversation. The product retrieves at 30.

**Retrieval quality on the KG** [MEASURED-CODE, §0bh], TREC-style pooling, 757 independent LLM labels,
12 queries, measured on the shipped `_h_graph_search` code path: **nDCG@10 0.846 · Recall@20 0.397 ·
MRR 0.903 · 31 ms**. Dense-only: 0.811 / **0.420** / — . Uniform fusion: 0.797.
The honest trade: **dense-only still has the best Recall@20.** Weighted fusion buys top-10 ranking
quality and costs recall breadth.

---

## 5. Every place the read path assumes the whole graph fits in memory / in one SQL result

Exhaustive, with file:line.

### 5.1 `brain/read/graph.py` — the whole-corpus loader (still the resident worker's substrate)

| line | what |
|---|---|
| `graph.py:119-130` | `_fetch_all` — pages a SELECT with `SKIP/LIMIT 2000` and accumulates **every row** into one Python list |
| `graph.py:193-205` | `_load_nodes` — every `kg_nodes` row **including the 768-d embedding**, into `self.nodes` dict |
| `graph.py:207-220` | `_load_edges` — every active `kg_edges` row into `self.edges` + `self.adj` |
| `graph.py:222-228` | `_load_facts` — every `kg_node_facts` row |
| `graph.py:230-244` | `_load_signals` — every `signal_clean` row, with `structured_fields` **JSON-parsed per row** |
| `graph.py:246-266` | `_build_matrices` — three dense `(N, 768)` float32 matrices |
| `graph.py:268-309` | `_build_ppr_graph` — full networkx `Graph` + `nx.connected_components` over all nodes |
| `graph.py:583-604` | `load()` — the module-level `_KG` singleton + a **whole-graph pickle** (188.9 MB today) |
| `graph.py:353-359` | `signals_for_integration` — builds an integration→id map over `self.signals` |

### 5.2 `brain/read/kg_worker.py` — the resident fast lane

| line | what |
|---|---|
| `kg_worker.py:778-779` | `KG = graph.KG(); KG.load()` at startup — **the production worker loads the whole graph** |
| `kg_worker.py:518` | `for nid, n in nodes.items()` — full-corpus iteration **per query** |
| `kg_worker.py:527-530` | two `(N, 768)` float32 allocations **per query** |
| `kg_worker.py:533` | `sim_of = dict(zip(ids, sims.tolist()))` — an N-entry Python dict **per query** |
| `kg_worker.py:534` | `np.argsort(-sims)` — full O(N log N) sort, not `argpartition` |
| `kg_worker.py:785` | `evidence_tools.field_index()` primed at boot — samples **every** (integration, stream) pair |

### 5.3 `brain/read/agentic/kgstore.py` — even the scale-aware layer

| line | what |
|---|---|
| `kgstore.py:239-275` | `_build_ann` accumulates `ids/vecs/types/integs/streams` for the **entire** corpus in Python lists before a single `add_items` |
| `kgstore.py:219-225` | reload materializes `self._ids` (full list) + `self._pos` (full dict) |
| `kgstore.py:228` | `idx.load_index(...)` — the whole HNSW graph into RAM, no mmap |
| `kgstore.py:344-351` | brute-force fallback `np.asarray(self._mat) @ q` — **materializes the entire mmap** |
| `kgstore.py:346-347` | `np.fromiter((_ok(i) for i in range(len(self._ids))))` — a Python generator over all N |
| `kgstore.py:509-515` | `signals_for_integration` — O(N) Python loop over **every node**, per call |
| `kgstore.py:615-631` | `ensure_adjacency` — `rows_all.extend(rows)` accumulates **the entire edge table** in one list |
| `kgstore.py:635-653` | COO triple-lists `I/J/V` over every edge, then one `coo_matrix(...).tocsr()` |
| `kgstore.py:682-686` | `ppr` — dense `np.zeros(n)` vectors, `A.T @ p` for up to 100 iterations |
| `kgstore.py:692` | `np.diff(A.indptr)` — dense length-N degree vector |

### 5.4 `brain/read/ppr.py`

| line | what |
|---|---|
| `ppr.py:178-190` | `nx.pagerank(kg.g, ...)` — whole-graph, pure-Python PageRank, 300 iterations |
| `ppr.py:220-222` | `[(nid, 0.0) for nid in sorted(univ) if nid in kg.g]` — membership test against the full graph |
| `ppr.py:139-142` | `_hybrid_fuse` ranks `all_ids = base ∪ universe ∪ reserves` semantically, capped at `RECALL_HYBRID_MAX_CANDIDATES=1200` |

### 5.5 `brain/read/bound.py`

| line | what |
|---|---|
| `bound.py:28` | `G = kg.g` — the whole networkx graph |
| `bound.py:46-49` | fallback recomputes `nx.connected_components(G)` over everything |
| `bound.py:61` | `comp_nodes = [n for n in G if comp_id.get(n) == cid]` — **O(V) scan per component** |
| `bound.py:62-63` | `G.subgraph(comp_nodes)` then `steiner_tree(...)` |

### 5.6 `brain/read/sparse_index.py`

| line | what |
|---|---|
| `sparse_index.py:185-193` | `for nid, n in kg.nodes.items()` — BM25 built over the **whole** node set, in one process |
| `sparse_index.py:104-106` | `bm25s.BM25().index(corpus)` — the entire tokenized corpus in RAM |
| `sparse_index.py:161-162` | `bm25s.BM25.load(d)` + `self.ids = meta["ids"]` — full Python id list |

### 5.7 `brain/read/recall_universe.py`

| line | what |
|---|---|
| `recall_universe.py:41-44` | `for sid, s in sorted(kg.signals.items())` — a **whole-corpus text scan** for the literal-reference lens |

### 5.8 `brain/read/evidence_tools.py` + `brain/arcade.py`

| line | what |
|---|---|
| `arcade.py:78` | `_ROW_LIMIT = int(os.environ.get("ARCADE_ROW_LIMIT", "-1"))` — **unbounded row return is the default** |
| `arcade.py:149` | `body["limit"] = -1` on every query — deliberate (it fixed a silent 20k truncation, §0az) and now the opposite hazard |
| `evidence_tools.py:360` | `SELECT ... FROM signal_clean{wsql} LIMIT {cap}` — the residual path materializes up to `EVIDENCE_SCAN_CAP` rows and flattens each one's JSON in Python |
| `evidence_tools.py:227-229` | `field_index` samples every `(integration, stream)` pair — one unindexed `WHERE integration=:i AND stream=:s` scan per pair (77 pairs = 33.5 s warm / 219 s cold) |
| `evidence_tools.py:312` | `normalized_text.toLowerCase() LIKE :_txt OR structured_fields.toLowerCase() LIKE :_txt` — a full-table scan with **no index by project rule** (§0h) |

### 5.9 `brain/read/rag/corpus.py`

| line | what |
|---|---|
| `corpus.py:227-230` | postings built by iterating every unit; `_postings` is a dict of every token → list of ordinals |
| `corpus.py:239-249` | dense index — every unit embedded, `np.vstack` into one `(N, D)` matrix |
| `corpus.py:262-268` | `dense_rank` — `self._mat @ q` over the whole matrix |
| `corpus.py:327` | `phrase_hits` — `{u.ordinal for u in self.units if p in norm(u.text)}` — full linear scan per anchor |
| `retrieve.py:191` | `cover` — `np.argsort(-sims)` over the whole corpus |

### 5.10 `brain/read/agentic/lazykg.py` (the one that mostly gets it right)

| line | what |
|---|---|
| `lazykg.py:349-350` | `signal_join_health` iterates `self.nodes.items()` — bounded to hydrated nodes, so OK |
| `lazykg.py:382-396` | `g` property — induced networkx over `self._hydrated` only. **This is the correct pattern.** |
| `lazykg.py:190` | `LIMIT 4000` on the per-chunk facts fetch — a real bound, declared |

---

## 6. The ten things that cannot survive 3×10^9 nodes — ranked

Ranked by *how early it dies* × *how much of the product it takes with it*.

### 1. `graph.KG.load()` — and the fact that the **resident production worker runs it**
`brain/read/graph.py:152-168` (+ `193, 207, 222, 230, 246, 268`), invoked at
`brain/read/kg_worker.py:778-779`.
Loads every node (with its 768-d vector), every edge, every fact and every `signal_clean` row into
Python dicts, then builds a full networkx graph and three dense matrices. 467 MB RSS at 12,956 signals
[MEASURED-CODE]; 188.9 MB *pickled* today [MEASURED-HERE] → ~835 GB pickled at 10^8 and ~25 TB at
3×10^9 [DERIVED]. **This dies at ~500k, and CLAUDE.md already says so** (`kgstore.py:12`, "~18 GB @
500k — fatal"). The `KGStore` rewrite exists specifically to replace it and **the fast lane did not
adopt it**.

### 2. `_h_graph_search` rebuilds the full embedding matrix on every query
`brain/read/kg_worker.py:517-535`.
Per call: one O(N) Python iteration, two `(N, 768)` float32 allocations (138 MB today, **614 GB at
10^8**), an N-entry Python dict, and a full `argsort`. This is the *shipped fast lane* — the thing the
product calls "sub-300 ms graph traversal." It is a brute-force scan that happens to be fast because
N=22,607. **It is O(N) per query with no index, and the HNSW index it could use is sitting in the same
repo, unused by this path.**

### 3. `KGStore._ids` / `_pos` — Python list + dict of every node id
`brain/read/agentic/kgstore.py:219-221, 239-275`.
~193 B/node in CPython [DERIVED from the 66.4 B/node JSON measured here] → **~19 GB at 10^8, ~579 GB at
3×10^9**, before a single vector. `meta.json` is also a single `json.load` of the whole thing
(`:217`). There is no id compression, no interning, no external id map.

### 4. hnswlib, flat and in-RAM, with no quantization and no sharding
`brain/read/agentic/kgstore.py:226-230, 278-288`.
3,284.5 B/element [MEASURED-HERE] → **328 GB at 10^8, 9.85 TB at 3×10^9** [DERIVED]. hnswlib has no
mmap for the graph, no PQ, no IVF, no shard concept, and `init_index(max_elements=len(ids))` fixes
capacity at build time. Even at PQ-64 the **graph links alone are 638 GB at 3×10^9**. Also: the build
is single-threaded through `ANN_BUILD_PAGE=1500` SQL pages with a Python JSON parse per row —
at 3×10^9 that is 2 million round-trips.

### 5. `ensure_adjacency` pulls the entire edge table into one Python list
`brain/read/agentic/kgstore.py:615-631` (`rows_all.extend(rows)`), then `:635-653` builds COO triple
lists over every edge.
71 s at 90,171 edges [MEASURED-CODE]. At 3×10^9 nodes × 4.9 edges/node ≈ **1.47×10^10 edges** →
the Python list of dicts alone is multiple TB before the matrix exists. And the CSR itself needs int64
indices past 2^31 nodes → **~377 GB** [DERIVED]. `scipy.sparse` is a single-machine data structure.

### 6. `local_ppr` — 239 s on 24 seeds, and it is the branch the tiers advertise as 15–50 ms
`brain/read/agentic/kgstore.py:521-581`, selected at `brain/read/agentic/tools.py:1520-1522` whenever
`edge_types` is passed; advertised cost `brain/read/agentic/tiers.py:143-148`.
1/(alpha·eps) = 666,667 pushes, with a batched DB round-trip per wave and a 6,000-edge cap per 300-id
chunk. At 3×10^9 the frontier saturates `PPR_MAX_TOUCH=20000` immediately and the result becomes a
near-arbitrary truncation of the neighbourhood. The exact-CSR alternative (§5) does not exist at that
scale either.

### 7. `nx.pagerank` over the whole graph — still live
`brain/read/ppr.py:186`, reached from `brain/read/investigate_all.py:558`.
Pure-Python PageRank, `max_iter=300`, over `kg.g`. This is the thing `kgstore.py:584-589` explicitly
documents as the source of the misleading "8.1 s at 500k" figure. At 3×10^9 it is not slow, it is
unrunnable — the graph object does not fit.

### 8. BM25 built over the entire node set, in one process, in RAM
`brain/read/sparse_index.py:185-193` + `:104-106`; loaded whole at `:161-162`.
216.4 B/node [MEASURED-HERE] → **~21.6 GB at 10^8, ~649 GB at 3×10^9** [DERIVED]. `bm25s` is a scipy CSC
matrix with no sharding, no incremental add, and a full Python id list alongside. The `for_kg` builder
also walks `kg.nodes.items()` — i.e. it depends on failure #1.

### 9. Unbounded row return is the transport default
`brain/arcade.py:78` (`ARCADE_ROW_LIMIT = -1`) and `:149` (`body["limit"] = -1` on every query),
consumed by `brain/read/evidence_tools.py:360` and every `_fetch_all` in `graph.py:119-130`.
This was the **correct** fix for a silent 20,000-row truncation (§0az) — but it makes "one SQL result"
the unit of memory management. Combined with `signal_clean` having **no indexes by project rule** (§0h,
after a composite index returned 3,127 rows against a ground truth of 15,872), every `count`/`text
LIKE`/`field_index` call is a full-table scan whose result set is unbounded. At 3×10^9 rows a single
`evidence_tools.count(text=...)` is a multi-TB scan returning an unbounded result over HTTP.

### 10. `bound.bound` — O(V) per connected component
`brain/read/bound.py:61` (`comp_nodes = [n for n in G if comp_id.get(n) == cid]`), `:46-49`
(`nx.connected_components(G)` fallback), `:62-63` (`G.subgraph` + `steiner_tree`).
The PCST is genuinely bounded to ~50 nodes (`SUBGRAPH_MAX_NODES=50`) — but building the *subgraph it
runs on* scans the entire vertex set once per component, and `comp_id` is a dict over every node cached
at load. The algorithm is fine; its input assembly is O(V).

**Honourable mentions** (would be 11–14): `recall_universe.py:41` scans every signal's text for the
literal-reference lens; `kgstore.py:344` materializes the whole mmap in the brute-force fallback;
`kgstore.py:509-515` is an O(N) Python loop **per call** just to answer "which signals belong to
jira"; `rag/corpus.py:317` `phrase_hits` is a full linear scan per anchor and `sweep` calls it once per
anchor per round.

---

## 7. What is genuinely good and must be preserved

The accuracy machinery here is better than the retrieval machinery, and a rewrite that keeps only the
retrieval lessons will be a regression. Ranked by how hard it would be to re-derive.

### 7.1 The jury grounding lock — a hallucination floor by construction
`brain/read/jury.py:105-111` (`_grounded`), `:136-137` (the lock itself).
```python
if s in ("confirm", "refute") and not is_grounded:
    s = "neutral"            # ← the grounding lock
```
A non-neutral stance **requires** a verbatim span that is re-validated as a real substring of the node's
own text (whitespace- and case-insensitive, min length 3). A 3B model literally cannot take a position
it cannot quote. This is not a prompt instruction — it is a code-side reduce, and `tiers.py:31-42`
explicitly guarantees no tier can disable it.

### 7.2 The deterministic scorer as the gate
`brain/read/score.py:51-67`, `brain/config.py:674` (`JURY_SCORE_FLOOR=0.45`).
The float the gate thresholds on is a **measurement** (EmbeddingGemma cosine against one query vector
embedded once per investigation), never an LLM's opinion. The docstring records why: an LLM asked "how
relevant, 0–1?" returns 0.83, then 0.71, then 0.40 for the same node. Measured separation: relevant
0.55–0.68, unrelated ~0.28. Also records that the cached bge cross-encoder collapsed to ~0 separation
through the sentence-transformers head and is therefore **not trusted** — a negative result worth
keeping.

### 7.3 The AND-gate structure, with clamped tiers
`brain/read/agentic/tiers.py:31-42` (the invariant), `:49-53` (the floors), `:115-137` (STRICTNESS).
`ml_score >= floor AND consensus >= need AND span_grounded` — and `_ABS_MIN_ML_FLOOR=0.30`,
`_ABS_MIN_CONSENSUS=0.50` mean no tier, however "lenient," can zero out a leg. The module docstring
states the invariant explicitly (`:38`): *the gate's structure is never modified by anything in this
file — only the two numeric thresholds move, and only within the clamped range.*
Discrete tiers rather than raw numeric knobs, because "an LLM asked for a number produces an unreliable
one" (measured: a 150-token hint overshot to 691, 3/3).

### 7.4 Receipts on every number
`brain/read/evidence_tools.py:355` (`recipe` on every tool return), `probe.py:258-264` (the coverage
receipt **names its own independence assumption** in prose), `kg_worker.py:658-661` (every
`graph_search` hit carries node_id + why it surfaced), `evidence_tools.py:361` / `kg_worker.py:186-187`
(`capped` surfaced to the model: *"scan capped at N rows — these counts may be INCOMPLETE"*).
**No-silent-truncation is a contract, not a habit.** `retrieve.py:172-177` carries the same contract
into rag/ (`found`, `returned`, `truncated`, `saturated`).

### 7.5 Coverage — "have I missed anything?" answered rather than guessed
`brain/read/agentic/probe.py:31-58, 248-345`.
Chapman capture-recapture over three genuinely different retrievers (meaning / literal / structure),
cross-checked by **saturation** (is anything still new?) and **leakage** (relevant 1-hop neighbours never
retrieved). The verdict is the **worst** of the three. Work is O(set in play), never O(|V|). And it is
run **automatically** by the kernel, because measured across two live runs the model never *chose* to
call it — a capability the agent has to remember to use mostly does not happen.

### 7.6 Determinism, enforced by total orders
Every ranking sorts on a total order, so ties cannot be resolved by dict-iteration order:
`kgstore.py:406` `(-score, str(id))` · `kgstore.py:489-493` adjacency `(-weight, str(id))` ·
`kgstore.py:580` PPR `(-mass, str(id))` · `sparse_index.py:127` BM25 `(-score, str(id))` ·
`kg_worker.py:596, 600, 626` all three fusion legs. Plus `random_seed=100` on the HNSW build
(`kgstore.py:282`), `temperature=0` + fixed seed on every LLM call, and `uuid5(_SIGNAL_NS, raw_id)` for
signal ids (§0az — a random uuid4 was the actual root cause of years of "unavoidable MPS
nondeterminism").

### 7.7 Cache keys that MISS rather than serve stale
`kgstore.py:178-193` (ANN keyed on node count + dim + schema, *not* edges — the fix for a 47–100 s
rebuild on every single edge write) · `sparse_index.py:157-158` (**a k1/b change misses**) ·
`evidence_tools.py:150-152` (schema + sample_n + flatten_depth + corpus sig) · `evidence_tools.py:172`
(the **database name** is in the key and re-checked on load, so a hand-moved file cannot cross tenants).

### 7.8 Derive, never store — query-time timestamps
`brain/read/graph.py:44-107` (`_TS_PRIORITY`, separator-insensitive canonicalization across all 18
integrations), reused verbatim by `lazykg.py:364-379` so the lazy path is byte-identical.
95.6% coverage across all 18 integrations [MEASURED-CODE, §0d]. The KG stores no event clock.

### 7.9 `LazyKG` — the wrap-don't-rewrite pattern
`brain/read/agentic/lazykg.py:1-35`.
The insight is exact and worth stealing wholesale: *retrieval* sweeps the corpus, *reasoning* touches
only the few hundred survivors, and the entire surface the seven reasoning stages consume is **ten
members**. So the battle-tested stages run verbatim against a lazily-hydrated facade. A miss outside the
hydrated set is still **served** (single-node fetch), so an unexpected reach degrades in latency, not in
correctness (`_LazyMap`, `:44-80`).

### 7.10 Workspace isolation carried by one contextvar, enforced at the SQL client
`kgstore.py:34-36` — *"every statement goes through `arcade.query_on(self.db, ...)`. No bare
`arcade.query()` (that would hit the process-global atmos_kg and cross tenants)."* Every cache
directory is keyed by the resolved db name (`kgstore.py:91-95`, `sparse_index.py:70-74`,
`evidence_tools._fi_cache_dir`). There is **no per-row scoping**, so this single discipline is
load-bearing — a redesign must keep it explicit and testable rather than implicit.

### 7.11 Degrade, never die
Stated as a design invariant (`kgstore.py:40-41`, `sparse_index.py:25-26`) and actually implemented: no
hnswlib → brute-force matmul; no index → build on demand; no `bm25s` → empty lexical leg and the caller
behaves exactly as before the module existed; no scipy → `ppr` falls back to `local_ppr`; a failed
stage returns empty, not an exception. Every fallback is *logged*, so a degraded run is diagnosable
rather than silently worse.

### 7.12 The negative results, written down
These saved more time than the positive ones and must not be re-discovered:
- Uniform RRF is **worse than dense alone** (0.773 vs 0.811) — `kg_worker.py:612`.
- The `Retrieval-query` prompt (textbook-correct for an asymmetric encoder) measured **−9.6 nDCG** here,
  because the corpus is embedded with `Classification` — §0bh.
- `service_tier:"priority"`, connection pooling, and tool-schema trimming all measured **zero or
  negative** — §0ax/§0ay/§0am.
- Chain-of-Note, predicted +10.2, measured **−1.8, p=1.0000** — §0bn.
- A reasoning *budget* bought nothing; the reasoning *prompt* bought +10 — §0bj.
- **No indexes on `signal_clean`** — a composite index returned 3,127 rows against a ground truth of
  15,872 — §0h.

---

## 8. Things that are wrong today, independent of scale

Found while mapping; each is a real defect at current size.

1. **The measured fusion weights were never propagated to the agentic lane.**
   `kg_worker.py:130-132` ships d=1.0/b=0.8/g=0.3 (nDCG 0.866). `agentic/tools.py:572-578` uses
   unweighted RRF — the exact configuration the same sweep measured at 0.773, i.e. **worse than dense
   alone**. `ppr.py:152-154` uses a *third* set (1.0 / 0.85 / 0.70). Three fusion functions, three
   weight sets, one measurement.

2. **The `KGStore` lexical leg is not BM25.** `kgstore.py:400-406` still scores `hits/len(terms)` over
   `label` — the exact defect `sparse_index.py:1-13` was written to fix, and the fix was only wired into
   the fast lane and rag/. The agentic investigator's literal leg still cannot see past character 120 of
   a record and still ranks `PromoValidationError` like "the".

3. **The depth tier advertises 15–50 ms for a branch that measured 239 s.**
   `tiers.py:143-148` vs `tools.py:1520-1522` vs `probe.py:286`.

4. **`lazykg.py:19` claims "~7 MB CSR adjacency"; the real file is 1.0 MB resident** [MEASURED-HERE].
   Harmless, but it means the docstring numbers are not being re-measured.

5. **`kgstore.py:131` calls the index "memory-mapped-ish."** Only `vecs.npy` is mmap'd; `hnsw.bin` is
   fully resident, and `:344` materializes the mmap anyway on the fallback path.

6. **The rag/ engine and the KG share nothing.** `rag/corpus.py` re-implements dense + BM25 + fusion
   from scratch with its own weights (`W_DENSE=1.0`, `W_SPARSE=0.8`, `K_RRF=60`). The postings index —
   the leg that moved event_ordering 3.0% → 21.7% — **does not exist on the KG side at all**, which is
   exactly the capability an "enumerate every X" question over 3×10^9 nodes needs most.

---

## 9. What a 3×10^9-node redesign has to replace, in dependency order

1. **`graph.KG` must die**, and `kg_worker` must move to `KGStore`. Everything else is downstream of
   this. (`graph.py`, `kg_worker.py:778-779, 517-535`)
2. **The id space must leave Python.** `_ids`/`_pos` at ~193 B/node is 579 GB at 3×10^9 on its own.
   Needs integer ids + an external map (LMDB/RocksDB) or an id-free design.
3. **The vector index must be sharded, quantized and disk-resident.** hnswlib supports none of the
   three. PQ-64 or Matryoshka-256+binary gets vectors to 96–192 GB; the *graph links* then force
   DiskANN/SPANN or IVF.
4. **The adjacency must become a real graph store**, not a scipy CSR built from one Python list.
   int64 indices, sharded, incremental.
5. **PPR must be exact-sparse and distributed**, or replaced. Neither the 239 s local push nor the
   whole-graph power iteration survives. (HippoRAG-2's 77–128 ms on 335k nodes is the reference point
   `kgstore.py:584-589` already identifies.)
6. **BM25 must be a real inverted index with sharding**, not an in-RAM scipy CSC.
7. **`signal_clean` needs an access path that is not a full scan** — which collides head-on with the
   §0h no-index rule, so that rule needs to be *understood* (the composite index returned wrong counts
   for `IN`+`LIKE` shapes) rather than inherited.
8. **Port the postings/sweep primitive from `rag/` to the KG.** Top-k is the wrong primitive for
   enumeration and ordering, measured at 3.0% recall, and nothing on the KG side fixes it.
9. **Keep §7 intact.** The jury lock, the deterministic scorer, the AND-gate, the receipts, the coverage
   estimator, the total-order determinism and the negative results are the product. The retrieval layer
   is replaceable; that machinery is not.

---

*Map produced 2026-08-02 against branch `cleanup/2026-08-deadcode`. Index artifacts measured directly
from `~/.cache/atmos_kg/`. No LLM calls, no live investigation, no DB writes.*
