# D3 — Coverage-First Adaptive Retrieval (read-path redesign)

**Design agent:** D3 (Lens C — "Coverage-first adaptive retrieval")
**Date:** 2026-06-06
**Status:** PLAN ONLY — no code changed, no graph touched, no pipeline run.
**Scope:** read-path traversal + AI reasoning only (`brain/read/`). Write path / graph data are FROZEN.

---

## 0. The one-paragraph thesis

The audited failures are all the same disease: the current pipeline **filters before it has gathered**.
A 3-slot topic cosine race (R2), a 200-node PPR cap dominated by 5 hub-heavy integrations (R4), and a
"stay-in-topic" frontier (R6) form three hard gates *in series* that throw away 96–98% of relevant
signals **before any reasoning happens** — and the system has no idea it did so, because there is no
coverage self-check anywhere. Lens C inverts the order of operations: **recall maximally first
(multi-modal + iterative), prove coverage, THEN rank-and-bound deterministically, THEN have the AI
cite.** The graph already organizes the data (the write path is good); the missing piece is a
retrieval layer that provably reaches every relevant umbrella/topic/integration *before* the cheap
ML rankers and the LLM jury do their (already-correct) filtering. The single load-bearing fact, which
I verified live: **the `promo-code` entity is MENTIONS-reachable from 17 of 18 integrations** (slack 27,
confluence 45, gdrive 37, figma 17, github 39, stripe 24, …) — so a 2-hop entity-neighborhood lens
from the query's anchor entities provably touches every source that was "dropped." Coverage is not a
data problem; it is an ordering-of-operations problem.

---

## 1. Architecture at a glance — the coverage-first pipeline

```
                          ┌──────────────────────────────────────────────────────────────┐
   AI PLANS (Mistral)     │  P0 route → P1 decompose → P2 COVERAGE PLAN (the new planner)  │
                          └──────────────────────────────────────────────────────────────┘
                                                  │  emits a validated CoveragePlan (schema §3)
                                                  ▼
   ML EXECUTES (no LLM)   ┌──────────────────────────────────────────────────────────────┐
   "gather, don't filter" │  G1 multi-lens RECALL (5 grounded lenses, union)               │
                          │  G2 COVERAGE LEDGER (per umbrella/topic/integration/entity)    │
                          │  G3 ADAPTIVE RE-QUERY loop (fill ledger gaps, ≤K rounds)       │
                          └──────────────────────────────────────────────────────────────┘
                                                  │  candidate universe (typ. 600–1200 grounded sigs)
                                                  ▼
   ML RANKS + BOUNDS      ┌──────────────────────────────────────────────────────────────┐
   (the existing gates,   │  R cosine score → quota-aware prefilter → jury (3B) → reduce    │
    now fed a full set)   │  → events lane (decoupled) → CCB causal back-prop → PCST bound  │
                          └──────────────────────────────────────────────────────────────┘
                                                  │  bounded, grounded, role-labeled subgraph
                                                  ▼
   AI CITES (Mistral)     ┌──────────────────────────────────────────────────────────────┐
   "step-by-step proof"   │  S hypothesize (over CCB chain) → debate → synthesize          │
                          │  → MiniCheck grounding gate → coverage-aware abstention/caveat  │
                          └──────────────────────────────────────────────────────────────┘
```

The three role-bands map exactly onto the user's vision:
1. **AI PLANS the path** — P2 chooses umbrella(s) → topics → integrations → entity pivots → edge types
   to follow. It NEVER names a node id; it works at the schema/label level only, and every item it
   emits is validated against the real graph before execution.
2. **ML EXECUTES deterministically** — G1/G2/G3 + the ranking band are pure numpy/networkx/scipy +
   the existing 3B jury (categorical, grounding-locked). No node or edge is ever *invented*; every one
   is *selected* by a measured score or a real graph walk.
3. **AI CITES + reasons each step** — S band reasons over a CCB causal chain (a path of real edges),
   cites verbatim spans, and **abstains when the coverage ledger or grounding gate say the evidence is
   thin.**

The novelty vs the other lenses: **Lens C makes coverage a first-class, measured,闭-loop property.**
Recall happens before ranking, a ledger proves what was reached, and an adaptive loop refills any gap.

---

## 2. The coverage model — what "reach all relevant" means concretely

Lens C needs a precise, *computable* definition of "relevant universe" so the coverage guarantee is
falsifiable, not hand-wavy. I define it as the union of four grounded reachability sets, each computed
with zero LLM and zero hallucination (every member is a real graph node reached by a real edge or a
measured cosine):

| Set | How computed (ML only) | Why it is grounded | What it recovers (audit gap) |
|-----|------------------------|--------------------|------------------------------|
| **U_topic** | all members of the entered umbrella(s) + **all their subtopics** (SUBTOPIC_OF expansion) | topic membership is a write-path HAS_TOPIC edge | the 758-member checkout umbrella in full, not 3 leaf slices (A1/A5 — fixes the 33%→80% scope cliff) |
| **U_entity** | 2-hop neighborhood from the plan's anchor entities via SHARED_ENTITY/MENTIONS/REL_* | every hop is a real edge; entity is the cross-tool glue (CLAUDE.md §2) | the 5 "dropped" integrations — provably, since promo-code reaches 17/18 (G1/G8) |
| **U_text** | global cosine kNN over ALL 3,555 signal embeddings ≥ a learned floor | cosine is measured on the shared 768-d space | untopiced relevant signals (176 in the audit) + structured signals whose enriched embed_text aligns (G3) |
| **U_integration** | for each integration the plan marks REQUIRED, its top-k signals by cosine to the relevant sub-question | bounded per-source kNN; deterministic | guarantees Stripe/GitHub/Slack get a seat regardless of hub competition (G2/G3) |

`U_relevant = U_topic ∪ U_entity ∪ U_text ∪ U_integration`, deduplicated by node id.

These four sets are exactly the 5 lenses already *implemented but disabled* in `recall_universe.py`
(text, entity, time, reference, integration — A1 §3 Gate 4). Lens C's contribution is not new lens
code; it is (a) making them the **default gather step** (not a flag-off escape valve), (b) **seeding
them from an AI plan**, and (c) wrapping them in a **measured ledger + adaptive loop** so we can prove
nothing was dropped. The "time" and "reference" lenses are kept but down-weighted (time-window recall
is noisy and REFERENCES edges are 0 in this graph — A3 §3; A5 §3).

**Why "gather wide" does not reintroduce hallucination.** This is the central objection to coverage-first
and it has a clean answer in *this* architecture: widening the *candidate* set cannot create a wrong
answer, because **three independent downstream gates still decide survivors** — (1) cosine floor, (2)
the 3B jury's 2/3 grounded-relevant consensus, (3) the verbatim evidence-span substring lock
(C3 §3, §4). A1 §7 confirms this explicitly: "Both are pure additive changes … the reduce gate still
decides survivors. No hallucination risk." Coverage-first only changes *what the gates get to see*, never
*what passes them*. The cost of wide recall is paid by the cheap encoders + 3B jury (the COST PRINCIPLE,
CLAUDE.md §11), never by an LLM doing open generation.

---

## 3. The CoveragePlan schema (AI plans the path — P2)

A single Mistral-Small call (`temp=0, seed=0`, JSON mode, ~400 tok out) produces this, AFTER P1
decompose and AFTER a cheap deterministic "graph briefing" (top-12 umbrella/topic labels by cosine,
top-12 anchor entity labels, the 18 integration names + their in-scope density, the edge vocabulary).
The plan is *schema-level only* — no node ids — so it cannot hallucinate data; it can only mis-prioritize,
which the executor tolerates by gathering a superset anyway.

```json
{
  "umbrellas": ["Failed Checkout Validatepromocode"],          // which trees to enter (labels, validated)
  "topics_hint": ["Promo-code Validation · Checkout Started Failing"], // optional leaf emphasis
  "entity_pivots": ["promo-code", "v2.2.1", "checkout-service"],// anchor entities for U_entity (validated)
  "required_integrations": {                                    // per sub-question source routing (DeepSieve DAG, R5-T4)
    "sq1_what_changed":   ["github", "gitlab", "jira"],
    "sq2_error_signature":["sentry", "datadog"],
    "sq3_impact":         ["stripe", "amplitude", "zendesk", "slack"],
    "sq4_timeline":       ["github", "stripe", "sentry"]
  },
  "edge_types_to_follow": ["SHARED_ENTITY", "MENTIONS", "REL_*", "TEMPORAL_NEAR"], // RoG relation paths (R1-S3)
  "telemetry_intent": true,                                     // gates the events lane + revenue extraction
  "rationale": "..."                                            // human-readable, NOT used by executor
}
```

**Validation before execution (the GraphRunner plan-then-verify firewall, R1-S8):** drop any umbrella/
topic/entity label that is not an exact `kg_nodes.label`; drop any integration not in the 18; drop any
edge type not in the schema. A dropped item degrades gracefully (the executor falls back to the
cosine-derived default for that slot). This is the GCR/GraphRunner "100% faithful" property applied at
plan level — the plan can only ever *reference real graph structure*.

**Determinism (O2 §3 REC-7, T1 §6.3):** `temp=0 + seed=0` makes the plan reproducible per query; T1's
extended determinism check logs `planned_integrations`/`entity_pivots` (sorted) and hard-fails if they
vary run-to-run. If they ever drift, the schema is tightened (constrained enum outputs).

**Why a plan at all, vs just gathering everything?** Two reasons. (1) The plan *steers the adaptive loop's
priorities and the ranking quotas* — telemetry sub-questions force Stripe into the per-integration lens
(fixes G3's circular dependency at the source). (2) It gives the user an auditable "here is where I will
look and why" surface (the redesign's explicit goal #1) that is grounded in the actual graph, replacing
the current `think.py` monologue which is generated *before any data is seen* and can hallucinate
integration names that hold zero signals (C4 §R0.5 gap).

---

## 4. The executor — ML gathers deterministically (G1 → G2 → G3)

### 4.1 G1 — multi-lens recall (gather, don't filter)

Pure ML. For the plan above, build `U_relevant` by unioning the four sets of §2. Concrete operations,
all already-available KG methods (C1, C2, C5):

- **U_topic:** for each plan umbrella, `kg.neighbors(umbrella, ["SUBTOPIC_OF"])` → for each subtopic
  `members()`. This is the umbrella-sibling expansion A5 §7 F1 calls the +47pp fix. **No 3-slot cap.**
- **U_entity:** `_lens_entity` BFS, 2 hops, from `plan.entity_pivots` resolved to entity node ids
  (`recall_universe.py:55-79`). Cap 1500 (already configured). This is the lens that reaches 17/18.
- **U_text:** `kg.topk_signals(qvec, k=300, restrict=None)` ≥ floor — global, no topic restriction.
- **U_integration:** for each REQUIRED integration per sub-question, `kg.topk_signals(sq_vec, k=12,
  integration=X)`. This is the DeepSieve source-routing seat guarantee.

Typical resulting universe at this graph scale: **600–1200 grounded signals** (vs the current ~307 from
3 leaf topics, or 758 from one umbrella). This is still tiny — cosine over 1200 vectors is ~5 ms (O2 §2d).

### 4.2 G2 — the Coverage Ledger (the measured guarantee)

This is the piece no current stage has and the defining feature of Lens C. After G1, compute a ledger
(pure code, O(N) string/set ops, ~0 cost) operationalizing the three coverage signals from R5 §3 and the
"retrieval coverage gap" diagnostic (R5-T5, the 28.7pp accuracy penalty for an uncovered hop):

```
CoverageLedger = {
  umbrellas_entered:   set,                       # vs plan.umbrellas  → any planned umbrella with 0 members?
  topics_covered:      {topic_id: member_count},  # every subtopic of entered umbrella present?
  integrations:        {intg: candidate_count},   # every REQUIRED integration with ≥1 candidate?
  entity_pivots:       {entity: covered_bool},     # each pivot has ≥1 candidate that MENTIONS it?
  untopiced_admitted:  int,                        # how many U_text-only signals (no HAS_TOPIC) got in
  gaps: [ {kind: "integration"|"entity"|"umbrella", id: ...} ]  # the to-do list for G3
}
```

The ledger is the falsifiable coverage claim: **"every REQUIRED integration has ≥1 candidate AND every
anchor entity is covered AND every entered umbrella's subtopics are present."** If any cell is empty, it
becomes a `gap` that G3 must fill. Crucially this replaces the current count-based frontier trigger
(`FRONTIER_MIN_SURVIVORS=8`, which never fires because Sentry alone gives 8+ survivors — C2 §6 G2,
A5 §5) with an **entity/integration-coverage trigger**, which is exactly the fix R5-T5 prescribes.

### 4.3 G3 — adaptive re-query loop (IRCoT + DeepSieve, the闭-loop)

If the ledger has gaps, run targeted recall to fill them — *evidence-driven*, ≤ `COV_MAX_ROUNDS` (start 2):

1. **Integration gap** → `kg.topk_signals(sq_vec, integration=X, k=12)` for the missing integration X.
2. **Entity gap** → `kg.neighbors(entity_id, [SHARED_ENTITY, MENTIONS])` 1-hop.
3. **IRCoT evidence-grounded re-query (R5-T1):** after the first jury pass (below), take the top
   survivors' *verbatim evidence spans* and re-embed `sub_question + span` → another `topk_signals`.
   This is the mechanism that bridges the GitHub gap dynamically: a Jira survivor mentioning "v2.2.1
   promo validation refactor" steers the next recall toward GitHub commits — *without hardcoding GitHub
   as a checkout integration* (R5 §1.1). The re-query string is always a real span from a verified
   survivor (grounding lock preserved), so this adds zero hallucination.
4. **DeepSieve M_fail memory (R5-T4):** record `(sub_question, integration) → empty` so the loop and the
   downstream agent never re-pull a source that genuinely has nothing — kills the redundant-search churn
   that contributes to A4's flip-flopping.

Stop when the ledger has no gaps OR `COV_MAX_ROUNDS` reached. The loop is bounded, deterministic in its
recall ops, and only the IRCoT re-query consumes the (already-computed) jury output — **no new LLM calls
beyond the jury that would run anyway.**

> **Coverage guarantee (the provable claim Lens C makes):** *for any query whose relevant evidence is
> reachable in the graph at all, every REQUIRED integration and every anchor entity has ≥1 candidate in
> `U_relevant` after G3, OR the ledger explicitly records the gap as unrecoverable.* This is provable
> because (a) U_entity reaches 17/18 integrations from a single hub entity (verified), (b) U_integration
> guarantees a per-source seat by construction, and (c) the ledger makes any residual gap *visible and
> reported* rather than silent. The system can no longer "drop 259 signals and not know it."

---

## 5. The ranking + bounding band — feed the gates a FULL set (R)

The existing R5a→R5c→R5.5→R7 gates are well-calibrated and stay (C3 §7 says explicitly: "the jury
grounding lock is correct and should not change … the floor and consensus are well-calibrated"). The
ONLY change Lens C makes here is **what they receive** (the full `U_relevant`, not a PPR-truncated 200)
plus three surgical fixes the audits demand. PPR is demoted from "the scope gate" to "a *ranker* over the
already-gathered universe" — this is the key reframing.

### 5.1 PPR as ranker, not gate (fixes the 200-cap + hub-drift)

- Run scipy-sparse PPR (O2 REC-2, 15× faster, bit-identical fixed point) over `U_relevant` seeded from
  anchors **plus all candidate signals as broad seeds at weight 0.05** (HippoRAG-2 passage seeding,
  R2-T1) so untopiced/bridge signals get activation.
- **Query-aware edge weights (CatRAG, R2-T2 / R5-T3):** before PPR, multiply each anchor's outgoing edge
  weight by `cosine(query, neighbor_emb)`. This concentrates mass on commit/version neighbors for a
  "what changed?" sub-question and on error/event neighbors for "what failed?" — *dynamically, no
  hardcoding* — countering the hub-penalty that crushed the GitHub-commit edges (A2 §1.2: promo-code
  two-hop weight 0.009 is why 48/51 commits sank). Pure numpy, ~5 ms.
- **PPR is now a *score*, not a *filter*.** Every member of `U_relevant` proceeds to cosine scoring;
  PPR rank only orders the quota fill below. This single reframing dissolves C2's primary gap (the
  200-cap dropping 187 in-scope signals).

### 5.2 Quota-aware prefilter (fixes integration monopoly)

Replace the flat "top-200 by PPR, then cosine ≥ 0.45" with: **per REQUIRED integration, admit its top-k
candidates by cosine to the jury** (A5 §7 F3, C2 §7 D5), THEN fill remaining global budget by
PPR×cosine rank. Budget can rise from 200 to ~400 (the graph is tiny; jury is bounded by candidate count,
not graph size — O2 §2d). This guarantees Slack/Confluence/Stripe reach the jury instead of being
crowded out by Sentry/Mixpanel/Amplitude (C2 §8 causal chain). The cosine floor stays at 0.45 but is
applied *within* each integration's quota, so a relevant Slack signal at 0.52 is no longer evicted by
20 Sentry signals at 0.55.

### 5.3 Decoupled events lane + revenue extraction (fixes G3 + finance dead code)

- **Decouple the coherence gate (A2 §2.3, A4 §3a, R5-T6):** add Pass B to `events.scan()` — for each
  telemetry integration the plan marks `telemetry_intent`, admit its signals by **cosine to query alone
  ≥ 0.40**, tagged `telemetry_direct`, *bypassing* the survivor-coherence requirement. This breaks the
  circular dependency (Stripe blocked because not a survivor; not a survivor because untopiced).
- **Extract revenue (A2 §2.2, C5 §5.3):** add `_AMOUNT_KEYS=["amount","amount_captured","amount_refunded"]`
  + `_CURRENCY_KEYS` to `events._record()`. I verified Stripe charges carry `amount`, `amount_captured`,
  `currency:"usd"`, `status`, `metadata.checkout_version` — the data is there. Emit `amount/100` (cents→
  dollars) aggregated by outcome×version as new E-refs. The `telemetry_direct` tag tells the synthesizer
  these are *measured fields*, so they are NOT NLI-checked against single-event premises (the structural
  source of the 23% — A3 §FM-1, C4 §Mechanism-1).
- **Per-stage funnel counting (A4 §1, C5 §4):** split event counts by event NAME and exclude
  `_FAIL_NAME`-matching events ("Checkout Error", "checkout_failed") from completion stages before the
  funnel rolls up. This kills the non-monotonic funnel (104 reached > 50 added) at its root, and the
  composer adds a monotonicity assertion that degrades to a bar chart if violated.

### 5.4 CCB causal chain + role-labeled survivors (fixes weak grounding + bad timeline)

- **EoG-style causal labels in the jury (R3-T4):** extend the jury's output schema with
  `causal_role ∈ {origin, symptom, confounder, unknown}` + `timestamp_order`. Zero extra LLM calls
  (same 3B vote, richer JSON). `reduce()` splits survivors into `origin_pool` / `symptom_pool`.
- **Directed TEMPORAL_NEAR at query time (R3-T6):** derive edge direction from `structured_fields` date
  fields (95.6% coverage; never from DB insertion order). Deploy/commit signals = temporal origins.
- **CCB back-propagation (R3-T2, pure graph algorithm, no LLM):** seed scores=1 at symptom signals,
  back-propagate upstream through directed temporal + REFERENCES + SHARED_ENTITY edges →
  `Score(u) = Σ Score(v)·W(u,v)`. Top upstream node = root-cause candidate; the highest-weight path from
  symptom to it = the **grounded causal chain** (extracted via max-weight Dijkstra). This replaces R8's
  "guess from a flat bag of 30 facts" with "reason over a real path of real edges" — the fix for the
  23% entailment at its origin (A3 §FM-2: no single record entails a 3-part causal sentence; a *path*
  does). NOTE: TEMPORAL_NEAR/REFERENCES edges are 0 in the current graph (KG limitation, §9); until they
  exist, CCB runs over SHARED_ENTITY + REL_* + query-time-derived temporal pairs from the events lane.
- **PCST with causal prizes (R3-T3, G-Retriever):** keep the Steiner tree (R7) but give upstream/deploy
  nodes a prize bonus and *annotate Steiner bridge nodes* as `bridge` (not jury-validated) so the
  synthesizer never opens the timeline with one (A4 §2, C3 §6 G2). Exclude `steiner_added` and
  non-jury'd nodes from the chronological timeline (A4 §2 fix).

---

## 6. The AI-cites band — grounded, step-by-step, abstaining (S)

R8/R9/R10 stay LLM (Mistral-Medium) but now reason over the CCB causal chain + a *fully-covered*
evidence pack, and three grounding upgrades close the 23%-entailment gap (R4 is the source for all):

1. **MiniCheck-FT5 replaces DeBERTa-MNLI** in the grounding gate (R4-#1, A3 §FM-3): purpose-built
   claim-vs-document verifier, 74.7% vs ~62% balanced accuracy, drop-in. Premise = the *concatenated
   evidence pack* (not a single node), which is the correct unit for multi-source synthesis claims
   (A3 §FM-1 P1 fix). Raise `NLI_MAX_CHARS` 400→~800 (C4 §Gap-2).
2. **Causal-assertion gate (R4-#3, the §7 firewall in code):** any sentence with causal language
   ("caused/led to/triggered") that is not verbatim-entailed by an evidence span is rewritten to
   "correlates with / preceded" and the hypothesis confidence is capped at medium (CLAUDE.md §0d). This
   enforces "causality is a query-time hypothesis, never an assertion."
3. **Quote-anchored citations (R4-#8, ALCE/FRONT):** each evidence-chain sentence must carry a verbatim
   `[F3: "exact span"]`; the span is substring-checked (reuse `jury.py:64-74`) and downgraded to
   `[F3: INFERRED]` if not a real substring. The AI literally cannot fabricate a citation.

**Coverage-aware abstention (the honest exit, R4-#4 GRACE + the ledger):** the synthesizer receives the
CoverageLedger. If `n_grounded_survivors < EVIDENCE_MIN_GROUNDED` AND events lane is empty → honest
"insufficient evidence" (no fabricated root cause). If a REQUIRED integration ended with 0 coverage that
the ledger marked *unrecoverable*, that is surfaced as an explicit `coverage_gap` caveat in the answer
("no Stripe revenue data was reachable for this query") — turning a silent miss into a stated limitation.
This is the read path's existing "no-data exit" (CLAUDE.md §0d) now driven by a *measured* ledger, not a
bare survivor count.

**Step-by-step citation of the causal chain (the user's vision #3):** because CCB hands the synthesizer
an ordered path `symptom_signal → SHARED_ENTITY(v2.2.1) → deploy_commit (origin)`, the narrative is
generated *as a walk of that path*, each beat citing the edge and the verbatim span that grounds it —
"connecting the causal chain to the root cause" by construction, not by the LLM free-associating beats
(which is what produces A4's timeline-leads-with-unrelated-signal defect).

---

## 7. How each audited gap is closed (traceability table)

| Gap | Audited root cause | Coverage-first fix | Band |
|-----|--------------------|--------------------|------|
| **G1** 5 sources / 259 signals dropped | 3-slot topic race + topic-bounded scope (A1, A5) | U_topic full-umbrella expansion **+** U_entity 2-hop (reaches 17/18, verified) **+** U_text global kNN; ledger forces any miss into G3 | G1/G2/G3 |
| **G2** 3/51 GitHub commits | hub-penalty crushes promo-code→commit edges; commits in separate component; frontier walled (A2, C2) | CatRAG query-aware edge weights + HippoRAG broad seeds (commits get mass) **+** U_integration seat for github **+** IRCoT re-query from the v2.2.1 span | P2/G1/G3/R |
| **G3** no Stripe revenue | coherence-gate circular dep + `_record()` never reads `amount` (A2, C5) | decoupled events Pass B (cosine-only) **+** revenue extraction (verified fields exist) **+** `telemetry_direct` tag exempts aggregates from single-event NLI | R |
| **G4** 23% entailment | single-node premise vs multi-source claim; wrong NLI model; causal-from-correlational (A3, C4) | MiniCheck-FT5 + concatenated-pack premise + causal-assertion gate + CCB grounded chain (path entails what no single record can) | R/S |
| **G5** non-monotonic funnel | "Checkout Error" substring → completion stage (A4, C5) | per-NAME counting, exclude `_FAIL_NAME` from stages, monotonicity assertion | R |
| **G6** timeline leads with unrelated signal | Steiner bridges + pure-timestamp sort in timeline (A4) | annotate `bridge` nodes, exclude non-jury'd from timeline, **CCB orders beats by causal role not raw timestamp** | R/S |
| **G7** flip-flop pivot/counts | survivor-dependent events + broken dedup regex + hardcoded checkout heuristics (A4, C4, C5) | decoupled events (stable) + DeepSieve M_fail (no re-search churn) + ledger gives deterministic integration coverage; (de-hardcoding of detective.py is a parallel fix the redesign carries) | R |
| **G8** overall under-reach | topic→PPR→frontier 3 gates in series (all audits) | the entire inversion: gather first (G1), prove coverage (G2), refill gaps (G3), THEN gate; PPR demoted to ranker | all |

---

## 8. Determinism + reproducibility on Mistral

Lens C keeps the read path reproducible per KG snapshot (O2 §3 REC-7). The determinism boundary:

| Stage | Role | Reproducibility mechanism |
|-------|------|---------------------------|
| P0 route, P1 decompose, **P2 coverage plan** | AI | `temp=0, seed=0`, JSON mode; T1 §6.3 hard-checks `planned_integrations`/`entity_pivots` are byte-identical across runs |
| G1 multi-lens recall | ML | numpy/BFS — fully deterministic |
| G2 ledger | code | set arithmetic — fully deterministic |
| G3 adaptive loop | ML | recall ops deterministic; IRCoT re-query string = verbatim survivor span (deterministic given survivors) |
| R PPR/score/quota | ML | scipy sparse power-iteration is bit-identical (O2 REC-2); cosine deterministic |
| R jury / CCB / PCST | AI+graph | 3B `temp=0,seed=0` + 3-vote majority (self-consistency); CCB/PCST pure graph algos |
| S hypothesize/debate/synth | AI | `temp=0,seed=0`; only prose wording carries minor variance (acceptable per CLAUDE.md §0d) |

The **survivor set is the reproducible contract** (T1 §6.1): same KG + same query → same planned
integrations, same coverage ledger, same PPR pool (±5%), survivor Jaccard ≥ 0.5. The coverage ledger
itself is a new determinism anchor — it is pure code over deterministic inputs, so it is *exactly*
reproducible and can be diffed across runs to catch any regression. The only residual variance is the
write-path's mildly nondeterministic §1.4 dedup (different topic ids across rebuilds — O2 §3), which is a
snapshot-level issue, not a read-path one; T1's `kg_fingerprint` distinguishes the two.

**Cost/latency (O1):** wide recall adds ~5–10 ms (cosine over ~1200 vectors); the ledger + adaptive loop
add ~0 LLM cost (IRCoT reuses jury output); the one new P2 plan call (~0.3 s) replaces the removable
`think.py` call. Quota prefilter may grow the jury pool ~144→~250 candidates (+~3 s jury wall-clock),
offset by O1's recommended cuts (drop R0.5 think, template R3.5, scipy PPR, agent steps 8→4). Net target
stays within the ≤60 s SLA (T1 §1.5), and per-query cost stays ~$0.02 (O1 §2d) since the bulk work is on
the cheap encoders + 3B jury, never an LLM-per-signal (CLAUDE.md §11).

---

## 9. KG limitations to flag (we will NOT change the graph now)

These are real constraints that bound how far the read-path redesign can go; they are *prerequisites for
the strongest version* of Lens C, not blockers for the core coverage win:

1. **REFERENCES / SIMILAR_TO / TEMPORAL_NEAR edges = 0** (verified; A3 §3, A5 §3, C2 §1). These are the
   §3b deferred edges. Consequence: (a) PPR/PCST cannot bridge integration components that share no
   entity (G6 partial); (b) CCB's temporal back-prop must *derive* direction from `structured_fields`
   timestamps at query time instead of reading a stored directed edge. **Lens C works without them**
   (U_entity + query-time temporal pairs carry the load), but materializing them (a write-path job) would
   convert "derived per query" into "edge-grounded" and meaningfully raise causal-chain completeness.
2. **Version entity fragmentation:** the regression version exists as `post-v2.2.1v` (deg 12) and `2.2.1v`
   (deg 1), not one clean `v2.2.1` hub (verified). This is exactly why the audit found 3 commits surfaced
   — they reached only the low-degree variant. Lens C mitigates with multi-entity pivots + U_text, but a
   write-path ER merge of version aliases would be a one-shot, high-leverage improvement.
3. **Structured signals reach topics only via shared-entity** (CLAUDE.md §13c §4): pure telemetry stays
   honestly untopiced, so U_topic alone never covers Stripe/Amplitude — which is *why* U_entity +
   U_integration + the decoupled events lane are load-bearing in this design (not optional add-ons).
4. **`normalized_text` truncation at 1200 chars in the jury** (C3 §G1) can hide a grounding span in a
   long Confluence/GitHub body. Read-path-fixable (raise the cap or window the span), flagged here as a
   recall-completeness edge case.

None of these require a graph change to ship the core coverage-first win; they are the documented ceiling
on the *causal-chain* half, and the natural next write-path investment.

---

## 10. Build order (plan-only; all flag-gated per T1 §4.1 `TRAVERSAL_V2`)

1. **Coverage ledger + multi-lens default (G1/G2)** — turn the 5 implemented lenses on as the gather step;
   add the ledger. Pure ML/code, additive, lowest risk, biggest recall win (A1 F1+F2). Recall@K jumps
   immediately (T1 §4.3 targets).
2. **P2 coverage plan + validation** — the AI-plans surface; wire `required_integrations` into the
   U_integration lens and the quota prefilter.
3. **Quota prefilter + PPR-as-ranker + CatRAG/HippoRAG seeding (R)** — feed the gates the full set.
4. **Decoupled events lane + revenue extraction + funnel fix (R)** — surgical, read-path-only (A2 D/E/F).
5. **CCB causal chain + jury causal labels + directed temporal (R)** — the grounded root-cause path.
6. **MiniCheck + causal gate + quote-anchored citations + coverage-aware abstention (S)** — close the 23%.
7. **G3 adaptive loop (IRCoT/M_fail)** — the iterative refinement; last because it depends on 1–3 + jury.

Each step is independently testable against T1's metric suite (recall@K, integration diversity, CER, RCC,
plan-execute fidelity, the ML-only-node-selection structural invariant) and gated by the frozen-baseline
regression harness so a "no relevant source dropped" guarantee is *measured*, not asserted.

---

*D3 coverage-first design, 2026-06-06. Grounded in 00_pipeline_map.md, all research (R1–R5), all audit
(A1–A5), all codebase (C1–C5), optimize (O1–O2), testing (T1), and live read-only atmos_kg verification
(node/edge counts; promo-code reaches 17/18 integrations via MENTIONS; Stripe charges carry
amount/amount_captured/currency/status/checkout_version; version entity fragmentation confirmed). No code,
graph, or pipeline was modified.*
