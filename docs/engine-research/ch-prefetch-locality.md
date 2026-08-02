# Prefetching, Page Layout, and Access-Pattern Learning at 3×10⁹ Nodes (L4.9)

*Scope note: `10-storage-layout.md` already covers vertex-reordering-for-cache-locality broadly
(Gorder/DBG/Barik/Rabbit Order/Mosaic), `10-graph-compression.md` already covers Dhulipala's BP as a
**compression** algorithm, and `ch-learned-index.md` §7–9 already covers Hashemi/Voyager (CPU
address-level neural prefetching) and Leaper (LSM cache-invalidation GBDT), flagging "a Leaper-style
GBDT prefetcher trained on ACL-push wave patterns" as unbuilt. This chapter does not re-derive any of
that. It covers what those chapters don't: (1) BP's bipartite model read as a **co-access clustering**
technique for index/page layout rather than pure compression, (2) classical **access-pattern mining**
for prefetching (uncovered elsewhere), (3) the **economics of re-layout under drift** — synthesized
across four papers' cost numbers into one answer to "how often can CARTOGRAPH afford to reorder itself",
and (4) a fuller L4.9 design than the one-paragraph stub already flagged as PROPOSED.*

---

## 1. Co-access clustering *is* index layout — the bipartite model, read correctly

The paper the brief points at — "Facebook recursive bisection over query-document graphs" — is
Dhulipala, Kabiljo, Karrer, Ottaviano, Pupyrev, Shalita, *"Compressing Graphs and Indexes with
Recursive Graph Bisection"*, KDD 2016 (arXiv:1602.08820). `10-graph-compression.md` cites it as one
row in a compression-ratio table. That undersells the paper's real contribution for this chapter:
Section 3.1 defines **BiMLogA** — *bipartite minimum logarithmic gap arrangement* — over a graph
`G = (Q ∪ D, E)` where `Q` is **query vertices** (a social actor, or *a term in an inverted index*)
and `D` is **data vertices** (friends, or *documents containing that term*). The objective,
`Σ_{q∈Q} Σ_i log(π(u_{i+1}) − π(u_i))`, minimizes the average logarithmic gap between consecutively
*co-accessed* data items in the layout — which is exactly "cluster the things that get touched
together, so a fetch for one is cheap to extend to its neighbors." This is co-access clustering for
page layout; compression is the objective function they happened to optimize it *with*, not the only
thing it's good for (the paper's own §6 says as much: "we are currently working on … investigating how
reordering of graph vertices can improve cache and memory utilization").

**Measured, PUBLISHED, at genuinely relevant scale** (Table 1/2/3 of the paper, single machine =
Xeon E5-2660, 32 cores, 128 GB RAM unless noted):

| corpus | \|Q\| (queries/terms) | \|D\| (docs/data) | \|E\| | BP result vs Natural/Minhash | wall time |
|---|---|---|---|---|---|
| `FB-Posts-1B` (inverted index, terms→posts) | 60×10³ | 1×10⁹ | 20×10⁹ | LogGap **2.95** vs Natural 8.03 vs Minhash 3.41; PEF bits/edge **4.18** vs 10.19; BIC **3.61** vs 9.95 | 163 min (single machine) |
| `ClueWeb09` (real inverted index, TREC Category B) | 96,741 | 50,130,884 | 14.86×10⁹ | LogGap **2.55** vs Natural 2.91; BIC **3.50** vs 4.05 | 129 min |
| `Gov2` (real inverted index) | 39,187 | 24,618,755 | 5.32×10⁹ | LogGap **1.81** vs Natural 2.12; BIC **1.95** vs 2.52 | 29 min |
| `FB-300M` (social graph subgraph) | 300×10⁶ | 300×10⁶ | 90×10⁹ | BP beats Natural by **~50%**, Minhash by **~30%** | 350 machine-hours, distributed (Giraph, "a few tens of machines") |
| `FB-1B` (social graph subgraph) | 1×10⁹ | 1×10⁹ | **300×10⁹** | LogGap **8.66** vs Natural 19.63 vs Minhash 14.60 | **2,800 machine-hours**, distributed |

Three things carry directly into CARTOGRAPH's design:

1. **The formalism is a drop-in match for L1's own output.** Our L1 pyramid already discovers
   community structure for free (topic clusters over the corpus). Substitute `Q` = topic/community ids
   instead of raw social-graph query vertices, and `D` = topology pages instead of raw social-graph
   data vertices, and the *identical* BiMLogA objective becomes "lay out pages so that things touched
   by the same community land close together" — which is precisely the page-layout half of a
   prefetcher: it doesn't predict *what to fetch next*, it makes the *fetch cheap once predicted*, by
   construction, before any prediction runs. This is complementary to, not competing with, a learned
   predictor — a point the Leaper stub in `ch-learned-index.md` doesn't make.
2. **The algorithm is `O(m log n + n log²n)`** (Theorem 2, proven in the paper), embarrassingly
   parallel (independent recursive calls + independent per-vertex gain computation), and the authors
   ship both a C++11 shared-memory implementation and a Giraph distributed one — this is the one
   reordering paper in the corpus with a genuine, tested distributed implementation at >10⁹ vertices on
   *both* sides of a bipartite graph, not just one.
3. **`FB-1B`'s density is nothing like ours.** `|E|/|D| = 300` — each Facebook data vertex in that
   test averages 300 co-accessing query vertices. CARTOGRAPH's measured average out-degree is **2.76**.
   No experiment in this paper (or anywhere found) runs BiMLogA on a graph this sparse at 10⁹-scale.
   §5's arithmetic below treats this gap explicitly rather than silently extrapolating past it.

---

## 2. Access-pattern mining: the older, cheaper idea nobody re-ran at graph scale

Before hardware prefetchers or LSTMs, storage systems mined **frequent sequential correlations**
directly from I/O traces. **Li, Chen, Srinivasan, Zhang**, *"C-Miner: Mining Block Correlations in
Storage Systems"*, FAST 2004 (usenix.org/legacy/publications/library/proceedings/fast04) is the
founding result: a CloSpan-based frequent-sequence miner over block-access traces, cut into fixed-size
windows with a max-gap threshold, discovers which blocks are *frequently accessed together* — no
neural net, no address-delta vocabulary, just association-rule mining over a log that already exists.

**Measured, PUBLISHED**, on four real production traces (TPC-C on SQL Server, Cello-92/Cello-96 from HP
Labs timesharing, and an OLTP trace from a financial institution via the Storage Performance Council):
correlation-directed prefetching (CDP) reduces average I/O response time **12–25% vs. no prefetching,
7–20% vs. plain sequential prefetching**; TPC-C specifically shows a **~24.4%** miss-ratio reduction and
Cello-92 a **24.75%** average-response-time improvement. Mining cost is small and bounded — Table 1:
Cello-92 (3 days of trace) mines in 7,800s producing 228K rules at 3.1 MB; the OLTP trace (2.5 hours)
mines in only 174s at 172.6 MB. The paper's own honest limitation: on Cello-96, plain sequential
prefetching *beats* CDP outright, because that trace is dominated by genuinely sequential access that
correlation mining doesn't specially exploit — the two techniques are complementary, not a strict order.

**The number that matters most for §3**: the authors tested whether mined correlations need continuous
re-mining and found **they don't** — "block correlations can remain stable for several days in file
systems"; rules mined from Cello-92's first three days stayed effective for the following four days
with no retraining. This is a direct, measured answer to the "drift" half of this chapter's brief, and
it points the opposite direction from an online/continuous learner: **batch, periodic re-mining, not
per-write adaptation**, is what the one paper that actually tested drift recommends.

---

## 3. What the learned-prefetcher literature (already covered) contributes here

`ch-learned-index.md` §7 already has the numbers for Hashemi et al. (ICML 2018, arXiv:1803.02329) and
Voyager (Shi et al., ASPLOS 2021) — I re-verified both against the primary sources and they hold: the
Voyager abstract itself reports **41.6% average IPC improvement over a no-prefetcher baseline**, versus
21.7% (idealized Domino) and 28.2% (idealized ISB), with accuracy/coverage **79.6% vs. ISB's 57.9%**;
on two of Google's own production workloads (search, ads) Voyager reaches 37.8%/57.5%
accuracy/coverage against an idealized ISB's 13.8%/26.2% — real applications where the existing
hardware prefetcher is "remarkably resilient" to improvement, and Voyager still moves it. (The
`ch-learned-index.md` figure of "~5–10% IPC vs. Bingo/IP-stride" is a *different* comparison pair inside
the same paper — against newer, stronger hardware baselines rather than "no prefetcher" — both are
real, they're just different denominators; worth stating plainly since it's easy to misquote one figure
as contradicting the other.)

Two structural points transfer even though the deployment target (an inline hardware memory
controller) does not:

- **The class-explosion problem is the same problem we have.** Hashemi's paper states it directly:
  address prediction has an output space of "tens of millions of unique values." Voyager's fix —
  **decompose into page prediction + offset prediction**, with a page-aware attention layer to avoid
  "offset aliasing" — is the *identical* move CARTOGRAPH's L0 already makes (page-granular CSR, not
  per-node addressing). Voyager's own vocabulary (Table 2) tops out at **28.7K pages** (`ads`, their
  largest, 1.4M addresses / 21,159 PCs); §5 shows CARTOGRAPH's page count is ~100–200× larger — an
  honest scaling gap, not a refutation.
- **Both papers disclaim hardware readiness — a constraint that doesn't bind a software prefetcher.**
  Voyager's own abstract: "slow training and prediction preclude neural models from being practically
  used in hardware," even after cutting computation 15–20× and storage 110–200× versus Hashemi's model.
  That's a nanosecond-scale memory-controller budget. CARTOGRAPH's L2 issues wave-batched io_uring reads
  at `QD≥128` — a *millisecond*-scale budget, six orders of magnitude looser — which is exactly why
  `ch-learned-index.md`'s Leaper citation (GBDT, ~5ms inference, Alibaba X-Engine production: ~70% of
  cache invalidations eliminated, 99% of latency spikes eliminated, QPS +18.3%–+83.7%) is the right
  reference class here, not Voyager. The transferable lesson isn't "use an LSTM," it's "decompose the
  output space hierarchically" — a GBDT exploits that just as well.

---

## 4. The economics of re-layout under drift — synthesizing four cost numbers into one answer

This is the genuinely underexplored half of the brief, and no single paper answers it; it has to be
assembled from cost figures each paper reports for a different reason.

**What a full BP-style re-layout costs, at scale we've actually seen measured**: 2,800 machine-hours
for `FB-1B` (10⁹ query + 10⁹ data vertices, 300×10⁹ edges). **[DERIVED, my arithmetic]** CARTOGRAPH's
target is 3×10⁹ nodes at avg out-degree 2.76 ≈ **8.28×10⁹ directed edges** — about **36× fewer edges**
than `FB-1B` despite 3× more nodes, since our graph is ~2 orders of magnitude sparser per node than the
friend-graph BP was tested on. BP's proven complexity is `O(m log n + n log²n)`; `FB-300M→FB-1B`'s own
reported cost (350→2,800 machine-hours for a 3.33× edge/node increase — an empirical **~8×** growth,
faster than either term alone predicts, likely including un-isolated Giraph shuffle overhead) makes a
clean edge-linear extrapolation unsafe. Bounding between the edge-ratio floor (2,800/36 ≈
**~78 machine-hours**) and a node-adjusted ceiling (roughly **300–600 machine-hours**) gives a
defensible **~1–4 machine-days** for one full BiMLogA pass over the whole corpus — cheap in absolute
terms, but a **batch job run on a snapshot**, not something re-triggered per write.

**What single-threaded reordering alone costs (a cheaper, weaker technique)**: Gorder's own reported
runtimes (Wei, Yu, Lu, Lin, *"Speedup Graph Processing by Graph Ordering"*, SIGMOD 2016) scale from 8.7s
(`Pokec`, 1.63M nodes/30.6M edges) to **492s on `sd1-arc`** (94.94M nodes, 1.937×10⁹ edges) — i.e.
~3.5–4M edges/s sustained single-threaded at the larger end. **[DERIVED, my arithmetic]**
Extrapolating that throughput linearly to 8.28×10⁹ edges gives **~2,400s ≈ 40 minutes single-threaded**
— genuinely cheap, *if* linear extrapolation holds. It's the optimistic case: `10-storage-layout.md`
already flags that a 2021 ReScience replication of Gorder found only 18.6% average speedup but **up to
96.5% net slowdown once reordering time is charged against the runtime win**, and that VEBO claims
ordering cost **up to 1524× cheaper** than Gorder for comparable quality. Gorder's own huge-node-degree
capping (the paper's §4, treating any node above `√n` out-degree specially) is what keeps its true
`O(Σ_u d(u)²)` worst case from firing on social/web graphs with degree ≤ ~40 in their test set; a KG
with fatter hub tails (entity nodes with thousands of mentions) may not extrapolate as cleanly. Flagged
as **UNVERIFIED** past 2×10⁹ edges for our specific degree distribution.

**What determines whether re-layout is worth doing at all**: the GNN-sampling reordering paper already
cited in `10-storage-layout.md` (arXiv:2409.11129, PVLDB 2025) measured how many training epochs a
reordering takes to *pay back its own construction cost* under seed-expansion sampling — the same
pattern class as CARTOGRAPH's ACL push. Rabbit Order amortizes in **2.9–6.65 epochs**; Metis needs
**29.2–188**. Read as a rate: if payback lands in single-digit *uses*, and L2 issues a fresh ACL push
per investigation (~81,000 nodes touched at 3×10⁹ scale, per `ch-learned-index.md`'s established
projection), then **a handful of investigations amortizes a re-layout** — arguing *for* re-running it
whenever the corpus has drifted meaningfully, not merely once at build time.

**Synthesis.** Three independent signals — C-Miner's measured multi-day rule stability, BP's genuinely
batch/snapshot cost profile (machine-days, not machine-minutes, even in the optimistic bound), and
Gorder's own preprocessing-vs-payoff instability once reordering cost is honestly charged — all point
the same direction: **CARTOGRAPH should re-layout on a periodic batch cadence (the same cadence as an
L0 base-artifact rebuild, i.e. daily-to-weekly, not per-write), never per-write or continuously
online.** This is consistent with, and reinforces, the architecture's existing "immutable base + one
delta level" design (§L4) — the delta level absorbs drift between rebuilds; the base rebuild is where a
full BiMLogA/co-access re-cluster belongs.

---

## 5. PROPOSED — an L4.9 design, extending the unbuilt Leaper stub

`ch-learned-index.md` §9 already names the target ("a Leaper-style GBDT prefetcher trained on ACL-push
wave patterns") but stops at one sentence. A fuller design, built only from the pieces measured above:

1. **Layout is BiMLogA over `(community, page)`, computed at each periodic base rebuild.** Treat L1's
   already-discovered community/topic ids as the `Q` side and topology pages as the `D` side; run
   Dhulipala's exact bisection algorithm (proven `O(m log n + n log²n)`, parallel/distributed, ~1–4
   machine-days per §4's bound) so co-accessed pages land close together *before* any predictor runs.
   This is free lunch relative to a from-scratch page layout, since L1 already computes the `Q` side.
2. **Prediction is a Leaper-shaped GBDT, not a neural net**, trained on the page-touch sequence each
   completed ACL-push wave already produces — no separate profiling pass (unlike C-Miner's offline
   trace mining or Voyager's delta-vocabulary profiling), because L2's wave-batched execution already
   logs exactly this sequence as a side effect of running. Predict "will page P be touched in wave
   `i+1`, given the frontier after wave `i`", issued as an io_uring prefetch hint that overlaps wave
   `i`'s own compute-bound PPR scoring — the same shape as Leaper's "predict the next hot key-range
   before the next compaction," at a comparable ~5ms/~5KB cost budget, well inside a `QD≥128` wave's own
   latency.
3. **The page vocabulary is the honest open risk.** **[DERIVED]** At L0's ~26 GB topology and 4–8 KB
   pages, CARTOGRAPH has roughly **3.25M–6.5M pages** — Voyager's largest tested page vocabulary was
   28.7K (`ads`, Table 2), so this is **~113–227× beyond anything measured in the neural-prefetch
   literature**, though not beyond a GBDT's own regime (Leaper's problem — LSM key-ranges in a live
   e-commerce workload — is comparably high-cardinality, just not reported as a raw vocabulary count).
   Whether Voyager's page/offset hierarchical decomposition or Leaper's feature-engineered GBDT degrades
   gracefully at 100×+ its tested scale is **UNVERIFIED**, and is the concrete empirical gap this
   sleeper idea would need to close before claiming a result — not a reason to reject the design, since
   §1's own community-ordered layout already bounds *how scattered* a real investigation's touched pages
   can be (an 81,000-node ACL push, laid out under a co-access-clustered L0, should concentrate into a
   working set far smaller than 81,000 distinct pages — plausibly low hundreds to low thousands given the
   ~10 bytes/node effective CSR footprint at CARTOGRAPH's measured 13.60 bits/edge topology cost — which
   is the actual size a per-investigation prefetcher needs to reason about, not the corpus-wide 6.5M).
4. **Re-training cadence follows §4's answer, not the wave clock.** Retrain the GBDT at the same
   periodic-batch cadence as the L0 rebuild (daily/weekly), consistent with C-Miner's measured multi-day
   correlation stability; do not attempt online/continuous retraining, which none of the four papers
   surveyed here tested favorably and which the drift-economics synthesis in §4 argues against directly.

---

## 6. What's genuinely unsolved (candidate contributions)

- **No paper runs BiMLogA/co-access clustering on a graph as sparse as CARTOGRAPH's (avg degree 2.76)
  at ≥10⁹ scale** — every ≥10⁹-scale test found (`FB-1B`, `FB-300M`) is a dense social-friend graph
  (avg degree ~300/vertex on the `Q` side). §4's cost bound is an extrapolation across a two-orders-of-
  magnitude density gap, not a measurement.
- **No paper trains a Leaper-shaped page-prefetch GBDT on graph-traversal wave output** — the exact gap
  `ch-learned-index.md` already flags; this chapter narrows it to a concrete, cheap-to-run experiment
  (train on real ACL-push traces already being logged, evaluate hit rate against the community-ordered
  L0 layout from §1, at whatever corpus size is on hand today — no need to wait for 3×10⁹ nodes to get a
  first real number).
- **Re-layout cadence has never been measured end-to-end on one system** — C-Miner's stability finding,
  BP's batch cost, and the GNN-sampling paper's amortization-epoch numbers are three separate papers on
  three separate systems; nobody has run "mine access patterns → re-cluster layout → measure drift →
  re-mine" as one closed loop and reported the actual cadence at which it pays for itself.
