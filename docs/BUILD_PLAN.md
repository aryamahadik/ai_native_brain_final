# CARTOGRAPH — Build Plan

**2 Aug 2026.** The execution plan. Research lives in
[`CARTOGRAPH_RESEARCH.md`](CARTOGRAPH_RESEARCH.md) (architecture + 8 original experiments),
[`ENGINE_RESEARCH_PROGRAM.md`](ENGINE_RESEARCH_PROGRAM.md) (gap analysis) and
[`engine-research/`](engine-research/) (67 chapters + MASTER_PLAN.md).

---

## THE TARGET

> **BASE — 2 billion nodes · 7.5 GB RAM · 2–4 ms retrieval · nDCG@10 0.80–0.85 · 16 GB Mac**
> **STRETCH (efficiency programme, §Stage 3b) — 3 billion nodes · 8.9 GB · same latency**

Plus the thing nothing else on the market ships: **every answer states what it missed.**

---

## HARDWARE + DATA

| | |
|---|---|
| machine | 16 GB Mac, ~10 GB free RAM |
| disk needed | **~12 GB** total (data + artifacts) |
| Twitter-2010 (41.7 M nodes / 1.5 B arcs) | 2.5 GB — the gating test, social-shaped like our KG, published target **11.62 bits/arc** |
| ClueWeb09 (2 B nodes / 8 B arcs) | 2.8 GB — proves the 2-billion claim |
| MS MARCO (8.8 M passages + qrels) | 3.0 GB text + 0.8 GB binary embeddings |
| HotpotQA / MuSiQue / 2Wiki / LongMemEval / BEAM | < 2 GB |
| **not on this machine** | Hyperlink2012 (78.6 GB), MAG240M (202 GB), any fp32 embedding set |

No GPU rental, no cloud, no training. Everything is deterministic algorithms plus encoders we
already have.

---

## STAGE 0 — QUICK WINS (do first, pays at any scale)

| # | change | win |
|---|---|---|
| 1 | cap `TOPIC_AFFINITY` fan-out on the **destination** side | **43.8% of `kg_edges` is redundant** — 44,006 rows over 4,200 distinct pairs (10.48× duplication; every other edge type is 1.00–1.04×) |
| 2 | flip `BRAIN_VECTOR_FORMAT` → base64 | flag exists; production is 100% on the lossy JSON path. 7,964 → 4,100 B/vector |
| 3 | Elias-Fano CSR offsets | **44.6% of topology cost** at our degree 2.76 |
| 4 | ArcadeDB page size 64 KB → 8 KB | today we transfer 64 KB to use ~200 B |
| 5 | dedupe vectors | 24% are exact duplicates |
| 6 | DeBERTa-MNLI → MiniCheck | **+8–12 pts** balanced accuracy, same size and cost |
| 7 | repack provenance | 440 B/edge → ~12 B, lossless |
| 8 | point the fast lane at `kgstore`; collapse 3 fusion implementations into 1 | kills a full-corpus matmul per query |
| 9 | retrieval depth 30 → 60 | **+5 pts** measured on LoCoMo |

**1–2 sessions. Minutes of compute.**

---

## STAGE 1 — THE TEST DAY (under 12 hours, one sitting)

MPS and CPU run concurrently — embedding uses the GPU, graph building doesn't.

| hour | task |
|---|---|
| **0.0** | **measure the query encoder** — 10 min, decides whether end-to-end is 16 ms or 101 ms |
| 0.0–0.5 | download Twitter-2010 (2.5 GB) |
| **0.5 →** | **start embedding 1M MS MARCO subset on MPS (3.4 h, runs in background)** |
| 0.5–3.5 | build CSR under 5 orderings (CPU) — recursive bisection dominates |
| 3.5–4.0 | **measure bits/arc** + Elias-Fano decode benchmark |
| 4.0–4.5 | push flatness at 1M / 5M / 20M / 41.7M |
| 4.5–5.0 | conductance profile — is there community structure |
| 5.0–5.5 | MS MARCO download + BM25 index (17 min, measured 8,695/s) |
| 5.5–6.5 | accuracy eval on the 1M subset |
| 6.5–10.5 | ClueWeb09 → the 2 B topology run *(optional; proves the headline)* |
| 10.5–12 | slack |

**~6.5 h for everything that gates the architecture. ~10.5 h including the 2 B proof.**
Faster variant: skip embeddings on pass one (BM25-only eval is 17 min) → **~4 hours**.

---

## STAGES 2–8 — THE BUILD

| # | stage | what it is | my sessions | compute |
|---|---|---|---|---|
| 2 | **Fix the instruments** | remove the `probe.py:245` floor · independent third net · Horvitz-Thompson coverage · fix recall-within-pool | 1–2 | minutes |
| 3 | **L0 — storage engine** | KG → immutable CSR artifact (u64 ids, minimal perfect hash, Elias-Fano offsets, bisection order) + io_uring reader | **4–6** | hours/build |
| **3b** | **Efficiency programme** — see below | the four levers that take us from *par* to *ahead* | **3–4** | hours/build |
| 4 | **L1 — routing pyramid** | 4-level community hierarchy · MRL-64 int8 centroids · beam 3 + boundary replication · quantised leaf postings | 3–4 | hours |
| 5 | **L2 — traversal** | ACL push on the resident artifact · batch at QD ≥ 128 · fan-discounted weights · hub caps both sides | 2–3 | minutes |
| 6 | **L3 — answer pack** | saturating sweep · position-aware packing · distractor pruning · coverage line | 1–2 | minutes |
| 7 | **Validation** | ClueWeb09 2 B topology · MS MARCO accuracy at 8.8 M | 1 | ~4 h |
| 8 | **LIKELY upgrades** | demotion fix · independent BM25 leg + weight re-sweep · supersession index · certificate | 3–4 | ~3 h |

**With testing: ~17–25 sessions ≈ 3–5 weeks.**
**Build only: ~13–19 sessions ≈ 2–4 weeks.**

Skipping tests saves about **one week**, and costs the ability to claim any number. A compressed
CSR reader fails *silently* — an off-by-one in bit unpacking returns a plausible wrong neighbour
list with no error anywhere. **The cheapest guard: decode the artifact and assert set-equality with
the source edge list, every node.** Minutes to write, seconds to run, kills the whole bug class.

---

## STAGE 3b — THE EFFICIENCY PROGRAMME

Without this we land at **par**: 13.6 bits/arc against a published best of 11.62 on a social graph
(Twitter, recursive bisection + BV, KDD 2016). Efficient, unremarkable. Four levers change that,
and they compound.

| # | lever | effect | status |
|---|---|---|---|
| **1** | **Demote `TOPIC_AFFINITY` / `HAS_TOPIC` / `ENTITY_TOPIC` to L1 posting lists** | **−36.1% of arcs** | **ours** — these are all *"which cluster is this node in, with what score"*, which is what an L1 posting list **is**. It is the pyramid stored twice. Not compression — **deleting a duplicate.** |
| **2** | **Reference / copy encoding** | est. −15% | **UNTESTED, and my fault.** We measured *interval* coding hurting a KG and rejected the whole WebGraph family. Too broad: BV gets most of its win from **reference** encoding — copy a similar node's adjacency, store a difference mask. A KG has high adjacency overlap inside a community (signals in one topic mention overlapping entities). **Most likely large untested win.** |
| **3** | **ANS / arithmetic coding instead of varint** | est. −15% | varint pads to byte boundaries, wasting up to 7 bits per value. ANS lands within ~0.5 bits of entropy. |
| **4** | **Partitioned Elias-Fano offsets** | −22% on the offset term | published: Gov2 3.12 → 2.44 bits/posting vs plain EF |
| **5** | **Co-access ordering from the query log** | unmeasured | **ours** — recursive bisection over the *query × node* co-retrieval graph instead of the structural graph. Every published ordering optimises a structural proxy; we own the workload and can optimise the true access distribution. No graph engine can do this because none of them sees the questions. |

**Compounded arithmetic:**

```
13.60 bits/arc  (measured, cheap ordering)
 × 0.85  recursive graph bisection        -> 11.56
 × 0.85  reference/copy encoding          ->  9.83
 × 0.85  ANS instead of varint            ->  8.35

arcs/node 2.76 -> 1.76 after demotion  ->  gap stream 1.84 B/node
offsets: plain EF 0.44 -> partitioned EF 0.34 B/node
+ MPH 0.38  + centroid share 0.64
                                          --------
TOTAL 3.20 bytes/node   (vs 4.02 today, −20%)
```

| | today | after 3b |
|---|---|---|
| 2 B nodes | 7.49 GB | **5.96 GB** |
| **3 B nodes** | 11.23 GB | **8.93 GB — fits a 16 GB Mac** |

⚠️ **Each ×0.85 is an estimate, not a measurement.** They are grounded (published bisection
result, varint's known padding waste, BV's reference mechanism) but they are the least-verified
numbers in this document. Levers 1 and 4 are near-certain; 2 and 3 are the ones to measure first
because they carry the most uncertainty *and* the most upside.

**What this buys, plainly:** it is the difference between "par with the published state of the
art" and **"3 billion nodes on a laptop"** — which no one has demonstrated.

---

## WHAT WE EXPECT

`[M]` measured · `[D]` derived · `[E]` extrapolated

| | **DEFINITELY** | **LIKELY (target)** | **STRETCH** | **IMPOSSIBLE** |
|---|---|---|---|---|
| nodes | 2.0 B **[D]** | 2.0 B | 3.0 B paged | 3 B resident in 16 GB |
| RAM | 8–9 GB (holds at 17 bits/arc) | **7.5 GB** after demotion | 6 GB | < 5 GB |
| NVMe payload | 3.09 TB | 2.2 TB | 1.5 TB | < 1 TB fp32 |
| L1 routing | 10–20 µs **[D]** | 10 µs | < 10 µs | — |
| L2 push | 1.4–2.2 ms **[D]** (29,411 pushes **[M]**, flat) | 1.2 ms | < 1 ms | — |
| L3 pack | 0.5–1.0 ms | 0.5 ms | 0.3 ms | — |
| **retrieval total** | **2.0–4.0 ms** | **< 3 ms** | **< 2 ms** | sub-ms |
| query encoder | 13.7–97 ms ⚠️ unmeasured | ~14 ms | < 10 ms | 0 |
| **end-to-end** | **15.7–101 ms** | **< 50 ms** | < 25 ms | < 10 ms at 768-d |
| **nDCG@10** | **0.71–0.80 [E]** | **0.80–0.85** | 0.85 | > 0.85 — unmeasurable by anyone |
| routing recall@10 | **0.887 [M]** | 0.91 | 0.94 | 1.00 |
| loss vs exact | **−16.2% floor [D]** | −10% | −5% | zero — fusion doesn't repair it **[M]** |
| coverage | reported estimate | **honest certificate** | per-query | per-query *certified* — open research |
| topology validated | 41.7 M | **2.0 B** | 3.5 B | — |
| accuracy validated | 22.6 k | **8.8 M** | + BEIR | 2 B — benchmark doesn't exist |
| index build | 8.5 days / 10 GPUs | 4 days | 2 days | LLM-per-node: 320 pipeline-years |
| index cost | $2.6 k–14.4 k **[D]** | $2.6 k | $1.5 k | — |

**Accuracy derivation, checkable:**
```
0.846 [M, pooled qrels] × 0.887 [M, routing recall] × 0.945 [M, fused/dense R@20] = 0.709
```
The 0.71 floor charges **zero** for quantisation, hub caps, ε-truncation, ER error, staleness or
drift. LIKELY reaches 0.80–0.85 because a genuinely independent BM25 leg breaks the 0.945 term —
that term exists *because* our current lexical leg is not independent.

---

## BENCHMARK PROJECTIONS

At these sizes the engine runs in **exact mode** (scan, don't route), so the −16.2% approximation
loss does **not** apply.

| | now **[M]** | after LIKELY **[D]** | confidence |
|---|---|---|---|
| LongMemEval-S R@15 | **98.8%** | 99.0–99.5% | high — but at ceiling, no room |
| LongBench v2 | **61.7%** | 62–66% | **low** — n=60, ±12 pt CI |
| BEAM-1M recall | **66.5%** | ~70% | medium |
| **BEAM-1M judged** | **52.4%** | **58–64%** | medium |
| LoCoMo @ depth 60 | **85%** | 85–88% | low — 6.4% corrupted labels |

BEAM moves because the supersession index attacks the two abilities that own the 14-point
recall→judged gap: knowledge_update (81.8% recall → 41.7% judged) and contradiction_resolution
(58.9% → 16.7%). Both are **answering** failures, not retrieval failures.

⚠️ Judged scores carry **±6 pp run-to-run variance** (measured). Any claim here needs a paired test
on identical items, never a before/after.

---

## KILL CRITERIA — pre-registered

| if | then |
|---|---|
| **encoder ≥ 50 ms on a quiet box** | stop all traversal micro-optimisation; retrieval is ≤8% of the budget. Reallocate to encoder distillation |
| **bits/arc > 17 after reordering** | 2 B does not fit 10 GB. Re-target to 1.3 B or raise the RAM floor |
| **removing the `_chapman` floor makes coverage exceed 1.0** | capture-recapture is structurally wrong for our dependence. Go straight to TAR's sampled estimator |
| **conductance profile is flat** | no exploitable community structure; skip recursive bisection and bank the time |
| **page-hit rate implies > 8,000 page reads/query** | paging is not viable; topology must be fully resident |
| **artifact decode ≠ source adjacency, any node** | stop everything. Silent corruption |

---

## THE HONEST CLAIM

> **First implementation of a topology-resident, hierarchically-routed, bounded-push graph
> retriever with a calibrated coverage certificate, validated at 2×10⁹ nodes on commodity
> hardware.**

Every clause is measured or one arithmetic step from measured. **Every individual technique in it
is someone else's** — SPANN (routing), DiskANN (disk layout), ACL (push), WebGraph (compression),
TAR (certification). The system is the contribution, not the parts. Pitched as "novel
architecture" a reviewer finds SPANN in ten minutes; pitched as the first working assembly at this
scale with published numbers, it holds.

Validation ceiling to state in any writeup: **topology validated at 2×10⁹, retrieval quality
validated at 10⁷, the combination argued by mechanism.** No 2-billion-node corpus with human
relevance judgments exists anywhere — that constrains every competitor identically.

---

## STILL UNMEASURED

1. **query encoder latency** — half a day, moves end-to-end from 16 ms to 101 ms
2. **bits/arc on a real graph** — one day, moves capacity from 1.3 B to 2.0 B
3. **page-hit rate under community ordering** — 104 pages/query if clustered, 81,174 if not (780× spread)
4. **MRL-64 truncation delta on our corpus** — advertised −1.9% hides −7.7% retrieval-specific
5. **leg dependence (p₂₁ vs p₂₂)** — the load-bearing premise of the coverage redesign

Items 1 and 2 are Stage 1. Nothing in the build depends on knowing them first, **provided
bits/arc is a runtime parameter and not a hard-coded assumption.**

---

## START HERE

**Stage 0, then hour zero of Stage 1.** One session removes 43.8% of the edge table; ten minutes
of measurement tells you whether the next month belongs in traversal or in the encoder.
