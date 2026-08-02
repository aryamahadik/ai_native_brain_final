# Attack: does the physical envelope close?

**Role:** hostile reviewer. Mandate: stop CARTOGRAPH from shipping a number that is wrong.
**Method:** every quantitative claim in the synthesis was recomputed from primitives, independently
of the chapter that produced it. Where a claim rests on an external result, that result was fetched
and read. Nothing below is quoted from another chapter without being re-derived.

**Verdict up front.** The envelope does **not** close as stated. Three budgets silently fail and one
target is refuted by our own measurements:

| # | Claim under test | Status |
|---|---|---|
| 1 | 3e9 nodes in 24 GB | **FAILS** at the measured degree; passes only under three unverified assumptions stacked |
| 2 | sub-100 ms retrieval | **FAILS by 42x** if L3 grounding is in the budget; passes with ~29 ms if it is not |
| 3 | "no accuracy loss" | **REFUTED** by our own numbers, by ~5 orders of magnitude |
| 4 | the corpus can be built at all | **FAILS**: 694 days to embed once, 102 GB to reorder once, on the stated box |
| 5 | payload/COGS model | **WRONG BASE**: understates NVMe by 2.03x; the "3x saving" is 3x of itself |
| 6 | the "1.5x resident-footprint spread" | **NOT AN ERROR** — a unit/scope confusion. The proposed fix deletes the reverse graph. |

Six further defects are itemised in §8. One recommendation already in the synthesis (`retire the
26/28.4 GB figures`) is **actively dangerous** and must be withdrawn.

---

## 1. The load-bearing constant is wrong, and it is not an extrapolation error

Every RAM figure in this programme is `N × d̄ × 13.60 bits / 8`. The whole capacity model turns on
`d̄`. CARTOGRAPH uses **2.76**. That number is not reproducible from any graph this project has
logged:

| snapshot (CLAUDE.md) | N | E | d̄ | vs 2.76 |
|---|---|---|---|---|
| §0az post-rebuild `kg_nodes`/`kg_edges` | 2,282 | 4,840 | **2.121** | 0.77x |
| §0aq Data-graph export | 4,851 | 17,165 | **3.538** | 1.28x |
| §0bf live graph (`graph_search`) | 22,607 | 111,047 | **4.912** | **1.78x** |
| §0bg/§0bh retrieval benchmark corpus | 22,607 | 111,047 | **4.912** | **1.78x** |

The graph the retrieval quality numbers were measured on — the 22,607-node one that produced
nDCG@10 0.846 — has **d̄ = 4.912**. The capacity model was built on a graph 1.78x sparser than the
one the quality model was built on. These two halves of the design have never been evaluated on the
same object.

**DERIVED.** Forward-only topology at 3e9 nodes, 13.60 bits/edge, Elias-Fano offsets at
`2 + log2(E/N)` bits, select accelerator at 18.75% of the high-bits array:

| d̄ | E (arcs) | adjacency | EF offsets | **total, forward** | **total, bidirectional** |
|---|---|---|---|---|---|
| 2.76 (assumed) | 8.28e9 | 14.08 GB | 1.30 GB | **15.5 GB** | **31.7–31.9 GB** |
| 3.538 | 10.62e9 | 18.05 GB | 1.43 GB | **19.6 GB** | **39.9–40.1 GB** |
| **4.912 (measured)** | 14.74e9 | 25.05 GB | 1.61 GB | **26.8 GB** | **54.3–54.5 GB** |

At the measured degree, **forward-only topology alone is 26.8 GB — over the 24 GB floor before a
single centroid, hash bucket or page-cache page is allocated.**

### 1b. And d̄ is a policy constant, not a property — which forks into two failures

`SHARED_ENTITY` edges are quadratic in an entity's mention count by construction, and CLAUDE.md
§0az documents that they are truncated by `KG_SHARED_ENTITY_MAX_FANOUT`. So `d̄` is set by a cap,
not observed. There are exactly two branches and neither is costed:

- **cap loose** → `d̄` densifies → the RAM model breaks (§2).
- **cap binds** → `d̄` held flat → edges are silently dropped from precisely the hub entities that
  carry cross-integration evidence. §0az already recorded this as a live determinism bug
  (`sorted(signal_ids)` truncated at the fanout cap re-cut a *different* subset each rebuild).

There is no third branch. The design currently assumes the benefit of branch 2 (flat memory) and
the accuracy of branch 1 (complete edges).

---

## 2. Densification: the model is the a = 1.0 special case, which nobody has ever measured

**PUBLISHED** — Leskovec, Kleinberg & Faloutsos, *Graphs over Time: Densification Laws, Shrinking
Diameters and Possible Explanations*, KDD 2005 (arXiv:physics/0603229); fetched from
`cs.cornell.edu/home/kleinber/kdd05-time.pdf`. The densification power law is `e(t) ∝ n(t)^a`, with
measured exponents:

- arXiv citation graph **a ≈ 1.5**
- patent citation graph **a ≈ 1.66**
- autonomous systems **a ≈ 1.34**
- affiliation graph **a ≈ 1.3**
- stated range 1–2, typically **[1.3, 1.7]**
- **a = 1 is exactly "constant average degree"**

CARTOGRAPH's memory model *is* the a = 1.0 case. The paper that named the law reports a = 1.0 for
none of its datasets.

**DERIVED.** Growing our measured 22,607-node / 111,047-edge graph to 3e9 nodes (×132,702):

| a | E at 3e9 | d̄ | forward adjacency @13.60 b | verdict |
|---|---|---|---|---|
| 1.00 | 1.47e10 | 4.91 | 25.1 GB | fits 64 GB only |
| **1.05** | 2.66e10 | 8.86 | 45.2 GB | fits 64 GB only |
| 1.10 | 4.79e10 | 15.98 | 81.5 GB | **impossible** |
| 1.30 (lowest published) | 5.07e11 | 169 | 862 GB | **impossible** |
| 1.66 (patents) | 3.54e13 | 11,813 | 60 TB | **impossible** |

The design does not survive a densification exponent of **1.10**. The lowest exponent in the
founding paper is 1.30. A KG assembled by an extraction pipeline is not obviously a citation graph,
so this is not proof of failure — but the burden is now on CARTOGRAPH to demonstrate a ≈ 1.0
empirically, and it has never been measured on this corpus at two scales.

**This is the cheapest decisive experiment in the entire programme**: log (N, E) at the existing
corpus checkpoints, fit the slope. One query, one afternoon, and it decides whether the memory
model is a model or a coincidence.

---

## 3. The 24 GB box does not have 24 GB

Every N\* table in the synthesis treats 24 GB as CARTOGRAPH's budget. CLAUDE.md §0az states the
production target verbatim: *"production is Ubuntu 8-core CPU / 24 GB serving 5-7 people."* That is
the box the **whole product** runs on, and its residency is already committed:

| already resident on the stated box | GB | source |
|---|---|---|
| ArcadeDB JVM heap (`-Xms=-Xmx=4G`, **pre-allocated**) | 4.00 | §0az deploy |
| ArcadeDB page cache (`arcadedb.pageCacheMax=6G`) | 6.00 | §0az deploy |
| container slack to its stated 11 GB limit | 1.00 | §0az deploy |
| EmbeddingGemma-300M resident (torch, fp32) | 1.20 | §0ay/§0au |
| CrossEncoder reranker (`webtool.rerank`) | 0.10 | §0au |
| GLiNER2 + DeBERTa-v3 NLI | 1.60 | §0az |
| uvicorn/FastAPI + numpy/arrow | 1.20 | derived |
| Next.js `next start` | 0.50 | derived |
| `kg_worker` separate process (2nd KG + 2nd embedder) | 1.50 | §0u |
| kernel + page tables + slab | 0.80 | derived |
| **TOTAL SPOKEN FOR** | **17.90** | |

**CARTOGRAPH's real residency budget on the stated production box is 6.1 GB.**

**DERIVED — N\* under the real budget** (bytes/node = adjacency + EF + select + BBHash + centroids):

| budget | d̄=2.76 fwd | d̄=2.76 bidi | d̄=3.54 fwd | d̄=4.91 fwd | d̄=4.91 bidi |
|---|---|---|---|---|---|
| **6.1 GB (real shared box)** | **0.98e9** | 0.55e9 | 0.80e9 | 0.61e9 | 0.33e9 |
| 13 GB | 2.09e9 | 1.17e9 | 1.71e9 | 1.30e9 | 0.70e9 |
| 24 GB (dedicated) | 3.85e9 | 2.16e9 | 3.16e9 | **2.40e9** | 1.30e9 |
| 32 GB | 5.13e9 | 2.88e9 | 4.21e9 | 3.20e9 | 1.73e9 |
| 64 GB | 10.27e9 | 5.77e9 | 8.42e9 | 6.40e9 | 3.46e9 |

**On the box the product actually runs on, N\* is 0.98e9 at the most optimistic degree and
direction — 3.1x short of target.** Either the build assumes a dedicated machine (in which case say
so, and re-price it against a 2026 DRAM market that has risen 80–98% QoQ, §7), or 3e9 was never on
the table.

---

## 4. Latency: the retrieval stack passes; the pack assembler does not

**DERIVED.** 8 cores, AVX-512 FMA, ~0.70 TFLOP/s effective (35–50% of peak, generous for batch-1
GEMV), 50 GB/s DDR5, 80 ns random DRAM, NVMe 3 GB/s at QD128.

| term | ms | note |
|---|---|---|
| query encoder EmbeddingGemma-300M (int8, 16 tok) | **13.7** | compute-bound; see caveat below |
| L1 pyramid routing, 4 levels × beam 3 × fan 304 | 0.01 | 234 KB streamed, 12 misses |
| L1 leaf postings from NVMe | 0.17 | ~53 × 4 KB |
| L2 ACL push, 29,411 pushes, 228k random DRAM acc @ MLP=10 | 1.83 | **18.3 ms at MLP=1** |
| BM25 leg, 5 terms @0.05% selectivity, 7.5e6 postings | **12.50** | budgeted by nobody |
| rerank / payload fetch | 0.26 | → 0 if RaBitQ B=7 lands (§6) |
| RRF fusion + pack assembly | 0.50 | |
| **subtotal, retrieval only** | **28.97** | **PASSES, 71 ms spare** |
| L3 MiniCheck grounding, 60 units | **4,200** | **FAILS by 42x** |

### 4a. The grounding stage is the hard failure

**PUBLISHED** — Tang, Laban & Durrett, *MiniCheck: Efficient Fact-Checking of LLMs on Grounding
Documents*, EMNLP 2024, arXiv:2404.10774. Released variants: MiniCheck-RoBERTa-Large (355M),
MiniCheck-DeBERTa-v3-Large (435M), **MiniCheck-Flan-T5-Large (770M)** — the last being the one that
"reaches GPT-4 accuracy."

**DERIVED**, FLOPs = 2 · params · tokens, at 0.70 TFLOP/s:

| variant | 60 units × 128 tok | × 256 tok | × 400 tok |
|---|---|---|---|
| RoBERTa-Large 355M | 7,790 ms (78x over) | 15,579 ms | 24,343 ms |
| DeBERTa-v3-Large 435M | 9,545 ms (95x over) | 19,090 ms | 29,829 ms |
| Flan-T5-Large 770M | 16,896 ms (169x over) | 33,792 ms | **52,800 ms (528x over)** |

Even grounding only the **8 cited units** at 128 tokens on the *smallest* variant is 1,273 ms —
still 12.7x over budget. There is **no configuration in which sub-100 ms and the L3 grounding gate
both hold on 8 CPU cores.** The resolutions are: run grounding asynchronously and restate the target
as "sub-100 ms evidence *assembly*"; or buy an accelerator, which the commodity-8-core premise
forbids. Pick one explicitly — do not let the target and the gate coexist unexamined in the same
architecture diagram.

### 4b. The encoder is not safely 13.7 ms either

**UNVERIFIED and the most consequential unmeasured number in the chapter.** The only figure in the
programme is **97 ms**, on a loaded machine. The only vendor figure I could find (EmbeddingGemma
model card, via aggregators) is **"sub-22 ms on EdgeTPU"** — a dedicated NPU. An 8-core CPU is not
faster than an EdgeTPU. That makes my 13.7 ms optimistic and puts the plausible range at **22–97
ms**, i.e. **22–97% of the entire budget**. At 97 ms the retrieval-only subtotal is **112 ms — the
budget is blown before a single graph edge is touched.**

Consequence for the programme's priorities: the synthesis recommends engineering L2 from 18.3 ms to
0.29 ms via MLP. That is a real 18 ms. It is also a smaller number than the *uncertainty* on the
encoder. **Measure the encoder on a quiet target box before any further traversal
micro-optimisation.**

---

## 5. "No accuracy loss" is refuted by our own measurements

Three independent numbers, all ours:

1. **Coverage.** Selectivity of 219–1,056 relevant records at 22,607 nodes, scaled by 132,702, gives
   **29.1M–140.1M relevant records per query** at 3e9. A depth-60 pack has recall
   **4.3e-7 to 2.1e-6**. The *entire* 81,000-node ACL frontier caps recall at **0.058%–0.279%**.
2. **Routing.** Measured recall@10 = **0.887** at m=8 on MRL-64 int8 — an 11.3% loss at *one* level.
   If the ~8-point-per-level loss does not fully recover at every level, four levels compound to
   **0.619**. Recovery was measured at one level and assumed at four.
3. **No exact fallback.** Our own metric-bound experiment prunes nothing (73–75% of the corpus
   scanned at 768/256/128/64-d). There is no exact path to degrade to.

"No accuracy loss" is not an ambitious target, it is a **false statement about a system we have
already measured**. Strike it. Replace it with the two things that are actually defensible:
*answer-sufficiency@k*, and *no regression against the shipped 22,607-node baseline
(nDCG@10 0.846 / MRR 0.903)*.

The ACL flatness result deserves a sharper reading than it has been given. The push count is flat in
N **because the bound is n-independent** — that is what makes latency survive. But the relevant
population grows linearly in N. **The property that saves the latency budget is precisely the
property that destroys recall.** It is not a free lunch; it is an accuracy cost that has been
recorded on the latency ledger.

---

## 6. The payload and COGS model has the wrong base

**Claimed:** 6.05 TB → 2.02 TB by replacing the co-located fp32 rerank vector with Extended
RaBitQ B=7 (672 B); NVMe rent $3,240/mo → ~$810/mo.

**DERIVED.** 672 B is correct (768 × 7/8). But:

- 3e9 nodes × 4096 B sector = **12.29 TB**, not 6.05 TB.
- 3e9 × 3072 B (768-d fp32) = 9.22 TB even counting the vector alone.
- 6.05 TB implies **2016.7 B/node** = exactly **3 × 672**. The "before" figure was computed as three
  times the "after" figure, not from the stated sector or the stated vector.
- **Understatement factor: 2.03x.**
- A 4x cut of a 4096 B sector is 1024 B/node, not 672 — the sector must also carry the RaBitQ
  posting, node header, provenance and text offsets.

| configuration | sector | payload | @$0.08/GB-mo | @$0.125 |
|---|---|---|---|---|
| co-located fp32 rerank (current) | 4096 B | **12.29 TB** | $983/mo | $1,536/mo |
| RaBitQ B=7 + 352 B metadata | 1024 B | **3.07 TB** | $246/mo | $384/mo |
| RaBitQ B=4 + metadata | 512 B | 1.54 TB | $123/mo | $192/mo |

The claimed $3,243/mo requires **$0.264/GB-month**, roughly 3.3x commodity NVMe rent. The
*direction* of the recommendation survives and is correct; **every absolute number attached to it
does not.** The real saving is $983 → $246/mo (4.0x), not $3,240 → $810 (3x).

**The recommendation itself is better supported than the chapter claimed.** Fetched
arXiv:2409.09913 (Gao, Gou, Xu, Yang, Long, Wong — *Practical and Asymptotically Optimal
Quantization…*), §5.2.2, verbatim: *"At a compression rate of about 6.4x and 4.5x, it stably
produces over 95% and 99% recall respectively **without accessing raw vectors for re-ranking**."*
4.5x of 3072 B = 683 B ≈ the 672 B of B=7. The paper explicitly claims the rerank tier can go.

**Two caveats the chapter must carry.** The largest dataset in that paper is **million-scale** (the
only size mentioned is "a million-scale dataset of 3,072 dimensions") — 3e9 is **3,000x beyond it**.
And ">99% recall" is ANN top-k recall on generic benchmarks, not fused dense+BM25+graph nDCG@10.

---

## 7. Three budgets that appear in no table

**7a. The MPH is not safe at the quoted size.** BBHash at 3.7 bits/key × 3e9 = **1.39 GB** — the
quoted figure is correct *for the hash*. But a minimal perfect hash is perfect only on the key set
it was built from. For any id **not** in the base — a delta id, a typo, a cross-tenant probe — it
returns a *valid* ordinal in [0, N). That is a silent wrong-node read, not a miss. Detecting it
requires a stored verifier:

| verifier | cost | residual FP rate |
|---|---|---|
| 8-bit fingerprint | **+3.00 GB** | 1/256 |
| 16-bit | +6.00 GB | 1/65,536 |
| 32-bit | +12.00 GB | 1/4.3e9 |
| full 64-bit key | +24.00 GB | 0 |

At the 24 GB floor the *cheapest safe option* is 12.5% of the entire budget. In a
namespace-per-tenant system where the ordinal *is* the address, a 1/256 cross-tenant misread is a
tenant-isolation defect, not a cache miss.

**7b. The BM25 leg is under-budgeted.** The synthesis carries ~23.5 GB = 7.8 bytes/node. At §0az's
own measured `normalized_text` average of 89 chars (~15 tokens), a compressed posting list at
~1.25 B/posting is ~18.75 B/doc = **56 GB**, and uncompressed is ~225 GB. 23.5 GB is optimistic by
**2.4x at best**. It cannot be resident; it is an NVMe structure with a 12.5 ms query cost (§4).

**7c. DRAM prices invert the standard escape.** **PUBLISHED (secondary, TrendForce-derived;
primary press release not directly reachable):** server DRAM contract prices **+80–98% QoQ in
Q1 2026**, with **+58–63% projected for Q2 2026**; NAND is not moving comparably. The synthesis
recommends *"the minimum viable configuration is 40 GB, not 24"*. That recommendation was written
against 2025 pricing. **In this market, the cheapest fix is to push the reverse CSR and the BM25
postings to NVMe, not to buy DRAM.** Re-price before provisioning.

---

## 8. Six defects in the synthesis itself

**8a. `retire the 26 GB and 28.4 GB figures` is dangerous and must be withdrawn.** I reconstructed
all four disputed numbers from one model:

| figure | what it actually is |
|---|---|
| **18.73 GB** | fwd adjacency + EF + MPH + centroids = **18.57 GB** ✓ |
| **26 GB** | bidirectional adjacency alone = **26.22 GiB** ✓ |
| **28.4 GB** | the same number in decimal GB = **28.15 GB** ✓ |
| **34.0 GB** | bidi adjacency + EF + MPH + centroids = **33.94 GB** ✓ |

There is **no arithmetic disagreement**. The "1.5x spread" is entirely (i) forward vs bidirectional,
(ii) GB vs GiB, (iii) what is included. The 18.73 GB figure is **forward-only** and does not account
for the reverse CSR that L2's own connection queries require. Retiring 26/28.4 in its favour would
delete the reverse graph from the budget by editorial fiat. **Withdraw the recommendation; replace
it with a single stated convention (decimal GB, direction explicit, inclusions enumerated).**

**8b. The 44.6% offset share and the 10.3 bits/edge EF saving describe a regime that does not exist
at target scale.** 8.28e9 arcs exceeds 2^32 = 4.295e9, so a 32-bit offset array **cannot index the
3e9-node CSR**. Recomputed:

| offset width | offset b/edge | share of naive | EF saves |
|---|---|---|---|
| 32-bit (as measured @22.6k nodes) | 11.59 | 46.0% | 10.34 |
| 34-bit (minimum legal) | 12.32 | 47.5% | 11.06 |
| **64-bit (what ships)** | **23.19** | **63.0%** | **21.93** |

This error is **in CARTOGRAPH's favour** — Elias-Fano is a 2.1x bigger lever than claimed — but a
capacity model built on the small-scale constant is still wrong, and the quoted 46.0% does not equal
the quoted 44.6% either (a 1.4 pp unexplained residual in a headline figure).

**8c. The fan-out rule bounds the wrong quantity.** **PUBLISHED** — Weller, Boratko, Naim & Lee, *On
the Theoretical Limitations of Embedding-Based Retrieval*, arXiv:2508.21038v2. Fetched verbatim:
*"the curve fits a 3rd degree polynomial curve, with formula y = −10.5322 + 4.0309d + 0.0520d² +
0.0037d³ (r²=0.999)."* It is an **empirical fit from free-embedding optimisation, not a theoretical
bound**, and **Table 6 tabulates d = 4 … 45.**

The rule caps **siblings** per level. Capacity at a routing node is about **descendants** — can one
d-dim centroid separate queries whose answer lies in its subtree from those that don't?

| level | siblings | descendants | crit-n @ d=64 | sibling test | descendant test |
|---|---|---|---|---|---|
| 4 (leaf) | 107 | 107 | 1,430 | PASS | PASS |
| 3 | 304 | 32,528 | 1,430 | PASS | **FAIL 23x** |
| 2 | 304 | 9,888,512 | 1,430 | PASS | **FAIL 6,913x** |
| 1 (root) | 304 | 3,000,000,000 | 1,430 | PASS | **FAIL 2,097,359x** |

Under the sibling reading all four levels pass. Under the descendant reading three of four are over
capacity. **The measured 11.3% recall loss is what that violation looks like empirically** — beam ≥3
and boundary replication are *compensating* for it, not eliminating it, which is exactly why the
loss is beam-recoverable rather than dimension-recoverable.

**8d. The d=768 critical-n is a 17x extrapolation, 98% carried by one coefficient.**

| d | critical-n | cubic term's share |
|---|---|---|
| 45 (edge of fitted domain) | 613 | 55.0% |
| 64 | 1,430 | 67.8% |
| 128 | 9,117 | 85.1% |
| **768** | **1,709,800** | **98.0%** |

At d=768 the answer is 98% determined by a coefficient that carried 55% of the signal at the edge of
its fitted range. The authors do perform this extrapolation themselves (they quote 500k at d=512,
250M at d=4096), so citing it is legitimate — **but it must be labelled an extrapolation of an
empirical fit, never a measurement or a bound.** The chapter currently reads as though 1,709,799 is
a theorem. Separately: because the fit uses *free* embeddings (directly optimised, best case), real
trained models are worse — so it is an **upper** bound on capacity, which strengthens the argument
against flat indexes and weakens any hope that the gap is illusory.

**8e. DiskANN is not the precedent it is being used as.** **PUBLISHED** (NeurIPS 2019, verified via
the paper's own reported setup): **1e9 points, D = 128, 64 GB RAM**, <3–5 ms, 95%+ recall@1.

| | DiskANN | CARTOGRAPH |
|---|---|---|
| vectors | 1e9 | 3e9 (3.0x) |
| **dimensions** | **128** | **768 (6.0x)** |
| RAM | 64 GB | 24 GB (**2.67x less**) |
| **RAM per vector** | **64.0 B** | **8.0 B (8.0x tighter)** |

Combined difficulty versus the cited precedent: **≈48x**. DiskANN spends its RAM on PQ codes
(~32 B/vector) plus graph metadata; CARTOGRAPH has 8 B/node for topology + MPH + centroids and *no
per-vector RAM at all*. This is not "DiskANN at 3x scale." It is a different point in the design
space with **no published precedent**, and the chapter should stop borrowing DiskANN's credibility.

**8f. `13.60 bits/edge` cannot be sanity-checked against the graph-compression literature.**
**PUBLISHED** — Boldi & Vigna, *The WebGraph Framework I*, WWW 2004: WebBase, 118M nodes / 1e9 links
(d̄ = 8.47), **3.08 bits/link** (2.89 transposed). We are **4.4x worse**. That is *expected and
correct* — web graphs are lexicographically ordered so copy-lists and interval coding fire, and we
measured that interval/run coding makes a KG *worse*. The consequence that matters: **no
WebGraph-derived bits/edge, and no capacity estimate built on one, transfers to this system.** Low
average degree is the worst case for CSR compression twice over — fewer neighbours to exploit, and a
proportionally larger offset array (63% of the naive structure at 64-bit offsets).

---

## 9. The corpus cannot be built

**DERIVED**, from this project's **own measured** encoder throughput (§0az: EmbeddingGemma
50 texts/s on 6 CPU threads at batch 16; 82/s on MPS):

| rate | time to embed 3e9 nodes once |
|---|---|
| **50/s (measured, CPU)** | **694.4 days** |
| 82/s (measured, MPS) | 423.4 days |
| 1,248/s (the rate the "668 machine-hours" figure silently assumes) | 27.8 days |
| 5,000/s (1× A100 fp16, generous) | 6.9 days |
| 40,000/s (8× A100 fp16, generous) | 0.9 days |

The "668 machine-hours" figure assumes **25x the measured CPU rate**. And recursive bisection needs
the graph *uncompressed* to partition it:

- 8.28e9 arcs × 8 B = **66.2 GB**
- per-node partition/degree state, 12 B = **36.0 GB**
- **build-time RAM = 102.2 GB** — does not fit 24, 32 or 64 GB.

**The build box is a different machine, by a wide margin, and it is priced nowhere.** State it, size
it, and put it in the COGS model — at 2026 DRAM prices a 128 GB build host is a material line item.

**9b. Ingest can never converge.** At 50 embeddings/s the box absorbs 4.32M nodes/day = **0.144% of
a 3e9 corpus per day**; a full refresh takes **1.9 years**. Any real churn above 0.144%/day makes
the delta grow without bound, and the SPFresh/LIRE discussion in the synthesis is optimising the
merge rule for a pipeline whose *encoder* is the constraint. For calibration: §0az's corpus was
12,966 rows. 3e9 is **231,000x** that.

---

## 10. What actually closes

Not everything fails, and a review that finds nothing sound is not credible.

- **The pyramid's sibling fan-out is fine.** At 28.1M leaf centroids and 4 levels, fan-out is ~304,
  comfortably under crit-n(64) = 1,430. The 1.80 GB centroid figure is also correct: 28.1e6 × 64 B =
  1.80e9. Both reproduce exactly.
- **Elias-Fano at `2 + log2(2.76)` = 3.465 bits/offset = 1.256 bits/edge** reproduces the quoted
  1.256 to three decimals, and `11.59 − 1.256 = 10.33` reproduces the quoted "10.3". The EF
  arithmetic is sound; only the regime it was measured in is wrong (§8b).
- **Extended RaBitQ B=7 is better supported than claimed** — the paper explicitly says the rerank
  tier can go (§6).
- **The retrieval stack itself passes at 29 ms** with 71 ms of headroom, *provided* grounding leaves
  the clock and the encoder is measured and controlled.
- **BBHash at 3.7 bits/key = 1.39 GB** is correct for the hash itself.

**Final feasibility matrix, 3.0e9 nodes** (bytes/node now including the 8-bit MPH fingerprint and a
1 B node header that no table carried):

| configuration | B/node | RAM @3e9 | 6.1 GB (real box) | 24 GB | 32 GB | 64 GB |
|---|---|---|---|---|---|---|
| d̄=2.76 fwd (assumed, a=1.0) | 7.23 | 21.7 GB | FAIL | **PASS** | PASS | PASS |
| d̄=4.91 fwd (**measured**) | 11.00 | 33.0 GB | FAIL | FAIL | FAIL | PASS |
| d̄=4.91 bidirectional (L2 needs it) | 19.52 | 58.6 GB | FAIL | FAIL | FAIL | PASS |
| d̄=8.86 fwd (densification a=1.05) | 17.81 | 53.4 GB | FAIL | FAIL | FAIL | PASS |

**One of sixteen cells passes at the stated 24 GB floor, and it requires three unverified
assumptions to hold simultaneously: d̄ = 2.76 *and* forward-only *and* zero densification.** None has
been measured at scale, and the first is contradicted by the very graph the retrieval quality
numbers came from.

**The only robust rung is 64 GB.** The honest target statement is:

> 3e9 nodes, **64 GB**, NVMe, 8 cores, **sub-100 ms evidence assembly with grounding
> asynchronous**, **no regression against the measured 22,607-node baseline** — validated at 1e7,
> argued to 3e9 by mechanism.

---

## 11. Kill criteria

Each of these can be run in days and each is capable of ending the programme rather than tuning it.

1. **Fit `a` on the existing corpus checkpoints.** If a ≥ 1.10, the fixed-degree memory model is
   dead and no amount of compression saves it. *One query.*
2. **Measure the query encoder on a quiet, dedicated 8-core box at batch 1.** If it is ≥ 50 ms,
   traversal optimisation is optimising a minority of the budget and the latency target must move.
   *Half a day.*
3. **Decide the grounding question explicitly.** If MiniCheck must be in-band, the target is 40–500x
   out and CPU-only is refused. *One meeting, informed by §4a.*
4. **Measure the connection-query touch count.** If bidirectional traversal touches enough of the
   reverse CSR to require residency, the 24 and 32 GB rungs are both dead at measured degree.
5. **Re-run the selectivity probe at a second corpus scale.** If relevance scales linearly, recall@k
   is a dead metric at 3e9 and the evaluation design must change before any more of it is built.
6. **Inject false merges and measure bits/edge, conductance and nDCG together.** Hubs-first ordering
   *exploits* degree skew, so a supernode-corrupted graph will plausibly compress **better** — the
   compression metric may reward the corruption that destroys retrieval. If confirmed, 13.60
   bits/edge is not a safe health monitor and must be removed from the dashboard.
