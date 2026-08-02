# Attack on the CARTOGRAPH Build Plan

**Role:** hostile reviewer. The job is to stop this programme shipping something wrong.
**Method:** every objection below is either (a) arithmetic on numbers I measured against the live
`atmos_kg` database this session, (b) a citation I fetched and verified, or (c) explicitly marked
PROPOSED / UNVERIFIED. Vague objections are omitted deliberately.

**Verdict in one line:** the plan is a *research* ledger wearing a *build* plan's clothes; its
single largest item is under-estimated 2.6–3.7×; its stated critical path is not the real one; and
the load-bearing topology constant (average out-degree 2.76) does not reconcile with the live
graph, which measures **4.912** — a discrepancy that on its own moves the design from "comfortable
at 24 GB" to "fails at 32 GB."

---

## 0. What I measured, before arguing

Everything in §1–§6 rests on these. All are live queries against `atmos_kg` on 2026-08-02, not
recollections.

| quantity | value | source |
|---|---:|---|
| `kg_nodes` total | 22,607 | live (signal 13,492 · entity 8,954 · topic 140 · umbrella 21) |
| `kg_edges` total | 111,047 | live |
| **average out-degree** | **4.912** | 111,047 / 22,607 |
| `TOPIC_AFFINITY` edges | 44,006 (**39.6 %** of all edges) | live, `GROUP BY edge_type` |
| out-degree **excluding** `TOPIC_AFFINITY` | 2.965 | (111,047 − 44,006) / 22,607 |
| edges per topic/umbrella node | **273** | 44,006 / 161 |
| `entity_resolution_map` (mentions) | 42,540 → 1.882 mentions/node | live |
| `candidate_triples` | 89,308 | live |
| entities with ER strategy `embed` | 5,391 of 8,954 = **60.2 %** | live × `config.ER_TYPE_STRATEGY` |
| raw rows behind the graph | 12,966 → **1.744 nodes/row** | CLAUDE.md §0az + live |
| cold write-path throughput | 416.9 s / 1,086 rows = **0.3839 s/row** | CLAUDE.md §0az (measured, M4/MPS) |
| embedder MPS vs CPU | 82 texts/s vs 50 texts/s = **1.64× penalty** | CLAUDE.md §0az (measured) |

Verified citations fetched this session (all real, IDs checked):

- **LIMIT** — *On the Theoretical Limitations of Embedding-Based Retrieval*, Weller, Boratko, Naim,
  Lee, arXiv **2508.21038**. Title/authors confirmed. ⚠️ The cubic `n = −10.53 + 4.03d + 0.052d² +
  0.0037d³` is **not in the abstract**; it is in the body, which I did not fetch. Treat the exact
  polynomial as UNVERIFIED-at-source until someone reads §4 of the PDF.
- **AutoSchemaKG** — arXiv **2505.23628v3**, Bai et al. Confirmed: **900 M+ nodes, 5.9 B edges,
  50 M+ documents**. ⚠️ The **78,400 GPU-hours** figure the ledger uses to price corpus
  construction is **NOT in the abstract**. UNVERIFIED. It is doing real work in the plan (it is the
  argument for going synthetic) and must be sourced from the paper body or dropped.
- **Recursive graph bisection** — Dhulipala, Kabiljo, Karrer, Ottaviano, Pupyrev, Shalita,
  arXiv **1602.08820**. Confirmed real, confirmed "billions of vertices and hundreds of billions of
  edges." ⚠️ **No runtime, machine count, or complexity statement appears on the abstract page.**
  The 350 / 2,800 machine-hour figures for FB-300M / FB-1B come from the paper body and were not
  re-verified here.
- **SPFresh** — arXiv **2410.14452**, SOSP 2023. Confirmed LIRE. Headline condition quoted from the
  abstract: *"billion-scale vector index with **1 % daily update rate**… only 1 % of DRAM and fewer
  than 10 % of cores at peak."*
- **NEW, and missed by the entire reader set:** *Efficient and Effective In-place Graph-based Vector
  Index Updates* (Yi), arXiv **2607.15576** — 800 M vectors, **1.75× update throughput and 1.8×
  concurrent search throughput over SOTA at 73 % peak memory**; and *UBIS*, arXiv **2602.00563** —
  **+77 % search accuracy, +45 % update throughput** in streaming workloads. Both post-date SPFresh
  and both target exactly item 11's question.
- **NEW, and directly refutes a claimed gap:** *SPIDER: Improved Succinct Rank and Select
  Performance*, Laws, Bliven, Conklin, Laalai, McCauley, Sturdevant, arXiv **2405.05214** — succinct
  rank/select measured at **8 billion bits and larger**, 3.82 % space overhead. And *Engineering
  Practical Succinct Bit Vectors*, Garg, arXiv **2605.25528** — **33.7 ns per select** (RRRBitVec,
  ARM64, superblock sampling), 4.9× over binary-search select.

---

## 1. The plan's biggest number is wrong by 2.6–3.7×, and it is the item everything else waits on

Ledger item 9 — **"build the 10⁷-node corpus, 10–15 days"** — gates items 10, 11, 12, 13 and
transitively 14. It is the programme's stated blocker. It is also the estimate with the least
support behind it.

### 1.1 The linear part alone is 25.5 machine-days

DERIVED, from our own measured constants:

```
nodes/row               = 22,607 / 12,966            = 1.744
rows for 10⁷ nodes      = 10⁷ / 1.744                = 5,735,392
cold write-path cost    = 416.9 s / 1,086 rows       = 0.3839 s/row   (measured, MPS)
linear pipeline         = 5,735,392 × 0.3839         = 2,201,736 s
                                                     = 25.5 machine-days on the M4/MPS box
                                                     = 41.8 machine-days on an 8-core CPU box (×1.64)
```

The 1.64× is not a guess: it is our own measured embedder throughput, 82 texts/s on MPS vs 50/s on
CPU. GLiNER2 and the DeBERTa NLI gate are transformer forward passes that lose MPS identically.

**The 21.5 s rebuild figure from §0az is irrelevant here and must not be used.** That number is a
100 %-cache-hit replay (991× embeddings, 8,528× GLiNER2, 819× NLI). A fresh 5.7 M-row corpus is
100 % cache *miss* by construction. Anyone reaching for the rebuild number to defend "10–15 days"
is quoting a measurement of a different operation.

### 1.2 There is a live quadratic in the write path that nobody profiled above 13 k rows

`brain/stage2_er.py::_VecIndex` is the ER matcher's embedding index. Read the code:

```python
def append(self, nid, vec):
    self.ids.append(nid)
    self._vecs.append(np.asarray(vec, dtype="float32"))
    self._mat = None            # invalidate; re-stacked on next best()

def best(self, v):
    if self._mat is None or self._mat.shape[0] != len(self._vecs):
        self._mat = np.vstack(self._vecs)
    sims = self._mat @ np.asarray(v, dtype="float32")
```

Two properties, both fatal at 10⁷ and neither visible at 13 k:

1. `best()` is a **full linear scan over every existing entity of that type, per mention** —
   O(mentions × entities). The docstring is candid: the §0az fix moved the loop into BLAS, it did
   **not** change the asymptotics. Its own comment says *"at 500 k it is one of the dominant costs."*
2. `append()` sets `_mat = None`, so the **next** `best()` re-runs `np.vstack` over the entire list.
   A fresh build mints entities continuously — mint → match → mint → match — so this is close to a
   full O(E) copy per newly-minted entity, i.e. **O(E²) bytes of memcpy over the run**.

DERIVED at 10⁷ nodes, using the live type distribution:

```
entities at 10⁷ nodes      = 8,954 × (10⁷/22,607)      = 3,960,720
embed-strategy entities    = 60.2 %                     = 2,384,354  (5 types)
mean per-type block        = 2,384,354 / 5              = 476,871 vectors
resident matrix per type   = 476,871 × 768 × 4          = 1.465 GB
embed-typed mentions       = 1.882 × 10⁷ × 0.602        = 11,327,943

matmul  : 11.33e6 mentions × 1.465 GB / 20 GB/s         = 829,742 s =  9.6 machine-days
vstack  :  2.38e6 mints   × 2.93 GB / 20 GB/s           = 349,295 s =  4.0 machine-days
                                                        ER total   ≈ 13.6 machine-days
```

20 GB/s is a generous single-thread stream rate for a memory-bound `sgemv` on a commodity part; the
merge rate is assumed favourable; BLAS is assumed perfect. Every assumption is in the plan's favour.

### 1.3 Corrected item 9

```
ITEM 9 REAL  =  25.5 + 13.6  =  39.1 machine-days  (M4/MPS dev box, i.e. the FASTEST box we own)
             =  41.8 + 22.4  =  64.2 machine-days  (8-core CPU bench box)
LEDGER SAYS  =  10–15 days
UNDERSTATED  =  2.6×  to  4.3×
```

And the ledger's "days" column is headed *engineer*-days. Item 9 is **machine**-days. Those are not
interchangeable and mixing them is how a 40-day blocker gets budgeted as two weeks.

### 1.4 At 3×10⁹ the write path does not fit in RAM at all — by ~18×

DERIVED:

```
entities at 3e9 nodes  = 8,954 × (3e9/22,607)  = 1,188,216,039
embed-typed, per type  = 1.188e9 × 0.602 / 5   = 143,061,211 vectors
resident matrix        = 143.06e6 × 768 × 4    = 439 GB   PER ENTITY TYPE
                                        × 5    = 2,197 GB
```

**This is the hole in the dissertation.** The entire programme is an argument that the *read* path
fits in 24–64 GB. Nobody costed the *write* path's resident footprint, and its ER stage holds an
O(entities × 768 × 4) float32 matrix in RAM per entity type and linearly scans it per mention.
At the target scale that is 2.2 TB and an O(N²) scan.

The synthesis says the system is *"validated at 10⁷ and argued to 3e9 by mechanism."* The four
mechanisms named — ACL's n-independence, the roofline bandwidth split, BBHash's per-key constant,
LIMIT's per-level capacity — are **all read-path mechanisms**. There is no mechanism argument for
entity resolution, and the actual mechanism is adversarial to scale.

**⇒ MISSED DEPENDENCY #1, and the real critical path: "make the write path survive 10⁷, and have a
mechanism argument for 3×10⁹." The ledger has zero items for it.** Item 9 cannot start until this
is fixed, because item 9 *is* a write-path run.

---

## 2. The load-bearing topology constant does not reconcile with the live graph

Average out-degree 2.76 is used to derive: the 44.6 % offset share, the 10.3 bits/edge Elias-Fano
lever, the "EF beats vertex ordering" prioritisation, the 18.73 GB resident figure, and every N\*
capacity table in three chapters.

**The live graph measures 4.912.** 111,047 edges over 22,607 nodes. To get 2.76 you need either
62,395 edges (44 % fewer than live) or 40,234 nodes (78 % more than live).

The reconciliation is unambiguous: **excluding `TOPIC_AFFINITY` gives 2.965.** That edge type is
44,006 edges — **39.6 % of the entire graph** — concentrated on 161 topic/umbrella nodes at
**273 edges per node**.

This matters for four independent reasons, and I could not find a compression-measurement script
anywhere in `tools/` (52 scripts, all product verification/bench), so the measurement's graph
definition is **undocumented and not reproducible from the repo**.

### 2.1 The naive baseline the 44.6 % is measured against cannot exist at 3×10⁹

DERIVED. The synthesis states naive total = 25.19 bits/edge = 13.60 (gap-coded edges) + 11.59
(offsets). Then:

```
11.59 bits/edge × 2.76 edges/node = 31.99 bits/node  ⇒  the baseline is a u32 offset array
```

At 3×10⁹ nodes the edge count is 8.28e9 (at d̄=2.76) or **1.474e10 (at the live d̄=4.912)**. Both
exceed `u32::MAX` = 4.295e9. **A u32 offset array is physically impossible at target scale.** So the
"44.6 % of topology cost is the offset array" headline is measured against a baseline that cannot be
built. The honest baseline is u64 = 64 bits/node, which makes the offset share *larger* at d̄=2.76
and materially *smaller* at d̄=4.912 — the comparison is not stable under the very correction that
is needed.

### 2.2 The "EF is the bigger lever than ordering" prioritisation is degree-dependent

Offsets are per **node**; gap-coded edges are per **edge**. So the offset share is `bits_per_offset
/ d̄` and shrinks as degree rises, while the vertex-ordering saving (4.4 bits/edge) is an edge-side
quantity and does not.

```
d̄ = 2.76 (assumed) : naive offsets 32/2.76 = 11.59 b/e ; EF ≈ 1.26 b/e ; EF saves 10.33 b/e
d̄ = 4.912 (LIVE)   : naive offsets 32/4.91 =  6.52 b/e ; EF ≈ 0.71 b/e ; EF saves  5.81 b/e
```

The claimed ratio EF-vs-ordering falls from **10.3 : 4.4 (2.34×)** to **5.81 : 4.4 (1.32×)**. That is
not a rounding difference — it is the difference between "EF is the dominant lever, deprioritise
reordering" and "they are comparable, and reordering also buys traversal locality that EF does not."

### 2.3 The RAM budget fails at both the 24 GB and 32 GB rungs

DERIVED, holding 13.60 gap-bits/edge and 3.47 EF-offset-bits/node constant:

| | edges at 3e9 | gap-coded | EF offsets | forward-only | + MPH 1.39 + centroids 1.8 | bidirectional |
|---|---:|---:|---:|---:|---:|---:|
| synthesis d̄ = 2.76 | 8.28e9 | 14.08 GB | 1.30 GB | 15.38 GB | **18.57 GB** | ~33.9 GB |
| **LIVE d̄ = 4.912** | **1.474e10** | **25.05 GB** | 1.30 GB | **26.35 GB** | **29.54 GB** | **~55.9 GB** |

At the live degree: **24 GB fails outright. 32 GB leaves 2.5 GB for the payload cache, the delta
level, and everything else — and the scale chapter separately wants ~23.5 GB for the BM25 leg.
Bidirectional at 55.9 GB consumes essentially the whole 64 GB ceiling before a single payload page
is cached.** This is a strictly worse position than any of the three RAM analyses in the reader set,
including the pessimistic ones.

### 2.4 Three other measurements were taken on the same de-hubbed graph

- **ACL push flatness (29,411 pushes, 4.4 % of the bound).** `TOPIC_AFFINITY` puts 273-degree hubs in
  the graph. Local push cost is driven precisely by hub encounters — the design's own "hub caps on
  BOTH sides" exists for this. A flatness measured with 39.6 % of edges and the entire topic-hub
  structure invisible is not evidence about the graph the system will traverse.
- **Conductance / community structure.** `TOPIC_AFFINITY` is what links signals *across*
  integrations. Deleting it makes the graph far more partitionable, biasing the recursive-bisection
  prize **optimistic**.
- **Retrieval quality (nDCG@10 0.846).** §0bf explicitly *fixed* the bug that discarded all 44,006
  `TOPIC_AFFINITY` edges. So the shipped retriever traverses the d̄=4.912 graph while the capacity
  model is built on the d̄≈2.76 graph. **These two cannot both be right.**

**⇒ MISSED DEPENDENCY #2: "Is `TOPIC_AFFINITY` in L0 or not?" is a one-line decision that gates
every capacity number, every compression claim, the EF-vs-ordering prioritisation, the BP go/no-go,
and the ACL flatness result.** It is not in the ledger. It costs half a day and it should be item 0.

---

## 3. The ledger contains no build items whatsoever

Items 0–16 are all measurements. Nothing in the plan builds:

| layer | required artefact | in ledger? |
|---|---|---|
| L0 | Elias-Fano CSR writer + reader, minimal perfect hash, io_uring reader, atomic epoch publish | **no** |
| L0 | recursive-bisection reorder implementation (parallel) | **no** (item 15 *runs* it) |
| L1 | 4-level pyramid construction, MRL-64 int8 centroid training, Extended RaBitQ encoder, boundary replication | **no** |
| L2 | wave-batched ACL push over the compressed CSR | **no** |
| L3 | pack assembler, MiniCheck wiring, Chao estimator, conformal stop | **no** |
| L4 | namespace manager, delta level, merge scheduler | **no** |

I checked. `tools/` holds 52 scripts, every one a product verification or bench harness. A repo-wide
grep for `elias|EliasFano|rabitq|RaBitQ|minimal perfect|bbhash|io_uring|recursive.bisection` outside
the research directory returns **nothing**. There is no `rust/`, no `cartograph/`, no `engine/`.
**Zero lines of CARTOGRAPH exist.**

PROPOSED sizing for the build, marked as my estimate and nothing more:

| work | engineer-days |
|---|---:|
| L0 artefact + reader (EF, MPH, io_uring, versioned atomic publish, checksums) | 30–50 |
| parallel recursive-bisection implementation | 10–15 |
| L1 pyramid + RaBitQ encoder + boundary replication | 20–30 |
| L2 wave-batched push over compressed CSR | 10–15 |
| L3 + L4 (pack, coverage, namespace, delta, merge) | 20–30 |
| integration, FFI boundary, rewiring `bench_retrieval.py` onto the new engine | 15–20 |
| **build subtotal** | **105–160** |
| research ledger (corrected, §5) | 75–95 |
| **programme total** | **180–255 engineer-days** |

The synthesis presents **"≈50–60 engineer-days"** in a way that reads as the programme cost. It is
the research cost of an unbuilt system, and it is itself understated. **A reader who budgets from
that number will be wrong by 3–4×.**

---

## 4. The stated critical path is not the real one, and the plan buys one box for two jobs

### 4.1 The ledger's own chain

`9 (15 d) → 13 (8 d) → 14 (3 d)` = **26 days**. With item 9 corrected: `39 + 8 + 3` = **50 days
serial**, before anything is built.

### 4.2 The resource conflict the ledger does not model

Item 0 is *"quiet dedicated bench box — **blocks all timing work**."* Items 1, 4, 5, 7, 15 all need
that box quiet. Item 9 needs a box for **39–64 machine-days continuously**.

You cannot run a 40-day model-saturating corpus build on the machine whose defining requirement is
that nothing else is running on it. CLAUDE.md §0aq/§0as/§0bm document this failure mode three
separate times — the same configuration measuring 15.2 s and 2.8 s, load average 97 on 10 cores,
"quote the accuracy, never the clock."

**⇒ MISSED DEPENDENCY #3: the plan needs two machines — a quiet 8-core bench box AND a separate
build box sized for the write path (which, per §1.2, needs ≥ 8 GB of headroom for ER matrices alone
at 10⁷). Item 0's "2 days" is a procurement task priced as an engineering task, and it buys half the
hardware the ledger requires.**

### 4.3 Two items depend on artefacts that do not exist

- **Item 4** (EF select microbenchmark @3e9, 2 d, "gates 0") needs either a real 3×10⁹-element EF
  structure — which requires L0 to exist — or a synthetic monotone sequence, which does not exercise
  our access pattern. The ledger picks neither and prices it as if the choice is free.
- **Item 7** (2-level vs 4-level pyramid ablation, 3 d, "gates 0") needs an L1 pyramid. The measured
  "recall@10 0.887 at m=8 on MRL-64 int8 centroids" implies a prototype existed in some scratch
  form; nothing of the kind is in the repo. If it must be rebuilt, item 7 is 3 days of *measurement*
  behind an unpriced week of *construction*.

### 4.4 Two items have no ground truth

- **Item 6** (ER false-merge audit, 4 d, no prerequisite listed). A false-merge audit requires a
  labelled ER gold set. **None exists in the repo.** Building one over 8,954 entities — even a
  stratified sample of a few hundred merge decisions with adjudication — is itself several days and
  is not in the ledger. As written, item 6 measures nothing.
- **Item 3** (f₁/f₂ overlap census, 1 d). `bench_retrieval.py` holds **757 labels over 12 queries**.
  Chao's estimator variance explodes as f₂ → 0, and the plan's own §4 note admits a **±48 % standard
  error**. Twelve queries cannot support a per-query f₂; a pooled f₂ across 12 queries measures
  something else. The census needs a much larger judged pool first, which gates it behind item 13's
  canary panel — **the ledger lists item 3 as ungated and item 13 as depending on item 9.** The
  dependency runs the wrong way.

---

## 5. What to CUT, on our own evidence

| # | item | days | verdict |
|---|---|---:|---|
| 16 | GBDT page prefetcher on ACL traces | 4 | **CUT.** `synth-hardware` already concludes DEFER: the learned prefetcher is bounded by the same **≤1.35×** ceiling as the free mechanism (huge pages + MLP + software prefetch), which is items already in the plan. Spending 4 days to reach a ceiling you get for free is negative value. |
| — | metric / triangle-inequality pruning | — | **STAY CUT.** Measured: **73–75 % of corpus scanned at 768-d AND at 256/128/64-d.** The failure is intrinsic dimension, not the bound's tightness. TRIM (SIGMOD'26, paywalled) cannot resurrect it: a better admissible bound over the same geometry still prunes nothing when the distance distribution is concentrated. Resolve the paywall for completeness; do not budget follow-on work against it. |
| — | type-partitioned per-edge-type CSR | — | **STAY CUT.** Measured **25.99 → 36.81 bits/edge**. Each fragment pays a full offset array at per-(source,type) degree ≈ 1. |
| — | interval / run coding of adjacency | — | **STAY CUT.** Measured worse. A KG has no runs of consecutive neighbour ids. |
| 4 | EF microbenchmark, 2 days, build-your-own | 2 → **0.5** | **REDUCE.** The claimed gap ("no published EF work above 1e8") is **false**: SPIDER (arXiv 2405.05214) measures succinct rank/select at **8 billion bits and larger**, and arXiv 2605.25528 reports **33.7 ns/select** on ARM64. Use `sux`/SPIDER rather than writing a harness. |
| 7 | navigability **theorem** for a coarsened pyramid | (part of 3 d) | **CUT the theorem, KEEP the ablation.** Three days cannot settle an open theory question that the synthesis itself says no paper has proved. The 2-level-vs-4-level ablation at matched scan cost is cheap and decisive; the proof is a PhD, not a ledger line. |
| 15 | full BP pass | 3.5 machine-d | **RE-GATE.** Currently gated on item 5 (conductance). It must *also* be gated on the §2 degree reconciliation, because BP's stated prize (5.42 bits/arc × 16.56e9 arcs = 11.2 GB) is computed from the disputed d̄. At the live d̄ the arc count is 1.474e10 and the prize is a different number. |
| 11 | LIRE-shaped vs FreshDiskANN-shaped delta | 5 | **KEEP, RESCOPE.** SPFresh's abstract states its condition explicitly: **1 % daily update rate**. Our ingest is continuous, bursty and entity-clustered by construction (§0aj). And the reader set missed two newer results that change the design space: **Yi (arXiv 2607.15576, 800 M vectors, 1.75× update throughput at 73 % peak memory)** and **UBIS (arXiv 2602.00563, +45 % update throughput streaming)**. Read both before running item 11, or you will A/B two options while a third dominates. |

**Net: −4 days of certain waste (item 16), −1.5 days of avoidable reinvention (item 4), one
theorem removed from a ledger it never belonged in, and two items re-gated so they measure the right
graph and the right competitor set.**

---

## 6. Two more things that will bite, in descending order of damage

### 6.1 The 10⁷ corpus must be synthetic, and synthetic invalidates items 10, 11 and 15

Real LLM extraction at this scale is priced by the plan itself at ~30 GPU-years, extrapolated from
AutoSchemaKG (900 M nodes / 5.9 B edges / 50 M documents — confirmed; the GPU-hour figure behind the
extrapolation is UNVERIFIED). So item 9 must use `simulate/`.

`simulate/` is a template-driven world generator (`world.py`, `builders.py`, `gen.py`,
`prose_llm.py`) that today produces ~12,950 rows. Reaching 5.7 M rows means scaling it **~443×**.
A template generator scaled 443× **multiplies the number of communities rather than growing them**:
degree distribution stays pinned to the template's fan-outs, communities stay the size the templates
make them, and cross-community edges stay proportionally rare.

Every constant in this dissertation is a property of *real* topology. On a 443×-replicated synthetic
graph:

- **conductance falls** (more, smaller, cleaner communities) → recursive bisection looks **better**
  than it is → item 15's go/no-go is biased toward "go";
- **bits/edge falls** (more locality) → the compression story looks **better** than it is;
- **ACL push stays flat** almost by construction, because the hub structure never grows → item 10's
  headline finding is a property of the generator;
- **the relevant-set growth law (item 10) measures the generator's parameters, not the world's** —
  and item 10 is the experiment that decides whether recall@k is a meaningful metric at all.

**⇒ MISSED DEPENDENCY #4: before item 9 produces anything usable, the generator needs a validation
step showing that its degree distribution, clustering coefficient and community-size distribution at
443× match the real graph's at 1×.** If they do not, items 10, 11 and 15 are measuring `simulate/`.
That validation is not in the ledger and is a real prerequisite, not a nicety.

### 6.2 Elias-Fano decode is 1.4–3.5× the *entire* stated retrieval budget

The plan budgets ~2–4 ms for all retrieval and treats EF decode as an open question. It is now
bracketed by real measurements:

```
81,000 ACL touches × 2 selects/node × 33.7 ns  (measured warm, arXiv 2605.25528)  =  5.46 ms
81,000 ACL touches × 2 selects/node × 85 ns    (DRAM-latency class)               = 13.77 ms
```

Even the **warm** case is larger than the whole retrieval budget. This is not a "candidate novel
measurement" to schedule — it is a live threat to the L0 design that two existing papers can settle
this week. And it couples hard to §1: the plan's own note that *"EF's 10.3 bits/edge is only
affordable at MLP ≥ 10"* means the compression win and the latency budget are the same decision.
Note also that at the live d̄=4.912 the EF saving is **5.81** bits/edge, not 10.3 (§2.2) — so the
thing being paid for with 5.5–13.8 ms is roughly **half** what the plan believes it is buying.

---

## 7. The plan I would defend

Reordered by what unblocks what, not by intellectual interest.

**Week 0 — three half-day items that can invalidate the whole design (do these before anything):**

| # | item | days | why first |
|---|---|---:|---|
| A | **Resolve the graph definition.** Is `TOPIC_AFFINITY` in L0? Re-measure bits/edge, offset share and d̄ on *both* graphs, with a committed `tools/measure_topology.py` so it is reproducible. | 0.5 | Gates every capacity number, the EF-vs-ordering call, the BP prize, and the ACL flatness result. §2. |
| B | **Profile ER at 10⁵ and 3×10⁵ entities** and fit the curve. Confirm or refute §1.2's 13.6 machine-days. | 1 | Decides whether item 9 is 15 days or 64, i.e. whether the programme's blocker is 2 weeks or 3 months. |
| C | **Encoder forward pass on target-class CPU, batch 1** (ledger item 1). | 0.5 | If it is 10–100 ms against a 2–4 ms retrieval stack, most of the L0/L2 optimisation programme is optimising 3 % of the budget. |

**Then, and only then:** stand up **two** boxes (bench + build), fix the write path, and start the
corpus with a validated generator.

**Kill criteria, stated in advance:**

- If (A) shows the retrieval graph is d̄ ≈ 4.9, **the 24 GB target is dead** — re-baseline at 40 GB
  or drop bidirectional connection queries, and say so in the abstract.
- If (B) confirms ER is O(mentions × entities) with a 439 GB/type resident matrix at 3×10⁹, then
  **"argued to 3e9 by mechanism" is false as written** and must be narrowed to "the read path is
  argued to 3e9 by mechanism; the write path is validated at 10⁷ and is an open problem."
- If (C) shows the encoder dominates, cut items 4, 15 and 16 outright and spend the time on the
  encoder.
- If the generator validation in §6.1 fails, items 10, 11 and 15 do not run until it passes.

---

## 8. Honest accounting of this review

**PUBLISHED and verified by me this session:** arXiv 2508.21038 (title/authors only — the cubic is
UNVERIFIED), 2505.23628 (node/edge/doc counts; GPU-hours UNVERIFIED), 1602.08820 (existence and
scale claim; **runtime UNVERIFIED — not on the abstract page**), 2410.14452 (SPFresh, 1 %/day
condition quoted), 2607.15576 (Yi), 2602.00563 (UBIS), 2405.05214 (SPIDER, 8e9 bits),
2605.25528 (33.7 ns/select).

**MEASURED by me:** every row of the §0 table, live against `atmos_kg`.

**DERIVED (arithmetic shown):** §1.1, §1.2, §1.3, §1.4, §2.1, §2.2, §2.3, §6.2.

**PROPOSED (my judgement, not measured):** the build-effort table in §3; the 20 GB/s stream rate and
50 % merge rate in §1.2; the claim that a 443×-scaled template generator preserves community count
rather than community size (§6.1) — this is a strong claim about `simulate/` that I inferred from its
module structure and did **not** verify by running it, and it should be checked before it is quoted.

**What I could not check:** DuckDuckGo was CAPTCHA-blocked for the entire session, so all search ran
through the arXiv export API and direct abstract pages. No paper *body* was read. TRIM (SIGMOD'26)
remains paywalled and unread. The 350 / 2,800 machine-hour recursive-bisection figures, the
78,400 GPU-hours, and the LIMIT cubic all live in paper bodies and remain second-hand.
