# Graph Storage Layout, Vertex Ordering and Cache Locality at 10⁹ Nodes

*Primary-source deep dive. Every number below carries its source. Numbers I computed myself are
labelled **[my arithmetic]**. Claims I could not verify against a primary source are labelled
**[low confidence]**.*

---

## 1. The budget: what 3 billion nodes actually costs

Start with the only two published systems that have genuinely been driven past 10⁹ *vertices* on
one box, because almost everything else in the reordering literature is measured at 10⁶–10⁸.

**Mosaic** (Maass, Min, Kashyap, Kang, Kumar, Kim, *EuroSys 2017*) is the load-bearing datapoint.
Its Table 4, read directly from the paper:

| graph | vertices | edges | raw | Mosaic size | bytes/edge | conversion time |
|---|---|---|---|---|---|---|
| twitter | 41.6 M | 1.5 B | 10.9 GB | 7.7 GB (−29.4%) | 5.5 | 2 m 24 s |
| uk2007-05 | 105.8 M | 3.7 B | 27.9 GB | 8.7 GB (−68.8%) | 2.5 | 4 m 12 s |
| hyperlink14 | 1,724.6 M | 64.4 B | 480 GB | 152.4 GB (−68.3%) | 2.5 | 50 m 55 s |
| rmat-trillion | **4,294.9 M** | 1,000 B | 8,000 GB | 4,816.7 GB (−39.8%) | 5.2 | **30 h 32 m** |

Two things fall out immediately. (a) **2.5 bytes/edge is achievable on real graphs** with a tiled,
locally-reindexed layout. (b) **Preprocessing is the thing that breaks at 10⁹.** The trillion-edge
conversion took 30½ hours; hyperlink14 ran at 21 M edges/s. That is a *one-shot, embarrassingly
parallel streaming sort* — the cheapest possible preprocessing — and it still costs a day and a
half. Any layout whose build step is worse than a linear streaming pass is disqualified for us.

**[my arithmetic]** Our KG is 22,607 nodes / 111,047 edges = mean degree 4.9. Extrapolated to
3 × 10⁹ nodes at the same density: ~14.7 B edges. At Mosaic's measured 2.5 B/edge that is **~37 GB
of adjacency** — genuinely NVMe-resident and, at 24–64 GB RAM, **10–40 % page-cache-resident**.
That is the single most important structural fact in this report: *our graph is sparse enough that
the adjacency fits, and the fight is purely about which pages get touched.* A naive CSR with 8-byte
offsets is a different story — 3 B + 1 offsets × 8 B = **24 GB of offsets alone**, which does not
fit the low end of our RAM target. Offsets must be delta/bit-packed or paged. Also note 3 × 10⁹
exceeds signed 32-bit (2³¹ = 2.15 B); unsigned 32-bit (4.29 B) barely fits with no headroom.
Mosaic hit this exactly — rmat-trillion has 2³² vertices and it uses "32-bit or 64-bit integer
based on the scale of the graph."

---

## 2. Vertex reordering: what the numbers really say (and they are not flattering)

The literature is much more equivocal than its abstracts suggest.

**Gorder** (Wei, Yu, Lu, Lin, *SIGMOD 2016*) greedily maximises neighbourhood overlap in a sliding
window. The 2021 ReScience replication (`lecfab/rescience-gorder`) reports **18.6 % average
speed-up** (31.5 % unstructured, 6.9 % structured) — but **once reordering time is charged, up to
96.5 % net slowdown**. Independently, VEBO (arXiv:1806.06576) claims it reduces ordering cost **up
to 1524×** relative to Gorder. Gorder's selection is inherently sequential. **Reject Gorder at
10⁹.**

**DBG** (Faldu, Diamond, Grot, IISWC 2019 / arXiv:2001.08448), across 40 application×dataset
combinations: **16.8 % average speed-up vs 11.6 %** for the best prior lightweight technique. Their
key mechanistic finding is one we must not repeat: *fine-grained* reordering (hub sorting) reduces
LLC misses **while increasing misses in the higher-level caches**, because it destroys community
structure. Locality is not a scalar.

**Barik et al., IISWC 2020** ("Vertex Reordering for Real-World Graphs and Applications", DOI
10.1109/IISWC50251.2020.00031) is the most adversarial study and the most useful. On 25 + 9
instances (largest: Orkut, 3.07 M V / 117 M E) on an 8-socket Xeon Platinum 8276 / 6 TB box:

- Top tier by average gap profile: **METIS-32, Grappolo (Louvain), Rabbit-Order**; then RCM at
  1×–8× worse; degree/hub schemes **10×–40× worse**.
- **RCM is decisively best at minimising graph bandwidth β** — all others 2×–22× larger.
- **"Schemes like Gorder and Slashburn … do not necessarily yield better results than the natural
  and random orderings"** on these instances.
- Ordering changes Louvain community detection **execution time up to 4× and iteration count up to
  10×**; serially, best (Grappolo) to worst (Degree Sort) is **1.3×–2.5×**.
- Sobering conclusion, quoted: *"the performance of auxiliary data structures can be more important
  than graph ordering."*

**Rabbit Order** (Arai, Shiokawa, Yamamuro, Onizuka, Iwamura, IPDPS 2016) is the one that survives
scrutiny: hierarchical community ordering mapped onto the cache hierarchy, plus *parallel
incremental aggregation* so the reorder itself is cheap. Reported **up to 3.5× PageRank speed-up
including reordering overhead**.

**Recursive graph bisection / BP** (Dhulipala, Kabiljo, Karrer, Ottaviano, Pupyrev, Shalita, *KDD
2016*, arXiv:1602.08820) is the only reordering algorithm whose paper explicitly demonstrates on
"graphs with billions of vertices and hundreds of billions of edges", with "efficient parallel and
distributed implementations". It optimises a compression objective (minimise adjacency-list gaps),
which is *also* a locality objective. The abstract reports "significant improvement of the
compression rate" without a headline percentage; for scale, Zuckerli (arXiv:2009.01353) reports
graphs **10 %–29 % smaller than WebGraph** at comparable decompression cost.

---

## 3. The finding that matters most for us: seed-driven ≠ full-graph analytics

Almost every number in §2 was measured on PageRank/BFS over the *whole* graph. Our access pattern —
ACL local-push PPR from a handful of seeds, 4–8 hops — is a *sampling* pattern. There is a direct
measurement of exactly this distinction.

"Can Graph Reordering Speed Up Graph Neural Network Training?" (arXiv:2409.11129, PVLDB 2025)
evaluated 12 orderings. Full-graph training: **Rabbit 1.31× average (max 2.19×), Metis-65536
1.33×**, while **Degree Sort 0.97×, Hub Sort 0.98×, SlashBurn 0.99× — i.e. net losses.** But under
**neighbourhood sampling** — the seed-driven pattern — **Rabbit gives 3.68× average on CPU and
3.22× on GPU**, and "higher fanouts increased effectiveness substantially."

> **Reordering pays roughly 3× more for seed-expansion workloads than for full-graph analytics.**
> This is the strongest single argument in this report for doing the work at all.

Cache-miss reductions from the same paper: Rabbit −36 % on `products` (CPU); Metis-65536 −39.44 %
on `products`, **−58.46 % on web-BerkStan** (GPU). Amortisation, measured: Rabbit pays for itself in
**2.9 epochs** (CPU/products) and 39.8 epochs (GPU/dimacs9-USA); **Metis-1024 needs 29.2 and 188
epochs**. On papers100M under sampling, Rabbit amortises in **3.2–6.65 epochs**.

The ANN literature agrees. Coleman, Segarra, Shrivastava & Smola (*NeurIPS 2022*, arXiv:2104.03221)
applied reordering to HNSW — a pruned-neighbour-graph walk, structurally identical to our hnswlib
leg — and measured **up to 40 % query-time improvement**, with **reordering time negligible against
index construction time**. Per the paper's reported results, **Gorder and RCM improve both P99 and
average latency by at least 20 % on SIFT100M**. That is free money for our existing 768-d HNSW
index, at 10⁵ nodes, today.

---

## 4. Edge blocks, space-filling curves, and 2D partitioning

Mosaic's design is the reference implementation of "make the working set fit a cache level by
construction". Read from the paper:

- The graph is cut into an S×S partition grid with **S = 2¹⁶**; edges are packed into **tiles**
  bounded by `I_max = 2¹⁶` *unique vertices*, so **local vertex ids are 2 bytes instead of 4–8**.
- Per-tile vertex state is therefore **2¹⁶ × 4 B = 256 KB**, deliberately sized to fit the 512 KB
  L2 per Xeon Phi core. Locality is a *design invariant*, not an emergent property.
- Tiles — **not edges** — are laid out in **Hilbert order**. The paper is explicit that this "saves
  one global sorting step" versus Hilbert-ordered *edges* (the COST approach), and that
  Hilbert-ordered edges also require a decompression phase at runtime.
- Hilbert order is then used for **background prefetch**: while processing tile *i*, neighbouring
  tiles are DMA'd from NVMe. Reads are **128 KB-aligned** to exploit NVMe internal parallelism.

Measured payoff: **cache miss rate 33.30 % on the host and 2.34 % on the coprocessor, versus
41.92 %–80.25 % for the other engines**. End-to-end PageRank: **58.6× vs GraphChi, 29.8× vs
X-Stream, 8.4× vs GridGraph**, all on the same 6-NVMe RAID-0 box. WCC: up to **801×** (min 1.4×).
Trillion-edge PageRank iteration: **1,246 s (20.8 min)**, **9.2×** faster than Chaos on 32 nodes.
Aggregate I/O reached **15 GB/s across 6 NVMes**; a single NVMe sustained **2.5 GB/s** on random
reads of a file.

Two adversarial notes. First, Mosaic's headline requires **Xeon Phi coprocessors**, which no longer
exist as a product; the *layout* transfers to commodity hardware, the *execution model* does not.
Second, the paper reports that **GraphChi improves only 2–3 % when moved from SSDs to NVMe or even
RAM disks** — an out-of-core engine whose layout is wrong cannot be rescued by faster storage. That
is the cleanest possible statement of why this topic matters.

GridGraph (Zhu, Han, Chen, *USENIX ATC 2015*) uses 1D vertex chunks × 2D edge blocks with dual
sliding windows and is the cheap-preprocessing option: Mosaic reports GridGraph converts small
datasets in **1–2 minutes**, but produces a representation **4.3× larger** (33.6 GB vs 7.7 GB on
twitter). X-Stream reads **3.8× more per iteration** than Mosaic.

**Cache-oblivious (van Emde Boas) layouts** give O(log_B N) transfers without knowing B, which is
theoretically attractive for a page cache we don't control. Practically, recent experimental work
finds the **Eytzinger layout usually fastest at larger sizes, contradicting earlier claims that
vEB/B-tree layouts win**, and that a **cache-*aware*** vEB implementation cut latency up to 45 % and
L3 misses up to 58 % **[low confidence — secondary sources only]**. Verdict: **reject vEB for
adjacency.** We know B (the NVMe sector and the ArcadeDB page size); cache-obliviousness buys
nothing and costs pointer indirection.

---

## 5. Partitioners: offline quality vs streaming incrementality

METIS/KaHIP produce the best cuts and appear in the top tier of Barik et al., but they are
multi-level, memory-hungry, and fundamentally **batch** — they cannot absorb a sync. Streaming
partitioners (LDG, FENNEL, HDRF) make a single pass with O(1) state per vertex/edge. Reported
comparisons: **LDG finds the best partition for 9.8 % of instances and averages 2.4 % better than
FENNEL**; **CUTTANA** (arXiv:2312.08356) improves runtime **up to 59 %** over HDRF/FENNEL/Ginger/
HeiStream **[medium confidence — from abstracts/snippets, not the tables]**. The most striking
commodity-hardware datapoint: with StreamCPI, FENNEL partitioned a graph of **17 B nodes / 1.03 T
edges on a Raspberry Pi**, where hashing was the only other feasible algorithm **[medium
confidence]**. Streaming partitioning at our scale is not the bottleneck.

---

## 6. The single biggest lever in *our* stack: ArcadeDB's page size

Verified from the ArcadeDB settings reference:

| setting | default |
|---|---|
| `bucketDefaultPageSize` | **65536 (64 KB)** |
| `initialPageCacheSize` | 65535 entries |
| `maxPageRAM` | **4096 MB** |
| `freePageRAM` | 50 % |
| `pageFlushQueue` | 512 |

Also: *"a single record can't exceed a page size"*, page sizes up to 1 MB have been tested in
production, and property names are dictionary-compressed to varint ids.

**[my arithmetic]** A 64 KB page is **16× the 4 KB NVMe sector** and **8× Neo4j's 8 KB block**.
If a KG node record is ~200 B, one random 1-hop touch transfers 64 KB to consume 200 B — **0.3 %
payload efficiency**, ~26 µs of transfer at 2.5 GB/s before latency. A 4-hop expansion with a
30-node frontier is ~120 page reads: at QD1 that is order **10 ms**; issued at QD32 via io_uring it
is well under 1 ms. **Queue depth and hop-level batching are worth more than any reordering.** This
is exactly DiskANN's design and exactly why it works.

Compare the two commercial points of reference. **Neo4j 5's Block format** groups data into **8 KB
blocks "designed to match the page size of modern NVMe drives and OS memory managers"**, and
co-locates a node, its properties and its **most frequently accessed relationships** in the same
block; Neo4j reports **~40 % better performance than the Record format with the whole graph in
memory**, some operations improving by an order of magnitude, and a further ~40 % available once the
Cypher planner exploits it. **Kùzu** (CIDR 2023) takes the columnar route: node-group columnar
storage so a query reading 2 of 20 properties touches only 2 columns, a **columnar CSR** adjacency,
factorised intermediate results and ASP/worst-case-optimal joins; validated at LDBC SF100
(~280 M nodes / 1.7 B edges) **[the SF100 figure is from secondary sources]**.

---

## 7. Co-location: the DiskANN lesson

**DiskANN** (*NeurIPS 2019*, Microsoft Research) indexes and serves **1 billion points on a single
workstation with 64 GB RAM and an inexpensive SSD**: **>5,000 QPS, <3 ms mean latency, 95 %+
1-recall@1 on 16 cores**, where FAISS and IVFOADC+G+P at similar memory **plateau near 50 %
1-recall@1**; it serves **5–10× more points per node** than HNSW/NSG at high recall.

The mechanism is a layout decision, not an algorithmic one: store each node's **full-precision
vector and its adjacency list contiguously in one sector**, so a hop costs *one* random read rather
than two. That is the design pattern to copy for a KG: **the node's payload and its adjacency must
share a page.** Neo4j's Block format is the same idea; Mosaic's tiles are the same idea at block
granularity.

---

## 8. Keeping locality when the graph never stops growing

This is where the literature is thinnest and we must be honest. Every high-quality ordering
(Gorder, BP, METIS, Rabbit) is a **global batch computation**. Our KG grows on every sync (§0aj
streaming write path). Three workable strategies, in increasing order of evidence:

1. **Append-then-place.** New nodes land in an unordered tail; a background pass places them into
   the ordering of the community they joined. We already compute that community: §4 topic assignment
   gives every signal a topic, and Rabbit/Grappolo — the *empirically best* orderings in both Barik
   et al. and the GNN study — are literally hierarchical-community orderings. **We are already
   paying for the expensive half of Rabbit Order and throwing it away.**
2. **Periodic full reorder, amortised.** The GNN study's amortisation numbers make this concrete:
   Rabbit pays back in ~3 epochs of sampling work, METIS in 29–188. If a full reorder costs one
   streaming pass (Mosaic: 21 M edges/s ⇒ **~12 min for 14.7 B edges [my arithmetic]**), reordering
   nightly is trivially affordable. Reordering with Gorder is not.
3. **Streaming partition assignment** (FENNEL/LDG/HDRF) for the *coarse* block, refined offline.

Do **not** reorder in place under a live reader — the vertex ids are the primary key. Build the new
permutation into a shadow file and flip an id-translation table, exactly as Mosaic keeps a per-tile
`local id → global id` index.

---

## 9. What actually breaks at 3 × 10⁹ nodes

1. **32-bit ids run out.** 3 B exceeds 2³¹; 2³² = 4.29 B leaves no headroom. Mosaic's answer —
   *global* 64-bit ids plus *local* 16-bit ids inside a 2¹⁶-vertex tile — is the right one and buys
   2.5 B/edge.
2. **Preprocessing, not query time.** 30 h 32 m for the trillion-edge conversion. Anything
   super-linear is out.
3. **The offset array.** 24 GB of 8-byte CSR offsets at 3 B nodes **[my arithmetic]** does not fit
   24 GB RAM. Bit-pack or page it.
4. **Page-cache residency.** ArcadeDB's `maxPageRAM` default of 4 GB against a multi-hundred-GB
   store is **<1 % residency**; almost every hop is a device read.
5. **Reordering evaluations don't transfer.** Barik et al.'s largest graph is 3.07 M vertices —
   three orders of magnitude below us. Their negative results on Gorder/SlashBurn are evidence
   about *those* algorithms' robustness, not proof about billion-node behaviour.
6. **QD1 latency dominates.** Published consumer NVMe QD1 figures are ~10–70 µs and 50–100K IOPS
   versus 1M at QD32 **[low confidence — tech-press, not primary]**; the primary anchor is Mosaic's
   measured 2.5 GB/s single-NVMe random-read file throughput and DiskANN's <3 ms at 1 B points.

---

## 10. Concrete recommendations for our stack

**Do now, cheap, measurable.**
- **Reorder the hnswlib index.** RCM or Gorder on a 10⁵-node ANN graph costs seconds; the published
  gain is **≥20 % P99/average latency** (arXiv:2104.03221) and reorder time is negligible vs build.
- **Drop `bucketDefaultPageSize` for `kg_edges`/`kg_nodes` to 4096 or 8192** and A/B it. 64 KB pages
  are the worst possible choice for pointer-chasing 200-byte records. Neo4j's whole Block-format
  win is 8 KB pages plus co-location.
- **Raise `maxPageRAM`** from 4 GB toward the box's real headroom, and pin it above the adjacency
  working set.
- **Batch every hop.** Our LazyKG already hydrates in batched SQL waves — that is the right shape;
  make the batch depth-synchronous so all frontier reads at hop *k* are issued together.

**Do next.**
- **Order vertices by the topic/community hierarchy we already compute.** This is Rabbit Order by
  another name, it is the top-performing family in both independent evaluations, and the expensive
  half is already a sunk cost in §4.
- **Co-locate node payload with adjacency in one page** (DiskANN/Neo4j Block).
- **Adopt Mosaic-style tiling** — a 2¹⁶-vertex bound per tile with 2-byte local ids — for the cold
  edge store. It is a single streaming pass, it gives 2.5 B/edge, and its cache-miss result
  (33.3 % vs 41.9–80.3 %) is the best published for this access shape.

**Reject.**
- **Gorder at scale** (sequential; up to 96.5 % net slowdown once charged; 1524× costlier than
  VEBO). **Degree/hub sorting** (0.97×–0.99× — measured net losses under sampling).
  **Cache-oblivious vEB** (we know B). **METIS as the online partitioner** (batch-only; 29–188
  epochs to amortise).

**Not verified, and worth measuring before believing.** Nobody in this literature has published
k-hop *seed-expansion latency* at 3 B nodes on a 24 GB box. Mosaic measured full-graph iterations;
DiskANN measured 1-NN queries. The 4–8-hop-in-milliseconds target is an extrapolation, and the
honest way to find the wall is to build the tiled store at 10⁸ and measure pages-touched-per-hop
directly.

---

### Sources

- Maass, Min, Kashyap, Kang, Kumar, Kim. *Mosaic: Processing a Trillion-Edge Graph on a Single Machine.* EuroSys 2017 — https://taesoo.kim/pubs/2017/maass:mosaic.pdf
- *DiskANN: Fast Accurate Billion-point Nearest Neighbor Search on a Single Node.* NeurIPS 2019 — https://papers.nips.cc/paper/9527-rand-nsg-fast-accurate-billion-point-nearest-neighbor-search-on-a-single-node
- Coleman, Segarra, Shrivastava, Smola. *Graph Reordering for Cache-Efficient Near Neighbor Search.* NeurIPS 2022 — https://arxiv.org/abs/2104.03221
- Faldu, Diamond, Grot. *A Closer Look at Lightweight Graph Reordering.* IISWC 2019 — https://arxiv.org/abs/2001.08448
- Barik et al. *Vertex Reordering for Real-World Graphs and Applications.* IISWC 2020 — https://eecs.wsu.edu/~ananth/papers/Barik_IISWC20.pdf
- *Can Graph Reordering Speed Up Graph Neural Network Training? An Experimental Study.* PVLDB 2025 — https://arxiv.org/html/2409.11129v1
- Dhulipala, Kabiljo, Karrer, Ottaviano, Pupyrev, Shalita. *Compressing Graphs and Indexes with Recursive Graph Bisection.* KDD 2016 — https://arxiv.org/abs/1602.08820
- Arai, Shiokawa, Yamamuro, Onizuka, Iwamura. *Rabbit Order: Just-in-Time Parallel Reordering for Fast Graph Analysis.* IPDPS 2016 — https://ieeexplore.ieee.org/document/7515998/
- Wei, Yu, Lu, Lin. *Speedup Graph Processing by Graph Ordering.* SIGMOD 2016; ReScience replication — https://github.com/lecfab/rescience-gorder
- Balaji, Lucia. *When is Graph Reordering an Optimization?* IISWC 2018 — https://brandonlucia.com/pubs/iiswc18-lws.pdf
- Zhu, Han, Chen. *GridGraph: Large-Scale Graph Processing on a Single Machine Using 2-Level Hierarchical Partitioning.* USENIX ATC 2015 — https://www.usenix.org/system/files/conference/atc15/atc15-paper-zhu.pdf
- *KÙZU Graph Database Management System.* CIDR 2023 — https://www.cidrdb.org/cidr2023/papers/p48-jin.pdf
- Neo4j. *Store formats* (Operations Manual) — https://neo4j.com/docs/operations-manual/current/database-internals/store-formats/ ; *Try Neo4j's Next-Gen Graph-Native Store Format* — https://medium.com/neo4j/try-neo4js-next-gen-graph-native-store-format-def10148c007
- ArcadeDB. *Settings* — https://docs.arcadedb.com/arcadedb/reference/settings ; *Storage Internals* — https://docs.arcadedb.com/arcadedb/reference/storage ; Discussion #228 — https://github.com/ArcadeData/arcadedb/discussions/228
- *Zuckerli: A New Compressed Representation for Graphs.* — https://arxiv.org/pdf/2009.01353
- *CUTTANA: Scalable Graph Partitioning for Faster Distributed Graph Databases and Analytics.* — https://arxiv.org/html/2312.08356v1
- *VEBO: A Vertex- and Edge-Balanced Ordering Heuristic.* — https://arxiv.org/pdf/1806.06576
- *Buffered Streaming Graph Partitioning.* — https://arxiv.org/pdf/2102.09384
