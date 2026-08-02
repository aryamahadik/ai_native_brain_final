# Systems Engineering Practice for the Artifact Reader

## Why this chapter is not optional

Every other chapter in this dissertation argues about *algorithms*. This chapter
argues about *constant factors* — and at CARTOGRAPH's target (sub-100 ms retrieval
over a 3-billion-node artifact on an 8-core box), the constant factor is the whole
budget. The L2 local-push traversal is already measured (DERIVED, from our own
session) to touch on the order of 81,000 nodes at 3e9 scale — 0.0027% of the corpus.
That is only a win if *touching a node* costs nanoseconds, not microseconds. Get the
reader's engineering wrong — one stray heap allocation per edge, one Python object per
node, one `unsafe` block that silently invites undefined behavior on a corrupted page
— and the algorithmic win evaporates into noise. This chapter is the difference
between an algorithm that is fast on paper and a reader that is fast on the wire.

## 1. Zero-copy deserialization: what it buys, and what it can't

"Zero-copy" bundles two different guarantees, and CARTOGRAPH needs both from
different parts of the stack.

**The evidence.** The most-cited independent Rust serialization benchmark is
djkoloski's `rust_serialization_benchmark` (PUBLISHED; AMD EPYC 7763, 4 online CPUs,
`rustc 1.99.0-nightly`, Criterion). On the `log` dataset, serialize times: bitcode
137.9 µs, rkyv 248.1 µs, capnp 598.6 µs, prost (protobuf) 956.3 µs, flatbuffers
1.03 ms. On `mesh`, *access* (field-read) times: rkyv 1.24 ns, flatbuffers 2.49 ns,
capnp 105.4 ns. A companion write-up (PUBLISHED, hardware unstated) is consistent
across three datasets: rkyv access 1.3–1.4 ns everywhere, flatbuffers 2.5–3.0 ns,
against rkyv's own full *deserialize* at 3.25 ms on `log` — access is roughly six
orders of magnitude cheaper than full decode, which is exactly the property a
random-access reader touching 0.003% of a multi-billion-node artifact needs.

The Cap'n Proto number (105 ns, ~85× slower than rkyv/flatbuffers on the same
access pattern) contradicts its own "zero-copy" marketing, and the mechanism is
architectural: Cap'n Proto's `MessageBuilder` uses a multi-segment arena with
word-level indirection and runtime bounds/pointer-tag checks on every traversal, to
support incremental, streaming, growing messages. rkyv and FlatBuffers use one flat,
pre-sized buffer with offsets baked in at serialize time. That is the real trade
CARTOGRAPH makes choosing rkyv-shaped access for L0/L1: give up mid-construction
growth (fine — the artifact is built once, offline, then frozen) for pointer-chase-free
reads on a hot path executed billions of times.

**What rkyv cannot do for us.** rkyv's derive macros produce a fixed archived layout
for ordinary structs. Our L0 topology is not that — it's an Elias-Fano-coded bitstream
with a gap-coded adjacency list, a hand-designed succinct structure chosen because it
saves ~10.3 bits/edge over the offset array (our own DERIVED result). No derive path
covers "a bitstream you interpret with popcount and PDEP/PEXT." The honest
architecture is two-tier: rkyv governs the **envelope** (manifest, node records,
MRL-64 int8 centroid table, perfect-hash metadata), while the compressed CSR body is
raw bytes behind a **hand-rolled reader** we own outright, because no serialization
library ships a succinct-bitvector codec.

**The trust boundary.** Reading arbitrary mmap'd bytes as a typed reference is
`unsafe`. rkyv's answer is `bytecheck` — an optional validation pass (`rkyv::access`
vs. unchecked `rkyv::access_unchecked`) that walks the archive once, checking every
relative pointer stays in-bounds, aligned, with room for its target, against
"recursion attacks and memory sharing violations" (PUBLISHED, rkyv's own docs). We
could not locate an independently measured overhead figure in this pass (UNVERIFIED
— must be benchmarked on our artifact shape before deciding whether validation runs
per-query or once at load). What is not optional is running it at all in L4's
multi-tenant design: any artifact crossing a trust boundary (a delta from a different
build, a tenant upload) must be validated before its bytes become pointers, or
CARTOGRAPH inherits an arbitrary-memory-read primitive as a feature.

## 2. Arena and bump allocators: right at build time, right again per query

Bumpalo (PUBLISHED description: "a fast bump allocation arena for Rust"; no
third-party numeric benchmark located — UNVERIFIED for magnitude) is a pointer and a
capacity check per allocate, O(1) mass deallocation by resetting the pointer, fit for
work that is "allocated during the same program phase, used, and then... deallocated
together as a group" (its own docs). Two CARTOGRAPH phases match, with two lifetimes:

- **Build time.** rkyv 0.8 ships `rkyv::ser::allocator::Arena` (PUBLISHED, docs.rs),
  backing the serializer's scratch space across repeated calls: "reusing the same
  arena for multiple serializations will reduce the number of global allocations."
  This is the artifact-build pipeline's allocator.
- **Query time — the case worth building specifically.** Every query allocates a
  scratch working set: the L2 frontier, the L3 candidate pack (up to ~55–260 evidence
  units per our shipped sweep caps), score arrays, ordering buffers — all discarded as
  one unit the instant the evidence pack ships. A per-worker-thread bump arena, reset
  (not freed/re-`malloc`'d) between queries, turns dozens of small `malloc`/`free`
  pairs — each paying free-list bookkeeping and, under concurrent load, a lock or CAS
  — into one pointer bump per allocation and one reset at query end. On 8 cores
  serving concurrently, avoiding a shared-allocator lock on the hot path is not
  cosmetic. (PROPOSED, not benchmarked by us; corroborated in shape, not magnitude, by
  Glommio's thread-per-core rationale below.)

## 3. io_uring bindings: the ecosystem is younger than the kernel feature

The three io_uring-native async runtimes are architecturally similar
(thread-per-core, shared-nothing) and maturity-different, which matters more than
their APIs.

- **tokio-uring** — PUBLISHED community assessment (Rust users-forum thread):
  "There haven't been many releases in recent years... their changelog hasn't been
  updated for any release since 2022," confirmed as "inactive, for the moment," with
  a stalled in-progress release. Depending on it means depending on a project the
  Rust io_uring community itself no longer treats as actively maintained.
- **glommio** (DataDog, PUBLISHED) — three io_uring rings per thread, chosen because
  "context switch between threads is more expensive than an I/O operation": they cite
  storage I/O completing "below four microseconds" against a ~5 µs context-switch
  cost, plus external research (secondary) that thread-per-core "can improve tail
  latencies... by up to 71%." No head-to-head throughput number vs. tokio was found
  (UNVERIFIED).
- **monoio** (PUBLISHED; benchmarked on Intel Xeon Gold 5118 @2.30GHz + X710 10GbE)
  — "under 4 cores, the peak performance is about twice that of Tokio; under 16
  cores, it is close to 3 times." The multiplier *growing* with core count is the
  signal: thread-per-core designs scale their advantage where a shared work-stealing
  scheduler pays more cross-core sync — the regime an 8-core box serving concurrent
  queries against one resident artifact sits in.

**The honest recommendation** is not to adopt any of these wholesale — CARTOGRAPH's
I/O pattern (a small number of large, batched, *fixed-buffer* reads at queue depth
≥128 against one resident mmap'd artifact) is narrow enough that a thin hand-written
wrapper around the raw `io_uring` crate's fixed-buffer / registered-file API is
lower-risk than a general-purpose runtime whose maturity cannot be assumed stable
(per the tokio-uring evidence). PROPOSED, trading scheduler convenience for
supply-chain risk reduction; revisit once a runtime demonstrates sustained
fixed-buffer I/O at our queue depth without tail-latency regression.

## 4. Memory-mapped safety: the failure mode is not hypothetical

`memmap2::Mmap::map` is `unsafe`; SIGBUS-on-truncation is folklore-level known — which
is the risk. This pass found **two live RustSec advisories** against exactly this
crate class:

- **RUSTSEC-2026-0186**: `memmap2` before 0.9.11 under-validated `offset`/`len` on
  several range calls (`advise_range`/`unchecked_advise_range`, `flush_range`,
  `flush_async_range`). "The invalid pointer is not dereferenced" by Rust code, but
  it *is* "passed to the `madvise` and `msync` syscalls" — UB reachable through the
  kernel interface, not a Rust-level bounds violation. A reminder that `unsafe`
  boundaries include every syscall parameter, not just dereferences.
- **RUSTSEC-2025-0132**: `maxminddb`'s `Reader::open_mmap` unsoundly marked its
  handle `Send`/`Sync` — an API-design soundness bug, exactly the class CARTOGRAPH's
  own reader must avoid exposing its mapping across the worker pool.

**Why this bites us specifically.** L4's "immutable base + ONE delta level" implies
files change shape over an artifact's life — a new epoch is published while an
in-flight query may still traverse the old one. The only sound pattern: never
truncate or overwrite a file a live mapping references; publish a new epoch as a new
file/registered buffer and swap an atomic generation counter, reclaiming old mappings
only once no in-flight query holds a reference (epoch-based reclamation, the RCU
shape — PROPOSED, not benchmarked here). Anything less is precisely the
`madvise`/`msync`-reachable UB the 2026-0186 advisory documents.

## 5. SIMD portability: stable Rust doesn't have the peak

`std::simd` ("portable-simd") remains **nightly-only** as of the most recent source
found (PUBLISHED, "last updated 26 Feb 2026" — consistent with this dissertation's
date). Its own author's Mandelbrot microbenchmark (single core, hardware unstated):
scalar 617 ms, `std::simd` 135 ms (**4.6×**), stable-compatible `wide` 223 ms
(**2.8×**) — choosing the stable path costs roughly 40% of achievable SIMD speedup
on that workload, a quantified price for shipping on stable Rust (which any
deployable system, CARTOGRAPH included, is implicitly paying).

`wide` (fixed-width portable SIMD, one target per build) and `pulp` (same idea, plus
"built-in runtime CPU dispatch," per the source) are the realistic stable options.
Runtime dispatch is not a nicety here: "commodity 8-core box" means AVX2 cannot be
assumed and AVX-512 certainly cannot; the reader must detect the running CPU at
startup, not compile time. CARTOGRAPH's SIMD-shaped hot loops — Extended RaBitQ
4–5-bit posting decode, int8 MRL-64 centroid distance for L1 beam routing — are
packed-integer dot-product/popcount patterns, on the same critical path as the
already-shipped 31 ms end-to-end retrieval number, not a peripheral optimization.

## 6. Profile-guided optimization: a plausible, unverified transfer

The one PGO number with real provenance: `rustc`'s own build. PGO on LLVM alone gave
"a reduction of instruction counts by roughly 5%," same for the Rust portion;
combined, **10–16% wall-time reduction across real-world test cases**, with specific
workloads (webrender-opt, style-servo-opt, serde-check) at **14–15%** (PUBLISHED,
Rust project blog, 20-iteration methodology). The author's caveat: instruction count
and wall time diverge because PGO's real win — branch-prediction and code-layout
hints — shows up in cache/predictor behavior instruction counting misses.

That divergence argues *for* trying PGO on CARTOGRAPH specifically: rustc's own
workload is irregular (different sources trigger different paths), a hard case for
PGO. CARTOGRAPH's query hot path is the opposite — the same handful of functions
(rank/select, beam comparison, ACL push, SIMD distance) run billions of times with a
*stable* branch-taken distribution, close to PGO's best case. PROPOSED, not measured:
no PGO number for a graph-traversal workload was found; read the 10–16% figure as "a
build step worth budgeting," not an expected gain.

## 7. The real cost of FFI from Python

This closes the loop on why the rest matters: CARTOGRAPH is called *from* a
Python-hosted product, and the FFI boundary is where a well-engineered Rust core can
be silently defeated by a badly-shaped calling convention.

**Cheap per crossing, expensive per count.** PyO3's docs state "attaching and
detaching from the Python interpreter takes less than a millisecond" — a single
crossing is a rounding error against 100 ms. But a PyO3 GitHub issue (#3787,
PUBLISHED) measured a trivial call at **~22,350 ns** from Python vs. **~60 ns**
native — a ~372× penalty on that one reported case. Presented cautiously (one case,
root cause not resolved in the thread as fetched), it still establishes the order of
magnitude: tens of microseconds in a plausible worst case, not sub-100 ns.

**The arithmetic is the actual decision.** DERIVED, from our own L2 measurement:
local push touches ~81,000 nodes at 3e9 scale. A binding that crossed into Python
*per node visited* costs 81,000 × (something between ~60 ns and ~22,350 ns) — ~5 ms
at the low end, **~1.8 s** at the high end, for work whose Rust-side cost is
negligible (local push stays flat at ~29,411 pushes across an 11× corpus increase).
The fix is architectural: **cross the boundary once per query, not once per node.**
L1 routing, L2 push, and L3 packing execute entirely in Rust; only the finished
evidence pack — a small fixed count of records — crosses into Python.

**The crossing itself should be zero-copy**, mirroring rkyv's philosophy one layer
up. `rust-numpy`'s `PyReadonlyArray` and `pyo3-arrow` both hand over a **descriptor**
(pointer, shape, dtype, or — via the Arrow C Data Interface's `PyCapsule` — schema and
array pointers) instead of serializing the payload across the boundary (PUBLISHED,
`pyo3-arrow` docs: "zero-copy FFI conversions... relying heavily on the Arrow
PyCapsule Interface"). For CARTOGRAPH, the L3 pack should be assembled columnar
(Arrow- or buffer-protocol-shaped) inside Rust and handed to Python as one O(1)
descriptor handoff — the same discipline that makes rkyv fast inside the process,
applied again at the language boundary, so the two zero-copy layers compose instead
of one undoing the other.

## Summary position for CARTOGRAPH's reader

rkyv for the fixed-layout envelope, `bytecheck` mandatory at any trust boundary with
its cost budgeted not assumed; a hand-rolled succinct reader for the Elias-Fano/gap
CSR body; a per-worker-thread bumpalo arena reset once per query, distinct from
rkyv's own build-time arena; a thin `io_uring` fixed-buffer wrapper over a
general-purpose runtime, given tokio-uring's stall and the absence of a
head-to-head benchmark justifying glommio's/monoio's dependency surface for our
narrow pattern; `mmap` with an explicit epoch/generation scheme so a delta publish
never truncates a file a live query still references; `pulp` over `std::simd` for
RaBitQ/MRL kernels, accepting the ~40% peak-SIMD cost of stable Rust for runtime CPU
dispatch across unknown commodity hardware; PGO applied and measured on our own
build, on the argument that our stable hot-path shape suits it better than rustc's
own irregular one — reported PROPOSED until we have our own number; and, at the
Python boundary, exactly one FFI crossing per query carrying a zero-copy
Arrow/buffer-protocol descriptor rather than a per-node stream of PyO3 objects — the
one design decision this chapter can defend with arithmetic, not just citation.
