# Billion-scale vector search on SSD: DiskANN, SPANN, quantization

*Primary-source research pass. Every number below carries its source. Where I could not verify
something, it is marked **[UNVERIFIED]**. Nothing is estimated and presented as measured.*

---

## 1. Bottom line

**The famous "1B vectors, 64 GB RAM, 5 ms" result is real, but it is a *search-time* number on
128-dimensional bytes, and the constant that matters to us — RAM per vector — is Θ(N).** At our
target (3×10⁹ nodes, EmbeddingGemma 768-d) DiskANN's own published configuration needs **96 GB of
RAM just for the PQ table**, before a single graph byte. SPANN needs more. Both blow a 24–64 GB
budget. Only two designs survive at 3B on commodity hardware: (a) drive the resident code down to
**≤8–16 bytes/vector** via aggressive quantization over Matryoshka-truncated dimensions, or (b) put
the compressed codes on SSD too (AiSAQ). Everything else in this literature — ACORN, Starling,
in-memory HNSW — is measured at 10⁶–10⁸ and does not extrapolate.

**And the single highest-leverage move for us is not an ANN algorithm at all: partition by
workspace.** Our tenant predicate is mandatory and exact, so it should be a *partition key*, not a
filter. That converts one 3B-node filtered-ANN problem — which nobody has published at billion
scale — into thousands of 10⁵–10⁷-node unfiltered problems, which is a solved problem.

---

## 2. What DiskANN actually claims (verified against the paper)

Subramanya, Devvrit, Simhadri, Krishnaswamy, Kadekodi, *DiskANN: Fast Accurate Billion-point
Nearest Neighbor Search on a Single Node*, NeurIPS 2019. Verified from the PDF:

| Fact | Value |
| --- | --- |
| Search machine (**z840**) | dual Xeon E5-2620v4, **16 cores, 64 GB DDR4**, 2× Samsung 960 EVO 1 TB in RAID-0 |
| Headline | SIFT1B: **>5000 QPS, <3 ms mean latency, 95%+ 1-recall@1** |
| Resident compression | **Product Quantization, 32 bytes per data point** |
| One-shot build | **~2 days**, peak **≈1100 GB RAM**, on a 32-vCPU / **1792 GB** VM; avg degree 113.9 |
| 64 GB-compatible build | k=40 k-means shards, ℓ=2 overlap, R=64 → **348 GB index**, avg degree 92.1, **~5 days** on the z840, memory under 64 GB throughout |
| Merged vs one-shot | merged costs **≤20% extra latency**; one-shot reaches **98.68% 1-recall@1 at <5 ms** |
| Baselines | IVFOADC+G+P-16 plateaus at **37.04%** 1-recall@1; -32 at **62.74%**; DiskANN >95% in **under 3.5 ms** at the same memory footprint |

Three things the marketing summaries drop, and they matter to us:

1. **64 GB is the *serving* budget, not the *build* budget.** The one-shot index needed ~1.1 TB.
   The 64 GB path exists but costs 5 days and a lossy sharded merge.
2. **SIFT1B is 128-d `uint8` = 128 bytes/vector raw.** EmbeddingGemma at 768-d float32 is
   3072 bytes — **24× fatter**. Every "1B vectors in 64 GB" headline silently assumes a small,
   low-precision vector.
3. **The I/O trick that makes it work is free re-ranking.** "Reading a 4KB-aligned disk address is
   no more expensive than reading 512B," so the full-precision vector rides in the *same sector* as
   the adjacency list (degree-128 = 4×128 bytes). Re-ranking costs **zero extra reads**. This is the
   most directly stealable idea in the whole paper.

Search regime: BeamSearch with **W = 2, 4, 8**; the paper explicitly warns W ≥ 16 wastes compute
and bandwidth. At those widths, SSD load factor is **30–40%** and threads spend **40–50%** of query
time in I/O. NAND SSDs are quoted at **500K+ random reads/sec**, but the paper notes that saturating
the queues pushes read latency **over 1 ms** — so you deliberately run the drive under-loaded.

---

## 3. The RAM arithmetic at 3×10⁹ × 768-d — this is what breaks

DiskANN/SPANN keep an approximate distance table for **every** vector resident. That is Θ(N·bytes).

| Resident representation | bytes/vec | RAM at 3B |
| --- | --- | --- |
| raw float32 768-d (what hnswlib holds today) | 3072 | **9.2 TB** |
| PQ-32 (DiskANN's published setting) | 32 | **96 GB** ✗ over 64 GB |
| PQ-16 | 16 | **48 GB** — fits 64 GB, not 24 GB |
| PQ-8 | 8 | **24 GB** — fits 24 GB with nothing left over |
| RaBitQ 1-bit @ full 768-d | 96 | **288 GB** ✗ |
| RaBitQ 1-bit @ MRL-256 | 32 | **96 GB** ✗ |
| RaBitQ 1-bit @ MRL-128 | 16 | **48 GB** |
| AiSAQ (PQ codes on SSD) | ~0 | **~10 MB** (paper's claim, billion scale) |

*(Arithmetic is mine; the bytes/vector figures are from the cited papers.)*

**SPANN is worse, not better, for us.** Verified from the NeurIPS'21 PDF: SPANN's in-memory
navigating index is "about **10–12% of total vector number**" as posting-list centroids, tuned to
**32 GB for SIFT1B/SPACEV1B and 60 GB for DEEP1B** — chosen precisely to *match DiskANN's memory*.
Its headline ("90% recall@1 and recall@10 in ~1 ms with only 32 GB") is at 100–128 dimensions.
Scale the same 10% rule to 3B × 768-d and you are holding ~300M centroid vectors resident: hundreds
of GB. SPANN's memory is Θ(N·d) with a ~0.1 constant. It does not fit. (It *is* deployed in Bing at
"hundreds of billions scale" — but distributed across machines, which is the thing we're refusing.)

Machine for SPANN's numbers: 2× Xeon 8171M (52 cores), 128 GB RAM, 2.6 TB SSD RAID-0.

**The only structural escape at 3B in ≤24 GB is AiSAQ** (Kioxia, arXiv:2404.06004): PQ codes are
*not* loaded into DRAM — they are read from storage on demand, giving "approximately 10 MB memory
usage in query search with billion-scale datasets without critical latency degradation." I have not
verified the latency delta independently — treat the "without critical degradation" phrasing
sceptically; reading codes on demand must add I/O somewhere. **[Partially unverified]**

---

## 4. Disk footprint and I/O per query

DiskANN's SIFT1B merged index is **348 GB for 1B × 128-d uint8 ≈ 348 bytes/point**. For us, one node
must hold a full-precision vector + adjacency in a 4 KB sector:

- 768-d float32 (3072 B) + 64 neighbours × 4 B (256 B) = 3328 B → **1 node/sector → ~12.3 TB at 3B**
- 768-d int8 (768 B) + 64 × 4 B = 1024 B → **4 nodes/sector → ~3.1 TB at 3B**

So 3–12 TB of NVMe. Two 8 TB consumer drives cover it. Storage is *not* the binding constraint;
RAM is.

**I/O per query is comfortable.** Beam width 4 over ~8–10 graph hops ≈ 30–80 random 4 KB reads.
A Samsung 990 Pro is specified at **1,400K IOPS 4K random read at QD32** with **36 µs latency**
(vendor spec via IOmeter 1.1.0 — a marketing figure; single-thread QD1 is nearer ~28K IOPS from that
latency). Independent engineering measurement (wilsonl.in, CoreNN): memory read ~100 ns vs **SSD
random 4K read ~20,000 ns — 200× slower**. At ~10 beam rounds × ~100 µs that's ~1 ms of I/O per
query. For a PM-facing investigator running <50 QPS, the drive is nowhere near saturated. **Latency
per query, not IOPS, is our constraint** — which is the good case.

Real-world corroboration: the same engineer reports **1B Reddit-comment embeddings searched in 15 ms
from a 4.8 TB index**, going from **3 TB RAM (clustered HNSW) to 96 GB on one machine, ~40× cheaper**.

---

## 5. Quantization, ranked by bytes at recall

- **Extended RaBitQ** (Gao & Long, arXiv:2409.09913, SIGMOD 2025) is the current best-founded
  answer. Verified from the HTML: **B=5 bits/dim gives >95% recall, B=7 bits/dim >99% recall,
  *without* re-ranking raw vectors** (≈6.4× and 4.5× compression). The original RaBitQ (SIGMOD
  2024, arXiv:2405.12497) is 1 bit/dim with a *proven* error bound — the paper's own framing is
  that PQ "[does] not have a theoretical error bound," which is exactly why PQ's behaviour at a new
  scale is unpredictable. The library supports 3/4/5/7/8/9 bits.
- **Binary quantization is not usable alone.** Weaviate's own measurements: **32× memory reduction
  (HNSW 6,437 MB → 711 MB at 1M vectors)** but brute-force BQ recall of only **0.745–0.757** across
  768–4608 dimensions. Rescoring is mandatory, and Qdrant enables rescoring by default for BQ for
  this reason. This is fine for us *because DiskANN gives rescoring for free from the same sector*.
- **PQ/OPQ** is the incumbent and the DiskANN default (32 B). Practitioner guidance (Yichuan Wang):
  the sweet spot for text is **20–30× compression**, DiskANN can address "**roughly 40× the RAM
  size in storage**", and pushing past 40× "hurts accuracy significantly, requiring more search
  steps to compensate, which ultimately kills QPS." **[Blog, not peer-reviewed — treat as a
  practitioner prior, not a measurement.]**
- **ScaNN + SOAR** (NeurIPS 2023, arXiv:2404.00774) is genuinely strong but is an **in-memory**
  design; Google's blog gives no QPS/recall figures at all, only that competitors need "over 10×
  the memory and 50× the indexing time." Its multi-assignment ("spilling") *increases* index size
  by design. Not a disk answer.

---

## 6. Streaming inserts/deletes

Our KG is written continuously (§0aj streaming write path), so a static index is disqualifying.

**FreshDiskANN** (arXiv:2105.09613) is the reference result, and its numbers are specific. Machine:
bare-metal 2× Xeon 8160 (48 cores/96 threads) + 3.2 TB Samsung PM1725a. Week-long experiment on an
~800M-point SIFT1B subset:

- **<128 GB DRAM at all times**
- steady state **1800 inserts/s + 1800 deletes/s**, bursts to **40,000 inserts/s**
- insert/delete user latency **<1 ms even during a background merge**
- **1000 searches/s at 95+% 5-recall@5**; search-only with 64 threads **~6500 QPS, mean <10 ms,
  p99 <12 ms**
- **StreamingMerge: ~16,000 s (40 threads) to merge 30M inserts+deletes into an 800M index (a 7.5%
  change) — 8.5% of the ≈190,000 s (~53 h) it would take to rebuild from scratch**
- recall is stable over **50 delete/re-insert cycles**, stabilising after ~20 cycles; requires α > 1

**SPFresh** (SOSP'23) attacks the same problem on the SPANN side with **LIRE**, reassigning only
vectors at partition boundaries. Verified claims from Microsoft Research's page: at a **1% daily
vector update rate** on a billion-scale disk index it matches global-rebuild quality with "**only 1%
of DRAM and less than 10% cores needed at the peak**", and reports **2.41× lower P99.9 latency**.
Secondary summaries quote 10 GB memory / 2 cores / ~600 QPS / ~4 ms P99.9 — **[UNVERIFIED: from a
third-party literature review, not the paper; I could not extract the SOSP PDF, which is a slide
deck.]**

Note the cost that both papers make explicit: **a full rebuild at ~1B points is ~2 days of a 48-core
machine.** Any design that requires periodic rebuild is a design that is stale for two days.

---

## 7. Filtered search — the part that actually decides our architecture

Our workspace isolation is a **mandatory, exact, extremely high-selectivity** predicate, and
integration/entity-type/date filters sit on top of it.

**Filtered-DiskANN** (WWW'23) — the closest match, and it has a real SSD story. Verified from the
PDF: Azure E64dsv4, 64 vCPU, 500 GB RAM, 48 threads. Datasets are *small*: Turing 2.6M/100-d with
**3070 unique filters, 1.09 filters/point**; DANN 3.3M/64-d, 47 filters, 3.91/point. Both
FilteredVamana and StitchedVamana hold **90%+ recall as specificity ranges from 10⁻¹ to 10⁻⁶**,
where post-filtering baselines get "almost a 1000× lower QPS." Build times are **seconds to minutes**
(FilteredVamana: DANN 159.8 s, Turing 103.4 s; StitchedVamana: 469.9 s / 295.9 s). The SSD variant is
demonstrated on a **28M-point** DANN index (Xeon E5-2673v3, local SSD, beamwidth 4). Design point:
"indices which can support thousands of filters (|F| ~1000) with each point associated [with] tens or
hundreds of these filters." Crucially **FilteredVamana supports dynamic insertion**; StitchedVamana
is faster at query time but static.

**ACORN** (SIGMOD'24) is predicate-agnostic and impressive — and wrong for us. Verified from the PDF:
AWS m5d.24xlarge, **370 GB RAM**, 96 vCPUs. Its own tables: LAION-25M index **59 GB** (vs HNSW 54,
flat 47) and **TTI 38,007.5 s** (10.6 h) for 25 million vectors. Linear extrapolation to 3B is ~7 TB
RAM and ~53 days of build. The "2–1,000×" headline is against *post-filtering* at low selectivity;
against HNSW its own summary is "at most 1.3× larger index" and "at most 11× higher TTI". ACORN is an
in-memory design. **Reject.**

**The competition data says the honest thing: filtered ANN is unmeasured at billion scale.** Big ANN
NeurIPS'23 (arXiv:2409.17424) ran the **filter track on YFCC 10M/192-d**, OOD on **Yandex T2I
10M/200-d**, sparse on **MSMARCO/SPLADE 8.8M**, streaming on **MS Turing 10M/100-d** — all on an
**Azure D8lds_v5, 8 vCPU, 16 GB RAM** (streaming capped at 8 GB), 12-hour build limit. Winners:
filter **ParlayANN 37,671 QPS @ 0.9 recall** vs baseline 3,253 (≈11×); OOD **PyANNS / MysteryANN
(RoarANN) ~22,400 QPS @ 0.9**; sparse **PyANNS/GrassRMA 6,500 QPS** vs baseline 95; streaming
**PyANNS 0.8865** corrected recall. **Every track is 10⁷ — two orders below our target.**

**Therefore: partition, don't filter.** Making `workspace_id` a partition key (which our §0x
per-workspace DB isolation already does at the storage layer) means the tenant predicate costs
nothing, per-index N collapses to 10⁵–10⁷, the whole 3B RAM problem disappears, and a compromised
filter can never leak across tenants — the guarantee is structural rather than a scoring artefact.
Use Filtered-DiskANN labels *within* a workspace for integration/entity-type/date.

---

## 8. Is 768-d EmbeddingGemma right?

**EmbeddingGemma is already a Matryoshka model** — Google documents truncation **768 → 512 → 256 →
128** "with minimal quality loss", so adaptive dimensionality is available with **no retraining and
no re-embedding**. That is a genuine asset and we are not using it.

The right shape is DiskANN's, with MRL in the coarse slot: **coarse pass at 128–256 d (quantized,
resident) → rerank at full 768 d from the same 4 KB sector**. That is the only configuration where
the RAM table fits (§3) *and* final ranking quality is unchanged, because the rerank uses the
uncompressed vector.

**Do not take the MRL quality claim on faith.** The public figures are on other models and other
tasks — e.g. a Granite MRL model at **256-d scores 51.6 vs 52.6 at 768-d on MTEB Retrieval**. We
already have the instrument to settle this on our own corpus: `tools/bench_retrieval.py` with the
independently-judged pool (§0bh, nDCG@10 0.846 at 22.6k nodes). Re-running it at 768/512/256/128
is a few hours and replaces a guess with a number.

Two cautions: (1) our 0.846 was measured on **22,607 nodes** — recall at fixed k *falls* as N grows,
so it says nothing about 3B; (2) DiskANN is L2/MIPS-sensitive — practitioner guidance is "for
unnormalized embeddings, always use MIPS", and a metric mismatch silently degrades index quality.
**[Blog-sourced; verify against our own normalisation.]**

---

## 9. What specifically breaks at 3×10⁹

1. **hnswlib is out by ~150×.** 3B × (3072 B raw + links) ≈ **9.6 TB RAM**. Not a tuning problem.
2. **32-bit node IDs have 43% headroom left.** 3B vs the uint32 ceiling of 4,294,967,295. Adjacency
   lists, PQ tables and the ANN index all assume 4-byte IDs; at ~4.3B every adjacency list doubles.
   Design the ID width now. *(hnswlib's internal id type — I could not verify this session; the
   README documents no maximum. **[UNVERIFIED]**)*
3. **DiskANN's own RAM constant fails our budget** (§3): 96 GB at 32 B/vector.
4. **SPANN's centroid RAM is Θ(N·d)** and fails harder.
5. **Build is measured in days, not hours** — ~2 days at 1B (DiskANN one-shot, 1.1 TB RAM), ~53 h to
   rebuild an 800M index on 48 cores (FreshDiskANN). At 3B on 8 cores this is *weeks*. Incremental
   maintenance (FreshDiskANN/SPFresh) is not an optimisation; it is the only viable mode.
6. **The BM25 leg is the unexamined risk.** `bm25s`/scipy sparse index-width and memory behaviour at
   3B documents was **not verified this session** (web-search budget exhausted). It must be measured
   before it is assumed to scale. **[UNVERIFIED]**
7. **Filtered ANN at 10⁹ has no public measurement at all** (§7).

---

## 10. Recommendation for our stack

1. **Partition by workspace.** Highest leverage, lowest risk, already matches our isolation model.
2. **Replace hnswlib with DiskANN/Vamana per partition**, node = full-precision vector + adjacency
   in one 4 KB sector, so re-ranking is free. Keep bm25s + the graph leg and the swept RRF weights
   (dense 1.0 / lexical 0.8 / graph 0.3) unchanged — that fusion was measured, don't disturb it.
3. **Resident codes: extended RaBitQ over MRL-truncated 128–256 d**, targeting ≤16 B/vector, with
   full-768-d rerank. Fall back to AiSAQ-style codes-on-SSD only if RAM still doesn't close.
4. **Adopt FreshDiskANN's two-index shape** (SSD long-term + in-memory short-term + background
   StreamingMerge) rather than any rebuild-based scheme.
5. **Filtered-DiskANN labels within a partition**; reject ACORN.
6. **Measure MRL truncation on our own corpus before committing** — `tools/bench_retrieval.py`.

---

## Sources

- Subramanya, Devvrit, Simhadri, Krishnaswamy, Kadekodi. *DiskANN: Fast Accurate Billion-point Nearest Neighbor Search on a Single Node.* NeurIPS 2019. https://proceedings.neurips.cc/paper_files/paper/2019/hash/09853c7fb1d3f8ee67a61b6bf4a7f8e6-Abstract.html (PDF: https://suhasjs.github.io/files/diskann_neurips19.pdf)
- Singh, Subramanya, et al. *FreshDiskANN: A Fast and Accurate Graph-Based ANN Index for Streaming Similarity Search.* arXiv:2105.09613 (2021). https://arxiv.org/abs/2105.09613
- Chen, Zhao, Wang, Li, Liu, Li, Yang, Wang. *SPANN: Highly-efficient Billion-scale Approximate Nearest Neighbor Search.* NeurIPS 2021, arXiv:2111.08566. https://arxiv.org/abs/2111.08566
- Xu, Liang, Li, Xu, Chen, Zhang, Li, Yang, Yang, Cheng, Yang. *SPFresh: Incremental In-Place Update for Billion-Scale Vector Search.* SOSP 2023. https://www.microsoft.com/en-us/research/publication/spfresh-incremental-in-place-update-for-billion-scale-vector-search/
- Wang, Xu, et al. *Starling: An I/O-Efficient Disk-Resident Graph Index Framework…* SIGMOD 2024, arXiv:2401.02116. https://arxiv.org/html/2401.02116v3
- Ni, Xu, Wang, Li, Yao, Xiao, Zhang. *DiskANN++: Efficient Page-based Search over Isomorphic Mapped Graph Index using Query-sensitivity Entry Vertex.* arXiv:2310.00402 (2023). https://arxiv.org/abs/2310.00402
- Pan, Wang, Li. *LM-DiskANN: Low Memory Footprint in Disk-Native Dynamic Graph-Based ANN Indexing.* IEEE BigData 2023. https://cse.unl.edu/~yu/homepage/publications/paper/2023.LM-DiskANN-Low%20Memory%20Footprint%20in%20Disk-Native%20Dynamic%20Graph-Based%20ANN%20Indexing.pdf
- Jaiswal et al. *OOD-DiskANN: Efficient and Scalable Graph ANNS for Out-of-Distribution Queries.* arXiv:2211.12850 (2022). https://arxiv.org/abs/2211.12850
- Chen, Zhang, et al. *RoarGraph: A Projected Bipartite Graph for Efficient Cross-Modal Approximate Nearest Neighbor Search.* VLDB 2024, arXiv:2408.08933. https://arxiv.org/abs/2408.08933
- Tatsuno et al. *AiSAQ: All-in-Storage ANNS with Product Quantization for DRAM-free Information Retrieval.* arXiv:2404.06004 (2024). https://arxiv.org/abs/2404.06004
- Gao, Long. *RaBitQ: Quantizing High-Dimensional Vectors with a Theoretical Error Bound for ANN Search.* SIGMOD 2024, arXiv:2405.12497. https://arxiv.org/abs/2405.12497
- Gao, Long. *Practical and Asymptotically Optimal Quantization of High-Dimensional Vectors in Euclidean Space for ANN Search* (extended RaBitQ). SIGMOD 2025, arXiv:2409.09913. https://arxiv.org/html/2409.09913
- Sun, Simcha, Guo, et al. *SOAR: Improved Indexing for Approximate Nearest Neighbor Search.* NeurIPS 2023, arXiv:2404.00774. Blog: https://research.google/blog/soar-new-algorithms-for-even-faster-vector-search-with-scann/
- Gollapudi, Karia, Sivashankar, Krishnaswamy, Begwani, Raz, Lin, Zhang, Mahapatro, Srinivasan, Singh, Simhadri. *Filtered-DiskANN: Graph Algorithms for Approximate Nearest Neighbor Search with Filters.* WWW 2023. https://harsha-simhadri.org/pubs/Filtered-DiskANN23.pdf
- Patel, Kraft, Guestrin, Zaharia. *ACORN: Performant and Predicate-Agnostic Search Over Vector Embeddings and Structured Data.* SIGMOD 2024, arXiv:2403.04871. https://petereliaskraft.net/res/acorn.pdf
- Simhadri et al. *Results of the Big ANN: NeurIPS'23 competition.* arXiv:2409.17424. https://arxiv.org/html/2409.17424v1
- Kusupati et al. *Matryoshka Representation Learning.* NeurIPS 2022. https://proceedings.neurips.cc/paper_files/paper/2022/file/c32319f4868da7613d78af9993100e42-Paper-Conference.pdf
- Google. *EmbeddingGemma model overview* (MRL 768→512→256→128). https://ai.google.dev/gemma/docs/embeddinggemma
- Weaviate. *32x Reduced Memory Usage With Binary Quantization.* https://weaviate.io/blog/binary-quantization
- Qdrant. *Binary Quantization — Vector Search, 40x Faster* / rescoring & oversampling docs. https://qdrant.tech/articles/binary-quantization/
- Wilson Lin. *From 3 TB RAM to 96 GB: superseding billion vector HNSW with 40x cheaper DiskANN.* https://blog.wilsonl.in/diskann/
- Yichuan Wang. *Mastering DiskANN: Practical Lessons from Building Large-Scale Vector Search Systems.* https://yichuan-w.github.io/blog/How-to-build-diskANN-perfectly/
- Samsung. *990 PRO* product specifications (1,400K IOPS QD32 4K random read; 36 µs latency, IOmeter 1.1.0). https://news.samsung.com/ca/samsung-electronics-4tb-ssd-990-pro-series-brings-ultimate-performance-and-capacity-for-gamers-and-creators
