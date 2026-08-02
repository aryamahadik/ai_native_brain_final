# Vernais Retrieval Engine — the research program, and where our plan falls short

**2 Aug 2026.** Companion to `CARTOGRAPH_RESEARCH.md`.

This is the plan, an honest audit of the 30-chapter proposal against what we already did today,
and — the part that matters — the list of places our own architecture is currently wrong or
unanswered.

---

## 1. We are not at chapter 0

Today's 30-dive sweep already covers about half the proposed programme. Restarting would burn it.

| # | Proposed chapter | Status after today |
|---|---|---|
| 1 | Reverse engineer their engine | ✅ **Done** — Evokoa/Polygres/pgGraph identified, README verified first-hand |
| 5 | Graph compression | ✅ **Done** + our own measurements (13.60 bits/edge, offsets = 44.6%) |
| 6 | Billion-node graph storage | ✅ **Done** |
| 8 | Modern GraphRAG survey | ✅ **Done** (HippoRAG 2 ceiling, GraphRAG loses to dense, LazyGraphRAG 0.1%) |
| 14 | Query optimization | ✅ **Done** (WCOJ, factorization, treewidth dispatch) |
| 15 | Hierarchical graph layouts | ✅ **Done** (coarsening, sketches, ADS) |
| 22 | Incremental graph updates | ✅ **Done** (Aspen/Teseo/Sortledton, base+delta) |
| 28 | Benchmark suite | ✅ **Done** — and the finding is that the benchmarks are broken |
| 4 | SSD/NVMe optimization | 🟡 Mostly (io_uring, mmap collapse, QD, MADV_RANDOM) |
| 2 | Storage engine fundamentals | 🟡 Partial — no fractal/cache-oblivious/learned |
| 3 | CPU cache & memory | 🟡 Partial — **no SIMD, NUMA, false sharing, prefetch, lock-free** |
| 7 | External-memory graph algorithms | 🟡 Named, not dived |
| 9 | KG construction | 🟡 ER + write-path audit only |
| 19 | Distributed architecture | 🟡 Multi-tenancy only |
| 25 | Security & isolation | 🟡 Multi-tenancy only |
| 11 | Adaptive traversal | ❌ **Gap** |
| 13 | Learned indexes | ❌ **Gap** |
| 16 | Context compression | ❌ **Gap** — and it is the product's cost driver |
| 21 | Hybrid symbolic + neural | ❌ **Gap** |
| 23 | Fault tolerance | ❌ **Gap** |
| 24 | Hardware acceleration (GPU) | ❌ **Gap** |
| 27 | Performance modeling | ❌ **Gap** — we have arithmetic, not a fitted model |

**Six chapters the proposal omits that our own measurements say matter more than several it
includes:** embedding-capacity theory (the LIMIT ceiling — the single biggest finding), evaluation
*validity* (not just a suite — the benchmarks lie), temporal/supersession (our measured weakest
ability), coverage certification (the one open novel surface), cost/energy economics (decides
what is buildable), and provenance at scale (1.3 TB vs 36 GB on encoding alone).

**Now running: 43 agents against the gaps** — 30 Sonnet readers, 8 Opus synthesis chapters, 4 Opus
hostile reviews, 1 Opus final architect.

---

## 2. Three places the proposed programme is wrong

Said plainly, because following it as written would cost months.

**Phase 8 — "Distributed → trillions" is probably never needed.** With namespace-per-tenant, a
tenant's whole CSR is one ranged GET (27.6 MB for 1M nodes — one round trip *regardless of hop
count*). Distributed *traversal* only becomes necessary if a single tenant exceeds one box, which
is a different and much later problem than "3B nodes across the platform". Build the partition key;
do not build a distributed graph engine.

**Phase 9 — "custom allocator, custom scheduler, custom storage, custom everything" is 2–3 years
and mostly wrong.** Our measurements say ~90% of this engine is assembly of proven parts. A custom
allocator in particular is a classic way to lose a year and end up slower than jemalloc. The
custom pieces that are actually justified: the artifact format, the reader, and the routing layer.
Everything else should be borrowed.

**Phase 3 — "invent a data structure to replace graphs" is the highest-risk, lowest-yield phase.**
We tested exactly this today. The metric-bound pyramid was our best idea and it prunes nothing
(73–75% scanned at every dimension); type-partitioned adjacency made compression *worse*; a
labeling oracle is refuted by the small-world diameter. The wins were mundane and large: offset
encoding (44.6%), vertex ordering (46%), page size, and a routing layer. **The breakthrough is not
a new data structure.**

Also: chapters 2/3/4/18 overlap heavily, as do 5/6/7. Merging saves ~4 chapters of duplicated work.

---

## 3. Where OUR plan falls short — the honest list

Ranked by what breaks if we're wrong.

**S1 — E1 is unresolved and gates everything.** Our compression numbers are at 22,607 nodes and we
identified the confound ourselves: mean gap grows ~linearly with N under all four cheap orderings,
so bits/edge will grow with N unless a real locality optimiser fixes it. The answer is somewhere
between **5 GB and 55 GB** of resident topology. At 55 GB the resident-topology design does not fit
a 24 GB box and L0/L2 must be redesigned. *Nothing else should be built first.*

**S2 — we have no deletion story for an immutable artifact.** An immutable memory-mapped CSR
cannot forget. GDPR erasure, a tenant offboarding, a retracted document — every one requires either
a rebuild or a tombstone layer that erodes the read-amplification-2 guarantee. This is unaddressed
and it is a compliance blocker, not a performance nicety.

**S3 — no story for an embedding-model upgrade.** Re-embedding 3 × 10⁹ nodes is 423 device-days on
our current encoder. A model change is therefore a *full rebuild*, and the field changes encoders
roughly annually. Either we version embeddings per node (storage ×2 during migration) or we accept
multi-week migrations. Undecided.

**S4 — the coverage certificate's dependence problem is unsolved.** Capture–recapture assumes
independent retrievers. Dense and BM25 are positively correlated, which biases the population
estimate *downward* — meaning we would claim **better** coverage than we have. That is the worst
possible direction for an honesty feature. Log-linear MSE models handle dependence; we have not
validated one.

**S5 — we have no 3B dataset.** We have 22,607 nodes. Every number past 10⁷ is extrapolation,
including all of ours. Without a real large graph (WebGraph datasets, Common Crawl, a synthetic KG
generator with realistic degree/community structure) E1–E4 cannot actually be run.

**S6 — the multi-tenant ceiling is measured but unfixed.** 384 file descriptors and 97 MB per
*empty* workspace → the current design dies at ~2,730 tenants, long before node count matters.
That's a live production limit today, not a 3B problem.

**S7 — no consistency model for long reads under concurrent writes.** An investigation runs for
minutes; the graph is written continuously. Epoch/CoW snapshots are named in the design and not
specified. What does a query see if a delta merge lands mid-traversal?

**S8 — "no accuracy loss" is not currently defensible.** We measured that fusion does *not* repair
an approximate leg, so end-to-end accuracy rests on routing recall alone until E3 says otherwise.
Until then the honest claim is a *bounded* loss, not no loss.

**S9 — we have not modelled tail latency.** All our numbers are medians. A retrieval engine is
judged on p99, and SSD queue depth, delta-merge interference and cold tenants all live in the tail.

**S10 — the write path is not designed for 3B.** Today it is 358 KB of disk per node at 15.3×
write amplification, three stages hold the whole corpus in one process's RAM, and 52% of the
database is orphaned index files. The read path gets all the attention; the write path is what
actually has to ingest 3 × 10⁹ records.

---

## 4. The programme now running (43 agents)

**Read (30, Sonnet):** CPU microarchitecture · NUMA/parallelism · learned indexes · adaptive
traversal · context compression · progressive & active retrieval · GPU acceleration · distributed
traversal · performance modelling · semi-external algorithms · storage internals · KG construction
quality · retrieval planning as query optimisation · symbolic+neural · **coverage theory
(capture–recapture + conformal + dependence)** · Rust/systems practice · **embedding-capacity
theory beyond LIMIT** · quantisation frontier · beyond-HNSW graph ANN · temporal at scale ·
dedup/ER at scale · streaming ingest · evaluation design · cost & energy 2026 · graph-theoretic
structure · hypergraphs · security & deletion · prefetch/co-access layout · frontier scan #2 ·
production failure modes.

**Synthesize (8, Opus):** hardware envelope · storage engine · index layer · retrieval algorithm ·
answer layer · scale & operations · **novelty audit** · **remaining unknowns**.

**Attack (4, Opus):** physical feasibility · accuracy leakage · novelty claims · build plan.

**Architect (1, Opus):** the revised master plan — gap list, revised architecture, novelty ranked
by defensibility, experiment programme with engineer-weeks, build roadmap with critical path,
projected performance at 10⁷/10⁸/3×10⁹ marked measured/derived/extrapolated, and **kill criteria**.

---

## 5. Two constraints on the output

**The web-search budget for this session is exhausted** (200/200, consumed by the first sweep).
The fleet is routed through WebFetch + DuckDuckGo HTML + direct arXiv, which works but is slower
and slightly narrower per agent. A fresh session would research more broadly.

**Reading cannot fix S1 or S5.** No amount of literature answers what our graph's bits/edge curve
does at 10⁸, or substitutes for a dataset we don't have. Those are experiments, and they are the
critical path.

---

*Programme launched 02:5x, 2 Aug 2026. Output lands in `docs/engine-research/`.*
