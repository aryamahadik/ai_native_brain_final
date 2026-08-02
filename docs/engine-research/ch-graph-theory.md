# Graph-theoretic structure of knowledge graphs: what predicts 3 bits/edge versus 14

## 1. Why this is a real theory problem, not a compression footnote

E1 already measured a topology cost of **13.60 gap-bits/edge** for our corpus under the best
ordering tried so far (hubs-first + community order; interval/run-length coding made things
*worse* — a knowledge graph has no runs of consecutive neighbour ids the way a citation or web
graph does). That number arrives without the fact that decides whether it is good or bad news:
is 13.60 near a *floor* this graph cannot beat under any ordering algorithm, or a mediocre
ordering leaving several bits/edge on the table that full recursive bisection would recover?
The two readings call for opposite next actions, and the only way to tell them apart *before*
paying for the expensive pass is to measure a property of the graph itself, independent of any
ordering algorithm's output. This chapter identifies that property, grounds it in published
compression research reporting the same metric (bits/edge) on real graphs spanning almost
exactly the 3–14 range in the prompt, and proposes a near-free way to measure it using
computation CARTOGRAPH's L1 already does for routing.

## 2. Degree distribution: power law in name, heterogeneous in practice

Preferential-attachment growth produces heavy-tailed, approximately power-law degree
distributions in almost every real network studied at scale (Barabási & Albert, "Emergence of
Scaling in Random Networks," *Science* 286, 1999). Knowledge graphs inherit this, but as
**relational multigraphs** the heterogeneity is sharper than one exponent captures: degree is a
property of (node, predicate), not of the node alone. Some predicates are near-functional (one
object per subject, low degree by construction); others are structurally hub-forming. Our own
corpus makes this concrete without an external citation: `TOPIC_AFFINITY` is the single largest
edge type at 44,006 active edges, attaching many signals to comparatively few topic nodes — the
kind of skew a single "average out-degree 2.76" hides. A mechanistic study of entity-degree
effects on open-world link prediction (arXiv:2503.12139, 2025) measured this skew's downstream
cost directly: Spearman correlation between entity degree and prediction quality (MRR) of
**0.89**, Pearson **0.71** (p = 1.4×10⁻¹³), embedding-quality index 0.535 (high-degree) versus
0.166 (low-degree). Degree skew is therefore not only a storage question (44.6% of our measured
topology cost, concentrated in the offset array) but a *quality* question — why L2's hub-discount
weighting and bidirectional hub caps exist on both sides of a push, not just the seed side.

## 3. Small-world structure: why traversal stays flat while N grows

A small-world graph combines high local clustering with a short average path length via a
comparatively small number of long-range "shortcut" edges (Watts & Strogatz, "Collective
Dynamics of 'Small-World' Networks," *Nature* 393, 1998). The largest empirical confirmation at
social-graph scale is Facebook's full friendship graph — 721 million active users, 69 billion
edges — measured by Backstrom, Boldi, Rosa, Ugander, and Vigna ("Four Degrees of Separation,"
WebSci 2012; arXiv:1111.4570): average distance **4.74**, average degrees of separation **3.74**.
Mean degree there is ≈191, and log(N)/log(⟨k⟩) ≈ 20.4/5.25 ≈ 3.9 — close to the observed distance
despite 69 billion edges, i.e. diameter is essentially insensitive to N, the defining signature
of small-world structure. This is *exactly* the property our own ACL local push exploits, staying
flat at 29,411 pushes (4.4% of the 1/(α·ε) bound) across an 11× growth in node count, projecting
to ≈81,000 nodes touched — 0.0027% of the corpus — at 3×10⁹ nodes: small-world structure is why a
bounded-radius local method can reach relevant mass without the radius growing with N. A lattice,
or a graph built mostly of long deterministic `REFERENCES` chains with no shortcuts, would force
diameter — and push count — to grow polynomially with N instead.

But small-world-ness and compressibility are **different axes**, and conflating them is the
first trap here. Twitter's follower graph is small-world by every standard measure — and one of
the *worst*-compressing graphs in the published literature (§4). Diameter says how far you must
travel; it says nothing about whether the ids you pass through are numbered so consecutive
neighbours land close together in id-space, which is the only thing gap encoding gets paid for.

## 4. Community quality is the compression lever — not degree, not diameter

The cleanest evidence base here comes from two papers in one lineage, both reporting the same
metric (WebGraph/BV bits per edge, Boldi & Vigna, "The WebGraph Framework I," WWW 2004) on real
graphs under multiple orderings.

Boldi, Rosa, Santini, and Vigna's Layered Label Propagation (LLP; "Layered Label Propagation: A
MultiResolution Coordinate-Free Ordering for Compressing Social Networks," WWW 2011,
arXiv:1011.5425) reorders nodes by running label-propagation clustering at a sequence of
resolution parameters and stitching the cluster hierarchies into one order — a pure
community-detection reordering. Their Table 7 (random initial order): LiveJournal LLP=10.90
bits/edge against BFS=15.1; DBLP LLP=6.88 against BFS=8.91; Hollywood LLP=5.14 against BFS=7.81.
Their own correlation analysis between "average gap cost" and actual achieved bits/edge finds
**r = 0.9681**, versus only **r = 0.1742** for average *distance* in the ordering: gap-locality
predicts compression almost perfectly, raw geometric distance barely does. The same paper
explicitly rejects **modularity** as a usable quality signal at their scale, citing its known
resolution limit (Fortunato & Barthélemy, "Resolution Limit in Community Detection," *PNAS*
104(1), 2007) — a warning this chapter inherits in §7.

Dhulipala, Kabiljo, Karrer, Ottaviano, Pupyrev, and Shalita's recursive-bisection reorderer ("BP";
"Compressing Graphs and Indexes with Recursive Graph Bisection," KDD 2016, arXiv:1602.08820)
extends Chierichetti et al.'s theoretical compression model (KDD 2009) and reports the same
metric across seven real graphs (their Table 2, BV column, Natural → BP):

| graph | nodes | edges | Natural | BP (best) |
|---|---:|---:|---:|---:|
| web-Google | 356,648 | 5.2M | 20.08 | **4.68** |
| Enron | 9,660 | 224,896 | 7.80 | **6.24** |
| FB-NewOrlean | 63,392 | 1.63M | 14.64 | **8.16** |
| LiveJournal | 4.85M | 85.7M | 14.61 | **10.73** |
| Twitter | 41.65M | 2.41B | 21.56 | **11.62** |

BP wins on all but one graph tested, "providing an 5–20% improvement over the best alternative.
An average gain over a non-reordered solution reaches impressive 50%" (their words). Two facts
jump out together. First, the *range* — 4.68 to 11.62 bits/edge under the best algorithm — is
almost exactly the 3-to-14 span this chapter was asked about, achieved across graphs whose
degree distributions are all broadly power-law and whose diameters are all small-world: degree
distribution and diameter are roughly constant across the table while achieved compression is
not. Second, web-Google's exceptional floor (4.68, lower than the community-only LLP results on
DBLP/Hollywood) is attributed to a property distinct from community structure — **lexicographic
locality**: pages on the same site link to each other and are already numbered consecutively by
URL, so natural order was already halfway to optimal. A knowledge-graph node id has no such
external locality gift; it must come entirely from community structure.

## 5. The theoretical floor: minimum linear arrangement and Cheeger's inequality

Both papers frame reordering as *minimum linear arrangement* (MLA) or its logarithmic-cost cousin
(MLogA, BiMLogA): find a permutation π minimizing Σ log|π(u) − π(v)| over edges — the exact
quantity gap encoding pays for. MLA is classically NP-hard, and — per Dhulipala et al.'s
related-work section — the best known approximation runs on top of this same divide-and-conquer
recursive-bisection template, with **O(√log n)** the best known factor for the underlying problem
class; the *continuous relaxation* of the quadratic ordering objective is solved exactly by the
graph's spectral (Fiedler-vector) ordering — "it is known that the order yields the best
non-trivial solution of a relaxation of the quadratic graph ordering problem" (their §2).

This connects §4's empirical result to a hard theoretical floor via Cheeger's inequality (Cheeger
1970, for manifolds; discrete graph form due to Alon & Milman, 1985, and Alon, "Eigenvalues and
Expanders," *Combinatorica* 6, 1986; canonical statement in Chung, *Spectral Graph Theory*, CBMS
92, 1997), which bounds the conductance of the best balanced cut,

```
φ(G) = min over balanced (A, B) of  edges(A,B) / min(vol(A), vol(B))
```

by the spectral gap λ₂ of the normalized Laplacian in both directions:

```
λ2 / 2  ≤  φ(G)  ≤  sqrt(2 · λ2)
```

If a graph has **no** low-conductance balanced cut *anywhere* — an expander, λ₂ bounded away
from zero at every scale — every bisection step is forced to cut through a constant fraction of
edges, and the achievable MLA/BiMLogA cost (bits/edge) is bounded *below* by that fact,
independent of which reordering algorithm is used. If instead the graph has a genuine hierarchy
of low-conductance cuts (λ₂ small at every recursion level — communities within communities),
recursive bisection or LLP-style label propagation can chase that hierarchy down toward the
local within-community degree. **This is the answer to the chapter's central question**: the
property predicting 3-versus-14 bits/edge is neither the degree distribution's tail exponent nor
the graph's diameter — both nearly constant across §4's reference table while bits/edge varies
2.5×. It is the **conductance profile across recursion scale** — depth and quality of the true
community hierarchy — with locality-in-the-existing-id-space (web-Google's case) substituting
for part of that cost only when it already exists.

## 6. Core-periphery: the structural pole that resists bisection

Community structure is not the only meso-scale organization a graph can have, and the other
common one is the adversary of everything in §5. Core-periphery structure — a densely
interconnected core that is *also* well-connected to a sparse periphery, formalized by Rombach,
Porter, Fowler, and Mucha ("Core-Periphery Structure in Networks," SIAM J. Appl. Math. 74(1),
2014; arXiv:1202.2684) — is explicitly *not separable* the way community structure is: core
nodes are, by definition, well-connected to *both* halves of any balanced cut. This signature
already showed up twice in our own measurements, unnamed: (1) ACL required hub caps on **both**
sides of a push, not just the seed side — the behavioural fingerprint of a core set no local
neighbourhood can avoid touching; (2) type-partitioned per-edge-type CSR was *worse* than the
unified layout (25.99 → 36.81 bits/edge) because partitioning by predicate type is, structurally,
an attempt to bisect along an axis a core-periphery-mixed graph does not respect — it shatters
the graph into near-star fragments (per-(source, type) degree ≈ 1), each paying the full
offset-array tax with none recovering the shared locality a unified ordering exploits.
`TOPIC_AFFINITY`'s 44,006 edges concentrated on few topic nodes is a textbook core signature. A
graph dominated by pure community structure bisects to low bits/edge at every recursion depth
(DBLP, Hollywood in §4); one with a strong core-periphery component instead has a conductance
floor recursive bisection **cannot** cut below — the cut is forced through the core wherever the
balance point is drawn, and bits/edge saturates near log₂ of the local neighbourhood size rather
than continuing to fall with recursion depth.

## 7. What this predicts for E1 — and how to measure it before running the full pass

Putting §5 and §6 together: our measured **13.60 bits/edge** sits inside the LiveJournal/
FB-NewOrlean band (BP-best 10.73/8.16) rather than at either extreme of the reference table —
above web-Google's locality-boosted floor (4.68) but well below the worst *unordered* result in
the whole table (Twitter Natural 21.56, LiveJournal Natural 14.61). That placement is informative
but incomplete: "hubs-first + community order" is considerably cheaper than either LLP's
multi-resolution label propagation or BP's full move-gain recursive bisection, and §4's own
numbers show real algorithm-quality gaps persist even among community-aware methods (Twitter's
single-pass Minhash reaches only 14.76 against BP's 11.62; web-Google's BFS reaches 7.69 against
BP's 4.68). So the honest reading of 13.60 is: **it is not yet possible to tell, from this number
alone, whether our graph is genuinely closer to Twitter's core-periphery-heavy regime (13.60
already near the floor a real BP pass would land at) or LiveJournal/FB-NewOrlean's regime (a full
recursive-bisection pass would plausibly still recover several more bits, by the same 20–50%
margin BP recovered on every reference graph).**

That is precisely the question a conductance measurement answers *without* running the expensive
pass — and CARTOGRAPH already computes almost exactly this quantity as a side effect of routing.
L1's four-level community pyramid exists so beam search has coarse anchors to descend through;
the **proposed** measurement (unimplemented, stated as such) is to compute the realized
conductance of each pyramid level's partition — edges crossing versus min-volume, the quantity
Cheeger's inequality bounds in §5 — as a free byproduct of that build, then regress it against
the seven (partition-quality, achieved BV bits/edge) pairs from Dhulipala et al.'s own BP results
in §4 (their BP partition, not the cheaper LLP one, since BP is the algorithm class we would run
for real at 3×10⁹ nodes). A reading near LiveJournal/FB-NewOrlean's predicts real headroom below
13.60 and justifies the recursive-bisection compute (§8); a reading nearer an expander's predicts
13.60 is close to a genuine floor set by the graph's own core-periphery mixture, and ordering
effort should redirect to Elias-Fano-style offset compression instead — already shown, this
session, to be the larger single lever at our average out-degree (10.3 bits/edge versus 4.4 for
the best ordering found so far).

## 8. What breaks specifically at 3×10⁹ nodes

Two structural facts stop transferring cleanly at this scale, and one algorithmic cost does.

**Modularity degrades as a *measurement* instrument, not just as an optimization objective.**
Fortunato & Barthélemy's resolution limit (§4) means a graph with real fine-grained community
structure shows artificially *merged*, coarser communities under naive modularity maximization
once the graph is large enough — precisely the regime 3×10⁹ nodes sits in. This is why §7's
proposal reads the pyramid's *own* multi-resolution partition, each level probed separately,
rather than a single global modularity score: the resolution limit is a property of collapsing a
hierarchy into one number, not of measuring conductance at a fixed, chosen scale.

**Recursive bisection's *measured* single-machine cost is super-linear in n.** Dhulipala et al.
report single-machine BP processing Twitter (41.65M nodes, 2.41B edges) in 149 minutes on a
32-core/128 GB Xeon E5-2660 workstation — already larger than our 8-core/24–64 GB target. Using
their own cost model, O(m log n + n log²n), the ratio of that cost between our corpus (n=3×10⁹,
m≈8.28×10⁹ at our measured average out-degree 2.76) and Twitter's is

```
(8.28e9·log2(3e9) + 3e9·log2(3e9)²) / (2.41e9·log2(41.65e6) + 41.65e6·log2(41.65e6)²)
  ≈ 3.238e12 / 8.76e10  ≈  37×
```

— a **derived**, not measured, estimate: single-machine BP at our scale would need on the order
of 149 min × 37 ≈ 92 hours on *their* 32-core machine, before our target box's quarter of the
cores. Their own *distributed* Giraph numbers point the same way from a different angle:
processing FB-300M took 350 machine-hours, FB-1B took 2,800 — an 8× cost increase for a 3.3×
node-count increase, i.e. empirically super-linear even under horizontal scale-out, not the
near-linear behaviour the sequential bound would suggest a well-parallelized system should
approach. **Neither number supports running full recursive bisection over 3×10⁹ nodes on
commodity hardware in an operationally acceptable window.** The paper's own mitigation is
directly usable at our scale: its Figure 4 shows the last recursion levels contribute negligibly
to final quality, and their implementation stops log₂(n) − 5 levels early for exactly this
reason; log₂(3×10⁹) ≈ 31.5, so an equivalent truncation prunes only the bottom ~32-node leaves
per branch for a substantial compute saving. Combined with §7's conductance pre-check, the
operationally sound path is: measure conductance cheaply from the pyramid first, run truncated
recursive bisection only if it predicts real headroom, and accept Elias-Fano offset compression
as the dominant lever otherwise.

## 9. Open problems

First, no published structural study reports conductance, modularity, or a power-law exponent
fit for a real production knowledge graph (Wikidata, Freebase, YAGO) at the scale this chapter
needed — every hard number in §4 is from web or social graphs, not entity-relation graphs. That
gap is worth stating rather than papering over: KG-specific structural characterization at
billion-node scale is not something the literature currently supplies, which is the direct
motivation for measuring our own corpus rather than assuming a transfer. Second, §7's calibration
line — regressing achieved bits/edge against pyramid-level conductance using only seven
reference graphs, none of them knowledge graphs — is a small, out-of-domain training set; whether
it predicts our corpus's BP-achievable bits/edge to useful precision, or only to the right order
of magnitude, is unmeasured. Third, whether our mixture of community structure (topic/entity
clustering, which should bisect well) and core-periphery structure (`TOPIC_AFFINITY` and
generic-entity hubs, which should resist it, §6) nets out closer to LiveJournal or Twitter is
exactly the open question §7 proposes to answer and has not yet answered — this chapter narrows
the question to one cheap measurement rather than resolving it from theory alone.
