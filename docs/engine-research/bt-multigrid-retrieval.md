# PPR as a linear system: does AMG give a provably convergent hierarchical retriever?

## 1. The system, stated precisely

Personalized PageRank from seed `s` solves the nonsingular linear system

  (I − αW) x = (1−α) e_s,  α ∈ (0,1),

where `W` is the row-stochastic (or trust-normalized) walk matrix and `e_s` the seed
indicator. `A = I − αW` is a genuine M-matrix: off-diagonals `−αW_ij ≤ 0`, and every row
sums to exactly `1−α > 0`, so `A` is **strictly** diagonally dominant with margin `1−α`
independent of `n`. This is the first fact that matters, and it is easy to miss because the
adjacent literature (below) solves a *different, harder* problem: the **undamped**
stationary-distribution eigenproblem `(I−B)π = 0` with `B` column-stochastic — a **singular**
M-matrix whose null space (the answer itself) is unknown a priori. PPR at `α<1` is not a
special case of that problem; it is a strictly easier one, and the easiness is the load-bearing
fact for everything that follows.

Our L1 pyramid, as currently used, is one **restriction** step (route to nearest coarse
centroid) with no coarse **solve**, no **prolongation** of a correction, and no **post-smoothing**.
That is not a multigrid method at all — it is aggregation without correction — which is exactly
why beam=1 loses ~8 recall points per level: a single wrong routing decision is never repaired.

## 2. What AMG actually proves, and under what hypothesis

Classical AMG two-grid convergence theory (Ruge–Stüben; formalized as Successive Subspace
Correction by Falgout & Vassilevski, *SIAM J. Numer. Anal.*) is stated and proved in the
**A-energy norm** ‖e‖_A² = eᵀAe. The sharp bound

  ‖I − P Aᶜ⁻¹ R A‖_A ≤ 1 − 1/K

(K from a smoothing property of the relaxation and a weak-approximation property of the coarse
space) **requires A symmetric positive definite** — confirmed directly: Falgout/Vassilevski's
own framing states the two-grid theory "has been studied … under the assumption that the
coefficient matrix is symmetric positive definite," and the SPD-M-matrix results are noted to
extend to weakly-diagonally-dominant SPD matrices, but symmetry is never dropped. Adaptive AMG
(αAMG, bootstrap AMG) removes the *a priori near-null-space knowledge* assumption — it does
**not** remove the symmetry requirement for a computable rate. Diagonal dominance alone (which
`A=I−αW` already has) buys Perron–Frobenius positivity and monotone convergence of classical
splittings (Jacobi/Gauss–Seidel, Varga's M-matrix theory) — it does **not** buy the energy-norm
two-grid factor. Symmetry is the separate, load-bearing condition.

## 3. Prior art: multilevel Markov-chain solvers exist — and they concede the point

This exact intersection (multigrid + PageRank/Markov chains) is a real, decade-old subfield, not
a gap. Verified directly (fetched and read the PDF, not paraphrased from a snippet): Treister &
Yavneh, **"On-the-fly Adaptive Smoothed Aggregation Multigrid for Markov Chains,"** *SIAM J. Sci.
Comput.* 33(6):2927–2949 (2011). It solves `Ax=0`, `A=I−B`, `B` irreducible column-stochastic —
the *singular*, undamped case. Two facts from the paper are decisive:

**(a) Petrov–Galerkin restriction is forced by non-symmetry, and it encodes exactly the
reversibility condition below.** Because `A` is non-symmetric, `R ≠ Pᵀ`; the paper requires "the
near null-space of `Aᵀ` … in the range of `Rᵀ`" and, since the left null vector of `A=I−B` is the
constant vector (`1ᵀB=1ᵀ`), imposes `1_cᵀR = 1ᵀ` so the coarse operator `A_c = RAP` **inherits
the singular-M-matrix / stochastic structure** — the coarse level is a legitimate Markov chain in
its own right, mass-conserving by construction. This is a real, adoptable technique.

**(b) No a priori convergence-rate theorem is offered for the non-symmetric case — the paper's
own fallback is a runtime self-test, not a proof.** Section 2 states plainly: "the initial setup
cycle is followed by a rather expensive self-testing procedure. This involves applying several
solution cycles to a random guess and monitoring the convergence rate." That is the field's own
answer to "does this provably converge" on directed/non-symmetric operators: it doesn't know in
advance, so it measures at runtime. (Companion work exists at the same address — De Sterck,
Miller, Treister & Yavneh, *Numer. Linear Algebra Appl.* 18(6):961–980, 2011, "Fast Multilevel
Methods for Markov Chains," and Treister & Yavneh, *NLAA* 17:229–251, 2010, "Square and Stretch
Multigrid for Stochastic Matrix Eigenproblems" — titles/venues confirmed from the author's
publication list; contents not independently re-verified this session. A further paper, "Multilevel
Adaptive Aggregation for Markov Chains, with Application to Web Ranking" (SIAM J. Sci. Comput.,
DOI 10.1137/070685142) appears to be the seminal precursor by the De Sterck/Manteuffel/McCormick/
Ruge group; I could not fetch it past a paywall and did not verify its author list or content
directly — flagged as unverified.) Searching specifically for "personalized PageRank" + multigrid
/ multilevel preconditioner returned **no dedicated treatment** of the damped, seeded case — the
subfield's attention is on the harder singular eigenproblem, not the easier system we actually
have.

## 4. The reframing: our problem doesn't have the disease AMG treats

AMG's entire value proposition is defeating a convergence rate that **degrades with problem
size** (Poisson: condition number ~h⁻², iterations ~1/h). But `A = I−αW` has a Neumann series

  x = (1−α) Σ_{k≥0} (αW)^k e_s,  ‖(αW)^k‖_∞ ≤ α^k,

a contraction at rate `α` **independent of n**. This is precisely why Andersen–Chung–Lang local
push has its classical `O(1/(αε))` work bound (Andersen, Chung, Lang, "Local Graph Partitioning
using PageRank Vectors," FOCS 2006 — cited from established prior knowledge, not re-verified this
session), and it is precisely what our own measurement shows directly: push count **flat at
29,411** (4.4% of the bound) while `|V|` grows 11×. There is no rate degradation with size for a
multigrid V-cycle to fix. Applying AMG here to accelerate *convergence rate* is solving a problem
that does not exist in this regime — the premise of the question, taken literally, is inverted.

## 5. Where the idea could still earn its keep — and where lumping enters

The only place multigrid ideas can help is **work per unit of accuracy** (touched-node count),
via a coarse solve used as a **warm start**, not as a rate accelerant. This is where lumping
theory gives the honest accounting of the error being introduced.

Kemeny–Snell exact lumpability requires, for states `i,j` in the same block and every block `A_s`:
`Σ_{k∈A_s} P_ik = Σ_{k∈A_s} P_jk` — states are only mergeable if they are *probabilistically
indistinguishable*, not merely semantically similar. Our topic/entity communities are built from
embedding similarity and Leiden modularity (§6 of the KG spec) — a criterion with no relation to
transition-probability equivalence. So the coarsening is **generically inexact lumping**, and the
gap between the true chain and its lumped approximation is exactly what a coarse-grid
**correction** step exists to repair. Prolongation without post-smoothing — what our L1 routing
currently does — has no mechanism to repair that gap; it just compounds it, level by level, which
is the mechanism behind the measured "beam loses ~8 points per level" defect, now named.

Meyer's stochastic complementation (Meyer, C.D., "Stochastic Complementation, Uncoupling Markov
Chains, and the Theory of Nearly Reducible Systems," *SIAM Review* 31(2):240–272, 1989 — verified
via search: title, journal, volume, pages, year all confirmed) gives the *exact* two-block
decomposition: the stochastic complement `S_i = P_ii + P_{i,~i}(I − P_{~i,~i})⁻¹P_{~i,i}` is
itself row-stochastic, and its stationary vector plus one small coupling eigenproblem reconstructs
`π` **exactly** — but computing `(I − P_{~i,~i})⁻¹` costs as much as the original problem unless
the off-block coupling is weak (Courtois's nearly-completely-decomposable, NCD, approximation).
Whether our KG is NCD in the relevant sense — mass concentrated within topic clusters, thin across
them — is a checkable, graph-specific ratio, not a given; SHARED_ENTITY and REFERENCES edges exist
*precisely* to carry cross-cluster mass, so the NCD assumption should be treated as suspect until
measured.

## 6. Where the theory breaks for directed graphs — stated as one condition, not several

Collapse conditions (i)–(iii) in the prompt into the single algebraic fact that actually governs
them: `A` (or `A_c`) is self-adjoint with respect to a weighted inner product `⟨x,y⟩_D = xᵀDy`
(positive diagonal `D`) **iff** `D_iA_ij = D_jA_ji` for all `i,j`. For `A = I − αW`, this reduces
to `D_iW_ij = D_jW_ji` — exactly **detailed balance / reversibility** with `D = diag(π)`. This is
the condition every sharp AMG bound secretly needs (an energy norm requires a positive-definite
symmetric form; a weighted inner product is the only way to get one from a non-symmetric operator).
An undirected graph with symmetric weights is automatically reversible (`π_i ∝ deg(i)`), which is
exactly the regime where spectral graph coarsening (effective-resistance sparsification, Lean AMG)
has sharp guarantees. Our KG is not in that regime **by construction, not by accident**: MENTIONS
has no natural reverse weight, REFERENCES is a directed citation, and even where an edge type
*could* be made symmetric (SHARED_ENTITY), the aggregate walk mixes edge types of different
trust-weight and different directional semantics (§2/§5 of the KG spec), so the composite operator
`W` is not reversible under any single choice of `D`. Symmetrizing `W` to force reversibility would
discard exactly the directional information the schema was built to preserve, and would mean
computing PPR on a *different* chain than the one that actually models the graph — not a fix, a
substitution. Petrov–Galerkin coarsening (§3) is the standard workaround, but it only restores an
**existence**-type guarantee (a good two-grid method exists if a compatible-relaxation criterion
holds) — not a number you can compute in advance, which is exactly why the field's own answer is
runtime self-testing, not a theorem.

## Verdict

The literal claim — a **provable**, general-purpose AMG V-cycle for PPR on this directed,
trust-weighted graph with an a priori error bound and O(n) work — is a **dead end**, for two
independent reasons, either alone sufficient: (1) the premise inverts our actual regime (α<1 PPR
has no size-dependent rate degradation for a V-cycle to repair — Neumann-series contraction at
rate α is already size-independent, matching our own flat-push measurement); (2) even the
existing multilevel-Markov-chain literature, built for the *harder* singular case, cannot state a
computable a priori rate on non-reversible operators and falls back to empirical self-testing —
if the specialists in exactly this subfield settled for that, a from-scratch proof on a strictly
less symmetric object is not credible.

What survives, narrower and unproven but concrete: mass-conservative Petrov–Galerkin coarsening
(§3a) as a principled way to build the L1 pyramid so a coarse vote is a real probability mass, and
using its coarse solution to **warm-start** local push rather than to make a routing decision and
stop — i.e., adding the post-smoothing step that is currently structurally absent. This has no
proof and may buy nothing, since push is already near the ACL bound; it is stated as a candidate,
not a result.

## Falsifier

Cheapest kill, ~1 day: implement one two-level step — Petrov–Galerkin aggregation with
`1_cᵀR=1ᵀ` over the existing centroid pyramid, exact PPR solve on the small coarse graph, warm-
start fine-level local push from the prolongated coarse solution instead of a cold start at `e_s`.
Measure touched-node count at fixed `ε`: if it still scales ~N^0.65 (matches cold-start push),
the coarse solve buys nothing beyond what α-damping already gives for free — kill the idea outright.
If it scales sub-N^0.65, the warm start is doing real work and the idea graduates to "worth a
proof attempt." Second, independent and cheaper (~1 hour): estimate `π` from a batch of existing
PPR outputs and measure `‖D_πW − (D_πW)ᵀ‖_F / ‖D_πW‖_F` on a sample; a large ratio is a direct,
numeric confirmation that reversibility fails in practice, not merely in principle, closing off
the symmetrization workaround before it is attempted.
