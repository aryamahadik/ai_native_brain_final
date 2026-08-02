# Systems That Actually Run Billion-Node Graphs: What Did It Really Take?

**Verdict up front:** "3 billion nodes, 6 hops, milliseconds, on a laptop" is **not achievable as stated**, and the reason is not engineering effort — it is that no production system has ever served a *multi-hop* query at millisecond latency without either (a) truncating the intermediate result set, or (b) replacing traversal with bounded local approximation. Every millisecond-latency number in the literature is a **1-hop** number. Every 6-hop-class number is a **minutes-to-hours** number. The talk conflates two workloads that differ by five orders of magnitude in latency.

Below, everything is sourced. Where a number is a vendor claim rather than an audited or peer-reviewed measurement, it is labelled.

---

## 1. The serving systems: what a real 1-hop costs

### Meta TAO (Bronson et al., USENIX ATC 2013)
TAO "continuously processes **a billion reads and millions of writes per second**" across "thousands of machines". Composition: **99.8% reads, 0.2% writes**. Overall cache hit rate **96.4%**. Cache servers: **144 GB RAM, 2× Intel Xeon 8-core E5-2660 @ 2.2 GHz with Hyperthreading, 10 GbE**.

| operation | p50 | avg | p99 |
|---|---|---|---|
| `assoc_count` **hit** | 1.1 ms | 2.5 ms | 28.9 ms |
| `obj_get` **hit** | 1.0 ms | 2.4 ms | 27.0 ms |
| `assoc_count` **miss** | 5.0 ms | 26.2 ms | 186.8 ms |
| `obj_get` **miss** | 8.2 ms | 75.3 ms | 186.4 ms |

Writes: **12.1 ms** same-region, **74.4 ms** remote. Failure fraction **4.9 × 10⁻⁶** over 90 days.

**The critical structural fact: TAO's API has no traversal.** It exposes `obj_get`, `assoc_range`, `assoc_count` — single-hop primitives. Multi-hop is the *client's* problem, executed as sequential round trips. Blending the hit/miss distribution above gives an expected ~**5.0 ms per hop** (0.964 × 2.4 + 0.036 × 75.3). Six sequential hops ≈ **30 ms floor**, on thousands of 144 GB machines, *before any fanout at all*.

### Meta Unicorn (Curtiss et al., VLDB 2013) — the most important datapoint in this entire report
Unicorn indexes "**trillions of edges between tens of billions of users and entities on thousands of commodity servers**", "serves its index **from memory**", and answers "billions of queries per day at latencies **in the hundreds of milliseconds**".

Its published benchmark ran on **7 racks × 37 machines (259 shards)**, dual 2.2 GHz Sandy Bridge, 10 Gbps NIC, index fully resident in memory:

- **1-hop** (`term likers:<CS page>`, 6 M+ likers, 100 results): **11 ms wall latency**, but **31,220 µs of aggregate CPU** summed across 37 index servers. One hop costs 31 CPU-milliseconds.
- **2-hop** (`apply friend: likers:<CS page>`): latency **passes 100 ms at an inner truncation limit of roughly 5,000**. At truncation 10⁵ it reaches **~2,000 ms** and **1.5 × 10⁵ ms aggregate CPU**.

The authors' own conclusion: *"barring architectural changes — we will always have queries that require truncation"* and *"it is always possible to construct 'needle-in-a-haystack' queries that elicit bad performance."*

**Read that again.** Facebook, with the graph entirely in RAM across 259 shards, could not hold a **two**-hop query under 100 ms without capping the intermediate set at ~5,000 elements. Average node degree in their graph is <1,000, average user ~130 friends.

### Twitter GraphJet (Sharma et al., VLDB 2016) — the best single-machine serving result
This is the strongest evidence *for* the single-box thesis, and its caveats are the whole story.

- The **entire bipartite user↔tweet graph in memory on one server**: "can hold **O(10⁹) edges using less than 30 GB of RAM**."
- Hardware: **2× Intel Xeon E5-2620 v2 6-core @ 2.10 GHz** (12 cores). Genuinely commodity.
- Ingest: **up to 1 million edges/sec** during cold-start catch-up; tens of thousands/sec steady state.
- Serving: **500 recommendation requests/sec/server at p50 = 19 ms, p90 = 27 ms, p99 = 33 ms**, translating to "several million edge read operations per second". >99.99% success over 30 days.
- Those 19 ms are a **multi-step personalized random walk (SALSA)** — not a point lookup. This is the closest thing in the literature to "many hops, one commodity box, milliseconds."

**But the caveats are load-bearing.** GraphJet holds a **temporal window of the last *n* hours** and discards older index segments — "the graph for our purposes does not grow without bound." It supports **no edge deletions**, stores **no edge timestamps**, is **bipartite**, and bit-packs edge type + vertex id into a single 32-bit integer, capping each index segment at **2²⁹ ≈ 537 million vertices**. Fault tolerance is **full replication** — every server holds a complete copy. It is a *bounded, append-only, property-free, recency-windowed* graph. That is what buys 30 GB and 19 ms.

The paper also offers the honest back-of-envelope that our own thesis rests on: *"Consider a graph with ten billion edges: even a naïve representation as an edge list would occupy a mere 80 GB."*

---

## 2. The analytics systems: 3 billion nodes on one box — in minutes, not milliseconds

### FlashGraph (Zheng et al., FAST 2015 / arXiv:1408.0500)
The single largest graph credibly processed on one machine with published per-algorithm numbers.

- Hardware: **4× Intel Xeon E5-4620 @ 2.2 GHz (32 cores / 64 threads), 512 GB RAM**, 15 OCZ Vertex 4 SSDs behind 3 LSI SAS HBAs delivering **~900,000 reads/sec** aggregate.
- **Page graph: 3.4 billion vertices, 129 billion edges, 1.1 TB, diameter 650** — "the largest graph used for evaluating a graph processing engine to date."

With a 4 GB page cache (semi-external: vertex state in RAM, edge lists on SSD):

| algorithm | runtime | init | RAM |
|---|---|---|---|
| BFS | **298 s** | 30 s | **22 GB** |
| WCC | 461 s | 32 s | 47 GB |
| PageRank | 2,041 s | 33 s | 46 GB |
| Betweenness | 595 s | 33 s | 81 GB |
| Triangle count | 7,818 s | 31 s | 55 GB |

**This is the exact scale we are targeting — 3.4 B vertices — and a single BFS takes 298 seconds using 22 GB.** Semi-external memory scales with |V|, not |E|, which is why 22 GB suffices; but 22 GB *is already the whole commodity budget*, before vectors, before properties.

Reference points from the same paper: **Pregel** used **300 multicore machines** for shortest path on 1 B vertices / 127 B edges and took "a little over ten minutes"; **Trinity** took over ten minutes for BFS on 1 B vertices / 13 B edges on **14 machines**. FlashGraph's cost argument: an equivalent in-memory cluster needs "**48 machines with 512 GB RAM each … 24 TB aggregate**", i.e. 24–48× the cost.

### GraphChi (Kyrola et al., OSDI 2012) — the true commodity floor
A **2012 Mac Mini, 8 GB RAM, 256 GB SSD**: Twitter-2010 (1.5 B edges) PageRank 3 iterations in **13 minutes**; UK-union (**3.8 B edges**) PageRank 100 iterations in **581 minutes**; triangle counting on Twitter-2010 in **55 minutes**; Yahoo-web at 6.7 B edges. HDD ≈ 2× slower than SSD.

A literal Mac Mini can *hold and process* a 3.8-billion-edge graph. It takes ten hours.

### Mosaic (Maass et al., EuroSys 2017) and TeraPart (arXiv:2410.19119)
Mosaic runs **one PageRank iteration on a trillion-edge graph in 21 minutes** on a single machine — but that machine has **NVMe arrays plus Xeon Phi coprocessors**, not a laptop. It is 9.2× faster than distributed disk-based Chaos and **8.8× slower** than distributed in-memory GraM. Its published landscape table is worth memorising:

| approach | intended scale | throughput | bottleneck | cost |
|---|---|---|---|---|
| single machine, in-memory | 1–4 B edges | 1–2 B edges/s | CPU/memory | medium |
| single machine, out-of-core | 5–200 B edges | 20–100 M edges/s | CPU/disk | low |
| Mosaic | 1 T edges | 1–3 B edges/s | NVMe | low |
| cluster, in-memory | 5–1000 B edges | 1–7 B edges/s | network | **high** |

Mosaic also records a finding that kills the naive "just buy a faster NVMe" fix: *"GraphChi improves the performance only by 2–3% when switched from SSDs to NVMe devices or even RAM disks."* Out-of-core engines are CPU-bound on their own indirection, not I/O-bound. Faster storage without a redesign buys ~nothing.

**TeraPart (2024)**, the current single-machine SOTA for trillion-edge partitioning, needs "**around 900 GiB of RAM**" to partition one trillion edges in 8 minutes. That is the honest 2024 number for single-machine trillion-scale: 900 GB, not 24.

---

## 3. What the graph actually costs in bytes (WebGraph / LAW)

Boldi–Vigna WebGraph compression, on published datasets:

| dataset | nodes | arcs | bits/link |
|---|---|---|---|
| EU-2015 | 1,070,557,254 | 91.8 B | **0.899** |
| UK-2014 | 787,801,471 | 47.6 B | 1.027 |
| GSH-2015 | 988.5 M | 33.9 B | 1.606 |
| ClueWeb12 | ~978 M | 42.6 B | 1.756 |
| **Twitter-2010** | 41.7 M | 1.47 B | **13.897** |
| English Wikipedia-2025 | 6.96 M | 181 M | **13.086** |

**This table is the trap.** 0.899 bits/link makes a 92-billion-arc web graph fit in ~10 GB — and that number is the one that gets quoted. But web crawls compress that well only because URL-lexicographic ordering produces enormous locality and reference compression. **Social and wiki-link graphs — the ones structurally like a knowledge graph — cost ~13–14 bits/link, a 15× penalty.** A KG built from heterogeneous SaaS records has no URL ordering to exploit.

At 13.9 bits/link, a 3 B-node graph at average degree 10 (30 B edges) is **~49 GB of topology alone** — no labels, no properties, no text, no vectors. 64-bit node ids alone for 3 B nodes are **24 GB**.

**Cross-check against vendor guidance:** Neo4j's official capacity formula is `server.memory.pagecache.size = 1.2 * (data volume and native indexes)` — provision RAM at **120% of the entire store**. Amazon Neptune Analytics prices capacity such that "**each m-NCU corresponds to one GB of memory**", with a documented 256 GB example for a PageRank job; Neptune Serverless NCUs are ~2 GB each. Cloud vendors sell graph analytics **by the gigabyte of RAM**, which tells you exactly what they believe about residency.

---

## 4. Vector retrieval is the binding constraint for a *hybrid* engine

Our stack is dense + BM25 + graph. The dense leg breaks first.

**DiskANN (Subramanya et al., NeurIPS 2019)** — the strongest pro-feasibility result anywhere: it can "index, store, and search a **billion point database on a single workstation with just 64 GB RAM** and an inexpensive SSD." On SIFT1B: **>5,000 QPS, <3 ms mean latency, 95%+ 1-recall@1, on a 16-core machine**. FAISS and IVFOADC+G+P at comparable memory **plateau at ~50% 1-recall@1**.

The design constraints are the transferable lesson: reduce random SSD accesses to "**a few dozen**" and round trips to "**under ten, preferably five**", because "an inexpensive retail-grade SSD requires a few hundred microseconds to serve a random read and can service about **~300 K random reads per second**." FAISS's own position, quoted in the paper: *"Faiss supports searching only from RAM, as disk databases are orders of magnitude slower. Yes, even with SSDs."*

Scale honestly: DiskANN is **1 B points / 64 GB**. Three billion nodes with one 768-d vector each is ~3× that — **~192 GB by linear extrapolation**, and uncompressed EmbeddingGemma float32 would be 9.2 TB. Alibaba's Taobao deployment sharded **2 B 128-d points across 32 machines** for ~5 ms; the paper notes extending to hundreds of billions "would require thousands of machines." **AiSAQ (arXiv:2404.06004)** pushes the other way — ~10 MB query-time memory at billion scale by offloading PQ vectors to SSD — which is the direction a 24 GB budget must go.

---

## 5. Benchmarks: what audited numbers actually cover

**LDBC SNB Interactive** (audited, ldbcouncil.org): Graph Engine Service, 2025-12-01 — **SF1000 at 125,873 ops/s** (SF100 129,090; SF300 139,411). GraphScope Flex, 2024-05-14 — SF1000 at 127,785 ops/s. Hardware is disclosed only in the FDR PDFs, not the summary tables.

**LDBC SNB BI** (audited): TuGraph at **SF30000** — Power 111,775 / Throughput 56,920 (2023-12-03); TigerGraph SF10000 — 89,445 / 41,026.

**LDBC Graphalytics** datasets: the largest scale class (3XL) is **graph500-30 at 447 M vertices / 17 B edges**; 2XL is datagen-sf10k-fb at 100 M / 9 B. **The biggest standard audited analytics graph is ~0.45 B vertices — nearly an order of magnitude below 3 B nodes.**

**TigerGraph's own claims** (vendor, not audited by a third party for these figures): LDBC SNB at "108 TB" — 73 B vertices, 534 B edges — on a **40-machine cluster**; "2-hop path queries 40×–337× faster"; "the majority of OLAP-style iterative and deep-link graph queries were answered **in under a few minutes**." Note what is absent: **no 1-hop, 3-hop, or 6-hop latency figures are published**, and the headline scale required 40 machines. "Deep-link" queries resolve in *minutes*. Treat the "deep link analytics in real time" positioning accordingly.

---

## 6. Feasibility verdict on "3 B nodes, 6 hops, milliseconds, laptop"

**Hop-count arithmetic settles it.** At average degree 10, a 6-hop neighbourhood is 10⁶ nodes; at Facebook's ~130, it is 130⁶ ≈ 4.8 × 10¹² — larger than the graph. **A 6-hop traversal is not a retrieval operation; it is a full-graph scan.** At DiskANN's measured ~300 K random reads/sec, 10⁶ random accesses is **~3.3 seconds**, and that assumes perfect one-read-per-node. Unicorn's data confirms the same thing empirically at 2 hops on 259 in-memory shards.

Component-by-component:

| claim | verdict | evidence |
|---|---|---|
| 3 B nodes resident on 24–64 GB | **topology only, and tight** | ~49 GB at 13.9 bits/link for 30 B edges; 24 GB for ids alone |
| 3 B nodes + 768-d vectors on 24–64 GB | **No** | DiskANN: 1 B points needs 64 GB; ~192 GB extrapolated |
| 6 hops exact, milliseconds | **No** | Unicorn: 2 hops >100 ms at truncation 5,000, in-memory, 259 shards |
| 6 hops *approximate*, milliseconds | **Yes** | GraphJet: multi-step SALSA, p50 19 ms, 12 cores, <30 GB for 10⁹ edges |
| "no accuracy loss vs in-memory" | **False as stated** | FlashGraph's "80%" is *performance*, not accuracy; DiskANN trades measurable recall |
| billion-scale on one commodity box | **Yes, for the right workload** | GraphJet, FlashGraph, DiskANN, GraphChi all demonstrate it |

**The one honest path is the one already in our stack.** Andersen–Chung–Lang local-push PPR has work bounded by ~1/(αε), **independent of |V|**. That is the only mechanism in the literature that makes "deep traversal at constant latency on an arbitrarily large graph" coherent — because it never traverses 6 hops. It explores a bounded, provably-approximate neighbourhood. GraphJet's 19 ms is the same trick (sampled random walks, not exhaustive traversal). Unicorn's truncation is the same trick, done crudely.

**Realistic ceiling for 8 cores / 24–64 GB / NVMe:** roughly **10⁹ resident edges** (GraphJet-class, property-free, compressed) plus **10⁸–10⁹ SSD-resident PQ-compressed vectors** (DiskANN/AiSAQ-class), served by bounded local push with ε-truncation, at 10–50 ms p50. That is **1–3 orders of magnitude below 3 B nodes with full hybrid retrieval** — and our current measured point (22.6 K nodes / 111 K edges, 31 ms, nDCG@10 0.846) is 10⁵× below the target, with an entirely in-RAM hnswlib index that is the first thing that will break.

**Recommended framing:** stop saying "3 billion nodes, 6 hops, milliseconds." Say "bounded-work local retrieval whose latency is independent of corpus size, with a declared recall bound." The first is refuted by every system above; the second is what GraphJet, DiskANN and ACL local push actually deliver — and it is a stronger claim, because it is true.

---

## Sources

- Bronson et al., *TAO: Facebook's Distributed Data Store for the Social Graph*, USENIX ATC 2013 — https://www.usenix.org/system/files/conference/atc13/atc13-bronson.pdf
- Curtiss et al., *Unicorn: A System for Searching the Social Graph*, PVLDB 6(11), 2013 — http://www.vldb.org/pvldb/vol6/p1150-curtiss.pdf
- Sharma et al., *GraphJet: Real-Time Content Recommendations at Twitter*, PVLDB 9(13), 2016 — https://www.vldb.org/pvldb/vol9/p1281-sharma.pdf
- Zheng et al., *FlashGraph: Processing Billion-Node Graphs on an Array of Commodity SSDs*, FAST 2015 — https://arxiv.org/abs/1408.0500
- Maass et al., *Mosaic: Processing a Trillion-Edge Graph on a Single Machine*, EuroSys 2017 — https://taesoo.kim/pubs/2017/maass:mosaic.pdf
- Kyrola et al., *GraphChi: Large-Scale Graph Computation on Just a PC*, OSDI 2012 — https://github.com/GraphChi/graphchi-cpp
- Salwasser et al., *Tera-Scale Multilevel Graph Partitioning*, arXiv:2410.19119 — http://arxiv.org/abs/2410.19119
- Subramanya et al., *DiskANN: Fast Accurate Billion-point Nearest Neighbor Search on a Single Node*, NeurIPS 2019 — https://suhasjs.github.io/files/diskann_neurips19.pdf
- Tatsuno et al., *AiSAQ: All-in-Storage ANNS with Product Quantization*, arXiv:2404.06004 — http://arxiv.org/abs/2404.06004
- Boldi & Vigna, WebGraph / Laboratory for Web Algorithmics datasets — https://law.di.unimi.it/datasets.php
- LDBC SNB Interactive audited results — https://ldbcouncil.org/benchmarks/snb/interactive/
- LDBC SNB Business Intelligence audited results — https://ldbcouncil.org/benchmarks/snb/bi/
- LDBC Graphalytics datasets — https://ldbcouncil.org/benchmarks/graphalytics/datasets/
- TigerGraph benchmark claims (vendor) — https://www.tigergraph.com/benchmark/
- Neo4j memory configuration guidance — https://neo4j.com/docs/operations-manual/current/performance/memory-configuration/
- Amazon Neptune pricing / Neptune Analytics m-NCU definition — https://aws.amazon.com/neptune/pricing/

### Coverage gaps (not verified — do not cite as fact)
LinkedIn LIquid/GAIA, Twitter FlockDB internals, Google Knowledge Graph and Pregel/Mesh serving figures, Alibaba GraphScope/iGraph internals, Nebula/JanusGraph/Dgraph/ArangoDB/Ultipa/PuppyGraph benchmarks, and Kuzu's published benchmarks were **not** reachable in this session (search budget exhausted; several hosts 403'd). The Pregel and Trinity figures quoted above are **secondary**, taken from FlashGraph's related-work section, not from the original papers. LDBC audited **hardware** configurations live in per-audit FDR PDFs that were not retrieved, so the ops/sec figures above should not be read as single-machine results.
