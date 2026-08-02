# Deduplication and entity resolution at billion scale

**Scope:** MinHash/LSH banding parameter selection, blocking recall/precision tradeoffs, incremental ER,
transitive-closure blowup, and per-core throughput — all at 3×10⁹ nodes, 24–64 GB RAM, NVMe. We measured
**1.78× duplicate edge rows** and **24% duplicate vectors** in our own corpus; this chapter asks what the
literature says the ceiling is, and prices out what bad ER costs once it reaches the graph.

**Bottom line up front:** nobody has published dedup/ER numbers at 3×10⁹ nodes — the largest *end-to-end*
ER benchmark we could verify is **1.88M entities** (LargeEA, VLDB 2022), and it already shows accuracy
collapsing and a competitor needing >580 GB RAM just to get there. The dominant technique (MinHash/LSH) is
cheap per-item but its **signature storage is a hard memory wall long before 3×10⁹ nodes**, by direct
arithmetic on parameters a real production system actually shipped. And the deepest finding is theoretical,
not empirical: **transitive closure over noisy pairwise match decisions is only correct in the zero-error
limit** (Bansal, Blum & Chawla, *Correlation Clustering*, FOCS 2002 / *Machine Learning* 56(1–3):89–113,
2004) — every dedup pipeline that unions match decisions into connected components is one bad edge away
from a supernode, and the literature gives an exact reason why.

---

## 1. What "1.78× duplicate edge rows" and "24% duplicate vectors" mean against the field

No published corpus reports an *edge*-level duplication rate for a knowledge graph — that number doesn't
exist in the literature to compare against, and we should say so rather than pretend otherwise. What does
exist is duplication measured at two other levels, on real corpora, at real scale:

| source | corpus | duplication found | how measured |
|---|---|---|---|
| Lee et al., *Deduplicating Training Data Makes Language Models Better* (ACL 2022, arXiv:2107.06499) | C4 | **3.04% of examples / 7.18% of tokens** near-duplicate | MinHash/LSH, edit-similarity ≥ 0.8 (Tables 2–3) |
| same | RealNews | **13.63% examples / 19.4% tokens** | same |
| same | LM1B | 4.86% examples / 0.76% tokens | same |
| same | Wiki-40B | 0.39% examples / 2.76% tokens | same |
| Abbas, Tirumala, Simig, Ganguli & Morcos, *SemDeDup* (arXiv:2303.09540) | LAION-440M | **30%** of images flagged at ε=0.00095, **50%** at ε=0.03 | k-means over embeddings, cosine to centroid |

Two things jump out. First, **lexical near-dup rates (3–20%) are systematically lower than semantic/
embedding-cluster dup rates (30–50%)** on the same style of corpus — SemDeDup finds far more redundancy
because it clusters *meaning*, not *edit distance*. Second, the token-vs-example gap in Lee et al. (7.18%
vs 3.04% on C4, ~2.4×) shows duplicate documents are systematically *longer* than average — dup mass is
concentrated, not spread thin.

Our **24% duplicate vectors** sits inside SemDeDup's 30–50% semantic-duplicate band, not Lee et al.'s
3–20% lexical band — consistent with our dedup being embedding-driven (§1.4 cosine dedup), not
edit-distance-driven. A mild confirmation of order-of-magnitude, not evidence of a defect either way.

**[DERIVED]** The **1.78× duplicate edge rows** figure is different in kind — downstream of signal dedup,
not a measurement of it. If residual near-duplicate signals survive upstream dedup at rate *d*, every
genuine relation gets re-extracted roughly *(1+d)*× from its near-duplicate sources, compounding across
however many edges a signal contributes. A 1.78× surplus is consistent with *d* in the 30–50% range once a
single under-deduplicated document is allowed to contribute more than one edge — but that is our own
arithmetic connecting two measurements, not a literature-verified derivation. **No paper we found
benchmarks edge duplication directly; that absence is itself the finding — ours is a genuinely open
number.**

---

## 2. MinHash/LSH banding parameter selection

The theory is the classic Broder MinHash / Leskovec-Rajaraman-Ullman *s*-curve: split a signature of *k*
hash values into *b* bands of *r* rows each (*b·r = k*); two items become LSH candidates with probability
`Pr(candidate | Jaccard=s) = 1 − (1 − sʳ)ᵇ`. This is an S-curve whose 50%-crossover threshold is
`t = (1/b)^(1/r)` — the one knob that actually matters, because at fixed *k* you are only ever trading
*b* against *r*.

**[PUBLISHED, arXiv:2107.06499 §4.2 / App. A]** Lee et al.'s NEARDUP, run at real production scale on
C4/RealNews/LM1B/Wiki-40B, uses **5-gram shingles, a 9,000-value MinHash signature**, and an
edit-similarity acceptance threshold of **0.8**, with the stated formula `Pr = 1 − (1 − sᵇ)ʳ`.

**[DERIVED]** Their own formula, applied to their own total of 9,000 hashes, only lands the 50%-crossover
near 0.8 if the split is **450 bands × 20 rows**: `t = (1/450)^(1/20) ≈ e^(ln(1/450)/20) ≈ 0.737`. That
puts their 0.8 acceptance cutoff comfortably past the 50%-crossover (`Pr(0.8) ≈ 99.4%`) — LSH is doing
high-recall candidate generation, and the *exact* edit-similarity computation is a separate, more expensive
precision filter downstream. Every banding-parameter table should be read this way: the threshold is where
LSH starts *nominating*, not "the" duplicate cutoff.

**[DERIVED] The memory wall.** 9,000 hashes at 4 bytes each is 36,000 bytes/node. At 3×10⁹ nodes:

```
36,000 B × 3×10⁹ = 1.08×10¹⁴ B ≈ 108 TB of raw signatures alone
```

That is well past a commodity NVMe budget, let alone the 24–64 GB RAM envelope — Lee et al.'s exact
production configuration does not fit our target hardware, full stop. The fix is to spend the *k=b·r*
budget where it counts. At a fixed, NVMe-affordable budget of **128 total hashes** (512 B/node → **1.536
TB** at 3×10⁹ nodes — a number that *does* fit on NVMe), the banding split still controls where the
threshold sits:

| split (b × r = 128) | crossover *t* | regime |
|---|---:|---|
| 64 × 2 | 0.125 | useless — almost everything collides |
| 32 × 4 | 0.420 | very loose recall net |
| 16 × 8 | 0.707 | typical near-duplicate band |
| 8 × 16 | 0.878 | near-exact only |
| 4 × 32 | 0.958 | exact-duplicate only |

**[PROPOSED]** The right operating point is **16×8 or 8×16 at k≈128–256**, not Lee et al.'s k=9,000: a
cheaper signature accepting a looser LSH candidate pool, with precision recovered by a *second* check we
already have for free — the resident EmbeddingGemma cosine (L1 pyramid), playing the role their exact
edit-similarity plays, at a fraction of the cost because it's already resident RAM, not a second disk scan.
**[DERIVED]** There's a second, less obvious cost: the *bucket index*, not the signatures. With *b* bands
each producing one `(bucket_id, node_id)` posting per node, that index is `~b × n` references; at *b=16*,
*n=3×10⁹*, 8 B/ref, that's another **~384 GB** — the same "the offset array costs more than the payload"
shape the topology chapter found in CSR (44.6% of edge cost was the offset array). **LSH banding has the
identical failure mode: the index over the signatures, not the signatures, is where it blows the budget.**

**Measured throughput per core. [PUBLISHED, arXiv:2107.06499 App. B]** EXACTSUBSTR (suffix-array — a
heavier algorithm than MinHash) processed Wiki-40B, 333M examples / 4GB text, in **2.3 minutes on 96
cores**. **[DERIVED]** That's ≈2.41M examples/s aggregate, **≈25,100 examples/s/core**, ≈0.30 MB/s/core of
raw text. C4's suffix array build took <12h then <1h to deduplicate, no core count published; NEARDUP
(MinHash) itself is reported only as an energy figure — **41.5 kWh** for the whole C4 pass — with no
verifiable wall-clock or core count, a real gap in what's published. **[DERIVED, illustrative only]**
Against LargeEA's full neural alignment on DBP1M — 1,877,793 entities in 3.58h ≈ **146 entities/s**
end-to-end (embedding + training + inference) — that's a ~170× gap versus the suffix-array per-core rate,
hardware caveats aside (CPU-core vs GPU-second). **That gap is the whole argument for blocking-first design
at 3×10⁹ scale: cheap lexical/structural candidate generation runs two orders of magnitude faster than
full pairwise neural scoring, so "the LLM only on the hard ~5%" isn't a style choice — it's the only
throughput regime that reaches 3×10⁹ nodes in finite time.**

---

## 3. Blocking recall/precision tradeoffs

Text-corpus dedup and record-level ER share one candidate-generation problem under two names — MinHash
banding *is* blocking. The formal vocabulary comes from **Papadakis, Skoutas, Thanos & Palpanas, *A Survey
of Blocking and Filtering Techniques for Entity Resolution* (ACM Computing Surveys, 2020; arXiv:1905.06167)**:

- **Pair Completeness** `PC(B) = |D(B)| / |D(E)|` — recall over the true duplicate set (§2).
- **Pairs Quality** `PQ(B) = |D(B)| / ‖B‖` — precision over the comparisons a block scheme actually emits.
- **Reduction Ratio** `RR(B,E) = 1 − ‖B‖/‖E‖` — how far below the `O(n²)` baseline you got.

The survey's central, load-bearing empirical claim (§3.5, §4.3): **schema-agnostic blocking methods
consistently achieve much higher PC than schema-aware ones, but at "very low PQ and RR"** — cast a wide
net, catch almost everything, drown in false candidates — and **"Block Filtering and Block Purging boost
PQ and RR by orders of magnitude, at a minor cost in recall."** That two-stage shape (cheap high-recall
net, then a cheap filter restoring precision without giving back much recall) is the shape of our own
measured retrieval result: **weighted RRF fusion of dense+lexical+graph legs beat uniform fusion, nDCG@10
0.746 → 0.868**, and adding the graph leg at *equal* weight to the other two *hurt* — a one-hop edge is
real but weak evidence, exactly Papadakis's finding that an unfiltered candidate pool needs active
down-weighting, not blind union. **Meta-blocking** (§4) formalizes this as a weighted entity graph over
redundant blocks with four pruning schemes (WEP/CEP/WNP/CNP) — structurally the same operation as our RRF
weight sweep, applied to *candidate pairs* instead of *retrieved nodes*.

---

## 4. Incremental ER: the fixpoint problem

Two results anchor this, though we could only verify one at the numeric level:

- **Whang, Menestrina, Koutrika, Theobald & Garcia-Molina, *Entity Resolution with Iterative Blocking*
  (SIGMOD 2009, pp. 219–232)** established the canonical shape of the problem: merging two records inside
  one block can change what belongs in *other* blocks, so a correct ER pass has to **iterate to a
  fixpoint**, not run once. Title, venue, page range and authorship confirmed from three independent
  bibliographic sources; numeric results from the PDF were not extractable, so its contribution is cited at
  the conceptual level only.
- **Gruenheid, Dong & Srivastava, *Incremental Record Linkage* (PVLDB 7(9):697–708, 2014)** frame the
  practical fix: "an end-to-end framework that can incrementally and efficiently update linkage results
  when data updates arrive" rather than recomputing the fixpoint globally.

**[DERIVED]** At 3×10⁹ nodes a *global* fixpoint recomputation on every write is not on the table — one
full topology pass at our own measured 13.60 gap-bits/edge already costs real time, and a fixpoint
iteration is by construction an unbounded number of such passes. **[PROPOSED]** The design that survives is
*bounded* propagation: a merge triggers re-evaluation only inside its own local community (an L1 pyramid
leaf, or a fixed-radius ACL push from the merged node), never a graph-wide re-close, with a background
batch pass standing in for Whang et al.'s fixpoint — mirroring CARTOGRAPH's own "immutable base + ONE delta
level" (L4): merges live in the delta, and periodic compaction folds them into a recomputed base, the same
pattern that already reconciles the online topic-join path (§6, "online + periodic batch").

---

## 5. Transitive-closure blowup: why union-find on noisy edges is the wrong algorithm

This is the theoretical core of the chapter, and it comes from correlation clustering, not ER practice
directly. **Bansal, Blum & Chawla** pose exactly our problem: a graph of pairwise "same" (+) / "different"
(−) verdicts, cluster it to agree with the verdicts as much as possible. Their opening observation (p. 2)
is the whole story: *"if there exists a perfect clustering ... the optimal clustering is easy to find: just
delete all '−' edges and output the connected components of the graph remaining."* That **is** naive
transitive closure — union-find over accepted match edges — and it is only optimal **when the pairwise
matcher makes zero mistakes**. The moment it doesn't, correlation clustering is **NP-hard** (reduction from
X3C), and their own algorithm only guarantees a *constant-factor* approximation to optimum — a large
constant (their Theorem 9, worked through their stated δ=1/44, is `9·(44²+1) ≈ 17,433×` worst case) —
meaning **a matcher's false-positive rate does not degrade naive transitive closure gracefully; it can
blow it up by an unbounded multiple of the true error.**

Their random-noise model (§6) is the sharper, more practically relevant result. With one-sided noise rate
ν (a true match dropped, never fabricated), greedy clustering correctly recovers every OPT-cluster of size
ω(log n), total error only `Õ(n)`. But under **two-sided** noise (some "different" pairs mislabeled "same"
too — the realistic case for any learned matcher), correct recovery needs the *union* of the two clusters
being told apart to have size `ω(√(n log n))` — **noise tolerance shrinks as the clusters get bigger.**
That is precisely backwards from what a knowledge graph needs: entity nodes are **"the cross-integration
glue"** — by design the highest-degree, most cross-referenced nodes in the graph, exactly the large
clusters the noise bound is weakest on. **A false-positive merge is cheapest to survive on a low-degree,
rarely-touched node and most expensive on the nodes ER exists to resolve correctly.**

Two pieces of external evidence make this concrete rather than abstract:

- **Halpin & Hayes, *When owl:sameAs isn't the Same* (LDOW 2010)** document the real-world version of this
  failure in Linked Data: `owl:sameAs` is symmetric *and* transitive, so two datasets can be silently
  merged by one incorrect link — their own words, **"such transitive closures can immediately get very
  large."** Their DBpedia/OpenCyc example (sodium-the-element vs. sodium-the-pure-substance) is a textbook
  referentially-opaque merge, where two things "close enough" get treated as Leibniz-identical and every
  property of one leaks onto the other through the closure. A follow-on quantitative study of resulting
  cluster sizes was located but not text-extractable, so we report the mechanism, which is well documented,
  and flag specific counts as **UNVERIFIED**.
- **Cao et al., *LargeEA: Aligning Entities for Large-scale Knowledge Graphs* (VLDB 2022; arXiv:2108.05211)**
  is the largest *verified* end-to-end KG entity-alignment benchmark we could confirm: **DBP1M**, EN↔FR at
  **1,877,793 ↔ 1,365,118 entities / 7,031,172 ↔ 2,997,457 triples** (Table 1), against prior benchmarks
  whose largest KG held only 100,000 entities. Two numbers (Tables 2–3) price "bad ER at scale": (1)
  accuracy — **Hits@1 falls from 83.9–85.8 at 100K entities to 51.5–52.8 at 1M+**, a ~32-point absolute
  drop, same method family; (2) infeasibility without blocking — prior matcher **BERT-INT needs ≥580 GB
  RAM at DBP1M scale and fails even at 128 GB.** LargeEA's fix is graph-partition-first (METIS
  "Collaborative Partition Strategy," K=5/10/20 by scale) — blocking by structure before any pairwise
  scoring — bringing DBP1M to 3.36–3.58 h / 6.61–21.15 GB. **Together they say what correlation clustering
  says theoretically: unblocked, un-approximated ER degrades faster than linearly as the candidate
  population grows, and the only lever that has ever worked is cutting the population before scoring it.**

---

## 6. What bad ER costs downstream: pricing the supernode

**[DERIVED, extending the already-established architecture facts.]** A false merge doesn't add one edge —
it **unions** the full adjacency of both nodes onto a single id: if A and B are erroneously resolved, the
merged node's degree becomes `deg(A) + deg(B)`, and every 1-hop neighbour of A becomes a 2-hop neighbour of
every 1-hop neighbour of B, for free, in one union-find step. For a hub entity — the "cross-integration
glue" nodes the spec explicitly builds ER to create — this is not a tail-risk edge case; it's the *design
target* getting hit by the failure mode. This is exactly why the L2 traversal layer already carries **hub
caps on both sides** and **fan-discounted edge weights** in the ACL local push: those defenses exist
*because* a degree-inflated node otherwise absorbs a disproportionate share of push mass, degrading the
flat **29,411-push / 4.4%-of-bound** result the read path relies on. A supernode from bad ER directly
attacks the one complexity guarantee that makes billion-scale traversal tractable — hub-capping is a
*symptom-level* mitigation for a *root-cause* problem only ER correctness actually fixes.

---

## 7. Open problems (candidate contributions)

1. **No published edge-duplication ceiling for knowledge graphs exists.** Every dedup benchmark found
   measures documents (Lee et al.), embedding vectors (SemDeDup), or aligned entity pairs (LargeEA) — none
   measures redundancy of *extracted relations* downstream of imperfect record dedup. Our 1.78×
   surplus-edge-row figure has no literature analogue; establishing one, even longitudinally on our own
   corpus as dedup improves, would be a genuine first measurement.
2. **A billion-node, verified, wall-clock ER benchmark does not exist.** LargeEA at 1.88M entities is the
   frontier we could confirm; extrapolating its accuracy curve (83.9→52.8 over one order of magnitude in
   entity count) to 3×10⁹ nodes is not licensed by the published curve — whether accuracy keeps falling,
   plateaus, or needs an entirely different blocking regime past ~10⁷ is open.
3. **A bound relating false-merge rate to expected supernode degree, for our specific graph structure**
   (heavy-tailed, explicit hub-entity design) does not exist in the correlation-clustering literature,
   which analyzes worst-case and i.i.d.-noise regimes over unstructured graphs. Since our own topology work
   already characterizes the degree distribution and edge-type mix precisely, a graph-structure-aware bound
   — rather than the generic `ω(√(n log n))` two-sided-noise result — is a tractable, novel contribution at
   the intersection of two things we've already measured.
