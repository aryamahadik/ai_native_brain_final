# What the Research Still Does Not Answer

*Synthesis chapter. Sources: 30 reader chapters in this directory. Every number is marked
PUBLISHED (cite it), DERIVED (my arithmetic, shown), PROPOSED (my idea), or UNVERIFIED.*

---

## 1. The shape of the ignorance

Thirty readers each went to the frontier of a different sub-field and each came back with the
same structural report, phrased differently: *the evidence stops short of 3×10⁹, and it stops
short by a different amount in every direction.* Collected in one place, that fact stops being a
caveat and becomes the chapter's spine.

| sub-field | best measured scale | ×short of 3e9 | source chapter |
|---|---:|---:|---|
| ANN serving (peer-reviewed) | 1e9 vectors, d=100–128 | 3× — and d is 6–12× lower | `ch-hnsw-alternatives`, `10-disk-ann` |
| ANN serving (hard cap) | **<2e9 vectors/shard** (PipeANN, GustANN, OdinANN) | a wall, not a gap | `ch-frontier-2` |
| graph-ANN construction | 1e9 (DiskANN, ~14 h; 32 vCPU) | 3× on 4× the cores | `ch-hnsw-alternatives` |
| quantization (RaBitQ/SAQ/LVQ) | ~1e9 | 3× | `ch-quantization-frontier` |
| co-access layout (BP, FB-1B) | 1e9 nodes — **but avg degree ~300** | 1× nodes, 1/109× density | `ch-prefetch-locality` |
| temporal interval index (AITTI) | 1.69e8 records | 17.7× | `22-temporal-kg` |
| logical query embedding (SMORE) | 8.6e7 entities | 35× | `ch-hybrid-symbolic` |
| learned early-termination (DARTH) | 1e8 vectors | 30× | `ch-adaptive-traversal` |
| entity resolution (LargeEA/DBP1M) | **1.88e6 entities** | **1,596×** | `ch-dedup-scale` |
| **our own measured graph** | **22,607 nodes** | **132,703×** | this session |

Two consequences that no individual reader could see.

**First, the extrapolations are not uniformly risky.** A 3× extrapolation on DiskANN is an
engineering estimate. A 1,596× extrapolation on entity resolution is not an estimate at all —
it is a hope. The design has been treating both as "unverified at scale," which flattens a
three-order-of-magnitude difference in epistemic standing.

**Second, there are exactly two *global* blockers, and everything else queues behind them.**
Roughly half the twenty experiments below require a corpus at 10⁷ nodes that does not exist, and
roughly half require a *quiet machine*, which we also do not have. Our own operating record
(CLAUDE.md §0aq/§0as/§0bm) shows the dev box at load average 22–97 on 10 cores, with the same
configuration measuring 15.2 s and then 2.8 s. Every latency number produced on that box is
uninterpretable. These two prerequisites are the cheapest items in the ledger and gate the most
expensive ones.

---

## 2. Four unknowns that poison numbers we already believe

These are the dangerous ones. They are not merely absent from the literature; each one, if it
breaks, silently invalidates a measurement already in the "ALREADY MEASURED" list.

### G1. ER quality at scale invalidates the compression result — possibly by *improving* it

LargeEA (PUBLISHED, VLDB 2022) measures Hits@1 falling 83.9 → 52.8 across one decade of entity
count (1e5 → 1e6). DERIVED: naive log-linear extension of −31.1 points/decade across the further
3.2 decades to 3e9 gives −99.5 points, i.e. below zero. The curve therefore *must* bend, and
nothing published says where. That alone is ordinary uncertainty. What makes it structural is the
mechanism `ch-dedup-scale` identifies and Bansal–Blum–Chawla (FOCS 2002) prove: naive transitive
closure over pairwise match decisions is optimal *only* at zero matcher error, and their
noise-tolerance bound gets **weaker as clusters get larger** — precisely backwards for a graph
whose Entity nodes are deliberately the highest-degree cross-integration glue.

A false merge unions two adjacency lists onto one ordinal. Now trace what that does to four
numbers we trust:

- **13.60 gap-bits/edge** was measured on the *current* degree distribution. Supernodes fatten
  the tail. PROPOSED, and this is the nasty part: hubs-first ordering *exploits* skew, so a
  supernode-corrupted graph will plausibly compress **better**, not worse. The compression metric
  is not merely insensitive to ER corruption — it may reward it.
- **ACL flat at 29,411 pushes** already needs hub caps on both sides. Those caps are symptom
  mitigation for an ER-correctness defect, and they mask the signal that would reveal it.
- **The conductance profile** (`ch-graph-theory`'s proposed go/no-go probe) is exactly the
  quantity a core-periphery supernode destroys.
- **nDCG@10 = 0.846** is measured on a graph small enough that ER errors are rare.

*Experiment:* longitudinal false-merge audit — sample 500 merges stratified by resulting degree,
LLM-audit them, and plot false-merge rate against merged-node degree. Then re-run the compression
measurement on a synthetically supernode-injected copy to test the "corruption improves
bits/edge" hypothesis directly. **Cost: 4 days.** No corpus prerequisite. This is the highest
value-per-day item in the chapter and no reader ranked it first, because each saw only one of the
four downstream numbers.

### G2. We have no accuracy metric that is even *defined* at 3e9

`ch-eval-design-2` derives, from our own §0bg coverage probe (219–1,056 relevant records per
query at 22,607 nodes, i.e. 0.97 %–4.67 % selectivity), that constant selectivity at 3e9 implies
**29.1M–140.1M relevant records per query**. DERIVED consequence: recall@200 then caps at
200/29.1e6 = 0.069 % down to 0.014 % *by construction, independent of retriever quality*.

The opposite null model — relevant-set size constant in absolute terms, because a bigger corpus
adds new topics rather than more of each topic — gives recall@200 of 19 %–91 %. **The two null
models differ by five orders of magnitude and nobody, including us, knows which regime we are
in.** Every headline number in the brief (nDCG@10 0.846, LongMemEval Recall@15 98.8 %, BEAM-1M
66.5 %) was measured in a regime whose relationship to the target regime is unmeasured.

*Experiment:* the growth-law measurement. Hold one query set fixed; measure relevant-set size at
22.6k → 1e5 → 1e6 → 1e7 nodes and fit the exponent. This is a genuine contribution — no benchmark
paper reports it, because none spans enough scale. **Cost: 5 days, gated on the 10⁷ corpus.**

### G3. The encoder may consume the whole latency budget before retrieval starts

`ch-quantization-frontier` flags this and correctly refuses to price it. DERIVED from our own
records: EmbeddingGemma runs 82 texts/s on MPS and 50/s on CPU at 6 threads, batch 16 (§0az) —
i.e. ~20 ms/text *amortized in a batch*; §0ax measured a 97 ms median single forward pass on a
loaded machine (78 ms min, 1082 ms max). `ch-gpu-feasibility` concludes the target box has no
GPU. So a single interactive query pays a CPU, batch-1 encode.

If that is 30–60 ms, and shipped retrieval is 31 ms, and NVMe payload rerank is 4.5–9 ms
(`ch-cost-2026`), the 100 ms budget is met with **0–34 ms of margin** — and the dominant term has
never been measured on target-class hardware. This is the cheapest experiment in the entire
programme and the one most able to invalidate the premise of the other nineteen.

*Experiment:* encoder forward-pass latency, batch 1 and batch 8, on a quiet 8-core box.
**Cost: 0.5 days** (after the bench box exists).

### G4. Elias-Fano's space was measured; its *time* never was

We measured EF removing 10.3 bits/edge — the single biggest lever, larger than any vertex
ordering (4.4). `ch-learned-index` independently confirms EF beats a PGM/LeCo learned offset
compressor by >2× and correctly closes that door. But both results are about **space**.
`ch-cpu-microarch` raises the time question as a PROPOSED asymptotic worry. I can upgrade it to
DERIVED arithmetic:

EF over n = 3e9 monotone offsets with universe u = 8.28e9 gives low-bit width
ℓ = ⌊log₂(u/n)⌋ = ⌊log₂ 2.76⌋ = 1, so the low array is 375 MB and the high bitvector is
n + u/2^ℓ = 7.14e9 bits = **893 MB**, plus a select-1 index at ~0.2–0.4 bits/element =
**75–150 MB**. (Total ≈ 3.39 bits/offset ≈ 1.23 bits/edge, which reconciles with
`ch-perf-model`'s independently derived 3.465 bits/offset — the two derivations agree.)

A commodity 8-core LLC is 16–32 MB. So EF's auxiliary structures are **~30× oversubscribed
against LLC** and every offset decode is a genuine DRAM-latency event, not free arithmetic.

DERIVED budget: 81,000 nodes touched per query implies 223,560 edges relaxed (×2.76 — several
readers used the node count where the edge count applies). At Beamer's measured 86 ns local DRAM
latency, node offset lookups alone cost 7.0 ms serialized; if EF adds two dependent touches per
lookup that is **+14.0 ms at MLP=1**, which is 14 % of the entire budget. At Beamer's measured
MLP≥10 saturation point it falls to 1.4 ms.

**This is the synthesis: EF is affordable only because the push is wave-batched.** A depth-first
or low-MLP push pays EF's decode serially and the compression win becomes a latency loss. That
coupling between an L0 encoding decision and an L2 scheduling decision appears in no reader's
chapter because they are two different chapters.

*Experiment:* build a synthetic 3e9-offset EF structure (~1.3 GB, trivially constructible) and
microbenchmark select at MLP=1 and MLP=16 with a cold LLC, against a plain u64 array baseline.
**Cost: 2 days.** Also settles `ch-cpu-microarch`'s flagged candidate contribution — whether a
smaller, L2-resident auxiliary index that trades compression ratio for decode locality is a net
win once decode is charged honestly. Nobody has built a decompression-aware graph prefetcher.

---

## 3. Where readers disagree, and how the evidence adjudicates

### 3.1 Is the L1 pyramid load-bearing or dead weight?

`ch-hnsw-alternatives` reads FlatNav (arXiv:2412.01940) as an indictment: hierarchy adds nothing
past d≈96, and our own measured −8 recall points per level at beam M=1 is exactly the cost
profile FlatNav predicts. `ch-embedding-capacity` reads the same design as validated: per-level
LIMIT-Theorem-1 capacity at fan-out ~100 needs only d ≥ 5.00–7.56, so MRL-64 carries 8–13×
headroom, and the beam≥3 recovery is an information-theoretic wall rather than a tuning artifact.

**Adjudication: they are answering different questions and neither answers ours.** FlatNav
measures whether hierarchy helps *navigation* in a flat proximity graph where hub structure
already supplies shortcuts. CARTOGRAPH's L1 is a *coarsening* hierarchy whose job is to bound the
candidate set, not to shortcut a walk. LIMIT capacity says each level has room to represent its
routing decision; it says nothing about whether four levels beat two at equal scan cost.

But the two chapters converge on one unstated prerequisite, and this is the useful part.
`ch-adaptive-traversal` wants to replace the fixed beam schedule with Adaptive Beam Search
(arXiv:2505.15636), whose worst-case 2/γ guarantee holds **only under graph navigability** —
proven for greedily-constructed proximity graphs, unproven for a community-coarsened pyramid.
FlatNav's argument likewise assumes the hub-shortcut structure of a proximity graph. So a single
unanswered structural question — *is a coarsening pyramid navigable in the technical sense?* —
simultaneously blocks the FlatNav critique and the ABS adoption.

*Experiment:* (a) 2-level-wide-beam vs 4-level ablation at matched scan cost; (b) empirical
navigability check on the pyramid (the ABS authors themselves settled for an empirical
approximation on non-navigable HNSW/Vamana). **Cost: 3 days.**

### 3.2 The build-cost arithmetic is wrong in every published extrapolation

`ch-graph-theory` estimates full recursive bisection at 3e9 as "~92 machine-hour class."
`ch-prefetch-locality` derives 78–600 machine-hours from FB-1B's PUBLISHED 2,800 machine-hours,
flagging honestly that FB-1B is ~109× denser per node. Neither did the term analysis. I did:

BP is O(m log n + n log²n) (Dhulipala et al., KDD 2016, Theorem 2).

- FB-1B: n=1e9, m=300e9, log₂n≈30 → m log n = 9.0e12; n log²n = 9.0e11. **m log n dominates 10×.**
- Ours: n=3e9, m=8.28e9, log₂n=31.48 → m log n = 2.61e11; n log²n = 2.97e12.
  **n log²n dominates 11.4×.**

DERIVED: the two regimes are dominated by *opposite terms*, so linear extrapolation on
machine-hours from FB-1B is invalid in either direction. Calibrating on FB-1B's implied
3.54e9 work-units/machine-hour: our total 3.23e12 → **913 machine-hours**; with the paper's own
truncation trick (stop at log₂n − 5 ≈ 26.5 levels) → 2.36e12 → **668 machine-hours**, i.e.
**~3.5 days of the 8-core box at perfect scaling** — above both readers' estimates, not below.

Two design consequences. First, `ch-graph-theory`'s cheap conductance go/no-go probe is *more*
valuable than it looked, because the compute at risk is days of the serving box. Second, and
unpriced anywhere: `ch-cost-2026` models serving infrastructure only. The periodic rebuild needs
a machine that is not in the cost model. Renting a 64-core box for ~10.4 wall-hours is ~$31 —
negligible against $3,378/mo, but currently absent from the COGS model entirely, and it is what
makes `ch-hnsw-alternatives`'s 30–42 h monolithic-rebuild floor survivable.

### 3.3 The coverage estimator has two failure modes and we don't know which one we're in

`ch-coverage-theory` argues convincingly from Sekar–Deming (1949) that positively dependent
retrievers cause *underestimation of the population*, i.e. false confidence about coverage —
the dangerous direction — and that our measured fusion weights (graph leg optimal at 0.3, not
1.0) are the empirical fingerprint of exactly that dependence. It recommends Chao's
f₁²/(2f₂) lower bound, which needs no independence assumption.

Correct — but Chao has its own degeneracy at our sample sizes, and the chapter flags it without
pricing it. DERIVED, using Chao's own variance estimator: with f₁=150 and f₂=5,
σ̂² = 5·[0.25·30⁴ + 30³ + 0.5·30²] = 1.15e6, so σ̂ ≈ 1,072 against a correction term of
f₁²/(2f₂) = 2,250. **A ±1,072 standard error on a 2,250 correction is noise.** Chao is safe from
the dependence bias and unsafe from small-f₂ variance; Chapman is the reverse. Which regime our
three legs occupy is a *one-query census* — count items retrieved by exactly 1, 2, and 3 legs —
that has never been run. **Cost: 1 day, no prerequisites.** Cheapest decisive item in the ledger.

### 3.4 Two chapters recommend opposite things about the evidence pack

`ch-frontier-2` recommends adopting split-conformal context filtering (arXiv:2511.17908) for its
per-query coverage guarantee and 2–3× context reduction. `ch-context-compression` shows that the
one controlled citation-grounding study measures citation recall collapsing −39.15 and precision
−51.58 under compression, while answer quality barely moves — and that the only fix restoring
grounding buys ~2.6 % token reduction.

**Adjudication: they are compatible in mechanism and incompatible in target.** Conformal
filtering *drops whole units*, which is precisely the granularity `ch-context-compression`
declares safe (never sub-unit rewriting, never soft-token replacement). But the conformal
guarantee is over *relevant snippets retained*; the thing that collapses is *citation
resolvability*. Those are different quantities, and no published work measures the second while
controlling the first. Nobody has run the joint experiment, on any corpus, let alone a
graph-fused one.

*Experiment:* conformal-filter the pack at 2× and 4×, measure citation recall/precision against
the uncompressed pack on the canary panel. **Cost: 3 days**, gated on the canary panel.

### 3.5 Two independent readers each blew the entire RAM budget, separately

`22-temporal-kg` derives a globally materialized bi-temporal layer at **73.5 GB**;
`ch-security-isolation` derives uniform per-node AEAD at **84 GB**. Both exceed the 26 GB
topology budget alone; DERIVED, together they are 157.5 GB = **6.06× the budget**. Neither reader
knew about the other. Both resolve identically — selective application, enumerated via L2's own
local-push closure — and both depend on an unmeasured corpus fraction (what share of edges is
ever superseded; what share of nodes is person/customer-typed). **Two queries against our own
`kg_edges`/`kg_nodes`. Cost: 0.5 days.** Same measurement, two payoffs.

---

## 4. Unknowns that no affordable experiment settles

Honesty requires separating "unmeasured" from "unmeasurable within this programme."

- **A true end-to-end 3e9 run.** Nobody in the world has one for this workload. Building the
  corpus by LLM extraction is priced at ~30 GPU-years by `ch-kg-construction`'s DERIVED
  extrapolation from AutoSchemaKG's 78,400 GPU-hours for 900M nodes. Even synthetic generation
  plus a single build pass is weeks. Everything in this dissertation is validated at 10⁷ and
  argued to 3e9 by mechanism. That is the honest ceiling and it should be stated in the abstract.
- **Target-hardware microarchitecture.** `ch-cpu-microarch` could confirm 1 GB-page TLB entry
  counts only for 2012–13 silicon (4 entries), and found no verified modern gather/scatter or
  cross-CCD latency table. The 26 GB resident topology needs ~26 1 GB pages; whether the actual
  deployment chip has the DTLB reach is unknowable without the chip.
- **Whether SOC 2 auditors accept a checked base+extent register as tenant isolation** where they
  expect an OS-level database boundary. A process question, not a technical one.
- **Judge-correlated error under prediction-powered inference.** PPI widens intervals under noisy
  predictors but gives no protection when predictor error *correlates* with the measured
  quantity. `ch-eval-design-2` names this and offers no detector; I have none either. It is the
  single mechanism by which the entire evaluation apparatus could be confidently wrong.
- **TRIM (SIGMOD'26)** is paywalled and unread. It is the one result in either frontier scan that
  could *contradict* our measured finding that triangle-inequality pruning prunes nothing
  (73–75 % of corpus scanned at every dimension). Resolving the paywall costs $0 and an email.

---

## 5. The experiment ledger

| # | experiment | days | gates |
|---|---|---:|---|
| 0 | quiet dedicated bench box | 2 | **blocks all timing work** |
| 1 | encoder forward pass, batch 1/8, target-class CPU (G3) | 0.5 | 0 |
| 2 | supersession fraction + person-typed node fraction (§3.5) | 0.5 | — |
| 3 | f₁/f₂ overlap census across the three legs (§3.3) | 1 | — |
| 4 | EF select microbenchmark @3e9, MLP 1 vs 16, cold LLC (G4) | 2 | 0 |
| 5 | conductance profile of the existing L1 pyramid | 2 | — |
| 6 | ER false-merge audit + supernode-injection recompression (G1) | 4 | — |
| 7 | 2-level vs 4-level pyramid ablation + navigability check (§3.1) | 3 | 0 |
| 8 | `fact_group_id` co-extraction retrieval unit (`ch-hypergraph`) | 3 | — |
| 9 | **build the 10⁷-node corpus** | 10–15 | **blocks 10–14** |
| 10 | relevant-set growth law across 4 scales (G2) | 5 | 9 |
| 11 | LIRE-shaped vs FreshDiskANN-shaped delta at 10⁷ | 5 | 9 |
| 12 | merge-under-live-query stress + corruption/drift injection | 5 | 9 |
| 13 | canary panel + PPI calibration | 8 | 9 |
| 14 | conformal filtering vs citation grounding (§3.4) | 3 | 13 |
| 15 | conductance-gated BP go/no-go, then full BP | 1 + 3.5 machine-days | 5 |
| 16 | GBDT page prefetcher on logged ACL-push traces | 4 | 0 |

**≈ 50–60 engineer-days**, of which items 0–8 (≈ 18 days) need no corpus and settle four of the
five adjudications above. Items 1, 2, 3 total **2 days** and can start immediately.

---

## 6. What CARTOGRAPH should do differently

1. **Reorder the programme around the two blockers.** Stand up the bench box and start the 10⁷
   corpus in week one; they gate 60 % of the remaining work and neither is intellectually
   interesting, which is exactly why they will otherwise slip.
2. **Instrument ER quality as a first-class metric, not a write-path detail.** Track false-merge
   rate against merged-node degree, and *never* quote a bits/edge figure without it — the
   compression number may improve as the graph corrupts.
3. **Treat the wave-batched push as an L0 correctness requirement, not an L2 optimisation.**
   Elias-Fano's 10.3 bits/edge is only affordable at MLP≥10; document the coupling so nobody
   "simplifies" the push to a serial walk later.
4. **Switch the coverage primitive to Chao — but run the f₁/f₂ census first**, and report
   "coverage cannot be certified" whenever f₂ is small, rather than a number with a ±48 %
   standard error.
5. **Add a rebuild machine to the COGS model.** ~$31 per full recursive-bisection pass at the
   corrected 668 machine-hours; the current model prices serving only, and the corrected build
   arithmetic (n log²n dominant, not m log n) is 7–8× above the readers' own estimates.
6. **State the validation ceiling in the abstract.** This system is validated at 10⁷ and argued
   to 3×10⁹ by mechanism — ACL's n-independent bound, roofline's bandwidth split, BBHash's
   per-key constant, LIMIT's per-level capacity. That is a defensible claim. "Validated at 3e9"
   is not, and no amount of further reading will make it one.
