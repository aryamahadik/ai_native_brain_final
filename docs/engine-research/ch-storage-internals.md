# Storage engine internals: what the artifact reader should borrow

**LSM compaction arithmetic, write-optimized dictionaries, filters, and buffer management — mapped onto
CARTOGRAPH's immutable L0 artifact, its one-delta-level ingest layer, and its NVMe-resident payload.**

Scope note: `WebSearch` was exhausted; every number below is from a primary source fetched via `WebFetch` —
an ACM TODS PDF (Dayan, Athanassoulis & Idreos), a FOCS PDF (Bender, Demaine & Farach-Colton), two ICDE/CIDR
PDFs (Leis et al.; Neumann & Freitag), and an arXiv abstract (Dillinger & Walzer). Where a PDF fetched only as
unreadable binary with no readable mirror (Dostoevsky; the Bε-tree ;login: article), material is marked
**UNVERIFIED** and kept to field-standard mechanism, never a fabricated number. This chapter does not
re-litigate two questions already settled elsewhere: `22-streaming-stores.md` §4–§7 chose **one delta level,
merged eagerly** (read amplification exactly 2) over any multi-level LSM for adjacency, and
`10-storage-layout.md` §4 measured a cache-oblivious van Emde Boas layout **losing** to Eytzinger and rejected
it for L0. Both stand. This chapter covers the machinery *inside* that one delta level, and the RAM/NVMe
boundary neither prior chapter addressed.

## 1. Three problems, one name

"Storage engine" conflates three problems CARTOGRAPH must solve separately. **L0's topology** is an
immutable, once-built CSR artifact — no write-optimized structure applies; it is read-optimized by
construction and untouched here. **L4's delta** is the one mutable layer, bounded to "a fixed fraction of
base" before it merges (`22-streaming-stores.md` §7) — a genuine write-optimization problem, and where LSM
arithmetic, Bε-trees, and filters apply. **The payload** — vectors, evidence text, source records — lives on
NVMe because it does not fit the 24–64 GB RAM budget once topology (~26 GB at 3e9 nodes) and the pyramid are
resident. That is a buffer-pool problem: read-dominated, and the question is purely which pages stay hot.
One reader process touches all three; what it borrows from each literature differs.

## 2. LSM compaction arithmetic, collapsed to one term

Dayan, Athanassoulis & Idreos ("Optimal Bloom Filters and Adaptive Merging for LSM-Trees," ACM TODS 2018 —
the extended Monkey paper; PUBLISHED, read from the primary PDF) give the cost table every LSM design reduces
to. With `T` the level size ratio, `L` the level count, `B` entries/page, `N·E` total data volume, `M_filt`
filter bits:

| Design | Point lookup | Update |
|---|---|---|
| Tiering | `O(T · log_T(N·E/M_buf) · e^{-M_filt/N})` | `O(1/B · log_T(N·E/M_buf))` |
| Leveling | `O(log_T(N·E/M_buf) · e^{-M_filt/N})` | `O(T/B · log_T(N·E/M_buf))` |

This matches the shape `22-streaming-stores.md` §4 already used from Luo & Carey (Leveling `O(T·L/B)` write /
`O(L)` short-range read; Tiering `O(L/B)` write / `O(T·L)` read) — two surveys agreeing is a cross-check, not
new information. What this chapter adds is Monkey's **measured** payoff: "we verify empirically using an
implementation on top of RocksDB that Monkey reduces lookup latency by an increasing margin as the data
volume grows (**50%–80%** for the data sizes we experimented with)" (PUBLISHED, quoted verbatim) — earned by
setting each level's filter false-positive rate proportional to that level's entry count instead of a fixed
bits-per-key, which shaves an `O(L)` factor because filter memory that used to sit on the largest level moves
to the smaller ones.

**Why this barely applies, and where it still does.** `22-streaming-stores.md` fixed `L = 1` specifically
because Teseo measured "~80–90 delta levels after two hours" and a "9× penalty for a complete scan" as the
price of letting `L` grow. Monkey optimizes allocation *across* levels; at `L = 1` there is nothing to
allocate across — one filter, one bounded structure — leaving only its absolute bits/entry, answered in §3.
What survives is the segmentation insight the table makes explicit: the compactor doesn't merge the delta
against one global base, it rewrites individual base segments ("segment ≈ a few MB," `22-streaming-stores.md`
§7), so the effective `T` in the leveled-update formula is not "corpus size / delta size" but **"one touched
segment's size / the delta entries routed to it,"** bounded to a few MB regardless of corpus size. DERIVED,
not published — but it is the reason per-segment compaction scales where a single-base merge would not: a
leveled LSM with `L = 1` applied independently per key range, so merge cost never depends on `N`.

The RUM conjecture (Athanassoulis et al., "Designing Access Methods: The RUM Conjecture," EDBT 2016 — title,
authors, venue confirmed via dblp `AthanassoulisKM16`) is the right frame for what was given up: `L = 1` buys
the tightest possible read bound (2 probes, forever) at the cost of update bandwidth — every merge is
`O(segment size / B)` whether the delta is 1% or 99% full, rather than amortizing over a geometric level
structure. A stated trade, not an oversight.

## 3. Bloom vs. Ribbon: sizing the one filter the delta needs

Dillinger & Walzer ("Ribbon filter: practically smaller than Bloom and Xor," arXiv:2103.02515; PUBLISHED)
state the bound: a filter needs at least `log2(1/f)` bits/key for false-positive rate `f`. Practical Bloom
filters "maintain at least 20% space overhead" above that bound for `f ≥ 2⁻⁴`; their Ribbon construction —
"Rapid Incremental Boolean Banding ON the fly," a banded linear system solved like a hash-table build — gets
under 10% overhead for `f ≥ 2⁻⁷`, an experimental load-balanced variant under 1%. Meta's engineering blog on
the same work (secondary, corroborating): "save roughly 1/3 of memory compared with Bloom filters," because
"Bloom filters have roughly 50 percent more space overhead than the information-theoretic lower bound," with
`O(1)` query time preserved.

These cross-check against Monkey's own FPR formula (`FPR = e^{-(bits/entries)·ln(2)²}`, same TODS PDF, whose
footnote gives 10/20/30/40 bits/entry → FPR ≈ 10⁻²/10⁻⁴/10⁻⁷/10⁻⁹). At `f = 1%`: Shannon bound `log2(100) ≈
6.64` bits; Bloom's optimum `1.44 · 6.64 ≈ 9.57` bits — matching Monkey's "10 bits/entry ≈ 1%" footnote;
Ribbon at its <10% overhead lands `≈ 6.97–7.30` bits. A **28–31% reduction** — DERIVED here, but it reproduces
Meta's independent "roughly 1/3" almost exactly, agreement across three unrelated sources worth trusting.

Sized against CARTOGRAPH: at an illustrative 50M pending delta entries (a plausible "fixed fraction" of 3e9
nodes), Bloom at 10 bits/entry costs `500 Mbit ≈ 62.5 MB`; Ribbon at ~7 bits/entry costs `≈ 43.75 MB` — **~19
MB saved once, per tenant** — real but not transformative at 24–64 GB scale. It compounds under L4's
"namespace-per-tenant" design because it is paid per tenant, and a low-RAM 24 GB deployment is exactly where
every saved MB buys back payload-cache headroom (§6). **PROPOSED: the reader's delta-existence check and its
ingest-time "does this external id already have a node" negative-lookup should both use Ribbon, not Bloom** —
the delta is the small, negative-lookup-heavy, frequently-rebuilt structure Ribbon's higher one-time
construction cost is cheap to pay for, since it rebuilds on every merge anyway.

## 4. Bε-trees: why CARTOGRAPH's un-built write-optimized dictionary is the right call

The Bε-tree design (Bender, Farach-Colton, Fineman, Fogel, Kuszmaul & Nelson; UNVERIFIED against a directly
read PDF — the ;login: article 403'd, a Williams College course slide deck confirms mechanism without the
asymptotic formula in readable text) gives every internal B-tree node a message buffer: an insert is appended
near the root as a pending `upsert(k, f, Δ)` — a key, a callback, arguments, composing lazily rather than
requiring read-modify-write — and flushed downward only when a node's buffer fills, cascading if the child's
buffer also fills. A search must read every buffer on the root-to-leaf path, so — the slide deck's own framing
— "Bε-tree inserts are faster than searches." TokuDB and BetrFS are the production instances; the established
asymptotic shape (not verified this session, standard in the literature) trades a parameter `ε ∈ (0,1]` for
amortized insert cost below a B-tree's `O(log_B N)`, at some search cost.

This is the write-optimized dictionary CARTOGRAPH's delta does not use, for structural reasons. A Bε-tree is
one mutable tree of in-place-updated node pages threaded by buffers — exactly the shared mutable structure
`22-streaming-stores.md` §5 rejected for adjacency, on measured grounds (fine-grained concurrency control costs
"2.0–5.7× slowdown in scan operations" against the coarse-grained CoW/epoch model chosen instead). A sorted,
immutable delta array with a periodic bulk merge is trivially epoch-compatible — a reader holds one delta
pointer and one base pointer, both frozen for its lifetime; a Bε-tree's in-place node mutation is not.
**PROPOSED: the Bε-tree family answers "how do I support random point updates to a live mutable tree under
heavy read/write interleaving"; CARTOGRAPH's delta is a batch-appended, batch-merged log**, closer to the
small `L = 1` end of the LSM family (§2) than to a Bε-tree. Different concurrency problems — the epoch-CoW
commitment already picked its side.

## 5. Cache-oblivious B-trees: real primitive, thin fit

Bender, Demaine & Farach-Colton ("Cache-Oblivious B-Trees," FOCS 2000; PUBLISHED, read from the primary PDF)
prove a dynamic search tree can match `Θ(log_B N)` transfers between any two hierarchy levels — the classic
B-tree bound — **"without depend[ing] on the number of memory levels, the block sizes [or] number of blocks
at each level."** Their strongest variant supports insert/delete in `Θ(log_B N)` amortized transfers (matching
B-tree worst case exactly); augmented for scans, `Θ(N/B)` scan cost costs `Θ(log_B N + log²N/B)` amortized
updates — "match[ing] the performance of the B-tree for `B = Ω(log N log log N)`." The mechanism (the van
Emde Boas recursive layout: a static balanced tree laid out so any subtree of size `s` occupies `O(s)`
contiguous memory at every recursion level) is what buys obliviousness — no code path reads a block size.

`10-storage-layout.md` §4 already measured this for CARTOGRAPH's adjacency and found it loses: "a
cache-*aware* vEB implementation cut latency up to 45%... [but recent work finds] the Eytzinger layout
usually fastest at larger sizes," concluding "we know B... cache-obliviousness buys nothing and costs pointer
indirection." That verdict stands for L0. The one open question is whether obliviousness itself is worth
anything elsewhere — the candidate is the L1 community pyramid, whose ideal branching factor depends on an
L2/L3 cache size that differs across a dev laptop and a production server, unlike L0, tuned to a known NVMe
sector. **PROPOSED, low-confidence given §4's contrary finding on a structurally similar question: a static
van Emde Boas *block layout* for the (rebuilt, never point-updated) pyramid, purely to avoid hand-tuning
branching factor per deployment** — benchmark before building, and if Eytzinger wins here too, the honest
conclusion is cache-oblivious B-trees have no home in CARTOGRAPH at all, itself a defensible finding.

## 6. Buffer-pool replacement: LRU-K, GCLOCK, CLOCK-Pro — for the payload, not the topology

Topology is RAM-resident by construction — no eviction decision applies except at the low end of 24–64 GB,
where it crowds out everything else. The payload is where a replacement policy earns its keep, and L3's
access pattern picks among them.

**LRU-K** (O'Neil, O'Neil & Weikum, SIGMOD 1993 — established knowledge, not re-fetched this session) tracks
each page's K-th-most-recent reference and evicts by maximum backward K-distance, distinguishing a page hit
twice in one correlated burst from one hit regularly across unrelated queries — plain LRU (`K=1`) cannot, and
a single large scan (L3's "saturating sweep") floods an LRU list with one-shot entries that evict hot pages.
Cost: `O(log N)`/access via a priority queue, plus retained history for evicted pages — memory spent to buy
eviction quality, the RUM trade again.

**CLOCK-Pro** (Jiang, Chen & Zhang, USENIX ATC 2005; PUBLISHED, numbers via a secondary read of the primary
PDF after the direct USENIX fetch 403'd twice) approaches LRU-K's discrimination at CLOCK's lower bookkeeping
cost by splitting pages into hot / cold-resident / cold-non-resident, promoting a non-resident cold page only
if re-referenced within a test period — scan-resistant by design, purpose-built for L3's shape. Measured:
`glimpse` trace at 100 blocks — CLOCK-Pro 76.2% vs. CLOCK 72.6% vs. optimal 82.5%; `cpp` at 1000 blocks —
CLOCK-Pro 89.7% vs. CLOCK 90.4% (CLOCK wins narrowly here) vs. optimal 93.2%; a Linux 2.4.21 implementation
reduced "execution times of some commonly used programs... by up to 47%." Genuinely trace-dependent — the
mixed result against plain CLOCK is the honest finding, not a clean sweep.

**GCLOCK** (per-page reference *counter* instead of CLOCK's single bit, decremented as the hand sweeps,
evicted at zero — mechanism only; UNVERIFIED citation) is the cheap middle ground: more discrimination than
one bit, none of LRU-K's per-access history.

**Where this lands.** LeanStore and Umbra (§7) both ship a *bare FIFO* cooling queue — speculatively
unswizzled pages evicted in arrival order regardless of heat, a stated design choice minimizing hot-path
overhead, not an oversight — but it is the one place either paper is beatable for free. **PROPOSED: replace
the bare cooling FIFO with CLOCK-Pro classification (or LRU-K, if the bookkeeping budget allows)** —
L3's saturating sweep is the textbook case a FIFO handles worst, flushing hot L1 pyramid pages a FIFO cooling
queue has no way to protect.

## 7. LeanStore and Umbra: the mechanism to copy directly

Leis, Haubenschild, Kemper & Neumann ("LeanStore: In-Memory Data Management Beyond Main Memory," ICDE 2018;
PUBLISHED, primary PDF) replace a traditional buffer manager's per-access hash-table lookup (logical id →
pointer, latched, a documented multicore bottleneck) with **pointer tagging**: a resident page is a real
8-byte pointer whose guaranteed-zero low bit is the tag, so accessing a hot page costs "one conditional
statement that checks this bit," nothing else; an unswizzled reference instead packs a 57-bit page id plus a
6-bit size class. Eviction is speculative and reversible — a candidate is "unswizzled" without immediate
eviction, and any hit on an unswizzled-but-still-resident page cheaply reverses it. The design "identifies
infrequently-accessed pages" rather than tracking hot ones, avoiding any bookkeeping on the hot path.

Neumann & Freitag ("Umbra: A Disk-Based System with In-Memory Performance," CIDR 2020; PUBLISHED, primary
PDF) build on this and add what LeanStore's fixed pages lack: **variable-size pages via size classes**, each a
separately `mmap`'d, reserved-but-unbacked virtual region, so a large evidence blob and a small struct never
fight over one fixed page size; eviction uses `madvise(MADV_DONTNEED)` for "virtually no overhead." Umbra's
*swip* is the same tagged 64-bit reference; its **versioned latch** — one 64-bit atomic, 5 state bits plus a
59-bit version counter, acquired optimistically in exclusive/shared/optimistic mode — replaces per-page mutex
acquisition with lock-free validation. The stated economics are worth carrying forward directly: "2 TB of
server DRAM costs about $20,000... a modern 2 TB M.2 SSD can read at about 3.5 GB/s, while costing only
$500" — **a factor of 40** — precisely why "topology resident, payload paged" is economically correct at 3e9
nodes, not merely a memory-budget necessity.

**PROPOSED, direct adoption:** every cross-layer reference (L0 node id → L3 payload record, L1 pyramid entry →
full-precision vector) should be a swizzled swip exactly as Umbra defines it, one-branch cost on resident
lookups; payload pages should use Umbra's size classes, not LeanStore's fixed page, since evidence records
range from hundreds of bytes to tens of kilobytes. Versioned latches are the right primitive for L2's
concurrent frontier touching shared payload pages, for the same reason `22-streaming-stores.md` chose
epoch-CoW over per-edge locking: optimistic validation, not blocking acquisition, is what scans well.

## 8. What the reader borrows, mapped

| Technique | Layer | Verdict |
|---|---|---|
| LSM compaction (Monkey) | L4 delta merge | Borrow the arithmetic, not the multi-level structure — `L=1` per segment, already chosen |
| Ribbon filter | L4 existence check, ingest negative-lookup | Borrow directly — ~30% smaller than Bloom at equal FPR |
| Bε-trees | L4 (rejected) | Do not borrow — in-place node mutation conflicts with epoch-CoW |
| Cache-oblivious B-trees | L0 (rejected, prior chapter); L1 pyramid (unverified) | Not for L0; maybe the layout principle for L1 — benchmark first |
| LRU-K / CLOCK-Pro / GCLOCK | payload cache | Borrow CLOCK-Pro — L3's sweep is its designed case; beats the FIFO both papers ship |
| LeanStore/Umbra swizzling + latches | every cross-layer reference; L2 traversal | Borrow directly — one-branch hot path, size-classed pages, optimistic latching |

**What breaks at 3e9 nodes, honestly.** None of these papers measure near this scale — LeanStore/Umbra target
working sets fitting generously in RAM with an SSD remainder, not a 26 GB topology eating most of a 24 GB
floor; Monkey and Ribbon are keyed to key-value workloads, not a bounded-delta layer sized as a corpus
fraction this large. Three unresolved points: (1) at the 24 GB end, topology leaves too little room for a
meaningful payload cache, so CLOCK-Pro's edge over FIFO shrinks toward nothing at a few hundred cached pages;
(2) a "fixed fraction" delta bound at 3e9 nodes is tens of millions of entries, large enough that Ribbon's
one-time linear-system build cost — pricier per entry than Bloom's independent hashing — needs measuring
against real merge frequency, not assumed free; (3) segment-level compaction bounds per-merge cost to one
segment's size regardless of `N`, but the *number* of segments touched per merge is unmeasured here and could
grow with `N` under entity-clustered, bursty ingest — skew a uniform-random benchmark would hide.
