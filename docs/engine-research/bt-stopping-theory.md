# Retrieval as optimal stopping / sequential hypothesis testing

## 1. The theory, surveyed

**Wald / SPRT.** The sequential probability ratio test (Wald, 1945) accumulates a likelihood-ratio
statistic and stops the first time it crosses one of two boundaries (accept H0 / accept H1). Its
guarantee (Type I/II error ≤ α/β) is a *fixed-boundary, fixed-hypothesis-pair* guarantee. Wald's
original proof already anticipates optional stopping within the two-hypothesis case, but SPRT does
not generalize cleanly to composite nulls or continuous monitoring against an unspecified stream of
alternative checks — which is exactly the retrieval setting (we don't know "the alternative" in
advance; we want to keep the option to look again after any push).

**Optimal stopping (secretary problem, Gittins indices).** These are *decision-theoretic* — they
assume a known reward/cost structure and solve for a stopping *policy* that maximizes expected value
(secretary: maximize P(best pick); Gittins: maximize discounted reward in a multi-armed bandit with
a known Markov reward process per arm). They say nothing about *statistical validity* of a claim ("I
have found everything relevant") — they optimize a payoff, not a coverage guarantee. Relevant as a
framing device (there is a real exploration/exploitation trade-off in a retrieval sweep — each
additional push costs latency and context budget) but not the right tool for the specific ask, which
is a **guarantee**, not a **policy**.

**Sequential estimation with error guarantees; always-valid p-values; anytime-valid confidence
sequences (ACS).** This is the correct modern machinery, and it is a genuinely different animal from
Wald's SPRT or a fixed-sample confidence interval. The foundational fact is **Ville's inequality**:
for a nonnegative supermartingale $(M_t)_{t\ge0}$ with $M_0=1$ adapted to a filtration
$\mathcal F_t$, $P(\exists t: M_t \ge 1/\alpha) \le \alpha$. Any process built this way is called a
**test martingale** or (its generalization under a composite null) an **e-process**; its running
reciprocal $\min(1, 1/M_t)$ is an **anytime-valid p-value**. The guarantee holds *for every stopping
time simultaneously*, including a human or agent adaptively deciding "should I look again?" after
every single new observation — this is precisely the property a fixed-sample confidence interval or
p-value does **not** have (recomputing a 95% CI after each new sample and stopping the first time it
crosses your target inflates the true error rate; this is the "repeated significance testing"
fallacy, known since Robbins 1970).

Howard, Ramdas, McAuliffe & Sekhon, *Time-uniform, nonparametric, nonasymptotic confidence
sequences*, Ann. Statist. 49(2), 2021 (arXiv:1810.08240) is the modern synthesis: they build
confidence sequences $(C_t)$ with $P(\forall t, \theta^\star \in C_t) \ge 1-\alpha$ via the
**method of mixtures** (a Bayesian-looking mixture of exponential-family likelihood-ratio
martingales that stays a supermartingale under the null regardless of the mixing measure) and
**stitching** (geometric epoch partitioning + a union bound to convert linear boundaries into
curved, near-optimal-width boundaries). Their own §6 states the duality explicitly: a confidence
sequence, a sequential (anytime-valid) hypothesis test, and an always-valid p-value process are three
views of the same nonnegative-supermartingale object — confirmed directly from the paper text I
pulled (their Lemma 3: coverage holds "for all stopping times τ, or even for all random times τ, not
necessarily stopping times").

Waudby-Smith & Ramdas, *Estimating means of bounded random variables by betting*, JRSS-B 86(1), 2024
(arXiv:2010.09686), reframe the martingale construction as a **betting game**: at each step you place
a bet $\lambda_t$ (predictable — a function of the past only) on the next observation relative to a
candidate mean; your wealth $W_t = \prod_{i\le t}(1+\lambda_i(X_i-\mu_0))$ is a nonnegative
martingale under $H_0: \mu=\mu_0$, and choosing $\lambda_t$ to maximize expected log-growth against a
running plug-in estimate of the true mean gives near-optimal power without needing to specify $H_1$
in advance. Crucially for this question, their companion paper *Confidence sequences for sampling
without replacement*, NeurIPS 2020 (arXiv:2006.04347) — verified directly — builds this **for
sequential sampling without replacement from a finite population of size $N$**, which is *exactly*
the combinatorial structure of a retrieval sweep over a finite corpus. Their abstract states the
mechanism plainly: "the ratio of a prior to the posterior at the ground truth is a martingale" — a
Bayes-factor process that is *simultaneously* a genuine posterior-odds ratio and a frequentist
test martingale. This is the "best of both worlds" fact that makes the question's proposed framing
("stop when the posterior probability that another relevant item exists falls below δ") realizable
with a real guarantee — provided the posterior is built as *this specific* prior/posterior-ratio
process, not an ad hoc Bayesian update recomputed and peeked at (an arbitrary posterior recomputed
at every step is not, in general, a martingale under the null, and peeking at it is subject to
exactly the same optional-stopping failure as a peeked-at frequentist CI — this is the single most
common mistake in this space and worth stating explicitly).

**Operational analogue already in production: risk-limiting election audits.** Stark's SHANGRLA
framework and the ALPHA test (Stark, *ALPHA: Audit that Learns from Previously Hand-Audited
Ballots*, Ann. Appl. Statist. 2022, arXiv:2201.02707 — verified) apply exactly this betting-martingale
machinery to **sequential sampling without replacement from a finite population**, with an explicit
stopping rule: keep drawing ballots, updating a nonnegative wealth process against the null "the
reported outcome is wrong," and stop (certify) the moment the wealth crosses $1/\alpha$. This is the
closest fielded, working system to what the question asks for — but the target hypothesis is about a
population **mean/margin**, not about the **existence of undiscovered members of a category**. It is
structurally the right engine; the null needs to be re-pointed at a different quantity.

## 2. The IR side: TAR stopping rules, and why they are explicitly NOT anytime-valid

Two lines of technology-assisted-review (eDiscovery / systematic-review screening) stopping rules
exist. **Heuristic** rules (Cormack & Grossman's "knee" and "target" methods, and others surveyed in
Yang, Lewis et al., *Heuristic Stopping Rules for Technology-Assisted Review*, arXiv:2106.09871 —
verified) use geometric or count-based heuristics on the gain curve with **no formal statistical
guarantee** — they are tuned and benchmarked empirically, not proven.

**Statistically valid but explicitly fixed-sample** rules: Lewis, Yang & Frieder, *Certifying
One-Phase Technology-Assisted Reviews*, arXiv:2108.12746 (verified by direct fetch of the paper
text). Their method draws a random sample of positives, and stops TAR review at the $j$-th positive
found in the *ranking*, where $j$ is chosen in advance so that a one-sided binomial (hypergeometric,
binomial-approximated) bound guarantees the achieved recall exceeds the target with probability
$\ge 1-\alpha$ **computed once, at a predetermined sample size**. The paper's own §3.2, titled "The
PET Rule is Invalid," is a direct demonstration of exactly the failure mode this question is about:
an earlier heuristic (PET) recomputes essentially this same confidence bound *repeatedly* as review
proceeds and stops the first time it is satisfied — and the paper shows this **breaks the stated
guarantee**, because repeated recomputation-and-peeking is optional stopping applied to a
fixed-sample-valid statistic. I confirmed directly (by fetching the paper) that the words
"martingale," "e-value," "e-process," "SPRT," and "anytime-valid" do not appear anywhere in the
paper; "Wald" appears exactly once, as a bibliography entry, uninvoked in the method. **This is
concrete, citable, primary-source evidence that the state-of-the-art statistically-valid retrieval
stopping rule in IR is not anytime-valid, and that the field is aware repeated peeking breaks it, but
has not reached for the sequential-testing machinery that fixes it.**

## 3. Search record and the gap

Searched (arXiv abstract-field queries via `export.arxiv.org/api/query`, and DuckDuckGo HTML,
where not CAPTCHA-blocked): `"anytime-valid" AND "retrieval"`; `"confidence sequence" AND "recall"`;
`"e-process" AND "search"`; `"test martingale" AND "retrieval"` (**0 results**); `"capture-recapture"
AND "martingale"` (**0 results**); `"optional stopping" AND "recall" AND "retrieval"` (**0
results**); `"Good-Turing" AND "e-process"` (**0 results**); plus DDG queries for "TAR"/"eDiscovery"
combined with "confidence sequence"/"e-process"/"betting martingale" (0 results, where not
CAPTCHA-blocked). The one genuine hit adjacent to this space is **Dubey & Huo, *Anytime-Valid
Federated Conformal RAG for LLM Swarms*, arXiv:2605.29139 (2026)** — verified by fetch — which
extends a **conformal-prediction coverage guarantee** ("the correct answer is in the returned set
with probability $\ge 1-\alpha$") to be anytime-valid across a federated swarm with adaptive
recalibration/bandwidth control, using "a summable per-step calibration-deviation budget that
converts the marginal bound into a strict conditional bound." This is a materially different target:
conformal coverage certifies a **fixed prediction set built by calibrating a threshold on held-out
data**; it does not test "has the searchable relevant population been exhausted" as an online,
data-adaptive, no-calibration-set-required question. I did not find a paper posing retrieval-sweep
termination as a capture-recapture-style population-exhaustion test wrapped in an anytime-valid
e-process/test-martingale, for IR, TAR, or RAG. **Given a real (if imperfect) search instrument and
multiple independently-phrased zero-result queries against arXiv's own index, plus the one closely
adjacent paper being demonstrably about a different guarantee, I read this as a genuine, if narrow,
gap** — not a strong claim, since DuckDuckGo half-failed to CAPTCHA and no citation-graph tool was
reachable this session.

## 4. The construction, stated precisely

**Setting.** A retrieval sweep inspects candidates from a corpus without replacement. To get
anywhere near exchangeability (required for the WoR martingale machinery), don't treat individual
ranked items as the sampling unit — treat each **independent retrieval angle** (a paraphrase, an ANN
probe, a BM25 query, a graph-hop expansion — exactly the "three independent retrievers" our own
`agentic/probe.py::check_coverage` already runs) as one **capture occasion**, in the sense of
classical multi-occasion capture-recapture (Schnabel/Chapman). At occasion $t$: $c_t$ = items this
occasion marks relevant (via cosine floor / LLM judge / graph proximity), $r_t$ = how many were
already marked by a prior occasion, $u_t = c_t - r_t$ newly marked, $M_t=\sum_{i\le t}u_i$ = total
distinct relevant items found so far. Unknown true population $K$ of relevant items.

**The null we actually care about.** Not "$K - M_t = 0$" (unrealistically strict, and unfalsifiable
against an unbounded frontier) but the *material* composite null $H_0(t): K - M_t \ge m$ for a small
declared $m$ (analogous to TAR's recall target — "at most $m$ material relevant items remain
unretrieved").

**The test martingale.** Build $E_t = \prod_{i\le t} \phi_i$ where each factor $\phi_i$ is a
*predictable* (using only occasion $1..i-1$) betting factor against the **least-favorable point of
the composite null** (the standard "reduce to the boundary" trick from the safe-testing literature,
Grünwald–de Heide–Koolen, and the exact device ALPHA uses against its composite null): $\phi_i$ bets
that occasion $i$'s hypergeometric draw, conditional on $\mathcal F_{i-1}$ and on $K-M_{i-1}=m$ (the
boundary case), will look like the running plug-in estimate rather than the null's worst case. By
construction $E[\phi_i \mid \mathcal F_{i-1}] \le 1$ under every $K$ in $H_0(t)$'s null set (the
exact WoR/hypergeometric conditional law does the work here, exactly as in Waudby-Smith–Ramdas 2020
and ALPHA), so $E_t$ is a nonnegative supermartingale under $H_0$. **By Ville's inequality,
$P_{H_0}(\exists t: E_t \ge 1/\alpha) \le \alpha$.** Declare "exhausted, $\delta$-confident no
material relevant mass remains" the first $t$ at which $E_t \ge 1/\delta$ ($\delta$ plays the role of
$\alpha$ here). **This holds simultaneously for every adaptive stopping strategy** — decide to check
after occasion 1, or after occasion 50, based on watching $E_t$ itself, and the guarantee is
unaffected. That is precisely the property the question asks for, and precisely the property naive
Chapman-CI-recomputed-and-peeked-at (what our own coverage tool does today, per §0ba: "the receipt
always states the independence assumption," but not an anytime-valid one) lacks — for the identical
reason Lewis-Yang-Frieder's §3.2 shows the PET rule is invalid.

If the mixture/betting factor is built specifically as a prior-to-posterior odds ratio (per
Waudby-Smith–Ramdas's own framing), $1/E_t$ is literally proportional to the posterior probability of
$H_0(t)$ under that prior, so "stop when the posterior probability another material relevant item
exists falls below $\delta$" is not merely a rhetorical target — it is achievable **exactly**, with
the anytime-valid guarantee riding for free, *as long as the posterior is this specific martingale
posterior and not an arbitrary one*.

## 5. Falsifier (cheap)

Reuse `agentic/probe.py::check_coverage` (already built, ~8.4s/call) on a corpus with **planted
relevant items at known positions** (we already build such harnesses for BEAM/LongMemEval). Run the
CURRENT procedure — single-shot Chapman capture-recapture CI, recomputed after every occasion,
stopping the first time it declares exhaustion — across many independent trials, and measure the
empirical rate of declaring exhaustion while $\ge m$ planted relevant items remain unretrieved. If
this exceeds the nominal $\alpha$ (e.g., set $\alpha=0.05$, observe materially higher), that is a
direct, cheap (a few hundred coverage-tool calls, under an hour, zero new infrastructure)
demonstration of the optional-stopping violation on our own system, mirroring §3.2 of
Lewis-Yang-Frieder. Then swap in the $E_t$ stopping rule above and re-measure: it should sit at or
below $\alpha$ by construction, at the honest cost of stopping later on average — a trade-off that
should be reported, not hidden.

## 6. Why this matters for the asymmetry in the brief

Andersen–Chung–Lang local push's $1/(\alpha\epsilon)$ push bound is itself a **fixed, non-adaptive**
stopping threshold — the graph-side analogue of TAR's pre-committed $j^\star$. Our own measurement
(flat at 4.4% of that bound, sublinear touched-node growth) says the *actual* data-dependent
completeness is reached far earlier on typical queries than the worst-case bound assumes. An
anytime-valid wrapper of the kind above, run over successive local-push waves as capture occasions,
is the principled way to let ACL stop **when the query's own evidence says it's done**, with a formal
guarantee, instead of running to a bound sized for the worst case — turning the empirically-observed
slack into a certified, per-query early exit rather than an unexplained gap between theory and
measurement.

## 7. Verdict

**Novel-but-fragile.** No published paper was found posing retrieval-sweep termination as an
anytime-valid sequential test of population exhaustion (multiple independent zero-result searches
against arXiv's own abstract index, plus one materially-different adjacent paper on conformal-RAG
coverage). Every individual component of the construction above is solid, cited, published math
(Ville's inequality; Howard-Ramdas time-uniform CS; Waudby-Smith-Ramdas WoR confidence
sequences/prior-posterior martingales; ALPHA's composite-null betting-against-the-boundary
device; classical Schnabel/Chapman multi-occasion capture-recapture). What is **not** yet done is a
rigorous end-to-end proof of the composition for the specific multi-occasion, composite-null,
retrieval-angle-as-capture-occasion setting, and — the real risk — empirical validation that
distinct retrieval angles (dense/BM25/graph-hop) actually satisfy the exchangeability/heterogeneity
structure the capture-recapture model assumes. That assumption is exactly what our own coverage
tool already flags as load-bearing and unverified. The falsifier in §5 is the cheapest way to find
out whether the fragile part holds.
