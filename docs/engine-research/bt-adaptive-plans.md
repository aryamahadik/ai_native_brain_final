# Per-query execution plans for retrieval: a real optimiser, not a router

## 1. What a router lacks that an optimiser has

Our planner (§0bn, `brain/read/rag/planner.py`) is a *classifier*: one cheap LLM call maps
a query to one of eight fixed intents, each intent pre-wired to a fixed strategy. That is
exactly the shape of a rule-based query rewriter — the thing relational databases abandoned
in the 1970s. A cost-based optimiser (System R, Selinger 1979) is structurally different in
three ways a router has none of:

1. **A plan is enumerated, not looked up.** The optimiser searches a *space* of operator
   trees for one query, rather than mapping the query to one precompiled tree.
2. **Enumeration is guided by a cost model over statistics**, not by matching the query's
   surface form to a category. The statistics (cardinalities, histograms, NDVs) are
   estimated once per table/index and reused across all future queries; the cost model
   converts an estimated cardinality into an estimated resource consumption (I/O pages,
   CPU cycles, ultimately wall-clock time), calibrated against the actual machine.
3. **The optimality claim is a proof obligation, not a claim of good taste.** Selinger's
   dynamic program is provably optimal *given correct cardinalities* — the entire modern
   history of query optimization is the story of that "given" failing (cardinality errors
   compound multiplicatively across joins, Leis et al. 2015 "How Good Are Query Optimizers,
   Really?"), which is precisely why cost-based optimization and cardinality estimation are
   inseparable topics.

Retrieval has an operator algebra too — dense ANN, lexical scan, graph expansion, fusion,
rerank — but nothing in our stack estimates their *output cardinality and quality* before
running them, prices them, and picks a plan under a budget. That is the gap this note maps.

## 2. Classical cost-based optimization: the three components

**Statistics.** Per-relation: row count, per-column histograms (equi-depth or equi-width),
number of distinct values (NDV), most-common-values lists. These are collected offline by a
sampling pass (`ANALYZE`) and assumed stable until the next collection.

**Cardinality/selectivity estimation.** For a predicate `P`, `sel(P)` estimates the fraction
of rows surviving it; for a join, the classic independence assumption gives
`sel(A ⋈ B) ≈ sel(A) · sel(B) / max(NDV(A.k), NDV(B.k))`. This assumption is *known* to be
wrong under correlated columns and is the dominant source of optimizer error — Leis et al.
measured cardinality estimates off by **orders of magnitude** on real join queries, and
those errors are the single best predictor of a bad plan (better than the cost model itself,
which is comparatively well calibrated).

**Plan enumeration.** Selinger's dynamic program builds the cheapest plan for every subset of
relations bottom-up, exploiting optimal-substructure (a globally cheap plan for `{A,B,C}`
contains a locally cheap plan for `{A,B}`), pruned to "interesting orders." This is
System R's real contribution — not the cost model, but making enumeration tractable at all.
It is exponential in the worst case and is why join-order optimization is the part of query
optimization every subsequent paper (including the learned ones below) tries to replace.

## 3. Learned query optimizers: measured, not assumed

I looked for the measured numbers, not the abstracts. An independent evaluation, **"Is Your
Learned Query Optimizer Behaving As You Expect?"** (arXiv:2309.01551), ran Neo, Bao, Balsa,
HybridQO, LEON, and Lero against PostgreSQL on JOB and STACK under realistic train/test
splits, and the headline finding inverts the marketing: **learned optimizers frequently
underperform PostgreSQL**, and badly, under distribution shift.

- On JOB (leave-one-out split): Neo took **93s** vs PostgreSQL's ~30s end-to-end (≈3×
  slower); Balsa **134s** (≈4.4× slower); Bao was 25% slower once its own planning overhead
  (8.5s) was counted. Only HybridQO beat PostgreSQL outright.
- Under covariate shift (database resized 100%→50%), Bao's plans degraded catastrophically
  on specific queries — one query **24× slower**, another **4.5× slower** — because a
  learned cost model trained at one data scale does not transfer to another.
- Under out-of-distribution queries (STACK), Neo and Balsa produced outright **timeouts**.
- LEON's inference alone cost **9.6 hours** over the JOB benchmark — "impractical for
  interactive querying."
- The paper names the root cause precisely: models pretrained on *cost* (a cardinality
  proxy) and fine-tuned on *latency* lose the pretraining signal, because "latencies and
  costs have significantly different numerical properties" — a generalization gap between
  the training objective and the deployment objective, not a modeling-capacity problem.

This is the single most load-bearing fact for our own design: **a learned per-query cost
model that hasn't seen the deployment regime is worse than no learning at all**, and the
failure mode is silent (no error, just a much worse plan) — exactly the "produces a
plausible zero" failure class this project has hit five times already in the read path
(§0ba/§0bc). Any retrieval optimiser we build must be judged against this evidence, not
against its own training-set numbers.

**Bao** (Marcus et al., SIGMOD 2021) is architecturally the most relevant of the three,
because it sidesteps full plan search: it does **not** search the join-order space at all.
It picks among a small, fixed set (~48) of "hint sets" — coarse toggles like
disable-hash-join, disable-loop-join — using a **contextual multi-armed bandit** (Thompson
sampling over a tree-convolutional value network keyed on the query plan encoding), retrained
online after every executed query. Because the arm space is small and the fallback (default
PostgreSQL hints) is always available, Bao degrades gracefully where Neo/Balsa do not — this
is the direct answer to the multi-armed-bandit part of the question, and its design principle
(*shrink the decision to a few discrete arms and learn the arm-selection policy online,
rather than searching a combinatorial plan space*) is the one worth copying, precisely
because our own operator set is already small (§5).

**Eddies** (Avnur & Hellerstein, SIGMOD 2000) predate all of this and solve a related but
distinct problem: routing *tuples*, not queries, through operators adaptively at runtime,
with no cardinality estimate computed in advance at all — "a simple learning algorithm"
re-weights operator order continuously as tuples flow. This is adaptive query processing
without optimization; it is the degenerate case where the cost model is replaced entirely by
online feedback. Our local-push PPR (§below) already behaves like an eddy in miniature: it
has no precomputed cardinality target, it self-terminates on a residual threshold, and its
cost is an emergent property of the push dynamics, not an estimate fed to it beforehand.

## 4. Cardinality estimation for graph patterns and for retrieval

**G-CARE** (Park et al., SIGMOD 2020) is the standard benchmark for cardinality estimation
of subgraph-matching patterns — sampling-based, sketch-based, and summary-based estimators,
evaluated on real RDF/property graphs. I could not extract exact q-error tables from the PDF
in this session (both the ACM and NTU copies resisted text extraction), so I report the
well-established qualitative finding rather than fabricate numbers: subgraph counting is
#P-hard in general, and every practical estimator relies on an independence or
uniformity assumption between edges that real graphs violate (degree correlation, community
structure) — so error compounds multiplicatively with pattern size, the graph analogue of
Leis et al.'s join-cardinality result. This is directly why our own measurement is
interesting: **Andersen-Chung-Lang local push does not estimate a cardinality at all** — it
propagates *mass*, and mass is conserved by construction (each unit of pushed probability
corresponds to bounded work, `≤ 1/(α·ε)`), so its cost is not a product-of-selectivities
estimate that can compound error. That is *why* it stayed flat at 4.4% of the bound while
`|V|` grew 11×, where a cardinality-estimation-based graph optimizer would have had to
predict a number and would have been exposed to G-CARE's compounding-error failure mode.

**Cardinality estimation for retrieval specifically** has no comparable formal treatment I
could locate. But it has a well-defined quantity: for a dense-ANN operator, "cardinality" is
*recall achievable at a given scan fraction*, and LIMIT (arXiv:2508.21038) gives the first
sharp *phase transition* for it — the critical corpus size `n*(d)` below which no
geometric bound can prune (matching our own 73–75%-scanned result across 768/256/128/64
dims) and above which pruning becomes effective. That reframes "cardinality estimation for
retrieval" as **regime classification** (which side of `n*(d)` is this query/corpus pair on)
rather than **count regression** (how many rows survive this predicate) — a genuinely
different estimation problem from the relational one, and, as far as this search could
establish, not named as such anywhere in the literature.

## 5. RAG-specific planning work — closest prior art, and why none of it qualifies

Three artifacts came up under direct search for "cost-based RAG optimizer":

- **CARROT** (arXiv:2411.00744) uses Monte Carlo Tree Search to pick a *subset and order of
  chunks* under a budget, motivated by non-monotonic chunk utility (more chunks can hurt).
  It reports "up to 30% improvement" over baselines. This is planning over *retrieved
  content*, not over *retrieval strategy* — there is no operator algebra, no calibrated cost
  model, no cardinality estimator; MCTS substitutes for both enumeration and cost
  estimation jointly, opaquely.
- **Flare-Aug** (arXiv:2502.12145) frames an accuracy/latency/cost trade-off with
  user-controllable knobs, but is a control-parameter interface, not a plan-enumeration
  system with per-operator statistics.
- **A single unpublished repo** (`Isha-Das-06/Cost-based-query-optimizer-for-RAG`, "RAGO")
  is, by design intent, almost exactly what this question asks for: eight named operators
  (`DenseSearch, BM25Search, HybridFuse(RRF), Rerank, GraphExpand, MetadataFilter, Decompose,
  NoRetrieval`), a learned selectivity estimator over query features (IDF profile, OOV rate,
  entity count, local embedding density), a linear cost model `a + b·k` fit by least squares,
  and a bounded-enumeration planner maximizing `quality − λ_ms·latency − λ_$·dollars`. It has
  **no accompanying paper, 0 stars, 1 commit, and a 26-document/20-question toy benchmark** —
  i.e. it is a sketch, not a validated system, with no calibration guarantee, no scale test,
  and no proof obligation stated anywhere. Its existence is useful evidence that the idea is
  "in the air" (convergent, obvious enough to be independently drafted) but it does not
  discharge the question: **no rigorous, published, cost-based query optimizer for retrieval
  exists.** This is a genuine gap, not a rediscovery.

## 6. The operator algebra, made implementable

Given no published algebra exists, here is one stated precisely enough to build, grounded in
what we have already measured on this system (not aspirational):

| operator | output | cost model | statistic required |
|---|---|---|---|
| `DenseScan(q,k,beam)` | top-k by cosine | `f(beam)` scan fraction; **phase-transition-gated**: ≈75% of corpus at beam saturation below `n*(d)`, ~5% above it with beam≥3 | `n*(d)` (LIMIT's cubic-in-`d` formula) vs actual corpus size `n`; measured recall@beam curve |
| `LexicalScan(terms,k)` | top-k BM25 | `Σ	extbardbl postings(t)	extbardbl` — exact, classical | per-term postings length (IDF), no estimation needed — this operator's cardinality is *exact*, unlike every other operator here |
| `LocalPush(seed,α,ε)` | node set with PPR mass | pushes `≤ 1/(αε)`, empirically **corpus-size-independent** (flat at 29,411 pushes, 4.4% of bound, across 11× growth in `|V|`) | none from the corpus — cost is a function of `(α,ε)` only; this is the one operator whose statistic never needs re-estimation |
| `Fuse(legs,w)` | re-ranked union | `O(k)`, cheap | **not** a cardinality — a *quality* statistic: measured cross-leg agreement/overlap; weighted RRF (`d=1.0,b=0.8,g=0.3`) was found by sweep, not derivable, and improves nDCG only when legs are unequal-strength (uniform weighting *hurt* ranking here, §0bh) |
| `Rerank(cands,model)` | reordered cands | linear in `|cands|` | expected rank-correlation gain as a function of candidate-set size and score-margin distribution |
| `GraphExpand(nodes,hops)` | 1-hop neighbor set | `Σ degree(v)` | degree distribution (power-law exponent) — exactly G-CARE's target, and known to be badly estimated by independence assumptions on real graphs |
| `CoverageCheck(pools)` | recall/saturation estimate | `O(|pools|)` | **this is genuine statistical estimation already in production** (§0ba): Chapman capture-recapture over ≥2 independent retrievers, cross-checked by saturation — borrowed from ecology, not databases, and the one place this pipeline already does what §3–4 ask for |

**Cost model.** `total_cost = Σ_op (latency_op + λ_$·compute_op)` under budget `B`; objective
`max E[coverage · judge_proxy]` s.t. `total_cost ≤ B`. Because the operator count is small
(≈7, not hundreds of relations), exhaustive enumeration over operator subsets × discrete
knob settings (`k, beam, hops`) is **tractable by brute force** — the combinatorial explosion
that makes Selinger-style DP necessary in relational optimization does not appear here. The
hard part is not enumeration; it is **calibrated per-operator cost/quality estimation under
distribution shift** — the exact failure mode that sank Neo and Balsa (§3).

## 7. Verdict and the falsifiable claim

No published cost-based optimiser for retrieval, in the DB sense, was found. The reframing
worth stating as a candidate: **cardinality estimation for retrieval is regime
classification (which side of the LIMIT phase transition), not count regression**, and at
least one operator in the algebra (`LocalPush`) has a *corpus-size-invariant* cost model
while another (`DenseScan`) has a *sharply corpus-size-dependent* one — a structural
asymmetry with no relational analogue, since every classical operator's cost scales with the
data. **Falsifier, cheap:** re-analyze the k-means/ACL logs already collected (no new infra,
~1 day) — fit a threshold classifier on `(n, d, cluster-radius, seed-density)` predicting
"geometric pruning beats local-push-only," and check agreement against the oracle
(which strategy actually won, per query, in the existing sweep) at held-out points near
`n*(d)`. If agreement is not clearly better than a naive `n > n*(d)` cutoff, the
"regime-classification" framing adds nothing beyond LIMIT's own formula and should be
dropped. **Verdict: novel-but-fragile** — the operator algebra and cost model are
implementable and grounded in our own measurements; the regime-classification reframing is
a genuine, stated, falsifiable claim, not yet tested, and not found published in the venues
searched (VLDB/SIGMOD DB-optimizer literature, arXiv RAG-planning papers, GitHub).
