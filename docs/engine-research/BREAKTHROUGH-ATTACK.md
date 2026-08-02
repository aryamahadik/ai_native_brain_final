# BREAKTHROUGH-ATTACK — hostile prior-art review of 8 candidate mechanisms

Role: adversarial reviewer. Assume every candidate is already published; try to prove it.
Tooling this session: WebFetch only (WebSearch budget exhausted). 18 fetches: 10 DuckDuckGo
HTML searches, 8 primary/landing fetches. Every citation below carries a verification tag:

- **[READ]** — fetched this session, quoted content in hand.
- **[LISTED]** — appeared in a search result listing with title+URL; abstract not read.
- **[RECALL]** — from training knowledge, **not re-verified this session**. Treat as a lead, not a citation.

Aggregate verdict: **already-published**. Seven of eight candidates have a named closest
work that anticipates the mechanism in full or in its mathematical content; the eighth (AMG
for PPR) is a confirmed dead end, and I strengthen the kill. More importantly, §0 below argues
the *premise of the entire hunt* — the "asymmetry nobody has explained" — is a measurement
artifact refuted by numbers the programme already holds.

---

## §0. THE HEADLINE: the asymmetry is probably not real

The hunt exists because of this claim:

> geometry cannot bound the search in high dimensions, but graph structure can — on the same
> data, for the same queries.

Three of the programme's own measurements, put side by side, contradict it:

| method | exactness constraint imposed | work |
|---|---|---|
| metric / triangle-inequality bound over k-means cells | **exact** (top-k scores match brute force, 1.000) | **73–75% of corpus scanned** |
| approximate hierarchical centroid routing (a **geometric** method) | recall@10 = **0.887** (beam ≥ 3, boundary replication) | **~5% of corpus scanned** |
| ACL local push | **none stated** | 29,411 pushes = 4.4% of the 1/(αε) bound |

The first row and the third row are not comparable measurements. The first is a *correctness-
constrained* experiment; the third is a *budget-constrained* one. ACL's flatness is not evidence
of escaping anything — it is an identity. Forward push terminates when every residual satisfies
r(v) ≤ ε·deg(v); each push removes at least ε·deg(v) mass from a residual whose total is ≤ 1;
therefore the push count is ≤ 1/(αε) **by mass conservation alone**, with no reference to n, d,
the metric, or whether the answer is in the pushed set. A bound that is independent of the data
is also independent of the answer. You fixed the work, so the work is fixed.

Row 2 is the killer. A **geometric** hierarchy already achieves ~5% scan at recall 0.887 on this
exact corpus — the same order of magnitude as ACL's 4.4%. So geometry does *not* fail to bound
the search in high dimension. What fails is **exact** geometric pruning. That is the curse of
dimensionality behaving exactly as the literature says it does (approximate NNS is tractable;
exact NNS in high dimension is conjectured hard under SETH-style assumptions [RECALL: Rubinstein,
STOC 2018, hardness of approximate nearest neighbour from SETH — not re-verified]).

**Restated correctly, there is no geometry-vs-graph asymmetry. There is an exact-vs-approximate
asymmetry, which is textbook.** Every candidate below that leans on the asymmetry (C1, C2, C7)
inherits this defect.

**Cheapest test of §0 (hours, no new code):** re-run the metric-bound experiment with the
exactness constraint relaxed to recall@10 = 0.887 — the level the routing experiment achieves —
and report scan fraction. Prediction: it collapses from 73–75% toward the 5% figure. If it does,
the motivating asymmetry is dissolved and C1's conjecture has nothing left to explain.

---

## §1. Graph-structural search escapes the curse where metric pruning fails

**Closest published work — and it goes the wrong way.**

**[READ]** Diwan, Gou, Musco, Musco, Suel, *"Navigable Graphs for High-Dimensional Nearest
Neighbor Search: Constructions and Limits"*, NeurIPS 2024, arXiv:2405.18680. Abstract verbatim
(fetched):

> "First, we give a simple and efficient way to construct a navigable graph with average degree
> O(√n log n) for any set of n points, in any dimension, for any distance function. We compliment
> this result with a nearly matching lower bound: even under the Euclidean metric in O(log n)
> dimensions, a random point set has no navigable graph with average degree O(n^α) for any α < 1/2."

This paper is not cited in the candidate and it is decisive on both sides:

1. **The dimension-free upper bound already exists.** O(√n log n) average degree, *any* dimension,
   *any* distance function. The intuition "graph structure does not care about dimension" is a
   published theorem, unconditionally, with no community-structure hypothesis. The candidate's
   conjecture is weaker than a result from 2024.
2. **The lower bound refutes the strong reading.** For random points in O(log n) dimensions,
   navigability *requires* Ω(n^{1/2}) average degree. At n = 3×10⁹, log n ≈ 22 — so the hard
   regime begins far below d = 768. A √n-degree graph at 3×10⁹ nodes is ~55,000 edges per node.
   That is not 8 GB; it is not any number of GB. **The "graph structure is cheap in high
   dimension" claim is false for the exact-navigability criterion, by a published lower bound.**

**Mathematical attack on the surviving narrow conjecture.** The candidate asks for
φ(S) ≥ φ₀ > 0 for every query-relevant seed set. That is self-defeating. ACL's guarantee is:
started from a good seed inside a set of conductance φ, the sweep cut returns a set of
conductance O(√(φ log vol)). A **conductance floor** — every relevant set is a good expander —
is exactly the condition under which the sweep cut has no good cut to find and the "local
cluster" degenerates to the whole graph. Cheap *and* correct requires a two-sided condition:
high internal conductance (fast local mixing, small support suffices) **and** low external
conductance (the community is separable). That two-sided condition is the standard
(θ_in, θ_out)-clusterability / well-connected-cluster assumption in local graph clustering
[RECALL: Zhu, Lattanzi, Mirrokni, *"A Local Algorithm for Finding Well-Connected Clusters"*,
ICML 2013 — not re-verified this session]. The candidate's conjecture, stated correctly, is that
standard gap assumption applied to a kNN graph. Not a new theorem; an instantiation.

**What a real KG violates.**
- **Directedness.** ACL conductance theory is for undirected graphs / reversible chains. Our
  edges (MENTIONS, REFERENCES, SHARED_ENTITY, TEMPORAL_NEAR) are directionally heterogeneous
  with different trust weights. A Cheeger inequality for directed graphs needs the Chung
  directed Laplacian and the Perron vector [RECALL], and degrades. The candidate's own falsifier
  (log the sweep-cut conductance) therefore measures a quantity the theory does not bound unless
  the traversal is symmetrized — in which case you are no longer running the operator you ship.
- **Unbounded degree.** Hub entities (`v2.2.1`, a shared service) have degree orders above the
  median; the codebase already ships `READ_EVENT_ENTITY_HUB_MAX` and a hub penalty precisely
  because of this. Conductance bounds are stated in volume, and one hub can carry a
  constant fraction of vol(S), making φ(S) arbitrarily small independent of any community
  structure.
- **Adaptive queries.** Indyk–Xu's adversarial constructions are worst-case over *data*; an agent
  loop is adversarial over *queries* (the next probe is a function of the last result). Every
  measured recall number, including 0.887, is marginal over a fixed query set and is not a
  guarantee under adaptive selection. Same defect as C4/C8.

**Verdict: already-published (the relevant bounds exist, and the lower bound is hostile), and the
motivating asymmetry is §0's artifact.** The one part worth keeping is the falsifier — the
configuration-model null rewiring is a genuinely informative experiment and costs one engineering
pass. Run it; do not run it to defend a conjecture, run it to find out whether the graph leg's
measured weakness (fusion weight 0.3; dense-only nDCG 0.811 > uniform RRF 0.746) is structural.

---

## §2. Algebraic multigrid for PPR

**Verdict: dead-end, confirmed — and the candidate kills it for the second-best reason.**

The candidate's kill is the symmetry argument (AMG two-grid theory needs SPD; a directed
trust-weighted KG is not reversible under any diagonal D). Correct, and it kills the *proof*.
The simpler kill, which the candidate states but under-weights, kills the *motivation*:

For PPR with teleport α, A = I − (1−α)Wᵀ with W row-stochastic. Then ‖(1−α)W‖_∞ ≤ 1−α, so
‖A⁻¹‖_∞ ≤ 1/α and ‖A‖_∞ ≤ 2−α, giving κ_∞(A) ≤ (2−α)/α. At α = 0.15 that is ≈ 12.3; at
α = 0.5 it is 3. **Multigrid exists to defeat condition numbers that grow with problem size
(κ ~ h⁻² ~ 10⁶ for a discretized PDE). This system is O(1)-conditioned, uniformly in n.**
There is no size-dependent rate degradation to repair. Plain Richardson/Neumann iteration
converges at a fixed geometric rate (1−α) per sweep regardless of |V| — which is exactly what
the programme measured (push flat at 29,411 across 11× growth). Applying multigrid here is
applying a preconditioner to a well-conditioned operator.

**Two further, independent kills the candidate does not state.**

1. **Objective mismatch.** Multigrid convergence is measured in a residual/energy norm. The
   product needs a correct **top-k ordering**. Norm reduction is not rank-order-preserving: a
   V-cycle that halves ‖r‖₂ can permute the top-k, while local push's ε-threshold is already a
   *rank-oriented* stopping rule (a per-node additive error bound, |π(t) − π̂(t)| ≤ r_max). You
   would be swapping a rank-aware stopping criterion for a norm-aware one.
2. **Memory.** Petrov–Galerkin coarsening of a power-law graph produces fill-in: the coarse
   operator RAR is denser than A. The whole architecture budget is ~8 GB for 3×10⁹ nodes
   (≈ 2.7 bytes/node). A coarse level with fill-in is unaffordable at any level count. This is a
   hard architectural veto independent of all the numerics.

**Prior art check.** **[READ, listing]** the field's own survey — *"Efficient Algorithms for
Personalized PageRank Computation: A Survey"*, arXiv:2403.05198 / TKDE 2024 — was fetched;
the landing page content contains **no occurrence of multigrid, multilevel, coarsening,
aggregation, or hierarchical** (I could not fetch the full taxonomy; this is landing-page
evidence only, so it is suggestive, not conclusive). Adjacent published work found:
**[LISTED]** *"Approximating Single-Source Personalized PageRank with Absolute Error"*, ICDT
2024; **[LISTED]** *"Efficient and Accurate PageRank Approximation on Large Graphs"*, ACM 2024;
**[LISTED]** *"Graph Coarsening with Message-Passing Guarantees"*, NeurIPS 2024 — coarsening with
guarantees exists, but for message passing, not for a seeded PPR solve. The candidate's negative
search result stands. **The absence of AMG-for-PPR in the literature is best explained not by
oversight but by the conditioning argument above: nobody multigrids a well-conditioned system.**

The surviving proposal (coarse warm-start for local push) targets "beam=1 loses ~8 recall points
per level". That is not lumping error; it is classical beam-search error compounding, whose
published fix (widen the beam, replicate boundaries) the programme has already measured to work
(0.887 at beam ≥ 3). The cheaper fix is deployed. Do not build the more expensive one.

---

## §3. Does LIMIT's capacity bound compose across a hierarchy?

**Closest published work.** The composition argument — independent low-dimensional decisions
multiply, a single global inner-product comparison does not — is the classical separation between
one-round and multi-round protocols, and it is the exact framework in which ANN data-structure
lower bounds are already proved: asymmetric communication complexity / cell-probe.
**[LISTED]** Miltersen, Nisan, Safra, Wigderson, *"On Data Structures and Asymmetric Communication
Complexity"*, JCSS 1998 (dl.acm.org/doi/10.1006/jcss.1998.1577); **[LISTED]** Pătraşcu,
*"Unifying the Landscape of Cell-Probe Lower Bounds"*, arXiv:1010.3783; **[LISTED]** Barkol &
Rabani, *Tighter Lower Bounds for Nearest Neighbor Search and Related Problems*. The constructive
instance is product quantization: M independent sub-codebooks of K centroids give Kᴹ
distinguishable codes from d total dimensions [RECALL: Jégou, Douze, Schmid, TPAMI 2011].
The candidate's own honest note — "a provable corollary, not deep new math" — is right, and this
is the framework it is a corollary of. **Anticipated in full.**

**Now the mathematical attack, which is stronger than the candidate's own.**

**(a) The composition theorem is true of a system we cannot build.** LIMIT's below-critical-n
result is an *achievability* result over **free** embeddings: gradient descent optimizes V to
realize the target subsets. Applying it independently at each of ~10⁸ internal nodes assumes each
node may re-optimize its own children's vectors. Our tree is recursive k-means over a **fixed,
shared** EmbeddingGemma space — and that shared space is load-bearing for the whole product
(§6: "cross-integration is FREE because all signals live in ONE shared 768-d space"). Per-node
free embeddings would require re-embedding the corpus per node and would destroy the property
that makes the KG work. **The capacity you are claiming belongs to a different system.**

**(b) The sibling reading has an unstated hypothesis that our own measurements violate.** The
candidate argues n should bind to the ~100 siblings, not the descendants. That is faithful only
if relevance is *cluster-aligned* — i.e. a query's relevant set is (nearly) a union of whole
subtrees, so that a child summary is a sufficient statistic for its subtree. The correct n at a
node is the number of distinct relevant/irrelevant **partitions of descendants** a query can
induce, not the child count. And the programme has already measured that relevance is *not*
cluster-aligned: **boundary replication is required**, and beam = 1 loses ~8 recall points per
level. Boundary replication exists precisely because relevant items straddle cell boundaries.
The sibling reading assumes away the thing that was measured.

**(c) A tree evades LIMIT's counting bound only by refusing to answer the queries it quantifies
over — and is strictly weaker on LIMIT's own criterion.** Statable as a proposition:

> **Proposition.** Let T be a routing tree with leaf cells C₁…C_L partitioning the corpus,
> beam width B, and leaf size ≤ s. Any answer set returned by T is contained in a union of at
> most B leaf cells. Hence the set system realizable by T is contained in
> 𝒮_T = { S : S ⊆ ⋃_{j∈J} C_j , |J| ≤ B }, with |𝒮_T| ≤ Σ_{j≤B} C(L, j) · 2^{Bs}, and **any
> target relevant set drawing items from more than B distinct cells is unrealizable by T at any
> dimension d.**

LIMIT's Theorem 1 quantifies over *every* k-subset of the corpus. The tree cannot represent
most of them, regardless of d — so it does not "escape" the bound; it exits the quantifier.
This is not a technicality for us: the fusion result (dense 1.0 / lexical 0.8 / graph 0.3) exists
because relevant evidence is scattered across cells; a scattered relevant set is exactly the
shape 𝒮_T excludes. **A hierarchy trades unbounded set expressiveness for extra discriminating
rounds. That trade is the right engineering choice and it is what IVF/PQ/HNSW have always been.
It is not an escape from a capacity theorem.**

**Verdict: already-published (round separation / PQ), plus a new flaw: the composition applies
only to free per-node embeddings, and the tree is strictly weaker on LIMIT's own quantifier.**

---

## §4. Retrieval as optimal stopping / anytime-valid "have I retrieved enough?"

**Closest published work.** Two lines, both live.

- **TAR / systematic-review stopping.** **[LISTED]** *"Stopping Methods for Technology-assisted
  Reviews Based on Point Processes"*, ACM TOIS (dl.acm.org/doi/10.1145/3631990); **[LISTED]**
  *"Combining Counting Processes and Classification Improves a Stopping Rule…"*,
  arXiv:2312.03171; **[LISTED]** *"Stopping Methods for Technology Assisted Reviews…"*,
  arXiv:2311.08597; **[LISTED]** *"Decision-Theoretic Stopping Rules for Document Screening"*,
  arXiv:2606.07071; **[LISTED]** *"SALτ: efficiently stopping TAR by improving priors estimates"*,
  Data Min. Knowl. Disc. 2023; **[LISTED, 403 — could not read]** *"Early Recall Estimation and
  Stopping in Technology-Assisted Reviews via …"*, ACM 2026 (doi 10.1145/3774905.3795598) — the
  title alone is close enough that it must be read before any novelty claim is made.
- **Sequential capture-recapture.** **[LISTED]** *"Sequential capture-recapture method"*,
  *Sequential Analysis* (Taylor & Francis), 2026, doi 10.1080/07474946.2026.2620792. **This is
  the exact statistical object the candidate proposes.** Not read (paywalled, budget exhausted).
  **Any novelty claim for the estimation half is unauditable until this is read.**

So: the candidate's arXiv-abstract-field searches returning 0 results was a search artifact, not
evidence of a gap. The gap is at most "nobody wrote the IR-facing version of a 2026 Sequential
Analysis paper", and possibly not even that.

**Mathematical attack — the supermartingale is not constructible on this data.**

The construction needs E[φ_i | F_{i-1}] ≤ 1 under H₀ for a draw with a *known conditional law*
(hypergeometric, without replacement). The retrieval "occasions" are not draws.

1. **They are deterministic.** A dense ANN probe is a deterministic function of (query, index).
   Running it again returns the same set. There is no sampling randomness for the martingale to
   bet against; the filtration carries no new draws, only new *deterministic* functions.
2. **Capture probability is positively correlated with the very thing being estimated.** An
   item's chance of being retrieved by the dense leg is monotone in its cosine to the query,
   which is (approximately) what makes it relevant. Heterogeneous capture with relevance-positive
   dependence is the classic capture-recapture failure mode and biases N̂ **downward** — you
   systematically *under*estimate the hidden population, i.e. the estimator errs in the direction
   of declaring exhaustion. Precisely the wrong direction for a safety claim.
3. **The model is unidentifiable at k = 3.** With three lists (dense / BM25 / graph-hop), the
   log-linear model's three-way interaction saturates: 2³−1 = 7 observed cells, and the saturated
   model has 8 parameters including the unobserved all-miss cell. The candidate notes this. Its
   consequence is stronger than stated: **H₀ cannot be tested at all** without an assumption
   imported from outside the data, so a "test" of it is a test of that assumption.

A supermartingale built against a misspecified conditional law is not a supermartingale, and
Ville's inequality yields nothing. **The failure is not in the testing theory (which is sound and
published); it is that the premise "each retrieval angle is a capture occasion with a known
inclusion law" is false for deterministic index probes.**

**Also:** the guarantee, even if constructible, is about items *reachable by these three legs*.
The all-legs-invisible mass is unbounded and only estimable by an independent random audit — the
candidate concedes this in C8 but not here. The provable statement is
"P(≥ m relevant items remain **that these three legs could reach**) < δ", which is materially
weaker than what a "coverage" claim implies to a reader.

**Falsifier note.** The proposed test (plant relevant items at known positions, run the current
peeked-CI rule, measure false-exhaustion rate) is **asymmetric and should be read as such**:
planting manufactures the exchangeability real corpora lack, so *passing* proves little and
*failing* proves the violation. Run it for the failure signal only.

---

## §5. Evidence-pack construction as submodular maximization

**Closest published work.** **[LISTED, metadata confirmed by fetch; abstract not retrieved]**
Lin & Bilmes, *"A Class of Submodular Functions for Document Summarization"*, ACL-HLT 2011,
aclanthology.org/P11-1052. The content that matters is [RECALL, widely known, not re-verified
this session]: MMR-style *coverage minus redundancy* is non-monotone and not submodular in
general, which forfeits the (1−1/e) greedy guarantee; Lin & Bilmes therefore **reformulate** as
monotone submodular coverage **plus** a diversity reward, specifically to restore the guarantee.
That is the candidate's DS-vs-submodular classification, published in 2011, for text selection.
Combined with Narasimhan–Bilmes / Iyer–Bilmes on DS optimization (which the candidate already
found), and the ICL/RAG submodular selection line (Sub-SA, SPICE, SMILE — also already found),
the mathematical content is **fully anticipated**; the only new element is applying it to a RAG
evidence pack, which the ICL papers have effectively done.

**Mathematical attack — the objective is not a set function, so none of the apparatus applies.**

Submodularity requires U : 2^V → ℝ. Our measured utility is **order-dependent**: the programme's
own citation of *Lost in the Middle* (arXiv:2307.03172) records a U-shaped position effect, and
the codebase's own §0bn finding is that assembling the SAME retrieved units as
timeline-plus-evidence versus a flat ranked list moved judged score **+17.4 points**. A function
of sequences is not a function of sets. Marginal gain Δ(e|S), diminishing returns, curvature, and
every greedy guarantee are **undefined** on it.

You have two exits and both cost the claim:
- Fix a canonical order (the system does: rank/document order). Then U is well-defined as a set
  function *conditional on that order*, and any guarantee is a guarantee about that order only —
  it says nothing about the ordering decision, which the +17.4 measurement says is the larger
  effect.
- Optimize over sequences. Then you are in sequence submodularity / string submodularity
  [RECALL: Zhang, Chong et al., "string submodularity" — not verified], a different and much
  weaker theory.

**Second attack, using the programme's own numbers.** Horel–Singer: ε-approximate submodularity
admits no efficient maximization once ε > n^{−1/2}. With packs of tens-to-hundreds of units,
n^{−1/2} ∈ [0.03, 0.3] in relative terms; the measured effects (nDCG 0.746 vs 0.811 from a single
leg's weight; 85% vs 82% from depth) sit at or above that. The "approximately submodular anyway"
escape is closed by our own measurements — the candidate has this and it is correct.

**Third: the inverted-U is not evidence of a supermodular interference term.** 30→80, 60→85,
90→83, 120→82, full→82 is equally consistent with a *fixed* attention budget being diluted — a
per-item effect that depends on |S| but not on which items — which is not an interaction at all
and has no curvature sign. The falsifier (measure Δᵢ for a fixed hard negative across nested
packs) is the right experiment and should be run before any DS language is used; but note it
measures the effect **at one order**, so it must hold order fixed and say so.

**Verdict: already-published (Lin & Bilmes 2011; Iyer–Bilmes), and the framing is void because
the objective is order-dependent.**

---

## §6. Access-driven (query-log) layout via recursive bisection

**Closest published work — this is a product of three published things.**

- **[LISTED]** Kabiljo et al., *Social Hash Partitioner*, VLDB 2017, arXiv:1707.06665 — recursive
  bisection over a bipartite query×item hypergraph. (Found by the candidate; confirmed.)
- **[LISTED]** Dhulipala et al., *Compressing graphs and indexes with recursive graph bisection*,
  KDD 2016, arXiv:1602.08820, plus **[LISTED]** Mackenzie et al., *"Compressing Inverted Indexes
  with Recursive Graph Bisection: A Reproducibility Study"*, ECIR 2019, and the production
  implementation in **[LISTED]** PISA (pisa-engine.github.io/pisa/book/guide/reordering.html).
- **Query-log-driven index layout is decades old in IR.** **[LISTED]** *"A Three Level Search
  Engine Index Based in Query Log Distribution"*, SPIRE 2003 (Springer) — index tiering directly
  from the query-log distribution; [RECALL] Carmel et al., static index pruning from query logs,
  SIGIR 2001. **[LISTED]** *"Faster Dynamic Pruning via Reordering of Documents in Inverted
  Indexes"*, SIGIR 2023 — reordering chosen for *traversal* behaviour, not compression.
- **And the RAG-specific square is now occupied too.** **[LISTED]** *"CacheWeaver: Cache-Aware
  Evidence Ordering for Efficient Grounded RAG"*, arXiv:2606.19667; **[LISTED]** *"RAGCache++:
  Cache-Aware Document Ordering for Low-Latency RAG Serving"*.

The residual — (query-log bipartite bisection) × (single-machine CSR page residency) × (PPR
frontier) — is a three-way intersection of published components. That is a legitimate engineering
combination and it is explicitly **not** a candidate under this review's own rule ("combine X and
Y is not a candidate").

**Mathematical attack on the algorithmic claim, which is the load-bearing one at 3×10⁹ nodes.**

Dhulipala's local search scales because the per-move gain of the **log-gap** objective decomposes
per edge, giving O(1) amortized gain updates. The page objective
C_page(π) = E_q[ |{ ⌊pos_π(v)/P⌋ : v ∈ touched(q) }| ] does **not** decompose per edge. It depends
on the multiset of *positions modulo page size* — a global, non-local quantity. Moving one vertex
in a contiguous CSR array shifts the page assignment of an entire suffix, so a single move can
change the page-membership of Θ(n) vertices and therefore the objective's value for every query
whose touched set intersects that suffix. **The joint objective C_gap + λ·C_page cannot preserve
the amortized O(1) per-move update that makes bisection affordable.** Fixing this requires a
different move set (swap-within-page, block-level moves) — at which point the algorithm is no
longer recursive graph bisection and the borrowed guarantees do not transfer.

**What the workload violates.** The programme measured touched-node count growing ~N^0.65 across
an 11× corpus increase. That is the wrong shape for this optimization: a layout wins when the hot
set is small, stable and reused. A touched set that *grows* with corpus size, driven by a
per-query PPR frontier, is diffuse. The candidate's own falsifier (correlate "is-edge-in-topology"
with "co-touched-by ≥2 queries") is exactly right and should be run first — but note the outcome
is bad either way: high correlation ⇒ query bisection ≡ structural bisection (Dhulipala already
does it); low correlation ⇒ the co-access graph is query-specific and drifts, and the layout is
immutable with no online correction, which is the covariate-shift failure the candidate itself
cites for Bao (24× tail blowup at a 2× data-size shift).

---

## §7. A real cost-based optimizer for retrieval

**Verdict: already-published, and recently. This is the most thoroughly anticipated candidate.**

**[READ]** *Exqutor: Extended Query Optimizer for Vector-augmented Analytical Queries*,
Kim, Lim, An, Sen, Park, arXiv:2512.09695. Abstract verbatim (fetched):

> "efficiently executing such queries remains challenging due to **inaccurate cardinality
> estimation for vector search components, leading to suboptimal query plans**. … Exqutor is a
> pluggable cardinality estimation framework designed to address this issue, leveraging exact
> cardinality query optimization techniques … In scenarios lacking these indexes, we employ a
> sampling-based approach with adaptive sampling size adjustment … We integrate our framework
> into pgvector, VBASE, and DuckDB, demonstrating performance improvements of up to four orders
> of magnitude."

and, quoted from the body:

> "Most generalized vector database systems … use simplistic fixed selectivity values for VSS
> operators regardless of query predicates or data distribution, which often misleads the
> optimizer."
> "PostgreSQL's cost model remains insufficiently equipped to accurately reflect the performance
> characteristics of ANN-based vector indexes."

That is the candidate's central thesis — *cardinality estimation for retrieval operators is the
hard part of a retrieval optimizer, not plan enumeration* — stated, implemented against three
engines, and measured. Supporting cluster: **[LISTED]** AnalyticDB-V, PVLDB 13(12):3152 (2020),
a cost-based optimizer choosing among vector-first / predicate-first hybrid plans; **[LISTED]**
VBASE, OSDI 2023 (relaxed monotonicity unifying vector and relational execution);
**[LISTED]** *"Adaptive optimization for hybrid vector-relational queries via cost…"*,
Sci. Rep. 2026 (nature.com/articles/s41598-026-58877-1). The bandit half is Bao/Neo/Balsa, which
the candidate already found.

Note also that Exqutor's **ECQO** — "execute a lightweight vector index search *during query
planning*" — is a better answer than the candidate's regime classifier: it *measures* the regime
instead of predicting it, and therefore has no model to drift.

**Mathematical attack on the residual claim.** The candidate's distinctive assertion is:

> "no relational operator has this property [corpus-size-invariant cost]"

False twice. (a) Any operator with a bound output budget is size-invariant: index-nested-loop
with a LIMIT pushdown, top-k with an index, an early-termination WAND scan. (b) The invariance is
§0's tautology — the ε-threshold *is* the budget. And the consequence is fatal to the whole
framing: **a cost model whose cost is a constant carries zero information for plan selection.**
The optimizer needs cost *as a function of achieved quality*, and no operator in the proposed
algebra has a quality model.

Worse, the classical optimizer's soundness rests on candidate plans being **semantically
equivalent** — the optimizer may pick freely because every plan returns the same rows. Retrieval
plans are **not** equivalent: they return different sets. Choosing among them is model selection
against an end-task objective, not cost minimization; and that objective is observable only
through an LLM judge with a measured **±6 pp run-to-run band** (the programme's own §0bn finding,
which cost it four wasted tuning iterations). **You cannot fit or validate a plan-selection policy
over a 7-operator space against a signal whose noise floor exceeds the effects you are choosing
between.** That is the reason to not build this, and it is independent of all the prior art.

---

## §8. Certified retrieval: LTT head + capture-recapture tail

**Closest published work.** **[LISTED]** ConANN, *"Conformal Approximate Nearest Neighbor
Search"*, PVLDB 19(1):29–42 — which this programme has already reinvented once, per its own
record. Plus C-RAG (arXiv:2402.03181), TRAQ (arXiv:2307.04642, including its PAC/training-
conditional variant in Appendix B.1), Learn-then-Test (arXiv:2110.01052), Gibbs–Cherian–Candès
(arXiv:2305.12616), Foygel Barber et al. (arXiv:1903.04684) — all correctly identified by the
candidate. Add **[LISTED]** *"Sequential capture-recapture method"*, Sequential Analysis 2026,
for the tail half (see §4). **Part A is a published recipe (LTT) applied to a new knob (ε).
TRAQ Appendix B.1 already supplies the training-conditional variant for retrieval.**

**Mathematical attack — exchangeability fails at the root, so both halves are void under agentic
use, and this defect also applies to ConANN.**

Conformal prediction and Learn-then-Test both require the calibration and test points to be
exchangeable. In this system the retriever is driven by an **agent loop**: the next query is a
deterministic-plus-stochastic function of the previous retrieval's output (§0ba: the kernel's
tool-choice depends on prior results; §0h: the follow-up composes frame ∩ query). Under adaptive
query generation the test point is not exchangeable with the calibration set, and **no conformal
guarantee — marginal, training-conditional, or group-conditional — survives.** Weighted conformal
under covariate shift [RECALL: Tibshirani et al., NeurIPS 2019] needs a known or estimable
likelihood ratio; adaptive conformal inference [RECALL: Gibbs & Candès, NeurIPS 2021] gives
long-run coverage but requires **observing whether each prediction was covered**. We never
observe the ground-truth relevant set at serve time. **There is no feedback signal, therefore no
online correction, therefore no drift detection.** The certificate is exactly as good as the
calibration set's resemblance to live traffic, and there is no way to know when that ends.

**Second attack: the union bound is a category error.** Part A's guarantee is a frequentist
statement whose randomness is the *calibration draw*; Part B's interval is a per-query statement
whose randomness is an *assumed capture model*. α_A + α_B is only a valid composition when both
are probability statements over the same probability space. They are not. TRAQ's union bound is
legitimate precisely because both of its stages are conformal over the same exchangeable draw.
Composing a risk-control bound with a parametric interval by adding their α's produces a number
with no operational meaning.

**Third: the tail is not a random sample.** ACL's r_max bound is correct and additive, so it is
uninformative once π(t) ≲ r_max — the candidate has this. But the set with π̂ = 0 is not a random
subset of the tail: it is exactly the complement of the pushed set, chosen by the algorithm as a
function of the query. Capture-recapture over it requires algorithmic inclusion to behave like
random capture. It does not. Same defect as §4, and it is the one that actually decides whether
the number means anything.

---

## Summary table

| # | Candidate | Closest published work | Anticipation | Fatal flaw found |
|---|---|---|---|---|
| 1 | Graph escapes curse, metric doesn't | Diwan et al., NeurIPS 2024 (2405.18680) | **Full** — dimension-free O(√n log n) upper bound + Ω(n^{1/2}) lower bound for random points in O(log n) dims | Lower bound forbids the strong claim; conjecture's conductance floor is self-defeating; asymmetry is §0's artifact |
| 2 | AMG / multigrid for PPR | Treister–Yavneh 2011; De Sterck et al. 2011 | Partial (they solve the harder undamped problem) | κ(I−(1−α)W) ≤ (2−α)/α = O(1) — nothing to precondition; + norm≠rank; + coarse fill-in busts 8 GB |
| 3 | LIMIT composition over a hierarchy | Miltersen et al. JCSS 1998 / cell-probe; PQ (Jégou 2011) | **Full** (round separation) | Needs free per-node embeddings we cannot have; sibling reading assumes cluster-aligned relevance our own boundary-replication result refutes; tree is *strictly weaker* on LIMIT's quantifier |
| 4 | Anytime-valid "retrieved enough" | Sequential Analysis 2026 seq. capture-recapture; TAR stopping line | Partial→likely full (unread paywalled paper) | Index probes are deterministic ⇒ no draw to bet against; capture prob. correlates with relevance ⇒ downward bias; k=3 unidentifiable |
| 5 | Evidence pack as submodular max | Lin & Bilmes ACL 2011; Iyer–Bilmes DS | **Full** | Utility is order-dependent (+17.4 pts from reordering the SAME units) ⇒ not a set function ⇒ apparatus undefined |
| 6 | Query-log recursive-bisection layout | SHP VLDB 2017 + Dhulipala KDD 2016 + query-log tiering SPIRE 2003 | **Full as a composition** | C_page does not decompose per edge ⇒ O(1) amortized move update is lost ⇒ unaffordable at 3e9 |
| 7 | Cost-based retrieval optimizer | **Exqutor arXiv:2512.09695**; AnalyticDB-V VLDB 2020; VBASE OSDI 2023 | **Full** | Constant cost ⇒ zero plan-selection information; plans are not semantically equivalent; objective's noise floor (±6 pp judge) exceeds the effects |
| 8 | Certified retrieval (LTT + capture-recapture) | ConANN PVLDB 19; TRAQ App. B.1; LTT | **Full** | Agentic queries break exchangeability ⇒ all conformal guarantees void, with no observable coverage signal for online correction; union bound over two different probability spaces |

---

## The three things worth doing, none of which is a breakthrough

1. **Run §0's matched-recall experiment** (hours, existing harness). Relax the metric bound's
   exactness constraint to recall 0.887 and report scan fraction. This decides whether the
   programme's founding asymmetry exists at all. Highest information per unit cost by a wide
   margin.
2. **Read the two unread papers before any novelty claim is filed**: *"Sequential capture-recapture
   method"*, Sequential Analysis 2026 (doi 10.1080/07474946.2026.2620792), and *"Early Recall
   Estimation and Stopping in TAR"*, ACM 2026 (doi 10.1145/3774905.3795598, returned 403 here).
   Both sit directly on C4/C8.
3. **Run C1's configuration-model null** — degree-preserving rewiring of the real kNN graph, then
   re-run the existing ACL harness. Not to defend the conjecture, but to find out whether the
   graph leg's measured weakness (weight 0.3; uniform RRF 0.746 < dense-only 0.811) is structural.

---

## Sources, with verification status

**[READ] — fetched and quoted this session**
- arXiv:2405.18680 — Diwan, Gou, Musco, Musco, Suel, *Navigable Graphs for High-Dimensional
  Nearest Neighbor Search: Constructions and Limits*, NeurIPS 2024. Abstract verbatim.
- arXiv:2512.09695 — Kim, Lim, An, Sen, Park, *Exqutor: Extended Query Optimizer for
  Vector-augmented Analytical Queries*. Abstract + body quotes verbatim.
- arXiv:2403.05198 landing page — *Efficient Algorithms for Personalized PageRank Computation:
  A Survey* (TKDE 2024). Negative evidence only: no multigrid/multilevel/coarsening/aggregation/
  hierarchical on the fetched page. Full taxonomy NOT read.
- aclanthology.org/P11-1052 — Lin & Bilmes, *A Class of Submodular Functions for Document
  Summarization*, ACL-HLT 2011. **Metadata confirmed; abstract NOT retrieved** (page carries
  citation metadata only). Its MMR/monotonicity content below is [RECALL].

**[LISTED] — title + URL from a search listing, not read**
- Kabiljo et al., *Social Hash Partitioner*, VLDB 2017, arXiv:1707.06665.
- Dhulipala et al., KDD 2016, arXiv:1602.08820; Mackenzie et al., ECIR 2019 reproducibility study;
  PISA reordering docs.
- *Faster Dynamic Pruning via Reordering of Documents in Inverted Indexes*, SIGIR 2023
  (10.1145/3539618.3591987).
- *A Three Level Search Engine Index Based in Query Log Distribution*, SPIRE 2003.
- *CacheWeaver: Cache-Aware Evidence Ordering for Efficient Grounded RAG*, arXiv:2606.19667;
  *RAGCache++: Cache-Aware Document Ordering for Low-Latency RAG Serving*.
- AnalyticDB-V, PVLDB 13(12):3152 (2020); VBASE, OSDI 2023; *Adaptive optimization for hybrid
  vector-relational queries via cost…*, Sci. Rep. 2026 (s41598-026-58877-1).
- ConANN, *Conformal Approximate Nearest Neighbor Search*, PVLDB 19(1):29–42.
- *Sequential capture-recapture method*, Sequential Analysis 2026, 10.1080/07474946.2026.2620792.
  **Unread, paywalled — directly on C4/C8.**
- *Early Recall Estimation and Stopping in Technology-Assisted Reviews via …*, ACM 2026,
  10.1145/3774905.3795598. **HTTP 403 — unread.**
- *Stopping Methods for Technology-assisted Reviews Based on Point Processes*, TOIS
  (10.1145/3631990); arXiv:2312.03171; arXiv:2311.08597; arXiv:2606.07071; SALτ, DMKD 2023.
- Miltersen, Nisan, Safra, Wigderson, *On Data Structures and Asymmetric Communication
  Complexity*, JCSS 1998; Pătraşcu, arXiv:1010.3783; Barkol & Rabani.
- *Graph Coarsening with Message-Passing Guarantees*, NeurIPS 2024; *Approximating Single-Source
  PPR with Absolute Error*, ICDT 2024; *Efficient and Accurate PageRank Approximation on Large
  Graphs*, ACM 2024.

**[RECALL] — training knowledge, NOT re-verified this session. Leads, not citations.**
- Zhu, Lattanzi, Mirrokni, *A Local Algorithm for Finding Well-Connected Clusters*, ICML 2013.
- Jégou, Douze, Schmid, product quantization, TPAMI 2011.
- Carmel et al., static index pruning from query logs, SIGIR 2001.
- Tibshirani et al., weighted conformal under covariate shift, NeurIPS 2019; Gibbs & Candès,
  adaptive conformal inference, NeurIPS 2021.
- Rubinstein, SETH-hardness for approximate nearest neighbour, STOC 2018.
- Chung's directed Laplacian / directed Cheeger inequality.
- Lin & Bilmes' argument that MMR-style coverage-minus-redundancy is non-monotone and forfeits
  (1−1/e) — the load-bearing content of the [READ]-metadata ACL 2011 paper, whose abstract I
  could not retrieve. **Verify before quoting.**

**Search hygiene note.** DuckDuckGo returned **zero results** for two quoted/boolean queries
(`"technology-assisted review" … OR "e-value" OR "anytime-valid"` and the conformal-recall query
with quoted phrases) and real results for their unquoted rewrites. **A zero-result DDG response
for a quoted/boolean query is a parser artifact, not evidence of absence** — the candidate notes
in C4/C8 that arXiv abstract-field searches returned 0 for several intersections; those negative
results should be re-run without field restriction before being treated as gaps.
