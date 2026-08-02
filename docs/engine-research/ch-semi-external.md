# Semi-External and External-Memory Graph Algorithm Design

## 1. The model this whole literature is answering to

Every system in this chapter implements, or deliberately escapes, the **Aggarwal–Vitter
parallel disk model (PDM)** [PUBLISHED: Aggarwal & Vitter, "The Input/Output Complexity of
Sorting and Related Problems," *CACM* 31(9):1116–1127, 1988]. PDM parameterizes a machine
by problem size *N*, internal memory size *M*, block transfer size *B*, and *D*
independent disks, counting only block I/Os. In the block-unit notation *n = N/B*,
*m = M/B* [PUBLISHED, Vitter, *Algorithms and Data Structures for External Memory*,
Foundations & Trends survey draft], the two load-bearing bounds are:

- **Scan**: *O(N/DB) = O(n/D)* — one sequential pass, linear in blocks.
- **Sort**: Θ*(n/D · log_m n)* (Theorem 5.1, citing Aggarwal–Vitter [23] and Nodine–Vitter
  [264]) — and the lower bound (Theorem 6.1) fixes the constant of proportionality at 2,
  derived from a permutation-counting argument identical in spirit to an information-
  theoretic bound.

The sentence that matters most here is the survey's own framing: *"many problems that can
be solved easily in linear time in the (internal memory) RAM model, such as permuting,
list ranking, expression tree evaluation, and finding connected components in a sparse
graph, require the same number of I/Os in PDM as does sorting."* [PUBLISHED, same survey,
opening of Ch. 5]. That line is why GraphChi, X-Stream, GridGraph, FlashGraph, Mosaic and
Blaze all reduce to variants of **one sequential pass, or a small number of sort-bound
passes, over the entire edge set**: whole-graph BFS, WCC and PageRank are, in the
I/O-complexity sense, *sorting problems*, and every design below answers the same
Θ(n log_m n)-or-Θ(n/D) target.

## 2. GraphChi: Parallel Sliding Windows (the vertex-centric baseline)

GraphChi [PUBLISHED: Kyrola, Blelloch, Guestrin, "GraphChi: Large-Scale Graph Computation
on Just a PC," OSDI 2012] partitions the vertex range 1..|V| into *P* disjoint
**intervals**, each backed by a **shard** holding every edge whose *destination* falls in
that interval, sorted by source. Processing interval *p* loads shard(p) fully (the
*memory-shard*, holding in-edges) plus a contiguous **sliding window** of out-edges from
every other shard; as the loop advances to *p+1*, each other shard's window simply
*slides forward* — edges for consecutive intervals sit contiguously by construction, so
the window never seeks backward. The paper's own accounting: *"PSW requires only P
non-sequential disk reads to process each interval… the total number of non-sequential
disk seeks for a full iteration has a cost of Θ(P²)."* That Θ(P²) is a function only of
partition count, independent of graph size, which is why PSW performs on both SSD and
rotational disk.

The I/O cost is `2|E|/B ≤ Q_B(E) ≤ 4|E|/B + Θ(P²)`: near-linear in edges. **Measured**
(Mac Mini, dual-core 2.5 GHz i5, 8 GB RAM, 256 GB SSD, P=20): five PageRank iterations on
**twitter-2010 (42M vertices, 1.5B edges)** in **486.6 s**. On an 8-core, 64 GB AMD
Opteron 8384 server, WebGraph belief propagation on **yahoo-web (1.4B vertices, 6.6B
edges)** finished in **25 minutes**, "almost as fast as Pegasus" — a Hadoop library
running on **over 100 nodes**; triangle counting on twitter-2010 took under 90 minutes
versus **over 400 minutes on a 1,600-worker Hadoop cluster**. Against distributed
shared-memory systems the story flips: **PowerGraph**, given 64× the machines, ran the
same PageRank in under 5 s versus GraphChi's 158 s, and triangle counting in 1.5 min
versus 60 min — GraphChi trades cluster throughput for single-machine cost-efficiency, not
absolute speed. Its known cost, later corrected: preprocessing ("Sharding") requires
several sequential passes to *sort* every shard by source — the survey's sort-bound, not
the scan-bound (GridGraph measures this directly, §4).

## 3. X-Stream: edge-centric streaming and the "no-sort" wager

X-Stream [PUBLISHED: Roy, Mihailovic, Zwaenepoel, "X-Stream: Edge-Centric Graph Processing
using Streaming Partitions," SOSP 2013] makes a structurally different bet: instead of
indexing edges by source for random-but-bounded access (GraphChi's shard), it **streams
the entire, completely unordered edge list** every iteration and never sorts. Their
motivating measurement, on their own testbed (16-core/64 GB, 7200 RPM 3 TB disk, 200 GB
PCIe SSD): *"bandwidth for sequential reads compared to random reads is 500 times higher
for disks, 30 times higher for SSDs. Even for main memory… sequential bandwidth outstrips
random access bandwidth by a factor of 4.6 for a single core and 1.8 for 16 cores."*
Edge-centric scatter/gather touches vertices *randomly* but edges *sequentially*; since
|E| ≫ |V| in most real graphs, X-Stream accepts random vertex access in exchange for
zero-sort edge access. **Streaming partitions** bound that random-vertex cost: vertices
are chunked so each chunk's working set fits in the target memory tier (CPU cache
in-memory, RAM out-of-core).

**Measured**: weakly connected components on graphs up to **512M edges in memory in 28 s**,
**up to 4B edges from SSD in 33 minutes**, and **up to 64B edges from magnetic disk in
under 26 hours**. On **yahoo-web** (1.4B vertices, 6.6B directed edges), WCC on disk took
**3h 22m 26s**. Against GraphChi on the same unsorted input, X-Stream usually finishes
*faster end-to-end including preprocessing* — "for three out of four algorithms… X-Stream
finishes execution on the same unsorted graph before GraphChi finishes sorting it into
shards." The design's cost is self-reported directly: for WCC on Twitter, X-Stream "sends
updates on only about **35% of the streamed edges, thereby wasting 65%**" of available
sequential bandwidth — every edge streams every iteration regardless of whether its source
is active, because flat streaming has no concept of skipping.

## 4. GridGraph: a 2-level grid that lets streaming skip work

GridGraph [PUBLISHED: Zhu, Han, Chen, "GridGraph: Large-Scale Graph Processing on a
Single Machine Using 2-Level Hierarchical Partitioning," USENIX ATC 2015] is best read as
a direct fix for X-Stream's wasted 65%. Vertices are split into *P* **1D chunks**; edges
are placed into a *P×P* **grid** of blocks by (source-chunk, dest-chunk) — no sort
required, one streaming pass converts an arbitrary edge list into the grid. The system's
**streaming-apply** model folds scatter and gather into one pass (`for each active block:
for each edge e in block: if F(e.source): Sum += F_e(e)`), and because each block records
which vertex chunks it touches, **inactive blocks are skipped entirely** — the selective
scheduling X-Stream's flat partition scheme cannot express. The per-iteration I/O amount
is stated directly: *E + P×V + 2×V* — one edge read, *P* re-reads of the (small) vertex
chunks, one vertex read/write. The tension is that a *large P* helps locality and skip
granularity but *inflates* the *P×V* term; GridGraph resolves it with a **virtual, coarser
Q×Q regrouping on top of the fine P×P grid**, where *Q* is chosen so *V/Q × (vertex-data
size) ≤ available memory* — the fine grid stays for skip granularity, the coarse grid
governs actual I/O passes.

**Measured (8 GB memory cap, i2.xlarge SSD instance)**: PageRank (20 iterations) on
**Twitter (61.6M vertices, 1.47B edges)**: GraphChi 1263 s, X-Stream 1779 s, **GridGraph
538.1 s**. On **Yahoo (1.41B vertices, 6.64B edges)**: PageRank GraphChi 13,076 s,
X-Stream 9,957 s, **GridGraph 4,719 s**; BFS — GraphChi and X-Stream both **failed to
finish in 48 hours**, GridGraph finished in 16,815 s (SSD) / 30,178 s (HDD). Direct I/O
accounting (PageRank on Yahoo, 5 iterations): GridGraph's input is about **60%** of
X-Stream/GraphChi's, its output about **4.5× less**. Preprocessing is asymmetric too: on
Twitter, GraphChi's sort-based sharding costs 516.3 s versus GridGraph's range-partition
at 56.59 s — GridGraph, like X-Stream, never sorts.

## 5. Semi-external memory: keep vertices resident, stream only edges

FlashGraph [PUBLISHED: Zheng, Mhembere, Burns, Vogelstein, Priebe, Szalay, "FlashGraph:
Processing Billion-Node Graphs on an Array of Commodity SSDs," FAST 2015] and Blaze
[PUBLISHED: Kim & Swanson, "Blaze: Fast Graph Processing on Fast SSDs," SC 2022] both
reject the "stream everything" premise in favor of **semi-external memory**: *"maintains
algorithmic vertex state in RAM and edge lists on storage."* [FlashGraph §1, attributing
the semi-external framework to Abello, Buchsbaum & Westbrook, and citing Pearce et al.'s
SSD traversal implementations of it.] Because vertex state fully fits in RAM, algorithms
issue **selective, on-demand edge reads** rather than a mandatory full scan — the FlashGraph
BFS example issues an SSD read for a vertex's edge list only inside `run_on_vertex`, only
once, only when that vertex is first activated.

FlashGraph runs on **SAFS**, a user-space set-associative filesystem over an SSD array;
their production number: **BFS on a page-crawl graph of 3.4 billion vertices and 129
billion edges in 298 s using only 22 GB of RAM** — "nearly seven million vertices per
second," faster than the array's own measured 900,000 random-4KB-IOPS ceiling, because
most edge-list fetches batch several vertices' I/O per request. Semi-external FlashGraph
achieves **up to 80% of its own in-memory implementation's performance** with only a 1 GB
page cache, and **outperforms GraphChi and X-Stream by "one or two orders of magnitude"**
on Twitter under an identical 8 GB, single-SSD constraint (hardware: 4× Xeon E5-4620 @
2.2 GHz, 512 GB DDR3, 15 OCZ Vertex 4 SSDs, ~900K aggregate random-read IOPS). Against
billion-vertex clusters: Pregel needed **300 multicore machines** and "a little over ten
minutes" for shortest path on a 1B-vertex/127B-edge graph; Trinity needed **14 twelve-core
machines** and "over ten minutes" for BFS on 1B/13B. FlashGraph did BFS on a *larger*
graph (3.4B/129B) in under five minutes on one.

Blaze diagnoses *why* FlashGraph and its successor Graphene under-utilize modern
ultra-low-latency NVMe ("FNDs," e.g. Optane, ~2.5 GB/s **symmetric** random/sequential):
message-passing synchronization creates a **skewed-computation** straggler that leaves
the SSD idle at iteration end (measured directly: FlashGraph's Optane read bandwidth
drops to **zero** for part of each iteration while a straggler drains its message queue),
and Graphene's topology-aware 2D partitioning creates **skewed I/O** across disks, up to
"**1.7–2.1×** more I/O to one disk than another." Blaze's fix, **online binning**,
propagates values through fixed-size, lock-free per-vertex-range bins consumed by
dedicated gather threads — no compare-and-swap, no straggler. Testbed: Xeon Gold 6230
(20 cores), 96 GB DRAM, 960 GB Intel Optane DC P4800X. **Measured**: up to **13.6×
speedup over FlashGraph** (PageRank, RMAT-30) and a consistent **1.6–7.9× over Graphene**;
Blaze reaches near the device's bandwidth ceiling where both predecessors sit idle part of
each iteration, and a synchronization-based ablation of Blaze itself only achieves
**38–85%** of that ceiling — confirming the lock-free bin design, not the faster drive
alone, is the win. (A separately-named "Bin-graph" system could not be located under
several targeted searches; the concrete, citable instance of lock-free edge-value binning
is Blaze's online binning, treated as that instance here — UNVERIFIED that a distinct
paper by that name exists.)

## 6. Mosaic: tiling for heterogeneous fan-out at trillion-edge scale

Mosaic [PUBLISHED: Maass, Min, Kashyap, Kang, Kumar, Kim, "Mosaic: Processing a
Trillion-Edge Graph on a Single Machine," EuroSys 2017] pushes semi-external philosophy
onto heterogeneous hardware — fast host cores for vertex-centric bookkeeping, Xeon Phi
coprocessors (61 cores each, 4 Xeon Phi 7120A units, 244 cores total) for edge-centric
work, over a fleet of NVMe drives. Its structural unit is a **Hilbert-ordered tile**: the
edge set is chopped into an *S×S* adjacency-matrix grid, each tile packed edge-by-edge
under a 2-byte local vertex-id budget (*I_max = 2^16*), and tiles are **enumerated and
prefetched in Hilbert-curve order** rather than row/column order, so spatially adjacent
tiles — guaranteed by the curve to share vertex-set locality — are processed near each
other in time, both for coprocessor cache locality and background NVMe prefetch. Unlike
prior Hilbert-ordered *edge* schemes, only the tiles are ordered, not the edges within
them, so "only one streaming step over the edge set" builds the structure — no global sort.

**Measured**: Mosaic "outperforms other state-of-the-art out-of-core engines by
**3.2–58.6×** for smaller datasets up to 4 billion edges," and completes **one full
PageRank iteration on a real one-trillion-edge graph in 21 minutes**, versus **3.8 hours
for Chaos** (a distributed disk-based engine, **9.2×**) and only **8.8×** slower than GraM,
a fully distributed *in-memory* engine, on the same dataset. Load imbalance across
coprocessors stayed under 2.3%, and Hilbert-tiling compressed real-world datasets by up to
68.8% versus uncompressed adjacency.

## 7. Edge-centric vs. vertex-centric: when each wins (synthesis)

The comparisons above resolve the edge-centric-vs-vertex-centric question along one axis:
**the ratio of useful to wasted I/O under the algorithm's own activity pattern.**
Vertex-centric sharding (GraphChi) pays a sort-bound preprocessing cost once but reads
exactly the edges a shard owns; edge-centric streaming (X-Stream) pays zero preprocessing
but reads *every* edge on *every* iteration regardless of relevance — measured at 65%
waste on a real WCC run. GridGraph shows this is not inherent to "edge-centric" but to
*flat* partitioning: a coarse selective-scheduling layer on the same streaming philosophy
converts wasted bandwidth into skipped I/O and yields the largest measured margins here
(2.3–2.8× over both ancestors). Semi-external designs (FlashGraph, Blaze) resolve the
tension differently — by making "which edges are relevant" answerable *before* any I/O,
because the vertex state that decides relevance is already RAM-resident; the residual cost
is purely the random-access penalty of the edge fetch, which modern NVMe (Optane's ~10%
sequential/random gap, vs. NAND's ~3×) has largely erased. Mosaic generalizes semi-external
one step further, making the *tile* rather than the vertex or edge the unit of locality.

## 8. What does — and does not — transfer to seed-driven local work

Every number in this chapter was produced by an algorithm that **must touch the entire
vertex or edge set at least once per iteration** — that is what "sorting problems in PDM"
means, and it is why the Aggarwal–Vitter sort bound governs GraphChi's shard construction,
and why even the *fastest* system here (Mosaic) reports its headline result as *minutes
per whole-graph PageRank iteration*, not milliseconds per query. This is squarely
**batched EM territory** — Vitter's own taxonomy [op. cit., §1.1] places sorting-adjacent
graph problems in the batched category, opposite the **online** category (dictionary
lookup, B-tree range search) that answers a single query with a *logarithmic*, not linear,
I/O count.

CARTOGRAPH's L2 — Personalized PageRank via ACL local push over a resident CSR — is an
online problem in this taxonomy, not a batched one. Its measured cost, O(1/(αε)) pushes
independent of *n*, holds flat at 29,411 pushes across an 11× corpus-size increase,
projecting to ≈81,000 nodes touched (≈0.0027% of the corpus) at 3e9 nodes. No system in
this chapter has an analogue: none answer a bounded-relevance query against a handful of
seeds — all converge a global fixed-point over every vertex. **[DERIVED]**: normalizing
GridGraph's own measured PageRank throughput (538.1 s for 20 iterations over 1.47B edges
⇒ ≈26.9 s per full pass) to the ~1e9-edge order of magnitude gives ≈18.3 s for one
whole-graph pass, against the **published** kPAR result of **42.4 ms for a top-1000
personalized-PageRank query on a 1e9-edge graph** [op. cit., already-established
benchmark] — roughly **430×** more wall-clock for one full-graph streaming pass than for
one seed-driven local push at the same graph scale. The entire performance category this
chapter surveys is the wrong shape for L2's workload, however well-engineered. What *does*
transfer, and is already embedded in CARTOGRAPH's design, is narrower: **the semi-external
principle itself** — keep the
structure that decides relevance (topology, not per-vertex algorithmic state, in our case)
resident in RAM, and pay I/O only for payload a traversal actually visits. That is
FlashGraph's and Blaze's bet, ported from "vertex value decides whether to fetch this
vertex's edges" to "resident CSR decides which few thousand nodes a local push ever
touches, and only their payload is worth an NVMe read." GridGraph's selective-scheduling
insight — skip a block when nothing inside it is active — is the one idea here
philosophically kin to bounded local traversal, because it is the only mechanism designed
to do *less than full* work; everything else optimizes the constant factor on doing *all*
of it.
