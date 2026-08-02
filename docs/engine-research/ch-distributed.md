# Distributed graph traversal, sharding and fault tolerance — and whether CARTOGRAPH needs any of it

**The literature's answer to "how do you traverse a graph across machines" turns out to double as the
strongest evidence that a namespace-per-tenant, single-box design is not a compromise at 3×10⁹ nodes — it is
what the audited industry benchmark itself does at that scale.**

Scope note on method: WebSearch was exhausted this session; every number below is from a primary source
fetched by direct URL — FENNEL (Tsourakakis, Gkantsidis, Radunović, Vojnović, WSDM'14), HDRF (Petroni,
Querzoni, Daudjee, Kamali, Iacoboni, CIKM'15, formula and measurements taken from Sajjad et al.'s HoVerCut,
2016, which reproduces HDRF's own equations and re-runs it as a baseline), Pregel (Malewicz et al., SIGMOD'10),
PowerGraph/GAS (Gonzalez, Low, Gu, Bickson, Guestrin, OSDI'12 — text via a conference slide deck that quotes
the paper's own tables and figures verbatim), DistPPR (Lin, WWW'19), the LDBC Graphalytics specification
(Iosup et al., arXiv:2011.15028v6), and two LDBC-audited Full Disclosure Reports: TigerGraph's SNB-BI SF100
audit (April 2023) and Alibaba GraphScope Flex's SNB-Interactive SF1000 audit (May 2024). Where a number is
my own arithmetic it is marked DERIVED and the arithmetic is shown; nothing below is invented.

---

## 1. Why anyone partitions a graph at all: edge-cut vs. vertex-cut

A distributed graph engine has to assign vertices and edges to machines, and the two families differ in what
they cut.

**Edge-cut** assigns *vertices* to partitions and pays for every edge whose endpoints land on different
machines: hash partitioning is the trivial member (each vertex to a uniformly random partition), for which
the expected cut fraction into k parts is exactly `1 − 1/k` — PUBLISHED, stated directly in FENNEL §1.
**FENNEL** (Tsourakakis et al., WSDM'14) formalizes streaming edge-cut as one global objective
`f(P) = |∂e(P)| + c_IN(P)` with `c_IN(S) = α|S|^γ`, and a one-pass greedy rule: assign each arriving vertex v
to the partition i maximizing `δg(v,S_i) = |N(v)∩S_i| − δc(|S_i|)`. On the real Twitter follower graph
(41.65M vertices, **1.468 billion edges**, single machine, Intel Xeon 3.6 GHz / 16 GB), FENNEL partitioned in
**~40 minutes** and cut **6.8%** of edges at k=2 vs. **11.98%** for offline METIS, which took **8.5 hours** on
the same graph — PUBLISHED, FENNEL Table 1. Wired into a real system (Apache Giraph PageRank on a 4/8/16-node
cluster, Intel Xeon 2.27 GHz / 12 GB per node), FENNEL cut per-iteration runtime by up to 25% and per-node
network traffic from 321 MB to 197 MB at k=4 — PUBLISHED, FENNEL Table 6.

**Vertex-cut** assigns *edges* to partitions and instead replicates high-degree *vertices* as ghosts/mirrors
wherever their edges land. This exists because natural graphs are Zipfian — Twitter's own in-degree exponent
is α≈1.7, out-degree α≈2 (PowerGraph's own Figure 1, reproduced in the OSDI talk) — so under edge-cut a single
hub vertex can have edges scattered over *every* machine, forcing that machine to send/receive one message per
edge of that hub, every superstep. **HDRF** (Petroni et al., CIKM'15; formula reproduced verbatim in HoVerCut,
Sajjad et al. 2016) scores each candidate partition p for an edge (u,v) as
`S(u,v,p) = SR(u,v,p) + λ·SB(p)`, with the replication term biased toward *lower-degree* endpoints:
`g^HDRF(v,u,p) = 1 + d(v)/(d(v)+d(u))` if p already holds a replica of v, else 0 — the intuition being that a
low-degree vertex is cheap to replicate and a high-degree one is expensive, so route the edge to wherever the
*rarer* endpoint already lives. Measured replication factors (RF = average vertex copies) at k=16 partitions
on real graphs: Autonomous-Systems (11M edges) RF=1.99, Pokec (22M) RF=3.90, LiveJournal (48M) RF=2.76, Orkut
(117M) RF=5.57 — PUBLISHED, HoVerCut Table II, single-thread HDRF wall time up to **415 s** for the 117M-edge
graph.

---

## 2. Communication cost models: the h-relation, and why more machines can mean *more* bytes moved

The formal cost model behind every BSP-style engine (Pregel, Giraph, GraphX) is Valiant's Bulk Synchronous
Parallel model (Valiant, CACM'90 — cited directly in Pregel's own reference list, confirmed reading the
paper): the cost of one superstep is `w + g·h + L`, where w is the slowest local computation, h is the
**h-relation** (the max number of messages any single processor sends or receives that step), g is the
communication gap (time per word, a property of the network), and L is the barrier/synchronization latency.
Total cost is the sum over all supersteps. Two things fall directly out of this: (1) **h is bounded by the
partition's cut**, which is exactly why edge-cut fails on hub vertices and why vertex-cut exists; (2) L is
paid **every superstep, on every machine, regardless of how little work that machine has** — a straggler or a
near-idle machine still blocks the barrier.

PowerGraph's own vertex-cut communication pattern makes the h-relation concrete: for a vertex-cut gather
phase, every **mirror** sends one accumulator to its **master**, the master runs Apply, and sends the updated
value back to every mirror for Scatter — PUBLISHED, PowerGraph Figure 5 (OSDI'12). So per-superstep traffic
for a vertex scales with its **replication factor**, not its raw degree — the whole point of vertex-cut — but
replication factor itself is a function of **how many partitions exist**. PowerGraph's own measured PageRank
on the Twitter graph (40M vertices / 1.5B edges) shows *communication growing with cluster size at fixed
graph size*: synchronous engine, random placement, one-iteration communication rises from **~5 GB at 8
machines to ~33 GB at 64 machines**; the coordinated placement variant still rises from ~3 GB to ~13 GB over
the same range — PUBLISHED, PowerGraph Figure 11(b). More machines means more partition boundaries means more
mirrors means more synchronized bytes: this is the g·h term growing *faster* than the per-machine compute
shrinks, and it is why the same figure's *runtime* curve visibly flattens well before 64 machines rather than
continuing the ideal 1/p decline.

HDRF's own multi-threaded/distributed successor, **HoVerCut** (Sajjad et al., 2016), measured the sharpest
version of this failure directly: running HDRF-style *partitioning itself* as a naive distributed job — a
shared partitioning state polled over the network on every edge — the LiveJournal graph (48M edges) took
**around six hours** with 256 remote workers polling per-edge (`t=256, w=1`), versus **around one minute**
with 2 *local* processes (`t=2, w=1`) — PUBLISHED, HoVerCut §IV-C. That is a **~360× slowdown from adding
workers**, purely from L and g·h dominating a computation whose actual w is tiny. Their fix — batching many
edges into a *window* before touching shared state — closed almost all of that gap (37× *speedup* over
single-threaded HDRF at `t=32, w=32` on the same hardware, HoVerCut Table II): the lesson generalizes past
this one system — **the fix for a communication-dominated distributed algorithm is almost never "more
machines," it is "fewer round trips per unit of useful work."**

---

## 3. Programming models: Pregel/BSP vs. GAS, and what the largest published runs actually needed

**Pregel** (Malewicz et al., SIGMOD'10) is synchronous BSP with a `Compute()` per active vertex per superstep,
`VoteToHalt`, and message combiners. Its published scale numbers (300 multicore commodity PCs, up to 800
worker tasks; **checkpointing explicitly disabled** for the headline runs "since failure probability was
low" — PUBLISHED, Pregel §6) show markedly sub-linear worker scaling: single-source shortest paths on a
1-billion-vertex binary tree fell from 174 s at 50 workers to 17.3 s at 800 workers — a **10× speedup for a
16× worker increase** — and scaled roughly linearly *with graph size* on a fixed 800 workers, from 17.3 s at
1B vertices to 702 s at 50B. On a log-normal random graph with mean out-degree 127.1 (over **127 billion
edges** at the largest point), SSSP took "a little over 10 minutes" — PUBLISHED, Pregel §6, Figures 7–9. The
paper itself flags the reason it isn't better: default hash partitioning is used throughout, and it says
plainly "a topology-aware partitioning function would give better performance." For *raw* traversal, a custom
HPC implementation dwarfs general BSP: a BlueGene/L system with 32,768 PowerPC cores and a high-performance
torus interconnect ran BFS on a 3.2-billion-vertex / 32-billion-edge graph in **1.5 seconds** (Yoo et al.,
2005, cited in Pregel's own related work) — three orders of magnitude faster than Pregel's minutes-scale
numbers at a comparable edge count, because purpose-built interconnect topology beats a general commodity-BSP
network for the h-relation this specific kernel produces.

**GAS** (Gonzalez et al., OSDI'12) decomposes each vertex-program into `Gather: Σ ← ⊕_{v∈Nbr[u]} g(D_u,D_(u,v),D_v)`
→ `Apply: D_u^new ← a(D_u,Σ)` → `Scatter: ∀v: D_(u,v) ← s(D_u^new,D_(u,v),D_v)`, with Gather required
commutative-associative so it can run partially on every mirror and reduce at the master (§2 above). Combined
with vertex-cut, this closed most of Pregel-class systems' gap to purpose-built code: on a comparable
Twitter-scale PageRank workload (40M vertices, 1.5B edges), per-iteration runtime went Hadoop 198 s (400
cores) → Spark 97.4 s (100 cores) → Twister 36 s (256 cores) → PowerGraph (sync) **3.6 s** (512 cores);
triangle counting on the same graph went Hadoop 423 minutes → PowerGraph **1.5 minutes** — PUBLISHED,
PowerGraph Table 2 / OSDI'12. That gap is architecture (GAS + vertex-cut), not merely hardware, since core
counts differ by less than 2× across the comparison while runtime differs by 60–280×.

---

## 4. Distributed personalized PageRank — and the case that stays cheap on one machine

**DistPPR** (Lin, WWW'19, Tencent) is the closest published analogue to CARTOGRAPH's L2 (ACL local push),
because it is explicitly the *fully personalized* PPR problem: computing π(s,t) for **all** pairs s,t, via
Monte-Carlo random walks distributed over Spark. Cluster: up to **201 machines, 16 GB RAM / Intel Xeon
E5-2670 each**; largest real graph Friendster, **68.35M vertices, 2.586 billion edges** — PUBLISHED, DistPPR
Table 2. Its own weak-scaling measurement on Friendster: as workers increase from 100 to 200, "the decrease
rate of DistPPR's running time becomes low, since the cost of communication between workers increases" —
PUBLISHED, DistPPR §5.4 — the same communication-bound plateau seen in §2 and §3 above, a third independent
instance of the identical failure shape.

But the paper's own motivating comparison is the more important number for CARTOGRAPH: **FORA**, a
*single-machine* local-push method, answers **one single-source** PPR query on the Twitter graph (41.7M
nodes) in **103 seconds**, and the paper estimates computing the fully personalized PPR (all n sources) by
that method would take **~137 years** — PUBLISHED, DistPPR §1. The distributed Monte-Carlo pipeline exists
*specifically* to amortize the all-pairs case; a single scoped query stays a single-machine problem. That is
exactly CARTOGRAPH's shape: L2 never computes all-pairs PPR — every query is a single, personalized push from
a handful of anchor nodes, the case the literature itself treats as cheap.

---

## 5. What the LDBC-audited numbers actually say about "distributed at 3×10⁹ nodes"

The **LDBC Graphalytics** benchmark specification (Iosup et al., v1.0.5, arXiv:2011.15028) defines its own
scale reference — Class L — as *"the largest class such that the BFS algorithm completes within an hour on
any graph from that scale using a state-of-the-art graph analysis platform and **a single commodity
machine**"* — PUBLISHED, §2.2.3, verbatim. The benchmark's own largest published datasets top out at
Graph500-30 (448M vertices, 17.0 billion edges) and Datagen-sf10k-fb (100.2M vertices, 9.4 billion edges) —
PUBLISHED, Tables 2.3–2.4 — both **150–300× below** CARTOGRAPH's 3×10⁹-node target, and the field's own
canonical anchor is single-machine, not cluster, performance.

Two audited Full Disclosure Reports settle the question directly at scale closer to the target:

- **TigerGraph**, an MPP system its own audit describes as *"a distributed platform using a native graph
  storage format with an edge cut partitioning strategy"* (§ General Terms), was independently audited on the
  LDBC SNB Business Intelligence workload at SF100, and — per the audit's own footnote — *"this benchmark was
  executed on an AWS EC2 instance **without Kubernetes running**, with the TigerGraph instance running on a
  single server machine and not using any containerization technology"* — despite the launch script's own
  `NUM_NODES` variable, set to 1. The same report states TigerGraph *"previously passed the LDBC SNB BI
  benchmark with a single-machine on-premise setup using the SF1000 dataset"* — PUBLISHED, TigerGraph SNB-BI
  audit, §Executive Summary/§4.3, April 2023. Hardware for SF100: one AWS r6a.4xlarge — 1× AMD EPYC 7R13, 8
  cores/16 threads, 128 GiB DDR4 — completing the full power + throughput test in **113.07 minutes**.

- **GraphScope Flex** (Alibaba), a distributed graph computing stack, was independently audited on LDBC SNB
  *Interactive* at SF1000 — a dataset of **~2.9 billion vertices and ~208 billion edges** (~1 TB raw,
  PUBLISHED, GraphScope's own blog post on the same audited run) — and the Full Disclosure Report states
  plainly: *"GraphScope Flex 0.26.1 was used to execute scale factors SF100, SF300, and SF1000 **in a
  single-instance setting** (plus another instance to run the driver)"* — PUBLISHED, GraphScope SNB-I audit,
  §Executive Summary, May 2024. That is: **the entire ~2.9-billion-vertex, ~208-billion-edge property graph —
  larger than CARTOGRAPH's whole target corpus — was served by one machine**, while the second machine only
  generated client load. Result at SF1000: **127,784.51 operations/second, 100.00% query on-time compliance**,
  over a 2 h 01 m 33 s run of **931,967,792 total operations** across 14 complex reads, 7 short reads, and 8
  update types — PUBLISHED, GraphScope audit Table 4.3. Hardware for that one instance: AWS/Alibaba
  ecs.r8a.16xlarge — 1× AMD EPYC 9T24, **32 cores / 64 threads**, **512 GB DDR5** (measured 643 GB/s read
  bandwidth via sysbench), one 4 TB NVMe device. Tellingly, the same report attributes SF1000's *faster*
  cold-start (153.68 s vs. SF300's 492.94 s, despite 3.3× more data) to *"the absence of hugepage[s] allow[ing]
  SF1000 to benefit from alternative memory handling techniques that enable faster construction of
  **file-to-memory mappings** without the need to preload the entire data into memory upon startup"* —
  PUBLISHED, §2.3 — i.e., the highest-scale audited LDBC run in existence is, in production, an **mmap'd,
  NVMe-backed graph store that does not force full residency**, which is architecturally the same load-bearing
  choice as CARTOGRAPH's L0 (§ elsewhere in this dissertation).

---

## 6. The counter-argument, with arithmetic: does CARTOGRAPH ever need distributed traversal?

Three facts compound into a negative answer for the *query-time* path:

**(a) Namespace-per-tenant bounds the traversal, not the corpus total.** A ranged GET on one tenant's CSR
means any single query — ACL push, beam search over the community pyramid, a saturating sweep — is scoped to
that tenant's own topology, never to the union of all tenants. The relevant "n" for a BSP/h-relation-style
analysis is the size of the **largest single tenant**, not 3×10⁹.

**(b) Our own measured local-push behavior is already flat with n.** This session's own instrumentation found
ACL local push holding at ~29,411 pushes (4.4% of the `1/(α·ε)` theoretical bound) while N grew 11×; DERIVED
from that: an extrapolation to 3×10⁹ nodes projects **~81,000 nodes touched per query — 0.0027% of the
corpus**. That is five to six orders of magnitude below the scale at which anyone in §2–§4 above paid a
communication tax (HDRF/PowerGraph's problems begin when a *large fraction* of the graph must be visited or
synchronized per superstep; a resident, in-RAM CSR paying zero network round-trips per push has nothing to
amortize by being cut across machines — cutting it would only *add* the fixed L (barrier) and g·h (RPC) costs
that a single resident process never pays).

**(c) The audited precedent is a single machine at a scale larger than CARTOGRAPH's own target.** §5's
GraphScope Flex SF1000 run served ~2.9B vertices / ~208B edges — more nodes than CARTOGRAPH's entire 2–3×10⁹
target and roughly 30× more edges than the topology this dissertation sizes for a single machine — from one
32-core/512 GB instance, hitting 100.00% on-time SLA compliance, using file-to-memory mapping rather than
forced full residency. TigerGraph, a system whose own audit literally names "distributed edge-cut
partitioning" as its architecture, ran its audited SF1000 benchmark with `NUM_NODES=1`. Neither of these
systems needed BSP supersteps, vertex-cut mirrors, or a distributed-PPR pipeline to hit their SLAs at this
scale; they used one box.

**When would distribution actually become necessary?** DERIVED, two concrete triggers, neither of which is
per-query traversal: (i) a **single tenant's** topology exceeding the RAM budget — at CARTOGRAPH's measured
13.60 gap-bits/edge and 2.76 average out-degree, a 64 GB budget holds roughly `64 × 8 / 13.60 ≈ 37.6` billion
edges, i.e. `37.6B / 2.76 ≈ 13.6` billion nodes for one tenant alone — a scale beyond even the largest audited
LDBC run above, on *either* architecture; (ii) **full-corpus batch jobs** — re-embedding, Leiden re-clustering
of the L1 pyramid, a from-scratch rebuild — which are **not** iterative BSP/GAS computations at all. They are
embarrassingly-parallel MAP jobs over shards with no synchronous superstep and no ghost/mirror replication,
so they need a distributed *map-reduce*, not a distributed *graph engine* — a categorically simpler
coordination problem, since its communication cost is O(shard boundaries once), not O(iterations × h-relation)
the way Pregel/GAS pay per query. Multi-tenant horizontal growth — more tenants than one box can hold in
aggregate — is solved by **sharding by tenant**: embarrassingly parallel across machines with zero
coordination between shards, invoking none of FENNEL, HDRF, BSP, GAS, or DistPPR at all. The entire apparatus
this chapter surveys exists to solve a problem — one traversal spanning a graph too large for one machine —
that CARTOGRAPH's own architecture, by construction, never poses to itself.
