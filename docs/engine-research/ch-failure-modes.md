# How CARTOGRAPH Fails in Production

Every chapter so far has asked what the system can do at 3e9 nodes. This one asks what it does
*wrong*, silently, at 3 a.m., six weeks after launch, when nobody is watching. The literature on
billion-scale ANN and graph systems is almost entirely about the happy path — recall@10, QPS,
bits/edge. The literature on how these systems actually break in production is thin, scattered
across engineering blogs and a handful of postmortems that happen not to be vector-search-specific
but are mechanistically identical. This chapter collects what is verifiable, is explicit about
what is not, and maps each failure class onto a specific layer of CARTOGRAPH (L0 CSR, L1 pyramid,
L2 ACL push, L3 packing, L4 tenancy).

The organizing claim, stated up front and argued below: **the dangerous failures in this class of
system are silent, not loud.** A crashed process pages someone in five minutes. A retrieval index
that returns confidently-wrong results at 40% of its design recall can run for months before anyone
notices, because nothing in the request path *asserts* correctness — it asserts latency and
liveness, and both look fine.

## 1. Silent recall collapse — the dominant risk, and it has no alarm

The single most consequential failure mode for CARTOGRAPH is not a crash. It is L1's four-level
community pyramid quietly serving stale or wrong routing decisions while p99 latency, QPS, and
uptime dashboards stay green.

Two independent, well-documented mechanisms produce this:

**Embedding drift after a model change.** OpenAI's public embeddings changelog (help.openai.com,
January 25, 2024) documents the introduction of `text-embedding-3-small`/`-large` as a *distinct*
vector space from `text-embedding-ada-002` — cosine similarity between an old and a new vector is
not meaningful, and OpenAI's own migration guidance is to re-embed the corpus, not to mix vintages.
This is not a hypothetical: a large, informal body of practitioner writing on "embedding drift"
(engineering blogs at tianpan.co, ertas.ai, and others, 2026) converges on the same operational
story — a team upgrades an embedding model for a genuine quality win on new queries, forgets that
half the corpus is still indexed under the old model, and retrieval quality degrades gradually and
non-obviously because *some* fraction of queries still land near their (stale) neighbors by
coincidence. There is no error, because there is nothing to error on: cosine similarity between two
vectors is defined and computable regardless of whether they came from the same model.

For CARTOGRAPH specifically: L4 is described as a "model-free encoder-only index," which defends
against *query-encoder* substitution (a different query-time model can still search the same
index) but does **not** defend against re-encoding the corpus itself with a new model — the
identical failure OpenAI's migration note warns about. L1's centroids are computed once, at build
time, over the base encoding. There is no mechanism proposed anywhere in L0–L4 that detects "this
delta-level insert was embedded by a different model than the base." **PROPOSED, not in the current
design:** a per-vector or per-shard model-version tag checked at merge time, and a drift monitor
that periodically re-scores a held-out sample of the corpus against both old and new centroids and
alarms on divergence — because nothing else in the architecture will.

**Tombstone garbage under deletes.** A detailed practitioner writeup (blog.wilsonl.in/diskann/,
describing a production migration from a sharded 3 TB-RAM HNSW cluster to a 96 GB DiskANN/CoreNN
deployment — a measured 40x RAM reduction) documents the mechanism precisely: classic HNSW does not
support true deletion. Deleted points are marked and filtered from results, but "as more and more
nodes are deleted, more and more of the graph is garbage" — the *graph edges themselves* still route
through dead nodes, degrading both recall and latency on every remaining live query, invisibly,
until a full rebuild. The same writeup gives the update-cost pathology CARTOGRAPH's L4 delta level
must confront directly: "inserting 10 vectors (<1 MB) into a 250 GB index requires copying the file
to a large machine" under the naive full-index-rewrite approach. FreshDiskANN (Singh et al., arXiv
2105.09613, Microsoft Research) is the published answer to exactly this: in-place streaming update
rules over a billion-point graph-based ANN index on a single workstation with an SSD and bounded
memory, sustaining thousands of concurrent inserts/deletes/searches per second per operation type
while holding >95% 5-recall@5, at a claimed 5-10x cost reduction versus periodic full rebuilds. This
is the closest published analog to what CARTOGRAPH's L4 "immutable base + ONE delta level" needs to
guarantee, and it is evidence the target is achievable — but FreshDiskANN's own framing concedes the
underlying problem (rebuild is "prohibitively expensive" at this scale) rather than eliminating it;
CARTOGRAPH's single-delta-level design pushes the unsolved part of the problem to **compaction**,
covered in §4 below.

**What breaks specifically at 3e9 that does not at 1e6–1e8:** at the scales most cited work measures
(FreshDiskANN and DiskANN top out published claims around 1e9), a full rebuild, however expensive,
is a bounded, schedulable operation — hours, on one workstation. At 3e9 nodes with a 26 GB
RAM-resident topology (per this project's own compression numbers) plus NVMe-resident payload, a
full re-embed-and-rebuild is a multi-day, multi-machine project, not routine maintenance. That
asymmetry — cheap detection is unsolved, and the fallback (rebuild) is no longer cheap either — is
the actual argument for building drift detection *into* the architecture rather than treating it as
ops hygiene.

## 2. Index corruption from concurrency, not hardware

The instinctive model of "index corruption" is bad disks or bad RAM. The best-documented real case
found for this chapter is neither. Elastic's own engineering blog (elastic.co/search-labs, "Lucene
index corruption: debugging & fixing a Lucene bug") describes a `CorruptIndexException` traced over
three days to a **race condition inside Lucene itself**: a specific ordering of (1) indexing a
points-value field, (2) a text field that throws during analysis, (3) opening a Near-Real-Time
reader concurrently with that failure, and (4) `SoftDeletesRetentionMergePolicy` doing its own
concurrent bookkeeping — together silently dropped an entire point-format sub-file (`.kdi`) from a
compound segment file. It was undetectable by any online query; it surfaced only when a later
consistency check computed a checksum over the segment and found the sub-file missing. Reproducing
it required `stress-ng` to manufacture enough thread contention for the race to fire reliably. The
fix was one line; finding it was not.

The transferable lesson for L0 is specific: **checksums must be validated on load, not only
computed on write**, and validation has to run continuously against live segments, not just at
backup/restore boundaries — because the corruption Elastic found was invisible to every serving
query and would have shipped wrong answers indefinitely without the offline check. CARTOGRAPH's L0
is described as an *immutable* CSR artifact, which removes Lucene's specific trigger (concurrent
in-place segment mutation) for the base layer — but L4's delta level and compaction step are exactly
where an analogous concurrent-writer race becomes possible again, because that is the one place in
the architecture where structure is still being mutated while queries may be reading it.

A second, unglamorous case for why **fixed-width IDs are a corruption vector at scale, not just a
capacity limit**: GitHub's public postmortem (via the danluu/post-mortems collection) for a May 2021
incident describes a foreign key on a `scoped_tokens` table hitting the INT32 ceiling, causing high
failure rates for Actions and Pages for over nine hours, requiring an emergency INT32→INT64 schema
migration under live load. Not a vector-index incident, but the identical class of failure
CARTOGRAPH's L0 already defends against by choosing u64 ordinals — useful evidence the choice is
correct, and a warning about the companion risk: a minimal perfect hash function is built over a
**static** key set, so every corpus append past the MPH's built-for cardinality is a rebuild-the-hash
event, not an insert. **DERIVED:** at 3e9 nodes with any meaningful daily ingest rate, an MPH
rebuilt on every batch of appends is not viable; the practical answer (consistent with L4's
"immutable base + delta level" split) is that the MPH covers only the immutable base and the delta
level uses a separate, mutable lookup structure — a two-structure lookup cost this project's other
chapters should account for explicitly rather than assuming uniform MPH-lookup cost.

## 3. Hot shards and thundering herds

Two well-established, independently-sourced mechanisms bear directly on L2 and L4.

AWS's own engineering blog series ("Scaling DynamoDB: How partitions, hot keys, and split for heat
impact performance," aws.amazon.com/blogs/database) documents that a single disproportionately
popular key or a skewed access pattern within one logical shard throttles the *entire physical
partition* that key lives on, regardless of the table's aggregate provisioned capacity — the classic
hot-partition failure of any range- or hash-partitioned store. For CARTOGRAPH's L4
namespace-per-tenant design (one ranged GET per tenant CSR), the direct analog is a single tenant
whose corpus or query volume is orders of magnitude larger than its neighbors on the same physical
NVMe range or the same io_uring queue — a "hot tenant" is structurally the same problem as
DynamoDB's hot key, and per-tenant ranged reads do not by themselves prevent one tenant's I/O
pressure from degrading another's tail latency if they share physical media.

Nishtala et al., "Scaling Memcache at Facebook" (NSDI 2013, pp. 385–398), is the canonical published
treatment of the second mechanism: the **thundering herd**, where a popular cached value expires (or
a cache is cold after a restart) and many concurrent requests simultaneously stampede the backend to
recompute it. Facebook's mitigation was a lease mechanism that lets exactly one client regenerate a
value while others wait or serve stale data briefly. This maps directly onto L1: MRL-64 int8
centroids are described as resident in RAM (1.8 GB) specifically so routing avoids disk, but a
process restart, a deploy, or an L4 compaction that invalidates cached routing state creates exactly
Facebook's cold-cache condition — every concurrent query in that window recomputes or re-fetches the
same routing structure at once. **PROPOSED:** the lease/single-flight pattern from the memcache
paper applies unmodified to L1's warm-up path; nothing in the current L0–L4 description mentions it,
and a cold restart under load is the one moment CARTOGRAPH's tail-latency numbers (measured warm, at
31 ms and similar figures elsewhere in this project) are least likely to hold.

The general shape of a **cascading dependency failure** is documented in Cloudflare's own postmortem
for the November 2, 2023 control-plane and analytics outage (blog.cloudflare.com): a single data
center's power failure took down Kafka and ClickHouse instances that several products depended on
*exclusively*, even though those products' own compute ran in a high-availability multi-region
cluster — the dependency had never been tested end-to-end for a full-facility loss, only for partial
outages, so the blast radius was discovered live. Outage window: 36 hours (11:44 UTC Nov 2 to 04:25
UTC Nov 4), with partial recovery to European DR sites at 17:57 UTC on day one. The transferable
point for CARTOGRAPH is architectural, not vector-search-specific: "topology RAM-resident, payload
NVMe" is a two-tier dependency by design, and if both tiers for the *same* shard live on one host
with no cross-host replica of the RAM-resident state, that host's failure is not "slower," it is
"that shard's queries have no answer" until a cold reload from NVMe — which, per §1's numbers, is not
instantaneous at billion-node scale.

## 4. The operational reality of rebuilding

The wilsonl.in writeup and FreshDiskANN's own stated motivation (§1) agree on the central
operational fact this chapter keeps returning to: **periodic full rebuild is the default failure
mode of every graph-based ANN system that was not explicitly engineered against it**, and it is
"prohibitively expensive" (FreshDiskANN's own word) at the scales this project targets. CARTOGRAPH's
"immutable base + ONE delta level" is a direct, reasonable answer to that — it bounds the mutable
surface to one structure instead of the whole index — but it converts the rebuild problem into a
**compaction** problem: at some cadence, the delta level must merge into a new immutable base, and
that merge is precisely the operation during which L0's corruption class (§2, concurrent mutation)
and L1's drift class (§1, model-version skew) both become live risks simultaneously, because it is
the one point in the pipeline where a new base is being constructed from old and new material at
once. None of the three source materials gathered for this chapter — the Elastic corruption
postmortem, the FreshDiskANN abstract, or the wilsonl.in migration writeup — describe a system that
tests this merge path under real concurrent load before it is needed in production; each describes
either an offline rebuild or a merge algorithm's steady-state behavior, not its failure behavior
under contention. **This is a genuine open problem for CARTOGRAPH, not a solved one borrowed from
elsewhere**: a compaction-time integrity check (checksums re-validated post-merge, per §2) and a
compaction-time drift check (a held-out recall sample scored against the new base before it is
promoted to serving, per §1) are both proposed here because nothing in the surveyed literature
supplies them off the shelf.

One further, lower-confidence data point is worth recording honestly rather than omitting. A
publicly posted incident writeup (despotak.github.io/stoichos, self-labeled "IR-2026-04-29") describes
a migration script that recreated a vector collection without acquiring a write lock, racing a
concurrently scheduled ingestion job; the vendor's own checksum validation caught the resulting
state corruption and forced the collection into read-only safe mode within seconds, with recovery
by replay from the most recent snapshot. **This chapter cannot independently verify the provenance
of that report** — it is not a first-party postmortem from a company with a public engineering blog
track record, unlike every other incident cited above, and it is presented here only because the
*mechanism* it describes (an unsynchronized rebuild racing live ingestion, caught by checksum, not
by any liveness or latency signal) is exactly the compaction-time race this section already argues
is unaddressed in CARTOGRAPH's own design. It should be read as illustrative of a plausible failure
shape, not as verified evidence that it has happened at this scale in this form.

## Summary: what this means for the design

Ranked by how quietly each one fails, and therefore by how much design attention it deserves
relative to how little published attention it gets:

1. **Embedding-model drift on the corpus (L1/L4)** — silent, no error signal exists today, and the
   only mitigation found in the literature (re-embed everything) becomes multi-day at 3e9 nodes.
   Highest priority; currently unaddressed in the architecture as described.
2. **Compaction-time races between L0 corruption and L1 drift (L0/L4)** — the one moment both classes
   of failure are simultaneously live; no surveyed source tests this path under contention.
3. **Cold-cache thundering herd on L1 routing state after restart/deploy** — a solved problem
   elsewhere (Nishtala et al.'s leases) that is not yet incorporated.
4. **Hot-tenant I/O contention under L4's shared-media namespace-per-tenant scheme** — the DynamoDB
   hot-partition pattern, not yet distinguished from the "one ranged GET per tenant" design as stated.
5. **Single-host coupling of RAM-resident topology and NVMe-resident payload for one shard** — the
   Cloudflare Nov-2023 pattern; a replication story for the RAM-resident tier is not yet specified.

None of these are reasons the architecture is wrong. They are the difference between a system that
is fast and correct on the day it ships, and one that is still both a year later.
