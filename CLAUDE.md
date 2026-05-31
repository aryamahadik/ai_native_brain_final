# Atmos V2 — Company-Brain KG Design (build spec)

PM-facing AI investigator over 18 SaaS integrations. Write path builds a knowledge
graph; read path lets the AI answer "why is X happening?" by traversing it instead
of reading all the data. This file is the **design spec for the KG phase (§2–§6)**.
It is the source of truth — keep it updated as decisions change.

---

## 0b. KG Graph Explorer (frontend, built 2026-05-31)

Premium interactive KG viewer in the frontend **Graph** section (`components/GraphPage.js` + `lib/graphApi.js`; backend `/api/graph`, `/api/graph/meta`, `/api/graph/node/{id}` in `server.py` via `arcade_kg` → `atmos_kg`). react-force-graph-2d, premium dark theme, color by entity_type/integration, size by degree, hover neighbor-highlight, filter rail (search · node-type · 18 integrations · 13 entity-types · 13 edge-types · max-nodes slider), legend, and a node-detail panel (click a node → inbound/outbound neighbors + facts + full source payload: e.g. a jira signal shows summary/status/reporter/project, raw payload toggle; entity shows resolved-from mentions). **ArcadeDB gotcha learned:** edge endpoint access in SELECT/WHERE must use `outV()`/`inV()` functions — `out.x`/`in.x` silently return null. Topic/umbrella node types already colored for §4. Default shows top-350-by-degree (slider→1000); rendering all 2,875 in-browser is laggy (WebGL renderer is a future upgrade).

## 0. Where we are (current state)

Write path §0–§1 is **built, verified, and running** (see `brain/`):
- `integration_raw` = 3,555 raw payloads (18 integrations) — never mutated.
- Dedup cascade → **`signal_clean` = 2,182 unique survivors** (1,373 dups preserved & traceable in `integration_raw`).
- Each survivor has: `normalized_text`, `embedding` (768-d EmbeddingGemma, one shared vector space), `route ∈ {S,H,T}`.
- Pipeline runs via the **Run AI Brain** button → `POST /api/brain/run` spawns `python3 -m brain.run_all` (system python3, has torch) → live progress polled from a `brain_status` doc. 8 stages: reset → drift → 1.1 exact → 1.2 tight → 1.3 loose → 1.4 semantic → embed → routing.
- Brain runs in **system python3** (`/Library/Frameworks/.../3.12`), NOT `.venv`. Embedder auto-uses **MPS** (M4 GPU, ~2× CPU, cos=1.0 identical) at batch 64.

**Next = §2 lane processing → §3 KG build → §4 topics → §6 read path.** That is what this doc specs.

**Hard rule across everything: NO HALLUCINATION.** Every node/edge/fact carries
provenance (source signal id + exact text span) + confidence + which check passed.
Nothing enters the KG without a receipt. Causal/explanatory claims are NOT stored —
they are derived at query time as evidence-backed hypotheses (see §7).

---

## 1. The core decision: a TWO-LAYER graph (topics AND direct edges)

Not "topics OR direct connections" — **both, pointing at each other** (the GraphRAG / HippoRAG pattern):

- **Layer 1 — data/entity graph (fine-grained, direct edges).** Signals + resolved
  entities as nodes; grounded relationships as edges. This is where "5 jira issues
  connect to each other and to a github commit" lives.
- **Layer 2 — topic layer (coarse, navigational).** ML groups Layer 1 into topics +
  umbrella→subtopic hierarchy. Topics are an **index that SCOPES** Layer 1, not a replacement.

The AI enters through topics (never sees 100k+ nodes), then traverses the direct
edges **inside that scope**. Topics make traversal bounded; direct edges make it rich.
Neither alone works (topics-only = too coarse to trace commit→bug→ticket; edges-only =
explodes at scale).

---

## 2. Graph schema

**Node types**
- **Signal** — one clean record (jira issue, slack msg) post dedup/ER. Has embedding, route, source, provenance.
- **Entity** — a *resolved* thing (`Acme Corp`, `checkout-service`, `promo-code`, `v2.2.1`, person, customer). ER (stage 5 matchmaker) collapses `stripe:"Acme Corp"` + `zendesk:"acme.com"` → ONE entity. **Entities are the cross-integration glue.**
- **Topic** — ML-discovered cluster (`promo-code failure at checkout`) with hierarchy.

**Edge types** — every edge carries `type · evidence · confidence · provenance`
- `Signal —MENTIONS→ Entity` (from extraction)
- `Signal —HAS_TOPIC→ Topic` · `Topic —SUBTOPIC_OF→ Topic`
- `Signal —REFERENCES→ Signal` (text literally says "fixed in commit abc" / "see AT-355")
- `Signal —SHARED_ENTITY→ Signal` (both resolve to same entity)
- `Signal —SIMILAR_TO→ Signal` (embedding cosine ≥ θ)
- `Signal —TEMPORAL_NEAR→ Signal` (events within a time window)
- `Entity —REL→ Entity` (from extracted triples, e.g. `promo-code —PART_OF→ checkout`)

---

## 3. The three lanes (route from §1 decides which runs)

- **S (Structured)** → Lane S. RML-style mapping of structured fields → entities + triples
  (charges, events, metrics, users, files). Cheap, ~deterministic. ~70% of signals.
- **T (Text)** → Lane T. **The most important lane** — extract meaning/facts from plain text
  (messages, comments). See §4.
- **H (Hybrid)** → split: header → S lane (structured fields of the issue/ticket),
  body (the real text) → T lane. Issues/tickets/PRs/pages.

S-lane gives the "headers" (ids, customers, versions). The hard reasoning happens on
**T-lane text**.

---

## 4. T-lane: text → GROUNDED facts (the heart of the brain)

Goal: facts the KG can trust. Four evidence-anchored steps:

1. **Entity extraction (NER)** — typed entities (`company, product, feature, bug, version, person, service`). Use **GLiNER2** (cached) — you *define* the entity types (less open-ended hallucination than a raw LLM).
2. **Relation extraction → triples** — `(subject, predicate, object)` with a **FIXED predicate vocabulary** (`causes, blocks, mentions, fixes, affects, part_of, reported_by, ...`). **Schema-guided beats open extraction** — single biggest lever against hallucination (the model can only emit sanctioned relations).
3. **2-step fact-check:**
   - **Step 1 — NLI/entailment**: does the source sentence actually *support* the triple? (LettuceDetect / DeBERTa-NLI, both cached. **Upgrade: MiniCheck or Vectara HHEM — purpose-built claim-vs-source grounding, more accurate at similar cheap compute; load-test first.**) Reject unsupported → kills "model made it up."
   - **Step 2 — consistency + confidence**: cross-check vs existing KG (contradiction? corroborated by another source?). Score confidence; low/contradictory → review queue, not the graph.
4. **ER (matchmaker)** — map each triple's entities to canonical nodes so facts land on the right shared entity.

Survivors carry: exact source span, signal id, confidence, which check passed.

---

## 5. Cross-integration linking — grounded, no invented causality

Rule: **only create an edge you can point to evidence for.** Four grounded edge types, descending trust:

| edge | how made | grounded by |
|---|---|---|
| `REFERENCES` | text says "see PR #42 / commit abc / AT-355" | the literal text |
| `SHARED_ENTITY` | two signals resolve to same entity (`v2.2.1`, `promo-code`) | ER match |
| `SIMILAR_TO` | embedding cosine ≥ θ | measured |
| `TEMPORAL_NEAR` | events in same time window | measured timestamps |

"The github cart-fix commit **caused** the promo-code failure" is **NOT stored** — the
data doesn't literally say it. Store only the grounded pieces (both `SHARED_ENTITY` on
`v2.2.1`; error-spike `TEMPORAL_NEAR` the deploy). The causal story is a **query-time
hypothesis** (§7).

**Edge-aggressiveness knob (start STRICT):** `REFERENCES` + `SHARED_ENTITY` = hard
edges; `SIMILAR_TO` + `TEMPORAL_NEAR` = weak, thresholded, used to **rank** not assert.
Keeps the brain honest.

---

## 6. Topics — how ML discovers & connects them (no hardcoding)

**The mechanism — meaning as geometry.** EmbeddingGemma maps each signal's text to a
768-d point. Related meanings sit near each other regardless of vocabulary. The model
already "knows" checkout & cart belong together. **Measured on our model (Classification prompt):**

| pair | cosine | meaning |
|---|---|---|
| promo@checkout ↔ discount@checkout | **0.91** | same thing reworded → **same topic** |
| checkout ↔ cart bug / cart abandon | **0.64 / 0.65** | different words, related → **siblings under an umbrella** |
| checkout ↔ shipping delay | 0.56 | loosely related |
| checkout ↔ payroll | **0.30** | unrelated → different tree |

**Cosine bands → hierarchy levels:** `≥~0.85 = same topic` · `~0.55–0.85 = siblings/umbrella` · `<~0.45 = unrelated`. (Tune on real clusters, don't hardcode.)

**Three forces group data (strongest last):** ① embedding meaning (the 0.64) · ②
**shared entities** (both touch `v2.2.1`/`checkout-service` — hard, company-specific) ·
③ co-occurrence (same incident/time/reference). #2 is why grouping won't hallucinate.

**Two ways to build topics:**
- **① Community detection (Leiden) on Layer 1 — recommended.** A community = densely-connected cluster = a topic. Reflects *actual relationships*, so a topic pulls in jira + github + stripe **because they're edge-connected**. Multi-resolution → umbrella→subtopic hierarchy for free. (GraphRAG approach.)
- **② Embedding clustering (BERTopic: UMAP→HDBSCAN→c-TF-IDF).** Simpler, text-similarity only. Use as a *complement*.

**Incremental discovery (streaming, "see one then the next"):** each topic = a
**centroid**. New signal → compare to all centroids: `≥~0.85` join (nudge centroid) ·
`<~0.45` create new topic · in-between → hierarchy. Then **periodically re-cluster the
whole set** (HDBSCAN + agglomerative/Ward tree) so structure stays clean & order-independent.
DenStream-style online + periodic batch.

**Hierarchy:** agglomerative clustering on topic centroids; merge *heights* = tree levels.
checkout-leaf & cart-leaf (~0.64) merge one level up → umbrella "Checkout & cart issues"
appears automatically (nobody typed it).

**Cross-integration is FREE:** all signals live in ONE shared 768-d space (why "one
EmbeddingGemma instance" mattered). A github "cart" signal and a jira "checkout" signal
are 0.64 apart regardless of tool → same umbrella, no rule needed.

**Naming = LLM names what the math found (it does NOT decide grouping).** At scale:
- 150k topics from 500k = **over-fragmentation, not a naming problem** — fix clustering resolution → hundreds–few thousand real topics.
- Naming is **one tiny call per topic** (one topic's keywords + 2–3 snippets ≈ 500 tok) → 128k context never the limit; only # of calls.
- **c-TF-IDF keywords = free labels** for all topics (no LLM).
- LLM-name **only umbrellas** (dozens–hundreds) + **lazily on-demand** when a leaf is first surfaced, then **cache**. Batch 15–20 topics/call with Mistral-Small, background job.

---

## 7. The hallucination firewall (top priority)

- **Stored in KG** = grounded facts + relationships, each with provenance + NLI-verified + confidence.
- **NOT stored** = causal/explanatory claims ("X caused Y") unless the text literally says it.
- **Derived at query time** = the "why" — read path proposes hypotheses, attaches the
  evidence chain, scores confidence, and surfaces **counter-evidence**. The answer is
  NLI-checked against retrieved evidence before returning.

This separation (grounded facts vs on-demand hypotheses) is the core anti-hallucination design.

---

## 8. Read path — answer without reading 100k+

1. **Understand query** → embed + extract entities/intent.
2. **Entry points (cheap):** semantic-match query → top 2–3 **topics** (scope) + top **anchor signals/entities** (entry).
3. **Bounded traversal:** seed **Personalized PageRank** (HippoRAG — cached) from anchors → rank all nodes by relevance → keep top-N. Equivalent: BFS from anchors, follow edges, **stop when relevance drops or you leave the relevant topic communities** ("out of scope").
4. **Assemble** the bounded subgraph (dozens of signals, not 100k) + provenance.
5. **Answer:** Mistral-Medium cited answer → **NLI-gate** vs evidence before returning.

Topics make steps 2–3 bounded; direct edges make step 3 rich.

---

## 9. Worked example

```
Topic (umbrella):  Checkout & cart issues
 ├─ Subtopic: Promo-code failure at checkout
 │     ├─ 10 jira issues, 2 zendesk tickets        (HAS_TOPIC)
 │     └─ jira issue ─SHARED_ENTITY(v2.2.1)→ github commit "cart bug fix"
 └─ Subtopic: Cart bug fix
       ├─ 2 github commits, 1 github issue
       └─ commit ─TEMPORAL_NEAR→ amplitude error-spike ─TEMPORAL_NEAR→ stripe failed charges
```
Query "why are checkouts dropping?" → umbrella topic → PPR from promo anchors →
traverse SHARED_ENTITY/TEMPORAL → returns the chain **with citations**, proposing "the
v2.2.1 cart-fix commit *correlates with* the promo failures + error spike" as a
**hypothesis with evidence**, not a stored fact.

---

## 10. Build order (recommended)

1. **Data graph first, bottom-up** — T-lane (NER → schema-guided triples → 2-step NLI verify) + S-lane + ER → write Signal/Entity nodes + the 4 grounded edge types (every edge has evidence + provenance).
2. **Topics second** — Leiden community detection over the graph (relationship-aware, cross-integration, hierarchical) + embeddings/c-TF-IDF for labels; LLM-name umbrellas + on-demand. Link topics ↔ members.
3. **Causality stays out of the graph** — derived at query time.
4. **Read path** = topic-scope + PPR-bounded traversal + cited answer + NLI gate.

---

## 11. Tools (real, already cached in HF)

EmbeddingGemma-308M (768-d, MPS) · GLiNER2 (NER+RE) · LettuceDetect + DeBERTa-NLI
(fact-check) · HippoRAG (PPR retrieval over KG) · Leiden / HDBSCAN / BERTopic
(topics) · c-TF-IDF (labels) · Mistral-Small (labels/routing) + Mistral-Medium
(answers) · ArcadeDB (graph store, SQL MATCH/TRAVERSE — NOT Cypher).

**Upgrades to consider (NOT cached → load-test before committing, like we did EmbeddingGemma):**
MiniCheck / Vectara HHEM (better grounding than generic NLI) · ReLiK (stronger joint relation-extraction + entity-linking) · contextual triple encoding (+F1 on canonicalization).

**THE COST PRINCIPLE (non-negotiable at 100k+ scale):** run the **cheap encoders on the bulk**
(GLiNER2, NLI/MiniCheck, EmbeddingGemma — all CPU/MPS, near-free), and use the **LLM
(Mistral-Small) only on the hard ~5%** (low-confidence triples, ambiguous ER merges, topic
naming). NEVER run an LLM per signal. Deterministic stages (splitter, S-lane, KG write) stay
model-free — zero cost, zero hallucination. GLiNER2 schema-constrained extraction is the RIGHT
primary (less hallucination than a generative LLM doing open extraction), not a downgrade.

---

## 12. Open decisions / knobs to tune on real data

- `SIMILAR_TO` / `TEMPORAL_NEAR` thresholds (start strict; weak edges rank, not assert).
- Topic cosine bands (~0.85 same / ~0.55 sibling) — **measure on the real 2,182 signals, don't guess.**
- Clustering resolution (avoid over-fragmentation → hundreds–few thousand topics, not 150k).
- Leiden (relationship-based) vs BERTopic (text-based) as primary — recommend Leiden.

---

## 13. CONCRETE BUILD PLAN — splitter → KG (§2–§3, the next phase)

Exact DB reads/writes + the chosen model stack. **Build in `atmos` with FRESH KG tables**
(drop/recreate the old prior-run `kg_*` with the new typed schema in 13b; a separate `atmos_2`
is an optional sandbox, not required). **Prereqs: ArcadeDB up + load-test the model stack.**

### 13a. Tables (read/write targets)
- `signal_clean` (INPUT): signal_id · raw_id · integration · stream · external_id · normalized_text · structured_fields · embedding · route
- `candidate_triples` (STAGING): triple_id · source_signal_id · raw_id · integration · stream · lane(S/T/H-header/H-body) · subject_text · subject_type · predicate · object_text · object_type · evidence_span · nli_label · nli_score · confidence · subject_node_id · object_node_id · status(`relation_extracted`→`verified`→`resolved`→`written` | `rejected`)
- `kg_nodes` (VERTEX): node_id · node_type(`entity`|`signal`) · entity_type · label · canonical_key · aliases[] · properties · embedding(768) · source_count · first_seen · provenance
- `kg_edges` (EDGE): from · to · edge_type · predicate · evidence_span · confidence · source_signal_id · status(`active`|`quarantined`)
- `kg_node_facts`: node_id · predicate · value · source_signal_id · evidence_span · confidence · check_passed
- `entity_resolution_map`: mention_text · mention_type · node_id · method · confidence · source_signal_id
- `review_queue` / `kg_quarantine`: low-confidence / contradictory holds (keep the KG clean)

### 13b. Controlled vocab (what makes nodes/edges meaningful — tune on real data)
- **Entity types:** company · person · customer · product · feature · service · version · bug · incident · work_item · metric · event · money · datetime · location · channel · file · status
- **Predicates (ONLY these become edges — the hallucination cap):** causes · caused_by · fixes · fixed_in · affects · blocks · depends_on · part_of · belongs_to · reported_by · assigned_to · owns · mentions · references · impacts · occurs_at · has_status · has_version · relates_to

### 13c. Stages (READ → DO → WRITE)
- **2.0 Splitter (H only):** READ `signal_clean[route=H]` → header(`structured_fields`)→S extractor, body(`normalized_text`)→T extractor, SAME source_signal_id. WRITE: none.
- **2.S Lane S (deterministic):** READ `signal_clean[route∈{S,H}].structured_fields` → per-(integration,stream) field→triple rules. WRITE `candidate_triples`(status=`relation_extracted`, lane=S/H-header, field name = evidence).
- **2.T Lane T (the heart):** READ `signal_clean[route∈{T,H}].normalized_text` → NER (GLiNER2) → schema-guided RE (fixed predicate vocab). WRITE `candidate_triples`(`relation_extracted`, lane=T/H-body, +evidence_span).
- **2.V Fact-check:** READ `candidate_triples[relation_extracted]` + `signal_clean.normalized_text` → grounding NLI (**MiniCheck/HHEM** primary, DeBERTa/LettuceDetect fallback) + consistency vs `kg_node_facts`. WRITE `candidate_triples`(`verified`|`rejected`, +nli_score+confidence); borderline → `review_queue`.
- **2.ER Matchmaker (the linchpin):** READ `candidate_triples[verified]` + `kg_nodes[entity]` + `entity_resolution_map` → block by entity_type → match (canonical_key exact / **EmbeddingGemma** cosine ≥ θ / alias rules: domain·email·name) → existing node | new | **ambiguous→`review_queue`** (+ **Mistral-Small adjudication on ambiguous pairs ONLY**). WRITE `entity_resolution_map`; new entity `kg_nodes`; back-fill `candidate_triples.subject/object_node_id`(status=`resolved`).
- **3 KG write:** READ `candidate_triples[resolved]` + `entity_resolution_map` + `signal_clean`(timestamps/refs/embeddings). WRITE `kg_nodes`(signal nodes) · `kg_edges`(`MENTIONS`, `REL<predicate>`, `REFERENCES`, `TEMPORAL_NEAR`, `SIMILAR_TO`; **`SHARED_ENTITY` emerges via the shared node**) · `kg_node_facts`(verified triples + receipts); set `candidate_triples.status=written`.

### 13d. Model stack (cached baseline + upgrades) — see §11 for the COST PRINCIPLE
- **Cached, zero-risk start:** GLiNER2 (NER+RE) · DeBERTa-MNLI + LettuceDetect (grounding) · EmbeddingGemma (ER blocking + similarity, reused) — all CPU/MPS.
- **Upgrades (load-test first):** MiniCheck / Vectara HHEM (grounding) · ReLiK (RE/linking) · contextual triple encoding.
- **LLM (Mistral-Small) only on the hard ~5%:** low-confidence triples, ambiguous ER pairs, topic naming. Never per-signal.

### 13e. Build order + prereqs
Prereq: **ArcadeDB up + load-test models.** Then: define vocab (13b) + create fresh tables (13a) → **2.T (NER→RE) first** (the foundation) → 2.S → 2.V → 2.ER (build carefully) → 3 KG write → verify on real data + fix per-integration quirks (like the jira/gdrive traps in dedup) → then §4 topics.

---

## Conventions / environment (for any coding in this repo)
- Brain pipeline runs in **system `python3`** (torch/EmbeddingGemma); chat server in `.venv`.
- Run a stage: `python3 -m brain.<stage>` (`--dry-run` / `--reset` supported). Full: `python3 -m brain.run_all`.
- ArcadeDB at `http://localhost:2480`, db `atmos`, root/playwithdata. SQL quirks: no `count(DISTINCT)`; UPSERT needs a unique index.
- Every stage: idempotent, `--reset`-able, provenance on every write, NEVER mutate `integration_raw` payloads.
- Study/report before large builds; wait for explicit go-ahead.
