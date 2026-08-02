# Beyond HNSW: graph ANN structures at scale

*Primary-source research pass. PUBLISHED numbers carry their source; DERIVED arithmetic is shown;
PROPOSED is my own synthesis, flagged. Where PDF extraction was low-confidence I deferred to a
higher-confidence figure already verified elsewhere in this dissertation, noted inline.*

`10-disk-ann.md` already did the RAM/SSD arithmetic for DiskANN+SPANN+quantization at
3×10⁹×768-d and reached a hard number (PQ-32, DiskANN's own setting, costs 96 GB resident — over
budget). This chapter covers what that table can't: which graph topology and construction
algorithm sit under it, why DiskANN's designers picked differently from the NSG/SSG lineage,
whether HNSW's hierarchy is worth keeping past a few dozen dimensions, what happens when queries
aren't drawn from the corpus distribution, why construction is slow, and — missing elsewhere in
this project — filtered ANN, i.e. what a tenant predicate turns into if you don't partition by it.

---

## 1. Vamana: the graph under DiskANN, and why it isn't HNSW

**PUBLISHED** (Subramanya et al., NeurIPS 2019; verified table in `10-disk-ann.md`). DiskANN's
index, Vamana, is a single flat graph built in one pass, degree-bounded, vector and adjacency
co-located in one 4 KB sector. No hierarchy: one graph, one greedy-descent beam.

The primitive is `RobustPrune(p, V, α, R)`: repeatedly take the closest remaining candidate `p*`
to `p`, add it as an out-edge, and drop from `V` every `p'` with `α·d(p*,p') ≤ d(p,p')`, until `R`
edges are chosen. **[DERIVED from the published inequality — a third-party reimplementation I
checked stated the direction backwards, so I show the algebra.]** As `α` rises above 1.0, the
left side of the test grows, the inequality gets *harder* to satisfy, and *fewer* candidates get
eliminated — a higher `α` keeps **more, and longer**, edges, not fewer. `α=1` is a relative-
neighborhood-graph-style prune (short edges, minimal degree); DiskANN typically runs `α≈1.2`,
deliberately retaining long-range shortcuts so greedy search needs few hops to cross the space.
That's the mechanism: a low-diameter graph with long-range edges, produced in **one construction
pass**, versus HNSW building the same property implicitly through incremental per-insertion
random-level assignment. `R`≈64–128, `L` (search-list size) in the low hundreds is the typical
serving config (moderate-confidence lecture-note extraction — where it might conflict, trust
`10-disk-ann.md`'s degree≈92–114 at `R=64` figure instead).

The payoff is architectural: a flat adjacency row is a fixed-width structure you can co-locate
with its vector on disk — the free-reranking trick `10-disk-ann.md` calls the most stealable idea
in the paper. A hierarchy has no single row to co-locate; each layer is its own structure.

Two follow-ons matter for a changing KG: **FreshDiskANN** (arXiv:2105.09613, PUBLISHED) merges
small streaming indices into the base graph without a full rebuild. **Filtered-DiskANN**
(Gollapudi et al. 2023, PUBLISHED — `FilteredVamana`/`StitchedVamana`) reports "two or more orders
of magnitude higher query performance" over post-filter baselines, but — per ACORN's own
characterization of it (§8) — caps predicate cardinality near 1,000 distinct values, equality
only. That ceiling is why this chapter needs §8 at all.

---

## 2. NSG → SSG/NSSG: a different lineage, and why Vamana was picked over it

NSG (Fu et al., VLDB 2019, arXiv:1707.00143, PUBLISHED) builds an approximate k-NN graph, finds an
approximate medoid ("navigating node"), searches from it to gather per-point candidates, then
prunes via an MRNG-derived rule: edge `p→q` survives only if no already-chosen, closer neighbor
of `p` geometrically dominates it. At SIFT1M: NSG **153 MB** vs HNSW **451 MB**, average out-degree
**25.9** vs **32.1**, comparable recall. Reported deployed at billion-scale at Alibaba/Taobao, no
node count retrieved — gap, not fabricated.

SSG/NSSG (Fu et al., arXiv:1907.06146, PUBLISHED — same authors, revisiting NSG's own bottleneck)
replaces MRNG's expensive domination check (worst case `O(n²log n)`) with angle-based pruning:
sort candidates by distance, discard one only if its angle to an already-chosen, closer neighbor is
under a fixed threshold (**≈60°**), over a bounded 2-hop candidate set. On GIST1M this drops
edge-selection from **735 s to 144 s** (total index time 1355 s → 764 s, sharing the same 620 s
k-NN stage) — a **3–7× speedup on pruning alone**. At Deep100M, 16-core parallel: NSSG **2.6 h**
vs NSG **3.53 h** (26% faster), **37 GB less memory** (SSG avoids materializing the full k-NN
graph). Hardware: i9-7980XE, 36 threads, 128 GB RAM.

Why DiskANN picked RobustPrune over MRNG/angle pruning is unstated in what I retrieved —
**[PROPOSED]**: RobustPrune is one tunable inequality, cheap to run incrementally per node without
a global k-NN graph as prerequisite, which matters for a disk-resident system built to extend
under streaming inserts (FreshDiskANN) rather than rebuild in RAM once. SSG's win is build speed
on one 128 GB machine; DiskANN's constraint was build-once-serve-forever from 64 GB + SSD.

---

## 3. FlatNav: the hierarchy is dead weight past d ≈ 32

**PUBLISHED** (Munyampirwa et al., arXiv:2412.01940, verified). High-dimensional proximity graphs
naturally develop "hub" nodes — disproportionately present in every k-NN list from distance
concentration — and those hubs preferentially interconnect, forming the same long-range highway
HNSW's upper layers exist to provide. Measured threshold: **d<32** is where hierarchy still helps;
at **d≥96** (essentially every modern embedding) a flat graph (`FlatNav`) matches HNSW's p50/p99
latency at fixed recall across BigANN-100M (SpaceV d=100, DEEP d=96, BigANN d=128, T2I d=200) and
ANN-Benchmarks scale (GloVe, GIST d=960, SIFT). No consistent gap either direction; removing the
hierarchy cuts construction peak memory **~38–39%** vs `hnswlib`. Their strongest result:
building flat from scratch is statistically indistinguishable from extracting the base layer out
of an already-built hierarchy — the hierarchy adds nothing to construction quality either, only to
navigation that hubs already provide at this `d`.

**[PROPOSED, engaging our own design.]** The four-level community pyramid this project proposes
for L1 is not the structure FlatNav argues against — it bounds *scan cost* by routing to `O(1)`
leaf clusters, rather than *shortcutting navigation* within one graph, which hubs already do free
at our dimensionality. But that distinction only survives if the costs are separable, and our own
measurement says they aren't cleanly: multi-level routing loses **~8 recall points per level** at
beam `M=1` — exactly the cost profile FlatNav would predict for adding levels beyond what emergent
hub structure already supplies past `d≈32`. Open question, not answered here: would two levels
plus a wider beam recover the same recall more cheaply than four levels at beam 3? Worth a
controlled ablation before defaulting to four.

---

## 4. RoarGraph: when the query isn't drawn from the corpus

**PUBLISHED** (Chen et al., VLDB 2024, arXiv:2408.08933, verified). Every graph in §1–§3 is built
on *base-data* proximity, which only routes well if queries share the corpus distribution. In
cross-modal retrieval that's false: "the k-nearest neighbors of an OOD query are distant from each
other in the embedding space," breaking the locality greedy descent relies on. RoarGraph's fix is
a projected bipartite graph built from labeled query→base k-NN relations, not base→base proximity
— encoding "which base points a realistic query lands near," not just which are near each other.
Measured: up to **3.56× faster search at 90% recall** on OOD cross-modal workloads.

**[PROPOSED, direct relevance.]** This is the least-discussed risk in this project's own L1. Its
graphs and pyramids are built and tuned on *corpus* embeddings (KG node text); serve-time queries
are natural-language questions — shorter, colloquial, interrogative — a structurally different
distribution through the same embedding model. If the measured **recall@10=0.887** for
hierarchical routing was measured with corpus-shaped probe vectors rather than held-out
query-shaped ones, RoarGraph's finding says that number is likely optimistic in production, and
neither wider beam nor boundary replication necessarily fixes it — those address degree
starvation, not distributional mismatch at the entry point. Re-measure against real query-shaped
probes before trusting the number operationally.

---

## 5. ELPIS: the build-time crisis, solved by borrowing a different community's structure

**PUBLISHED** (Azizi, Echihabi, Palpanas et al., VLDB 2023 — abstract-level numbers verified,
pseudocode not retrieved). Graph construction is "extremely expensive both in time and space";
ELPIS attacks this from the opposite side of SSG (§2) — instead of a cheaper pruning rule, replace
the top of the structure with a tree borrowed from time-series data-series indexing (iSAX-family,
near-linear build), and only run HNSW-style graph refinement inside each leaf bucket. Measured:
**3–8× faster** construction, **40% less memory** than graph-only competitors, recall **0.99**,
queries **up to 2×** faster (**up to 10×** for 1-NN specifically).

The pattern — a cheap, near-linear coarse structure (tree, or clustering) bounding candidate scope,
feeding a fine graph or beam search only at the leaves — recurs everywhere this literature has
been pushed past ~10⁸: ELPIS, SPANN's clustering-over-graph (`10-disk-ann.md`), and, in §6, a real
vendor's billion-plus deployment. That convergence is this chapter's synthesis (§9).

---

## 6. Build-time and memory arithmetic at 3×10⁹ — briefly, extending the existing table

`10-disk-ann.md` carries the authoritative resident-RAM table; I add construction-*time* numbers
it doesn't cover, all PUBLISHED, at whatever scale each source tested:

| System | Scale tested | Build time | Hardware |
|---|---|---|---|
| DiskANN, one-shot | 1B×128-d | **~2 days**, peak **≈1100 GB RAM** | 32-vCPU / 1792 GB VM |
| DiskANN, 64 GB-compatible (sharded) | 1B×128-d | **~5 days** | z840, 16 cores, 64 GB |
| Generic CPU graph build (Tagore's framing) | 1B | **>10 h**; DiskANN specifically **~14 h** | unspecified |
| Tagore, 1 GPU | 1B (BIGANN/Deep-1B) | **<3 h** (6.0–6.7× vs DiskANN CPU) | 1×RTX 4090 24 GB + Xeon Silver 4316 |
| Tagore, 4 GPU | 1B | **47.7× vs DiskANN CPU** | 4×RTX 4090 |
| BANG (search only) | 1B (SIFT1B/DEEP1B/SPACEV1B) | n/a — 40–200× QPS at 0.9 recall vs GGNN/FAISS | 1×A100 80 GB + Xeon Gold 6326 |
| PipeANN (FAST'26) | 1B | search **<1 ms** @90% recall; **~40 GB** RAM search-only, **~90 GB** with updates | Samsung PM9A3 SSDs |
| KIOXIA AiSAQ demo (vendor) | **4.8×10⁹×1024-d** (19.66 TB) | **28.4 d CPU → 1.4 d** on 4×Hopper (end-to-end 31→4 d, 7.8×) | 4×NVIDIA Hopper, cuVS |

Two DERIVED points follow, specific to 3×10⁹, not assumed from a smaller scale:

**Build time on commodity 8-core hardware is the real blocker, not RAM.** CPU-only single-1×10⁹-
point builds already run 10–14+ h on 16–36 cores; a linear 3× extrapolation to 3×10⁹ lands at
30–42+ h on *more* cores than 8 has, and graph-construction cache-miss behavior degrades
super-linearly once the working set outgrows RAM — so 30–42 h is a floor, not the real number on
8 cores. A from-scratch monolithic rebuild at 3×10⁹ on this hardware class is not an operationally
repeatable event, which is the strongest argument here for an immutable-base-plus-delta design
over any scheme assuming periodic full rebuilds, independent of RAM budget.

**The one vendor demo that clears 3×10⁹ (KIOXIA, 4.8×10⁹, 1.6× our target) does not use a pure
graph** — its "Global Index" is explicitly "hybrid clustering and graph search," the same
coarse-partition-then-fine-graph shape as ELPIS and SPANN. A vendor independently choosing that
shape under real production constraints past 1×10⁹ is the strongest external corroboration
available for a cluster/pyramid-plus-graph design over a flat graph alone at this scale.

---

## 7. The honest gap: almost nothing here is tested past 10⁹

**PUBLISHED, stated by the authors, not inferred** (Simhadri et al., "Results of the NeurIPS'21
Challenge on Billion-Scale ANN Search," PMLR v176): "most empirical evaluations of algorithms have
focused on smaller datasets, typically of 1 million points." Big-ANN-Benchmarks exists to close
that gap, and even it stops at **10⁹** — track T1 is DRAM-bounded, T2 uses DiskANN as its
SSD-assisted baseline, T3 allows arbitrary hardware with cost/power-normalized leaderboards.

Every algorithm in §1–§5 — Vamana, NSG, SSG, FlatNav, RoarGraph, ELPIS — is measured at 10⁶–10⁹,
most of that mass at 10⁶–10⁸. **At 3×10⁹ this chapter's design is extrapolating past the frontier
of published, peer-reviewed graph-ANN evaluation, not validating against it.** Only two data
points here sit above 10⁹ at all: KIOXIA's 4.8×10⁹ vendor demo, and the general fact that
"billion-scale" papers stop at 1×10⁹ because that's what Big-ANN standardized on. Stated plainly:
nobody has published a peer-reviewed graph-ANN result at 3×10⁹, and the vendor number that gets
closest already abandoned the pure-graph approach to get there.

---

## 8. Filtered ANN: what the tenant predicate becomes if you don't partition

`10-disk-ann.md` recommends making the tenant predicate a *partition key*, not a graph-level
filter. This section is why: it shows what solving filtering *inside* the ANN index actually costs.

**ACORN** (Patel et al., SIGMOD 2024, arXiv:2403.04871, PUBLISHED). Prior specialized indices —
Filtered-DiskANN, NHQ — "restrict the cardinality of the predicate set to about 1,000 and only
support equality predicates." ACORN is predicate-*agnostic*: arbitrary boolean logic evaluated at
query time. It builds a denser HNSW (`ACORN-γ`, neighbor lists inflated by `γ` at build time) or,
zero-build-overhead, does two-hop expansion at query time over an ordinary graph (`ACORN-1`).
Measured: low-cardinality predicates (SIFT1M/Paper) **2–10×** higher QPS at 0.9 recall vs
Filtered-DiskANN/NHQ; high-cardinality (TripClick, LAION) **30–50×**, LAION-25M specifically
**>1,000×** vs naive pre/post-filtering. `ACORN-1` trades 1.5–5× lower QPS for 9–53× faster
indexing. Its own bound: expected in-predicate degree `E[|N_p(v)|]=γ·M·s` (`s`=selectivity),
disconnection probability `O(log n·(1−s)^(M·γ))` — exponentially small but non-zero, with an
explicit fallback to pre-filtering below a selectivity threshold. **A workspace filter across
thousands of unevenly-sized tenants is exactly the very-low, very-uneven-selectivity regime where
that fallback fires most**, which is the concrete failure mode partitioning avoids rather than
mitigates.

**CAPS** (Gupta et al., arXiv:2308.15014, PUBLISHED) takes the opposite bet: abandon graphs for
filtered search, use hierarchical space partitioning, reporting it beats graph-based constrained
search "in recall-latency tradeoffs, with only 10% of the index size" (exact recall/QPS not
retrieved — gap, not fabricated). Architecturally the closest published analog to
`10-disk-ann.md`'s tenant-partition proposal: a hard boundary beats a soft predicate-aware graph
once the predicate is known in advance and doesn't need arbitrary logic — which a tenant id
doesn't.

**NaviX** (Sehgal & Salihoglu, VLDB 2025, arXiv:2506.23397) is the closest relative to this
project's own ambitions: a vector index built *natively inside a graph DBMS* on top of HNSW,
predicate-agnostic, adaptively switching its search heuristic per iteration based on each
candidate vector's *local* selectivity rather than one global estimate — aimed at staying robust
under uneven correlation between the filter and the query. No recall/QPS numbers surfaced; the
adaptive-per-node-selectivity idea, not a number, is the transferable part.

**Filtered-DiskANN** rounds out the set at the conservative end: strong speedups, capped
cardinality, equality-only (per ACORN's characterization, itself an interested party's framing).
None of the four is evaluated with thousands of highly skewed partitions at 10⁹+, and ACORN's own
guarantee already degrades exponentially below a selectivity floor — the strongest evidence
available that `10-disk-ann.md`'s partition-by-workspace call is right: it converts one
unsolved-at-scale filtered problem into thousands of solved, unfiltered 10⁵–10⁷-node problems.

---

## 9. Synthesis

Everything here actually pushed past ~10⁸ converges on one shape: a cheap, near-linear coarse
structure (tree — ELPIS; clustering — SPANN, KIOXIA's Global Index) bounding candidate scope,
feeding a fine graph or beam search only within that scope. Nobody at this scale ships a flat
proximity graph alone, and FlatNav's result (§3) says the fine-grained level is right to stay
flat — the hierarchy worth keeping is the coarse partition, not extra navigation layers inside one
homogeneous graph. That's convergent with, not contradicted by, this project's own L0
(flat, EF-compressed CSR) plus L1 (community pyramid). Not yet validated: the specific choice of
four pyramid levels over fewer, wider ones (§3), and whether routing recall holds against
genuinely query-shaped, out-of-distribution probes rather than corpus-shaped ones (§4) — both
cheap experiments, not architecture changes, both worth running before either number ships. On
filtering, the literature already agrees with `10-disk-ann.md`: partition by tenant, don't filter.
