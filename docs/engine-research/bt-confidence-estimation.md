# Certified retrieval beyond conformal: what is actually missing

## 1. What the published frontier actually certifies

The exact quantifier structure is the whole question, so read primary sources rather than
summaries. **ConANN** (Horchidan, Zeiher, Boström, Carbone, PVLDB 19(1):29-42, 2025/VLDB 2026)
treats IVF clusters as "labels," scores by distance to the *k*-th neighbour after probing *p*
clusters, and calibrates with **Conformal Risk Control** (Angelopoulos et al., 2024) rather than
split conformal because CRC handles any monotone-in-λ loss and FNR is monotone in clusters
probed. CRC's guarantee, verified from the paper's own Eq. 4-5, is

  E[ f(C_λ̂(X_{M+1}), Y_{M+1}) ] ≤ α,

an **expectation** taken jointly over the calibration draw *and* the test point, with a
finite-sample bias correction M/(M+1) + B/(M+1)·1/M that does **not** convert this into a
high-probability-over-calibration statement. This is a **marginal** guarantee: a claim about
the average query, holding because calibration and test queries are exchangeable draws from
one distribution. Its "ground truth" is **exact k-NN in the same vector space** — computable
offline for any calibration query. **TRAQ** (Li, Park, Lee, Bastani, NAACL 2024) is the same
shape at the RAG level: Theorem 3 states Pr_{(q,r*)~D}(r* ∈ C_Agg(q)) ≥ 1-α, composed by union
bound (α = α_Ret + α_LLM) across a retrieval-stage and a generation-stage conformal set — a
useful compositional pattern I reuse in §9 — and it also ships a **training-conditional (PAC)
variant in an appendix**, treated as a secondary refinement rather than the headline. **C-RAG**
(ICML 2024, arXiv:2402.03181) is the identical marginal-expectation shape, extended to bounded
risk under test-distribution shift. Three independent groups land on the *same* quantifier
structure because all three inherit it from split conformal's core theorem, and none needed to
go further because their target label — exact k-NN, or "the semantically correct answer" — is
*computable at calibration time*. That fact does more work than any of the three papers admit.

## 2. The training-conditional strengthening exists and is unapplied to graph retrieval

**Learn-then-Test** (Angelopoulos, Bates, Candès, Jordan, Lei, 2021, verified from the primary
PDF) gives the strictly stronger object. Definition 1: λ̂ is an **(α,δ)-risk-controlling
prediction** if P(R(T_λ̂) ≤ α) ≥ 1-δ, the *outer* probability over the calibration draw, R(·)
itself an expectation over the test distribution. This is training-conditional / PAC: with
probability ≥1-δ over which calibration set you drew, worst-case population risk is bounded —
not merely "on average over calibration draws." LTT gets there by recasting threshold selection
as **fixed-sequence / FWER-controlling multiple testing** over a discretized λ-grid via a
concentration inequality (Hoeffding-Bentkus) per candidate, and removes the monotone-risk
restriction earlier RCPS work required. Nothing in the retrieval-certification literature I
found uses LTT in place of CRC for the retrieval stage; ConANN's own Section 6 flags that direct
CRC is "often overly conservative" and works around it with RAPS-style score regularization
rather than tightening the guarantee. Swapping CRC for LTT on local push's stopping threshold ε
is mechanically direct and, as far as I could find, unpublished — the first concrete,
currently-missing statement.

## 3. The impossibility wall, and what survives it

**Foygel Barber, Candès, Ramdas, Tibshirani** ("The Limits of Distribution-Free Conditional
Predictive Inference," 2019/2021) prove exact conditional coverage — for *this specific query*,
distribution-free — is impossible in finite samples over a continuous covariate space. This is
a theorem, not an engineering gap: certified per-query recall in the conformal sense is a wall,
not a frontier. What survives, in decreasing strength: (a) **Mondrian / class-conditional CP**
(Vovk; Boström et al.) gives exact per-category validity but needs a per-category calibration
set — ConANN's own Section 3.2 explicitly considered and rejected this for per-IVF-cluster
guarantees, citing thousands of clusters and sparsity. A billion-node graph at any topic
granularity hits the same wall, harder. (b) **Gibbs-Cherian-Candès** ("Conformal Prediction with
Conditional Guarantees," JRSS-B) show exact finite-sample coverage *simultaneously across a
low-dimensional, pre-specified family of covariate-shift functions* — per score-band, not per
category, with no combinatorial blow-up. This is the achievable middle ground, and a graph
retriever has something a vector index does not: local push's residual-mass trace is a free,
query-time-computable difficulty statistic — our own measurement that touched-node count grows
as N^0.65 (flat under an 11x corpus increase) is exactly the low-dimensional summary this
machinery needs. Binning by touched-node count at convergence, not by topic identity, sidesteps
the sparsity wall ConANN hit, because bin count is chosen by the operator, not by the graph's
own community structure.

## 4. The category error: testing-theoretic vs. estimation-theoretic guarantees

Every result in §1-3 bounds a risk functional, under repeated exchangeable sampling, against a
**reference computable at calibration time**. "How much of the relevant population for an open
causal query did I retrieve" is a different kind of question: nobody can run a brute-force
oracle over a billion-node graph to get the *true* relevant set for "why are checkouts
dropping" — relevance for an open query is not a fixed function of the query the way "nearest
vector" is. This is a **population-size estimation** problem (unknown N, estimated from
evidence), not a **calibration** problem (known label, held out). Treating a ConANN-style
FNR-vs-computable-reference certificate as an answer to "how much of the relevant population" is
the precise error. The correct machinery for an unknown population — capture-recapture /
multiple-systems estimation — is estimation-theoretic: it produces an interval on an unknown
quantity *for the current instance*, not a distribution-free guarantee under repeated sampling.
These are different kinds of objects and cannot be merged into one number.

## 5. The graph-specific asymmetry, made precise

Andersen-Chung-Lang forward push maintains (verified via FORA's restatement) a **deterministic,
non-probabilistic, per-node additive-error invariant**: |π(t) - π̂(t)| ≤ r_max at termination —
no calibration data, no exchangeability, no failure probability. A vector index has never had
this (which is exactly why ConANN needed conformal wrapping: IVF has no native relationship
between clusters probed and the true neighbour missed). But the bound is **additive**, so it is
informative only near the head of the PageRank-mass distribution — for π(t) comparable to
r_max, the bound is vacuous (π̂(t) could be zero while π(t) is anywhere up to r_max). The head is
where conformal calibration would have been easy anyway. The **tail** — low-mass, weakly
connected, genuinely relevant nodes, exactly what a paraphrase-only mention or a single
cross-integration edge produces — is where the deterministic bound goes silent, and exactly the
regime multiple-systems estimation was built for. The honest reframing: local push's free
deterministic certificate does not solve recall-of-the-relevant-population, it **relocates the
entire statistical burden onto the tail**, where population-size estimation is a natural fit
rather than a retrofit.

## 6. Multi-list capture-recapture, corrected for dependence

Our own `check_coverage` (§0ba) already runs Chapman-estimator capture-recapture over three
retrievers (dense/ANN, literal/BM25, graph/PPR) and states the independence assumption — which
is the right instinct, because it is false: all three legs systematically miss the same region
(paraphrased, low-degree, lexically unrelated nodes). Under **positive dependence between lists,
the naive Chapman estimator underestimates the true population** (classic multiple-systems-
estimation result), meaning it *overestimates* the fraction retrieved — silently optimistic, not
conservative. The fix is a **log-linear model with pairwise interaction terms** fit to the
observed 7 non-empty overlap cells (three singles, three pairs, all-three), model-selected by
AIC/BIC to back out the missed-by-all-three cell and hence N̂. At k=3 lists this barely
identifies one non-saturated model (the three-way term is unidentifiable), which argues for
either a fourth quasi-independent signal or a **Bayesian** population model returning a full
posterior instead of a fragile point estimate once overlap cells go single-digit — inevitable
at billion-node scale under a bounded evidence pack.

## 7. Anytime-valid confidence sequences: the adaptive-stopping trap

Local push's halting rule and any evidence pack that stops expanding once new-relevant-fraction
saturates are **data-dependent stopping rules**. A fixed-sample interval used to justify
stopping, based on the interval itself, is the optional-stopping failure mode: coverage degrades
without bound under repeated peeking. **Waudby-Smith & Ramdas** ("Estimating means of bounded
random variables by betting") give **time-uniform, anytime-valid confidence sequences** via
betting martingales, valid at every stopping time simultaneously — the tool that makes the
saturation heuristic legitimate instead of a silent bias source. Second concrete gap: wrap the
new-item-discovery sequence in a WSR confidence sequence instead of a threshold-crossing rule.

## 8. The dark population — the ceiling on everything above

Capture-recapture, however corrected, only bounds the population reachable by at least one of k
lists. It is structurally blind to a population invisible to all k simultaneously — our own
§0bh admission that the literal leg is coverage-over-labels, not BM25-over-full-text, is one
live instance of this blind spot. No correction of the *observed overlap pattern* can detect
what none of the lists ever touched; it needs an **external, retrieval-independent audit
sample** — the TAR/e-discovery answer (Horvitz-Thompson elusion sampling, Cormack & Grossman) to
precisely this problem, imported wholesale rather than reinvented.

## 9. The exact statement nobody has made

Composing §2, §5-8 via TRAQ's own union-bound pattern gives the target object, stated in two
parts because they are different kinds of claims:

**Part A (testing-theoretic, training-conditional, achievable now):** for the *head*,
P_cal[ E_test[ 1{ Rel_head(q) ⊆ Ŝ(q) } ] ≤ α ] ≥ 1-δ via LTT over local push's ε-grid, optionally
strengthened to hold simultaneously within Gibbs-Cherian-Candès touched-node-count bands rather
than only marginally — the closest legitimate approach to "per-query" a proof permits.

**Part B (estimation-theoretic, per-instance, never a coverage guarantee):** for the *tail*,
[L(q), U(q)] ∋ N(q) with (1-γ) credibility, from a Bayesian log-linear multi-list model wrapped
in a WSR sequence, **explicitly annotated with an unauditable-remainder term** bounded only by
the last independent audit sample's own detection rate — never claimed as zero.

No paper found states the compound object, names which half is which, or treats the audit term
as a *permanent, load-bearing caveat* rather than an implementation detail to fix later.

## 10. Falsifying experiments (cheapest first)

1. **Kills Part A (~1 hr, no new infra):** run LTT (Hoeffding-Bentkus, Bonferroni, δ=0.1) over a
   20-50-point ε-grid on 500-1000 held-out queries against our shipped 22,607-node KG,
   bootstrap-resample the calibration set 1000x, check empirical fraction achieving R(λ̂) ≤ α is
   ≥ 0.9. Failure mode: calibration set too small for the grid, or queries not exchangeable.
2. **Kills the group-conditional refinement (free, reuses run 1's data):** stratify by
   touched-node-count quantile bin, chi-square test on per-bin exceedance rate vs. marginal. If
   bins are indistinguishable, the statistic carries no difficulty signal — kill §3(b).
3. **Kills the dependence-corrected capture-recapture claim (~30 min, small synthetic graph):**
   build a few-thousand-node graph with brute-force-enumerable true relevance, engineer
   deliberately "dark" nodes invisible to all three lists, compare naive vs. log-linear-corrected
   N̂ against true N. Prediction: correction narrows but does not close the gap — proving §8's
   audit-sample necessity is a real, measurable residual, not a hedge.

## 11. Verdict and search log

**Verdict: novel-but-fragile.** No paper states the compound object of §9; the components (LTT,
Gibbs-Cherian-Candès, WSR sequences, log-linear MSE, ACL's deterministic bound) are each
established and verified above, but zero prior art connects conformal/PAC calibration to
local-push retrieval, group-conditional CP to a graph's own touched-node statistic, or a
deterministic algorithmic bound layered under conformal calibration in any domain. "Novel"
mostly means an assembly nobody wrote down, not a new proof — every load-bearing inequality is
borrowed. The one genuinely new mathematical claim is §5's ranking-position handoff: local
push's additive bound is informative exactly where conformal calibration is easiest (head) and
silent exactly where it is hardest (tail) — a precise, checkable statement about *where* the two
frameworks' regions of usefulness sit relative to each other on one score axis, not merely
"combine them."

**Searched, found:** ConANN (PVLDB 19(1):29-42) · C-RAG (arXiv:2402.03181) · TRAQ
(arXiv:2307.04642, incl. Appendix B.1's PAC variant) · Learn-then-Test (arXiv:2110.01052) ·
Mondrian/class-conditional CP (Boström et al., PMLR v128/v152) · Gibbs-Cherian-Candès
(arXiv:2305.12616, JRSS-B) · Foygel Barber-Candès-Ramdas-Tibshirani (arXiv:1903.04684) ·
Waudby-Smith-Ramdas (arXiv:2010.09686) · classic IR capture-recapture for relevant-document-count
estimation (TREC Legal Track) · FORA's restatement of ACL forward push's invariant. **Searched,
found nothing:** conformal/PPR/local-push combination ("no results found," verbatim, two query
phrasings) · conformal prediction layered atop a pre-existing deterministic algorithmic bound in
any domain · multiple-systems estimation applied to retrieval/RAG recall. GNN conformal
prediction (RoCP-GNN, Similarity-Navigated CP, PMLR v202) exists but solves a different problem —
transductive node-label prediction with node-exchangeability, not open-query population recall —
and does not fill this gap despite surface similarity. **Not independently verified this pass,
drawn from background knowledge:** Fienberg (1972) / Bishop-Fienberg-Holland (1975) as the
log-linear MSE citations; George & Robert (1992) / Manrique-Vallier (2016) as the Bayesian
population-size citations; Cormack & Grossman's exact paper title for TAR elusion sampling.
