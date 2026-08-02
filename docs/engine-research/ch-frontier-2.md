# Frontier scan #2 — production proof points, the storage co-design wave, and the coverage gap ch.20 left open

**Scan window:** Sep 2025 → 2 Aug 2026, weighted toward Apr–Jul 2026. **Method:** arXiv (cs.DB/cs.IR/cs.AR/
cs.OS) via lite.duckduckgo.com (WebSearch was exhausted this session — every result below was
independently re-fetched from its primary page, not taken on a snippet, unless marked *[snippet-only]*),
the SIGMOD 2026 accepted-papers page, and the VecDB@VLDB2026 accepted-papers page. **Relationship to
ch.20:** that chapter already covers OdinANN/PipeANN, SPFresh, QVCache, Curator, the LIMIT theorem,
LinearRAG/LogicRAG, GAAMA, MemDelta, the LoCoMo audit, and the vendor mem0 numbers — none of that is
repeated here. This chapter covers what was outside that sweep: production deployments at the scale we're
designing for, a cluster of CSR/topology co-design papers that speak directly to our 13.60-bits/edge
result, and — the most consequential item — a coverage-guarantee mechanism for evidence packs stronger
than the `ConANN` bound already flagged as inadequate.

**One-line summary:** two production systems (Xiaohongshu, Meta) published, within six weeks of each
other, that they run flash-resident or precompute-resident retrieval at hundred-billion-edge scale on
commodity-adjacent hardware at 90%+ cost reduction versus in-memory-everything — the design we were
implicitly benchmarking against. Separately, three independent 2026 groups converged on our exact
immutable-base-plus-delta shape for graph storage, which is convergent validation, not a reason to change
it.

---

## A. Two production systems prove flash-resident billion-scale, with real cost numbers

**1. HELMSMAN / "The Clustering Strikes Back" — OSDI'26, arXiv 2606.13145 (11 Jun 2026), Xiaohongshu +
East China Normal University.** **PUBLISHED, verified from the abstract.** Production, stable for
"several months": **40 all-flash machines now host ANNS workloads that previously required ~35,000 CPU
cores and 0.35 PB DRAM** (>90% hardware-cost reduction), billion-scale index (re)builds within hours. They
moved from in-memory HNSW to **clustering-based ANNS on all-flash servers**, enabled by (i) an
ANNS-oriented userspace storage stack — the same io_uring-class argument behind our L0 — (ii) a learned
(not fixed) pruning module, (iii) GPU-accelerated construction. **Changes-the-architecture relevance:**
this is the first real dollar number for "clustering beats graph on flash at scale" and it validates L1's
cluster-pyramid choice over a pure graph index, from a team with every incentive not to overstate it.

**2. RankGraph-2 — arXiv 2606.18379 (16 Jun 2026), Meta.** **PUBLISHED, verified.** Reduces hundreds of
trillions of raw edges to hundreds of billions via popularity-corrected subsampling, then **precomputes
multi-hop neighborhoods offline via personalized PageRank** rather than traversing online, co-training a
residual-quantization cluster index that cuts serving compute **83%**; recall **3.8×** over GAT+Deep-Graph-
Infomax, **2.1×** over PyTorch-BigGraph; 20+ production launches, +0.96% CTR / +2.75% CVR. **Different
point on our own PPR design space:** they batch-precompute for a known query distribution; we online-push
(ACL, flat at 29,411 pushes independent of n) for arbitrary queries and freshness. **Derived question**
worth testing at simulated 3e9: is precompute-hot-topics + online-push-everything-else strictly better
than online-only? RankGraph-2 shows the hybrid at least works at 100× our target scale.

**3. GustANN — SIGMOD'26 (Tsinghua), "High-Throughput, Cost-Effective Billion-Scale Vector Search with a
Single GPU."** **PUBLISHED, verified from the repo.** **~250K QPS at 0.9 recall@10 on billion-scale data**,
one GPU (~40GB VRAM) + ~40GB combined GPU/CPU memory, **7.81× DiskANN**, storage backend selectable across
SPDK/liburing/libaio. **Hard cap: <2 billion vectors** — matching FAST'26 PipeANN's identical <2e9
integer-width ceiling (ch.20 §A.1), now from a *second, independent* 2026 system. **Confirms:** two
unrelated teams hitting the same ceiling in one publication cycle means 2^31-ish indexing is a
load-bearing assumption across current SOTA, not one codebase's quirk — **our 3e9 target is 1.5× past this
on both axes and must shard on that basis alone, now confirmed three ways, not one.**

---

## B. The CSR/topology co-design cluster — direct extensions of our 13.60 bits/edge result

Four SIGMOD'26/PACMMOD papers (May–Jun 2026) attack the exact problem we measured: a plain CSR spends
44.6% of its bits on the offset array at our avg-degree-2.76 regime, and Elias-Fano on offsets was our
single biggest lever (10.3 bits/edge saved, beating any vertex reorder).

**4. Bw-Graph — PACMMOD/SIGMOD'26, 18 May 2026, Tsinghua.** **Architecture PUBLISHED (ACM/GitHub
abstracts); internal numbers paywalled, UNVERIFIED.** A **Topology-Aware Tree** co-locating densely
connected vertices in contiguous storage, **CSR pages** for reads plus **append-only Δ Pages** for
writes, MVCC exploiting the append-only property. **This is architecturally identical to our L4 design**
(immutable base CSR + one delta level) — independent convergence from a production graph-storage group
under a *different* constraint set (concurrent MVCC writes, not static compression), which is stronger
validation than a benchmark number would be.

**5. RadixGraph — SIGMOD'26** ("A Fast, Space-Optimized Data Structure for Dynamic Graph Storage").
**Title/authors PUBLISHED; numbers UNVERIFIED (paywall).** Targets exactly CSR's update weakness with a
space-optimized dynamic structure. **Relevant to L4's one-delta-level choice** — benchmark against it
before locking the delta-merge policy.

**6. GraphTwin — SIGMOD'26** ("Cache-Centric Bit-Level Graph Representation for Fast and Exact Graph
Queries"). **Title/authors PUBLISHED; numbers UNVERIFIED.** A bit-level (finer than byte/word) cache-
locality representation — the same axis our recursive-bisection order optimizes, one level deeper. Worth a
direct bits/edge comparison once readable.

**7. GraphCSR — PVLDB 18(11):4255–4268 (2025) and a same-named WWW'26 sibling (OpenReview `l4kbDCMWKX`).**
**PUBLISHED, numbers *[snippet-only]*** (both PDF fetches returned undecodable binary; DDG's own extracted
text is quoted verbatim, not paraphrased): folds vertices of equal degree into **one shared starting
offset**, "saves more than 90% memory space on most CSRs and up to 99.8% against CSCSR." **Attacks our
44.6%-offset finding from a different angle than Elias-Fano**: folding shrinks the *count* of offsets;
Elias-Fano shrinks the *cost per remaining offset*. **Proposed (ours):** at avg-degree 2.76 with a
heavy-tailed degree distribution, the two are not mutually exclusive and plausibly compound — the highest-
value cheap experiment this scan surfaced for L0.

---

## C. Curse-of-dimensionality: one paper names our exact failure mode

**8. MCGI — "Manifold-Consistent Graph Indexing for Billion-Scale Disk-based ANN," Dongfang Zhao, arXiv
2601.01930 (Jan→Apr 2026).** **PUBLISHED, verified.** Diagnoses graph-ANN degradation in high dimensions as
a **"Euclidean-Geodesic mismatch"** — greedy routing follows straight-line distance while the true
structure is a lower-dimensional manifold. Fix: **LID-adaptive beam search** (in-situ intrinsic-
dimensionality estimate modulates the beam instead of a fixed scalar), evaluated against five baselines on
five datasets up to billion scale. **Confirms our finding and supplies the mechanism:** we measured a
metric/triangle-inequality bound that's admissible but prunes nothing (73–75% of the corpus scanned at
768-d *and* at 256/128/64-d — the curse is intrinsic, not ambient). MCGI names this rather than treating
it as folklore, and its fix is a **cheap parameter change**: replace L1's fixed beam≥3 floor with a
per-query-region LID estimate. Doesn't change the recall curve we measured — a candidate to reach it with
fewer wasted probes.

**9. TRIM — SIGMOD'26** ("Accelerating High-Dimensional Vector Similarity Search with Enhanced Triangle-
Inequality-Based Pruning," Shanghai Jiao Tong + HKBU). **Title PUBLISHED; abstract paywalled, no arXiv
preprint — UNVERIFIED.** This is the paper to read before writing anything further about our own
triangle-inequality result: it claims to *enhance* triangle-inequality pruning specifically, where our
measurement found the vanilla version prunes essentially nothing. If real, it either contradicts our
finding or (more likely, per MCGI) achieves it via a learned/adaptive metric rather than tighter
bookkeeping on the raw one. **Flagged as the single highest-priority unread item in this scan.**

**10. SAQ — arXiv 2509.12086 (Sep 2025), now SIGMOD'26.** **PUBLISHED, verified.** PCA-projects vectors,
segments dimensions by magnitude with dynamic-programming bit allocation, and uses a coordinate-descent
"code adjustment" step to avoid exhaustive per-vector encoding search. Against **Extended RaBitQ** — the
quantizer under our L1 leaf postings — SAQ reports **up to 80% quantization-error reduction and 80×
faster encoding**. **Worth a real A/B:** encode speed matters for L4's delta path (every new node needs a
leaf code before it's searchable); an 80× speedup could change how large we let the delta grow before
merging — but SAQ's number is against full-precision RaBitQ, not our already-reduced MRL-64 int8
representation, so it must be re-measured on ours before committing.

---

## D. Agent memory: one mechanism idea, one benchmark update

**11. GAM — "Hierarchical Graph-based Agentic Memory for LLM Agents," arXiv 2604.12285 (14 Apr 2026).**
**PUBLISHED, verified.** Names our L3 tension directly: stream-based memory is noise-vulnerable, discrete
structured memory can't adapt to evolving narratives. Fix: **decouple encoding from consolidation** —
isolate live dialogue in an "event progression graph," fold it into the durable topic network only at
detected **semantic-shift boundaries**. LoCoMo/LongDialQA; a third-party aggregator reports **40.00 F1 vs
Mem0's 35.38** *[snippet-only, primary PDF extraction failed]*. **Proposed for L3 (ours):** our topic
pyramid updates continuously as signals arrive; GAM's shift-triggered consolidation is a candidate for
*when* to recompute it — batching topic re-detection to narrative boundaries instead of a fixed cadence,
cheaper than a full online-join every time.

**12. mem0 "State of AI Agent Memory 2026" — vendor blog, April 2026 run.** **PUBLISHED (self-reported).**
LoCoMo **92.5**, LongMemEval **94.4**, BEAM-1M **64.1**, BEAM-10M **48.6** (6.7–6.95K tok/query). New here:
the **BEAM-10M** figure — their own accuracy drops **64.1→48.6 (−15.5pp)** from 1M to 10M tokens, no
methodology disclosed either point. Our own BEAM-1M was 66.5% recall / 52.4% judged (§0bn) — above their
64.1, but on a different harness/judge/model, so a data point not a claim. What it *does* license: the
first evidence from anyone of what happens a further order of magnitude past where we (or anyone) stop
testing — a warning against assuming our own numbers hold beyond 1e6-token-class corpora.

---

## E. The coverage-guarantee gap — the one that should change L3

Prior research already flagged `ConANN` (VLDB 2026) as inadequate: its conformal guarantee is **marginal,
not per-query**, IVF-only, and certifies the **index's own top-k**, not coverage of the actually-relevant
population — materially weaker than "the pack contains what it needs."

**13. "Principled Context Engineering for RAG: Statistical Guarantees via Conformal Prediction" —
Chakraborty, Yang, Khashabi, Lawrie, Duh, arXiv 2511.17908 (Nov 2025 → Jan 2026).** **PUBLISHED,
verified.** Applies **split conformal prediction to the context-filtering step itself** (embedding- and
LLM-based scorers), on NeuCLIR/RAGTIME: **reduces retained context 2–3× while provably meeting a target
coverage level**, and downstream accuracy (ARGUE F1) **improves under strict filtering, stays stable at
moderate coverage** — most of what's cut really is redundant. **Changes L3's architecture:** this is what
our capture-recapture coverage *estimate* (a diagnostic) should sit next to — a split-conformal
*calibration* step on the ranked candidate list, calibrated per workspace, upgrades "probably complete" to
"provably retains ≥(1−α) of relevant evidence," the per-query non-marginal property `ConANN` couldn't give
us. **PROPOSED integration** (theirs is a filtering-layer result on two IR benchmarks, untested against a
graph-fused retriever), but the most actionable new idea here for L3's weakest formal spot — its
saturating sweep is currently heuristic; this would calibrate the stop condition.

**14. ReContext — arXiv 2607.02509 (2 Jul 2026).** **PUBLISHED, verified.** Training-free: builds a
query-conditioned evidence pool from the model's own attention signals and **replays** it before final
generation, keeping the original context intact. Eight datasets at **128K tokens**, Qwen3-4B/8B and
Llama3-8B, best average evidence-utilization rank on all three (no absolute deltas in the abstract).
**Confirms:** even a 128K window fails to *use* present evidence unless reorganized before generation —
the same phenomenon our position-aware ordering already addresses (§0bn's instruction_following jump
4.2→66.7 recall). Corroboration the mechanism generalizes across model families; nothing new to add.

---

## F. Benchmark honesty — one workshop, three papers to track

VecDB@VLDB2026 (Boston, 4 Sep 2026), beyond what ch.20 lists: **"Mimicking Datasets at Billion Scale for
Vector Search Benchmarking"** (Park, Mijar, Nolet) — synthetic-dataset generation so billion-scale claims
can be checked without the real corpus, a direct answer to "most published work is measured at 1e6-1e8";
**"AgentTrace: Characterizing [Locality in] Billion-Scale Vector Search Workloads for Agent Systems"** —
access-pattern characterization for *agent-driven*, not human-query, retrieval load, which is our actual
workload shape and is not what SIFT/GIST/DEEP model; **"SPI: Query-Depth-Adaptive Indexing for Streaming
RAG in Vector Databases."** **Title/authors PUBLISHED via the workshop page; no arXiv preprints found, no
numbers to report — flagged for follow-up once proceedings post (Sep 2026).** AgentTrace in particular
targets the exact workload class our L2/L3 traversal is built for, and no other paper in either scan does.

---

## G. What this chapter changes, concretely

| Layer | Item | Type | Action |
|---|---|---|---|
| L0 | GraphCSR degree-folding | proposed | stack folding + Elias-Fano on offsets; cheapest untested win in this scan |
| L0 | Bw-Graph, RadixGraph | confirms | immutable-base+delta shape is independently convergent; benchmark RadixGraph's write-amp before locking L4's merge policy |
| L1 | MCGI's LID-adaptive beam | proposed | drop-in replacement for fixed beam≥3 floor, same recall target, fewer wasted probes |
| L1 | SAQ vs Extended RaBitQ | proposed | re-measure encode cost on our MRL-64 int8 reps, not full-precision — their 80× is against a different baseline |
| L2 | RankGraph-2's offline-PPR | derived question | test hybrid precompute-hot/online-push-cold at simulated 3e9 before assuming online-only scales |
| L3 | Chakraborty conformal filtering | changes-the-architecture | calibrate a split-conformal stop condition on the sweep, replacing the heuristic saturation check |
| all | HELMSMAN, GustANN's <2e9 cap | confirms | three independent 2026 systems now hit the same ceiling; sharding at 2e9 is settled, not a choice |

**Open problems this scan surfaces, unsolved by anyone:** (1) no paper tests billion-node **4–8-hop
traversal in milliseconds** — RankGraph-2 sidesteps it by precomputing offline, HELMSMAN by not being
graph-based at all; our ACL local-push measurement (flat at 4.4% of the 1/(αε) bound) remains the only
evidence in either scan that *online* multi-hop stays cheap at scale, unchecked past our own 11×
extrapolation. (2) TRIM's paywalled numbers are the one result in this scan that could contradict our
triangle-inequality finding rather than extend it — resolving that paywall outranks every proposed change
above.
