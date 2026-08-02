# Learned and Adaptive Traversal Policies

**Scope:** every point in CARTOGRAPH's stack where a traversal has to decide *when to stop* rather than
*where to go next* — L1's beam width across the community pyramid, L2's ACL local-push frontier, L3's
evidence-pack size — and whether that decision should be a fixed budget, a deterministic per-query rule,
a statistically calibrated (conformal) rule, or a trained model.
**Bottom line up front:** the field has now built all four, on the same problem, and measured them
against each other. The result is not "learned wins" — it is a **strict ordering by where a structural
guarantee exists**. Where a worst-case bound can be proved from the traversal's own topology (graph
navigability), a **deterministic distance-based rule beats both the learned and the fixed-budget rule**
at *comparable* speed and *zero* training/maintenance cost, and it cannot silently under-deliver
([Al-Jazzazi et al., arXiv:2505.15636](https://arxiv.org/abs/2505.15636)). Where no such structural bound
exists but the problem is a **set-coverage** problem (how many evidence units to keep, not which node to
visit next), a **conformal calibration matches or beats a trained regressor's compression ratio while
adding a falsifiable statistical guarantee** ([Chakraborty et al., arXiv:2511.17908](https://arxiv.org/abs/2511.17908);
[Li et al./TRAQ, arXiv:2307.04642](https://arxiv.org/abs/2307.04642)). Only where the decision is a small,
recoverable **policy choice** — which retrieval arm, whether to issue another hop — does a fully learned
component (GBDT threshold, RL policy) earn its keep, and even there the best published number is a
regressor that is measurably, admittedly wrong on **13% of its own queries**
([Chatzakis et al./DARTH, arXiv:2505.19001](https://arxiv.org/abs/2505.19001)) — a failure mode with no
analogue in the deterministic or conformal cases, because both of those *know when their assumptions are
violated* and the learned regressor does not.

---

## 1. The stopping-rule landscape: learned vs. deterministic, on the identical problem

Graph-based ANN search (HNSW, DiskANN's Vamana, NSG) has one universal knob: when does beam/frontier
expansion stop? The default answer is a **fixed budget** — `ef_search`, beam width `k`, or a hop cap —
set once, query-independent, and wrong for every query that isn't average. Two 2025 lines of work attack
this from opposite philosophies.

**Learned (GBDT regression).** DARTH ([Chatzakis, Papakonstantinou, Palpanas, SIGMOD 2025,
arXiv:2505.19001](https://arxiv.org/abs/2505.19001)) trains a LightGBM gradient-boosted tree to *predict
current recall* at every search step from 11 features (distance to the closest/first/furthest candidate;
mean/variance/percentiles of the candidate-set distance distribution; steps taken; distance calculations
so far), then stops the instant predicted recall crosses a user-declared target. This is the direct
descendant of LAET ([Li, Zhang, Andersen, He, SIGMOD 2020](https://dblp.org/rec/conf/sigmod/LiZAH20) —
the paper that established learned early termination as a technique), and DARTH is explicitly benchmarked
against it. Measured, five datasets up to 100M vectors (SIFT100M, DEEP100M, T2I100M, GLOVE1M, GIST1M),
recall targets 0.80–0.99: **up to 14.6× speedup on HNSW (median 5.7×, average 6.8×) and up to 41.8× on
IVF (median 8.1×, average 13.6×)** versus exhaustive search without early termination, at **on average
only 5% more distance computations than the *optimal* (oracle) stopping point.** That last number is
genuinely strong — a regressor within 5% of an oracle is a good regressor.

But the paper also reports the number that matters for a 3×10⁹-node, no-accuracy-loss system: **DARTH
misses its own declared recall target on ~13% of queries** — and it reports this as an *improvement*,
because LAET and a re-implemented statistical baseline (REM) miss on **21–28%**, and both "show dramatic
performance degradation" under harder, noisier query workloads. Read that plainly: the state-of-the-art
learned early-termination method, evaluated by the authors who built it, silently returns fewer than the
requested number of correct results on roughly one in eight queries, with **nothing in the query response
that says so.** A caller cannot distinguish a correctly-terminated query from a mis-terminated one without
independently re-running it at exhaustive settings — which defeats the entire point.

**Deterministic (distance-based, provably bounded).** Adaptive Beam Search
([Al-Jazzazi, Diwan, Gou, Musco, Musco, Suel, arXiv:2505.15636](https://arxiv.org/abs/2505.15636)) replaces
the fixed-width stopping condition with a purely geometric one: stop expanding node `x` the moment `k`
already-discovered points are within a factor `(1+γ)` of `x`'s own distance to the query. **Theorem 1**
proves that on any *navigable* graph, for `0 < γ ≤ 2`, every node *not* in the returned set is at distance
at least `(γ/2)·max_{j∈returned}d(q,j)` — a `2/γ` approximation factor that is **exact nearest-neighbor
recovery at γ=2**, holds in *any* metric space, and depends on **neither dimension nor data distribution**
— only on navigability, a structural property of the graph. Measured on navigable graphs (SIFT1M, DEEP96,
MNIST, k∈{1,10}): **30–40% fewer distance computations than standard beam search at fixed recall**.
Measured on the graphs actually used in production — HNSW, Vamana, NSG, EFANNA, none of which are
*provably* navigable — the method still wins consistently, with gains ranging from marginal up to **2×**
on MNIST, because these graphs are "approximately navigable in practical settings" even though the proof
does not cover them.

This is a smaller average speedup than DARTH's (30–40% vs. DARTH's median 5.7–8.1×), but it is a
**strictly different kind of number**: a worst-case guarantee that holds unconditionally, requires zero
calibration data or retraining as the corpus/query distribution drifts, and carries zero risk of an
undetected out-of-distribution miss. DARTH's guarantee is empirical and conditional on the training
distribution; Adaptive Beam Search's is a theorem.

## 2. Set-coverage stopping: conformal calibration, not a threshold on one query

L1/L2-style "which node is close enough" stopping is not the only shape this problem takes. CARTOGRAPH's
L3 evidence pack is a different decision: not *when is this one search done*, but *how many retrieved
units, from a heterogeneous mix of legs (dense + BM25 + graph-hop), should be handed to the answering
LLM.* This is a **set-coverage** problem, and the tool built for it is conformal prediction, not a
per-query distance heuristic (no navigability-style structural bound exists over a fused, heterogeneous
ranking).

**TRAQ** ([Li, Park, Lee, Bastani, arXiv:2307.04642](https://arxiv.org/abs/2307.04642)) is the first
end-to-end statistical correctness guarantee for RAG: `Pr(correct answer ∈ returned set) ≥ 1−α`, split as
`α = α_Ret + α_LLM` across a conformally-calibrated retrieval stage and a conformally-calibrated generation
stage (sampling `M=30` responses per passage, clustering by semantic equivalence — `α_LLM` bounds the
surviving-cluster count). Bayesian optimization then *minimizes* set size under the coverage constraint,
cutting prediction-set size **16.2% versus an un-optimized ablation** at held coverage. Notably the
retrieval side still uses a **fixed `K=20`** — TRAQ calibrates *which* answer clusters to keep, not how
many passages to fetch, leaving the traversal-budget question itself uncalibrated.

**Context Engineering for RAG** ([Chakraborty, Yang, Khashabi, Lawrie, Duh,
arXiv:2511.17908](https://arxiv.org/abs/2511.17908)) closes exactly that gap: a *coverage-controlled
filtering* layer that decides how much retrieved context to keep with a guarantee that a target fraction
of relevant evidence is retained, using either embedding- or LLM-based nonconformity scores, model-agnostic
and requiring no training. Measured on NeuCLIR and RAGTIME: **"conformal filtering consistently meets its
target coverage"** and **reduces retained context 2–3×** relative to unfiltered retrieval, with downstream
factual accuracy (ARGUE F1) *improving* under strict filtering — i.e., most of what a fixed-size pack
carries is redundant, and a calibrated stop finds that redundancy without a trained scorer.

**Does the learned stopping rule beat the conformal one, then?** DARTH's raw speedup numbers (median
5.7–8.1×) look larger than anything reported for conformal filtering (2–3×), but the two are not measuring
the same axis: DARTH accelerates a *search*, the conformal methods right-size a *result set already in
hand*. The fairer comparison is DARTH vs. the deterministic Adaptive Beam Search (both accelerate the same
search), and there no learned set-size predictor is even reported for the RAG-context-sizing problem —
telling in itself, since that literature converged on conformal calibration rather than a trained
regressor, likely because the coverage target there is an externally-declared correctness contract, exactly
what conformal prediction was built for. The honest answer: **a learned rule wins on raw average speed
when the query distribution is stable and well-sampled by training data; a calibrated rule — deterministic
where a structural bound exists, conformal where only a statistical one does — wins on every axis that
matters at 3×10⁹ nodes under a no-accuracy-loss mandate: reliability, auditability, zero maintenance under
drift.**

## 3. Learned *policies*, not thresholds: RL for how many hops, which arm

A different class of adaptive-traversal work does not learn a stopping *statistic* — it learns the whole
*decision to keep going*, as a multi-turn RL policy. This is CARTOGRAPH's L1/planner-level question:
which retrieval strategy, how many hops, when is another round of graph exploration worth its cost.

**Graph-R1** ([Luo et al., arXiv:2507.21892](https://arxiv.org/abs/2507.21892); see also
`10-learned-neural.md` for its full per-dataset F1 breakdown) trains an agentic GraphRAG policy with GRPO
over a `think → continue-or-terminate → query+retrieve or answer` action factorization, averaging
**2.3–2.5 interaction turns** per query at 1200–1500 tokens/turn. The reward gates the answer-quality
signal on a valid `think-query-retrieve` format (`0.5`/step capped at `1.0`) so the policy cannot game
efficiency by skipping structure. Net effect: **57.82 average F1 across six QA datasets vs. 29.40 for
HyperGraphRAG** (fixed, non-agentic single-shot retrieval) and vs. **46.19 for Search-R1** and **42.29 for
R1-Searcher** (RL-enhanced but non-graph baselines), at **7.0s/query** (faster than HyperGraphRAG's 9.6s)
and **$0 generation cost** against competitors' **$8.76 per 1K queries**. The size of this gain — roughly
double the F1 of the best fixed-retrieval baseline — is the strongest evidence in this chapter that
*adaptive, multi-round* traversal beats a *fixed* one, when the decision being learned is coarse
(retrieve again vs. stop and answer) rather than a fine numeric threshold.

**Search-on-Graph-R1** ([Sun, Yu, Mo, Su, Hui, Liu, Nie, arXiv:2607.18481](https://arxiv.org/abs/2607.18481))
isolates the *stopping* half of that policy. It SFTs an 8B model on teacher-scaffolded traversals (a
frontier LLM given the gold SPARQL path, so trajectories are grounded by construction), then applies GRPO
with reward `= exact_match × f(turns)`, where the turn-count efficiency factor `f` is applied **only among
already-correct rollouts** — an incorrect trajectory scores zero regardless of length, so the policy
cannot game efficiency at the cost of correctness. Measured on WebQSP/CWQ/GrailQA: accuracy **matches or
exceeds** both the SFT initialization and every frontier-LLM baseline (WebQSP 91.7% vs. 91.3%; CWQ 88.7%
vs. GPT-4-based LMP's 82.2%), while **average search calls on correctly-answered queries drop 15% (WebQSP),
10% (GrailQA), 4% (CWQ)** relative to the SFT baseline — RL reaches the same or a better answer in fewer
hops, not a worse one faster. This is the cleanest "gain over a fixed budget" number in the traversal-
policy literature: single-digit-to-15% hop reduction at equal-or-better accuracy, an order of magnitude
smaller than ANN early-termination's speedups, because a multi-hop KGQA trajectory has far fewer degrees
of freedom to trim than a beam search over millions of candidates.

**Bandit routing across retrieval arms.** For CARTOGRAPH's coarser question — dense vs. sparse vs.
graph-hop vs. escalate-to-investigation — a bandit over a small, fixed arm set is the right complexity
class, not a full RL policy. A multi-objective MAB over three retrieval methods (dense embedding search,
SPARQL-style structured query, LLM-driven graph traversal), scalarized via the Generalized Gini Index to
balance accuracy against latency ([Tang, Li, Du, Xie, arXiv:2412.07618](https://arxiv.org/abs/2412.07618)),
measured on WebQSP (86.64% hit / 75.60% recall) and CWQ (79.35% / 72.02%) — modest but consistent gains
over the best static per-query router (86.20%/75.03%, 78.53%/71.52%). The real payoff shows under
**simulated non-stationarity** (a mid-deployment retriever swap; a WebQSP→CWQ domain shift), where the
bandit adapts online via per-query gradient updates on the GGI loss. The paper reports no regret bound —
unlike Adaptive Beam Search's theorem, this guarantee is purely empirical.

## 4. What this means for CARTOGRAPH's L0–L3, and what is genuinely open

**L2 (ACL local push) should not get a learned or even a conformal stopping rule.** It already has the
strongest guarantee in this entire chapter: cost `O(1/(α·ε_max))`, *independent of n*, proved analytically,
not calibrated. This session's own measurement — **~29,411 pushes flat, 4.4% of the theoretical bound, at
scales spanning an 11× growth in n**, projecting to **~81,000 nodes touched at 3×10⁹ (0.0027% of the
corpus)** — shows L2 is already, structurally, an early-terminating traversal. Layering a GBDT or RL
stopping predictor on top would add calibration risk to a component that provably does not need it; the
marginal absolute savings on 0.0027%-of-corpus work are not worth a silent-failure surface.

**L1 (the community pyramid beam) is the strongest candidate for the deterministic distance-adaptive rule,
not a learned one.** This session's own beam sweep found flat-level recall recoverable only at fixed
`beam ≥ 3` with boundary replication — i.e., a per-query-invariant fixed budget already loses recall at
low beam and pays uniformly at high beam, exactly the inefficiency Adaptive Beam Search's γ-based rule is
built to remove. **PROPOSED, not yet measured on CARTOGRAPH's own topology:** replace the fixed `beam ≥ 3`
schedule with the `(1+γ)`-relative distance stopping condition at each pyramid level, which needs no
retraining as the corpus grows and cannot silently under-deliver — *if* navigability transfers from a flat
proximity graph to a coarsened community hierarchy, which the source paper does not establish and which is
a genuinely open question: our pyramid's inter-level edges are formed by community membership, not by
greedy-routing construction, so the navigability proof's preconditions are unverified for this structure.
This is a concrete, falsifiable follow-on experiment, not a claim.

**L3 (evidence-pack sizing) is exactly the set-coverage case conformal filtering was built for.** The
saturating-sweep stop already in the design (§10-context-compression's territory begins *after* this
point — that chapter compresses tokens *within* an already-selected pack; this decision selects *how many
units* enter the pack in the first place) is a heuristic marginal-information stop with no coverage
guarantee. **DERIVED, flagged as untested:** if the measured 2–3× context reduction from
arXiv:2511.17908 transfers to CARTOGRAPH's own `RAG_MAX_EVIDENCE≈55–64`-unit packs (the shipped BEAM-1M
configuration), a conformally-calibrated evidence budget could plausibly reach **~20–32 units at a stated
coverage guarantee** rather than an unguaranteed saturation heuristic — this is an extrapolation from an
external benchmark, not a CARTOGRAPH measurement, and the two corpora (NeuCLIR/RAGTIME news collections
vs. a heterogeneous 18-integration company KG) differ enough that the ratio should be re-measured, not
assumed.

**The planner (which retrieval strategy, whether to escalate to a second hop) is the one place a fully
learned policy is defensible**, because the action space is small (a handful of strategies, not millions
of candidate nodes), a wrong choice is *recoverable* (fall back to a broader scan), and the measured gains
are large enough to be worth it — Graph-R1's roughly 2× F1 lift over fixed single-shot retrieval, and
Search-on-Graph-R1's accuracy-neutral 4–15% hop reduction. This maps to exactly the layer CARTOGRAPH's own
`planner.py` already occupies (one cheap call choosing among a fixed set of intents), and the literature
here says: keep the classifier small, gate any efficiency reward on correctness first (the one design
choice both Graph-R1 and Search-on-Graph-R1 share and both call out explicitly), and never let it be the
sole gate on a numeric coverage target.

## 5. What breaks specifically at 3×10⁹ nodes, and the risk that generalizes across all of this

None of the learned-threshold papers above were evaluated past ~100M points (DARTH's largest set is
SIFT100M/DEEP100M/T2I100M). A GBDT trained on distance-distribution features at 100M scale faces two
compounding risks at 3×10⁹: (1) the feature distributions shift — mean/variance/percentile statistics of a
candidate set over a 30× larger corpus are not the statistics the model was fit on, and nothing in DARTH's
design detects this drift at inference time; (2) CARTOGRAPH's L4 namespace-per-tenant partitioning means
the "corpus" a query actually searches is a single tenant's slice, which can be orders of magnitude
smaller *or* larger than the training corpus depending on tenant size — one global regressor is calibrated
for no tenant in particular. The cardinality-estimation literature in query optimizers documents the
identical failure mode in a mature, independently-audited setting: models "violate fundamental logical
principles such as monotonicity" ([MonoM, arXiv:2512.22122](https://arxiv.org/abs/2512.22122)), accuracy
"drops as soon as we add joins" in zero-shot transfer
([CardBench, arXiv:2408.16170](https://arxiv.org/abs/2408.16170)), and models "degrade significantly when
evaluated on queries that are slightly different" from training
([Flow-Loss, arXiv:2101.04964](https://arxiv.org/abs/2101.04964)). DARTH's own 13% miss rate is this same
failure mode, measured on the exact problem this chapter is about, by the people who built the mitigation.
Adaptive Beam Search and the conformal methods carry their own real risk at scale too — navigability may
not hold on an arbitrary graph construction, and conformal validity requires the calibration and test
distributions to be exchangeable, which per-tenant skew or a sudden corpus shift can violate — but in both
cases the *assumption that can fail* is named, checkable, and produces a **known, boundable** consequence,
not a silent one. That is the property this chapter recommends CARTOGRAPH optimize for: not "is the
traversal policy adaptive," which every mechanism here achieves, but "when this policy's assumption
breaks, does the system find out."
