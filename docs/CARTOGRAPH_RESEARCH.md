# CARTOGRAPH — retrieval for billion-node knowledge graphs

**Draft 2, 2 Aug 2026.** Research + architecture proposal.
**Question:** how do we retrieve from a 2–3 billion node knowledge graph, on 24–64 GB of RAM,
with no accuracy loss — and beat the paged level-of-detail engine described in the talk.

Labels used throughout: **MEASURED** = we ran it, on real data, in this session. **VERIFIED** =
read out of a primary source, cited. **PROJECTED** = arithmetic on a measured constant, with the
assumption stated. **PROPOSED** = design, not built. **REFUTED** = we proposed it and our own
experiment killed it. There are two REFUTED items and they are the most useful part of this
document.

---

## 0. Executive summary

Their engine makes each graph access cheaper — compressed pages, a resident topology map, a
buffer pool, demand paging. That is real, competent systems engineering and we adopt the core of
it. It is not sufficient, because the cost of a k-hop query is governed by *how many* nodes it
touches, and compression does not change that number. On a hub-bearing knowledge graph — ours
has one edge type holding **39.6% of all edges** pointing at topic hubs (MEASURED) — a 6-hop
expansion touches billions of nodes however fast a page loads.

So the wedge is not a faster page. It is this:

> **In high dimensions, geometry cannot bound a search. Structure can.**

We measured both halves of that sentence this session. A metric bound over embedding clusters
prunes essentially nothing at 768-d — or at 256, 128 or 64-d (MEASURED, §3.4; this refuted our
own headline idea). Meanwhile a seed-driven graph push is bounded by 1/(αε) *independent of
corpus size* (VERIFIED). Therefore: **use vectors only to find seeds — approximately, cheaply,
hierarchically — and let the graph bound the work.** Everything else in the architecture follows
from that one sentence and from a budget arithmetic that says no per-node payload of any kind
fits in RAM at 3 × 10⁹, not even 1-bit embeddings.

---

## 1. Their architecture, reconstructed and assessed

| Claim in the talk | What it is, in systems terms |
|---|---|
| "a lightweight map that tells me *where* the data is, not what's inside" | **topology-only skeleton** resident: adjacency + offsets, no properties/text/vectors |
| "dynamically explore and load in more data based on what it needs" | **demand paging** through a buffer pool |
| "arrange data as a constant stream we call pages … compressed to fit inside the CPU cache" | **compressed, cache-aligned page layout**; sequential streaming instead of pointer chasing |
| "a 500 GB graph on a small laptop" | **semi-external memory**: working set in RAM, corpus on SSD |
| "six hops in milliseconds" on TRON | k-hop expansion on a **sparse, low-degree, near-static** graph |
| "the engine is fully open source" | storage engine open; the product is the layer above |

**Assessment.** The separation of topology from payload is the right instinct and we take it
outright. The rest is a good implementation of a well-established line: GraphChi (2012),
FlashGraph (2015), Mosaic (2017) for semi-external graph processing, and Boldi–Vigna's WebGraph
(2004) for compressed adjacency. The genuinely sharp *product* insight is that the LLM does not
need the graph, it needs the answer — so paging suffices and you can ship one binary that runs
on a laptop instead of a cluster. We keep that framing.

### 1.1 Five places it breaks

1. **Paging is a storage optimisation; it does not reduce work.** A k-hop expansion costs O(d̄ᵏ)
   touches. Compression divides the cost *per* touch and leaves the exponent alone. PROJECTED: at
   d̄ = 50 through a hub, a 6-hop ball is 1.6 × 10¹⁰ nodes — no page format survives that.
   MEASURED on our graph, the hub structure that does this is already present: `TOPIC_AFFINITY`
   is 44,006 of 111,047 edges.
2. **They traverse, then rank.** The expansion must be large enough to contain the answer and
   nothing bounds it but a cutoff. We rank, then traverse.
3. **No statement about recall.** Nothing lets the engine say *"I have seen everything
   relevant."* At 3 × 10⁹ nodes that is the only property that matters, because no human can
   audit the result.
4. **No notion of time.** A company's knowledge graph is mostly *superseded* facts. An engine
   without validity intervals returns the retracted fact and the true one with equal confidence.
5. **Favourable demos.** Wikipedia links and a blockchain transaction graph are sparse,
   near-static and single-tenant. An enterprise KG is hub-dense, continuously written, and
   multi-tenant.

None of this makes their engine bad. It makes it a **storage layer** — one of four layers this
problem needs.

---

## 2. The physics

### 2.1 Verified anchors (primary sources read directly)

| Result | Number | Source |
|---|---|---|
| Billion-point ANN, one workstation | 10⁹ pts, 128-d, **64 GB RAM**, >5,000 QPS, **<3 ms**, 95%+ 1-recall@1 | DiskANN, NeurIPS 2019 |
| Memory–disk hybrid ANN | **90% recall@1 and @10 in ~1 ms with 32 GB** at billion scale; 2× DiskANN at equal memory | SPANN, NeurIPS 2021 |
| Complete single-source PPR at scale | top-500 SSPPR on a **billion-edge** graph in **~5 s**, one commodity server | FORA, KDD 2017 |
| Push-based PPR | PowerPush <40 s where BePI needs 672 s (Orkut) | SpeedPPR, SIGMOD 2021 |
| Web-graph compression | **3.08 bits/link** (118 M nodes, 1 G links) | WebGraph, Boldi–Vigna |
| Social-graph compression | **~14 bits/edge** vs ~3 for web; Facebook ~20 bits/arc | Chierichetti et al.; Backstrom et al. |
| Community-aware reordering | **0.9–4.6 bits/edge** saved on poorly-ordered graphs; encoder choice matters more than ordering | arXiv 2605.21510 (2026) |
| Graph-RAG gain over strong dense | HippoRAG 2 **59.8** avg QA F1 vs NV-Embed-v2 **57.0**; retrieval R@5 **78.2 vs 73.4** | arXiv 2502.14802 |
| GraphRAG vs plain dense | Microsoft GraphRAG **49.6** avg F1 — *below* the dense baseline's 57.0 | same table |
| Deferring the LLM to query time | LazyGraphRAG index cost = vector-RAG cost = **0.1% of GraphRAG**; comparable global quality at **~700× lower query cost** | Microsoft Research |
| Matryoshka truncation | up to **14×** smaller embedding at equal accuracy | MRL, NeurIPS 2022 |
| Quantisation with guarantees | RaBitQ: asymptotically optimal error bound O(1/√D); extended RaBitQ gives B bits/dim at moderate rates | RaBitQ / extended RaBitQ |

Two of these should be read twice.

**HippoRAG 2 is the honest ceiling on "graph structure helps."** A well-built KG plus
Personalized PageRank buys **+2.8 average F1** over simply using a strong embedding model,
concentrated in multi-hop (MuSiQue 48.6 vs 45.7; 2Wiki 71.0 vs 61.5). Real, and not a multiple.
Anyone claiming graph RAG is transformational on ordinary questions is not measuring against a
strong dense baseline.

**Microsoft GraphRAG scores 49.6 where a dense baseline scores 57.0, on the same table.** The
most expensive index in the field — an LLM reading every chunk to extract entities and write
community summaries — *loses to an embedding model* on QA. Put beside LazyGraphRAG's 0.1%
index-cost result, the conclusion is blunt: **spend nothing at index time; spend the model at
query time.** Our write path (GLiNER2 + NLI, no LLM per signal) already assumes this. It is
worth knowing we were right for a reason we can now cite.

### 2.2 Budget arithmetic at 3 × 10⁹ (PROJECTED from measured constants)

| Payload layer | Bytes/node | At 3 × 10⁹ |
|---|---|---|
| embedding, JSON-6dp (our current default) | 7,964 | **22.3 TB** |
| embedding, float32 768-d | 3,072 | 8.6 TB |
| embedding, int8 768-d | 768 | 2.1 TB |
| embedding, MRL-256 int8 | 256 | 715 GB |
| embedding, binary 768-d | 96 | **268 GB** |
| embedding, PQ-48 | 48 | 134 GB |
| text + structured fields + row overhead | ~1,400 | 3.9 TB |

**Nothing per-node fits in RAM at 3 × 10⁹ — not even one bit per dimension.** This is the
hardest constraint in the problem and it forces the whole design: the resident structure can only
be *topology* plus a *hierarchy*. Never per-node payload.

NVMe budget (published QD1 ≈ 80 µs, QD32 ≈ 500 k IOPS):

| Budget | Strictly serial pointer-chase | Pipelined |
|---|---|---|
| 10 ms | 125 reads | 5,000 |
| 50 ms | 625 reads | 25,000 |

**Any design doing a dependent SSD read per hop is dead.** A design that batches has a wide
budget. This single table is why traversal must happen entirely in RAM and disk must be touched
once, at the end, in a batch.

Index-time cost, 3 × 10⁹ records at 300 tokens:

| Approach | Cost |
|---|---|
| LLM reads every record @ $0.10/M | **$90,000** |
| @ $0.60/M | $540,000 |
| @ $3.00/M | $2,700,000 |
| EmbeddingGemma at 82 texts/s (MEASURED, MPS) | **423 device-days** |

An LLM may not touch the index path. And embedding every leaf is itself a capital expense, so
the architecture must not *require* it (§4.4).

### 2.3 What "6 hops in milliseconds" reduces to

Achievable — for a **sparse, seed-bounded, approximate** walk over a resident topology. FORA
needs ~5 s for a *complete* single-source PPR on a billion-edge graph (VERIFIED), so anything
sub-second is necessarily local. That is a fine thing to build. It is not "traversing the whole
graph", and the difference matters when someone asks what happens on a hub.

---

## 3. Our own measurements

### 3.1 The graph (MEASURED)
`atmos_kg`: **22,607 nodes, 111,047 edge rows, 13,553 signals**. Unique directed pairs 62,383 —
**1.78× duplicate edge rows**, i.e. 44% of the edge table is redundant. Node embeddings:
**5,455 of 22,607 are exact duplicates (24%)**. Both are free storage wins available today.

```
TOPIC_AFFINITY 44,006   MENTIONS 26,794   HAS_TOPIC 13,317   SHARED_ENTITY 11,505
ENTITY_TOPIC    5,635   REL_has_event 4,188   REL_reported_by 2,177   …  REL_fixes 1
```

`TOPIC_AFFINITY` at 39.6% is hub-shaped and is exactly the structure that makes naive k-hop
traversal explode.

### 3.2 The retrieval stack today (MEASURED, prior work)
Hybrid dense (EmbeddingGemma-300M 768-d, hnswlib) + BM25 (`bm25s`) + 1-hop graph, weighted RRF
(1.0 / 0.8 / 0.3): **nDCG@10 0.846, MRR 0.903, 31 ms** on independently-judged pooled qrels.
LongMemEval-S recall@15 **98.8%**; BEAM-1M recall 66.5%; LoCoMo **85%** at depth 60.

### 3.3 How compressible is our topology? (MEASURED)

Delta+varint CSR over the real edge list, four orderings, gap-stream bits per encoded edge:

| N (BFS-ball subgraphs) | natural | degree | BFS | community (LP) | hubs+community |
|---|---|---|---|---|---|
| 2,000 | 20.33 | 14.68 | 17.54 | 17.31 | **14.91** |
| 8,000 | 16.64 | 13.73 | 15.63 | 13.99 | **13.24** |
| 22,607 (full) | 18.01 | 14.15 | 16.47 | 16.05 | **13.60** |

**hubs-first + community ordering is best, at 13.6 bits/edge.** Interval/run encoding (WebGraph's
"intervalise" step) made it *worse* (19–21 bits): a knowledge graph has almost no runs of
consecutive neighbour ids. Useful negative result — do not port WebGraph wholesale.

**The part that matters more than the table.** Mean gap grows roughly linearly with N under every
ordering (degree order: 81 at N=2,000 → 1,410 at N=22,607). Bits/edge only *looked* flat because
two effects cancelled — gaps grew while average degree also grew (1.45 → 2.76), amortising the
per-list length prefix. **So the flat curve is a confound, and the naive extrapolation to
3 × 10⁹ that fell out of it (7–11 bits/edge) is not trustworthy.** A locality-preserving order
keeps mean gap roughly constant in N — that is precisely why web graphs hold ~3 bits/link at
118 M nodes. None of the four cheap orderings does that on our data.

**Conclusion:** at 3 × 10⁹ a real locality-optimising order (Gorder, recursive graph bisection,
or BV reference encoding) is **mandatory, not an optimisation**, and the question cannot be
settled at 22.6 k nodes. Experiment **E1**.

Bounding cases for 14.7 × 10⁹ edges: at 14 bits/edge → **24 GB**; at 30 (no locality) → **55 GB**;
at 3 (web-graph quality) → **5.1 GB**. The feasibility of a resident skeleton lives inside that
range, and E1 decides where.

### 3.4 REFUTED: the admissible-bound pyramid (our own headline idea)

The proposal was: store a centroid and a radius per community, and prune any subtree whose
*upper bound* on achievable cosine falls below the current k-th best — giving provably exact
top-k while touching ~10⁻⁶ of the graph. It is the metric-tree/ball-tree bound, and it is the
"Nanite error bound, but for relevance" idea.

Measured on our real 768-d vectors, k-means pyramid, top-10:

| dim | median cluster radius (rad) | corpus scanned by exact B&B | exact by *score* |
|---|---|---|---|
| 768 | 0.837 | **75.4%** | 1.000 |
| 256 | 0.737 | 73.0% | 1.000 |
| 128 | 0.702 | 72.8% | 1.000 |
| 64 | 0.743 | 74.7% | 1.000 |

(π/2 = 1.571 is the maximum possible radius.)

**The bound is provably admissible — returned scores match brute force exactly, 1.000 at every
dimension — and it prunes almost nothing.** Clusters span roughly half the sphere, so the
triangle-inequality bound is wildly optimistic. Truncating to 256/128/64-d does not help: the
curse is in the *intrinsic* dimension of the embedding manifold, not the ambient dimension. This
is the same reason DiskANN and HNSW use proximity graphs rather than ball trees, and it kills the
exact-top-k claim outright.

*(Method note: a first pass reported "exactness 0.93" and looked like a correctness bug. It was
not — 24% of our vectors are exact duplicates, so tied cosines make the returned **ids** differ
while the returned **scores** are identical. Comparing score multisets rather than id sets gives
1.000. The harness was right and the metric was wrong.)*

**What survives:** approximate routing. Probing the top-m clusters by centroid similarity —
SPANN's design, VERIFIED at billion scale — gives, on our data:

| dim | m=4 | m=8 | m=16 | L1 centroid RAM at 3 × 10⁹ |
|---|---|---|---|---|
| 768 | 0.872 | 0.898 | 0.917 | 22.0 GB |
| 256 | 0.861 | 0.893 | 0.909 | 7.3 GB |
| 128 | 0.847 | 0.885 | 0.907 | 3.7 GB |
| **64** | 0.847 | **0.887** | 0.911 | **1.8 GB** |

**MRL-64 int8 centroids keep ~99% of the routing quality at 1/12 the RAM.** That is a real,
measured design decision: route on 64-d, rerank on full precision from disk.

### 3.5 MEASURED: does routing survive a multi-level pyramid?

At 3 × 10⁹ one flat level is impossible (100 leaves/cluster ⇒ 30 M centroids to scan). So routing
must happen at every level, and the danger is compounding. Two-level pyramid over the real
vectors, compared **at equal corpus scanned**:

| strategy | probe | recall@10 | corpus scanned |
|---|---|---|---|
| FLAT (226 clusters) | m=8 | **0.862** | 4.94% |
| 2-LEVEL | M=1, m=8 | 0.785 | 4.76% |
| 2-LEVEL | M=3, m=8 | 0.848 | 4.93% |
| **2-LEVEL + boundary replication** | M=3, m=8 | **0.861** | 4.94% |

**Probing only the single best supercluster loses ~8 recall points per level. Widening the beam
to 3 and replicating each leaf cluster under its second-nearest supercluster recovers flat-level
recall at identical scan cost** (replication factor 2.0× on *pointers*, not data). This is
SPANN's posting-list augmentation, reproduced on our data, and it is the setting a 4-level
pyramid must use.

### 3.6 REFUTED: "fusion will absorb the ANN's error"

The convenient assumption was that a 0.86-recall dense leg costs little end-to-end because the
lexical and graph legs catch what it drops. Measured, against the same pipeline run with an
*exact* dense leg:

| m | dense leg alone | FUSED (dense+lexical+graph) |
|---|---|---|
| 4 | 0.863 | 0.851 |
| 8 | 0.898 | 0.892 |
| 16 | 0.909 | 0.905 |
| 32 | 0.919 | 0.916 |

**Fusion repairs nothing** — fused agreement tracks the dense leg's agreement almost exactly, and
is marginally *lower*. RRF re-ranks; it does not resurrect an item that no leg retrieved, and the
graph leg is seeded from the dense output so it inherits the error.

*Limitation, stated: the lexical leg in this harness is a random projection of the same vectors,
which is a weak form of independence. A real BM25 leg over full text is genuinely independent and
should recover more. That is experiment **E3** — and until it is run, the honest position is that
end-to-end accuracy rests on routing recall itself, not on fusion magic.*

### 3.7 REFUTED: type-partitioned adjacency — and where the bytes actually go

A knowledge graph has a fact a web graph does not: edges are **typed**, and each type's
destinations live in a small homogeneous id space. `HAS_TOPIC` only ever points at topics (140 of
them, MEASURED). Under one global id space that edge costs log₂(N); under a per-type space it
should cost log₂(140). It looked like free compression.

Measured, same encoder, directly comparable:

| | bits/edge |
|---|---|
| global CSR, hubs+degree order | **25.99** |
| type-partitioned (17 per-type CSRs) | **36.81** (+41.6% — *worse*) |

`HAS_TOPIC` cost **48 bits/edge** despite a 140-wide destination space. The reason is immediate
once seen: **splitting by type fragments the adjacency into 17 sparse CSRs, each paying a full
offset array**, and our per-(source,type) out-degree is ≈1, so 32 bits of offset is amortised
over a single edge.

That mistake located the real cost. Decomposing the 25.99:

| component | bits/edge | share |
|---|---|---|
| **offset array (4 B/node)** | **11.60** | **44.6%** |
| gap stream (delta+varint) | 14.39 | 55.4% |

**Nearly half the topology cost is the offset array, not the edges.** Elias-Fano offsets cost
≈ 2 + log₂(E/N) ≈ **3.5 bits/node = 1.26 bits/edge**, which removes 10.3 bits/edge — a larger win
than every vertex ordering we tested combined (best ordering saved 4.4 bits/edge). PROJECTED at
3 × 10⁹: offsets fall from **11.2 GB to 1.2 GB**.

This generalises into a rule the literature does not emphasise, because most benchmark graphs have
degree 20–50 where offsets amortise away: **at low average out-degree, offset encoding dominates;
at high degree, vertex ordering dominates. Ours is 2.76.** Optimise the one your graph is in.

### 3.8 MEASURED: the structural bound holds on our hub-heavy graph

The governing principle claims structure bounds the work where geometry cannot. That is a theorem
about pushed *mass*; it says nothing about a real graph where 39.6% of edges point at ~140 topic
hubs. So we ran real ACL push (α=0.15, ε=1e-5, 4 seeds, 20 trials) on BFS-ball subgraphs:

| N | edges | pushes | touched | touched % | with degree cap 64: pushes / touched |
|---|---|---|---|---|---|
| 2,000 | 8,964 | 39,468 | 1,754 | 87.7% | 71,790 / 689 |
| 8,000 | 47,803 | 28,328 | 6,269 | 78.4% | 43,780 / 6,180 |
| 22,607 | 111,047 | **29,411** | 8,495 | **37.6%** | 42,109 / 8,795 |

**Pushes stay flat — 29,411 at full size, 4.4% of the theoretical 666,667 bound — while N grows
11×, and touched% falls from 87.7% to 37.6%.** Touched-node count grows as ≈ N^0.65, i.e.
sublinearly and heading for a plateau, which is what the flat push count requires. PROJECTED at
3 × 10⁹, touched ≤ pushes × degree ≈ 10⁵ nodes = **0.003% of the corpus**.

Note the degree cap **increases** pushes (29k → 42k) without reducing touched nodes: removing hub
shortcuts makes the walk work harder locally. **The hub cap is a ranking-quality control, not a
performance optimisation** — do not justify it on cost.

---

## 4. CARTOGRAPH — the architecture

### 4.1 The governing principle

> **Geometry cannot bound the search in high dimensions (MEASURED §3.4: 75% scanned at every
> dimension). Structure can (VERIFIED: ACL push is bounded by 1/(αε) independent of N).**
> So: find seeds approximately with vectors, then let the graph bound the work.

This inverts the usual arrangement where the vector index is the workhorse and the graph is a
bonus feature. Every layer below follows from it.

### 4.2 Layer 1 — hierarchical approximate routing (seeds only)

A ~4-level community/k-means pyramid over 3 × 10⁹ leaves (branching ≈ 100: 30 M → 300 k → 3 k →
30). Per supernode: an **MRL-64 int8 centroid** (§3.4), size/mass stats, child range, page
offset. Routing uses **beam M ≥ 3 per level with boundary replication** (§3.5, non-negotiable —
M=1 costs 8 points per level). Resident cost **≈ 1.8 GB** for L1 centroids, which fits.

This layer's job is *only* to produce a few hundred good seeds. It is explicitly approximate and
its recall/cost curve is measured, not assumed.

### 4.3 Layer 2 — traversal that never touches the disk

Topology-only CSR, delta+varint gap stream in hubs-first+community order (MEASURED best, §3.3),
with **Elias-Fano offsets** — which §3.7 shows is the single largest compression lever at our
degree, worth 10.3 bits/edge against the best ordering's 4.4. Resident.

PPR = ACL local push over that array. MEASURED on our real hub-heavy graph (§3.8): **29,411
pushes at full corpus size, flat as N grows 11×, 4.4% of the theoretical 666,667 bound**;
PROJECTED touched-set at 3 × 10⁹ ≈ 10⁵ nodes = 0.003% of the corpus. Zero SSD I/O during
expansion. Payload fetched **only for the final top-k**, batched — 200 records ≈ 16 ms serial,
≈ 0.4 ms pipelined (§2.2).

Hub control is mandatory given §3.1: degree-capped push, trust-weighted edges (both already
built), hubs hoisted to the front of the id space (which is also the best compression order).

### 4.4 Layer 3 — invert the index: dense at the top, sparse at the leaves

Embedding 3 × 10⁹ leaves costs **423 device-days** on our encoder (MEASURED). The pyramid does
not need it — only ~30 M supernodes need centroids (≈1% of the corpus), which is tractable. At
leaf level, run the **postings + BM25** index, which costs one pass over the text and no model.

Justified on our own evidence, not only on cost: BM25 contributed **+3.2 pp precision@20** in our
fusion ablation, and the uncapped postings index took `event_ordering` evidence recall from
**3.0% → 21.7%** — a job no ranker of any kind can do. Dense retrieval earns its cost where the
candidate set is small and semantic; it does not earn it 3 × 10⁹ times.

Vectors that do exist: MRL-256 int8 (**715 GB**, 4× cheaper than float32), full precision read
from disk for the final few hundred only — the DiskANN/SPANN pattern, verified at billion scale.

### 4.5 Layer 4 — one structure, four jobs

The community hierarchy is simultaneously (1) the routing index, (2) the compression order
(MEASURED best on our graph), (3) the disk page layout — a leaf community is one contiguous page,
so descending into it is **one sequential read** rather than d̄ random reads — and (4) the
prefetch predictor, since the descent knows which children it will open next. Building one
artefact that serves all four is the leverage. Their engine has (2) and (3), and pays for (1)
with traversal.

### 4.6 Layer 5 — the answer is an evidence pack with a coverage proof

Where we are already ahead and should stay ahead. The honest claim is **not** "unlimited
context" but **constant-size context with corpus-independent recall**:

* retrieval **saturates** instead of taking top-k, and reports what it truncated;
* coverage is **estimated, not asserted** — Chapman capture–recapture across independent
  retrievers, cross-checked by saturation and leakage;
* every claim carries provenance and passes an NLI grounding gate;
* MEASURED: retrieved top-60 (85%) beats *the entire conversation in context* (82%) on LoCoMo.

Given §3.6, the coverage machinery is not a nicety — it is the only thing that converts an
approximate index into a defensible accuracy claim.

### 4.7 The sleeper — layout learned from the query log

Graph databases order vertices by graph structure because they do not own the workload. **We own
the workload.** Run recursive graph bisection over the *query × node* co-retrieval bipartite
graph (Facebook's index-compression technique, applied to pages rather than postings). Nodes
retrieved together get stored together, improving page-fault rate *and* compression at once, and
improving with usage. No graph engine on the market can do this, because none of them sees the
questions.

---

## 5. What is genuinely novel, stated so it can be attacked

1. **Inverted index economics** — dense above, sparse below — justified by our own ablations and
   by a 423-device-day cost measurement. Everyone else embeds every leaf.
2. **Co-access layout learned from the query log** (§4.7).
3. **Coverage as a first-class, reported quantity.** Every competitor reports what it found; none
   reports what fraction of what exists it found. After §3.6 this is the load-bearing accuracy
   claim, not a feature.
4. **One hierarchy serving routing, compression order, page layout and prefetch.**
5. The **principle** in §4.1, with both halves measured rather than asserted.

**Explicitly NOT claimed:** exact top-k by geometric pruning (REFUTED, §3.4); that fusion repairs
an approximate index (REFUTED, §3.6); that graph structure is transformational on ordinary
questions (VERIFIED ceiling: +2.8 F1, §2.1).

---

## 6. What must be measured before building

| # | Experiment | Decides |
|---|---|---|
| **E1** | bits/edge vs N on a real 10⁸–10⁹-edge graph; Gorder / recursive bisection / BV-reference vs our cheap orderings | whether the resident skeleton is 5 GB or 55 GB — i.e. whether the design holds at all |
| **E2** | 4-level routing at 10⁷–10⁸ with beam and replication swept | whether §3.5's recovery survives four levels rather than two |
| **E3** | a genuinely independent BM25 leg vs the random-projection stand-in of §3.6 | whether end-to-end loss is smaller than routing loss, or equal to it |
| **E4** | hub degree distribution at scale; recall cost of the degree cap | whether the traversal budget survives real hubs |
| **E5** | co-access bisection on our real query log vs structural ordering | whether §4.7 is worth building |

E1 is the one that can invalidate the architecture. E3 is the one that decides what accuracy we
are allowed to claim.

---

## 7. Immediately actionable, independent of any of the above

* **Elias-Fano the offsets** — biggest single lever, 44.6% of topology cost today (§3.7).
* **Dedupe edges**: 1.78× duplicate rows in `kg_edges` (MEASURED) — 44% of that table.
* **Dedupe vectors**: 24% of node embeddings are exact duplicates (MEASURED).
* **Switch vector encoding**: JSON-6dp → base64 float32 is already a flag
  (`BRAIN_VECTOR_FORMAT`); 7,964 B → 4,100 B per node, and MRL-256 int8 would be 256 B.
* **Order the CSR hubs-first + community** — measured best on our graph today.
* **Route on MRL-64, rerank on full precision** — 99% of routing quality at 1/12 the RAM (§3.4).
* **Beam ≥ 3 with boundary replication** wherever a hierarchy is used (§3.5) — M=1 costs 8 points
  of recall per level, and that is a silent loss.

---

*Draft 2. §2.1 verified from primary sources; §3.1–3.6 measured this session; §4 proposed and
unbuilt. Two of our own hypotheses were refuted by our own experiments and are recorded as such.*
