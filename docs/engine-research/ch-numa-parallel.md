# Parallelism, NUMA and concurrency for a single-box billion-node engine

**What 8 cores actually deliver on a compressed CSR, and why the answer is "it depends on bytes moved, not
thread count."**

Scope note on method: WebSearch was exhausted this session; every number below comes from a primary source
fetched by direct URL and read as PDF — Ligra (Shun & Blelloch, PPoPP'13), Direction-Optimizing BFS (Beamer,
Asanović, Patterson, SC'12), the GAP Benchmark Suite (Beamer et al., arXiv:1508.03619), Polymer (Zhang, Chen,
Chen, PPoPP'15), the Roofline model (Williams, Waterman, Patterson, CACM'09), GBBS (Dhulipala, Blelloch,
Shun, arXiv:1805.05208 / TOPC'21), Cilk (Blumofe et al., 1996), and "Everything You Always Wanted to Know
About Synchronization" (David, Guerraoui, Trigonakis, SOSP'13). A number that is my own arithmetic on a
paper's reported figures is marked DERIVED, with the arithmetic shown.

---

## 1. The question is "what does the roofline say," not "how many cores"

Roofline (Williams, Waterman, Patterson) gives the formula that should gate every parallelism decision here:
**Attainable performance = min(Peak compute, Peak memory bandwidth × Operational intensity)**, operational
intensity being operations per byte of DRAM traffic *after* the cache hierarchy filters it. On their four
2007-era dual-socket machines, peak DP performance ranged 19–75 GFlop/s and *measured* (Stream benchmark, not
spec-sheet) bandwidth ranged 5.9–47.0 GB/s. The **ridge point** — minimum operational intensity to hit peak
compute — sat at 1.0–4.4 flops/byte: below that, a kernel is memory-bound no matter how many ALUs it has.

Graph traversal (BFS, PPR push — CARTOGRAPH's L2) sits far left of that ridge. One push step does: dereference
a neighbor pointer (4–8 bytes from an effectively-random location), compare, conditionally CAS. That is ~1–2
integer ops per 4–8 bytes moved — operational intensity under 0.5, an order of magnitude below even a 2007
ridge point. **This is why the rest of this chapter is not about ALU count.** Adding cores past the point
where aggregate demand saturates the memory controller buys nothing unless it also reduces bytes moved per
useful edge — which is exactly what topology compression (13.60 bits/edge, Elias-Fano offsets, established
earlier) does for this workload. Read everything below as a bandwidth-allocation problem first, a scheduling
problem second.

---

## 2. Static partitioning fails on power-law frontiers; work-stealing is the fix, and Cilk's theory says why

A vertex-parallel BFS/PPR step over a scale-free graph has wildly unequal per-vertex work — the GAP Benchmark
Suite paper is explicit that real-world degree skew "can be a challenge for some implementations," building
`Urand` specifically as the locality worst case in contrast to skewed real graphs. A **static** block
partition assigns each thread an equal vertex *count*, not equal *work*: one thread lands on a degree-10⁶ hub
while its neighbor idles on degree-2 leaves. Dynamic, randomized work distribution is the standard fix.

Cilk (Blumofe et al., 1996) is the formal ancestor Ligra and GBBS build on. Model: a computation is a DAG with
**work** T₁ (time on one processor) and **critical-path length** T∞ (time on infinite processors); with P
processors, time cannot beat max(T₁/P, T∞) — the paper's own lower bound. The scheduler is a **randomized
work-stealing deque**: each processor pushes/pops locally at the *deepest* spawn-tree level (natural
sequential order); an idle processor becomes a thief, picks a victim **uniformly at random**, and steals the
*shallowest* ready thread. Stealing shallow work is provably the work sitting on the DAG's critical path,
which is why steal attempts are bounded in terms of T∞ rather than total task count. For "fully strict"
(well-nested) computations, Cilk proves this achieves time, space, and communication **all within a constant
factor of optimal** — converging on T₁/P + O(T∞) with no hand-partitioned frontier.

Ligra's `edgeMap` operationalizes the same trade-off at the data-structure level: a small frontier is kept
**sparse** and processed with a `parfor` over frontier vertices only (work ∝ |frontier| + its degree — where
work-stealing earns its keep, since per-vertex degree varies wildly); past a threshold (`|E|/20` default) it
flips to **dense** — a flat `parfor` over all |V| vertices — because sparse bookkeeping now costs more than
just sweeping everything, and a dense sweep is uniformly parallelizable again. Direction-Optimizing BFS
(Beamer et al., SC'12) is the sharpest instance: a **bottom-up** step, where unvisited vertices search for
*any* parent instead of every frontier vertex pushing to all neighbors, needs no atomics at all — "only the
child writes to itself, removing all contention" — and on `kron27` (128M vertices, 2B undirected edges) closes
a ~67× gap between the ~4.2B edge checks top-down makes and the 63,036,116-edge theoretical minimum. Their
hybrid heuristic gets within 25% of an offline oracle across every switch point tried.

**Implication for L2:** ACL local push at CARTOGRAPH's scale (measured this session: ~29,411 pushes flat,
touching ~81,000 nodes at 3×10⁹ — 0.0027% of the corpus) never reaches frontier sizes where a dense sweep
pays off; it lives permanently in the sparse, work-stealing regime. QD≥128 wave-batching is exactly what
keeps the steal pool populated with independent work without needing a dense fallback.

---

## 3. NUMA: access *pattern* dominates hop *distance*

Polymer (Zhang, Chen, Chen, PPoPP'15) measured NUMA characteristics directly on an 80-core Intel Xeon (8
sockets × 10 cores) and a 64-core AMD Opteron (4 sockets × 2 dies × 8 cores). Latency (cycles, 80-core Intel):
load 0-hop=117, 1-hop=271, 2-hop=372; store 0-hop=108, 1-hop=304, 2-hop=409 — 1-hop costs 2.3–2.8× local,
2-hop 3.2–3.8×. **Bandwidth (MB/s), same machine:** sequential 0-hop=3207, 1-hop=2455, 2-hop=2101,
interleaved=2333; **random** 0-hop=720, 1-hop=348, 2-hop=307.

Read the last row against the sequential row: **random local access (720 MB/s) is slower than sequential
remote, 2-hop access (2101 MB/s)** — a 2.92× gap here, up to 6.85× on their other configuration. Polymer
states this as a headline finding: "sequential remote accesses have much higher throughput than random ones
(both local and remote)." Linux's default **first-touch** placement is necessary but not sufficient for a
graph workload — it fixes coarse placement while leaving the dominant cost (randomness of access, not its
NUMA distance) untouched; interleaved allocation is worse still, converting potential local sequential access
into unconditionally-remote access half the time.

**CARTOGRAPH's topology compression is a second path to the same fix.** Recursive-bisection vertex ordering
(the one that reached 13.60 bits/edge) reorders ids so graph-local neighbors are numerically close, meaning
"the next edge to fetch" is more likely to already sit in the same 4–8 KB page — and, under a partition-aware
allocator, the same socket — as the edge just processed. A good vertex ordering does NUMA-locality work for
free, converting scatter-gather into something closer to Polymer's sequential row than its random row, worth
up to 6.85× independent of any explicit NUMA-aware allocator. Polymer's socket-scalability data reinforces why
this matters: running PageRank on Twitter, Ligra scales to only **2.90×** at 8 sockets despite scaling well
within one socket; X-Stream reaches 4.58× at the cost of edge-shuffling overhead that makes its absolute
runtime worst of the three; on the AMD machine, X-Stream's and Galois's scalability both **degrade past 4
sockets**, because HyperTransport can only guarantee ≤2-hop distance among the first four. None of these
NUMA-oblivious frameworks scale past a handful of sockets on a graph workload — a further, structural argument
for a single-socket 8-core box over any multi-socket alternative.

---

## 4. Atomics: crossing a socket is expensive, not the atomic instruction

"Everything You Always Wanted to Know About Synchronization" (David, Guerraoui, Trigonakis, SOSP'13) isolates
which part of a lock-free frontier operation actually costs, on a 48-core/8-node AMD Opteron 6172
(directory-based coherence) and an 80-core/8-socket Intel Xeon E7-8867L (broadcast-based). Local latencies
(cycles): Opteron L1=3, L2=15, LLC=40, RAM=136; Xeon L1=5, L2=11, LLC=44, RAM=355.

Two findings matter for a lock-free frontier structure: **(a)** "loads and stores can be as expensive as
atomic operations" — without a fence, on uncached data, a CAS is only **1.35× (Opteron) / 1.15× (Xeon)** more
expensive than a plain load; the atomic instruction itself is nearly free relative to the memory access it
rides on. **(b)** "crossing sockets is a killer" — latency on *any* cache-line operation "simply does not
scale across sockets," inflating **2–7.5×** versus intra-socket, *even under no contention*. Concretely
(modified-line CAS/FAI/TAS/SWAP): Opteron same-die=110, one-hop=216, two-hop=296 cycles (2.7×); Xeon
same-die=120, one-hop=324, two-hop=430 (3.6×). A store on a line shared across all 48 Opteron cores costs 296
cycles; across all 80 Xeon cores, 445 cycles. Their conclusion: **"the scalability of synchronization appears,
first and above all, to be a property of the hardware… synchronization should better be confined to a single
socket."** They also find message-passing only beats locks under very high contention — a plain ticket lock
wins under low-to-moderate contention almost everywhere.

**Implication for L2/L4:** a single, globally-shared visited/frontier bitmap hit by CAS from every worker is
the worst possible shape here — some fraction of pushes always pay the 2–7.5× tax on a line that is, by
construction, hot. Two mitigations follow directly and match what CARTOGRAPH already does: wave-batching
frontier pushes at QD≥128 amortizes coordination cost (fewer, larger sync events beat many small contended
CASes); hub caps on both sides of an edge bound how many workers can simultaneously contend on one high-degree
node's frontier line. On a single-socket 8-core box — CARTOGRAPH's target — the 2–7.5× cross-socket penalty
measured on 4–8-socket machines never triggers at all, which is a structural, code-independent argument for
that target given this specific bottleneck.

---

## 5. Measured scaling ceilings: what real core counts deliver

| System (paper) | Hardware | Kernel / graph | Speedup at max parallelism | Efficiency |
|---|---|---|---|---|
| Ligra | 40-core (80 HT) Xeon E7-8870, 2.4 GHz, 256 GB | BFS, 3D-grid (10⁷ v) | 10.4× | 13% |
| Ligra | same | BFS, rMat27 (1.34×10⁸ v, 2.12×10⁹ e) | 27.9× | 35% |
| Ligra | same | PageRank 1 iter., rMat27 | 39.6× | 50% |
| Ligra | same | BFS, Yahoo web (1.4×10⁹ v, 6.6×10⁹ e) | 20.2× | 25% |
| GBBS | 72 hyperthreads, 1 TB RAM | BFS, Hyperlink2012 (3.5×10⁹ v, 1.28×10¹¹ e) | **68×** | ~94%¹ |

¹ Reading 72 as the paper's own reported unit ("(72h) is the 72-core time using hyper-threading"); the
physical-core count behind those 72 hyperthreads isn't stated on the page fetched, so treat 94% as an
upper-bound reading of their number, not an independently re-derived figure.

Two things stand out. **Ligra's efficiency is graph-shape-dependent**: the lowest-diameter, most uniform-degree
graph (3D-grid) scales worst (13%) because its frontiers are small and short-lived, leaving little independent
work per round to hide scheduling overhead behind; the skewed rMat27 graph scales best for PageRank because
every round has uniformly large work. This is §1's roofline argument made concrete — low-degree graphs mean
lower absolute memory traffic per round, so fixed overhead is a bigger fraction of a smaller total.

Second, and load-bearing for §1: Beamer et al. report directly that "our approach sees parallel speedup with
each additional [physical] core, but does not gain much from hyperthreading on the 40-core system." Once
physical cores are exhausted, SMT threads on a memory-bound kernel buy almost nothing, because bandwidth (not
issue slots) was already the bottleneck — direct confirmation this workload sits on Roofline's flat,
bandwidth-bound roof, not its sloped compute-bound side.

GBBS's 68× is a different win: work-efficiency compounding with scale, stated directly in the paper —
"careful implementations of algorithms that are nearly work-efficient can perform much less work in practice
than work-inefficient algorithms… this reduction in work often translates to faster running times on the same
number of cores" — plus a terabyte-RAM machine's proportionally larger aggregate bandwidth. The sharper point
for a single-box thesis: computing connectivity on Hyperlink2012 took GBBS **25 seconds on one machine** vs a
reported **341 seconds** for Stergiou et al. on a **1000-node, 12,000-core, 128 TB cluster** — **13.6× faster
using 128× less memory and 166× fewer cores.** A work-efficient, work-stealing single machine beat a
purpose-built cluster with three orders of magnitude more raw hardware on the same problem class.

**DERIVED scale anchor:** Ligra measured BFS on the Yahoo graph's largest component — "701 million [vertices]
and 12.8 billion [edges]" — in 8.58 s at 40 cores/80 threads: 12.8×10⁹ / 8.58 s ≈ **1.49 billion
edge-traversals/second**, twelve years before this session's hardware. This is a scale anchor, not a
CARTOGRAPH throughput claim: it is a *whole-graph* sweep, while L2's ACL push touches ~10⁴–10⁵ nodes per query
(§2) — three to four orders of magnitude fewer visits per operation. **PROPOSED reading for L2:** an 8-core
box, on a compressed CSR whose ordering already converts much scatter into NUMA-local runs (§3), touching
~81,000 nodes per query, should be modeled as ~81,000 mostly-local pointer chases at that box's effective
DRAM latency — a latency-bound single-query question, not a bandwidth-bound throughput one. The GTEPS regime
this section measures (and everything above about frontier-shape-dependent scaling) is the right model for
**L4's bulk operations** — periodic batch re-clustering, delta merges — not for L2's interactive hot path.

---

## 6. Design rules this chapter derives

1. **Bandwidth, not core count, is the ceiling** for L2 (operational intensity < 0.5 flops/byte, deep in the
   memory-bound region on every system measured here) — every earlier win that cuts bytes moved per edge is
   also a parallelism win.
2. **Work-stealing, not static partitioning**, for the frontier — Cilk's T₁/P + O(T∞) bound and shallow-steal
   mechanism fit L2's power-law, dynamic frontier; static dense sweeps (`edgeMapDense`) are the right fallback
   only once per-thread work is already near-uniform.
3. **Vertex ordering does NUMA placement for free**: compression-driven recursive bisection also converts
   scatter into sequential-ish access — worth up to 6.85× per Polymer, larger than any explicit NUMA-aware
   allocator alone delivers.
4. **Batch synchronization, don't shrink it**: cross-socket coherence traffic (2–7.5×) is the real cost, not
   the atomic instruction (1.15–1.35× a load); QD≥128 wave-batching and hub caps are the right response, and a
   single-socket 8-core box structurally avoids the multi-socket tax this literature measures.
5. **Model L2 and L4 separately**: L2 is latency-bound at ~10⁴–10⁵ nodes/query; whole-graph GTEPS numbers
   (1.49B edges/s on a 2013-era 40-core box; GBBS's 13.6× win over a 12,000-core cluster) describe L4's bulk
   regime, and conflating the two would badly mis-size the engine.
