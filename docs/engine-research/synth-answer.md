# The Answer Layer

### Synthesis: the pack, the certificate, and how we prove it
*Scope: context-compression · coverage-theory · eval-design-2. Sources: 30 parallel readers, adjudicated.*

---

## 0. The claim this chapter makes

Everything below L3 in CARTOGRAPH is a latency-and-memory problem with an analytic
shape. L3 is not. The evidence pack is where a *statistical* claim gets made — "this is
enough to answer with" — and three separate literatures (compression, capture-recapture,
IR evaluation) each supply half a mechanism and none supplies a certificate.

The synthesis is this: **at 3×10⁹ nodes, coverage-as-recall is arithmetically dead as a
certificate, and the only certifiable objects left are *scope sufficiency* (conformally,
because its loss is monotone) and *pack groundedness* (deterministically, per query).
Population coverage survives only as an alarm that can justify continuing a sweep and can
never justify stopping one.** Three of the readers' headline recommendations invert or
sharpen under that reading.

---

## 1. Three different things are being called "coverage"

The readers use one word for three estimands with different scaling behaviour, different
guarantees available, and different failure modes:

| | object | who measures it | guarantee available |
|---|---|---|---|
| **(a) population recall** | \|retrieved ∩ relevant\| / \|relevant\| | our `check_coverage`, capture-recapture | one-sided, optimistic (§3) |
| **(b) set containment** | Pr(a sufficient supporting set ⊆ pack) | TRAQ (arXiv:2307.04642) | conformal, marginal |
| **(c) claim groundedness** | each emitted sentence entailed by a cited unit | MiniCheck (arXiv:2404.10774) | deterministic, per-claim |

Our shipped `check_coverage` (§0ba) reports (a) — "41% estimated recall, THIN, 61 named
unretrieved ids". Chakraborty et al.'s conformal context filter (arXiv:2511.17908; author
attribution SINGLE-SOURCED across the two readers that cite it, both giving the same id
and the same 2–3× / NeuCLIR / RAGTIME / ARGUE-F1 description) certifies something closer
to (a) restricted to a retrieved pool. TRAQ certifies (b) and explicitly leaves retrieval
at a fixed K=20. Nothing in the literature certifies (c) — MiniCheck *checks* it, which is
better, because a check needs no calibration set.

Conflating these is what lets one reader write "2–3× context reduction *at target coverage*"
next to another's "citation grounding collapses 39–52 points under compression" without
either noticing they are compatible. They are; §5 resolves it.

---

## 2. What 3×10⁹ does to the coverage number (DERIVED)

Our own §0bg probe measured 219–1,056 relevant records per query on a 22,607-node graph.
Scale factor to target: 3×10⁹ / 22,607 = **132,703×**.

Under the homothetic null (per-query selectivity constant), the relevant population per
query becomes **29.1M–140.1M records**. Against that:

- pack at depth 60 → coverage **2.06×10⁻⁶** (best case) to 4.28×10⁻⁷
- pack at depth 200 → coverage **6.88×10⁻⁶**
- **the entire L2 push frontier (~81,000 nodes, flat in N) → 2.79×10⁻³**

That last line is the one that matters. Under the homothetic null, *the scope itself*
cannot contain the relevant population — it reaches 0.28% of it. That is not a retrieval
failure; it is a definitional collapse. A metric whose ceiling is 0.28% cannot distinguish
a good retriever from a bad one.

There is a second branch. If the number of genuinely relevant records per query is set by
the *world* rather than by the corpus (a "why did checkouts drop in April" question has a
bounded answer set regardless of how many other tenants exist), selectivity falls ≈1/N,
the relevant set stays at 200–1,000, and the 81,000-node scope contains it with 80×
headroom. Coverage stays meaningful — but then **the scope is doing all of the work and
the pack is doing almost none**, and the certificate again belongs on the scope.

Both branches point at the same architecture, so the open empirical question (does
selectivity hold under growth?) does not block the design. It is cheap to settle: re-run
the §0bg selectivity probe at the 10⁷-node calibration checkpoint the performance-model
reader independently identified as the highest-value next measurement, and read the slope.

**Design consequence:** coverage is certified *relative to the scope*, and the scope's own
sufficiency is a separate, separately-calibrated claim. This mirrors TRAQ's α = α_Ret +
α_LLM decomposition, applied one layer earlier.

---

## 3. The dependence problem, and the direction nobody checked

Sekar & Deming (1949, *JASA* 44:101–115) give the exact two-list bias:
`bias(N̂)/N = q1·(p22/p21 − 1)`. If p21 > p22 — an item found by retriever A is *more*
likely to also be found by B than one A missed — the bracket is negative and **N̂
underestimates the population**. Their own worked example (p1=.8, q1=.2, p21=.6, p22=.4)
gives −6.7%.

Underestimating N means *overstating* recall. Our own fusion evidence says we are squarely
in that regime: the graph leg's optimal RRF weight measured at **0.3, not 1.0**, and
uniform weighting cost 12 nDCG points — the legs corroborate rather than diversify. The
coverage reader is right that this makes a naive Chapman estimate falsely confident.

But the sharper fact is structural, not statistical, and no reader states it. Per §0bf, our
graph leg is *"one hop out from the meaning hits along real edges."* **The graph leg is a
deterministic function of the dense leg's output.** It cannot capture anything whose 1-hop
neighbourhood is disjoint from the dense leg's top-k. So `check_coverage`'s three-list
design is really a two-list design with a derived third list, and the derived list inflates
f2 (items caught twice) without contributing any independent capture. That is not a bias to
be corrected by a better estimator; it is a missing experiment. The fix is a genuinely
independent third capture — a random-restart push from a *different* seed set, or a
metadata/temporal filter scan that never consults the dense leg at all.

**Adjudication on Chao.** The coverage reader recommends switching the primitive from
Chapman to Chao's `N̂ = S + f1²/(2f2)`, correctly noting it needs no cross-list independence
assumption. Two sharpenings:

1. Chao absorbs dependence arising from **item heterogeneity** (an easy record is easy for
   every leg — the dominant mechanism here, since a record containing the query's exact
   words is found by all three). It does **not** absorb **leg-level** dependence — two legs
   sharing a representation, which is precisely our dense→graph coupling. Switching to Chao
   buys *knowability of direction*, not immunity.
2. The direction still runs optimistic **for a stopping rule**. `N̂_Chao ≤ N` ⟹
   `S/N̂_Chao ≥ S/N`, so the reported coverage is an **upper bound**. Read as "at least 400
   items are missed" it is a conservative alarm (the reader's framing, and correct). Read as
   "coverage is 41%" it is a ceiling, not a floor. **A coverage number derived from a
   population lower bound can justify continuing a sweep; it can never certify that the
   sweep may stop.** Capture-recapture is therefore the alarm, not the certificate.

**And the variance kills it at scale anyway (DERIVED).** Chao's own closed form,
`σ̂² = f2·[0.25(f1/f2)⁴ + (f1/f2)³ + 0.5(f1/f2)²]`, is dominated by (f1/f2)⁴. At a plausible
billion-scale operating point (f1=40, f2=2): estimated unseen mass = 1600/4 = **400 ± 310**,
a 78% relative standard error. At f2=10 it improves only to 80 ± 37 (46% RSE). Healthy f2
requires substantial multi-leg overlap — which is exactly what the dependence problem
inflates artificially and what genuine leg independence would reduce. The estimator is
caught between its two requirements, and its own variance formula announces it. The
"cannot certify when f2 is small" guard is not an edge case; **at 3×10⁹ it is the
dominant regime.**

---

## 4. Why conformal risk control certifies the scope but not the pack

Conformal risk control (Angelopoulos et al., arXiv:2208.02814, ICLR 2024) gives
`E[L_{n+1}(λ̂)] ≤ α` for **any monotone loss**, and its Proposition 2.2 supplies a
counterexample showing the guarantee fails arbitrarily badly when monotonicity is violated.
This is the decisive technical constraint on the whole certificate design, and neither the
adaptive-traversal reader nor the frontier reader applies it.

Take λ = pack depth, L = 1{answer wrong}. Our own measured LoCoMo depth sweep (§0bm):

| depth | 30 | **60** | 90 | 120 | full context |
|---|---|---|---|---|---|
| J-score | 80% | **85%** | 83% | 82% | 82% |

**Non-monotone.** More context is not weakly better; it peaks and falls. Therefore
**conformal risk control cannot be applied to answer correctness as a function of pack
size.** That is not a tuning problem, it is a hypothesis violation, and it explains — post
hoc but cleanly — why TRAQ splits α and calibrates the *answer set* (semantic clusters)
rather than the retrieval budget, and why it leaves K fixed at 20.

Take instead λ = number of capture rounds, L = 1{scope misses a gold-sufficient unit}.
More rounds can only *add* items, so the loss is monotone **by construction**. This is
exactly the coverage reader's own proposed composition, and it is valid. It is also, as far
as either that reader or the frontier reader could establish, absent from the published
record — capture-recapture population estimation and conformal risk control have not been
composed anywhere. That is a genuine candidate contribution, and its validity rests
entirely on the monotonicity argument above, which is one line and checkable.

**The residual honesty requirement.** CRC's guarantee is *marginal* over the calibration
distribution and assumes exchangeability. L4's namespace-per-tenant design breaks that
assumption in the obvious way — a tenant whose corpus is 10⁴ nodes and a tenant whose
corpus is 10⁷ nodes are not exchangeable draws — so calibration must be **per workspace**,
which bounds how small a tenant can be before its own calibration set is too thin to
certify anything. That threshold is unmeasured and should be reported as a hard "cannot
certify" rather than borrowed from the fleet.

---

## 5. Compression: reconciling a 39-point collapse with a 2–3× win

The compression reader and the frontier reader appear to contradict each other outright:

- Li, Peng & Chen (CustomNLP4U @ ACL 2026, pp.202–215) — the only controlled
  citation-grounding study anywhere — measure LLMLingua-2 at retention 1.00→0.20 costing
  RougeLsum −2.19 and QA-F1 −4.27 but **citation_rec −39.15 and citation_prec −51.58**.
  Their citation-aware fix restores grounding (−0.30 / −1.16) and buys **2.6% token
  reduction**.
- arXiv:2511.17908 reports **2–3× context reduction at a target coverage level with
  downstream ARGUE-F1 improving**.

They are not in conflict; they operate at different granularities, and the reconciliation
is the chapter's operational rule. LLMLingua-2 performs **token-level rewriting** — it
edits below the granularity a citation points at, so the verbatim span an evidence_span
references stops existing. Conformal filtering performs **unit-level dropping** — surviving
units are byte-identical. **The 2–3× is available if and only if reduction is unit-dropping.
Every token-level or soft-token (xRAG/REFRAG/Gist-class) method is disqualified by the
R10/R11 citation-and-NLI contract, not by its accuracy numbers.**

Then the arithmetic, on our own pack (RAG_MAX_EVIDENCE=55, RAG_UNIT_CHARS=500):

- evidence region ≈ 55 × 500 = 27,500 chars ≈ **6,900 tokens** (4 chars/token)
- the compression literature's headline operating point (8k→2k, 4×) lands at **~14 units**
- our lowest measured depth is 30 units, scoring 80% vs depth 60's 85%

**The general-purpose compression literature's target operating point is off the bottom of
our measured curve entirely.** The reachable ratio for CARTOGRAPH is ~2× (60→30 units),
and 2× is what conformal filtering's own measured range starts at. So the honest statement
of the compression opportunity is: **about 2×, by dropping units, costing an unknown amount
bounded by our judge's noise floor.**

That floor matters. Our own §0bn measurement puts the rubric judge's run-to-run band at
**±6pp** — the same baseline re-measured 46.6 → 40.4 on identical items. The depth-60 vs
depth-30 gap is 5pp, *inside* that band. Therefore: **the conformal 2–3× must be evaluated
with the paired per-question protocol and an exact sign test on discordant pairs (§0bn's
own method), never with an unpaired judged average**, because the effect it claims maps
onto a judged delta at or below the noise floor. Four iterations were burned on exactly
this mistake once already.

The same floor lets us triage the literature. Deterministic metrics (EM/F1 against fixed
gold, token counts, LM-call counts) carry no judge noise: FLARE's negative-value result
(StrategyQA 72.9→68.6 EM; DRAGIN's independent reproduction HotpotQA 0.223→0.180, IIRC
0.168→0.138) **survives**; the entropy gate's 1.3–2.0 vs up to 80 LM calls **survives**;
conformal's token ratio **survives**. LLM-judged deltas below ~6pp do not — which retires
LongLLMLingua's 1–2 point reordering gain as unmeasurable in our harness, and means we
cannot verify DARTH's ~5%-from-oracle claim either way.

---

## 6. The pack is not a ranked list

Two readers converge on pack *shape* mattering more than pack *size*, and our own data
gives the larger effect. §0bn's split — the **timeline** carrying every mention as one tight
line, the **evidence** carrying the top ~55 at full text — was worth **+17.4 points**, an
order of magnitude above LongLLMLingua's reordering ablation. The generalisable rule:
**completeness and focus belong in different regions of the pack, not in different
positions of one ranked list.** Ordering research assumes one list; our largest measured
win came from refusing that premise.

This creates a unit-granularity question the compression reader answers one way ("never
below the ~500-char extractive chunk") and the hypergraph reader answers the other
("co-extracted triples should be one retrieval unit — a `fact_group_id` on rows we already
write, since the k triples already share source_signal_id"). Adjudication: **the unit of
dropping and the unit of citation must be the same object, and it should be the largest
object that is atomic for grounding.** An n-ary fact group is atomic. Dropping one
participant of a co-extracted n-ary fact is a *silent semantic corruption that passes every
existing gate* — the surviving triple is still verbatim, still entailed by its source, still
correctly cited. MiniCheck cannot see it. The NLI gate cannot see it. This is a compression
failure mode nobody in the literature has named, it is created specifically by unit-dropping
(the only compression mode we are allowed to use), and it is closed for free by making
`fact_group_id` the drop unit.

Contradiction preservation is the other invariant. Our §0br cites (as "published"; the
primary citation was not re-verified in this chapter — **UNVERIFIED**) that one supporting
passage yields 82.9–97.6% correct while two contradictory passages under a naive prompt
yield **2.1–10%**. If that ratio is even approximately right, silently dropping one side of
a detected conflict during a budget pass is the single highest-stakes error the answer layer
can make. Conflict detection must therefore be a **pre-compression gate**, and a detected
conflict must make both sides undroppable — which our `verify.py` conflict detector
already produces and the pack assembler does not yet consume as a constraint.

---

## 7. When to sweep again

Two readers agree and one clarifies the cost. Vashurin et al. (ACL 2025, arXiv:2501.12835),
a 35-method / 6-dataset controlled comparison, find unsupervised **mean predictive entropy**
matches trained routers (Adaptive-RAG) on both QA accuracy and self-knowledge ROC-AUC at
**1.3–2.0 LM calls/question vs 9.9–14.6 (SeaKR) and 53–80 (RowenHybrid)**. DARTH (SIGMOD
2025) shows the best published *learned* early-terminator misses its declared recall target
on **13% of queries with no signal to the caller** (its baselines: 21–28%). And FLARE
demonstrates twice, on two backbones, that a mistimed round scores *below no retrieval*.

Combined: **use a cheap training-free statistic, make the gate precision-biased, and never
let a learned threshold be the sole gate on a numeric coverage target.** A second sweep is
a negative-value option, not a free one.

There is also an experiment the field has not run and we have half-run. No paper in this
literature holds **total retrieved token budget constant** when comparing iterative vs
single-shot retrieval — so Adaptive-RAG's 2.08-step gain is confounded with retrieving ~2×
the passages. Our depth sweep is the single-shot arm of exactly that experiment, and it is
non-monotone. The missing arm is one line of configuration: **two rounds of 30 vs one round
of 60, matched tokens, paired sign test.** If the iterative arm does not beat 85%, the
field's "iteration helps" credit is substantially a token-budget artifact, and our L3 should
stop sweeping twice.

---

## 8. Proving it: the panel, the estimator, and the slice arithmetic

The eval reader's two-tier design is right and its arithmetic needs finishing.

**Tier 1 — the canary panel.** A few hundred multi-hop questions built by MuSiQue-style
composition-graph walking over typed edges from a *frozen prior snapshot* (TACL 2022,
arXiv:2108.00573), CRAG-style snapshot-stamped for staleness (NeurIPS 2024,
arXiv:2406.04744), STaRK-style multi-judge certified (NeurIPS 2024, arXiv:2404.13207). This
is the **only** place exhaustive pooling happens, and it is reused across every system
variant.

**Tier 2 — prediction-powered inference** (Angelopoulos et al., *Science* 382, 2023,
arXiv:2301.09633) over production traffic, using the grounding judge as the predictor and
the panel as the gold sample. PPI's guarantee holds *regardless of predictor quality* — a
miscalibrated predictor widens the interval rather than invalidating it. Its measured gold
reductions at matched CI width were 60% (AlphaFold) and 58% (galaxy classification), so
**a 300-query panel buys roughly what ~750 classically-judged queries would**, and every
number becomes "X% ± Y% at 95%" instead of a point estimate.

**The slice arithmetic nobody did.** The reader adopts a ~100–150 gold-labels-per-cell floor
from ARES (domain-general, **not validated for KG multi-hop QA — UNVERIFIED**) and lists five
slice dimensions: hop count, entity degree, tenant-scope, router intent, snapshot age. A
single 2-way cross — hop {2,3,4} × degree {hub, tail} — is 6 cells × 100 = **600 gold
queries**, already double a "few hundred" panel. Therefore: **report one slicing dimension
at a time (3–6 cells, 300–600 labels); mark every 2-way cross as diagnostic-only.** Growing
the panel to support richer slicing is the direct trade, and the re-certification cost of a
panel against a freshly re-cut 3×10⁹ base is unmeasured at any scale.

**The one PPI failure mode with no guard.** PPI tolerates a *noisy* predictor. It does not
tolerate a predictor whose errors **correlate with the quantity being measured** — which is
exactly what a grounding judge does when the retriever and the judge share an embedding
model. This is the same self-referential trap §0bg already caught once (the judge and one
contestant shared EmbeddingGemma, systematically favouring the dense leg). The panel's
judgments must therefore come from a model **not** in the retrieval path.

**And the whole certificate is void under drift.** The failure-modes reader documents two
silent-recall mechanisms with zero error signal: embedding-vintage mixing and tombstone
accumulation. Nothing in L0–L4 detects either. The cheap fix reuses infrastructure we
already need: **re-run the canary panel's *retrieval* (not its judgment — no new gold
labels) after every base rebuild, compare nDCG@10 against the frozen prior, and block
promotion on a drop beyond the panel's own bootstrap CI.** The panel becomes the drift
alarm at zero marginal labelling cost.

---

## 9. The certificate is an attack surface

No reader connects these two facts. Our coverage receipt names unretrieved relevant ids
(§0ba: "61 named unretrieved relevant ids"). And Liu et al. (arXiv:2405.20446) measure
crafted-prompt membership inference against RAG retrieval stores at **AUC-ROC 0.80
black-box / 0.90 gray-box, peaking at 0.99**.

A coverage certificate that enumerates what was *not* retrieved is a stronger membership
oracle than the pack itself — it discloses existence without disclosing content, which is
precisely the signal an MIA needs and precisely the signal a redaction cannot remove.
**Every id in a coverage receipt must pass the same authorisation check as a unit in the
pack**, and the receipt must degrade to counts-only when it cannot. This is a one-line
requirement with no measured cost, and it is currently absent.

---

## 10. What CARTOGRAPH should do differently

1. **Stop reporting population recall as the coverage certificate.** Report it as an *upper*
   bound (Chao) that can trigger a THIN verdict and continue a sweep, never authorise a stop.
2. **Move the certified object to the scope.** λ = capture rounds, L = 1{scope misses a
   gold-sufficient unit}; monotone by construction, so conformal risk control applies.
   Calibrate per workspace; report "cannot certify" below the calibration-size threshold.
3. **Never conformally certify answer correctness as a function of pack size** — our own
   depth sweep (80/85/83/82/82) violates CRC's monotonicity hypothesis outright.
4. **Add a genuinely independent third capture.** The graph leg is a deterministic function
   of the dense leg's hits; the current three-list estimator is a two-list estimator wearing
   a third list.
5. **Compress only by dropping whole units, and make the unit `fact_group_id`.** Ban
   token-level and soft-token compression by contract, not by benchmark. Expect ~2×, not 4–20×.
6. **Evaluate any compression change with the paired sign-test protocol.** The claimed effect
   sits at or below the ±6pp judge band; an unpaired average cannot see it.
7. **Make detected contradictions undroppable** — a pre-compression gate the pack assembler
   consumes as a hard constraint.
8. **Gate the second sweep on mean predictive entropy**, precision-biased; a mistimed round
   is measurably worse than none.
9. **Run the matched-token-budget experiment** (2×30 vs 1×60). We already own the single-shot
   arm; the field owns neither.
10. **Panel + PPI, one slice dimension at a time**, judged by a model outside the retrieval
    path, and re-run as the post-rebuild drift alarm.
11. **Authorise every id in a coverage receipt.**

The through-line: at this scale the answer layer cannot prove it found everything. It can
prove it *looked* to a calibrated standard, and it can prove every word it wrote is
attached to something it actually read. Those two claims are certifiable, cheap, and — this
is the part the literature keeps missing — sufficient.
