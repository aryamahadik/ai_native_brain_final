# CARTOGRAPH — a bounded-error relevance engine for billion-node knowledge graphs

**Status:** research + architecture proposal. Draft 1, 2 Aug 2026.
**Question it answers:** how do we retrieve, with no accuracy loss, from a 2–3 billion node
knowledge graph, on a machine with 24–64 GB of RAM — and beat the paged-LOD graph engine
described in the talk.

Everything labelled **MEASURED** was run by us against real data or read out of a primary
source. Everything labelled **PROJECTED** is arithmetic on top of a measured constant, and its
assumptions are stated. Everything labelled **PROPOSED** is design that has not been built.
Where a number could not be verified it says so.

---

## 0. The one-paragraph answer

Their engine makes each graph access *cheaper* (compressed pages, a resident topology map, a
buffer pool). That is real engineering and it is not enough, because a k-hop query's cost is
governed by *how many* nodes it touches, and compression does not reduce that number. On a
hub-bearing knowledge graph — ours has a single edge type holding **40% of all edges** and
pointing at topic hubs (MEASURED) — a 6-hop expansion touches billions of nodes no matter how
fast a page loads. So we do not compete on page speed. **We remove the traversal.** We build a
multi-resolution *relevance* pyramid over the graph and answer queries by best-first descent
with an **admissible bound**, which returns a provably correct top-k while examining ~10⁻⁶ of
the graph, then touches the disk exactly once per returned record. Level-of-detail applied to
the relevance field instead of to the bytes.

---

## 1. Their architecture, reconstructed

From the talk, the design is:

| Claim in the talk | What that is, in systems terms |
|---|---|
| "a lightweight map that tells me *where* the data is, not what's inside" | a **topology-only skeleton**: adjacency + offsets, resident; properties/text/vectors excluded |
| "dynamically explore and load in more data based on what it needs" | **demand paging** through a buffer pool |
| "arrange your data like a constant stream that we call pages … compressed to fit inside the CPU cache" | **compressed, cache-line-aligned page layout** with sequential streaming; page size tuned to L2/L3 |
| "500 GB graph on a small laptop" | **semi-external memory**: working set in RAM, corpus on SSD |
| "six hops in milliseconds" on TRON | k-hop expansion on a **sparse, low-degree** graph |
| "the engine is fully open source" | the storage engine is the open artefact; the product is the layer above |

**This is a good implementation of a well-established idea.** Semi-external graph processing
with compressed adjacency and sequential streaming is the GraphChi (2012) / FlashGraph (2015) /
Mosaic (2017) line of work, and the compressed-adjacency half is Boldi–Vigna's WebGraph (2004).
The separation of topology from payload is the correct instinct and we adopt it outright.

**What is genuinely smart about it as a product:** the observation that the LLM does not need
the graph, it needs the answer — so paging is sufficient, and you can therefore ship a single
binary that runs on a laptop rather than a cluster. That framing is right and we keep it.

### 1.1 Where it breaks

1. **Paging is a storage optimisation. It does not reduce work.** Cost of a k-hop expansion is
   O(d̄ᵏ) node touches. Compression divides the cost *per touch*; it leaves the exponent alone.
   MEASURED on our own graph (§3.3): mean degree 2.76 over unique pairs, but the degree
   distribution is not the story — `TOPIC_AFFINITY` alone is 44,006 of 111,047 edges and lands
   on a small set of topic hubs. PROJECTED: at d̄ = 50 through a hub, a 6-hop ball is
   1.6 × 10¹⁰ nodes. No page format survives that.
2. **They traverse, then rank.** Relevance is applied after expansion, so the expansion has to
   be big enough to contain the answer, and nothing bounds it except a cutoff.
3. **No statement about recall.** There is no way for the engine to say *"I have seen everything
   relevant"*. At 3 × 10⁹ nodes that is the only property that matters, because nobody can audit
   the answer by hand.
4. **Nothing about time.** A knowledge graph of a company is mostly *superseded* facts. An engine
   with no notion of validity intervals retrieves the true fact and the retracted one with equal
   confidence.
5. **The demos are favourable.** Wikipedia links and a blockchain transaction graph are sparse,
   near-static, and single-tenant. An enterprise KG is dense in hubs, continuously written, and
   multi-tenant.

None of this makes their engine bad. It makes it a **storage layer**, which is one of the four
layers this problem needs.

---

## 2. The physics — what is actually possible

### 2.1 Verified anchors (primary sources, read directly)

| Result | Number | Source |
|---|---|---|
| Billion-point ANN on one workstation | 10⁹ points, 128-d, **64 GB RAM**, >5,000 QPS, **<3 ms mean**, 95%+ 1-recall@1 | DiskANN, NeurIPS 2019 (paper read) |
| Memory–disk hybrid ANN | **90% recall@1 and @10 in ~1 ms with 32 GB** on three billion-scale sets; 2× faster than DiskANN at equal memory | SPANN, NeurIPS 2021 (paper read) |
| Exact-ish single-source PPR at scale | top-500 SSPPR on a **billion-edge** Twitter graph in **~5 seconds**, one commodity server | FORA, KDD 2017 (paper read) |
| Push-based PPR | PowerPush answers in <40 s what BePI needs 672 s for (Orkut) | SpeedPPR, SIGMOD 2021 (paper read) |
| Web-graph compression | **3.08 bits/link** (WebBase, 118 M nodes, 1 G links); transposed 2.89 | WebGraph, Boldi–Vigna |
| Social-graph compression | **~14 bits/edge** vs ~3 for web; Facebook full graph ~20 bits/arc | Chierichetti et al. / Backstrom et al. |
| Community-aware reordering | **0.9–4.6 bits/edge saved** on poorly-ordered graphs; encoder choice matters more than ordering | arXiv 2605.21510 (2026) |
| Graph-RAG gain over strong dense | HippoRAG 2 **59.8** avg QA F1 vs NV-Embed-v2 **57.0**; retrieval R@5 **78.2 vs 73.4** | HippoRAG 2, arXiv 2502.14802 |
| Microsoft GraphRAG vs plain dense | GraphRAG **49.6** avg F1 — *below* NV-Embed-v2's 57.0 and below BM25-beating dense baselines | same table |
| Deferring the LLM to query time | LazyGraphRAG index cost = **vector-RAG cost = 0.1% of GraphRAG**; comparable global-query quality at **~700× lower query cost** | Microsoft Research blog |
| Matryoshka truncation | up to **14×** smaller embedding at equal accuracy (ImageNet-1K) | MRL, NeurIPS 2022 |
| Quantisation with guarantees | RaBitQ: asymptotically optimal error bound, O(1/√D); extended RaBitQ gives B bits/dim for moderate rates (4×, 8×) | RaBitQ / extended RaBitQ (papers read) |

Two of these deserve to be read twice.

**HippoRAG 2 is the honest ceiling on "graph structure helps".** A well-built KG plus
Personalized PageRank buys **+2.8 F1** over simply using a strong embedding model, concentrated
in multi-hop (MuSiQue 48.6 vs 45.7, 2Wiki 71.0 vs 61.5). It is real and it is not a multiple.
Anyone claiming graph RAG is transformational on ordinary questions is not measuring against a
strong dense baseline.

**Microsoft GraphRAG scores 49.6 against a dense baseline's 57.0 on the same table.** The most
expensive index in the field — an LLM reading every chunk to extract entities and write
community summaries — *loses to an embedding model* on QA. Combined with LazyGraphRAG's 0.1%
index-cost result, the conclusion is not subtle: **spend nothing at index time and spend the
model at query time.**

### 2.2 The budget arithmetic (PROJECTED, from measured constants)

At N = 3 × 10⁹ and our measured degree, storage per layer:

| What | Bytes/node | At 3 × 10⁹ |
|---|---|---|
| embedding, JSON-6dp (our current default) | 7,964 | **22.3 TB** |
| embedding, float32 768-d | 3,072 | 8.6 TB |
| embedding, int8 768-d | 768 | 2.1 TB |
| embedding, MRL-256 int8 | 256 | **715 GB** |
| embedding, binary 768-d | 96 | 268 GB |
| embedding, PQ-48 | 48 | 134 GB |
| text + structured fields + row overhead | ~1,400 | 3.9 TB |

**Nothing at leaf level fits in RAM at 3 × 10⁹ — not even 1-bit embeddings (268 GB).** That is
the single hardest constraint and it forces the design: the resident structure can only be
*topology* plus a *hierarchy*, never per-node payload.

Query budget on NVMe (published QD1 ≈ 80 µs, QD32 ≈ 500 k IOPS):

| Time budget | Strictly serial pointer-chase | Pipelined (queue depth) |
|---|---|---|
| 10 ms | 125 reads | 5,000 |
| 50 ms | 625 reads | 25,000 |

So a 50 ms query may touch a few hundred pages if it chases them one at a time, or tens of
thousands if it can issue them in parallel. **Any design that does a dependent SSD read per hop
is dead**; any design that batches its reads has a wide budget.

Index-time cost at 3 × 10⁹ records, 300 tokens each:

| Approach | Cost |
|---|---|
| LLM reads every record @ $0.10/M | **$90,000** |
| @ $0.60/M | $540,000 |
| @ $3.00/M | $2,700,000 |
| encoder-only (our GLiNER2 + NLI path) | no per-token price; compute-bound |
| EmbeddingGemma at 82 texts/s (MEASURED, MPS) | **423 device-days** for 3 × 10⁹ |

**Two conclusions.** (a) An LLM may not touch the index path — this is what LazyGraphRAG proved
independently and what our write path already assumes. (b) Embedding every leaf is itself a
capital expense; the architecture must not *require* it (see §4.4).

### 2.3 What the talk's own claim reduces to

"6 hops in milliseconds on a laptop" is achievable — for a **sparse, low-degree, seed-bounded**
walk over a resident topology. FORA needed ~5 s for a *complete* single-source PPR on a
billion-edge graph, so anything sub-second is necessarily local and approximate. That is a fair
thing to build; it is not a fair thing to describe as traversing the whole graph.

---

## 3. Where we stand today (MEASURED)

### 3.1 The graph
`atmos_kg`: **22,607 nodes, 111,047 edge rows, 13,553 signals**. Unique directed pairs: 62,383 —
i.e. **1.78× duplicate edge rows**, which is 44% pure waste in the edge table.

Edge-type distribution (MEASURED):

```
TOPIC_AFFINITY 44,006   MENTIONS 26,794   HAS_TOPIC 13,317   SHARED_ENTITY 11,505
ENTITY_TOPIC    5,635   REL_has_event 4,188   REL_reported_by 2,177   …  REL_fixes 1
```

`TOPIC_AFFINITY` is 39.6% of the graph and is hub-shaped. **This is the structure that would
make a naive k-hop traversal explode**, and it is the reason we design for bounded relevance
rather than bounded depth.

### 3.2 The retrieval stack
Hybrid dense (EmbeddingGemma-300M, 768-d, hnswlib) + BM25 (`bm25s`) + a 1-hop graph leg, fused
with weighted RRF (1.0 / 0.8 / 0.3). MEASURED nDCG@10 **0.846**, MRR 0.903, **31 ms**, on
independently-judged pooled qrels. Local-push ACL PPR. LazyKG keeps RAM O(nodes touched).
Benchmarks: LongMemEval-S recall@15 **98.8%**, BEAM-1M recall **66.5%** / judged 52.4%, LoCoMo
**85%** at depth 60, LongBench v2 61.7%.

### 3.3 Original measurement: how compressible is our topology?

Delta+varint CSR over the real edge list, four vertex orderings, gap-stream bits per encoded
edge (offsets reported separately):

| N (BFS-ball subgraphs) | natural | degree | BFS | community (LP) | hubs+community |
|---|---|---|---|---|---|
| 2,000 | 20.33 | 14.68 | 17.54 | 17.31 | **14.91** |
| 4,000 | 17.55 | 14.15 | 16.06 | 16.14 | **14.10** |
| 8,000 | 16.64 | 13.73 | 15.63 | 13.99 | **13.24** |
| 16,000 | 16.88 | 13.79 | 15.87 | 14.85 | **12.90** |
| 22,607 (full) | 18.01 | 14.15 | 16.47 | 16.05 | **13.60** |

**hubs-first + community order is the best encoder ordering on our graph, at 13.6 bits/edge.**
Interval/run encoding (BV's "intervalise" step) made it *worse* (19–21 bits) — a knowledge graph
has almost no runs of consecutive neighbour ids, unlike a web graph. That is a useful negative
result: do not port WebGraph wholesale.

**And now the part that matters more than the table.** Mean gap under every ordering grows
roughly linearly with N:

| N | natural | degree | BFS | community | hubs+comm |
|---|---|---|---|---|---|
| 2,000 | 729 | 81 | 444 | 498 | 227 |
| 22,607 | 4,609 | 1,410 | 3,154 | 4,577 | 1,756 |

Bits/edge looked flat only because two effects cancelled — gaps grew while average degree also
grew (1.45 → 2.76), amortising the per-list length prefix. **So the flat curve is a confound,
not evidence of locality, and the naive extrapolation to 3 × 10⁹ (which came out at 7–11
bits/edge) is not trustworthy.** A locality-preserving order keeps the mean gap roughly constant
in N — that is exactly why web graphs hold ~3 bits/link at 118 M nodes. None of the four cheap
orderings we tried does that on our data.

**Honest conclusion:** at 3 × 10⁹ a real locality-optimising order (Gorder, recursive graph
bisection, or BV reference encoding with a window) is **mandatory, not an optimisation**, and
the question cannot be settled at 22.6 k nodes. It is experiment E1 in §6.

Bounding cases, for scale: 14.7 × 10⁹ edges at 14 bits/edge = **24 GB**; at 30 bits/edge (what
you get with no locality) = **55 GB**; at 3 bits/edge (web-graph quality) = **5.1 GB**. The
entire feasibility of a resident skeleton sits inside that range.

---

## 4. CARTOGRAPH — the proposed architecture

Five layers. The first is the one that is genuinely new.

### 4.1 Layer 1 — the relevance pyramid, with an admissible bound (PROPOSED, the core idea)

Build a multi-level community hierarchy (Leiden, branching ≈ 100, so ~4 levels above 3 × 10⁹
leaves: 30 M → 300 k → 3 k → 30). Each supernode carries:

* a **centroid** (int8 MRL-256 — 256 B)
* a **radius**: the maximum angular distance from that centroid to any descendant
* a **term sketch**: a small roaring/Bloom summary of its descendants' high-IDF terms
* PPR mass, degree stats, child range, page offset

Query = **best-first branch-and-bound descent**. Maintain a top-k heap; expand the supernode
with the highest *upper bound* on achievable relevance; prune any subtree whose upper bound
falls below the current k-th best.

The bound is the standard metric-tree bound and it is **admissible**: for cosine, no descendant
of S can score better than `cos(max(0, ∠(q, c_S) − radius(S)))`. The lexical side bounds
symmetrically off the term sketch (a subtree cannot beat a BM25 score its sketch cannot reach).

Two consequences:

* **Work** is O(beam × branching × depth). PROJECTED at 3 × 10⁹: **1,600 supernodes at beam 4,
  25,600 at beam 64 — 5 × 10⁻⁷ to 8 × 10⁻⁶ of the graph.**
* **Correctness is not heuristic.** With an admissible bound the descent returns the *exact*
  top-k of the scoring function. Every published LOD-style graph engine prunes by guess; this
  prunes by proof. That is the difference between "fast" and "fast and still right", and it is
  the claim we can defend that nobody else is making.

Resident cost: 30 M + 300 k + 3 k supernodes × 320 B ≈ **9 GB** (PROJECTED), or ~4.5 GB with
binary centroids at L1, or ~3 GB at branching 300.

This is the talk's video-game analogy taken **literally rather than loosely**. Nanite does not
merely stream geometry: it builds a *cluster hierarchy* and culls by a *bounded screen-space
error*. Streaming is the consequence; the error bound is the invention. Our error metric is
relevance instead of pixels.

### 4.2 Layer 2 — one structure, four jobs

The community hierarchy is simultaneously:

1. the **navigation index** (§4.1),
2. the **compression order** — community/hubs-first ordering was our best encoder ordering
   (MEASURED, §3.3),
3. the **disk page layout** — a leaf community is one contiguous page, so descending into it is
   *one sequential read*, not d̄ random reads,
4. the **prefetch predictor** — the descent knows which children it is about to open.

Building one artefact that serves all four is the leverage. Their engine has (2) and (3) and
pays for (1) with traversal.

### 4.3 Layer 3 — traversal never touches the disk

Topology (ids only) resident in community-ordered delta+varint CSR. PPR is ACL local push over
that array — MEASURED bound 1/(αε) = **666,667 pushes** at α=0.15, ε=1e-5, *independent of N*.
Payload is fetched **only for the final top-k**, batched: 200 records ≈ 16 ms strictly serial,
≈ 0.4 ms pipelined (§2.2). No dependent read per hop, anywhere.

Hub control is not optional given §3.1: degree-capped push, trust-weighted edges (we already
have both), and hub nodes hoisted to the front of the id space (MEASURED: best ordering).

### 4.4 Layer 4 — invert the index: dense at the top, sparse at the leaves (PROPOSED)

Embedding 3 × 10⁹ leaves costs 423 device-days on our current encoder (MEASURED throughput).
The pyramid does not need it: **only ~30 M supernodes need centroids** (≈ 1% of the corpus),
which is a tractable job. At leaf level, run the *postings + BM25* index, which costs one pass
over the text and no model at all.

This is defensible on our own evidence, not just on cost: BM25 contributed **+3.2 pp
precision@20** in our fusion ablation, and the uncapped postings index is what took
`event_ordering` evidence recall from **3.0% → 21.7%** — a job no ranker of any kind can do.
Dense retrieval earns its cost where the *candidate set is small and semantic*; it does not earn
it 3 × 10⁹ times.

Vectors that do exist should be MRL-256 int8 (**715 GB**, 4× cheaper than float32 768-d), with
full-precision rerank read from disk for the final few hundred only — the DiskANN/SPANN pattern,
which is verified at billion scale.

### 4.5 Layer 5 — the answer is an evidence pack with a coverage proof

This is where we are already ahead and should stay ahead. Not "unlimited context" — a
**constant-size context with corpus-independent recall**, which is both stronger and true:

* retrieval **saturates** rather than taking top-k (our `sweep`), and reports what it truncated;
* coverage is **estimated**, not asserted — Chapman capture–recapture across three independent
  retrievers, cross-checked by saturation and leakage (`check_coverage`);
* every claim carries provenance and passes an NLI grounding gate;
* MEASURED: retrieved top-60 (85%) beats *the entire conversation in context* (82%) on LoCoMo.
  More context is not more accuracy past a point — this is the empirical basis for the whole
  product framing.

### 4.6 The sleeper — layout learned from the query log (PROPOSED)

Graph databases order vertices by graph structure because they do not own the workload. **We
own the workload.** Run recursive graph bisection over the *query × node* bipartite co-retrieval
graph (Facebook's index-compression technique, applied to pages rather than postings). Nodes
that are retrieved together get stored together, which improves page-fault rate *and*
compression simultaneously, and improves with usage. No graph engine on the market can do this,
because none of them sees the questions.

---

## 5. What is actually novel here

Stated precisely, so it can be attacked:

1. **Admissible-bound descent over a semantic+structural pyramid.** Metric-tree pruning is old;
   community LOD is old; using a *provably admissible relevance bound* to prune a knowledge-graph
   search so that top-k is exact while touching 10⁻⁶ of the graph is, as far as this research
   found, unclaimed.
2. **One hierarchy serving navigation, compression order, page layout and prefetch.**
3. **Inverted index economics** — dense above, sparse below — justified by our own ablations.
4. **Co-access layout learned from the query log.**
5. **Coverage as a first-class, reported quantity.** Every competitor reports what it found.
   None reports what fraction of what exists it found.

## 6. What must be measured before any of it is built

| # | Experiment | Decides |
|---|---|---|
| **E1** | bits/edge vs N on a real 10⁸–10⁹-edge graph (WebGraph datasets), Gorder / recursive bisection / BV-reference vs our cheap orderings | whether the resident skeleton is 5 GB or 55 GB — i.e. whether the whole design holds |
| **E2** | admissible-bound descent on a 10⁷-node graph: measured pruning ratio, exactness vs brute force, and the tightness of the radius bound on real embedding clusters | whether §4.1 is 10⁻⁶ of the graph or 10⁻¹ |
| **E3** | dense-top/sparse-leaf vs dense-everywhere at fixed retrieved-token budget, on pooled qrels | whether §4.4 costs accuracy |
| **E4** | hub degree distribution at scale, and the cost of the degree cap in recall | whether the traversal budget survives real hubs |
| **E5** | co-access bisection on our real query log vs structural ordering | whether §4.6 is worth building |

The honest risk in E2 is that embedding clusters have **large radii** — if a community's radius
is wide, the bound is loose and nothing prunes. That is the single assumption the architecture
rests on and it is cheap to test.

---

*Draft 1. Sections 2.1, 3.1, 3.3 are measured; §4 is proposed and unbuilt.*
