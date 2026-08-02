# Streaming ingestion and index maintenance: the arithmetic of staying fresh at 3×10⁹

**FreshDiskANN StreamingMerge, SPFresh's LIRE, incremental HNSW, and delta+base merge scheduling — read
for their own numbers, then extrapolated (explicitly, with the arithmetic shown) to 2–3B nodes on a
commodity 8-core box. `WebSearch` was exhausted this session; every number below is quoted from a primary
source fetched via `WebFetch` — the FreshDiskANN arXiv PDF (2105.09613, read in full, all 13 pages), the
SPFresh arXiv HTML mirror (2410.14452, via ar5iv), the Elastic Labs HNSW-merge blog, and the MN-RU arXiv
HTML (2407.07871). Nothing here is invented; extrapolations beyond the papers' tested scale are marked
**DERIVED** or **PROPOSED** and the assumption is stated every time.**

`10-disk-ann.md` §6/§9 already summarizes FreshDiskANN and SPFresh's headline claims and concludes
"incremental maintenance is not an optimization; it is the only viable mode" at 3B. `22-streaming-stores.md`
§4–§7 already chose one delta level, merged eagerly, for the *topology* (adjacency lists), read amplification
fixed at 2 — and explicitly deferred the vector index: "neither hnswlib nor bm25s absorbs deletes
gracefully… that is the same base+delta problem in a different index." This chapter is that deferred
problem: not a re-derivation of the headline numbers those chapters already cite, but one level deeper into
*why* each design has the shape it has, plus the arithmetic neither chapter did — what steady-state ingest
rate survives the trip from the papers' tested regime (800M–1B, 48–96 hardware threads) to CARTOGRAPH's
target (3×10⁹, a commodity 8-core box).

## 1. Three published shapes, not one problem

"Streaming ingestion" is really three different claims about where the *cost of an update* is paid, and
they compose to three different asymptotic classes:

- **FreshDiskANN** pays cost periodically, in one **O(|P|)** full sequential pass over the whole base index,
  amortized over however many updates accumulated since the last pass.
- **SPFresh's LIRE** pays cost per update, touching **O(1)** — a fixed, small, boundary-local set of
  partitions — regardless of corpus size.
- **Incremental HNSW** (naive re-insertion) pays cost per update touching a number of nodes that in the
  worst case is unbounded (a single insertion can trigger neighbor-list rewrites that cascade), and the
  *optimized* segment-merge version used in Lucene pays **O(log(n/n₀))** re-insertions per vector per merge.

These are not three implementations of the same algorithm — they are three different answers to "how much
of the index does a single update have to touch," and that answer is what determines whether the design
survives a 3.75× jump in corpus size (800M → 3×10⁹) on an 8-core box instead of the 48–96-thread machines
every paper measured on.

## 2. FreshDiskANN's StreamingMerge — an excellent constant factor over the wrong asymptotic shape

**Mechanism (PUBLISHED, read from the primary PDF).** FreshDiskANN maintains a Long-Term Index (LTI,
SSD-resident, ~25–32 bytes/point compressed) and one or more in-memory TempIndex instances built with a
new update-stable graph algorithm, FreshVamana, which uses the α-RNG pruning rule (α > 1) specifically
because the paper shows HNSW and NSG's aggressive pruning make the graph "sparse… hence less navigable"
under repeated update — a controlled experiment on SIFT1M/128-d: over 20 cycles of deleting and
re-inserting 5% of the index, statically-built HNSW under "Delete Policy A" (edges of a deleted point simply
dropped, no repair) trends from ≈97% down to **≈85% 5-recall@5** (Figure 1; read off the chart, not a table
value — the direction and ~12-point magnitude are unambiguous). FreshVamana's α-RNG update rules keep that
same experiment flat at ≈95–96% recall across 50 cycles on four datasets including the 100M-point SIFT100M
subset (Figure 2).

Updates do not touch the LTI directly. Deletes are O(1): append to a DeleteList (~0.1 µs). Inserts go to a
mutable RW-TempIndex (~1 ms). Periodically, when the TempIndex(es)' total footprint crosses a threshold,
**StreamingMerge** folds them into the LTI in three sequential phases, and this is the load-bearing detail
the paper states explicitly in its own complexity section (§5.4): the **Delete Phase and Patch Phase are
each one full sequential pass over the SSD-resident base index** — "the delete phase has a small fixed cost
to scan N_out(p) of each point p ∈ P" — i.e. **O(|P|)**, independent of how many points actually changed.
Only the Insert Phase is O(|Δ|) (a GreedySearch per new point, ~100 random 4 KB reads each, bounded by the
α-RNG property). The three phases read+write the entire LTI graph **twice** in total (§6.2: "≈320 GB, twice"
for their 800M-point index).

**Measured numbers (PUBLISHED).** Hardware: bare-metal, 2× Xeon 8160 (48 cores / 96 threads), 3.2 TB Samsung
PM1725a PCIe SSD. Dataset: an ~800M-point subset of SIFT1B. Steady state: **1,800 inserts/s + 1,800
deletes/s** sustained without backlog (bursts to 40,000 inserts/s), insert/delete user latency **<1 ms even
during a background merge**, search **1,000/s at >95% 5-recall@5** (mean latency <20 ms), and with 64
dedicated search threads and no merge running, **~6,500 QPS** at <10 ms mean / <12 ms p99. One StreamingMerge
cycle at T=40 merge threads folding a 30M-insert + 30M-delete batch (a 7.5% change) into the 800M index takes
**16,277 s** (~4.5 h) — "8.5% of the ≈190,000 s (~53 h) it would take to rebuild the index from scratch with
a similar thread-count." A separate table (Table 2) compares a full DiskANN rebuild at 96 threads (83,140 s)
against StreamingMerge at 40 threads for the same update (15,832 s) — a ~5.25× wall-clock win with fewer
than half the threads. Thread scaling (Figure 7): the Delete phase "scales near-linearly" with threads,
while Insert and Patch "scale sub-linearly… due to intensive SSD I/O" — going 10→40 threads gives roughly
2–3.9× speedup per phase, not 4×. The paper states the coupling explicitly: "3,600 updates/sec require 40
threads [for merge]; if we were only required to support 1,000 updates/sec, we could choose to run
StreamingMerge with 10 threads" — sustained ingest rate is *set by* merge-thread allocation, not the other
way around.

**Reading Figure 6's zoomed single-merge-cycle plot** (visual estimate, not a quoted number): Delete occupies
roughly the first two-thirds of the 16,277 s cycle, Insert roughly the next quarter, Patch a small closing
sliver. That ~68/28/4 split is used in §6, flagged there as a visual read — the paper gives phase-scaling
*ratios* (Figure 7) but no absolute phase-time breakdown in text.

## 3. SPFresh's LIRE — the O(1) counter-design

**Mechanism (PUBLISHED, from the ar5iv HTML mirror of arXiv:2410.14452).** SPFresh builds on SPANN's
partitioned structure (each partition ≈ a posting list of nearby vectors under a centroid) and updates
**in place**: no separate temp index, no periodic base rewrite. LIRE ("lightweight incremental
rebalancing") triggers a **split** when a posting exceeds a length limit (balanced clustering into two), and
a **reassignment** only for vectors sitting at a partition *boundary* — checked over a fixed default of **64
nearby postings**, not the whole index. The paper's own measurement of how much work this actually touches:
"only 0.4% [of] insertion will cause rebalancing… each time 5,094 vectors are evaluated, and only 79 are
actually reassigned." That is the whole mechanism in one sentence: an insert costs one local placement, plus
— on 0.4% of inserts — an evaluation of ~5,094 candidate vectors of which ~79 (1.5%) actually move. Nothing
here scans the base. Nothing here is a function of total corpus size N.

**Measured numbers (PUBLISHED).** Hardware: Azure `lsv3`, 16 vCPU Intel Xeon Platinum 8370C (Ice Lake),
128 GB memory, NVMe rated 400K IOPS. At **100M vectors with a 1% daily update rate**: 1.5 ms average insert
latency at 600+ QPS insert throughput; peak combined **4K QPS search + 2K QPS update** on one NVMe disk with
15 cores. Thread budget: DiskANN needed 16 total threads (3 insert, 10 background, 2 search) for a
comparable workload versus SPFresh's 6 (1 insert, 2 background, 2 search) — foreground:background ratio held
at 2:1, lock contention "less than 1%." Over **100 days of continuous 1% daily updates**, SPFresh's P99.9
search latency stays "stable… around 4 ms" while DiskANN's "fluctuates significantly… more than 20 ms during
global rebuilds" — a measured 2.41× average P99.9 advantage — with recall holding **>0.862** (uniform) /
**0.807** (skewed) throughout. Separately, at billion-point scale, the paper reports SPFresh needs "only 1%
of DRAM and less than 10% cores… at peak compared to the state-of-the-art," and gives one explicit resource
comparison for maintaining freshness at that scale: DiskANN's global rebuild needs **1,100 GB DRAM, 32
cores, 2 days**; SPFresh needs **10 GB memory, 2 cores**. That billion-scale pair is a *resource ratio*
claim, not a re-measurement of the 100M numbers (throughput, exact QPS) at 1B with the same rigor — the two
should not be conflated, and I have not found the paper reporting billion-scale ops/sec at the same
granularity as its 100M figures.

**Why this shape survives corpus growth (DERIVED, one line of arithmetic).** LIRE's per-insert expected cost
is ≈ `0.004 × 5,094` ≈ 20 vector-distance evaluations, independent of N by construction — a partition split
only touches its own posting and its immediate neighbors, never the base as a whole. Because SPANN's postings
are size-bounded regardless of total posting count, the per-evaluation cost stays flat as N grows, so LIRE's
absolute per-insert wall-clock cost should not grow with corpus size at all — the structural property
FreshDiskANN's Delete/Patch phases explicitly lack.

## 4. Incremental HNSW — three independent, converging failures

**Failure 1 — graph quality drifts under naive delete (PUBLISHED, FreshDiskANN).** Already covered in §2:
Delete Policy A (drop edges, no repair) on statically-built HNSW drops recall from ≈97 to ≈85 over 20 cycles
of 5% delete+reinsert on SIFT1M. The paper's own diagnosis: "simple graph modification rules for insertions
and deletions do not retain the same graph quality over a stream of insertions and deletions."

**Failure 2 — a harder, irreversible failure: unreachable points (PUBLISHED, arXiv:2407.07871, MN-RU).** This
is not a slow recall drift; it is nodes becoming **permanently unfindable regardless of `ef_search`**. On
SIFT1M/128-d, after 3,000 iterations each deleting and re-inserting 5% of the data, standard HNSW's recall
"declines by about 3%" and the fraction of points that have become graph-unreachable reaches **3–4% of the
original dataset**. The same experiment on GIST1M/960-d (200 iterations, 10,000 random delete/reinsert per
cycle) and ImageNet (2.34M points) shows 2–4% unreachable points as well — the phenomenon is dataset-general,
not a SIFT artifact. Their proposed repair, MN-RU, is measured as "2–4× faster" than baseline HNSW-RU on
update speed and holds fewer unreachable points, but the point stands on its own: unmodified HNSW's naive
update rule does not merely degrade gracefully, it *silently loses data* at the graph-connectivity level, a
failure class none of the graph-quality-metric papers even test for unless they build the check in.

**Failure 3 — even the "fixed" segment-merge shape has a real, if small, per-vector write amplification
(PUBLISHED, Elastic Labs).** Lucene builds a fresh HNSW graph per index segment and, until recently, merged
segments by discarding every graph but the largest and **re-inserting** every vector from the smaller
segments one at a time (GitHub issue #12440, apache/lucene: "when merging segments, HNSW is not merged in
linear time… all the NSWs are effectively thrown away except a single graph" — i.e. the naive merge *is* a
full re-insertion sweep, effectively O(N log N) work discarded on every merge). Elastic's fix reduces direct
re-insertion to "approximately 1/5|Vₛ|" of the smaller graph by reusing existing connectivity as a candidate
join set, giving the closed-form amortized write cost: **"vectors are inserted into a graph roughly
1 + 9/10·log₁₀(n/n₀) times"**, where n is total index size and n₀ the base segment size — "single digits
even for huge indices," but explicitly *not* O(1): it grows with `log(n/n₀)`. Measured before/after on real
data: `quora-E5-small` (523K docs, 384-d) merge time 113.81 s → 70.87 s (int8 quantization, 1.72×); `gist`
(1M docs, 960-d) merge time 323.66 s → 202.2 s with BBQ quantization (1.34×). Even the optimized version
still pays a per-vector cost that is a function of total corpus size, and the underlying operation is still
re-insertion into a proximity graph, not a bounded local touch.

**Verdict.** Three independent primary sources, three different mechanisms of failure — slow recall drift,
hard unreachability, and non-constant merge write amplification — converge on the same conclusion `10-disk-ann.md`
§9 already reached on RAM grounds alone (hnswlib out by ~150× at 3B): incremental HNSW is not the shape for
CARTOGRAPH's mutable layer, at any scale where the corpus keeps growing under continuous writes.

## 5. Why the vector index's delta problem is *not* the topology chapter's delta problem

`22-streaming-stores.md` fixed the adjacency-list design at **one delta level, merged eagerly, read
amplification exactly 2** — at query time, a traversal just consults base-then-delta and unions the result;
correctness never required the base and delta to share internal structure. A vector index cannot do this as
cheaply, and FreshDiskANN's own design says why: the Insert Phase explicitly avoids writing new
*backward* edges (existing points → new point) directly to the LTI during the merge, because that "could
result in an impractical number of random reads and writes to the SSD" — instead it accumulates them in an
in-memory Δ structure and patches them in a single block-parallel pass. In a proximity graph, correctness
*does* depend on new points being reachable from old ones and vice versa — a "read-amp 2, union at query
time" scheme would leave new points effectively disconnected from the base graph's navigation paths, which
is a milder version of exactly the unreachable-points failure in §4. The vector index's delta problem is
therefore dominated by **write amplification** (how much of the base has to be *touched and rewritten* to
stay navigable), not read amplification — the opposite axis from the topology chapter's problem.

That reframes the scheduling question as an LSM-style write-amplification budget, and the same numbers
`ch-storage-internals.md` §2 already pulled from Dayan, Athanassoulis & Idreos (Monkey, ACM TODS 2018) and a
direct RocksDB measurement apply as an analogy, not a re-derivation: a real leveled-compaction instance
measured **write amplification 12.66×** (158.2 GB compaction writes / 12.5 GB user writes), inside RocksDB's
own documented "healthy 10–30× for OLTP" range, with each level transition (L1→L2) contributing roughly
another 10× of overlap. The lesson for a vector-index delta that were allowed to cascade into multiple
levels (a delta-of-deltas, à la LLAMA) is the same one `22-streaming-stores.md` §4 already drew for topology
from Teseo — "~80–90 delta levels after two hours" and "9× penalty for a complete scan" — applied here to
write cost instead of read cost: every additional delta level a merge has to fold through multiplies the
per-vector rewrite cost by roughly the level's size ratio. **One delta level, merged into the base on a
schedule bounded by wall-clock, not by level count**, is the same architectural answer for the vector index
as it was for the topology, for a structurally different reason (write-amp here, read-amp there).

## 6. The arithmetic: sustainable single-box ingest rate at 3×10⁹

FreshDiskANN's own numbers give the coupling directly: sustainable throttled ingest rate ≈ batch size ÷
merge cycle time. At 800M points, 48 cores/96 threads: a 30M-point batch (matched inserts and deletes) over
a 16,277 s merge cycle at T=40 merge threads yields **1,800/s**, which is exactly what the paper reports and
throttles to.

**Corpus-size term (DERIVED).** Using the ≈68/28/4 (Delete/Insert/Patch) phase split read off Figure 6
(§2), and the paper's own complexity statement that Delete and Patch are O(|P|) full-base scans while Insert
is O(|Δ|): scaling |P| by 3.75× (800M → 3×10⁹) while holding the 30M-point batch fixed grows the
O(|P|)-dominated portion of the cycle by the same factor and leaves the O(|Δ|) portion unchanged:

```
delete_time ≈ 0.68 × 16,277 s × 3.75  ≈ 41,500 s
insert_time ≈ 0.28 × 16,277 s          ≈  4,558 s   (unchanged — Δ-bound, not P-bound)
patch_time  ≈ 0.04 × 16,277 s          ≈    651 s   (unchanged — same reasoning)
cycle_time  ≈                              46,700 s   (~13 h, vs 4.5 h — 2.87×, not the full 3.75×,
                                                        because only the O(|P|) term scaled)
sustainable_rate ≈ 30,000,000 / 46,700 s ≈ 640 pts/s   (down from 1,800/s)
```

**Hardware term (DERIVED).** All of the above still assumes 40 dedicated merge threads out of 96 available.
CARTOGRAPH's target is a commodity 8-core box, where perhaps 6 threads can be spared for background merge
while 2 stay reserved for serving queries — a 40→6 reduction, roughly 6.7×. The paper states Delete scales
"near-linearly" with threads (so its component grows ≈6.7× again) while Insert/Patch scale "sub-linearly"
(Figure 7's 10→40-thread speedups are 2–3.9×, not 4×, so the reduction going the other way is worse than
linear — conservatively estimate another ≈4× on those components):

```
delete_time ≈ 41,500 s × 6.7  ≈ 278,000 s
insert_time ≈  4,558 s × ~4   ≈  18,000 s
patch_time  ≈    651 s × ~4   ≈   2,600 s
cycle_time  ≈                    ~299,000 s  (~83 h, ~3.5 days)
sustainable_rate ≈ 30,000,000 / 299,000 s ≈ 100 pts/s
```

**Order of magnitude, stated plainly and hedged appropriately:** carrying FreshDiskANN's shape — a
periodic full-scan StreamingMerge — unchanged from its tested regime (800M points, 96 hardware threads) to
CARTOGRAPH's target (3×10⁹ points, ~8 cores) collapses sustainable single-box ingest from the paper's
measured **1,800 inserts/s** to an estimated **~100 inserts/s**, an ~18× fall driven almost entirely by
the O(|P|) Delete/Patch phases — corpus growth alone accounts for ~2.9× of it, hardware scarcity for the
remaining ~6×. This is **DERIVED**, built on a phase split read off a chart rather than an exact reported
number, and on published-but-imprecise thread-scaling ratios; treat it as an order of magnitude, not a
guarantee — but the direction is unambiguous and follows directly from a mechanism the paper states in its
own words, not from an assumption I introduced.

**The contrasting estimate (PROPOSED, not published at this scale).** SPFresh's LIRE has no O(|P|) term to
scale in the first place: its measured cost is ~20 vector-distance evaluations per insert, amortized, by
construction independent of N. If that per-evaluation cost holds flat as N grows to 3×10⁹ — which SPANN's
size-bounded postings make plausible, since a boundary reassignment only ever touches ~64 *neighboring*
postings, never a function of total posting count — a LIRE-shaped design should sustain **roughly the same
absolute throughput at 3×10⁹ as SPFresh measured at 100M–1B** (600+ inserts/s single-threaded, scaling with
however many of the 8 cores are dedicated to the update path), rather than degrading with corpus size the way
FreshDiskANN's design provably does. I want to be explicit that this is an extrapolation of a mechanism, not
a number either paper reports — SPFresh was tested to 1B, not 3×10⁹, and its own billion-scale figures (10 GB
DRAM, 2 cores) are a coarser resource-ratio claim than its 100M throughput numbers. The honest claim is
narrower than "SPFresh gives 600/s at 3B": it is "SPFresh's mechanism has no term in its cost model that
depends on N, where FreshDiskANN's provably does — so the gap between the two designs should *widen*, not
hold constant, as corpus size grows past what either paper tested."

## 7. What this means for CARTOGRAPH's L1/L4

1. **Do not adopt FreshDiskANN's StreamingMerge shape for L4 as a periodic full-base rewrite.** Its excellent
   published constant factor (8.5% of rebuild time, 5.25× less wall-clock than a full DiskANN rebuild at
   800M) is real, but it is a constant factor over an O(|P|) shape, and §6 shows that shape breaking
   specifically — not vaguely — at 3×10⁹ on 8 cores.
2. **Bound L4's mutable layer to a boundary-local reassignment protocol, LIRE-shaped**: an insert triggers a
   check over a fixed, small number of neighboring leaf partitions in the L1 pyramid (SPFresh's default is
   64; ours should be measured, not assumed), never a scan of the resident topology or the NVMe-resident
   payload as a whole.
3. **Keep exactly one delta level**, per §5 — for write-amplification reasons here, matching
   `22-streaming-stores.md`'s read-amplification reasoning for the topology, and for the same reason Teseo's
   ~80-level cascade and RocksDB's 10–30× leveled write-amp both warn against: multiplying merge cost by a
   level count instead of bounding it.
4. **Reject incremental HNSW outright** for the mutable layer — not only on the RAM grounds `10-disk-ann.md`
   already gave (~150× over budget), but because all three published failure modes in §4 (recall drift, hard
   unreachability, non-constant merge write-amp) apply regardless of RAM, and the RAM argument alone would
   not have ruled it out if a disk-resident HNSW variant existed.
5. **If a periodic full-merge is retained anywhere** (e.g. for crash-recovery hygiene or for applying the
   §21/§10-storage-layout locality reordering, which — per `22-streaming-stores.md` §6 — only a compactor
   rewriting a segment can do safely) — budget its wall-clock using the §6 formula scaled to the *actual*
   corpus and thread count at deployment time, not the papers' 800M/96-thread numbers, and re-derive rather
   than re-quote.

## Sources

- Singh, Subramanya, Krishnaswamy, Simhadri. *FreshDiskANN: A Fast and Accurate Graph-Based ANN Index for
  Streaming Similarity Search.* arXiv:2105.09613 (2021). https://arxiv.org/abs/2105.09613 — read in full
  (13 pages) via https://suhasjs.github.io/files/freshdiskann-arxiv.pdf.
- Xu, Liang, Li, Xu, Chen, Zhang, Li, Yang, Yang, Cheng, Yang. *SPFresh: Incremental In-Place Update for
  Billion-Scale Vector Search.* SOSP 2023 / arXiv:2410.14452. https://arxiv.org/abs/2410.14452 — read via the
  ar5iv HTML mirror, https://ar5iv.labs.arxiv.org/html/2410.14452.
- Xiao, Zhan, et al. *Enhancing HNSW Index for Real-Time Updates: Addressing Unreachable Points and
  Performance Degradation.* arXiv:2407.07871 (2024). https://arxiv.org/abs/2407.07871 — read via
  https://arxiv.org/html/2407.07871v1.
- *HNSW graphs: Speeding up merging.* Elastic Search Labs blog. https://www.elastic.co/search-labs/blog/hnsw-graphs-speed-up-merging
  — engineering blog, not peer-reviewed; treated as a practitioner measurement, numbers quoted as reported.
- *Make HNSW merges faster.* apache/lucene issue #12440. https://github.com/apache/lucene/issues/12440 —
  primary-source description of the pre-fix naive-merge behavior; no benchmark numbers in the issue itself.
- Dayan, Athanassoulis, Idreos. *Optimal Bloom Filters and Adaptive Merging for LSM-Trees.* ACM TODS 2018.
  Cited via `ch-storage-internals.md` §2, not re-fetched this session.
- `systeminternals.dev` — *RocksDB Amplification — Write, Read, and Space Amp Quantified.*
  https://systeminternals.dev/rocksdb/amplification/ — practitioner blog with one concrete `rocksdb`-stats
  example (12.66× measured write amp); treated as an illustrative real measurement, not a controlled paper.
- Cross-referenced, not re-derived: `10-disk-ann.md` §6/§9 (FreshDiskANN/SPFresh headline numbers, the
  ~150× hnswlib RAM verdict); `22-streaming-stores.md` §4–§7 (topology delta/base decision, L=1, read-amp 2,
  Teseo's multi-level-delta cost).
