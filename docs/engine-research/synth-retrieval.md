# Synthesis — The Retrieval Algorithm

**Scope:** the plan-and-expand engine. How a question becomes a plan, how the plan becomes a bounded
traversal, when the traversal stops, how we know what it missed, and what reaches the model.

**Thesis in one paragraph.** Thirty readers surveyed adaptive traversal, progressive retrieval, retrieval
planning, and symbolic-neural hybrids, and the literature's own numbers converge on a conclusion none of
those papers state: at 3×10⁹ nodes the objective function most of this work optimises — recall of a
topically-relevant population — becomes arithmetically incoherent, and the resource that actually binds is
not milliseconds but **LLM calls**. Both facts push the design the same way. The plan must be emitted once,
in a grammar-constrained form, from a live statistics catalog; the expansion must be deterministic and
bounded; the stop must be analytic where a bound exists and conformal where a guarantee is demanded; and
the evidence pack must be scored on *sufficiency*, not coverage. Everything else in this chapter is the
arithmetic that forces those four choices.

---

## 1. The objective is mis-specified at 3×10⁹, and the namespace boundary is what rescues it

Our own coverage probe measured **219–1,056 relevant records per query on a 22,607-node graph** (§0bg), i.e.
1–5% selectivity. The evaluation reader extrapolated homothetically to the 3×10⁹ target: ×132,703 gives
**29.1M–140.1M relevant records for a single query**. Against our measured optimal pack depth of 60 units
(§0bm LoCoMo sweep), that is a recall of **4.3×10⁻⁷ to 2.1×10⁻⁶**. At the canary panel's pooling depth of
200 it is 6.9×10⁻⁶. No retriever quality improvement moves those numbers; they are set by the ratio of pack
depth to population size.

This is not a reason to despair — it is a reason to notice that **the L4 namespace-per-tenant boundary is a
retrieval-quality mechanism, not merely an isolation mechanism**, and that has not been said anywhere in the
design so far. The security reader's own arithmetic puts the corpus at ~3,000 tenants of ~10⁶ nodes each
(3×10⁹ / 10⁶). A tenant-scoped query therefore searches 10⁶ nodes, which is **44.2×** our measured graph, not
132,703×. Re-running the extrapolation inside a namespace: **9,680–46,700 relevant records per query**,
recall@60 = **0.13%–0.62%**, recall@200 = **0.43%–2.07%**. Still small, but three to four orders of magnitude
saner, and — critically — **flat in total corpus size**. A tenant's query does not get harder because another
tenant onboarded.

**DERIVED, and this is the chapter's most consequential structural claim:** CARTOGRAPH has two retrieval
regimes with fundamentally different mathematics, and the planner must classify which one it is in before it
does anything else.

| regime | search population | relevant set / query | recall@60 | governing constraint |
|---|---|---|---|---|
| tenant-scoped | ~10⁶ nodes | 9,680–46,700 (DERIVED) | 0.13–0.62% | flat in N; ordinary IR |
| shared-base / cross-tenant | 3×10⁹ nodes | 29.1M–140.1M (DERIVED) | 4×10⁻⁷–2×10⁻⁶ | recall@k is meaningless |

The consequence for the *algorithm*: in the shared-base regime, "did we retrieve the relevant items" is not
an answerable question and should stop being asked. The replacement objective — **PROPOSED** — is
**answer-sufficiency at depth k**: the fraction of queries for which the assembled pack entails the answer
under the MiniCheck-class grounding gate we already run at R11. This is measurable on the canary panel,
extrapolable to production traffic by prediction-powered inference (Angelopoulos et al., *Science* 382, 2023
— 58–60% fewer gold labels at matched CI width), and, unlike recall@k, **does not degrade mechanically as the
corpus grows**. A pack that entails the answer is sufficient whether the population it was drawn from held
1,000 or 100 million topical neighbours.

This reframing also disposes of a live conflict between two readers. The adaptive-traversal reader proposed
the conformal context filter (Chakraborty et al., arXiv:2511.17908 — 2–3× context reduction at a target
coverage level, ARGUE-F1 *improving* under strict filtering) to cut our ~55–64-unit pack toward 20–32 units.
But our own depth sweep says 30 units costs **5 accuracy points** versus 60 (LoCoMo: 30→80%, 60→85%, 90→83%,
120→82%, full-context→82%). **Adjudication:** the 2–3× is a reduction from *that paper's* baseline on news
collections, not from an already-tuned optimum; applying the ratio to our 60 is a category error. Conformal
calibration's correct use is to make 60 a *calibrated per-intent, per-regime* number that can move **up as
well as down** — the shared-base regime almost certainly wants more than 60, and nothing currently lets it ask.

---

## 2. The latency currency is LLM calls, not milliseconds

Our shipped fast lane retrieves in **31 ms** (nDCG@10 0.846, MRR 0.903) — 70 ms cold on a novel query. Our
own planner-class LLM call, measured in this codebase, costs **1.5–5 s** (§0ax first-token 1.51 s median;
§0q high-effort routing adds 3–5 s/turn, occasionally 10 s). **DERIVED: one planner LLM call costs 20–160×
the entire graph retrieval it is planning.**

That ratio reorganises the whole progressive-retrieval literature. The right way to sort it is not by
"adaptive vs fixed" but by **extra LLM calls per question**, which is exactly the axis Vashurin et al.'s
35-method controlled comparison (ACL 2025, arXiv:2501.12835) already measured and which nobody else foregrounds:

| method | extra LLM decision calls | viable at our latency? |
|---|---|---|
| Mean/Max Entropy, EigValLaplacian | 1.3–2.0 total | **yes** — reuses the generation's own logits |
| DRAGIN RIND (entropy × attention × content-word) | 0 extra (single forward pass) | **yes** |
| Adaptive-RAG router | +1 (small classifier) | marginal |
| DRAGIN end-to-end | 4.1–6.3 | no |
| SeaKR (k-sample consistency) | 9.9–14.6 | **no** |
| IRCoT (≤8 reasoning steps) | up to 8 → 12–40 s | **no** |
| RowenHybrid | 53–80 | no |

And Vashurin's headline result is that the cheapest class *wins*: unsupervised uncertainty methods match
trained routers (Adaptive-RAG) and beat the complex pipelines (FLARE, SeaKR, DRAGIN) on **both** QA accuracy
and self-knowledge ROC-AUC. The expensive machinery buys nothing measurable.

**The architectural conclusion — PROPOSED, and it contradicts the shape of FLARE/IRCoT/Adaptive-RAG while
adopting their finding:** CARTOGRAPH should do **progressive retrieval without progressive prompting**. One
LLM emits one plan. A deterministic loop then expands, sweeps, saturates and stops with **zero** LLM calls
inside it — a second retrieval round costs 31 ms, which is free, whereas a second *decision* costs 50 rounds'
worth of budget. One synthesis call closes the turn. This is why the ACL local push is the right traversal
primitive and not merely a fast one: its cost is analytic, so the loop needs no oracle to know when it is done.

Two independent results confirm a mistimed extra round is *negative* value, not merely wasted: FLARE scores
**below no-retrieval** on StrategyQA in its own paper (68.6 vs 72.9 EM), and DRAGIN's independent reproduction
on a different backbone puts FLARE below no-retrieval again on HotpotQA (0.180 vs 0.223) and IIRC (0.138 vs
0.168). Two papers, two backbones, three datasets — structural, not a dataset quirk. **The re-retrieval gate
must be precision-biased with a real false-positive cost, not a free option.**

**Untested and cheap:** no paper in this literature holds total retrieved token budget constant when comparing
iterative to single-shot retrieval, so Adaptive-RAG's 2.08-step gain may be a budget artifact. We hold half
the answer already — our depth sweep is a single-shot budget sweep, and it *peaks at 60 and falls past 90*.
Running the matched-budget arm (one wide pull at the iterative arm's total tokens) is a day of work and would
settle a question the entire field has left open.

---

## 3. The plan: primitive selection, not retriever selection

Our planner is 8 intents chosen by a cheap classifier. The retrieval-planning reader is right that this is
structurally **Bao**-shaped (small curated arm set + contextual bandit, degrades gracefully because the arm
set always contains the default) rather than **Neo**-shaped (full learned plan-space search), and right that
this is the correct pole given a non-stationary streaming corpus and an auditability requirement. It is also
right about the three missing pieces: no live statistics catalog, no cost-based plan choice, no feedback loop.

But the readers collectively understate what the planner is *for*. The BEAM-1M per-ability table (§0bm) is,
read correctly, our own per-intent regression table, and it says the planner's real job is choosing a
**retrieval primitive**, not a retriever:

| ability | judged | evidence recall@30 | diagnosis |
|---|---|---|---|
| knowledge_update | 41.7% | **81.8%** | retrieval fine; *answering* fails |
| contradiction_resolution | 16.7% | **58.9%** | retrieval fine; *answering* fails |
| event_ordering | 10.0% | **3.0%** | **top-k is the wrong primitive** |
| instruction_following | 41.7% | 12.5% | scratchpad/standing-instruction, not ranking |

Event ordering at 3.0% recall is not a tuning failure. Ordering needs *every* mention of an event; a ranker
returns the *best-matching* mentions. This is the same lesson §0h already learned on the write side ("sample
to learn keys, then COUNT") and §0bn's postings index re-learned (2.8→21.7 recall on ordering). **A plan whose
only verb is `rank(query, k)` cannot answer an enumeration question at any k, at any corpus size.** So the
plan object needs at minimum four verbs — `rank`, `scan` (uncapped, order-preserving, over a filter), `push`
(ACL from anchors), `count` (aggregate over a compiled filter) — and the planner's first and highest-value
decision is which of them applies.

**Three concrete additions, in priority order:**

1. **A live statistics catalog** (an `ANALYZE` equivalent): per-workspace edge-type degree histograms and
   per-(integration, stream) cardinalities, refreshed incrementally off the streaming write path. Today
   the hub-share caps and fusion weights (d=1.0/b=0.8/g=0.3) are frozen point estimates from one offline
   sweep. Every real optimiser reads statistics before choosing a plan; ours reads constants.
2. **A pilot-cardinality probe** between routing and scan, mirroring Exqutor's exact-vs-sampling gate
   (ICDE 2026, arXiv:2512.09695 — up to four orders of magnitude, integrated into pgvector/VBASE/DuckDB).
   Reuse the §0ba coverage/saturation tool; it already produces the estimate.
3. **A grammar-constrained plan emission.** PICARD (EMNLP 2021) lifts T5-Base Spider exact-match
   57.2%→65.8% (+8.6 pp) and execution 57.9%→68.4% for ~40–50 µs/token — **against a 31 ms retrieval and a
   1.5 s model call, the constraint is free.** This is the single symbolic technique worth adopting, and it
   buys three things at once: malformed probes become unrepresentable, the plan becomes a cacheable
   structured object (so the §0r route cache generalises to plans), and a structured plan is what a
   cost-based optimiser can actually cost.

**Adjudicated negative:** do **not** revisit query expansion / HyDE / multi-query as an unconditional default.
Weller et al. found a negative correlation across 11 expansion techniques × 12 datasets × 24 models
(Query2Doc/Contriever MS MARCO nDCG@10 −14.10%; AmbigDocs Recall@100 −25.52% on high-ambiguity queries) — and
our own 12-agent fleet reached the same conclusion empirically on the web lane (§0br: entity-naming, not
expansion, is what reaches authoritative sources; `site:` lanes measured identical and were removed). Two
independent lines, same verdict. Expansion is a *costed plan alternative*, never a transformation.

**Where learning is safe:** the adaptive-traversal reader and the planning reader independently converge on
"the planner is the only defensible place for a learned policy," and both add the same guard — Bao's arm set
always contains the default, so a bad bandit degrades to today's behaviour. A learned **arm weight** is safe.
A learned **numeric threshold** is not, for the reason in §5.

---

## 4. The expansion: beam width is an information-theoretic requirement, not a tuning knob

Three independent lines land on the same number, which is the strongest convergence in this whole synthesis.

- **Our measurement:** multi-level routing loses ~8 recall points per level at beam M=1 and *recovers to
  flat-level recall* at M≥3 with boundary replication, at identical scan cost.
- **Capacity theory:** LIMIT's Theorem 1 at our design's fan-out (~100) and γ=0.1 requires **d ≥ 5.00 (k=3)
  to 7.56 (k=5)** per routing decision — versus **d ≥ 84.7** for a single flat embedding to guarantee every
  top-10 subset at n=3×10⁹. MRL-64 carries **8–13× headroom** over the per-level minimum. The beam width
  *is* the k in that bound; dropping to M=1 shrinks the per-level information budget, and the 8-point loss
  is what an under-budgeted decision looks like.
- **FlatNav** (arXiv:2412.01940) measures HNSW's hierarchy as dead weight past d≈32: no recall or latency
  gap versus a flat graph at d≥96, and flat-built is statistically indistinguishable from extracting HNSW's
  own base layer.

FlatNav appears to *contradict* our 4-level pyramid, and the hnsw-alternatives reader reads it that way.
**Adjudication:** FlatNav measures hierarchy used purely for *navigation*, where hub structure already
supplies shortcuts for free. Our pyramid is not primarily a navigation aid — it is a scoping device (topic
entry, §6 of the design brief) and a RAM-budget device (MRL-64 int8 centroids at 1.8 GB versus 3×10⁹ full
vectors on NVMe). Both things are true simultaneously: the levels earn their keep for scoping and RAM, *and*
FlatNav correctly predicts that each additional level is pure navigational cost — which is exactly the ~8
points we measured. The synthesis is **fewer, wider levels plus beam ≥3**, and the concrete falsifiable
experiment is a 2-level-wide-beam versus 4-level-beam-3 ablation at matched scan cost. It is cheap and nobody
has run it.

**Replacing the fixed beam floor.** Adaptive Beam Search (arXiv:2505.15636) stops when k discovered points
are within (1+γ) of the current node's distance, with a **provable 2/γ approximation factor depending only on
navigability — not on dimension or data distribution** — and exact recovery at γ=2, buying 30–40% fewer
distance computations at fixed recall. This is strictly better than a hand-set floor *if* navigability holds.
**The honest gap: no paper proves or measures navigability for a community-coarsened pyramid**, only for flat
greedily-built proximity graphs (where the paper itself found it holds empirically even for non-navigable
HNSW/Vamana). This is the highest-value open experiment the traversal layer has. MCGI's LID-adaptive beam
(reported by the frontier reader; arXiv id UNVERIFIED) is a second candidate with weaker guarantees.

**The push itself needs no adaptation.** ACL local push is flat at **29,411 pushes — 4.4% of the
1/(α·ε) bound — across an 11× corpus growth**, projecting to ~81,000 nodes (0.0027% of the corpus) and
**223,560 frontier edges** (×2.76 avg out-degree) at 3×10⁹. At 100 ns per resident random access that is
**8.1 ms**; at the MLP≈10 the microarchitecture reader documents as achievable, **~0.8 ms**. The traversal is
not the budget. Putting a learned stopping threshold on a primitive already using 4.4% of its own analytic
bound would trade a real guarantee for a rounding error.

Two extensions are near-free: a **time-respecting edge-relaxation filter** (one comparison per edge against
the O(1) transaction stamp — it can only *reject* relaxations, so the bound is preserved exactly), and **hub
caps on both sides of a push**, which three unrelated readers independently justify: the ER reader (one false
merge unions two adjacencies in a single union-find step, and our entity nodes are *designed* to be the
highest-degree cross-integration glue), the graph-theory reader (core nodes sit on both halves of any cut —
why type-partitioned CSR degraded 25.99→36.81 bits/edge), and the microarchitecture reader (bounded-reach
prefetchers degrade precisely on hubs).

---

## 5. The stop: a three-way adjudication

The readers disagree about how to stop, and the disagreement is resolvable on **failure mode**, not accuracy.

- **Learned (DARTH, SIGMOD 2025):** up to 14.6× on HNSW / 41.8× on IVF, within ~5% of the oracle stop — and
  **misses its own declared recall target on ~13% of queries with no signal to the caller** (its LAET/REM
  baselines: 21–28%).
- **Deterministic (Adaptive Beam Search):** smaller, unconditional 30–40% cut, with a worst-case guarantee.
- **Conformal (TRAQ arXiv:2307.04642; Chakraborty arXiv:2511.17908):** a stated coverage level, with the
  guarantee *widening the interval* rather than silently failing when the predictor is bad.

**Adjudication.** A silent 13% miss rate is disqualifying wherever a numeric target is being certified,
because the whole point of certifying a number is to know when it was not met. The rule that falls out:
**analytic where a bound exists (ACL, beam), entropy-gated where none does (second round), conformal where a
guarantee is promised to the user (pack coverage), learned never as the sole gate on a numeric target.**
DARTH is still worth running as a *shadow* signal — 6.8× average speedup is real — but it must not be the
thing that decides we are done.

---

## 6. Coverage: our own estimator is biased in the dangerous direction

Sekar & Deming (JASA 44:101–115, 1949) give the exact two-list bias: `bias(N̂)/N = q1·(p22/p21 − 1)`. If
p21 > p22 — an item found by list A is *more* likely to also be found by B — the population is
**underestimated**, and they state they expect positive dependence to be the typical case.

Our three legs are positively dependent, and we have already measured the fingerprint: the graph leg's optimal
RRF fusion weight is **0.3, not 1.0** (§0bh — uniform fusion scored nDCG@10 0.746, *below* dense-only 0.811),
which is what it looks like when a leg correlates rather than diversifies. **DERIVED consequence: our
`check_coverage`'s Chapman-style estimate is biased toward false confidence, and the measured "41% estimated
recall, THIN" on a 200-candidate pull was therefore probably optimistic — true coverage was worse.**

Two fixes, in order:

1. **Switch the point estimate to Chao's `N̂ = S + f1²/(2f2)`** (Biometrics 43:783–791, 1987), which is a
   genuine lower bound requiring **no cross-list independence assumption**, with a closed-form variance. When
   f2 is small or zero, report "coverage cannot be certified" rather than a number — this formalises the
   existing worst-of-three THIN doctrine, which is, by accident, already a partial defence against exactly
   this bias.
2. **Fix what population is being estimated.** In the shared-base regime the topical population is 29M–140M;
   an estimator certifying coverage *of that* will correctly and uselessly say THIN forever. The population
   must be the **answer-bearing** set — the units the grounding gate would accept as entailing the answer —
   which reconnects coverage to the sufficiency objective of §1.

**PROPOSED, and no published paper composes these:** wrap conformal risk control (Angelopoulos et al.,
arXiv:2208.02814) around *the number of capture rounds*, with loss `L(λ) = 1{recall at round λ < target}`.
That loss is **monotone in λ by construction** — more rounds can only add items — which is precisely the
precondition the paper proves is required (its Prop 2.2 counterexample shows the guarantee fails arbitrarily
without it). The result keeps two failure modes formally separate: a wrong population model (Chao's problem)
and an unlucky calibration set (conformal's problem), instead of compounding them into one unverifiable number.

---

## 7. The pack: select units, never rewrite tokens

One controlled study measures compression against citation grounding (Li, Peng & Chen, CustomNLP4U @ ACL 2026)
and the result is unambiguous: under LLMLingua-2 at ρ 1.00→0.20, answer metrics barely move (RougeLsum −2.19,
QA-F1 −4.27) while **citation recall collapses −39.15 and citation precision −51.58**. Their own citation-aware
fix restores grounding and achieves **~2.6% token reduction** — i.e. "safe" and "compresses 4×" have not been
shown to coexist for a system that must cite.

This looks like it contradicts Chakraborty's 2–3× conformal reduction. **It does not, and the reconciliation
is the operative rule:** LLMLingua rewrites *below* the granularity a citation points at; the conformal filter
*drops whole units*. **CARTOGRAPH's L3 may only ever reduce by unit selection at or above the ~500-char
extractive-chunk boundary** — never token-level rewriting, never soft-token/embedding substitution — because
both destroy the verbatim `evidence_span` the R10/R11 contract depends on. Free additions: place highest-
confidence units first (LongLLMLingua's reordering ablation is worth ~1–2 points on its own), never silently
drop one side of a detected contradiction, and re-verify every surviving unit against its uncompressed source
with the MiniCheck-class gate (770M params, within 0.6 points of GPT-4 at ~400× lower cost) — because the
failure mode here is an answer that is *right but uncitable*, which no answer-quality regression test detects.

---

## 8. What CARTOGRAPH does differently

1. **Replace recall@k with answer-sufficiency@k as the retrieval objective**, and report it per regime
   (tenant-scoped / shared-base). Recall@k is arithmetically dead at 3×10⁹.
2. **Make the namespace boundary a planner input.** It is what keeps the relevant-set size flat in N, and the
   planner must classify the regime before choosing anything else.
3. **One LLM call for the plan, zero inside the loop, one for synthesis.** A second retrieval round is free
   (31 ms); a second decision costs 20–160 rounds.
4. **Give the plan four verbs** — `rank`, `scan`, `push`, `count` — and emit it under a PICARD-style grammar
   constraint (~40–50 µs/token). Primitive selection, not retriever selection, is the planner's job.
5. **Build the statistics catalog and the pilot-cardinality probe.** The optimiser currently reads constants.
6. **Keep beam ≥3 until the 2-level-wide ablation says otherwise; then trial Adaptive Beam Search's (1+γ)
   rule, gated on measuring navigability on the coarsened pyramid.**
7. **Gate the second round on a zero-extra-call entropy statistic** (DRAGIN-shaped: entropy × attention ×
   content-word, scoped to named entities absent from the pack), with an explicit false-positive cost.
8. **Switch coverage to Chao, estimate the answer-bearing population, and calibrate the round count by
   conformal risk control.**
9. **Reduce the pack only by dropping whole units**, and let the calibrated depth move up as well as down.
10. **Reject:** trained logical-query embeddings (Query2Box/BetaE never measured past 86M nodes = 35× short;
    negation MRR 5.4–11.8% vs 1p 65.1%; whole-graph retraining incompatible with the L4 delta), full-graph
    rule mining (AnyBURL needed ~900 GB at Freebase scale, 14–37× our budget), and any learned threshold as a
    sole numeric gate.

## 9. Kill criteria and the honest gaps

- If the 2-level ablation matches 4-level recall at equal scan cost, the pyramid's navigational levels are
  cost and FlatNav was right about us.
- If navigability fails on the coarsened pyramid, Adaptive Beam Search's guarantee does not transfer and the
  fixed floor stays.
- If the matched-token-budget experiment shows one wide pull matching an iterative sweep, most of the
  progressive-retrieval literature's credited gain is a budget artifact — and we can run that test today.
- **Unresolved and load-bearing:** no measurement exists anywhere of the actual pairwise dependence (p21 vs
  p22) between dense, lexical and graph legs on KG data. The bias direction is a theoretically grounded
  prediction from our fusion weights, not a measurement. It is the single highest-value next experiment.
- **UNVERIFIED throughout:** MCGI's arXiv id and GraphCSR's numbers reached us as snippets only; TRIM
  (SIGMOD'26) is paywalled and is the one result that could contradict our own triangle-inequality finding.
