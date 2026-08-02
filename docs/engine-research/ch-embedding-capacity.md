# Embedding Capacity Theory Beyond LIMIT

## 1. The mechanism beneath the headline number

Our design notes carry the LIMIT result (Weller, Boratko, Naim, Lee — "On the Theoretical
Limitations of Embedding-Based Retrieval," ICLR'26, arXiv:2508.21038) as an established
fact: `n = -10.53 + 4.03d + 0.052d^2 + 0.0037d^3`, giving a critical corpus size of
1,709,799 documents at d=768. That formula does not show *why* a bound exists, and the
mechanism is load-bearing for everything below.

**PUBLISHED.** The paper's Theorem 1 is a sphere-packing argument over the unit sphere
in R^d. Define a k-subset S of an n-document corpus as *realized with margin γ* if there
is a unit query vector u_S with `min_{i∈S}⟨u_S,v_i⟩ ≥ max_{j∉S}⟨u_S,v_j⟩ + 2γ` — the
score gap between the worst included document and the best excluded one is at least 2γ.
If every one of the `C(n,k)` possible k-subsets must be realizable this way for *some*
query, the authors construct a unit vector u_S per subset and show the open balls
`B(u_S,γ)` are pairwise disjoint and contained in `B(0,1+γ)`; a volume-ratio argument
over d-balls then gives `C(n,k) ≤ (1+1/γ)^d`, i.e. **d ≥ log C(n,k) / log(1+1/γ)**. This
is a genuine information-theoretic lower bound, not a training artifact: it holds for any
set of unit vectors, including ones a perfect optimizer could construct directly (the
paper verifies it by directly optimizing *free* embedding parameters against the test
qrels — no encoder, no generalization gap — and the wall still appears).

The paper connects this to two named results in learning theory. First, **sign-rank**:
the smallest d for which a real matrix R with `sign(R)=A` exists, for a target sign
pattern A (here, the qrel matrix of query-document relevance). Second, a citation to
**Alon, Frankl, and Rödl (1985)**, "Geometrical realization of set systems and
probabilistic communication complexity," whose cyclotomic-polynomial construction the
LIMIT authors invoke to state that *any* qrel matrix has sign-rank at most 2k,
independent of n. Sign-rank is, in turn, the quantity Paturi and Simon's 1986 paper on
probabilistic communication complexity ties to the **unbounded-error two-party
communication complexity** of the Boolean function the matrix encodes: two parties want
to compute the sign of an inner product of their inputs, and the minimum achievable
message length is essentially `log2(sign-rank(M))`. I could not extract the exact
theorem statement from the scanned PDF; I state the relation as it is universally cited
in the sign-rank literature, not quoting a specific page.

**A tension worth flagging rather than papering over (DERIVED, unresolved in the text I
could access).** The sphere-packing theorem degenerates as γ→0 — `log(1+1/γ)→∞`, so its
own lower bound on d collapses toward zero as margin vanishes — while the Alon et al.
sign-rank result puts a margin-*independent* floor at roughly 2k, implying existence
should need only a handful of dimensions even at zero margin. Yet the paper's own
empirical free-embedding curve, optimized with no encoder and no stated target margin
(closer to "just realizable" than to γ=0.1), needs d=768 to reach n=1.7M at k=2.
Plugging n=1.7M, k=2, γ=0.1 into Theorem 1 gives d ≥ 11.7 — two orders of magnitude below
what SGD on free parameters actually needed. The honest reading: **sign-rank ≤ 2k is an
existence bound for a specially constructed worst-case matrix, not a claim that a
realistically-structured qrel matrix achieves that same tiny rank** — the Alon et al.
cyclotomic construction exploits structure a real relevance pattern, or an optimizer
searching a non-convex landscape, has no reason to find. Existence, margin-robust
existence, and SGD-trainability are three different quantities the source material does
not cleanly separate, and I treat the gap as open rather than settled.

Separately, and relevant to why VC dimension is the wrong invariant to reach for here:
Alon, Moran, and Yehudayoff, "Sign rank versus VC dimension" (arXiv:1503.07648, COLT'16),
prove that for VC dimension 2 the maximum possible sign-rank of an N×N sign matrix is
`Θ̃(√N)` — sign-rank can grow polynomially in matrix size even when VC dimension is
pinned at a constant. **PUBLISHED.** This is why LIMIT reaches for sign-rank rather than
VC dimension: VC dimension bounds the *sample complexity of learning* relevance, not the
*dimension needed to represent* it once learned. A system can have low VC dimension and
still need large embedding dimension to realize a combinatorially rich top-k structure.

## 2. Multi-vector (ColBERT/PLAID): why the flat bound does not transfer, and what it costs

**PUBLISHED, directly from the source.** The LIMIT paper's own limitations section states
the sphere-packing argument is specific to the single-vector, single-inner-product
paradigm: "our experiments provide theoretical insight for the most common type of
embedding model (single vector) [but] they do not hold necessarily for other
architectures, such as multi-vector models." Empirically they still ran GTE-ModernColBERT
against LIMIT and found it "significantly better than single-vector models (although far
from solving the task)" — evidence the ceiling is *raised*, not eliminated, by late
interaction, with no closed-form theory offered for how much.

**PROPOSED — a geometric argument for why.** ColBERT-style late interaction scores a
query against a document as `score(q,d) = Σ_{i=1}^{L_q} max_{j=1}^{L_d} ⟨u_i, v_j⟩`
(MaxSim). The inner `max_j` term over a fixed document's L_d token vectors is, for a
varying query direction u, exactly the **support function** of the convex hull of those
L_d vectors: `max_j⟨u,v_j⟩ = h_{conv(V_d)}(u)`. A document is therefore not scored as a
point in R^d, as the sphere-packing proof assumes, but as a **convex polytope with up to
L_d vertices**, whose support function the query probes at L_q directions and sums. The
sphere-packing proof depends critically on scores being *linear* (hence a bilinear score
matrix of rank ≤ d) in the query direction for a fixed document; a support function is
only piecewise-linear, so the volume-packing argument does not carry over. By McMullen's
Upper Bound Theorem (1970) — a cyclic polytope with n vertices in dimension d has
`Θ(n^⌊d/2⌋)` faces, the maximum achievable by any d-polytope with that many vertices —
the *combinatorial* richness available to a document with L_d≈36-500 token vectors at
even a modest d=128 (⌊128/2⌋=64) is astronomically larger than a single point offers.
This tracks the paper's own citation of order-k Voronoi diagrams (Clarkson 1988) as
"notoriously difficult to bound tightly" — multi-vector scoring induces exactly that kind
of higher-order arrangement. To be precise about the limit of this argument: McMullen
bounds *worst-case combinatorial complexity of a polytope*, not the count of realizable
top-k orderings under a margin constraint — it shows the substrate is far richer, not a
matching, tight LIMIT-style capacity theorem for MaxSim, which does not exist in the
literature I could locate.

**PUBLISHED storage arithmetic.** ColBERTv2 (Santhanam et al., arXiv:2112.01488) uses
d=128 per token and centroid-plus-residual compression: 4 bytes for a centroid index plus
16 or 32 bytes for a 1-bit or 2-bit residual, i.e. 20 or 36 bytes per token-vector — a
6-10x reduction versus 512-byte (4-byte float32 × 128) uncompressed storage. On MS
MARCO's ~9M passages: uncompressed 154 GiB, 2-bit 25 GiB, 1-bit 16 GiB. Effectiveness:
39.7% MRR@10, ahead of RocketQAv2 (38.8%) and SPLADEv2 (36.8%). PLAID (Santhanam et al.,
arXiv:2205.09707), the fast serving engine for the same index, reports 6.8x GPU / 45x CPU
speedups over vanilla ColBERTv2 with *no* recall loss at k=1000 (39.8 MRR@10, 91.3 R@100
on MS MARCO v1), on a 28-core Xeon Gold 6132 with a TITAN V GPU. Crucially for scale,
PLAID's own §5.4 states latency scales with the **square root of dataset size**, since
ColBERTv2 sizes its IVF centroid count proportionally to `√(embeddings)`. Its largest
reported measurement, MS MARCO v2 at 140M passages, is 96.1ms (GPU) / 181.9ms (CPU) at
k=100.

**DERIVED — extrapolating both dimensions to 3e9.** Using the uncompressed 154 GiB / 9M
passages figure (512 bytes/token, cleaner than back-solving from the compressed sizes,
which appear to include IVF bookkeeping): 154 GiB ≈ 165.36e9 bytes ≈ 322.96M
token-vectors, or **≈35.9 tokens/passage** on average for MS MARCO. Holding that density
at 3e9 documents and moving to 2-bit compression (36 bytes/vector):
`3e9 × 35.9 × 36 bytes ≈ 3.88e12 bytes ≈ 3.5 TiB` for the token-vector payload alone,
before topology or auxiliary structure — 55-150x our stated 24-64 GB RAM budget, and it
confirms what our L1 design already assumes: multi-vector representations at this scale
are an **NVMe-resident payload**, never a RAM-resident index, exactly like L1's own
co-located full-precision vectors. On latency, PLAID's √N law gives a defensible
projection (not a paper claim): 140M→3e9 documents is 21.4x more corpus, hence
`√21.4 ≈ 4.63x` more centroid-probe cost, projecting 96.1ms→≈445ms (GPU) and
181.9ms→≈842ms (CPU) at k=100 — both above our sub-100ms target, and the faster figure
needs a GPU our commodity box lacks. Multi-vector interaction is a real capacity win, not
a free one: it trades the flat-embedding ceiling for √N-scaling latency and
multi-terabyte payload, neither of which L1 accepts by design.

## 3. Sparse and learned-sparse (SPLADE): high ambient dimension, not high rank per document

**PUBLISHED — directly on point.** The LIMIT paper addresses sparse models explicitly:
"Sparse models (both lexical and neural) can be thought of as single vectors but with
very high dimensionality... Since the d of their vectors is high, they can scale to many
more combinations than their dense vector counterparts." SPLADE (Formal et al.,
arXiv:2107.05720) operates in the BERT WordPiece vocabulary space, `|V|=30,522` — roughly
40x the ambient dimension of a typical d=768 dense embedding. A FLOPS-regularized
"highly efficient" SPLADE variant activates only ~18 nonzero terms per document on
average (documents also gain ~5 expansion terms beyond their literal vocabulary), storing
its MS MARCO index in under 1.4 GB.

**DERIVED — the correct capacity argument, and the correction it makes.** It is tempting
to read "high dimension, few nonzeros" as a contradiction, but the sign-rank/rank
argument does not care about per-row sparsity. For a score matrix `S = Q·Doc^T` with Q an
n×D and Doc an m×D matrix (D=30,522 here), `rank(S) ≤ min(n, m, D)` regardless of how many
entries in any row of Q or Doc are zero — sparsity reduces storage and compute per vector,
not the rank ceiling the sphere-packing argument bounds. So SPLADE's capacity advantage
comes from its **ambient dimension being ~40x larger than a typical dense d**, not from
sparsity as such. I deliberately do **not** extrapolate the empirical cubic fit (measured
over d∈[4,45], extended by the authors only to d=4096 giving "500k(512), 1.7m(768),
4m(1024), 107m(3072), 250m(4096)" — all four consistent with the cubic when I recompute
by hand) out to d=30,522; a cubic fit on a narrow domain is not a trustworthy extrapolant
7x past the authors' own furthest point. The theorem itself generalizes cleanly and I use
it directly (§4) rather than the fit.

**DERIVED storage arithmetic at 3e9.** Scaling SPLADE's own published density (1.4 GB /
8.8M docs ≈ 159 bytes/doc, an inverted-index total including postings and weights) to
3e9 documents: `3e9 × 159 bytes ≈ 4.77e11 bytes ≈ 444 GiB` — well past a 24-64 GB RAM
budget, needing NVMe residency with only compact frequency summaries in RAM. Capacity is
not the whole story: SPLADEv2's 36.8% MRR@10 trails ColBERTv2's 39.7% despite SPLADE's
far larger ambient dimension — consistent with our own HippoRAG-2 finding (+2.8 F1 over a
strong dense baseline, a modest gain despite genuine structural advantage), that raw
capacity is necessary but not sufficient; what the model *chooses* to encode still
dominates.

## 4. Does the LIMIT bound compose multiplicatively across levels? Verifying the L1 argument

The question as posed — "if a vector only ranks within its parent cluster of ~100, does
the bound compose multiplicatively across levels" — is imprecise enough to hide two very
different claims, one false and one true and useful. I derive both explicitly.

**REFUTED, as literally stated.** LIMIT's bound is fundamentally information-theoretic:
realizing a specific k-subset out of n costs at least `log2 C(n,k)` bits of
"which-subset" information, and Theorem 1 says a d-dimensional embedding with margin γ
can carry at most `d·log2(1+1/γ)` bits of that. Decomposing the corpus into a tree does
not create free information. If a query's true top-k answer set is adversarially
scattered — a member behind nearly every branch at some level, as LIMIT's own stress-test
queries are explicitly constructed to be (conjunctive, attribute-style queries built to
require exactly this) — then at whatever level the scattering occurs, that level's local
sub-problem has `k_i` genuinely required branches. If `k_i` exceeds the routing beam
width, that level cannot represent the true answer and recall is lost there, full stop.
No number of cheap, low-dimensional levels beneath it can recover information a level
above failed to pass through. Hierarchy does not multiply capacity; it does not increase
the total bits available anywhere in the system.

**VALIDATED, correctly scoped — and this is the version that matters for L1.** What
hierarchy legitimately buys is not more total capacity but a **better allocation** of it:
instead of one flat embedding carrying `log2 C(n_global,k)` bits in a single shot, the
requirement is re-partitioned across L levels, each resolving only a **local** sub-problem
of size `n_i≈100` (the level's fan-out) rather than the global corpus. Computed directly
from Theorem 1 (`d ≥ log2 C(n,k) / log2(1+1/γ)`) at γ=0.1 (the paper's own theoretical
value, `log2(11)≈3.459` bits/dimension), for a routing decision at fan-out n=100: at k=3
(`C(100,3)=161,700`), **d ≥ 5.00**; at k=5 (`C(100,5)=75,287,520`), **d ≥ 7.56**. Compare
the flat, global problem at n=3e9 (`log2 C(n,k)≈k·log2(n)-log2(k!)` for k≪n,
`log2(3e9)≈31.48`): at a modest k=10, `log2 C(3e9,10)≈314.8-21.79≈293.0`, giving
**d ≥ 84.7** for a single flat embedding to guarantee every size-10 subset realizable at
the same margin. A per-level decision at F=100, beam=3-5 needs ~5-8 dimensions; MRL-64
provisions 64 — an 8-13x headroom over the theorem's bare minimum at that local scale.
That headroom is not waste: it is what a fixed-γ theorem predicts is needed to buy back
margin lost to int8 quantization and MRL truncation, consistent with the measured
recall@10=0.887 holding up under both.

This also gives a first-principles account of an already-measured fact rather than
treating it as an empirically-tuned coincidence: our own numbers show multi-level
routing "loses ~8 recall pts per level at beam M=1 and RECOVERS to flat-level recall with
beam M>=3 + boundary replication." The derivation above predicts exactly this shape.
Beam=1 means each level can resolve only a k_i=1 local sub-problem; any true answer that
requires branching into ≥2 clusters at that level is structurally unrepresentable, and
that failure is a hard, information-theoretic wall, not a tuning artifact — matching the
observed flat per-level loss. Boundary replication is best understood as *pre-paying* the
information cost of ambiguous, cluster-straddling documents by placing them in multiple
branches at index-build time, so a narrower query-time beam can still reach them: a
genuine trade of index size for query-time beam width, not a heuristic patch.

**The honest limitation, stated plainly for the design record.** The validated argument
rests on an assumption our architecture makes implicitly: real queries' true relevant
sets are **geometrically or graph-community coherent** — concentrated behind a small
number of branches at each level — rather than adversarially scattered the way LIMIT's
own stress-test queries are built to be. Where that holds, hierarchy is close to free
(the 8-13x headroom above). Where it fails — a genuinely conjunctive, cross-community
query whose correct answer set does not respect our KG's community structure —
CARTOGRAPH's L1 inherits the identical LIMIT ceiling, just distributed one
capacity-starved level at a time instead of concentrated in one embedding, and no beam
width short of the corpus recovers it. This is not covered by the separate theory that
exists for hierarchical graph search — HENN (arXiv:2505.17368) proves
`O(d·d*·ρδ·log²n)` worst-case query time for hierarchical navigation graphs, but that
assumes the underlying metric already ranks documents correctly and asks only whether
greedy routing can *find* the right answer given a valid geometry. It says nothing about
whether the geometry has capacity to represent that answer at all — exactly LIMIT's
question, and exactly the gap this section closes for our design, only partially, with
the residual risk named rather than assumed away.
