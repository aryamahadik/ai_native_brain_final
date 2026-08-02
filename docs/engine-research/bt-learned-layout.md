# Learned page prediction / access-driven layout for a resident CSR graph — prior art audit

## Verdict up front

The mechanism as literally proposed — "order a graph's vertices by observed query
co-access via recursive bisection over the query × node bipartite graph" — **is not
novel. It is in production.** Facebook's Social Hash Partitioner (SHP-2 variant,
Kabiljo, Karrer, Pundir, Pupyrev, Shalita et al., VLDB 2017, arXiv:1707.06665)
builds exactly this bipartite graph (vertices = data items + queries, hyperedges =
"which items does this query touch") and partitions it with recursive bisection,
citing Dhulipala et al.'s KDD 2016 compression-bisection paper by name for the
bisection machinery itself. It has run at Facebook scale since ~2016–17 and the
blog/paper report cutting query fan-out from 40 servers to 10 and a >50% production
latency/CPU reduction from doing so.

What is **not** covered by SHP, and not covered by Dhulipala either, is the specific
combination this project needs: a **single resident process** (not a distributed
shard fleet) jointly optimizing **CSR compression bits/edge** and **OS/CPU page-hit
rate for a local-push PPR traversal**, where the touched-set per query is a small,
query-conditioned frontier rather than "all neighbors of an object." That narrower
combination looks genuinely open — but it is an empirical/systems contribution
(apply two known bisection objectives jointly, on a new workload shape, and measure
the Pareto frontier), not a new theorem or algorithm. Below is the evidence for both
halves of that claim.

## Half 1: recursive bisection for compression (structural, not query-driven)

Dhulipala et al., "Compressing Graphs and Indexes with Recursive Graph Bisection"
(KDD 2016; arXiv:1602.08820) reorders vertex IDs in social/web graphs and document
IDs in inverted indexes to minimize a cost function over the *gaps* between
consecutive neighbor/posting IDs after renumbering — smaller, more clustered gaps
compress better under delta+γ/δ coding. The paper's own framing is that graph
reordering "increases the locality of the representation," which is why the same
technique is reported to help both compression ratio and, incidentally, traversal
locality for graph-analytics workloads. Critically: **the signal driving the
bisection is the graph's own adjacency (or the index's own term–document
incidence) — never an external access/query log.** I could not machine-extract the
paper's exact numeric bits/edge figures in this session (the PDF text layer did not
extract cleanly through WebFetch), so any bits/edge number attributed to it below
should be read as recalled-from-general-knowledge and flagged unverified, not as a
confirmed quote.

The reason structural bisection "for free" also helps graph-analytics cache
locality (BFS, PageRank, WCC — the workload class targeted by the whole
Gorder/Rabbit-order/CAR/"Optimizing Cache Performance for Graph Analytics"
lineage, Zhang et al. arXiv:1608.01362 and successors) is a coincidence of the
workload, not a general law: analytics traversal *walks the same edges* that the
compression is defined over, so an ordering that clusters adjacent IDs also
clusters temporally co-accessed IDs. **That coincidence does not hold for a
query-driven retrieval workload.** Two nodes can be topologically adjacent yet
almost never co-touched in the same local-push run (a low-trust or hub edge we
explicitly discount, per our own §0ba hub guard), while two structurally distant
nodes can be co-touched by many different queries because centroid routing seeds
both of them independently for a shared topic. The touched-set for one query in
our system is not "walk my graph neighbors" — it is a small, semantically selected,
saturating frontier from local push, weighted by resistance and gated by a hub
guard. This is exactly the asymmetry the task brief names ("geometry cannot bound
the search... but graph structure can — no theory connects them"): here the
**topology graph and the query-co-access graph are two different graphs on the
same vertex set**, and nothing in the literature I found establishes how far apart
their optimal orderings are for a PPR-style retrieval workload specifically.

## Half 2: recursive bisection on the query × node bipartite graph (query-driven, not compression-driven)

Kabiljo et al. (VLDB 2017) construct precisely the object the task brief proposes:
a hypergraph with data vertices plus one hyperedge per observed query spanning the
items it touched. Their SHP-2 variant runs recursive bisection with log₂k levels
over this structure — the same algorithmic family as Dhulipala's, applied to
query-derived input instead of structural input — explicitly citing Dhulipala for
the bisection technique. Their objective is **probabilistic fan-out**:
minimize (1/|Q|) Σ_q Σ_{i=1}^{k} [1 − (1−p)^{n_i(q)}], where n_i(q) is the count of
q's data items landing in shard i and p is the per-shard contact probability — i.e.
minimize the expected number of *distributed shards* touched per query, not bits of
encoding and not single-machine page/cache-line residency. The paper reports no
compression measurement and no single-node memory-hierarchy analysis; it is a
sharding system for a distributed KV/graph store. So the mechanism the brief
describes is real, published, and deployed — it simply optimizes a different
downstream metric (distributed fan-out) than the one this project cares about
(resident-CSR bytes/edge and OS-page/CPU-cache-line hit rate for a *saturating
local-push*, not a flat lookup).

## The adjacent literature, surveyed to bound the gap

- **Document-ID reassignment for inverted-index compression** (Silvestri &
  Orlando; Blanco & Barreiro; Shieh et al. — titles confirmed to exist, full text
  not deep-read this session) reorders document IDs to shrink posting-list gaps,
  but the similarity signal is **content** (term-vector clustering, URL string
  sort, or a TSP over cosine similarity) — not observed query logs or click
  co-occurrence. Even inside IR, "reorder to compress" and "reorder by workload"
  have historically used *different* signals; nobody in this line uses the actual
  query stream as the reordering key.
- **Workload-aware knowledge-graph partitioning** (WawPart, arXiv:2203.14888;
  WISE; AWAPart) cluster a query log first, then partition a KG to minimize
  cross-partition **joins** in a distributed RDF store. Same family as SHP in
  spirit (query-log-derived partitioning) but coarse-grained (which of k
  distributed nodes owns a triple), and again no compression objective and no
  single-machine paging analysis.
- **Learned cache replacement** (LeCaR, Vietri et al. FAST 2018; LRB / Learning
  Relaxed Belady, Song et al. NSDI 2020) is a genuinely different lever: it
  decides **what to keep in a fixed-size cache** given a *fixed external layout*,
  using access-history features to approximate Belady's oracle. It cannot fix a
  bad layout — if two co-accessed nodes sit on different pages, no eviction policy
  can make them share a cache line. Complementary to, not competing with, a
  layout-construction technique.
- **Learned prefetching** (Hashemi et al., "Learning Memory Access Patterns,"
  ICML 2018, arXiv:1803.02329) predicts the *next* hardware memory address from an
  access-history sequence (n-gram/RNN over addresses) to drive a hardware
  prefetcher. Dynamic prediction at the raw-address level, below any
  application-level graph abstraction — again orthogonal to static layout
  construction, and a 2025 follow-on line ("workload-aware buffer prefetching")
  confirms the field is still pursuing this as a *runtime* adaptation, not a
  static reordering.
- **Self-driving DB physical design** (data cracking / adaptive indexing, Idreos
  et al.; OtterTune/Peloton-style tuning) learns index *selection* and
  configuration knobs from workload observation — not vertex/edge physical
  placement inside a CSR.

None of these seven lines combine (a) a query-co-access signal, (b) a compression
objective, and (c) a single-machine page/cache-hit objective, at once.

## What exactly would have to be true (the proof obligation for a real contribution)

Let G=(V,E) be the resident topology and pi_S the ordering Dhulipala-style
structural bisection converges to under its log-gap cost C_gap(G, pi). Let B be the
bipartite query×node co-access graph observed on a training query stream, and pi_W
the ordering SHP-style bisection converges to under a page-granularity fan-out cost
C_page(B, pi) = E_q[ |{page(v) : v ∈ touched(q)}| ]. A joint contribution requires
showing a regime where **neither ordering dominates the other's objective** — i.e.
pi_S is not within a small constant factor of the C_page-optimum reachable by pi_W,
and pi_W is not within a small factor of the C_gap-optimum reachable by pi_S. If
instead the two orderings turn out to nearly coincide (because our local-push's
touched-set correlates strongly with structural adjacency, the way it does for
BFS/PageRank workloads), the joint objective collapses to the already-published
structural case and this whole direction is dead. A secondary, harder obligation
for an *algorithmic* (not just empirical) claim: the per-move gain computation in
Dhulipala's local-search bisection is O(1) amortized, which is what makes it scale
to billions of edges; a linearly-combined objective C_gap + λ·C_page must preserve
that amortized cost per move, or the "billion-node in 8 GB" constraint this project
operates under is violated by the very technique meant to serve it.

## The falsifying experiment (cheap — do this before writing any new code)

Measure the correlation between "is-edge-in-topology" and "is-co-touched-by-≥2
training queries" over our own already-logged local-push traces (CLAUDE.md
records exactly this kind of touched-node accounting from the ACL measurements).
If that correlation is high (say >0.7), query-driven reordering reduces to
structural reordering and buys nothing beyond running Dhulipala's published
algorithm as-is — **the whole premise is falsified in under an hour**, using an
existing bisection implementation (Dhulipala's BP ships in PISA/ds2i, or is
~200 lines to reimplement), our resident CSR, and a query log we already have (real
or drawn from the same benchmark sets already in use — LongMemEval/BEAM/LoCoMo
query pools). If the correlation is low, the two graphs are genuinely different and
a joint-bisection Pareto study (compression bits/edge vs. held-out page-touch
count, at 3 orderings: natural, structural-only, query-driven) is worth running —
expected gain there is bounded but not measured: our own ACL numbers show
touched-set size grows sublinearly (~N^0.65) and stays a small, concentrated
fraction of the worst-case bound, which is the precondition for a co-access layout
to pay off (concentrated hot communities reused across many queries); under that
assumption the ceiling is roughly touched-nodes/page-capacity fewer pages touched
per query versus a layout uncorrelated with query semantics — plausibly one order
of magnitude at ~100–250 CSR nodes/4KB page, but entirely contingent on the
correlation measurement above, which has not been run.

## What was searched (for audit)

DuckDuckGo queries run this session: "recursive graph bisection index compression
Dhulipala KDD 2016"; "workload-aware graph partitioning query co-access vertex
reordering"; "'graph reordering' 'query log' co-access cache locality vertex
ordering" (zero results); "query co-access graph vertex reordering cache
compression"; "Hashemi learned neural prefetching memory access prediction 2018";
"document identifier reassignment query log clustering inverted index compression
Silvestri"; "Facebook Social Hash Partitioner workload access log graph
partitioning"; "Kabiljo Karrer Pundir Pupyrev Shalita Social Hash Partitioner VLDB
2017"; "graph database buffer pool vertex placement workload-aware layout Neo4j
page hit rate"; "LeCaR learning cache replacement LRB learning relaxed Belady
eviction mechanism"; one further query hit a CAPTCHA and was abandoned. Primary
sources fetched: arXiv:1602.08820 (abstract), KDD subtopic page, arXiv:2203.14888
(WawPart abstract), the SHP Facebook engineering blog, and the full ar5iv HTML of
arXiv:1707.06665 (SHP, read in detail — this is the load-bearing source for the
verdict).
