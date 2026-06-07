# D2 — Neuro-Symbolic Typed-Path Program (Lens B)

**Design agent:** D2-neuro-symbolic-path
**Date:** 2026-06-06
**Lens:** The LLM **compiles the query into a typed, declarative traversal PROGRAM** over the
graph schema (relation paths / SQL-MATCH-like patterns, à la RoG relation paths +
GraphRunner plan-verify-execute + GCR path-faithfulness). A symbolic + ML engine executes
the program **deterministically and verifiably**; the LLM only **narrates + cites** the
grounded result. Read/research only — no code changed, no graph touched.

---

## 0. The one-paragraph idea

Today the AI's "plan" (route, sub-questions, prelim hypotheses, integration plan) is
**advisory text that never touches traversal** — PPR runs blindly from cosine anchors inside a
3-topic scope, and every audited gap (G1–G8) traces to that disconnect (C1 §7, C5 GAP-C5-6).
**The fix is to make the plan an executable artifact.** The LLM compiles the query into a small
**Typed Path Program (TPP)** — a JSON list of typed clauses written *only* in the graph's real
vocabulary (entity-types, edge-types, integrations, structured-field predicates). A
**deterministic Verifier** rejects any clause that names a node/edge/field the schema does not
contain (the hallucination firewall — a clause cannot reference what does not exist). A
deterministic **Executor** runs each surviving clause as an ArcadeDB `MATCH`/`SELECT` over real
edges + an ML ranker (EmbeddingGemma cosine / scipy-PPR / PCST), producing **node sets with full
provenance and zero LLM node-selection**. The LLM then writes the narrative **constrained to cite
only what the program returned**, with a span-grounding + MiniCheck gate. The graph already
organizes the data; the TPP is the missing "where to find what," and it is verifiable because it
is typed.

---

## 1. Why a typed-path PROGRAM is the right lens for this graph (decision-grounded)

The research converges on three families that fit this lens: **RoG relation-paths**
(R1 S3 — LLM emits ordered edge-type sequences, ML walks them), **GraphRunner plan→verify→execute**
(R1 S8 — full plan in one inference, validated against schema *before* execution, executed
deterministically), and **GCR KG-faithfulness** (R1 S2 — every generated path must exist in the
KG; the navigator and synthesizer are separate models). All three independently solve the same
problem this codebase has: *the LLM should choose the SHAPE of the traversal, never the
node_ids.* The audit's central diagnosis is identical — "the AI currently does planning at R0/R1/R3.5
but none of these decisions feed back into the graph traversal" (C1 §7).

The decisive evidence that a typed pattern is the correct primitive (not PPR-tuning) is what one
declarative clause already returns on the live graph — I verified it directly:

| Declarative clause (typed pattern) | What the graph returns in ONE query (verified 2026-06-06) |
|---|---|
| `signals MENTIONS entity[label="promo-code"]` | **18/18 integrations**: mixpanel 62, amplitude 62, gitlab 54, posthog 46, confluence 45, linear 40, **github 39**, gdrive 37, zendesk 37, **slack 27**, intercom 26, **stripe 24**, sentry 21, teams 19, figma 17, datadog 17, jira 2 |
| `signals[integration="github"] MENTIONS entity[label="promo-code"]` | **39 GitHub commits** (audit: only 3/51 surfaced via PPR — G2) |
| `signals[integration="stripe", stream="charges"]` filter `metadata.checkout_version ~ v2.2.1` | full charge rows incl. `amount`, `failure_code`, `status` (audit: $0 revenue produced — G3) |

The under-reach is **not** a recall-tuning problem; it is that PPR-from-cosine-anchors with a
hub-penalty (promo-code degree 575 → edge weight 0.095, A5 Drop-3) plus a 200-node global cap
(C2 §6) plus a 3-topic scope (A1 Gate-1) systematically starves these nodes — while a typed
`MENTIONS` pattern walks straight to them. The neuro-symbolic program **replaces the lossy
ranker-only path with an exact set query, then ranks inside that set.** That is the structural
win this lens gives that pure-PPR redesigns (D-other lenses) cannot match: it is *recall-complete
by construction* for any pattern the LLM compiles, because the pattern is a real graph query, not
a probability wave.

**What this lens deliberately keeps from the existing system** (all proven, per O2 §3 determinism
table): EmbeddingGemma cosine scoring, scipy/networkx-PPR as *one* of the executor's operators,
PCST for connectivity, the Ministral-3B span-grounding jury as a *post-execution* grounding gate,
DeBERTa/MiniCheck NLI. The LLM stays at temp=0 + fixed seed everywhere. Nothing here requires
fine-tuning (GCR's full KG-Trie does; we approximate it with typed-schema-prompting +
deterministic verification, exactly as R1 S2 recommends for our setting).

---

## 2. The graph as a typed schema the program binds to (the "type system")

The program is *typed* against the **actual** schema I measured on `atmos_kg`, not the spec's
aspirational vocabulary. This distinction is the heart of the design — the type system is the
firewall.

### 2a. Node types (verified counts)
`signal` (3,555) · `entity` (595) · `topic` (104) · `umbrella` (9).

### 2b. Entity types — the 13 that EXIST (verified)
`product` 98 · `feature` 95 · `customer` 90 · `service` 82 · `incident` 59 · `metric` 59 ·
`company` 30 · `file` 20 · `version` 19 · `person` 19 · `bug` 13 · `event` 10 · `commit` 1.
(The spec lists 18 entity types in §13b; only these 13 are materialized. The verifier knows the
13, not the 18.)

### 2c. Edge types — what the program may traverse (verified, with executor admission)

| Edge type | Count | Direction semantics | TPP-traversable? | Notes |
|---|---|---|---|---|
| `SHARED_ENTITY` | 13,356 | signal↔signal (symmetric) | YES (hard) | cross-integration glue, trust 0.9 |
| `MENTIONS` | 4,448 | signal→entity | YES (hard) | the cross-tool pivot; trust 0.7 |
| `HAS_TOPIC` | 3,444 | signal→topic | YES (navigational) | scope entry, not relevance |
| `ENTITY_TOPIC` | 481 | entity→topic | YES (navigational) | |
| `REL_has_event` | 479 | entity→entity | YES | predicate `has_event` |
| `REL_has_version` | 409 | entity→entity | YES | predicate `has_version` |
| `REL_reported_by` | 397 | entity→entity | YES | predicate `reported_by` |
| `REL_belongs_to` | 77 | entity→entity | YES | |
| `SUBTOPIC_OF` | 67 | topic→umbrella | YES (navigational) | |
| `REL_owns` | 48 | entity→entity | YES | |
| `REL_assigned_to` | 44 | entity→entity | YES | |
| `REL_relates_to` | 10 | entity→entity | YES | |
| `REL_affects` | 5 | entity→entity | YES | weak signal |
| `REL_impacts` | 4 | entity→entity | YES | weak signal |
| `REL_part_of` | 3 | entity→entity | YES | weak signal |
| `REFERENCES` | **0** | — | **NO — does not exist** | §3b deferred, never written |
| `SIMILAR_TO` | **0** | — | **NO — does not exist** | §3b deferred, never written |
| `TEMPORAL_NEAR` | **0** | — | **NO — does not exist** | §3b deferred, never written |

### 2d. The structured-field predicate layer (query-time, the "virtual edges")

The richest causal/financial filters are **not edges** — they live inside `structured_fields`
(a JSON *string*; LIKE-match it). The program treats these as **typed field-predicates** the
executor evaluates by parsing the JSON at query time (the spec's P2 "derive, never store"). I
verified the shapes:

| Integration·stream | Field-predicates the TPP can bind (verified) |
|---|---|
| `stripe·charges` | `amount` (cents int), `amount_captured`, `amount_refunded`, `currency`, `status`∈{succeeded,failed,…}, `failure_code`, `failure_message`, `metadata.checkout_version`, `metadata.promo_code`, `created` (unix ts) |
| `github·commits` | `commit.message`, `committed_date` (ISO ts), `author.login`, `stats.{additions,deletions,total}` |
| `amplitude/mixpanel/posthog·events` | event-name keys, actor keys, version keys, status/error keys (events.py `_*_KEYS` lists) |

This layer is how the program reaches Stripe revenue and GitHub change-history **without any new
edge** — it queries the field directly. It is the answer to the KG limitation in §10.

---

## 3. The Typed Path Program (TPP) — grammar

A TPP is a JSON object the LLM emits in **one** Mistral-Small call (GraphRunner single-inference
plan, R1 S8). It is a *declarative* program: clauses describe *what to find*, the executor
decides *how*. Grammar (BNF-ish):

```
TPP            := { "intent": INTENT, "entry": ENTRY, "clauses": [CLAUSE...],
                    "join": JOIN, "rank": RANK }

INTENT         := "incident" | "impact" | "change" | "lookup" | "lookup_only"
                  # drives report archetype + which executor defaults apply

ENTRY          := { "umbrellas":   [TOPIC_REF...],     # navigational scope (HAS_TOPIC/SUBTOPIC_OF)
                    "topics":       [TOPIC_REF...],
                    "entity_pivots":[ENTITY_REF...],    # the cross-tool glue, e.g. promo-code, v2.2.1
                    "integrations": [INTEGRATION...] }  # explicit source set

CLAUSE         := { "id": "C1",
                    "find": NODE_PATTERN,               # the typed target set
                    "via":  PATH_EXPR,                  # how to reach it (relation path)
                    "where":[FIELD_PRED...],            # structured_fields predicates
                    "rank_by": RANKER,                  # which ML operator scores the set
                    "k": INT,                           # cap for THIS clause (not global)
                    "required": BOOL }                  # coverage contract (see §6)

NODE_PATTERN   := { "node_type": "signal"|"entity",
                    "entity_type": ENTITY_TYPE?,        # only the 13 that exist
                    "integration": INTEGRATION?,
                    "stream": STREAM? }

PATH_EXPR      := SEED                                   # cosine kNN entry, no walk
                | "MENTIONS->" ENTITY_REF               # signals mentioning an entity
                | "<-MENTIONS" NODE_PATTERN             # entities mentioned by signals
                | "SHARED_ENTITY*" {1,2}                # symmetric signal walk, bounded hops
                | "REL_" PREDICATE "->"                 # only the 7 REL_ predicates that exist
                | "HAS_TOPIC->" TOPIC_REF
                | PATH_EXPR "|" PATH_EXPR               # disjunction (union of two relation paths)

FIELD_PRED     := { "field": DOTTED_PATH,               # e.g. "metadata.checkout_version"
                    "op": "eq"|"ne"|"contains"|"gt"|"lt"|"exists"|"in",
                    "value": SCALAR | [SCALAR...] }

RANKER         := "cosine"                               # EmbeddingGemma(query, node) — default
                | "ppr"                                  # scipy/networkx PPR seeded by this clause's set
                | "field_match"                          # structured signals: rank by # field preds matched
                | "recency"                              # by derived timestamp
                | "degree_in_set"                        # SubgraphRAG DDE-style hop proximity (R2 T6)

JOIN           := { "connect": "pcst" | "none",          # PCST stitches the union into a subgraph
                    "max_nodes": INT }                    # replaces SUBGRAPH_MAX_NODES per-query

RANK           := { "diversity": "per_integration_quota" | "global",
                    "per_integration_min": INT }          # the anti-monopoly fix (C2 D5)
```

### 3a. A worked TPP for "why are checkouts dropping?"

The LLM compiles (schema + query + sub-questions in context). Note every token is bindable:

```json
{
  "intent": "incident",
  "entry": {
    "umbrellas": ["Failed Checkout Validatepromocode"],
    "topics": [],
    "entity_pivots": ["promo-code", "v2.2.1", "checkout_failed"],
    "integrations": []
  },
  "clauses": [
    { "id":"C1", "find":{"node_type":"signal"},
      "via":"MENTIONS->promo-code | MENTIONS->v2.2.1",
      "rank_by":"cosine", "k":120, "required":true },

    { "id":"C2", "find":{"node_type":"signal","integration":"github","stream":"commits"},
      "via":"MENTIONS->promo-code | SHARED_ENTITY*{2}",
      "where":[{"field":"commit.message","op":"contains","value":"promo"}],
      "rank_by":"cosine", "k":60, "required":true },

    { "id":"C3", "find":{"node_type":"signal","integration":"stripe","stream":"charges"},
      "via":"SEED",
      "where":[{"field":"status","op":"eq","value":"failed"},
               {"field":"metadata.checkout_version","op":"contains","value":"2.2.1"}],
      "rank_by":"field_match", "k":80, "required":true },

    { "id":"C4", "find":{"node_type":"signal"},
      "via":"HAS_TOPIC->Failed Checkout Validatepromocode",
      "rank_by":"cosine", "k":200, "required":false },

    { "id":"C5", "find":{"node_type":"signal","integration":"slack"},
      "via":"MENTIONS->promo-code | SHARED_ENTITY*{1}",
      "rank_by":"cosine", "k":40, "required":true }
  ],
  "join": { "connect":"pcst", "max_nodes":60 },
  "rank": { "diversity":"per_integration_quota", "per_integration_min":2 }
}
```

C1 alone surfaces all 18 integrations (verified §1); C2 fixes G2 (the 39 GitHub commits); C3
fixes G3 (Stripe charges by field, bypassing the coherence gate entirely); C4 is the topic-scope
fallback (kept, but now *one clause among many*, not the sole gate); C5 explicitly guarantees the
dropped Slack source (G1). The whole program is one Mistral-Small call (~350 output tokens).

---

## 4. Stage-by-stage architecture (LLM-plans → ML-executes → AI-cites)

The redesigned pipeline collapses the current R0–R12 into **five typed phases**. Mapping to the
existing modules is given so this is buildable, not greenfield.

```
P0  ROUTE            (AI, keep)          router.py  — unchanged classifier
P1  COMPILE TPP      (AI, NEW)           traversal_program.py  — replaces R0.5/R1/R3.2/R3.5 planning text
P2  VERIFY TPP       (CODE, NEW)         program_verify.py     — the firewall
P3  EXECUTE TPP      (ML/CODE, NEW)      program_exec.py       — wraps scope/ppr/score/events/bound
P4  GROUND           (ML+AI, reshaped)   jury.py + reduce.py + nli  — span lock + MiniCheck on the executed set
P5  NARRATE + CITE   (AI, constrained)   investigate.py/synthesize.py — cite-only-what-was-returned
```

### P0 — Route (AI, keep as-is)
`router.py::route()` unchanged (Mistral-Small temp=0 seed=0 + heuristic safeguards). `chat`/`lookup`
short-circuit exactly as today. `investigation` and a new `lookup`-with-filters route both proceed
to P1 (lookup compiles a TPP with `intent:"lookup_only"` — a single SEED/field clause, no PCST).

### P1 — Compile the TPP (AI, the ONLY place the LLM plans the path)

**Module:** new `brain/read/traversal_program.py::compile_program()`.
**Model:** `mistral-small-2506`, temp=0, seed=0, JSON mode, ~400 output tokens.
**Input (the schema-prompt — this is what makes it bindable):**
- query + sub-questions (sub-questions still come from `decompose.py`, kept).
- **The live schema card** (built deterministically at KG load, refreshed per snapshot):
  the 13 entity types with counts, the 15 real edge types, the 18 integrations + their streams,
  and a **field-predicate catalog** per (integration, stream) listing the structured_fields keys
  that actually occur (derived by sampling `structured_fields` at load — cheap, ~1 pass).
- **A topic/umbrella menu**: the 9 umbrella labels + their member-count + integration spread
  (so the LLM enters the *umbrella* that covers 758 signals across 17 tools, not a leaf topic that
  covers 131 — directly killing A1 Gate-1).
- **The top entity_pivots by cosine to the query** (computed by ML *before* the LLM call, so the
  LLM picks pivots from a real list, never invents one).

**Output:** the TPP JSON (§3). The LLM chooses umbrellas, integrations, entity pivots, relation
paths, field predicates, rankers — i.e. *the full vision item (1): "decides which umbrella/topic
to enter, then which integrations, then what to look for and which edge types to follow."*

**Why this is hallucination-resistant even before the verifier:** the LLM is shown the menu and
asked to *select*, RoG-style, from real edge-type names and real entity labels — it operates on
schema vocabulary, never node_ids (R1 S1/S3 core principle). Determinism: temp=0 + seed=0 → the
TPP is byte-stable per (query, schema card), the determinism requirement T1 §6.3 demands.

**Fallback:** if JSON is unparseable, a deterministic `default_program()` emits a 4-clause TPP
(umbrella-entry + entity-pivot MENTIONS + per-integration SEED for the integration_plan top-5 +
topic-scope), so the system degrades to a *superset* of today's behavior, never worse.

### P2 — Verify the TPP (deterministic CODE, the firewall)

**Module:** new `brain/read/program_verify.py::verify(tpp, schema)`. **Zero LLM, zero ML.**
This is GCR's "every path must exist in the KG" (R1 S2) made into a cheap precondition. For each
clause it checks against the schema card and **rewrites or drops** illegal parts:

| Check | Action on failure |
|---|---|
| `entity_type` ∈ the 13 real types | drop the type filter (widen), log `unbound_entity_type` |
| every edge type in `via` ∈ the 15 real types | **drop the clause** if its core edge is dead (e.g. a clause that asks for `REFERENCES` or `TEMPORAL_NEAR` is removed — they have 0 edges) and log `dead_edge_requested` |
| `integration` ∈ the 18 slugs (alias-resolved) | drop filter, log |
| `entity_pivots` labels exist in `kg_nodes` | drop the missing pivot (keep the rest), log `unbound_pivot` |
| `umbrellas`/`topics` labels exist | drop the missing one, log |
| `field` path occurs in that (integration,stream)'s field catalog | drop the predicate (don't silently match nothing), log `unbound_field` |
| `op`/`value` type-compatible with field type | coerce or drop |
| at least 1 `required` clause survives | else fall back to `default_program()` |

The verifier returns a **CleanTPP + a verification report** (the dropped items become an honest
"I could not check X because the graph has no Y" line surfaced in the answer — see §7 abstention).
This is where the "what today's graph may not expose" problem is *caught at plan time*, not
discovered as a silent empty result downstream (the current failure mode, C5 finance dead code).

**This single stage is the anti-hallucination spine of the whole lens:** a clause physically
cannot select a node through an edge that doesn't exist or filter on a field that isn't there.
There is no path to a confident-wrong traversal because the traversal is type-checked.

### P3 — Execute the TPP (ML + deterministic CODE, zero LLM, zero node-hallucination)

**Module:** new `brain/read/program_exec.py::execute(clean_tpp, kg)`. Each clause is compiled to a
concrete operation; **every node it returns carries `(source_signal_id, clause_id, via, score)`
provenance**. The executor reuses the proven ML primitives:

| `via` / `rank_by` | Executor operation (deterministic) | Reuses |
|---|---|---|
| `SEED` + `cosine` | `kg.topk_signals(qvec, restrict=clause filter, k)` | score.py / graph.py |
| `MENTIONS->E` | ArcadeDB `SELECT expand(outV()) FROM kg_edges WHERE edge_type='MENTIONS' AND inV().label=E` then cosine-rank | verified §1 works |
| `<-MENTIONS` | `SELECT expand(inV()) ... outV() in set` | graph.py neighbors |
| `SHARED_ENTITY*{h}` | bounded BFS h hops over SHARED_ENTITY (h≤2), the `_lens_entity` logic already in recall_universe.py | recall_universe.py |
| `REL_<pred>->` | `SELECT ... WHERE edge_type='REL_<pred>'` (only the 7 live preds pass verify) | graph.py |
| `HAS_TOPIC->T` | member-list expansion (umbrella → all subtopics) | scope.py members |
| `where` field preds | parse `structured_fields` JSON, evaluate predicate | events.py field logic |
| `rank_by:ppr` | scipy-sparse PPR seeded by *this clause's* node set (O2 REC-2) | ppr.py |
| `rank_by:field_match` | score = (# field preds satisfied)/(# preds) — for structured signals | NEW, trivial |
| `rank_by:degree_in_set` | SubgraphRAG-DDE: hop distance from entry pivots inside the union (R2 T6) | NEW, cheap BFS |

**The union + diversity step (fixes G1/G8 monopoly, C2 D5):** the executor unions all clause
results, then applies `rank.diversity`. With `per_integration_quota`, it reserves
`per_integration_min` (default 2) slots for *each integration that any clause returned ≥1 node
for*, before filling the rest globally. This is the structural cure for "sentry+mixpanel+amplitude
crowd out the 200 PPR slots" (C2 §6 G1) — replaced by an *explicit set query per source*, not a
single global probability cap.

**PCST connect (`join.connect:"pcst"`):** the union is bounded into a connected subgraph by the
existing PCST (bound.py), but with **two audit fixes baked in**: (i) Steiner bridge nodes are
**tagged `bridge:true`** and excluded from the timeline + mandatory anchors (fixes G6 / A4 D2);
(ii) per-component PCST + union for disconnected sources, so Stripe/GitHub fragments aren't
dropped just because they're in a separate component (C2 T4 / A4).

**Determinism (O2 §3, T1 §6.1):** every operator here is numpy / scipy / SQL with fixed ordering →
the executed node set is **bit-reproducible** for a given (CleanTPP, KG snapshot). The only LLM in
P0–P3 is the one P1 compile call (temp=0 seed=0). This realizes vision item (2): *"ML executes the
traversal deterministically so the actual node + edge selection has zero hallucination."*

### P4 — Ground the executed set (ML span-lock + AI jury as a GATE, not a selector)

The Ministral-3B jury is **kept but repositioned**: it no longer *finds* nodes (the TPP did
that) — it *grounds* them. Each candidate from P3 gets the existing 3-vote span-grounding jury
(jury.py): `relevant` + verbatim `evidence_span` (the grounding lock). Reduce gate
(`ml≥floor AND consensus≥2/3 AND span`) is kept, **but the floor becomes per-clause / per-route**
(structured `field_match` clauses are exempt from the natural-language span gate — they are
grounded by their *field values*, the C3 §11 fix for Stripe). This closes the G3/structured-signal
over-pruning the audit found (C3 §8.2).

**Coverage contract enforcement (NEW, fixes the silent-drop problem):** for every `required:true`
clause that returned ≥1 candidate but 0 grounded survivors, the executor does **one** bounded
re-rank pass (relax the cosine floor to 0.40 for that clause's set only) before declaring the
source "checked, no grounded evidence." This is the IRCoT/coverage-audit idea (R5 T5) but
*driven by the typed contract*, not a count threshold — the frontier never "fails to fire" because
sentry alone hit 8 survivors (the C2 G2 bug), because the trigger is *per required clause*, not
global survivor count.

### P5 — Narrate + cite, constrained to the executed set (AI, the "reason each step" half)

**Module:** `investigate.py` (hypotheses) + `synthesize.py` (narrative), reshaped so the LLM is
**physically unable to cite outside the program's output.** The evidence pack is built only from
grounded survivors + their clause provenance. The synthesis prompt receives, per clause, the
node's text + its `via` (so the model can *narrate the path it took*: "via the promo-code entity I
found 39 GitHub commits…"). Realizes vision item (3): *"AI then cites + reasons each step of the
grounded result, and connects the causal chain to the root cause."*

Grounding fixes from R4 are applied here exactly as that doc specs (they are lens-agnostic and
already prioritized): MiniCheck-FT5 replaces DeBERTa-MNLI (R4 #1), causal-assertion gate rewrites
unentailed "caused"→"correlates with" (R4 #3), evidence-sufficiency abstention (R4 #4), atomic
decomposition + quote-anchored citations (R4 #2/#8). The 23%-entailment root cause (A3: multi-
signal claim vs single-signal premise) is fixed by checking each claim against the **concatenated
clause-result text**, not one node (A3 FM-1 fix), because the TPP already groups evidence by clause.

---

## 5. How the causal chain → root cause is built (the hard part, honestly)

This lens must be candid about a hard KG limitation and design *around* it rather than fabricate.

**The blunt fact (verified):** the predicates that would let a path-program *walk a stored causal
chain* — `causes`, `caused_by`, `fixes`, `fixed_in`, `blocks`, `depends_on` — have **ZERO edges**.
The only REL_ predicates with data are `has_event`, `has_version`, `reported_by`, `belongs_to`,
`owns`, `assigned_to`, `relates_to`(10), `affects`(5), `impacts`(4), `part_of`(3). So a RoG-style
relation path `[causes -> affects]` is **unexecutable on this graph** — the verifier (P2) will drop
it. We CANNOT traverse a causal edge that isn't there, and the spec's §7 firewall says we must not
invent one.

**Therefore the causal chain is ASSEMBLED, not traversed** — it is a query-time hypothesis built
from grounded *correlational* clauses, exactly as CLAUDE.md §7 mandates. The TPP encodes the chain
as a **temporally-ordered clause sequence**, and a deterministic builder turns it into a chain:

1. **Derive timestamps at query time** from `structured_fields` (Stripe `created`, GitHub
   `committed_date`, etc. — 95.6% coverage per spec; the executor already parses these for the
   `recency` ranker). This gives every grounded node an event clock.
2. **Order clauses by their nodes' median timestamp** → the chain *spine*: e.g.
   `C2 GitHub commit (May 25) → C3 Stripe failed charges (post-deploy) → C1 incident reports`.
3. **Link adjacent spine stages by a REAL grounded edge** if one exists: a `SHARED_ENTITY` on
   `v2.2.1` between the commit and the charges, or a shared `promo-code` MENTIONS. The link is the
   *evidence*, not an asserted causal arrow. If no grounded edge connects two stages, they are
   shown as **temporally adjacent but unlinked** (honest).
4. **Root cause = the earliest spine stage that (a) is a change-type signal (github/gitlab/linear
   commit or jira/linear work_item with a deploy/version field) AND (b) precedes the symptom
   stages AND (c) shares a grounded entity with them.** This is the EoG "Origin = upstream node
   with a citable change that precedes effects" criterion (R3 T1), but computed deterministically
   from the typed clauses, not voted by an LLM per node.
5. **Confidence is capped by edge type** (R4 causal policy): a chain linked only by SHARED_ENTITY +
   temporal order → "correlates with / preceded," confidence ≤ medium; a chain where the literal
   text says "fixed in / caused by" (detected by the jury's span on a REFERENCES-like phrase) →
   may reach the causal phrasing but still ≤ medium per spec §0d. **Confidence is stable run-to-run**
   because it's a function of the (deterministic) chain structure, not LLM mood (kills G7/A4-D3).

The LLM's role in the chain is **narration + abductive labeling of the assembled spine**
(Mistral-Medium reads the ordered grounded stages and writes "the May-25 promo-validation refactor
*correlates with* the post-deploy charge failures, which *precede* the customer reports"). It
never picks the chain nodes and never asserts a causal edge the graph lacks.

**This is strictly more honest than today:** the current `_pick_path_pairs` hardcodes
`deploy_ints={github,gitlab,figma}` → `fail_ints` (C5 GAP-C5-5, detective.py:26) — a fixed
checkout-shaped story. The TPP chain is *query-derived* (the LLM picks which clause is the change
stage from the schema), so it generalizes to "why is print quality degrading?" (T1 TC-4) without
the hardcoded buckets.

---

## 6. How each audited gap is fixed (table, every gap closed)

| Gap | Root mechanism (from audit) | TPP-lens fix | Where |
|---|---|---|---|
| **G1** Slack/Confluence/Figma/Notion/GDrive dropped (259 sigs) | 3-topic scope + PPR-200 cap + frontier-in-scope | C5 explicit per-source clause + `per_integration_quota`; umbrella-entry menu in P1 picks the 758-member umbrella not a leaf | P1 menu, P3 quota, §4 |
| **G2** 3/51 GitHub commits | hub-penalty + PPR cap; REFERENCES/SIMILAR_TO = 0 edges | C2 `MENTIONS->promo-code` typed clause returns **39 commits in one query** (verified); no PPR mass needed | P3, §1 |
| **G3** No Stripe revenue | coherence gate needs survivor neighbors; `_record()` lacks `amount` | C3 field-clause on `stripe·charges` with `status=failed`/`checkout_version` + executor parses `amount` (cents→$); `field_match` ranker exempt from NL span gate | P3 field preds, P4 |
| **G4** 23% entailment | multi-signal claim vs single-node premise; wrong NLI model | check claim vs **concatenated clause-result** (clauses pre-group evidence); MiniCheck-FT5; causal gate (all R4) | P5 |
| **G5** Non-monotonic funnel | `_stage_for` maps "Checkout Error" → checkout stage | funnel is built per-clause with field-typed event classification (error vs completion); monotonicity check in report | P5 / report (C5 GAP-C5-1) |
| **G6** Timeline leads w/ unrelated | Steiner bridge nodes timestamped first | bridge nodes tagged `bridge:true`, excluded from timeline + anchors | P3 PCST, §4 |
| **G7** Flip-flop pivot/counts | survivor-dependent coherence + nondeterministic fingerprints | TPP executed set is bit-deterministic; chain/confidence are functions of the typed structure; no hardcoded boilerplate regex | P3 determinism, §5 |
| **G8** Overall under-reach | topic→PPR→frontier locks in series | the 3 locks are replaced by *explicit typed set queries*; coverage contract per `required` clause re-ranks instead of failing silently | P3/P4, §4 |

**The single highest-leverage move:** G1+G2+G3+G8 (the entire under-reach class) collapse into
"execute typed `MENTIONS`/field clauses instead of relying on a hub-penalized 200-node PPR cap."
I proved one clause reaches all 18 sources (§1). No other lens gets recall-completeness *by
construction*; PPR-tuning lenses can only shift probability mass.

---

## 7. How the AI cites + reasons each step, and abstains when ungrounded

**Cite each step:** the answer is structured per clause. Each grounded survivor renders as
`[C2·github] "…verbatim span…" (commit e5e2…, via MENTIONS promo-code)` — the citation carries
the clause, the source id, the verbatim span (jury lock), and the **path it was reached by**. The
LLM narrates the path ("via the promo-code entity, 39 GitHub commits surfaced; the earliest that
mentions a validation refactor is…"). Citation precision is a hard invariant (T1 §5.1): every
cited node_id ∈ the executed set, asserted in code.

**Reason each step:** Mistral-Medium reads the temporally-ordered clause spine (§5) and writes the
abductive chain. Because the evidence is pre-grouped by clause, the model reasons over *coherent
stages* ("change → symptom → impact"), not a flat bag of 30 facts (the A3/C4 root cause of weak
grounding).

**Abstain — three deterministic exits (kept/strengthened from §0d):**
1. **Plan-time abstention (NEW, this lens's gift):** P2's verification report. If the query asks
   for something the schema can't express ("show me what *caused* X" when 0 causal edges exist),
   the answer says so explicitly: "I can show correlation and temporal order around X; the graph
   stores no causal links, so I cannot assert what caused it." This is honesty the current system
   can't produce — it just returns a confident-wrong causal sentence.
2. **Coverage abstention:** a `required` clause that returns 0 grounded survivors after the relax
   pass → "I checked {source} and found no grounded evidence" (not silence).
3. **Evidence-sufficiency abstention (R4 #4):** total grounded survivors < floor AND no telemetry →
   honest "insufficient evidence," skip P5 synthesis. The NLI gate (MiniCheck) is the final
   backstop on the written narrative.

---

## 8. Accuracy + reproducibility on Mistral (determinism budget)

The determinism contract (O2 §3, T1 §6) is *easier* to meet under this lens because the LLM does
strictly less:

| Phase | Agent | Determinism |
|---|---|---|
| P0 route | Mistral-Small t0/s0 | categorical, stable (existing safeguards) |
| **P1 compile TPP** | Mistral-Small t0/s0 | **the only planning call**; output is a typed JSON selected from a fixed schema menu → byte-stable per (query, KG snapshot). T1 §6.3 gate: `planned_integrations`, `entity_pivots`, `relation_paths` must be identical across runs |
| P2 verify | code | fully deterministic |
| P3 execute | scipy/numpy/SQL | **bit-reproducible** node set (the survivor-set invariant T1 §5.1) |
| P4 jury | Ministral-3B t0/s0 ×3 | span-lock + majority; only borderline nodes drift (Jaccard ≥0.5 soft gate) |
| P5 narrate | Mistral-Medium t0/s0 | prose wording varies (allowed §0d); root cause / confidence are functions of the *deterministic* chain structure → **stable** |

Net: the **traversal is now deterministic and verifiable** (it was a probability wave before), and
the LLM variance is confined to (a) one typed-plan call whose output is type-checked and stable,
and (b) final prose. This removes the G7 flip-flop at its source — the pivot tool and counts are
properties of the executed program, not of LLM sampling.

**Cost/latency:** P1 is one Mistral-Small call (~0.8s, replaces R0.5 think + R3.5 prelim + the
advisory integration_plan — a net *reduction* per O1 §3). P3 executes in ms (SQL + scipy-PPR per
O2 §2b). The expensive items (jury, R8/R10) are unchanged in cost but operate on a better-targeted
set, so frontier re-waves (the 8–12s items, O1) largely disappear (the coverage contract is one
bounded re-rank, not 3 PPR waves). Expect ≤ today's 45–60s, likely less.

---

## 9. Build sequencing (flag-gated, A/B-able per T1 §4)

All behind `TRAVERSAL_V2=1` (off = byte-identical to today, T1 §4.1). Order by ROI:

1. **Schema card + field catalog** (`schema_card.py`, deterministic, built at KG load). Foundation;
   no behavior change. Surfaces the §10 limitations as data.
2. **P1 compile + P2 verify** (`traversal_program.py`, `program_verify.py`). The plan exists and is
   type-checked; log it to `result["traversal_plan"]` (T1 §5.2) but still run old traversal — pure
   observability first.
3. **P3 executor** (`program_exec.py`) reusing scope/ppr/score/events/bound; wire `MENTIONS`/field
   clauses + `per_integration_quota`. This is where G1/G2/G3/G8 recall lands — measure with
   `eval_metrics.py` (T1 §4.2) on TC-1/TC-2/TC-3.
4. **P4 contract** (per-`required`-clause grounding + structured-signal span exemption). Fixes the
   silent-drop + Stripe over-pruning.
5. **P5 chain builder + R4 grounding fixes** (MiniCheck, causal gate, concatenated-premise NLI).
   Fixes G4/G5/G6/G7.
6. **Anti-overfit gate:** TC-4 (print quality) + TC-5 (shipping) must pass with no checkout
   vocabulary in the compiled TPP (T1 §2.4 anti-hardcoding check).

---

## 10. KG limitations this lens must flag (we will NOT change the graph now)

The typed-path lens is unusually good at *exposing* exactly what the graph can't do, because the
verifier (P2) names every unbindable clause. The load-bearing limitations:

1. **No causal/fix/block edges (0 of `causes`/`caused_by`/`fixes`/`fixed_in`/`blocks`/`depends_on`).**
   Verified. The program *cannot traverse* a causal chain; it can only assemble a correlational +
   temporal one (§5). Any "what caused X" must be answered as hypothesis + abstain-on-the-causal-
   link, never a traversed fact. **This is the single biggest constraint on the whole vision** —
   "connecting the causal chain to the root cause" is necessarily inferential here, not graph-walked.
2. **`REFERENCES`/`SIMILAR_TO`/`TEMPORAL_NEAR` = 0 edges** (§3b deferred, C2/A2/A3 all confirm). The
   program can't use a `REFERENCES` clause for "fixed in commit abc" links, nor `TEMPORAL_NEAR` for
   deploy↔spike. Temporal adjacency is reconstructed at query time from `structured_fields` instead
   (§5 step 1) — workable, but it's derivation, not a stored edge, so cross-stage *linking* relies
   on SHARED_ENTITY/MENTIONS, which is sparse for Stripe (24 SHARED_ENTITY) and GitHub.
3. **`commit` entity_type has 1 node, `version` has 19, `bug` has 13.** The change-history clause
   leans on `MENTIONS->promo-code` + integration filter (works, §1) rather than a clean
   `entity_type:commit` filter, because that type is essentially unpopulated. Flag for the write
   path: richer commit/version entity extraction would let the TPP target change-history by type.
4. **`structured_fields` is a JSON string, LIKE-matched** — the field-predicate executor parses it
   per row at query time. Correct, but for `gt`/`lt` numeric predicates (e.g. `amount > 5000`) it
   must JSON-decode, not LIKE. Fine at 3,555 signals; flag for scale (O2).
5. **Topic membership is uneven** (Stripe all route-S, ~0 geometry topics; 176 relevant signals
   untopiced per A5). The TPP works *around* this by not depending on HAS_TOPIC as the sole entry
   (the C4 clause is one of many), but it means the umbrella-menu in P1 under-represents structured
   sources — the entity-pivot and field clauses must carry them. This is by design but worth stating.

None of these block the lens — the verifier turns each into an explicit, honest abstention rather
than a silent wrong answer. They are the prioritized write-path follow-ups (causal/§3b edges first)
that would let the program *traverse* what it currently *assembles*.

---

## 11. Why this lens beats the alternatives for THIS graph (one-paragraph defense)

Pure-PPR-redesign lenses (broad-seed, edge-reweight, CatRAG-style) all operate on *probability
mass* — they can shift it toward GitHub/Slack but never guarantee a source is reached, and they
inherit the hub-penalty/cap tension the audit documented. The neuro-symbolic typed-path lens makes
the traversal an **executable, type-checked query**: recall-complete by construction for any
pattern the LLM compiles (proven — one `MENTIONS` clause hits all 18 sources), hallucination-proof
by construction (a clause can't reference a node/edge/field that fails the verifier), deterministic
by construction (SQL + scipy, not a wave), and honest by construction (the verifier names what the
graph can't do). The LLM finally *plans the path* (item 1) as an artifact that the ML *executes
deterministically* (item 2), then *cites and reasons each grounded step* (item 3) — the exact
three-part vision, with the graph's hard limitation (no causal edges) flagged rather than papered
over.
