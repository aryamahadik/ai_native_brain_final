# The Index Layer

*Synthesis chapter: routing, vectors, and graph structure at 3×10⁹ nodes.*

Six readers were assigned to this chapter (embedding capacity, quantization frontier, HNSW
alternatives, dedup/ER at scale, graph theory, hypergraphs) and four adjacent ones supplied numbers
that turn out to be load-bearing here (learned indexes, streaming ingest, performance modelling, CPU
microarchitecture). They disagree in four places. All four disagreements collapse onto one structural
fact, and once that fact is stated the chapter's real finding — which no reader reached — is an
arithmetic one about RAM.

---

## 1. One structural decision resolves four reader conflicts

CARTOGRAPH's L1 is **a coarsening pyramid over cluster centroids**, not a proximity graph. That single
property answers, on evidence rather than by analogy:

| Reader conflict | Resolution |
|---|---|
| FlatNav (arXiv:2412.01940): HNSW's hierarchy is dead weight at d≥96 | FlatNav measures a *navigation* hierarchy over one vector space at fixed *n*. A coarsening pyramid's every level has its own *n* (its fan-out) and therefore its own capacity requirement. §3 shows the depth is forced by capacity, not navigation. |
| HNSW-alternatives: 30–42 h floor for a 3e9 graph build on *more* cores than we have | That is a Vamana/RobustPrune cost. We never pay it. §3.4 derives 2.5–10 h for the pyramid build on the 8-core target. |
| Streaming: FreshDiskANN's merge is O(\|P\|), collapsing to ~100 inserts/s at 3e9/8-core | Also a proximity-graph cost. SPFresh's LIRE (arXiv:2410.14452) is a *clustering-index* update rule with no term in N — directly applicable, and the correct choice is not close. |
| Frontier scan: HELMSMAN (OSDI'26) replaced 35,000 CPU cores + 0.35 PB DRAM with 40 all-flash machines by moving from in-memory HNSW to clustering-based ANNS on flash | This is the production validation of the same decision, in real dollars, at hundred-billion-edge scale. (Venue/numbers per the frontier reader; I have not read the paper — **UNVERIFIED at source**.) |

Four separate literatures, one answer. The chapter's remaining work is to size it.

---

## 2. The binding constraint is RAM, and the reverse CSR breaks the 24 GB floor

Two numbers in the brief are inconsistent and nobody reconciled them: the architecture states
"topology RAM-resident ~26 GB at 3e9", while the performance-modelling reader derives 4.69 bytes/node
→ **14.1 GB**. The reconciliation is the reverse index. L2 is specified as "bidirectional for
connection queries", which requires a reverse CSR. 8.28e9 directed edges stored twice = 16.56e9 arcs.

**DERIVED — the real topology budget.** Post-Elias-Fano, per stored arc: 13.60 gap-bits (adjacency,
best ordering) + ~1.29 bits (EF offsets — from 44.6% of a 25.99 bits/edge total = 11.59 bits, minus
the measured 10.3 bits EF removes) = **14.89 bits/arc**.

```
unidirectional :  8.28e9 × 14.89 / 8  = 15.4 GB
bidirectional  : 16.56e9 × 14.89 / 8  = 30.8 GB
MPH (BBHash 3.7 bits/key @1e10 keys)  =  1.39 GB
L1 centroids (as specified)           =  1.80 GB
                                        ────────
resident total, bidirectional         = 34.0 GB
resident total, unidirectional        = 18.6 GB
```

**The 24 GB floor cannot hold a bidirectional 3e9-node topology. Neither can 32 GB.** The
performance reader's N\* = 4.31e9 at 24 GB is a *unidirectional* number; the bidirectional form is
N\* = (RAM − 3.19 GB) / 9.84 bytes/node → **2.11e9 at 24 GB, 2.93e9 at 32 GB, 6.18e9 at 64 GB**. The
3e9 target does not fit below ~33 GB.

Three exits, in order of preference:

1. **Reverse CSR to NVMe.** Connection queries are a minority class and are the only consumer.
   Meet-in-the-middle search touches far fewer nodes than a full push, so the page-in cost is bounded
   — but the touch count has never been measured and this is the gating unknown.
2. **Recursive bisection.** §6 shows the plausible prize is 5.4 bits/arc = **11.2 GB**, which is
   almost exactly the overshoot. This reclassifies bisection from an optimisation to a
   feasibility requirement.
3. **Shallower, cheaper centroids.** §3.5 recovers 0.5–1.1 GB. Real, but a tenth of the problem.

Everything else in this chapter is small next to this. RAM is the constraint; latency is not (every
term in the latency model is flat in N or has one computable crossover).

---

## 3. Pyramid depth is set by embedding capacity at the per-level fan-out

### 3.1 The fan-out the readers assumed is wrong

The capacity reader computed per-level requirements at fan-out ≈100. A 4-level pyramid over 3e9
leaves has fan-out (3e9)^(1/4) = **234**, not 100. Redoing LIMIT's Theorem 1 (d ≥ log₂C(n,k)/log₂(1+1/γ),
γ=0.1 → denominator 3.459) at the true fan-out: n=234, k=3 → **d ≥ 6.07**; k=5 → **d ≥ 9.36**. Still
tiny. The existence bound does not constrain anything.

### 3.2 The two LIMIT bounds differ by 110× and only one of them applies

LIMIT (arXiv:2508.21038v2) contains an *empirical* cubic (n = −10.53 + 4.03d + 0.052d² + 0.0037d³,
what free-embedding SGD actually achieves) and a *theoretical* sphere-packing bound (what exists at
margin γ). At n=1.7e6, k=2 the ratio is 768/11.7 = 66×; at n=3e9, k=10 it is 9,321/84.7 = 110×. The
gap is roughly constant in ratio and grows slowly — consistent with a trainability/margin gap, not a
scale-dependent breakdown.

**Adjudication (DERIVED).** Use the *empirical* cubic wherever a trained encoder must realise the
geometry, and treat the theorem as a floor, not a budget. Routing centroids are means of member
vectors — constructive, not SGD-fit against qrels — so they arguably sit closer to the existence
regime, but that is an argument, not a measurement, and the conservative choice costs nothing here.

### 3.3 The design rule, and the answer to FlatNav

Invert the empirical cubic: **max safe fan-out per level = LIMIT-critical-n at the centroid
dimension.**

| centroid dim | max fan-out | levels needed for 3e9 |
|---|---|---|
| 64 (MRL-64) | **1,430** | 3.00 — exactly at the limit |
| 96 | 4,129 | 2.44 |
| 128 | 9,117 | 2.39 |
| 768 (full) | 1.71e6 | 1.55 |

Three consequences:

- **MRL-64 supports at most 3 levels; the shipped 4-level design has 6× fan-out headroom, and a
  2-level MRL-64 pyramid (fan-out 54,772) is capacity-infeasible by 38×.** MRL truncation is what
  forces depth. Full 768-d centroids would permit two levels.
- FlatNav's challenge is answered: **the extra levels are not navigation shortcuts, they are the
  price of a 64-dimensional routing key.** The measured ~8 recall points lost per level at beam M=1
  is the cost of that trade; beam M≥3 + boundary replication buys it back at identical scan cost.
- **The rule is per-namespace.** At the L4 tenant scale (~3,000 tenants × ~1e6 nodes), a tenant
  needs fan-out ≈1,000 over ~1,000 leaf postings — *one* level, well inside MRL-64's 1,430. So
  **FlatNav is right at tenant scale and wrong at corpus scale.** Both readers are correct about
  different regimes, and the pyramid machinery is only needed for the shared base layer.

### 3.4 What the pyramid actually costs to build

**DERIVED.** Lloyd assignment over 3e9 × 64-d int8 against fan-out-234 sibling sets: 3e9 × 234 × 64 =
4.5e13 int8 MACs per level-pass. At a deliberately conservative 50 GMAC/s aggregate on 8 cores
(modern AVX-512/VNNI parts do several hundred), 900 s/pass × 4 levels × 10 iterations = **10 h**; at
200 GMAC/s, **2.5 h**. I/O is 3e9 × 64 B = 192 GB/pass ≈ 38 s at 5 GB/s, so the build is
compute-bound, not I/O-bound, and mini-batch k-means cuts the iteration count hard. Against the
HNSW-alternatives reader's 30–42 h *floor* for a proximity graph on more cores than we have, the
pyramid is an order of magnitude cheaper to rebuild. This is the strongest single argument for the
clustering index and it is a build-time argument, not a query-time one.

### 3.5 PROPOSED: two levels at MRL-96, sized by the leaf-scan I/O budget

Work backwards from I/O instead of forwards from depth. A leaf posting of ~1,000 vectors at Extended
RaBitQ B=5 (480 B) is 480 KB; three beams = 1.44 MB ≈ 300–400 µs at QD≥128. That is affordable, and
it sets 3e9/1,000 = **3.0e6 leaf postings**, reachable in 2 levels at fan-out √3e6 = **1,732**.
Capacity required: cubic inverted at n=1,732 → **d ≈ 69**. MRL-64 is 5 dimensions short; **MRL-96
clears it 2.4×**.

```
                       shipped 4-level MRL-64      proposed 2-level MRL-96
internal centroids     234+54,756+12.8e6 = 12.85e6  1,732 + 3.0e6 = 3.0e6
centroid RAM           822 MB (1.64 GB @2× repl.)   288 MB (576 MB @2× repl.)
centroid dots/query    ~2,340                       ~6,928
leaf vectors scanned   3 × 234 = 702  (337 KB)      3 × 1,000 (1.44 MB)
leaf I/O per query     ~67 µs                       ~300–400 µs
routing decisions      4 (four 8-point cliffs)      2
```

**+~250 µs of NVMe buys 0.5–1.1 GB of RAM and removes two recall cliffs.** Against a 100 ms budget
the I/O is noise; against §2's 24–32 GB crunch the RAM is not. This is the chapter's concrete
proposed experiment, and it is cheap: it needs only a re-clustering run and a recall measurement
against the existing pooled-judgment harness.

---

## 4. Quantization: the bits are in the wrong places

**Centroids are over-provisioned by two independent measures.** Extended RaBitQ's own bound
ε < 2^(−B)·5.75/√D says a 64-d vector needs B ≈ 2.8 bits/dim to match a 768-d vector at B=1
(2^(−B)·5.75/8 = 0.5·5.75/27.7 → B = 2.79) — the quantization reader is right that truncation and
quantization pull opposite ways. But int8 is **8** bits/dim, i.e. 5.2 bits *above* that requirement,
error 1/37 of what the bound demands. Simultaneously §3.3 shows MRL-64 has 6× fan-out headroom on
*dimension*. **Two orthogonal headroom arguments, both large. Spend that headroom on boundary
replication — which addresses the actual measured failure mode (~8 recall pts/level at M=1) — not on
precision.** Dropping centroids to 4-bit Extended RaBitQ saves ~410 MB; useful, not decisive.

**SAQ's real win is encoding time, not recall.** The reader flags correctly that SAQ's B is a
PCA-segment-dependent *average* and Extended RaBitQ's is flat per-dimension, so the "B≈4 matches B≈5"
Pareto claim is not directly comparable and the recall delta should not be quoted as settled. The
comparable number is throughput: 26.1 s vs 1,773.6 s per 1M vectors at B=9. **At 3e9 that is 21.8 h
vs 61.6 days single-threaded — 2.7 h vs 7.7 days on 8 cores (DERIVED).** That is the difference
between a re-encode being a rebuild step and being a project. Adopt SAQ for the immutable base
(batch PCA fit is free at rebuild); TurboQuant or per-vector LVQ for the delta (no corpus-wide fit);
re-encode at merge. NVMe saving from B=5→4 is 288 GB ≈ $78/mo cloud — 2.3% of COGS, not the reason.

**The full-precision rerank tier is the single largest COGS lever in the system (PROPOSED).** The
cost reader measured NVMe payload at 96% of the infra bill. A 4 KB sector co-locating a B=5 code
(480 B) with an fp16 vector (1,536 B) holds two entries → 3e9 × 2,016 B = **6.05 TB**. Extended
RaBitQ at B=7 (672 B) is reported >99% recall with no rerank at all → **2.02 TB**. That is a 4 TB /
≈$1,090-per-month decision resting on one measurement nobody has run on our corpus. Run it.

**Nothing at the leaf tier is RAM-resident at any bit-width.** Even 1-bit RaBitQ is 3e9 × 96 B =
288 GB, 4.5× a 64 GB ceiling. The leaf quantizer choice is therefore purely a *bytes-per-4KB-page*
question, which frees the bit-width knob to be chosen for accuracy. That is the correct framing and
it is the quantization reader's, unchanged.

---

## 5. Offsets: Elias-Fano has already won; the remaining cost is DRAM hops

Two readers proposed replacing or augmenting the EF offset encoding — PGM/learned (rejected on
arithmetic: 7.9 vs 3.465 bits/element, structurally, because the residual floor log₂(2ε) is set by ε
not n) and GraphCSR's same-degree offset folding (frontier scan, snippet-only, **UNVERIFIED**).

**Both want the same thing and it conflicts with the adjacency side.** PGM needs long constant-slope
runs; GraphCSR needs contiguous runs of equal degree. Both mean a **degree-sorted** vertex order.
Recursive bisection / community order is a **locality** order and deliberately does not group by
degree. Neither reader connected these; they are one conflict stated twice.

**Adjudication, by arithmetic.** Post-EF the offset array costs ~1.29 bits/edge — 8.7% of the
14.89 bits/edge total. The maximum remaining prize on the offset side is therefore **1.29 bits/edge**.
The measured prize from vertex ordering on the adjacency side is **4.4 bits/edge**. *Never trade
ordering for offset compression: the offset battle is over and the other one is 3.4× larger.* This
kills the PGM question and the GraphCSR-compounding question in one line.

**But EF's auxiliary index becomes a second DRAM tier, and this is unquantified anywhere
(DERIVED).** The high-part bitvector is 2n = 6e9 bits = 750 MB; select-support at the usual ~0.2
bits/bit adds ~150 MB. LLC on the target class is 25–64 MB. So **an offset lookup at 3e9 is 2–3
DRAM round trips, not one.** For an ACL push touching 81,000 nodes at 86 ns local DRAM (Beamer et
al., IISWC'15) that is **20.9 ms of pure offset decoding — a fifth of the 100 ms budget — if
serialised**. At MLP≥10 (Beamer's measured single-core saturation point) it falls to **~2.1 ms**.

I sized the obvious mitigation and it does not exist: a sampled-directory tier needs S≈16 to keep
decode under ~10 ns, and at S=16 the directory is 1.5 GB — no better than EF itself; at S=4096 it is
5.9 MB and LLC-resident but costs ~2 µs of decode per lookup. **There is no free lunch; EF's
auxiliary structure is already near-optimal.** The fix is therefore architectural, not
representational: **L2's wave batching must be specified as a memory-level-parallelism mechanism
(≥10 independent outstanding offset decodes in flight), not only as an io_uring queue-depth
mechanism.** It is currently specified only as the latter. Pairing helps too — CSR reads
offset[v] and offset[v+1] adjacently, so one aux lookup serves both.

---

## 6. What the graph's own structure says the compression prize is

The graph-theory reader reports web-Google at 4.68 bits/edge vs Twitter at 11.62 under the same
recursive-bisection algorithm (Dhulipala et al., KDD 2016) and infers we may have headroom below
13.60. **That inference is wrong, and the correction changes the go/no-go.**

Gap coding's baseline is the random-order cost, log₂(n/d̄), which depends on **average degree**:

| graph | n | d̄ | random baseline | achieved | ordering gain |
|---|---|---|---|---|---|
| web-Google | 875,713 | 5.83 | 17.2 bits | 4.68 | **3.67×** |
| Twitter | 41.65e6 | 35.2 | 20.2 bits | 11.62 | **1.74×** |
| **ours** | 3e9 | **2.76** | **30.0 bits** | **13.60** | **2.21×** |

**We are not underperforming — we already beat Twitter's ratio, and 13.60 absolute is explained
almost entirely by d̄ = 2.76, which sets a 30-bit baseline.** Do not expect to approach 4.68; that
number came from lexicographic URL locality a KG does not have.

The *plausible* prize is the ratio band: at a web-Google-class 3.67× we would reach 30.0/3.67 =
**8.18 bits/edge**, i.e. −5.42 bits/arc × 16.56e9 arcs = **11.2 GB of RAM (DERIVED)**. That is almost
exactly §2's bidirectional overshoot. **Recursive bisection is therefore not an optimisation; it may
be what makes 3e9 fit at all**, and the ~92 machine-hour cost is trivially justified against it.

The reader's cheap go/no-go (per-level conductance of the L1 pyramid, free as a byproduct of routing,
before committing the bisection compute) is the right test and should still run — but the decision
threshold is now quantitative: anything above ~2.7× total ordering gain closes the RAM gap.

The other structural lever nobody named: **raise the effective degree the encoder sees.** At d̄=2.76
the baseline is 30 bits; at d̄=5 it is 29.1. Marginal — but it explains why type-partitioned
per-edge-type CSR failed so badly (25.99 → 36.81 bits/edge): per-(source,type) degree ≈1 pushes the
baseline to log₂(3e9) = 31.5 bits *and* pays a full offset array per fragment. **Any scheme that
fragments adjacency by type is dominated by this effect. Do not revisit it.**

---

## 7. ER errors are compression-neutral and retrieval-catastrophic — so bits/edge is the wrong monitor

The dedup reader's central results transfer directly into the index layer. Lee et al.'s production
9,000-hash MinHash config is 36 KB/doc → **108 TB at 3e9** — a hard exclusion. At k=128 u8 hashes it
is 384 GB, and the LSH *bucket* index (b=16 bands × 3e9 × 8 B) is another **384 GB** — the same
"the offset array costs more than the payload" failure mode already found in the CSR, and it should
be compressed on the same principle.

The non-obvious part is what a false merge does to the index. Union-find over noisy pairwise matches
is optimal only at zero matcher error (Bansal, Blum & Chawla, FOCS 2002), and its noise tolerance
*weakens* as clusters grow — backwards for a KG whose Entity nodes are deliberately the
highest-degree cross-integration glue.

**DERIVED, and it contradicts the intuitive story.** Merging two nodes of degree d gives one node of
degree 2d. Gap cost per edge is ≈log₂(n/d), so the merged list costs 2d·(log₂(n/d) − 1) versus
2d·log₂(n/d) before — **a false merge SAVES ~2d bits and removes an offset.** Supernodes make the
graph *compress better*. The damage is entirely elsewhere: ACL push mass leaks through the supernode
(which is exactly why hub caps are needed on *both* sides), and a supernode straddles communities,
raising conductance and degrading the recursive bisection that §6 shows we may structurally need.

**So bits/edge is precisely the wrong monitor for ER quality. The right ones are the conductance
profile and the high-degree tail.** Candidate contribution, cheap on our own corpus: measure
conductance and achievable bits/edge as a function of *injected* false-merge rate. No published work
relates ER error rate to topology compressibility or to traversal quality, and the LargeEA warning
(Hits@1 83.9 → 52.8 across one order of magnitude, ~1.88e6 entities being the field's verified
ceiling) says the error rate at 3e9 is unknown and probably not small.

---

## 8. Hypergraphs: already built, nothing to change in L0/L1

HyperGraphRAG's own storage formula (V_B = V ∪ E_H, E_B = {(e_H, v)}) is literally the W3C n-ary
Pattern 1 — a hub node plus k binary edges. **We already have three such hubs (Signal, Entity,
Topic), so an explicit hyperedge representation offers zero edge-count reduction**, and
clique-expansion is strictly worse against a 13.60 bits/edge budget. The measured gains
(HyperGraphRAG +7.45 F1; Hyper-RAG's advantage growing 12.7% → 15.0% with query nesting depth) come
from treating co-extracted facts as **one retrieval unit** — an L3 read-time grouping over the
existing Signal closure, obtainable from a `fact_group_id` property on rows we already write. Index
layer: unchanged. Materialising groups as nodes would add degree-≈5 nodes, nudging d̄ up and the
§6 baseline down by ~0.9 bits — not a lever.

---

## 9. What breaks specifically at 3×10⁹

| Mechanism | Where the literature stops | What breaks at 3e9 |
|---|---|---|
| Flat single-vector dense index | LIMIT critical-n = 1.71e6 at d=768 | 1,755× past it; would need d≈9,321. Hierarchy is not an optimisation, it is the only feasible form. |
| Bidirectional RAM-resident CSR | — | **34.0 GB. Does not fit 24 or 32 GB.** (§2) |
| Elias-Fano offset decode | measured at 1e6–1e8, aux fits LLC | aux ≈150 MB ≫ LLC → 2–3 DRAM hops → 20.9 ms serialised (§5) |
| Graph-ANN index (Vamana/HNSW) | peer-reviewed ≤1e9; one unaudited vendor demo at 4.8e9 | 30–42 h build **floor** on more cores than we have; three 2026 systems confirm a <2e9-vectors-per-shard ceiling |
| FreshDiskANN-style merge | 800M pts, 96 threads, 1,800 inserts/s | O(\|P\|) Delete+Patch → ~100 inserts/s (≈18× collapse) |
| Entity resolution accuracy | LargeEA at 1.88e6 entities | Hits@1 already −32 pts over one order of magnitude; behaviour past 1e7 unknown |
| MinHash at production config | 9,000 hashes | 108 TB |
| Logical query embedding (Query2Box/BetaE) | SMORE at 86e6 nodes | 35× short; negation MRR already an order of magnitude below 1-hop |
| GPU anything on the online path | RTX 4090 24 GB / H100 80 GB | raw GPU-CSR ≈90 GB → 3.76×/1.13× oversubscribed; 8.28e9 edges is 4.14× past cuGraph's 2e9 32-bit ceiling |

---

## 10. What CARTOGRAPH should do differently

1. **Re-budget RAM for the reverse CSR immediately.** Either raise the floor to ~33 GB, move the
   reverse CSR to NVMe (and measure connection-query touch count first), or treat recursive bisection
   as a prerequisite rather than an optimisation.
2. **Run recursive bisection, with a quantitative threshold.** Prize ≈11.2 GB; go/no-go via the free
   per-level conductance profile; anything above ~2.7× total ordering gain closes the gap. Expect
   ~8.2 bits/edge, not 4.68.
3. **Test the 2-level MRL-96 pyramid against the 4-level MRL-64 one.** +250 µs of NVMe for
   0.5–1.1 GB of RAM and two fewer recall cliffs. Depth should be derived from leaf-posting I/O
   budget, then dimension from the LIMIT cubic at the resulting fan-out — not chosen and then
   justified.
4. **Adopt the fan-out rule as a standing constraint:** max fan-out per level = LIMIT-critical-n at
   the centroid dimension (1,430 at d=64; 4,129 at d=96; 9,117 at d=128). Apply it per namespace —
   most tenants need one level, and MRL-64 is ample there.
5. **Specify L2's wave batching as an MLP mechanism (≥10 outstanding decodes), not only as io_uring
   queue depth.** This is the difference between 2.1 ms and 20.9 ms of offset decode.
6. **Stop pursuing offset-side compression.** ≤1.29 bits/edge remains there; 4.4 bits/edge is at
   stake on the ordering side and the two schemes want opposite vertex orders. Closes PGM and
   GraphCSR together.
7. **SAQ for the base, TurboQuant/LVQ for the delta, re-encode at merge** — justified on encoding
   throughput (2.7 h vs 7.7 days on 8 cores), not on the non-comparable recall claim.
8. **Measure whether Extended RaBitQ B=7 removes the full-precision rerank tier.** 6.05 TB → 2.02 TB;
   the largest single COGS lever in the system.
9. **Adopt SPFresh/LIRE, reject FreshDiskANN's merge shape** — forced by the same clustering-index
   decision that answers FlatNav and the build-time question. Tune the neighbour-partition count
   (SPFresh's default is 64) against our own pyramid; do not inherit it.
10. **Monitor ER quality with conductance and the degree tail, never with bits/edge** — false merges
    improve compression and destroy traversal.
11. **Keep the L1 pyramid strictly per-namespace.** A pooled pyramid makes tenant A's traversal
    depend on tenant B's vectors as waypoints, which is a timing side channel (ACORN's
    scope-expansion mechanism). This is an index-layer constraint, not a policy one.
12. **Shard at or below 2e9 nodes per index.** Confirmed independently by three 2026 systems; treat
    as settled, not as a design choice to revisit.
