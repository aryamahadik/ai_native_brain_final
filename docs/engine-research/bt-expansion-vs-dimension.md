# Why structure bounds where geometry fails — is there a theorem?

**Verdict up front:** No. There is no theorem in the literature of the form "graph-structural
search escapes the curse of dimensionality that metric-space pruning suffers," stated for general
high-intrinsic-dimension data. What exists is a set of results that point at pieces of the
mechanism under narrow, non-overlapping assumptions — and one strong 2023 result that proves the
general claim is **false** for exactly the algorithms we're using. The honest position is
"novel-but-fragile": there is a specific, narrower, falsifiable conjecture that our own
measurements are consistent with, but it has not been proved, and I can state precisely what would
have to be true for it to hold.

## The metric-pruning side: exponential in the expansion constant, not in ambient d

Cover trees (Beygelzimer, Kakade, Langford, ICML 2006) formalize "intrinsic dimension" as the
**expansion constant** c of a metric space: the smallest c such that every ball of radius 2r
contains at most c times as many points as the ball of radius r. Their proven bounds — query
O(c¹² log n), insertion O(c⁶ log n) — are **exponential in c**, not in the ambient coordinate
count. This matches what we measured: identical pruning failure (73–75% of the corpus scanned) at
768, 256, 128 and 64 ambient dimensions. PCA-style reduction changes the coordinates, not the
expansion constant — if the data genuinely occupies a near-isotropic high-dimensional structure
(our median cluster radius of 0.70–0.84 rad against a π/2 maximum is direct evidence of
concentration of measure: points nearly orthogonal to their cluster centroids at every ambient d
tested), c stays large regardless of how many coordinates you keep, and the triangle-inequality
bound degrades toward useless at all of them. This is the correct, citable explanation for our own
metric-pruning result: the curse is a property of the **point set's expansion/doubling constant**,
and coordinate-count is a red herring once PCA can no longer find a genuinely lower-dimensional
subspace to project onto.

## The graph side: two genuinely different properties get run together

"Graph structure escapes the curse" conflates two separate things, and separating them is the
whole answer to this question.

**(1) The ACL local-push work bound is dimension-free because it isn't a geometric argument at
all.** Andersen–Chung–Lang (FOCS 2006) bound the number of push operations in Approximate
PageRank purely by mass conservation: each push moves probability mass out of a "residual" pool
that starts at 1 and only decreases, and a node is only eligible to push once its residual exceeds
`eps · deg(v)`. The resulting bound — restated in the local-push literature we can verify (e.g.
Yin et al.'s EdgePush paper, arXiv:2203.07937, gives an average-case O(m/(α·ε)) and a
normalized-error variant O(m/(α·r_max·‖A‖₁)) with **no n and no dimension term appearing at
all** — the argument holds on any graph, with any embedding or none. This explains our
measurement precisely: 29,411 pushes flat while |V| grows 11× is not evidence of anything about
*dimension*; it's the signature of a bound that was never a function of dimension, or of n, in the
first place. It says nothing yet about whether the graph is finding the *right* answer — that's a
navigability question, not a work-bound question.

**(2) Navigability — whether greedy/local routing actually reaches relevant content — is where the
real dimensional dependence lives, and here the theory is much weaker than the folklore suggests.**
Kleinberg's small-world model (2000) is the origin of the design intuition behind HNSW/NSW-style
graphs: augment a d-dimensional lattice with long-range links whose probability to a node at
distance ℓ scales as ℓ⁻ʳ. Greedy routing succeeds in polylog expected steps **if and only if r
equals the lattice dimension d exactly** — a razor's-edge condition, not a generic property of
"having long-range edges." Off that exponent, decentralized greedy search provably fails to route
efficiently even when short paths still exist (small-world ≠ navigable). Real ANN graphs (HNSW,
NSG) are inspired by this and by Delaunay/relative-neighborhood-graph monotonicity — NSG's
Monotonic Relative Neighborhood Graph (Fu et al., arXiv:1707.00143) is provably monotonic-searchable
in close-to-logarithmic time — but that guarantee is an *existence* argument about a specific
sparse graph construction, not a statement about what happens when the underlying point set has
high intrinsic/doubling dimension.

The one paper that tries to give greedy graph search a rigorous complexity theory —
Prokhorenkova & Shekhovtsov, "Graph-Based Nearest Neighbor Search: From Practice to Theory" (ICML
2020, arXiv:1907.00845) — states its regime explicitly in the abstract: **"specifically focusing
on the low-dimensional (d ≪ log n) regime."** At our own scale (n = 22,607, log n ≈ 10.0), d ≪
log n fails by two orders of magnitude at d = 768 and still fails at d = 64. The one theory paper
that proves greedy graph search works rigorously proves it for the *opposite* regime from ours.

And the negative result is sharper than a gap in coverage — it's a direct refutation of the general
claim. Indyk & Xu, "Worst-case Performance of Popular Approximate Nearest Neighbor Search
Algorithms" (NeurIPS 2023, arXiv:2310.19126), prove that DiskANN's "slow preprocessing" variant
achieves provable constant-approximation, poly-logarithmic query time **on data sets with bounded
intrinsic dimension** — i.e. the positive result *also* requires the same low-doubling-dimension
condition that defeats cover trees, just packaged differently. And for the algorithms actually
deployed in practice — HNSW, NSG, and DiskANN's "fast preprocessing" — they construct **adversarial
instances where query time is provably linear**: for DiskANN they show the search can take at
least 0.1n steps before encountering any of the 5 true nearest neighbors. So the strong form of
"graph structure escapes the curse" is **false** as a general theorem. The empirical navigability
these graphs enjoy on real embeddings is a regularity of well-behaved data, not a proof.

## What would have to be true — the actual missing theorem

Given that, the interesting question is what property of *real* embedding corpora (as opposed to
Indyk–Xu's adversarial constructions or a null uniform-random point set) would make the ACL/greedy
story go through. Two candidate mechanisms exist in the literature; neither has been assembled into
the theorem we want, and I think one of them is a red herring for our specific data.

**Candidate A — "geometry is lost, so the graph looks like Erdős–Rényi."** Bubeck, Ding, Eldan &
Rácz, "Testing for High-Dimensional Geometry in Random Graphs" (arXiv:1411.5713), show that a
random geometric graph built by thresholding distances between n points uniform on Sᵈ⁻¹ becomes
statistically indistinguishable from G(n,p) once d grows fast enough relative to n — the
follow-up generalization (Liu & Rácz, arXiv:2103.15249) states the condition as "if d ≫ n³q² then
geometry is lost." Erdős–Rényi graphs are classically excellent expanders with O(log n) diameter
and fast mixing, which is exactly the property ACL-style local push needs to keep its eps-truncated
support small. This is a real, verified result, and it would explain flat push counts on a
sufficiently high-dimensional random point cloud. **But it is very likely the wrong mechanism for
our data specifically**: the Bubeck et al. result is about a *null* model — points genuinely
uniform on a sphere with no cluster structure — and our corpus is emphatically not that. We rely on
real topic community structure (HDBSCAN finds ~29–33 topics with cosine bands 0.55–0.85, §4 of the
build spec). A corpus with real community structure is the opposite of "geometry lost into
uniformity."

**Candidate B — local clusterability, which is what ACL's own algorithm is designed to exploit.**
Andersen–Chung–Lang's method was built specifically to find low-conductance local clusters cheaply;
its cost bound is small precisely when the seed's neighborhood sits inside (or near) a
well-connected community with low conductance to the rest of the graph. This is a *local* spectral
gap claim, not a global expander claim, and it composes naturally with what a kNN/embedding graph
over a corpus with genuine topical structure should look like: each topic-community is internally
dense (high internal conductance) relative to its boundary, even if the *global* graph has many
sparse cuts between unrelated topics. This is consistent with — and does not require — the
point set having high doubling dimension; it only requires that the *communities themselves* are
identifiable via kNN/embedding edges, which is a much weaker and much more plausible property of
real text-derived embeddings than global near-uniformity on a sphere.

No paper I could find states either of these as a theorem of the form "a point set whose expansion
constant is too large for cover-tree pruning nonetheless induces a kNN graph with a bounded-away-
from-zero local conductance floor, hence cheap ACL local push." That is the missing theorem. Its
precise statement would be something like: *for point sets satisfying a genericity/community
condition (excluding Indyk–Xu-style adversarial constructions), the induced k-nearest-neighbor
graph has local conductance φ(S) ≥ φ₀ > 0 for every ball-like seed set S around a query, with φ₀
independent of n and of the ambient/expansion-constant blow-up that defeats metric-tree pruning on
the same data.* That is a genuine open statement, not something implied by any of the six results
above — it would need its own proof, most plausibly via a coupling argument between the embedding
model's cluster geometry and the kNN graph's Cheeger constant, restricted away from adversarial
inputs.

## The falsifying experiment

The cheapest test does not require touching the literature at all — it requires computing a
quantity ACL's own algorithm already produces as a byproduct. Andersen–Chung–Lang's cluster-finding
procedure is a **sweep cut** over the sorted p(v)/deg(v) ordering of the push output; the minimum
conductance found along that sweep is exactly φ(S) for the returned set. Log that number on every
production ACL run we already do, at the current N and at 2× and 4× the corpus size (we already
have the 11× growth series). **If the minimum sweep-cut conductance stays bounded away from 0 as
N grows, that is direct, in-house evidence for a local-conductance floor — the exact hypothesis
above** — at essentially zero marginal cost, since the push algorithm already sorts by this
quantity internally.

The second, more diagnostic test separates candidates A and B: build a **configuration-model null**
— rewire the real kNN graph's edges uniformly at random subject to the same degree sequence,
destroying embedding-induced structure while preserving pure graph regularity. Run ACL push on
seeded queries against this null. If push cost is flat and cheap on the null graph too, that
favors Candidate A (any degree-regular kNN-shaped graph is generically expander-like — a property
of the graph's combinatorics, not its topical content). If push cost on the null graph is flat but
**recall collapses** (the returned set no longer corresponds to anything query-relevant, unlike our
measured recall@10 = 0.887 at beam ≥ 3), that is direct evidence that our flat push count is real
*and* is riding on genuine community structure — Candidate B — which is the stronger and more
useful claim, because it is what makes the retrieved content correct, not merely cheap to compute.
This costs one edge-rewiring pass and a re-run of the existing ACL harness; no new infrastructure
is required.

## Bibliography (all fetched and verified this session unless noted)

- Beygelzimer, Kakade, Langford, "Cover Trees for Nearest Neighbor," ICML 2006 — expansion
  constant, O(c¹² log n) query bound (venue/authors verified; bound statement verified via
  Wikipedia's "Cover tree" summary, primary PDF unreadable by the fetch tool).
- Andersen, Chung, Lang, "Local Graph Partitioning using PageRank Vectors," FOCS 2006 — the ACL
  local-push algorithm (venue/authors verified; work-bound form corroborated via Yin et al.,
  "Edge-based Local Push for Personalized PageRank," VLDB 2022, arXiv:2203.07937, restating the
  classical bound with no n/dimension dependence).
- Kleinberg, "The Small-World Phenomenon: An Algorithmic Perspective," STOC 2000 — navigability
  requires the long-range exponent to match lattice dimension exactly (concept and optimal-exponent
  claim corroborated via a secondary source, Wikipedia "Small-world routing"; the primary paper was
  not directly fetched this session — flagged as secondary sourcing).
- Fu, Xiang, Wang, Cai, "Fast Approximate Nearest Neighbor Search With the Navigating Spreading-out
  Graph," VLDB 2019, arXiv:1707.00143 — MRNG guarantees close-to-logarithmic greedy search
  (verified via direct abstract fetch).
- Prokhorenkova, Shekhovtsov, "Graph-Based Nearest Neighbor Search: From Practice to Theory," ICML
  2020, arXiv:1907.00845 — explicit restriction to d ≪ log n (verified via direct abstract fetch).
- Indyk, Xu, "Worst-case Performance of Popular Approximate Nearest Neighbor Search," NeurIPS 2023,
  arXiv:2310.19126 — DiskANN-slow-preprocessing positive result under bounded intrinsic dimension;
  adversarial linear-time instances for DiskANN-fast/HNSW/NSG, including the ≥0.1n-step example
  (verified via direct abstract fetch, full abstract quoted).
- Bubeck, Ding, Eldan, Rácz, "Testing for High-Dimensional Geometry in Random Graphs,"
  arXiv:1411.5713 — high-dimensional random geometric graphs become statistically indistinguishable
  from Erdős–Rényi graphs (verified via direct abstract fetch); precise d-vs-n threshold corroborated
  via its generalization, Liu & Rácz, "Phase transition in noisy high-dimensional random geometric
  graphs," arXiv:2103.15249 ("if d ≫ n³q² then geometry is lost," verified via direct fetch).

**What was searched for and not found:** any paper stating a direct implication from "point set has
large expansion/doubling constant (defeats metric-tree pruning)" to "the induced kNN/proximity
graph has a provable local-conductance or local-mixing floor sufficient for cheap, correct
local-push retrieval." This is the gap the falsifying experiment above targets directly.
