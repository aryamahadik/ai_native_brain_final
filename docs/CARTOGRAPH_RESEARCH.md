# CARTOGRAPH — retrieval for billion-node knowledge graphs

**Research + architecture proposal. 2 Aug 2026.**

**The question.** How do we retrieve from a 2–3 billion node knowledge graph, on 24–64 GB of RAM,
without accuracy loss — and beat the paged "level-of-detail" graph engine from the talk?

**How to read the labels.** **MEASURED** = we ran it this session, on real data, in this repo.
**VERIFIED** = read out of a primary source, cited. **PROJECTED** = arithmetic on a measured
constant, assumptions stated. **PROPOSED** = design, not built. **REFUTED** = we proposed it and
our own experiment killed it. There are **four REFUTED items** and they are the most valuable part
of this document, because each one removes a way to be confidently wrong.

Evidence base: 30 parallel deep-research dives (≈200 web searches, primary PDFs pulled and read),
plus **8 original experiments** run against our live `atmos_kg`.

---

## 0. The answer, on one page

Their engine makes each graph access cheaper. That is real engineering and we adopt the core of it.
It cannot be the answer, because the cost of a k-hop query is set by *how many* nodes it touches,
and compression does not change that number.

Three facts settle the design, and all three are now measured or verified rather than argued:

1. **Nothing per-node fits in RAM at 3 × 10⁹.** Not text, not vectors — not even one bit per
   dimension (268 GB). Only *topology* and a *hierarchy* can be resident. (PROJECTED from measured
   byte counts.)
2. **Geometry cannot bound the search.** A metric bound over embedding clusters prunes essentially
   nothing at 768-d — or 256, 128, 64-d. It scanned **73–75% of the corpus at every dimension**
   (MEASURED, §3.4). This refuted our own headline idea.
3. **Structure can.** Andersen–Chung–Lang local push is bounded by 1/(αε) *independent of corpus
   size*, and on our real hub-heavy graph it stayed flat at **29,411 pushes — 4.4% of the
   theoretical bound — while N grew 11×** (MEASURED, §3.8).

> **So: use vectors only to find seeds — approximately, hierarchically, cheaply — and let the
> graph bound the work. Then touch the disk exactly once, in a batch, for what you return.**

And the thing nobody in this space ships, which is where the defensible product claim lives: not
"unlimited context" but **a constant-size evidence pack with a reported coverage estimate.** Every
competitor reports what it found. None reports what fraction of what exists it found.

---

## 1. Who they are, and what they actually built

**Identified and verified first-hand:** the company is **Evokoa**, the product is **Polygres**
(polygres.com — the garbled "colleagues.com" in the transcript), and the newly open-sourced engine
is **pgGraph** (github.com/Evokoa/pgGraph). We read their README directly rather than relying on
the research agent.

**What it is:** a Rust/pgrx **PostgreSQL extension**. `graph.build()` compiles existing relational
tables into an immutable `.pggraph` artifact — forward and reverse **CSR** edge stores, written
atomically. New Postgres backends memory-map the immutable arrays and a "resolution index"
read-only, so **the OS page cache shares those physical pages across backends**. Properties stay in
Postgres. Traversal "streams CSR neighbors, checking compact `u8` edge-label IDs."

That is a clean, sensible design and the topology/property separation is exactly right. We adopt it.

**Now the three things the talk claims that the code does not support** — each checked against
their own README:

| Talk claim | What the repo actually says |
|---|---|
| "video-game level-of-detail… render what's visible, everything else at low resolution" | **No hierarchical or coarsening mechanism exists anywhere in the project.** The LOD story is a metaphor for demand paging, not an implemented algorithm. |
| "path explosion… solved at six hops" | Bounded by "**depth limits, visited-node tracking, frontier limits, pagination**". That is *truncation* — precisely the failure mode a no-accuracy-loss requirement forbids, and it is silent. |
| "six hops in milliseconds", "500 GB on a laptop" | **pgGraph publishes zero benchmarks.** The README's only performance claim is "O(1) adjacency via CSR". |

This is not a hit piece — the engineering is real and the framing (the LLM needs the answer, not
the graph) is sharp. But their headline differentiator is **not in the code**, and their answer to
path explosion is **to stop early without telling you**.

**Independent confirmation that the hard claim is impossible as stated:** Facebook's Unicorn could
not hold a **two**-hop query under 100 ms with the whole graph in RAM across **259 shards** without
truncating intermediates at ~5,000; at truncation 10⁵ the same query reached ~2,000 ms (VLDB 2013).
"3 B nodes, 6 hops, milliseconds, laptop" is **refuted as exact traversal** and achievable only as
bounded local approximation — GraphJet serves multi-step random walks at **p50 19 ms on 12 cores
over 10⁹ edges in <30 GB** (VLDB 2016), which is exactly the shape of our existing ACL push.

---

## 2. The physics

### 2.1 The hard anchors (primary sources, read)

| Result | Number | Source |
|---|---|---|
| Billion-point ANN, one workstation | 10⁹ pts, 128-d, **64 GB RAM**, >5,000 QPS, **<3 ms**, 95%+ 1-recall@1 | DiskANN, NeurIPS 2019 |
| Memory–disk hybrid ANN | **90% recall@1 and @10 in ~1 ms with 32 GB** at billion scale | SPANN, NeurIPS 2021 |
| Top-k PPR at billion scale | kPAR **42.4 ms** top-1000 on a 1 B-edge graph; TM-Hub 6 s on UKWeb (3.7 B edges); FORA <1 s top-500 | PPR literature |
| Local push bound | O(1/(α·r_max)), **independent of n** | Andersen–Chung–Lang, FOCS 2006 |
| Web-graph compression | **3.08 bits/link** (118 M nodes) | WebGraph, Boldi–Vigna |
| Social/KG compression | Zuckerli: **Twitter 12.12 bits/edge** vs eu-2015 0.92; byte-PD on Hyperlink2012 (3.56 B v / 225 B e): 867 GB → **351 GB = 12.43 bits/edge** | Zuckerli; GBBS TOPC |
| Vertex reordering | Recursive bisection: **Twitter 21.56 → 11.62 bits/edge (−46%)**; Rabbit Order **3.68×** under *neighbourhood sampling* vs 1.31× on full-graph analytics | Dhulipala KDD'16; arXiv 2409.11129 |
| Offset compression | Elias-Fano ≤ 2+⌈log₂(u/n)⌉ bits/element; Log(Graph) cuts offset storage **>90%** | Vigna arXiv:1206.4300; PACT'18 |
| Quantisation with a bound | Extended RaBitQ: **4-bit >90%, 5-bit >95%, 7-bit >99% recall with no reranking** | SIGMOD'25 |
| Graph-RAG ceiling | HippoRAG 2 **59.8** avg QA F1 vs NV-Embed-v2 **57.0**; recall@5 78.2 vs 73.4 | arXiv 2502.14802 |
| GraphRAG vs plain dense | Microsoft GraphRAG **49.6** — *below* the dense baseline's 57.0 | same table |
| Index-time LLM | LazyGraphRAG index cost = vector-RAG cost = **0.1% of GraphRAG**; **~700× cheaper** global queries | Microsoft Research |
| Chunk size | VanillaRAG on HotpotAll: **49.19 at 600 tokens vs 27.55 at 2,400** — a 21.6-point swing, **larger than any graph method's gain in the same table** | VLDB 2503.04338 |
| Long context | OP-RAG **47.25 F1 at 48 K tokens vs 34.26 for full context at 117 K**; NoLiMa: 11 of 13 frontier models fall below 50% of their short-context baseline at 32 K | arXiv 2409.01666; NoLiMa |
| Storage vs DRAM | SSD access ≈ **950×** a DRAM access (~100 µs vs ~84 ns); random 4 K reads only **8% slower** than sequential, but **sync = 10 k IOPS vs QD≥128 = 1.5 M IOPS** | Haas & Leis, PVLDB 16(9) |
| mmap at scale | mmap **collapsed to near-zero** once eviction began and never recovered past ~half of `fio`; ~20× worse sequentially across 10 SSDs | CIDR'22 |
| Disk ANN, 2026 state of the art | OdinANN/PipeANN: **<1 ms at billion scale** (top-10, 90% recall), 20 K QPS, **~40 GB per billion vectors**, >10× less memory than in-memory graph indexes — but **hard-capped below 2 B vectors to avoid integer overflow** | USENIX FAST '26 |
| Single-node graph DBMS reality | Kùzu (the state of the art) is evaluated on LiveJournal — **69 M edges, fewer edges than our target has nodes**; its 3-hop query at 100% selectivity takes **80.29 s** | Kùzu, CIDR 2023 |

### 2.2 The three results that reorganise the design

**(a) The LIMIT theorem — the single most important result in this whole research.** A single-vector
embedding of dimension *d* can represent only a bounded number of top-k relevance subsets, and
Weller et al. fit the breaking corpus size to **n_crit = −10.53 + 4.03d + 0.052d² + 0.0037d³
(r² = 0.999)**. Evaluated for our production encoder:

| embedding dim | critical corpus size |
|---|---|
| 256 | 66,505 |
| 512 | 512,290 |
| **768 (EmbeddingGemma — ours)** | **1,709,799** |
| 1536 | 13,537,214 |
| 4096 (largest public models) | 255,150,976 |

**Our dense leg has ~76× headroom today at 22,607 nodes, and would be 1,755× PAST its critical
point at 3 × 10⁹.** Covering 3 × 10⁹ with a single vector would need **d ≈ 9,321** — more than
double the widest embedding anyone ships. On LIMIT itself, BM25 (dimension-free) scores
**Recall@100 19.8 against E5-Mistral-7B's 8.3 at 4096-d**: dense loses to a 1994 baseline on a
task designed to expose exactly this.

*Stated precisely, because it is easy to overclaim: n_crit is a worst-case combinatorial bound
about representing arbitrary top-k subsets, not a prediction that dense retrieval collapses to zero
on natural queries.* But it is a **proof that a single-vector index cannot be the primary retrieval
mechanism at billion scale, no matter how good the encoder becomes.** Two consequences: the sparse
leg is not a supporting act but a structural necessity; and **our fusion weights, measured at
22.6 k nodes, are measured inside the regime where dense is strongest and will be wrong at
3 × 10⁹.**

**(b) Community summarisation is structurally dead, and the LLM index with it.** GraphRAG scores
*below* a plain embedding model on QA while costing the most of anything in the field.
LazyGraphRAG gets comparable global quality at 0.1% of index cost by using **noun-phrase
extraction and graph statistics at index time and deferring every LLM call to query time.**
Independently: per-node LLM extraction at 3 × 10⁹ is not primarily a *money* problem
($30.6 k–$450 k) — it is a **throughput** problem: **481 pipeline-years** at GraphRAG's own measured
rate. The encoder-only build is **$3,849–$21,602 and 12.7 days on ten GPUs**. Our write path
(GLiNER2 + NLI, no LLM per signal) was right, and now we can cite why.

**(c) A distance oracle is not the missing piece — and the reason is beautiful.** Exact 2-hop
labelling (PLL) **does not finish** at 117 M edges and costs 13 GB for a 1.1 M-vertex graph, which
extrapolates to **1.25–33 PB** at 3 × 10⁹. But the deeper objection kills the whole idea: on a
small-world graph the **mean distance is 3.6–7.7**, so *"4–8 hops" is the entire graph* and a
distance oracle returns approximately zero information for retrieval. What survives is **Highway
Cover Labelling** as a microsecond pruning *filter* — ClueWeb09 (2 B vertices / 8 B edges) in a
**9 GB index at 0.309 ms/query** — never as the answer.

### 2.3 Budget arithmetic at 3 × 10⁹ (PROJECTED)

| Payload | Bytes/node | At 3 × 10⁹ |
|---|---|---|
| embedding, JSON-6dp (**our current production default**) | 7,964 | **22.3 TB** |
| embedding, float32 768-d | 3,072 | 8.6 TB |
| embedding, MRL-256 int8 | 256 | 715 GB |
| embedding, binary 768-d | 96 | **268 GB** |
| text + structured fields + row overhead | ~1,400 | 3.9 TB |

**Nothing per-node fits in 24–64 GB. Not even one bit per dimension.** Two corollaries the
literature confirms: a flat HNSW at 3 × 10⁹ is **10.04 TB** (measured hnswlib cost 3,348 B/vector,
of which 276 B is graph links that do not compress), and DiskANN/SPANN both keep a Θ(N) resident
distance table — DiskANN's own 32 B/vector PQ setting needs **96 GB before a single graph byte.**
The resident structure can only be topology plus a hierarchy.

**The scarce resource is dependent round trips, not bytes.** At ~950× DRAM cost per SSD access, the
honest budget for a 50 ms query is ~10–15 dependent hops × 32–64 parallel reads ≈ **10³ pages ≈
4 MB**. At twitter-2010's measured average degree 35.25, **hop 4 alone is 1.5 M nodes — 50× over
budget.** This mathematically forbids 4–8 hop BFS and mandates a size-independent bounded push.

---

## 3. What we measured ourselves

Eight experiments on live `atmos_kg` (22,607 nodes, 111,047 edge rows, 13,553 signals). Four
findings refuted a hypothesis we had just proposed.

### 3.1 The graph, and two free wins
Unique directed pairs 62,383 — **1.78× duplicate edge rows** (44% of the edge table is redundant).
Node embeddings: **5,455 of 22,607 are exact duplicates (24%)**.

`TOPIC_AFFINITY` is **44,006 of 111,047 edges (39.6%)** and hub-shaped. The write-path audit found
the mechanism: fan-out caps exist **only on the source side**, so *one topic with 27 real members
already carries 5,169 edges — 4.9% of the entire graph.* That is the structure that makes naive
k-hop traversal explode, and it is a bug, not a property of the domain.

### 3.2 The retrieval stack today
Hybrid dense + BM25 + 1-hop graph, weighted RRF (1.0/0.8/0.3): **nDCG@10 0.846, MRR 0.903, 31 ms**
on independently-judged pooled qrels. LongMemEval-S recall@15 98.8%; LoCoMo 85% at depth 60.

The read-path audit also found something we should fix regardless of any of this: there are **three
independent retrieval systems in the repo with three fusion functions and three weight sets**, and
the one serving production (`kg_worker._h_graph_search`) is a **brute-force full-corpus matmul that
rebuilds two (N, 768) float32 arrays and an N-entry dict on every query**. The scale-aware layer
(`agentic/kgstore.py`) exists, is good, and the fast lane does not use it.

### 3.3 Topology compression (MEASURED)

Delta+varint CSR over the real edge list, gap-stream bits per encoded edge:

| N | natural | degree | BFS | community (LP) | hubs+community |
|---|---|---|---|---|---|
| 2,000 | 20.33 | 14.68 | 17.54 | 17.31 | **14.91** |
| 8,000 | 16.64 | 13.73 | 15.63 | 13.99 | **13.24** |
| 22,607 (full) | 18.01 | 14.15 | 16.47 | 16.05 | **13.60** |

**Best is hubs-first + community order at 13.60 bits/edge** — which lands almost exactly on the
independently published social-graph rate (Zuckerli's Twitter 12.12; the hardware dive's 13.897).
Interval/run encoding made it **worse** (19–21 bits): a KG has almost no runs of consecutive
neighbour ids. Do not port WebGraph wholesale.

**But the extrapolation is not trustworthy, and this is the important part.** Mean gap grows
roughly linearly with N under every ordering (degree order: 81 → 1,410 as N goes 2,000 → 22,607).
Bits/edge only *looked* flat because two effects cancelled — gaps grew while average degree also
grew (1.45 → 2.76), amortising the length prefix. A genuinely locality-preserving order keeps mean
gap ~constant in N; that is why web graphs hold 3 bits/link at 118 M nodes. **None of our four
cheap orderings does that.** So a real locality optimiser (recursive graph bisection: −46% on
Twitter, VERIFIED) is **mandatory, not an optimisation**, and 22.6 k nodes cannot settle it → **E1**.

### 3.4 REFUTED #1 — the admissible-bound pyramid (our own headline idea)

Store a centroid and radius per community; prune any subtree whose upper bound on achievable cosine
falls below the k-th best. Provably exact top-k while touching ~10⁻⁶ of the graph. It is Nanite's
error bound, applied to relevance.

| dim | median cluster radius (rad) | corpus scanned by exact B&B | exact by *score* |
|---|---|---|---|
| 768 | 0.837 | **75.4%** | 1.000 |
| 256 | 0.737 | 73.0% | 1.000 |
| 128 | 0.702 | 72.8% | 1.000 |
| 64 | 0.743 | 74.7% | 1.000 |

(π/2 = 1.571 is the maximum possible radius.)

**The bound is provably admissible — returned scores match brute force exactly at every dimension —
and it prunes almost nothing.** Clusters span half the sphere, so the triangle-inequality bound is
wildly optimistic, and truncating to 64-d does not help because the curse lives in the *intrinsic*
dimension. This is why DiskANN and HNSW use proximity graphs rather than ball trees. The
exact-top-k claim is dead.

*Method note worth keeping: a first pass reported "exactness 0.93" and looked like a correctness
bug. It was the 24% duplicate vectors — tied cosines make returned **ids** differ while **scores**
are identical. The harness was right and the metric was wrong.*

**What survives — and it is a real design decision.** Approximate routing on truncated vectors:

| dim | m=4 | m=8 | m=16 | L1 centroid RAM at 3 × 10⁹ |
|---|---|---|---|---|
| 768 | 0.872 | 0.898 | 0.917 | 22.0 GB |
| 256 | 0.861 | 0.893 | 0.909 | 7.3 GB |
| **64** | 0.847 | **0.887** | 0.911 | **1.8 GB** |

**MRL-64 int8 centroids keep ~99% of routing quality at 1/12 the RAM.** ⚠️ Caveat from the vector
dive: EmbeddingGemma's advertised MRL loss (−1.9% at 256-d) hides a **3× worse retrieval-specific
loss (−7.7%)**, and the truncation delta on *our* corpus is unmeasured — so this is a routing-only
decision until measured.

### 3.5 MEASURED — multi-level routing needs a beam, and it is not optional

At 3 × 10⁹ one flat level is impossible (30 M centroids to scan). Two-level pyramid, compared **at
equal corpus scanned**:

| strategy | probe | recall@10 | corpus scanned |
|---|---|---|---|
| FLAT (226 clusters) | m=8 | **0.862** | 4.94% |
| 2-LEVEL | M=1, m=8 | 0.785 | 4.76% |
| 2-LEVEL | M=3, m=8 | 0.848 | 4.93% |
| **2-LEVEL + boundary replication** | M=3, m=8 | **0.861** | 4.94% |

**Probing only the best supercluster loses ~8 points per level; beam 3 plus replicating each leaf
under its second-nearest parent recovers flat recall at identical cost.** That is SPANN's
posting-list augmentation, reproduced on our data, and a 4-level pyramid must use it.

### 3.6 REFUTED #2 — "fusion will absorb the ANN's error"

| m | dense leg alone | FUSED (dense+lexical+graph) |
|---|---|---|
| 8 | 0.898 | 0.892 |
| 16 | 0.909 | 0.905 |
| 32 | 0.919 | 0.916 |

**Fusion repairs nothing** — fused agreement tracks the dense leg's and is marginally *lower*. RRF
re-ranks; it cannot resurrect an item no leg retrieved, and the graph leg is seeded from the dense
output so it inherits the error. *Limitation: our lexical stand-in was a random projection of the
same vectors — weak independence. A real BM25 leg is genuinely independent (and the LIMIT theorem
says dimension-free retrieval is exactly what dense cannot subsume) → **E3**.* Until that is run,
**end-to-end accuracy rests on routing recall itself, not on fusion.**

### 3.7 REFUTED #3 — type-partitioned adjacency, and where the bytes actually are

Typed edges live in small destination spaces (`HAS_TOPIC` points at 140 topics), so per-type id
spaces looked like free compression.

| | bits/edge |
|---|---|
| global CSR, hubs+degree order | **25.99** |
| type-partitioned (17 per-type CSRs) | **36.81** (+41.6%, *worse*) |

`HAS_TOPIC` cost 48 bits/edge against a 140-wide destination space, because splitting fragments the
adjacency into 17 sparse CSRs **each paying a full offset array**, and per-(source,type) degree is
≈1. The mistake located the real cost:

| component | bits/edge | share |
|---|---|---|
| **offset array (4 B/node)** | **11.60** | **44.6%** |
| gap stream | 14.39 | 55.4% |

**Nearly half the topology cost is offsets, not edges.** Elias-Fano offsets cost ≈3.5 bits/node =
**1.26 bits/edge**, removing 10.3 bits/edge — **larger than every vertex ordering we tested
combined** (best ordering saved 4.4). PROJECTED at 3 × 10⁹: offsets **11.2 GB → 1.2 GB**; the
independent literature dive derived the same lever at 24 GB → 2.25 GB (10.7×).

Generalised rule the reordering literature under-emphasises because its benchmark graphs have
degree 20–50: **at low average out-degree, offset encoding dominates; at high degree, vertex
ordering dominates. Ours is 2.76.**

### 3.8 MEASURED — the structural bound holds on our hub-heavy graph

Real ACL push (α=0.15, ε=1e-5, 4 seeds, 20 trials) on BFS-ball subgraphs:

| N | edges | pushes | touched | touched % |
|---|---|---|---|---|
| 2,000 | 8,964 | 39,468 | 1,754 | 87.7% |
| 8,000 | 47,803 | 28,328 | 6,269 | 78.4% |
| 22,607 | 111,047 | **29,411** | 8,495 | **37.6%** |

**Pushes stay flat — 29,411 at full size, 4.4% of the theoretical 666,667 — while N grows 11×**,
and touched% falls 87.7% → 37.6%. PROJECTED at 3 × 10⁹: touched ≤ pushes × degree ≈ **10⁵ nodes =
0.003% of the corpus.** The governing principle's second half is now measured, not assumed.

A degree cap of 64 **increased** pushes (29 k → 42 k) without reducing touched nodes — removing hub
shortcuts makes the walk work harder. **The hub cap is a ranking-quality control, not a performance
optimisation.** Do not justify it on cost.

---

## 4. CARTOGRAPH — the architecture

### 4.0 The governing principle
> **Geometry cannot bound the search in high dimensions (MEASURED: 73–75% scanned at every
> dimension). Structure can (MEASURED: pushes flat at 4.4% of bound). So find seeds approximately
> with vectors, bound the work with the graph, and touch the disk once, in a batch, at the end.**

This inverts the usual arrangement in which the vector index is the workhorse and the graph is a
bonus. Every layer follows from it.

### 4.1 Storage — topology resident, everything else on NVMe
Delta+varint CSR gap stream in **recursive-bisection order** (E1 decides; hubs-first+community is
today's measured best) with **Elias-Fano offsets** (§3.7: the single largest lever at our degree).
**u64 ordinals, not u32** — 3 × 10⁹ sits at 70% of u32's ceiling with no headroom and the edge array
is already past it. A **minimal perfect hash** maps external ids → dense ordinals: ~1.1 GB at
3 bits/key versus ~72 GB for a naive map.

**io_uring, not mmap.** CIDR'22 measured mmap collapsing to near-zero once eviction begins and never
recovering past half of `fio`; io_uring gives **1.7 M IOPS vs libaio's 608 K**. Where mmap is
retained, `MADV_RANDOM` is mandatory — the default reads 128 KB to serve a 4 KB request (**32×
amplification**).

⚠️ **And fix the page size.** ArcadeDB defaults to **65,536-byte pages** — 16× the NVMe sector — so
one 1-hop touch transfers 64 KB to consume ~200 bytes. Neo4j 5's Block format uses 8 KB "to match
the page size of modern NVMe drives" and reports ~40% better performance. This is the cheapest
large win available in our current stack.

### 4.2 Seeds — hierarchical approximate routing
~4-level pyramid, **MRL-64 int8 centroids** (§3.4, ≈1.8 GB resident), **beam M ≥ 3 per level with
boundary replication** (§3.5 — M=1 costs 8 points per level, silently). Leaf postings on NVMe as
**Extended RaBitQ at 4–5 bits/dim** (VERIFIED: >90% / >95% recall *without* reranking), with the
full-precision vector **co-located in the same 4 KB sector** as its adjacency — DiskANN's trick,
which makes full-precision rescoring cost zero extra reads.

This layer is explicitly approximate and its recall/cost curve is measured, not assumed. Its only
job is to produce a few hundred good seeds.

### 4.3 Expansion — the graph bounds the work, never the disk
ACL local push over the resident CSR. **Wave-batched at QD ≥ 128**: the PPR dive's arithmetic is
stark — 66,667 pushes at QD1/100 µs is **6,667 ms**; at QD ≥ 128 it is **44 ms**. Never allocate
residual/reserve densely (float32[3e9] × 2 = 24 GB by itself); use an open-addressed hash over the
touched set (~2 MB).

Add two things the literature says are free wins: **fan-discounted edge weights** (ACT-R's
S − ln(fan); identical to HippoRAG's node specificity — their ablation shows **+3.3 to +4.2 R@2**),
and **bidirectional expansion** for connection queries (2·b³ vs b⁶ = **5.3 × 10⁴× less work** at
b=47).

And fix the hub generator: **cap fan-out on the destination side too** (§3.1 — one topic carrying
4.9% of the graph is a bug).

### 4.4 Index economics — dense at the top, sparse at the leaves
Embedding 3 × 10⁹ leaves costs **423 device-days** on our encoder (MEASURED). Only ~30 M supernodes
need centroids (~1% of the corpus). At leaf level run **postings + BM25**, which costs one pass and
no model.

Justified on evidence, not only cost: BM25 gave **+3.2 pp precision@20** in our ablation; the
uncapped postings index took `event_ordering` evidence recall from **3.0% → 21.7%**; and the LIMIT
theorem says a fixed-dimension dense vector has a hard ceiling that BM25 does not share. **Dense
retrieval earns its cost where the candidate set is small and semantic. It does not earn it
3 × 10⁹ times.**

Keep the write path **model-free** (LazyGraphRAG: 0.1% index cost; encoder-only build 12.7 days vs
**481 pipeline-years**). Adopt HippoRAG 2's two measured structural choices: **query-to-triple
linking** (87.1 vs 74.6 recall@5 against NER-to-node) and **passages as first-class PPR nodes**
(removing them drops 87.1 → 81.0).

### 4.5 Multi-tenancy — the partition key, not a filter
⚠️ **Our current model has a measured hard ceiling.** An *empty* workspace costs **97 MB, 515 files
and 384 file descriptors** — so the database-pair-per-tenant design **dies at ~2,730 tenants on file
descriptors alone**, long before node count matters. And filtered-ANN cannot rescue it: every
published filtered-ANN result is at 10⁷ (the NeurIPS'23 filter track is 10 M/192-d on 16 GB);
filtered ANN at 10⁹ is **publicly unmeasured**.

The answer is **namespace-per-tenant over a shared tiered store**, where tenant id is a physical
object key rather than a predicate or a contextvar — which also collapses one unmeasured 3 × 10⁹
filtered-ANN problem into thousands of 10⁵–10⁷ unfiltered ones that DiskANN solves today. Ship a
tenant's whole CSR in **one ranged GET** (a 1 M-node tenant is 27.6 MB — one round trip regardless
of hop count) rather than traversing on object storage.

### 4.6 Time — supersession as index membership, not a judgement
Our measured weakness (BEAM: knowledge_update 81.8% evidence recall → 41.7% judged;
contradiction 58.9% → 16.7%) is an **answering** failure, and the fix is structural:

* **Claim-slot supersession**: `(subject_node_id, predicate)` key, close-on-write — an O(1) hash
  lookup replacing Graphiti's up-to-3-LLM-calls-per-edge search-based invalidation, where a recall
  miss silently leaves two contradictory "currents".
* **Two index partitions**, `current` (default) and `all_versions` (on demand) — AeonG measured
  5.73× lower storage and 2.57× lower temporal-query latency, with in-line versioning costing 9.74%
  on ordinary queries.
* ⚠️ **Bi-temporal modelling alone does not fix this** — Graphiti's own Table 3 shows **−3.36%** on
  gpt-4o-mini for knowledge update. And ELAG shows latest-state accuracy **collapses** as versions
  accumulate while earliest-state stays 95%+ (primacy beats recency). So: **rewrite the retired
  fact's rendered text into the past tense at invalidation**, so a leak reads as history.

### 4.7 The answer — a bounded pack with a reported coverage estimate
Not "unlimited context". The corpus is unbounded; the window is not — 3 × 10⁹ nodes ≈ 3 × 10¹¹
tokens, and a 1 M-token window holds **0.00033%** of it.

* **Size the pack by measured sweep, not by max window.** OP-RAG: 47.25 F1 at 48 K vs 34.26 for
  full context at 117 K. Our LoCoMo sweep: 30→80%, **60→85%**, 90→83%, full→82%. Zep's independent
  knee: 15/5 = 77.06% at 756 tokens; 20/20 = 80.06% at 1,378; 30/30 = **+0.26 for 45% more tokens**.
* **Coverage is estimated and reported** — Chapman capture–recapture across independent retrievers,
  cross-checked by saturation and leakage. After §3.6 this is not a nicety; it is the *only* thing
  that converts an approximate index into a defensible accuracy claim.
* **Position-aware ordering** (best evidence at head and tail) and **distractor pruning** — a single
  near-miss distractor measurably degrades answers across 18 models. The mechanism matters: context
  rot is **a property of softmax normalisation, not a training-data gap**, so distractors do not
  merely waste tokens — they *arithmetically suppress* the correct document, and a bigger window
  cannot fix it. Precision in the pack is now citable rather than folklore.
* Swap the grounding gate: **MiniCheck-DeBERTa scores 72.6 balanced accuracy against our generic
  DeBERTa-MNLI's ~61, at identical size and cost.** Free +8–12 points. And stop planning
  full-corpus NLI: 3 × 10⁹ edges is **7.9 GPU-years**; verify at *answer* time (20–60 facts = 2–5 s).
* **Repack provenance**: ours is 440–520 B/edge (**1.31–1.56 TB** at 3 × 10⁹) and packs losslessly
  to ~12 B (**~36 GB**, 36–45×), because a span is a pointer, not a copy — today a signal yielding
  5 triples stores its sentence 6 times.

### 4.8 Writes — immutable base plus one delta level
Every peer-reviewed dynamic graph store is an in-memory design benchmarked on ~1 TB RAM (Aspen
needs **702 GB for 3.5 B vertices**). At our scale the viable shape is an **immutable NVMe base +
exactly one in-memory delta level** (read amplification exactly 2, versus ~5 for levelled LSM and
~50 for tiered), with **coarse-grained epoch/CoW snapshots** — fine-grained per-edge MVCC costs
2.0–5.7× on scans. Rebuild is affordable: FreshDiskANN's StreamingMerge handles a 7.5% change in
~8.5% of a full rebuild's time.

### 4.9 The sleeper — layout learned from the query log
Graph databases order vertices by graph structure because they do not own the workload. **We own
the workload.** Rabbit Order already gives **3.68× under neighbourhood sampling versus 1.31× on
full-graph analytics** — our access pattern benefits ~3× more from ordering than the papers
measure, *and we already compute a community hierarchy and throw it away*. Going further: run
recursive graph bisection over the **query × node co-retrieval** bipartite graph, so nodes
retrieved together are stored together. No graph engine on the market can do this, because none of
them sees the questions.

---

## 5. What is genuinely novel

The prior-art dive searched patents and the literature specifically for this. Findings: Hoppe's
screen-space-error patents **expired 2017-04-03**; **Epic never patented Nanite** (assignee search
returns 0); ~85% of a "compressed page map + dynamic loading" engine is 2004–2019 published work.
The one surface with **no prior art and no patent found** is:

> **a monotonic relevance-error bound over a coarsening hierarchy, spent against an LLM token
> budget.**

That is the *correct* reading of Nanite — its invention is not streaming, it is that the **error
budget is the loop invariant instead of a fixed k**, and that a monotonic parent-error invariant
makes refinement decisions local, stateless and parallel. Our §3.4 experiment killed the *geometric*
version of that bound. But the **statistical** version is exactly what our saturation +
capture–recapture coverage estimator already computes: refine until estimated residual recall falls
below a declared threshold. **Our coverage estimator *is* the relevance-error bound.** That
unification is the novel core, and it is the thing to build and publish.

Alongside it, four claims that survive scrutiny:

1. **Inverted index economics** — dense above, sparse below — justified by a 423-device-day
   measurement *and* by the LIMIT theorem. Everyone else embeds every leaf.
2. **Coverage as a first-class reported quantity.** After §3.6 this is the load-bearing accuracy
   claim, not a feature.
3. **Co-access layout learned from the query log** (§4.9).
4. **One hierarchy serving routing, compression order, page layout and prefetch.**

**Explicitly NOT claimed:** exact top-k by geometric pruning (REFUTED §3.4); that fusion repairs an
approximate index (REFUTED §3.6); that per-type id spaces compress a KG (REFUTED §3.7); that a
distance oracle solves multi-hop (REFUTED, §2.2c); that graph structure is transformational on
ordinary questions (VERIFIED ceiling: **+2.8 F1**).

---

## 6. What must be measured before building

| # | Experiment | Decides |
|---|---|---|
| **E1** | bits/edge vs N on a real 10⁸–10⁹-edge graph; recursive bisection / Rabbit / BV-reference vs our cheap orderings | whether the resident skeleton is 5 GB or 55 GB — the one experiment that can invalidate the architecture |
| **E2** | 4-level routing at 10⁷–10⁸ with beam and replication swept | whether §3.5's recovery survives four levels |
| **E3** | a genuinely independent BM25 leg vs the §3.6 stand-in, and a re-sweep of fusion weights at scale (LIMIT) | what accuracy we are allowed to claim |
| **E4** | MRL-64/256 truncation delta on *our* corpus (advertised −1.9% hides −7.7% retrieval-specific) | whether the 1.8 GB centroid table is honest |
| **E5** | co-access bisection on our real query log vs structural ordering | whether §4.9 is worth building |

**On evaluation itself** — the benchmark dive is unambiguous and we have already been burned:
expert humans agree on graded relevance at only **Fleiss κ ≈ 0.22** yet produce system rankings
correlated at **τ = 0.879**, so **only a paired Δ on frozen qrels is ever a claim; an absolute score
never is.** LLM judges look fine in aggregate (τ = 0.89) and **invert the top-5 ranking (τ = −0.40)
the moment you optimise against them.** Use paired permutation tests with bootstrap CIs (the sign
test we currently use is biased toward small p), report RBP residuals, and generate held-out
multi-hop questions path-first with execution verification (KGQAGen took the same recipe from 57%
to **96.3%** correctness).

---

## 7. Do these now, independent of everything above

1. **Elias-Fano the offsets** — 44.6% of topology cost today (§3.7).
2. **Fix the ArcadeDB page size** — 64 KB transferred to serve ~200 B (§4.1).
3. **Flip `BRAIN_VECTOR_FORMAT` to base64** — the flag already exists and production is 100% on the
   lossy JSON path: 7,964 B → 4,100 B per vector, **14.7 TB of pure waste at 3 × 10⁹**.
4. **Cap `TOPIC_AFFINITY` fan-out on the destination side** — one topic carries 4.9% of the graph.
5. **Dedupe edges (1.78×) and vectors (24%).**
6. **Swap DeBERTa-MNLI → MiniCheck-DeBERTa** — +8–12 points of balanced accuracy for free.
7. **Repack provenance** — 440 B/edge → ~12 B, lossless.
8. **Point the fast lane at `kgstore`** instead of the full-corpus matmul, and collapse the three
   fusion implementations into one.
9. **Retrieve at depth 60, not 30** — measured +5 points on LoCoMo, and the sweep says 90 is worse.

---

## 8. The honest limits of this document

* **E1 is unresolved and it is the load-bearing one.** Our compression measurements are at
  22.6 k nodes; the extrapolation is a confound we identified ourselves (§3.3).
* **Four of our own hypotheses were refuted this session.** That rate suggests more are wrong.
* **The MRL truncation delta on our corpus is unmeasured** and the public numbers are for other
  models.
* **The agent-memory field publishes no bytes/node, RAM/node or build time anywhere** — the largest
  explicitly-counted corpus found was ~15 k memory points. We are extrapolating past everyone.
* **Benchmark numbers in this space are not comparable, and LoCoMo specifically is broken.** An
  audit found **99 score-corrupting errors in 1,540 questions (6.4%)**, 24 wrong-speaker
  attributions, a **theoretical maximum score of ~93.6%**, and a judge that **accepted 62.81% of
  intentionally wrong answers**; **56% of per-category comparisons are indistinguishable from
  noise.** Mem0 advertises 92.5% — 1.1 points below a broken benchmark's own ceiling — and spans
  **62.47% to 92.5%** depending on who runs it, with LLM, judge, embedding model and hardware all
  undisclosed. LongMemEval measures *retrieval*, not memory, so our own 98.8% Recall@15 should be
  quoted only as a retrieval result. **The category currently has no uncontaminated benchmark**,
  which is why §6's "paired Δ on frozen qrels" rule is not pedantry.
* **A 2 B-vector integer-overflow cap sits in the newest disk-ANN work** (OdinANN/PipeANN, FAST '26)
  — the field's own tooling is not yet built for 3 × 10⁹ in one index, which is independent support
  for partitioning by tenant rather than building one global index.

---

*Sources: 30 parallel research dives with primary PDFs read (DiskANN, SPANN, FORA, SpeedPPR,
RaBitQ, MRL, HippoRAG 2, WebGraph, Zuckerli, GBBS, Aspen, Filtered-DiskANN, Highway Cover, CIDR'22
mmap, LIMIT, OP-RAG, NoLiMa, AeonG, MiniCheck, ALCE, Roaring, Kuzu, LDBC, Unicorn, GraphJet, and
others). Eight original experiments against live `atmos_kg`; harnesses in the session scratchpad.
Evokoa/Polygres/pgGraph identified by research and verified directly against their public README.*
