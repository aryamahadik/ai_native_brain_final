# Query execution: killing path explosion with joins, factorization and bounds

**Scope.** What database theory actually buys you against multi-hop blowup, with measured
numbers, and what of it survives at 3×10⁹ nodes on an 8-core / 24–64 GB / NVMe box.
Every number below is attributed. Numbers I computed myself from published inputs are
labelled **[derived]**. Where I could not verify something I say so.

---

## 0. The headline, stated adversarially

There are **three different explosions** and the literature fixes only two of them.

| explosion | fixed by | evidence |
|---|---|---|
| **intermediate results >> output** (cyclic patterns) | worst-case optimal joins | Umbra: Twitter 3-clique, binary joins **timeout at 1 h** → hybrid WCOJ **579.07 s** ([Freitag et al., PVLDB 13(11), 2020](https://www.vldb.org/pvldb/vol13/p1891-freitag.pdf)) |
| **output itself is a Cartesian product** (m–n path patterns) | factorization / d-representations | Kuzu 2-hop: **20,000 flat tuples → 400 values, ~50×** ([Kuzu factorization blog](https://kuzudb.github.io/blog/post/factorization/)) |
| **the k-hop neighbourhood IS the graph** | **nothing in this literature** — only bounds | see §7 |

The third is ours. DuckPGQ's own LDBC SF100 statistics give the `knows` graph as 487 k
persons / 23 M edges ([ten Wolde et al., CIDR 2023, Table 1](https://www.cidrdb.org/cidr2023/papers/p66-wolde.pdf)),
i.e. mean degree **47.2**; **[derived]** 47.2⁶ ≈ 1.1×10¹⁰ — larger than the entire graph.
A *6-hop unbounded neighbourhood on a social-shaped graph is the whole graph*, and no join
algorithm changes that. WCOJ and factorization make a 6-hop **pattern with selective
anchors** tractable. They do not make an unbounded 6-hop neighbourhood small. The
millisecond budget has to be bought with **bounds** (PPR push, beam, top-k), which we
already have — the join machinery is what makes the *bounded* region cheap to enumerate.

---

## 1. The AGM bound and worst-case optimal joins

[Ngo, Porat, Ré, Rudra (arXiv:1203.1952, 2012)](https://arxiv.org/abs/1203.1952) gave the
first algorithm whose runtime matches the Atserias–Grohe–Marx fractional-edge-cover bound
N^ρ*. For the triangle query the minimum fractional edge cover is (½,½,½), so ρ*=1.5 and
the output is Θ(N^1.5) — while *any* binary plan first materialises Θ(N²) 2-paths
([Kuzu WCOJ blog](https://kuzudb.github.io/blog/post/wcoj/)). The blog makes the gap
concrete: on N=1000 edges, binary joins produce **10⁶** 2-paths where at most **~89,500**
triangles can exist and the actual answer is **3**.

[Veldhuizen's Leapfrog Triejoin (arXiv:1210.0481, 2012)](https://arxiv.org/abs/1210.0481)
made this implementable on ordinary B-trees, and is optimal up to a log factor "in the
sense of NPRR"; the paper notes instances where LFTJ is O(n log n) against Θ(n^1.375) for
NPRR. This is the algorithm every production system actually ships a variant of.

**Measured, and the caveats matter more than the speedups.**

- Kuzu, web-BerkStan (685 k nodes / 7.6 M edges), **MacBook Air M1, 16 GB, 8 threads**,
  ~41 M triangles: WCOJ **1.62 s** vs binary join **51.17 s** = **31.6×**
  ([Kuzu WCOJ blog](https://kuzudb.github.io/blog/post/wcoj/)). Note the hardware — this
  is genuinely commodity, which is the single most encouraging data point in this report.
- Umbra ([Freitag et al. 2020](https://www.vldb.org/pvldb/vol13/p1891-freitag.pdf),
  28 cores / 256 GiB): 4-clique on Epinions **12.04 s → 0.23 s** (52×), Slashdot
  **7.91 s → 0.18 s** (44×). 3-clique on Orkut **55.49 s → 15.25 s**; on Twitter,
  binary joins **timeout (1 h)** → **579.07 s**. EmptyHeaded and a commercial WCOJ system
  both **timed out on Twitter**; EmptyHeaded's precomputation "becomes excessively
  expensive" at that size.
- **The negative result is load-bearing.** Freitag's `UmbraEAG` configuration, which
  eagerly replaces *every* binary join with a WCOJ, is *worse than plain Umbra* on TPCH
  SF30 and JOB. Only the **hybrid** optimiser (`UmbraOHT`) "incurs no slowdown over the
  unmodified version". Applying WCOJ everywhere is a regression.
- [Free Join (Wang, Willsey, Suciu, arXiv:2301.10841, 2023)](https://arxiv.org/abs/2301.10841)
  unifies the two paradigms in one plan/data structure (COLT): **geomean 9.61×** over
  Generic Join and **2.94×** over binary joins on JOB (max 19.36×, **min 0.85× — a 17%
  slowdown**, honestly reported). Vectorising at batch size 1000 alone is **2.12× geomean**.
- [HoneyComb (Wu & Suciu, arXiv:2502.06715, 2025)](https://arxiv.org/abs/2502.06715)
  parallelises WCOJ by HyperCube-style domain partitioning across *all* variables: triangle
  on WGPB (54.0 M nodes / 81.4 M edges) **13.83 s → 2.46 s (5.6×)**, load skew 15× → ~4×,
  "near-linear scaling up to 60 cores". **Adversarial read:** 60 cores, not 8; and 8×10⁷
  edges, not 10⁹.

---

## 2. Factorization: the theory tells you exactly when it works

[Olteanu & Závodný (arXiv:1104.0867, 2011)](https://arxiv.org/abs/1104.0867) showed a
query result whose *cardinality* is exponential can have polynomial *structure*.
[FDB (arXiv:1203.2672, 2012)](https://arxiv.org/abs/1203.2672) proves that for any SPJ
query there is a rational s(Q) — "the fractional edge cover number of a particular
subquery" — with a factorised representation of size O(|D|^s(Q)), evaluable in
O(|D|^s(f)·log|D|). For an n-chain join, **s(Qₙ)=Θ(log n) against a result size Θ(n)**.

**The 2025 result is the one that decides our architecture.**
[Berkholz & Vinall-Smeeth (arXiv:2503.20438, 2025)](https://arxiv.org/abs/2503.20438)
prove a **tight** lower bound of **N^Ω(tw)** on the size of any {∪,×}-circuit
(= d-representation / DNNF) for a join query at bounded arity, and N^Ω(subw^{1/4}) at
unbounded arity. Read that as a design rule:

> **Factorization is exponential in treewidth. A k-hop path has treewidth 1 → the
> factorised result is essentially linear. A clique/dense pattern has high treewidth →
> factorization buys you nothing and you need WCOJ instead.**

That is the clean dichotomy: **paths → factorize, cycles → WCOJ, and the treewidth of the
pattern tells you which.** It also explains Kuzu's ~50× on a 2-hop and why nobody reports
factorization wins on triangles.

**Measured.** Kuzu's 2-hop example: 2 accounts × 100 in × 100 out = **20,000 flat tuples**
vs **400 values** (2×(100+100)); filter evaluations drop **20,000 → 200**; an aggregate
runs over 100 values instead of 10,000 ([Kuzu factorization blog](https://kuzudb.github.io/blog/post/factorization/)).
On **LDBC SNB SF100 (~100 GB)** the same post reports, for a selectivity sweep:

| selectivity | Kuzu (factorized) | Kuzu-Extend | Umbra |
|---|---|---|---|
| 0.01 % | 0.33 s | **0.01 s** | 1.90 s |
| 1 % | 0.96 s | 1.04 s | 12.30 s |
| 10 % | **3.89 s** | 10.39 s | 230.35 s |
| 100 % | **31.98 s** | 92.35 s | timeout |

Two honest readings: the factorized plan is **59× faster than Umbra at 10 %** and finishes
where Umbra times out — *and* it is **33× slower than the simple Extend plan at 0.01 %**.
Factorization has a fixed accumulate cost that only pays off once the intermediate is wide.

The [Kùzu CIDR 2023 paper](https://www.cidrdb.org/cidr2023/papers/p48-jin.pdf) also settles
a naming question: **ASP-Join is "accumulate–semijoin–probe"**, not "accelerated set
packing". Three pipelines — accumulate the probe side into a Factorized Table, build a
semijoin filter of node IDs that will actually join, then re-scan the probe tuples *in
factorized format* and probe. Its purpose is to get factorization **and** sequential
adjacency-list scans at once; the multiway WCOJ variant computes ℓ semijoin filters, one
per edge relation, before intersecting. LDBC SNB IS queries at SF100 (ms): IS02 Kuzu
**16.69** / DuckDB **5264.00** / Umbra **189.22**; IS06 Kuzu **5.66** / DuckDB **5496.00** /
Umbra **49.92**. ⚠️ **Kuzu was archived on 2025-10-10 after Apple acquired the company** —
the ideas are MIT-licensed and forkable, the upstream is not maintained.

---

## 3. Where it still breaks: DuckPGQ at 2 billion edges

[DuckPGQ (CIDR 2023)](https://www.cidrdb.org/cidr2023/papers/p66-wolde.pdf) ran LSQB on
LDBC-derived graphs; **SF100 = 326 M vertices / 2 B edges** (48 vCPU, 248 GB RAM, 2 NVMe in
RAID-0). Result: *"only Umbra was able to complete Q6 on SF100 and Q9 on SF30 — in this
query it uses its WCOJ. No system could run Q9 on SF100."* Q6 is a high-cardinality path,
Q9 the same with a negative condition. The authors' diagnosis is precisely §2: *"These
queries define long explosive paths, terminating in an aggregation, that will benefit from
factorization techniques (which are currently not implemented in any practical DBMS)."*

**This is the closest published measurement to our target and it is a failure.** At 2 B
edges, on 48 cores and 248 GB, a long m–n path query defeats every system tested. The
prescription is exactly the WCOJ+factorization combination — Kuzu later shipped it, but at
LDBC SF100 (~100 GB), not at 2 B edges.

DuckPGQ also contributes the most directly stealable trick in this report:
**MS-BFS with bitset frontiers.** `seen`/`visit`/`next` hold one large integer per vertex,
one **bit per concurrent search**, so OR/AND/NOT/zero-test on **512 bits = one AVX-512
instruction**, batching 512 searches that share sequential CSR access and random state-array
access. CSR is built **on the fly** by parallel scalar UDFs (degree count → running-sum
offsets → atomic-positioned edge fill), avoiding "this very write-unfriendly structure under
updates". And the bidirectional data point: *"Neo4j completes the workload on all scale
factors, with good performance, thanks to its bi-directional path-finding algorithm. For the
moment, the SIMD-friendly MS-BFS in DuckPGQ is uni-directional."* Bidirectional search halves
the exponent (b^{d/2}+b^{d/2} vs b^d) and at d=6, b=47.2 that is **[derived]** 2×47.2³ ≈
2.10×10⁵ instead of 1.11×10¹⁰ — a **5.3×10⁴× reduction**. This is the single highest-leverage
change for our 4–8 hop target and it is orthogonal to every join algorithm above. ⚠️ It
applies only to *point-to-point / set-to-set* reachability, where both endpoints are known —
it does nothing for an open-ended neighbourhood expansion.

---

## 4. GraphBLAS: real GTEPS, and the high-diameter cliff

[LAGraph (arXiv:2104.01661, 2021)](https://arxiv.org/abs/2104.01661) benchmarks
SuiteSparse:GraphBLAS against the hand-tuned [GAP suite](https://arxiv.org/abs/1508.03619)
on a **20-core Xeon E5-2698 v4 / 256 GB**:

| graph | nodes | edges | GAP BFS | LAGraph BFS | ratio |
|---|---|---|---|---|---|
| Kron | 134.2 M | 4.223 B | 0.31 s | 0.52 s | 1.68× slower |
| Urand | 134.2 M | 4.295 B | 0.58 s | 1.22 s | 2.10× slower |
| Twitter | 61.6 M | 1.47 B | 0.22 s | 0.33 s | 1.50× slower |
| **Road** | 23.9 M | 57.7 M | 0.25 s | **3.32 s** | **13.28× slower** |

**[derived] GTEPS:** GAP on Kron = 4.223e9/0.31 = **13.6 GTEPS**; SuiteSparse:GraphBLAS =
**8.1 GTEPS**; Urand 7.40 vs 3.52 GTEPS. So a *masked sparse-matrix formulation reaches
~60 % of hand-tuned pointer-chasing on billion-edge frontier expansion*, on 20 cores.
Betweenness centrality actually **beats** GAP (Kron 23.61 s vs 31.52 s = 0.75×) because
the bitmap format makes push/pull direction-optimisation cheap to express.

**The cliff is diameter, not size.** The Road graph has diameter ≈6980; each GraphBLAS call
"does several malloc and free's", so per-iteration overhead dominates and it loses 13.3×.
The BFS gap is attributed to 64-bit vs GAP's 32-bit integers and BFS needing two calls
rather than a fused kernel. **Implication for us: GraphBLAS is excellent for wide, shallow
frontiers over a big graph and terrible for deep, narrow ones.** A 6-hop KG traversal is
6 iterations — well inside the good regime.

**Python feasibility — verified.**
[python-graphblas](https://github.com/python-graphblas/python-graphblas) wraps the compiled
SuiteSparse:GraphBLAS C library and implements the GraphBLAS C API 2.0: `mxm`/`mxv`/`vxm`,
**full masking with complement**, accumulators, custom semirings, and `graphblas.io`
converters to/from `scipy.sparse` and numpy. So the masked SpMSpV runs at C speed with
SuiteSparse's own multithreading; Python only issues the calls. The recommended citations
are Davis, *Algorithm 1037* (ACM TOMS 49(3) Art. 28, 2023) and *Algorithm 1000* (TOMS 45(4)
Art. 44, 2019). ⚠️ The README warns the demos are not for benchmarking and that it is tuned
for **single-socket multicore, not multi-socket NUMA** — fine for our 8-core target.

---

## 5. Cardinality estimation: the part that is genuinely unsolved

[G-CARE (Park, Ko, Bhowmick, Kim, Hong, Han, SIGMOD 2020)](https://dl.acm.org/doi/10.1145/3318464.3389702)
reimplemented every major graph-cardinality estimator on one framework and found *"all
existing techniques have serious problems in accuracy for various scenarios and datasets"*,
with a pervasive **underestimation** bias and q-errors growing with query size. The winner is
embarrassing: *"a simple sampling method based on an online aggregation technique designed
for relational data [WanderJoin], consistently outperforms all existing techniques."*
CharacteristicSets, SumRDF and Impr all suffer severe underestimation.

This matters because **every hybrid WCOJ optimiser is driven by cardinality estimates** —
Freitag's rule replaces a binary join when "its output cardinality is greater than the maximum
of its input cardinalities", and they concede errors are "fundamentally unavoidable".
Practical conclusion for us: **do not build a cost model. Use a cheap random-walk sampler
(WanderJoin-style) to decide plans, and put a hard runtime bound underneath so a bad estimate
degrades latency rather than hanging.** [Mhedhbi & Salihoglu (arXiv:1903.02076, 2019)](https://arxiv.org/abs/1903.02076)
add an "intersection-cost" metric plus **adaptive runtime re-ordering** of WCOJ sub-plans —
i.e. fix it at execution time, not plan time. That is the right instinct given G-CARE.

---

## 6. What actually breaks at 3×10⁹ nodes

**[derived] CSR arithmetic.** Node IDs fit in uint32 (3×10⁹ < 2³²=4.295×10⁹ — barely; 4.3 B
nodes would not). At mean degree 10:
- offsets: 3×10⁹ × 8 B (must be 64-bit, 30 B edges > 2³²) = **24 GB**
- edge array: 30×10⁹ × 4 B = **120 GB**
- **total ≈ 144 GB**

**The offsets array alone equals the entire RAM of a 24 GB box.** So CSR must be `mmap`ed on
NVMe with a page-cache-resident hot set, or the offsets Elias-Fano/delta compressed. This is
where [Navarro, Reutter & Rojas-Ledesma, *Optimal Joins using Compact Data Structures*
(arXiv:1908.01812, 2019)](https://arxiv.org/abs/1908.01812) becomes interesting rather than
academic: compact quadtrees plus **qdags** (dynamic quadtrees sharing subtrees) for
intermediate results, achieving worst-case optimality *"with no need of extra storage"* —
against LFTJ/EmptyHeaded which need a sorted index per attribute order. ⚠️ The abstract gives
no measured space or time figures; treat as **low-confidence, investigate**.

**Every published WCOJ measurement is 10⁶–10⁹ edges, on 20–60 cores and 128–256 GB.** The
largest single-machine WCOJ result I found is Umbra on Twitter (1.47 B edges) at **579 s** on
28 cores/256 GiB — three orders of magnitude off "milliseconds", and on 3.5× our core count
and 4–10× our RAM. Nobody has published a WCOJ at 10⁹ *nodes* on 8 cores / 24 GB. Anyone who
claims otherwise should be asked for the hardware line.

Adjacent, and worth one caveat: [Hyperion (ICDE 2025)](https://wangzeke.github.io/doc/Hyperion-ICDE25.pdf)
reports **3.1× TPC over out-of-core baselines and 60× over distributed in-memory** on graphs
"up to 23 TB" with ">1 billion vertices and tens of billions of edges", by co-optimising
GPU-initiated asynchronous NVMe access with compute — needing only ~1 % of GPU cores to
saturate the SSDs. ⚠️ **This is GNN *training*, not query execution, it requires a GPU, and
TPC (throughput per monetary cost) is a cost-normalised metric that structurally flatters
cheap hardware.** The transferable idea is the design principle — *saturate the SSD queue
depth and overlap I/O with compute, don't minimise I/O count* — which directly contradicts
how most out-of-core graph systems are built.

---

## 7. Concretely, for ArcadeDB + EmbeddingGemma + hnswlib + bm25s + local-push PPR + LazyKG

1. **Do not implement WCOJ inside ArcadeDB.** ArcadeDB is reached over an HTTP query API,
   and the whole point of Leapfrog/Generic Join is a tight per-value intersection loop.
   ArcadeDB stays the **durable store**; the join executes over materialised sorted
   adjacency arrays.
2. **The Python-viable WCOJ is a batched multiway intersection.** Generic Join's inner step
   *is* "intersect ℓ sorted adjacency lists". Held as sorted `np.int32` arrays,
   `np.intersect1d` / `np.searchsorted` run that at C speed. A per-tuple Python loop will
   not work (~10²–10³× too slow); a per-*batch* numpy intersection will. This gives real
   WCOJ behaviour for cyclic patterns without Rust.
3. **Factorize the LazyKG frontier.** Keep a hop's result as `{anchor → (in_list, out_list)}`
   Cartesian factors, never the cross product. This is a data-structure change, pure
   Python/numpy, no tight loop — and by §2 our queries are *paths* (treewidth 1), the exact
   case where factorization is near-linear. Expect Kuzu-shaped wins (~50× fewer values at
   2 hops) and, more importantly, aggregates/filters evaluated over factors.
4. **Adopt masked GraphBLAS for frontier expansion via `python-graphblas`.** 8.1 GTEPS on
   4.2 B edges/20 cores is the published rate; our 6 iterations sit far from the
   high-diameter cliff. Use the mask to exclude already-visited nodes — that is exactly the
   `seen` complement.
5. **Make the BFS bidirectional** wherever both endpoints are bound. **[derived]** at
   b≈47.2, d=6 this is ~5.3×10⁴× less work than forward-only — larger than every join
   speedup in this report combined, and Neo4j's advantage in DuckPGQ's own path-finding
   chart. It does *not* help open-ended neighbourhood expansion.
6. **Steal MS-BFS bitsets.** One uint64 word per node = 64 concurrent PPR seeds / 64
   sub-questions sharing one sequential CSR pass. At 3×10⁹ nodes that is 24 GB per bitset
   plane, so apply it to the *bounded* PPR region, not the whole graph.
7. **Never build a cost model** (§5). Sample; bound; re-order adaptively at runtime.
8. **Keep the hybrid rule.** Freitag's `UmbraEAG` is the warning: WCOJ everywhere is a
   regression. Switch to multiway intersection only when a hop is predicted to *grow*.

---

## Sources

1. Ngo, Porat, Ré, Rudra — *Worst-case Optimal Join Algorithms* — https://arxiv.org/abs/1203.1952 — 2012
2. Veldhuizen — *Leapfrog Triejoin: a worst-case optimal join algorithm* — https://arxiv.org/abs/1210.0481 — 2012
3. Wang, Willsey, Suciu — *Free Join: Unifying Worst-Case Optimal and Traditional Joins* — https://arxiv.org/abs/2301.10841 — 2023
4. Wu, Suciu — *HoneyComb: A Parallel Worst-Case Optimal Join on Multicores* — https://arxiv.org/abs/2502.06715 — 2025
5. Freitag, Bandle, Schmidt, Kemper, Neumann — *Adopting Worst-Case Optimal Joins in Relational Database Systems* — PVLDB 13(11):1891–1904 — https://www.vldb.org/pvldb/vol13/p1891-freitag.pdf — 2020
6. Olteanu, Závodný — *Factorised Representations of Query Results* — https://arxiv.org/abs/1104.0867 — 2011
7. Bakibayev, Olteanu, Závodný — *FDB: A Query Engine for Factorised Relational Databases* — https://arxiv.org/abs/1203.2672 — 2012
8. Berkholz, Vinall-Smeeth — *Factorised Representations of Join Queries: Tight Bounds and a New Dichotomy* — https://arxiv.org/abs/2503.20438 — 2025
9. Feng, Jin, Chen, Liu, Salihoğlu — *Kùzu Graph Database Management System* — CIDR 2023 — https://www.cidrdb.org/cidr2023/papers/p48-jin.pdf
10. Kuzu — *Factorization* blog — https://kuzudb.github.io/blog/post/factorization/ — 2023
11. Kuzu — *Graph DBMSs need new join algorithms* (WCOJ) blog — https://kuzudb.github.io/blog/post/wcoj/ — 2023
12. ten Wolde, Singh, Szárnyas, Boncz — *DuckPGQ: Efficient Property Graph Queries in an analytical RDBMS* — CIDR 2023 — https://www.cidrdb.org/cidr2023/papers/p66-wolde.pdf
13. Szárnyas, Bader, Davis, Kitchen, Mattson, McMillan, Welch — *LAGraph: Linear Algebra, Network Analysis Libraries, and the Study of Graph Algorithms* — https://arxiv.org/abs/2104.01661 — 2021
14. Beamer, Asanović, Patterson — *The GAP Benchmark Suite* — https://arxiv.org/abs/1508.03619 — 2015
15. Davis — *Algorithm 1037: SuiteSparse:GraphBLAS: Parallel Graph Algorithms in the Language of Sparse Linear Algebra* — ACM TOMS 49(3) Art. 28 — https://github.com/DrTimothyAldenDavis/GraphBLAS — 2023
16. python-graphblas — https://github.com/python-graphblas/python-graphblas
17. Park, Ko, Bhowmick, Kim, Hong, Han — *G-CARE: A Framework for Performance Benchmarking of Cardinality Estimation Techniques for Subgraph Matching* — SIGMOD 2020 — https://dl.acm.org/doi/10.1145/3318464.3389702
18. Mhedhbi, Salihoglu — *Optimizing Subgraph Queries by Combining Binary and Worst-Case Optimal Joins* — https://arxiv.org/abs/1903.02076 — 2019
19. Gupta, Mhedhbi, Salihoglu — *Columnar Storage and List-based Processing for Graph Database Management Systems* — https://arxiv.org/abs/2103.02284 — 2021
20. Navarro, Reutter, Rojas-Ledesma — *Optimal Joins using Compact Data Structures* — https://arxiv.org/abs/1908.01812 — 2019
21. Nguyen, Aref, Bravenboer, Kollias, Ngo, Ré, Rudra — *Join Processing for Graph Patterns: An Old Dog with New Tricks* — https://arxiv.org/abs/1503.04169 — 2015
22. Sun, Sun, Zhang, Shi, Xie, Yang, Zhang, Wang, Wu — *Hyperion: Optimizing SSD Access is All You Need to Enable Cost-efficient Out-of-core GNN Training* — ICDE 2025 — https://wangzeke.github.io/doc/Hyperion-ICDE25.pdf
