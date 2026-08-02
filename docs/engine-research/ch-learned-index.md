# Learned indexes, and whether they apply to graph adjacency

## 1. The question splits in two

The learned-index literature answers: *given a value, find its rank in a sorted array
faster or in less space than a B-Tree.* RMI, PGM-index, RadixSpline, ALEX all fit a
model to the array's empirical CDF and use the prediction as a starting point for a
bounded local search — value → position.

Our CSR offset array `O[0..N]` solves the opposite problem: position → value, and the
position is already known (it's the node id). `O[i]` is one array load; there is no
search to accelerate. So most of this literature answers a question we don't have. The
relevant part is a different use of the same piecewise-linear machinery —
**compressing** a monotone sequence by storing a model plus bounded residuals instead
of raw values (FITing-Tree, LeCo) — which is directly comparable to Elias-Fano. §5
does that arithmetic. §7 says where the search-index form still earns a place.

## 2. RMI and learned Bloom filters

**Kraska, Beutel, Chi, Dean, Polyzotis**, *"The Case for Learned Index Structures"*,
SIGMOD 2018 (arXiv:1712.01208). RMI is a two-stage hierarchical model: a top model
routes a key to one of `M₁` bottom models (10k–200k in their experiments), each fit to
a local CDF slice; since the array is still stored, a prediction only needs to be
approximately right — "any error is easily corrected by a local search around the
prediction." On four 200M-record integer datasets (weblogs, maps, lognormal), a 2-stage
RMI (100k second-stage models) is **1.5–3× faster** than a cache-optimized B-Tree
(30–40ns vs. ~300ns) and **~100× smaller** than a *fully-dense* in-memory B-Tree
baseline — a comparison worth flagging, since the gap shrinks once the baseline is a
sparse, page-level B-Tree (§4's numbers use that fairer baseline). On a 10M string-key
set the win nearly vanishes (658ns vs. 1100ns) — model-evaluation cost stops being
negligible, the paper's own caveat that strings are the weak case here.

The same paper's **learned Bloom filter**: a 16-dim GRU over character embeddings
(~26KB) pre-filters queries, and an overflow Bloom filter catches its false negatives,
preserving the zero-false-negative guarantee exactly. On 1.7M phishing URLs: **36%**
memory reduction at 1% target FPR (1.31MB vs. 2.04MB standard) and **15%** at 0.1% FPR
(2.59MB vs. 3.06MB). **Mitzenmacher**, *"A Model for Learned Bloom Filters, and
Optimizing by Sandwiching"*, NeurIPS 2018 (arXiv:1901.00902), formalizes why and adds a
**sandwich** layout (small pre-filter → classifier → overflow filter) that is provably
never worse and strictly better when the classifier has any skill, since cheap
rejections never reach the model. Both papers flag the same risk: the FPR guarantee
depends on future queries matching the training distribution — **covariate shift
breaks it silently**, unlike a classic Bloom filter's distribution-free math.

## 3. PGM-index: the first learned structure with provable bounds

**Ferragina & Vinciguerra**, *"The PGM-index: a fully-dynamic compressed learned index
with provable worst-case bounds"*, PVLDB 13(8), 2020 (related preprint:
arXiv:1903.00507). Each segment is fit as an **ε-approximate piecewise-linear model**
of the CDF (a shrinking-cone construction admits points while a single line stays
within ±ε of all of them). **Theorem 1**: the index occupies **Θ(m) space**, `m` = the
number of ε-segments, and answers rank/predecessor queries in **O(log m + log ε)**
time — not O(log(n/ε)); recursively indexing the segments' start keys (repeat until one
segment remains) is what collapses `log n` to `log m`, and their recurrence
`Σ_{ℓ} m/(2ε)^ℓ = Θ(m)` shows the whole recursive tower stays proportional to `m`.
**Lemma 2** gives the only distribution-free bound: `m_opt ≤ n/(2ε)` — used directly
in §5.

Empirically `m` is "at least two orders of magnitude smaller" than `n` on three real
datasets (web logs, ~715M timestamps; OSM longitudes, ~166M; IoT events, ~26M), and
Section 7.5 fits segment count vs. ε to a power law `m(ε) ≈ a·ε^{-1.16}` on web logs —
real smooth data compresses faster than the trivial `1/ε` bound. Headline space
number: an 874MiB B⁺-tree is matched by an **87KiB** PGM-index (four orders of
magnitude smaller) on OSM longitudes, at equal-or-better latency; against RMI, **15×
faster construction** and a tighter, more predictable error (MAE 226±139 vs. 892±3729).
Unlike RMI's original presentation, PGM-index **is fully dynamic** — inserts buffer
into a small PGM and merge LSM-style — the property our streaming write path (§0aj)
would actually need if this family were used anywhere in our stack.

## 4. RadixSpline and ALEX: build-time and update axes

**Kipf, Marcus, van Renen, Stoian, Kemper, Kraska, Neumann**, *"RadixSpline: A
Single-Pass Learned Index"*, aiDM@SIGMOD 2020 (arXiv:2004.14541). A radix table
(key-prefix → first spline point) plus error-bounded spline knots chosen greedily in
one linear pass — no training. Builds **200M 64-bit keys in ~2s**, "significantly
faster than RMI," at ~6.6% of raw key size, lookup ~200–400ns vs. ~600ns (B-Tree) /
~850ns (binary search). Authors' own failure mode: a radix table is "largely
ineffective" under heavy skew; no multi-threaded build.

**Ding et al.**, *"ALEX: An Updatable Adaptive Learned Index"*, SIGMOD 2020
(arXiv:1905.08898) answers the write side. A **Gapped Array** leaves slack so a
predicted insert position usually lands in a real gap; a cost model then picks
re-fit-in-place vs. split-sideways vs. split-downward (on longitudes, in-place re-fit
fired **26,157** times vs. only **219** splits). Index size **800×–2000×** smaller than
a B⁺-Tree (structure size, not leaf-payload size — keys still live somewhere);
throughput up to **4.1×** (read-heavy) / **4.0×** (50/50) over B⁺-Tree at 1B keys
(i9-9900K, 64GB). Honest failure modes: on the highly non-uniform **longlat** dataset
ALEX loses its edge even with an adaptive RMI fit; range scans past **1000 keys** favor
a re-tuned B⁺-Tree, since Gapped-Array slack becomes pure overhead on long sequential
reads; and bulk load costs **50% more time** than a B⁺-Tree's.

Combined reference — **Marcus, Kipf, van Renen, Stoian, Misra, Kemper, Neumann,
Kraska**, *"Benchmarking Learned Indexes"* (the SOSD suite), PVLDB 14, 2021
(arXiv:1911.13014, SOSD itself). On `amzn`: RMI ≈181ns/48MB, PGM ≈327ns/14MB,
RadixSpline ≈267ns/4MB — a Pareto frontier, no single winner: "RMIs provided the
strongest performance/size but the longest build times, whereas both RS and PGM could
be constructed faster but had slightly slower lookup times."

## 5. The arithmetic: does any of this beat Elias-Fano on our offsets?

This has to be answered as **compression** — model + bounded residual replacing the
array — since §1 rules out the search-accelerator framing for CSR access. The relevant
technique is **FITing-Tree**-style residual encoding, concretized in **Zeng, Liu, et
al.**, *"LeCo: Lightweight Compression via Learning Serial Correlations"*, SIGMOD 2024
(arXiv:2306.15374): fit `v̂(i) = θ₀ + θ₁·i` per segment, store `δᵢ = vᵢ − v̂(i)` in
`⌈log₂(2ε+1)⌉` bits. LeCo's own honest finding matters here: its gain over
Frame-of-Reference averages **40.9%** on "locally-easy" data (smooth timestamps,
linear synthetics) but only **9.3%** on "locally-hard" data (irregular real columns) —
and LeCo never claims to beat Elias-Fano; its abstract's Pareto claim is only over FOR,
Delta, RLE. Our degree sequence sits squarely in "locally-hard": a power-law
distribution has no natural local trend the way a timestamp or GPS trace does.

**DERIVED.** At `N ≈ 3×10⁹` nodes, `d̄ = 2.76`, `m ≈ 8.28×10⁹` edges: Elias-Fano's cost
is `log₂(u/n) + 2 ≈ log₂(2.76) + 2 = 3.465` bits/offset (`u/n = m/N ≈ d̄` — the average
gap), i.e. **≈1.26 bits/edge**. EF's space depends only on `n` and range `u`, never on
gap regularity or order — it never gets smaller when gaps are locally regular, but it
never gets worse either, staying within a small constant of the entropy of a
*worst-case* monotone sequence with those endpoints. This lines up with what was
measured this session: EF removed 10.3 bits/edge from the offset component, more than
any reordering (4.4 bits/edge) — consistent with a naive baseline near 11–12 bits/edge.

Now the PGM/LeCo model. Per-element cost is `(128 bits)/L̄ + ⌈log₂(2ε+1)⌉`
(128 bits ≈ one `double` slope + one `int64` intercept), where PGM's **Lemma 2** gives
the only distribution-free floor on segment length: `L̄ ≥ 2ε`. Substituting the
worst-case equality `L̄ = 2ε` — the best guarantee available with no assumption about
our degree distribution:

```
f(ε) = 128/(2ε) + log₂(2ε+1)  ≈  64/ε + 1 + log₂(ε)
```

`d/dε[64/ε + log₂ε] = 0 → ε = 64·ln2 ≈ 44.4`, giving
`f(44.4) ≈ 1.44 + 1 + 5.47 ≈ 7.9 bits/element` — **more than 2× worse than EF's 3.465
bits**, at PGM's own best point on its own worst-case curve. This can't be fixed by
shrinking ε: beating EF needs the residual term alone under 3.465 bits —
`⌈log₂(2ε+1)⌉ < 3.465 → ε ≤ 5` — and at ε=5 the segment-overhead term only vanishes if
`L̄` is pushed far past the worst-case floor of 10: hundreds of consecutive nodes whose
degree stays within ±5 of one line. That's exactly what "locally-hard" rules out.

A second, CARTOGRAPH-specific obstacle: the ordering measured this session to help the
adjacency list (recursive bisection, hubs-first + community order, 13.60 bits/edge)
puts same-community endpoints near each other to shrink neighbor-id gaps — it says
nothing about grouping same-*degree* nodes, which is what a PGM/LeCo offset compressor
needs. Community membership and degree correlate only weakly (every community has hub
and leaf nodes), so the ordering already committed to for adjacency locality is not
expected to hand the offset array long constant-slope runs for free — and a
degree-stratified order that would help the offsets would plausibly cost the 4.4
bits/edge the bisection order earns on the neighbor list. No published work studies
this trade-off jointly (§8).

**Conclusion (DERIVED, no direct precedent in the literature): keep Elias-Fano for the
offset array.** A learned/PGM model is provably worse by >2× at its own best
worst-case operating point, and the gap widens on power-law degree data because the
residual floor `log₂(2ε)` dominates once ε is small enough to matter — and shrinking
it needs local linearity our degree distribution and our locality-oriented order don't
supply. This explains, after the fact, why EF was the single biggest lever measured
this session: there wasn't much local structure left for a distribution-aware method
to exploit.

## 6. Learned cardinality estimation

**Kipf, Kipf, Radke, Leis, Boncz, Kemper**, *"Learned Cardinalities"* (MSCN), CIDR 2019
(arXiv:1809.00677), and **Yang et al.**, *"Deep Unsupervised Cardinality Estimation"*
(Naru), PVLDB 13(3), 2020 (arXiv:1905.04278). Naru fits a deep autoregressive model
(masked autoencoder) to a table's joint distribution, no independence assumption. On
DMV (11M rows, 11 cols): max error improves **114×** over a commercial optimizer's
histogram, **691×** over MHIST, **33–115×** over supervised MSCN; on Conviva-A (4.1M
rows, 15 cols, joint domain ~10²³) it still holds single-digit worst-case error where
every baseline degrades. Model size is small relative to the table — 12.7MB for DMV
(1.3%), 2.5MB for Conviva-A (0.7%) — answering in **5–10ms on a V100 GPU**. Neither
paper touches graphs or join-crossing estimation over edge-typed structures.

**PROPOSED, no precedent found:** the same shape — "how many results before I run this
expansion" — exists for L2's ACL push wave-batch sizing and L3's saturation detector. A
small learned fanout estimator (edge-type pair → expected out-degree, conditioned on
source type) is a plausible analog of Naru's per-column conditional, but is genuinely
unbuilt here and of uncertain value: our measured ACL push is already
`O(1/(αε))`, independent of `n` (29,411 pushes at 4.4% of the theoretical bound;
projected ~81k nodes touched at 3×10⁹, 0.0027% of the corpus) — a learned estimator
would only shave a constant that's already small.

## 7. Learned page/prefetch prediction

**Hashemi, Swersky, Smith, Ayers, Litz, Chang, Kozyrakis, Ranganathan**, *"Learning
Memory Access Patterns"*, ICML 2018 (arXiv:1803.02329) — the founding result: an LSTM
over address deltas, framed as an n-gram model over memory accesses, beating classic
hardware prefetchers on precision/recall in simulation, but explicitly too large and
slow for a real memory controller. **Shi, Jain, Kim, Swersky, Panda, Manoharan, Lin**,
*"A Hierarchical Neural Model of Data Prefetching"* (Voyager), ASPLOS 2021: two LSTMs
(cluster addresses, then refine within a cluster) in the **gem5** simulator on SPEC
CPU2006/2017, giving **~5–10% IPC** over strong non-learned baselines (Bingo, IP-stride)
at **40–50% coverage / 70–80% precision**, ~100–200K parameters (~1–2MB). Even Voyager's
authors frame this as simulation-only; neither paper discusses storage-page or
graph-traversal prefetching, only CPU cache-line prediction.

The closer analog for our io_uring page pipeline: **Yang et al.**, *"Leaper: A Learned
Prefetcher for Cache Invalidation in LSM-tree based Storage Engines"*, PVLDB 13(11),
2020 — deployed in production at **Alibaba's X-Engine**. Deliberately not a neural
net: an 18-feature **GBDT** (LightGBM) predicting whether a key-range will be touched
in the next `T` minutes, **~5KB** model, **~5ms** inference per compaction (3–5× faster
with Treelite). Measured in production on Tmall (e-commerce) / DingTalk (messaging)
traffic: **~70%** of cache invalidations eliminated, **99%** of latency spikes
eliminated, QPS **+18.3% to +83.7%**, latency **−7.5% to −62.2%**, **<5%** overhead
(2×24-core Xeon Platinum 8163 / 512GB DDR4). The shape — predict a hot page-range
before the next I/O wave — matches ACL-push wave-batching at the page level, and
Leaper's cost profile (KB, single-digit ms, a GBDT not a neural net) looks cheap enough
to fit prefetch hinting ahead of a wave at `QD≥128`. **PROPOSED, unbuilt**: no paper,
Leaper included, addresses graph-traversal page prefetch specifically.

## 8. What breaks — and what simply doesn't apply — at 3×10⁹

None of RMI/PGM/RadixSpline/ALEX has been benchmarked near 3×10⁹ keys (largest
reported: ALEX's 1B-key longitudes, PGM's 715M-timestamp web logs, SOSD's ~200M rows).
That's not evidence they collapse at 3×10⁹ — PGM's `Θ(m)` bound and RS's single-pass
build are asymptotically fine — but three things hold regardless of scale:

1. **The category error persists at any N.** value→rank vs. rank→value doesn't change
   with corpus size.
2. **§5's gap doesn't close at scale, it's structural.** The segment-overhead term
   `128/L̄` shrinks as `N` grows, but the residual floor `⌈log₂(2ε+1)⌉` is set by ε
   alone, not `n`; EF's 3.465 bits/offset is likewise scale-invariant (it depends on
   `d̄`, which doesn't grow with node count in a sparse KG). The >2× gap holds at any
   `N`, not just at 3×10⁹.
3. **The update story gets strictly worse at scale, and our KG is never static
   (§0aj).** PGM's dynamic mode merges buffered inserts LSM-style — merge cost grows
   with buffer size; ALEX's bulk load already costs 50% more than a B⁺-Tree's at 1B
   keys, and its re-fit frequency at 3×10⁹ is **UNVERIFIED** — not measured anywhere
   found in the literature, flagged rather than assumed.

## 9. Open problems — candidate novel contributions

- **No published work compares a learned/PGM offset compressor against Elias-Fano for
  graph CSR arrays** — every paper found here evaluates timestamps, geo-coordinates,
  document ids, or synthetic distributions, never a power-law graph degree sequence.
  §5 is arithmetic from published bounds, not a measurement; an actual PGM-vs-EF run
  on our own offset array (post-bisection) would confirm or falsify the >2× gap
  directly, and is cheap to run.
- **Joint optimization of vertex ordering for two objectives at once** — adjacency
  locality (community/bisection order) vs. offset local-linearity (degree-run order)
  pull apart (§5); whether a degree-stratified-within-community order recovers
  meaningful PGM gains without giving back the bisection order's 4.4 bits/edge is
  unstudied.
- **A Leaper-style GBDT prefetcher trained on ACL-push wave patterns** rather than
  LSM-tree compaction — the cost profile looks like a fit, but this has no precedent
  and is unbuilt.
- **Learned fanout estimation for edge-type expansion** (§6) — plausible by analogy to
  Naru/MSCN, untested for graphs, of uncertain marginal value given ACL push is
  already near its theoretical pushes-per-node floor.
