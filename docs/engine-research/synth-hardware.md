# Chapter: Hardware and the Physical Envelope

*Synthesis of the cpu-microarch, numa-parallel, gpu-accel, perf-model, prefetch-locality and
distributed readers, plus the arithmetic that connects them to a 3×10⁹-node target on a
commodity 8-core box with 24–64 GB of RAM and NVMe.*

---

## 0. The headline, stated first

**At 3×10⁹ nodes the hardware envelope does not bind. Two things do: RAM capacity, which is a
linear term computable in advance and which *breaks the 24 GB rung if the traversal is
bidirectional*; and the query encoder, which on present evidence is larger than every other
latency term in the system combined and has never been measured on target hardware.**

Every traversal term in the model is either provably flat in *N* (ACL push: 29,411 pushes across
an 11× corpus growth, 4.4 % of the 1/(α·ε) bound) or has a single computable crossover. The
readers between them supply enough measured constants to write the whole latency model down and
to identify, unambiguously, which two numbers are worth an engineer's week. Neither of them is a
graph-traversal optimisation.

---

## 1. Reconciling the two memory figures — they are the same graph, before and after Elias-Fano

The architecture brief states topology is "RAM-resident (~26 GB at 3e9)". The perf-model reader
derives 5.15 bytes/node from our own 13.60 gap-bits/edge, giving 15.45 GB. These differ by 1.7×
and both are presented as fact. They are reconcilable, and the reconciliation matters.

**DERIVED.** Our own measurements say (a) best-ordering adjacency costs 13.60 gap-bits/edge,
(b) the offset array is 44.6 % of total topology cost at avg out-degree 2.76, and (c) unified-layout
total is 25.99 bits/edge (from the type-partition experiment, 25.99 → 36.81). Check: if adjacency
is 55.4 % of total and equals 13.60, total = 13.60/0.554 = **24.55 bits/edge** — consistent with
25.99 within measurement variation. So:

| state | bits/edge | B/node (×2.76) | GB at 3e9 |
|---|---|---|---|
| pre-Elias-Fano (offsets uncompressed) | 24.55–25.99 | 8.47–8.97 | **25.4–26.9** |
| post-Elias-Fano (−10.3 bits/edge on the offset portion) | ~14.25 | 4.92 | **14.8** |

The "~26 GB" in the architecture statement is the **pre-EF** number; the perf model's 4.69 B/node
is the **post-EF** number with the residual offset cost dropped. Neither reader noticed they were
quoting the same graph in two states. Post-EF is the one to build the budget on, but it must
carry two costs the 5.15 B/node formula omits:

- **EF select/rank auxiliary index.** The cpu-microarch reader flags this as unbudgeted and
  hundreds of MB. **DERIVED:** at a typical ~0.3 bits/element for a broadword select structure,
  over 3e9 offsets + 8.28e9 neighbour entries = 11.28e9 elements = **0.42 GB**. Small in bytes,
  significant in *access class*: 0.42 GB does not fit any commodity LLC (25–64 MB), so EF decode
  is a second DRAM-latency-class hop, not free arithmetic. The reader's "PROPOSED/DERIVED" claim
  is confirmed by arithmetic, but note the corollary they missed — this structure exceeds LLC at
  roughly 3e8 nodes, so it is a **constant-factor problem at every scale ≥ ~1e8, not something
  that newly breaks at 3e9**.
- **MPHF.** BBHash 3.7 bits/element (PUBLISHED, at 1e10 keys, <7 min on 8 threads / 5 GB) =
  0.46 B/node = 1.39 GB.

**Resident budget, forward-only CSR, post-EF, at 3e9:** 14.8 (topology) + 0.42 (EF aux) + 1.39
(MPHF) + 1.8 (MRL-64 int8 centroids) = **18.4 GB**.

### 1.1 The finding neither reader reached: bidirectional traversal breaks the 24 GB rung

L2 is specified as "bidirectional for connection queries" and "hub caps on BOTH sides". A reverse
CSR is a second full adjacency structure. **DERIVED**, with a direction factor D:

bytes/node = D × 4.92 + 0.60, and N\* = (RAM − 1.8 GB) / (bytes/node)

| RAM | N\* forward-only (D=1) | N\* bidirectional (D=2) |
|---|---|---|
| 24 GB | 4.02×10⁹ | **2.13×10⁹ — fails the 3e9 target** |
| 32 GB | 5.47×10⁹ | **2.89×10⁹ — still fails** |
| 40 GB | 6.92×10⁹ | 3.66×10⁹ |
| 64 GB | 11.27×10⁹ | 5.96×10⁹ |

The perf-model reader's advice — "provision to the LOW end of the 24–64 GB range, ~30 % margin" —
**is wrong if connection queries ship**. The correct statement is: *24 GB serves 3e9 nodes
forward-only with ~5.6 GB left for page cache, query working sets and the OS; a bidirectional
build requires ≥40 GB, and the 32 GB rung fails.* This is the sharpest provisioning consequence in
the chapter and it follows entirely from our own measured bits/edge. (Caveat, **UNVERIFIED**: the
reverse graph's in-degree distribution is more skewed than out-degree in a hub-forming KG, so its
gap-coded cost is not necessarily identical to 13.60 bits/edge — it should be measured, not
assumed symmetric.)

### 1.2 The single-box existence proof, read adversarially

The distributed reader's LDBC finding is the strongest external validation available: GraphScope
Flex served SF1000 (~2.9e9 vertices, ~208e9 edges) from **one** machine at 127,784 ops/s with
100.00 % SLA compliance (PUBLISHED, LDBC Full Disclosure Report, May 2024). A graph larger than our
entire target already runs on one box in an audited benchmark. TigerGraph — architecturally an MPP
edge-cut system — ran its own audit with `NUM_NODES=1`.

Adversarially: that machine had **512 GB of RAM for 2.9e9 vertices = 176 bytes/vertex.** Our
budget is 24 GB / 3e9 = **8 bytes/vertex — 22× tighter.** The single-box claim is validated at 22×
our memory budget, on a workload (point lookups, bounded-hop neighbourhoods, OLTP-shaped updates)
that is not our access pattern, using mmap'd file-to-memory mapping which CIDR'22 shows collapsing
under eviction. The honest reading: **LDBC settles the *capacity* question — one machine can hold
this graph — and settles nothing about *our* latency at *our* memory budget.** The entire
compression programme exists precisely to close that 22× gap; without it the design is not
"validated by LDBC", it is 22× short of the only validated point.

---

## 2. The roofline, and a correction to the compression-helps-bandwidth claim

**Operational intensity of ACL push (DERIVED).** Per edge relaxation: ~5 flops (residual scale,
compare, accumulate). Real memory traffic is at cache-line granularity — one random 64-byte fetch
per node touched, 2.76 edges per touch = 23 bytes/edge. I ≈ 5/23 = **0.22 flops/byte**, against
Williams' measured ridge points of 1.0–4.4 flops/byte. Memory-bound by 5–20×, confirming both the
numa-parallel reader's <0.5 estimate and, independently, Beamer et al.'s finding that a 40-core
hybrid BFS "does not gain much from hyperthreading".

**Where I disagree with the numa-parallel reader.** They credit topology compression as "a
parallelism win too, since it directly raises effective operational intensity". **This is false at
our degree.** An uncompressed adjacency list at 2.76 × u64 = 22 bytes fits in one cache line; the
compressed list at 2.76 × 1.78 bytes = 5 bytes also fits in one cache line. **For the vast
majority of nodes, compression changes the fetch count from one line to one line — zero traffic
reduction on the traversal hot path.** Compression's value here is *capacity* (fitting in RAM at
all), not bandwidth.

The partial exception is instructive: in a power-law graph most *edges* are incident to hubs even
though most *nodes* are leaves, so compression does cut traffic on the hub-heavy fraction of edge
traversals — precisely the fraction that L2's hub caps deliberately suppress. **The hub cap and
the compression's bandwidth benefit cancel each other by construction.** Say this plainly rather
than claiming a win that isn't there.

**Throughput ceiling (DERIVED).** 81,000 node touches × 64 B = 5.18 MB of cache lines per query
(pessimistic; community ordering makes many touches share lines, so 1.5–5.2 MB is the real range).
At ~50 GB/s achievable random DRAM bandwidth on a commodity DDR5 part: **9,600–32,000 L2-pushes/s
per box.** Far above any product QPS in the cost model (200–1,000 QPS/box). **DRAM bandwidth is
not the constraint; achieved memory-level parallelism *within* one query is.** Optimise for MLP,
not for aggregate bandwidth.

---

## 3. TLB, huge pages, and the cheapest 2× in the system

Basu et al. (ISCA'13, Xeon E5-2430) measured Graph500 D-TLB miss cycle share at **51.1 % @4 KB,
9.9 % @2 MB, 1.5 % @1 GB**. **DERIVED speedup** from removing all but 1.5 %: non-TLB cycles are
0.489 of the 4 KB total; new total = 0.489/(1−0.015) = 0.4964 ⇒ **2.01× on the traversal, for the
cost of a mmap flag and a boot-time hugetlbfs reservation.** Larger than any software prefetching
result in the reader set, and essentially free.

**Reconciling the apparent conflict.** Beamer et al. report that 2 MB THP can *reduce* achievable
bandwidth on Ivy Bridge (only 32 L1 2 MB entries), while Basu reports 2 MB cutting TLB cycles 5×.
Different chips, different working sets, different metrics. The reconciliation is capacity
arithmetic: our 15–30 GB topology needs **7,500–15,000 2 MB entries** (past any L1 or L2 TLB, so
2 MB buys shallower page walks and better page-walk-cache hit rates but not residency) versus
**15–30 1 GB entries** (potentially resident). **Adjudication: go straight to explicit 1 GB
hugetlbfs for the topology; do not rely on 2 MB THP.**

**The verification the cpu-microarch reader correctly demands, restated as a gate:** Ivy Bridge had
4 L1 1 GB entries. Our 3e9 topology needs 15–30. **Confirm the target part's 1 GB TLB entry count
before assuming the 2×** — if it is under ~30, 1 GB pages thrash and the gain evaporates.
**UNVERIFIED** for any post-2013 part in the reader set; this is a five-minute `cpuid` check on
the deployment box and it gates a 2× claim.

Note also what this does *not* say. TLB reach at 4 KB is ~8 MB regardless of *N*, so the miss rate
is already saturated at ~1e7 nodes. **Huge pages are a constant-factor lever at every scale above
1e7, not something that newly breaks at 3e9.**

---

## 4. The parameterised latency model

Constants below are PUBLISHED where cited, DERIVED where marked. Local DRAM 86 ns @MLP=1 (Beamer,
Xeon E5-2667 v2); MLP≥10 needed to saturate a single core's bandwidth (same source).

**T_L1 (pyramid routing).** 4 levels × beam M≥3 × fan-out F≈100 = 1,200 centroid dots at 64 int8
dims. Data touched = 76.8 KB scattered across a 1.8 GB centroid array ⇒ ~1,200 DRAM misses. At
MLP=1: 103 µs. **All M×F candidates at a level are mutually independent**, so this is a natural
MLP≥10 workload: **issue every candidate's load before scoring any.** With that, **10–20 µs.**
Independent of *N* — it depends only on branching factor b and depth d.

**T_L2 (ACL local push).** 81,000 node touches; 223,560 edge relaxations.

| implementation | derived latency |
|---|---|
| naive pointer chase, 4 KB pages, MLP=1 | 81,000 × 86 ns × ~2.01 (TLB) = **14 ms** |
| naive, 1 GB pages, MLP=1 | **6.97 ms** |
| wave-batched, 1 GB pages, MLP=8 (one core, MSHR-limited) | **0.87 ms** |
| wave-batched, 8 cores × MLP 8 = 64 | **~0.10–0.16 ms** (bandwidth floor) |

**DERIVED crossover:** the stage stops being latency-bound and becomes bandwidth-bound at
**MLP ≈ 64**, floor ~100 µs. **Required MLP for a 1 ms L2 stage = 81,000 × 86 ns / 1 ms = 6.97** —
comfortably inside one core's 10–16 MSHRs. So a 1 ms L2 stage is a *single-core* target; the other
seven cores are for concurrency across queries, not for making one query fast.

Add Elias-Fano decode: 223,560 edge decodes × ~10 ns ≈ **2.2 ms of ALU/decode work**, which at the
parallelised end **exceeds the DRAM term**. This is the sharpest form of the cpu-microarch reader's
warning, and their framing (aux index falls out of LLC) understates it: the deeper reason is that
**decode is per-EDGE while misses are per-NODE, and at fan-out 2.76 there are 2.76× as many decodes
as misses.** EF is a capacity win paid for in ALU on the hot path.

**T_L3 (payload).** ~60 payload records per pack. At QD≥128 with io_uring, Little's Law on the
measured 1.5M IOPS gives ~85 µs; at sync QD=1 (10k IOPS) it is 6 ms. **The queue depth is worth
~70× and is a code-structure decision, not a hardware one.**

**T_encode (query embedding).** The only measurement anywhere in the reader set is *97 ms median
forward pass on a loaded machine*, explicitly flagged as non-target hardware. **DERIVED
consequence: T_encode is plausibly 10–100 ms while the entire retrieval stack is 2–12 ms.** The
encoder is not a term in the budget; on present evidence it *is* the budget.

**Total non-encode, engineered: ~2–4 ms. Naive: ~25 ms.** Both fit 100 ms. The encoder may not.

---

## 5. Cores, coherence, and why eight is a feature

The synchronisation numbers everyone quotes (SOSP'13: cross-socket CAS 296–430 cycles vs 110–120
same-die, 2–7.5× inflation; Polymer's 2.92–6.85× sequential-vs-random NUMA gap) are **multi-socket
results and do not apply to a single-socket 8-core part.** Further — and no reader stated this —
modern AMD 8-core desktop/server parts are a **single CCD**, so cross-CCD Infinity-Fabric hops are
also structurally absent. Going to 16 cores on the same vendor crosses a CCD boundary and
reintroduces a NUMA-like hop.

**PROPOSED, and worth measuring before it is believed: 8 cores single-CCD is the only point in
this design space where both the socket tax and the chiplet tax are exactly zero, which is an
argument for 8 cores over 16 rather than a limitation to apologise for.** The cross-CCD latency on
the actual target part is **UNVERIFIED** in every reader; it is a `lat_mem_rd`-class microbenchmark
and it decides whether L4's tenant partitioning needs NUMA awareness at all.

**Against the numa-parallel reader's recommendation (2), work-stealing deques.** Wave-batched ACL
push is bulk-synchronous by construction: ~81,000 touches over ~30 waves ≈ 2,700 nodes/wave ≈ 340
nodes/core. Work-stealing earns its complexity when per-item work variance is high — and **the hub
caps already bound per-node work variance.** A chunked `parallel_for` over the frontier with a
shared atomic chunk index is sufficient and has a fraction of the code surface. The hub cap thus
does triple duty: recall quality, ER-error containment (a false merge cannot blow up a push), and
**load balance**. Adopt the cpu-microarch reader's per-core buffers and 64-byte padding — they cost
nothing — but not the deque.

**A concrete acceptance test from McSherry's COST.** A single-threaded laptop beat 128-core Spark
(857 s), Giraph (596 s) and GraphX (419 s) on twitter_rv PageRank at 300 s. Our design is COST=1
trivially, but the useful inversion is: **if the 8-core wave-batched push does not beat a
well-tuned single-thread push by ≥4× on the L2 stage, the parallelism is not paying for itself and
should be deleted.** Given the model above (single core MLP=8 ⇒ 0.87 ms; 8 cores ⇒ ~0.10–0.16 ms),
the expected figure is 5–8×. That is a falsifiable gate, not a hope.

---

## 6. GPU: no, and the reason is residency before it is anything else

The gpu-accel reader's verdict is correct and I extend it with one number of ours. Raw int64 GPU
CSR at 3e9 nodes / 8.28e9 edges = **~90 GB topology, ~126 GB with working arrays** — 3.8–5.3×
oversubscribed on an RTX 4090 (24 GB), still 1.1–1.6× oversubscribed on an H100 (80 GB). The
moment unified memory engages, GGNN measured a **32× slowdown on DEEP1B (7.2 µs → 233 µs/query)**.

Two further blocks, ours:
- **3e9 > INT32_MAX (2,147,483,647), and 8.28e9 edges is 4.1× past cuGraph's stated 2e9-edge/GPU
  32-bit ceiling.** This is the cleanest "what breaks at 3e9" answer in the whole chapter: it is
  discrete, not gradual, and it breaks *every* library that assumes 32-bit vertex ids, on CPU as
  well as GPU.
- **The working set is L3-sized, and the transfer is data-dependent.** One query touches 1.5–5.2 MB
  — smaller than a Zen 3 CCD's 32 MB L3. You cannot ship it to the GPU up front because you do not
  know which nodes you will touch until you touch them; ACL push converges in ~30 waves, so a GPU
  implementation is ~30 PCIe round trips plus ~30 kernel launches at 5–20 µs each = **0.4–1 ms of
  pure overhead, before any arithmetic, to accelerate a stage the CPU already does in 0.1–0.9 ms.**

**Verdict: GPU stays out of the online path entirely.** The one defensible use is offline L1
pyramid centroid construction (1.8 GB, fits any card) — flagged PROPOSED, gated on ever measuring
that rebuild as a bottleneck, and never a v1 dependency.

---

## 7. Prefetching: a strict ordering of levers, which contradicts one reader

Ainsworth & Jones (ICS'16) measured Graph500 on a real Core i5-4570 stalling ~90 % of the time,
94 % of stall time from edge-list (69 %) and visited-list (25 %) misses; their CSR-aware hardware
prefetcher recovers 2.3× avg / 3.3× max on BFS for ~1.6 KB of state — but it is **hardware we do
not have**, and their measured software-only ceiling is **≤1.35×**.

**DERIVED ordering of what CARTOGRAPH can actually do, by measured gain:**

1. **1 GB huge pages — ~2.01×** (Basu), free, gated on the TLB-entry check.
2. **Wave batching for MLP — up to ~8×** on the latency-bound portion (Beamer, MLP≥10), a code
   structure decision.
3. **Software prefetch of the next wave's adjacency — ≤1.35×** (Ainsworth's own SW-only ceiling).
4. **Learned/GBDT page prefetch — unquantified for this workload.**

**Adjudication against the prefetch-locality reader.** They propose a Leaper-shaped GBDT trained on
ACL-push wave traces as a concrete build. It should be *fourth*, and probably not built: **a learned
prefetcher and a software prefetch instruction are solving the same problem — issue the load
earlier — so the learned version is bounded by roughly the same ≤1.35× ceiling that the free
version already reaches.** It cannot beat huge pages or wave batching because those change the
*cost* of a miss and the *number outstanding*, not merely its timing. Build 1 and 2, measure, and
only then decide whether the residual justifies a model with a retraining cadence.

**Prefetch distance, if built (DERIVED).** Must hide DRAM (86 ns) *plus* EF decode (~10 ns) ≈ 96 ns
≈ 300 cycles at 3.2 GHz. At ~5–10 cycles of work per edge, that is **30–60 edges of lookahead ≈
11–22 nodes ahead** at degree 2.76. Ainsworth's static offsets assumed an uncompressed CSR and
under-shoot; the reader's observation that nobody has built a decompression-aware graph prefetcher
is correct and this is the number such a thing would need.

---

## 8. What actually breaks at 3×10⁹ — and the build box is not the serve box

Sorting the candidates honestly:

| candidate | breaks at 3e9? |
|---|---|
| TLB reach | No — saturated since ~1e7; constant-factor at all scales |
| EF aux index exceeding LLC | No — exceeds LLC at ~3e8; constant-factor |
| MPHF construction | No — BBHash published at 1e10 keys, <7 min / 5 GB |
| DRAM bandwidth | No — 9,600–32,000 QPS ceiling, far above product QPS |
| ACL push cost | No — flat in *N*, 4.4 % of its own bound |
| **32-bit vertex/edge ids** | **Yes, discretely** — 3e9 > INT32_MAX; 8.28e9 edges past every 32-bit graph library |
| **RAM capacity** | **Yes** — the only linear term; N\* = 2.13e9 (bidirectional, 24 GB) to 11.3e9 (forward, 64 GB) |
| **From-scratch build time** | **Yes, catastrophically** — see below |

**The build-time break, and the architectural answer.** DiskANN's one-shot 800M build took ~2 days
at ~1,100 GB peak RAM; the 64 GB-compatible sharded build took ~5 days on 16 cores. **DERIVED**
extrapolation to 3e9 on 8 cores: 3.75× the points and half the cores ⇒ ≥37 days if linear, worse if
super-linear (which graph construction is, once the working set exceeds RAM). Recursive bisection
alone is projected at ~92 machine-hours. FreshDiskANN-shaped merges collapse to ~100 inserts/s.

The resolution is not an optimisation, it is a declaration: **CARTOGRAPH's build box and serve box
are different machines, and the design should say so explicitly.** Build the immutable L0 artifact
on a rented high-memory instance for hours-to-days; serve it on 8 cores / 24–64 GB. This is already
implied by "L0 immutable CSR artifact" and "immutable base + ONE delta level" — but stating it
removes the single most alarming class of number in the reader set, because those numbers were all
computed against a box that was never supposed to build anything.

---

## 9. What CARTOGRAPH should do differently

1. **Re-derive the RAM budget with an explicit direction factor.** Publish N\* = (RAM − 1.8 GB) /
   (D × 4.92 + 0.60) as a design constant. **If bidirectional connection queries ship, the minimum
   viable configuration is 40 GB, not 24, and the 32 GB rung fails at 3e9.** Decide this before
   provisioning, not after.
2. **Reserve explicit 1 GB hugetlbfs for the topology, and gate it on a `cpuid` check of the target
   part's 1 GB TLB entry count.** ~2× for a mmap flag, but only if ≥30 entries exist.
3. **Structure L2 as wave-batched with all of a wave's loads issued before any is consumed.** The
   target is MLP ≥ 7 for a 1 ms stage, MLP ≈ 64 to reach the ~100 µs bandwidth floor. This is worth
   10–40× and is the largest engineering delta on the largest CPU-side term.
4. **Issue all M×F beam candidates per L1 level concurrently.** ~103 µs → ~10–20 µs, free, because
   they are already independent.
5. **Budget Elias-Fano decode as a first-class hot-path cost (~2.2 ms of ALU at 223,560 edges) and
   its aux index (0.42 GB) as resident memory.** Consider a lower-compression, L2-resident aux
   index as a deliberate trade once decode is honestly counted — a genuinely novel measurement
   nobody in the literature has made at this scale.
6. **Use a chunked `parallel_for` with an atomic chunk index for the frontier, not a work-stealing
   deque** — the hub caps already bound the variance that work-stealing exists to absorb. Do adopt
   64-byte padding on shared counters; it is free.
7. **Keep GPU out of the online path.** Residency (90–126 GB) fails on every commodity card, and
   ~30 data-dependent PCIe round trips cost more than the CPU stage they replace.
8. **Build the prefetching stack in measured order: huge pages, then MLP, then software prefetch at
   11–22 nodes of lookahead. Defer the learned prefetcher** — it is bounded by the same ≤1.35 ×
   ceiling as the free mechanism.
9. **Declare the build box separate from the serve box** and size it independently. Every alarming
   build-time number in the reader set dissolves the moment this is written down.
10. **Measure the query encoder on dedicated target hardware before any further retrieval
    optimisation.** If it is 10–100 ms against a 2–4 ms retrieval stack, then every hour spent on
    traversal micro-optimisation is spent on 3 % of the budget.
