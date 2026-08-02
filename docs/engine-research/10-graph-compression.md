# Compressed graph representations you can traverse without decompressing

**Scope:** what bits/edge is actually achievable, what one neighbour access actually costs, which
representations give random access and updates, and whether 3×10⁹ nodes with typed edges and
provenance can live in 24–64 GB of RAM. Every number below is from a named source; derived
numbers are marked **[derived]** and show their arithmetic.

---

## 1. The single most important finding: your graph is a *social* graph, not a web graph

Almost every headline compression number in the literature is measured on **web graphs**, which are
pathologically compressible (locality + similarity of outlinks). Our KG — signals, entities, topics,
`SHARED_ENTITY`/`SIMILAR_TO`/`MENTIONS` edges — behaves like a social/knowledge graph. The gap is
roughly **10×**, and it is the difference between "fits in RAM" and "doesn't".

Zuckerli (Versari, Comsa, Conte, Grossi, arXiv:2009.01353), Table 7, measured on one codebase:

| graph | nodes | edges | Zuckerli bits/edge | WebGraph bits/edge |
|---|---:|---:|---:|---:|
| eu-2015 (web) | 1,070,557,254 | 91,792,261,600 | **0.92** | 1.20 |
| uk-2007-02 (web) | 110,123,614 | 3,944,932,566 | **1.18** | 1.56 |
| uk-2002 (web) | 18,520,486 | 298,113,762 | 1.72 | 2.24 |
| hw-2009 (Hollywood, social) | 1,139,905 | 113,891,327 | **4.47** | 4.94 |
| tw-2010 (Twitter, social) | 41,652,231 | 1,468,365,182 | **12.12** | 14.46 |

Zuckerli's own bit-budget breakdown (Table 8) explains why: on tw-2010, **10.29 of 12.12 bits/edge go
to residuals** — the block-copy mechanism that makes web graphs cheap essentially fails on a social
graph, because outlists are not similar. Zuckerli beats WebGraph by ~25% on web graphs but only
~12% on social graphs.

Independent corroboration from ParaGrapher (arXiv:2404.19735, Table 1): across their real-world
graph set the **WebGraph format averages 13.2 bits/edge** (vs 82.9 for Matrix Market), and the largest
public WebGraph-format graph they know of is 2.5 trillion edges.

**Plan for 10–14 bits/edge, not 1–3.**

## 2. Vertex ordering is worth more than the codec

Dhulipala, Kabiljo, Karrer, Ottaviano, Pupyrev, Shalita, *Compressing Graphs and Indexes with
Recursive Graph Bisection* (KDD 2016), Table 2 — same BV encoder, only the vertex numbering changes:

| graph | Natural | BFS | LLP | **BP (recursive bisection)** |
|---|---:|---:|---:|---:|
| Twitter (41.6M v, 2.4B e) | 21.56 | 17.99 | — | **11.62** |
| LiveJournal | 14.61 | 14.69 | 11.12 | **10.73** |
| web-Google | 20.08 | 7.69 | 5.13 | **4.68** |

Twitter goes **21.56 → 11.62 bits/edge (−46%) from reordering alone**. On their FB-1B graph (10⁹
vertices, 2×10¹⁰ edges) BP cut LogGap cost 19.63 → 8.66 and they state BP beats Natural by ~50% and
Minhash by ~30%. Their Table 3 shows the same effect carries to Partitioned Elias-Fano (Gov2:
3.12 → 2.44 bits) and Binary Interpolative Coding (2.52 → 1.95).

This is the highest-leverage, lowest-risk change available to us: it is a *preprocessing* step, it
changes no query code, and it compounds with whatever codec we pick. It is also cheap to validate —
compute LogGap (Σ log₂(gap)) before and after; the paper reports Pearson **0.9853** correlation
between LogGap and final BV bits/edge, so you can predict the win without running a compressor.

## 3. Bits/edge vs cost-per-neighbour: the actual tradeoff curve

| representation | bits/edge (measured) | cost per access | random access to one vertex? | updates? |
|---|---|---|---|---|
| Uncompressed CSR, 32-bit | 30.7 (GBBS, Hyperlink2012-Sym) | 0.04–0.28 µs / adj-list (Zuckerli T9) | yes, O(1) | append-only |
| **byte-PD / bytepda (Ligra+, GBBS)** | **12.43** (Hyperlink2012-Sym) | 1.1× slower to 2.2× *faster* than uncompressed in parallel (Ligra+ §5) | **yes, per-vertex block** | no (static) |
| Ligra+ nibble codes | ≤19 bits/edge; avg 49% of uncompressed | slower than byte (4-bit boundaries) | yes | no |
| **WebGraph BV** | 1.20–14.46 (see §1) | 0.94–5.70 µs / adj-list (Zuckerli T9) | yes, with offset array | no |
| **Zuckerli** | 0.92–12.12 | 0.92–3.44 µs / adj-list | yes (list-decompression mode only) | no |
| k²-tree (Brisaboa, Ladra, Navarro, SPIRE 2009) | 3.3–5.3 (both directions) | **1.4–2.8 µs per *neighbour*** | yes, and single-edge existence | no |
| 2D block trees | ≥30% larger than Zuckerli | ~200k edges/s ⇒ **~5 µs/edge** (per Zuckerli §4.4) | yes, single edge | no |
| Aspen compressed C-trees (PLDI 2019) | **24.87** (Hyperlink2012) | ~1.45× slower than Ligra+ on local algs | yes | **yes** |
| Roaring (Lemire et al., SPE 2018) | 0.34–15.1 real datasets; 13.5 on ClusterData | 6.87 cycles/value sequential; 381 cycles membership | yes | **yes** |

Three things fall straight out of this table.

**(a) k²-trees are disqualified for traversal.** 1.4–2.8 µs *per neighbour delivered* (SPIRE 2009,
Fig. 3) means a degree-30 vertex costs 42–84 µs to expand. Zuckerli measured the whole succinct
family at "roughly 200 thousand edges per second … orders of magnitude slower than Zuckerli, due to
the intense use of sophisticated succinct data structures causing many cache misses". k²-trees are
the right answer for *single-edge existence* queries and bidirectional navigation in minimal space —
not for 4–8 hop expansion.

**(b) Zuckerli/BV are ~10–13× slower per adjacency list than uncompressed.** Zuckerli Table 9:
uk-2007-02 DFS at 1.40 µs/list vs 0.11 µs uncompressed; tw-2010 at 2.76 vs 0.27. In exchange, BFS on
uk-2007-02 needed **2,936 MB** instead of **16,287 MB** — a 5.5× working-set reduction.

**(c) byte-aligned codes are the sweet spot for us.** Ligra+ (Shun, Dhulipala, Blelloch, DCC 2015)
found compressed algorithms ranged from *2.2× faster to 1.1× slower* than uncompressed Ligra on 40
cores, "about 14% faster on average" with the fastest scheme — because these workloads are
memory-bandwidth-bound and fewer bytes moved beats more instructions executed. Sequentially they are
~25% slower. That is a *radically* different tradeoff from Zuckerli's 10×.

## 4. The offset array is the hidden cost at 3×10⁹ nodes — and Elias-Fano fixes it

At 3B nodes and 3×10¹⁰ edges, edge positions exceed 2³², so CSR offsets must be 64-bit:
3×10⁹ × 8 B = **24 GB of offsets before a single edge is stored** **[derived]**.

Elias-Fano stores a monotone sequence in **at most 2 + ⌈log₂(u/n)⌉ bits per element** (Vigna,
*Quasi-Succinct Indices*, arXiv:1206.4300), with constant-time random access and skipping. For
n = 3×10⁹ offsets over u = 3×10¹⁰ positions: 2 + ⌈log₂10⌉ = **6 bits/node = 2.25 GB — a 10.7×
reduction** **[derived]**. Log(Graph) (Besta et al., PACT 2018, arXiv:2010.15879) reports exactly
this effect empirically: "logarithmizing O with succinct bit vectors … does reduce storage required
for offsets even by >90%", contributing to overall reductions of 20–35% vs the tuned GAPBS baseline
and up to ~80% vs a plain adjacency array, while delivering **>2× speedups over WebGraph**.

Vigna's measured EF cost on TREC GOV2 document pointers: **7.59 bits/posting** vs 8.47 for δ-codes
and 6.94 for Golomb — i.e. ~10% smaller than δ *and* the whole query set ran in 4.51 s vs MG4J's
10.33 s. EF buys space *and* speed, which is rare.

Rank/select overhead on the supporting bit vectors is now genuinely cheap: cs-poppy / pasta-flat sit
at **3.5% space overhead** (3.125% rank-only), and a 2025 result (arXiv:2509.17819) reports 0.78%
overhead at similar query performance, "between 4.5× and 64.1× less memory" than prior
implementations on 640 MB bit vectors. (Note: that paper reports timings as figures, not tables — I
could not extract nanosecond numbers, so treat its *speed* claim as unverified here.)

## 5. Updates cost exactly 2×

Aspen (Dhulipala, Blelloch, Shun, PLDI 2019) is the cleanest measurement of the price of dynamism,
because it runs the same graph as static GBBS:

- Hyperlink2012 (3,563,602,789 vertices / 225,840,663,232 edges): **702 GB** with difference-encoded
  chunks, vs 1,449 GB without DE, vs 6,889 GB in uncompressed purely-functional trees (9.81× saving).
- GBBS's *static* byte-PD CSR on the identical graph: **351 GB**.
- **[derived]** 702/351 = **exactly 2.0×**. 24.87 vs 12.43 bits/edge.

Update rates (Aspen Tables 5–6): one-at-a-time **11.6K updates/s at 85.7 µs latency** on
Hyperlink2012 (78.6K/s at 12.7 µs on LiveJournal); batched, **1.05×10⁸ edges/s** at batch 2×10⁹.
Aspen is 8.5–11.4× more memory-efficient than Stinger and 1.9–3.3× more than LLAMA. CPMA (Wheatman &
Buluç, PPoPP 2024, arXiv:2305.05055) improves on this again: 1.3× faster on graph algorithms and 2×
faster on batch inserts than Aspen, 3× faster batch-insert and 4× faster range-query than compressed
PaC-trees.

**Design consequence:** do not pay 2× for dynamism on the whole graph. Our write path is already a
batch rebuild (`brain.run_all`) with an incremental drain (`run_incremental`). The right shape is an
**immutable compressed base + a small mutable Roaring/uncompressed delta overlay**, merged at read
time, with periodic compaction — which is what the batched numbers above reward (10⁸ edges/s batched
vs 10⁴/s individually is a 10,000× argument for batching).

## 6. Typed edges and property-graph specifics

Our KG has ~20 edge types (`MENTIONS`, `HAS_TOPIC`, `SUBTOPIC_OF`, `ENTITY_TOPIC`, `TOPIC_AFFINITY`,
`REFERENCES`, `SHARED_ENTITY`, `SIMILAR_TO`, `TEMPORAL_NEAR`, `REL_*`), and TOPIC_AFFINITY alone was
44,006 edges of 111,047 in the current graph.

The published answer for typed graphs is **vertical partitioning by predicate**. k²-triples
(Álvarez-García, Brisaboa, Fernández, Martínez-Prieto, arXiv:1105.4004) partitions RDF by predicate
into one sparse (S,O) matrix per predicate and k²-tree-compresses each. Measured (their Tables 1–2):

| dataset | triples | N3 size | RDF-3X | MonetDB | **k²-triples** | **[derived] bits/triple** |
|---|---:|---:|---:|---:|---:|---:|
| geonames | 9,415,253 | 1.00 GB | 0.344 GB | 0.072 GB | **0.017 GB** | 14.4 |
| uniprot | 72,460,981 | 9.11 GB | 2.279 GB | 0.544 GB | **0.080 GB** | 8.8 |
| dbpedia-en | 232,542,405 | 33.12 GB | 9.529 GB | 1.769 GB | **0.864 GB** | 29.7 |

**Be adversarial about this:** those figures are the *structure only* — the URI/literal dictionary is
excluded (it is HDT's separate component), and dbpedia's 39,672 predicates are exactly the case they
admit degrades ("the number of predicates grows to the order of thousands as occur in dbpedia … this
is an extreme case"). With 20 predicates we are in their *good* regime. But k²-tree access costs
apply (§3a), so this is a *storage/existence-query* answer, not a traversal answer.

**The better shape for us**, avoiding both the k²-tree access cost and 20 duplicate offset arrays:
sort each vertex's neighbour list by `(edge_type, neighbour_id)`, store a tiny per-vertex type header
(k small counts), and delta-encode within each type run. Type costs ~0 bits/edge amortised, per-type
random access is a header lookup plus one skip, and there is still exactly **one** Elias-Fano offset
array. Duplicating offsets per type would cost 20 × 2.25 GB = 45 GB **[derived]** — more than the
edges themselves.

Roaring is the right structure for the *set-algebra* parts of the read path (`SHARED_ENTITY`
computation, frontier intersection): ClusterData measured **2.58 cycles/value for intersections**
(vs 25.4 for uncompressed bitset, 18.0 for EWAH), **1.37 cycles/value for intersection counts**, and
13.5 bits/value. Its weakness is random membership: **381 cycles**, vs 4.92 for an uncompressed
bitset — so do not use Roaring for "does edge (u,v) exist" on the hot path.

## 7. The honest budget for 3×10⁹ nodes

Assume 3×10⁹ nodes, average degree 10 ⇒ 3×10¹⁰ typed edges. All **[derived]**:

| component | bytes | fits 24 GB? | fits 64 GB? |
|---|---:|---|---|
| Uncompressed CSR (32-bit tgt + 64-bit offsets) | 120 + 24 = **144 GB** | no | no |
| Edges @ 12.4 bits/edge (byte-PD, measured) | **46.5 GB** | no | tight |
| Edges @ 2 bits/edge (web-like best case) | 7.5 GB | yes | yes |
| Offsets, Elias-Fano @ 6 bits/node | **2.25 GB** | yes | yes |
| **Topology subtotal (realistic)** | **~49 GB** | **no** | **barely, alone** |
| Provenance @ 16 B/edge (signal id + span + conf) | **480 GB** | no | no |
| Embeddings, 768-d fp32 | **9.22 TB** | no | no |
| Embeddings, 32-byte PQ (DiskANN-class) | **96 GB** | no | no |
| Embeddings, 16-byte PQ | 48 GB | no | tight |

Three hard conclusions:

1. **Topology at 12.4 bits/edge fits 64 GB and nothing else does.** At 24 GB even the topology must be
   SSD-resident (you would need ≤6.4 bits/edge, achievable only on a web-like graph with excellent
   ordering *and* a slow codec).
2. **Provenance dwarfs topology by 10×.** It must be SSD-resident and fetched only for the ~10²–10³
   edges that reach the evidence pack. Never resident, never scanned.
3. **A 32-bit node ID holds 4.29×10⁹.** At 3×10⁹ we are at 70% of that ceiling; crossing it doubles
   every edge in an uncompressed representation. Compressed gap encoding degrades gracefully
   (+~1 bit/edge); a raw CSR does not.

DiskANN (Subramanya, Devvrit, Simhadri, Krishnaswamy, Kadekodi, NeurIPS 2019) is the existence proof
for the two-tier shape: **1B points, 64 GB RAM, one SSD, >95% recall@1 at <5 ms**, and >5000 QPS at
<3 ms mean on 16 cores — by keeping PQ-compressed vectors in RAM and full vectors + graph on SSD.
At 3×10⁹ nodes the same 32-byte budget is 96 GB, so we would need 16-byte PQ (48 GB) and would pay
recall for it.

## 8. Does SSD-residency actually work at 4–8 hops?

This is where the *algorithm*, not the codec, sets the floor. Andersen–Chung–Lang local push
performs O(1/(α·ε)) pushes. With α = 0.15 **[derived]**:

| ε | pushes | @ byte-PD ~0.15 µs/list | @ Zuckerli 1.4 µs/list | @ k²-tree (deg 30) |
|---:|---:|---:|---:|---:|
| 10⁻⁶ | 6.67×10⁶ | 1.0 s | 9.3 s | ~7 min |
| 10⁻⁴ | 6.67×10⁴ | 10 ms | 93 ms | 4.0 s |
| 10⁻³ | 6.67×10³ | **1.0 ms** | 9.3 ms | 400 ms |

So "milliseconds for 4–8 hops" means **a push budget of ~10³–10⁴ vertex expansions**, and at that
budget the codec choice is worth ~10× — the difference between 1 ms and 9 ms. **This alone rules out
Zuckerli/ANS and k²-trees for the hot path and selects a byte-aligned codec.**

For SSD residency: a modern NVMe drive does a random 4 KB read in ~20–70 µs at QD1 but 700K–1M IOPS
at QD32 (secondary source: simplyblock/vendor figures — treat as indicative, not measured by us).
At 6,667 pushes each touching one distinct 4 KB page, 6,667 / 700,000 = **9.5 ms** **[derived]** —
*if and only if* the queue stays deep. Local-push PPR is naturally frontier-parallel: a whole wave of
pushes can be issued as concurrent async reads. Pointer-chasing one vertex at a time gives
6,667 × 40 µs = 267 ms and fails. **The SSD design is viable only if the traversal is restructured
wave-at-a-time with batched async I/O.** ParaGrapher measured 3.6 GB/s SSD vs 160 MB/s HDD read
bandwidth and reports up to 3.2× loading speedup from parallel decompression of WebGraph format —
the same "make it parallel or the compression doesn't pay" lesson.

## 9. What this means concretely for our stack

- **ArcadeDB stays the system of record; it cannot be the traversal engine.** An HTTP query round trip
  is ~10²–10³ µs — one round trip already exceeds the entire 10³-push budget. The read path must be an
  immutable, memory-mapped compressed snapshot built from ArcadeDB, exactly as `hnswlib`/`bm25s`
  already are. (I have no primary source for ArcadeDB's bytes/edge; do not quote one.)
- **Codec: byte-PD / SIMD-varint over gap-encoded, type-sorted neighbour lists.** Measured 12.43
  bits/edge on a 3.5B-node graph, ~1× the speed of uncompressed in parallel. Reject Zuckerli
  (10× access cost), k²-trees (100× access cost), and nibble codes (bit-boundary arithmetic).
- **Offsets: Elias-Fano.** 24 GB → 2.25 GB, constant-time access, and this is the *only* structure
  that scales gracefully to 3B vertices.
- **Reorder with recursive graph bisection before anything else.** Measured −46% on Twitter with the
  encoder unchanged, and validatable offline via LogGap (ρ = 0.9853).
- **Two tiers, DiskANN-shaped.** RAM: compressed topology + EF offsets + PQ vectors. SSD: full
  vectors, `normalized_text`, and per-edge provenance — read only for the final evidence pack.
- **Updates: immutable base + Roaring delta + batch compaction.** Aspen proves the alternative costs
  exactly 2× space, and its own numbers show batching is worth 10,000×.

### Explicitly unverified / low confidence

- The often-quoted "WebGraph achieves 3.08 bits/link on WebBase" comes from a search snippet of the
  Boldi–Vigna 2004 paper; I could not fetch the paper itself (ACM DL returned 403). Zuckerli's Table 7
  is an independent re-measurement of WebGraph and is the number I used.
- "k²-trees reach 1–3 bits/link" appears in a search snippet attributed to later work (Brisaboa et al.
  2014); the 2009 paper I read measures **3.3–5.3**. Use 3.3–5.3.
- Rank/select nanosecond timings from arXiv:2509.17819 (2025) are published as figures, not tables;
  only the space overheads (0.78% / 3.5%) are quoted here.
- NVMe IOPS/latency figures are vendor/secondary. Measure the actual production drive before sizing.
- No source measured a *knowledge graph with typed edges and provenance* at 3×10⁹ nodes. The §7 budget
  is arithmetic over measured per-edge rates, not an observed system.

## Sources

- Versari, Comsa, Conte, Grossi. *Zuckerli: A New Compressed Representation for Graphs*. arXiv:2009.01353 (2020) — https://arxiv.org/abs/2009.01353
- Dhulipala, Blelloch, Shun. *Theoretically Efficient Parallel Graph Algorithms Can Be Fast and Scalable* (GBBS), ACM TOPC (2021) — https://ldhulipala.github.io/papers/gbbs_topc.pdf
- Dhulipala, Blelloch, Shun. *Low-Latency Graph Streaming Using Compressed Purely-Functional Trees* (Aspen), PLDI 2019 — https://www.khoury.northeastern.edu/home/pandey/courses/cs7280/spring25/papers/aspen.pdf
- Shun, Dhulipala, Blelloch. *Smaller and Faster: Parallel Processing of Compressed Graphs with Ligra+*, DCC 2015 — https://www.cs.umd.edu/~laxman/papers/Ligra+.pdf
- Dhulipala, Kabiljo, Karrer, Ottaviano, Pupyrev, Shalita. *Compressing Graphs and Indexes with Recursive Graph Bisection*, KDD 2016 — https://www.kdd.org/kdd2016/papers/files/rpp0883-dhulipalaAemb.pdf
- Brisaboa, Ladra, Navarro. *k²-Trees for Compact Web Graph Representation*, SPIRE 2009 — https://users.dcc.uchile.cl/~gnavarro/ps/spire09.1.pdf
- Besta, Stanojevic, Zivic, Singh, Hoerold, Hoefler. *Log(Graph): A Near-Optimal High-Performance Graph Representation*, PACT 2018 / arXiv:2010.15879 — https://arxiv.org/abs/2010.15879
- Vigna. *Quasi-Succinct Indices*, WSDM 2013 / arXiv:1206.4300 — https://vigna.di.unimi.it/ftp/papers/QuasiSuccinctIndices.pdf
- Ottaviano, Venturini. *Partitioned Elias-Fano Indexes*, SIGIR 2014 — http://groups.di.unipi.it/~ottavian/files/elias_fano_sigir14.pdf
- Lemire, Ssi-Yan-Kai, Kaser et al. *Roaring Bitmaps: Implementation of an Optimized Software Library*, SPE 2018 / arXiv:1709.07821 — https://luca.ntop.org/roaring.pdf
- Álvarez-García, Brisaboa, Fernández, Martínez-Prieto. *Compressed k²-Triples for Full-In-Memory RDF Engines*, arXiv:1105.4004 — https://arxiv.org/pdf/1105.4004
- Wheatman, Buluç. *CPMA: An Efficient Batch-Parallel Compressed Set Without Pointers*, PPoPP 2024 / arXiv:2305.05055 — https://arxiv.org/abs/2305.05055
- Koohi Esfahani et al. *Selective Parallel Loading of Large-Scale Compressed Graphs with ParaGrapher*, arXiv:2404.19735 — https://arxiv.org/pdf/2404.19735
- Subramanya, Devvrit, Simhadri, Krishnaswamy, Kadekodi. *DiskANN: Fast Accurate Billion-point Nearest Neighbor Search on a Single Node*, NeurIPS 2019 — https://suhasjs.github.io/files/diskann_neurips19.pdf
- *Theory Meets Practice for Bit Vectors Supporting Rank and Select*, arXiv:2509.17819 (2025) — https://arxiv.org/pdf/2509.17819
