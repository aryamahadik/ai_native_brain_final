# SESSION HANDOFF — Stage 1 topology & compression (2026-08-02)

**Branch** `stage1/topology-measurement` · **HEAD** `0f0c20c` · **22 commits, all pushed**
Every commit is confined to `tools/` and `docs/`. Nothing in `brain/`, `server.py`, or the frontend
was touched by this session.

**Headline: 2×10⁹ nodes went from 23.6 GiB to 10.3 GiB — it now fits a 16 GB machine.**
The lever was never the encoder. It was arc count, plus a graph ordering, plus two bugs of mine.

---

## 0. THE ONE-PARAGRAPH VERSION

The task was "fit 2 billion KG nodes in 16 GB RAM". The budget said 23.9 GB and every compression
idea was worth single-digit percent. Two things broke it open: (1) bits/arc rises only **−1.38 per
*doubling* of degree**, so **cutting arcs is nearly linear in savings** while cutting bits/arc is
impossible — and half the arcs turned out to be free to drop; (2) my own graph *sampler* was
producing half-directed graphs, which destroyed the community structure that a clustered ordering
needs, and had been hiding the single largest compression lever for the whole session.

---

## 1. WHAT WAS MEASURED (experiments E1–E9)

All on **soc-LiveJournal1** (4.85 M nodes / 69.0 M arcs, SNAP) and our own KG
(21,541 nodes / 114,922 arcs, from `~/.cache/atmos_kg/ann/atmos_kg/`).

| # | question | tool | answer |
|---|---|---|---|
| **E1** | does bits/arc grow with N? | `measure_topology_scaling`, `stage1_complete` | **yes, +0.96/doubling** (density pinned at 14.00) |
| **E1b** | how much is the encoder costing? | `measure_codecs` | **ζ₄ best** of {varint, γ, δ, ζ₂, ζ₃, ζ₄}: −3.6% full graph. **Reference/copy coding −2.5%**, not the −15% assumed |
| **E2** | does reordering pay? | `bisect_bp` | **−22.1%** on the full 4.85 M graph (16.25 → 12.66); −22.3/−20.7/−21.8% at 100k/320k/1M |
| **E3** | does demotion cost recall? | `ablate_demotion` | **no** — 9/12 queries byte-identical, sign test p = 1.000. Set size **37.6%** of arcs |
| **E4** | real decode rate? does MLP help? | `zeta_codec.c`, `measure_decode` | round-trip **byte-identical** over 3 M gaps. **Interleaving ≤6%, saturates at S=4** |
| **E5** | bits/arc vs **degree**? | `measure_degree` | **−1.38 per doubling of degree** — the finding that reframed everything |
| **E6** | does a good ordering flatten the N-slope? | `measure_slope_ordered` | measured +0.89 → **later shown to be a sampler artefact, see §3** |
| **E7** | how many arcs does retrieval need? | `ablate_prune` | **direction is not a coin flip** — see below |
| **E9** | verify the research fleet's claims | `verify_head_ordering` | **found two bugs of mine**, see §3 |
| **★** | does retrieval survive compression? | `build_l0` | **nDCG identical to 4 decimals**, 2.34× smaller |

### The capstone — retrieve THROUGH the compressed artifact

| source of adjacency | nDCG@10 | R@20 | MRR | ms/query |
|---|---|---|---|---|
| scipy CSR (uncompressed) | 0.8552 | 0.362 | 0.903 | 7.9 |
| **ζ₄ + bisection** | **0.8552** | 0.362 | 0.903 | 8.0 |

Round trip: **21,541 / 21,541 lists identical.** Compression is lossless by construction, so
identical rankings are the *pass condition*, not a bonus — a near-miss is the dangerous result.

### E7 — direction is not a coin flip (the only significant result in the ablation)

72.7% of non-demoted arcs are signal↔entity, and MENTIONS runs signal→entity, so the true
direction is recoverable **from node types alone**, no database needed.

| orientation | arcs/node | graph leg | p |
|---|---|---|---|
| TRUE **signal→entity** | 1.66 | **0.089 (−0.230)** | **0.04** |
| random coin | 1.66 | 0.315 (−0.004) | 1.00 |
| TRUE **entity→signal** | 1.66 | **0.324 (+0.005)** | 1.00 |

**The random-coin proxy sat exactly between the two real orientations and would have hidden this
entirely.** Mechanism (checked, not a pooling artefact — entities were pooled 731× and judged
relevant at 19.4% vs signals' 23.5%): a signal has only ~1.9 entity neighbours, so 8 seeds reach
~15 candidates instead of 100.

⚠️ **SCOPE:** this validates the shipped **1-hop** fast lane only. Entities are the
cross-integration glue, so 2-hop signal→entity→signal still needs those arcs somewhere. Read it as
*"the 1-hop expansion should not follow them"*, **not** "delete them".

### E9 — the ordering result (after the sampler was fixed)

| ordering (undirected sampler, degree 3.33) | 15k | 60k | 240k | 960k | slope | @2×10⁹ |
|---|---|---|---|---|---|---|
| bisection | 12.006 | 12.909 | 15.814 | 16.751 | +0.79 | 25.5 |
| comp_hier (flat partition) | 11.052 | 12.269 | 14.839 | 16.370 | +0.89 | 26.1 |
| **rec_lv16 + source-delta head** | **10.735** | **11.236** | **13.595** | **13.930** | **+0.53** | **19.8** |

Only the **recursive** decomposition to a fixed leaf size flattens the slope — a flat partition
tracks bisection exactly. Its fingerprint is `med|head − source|`, which held **11 → 10 → 16 → 19**
across six doublings.

---

## 2. THE ANSWER — 2×10⁹ in 10.3 GiB

| configuration | bits/arc | stream | EF | fixed | **total** |
|---|---|---|---|---|---|
| bisection, no arc cut *(session start)* | 25.5 | 19.77 | 1.96 | 1.89 | **23.6 GiB** |
| bisection + directed + cap 32 | 27.3 | 8.64 | 1.68 | 1.89 | 12.2 GiB |
| **rec_lv16 + directed** *(zero measured accuracy cost)* | 21.2 | 8.19 | 1.66 | 1.89 | **11.7 GiB** |
| **rec_lv16 + directed + degree cap 32** | 21.6 | 6.83 | 1.60 | 1.89 | **10.3 GiB** |

**Four independent levers, each measured:**
1. **Demotion** — TOPIC_AFFINITY/HAS_TOPIC/ENTITY_TOPIC → L1 posting lists. −37.6% arcs, p = 1.000
2. **Directed storage, entity→signal** — −50% arcs, graph leg **+0.005**
3. **Degree cap 32** — −18% arcs, graph leg −0.005
4. **Recursive-Louvain ordering + Boldi-Vigna source-delta heads** — −22% bits/arc at 2×10⁹

Reproduce with `python3 -m tools.budget`. Gates: `python3 -m tools.verify_stage1` (**64 checks**,
mutation-tested).

---

## 3. MY OWN ERRORS — read this section first if you are continuing the work

Five, all caught, all in the optimistic direction. They are the most useful thing in this document.

1. **The sampler was broken, and it hid the biggest lever.** `stage1_complete.sample_matched`
   thins the *arc* list independently, so `(u,v)` survives while `(v,u)` dies — **88,004 asymmetric
   entries out of 49,810 arcs**. Gap coding barely notices; **Louvain cannot find communities on a
   half-directed graph**. Every ordering experiment run through it (including my E6 "refutation" of
   the community ordering) was measuring a graph I had destroyed. Fixed by
   `verify_head_ordering.sample_symmetric`, which thins *edges* and asserts the result is undirected.
   ⚠️ **E1 and E5 still use the broken sampler.** They only measured natural/BFS/bisection, which are
   far less symmetry-sensitive — but **the −1.38 degree slope has not been re-verified and it is
   load-bearing for the whole arc-cut half of the budget.**
2. **A sign error made every pruned arm ~1 GB too cheap.** `gb_at_2e9` wrote `BPA − slope·log2(d/d₀)`
   where E5 fits `BPA + slope·log2(d/d₀)`, so bits/arc *fell* as arcs were cut. It survived a full
   run and three re-runs because **a wrong-signed slope still yields a monotone, believable table**.
   Now asserted at import (`tools/ablate_prune.py`), mutation-tested.
3. **The budget omitted the offset column entirely** — it is **37% of the artifact** at our degree,
   not the ~7% assumed. The plan already contained the right number in a different section (Stage 0
   list: "44.6% of topology cost at degree 2.76") and the budget used the wrong one.
4. **Stored arcs were under-counted by exactly 2×.** The plan's 2.76 arcs/node is the *unique-edge*
   count; the traversal graph is symmetric by design, so the artifact carries **5.34**.
5. **The judged pool moved with each cut.** `OfflineEngine.pool` calls `self.graph_hop`, which
   respects the active mask — so each cut shrank the pool it was scored against, shrinking the ideal
   DCG and flattering the cut. Now frozen as the union over all arms. *(Found by the research fleet.)*
   **Re-run after the fix: every number unchanged.**

Also worth knowing: **a robustness check overturned a headline.** The "directed is free" arm first
read +0.011 ("removing half the arcs makes it *better*") — and `mask_directed`'s `seed` was silently
ignored, so every "seed" gave the identical orientation. Across three real orientations the
graph-leg delta is **−0.004 every time**, while the *fused* number swings ±0.007. **The fused number
was the noisy one; the isolated leg was the signal.**

---

## 4. REPO STATE — two separate bodies of work in one tree

**MINE — committed and pushed, 22 commits, `tools/` and `docs/` only:**

```
tools/  bisect_bp.py  measure_codecs.py  measure_decode.py  measure_degree.py
        measure_slope_ordered.py  stage1_complete.py  build_l0.py  elias_fano.py
        zeta_codec.c  budget.py  ablate_demotion.py  ablate_prune.py
        verify_stage1.py  verify_head_ordering.py  dedupe_edges.py  repair_indexes.py
docs/   MASTER_BUILD_FINAL_PLAN.md (§4, §8 rewritten)
```

**NOT MINE — 27 files UNCOMMITTED, sitting on top of this branch:**

```
 M  .env.example  CLAUDE.md  brain/config.py  brain/llm_core.py  server.py
    brain/read/{agentic/controller,kg_worker,rag/corpus,rag/rerank}.py
    agentloop/{loop,tools_kg}.py  chat_{artifacts,meta,vision}.py
    webtool/{agent,config,deep,providers}.py  livechat/agent.py  simulate/prose_llm.py
    frontend/{app/api/aichat/route.ts, components/aichat/backend-attachment-adapter.ts,
              constants/model.ts}
 ?? brain/provider.py  brain/read/kg_sweep.py  tools/verify_kg_sweep.py
```

This is the **DeepInfra provider swap** (CLAUDE.md §0bx/§0by) done by a different session in this
same working tree. **It has never been committed** — if anything disturbs the tree it is
unrecoverable. **Snapshot it to its own branch before doing anything else.**

---

## 5. BILLING — what this session cost

**Zero paid API calls.** Verified, not assumed:

- All 16 tools run are **local-only** (numpy / C / local EmbeddingGemma). The only `httpx` anywhere
  is `repair_indexes` → `localhost:2480`, your own ArcadeDB.
- `bench_retrieval.judge()` — the one LLM path in this tooling — **never fired**. Gated at
  `tools/bench_retrieval.py:315` on `--judge or not qrels`; `--judge` was never passed and
  `qrels_retrieval.json` already existed (987 labels, **mtime Jul 30**).
- `brain/embedder.py` contains **no network code** — local SentenceTransformer only.

The one real spend: a **13-agent research fleet, 4.27 M tokens — on the Claude subscription**, not
on DeepInfra/Fireworks/Mistral keys.

**The Fireworks Jul 30–31 burn (244 M tokens) predates this session by two days.** Consistent with
the eval suites in CLAUDE.md §0bh/§0bi/§0bm/§0bn — LoCoMo (1,986 questions), LongMemEval, BEAM-1M,
LongBench v2 — plus the 987-label LLM-judged retrieval benchmark whose file is stamped Jul 30.
**Today's DeepInfra traffic is the other session's provider probing — INFERRED from timestamps and
what that swap touched, NOT audited.**

---

## 6. WHAT IS **NOT** DONE

| item | why it matters |
|---|---|
| **Nothing is implemented** | `rec_lv16` ordering, source-delta heads, directed storage, degree cap all live in `tools/` as measurement harnesses. **None of it is in `brain/`.** That is Stage 3 |
| **The −1.38 degree slope is unverified** | measured with the broken sampler; load-bearing for the arc-cut arithmetic |
| **Accuracy rests on 12 queries** | all point-shaped. MS MARCO arm would take validation from 22.6 k → 8.8 M records |
| **Scale**: largest graph built + retrieved through is **21,541 nodes** | topology measured to 960 k. **11 doublings of extrapolation to 2×10⁹** |
| **Stage 1 ran at 1/8 the planned scale** | plan specified Twitter-2010 (41.7 M / 1.5 B arcs); ran on LiveJournal (4.85 M / 69 M). *The plan's own gating test needed ~67 GB of RAM — it was never executable on this box* |
| **The provider-swap audit** | not started: (a)–(g) and the 4 open items in the user's brief |

---

## 7. NEXT STEPS, IN ORDER

1. **Snapshot the 27 uncommitted files to their own branch.** No behaviour change; purely so the
   provider swap is recoverable. Everything else is blocked behind this.
2. **Re-verify the −1.38 degree slope with `sample_symmetric`.** Cheapest of the open items and the
   one that could still move the 10.3 GiB answer. ~30 min.
3. **The provider/billing audit** — every model id classified NEEDED / FALLBACK / DORMANT / DEAD,
   which keys are actually required, what the Mistral jury costs per investigation
   (`brain/read/jury.py` — 3 votes per candidate on its own key pool, **never quantified**), and
   which `tools/` harnesses can burn tokens accidentally.
4. **Start ArcadeDB + the server, run one real chat turn and one lookup.** No live turn was ever run
   this session. Also clears the two gates that fail only because the DB is down
   (`verify_investigation` G11, `verify_lc_agent` G1).
5. **`tools/ablate_sweep.py`** — `graph_sweep`'s benefit is unproven on a KG. Model it on
   `ablate_demotion`, freeze the pool as the union over both arms, add enumerate/order-shaped
   queries (the existing 12 are all point-shaped), require flag-off regression **exactly 0.000** and
   sign-test p < 0.05. **Report null honestly if it measures null.**
6. **MS MARCO accuracy arm** — BM25-only ≈ 17 min, or ~3.4 h with embeddings.
7. **Stage 3 implementation** of the four levers into `brain/`.

---

## 8. ENVIRONMENT TRAPS (each of these cost real time here)

- **Run gates under SYSTEM `python3`, not `.venv`.** `bm25s` is installed only in system python3;
  under `.venv` the lexical leg degrades silently and looks like a code fault. **Compare
  `sys.prefix`, never `realpath`** — a venv's `bin/python` symlinks to the base interpreter, so
  realpath makes them look identical and the re-exec silently never fires.
- **`py_compile` proves syntax, not that a name is in scope.** Lint for F821.
- **Stale `__pycache__` will make a restored file look broken.** Cost 10 minutes here.
- **Never pipe a long run through `tail`** — it buffers until EOF. Use `nohup python3 -u … > log`.
- **Machine load makes wall-clock unreliable.** Load hit 21 on 10 cores; the same decoder measured
  69.4 then 36.8 M arcs/s. **Trust ratios measured within one run, token counts, and interleaved
  A/B pairs — never absolute seconds.**
- **`server.py` runs `reload=True` watching the whole repo** — any file save bounces the backend and
  can drop an in-flight SSE.
- **Do not `next build` over `.next/` while the dev server serves it.** Build into `NEXT_DIST_DIR`.
- **ArcadeDB is currently STOPPED** (Docker Desktop down) — deliberate, to protect the live DB.
  Data is safe in the `arcadedb_data` volume.

---

## 9. THE METHODOLOGICAL POINT WORTH KEEPING

Every one of my five errors produced a **plausible, monotone, believable** result. None of them
looked wrong. What caught them was, in order: an assertion on the *direction* of a relationship, a
*robustness* check across seeds, an *independent* re-measurement of someone else's claim, and a
*mutation test* that proved a gate could go red.

**A number that looks reasonable is not evidence. A check that cannot fail is not a check.**
