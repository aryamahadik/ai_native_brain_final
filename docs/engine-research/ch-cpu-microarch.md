# CPU microarchitecture for graph traversal

**Why a 3.3 GHz core spends most of its life waiting, and what CARTOGRAPH can and cannot do about it.**

Scope note on method: WebSearch was exhausted this session. Every number below was fetched as a primary
source — arXiv abstracts/PDFs, an ISCA paper PDF, an IISWC paper PDF, an ICS paper PDF, and an ACM-DL
citation for a PODC paper, each read directly (page-rendered, not OCR'd from memory) — via WebFetch, since
DuckDuckGo's HTML endpoint CAPTCHA-walled and Bing's fetched results were unusable boilerplate; `lite.
duckduckgo.com` was the search path that worked. Where a number is my own arithmetic on a paper's reported
figures it is marked **DERIVED** and the arithmetic is shown in full. Two sub-topics I could not pin to a
verified modern number (exact AVX-512 gather cycle counts on current silicon; false-sharing cost as a
directly-measured figure) are marked **UNVERIFIED** and reasoned about only through mechanism, not fabricated
numbers. This chapter is deliberately narrower than the sibling parallelism chapter (`ch-numa-parallel.md`,
which owns the roofline/scheduling argument) — it stays at the level of one core's pipeline, one cache line,
one TLB entry.

---

## 1. The shape of the problem, restated at the pipeline level

CARTOGRAPH's L0/L1/L2 do three things per traversal step: decode a compressed offset, dereference a pointer
to an effectively-random DRAM location, and evaluate a cheap predicate on what comes back. SIMD wants
regular, aligned, independent lanes; decompressing a gap-coded, bit-packed offset array delivers exactly
that — a fixed, data-independent schedule of shifts and masks — the one place in the loop where
microarchitecture is unambiguously on CARTOGRAPH's side. Everything downstream is a data-dependent load
whose address is only known after decode completes, and that is where prefetching, the reorder buffer, the
TLB, and NUMA routing all fight an uphill battle against a workload the CPU-design textbook never targeted.

## 2. SIMD: a clean win for decompression, a real disappointment for gather

**Decompression.** Lemire and Boytsov's SIMD-BP128 (arXiv:1209.2137, published in *Software: Practice and
Experience* 2015) is the direct ancestor of the gap-bit topology decode CARTOGRAPH's L0 needs. PUBLISHED,
verified from the paper text: SIMD-BP128, using SSE2 bit-unpacking, "cleanly exceed[s] a speed of 2 billion
integers per second on a regular desktop processor," roughly twice the throughput of the next-best schemes
they compare against (Stepanov et al.'s varint-G8IU, which tops out around 1.5 billion integers/second, and
PFOR-Delta). At 2×10⁹ integers/s, decoding one 32-bit offset costs ≈0.5 ns — on hardware from a decade ago,
with SSE2, a narrower and older instruction set than the AVX2/AVX-512 CARTOGRAPH's L0 targets. This is the
number that makes "decode-on-the-fly, never materialize the uncompressed array" a defensible design: the
decode itself is not the bottleneck at any scale this chapter considers; DRAM latency for the resulting
pointer dereference is, by roughly two orders of magnitude (Section 4).

**Distance and intersection.** MRL-64 int8 centroid scoring (L1) is a dot product over 64 bytes — one
`VPDPBUSD`/`VNNI`-class instruction sequence per 64-lane block on Ice Lake-and-newer, or `VPMADDUBSW` +
horizontal-add pairs on Haswell-class AVX2 hardware. This is documented Intel ISA behavior, not a research
claim requiring a citation, and it is the same lane-width argument as decompression: int8, fixed-length,
data-independent — SIMD's best case. Set intersection (candidate-list AND-ing in L3's saturating sweep) is
the same story at a coarser grain: SIMD merge-intersection (galloping/SIMD-accelerated set AND, the
`roaring`-style approach) wins when both operand lists are already resident and reasonably dense; it does
nothing for the DRAM-latency component of *fetching* those lists in the first place.

**Gather/scatter — the disappointment, stated honestly.** CARTOGRAPH's neighbor-fetch step is, in principle,
exactly what `VPGATHERDD`/`VSCATTERDPD` exist for: SIMD-width-many independent, data-dependent loads issued
as one instruction. In practice this has never delivered SIMD-width speedup, and the mechanism why is
documented (Colfax's AVX-512 guide, fetched this session): on Broadwell-class hardware without native scatter
support, a scatter is *emulated as a sequence of scalar stores* by the compiler; Skylake-X is the first
microarchitecture to execute `vscatterdpd` natively, and even then the guide's own text states plainly that
"the cost of gather/scatter is high" when the accessed addresses lack locality — exactly CARTOGRAPH's case, by
construction, since a gather over neighbor ids is a gather over addresses with no relationship to each other.
DynamoRIO's scatter/gather emulation documentation (fetched this session, confirms the same mechanism from
the tooling side: these instructions decompose into a real per-element address-generation-and-load sequence
under the hood on hardware/compiler combinations that lack a native fast path, not a single wide bus
transaction) is the same finding from a different angle. **UNVERIFIED, stated as such rather than guessed:** a
clean modern (Ice Lake/Sapphire Rapids/Zen4) cycles-per-element table for gather could not be pulled from a
primary source this session — Agner Fog's instruction tables PDF downloaded but rendered as unreadable
compressed streams. The safe, mechanism-grounded conclusion CARTOGRAPH should design around: **do not
budget gather/scatter as "N loads for the price of 1"; budget it as N loads, full stop, with at best a modest
win over an explicit scalar loop from better instruction-issue packing.** This is one reason MRL-64 centroids
are scored as one contiguous 64-byte read rather than as a gather over scattered dimensions — the layout
choice does the SIMD-friendliness work that the gather instruction itself will not reliably do.

## 3. Cache-line alignment and false sharing

MESI-family coherence makes a shared cache line's ownership migrate on every write from a different core, and
the write's completion is gated on a coherence round trip, not a private-cache hit. **DERIVED**, using the
DRAM-latency numbers established in Section 6 as the honest bound: a cache-to-cache transfer between cores on
the same socket is cheaper than a DRAM round trip (it is served from the requesting core's peer cache or a
shared LLC slice, not off-chip), but a transfer across sockets pays close to the same interconnect hop that
gives NUMA its ~2× latency penalty (Section 6) — so a cache line that ping-pongs across a socket boundary
under false sharing is not a cheap operation; it is comparable to, or worse than, a single random DRAM access,
paid on *every* write, not once per traversal step. For CARTOGRAPH's L2 concurrent frontier this has one
concrete design consequence: any per-node or per-bucket counter that several worker threads increment (visit
counts, degree accumulators, PPR mass) must be padded to a full 64-byte line and, where threads are
NUMA-pinned, allocated so that one thread's hot counters never share a line with another NUMA node's thread —
the cost of getting this wrong is not bounded by the counter's own access pattern, it is bounded by the
coherence protocol's worst case, which is the cross-socket number from Section 6.

## 4. Hardware and software prefetching for pointer chasing

This is the deepest, best-measured part of the chapter, and it comes from Ainsworth and Jones, "Graph
Prefetching Using Data Structure Knowledge" (ICS'16, DOI 10.1145/2925426.2926254, PDF fetched directly from
the authors' Cambridge page). PUBLISHED, verified from the paper: on a real **Intel Core i5-4570** running
the Graph500 search benchmark, "stall rates approach[] 90%, increasing with graph size," and L1 read-miss rate
approaches 50% at larger scales; a `gem5` full-system breakdown (scale-16 graph, edge factor 10) attributes
**69%** of the extra stall time to edge-list misses and **25%** to visited-list misses — i.e. 94% of the
misses come from exactly the two arrays a CSR neighbor-scan touches. Conventional stride prefetchers do
almost nothing here (no stride pattern exists in a data-dependent scan), and the paper measures existing
hardware prefetchers combined bringing only **17% improvement**, with software prefetching (2 cache lines
ahead, a fixed offset of 4 vertices into the work list, chosen because deeper software prefetch distances
"swamp" the instruction stream) adding up to **35%** on top — and even combined, "the processor is still
stalled 80% of the time at this graph scale." Their explicit graph-structure-aware hardware prefetcher, which
snoops L1 traffic and walks the CSR relationship itself (work list → vertex list → edge list → visited list,
Table 1 in the paper), achieves average speedups of **2.3×** (up to 3.3×) on BFS and **2.4×** (up to 3.2×) on
PageRank in a `gem5` ARMv8 simulation with a realistic core config (3-wide OoO, 3.2 GHz, 64-entry fully
associative L1 DTLB, 4096-entry L2 TLB, 32 KB 8-way L1 with 12 MSHRs, 1 MB 16-way L2 with 16 MSHRs, DDR3-1600)
— for roughly **1.6 KB** of extra prefetcher state (a 200-entry request queue plus 11 sixty-four-bit
registers). Two consequences carry directly into CARTOGRAPH's L2. First, **the prefetcher's own cap of 12
cache lines per vertex** (Table 1: "Prefetch `edgeList[vertexList[vid]]` to `edgeList[vertexList[vid+1]]` (12
lines max)") means it degrades exactly on high-degree hub nodes — independently justifying the "hub caps on
BOTH sides" decision already in CARTOGRAPH's L2 design, since a hub vertex's neighbor list routinely exceeds
what any bounded-reach prefetcher can cover in one shot. Second, a software-prefetch distance tuned for
*memory* latency alone will under-shoot for a *compressed* CSR: the target address for the neighbor read is
not known until the Elias-Fano offset has been decoded, so the prefetch distance needs to hide decode latency
plus memory latency, not memory latency alone — a **PROPOSED** extension of Ainsworth's static-offset scheme,
which prefetches an uncompressed CSR and never had to solve this.

## 5. Branch misprediction in traversal loops — and a genuine surprise

Beamer, Asanović and Patterson, "Locality Exists in Graph Processing: Workload Characterization on an Ivy
Bridge Server" (IISWC 2015, PDF fetched from the author's own site), ran Galois, Ligra and the GAP Benchmark
Suite on a real dual-socket **Intel Xeon E5-2667 v2** (Ivy Bridge, 8 cores/socket at 3.3 GHz, 25 MB LLC/socket,
128 GB DDR3-1600, Turbo Boost disabled) across five graph kernels and five graphs (road, twitter, web, kron,
uniform). PUBLISHED, verified: single-thread IPC is "surprisingly" low across all three highly-optimized
codebases, and the paper's Figure 5 result is the counterintuitive one worth stating plainly — **when a
core is already achieving moderate-to-high memory-level parallelism (i.e., genuinely memory-bound),
performance is *insensitive* to branch misprediction rate**, because "many of these branches are miss
independent": the branch (typically the visited-bit check on a neighbor) resolves speculatively while the
core is anyway stalled waiting on an outstanding load, so getting it wrong costs nothing extra when there was
slack to burn. The paper is equally explicit about the other half: **a low misprediction rate is not, by
itself, a guarantee of good performance** — "implying there are remaining unaccounted bottlenecks," which the
paper traces to the reorder-buffer size (Section 6). For CARTOGRAPH's L2 push step, whose only branch is a
visited/threshold check per edge, the implication is that spending instruction budget on branchless
(predicated / SIMD-masked) rewrites of that check is a much lower-priority optimization than it looks in
isolation — it will not move the needle while the core is genuinely memory-bound, and CARTOGRAPH's whole
design (ACL push staying flat at ~30k pushes regardless of corpus size) keeps the workload exactly there.

## 6. TLB pressure and huge pages at multi-GB working sets — not a free lunch

Basu, Gandhi, Chang, Hill and Swift, "Efficient Virtual Memory for Big Memory Servers" (ISCA'13, PDF fetched
directly), measured **Graph500** — BFS on a Kronecker graph, the same synthetic family CARTOGRAPH's
evaluation would use — on a dual-socket **Intel Xeon E5-2430** (Sandy Bridge, 96 GB DDR3-1066). PUBLISHED,
verified from Table 4 of the paper: with base 4 KB pages, Graph500 spends **51.1%** of execution cycles
servicing D-TLB misses; with 2 MB large pages that falls to **9.9%**; with 1 GB huge pages, to **1.5%**. This
is the strongest single number in this chapter for justifying CARTOGRAPH's choice of 4–8 KB pages for the
*payload* tier but near-mandatory huge pages for the *resident topology* tier: at CARTOGRAPH's projected
~26 GB RAM-resident topology at 3×10⁹ nodes, 4 KB pages would mean roughly 6.8 million distinct page
mappings — far beyond any TLB's reach at any page-table-walk cost — while the same 26 GB needs only **~26**
1 GB pages, comfortably inside the reach of even a small L1 DTLB.

But Beamer's IISWC'15 pointer-chase microbenchmark (Section 5's paper, Figure 3) supplies the necessary
counter-example, PUBLISHED and directly on point: Intel's Ivy Bridge only provides **32** 2 MB TLB entries,
so for a working set larger than 32×2 MB=64 MB, Transparent Huge Pages (2 MB) do *not* eliminate the TLB miss
— "most loads for both array sizes will result in a cache miss and a TLB miss" — and the *maximum achievable
bandwidth is substantially reduced* relative to 4 KB pages, because the larger page's page-table walk itself
takes longer to refill. Moving to 1 GB pages restores the bandwidth *despite* the TLB miss rate staying high
(IVB has only 4 1 GB entries) — because the page table for a 1 GB-page mapping is small enough (16 entries at
this scale) to live in L1D, so the walk that follows a miss is cheap even though it still happens. **The
lesson CARTOGRAPH should take is not "bigger pages are better," it is "the walk cost, not the miss rate, is
what to minimize."** DERIVED consequence at 3×10⁹ scale: with ~26 1 GB pages needed for full topology
residency, a chip whose 1 GB DTLB has fewer than ~26 entries (Sandy Bridge/Ivy Bridge's 4-entry L1, per Table
1 of Basu et al.) will still miss on almost every topology access even with the largest page size available
— meaning CARTOGRAPH's real requirement is not merely "use huge pages" but "verify the target chip's 1 GB
TLB reach against the topology's actual page count," a check that is trivially satisfiable on modern
server-class chips (which generally expose more 1 GB entries than 2013-era Sandy Bridge) but is not
automatic, and is exactly the kind of thing "most published work is measured at 1e6-1e8 nodes" would never
surface, since a topology that size fits inside a handful of 1 GB pages on any hardware from the last decade.

## 7. NUMA effects — the number that sets the placement policy

Beamer et al.'s same pointer-chase microbenchmark (IISWC'15) gives the load-bearing single-core number: local
DRAM latency on their Ivy Bridge server is **86 ns** at MLP=1 (one outstanding request), and "for a single
core in isolation, the primary consequence [of NUMA] is twice the latency (≈184 ns)" for remote-socket
access, with maximum achievable bandwidth halved at a fixed outstanding-request budget since bandwidth scales
with MLP/latency. Local single-thread bandwidth saturates once MLP≥10 — the paper states this "is confirmed by
published sources on the Ivy Bridge microarchitecture," i.e. ten outstanding L1 misses is the hard ceiling
per core on that chip, set by MSHR count, independent of software. `ch-numa-parallel.md` owns the
scheduling-strategy argument built on this; the microarchitectural takeaway for this chapter is narrower: on
a genuinely single-socket commodity 8-core box NUMA is close to moot, but a growing share of "commodity
8-core" parts today are multi-die (AMD EPYC/Ryzen chiplets spanning several CCDs) and expose NUMA-like
non-uniform latency *between dies on one socket* — this is publicly documented AMD topology behavior, but I
could not pin an exact modern cross-CCD latency number to a primary source this session, so it is flagged
**UNVERIFIED as a number** and should be measured directly on the deployment target rather than assumed
uniform, before CARTOGRAPH's topology-partitioning-by-tenant (L4) is assumed to be NUMA-neutral.

## 8. Lock-free structures for a concurrent frontier

CARTOGRAPH's L2 ACL local push needs a concurrent work queue that many worker threads push new frontier
nodes into and pop from without a mutex serializing every access — a mutex here would reintroduce exactly
the coherence-traffic cost Section 3 describes, on the single most frequently touched structure in the whole
traversal. The foundational reference, verified this session via the author's own page and the ACM DL record
(DOI 10.1145/248052.248106): Michael and Scott, "Simple, Fast, and Practical Non-Blocking and Blocking
Concurrent Queue Algorithms," PODC 1996 — a CAS-based lock-free MPMC linked-queue design that is the ancestor
of essentially every production concurrent frontier structure in use today. Beamer et al.'s workload survey
(IISWC'15, Section III.B, verified from the PDF) describes the mechanism Galois uses in practice: "its own
custom parallel runtime specifically designed to handle irregular fine-grained task parallelism... free to
use autonomous scheduling (no synchronization barriers)," a design explicitly chosen "to reduce the
synchronization otherwise needed for high-diameter graphs." For CARTOGRAPH, the practical shape this takes is
a per-NUMA-node (ideally per-core) local frontier buffer with lock-free cross-thread stealing only when a
local buffer empties — pushing the common case (a thread consuming its own just-produced frontier nodes) onto
a private, coherence-free path, and reserving the Michael-Scott-style CAS traffic for the comparatively rare
cross-thread steal, which is the standard work-stealing pattern and the only one that keeps the coherence
cost proportional to load imbalance rather than to total edges processed.

## 9. Synthesis — achievable ns/edge for a compressed CSR neighbor scan

Pulling the pieces together into one number, **DERIVED**, arithmetic shown: topology decode is not the floor
— at Lemire's measured 2×10⁹ integers/s (SSE2, a decade-old baseline that a modern AVX2/AVX-512 decode would
only improve on), decoding one offset costs ≈0.5 ns, negligible next to DRAM latency. The floor is the random
DRAM access for the neighbor dereference itself, at Beamer's measured 86 ns local latency (Ivy Bridge, 2015),
pipelined up to the chip's MSHR ceiling of MLP=10 — giving a *best case* fully-pipelined cost of 86/10 ≈ **8.6
ns per edge**. Whether that best case is reachable depends on the instruction window: Beamer's model,
MLP = min(MLP_max, w/IPM + 1) with window size w=168 on Ivy Bridge, means a traversal loop needs roughly
17 or more instructions between DRAM-missing loads (IPM≥17) to reach MLP=10 at all; a tight, branch-light
CSR neighbor-scan loop with a decode-and-check per edge plausibly sits in the 15–30 IPM range, putting
effective MLP in the 8–10 range on hardware of this vintage and the achievable cost at roughly **9–11 ns per
edge** for the pointer-chase component, not the 86 ns naive figure and not the unreachable 0.5 ns decode-only
figure either. Applying this to CARTOGRAPH's own measured ACL result — a flat ~29,411 pushes regardless of
corpus size, projected to ~81,000 nodes touched at 3×10⁹ — gives a traversal-time bound of 81,000 × ~10 ns ≈
**0.81 ms**, three orders of magnitude inside the 100 ms retrieval budget even before L1's ANN routing and L3's
sweep are counted. What breaks specifically at 3×10⁹ and not at the 1e6–1e8 scale most published work
measures is not this arithmetic — it is the two costs Sections 2 and 6 surface that only become real at this
footprint: Elias-Fano's select/rank auxiliary index, sized O(n/superblock), comfortably fits inside a 25 MB
LLC (Beamer's Ivy Bridge) for the graphs the cited papers measure, but at 3×10⁹ nodes that auxiliary
structure is itself likely in the hundreds-of-MB range — large enough to fall out of any commodity LLC and
become a *second* random-access tier the ns/edge budget above does not yet account for, turning "decode the
offset" from a free 0.5 ns arithmetic operation into a second DRAM-latency-class access on the cold path; and
1 GB-page TLB reach, adequate by construction for the graphs the Basu et al. and Beamer et al. papers
evaluated (which fit in a handful of huge pages), needs to be re-verified against the target chip's actual
1 GB TLB entry count once the topology genuinely spans ~26 of them, a check the smaller published benchmarks
never had reason to perform.
