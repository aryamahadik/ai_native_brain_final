# Coverage estimation: capture-recapture, conformal, and the dependence problem

## 1. Why this is a real theory problem

CARTOGRAPH's L3 layer already has an informal answer to "did we miss anything?": three
independent retrievers (dense ANN, lexical postings, one-hop graph expansion) fish the same
candidate population, their overlap feeds a Chapman-style estimator, cross-checked by
saturation (is a fourth wave still finding new items?) and leakage (are a retrieved item's
1-hop neighbors themselves unretrieved?), and the reported verdict is the *worst* of the three
signals, never the best. On a live 200-candidate `search_kg` pull this reported **41%
estimated recall, THIN**, naming 61 specific unretrieved ids (predecessor system, measured;
design log §0ba `check_coverage`). That instinct — never report a number without a confidence
in the number — is right; it was built ad hoc. This chapter puts a floor under it: what
capture-recapture theory promises, where "three independent retrievers" is false and in which
direction that falseness biases the answer, what a conformal wrapper can add on top, and one
concrete estimator with its assumptions stated rather than assumed.

This problem is more tractable than the wildlife census it borrows from because **the
population is closed by construction**: CARTOGRAPH is read-only at query time (causality and
structure are derived, never mutated — P2 of the design), so the true relevant-record set for
a fixed query cannot migrate or die mid-retrieval the way a fish population does between
trap-nights. That eliminates the open-population branch of the literature (Jolly-Seber) and
leaves the closed-population estimators — Lincoln-Petersen, Chapman, Chao, and their
log-linear and Bayesian generalizations — as the relevant tools.

## 2. The two-list baseline and its bias

The classical estimator: mark `n` in a first capture, catch `K` in a second, observe `k`
already-marked in the second; `N̂ = nK/k` (Lincoln-Petersen). It is asymptotically unbiased but
biased at small samples, because `k` sits in a denominator and small integers have heavy-tailed
reciprocals. Chapman's correction,

```
N̂_C = (n+1)(K+1)/(k+1) − 1
```

(Chapman 1951, *University of California Publications in Statistics* 1(7)) removes the
first-order bias by shifting all three counts before dividing, and ships with an approximate
log-normal-style confidence interval built the same way. Mapped onto two CARTOGRAPH
retrievers, `n` and `K` are each retriever's hit-set size, `k` is their intersection, and `N̂_C`
estimates the union either retriever would eventually see — not the true relevant set, only
the population two possibly-biased samplers can jointly reach. That distinction is the whole
subject of §3.

## 3. The dependence problem, with a worked derivation

Every formula in §2 assumes membership in list A and list B are **independent**. Sekar and
Deming's 1949 paper on dual-record vital-registration estimation — the direct ancestor of
Chapman's correction and of modern "dual-system estimation" census methods — derives the bias
when that fails, in a form worth reproducing because it is the load-bearing fact of this
chapter. Let `p1 = P(A detects)`, and split B's detection by A's outcome:
`p21 = P(B detects | A detects)`, `p22 = P(B detects | A misses)`; independence is
`p21 = p22`. They show the naive estimate of the jointly-missed count is biased by

```
bias(N̂)/N = q1 · (p22/p21 − 1),   q1 = 1 − p1
```

**If `p21 > p22` — an item A finds is more likely to also be found by B than one A misses —
the population is underestimated.** This is *positive dependence*: some items are easy for
every list, some are hard for all of them, so the observed overlap is inflated relative to
independence and the never-seen remainder is undercounted. Their worked example,
`p1=.8, q1=.2, p21=.6, p22=.4`, gives `bias = .2·(.4/.6 − 1) = −.067`, a 6.7% undercount, and
the authors state they expect `p21 > p22` — i.e. undercounting, not overcounting — to be the
typical real-world case.

This is not a historical curiosity for CARTOGRAPH: dense-ANN, lexical, and graph-hop retrieval
are not independent samplers of relevance. A record with distinctive, frequent terminology is
disproportionately likely to *also* embed cleanly and *also* sit near a graph hub — exactly
the "some items are easy for everyone" mechanism Sekar-Deming formalize. The retrieval-fusion
result that the graph leg's optimal weight is `0.3`, not `1.0`, because the three legs' hits
correlate rather than diversify, is the empirical fingerprint of this same positive dependence
showing up as reduced marginal value of a third list. **Consequence: a naive Chapman estimate
over CARTOGRAPH's three retrievers is expected to be biased low — falsely confident, in the
dangerous direction.**

## 4. Three or more lists: log-linear models and their identifiability wall

With two lists, dependence can be *detected* — Sekar-Deming's own remedy is to stratify into
homogeneous subgroups and compare the pooled vs. stratum-summed estimate; on their real Singur
data the stratified estimate came out higher, which "confirms positive dependence" by their
own theory — but not *corrected*, because a two-list model has exactly enough free parameters
(`p1`, `p2`, `N`) to match the observed counts with none left to spend on an interaction term.
Fienberg (1972, *Biometrika* 59(3), 591–603) generalizes to `k ≥ 3` lists by treating the data
as a `2^k` contingency table with **one structurally missing cell** — the "missed by everyone"
cell being estimated — and fitting a log-linear model to the observed `2^k − 1` cells. With
three-plus lists there are now enough margins to estimate list-interaction terms. The catch:
the highest-order interaction is never identifiable, since it lives entirely in the
unobserved cell, so every log-linear capture-recapture fit assumes away some interaction (most
commonly "no simultaneous `k`-way term") to close the model — the estimate is conditional on
that assumption, not a free-standing fact. This is the machinery behind census-undercount
multiple-systems estimation and, closer to information retrieval, behind capture-recapture
estimates of how many relevant papers a systematic review missed by combining several
bibliographic databases as "lists" (Spoor et al. 1996, *BMJ* 313(7053), 342) — the closest
published precedent to what CARTOGRAPH's L3 does.

For three retrievers, one two-way-interaction degree of freedom per pair is in principle
fittable. But CARTOGRAPH's per-query candidate sets are dozens to a few hundred, not the
thousands a census log-linear fit assumes, so the interaction estimates are themselves
high-variance — picking the wrong interaction structure can move the population estimate more
than the dependence bias it was meant to fix. This is a genuine open tradeoff (§8), not solved
here.

## 5. A distribution-free alternative: Chao's lower bound

A cheaper, more robust move abandons an unbiased point estimate for a *provable lower bound*
using only counts already in hand. Chao (1987, *Biometrics* 43, 783–791) works in the
"caught 0, 1, 2, … times" framing, which fits three retrievers naturally. Let `S` be distinct
items caught at least once, `f1` those caught by exactly one retriever, `f2` by exactly two.
Modeling each item's catch probability as drawn from an arbitrary unknown distribution — a
strict generalization of Sekar-Deming's heterogeneity story, needing **no cross-list
independence assumption at all** — a Poisson approximation plus Jensen's inequality gives
`E[f0] ≥ [E(f1)]² / [2·E(f2)]`, hence

```
N̂_Chao = S + f1² / (2f2)
```

a genuine lower bound, not a point estimate that could land on either side of the truth. It
tightens to equality as heterogeneity shrinks, so the gap `N̂_Chao − S` is itself a
heterogeneity-severity signal. Chao supplies a closed-form variance,
`σ̂² = f2·[0.25(f1/f2)⁴ + (f1/f2)³ + 0.5(f1/f2)²]`, from asymptotic theory rather than
bootstrapping. Two properties make it the right primitive here rather than §4's log-linear
model: it needs no independence assumption (dependence is absorbed into per-item
heterogeneity, not assumed away), and it degrades gracefully when `f2` is small — a
`NaN`-guarded floor is exactly the right response, consistent with `check_coverage`'s existing
"worst of three" doctrine ("cannot certify coverage" rather than a number that blows up). A
lower bound on missed items is the conservative direction for a system that must not silently
under-report what it might have missed; this section is that posture's formal justification.

## 6. Bayesian estimation: the small-sample benefit and its honest cost

The estimators above are large-sample devices; capture-recapture's small-sample regime — a
few dozen candidates, CARTOGRAPH's actual per-query scale — is where Bayesian methods were
built to help. Castledine (1981, *Biometrika* 68(1), 197–210) gives the foundational Bayesian
treatment of multiple-recapture sampling for a closed population, and George and Robert (1992,
*Biometrika* 79(4), 677–683) show the joint posterior over `N` and the dependence structure is
tractable by Gibbs sampling even for "formulations which were previously avoided because of
analytical and numerical intractability" — precisely §4's under-identified regime. A Bayesian
treatment can put a proper prior over the interaction parameters instead of pinning one to
zero by fiat, letting sparse overlap data update it rather than forcing a choice between a
possibly-wrong independence assumption and an overfit interaction term estimated from three or
four counts.

The honest cost: Link (2003, *Biometrics* 59(4), 1123–1130) shows that under heterogeneous
detection probabilities, population size is fundamentally weakly identified — "reasonable
alternative models may predict essentially identical observations from populations of
substantially different sizes." Because `N` has unbounded discrete support and the likelihood
is nearly flat in the direction that matters (how much unseen mass sits behind the observed
counts), a Bayesian posterior inherits real prior sensitivity in exactly the low-overlap
regime where an answer is most wanted. This is a fact about the likelihood surface, not a
defect of any particular prior: a Bayesian coverage estimate should always ship with the prior
stated and, ideally, a sensitivity check across at least two priors — never as one unqualified
number.

## 7. Composing an unknown-population estimate with a conformal guarantee

Every estimator above is a statement about a **model** (independence, unequal catchability, a
particular interaction structure, a particular prior). None gives a guarantee that holds
without trusting that model. Conformal prediction's value proposition is the opposite: a
finite-sample, distribution-free guarantee needing nothing stronger than exchangeability
between a calibration set and the test point. **Conformal risk control** (Angelopoulos, Bates,
Fisch, Lei, Schuster; arXiv:2208.02814, ICLR 2024) extends this from pure miscoverage to
control the expectation of any **monotone** loss `L(λ)` — the paper's own examples include
false-negative rate and graph distance, both structurally close to "fraction of the relevant
population missed." The guarantee, `E[L_{n+1}(λ̂)] ≤ α`, holds marginally over the joint draw
of calibration set and test point, using threshold
`λ̂ = inf{ λ : (n/(n+1))·R̂_n(λ) + B/(n+1) ≤ α }`, where `R̂_n` is the calibration-set empirical
loss and `B` bounds the loss almost surely. Monotonicity of `L_i(λ)` is not optional: the
paper's own Proposition 2.2 shows the guarantee provably fails, arbitrarily badly, the instant
it is violated. For per-category rather than marginal guarantees, **Mondrian conformal
prediction** (Vovk, Gammerman, Shafer, *Algorithmic Learning in a Random World*, Springer,
2005) partitions calibration points by any equivariant rule and certifies error control
*within each category* rather than only on average — a natural fit for stratifying by query
difficulty (entity-anchored vs. broad thematic vs. multi-hop) rather than reporting one pooled
number a hard class could be quietly failing.

**Composition proposed here (PROPOSED — no published precedent combines capture-recapture
population estimation with conformal risk control; this is derived design, not a literature
result):** let the tuning knob be *how many capture rounds to run*, not a score threshold on
individual predictions. Define `L(λ) = 1{ true recall at round λ < target }` — unobservable at
serve time but retrospectively observable on a calibration set of past investigations with
established ground truth. `L` is monotone in `λ` by construction (one more capture round can
only add items, so cumulative recall is non-decreasing) — exactly conformal risk control's
requirement, and exactly what fails if `λ` were a raw score cutoff instead (raising a
threshold trades false negatives for false positives with no obvious monotone direction).
Calibrating `λ̂` this way yields a distribution-free bound — *conditional on exchangeability
between calibration and future queries* — on expected under-coverage, without needing to
trust the Chapman, Chao, or log-linear population model at all: those models still produce the
*point estimate of how many items were missed* (feeding the THIN-verdict and named-id output),
while the conformal wrapper independently certifies how many rounds are enough. A wrong
population model and an unlucky calibration set become two distinct, separately-diagnosable
failure modes instead of one unverifiable number.

**Assumptions, stated rather than assumed:** (1) exchangeability of the calibration set with
the live query stream — broken by real distribution shift (a new integration, a novel query
pattern), requiring periodic re-calibration; Mondrian stratification mitigates, does not fix,
this. (2) `L(λ)` monotone in `λ` — true by construction for "round count," false for a naive
score threshold, which constrains what `λ` may mean. (3) the closed-population assumption
(§1) holds only within one investigation; under the streaming write path the population is not
closed during a slow read and the guarantee is invalidated for that query. (4) Chao's
estimator (§5) is the right point-estimate primitive precisely because it needs no cross-list
independence; substituting a naive Chapman estimate would smuggle the Sekar-Deming
positive-dependence undercount (§3) in *underneath* a conformal wrapper that only certifies
the round schedule — the two layers do not protect each other. (5) `f2` must stay bounded away
from zero for Chao's bound to be numerically usable; below a minimum-overlap threshold
(a CARTOGRAPH-specific analog of Robson and Regier's classical guidance, 1964, *Transactions
of the American Fisheries Society* 93, 215–226, that roughly seven recaptures are needed
before Petersen-type bias is negligible) the honest output is "coverage cannot be certified,"
not a number.

## 8. Open problems

Three things are genuinely unsolved. First, no experiment measures the *actual* pairwise
dependence between dense, lexical, and graph-hop retrieval on knowledge-graph data directly —
§3's positive-dependence claim is a theoretically grounded prediction from fusion-weight
evidence, not a direct measurement of `p21` vs. `p22` in this system; measuring it would
confirm or overturn the "always undercounts" framing behind §5's conservative choice. Second,
whether a 3-list log-linear interaction fit (§4) is estimable with usable variance at
CARTOGRAPH's actual per-query candidate-set sizes is open — Chao's assumption-light bound may
be not just simpler but strictly better in this regime, or it may be leaving real information
on the table; only measurement resolves this. Third, §7's conformal composition is proposed
and unimplemented: whether a calibration set of past investigations with reliable ground-truth
relevance exists at sufficient scale, and whether the resulting guarantee is tight enough to
be useful rather than trivially satisfied by "always run every retriever," are empirical
questions this chapter cannot settle from theory alone.
