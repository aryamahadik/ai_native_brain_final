# Vector Quantization Frontier and the Rerank Budget

## 1. Why this is a separate lever from topology

The previous chapter got the edge list to 13.60 gap-bits/edge and found 44.6%
of that cost was the offset array, not the neighbor ids. Vectors are the other
half of the RAM ledger, and 2024-2026 produced several genuinely different
quantizer families, each with published ablations against the others rather
than a pile of vendor claims. This chapter builds a bytes/vector vs.
recall-retention table from those papers, then asks the two questions
CARTOGRAPH needs answered: how much I/O does a rerank cost at 3e9 nodes, and
does the coarse routing tier (centroids) want the same quantizer as the leaf
tier (postings)?

## 2. The RaBitQ line: from a fixed 1-bit code to a tunable, DP-optimized one

**RaBitQ** (Gao & Long, SIGMOD 2024, arXiv:2405.12497) gave PQ a theoretical
floor to fall through: PQ has no error bound and is "observed to fail
disastrously on some real-world datasets," while RaBitQ randomly rotates a
vector's *residual from a reference centroid* **c** and quantizes each of the
D rotated coordinates to a single bit, with a provably sharp error bound. That
"residual from a reference centroid" detail matters later — RaBitQ is, by
construction, a two-tier scheme that assumes a coarse centroid already exists.

**Extended RaBitQ** (Gao, Gou, Xu, Yang, Long, Wong; SIGMOD 2025,
arXiv:2409.09913) removes the fixed-1-bit ceiling, quantizing onto a B-bit
grid per dimension (B ∈ {3,4,5,7,8,9} in the reference implementation), proven
*asymptotically optimal* in the space/error trade-off, with an empirical bound:

> ε < 2^(-B) · c_ε / √D,  c_ε ≈ 5.75

Error decays exponentially in bits, only as 1/√D in dimension — standard
concentration-of-measure. Measured: **B=5** (6.4× vs. float32) clears **>95%
recall**; **B=7** (4.5×) clears **>99%**. B=4 gives 8× but "struggles to reach
similar recall levels at this compression rate" — the gap the next paper
targets.

**SAQ** (Li, Deng, Yan, Zhi, Cheng; SIGMOD 2026, arXiv:2509.12086, revised
2026-01-21) attacks B≈4 with (1) PCA projection + **dimension segmentation** —
a dynamic-programming allocator giving more bits to leading (high-magnitude)
PCA segments, so its reported "B" is an *average*, not uniform — comparing
SAQ's B to Extended RaBitQ's flat B is comparing an average allocation to a
fixed one; and (2) **code adjustment** — quantize each dimension
independently, then coordinate-descent-refine instead of enumerating the full
code space. Measured (DEEP-1M/256d, GIST-1M/960d, MSMARCO-10M/1024d,
OpenAI-1536/999K/1536d, recall@100, nprobe=200): at **B≈4** SAQ clears **95%+
recall** where RaBitQ at the same nominal budget does not; at **B≈2** it holds
**94-95%** on the high-dimensional sets. QPS-at-95%-recall: GIST B=2 → **4,683
QPS** (RaBitQ can't reach 95% at all at that budget); MSMARCO B=3 → SAQ
**3,427 QPS** vs. RaBitQ **235 QPS** (**14.6×**). Encoding 1M vectors: RaBitQ
B=9 takes **41.7-1,773.6s**; SAQ takes **0.7-26.1s** — **59-84× faster**,
matching the abstract's "80×"/"80% error reduction" headline. **Caveat:** the
paper does not distinguish centroid/routing vectors from leaf/residual
vectors — quantization is uniform across the corpus — and the PCA fit is a
**batch operation over the whole corpus** (§9).

## 3. The LVQ line: cheap per-vector scale, a residual you get almost for free

**LVQ** (Aguerrebere, Bhati, Hildebrand, Tepper, Willke; VLDB 2023,
arXiv:2304.04759) takes the opposite bet from RaBitQ's global random rotation:
a **per-vector** min/max (u = max(x_j−μ_j), ℓ = min(x_j−μ_j) after
mean-centering) stretches the B-bit grid to that one vector's own range —
"fully utilizes the available range" instead of a global bound most vectors
never approach. **LVQ-B** is single-level; **LVQ-B1×B2** is two-level — B1
bits coarse, B2 bits for the *residual* r = x−μ−Q(x), quantized within
**[−Δ/2, Δ/2)** where Δ is inherited from the level-1 step, so the residual
level needs **no new scale/bias constants**. Memory: for deep-96-1B, LVQ-8
(d=96) is ~38 bytes/vector, **3.84-3.98×** compression vs. float32. Speedups
vs. the next-best competitor at matched settings: **20.7× throughput at 3×
memory reduction** (low-memory regime), **5.8× at 1.4× less memory**
(high-throughput regime). A follow-up, **streaming LVQ**
(arXiv:2402.02044, 2024), adds Turbo LVQ (**+28%**) and multi-means LVQ
(**+27%**), and reports **9.4×**/**8.8×** over the closest competitor on
stable vs. distribution-shifted streaming data — directly relevant to an
insert-mostly base+delta design.

## 4. Task-aware and online quantizers

**ScaNN / anisotropic quantization** (Guo, Sun, Lindgren, Geng, Simcha, Chern,
Kumar; ICML 2020, arXiv:1908.10396) argues that minimizing *reconstruction*
error is the wrong objective for MIPS: only the residual's *parallel*
component (along the query direction) moves the ranking, so their anisotropic
loss penalizes it more than the orthogonal component. Google's own account
reports **~2× the QPS at matched accuracy** of the next-fastest of eleven
tuned libraries on glove-100-angular (ann-benchmarks.com) — the one method
here about *where the query lands relative to the code*, composing with
rather than competing against the bit-budget question.

**TurboQuant** (Zandieh, Daliri, Hadian, Mirrokni; arXiv:2504.19874, ICLR
2026) is the "no batch pass" answer: random-rotate each vector (inducing a
concentrated Beta distribution per coordinate) and apply an optimal scalar
quantizer per coordinate with **no dependence on seeing the corpus first** —
data-oblivious, online, proven within **~2.7×** of the information-theoretic
distortion-rate lower bound at every bit-width. Because MSE-optimal scalar
quantizers bias inner-product estimation, it appends a 1-bit Quantized-JL
transform on the residual to de-bias. Measured on KV-cache: **3.5 bits/channel
quality-neutral**, **2.5 bits/channel marginal degradation**; on ANN it
outperforms PQ in recall "while reducing indexing time to virtually zero" —
exactly the property a continuously-ingesting delta level needs and a
batch-fit codec cannot offer without a re-fit.

**LeanVec** (Tepper, Bhati, Aguerrebere, Hildebrand, Willke; ICLR 2025/TMLR,
arXiv:2312.16335) combines *linear dimensionality reduction* with
quantization, with distinct in-distribution and out-of-distribution (OOD)
variants — OOD matters when query and database embeddings aren't produced by
the same encoder call. Reported: **up to 3.7× search throughput**, **up to
4.9× faster index build**. This is a *learned* projection (fit once, like
SAQ's PCA) versus MRL's *trained-in* nested structure (§8) — LeanVec needs an
extra matrix multiply at query time; MRL does not.

## 5. Bytes/vector vs. recall retention

Figures below are **as reported by the cited source, on its own dataset** —
nothing renormalized to a common corpus; the SAQ row's "B" is an average
allocation, the RaBitQ-line rows are uniform per dimension (§2).

| method | bits/dim (nominal) | bytes @ D=768 | compression vs f32 | reported recall | source, corpus |
|---|---|---|---|---|---|
| float32 baseline | 32 | 3,072 | 1× | — | — |
| int8 scalar quant | 8 | 768 | 4× | ~97% (no rescore) / ~99.3% (rescore, 4-5×) | HF blog, sentence-transformers eval |
| PQ (DiskANN default) | ~2-2.5 (D=100-128) | 32 (at D=100-128) | ~12.5-16× at that D | plateaus ~50% 1-recall@1 at billion scale (competing IVF systems) | Subramanya et al., NeurIPS 2019 |
| LVQ-8 | 8 | ~768 (+const) | 3.84-3.98× | "barely impacting accuracy" (qualitative) | Aguerrebere et al., VLDB 2023 |
| binary / RaBitQ B=1 | 1 | 96 | 32× | ~92.5% (no rescore) / ~96% (rescore) | HF blog (mxbai-embed-large-v1) |
| Extended RaBitQ B=5 | 5 | 480 | 6.4× | >95% | Gao et al., SIGMOD 2025 |
| Extended RaBitQ B=7 | 7 | 672 | 4.5× | >99% | Gao et al., SIGMOD 2025 |
| SAQ B≈4 (avg) | ~4 | ~384 | ~8× | 95%+ | Li et al., SIGMOD 2026 |
| SAQ B≈2 (avg) | ~2 | ~192-384* | ~8-16×* | 94-95% (high-d sets) | Li et al., SIGMOD 2026 |
| Qdrant binary + oversample=3, rescore | 1 (+ f32 rescore reads) | 96 + rescore I/O | "up to 40×" (vendor) | 0.9847 recall @ 3× oversample | Qdrant blog, OpenAI text-embedding-3-small, DBpedia-100K |

\* the SAQ row straddles the flat-B expectation because its allocation is
non-uniform — treat the exact multiplier as approximate.

Two rows worth re-reading: **int8+rescore (99.3%) beats binary+rescore
(96%)** on the HF benchmark — rescoring narrows but does not erase the
1-bit/8-bit gap, so binary quantization plus rescore is a real accuracy trade,
not a free lunch. And **SAQ at B≈4 matches or beats Extended RaBitQ at B≈5**
— a full bit/dimension the DP allocator buys back, which at 3e9 × 768-d is
3e9 × 768 × 1 bit = **288 GB** of leaf-tier *disk* difference (not RAM, §7).

## 6. What quantization does to a centroid vs. a leaf vector

The papers above mostly don't ask this directly, but their mechanisms answer
it. A **centroid** is the mean of many members, so per-coordinate variance is
suppressed relative to any individual member (averaging N roughly-independent
draws divides variance by ~N) — its coordinates occupy a narrower dynamic
range than a leaf's. A quantizer grid calibrated on raw leaf statistics
under-uses its bit budget on a centroid unless the scale is fit
**per-centroid** — exactly what LVQ's per-vector u/ℓ already does, and the
mechanism to reuse for centroids specifically rather than a global grid.

A centroid's job is also **ordinal, not cardinal**: routing asks which child
is nearest, never what the exact score is, so a systematic per-cluster bias
is tolerable as long as it doesn't flip the ranking at the beam width in use.
That is precisely why the multi-level routing result already measured this
session — **~8 recall points lost per pyramid level at beam width M=1,
recovered to flat-level parity at M≥3 with boundary replication** — is a
cheap fix: widening a beam is O(M) extra RAM-resident comparisons, no disk
touched. A **leaf**-level error corrupts the final ranked evidence a human or
LLM will actually read, and the only published fix (§7) is an exact-distance
rerank against a co-located full-precision vector — a page read, not a wider
loop. **Errors are cheap to absorb at the routing tier and expensive at the
leaf tier, so the bit budget should run the other way**: coarser codes where
beam width papers over the loss, finer codes (or a full-precision fallback)
where nothing but an extra byte can.

The two tiers are not independent, though. Extended RaBitQ's own formulation
quantizes the *residual from a reference centroid* **c** (Eq. 2) — the scheme
assumes a coarse anchor already exists and is reasonably accurate. LVQ's
two-level residual makes this explicit: the second level's range
**[−Δ/2, Δ/2)** is inherited from the first level's step at no extra storage
cost. A noisier centroid widens the true residual distribution the leaf
quantizer has to cover, eating into the same B-bit budget — so centroid
precision is a hidden multiplier on leaf quantizer performance, even though
centroids themselves tolerate coarse codes. **This is a PROPOSED reading of
their stated mechanisms** — no cited paper measures the cross-tier coupling
directly.

## 7. The rerank I/O budget at 3e9 — a round-trip budget, not a bytes budget

**DERIVED arithmetic:** at 3e9 nodes, even aggressive leaf-tier quantization
does not fit a 24-64 GB box — RaBitQ B=1 (96 B/vec, D=768) is 3e9 × 96 B =
**288 GB**, already 4.5× over a 64 GB ceiling with nothing else resident;
Extended RaBitQ/SAQ B≈4 (~384 B) is **1.15 TB**; B=5 (480 B) is **1.44 TB**.
**No amount of leaf-tier quantizer cleverness makes the leaf tier
RAM-resident at 3e9** — it lives on NVMe regardless of bit-width, so the
question worth optimizing is not bytes/vector but random reads/query and
their cost.

DiskANN's own framing targets this directly: reduce random SSD accesses "to a
few dozen," round trips "to under ten" (a retail SSD serves ~300K random
reads/s at a few-hundred-μs latency; BeamSearch batches W=4-8 fetches per
round trip to avoid paying that latency per single read). Its mechanism for
avoiding a *separate* rerank phase is co-location: **"for each point i, we
store its full precision vector x_i followed by the identities of its ≤R
neighbors"** on disk — one 4KB-class sector holds both, so exact-distance
computation happens progressively during traversal, not as a second pass.
D=768 float32 (3,072 B) plus R=64 neighbor ids at 4-8 B (256-512 B) is
3,328-3,584 B — still under a 4KB page, so co-location holds even at full
precision and a fatter neighbor list than DiskANN's own 100-128-d SIFT1B
setting. **SymphonyQG** (Gou, Gao, Xu, Long; SIGMOD 2025, arXiv:2411.12229)
removes the rerank *concept* entirely: it replicates each vertex's
*neighbors'* quantization codes contiguously so a FastScan SIMD pass
estimates several neighbor distances per cache line in one batch — its
abstract states NGT-QG "entails a re-ranking step to compute exact distances
at the end, which introduces extra random memory accesses," a cost
SymphonyQG's co-design avoids by construction.

Given this session's own io_uring measurement (**1.7M IOPS** vs. 608K for
libaio; QD128 sustaining **1.5M IOPS**), Little's Law puts average per-op
latency at saturation around 128/1.5e6 ≈ **85 μs**. A single query's rerank
batch of, say, 200 co-located sector reads issued as one io_uring submission
occupies ~200/1.5e6 ≈ **133 μs of device-busy time** best-case, and DiskANN's
own "few dozen reads, under ten round trips" implies an even smaller batch
usually suffices once traversal has narrowed the candidate set — call it
low-single-digit milliseconds even under contention, against a 100 ms budget.
**This is derived from stated IOPS figures, not a live benchmark at 3e9
nodes**, and should be re-measured on the target box — but it means rerank
*I/O* is unlikely to dominate at 3e9. One caution worth carrying forward: on
a shared, non-dedicated machine elsewhere in this project, a single
EmbeddingGemma query-encode forward pass measured a **97 ms median** (78 ms
min, 1,082 ms max) — a different context, not this system's target hardware,
but a reminder that **query encoding, not rerank I/O, is the more plausible
place for a sub-100ms budget to blow up**, and deserves its own measurement
before the I/O math above is trusted as "the" bottleneck.

## 8. MRL truncation interacts with quantization theory backwards from intuition

Extended RaBitQ's bound, restated: ε < 2^(-B)·c_ε/√D. Error shrinks
exponentially with bits but only as 1/√D with dimension — **fewer dimensions
need *more* bits per surviving dimension to hit the same error target**, not
fewer. **DERIVED** (my arithmetic on their formula, not a number either paper
states): at D=768, B=1, ε < 0.5×5.75/√768 ≈ **0.104** (10.4%, base-RaBitQ). At
MRL-64, same B=1: ε < 0.5×5.75/√64 ≈ **0.359** — over 3× looser. Matching the
original 10.4% at D=64 requires solving 2^(-B)×5.75/8=0.104, giving **B≈2.8**,
roughly 3 bits/dimension at D=64 to do what 1 bit did at D=768. Even so, total
footprint still wins: 768×1 bit = 96 bytes vs. 64×3 bits = 24 bytes — a
further **4×** on top of whatever truncation already bought, but only if bit
width is *raised* to compensate, not held fixed. **Held-fixed bit width on a
truncated vector is the trap**: it looks like "the same quantizer, less
data," but the concentration-of-measure argument the bound depends on gets
weaker, not proportionally scaled, as D shrinks.

This is a different phenomenon from the "curse is in intrinsic dimension"
finding already measured this session — a metric/triangle-inequality bound
over embedding clusters stuck at 73-75% of the corpus scanned regardless of
whether the embedding was stored at 768, 256, 128, or 64 ambient dimensions.
That result is intrinsic dimensionality defeating a *pruning* bound; this
section's result is concentration-of-measure over *ambient* coordinates
defeating a *quantization error* bound. MRL truncation attacks the second
problem (fewer ambient dimensions, compensated by more bits each) but does
nothing for the first — a carefully-requantized MRL vector can still sit in a
cluster a triangle-inequality bound cannot usefully prune. Our own MRL-64
int8-centroid setup (8 bits/dim, not 1) already sits on the "compensate with
more bits" side of this tension, consistent with — though not derived from —
the arithmetic above.

## 9. What this means for the base/delta split (L4)

SAQ's PCA fit and dimension-segmentation allocator are batch operations over
the whole corpus — the profile of an immutable, periodically-rebuilt base
level. TurboQuant's random-rotation scalar quantizer and LVQ's per-vector
mean/scale are both data-oblivious at the single-vector level — no
corpus-wide fit required, the profile a continuously-appended delta level
needs, since refitting a PCA basis on every insert is either a latency tax or
a staleness risk. The pairing — SAQ or Extended RaBitQ for the base,
TurboQuant or per-vector LVQ for the delta, re-encoded into the base's better
codec only at merge time when the cost amortizes over the whole batch — is
not proposed by any single cited paper; it falls out of reading which fitting
procedures are batch vs. online, and is offered here as **PROPOSED**, not
published, guidance.
