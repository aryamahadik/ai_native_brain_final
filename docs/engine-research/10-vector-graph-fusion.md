# Unifying the vector index and the knowledge graph into ONE structure

*Primary-source research pass. Every number below is attributed. Numbers I computed myself are labelled **[my arithmetic]**. Claims I could not verify are labelled **[unverified]**.*

---

## 0. Bottom line

**Do not merge the ANN proximity graph and the KG into one edge set.** The literature that
actually measures this — rather than proposing it — is consistent and one-directional: adding
non-proximity edges to a proximity graph costs 10–20% throughput at best, degrades recall at
worst, and destroys the fixed-width adjacency layout that makes billion-scale graph search
affordable. What *does* work, and is measured, is (a) **physical co-location** of vectors and
graph topology in one storage engine, (b) **one query plan** over two indexes, and (c) using KG
structure as a **filter/scope** on the proximity traversal rather than as edges inside it. Our
current architecture (hnswlib + bm25s + ACL local-push PPR over ArcadeDB, fused by weighted RRF)
is already the shape the evidence supports. The work at 3B is storage layout and build
sharding — not index unification.

---

## 1. Three things "fusion" can mean — only one is defensible

| Design | What it is | Verdict |
|---|---|---|
| **A. Physical co-location** | HNSW adjacency stored *as* the DBMS's own graph topology; vectors as a column | **Adopt.** Measured, real systems |
| **B. One traversal, heterogeneous edges** | KG edges (`SHARED_ENTITY`, `REFERENCES`) inserted into the HNSW/Vamana neighbour lists | **Reject.** Measured to hurt |
| **C. Two indexes, one plan** | ANN + KG queried separately, coupled by masks/seeds/fusion | **Adopt.** What every production system does |

Nearly every "unified graph-vector database" markets A or C while implying B.

---

## 2. Why B breaks: navigability is a *degree* property, and KG degree is power-law

The greedy-routing guarantee HNSW relies on is **navigability**: greedy descent from any node
reaches any target. Diwan, Gou, C. Musco, C. Musco & Suel (NeurIPS 2024,
[arXiv:2405.18680](https://arxiv.org/abs/2405.18680)) give the first high-dimensional bounds,
verbatim: a navigable graph with **average degree O(√(n log n))** is constructible "for any set
of n points, in any dimension, for any distance function", complemented by "a nearly matching
lower bound: even under the Euclidean metric in O(log n) dimensions, a random point set has no
navigable graph with average degree O(n^α) for any α < 1/2."

Avi & C. Musco ([arXiv:2607.14564v1](https://arxiv.org/abs/2607.14564), 16 Jul 2026) measured
what that means at our target scale. On **Facebook SimSearchNet++ (1,000,000,000 points, 256-d)**
full navigability needs **~2077 edges/node**, versus **~8.43 edges/node at γ = 0.995** (99.5% of
navigability constraints satisfied). Their Theorem 1: any point set admits a γ-almost navigable
graph with **O(n/(1−γ)) edges**. Measured retrieval effect: **35–47% fewer distance computations
at 46–55% smaller graph size** for a given recall@10.

Two consequences for us. First, HNSW's degree of 32–64 is *not* navigable in the formal sense —
it is a heuristic ~99.5%-navigable graph, and it works *because* the pruning heuristic buys
diversity, not because the graph is dense. Second, the whole structure is degree-budgeted. A KG
is not. Fu et al.'s NSG paper (PVLDB 12(5):461–474,
[vldb.org/pvldb/vol12/p461-fu.pdf](https://www.vldb.org/pvldb/vol12/p461-fu.pdf)) makes the
storage consequence explicit: index memory "is determined by the maximum out-degree… each node is
allocated the same memory based on the maximum out-degree of the graphs to enable the continuous
memory access." Their Table 2 shows DPG, whose degree distribution has a tail, hitting **max
out-degree 20,899 on GIST1M** — and they note "DPG cannot use this technique since its maximal
out-degree is too large." Compare NSG on SIFT1M: **153 MB, avg out-degree 25.9, max 50**, vs
HNSW's bottom layer at **451 MB, avg 32.1, max 50**.

**A KG hub entity — `v2.2.1`, `checkout-service` — will have 10⁵–10⁶ incident edges. Putting it in
the same fixed-width adjacency array as the proximity graph forces the array width to the hub's
degree, i.e. it multiplies index size by ~10⁴.** That is the argument, and it is arithmetic, not
opinion.

---

## 3. What adding non-proximity edges *measurably* costs

Three independent measurements, all pointing the same way:

1. **Filtered-DiskANN** (Gollapudi et al., WWW 2023,
   [PDF](https://harsha-simhadri.org/pubs/Filtered-DiskANN23.pdf)) adds edges between nodes
   sharing a label. On **unfiltered** queries: "StitchedVamana supports 95% recall@10 at around
   0.9 times the query throughput (QPS) of Vamana, while FilteredVamana is able to achieve the
   same recall at around 0.8x the QPS of Vamana." **A 10–20% tax on plain kNN, for label edges
   only.** Semantic KG edges are far less correlated with geometry than a label is, so this is a
   floor, not an estimate.

2. **Denser ≠ better.** The NaviX paper (Sehgal & Salihoğlu, PVLDB vol 18 p4438,
   [PDF](https://www.vldb.org/pvldb/vol18/p4438-sehgal.pdf)) tested ACORN at δ=1, which skips
   pruning: "an index with actually more edges than Faiss-Navix (∼1.2x). Therefore the removal of
   pruning, despite making the HNSW graph denser in fact degrades recall. **This indicates the
   pruning routine is essential for creating diverse edges within proximity graphs.**"

3. **Attribute-into-vector fusion doesn't generalise.** NHQ and HQANN encode the attribute as
   extra vector dimensions so construction creates attribute-similar edges. NaviX §6: this "works
   only on small cardinality attributes and on simple filtering operations such as equality."
   Filtered-DiskANN itself is capped at **≤5,000 unique labels, single-label queries**. The unified
   FANNS benchmark ([arXiv:2509.07789](https://arxiv.org/html/2509.07789v1), 10 methods, 6 datasets
   132K–5M, scaling to 55M) excludes NHQ from most comparisons because it supports only
   fixed-length equality. It also reports that label-aware indexes (UNG, DiskANN variants) cost
   **~1 order of magnitude more index build time** than label-agnostic ones. *[medium confidence —
   read via HTML fetch, not byte-verified]*

**Counter-evidence, stated fairly.** Uemura, Kido & Amagata (Osaka,
[arXiv:2607.24173v1](https://arxiv.org/html/2607.24173v1), 27 Jul 2026) *do* merge multiple
proximity graphs with **labelled** edges (each edge tagged with which attributes mismatch) and
beat UNG on 1–2-attribute filters at SIFT100M/Deep100M, index 0.59–7.21 GB. Note the shape: edges
are labelled so the traverser can *ignore* them, m=3 attributes, low cardinality. That is edge
*annotation*, not KG union.

---

## 4. Does one traversal serve both "similar" and "related"? Not naturally

RoarGraph (PVLDB 17(11):2735–2749, [arXiv:2408.08933](https://arxiv.org/abs/2408.08933)) is the
sharpest evidence that a proximity graph is tuned to *one* distribution. Cross-modal queries are
out-of-distribution to the base data; "the k-nearest neighbors of an OOD query are distant from
each other in the embedding space," which "breaks the assumptions of existing ANNS approaches."
Rebuilding the graph under query-distribution guidance gives **up to 3.56× faster search at 90%
recall for OOD queries**. A proximity graph is a *learned artifact of one distance function*.
Structural relatedness is a second distance function. One graph serves one.

The redeeming nuance: Munyampirwa, Lakshman & Coleman
([arXiv:2412.01940v3](https://arxiv.org/pdf/2412.01940), ICML 2025 VecDB workshop) show the
hierarchy in HNSW is unnecessary above d≈32 — a flat NSW has "latency and recall performance
essentially identical" — because **hub highways** form naturally: "a small subset of nodes are
well-connected and heavily traversed, particularly in the early stages of graph search." Peak
index-construction memory, 32 cores: **BigANN 100M 183 GB (hnswlib) → 113 GB (flatnav), −38%;
Yandex DEEP 100M 100 → 60.7 GB, −39%; MS SpaceV 100M 104 → 85.5 GB, −18%.** So long-range routing
structure *is* valuable — but the graph grows it for free from the geometry. Injecting KG edges to
"add shortcuts" duplicates a mechanism that already exists, at real cost.

---

## 5. What the systems actually do (none of them fuse)

- **Kuzu / NaviX** — the strongest instance of design A. HNSW stored as Kuzu's **native disk-based
  CSR relationship structure**, two layers, filtered search via node semimasks + projected graphs.
  Wiki 15.4M × 1024-d: **vectors ~63 GB, lower-level graph 7.8 GB, upper level ~200 MB, full index
  ~70.8 GB.** Build (32 threads): NaviX 55.22 min vs DiskANN 130.78, Weaviate 187.65, Milvus
  182.42, PGVectorScale 5932.81. Beats Weaviate 18.28 ms vs 164.19 ms at 40% selectivity. Disk
  behaviour is the honest part: **NaviX-cold is 25.07–26.72× slower than DiskANN** (it I/Os for
  vectors too); quantized-in-RAM closes it to 1.79–1.92×; with a 10 GB buffer it reaches ~5 ms at
  95% recall vs DiskANN's 60.27 ms. Cause named: Kuzu needs **two random I/Os per adjacency list**
  (metadata offset+size, then the list) and goes through the OS, whereas DiskANN co-packs vector +
  adjacency in **one 4 KB page** with direct I/O.
- **TigerVector** ([arXiv:2501.11216](https://arxiv.org/pdf/2501.11216)) — vectors are an
  `embedding attribute` on vertices but stored in **decoupled embedding segments**, one vector
  index per segment. SIFT100M/Deep100M: **3.77–5.19× throughput and 23–26% higher recall vs Neo4j;
  1.93–2.7× throughput at 22.42× less hardware cost vs Amazon Neptune**; comparable to Milvus.
- **Qdrant** — filterable HNSW builds **extra edges per indexed payload value**, then merges the
  per-value subgraphs back. Vendor docs state pre-filtering "breaks too many links in the HNSW
  graph, causing lower accuracy," and give a `full_scan_threshold` default of 10 KB — but publish
  **no recall, index-overhead or build-cost measurement**. Treat as design B done narrowly, unmeasured.
- **Neo4j** — vector index is **Apache Lucene HNSW, wholly separate** from the graph store and it
  "doesn't share the Neo4j page cache." Not unified in any sense.
- **Weaviate** — publishes an HNSW memory model: nodes `4 B × dimensions`, edges `~10 B × ~20
  connections` → **~200 MB (1M) / ~20 GB (100M)** for edges, **200–1200 GB (100M)** for vectors.
- **HelixDB** — Nov 2025 benchmark on AWS c6g.2xlarge (8 vCPU / 16 GB), 10k users / 500k items /
  ~4M edges, claims 5–20× vs Neo4j. **Adversarial note: the graph benchmark contains no vectors,
  and the vector benchmarks are explicitly "still being worked on."** There is no published
  evidence for its unified-index claim.
- **HMGI** ([arXiv:2510.10123](https://arxiv.org/pdf/2510.10123)) — proposes exactly our topic.
  **Zero datasets, zero measurements.** A position paper. Do not cite it as evidence.

---

## 6. HippoRAG: fusion is real there, and its arithmetic kills it at 3B

HippoRAG (NeurIPS 2024, [arXiv:2405.14831](https://arxiv.org/html/2405.14831v1)) is the one place
the two graphs genuinely merge: OpenIE triple edges plus a **synonym-edge layer** (ANN edges
materialised as KG edges, threshold τ=0.8), traversed by PPR (damping 0.5, igraph). MuSiQue KG:
**91,729 nodes, 21,714 triple edges, 145,990 synonym edges.** HippoRAG 2
([arXiv:2502.14802](https://arxiv.org/html/2502.14802v1), ICML 2025) with Llama-3.3-70B:
**96,944 nodes (85,288 phrase + 11,656 passage), 1,399,367 edges — of which 1,125,951 (80%) are
synonym edges.**

Results are real but uneven: HippoRAG R@2 on 2Wiki **70.7 vs ColBERTv2 59.2**, R@5 **89.1 vs
68.2**; but HotpotQA R@2 **60.5 vs 64.7 — worse than the flat retriever**. HippoRAG 2 passage
R@5: MuSiQue 74.7, 2Wiki 90.4, HotpotQA 96.3. Online it is "10-30 times cheaper and 6-13 times
faster" than IRCoT.

Now scale it. **[my arithmetic, from their published figures]**
- Edge density 1,399,367/96,944 = **14.4 edges/node** → 3B nodes ⇒ **~43B edges** ⇒ at 16 B/edge
  ≈ **690 GB of KG adjacency alone**, 80% of it duplicating what HNSW already encodes.
- Indexing cost: **$22 for 11,656 passages** (GPT-4o-mini batch), 9.2M input + 3.0M output tokens
  ⇒ 8.32 nodes/passage ⇒ 3B nodes ≈ 3.6×10⁸ passages ⇒ **~$680,000 and ~285 billion input
  tokens**. LLM-built KG construction is not reachable at our scale by ~3 orders of magnitude.

**Our design already dodges this**: we derive causality at query time and never store it, and our
PPR is Andersen–Chung–Lang local-push (O(1/(α·ε)), seed-local) rather than HippoRAG's igraph
whole-graph PPR — which is the only version that survives past ~10⁷ nodes.

---

## 7. What specifically breaks at 3×10⁹

**[my arithmetic unless cited]** — this is the section that decides the architecture.

- **The RAM budget is ~21 bytes/node.** 64 GB / 3×10⁹ = 21 B. That is one 16-byte compressed
  sketch and an id. *Nothing else fits in RAM.* Not adjacency (M=32 × 4 B = 128 B/node = 384 GB),
  not fp32 vectors (768-d × 4 B = 3072 B/node = **9.2 TB**), not int8 (2.3 TB), not even 1-bit
  RaBitQ (96 B/node = **288 GB**). Every design decision is downstream of this line.
- **Build memory, not search memory, is the wall.** hnswlib peaks at **183 GB for 100M** vectors
  (BigANN, 32 cores) — linear extrapolation to 3B is **~5.5 TB**. Sharding is mandatory. Taobao
  hit exactly this: on ~2B 128-d vectors "it is impossible to build one NSG within one day", so
  they used **32 partitions, ~12 h index time per partition**, achieving **~5 ms average response
  at 98% precision** — while IVFPQ could not meet a 10 ms / 98% budget at all.
- **The proven commodity-hardware target exists.** DiskANN (NeurIPS 2019) indexes **1B points on
  a single workstation with 64 GB RAM + one SSD**: **>5,000 QPS, <3 ms mean latency, 95%+
  1-recall@1 on SIFT1B, 16 cores**, where FAISS and IVFOADC+G+P "plateau at around 50%
  1-recall@1" at similar memory. SPANN (NeurIPS 2021,
  [arXiv:2111.08566](https://arxiv.org/pdf/2111.08566)) beats it: **>2× faster than DiskANN to
  reach 90% recall at the same memory (~32 GB for SIFT1B/SPACEV1B, 60 GB for DEEP1B)**; on
  SPACEV1B DiskANN cannot reach 90% under 4 ms while SPANN reaches 90% at **~1 ms**.
- **Most fusion work is measured 2–4 orders of magnitude below us.** ACORN's headline datasets top
  out at LAION25M; the FANNS benchmark at 55M; NaviX at 15.4M; HippoRAG at ~10⁵ nodes. The only
  ≥10⁹ evidence in this whole area is DiskANN/SPANN (pure ANN, no KG), NSG@Taobao, and
  SimSearchNet++ in the almost-navigability paper. **There is no published, measured, billion-node
  fused vector-KG index.** Anyone claiming one should be asked for the build-memory number.
- **Our no-index rule on `signal_clean` is a hard constraint here**, and the literature agrees it's
  the right instinct: DiskANN's win comes from *one* 4 KB page holding vector+adjacency, i.e. from
  controlling physical layout, not from adding indexes. ArcadeDB gives us no such control — which
  is the real reason the ANN graph must live outside it.

---

## 8. Concrete recommendation for our stack

1. **Keep the ANN graph out of ArcadeDB.** Keep hnswlib-family on-disk/mmap, and plan the move to
   a **DiskANN/Vamana-style single-layer graph with vector+adjacency co-packed per page**. NaviX's
   own numbers (25× penalty cold, 2 I/Os per adjacency list) are the measured cost of putting the
   proximity graph inside a general DBMS's storage engine.
2. **Drop the HNSW hierarchy** when we rebuild. Measured: identical latency/recall above d=32,
   **−38%/−39% peak build memory**. At 768-d this is free money, and build memory is our wall.
3. **Keep KG edges out of the neighbour lists.** Use them exactly as we do — as a *third retrieval
   leg* fused by RRF, and as PPR seeds. Our measured RRF weights (dense 1.0 / lexical 0.8 / graph
   0.3, nDCG@10 0.846) already encode the finding that graph adjacency is weak evidence; the
   published sweep in our own §0bh (uniform fusion 0.746 vs dense-only 0.811) is an independent
   rediscovery of the same "don't over-weight the graph leg" result.
4. **Use the KG as a *mask*, not as edges — this is the one real fusion win.** NaviX's
   `adaptive-local` picks a traversal heuristic per candidate from the *local* selectivity of the
   filter set, beating global-selectivity adaptation by **up to 1.7× (40.67 ms vs 69.13 ms at 5%
   selectivity)**. Our KG scoping (topics, integrations, entity neighbourhoods) is precisely a
   selectivity mask. Feeding it into the ANN traversal as a bitmask + a local-selectivity heuristic
   is the highest-value, lowest-risk change available.
5. **Shard the build by workspace/topic, 32–64 ways, and accept per-shard rebuild.** That is what
   2B-scale actually looked like in production (Taobao) and it matches our per-workspace isolation.
6. **Never LLM-build the KG at 3B.** ~$680k / 285B tokens. Extraction must stay GLiNER2-class
   encoders on the bulk, LLM on the hard ~5% — which is already our documented cost principle.

---

## 9. Confidence and gaps

**High confidence** (byte-verified from the PDFs/abstracts): all NSG, Filtered-DiskANN, NaviX,
"Down with the Hierarchy", "Almost Navigable Graphs", Diwan et al. numbers.

**Medium** (read via HTML/abstract fetch, not byte-verified): ACORN's internal parameters and the
2–1000× spread (the arXiv abstract gives only the range; the SIGMOD paper is paywalled and dl.acm
returned 403); the FANNS benchmark findings; TigerVector's segment design details; HippoRAG 2's
per-dataset F1 table.

**Explicit gaps.** (1) I found **no** measurement anywhere of what happens to greedy-search recall
when genuine semantic/KG edges are unioned into an HNSW neighbour list — the closest proxies are
the label-edge tax (0.8–0.9× QPS) and the ACORN-δ=1 density result. That experiment is cheap for
us to run on our own 22.6k/111k graph and would be genuinely novel. (2) I found no principled,
*measured* scheme for weighting heterogeneous edge types inside one greedy traversal; ACL-PPR
edge-trust weighting (what we do) is the only place weighting is defensible, because PPR is a
diffusion, not a monotone descent — greedy descent needs a *metric*, and a trust-weighted mixture
of two incomparable distances is not one. (3) HelixDB, Memgraph and LanceDB publish no
vector+graph benchmark I could verify; Qdrant publishes no overhead numbers for its extra edges.
