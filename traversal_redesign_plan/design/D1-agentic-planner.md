# D1 — Agentic Planner + ML Executor (Lens A)

**Agent:** D1-agentic-planner
**Date:** 2026-06-06
**Lens:** "The LLM emits a structured TRAVERSAL PLAN; a deterministic ML/graph EXECUTOR runs
every hop with ZERO LLM in the selection loop; the LLM then CITES + reasons each grounded
step." Read path only — no write-path / graph changes.

Synthesizes: `00_pipeline_map.md`; research R1–R5; codebase C1–C5; audit A1–A5; optimize
O1–O2; testing T1. All graph claims re-verified read-only against `atmos_kg`.

---

## 0. The core idea in one paragraph

Today the read path lets **ML decide WHERE to go** (cosine topic-entry → cosine anchors → PPR
drift) and only consults the **LLM AFTER traversal** to write hypotheses. Every audit gap
(G1–G8) is a *where-to-look* failure baked into that ordering. D1 inverts it into a clean
**plan → execute → cite** loop with a hard determinism boundary:

> **The LLM emits a typed `TraversalPlan` (which umbrella → topics → integrations → entity
> pivots → edge types → stop conditions). A deterministic executor — a small library of
> grounded graph PRIMITIVES (seed, expand-entity, find-common, telemetry-pull, causal-order)
> — runs the plan over `atmos_kg` with ZERO LLM in the node/edge selection loop. The executor
> returns a grounded, provenance-stamped evidence bundle. The LLM then re-enters ONLY to
> CITE and reason each grounded step and assemble the causal chain — it never names a node_id
> it wasn't handed.**

The LLM operates exclusively on the **schema vocabulary** (9 umbrella labels, 104 topic
labels, entity-type names, the 6 real edge families, 18 integration slugs) — never on
node_ids or raw payloads. That single constraint is the anti-hallucination firewall: the
plan is *checkable* against the graph before a single hop runs, and selection is 100% ML.

This is the convergent recommendation of the entire research corpus — GraphRunner's
plan→verify→execute (R1 S8), RoG's relation-path abstraction (R1 S3), ToG-2's relation/entity
pruning split (R1 S1), DeepSieve's per-sub-question source routing (R5 T4), and EoG's
"controller owns traversal, LLM only labels" separation of concerns (R3 T1) — fused into one
architecture sized to Atmos's exact graph.

---

## 1. Why this lens, and where it is NOT enough (honest boundary)

The brief asked specifically for "agentic planner + ML executor." That is the right top-level
shape. But two audit findings are **not traversal problems** and D1 must own them explicitly
or they survive the redesign:

| Audit finding | Is it traversal? | D1 stance |
|---|---|---|
| G1, G2, G3, G8 (under-reach: dropped sources, GitHub commits, Stripe) | **Yes** | Fixed by the planner + executor primitives (§4–§6) |
| G4 (23% entailment) | Partly | Caused by *what evidence reached synthesis* (traversal) AND *how grounding is checked* (NLI model + premise). D1 fixes the traversal half and adopts R4's MiniCheck + pack-premise fix for the rest (§9) |
| G5 (non-monotonic funnel) | **No** | A telemetry-aggregation bug (`analytics.py:_stage_for` substring-matches "Checkout Error" → checkout stage). D1 routes telemetry through a dedicated executor primitive that classifies error-vs-completion *before* funnel rollup (§7), killing the bug at source |
| G6 (timeline leads with unrelated/Steiner bridge signal) | **No** | A dossier-ordering bug. D1's executor tags Steiner-bridge nodes as `connector` (not evidence) and the causal-chain builder orders by *causal role + timestamp*, not raw chronology (§8) |
| G7 (flip-flop pivot / inconsistent counts) | Partly | Caused by (a) survivor-dependent telemetry coherence gate (non-deterministic) and (b) hardcoded checkout boilerplate regex. D1's telemetry primitive is survivor-independent (§7) and the executor is checkout-vocabulary-free (§11) |

So D1 = **agentic planner + ML executor for the WHERE**, *plus* three deterministic
post-traversal fixes (telemetry classify, causal-chain ordering, grounding model swap) that
the plan→execute→cite shape makes natural to host.

---

## 2. KG limitations D1 must design AROUND (we are NOT changing the graph)

Re-verified live (`atmos_kg`, 2026-06-06). These are hard constraints, not choices:

| Limitation | Verified count | Consequence for D1 |
|---|---|---|
| `REFERENCES` edges | **0** | Cannot follow literal "see PR #42 / AT-355" links. The plan may *request* REFERENCES; the executor returns "edge family unavailable" and the planner's relation-path falls back to SHARED_ENTITY. |
| `SIMILAR_TO` edges | **0** | No materialized semantic bridges. D1 substitutes a **query-time cosine-kNN primitive** (`Find_Similar`) computed on the in-RAM 768-d matrix — same effect, zero write-path cost. |
| `TEMPORAL_NEAR` edges | **0** | No stored temporal links. D1 **derives temporal adjacency at query time** from `structured_fields` timestamps (verified derivable: slack `ts`, zendesk `created_at`, sentry `dateCreated`, amplitude `event_time`, confluence `createdAt`, github `committed_date`, stripe `created`; jira via nested `fields.created` already parsed by `kg.signal_timestamp()`). |
| Causal predicates `REL_causes/caused_by/fixes/fixed_in/blocks/depends_on` | **0** | The KG stores **no causal edges at all**. Only `REL_has_event(479)/has_version(409)/reported_by(397)/belongs_to(77)/owns(48)/assigned_to(44)/relates_to(10)/affects(5)/impacts(4)/part_of(3)` exist. → **Causality must be DERIVED at query time** (consistent with CLAUDE.md §7) by ordering grounded nodes on timestamp + role; it is never read from an edge. This is the single most important constraint: the causal chain is a *timestamp-ordered path through real edges*, labeled by the LLM, never a stored fact. |
| Topic fragmentation | 104 leaves under 9 umbrellas; checkout umbrella = 758 members across 18 integrations but split into 22 leaf subtopics | The planner enters **umbrellas** (coarse, complete) not leaf topics (fragmented) — directly fixes the `SCOPE_TOP_TOPICS=3` cosine-race (A1 primary gap). |
| Hub skew | promo-code deg 1137, v2.2.0 deg 797; PPR hub-penalty crushes their edges to ~0.09 | The executor uses **entity-pivot expansion** (direct neighbor pull from a named hub) instead of relying on PPR mass flowing *through* the hub — bypasses the hub-penalty kill (A2/A5 gap). Verified: 39 GitHub commits MENTION promo-code → an entity-pivot from promo-code recovers ~39 of 51 commits vs 3 today. |
| Stripe revenue fields | `amount`(cents), `status`, `metadata.checkout_version`, `created` all present in `structured_fields` | Revenue impact is a pure **deterministic extraction** (the executor's telemetry primitive), not an LLM task. G3 is a missing-field-reader, not a reasoning gap. |

**Flagged to the user (write-path prerequisites, OUT of D1 scope):** Materializing
`SIMILAR_TO` / `TEMPORAL_NEAR` / `REFERENCES` edges (§3b deferred) would let the executor use
stored edges instead of query-time derivation, simplifying and speeding the executor. D1 works
fully without them; it would be *strictly better* with them. This is the one thing the graph
does not expose that the architecture wants.

---

## 3. The architecture at a glance

```
                         ┌──────────────────────────────────────────────────┐
 QUERY ──► R0 route ─────┤ investigation                                     │
            (LLM, keep)  └──────────────────────────────────────────────────┘
                                            │
   ╔════════════════════════ AI PLANS (LLM, schema-only) ════════════════════╗
   ║ P1  decompose            → 3-5 sub-questions (integration-aware)         ║
   ║ P2  GROUND THE MENU      → executor hands LLM the real schema slice      ║   ← NEW: the
   ║      (deterministic)        (umbrella labels+sizes+integration spread,   ║     planner sees
   ║                             top entity hubs, edge families available)    ║     REAL options
   ║ P3  TRAVERSAL PLAN       → ONE typed JSON plan (the contract, §5)        ║
   ║      (Mistral-Small)        umbrella→topics→integrations→pivots→edges    ║
   ║ P4  VERIFY PLAN          → every name checked vs graph; invalid dropped  ║   ← NEW: plan is
   ║      (deterministic)        (GraphRunner firewall — R1 S8)               ║     checkable
   ╚═════════════════════════════════════════════════════════════════════════╝
                                            │  TraversalPlan (verified)
   ╔══════════════════════ ML EXECUTES (ZERO LLM in selection) ═══════════════╗
   ║ The PLAN RUNNER interprets the plan as a sequence of grounded PRIMITIVES: ║
   ║   E1 Seed              cosine-anchor + integration-quota + entity-pivot   ║
   ║   E2 ExpandEntity      direct neighbor pull from named hub (bypass hub-   ║
   ║                        penalty) — recovers GitHub commits, Stripe charges ║
   ║   E3 FindCommon        signals sharing 2 named entities (GraphRunner)     ║
   ║   E4 FindSimilar       query-time cosine-kNN (substitutes SIMILAR_TO)     ║
   ║   E5 PPR (scipy)       trust-weighted walk over the SEED set per sub-q    ║
   ║   E6 TelemetryPull     survivor-INDEPENDENT structured scan (Stripe etc.) ║
   ║   E7 score             EmbeddingGemma cosine + DDE hop-bonus              ║
   ║   E8 jury (3B swarm)   grounding-locked categorical vote (kept as-is)     ║
   ║   E9 reduce            ml≥floor AND consensus AND span  → SURVIVORS       ║
   ║   E10 CausalOrder      derive timestamps, order survivors, build chain    ║
   ║   E11 bound (PCST)     connect survivors; tag bridges as `connector`      ║
   ║ Coverage controller: per-integration + per-anchor-entity AUDIT after E9;  ║
   ║   if a planned source/pivot has 0 survivors → re-run primitives for it    ║
   ║   (NOT a new LLM plan — deterministic gap-fill, DeepSieve M_fail). §6     ║
   ╚═════════════════════════════════════════════════════════════════════════╝
                                            │  GROUNDED evidence bundle
   ╔══════════════════════ AI CITES + REASONS (LLM, grounded-only) ═══════════╗
   ║ S1 hypothesize        Mistral-Medium reasons over the CAUSAL CHAIN        ║
   ║                       (ordered, role-labeled), not a flat bag             ║
   ║ S2 debate (PM⚔Eng)    + explicit coverage-gap input                      ║
   ║ S3 synthesize         per-claim grounding tags + quote-anchored cites     ║
   ║ S4 grounding gate     MiniCheck vs evidence PACK (not single node) +      ║
   ║                       causal-language gate + abstain if insufficient      ║
   ╚═════════════════════════════════════════════════════════════════════════╝
```

The three bands map exactly to the user's vision: **(1) AI plans the path; (2) ML executes
deterministically; (3) AI cites + reasons each grounded step + connects the causal chain.**

---

## 4. Band 1 — AI PLANS the path (LLM, schema-only)

### P1 — Integration-aware decompose

Keep R1's decompose, but **feed it the grounded menu from P2** so sub-questions are
integration-aware (C1 gap D1/D2). Output stays 3–5 sub-questions, now each carrying a
`lens` ∈ {change, error, telemetry, voice, docs} so the executor knows *which integration
class* answers it (DeepSieve routing, R5 T4):

```json
[
 {"q": "What code change touched promo validation before the drop?", "lens": "change"},
 {"q": "What error signature appears at checkout?",                    "lens": "error"},
 {"q": "How many users / how much revenue is impacted?",              "lens": "telemetry"},
 {"q": "What do the team and customers say about it?",                "lens": "voice"},
 {"q": "What is the timeline of the incident?",                       "lens": "any"}
]
```

`lens` is the bridge that guarantees the telemetry sub-question routes to Stripe/Amplitude and
the change sub-question routes to GitHub — *regardless of topic cosine* (fixes G3's circular
dependency at the planning layer).

### P2 — GROUND THE MENU (deterministic, no LLM) — the key new idea

The single biggest reason the planner can plan well *without* hallucinating: **before it
plans, the executor hands it the real schema slice**, computed deterministically in ~20 ms:

```python
def ground_the_menu(kg, query_emb, sub_question_embs) -> PlanMenu:
    # 1. Umbrellas ranked by cosine to query, WITH their real reach
    umbrellas = kg.topk_umbrellas(query_emb, k=9)   # all 9, cheap
    for u in umbrellas:
        u.member_count   = kg.umbrella_member_count(u.id)          # e.g. 758
        u.integration_spread = kg.umbrella_integration_hist(u.id)  # {github:51, slack:40,...}
    # 2. Top entity hubs by cosine to the sub-questions (the cross-tool glue)
    hubs = kg.topk_entities(query_emb, k=12)   # promo-code, v2.2.0, checkout_failed, ...
    # 3. Which edge families are actually traversable RIGHT NOW
    edge_families = kg.available_edge_families() # SHARED_ENTITY, MENTIONS, REL_*  (+derived)
    # 4. Integration density within the top umbrella (so planner sees who's present)
    return PlanMenu(umbrellas, hubs, edge_families, integration_density)
```

This is the GraphRunner / RoG insight made literal: the planner is shown the **legal moves**
(umbrellas that exist, hubs that exist, edges that exist) so its plan is grounded by
construction. It cannot enter "the deploy topic" if no such umbrella exists — it picks from a
list. It cannot pivot on an entity that isn't there. The menu is the constraint set; the plan
is a selection over it.

**This directly defeats the A1 root cause:** the planner *sees* that "Failed Checkout
Validatepromocode" has 758 members spanning github=51 / slack=40 / confluence=48 / stripe=30,
and that the leaf topics each hold a fragment. It will choose the umbrella, not lose the cosine
race to a dense-telemetry leaf.

### P3 — Emit the TraversalPlan (Mistral-Small, temp=0, seed=0, ~350 tok)

One JSON object — the contract between AI and ML (full schema in §5). The planner reasons:
"the query is about checkout dropping → enter umbrella `Failed Checkout Validatepromocode`;
the change sub-q needs github seeded directly + pivot on `promo-code`,`v2.2.0`; the telemetry
sub-q needs stripe/amplitude pulled directly; follow SHARED_ENTITY + MENTIONS, and request a
query-time temporal order for the causal chain." It outputs *labels and slugs only*.

### P4 — VERIFY the plan (deterministic firewall)

Before any hop, validate every field against the menu:

| Check | Action on fail |
|---|---|
| `umbrella` label ∈ real umbrella labels | snap to nearest-cosine real umbrella |
| each `topic` label ∈ real topic labels | drop that topic |
| each `integration` ∈ 18 slugs | drop it |
| each `entity_pivot` ∈ `kg_nodes[entity].label` | drop it (planner invented an entity) |
| each `edge_type` ∈ available families | replace REFERENCES→SHARED_ENTITY; TEMPORAL_NEAR→derived-temporal flag |
| plan empty after verify | fall back to deterministic default plan (enter top-cosine umbrella, seed all in-plan integrations, pivot on top-3 hubs) |

The verified plan is stored on the result as `traversal_plan` (T1's plan-execute-fidelity
metric reads it). **Determinism:** temp=0 + seed=0 + the menu being deterministic means the
plan is reproducible per (query, KG snapshot) — the planned-integration set is a *hard*
determinism gate (T1 §6.3).

---

## 5. The TraversalPlan schema (the AI↔ML contract)

```jsonc
{
  "route": "investigation",
  "entry": {
    "umbrella": "Failed Checkout Validatepromocode",   // ONE umbrella label (verified)
    "topics":   ["Checkout Promovalidationerror Thrown"], // optional leaf refinements
    "rationale": "query is about checkout failure; this umbrella spans 758 signals/18 tools"
  },
  "lanes": [                          // one per sub-question, drives executor routing
    {
      "sub_q": "What code change touched promo validation?",
      "lens": "change",
      "seed_integrations": ["github", "gitlab"],        // E1 force-seed (NOT topic-bound)
      "entity_pivots":     ["promo-code", "v2.2.0"],    // E2 hub expansion targets
      "edge_path":         ["MENTIONS", "SHARED_ENTITY"],// E5 PPR admit-set for this lane
      "find_common":       [],                          // E3 (pairs of entities)
      "want_temporal_order": true                       // E10 derive timestamps for chain
    },
    {
      "sub_q": "How much revenue is impacted?",
      "lens": "telemetry",
      "seed_integrations": ["stripe", "amplitude"],
      "entity_pivots":     ["promo-code"],
      "telemetry_pull":    {"streams": ["charges","events"],
                            "want": ["amount","status","version","actor"]}, // E6, survivor-indep
      "edge_path":         ["SHARED_ENTITY"]
    }
  ],
  "global": {
    "entity_pivots":   ["promo-code", "v2.2.0", "checkout_failed"], // cross-lane glue
    "stop_when": {
      "min_integrations_covered": 5,    // coverage controller target (§6)
      "min_grounded_survivors":   8,    // GRACE sufficiency floor (R4 #4)
      "max_expansion_waves":      3
    },
    "abstain_if": "fewer than 2 grounded survivors after coverage fill"
  }
}
```

The plan is **declarative**: it says *what to look for and where*, never *which node_id*. The
executor owns every node/edge decision. This is the exact boundary the brief demands.

---

## 6. Band 2 — ML EXECUTES (zero LLM in the selection loop)

The Plan Runner interprets the plan as a pipeline of grounded **primitives**. Each primitive
is pure ML / graph code, deterministic, and stamps provenance (`source_signal_id`,
`evidence_span`, edge `confidence`, the primitive that selected it). No primitive can return a
node that isn't in `kg_nodes`.

### The executor primitive library

| # | Primitive | Input (from plan) | What it does (deterministic) | Fixes |
|---|---|---|---|---|
| **E1** | `Seed` | umbrella, seed_integrations, entity_pivots | Build the seed personalization vector. **Three seed sources, unioned:** (a) cosine-anchors within umbrella scope (today's behavior); (b) **per-integration quota**: top-K cosine signals from EACH `seed_integration` regardless of topic (HippoRAG-2 broad seed, R2 T1; CatRAG integration weighting, R2 T2); (c) entity-pivot seeds (the hubs at weight 1.0). | G1, G3, G8 |
| **E2** | `ExpandEntity` | entity_pivot label | Direct one/two-hop neighbor pull from a named hub via MENTIONS/SHARED_ENTITY — **bypasses the PPR hub-penalty** that crushes promo-code's edges. Returns all signals mentioning the pivot. Verified: promo-code → 39 GitHub commits + Stripe charges + Slack messages in one call. | G2, G3 |
| **E3** | `FindCommon` | [entityA, entityB] | Signals that share BOTH named entities (GraphRunner `Find_Common_Nodes`, R1 S8). Cross-integration join: "signals touching v2.2.0 AND promo-code." Pure `kg_edges` intersection. | G2 |
| **E4** | `FindSimilar` | a seed signal + cosine θ | Query-time cosine-kNN over the in-RAM 768-d matrix — **substitutes the 0 materialized SIMILAR_TO edges** (R2 T1). Bridges separate components without a stored edge. | G2, G8 |
| **E5** | `PPR` | seed set, per-lane edge_path | scipy-sparse Personalized PageRank over the seed personalization, admitting ONLY the lane's `edge_path` edge types (RoG relation-path → admit-set, R1 S3; ToG-2 relation pruning, R1 S1). One PPR per lane; per-lane scores normalized then summed. | G2, G8 |
| **E6** | `TelemetryPull` | streams, want-fields | **Survivor-INDEPENDENT** structured scan: for each telemetry integration in the lane, cosine-gate to query (≥ floor) then extract `want` fields directly. **No coherence-vs-survivor gate** (kills the G3 circular dependency and the G7 non-determinism). Tags rows `telemetry_direct` so synthesis treats them as measured-not-inferred. | G3, G7 |
| **E7** | `Score` | candidate pool | EmbeddingGemma cosine(query, node) **× DDE hop-decay** from nearest anchor entity (SubgraphRAG directional-distance, R1 S6 / R2 T6): `score = cosine × 1/(1+hop·0.3)`. A Stripe charge 2 hops from promo-code scores up even at modest cosine. **Floor is a query-time percentile** (top-60% of the pool) not a fixed 0.45 (C3 §10.1 — fixes the domain-overfit floor). | G3 |
| **E8** | `Jury` | scored candidates | The Ministral-3B grounding-locked swarm, **unchanged** (it is the proven anti-hallucination gate). 3 votes, verbatim-span lock, categorical stance. | — |
| **E9** | `Reduce` | jury results | `ml ≥ floor AND consensus ≥ 2/3 AND span_grounded` → survivors; dedup cosine ≥ 0.95. Unchanged. | — |
| **E10** | `CausalOrder` | survivors + telemetry | Derive each node's timestamp via `kg.signal_timestamp()` (per-integration parser, 95.6% coverage); order survivors; assign a **causal role** by deterministic rule (§8). Build the candidate causal chain. | G6 |
| **E11** | `Bound` | survivors | scipy/k-Dijkstra PCST to connect survivors; **explicitly tag Steiner-bridge nodes `connector`** (not evidence) so they never lead the narrative (C3 §G2, A4 D2). | G6 |

### The execution loop (per plan)

```
1. For each lane:  Seed(E1) ∪ ExpandEntity(E2) ∪ FindCommon(E3) ∪ FindSimilar(E4)  → seed set
                   PPR(E5, lane.edge_path)                                         → lane pool
2. Union lane pools → candidate pool
3. TelemetryPull(E6) for telemetry lanes                                           → telemetry rows
4. Score(E7) → percentile floor → Jury(E8) → Reduce(E9)                            → survivors
5. COVERAGE CONTROLLER (deterministic, §6.1):
      audit = {integration: has_survivor, entity_pivot: covered}
      if any planned integration / pivot uncovered AND waves < max:
          run E2/E4 targeted at the gap → E7→E8→E9 again (DeepSieve M_fail: don't re-pull
          a source that already returned nothing)                                  → +survivors
6. CausalOrder(E10) + Bound(E11)                                                   → evidence bundle
```

**Crucially, steps 1–6 contain ZERO LLM calls.** The plan (an LLM artifact) is *data*; the
executor is pure ML/graph. This is the determinism boundary O2 REC-7 demands and T1 §5.1
asserts: `all(survivor in candidate_pool)` — no node enters survivors that ML didn't select.

### 6.1 The Coverage Controller — the explicit "did we drop a source?" guarantee

The audit's deepest finding (A5: pipeline leaks 96–98% of relevant signals; A1: 5 sources
dropped) is that **the current pipeline has no coverage self-check**. D1 makes coverage a
first-class, *deterministic*, plan-driven gate (R5 T5 entity-hop audit + coverage signals
A/B/C):

```python
def coverage_audit(plan, survivors, kg) -> CoverageReport:
    surv_ints = {kg.integration_of(s) for s in survivors}
    # Signal A: every PLANNED integration has ≥1 survivor (else gap-fill via E2/E4)
    int_gaps  = [i for i in plan.all_seed_integrations if i not in surv_ints]
    # Signal B: every entity_pivot is represented (R5 T5)
    pivot_gaps = [e for e in plan.global.entity_pivots
                  if not any(kg.mentions(s, e) for s in survivors)]
    # Signal C: diversity — ≥ plan.stop_when.min_integrations_covered distinct integrations
    diversity_ok = len(surv_ints) >= plan.stop_when.min_integrations_covered
    return CoverageReport(int_gaps, pivot_gaps, diversity_ok)
```

The controller turns the frontier trigger from **count-based** (`FRONTIER_MIN_SURVIVORS=8`,
which sentry alone exceeds → frontier never fires, C2 gap D2) into **coverage-based**: if a
planned source or pivot is uncovered, expand *toward it specifically* (1-hop, bounded), no
matter how many survivors already exist. This is the precise fix for "sentry crowds out the
200 pool and the 5 doc sources get 0 slots."

The `CoverageReport` is surfaced on the result (`result.coverage`) and fed to S2 debate as a
**missing-data input** (C4 gap 5) — so the answer's confidence honestly reflects what was and
wasn't found, and T1's coverage metrics read it directly.

---

## 7. Telemetry as a first-class executor primitive (kills G3, G5, G7 at source)

Telemetry (Stripe/Amplitude/Mixpanel/PostHog/Sentry/Datadog) is structured, not narrative —
it must NOT go through the natural-language jury grounding lock (C3 §8.2: a Ministral juror
can't find a "verbatim causal span" in `"stripe charges. failed, 4900, SAVE20"` → it drops,
losing all revenue). E6 `TelemetryPull` handles it as a **separate deterministic lane**:

```python
def telemetry_pull(kg, query_emb, plan_lane) -> TelemetryFacts:
    facts = []
    for intg in plan_lane.seed_integrations:            # e.g. stripe
        for sig in kg.topk_signals(query_emb, integration=intg, k=200):
            if kg.cosine(query_emb, sig) < TELEMETRY_FLOOR:  # survivor-INDEPENDENT
                continue
            sf = json.loads(sig.structured_fields)
            facts.append(extract(sf, plan_lane.want))   # amount, status, version, actor, event
    return aggregate(facts)   # by status, by version, REVENUE SUM, distinct actors
```

Three fixes fall out:

1. **G3 (Stripe revenue):** the executor reads `amount`(cents)→dollars, `status`,
   `metadata.checkout_version` directly (verified present). Revenue at risk = sum of failed
   `amount`/100. No coherence gate, no jury, no narrative dependency. Pure measured fact,
   tagged `telemetry_direct` → cited as measured, NLI-exempt (R5 §1 / R4 #1).

2. **G5 (non-monotonic funnel):** funnel stages are assigned **after** classifying each event
   as error-vs-completion (C5 §4 / A4 D1). `"Checkout Error"` is classified `failure` and
   counted as "failures at checkout," *never* folded into the "Reached checkout" stage. The
   funnel becomes monotonic by construction; a final `assert reach ≥ add ≥ purchase` (T1 G5
   metric) degrades to an unordered bar if it ever fails.

3. **G7 (flip-flop counts):** because E6 is survivor-independent, the telemetry result is
   identical run-to-run (no dependence on borderline jury survivors — the A4 D3a
   non-determinism source). The stage log and narrative cite the *same* count.

---

## 8. Band 2 (cont.) — Building the causal chain → root cause (derived, never stored)

This is the heart of the brief's point 3 ("connect the causal chain to the root cause") and
the hardest part given **zero causal edges exist**. D1 derives causality at query time from
two grounded signals only — **timestamp precedence** and **node role** — and lets the LLM
*label* the chain it is handed, never invent it (EoG separation, R3 T1; CCB back-prop, R3 T2;
temporal-causal consistency, R3 T6).

### E10 CausalOrder — deterministic, three steps

**Step 1 — derive timestamps.** For every survivor + telemetry fact, call
`kg.signal_timestamp(sid)` (the existing per-integration parser; verified to cover
slack/zendesk/sentry/amplitude/confluence/github/stripe; jira via nested `fields.created`).
Nodes with no timestamp keep role but sit unordered.

**Step 2 — assign causal role by rule (no LLM).** Map each node to one of
`{origin, mechanism, symptom, impact, context}` using grounded signals only:

| Role | Deterministic rule (grounded) |
|---|---|
| `origin` | integration ∈ {github, gitlab} AND (mentions a `version` entity OR commit-type) AND timestamp is earliest in the cluster. (A deploy/change that *precedes* the symptoms.) |
| `mechanism` | mentions an error/`bug` entity OR sentry/datadog signal describing the failure path |
| `symptom` | error/failure telemetry (amplitude/posthog/sentry) timestamped at/after origin |
| `impact` | stripe failed charges, zendesk/intercom customer tickets (the user-visible cost) |
| `context` | docs/voice (confluence/notion/gdrive/figma/slack) — corroborating narrative |

These roles are **derived, not stored** — fully consistent with CLAUDE.md §7. They are not
asserted causality; they are *ordering hints* for the LLM. (Replaces the hardcoded
`deploy_ints={github,gitlab,figma}` / `fail_ints={...}` buckets in `detective.py` — C4/C5 — with
role rules that generalize across domains and don't mis-bucket Figma.)

**Step 3 — assemble candidate chain.** Order = `origin → mechanism → symptom → impact`, each
step required to **temporally precede** the next (a cause must precede its effect — the one
causal axiom we can check, R3 T6). Steps that violate precedence are demoted to `context`.
Edges between chain nodes are **real grounded edges** (SHARED_ENTITY on the shared version/promo
entity, or query-time temporal adjacency); if two adjacent roles have no connecting edge, the
chain records a *gap* rather than fabricating a link.

The result is a `CausalChain`: an ordered list of `(node, role, timestamp, connecting_edge,
evidence_span)` — every element grounded, the ordering derived, the *causal claim itself
deferred to the LLM* which must label it as a hypothesis (§9). This is exactly the
"correlation stored, causation derived" firewall, now operationalized as a timestamp-ordered
path.

**Why this fixes G6 (timeline leads with unrelated signal):** the chain leads with the
`origin` role (earliest *change*), not the chronologically-oldest *anything* (which today can
be a Steiner bridge or background event). Connector/context nodes never lead.

---

## 9. Band 3 — AI CITES + reasons each grounded step (LLM, grounded-only)

The LLM re-enters only now, handed the `CausalChain` + telemetry facts + coverage report. It
**cites and reasons**; it cannot introduce a node.

### S1 — Hypothesize over the CHAIN (Mistral-Medium)

Input is the *ordered, role-labeled chain*, not a flat survivor bag (R3 T1/T4: "give the LLM
the chain, not the bag" — the structural fix for the 23% entailment). The model labels each
step's causal relationship and proposes the root cause = the `origin` of the chain, with
explicit `evidence_for` refs. It judges causality from the **derived timeline** ("origin
precedes symptom") — the one thing it's allowed to reason about, because precedence is grounded.

### S2 — Debate (PM ⚔ Engineer) + coverage input

Keep the dual-lens review, but feed it `result.coverage` (C4 gap 5): the Engineer lens is told
which planned sources had 0 survivors, so confidence is honestly bounded when a key tool is
thin — not falsely confident over a partial picture.

### S3 — Synthesize with grounding discipline

Each narrative sentence carries a grounding tag (Self-RAG prompting analogue, R4 #5):
`[GROUNDED:F3]` / `[INFERRED:F3,E2]` / `[CAUSAL:F3]` / `[UNVERIFIED]`. Post-processing:
`[UNVERIFIED]` → stripped to `missing_data`; `[CAUSAL]` → routed through the causal-language
gate (R4 #3) which rewrites unsupported "caused"→"correlates with / preceded" and caps
confidence at medium (matches CLAUDE.md §0d). Citations are **quote-anchored** (R4 #8, ALCE/
FRONT): `[F3:"exact substring"]`, substring-checked against the node text — a phantom or wrong
citation is impossible.

### S4 — Grounding gate (the G4 fix, adopting R4/A3)

Three changes, all from the research, that take entailment from 23% → 70%+:

1. **Model swap:** DeBERTa-MNLI → **MiniCheck-FT5** (claim-vs-document grounding, R4 #1 /
   A3 FM-3). DeBERTa stays for write-path triple NLI (it's correct there).
2. **Premise = the evidence PACK**, not a single 400-char node (A3 FM-1/FM-2): a multi-source
   synthesis claim is checked against the concatenated grounded facts, the unit it actually
   draws on. Raise the char budget to MiniCheck's real window.
3. **Sufficiency / abstain gate** (GRACE, R4 #4): if grounded survivors < plan floor AND no
   telemetry → return an honest "insufficient evidence" (the no-data exit), never a confident
   fabrication. Telemetry-aggregate claims are NLI-exempt (cited as measured).

---

## 10. How D1 fixes every audited gap (traceable)

| Gap | Root cause (from audit) | D1 mechanism | Band |
|---|---|---|---|
| **G1** Slack/Confluence/Figma/Notion/GDrive dropped (259 sigs) | Topic cosine race (`SCOPE_TOP_TOPICS=3`) + frontier scope-lock | Planner enters the **umbrella** (P2 menu shows 758-member spread) → E1 per-integration **quota seed** → coverage controller force-fills any 0-survivor planned source | 1,2 |
| **G2** 3/51 GitHub commits | hub-penalty crushes promo-code edges; commits in separate component; weak edges 0 | **E2 ExpandEntity** pulls 39 commits directly from promo-code (bypasses hub-penalty); **E3 FindCommon**(v2.2.0,promo-code); **E4 FindSimilar** bridges components; lane `edge_path` admits the right edges | 1,2 |
| **G3** No Stripe revenue | `events._record()` never reads `amount`; coherence gate blocks untopiced Stripe | **E6 TelemetryPull** reads amount/status/version directly, **survivor-independent**, no coherence gate | 1,2 |
| **G4** 23% entailment | wrong NLI model + single-node premise + causal claims from correlation | **S4**: MiniCheck + pack-premise + sufficiency gate; **S1** reasons over the chain not a bag; causal-language gate | 3 |
| **G5** Non-monotonic funnel | `_stage_for` substring-matches "Checkout Error"→checkout stage | **E6** classifies error-vs-completion *before* funnel rollup; monotonicity assert | 2 |
| **G6** Timeline leads with unrelated signal | raw chronological order incl. Steiner bridges | **E10** orders by **causal role** (origin-first); **E11** tags bridges `connector` (never lead) | 2 |
| **G7** Flip-flop pivot / counts | survivor-dependent telemetry gate (non-determ) + hardcoded boilerplate | **E6** survivor-independent (stable); executor is **checkout-vocabulary-free** (§11) | 2 |
| **G8** Overall under-reach | topic→PPR→frontier chain all scope-locked | Whole Band-2 design: quota seeds + entity-pivot + similar-kNN + **coverage controller** replace the three serial scope locks | 1,2 |

---

## 11. Nothing-hardcoded: how thresholds become learned/derived, not guessed

The audit's recurring complaint is checkout-domain hardcoding (C4/C5: `"92%"/"61%"/"v2.2.1v"`
literals, `deploy_ints={github,gitlab,figma}`, the 0.45 floor tuned on one corpus). D1's
discipline:

| Today (hardcoded) | D1 (derived / learned) |
|---|---|
| `SCOPE_TOP_TOPICS=3` cosine race | Planner picks the umbrella from the **real menu** (P2) — no fixed cap |
| `JURY_SCORE_FLOOR=0.45` (checkout-tuned) | **Query-time percentile** of the actual pool (top-60%) — adapts per query (C3 §10.1) |
| `deploy_ints/fail_ints` integration buckets | **Causal-role rules** on grounded signals (§8) — generalize across domains |
| `_relevance_score` "92%/61%" bonuses, logistics `-12` penalty | Removed; relevance = cosine × DDE (E7), domain-agnostic |
| boilerplate strip regexes (`v2.2.1v`, broken `\d%`) | Removed; the chain is built from roles+timestamps, not regex-stripped strings |
| `FRONTIER_MIN_SURVIVORS=8` count trigger | **Coverage-based** trigger (§6.1) — per-integration/pivot, not a magic number |
| `PPR_ADMIT_WEAK_EDGES` global flag | **Per-lane `edge_path`** from the plan — the LLM declares which edges fit *this* query |
| Hardcoded `_INTENT_RULES` 8 patterns | The **planner's `lens` routing** (P1) — learned from query semantics, not regex |

Every remaining numeric (DDE decay 0.3, telemetry floor, percentile cut, coverage targets) is
a config knob to **measure on the real corpus** (T1 §2 golden cases across 5 domains), per
CLAUDE.md §12, not a guess.

---

## 12. Accuracy + reproducibility on Mistral (the determinism boundary)

The architecture is reproducible because the **selection is ML and the LLM is constrained**
(O2 REC-7, T1 §6). The boundary:

| Layer | Stage | Determinism |
|---|---|---|
| **AI plans** | P1 decompose, P3 plan | temp=0, seed=0, JSON, **schema-only output** → planned-integration set is a HARD determinism gate (T1 §6.3). Menu (P2) is fully deterministic. |
| **ML executes** | E1–E11 | **Fully deterministic** — scipy PPR power-iteration (bit-identical, O2 REC-2), numpy cosine, graph intersections, timestamp parse, role rules. Survivor set reproducible per (query, KG snapshot). |
| **AI cites** | S1–S4 | temp=0, seed=0; jury 3-vote majority absorbs residual 3B jitter; categorical outputs; MiniCheck deterministic. Prose wording carries minor Mistral variance **by design** (CLAUDE.md §0d) — soft, not a gate. |

**The key invariant (T1 §5.1, enforced under `TEST_MODE`):** every survivor and every cited
node was placed by a deterministic ML primitive — `all(n in candidate_pool for n in
survivors)` and `all(cite.node_id in survivors)`. If either assertion fires, the
ML-traversal firewall is broken. This makes "the AI never selects a node" a *checkable
property*, not a hope.

**The one residual variance** is write-path (§1.4 MPS semantic dedup → 2148–2182 survivors →
slightly different topic IDs across *rebuilds*). A read on a *fixed* KG snapshot is fully
reproducible; the result carries a `kg_fingerprint` so a survivor-set diff can distinguish
"KG was rebuilt" from "read-path bug" (O2 REC-7).

---

## 13. What today's graph does NOT expose (flagged, since we won't change it now)

| Want | KG today | D1 workaround | If write-path later adds it |
|---|---|---|---|
| Follow literal cross-refs ("see PR #42") | 0 REFERENCES edges | plan requests it → executor falls back to SHARED_ENTITY/FindCommon | E5 admits REFERENCES directly; strongest-trust path restored |
| Semantic bridges across components | 0 SIMILAR_TO edges | **E4 FindSimilar** computes cosine-kNN at query time | Edge pre-materialized → faster, PPR-native |
| Temporal adjacency | 0 TEMPORAL_NEAR edges | **E10** derives temporal order from `structured_fields` | Directed BEFORE edges → causal chain is graph-native, not derived |
| Stored causality | 0 REL_causes/fixes | **derived** at query time (§8) — *correct by design per §7* | Would violate the firewall — keep deriving |
| Event clock | not stored | derived via `kg.signal_timestamp()` (95.6%) | (matches P2 "derive, never store") |
| Stripe revenue as a fact | only in `structured_fields` | E6 extracts at query time | (extraction is fine; no change needed) |

The honest summary: **the architecture is fully buildable on the read path alone.** The only
graph gap that would *simplify* (not enable) D1 is materializing the §3b weak edges — and
even then, causality stays derived, per the firewall.

---

## 14. Build sequence (read-path only; flag-gated `TRAVERSAL_V2`, A/B per T1)

1. **Executor primitives first** (E1–E7, E10, E11) as pure-ML functions with provenance +
   `TEST_MODE` invariants. Highest ROI, zero hallucination risk, testable in isolation.
2. **E6 TelemetryPull** (survivor-independent) — immediate G3/G5/G7 win, surgical.
3. **P2 ground-the-menu + P3/P4 planner+verify** — the AI-plan band; deterministic menu makes
   it safe.
4. **Coverage controller (§6.1)** — the "did we drop a source" guarantee.
5. **E10 CausalOrder + E8/E9 chain wiring** — derived causal chain.
6. **S4 grounding** (MiniCheck + pack-premise + abstain) — the G4 fix.
7. **S1–S3** chain-aware reasoning + grounding tags + quote-cites.
8. Strip checkout hardcodes (§11) as each stage is migrated.

Every step lands behind `TRAVERSAL_V2`; `=0` is byte-identical to today (T1 §4.1 A/B). Gold
metrics (recall@K per integration, CER, RCC, coverage, plan-execute-fidelity, determinism)
gate each merge.

---

## 15. Six-line summary

1. **Core idea:** invert the pipeline into a clean **plan → execute → cite** loop — the LLM
   emits a typed `TraversalPlan` over the *real schema menu* (umbrellas/hubs/edges it is shown,
   so it cannot invent), a deterministic **executor of grounded primitives** (quota-seed,
   entity-pivot, find-common, cosine-kNN, survivor-independent telemetry, derived causal-order)
   runs every hop with **zero LLM in the selection loop**, and the LLM re-enters only to cite
   and reason the grounded chain.
2. It fixes under-reach (G1/G2/G3/G8) by **planning** integration entry + **entity-pivot
   expansion that bypasses the hub-penalty** (verified: promo-code → 39 of 51 GitHub commits)
   + a **coverage controller** that force-fills any planned source/pivot with 0 survivors.
3. It fixes Stripe revenue (G3) and the funnel/count bugs (G5/G7) with a **survivor-independent
   telemetry primitive** that extracts amount/status/version directly and classifies
   error-vs-completion before rollup.
4. It builds the **causal chain → root cause by DERIVING it at query time** (timestamp
   precedence + grounded role rules) since the KG stores zero causal edges — the LLM labels
   the chain, never fabricates it (CLAUDE.md §7 firewall, operationalized).
5. It fixes the 23% grounding (G4) with **MiniCheck + evidence-pack premise + abstain gate +
   quote-anchored causal-language-gated citations**, and stays reproducible because **selection
   is ML and the LLM output is schema-only** (planned-integration set is a hard determinism
   gate; `all(survivor ∈ ML pool)` is a checkable invariant).
6. **Standout strength:** the plan is *checkable before execution* and selection is *provably
   ML*, so "the AI plans but never hallucinates a node" stops being a hope and becomes a
   structural, test-asserted guarantee — built entirely on the read path, with the only graph
   gap (0 materialized weak/causal edges) handled by query-time derivation rather than a
   write-path change.
```

