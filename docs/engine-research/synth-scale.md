# Synthesis — Scale, Tenancy and Operations

*Running CARTOGRAPH for real: what distribution buys, where the tenant boundary actually lives,
which budget line grows with time rather than with data, how it fails silently, and what it costs.*

---

## 1. The spine: after topology, there are about six gigabytes left

Every operational question in this chapter resolves against one number, so it has to be settled
first — and the two readers who computed it disagree by 1.65×.

The performance-model chapter derives the resident footprint bottom-up from our own measurements:
13.60 gap-bits/edge × 8.28×10⁹ edges (3×10⁹ nodes at our measured avg out-degree 2.76) = **14.08 GB**
of topology, plus BBHash's published 3.7 bits/element minimal perfect hash (Limasset et al., SEA 2017)
= **1.39 GB**, giving 5.15 bytes/node, **15.47 GB** total, plus the ~1.8 GB MRL-64 int8 centroid
pyramid → **17.27 GB resident**. The cost chapter instead carries **28.4 GB**, which is the
architecture brief's original "~26 GB at 3e9" allowance plus centroids.

**Adjudication: the derived 17.27 GB wins.** The 26 GB figure predates the 13.60 bits/edge
measurement and is an allowance, not a measurement; the 15.47 GB is arithmetic over a number we
measured ourselves this session. This is not a rounding argument — it is the difference between a
24 GB box being at 70% of capacity with 6.7 GB of slack, and being effectively full. The capacity
ceiling N\* = (RAM − 1.8 GB)/5.15 bytes gives **4.31×10⁹ nodes at 24 GB and 12.07×10⁹ at 64 GB**,
so 3×10⁹ has 1.44× headroom at the floor and 4× at the ceiling.

So: **≈6.7 GB of discretionary RAM at the 24 GB floor**, less ~2 GB for OS, page cache and query
working set — call it **4.7 GB genuinely free**. Now count the claimants, because three separate
"obviously necessary" subsystems each individually want more than that:

| Claimant | Cost at 3×10⁹ | Fits in 4.7 GB? |
|---|---|---|
| Bi-temporal interval index, globally materialised (AITTI-class, 16.50 B/record) | **73.5 GB** | No — 3× the whole box |
| Uniform per-node AEAD (12 B nonce + 16 B tag) on the resident tier | **84 GB** | No |
| Temporal PPR, Rozenshtein-Gionis O(n), two float32 vectors | **24 GB** | No |
| Zebra/SANTA temporal PPR, O(\|V\|·k) | **~840 GB** | No |
| Split bi-temporal (interval index only on ever-superseded edges) | **12.6–18.1 GB** | No at 24 GB; yes at 64 GB |
| BM25 lexical postings (see §6) | **~23.5 GB** | No |
| MPH delta hash at 1% of corpus | **~0.96 GB** | Yes |
| Deletion tombstone roaring bitmap at 1% deleted | **~60 MB** | Yes |
| Ephemeral per-query interval index over the ACL frontier | **3.7 MB transient** | Yes |

The pattern is unmistakable and it is the chapter's organising finding: **every feature that is
*materialised globally* over the corpus fails, and the same feature *computed transiently over the
ACL push frontier* succeeds by three to five orders of magnitude.** The bi-temporal case is the
cleanest: 73.5 GB resident versus 3.7 MB transient (81,000 nodes × 2.76 = 223,560 edges × 16.50 B),
a factor of ~20,000, for the same query answer. This is the same locality dividend that makes L2
work at all (29,411 pushes flat across an 11× corpus growth, 0.0027% of the corpus at 3×10⁹), applied
to storage rather than to traversal.

---

## 2. Distribution: closed for capacity, open only for throughput and availability

The distributed reader and the frontier scan appear to contradict each other. Two independently
LDBC-audited Full Disclosure Reports show single machines serving graphs larger than our entire
target: GraphScope Flex ran LDBC SNB Interactive at **SF1000 (~2.9×10⁹ vertices, ~208×10⁹ edges)** on
one 32-core/512 GB instance at **127,784.51 ops/sec with 100.00% on-time SLA**, and TigerGraph — a
system its own audit calls "a distributed platform using edge cut partitioning" — ran its audited
benchmark with `NUM_NODES=1`. Meanwhile Xiaohongshu's HELMSMAN (OSDI'26) runs **40 all-flash
machines** in production.

**Adjudication: these agree once you separate capacity from throughput.** HELMSMAN's 40 machines
replaced 35,000 CPU cores and 0.35 PB of DRAM at hundred-billion-edge scale serving enormous QPS —
that is a *throughput* fleet, and its headline is that moving from in-memory HNSW to
clustering-over-flash cut hardware cost >90%, which validates our L1 choice rather than arguing for
distribution. Capacity distribution is separately and decisively ruled out by our own N\*: **a single
tenant holding the entire 3×10⁹ corpus still fits on one 24 GB box** (3e9 < 4.31e9). The distribution
tripwire is therefore not a corpus-size metric at all — it is "does any *single tenant* exceed ~4×10⁹
nodes on a 24 GB-class box, or ~12×10⁹ on 64 GB," and nothing in the product's shape approaches it.

Two caveats keep this honest. First, **GraphScope's mmap success is a no-eviction result**: 512 GB of
RAM against a ~1 TB raw graph means it was not paging under pressure, so it does not transfer to a
24 GB box holding a 17 GB working set plus a delta — the CIDR'22 mmap-collapse-under-eviction finding
still governs us and is why the topology is explicitly resident rather than mmap-and-hope. Second,
the *cost* of capacity distribution is negative as well as unnecessary: sharding topology across four
machines multiplies the RAM line and the fixed per-host cost while doing nothing to the NVMe line
that is 96% of the bill (§6).

What we *do* need distribution for is availability, and here the immutable-artifact design pays off
in a way no reader stated: **a read replica of an immutable base is a file copy, not a consensus
protocol.** No Pregel supersteps, no vertex-cut mirror replication, no distributed PPR — the failure
mode PowerGraph documents (communication on a *fixed* Twitter-scale graph growing ~5 GB → ~33 GB as
machines went 8 → 64) and HoVerCut's ~360× slowdown going from 2 local processes to 256 remote
workers simply cannot occur, because nothing crosses a machine boundary at query time. Cold-start
arithmetic: 15.47 GB of topology fetched from object storage at ~1 GB/s is **~15 seconds** to a
serving replica, with payload warming lazily from NVMe afterwards. That is the answer to the failure
reader's Cloudflare-shaped objection (36-hour outage, Nov 2 2023, because several products depended
*exclusively* on infrastructure in one facility): replicate the artifact, not the algorithm.

Full-corpus batch work is the one genuinely distributed job, and it should be an embarrassingly
parallel map-reduce over shards, never a BSP/GAS engine — communication O(shard boundaries) once,
rather than O(iterations × h-relation) every superstep.

---

## 3. Tenancy: the boundary moves out of the OS and into our code

The tenant arithmetic is uncomfortably tight and it is *our own* prior measurement that closes it.
3×10⁹ nodes at ~10⁶ nodes/tenant implies **~3,000 tenants**; the current database-pair-per-tenant
model was measured collapsing at **~2,730 tenants** on file-descriptor exhaustion (97 MB / 515 files
/ 384 fds per *empty* workspace; 2,730 × 384 ≈ 1.05M fds). The isolation redesign is therefore forced
by the same scale arithmetic driving everything else, not chosen. L4's namespace-per-tenant CSR with
one ranged GET takes descriptors from ~10⁶ to O(1).

But that trade has a cost the security reader identifies correctly: **the tenant boundary stops being
an OS/database boundary and becomes an application-code base+extent check.** Three consequences,
ranked by how badly they bite:

1. **The L1 centroid pyramid must be built strictly per-namespace.** ACORN's mechanism (search-scope
   expansion under a selective predicate) means a pooled cross-tenant pyramid would make tenant A's
   traversal depend on tenant B's vectors as waypoints — a correctness leak *and* a population-size
   timing side channel. This is not a tuning decision; it is a hard partition.
2. **The base+extent register must be established once at request entry from the session's
   workspace_id and never re-derived downstream.** Our codebase already has exactly this pattern (the
   `auth.context` contextvar, and the §0x lesson that every subprocess must inherit it), and the
   documented historical failure was precisely a subprocess reading the *global* KG. The ranged-GET
   confused-deputy risk is the same bug with a smaller blast radius per occurrence and a larger one
   per class.
3. **SOC 2 evidence changes shape.** Auditors are used to evaluating an OS-level database boundary;
   "checked base+extent register plus property-based fuzz testing" is a different evidentiary
   artifact. Whether it is accepted is an open compliance-process question, not a technical one.

**On erasure, I disagree with the security reader's framing and the correction matters.** The 84 GB
uniform-AEAD figure is compared against the topology budget — but authenticated encryption belongs on
the *payload record*, which lives on NVMe in a 4 KB sector. **28 bytes on a 4,096-byte sector is 0.68%
overhead**, i.e. ~82 GB of NVMe at $0.27/GB-month = **$22/month**, entirely affordable. The 84 GB
objection is correct only for per-node AEAD on the *resident* tier, which nobody needs. So the
recommendation splits cleanly: **do not authenticate topology per node; do encrypt payload records,
because that is exactly where the sensitive material is.** Vec2Text recovers 92% of 32-token inputs
exactly from the embedding vector alone (Morris et al., EMNLP 2023; 94.0% exact match / 97.9 BLEU on
GTR-base per Zhuang et al. 2024), so the co-located vector is as sensitive as the source text and must
share its erasure boundary and its DEK.

One economic correction on key management: **per-tenant KMS keys cost more than the machine.**
3,000 KEKs × $1/key/month = **$3,000/month**, versus a total optimised infrastructure bill under
$1,100 (§6). And crypto-shredding needs per-*subject* DEKs, which is far more than 3,000 keys — so
they cannot live in KMS at all. The only affordable construction is standard envelope encryption:
per-subject DEKs stored locally and wrapped under a small number of KMS KEKs (O(shards), not
O(tenants) and certainly not O(subjects)); shredding a subject deletes the wrapped-DEK row. Selective
scope — person/customer-typed entities plus their MENTIONS/SHARED_ENTITY closure, enumerated by
reusing L2's own local push rather than a corpus scan — keeps the DEK population tractable.

---

## 4. Time is an independent axis, and exactly one budget line grows on it

This is the finding the readers set up but none stated. Every capacity number in §1 scales with N.
**The bi-temporal storage line scales with corpus *age*.** An edge costs 4 bytes (a creation stamp)
until the first time it is superseded, after which it needs full interval-index treatment forever. The
supersession fraction *f* is therefore monotonically non-decreasing in time, and the split design's
sensitivity — **12.6 GB at low *f*, 18.1 GB at plausible *f*, 48.5 GB at high *f*** — is a *forecast
over time*, not a design choice. At the 24 GB floor with 4.7 GB free, even the low-*f* case does not
fit resident; the whole family only fits at 64 GB, and the high-*f* case never fits.

Which is why the ephemeral construction is not merely cheaper but architecturally necessary: build
the AITTI-class index **over the 223,560-edge push frontier at query time** (~4.0×10⁶ comparisons,
low single-digit milliseconds, DERIVED not measured), never over the corpus. Time-respecting ACL push
is free by construction — a validity-overlap test can only *reject* a relaxation, never add a push, so
the O(1/(α·ε)) bound is preserved exactly. What is *not* free and is unmeasured is the **recall**
effect: gating relaxations changes which nodes the same budget reaches, and that must go through
`bench_retrieval.py`, not be assumed.

Operationally this yields a metric nobody currently tracks: **measure *f* now on `kg_edges` claim-slot
history — it is one query — and forecast d(RAM)/dt from it.** It is the only term that can silently
cross the 24 GB line while node count stays flat.

A related delta-sizing result falls out of the same axis. The MPH is built over a static key set, so
appends need a two-tier (static MPH + mutable delta hash) lookup. To keep the delta hash under ~1% of
the corpus (3×10⁷ entries, ~0.96 GB at 16 B/entry), at SPFresh-class ingest of ~600 inserts/s the
merge interval is capped at 3×10⁷/600 = **50,000 s ≈ 13.9 hours**. **Daily base-delta merge is forced
by delta-hash sizing alone**, independently of any recall argument — a genuinely new constraint from
composing the streaming and failure-mode readers.

Finally, the three "delta" concepts must not be conflated. **Topology delta (new edges) and temporal
supersession share one append-only structure** — a supersession is a write to the same edge row's
claim slot, and both are satisfied by a query-time union with read amplification 2. **The vector-index
delta cannot join them**, because a new point must be bidirectionally reachable from old points for
navigability; its problem is write amplification, not read amplification, and it needs SPFresh's LIRE
discipline (~20 vector-distance evaluations per insert, no term in N) rather than FreshDiskANN's
StreamingMerge, whose own §5.4 complexity analysis makes Delete and Patch full O(|P|) SSD scans —
derived to collapse sustained ingest from a measured 1,800/s (800M points, 96 threads) to **~100/s at
3×10⁹ on 8 cores, an ~18× fall**.

---

## 5. Failure: the dominant risk produces no error at all

Nothing in the L0–L4 design as described detects the two documented mechanisms of **silent recall
collapse**: embedding-model drift across a corpus (OpenAI's text-embedding-3 family occupies a
distinct vector space from ada-002, announced 2024-01-25) and delete-tombstone accumulation in a graph
index (a real 3 TB → 96 GB production migration reports the graph filling with routing edges through
dead nodes). Liveness and latency dashboards stay green throughout. The failure reader's honest
conclusion is that no cheap always-on drift alarm exists in the literature.

**We can do better than the literature here, and specifically because the base is immutable.** In a
mutable HNSW, drift leaks in continuously and there is no natural gate. In CARTOGRAPH, **drift can
only enter at a promotion boundary or through the bounded delta** — so the evaluation chapter's canary
panel (a few hundred fully-pooled multi-hop questions) plus prediction-powered inference
(Angelopoulos et al., *Science* 382, 2023) becomes a **promotion gate**: score the panel against every
candidate base, and refuse promotion if the PPI 95% confidence interval on recall excludes the
incumbent's point estimate. At our measured 31 ms/query that is ~10 seconds of compute to gate a
multi-day rebuild. PPI is the right instrument precisely because it stays valid regardless of judge
quality — a miscalibrated grounding judge *widens* the interval rather than invalidating it. The same
panel run hourly against base ∪ delta covers the continuous path. Two readers, neither of whom
proposed this; it is the cheapest available answer to a gap the literature calls open.

Three more operational requirements follow from the same reader set. **Checksums must be re-validated
on load, not only on write** — the best-documented real corruption (Elastic/Lucene, a four-condition
concurrency race dropping a `.kdi` sub-file) was invisible to online queries and found only by an
offline check, taking three days and `stress-ng` to reproduce. **L1 centroid warm-up needs a
memcache-style lease/single-flight guard** (Nishtala et al., NSDI 2013) because every restart and every
promotion is a synchronised cold-cache event across replicas. And **the merge path must be stress-tested
under live query load** — no source found tests it, and it is the one place where the corruption class
and the drift class can occur simultaneously.

The rebuild economics complete the picture. A from-scratch base is a **multi-day offline job**:
DiskANN-class graph construction extrapolates to a 30–42 hour *floor* at 3×10⁹ on more cores than we
have; recursive-bisection layout is ~92-hour-class; BP co-access clustering measured 2,800 machine-hours
at 10⁹ on a graph ~100× denser than ours (extrapolating to a bounded 78–600 machine-hours in our sparse
regime — a derivation across a two-order-of-magnitude density gap, not a measurement). Therefore
**crypto-shred plus tombstone is the only mechanism that can meet a 30-day erasure deadline**, and the
rebuild cadence becomes a monitored compliance SLA rather than a maintenance preference: weekly rebuild
bounds shred-to-physical-removal at 7 days, comfortably inside 30.

---

## 6. Cost: the rerank vector is 96% of the 96%, and it is also the privacy hole

At 3×10⁹ nodes the cloud bill is **$3,378/month, of which NVMe payload rent is $3,240 (96%)** and RAM
is $138 (4%) — and with the §1 correction the RAM line is smaller still (17.27 GB × $4.85/GB-month =
**$84/month**, 2.5%). Per tenant that is **$1.13/month** at 3,000 tenants. The architecture's RAM/NVMe
split matches the cost structure almost exactly, and the crossover is set by touch count per query,
not by a $/GB curve: topology's ~81,000 touches/query would cost ~6.1 s on NVMe versus ~8.1 ms in RAM,
while payload's ~60 touches costs 4.5–9 ms either way.

Follow the 96% down one level and a lever nobody in the reader set identified appears. The payload is
4 KB/node × 3×10⁹ = 12 TB — and **a 768-d fp32 vector is 3,072 bytes, 75% of that sector.** The
co-located full-precision vector exists so that rerank is exact (DiskANN's own design point). Replace
it with Extended RaBitQ at B=7 (768 × 7/8 = **672 bytes**, published >99% recall at 4.5× compression)
and the sector drops to ~1 KB, packing four nodes per 4 KB page:

| Sector | Payload | Cloud NVMe | 3 replicas |
|---|---|---|---|
| 4 KB, fp32 co-located (current) | 12 TB | $3,240/mo | $9,720/mo |
| 1 KB, Extended RaBitQ B=7 | 3 TB | **$810/mo** | $2,430/mo |

That is a **~74% reduction in total COGS** ($3,378 → ~$1,020/month; ~$0.34/tenant) for a published
<1% ANN-recall cost. It also *gates the availability decision* in §2, since replication multiplies the
dominant line: three replicas at fp32 cost more than the entire optimised single-copy system.

And the same change closes the §3 privacy exposure. Zhuang et al. (2024) measure embedding inversion
against product-quantised vectors collapsing to **0.0% exact match / 2.2–2.5 BLEU**, against 92–94% for
full precision. **Compressing the co-located rerank vector simultaneously removes 74% of COGS and the
Vec2Text attack surface** — the single highest-value experiment in the entire program, answerable in an
afternoon on our existing pooled-judgment harness, with a $2,490/month price tag attached to the answer.
The honest caveat: >99% recall is measured on ANN top-k, not on our end-to-end nDCG@10 = 0.846, and that
is exactly what the experiment must measure.

Two smaller cost notes. **The lexical leg is entirely unbudgeted**: our shipped retriever fuses dense +
BM25 + graph, but the memory model budgets only topology and centroids. At our measured 89-char average
`normalized_text` (~15 unique terms/node), 4.5×10¹⁰ postings at BP-ordered PEF ~4.18 bits gives
**~23.5 GB** — it does not fit RAM and must be NVMe-resident, which is fine (5–10 sequential ranged
reads per query, ~$6/month) but must be *designed*, not discovered. And **cold-tenant payload tiering to
object storage** ($0.023 vs $0.27/GB-month, 11.7×) is the next lever after sector compression: 20% of the
corpus cold saves ~18% of the bill.

Self-hosted bookends the range at roughly 5.7× cheaper (~$595/month unoptimised, ~$181/month with B=7
sectors, ~$0.06/tenant), though the 3× loaded-TCO multiplier behind that is an unsourced industry rule
of thumb and 2026's DRAM/NAND price shock (55–120% QoQ) could move every $/GB figure 2× in either
direction. Embedding compute is a rounding error at every scale tested and deserves no further attention.

---

## 7. Kill criteria and tripwires

- **Distribute only if a single tenant exceeds ~4×10⁹ nodes (24 GB box) or ~12×10⁹ (64 GB).** Corpus
  size is not the trigger; the largest tenant is. Track it per-tenant, not fleet-average.
- **Never materialise anything globally that can be computed over the ACL frontier.** Bi-temporal
  intervals, erasure closures, coverage estimates: 3.7 MB transient beats 73.5 GB resident.
- **Merge base+delta at least daily**, forced by MPH delta-hash sizing at 600 inserts/s, before any
  recall argument is considered.
- **Refuse a base promotion whose canary-panel PPI interval excludes the incumbent's recall.** This is
  the drift alarm the literature says does not exist; the immutable design is what makes it possible.
- **Measure *f* (supersession fraction) this week.** It is the only budget line that grows without the
  corpus growing, and the 12.6 → 48.5 GB spread decides whether 24 GB is viable at all.
- **Run the B=7 sector experiment before any other cost work.** $2,490/month and the Vec2Text surface
  ride on one recall measurement.
