# THE_PLAN — Atmos Read-Path Traversal + Reasoning Redesign (definitive)

**Status:** PLAN ONLY. No code, graph, or pipeline changed. Read-path (`brain/read/`) only;
the WRITE path and the graph are FROZEN. This document is the merged, decision-grounded
architecture spec synthesized from the pipeline map, all research (R1–R5), all codebase
analyses (C1–C5), all audits (A1–A5), optimization (O1–O2), testing (T1), and the three
design proposals (D1 agentic-planner, D2 neuro-symbolic typed-path, D3 coverage-first).
All load-bearing graph claims re-verified read-only against `atmos_kg` on 2026-06-06.

---

## 1. Executive summary + the one-line thesis

### Thesis (one line)

> **Compile the query into a typed, schema-validated TRAVERSAL PROGRAM the AI selects from a
> deterministically-grounded menu; let an ML executor of grounded primitives run it (typed
> set-queries + entity-pivot expansion + multi-lens recall) with ZERO LLM in the node/edge
> selection loop, proven complete by a coverage ledger; then derive the causal chain at query
> time (timestamp + role + score-back-propagation, since the graph stores no causal edges) and
> let the AI cite + reason each grounded step, abstaining when ungrounded.**

### Why this is the right answer (the decisive evidence)

The audit's central diagnosis is unanimous: *the graph is accurate; the traversal is not.* The
read path lets **ML decide WHERE to go** (cosine topic-entry → cosine anchors → PPR drift inside
a 3-topic scope) and only consults the **LLM AFTER traversal**. Every audited gap (G1–G8) is a
*where-to-look* failure baked into that ordering, plus a grounding-model mismatch at the end.

The single fact that settles the architecture, **re-verified live for this synthesis**:

| Verified query (live `atmos_kg`, 2026-06-06) | Result | Beats |
|---|---|---|
| `signals MENTIONS entity[label="promo-code"]`, group by integration | **575 edges across 17 of 18 integrations**: mixpanel 62, amplitude 62, gitlab 54, posthog 46, confluence 45, linear 40, **github 39**, gdrive 37, zendesk 37, **slack 27**, intercom 26, **stripe 24**, sentry 21, teams 19, figma 17, datadog 17, jira 2 | PPR-from-cosine surfaced **3/51** GitHub commits and **0** of the 5 "dropped" sources |
| `stripe·charges` rows, parse `structured_fields` | every charge carries `amount`(cents), `amount_captured`, `currency`, `status`, `failure_code`, `metadata.checkout_version`, `metadata.promo_code` | events.py never read `amount` → **$0 revenue** produced |
| failed charges where `metadata.checkout_version ~ "2.2.1"` | **24 charges on v2.2.1, 17 failed, $2,202.63 failed revenue** — computed at query time | audit's claim reproduced exactly |
| `REFERENCES` / `SIMILAR_TO` / `TEMPORAL_NEAR` edge counts | **0 / 0 / 0** (§3b deferred, never materialized) | the graph stores **no causal/temporal/semantic-bridge edges at all** |

**One typed `MENTIONS` clause reaches every "dropped" source.** No amount of PPR-tuning gets
recall-completeness; a typed graph query gets it *by construction*. That is why the merged
design is **plan→execute→cite with a typed program at the core**, not "PPR with better weights."

### The three-band architecture (matches the user's vision exactly)

1. **AI PLANS the path** — compiles a typed `TraversalProgram` (umbrella → topics →
   integrations → entity pivots → edge types → field predicates → stop/abstain conditions)
   over a **deterministically-grounded menu** (the real umbrellas, hubs, edges, and field
   catalog the executor hands it). A deterministic **verifier** drops/rewrites any clause that
   names a node/edge/field the schema lacks — the hallucination firewall, *checkable before a
   single hop runs*.
2. **ML EXECUTES deterministically** — a library of grounded **primitives** (typed
   set-query, entity-pivot expansion, find-common, cosine-kNN, multi-lens recall, scipy-PPR
   *as a ranker not a gate*, survivor-independent telemetry, DDE-augmented scoring, the 3B
   grounding jury, reduce, causal-order, PCST bound). **Zero LLM in the selection loop.** A
   **coverage ledger** proves every planned source/pivot was reached, with a bounded adaptive
   re-query loop to fill gaps. No node enters survivors that ML didn't select (a code-asserted
   invariant).
3. **AI CITES + reasons each grounded step** — reasons over a **derived causal chain**
   (ordered by timestamp + grounded role, since no causal edge exists), cites verbatim
   quote-anchored spans, gates causal language, and **abstains** (honest "insufficient /
   unrecoverable evidence") when the ledger or the grounding gate say so. Grounding is checked
   with **MiniCheck** against the **evidence pack** (not a single node).

### Headline gains (targets, from T1, measured-on-real-data, not guessed)

GitHub recall@100 0.06 → ≥0.25 · Slack/Confluence/Figma/Notion/GDrive ~0 → ≥0.15–0.20 each ·
integration diversity 3 → ≥5 · Stripe revenue $0 → exact derived figure · claim-entailment
23% → ≥70% · non-monotonic funnel → monotonic-by-construction · flip-flop counts → stable
(survivor-independent telemetry + deterministic executor) · latency ≤60s (likely lower).

---

## 2. Current architecture (R0–R12) and its MEASURED gaps

### 2.1 The current pipeline (verified file:line in `00_pipeline_map.md`)

```
R0 route(router.py) → R0.5 think → R1 decompose → R2 scope(topic entry) → R3 anchors →
R3.2 integration_plan(advisory) → R3.5 prelim_hypotheses → R4 PPR recall(ppr.py) →
R5a score(cosine) → R5b jury(Ministral-3B ×3) → R5c reduce → R5.5 event scan →
R6 frontier(loop≤3) → R7 PCST bound → R7.5 critic(off) → R8 hypothesize(Mistral-Medium) →
R8.5 agent(ReAct) → R9 debate → R10 synthesize → R11 NLI gate(DeBERTa) → R12 report(code)
```

The AI plans at R0/R1/R3.5 but **none of those decisions feed the traversal** (C1 §7). R3.2
integration plan is **advisory only** — it is computed and logged but never re-seats PPR seeds
(C1 §S3, C5 GAP-C5-6). ML+graph execution runs purely on cosine + topic membership with
hardcoded thresholds.

### 2.2 The under-reach causal chain — three hard gates in series (C2 §8, A5 §6)

```
R2 scope: SCOPE_TOP_TOPICS=3, leaf topics win the cosine race over the 758-member umbrella
   → Slack 0/40 in scope, the 5 doc sources fragmented across non-top-3 leaf topics
        ↓
R4 PPR: PPR_TOP_N=200 cap; sentry(88)+mixpanel(62)+amplitude(62)+posthog(47)+github(51)=310
   high-connectivity signals crowd the 200 slots; promo-code hub (deg 575/1137) penalized to
   edge-weight ~0.09 (8× kill) → the 187 in-scope doc signals get ~0 PPR slots
        ↓
R6 frontier: FRONTIER_STAY_IN_SCOPE=1 blocks exit; FRONTIER_MIN_SURVIVORS=8 never fires
   (sentry alone yields 8+) → no recovery path
        ↓
RECALL_WIDE=0 → the 5 implemented recovery lenses are disabled by default
        ↓
259 relevant signals across 5 integrations never surface
```

### 2.3 The measured gap table (cross-referenced to root stage + file:line)

| # | Finding (audit, verified) | Root stage | Mechanism (file:line) |
|---|---|---|---|
| **G1** | Slack 52 / Confluence 63 / Figma 50 / Notion 45 / GDrive 49 (259 signals) never surfaced | R2 scope | `SCOPE_TOP_TOPICS=3` cosine race (`scope.py:97`, `config.py:468`) + frontier scope-lock (A1) |
| **G2** | Only 3/51 GitHub promo-code commits surfaced | R4 PPR | hub-penalty crushes promo-code edges (`graph.py:285-294`); 200-cap (`ppr.py:67`); 48 commits bridge only via the high-degree promo-code; 0 weak edges (A2 §1) |
| **G3** | No Stripe revenue impact ($2,202.63 hidden) | R5.5 events | `events._record()` never reads `amount` (`events.py:107-127`); coherence gate needs survivor neighbors Stripe lacks (A2 §2, C5 §5.3) |
| **G4** | 23% claim-entailment; root cause not entailed → confidence always downgraded | R11 NLI + R10 | multi-signal claim vs single-node 400-char premise; DeBERTa-MNLI is wrong task; causal claims from correlational evidence (A3 — three structural mechanisms) |
| **G5** | Non-monotonic funnel (reached-checkout 104 > added-to-cart 50) | R10 / analytics | `_stage_for` substring-matches `"Checkout Error"` → checkout stage (`analytics.py:65`, A4 §1, C5 §4) |
| **G6** | Timeline leads with a signal the reasoner calls unrelated | R8/R10 | Steiner bridge nodes timestamped first; pure-chronology order (`detective.py:83`, `tools.py:38`, A4 §2) |
| **G7** | Flip-flop pivot tool / inconsistent counts | R10 + events | survivor-dependent coherence gate (non-deterministic); broken `\d%` dedup regex; hardcoded `"92%/61%/95.7%"` bonuses (A4 §3, C4) |
| **G8** | Overall under-reach (pipeline leaks 96–98% of relevant signals; A5 §6) | R2+R4+R6 | the three serial scope locks above |

### 2.4 The pervasive secondary disease — checkout-domain hardcoding (C4, C5, A4)

`_fact_fingerprint`, `_beat_kind`, `_relevance_score`, `_pick_path_pairs`,
`build_expanded_narrative`, `_telemetry_prose` contain literal `"v2.2.1v"`, `"92%/61%/95.7%"`,
a `stock/shipped/carrier` `-12` penalty, and `deploy_ints={github,gitlab,figma}` /
`fail_ints={...}` buckets. **Every non-checkout query is mis-ranked.** The redesign must be
domain-agnostic by construction (TC-4 print-quality and TC-5 shipping are the anti-overfit
gates).

---

## 3. SOTA grounding — techniques chosen + why (with URLs)

The redesign borrows only techniques that (a) keep selection ML / hallucination-free, (b)
need no fine-tuning (we cannot fine-tune Mistral or train a GNN per KG rebuild), and (c) are
buildable on the read path. Rejected: Self-RAG/FLARE/CRAG (need fine-tuning or non-deterministic
sampling, R5 §4), full GCR KG-Trie and PathMind/GNN-RAG/SubgraphRAG-MLP (need a trained
navigator/MLP, R1 S2 / R2 T5/T8).

| Technique chosen | Paper · URL | Role in THE_PLAN |
|---|---|---|
| **GraphRunner plan→verify→execute** | GraphRunner 2025 · https://arxiv.org/html/2507.08945v1 | The program is compiled in one inference, **verified against the schema before execution**, then executed deterministically — the firewall (Band 1) |
| **RoG relation paths** | ICLR 2024 · https://arxiv.org/abs/2310.01061 | The LLM emits ordered *edge-type sequences* (relation paths), never node_ids; ML walks them (the typed `via` / `edge_path`) |
| **GCR KG-faithfulness (approximated)** | ICML 2025 · https://arxiv.org/abs/2410.13080 | "Every path must exist in the KG"; we approximate the KG-Trie with typed-schema prompting + deterministic verification (R1 S2's exact recommendation for our setting) |
| **ToG-2 relation/entity pruning split** | ICLR 2025 · https://arxiv.org/abs/2407.10805 | LLM selects relations to follow; a non-LLM ranker (EmbeddingGemma cosine) selects entities — clean planner/executor split |
| **DeepSieve DAG source-routing + M_fail** | EACL 2026 · https://arxiv.org/abs/2507.22050 | Per-sub-question integration routing (`lens`/`required_integrations`); never re-pull a source that returned nothing |
| **IRCoT interleaved retrieval** | ACL 2023 · https://aclanthology.org/2023.acl-long.557/ | Evidence-grounded re-query: a survivor's verbatim span steers the next recall (bridges GitHub *dynamically*, no hardcoding) |
| **HippoRAG 2 broad passage seeding** | ICML 2025 · https://arxiv.org/abs/2502.14802 | All signals as low-weight (0.05) PPR seeds so untopiced/bridge signals get activation |
| **CatRAG query-aware edge weighting** | Feb 2026 · https://arxiv.org/abs/2602.01965 | Multiply anchor edge weight by `cosine(query, neighbor)` before PPR → counters the hub-penalty kill, dynamically (pure numpy) |
| **SubgraphRAG DDE (directional-distance)** | ICLR 2025 · https://arxiv.org/abs/2410.20724 | Hop-distance bonus added to cosine so a structural-but-low-cosine node (Stripe charge 2 hops from promo-code) scores up |
| **G-Retriever / PCST** | NeurIPS 2024 · https://arxiv.org/abs/2402.07630 | Bound survivors into a connected subgraph; we add causal prizes + tag Steiner bridges as `connector` |
| **EoG belief / role separation** | 2026 · https://arxiv.org/abs/2601.17915 | "Controller owns traversal, LLM only labels"; causal *roles* (origin/symptom/impact) derived deterministically, LLM labels the assembled chain |
| **MetaRCA CCB back-propagation** | 2026 · https://arxiv.org/abs/2603.02032 | Score back-propagation from symptoms upstream → root-cause candidate + max-weight causal path (pure graph algo) |
| **E2RAG / Chain-of-Event temporal direction** | 2026 · https://arxiv.org/abs/2506.05939 · FSE 2024 · https://dl.acm.org/doi/10.1145/3663529.3663827 | "Cause precedes effect": derive temporal direction at query time from `structured_fields` timestamps (the one causal axiom we can check) |
| **Coverage-gap diagnostic** | 2026 · https://arxiv.org/abs/2601.19827 | An uncovered reasoning hop costs 28.7pp accuracy → the coverage ledger is a first-class, measured gate |
| **MiniCheck claim-grounding** | EMNLP 2024 · https://arxiv.org/abs/2404.10774 | Replaces DeBERTa-MNLI; 74.7% vs ~62% balanced accuracy; claim-vs-document, the correct unit |
| **GRACE evidence-sufficiency abstention** | 2025 · https://arxiv.org/abs/2601.04525 | Code-enforced "insufficient evidence" exit, not prompt-instructed |
| **ALCE / FRONT quote-anchored citations** | EMNLP 2023 · https://arxiv.org/abs/2305.14627 · ACL-F 2024 · https://arxiv.org/abs/2408.04568 | Each claim cites a verbatim span, substring-checked → no phantom citation |
| **"LLM cannot discover causality"** | 2025 · https://arxiv.org/abs/2506.00844 | Justifies the causal-assertion gate: LLM proposes, never asserts; causality is a derived hypothesis capped at "medium" |
| **scipy-sparse PPR** | (O2 REC-2) | 15× faster, *bit-identical* fixed point — determinism + scale |

**Convergence:** R1, R3, and all three designs independently converge on the **plan→verify→
execute→cite** shape with **causality derived, not stored**. The disagreement is only *how
the executor reaches nodes* — and the verified `MENTIONS` result decides it: a **typed
set-query** (D2) beats a probability wave, with **multi-lens recall** (D3) as the breadth
backstop and a **coverage ledger** (D3) as the proof.

---

## 4. THE NEW ARCHITECTURE — stage by stage

Pipeline overview (the three bands; module mapping for buildability):

```
P0 ROUTE            AI (keep)         router.py — unchanged classifier + safeguards
─────────────────── BAND 1: AI PLANS ───────────────────────────────────────────────
P1 DECOMPOSE        AI                decompose.py — + lens tag per sub-question
P2 GROUND THE MENU  CODE (det.)       schema_card.py (NEW) — the real schema slice, ~20ms
P3 COMPILE PROGRAM  AI (Mistral-Small) traversal_program.py (NEW) — ONE typed JSON, ~400 tok
P4 VERIFY PROGRAM   CODE (det.)       program_verify.py (NEW) — the firewall
─────────────────── BAND 2: ML EXECUTES (zero LLM in selection) ─────────────────────
E1..E6 RECALL       ML/graph          program_exec.py (NEW) wrapping scope/ppr/recall_universe
COVERAGE LEDGER     CODE (det.)       coverage.py (NEW) — the measured guarantee
ADAPTIVE RE-QUERY   ML (+jury reuse)  bounded gap-fill loop (IRCoT + DeepSieve M_fail)
E7 SCORE            ML                score.py — cosine × DDE, query-time percentile floor
E8 JURY             AI (3B, keep)     jury.py — grounding-locked, + causal_role field
E9 REDUCE           CODE              reduce.py — 3-gate; structured-signal span exemption
E10 TELEMETRY       ML (det.)         events.py — survivor-INDEPENDENT + revenue + funnel fix
E11 CAUSAL-ORDER    CODE+graph        ccb.py (NEW) — timestamps + roles + score back-prop
E12 BOUND           graph             bound.py — PCST, tag bridges `connector`
─────────────────── BAND 3: AI CITES + REASONS ─────────────────────────────────────
S1 HYPOTHESIZE      AI (Medium)       investigate.py — reasons over the CAUSAL CHAIN
S2 DEBATE           AI (Medium)       debate.py — + coverage-gap input
S3 SYNTHESIZE       AI (Medium)       synthesize.py — grounding tags + quote-anchored cites
S4 GROUNDING GATE   ML (MiniCheck)    verifier.py — pack-premise + causal gate + abstain
R  REPORT           CODE (keep)       report/composer.py — de-hardcoded
```

The bands map 1:1 to the user's vision: **(1) AI plans · (2) ML executes deterministically ·
(3) AI cites + reasons + connects the causal chain to the root cause.**

---

### 4a. Band 1 — AI PLANS the path (dynamic, no hardcoding, checkable)

#### P1 — Integration-aware decompose

Keep `decompose.py` but feed it the P2 menu so sub-questions are integration-aware (C1 D1/D2),
each carrying a `lens ∈ {change, error, telemetry, voice, docs, any}` (DeepSieve routing). The
`lens` is the bridge that routes the telemetry sub-question to Stripe/Amplitude and the change
sub-question to GitHub **regardless of topic cosine** — closing G3's circular dependency at the
planning layer.

#### P2 — GROUND THE MENU (deterministic, the key idea borrowed from D1)

**Before** the LLM plans, the executor hands it the *real schema slice* (computed in ~20ms,
fully deterministic). This is what makes the plan grounded **by construction** — the LLM
*selects from a list of legal moves*, it cannot invent.

```python
def ground_the_menu(kg, query_emb, sub_question_embs) -> Menu:
    umbrellas = kg.topk_umbrellas(query_emb, k=9)          # all 9, each WITH:
    #   .member_count (e.g. 758), .integration_spread {github:51, slack:40, stripe:30, ...}
    hubs      = kg.topk_entities(query_emb, k=12)           # promo-code, v2.2.x, checkout_failed
    entity_types = kg.live_entity_types()                   # the 13 that EXIST (verified):
    #   product 98 · feature 95 · customer 90 · service 82 · incident 59 · metric 59 ·
    #   company 30 · file 20 · version 19 · person 19 · bug 13 · event 10 · commit 1
    edge_families = kg.available_edge_families()            # the 15 live: SHARED_ENTITY 13356,
    #   MENTIONS 4448, HAS_TOPIC 3444, REL_has_event 479, REL_has_version 409,
    #   REL_reported_by 397, REL_belongs_to 77, ... (REFERENCES/SIMILAR_TO/TEMPORAL_NEAR = 0)
    field_catalog = kg.field_catalog()                      # per (integration,stream): the
    #   structured_fields keys that actually occur (sampled once at KG load) — e.g.
    #   stripe·charges → {amount, status, failure_code, metadata.checkout_version, ...}
    return Menu(umbrellas, hubs, entity_types, edge_families, field_catalog)
```

This single step defeats the A1 root cause: the planner *sees* that the checkout umbrella has
758 members spanning github=51 / slack=40 / confluence=48 / stripe=30, and that each leaf holds
a fragment — so it enters the **umbrella**, never loses the cosine race to a dense-telemetry
leaf. It also surfaces the §3b limitation as *data* (the menu shows REFERENCES/SIMILAR_TO/
TEMPORAL_NEAR are unavailable), so the planner won't request a dead edge.

#### P3 — Compile the TraversalProgram (Mistral-Small, temp=0, seed=0, JSON, ~400 tok)

ONE typed JSON object — the AI↔ML contract. The LLM chooses umbrellas, integrations, entity
pivots, **relation paths** (edge-type sequences), **field predicates**, rankers, and stop/abstain
conditions — i.e. exactly the user's vision item 1 ("which umbrella/topic to enter, then which
integrations, then what to look for and which edge types to follow"). It emits **labels and
slugs only — never a node_id.**

This is the **merge of D1's lanes + D2's typed clauses + D3's coverage plan** into one schema:

```jsonc
{
  "intent": "incident",                                 // incident | impact | change | lookup
  "entry": {
    "umbrella": "Failed Checkout Validatepromocode",    // ONE umbrella (verified label)
    "topics":   [],                                     // optional leaf refinements
    "entity_pivots": ["promo-code", "v2.2.1", "checkout-service"], // cross-tool glue (verified)
    "rationale": "checkout-failure query; this umbrella spans 758 signals / 17 tools"
  },
  "clauses": [                                          // typed set-queries (D2) — the recall core
    { "id":"C1", "lens":"any",      "find":{"node_type":"signal"},
      "via":"MENTIONS->promo-code | MENTIONS->v2.2.1", "rank_by":"cosine",
      "k":120, "required":true },
    { "id":"C2", "lens":"change",   "find":{"node_type":"signal","integration":"github","stream":"commits"},
      "via":"MENTIONS->promo-code | SHARED_ENTITY*{2}",
      "where":[{"field":"commit.message","op":"contains","value":"promo"}],
      "rank_by":"cosine", "k":60, "required":true },
    { "id":"C3", "lens":"telemetry","find":{"node_type":"signal","integration":"stripe","stream":"charges"},
      "via":"SEED",
      "where":[{"field":"status","op":"eq","value":"failed"},
               {"field":"metadata.checkout_version","op":"contains","value":"2.2.1"}],
      "rank_by":"field_match", "k":80, "required":true },
    { "id":"C4", "lens":"voice",    "find":{"node_type":"signal","integration":"slack"},
      "via":"MENTIONS->promo-code | SHARED_ENTITY*{1}", "rank_by":"cosine",
      "k":40, "required":true },
    { "id":"C5", "lens":"any",      "find":{"node_type":"signal"},
      "via":"HAS_TOPIC->Failed Checkout Validatepromocode", "rank_by":"cosine",
      "k":200, "required":false }                       // topic-scope is now ONE clause, not the sole gate
  ],
  "recall_lenses": ["topic","entity","text","integration"],  // D3 breadth backstop (the U_* sets)
  "join":  { "connect":"pcst", "max_nodes":60 },
  "rank":  { "diversity":"per_integration_quota", "per_integration_min":2 }, // anti-monopoly (C2 D5)
  "stop":  { "min_integrations_covered":5, "min_grounded_survivors":8, "max_requery_rounds":2 },
  "abstain_if": "fewer than 2 grounded survivors after coverage fill"
}
```

The program is **declarative**: it says *what to look for and where*, never *which node_id*.
C1 alone reaches all 17 integrations (verified); C2 fixes G2 (39 commits); C3 fixes G3 (Stripe
by field, bypassing the coherence gate); C4 guarantees the dropped Slack source; C5 keeps the
topic scope as one clause among many. The `recall_lenses` are the D3 breadth backstop for
anything the typed clauses miss. **Determinism:** temp=0 + seed=0 + deterministic menu →
byte-stable program per (query, KG snapshot) — `planned_integrations`/`entity_pivots`/
`relation_paths` are a **hard determinism gate** (T1 §6.3).

#### P4 — VERIFY the program (deterministic firewall — GraphRunner/GCR)

Before any hop, validate every field against the menu; **drop or rewrite** illegal parts:

| Check | Action on fail |
|---|---|
| `umbrella`/`topics`/`entity_pivots` labels ∈ `kg_nodes.label` | drop the missing item; snap umbrella to nearest-cosine real one |
| each edge type in `via` ∈ the 15 live families | **drop the clause** if its core edge is dead (REFERENCES/SIMILAR_TO/TEMPORAL_NEAR → 0); else replace REFERENCES→SHARED_ENTITY |
| `entity_type` ∈ the 13 live types | drop the type filter (widen), log `unbound_entity_type` |
| `integration` ∈ 18 slugs (alias-resolved) | drop the filter, log |
| `field` path ∈ that (integration,stream)'s catalog | drop the predicate (don't silently match nothing), log `unbound_field` |
| `op`/`value` type-compatible with field | coerce (e.g. cents int) or drop |
| ≥1 `required` clause survives | else fall back to `default_program()` (umbrella-entry + entity-pivot MENTIONS + per-required-integration SEED + topic-scope = a **superset** of today, never worse) |

The verified program is stored on the result as `traversal_program` (T1 plan-execute-fidelity
metric reads it) **plus a verification report** — every dropped item becomes an honest
plan-time line ("the graph stores no causal links, so I cannot assert what *caused* X; I can
show correlation + temporal order"). **This is the anti-hallucination spine:** a clause
physically cannot select a node through an edge that doesn't exist or a field that isn't there.

---

### 4b. Band 2 — ML EXECUTES the traversal (zero LLM in the selection loop)

`program_exec.py` interprets the verified program as a pipeline of grounded **primitives**.
Every primitive is pure ML / graph code, deterministic, and stamps provenance
`(source_signal_id, clause_id, via, score, evidence_span)`. **No primitive can return a node
that isn't in `kg_nodes`.**

#### The executor primitive library (merge of D1 primitives + D2 clause operators + D3 lenses)

| # | Primitive | What it does (deterministic) | Reuses | Fixes |
|---|---|---|---|---|
| **E1** `TypedSetQuery` | Execute a clause's `via`: `MENTIONS->E` = ArcadeDB `SELECT expand(outV()) FROM kg_edges WHERE edge_type='MENTIONS' AND inV().label=E`; `<-MENTIONS`, `SHARED_ENTITY*{h≤2}` BFS, `REL_<pred>->`, `HAS_TOPIC->T` member expansion. Then cosine-rank within the returned set. **Recall-complete by construction for the clause.** | graph.py, recall_universe.py `_lens_entity` | G1,G2,G8 |
| **E2** `FieldPredicate` | Parse `structured_fields` JSON per row, evaluate `where` predicates (`eq/ne/contains/gt/lt/exists/in`). For `gt/lt` numeric (e.g. `amount>5000`) JSON-decode, not LIKE. | events.py field logic | G3 |
| **E3** `EntityPivot` | Direct one/two-hop neighbor pull from a named hub (a special-case of E1) — **bypasses the PPR hub-penalty** that crushes promo-code. Verified: promo-code → 39 GitHub commits + 24 Stripe charges + 27 Slack in one call. | graph.py neighbors | G2,G3 |
| **E4** `FindCommon` | Signals sharing BOTH named entities (`v2.2.1` AND `promo-code`) — GraphRunner `Find_Common_Nodes`; `kg_edges` intersection. | graph.py | G2 |
| **E5** `MultiLensRecall` | The D3 breadth backstop: union of **U_topic** (umbrella + all subtopics via SUBTOPIC_OF), **U_entity** (2-hop from pivots), **U_text** (global cosine-kNN ≥ floor — substitutes the 0 SIMILAR_TO edges), **U_integration** (top-k per `required` integration). The 5 lenses already in `recall_universe.py`, now **default**, not flag-off. | recall_universe.py | G1,G3,G8 |
| **E6** `PPRRank` | scipy-sparse Personalized PageRank (O2 REC-2, bit-identical fixed point) **as a RANKER over the gathered universe, not a gate**. Seeds = anchors + all candidates at weight 0.05 (HippoRAG-2 broad seed). **Query-aware edge weights** (CatRAG): multiply each anchor's outgoing edge weight by `cosine(query, neighbor_emb)` before PPR → counters the hub-penalty kill, dynamically. Admits only the program's `edge_path` per lane (RoG). | ppr.py | G2,G8 |
| **E7** `Score` | EmbeddingGemma cosine × **DDE hop-decay** from nearest pivot (SubgraphRAG): `score = cosine × 1/(1+hop·0.3)`. **Floor = query-time percentile** (top-60% of the pool), NOT a fixed 0.45 (C3 §10.1 — kills the domain-overfit floor). | score.py | G3 |
| **E8** `Jury` | The Ministral-3B grounding-locked swarm, **kept but repositioned as a GATE not a selector** (it grounds what E1–E6 found). 3 votes, verbatim-span lock, categorical stance. **+ `causal_role ∈ {origin, symptom, confounder, unknown}` + `timestamp_order`** added to the output schema (EoG; zero extra LLM calls — same vote, richer JSON). | jury.py | — |
| **E9** `Reduce` | `ml ≥ floor AND consensus ≥ 2/3 AND span_grounded` → survivors; dedup cosine ≥ 0.95. **Structured-signal exemption:** `field_match`-ranked clauses are grounded by their *field values*, exempt from the natural-language span gate (C3 §10.2 — the Stripe fix). Split survivors into `origin_pool` / `symptom_pool`. | reduce.py | G3 |
| **E10** `TelemetryPull` | **Survivor-INDEPENDENT** structured scan: for each `telemetry` lens integration, cosine-gate to query (≥0.40) then extract `want` fields directly. **No coherence-vs-survivor gate.** Reads `amount`(cents)→dollars, `status`, `metadata.checkout_version`. Tags rows `telemetry_direct` (measured, NLI-exempt). Funnel stages assigned **after** classifying error-vs-completion (`_FAIL_NAME` events never count as "Reached checkout"). | events.py | G3,G5,G7 |
| **E11** `CausalOrder (CCB)` | Derive timestamps (`kg.signal_timestamp()`, 95.6% coverage); assign roles by rule (§4b.2); **score back-propagation** from symptom seeds upstream over SHARED_ENTITY + REL_* + query-time temporal pairs → root-cause candidate + max-weight causal path. | NEW ccb.py | G4,G6 |
| **E12** `Bound (PCST)` | scipy/k-Dijkstra PCST to connect survivors; **tag Steiner-bridge nodes `connector`** (not evidence) so they never lead the narrative; per-component union for disconnected sources; causal-upstream prize bonus. | bound.py | G6 |

#### The execution loop (per program — ZERO LLM calls)

```
1. For each clause:  E1 TypedSetQuery (+ E2 FieldPredicate, E3 EntityPivot, E4 FindCommon) → clause set
2. E5 MultiLensRecall (the U_* breadth backstop)                                            → union
3. COVERAGE LEDGER (§4b.1) over the union                                                   → gaps
4. ADAPTIVE RE-QUERY loop (≤ stop.max_requery_rounds) to fill gaps                          → +candidates
5. E6 PPRRank over the gathered universe (ranker, not gate)
6. E7 Score (cosine × DDE, percentile floor) → quota-aware prefilter
7. E8 Jury → E9 Reduce                                                                      → survivors
8. E10 TelemetryPull (parallel, survivor-independent)                                       → telemetry facts
9. E11 CausalOrder + E12 Bound                                                              → evidence bundle
```

**Crucially, steps 1–9 contain ZERO LLM calls.** The program (an LLM artifact) is *data*; the
executor is pure ML/graph. This is the determinism boundary (O2 REC-7) and the **code-asserted
invariant** (T1 §5.1): `all(survivor.node_id in candidate_pool)` — no node enters survivors
that ML didn't select. This makes "the AI never picks a node" a *checkable property*, not a hope.

#### 4b.1 The Coverage Ledger — the explicit "did we drop a source?" guarantee (from D3)

The audit's deepest finding (A5: 96–98% leak; A1: 5 sources dropped silently) is that *the
current pipeline has no coverage self-check*. The ledger makes coverage a first-class,
deterministic, measured property (R5 §3 coverage signals + R5-T5 coverage-gap diagnostic):

```python
def coverage_ledger(program, candidates, survivors, kg) -> Ledger:
    surv_ints = {kg.integration_of(s) for s in survivors}
    return Ledger(
      integrations  = {i: count(candidates, i) for i in program.required_integrations},
      entity_pivots = {e: any(kg.mentions(s,e) for s in survivors) for e in program.entity_pivots},
      diversity_ok  = len(surv_ints) >= program.stop.min_integrations_covered,
      untopiced_admitted = count(U_text-only signals),
      gaps = [ ... required integration with 0 candidates / pivot uncovered / umbrella empty ... ])
```

This **replaces the count-based frontier trigger** (`FRONTIER_MIN_SURVIVORS=8`, which never
fires because sentry alone yields 8+ — C2 G2) with a **coverage-based trigger**: if a `required`
source or pivot is uncovered, expand *toward it specifically* (1-hop bounded), no matter how
many survivors already exist. The ledger is surfaced on the result (`result.coverage`) and fed
to S2 debate as a missing-data input.

> **Coverage guarantee (provable, the design's defining claim):** for any query whose evidence
> is graph-reachable, every `required` integration and every anchor entity has ≥1 candidate
> after the loop, OR the ledger explicitly records the gap as unrecoverable. Provable because
> (a) E5 U_entity reaches 17/18 integrations from one hub (verified), (b) E1/E5 U_integration
> guarantee a per-source seat by construction, (c) the ledger makes any residual gap *visible
> and reported* rather than silent. The system can no longer "drop 259 signals and not know it."

#### 4b.2 The adaptive re-query loop (IRCoT + DeepSieve M_fail)

If the ledger has gaps, fill them — evidence-driven, ≤2 rounds:
1. **Integration gap** → `kg.topk_signals(sq_vec, integration=X, k=12)`.
2. **Entity gap** → 1-hop SHARED_ENTITY/MENTIONS from the entity.
3. **IRCoT re-query (R5-T1):** take top survivors' **verbatim spans**, re-embed
   `sub_question + span` → another `topk_signals`. A Jira survivor mentioning "v2.2.1 promo
   validation refactor" steers the next recall toward GitHub commits — **dynamically, without
   hardcoding GitHub as a checkout integration.** The re-query string is always a real span
   from a verified survivor (grounding lock preserved) → zero hallucination.
4. **DeepSieve M_fail:** record `(sub_question, integration) → empty` so neither the loop nor
   the downstream agent re-pulls a genuinely empty source (kills the A4 flip-flop churn).

The IRCoT re-query consumes the jury output that would run anyway → **no new LLM calls.**

#### 4b.3 Building the causal chain → root cause (DERIVED, never stored — the hard part)

This is the heart of the user's vision item 3 and the **single biggest KG constraint**:
verified, the graph stores **zero causal edges** (`causes`/`caused_by`/`fixes`/`fixed_in`/
`blocks`/`depends_on` = 0). A RoG-style `[causes->affects]` relation path is *unexecutable* and
the verifier drops it. Per the CLAUDE.md §7 firewall, we must **not invent** one. Therefore the
causal chain is **assembled at query time** from two grounded signals only — **timestamp
precedence** and **node role** — and the LLM *labels* the chain it is handed (EoG separation,
CCB back-prop, temporal-causal consistency).

**Step 1 — derive timestamps.** `kg.signal_timestamp(sid)` (the existing per-integration
parser; verified to cover slack/zendesk/sentry/amplitude/confluence/github/stripe; jira via
nested `fields.created`). 95.6% coverage; un-dated nodes keep role but sit unordered. Never
use DB insertion order (it is not event order — R3 warning 1).

**Step 2 — assign causal role by deterministic rule** (replaces the hardcoded
`deploy_ints={github,gitlab,figma}` / `fail_ints` buckets in detective.py — C4/C5, generalizes
across domains, doesn't mis-bucket Figma):

| Role | Deterministic rule (grounded only) |
|---|---|
| `origin` | integration ∈ {github, gitlab} (or jira/linear work_item) AND mentions a `version` entity / commit-type AND earliest timestamp in the cluster (a *change* that precedes the symptoms) |
| `mechanism` | mentions an error/`bug` entity OR sentry/datadog signal describing the failure path |
| `symptom` | error/failure telemetry (amplitude/posthog/sentry) timestamped at/after origin |
| `impact` | stripe failed charges, zendesk/intercom customer tickets (user-visible cost) |
| `context` | docs/voice (confluence/notion/gdrive/figma/slack) — corroborating narrative |

**Step 3 — score back-propagation (CCB) + assemble.** Seed score=1 at `symptom`/`impact`
nodes; back-propagate upstream over SHARED_ENTITY + REL_* + **query-time temporal pairs**:
`Score(u) = Σ Score(v)·W(u,v)`. Top-scoring upstream node = root-cause candidate; max-weight
Dijkstra path from symptom to it = the **grounded causal chain**. Order =
`origin → mechanism → symptom → impact`, each required to **temporally precede** the next (the
one causal axiom we can check); precedence-violating steps demote to `context`. Adjacent stages
are linked by a **real grounded edge** (SHARED_ENTITY on the shared version/promo entity); if
none connects two stages, the chain records a **gap** rather than fabricating a link.

The result is a `CausalChain`: an ordered list of `(node, role, timestamp, connecting_edge,
evidence_span)` — every element grounded, the ordering derived, the *causal claim deferred to
the LLM* which must label it as a hypothesis. **This is "correlation stored, causation derived"
operationalized as a timestamp-ordered path.** It fixes G6 (the chain leads with the `origin`
role, never the chronologically-oldest *anything* or a Steiner bridge) and is the structural
fix for G4 (the LLM reasons over a coherent chain, not a flat bag — A3 FM-2).

---

### 4c. Band 3 — AI CITES + reasons each grounded step (LLM, grounded-only)

The LLM re-enters only now, handed the `CausalChain` + telemetry facts + coverage ledger. It
**cites and reasons each step**; it cannot introduce a node (asserted invariant).

#### S1 — Hypothesize over the CHAIN (Mistral-Medium)

Input is the *ordered, role-labeled chain*, not a flat survivor bag (R3 T1/T4 — the structural
fix for 23% entailment). The model labels each step's relationship and proposes the root cause
= the chain `origin`, with explicit `evidence_for` refs. It judges causality from the **derived
timeline** ("origin precedes symptom") — the one thing it may reason about, because precedence
is grounded. Per clause it sees the node text + its `via`, so it can **narrate the path it took**
("via the promo-code entity, 39 GitHub commits surfaced; the earliest mentioning a validation
refactor is…").

#### S2 — Debate (PM ⚔ Engineer) + coverage input

Keep the dual-lens review but feed it `result.coverage` (C4 gap 5): the Engineer lens is told
which `required` sources had 0 survivors, so confidence is honestly bounded when a key tool is
thin — not falsely confident over a partial picture.

#### S3 — Synthesize with grounding discipline (de-hardcoded)

Each narrative sentence carries a grounding tag (Self-RAG *prompting analogue*, deterministic):
`[GROUNDED:F3]` / `[INFERRED:F3,E2]` / `[CAUSAL:F3]` / `[UNVERIFIED]`. Post-processing:
`[UNVERIFIED]` → stripped to `missing_data`; `[CAUSAL]` → routed through the **causal-language
gate** (R4 #3, https://arxiv.org/abs/2506.00844) which rewrites unsupported "caused"→"correlates
with / preceded" and caps confidence at **medium** (CLAUDE.md §0d). Citations are
**quote-anchored** (ALCE/FRONT): `[F3:"exact substring"]`, substring-checked against node text
(reuse `jury.py:64-74`) — a phantom or wrong citation is impossible. **All checkout-domain
hardcodes removed** (§4 secondary disease): beat scoring becomes cosine × DDE + role, no
`"92%/61%"` bonuses, no `v2.2.1v` boilerplate, no logistics penalty list.

#### S4 — Grounding gate (the G4 fix — entailment 23% → 70%+)

Three changes, all from R4/A3:
1. **Model swap:** DeBERTa-MNLI → **MiniCheck** (claim-vs-document; 74.7% vs ~62%). DeBERTa
   stays for write-path triple NLI (correct there).
2. **Premise = the evidence PACK**, not a single 400-char node (A3 FM-1/FM-2): a multi-source
   synthesis claim is checked against the concatenated grounded clause-results, the unit it
   actually draws on. Raise `NLI_MAX_CHARS` 400 → ~800.
3. **Sufficiency / abstain gate** (GRACE): grounded survivors < `stop.min_grounded_survivors`
   AND no telemetry → honest "insufficient evidence" (no fabrication). **Telemetry-aggregate
   claims are NLI-exempt** — they are `telemetry_direct` measured facts, cited as such (the
   structural source of ~75% of the 23% — A3 FM-1).

**Three honest abstention exits** (the user's vision: "abstains when ungrounded"):
(1) **plan-time** — the verifier names what the schema can't express ("the graph stores no
causal links, so I cannot assert what *caused* X; I can show correlation + temporal order");
(2) **coverage** — a `required` clause with 0 grounded survivors after the relax pass → "I
checked {source} and found no grounded evidence"; (3) **sufficiency** — total grounded < floor
AND no telemetry → "insufficient evidence."

---

## 5. How each audited gap is fixed (gap → mechanism → expected metric)

| Gap | Audited root cause | THE_PLAN mechanism (band) | Expected metric (T1) |
|---|---|---|---|
| **G1** 5 sources / 259 signals dropped | 3-slot topic race + scope-locked frontier | P2 menu picks the **umbrella** (sees 758-member spread); E1 typed `MENTIONS` + E5 U_entity reach 17/18 (verified); `per_integration_quota`; **coverage ledger** force-fills any 0-survivor `required` source | Slack/Confluence/Figma/Notion/GDrive recall@100 ~0 → **≥0.15–0.20** each; integration diversity 3 → **≥5** |
| **G2** 3/51 GitHub commits | hub-penalty kill + 200-cap + commits in separate component + 0 weak edges | E3 EntityPivot pulls **39 commits from promo-code in one call** (bypasses hub-penalty); E4 FindCommon(v2.2.1,promo-code); E6 CatRAG edge-reweight + broad seeds; IRCoT re-query from the v2.2.1 span | GitHub recall@100 0.06 → **≥0.25** |
| **G3** No Stripe revenue ($2,202.63 hidden) | `_record()` never reads `amount`; coherence gate needs survivor neighbors | E10 **survivor-independent** TelemetryPull reads amount/status/version directly; C3 field-clause; `field_match` exempt from NL span gate | Stripe ≥1 charge in survivors; **exact derived revenue** ($2,202.63); event_scan non-None |
| **G4** 23% claim-entailment | single-node premise vs multi-source claim; wrong NLI model; causal-from-correlational | S4 **MiniCheck** + **pack-premise** + abstain; S1 reasons over the **CCB chain** not a bag; causal-language gate; telemetry NLI-exempt | CER 0.23 → **≥0.70**; root-cause entailment 0.21 → **≥0.50** |
| **G5** Non-monotonic funnel (104 > 50) | `_stage_for` substring-matches "Checkout Error" → checkout stage | E10 classifies error-vs-completion **before** funnel rollup; `_FAIL_NAME` events excluded from stages; monotonicity assert → degrade to bar | `reach ≥ add_to_cart ≥ purchase` holds (monotonic by construction) |
| **G6** Timeline leads with unrelated signal | Steiner bridges + pure-chronology order | E11 orders by **causal role** (origin-first); E12 tags bridges `connector` (never lead) | First narrative beat matches gold root-cause keywords (RCC) |
| **G7** Flip-flop pivot / counts | survivor-dependent coherence (non-deterministic); broken `\d%` regex; hardcoded bonuses | E10 survivor-independent (stable); executor is **bit-deterministic**; DeepSieve M_fail (no re-search churn); checkout-vocabulary-free | Determinism: `planned_integrations` exact, `integration_survivor_counts` consistent across runs |
| **G8** Overall under-reach (96–98% leak) | topic→PPR→frontier locks in series | the whole inversion: **gather** (typed clauses + U_* lenses) → **prove** (ledger) → **refill** (loop) → **THEN gate**; PPR demoted to ranker | Subgraph coverage ≥0.10 of umbrella; PPR mass per integration github/slack/confluence > 0 |

---

## 6. Coverage + grounding guarantees (how we PROVE it)

**Coverage (nothing relevant dropped) — three measured signals + a ledger:**
- **Signal A (entity audit):** every anchor entity has ≥1 survivor mentioning it; else
  mandatory 1-hop gap-fill (R5-T5).
- **Signal B (integration manifest):** every `required` integration has ≥1 candidate after the
  loop; else recorded as an explicit `coverage_gap` in the ledger.
- **Signal C (diversity):** ≥ `min_integrations_covered` distinct integrations in survivors.
- The **ledger** is pure code over deterministic inputs → exactly reproducible and **diffable
  across runs**. It is the falsifiable claim that replaces silent failure. *Verified basis:*
  E5 U_entity reaches 17/18 from one hub (live query), E1/U_integration guarantee a per-source
  seat by construction.

**Grounding (claims are entailed) — five locks, ordered by stage:**
1. **Plan firewall (P4):** a clause cannot select through a non-existent edge/field.
2. **ML-only selection invariant (E1–E12):** `all(survivor ∈ candidate_pool)` asserted under
   `TEST_MODE` — the AI provably never picks a node (T1 §5.1).
3. **Jury grounding lock (E8):** non-neutral stance requires a verbatim substring; else neutral
   (kept unchanged — it is the proven gate).
4. **MiniCheck vs pack-premise (S4):** each claim entailed by the concatenated evidence pack;
   `≥0.5` to flag entailed.
5. **Causal-language gate + quote-anchored citations (S3):** causal claims rewritten unless
   verbatim-entailed and capped at medium; every citation is a real substring.
- **Telemetry aggregates** are tagged `telemetry_direct` and cited as **measured** (NLI-exempt)
  — removing the structural ~75% of the false 23%.
- **Determinism** (T1 §6): the survivor set is reproducible per KG snapshot; LLM variance is
  confined to one type-checked plan call + final prose (allowed per §0d). `kg_fingerprint`
  distinguishes "KG was rebuilt" from "read-path bug."

---

## 7. KG limitations found (flagged only — we will NOT change the graph now)

All re-verified live. These bound how far the read-path redesign can go; they are
**write-path prerequisites for the *strongest* version**, not blockers for the core win.

| # | Limitation (verified) | Consequence | THE_PLAN workaround | If write-path later adds it |
|---|---|---|---|---|
| **K1** | **0 causal edges** (`causes`/`caused_by`/`fixes`/`fixed_in`/`blocks`/`depends_on`) | Cannot *traverse* a causal chain; "what caused X" is necessarily inferential | Causal chain **assembled** from timestamp + role + CCB (§4b.3); LLM labels, never asserts | Could traverse, not assemble — but causality must stay derived per §7 firewall |
| **K2** | **0 `REFERENCES` / `SIMILAR_TO` / `TEMPORAL_NEAR` edges** (§3b deferred) | No literal cross-refs, no semantic bridges, no stored temporal links | E5 U_text = query-time cosine-kNN (substitutes SIMILAR_TO); E11 derives temporal order from `structured_fields` | PPR-native bridges + directed BEFORE edges → causal chain graph-native, not derived; **highest-leverage write-path follow-up** |
| **K3** | **Version entity fragmentation:** `post-v2.2.1v` (deg 12) + `2.2.1v` (deg 1), no clean `v2.2.1` hub | Exactly why 3 commits surfaced (they reached only the low-degree variant) | Multi-entity pivots + U_text carry it | A one-shot write-path ER merge of version aliases = high-leverage |
| **K4** | **`commit` entity_type = 1 node, `version` = 19, `bug` = 13** | The change-history clause leans on `MENTIONS->promo-code` + integration filter, not a clean `entity_type:commit` | E1 typed clause by integration (works, verified 39 commits) | Richer commit/version entity extraction → target change-history by type |
| **K5** | **Structured signals reach topics only via shared-entity** (CLAUDE.md §13c); pure telemetry honestly untopiced (176 relevant untopiced — A5) | U_topic alone never covers Stripe/Amplitude | E5 U_entity + U_integration + E10 telemetry lane are **load-bearing**, not optional | A `NEAR_TOPIC` weak edge (rank-not-assert) would surface on-topic structured records |
| **K6** | **`structured_fields` is a JSON string, LIKE-matched** | numeric `gt/lt` needs JSON-decode per row | E2 JSON-decodes for numeric predicates (fine at 3,555) | flag for scale (O2): a typed field index |
| **K7** | **Jury `JURY_NODE_TEXT_MAX=1200`** truncates long Confluence/GitHub bodies | a grounding span past char 1200 is unquotable | read-path-fixable: raise the cap or window the span around the matched term | — |

The honest summary: **the architecture is fully buildable on the read path alone.** Of these,
**K2 (materialize §3b edges)** is the only one that would *enable* (not merely simplify)
graph-native causal traversal — and even then causality stays derived per the firewall.

---

## 8. Optimization (LLM budget, ML cost, caching, determinism)

The graph is small (4,263 nodes, 23,272 edges, ~13 MB vectors); every ML step runs in
milliseconds. **Latency is exclusively LLM calls + KG load** (O1, O2).

### 8.1 LLM-call budget — the redesign REDUCES calls

| Stage | Current | THE_PLAN | Saving |
|---|---|---|---|
| R0 route | LLM (small) | keep (heuristic primary, LLM fallback — O1 P3) | ~0.8s |
| R0.5 think | LLM (small) | **removed**; the verified plan + rationale is the planning surface (O1 P2) | ~1.0s |
| R1 decompose | LLM (small) | keep (+ lens tag) | — |
| R3.2/R3.5 advisory plan + prelim | 2 LLM (small) | **folded into ONE P3 compile call** (the plan subsumes both) | net reduction |
| **P3 compile program** | — | +1 LLM (small, ~400 tok, ~0.8s) — the *only* new planning call | — |
| R4–R7 traversal | 0 LLM | 0 LLM (executor is pure ML) + IRCoT reuses jury output | — |
| R5b jury | 432 async (3B) | same (the bounded, irreplaceable grounding gate) | — |
| R8.5 agent | up to 8 serial (Medium) | reduce to ~2 post-preflight (the under-reach is fixed upstream, not by more steps — O1 P7) | ~6s |
| R9 debate | LLM (Medium) | rule-based confidence default; LLM only on NLI/count disagreement (O1 P8) | ~2s |
| R8/R10 | LLM (Medium) | cap evidence pack 30→15, dossier 90k→50k chars (O1 P6/P9) | ~1s + tokens |

Net: **the planning band is one Small call replacing three; the agent and debate shrink; the
executor adds zero LLM.** Per-investigation cost stays ~$0.02 (O1 §2d); the bulk work is on the
cheap encoders + 3B jury, never an LLM-per-signal (CLAUDE.md §11 COST PRINCIPLE).

### 8.2 ML cost + caching (O2)

- **scipy-sparse PPR** (REC-2): 15× faster than networkx, **bit-identical** fixed point —
  determinism + scale. Build the CSR transition matrix once at KG load.
- **Wide recall** adds ~5–10ms (cosine over ~1,200 vectors); the ledger + loop add ~0 LLM cost.
- **Warm KG process** (REC-1): move `graph.load()` to a module-level singleton at server
  startup; stop the subprocess-per-query reload — saves 3.25s/query now, 50s at 100k.
- **Disk KG cache** (REC-4): `.npy`/`.npz`/joblib serialization → <1s cold start.
- **Per-investigation jury cache** (REC-6): dedup re-judging across re-query rounds.

### 8.3 Determinism boundary (O2 REC-7, T1 §6)

| Layer | Determinism |
|---|---|
| **AI plans** (P1, P3) | temp=0, seed=0, JSON, **schema-only output** → `planned_integrations`/`entity_pivots`/`relation_paths` are a HARD determinism gate; the P2 menu is fully deterministic |
| **ML executes** (E1–E12) | **fully deterministic** — scipy PPR power-iteration (bit-identical), numpy cosine, graph intersections, timestamp parse, role rules, CCB. Survivor set reproducible per (query, KG snapshot). The **coverage ledger** is a new deterministic anchor, diffable across runs |
| **AI cites** (S1–S4) | temp=0, seed=0; jury 3-vote majority absorbs 3B jitter; MiniCheck deterministic; root cause / confidence are functions of the *deterministic* chain structure → stable. Prose wording carries minor Mistral variance **by design** (§0d) — soft, not a gate |

**The residual variance is write-path** (§1.4 MPS dedup → different topic IDs across rebuilds);
a read on a fixed snapshot is fully reproducible. `kg_fingerprint` on every result distinguishes
the two.

---

## 9. Testing / eval plan (metrics + golden cases + regression)

Adopt T1 wholesale. The harness must verify three properties simultaneously: **recall gains**,
**grounding integrity**, **regression safety**.

### 9.1 Metric suite (the gates)

- **Recall:** integration-aware recall@50/@100 per integration; subgraph coverage; integration
  diversity; entity-anchor recall; PPR mass per integration.
- **Grounding:** Claim-Entailment Rate (MiniCheck, ≥0.70); citation precision (100%, hard);
  root-cause entailment (≥0.50); causal-language-ungated count (0, hard); span-grounding rate
  (≥0.95).
- **Root-cause accuracy:** RCC (mechanism+trigger+path); hypothesis ranking; ruled-out accuracy;
  causal-path faithfulness (change + error + customer + telemetry integration each present).
- **Architecture integrity (the defining gates):** **plan-vs-execute fidelity** (100% of
  planned integrations scored ≥1 candidate); **ML-only node selection**
  (`all(survivor ∈ ppr_pool)`, hard); agent hallucination rate (0%); traversal determinism.
- **Latency:** total ≤60s; per-stage breakdown logged to `result.latency_breakdown`.

### 9.2 Golden cases (T1 §2) — including anti-overfit

| TC | Query | Tests |
|---|---|---|
| TC-1 | "why are checkouts dropping?" | the canonical under-reach (G1–G3, G5–G8); gold integrations github/slack/confluence/sentry/stripe/zendesk/jira |
| TC-2 | "what recent deploy could have caused checkout failures?" | GitHub recall ≥0.25 (G2) |
| TC-3 | "who is impacted and how many users?" | Stripe revenue + telemetry (G3); event_scan non-None |
| **TC-4** | "why is print quality degrading?" | **anti-overfit** — different umbrella (DTF/glitter); no checkout vocab in the compiled program |
| **TC-5** | "are there shipping delays affecting customers?" | anti-contamination — root cause must NOT mention promo/v2.2 |
| TC-6 | "why is the coffee machine making that noise?" | off-domain → `chat` refusal, no survivors, no hypothesis |
| TC-7 | "show me Stripe charges that failed recently" | named-integration → `lookup`; no fabricated amounts |

### 9.3 Flag-gated A/B + regression (T1 §4)

All changes behind `TRAVERSAL_V2` (=0 byte-identical to today). Protocol: freeze baseline on
all 9 golden queries → enable V2 → hard regression gates (route/no_evidence/confidence must not
regress; `planned_integrations` must not lose an integration; `ppr_pool_size` ≥ baseline;
per-integration survivor counts ≥ 50% baseline) → recall+grounding metrics via new
`eval_metrics.py` → structural-invariant check under `TEST_MODE` → offline MiniCheck grounding
audit. Stage-level unit tests (no LLM) per ML component.

---

## 10. Phased build plan + risks + decisions-needed

### 10.1 Phased build (read-path only; every step flag-gated `TRAVERSAL_V2`, A/B per T1)

**Phase 0 — Foundation + baseline (no behavior change).**
- Capture the frozen baseline on all 9 golden queries (P0 of T1 — without it we cannot prove
  the frozen path didn't move).
- Build `schema_card.py` (P2 menu: live entity types, 15 edge families, field catalog) and the
  structural-invariant assertions under `TEST_MODE`. Pure observability.
- *Lowest risk, highest leverage for everything after.*

**Phase 1 — The recall win (the biggest, lowest-risk gain).**
- Turn the 5 `recall_universe.py` lenses ON as the **default gather step** (E5); add the
  **coverage ledger** (E with no LLM). Demote PPR to a ranker (E6, scipy-sparse + broad seeds +
  CatRAG edge-reweight). Add per-integration quota prefilter (E7).
- Expected: recall@K jumps immediately on TC-1/TC-2 (A1 F1+F2 + A5 F1+F3).

**Phase 2 — Typed program + verifier (the AI-plan band).**
- Build `traversal_program.py` (P1+P3) and `program_verify.py` (P4). Log the program to
  `result.traversal_program` but **still run Phase-1 traversal** first (pure observability of
  the plan), then wire the typed clauses (E1–E4) into the executor.
- Expected: G1/G2/G3 recall-completeness lands (the verified `MENTIONS`/field clauses).

**Phase 3 — Telemetry lane (surgical G3/G5/G7 win).**
- E10 survivor-independent TelemetryPull + revenue extraction + per-stage funnel classification.
- Expected: Stripe revenue produced; funnel monotonic; counts stable.

**Phase 4 — Causal chain (the root-cause band).**
- E8 causal-role jury field + E11 CausalOrder (timestamps + roles + CCB) + E12 bridge tagging.
- Expected: G6 fixed (origin-first); chain feeds S1.

**Phase 5 — Grounding (the G4 win).**
- S4 MiniCheck + pack-premise + abstain; S3 grounding tags + causal gate + quote-anchored
  citations; strip checkout hardcodes from detective.py as each stage migrates.
- Expected: CER 23% → ≥70%; confidence stable.

**Phase 6 — Adaptive loop + agent slim-down + anti-overfit gate.**
- IRCoT re-query + DeepSieve M_fail (the loop); reduce agent steps; rule-based debate confidence.
- TC-4 (print) + TC-5 (shipping) must pass with no checkout vocabulary in the compiled program.

**Phase 7 (optional, after read-path lands) — performance.**
- Warm KG process (O2 REC-1), disk cache (REC-4), jury dedup cache (REC-6).

### 10.2 Risks

| Risk | Mitigation |
|---|---|
| Wide recall reintroduces noise | It cannot create a wrong *answer* — the 3 downstream gates (cosine floor, jury 2/3 consensus, verbatim span) + MiniCheck still decide survivors. Coverage-first changes only *what the gates see* (A1 §7 confirms additive-only). |
| Planner mis-prioritizes (wrong umbrella/pivot) | The verifier tolerates it (executor gathers a superset via U_* lenses + default_program fallback); the program is a *superset* of today, never worse. |
| Per-integration quota grows the jury pool (144→~250) → +~3s | Offset by O1 cuts (remove think, slim agent/debate, scipy PPR). Net ≤60s. |
| Causal chain over-claims without §3b edges | Causality is **derived + capped at medium** + causal-language gate + NLI on the root-cause sentence. Confidence is a function of the deterministic chain, not LLM mood (kills G7). |
| MiniCheck not yet load-tested on MPS | Load-test before committing (like EmbeddingGemma was) — T1 unit test `test_minicheck_entailment` on 10 hand-crafted pairs first. DeBERTa stays as fallback. |
| Determinism drift in the plan | temp=0 + seed=0 + constrained-enum output; T1 §6.3 hard-fails if `planned_integrations` varies; tighten the schema if it does. |

### 10.3 Decisions needed from the user (TOP 3)

1. **§3b weak edges (K2) — write-path or not?** THE_PLAN works fully on the read path
   (query-time temporal derivation + cosine-kNN). But materializing `SIMILAR_TO` /
   `TEMPORAL_NEAR` / `REFERENCES` (+ a version-alias ER merge, K3) is the *only* change that
   would make the causal chain **graph-native** instead of derived, and would let PPR/PCST
   bridge separate components directly. It touches the FROZEN write path. **Decision: keep the
   graph frozen and derive at query time (recommended for now), or schedule a one-shot
   write-path edge-materialization as a follow-up?**

2. **MiniCheck adoption + which variant.** Swapping DeBERTa-MNLI → MiniCheck is the single
   highest-leverage grounding fix (23% → 70%+), but MiniCheck is **not cached** and must be
   load-tested on MPS (FT5 770M, or Bespoke-7B for the root-cause sentence only). **Decision:
   approve MiniCheck (load-test first, DeBERTa as fallback), or stay on DeBERTa with the
   pack-premise + telemetry-exempt + atomic-decomposition fixes alone (smaller gain)?**

3. **Latency vs depth budget.** The redesign can run *lean* (one plan call, slimmed agent,
   rule-based debate → ~24s, O1) or *deep* (full agent ReAct, full debate, IRCoT loop → ~45–60s).
   Both fit the ≤60s SLA. **Decision: optimize for speed (lean) or for maximum coverage/depth
   per investigation?** (Recommendation: lean by default, deep behind a "thorough" flag.)

---

## 11. Why this merged design beats each proposal alone

| Proposal | Standout strength (kept) | Limitation alone (fixed by the merge) |
|---|---|---|
| **D1 agentic-planner** | "Ground-the-menu" (the LLM selects from real options) + executor-primitive framing + causal-role derivation | Its executor still leans on PPR/quota-seed; recall is *probabilistic*, not complete. **Merge adopts D2's typed set-queries as the recall core.** |
| **D2 neuro-symbolic typed-path** | The typed `MENTIONS`/field clause is **recall-complete by construction** (verified 17/18) + the verifier is the cleanest firewall | No explicit coverage proof; assumes the LLM's clauses cover everything. **Merge adds D3's coverage ledger + U_* lenses as the breadth backstop.** |
| **D3 coverage-first** | The **coverage ledger** is the only *measured, falsifiable* "nothing dropped" guarantee + the multi-lens gather | Gathers wide but enters via cosine/lenses, not a *typed selection* — less precise per-query than a compiled program. **Merge seeds the lenses from D2's typed program + D1's grounded menu.** |

**The synthesis:** a **typed program** (D2) the AI **selects from a grounded menu** (D1),
executed by **primitives that include the recall lenses** (D3) and **proven by a coverage
ledger** (D3), with **causality derived via role + timestamp + CCB** (D1 + D3 + R3) and
**grounding via MiniCheck + abstain** (R4 + all three). Recall-complete *and* proven *and*
checkable *and* honest — the strongest of all three on every axis.

---

*THE_PLAN, synthesized 2026-06-06. Grounded in 00_pipeline_map.md, research R1–R5, codebase
C1–C5, audit A1–A5, optimize O1–O2, testing T1, designs D1–D3, and live read-only `atmos_kg`
verification (promo-code MENTIONS = 575 edges / 17 integrations; Stripe charges carry
amount/status/checkout_version; 24 v2.2.1 charges / 17 failed / $2,202.63; REFERENCES/SIMILAR_TO/
TEMPORAL_NEAR = 0). No code, graph, or pipeline was modified.*
