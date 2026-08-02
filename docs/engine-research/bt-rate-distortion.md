# Evidence-pack construction: submodular, or something worse?

## The question, made precise

Let `V` be the corpus (nodes/units resident in RAM), `q` a query, and for `S ⊆ V` let
`U(S) = P(downstream task succeeds | LLM answers from the pack assembled from S)`.
"Evidence-pack construction" is: choose `S` (subject to a token/size budget, or adaptively
until some stopping rule fires) to maximize `U`. The question is which combinatorial-
optimization class `U` belongs to, and what approximation guarantee — if any — that class
admits. Facility location / max-coverage / determinantal diversity are the textbook
submodular framings; adaptive submodularity (Golovin & Krause, JAIR 2011,
arXiv:1003.3967) is the sequential-selection analogue with a matching `(1-1/e)` guarantee.
Rate-distortion / information-bottleneck give a compression-theoretic framing instead. Our
own measurements bear directly on which is actually true of `U`.

## What is already published, and what it actually proves

RAG and in-context-learning example selection *does* already use a submodular framing —
this is not a gap in the field's vocabulary. Sub-SA (arXiv:2407.05693) explicitly proves its
reward-penalty objective is monotone and submodular and runs greedy on it. SMILE, InSQuaD,
and a 2024 LREC paper on submodular MT-example selection do the same. SPICE (arXiv:2601.23155,
instruction-data selection) is the most careful of these: it defines an "ε-decomposition"
that measures how far a *practically motivated* penalty term (gradient conflict) pushes the
objective away from exact submodularity, and gives a conflict-dependent guarantee that
degrades gracefully as the deviation grows.

The load-bearing fact, confirmed by reading these papers rather than assuming it: **every one
of them proves its guarantee about a hand-engineered proxy — a diversity/coverage/relevance
reward constructed to be monotone submodular by design — not about the thing we actually
measured, downstream task accuracy.** None of the four discusses negative marginal
contributions, none discusses an optimal pack size, and none cites the "more context can hurt"
literature. That literature exists in an entirely separate track: Liu et al., "Lost in the
Middle" (arXiv:2307.03172) shows a U-shaped position effect; Cuconasu et al., "The Power of
Noise" (arXiv:2401.14887) shows something sharper and more relevant here — *random* irrelevant
documents can raise RAG accuracy by up to 35%, while *topically related but non-answering*
documents actively hurt it. These two tracks — "submodular selection with a provable
guarantee" and "more/related evidence measurably degrades the reader" — have not been
reconciled in anything I could find. That is the actual gap this section addresses.

Our own numbers sit exactly on this fault line and were not obtained from a submodular
proxy — they are measured task-accuracy curves. LoCoMo: retrieved top-60 (85%) beats handing
the model the entire conversation (82%), and the full depth sweep (30→60→90→120→full) is
unimodal, not monotone. Separately, and by a different mechanism: uniform RRF fusion of three
individually-reasonable retrieval channels (dense/lexical/graph) scored **worse than dense
alone** (nDCG@10 0.746 vs 0.811) — adding a legitimate, on-topic signal at equal weight made
the *ranking* worse before the reader ever saw more text. Down-weighting the graph leg to 0.3
recovered 0.868. These are two structurally different non-monotonicities — one in pack *size*
(reader capacity/dilution), one in *composition* (cross-channel interference in what gets
ranked to the top) — and both falsify the same thing: `U` is not monotone. Neither, by itself,
tells us whether `U` is still *submodular*.

## Why "not monotone" is a smaller claim than it sounds

Monotonicity and submodularity are independent axes. Submodularity is the diminishing-returns
axiom — `U(S∪{e}) − U(S) ≥ U(T∪{e}) − U(T)` for `S⊆T` — and says nothing about sign. A
function can be submodular *and* go negative (this is exactly the studied class "non-monotone
submodular maximization"), with real, published, constant-factor guarantees: unconstrained
double-greedy achieves 1/2 (Buchbinder, Feldman, Naor & Schwartz); cardinality-constrained
random greedy and matroid/knapsack-constrained local-search variants achieve roughly
1/e-to-1/4 depending on the constraint (Buchbinder–Feldman–Naor–Schwartz; Lee–Mirrokni–
Nagarajan–Sviridenko) — all below the monotone `(1-1/e)≈0.632` bound of Nemhauser–Wolsey–
Fisher, but all real. *(These exact constants are recalled from standard submodular-
optimization literature and were not individually re-fetched this session — flagged as such,
in contrast to everything else cited above, which was read directly.)* So an inverted-U curve
is, by itself, consistent with `U` still being submodular. Ruling that in or out requires
probing marginal gains across a *lattice* of subsets, not fitting a curve to `U(k)` averaged
over query and composition. **We have not done this. Nobody, as far as I found, has done this
for a real RAG evidence-pack objective.**

There is also a sharper reason not to assume approximate submodularity is close enough to be
useful. Horel & Singer, "Maximization of Approximately Submodular Functions" (NeurIPS 2016,
confirmed directly from the paper): for a function `F` that is `ε`-close to some submodular
`f` — `(1-ε)f(S) ≤ F(S) ≤ (1+ε)f(S)` — there is an **exponential query-complexity lower
bound** the moment `ε > n^{-1/2}`. Below that threshold, constant approximations survive; above
it, no query-efficient algorithm (greedy or otherwise) can guarantee any constant factor at
all. Given that a single confusable distractor measurably swings task accuracy by tens of
percentage points (Cuconasu) — not a `1/√n` perturbation on a corpus of thousands — there is no
basis for assuming our deviation from any idealized submodular proxy sits in the safe regime.
"Approximately submodular, so approximately `(1-1/e)`" is not a free inference here; it needs
its own measurement.

## The rate-distortion framing exists — and structurally cannot fit this curve

A rigorous rate-distortion theory of prompt compression exists: "Fundamental Limits of Prompt
Compression" (arXiv:2407.15504) derives `D*(R)` as the value of a dual linear program over a
**fixed** decoder `φ_LLM`, and by construction `D*(R)` is monotone non-increasing in `R` — more
rate can only help, because the decoder itself never changes. Their own reported curves are
smooth and monotone. This is the correct rate-distortion object for compressing one already-
fixed prompt. It is the *wrong* object for evidence-pack selection over a corpus, because our
measured curve requires the opposite of its core assumption: the effective decoder's own error
rate is a function of what it is fed. A separate line — an information-bottleneck filter for
RAG (arXiv:2406.01549) — trains a compressor to maximize `I(compression; answer) − β·I(compression; passage)`,
which is the right *shape* of objective for a rate-relevance tradeoff, but it is a trained,
per-passage soft extractor with no combinatorial selection guarantee and no discussion of
optimal pack size either. **I searched specifically for a rate-distortion theory with a
rate-dependent (self-degrading) decoder — the honest primitive our curve calls for — and did
not find one.** That is either a real gap or a failure of my search; I am stating exactly what
I searched (`rate distortion theory large language model context window`, `information
bottleneck retrieval augmented generation`) so the claim is checkable.

## What class the objective plausibly belongs to, and what is achievable

The defensible synthesis is a decomposition, not a single new function class:

```
U(S) ≈ g(cov(S)) − c(S)
```

`cov(S)` — which query-relevant facts/entities are represented in `S` — is very plausibly
**adaptive submodular and adaptive monotone**: revealing more evidence cannot un-reveal
already-covered material, which is exactly the canonical "stochastic coverage" example
Golovin & Krause use to motivate the framework. If so, a saturating greedy stopping rule on
`cov` carries the genuine Golovin–Krause `(1-1/e)` guarantee (or the `(1+ln(1/η))` stochastic
min-cost-cover bound for reaching coverage `η`) — and this is *already, informally, what our
own system does*: `check_coverage`'s capture-recapture-plus-saturation-plus-leakage stopping
rule (independent retriever agreement estimating the relevant total, stop when nothing new
appears) is structurally an adaptive-submodular-coverage stopping rule that has simply never
been checked against the formal conditions. That check is cheap and worth doing on its own.

`c(S)` — the interference/confusability cost Cuconasu's finding and our own RRF-fusion result
both point at — is the term with no settled sign. If `c` is modular (a flat per-item cost,
e.g. pure token-budget pressure), `U` reduces to ordinary non-monotone submodular maximization
and the `1/e`–`1/2` guarantees above apply directly. If `c` is **supermodular** — a confusable
item's marginal harm *increases* as the surrounding pack grows, rather than being diluted —
then `U = g(cov) − c` is a **difference of submodular functions**, the class studied by
Narasimhan & Bilmes ("submodular-supermodular procedure," UAI 2005) and formalized by
Iyer & Bilmes ("Algorithms for Approximate Minimization of the Difference Between Submodular
Functions," UAI 2012, confirmed directly). That class has **no known multiplicative
approximation guarantee** — the only established results are *monotonic local-improvement*
guarantees (majorize-minimize-style procedures that provably never make the objective worse
per step, with no bound relative to the global optimum). This is the honest ceiling if the
interference term turns out to have this shape: not "no math," but math that proves you can
converge to *a* local optimum and nothing about how far it is from the best possible pack.

## The falsifying experiment

Fix a query `q` with one genuine hard-negative unit `e*` (semantically close, factually wrong).
Build a nested chain `S₁⊂S₂⊂...⊂S_k` from the existing retriever's own rank order, excluding
`e*`, and measure the judged task-utility gap `Δ_i = U(S_i) − U(S_i ∪ {e*})` at each size,
using the harness already built for the LoCoMo/BEAM sweeps (paired, same judge, ~8 sizes ×
12-15 queries with a known hard negative ≈ 200 extra judged calls — the scale already run in
this program). **If `Δ_i` is roughly flat, `c` is modular** and the field's existing
non-monotone-submodular-maximization toolkit (double-greedy, random-greedy) applies with a
real constant-factor guarantee. **If `Δ_i` shrinks as the pack grows, `c` is submodular** and
`U` may still be a valid (non-monotone) submodular function outright — the best case, since it
recovers a `1/e`-to-`1/2` guarantee on the *true* objective, not a proxy. **If `Δ_i` grows, `c`
is supermodular**, `U` is DS, and no multiplicative guarantee is achievable — only local
monotonic improvement, and the field's practice of proving `(1-1/e)` bounds on hand-built
diversity proxies is provably not a bound on the thing anyone actually cares about.

## Verdict

The submodular-selection framing is real, published, and actively used in RAG/ICL — but only
for engineered proxies that are monotone by construction; it has not been reconciled with the
"more/related evidence can hurt" literature, and our own measurements are hard evidence that
the *true* task-utility objective is not monotone. Ruling out monotonicity does not, by itself,
rule out submodularity, and the field's assumption that near-submodularity is "good enough" is
specifically unsafe per Horel & Singer's exponential lower bound once the deviation exceeds
`n^{-1/2}` — plausible here given the size of the measured effects. The correctly-scoped
positive claim is narrower than a general theorem: the coverage half of evidence-pack
construction is very plausibly adaptive-submodular and already informally implemented that way
in this system; the interference half is an open sign question with a cheap, specific
experiment to settle it, and if that sign comes out supermodular, the honest achievable
guarantee is local monotonic improvement, not a constant factor.
