# Temporal Knowledge Graphs at Billion Scale: Indexes, Compaction, Temporal PPR, and the Computed Cost of Bi-Temporal Validity

**Scope note.** Chapter 22 already covers Graphiti/Zep's LLM-adjudicated edge invalidation, the
AeonG current/historical split (5.73× storage, 2.57× latency, 9.74% tax — re-verified below from the
primary source), the claim-slot/`SUPERSEDES` design, and intent-conditional presentation. This
chapter does **not** repeat that; it covers the four things left open: the **algorithmic machinery**
of time-travel processing (interval trees, not "add four columns"); **compaction** with real
multi-billion-edge numbers; **temporal PPR** at scale, including why both published approaches are
memory-infeasible at 3e9 nodes; and — the assigned deliverable — a **computed** storage/query cost for
true bi-temporal validity (two independent interval dimensions, not the current/historical binary
partition ch. 22 already solved cheaply).

---

## 1. What a "time-travel query" actually costs: interval trees, AITTI, MVBT

A bi-temporal record carries **two** interval dimensions — valid time `[t_valid_from, t_valid_to)`
(when the fact was true in the world) and transaction time `[t_tx_from, t_tx_to)` (when the database
recorded it) — plus, for a KG edge, whatever scalar attributes it carries (confidence, weight).
Classical database theory treats these very differently, and the difference is the whole design.

**Transaction time is append-only by construction**: a database never learns something before it
learns it, so transaction-time intervals nest into a single chronological chain per object rather
than overlapping arbitrarily. The classical **Multiversion B-tree (MVBT, Becker et al.)** exploits
exactly this: for `N` updates it holds **O(N) total space**, each version split/merge is **O(1)
amortized** (a 2026 follow-up on MVBT concurrency control, arXiv:2606.09133, restates this and adds
MVCC: "the amortized write cost of a single-write transaction is O(1)"), and a range scan at any
historical version `i` costs **the same as a plain B+-tree holding only version `i`** — transaction
time is free at query time once the chain exists. AeonG's anchor+delta scheme and LSMGraph's per-edge
timestamp + snapshot filter (§2) both re-derive this in a graph setting: **append-only time needs no
interval index, only a monotone filter.**

**Valid time is not append-only.** A fact can be asserted, corrected, backdated, or given a validity
window that closes in the past — genuinely arbitrary, overlapping intervals. This *is* the classical
"interval indexing" problem, and the state of the art for it in main memory is **AITTI** (Simatis,
Bouros, Amagata, Tsakalidis, Mamoulis, *AITTI: Augmented Interval Tree for Temporal Indexing*, SIGMOD
2027, sigmod27-aitti.pdf). AITTI is a backbone **interval tree** (median-of-endpoints construction,
`O(n log n)` build, `O(n)` space, `O(log n + K)` stabbing/range query for `K` results — the classical
Edelsbrunner/Preparata bound) whose *nodes* are each augmented with **RISH** (Range Index for 1-D and
3-sided queries on Horizontal segments), a cache-conscious multiway tree that unifies what would
otherwise be three separate binary structures (a sorted array plus two priority search trees) into
one columnar layout. The composite gives `O(log n + K)` query at each visited backbone node and
`O(log² n)` amortized update (backbone rebalancing at threshold λ=0.75).

This is the *right* shape for a bi-temporal edge, because AITTI already indexes **one interval
dimension crossed with one scalar attribute range** — exactly `[valid_from, valid_to)` crossed with a
confidence/weight filter, our edge schema. It is not designed for two independent interval dimensions
at once (§4). Measured on real data up to **169,290,307 records** (TAXIS — NYC taxi trips,
pickup/dropoff as the interval, fare as the attribute; the other four datasets span 778K–101M), the
**AITTI-RISH** variant uses **2,664.04 MB** at that scale — **16.50 bytes/record** (derived: 2664.04
MiB ÷ 169,290,307). Against the field:

| index (Table 6, C=1024) | memory @ 169.29M records | bytes/record (derived) |
|---|---:|---:|
| HINT+PF (state-of-art interval index + post-filter) | 1,942.71 MB | **12.03** |
| 3-d R-tree (space-transform baseline) | 2,713.94 MB | 16.81 |
| **AITTI-RISH** | 2,664.04 MB | **16.50** |
| aHINT (banded HINT + attribute) | 3,580.66 MB | 22.18 |
| RI-trees (Relational Interval Tree, the MVBT-adjacent classical baseline) | 19,469.27 MB | 120.60 |

AITTI-RISH is **not** the leanest on memory (HINT+PF wins there) but is fastest across selectivities
in the paper's own ablation, and **7.3× more memory-efficient than RI-trees** — the closest
production-lineage baseline — at real 169M-record scale. No dataset in this line reaches anywhere near
3e9; TAXIS is the largest, and the freshly-published MVCC-MVBT paper tests only **1M operations**.
Nobody in the temporal-indexing literature has been measured within three orders of magnitude of our
target. Everything past this point is extrapolation, stated as such.

---

## 2. Versioned storage compaction at real billion-edge scale

**AeonG (VLDB 2024, PVLDB 17(6), arXiv:2304.12212).** Anchor+Delta: a full snapshot ("anchor") every
`u_o` versions of an object, deltas in between; `u_o` is *update-frequency adaptive* — `τ₁·c` for
low-frequency objects, `τ₂·c` medium, `τ₂²/τ₁·c` high-frequency (Eq. 1) — so hot objects get sparser
anchors (more delta-chasing, less duplication) and cold objects denser ones (fast reconstruction).
Migration from current (Memgraph) to historical (RocksDB, SkipList by lifespan) storage is
**asynchronous**, piggybacked on MVCC garbage collection, never blocking a write. Historical-read cost
is `O(ι(n) + log(A_v) + u)` (`A_v` = avg anchors/vertex, `u` = bounded delta-chain length) —
logarithmic in anchors. Measured: **5.73× lower storage** than snapshot baselines (T-GQL, Clock-G),
**2.57× lower temporal-query latency**, and a **9.74% latency tax on ordinary current-state queries**
— the unavoidable price of any version metadata on the hot path. No node/edge counts or hardware specs
survive in the available extract; it is a design, not a scale proof.

**LSMGraph (PACMMOD/SIGMOD 2024, Yu, Gong, Tao, Shen, Yu, Luo, Zhou, Zhang, Liu, Zhang, Li, Yu) is the
scale proof.** It merges a write-optimized LSM-tree with read-optimized CSR: an in-memory `MemGraph`
(hashmap + edge arrays for the ~95% of vertices with ≤4 edges, skip lists for hubs) flushes into a
multi-level on-disk structure (`L₀…L_max`, capacity growing `T=10`×/level, up to five levels), each
level a CSR. **Versioning is transaction-time only, the MVBT pattern**: every edge carries an
insertion timestamp; a query pins a snapshot `τ` and reads only `ts ≤ τ` — **no interval structure at
all**, filtering is one comparison during the CSR scan that runs anyway. Compaction is **vertex-aware
leveled merging**: compacting `Lᵢ→Lᵢ₊₁` touches only `Lᵢ₊₁` segments sharing a source vertex with the
incoming batch — bounded, sequential, preserving CSR's per-vertex locality. Measured at **UK-2007:
105,153,953 vertices, 3,301,876,564 edges** (a real 3.3-billion-edge web graph, in-target scale), on
**16 hyperthreaded vCPUs, 128 GB RAM (cgroup-capped to 16 GB), two 1.7 TB SSDs, ~500 MB/s sequential**,
total footprint **≈50 GB**: **≈16.26 bytes/edge on disk including topology and full version history**
(derived: 50 GiB ÷ 3.30×10⁹). Update throughput: **36.12× LiveGraph, 8.07× RocksDB, 2.85× LLAMA**
(RocksDB alone is **"on average 55× slower than CSR"** for graph reads — why nobody builds a graph
store as a bare LSM KV store). Analysis throughput: **24.4× LiveGraph, 30.8× RocksDB, 3.1× LLAMA,
6.6× MBFGraph**.

The ≈16.3 bytes/edge LSMGraph number and the ≈16.5 bytes/record AITTI number are **not measuring the
same thing** — one is a whole system's on-disk footprint (topology + one append-only timestamp +
compaction bookkeeping) at 3.3B edges, the other is a pure in-memory interval-index overhead at 169M
records for *one interval dimension already carrying an attribute*. Treat the numerical proximity as a
coincidence worth flagging, not a proof: it is the coincidence that motivates §4's split design,
because it says a *single* extra temporal dimension, done right, costs roughly the same order of
magnitude (~16 B/edge) whether you get it "for free" inside append-only versioning (LSMGraph) or pay
for it explicitly with a real interval index (AITTI) — but a **second, independent** interval
dimension does not come for free twice.

---

## 3. Temporal PPR: two published designs, both memory-infeasible at 3e9 nodes

**Rozenshtein & Gionis, "Temporal PageRank"** (Springer, *Advances in Intelligent Data Analysis XV*,
2016; DOI 10.1007/978-3-319-46227-1_42) generalize PageRank's random walk to **temporal
(time-respecting) walks** — `(u₁,u₂,t₁),(u₂,u₃,t₂),…` valid only if `t₁ ≤ t₂ ≤ …` — with continuation
probability decaying exponentially (rate `β`) in the gap since the last hop, so recent activity
dominates by construction. Algorithm 1 processes the edge stream **once**, maintaining vectors `s(t)`,
`r(t) ∈ ℝ^{|V|}`: each interaction touches a constant number of entries, giving **O(1) update time per
edge, O(n) total space** (their own statement: "every interaction initiates a constant number of
updates, leading to O(1) update time per interaction"), and provably converges to static PageRank once
the edge distribution stops drifting (Prop. 2). The `O(1)`-per-edge update suits a streaming write
path; the `O(n)` **space** does not: at `n = 3×10⁹` nodes, two resident float32 vectors cost
`3×10⁹ × 2 × 4 B = 24 GB` before any adjacency or index data loads. This is a **global, eager,
all-nodes** design, never meant for bounded local retrieval.

**Zebra (Li, Shen, Chen, Yuan, VLDB 2023, PVLDB 16(6):1332–1345)** proposes **T-PPR** (same
time-respecting-walk definition, plus decay `β` and termination `α`) as a cheaper substitute for
temporal-GNN message passing, and gives **SANTA**, a single-scan top-*k* T-PPR algorithm with proven
additive/relative error bounds (Theorems 6–8) via a decomposition theorem: a new interaction updates
`v_i`'s dictionary from `v_j`'s in `O(k)`, re-selects top-`k` in `O(k log k)` — **per edge**, not per
query. The catch is the paper's own statement: **"for each node `v_i`, SANTA maintains an approximated
top-`k` T-PPR dictionary `π̃_i` and a denominator `m_i`. Hence, the space complexity is `O(|V|·k)`."**
Tested at `k=20` up to Wiki-Talk: **1,140,149 nodes, 7,833,140 edges**, on **8× RTX 2080 Ti +
72× Xeon 2.60 GHz + 256 GB RAM** — where two of five T-GNN baselines (**JODIE, TGN on Wiki-Talk**)
already hit **out-of-memory** and a third (**CAW**) exceeds a **12-hour** per-epoch limit. `O(|V|·k)`
at `|V|=3×10⁹`, `k=20`, a 14-byte entry: `3×10⁹×20×14 B ≈ 840 GB` — three orders of magnitude past a
24–64 GB budget, for the algorithm class whose own baselines were already OOM-ing at 7.8M edges.

Neither published design is bounded-local. The session's own measured ACL local push is
`O(1/(α·r_max))`, independent of `n` (Andersen–Chung–Lang, FOCS 2006), flat at ~29,411 pushes /
~81,000 nodes projected at 3e9. **Proposed**: extend that push, not either temporal-PPR design, with a
time-respecting constraint — relax edge `(u,v)` only if its `[valid_from, valid_to)` covers the
query's reference time `T_ref` (one comparison against the O(1) transaction-time stamp from §5).
Because this can only *reject* relaxations, it cannot increase the push count; `O(1/(α·r_max))` is
preserved exactly, and temporal-awareness costs **zero asymptotically**. This mirrors a documented
pattern in the same literature — dynamic variants ("LazyForward"/"LazyReverse") adding `O(1)`
per-edge-update cost onto an unchanged static bound — rather than either Rozenshtein–Gionis's
whole-graph vector or Zebra's per-node dictionary, neither designed to stay bounded as `n` grows.

---

## 4. Event-graph modelling: why reification is the wrong shape at this scale

The temporal-KG literature (hyper-relational KGs, e.g. Ding, Wu, Wu, Xia, Tresp, *Temporal Fact
Reasoning over Hyper-Relational Knowledge Graphs*, EMNLP 2024 Findings, arXiv:2307.10219) attaches time
to a fact as a **qualifier** on an n-ary statement — the modern descendant of RDF reification, and
functionally what Wikidata's statement model already is. The alternative, classical **triple
reification**, turns `(s, p, o, [t_from, t_to))` into an auxiliary statement node plus edges
`event→s`, `event→o` (with `p` as the edge type or a further edge), `event→t_from`, `event→t_to`: **at
minimum one node and four edges replacing one edge** — a structural consequence of the triple model
having no native qualifier slot, not a claim from any specific paper. Applied uniformly this roughly
**quintuples** edge count. Against the session's measured topology floor of 13.60 bits/edge (best
ordering, Elias-Fano offsets), a naively reified bi-temporal KG at 3e9 *facts* would carry
~1.5×10¹⁰ *edges* in topology alone — `1.5×10¹⁰ × 1.70 B ≈ 25.5 GB` of adjacency before a single
timestamp is stored, dwarfing the ~13–26 GB topology budget for the non-reified graph. This is why
timestamps/confidence as **scalar fields co-located on the edge record** (Wikidata's "statement," not
RDF's "reification") is not a stylistic choice but the only design that survives at 3e9 edges — the
same conclusion chapter 22 reaches ("our `kg_edges` row already is that reification; it just lacks the
interval columns"), now with the multiplier showing *why* the alternative fails.

---

## 5. The computed answer: storage and query cost of bi-temporal validity at 3e9 edges

Take `N = 3×10⁹` edges. Two independent interval dimensions must be represented: transaction time
(append-only — needs only a monotone filter per §1/§2) and valid time (genuinely arbitrary — needs a
real interval index per §1).

**Naive design — one AITTI-class valid-time interval index for every edge, globally, plus explicit
dual-stamp transaction time (int32 epoch-seconds, `tx_from`+`tx_end`, 4 B each):**

| component | rate | at N=3e9 |
|---|---:|---:|
| valid-time interval index (AITTI-RISH, linearly extrapolated — its own space bound is proven `O(n)`) | 16.50 B/edge | **49.5 GB** |
| transaction-time dual stamp, materialized (no chain-walk) | 8 B/edge | **24.0 GB** |
| **total, naive global bi-temporal layer** | 24.5 B/edge | **≈73.5 GB** |

This alone exceeds the entire 24 GB floor of the hardware envelope and consumes essentially all of a
64 GB box, leaving nothing for the established L0 topology (~13–26 GB), L1 MRL-64 centroids (1.8 GB)
and RaBitQ postings, or L2/L3 working memory. **A globally-materialized, AITTI-class bi-temporal index
at 3e9 edges is not viable inside this budget — the computed answer to "what does bi-temporal
validity cost, naively" is: more than the graph itself.**

**Proposed design, combining §1's append-only/arbitrary split with §3's local-push boundedness.**
Split edges by whether their `(subject, predicate)` claim-slot (ch. 22's design) has ever been
rewritten: `f` = fraction ever superseded gets the full treatment; `1−f` (append-only, single-write
slots) needs *only* a single 4 B creation stamp and no interval structure at all, because their
`valid_to` is `∞` by construction and their `tx_end` is undefined until superseded.

| | immutable (1−f) | mutable (f) |
|---|---:|---:|
| storage / edge | 4 B (single stamp) | 16.50 B (valid-time AITTI) + 8 B (tx dual-stamp) = 24.5 B |

Total storage `= N·[(1−f)·4 + f·24.5]` bytes. This is not measured — no published corpus reports a
real edit/supersession rate for a KG at this scale, so it is reported as a **sensitivity table**,
honestly labeled unverified for the input `f`:

| f (fraction ever superseded) | total storage | vs naive 73.5 GB |
|---:|---:|---:|
| 1% | **12.6 GB** | 5.8× smaller |
| 10% | **18.1 GB** | 4.0× smaller |
| 50% | **48.5 GB** | 1.5× smaller |

At any `f` a real KG is likely to exhibit (most facts, once written — a company name, a commit hash, a
ticket's original title — are never edited again), the mutable-only design lands **comfortably inside
budget alongside topology and vectors**, where the naive global design does not, at any plausible `f`
below roughly 60%.

**Query cost is the second half of the answer, and it comes from §3's boundedness result, not from
storage layout.** Instead of one persistent global interval structure over the `f·N` mutable edges
(query-time work still proportional to how many it must inspect), build the interval index
**ephemerally, per query, over the local-push frontier only** — the same ~81,000 nodes / ~223,560
edges (81,000 × 2.76 measured avg out-degree) L2 already touches and holds resident regardless of `N`.
AITTI's construction bound is `O(n log n)`; over 223,560 edges that is
`223,560 × log₂(223,560) ≈ 4.0×10⁶` comparisons — on a core doing order `10⁹`–`10¹⁰` comparisons/sec,
a low-single-digit-millisecond cost, **derived, not measured**, negligible next to the push itself.
Scoped to the frontier, this cost is **flat in `N`** by the same argument that makes the push flat: a
genuine bi-temporal range query — "every edge of this type valid during `[T1,T2]`, as of what we knew
at `T3`" — costs the same at 3e9 edges as at 3e5, provided it is answered by indexing what the
traversal already bounded, never the whole corpus.

---

## 6. Open problems

- **No published temporal index has been measured within three orders of magnitude of 3e9 records** —
  AITTI tops out at 169M, the newest MVBT-concurrency work at 1M operations; LSMGraph alone reaches
  3.3B edges but is transaction-time-only. §5's numbers extrapolate a proven `O(n)` space bound rather
  than re-running the AITTI benchmark at scale — that re-run is the single most valuable follow-up.
- **The `f` (supersession-fraction) sensitivity table is unverified against any real corpus.** It
  should be measured directly against our own `kg_edges` claim-slot rewrite history before trusting the
  12–18 GB estimate over the 73.5 GB naive one — a one-query check, not a research problem.
- **No literature couples an ephemeral, per-query interval index to a bounded local push.** §5's "build
  AITTI over the frontier, not the graph" design is proposed here, not found published; it should be
  prototyped against the existing ACL push and its wall-clock measured, not trusted from the
  `O(n log n)`-over-223K derivation alone.
- **Time-respecting local push (§3) needs its recall verified**, not just its complexity bound: gating
  relaxation on interval overlap changes *which* nodes the same `α, r_max` budget reaches, and the
  effect on retrieval quality (nDCG/recall, same harness as the shipped retriever) is unmeasured.
