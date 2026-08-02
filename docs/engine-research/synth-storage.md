# Synthesis: The Storage Engine

*Scope: the L0/L4 artifact format, the reader that walks it, and the maintenance loop that
republishes it. Sources: the storage-internals, semi-external, learned-index, streaming-ingest and
rust-engineering readers, adjudicated against the CPU-microarchitecture, performance-model, cost,
prefetch-locality, failure-mode, security and distributed readers where they collide.*

---

## 1. Three different topology footprints are in circulation, and only one of them is measured

The most consequential disagreement in the reader set is not about a technique. It is that the
resident-topology footprint at 3×10⁹ nodes appears as **15.45 GB** (performance-model reader,
derived), **26 GB** (architecture summary, repeated by the security reader), and **28.4 GB** (cost
reader). A 1.8× spread on the single number that decides whether the system fits the 24 GB floor of
the stated hardware envelope is not a rounding difference — it decides the product.

Only the first is derived from anything we measured. Rebuilding it from our own numbers, with the
Elias-Fano and MPH constants made explicit (DERIVED):

| component | rate | count | GB |
|---|---|---|---|
| adjacency, gap-coded, hubs-first + community order | 13.60 bits/edge (ours, measured) | 8.28×10⁹ edges | 14.08 |
| Elias-Fano offsets, `2 + ⌈log₂(u/n)⌉` = 2 + 1.465 = 3.465 bits | 3.465 bits/node | 3×10⁹ | 1.30 |
| EF select-1 auxiliary (~12.5% of a 2n-bit upper bitvector) | ~0.43 bits/node | 3×10⁹ | 0.16 |
| minimal perfect hash (BBHash, 3.7 bits/key, Limasset et al., SEA 2017) | 3.7 bits/node | 3×10⁹ | 1.39 |
| **L0 resident total** | | | **16.93** |
| L1 MRL-64 int8 centroid pyramid (given) | | | 1.80 |
| **RAM-resident total** | | | **18.73** |

Two cross-checks confirm the internal consistency of the inputs. First, EF at 3.465 bits/offset is
3.465 / 2.76 = **1.256 bits/edge**, and a 32-bit naive offset array is 32 / 2.76 = 11.59 bits/edge;
the difference is **10.33 bits/edge**, reproducing our measured "Elias-Fano removes 10.3 bits/edge"
exactly. Second, 11.59 / (11.59 + 13.60) = **46.0%**, reproducing the measured "44.6% of topology
cost is the offset array" to within a point. The measurement set is coherent; the 26 GB and 28.4 GB
figures are not traceable to it and should be treated as unsourced budget placeholders.

**Adjudication: the resident tier is ~18.7 GB, not 26–28 GB.** This matters because it changes the
answer to a question the storage-internals reader left open ("at the 24 GB floor, topology may leave
too little room for any payload cache to matter"). It does not: ~5.3 GB remains, which is ~1.3
million 4 KB payload pages. CLOCK-Pro's measured advantage over CLOCK was reported at 100–1000
blocks; at 1.3M pages we are in an entirely different regime and the reader's worry is misplaced.
The genuine risk at the 24 GB floor is not cache starvation — it is that the *headroom is only 28%*,
and the 2026 DRAM price shock (55–120% QoQ, cost reader) makes buying past it expensive.

There is one honest ambiguity I cannot resolve from the inputs: whether our 13.60 bits/edge already
includes or excludes the EF offset term. If inclusive, the total is 15.45 GB (matching the
performance-model reader's 5.15 bytes/node); if exclusive, 16.93 GB. Both fit; the difference is 1.5
GB. **Measure and label this before it propagates further** — it has already produced three
different capacity models.

## 2. Elias-Fano's auxiliary index becomes a second memory tier, and nobody has had to notice

The CPU-microarchitecture reader flagged, as a PROPOSED extrapolation, that EF's select/rank
auxiliary structure at 3×10⁹ would exceed any commodity LLC. The arithmetic above confirms it
(DERIVED): the upper bitvector is ~2n = 6×10⁹ bits = 750 MB, and a select-1 hint structure at
12.5% is **~160 MB** — against a 25–96 MB LLC on commodity silicon. The published EF literature is
measured at 10⁶–10⁸ elements, where the auxiliary index fits in cache and select is genuinely free
arithmetic. At our scale it is a second dependent DRAM access on every neighbour-list lookup.

Cost this against the ACL push, which our own measurement puts at ~81,000 nodes touched at 3×10⁹.
Fully serialised, 81,000 × 2 dependent accesses × 86 ns local DRAM (Beamer et al., IISWC'15) =
**13.9 ms** — a seventh of the entire 100 ms budget spent decoding offsets. At Beamer's measured
memory-level-parallelism saturation point (MLP ≥ 10), the same work is **~1.4 ms**.

**This is the sharpest engineering constraint the chapter produces: EF select must be issued in
batches with ≥10 independent lookups in flight, never as a one-at-a-time step inside a pointer
chase.** The L2 wave-batched frontier design already has the right shape for this; the requirement
is that the *offset decode* participates in the wave, not just the payload fetch. A naïve
`neighbours(v)` API that decodes one node's offsets per call structurally cannot reach MLP 10 and
will pay the 13.9 ms.

## 3. Degree-folding does not compound with Elias-Fano the way the frontier scan hoped

The frontier-scan reader proposed stacking GraphCSR-style same-degree offset folding (">90% memory
savings vs standard CSR", snippet-only, unverified) on top of EF, on the theory that folding cuts
offset *count* while EF cuts cost *per* offset. The arithmetic says they largely do not compound
(DERIVED). EF at 3.465 bits/offset is already a **94.6% reduction against a 64-bit baseline** and
**89.2% against 32-bit** — which is almost certainly the baseline GraphCSR's ">90%" is quoted
against. Both techniques are cashing the same cheque.

What bounds the residual headroom is the entropy of the degree sequence, since the offset array's
gaps *are* the degrees. At mean degree 2.76 with a heavy tail, that entropy is roughly 2–2.5 bits,
leaving at most ~1–1.5 bits/offset of theoretical headroom, i.e. **≤560 MB at 3×10⁹** — 3% of the
resident tier. Worth a cheap experiment; not worth a format change, and emphatically not the ">90%"
the snippet implies.

The learned-index reader's verdict is the stronger and better-supported one and should stand: a
PGM/LeCo-style learned offset compressor is provably worse than EF by >2× at its own best worst-case
operating point (7.9 bits/element vs 3.465), and the gap is structural because the residual-bit floor
`log₂(2ε)` is set by ε alone, not by n. **Keep Elias-Fano. Do not build a learned offset index.**

## 4. The payload extent map should not exist

There is a structure nobody costed: the map from node ordinal to the payload record's byte offset on
NVMe. Encoded, it is a monotone sequence of 3×10⁹ values over a 1.2×10¹³-byte universe; Elias-Fano
gives `2 + log₂(4096)` = **14 bits/node = 5.25 GB**. That is a third of the resident tier for a
lookup table.

**PROPOSED: make it arithmetic instead of stored.** Pad every node's primary payload record to
exactly one 4 KB sector, so `offset = ordinal × 4096` and the map costs zero bits and zero memory
accesses. This composes exactly with the L1 decision to co-locate the full-precision vector in the
same sector: 768 × f32 = 3,072 bytes of vector plus ~1,024 bytes of record metadata is precisely one
4 KB sector. Total payload = 3×10⁹ × 4 KB = **12.29 TB** — which fits on a *single* 15.36 TB
enterprise NVMe drive at the cost reader's quoted $8,400.

This creates a real tension with the storage-internals reader's recommendation to adopt Umbra-style
variable page-size classes, since size classes destroy the arithmetic map. **Adjudication: fixed
4 KB for the primary record (already forced by the co-located vector), size classes only in an
overflow region for the minority of nodes whose payload exceeds 4 KB, with an explicit — and
therefore small — extent table for that region alone.**

## 5. mmap is right for L0 and wrong for L3, and the literature only looks contradictory

Two established facts appear to conflict: "mmap collapses under eviction" (CIDR'22) versus the
distributed reader's LDBC-audited result that GraphScope Flex served SF1000 (~2.9×10⁹ vertices,
~208×10⁹ edges) from one 512 GB machine "using file-to-memory mapping rather than forced full
residency."

They do not conflict once *resident* is separated from *evictable*. CIDR'22's critique is of mmap as
a **buffer manager**: no control over eviction order, TLB shootdowns, single-threaded fault paths,
no asynchronous I/O. CARTOGRAPH's L0 is never evicted — it is budgeted resident, and should be
`MAP_POPULATE`-ed and `mlock`-ed at open. Under those conditions mmap is merely a convenient way to
obtain a pointer to a file and none of the CIDR objections bind. The payload tier is where eviction
actually happens, and it must **not** be mmap: it must be explicit io_uring reads into a managed
buffer pool, which is exactly what LeanStore, Umbra and CIDR'22 all independently argue.

**Two mechanisms, one file format, and conflating them is the documented failure mode.**

The queue-depth arithmetic makes the payload half nearly free (DERIVED, from the established io_uring
figures): at ~60 payload touches per query and QD ≥ 128 (1.5M IOPS), the pack's reads cost ~40 µs of
device time; issued synchronously at 10k IOPS they cost **6 ms**. The MQSSD result reinforces this —
the random-vs-sequential penalty falls from 38–57× at k=1 to 5.0–7.8× at k=128. **The drive is not
what makes payload-on-NVMe viable; the submission batch is.** Both the offset decode (§2) and the
payload fetch depend on the same discipline: issue wide, never chase.

## 6. What survives of LeanStore/Umbra when the artifact is immutable

The storage-internals reader recommends pointer swizzling for "every L0↔L3 cross-layer reference."
That is the wrong tier. Swizzling exists to remove a hash-table page-translation lookup from the hot
path; L0 has no page table to remove, because the ordinal *is* the address (base + arithmetic, per
§4). Swizzling is right for the **payload buffer pool**, where a cached record genuinely needs a
resident-or-not decision on every touch, and its tagged-64-bit-swip mechanism (one conditional on a
guaranteed-zero low bit) is the correct implementation there.

Similarly, Umbra's versioned latches are the right primitive for the **delta level** and the buffer
pool, and are unnecessary for L0 reads, which take no latch at all against an immutable mapping.

Umbra's own economic argument — 2 TB DRAM ≈ $20,000 vs 2 TB NVMe ≈ $500, a factor of 40 — still
holds in 2026 at **18–33×** (cost reader: cloud $4.85 vs $0.27/GB-month = 18.0×; raw components
$17.6 vs $0.547/GB = 32.2×). The cost reader's own COGS split lands in the same place from the other
direction: NVMe payload rent is **96%** of the infra bill ($3,240 of $3,378/month) while the resident
topology is 4%. The architecture's tier split is economically forced, and future cost optimisation
belongs on payload compression, not on shaving the already-4% RAM line.

Two smaller re-rankings against the storage-internals reader:

**Ribbon filters are correct but immaterial, and the position they were proposed for is the wrong
one.** At a 50M-entry delta, Ribbon saves ~19 MB over Bloom — 0.4% of free RAM. More importantly, a
probabilistic filter exists to avoid a *disk* probe, and a delta index sized to 1–3% of base
(30–90M nodes ≈ 0.5–1.5 GB) is RAM-resident anyway, so the filter saves one DRAM access by spending
one DRAM access. **PROPOSED replacement: a roaring-compressed tombstone/override bitmap over the base
ordinal space.** One bit per node is 375 MB uncompressed — larger than a Ribbon filter — but it is
*ordinal-addressed*, so under the recursive-bisection community ordering an ACL push's 81,000 touches
concentrate into a few hundred KB of bitmap that stays LLC-resident for the whole query, whereas any
hash-based filter is random-access by construction. This also happens to be what the failure-mode
reader independently arrived at for deletion compliance. **Adopt the bitmap; drop both Bloom and
Ribbon from this position.**

**Bε-trees and cache-oblivious layouts are correctly rejected** (in-place mutable node pages conflict
with epoch-CoW; Eytzinger already beat vEB on a structurally similar problem in a sibling chapter).

## 7. Huge pages are the largest single constant-factor lever, and the vertex ordering pays for them

At 4 KB pages, a 16.9 GB resident topology is 4.4 million pages against a 4096-entry L2 DTLB — 0.09%
coverage. Basu et al. (ISCA'13, Xeon E5-2430) measured Graph500 spending **51.1% of cycles in D-TLB
misses at 4 KB, 9.9% at 2 MB, and 1.5% at 1 GB**. Applied to L2, that is close to a **2× swing on the
traversal stage** — larger than any compression or ordering effect at query time.

The complication the CPU reader raised is real: Ivy Bridge exposed only **4** 1 GB L1-TLB entries,
and 2 MB pages can *reduce* achievable bandwidth for large working sets (Beamer et al., IISWC'15,
Fig. 3). But this is precisely where the compression work pays a second dividend nobody claimed:
under hubs-first + community ordering, an ACL push's touches concentrate in a handful of communities,
which are contiguous in ordinal space, which means contiguous in the mapping — so a 4-entry 1 GB TLB
covering 4 GB of a 17 GB artifact may well suffice. **The recursive-bisection ordering is doing
triple duty: gap compression (4.4 bits/edge, measured), TLB reach (this section), and sequential
locality that the NUMA reader shows is worth 2.92–6.85× on bandwidth.** Verify the target chip's
1 GB DTLB entry count before assuming it; do not assume 2 MB is a safe middle.

## 8. Ingest: LIRE over StreamingMerge, and the assumption both share

The streaming-ingest reader's adjudication is decisive and I endorse it without qualification.
FreshDiskANN's own §5.4 states its Delete and Patch phases are full O(|P|) sequential scans
independent of change-set size; scaling its measured 1,800 inserts/s (800M points, 96 threads) to
3×10⁹ on ~8 cores collapses sustained ingest to an estimated **~100/s** (~18×, DERIVED). SPFresh's
LIRE has no O(|P|) term: 0.4% of inserts trigger rebalancing, each evaluating ~5,094 candidates of
which ~79 move, for ~20 distance evaluations per insert amortised.

What both readers missed is that **LIRE's O(1) claim and the storage reader's "segment compaction is
bounded by one segment regardless of N" claim have the same hidden assumption, and the same
adversary.** Both are measured under approximately uniform insert distributions. CARTOGRAPH's ingest
is bursty and entity-clustered *by construction* — a Slack incident thread, one integration's sync,
one scrape — so new points concentrate in a small number of leaf partitions and a small number of
segments, which then split and re-split, and the amortised constant is exactly what stops being
constant. The storage reader flagged this as "the one place the whole 'merge cost never depends on N'
argument could quietly fail"; it fails identically for LIRE. **Measure the per-merge segment
touch-count and the per-insert partition-split rate on real clustered ingest before trusting either
O(1).** This is a one-instrumentation-pass measurement, not a research problem.

Incremental HNSW is rejected on three independent grounds: the ~150× RAM overshoot, the measured
recall drift (97%→85% over 20 delete cycles), and the irreversible unreachable-points failure (3–4%
of a dataset permanently lost after 3,000 update cycles).

## 9. One epoch is one ordinal universe

The streaming reader asked whether the topology delta (read-amplification-bounded, a query-time
union suffices) and the vector delta (write-amplification-bounded, new points must be bidirectionally
wired for navigability) can share one physical delta structure. **Answer: share the write path, the
epoch, the fsync barrier and the merge scheduler; do not share the merge algorithm.**

The constraint that forces this is one the failure-mode reader supplies without connecting it: a
minimal perfect hash is built over a *static key set*. The MPH therefore *defines* the ordinal
universe, and every structure keyed by ordinal — adjacency, EF offsets, centroid postings, payload
sectors, the tombstone bitmap — is only meaningful relative to one MPH generation. If topology and
vectors merged on independent cadences, a republished topology base would reference ordinals the
vector base does not have. **Publication must be atomic over the whole set: one epoch = one MPH =
one ordinal universe = one `rename(2)`.** The delta level carries its own separate, small, non-MPH
lookup (a plain hash map), because appending past an MPH's built-for cardinality forces a rebuild,
not an insert.

The good news, and it is a published number that de-risks the whole scheme: BBHash builds an MPH
over **10¹⁰ keys in under 7 minutes on 8 threads and 5 GB of RAM** (Limasset et al., SEA 2017). At
3×10⁹ keys that is roughly 2 minutes. **The MPH is the cheapest part of the rebuild by three orders
of magnitude** — recursive bisection is projected at ~92 machine-hours (graph-theory reader),
BiMLogA at 78–600 machine-hours extrapolated to our sparsity (prefetch reader), and DiskANN's own
800M/96-thread rebuild at 83,140 s extrapolates to 30–42 h on more cores than we have. Do not
optimise the hash; the ordering pass and the vector index are the entire cost.

That cost fixes the maintenance cadence at **weekly, not daily or on-demand** — and the security
reader shows that cadence is therefore not merely operational but a **compliance SLA**, because
crypto-shredded records are only physically gone at the next base rebuild. The tombstone bitmap of
§6 is what covers the interval.

## 10. The reader, in Rust

The rust reader's headline is the correct one and is the single largest implementation risk: at
81,000 nodes touched per query, a per-node PyO3 crossing costs between ~5 ms (60 ns/call) and
**~1.8 s** (the 22,350 ns worst case reported in PyO3 #3787) — the entire budget spent on the
boundary. **Exactly one FFI crossing per query, carrying an Arrow C Data Interface descriptor for
the finished L3 pack.** The pack is ~60 records × 2–8 KB = 120–480 KB, so a descriptor rather than a
copy is straightforward.

The format is two-tier by necessity: rkyv (1.24–1.4 ns/field access, vs FlatBuffers 2.49–2.98 ns and
Cap'n Proto 105.4 ns) governs the manifest, the tenant directory and the fixed-layout record
envelope; a hand-written succinct reader owns the gap-coded adjacency and EF offsets, because no
serialization library zero-copies a custom bitstream. `bytecheck` validation runs once at artifact
open, not per query — but the failure-mode reader's Lucene postmortem argues for **checksum
re-validation on load of every segment, not only on write**, since the best-documented real
corruption was a concurrency race invisible to serving queries and caught only offline.

Two live RustSec advisories (RUSTSEC-2026-0186 on `memmap2` offset/len under-validation reachable
through `madvise`/`msync`; RUSTSEC-2025-0132 on an unsound `Send`/`Sync`) make the epoch/generation
reclamation scheme mandatory rather than stylistic: never truncate or overwrite a file a live query
still maps. Publish a new epoch as a new file, flip an atomic pointer, and unmap the old generation
only when the last query holding it retires.

On the runtime: prefer a thin hand-written wrapper over the raw `io_uring` crate's fixed-buffer /
registered-file API. `tokio-uring` is community-assessed as unmaintained, and glommio/monoio have no
head-to-head number against our narrow access shape (batched fixed-buffer reads at QD ≥ 128 against
one resident mapping). This is a supply-chain argument, not a performance one, and should be revisited
if a benchmark appears. SIMD dispatch should use `pulp` (runtime CPU dispatch) rather than
`std::simd` (nightly-only) because "commodity 8-core box" fixes no vector width.

## 11. What breaks at 3×10⁹ and nowhere below it

1. **Every 32-bit ordinal.** 3×10⁹ > INT32_MAX and 8.28×10⁹ edges > 2³². Confirmed independently by
   cuGraph's 2×10⁹-edge ceiling, PipeANN/GustANN's hard <2×10⁹-vector cap, and GitHub's 2021 9-hour
   INT32-overflow outage. This is a correctness bug class, not a compression choice.
2. **The EF select auxiliary index (~160 MB) exits the LLC.** Published EF is measured at 10⁶–10⁸
   where it does not. Mitigation: batch to MLP ≥ 10 (§2).
3. **TLB reach.** 4.4M pages against a 4096-entry L2 DTLB; ~2× on the traversal stage (§7).
4. **The payload extent map**, at 14 bits/node = 5.25 GB, unless made arithmetic (§4).
5. **Any FreshDiskANN-shaped merge**, at ~100 inserts/s (§8).
6. **The base rebuild**, at 30–92+ machine-hours, which makes republication a scheduled event and
   therefore makes deletion a scheduled compliance obligation (§9).
7. **mmap-as-buffer-manager**, but only if L0 is allowed to be evictable — which it must not be (§5).

## 12. Kill criteria and the next four measurements

- **Label whether 13.60 bits/edge includes EF offsets.** One line of provenance; three capacity
  models currently disagree by 1.8× downstream of it (§1).
- **Microbenchmark EF select at 3×10⁹ under batched vs serialised issue.** The 1.4 ms / 13.9 ms
  spread is the difference between a design and a defect (§2). Nobody has published this; it is a
  genuine candidate contribution.
- **Instrument per-merge segment touch-count and per-insert partition-split rate under real
  entity-clustered ingest.** Both the LIRE and segment-compaction O(1) claims fail here or they do
  not, and this is the only way to find out (§8).
- **Verify the target chip's 1 GB DTLB entry count.** If it is 4, verify that community-ordered
  working sets actually fit in 4 GB of 1 GB pages; if not, the 2× is unavailable and the L2 latency
  budget needs rewriting (§7).

Two things this chapter recommends *against* building, on evidence: a learned/PGM offset index
(provably >2× worse than EF, structurally, §3), and a probabilistic delta-existence filter (the
position is better served by an ordinal-addressed roaring bitmap, §6).
