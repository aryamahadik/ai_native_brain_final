# CARTOGRAPH — Revised Master Plan
## The Vernais Retrieval Engine at 3×10⁹ nodes

**Status:** revision 2, post-review. Supersedes the pre-review architecture sketch.
**Inputs:** 30 reader chapters, 8 syntheses, 4 hostile reviews, plus 11 new measurements taken
against the live `atmos_kg` graph during this revision (§0.1).
**Author position:** chief architect. Where a reader, a synthesis and an attack disagree, this
document adjudicates and says on what evidence.

---

## 0. Adjudications made by measurement during this revision

Four chapters, two syntheses and two attacks are built on a topology constant that nobody defined.
Rather than pick a side, I re-measured the live graph. Every number in this section is a fresh
measurement taken this session against `atmos_kg` via the ArcadeDB HTTP API, and every one of them
changes a downstream conclusion.

### 0.1 The measurements

| # | Quantity | Value | Method |
|---|---|---|---|
| M1 | `kg_edges` rows | 111,047 | `SELECT count(*)` |
| M2 | `kg_nodes` | 22,607 | `SELECT count(*)` |
| M3 | **distinct `(from,to)` pairs** | **62,383** | in-memory dedup of all rows |
| M4 | distinct `(from,to,type)` triples | 70,534 | in-memory dedup |
| M5 | d̄ multigraph (M1/M2) | **4.9121** | arithmetic |
| M6 | **d̄ simple graph (M3/M2)** | **2.7595** | arithmetic |
| M7 | types per distinct pair | 1.780 | M1/M3 |
| M8 | distinct type-**sets** over pairs | 36 | frozenset histogram |
| M9 | **entropy of the type-set column** | **2.831 bits/arc** | Shannon over the 36-set histogram |
| M10 | reciprocal pairs (both directions present) | **8** of 62,383 | set membership test |
| M11 | TOPIC_AFFINITY rows → distinct pairs | 44,006 → **4,200** (10.48×) | per-type dedup |

Degree distributions, after deduplicating to distinct pairs:

| direction | max | p99.9 | p99 | p90 | median | non-empty rows |
|---|---|---|---|---|---|---|
| OUT | **75** | 49 | 18 | 5 | 2 | 22,561 |
| IN  | **2,863** | 324 | 76 | 5 | 1 | 13,956 |

Gap-coded neighbour-list cost, Elias-gamma (a deliberately crude upper bound, no interpolative or
PEF coding), over distinct pairs:

| ordering | forward | reverse |
|---|---|---|
| natural id | 22.45 bits/arc | 16.48 bits/arc |
| hubs-first | **14.46 bits/arc** | **14.53 bits/arc** |

### 0.2 What these settle

**A1 — The 2.76 / 4.912 war is over, and both sides were partly wrong.**
`62,383 / 22,607 = 2.7595`. The synthesis constant **2.76 is the simple-graph degree** — distinct
`(from,to)` pairs per node — and it is *correct*, it was simply never labelled. The build attack's
**4.912 is the labelled-multigraph row degree**, also correct, of a different object. The build
attack's proposed reconciliation (that 2.76 is the graph with TOPIC_AFFINITY excluded, giving
2.965) is **wrong** — 2.965 is a coincidental near-miss, and the exact provenance is M3.

**A2 — The build attack's headline collapses.** Its central claim is that the 24 GB rung "fails
outright" at d̄=4.912. But **90.5% of TOPIC_AFFINITY rows are duplicates of the same 4,200 pairs**
(M11: 44,006 rows, 10.48× duplication; every other edge type is 1.00–1.04×). The multigraph degree
is inflated by ~40,000 redundant rows, which are a write-path defect, not structure. A CSR stores
adjacency, so the correct constant for every capacity calculation is **2.7595**. The attack is
nonetheless right that this was undefined and load-bearing, and its demand for a committed
`tools/measure_topology.py` is adopted.

**A3 — Nobody counted the type payload, and it is not free.** A simple-graph CSR loses the edge
label. Restoring it costs **2.831 bits/arc** (M9) with an optimal dictionary code over 36 observed
type-sets — not the 17 bits a naive per-type bitmask would cost, and not the zero bits every
capacity model in the reader set assumed. At 3×10⁹ nodes this is **2.9 GB of resident memory that
no chapter budgeted**.

**A4 — The reverse-CSR compression question is answered: it is symmetric.** A named open problem
("this single unmeasured number decides whether 3e9 bidirectional needs 36 GB or 45 GB") resolves
to **+0.5%**: 14.53 vs 14.46 bits/arc under hubs-first ordering. The synthesis worry that a skewed
in-degree makes the reverse graph *more* expensive is backwards — skew helps gap coding, and under
natural ordering the reverse graph is 27% *cheaper*. Bidirectional costs **2.00×**, not 2.2–2.5×.

**A5 — But bidirectional cannot be avoided by symmetry.** Only **8 of 62,383 pairs are reciprocal**
(M10). The graph is essentially antisymmetric, so a reverse CSR is almost entirely new information.
There is no "store it once, walk it both ways" shortcut.

**A6 — The hub problem is on the IN side, and every hub cap in the design is aimed at the wrong
side.** Deduped out-degree maxes at **75**; in-degree maxes at **2,863** — 38× more skewed. Median
in-degree is 1, median out-degree is 2. The accuracy attack's finding that five independent
truncations all cut at the same structural point is correct, and it is sharper than the attack
states: they all cut *inbound* concentration, which is where the cross-integration glue lives.
Hub caps must be **asymmetric** and parameterised separately per direction.

### 0.3 The corrected capacity model

Per-arc resident cost, forward direction:

```
gap-coded adjacency      13.60 bits   (our session measurement, community+hubs order)
Elias-Fano offsets        1.26 bits   (naive u32/node ÷ 2.7595 = 11.59; EF removes 10.33)
type-set dictionary       2.831 bits  (M9 — NEW, previously uncounted)
                         ─────────
                         17.69 bits/arc
```

The EF line reconciles exactly with two independent session measurements — "EF removes 10.3
bits/edge" (11.59 − 1.26 = 10.33 ✓) and "44.6% of topology cost is the offset array"
(11.59/25.19 = 46.0% ✓). **That cross-check is only consistent at d̄ = 2.7595**, which is
independent confirmation of A1 and retires the storage synthesis's worry that the 26 GB / 28.4 GB
figures were unsourced placeholders — they were correct-for-bidirectional, mislabelled.

```
bytes/node = (2.7595 × 17.69 × D + 3.0 MPH) / 8 + 0.6 centroids     D ∈ {1 forward, 2 bidirectional}
           = 7.08 B/node  forward-only
           = 13.18 B/node bidirectional
```

**N\*(RAM) = RAM / bytes-per-node** (centroids fold in linearly at 64 B per ~107 nodes):

| RAM | forward-only | bidirectional |
|---|---|---|
| 24 GB | **3.39e9** ✅ | 1.82e9 ❌ |
| 32 GB | 4.52e9 ✅ | 2.43e9 ❌ |
| 40 GB | 5.65e9 ✅ | **3.03e9** ✅ |
| 64 GB | 9.04e9 ✅ | 4.86e9 ✅ |

**At 3×10⁹ nodes: 21.2 GB forward-only, 39.5 GB bidirectional.**

The verdict is narrower than either camp claimed. Forward-only **fits the 24 GB floor with a 1.13×
margin** — real, but tight enough that it is a *provisioning decision, not a comfort*. Bidirectional
**does not fit 24 or 32 GB and needs the 40 GB rung**, which independently reproduces the hardware
synthesis's ≥40 GB conclusion from a completely different constant. Two disjoint derivations landing
on the same rung is the strongest capacity evidence in the programme.

---

## 1. WHERE THE CURRENT PLAN FALLS SHORT

Ranked by severity — severity meaning *how much of the plan stops being true if the finding holds*.

### G1 — CRITICAL — "No accuracy loss" is both false and, with today's instruments, unfalsifiable

Two of our **own** measurements compound to a −16.2% floor before charging anything for
quantisation, hub caps, ε-truncation, ER error, staleness or drift:
`0.887 (routing recall@10, beam≥3) × 0.397/0.420 (fused vs dense-only R@20) = 0.8384`.

Worse is the instrument. Both code-level claims in the accuracy attack are **confirmed verbatim**:

- `tools/bench_retrieval.py:29` — *"Recall here is recall-within-pool"*. A relevant document no
  arm surfaced "counts against nobody". Every CARTOGRAPH approximation (routing, quantisation, hub
  caps) acts on the **substrate all three legs draw from**, so its loss is exactly the loss shared
  by all arms — precisely the loss this harness cannot see.
- `brain/read/agentic/probe.py:245` — `return max(est, float(max(n1, n2)))`. Under perfect
  dependence between two nets, Chapman collapses and the floor returns `n`, so
  `estimated_recall = held/n ≈ 100%`. **The coverage certificate is inverted: maximum retriever
  dependence produces maximum reported confidence.**

**Breaks:** the target statement, the benchmark, and the coverage certificate simultaneously. Nothing
in the accuracy programme can be trusted until the instrument is fixed first.

### G2 — CRITICAL — The objective is wrong, so optimising it harder is negative work

Our own LoCoMo depth sweep: 30→80%, **60→85%**, 90→83%, 120→82%, full-context→82%. The
zero-retrieval-loss configuration is **three points worse** than the lossy one we ship. Separately,
at 3×10⁹ the shared-base relevant population extrapolates to 29.1M–140.1M per query, putting
recall@60 at 4.3e-7 regardless of retriever quality.

**Breaks:** "no accuracy loss" as a *goal*, not merely as a claim. The correct objective is
answer-sufficiency@k, and the correct scope for a recall-shaped metric is the tenant namespace
(9,680–46,700 relevant, and **flat in total corpus size**), never the shared base.

### G3 — CRITICAL — The query encoder is unmeasured and plausibly dominates everything

The only figure anywhere in the programme is **97 ms, on a loaded machine**; the physics attack's
compute-bound estimate is 13.7 ms. Engineered retrieval totals 2–4 ms. If the encoder is 97 ms it
is **96% of the budget** and every traversal optimisation in this plan is optimising 3% of the
problem.

**Breaks:** all latency headroom claims, and the priority order of the entire engineering programme.
This is a 0.5 engineer-day measurement that has never been taken.

### G4 — CRITICAL — MiniCheck in-band cannot coexist with sub-100 ms

MiniCheck-Flan-T5-Large is 770M parameters (Tang, Laban & Durrett, EMNLP 2024, arXiv:2404.10774).
Over 60 units on 8 CPU cores the physics attack derives ~4,200 ms — **42× the entire budget**.

**Breaks:** the simultaneous satisfaction of the latency target and the L3 grounding gate. One of
them must move; the plan currently asserts both.

### G5 — HIGH — Bidirectional connection queries do not fit the stated hardware

§0.3: 39.5 GB needed, and A5 proves it cannot be recovered from symmetry. The plan states L2 does
bidirectional meet-in-the-middle for connection queries and simultaneously states a 24–64 GB
envelope with a 24 GB floor.

**Breaks:** either the 24/32 GB rungs or the connection-query feature. This is a product decision
that has been silently deferred.

### G6 — HIGH — The write path has no scale mechanism and a live quadratic

`brain/stage2_er.py::_VecIndex.best()` is a full linear scan per mention with an `np.vstack` churn
on append — O(E²) memcpy across a build that mints entities continuously. The four "argued to 3e9
by mechanism" arguments (ACL n-independence, roofline, BBHash constant, LIMIT capacity) are **all
read-path arguments**. Entity resolution has no such argument and the actual mechanism is
adversarial to scale: LargeEA's last measured point is 1.88e6 entities — **1,596× short** — with
Hits@1 already falling 83.9 → 52.8 over a decade of benchmarks.

**Breaks:** the ability to build the corpus at all, which gates ~60% of the experiment programme.

### G7 — HIGH — ER false merges corrupt four numbers we already trust, and the monitor is inverted

A false merge fuses two entities into a supernode. Hubs-first ordering **exploits** degree skew, so
a supernode-corrupted graph will plausibly compress *better*. **bits/edge may improve as the graph
degrades.** It silently poisons 13.60 bits/edge, the ACL 29,411-push flatness, the conductance
profile and nDCG@10 0.846. Our entire evidence base for the 0.88 merge threshold is five hand-picked
cosine pairs; 3e9 nodes requires a per-pair false-positive rate below ~2e-7 — a seven-order
extrapolation from n=5.

**Breaks:** the trustworthiness of the compression metric as a health signal, and one false merge
can *delete* a correct entity from retrieval.

### G8 — HIGH — Most of the novelty claims are already published

The flagship claim ("capture-recapture + conformal risk control, combined in no published work") is
dead three times over: **C-RAG** (Kang et al., ICML 2024, arXiv:2402.03181), **TRAQ** (NAACL 2024,
self-described "first end-to-end statistical correctness guarantee for RAG"), and capture-recapture
for relevant-population estimation dating to *Information Processing & Management* 1982. An entire
subfield — **technology-assisted review** (Lewis/Yang/Frieder, CIKM 2021, measured on 685,592
documents) — has certified retrieval stopping under court-admissibility standards for a decade, with
a **sampled Horvitz-Thompson estimator that does not suffer the retriever-dependence bias we already
know ours has**. The "ACL frontier as scoping primitive" is database cracking (2007) plus PPRGo
(2020). The "no cheap drift alarm exists" claim, asserted in four chapters, is false.

**Breaks:** the dissertation's contribution claim. It does *not* break the engineering.

### G9 — MEDIUM — LIMIT's fan-out rule is being applied to the wrong quantity

The rule caps **siblings** per level; routing capacity is about **descendants**. Under the sibling
reading all four pyramid levels pass; under the descendant reading three of four fail, the root by
2,097,359×. Our own measured 11.3% recall loss is consistent with the descendant reading being the
operative one.

**Breaks:** the pyramid's level count and dimensionality, in opposite directions depending on which
reading is right. Unresolved and cheap to resolve.

### G10 — MEDIUM — One box is budgeted for two mutually exclusive jobs

The plan defines a "quiet dedicated bench box" that gates all timing work, then schedules 39–64
machine-days of model-saturating corpus construction on it. The corrected build arithmetic is 7–8×
above the readers' own estimates.

**Breaks:** the schedule, silently, because both jobs look funded.

### G11 — MEDIUM — Type-partitioned CSR is settled but the *reason* was wrong

The session measured per-edge-type CSR as worse (25.99 → 36.81 bits/edge) and attributed it to each
fragment paying a full offset array at per-(source,type) degree ~1. M7 gives the sharper reason:
there are only **1.780 types per pair**, so type-partitioning shatters a 2.76-degree adjacency into
~17 fragments of degree ≈0.16. The conclusion stands; the mechanism is now quantified.

### G12 — LOW-but-embarrassing — 43.8% of `kg_edges` rows are redundant

M1 vs M4: 111,047 rows, 70,534 distinct triples, and TOPIC_AFFINITY alone at 10.48× duplication.
This is a live write-path defect inflating every graph statistic we quote.

---

## 2. THE REVISED ARCHITECTURE

### L0 — Immutable topology artifact

| Parameter | Value | Status |
|---|---|---|
| Graph model | **simple graph** over distinct `(from,to)` pairs + type-set column | **SETTLED** (M3, A1) |
| d̄ | **2.7595** | **MEASURED** (M6) |
| Adjacency coding | gap-coded, hubs-first + community order | MEASURED 13.60 b/arc |
| Offsets | **Elias-Fano**, 1.26 b/arc | SETTLED — stop pursuing offset-side compression (≤1.29 b/arc remains vs 4.4 on the ordering side) |
| Type column | **36-set dictionary, 2.831 b/arc** | **MEASURED** (M8/M9) — new line item |
| Ordinals | u32 (3e9 < 2³²) | SETTLED |
| Node→ordinal | BBHash MPH, 3 b/key | SETTLED |
| Reverse CSR | **NVMe by default**, RAM only at the 40 GB rung | **OPEN** — gated on E2 |
| Resident @3e9 | **21.2 GB fwd / 39.5 GB bidir** | DERIVED from measured constants |
| Access | `MAP_POPULATE` + `mlock` + 1 GB hugepages | SETTLED — L0 is never evicted so CIDR'22 does not bind |
| Publication | one epoch = one MPH generation = one `rename(2)` | SETTLED |

**Changed from revision 1.** (a) The graph model is now explicitly the *simple* graph — this is the
single largest correction in the document and it is what makes 24 GB viable. (b) A type-set column
is added as a first-class resident structure. (c) Deduplication moves into the build as a
correctness step, not a cleanup. (d) `neighbours()` is **batched by contract** — a one-node-at-a-time
API structurally cannot reach MLP 10 and pays 13.9 ms instead of 1.4 ms per query, so the scalar
form is not offered at all.

**Open:** whether TOPIC_AFFINITY (4,200 pairs, 6.7%) belongs in L0 at all, or whether it is the L1
pyramid stored twice. HAS_TOPIC + ENTITY_TOPIC + TOPIC_AFFINITY are 36.1% of arcs and are all
"which cluster does this node belong to, with what score" — which is what an L1 posting list *is*.
Demoting them removes ~36% of resident arcs. Gated on E3.

### L1 — Routing pyramid

| Parameter | Value | Status |
|---|---|---|
| Centroids | MRL-64 int8, ~1.8 GB @3e9 | SETTLED |
| Beam | **M ≥ 3**, with boundary replication | SETTLED — the 25–32 point cliff |
| Levels | 4, **under challenge** by a 2-level MRL-96 alternative | **OPEN** — E5 |
| Fan-out rule | LIMIT crit-n at centroid dim (1,430@64 / 4,129@96 / 9,117@128) | **OPEN** — sibling vs descendant reading, E4 |
| Tenancy | **strictly per-namespace**, never pooled | SETTLED — pooling is an ACORN-mechanism timing side channel |
| Leaf postings | Extended RaBitQ, B under test | **OPEN** — E6 |

**Changed.** Boundary replication is promoted from an implementation detail to *the* lever for
pyramid recall loss, because the loss is beam-recoverable and therefore navigability-bound, not
capacity-bound. Dimensionality and level count are demoted to second-order.

### L2 — Bounded traversal

| Parameter | Value | Status |
|---|---|---|
| Algorithm | ACL local push over the resident forward CSR | SETTLED |
| Frontier size | 29,411 pushes measured flat across 11× growth → ~81k @3e9 | MEASURED / EXTRAPOLATED |
| Batching | **wave-batched, MLP ≥ 10** | **CORRECTNESS REQUIREMENT, not an optimisation** |
| Hub caps | **asymmetric: separate in-side and out-side parameters** | **CHANGED** — A6 |
| Parallelism | chunked `parallel_for` + atomic chunk index, 64 B padded counters | SETTLED — not work-stealing |
| Disk in traversal | **zero** | SETTLED |

**Changed.** (a) Hub caps become directional. Deduped in-degree maxes at 2,863 against out-degree 75
(A6), so a single symmetric cap is either far too loose outbound or far too tight inbound. (b) MLP ≥ 10
is documented as an **L0 correctness contract**: Elias-Fano's 10.3 bits/arc saving is only affordable
at that concurrency, so anyone who later "simplifies" the push to a serial walk converts the
programme's largest compression win into a ~14 ms latency regression. This is written into the L0
API rather than left as advice.

**Honest caveat carried forward:** ACL's error guarantee is vacuous precisely at hubs, and hub
*capping* is not covered by it at all — capping modifies the graph, so the output is an accurate PPR
of a *different* graph, with error against the true graph unbounded by any ε. We ship it anyway; we
do not claim it is bounded.

### L3 — Evidence pack

| Parameter | Value | Status |
|---|---|---|
| Depth | **60** | MEASURED optimum (85% vs 82% at full context) |
| Drop unit | whole units at `fact_group_id` | PROPOSED — E8 |
| Compression | **unit-dropping only**, budget ~2×, never token-level | SETTLED by contract |
| Ordering | position-aware, highest-confidence first | SETTLED |
| Contradictions | **undroppable** — a pre-compression hard constraint | **CHANGED** — `verify.py` already emits the signal and nothing consumes it |
| Grounding gate | MiniCheck **out of the online path** | **CHANGED** — G4 |
| Coverage | Chao's f₁²/(2f₂) as a **ceiling**; TAR-style sampled estimator as the certificate | **CHANGED** — G1, G8 |

**Changed, and this is the most consequential redesign in the document.** The coverage certificate is
rebuilt on three findings: (1) `_chapman`'s `max()` floor inverts it under dependence; (2) our graph
leg is a deterministic function of the dense leg's hits, so the three-list estimator is a two-list
estimator wearing a third list; (3) technology-assisted review already solved this with a **sampled**
estimator that does not exploit retriever agreement at all. We adopt the TAR estimator as the
certificate and demote capture-recapture to a **direction-certified alarm**: it may raise a THIN
verdict and continue a sweep, it may **never** authorise a stop. A population *lower* bound yields a
coverage *upper* bound, and only that direction is sound.

MiniCheck moves to an asynchronous audit lane sampling a fraction of traffic, plus an optional
user-initiated "verify this" path. In-band we keep the closed-vocabulary citation check and the
conflict gate, both of which are deterministic and free.

### L4 — Tenancy, delta, maintenance

| Parameter | Value | Status |
|---|---|---|
| Isolation | namespace-per-tenant; base+extent handle bound once at request entry | SETTLED |
| Base | immutable, one delta level | SETTLED |
| Delta index | SPFresh/LIRE local rebalancing | SETTLED — reject FreshDiskANN-shaped full merges |
| Tombstones | **roaring bitmap over base ordinals** | CHANGED — inherits community locality, stays LLC-resident; replaces the proposed Bloom/Ribbon filter |
| Payload | one 4 KB sector per record, arithmetic extent map | SETTLED |
| Rerank vector | Extended RaBitQ B=7 replacing full precision | **OPEN** — E6, decides ~$2.5k/month and the entire Vec2Text surface |
| Promotion gate | canary panel + PPI; refuse if 95% CI excludes incumbent | SETTLED |

**Unresolved and flagged, not hidden:** atomic per-subject DEK destruction spanning an immutable base
and a mutable delta simultaneously. This is a genuine open consistency problem with a regulatory
deadline attached, and no chapter resolved it. It is scheduled as a design spike, not an experiment.

**Security note that changes a design default:** the unified base with namespaces *inside* removes the
incidental tenant protection the current system gets from per-workspace databases. If entity
resolution runs across the unified base, identical canonical keys merge across tenants, creating a
cross-tenant edge **below** the index partition. **ER must therefore run strictly per-namespace**, and
that is now a hard architectural constraint rather than a tuning choice.

---

## 3. WHAT IS GENUINELY NOVEL

Ranked by defensibility. The measured prior on this programme's own novelty claims is poor — the
novelty attack killed most of revision 1's flagship claims — so the bar here is "what survives a
hostile prior-art search", not "what feels new".

### Tier 1 — Defensible, measured, no prior art located

**N1. ER false merges are compression-favourable and retrieval-catastrophic.**
Hubs-first ordering exploits degree skew, so supernode corruption plausibly *improves* bits/edge
while destroying traversal quality. No published work relates ER error rate to topology
compressibility. The field's implicit health monitor is therefore pointed the wrong way. Cheap to
test (inject a false-merge rate, measure conductance / degree tail / bits/edge / nDCG jointly),
genuinely novel, and it produces a *negative result about a metric*, which is the most citable kind.
**Constraint:** none located.

**N2. The simple-graph / multigraph adjudication and the type-set entropy column.**
A KG CSR must choose between multigraph arcs and a simple graph plus a label column, and the choice
moves resident memory by 1.78×. The measured answer — 36 type-sets, 2.831 bits/arc entropy — makes
the simple-graph form strictly dominant, and no capacity model in the reader set counted the label
column at all. Modest but solid, and it is the finding that makes the 24 GB rung viable.
**Constraint:** WebGraph-family work encodes labels, but not with this measurement on a KG.

**N3. Forward/reverse gap-coding symmetry on a hub-forming KG.**
Named as an open question by two syntheses with a stated 36-vs-45 GB consequence; measured here at
+0.5% under hubs-first, and *negative* (reverse cheaper) under natural ordering. Plus M10: 8
reciprocal pairs in 62,383, so the reverse graph is near-disjoint and cannot be derived. Small,
clean, decision-relevant.
**Constraint:** none located.

### Tier 2 — Defensible only as a composition or a measurement

**N4. Matched-token-budget iterative vs single-shot retrieval.**
Confirmed absent across Self-RAG, FLARE, IRCoT, Adaptive-RAG, DRAGIN, SeaKR and a 35-method survey.
We already own the single-shot arm and our depth sweep is non-monotone, which is half the answer.
A result either way is publishable and cheap.
**Constraint:** the individual methods are all published; only the controlled comparison is missing.

**N5. `fact_group_id` as the retrieval and drop unit.**
A near-zero-cost property on rows we already write, testing whether it recovers the measured
hypergraph gains without hypergraph-native construction cost. Also closes a silent n-ary corruption
that passes MiniCheck, the NLI gate and the citation check simultaneously.
**Constraint:** proposition-unit and hypergraph retrieval are both published literatures; the claim
is narrowly that a free materialisation captures the benefit.

**N6. The ACL frontier as a shared scoping primitive across four subsystems.**
The *principle* is database cracking (2007) and the *graph mechanism* is PPRGo (2020) — both fatal
to the original framing. What survives is narrow and should be claimed narrowly: routing temporal
validity, GDPR erasure closure, coverage estimation and planner statistics through **one** bounded
object measured flat at 0.0027% of the corpus, instead of four global indexes costing 73.5 GB,
84 GB, O(N) and a frozen offline sweep respectively.
**Constraint:** heavily constrained. Claim the systems consequence, never the mechanism.

### Tier 3 — Dead or fatally constrained; do not claim

| Claim | Killed by |
|---|---|
| Capture-recapture + conformal risk control for coverage | C-RAG (ICML 2024), TRAQ (NAACL 2024), TAR (CIKM 2021), IP&M 1982 |
| "No cheap always-on drift alarm exists" | Canonical NeurIPS label-free drift detection; shipped product category |
| Decompression-aware graph prefetcher | DCC 2015 measured compressed traversal *faster* — decode is ALU work hidden behind memory stalls |
| Smaller / L2-resident Elias-Fano aux index | Published four months ago with a strictly better mechanism (interleave, don't shrink). The **measurement at our scale** survives; the mechanism does not |
| Boundary replication with RNG pruning | SPANN's published mechanism, and SPANN's *end-to-end* recall exceeds our *routing* recall |
| Answer-sufficiency@k replacing recall@k | Published, including the autorater and abstention mechanism |
| Shared delta structure for vector + topology | Answered by a published billion-scale system |
| Multi-tenant vector indexing as efficiency | Curator — but Curator explicitly does **not** address security/isolation, which is where our genuine crack is |

**The existential objection we must answer in the dissertation, not dodge:** AtlasKV serves a
billion-scale KG to an LLM in 20 GB VRAM with explicitly **no external retriever**. That attacks the
premise that a retrieval layer is needed at all. Our answer must be evidence-based — provenance,
citation resolvability, per-tenant isolation, update latency and cost — not architectural preference.

---

## 4. THE EXPERIMENT PROGRAM

Ordered so each gates what follows. Costs in engineer-weeks (ew). Total to the first real decision
point: **6.5 ew**. Total programme: **31 ew**.

### Wave 0 — Unblock (2.5 ew, fully parallel, no prerequisites)

| # | Experiment | Cost | Gates |
|---|---|---|---|
| **E0** | **Quiet dedicated bench box**, separate from the build box. Declare and size independently. | 0.4 | *All* timing work. Non-negotiable and non-interesting, which is exactly why it will slip |
| **E1** | **Query-encoder latency**, batch 1, quiet 8-core target, int8 and fp32 | 0.2 | **G3.** If ≥50 ms, the whole optimisation order inverts |
| **E2** | **Connection-query touch count** for bidirectional meet-in-the-middle | 0.3 | **G5.** Decides RAM-vs-NVMe reverse CSR, i.e. the 24 vs 40 GB rung |
| **E3** | `tools/measure_topology.py` committed: d̄, bits/arc, offset share, type entropy, conductance — on both the full and topic-demoted graph | 0.4 | L0 scope; makes §0 reproducible |
| **E4** | **LIMIT fan-out: sibling vs descendant**. Resolve by reading the bound's proof obligations, then a synthetic routing test at each reading | 0.5 | **G9.** Pyramid level count and dimensionality |
| **E5** | **Fix the instruments**: pooled-judgment harness reports out-of-pool leakage; `_chapman` floor removed; add a genuinely independent third net (random-restart push from a disjoint seed set) | 0.7 | **G1.** *Nothing in the accuracy programme is meaningful until this lands* |

### Wave 1 — Decide the expensive things (4 ew, after Wave 0)

| # | Experiment | Cost | Gates |
|---|---|---|---|
| **E6** | **Extended RaBitQ B=7 sector test** on the fixed harness | 0.6 | ~$2.5k/month, the 4 KB sector, and the entire Vec2Text inversion surface (92–94% exact recovery from full precision → 0.0%) |
| **E7** | **ER false-merge audit** (N1): inject rates 1e-3…1e-7, measure conductance, degree tail, bits/edge and nDCG *jointly* | 0.8 | **G7.** Needs a labelled ER gold set — **build it first, 0.4 ew, currently unfunded** |
| **E8** | **`fact_group_id` vs 500-char drop unit**, restricted to queries whose gold evidence spans multiple co-participants | 0.5 | **N5**, L3 drop unit |
| **E9** | **2-level MRL-96 vs 4-level MRL-64 at matched scan cost** | 0.6 | **G9 / L1.** Requires an L1 pyramid to exist — build a 1e7-scale one |
| **E10** | **Matched-token-budget: 2×30 vs 1×60, paired, exact sign test** | 0.5 | **N4.** We own one arm already |
| **E11** | **EF decode microbenchmark**, n from 1e6 to 3e9, scalar vs MLP≥10 | 0.4 | The MLP≥10 correctness contract. *Note: the "no published EF work above 1e8" claim is false — check the recent interleaved-index result first* |
| **E12** | **Asymmetric hub-cap sweep**: in-side × out-side × ε, on the fixed harness | 0.6 | **A6.** Four existing truncations, none measured |

### Wave 2 — The scale checkpoint (12 ew, the real blocker)

| # | Experiment | Cost | Gates |
|---|---|---|---|
| **E13** | **The 10⁷ corpus.** Every constant in the model is fit at 22,607 nodes — five orders below target | **8.0** | ~60% of everything below |
| **E14** | **Fix the ER quadratic** (`_VecIndex`) before E13, or E13 costs 39–64 machine-days | 1.0 | **G6.** E13 is not startable without it |
| **E15** | **Relevant-set growth law**: re-run the selectivity probe at 22.6k / 1e6 / 1e7, read the slope | 0.8 | Whether recall@k means anything at 3e9. Depends on E13 |
| **E16** | **f₁/f₂ census** on a judged pool | 0.3 | Chao's estimator. *Dependency runs backwards in revision 1* — needs the pooled panel, so it is scheduled after, not before |
| **E17** | **Leg-dependence measurement** (Sekar-Deming p₂₁ vs p₂₂) across dense / lexical / graph | 0.6 | The load-bearing premise of the whole coverage redesign, currently inferred only from the fusion weight g=0.3 |
| **E18** | **Canary panel** (few hundred queries, MuSiQue/CRAG/STaRK-built, exhaustively pooled) + PPI harness | 1.3 | The promotion gate, the drift alarm, and E16 |

### Wave 3 — Build-dependent (12.5 ew)

E19 base+delta compaction under live query load with corruption and drift injection (1.5) ·
E20 community-coarsened navigability (1.5, may return "unprovable") · E21 recursive bisection
go/no-go via the free per-level conductance profile (1.0) · E22 time-respecting ACL push recall
effect (0.8) · E23 tenant-isolation fuzz + SOC 2 evidence package (2.0) · E24 hot-tenant contention
on shared NVMe (1.0) · E25 supersession fraction *f* on real claim-slot history (0.2 — one query,
unmeasured anywhere, spans 12.6–48.5 GB) · E26 asynchronous MiniCheck audit lane calibration (1.0) ·
E27 3e9 synthetic topology load test (3.5).

**Cut outright:** the GBDT page prefetcher (the hardware chapter's own conclusion is DEFER, bounded
by the same ≤1.35× ceiling as the free mechanism already scheduled), any distributed query-time
traversal, GPU on the online path, explicit hypergraph storage, logical query embedding, learned L2
stopping, and NUMA machinery.

---

## 5. THE BUILD ROADMAP

```
PHASE 0  Unblock & instrument            Wave 0            ── 3 weeks ──┐
         E0 bench box │ E1 encoder │ E5 fix the harness                 │
         EXIT: a trustworthy instrument and a known encoder cost        │
                                                                        ▼
PHASE 1  L0 artifact + reader             E3,E11,E12,E21   ── 6 weeks ──┐
         simple-graph CSR, EF offsets, type column, MPH, io_uring       │
         batched neighbours() with the MLP≥10 contract                  │
         EXIT: 1e7 topology resident, bits/arc reproduced, decode ≤2 ms │
                                                                        ▼
PHASE 2  Write path repair                E14, E7, per-ns ER ─ 5 weeks ─┐
         kill the _VecIndex quadratic │ dedup kg_edges │ ER gold set    │
         EXIT: 1e7 corpus buildable in <3 machine-days                  │
                                                                        ▼
PHASE 3  The 10^7 checkpoint              E13,E15,E16,E17,E18 ─ 8 wks ──┐   ◄── CRITICAL PATH
         EXIT: every model constant re-fit two orders up; growth law    │
                                                                        ▼
PHASE 4  L1 + L2 at scale                 E4,E6,E9,E22      ── 6 weeks ─┐
         pyramid, beam≥3, RaBitQ sector, asymmetric hub caps            │
         EXIT: nDCG@10 within 2 pts of exact on the fixed harness       │
                                                                        ▼
PHASE 5  L3 + L4                          E8,E10,E19,E23,E25,E26 ─ 7 wk ┐
         pack, coverage certificate, delta, tenancy, compaction         │
         EXIT: promotion gate green; SOC 2 evidence package             │
                                                                        ▼
PHASE 6  3e9 extrapolation & write-up     E24,E27           ── 4 weeks ─┘
         EXIT: synthetic 3e9 topology load test; honest validation ceiling
```

**Critical path: E0 → E5 → E14 → E13 → E15 → everything.** The instrument fix and the ER quadratic
are the only two items that gate the 10⁷ corpus, and the 10⁷ corpus gates roughly 60% of the
remaining programme. Both are unglamorous, which is the actual schedule risk.

**Two dependencies revision 1 got backwards, now fixed:** the f₁/f₂ census (E16) needs the judged
pool that E18 produces, not the reverse; and the ER audit (E7) needs a labelled gold set that does
not exist and is now explicitly funded at 0.4 ew.

**The corpus must be synthetic**, and this is a stated threat to validity, not a footnote: a template
generator scaled ~443× *multiplies* communities rather than growing them, biasing conductance down,
bits/edge down and ACL flatness up. E13's generator must grow communities, and E15/E21 must be read
with that bias in mind or they measure `simulate/`, not the world.

---

## 6. EXPECTED PERFORMANCE

Every cell is tagged **[M]** measured, **[D]** derived by stated arithmetic from measured inputs, or
**[E]** extrapolated across at least two orders of magnitude.

### Memory (resident)

| | 1e7 | 1e8 | 3e9 |
|---|---|---|---|
| L0 topology, forward | 0.061 GB **[D]** | 0.61 GB **[D]** | **18.3 GB [E]** |
| L0 topology, bidirectional | 0.122 GB **[D]** | 1.22 GB **[D]** | 36.6 GB **[E]** |
| MPH (BBHash 3 b/key) | 0.004 GB **[D]** | 0.038 GB **[D]** | 1.13 GB **[E]** |
| L1 centroids (MRL-64 int8) | 0.006 GB **[D]** | 0.06 GB **[D]** | 1.80 GB **[E]** |
| **Total, forward-only** | **0.071 GB** | **0.71 GB** | **21.2 GB [E]** |
| **Total, bidirectional** | **0.132 GB** | **1.32 GB** | **39.5 GB [E]** |
| Fits 24 GB floor? | ✅ | ✅ | ✅ fwd (1.13×) / ❌ bidir |

*Extrapolation risk, stated:* 13.60 gap-bits/arc was measured at |V| = 22,607, a 15-bit id universe.
At 3e9 the universe is 32 bits. Under community + hubs-first ordering gaps stay local so bits/arc
grows sub-logarithmically, and the WebGraph-family precedent (Twitter 21.56 → 11.62 after recursive
bisection at ~4e7 nodes) supports stability — but **a 17-bit universe increase is not free and no
reader flagged it**. Treat 13.60 as a target the reordering programme must *defend*, not a constant.

**Sensitivity of the 24 GB rung to gap-bits/arc:**

| gap bits/arc | total @3e9 | margin | |
|---|---|---|---|
| 13.60 (measured) | 21.24 GB | 1.13× | fits |
| 15.00 | 22.69 GB | 1.06× | fits |
| 16.00 | 23.72 GB | 1.01× | fits, effectively no margin |
| **17.00** | **24.76 GB** | **0.97×** | **FAILS** |
| 18.00 | 25.79 GB | 0.93× | fails |

**The rung breaks between 16 and 17 gap-bits/arc.** For calibration, my deliberately crude
Elias-gamma measurement (§0.1, no interpolative or PEF coding) gives **14.46** at the current scale —
so there is real headroom, but roughly 2.5 bits of it, not an order of magnitude. This is the
tightest tolerance in the design and it is why E13's re-fit at 10⁷ is the programme's decision point.

### Storage (NVMe)

| | 1e7 | 1e8 | 3e9 |
|---|---|---|---|
| Payload @ 4 KB/record (full-precision rerank) | 41 GB **[D]** | 410 GB **[D]** | 12.3 TB **[E]** |
| Payload @ RaBitQ B=7 sector (1,696 B) | 17 GB **[D]** | 170 GB **[D]** | **5.1 TB [E]** |
| BM25 leg | 0.08 GB **[D]** | 0.8 GB **[D]** | 23.5 GB **[E]** |
| Reverse CSR if NVMe-resident | 0.06 GB | 0.6 GB | 18.3 GB **[E]** |

*Note a discrepancy in our own reader set:* the scale synthesis quotes 6.05 TB → 2.02 TB for the
RaBitQ change (3.0×). My arithmetic gives 2.42× on the sector (4,096 → 1,696 B: the vector goes
3,072 → 672 B) and 4.57× on the vector alone. **The 4× figure in the synthesis is not reproducible
from the stated sector layout.** E6 must report the sector size it actually achieves, not a ratio.

### Latency (single query, engineered, excluding the encoder)

| stage | 1e7 | 3e9 | basis |
|---|---|---|---|
| L1 routing, beam 3, concurrent | ~15 µs | 10–20 µs **[D]** | levels grow log; candidates issued concurrently |
| L2 ACL push (~81k nodes @3e9) | ~0.4 ms | **1.4–2.2 ms [D]** | flat push count **[M]**; EF decode at MLP≥10 |
| L2 if serial (the trap) | ~4 ms | **13.9 ms [D]** | why MLP≥10 is a contract |
| L3 pack assembly | ~0.5 ms | 0.5–1.0 ms **[D]** | bounded by depth 60, not by N |
| **Retrieval subtotal** | ~1 ms | **2–4 ms [D]** | |
| **Query encoder** | **13.7–97 ms [M/E]** | same | **unresolved — E1** |
| **End-to-end** | **15–100 ms** | **16–101 ms** | encoder-dominated |
| *Measured today @22.6k* | **31 ms [M]** | — | current shipped stack |

**The honest headline: retrieval is not the latency problem and probably never was.** Even at 3e9
the traversal stack is 2–4 ms; the encoder is 3.4×–24× larger. Sub-100 ms holds **iff** the encoder
is under ~95 ms, which the one available measurement (97 ms, loaded) does not establish.

### Accuracy

| | measured today (22.6k) | 3e9 projection |
|---|---|---|
| nDCG@10 | **0.846 [M]** | 0.71–0.80 **[E]** |
| MRR | **0.903 [M]** | — |
| Recall@20, fused | **0.397 [M]** | — |
| Recall@20, dense-only | **0.420 [M]** | — |
| L1 routing recall@10, beam≥3 | **0.887 [M]** | 0.887 **[E]** |
| L1 routing recall@10, beam 1 | 0.567–0.636 **[D]** | the cliff |
| LongMemEval-S R@15 | **98.8% [M]** | — |
| LoCoMo @ depth 60 | **85% [M]** | — |
| BEAM-1M recall / judged | **66.5% / 52.4% [M]** | — |
| **Compounded loss vs exact** | **−16.2% [D]** from two stages | **−16% to −39% [E]** with plausible bands on six unmeasured stages |

*The −16.2% is a floor, not an estimate.* It charges **zero** for quantisation, hub caps,
ε-truncation, ER error, delta staleness and embedding drift. A benign 0.9 on three of them reaches
0.611. I am not asserting 0.9; I am asserting that six stages are unmeasured and the number is
therefore a lower bound on the loss, not an upper bound.

*And the mitigating measurement, stated fairly:* on our own data a 16.2% retrieval-recall loss
translates to roughly **3.6% relative gold-recall loss**, and depth-60 (a lossy configuration)
outperforms full context. A fair reviewer must be given both numbers.

### The validation ceiling — to appear in the abstract

> **Validated at 10⁷ nodes. Argued to 3×10⁹ by mechanism** — ACL's n-independence, the roofline
> bandwidth split, BBHash's per-key constant, and LIMIT's per-level capacity bound. **"Validated at
> 3×10⁹" is not a claim this programme can make**, and no further reading will make it one. The
> write path in particular has *no* scale mechanism: all four arguments above are read-path
> arguments, and entity resolution's actual mechanism is adversarial to scale.

---

## 7. KILL CRITERIA

Each is a *pre-registered* result that changes direction. They are stated before the experiments run
so that a bad outcome cannot be reinterpreted afterwards.

### Phase 0

| If | Then |
|---|---|
| **E1: encoder ≥ 50 ms on a quiet box** | **STOP all traversal micro-optimisation.** Reallocate to encoder distillation/quantisation/caching. The retrieval stack is then ≤8% of the budget and Phases 1 and 4 are optimising noise |
| **E5: fixing the harness shows out-of-pool leakage > 15%** | The pooled-judgment methodology is invalid at our depth. Pool deeper or move to sampled TAR-style estimation before *any* accuracy claim |
| **E5: removing the `_chapman` floor makes coverage exceed 1.0 or go negative** | The estimator is structurally wrong for our dependence regime. Abandon capture-recapture entirely; go straight to TAR's sampled estimator |
| **E2: connection queries touch > ~5% of nodes** | The reverse CSR cannot live on NVMe. **Raise the floor to 40 GB or cut connection queries as a feature.** No third option |

### Phase 1

| If | Then |
|---|---|
| **E11: EF decode > 4 ms at 3e9 even at MLP ≥ 10** | Elias-Fano is a net loss. Revert to a sampled directory or plain u32 offsets and accept +10.3 bits/arc — which pushes 3e9 forward-only to 29.5 GB and **kills the 24 GB rung** |
| **gap-bits/arc at 1e7 > 15** | The universe-growth risk is materialising. Recursive bisection becomes mandatory, not optional (E21 moves ahead of E13) |
| **gap-bits/arc at 1e7 > 16 after reordering** | Extrapolating the remaining two orders lands past the 17-bit break point. **3e9 does not fit 24 GB; move the floor to 32 GB** and re-cost |
| **E21: per-level conductance profile is flat** | The graph has no exploitable community structure. Recursive bisection will not pay; skip it and bank the 4 weeks |

### Phase 2

| If | Then |
|---|---|
| **E14: ER cannot be made sub-quadratic without blocking-quality loss** | **The 10⁷ corpus is unbuildable on the budgeted hardware.** Descope to 10⁶ and state the validation ceiling as 10⁶ — do not quietly extend the schedule |
| **E7: injected false merges improve bits/edge while degrading nDCG** | **Confirms N1.** Ban bits/edge as a health metric immediately and ship conductance + degree-tail monitoring instead. (This is the *success* case for the experiment and the *failure* case for our current monitoring) |
| **E7: required false-positive rate below 2e-7 is unreachable** | Per-namespace ER only, permanently, and document that cross-tenant entity unification is out of scope at 3e9 |

### Phase 3 — the decision point

| If | Then |
|---|---|
| **E15: per-query selectivity is constant under growth** | Recall@k is meaningless at 3e9 for any returnable k. **Switch the dissertation's primary metric to answer-sufficiency@k and precision**, and restrict recall reporting to the tenant namespace |
| **E15: selectivity decays as ~1/N** | The shared-base regime is tractable after all. Reinstate recall@k and re-open corpus-wide coverage |
| **E17: p₂₁ ≈ p₂₂ (legs independent)** | The coverage redesign is unnecessary; capture-recapture was sound and the `max()` floor was the only bug |
| **E17: strong positive dependence (expected)** | **Confirms the redesign.** Capture-recapture is alarm-only, permanently. Also emit "cannot certify" whenever f₂ concentrates in a single leg pair |
| **Model constants at 10⁷ deviate > 25% from the 22.6k fit** | **Every extrapolation in §6 is void.** Re-derive from 10⁷ and re-run Phase 1 sizing before building anything else |

### Phase 4

| If | Then |
|---|---|
| **E9: 2-level matches 4-level at equal scan cost** | The pyramid's navigational levels are pure cost. Collapse to 2 levels, bank 0.5–1.1 GB and remove two 8-point cliffs |
| **E4: the descendant reading is correct** | Three of four levels are over capacity. **Raise centroid dimensionality to ≥128 or fan out harder** — and the measured 11.3% loss is explained rather than mysterious |
| **E6: B=7 costs > 2 nDCG points** | Keep full precision. Accept ~$2.5k/month and **document the Vec2Text exposure (92–94% exact text recovery) as an accepted risk with compensating controls** — do not leave it unstated |
| **E12: no hub-cap setting recovers > 5 of the 16.2 points** | The truncation loss is structural. Stop tuning; state the loss honestly in the abstract |

### Phase 5

| If | Then |
|---|---|
| **E19: compaction under live load corrupts or stalls > 1s** | Ship read-only-during-merge with a documented window. Do not ship silent corruption |
| **E23: auditors reject in-process base+extent isolation** | Revert to per-tenant databases. **This kills the unified-base design and most of L4** — which is why it is scheduled before, not after, the L4 build |
| **E10: single-shot matches iterative at matched budget** | Publish it — the field's "iteration" credit is a budget artifact. And delete the second-round machinery from L3 |

### Programme-level

**Stop the whole programme and reconsider** if, after Phase 3, *either*: (a) the 10⁷ constants
invalidate the memory model **and** bits/arc exceeds 16 — at which point 3e9 on commodity hardware is
not the right target and the honest move is to reset to 3e8; or (b) an AtlasKV-class
retriever-free system demonstrates equivalent provenance, per-tenant isolation and update latency at
our scale — at which point the retrieval layer itself is the wrong bet, and the defensible
contribution is the measurement programme rather than the engine.

---

## Appendix A — Reproducing §0

```bash
# node/edge counts
curl -s -m 25 -u root:playwithdata -X POST \
  http://localhost:2480/api/v1/query/atmos_kg \
  -H 'Content-Type: application/json' \
  -d '{"language":"sql","command":"SELECT count(*) as c FROM kg_edges","limit":-1}'
```

Then dedup `(from_node_id, to_node_id)` in memory for M3, `(from,to,type)` for M4, a frozenset
histogram over per-pair type-sets for M8/M9, and Elias-gamma over sorted neighbour positions under
each vertex ordering for the gap-bits table. To be committed as `tools/measure_topology.py` (E3) so
that every constant in this plan is regenerable in one command against any workspace KG.

## Appendix B — Constants register

| Symbol | Value | Status | Source |
|---|---|---|---|
| d̄ (simple) | 2.7595 | MEASURED | M6 |
| d̄ (multigraph) | 4.9121 | MEASURED | M5 |
| gap bits/arc | 13.60 | MEASURED @22.6k | session |
| EF offsets bits/arc | 1.26 | DERIVED | 32/2.7595 − 10.33 |
| type-set bits/arc | 2.831 | MEASURED | M9 |
| MPH bits/key | 3.0 | PUBLISHED | BBHash |
| bytes/node fwd | 7.08 | DERIVED | §0.3 |
| bytes/node bidir | 13.18 | DERIVED | §0.3 |
| ACL pushes | 29,411 → ~81k @3e9 | MEASURED / EXTRAPOLATED | session |
| routing recall@10 | 0.887 | MEASURED | session |
| pack depth | 60 | MEASURED optimum | LoCoMo sweep |
| fusion weights | d=1.0, b=0.8, g=0.3 | MEASURED | session |
| judge band | ±6 pp | MEASURED | session |

**Every future capacity claim must cite this register or replace it with a measurement.**
