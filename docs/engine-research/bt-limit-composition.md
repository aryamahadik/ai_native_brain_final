# Does the LIMIT capacity bound compose across a hierarchy?

## Verdict up front

**The sibling reading is correct, not the descendant reading.** LIMIT's Theorem 1 constrains
the number of columns of a single matrix `V ∈ R^{d×n}` that is *directly* compared to a query
vector in *one* inner-product ranking step. It has no notion of a hierarchy at all — that
notion has to be supplied by whoever applies it to a tree, and the only textually faithful
application binds `n` to the *local* comparison set at a routing step (the branching factor,
~100), not to the transitive descendant count beneath a node. Under that reading, "capacity
composes multiplicatively across a hierarchy" is **true, and is a provable corollary** of
LIMIT's own achievability construction applied independently at each node — not deep new
math, but a correct and, as far as I can find, unstated clarification. It is the same
Cartesian-product principle that gives product quantization its `K^M` capacity, applied to
routing decisions instead of subvector codes.

**But this resolves a bottleneck that was never binding.** The actual obstruction our own
measurements found — 73-75% of the corpus scanned under an *admissible* triangle-inequality
bound, identical at d=64/128/256, median cluster radius 0.70-0.84 rad against a max of π/2 —
is a *different* theorem: curse-of-dimensionality / intrinsic-dimension hardness for
similarity search, which governs whether an *unsupervised* clustering of a *fixed* embedding
finds true neighbors, not whether a *deliberately optimized* embedding could in principle
represent an arbitrary relevance pattern. LIMIT-style capacity was already abundant at every
scale this system cares about, hierarchical or flat; escaping it buys nothing against the
bottleneck that is actually firing. "Hierarchical embedding escapes the single-vector capacity
bound" is TRUE but **it was answering a question the system didn't have.**

## What Theorem 1 actually says

Read directly from arXiv 2508.21038v2. For `1 ≤ k < n`, if every `k`-subset `S ⊆ [n]` is
realized with margin `γ` — i.e. there is a unit query `u_S` with
`min_{i∈S}⟨u_S,v_i⟩ ≥ max_{j∉S}⟨u_S,v_j⟩ + 2γ` — then

```
C(n,k) ≤ (1 + 1/γ)^d          ⇒        d ≥ log C(n,k) / log(1 + 1/γ)
```

The proof is a sphere-packing argument: `C(n,k)` disjoint γ-balls (one per realizing query
direction) must fit inside a ball of radius `1+γ` in `R^d`. This is a purely *combinatorial*
statement about one flat corpus `V` of size `n`, one embedding function producing that corpus,
and the requirement that a query can be found for *every* combinatorially possible subset —
i.e. it is a **worst-case / adversarial-relevance** bound, exactly analogous to shattering in
VC theory. The empirical "critical-n" curve — `y = −10.5322 + 4.0309d + 0.0520d² + 0.0037d³`
(r²=0.999) — is fit to **k=2 specifically** ("We use k=2 and increase n by one for each d value
until it breaks," γ=0.1), via free, directly-optimized embeddings with no generalization
requirement. At d=64 this gives critical n ≈ 1,430; at d=768, ≈ 1.71M (matching LIMIT's own
scale-independent finding).

Crucially, `n` here is *defined* as the number of columns of the one matrix in the theorem's
hypothesis — the set of vectors a single query vector is dotted against in one ranking pass.
Nothing in the statement, the proof, or the empirical protocol refers to what a vector
*represents downstream*; it refers only to how many vectors are *simultaneously, directly
compared*. A hierarchy never performs that comparison against the full descendant set — by
construction, a routing step at level ℓ compares the query against exactly the ~100 children
of the node being expanded, and the ~10^8 documents beneath any one of those children are
never operands of that dot product. They become operands only once routing reaches *their own*
level, against *their own* local vectors. Applying `n = |descendants|` to a node's own
`d`-dim vector is applying the theorem to an object it was never a claim about — it silently
assumes the ancestor vector must itself, alone, encode enough information to discriminate
among everything beneath it, which is precisely the flat, non-hierarchical assumption the
theorem's proof requires and which a tree is built specifically to avoid.

## Sanity check against our own numbers

Root under the (wrong) descendant reading: `N ≈ 3×10^9`, critical-n(d=64, k=2) ≈ 1,430, ratio
`3e9/1430 ≈ 2,097,902` — matching the given "2,097,359x" failure to within rounding/precision
on the fitted constants. Root under the sibling reading: `n=100` siblings against critical-n
1,430 → **6.7% of capacity used, with margin to spare** even at the harder k=2 stress-test;
our actual routing decision (top-1 or small-beam among 100 children) is a *weaker* combinatorial
requirement than "realize any 2-subset," so the true headroom is larger still, not smaller —
using k=2's number as the yardstick is the conservative choice, favoring the sibling reading
even further.

## Why composition is a theorem, not a hand-wave

LIMIT's own free-embedding experiments are an *achievability* result: whenever `n` is below
critical-n(d,k), gradient descent finds a valid `V` and query set achieving 100% accuracy — a
constructive existence proof, not merely the necessity direction. Apply this independently at
every internal node: since each node gets its own private `R^{64}` (or reuses the same
coordinate space with no cross-node constraint — nothing forces node A's centroid geometry to
relate to node B's), and 100 ≪ 1,430 at every node, a valid local embedding realizing *any*
target routing decision exists at every node, independently. Composing these independent local
solutions into one lookup structure realizes the full **Cartesian product** of per-node
choices — `∏_v (realizable subsets at v)` — which for a depth-5, branching-100 tree with
~1.01×10^8 internal nodes is astronomically larger than the `(1+1/γ)^64` ceiling a *single*
flat comparison against 10^10 items would ever admit. This is exactly the same argument that
gives **product quantization** its capacity: splitting a vector into `M` independent subspaces
of `K` centroids each yields `K^M` reconstructable points (e.g. 256^96 in a standard PQ
configuration) even though no single subspace needs more than `K`-way capacity — a
well-established, textbook (Jégou–Douze–Schmid) result. Our pyramid decomposes the *ranking
decision* (`b^L` via `L` sequential `b`-way comparisons) rather than the *vector coordinates*
(`K^M` via `M` parallel subspaces), but the underlying principle — independent low-complexity
units compose multiplicatively, not additively — is identical, and is also the informal content
of why decision trees have combinatorially more expressive power than a single linear/threshold
rule of the same per-node complexity (context-dependent, path-conditioned splits).

## Underlying theory, and where it is honestly incomplete

LIMIT's Appendix D grounds the margin bound in **sign-rank**: `rank_±(2A−1)` for a 0/1
relevance matrix `A`, citing **Alon et al. (1985)** for `rank_±(2A−1) ≤ 2k` when each query
has at most `k` relevant documents — a *structural* (not adversarial-worst-case) bound that is
much cheaper than LIMIT's combinatorial one, but "requires infinite precision in general" and
is not achievable by a trained model in practice. It defines **row-wise order-preserving rank**
`rank_rop` and sandwiches it: `rank_±(2A−1) − 1 ≤ rank_rop(A) = rank_rt(A) ≤ rank_gt(A) ≤
rank_±(2A−1)` — connecting geometric embeddability of a *relevance matrix's row orderings* to
classical sign-rank, a canonical tool for **communication-complexity lower bounds** since
Paturi–Simon (1986). Neither this appendix nor the rest of the paper says anything about how
sign-rank or `rank_rop` behaves under row-block partitioning (confirmed directly against the
paper's text) — hierarchical composition is genuinely **out of LIMIT's scope**, not something
it proves or disproves. I looked for a paper that closes this gap explicitly and did not find
one. The closest hit, "Nearest Neighbor Complexity and Boolean Circuits" (arXiv 2402.06740),
formalizes flat 1-NN and k-NN representations as min-plus polynomial threshold functions and
proves an *exponential separation between 1-NN and unrestricted-k k-NN complexity* — a genuine,
verified result, but about **output multiplicity**, not about **multi-round/hierarchical**
representations; on direct re-check it contains no hierarchical/multi-round definition or
separation theorem (an earlier automated read of it mis-surfaced an "HNN" term that does not
appear when the abstract is checked directly — flagged and discarded, not used below).

**Multi-vector models (ColBERT-style) remain explicitly unresolved, per LIMIT's own authors**:
they report multi-vector scores "greatly above single-vector models" on LIMIT but write
"these models are not generally used for instruction-following... leaving it an open
question," and "none provide a clear path to solving this problem as-is." My search for a
formal capacity proof for multi-vector late-interaction scoring found none (empirical
comparisons only). So while our discrete-branching pyramid has a clean composition proof via
the PQ analogy, ColBERT's *continuous* MaxSim aggregation is a structurally different
mechanism and should **not** be assumed to inherit the same guarantee by association — that
remains a conjecture, correctly labeled as such by the people who wrote the base result.

## The asymmetry this resolves — and the one it doesn't

This closes the loop on why geometry fails to bound search in high dimensions while graph
structure succeeds: LIMIT-style *representational* capacity was never the scarce resource —
100 ≪ 1,430 at the root, and hierarchy makes it scarcer still relative to demand (`b^L`
capacity vs `b·L` dimension-budget consumed). What actually fires is a *distinct* theorem
class — intrinsic-dimension hardness for nearest-neighbor search (cell-probe lower bounds;
"curse of dimensionality" results going back to Beyer et al. and the high-dimensional ANN
hardness literature, confirmed present via search but not independently re-derived here) —
which bounds whether an *unsupervised* clustering of an *already-fixed* embedding produces
well-separated partitions, not whether *some* embedding could exist that would. Composing a
hierarchy of low-dim embeddings escapes the first bound completely (proven above) and does
**nothing** for the second, because k-means on a high-intrinsic-dimension corpus produces the
same badly-separated clusters at d=64 that it does at d=768 (identical 73-75% scan at
d=64/128/256, our own measurement) — adding levels multiplies representational headroom you
already had, not cluster separability you didn't.

## Falsifying experiment

Cheapest kill: raise per-level dimension at the ROOT only (64 → 256) while holding branching
and beam fixed, and measure recall@10 at beam=1. If capacity were the actual constraint,
recall should rise sharply (more room to place well-separated centroids). Our own flat-index
measurement already ran the equivalent test and found **no effect** (identical 73-75% scan at
d=64/128/256) — this predicts the hierarchical root will show the same null result, which is
itself the falsifier: if raising `d` *does* move root-level recall materially, the "capacity
was already abundant, curse-of-dimensionality is the real bottleneck" explanation is wrong and
needs to be revisited. Cost: one dimension sweep on the existing corpus, no new algorithm,
same measurement harness already built for the flat-index test.

## Classification

`novel-but-fragile`. The specific claim — LIMIT's bound is silent on hierarchy, the correct
extension binds siblings not descendants, and composition follows as a constructive corollary
of LIMIT's own achievability proof — is, to the best of my search, not stated anywhere in the
literature (not in LIMIT itself, not in its closest technical neighbor, not in any citation
list I could retrieve). But the underlying mechanism is not new mathematics: it is the same
Cartesian-product/context-dependent-composition principle already canonical in product
quantization and in the classical case for why trees beat flat classifiers of equal per-node
complexity. Its value here is diagnostic, not architectural: it correctly identifies that
embedding capacity is not, and never was, the constraint this system needs to solve for.
