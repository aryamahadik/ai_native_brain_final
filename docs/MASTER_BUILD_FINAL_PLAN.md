# CARTOGRAPH — Master Build Plan (FINAL)

**2 Aug 2026.** The single source of truth. Consolidates `BUILD_PLAN.md` and
`engine-research/MASTER_PLAN.md`; supersedes both.

Backing research: [`CARTOGRAPH_RESEARCH.md`](CARTOGRAPH_RESEARCH.md) (architecture + 8 original
experiments) · [`ENGINE_RESEARCH_PROGRAM.md`](ENGINE_RESEARCH_PROGRAM.md) (gap analysis) ·
[`engine-research/`](engine-research/) (67 chapters, 4 adversarial reviews).

`[M]` measured · `[D]` derived from measured inputs · `[E]` extrapolated ≥2 orders · `[P]` proposed

---

## 1. THE TARGET

> **BASE** — 2 billion nodes · **7.5 GB RAM** · 2–4 ms retrieval · nDCG@10 **0.80–0.85** · 16 GB Mac
> **STRETCH** (efficiency programme, §4) — **3 billion nodes · 8.9 GB** · same latency

And the property nothing else ships: **every answer states what it missed.**

**Honest claim we will be able to defend:**

> First implementation of a topology-resident, hierarchically-routed, bounded-push graph retriever
> with a calibrated coverage certificate, validated at 2×10⁹ nodes on commodity hardware.

Every individual technique is someone else's — SPANN (routing), DiskANN (disk layout), ACL (push),
WebGraph (compression), TAR (certification). **The system is the contribution, not the parts.**
Validation ceiling: **topology at 2×10⁹, retrieval quality at 10⁷, the combination argued by
mechanism.** No 2-billion-node corpus with human relevance judgments exists anywhere — that
constrains every competitor identically.

---

## 2. THE ARCHITECTURE

### L0 — Immutable topology artifact

| parameter | value | status |
|---|---|---|
| graph model | **simple graph** over distinct `(from,to)` pairs + type-set column | **SETTLED** — the single largest correction; it is what makes the RAM budget close |
| d̄ | **2.7595** | **[M]** |
| adjacency coding | gap-coded, hubs-first + community order | **[M]** 13.60 b/arc |
| offsets | **Elias-Fano**, 1.26 b/arc | SETTLED — stop pursuing offset-side compression; ≤1.29 b/arc remains |
| type column | **36-set dictionary, 2.831 b/arc** | **[M]** — new line item, no capacity model had counted it |
| node ordinals | **u32** (3×10⁹ < 2³²) | SETTLED |
| node→ordinal | BBHash MPH, 3 bits/key | SETTLED |
| reverse CSR | **NVMe by default**; RAM only at the 40 GB rung | **OPEN** — gated on E2 |
| access | `MAP_POPULATE` + `mlock` + 1 GB hugepages | SETTLED — **L0 is never evicted, so the CIDR'22 mmap collapse does not bind.** io_uring is for the *payload*, not the topology |
| `neighbours()` | **batched by contract; the scalar form is not offered** | SETTLED — see L2 |
| publication | one epoch = one MPH generation = one `rename(2)` | SETTLED |

**Deduplication moves into the build as a correctness step**, not a cleanup: 43.8% of `kg_edges`
rows are redundant, and 10.48× of it is `TOPIC_AFFINITY` alone.

### L1 — Routing pyramid

| parameter | value | status |
|---|---|---|
| centroids | MRL-64 int8, ~1.8 GB @3e9 | SETTLED |
| beam | **M ≥ 3 with boundary replication** | SETTLED — M=1 costs 8 recall points *per level* **[M]** |
| levels | 4, under challenge by a 2-level MRL-96 alternative | **OPEN** — E5 |
| fan-out rule | LIMIT crit-n at centroid dim | **SETTLED AGAINST US — see below** |
| full-precision rerank in-sector | **REQUIRED, not an optimisation** | **[M]** — it is what preserves quality, since capacity does not compose |
| tenancy | **strictly per-namespace, never pooled** | SETTLED — pooling is an ACORN-mechanism timing side channel |
| leaf postings | Extended RaBitQ, B under test | **OPEN** — E6 |

Boundary replication is *the* lever for pyramid recall loss — the loss is beam-recoverable, so it is
navigability-bound, not capacity-bound. Dimensionality and level count are second-order.

**⚠️ CORRECTION — "the hierarchy escapes the LIMIT ceiling" is REFUTED. [M]**
Earlier revisions of this plan justified L1 by arguing that a vector which only ranks ~100 siblings
stays inside `n_crit(d)`, so capacity composes multiplicatively across levels. **Measured on our
own vectors, ground truth = top-10 under the full 768-d representation:**

| d | corpus / n_crit | FLAT recall | HIERARCHICAL recall | gain |
|---|---|---|---|---|
| 16 | 274× past | 0.436 | 0.425 | **−0.011** |
| 32 | 77× past | 0.557 | 0.527 | −0.031 |
| 64 | 15.8× past | 0.653 | 0.635 | **−0.018** |
| 128 | 2.5× past | 0.743 | 0.745 | +0.002 |
| 768 | inside | 1.000 | 0.998 | −0.002 |

**A hierarchy does not rescue a low-dimensional vector.** A centroid must summarise its entire
subtree, so the information it carries scales with **descendants, not siblings** — the descendant
reading is operative, exactly as the risk register warned.

**What this changes.** The pyramid is a **routing structure only**; it buys locality, not capacity.
Quality is preserved by the **full-precision rerank co-located in the 4 KB sector** (DiskANN's
trick), which is therefore a **correctness requirement, not an optimisation** — remove it and the
64-d truncation loss (0.653 vs 1.000 against the 768-d ranking) lands directly in the answer.
Do not size the pyramid by `n_crit`; size it by fan-out cost and measured routing recall.

### L2 — Bounded traversal

| parameter | value | status |
|---|---|---|
| algorithm | ACL local push over the resident forward CSR | SETTLED |
| frontier | **29,411 pushes, flat across 11× growth** → ~81k @3e9 | **[M]** / **[E]** |
| batching | **wave-batched, MLP ≥ 10** | **CORRECTNESS CONTRACT, not an optimisation** |
| hub caps | **asymmetric — separate in-side and out-side** | deduped in-degree maxes at 2,863 vs out-degree 75 **[M]** |
| parallelism | chunked `parallel_for` + atomic chunk index, 64 B padded counters | SETTLED — not work-stealing |
| disk in traversal | **zero** | SETTLED |

~~MLP ≥ 10 is written into the **L0 API**, not left as advice: Elias-Fano's 10.3 bits/arc saving is
only affordable at that concurrency.~~ **STATED REASON REFUTED — Stage 1 E4** (`tools/zeta_codec.c`
+ `tools/measure_decode.py`). A real bit-level ζ₄ codec was written in C and round-tripped
byte-identically over 3 M real gaps, then interleaved decoding was measured against a **same-loop
one-cursor baseline**, so harness overhead could not be mistaken for the effect:

| streams | 1 | 2 | 4 | 8 | 10 | 16 | 32 |
|---|---|---|---|---|---|---|---|
| vs S=1 | 1.00× | 1.04× | **1.06×** | 0.87× | **0.96×** | 1.04× | 1.04× |

**Interleaving buys ≤6%, saturates at S=4, and S=10 is no better than S=1** — the extra cursors
thrash cache faster than they hide dependent loads. And decode is nowhere near the budget anyway:
3,000 arcs cost **~0.08 ms** against a ~1 ms traversal budget, two orders of magnitude of slack.

⚠️ **This does not refute the contract, only its stated justification.** MLP exists to hide **SSD**
latency and every number here is in RAM. The contract must be re-argued on I/O grounds in Stage 2
or dropped — it may not be defended on decode cost. *(Ninth hypothesis of mine killed by my own
experiment.)*

**Bonus correction, in our favour:** the real encoder spends **1.44% fewer bits** than the numpy
length model every other measurement in this document used, so every bits/arc figure here is
slightly **pessimistic** (27.4 → ~27.0 at 2×10⁹).

**Caveat carried forward, not hidden:** ACL's error guarantee is vacuous precisely at hubs, and hub
*capping* is not covered by it at all — capping modifies the graph, so the output is an accurate PPR
of a *different* graph. We ship it; we do not claim it is bounded.

### L3 — Evidence pack

| parameter | value | status |
|---|---|---|
| depth | **60** | **[M]** optimum — 85% vs 82% at full context |
| drop unit | whole units at `fact_group_id` | **[P]** — E8 |
| compression | **unit-dropping only, ~2× budget, never token-level** | SETTLED by contract |
| ordering | position-aware, highest-confidence first | SETTLED |
| contradictions | **undroppable — a pre-compression hard constraint** | CHANGED — `verify.py` already emits the signal and nothing consumes it |
| grounding gate | **MiniCheck out of the online path** (async audit lane) | CHANGED — in-band it is ~4,200 ms, 42× the budget |
| coverage | **TAR sampled estimator = the certificate**; Chao's f₁²/(2f₂) = a ceiling only | **CHANGED — the most consequential redesign** |

**⚠️ THE COVERAGE CERTIFICATE IS PROVABLY IMPOSSIBLE AS DESIGNED. This was our flagship claim.**

**Anthony & Salehzadeh Nobari, arXiv:2607.21480** (23 Jul 2026 — ten days before this revision;
abstract fetched and verified):

> *"No procedure using exclusively labels from within the candidate set can establish any meaningful
> bound on undetected relevant items. Audits must sample the excluded pool."*
> *"Any valid audit that certifies fewer than m missed relevant items with high probability when
> none are present, **even if adaptive and permitted to label the entire included pool**, must
> inspect on the order of **N₀/m excluded-pool labels**."*

Distribution-free. Covers adaptive audits. RAG retrieval is a named application.

`agentic/probe.py::check_coverage` estimates the relevant population by Chapman capture-recapture
over the **overlap of three retrieval legs** — every label it consumes is an item at least one leg
retrieved, i.e. **inside** the candidate set. It therefore **certifies nothing**, and this is not a
calibration bug that a better estimator fixes. Three prior defects compound it: the `max()` floor
inverts it under dependence; our graph leg is a deterministic function of the dense leg's hits, so
the "three-list" estimator is a two-list estimator wearing a third; and the dependence we measured
biases Chapman to *overestimate* coverage.

**And the lower bound closes it at our scale:** certifying ≤100 missed items at 2×10⁹ requires
~2×10⁷ excluded-pool labels. Infeasible for us and for everyone.

**THE ESCAPE, and it is legitimate rather than a dodge.** The theorem is about the **excluded**
pool. **Answer-sufficiency — "is what I hold enough to answer this question?" — is an INCLUDED-pool
question and is provably not blocked by it.** So:

| | |
|---|---|
| **REMOVED** | any claim to certify coverage of the relevant population |
| **KEPT** | capture-recapture as a **direction-certified alarm only** — may raise THIN and continue a sweep, may **never** authorise a stop |
| **NEW OBJECTIVE** | **answer-sufficiency@k**, certified on the included pool, which is also what G2 independently demanded |
| honest output line | *"60 records; sufficiency 0.93; **coverage of the corpus is not certified and cannot be**"* |

### L4 — Tenancy, delta, maintenance

| parameter | value | status |
|---|---|---|
| isolation | namespace-per-tenant; base+extent handle bound once at request entry | SETTLED |
| base | immutable + **one** delta level | SETTLED — read amplification exactly 2 |
| delta index | SPFresh/LIRE local rebalancing | SETTLED — reject FreshDiskANN-shaped full merges |
| tombstones | **roaring bitmap over base ordinals** | inherits community locality, stays LLC-resident |
| payload | one 4 KB sector per record, arithmetic extent map | SETTLED |
| rerank vector | Extended RaBitQ B=7 vs full precision | **OPEN** — E6, decides ~$2.5k/month |
| promotion gate | canary panel + PPI; refuse if 95% CI excludes incumbent | SETTLED |

**Hard architectural constraint (security):** a unified base with namespaces *inside* removes the
incidental tenant protection per-workspace databases give us today. If ER runs across the unified
base, identical canonical keys merge **across tenants, below the index partition**. **ER runs
strictly per-namespace.** Not a tuning choice.

**Unresolved, flagged not hidden:** atomic per-subject DEK destruction spanning an immutable base
and a mutable delta. A genuine open consistency problem with a regulatory deadline. Scheduled as a
design spike, not an experiment.

---

## 3. WHERE THE PLAN FALLS SHORT

Ranked by how much of the plan stops being true if the finding holds.

| # | severity | gap |
|---|---|---|
| **G1** | **CRITICAL** | **"No accuracy loss" is false *and* unfalsifiable with today's instruments.** Two of our own measurements compound to a −16.2% floor (0.887 × 0.945). And both instruments are confirmed blind in code: `bench_retrieval.py:29` is recall-*within-pool*, so loss in the substrate all three legs share is invisible; `probe.py:245`'s floor inverts the coverage certificate. **Nothing in the accuracy programme can be trusted until the instrument is fixed first.** |
| **G2** | **CRITICAL** | **The objective is wrong.** Our own sweep: zero-retrieval-loss (full context, 82%) is **3 points worse** than the lossy config we ship (depth 60, 85%). At 3e9 the relevant population extrapolates to 29–140M/query, putting recall@60 at 4×10⁻⁷ regardless of quality. Correct objective: **answer-sufficiency@k scoped to the tenant namespace** (9,680–46,700 relevant, flat in corpus size). |
| ~~G3~~ | **CLOSED 2026-08-02** | **The query encoder is measured: 24.0 ms [M]** (median of 60 cache-busted queries, EmbeddingGemma on mps:0, load average 2.04; min 19.4 / p10 20.2 / p90 31.0). The 97 ms figure was a loaded-machine artefact. It is **89% of the ~27 ms budget** — dominant, but the ≥50 ms kill criterion is NOT triggered, so traversal work stays worthwhile. |
| **G4** | **CRITICAL** | **MiniCheck in-band cannot coexist with sub-100 ms** — 770M params over 60 units on 8 cores ≈ **4,200 ms, 42×** the budget. One of the two targets must move. Resolved: async audit lane. |
| **G5** | HIGH | **Bidirectional connection queries do not fit.** 39.5 GB needed at 3e9, unrecoverable from symmetry. Either the 24/32 GB rungs or the feature. A silently deferred product decision. |
| **G6** | HIGH | **The write path has no scale mechanism and a live quadratic.** `stage2_er.py::_VecIndex.best()` is a full linear scan per mention with `np.vstack` churn — O(E²). All four "argued to 3e9 by mechanism" arguments are **read-path** arguments. ER's literature best is 1.88M entities — **1,596× short.** |
| **G7** | HIGH | **ER false merges corrupt four numbers we trust, and the monitor is inverted.** A supernode-corrupted graph plausibly compresses **better**. Our evidence for the 0.88 merge threshold is five hand-picked cosine pairs; 3e9 needs a per-pair FP rate below ~2×10⁻⁷. |
| **G8** | HIGH | **Most novelty claims are already published.** C-RAG (ICML'24), TRAQ (NAACL'24), capture-recapture for relevant-population estimation (IP&M **1982**), and TAR has certified stopping under court standards for a decade. Breaks the *contribution* claim; not the engineering. |
| **G9** | MEDIUM | **LIMIT's fan-out rule may be applied to the wrong quantity** — siblings vs descendants. Under sibling reading all 4 levels pass; under descendant reading 3 of 4 fail, the root by 2,097,359×. Our measured 11.3% recall loss is consistent with the descendant reading. |
| **G10** | MEDIUM | One box budgeted for two mutually exclusive jobs — the quiet timing bench and 39–64 machine-days of corpus construction. |
| **G11** | MEDIUM | Type-partitioned CSR settled, but the *reason* was wrong: only **1.780 types per pair**, so partitioning shatters a 2.76-degree adjacency into ~17 fragments of degree ≈0.16. |
| **G12** | LOW | **43.8% of `kg_edges` rows are redundant** — `TOPIC_AFFINITY` alone at 10.48× duplication. A live defect inflating every graph statistic we quote. |

---

## 4. THE EFFICIENCY PROGRAMME — MEASURED (Stage 1, soc-LiveJournal1)

Revision 1 asserted three independent ×0.85 levers compounding to 0.61. **Two of the three were
wrong by 3–6×, and the one I nearly skipped is carrying the entire win.** Every row below is now a
measurement on soc-LiveJournal1 (4.85 M nodes / 69.0 M arcs), not an estimate.

| # | lever | est. | **MEASURED** | verdict |
|---|---|---|---|---|
| 1 | **Demote `TOPIC_AFFINITY`/`HAS_TOPIC`/`ENTITY_TOPIC` to L1 posting lists** | −36.1% arcs | **−36.1% arcs** [M, our own `kg_edges`] | **holds** — all three are *"which cluster is this node in, with what score"*, which is what an L1 posting list **is**. Not compression; deleting a duplicate |
| 2 | **Reference / copy encoding** | −15% | **−2.5%** (natural) / −2.7% (BFS) | **6× over-estimated.** A KG's adjacency overlap inside a community is real but far thinner than a web graph's, where BV earns this. Keep it — it is nearly free at decode — but it is a rounding error, not a lever |
| 3 | **Better integer code instead of varint** | −15% (ANS) | **−5.5%** at 320 k, **−3.6%** on the full graph — ζ₄, the best of {γ, δ, ζ₂, ζ₃, ζ₄} | **3–4× over-estimated,** and the gap *narrows* with N. varint's byte padding costs less than assumed because our gaps are large; ANS would claw back at most the ~0.5 bit/value residual, so it is not worth the decode complexity |
| 4 | **Partitioned Elias-Fano offsets** | −22% on the offset term | untested here | published (Gov2 3.12 → 2.44 bits/posting); offsets are ~7% of the footprint, so this is worth ≈1.5% overall |
| 5 | **Recursive graph bisection** | −15% | **−22.3%** | **the programme.** Everything else combined is −8%. See below — my first implementation *lost* to natural order, and the reason is instructive |
| 6 | ~~Co-access ordering from the query log~~ | — | — | already published: SHP-2 (VLDB 2017) + Dhulipala (KDD 2016). Worth building, not worth claiming |

### The bisection rewrite — a min-cut gain is the wrong objective

My first bisection scored **19.96 bits/arc where natural order scored 12.25** — worse than doing
nothing. The cause was neither depth nor codec: the move gain was `2k − deg`, i.e. *minimise the
cut*. Compression does not pay for crossing edges, it pays for the **spread** of each adjacency
list, and BP's objective is

```
cost(d1, d2) = d1·log2(n1/(d1+1)) + d2·log2(n2/(d2+1))     summed over every adjacency list
```

Min-cut and this objective agree often enough to look correct and disagree precisely on the hub
vertices that dominate a power-law graph — which is why the wrong one still produced a
plausible-looking layout that compressed badly. With the published objective, gains scattered onto
vertices via one `bincount` per iteration and pairwise swaps preserving |V1| = |V2|:
**12.25 → 9.51 bits/arc, −22.3%,** against a published −26.6%. *(§0az's lesson again: the
measurement was fine; the thing being measured was wrong.)*

### The compounded chain, measured

```
16.25 bits/arc   [M] zeta_4, natural order, full graph
 × 0.975   reference/copy encoding        -> 15.84   [M, was assumed 0.85]
 × 0.777   recursive graph bisection      -> 12.31   [M, was assumed 0.85]
                                             ^ 0.757 total, vs the 0.614 revision 1 claimed
```

⚠️ **THE SLOPE, NOT THE LEVERS, IS WHAT MOVES THE ANSWER.** bits/arc is not a constant — it grows
with N. Measured with **density pinned to exactly 14.00 arcs/node** so only N moves
(50 k → 200 k → 800 k): **+0.96 bits/arc per doubling**, projecting **27.4 bits/arc at 2×10⁹**.
An earlier, only partially density-matched measurement said +0.83 → 22.6 and was optimistic.

### ⚠️ CORRECTION — the budget above omitted the OFFSET COLUMN, and it is not small

The table originally printed here counted the gap stream, the MPH and the centroid share, and
**silently left out the per-node offset index**. Measured on the real L0 artifact (`build_l0`):

| component | bytes | bits/arc | share |
|---|---|---|---|
| ζ₄ gap stream (bisection order) | 147,353 | 10.26 | 63% |
| **flat 32-bit offsets** | **86,164** | **6.00** | **37%** |
| raw CSR, for reference | 545,856 | 38.00 | — |

§4 lever 4 assumed offsets were ~7% of the footprint and priced partitioned Elias-Fano at "≈1.5%
overall". **That is right for a WEB graph at degree 30+**, where one 32-bit offset amortises over
30 arcs. This KG is **degree 5.34**, and the plan's own post-demotion operating point is **1.76
arcs/node** — at which a flat offset column costs **more than the gap stream it indexes**. Low
degree is the regime a knowledge graph lives in, and it inverts which term dominates.

Elias-Fano, implemented and measured (`tools/elias_fano.py`, select index **counted**, not omitted):
**86,164 → 22,109 B, 3.90×**, taking the whole artifact **−27%** to 3.22× vs raw CSR.

**This section's own numbers were already inconsistent, and the budget used the wrong half.** The
Stage 0 list in §8 says *"Elias-Fano CSR offsets — **44.6%** of topology cost at degree 2.76"*.
The measured 37% at degree 5.34 sits exactly between that and §4's 7%. The correct figure was in
the document the whole time.

### E5 — the SECOND axis: bits/arc vs DEGREE (`tools/measure_degree.py`)

E1 pinned density at 14.00 arcs/node and measured the slope in **N**; the budget then applied that
slope at **1.765**. Holding N fixed at 300,000 and sweeping degree instead:

| degree | 1.50 | 2.00 | 3.00 | 5.00 | 8.00 | 14.00 | 22.00 |
|---|---|---|---|---|---|---|---|
| natural | 19.96 | 19.49 | 18.76 | 17.76 | 16.78 | 15.59 | 14.61 |
| + bisection | 17.14 | 16.63 | 16.03 | 14.84 | 13.92 | 12.75 | 11.79 |

**−1.38 bits/arc per doubling of degree**, identical for both orderings — so the two axes separate
cleanly, and the correction from degree 14 to 1.765 is **+4.12 bits/arc** the budget was not
carrying. A sparser list crosses the same id space in fewer, **larger** jumps.

**A second result in the same data: bisection's gain also shrinks with degree** — **−19.3%** at
degree 22 but only **−14.1%** at degree 1.5. The −22.3% headline (measured on a degree-35 BFS ball)
does not hold at the budget's operating point either.

### The budget, recomputed — `python3 -m tools.budget`

Two independent paths through the same measurements, reported as a **range** because both axes are
extrapolated (measured at 3×10⁵–4.8×10⁶ nodes and degree 1.5–22; the target is 2×10⁹ at degree
1.7–3.3, and the N-slope was only ever measured *at* degree 14):

| | 2 B | 3 B |
|---|---|---|
| degree 1.72 — one direction stored *(what the plan assumed)* | 14.5 – 15.3 GB | 21.7 – 23.0 GB |
| **degree 3.33 — both directions, and this is the real line** | **23.9 – 25.4 GB** | 35.9 – 38.2 GB |

**WHY 3.33 IS THE REAL LINE — settled against the data, not left open.** The plan's **2.76
arcs/node is the UNIQUE-EDGE count**, and our KG measures **2.67**, so they agree. But
`kgstore.ensure_adjacency` builds the traversal graph **undirected on purpose**
(`for a, b in ((f, t), (t, f))`), and the stored artifact is symmetric — verified: **20 asymmetric
entries out of 114,922, i.e. float rounding**. An undirected traversal must carry **both** arcs of
every edge, so the artifact holds **5.34 arcs/node**, and **the budget under-counted stored arcs by
exactly 2×.** There is no cheaper encoding of this: a "reverse index" over a compressed CSR *is* a
second compressed CSR.

⚠️ **A 16 GB machine cannot give one process 16 GB** — the OS, the embedder and the query encoder
are resident too, so **~13 GB is the practical ceiling**. Solving for what actually fits (a fixed
point, since raising N raises bits/arc which raises the footprint again):

| RAM for the graph | 8 | 10 | **13** | 16 | 24 | 32 |
|---|---|---|---|---|---|---|
| one direction | 1.07 B | 1.32 B | **1.70 B** | 2.08 B | 3.08 B | 4.0 B |
| both directions | 0.66 B | 0.82 B | **1.05 B** | 1.28 B | 1.89 B | 2.49 B |

**HONEST BOTTOM LINE: on measured numbers 2 B does not fit a 16 GB machine, and 3 B is not close.
The reachable target on this hardware is ~1.05 B nodes.** Three revisions of this section claimed
12.3 GB, then 15.6 GB, then 14.5 GB for 2 B; each omitted a term, and every correction ran the
same way. The remaining error bar is the two compounded extrapolations, not the arithmetic.

### ⚠️ SUPERSEDED BY E6/E7 — 2 B DOES fit, at ~12.7 GB. The lever was never the encoder.

Everything above optimises **bits/arc**, and 25.9 → 11.8 is not reachable that way: ζ₄ is −3.6%,
reference coding −2.5%, bisection −14% at our degree. **E5's degree slope says to attack the other
factor instead.** Because bits/arc rises only **−1.38 per doubling of degree**:

```
halve the ARC COUNT   ->  arcs x0.50, bits/arc x1.05  =  net -47%
halve the BITS/ARC    ->  no encoder in the literature does this
```

**E6 first killed the obvious idea.** The +0.96/doubling slope was measured under *natural and BFS*
orderings only, while the artifact ships **bisection-ordered**. I predicted a locality-preserving
ordering would flatten the slope to ~+0.2 (intra-community gaps are bounded by community size,
which does not grow with n). Measured at degree 3.33, density pinned: **natural +1.03, bisection
+0.89.** Bisection lowers the *level* by 2.7 bits and leaves the *slope* alone. **Tenth hypothesis
of mine killed by my own experiment** — and it is what forced the reframing.

**E7 (`tools/ablate_prune.py`) then asked the accuracy question**: how many arcs does retrieval
actually need? Scored against the 987 judged labels, with the **graph leg isolated** — RRF fusion
masks the effect, since the leg is worth only ~0.035 fused, below what 12 queries can resolve.

| cut | arcs/node | fused | **graph leg** | GB @ 2×10⁹ |
|---|---|---|---|---|
| full (demoted only) | 3.33 | 0.845 | 0.319 | 24.5 |
| **directed — 1 arc/edge** | **1.66** | 0.839–0.847 | **−0.004** | 13.6 |
| **directed + degree cap 48** | **1.50–1.55** | 0.839–0.847 | **−0.004** | **12.6–12.9 — FITS** |
| directed + cap 32 | 1.44–1.50 | " | −0.008 … −0.013 | 12.2–12.6 |
| degree cap 3 (no directed) | 1.68 | 0.836 | −0.070 | 13.7 |

Three results, in descending confidence:
1. **Halving arcs by orientation is free.** −0.004 on the graph leg, identical across **three
   independent random orientations** — i.e. −1.3% relative on a leg worth 0.319.
2. **Degree capping does cost**, with a clean monotonic dose-response (−0.046 / −0.062 / −0.070 /
   −0.081 at caps 8/5/3/2) that 12 queries could not produce by chance. But at **cap 48 the cost is
   zero** — it only touches extreme hubs.
3. **Weight pruning is a non-lever**: dropping the bottom 60% of arcs by weight removes only **6%**
   of arcs, because the weight distribution is massively tied.

⚠️ **A ROBUSTNESS CHECK OVERTURNED MY FIRST READING.** The first run showed directed at **+0.011**
("removing half the arcs makes it *better*"), and `mask_directed`'s `seed` was silently ignored —
it built an unused Generator and hashed with a fixed multiplier, so every "seed" gave the identical
orientation and the check existed in name only. Fixed: across three real orientations the graph-leg
delta is **−0.004 every time** while the *fused* number swings ±0.007. **The fused number was the
noisy one; the isolated leg was the signal.**

### E9 — MY SAMPLER WAS BROKEN, and it had been hiding the largest lever

A 13-agent research fleet returned a headline (community-clustered ids + Boldi-Vigna **source-delta
list heads**) that contradicted my own E6 refutation. Verifying both independently, **the fault was
mine.** `stage1_complete.sample_matched` thins the **arc** list independently —

```python
pick = rng.random(len(s2)) < (want_deg / have)
```

— so `(u,v)` can survive while `(v,u)` dies. **Measured: 88,004 asymmetric entries out of 49,810
arcs** on a 15,000-node sample; nearly every edge left one-directional. Gap coding barely notices,
which is why it never surfaced in E1 or E5. **Louvain on a half-directed graph cannot find tight
communities**, so every ordering experiment run through that sampler was measuring a graph whose
structure I had destroyed. `sample_symmetric` thins **edges** and mirrors, and asserts the result:

| `med \|head − source\|` for `rec_lv16` | 15k | 60k | 240k |
|---|---|---|---|
| broken sampler | 632 | 2,743 | **19,784** |
| **correct sampler** | **11** | **10** | **16** — flat |

**Two things follow.** First, the list head is a first-class cost at low degree that I was paying in
full: `build_l0.encode_graph` stores each list's first successor as an **absolute id**
(`np.diff(nb, prepend=0)`), and on our KG **heads are 18.7% of arcs but 30.3% of all bits.**
Boldi-Vigna codes it as a zig-zag delta from the source. Second, **the head fix and the ordering are
inseparable** — the delta head is a *loss* under bisection (+0.7%, median |head−source| 3,450) and a
win under a community ordering (**−8.4%**, median 153), because only the latter puts a node's first
neighbour next to it.

| ordering (undirected sampler, degree 3.33) | 15k | 60k | 240k | 960k | slope | @2×10⁹ |
|---|---|---|---|---|---|---|
| bisection | 12.006 | 12.909 | 15.814 | 16.751 | +0.79 | 25.5 |
| comp_hier (flat partition) | 11.052 | 12.269 | 14.839 | 16.370 | +0.89 | 26.1 |
| **rec_lv16 + source-delta head** | **10.735** | **11.236** | **13.595** | **13.930** | **+0.53** | **19.8** |

The flat partition tracks bisection; only the **recursive** decomposition to a fixed leaf size
flattens the slope, because only it keeps leaf communities absolute-size as n grows. That is the
whole mechanism, and `med|head − source|` is its fingerprint.

### THE COMBINATION THAT FITS — 2×10⁹ in 10.3 GiB

| configuration | bits/arc | stream | EF | fixed | **total** |
|---|---|---|---|---|---|
| bisection, no arc cut *(where this session started)* | 25.5 | 19.77 | 1.96 | 1.89 | **23.6 GiB** |
| bisection + directed + cap 32 | 27.3 | 8.64 | 1.68 | 1.89 | 12.2 GiB |
| rec_lv16, no arc cut | 19.8 | 15.35 | 1.87 | 1.89 | 19.1 GiB |
| **rec_lv16 + directed** *(zero measured accuracy cost)* | 21.2 | 8.19 | 1.66 | 1.89 | **11.7 GiB — FITS** |
| **rec_lv16 + directed + cap 32** | 21.6 | 6.83 | 1.60 | 1.89 | **10.3 GiB — FITS** |

Four independent levers, each measured: **demotion** (−37.6% arcs, p=1.000) · **directed
entity→signal** (−50% arcs, graph leg +0.005) · **degree cap 32** (−18% arcs, graph leg −0.005) ·
**recursive-Louvain ordering + source-delta heads** (−19% bits/arc at 2×10⁹).

⚠️ **WHAT THIS STILL RESTS ON.** The accuracy cuts rest on **12 queries**. The scaling extrapolation
runs from 960k to 2×10⁹ — 11 doublings. And **the degree slope (−1.38) that the whole arc-cut
arithmetic depends on was itself measured with the broken sampler**; it used natural and bisection
orderings, which are far less symmetry-sensitive than Louvain, but it has not been re-verified and
it should be. None of these are small.

### The decisive result: direction is not a coin flip

The random-orientation arm was a lower bound, and it turned out to be hiding the finding. **72.7% of
non-demoted arcs are signal↔entity**, and MENTIONS runs signal→entity — so for nearly three quarters
of the graph the **true direction is recoverable from node types alone**, no database required:

| orientation | arcs/node | **graph leg** | p | GB @ 2×10⁹ |
|---|---|---|---|---|
| full (demoted only) | 3.33 | 0.319 | — | 24.5 |
| TRUE **signal→entity** | 1.66 | **0.089 (−0.230)** | **0.04** | 14.7 |
| random coin | 1.66 | 0.315 (−0.004) | 1.00 | 14.7 |
| TRUE **entity→signal** | 1.66 | **0.324 (+0.005)** | 1.00 | 14.7 |
| + degree cap 48 | 1.44 | 0.324 (+0.005) | 1.00 | 13.3 |
| **+ degree cap 32** | **1.36** | 0.315 (−0.005) | 0.69 | **12.8 — FITS** |

⚠️ **A SIGN ERROR OF MINE MADE AN EARLIER VERSION OF THIS TABLE ~1 GB TOO CHEAP** (it read 12.2 GB
at cap 48). `gb_at_2e9` wrote `BPA − slope·log2(d/d₀)` where E5 fits `BPA + slope·log2(d/d₀)` with
slope = −1.38, so **bits/arc FELL as arcs were cut** instead of rising. It survived a full run and
three re-runs because a wrong-signed slope still yields a monotone, entirely believable table —
there was nothing to notice. There is now an import-time assertion that lower degree must give
higher bits/arc, mutation-tested to fire.

**p = 0.04 is the only statistically significant result in the entire ablation**, and the effect is
2.6× everything else combined. The random coin sat *exactly between the two real orientations* and
would have concealed it completely — a reminder that a "conservative" proxy can be conservative in
the wrong dimension.

**Mechanism, and it is not a pooling artefact — checked.** The judged pool contains **731 entity
candidates** judged relevant at **19.4%**, against 1,858 signals at 23.5%. Entities were seen by the
judges in volume and rated fairly. What kills the signal→entity orientation is that a signal has
only ~1.9 entity neighbours, so eight seeds reach ~15 candidates instead of 100 — a short, weak list.

⚠️ **SCOPE — this measures the SHIPPED 1-HOP graph leg only.** Entities are the cross-integration
glue (§2), so the *valuable* path is 2-hop signal→entity→signal, which needs signal→entity to exist
somewhere. **Do not read this as "delete the signal→entity arcs"** — read it as "the fast lane's
1-hop expansion should not follow them". The investigation's multi-hop path is NOT validated here.
Plus, unchanged: 12 queries, and a 21,541-node graph extrapolated to 2×10⁹.

### The two levers that are actually left — both architectural, neither encoding

§4's codec work is spent: ζ₄ is −3.6%, reference coding −2.5%, and bisection −14% at this degree.
Together they do not move a 24 GB number to 13 GB. What could:

1. **THE DECISIVE OPEN EXPERIMENT — does retrieval need an UNDIRECTED graph?** This is worth
   **exactly 2×**, more than every codec lever combined. `kgstore` symmetrises by choice, and
   nobody has tested whether the choice pays. **How to run it:** rebuild the adjacency without the
   `((f, t), (t, f))` symmetrisation, then `python3 -m tools.ablate_demotion` — the same paired
   per-query sign test that settled demotion. It needs ArcadeDB up (the cached `adj.npz` is already
   symmetrised, so the direction is not recoverable from it). If directed retrieval holds, the
   reachable target moves **1.05 B → 1.70 B**. If it does not, 3.33 is final and the answer is
   lever 2 or more RAM.
2. **Admit paging.** §1 SETTLED *"disk in traversal: zero"*, which forces full residency and is
   what caps this. The competing design streams compressed pages from SSD precisely so it does not
   have to hold the graph. That is a design decision we ruled out, **not a physical limit** — and
   at this point it is the only lever that reaches 3 B on 16 GB.

### Lever 1 validated for ACCURACY — the one that is ours (`tools/ablate_demotion.py`)

Lever 1 is 37.6% of all arcs, larger than every codec and ordering lever combined, and it was the
only one never tested for **recall**. A compression lever that quietly costs accuracy is worse than
no lever. Measured on the real KG against the 987 independently-judged labels:

| arm | nDCG@10 | R@20 | MRR |
|---|---|---|---|
| shipped (full graph) | 0.855 | 0.362 | 0.903 |
| **demoted** (topic-incident arcs removed) | **0.845** | **0.364** | **0.903** |

The −0.011 mean is the same size as the instrument's own reproduction error, so the mean cannot
decide it. Paired per query: **9 of 12 byte-identical, 2 better, 1 worse, sign test p = 1.000**.
The whole mean is one query (`stripe failed payments`, −0.136) whose evidence is genuinely reached
*through* a shared topic node. R@20 **rose**; MRR was **unchanged**.

⚠️ **THE TEST IS STRICTLY HARSHER THAN THE LEVER.** It DELETES those arcs; the actual lever *moves*
them to an L1 posting list, where the topic→members lookup is still available. So this is an upper
bound on the damage, and the real cost is at most this. **Verdict: take the 37.6%.** n=12 cannot
prove a small loss is absent — only that none is visible at this scale.

**Independent size check:** identifying the demoted set *structurally* (arcs incident to a
topic/umbrella node, from `meta.json` node types) gives **37.6%**, against the **36.1%** measured
by edge type on `kg_edges`. Two different methods, 1.5 points apart — the lever's size is real.

⚠️ **The benchmark now replays fully offline** — cached vectors, adjacency, BM25 index and labels —
so it needs no ArcadeDB, no LLM, and the main database stays stopped. It **refuses to report an
ablation whose baseline does not reproduce the shipped path** (`dense_only` reproduces to 0.000,
the two graph-bearing arms to within 0.011).

---

## 5. NOVELTY, RANKED BY DEFENSIBILITY

The measured prior on this programme's own novelty claims is poor — the hostile review killed most
of revision 1's flagship claims. The bar is "survives a prior-art search", not "feels new".

**Tier 1 — defensible, measured, no prior art located**
- **N1. ER false merges are compression-favourable and retrieval-catastrophic.** Hubs-first ordering
  *exploits* degree skew, so supernode corruption plausibly improves bits/edge while destroying
  traversal. No published work relates ER error to topology compressibility — **the field's implicit
  health monitor points the wrong way.** Cheap to test, and it produces a *negative result about a
  metric*, the most citable kind.
- **N2. The simple-graph/multigraph adjudication + type-set entropy column.** The choice moves
  resident memory by **1.78×**, and no capacity model in the reader set counted the label column at
  all. Measured: 36 type-sets, 2.831 bits/arc.

**Tier 2 — defensible only as a composition or a measurement**
- The whole-system assembly at 2×10⁹ on commodity hardware, with published numbers.
- The demotion insight (§4 lever 1).
- ~~Co-access ordering from the query log~~ — **already published**: SHP-2 (VLDB 2017) +
  recursive graph bisection (Dhulipala, KDD 2016). Still worth *building*; not worth claiming.

### The breakthrough hunt — outcome: zero, plus one refutation of our own flagship

Eight theory directions, two adversarial reviewers, and every one closed:

| direction | outcome |
|---|---|
| certified coverage / anytime-valid stopping | **REFUTED by arXiv:2607.21480** — see L3 |
| PPR as algebraic multigrid | **dead** — measured 9.6× the work; and damped PPR contracts at α independent of n, so AMG's motivating regime does not exist |
| LIMIT capacity composing across a hierarchy | **refuted by our own measurement**; the argument is also a known product-quantisation capacity result |
| co-access / learned layout | already published (SHP-2, Dhulipala) |
| evidence packs as submodular maximisation | dead — **Horel & Singer (NeurIPS 2016)**: past ε > n^(−1/2) approximate submodularity there is an exponential query-complexity lower bound, and our measured non-monotonicity is far past it. No multiplicative guarantee exists |
| per-query cost-based retrieval optimiser | inert — it predicts the architecture we already chose |
| why structure bounds where geometry fails | **explained, not novel** — see below |

**The asymmetry is finally explained, and it is ∀ versus ∃.** Metric pruning must certify that an
entire unvisited set contains nothing better — a **∀-statement** requiring separation, and
concentration in high dimensions destroys exactly that separation (our measured median cluster
radius 0.70–0.84 rad against a π/2 maximum *is* that destruction). Traversal needs only that **one**
monotone-improving path exists — an **∃-statement**, which concentration does not destroy. Plus
amortisation: **the kNN graph is itself precomputed metric search; the curse is paid once, offline.**
Illuminating, and someone else's.

**⚠️ Two corrections to how we have been quoting our own numbers.**
1. **ACL's flat 29,411 pushes is a mass-conservation identity on a *given* graph — a WORK bound, not
   a QUALITY bound.** It is silent on whether the right nodes are among those 29,411. I have been
   citing it as evidence of retrieval quality. It is not.
2. **Graphs do not generically escape the curse.** Diwan, Gou, Musco, Musco & Suel
   (arXiv:2405.18680, verified): a navigable graph with average degree O(√n log n) exists for *any*
   point set — but for **random** points in O(log n) dimensions, no navigable graph exists with
   average degree O(n^α) for α < ½, i.e. ~54,772/node at 3×10⁹ against our design degree ~64
   (**856×**). The lower bound is explicitly for *random* point sets and the paper does not address
   clustered data — so this is **an un-retired risk, not a refutation**: our flat push cost is
   attributable to a *community-structure property of our data that has never been measured as the
   corpus grows and heterogenises.* **New kill criterion in §11.**

**Tier 3 — dead; do not claim** *(six are our own ideas, killed by our own measurements)*
- Capture-recapture + conformal certified retrieval (C-RAG, TRAQ, TAR, IP&M 1982).
- "ACL frontier as scoping primitive" (database cracking 2007 + PPRGo 2020).
- **Exact top-k by geometric pruning** — refuted: 73–75% scanned at *every* dimension **[M]**.
- **"Fusion repairs an approximate leg"** — refuted: fused agreement tracks the dense leg's **[M]**.
- **Per-type id spaces compress a KG** — refuted: 25.99 → 36.81 bits/arc **[M]**.
- A distance/labeling oracle solves multi-hop — refuted (small-world diameter 3.6–7.7).
- **"Hierarchical embedding escapes the LIMIT ceiling"** — refuted, §L1 **[M]**.
- **"Relevance propagation is a multigrid problem"** — refuted, below **[M]**.
- **"Elias-Fano is only affordable at MLP ≥ 10"** — refuted, Stage 1 E4 **[M]**: interleaving buys
  ≤6% and saturates at 4 streams; decode is 0.08 ms per 3,000 arcs against a ~1 ms budget. The
  *contract* may survive on SSD-latency grounds, but **not on the reason the plan gave for it**.
- **"Reference/copy coding is the largest untested upside (est. −15%)"** — refuted, E1b **[M]**:
  **−2.5%**. A KG's intra-community adjacency overlap is real but far thinner than a web graph's,
  which is where BV earns that number.
- **"varint→ANS is worth −15%"** — refuted, E1b **[M]**: the *entire* best-code gain over varint is
  **−3.6%** on the full graph, and it narrows with N. ANS could only claw back the residual.

**The scoreboard on my own ideas is now 11 refuted.** Three of those refutations landed in Stage 1
alone, all against numbers this document previously asserted with confidence.

### The multigrid result — a closed direction, and why it stays closed

PPR is `π = α(I − (1−α)W)⁻¹s`, a linear system; graph coarsening is algebraic multigrid; AMG has
provable O(n) convergence. So: solve on the coarse pyramid, prolongate, smooth. Measured on our
real graph, recall@50 against exact power iteration, work counted in edge traversals:

| method | recall@50 | edge traversals |
|---|---|---|
| **ACL push ε=1e-5** | **0.885** | **302,293** |
| V-cycle, 5 smoothing steps | 0.883 | **2,907,942 (9.6×)** |
| V-cycle, no smoothing | 0.565 | 2,284,152 |

Same accuracy, **9.6× the work**. Two reasons, and the second closes the whole direction:

1. **PPR from a sparse seed set is a localised, high-frequency solution; multigrid accelerates
   low-frequency error.** Aggregation averages away exactly the locality that *is* the answer —
   which is why no-smoothing loses 44% of the ranking.
2. **ACL push is O(1/(αε)), independent of n. Nothing costing O(n) can beat something costing
   O(1) in n.** This is a general argument, not a property of our graph.

**Consequence for the programme: stop trying to make traversal faster.** It is already
corpus-independent and running at **4.4% of its own theoretical bound**. Remaining headroom is in
the encoder (§G3), the pack, and the write path (§G6) — not in the walk.

---

## 6. HARDWARE, DATA, DISK

| | |
|---|---|
| machine | 16 GB Mac, ~10 GB free RAM · **~12 GB disk total** |
| **Twitter-2010** (41.7 M / 1.5 B arcs) | **2.5 GB** — the gating test; social-shaped like our KG; published target **11.62 bits/arc** |
| ClueWeb09 (2 B / 8 B arcs) | 2.8 GB — proves the 2-billion claim |
| MS MARCO (8.8 M passages + qrels) | 3.0 GB text + 0.8 GB binary embeddings |
| HotpotQA / MuSiQue / 2Wiki / LongMemEval / BEAM | < 2 GB |
| **not on this machine** | Hyperlink2012 (78.6 GB) · MAG240M (202 GB) · any fp32 embedding set (25 GB) |

No GPU rental, no cloud, **no training**. Deterministic algorithms plus encoders we already have.

---

## 7. STAGE 0 — SHIPPED 2026-08-02. Outcome vs plan.

**Baseline first, and it was already red.** `verify_all` failed on `kg_edges indexed queries ==
traversal` before a line was changed — `kg_edges[to_node_id]` was an LSM index returning rows that
do not satisfy their own predicate (**658 vs a true 628**, ~5% false positives on the materialized
fast path). Rebuilt three indexes → **11/12 → 12/12**. Had this been found *after* Stage 0's edits
it would have looked like our regression. `tools/repair_indexes` had reported "no stale indexes"
throughout, because it probed the 6 most common values of a 22k-cardinality column; **a wider
sample does not fix that** (a 46-value stride was mutation-tested and still missed), so it now
probes exhaustively below 400 distinct values and reports **INCONCLUSIVE** above it. See §0bw.

| # | item | outcome |
|---|---|---|
| 1 | base64 vectors | ✅ **shipped** — 7,964 → 4,100 B/vector, exact round-trip, legacy JSON still decodes |
| 2 | depth 55 → 60 | ✅ **shipped** — the cap sat under our own measured LoCoMo optimum |
| 4 | `TOPIC_AFFINITY` | ✅ **shipped** as a *migration*, not a code fix — the live code was already clean (`--dry-run` writes nothing); **40,513 rows (36.5%) removed at ZERO retrieval change** (0.866 → 0.866) |
| 7 | fast lane | ✅ **shipped** — the dense matrix was rebuilt per query (~140 MB of allocation); cached on the KG object. **26.7 ms → 1.0 ms (27×)**, byte-identical over 15 trials |
| 5 | MiniCheck | ⚠️ **measured, deliberately NOT flipped** — see below |
| 3 | vector dedup | ⏭ **deferred to Stage 3** — verified real (24.1%, 33.5 MB today) but it is a `kg_nodes` schema migration |
| 6 | provenance repack | ⏭ **deferred to Stage 3** — verified real (**470 B/row** measured, `evidence_span` copies source text) but a `kg_edges` schema migration |
| 8 | Elias-Fano offsets | ⏭ **mis-filed** — there is no CSR artifact to put offsets on. It is Stage 3 by definition |
| — | bench mislabel | ✅ **fixed** — the arm named `shipped` was uniform RRF while production was named `weighted`; the report understated our own system by **9.3 nDCG** |

**Item 5 is the most useful negative result.** The plan claimed +8–12 balanced-accuracy points from
MiniCheck. Measured on *our* corpus (`tools/compare_grounding_models`, 300 real / 300 mismatched):

| model | AUC | bal-acc | optimal threshold |
|---|---|---|---|
| DeBERTa-v3-MNLI (current) | 0.9627 | 0.9333 | **0.313** |
| MiniCheck-DeBERTa-v3-Large | **0.9755** | **0.9500** | **0.026** |

**+1.7 points, not +8–12** — that figure is from LLM-AggreFact (summary-vs-document); §2.V scores a
short triple against short text, and our gate is already at AUC 0.96 with little headroom. And the
trap the measurement caught: MiniCheck's optimal threshold is **0.026 against our
`NLI_ENTAIL_KEEP=0.55`** — flipping the model while carrying the threshold would have rejected
nearly every true triple and silently collapsed the write path. Shipped the *enabling* change
(`_is_supported_label`, since hard-coding `"entailment"` makes any binary grounding model return
0.0 for every pair); left the default alone.

**Honest read of the plan itself: Stage 0 contained four genuine quick wins and four mis-filed
items** — three storage-format migrations that belong with the L0 artifact, and one that needed an
artifact that does not exist. Deferring 3 and 6 to Stage 3 avoids migrating the same data twice.

### Original Stage 0 list (for reference)

| # | change | win |
|---|---|---|
| 1 | cap `TOPIC_AFFINITY` fan-out on the **destination** side | **43.8% of `kg_edges` is redundant** — 44,006 rows over 4,200 pairs |
| 2 | `BRAIN_VECTOR_FORMAT` → base64 | flag exists; production is 100% on the lossy JSON path. 7,964 → 4,100 B/vector |
| 3 | Elias-Fano CSR offsets | **44.6%** of topology cost at degree 2.76 |
| 4 | ArcadeDB page size 64 KB → 8 KB | today: 64 KB transferred to use ~200 B |
| 5 | dedupe vectors | 24% are exact duplicates |
| 6 | DeBERTa-MNLI → MiniCheck | **+8–12 pts** balanced accuracy, same size and cost |
| 7 | repack provenance | 440 B/edge → ~12 B, lossless |
| 8 | fast lane → `kgstore`; collapse 3 fusion implementations into 1 | kills a full-corpus matmul per query |
| 9 | retrieval depth 30 → 60 | **+5 pts** measured on LoCoMo |

---

## 8. STAGE 1 — THE TEST DAY — **SHIPPED**

Run on **soc-LiveJournal1** (4.85 M nodes / 69.0 M arcs, SNAP) and on our own KG. Every gating
question is now answered by a measurement, and **three of the answers contradicted the plan**.

| # | experiment | tool | outcome |
|---|---|---|---|
| **E1** | does bits/arc grow with N? | `measure_topology_scaling` · `stage1_complete` | **YES: +0.96/doubling** with density pinned to 14.00 arcs/node → **27.4 bpa at 2×10⁹**. An earlier, only partially density-matched run said +0.83 and was optimistic |
| **E1b** | how much is the *encoder* costing us? | `measure_codecs` | **ζ₄ is best** of {varint, γ, δ, ζ₂, ζ₃, ζ₄}: −5.5% at 320 k, −3.6% on the full graph. **Reference/copy coding is worth only −2.5%**, not the −15% assumed |
| **E2** | does reordering pay? | `bisect_bp` | **−22.3% / −20.7% / −21.8% / −22.1%** at 100 k / 320 k / 1 M / **the full 4.85 M-node graph** (16.25 → 12.66), vs a published −26.6% whose encoder also carries the reference coding E1b measured separately at −2.5%. My first implementation was **worse than natural order** — see below |
| **E3** | does demotion cost recall? | `ablate_demotion` | **No detectable cost.** 9 of 12 queries byte-identical, sign test p = 1.000, R@20 rose, MRR unchanged. Set size confirmed structurally at **37.6%** |
| **E4** | what is the real decode rate, and does MLP help? | `zeta_codec.c` · `measure_decode` | Round trip **byte-identical** over 3 M real gaps. **Interleaving buys ≤6% and saturates at S=4** — the MLP ≥ 10 justification is refuted |
| **B** | is ACL push flat as the corpus grows? | `stage1_complete` | **YES, at 16× scale.** 3,520 → 3,742 → 3,291 pushes while touched% collapses **17.95% → 5.93% → 1.71%** |
| **C** | is there structure for bisection to exploit? | `stage1_complete` | **YES** — 80.5% of edges stay inside communities, median conductance 0.379. The pre-registered kill criterion did **not** fire |
| **★** | **does retrieval survive compression?** | `build_l0` | **the capstone — below** |

### The capstone: retrieve THROUGH the compressed artifact

Every experiment above validates one piece in isolation. This builds the real thing on our own KG —
adjacency → bisection ordering → per-list ζ₄ bitstream + offsets → decode → retrieve:

| ordering | bytes | bits/arc | vs raw CSR |
|---|---|---|---|
| natural | 267,630 | 12.63 | 2.04× |
| **bisection** | **233,517** | **10.26** | **2.34×** |
| raw CSR (int32) | 545,856 | 38.00 | 1.00× |

**Round trip: 21,541 / 21,541 lists identical.**

| source of adjacency | nDCG@10 | R@20 | MRR | ms/query |
|---|---|---|---|---|
| scipy CSR (uncompressed) | 0.8552 | 0.362 | 0.903 | 7.9 |
| **ζ₄ + bisection** | **0.8552** | **0.362** | **0.903** | **8.0** |

Compression here is lossless **by construction** — the same adjacency, re-encoded — so identical
rankings are the **pass condition**, not a nice-to-have. Any drift means an encoding, ordering or
offset bug, and a *near*-miss is the dangerous result; the harness refuses to run retrieval if the
round trip fails. Two bugs were caught this way, both of which returned **plausible** answers: a
`_blit` carry writing one byte past the bit span, and pairing each decoded neighbour with someone
else's weight because the decoded list is sorted by *new* id while the CSR row is in *original*
order.

⚠️ **NOT DONE, and named rather than buried:** the 2×10⁹ topology run itself (ClueWeb09) and the
MS MARCO accuracy arm. Everything above is measured on 69 M arcs and extrapolated to 2×10⁹ through
the E1 slope, which is the single largest remaining source of error in this document.
⚠️ **Absolute timings from this session are unreliable** — load average hit **21 on 10 cores** and
the same decoder measured 69.4 then 36.8 M arcs/s. Ratios measured within one run are sound; the
wall-clock figures are not. *(Fourth time this repo has been bitten by this.)*

---

## 9. STAGES 2–8 — THE BUILD

| # | stage | my sessions | compute |
|---|---|---|---|
| 2 | **Fix the instruments** — remove the `probe.py` floor · independent third net · TAR sampled estimator · fix recall-within-pool | 1–2 | minutes |
| 3 | **L0 storage engine** — CSR artifact (u32 ordinals, MPH, Elias-Fano offsets, type-set column, bisection order) + reader | **4–6** | hours/build |
| **3b** | **Efficiency programme (§4)** — reference encoding · ANS · PEF · demotion · co-access ordering | **3–4** | hours/build |
| 4 | **L1 routing pyramid** — hierarchy · MRL-64 centroids · beam 3 + boundary replication · RaBitQ postings | 3–4 | hours |
| 5 | **L2 traversal** — ACL push on the artifact · MLP ≥ 10 · asymmetric hub caps · fan-discounted weights | 2–3 | minutes |
| 6 | **L3 answer pack** — saturating sweep · position-aware packing · undroppable contradictions · coverage line | 1–2 | minutes |
| 7 | **Validation** — ClueWeb09 2 B topology · MS MARCO accuracy at 8.8 M | 1 | ~4 h |
| 8 | **LIKELY upgrades** — independent BM25 leg + weight re-sweep · supersession index · certificate | 3–4 | ~3 h |

**With testing: ~20–29 sessions ≈ 4–6 weeks.**
**Build only: ~16–23 sessions ≈ 3–5 weeks.**

Skipping tests saves about **one week** and costs the ability to claim any number. A compressed CSR
reader fails **silently** — an off-by-one in bit unpacking returns a plausible wrong neighbour list
with no error anywhere. **Cheapest guard: decode the artifact and assert set-equality with the
source edge list, every node.** Minutes to write, seconds to run, kills the whole bug class.

---

## 10. EXPECTED PERFORMANCE

| | **DEFINITELY** | **LIKELY (target)** | **STRETCH** | **IMPOSSIBLE** |
|---|---|---|---|---|
| nodes | 2.0 B **[D]** | 2.0 B | **3.0 B after §4** | 3 B resident in 16 GB *without* §4 |
| RAM | 8–9 GB (holds at 17 b/arc) | **7.5 GB** | **5.96 GB @2B / 8.93 GB @3B** | < 5 GB |
| NVMe payload | 3.09 TB | 2.2 TB | 1.5 TB | < 1 TB fp32 |
| L1 routing | 10–20 µs **[D]** | 10 µs | < 10 µs | — |
| L2 push | 1.4–2.2 ms **[D]** | 1.2 ms | < 1 ms | — |
| L3 pack | 0.5–1.0 ms | 0.5 ms | 0.3 ms | — |
| **retrieval total** | **2.0–4.0 ms** | **< 3 ms** | **< 2 ms** | sub-ms |
| query encoder | **24.0 ms [M]** | ~14 ms distilled | < 10 ms | 0 |
| **end-to-end** | **~27 ms [M+D]** | **< 20 ms** | < 15 ms | < 10 ms at 768-d |
| **nDCG@10** | **0.71–0.80 [E]** | **0.80–0.85** | 0.85 | > 0.85 — unmeasurable by anyone |
| routing recall@10 | **0.887 [M]** | 0.91 | 0.94 | 1.00 |
| loss vs exact | **−16.2% floor [D]** | −10% | −5% | zero — **[M]** fusion doesn't repair it |
| coverage | reported estimate | **honest certificate** | per-query | per-query *certified* — open research |
| topology validated | 41.7 M | **2.0 B** | 3.5 B | — |
| accuracy validated | 22.6 k | **8.8 M** | + BEIR | 2 B — benchmark doesn't exist |
| index build | 8.5 d / 10 GPUs | 4 d | 2 d | LLM-per-node: 320 pipeline-years |
| index cost | $2.6 k–14.4 k **[D]** | $2.6 k | $1.5 k | — |

**Accuracy derivation, checkable:**
```
0.846 [M, pooled qrels] × 0.887 [M, routing recall] × 0.945 [M, fused/dense R@20] = 0.709
```
The 0.71 floor charges **zero** for quantisation, hub caps, ε-truncation, ER error, staleness or
drift. LIKELY reaches 0.80–0.85 because a genuinely independent BM25 leg breaks the 0.945 term —
that term exists *because* our current lexical leg is not independent.

### Benchmarks
At these sizes the engine runs in **exact mode**, so the −16.2% loss does **not** apply.

| | now **[M]** | after LIKELY **[D]** | confidence |
|---|---|---|---|
| LongMemEval-S R@15 | **98.8%** | 99.0–99.5% | high — at ceiling, no room |
| LongBench v2 | **61.7%** | 62–66% | **low** — n=60, ±12 pt CI |
| BEAM-1M recall | **66.5%** | ~70% | medium |
| **BEAM-1M judged** | **52.4%** | **58–64%** | medium |
| LoCoMo @60 | **85%** | 85–88% | low — 6.4% corrupted labels |

BEAM moves because the supersession index attacks the two abilities owning the 14-point
recall→judged gap: knowledge_update (81.8% recall → 41.7% judged) and contradiction_resolution
(58.9% → 16.7%). Both are **answering** failures, not retrieval failures.
⚠️ Judged scores carry **±6 pp run-to-run variance** **[M]**. Any claim needs a paired test on
identical items, never a before/after.

---

## 11. KILL CRITERIA — pre-registered

| if | then |
|---|---|
| **encoder ≥ 50 ms on a quiet box** | stop all traversal micro-optimisation; retrieval is ≤8% of the budget. Reallocate to encoder distillation |
| **bits/arc > 17 after reordering** | 2 B does not fit 10 GB. Re-target to 1.3 B or raise the RAM floor |
| **removing the `_chapman` floor makes coverage exceed 1.0** | capture-recapture is structurally wrong for our dependence regime. Go straight to the TAR sampled estimator |
| **conductance profile is flat** | no exploitable community structure; skip recursive bisection, bank the time |
| **page-hit rate implies > 8,000 page reads/query** | paging is not viable; topology must be fully resident |
| **EF decode > 4 ms even at MLP ≥ 10** | Elias-Fano is a net loss; revert to a sampled directory and accept +10.3 bits/arc |
| **ER cannot be made sub-quadratic without blocking-quality loss** | the 10⁷ corpus is unbuildable on this hardware. Descope to 10⁶ and **state the ceiling** — do not quietly extend |
| **injected false merges improve bits/edge while degrading nDCG** | **confirms N1.** Ban bits/edge as a health metric; ship conductance + degree-tail monitoring |
| **artifact decode ≠ source adjacency, any node** | stop everything. Silent corruption |
| **push touched-node count grows faster than ~N^0.65 as the corpus heterogenises** | the community-structure property the whole traversal budget rests on is eroding. Diwan et al.'s Ω(n^(1/2−δ)) worst case starts to bind; re-cost L2 before building further |
| **sufficiency and human judgment disagree on >20% of packs** | answer-sufficiency is not a usable substitute objective; we have no certifiable quality claim at all and must say so |

---

## 12. STILL UNMEASURED

1. ~~query encoder latency~~ — **MEASURED 24.0 ms**; end-to-end ~27 ms. The remaining question is
   whether it can be distilled, since it is now 89% of the budget and MRL truncation does NOT help
   (the cost is the transformer, not the output dimension)
2. **bits/arc on a real graph** — one day; moves capacity from 1.3 B to 2.0 B
3. **page-hit rate under community ordering** — 104 pages/query if clustered, 81,174 if not (**780× spread**)
4. **reference-encoding and ANS gains** — the two least-verified numbers in §4
5. **MRL-64 truncation delta on our corpus** — advertised −1.9% hides −7.7% retrieval-specific
6. **leg dependence (p₂₁ vs p₂₂)** — the load-bearing premise of the coverage redesign
7. **supersession fraction f on real claim-slot history** — spans 12.6–48.5 GB of resident cost

Items 1 and 2 are Stage 1. **Nothing in the build depends on knowing them first, provided bits/arc
is a runtime parameter and not a hard-coded assumption.**

---

## 13. START HERE

**Stage 0, then hour zero of Stage 1.** One session removes 43.8% of the edge table. Ten minutes of
measurement tells you whether the next month belongs in traversal or in the encoder.
