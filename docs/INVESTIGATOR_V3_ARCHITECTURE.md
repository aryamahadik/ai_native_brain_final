# Investigator v3 — the Agentic RJR architecture

**Status:** scale layer BUILT + MEASURED; agentic controller + tool belt in build.
**Scope:** `brain/read/agentic/` — purely ADDITIVE. The legacy `brain/read/investigate_all.py`
pipeline is byte-identical and remains the fallback (`git status` shows one untracked directory).

---

## 0. Why redesign

The v2 investigator is a **fixed** R0→R11 sequence: one 1,440-line procedural function where every
stage is an unconditional call. It cannot adapt its strategy to the question, cannot decide to
search wider, and cannot skip work that does not apply. It also cannot survive scale.

Everything below was **measured on the live `atmos_kg`** (24,389 nodes / 79,650 edges / 12,956
signals), not estimated.

### The four scale walls

| # | Mechanism | Measured today | Projected @ 500k signals |
|---|---|---|---|
| 1 | `graph.KG.load()` pulls every row into RAM + a networkx graph | 467 MB, 1.0 s | **~18 GB**, ~39 s |
| 2 | `nx.pagerank` iterates the WHOLE graph per call | 210 ms | **~8.1 s/call** |
| 3 | `kg_nodes.embedding` is a JSON **string** (~7,961 chars ≈ 8 KB/node); bulk fetch | 5,000 rows → **3.2 s / 38 MB** | **~320 s + 3.8 GB per query** |
| 4 | `question_mode.direct_signal_ids()` full-corpus text scan | O(all signals) | O(500k) per landscape query |

Wall 3 is the one that surprises: **fetching vectors is the single most expensive thing the read
path can do.** Any design that reads embeddings from ArcadeDB at query time is dead on arrival.

---

## 1. The two-half insight

The read path has two halves with completely different cost profiles:

- **RETRIEVAL** (load · scope · PPR · score · direct-scan) is **O(corpus)**. This is where all four
  walls live.
- **REASONING** (jury · reduce · bound · investigate · debate · synthesize) only ever touches the
  **bounded** survivor set — a few hundred nodes at most.

A grep of what the reasoning half actually consumes off the `kg` object returns just **ten members**:

```
get · is_signal · neighbors · label · node_text · node_context · node_brief
signal_timestamp · signals · g
```

So the battle-tested reasoning stages can be **reused verbatim** — CLAUDE.md's *"wrap, don't
rewrite"* — behind an adapter that serves that interface with lazy, bounded fetches. Only the
retrieval half gets rebuilt.

---

## 2. The scale layer (BUILT + VERIFIED)

### `kgstore.py` — bounded, seed-driven KG access

| Capability | Implementation | Measured |
|---|---|---|
| Semantic recall | **hnswlib** ANN index, persisted + memory-mapped. Built ONCE from the JSON embedding strings; **zero** DB vector traffic at query time. | cold build 129 s · **reload 1.34 s** · query **3.6–58 ms** |
| Exact PPR | **scipy CSR** sparse power iteration (`ppr`) | adjacency **0.6 MB** (24,389 nodes / 143,994 nnz) · **15–47 ms** |
| Approx PPR | Andersen-Chung-Lang local push (`local_ppr`) — work is O(1/(α·ε)), independent of \|V\| | fallback path only |
| Lexical recall | SQL-side bounded `LIKE` + `LIMIT` | 53–160 ms |
| Graph expansion | ONE batched query per frontier wave | ~61 ms / 2,000 edges |

**The PPR correction (research-driven).** The legacy 8.1 s/call projection is a *networkx*
artefact, **not** an inherent cost of PPR. HippoRAG-2 / SPRIG measure exact sparse personalized
PageRank at **77–128 ms median on 335,477 nodes / 592,345 edges** — larger than our target. And the
adjacency is tiny (~12 B/edge ⇒ ~7 MB at 592k edges). So we keep *exact* PPR and fix the
implementation. Measured here: **15–47 ms**, matrix **0.6 MB** vs a 467 MB full load.

Retrieval quality spot-check (query: *heart-rate accuracy regression after 5.0 MG*):
`postmortem: whoop 5.0.0 hr accuracy regression` (0.813), `prd: heart rate accuracy regression fix
for whoop 5.0 mg` (0.802) — correct, at 58 ms.

### `lazykg.py` — the adapter

Drop-in for `graph.KG` with memory **O(touched)** instead of O(corpus). `hydrate(ids)` bulk-loads
metadata, signal rows, facts and adjacency for a bounded id set in a handful of batched queries; a
miss outside that set is still *served* (single-node fetch), never a `KeyError`. `g` is an
**induced** networkx graph over hydrated nodes only — which is all PCST ever needed. Timestamp
derivation reuses the legacy `_collect_scalars`/`_to_dt`/`_TS_PRIORITY` helpers verbatim, so
query-time timestamps stay byte-identical (P2: *derive, never store*).

Static check: **39 members provided, none of the required interface missing.**

---

## 3. The agentic layer

### Fixed stages → a tool belt

The 11 stages become **11 tools** the model sequences dynamically per query:

| tool | wraps | notes |
|---|---|---|
| `investigation_plan` | — | plan-first bookkeeping |
| `scope_topics` | `scope.scope` | topic entry |
| `search_kg` | KGStore semantic/lexical + RRF | ANN-backed |
| `expand_graph` | KGStore `ppr` (exact) | seeded traversal |
| `read_records` | LazyKG hydrate + `node_text` | the only way to see text; capped |
| `judge_evidence` | `score_nodes` → `jury.judge` → `reduce.reduce` | the expensive one |
| `timeline` | `signal_timestamp` bucketing | onset / spike |
| `count_events` | `evidence_tools` | receipt-carrying |
| `hypothesize` | `scope.prelim_hypotheses` | cached on (query, KG-sig) |
| `verify_claim` | `verifier.entailment_scores` | NLI primitive |
| `finish_investigation` | — | terminal; triggers the locked kernel |

**The frontend needs zero changes.** `frontend/app/api/aichat/route.ts:837` renders *any* stage key
from `ev.title`/`ev.icon` (icon defaults to `sparkles`), so dynamic per-tool stage cards render on
the existing timeline as-is.

### The locked kernel (what the agent CANNOT bypass)

The AI decides **what to do**; the kernel guarantees **what is true**. After the loop ends —
whether by `finish_investigation`, turn cap, time cap, or the model simply stopping:

1. Survivors are taken from ctx. They can *only* originate from `judge_evidence`, which enforces
   the hard AND-gate.
2. **0 survivors → the honest no-data result.** Never synthesise.
3. Otherwise `build_evidence_pack` → `synthesize.synthesize`, which runs the NLI gate and sets
   confidence/`causal_status` internally. Not reimplemented.
4. Any citation ref that does not resolve to a real `node_id` is **stripped**.
5. `answer_ready` fires **before** any optional tail, so a tail failure can never lose an answer.

### Config control: discrete tiers, never raw knobs

The agent picks `breadth ∈ {narrow, normal, wide, exhaustive}`, `strictness ∈ {strict, normal,
lenient}`, `depth ∈ {1,2,3}`. A pure code table (`tiers.py`) is the **only** place those map to
numbers, and the jury ml-floor is **clamped** so no tier can weaken the grounding gate.

This is research-mandated, and this codebase independently proved it: CLAUDE.md §0av measured a
numeric `max_tokens` hint of 150 being overshot to **691, 3/3 runs**. Production adaptive-RAG
systems (Adaptive-RAG, CRAG, Self-RAG) all expose discrete tiers, never continuous knobs.

---

## 4. Research findings that became design law

From a 13-agent research pass (~2.9M tokens). Measured claims only.

| # | Finding | Consequence here |
|---|---|---|
| R1 | Tool-count accuracy degrades past ~10–20 tools, collapses at 200–700 (7–85% loss) | belt capped at **11** |
| R2 | Adaptive-RAG systems expose **discrete tiers**, never raw numeric knobs | `tiers.py` |
| R3 | Plan-first correlates with success (SWE-bench trajectory ρ≈0.78; delayed first action ρ≈0.68 with failure) | `investigation_plan` before retrieval |
| R4 | Single orchestrator loop beats a swarm for coordinated work (swarm ≈15× tokens) | one controller |
| R5 | Identical-repeat/ABABAB guards do NOT catch *near-duplicate widening* | **novelty guard**: <15% new ids ⇒ tell the model plainly |
| R6 | 3 same-family judge votes ≈ **2 effective votes** (Apple, arXiv:2605.29800) | prefer 1 vote + the deterministic gate; fan out only on disagreement |
| R7 | Exact sparse PPR = 77–128 ms @ 335k nodes (HippoRAG-2/SPRIG) | keep exact PPR, replace networkx |
| R8 | Causal **discovery** (PC/GES/Granger/PCMCI) ≈ random on real incidents (F1 0.07–0.48) | **do not build it** |
| R9 | Causal methods win only when the graph is *given*, collapse when *learned* (PetShop) | our edges are all grounded ⇒ we are on the winning side |
| R10 | Pure temporal proximity 6.5% / pure graph distance 0.0% exact-match (NetCause) | temporal/similar edges **rank**, never assert |
| R11 | Jury agreement weakly predicts correctness (r=0.20–0.59); **48% of high-agreement cases still wrong** | votes are a modifier, never a promoter to "high" |
| R12 | LLMs near-random at judging causal sufficiency (Corr2Cause, ICLR'24) | NLI verifies **atomic non-causal** sub-claims; verbatim causal statement is the only path above medium |
| R13 | Acc@1 42% vs Avg@5 77% (GALA) | present a **ranked top-3**, not one point answer |
| R14 | Categorical > numeric confidence (Google PAIR; ICD 203 doctrine since 2007) | LOW/MEDIUM/HIGH + receipt, never a % |
| R15 | Ablating *uncited-but-visited* evidence costs 8–20 pp accuracy | persist the **whole tool-call trajectory**, not just cited facts |
| R16 | Frontier LLMs exact-match real RCA ~35% (OpenRCA, mid-2026) | design for "plausible, ranked, hedged" as the *normal* success |

Two tools the research named that we should add to `evidence_tools.py`:
- **`detect_onset`** — exact conditional-binomial / Poisson two-sample rate test over adaptively
  bucketed records; find the split minimising p; fall back to first-occurrence below a count
  threshold. (Cheap, closed-form, explainable: *"errors went 2/hr → 14/hr, p<0.001"*.) Heavyweight
  changepoint machinery (BOCPD/PELT/10-algorithm ensembles) is the wrong tool for a bounded
  retrospective window.
- **`rank_candidate_causes`** — GALA-TWIST weighted composite over signals the KG already exposes:
  text-reference hits ≫ shared-entity/version overlap > version-conditioned rate test > decaying
  temporal proximity. Candidates **after** the onset are excluded outright (wrong causal direction
  is a hard rule, not a down-weight). Measured lift in GALA: Acc@1 26.7% → 42.2%.

---

## 5. Invariants (violating any is a regression)

| id | invariant |
|---|---|
| I1 | `reduce()`'s AND-gate (ml ≥ floor **AND** consensus **AND** verbatim span) stays a hard AND; no tool parameter can disable a leg |
| I2 | The grounding lock is CODE-side (verbatim substring re-check); an LLM is never trusted to self-report "grounded" |
| I3 | `ml_score` stays a deterministic numpy cosine; an LLM never produces the number the gate thresholds on |
| I4 | temp=0 + fixed seed everywhere except final synthesis prose |
| I5 | Causality is NEVER stored; derived at query time and NLI-verified |
| I6 | Confidence is a **structural ceiling** from evidence shape, never a model self-report |
| I7 | 0 grounded survivors ⇒ honest no-data exit; never fabricate |
| I8 | `llm.set_deadline()` / `HaltError` is the single stop authority |
| I9 | Workspace isolation: everything resolves `BRAIN_DB`; never a bare global db |
| I10 | Every citation ref resolves to a real `node_id` through a closed vocabulary; invented refs are stripped |
| I11 | `answer_ready` fires before optional tails |

---

## 6. Operating notes

- Runs in **system python3** (torch / hnswlib / scipy), like the rest of the brain.
- The ANN index and CSR adjacency are cached per workspace db under
  `~/.cache/atmos_kg/ann/<db>/` and invalidated by the KG signature (`nodes-edges-signals-vN`).
- First run on a new/changed KG pays the one-time index build (129 s @ 24k nodes); every run after
  is a ~1.8 s warm load.
- `local_ppr` issues DB queries per wave — under heavy concurrent load it can time out. `ppr()`
  (exact, matrix-resident, no DB traffic) is the default for exactly this reason.
