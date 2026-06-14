# Atmos V2 — Architecture Overview

Atmos V2 is a PM-facing AI investigator built over 18 SaaS integrations — Jira, Stripe, GitHub, Slack, Amplitude, Mixpanel, Zendesk, Notion, Figma, Sentry, Datadog, PostHog, Confluence, Linear, GitLab, PagerDuty, Intercom, and Figma. Its core value proposition is answering the question "why is X happening in our product?" with a cited, NLI-verified case file grounded entirely in a company's own connected data — not in a language model's world knowledge or a hallucinated summary.

The architecture is organized around a two-layer knowledge graph stored in ArcadeDB. The write path transforms 3,555 raw integration payloads into a grounded graph of roughly 2,182 signals, 658 entities, 8,392 edges, and 38 ML-discovered topics, using a cost-stratified pipeline where cheap encoders (EmbeddingGemma, GLiNER2, DeBERTa-NLI) run on every record and a language model is called only for the hard five percent. Every node and edge carries a provenance receipt — an exact source field or text span, a signal ID, an NLI confidence score, and the name of the verification check that passed. Nothing is invented.

The read path uses that graph as an evidence corpus. It never looks up a stored answer; instead it traverses the graph in real time: decomposing the query, scoping to relevant topics, recalling candidates via Personalized PageRank, gating every candidate through a deterministic ML score and a three-way LLM jury with a grounding lock, bounding survivors into a Prize-Collecting Steiner Tree subgraph, proposing competing hypotheses, running a PM-vs-Engineer adversarial debate, and synthesizing a cited narrative that is checked by a final NLI gate. A full investigation completes in 45–60 seconds and costs zero writes to the knowledge graph.

Alongside the investigation engine, two additional answer routes handle different query types. The data-lookup subsystem answers "how many" and "show me" questions exactly — with receipts, not estimates — across all 18 integrations using five deterministic fast paths before falling back to an LLM-guided agentic loop. The web-search subsystem gives the chat model live access to the public internet via a self-hosted SearXNG instance, with a Claude-style streaming timeline. All four routes stream their output over Server-Sent Events through a Flask server, and a nine-tier memory system ensures follow-up answers draw from the prior investigation's measured numbers rather than re-computing from scratch.

---

## The four pillars

### Knowledge Graph write path

The write path is a 16-stage deterministic pipeline that transforms raw SaaS payloads into a grounded, provenance-carrying knowledge graph. It cascades from four-layer deduplication through text-lane extraction (GLiNER2 NER + schema-guided relation extraction), NLI fact-checking (DeBERTa-MNLI), entity resolution (EmbeddingGemma cosine merging), and HDBSCAN-based topic discovery. The cost principle is enforced throughout: cheap encoders handle the bulk, and an LLM is called only for umbrella topic naming and ambiguous entity-resolution adjudication.

See [01_KNOWLEDGE_GRAPH_WRITE_PATH.md](./01_KNOWLEDGE_GRAPH_WRITE_PATH.md).

### Deep Investigation read path

The read path is a 12-stage causal-reasoning engine (the RJR algorithm, R0–R11) that answers "why is X happening?" by traversing the knowledge graph. It decomposes the query, scopes via topic cosine matching, recalls candidates through Personalized PageRank, subjects every candidate to a deterministic EmbeddingGemma score followed by a Ministral-3B jury swarm with a grounding lock, bounds survivors into a PCST subgraph, generates competing hypotheses, runs a PM-vs-Engineer debate, and synthesizes a cited, NLI-gated case file streamed live as SSE. The KG is pure-read during investigation; causality is derived at query time, never stored.

See [02_DEEP_INVESTIGATION_READ_PATH.md](./02_DEEP_INVESTIGATION_READ_PATH.md).

### Data Lookup

The data-lookup subsystem answers exact factual questions ("how many successful Stripe charges in April?", "latest 5 Jira tickets on checkout?") across all 18 integrations. It routes through five deterministic fast paths — memory referents, per-each listing, multi-tool breakdown, outcome classification, and heuristic — before falling back to a gpt-oss-120b agentic loop guarded by `_guard_args()`. Outcome semantics (success/failure) are discovered via a shared deterministic lexicon rather than keyword matching. Every number produced carries a receipt tracing back to a specific ArcadeDB query or in-memory filter.

See [03_DATA_LOOKUP.md](./03_DATA_LOOKUP.md).

### Web Search

The web-search subsystem gives the user-selected chat model (GPT-OSS, Kimi, GLM, or Gemini) live access to the public internet via a self-hosted SearXNG instance. The model decides when to search, exactly as Claude does with web search enabled. A `WEB_SYSTEM` prompt teaches the internal-vs-external boundary; a `route_hint()` heuristic with 13 regex patterns provides an advisory signal. Results stream as a Claude-style timeline (query running → sources found → page being read → answer composing). An optional deep-research mode fans out across up to 10 concurrent research agents before a final synthesis pass. All web search runs in the `.venv` process with no brain/ or ArcadeDB involvement.

See [04_WEB_SEARCH.md](./04_WEB_SEARCH.md).

---

## System architecture at a glance

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  18 SaaS Integrations                                                       │
│  Jira · Stripe · GitHub · Slack · Amplitude · Mixpanel · Zendesk · Notion  │
│  Figma · Sentry · Datadog · PostHog · Confluence · Linear · GitLab · more  │
└────────────────────────────┬────────────────────────────────────────────────┘
                             │ raw payloads → integration_raw (3,555 rows)
                             ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  WRITE PATH  (brain/, system python3, MPS)                                  │
│                                                                             │
│  Stage 0: Drift Watchdog                                                    │
│  Stage 1.1–1.4: 4-layer Dedup (XXH3 → MinHash × 2 → EmbeddingGemma)       │
│       → signal_clean (~2,182 unique survivors)                              │
│  Stage 2: Embed (EmbeddingGemma-308M, 768-d) + Routing (S/H/T)             │
│  Stage 2.S: Lane S — deterministic field→triple extraction                 │
│  Stage 2.T: Lane T — GLiNER2 NER + schema-guided RE                        │
│  Stage 2.V: NLI gate (DeBERTa-MNLI, entailment ≥ 0.55)                    │
│  Stage 2.ER: Entity Resolution (cosine merge, alias rules)                 │
│  Stage 3: KG Write (signal nodes, entity nodes, MENTIONS/REL/SHARED edges) │
│  Stage 4: Topics (HDBSCAN leaf clusters → umbrella merge → population)     │
└────────────────────────────┬────────────────────────────────────────────────┘
                             │ writes to
                             ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  ArcadeDB  atmos_kg                                                         │
│  kg_nodes  (~2,840 nodes: signals, entities, topics, umbrellas)             │
│  kg_edges  (~8,392 edges: MENTIONS, REL_*, SHARED_ENTITY, HAS_TOPIC, …)    │
│  kg_node_facts  (grounded properties, NLI receipts)                        │
│  signal_clean · candidate_triples · entity_resolution_map (staging tables) │
└────────────────────────────┬────────────────────────────────────────────────┘
                             │ read-only during queries
             ┌───────────────┼──────────────────────┐
             ▼               ▼                      ▼
┌──────────────────┐ ┌───────────────────┐ ┌────────────────────┐
│  INVESTIGATION   │ │  DATA LOOKUP      │ │  WEB SEARCH        │
│  brain/read/     │ │  memory/,         │ │  webtool/          │
│  investigate_all │ │  brain/read/      │ │  SearXNG           │
│  RJR R0–R11      │ │  chat_lookup      │ │  (public internet) │
│  (system python3)│ │  (.venv)          │ │  (.venv)           │
└────────┬─────────┘ └────────┬──────────┘ └──────────┬─────────┘
         │                    │                         │
         └────────────────────┼─────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  server.py  (Flask, .venv)                                                  │
│  POST /api/investigate  ·  POST /api/chat/complete  ·  GET /api/graph*      │
│  POST /api/brain/run  ·  GET /api/brain/status  ·  GET /api/brain/trace     │
│  SSE streaming  ·  memory/ nine-tier recall  ·  ArcadeDB atmos (chat state) │
└────────────────────────────┬────────────────────────────────────────────────┘
                             │ Server-Sent Events
                             ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  Frontend  (Next.js, .venv/frontend)                                        │
│  Investigation.js · LookupResults.js · GraphPage.js · IntegrationsPage.js  │
│  Live stage cards · jury progress · cited case file · lookup timeline       │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Tech stack

| Component | Technology | Role |
|---|---|---|
| **Graph store** | ArcadeDB (self-hosted, HTTP API) | Stores the knowledge graph (`atmos_kg`: nodes, edges, facts) and chat state (`atmos`: threads, messages, memory). SQL `MATCH`/`TRAVERSE` for graph queries; no Cypher. |
| **Signal embeddings** | EmbeddingGemma-308M (`google/embeddinggemma-300m`) | 768-d text vectors for dedup, entity resolution, topic clustering, and cosine scoring. Runs on Apple MPS (M4 GPU) at batch 64, prompt `"Classification"`. Single shared model across write and read paths. |
| **NER + relation extraction** | GLiNER2 (`fastino/gliner2-base-v1`) | Schema-constrained named entity recognition (14 entity types) and relation extraction (8 fixed predicates). Batch 32, threshold 0.5. Zero hallucinated entity classes. |
| **Fact-check / NLI gate** | DeBERTa-v3-MNLI (`MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli`) | Entailment scoring: premise = source sentence, hypothesis = verbalized triple. Used in write path (Stage 2.V) and read path (R11). Batch 16, threshold 0.55. |
| **Topic clustering** | HDBSCAN + complete-linkage merge | Discovers leaf topics (min_cluster_size=8, epsilon=0.18) from 768-d signal embeddings; merges leaves at cosine ≥ 0.55 into umbrella clusters. Deterministic on fixed input. |
| **Graph traversal + PCST** | networkx (PPR + Steiner tree) | Personalized PageRank for candidate recall (alpha=0.85, hub-penalty); Prize-Collecting Steiner Tree for bounding the evidence subgraph at R7. |
| **Jury model** | ministral-3b-2512 (Mistral) | Node-Jury swarm at R5: `temperature=0, seed=0`, grounding lock (non-neutral stance requires verbatim evidence span). 3 independent API keys with token-bucket AIMD rate control, banded cascade early-stop (−69% calls). |
| **Routing, decomposition, hypothesize, debate** | `openai/gpt-oss-120b` (NVIDIA NIM) | R0 router, R1 decompose, R3.5 prelim hypotheses, R8 hypothesize, R8.5 evidence agent, R9 debate, and chat intent routing. `temperature=0` (inner stages), `reasoning_effort="high"` (router). |
| **Final synthesis** | `moonshotai/kimi-k2.6` (NVIDIA NIM) | R10 synthesis with live streaming CoT. `temperature=0.4`, `reasoning_effort="high"`, `max_tokens=1024`. Casefile trailer: `{verdict, confidence, ref_classes}`. |
| **Topic naming, lookup prose** | `mistral-small-2506` or `openai/gpt-oss-120b` | Umbrella topic naming (batch 12 topics/call, lazy on-demand); lookup result prose summaries. LLM called only for the hard ~5%. |
| **Web search** | SearXNG (self-hosted) + httpx | Metasearch engine backing the `web_search` tool; `read_page` fetches and strips target pages. No third-party search API dependency. |
| **Chat server** | Flask (`.venv`) | HTTP + SSE server coordinating all routes. SSE keepalive, jury progress throttling (3 ticks/sec), subprocess pump thread for investigation relay. |
| **Write pipeline** | system `python3` (torch/MPS) | `brain/run_all` spawns EmbeddingGemma + GLiNER2 + DeBERTa; chat server `.venv` does not have torch. Segregated by `BRAIN_PYTHON` env var. |

---

## Document map

| File | Title | Description |
|---|---|---|
| `00_OVERVIEW.md` | Architecture Overview | This document. Product description, four-pillar summary, system diagram, tech stack, glossary. |
| `01_KNOWLEDGE_GRAPH_WRITE_PATH.md` | Knowledge Graph — The Write Path | 16-stage pipeline: dedup → embed → route → lane extraction → NLI → entity resolution → KG write → topics. Every stage in → out, knobs, and DB tables. |
| `02_DEEP_INVESTIGATION_READ_PATH.md` | Deep Investigation — The Read Path (RJR R0–R11) | 12-stage causal reasoning: router → decompose → topic scope → PPR recall → Node-Jury → PCST bound → hypothesize → debate → synthesis → NLI gate → viz. |
| `03_DATA_LOOKUP.md` | Data Lookup — Exact Cross-Integration Retrieval | Five deterministic fast paths + agentic fallback for "how many / show me" queries across all 18 integrations. Outcome discovery, referent memory, receipt discipline. |
| `04_WEB_SEARCH.md` | Web Search — Live External Knowledge for the Chat Model | SearXNG-backed tool-call loop with Claude-style streaming timeline. Provider abstraction (NVIDIA/Gemini), deep-research mode, SSRF guard, forced synthesis. |
| `05_MEMORY_AND_SERVER_BOUNDARY.md` | Memory System & Server Boundary | Nine-tier ArcadeDB memory package, Flask SSE server, intent routing, subprocess spawning, evidence frame injection, follow-up grounding, freshness bridge. |
| `06_END_TO_END_DATA_FLOW.md` | End-to-End Data Flow | Two full journeys (write path + read path) plus shorter journeys for lookup and web search. Stitches all subsystems with real stage names, DB tables, and models. |

---

## Glossary

| Term | Definition |
|---|---|
| **signal** | One deduplicated, normalized record from a SaaS integration — a Jira issue, Stripe charge, Slack message, etc. Stored in `signal_clean` with a 768-d embedding, route, and provenance. |
| **entity** | A resolved, canonical thing: a company, person, version string, product feature, service, bug, or incident. Entities are the cross-integration glue; `stripe:"Acme Corp"` and `zendesk:"acme.com"` collapse into one entity node. Stored in `kg_nodes[node_type=entity]`. |
| **topic** | An ML-discovered cluster of thematically related signals, produced by HDBSCAN on 768-d embeddings. Topics are the navigational index the read path enters first to bound traversal. Stored in `kg_nodes[node_type=topic|umbrella]`. |
| **umbrella** | A coarser grouping of semantically related leaf topics, produced by complete-linkage merging at cosine ≥ 0.55. "Checkout & Cart Issues" is an umbrella over "Promo-Code Failures" and "Cart Bug Fix" subtopics. |
| **route S / T / H** | The lane assignment for each signal. S = Structured (Stripe charges, Amplitude events — deterministic field mapping). T = Text (Slack messages, Confluence comments — GLiNER2 NER + RE). H = Hybrid (Jira issues, GitHub PRs — header→S lane, body→T lane). |
| **RJR** | The 12-stage Read-path causal-reasoning algorithm (R0→R11). Named for its Retrieve-Judge-Reason structure: recall candidates via PPR, gate them through a jury, reason to a cited case file. |
| **jury** | The Node-Jury at R5: each candidate node is scored by EmbeddingGemma cosine (ML score) and then judged by Ministral-3B at `temperature=0, seed=0`. Non-neutral stance requires a verbatim evidence span from the node text (the grounding lock). Candidates pass only if `ml_score ≥ 0.45`, jury consensus ≥ 2/3, and the evidence span is grounded. |
| **survivor** | A KG node that passes the R5 score + jury + reduce gate. Survivors are the grounded evidence the investigation reasons over. Typical count: 8–40 nodes. |
| **PCST** | Prize-Collecting Steiner Tree. The R7 bounding step: given the survivors as terminals, find the minimum-cost connected subgraph that includes them all. Keeps the evidence graph compact and traversable rather than exhaustive. |
| **frontier** | The set of KG nodes reachable by one edge-traversal step from the survivors. R6 frontier expansion adds high-value frontier nodes subject to the `FRONTIER_STAY_IN_SCOPE` constraint (cannot leave the entered topics). |
| **case file** | The final deliverable from a deep investigation: a 3–4 paragraph markdown narrative with `(F#)/(E#)` inline citations, a JSON trailer specifying `{verdict, confidence, ref_classes}`, a ruled-out panel (from R8 ledger), falsifiers, and an NLI grounding report. |
| **evidence frame** | A structured JSON object persisted by the server after each investigation: `{query, integrations, window{trigger_ts, after, before}, measured[M-lines], recipes[filter receipts]}`. Injected into every follow-up turn as `[EVIDENCE FRAME]{json}` so referent queries ("out of those from Stripe") compose the frame with the new question deterministically. |
| **receipt** | Any artifact that proves a number, edge, or fact is grounded in real data. Examples: `evidence_span` (exact text span for a KG edge), `nli_score` + `check_passed` (for a candidate triple), `recipe + sql + rows_scanned` (for an evidence-tools count). Nothing in the system produces a number without a receipt. |



# End-to-End Data Flow — From a User Question to an Answer

This document stitches all five subsystems into concrete user-journey narratives. Two journeys are traced in full detail — the write path and the deep investigation read path. Two shorter journeys cover the data-lookup and web-search routes. Every stage name, database table, model, and final output shape is real.

---

## Journey A — Write Path: "A raw Stripe charge becomes a grounded KG node + topic"

This is the journey of a single payload, `integration_raw` row ID `raw_a1b2`, representing a failed Stripe charge on March 15 2026.

```
integration_raw
  raw_id:       raw_a1b2
  integration:  stripe
  stream:       charges
  payload:      {"id":"ch_3P…","amount":4900,"currency":"usd",
                 "status":"failed","failure_code":"card_declined",
                 "metadata":{"promo_code":"SAVE20","email":"user@acme.com"},
                 "created":1742038800}
```

### A-1: Stage 0 — Drift Watchdog (`brain/stage0_drift.py`)

**In:** `integration_raw` rows for `(stripe, charges)`.
**Processing:** GenSON infers current schema; diffs against `schema_fingerprints` baseline. No missing critical fields; no type changes. Computes SHA256 signature of findings set; skips if identical open alert exists.
**Out:** No alert written (clean schema). Pipeline proceeds without blocking.
**DB touched:** `schema_fingerprints` (read), `pipeline_alerts` (no write this run).

---

### A-2: Stage 1.1 — Exact Dedup (`brain/stage1_exact.py`)

**In:** `raw_a1b2` with `pipeline_status IS NULL`.
**Processing:** `canonical(payload)` → `sort_keys=True` JSON → `content_hash = XXH3_128(canon)` = `"8f3c…"`. Check `signal_dedup_index` — hash not seen before. `external_id_guard`: `external_id="ch_3P…"` is non-empty; no other record with this ID exists.
**Out:** `signal_dedup_index` new row inserted (`content_hash="8f3c…"`, `first_seen_raw_id="raw_a1b2"`). `integration_raw.pipeline_status = 'b1_done'`.
**DB touched:** `signal_dedup_index` (INSERT), `integration_raw` (UPDATE).

---

### A-3: Stages 1.2 + 1.3 — MinHash Tight + Loose (`brain/stage1_minhash_tight.py`, `brain/stage1_minhash_loose.py`)

**In:** `pipeline_status='b1_done'`.
**Processing:** `normalized_text(payload)` extracts `"card_declined"` (from `failure_code`). Word 3-shingles; only 1 token → empty shingle set → record passes through both LSH passes without being matched. `external_id` guard would block collapse even if a near-duplicate existed.
**Out:** `signal_dedup_index.minhash_sig_tight` + `minhash_sig_loose` populated. `pipeline_status='b3_done'`.

---

### A-4: Stage 1.4 — Semantic Dedup (`brain/stage1_semantic.py`)

**In:** `pipeline_status='b3_done'`.
**Processing:** Text is sparse (< 3 meaningful tokens); the normalized text for structured payloads (`normalize.normalized_text`) extracts only `"card_declined"`. EmbeddingGemma-308M encodes this with prompt `"Classification"` → 768-d vector. HNSW index (cosine, M=16) queried for 1-nearest-neighbor; no neighbor ≥ 0.85 found (first charge of this failure code in corpus). Record is added to HNSW index as a new survivor and written to `signal_clean`.

```
signal_clean row inserted:
  signal_id:        "sig_4d7e…"          (UUID)
  raw_id:           "raw_a1b2"
  integration:      "stripe"
  stream:           "charges"
  external_id:      "ch_3P…"
  normalized_text:  "card_declined"      (sparse — triggers enrichment)
  structured_fields: '{"status":"failed","amount":4900,"failure_code":
                       "card_declined","email":"user@acme.com",
                       "promo_code":"SAVE20","created":1742038800}'
  embedding:        [0.012, -0.034, ...]  (768-d, 6 decimal precision)
  route:            NULL                  (assigned next)
```

**DB touched:** `signal_clean` (INSERT), `signal_dedup_index.semantic_embedding` (UPDATE).

---

### A-5: Stage 2 — Embedding + Enrichment (`brain/stage2_embed.py`, `brain/enrich.py`)

**In:** `signal_clean` rows where `embedding IS NULL` (Stage 1.4 stored a sparse embedding; Stage 2 may reuse or re-embed with enrichment).
**Processing:** `normalized_text = "card_declined"` has only 1 word — below `ENRICH_TEXT_MIN_WORDS=5`. `enrich.embed_text_for("stripe", "charges", "card_declined", structured_fields)` runs `s_mapper.map_fields()` to extract typed values: `status=failed`, `amount=4900`, `email=user@acme.com`, `promo_code=SAVE20`. Formats: `"stripe charges. failed, 4900, user@acme.com, SAVE20"`. This grounded sentence is embedded with EmbeddingGemma-308M.
**Out:** `signal_clean.embed_text = "stripe charges. failed, 4900, user@acme.com, SAVE20"` (the receipt). `signal_clean.embedding` updated with the enriched 768-d vector.

---

### A-6: Routing Gateway (`brain/stage_route.py`)

**In:** `signal_clean` where `route IS NULL`.
**Processing:** L1 policy table lookup: `stripe:charges` is in the `_S` list (43 structured streams). Confidence 0.95. `route_reason = "L1 policy stripe:charges"`.
**Out:** `signal_clean.route = 'S'`, `route_confidence = 0.95`.

---

### A-7: Stage 2.S — Lane S Extraction (`brain/stage2_s.py`, `brain/s_mapper.py`)

**In:** `signal_clean` where `route IN ('S', 'H') AND s_fields_extracted IS NULL`. Reads `structured_fields` of `sig_4d7e…`.
**Processing — six deterministic steps:**

1. `_unwrap()`: flattens `metadata.promo_code` and `metadata.email` to top-level keys.
2. External ID fact: `id = "ch_3P…"` → emits `HAS_EXTERNAL_ID` MENTIONS triple.
3. `S_FIELD_MAP` rules:
   - `status = "failed"` → `(status, "has_status")` triple, evidence_span = `"status"`, confidence = 0.95.
   - `amount = 4900` → `(money, "has_amount")` triple.
   - `email = "user@acme.com"` → `(person, "reported_by")` triple.
4. Nested person extraction: none applicable.
5. Tag fields: none.
6. Concept extraction: `promo_code = "SAVE20"` non-empty → `S_PRESENCE_CONCEPTS` rule → MENTIONS `(promo-code, feature)` triple. Token `"card_declined"` in `failure_code` matches `_DECLINE_TOKEN` → MENTIONS `(card-declined, bug)`.

**Out:** `candidate_triples` rows (lane='S', status='relation_extracted' or 'entities_extracted'):

```
triple_1: subject=sig_4d7e, predicate=has_status,   object="failed",  lane=S, confidence=0.95
triple_2: subject=sig_4d7e, predicate=has_amount,   object="4900",    lane=S, confidence=0.95
triple_3: subject=sig_4d7e, predicate=reported_by,  object="user@acme.com", lane=S, confidence=0.95
triple_4: subject=sig_4d7e, predicate=mentions,     object="promo-code",    lane=S, type=MENTIONS
triple_5: subject=sig_4d7e, predicate=mentions,     object="card-declined", lane=S, type=MENTIONS
```

`signal_clean.s_fields_extracted = true`.

---

### A-8: Stage 2.V — NLI Fact-Check (`brain/stage2_v.py`, `brain/verifier.py`)

**In:** `candidate_triples[status='relation_extracted']` with lane='S'.
**Processing:** S-lane triples are auto-verified — they are field-grounded by construction. `check_passed = 'field_grounded'`, `nli_label = 'verified'`, `confidence = 0.95`. No DeBERTa call needed.
**Out:** All S-lane triples → `status='verified'`. Zero calls to DeBERTa (70% of all triples skip NLI this way).

---

### A-9: Stage 2.ER — Entity Resolution (`brain/stage2_er.py`, `brain/er_matcher.py`)

**In:** `candidate_triples[status='entities_extracted']` (MENTIONS rows). Existing `kg_nodes[entity]`.
**Processing (per mention):**

- `"promo-code"` (type=feature): not in stopwords, length OK. Strategy: `embed`. Embed label → cosine against existing entity nodes. If entity `"promo-code" [feature]` already exists (from a prior Jira signal about promo validation) → cosine = 0.94 ≥ `ER_EMBED_THRESHOLD=0.88` → **merge** into existing node `ent_promo_7f3a`. `source_count` bumped from 4 to 5.
- `"user@acme.com"` (type=person): strategy=alias. Email domain `acme.com` matches existing entity `"Acme Corp" [company]`? No — person-type strategy looks for email local-part or full match. No existing match → new entity node created: `ent_user_9c2b`.
- `"card-declined"` (type=bug): strategy=exact_norm. No existing bug node with normalized key `"card_declined"`. New entity node: `ent_carddeclined_1e5d`.

**Out:**
- `entity_resolution_map`: 3 new rows linking `sig_4d7e…`'s mentions to entity nodes.
- `kg_nodes`: entity `ent_promo_7f3a` `source_count` updated; new nodes `ent_user_9c2b`, `ent_carddeclined_1e5d`.
- `candidate_triples.subject_node_id` / `object_node_id` back-filled; `status='resolved'`.

---

### A-10: Stage 3 — KG Write (`brain/stage3_kg.py`)

**In:** `candidate_triples[status='resolved']`, `signal_clean`, `kg_nodes[entity]`.
**Processing:**

**Phase 1 — signal node UPSERT:**
```
kg_nodes INSERT:
  node_id:      "sig_4d7e…"
  node_type:    "signal"
  label:        "card_declined"           (first 120 chars of normalized_text)
  integration:  "stripe"
  stream:       "charges"
  route:        "S"
  embedding:    [0.021, -0.048, ...]      (enriched 768-d)
  provenance:   "stage3_kg"
```

**Phase 2 — edges + facts:**
- MENTIONS edge: `sig_4d7e → ent_promo_7f3a` (`promo-code`), `confidence=0.95`, `evidence_span="promo_code"`.
- MENTIONS edge: `sig_4d7e → ent_carddeclined_1e5d` (`card-declined`), `confidence=0.95`.
- REL_has_status fact: `sig_4d7e` → `kg_node_facts` row: `predicate=has_status, value="failed", evidence_span="status", confidence=0.95, check_passed="field_grounded"`.
- REL_reported_by edge: `sig_4d7e → ent_user_9c2b`, `evidence_span="email"`.

**Phase 3 — SHARED_ENTITY edges (emergent):**
Other signals also MENTION `ent_promo_7f3a` (5 total now, from 2 integrations). All pairwise SHARED_ENTITY edges are written: `sig_jira_001 — SHARED_ENTITY — sig_4d7e`, etc. This is the cross-integration glue: a Stripe charge and a Jira issue now share a direct edge because both mention the same resolved `promo-code` entity.

**Out:** `kg_nodes` (signal node), `kg_edges` (MENTIONS × 2, REL_reported_by, SHARED_ENTITY × 4 new pairs), `kg_node_facts` (has_status=failed, has_amount=4900).

---

### A-11: Stage 4 — Topic Discovery + Population (`brain/stage4_topics.py`)

**In:** All `signal_clean` (signal_id, route, normalized_text, embed_text, integration) + `kg_nodes` (signal nodes with embeddings) + `kg_edges[MENTIONS]`.

**Discovery (Phase 1):** HDBSCAN runs on the 768-d embedding matrix of T/H-route signals (rich narrative text). Route-S signals like `sig_4d7e` are not included in the HDBSCAN input — their `normalized_text` is too sparse (< 10 chars). HDBSCAN produces, among others, a cluster labeled "Promo-Code Failures at Checkout" (centroid near the promo validation error signals).

**Population (Phase 2 — entity pass):** `sig_4d7e` is a route-S signal with no HDBSCAN cluster assignment. Its entity mentions are checked: `ent_promo_7f3a` (promo-code, feature type) → votes counted per entity. `ent_promo_7f3a` has 5 HAS_TOPIC votes, 4 concentrated on topic `topic_promoerr_3a7b` ("Promo-Code Failures at Checkout") → 80% concentration ≥ 60% hub-guard threshold. `sig_4d7e` is attached to `topic_promoerr_3a7b` via entity-pass.

**Out:**
```
kg_edges INSERT:
  edge_type:  "HAS_TOPIC"
  from:       "sig_4d7e…"           (Stripe charge)
  to:         "topic_promoerr_3a7b" ("Promo-Code Failures at Checkout")
  method:     "entity"
  evidence:   "ent_promo_7f3a"
  confidence: 1.0
```

The Stripe charge now sits inside the same topic as the Jira issues about promo validation errors — connected by a grounded entity receipt, not by a heuristic.

**Final state of `sig_4d7e…` in the KG:**
- Signal node with `has_status=failed`, `has_amount=4900` facts.
- MENTIONS edges to `promo-code` (feature) and `card-declined` (bug) entity nodes.
- SHARED_ENTITY edges to other signals mentioning `promo-code` across integrations.
- HAS_TOPIC edge to "Promo-Code Failures at Checkout" (method=entity, receipt=`ent_promo_7f3a`).

---

## Journey B — Read Path: "A PM types 'why are checkouts dropping?' and gets a cited case file"

```
User (browser):  "why are checkouts dropping?"
Thread:          thread_42f86c5e
Context:         (fresh session, no prior investigation)
```

### B-1: Server receives POST /api/chat/complete

`server.py` receives the HTTP POST. `_route_chat_turn()` calls `gpt-oss-120b` (temp=0, reasoning_effort="low", max_tokens=260) with the last 7 turns. Output: `{intent: "investigation", query: "why are checkouts dropping?", scope: "fresh"}`. Route event emitted over SSE: `{"type": "route", "intent": "investigation"}`. Server escalates to `POST /api/investigate`.

---

### B-2: Investigation subprocess spawned (`brain/read/investigate_all.py`)

Server assembles context file (empty for fresh session) and spawns:

```
BRAIN_PYTHON -u -m brain.read.investigate_all
  "why are checkouts dropping?"
  --context-file /tmp/ctx_42f86c5e.txt
```

Environment pins: `BRAIN_DB=atmos_kg`, `READ_THREAD_ID=42f86c5e`, `READ_GPTOSS_MODEL=openai/gpt-oss-120b`, `READ_JURY_MODEL=ministral-3b-2512`, `READ_FINAL_MODEL=moonshotai/kimi-k2.6`.

A pump thread in `server.py` relays each `stdout.readline()` as an SSE event to the browser.

---

### B-3: R0 — Router (`brain/read/router.py`)

**In:** query = "why are checkouts dropping?", context = "".
**Processing:** Pleasantry strip → no preamble. LLM call (gpt-oss-120b, temp=1.0, reasoning_effort="high"). Reasoning streamed live to "Thinking about your question" card. Output: `{route: "investigation", confidence: 0.97}`. Safeguards: no referent phrases → not forced to chat. `_causal=True` from keyword "why".
**Out:** `route="investigation"`.
**SSE emitted:** `{"type":"stage","id":"router","status":"done","route":"investigation"}` + reasoning CoT tokens.

---

### B-4: R1 — Decompose (`brain/read/decompose.py`) + KG Load (concurrent)

Both run in parallel via `ThreadPoolExecutor`.

**R1:** gpt-oss-120b (temp=0). Cache key = `SHA256("dec|why are checkouts dropping?|…")[:22]`. Cache miss (fresh run). Output:
```
sub_questions = [
  "What recent code deploys or version changes affected the checkout flow?",
  "What error patterns are appearing in checkout-related services?",
  "Which customers or transaction types are most impacted?",
  "When did the drop begin and how does the rate compare to baseline?"
]
```
Cache written to `~/.cache/atmos_kg/dec{key}.json`.

**KG Load:** `brain/read/graph.py` checks `~/.cache/atmos_kg/kg_atmos_kg_v7.pkl`. Signature = (2148, 8392, 2876, 2182) row-count tuple → cache hit. Load time: 0.17 s. In-memory: 2,148 signal nodes, 658 entity nodes, 79 topics, 9,000+ edges, 9 MB of 768-d vectors, networkx PPR graph with trust-weighted edges.

**SSE emitted:** decompose card (4 sub-questions), KG stats line.

---

### B-5: R2 — Topic Scope (`brain/read/scope.py`)

**In:** sub_questions, KG.
**Processing:** No named integrations in query. Embed query + 4 sub-questions with EmbeddingGemma. `qvec` cosine-matched against `topic_mat` (79 × 768). Top results:

| Topic | Cosine |
|---|---|
| "Promo-Code Failures at Checkout" | 0.71 |
| "Checkout & Cart Issues" (umbrella) | 0.68 |
| "Stripe Failed Charges" | 0.62 |

Filter: all ≥ `SCOPE_MIN_TOPIC_COSINE=0.35`. Enter top 3.

`scope_signals` = union of HAS_TOPIC members of these 3 topics = 312 signal IDs (includes `sig_4d7e…` — the Stripe charge from Journey A).

**Out:** `scope = {topics: [topic_promoerr_3a7b, topic_umbrella_checkout, topic_stripe_charges], scope_signal_ids: {312 IDs}, named_integration: None}`.

---

### B-6: R3 — Anchors + Recall Universe (`brain/read/recall_universe.py`)

**In:** scope dict, KG, qvec.
**Processing:** Top-8 entity anchors by cosine: `ent_promo_7f3a` (promo-code, cos=0.68), version entity `ent_v221_8b4c` (v2.2.1V, cos=0.64), service entity `ent_checkout_svc_3e1a` (checkout-service, cos=0.61), ...

Five recall lenses built:
1. **by-text**: cosine ≥ 0.5 → 188 signals.
2. **by-reference**: no PR# or commit SHA in query → 0.
3. **by-integration**: no named tool → 0.
4. **by-entity**: BFS 2 hops from anchor entities → 478 signals (includes all signals sharing promo-code, v2.2.1V, or checkout-service entities).
5. **by-time**: densest timestamp cluster of anchor signals = March 12–18 window → 142 signals within ±12h.

Union = 1,847 signal IDs. Below `RECALL_UNIVERSE_MAX=2000` → no cap.

**Out:** `universe` = 1,847 signal IDs, `lens_stats = {text:188, ref:0, integration:0, entity:478, time:142, time_window:[March12, March18]}`.

---

### B-7: R3.5 — Preliminary Hypotheses (`brain/read/scope.py`)

**In:** query, sub_questions, topic labels, anchor labels, `cache_sig` = KG row-count hash.
**Processing:** Cache key = `SHA256("why are checkouts dropping?|{KG-sig}|gpt-oss-120b|2")[:24]`. Cache miss. K=2 samples generated concurrently:

```
Sample 0 (neutral):   H1: "A recent code change to v2.2.1V introduced a bug in promo-code validation"
                      H2: "A third-party payment processor outage caused elevated card declines"
Sample 1 (ops lens):  H1: "The cart-fix deploy (v2.2.1V) broke promo-code redemption at checkout"
                      H3: "A database migration affecting the checkout-service increased latency"
```

Dedup at cosine ≥ 0.88 → H1 from both samples merge → 3 unique hypotheses. Cached to `~/.cache/atmos_kg/hyp_{key}.json`.

**Out:** `hyps = [{id:"H1", text:"v2.2.1V introduced promo-code validation bug"}, {id:"H2", text:"third-party payment outage"}, {id:"H3", text:"DB migration increased checkout-service latency"}]`.

---

### B-8: R4 — Personalized PageRank Recall (`brain/read/ppr.py`)

**In:** networkx PPR graph (signal + entity nodes, trust-weighted edges), seeds dict (entity anchors × 1.1 + signal anchors × 1.0).
**Processing:** `networkx.pagerank(G, alpha=0.85, personalization=seeds)` run per sub-question → normalize → sum. Hub penalty (`weight /= (1 + ln(1+degree))^1.0`) prevents generic entities like `v2.2.1V` (high degree) from dominating. Wide recall fold-in: all 1,847 universe signal IDs admitted at score 0.0.

**Out:** `pool` = 200 nodes ranked by merged PPR score. Top of pool: signals from `topic_promoerr_3a7b` with SHARED_ENTITY edges to `ent_v221_8b4c`.

---

### B-9: R5 — Score + Node-Jury + Reduce

**R5a — ML scoring:** EmbeddingGemma cosine(qvec, node_emb) for all 200 pool nodes. Floor: `JURY_SCORE_FLOOR=0.45`. ~144 nodes clear the floor (pre-filter saves ~56 jury calls, −29% with provably zero loss since unrelated nodes score 0.28).

**R5b — Node-Jury (144 nodes):** For each candidate, Ministral-3B (temp=0, seed=0, max_tokens=280, json_mode) receives the node text (≤1200 chars) + H1/H2/H3 stance targets. Grounding lock enforced: if `evidence_span` is not verbatim in the node text → stance forced to neutral. Token-bucket AIMD across 3 Mistral keys; banded cascade — chunk 1 (54 nodes) → 12 new survivors → continue; chunk 2 (54 nodes) → 8 new survivors → below `JURY_CASCADE_MIN_NEW=3` threshold AND ≥ 8 total → **stop**. Total jury calls: ~91 (vs 144 without cascade = −37%).

**R5c — Reduce:** Filter: ml_score ≥ 0.45 AND consensus ≥ 0.667 AND span_grounded=True. Dedup at cosine ≥ 0.95. **Survivors: 31 nodes.** Hypothesis tally: H1 (promo-code bug) net score +18, H2 (payment outage) +3, H3 (DB migration) −2. H1 is the primary.

**SSE emitted:** Jury progress ticks (throttled 3/sec), jury-done card ("31 grounded survivors").

---

### B-10: R6 — Frontier Expansion (`brain/read/ppr.py`)

**In:** 31 survivors, `suggest_next` hints from jury (e.g., "checkout-service", "PromoValidationError"), `allowed_signals` = scope_signals (312 IDs).
**Processing:** Traverse neighbors weighted by `survivor.ml_score * edge_trust`. Frontier candidates must be in `allowed_signals` (no topic drift). Soft hint nudge: embed top-20 suggest_next → +0.3 × cosine bonus. 4 new high-value nodes added (GitHub commit mentioning `v2.2.1`, Sentry error `PromoValidationError`, 2 Amplitude events).

**Out:** 35 survivors (31 + 4 frontier additions).

---

### B-11: R5.5 — Intelligent Event Scan (`brain/read/events.py`)

**In:** KG, query, 35 survivor IDs.
**Processing:** Enumerate all event topics: "Mixpanel Purchase Events", "Checkout-PromoValidationError", "Stripe Failed Charges", "Stripe Successful Charges". K=3 concurrent LLM calls select funnel topics (both sides); union: ["Mixpanel Purchase Events", "Checkout-PromoValidationError", "Stripe Failed Charges", "Stripe Successful Charges"]. Cache hit on second run via `~/.cache/atmos_kg/evtopic_{hash}.json`.

Scope = selected topics' events ∪ survivor-connected events. `classify_events()`: deterministic vocab maps `Purchase` → success, `Checkout-PromoValidationError` → failure, `status=failed` (Stripe) → failure. Result: **427 events: 287 failures / 138 successes / 2 neutral**. Version breakdown: v2.2.1V = 183 failures (64%). Per-integration: Mixpanel (125F/63S), Amplitude (99F/75S), Stripe (63F/0S).

**SSE emitted:** Event scan card with counts.

---

### B-12: R7 — PCST Bound (`brain/read/bound.py`)

**In:** 35 survivors + 4 off-graph nodes. Prize = ml_score + 0.35×PPR_normalized + 0.10×time_decay + 0.5×consensus.
**Processing:** `steiner_tree()` on the signal+entity networkx graph. Component 1 (main): 31 survivors, cost-minimal subtree adds 9 Steiner bridge nodes (entity nodes connecting terminal signals). Bridge budget = 50 − 35 = 15 bridges; orphan pruning removes 3 bridges connecting only 1 terminal. Final subgraph: **41 nodes, 87 edges**.

**Out:** `{nodes: 41, roles: {terminals: 35, bridges: 6, off_graph: 4}, edges: 87}`.

---

### B-13: R7.5 — Detective Enrichment (`brain/read/detective.py`)

**In:** KG, evidence_pack, bound, reduced survivors.
**Processing:** `graph_chains` = 3 trust-weighted paths linking terminal pairs (e.g., `sig_github_commit → ent_v221 → sig_jira_AT355 → ent_promo_7f3a → sig_4d7e…`). Timeline built chronologically from `kg.signal_timestamp()`. Tags: GitHub commit = `pre_trigger`; Jira issue AT-355 = `causal`; Stripe charge = `impact`; Amplitude event spike = `impact`; Sentry PromoValidationError = `causal`.

**Out:** evidence_pack enriched with `graph_chains`, `timeline` (24 rows), `bound_edge_lines`, `telemetry_sample_lines`.

---

### B-14: R8 — Hypothesize (`brain/read/investigate.py`)

**In:** evidence_pack (F1–F25 refs assigned; E1–E6 telemetry), event_scan, sub_questions.
**Processing:** gpt-oss-120b (temp=0, max_tokens=900, json_mode). System prompt: cite only F#/E# refs; causation from TIMELINE; output JSON `{reasoning, primary, hypotheses[]}`.

Output:
```json
{
  "primary": "H1",
  "hypotheses": [
    {"id":"H1","statement":"The v2.2.1V cart-fix deploy broke promo-code validation at checkout",
     "evidence_for":["F3","F7","F11","E2","E4"],
     "evidence_against":["F19"],
     "assessment":"likely"},
    {"id":"H2","statement":"Third-party payment processor outage",
     "evidence_for":["F19"],
     "evidence_against":["F3","E3","E5"],
     "assessment":"ruled_out"},
    {"id":"H3","statement":"Database migration increased checkout-service latency",
     "evidence_for":[],
     "evidence_against":["F7","F11"],
     "assessment":"ruled_out"}
  ]
}
```

---

### B-15: R8.5 — Evidence Agent (`brain/read/agent.py`) + Measure Stage

**Evidence Agent:** gpt-oss-120b with tool-use (15 ReAct steps). Calls `count_events({integrations:["stripe"], time_from:"2026-03-12", time_to:"2026-03-18"})` → 63 failed charges. Calls `breakdown_events({...}, by="version", top_n=6)` → v2.2.1V = 53 of 63 failed charges. Finds 2 additional node IDs grounded by the tool receipts.

**Measure Stage:** Deterministic (zero LLM). Trigger timestamp from F3 (GitHub commit at 2026-03-14T02:17). Window: after=[2026-03-14, 2026-03-28], before=[2026-02-28, 2026-03-14].

M-lines:
```
M1: stripe records in corpus = 450; in incident window = 63 failed, 0 succeeded.
M2: mixpanel records in corpus = 2,182; in incident window = 125 failed (Purchase dropped), 63 succeeded.
M3: amplitude records in corpus = 1,847; in incident window = 99 failed, 75 succeeded.
```

Evidence frame persisted to server: `{integrations:[stripe,mixpanel,amplitude], window:{trigger_ts:"2026-03-14T02:17", after:[…], before:[…]}, measured:[M1,M2,M3]}`.

---

### B-16: R9 — Debate (`brain/read/debate.py`)

**In:** H1 statement, evidence_pack, debate model (gpt-oss-120b, temp=0).
**PM lens:** "183 of 287 failures (64%) on v2.2.1V across 3 independent tools — stripe, mixpanel, amplitude — constitutes significant multi-tool corroboration. Revenue impact is measurable (63 failed charges × $49 = $3,087 in lost transactions in the incident window)."
**Engineer lens:** "Timeline is correct: commit merged 2026-03-14T02:17, error rate rises in the 2026-03-14T06:00 hour. Mechanism: the deploy removed a validation check on promo_code length. Confound: F19 mentions a Cloudflare BGP event on 2026-03-15 — but Stripe failures begin before that event, so it is not the primary cause."
**Counter-evidence:** ["F19 Cloudflare BGP event on 2026-03-15 (post-trigger, not causal)"].
**Confidence output:** "medium" (NLI gate may suppress to medium; structural confidence floor check runs next).

---

### B-17: R10 — Synthesis (`brain/read/synthesize.py`)

**In:** evidence_pack, debate_out, stage_digests, bound.
**Processing:** `_structural_confidence(pack)` checks: v2.2.1V = 64% of 287 failures (≥85% floor not met → no override). Confidence target: "medium". Dossier assembled (50,000 char cap). kimi-k2.6 (temp=0.4, streaming CoT). 318-line reasoner prompt enforces: temporal order check (cause precedes effect), grounded F#/E# citations, mandatory falsifiers, arithmetic check.

**Output:** 4-paragraph narrative + casefile JSON trailer:

```
The checkout drop began on 2026-03-14 shortly after the v2.2.1V cart-fix deploy (F3).
Jira AT-355 (F7) and Sentry error PromoValidationError (F11) document a validation
regression that prevented promo codes from being applied at checkout. Stripe saw 63
failed charges in the incident window (M1), 84% on v2.2.1V (E4). Mixpanel shows
Purchase events dropped from a baseline of ~30/hour to ~11/hour (E2). A Cloudflare
BGP event on 2026-03-15 (F19) post-dates the failure onset and is not the primary driver.

[ROOT CAUSE] The v2.2.1V cart-fix deploy removed or broke promo-code length validation,
causing PromoValidationError to fire on checkout completion for users with active promo
codes. This accounts for the concentrated failure pattern across Stripe, Mixpanel, and
Amplitude starting within 4 hours of the deploy. (F3, F7, F11, E2, E4)

[FALSIFIER] If the Cloudflare BGP event were causal, failures would begin after 2026-03-15.
They begin on 2026-03-14 (M1, F3), ruling this out. (F19)

[CAVEAT] Confidence is medium because no explicit "was_breaking_change" field is present
in the commit payload; the causal link is correlational, not mechanistically confirmed in code.

---casefile---
{"verdict": "The v2.2.1V cart-fix deploy broke promo-code validation at checkout",
 "confidence": "medium",
 "ref_classes": {
   "F3":  "pre_trigger",
   "F7":  "causal",
   "F11": "causal",
   "F19": "falsifier",
   "E2":  "impact",
   "E4":  "impact",
   "M1":  "impact"
 }}
```

---

### B-18: R11 — NLI Gate (`brain/read/verifier.py`)

**In:** narrative + evidence facts.
**Processing:** Batched DeBERTa-MNLI (batch 16). 14 (premise, claim) pairs checked. `narrative_pass_rate = 0.71` (above `ANSWER_GROUNDING_DOWNGRADE=0.5`). `root_cause_score = 0.61` (≥ 0.5). No structural confidence floor. No downgrades triggered. Final `confidence = "medium"`, no grounding caveat.

---

### B-19: R12 — Viz Build + Report Composition + SSE delivery

**Viz builder:** `impact` panel (events > 0 ✓), `graph` panel (41 nodes, 87 edges ✓), `hypotheses` panel (3 hypotheses ✓). Total 3 panels.

**Report composer:** `archetype = "incident"`. Sections: verdict-sticky → tldr → kpis → timeline (24 rows, role-tagged) → causal (H1 narrative) → evidence (F7, F11 with spans) → territory-eng (GitHub, Sentry scope) → territory-analytics (Amplitude, Mixpanel scope) → territory-finance (Stripe, $ fields) → impact (M-lines) → ruled-out (H2, H3 from R8 ledger) → caveats → actions → coverage (18-tool strip) → appendix.

**SSE stream:** `{"type":"final","result":{…full result dict…}}` emitted.

**Server receives final result:** Persists to `chat_messages` with `investigation` JSON field. Calls `memory.casefile.store_case_file()` → `casefile_artifacts` version + `casefile_refs` index (verbatim spans per F-ref for follow-up grounding). Calls `memory.remember_turn()` in daemon thread.

**What the user sees:** Live stage cards appear as each stage completes. A 4-paragraph cited narrative with inline `(F7)/(E2)` references. Hypothesis panel (H1 primary, H2/H3 ruled out). Timeline diagram with role-tagged color badges (pre_trigger=grey, causal=red, falsifier=teal, impact=orange). 18-tool coverage strip. Confidence badge: medium.

---

## Journey C — Data Lookup: "How many Jira tickets are open?"

```
User:   "how many jira tickets are open?"
Thread: thread_42f86c5e (same thread; prior investigation cached)
```

```
POST /api/chat/complete
  │
  ▼ _route_chat_turn() → intent="lookup" (gpt-oss, temp=0)
  │
  ▼ is_datalookup("how many jira tickets are open?") → True
    (_COUNT_RX matches "how many"; _DATA_NOUN_RX matches "tickets")
  │
  ▼ Thread-local cache check:
    inv_events_42f86c5e.json → exists (investigation scope, stripe/mixpanel/amplitude events)
    Does NOT contain jira records → MISS for this query scope
  │
  ▼ Fresh lookup subprocess: python3 -m brain.read.chat_lookup
    Route decision: query names "jira" (record tool, not event tool) → agentic all-18 path
  │
  ▼ lookup_agent.run():
    _understand() → {wants_count:True, named_tools:["jira"], stream:"issues", outcome:None}
    Fast path check: MULTI path fires (single named tool, wants_count=True)
    → _detect_stream("jira","open tickets") → stream="issues"
    → search_records({integration:"jira", stream:"issues", filters:{status:"open"}, limit:500})
    → ArcadeDB query → 100 records returned (full page)
    Receipt: {tool:"search_records", integration:"jira", stream:"issues",
              filter:{status:"open"}, rows:100, sql:"SELECT…FROM signal_clean WHERE…"}
  │
  ▼ _finalize():
    answer_text = "There are 100 open Jira tickets in the knowledge graph."
    integration_counts = {"jira": 100}
    _write_lookup_cache() → lookup_events_42f86c5e.json (jira issue records)
  │
  ▼ Server streams result (verbatim=True — no chat model recompression):
    SSE: LookupTimeline card → "Jira · 100 open issues" count badge
    Answer: "There are 100 open Jira tickets in the knowledge graph."
```

**Wall clock:** ~3–5 seconds (subprocess spin-up + single ArcadeDB scan).

---

## Journey D — Web Search: "What are the latest SCA strong authentication rules in Europe?"

```
User:   "what are the latest SCA strong authentication rules in Europe?"
Thread: thread_42f86c5e
```

```
POST /api/chat/complete
  │
  ▼ _route_chat_turn() → intent="chat" (LLM judgment; "latest" + "Europe" + no internal metric)
  │
  ▼ webtool.web_enabled() → True (READ_WEB_SEARCH=1)
  ▼ route_hint("what are the latest SCA …") → {lean:"web", signal:"_TIME_RX+_EXTERNAL_KIND_RX"}
    (lean=web: "latest" matches _TIME_RX; "authentication rules" matches _EXTERNAL_KIND_RX;
     no possessive or internal metric → not lean=graph)
  ▼ Guard: grounded is None AND not route_investigation → PASS
  ▼ Dispatch: webtool.stream_web_chat(spec, msgs, last_user, thread_id)
  │
  ▼ Stage 1 — System prompt injection:
    _augment_system(msgs) prepends WEB_SYSTEM (~800 tokens):
    teaches model "SCA rules" = regulatory/external knowledge → use web_search.
  │
  ▼ Stage 2 — Tool-call loop (stream_turn_nvidia, GPT-OSS 120B):
    Turn 1: model emits tool call: web_search(query="SCA strong authentication Europe 2026", max_results=8)
            SSE: {"type":"web_query", "query":"SCA strong authentication Europe 2026"}
    _exec_tool: SearXNG GET → 8 results (titles, URLs, snippets)
            SSE: {"type":"web_sources", "sources":[{url,favicon,title}, …]}
    Turn 2: model emits tool call: read_page(url="https://eba.europa.eu/…/sca-guidelines")
            SSE: {"type":"web_read", "url":"https://eba.europa.eu/…"}
    _exec_tool: SSRF guard (rejects private IPs) → httpx GET → stripped plain text (≤6000 chars)
    Turn 3: model synthesizes prose — no tool call emitted → loop exits.
  │
  ▼ Sources footer: ["[EBA SCA Guidelines](https://eba.europa.eu/…)", …] (deduplicated, max 8)
  │
  ▼ Server receives done event → persists assistant message to chat_messages.
  │
  ▼ Frontend renders:
    Step cards: web_query card → web_sources card (with favicons) → web_read card → answer.
    Prose: 3 paragraphs on PSD2/SCA exemptions, liability shift, and 2026 EBA updates.
    Sources: numbered markdown links.
```

**Wall clock:** ~8–12 seconds (two tool round-trips + model synthesis streaming).

---

## Where each route is decided

### Primary routing (every turn)

Every chat message passes through `_route_chat_turn()` in `server.py`. This calls `gpt-oss-120b` (temp=0, reasoning_effort="low") with the last 7 conversation turns and produces `{intent, query, scope, reason}`.

| Intent | When | Path |
|---|---|---|
| `investigation` | Causal "why/what caused" questions over the user's own data | `POST /api/investigate` → subprocess `brain/read/investigate_all.py` → RJR R0–R11 |
| `lookup` | "How many / show me / list / count" questions about the user's own data | Thread cache check → in-process `datalookup.lookup()` or subprocess `chat_lookup.main()` |
| `chat` | Conversational, follow-up referents, or web-resolvable questions | `webtool.stream_web_chat()` (if web_enabled) or plain model stream with memory context |

### Follow-up referent routing (within a thread)

After a completed investigation, the server injects two blocks into every subsequent turn's system prompt:

- `[EVIDENCE FRAME]{json}` — the investigation's integrations, time window, and filter recipes.
- `[MEASURED NUMBERS]` — exact counts: total/failed/succeeded/neutral events, per-integration outcome breakdown, version breakdown, top errors.

The router recognizes referent phrases (`above investigation`, `of those`, `you found`, `dont run lookup`) via `_refs_prior` regex and forces `intent=chat`, routing to the model with the numbers blocks injected. The model reads the exact numbers from `[MEASURED NUMBERS]` rather than re-computing.

A standalone count with no referent phrase ("how many successful mixpanel events?") routes to `lookup` even mid-thread. A new causal "why" question routes to `investigation` (fresh subprocess, prior evidence frame passed as context).

### Within the investigation subprocess (R0 router)

Inside `brain/read/investigate_all.py`, R0 router applies the same four-route logic (investigation / lookup / chat / web) on the query received by the subprocess. This allows questions that arrive via `/api/investigate` (e.g., forwarded from the chat shell) to be re-routed to the correct handler — for example, a follow-up count inside an investigation context routes to the fast lookup agent rather than re-running the full RJR pipeline. `READ_FORCE_ROUTE` env var (set by the server) overrides R0 when an explicit route is already known.





# Memory System & Server Boundary — How Output Reaches the User

The memory system and server boundary together form the layer that remembers what has been learned and delivers every subsystem's output to the user's browser in real time. The memory package (`memory/`) implements nine tiers of persistent AI chat memory — durable facts about the user, session compaction, a synthesized profile, versioned investigation case files, deterministic span grounding, a reference index, a commitment ledger, a freshness bridge, and P2-safe cross-session episodic recall — all stored in ArcadeDB (the `atmos` chat database, never the `atmos_kg` knowledge graph). These tiers are assembled once per turn into a structured context block that is prepended to the language model's system prompt, grounding every reply in what was actually measured rather than what a model might fabricate.

The server boundary (`server.py`) is the HTTP and SSE layer that coordinates five major API clusters: the chat responder (`POST /api/chat/complete`), the investigation orchestrator (`POST /api/investigate`), the graph explorer (`GET /api/graph*`), the brain pipeline controller (`POST /api/brain/run` / `GET /api/brain/status`), and the pipeline trace walkthrough (`GET /api/brain/trace`). All of these stream their results over Server-Sent Events so the frontend receives live updates — reasoning tokens, stage cards, jury progress ticks, step markers — rather than waiting for a single large response. The server enforces a strict read/write boundary: the chat and investigation routes read `atmos_kg` but never write to it; all persistence stays in `atmos`.

The headline capability is that a user asking "of those successful events, how many were from Stripe?" immediately gets the exact number from the cached investigation scope rather than a re-computed, potentially inconsistent figure. This is enforced by the memory system injecting the prior investigation's measured counts (`[MEASURED NUMBERS]` block) and evidence frame (`[EVIDENCE FRAME]` block) into every follow-up's system prompt, combined with the server's thread-aware intent router that recognizes referent phrases and routes them to the chat path (which reads cached numbers) rather than triggering a fresh corpus scan.

The tech stack is entirely open-source and zero per-call-cost: ArcadeDB (self-hosted graph/document store, `atmos` for chat state, `atmos_kg` for the knowledge graph), EmbeddingGemma-308M (768-d, MPS on M4, shared with the write path for a unified vector space), gpt-oss-120b via NVIDIA free endpoint (fact extraction, reconciliation, session compaction, profile synthesis), and a mix of ministral-3b-2512 (jury) and moonshotai/kimi-k2.6 or mistral-medium-2505 (synthesis) for investigation stages. No Redis, no external vector database, no Anthropic or OpenAI API calls.

---

## Data flow at a glance

```
1.  User sends a chat message
        in: HTTP POST /api/chat/complete  {messages, model, thread_id, deep}
        out: intent ∈ {investigation, lookup, chat}

2.  Intent router (gpt-oss @ temp=0, last 7 turns)
        in: last user message + conversation history slice
        out: {intent, query, scope, reason}

3a. [investigation path] Escalate → POST /api/investigate
        in: query, context, thread_id, force_route
        out: SSE stream of stage cards + final result JSON

3b. [lookup path — prior scope] In-process cache filter
        in: scoped event cache (~/.cache/atmos_kg/inv_events_<tid>.json)
        out: {answer_text, steps} or cache miss

3c. [lookup path — fresh] Subprocess chat_lookup
        in: subprocess python3 -m brain.read.chat_lookup
        out: NDJSON steps + ###CHATLK### final answer

3d. [chat path] Memory context fold + model stream
        in: prior investigation context + memory facts block
        out: streamed reasoning + content tokens

4.  Memory recall (before model call)
        in: thread_id, last user message
        out: [USER PROFILE] + [WHAT YOU REMEMBER] + [EARLIER IN CONVERSATION]
              + [ACTIVE INVESTIGATION] + [CASE-FILE EVIDENCE] blocks

5.  Model streaming
        in: system prompt (with memory blocks) + conversation messages
        out: SSE {type:reasoning|content, delta} tokens

6.  Persistence (after streaming completes)
        in: finished answer text + investigation result
        out: chat_messages row + memory_facts updates + casefile_artifacts row

7.  Case-file store (investigation path)
        in: full result dict from brain/read/investigate_all
        out: handle (UUID5), casefile_artifacts version, casefile_refs index

8.  Follow-up grounding (next turn, if active case file)
        in: thread_id, new user query
        out: top-k verbatim spans from casefile_refs + confidence ceiling

9.  Freshness check (lazy, before each follow-up)
        in: cited node_ids from casefile_artifacts
        out: "fresh" | "stale" | "unknown" (re-resolved against atmos_kg.kg_nodes)

10. SSE stream → browser
        in: all events from steps 3–5
        out: live stage cards, lookup timelines, reasoning dropdowns, streamed answer
```

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                              USER BROWSER                                    │
│   chat message ──────────────────────────────────────────────────────────►  │
│   ◄──── SSE: start · route · step · search · reasoning · content · done ──── │
└────────────────────────────────┬─────────────────────────────────────────────┘
                                 │ POST /api/chat/complete
                                 ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                          server.py  (Flask, .venv)                           │
│                                                                              │
│  ┌─────────────────────────────────────────────────────────────────────────┐ │
│  │ _route_chat_turn()  gpt-oss @ temp=0, last 7 turns                      │ │
│  │   intent=investigation → SSE route event → /api/investigate             │ │
│  │   intent=lookup      → cache filter or fresh subprocess                 │ │
│  │   intent=chat        → memory recall → model stream                     │ │
│  └─────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│  memory.recall_context(thread_id, query)                                     │
│    └─► [USER PROFILE] + [FACTS] + [COMPACTION] + [ACTIVE INVESTIGATION]      │
│         + [CASE-FILE EVIDENCE spans]                                         │
│                                                                              │
│  _stream_nvidia() / _stream_gemini()  ──────────────► SSE content tokens     │
│                                                                              │
│  memory.remember_turn()  [daemon thread, after response]                     │
└──────────────┬──────────────────────────────────────────────────────────────┘
               │ subprocess (system python3)
               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│              brain/read/investigate_all  (atmos_kg, PURE READ)               │
│  R0 router → R1 decompose → R2/R3 scope → R4 PPR → R5 Node-Jury             │
│  → R6 consensus → R7 PCST → R8 hypothesize → R9 debate → R10 synthesis      │
│  → R11 NLI gate  ──────────► SSE stage cards + final result JSON            │
└──────────────────────────────────────────────────────────────────────────────┘
               │ result dict
               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│              memory/  (ArcadeDB atmos, .venv)                                │
│  casefile.store_case_file()  →  casefile_artifacts + casefile_refs           │
│  freshness.check_freshness() →  re-resolves node_ids vs atmos_kg.kg_nodes    │
│  grounding.ground_followup() →  top-k spans + confidence ceiling             │
│  episodic.record()           →  P2-safe question+intent fingerprint          │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## Stages in detail

### Stage 1 — Intent Router (`_route_chat_turn`)

**Input:** Last user message string + up to 7 prior conversation turns from the in-flight `messages` list. Optional `thread_id` for scope detection.

**Processing:** Sends a low-latency LLM call to `openai/gpt-oss-120b` at `temp=0`, `reasoning_effort="low"`, `max_tokens=CHAT_ROUTER_MAX_TOKENS` (default 260). The prompt asks for a JSON object `{intent, query, scope, reason}`. Intent values are `investigation` (deep multi-step RJR), `lookup` (data fetch against the KG), or `chat` (conversational reply). Scope values are `fresh` (new KG traversal) or `prior_result` (answer from the thread's cached investigation scope). The `query` field is the router's optional restatement of the user's question; for `scope=fresh` the server discards this rewrite and uses the user's original words to avoid silent filter loss. Fallback regex routes handle model unavailability: `_INV_HINT_RX` catches root-cause keywords, `_REFERENT_RX` + `_PRIOR_RESULT_RX` catch referent phrases like "of those", "from above", "from the report", "dont run lookup". Exact greetings and acks (`hi`, `thanks`, `ok`) bypass the LLM call entirely via a trivial-chat shortcut.

**Output:** `{intent, query, scope, reason}` dict.

**Connects to:** Investigation escalation (3a), lookup paths (3b/3c), or chat memory fold (3d).

---

### Stage 2 — Investigation Endpoint (`POST /api/investigate`)

**Input:**
- `query` (string) — the user's causal question
- `context` (string, optional) — conversation history snippet
- `thread_id` (string, optional) — chat thread; created if absent
- `force_route` (string, optional) — one of `investigation|lookup|chat`, overrides the R0 router inside the subprocess

Prior investigation frame and measured numbers are read from `chat_messages.investigation` JSON field (most recent 5 messages with that field), then packed into a temp context file (max `READ_CONTEXT_MAX_CHARS` = 32000 chars user context + 5KB frame + 6KB measured numbers JSON).

**Processing:**

*Thread setup:* If no `thread_id`, create a UUID + auto-title via Mistral-Small (temp=0, max 24 tokens, with regex fallback). Save the user message to `chat_messages` with `seq = int(time.time() * 1_000_000)` microsecond tiebreaker.

*Context assembly:* Query the thread's most recent investigation to extract `evidence_frame` (integrations, time window, filter recipes) and `events` (exact counts: `total_events`, `failure_events`, `success_events`, `by_integration_outcome`, `success_by_name`, `version_breakdown`, `top_errors`). Write both as `[EVIDENCE FRAME]` and `[MEASURED NUMBERS]` blocks to a temp file passed via `--context-file`.

*Process spawn:* `subprocess.Popen(["BRAIN_PYTHON", "-u", "-m", "brain.read.investigate_all", query, "--context-file", ctx_path], start_new_session=True, stdout=PIPE, stderr=PIPE, env=_inv_env)`. The `_inv_env` dict pins: `BRAIN_DB=atmos_kg`, `READ_THREAD_ID=<thread_id>`, `READ_FORCE_ROUTE=<force_route>`, `READ_GPTOSS_MODEL=openai/gpt-oss-120b`, `READ_JURY_MODEL=ministral-3b-2512`, `READ_FINAL_MODEL=moonshotai/kimi-k2.6`, `READ_SERVER_SPAWN=1`, `PYTHONUNBUFFERED=1`. Model pinning shields against stale shell-exported `READ_*_MODEL` vars from prior sessions.

*Stream relay:* A pump daemon thread reads `proc.stdout.readline()` (never `for line in` — that buffers ~8KB causing lurch) and enqueues to `_q`. The main generator polls with `_ka` keepalive timeout (default `READ_SSE_KEEPALIVE_SEC` = 10s), emitting SSE keepalive comments during quiet stages (synthesis produces no events for 1–2 min). Jury progress ticks are throttled to ~3/sec (0.33s intervals) to prevent browser SSE reader stalls. `type=="stage"` events are upserted into a `stages` list. `type=="final"` is the authoritative result; `type=="answer_ready"` is a fallback.

*Disconnect safety:* If the client disconnects mid-run and no final result has arrived, a `_drain_and_persist` daemon thread keeps reading stdout until `final` or timeout (`READ_DETACH_DRAIN_MAX_SEC` = 900s), then persists the answer. This prevents losing 95%-complete investigations due to SSE proxy timeouts, tab closes, or HMR remounts.

*Persistence:* In the `finally` block, `_persist_turn()` saves the assistant message to `chat_messages` with `investigation` JSON (kind, thinkingSeconds, stages list, full result dict). Then calls `memory.store_case_file(thread_id, result)` to persist the case file for follow-up grounding.

**Output:** SSE events: `{type:"started"}` → `{type:"thread", thread_id, title}` → `{type:"stage", stage, title, cot, summary, detail}` (×N) → `{type:"progress", done, total}` (jury, throttled) → `{type:"final", result}` → `{type:"saved", thread_id, thinkingSeconds}`. DB writes: `chat_conversations` (thread row), `chat_messages` (user + assistant with full `investigation` JSON), `casefile_artifacts` (via `memory.store_case_file`).

**Connects to:** The subprocess `brain.read.investigate_all` (RJR R0–R11); the memory case-file store (Stage 7); the frontend investigation renderer.

---

### Stage 3 — Chat Endpoint (`POST /api/chat/complete`)

**Input:**
- `messages: list` — conversation history (role/content pairs)
- `model: str` — one of `gpt-oss-120b`, `kimi-k2.6`, `glm-5.1`, `gemini-3.1-flash-lite` (default `gpt-oss-120b`)
- `thread_id: str | None` — enables memory + follow-up context
- `deep: bool` — opt-in parallel deep-research web mode

**Processing:**

After the intent router (Stage 1) returns:

*Lookup — prior scope (cache filter):* If `intent=lookup`, `scope=prior_result`, not `force_fresh` — call `memory.data_lookup(thread_id, effective_q)`. Reads cached scoped-event JSON (`~/.cache/atmos_kg/inv_events_<tid>.json` or `lookup_events_<tid>.json`), filters by integration/stream/keywords in-process (~50ms, no subprocess). Returns `{answer_text, steps}` or `None` on cache miss.

*Lookup — fresh (subprocess):* `_chat_fresh_lookup_stream()` spawns `python3 -m brain.read.chat_lookup` with `BRAIN_DB=atmos_kg`, `PYTHONUNBUFFERED=1`, `READ_THREAD_ID`, timeout `CHAT_LOOKUP_TIMEOUT` (default 90s). Relays NDJSON lines: `{type:"step"}` lines emit SSE step markers (lookup timeline progress); `###CHATLK###`-prefixed lines carry the final answer JSON with `verbatim` flag. If `verbatim=true`, the agent's already-reasoned answer is streamed as-is without model recompression (bypasses the NVIDIA/Gemini call entirely).

*Chat — memory context fold:* If no data answer and not escalated: call `_thread_investigation_context(thread_id, max_chars=32000)` to fetch the full prior investigation (answer + stage CoT + measured numbers), then call `memory.recall_context(thread_id, last_user_message)` for durable facts. Both are prepended to the system prompt. The `[GROUNDED DATA]` block, when present, carries an explicit instruction: "NEVER invent others" and "use these EXACT numbers." The system prompt forbids fallback to generic advice when grounded data is present.

*Web search (additive, optional):* If `webtool.web_enabled()` (requires `READ_WEB_SEARXNG_URL` env var) and no grounded data and not an investigation — call `webtool.stream_web_chat(spec, msgs, last_user, thread_id)`. The model receives `web_search(query, max_results, time_range)` and `read_page(url)` tools and decides autonomously when to use them. Streams `{type:"search", query, sources}` → `{type:"content", delta}`. Gracefully degrades to plain streaming on failure.

*Model streaming:*
- NVIDIA (`gpt-oss-120b`, `kimi-k2.6`, `glm-5.1`): `_stream_nvidia()` — OpenAI-compatible streaming. gpt-oss uses `reasoning_effort="medium"`, max_tokens 131072; kimi direct generation max_tokens 262144; glm uses `chat_template_kwargs={"enable_thinking": True}` max_tokens 131072.
- Gemini (`gemini-3.1-flash-lite`): `_stream_gemini()` — native v1beta endpoint, `thinkingConfig={"thinkingLevel":"high","includeThoughts":True}`, max_tokens 65536. Deserializes SSE as balanced JSON objects to handle newlines in thought summaries. Parts tagged `part.thought=true` are yielded as `reasoning`.

Both return `(type, delta_text)` tuples where type is `"reasoning"` or `"content"`.

*Memory persistence (background):* After streaming completes, a daemon thread calls `memory.remember_turn(thread_id, last_user, answer_text)`.

**Output:** SSE stream to the browser (see "What the user sees"). DB writes: `chat_messages` row via `save_message()` with `seq` microsecond tiebreaker; memory facts updates via background daemon.

**Connects to:** Memory recall (Stage 4), model streaming (Stage 5), persistence (Stage 6).

---

### Stage 4 — Memory Recall (`recall_context`)

**Input:** `thread_id` (string), `query` (string — the current user message).

**Processing:** Builds a multi-block context string in stable order. Each tier is wrapped in try-except; failures are logged and skipped — a cold embedder never breaks the turn.

**[USER PROFILE]:** Read from `memory_profile` table (one row per user). Synthesized bio of 2–4 sentences (built only when facts change, via `profile.rebuild()`). If absent, tier is skipped.

**[WHAT YOU REMEMBER ABOUT THE USER]:** Read from `memory_facts` table. Embed the query via EmbeddingGemma-308M (768-d, L2-normalized; reused from `brain.embedder`). Rank all stored facts by cosine similarity with gentle recency decay: `score = cosine * max(0.5, 0.5^(age_days / FACT_HALFLIFE_DAYS))` where `FACT_HALFLIFE_DAYS` defaults to 120. Keep top `MEMORY_RECALL_K` (default 6) facts with cosine ≥ `MEMORY_RECALL_FLOOR` (default 0.38; measured on real pairs: 0.39–0.56 related, 0.22 unrelated).

**[EARLIER IN THIS CONVERSATION]:** Read turns from `chat_messages`. If the thread has more than `SESSION_TURNS` (default 20) turns in the working window and total count > `COMPACT_AFTER` (default 24), call `maybe_compact(thread_id)`: read older turns, fold them via gpt-oss-120b (temp=0.2, max 400 tokens) into a rolling summary, append to `memory_compaction` table. Serve the compaction summary (if any) as this block.

**[ACTIVE INVESTIGATION]:** Call `casefile.active_pin(thread_id)` → if an active case file exists, call `freshness.check_freshness(thread_id)` (Stage 9). If stale, serve a "[ACTIVE INVESTIGATION — STALE]" notice. If fresh, serve the compact case-file header (~300 tokens, `MEMORY_HEADER_MAX_CHARS` = 1200 chars): hypothesis (framed as query-time, never asserted fact), confidence, scope (integrations + window), measured counts, cited node-ids (first 8 + total count), grounding rule.

**[CASE-FILE EVIDENCE]:** Call `grounding.ground_followup(thread_id, query)` (Stage 8). If the return mode is `"grounded"`, inject top-k verbatim spans from `casefile_refs` with confidence ceiling and ruled-out list. If `"header_only"`, inject only the header with an explicit abstention instruction. If `"stale"` or `None`, inject a stale notice or nothing respectively.

**[P2-SAFE EPISODIC ADVISORY]:** Only when no active case file. Call `episodic.recall(query)` — cosine-rank past investigations in `episodic_investigations` with floor `MEMORY_EPISODIC_FLOOR` (default 0.55), staleness-checked, top 3 returned as `[{question, handle, fresh}]`. Displayed as advisory only; no conclusions ever included.

**Output:** Multi-block string (may be empty `''`). Injected as the opening block of the model's system prompt.

**Connects to:** Model streaming (Stage 5); grounding module (Stage 8); freshness bridge (Stage 9).

---

### Stage 5 — Model Streaming (`_stream_nvidia` / `_stream_gemini`)

**Input:** Assembled `messages` list with memory blocks prepended as system content. Model ID from the request.

**Processing:** HTTP streaming POST to the appropriate provider. Delta chunks are accumulated into `acc` list in parallel with SSE emission. Reasoning chunks (`reasoning_content` field from gpt-oss, `part.thought=true` from Gemini) are tagged `type="reasoning"`. Answer chunks are tagged `type="content"`. On stream end, emit `{type:"done"}`.

Model settings:
- `openai/gpt-oss-120b` (NVIDIA): router/contextualizer at `reasoning_effort="low"`, chat at `reasoning_effort="medium"`, `temperature=CHAT_TEMPERATURE` (default 0.6), max_tokens 131072
- `moonshotai/kimi-k2.6` (NVIDIA): direct generation, max_tokens 262144
- `THUDM/glm-z1-rumination-32b` mapped as `glm-5.1`: `enable_thinking=True`, max_tokens 131072
- `gemini-3.1-flash-lite` (Google v1beta): `thinkingLevel="high"`, `includeThoughts=True`, max_tokens 65536
- Thread title generation: `mistral-small-2506`, temp=0, max 24 tokens

**Output:** `(type, delta_text)` tuple stream → forwarded as SSE events `{type:"reasoning"|"content", delta}`.

**Connects to:** SSE relay to browser (Stage 10); accumulator for persistence (Stage 6).

---

### Stage 6 — Persistence (`save_message` + `remember_turn`)

**Input:** Completed `answer_text` (joined `acc` list), `thread_id`, prior user message, optional `investigation` dict from the RJR run.

**Processing:**

*Synchronous (before generator close):* `save_message(thread_id, role, text, investigation=None)` — INSERT into `chat_messages`: `id` (UUID), `conversation_id` (= thread_id), `role` (`user` or `assistant`), `text`, `investigation` (full JSON if RJR), `token_count`, `attachments`, `created_at`, `seq = int(time.time() * 1_000_000)`. The microsecond `seq` field fixes same-second message reversal. The `investigation` JSON carries: `kind="rjr"`, `thinkingSeconds`, `stages[]`, `result` (with `route`, `query`, `confidence`, `caveat`, `answer`, `evidence_frame`, `events` breakdown).

*Background daemon:* `memory.remember_turn(thread_id, user_text, assistant_text)`:
1. `extract()` — prompt gpt-oss-120b (temp=0.2, max `MAX_FACTS_PER_TURN` = 5 facts) with `_EXTRACT_SYS` to pull durable facts (role, preferences, stable work context; ignores transient Q&A and greetings).
2. `_reconcile()` — embed each candidate, find related existing facts by cosine ≥ `MEMORY_SAME_SUBJECT` (default 0.60), then prompt gpt-oss-120b (temp=0.2, max 900 tokens) with `_RECONCILE_SYS` to classify each as ADD / UPDATE / DELETE / NOOP.
3. `_apply()` — ADD: embed + check cosine ≥ `MEMORY_DEDUP` (default 0.92) against all existing vectors as near-duplicate safety net, then INSERT into `memory_facts`. UPDATE: re-embed + UPDATE existing row. DELETE: DELETE row. All writes include `now()` UTC timestamp.
4. If facts changed: `profile.rebuild()` — read ALL facts, prompt gpt-oss-120b to synthesize 2–4 sentence bio, cap at `PROFILE_MAX_CHARS` (default 700), UPSERT into `memory_profile`.

**Output:** `chat_messages` row (blocking); `memory_facts` / `memory_profile` / `memory_compaction` updates (background). Return value of `remember_turn` is the count of changed facts (`+A ~U -D`), logged but not returned to the user.

**Connects to:** Future turns' memory recall (Stage 4); case-file store (Stage 7) triggered separately for investigation results.

---

### Stage 7 — Case-File Store (`casefile.store_case_file`)

**Input:** `thread_id` (string), `payload` (dict from `brain/read/investigate_all`). Payload keys: `query`, `answer`, `root_cause`, `confidence`, `caveat`, `evidence_chain` (list: `claim`, `cite`, `node_id`, `timestamp`), `evidence_payload` (multiline tagged string), `timeline` (list: `id`, `label`, `time`, `source`, `ref`), `ruled_out` (list: `hypothesis`, `why`), `counter_evidence`, `events` (dict: `total_events`, `failure_events`, `success_events`, `by_integration_outcome`), `evidence_frame` (dict: `integrations`, `window`, `recipes`), `subgraph` (dict: `nodes` list of `id`, `label`, `integration`, `stream`), `missing_data`.

**Processing:**

*Handle generation:* `uuid.uuid5(uuid.NAMESPACE_URL, f"{thread_id}:{query}")[:16]` — deterministic 16-char hex. Same (thread, query) pair always yields the same handle across runs.

*Version management:* Query `casefile_artifacts` for the highest existing version of this handle; new version = max + 1 (or 1 if first).

*Trust-class stratification:* Split payload into:
- **GROUNDED** (citable substrate): `evidence_chain`, `timeline`, `events`, `ruled_out`, `counter_evidence`, `evidence_payload`, `evidence_frame`, `nodes` (from subgraph), `ref_classes`, `confidence`, `caveat`.
- **DISPLAY-ONLY** (never cited in follow-ups): `answer`, `root_cause`, `synth_reasoning`, `hypotheses`, charts.

*Header generation (`case_file_header`):* Compact ~300-token orientation string (capped at `MEMORY_HEADER_MAX_CHARS` = 1200 chars): question, root_cause/answer first line framed as "query-time hypothesis, never asserted fact", confidence + caveat, integrations + window scope, measured totals/failures/successes, cited node-ids (first 8 + count), grounding rule stamp.

*Cited node-ids extraction (`casefile.cited_node_ids`):* Prefer `evidence_chain[].node_id` + `timeline[].id`; fall back to `subgraph.nodes[].id`. Deduplicated, ordered list.

*DB write:* Mark prior active case file for this `thread_id` `is_active=false`. INSERT into `casefile_artifacts`: `id` (UUID), `handle`, `thread_id`, `version`, `payload` (full JSON), `grounded` (trust-class JSON), `header`, `node_ids` (JSON list, freshness key), `confidence`, `stale=false`, `is_active=true`, `created_at` (ISO 8601 UTC).

*Downstream triggers (best-effort):*
- `refs.index_case_file(handle, version, payload)` — flatten grounded substrate into `casefile_refs`.
- If `version > 1`: `freshness.record_supersession(handle, version)` — compute diffs on confidence, root_cause (first 140 chars), and event counts vs prior version; store as `supersedes_diff` JSON on the new artifact row.
- Daemon thread: `episodic.record(thread_id, payload, handle)`.

**Output:** Handle string (16-char hex), stable across all versions of that (thread, query) pair. Side effects: `casefile_artifacts` row, `casefile_refs` rows, `casefile_ledger` primed for follow-ups, optional `episodic_investigations` row.

**Connects to:** Reference indexer (Stage 7b), freshness bridge (Stage 9), grounding module (Stage 8), episodic recall.

---

### Stage 7b — Reference Indexer (`refs.index_case_file`)

**Input:** `handle`, `version`, `payload` (the same grounded substrate).

**Processing:** DELETE prior rows for (handle, version) first (re-indexing safety). Then batch INSERT into `casefile_refs`:

- **Evidence chain claims:** iterate `evidence_chain` → extract `cite` (ref tag like `F2`), `node_id`, `claim` text (quote), `timestamp`; kind=`"claim"`.
- **Evidence payload spans:** parse multiline `evidence_payload` string via regex `\[([^\]]+)\]\s*(.+?)\s*\(([EF]\d+)\)\s*$` → extract source (brackets), span text, ref tag (`E#`/`F#`); kind=`"span"`.
- **Timeline rows:** iterate `timeline` → `ref`, `id`, `label` (quote), `time`, `source`; kind=`"timeline"`.
- **Subgraph nodes:** iterate `subgraph.nodes` → `id`, `label`, source=integration/stream joined; kind=`"node"`.

Each row: `id` (UUID), `handle`, `version`, `ref` (tag like F2), `node_id` (optional), `quote` (first 2000 chars), `ts`, `source`, `kind`.

**Output:** N rows in `casefile_refs`, one per native ref. Pure deterministic parse — no ML, no LLM.

**Connects to:** Grounding span selection (Stage 8) which reads this table.

---

### Stage 8 — Follow-up Grounding (`grounding.ground_followup`)

**Input:** `thread_id` (string), `query` (string — the user's follow-up message).

**Processing:**

*Pin the active case file:* `casefile.active_pin(thread_id)` → `{handle, version, stale}` or None. One version pinned for the entire turn (prevents mid-turn version mixing if a concurrent investigation completes).

*Freshness gate:* If `pin.stale == true`, return mode `"stale"` with a re-investigation notice.

*Span selection (`grounding.select_spans`):*
- Query `casefile_refs` for all rows matching (handle, version) with non-empty `quote`.
- If EmbeddingGemma is ready: embed each quote via `embed_many(texts)` (batch call, vectors cached in-process per handle+version), rank by cosine similarity to query vector; dedup on first 120 chars lowercased of quote text; take top `MEMORY_SPAN_BUDGET` (= `SPAN_BUDGET` default 6, tunable via `MEMORY_SPAN_BUDGET` env).
- If model cold: fallback to deterministic order (kind != claim first, then by ref tag). `embed.warm_async()` is kicked for the next turn.

*Evidence block construction:* Format as `[CASE-FILE EVIDENCE — answer the follow-up ONLY from these verbatim spans; cite each by its (ref); if they don't cover the question, say so plainly]`. Each span: `(F2)[integration/stream] verbatim quote`. Append confidence ceiling: "do NOT claim higher than '{confidence}' confidence". Append ruled-out list: "RULED OUT (do NOT present as the cause): X; Y; Z".

*Ledger recording (`grounding.ledger_record`):* INSERT into `casefile_ledger`: `id` (UUID), `handle`, `version`, `node_ids` (comma-delimited cited node-ids from selected spans), `confidence`, `created_at`. Append-only; enables consistency audits.

*Return modes:*
- `"grounded"` — evidence block + spans + confidence ceiling + ruled-out list
- `"header_only"` — no usable spans, active case file exists; rely on header + explicit abstention
- `"stale"` — stale notice, suggest re-investigation
- `None` — no active case file, normal chat

**Output:** `{mode, pin, spans, block, confidence}` dict (or `None`). Injected into system prompt by `recall_context` (Stage 4).

**Connects to:** Memory recall injection (Stage 4); ledger for audit; freshness bridge (Stage 9).

---

### Stage 9 — Freshness Bridge (`freshness.check_freshness`)

**Input:** `thread_id` (string). Internally reads `casefile_artifacts.node_ids` for the active pin.

**Processing:**

*Cited node-ids:* From `casefile_artifacts`, via `casefile.cited_node_ids(payload)`. Prefers `evidence_chain[].node_id` + `timeline[].id`; falls back to `subgraph.nodes[].id`. Deduplicated ordered list.

*KG re-resolve:* Query `kg_nodes` in read-only `atmos_kg` database (via `arcade_kg()`) — `SELECT node_id FROM kg_nodes WHERE node_id IN [...]` — to check which node-ids still exist. Catch all exceptions → return `"unknown"` (never falsely invalidate on transient KG errors).

*Staleness decision:* `missing_fraction = len(missing_nodes) / max(1, len(all_node_ids))`. If `missing_fraction > MEMORY_FRESH_MAX_MISSING` (default 0.20): call `freshness.mark_stale(handle, version)` → UPDATE `casefile_artifacts SET stale=true`. A pure prose jitter, model wording change, or small count shift with node-ids intact does NOT trigger staleness.

*Supersession note (`freshness.supersession_note`):* If `version > 1`, compute diff vs prior version on confidence, root_cause (first 140 chars), and event counts. Store as `supersedes_diff` JSON. Return human note: "This replaced an earlier version — confidence high→medium, primary hypothesis changed, measured counts changed." Empty string if no diff.

**Output:** Status `"fresh"` | `"stale"` | `"unknown"` | `None`. Side effect: may set `casefile_artifacts.stale=true`.

**Connects to:** Grounding module (Stage 8) which gates on stale status; memory recall (Stage 4) which serves a stale notice instead of the active header.

---

### Stage 9b — Episodic Digest (`episodic.record` / `episodic.recall`)

**Record side (daemon thread, non-blocking):**

**Input:** `thread_id`, `payload` (investigation result), `handle` (computed stable UUID5).

**Processing:** Extract `payload.query` (must be non-empty). Embed via EmbeddingGemma → store as JSON-serialized float32 vector. Extract `cited_node_ids` fingerprint (same logic as freshness). INSERT into `episodic_investigations`: `id` (UUID), `user_id` (`MEMORY_USER_ID` env, default `"default"`), `thread_id`, `question`, `intent` (vector JSON), `node_fingerprint` (node-ids JSON), `handle`, `created_at`.

**By schema design: zero causal/confidence columns exist** in `episodic_investigations`. Stale conclusions cannot leak.

**Recall side:**

**Input:** New user question Q (not a follow-up).

**Processing:** Embed Q → cosine-rank all past investigations in `episodic_investigations` by `intent` vector similarity. Filter to cosine ≥ `MEMORY_EPISODIC_FLOOR` (default 0.55, tunable via `MEMORY_EPISODIC_FLOOR` env). Deduplicate by handle (one per case-file). Staleness-check: call `freshness._present()` to re-verify each candidate's `node_fingerprint` against current KG — flag if >20% nodes gone. Return top 3 as `[{question, handle, fresh}]`.

**Output:** Advisory list only. Surfaced in recall_context as `[PRIOR INVESTIGATIONS] Previously investigated: '...' → case file abc123 (may be superseded)`. Never merged into active grounding; never includes cause or confidence.

**Connects to:** Memory recall (Stage 4) which injects the advisory when no active case file exists.

---

### Stage 10 — Graph Explorer (`GET /api/graph*`)

**Input:** Query parameters: `integrations` (csv), `node_types` (csv), `entity_types` (csv), `edge_types` (csv), `search` (string), `limit` (int, default 350, capped 5000). Node detail: path param `node_id`.

**Database tables read (ArcadeDB, `atmos_kg`):** `kg_nodes` (VERTEX: `node_id`, `node_type`, `entity_type`, `label`, `integration`, `stream`, `source_count`, degree computed as `both().size()`), `kg_edges` (EDGE: `outV()`/`inV()` node-ids, `edge_type`, `predicate`), `kg_node_facts` (`node_id`, `predicate`, `value`, `evidence_span`, `confidence`), `entity_resolution_map`, `signal_clean` (`normalized_text`, `route`, `embed_text`), `integration_raw` (raw payload, for node detail).

**Processing — FOCUS+CONNECT model:**

*No filter (overview):* Load up to 800 topic/umbrella nodes (ordered by degree DESC, reserve ~⅓ of limit). Load top-degree nodes across full graph to fill ~⅔ of budget. Re-attach topic members (1-hop HAS_TOPIC) within remaining ⅓ budget, round-robin per topic so every shown topic has ≥1 visible member.

*With filters (seed + neighbor-expand):* Seed phase: build WHERE clause from active filters, fetch up to 75% of budget sorted by degree DESC, mark `truncated=true` if cap hit. Expand phase: for each seed, query `SELECT outV()/inV() FROM kg_edges WHERE outV()/inV() IN [seed_ids]`; honor edge-type filter; apply `expand_ok(node)` guard (node-type filter is absolute; entity-type/integration filters imply their node types — prevents cross-tool leakage via expansion). Cap to remaining budget.

*Edge queries:* Among selected nodes only. Paginated `SKIP 0 LIMIT 10000` up to 2M rows scanned.

*Label hygiene (`_node_label`):* Strip leaked markdown (`**…**` from LLM-generated topic names); word-boundary truncate at 120 chars (rightmost space ≤ 120 as cut point, prevents mid-word chops — the "letters not complete" bug fix).

**ArcadeDB quirk:** edge endpoint access in SELECT/WHERE must use `outV()`/`inV()` functions — `out.x`/`in.x` silently return null.

*`GET /api/graph/meta`:* Returns counts of integrations, node_types, entity_types, edge_types, and totals from live DB queries.

*`GET /api/graph/node/{node_id}`:* Returns node row + outbound + inbound neighbors (capped 200) + facts (capped 100) + source payload (from `signal_clean.normalized_text` + `integration_raw` raw payload).

**Output:** JSON `{nodes[], links[], truncated}` for graph, `{integrations[], node_types[], entity_types[], edge_types[], totals}` for meta, `{node, outbound[], inbound[], facts[], source}` for node detail.

**Connects to:** Frontend Graph section (`components/GraphPage.js`, `lib/graphApi.js`).

---

### Stage 11 — Brain Pipeline Control (`POST /api/brain/run` / `GET /api/brain/status`)

**Input (`/api/brain/run`):** No body. Pre-checks: read `integration_raw` count from `atmos_kg`; read `brain_status` singleton doc for `running=true` + `_pid_alive(recorded_pid)` check (uses `os.kill(pid, 0)`).

**Processing:** UPSERT `brain_status` with `running=true` optimistically (double-click guard — a second fast click sees this and returns `already_running`). Stale marker recovery: if recorded pid is gone or marker is >120s old with no pid, clear the marker and proceed. Spawn: `Popen([BRAIN_PYTHON, "-u", "-m", "brain.run_all"], start_new_session=True, stdout=logfile, stderr=logfile, env={**os.environ, "BRAIN_DB":"atmos_kg"})`. The `BRAIN_DB` override ensures the pipeline always targets `atmos_kg`, never the live `atmos`. Return immediately (background-detached). The pipeline itself writes live progress to `brain_status` in `atmos_kg`.

**`GET /api/brain/status`:** Read `brain_status` singleton doc from `atmos_kg` and return as-is. Contains `{running, current, stages[], counts{integration_raw, signal_clean, kg_nodes, kg_edges, kg_topics}, _updated_at}`.

**Output:** JSON `{ok, status, message, raw_count}` (run) or `{running, current, stages[], counts{}, _updated_at}` (status). No SSE — the frontend polls this endpoint on an interval.

**Connects to:** Frontend "Run AI Brain" button (IntegrationsPage); the `brain.run_all` module (15 stages: reset → drift → dedup §1.1–1.4 → embed → route → §2.S/T → §2.V → §2.ER → §3 KG write → §4 topics).

---

### Stage 12 — Pipeline Trace (`GET /api/brain/trace`)

**Input:** Optional `signal_id` query parameter.

**Processing:** If no signal_id — weighted-pool random selection: query `candidate_triples` for signals with triples; query `kg_edges WHERE edge_type='HAS_TOPIC'` for topiced signals; for each route (H, T, S) build pool filtered to `(trip ∩ topical)` → `(trip)` → `all`; replicate H×5, T×3, S×2 (capped at 400 per route); `random.choice`. Then reconstruct the journey from live DB reads across: `integration_raw` (stage 1 raw), `integration_raw[duplicate_of_raw_id]` count (stage 2 dedup), `signal_clean` (stage 3 embed+embed_text, stage 4 route), `candidate_triples WHERE source_signal_id` partitioned by lane (stage 5 extract, per-lane rendering), triple statuses and nli scores (stage 6 verify), `kg_edges WHERE edge_type='MENTIONS'` (stage 7 ER), `kg_nodes` + outbound edges + `kg_node_facts` (stage 8 KG write), `kg_edges WHERE edge_type='HAS_TOPIC'` + `SUBTOPIC_OF` (stage 9 topic).

Per-lane rendering: Route S → field→entity mapping (field name = evidence, deterministic). Route T → NER entities (step 1), schema-guided relations (step 2). Route H → explicit splitter card + H-header lane (step 5a) + H-body lane (step 5b).

**Output:** JSON `{signal_id, integration, stream, route, label, stages[]}` where each stage has `{key, title, input, output, note}`.

**Connects to:** Frontend IntegrationsPage data-flow walkthrough section.

---

## What the user sees

**Chat turn (plain chat or follow-up):** The browser receives a live SSE stream that opens with a `start` event carrying the model name, then streams `reasoning` delta events (model thinking, shown in a collapsible "Thinking" dropdown rendered token by token) followed by `content` delta events (the answer, rendered as streamed markdown in the message bubble). A `done` event closes the stream. The full answer appears in the thread, with the assistant's name and the model label displayed next to it. If the router escalated to a lookup, a step timeline appears first — a compact card stack showing "Scoping", "Planning", "Executing" progress markers — before the final answer text arrives.

**Investigation turn:** The frontend shows a sequential live card timeline as the RJR algorithm progresses. Each card corresponds to an SSE `stage` event and displays the stage name, a live reasoning excerpt (chain-of-thought streamed token by token), and a one-line summary once the stage completes. During the jury (Stage R5), a progress bar or count indicator updates at ~3 ticks/second. The timeline is visually tagged with role badges (causal, background, pre_trigger, falsifier, impact) based on the case-file structure. After synthesis, the final cited case file appears: a root-cause hypothesis with a confidence level, a timeline of grounded evidence, measured event counts per integration and outcome type, a ruled-out section, and counter-evidence. All numbers are grounded — they come from the investigation's actual measured telemetry, not from the language model's generation. If a node is clicked in the timeline, the user can drill to the exact evidence span.

**Follow-up question:** When the user asks a follow-up referencing the prior investigation ("of those, how many from Stripe?"), the UI shows a brief lookup marker ("answering from investigation scope") and then the exact number, with no re-investigation. If the user asks a causal follow-up, the investigation route triggers again with the prior evidence frame and measured numbers pre-loaded as context, so the answer is consistent with the prior run. If the case file has been marked stale (cited KG nodes vanished), the chat surfaces a notice recommending re-investigation rather than serving potentially outdated evidence.

**Graph explorer:** The user sees an interactive force-directed 2D graph with nodes colored by integration or entity type, sized by degree. Clicking a node highlights its immediate neighbors and dims the rest. A filter rail on the side allows filtering by integration (18 integrations), node type, entity type, edge type, and text search, all updating the graph in real time. Clicking a node opens a detail panel on the right showing the node's inbound and outbound neighbors, its stored facts with evidence spans, and (for signal nodes) the full normalized source text plus a toggle for the raw API payload.

**Pipeline walkthrough:** The user sees a step-by-step card deck showing how one real data record journeyed through all 9 build stages. Each card shows the stage name, what went in (e.g., the raw Stripe charge JSON), what came out (e.g., "SURVIVOR — 3 duplicates collapsed into it"), and a plain-English note explaining the logic. The lane-specific extraction stages show the actual entities and triples extracted from that record, with NLI scores for fact-checked triples. A "Another example" button picks a fresh random rich signal.

---

## Key design decisions & moats

**Anti-hallucination at every boundary.** Six independent guards close every path to a confident-wrong answer: (1) no-data exit — zero grounded survivors returns honest "I have no evidence"; (2) frontier fidelity — KG traversal cannot leave the scoped topics (killed a datadog→support cross-tool drift bug); (3) integration-name awareness — a named tool anchors the investigation to that tool's data only; (4) NLI-checked root-cause sentence — confidence is capped at "medium" unless the root-cause claim is verbatim-entailed by the evidence (eliminates high↔medium confidence flip across runs); (5) off-domain/nonsense → chat refusal (no fabrication); (6) verbatim-span grounding for follow-ups — the LLM receives only exact quotes from `casefile_refs`, never paraphrased summaries, with a hard confidence ceiling and a ruled-out prohibition list injected as system-prompt constraints.

**Determinism and caching.** The prelim-hypothesis lottery (the dominant source of run-to-run survivor variance 14↔31↔38) is closed by caching `prelim_hypotheses` on a stable `(query, KG-signature)` key in `~/.cache/atmos_kg/hyp_*.json`, where KG-sig is computed from live node-edge-signal counts. The event-topic selector runs K times concurrently and UNIONs results, then caches on `(query, topic-listing sig)` in `~/.cache/atmos_kg/evtopic_*.json`. Case-file handles are deterministic: `uuid5(NAMESPACE_URL, f"{thread_id}:{query}")`. Span selection is deterministic for a fixed (handle, version, query). The jury uses temp=0 + fixed `random_seed` on every call across all three API keys.

**Provenance receipts on every write.** Every `kg_node_facts` row carries `source_signal_id` + exact `evidence_span` text + `nli_label` + `nli_score` + `check_passed`. Every `kg_edges` row carries `source_signal_id` + `evidence_span` + `confidence`. Every `casefile_refs` row carries the raw `quote` (up to 2000 chars) + `source` (integration/stream) + `ref` tag. Every `HAS_TOPIC` edge carries `method` (cluster/entity/geometry) + cosine `score`. Nothing enters the KG or a case file without a receipt.

**Trust-class stratification.** Investigation results are split at store time into GROUNDED substrate (evidence chains, timeline, events, ruled-out, evidence_frame — citable) and DISPLAY-ONLY prose (answer, root_cause, synth_reasoning — never cited). Follow-up answers are generated from the GROUNDED subset only, using verbatim spans. This prevents a paraphrased answer prose from being re-cited as if it were evidence.

**P2-safe episodic memory.** Cross-session investigation digests store only `question + intent vector + cited node fingerprint + handle` — zero causal or confidence columns exist by schema design. Stale conclusions cannot leak across sessions because the conclusion is never stored; only the question embedding and the node fingerprint are, and the fingerprint is freshness-checked before any episodic recall surfaces.

**OSS/free stack.** ArcadeDB (self-hosted), EmbeddingGemma-308M (HuggingFace, on-device MPS), gpt-oss-120b via NVIDIA free endpoint, ministral-3b-2512 (Mistral, jury), kimi-k2.6 (Moonshot via NVIDIA). No Redis, no pgvector, no Anthropic or OpenAI API calls. The COST PRINCIPLE: cheap on-device encoders (GLiNER2, DeBERTa-NLI, EmbeddingGemma) run on the bulk of signals; the LLM (gpt-oss-120b) is called only on the hard ~5% (low-confidence triples, ambiguous ER pairs, topic naming, fact extraction per turn).

**Scale numbers.** Memory facts: 768-d vectors as JSON (~100 bytes each), UUID-keyed, O(n) cosine rank (n typically <1000 cross-session facts). Graph queries: up to 5000 nodes, 2M rows scanned safety bound, paginated at 10000 edges per query. Investigation scope: ~253 incident-connected events from a KG of 2807 nodes / 4203 edges (vs an old all-events cosine sweep of 611). Evidence pipeline scale-verified at 917,623 rows: exact counts (62×256), pair count 0.8–2.7s. Session compaction triggers at 24 turns and compresses older turns into a rolling summary to keep the working-window injection bounded.

---

## Reference tables

### DB tables and collections

| Table | DB | Read/Write | Purpose |
|---|---|---|---|
| `integration_raw` | `atmos_kg` | Read | Source payloads, never mutated |
| `signal_clean` | `atmos_kg` | Read | Deduped survivors with embedding + route |
| `candidate_triples` | `atmos_kg` | Read | Staged triples through extract→verify→resolve→write |
| `kg_nodes` | `atmos_kg` | Read | Signal, entity, topic, umbrella nodes |
| `kg_edges` | `atmos_kg` | Read | All edges: MENTIONS, REL_*, HAS_TOPIC, SUBTOPIC_OF, SHARED_ENTITY, TEMPORAL_NEAR, SIMILAR_TO |
| `kg_node_facts` | `atmos_kg` | Read | Verified triples with evidence spans + NLI scores |
| `entity_resolution_map` | `atmos_kg` | Read | Mention→canonical node mapping |
| `brain_status` | `atmos_kg` | Read/Write (pipeline) | Live pipeline progress singleton |
| `chat_conversations` | `atmos` | Read/Write | Thread metadata (id, title, created_at, updated_at) |
| `chat_messages` | `atmos` | Read/Write | All chat messages with `seq` tiebreaker; `investigation` JSON for RJR turns |
| `memory_facts` | `atmos` | Read/Write | Long-term durable facts (text + 768-d embedding + timestamps) |
| `memory_profile` | `atmos` | Read/Write | Synthesized user bio (one row per user_id) |
| `memory_compaction` | `atmos` | Read/Write | Rolling session compaction summaries (append-only) |
| `casefile_artifacts` | `atmos` | Read/Write | Versioned investigation artifacts (handle/version/grounded/header/node_ids/stale/is_active) |
| `casefile_refs` | `atmos` | Read/Write | Deterministic span index (ref tag/node_id/quote/source/kind) |
| `casefile_ledger` | `atmos` | Read/Write | Per-turn commitment record (handle/version/node_ids/confidence) |
| `episodic_investigations` | `atmos` | Read/Write | P2-safe cross-session digests (question/intent/node_fingerprint/handle — no cause/confidence) |

### Models used

| Model | Stage | Settings |
|---|---|---|
| `openai/gpt-oss-120b` (NVIDIA NIM) | Intent router | temp=0, `reasoning_effort="low"`, max_tokens=`CHAT_ROUTER_MAX_TOKENS` (260) |
| `openai/gpt-oss-120b` | Data-query contextualizer | temp=0, `reasoning_effort="low"`, max_tokens=`CHAT_CTX_MAX_TOKENS` (300) |
| `openai/gpt-oss-120b` | Chat responder | temp=`CHAT_TEMPERATURE` (0.6), `reasoning_effort="medium"`, max_tokens=131072 |
| `openai/gpt-oss-120b` | Fact extraction (`_EXTRACT_SYS`) | temp=0.2, max_tokens=`MAX_FACTS_PER_TURN`×~200 |
| `openai/gpt-oss-120b` | Fact reconciliation (`_RECONCILE_SYS`) | temp=0.2, max_tokens=900 |
| `openai/gpt-oss-120b` | Session compaction | temp=0.2, max_tokens=400 |
| `openai/gpt-oss-120b` | Profile synthesis | temp=0.2, max_tokens≈`PROFILE_MAX_CHARS`/3 |
| `moonshotai/kimi-k2.6` (NVIDIA NIM) | Chat responder | temp=`CHAT_TEMPERATURE`, max_tokens=262144 |
| `THUDM/glm-z1-rumination-32b` (glm-5.1) | Chat responder | `enable_thinking=True`, max_tokens=131072 |
| `gemini-3.1-flash-lite` (Google v1beta) | Chat responder | `thinkingLevel="high"`, `includeThoughts=True`, max_tokens=65536 |
| `mistral-small-2506` | Thread title generation | temp=0, max_tokens=24 |
| `ministral-3b-2512` | Investigation jury (R5) | temp=0, fixed `random_seed`, 3 independent votes |
| `moonshotai/kimi-k2.6` | Investigation synthesis (R10) | `READ_FINAL_MODEL` default |
| `EmbeddingGemma-308M` | Memory fact recall, span grounding, episodic recall | 768-d, L2-normalized, MPS on M4, batch via `embed_many` |

### Environment-variable knobs

| Knob | Default | Purpose |
|---|---|---|
| `MEMORY_ENABLED` | `1` | Toggle the entire memory module on/off |
| `MEMORY_RECALL_K` | `6` | Max facts injected per turn |
| `MEMORY_RECALL_FLOOR` | `0.38` | Cosine threshold for fact recall |
| `MEMORY_DEDUP` | `0.92` | Near-duplicate cosine gate for new fact ADD |
| `MEMORY_SAME_SUBJECT` | `0.60` | Cosine gate for entity-resolution during reconcile |
| `MEMORY_FACT_HALFLIFE_DAYS` | `120` | Recency decay half-life for fact ranking |
| `SESSION_TURNS` | `20` | Working-window turn count before compaction |
| `COMPACT_AFTER` | `24` | Total-turn trigger for session compaction |
| `PROFILE_MAX_CHARS` | `700` | Max length of synthesized user bio |
| `MEMORY_SPAN_BUDGET` / `SPAN_BUDGET` | `6` | Max distinct verbatim spans injected per follow-up |
| `MEMORY_FRESH_MAX_MISSING` | `0.20` | Fraction of cited nodes allowed to vanish before stale |
| `MEMORY_HEADER_MAX_CHARS` | `1200` | Compact case-file header size limit (~300 tokens) |
| `MEMORY_EPISODIC_FLOOR` | `0.55` | Cosine threshold for episodic investigation recall |
| `MEMORY_USER_ID` | `"default"` | Single-user scope key for facts/profile/episodic |
| `MEMORY_EXTRACT_MODEL` | `openai/gpt-oss-120b` | LLM for extraction, reconcile, compaction, profile |
| `CHAT_TEMPERATURE` | `0.6` | Chat model temperature (fallback if not per-model) |
| `CHAT_ROUTER_MAX_TOKENS` | `260` | Max output for intent router |
| `CHAT_CTX_MAX_TOKENS` | `300` | Max output for data-query contextualizer |
| `CHAT_INV_CONTEXT_MAX` | `32000` | Max chars of prior investigation injected for follow-ups |
| `CHAT_LOOKUP_TIMEOUT` | `90` | Timeout (seconds) for fresh data-lookup subprocess |
| `READ_CONTEXT_MAX_CHARS` | `32000` | Max chars of user context passed to investigation subprocess |
| `READ_SSE_KEEPALIVE_SEC` | `10` | Interval for SSE keepalive comments during quiet stages |
| `READ_DETACH_DRAIN_MAX_SEC` | `900` | Max drain time on client disconnect (preserves 95%-done investigations) |
| `READ_GPTOSS_MODEL` | `openai/gpt-oss-120b` | Pinned model for all LLM stages in investigation subprocess |
| `READ_JURY_MODEL` | `ministral-3b-2512` | Pinned jury model |
| `READ_FINAL_MODEL` | `moonshotai/kimi-k2.6` | Pinned synthesis model |
| `READ_HYP_CACHE` | `on` | Cache prelim hypotheses on (query, KG-sig) for determinism |
| `READ_EVENT_TOPIC_CACHE` | `on` | Cache event-topic selector on (query, topic-listing sig) |
| `INVESTIGATION_BUDGET_SEC` | (unset) | Wall-clock limit for investigation (graceful HaltError) |
| `ARCADEDB_URL` | `http://localhost:2480` | ArcadeDB HTTP endpoint |
| `ARCADEDB_DATABASE` | `atmos` | Chat/thread DB name |
| `ARCADEDB_KG_DATABASE` | `atmos_kg` | Knowledge graph DB name (read-only from chat/memory) |
| `ARCADEDB_USER` | `root` | ArcadeDB auth |
| `ARCADEDB_PASSWORD` | `playwithdata` | ArcadeDB auth |
| `NVIDIA_API_KEY` | (required) | NVIDIA NIM API key for gpt-oss and other NVIDIA models |
| `GEMINI_API_KEY` | (required for Gemini) | Google AI API key |
| `BRAIN_DB` | `atmos_kg` | Target DB for pipeline subprocess (always overridden) |
| `BRAIN_PYTHON` | system python3 | Python interpreter with torch for pipeline |
| `READ_WEB_SEARXNG_URL` | (unset) | SearXNG instance URL; enables inline web search when set |






# Web Search — Live External Knowledge for the Chat Model

The web search subsystem gives the user-selected chat model (GPT-OSS 120B, Kimi K2, GLM 5, or Gemini) a live external knowledge capability: the model decides when to search, exactly as Claude does when web search is enabled. When a user asks about public information — documentation, industry benchmarks, current events, competitor pricing, API changelogs — the model issues `web_search` and `read_page` tool calls against the user's self-hosted **SearXNG** instance. Results stream back in real time as a Claude-style timeline (query running → sources found with favicons → page being read → answer composing), giving users continuous visual feedback rather than a blank wait.

This subsystem exists as a peer route alongside chat (graph-only), data lookup (event counting), and investigation (causal reasoning over the KG). It is the only route that reaches the live public internet; all other routes are grounded exclusively in the user's own connected SaaS data. The routing decision is made at the server level using a deterministic regex heuristic (`route_hint()` in `webtool/prompt.py`) and then confirmed by the model's own judgment from a detailed system prompt (`WEB_SYSTEM`) that teaches the internal-vs-external boundary clearly.

The tech stack is entirely in-process in the chat server's `.venv` Python environment — no torch, no brain/ modules, no ArcadeDB. HTTP calls to SearXNG and to target pages use `httpx`. Provider abstraction in `webtool/providers.py` translates a unified tool catalog to OpenAI-compatible format (NVIDIA models) or Google's native `functionDeclarations` format (Gemini), so the tool-calling loop in `webtool/agent.py` is model-agnostic. An optional parallel deep-research mode (`webtool/deep.py`) fans out across up to 10 concurrent research agents, each searching and reading independently, before a final synthesis pass.

All behavior is tunable via environment variables — SearXNG endpoint, result counts, snippet lengths, page-read depth, turn limits, temperature, backoff parameters, and parallel agent concurrency. No threshold or endpoint is hardcoded. The subsystem integrates into `server.py` via three additive hooks that do not touch the investigation or lookup routes.

---

## Data flow at a glance

### Single-turn agent mode

1. **User sends a chat message** — `POST /api/chat/complete` (SSE) receives the message, model spec, and thread ID.
2. **Routing decision** — `route_hint(query)` checks 13 regex patterns (possessive, internal metrics, time-sensitive, external-kind, etc.) and produces a `{lean, signal}` advisory; server checks `webtool.web_enabled()` and `grounded is None and not route_investigation` guard, then dispatches to `webtool.stream_web_chat()`.
3. **System prompt injection** — `_augment_system(msgs)` appends `WEB_SYSTEM` (the internal-vs-external decision rule) to the message list.
4. **Model turn (tool-call loop)** — `_run(spec, msgs, trace)` streams one model turn via `stream_turn_nvidia()` or `stream_turn_gemini()`; max `MAX_TURNS` = 6 turns.
5. **Tool dispatch** — `_exec_tool(name, args, trace)` executes each `web_search` or `read_page` call and emits live timeline step events.
   - `web_search` → SearXNG HTTP GET → structured result list.
   - `read_page` → SSRF-guarded HTTP GET → stripped plain text (up to 6,000 chars).
6. **Result formatting** — `_fmt_search()` / `_fmt_read()` format results as numbered text the model reads; model decides whether to search again, read a page, or synthesize.
7. **Leaked-JSON salvage** — if the model emits a tool call as bare JSON content, `_salvage_leaked()` buffers it (never shown to user), parses it back into a real tool call, and re-runs.
8. **Forced synthesis** — if the loop exits without clean prose (hit `MAX_TURNS` or all suspect JSON), `_SYNTH_NUDGE` triggers a final model turn with `tool_choice="none"` to guarantee a prose answer.
9. **Sources footer** — deduplicated source URLs accumulated during the loop are appended as a markdown-linked numbered list (max 8).
10. **Server persists, frontend renders** — the server accumulates the assistant reply and persists it to `chat_messages`; the frontend renders step cards (timeline) + streamed prose.

### Deep-research mode (parallel, opt-in)

1. **Deep toggle active** — server detects `req.deep=True` and `webtool.deep_enabled()`, dispatches to `webtool.stream_deep_research()`.
2. **Plan** — `_plan()` calls the model to decompose the question into up to `DEEP_TRACKS` (default 10) sub-questions (JSON output); falls back to a 4-question template on parse failure.
3. **Parallel research agents** — `DEEP_TRACKS` threads run concurrently, each running `_research_track()`: frame queries → web_search → read_page (top-K unique-domain) → `_extract()` (LLM-cited findings per sub-question). Concurrency capped by `BoundedSemaphore(DEEP_LLM_CONCURRENCY)`.
4. **Event relay** — main thread drains a shared `Queue` in real time, relaying each agent's step events live.
5. **Synthesis** — `_synthesize_stream()` passes all agent findings to the model (`DEEP_SYNTH_SYSTEM` prompt) for a final comprehensive report with numbered inline citations.
6. **Sources footer + done** — deterministic numbered sources list appended; `{"type": "done"}` emitted.

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│  USER  ──POST /api/chat/complete──►  server.py                                  │
│                                         │                                        │
│                          route_hint()   │  webtool.web_enabled()?               │
│                          (13 regexes)   │  grounded is None?                    │
│                                         ▼                                        │
│                              webtool/agent.py                                   │
│                              stream_web_chat()                                  │
│                                    │                                             │
│                       _augment_system(msgs)  ◄── WEB_SYSTEM (prompt.py)         │
│                                    │                                             │
│                            ┌───────┴──────┐                                     │
│                    NVIDIA   │              │  Gemini                             │
│               stream_turn_nvidia()  stream_turn_gemini()                        │
│                            └───────┬──────┘                                     │
│                                    │ tool call: web_search / read_page          │
│                                    ▼                                             │
│                           _exec_tool()                                          │
│                           ┌──────────────────────┐                              │
│                           │  search.web_search()  │──► SearXNG HTTP GET         │
│                           │  search.read_page()   │──► SSRF-guard ► httpx GET   │
│                           └──────────────────────┘                              │
│                                    │                                             │
│                          step events (web_query,                                 │
│                          web_sources, web_read) ───► SSE stream ──► frontend    │
│                                    │                                             │
│                      clean prose? ─┤ No ──► _SYNTH_NUDGE (tool_choice=none)     │
│                                    │                                             │
│                       sources footer ──► SSE content chunks                     │
│                                    │                                             │
│                               {"type":"done"} ──► server persists chat_messages │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

## Stages in detail

### Stage 0 — Server routing & activation guard (`server.py`)

**Input:** `POST /api/chat/complete` request body: `{messages, model_spec, thread_id, deep: bool}`. The model spec includes `{provider: 'nvidia'|'gemini', id: str, max_tokens: int, extra: dict}`.

**Processing:**
- `webtool.web_enabled()` checks `READ_WEB_SEARCH` env var (default `1`).
- `webtool.deep_enabled()` checks `READ_WEB_DEEP_ENABLED` env var (default `1`).
- Guard (line 940 in server.py): web chat runs only on pure-chat turns — `grounded is None` AND `not route_investigation`. Data-lookup and investigation routes bypass this entirely.
- `route_hint(last_user)` from `webtool/prompt.py` runs 13 regex patterns and returns `{lean: 'graph'|'web'|'hybrid', signal: str}` for the trace log; advisory only.
- Deep mode check: if `req.deep and webtool.deep_enabled()` → dispatch to `webtool.stream_deep_research()` (lines 794–810). Otherwise → `webtool.stream_web_chat()` (line 940+).
- If an exception is raised BEFORE any content is produced, the server falls through to the plain-chat streamer (lines 961–969) — graceful degradation.

**Output:** dispatch to `stream_web_chat()` or `stream_deep_research()`, with `spec`, `msgs`, `last_user`, `thread_id`.

**Connects to:** `webtool/agent.py:stream_web_chat()`, `webtool/deep.py:stream_deep_research()`.

---

### Stage 1 — System prompt injection & routing heuristic (`webtool/prompt.py`)

**Input:** the current `messages` list (role/content dicts) + the user's raw query string.

**Processing:**

`_augment_system(msgs)` appends the `WEB_SYSTEM` constant to any existing system message, or creates one. `WEB_SYSTEM` (~800 tokens) teaches the model:

- **INTERNAL** (graph, do not web-search): possessive framing ("our error rate", "my users", "the team's tickets"), named SaaS tools without explicit external markers ("Stripe" alone = their data), and internal metrics from the INTERNAL STOP-LIST:
  `error rate · failure rate · charges · refunds · sign-ups · conversions · checkout/funnel · deploys · incidents · tickets · revenue · their users/customers`.
- **EXTERNAL** (use `web_search` + `read_page`): public info, documentation, API changelogs, time-sensitive queries ("latest", "current", "today", "2026", "newest"), explicit external markers ("API docs", "changelog", "industry benchmark"), general knowledge ("what is X", "how does X work").
- **HYBRID**: search the web ONLY for the external half; explicitly separate what's theirs from web-sourced facts.
- **Honesty discipline**: cite every external claim as `[source title](https://url)`, flag source conflicts, acknowledge thin results, never fabricate.

`route_hint(query)` is a deterministic, pure-function heuristic (no model call) that mirrors the prose rules for inspection and testing:

| Regex (compiled at module load) | Signal type |
|---|---|
| `_TIME_RX` | time-sensitive: latest/current/today/2026/breaking/news + 19 patterns |
| `_WEB_VERB_RX` | explicit web intent: "search the web", "google it", "find online" |
| `_EXTERNAL_KIND_RX` | external-tool metadata: api/sdk/docs/changelog/best practice/tutorial/pricing/alternative |
| `_WHAT_IS_RX` | general knowledge: "what is", "who", "when", "where", "explain", "define", "how does X work" |
| `_COMPARE_RX` | comparative/external: compare/industry/benchmark/average/vs./competitors/market standard |
| `_POSSESSIVE_RX` | internal framing: our/my/mine/the team's/we're/we have/us/ours |
| `_INTERNAL_METRIC_RX` | internal metrics: error rate/failure rate/charges/revenue/deploy/incident/ticket/top error/our users |
| `_SHOW_RX` | retrieval verb: show/list/how many/count/breakdown/fetch/pull up |

Decision logic: possessive (`_POSSESSIVE_RX`) or internal metric (`_INTERNAL_METRIC_RX`) sets `internal=True`; web_verb, external_kind, compare, (time-sensitive AND not purely possessive), or (what_is AND not internal) sets `web=True`. `internal AND web` → `lean='hybrid'`; `internal only` → `lean='graph'`; `web only` → `lean='web'`; neither → `lean='graph'` (defaults to user's own data).

Deep-research system prompts also live here:
- `DEEP_PLAN_SYSTEM` — instructs the model to decompose into 3–6 non-overlapping sub-questions; output strict JSON `{"subquestions": [...]}`.
- `DEEP_EXTRACT_SYSTEM` — instructs extraction of key findings with inline `[source title](url)` citations; 3–6 sentences; never invent.
- `DEEP_SYNTH_SYSTEM` — instructs lead-author synthesis; cite every factual claim as `[n]`; call out conflicts/gaps/confidence; no JSON or meta-commentary.

**Output:** enriched `messages` list (with `WEB_SYSTEM` injected); `route_hint()` returns `{lean: str, signal: str}` for trace logging.

**Connects to:** `webtool/agent.py:_augment_system()` (called at turn start); `server.py` (calls `route_hint()` for trace).

---

### Stage 2 — Tool-call agent loop (`webtool/agent.py:stream_web_chat()`)

**Input:** `spec` (model descriptor), `msgs` (message list with `WEB_SYSTEM` already injected), `last_user` (for trace), `thread_id` (optional).

**Processing:**

`stream_web_chat()` is a generator. It calls `_run(spec, msgs, trace)` which drives the tool-calling loop:

**Provider routing** (`spec['provider']`):
- `'nvidia'` → `stream_turn_nvidia(spec, msgs, tools, tool_choice)`: OpenAI-compatible SSE; tool calls recorded as `{role:'assistant', tool_calls:[...], content:''}`, results as `{role:'tool', tool_call_id:id, content:result}`.
- `'gemini'` → `stream_turn_gemini(spec, msgs, tools, tool_choice)`: messages converted via `_to_gemini()` to `contents` array + `systemInstruction`; tool calls as `functionCall` parts; results as `functionResponse` parts.

**Tool schema** (unified, provider-translated at call time):
- `web_search(query: str, max_results?: int, time_range?: 'day'|'week'|'month'|'year')`.
- `read_page(url: str)` — only exposed when `READ_WEB_READ_PAGE=1`.

**Turn loop** (max `MAX_TURNS` = 6, env `READ_WEB_MAX_TURNS`):
- Stream each model turn: yields `('reasoning', delta)` · `('content', delta)` · `('tool_calls', [...])` or `('stop', None)`.
- Detect leaked JSON: if the first non-whitespace character of content is `{`, set `suspect=True` and buffer instead of streaming live.
- At end of turn: if no tool calls AND content started with `{` → call `_salvage_leaked(buffered)`:
  - Extracts `{"url":"..."}` → generates `read_page` call (id: `"salv_r"`).
  - Extracts `{"query":"..."}` + optional `time_range` → generates `web_search` call (id: `"salv_s"`).
  - Extracts `{"name":"web_search"|"read_page","arguments":{...}}` or variants (`"tool"`, `"function"`, `"args"`, `"input"`, `"parameters"`) → normalizes to unified call shape.
  - If salvage succeeds: loop continues with the recovered call; if it fails: loop exits.
- Execute tool calls via `_exec_tool(name, args, trace)` (Stage 3 below).
- Clean prose detected → break loop.

**Model configuration:**
- `TEMPERATURE` = 0.3 (env `READ_WEB_TEMPERATURE`) — low for stable query framing and grounded prose.
- `MAX_TOKENS_OUT` = 8000 (env `READ_WEB_MAX_TOKENS_OUT`) — per-turn output limit.
- `MODEL_TIMEOUT` = 90s (env `READ_WEB_MODEL_TIMEOUT`) — per-turn streaming deadline.
- `BURST_SLEEP` = 0.4s (env `READ_WEB_BURST_SLEEP`) — small sleep between successive tool calls.

**Forced synthesis guarantee:** after the loop, if final output is empty or suspect JSON, emit `_SYNTH_NUDGE` and run one additional model turn with `tool_choice="none"` (no tools allowed). If synthesis also fails → emit fallback: "I gathered relevant sources but couldn't compose a clean summary this time — the key sources are listed below."

**Sources footer:** throughout `_run()`, every source URL from `web_sources` steps is tracked in a `seen` set and a `sources` list. After prose is produced, if sources exist, a markdown footer is streamed in 24-char chunks: `**Sources**\n1. [title](url)\n2. [title](url)...` (max 8 entries).

**Trace logging:** at end of each turn, `_trace(last_user, spec, trace)` prints to stdout:
```
[webtool] model=<id> lean=<graph|web|hybrid> signal=<reason> q=<query[:90]> actions=[search:q->N; read:domain->ok; ...]
```

**Output:** generator yielding SSE-shaped dicts:
```python
{"type": "reasoning", "delta": str}   # live chain-of-thought
{"type": "content", "delta": str}     # answer prose (24-char chunks)
{"type": "step", "step": {...}}       # timeline card
{"type": "done"}                      # terminal signal
```

**Connects to:** `webtool/search.py` (tool execution), `webtool/providers.py` (model streaming), `server.py` (SSE relay + message persistence).

---

### Stage 3a — Web search tool (`webtool/search.py:web_search()`)

**Input:** `web_search(query: str, max_results: int = None, time_range: str = None)` called from `_exec_tool()`.

**Processing:**

1. Empty query guard → return `{ok: False, error: 'empty query'}` immediately.
2. Build SearXNG request params: `q=query`, `format=json` (required; 403 if not enabled in SearXNG `settings.yml`), `safesearch=READ_WEB_SAFESEARCH` (default 1), `language=READ_WEB_LANGUAGE` (default `en`), `engines=READ_WEB_SEARXNG_ENGINES` (default empty = instance default), `time_range` (if valid enum value).
3. HTTP GET to `{READ_WEB_SEARXNG_URL}/search` with exponential backoff: up to `MAX_RETRIES` = 4 attempts; 429 → sleep `_sleep_backoff(attempt)` = `min(BACKOFF_CAP, BACKOFF_BASE ** attempt) + random.uniform(0, BACKOFF_JITTER)` (BACKOFF_BASE=1.6, BACKOFF_CAP=30s, BACKOFF_JITTER=0.5s); 403 → return error with hint to enable JSON format in SearXNG; other non-200 → return error immediately; exception → log + retry. HTTP timeout: `HTTP_TIMEOUT` = 12s (env `READ_WEB_HTTP_TIMEOUT`). User-Agent: `READ_WEB_USER_AGENT`.
4. Parse JSON `data["results"]`; for each row: extract `url` (skip if missing or already seen — dedup by URL), `title` (clipped to 160 chars via `_clip()`), `content` as `snippet` (clipped to `SNIPPET_MAX` = 360 chars), `domain` via `domain_of(url)`, `favicon` via `favicon_for(url)` (Google Favicon API template `READ_WEB_FAVICON_TMPL`), `engine`. Stop at `MAX_RESULTS` = 8 (env `READ_WEB_MAX_RESULTS`).
5. Return result dict; on any failure, return `{ok: False, results: [], count: 0, error: msg}` with the `recipe` dict (endpoint + params + limit) for audit.

**Output (success):**
```python
{
  "ok": True, "query": str, "count": int, "source": "searxng",
  "results": [{"title", "url", "snippet", "domain", "favicon", "engine"}, ...],
  "error": None,
  "recipe": {"endpoint": str, "params": dict, "max_results": int}
}
```

**Timeline events emitted (via `_exec_tool()`):**
1. `{type:'step', step:{kind:'web_query', title:'Web search · {q[:64]}', detail:q, query:q, time_range:tr}}` — query is running.
2. `{type:'step', step:{kind:'web_sources', title: same, query:q, count:N, sources:[...], error:str|null}}` — results are back (upserts the same timeline card by title).

**Trace appended:** `('search', f"{q!r}->{count}")`.

**Connects to:** `webtool/agent.py:_exec_tool()` (caller); `webtool/agent.py:_fmt_search()` (formats for model context).

---

### Stage 3b — Page read tool (`webtool/search.py:read_page()`)

**Input:** `read_page(url: str)` called from `_exec_tool()`.

**Processing:**

1. **SSRF guard** (`is_public_url(url)`): resolves hostname via `socket.getaddrinfo()`; rejects if ANY resolved address is private (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16), loopback (127.x, ::1), link-local (169.254.x — including AWS metadata 169.254.169.254), reserved, multicast, or unspecified. Blocks `.local`/`.internal`/`.lan`/`.localhost` domains. Fail-closed: any resolution failure → reject. URL must start with `http://` or `https://`.
2. HTTP GET with same exponential backoff (up to MAX_RETRIES=4, HTTP_TIMEOUT=12s, User-Agent). Accept header: `text/html,application/xhtml+xml`. Non-200 or non-HTML/text Content-Type → return error.
3. HTML stripping: remove `<script>`, `<style>`, `<noscript>`, `<template>`, `<svg>`, `<head>` blocks entirely; replace `</p>`, `</div>`, `</li>`, `</h1–h6>`, `</tr>`, `</section>`, `</article>`, `</br>` with `\n`; strip remaining tags with `<[^>]+>` → ` `; HTML-unescape entities; collapse `[ \t\r\f\v]+` → single space; collapse multiple newlines → `\n\n`; strip leading/trailing whitespace.
4. Extract `<title>` (regex, case-insensitive; HTML-unescape; clip to 200 chars); fallback to `domain_of(url)`.
5. Cap page text to `READ_MAX_CHARS` = 6000 chars (env `READ_WEB_READ_MAX_CHARS`); append `…` if truncated.

**Output (success):**
```python
{
  "ok": True, "url": str, "domain": str, "favicon": str,
  "title": str, "text": str, "chars": int, "error": None
}
```

**Timeline event emitted:**
`{type:'step', step:{kind:'web_read', title:'Reading {domain}', detail:title, url:url, domain:domain, favicon:favicon, read:bool, error:str|null}}`.

**Trace appended:** `('read', f"{domain}->{ok?'ok':error}")`.

**Tool disabled by config:** if `READ_WEB_READ_PAGE='0'`, this tool is not exposed to the model schema.

**Connects to:** `webtool/agent.py:_exec_tool()` (caller); `webtool/agent.py:_fmt_read()` (formats for model context).

---

### Stage 3c — Result formatting for model context (`webtool/agent.py`)

**Input:** result dicts from `web_search()` or `read_page()`.

**Processing:**

`_fmt_search(res)`:
- On failure or empty results: returns "I couldn't find results — do NOT fabricate."
- On success: returns numbered list `[1] Title — domain\n    url\n    snippet`, ending with "(To read a full page for more detail, call read_page(url).)"

`_fmt_read(res)`:
- On failure: suggests trying the search snippet or a different source.
- On success: returns `Read {url} — {title}:\n{text}`.

**Output:** plain-text strings appended to the model's message context as `{role:'tool', tool_call_id:id, content:formatted_text}`.

**Connects to:** next model turn in `_run()` — the model reads these and decides whether to search again, read another page, or synthesize the final answer.

---

### Stage 4 — Model providers (`webtool/providers.py`)

**Input:** `spec` (provider + model id + max_tokens + extra), `messages` (conversation + tool results), `tools` (unified schema), `tool_choice`.

**Processing:**

`stream_turn_nvidia(spec, msgs, tools, tool_choice)`:
- Sends to `NVIDIA_CHAT_URL` (default `https://integrate.api.nvidia.com/v1/chat/completions`) with `NVIDIA_API_KEY`.
- Tool format: `[{"type":"function","function":{"name":"web_search","description":"...","parameters":{...}}}]`.
- Yields `('reasoning', delta)`, `('content', delta)`, `('tool_calls', [...])`, or `('stop', None)`.

`stream_turn_gemini(spec, msgs, tools, tool_choice)`:
- Converts messages via `_to_gemini()`: `role:'user'/'assistant'/'tool'` → `contents` array with `parts`; system message → `systemInstruction`.
- Tool format: `{"functionDeclarations":[{"name":"web_search","description":"...","parameters":{...}}]}` with `toolConfig={"functionCallingConfig":{"mode":"AUTO"}}`.
- Tool calls: `functionCall` parts; results: `functionResponse` parts.

`complete_text(spec, messages)`:
- Blocking (non-streaming) call used by deep research plan/extract stages.
- Delegates to `stream_turn_nvidia` or `stream_turn_gemini` with `tools=None`; accumulates `('content', ...)` chunks; returns concatenated string.

**Backoff:** HTTP 429/5xx → exponential backoff via `_open_with_backoff()` (same BACKOFF_BASE=1.6, BACKOFF_CAP=30s, BACKOFF_JITTER=0.5s, MAX_RETRIES=4).

**Output:** streaming event tuples consumed by `_run()` in `agent.py`.

**Connects to:** `webtool/agent.py` (all model streaming paths); `webtool/deep.py` (`complete_text` for plan + extract stages).

---

### Stage 5 — Deep research mode (`webtool/deep.py:stream_deep_research()`)

**Input:** same signature as `stream_web_chat()`: `spec`, `msgs`, `last_user`, `thread_id`.

**Processing:**

**5a. PLAN** — `_plan(spec, query)`:
- Calls `providers.complete_text()` with `DEEP_PLAN_SYSTEM` prompt. Parses JSON `{"subquestions":[...]}`.
- De-duplicate sub-questions (lowercase-key), cap at `DEEP_TRACKS` = 10 (env `READ_WEB_DEEP_TRACKS`).
- Fallback on parse failure: 4-question hardcoded template (original query + "latest 2026 developments" + "key facts/numbers" + "expert analysis/perspectives").
- Emits: `{type:'step', step:{kind:'deep_plan', title:'Research plan · N angles', subquestions:[...]}}`.

**5b. PARALLEL RESEARCH** — `_research_track(i, sub, spec, query, emit, sem, trace)` per sub-question (daemon threads):

Each agent:
1. `_frame_queries(sub, query)`: generates `DEEP_QUERIES_PER_TRACK` = 2 (env `READ_WEB_DEEP_QUERIES`) queries; adds "+ latest 2026" variant if sub-question < 90 chars.
2. Per query: `search.web_search(qq, DEEP_RESULTS_PER_Q)` where `DEEP_RESULTS_PER_Q` = 6 (env `READ_WEB_DEEP_RESULTS`). Emits `web_sources` step with `track` index.
3. `_pick_to_read(sources, DEEP_READ_PER_TRACK)`: top-K unique-domain strategy (skip same domain + same URL); `DEEP_READ_PER_TRACK` = 2 (env `READ_WEB_DEEP_READ`). Calls `search.read_page(url)` per selected URL. Emits `web_read` step.
4. Acquire `BoundedSemaphore(DEEP_LLM_CONCURRENCY)` (default 4, env `READ_WEB_DEEP_LLM_CONCURRENCY`) before calling `_extract(spec, sub, sources, reads)`:
   - Assembles context: page texts (capped at 3000 chars each, prefixed `PAGE {url} ({title}):`) + up to 6 de-duplicated snippets (prefixed `SNIPPET {url}: {snippet}`); total context cap 12,000 chars.
   - Calls model with `DEEP_EXTRACT_SYSTEM` prompt; `DEEP_EXTRACT_MAX_TOKENS` = 1200 (env `READ_WEB_DEEP_EXTRACT_MAX_TOKENS`). Returns 3–6 sentence cited findings or graceful fallback ("No usable sources found for this angle").
5. Emits `deep_finding` step; stores `{sub, findings, sources: dedup(sources)[:8]}` in `results[i]`.

Thread coordination: all agents emit into a shared `Queue()`; main thread drains it in 0.5s-timeout polls, relaying events live. Deadline: `max(len(threads) * DEEP_TRACK_TIMEOUT * 0.5, DEEP_TRACK_TIMEOUT) + 90` seconds (default ≈ 690s for 10 agents). On timeout: join threads (5s), final drain, emit system warning step: `{kind:'deep_finding', agent:'System', title:'⚠ N agent(s) timed out', detail:...}`.

**5c. SYNTHESIS** — `_synthesize_stream(spec, query, results, sources)`:
- Collects all sources across agents via `_collect_sources()`: dedup by URL, cap at 24.
- Assembles brief: all successful findings (cap total context 24,000 chars).
- Streams model response via `DEEP_SYNTH_SYSTEM` prompt; `DEEP_SYNTH_MAX_TOKENS` = 8000 (env `READ_WEB_DEEP_SYNTH_MAX_TOKENS`). Translates `('reasoning', text)` / `('content', text)` tuples to SSE events.
- Fallback: if synthesis yields no content, `_fallback_report()` concatenates non-empty agent findings — no synthesis, still cited.

**5d. SOURCES FOOTER + DONE**: numbered `[N]. [title or domain](url)` list streamed in 24-char chunks; `{"type":"done"}` emitted.

**Output:** same SSE event dict shapes as `stream_web_chat()`, plus:
- `{type:'step', step:{kind:'deep_plan', ...}}` — plan card.
- `{type:'step', step:{kind:'deep_finding', track:int, agent:str, sub:str, findings:str, ...}}` — per-agent finding card.
- All `web_query`/`web_sources`/`web_read` steps carry `track` and `agent` fields for grouped frontend rendering.

**Connects to:** `server.py` (dispatcher, lines 794–810); `webtool/providers.py` (plan + extract calls); `webtool/search.py` (tool execution per agent).

---

## What the user sees

When the chat model decides to search the web, the user sees a live **Claude-style timeline** — a vertical sequence of cards that update in real time rather than a blank loading spinner.

**Timeline cards appear in this order:**

1. **"Web search · \<query\>"** — a search card appears immediately with the model's exact query text. It shows a spinning or "searching…" indicator while the SearXNG call is in flight.
2. **Sources update** — the same card transitions (upserted by title) to show result count and a list of sources, each with the site's favicon, title, domain, and snippet. Users can see which sites the model found and judge quality before reading the answer.
3. **"Reading \<domain\>"** — if the model decides to read a full page, a new card appears showing the domain, favicon, and page title. This is distinct from the search card so users know a deeper read is happening.
4. Multiple rounds of search and read may appear as the model iterates (up to `MAX_TURNS` = 6 tool calls before forced synthesis).
5. **Answer prose** — once the model has gathered enough information, the final answer streams character-by-character in the chat (typewriter effect, 24-char chunks). The answer includes inline markdown citations in `[source title](https://url)` format — every external factual claim is clickable.
6. **Sources footer** — a numbered `**Sources**` list appears at the end of the answer (up to 8 deduplicated URLs), so users can see the full provenance at a glance even if inline citations were dropped.

In **deep research mode**, the experience is richer: a "Research plan · N angles" card appears first, listing the decomposed sub-questions. Then up to 10 parallel agent streams fill the timeline simultaneously — each agent has its own search → read → finding cards labeled by agent number and sub-question. As agents complete their work, their findings cards appear. Finally, a synthesis pass produces a comprehensive multi-section report with numbered `[n]` inline citations and a numbered sources registry.

**What the server surfaces to the frontend (SSE shapes):**
```
{"type": "reasoning", "delta": str}           # chain-of-thought text (if model supports)
{"type": "content", "delta": str}             # prose answer chunks
{"type": "step", "step": {
    "kind": "web_query",                       # search initiated
    "title": str, "detail": str,
    "query": str, "time_range": str|null
}}
{"type": "step", "step": {
    "kind": "web_sources",                     # results received (upserts same card)
    "title": str, "query": str,
    "count": int,
    "sources": [{"title","url","snippet","domain","favicon","engine"}, ...],
    "error": str|null
}}
{"type": "step", "step": {
    "kind": "web_read",                        # page read initiated
    "title": str, "detail": str,
    "url": str, "domain": str, "favicon": str,
    "read": bool, "error": str|null
}}
{"type": "step", "step": {                    # deep research only
    "kind": "deep_plan",
    "title": str, "query": str,
    "subquestions": [str, ...]
}}
{"type": "step", "step": {                    # deep research only
    "kind": "deep_finding",
    "title": str, "sub": str,
    "findings": str,
    "track": int, "agent": str
}}
{"type": "done"}                              # terminal, always present
```

---

## Key design decisions & moats

**Leaked-JSON salvage (model robustness).** Some models (notably gpt-oss-120b) occasionally emit a tool call as bare JSON content instead of a structured `tool_calls` message — a known non-deterministic quirk at temperature > 0. The agent buffers any content whose first non-whitespace character is `{`, never streaming it live. `_salvage_leaked()` parses the buffered JSON and converts it back into a real tool call. If salvage fails, the buffer is discarded and synthesis is forced. The invariant: **the user never sees a raw JSON blob in the chat**.

**Forced synthesis guarantee.** If the turn loop exits without clean prose (all tool calls, hit `MAX_TURNS`, or all content was suspect JSON), `_SYNTH_NUDGE` triggers a final model turn with `tool_choice="none"` forcing prose output. If that also fails, a deterministic fallback message is emitted. **A clean answer is always produced** — the chat turn never ends silently.

**SSRF hardening.** `is_public_url(url)` resolves the target hostname via `socket.getaddrinfo()` and inspects every returned IPv4/IPv6 address. It rejects loopback (127.x, ::1), private (10/8, 172.16/12, 192.168/16), link-local (169.254.x — including the AWS metadata endpoint 169.254.169.254), reserved, multicast, and unspecified addresses. Fail-closed: any resolution exception → rejected. This prevents a confused or adversarial model from using `read_page()` to probe internal services.

**Internal-vs-external firewall.** The `WEB_SYSTEM` prompt and the `route_hint()` heuristic work in tandem. The prompt teaches the model an explicit decision tree with 18 named SaaS tools, an INTERNAL STOP-LIST of metrics, and a possessive-override rule ("our latest deploys" stays internal despite "latest" being time-marked). `route_hint()` is a pure deterministic function — same input always produces the same `{lean, signal}` — so routing is unit-testable and production traces show exactly which pattern fired on every query.

**Anti-hallucination in synthesis.** The model is instructed to cite every external claim as `[source title](url)`, flag source conflicts explicitly, acknowledge thin or low-quality results, and never state a confident claim the search did not support. `_fmt_search()` tells the model "do NOT fabricate" when SearXNG returns 0 results. The deep-research synthesis prompt adds "an uncited factual claim is unacceptable." The deterministic numbered Sources footer (the citation registry) ensures provenance is recoverable even if the model drops some inline citations.

**Graceful degradation.** SearXNG down → `ok=False` with error text; model handles it in prose ("couldn't find reliable information"). Page read fails → error returned; model uses snippet or tries another URL. Any exception raised before the model produces text → server falls through to the plain-chat streamer. No exception breaks the chat turn visible to the user.

**Exponential backoff + jitter.** HTTP 429 from SearXNG or the model API retries with `min(BACKOFF_CAP, BACKOFF_BASE ** attempt) + random.uniform(0, BACKOFF_JITTER)` (BACKOFF_BASE=1.6, BACKOFF_CAP=30s, BACKOFF_JITTER=0.5s, MAX_RETRIES=4). In parallel deep research, the `BoundedSemaphore(DEEP_LLM_CONCURRENCY)` holds the slot during backoff, so rate-limited agents queue rather than concurrently hammering the API.

**Receipt-carrying results.** Every `web_search()` response includes a `recipe` field containing the exact endpoint URL, params dict, and max_results limit used. This makes every web fetch auditable: "which SearXNG instance, which engines, which exact query parameters produced this result."

**Model-agnostic provider abstraction.** The same tool catalog is exposed to NVIDIA (gpt-oss/kimi/glm) and Gemini via a single unified schema; `stream_turn_nvidia()` and `stream_turn_gemini()` each translate to their native wire format. Adding a new provider (e.g., Anthropic) requires one new streaming function and one format translation rule — zero changes to `agent.py` or the tool catalog.

**Deduplication at multiple levels.** In single-turn mode: source URLs are deduplicated within a search result (set-based in `web_search()`) and across the full conversation turn (agent-level `seen` set for the footer). In deep-research mode: per-agent URL dedup, domain-diversity-picking in `_pick_to_read()`, and cross-agent URL dedup in `_collect_sources()` for the final registry (cap 24). Sub-questions are also deduplicated by lowercase key before being distributed to agents.

---

## Reference tables

### DB tables / collections touched

| Name | Read/Write | Purpose |
|---|---|---|
| `chat_messages` | Write (via server.py) | Persist the final assistant reply after the stream completes |
| `chat_conversations` | Read (via server.py) | Load conversation context for thread continuity |

Note: `webtool/` itself makes no direct DB writes. The server's `/api/chat/complete` handler persists the accumulated assistant message to ArcadeDB after the SSE stream completes.

### Models used

| Model | Stage | Provider | Settings |
|---|---|---|---|
| gpt-oss-120b-vision (or kimi/glm) | Single-turn agent loop | NVIDIA | temp=0.3, max_tokens=MAX_TOKENS_OUT (8000), timeout=90s |
| Gemini v1beta (user-selected) | Single-turn agent loop | Google | temp=0.3, max_tokens=8000, thinkingConfig per model |
| User-selected model (gpt-oss/kimi/glm/gemini) | Deep plan (`_plan`) | NVIDIA or Google | max_tokens from spec; `complete_text()` blocking |
| User-selected model | Deep extract (`_extract`) | NVIDIA or Google | max_tokens=DEEP_EXTRACT_MAX_TOKENS (1200) |
| User-selected model | Deep synthesis (`_synthesize_stream`) | NVIDIA or Google | max_tokens=DEEP_SYNTH_MAX_TOKENS (8000), streaming |

### Environment-variable knobs

| Name | Default | Purpose |
|---|---|---|
| `READ_WEB_SEARCH` | `1` | Master switch — enable web search route |
| `READ_WEB_DEEP_ENABLED` | `1` | Enable parallel deep-research mode |
| `READ_WEB_READ_PAGE` | `1` | Expose `read_page` tool to the model |
| `READ_WEB_SEARXNG_URL` | `http://localhost:8080` | Self-hosted SearXNG instance root URL |
| `READ_WEB_SEARXNG_ENGINES` | `""` | Comma-list of SearXNG engines (empty = instance default) |
| `READ_WEB_SAFESEARCH` | `1` | SearXNG safe-search level (0=off, 1=moderate, 2=strict) |
| `READ_WEB_LANGUAGE` | `en` | SearXNG language filter |
| `READ_WEB_MAX_RESULTS` | `8` | Results returned per search |
| `READ_WEB_SNIPPET_MAX` | `360` | Character cap per result snippet |
| `READ_WEB_READ_MAX_CHARS` | `6000` | Character cap for fetched page text |
| `READ_WEB_HTTP_TIMEOUT` | `12.0` | Per-request HTTP timeout (seconds) |
| `READ_WEB_MAX_RETRIES` | `4` | Retry attempts on 429/5xx |
| `READ_WEB_BACKOFF_BASE` | `1.6` | Exponential backoff base |
| `READ_WEB_BACKOFF_CAP` | `30` | Max backoff sleep (seconds) |
| `READ_WEB_BACKOFF_JITTER` | `0.5` | Random jitter added per retry (seconds) |
| `READ_WEB_USER_AGENT` | Mozilla Chrome 124 | HTTP User-Agent header for SearXNG + page reads |
| `READ_WEB_FAVICON_TMPL` | Google Favicon API | Favicon URL template (`{domain}` substituted) |
| `READ_WEB_MAX_TURNS` | `6` | Max tool-call turns before forced synthesis |
| `READ_WEB_MAX_TOKENS_OUT` | `8000` | Per-turn token output limit |
| `READ_WEB_TEMPERATURE` | `0.3` | Model temperature (low = stable query framing) |
| `READ_WEB_MODEL_TIMEOUT` | `90` | Per-turn model streaming timeout (seconds) |
| `READ_WEB_BURST_SLEEP` | `0.4` | Sleep between successive tool calls (seconds) |
| `READ_WEB_DEEP_TRACKS` | `10` | Number of parallel research agents |
| `READ_WEB_DEEP_RESULTS` | `6` | Search results per agent query |
| `READ_WEB_DEEP_READ` | `2` | Pages each agent reads in full |
| `READ_WEB_DEEP_QUERIES` | `2` | Search queries framed per sub-question |
| `READ_WEB_DEEP_LLM_CONCURRENCY` | `4` | Max concurrent model calls across agents |
| `READ_WEB_DEEP_SYNTH_MAX_TOKENS` | `8000` | Token budget for final synthesis |
| `READ_WEB_DEEP_EXTRACT_MAX_TOKENS` | `1200` | Token budget per agent extraction |
| `READ_WEB_DEEP_TRACK_TIMEOUT` | `120` | Wall-clock timeout per agent (seconds) |
| `NVIDIA_CHAT_URL` | `https://integrate.api.nvidia.com/v1/chat/completions` | NVIDIA model endpoint |
| `NVIDIA_API_KEY` | — | NVIDIA API key (required for gpt-oss/kimi/glm) |
| `GEMINI_BASE` | `https://generativelanguage.googleapis.com/v1beta` | Gemini endpoint base |
| `GEMINI_API_KEY` | — | Google Gemini API key |





# Data Lookup — Exact Cross-Integration Retrieval

The Data Lookup subsystem is the fast, exact data retrieval engine of Atmos V2. While the Investigator (read path RJR algorithm) reasons over the knowledge graph to answer causal "why" questions, the Data Lookup subsystem answers concrete "how many," "show me," and "what are" questions — delivering grounded record counts, filtered lists, per-tool breakdowns, and outcome classifications across all 18 SaaS integrations. Every number it produces traces back to a specific database query or deterministic filter over cached records. No number is ever generated by a language model; models are only used to generate query plans and prose wrappers.

The subsystem exists because data questions that look simple — "how many successful stripe charges in April?" — are deceptively hard to answer correctly. Success is not a literal field value; April is not directly indexable in a JSON-string column; "successful" on a Mixpanel event means the event is named "Purchase," while on Stripe it means `status=succeeded`. The Data Lookup subsystem solves these problems with four coordinated layers: a deterministic query-understanding and routing layer (the lookup agent), a pure-read in-memory search layer over the knowledge graph (lookup tools and integration plan), a receipt-carrying database evidence layer (evidence tools with FieldIndex), and a dynamic query execution engine (dataquery) that handles ordering, aggregation, and comparison operations over cached event scopes.

The tech stack at a glance: ArcadeDB (`atmos_kg` database) for all database reads; in-memory KG snapshot (pickled and signature-validated at `~/.cache/atmos_kg/`) for zero-latency per-query filtering; EmbeddingGemma-308M (768-d, MPS) for semantic recall; gpt-oss-120b (NVIDIA endpoint, `temperature=0`, `reasoning_effort="low"`) for query plan generation and LLM topic selection; all outcome classification and field filtering done deterministically without any model call. Thread-local caches (`~/.cache/atmos_kg/inv_events_<thread_id>.json`, `lookup_events_<thread_id>.json`) isolate each conversation's scoped record set for follow-up referent memory.

The full subsystem runs in the `.venv` Python environment (chat server process) for in-process paths and the system `python3` for subprocess paths that require EmbeddingGemma. It never writes to ArcadeDB, never writes to `signal_clean`, and never produces a number without a receipt. The read-path investigation and the lookup subsystem share a single source of truth for outcome semantics (the `evidence_tools` vocabulary), so "63 successful" means the same thing whether surfaced by the investigator or a follow-up data query.

---

## Data flow at a glance

### End-to-end pipeline (numbered stages)

```
1. Chat message arrives at /api/chat/complete
         │
         ▼
2. is_datalookup(query) — regex gating
         │ YES                              │ NO
         ▼                                 ▼
3. Thread-local cache check              Normal chat path (out of scope)
   inv_events_<tid>.json or
   lookup_events_<tid>.json
         │ HIT                             │ MISS
         ▼                                 ▼
4a. In-process datalookup              4b. Fresh lookup subprocess
    datalookup.lookup()                    chat_lookup.main()
    (answer_over OR answer_dynamic)              │
         │                                       │
         │                               5. KG load + route decision
         │                                  (integration-direct /
         │                                   funnel-scoped /
         │                                   agentic all-18)
         │                                       │
         │                               6. lookup_agent.run()
         │                                  OR events + datalookup
         │                                       │
         ▼                                       ▼
7. Five fast paths in lookup_agent (before LLM fallback)
   ├─ MEMORY path   — referent follow-ups from cached scope
   ├─ PER-EACH path — N records per integration, all 18 tools
   ├─ MULTI path    — deterministic ≥2-tool count + breakdown
   ├─ OUTCOME path  — semantic success/failure discovery
   └─ HEURISTIC     — regex-only, no LLM
         │ (only if no fast path fires)
         ▼
8. Agentic search loop (gpt-oss-120b, max LOOKUP_AGENT_MAX_STEPS steps)
   _guard_args() merges deterministic filters over LLM args
         │
         ▼
9. lookup_tools.search_records / multi_integration_search
   evidence_tools count / breakdown / sample / classify_events
         │
         ▼
10. _finalize(): sort + cap + _summarize() + _write_lookup_cache()
         │
         ▼
11. Result returned to /api/chat/complete
    answer_text + block + groups + integration_counts
         │ verbatim=True (agentic)         │ verbatim=False
         ▼                                 ▼
12. Chat server streams answer to frontend (SSE)
    LookupResults renders count + breakdown + records grid
```

### Stage in → out summary

| # | Stage | In | Out |
|---|-------|----|-----|
| 1 | Chat request | HTTP POST `/api/chat/complete` with `query`, `thread_id`, `context` | Routed to lookup subsystem |
| 2 | `is_datalookup()` gate | Raw query string | Boolean: enter lookup or normal chat |
| 3 | Cache check | `thread_id` → filesystem lookup | Hit: scoped records list. Miss: trigger subprocess |
| 4a | `datalookup.lookup()` | Cached records + query | `answer_over` flat count or `answer_dynamic` plan |
| 4b | `chat_lookup.main()` | KG + query + thread_id | Scoped records + answer (subprocess) |
| 5 | Route decision | Query features (funnel words, named tools, record-type keywords) | One of: integration-direct / funnel-scoped / agentic |
| 6 | `lookup_agent.run()` | KG + query + context + emitter | Lookup result dict or None (falls to step 7) |
| 7 | Fast paths | Parsed `_understand()` output | Pre-built result dict or None |
| 8 | Agentic loop | `_AGENT_SYSTEM` prompt + LLM | JSON action per step; tool calls guarded by `_guard_args()` |
| 9 | Tool execution | Tool name + guarded args | Records, counts, breakdowns from `lookup_tools` / `evidence_tools` |
| 10 | `_finalize()` | Best result + user sort/limit | Sorted, grouped, summarized result + cached scope |
| 11 | Server streaming | Result dict | SSE events to frontend |
| 12 | Frontend render | `groups`, `integration_counts`, `answer` | User-visible lookup card |

---

## Stages in detail

### Stage 1-2: Chat routing and datalookup gate

**Input:** Raw HTTP POST body — `query` (string), `thread_id` (string), `context` (conversation history including optional `[EVIDENCE FRAME]{json}` and `[MEASURED NUMBERS]` blocks injected by server.py from prior investigations).

**Processing:** `memory.datalookup.is_datalookup(query)` applies a series of regex checks (none of which invoke a model):

- `_COUNT_RX`: matches "how many", "number of", "count", "total", "how much"
- `_LIST_RX`: matches "list", "show me", "what are", "spell out", "give me the"
- `_BREAKDOWN_RX`: matches "break down", "by integration/type/version"
- `_WHICH_RX`: matches "which ones", "by outcome", "which are those"
- A named integration or outcome word paired with `_DATA_NOUN_RX` (events-related nouns)
- `dataquery.needs_dynamic(query)`: detects ordering/temporal/superlative intent ("latest", "top N", "which day had the most", "earliest failure") when scoped to event or tool context

**Output:** Boolean. True routes to lookup; False passes to normal chat.

**Connects to:** `memory.datalookup.lookup()` (in-process path) or `brain.read.chat_lookup.main()` (subprocess path).

---

### Stage 3: Thread-local cache check

**Input:** `thread_id` string.

**Processing:** Attempt to load two candidate files from `~/.cache/atmos_kg/`:
- `inv_events_<thread_id>.json` — written by `/api/investigate` after stage M-lines (the investigation's scoped funnel events, classified by outcome via `events.intelligent_scan`)
- `lookup_events_<thread_id>.json` — written by any prior lookup in this thread

Thread-id is sanitized for filesystem safety: `re.sub(r"[^A-Za-z0-9_-]", "_", str(tid))[:80]`.

Each file contains:
```json
{
  "query": "<the query that produced this scope>",
  "records": [
    {"id": "sig_abc", "integration": "mixpanel", "stream": "events",
     "name": "Purchase", "outcome": "success", "version": "v2.2.1V",
     "actor": "user123", "time": "2026-03-15T14:23", ...},
    ...
  ]
}
```

**Output:** List of records (cache hit) or None (cache miss).

**Connects to:** Cache hit → `datalookup.lookup()`. Cache miss → `chat_lookup.main()` subprocess.

---

### Stage 4a: In-process datalookup (cache hit path)

**Module:** `memory/datalookup.py`

**Input:** Scoped event records list + query string.

**Processing:**

`datalookup.lookup(thread_id, query)` loads the cached records and extracts filter dimensions deterministically:

- `_named_integrations(query, present_ints)`: token-match against the 18 integration names using `\b{integration}\b`
- `_outcome_intent(query)`: robust regex with stems (`su?c+es+\w*` matches success/sucess/sucessful) → "success", "failure", or None
- `_named_event_names(query, names)`: match query phrases against ACTUAL event names in the scope (longest-match first; strips generic words "event(s)", "record(s)" first)
- `_named_versions(query, versions)`: match version strings present in the scope

The filter chain keeps records where all named dimensions match. An out-of-scope integration (named in query but not in the cached records) returns `{"miss": True}` with an honest explanation rather than a misleading zero.

**Two execution routes (chosen via `dataquery.needs_dynamic(query)`):**

Route A — `answer_over()` (flat filter + count + breakdown): applies the dimension filters, returns a count, `by_name` breakdown, `by_integration` breakdown, `by_outcome` dict, and a `recipe` string documenting exactly which filters were applied.

Route B — `answer_dynamic()` (ordering/aggregation): delegates to the `dataquery` engine (see Stage 7).

**Output:**
```python
{
  "count": 63,
  "recipe": "integration=mixpanel,outcome=success",
  "scope_size": 400,
  "by_name": [("Purchase", 33), ("Sign Up", 27)],
  "by_integration": [("mixpanel", 63)],
  "by_outcome": {"success": 63},
  "block": "[GROUNDED DATA LOOKUP — these numbers are computed EXACTLY ...]",
  "answer_text": "There are **63** successful events from mixpanel. By type: Purchase (33), Sign Up (27).",
  "steps": [{"title": "Reading...", "detail": "..."}, ...]
}
```

**Knob:** `DATALOOKUP_MAX_LIST` (default 50) caps enumeration results.

**Connects to:** Returns to `/api/chat/complete`. If `miss=True`, triggers the subprocess path instead.

---

### Stage 4b: Fresh lookup subprocess (cache miss path)

**Module:** `brain/read/chat_lookup.py`

**Input:** `query`, `thread_id`; access to full KG via `graph.KG()`.

**Processing:** Runs as `python3 -m brain.read.chat_lookup <query> --thread <tid>` (system python3 with EmbeddingGemma available).

Step 1 — KG load and signature computation: `graph.KG()` loads `atmos_kg`, computes `sig = "nodes-edges-signals"` counts from `kg.stats`. This signature is the invalidation key for all downstream caches.

Step 2 — Result cache check: key = `sha1(normalized_query | sig)[:16]` → `~/.cache/atmos_kg/chatlk_<key>.json`. Cache hit skips all processing; re-pins the scope for referent follow-ups and returns immediately.

Step 3 — Route decision (no LLM, pure logic):
- Collect integrations that carry events by sampling up to 1,500 event signals and extracting their `integration` field
- Check for funnel words via `_FUNNEL_RX` (checkout, cart, promo, shipping, conversion, churn, etc.)
- Check for integration names via word-boundary regex
- Check for record-type keywords via `_RECORD_KW_RX` (tickets, issues, messages, files, pages, PRs, docs, cards, threads, conversations, incidents, tasks, stories, epics, channels)

Three routes:

**AGENTIC ALL-18 PATH** (when `_use_agent=True`): triggered when the query names a record-only integration (jira, zendesk, slack, notion, confluence, intercom, figma, gdrive, linear, teams, github, gitlab, sentry, datadog), uses a record-type keyword without naming an event tool, or names 2+ integrations. Spawns `lookup_agent.run(kg, query, cap, "")` with the `openai/gpt-oss-120b` planner model. The agent's complete answer is flagged `"verbatim": True` (the chat model must not recompress it).

**INTEGRATION-DIRECT PATH** (when `direct=True`): query names integrations with no funnel qualifier or has an existence query. Scopes directly to those integrations' events, calls `events._build_result(scope_recs, {"method": "chat-lookup integration-direct"})`.

**FUNNEL-SCOPED PATH** (when `funnel=True`): query names a funnel word without a specific integration. Calls `events._select_event_topics(query, topics, set())` with K-sample concurrency (`READ_EVENT_TOPIC_SAMPLES`, default 3) and union, cached on `(query, topic-listing-signature)` at `~/.cache/atmos_kg/evtopic_*.json`. Calls `events._build_result(scope_recs, {"method": "chat-lookup topic-union"})`.

Step 4 — Filter the scoped events: calls `datalookup.answer_over()` or `dataquery.answer_dynamic()` depending on `needs_dynamic(query)`.

Step 5 — Persist scope: `_persist_scope(recs)` writes `lookup_events_<tid>.json` (the full scoped record set, not just a sample) so referent follow-ups can filter the exact same set.

**Output:** Prints `###CHATLK###` + JSON result (read by the server subprocess handler). Sets `"verbatim": True` if agentic.

**Connects to:** Result returned to `/api/chat/complete`; scope cached for referent follow-ups.

---

### Stage 5: Query understanding — `_understand(query)` and `_detect_stream()`

**Module:** `brain/read/lookup_agent.py`

**Input:** Raw query string.

**Processing — `_understand(query)` (lines 267–311):**

Parses all filter dimensions deterministically with no LLM:

- **Named integrations** (lines 274–277): exact `\b{name}\b` match on all 18 tool names + alias expansion (`"google drive"` → `gdrive`, `"mix panel"` → `mixpanel`, `"microsoft teams"` → `teams`) via `_ALIASES` dict
- **Synonym-implied integrations** (lines 279–281): `config.LOOKUP_INTEGRATION_SYNONYMS` maps words like `"error"` → `[sentry, datadog]`, `"tickets"` → `[zendesk, intercom, jira]`
- **Count intent** (line 282): `_COUNT_RE` matches "how many", "number of", "count", "total", "how much"
- **Sort order** (line 283): `_OLDEST_RE` vs `_LATEST_RE` → `"oldest"` or `"latest"`
- **Top-N limit** (lines 284–291): `_TOPN_RE` ("top 5", "first 3", "last 10") + `_NUM_LIMIT_RE` ("give me 3", "only 5 of them"), capped at `config.LOOKUP_MAX_LIMIT`
- **List intent** (line 293): `_LIST_RE` matches "list", "show me", "spell out", "what are those", "give me the"
- **Time window** (lines 296, 207–246): `_rel_window(query)` handles "today", "yesterday", "last 7 days", "last week/month/quarter/year", month ranges ("april to may", "from march through june"), named months ("in May", "since April") — returns ISO `(since_iso, until_iso)` or `(None, None)`
- **Structured field filters** (lines 297–306): only for fields the named integration actually has (`_HAS_FIELD` pre-computed from `config.LOOKUP_FIELD_PATHS`); `_FIELD_VOCAB` patterns match priority/severity ("high priority", "urgent", "p1", "sev-1") and status ("open", "closed", "resolved", "failed")
- **Outcome intent** (line 308): `evidence_tools.detect_outcome_intent(query)` → "success", "failure", "both", or None

**Returns:**
```python
{
  "integrations": ["jira"],
  "syn_integrations": [],
  "is_count": False,
  "sort": "latest",
  "limit": 3,
  "since": "2025-05-01T00:00:00+00:00",
  "until": None,
  "field_filters": {"priority": "high"},
  "outcome_intent": None,
  "wants_list": True
}
```

**Processing — `_detect_stream(kg, query, named)` (lines 314–337):**

If a query names a record-type word that is an actual stream of the single named tool (e.g., "sentry issues" → stream `issues`), returns that stream slug. Extracts words from the query, checks each stream in the tool's catalog (from `lookup_tools.list_streams(kg, tool)`), picks the longest match. Ensures "how many sentry issues" always returns the count for the `issues` stream (60), not sometimes 200 when the model forgot to filter.

**Connects to:** Results passed to all fast paths and `_guard_args()`.

---

### Stage 6: Guard args — `_guard_args(tool, args, query, u)`

**Module:** `brain/read/lookup_agent.py`, lines 340–381

**Input:** Tool name + model-generated args + query + `_understand()` output `u`.

**Processing:** Merges the deterministic understanding over the model's args:
- Named integrations from `_understand()` are always applied (the model cannot override them)
- Sort/limit/time/field_filters are filled in if the model omitted them (model's explicit values win; this only fills gaps)
- Count questions have `semantic_query` stripped to prevent "how many" being treated as a search phrase
- Enumeration demands set `limit=LOOKUP_MAX_LIMIT` (prevents a 5-row peek when the user asked to list all)
- Detected stream filter is applied if absent in model args

**Output:** Guarded args dict with all deterministic constraints enforced.

**Connects to:** Every agentic tool call passes through this guard.

---

### Stage 7: Five deterministic fast paths

**Module:** `brain/read/lookup_agent.py`, `run()` function (line 1001+)

These paths run before any LLM call and short-circuit the agentic loop for the most common query shapes.

#### Fast path 1: MEMORY — referent follow-ups

**Input:** Query matching `_refs_inv` regex (keywords: "those", "these", "them", "of those", "above", "from the investigation", "from the report", "from the lookup", "from the results").

**Processing (`_recall_prior_events()`, lines 836–879):**
1. Explicit word wins: "from the lookup" → `lookup_events_<tid>.json`; "from the investigation" → `inv_events_<tid>.json`
2. Explicit number wins ("those 63"): whichever cached set has a bucket of size 63 wins (investigation per-integration/outcome counts vs lookup row count)
3. Recency wins: the most recently written cache

Then `_answer_from_prior_events()` (lines 913–998) re-filters the remembered set by integration, outcome, event-type name, version, and time window from the current query, then counts or lists.

**Output:** Exact numbers from the remembered set (no recompute, no corpus scan). "From the investigation, there are **63** successful events in mixpanel."

**Moat:** "63 from lookup" cannot silently switch to a corpus count of 90. The number always matches what was shown in the prior turn.

#### Fast path 2: PER-EACH listing

**Input:** Query matching `_PER_EACH_RX` (lines 43–47: "from all", "from each", "from every", "per integration", "per tool", "each of the 18 integrations", "all of them") AND wants_list OR limit AND NOT is_count.

**Processing (`_per_each_listing()`, lines 1360–1413):**
- Extracts N from `understand["limit"]` (capped at 20)
- For each integration (named subset or all present via `lookup_tools._present_integrations(kg)`), runs ONE `search_records()` with sort + limit and lifted page cap (10,000)
- Groups results per integration, preserves true per-tool counts
- Persists `scope_records` for follow-up referents
- Renders plain-text markdown listing without any LLM summary

**Output:** All 18 integrations shown with their top-N records each; grand total. Deterministic every run.

#### Fast path 3: MULTI-INTEGRATION — deterministic ≥2-tool queries

**Input:** `len(understand["integrations"]) >= 2` AND NOT `_EXPLICIT_OUTCOME_RX` (explicit success/failure/failed/abandon words).

**Processing (`_multi_integration_answer()`, lines 1312–1357):**

Theme keyword extraction via `_theme_keywords(query, understand)` (lines 1272–1287):
- Drops integration names, record-type words ("tickets", "issues", "events"), aggregation words ("total", "top", "latest"), months, stop words
- Keeps at most 2 keywords (AND-matched — extra keywords over-filter)
- Retry ladder: 2-kw → top-1 keyword → drop keywords (honest backoff)
- Example: "critical errors in jira and datadog in April" → keywords=`["critical", "errors"]`

Per-tool fetch via `_multi_fetch()` (lines 1290–1309):
- For each named integration, calls `lookup_tools.search_records()` with theme + filters + time, page cap lifted to 10,000
- Collects per-tool true counts and merged record list
- Persists FULL matching set as `res["scope_records"]` for follow-up referents ("out of those how many from amplitude" → 62, not a fresh scan)

**Output:** Deterministic per-tool counts + grand total every run. The non-deterministic LLM planner (which dropped jira in one run, yielding 551 instead of 112) is never invoked for this path.

#### Fast path 4: OUTCOME — semantic success/failure discovery

**Input:** `understand["outcome_intent"]` is truthy ("success", "failure", or "both").

**Processing (`_outcome_answer()`, lines 617–769):**

Scope determination via `_resolve_scope()` (lines 573–614):
- If the query has a subject ("checkout"), searches for relevant topics via `evidence_tools.topics(subject, top_n=5)` and enumerates their members (scoped to named tool if one is named)
- Falls back to named tool, all tools if "across all integrations", or prior investigation scope from `[EVIDENCE FRAME]`
- Uses `event_name` dimension by default (so "successful events" counts Purchase events, NOT unrelated Sentry issue `resolved` statuses); uses `outcome` dimension only when the query names a status-bearing entity (charges, issues, tickets)

Classification via `evidence_tools.classify_events(filters, intent)`:
- Discovers which event-name and status-field values mean the requested outcome
- Returns `buckets: {"success": [{"value": "Purchase", "count": 33, "dim": "event_name"}, ...], "failure": [...], "neutral": [...]}`
- Optional term narrowing: "purchased events" keeps only Purchase-like names

Records sampled via `evidence_tools.sample(filters, n=400)`, filtered to matching outcome values, sorted and capped by user's sort/limit.

**Output:** Deterministic count + type breakdown + optional record listing. "**63 successful events** in mixpanel — Purchase (33), Add to Cart (30). (Outcome was inferred by classifying the distinct event types…)"

#### Fast path 5: Heuristic fallback

**Input:** None of the above matched; no LLM keys available or `LOOKUP_SUMMARIZE=0`.

**Processing:** Pure regex + field-value matching. Zero LLM calls.

---

### Stage 8: Agentic search loop

**Module:** `brain/read/lookup_agent.py`, lines 1070–1094

**Input:** Query + context + conversation transcript from prior steps.

**Processing:**

Model: `config.LOOKUP_PLAN_MODEL` (default `gpt-oss-120b`, NVIDIA endpoint). System prompt: `_AGENT_SYSTEM` (lines 88–193, ~2.5 KB) instructs the model to:
- Understand intent (COUNT / LIST / BREAKDOWN / DETAIL / FIND)
- Use MEMORY (prior investigation's events + prior lookup's rows)
- Maintain SCALE DISCIPLINE (count with tools, enumerate up to 50, never fetch millions)
- Understand outcome semantics via `classify_events` (semantic discovery, not keyword-match)
- Emit JSON: `{"thought": "...", "tool": "...", "args": {...}}`

Also injects `_field_hint()` output (lines 249–264): the REAL stream + field names for named tools ("jira streams=[issues, pull_requests, commits] fields=[priority, status, assignee, created_at, updated_at]"), preventing hallucinated stream names.

Per-iteration loop (max `config.LOOKUP_AGENT_MAX_STEPS`, default 6; bumped to ≥6 in chat path):
1. `_next_action()` → LLM returns JSON action
2. `_guard_args()` enforces named integrations, fills gaps, strips count-query `semantic_query`
3. Dedup check: if `(tool, args)` signature already tried, break
4. `_run_tool()` executes the tool, collects observation
5. If `result.total > 0`, set `best` and break; else loop to refine

Tools the model can call: `search_records`, `multi_integration_search`, `count_events`, `classify_events`, `breakdown_events`, `sample_events`, `timeline_density`, `field_index`, `list_streams`, `distinct_field_values`.

If loop exhausts steps with no result: `_fallback()` relaxes constraints in order — drop field_filters, drop time window, switch keywords → semantic_query, widen to all integrations. Respects named integrations (hard constraint) always.

**Output:** Best result dict (total, records, applied filters) or fallback result with honest "time window relaxed" note.

**Connects to:** `_finalize()`.

---

### Stage 9: Lookup tools — in-memory record retrieval

**Module:** `brain/read/lookup_tools.py`

**Input:** Structured filter args from fast paths or the agentic loop.

**Processing — `search_records(kg, integrations=None, keywords=None, semantic_query=None, field_filters=None, stream=None, since=None, until=None, sort="relevance", limit=None, offset=0, _qvec=None)`:**

Five-stage AND filter pipeline executed entirely in-memory (zero per-query ArcadeDB round-trips after initial KG load):

| Stage | Logic |
|-------|-------|
| Integration restrict | `_normalize_integrations()` resolves aliases + synonyms; restricts to matching signal IDs |
| Stream restrict | Case-insensitive exact match on `kg.signals[sid]["stream"]` |
| Semantic recall | EmbeddingGemma embed of `semantic_query`, `kg.topk_signals(qv, k=max(limit*5, LOOKUP_SEMANTIC_RECALL))` where `LOOKUP_SEMANTIC_RECALL=120`; skipped for latest/oldest sorts (recency sort uses full filtered set) |
| Keyword AND-filter | All keywords must appear in `normalized_text + " " + embed_text`; scoring = `hits / len(keywords)` |
| Structured-field filter | `_filterable_fields(kg, sid)` via curated `LOOKUP_FIELD_PATHS` catalog; `_field_match()` with synonym expansion (`_FIELD_SYNONYMS`: "open" also matches "to do", "in progress"); field-name aliasing (`_FIELD_ALIASES`: assignee↔owner↔author, priority↔severity) |
| Date window | `_parse_date(since/until)` → aware UTC; signals with no derivable timestamp excluded if bound is set |

Sorting: `"latest"` = `kg.signal_timestamp(sid) or _DT_MIN` descending; `"oldest"` = ascending; `"relevance"` = `(scores.get(sid), kg.signal_timestamp(sid))` desc.

Pagination: full record built (`_record(kg, sid)`) only for the returned page, not the entire result set — lazy building on sort-keyed candidates.

**Record shape:**
```python
{
  "id": sid,
  "integration": "jira",
  "stream": "issues",
  "external_id": "AT-355",
  "label": kg.label(sid),
  "text": (normalized_text or embed_text)[:600],  # LOOKUP_TEXT_PREVIEW=600
  "timestamp": "2026-03-15T14:22:00Z",
  "fields": {"status": "Open", "assignee": "Jane"},
  "score": 0.7234
}
```

**Return shape:**
```python
{
  "total": N,
  "records": [...],
  "applied": {"integrations": [...], "keywords": [...], "semantic": bool, "field_filters": {...}, ...}
}
```

**Processing — `multi_integration_search()`:**
- Embeds `semantic_query` once; calls `search_records()` per integration with `per_integration` (default 5, env: `READ_LOOKUP_PER_INTEGRATION`) results each
- Merges, re-sorts, caps at `total_limit` (default 40, env: `READ_LOOKUP_FANOUT_TOTAL`)
- Returns `{groups, merged, integration_counts}`

**Filterable-field extraction (`_filterable_fields()`):**
Two-layer approach: curated catalog `LOOKUP_FIELD_PATHS` (authoritative, per-integration field-name → dot-path list) wins; `s_mapper.map_fields()` typed triples fill secondary fields only for names not in `_RESERVED_FIELDS`.

**Knobs:** `READ_LOOKUP_SEMANTIC_RECALL` (default 120), `READ_LOOKUP_MAX_LIMIT` (default 50), `READ_LOOKUP_PER_INTEGRATION` (default 5), `READ_LOOKUP_FANOUT_TOTAL` (default 40), `LOOKUP_TEXT_PREVIEW` (default 600), `READ_LOOKUP_DEFAULT_LIMIT` (default 20).

**Connects to:** Results feed fast paths, the agentic loop, and `_finalize()`.

---

### Stage 9b: Integration plan — ranked tool prioritization

**Module:** `brain/read/integration_plan.py`

**Input:** KG + `query`, `query_emb`, `scope_result` (topics/entities from R3.0 scoping), `sub_questions` (from R1 decompose). Runs in parallel at scope time (R3.2) to rank which of the 18 tools to prioritize.

**Processing — `plan_integrations(kg, query, query_emb, scope_result, sub_questions)`:**

Four deterministic scoring sources (no LLM):

| Source | Scoring logic | Max weight |
|--------|---------------|-----------|
| Named integrations | `\b{name}\b` match in query; multi-mention boosts all: position decay `4.0 - min(pos, 3) × 0.5` | 4.0 |
| Scope density | Count of scoped signals per integration from R3.0 topics + entities; `min(2.5, cnt / max(len(scope_signals), 1) × 8.0)` | 2.5 |
| Intent regex `_INTENT_RULES` | 8 patterns (deploy/commit/error/checkout/promo/customer/support/metric/doc/design) map to prioritized tools; per match: `2.2 - rank × 0.35` | 2.2 |
| Semantic cosine | `kg.topk_signals(query_emb, k=6, restrict=scope_pool)` average cosine; adds reason "semantic fit (X.XX)" if avg ≥ `SCOPE_MIN_TOPIC_COSINE` | 2.5 |

**Output:**
```python
{
  "primary": "jira",
  "named_integration": "jira",
  "named_integrations": ["jira", "stripe"],
  "integrations": [
    {"integration": "jira", "score": 6.45,
     "reasons": ["named in the question", "5 records in scoped topics", "semantic fit (0.61)"],
     "scope_signals": 5, "streams": ["issues", "projects"]},
    ...
  ],
  "telemetry_tools": ["stripe", "amplitude", "mixpanel"],
  "error_tools": ["sentry", "datadog"],
  "change_tools": ["github", "gitlab"],
  "voice_tools": ["zendesk", "intercom"]
}
```

`format_plan_cot(plan)` renders: "Search priority: jira (named in the question, 5 records in scoped topics) → stripe (checkout & revenue impact) → amplitude (semantic fit (0.59))." shown on the scope timeline card.

**Knobs:** `READ_INTEGRATION_PLAN_TOP` (default 5), `READ_SCOPE_MIN_TOPIC_COSINE` (typically 0.55).

---

### Stage 9c: Evidence tools — database-side counting and outcome classification

**Module:** `brain/read/evidence_tools.py`

**Input:** `filters` dict (integrations, streams, pairs, text, ids, time_from, time_to) + tool-specific parameters. Reads from ArcadeDB `signal_clean` + `kg_nodes` + `kg_edges` tables.

**Processing — FieldIndex auto-discovery:**

`FieldIndex` builds a per-(integration, stream) schema index from real `signal_clean` payloads:
1. Corpus signature `_corpus_sig()`: row counts per integration — invalidates cache on data changes
2. Per-stream: sample `EVIDENCE_INDEX_SAMPLE_N` (default 8) rows of `structured_fields`; flatten via `_flatten()` to max depth 3; collect up to 4 sample values per field
3. Dimension pattern matching via `_DIM_PATTERNS` regexes: `event_name`, `version`, `platform`, `actor`, `outcome`, `time`

Result: 75 distinct (integration, stream) schemas auto-discovered with zero hardcoding.

**Processing — `compile_filters(f)` — filter → SQL WHERE:**

Translates user filters into ArcadeDB-safe SQL:
- Integration/stream membership: `integration IN [...]` and `stream IN [...]`
- Structured-field pairs via `_pair_like(key, val)`: `structured_fields LIKE '%"key": "value"%'` (also numeric bare form); escaped via `_esc()`
- Text search: lowercase LIKE across `normalized_text` and `structured_fields`
- ID list: capped at `EVIDENCE_MAX_IDS_IN` (default 800)
- Time ranges: cannot be indexed in ArcadeDB JSON strings → returned as `residual` for Python-side row evaluation in `_residual_rows()` (fetches up to `EVIDENCE_SCAN_CAP` rows, filters row-side)
- Receipt: `recipe` dict captures every applied filter + notes ("time range evaluated row-side")

**HARD RULE:** No ArcadeDB composite indexes on `signal_clean` — a composite `(integration, stream)` index returned wrong counts (3,127 vs 15,872 ground truth) for `IN + LIKE` shapes.

**Tool functions:**

`count(filters)`:
- Without time range: pure SQL `COUNT(*)` → server-side exact count
- With time range: row-side residual → `len(rows)` + `capped` + `scanned`
- Returns: `{ok, tool, value, server_side, sql, recipe}`

`breakdown(filters, by, top_n=None)`:
- Fetches residual rows; per row looks up canonical keys for the `by` dimension from FieldIndex
- Counter each value (string, max 80 chars); fallback: key-name suffix search
- Returns top `EVIDENCE_BREAKDOWN_TOP` (default 12) + `other_count` + `missing_field`

`sample(filters, n=None)`:
- Fetches `max(n*6, 60)` rows, slices to `n`
- Returns: `{ok, tool, rows: [{signal_id, integration, stream, text, fields, ts}], rows_scanned, capped, recipe}`

`timeline_density(filters, bucket="day")`:
- Fetches residual rows; extracts `_ts` per row; formats via strftime (default `%Y-%m-%d`)
- Returns sorted time-series (time ascending) + `skipped_no_timestamp`

`topics(text, top_n=8)`:
- Queries `kg_nodes` where `node_type IN ('topic', 'umbrella')` and label LIKE text
- Fallback: multi-word OR search

`topic_members(topic_id, integration=None, limit=200)`:
- `SELECT outV().node_id, outV().integration FROM kg_edges WHERE edge_type='HAS_TOPIC' AND inV().node_id=?`
- **ArcadeDB quirk:** must use `outV()`/`inV()` functions; `out.x`/`in.x` silently return null

`entity_neighbors(entity_id, limit=200)`:
- `SELECT outV().node_id, inV().node_id, edge_type FROM kg_edges WHERE outV().node_id=? OR inV().node_id=?`

**Processing — outcome semantics (`classify_events`, `classify_value`, `detect_outcome_intent`):**

`detect_outcome_intent(text)`: regex-match against `_SUCCESS_INTENT` and `_FAILURE_INTENT` patterns → "success" | "failure" | "both" | None.

`classify_value(value)`: deterministic three-tier gate (NO LLM):
1. Exact match: `_FAIL_VALUES` ({"failed", "failure", "error", "declined", "canceled", ...}), `_OK_VALUES` ({"succeeded", "success", "paid", "completed", "captured", ...})
2. Regex: `_FAIL_RX` (fail, error, declin, abandon, drop, cancel, crash, reject, timeout, bounce, refund, dispute, lost, churn)
3. Regex: `_OK_RX` (success, complet, paid, purchase, order_placed, checkout_complet, converted, sign_up, add_to_cart, begin_checkout, won, captured, approved, fulfilled, delivered, resolved, succeeded)
4. Return: "failure" | "success" | "neutral"

`classify_events(filters, intent=None)`:
1. `breakdown(filters, by="event_name", top_n=EVIDENCE_CLASSIFY_TOP)` (default top 500)
2. `breakdown(filters, by="outcome", top_n=EVIDENCE_CLASSIFY_TOP)`
3. `classify_value()` on each distinct value → bucket into `buckets["success"]`, `["failure"]`, `["neutral"]`
4. If intent matches: sum matched_count, return `matched_values` with concrete types (e.g., `["Purchase"]`)
5. `truncated=True` + `unclassified_tail` reported if distinct values exceed top_n

**Output shape (all tools):**
```python
{
  "ok": True,
  "tool": "count|breakdown|sample|timeline_density|topics|topic_members|entity_neighbors|classify_events",
  "value": N,  # or "rows": [...]
  "sql": "SELECT ...",
  "recipe": {"filters": {...}, "notes": [...]},
  "rows_scanned": N,
  "capped": bool,
  "truncated": bool,        # classify_events
  "unclassified_tail": N    # classify_events
}
```

**Knobs:** `READ_EVIDENCE_SCAN_CAP` (default 20,000), `READ_EVIDENCE_SAMPLE_N` (default 5), `READ_EVIDENCE_BREAKDOWN_TOP` (default 12), `READ_EVIDENCE_CLASSIFY_TOP` (default 500), `READ_EVIDENCE_INDEX_SAMPLE_N` (default 8), `READ_EVIDENCE_MAX_IDS_IN` (default 800).

---

### Stage 9d: Intelligent event scan — topic-first telemetry quantification

**Module:** `brain/read/events.py`

**Input:** KG + `query_text`, `query_emb`, `survivor_ids` (jury survivors), `focus_terms`, `priority_integrations`, `anchor_window`. Condition: `config.READ_EVENT_SCAN=1` AND ≥ `READ_EVENT_MIN_RELEVANT` (default 5) event signals in KG.

**Processing — `intelligent_scan(kg, query_text, query_emb, survivor_ids, focus_terms, priority_integrations, anchor_window)`:**

Step 1 — `_event_topics(kg, event_ids)`: enumerate all KG topic/umbrella nodes with ≥ `TOPIC_EVENT_MIN` (default 3) event members; for each topic, sample 8 members for success/failure count and event-name examples; sorted by topic id (deterministic).

Step 2 — `_select_event_topics(query_text, topics, survivor_topic_ids)`:
- Survivor topics always included (grounded by the jury)
- LLM selection: `config.GPTOSS_MODEL` = gpt-oss-120b, `temperature=0`, `reasoning_effort="low"`, `max_tokens=400`
- K-sample concurrency (`READ_EVENT_TOPIC_SAMPLES`, default 3): K parallel calls via `ThreadPoolExecutor`, union the selected topic IDs (topics chosen by majority are stable; covers both success and failure funnel sides)
- Cache on `(normalized_query, topic_listing_signature)` at `~/.cache/atmos_kg/evtopic_<sha1>.json`
- Timeout: `READ_EVENT_TOPIC_SELECT_TIMEOUT` (default 25 seconds)
- Fallback: 4+ character term matching against topic labels

Step 3 — build event scope:
- Initialize with survivors that are events
- Union all selected-topic event members
- Add survivor-entity-connected events (hub guard: capped at `READ_EVENT_ENTITY_HUB_MAX` (default 400) per entity)
- Sort by signal_id (stable iteration order); cap at `READ_EVENT_AGG_MAX` (default 20,000); flag `scope_capped=True` if hit

Step 4 — `_build_result(recs, scope_meta)`:

Outcome classification via `_classify(name, flat_fields)`:
- Error-key check → status-field check → event-name regex → boolean fields
- `_FAIL_RX`, `_OK_RX`, `_FAIL_STATUS`, `_OK_STATUS` **imported from `evidence_tools`** (lines 31-34) — one source of truth shared with lookup

Mirror-stream dedup via `_dedup_mirror_streams()`: when integration has both transactional (`_TXN_STREAMS`: charges, transactions, invoices, subscriptions, disputes, refunds, payment_intents, payments, orders) and webhook/log streams (`_MIRROR_STREAMS`: events, logs), drop mirrors (prevents Stripe events webhooks double-counting charges). Controlled by `READ_EVENT_DEDUP_WEBHOOKS` (default 1).

Aggregation: total + outcome split + per-version breakdown (failure % and failure-% of classified) + per-integration outcome split + success-event-name breakdown (top 6) + top errors (top 6) + top affected actors (top 12) + 8 most complete sample failures.

**Output:**
```python
{
  "total_events": 427, "failure_events": 287, "success_events": 92, "neutral_events": 48,
  "distinct_actors": 143, "failure_actor_count": 67,
  "version_breakdown": [{"version": "v2.2.1V", "total": 196, "failure": 169, "success": 14,
                          "failure_pct": 86.2, "failure_pct_classified": 92.3}, ...],
  "by_integration_outcome": [{"integration": "mixpanel", "success": 63, "failure": 62, ...}, ...],
  "success_by_name": [{"name": "Purchase", "count": 33}, {"name": "Add to Cart", "count": 30}, ...],
  "top_errors": [{"message": "PromoValidationError", "count": 62}, ...],
  "top_affected_actors": [{"actor": "cus_abc123", "failures": 15}, ...],
  "sample_failures": [...],
  "scope": {"method": "topic-selected + survivor expansion", "topics_selected": 5,
             "selected_topic_labels": [...], "scope_total": 427, "scope_capped": false}
}
```

`evidence_lines(event_scan)` renders compact numbered facts (E1, E2, ...) for the synthesis stage. `scope_records` (full list) is cached to disk for follow-up referents.

Fallback (`scan()`) for small corpora (≤ `EVENTS_LEGACY_MAX_ROWS`, default 50,000 signals): cosine recall + coherence gate (`READ_EVENT_SURVIVOR_COSINE=0.38`, shared entity / shared integration / lexical overlap), same `_build_result()` aggregation.

**Key knobs:** `READ_EVENT_SCAN` (default 1), `READ_EVENT_STREAMS` ("events,charges,event_segmentation,logs,transactions"), `READ_EVENT_DEDUP_WEBHOOKS` (default 1), `READ_EVENT_ENTITY_HUB_MAX` (default 400), `READ_EVENT_AGG_MAX` (default 20,000), `READ_EVENT_TOPIC_SAMPLES` (default 3), `READ_EVENT_TOPIC_CACHE` (default 1), `READ_EVENT_TOPIC_SELECT_TIMEOUT` (default 25), `EVENTS_INTELLIGENT` (default 1), `EVENTS_LEGACY` (default 1).

---

### Stage 10: Dynamic query engine — `dataquery`

**Module:** `memory/dataquery.py`

**Input:** Pre-scoped event records (from cache) + query string. Called when `needs_dynamic(query)` returns True (ordering, temporal, superlative, aggregation queries).

**Processing — `plan(query, recs)`:**

Plan generation via `_plan_llm()` (lines 92–200):
- **Model:** `DATAQUERY_PLAN_MODEL` env var (default `openai/gpt-oss-120b`), NVIDIA endpoint `https://integrate.api.nvidia.com/v1/chat/completions`
- **Parameters:** `temperature: 0`, `top_p: 1.0`, `max_tokens: 700`, `reasoning_effort: "low"`, `stream: False`
- Vocab provided: distinct integrations (max 40), event names (max 40), outcomes, versions (max 40), data time window, `EVENT→OUTCOME` mapping (actual scope semantics), sample record
- Returns structured plan:

```json
{
  "filters": {"integration": [...], "name": [...], "outcome": [...], "version": [...]},
  "time": {"after": "YYYY-MM-DD", "before": "YYYY-MM-DD", "last": "14d"},
  "operation": "count|list|latest|earliest|breakdown|distinct|time_span|rate|exists|compare",
  "group_by": "name|outcome|integration|version|actor|day|month",
  "sort_by": "time|name|outcome",
  "order": "asc|desc",
  "limit": 5,
  "field": "actor|version|name|integration|time",
  "sides": [{"label": "...", "filters": {...}, "metric": "count|distinct_people", "time": {...}}]
}
```

**Caching:** key = `sha1(normalized_query + sorted_vocab_json)[:16]` → `~/.cache/atmos_kg/dqplan_<sig>.json`. Same query + same scope vocab → byte-identical plan.

**Fallback: `_plan_heuristic()` (lines 203–331):** 100% deterministic regex, no LLM dependency. Covers count, list, latest, earliest, breakdown, distinct, rate, exists via `_VALID_OPS` whitelist. Behavioral phrase mapping: "abandon/cart abandon" → failure-outcome checkout events; "bought/purchas/convert" → names matching "purchase" or "charge"; "sign up/registrations" → names matching "sign". Month detection infers year from data timestamps.

**Validation (`_validate()`, lines 357–408):** whitelists `_VALID_OPS`, `_GROUPABLE`, `_VALID_FIELDS`; coerces filter values to lists; removes None/empty; validates compare-side structure. Returns None on invalid operation → defaults to count.

**Dynamic filter resolution (`_resolve_dynamic_filters()`, lines 432–473):**
- Relative time windows: `time.last: "14d"` → `time.after = (newest_record - 14 days)`
- Version sentinels: `@latest/@newest` → version on max-timestamp record; `@earliest/@oldest` → version on min-timestamp record
- Outcome-vs-name contradiction: if name filter (e.g., "Checkout Failed") conflicts with outcome filter (e.g., "success"), drop the name filter and keep the explicit outcome

**Execute (`execute()`, lines 490–551):** `sel = [r for r in recs if _match(r, plan)]` — filter by integration, name, outcome, version, actor, stream (all must be in filter value lists); time bounds as `YYYY-MM-DD` prefix comparison.

Per-operation behavior:
- `compare`: per-side filters + count or distinct-actor count → list of {label, value, unit}
- `rate`: numer/denom/pct (outcome or name matches vs total matching)
- `breakdown`: Counter on `group_by` field (day/month extracted from time); returns most_common
- `latest`/`earliest`: sort by time; top N (or 1); signals missing_time count
- `list`: sort by sort_by (default time desc); cap at `DATALOOKUP_MAX_LIST` (default 50)
- `distinct`: unique values in `field`; returns n_distinct + top values
- `time_span`: min/max timestamps
- `exists`: presence bool + count + by_name breakdown
- `count`: total matching; `_elsewhere()` clause if result=0 with time filter (shows count without time window: "None in April, but N overall in March–May")

**Render (`render()`, lines 624–751):** Converts result to markdown prose. Examples: "The 5 most recent failed events: …" for latest; "By integration: stripe (23), jira (47)…" for breakdown; "**63.0%** of events are successful (**63** of **100**)" for rate. Appends source attribution: "_Source: {operation} · {recipe} over {scope_size} events._"

**Output:**
```python
{
  "count": N,
  "recipe": "integration=stripe, outcome=failure, before 2026-06-01",
  "scope_size": 400,
  "operation": "latest",
  "records": [...],
  "answer_text": "The 5 most recent failed events: ...",
  "block": "[GROUNDED DATA LOOKUP — computed EXACTLY by a deterministic engine ...]",
  "steps": [{"title": "Plan: latest, limit=5", ...}, {"title": "Execute: 5 records", ...}]
}
```

**Knobs:** `DATAQUERY_PLAN_MODEL` (default `openai/gpt-oss-120b`), `DATALOOKUP_MAX_LIST` (default 50), `NVIDIA_API_KEY` (required for LLM plan generation).

---

### Stage 11: Finalization — `_finalize()`

**Module:** `brain/read/lookup_agent.py`, lines 1148–1202

**Input:** Best result from any fast path or agentic loop + user's sort/limit preferences.

**Processing:**
- Applies user's sort (latest/oldest, tries multiple timestamp field names: `timestamp`, `ts`, `created`, `created_at`, `time`, `date`) and limit uniformly across all paths
- Groups results by integration via `_group()`
- For count-only questions, strips empty record groups
- Summarizes via `_summarize()` (LLM if `LOOKUP_SUMMARIZE=1`, model = `config.SYNTH_MODEL`): injects **AUTHORITATIVE COUNTS** block (DB totals, the only correct numbers to cite) + rules enforcing: cite ONLY counts block verbatim, never recount sampled rows, group by tool, never invent
- Emits `answer_ready` (lets the frontend start rendering before visualization panels complete)
- Persists records to `~/.cache/atmos_kg/lookup_events_<thread_id>.json` via `_write_lookup_cache()` (capped at 1,000 records in uniform shape: `{id, integration, stream, name, outcome, version, actor, time}`)

**Output:** Complete result dict passed to `/api/chat/complete`.

---

### Stage 12: Server streaming and frontend delivery

**Module:** `server.py`, `/api/chat/complete` endpoint

**Input:** Lookup result dict + `verbatim` flag.

**Processing:**
- If `verbatim=True` (agentic lookup): stream `block` + `answer_text` unchanged via SSE; the chat model is NOT re-invoked (preserves per-tool tables, exact counts, receipt structure)
- If `verbatim=False`: feeds the `block` (GROUNDED instruction block) + count into the chat model's context; the model reads the grounded block and echoes the numbers verbatim, optionally adding prose interpretation
- Progress events emitted via `_Cap` emitter during lookup: `em.stage(...)`, `em.note(...)`, `em.answer_ready(res)`, `em.final(res)` — each becomes an SSE event

**Output:** SSE stream to the frontend with the answer and step timeline events.

---

## What the user sees

When a user asks a data question in the chat panel ("how many successful events in mixpanel last month?", "latest 5 jira tickets on checkout", "of those how many from stripe?"), the following sequence is visible:

The chat panel displays a **live lookup timeline** — a sequence of step cards that appear as the lookup progresses. For a fresh lookup, the user sees cards labeled "Connecting...", then "Selecting your funnel topics" (with a count like "123 events in the funnel scope"), then "Planning the search" with the model's live reasoning text streaming in, then "Retrieving matching records," and finally "Writing the answer."

Once the answer is ready, a **grounded answer block** appears in the chat window. The exact form depends on the query type:

For a **count query** ("how many successful stripe charges?"), the user sees a boldface number prominently displayed — "**17** successful charges in stripe" — followed by a type breakdown showing which concrete event-name or status values were classified as successful (e.g., "status=succeeded (17)"). The answer notes: "Outcome was inferred by classifying the distinct event types — these tools don't label events 'successful'/'failed' directly." This tells the user the system discovered the semantics rather than keyword-matched.

For a **list query** ("show me the latest 5 jira tickets on checkout"), the user sees a structured card or table with the actual records: each row shows the integration badge ("jira"), the record title, timestamp, key fields (status, priority, assignee), and a text preview. The answer caps at `DATALOOKUP_MAX_LIST` (default 50) records and states the total count if it exceeds the cap.

For a **multi-tool query** ("jira tickets + amplitude events + zendesk tickets, any checkout issues?"), the user sees a per-tool breakdown: "Amplitude: 62 records, Jira: 15 records, Zendesk: 35 records — Total: 112." Records are grouped by tool, and the grand total is shown at the top.

For a **follow-up referent query** ("of those 63, how many from stripe?"), the answer arrives instantly (from the in-process cache, no subprocess) and the number is guaranteed to match the prior turn's count — "53 of the 63 events were from stripe." There is no regression or recomputation against a different corpus.

For **dynamic queries** ("which version had the most failures?", "what's the failure rate of stripe charges?"), the answer states the result in natural language with the exact operation explained: "**86.2%** of v2.2.1V charges failed (169 of 196 classified events)." A source attribution line appears: "_Source: rate · integration=stripe, version=v2.2.1V over 400 scoped events._"

The server streams all of this over SSE (`text/event-stream`). Each SSE event is a JSON payload with a `type` field (`"step"`, `"answer"`, `"final"`). The frontend's `lib/chatComplete.js` reads these events and renders them in `components/chat/ChatView.js` using the `LookupResults` component for the records grid and the `LookupTimeline` / step-card components for the progress timeline. If the lookup was agentic (`verbatim=True`), the answer is streamed exactly as the agent produced it — per-tool tables, exact counts, receipt notes — without re-summarization by the chat model.

---

## Key design decisions and moats

### Anti-hallucination: outcome semantics are discovered, not guessed

"Successful" is almost never a literal field value. The outcome lives in the event name ("Purchase" = success, "Checkout Failed" = failure), a status field (`stripe.status = "succeeded"`), or a boolean. The `classify_value()` function in `evidence_tools.py` applies a deterministic three-tier gate (exact lexicon → `_FAIL_RX`/`_OK_RX` regex → neutral) to discover which concrete values in the data mean which outcome. The gate runs on ACTUAL event-name and status-field values in the scope, not on the user's query text. This prevents "how many successful events?" from matching unrelated Sentry issue `resolved` statuses when the query is about Mixpanel purchases. The shared vocabulary (`_FAIL_VALUES`, `_OK_VALUES`, `_FAIL_RX`, `_OK_RX`) is imported by `events.py` at lines 31-34 so the investigation and the lookup classify identically — one source of truth.

### Anti-hallucination: every count has a receipt

Every tool in `evidence_tools.py` returns a `recipe` dict containing the exact SQL used, the filters applied, whether time-range evaluation ran row-side (and whether it was capped), and the scan bounds (`rows_scanned`, `capped`). This means: a claim of "33 successful Purchase events in Mixpanel" is backed by an auditable receipt showing which fields were queried, which values were classified, and whether the scan was exact or approximated. The chat model is given a `block` marked `[GROUNDED DATA LOOKUP]` that instructs it to cite only the computed numbers verbatim, never recount sampled rows, and never invent.

### Anti-hallucination: `_summarize()` authority rule

The `_summarize()` function in `lookup_agent.py` injects an AUTHORITATIVE COUNTS block (the DB totals) and a rule: "cite ONLY the counts block verbatim, never recount the displayed sample rows." This prevents the classic confabulation where a model counts the 30 displayed sample rows and reports "30 records" when the true total is 450.

### Determinism: five fast paths before any LLM call

The memory, per-each, multi-integration, outcome, and heuristic fast paths handle the most common query shapes without any LLM invocation. For deterministic queries (same query + same data), the same path fires every time. The multi-integration path was specifically built to replace a non-deterministic LLM planner that dropped Jira on one run (returning 551 instead of 112). The per-each path ensures every integration is shown when the user asks for a grouped listing, never a global top-N that would drop low-volume tools.

### Determinism: `_guard_args()` enforces hard constraints over LLM args

Even in the agentic path, `_guard_args()` merges the deterministically parsed filters (named integrations, sort, limit, time, field filters) over whatever the model returned. Named integrations are never overridden by the model — "jira successful events" cannot silently scan all 18 tools.

### Determinism: K-sample union + caching for topic selection

The event topic selector (`_select_event_topics()`) is called K times concurrently (`READ_EVENT_TOPIC_SAMPLES=3`) and the results are unioned — because hosted gpt-oss is non-deterministic even at `temperature=0` (NVIDIA server-side batching does not honor `seed` byte-identically). The union result is cached on `(query, topic-listing-signature)` at `~/.cache/atmos_kg/evtopic_<sha1>.json`. This means: same query + same KG = identical topic selection = identical event scope every run. Mixpanel success swinging 63↔30 between runs (because the selector dropped the Purchase topic on some runs) is eliminated.

### Determinism: prelim-hypothesis cache for jury stability

`scope.prelim_hypotheses` and `decompose.decompose` cache their output on `(query, KG-signature)` at `~/.cache/atmos_kg/hyp_*.json` (knob: `READ_HYP_CACHE`). The KG signature is the node-edge-signal count from `kg.stats`, so the cache auto-invalidates when the KG is rebuilt. This stops run-to-run jury survivor swings (14↔31↔38) caused by the prelim-hypothesis lottery.

### Topic-first event scan eliminates failure bias

The KG clusters success vs failure events into separate entity-disjoint topics (e.g., Mixpanel·Purchase-Events vs Checkout-PromoValidationError). A pure cosine scan from jury survivors is failure-biased because survivors tend to be failure-related. `intelligent_scan()` explicitly enumerates both sides of the funnel (success AND failure topics) before any traversal, producing a symmetric, complete scope. Measured: checkout investigation found 287F/92S (incident-connected) vs. the old cosine scan's 310F/163-noise.

### Thread-local referent memory isolation

Caches keyed on `thread_id` prevent cross-thread contamination. The referent resolution ladder (`_recall_prior_events()`) breaks ambiguity deterministically: explicit naming wins → explicit number matches (e.g., "those 63" → whichever cache has a bucket of size 63) → recency wins. This ensures "of those give me 5" never silently switches between two 63-record sets.

### Scale: in-memory KG, lazy record building, bounded fanout

The KG is pickled once per investigation (3.6s → 0.17s = 21× speedup via `READ_KG_CACHE`, signature-validated). All `search_records()` filtering runs on the in-memory snapshot — zero per-query ArcadeDB round-trips. Full `_record()` objects (including field extraction) are built only for the returned page, not the entire result set. Multi-tool fanout is bounded: `READ_LOOKUP_PER_INTEGRATION` (default 5) per tool, `READ_LOOKUP_FANOUT_TOTAL` (default 40) merged. Verified at 917,623 rows (atmos_scale sandbox): pair counts exact in 0.8–2.7 seconds.

### Mirror-stream dedup prevents double-counting

Stripe's `events` stream is a webhook mirror of its `charges` stream. Without dedup, a failed charge would appear twice. `_dedup_mirror_streams()` detects when an integration has both a transactional stream (`_TXN_STREAMS`: charges, transactions, invoices, subscriptions, disputes, refunds, payment_intents, payments, orders) and a mirror stream (`_MIRROR_STREAMS`: events, logs), and drops the mirrors. Stripe's true failed-charges count was 17; without dedup it reported 30. Controlled by `READ_EVENT_DEDUP_WEBHOOKS` (default ON).

### No ArcadeDB composite indexes on signal_clean

A composite `(integration, stream)` index returned wrong counts (3,127 vs 15,872 ground truth) for `IN + LIKE` query shapes. All filtering runs either via simple SQL predicates (integration/stream IN-list, text LIKE) or Python-side row evaluation for time ranges. This hard rule is enforced across the entire evidence layer.

---

## Reference tables

### Database tables / collections touched

| Table | Read/Write | Purpose |
|-------|------------|---------|
| `signal_clean` | Read | Source of all signals; `integration`, `stream`, `structured_fields` (JSON STRING), `normalized_text`, `embedding`, `signal_id` |
| `kg_nodes` | Read | Topic and entity nodes; `node_id`, `node_type`, `label`, `centroid`, `properties` |
| `kg_edges` | Read | `HAS_TOPIC`, `MENTIONS`, `REL*`, `SHARED_ENTITY` edges; accessed via `outV()`/`inV()` |
| `kg_node_facts` | Read | Per-node verified facts (provenance, evidence_span, confidence) |
| `entity_resolution_map` | Read | Mention-to-entity mapping; `mention_text`, `node_id`, `method` |
| `~/.cache/atmos_kg/inv_events_<tid>.json` | Read/Write | Investigation's scoped funnel event records for referent follow-ups |
| `~/.cache/atmos_kg/lookup_events_<tid>.json` | Read/Write | Lookup's scoped record set for referent follow-ups |
| `~/.cache/atmos_kg/chatlk_<sig>.json` | Read/Write | chat_lookup result cache; key = sha1(query + KG-sig) |
| `~/.cache/atmos_kg/evtopic_<sig>.json` | Read/Write | Event topic selection cache; key = sha1(query + topic-listing-sig) |
| `~/.cache/atmos_kg/dqplan_<sig>.json` | Read/Write | dataquery query plan cache; key = sha1(query + sorted-vocab-json) |
| `~/.cache/atmos_kg/hyp_*.json` | Read/Write | Prelim-hypothesis cache for jury stability; key = (query, KG-sig) |
| `~/.cache/atmos_kg/*.pkl` | Read/Write | KG snapshot pickle; invalidated by node-edge-signal count signature |

### Models used

| Model | Stage | Settings |
|-------|-------|---------|
| gpt-oss-120b (NVIDIA) | `lookup_agent` agentic loop (`LOOKUP_PLAN_MODEL`) | `reasoning_effort="high"`, `json_mode=True` |
| gpt-oss-120b (NVIDIA) | `events._select_event_topics` (K-sample topic selection) | `temperature=0`, `reasoning_effort="low"`, `max_tokens=400` |
| gpt-oss-120b (NVIDIA) | `dataquery._plan_llm` (`DATAQUERY_PLAN_MODEL`) | `temperature=0`, `top_p=1.0`, `max_tokens=700`, `reasoning_effort="low"`, `stream=False` |
| `config.SYNTH_MODEL` (Mistral or kimi) | `lookup_agent._summarize()` | LLM prose wrapper for final answer |
| EmbeddingGemma-308M (768-d, MPS) | `lookup_tools.search_records()` semantic recall | Cosine recall, k=`LOOKUP_SEMANTIC_RECALL` (default 120) |
| EmbeddingGemma-308M (768-d, MPS) | `integration_plan.plan_integrations()` semantic scoring | `topk_signals(query_emb, k=6)` per integration |

### Environment-variable knobs

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOOKUP_PLAN_MODEL` | `gpt-oss-120b` | LLM for agentic search loop |
| `LOOKUP_AGENT_MAX_STEPS` | 6 | Max agentic iterations before fallback (chat path bumps to ≥6) |
| `LOOKUP_MAX_LIMIT` | 50 | Cap on records returned per tool (enumeration requests bypass to 10,000 for per-each/multi-fetch) |
| `LOOKUP_DEFAULT_LIMIT` | 20 | Default limit when user doesn't specify |
| `LOOKUP_PER_INTEGRATION` | 5 | Sample size per integration in `multi_integration_search` (`READ_LOOKUP_PER_INTEGRATION`) |
| `LOOKUP_FANOUT_TOTAL` | 40 | Cap on merged records from `multi_integration_search` (`READ_LOOKUP_FANOUT_TOTAL`) |
| `LOOKUP_SUMMARIZE` | 1 | Enable LLM answer prose (0 = template) |
| `LOOKUP_FIELD_PATHS` | — | Per-integration field→dot-path mappings for filterable-field extraction |
| `LOOKUP_INTEGRATION_SYNONYMS` | — | Word→integration-list mappings (e.g., "errors"→[sentry, datadog]) |
| `LOOKUP_TEXT_PREVIEW` | 600 | Max chars of signal text in returned records |
| `READ_LOOKUP_SEMANTIC_RECALL` | 120 | EmbeddingGemma top-k for semantic recall in `search_records` |
| `DATALOOKUP_MAX_LIST` | 50 | Max records enumerated in list/latest/earliest answers |
| `DATAQUERY_PLAN_MODEL` | `openai/gpt-oss-120b` | Model for `dataquery._plan_llm` |
| `READ_EVIDENCE_SCAN_CAP` | 20,000 | Row-side evaluation row limit |
| `READ_EVIDENCE_BREAKDOWN_TOP` | 12 | GROUP-BY top-N values |
| `READ_EVIDENCE_CLASSIFY_TOP` | 500 | Distinct value cap in `classify_events` |
| `READ_EVIDENCE_INDEX_SAMPLE_N` | 8 | Rows per (integration, stream) for FieldIndex discovery |
| `READ_EVIDENCE_MAX_IDS_IN` | 800 | Cap on signal_id IN-list clause |
| `READ_EVENT_SCAN` | 1 | Master switch for `intelligent_scan` |
| `READ_EVENT_STREAMS` | `events,charges,event_segmentation,logs,transactions` | Stream names to include as events |
| `READ_EVENT_DEDUP_WEBHOOKS` | 1 | Drop webhook mirror streams when transactional stream present |
| `READ_EVENT_ENTITY_HUB_MAX` | 400 | Events per entity in hub guard |
| `READ_EVENT_AGG_MAX` | 20,000 | In-memory aggregation cap |
| `READ_EVENT_MIN_RELEVANT` | 5 | Minimum event signals to attempt intelligent scan |
| `READ_EVENT_TOPIC_SAMPLES` | 3 | K parallel LLM picks for union (topic selection consistency) |
| `READ_EVENT_TOPIC_CACHE` | 1 | Cache event topic selection on query + KG signature |
| `READ_EVENT_TOPIC_SELECT_TIMEOUT` | 25 | LLM call timeout (seconds) for topic selection |
| `TOPIC_EVENT_MIN` | 3 | Minimum event members per topic to surface |
| `EVENTS_INTELLIGENT` | 1 | Use topic-first scan (1) vs legacy cosine (0) |
| `EVENTS_LEGACY` | 1 | Enable fallback cosine scan for small corpora |
| `EVENTS_LEGACY_MAX_ROWS` | 50,000 | Corpus size ceiling for legacy cosine scan |
| `READ_HYP_CACHE` | 1 | Cache prelim hypotheses on (query, KG-signature) for jury stability |
| `READ_EVENT_SCOPE_BLEND` | 0.55 | Blend weight (focus-term embedding) in legacy cosine scan |
| `READ_EVENT_MAX_SCAN` | 800 | Top-k for legacy cosine recall |
| `READ_EVENT_RELEVANCE_COSINE` | 0.40 | Relevance floor for legacy cosine gate |
| `READ_EVENT_SURVIVOR_COSINE` | 0.38 | Survivor cosine threshold for legacy coherence gate |
| `READ_INTEGRATION_PLAN_TOP` | 5 | Top-N integrations returned by integration plan |
| `READ_SCOPE_MIN_TOPIC_COSINE` | ~0.55 | Threshold for "semantic fit" reason in integration plan |
| `READ_LOOKUP_DEFAULT_LIMIT` | 20 | Default limit for `search_records` |
| `READ_KG_CACHE` | 1 | Enable KG snapshot pickle cache |
| `KG_CACHE_DIR` | `~/.cache/atmos_kg` | Directory for all caches |




# Deep Investigation — The Read Path (RJR R0→R11)

The Deep Investigation subsystem is the "why is X happening?" engine of Atmos V2. When a product manager types a causal question — "why are checkouts dropping?", "what caused the promo-code spike?" — the system does not look up a stored answer. Instead it traverses the populated knowledge graph in real time: decomposing the question, scoping to relevant topics, recalling candidate evidence via Personalized PageRank, subjecting every candidate to a deterministic ML score followed by a three-way LLM jury vote with a grounding lock, bounding the survivors into a minimum-cost connected subgraph, abductively proposing competing hypotheses, running a two-persona adversarial debate, and finally synthesizing a cited, NLI-gated root-cause case file — all streamed live to the frontend as Server-Sent Events.

The headline capability is end-to-end causal reasoning with full provenance: every claim in the final answer is anchored to a real KG node, verified by DeBERTa-NLI entailment, and color-tagged by causal role (causal / background / pre_trigger / falsifier / impact). Confidence is a calibrated, evidence-derived label — never a raw LLM hedge — and can be "high" only when a structural evidence floor (version-concentration pattern across multiple independent tools) or tight NLI pass-rate independently supports it. A full investigation takes roughly 45–60 seconds wall-clock and costs zero writes to the knowledge graph.

The technology stack, at a glance: ArcadeDB `atmos_kg` as the graph store (SQL `MATCH`/`TRAVERSE`, read-only); EmbeddingGemma-308M (768-d, MPS/CPU) for cosine ranking; GLiNER2 (NER/RE) and DeBERTa-MNLI / LettuceDetect (NLI) from the write path feeding the stored node embeddings; `ministral-3b-2512` (Mistral, 3 independent keys, token-bucket AIMD) for the Node-Jury swarm; `openai/gpt-oss-120b` (NVIDIA NIM) for routing, decomposition, hypothesis generation, debate, hypothesize, and inner synthesis stages; `moonshotai/kimi-k2.6` for the final R10 synthesis with live streaming CoT; networkx for Personalized PageRank and Prize-Collecting Steiner Tree; `~/.cache/atmos_kg/` for deterministic hypothesis and event-scope caches. All LLM calls use `temperature=0` (inner stages) or `temperature=0.4`/`0.73` (synthesis), with `seed=0` and JSON-mode enforcement throughout.

---

## Data flow at a glance

```
User query + conversation context
          │
          ▼
┌────────────────────────────────────────────────────────────────┐
│  R0  Router — classify: investigation / lookup / chat          │
│       model: gpt-oss-120b  temp=1.0  reasoning_effort=high    │
└───────────────────────────────┬────────────────────────────────┘
                                │ route=investigation
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R1  Decompose — 3–5 sub-questions                             │
│       model: gpt-oss-120b  temp=0  cache: dec{key}.json        │
└───────────────────────────────┬────────────────────────────────┘
                                │ sub_questions[]
                    ┌───────────┴──────────────┐
                    ▼                          ▼
┌───────────────────────────┐  ┌───────────────────────────────┐
│  R2  Topic Scope          │  │  KG Load (concurrent)          │
│  cosine → top 3 topics    │  │  atmos_kg → in-memory KG       │
│  scope_signal_ids set     │  │  snapshot cache 0.2 s          │
└───────────────────────────┘  └───────────────────────────────┘
                    │
                    ▼
┌────────────────────────────────────────────────────────────────┐
│  R3  Anchors + Recall Universe                                 │
│  top-8 entity/signal anchors + 5-lens wide recall             │
│  (text kNN, literal refs, named-tool, entity-hop, time)       │
└───────────────────────────────┬────────────────────────────────┘
                                │ seeds, recall_universe ≤ 2000
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R3.5  Prelim Hypotheses — 2–4 stance targets                  │
│         model: gpt-oss-120b  temp=0                            │
│         cache: hyp_{hash(query,KG-sig)}.json                   │
└───────────────────────────────┬────────────────────────────────┘
                                │ hyps[]
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R4  Personalized PageRank Recall                              │
│  networkx PPR from anchor seeds over trust-weighted graph      │
│  hub-penalty edges; per-sub-question + merged pool ≤ 200      │
└───────────────────────────────┬────────────────────────────────┘
                                │ pool[(node_id, ppr_score)]
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R5  Score + Node-Jury + Reduce                                │
│  EmbeddingGemma cosine → ml_score ≥ 0.45 prefilter            │
│  ministral-3b-2512 jury (temp=0, seed=0, grounding lock)      │
│  token-bucket AIMD 3 keys; banded cascade early-stop          │
│  reduce: ml ≥ floor AND consensus ≥ 2/3 AND span grounded     │
└───────────────────────────────┬────────────────────────────────┘
                                │ survivors (8–40 nodes)
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R6  Frontier Expansion (up to FRONTIER_WAVES waves)           │
│  edge-traversal from survivors; soft hint nudge from jury      │
│  FRONTIER_STAY_IN_SCOPE: cannot drift out of entered topics    │
└───────────────────────────────┬────────────────────────────────┘
                                │ expanded survivors
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R5.5  Intelligent Event Scan (graph-grounded telemetry)       │
│  topic-first selection; LLM selects funnel topics (K-sample)  │
│  classify_events: outcome discovery via event-name/status dim  │
│  cache: evtopic_{hash}.json per (query, topic-listing-sig)    │
└───────────────────────────────┬────────────────────────────────┘
                                │ event_scan (counts, breakdowns)
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R7  PCST Bound (Prize-Collecting Steiner Tree)                │
│  survivors = terminals (sacred); bridge-prune; orphan-remove   │
│  prize = ml + PPR + time + consensus; cap SUBGRAPH_MAX_NODES  │
└───────────────────────────────┬────────────────────────────────┘
                                │ connected subgraph ≤ 50 nodes
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R7.5  Detective Enrichment — graph chains, timeline, roles     │
└───────────────────────────────┬────────────────────────────────┘
                                │ evidence_pack (F-refs, E-refs)
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R8  Hypothesize — abductive reasoning                         │
│  model: gpt-oss-120b  temp=0.73  json_mode=True               │
│  proposes 2–4 competing root-cause hypotheses with ledger      │
└───────────────────────────────┬────────────────────────────────┘
                                │ r8 {primary, hypotheses, evidence_pack}
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R8.5  Evidence Agent (flag-gated READ_AGENT)                  │
│  model: gpt-oss-120b with tool-use; AGENT_MAX_STEPS=15        │
│  tools: count/breakdown/sample/field_index/search_records      │
└───────────────────────────────┬────────────────────────────────┘
                                │ extra_node_ids, findings
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  Measure Stage — deterministic, receipt-carrying counts        │
│  trigger → window; per-integration count/classify/breakdown   │
│  M-lines + receipts → evidence_pack.measured                   │
└───────────────────────────────┬────────────────────────────────┘
                                │ M-lines + measure_window
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R9  Debate — PM vs Engineer adversarial pressure-test         │
│  model: gpt-oss-120b  temp=0  json_mode=True                  │
│  pm_view + eng_view + counter_evidence + missing_data          │
│  → categorical confidence: high / medium / low                 │
└───────────────────────────────┬────────────────────────────────┘
                                │ debate_out
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R10  Synthesis — cited narrative                               │
│  model: kimi-k2.6  temp=0.4  streaming CoT                    │
│  casefile trailer: verdict + confidence + ref_classes          │
│  ruled_out from R8 ledger (deterministic, no second LLM call) │
└───────────────────────────────┬────────────────────────────────┘
                                │ narrative + trailer
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R11  NLI Gate — DeBERTa-MNLI entailment check (batched)       │
│  every (claim, cited-premise) pair; threshold 0.5              │
│  structural confidence floor suppresses false NLI downgrades   │
└───────────────────────────────┬────────────────────────────────┘
                                │ case {narrative, grounding, confidence}
                                ▼
┌────────────────────────────────────────────────────────────────┐
│  R12  Viz Build + Report Composition                           │
│  impact / graph / hypotheses panels (deterministic, no LLM)   │
│  ReportSpec: sections[] with blocks[], layers L1/L2/L3         │
└───────────────────────────────┬────────────────────────────────┘
                                │ SSE events → frontend
                                ▼
                    answer_ready → viz_plan → final
```

**Per-stage "in → out" summary:**

| # | Stage | In | Out |
|---|---|---|---|
| R0 | Router | query + context | route label |
| R1 | Decompose | query | 3–5 sub-questions (cached) |
| R2 | Scope | sub-questions + KG | entered topics + scope_signal_ids |
| R3 | Anchors + Recall Universe | scope + KG | seeds dict + recall_universe ≤ 2000 |
| R3.5 | Prelim Hypotheses | query + topics + anchors | 2–4 hypothesis dicts (cached) |
| R4 | PPR Recall | seeds + KG graph | ranked pool ≤ 200 candidates |
| R5 | Score + Jury + Reduce | pool + hyps | 8–40 grounded survivors |
| R6 | Frontier Expansion | survivors | expanded survivor set |
| R5.5 | Event Scan | survivors + KG | event_scan (counts, breakdowns) |
| R7 | PCST Bound | survivors | connected subgraph ≤ 50 nodes |
| R7.5 | Detective Enrichment | subgraph + KG | evidence_pack (F/E refs, timeline, chains) |
| R8 | Hypothesize | evidence_pack + event_scan | primary hypothesis + competing theories |
| R8.5 | Evidence Agent | hypothesis + KG tools | extra grounded nodes + findings |
| Measure | Measure Stage | r8 + survivors | M-lines + receipts + measure_window |
| R9 | Debate | evidence_pack + primary | pm_view, eng_view, confidence |
| R10 | Synthesis | evidence_pack + debate_out | narrative + casefile trailer |
| R11 | NLI Gate | narrative + evidence | grounding stats + final confidence |
| R12 | Viz + Report | full case dict | ReportSpec + visualization panels |

---

## Stages in detail

### R0 — Router (`brain/read/router.py` + `brain/read/investigate_all.py` lines 178–309)

**Input:** `query` (str), `context` (str — conversation history including any `[MEASURED NUMBERS]`, `[EVIDENCE FRAME]`, or `[FULL PRIOR INVESTIGATION]` blocks from prior turns), `on_reasoning` callback.

**Processing:**

1. **Pleasantry strip** — `_PREAMBLE_RE` removes leading greetings so "hi, why are checkouts dropping?" routes on the substantive part.
2. **LLM classification** — `gpt-oss-120b` (NVIDIA NIM), `temperature=ROUTER_TEMP` (typically 1.0), `reasoning_effort="high"`, `json_mode=True`. Output: `{"route": "investigation"|"lookup"|"chat", "reason": str, "confidence": float, "via": "llm"}`. Live reasoning is streamed via `on_reasoning` callback to the "Thinking about your question" timeline card.
3. **Deterministic safeguards** — `_safeguard_chat_override()` (catches greeting-wrapped workspace questions misfiled as chat) and `_safeguard_lookup_override()` (catches list/show/give-me queries misfiled as investigation).
4. **Fallback heuristic** — keyword scan via `_INVESTIGATE_HINTS` (53 terms) / `_LOOKUP_HINTS` (11 terms) / `_PURE_CHITCHAT` when LLM unavailable.
5. **Thread-aware follow-up guard** (lines 196–307): if context contains `[MEASURED NUMBERS]`/`[EVIDENCE FRAME]` and the query matches `_refs_prior` regex (above / the investigation / of those / you found / from the report / dont run lookup), and no new tools are named, force route to `chat` (answer from investigation's own numbers). If a standalone count query with no causal intent, downgrade to `lookup`. `READ_FORCE_ROUTE` env var overrides all.
6. **Intents detected:** `_wants_count`, `_fact_recall`, `_challenge`, `_recap`, `_wants_records`, `_causal`, `_refs_lookup`, `_refs_prior`.

**Output:** `{"route": "...", "reason": "...", "confidence": 0.5–1.0, "via": "llm"|"heuristic"|"safeguard"}`.

**Connects to:** R1 Decompose (if investigation), `lookup_agent.run()` (if lookup), `llm.complete_safe()` with chat system prompt (if chat).

**Knobs:** `READ_ROUTER_MODEL` (default `openai/gpt-oss-120b`), `ROUTER_TEMP`, `ROUTER_MAX_TOKENS`, `READ_FORCE_ROUTE`, `HYP_CACHE`, `READ_HYP_CACHE_DIR` (`~/.cache/atmos_kg`).

---

### R1 — Decompose (`brain/read/decompose.py`)

**Input:** `query`, `context`, `on_reasoning` callback, `cache_sig` (KG row-count hash for staleness detection).

**Processing:**

1. **LLM call** — `gpt-oss-120b`, `temperature=0` (deterministic), `max_tokens=256`, `json_mode=True`. System prompt `_SYSTEM` (39 lines): produce 3–5 short, non-overlapping sub-questions covering (1) triggering change, (2) error signature, (3) impact, (4) timeline.
2. **Caching** — cache key: `SHA256("dec|{query.lower()}|{SHA256(context)[:10]}|{model}")[:22]`. Saved to `~/.cache/atmos_kg/dec{key}.json`. `HYP_CACHE` env var gates caching (default on). **Why:** hosted gpt-oss is non-deterministic even at temp=0 due to NVIDIA server-side batching; caching makes subsequent runs byte-identical.
3. **Fallback** — `_fallback(query)` returns 4 template sub-questions if LLM unavailable or returns <2 items.
4. **Clean** — `_clean_list()`: filter <6-char items, deduplicate (case-insensitive), ensure "?" ending.
5. **Concurrent** with KG load (Phase 4 optimization in `investigate_all.py` line 398 via `ThreadPoolExecutor`).

**Output:** `["What recent deploy...", "What error...", "Who...", "When..."]` — 3–5 strings.

**Connects to:** R2 Scope (sub_questions passed as seeds), R3 Anchors (per-subquestion PPR seeds).

**Knobs:** `HYP_CACHE`, `READ_HYP_CACHE_DIR`, `READ_ROUTER_MODEL`.

---

### KG Load (`brain/read/graph.py` — `KG.load()`)

**Input:** ArcadeDB `atmos_kg` at `ARCADE_URL` (default `http://localhost:2480`), authenticated via `ARCADE_AUTH`.

**Tables read:**
- `kg_nodes` — all vertices: `node_id`, `node_type` (signal|entity|topic|umbrella), `entity_type`, `label`, `integration`, `stream`, `route`, `keywords`, `member_count`, `canonical_key`, `aliases`, `source_count`, `embedding` (768-d JSON string).
- `kg_edges` (status=active) — `edge_id`, `edge_type`, `predicate`, `confidence`, `evidence_span`, `source_signal_id`, `from_id`/`to_id` via `outV().node_id`/`inV().node_id` (ArcadeDB gotcha: `out.x`/`in.x` silently return null).
- `kg_node_facts` — per-node grounded facts: `node_id`, `predicate`, `value`, `evidence_span`, `confidence`, `check_passed`, `source_signal_id`.
- `signal_clean` — deduplicated records: `signal_id`, `normalized_text`, `embed_text`, `structured_fields` (JSON string, parsed to dict), `integration`, `stream`, `route`, `external_id`.

**Processing:**

1. **`_load_nodes()`** — fetch all nodes via paginated `_fetch_all()` with stable ORDER BY; parse 768-d embedding JSON → float32 numpy; initialize `self.adj[node_id] = []`.
2. **`_load_edges()`** — fetch all active edges; drop dangling (missing endpoints); append both directions to `self.adj` as `(neighbor_id, edge_idx)` tuples; materialize `MENTIONS`, `SHARED_ENTITY`, `REL_*`, and optionally `REFERENCES`/`SIMILAR_TO`/`TEMPORAL_NEAR` (if `PPR_ADMIT_WEAK_EDGES=1`).
3. **`_load_facts()`** — group by node_id into `self.facts[node_id]`.
4. **`_load_signals()`** — parse `structured_fields` JSON → dict; store in `self.signals[signal_id]`.
5. **`_build_matrices()`** — three L2-normalized dense numpy float32 matrices: `topic_mat` (n_topics × 768), `entity_mat`, `signal_mat`.
6. **`_build_ppr_graph()`** — networkx.Graph of signal+entity nodes only (no topics). Edge trust ladder: `REFERENCES=1.0, SHARED_ENTITY=0.9, REL_*=0.8, MENTIONS=0.7, SIMILAR_TO=0.5, TEMPORAL_NEAR=0.4, HAS_TOPIC=0.3`. Hub penalty: `weight /= (1 + ln(1 + degree))^PPR_HUB_PENALTY`. Convert weight → PCST cost = `1/weight`. Compute connected-component IDs (`self.comp_id`), cached for R7.
7. **Snapshot cache** — `~/.cache/atmos_kg/kg_{BRAIN_DB}_v{_CACHE_SCHEMA}.pkl`. Signature: four row counts (kg_nodes, kg_edges, kg_node_facts, signal_clean). Cache hit: 0.2 s vs 3.5 s full load. Atomic write via tempfile + `os.replace`.

**Timestamp derivation** (`signal_timestamp(signal_id)`) — derived at query time from `structured_fields` via `_TS_PRIORITY` list covering all 18 integrations (created, created_at, event_time, timestamp, occurred_at, closed_at, ts, etc.). Supports epoch (s or ms), ISO-8601, Slack-ts. Sane window: 9.46e8–4.10e9 s. Cached in `_ts_cache` per signal.

**Node text** (`node_text(node_id, max_chars=JURY_NODE_TEXT_MAX)`) — signals: prefer `normalized_text`; if <8 chars, use `embed_text` (templated structured fields); prepend `[integration/stream]`; append first 6 facts. Entities: `entity_type: label` + facts. Topics: label + 8 keywords. Markdown hygiene via `_clean()` strips `**` and `__`.

**Accessors exposed:** `get(node_id)`, `node_type()`, `is_signal()`, `is_entity()`, `neighbors(node_id, edge_types)`, `label()`, `node_text()`, `node_context()`, `node_brief()`, `structured_fields()`, `signal_timestamp()`, `signals_for_integration(integration)` (lazy, cached), `topk_topics(qvec, k)`, `topk_entities(qvec, k, restrict)`, `topk_signals(qvec, k, restrict)`, `cosine_to(qvec, node_id)`.

**Live scale (atmos_kg, 2026-06-13):** ~2,148 signals, ~658 entities, ~79 topics + 5 umbrellas, ~9,000–13,500 edges, ~9 MB of 768-d vectors.

**Connects to:** All R0–R11 stages (read-only). PURE READ — zero writes during investigation.

**Knobs:** `READ_KG_CACHE` (default on), `PPR_ADMIT_WEAK_EDGES` (default off), `PPR_ALPHA` (0.85), `PPR_HUB_PENALTY` (1.0), `JURY_NODE_TEXT_MAX` (1200 chars).

---

### R2 — Topic Scope (`brain/read/scope.py` — `scope()`)

**Input:** `kg`, `query`, `sub_questions`.

**Processing:**

1. **Named tool extraction** (`_named_integrations`, `_ambiguous_ok`) — exact word-boundary search for all 18 integration slugs + aliases; filter `config.INT_AMBIGUOUS` (`teams`, `linear`, `notion`) unless tool-ish context detected. Returns all named tools in query order (Phase 3 multi-tool fix).
2. **Batch embed** — `embedder.embed([query] + sub_questions)` → `vec_of[text]` lookup; `qvec` = query embedding.
3. **Topic ranking** — `kg.topk_topics(qvec, k=max(SCOPE_TOP_TOPICS*3, 8))` → cosine-ranked candidates; filter by `SCOPE_MIN_TOPIC_COSINE` (0.35); take top `SCOPE_TOP_TOPICS` (3). Forced fallback if zero topics pass floor (marks `below_floor: True`).
4. **Scope signal IDs** — for each entered topic: `_members(kg, topic_id)` → HAS_TOPIC members + subtopic members if umbrella. Union = `scope_signals`.
5. **Named-tool fold-in** — union `kg.signals_for_integration(slug)` into `scope_signals`; set `restrict_sigs` for anchor selection.

**Output:** `scope` dict with `query_emb`, `topics[]`, `scope_signal_ids`, `named_integration`, `named_integrations[]`, `anchors{entities, signals}`, `seeds{node_id→weight}`, `per_subq[]`, `recall_universe`, `lens_stats`.

**Connects to:** R3 (anchors), R3.5 (prelim hypotheses), R4 PPR (seeds + recall_universe), R6 frontier (scope boundary).

---

### R3 — Anchors + Recall Universe (`brain/read/scope.py` + `brain/read/recall_universe.py`)

**Input:** `scope` dict, `kg`, `qvec`.

**Anchor processing:**

- **Entities:** `kg.topk_entities(qvec, k=SCOPE_TOP_ANCHORS=8)` — top entity nodes by cosine.
- **Signals:** `kg.topk_signals(qvec, k=8, restrict=restrict_sigs or None)`.
- **Per-sub-question:** for each sub-question text, embed → own entity/signal anchors → `per_subq[i] = {q, emb, seeds{node_id→weight}, entities, signals}`.
- **Seed weighting** (`_seed_dict`): entities 1.1× vs signals; weights = max(0.0, cosine); PPR personalization vector.

**Recall Universe — `recall_universe.build()`** (5 lenses, `RECALL_WIDE=1`):

1. **by-text** — `kg.topk_signals(qvec, k=RECALL_TEXT_K=200, restrict=None)`; floor `RECALL_TEXT_MIN_COSINE=0.5`. Receipt: cosine score.
2. **by-reference** — regex `_REF_RE` extracts IDs from query (PR #, AT-, commit SHAs 7–40 chars); LIKE scan over all signal texts; cap `RECALL_REF_MAX=300`. Receipt: literal reference.
3. **by-integration** — `kg.signals_for_integration(slug)` for each named tool; unbounded. Receipt: named tool.
4. **by-entity** — BFS up to `RECALL_ENTITY_HOPS=2` hops from anchor entities via `SHARED_ENTITY`/`MENTIONS`/`REL_*`; collect SIGNAL nodes; hard stop at `RECALL_ENTITY_MAX*4`; cap to top-cosine `RECALL_ENTITY_MAX=500`. Receipt: graph neighborhood.
5. **by-time** — densest timestamp cluster of anchor signals (`_densest_window`, `RECALL_TIME_TRIM_FRAC=0.0`); pad ±`RECALL_TIME_WINDOW_H=12` hours; cap nearest-to-center `RECALL_TIME_MAX=500`. Receipt: measured timestamps.

**Union + cap:** `universe = scope_signals ∪ all_5_lenses`. If `>RECALL_UNIVERSE_MAX=2000`: `_cap_by_cosine()` — keep all topic members, rank remainder by cosine, fill to 2000.

**Output:** `universe` (set of signal_ids), `lens_stats` dict with per-lens counts + `time_window` + `time_anchor_cluster`.

**Connects to:** R4 PPR (jury candidate pool), R5 Jury (prefilter), R6 Frontier.

**Knobs:** `RECALL_WIDE` (default 1), `RECALL_TEXT_K` (200), `RECALL_TEXT_MIN_COSINE` (0.5), `RECALL_REF_MAX` (300), `RECALL_ENTITY_MAX` (500), `RECALL_ENTITY_HOPS` (2), `RECALL_TIME_MAX` (500), `RECALL_TIME_WINDOW_H` (12), `RECALL_TIME_TRIM_FRAC` (0.0), `RECALL_UNIVERSE_MAX` (2000).

---

### R3.5 — Preliminary Hypotheses (`brain/read/scope.py` — `prelim_hypotheses()`)

**Input:** `query`, `sub_questions`, topic labels, anchor labels, `on_reasoning` callback, `cache_sig` (KG row-count hash).

**Processing:**

1. **Cache lookup** — key: `SHA256(f"{query.strip().lower()}|{KG-sig}|{model}|{samples}")[:24]`. File: `~/.cache/atmos_kg/hyp_{key}.json`. **Knob:** `HYP_CACHE` (default on). Same query + same KG → identical hypotheses → identical jury input → identical survivors.
2. **K-sample generation** (`HYP_SAMPLES=2`, concurrent via ThreadPoolExecutor):
   - Sample 0: neutral framing.
   - Sample 1: operational/external-cause framing.
   - Sample 2: code/deploy-cause framing.
   - Each: `gpt-oss-120b`, `temperature=STAGE_TEMP=0`, `seed=LLM_SEED=0`, `json_mode=True`, output: `{"hypotheses": [{"id": "H1", "text": "..."}]}`. Only sample 0 streams reasoning.
3. **Dedup** — embed all candidate texts; cosine dedup at `HYP_DEDUP_COSINE=0.88`; keep first phrasing of each unique meaning; cap at `HYP_MAX=4`.
4. **Fallback** — 3 default hypotheses (recent internal change / external/third-party / pre-existing issue) if generation fails.
5. **Persist** — write to `hyp_{key}.json`.

**Output:** `[{"id": "H1", "text": "..."}, ...]` — 1–4 items, each a testable root-cause claim.

**Connects to:** R5 Jury (stance targets for each candidate node).

**Knobs:** `HYP_SAMPLES` (2), `HYP_MAX` (4), `HYP_DEDUP_COSINE` (0.88), `HYP_CACHE` (1), `READ_HYP_CACHE_DIR`.

---

### R4 — Personalized PageRank Recall (`brain/read/ppr.py`)

**Input:** `kg` (the networkx PPR graph `kg.g`), `scope` (seeds + per_subq + recall_universe).

**Processing:**

1. **Per-sub-question PPR:** `networkx.pagerank(G, alpha=PPR_ALPHA=0.85, personalization=seeds, weight="weight", max_iter=300, tol=1e-7)`.
2. **Merge:** normalize each sub-question's top scores by max-score; sum across sub-questions → `agg[nid] += score/max`. Nodes relevant to multiple sub-questions float up.
3. **Wide recall fold-in:** if `RECALL_WIDE=1`, all `recall_universe` signal IDs are included at score 0.0 (rank-neutral but jury-eligible).
4. **Cap:** sort descending; take top `PPR_TOP_N=200` (+ `per_preview` for observability).

**Output:** `pool = [(node_id, merged_ppr_score)]`, length ≤ 200; `per_preview` per-sub-question top-6.

**Connects to:** R5 Score + Jury (candidate pool).

**Knobs:** `PPR_ALPHA` (0.85), `PPR_TOP_N` (200), `PPR_HUB_PENALTY` (1.0), `PPR_ADMIT_WEAK_EDGES` (off).

---

### R5 — Score + Node-Jury + Reduce

#### R5a — ML Scoring (`brain/read/score.py` — `score_nodes()`)

**Input:** `query`, `query_emb`, `node_ids`, `kg`.

**Processing:** EmbeddingGemma-308M cosine(query_emb, node_emb) → `ml_scores{node_id: float}`. Fallback: FlagReranker (bge-reranker-v2-m3) if `JURY_SCORER="cross-encoder"` and FlagEmbedding installed.

**Measured:** relevant checkout nodes 0.55–0.68 vs unrelated 0.28. Gate: `JURY_SCORE_FLOOR=0.45`.

**Fused score** (Phase 3): `_fused(nid) = ml_score + FUSE_PPR_WEIGHT*(ppr_score/max_ppr) + FUSE_TIME_WEIGHT*exp(-time_distance/tau)`. Used for jury ordering and PCST prize.

**Knobs:** `JURY_SCORER` (cosine), `JURY_SCORE_FLOOR` (0.45), `FUSE_PPR_WEIGHT` (0.35), `FUSE_TIME_WEIGHT` (0.10).

#### R5b — Node-Jury (`brain/read/jury.py` — `judge()`)

**Input:** `kg`, `jury_ids` (prefiltered candidates with ml_score ≥ floor), `query`, `hyps`, `on_progress`.

**Prompt structure** per candidate (`build_user()`):
```
QUESTION: {question}
HYPOTHESES:
hyp_0: {hypothesis text}
...
NODE [signal/jira]: {node label}
NODE TEXT: """{node text, ≤1200 chars}"""
NODE LINKS: {6 edge labels}
Reply with JSON: {"relevant": true, "stance": {...}, "evidence_span": "", "suggest_next": []}
```

System prompt (`_SYSTEM`, jury.py line 28): non-neutral stance REQUIRES verbatim `evidence_span` from node text (grounding lock); forbid paraphrase or outside knowledge.

**Model:** `ministral-3b-2512` (Mistral), `temperature=0`, `seed=LLM_SEED=0`, `max_tokens=280`, `json_mode=True`, `LLM_MAX_RETRIES=2`, `LLM_TIMEOUT=30s`. `JURY_VOTES=1` (default, canonical seed, byte-identical). If `JURY_VOTES>1`: seed = `LLM_SEED + v*JURY_VOTE_SEED_STRIDE` per vote.

**Token-bucket rate control** (`_KeyBucket` in `brain/read/llm.py`): 3 independent Mistral keys (`MISTRAL_API_KEY_1/2/3`), each at `JURY_PER_KEY_RPS=12` tokens/s, burst capacity `JURY_KEY_BURST_SEC=1.0`. AIMD: on 429 `rate *= JURY_AIMD_BACKOFF=0.5` (floor `base*JURY_AIMD_MIN_FRAC=0.1`); on success `rate += base*JURY_AIMD_RECOVER_FRAC=0.05`. Retry-After honored. Load-aware dispatch: pick key with shortest `est_wait()`. Auto concurrency: `JURY_CONCURRENCY=0` → `max(1, 12*3*JURY_CONC_LATENCY_SEC=1.5+0.5)` ≈ 54 in-flight slots.

**Banded cascade early-stop** (`JURY_CASCADE=1`): judge in chunks of ≈ `JURY_CHUNK_SECONDS=2.0` × aggregate RPS. After each chunk: reduce survivors; stop if chunk adds `<JURY_CASCADE_MIN_NEW=3` new survivors AND total ≥ `JURY_CASCADE_MIN_SURVIVORS=8`. Measured: 590–607 calls vs 1,908 baseline (−69%); 0×429.

**Sub-floor rescue** (`JURY_RESCUE_SUBFLOOR=1`, opt-in): jury nodes below ml floor; exempt them from floor in reduce.

**Aggregation (`_aggregate()`):**
1. Normalize spans: `_norm(span) in _norm(node_text)`, min 3 chars.
2. Grounding lock: invalid span → force stance to neutral.
3. Majority vote per hypothesis; grounded_relevant votes → `consensus`.
4. Output: `{id, votes, consensus, stance, stance_counts, evidence_span, span_grounded, suggest_next}`.

**Connects to:** R5c Reduce.

**Knobs:** `JURY_VOTES` (1), `JURY_SCORE_FLOOR` (0.45), `JURY_PER_KEY_RPS` (12), `JURY_KEY_BURST_SEC` (1.0), `JURY_AIMD_BACKOFF` (0.5), `JURY_AIMD_RECOVER_FRAC` (0.05), `JURY_CONCURRENCY` (0=auto), `JURY_CASCADE` (1), `JURY_CASCADE_MIN_NEW` (3), `JURY_CASCADE_MIN_SURVIVORS` (8), `JURY_CHUNK_SECONDS` (2.0), `JURY_MAX_NODES` (0=unbounded), `JURY_RESCUE_SUBFLOOR` (0).

#### R5c — Reduce (`brain/read/reduce.py` — `reduce()`)

**Input:** jury results, ml_scores, kg, hypotheses, optional `ml_floor_exempt` set.

**Filter 1 — ML gate:** `ml_score >= JURY_SCORE_FLOOR=0.45`. Floor-exempt set bypasses this.

**Filter 2 — Consensus + Grounding:** `consensus >= JURY_CONSENSUS=0.667` AND `span_grounded=True`.

**Dedup** (`_dedup`): sort by ml_score desc; cosine dedup at `READ_DEDUP_COSINE=0.95`; keep highest-scored rep; record `dup_count`.

**Hypothesis tally** (`_tally`): per-hypothesis confirm − refute net scores across survivors.

**No-evidence exit:** if `len(survivors) <= NO_EVIDENCE_MAX_SURVIVORS=0` → return honest "no evidence" response (closes fabrication path for off-domain queries).

**Output:** `{survivors[], hyp_tally{hyp_id: {confirm, refute, score}}, suggest_next[], stats{}}`.

**Connects to:** R6 Frontier (suggest_next), R7 PCST (survivors).

**Knobs:** `JURY_CONSENSUS` (2/3), `READ_DEDUP_COSINE` (0.95), `NO_EVIDENCE_MAX_SURVIVORS` (0), `LOW_EVIDENCE_SURVIVORS` (3).

---

### R6 — Frontier Expansion (`brain/read/ppr.py` — `frontier()`)

**Input:** `kg`, `survivors`, `suggest_next` hints, `exclude` (seen set), `allowed_signals`.

**Processing:** For each survivor, visit neighbors weighted by `survivor.ml_score * edge_trust(edge_type)`. Soft hint: embed top-20 `suggest_next` → `+0.3*cosine_to(hint_vec)` bonus. Fidelity guard (`FRONTIER_STAY_IN_SCOPE=1`): frontier signals must be in `allowed_signals` (entered topic members); entities always allowed. Output: seed dict for next PPR wave, capped at `FRONTIER_TOP_K=6`.

**Repeated up to `FRONTIER_WAVES=2` times.** Threshold: `FRONTIER_MIN_SURVIVORS=8` thin-recall triggers expansion; `RECALL_WIDE=1` always runs one loosen pass.

**Accumulation fix** (Phase 2): `jr = jr + jr2` (prior wave survivors never dropped).

**Knobs:** `FRONTIER_WAVES` (2), `FRONTIER_MIN_SURVIVORS` (8), `FRONTIER_STAY_IN_SCOPE` (1), `FRONTIER_TOP_K` (6).

---

### R5.5 — Intelligent Event Scan (`brain/read/events.py` — `intelligent_scan()`)

**Input:** `kg`, `query_text`, `survivor_ids`, `focus_terms`, `priority_integrations`, `anchor_window`.

**Processing (primary mode, `EVENTS_INTELLIGENT=1`):**

1. **Topic-first selection:** enumerate all event topics (with success/failure samples); call LLM (gpt-oss-120b, json_mode) to select funnel topics covering BOTH success and failure sides — **K-sample union** (`READ_EVENT_TOPIC_SAMPLES=3`): run K times concurrently, union results → stable set (fixes "forgot purchase events" swing).
2. **Cache:** `~/.cache/atmos_kg/evtopic_{hash(query,topic-listing-sig)}.json`; invalidates when KG/listing changes. `READ_EVENT_TOPIC_CACHE` knob.
3. **Scope:** selected topics' events ∪ survivor-connected events (sharing resolved entity or same topic).
4. **Hub guard:** skip entity if degree > `READ_EVENT_ENTITY_HUB_MAX=400` (stops generic entity over-pulling).
5. **Classify outcomes** — `evidence_tools.classify_events()`: deterministic vocab; event-name and status dims; returns success/failure/neutral buckets with exact event-name/count breakdown.
6. **Legacy fallback** (`EVENTS_LEGACY=1`): cosine-scan all telemetry if intelligent yields nothing AND corpus ≤ `EVENTS_LEGACY_MAX_ROWS=50000`.

**Cache per thread:** `~/.cache/atmos_kg/inv_events_{thread_id}.json` — exact scoped event list for follow-up referents ("of those 63 how many from stripe").

**Output:** `{total_events, success_events, failure_events, neutral_events, failure_actor_count, version_breakdown, top_errors, by_integration_outcome, success_by_name, scope_records, by_event_name, sample_failures}`.

**Connects to:** R8 Hypothesize (evidence_pack event_facts), Measure stage (window derivation).

**Knobs:** `READ_EVENT_SCAN` (1), `EVENTS_INTELLIGENT` (1), `READ_EVENT_TOPIC_SAMPLES` (3), `READ_EVENT_TOPIC_CACHE` (1), `READ_EVENT_ENTITY_HUB_MAX` (400), `EVENTS_LEGACY` (1), `EVENTS_LEGACY_MAX_ROWS` (50000).

---

### R7 — PCST Bound (`brain/read/bound.py` — `bound()`)

**Input:** `kg`, `survivors` (with prize scores), `max_nodes`.

**Processing:**

1. **Prize computation:** `prize = ml_score + FUSE_PPR_WEIGHT*normalized_ppr + FUSE_TIME_WEIGHT*exp(-|ts-window_center|/tau) + BOUND_CONSENSUS_WEIGHT*consensus`.
2. **Per connected component** (reusing `kg.comp_id`): for components with >1 terminal, run `networkx.algorithms.approximation.steiner_tree()` — edges cost-weighted (`cost = 1/trust_weight`); returns minimum-cost subtree; track Steiner bridge nodes.
3. **Bridge budget cap:** if total nodes > `SUBGRAPH_MAX_NODES=50`: budget = `max(max_nodes - terminals, BOUND_MIN_BRIDGES)` bridges. Rank bridges by `(-adj_terminal_prize, -degree, bridge_id)`. Orphan pruning: iteratively remove bridges connecting <2 selected nodes.
4. **Off-graph survivors:** nodes with no data edges listed separately, not discarded.

**Output:** `{nodes[], roles{nid: "terminal"|"bridge"|"off_graph"}, edges[], terminals[], steiner_added[], off_graph[], stats{nodes, edges, steiner_added, components}}`.

**Connects to:** R7.5 Detective Enrichment, R8 Hypothesize, R10 Synthesis, Viz Builder.

**Knobs:** `SUBGRAPH_MAX_NODES` (50), `BOUND_MIN_BRIDGES` (10), `BOUND_CONSENSUS_WEIGHT` (0.5).

---

### R7.5 — Detective Enrichment (`brain/read/detective.py` — `enrich_evidence_pack()`)

**Input:** `kg`, `evidence_pack`, `bound`, `red` (reduced survivors).

**Processing:** builds `graph_chains` (trust-weighted paths linking key terminal pairs, `DETECTIVE_PATH_PAIRS=3`); chronological timeline rows; bound edge lines with F-refs; telemetry sample lines with actor/version/error. Tags rows with detective roles: causal / background / pre_trigger / falsifier / impact.

**Output:** `evidence_pack` enriched with `graph_chains`, `timeline`, `bound_edge_lines`, `telemetry_sample_lines`.

---

### R8 — Hypothesize (`brain/read/investigate.py` — `investigate()`)

**Input:** `kg`, `query`, `subs`, `reduced`, `bound`, `event_scan`, `on_reasoning`.

**Processing:**

1. **Build evidence pack** (`build_evidence_pack()`):
   - Stable order: ml_score DESC → fingerprint dedup (`_fact_fingerprint()` strips metric boilerplate) → chronological by `kg.signal_timestamp()` + node_id.
   - Assign F1…F*N* refs (cap `EVIDENCE_PACK_TOP_K=25`); build `ref_to_id` map.
   - Event telemetry → E1…En (from `events_mod.evidence_lines()`); store `event_premise` for NLI.
   - Timeline capped at `EVIDENCE_TIMELINE_LIMIT=24`.
2. **LLM call:** `gpt-oss-120b` (via `config.SYNTH_MODEL`), `temperature=0`, `max_tokens=900`, `json_mode=True`, `on_reasoning` streams live CoT. System prompt instructs: output 2–4 competing hypotheses; causation from TIMELINE (cause precedes effect); cite ONLY provided F#/E# refs; emit JSON `{reasoning, primary, hypotheses[{id, statement, evidence_for[], evidence_against[], assessment, rationale}]}`.
3. **Validation:** check every cited ref exists in `ref_to_id`/`event_premise`; normalize assessment to `{likely, possible, ruled_out}`.
4. **Fallback:** if LLM fails, surface strongest prior hypothesis from `hyp_tally`.

**Output:** `{"reasoning": str (cap 600 chars), "primary": "H1", "hypotheses": [...], "evidence_pack": pack}`.

**Connects to:** R8.5 Evidence Agent, Measure, R9 Debate, R10 Synthesis.

**Knobs:** `SYNTH_MODEL` (gpt-oss-120b), `EVIDENCE_PACK_TOP_K` (25), `EVIDENCE_TIMELINE_LIMIT` (24).

---

### R8.5 — Evidence Agent (`brain/read/agent.py` — `explore()`)

**Input:** `kg`, `query`, `primary_hypothesis`, `survivors`, `event_scan`, `scope`, `integration_plan`.

**Processing:** `gpt-oss-120b` with tool-use; up to `AGENT_MAX_STEPS=15` ReAct steps. Tools: `count_events`, `breakdown_events`, `sample_events`, `field_index`, `search_records`, `topic_members`, `entity_neighbors` (all from `brain/read/evidence_tools.py`; `FieldIndex` auto-discovers all 75 (integration, stream) schemas; every tool returns a filter recipe receipt). New grounded records merged into `evidence_pack.facts` as new F-refs.

**Output:** `{steps[], findings[], extra_node_ids[], summary: str}`.

**Connects to:** R10 Synthesis (extra F-refs in evidence_pack).

**Knobs:** `READ_AGENT` (default on), `AGENT_MAX_STEPS` (15).

---

### Measure Stage (`brain/read/measure.py`)

**Input:** `kg`, `r8`, `pack` (evidence_pack), `survivors`, `recall_window`.

**Processing (deterministic, zero LLM):**

1. **Trigger timestamp** — `_trigger_ts()`: resolve ledger refs (`trigger`/`trigger_ref`/`trigger_refs`) via `pack["ref_to_id"]` → `kg.signal_timestamp()`. Fallback: densest 80-percentile span of survivor timestamps. Fallback 2: `recall_window`. Fallback 3: corpus-wide.
2. **Window computation:** after = `[ts - MEASURE_WINDOW_PAD_H=24h, ts + MEASURE_WINDOW_SPAN_D=14d]`; before = `[ts - 14d, ts]`.
3. **Per-integration measurements** (sorted integrations from survivors, cap `MEASURE_MAX_INTEGRATIONS=6`):
   - Corpus total: `et.count({"integrations": [integ]})`.
   - Incident window count: `et.count({..., time_from, time_to})`.
   - Baseline count: `et.count({..., pre_lo, lo})`.
   - Outcome classification: `et.classify_events({...}, intent="both")` → success/failure buckets with exact event-name breakdown.
   - Dimension breakdowns (event_name, version): `et.breakdown({...}, by=dim, top_n=6)`.
   - Every call returns a receipt dict with `tool`, `value`, `recipe`, `sql`, `rows_scanned`, `capped`.
4. **M-lines assembly:** `"M1: stripe records in corpus = 450; in incident window = 312 failed, 18 succeeded"`.
5. **Exception handling:** any failure → `"M{n}: {integ} NOT measured ({error[:80]})."` and continue.

**Hard rule: NO ArcadeDB indexes on `signal_clean`** — composite (integration, stream) index returned wrong counts (3,127 vs 15,872 ground truth) for IN+LIKE shapes. All counts via full scan + row-side timestamp filter.

**Output:** `{lines: [M1, M2, ...], receipts: [{tool, value, by, rows, recipe, sql}], window: {source, trigger_ts, after[], before[]}}`. Assigned to `evidence_pack.measured`, `evidence_pack.measure_receipts`, `evidence_pack.measure_window`.

**Connects to:** R10 Synthesis (embedded in evidence payload as `[MEASURED NUMBERS]` block), Evidence Frame (for chat follow-up scoping).

**Knobs:** `READ_MEASURE_WINDOW_PAD_H` (24.0 h), `READ_MEASURE_WINDOW_SPAN_D` (14.0 d), `READ_MEASURE_MAX_INTEGRATIONS` (6), `EVIDENCE_CLASSIFY_TOP` (500).

---

### Evidence Frame Persistence

After the Measure stage, `r8["evidence_frame"]` is assembled:

```json
{
  "query": "why are checkouts dropping?",
  "integrations": ["stripe", "amplitude", "github"],
  "window": {"source": "trigger F1", "trigger_ts": "...", "after": [...], "before": [...]},
  "measured": ["M1: stripe...", ...],
  "recipes": [{...}, ...]
}
```

Persisted by the server as `[EVIDENCE FRAME]{json}` in the chat context for follow-ups. Chat follow-ups ("out of those how many from stripe") intersect this frame with their query scope deterministically, never re-scanning the corpus.

---

### R9 — Debate (`brain/read/debate.py`)

**Input:** `query`, `primary_statement`, `evidence_pack`, `on_reasoning`.

**Processing:** single `gpt-oss-120b` call, `temperature=0`, `json_mode=True`. System prompt defines two lenses:

- **PM lens:** business impact (users affected, revenue, urgency) — "is this big enough to be the root cause?"
- **Engineer lens:** causation vs correlation (timeline integrity, mechanism, confounds, missing data).

**Output fields (validated; defaults to "medium" if malformed):**
- `pm_view` (str, ≤800 chars), `eng_view` (str, ≤800 chars), `counter_evidence` (list ≤6 items ≤200 chars each), `missing_data` (str ≤500 chars), `confidence` (EXACTLY one of "high" / "medium" / "low").

**Connects to:** R10 Synthesis (confidence + counter_evidence + missing_data embedded in dossier).

**Knobs:** `DEBATE_MODEL` (gpt-oss-120b).

---

### Think Stage (`brain/read/think.py`)

**Input:** `query`, `context`, `sub_questions`.

**Processing:** single `gpt-oss-120b` call, `temperature=0`, fixed seed, `THINK_MAX_TOKENS≈300`. System prompt forbids stating conclusions or inventing numbers; instructs to cover (1) what the question asks, (2) plausible explanation types, (3) which tools to check, (4) plan for confirming causation. Output: 2–4 paragraphs plain prose.

**Gated by:** `READ_THINK` (default on) + `llm.have_keys()`. Returns `""` if flag off (graceful degradation).

**Output:** displayed as opening "Chain of Thought" card in the Investigation timeline, before any evidence is revealed.

---

### Digest Stage (`brain/read/digest.py`)

**Input:** per-stage: `stage_name`, `payload` (compact output stats).

**Processing:** deterministic templating (ZERO LLM calls). Templates per stage: decompose ("Broke the question into N sub-questions"), scope ("Entered topics: X; N records in scope"), jury ("From N judged records, M grounded survivors"), events ("N telemetry events — F failures across A actors"), etc.

**Output:** one factual sentence per call; accumulated in `stage_digests[]` and passed to R10 as a stage-log block anti-hallucination reference. Persisted in case file + thread memory for follow-up consistency.

---

### R10 — Synthesis (`brain/read/synthesize.py`)

**Input:** `kg`, `query`, `r8`, `debate_out`, `stage_digests`, `bound`, `agent_out`, `on_reasoning`.

**Processing:**

1. **Dossier assembly** — chronological timeline, graph chains, F-facts with quotes+timestamps, E-facts (telemetry aggregates), M-lines (measured counts), R8 winning hypothesis, debate views, stage log; cap at `SYNTH_DOSSIER_MAX_CHARS=50000`.
2. **User message construction** — 7 sections: USER QUESTION, GROUNDED RECORDS, TELEMETRY SUMMARY, MEASURED COUNTS, NUMBERS DISCIPLINE, PRIMARY HYPOTHESIS, FULL DOSSIER. Includes CONFIDENCE TARGET injection: if evidence shows ≥85% failures on ONE version, ≥30 total, ≥3 independent tools (`_structural_confidence()` returns "high"), injects `"high"` confidence target so badge is stable run-to-run.
3. **LLM call** — `kimi-k2.6` (via `FINAL_MODEL`), `temperature=SYNTH_TEMP=0.4`, `reasoning_effort="high"`, `max_tokens=SYNTH_MAX_TOKENS=1024`, streaming via `on_reasoning`. System prompt: verbatim `reasoner_prompt.SYSTEM` (318 lines — see Reasoner-Prompt Doctrine below). Output: 3–4 paragraphs markdown prose with `(F#)/(E#)` citations + `casefile` JSON trailer.
4. **Trailer parse** (`casefile.parse_trailer()`): extract `{verdict, confidence, ref_classes{ref: "causal"|"background"|"pre_trigger"|"falsifier"|"impact"}}` from fenced JSON block; strip from prose; fall back to composition-derived classes if trailer absent/malformed.
5. **Quality gate** (`_narrative_quality_ok()`): ≥`SYNTH_NARRATIVE_MIN_CHARS=400` chars AND ≥3 cited F#/E# refs. If failed: deterministic fallback (`detective_mod.build_expanded_narrative()`); status: `synth_status="gate_failed:len=...,cites=..."`.
6. **Verdict source** — priority: trailer verdict → narrative opening extraction → R8 statement. Recorded as `verdict_source ∈ {trailer, narrative, hypothesis}`.
7. **Ruled-out panel** (`casefile.derive_ruled_out()`) — deterministic from R8 ledger: `evidence_against` refs + `rationale`. Doctrine 10.9: "ruled out" only if disconfirming evidence present; else "unsupported by the current evidence". **No second LLM call** (old `_ruled_out_llm` deleted in Phase 1 / One Brain).
8. **Arithmetic check** (`casefile.check_arithmetic()`): regex-find "X of Y (Z%)" patterns; flag if `|X/Y*100 - Z| > 0.75`.
9. **Timeline selection** (`casefile.contract_timeline_rows()`): one row per cited F-ref; sourced from `pack["facts"]` (not the pre-capped `pack["timeline"]`); chronological.
10. **Minimum runway guarantee:** `llm.extend_deadline_to(now + SYNTH_MIN_RUNWAY_SEC=480s)` ensures synthesis gets at least 8 minutes regardless of front-half spend.

**Reasoning-Prompt Doctrine summary** (`brain/read/reasoner_prompt.py`, 318 lines):
- **LAYER A (adaptive):** question type (root-cause/inventory/status/comparison), incident type (code/vendor/config/data/multi-cause), scope, depth.
- **LAYER B (fixed, never relax):** confidence labeled evidence-keyed (§6); temporal order checked (§7 — cause precedes effect, pre-trigger scan against ALL refs, conflict → max MEDIUM); causal claims grounded with edge grades (§8 — mechanistic/correlational/order-uncertain); no fabrication (§9 — every number verbatim, no transformed stats, bounded absence claims); mandatory falsifiers (§10 — quantified, record-specific, disproof condition); ambiguity surfaced (§11); scope justified (§4); question-premise checked (§5).
- **16-stage investigation procedure** (§3): gather → skeleton → triggers → temporal scan → causal account → stress-test → confidence (last) → compose → self-check (§16, 14-point checklist).

**Connects to:** R11 NLI Gate, R12 Viz + Report.

**Knobs:** `FINAL_MODEL` (kimi-k2.6), `SYNTH_TEMP` (0.4), `SYNTH_MAX_TOKENS` (1024), `SYNTH_NARRATIVE_MIN_CHARS` (400), `SYNTH_MIN_RUNWAY_SEC` (480 s), `SYNTH_DOSSIER_MAX_CHARS` (50000), `STRUCT_CONF_FAIL_PCT` (85), `STRUCT_CONF_MIN_FAILURES` (30), `STRUCT_CONF_MIN_TOOLS` (3).

---

### R11 — NLI Gate (`brain/read/verifier.py` — `entailment_scores()`)

**Input:** `evidence_chain`, `narrative`, `root_cause`, evidence pack facts.

**Processing (three batched checks, Phase 4 — one batched forward pass per gate):**

1. **Evidence-chain verification:** (premise, claim) pairs from fallback evidence chain; premises via `_premise_for()` (normalized_text + embed_text + label + quoted fact, longest first); batch DeBERTa-MNLI entailment; threshold `ANSWER_NLI_ENTAIL_MIN=0.5`.
2. **Narrative-level verification:** `cited_sentences(narrative, valid_refs)` — sentences mentioning F#/E# refs, deduped by ref, cap 18; batch-score against premises.
3. **Root-cause entailment:** top-14 facts + top-8 event-facts against `root_cause` string.

**Output:** `grounding = {checked, entailed, pass_rate, narrative_checked, narrative_entailed, narrative_pass_rate, root_cause_entailed, root_cause_score}`.

**Confidence + caveat guards (post-synthesis):**
- Structural confidence floor: `_structural_confidence(pack)` returns "high" if version-concentration pattern → suppresses false NLI downgrades (DeBERTa often scores correct domain prose near 0).
- Weak root-cause grounding: if `root_cause_score < 0.5` AND no structural floor → downgrade confidence "high"→"medium" + caveat.
- Weak narrative: if `narrative_pass_rate < ANSWER_GROUNDING_DOWNGRADE=0.5` AND no structural floor → add grounding caveat.
- Named-tool drift: if named tools provide <34% of survivor evidence → downgrade + caveat.
- Low-evidence: if survivors ≤ `LOW_EVIDENCE_SURVIVORS=3` → caveat.
- Provider errors: if >JURY_ERROR_CAVEAT_FRAC=0.2 of judged nodes lost all votes → incompleteness caveat.

**Knobs:** `ANSWER_NLI_ENTAIL_MIN` (0.5), `ANSWER_GROUNDING_DOWNGRADE` (0.5), `LOW_EVIDENCE_SURVIVORS` (3), `JURY_ERROR_CAVEAT_FRAC` (0.2).

---

### R12 — Visualization + Report Composition

#### Viz Builder (`brain/read/viz.py`)

**Input:** `kg`, `query`, `evidence_pack`, investigation `result` dict.

**Panel gates (deterministic, no LLM):**
- **impact:** `events.total_events > 0`.
- **graph:** `subgraph.nodes ≥ 3` AND edges non-empty.
- **hypotheses:** `≥2` competing hypotheses.
- Cap: `VIZ_MAX_PANELS=5`.

**Panel builders (`_build_panel()`):**
- **impact:** `_impact_viz_data(events)` → outcomes, by_version (top 6), by_event_name (top 8), by_integration_outcome (top 8), success_by_name, top_errors, sample_failures.
- **graph:** `_subgraph_viz_data(subgraph)` → D3-friendly `{nodes: [{id, label, integration, node_type}], links: [{source, target, type, evidence_span}]}`.
- **hypotheses:** `_hypothesis_viz_data(hypotheses, result)` → items with assessment + `is_primary`; `root_cause` (500-char cap); `confidence`.

**One sanitizer:** `casefile.strip_md()` strips ALL markdown (fences, bold, italics, links, headers, strikethrough) before any label truncation. `_clean(s, n)`: word-boundary truncate to n chars.

#### Report Composer (`brain/read/report/`)

**Input:** investigation `result` dict; `compose(result) → ReportSpec`.

**Shared context (`ctx`):** `coverage.build_coverage(result)` → 18-tool strip; `scoped_tools` (union of integration plan + subgraph + events); `deploy_markers` (timestamps from change_tools); `conf = contract.conf_from_result(result)`; `actions = actions.build_actions(result)`.

**Section order (fixed, 13+ sections):** verdict-sticky (L1) → tldr (L1) → kpis (L1) → timeline (L2) → causal (L2) → evidence (L2) → territory-eng (L2, gate: change_tools ∩ scope) → territory-observability (L2, error_tools ∩ scope) → territory-analytics (L2, telemetry_tools ∩ scope) → territory-finance (L2, stripe ∈ scope AND $ fields) → territory-voice (L2, voice_tools ∩ scope) → impact (L2) → ruled-out (L2) → caveats (L2, mandatory) → actions (L1) → coverage (L2, always) → appendix (L3).

**Layers:** L1 = visible; L2 = accordion; L3 = toggle.

**Chart type selector (`viz_select.pick_viz()`):** deterministic decision matrix by (intent, data_shape, territory, n_series, cardinality). Territory overrides: finance+composition → waterfall; analytics+flow → funnel; observability+trend → annotated_line.

**Output:** `ReportSpec {archetype: "incident"|"lookup", coverage: {...}, sections: [Section]}`.

**Knobs:** `VIZ_MAX_PANELS` (5), `DETECTIVE_PATH_PAIRS` (3).

---

### LLM Provider Layer (`brain/read/llm.py`)

**Role:** low-level HTTP client routing all read-path LLM calls; determinism, rate control, deadline enforcement.

**Provider routing:**
- `_is_gptoss(model)`: starts with `"openai/gpt-oss"` → NVIDIA NIM endpoint (`NVIDIA_API_URL`).
- `_is_kimi(model)`: starts with `"moonshotai/kimi"` → NVIDIA NIM.
- Mistral models → `MISTRAL_API_URL`.

**Request body construction (`_body()`):**
- **gpt-oss:** `max_tokens = max(user_max, GPTOSS_MIN_OUTPUT_TOKENS=6000)` floor (reasoning budget); `reasoning_effort`; `seed`; `response_format: json_object` if json_mode.
- **Kimi:** `chat_template_kwargs: {"thinking": True}`; no `reasoning_effort`; full `KIMI_MAX_TOKENS=32768` (thinking blocks until done — `KIMI_FALLBACK_TIMEOUT=240s`).
- **Mistral:** `random_seed` (not `seed`); no `top_p`/`reasoning_effort`.

**Blocking call (`complete()`):** retry loop 0–`LLM_MAX_RETRIES=2`: deadline check (`_check_deadline()` raises `HaltError`); HTTP POST timeout `LLM_TIMEOUT=30s`; 429 → honor Retry-After + AIMD backoff; 400+json_mode → retry as plaintext; ≥500 → backoff retry; ≥400 client error → raise `LLMError`.

**Streaming call (`complete_stream()`):** SSE line parse; `delta.reasoning_content` → `on_reasoning()`; `delta.content` → buffer + `on_content()`; stream fail → fallback to blocking `complete()`.

**Async jury batch (`judge_batch()` + `_judge_batch_async()`):** `asyncio.gather()` over prompts × votes. Concurrency semaphore (auto-sized). Per-vote seeds: `LLM_SEED + v*JURY_VOTE_SEED_STRIDE`. Deadline-sliced waits (`_dsleep()`, `HALT_SLEEP_SLICE=1.0s`). Inflight tracking. Tolerant: failed vote → None. `LAST_JURY_STATS` populated.

**Wall-clock safety:** `set_deadline(epoch)`, `extend_deadline_to(epoch)` (extend-only), `clear_deadline()`. `HaltError` bypasses `complete_safe()` so a stalled endpoint aborts cleanly, never ships a template answer.

**JSON parser (`parse_json()`):** fence extraction → `json.loads()` → outermost `{...}`/`[...]` salvage → None (never raises).

**Knobs:** (see Reference Tables below for full list).

---

## What the user sees

When a user submits a causal question in the AI chat section, they see a live timeline of cards appearing one by one as each stage completes. The experience proceeds in roughly this order:

**1. "Thinking about your question" card** — appears immediately, streaming the gpt-oss router's live chain-of-thought reasoning in real time (character by character). The user sees the model reasoning about whether this is a causal investigation, a data lookup, or a follow-up.

**2. "Decomposing question" card** — shows the 3–5 sub-questions the system will investigate (e.g., "What recent deploy touched checkout?", "What is the error signature?", "Who is impacted?"). If the sub-questions were cached from a prior run on the same question, this appears instantly.

**3. "Mapping the knowledge graph" card** — shows which topics were entered (e.g., "Checkout Conversion Dropped", "Promo Validation Errors"), the number of records in scope, and the integration search priority. Anchor entities (e.g., "v2.2.1V", "checkout-service") are listed.

**4. "Forming preliminary hypotheses" card** — streams live reasoning from gpt-oss as it generates 2–4 competing root-cause hypotheses (e.g., "H1: v2.2.1 promo-code validation change; H2: Stripe outage"). The user sees the model's reasoning process, not just the conclusions.

**5. "Recalling evidence" card** — shows how many candidates Personalized PageRank surfaced across the 5 recall lenses (e.g., "284 candidates across text kNN, entity neighborhood, named tools").

**6. Live jury progress** — a progress bar ("Judging 152 / 284 records") updates as ministral-3b-2512 evaluates each candidate. The user can see the investigation is actively working, not stalled.

**7. "Analyzing evidence" card** — shows the jury results: how many records were judged, how many passed the consensus + grounding gate (e.g., "38 grounded survivors from 152 judged"), and the hypothesis tally (which hypotheses have positive vs negative jury consensus).

**8. "Hypothesizing root cause" card** — streams the reasoner's live thinking as it walks the evidence timeline and proposes a primary hypothesis with rationale, evidence-for, and evidence-against for each competing theory.

**9. "Pressure-testing the finding" card** — shows the PM vs Engineer debate: the PM's impact assessment, the engineer's causation critique, identified counter-evidence, and missing data. The final categorical confidence (high / medium / low) appears here.

**10. "Synthesizing your answer" card** — the final answer begins typewriting character by character. The user reads the narrative as it streams. The answer is written as flowing prose with inline citations (F1), (E1), etc.

After the typewriter completes, the frontend renders additional interactive panels:

- **Verdict badge** — a colored pill ("HIGH CONFIDENCE" / "MEDIUM CONFIDENCE" / "LOW CONFIDENCE") with the root-cause headline (≤500 chars).
- **TL;DR bullets** — 5 bullets: what happened, why, impact (who/how many), current status, next steps.
- **KPI tiles** — headline metrics: total events analyzed, failure count + percentage, distinct users affected, (if Stripe in scope) dollar amount at risk.
- **Timeline panel** — chronological event rows with pivot markers (first signal, change event, first impact), overlaid with deploy annotation lines; a cumulative count chart alongside.
- **Evidence network** — interactive D3 force-graph of the grounded subgraph (survivors + bridges), color-coded by integration, sized by degree, with edge tooltips showing evidence spans.
- **Theories tested panel** — accordion showing each competing hypothesis, its assessment (likely / possible / ruled out), rationale, and evidence-for/against refs.
- **Ruled out** — hypotheses that were discarded, with grounded reasons (never fabricated — derived deterministically from R8's jury ledger).
- **Caveats** — amber warning cards: grounding pass-rate ("X of Y cited claims entailed by source"), causal ceiling if root-cause not entailed, missing data, counter-evidence items.
- **Coverage strip** — 18-tool strip showing which integrations contributed data (lit chips) vs. were checked but found nothing (dimmed chips), with a trust line ("Based on data from X of 18 connected sources").
- **Appendix** (collapsed toggle) — raw sub-questions, missing data details.

All numbers in the final answer trace to real KG nodes or measured tool counts (M-lines). The user can click any (F1)/(E1) citation to open the source record in the Graph Explorer.

For follow-up questions ("of those how many from stripe?", "what was the total successful?"), the chat model reads from the `[MEASURED NUMBERS]` block injected by the server and answers directly from the investigation's own numbers — it never re-queries the corpus and produces a different total.

---

## Key design decisions & moats

### Anti-Hallucination: 6 Independent Locks

1. **Grounding lock in the jury** — non-neutral stance requires a verbatim `evidence_span` that is a real substring of the node text (case/whitespace-insensitive, ≥3 chars). A 3B model cannot defend a position it cannot quote. If the span is invalid, the stance is forced to neutral. This closes "model made it up" by construction.

2. **No-data exit** — if `len(survivors) ≤ NO_EVIDENCE_MAX_SURVIVORS=0` after jury reduction, the investigation returns an honest "I have no grounded evidence" response. Off-domain queries (zero survivors) never produce fabricated answers.

3. **Frontier fidelity** — expansion stays within entered topic communities (`FRONTIER_STAY_IN_SCOPE=1`). A GitHub investigation cannot drift into Datadog narratives by crossing a weak edge. Entities (the cross-tool glue) are always allowed past; signals must be topic-bounded.

4. **NLI gate (R11)** — every cited claim in the final narrative is entailment-checked against its source premise (DeBERTa-MNLI, batched, threshold 0.5). A structural confidence floor (≥85% failures on one version, ≥30 total, ≥3 tools) independently validates high confidence without relying on NLI scores (which score correct domain prose near 0 due to domain mismatch). Only one path to "high" confidence: structural evidence OR tight NLI — never LLM hedging.

5. **Ruled-out from grounded ledger** — the ruled-out panel is derived deterministically from R8's `evidence_against` refs (jury-grounded). No second LLM call that could fabricate disconfirmation. Doctrine 10.9: absence of evidence → "unsupported", not "ruled out."

6. **Reasoner-prompt doctrine (318 lines)** — hard LAYER B rules that never relax: temporal integrity (cause must precede effect; pre-trigger scan against all cited records; conflict → max MEDIUM confidence); specific attribution (distinguish total failures vs failures on suspect version vs failures matching named mechanism); mandatory falsifiers with disproof condition; bounded absence claims; no transformed statistics.

### Determinism & Reproducibility

- **Prelim hypotheses cached on `(query, KG-signature)`** — KG signature = (nodes + edges + signals row counts). Same query on same KG → identical hypotheses → identical jury input → identical survivors. New data (write-path rebuild) changes signature → fresh hypotheses. Solves the 14↔38 survivor swing that plagued pre-fix runs.
- **Decompose cached on `(query, context, model)`** — same question always decomposes identically, eliminating a second pre-jury variance source.
- **Event scope cached per `(query, topic-listing-sig)`** — same question on same KG always selects the same funnel topics; fixes the "Purchase events dropped" swing (153↔120 mixpanel).
- **Per-investigation event cache** (`inv_events_{thread_id}.json`) — follow-up referents ("of those 63 how many from stripe") answer from the exact cached set, not a fresh scan.
- **Jury determinism** — Ministral-3B at temp=0, seed=0, canonical single vote → byte-identical verdicts per node.
- **All rank-and-cap operations sort by `(score, node_id)`** — stable tie-breaks eliminate ordering-dependent survivor variance.
- **Measure stage is zero-LLM** — same trigger timestamp → same window → same counts every run.

### Provenance & Receipts

Every grounded fact, edge, count, and hypothesis carries an auditable receipt:
- KG nodes: `source_signal_id`, `evidence_span`, `confidence`, `check_passed` (NLI-verified).
- KG edges: `edge_type`, `predicate`, `evidence_span`, `confidence`, `source_signal_id`.
- F-refs in evidence_pack: source integration, timestamp, exact quote, node_id (clickable in Graph Explorer).
- E-refs: sample event id, exact event-name+count breakdown.
- M-lines: `tool`, `value`, `recipe`, `sql`, `rows_scanned`, `capped` (per measure receipt).
- Grounding stats: `{checked, entailed, pass_rate}` shipped to frontend.
- `verdict_source ∈ {trailer, narrative, hypothesis}` disambiguates where the final badge came from.
- `synth_status ∈ {ok, no_llm, empty, gate_failed:...}` records synthesis path for debugging.

### Scale

- **69% jury call reduction** — cascade early-stop + pre-filter: 590 calls vs 1,908 baseline; 0×429 both measured runs.
- **21× KG load speedup** — snapshot cache: 0.17 s vs 3.6 s full ArcadeDB fetch.
- **Graph-grounded event retrieval** — enters from survivors, traverses KG edges to structurally connected events; no cosine sweep of 917k+ telemetry rows; sub-second scoping at scale.
- **Concurrent KG load + decompose** — Phase 4: eliminates 2–5 s of pure wall-clock waste.
- **Batched NLI** — Phase 4: all entailment scoring in one batched forward pass per gate (16× vs serial DeBERTa calls).
- **PCST bound** — reduces 100k+ neighborhood tokens to ≤50 nodes for synthesis (83–99% token reduction).

---

## Reference tables

### DB Tables Touched (all PURE READ during investigation)

| Table | Read/Write | Purpose |
|---|---|---|
| `kg_nodes` | READ | Signal, entity, topic, umbrella nodes with embeddings |
| `kg_edges` | READ | Grounded relationships between nodes |
| `kg_node_facts` | READ | NLI-verified property facts per node |
| `signal_clean` | READ | Deduplicated source records with structured_fields |
| `brain_status` | READ | Investigation running-state check |
| `chat_conversations` | READ | Thread context for follow-up routing |
| `chat_messages` | READ | Prior conversation history for context building |

Cache files (not DB):
- `~/.cache/atmos_kg/kg_{BRAIN_DB}_v{schema}.pkl` — KG snapshot (auto-invalidated on write-path rebuild)
- `~/.cache/atmos_kg/hyp_{hash}.json` — prelim hypotheses (keyed on query + KG-sig)
- `~/.cache/atmos_kg/dec{hash}.json` — decomposed sub-questions (keyed on query + context)
- `~/.cache/atmos_kg/evtopic_{hash}.json` — event topic selection (keyed on query + topic-listing-sig)
- `~/.cache/atmos_kg/inv_events_{thread_id}.json` — per-investigation scoped event list

### Models Used

| Model | Stage | Settings |
|---|---|---|
| `openai/gpt-oss-120b` | R0 Router | temp=1.0, reasoning_effort=high, json_mode |
| `openai/gpt-oss-120b` | R1 Decompose | temp=0, seed=0, max_tokens=256, json_mode, cached |
| `openai/gpt-oss-120b` | R3.5 Prelim Hypotheses | temp=0, seed=0, K-sample concurrent, cached |
| `openai/gpt-oss-120b` | Think (R0.5) | temp=0, seed=0, max_tokens≈300 |
| `openai/gpt-oss-120b` | R8 Hypothesize | temp=0, max_tokens=900, json_mode, streaming CoT |
| `openai/gpt-oss-120b` | R9 Debate | temp=0, json_mode |
| `openai/gpt-oss-120b` | R8.5 Evidence Agent | tool-use, AGENT_MAX_STEPS=15 |
| `ministral-3b-2512` | R5 Node-Jury | temp=0, seed=0, max_tokens=280, json_mode, 3 keys AIMD |
| `moonshotai/kimi-k2.6` | R10 Synthesis | temp=0.4, reasoning_effort=high, max_tokens=1024, streaming |
| `EmbeddingGemma-308M` | Scoring (R5a), Dedup, ER | 768-d cosine, MPS/CPU, deterministic |
| `DeBERTa-MNLI` | R11 NLI Gate | batched entailment, threshold 0.5 |

### Environment-Variable Knobs

| Knob | Default | Purpose |
|---|---|---|
| `READ_ROUTER_MODEL` | `openai/gpt-oss-120b` | Router + decompose + hypotheses model |
| `READ_FINAL_MODEL` | `moonshotai/kimi-k2.6` | R10 synthesis model |
| `READ_JURY_MODEL` | `ministral-3b-2512` | Node-Jury model |
| `READ_SYNTH_MODEL` | `openai/gpt-oss-120b` | R8 hypothesize + R9 debate model |
| `READ_LLM_TEMPERATURE` | `0.0` | Default temperature (determinism lock) |
| `READ_LLM_SEED` | `0` | Fixed random seed |
| `READ_SYNTH_TEMP` | `0.4` | R10 synthesis temperature |
| `READ_ROUTER_TEMP` | `1.0` | R0 router temperature |
| `INVESTIGATION_BUDGET_SEC` | `300` | Wall-clock timeout (whole investigation) |
| `SYNTH_MIN_RUNWAY_SEC` | `480` | Synthesis guaranteed minimum runway |
| `JURY_SCORE_FLOOR` | `0.45` | ML cosine gate (pre-filter + reduce) |
| `JURY_CONSENSUS` | `0.667` | Jury agreement fraction (2/3) |
| `JURY_VOTES` | `1` | Votes per candidate |
| `JURY_CASCADE` | `1` | Banded cascade early-stop |
| `JURY_CASCADE_MIN_NEW` | `3` | New survivors needed to continue chunk |
| `JURY_CASCADE_MIN_SURVIVORS` | `8` | Don't cut tail below this total |
| `JURY_CHUNK_SECONDS` | `2.0` | Adaptive chunk size in scheduler-capacity seconds |
| `JURY_PER_KEY_RPS` | `12` | Per-Mistral-key rate limit |
| `JURY_CONCURRENCY` | `0` | 0=auto (~54 slots) |
| `JURY_AIMD_BACKOFF` | `0.5` | Rate multiplier on 429 |
| `JURY_AIMD_RECOVER_FRAC` | `0.05` | Rate additive recovery per success |
| `JURY_RESCUE_SUBFLOOR` | `0` | Jury sub-floor nodes (opt-in) |
| `PPR_ALPHA` | `0.85` | PageRank restart probability |
| `PPR_TOP_N` | `200` | Candidate pool per sub-question |
| `PPR_HUB_PENALTY` | `1.0` | Hub-dampening exponent |
| `PPR_ADMIT_WEAK_EDGES` | `0` | Include SIMILAR_TO/TEMPORAL_NEAR in PPR |
| `RECALL_WIDE` | `1` | Enable 5-lens wide recall |
| `RECALL_TEXT_K` | `200` | Cosine kNN pool size |
| `RECALL_TEXT_MIN_COSINE` | `0.5` | Text lens floor |
| `RECALL_ENTITY_MAX` | `500` | Max signals from entity neighborhood |
| `RECALL_ENTITY_HOPS` | `2` | Entity traversal depth |
| `RECALL_TIME_MAX` | `500` | Max signals in time window |
| `RECALL_TIME_WINDOW_H` | `12` | Time window padding (hours) |
| `RECALL_UNIVERSE_MAX` | `2000` | Hard cap on jury candidate pool |
| `SCOPE_TOP_TOPICS` | `3` | Max topics entered |
| `SCOPE_MIN_TOPIC_COSINE` | `0.35` | Topic entry floor |
| `SCOPE_TOP_ANCHORS` | `8` | Top-K entity/signal seeds |
| `HYP_SAMPLES` | `2` | Concurrent hypothesis framing samples |
| `HYP_MAX` | `4` | Max hypotheses after dedup |
| `HYP_DEDUP_COSINE` | `0.88` | Unique-meaning threshold |
| `HYP_CACHE` | `1` | Cache hypotheses and decompose |
| `READ_HYP_CACHE_DIR` | `~/.cache/atmos_kg` | Cache directory |
| `SUBGRAPH_MAX_NODES` | `50` | PCST target subgraph size |
| `BOUND_MIN_BRIDGES` | `10` | Minimum Steiner bridges |
| `BOUND_CONSENSUS_WEIGHT` | `0.5` | Jury consensus contribution to PCST prize |
| `FRONTIER_WAVES` | `2` | Max frontier expansion waves |
| `FRONTIER_MIN_SURVIVORS` | `8` | Thin-recall threshold |
| `FRONTIER_STAY_IN_SCOPE` | `1` | Anti-drift frontier fidelity guard |
| `EVENTS_INTELLIGENT` | `1` | Topic-first graph-grounded event retrieval |
| `READ_EVENT_TOPIC_SAMPLES` | `3` | K-sample union for funnel topic selection |
| `READ_EVENT_TOPIC_CACHE` | `1` | Cache event topic selection |
| `READ_EVENT_ENTITY_HUB_MAX` | `400` | Skip hub entities in event traversal |
| `EVENTS_LEGACY_MAX_ROWS` | `50000` | Legacy cosine scan corpus ceiling |
| `EVIDENCE_PACK_TOP_K` | `25` | Max F-facts in evidence pack |
| `EVIDENCE_TIMELINE_LIMIT` | `24` | Max timeline rows fed to R8 LLM |
| `ANSWER_NLI_ENTAIL_MIN` | `0.5` | NLI entailment gate threshold |
| `ANSWER_GROUNDING_DOWNGRADE` | `0.5` | Narrative pass-rate threshold for downgrade |
| `NO_EVIDENCE_MAX_SURVIVORS` | `0` | No-evidence exit threshold |
| `LOW_EVIDENCE_SURVIVORS` | `3` | Low-evidence caveat threshold |
| `JURY_ERROR_CAVEAT_FRAC` | `0.2` | Failed-vote caveat fraction |
| `READ_MEASURE_WINDOW_PAD_H` | `24.0` | Measure window: hours before trigger |
| `READ_MEASURE_WINDOW_SPAN_D` | `14.0` | Measure window: days after trigger |
| `READ_MEASURE_MAX_INTEGRATIONS` | `6` | Cap on measured integrations |
| `READ_AGENT` | `1` | Enable R8.5 evidence agent |
| `AGENT_MAX_STEPS` | `15` | Max evidence agent tool calls |
| `READ_THINK` | `1` | Enable pre-data Think stage |
| `READ_KG_CACHE` | `1` | KG snapshot caching |
| `NVIDIA_API_KEY` | (required) | NVIDIA NIM API key (gpt-oss + kimi) |
| `MISTRAL_API_KEY_1/_2/_3` | (required) | 3 independent Mistral keys (jury) |
| `NVIDIA_API_URL` | `https://integrate.api.nvidia.com/v1` | NVIDIA NIM endpoint |
| `MISTRAL_API_URL` | `https://api.mistral.ai/v1/chat/completions` | Mistral endpoint |
| `READ_FORCE_ROUTE` | (unset) | Override route for escalation |
| `READ_SERVER_SPAWN` | (unset) | If 1, ignore SIGINT (server controls lifecycle) |
| `VIZ_MAX_PANELS` | `5` | Maximum visualization panels |
| `SYNTH_DOSSIER_MAX_CHARS` | `50000` | Evidence dossier size cap for synthesis |




# Knowledge Graph — The Write Path (Raw Data → Grounded KG)

The write path is the brain's "learn" phase: it transforms 3,555 raw payloads from 18 SaaS integrations (Jira, Stripe, GitHub, Slack, Amplitude, Mixpanel, Zendesk, Notion, Figma, Sentry, Datadog, and more) into a queryable, provenance-carrying knowledge graph stored in ArcadeDB. Every node and every edge that enters the graph has a receipt — an exact source field or text span, a signal ID, an NLI confidence score, and a record of which verification check passed. Nothing is invented; nothing is assumed.

The pipeline runs as a single deterministic 16-stage sequence triggered by the frontend "Run AI Brain" button (or `python3 -m brain.run_all` at the CLI). It cascades from raw deduplication through text extraction, NLI grounding, and entity resolution, materializing the final graph in ArcadeDB and capping off with ML-discovered topics that give the read path its navigational index. Re-runs are safe and idempotent: each stage clears its own output first and skips already-processed rows, so the same raw data always produces a consistent graph.

The tech stack is deliberately stratified by cost. Cheap, cached encoders (EmbeddingGemma-308M on Apple MPS, GLiNER2, DeBERTa-NLI, HDBSCAN) run on every signal. An LLM (gpt-oss-120b via NVIDIA) is called only for the hard ~5%: ambiguous entity-resolution pairs, topic naming for umbrella clusters, and structured-signal concept extraction. Deterministic stages — the splitter, Lane S field mapping, and KG write — are model-free entirely. All writes go to the `atmos_kg` database (never the live `atmos` serving the chat layer), enforced via a `BRAIN_DB` env-var shield.

The result is a two-layer graph: a fine-grained data/entity layer (signals connected by shared entities, extracted relations, and literal text references) overlaid with a coarser topic layer discovered by HDBSCAN and community detection. The read path enters via topics (bounded traversal), then drills into the entity graph (rich facts). Neither layer alone works at scale; together they make "why is X happening?" answerable in under 60 seconds against 18 integrations' worth of data.

---

## Data flow at a glance

1. **Stage 0 — Drift watchdog** &nbsp;|&nbsp; `integration_raw` payloads → `pipeline_alerts` (schema-drift + data-quality assertions; never blocks the pipeline)
2. **Stage 1.1 — Exact dedup (XXH3_128)** &nbsp;|&nbsp; raw payloads → unique content identities in `signal_dedup_index`; 1,373 exact duplicates marked
3. **Stage 1.2 — MinHash tight (θ=0.90)** &nbsp;|&nbsp; surviving rows → near-verbatim duplicates collapsed (55 removed)
4. **Stage 1.3 — MinHash loose (θ=0.70)** &nbsp;|&nbsp; surviving rows → partial-repost duplicates collapsed (20 removed)
5. **Stage 1.4 — Semantic dedup (EmbeddingGemma cosine ≥0.85)** &nbsp;|&nbsp; surviving rows → same-meaning duplicates collapsed; survivors written to `signal_clean` (~2,182 unique signals)
6. **Stage 2 — Embedding + enrichment** &nbsp;|&nbsp; `signal_clean` rows → 768-d EmbeddingGemma vectors written to `signal_clean.embedding`; structured signals get a grounded `embed_text` template
7. **Routing gateway** &nbsp;|&nbsp; `signal_clean` rows → lane assignment `route ∈ {S, H, T}` written to `signal_clean.route`
8. **Stage 2.S — Lane S (structured)** &nbsp;|&nbsp; `structured_fields` of S/H signals → deterministic field→entity triples in `candidate_triples` (lane S / H-header)
9. **Stage 2.T — Lane T (text)** &nbsp;|&nbsp; `normalized_text` of T/H signals → GLiNER2 NER + schema-guided RE triples in `candidate_triples` (lane T / H-body)
10. **Stage 2.V — NLI fact-check** &nbsp;|&nbsp; `candidate_triples[relation_extracted]` → DeBERTa entailment gate; status → `verified | needs_review | rejected`
11. **Stage 2.ER — Entity resolution** &nbsp;|&nbsp; `candidate_triples[verified]` → canonical entity nodes in `kg_nodes`; mappings in `entity_resolution_map`; triples back-filled with `subject/object_node_id`, status → `resolved`
12. **Stage 2.ERb — Entity embedding backfill** &nbsp;|&nbsp; `kg_nodes[entity, embedding=NULL]` → EmbeddingGemma vectors written to entity nodes
13. **Stage 3 — KG write** &nbsp;|&nbsp; `candidate_triples[resolved]` → signal nodes, MENTIONS edges, REL edges, SHARED_ENTITY edges, and facts written to `kg_nodes`, `kg_edges`, `kg_node_facts`
14. **Stage 3b — Deferred weak edges** (default OFF) &nbsp;|&nbsp; `kg_nodes[signal]` → REFERENCES / TEMPORAL_NEAR / SIMILAR_TO edges
15. **Stage 4 — Topic discovery + population** &nbsp;|&nbsp; signal embeddings → HDBSCAN leaf topics, umbrella merge, entity-vote + geometry population; `kg_nodes[topic/umbrella]` + `kg_edges[HAS_TOPIC/SUBTOPIC_OF]`

```
integration_raw (3,555 rows, 18 integrations)
        │
        ▼ Stage 0: drift watchdog
        │ (never blocks)
        ▼ Stage 1.1: XXH3 exact dedup ──────────────── duplicates: pipeline_status='duplicate'
        │
        ▼ Stage 1.2: MinHash tight (θ=0.90)
        │
        ▼ Stage 1.3: MinHash loose (θ=0.70)
        │
        ▼ Stage 1.4: EmbeddingGemma semantic (cos≥0.85)
        │
        ▼ signal_clean (~2,182 unique survivors)
        │
        ├──► Stage 2: embed (768-d vectors + enriched embed_text)
        │
        ├──► Routing: S (~65%) | H (~21%) | T (~14%)
        │
        ├──► Stage 2.S  [S + H-header] deterministic fields → candidate_triples
        │
        ├──► Stage 2.T  [T + H-body]  GLiNER2 NER+RE     → candidate_triples
        │
        ▼ Stage 2.V: DeBERTa NLI gate → verified | needs_review | rejected
        │
        ▼ Stage 2.ER: entity resolution → kg_nodes[entity] + entity_resolution_map
        │
        ▼ Stage 2.ERb: embed entity nodes (768-d backfill)
        │
        ▼ Stage 3: KG write
        │         kg_nodes[signal]  + MENTIONS edges
        │         kg_nodes[entity]  + REL edges
        │         kg_edges[SHARED_ENTITY]
        │         kg_node_facts
        │
        ▼ Stage 3b (optional): REFERENCES + TEMPORAL_NEAR + SIMILAR_TO edges
        │
        ▼ Stage 4: Topic discovery + population
                  kg_nodes[topic | umbrella]
                  kg_edges[HAS_TOPIC | SUBTOPIC_OF | ENTITY_TOPIC]
```

---

## Stages in detail

### Stage 0 — Drift Watchdog (`brain/stage0_drift.py`)

**Input:** `integration_raw` — samples up to `SAMPLE_CAP` (20,000) rows per `(integration, stream)` pair. Also reads `schema_fingerprints` for the stored baseline JSON schema per pair.

**Processing:**
- **Schema-drift detection:** Infers the current schema per pair via GenSON, diffs against the stored baseline using `diff_schema(old, new, path, depth)` traversing up to `SCHEMA_DIFF_MAX_DEPTH` (6) levels. Detects: `field_removed` (severity high), `type_changed` (high), `field_added` (low), `type_widened` (low). Also diffs `anyOf` and array item schemas.
- **Data-quality assertions:** For each of `CRITICAL_FIELDS` (`raw_id`, `integration`, `stream`, `content_hash`, `payload`), computes missing % and invalid %. Breaches: `missing_pct >= MISSING_PCT_MAX` (5.0%) or `invalid_pct >= INVALID_PCT_MAX` (1.0%) flag severity high.
- **Dedup alert writes:** Computes a SHA256 `signature` (16-char hex) per finding set; skips if an identical open alert already exists in `pipeline_alerts`.

**Output:** New rows in `pipeline_alerts` (alert_id UUID, alert_type `schema_drift` / `data_quality`, subtype, scope `integration:stream`, severity, status `open`, payload JSON with findings). Returns a summary dict with `drift_alerts`, `quality_alerts`, `findings`.

**Connects to:** Stage 1.1 (drift watchdog runs first; does not block). Pipeline alerts are surfaced in the Alerts section of the frontend if built.

**Knobs:** `SAMPLE_CAP=20000`, `MISSING_PCT_MAX=5.0`, `INVALID_PCT_MAX=1.0`, `SCHEMA_DIFF_MAX_DEPTH=6`.

---

### Stage 1.1 — Exact Dedup (`brain/stage1_exact.py`)

**Input:** `integration_raw` rows where `pipeline_status IS NULL` (unprocessed). Fields: `raw_id`, `integration`, `stream`, `external_id`, `payload`.

**Processing:**
- `canonical(payload)`: JSON-serializes with `sort_keys=True` for field-order-independent hashing.
- `content_hash(canon)`: XXH3_128 hex digest (128-bit, collision-near-impossible).
- `guard_of(canon)`: first 64 characters of canonical payload (disambiguates the vanishingly rare hash collision).
- **Three flows:** Exact duplicate (hash + guard match) → mark `pipeline_status='duplicate'`, `dedup_stage='exact'`, `duplicate_of_raw_id=<first_seen_raw_id>`; new content identity → INSERT into `signal_dedup_index`, mark `pipeline_status='b1_done'`; un-parseable → `pipeline_status='error_no_payload'`.
- **External-ID identity guard** (`DEDUP_EXTERNAL_ID_IDENTITY`, default ON): two records with distinct non-empty `external_id` in the same integration are NEVER collapsed by text/hash, only same-id re-syncs or null-id records. Measured impact: prevents ~1,407 false deletions (Jira 151→142, Sentry 180→33 in old behavior).
- **Crash-safe resume:** Existing identities loaded into memory on startup (`load_index()`); already-inserted identities recognized without duplication.

**Output:** `signal_dedup_index` (content_hash, guard_prefix, integration, stream, external_id, first_seen_raw_id, seen_count, minhash_sig_tight, minhash_sig_loose). Status markers on `integration_raw`. Typical: 1,815 unique identities; 1,373 exact dups from 3,555 raw rows.

**Connects to:** Stage 1.2 (reads `pipeline_status='b1_done'`).

**Knobs:** `UPDATABLE_STREAMS` (frozenset, currently empty — opt-in update detection per stream).

---

### Stage 1.2 — MinHash Tight (`brain/stage1_minhash_tight.py` → `brain/minhash_stage.py`)

**Input:** `integration_raw` rows where `pipeline_status='b1_done'`.

**Processing (shared `minhash_stage.py`):**
- `normalize.normalized_text(payload)`: extracts content from keys in `CONTENT_KEYS` (`summary`, `description`, `body`, `text`, `title`, `message`, `comment`, `content`, `culprit`, `headline`, `note`), skips `NOISE_KEYS` (`type`, `version`, `marks`, `attrs`, `schema`, `url`, `self`), strips URLs, lowercases, collapses whitespace.
- `shingles(text)`: word 3-shingles (`SHINGLE_K=3`) from the normalized text; records with <3 tokens get empty shingle set and pass through.
- `build_minhash(shingle_set)`: MinHash with `NUM_PERM=128` permutations.
- **2-pass LSH strategy:** Pass 1 seeds the LSH index with all records before querying (eliminates within-batch order leakage). Pass 2 queries each record for candidates, confirms with exact Jaccard ≥ threshold (0.90). Never collapses records with distinct non-empty `external_id` (external-ID identity guard).
- **Scoped per `(integration, stream)`**: a checkout signal in GitHub and a checkout signal in Jira stay separate.

**Output:** `signal_dedup_index.minhash_sig_tight` populated. Status: `pipeline_status='b2_done'` (survivor) or `'duplicate'` + `dedup_stage='minhash_tight'`. Typical: 55 near-dups removed, ~1,760 survivors.

**Threshold:** `THRESHOLD=0.90` (near-verbatim / re-synced copies).

**Connects to:** Stage 1.3.

---

### Stage 1.3 — MinHash Loose (`brain/stage1_minhash_loose.py` → `brain/minhash_stage.py`)

**Input:** `pipeline_status='b2_done'`.

**Processing:** Identical algorithm to Stage 1.2, threshold `THRESHOLD=0.70` (catches 70–90% verbatim-overlap band: partial reposts, re-summarized alerts). Same external-ID guard, per-scope isolation.

**Output:** `signal_dedup_index.minhash_sig_loose` populated. Status: `pipeline_status='b3_done'` or `'duplicate'` + `dedup_stage='minhash_loose'`. Typical: 20 more dups removed, ~1,740 survivors.

**Connects to:** Stage 1.4.

---

### Stage 1.4 — Semantic Dedup (`brain/stage1_semantic.py`)

**Input:** `integration_raw` rows where `pipeline_status='b3_done'`. Text normalized via `normalize.normalized_text(payload)`.

**Processing:**
- **EmbeddingGemma-308M** (`google/embeddinggemma-300m`, env `BRAIN_EMBED_MODEL`): 768-d, device `auto` (MPS ~2× CPU, numerically identical cos=1.0), batch 64 (`BRAIN_EMBED_BATCH`), prompt `"Classification"` (`BRAIN_EMBED_PROMPT`), truncation at `EMBED_MAX_CHARS` (2000 chars). L2-normalized.
- **HNSW index** (`hnswlib`, `space="cosine"`, `dim=768`, `M=HNSW_M=16`, `ef_construction=HNSW_EF_CONSTRUCTION=200`, `random_seed=100`, single-threaded). Insertion order: sorted by `(fetched_at, raw_id)` (earliest wins ties).
- **Per-record decision:** query HNSW k=1 nearest neighbor; if `sim = 1.0 - distance ≥ SEMANTIC_THRESHOLD (0.85)` and external-ID guard allows → mark duplicate. Else add to index as new survivor.
- **No-text records** (< 1 shingle) pass through as survivors.
- Survivors written to `signal_clean` with: `signal_id` (UUID), `raw_id`, `integration`, `stream`, `external_id`, `normalized_text`, `structured_fields`, `revision=1`, `version_status='current'`, `is_split=false`.
- Embedding stored in `signal_dedup_index.semantic_embedding` (JSON, 6 decimal precision).

**Output:** `signal_clean` (~2,182 unique survivors). Markers on `integration_raw`: `pipeline_status='clean'` or `'duplicate'` + `dedup_stage='semantic'`. Return dict: `{scanned, scopes, embedded, survivors, semantic_dups, no_text_passthrough}`.

**Known nondeterminism:** MPS floating-point rounding can swing survivors by ±50 across runs (~<2% variance). Each run is internally consistent; downstream stages key on the resulting KG signature (not raw survivor count). This variance is documented and acceptable.

**Knobs:** `SEMANTIC_THRESHOLD=0.85`, `HNSW_M=16`, `HNSW_EF_CONSTRUCTION=200`, `SAMPLE_CAP=20000` (env `BRAIN_SAMPLE_CAP`), `DEDUP_EXTERNAL_ID_IDENTITY` (env `BRAIN_DEDUP_EXTERNAL_ID_IDENTITY`, default `"1"`).

**Connects to:** Stage 2 (embedding enrichment).

---

### Text Normalization (`brain/normalize.py`)

Shared utility consumed by Stages 1.2, 1.3, 1.4, and Stage 2.

**Key functions:**
- `normalized_text(payload) → str`: Extracts human-written content from `CONTENT_KEYS` (`frozenset` of summary, description, body, text, title, etc.), skips `NOISE_KEYS` (type, version, marks, attrs, url, self), skips HATEOAS reference-entity nodes (`_REF_MARKERS`: self, iconurl, avatarurls at depth > 0), strips URLs (`_URL` regex `https?://\S+|www\.\S+`), lowercases, collapses whitespace.
- `structured_summary(payload) → str`: Fallback for structured records — collects categorical scalars (non-ID, non-timestamp, non-UUID values) as a clean space-separated string.
- `embed_text(payload) → str`: Returns `normalized_text` if non-empty, else `structured_summary`.
- `tokens(text) → [str]`: Lowercased alphanumeric tokens (used for MinHash ≥3-token gate).

**Measured separation (EmbeddingGemma + Classification prompt, real data):**

| Pair | Cosine | Interpretation |
|---|---|---|
| "promo code fails" ↔ "discount validation error" | 0.84–0.91 | same topic |
| "checkout" ↔ "cart bug" | 0.64 | siblings under one umbrella |
| "checkout" ↔ "shipping delay" | 0.56 | tangentially related |
| "checkout" ↔ "payroll" | 0.30 | unrelated |

---

### Stage 2 — Embedding + Structured Enrichment (`brain/stage2_embed.py`, `brain/enrich.py`)

**Input:** `signal_clean` rows where `embedding IS NULL`. Also reads `signal_dedup_index.semantic_embedding` to reuse Stage 1.4 vectors.

**Processing:**

**Reuse path (narrative signals):** If `normalized_text.strip() == embed_text.strip()` and the `raw_id` has a Stage 1.4 vector in `signal_dedup_index` → reuse that vector (same model, same prompt, zero dimension drift; zero new inference).

**Fresh embedding path (all others):** Calls `enrich.embed_text_for(integration, stream, normalized_text, structured_fields)`:
- If `normalized_text` has ≥ `ENRICH_TEXT_MIN_WORDS` (5) words → embed `normalized_text` unchanged.
- Else → generate a grounded `embed_text` summary via `_structured_summary()`:
  1. Parse `structured_fields` as JSON.
  2. Extract curated typed values via `s_mapper.map_fields(integration, stream, structured_fields)` (reuses Lane-S field knowledge — real field values, nothing invented).
  3. Append other human-meaningful scalars matching `^(name|title|description|reason|event_type|plan|...)$`.
  4. Filter noise keys (`_NOISE_KEY` regex drops IDs, timestamps, URLs, tokens).
  5. Format: `"{integration} {stream}. {phrase1}, {phrase2}, ..."`. Example: `"Stripe charge. failed, 4900, acme.com, SAVE20, checkout"`.
- Batch embed via `embedder.embed(fresh_texts, batch_size=EMBED_BATCH)` (default 64), L2-normalize.

**Key design:** enrichment improves ER blocking + topic geometry embeddings but does NOT feed topic geometry population. Stage 4's geometry gate keys on `normalized_text`, not `embed_text` (a templated stub would clear the cosine floor as noise). Structured signals reach topics only via shared-ENTITY grounding — never noisy geometry on stubs.

**Output:** `signal_clean.embedding` (JSON 768-d, 6 decimal precision) and `signal_clean.embed_text` (the receipt — exact text that was embedded; surfaced in graph node-detail UI). Return dict: `{survivors, reused, embedded_fresh, enriched, written}`.

**Connects to:** Routing gateway (reads route), Stage 2.S/T (reads normalized_text and structured_fields), Stage 2.ER (uses embedding for cosine merging), Stage 4 (uses embeddings for HDBSCAN + geometry population).

**Knobs:** `EMBED_MODEL` (env `BRAIN_EMBED_MODEL`, default `google/embeddinggemma-300m`), `EMBED_DIM` (env `BRAIN_EMBED_DIM`, default 768), `EMBED_DEVICE` (env `BRAIN_EMBED_DEVICE`, default `auto`), `EMBED_BATCH` (env `BRAIN_EMBED_BATCH`, default 64), `EMBED_PROMPT` (env `BRAIN_EMBED_PROMPT`, default `Classification`), `EMBED_MAX_CHARS` (default 2000), `ENRICH_TEXT_MIN_WORDS` (env `BRAIN_ENRICH_MIN_WORDS`, default 5).

---

### Routing Gateway (`brain/stage_route.py`)

**Input:** `signal_clean` rows where `route IS NULL`. Also reads `signal_dedup_index` for the L4 cache.

**Processing — four layers, first match wins:**

- **L4 Memory (confidence 1.0):** Check `signal_dedup_index` for a pre-computed route by `raw_id` (content reappears on re-sync). Zero cost.
- **L1 Policy (confidence 0.95):** Lookup `integration:stream` in a curated POLICY table (lines 34–61 of `stage_route.py`). Three lists reflecting real per-integration stream profiling:
  - `_S` (43 streams): Stripe charges, Amplitude events, Figma files, GitHub events — no narrative text.
  - `_T` (7 streams): Slack messages, Teams messages, Confluence comments — pure text.
  - `_H` (23 streams): Jira issues, GitHub PRs, Zendesk tickets — structured headers + narrative body.
- **L2/L3 Heuristics (confidence 0.65–0.70):** For unknown `integration:stream`. Extracts `structured_fields` keys and tokenizes `normalized_text`. `S_KEYS` (26 structured business fields: `amount`, `status`, `currency`, `version`, `priority`, etc.) and `T_KEYS` (6 text envelope fields: `text`, `message`, `body`, `comment`, `content`, `note`). Thresholds: `TEXT_MIN_WORDS=4`, `TEXT_RATIO=0.45`.
- Metadata written per signal: `route`, `route_confidence`, `route_reason` (e.g., `"L1 policy stripe:charges"`).

**Output:** `signal_clean.route` (`S` | `T` | `H`), `route_confidence`, `route_reason`. Also updates `signal_dedup_index.route` (L4 cache population). Typical distribution: S ~65%, H ~21%, T ~14%.

**Connects to:** Stage 2.S (reads `route IN ('S', 'H')`), Stage 2.T (reads `route IN ('T', 'H')`).

---

### KG Schema Bootstrap (`brain/schema.py`)

**Input:** None (reads ArcadeDB `schema:types` and `schema:indexes` to detect gaps).

**Processing:** Two-phase: `_missing()` detects what's absent; `ensure_schema()` issues `CREATE TYPE/PROPERTY/INDEX IF NOT EXISTS` DDL, sorted by kind (documents → vertices → edges). Catches and counts errors non-fatally (idempotent: re-running is safe).

**Types declared:**

DOCUMENT types: `integration_raw`, `signal_dedup_index` (unique key: `content_hash`), `signal_clean` (`signal_id`), `candidate_triples` (`triple_id`), `entity_resolution_map` (`mention_id`), `kg_node_facts` (`fact_id`), `review_queue` (`review_id`), `kg_quarantine` (`quarantine_id`), `pipeline_alerts` (`alert_id`), `schema_fingerprints` (`id`), `brain_status` (`id`).

VERTEX type: `kg_nodes` (`node_id`). EDGE type: `kg_edges` (`edge_id`).

**Controlled vocabulary (the anti-hallucination contract):**

Entity types (`ENTITY_TYPES`): `company`, `person`, `customer`, `product`, `feature`, `service`, `version`, `bug`, `incident`, `metric`, `status`, `datetime`, `commit`, `file`.

Predicate vocab (`RELATION_TYPES`, only these become edges): `fixes`, `affects`, `caused_by`, `reported_by`, `part_of`, `has_status`, `impacts`, `relates_to`.

Per-predicate type constraints (`RELATION_TYPE_CONSTRAINTS`):
- `fixes`: head ∈ {commit, version, person}, tail ∈ {bug, incident, feature}
- `affects`: head ∈ {bug, incident, version, commit}, tail ∈ {feature, service, product, metric, customer}
- `caused_by`: head ∈ {bug, incident, metric}, tail ∈ {version, commit, bug, feature}
- `reported_by`: head ∈ {bug, incident}, tail ∈ {person, customer, company}
- `part_of`: head ∈ {feature, service, commit}, tail ∈ {service, product, feature}
- `has_status`: head ∈ {bug, incident, feature}, tail ∈ {status}
- `impacts`: head ∈ {bug, incident, version, commit}, tail ∈ {metric, feature, customer, service}
- `relates_to`: unconstrained

Entity node types (become shared KG nodes, `ENTITY_NODE_TYPES`): `company`, `person`, `customer`, `product`, `feature`, `service`, `version`, `bug`, `incident`, `commit`, `event`, `metric`, `file`. Everything else (status, money, datetime, external_id) becomes a signal-local `kg_node_fact`, never a shared node.

**Output:** `{types: 11, properties: 11, unique_indexes: 11, errors: 0}` (idempotent).

---

### Stage 2.S — Lane S: Structured Extraction (`brain/stage2_s.py`, `brain/s_mapper.py`)

**Input:** `signal_clean` rows where `route IN ('S', 'H') AND s_fields_extracted IS NULL`. Fields: `signal_id`, `raw_id`, `integration`, `stream`, `structured_fields`, `route`.

**Processing — `s_mapper.map_fields(integration, stream, structured_fields)`, six deterministic steps:**

1. **`_unwrap()`:** Normalizes integration-specific nesting. Jira: `fields.*` surfaced; Stripe events: `data.object.*` unwrapped; Analytics (Mixpanel/Amplitude/PostHog) + Stripe: bridge fields nested under `properties`/`event_properties`/`metadata` (configured in `S_NESTED_FLATTEN`) surfaced; leading `$` stripped. Top-level keys always win (`setdefault()`).

2. **External ID fact:** First match from `S_ID_FIELDS` (16 candidates: `id`, `sha`, `key`, `uuid`, `iid`, `number`, `identifier`, `shortid`, `short_id`, `ticket_id`, `company_id`, `distinct_id`, `accountid`, `eventid`, `groupid`) → emits `HAS_EXTERNAL_ID` fact. Breaks after first match.

3. **Scalar-or-nested field mapping via `S_FIELD_MAP` (144 rules):** Maps field-name to `(entity_type, predicate)`. Examples: `status` / `state` / `overall_state` → `(status, "has_status")`; `version` / `checkout_version` / `app_version` → `(version, "has_version")`; `amount` / `total` → `(money, "has_amount")`; `email` / `author_email` → `(person, "reported_by")`; `event_type` / `event` → `(event, "has_event")`. `_field_value()` handles scalar AND nested objects (`.name`, `.displayName`, `.value`, `.label`). Values capped at `S_MAX_STR_LEN` (200 chars).

4. **Nested person/customer extraction via `S_NESTED_PERSON` (10 rules):** Pulls names/logins from objects keyed `user`, `author`, `assignee`, `creator`, `lastModifyingUser`, `actor`, `owners`. Inner-key priority: `login` > `name` > `displayName` > `real_name` > `username`. Lists → first element.

5. **Tag/label lists via `S_TAG_FIELDS` (`tags`, `labels`):** Up to `S_MAX_TAGS` (10) per signal. Colon-separated tags (e.g., Datadog `service:checkout-svc`) split and typed. Values >200 chars ignored.

6. **Grounded concept extraction (cross-integration bridge):**
   - `S_CONCEPT_TEXT_FIELDS` scanned (`event`, `event_type`, `name`, `description`, `failure_message`, `current_url`, etc.) for exact tokens from `S_CONCEPT_TOKENS` (word-boundary match, lowercased): `checkout` → `(checkout, service)`, `cart` → `(cart, product)`, `promo`/`promocode`/`discount` → `(promo-code, feature)`, `promovalidationerror` → `(promovalidationerror, bug)`, etc. Emits MENTIONS edge when literal token is found.
   - `S_PRESENCE_CONCEPTS`: field presence alone grounds a concept. `promo_code` / `promocode` / `coupon` non-empty → MENTIONS `(promo-code, feature)`.

**Output:** Rows in `candidate_triples` with `lane='S'` or `'H-header'`, `status='entities_extracted'` (MENTIONS) or `'relation_extracted'` (facts), `evidence_span` = source field name, `confidence=S_FACT_CONFIDENCE` (0.95, pre-verified). All writes via `BatchWriter` (`KG_WRITE_BATCH=200`). `signal_clean.s_fields_extracted` set to `true` after commit (batched UPDATEs in groups of 500). Return dict: `{scanned, processed, entities, relations, empty_signals}`.

**Connects to:** Stage 2.V (reads `relation_extracted` triples), Stage 2.ER (reads MENTIONS rows).

---

### Stage 2.T — Lane T: Text Extraction (`brain/stage2_t.py`, `brain/extractor.py`)

**Input:** `signal_clean` rows where `route IN ('T', 'H') AND t_entities_extracted IS NULL`. Fields: `signal_id`, `raw_id`, `integration`, `stream`, `normalized_text`, `route`.

**Processing:**

**Step 1 — NER (GLiNER2):**
- Model: `fastino/gliner2-base-v1` (env `BRAIN_GLINER_MODEL`), device `auto` (env `BRAIN_GLINER_DEVICE`), batch 32 (env `BRAIN_GLINER_BATCH`), truncation `GLINER_MAX_CHARS=2000`.
- API: `GLiNER2.extract_entities(text, ENTITY_TYPES, threshold=NER_THRESHOLD=0.5)`.
- Fixed entity-type vocab (`ENTITY_TYPES`): `company`, `person`, `customer`, `product`, `feature`, `service`, `version`, `bug`, `incident`, `metric`, `status`, `datetime`, `commit`, `file`. GLiNER2 can ONLY emit these — no hallucinated entity classes.

**Step 2 — Relation extraction (GLiNER2, schema-guided):**
- API: `GLiNER2.extract_relations(text, RELATION_TYPES, threshold=RE_THRESHOLD=0.5)`.
- Fixed predicate vocab (`RELATION_TYPES`): `fixes`, `affects`, `caused_by`, `reported_by`, `part_of`, `has_status`, `impacts`, `relates_to`. Only these 8 predicates can be emitted.

**Step 3 — `_postprocess()`:**
- Entity dedup (per type, exact match, case-sensitive; builds bidirectional `etype[name]` map).
- Self-loop rejection: `_norm(head) == _norm(tail)` (case-insensitive normalized comparison) → dropped.
- Type-constraint guard: checks `RELATION_TYPE_CONSTRAINTS` per predicate — invalid head/tail type combos dropped pre-NLI (cheap, deterministic). Entities found in RE but not NER → type `"entity"` (wildcard, passes guard).
- Triple dedup: normalized `(head, predicate, tail)` within a signal.

**Step 4 — Write to `candidate_triples`:**
- **MENTION rows** (per unique NER entity): `predicate='mentions'`, `status='entities_extracted'`, `subject_type='signal'`, `object_type=entity_type`, `evidence_span=first 300 chars of normalized_text`, `lane='T'` or `'H-body'`.
- **RELATION rows** (per extracted triple): `predicate=relation`, `status='relation_extracted'`, `subject_text=head`, `subject_type=head_type`, `object_text=tail`, `object_type=tail_type`, `evidence_span=first 300 chars`, `lane='T'` or `'H-body'`.
- Batch written via `BatchWriter` (`KG_WRITE_BATCH=200`).

**Idempotency:** `signal_clean.t_entities_extracted=true` set after commit (batched in chunks of 500). Only rows where `t_entities_extracted IS NULL` are processed.

**Output:** `candidate_triples` rows with lane T/H-body. Return dict: `{scanned, processed, entities, relations, empty_signals}`. Typical: ~1,023 text signals → ~4,256 entity mentions + ~892 relation triples.

**Connects to:** Stage 2.V (reads `relation_extracted`), Stage 2.ER (reads MENTIONS rows).

**Knobs:** `GLINER_MODEL` (env `BRAIN_GLINER_MODEL`), `GLINER_DEVICE` (env `BRAIN_GLINER_DEVICE`), `GLINER_BATCH` (env `BRAIN_GLINER_BATCH`, default 32), `GLINER_MAX_CHARS` (default 2000), `NER_THRESHOLD=0.5`, `RE_THRESHOLD=0.5`.

---

### Stage 2.V — Fact-Check / NLI Gate (`brain/stage2_v.py`, `brain/verifier.py`)

**Input:** `candidate_triples` rows where `status='relation_extracted'`. Prefetches `signal_clean.normalized_text` bulk by signal_id. Cap: 100,000 triples.

**Processing — three paths:**

**Structured-lane facts (lane ∈ {S, H-header}):** Auto-verified, no NLI. `confidence=S_FACT_CONFIDENCE` (0.95), `check_passed='field_grounded'`. ~70% of all triples skip NLI this way.

**Text-lane relations (lane ∈ {T, H-body}):** `verifier.verify_triple(source_text, subject, predicate, object)`:
- Model: `DeBERTa-v3-base-mnli-fever-anli` (`MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli`), device `auto`, premise truncated to `NLI_MAX_CHARS` (400 chars).
- Hypothesis: `"{subject} {predicate} {object}"`.
- Scores (calibrated on real load-test: grounded triples 0.93–0.99; hallucinated ~1.0 contradiction):
  - Entailment ≥ `NLI_ENTAIL_KEEP` (0.55) → `status='verified'`, `check_passed='nli_entailment'`, `confidence=score`.
  - Entailment ∈ [`NLI_REVIEW_LOW` (0.35), 0.55) → `status='needs_review'`, `check_passed='nli_borderline'`, queued to `review_queue`.
  - Entailment < 0.35 → `status='rejected'`, `check_passed='nli_not_entailed'`.
- Batching (Phase 4 optimization): `entailment_scores(pairs, batch_size=NLI_BATCH=16)` runs one padded forward pass per batch → ~16× speedup.

**Output:** `candidate_triples` updated with `status`, `confidence`, `nli_score`, `check_passed`, `verified_at`. `review_queue` rows for borderline triples. Return dict: `{scanned, field_grounded, nli_checked, verified, needs_review, rejected, dry_run, reset}`.

**Status transitions:** `relation_extracted` → {`verified`, `needs_review`, `rejected`}.

**Connects to:** Stage 2.ER (reads `verified` triples and `entities_extracted` MENTIONS rows).

**Knobs:** `NLI_ENTAIL_KEEP=0.55`, `NLI_REVIEW_LOW=0.35`, `NLI_MAX_CHARS=400`, `NLI_BATCH=16`, `S_FACT_CONFIDENCE=0.95`.

---

### Stage 2.ER — Entity Resolution Matchmaker (`brain/stage2_er.py`, `brain/er_matcher.py`)

**Input:** `candidate_triples` with `status='entities_extracted'` (MENTIONS) and `status='verified'` (relation triples). Existing `kg_nodes[entity]` (all entity nodes + embeddings + aliases). Existing `entity_resolution_map`. Processing cap: limit parameter on mention count.

**Processing — two-phase resolution per mention:**

**Pre-filtering (`is_droppable`):**
- Normalized name length outside [`ER_MIN_NAME_LEN` (2), `ER_MAX_NAME_LEN` (80)].
- Name in `ER_STOPWORDS` (frozen set including: `customer`, `users`, `production`, `total`, `order`, `issue`, `bug`, `error`, `data`, `system`, `service`, `feature`, `product`, `update`, `release`, `deploy`, `ai`, `n/a`, `unknown`, etc.).
- Pure-digit mentions of types in `ER_DROP_PURE_DIGIT_TYPES` (e.g., `version` → drops bare numbers like `2104`).
- Version-type mentions in `ER_VERSION_STOPWORDS` (`main`, `master`, `develop`, `staging`, `production`, `latest`).
- Person first-name → full-name merge: unambiguous single-token names rewritten to the one matching full name before keying.

**Per-type matching strategy (`ER_TYPE_STRATEGY`):**
- `customer`, `company`, `person` → `alias` (email domain, email local-part, bare domain as company head).
- `version`, `bug`, `event` → `exact_norm` (case-insensitive, punctuation-collapsed).
- `commit` → `exact_id` (SHA/git ref: exact only).
- `incident`, `feature`, `service`, `product`, `metric` → `embed` (EmbeddingGemma cosine ≥ threshold).

**Embedding match (for `embed` strategy types):**
- Cosine ≥ `ER_EMBED_THRESHOLD` (0.88) → merge into best match, bump `source_count`.
- Cosine ∈ [`ER_REVIEW_LOW` (0.80), 0.88) → ambiguous; mint a new node (don't lose it) + queue to `review_queue` (reason `'ambiguous_entity'`).
- Cosine < 0.80 → new node.

**New node creation:** UUID, INSERT into `kg_nodes` with `node_type='entity'`, `entity_type`, `label`, `canonical_key`, `aliases` (JSON array), `embedding` (if embed strategy), `source_count=1`, `first_seen`, `provenance='stage2_er'`.

**Back-fill:** `candidate_triples.subject_node_id` / `object_node_id` set; `status → 'resolved'`. `entity_resolution_map` row inserted (map_id UUID, mention_text, mention_type, node_id, method, confidence=1.0, source_signal_id).

**Output:** `kg_nodes` (new entity nodes), `entity_resolution_map`, `candidate_triples` (back-filled, status `'resolved'`), `review_queue` (ambiguous pairs). Return dict: `{mentions, dropped, exact_merged, embed_merged, new_nodes, ambiguous, backfilled, by_type, distinct_entity_nodes, errors}`. Real data: ~658 distinct entity nodes from ~2,182 signals.

**Connects to:** Stage 2.ERb (embeds entity nodes), Stage 3 (reads `resolved` triples + entity_resolution_map).

**Knobs:** `ER_EMBED_THRESHOLD=0.88`, `ER_REVIEW_LOW=0.80`, `ER_MIN_NAME_LEN=2`, `ER_MAX_NAME_LEN=80`, `ER_DROP_PURE_DIGIT_TYPES={'version'}`, `ER_VERSION_STOPWORDS={main, master, develop, staging, production, latest}`.

---

### Stage 2.ERb — Entity Embedding Backfill (`brain/embed_nodes.py`)

**Input:** `kg_nodes` with `node_type='entity' AND embedding IS NULL` (or all entities if `--reset`). Fields: `node_id`, `label`, `entity_type`.

**Processing:** Normalize each label via `er_matcher.normalize` (same normalization as ER's embed-type nodes → one consistent text space). Batch embed all labels via `embedder.embed(labels)` (shared EmbeddingGemma instance, MPS batching, L2-normalized). Buffer UPDATE statements via `BatchWriter`.

**Output:** `kg_nodes.embedding` filled (JSON 768-d, 6-decimal precision). Return dict: `{candidates, to_embed, skipped_no_label, written, entity_nodes_total, entity_nodes_with_embedding}`.

**Connects to:** Stage 4 (topic clustering + entity-vote population).

---

### Stage 3 — KG Write (`brain/stage3_kg.py`)

**Input:** `candidate_triples` with `status='resolved'` or `status='verified'`. `signal_clean` (signals that produced extracted content). `kg_nodes` (entity nodes from Stage 2.ER, already populated).

**Processing — three phases:**

**Phase 1: Signal node UPSERT:**
- For each signal with `t_entities_extracted=true` OR `s_fields_extracted=true`, UPSERT into `kg_nodes`:
  - `node_id=signal_id`, `node_type='signal'`, `label=first KG_SIGNAL_LABEL_LEN (120) chars of normalized_text`, `integration`, `stream`, `route`, `embedding`, `provenance='stage3_kg'`.
- All signal node UPSERTs flushed before edge creation (edges require node lookup).

**Phase 2: Hard edges + facts per candidate triple:**
- **Guard: Signal validity** — skip if `source_signal_id` not a valid signal node.
- **Guard: Predicate normalization** — whitespace collapse, underscore replacement, default `'relates_to'`.
- **MENTIONS edges** (`predicate='mentions'`, requires `object_node_id`): `kg_edges` row with `edge_type='MENTIONS'`, `from=signal_node`, `to=entity_node`, `evidence_span`, `confidence`, `source_signal_id`, `source_raw_id`, `triple_id`, `status='active'`, `valid_from`.
- **Signal-subject relations** (`subject_type='signal'`): always writes `kg_node_facts` (node_id=signal, predicate, value, value_type, evidence_span, confidence, check_passed). Also writes `kg_edges` with `edge_type='REL_'+predicate` if `object_node_id` is set.
- **Entity-subject relations** (`subject_type` ∈ entity types): requires both `subject_node_id` and `object_node_id`. Creates `kg_edges` with `edge_type='REL_'+predicate` + `kg_node_facts` on the subject entity (provenance never lost even if edge is deduped later).
- **Guards:** self-edges (`from_id == to_id`) skipped; in-memory `edge_seen` set `(from, to, predicate)` deduplicates across parallel triples.

**Phase 3: SHARED_ENTITY edges (emergent):**
- For each entity mentioned by 2+ signals (from `ent_mentions` dict):
  - **Small entity** (≤ `KG_SHARED_ENTITY_MAX_FANOUT` = 40 mentions): full pairwise edges, capped at `KG_SHARED_ENTITY_MAX_PER_ENTITY` (200) per entity.
  - **Hub entity** (> 40 mentions): `_hub_pairs()` creates cross-integration representative backbone — one representative signal per integration, fully connected pairwise, plus `KG_SHARED_ENTITY_MAX_FANOUT` same-integration extras off the first representative. Result: every integration's contribution to the hub is reachable from every other integration's — the key cross-tool correlation mechanism.
- Edge: `edge_type='SHARED_ENTITY'`, `predicate='shared_entity'`, `confidence=1.0` (emergent from grounded MENTIONS).

**Status transition:** `candidate_triples.status` → `'written'` for all processed rows.

**Output:** `kg_nodes` (signal nodes), `kg_edges` (MENTIONS, REL_*, SHARED_ENTITY), `kg_node_facts`. Return dict: `{signal_nodes, mentions_edges, entity_edges, shared_entity_edges, signal_facts, entity_facts, skipped_half, skipped_self, skipped_dup, hub_entities, kg_nodes_total, kg_edges_total, kg_facts_total}`.

Real data: ~2,148 signal nodes, ~2,340 MENTIONS edges, ~400–500 entity edges, ~1,800–2,000 SHARED_ENTITY edges, ~2,800 total KG nodes, ~4,600 total edges.

**Batch writing:** All writes via `BatchWriter`, `KG_WRITE_BATCH=200` statements per sqlscript flush.

**Knobs:** `KG_WRITE_BATCH=200`, `KG_SHARED_ENTITY_MAX_FANOUT=40`, `KG_SHARED_ENTITY_MAX_PER_ENTITY=200`, `KG_SIGNAL_LABEL_LEN=120`.

---

### Stage 3b — Deferred Weak Edges (`brain/stage3b_edges.py`, default OFF)

**Input:** `kg_nodes[signal]` + `signal_clean` (normalized_text, structured_fields, external_id, embedding, timestamps).

**Processing — three edge types (only when `WRITE_DEFERRED_EDGES=1`):**

**REFERENCES (trust=1.0, hard):** Mines `normalized_text` for literal IDs via `_REF_RE` regex (PR#123, #456, AT-355, commit SHA 7+ hex digits). Builds index `by_ext` of signal reference keys (`external_id`, jira `key`, gitlab `iid`, github `number`, linear `identifier`, sentry `shortId`). On match: `edge_type='REFERENCES'`, `confidence=1.0`, `evidence_span=matched ID string`. Cap: `DEFERRED_REF_MAX_PER` (default 3) per signal.

**TEMPORAL_NEAR (trust=0.4, weak):** Content gate: narrative signals only (`normalized_text ≥ 3 words`). Extracts timestamps from `structured_fields` via `_TS_PRIORITY` (integration-specific key order). Sorts signals by timestamp; scans subsequent signals within `DEFERRED_TEMPORAL_WINDOW_H` (24 hours). Cross-integration only (intra-stream temporal proximity is noise). `edge_type='TEMPORAL_NEAR'`, `confidence=0.4`. Cap: `DEFERRED_TEMPORAL_MAX_PER` (default 3) per signal.

**SIMILAR_TO (trust=0.5, weak):** Content gate: narrative signals with valid 768-d embedding. Pairwise cosine similarity matrix; neighbors ≥ `DEFERRED_SIMILAR_COSINE` (default 0.60). Undirected (sorted pair dedup). `edge_type='SIMILAR_TO'`, `evidence_span='cosine=0.XXX'`, `confidence=0.5`. Cap: `DEFERRED_SIMILAR_MAX_PER` (default 3) per signal.

**Read-path integration:** These edges are pre-wired in PPR traversal but only admitted if `PPR_ADMIT_WEAK_EDGES=True` (default False). Stage 3b materializes them for when that flag flips.

**Knobs:** `WRITE_DEFERRED_EDGES` (env `BRAIN_WRITE_DEFERRED_EDGES`, default `0`), `DEFERRED_TEMPORAL_WINDOW_H=24.0`, `DEFERRED_TEMPORAL_MAX_PER=3`, `DEFERRED_REF_MAX_PER=3`, `DEFERRED_SIMILAR_COSINE=0.60`, `DEFERRED_SIMILAR_MAX_PER=3`.

---

### Stage 4 — Topic Discovery + Population (`brain/stage4_topics.py`)

**Input:** `signal_clean` (signal_id, route, normalized_text, embed_text, integration, stream, structured_fields). `kg_nodes` (signal nodes with 768-d embeddings). `kg_edges` with `edge_type='MENTIONS'` (signal → entity linkage for entity pass).

**Processing — two phases (DISCOVER then POPULATE):**

**Phase 1 — DISCOVER (text-bearing signals only):**

1. `_load_text_signals(route, text)`: loads signals where `route ∈ {T, H}`, `normalized_text ≥ TOPIC_MIN_TEXT_LEN` (10 chars), with valid embeddings. L2-normalizes.

2. `_cluster(Xn)` — HDBSCAN on 768-d normalized embedding matrix:
   - `min_cluster_size=TOPIC_MIN_CLUSTER_SIZE` (env `BRAIN_TOPIC_MIN_CLUSTER_SIZE`, default **8**)
   - `min_samples=TOPIC_MIN_SAMPLES` (**2**)
   - `cluster_selection_epsilon=TOPIC_CLUSTER_EPSILON` (env `BRAIN_TOPIC_CLUSTER_EPSILON`, default **0.18**)
   - `metric=euclidean`, `cluster_selection_method=eom`
   - Signals labeled -1 (noise) by HDBSCAN are eligible for noise-rescue in Phase 2.

3. Leaf centroids computed as mean of member embeddings, L2-normalized.

4. `_umbrellas(leaf_ids, centroids, threshold=TOPIC_UMBRELLA_COSINE=0.55)` — complete-linkage umbrella merge: a leaf joins an existing group only if its centroid is ≥ 0.55 to every existing group member (prevents chain-linking; enforces actual semantic similarity). Groups of ≥2 leaves become umbrellas.

5. `_keywords(texts, n=TOPIC_LABEL_KEYWORDS=6)` — c-TF-IDF keyword labels (free, no LLM).

**Phase 2a — POPULATE via shared entities:**

`entity_pass(dist)`: for each topicless signal, aggregate topic votes of entities it MENTIONS (filtered to descriptive entity types `ENTITY_TOPIC_TYPES`: feature, service, product, bug, incident, version, metric, customer, commit, event, file — **excluding person/company**). `_confident_topic(agg_counter)` returns dominant topic only if that topic holds ≥ **60% of votes** (hub guard: a spread-out entity cannot force a wrong assignment). Creates `HAS_TOPIC` edge with `method='entity'`. Runs twice (before and after geometry pass).

**Phase 2b — POPULATE via geometry:**

For each topicless signal, compute nearest leaf centroid via matrix multiply. Attach if cosine ≥ floor AND content gate passes:

- **Text/hybrid (route T/H):** gate on `normalized_text` (NOT enriched) ≥ `TOPIC_POPULATE_MIN_WORDS` (**3**) words AND ≥ `TOPIC_POPULATE_MIN_TEXT_LEN` (**12**) chars. Floor: `TOPIC_NOISE_RESCUE_COSINE` (**0.56**) for HDBSCAN noise signals. Creates `HAS_TOPIC` edge with `method='geometry'`, `score=cosine` (4-decimal receipt).

- **Structured (route S):** gate on enriched `embed_text` ≥ `TOPIC_STRUCT_MIN_WORDS` (**3**) words. Floor: `TOPIC_STRUCT_GEOMETRY_COSINE` (**0.60**; measured: checkout-failure events 0.63–0.65 to checkout topic; routine pageview 0.40–0.48 → excluded). Creates `HAS_TOPIC` edge with `method='geometry'`, `score=cosine`.

**Phase 2c — Self-cluster structured signals:**

Leftover route-S signals self-cluster (HDBSCAN with `TOPIC_STRUCT_MIN_CLUSTER_SIZE` = **20**, on enriched embeddings). Topic labels derived from dominant `event`/`event_type`/`status` field + integration (e.g., "Stripe · Failed Charges") — more accurate than ML naming for transactional data.

**Phase 2d — Naming:**

1. Structured/event topics → field-derived label from Phase 2c.
2. Text/umbrella topics → `_embed_name_topics()`: embeds candidate 1–3 word phrases (from real member text) with EmbeddingGemma; ranks by cosine to topic centroid; polarity guard (if ≥30% problem-dominated, must include problem phrase); 2-part titlecase name from top non-overlapping phrases.
3. `_finalize_name()`: global uniqueness (disambiguating suffix if collision), ≤80 chars, markdown stripped (`**…**` → text).

Labels stored in `kg_nodes.label` via UPDATE.

**Entity-topic propagation** (`TOPIC_ENTITY_PROPAGATE=True`): each entity gets `ENTITY_TOPIC` edge to its dominant topic if ≥60% vote concentration.

**Output:** `kg_nodes` (topic/umbrella nodes: node_id UUID, node_type, label, keywords JSON, embedding 768-d centroid, member_count, provenance). `kg_edges` (HAS_TOPIC with method+score, SUBTOPIC_OF, ENTITY_TOPIC). Return dict: `{leaf_topics, umbrellas, noise, struct_topics, has_topic_cluster, has_topic_entity, has_topic_geometry, entity_topic_edges, signals_total, signals_with_topic, coverage_pct, topic_nodes_total, by_topic}`.

Real data: ~33 leaf topics + 5 umbrellas, ~87% signal coverage (T=100%, H=99.5%, S via entity grounding only or geometry when enriched text clears the floor).

**Idempotency:** `run()` always calls `reset()` first (deletes all topic/umbrella nodes + HAS_TOPIC/SUBTOPIC_OF/ENTITY_TOPIC edges). Never mutates signals, entities, or non-topic edges.

**Knobs:** `BRAIN_TOPIC_MIN_CLUSTER_SIZE=8`, `BRAIN_TOPIC_CLUSTER_EPSILON=0.18`, `BRAIN_TOPIC_UMBRELLA_COSINE=0.55`, `BRAIN_TOPIC_NOISE_RESCUE_COSINE=0.56`, `BRAIN_TOPIC_STRUCT_GEOMETRY_COSINE=0.60`, `BRAIN_TOPIC_STRUCT_MIN_CLUSTER_SIZE=20`, `BRAIN_TOPIC_POPULATE_MIN_WORDS=3`, `BRAIN_TOPIC_POPULATE_MIN_TEXT_LEN=12`, `BRAIN_TOPIC_LABEL_KEYWORDS=6`, `TOPIC_ENTITY_PROPAGATE=True`.

---

## What the user sees

### "Run AI Brain" — live progress tracking

When the user clicks "Run AI Brain" in the Integrations section of the frontend, the server spawns `python3 -m brain.run_all` as a detached subprocess (with `BRAIN_DB=atmos_kg` enforced). The frontend immediately begins polling `/api/brain/status` (which reads the `brain_status` singleton in ArcadeDB) and displays a live progress view.

The live progress panel shows: the current stage name (e.g., "Running 2.T Lane T…"), a stage-by-stage status list (running / done / failed), and a rolling count of KG artifacts (triples extracted, entities resolved, KG nodes, edges, topics discovered). Each completed stage appears with a green checkmark and its runtime stats. If a stage fails, the error message appears inline and the run stops.

After the full pipeline completes, the panel shows the final counts: how many raw payloads were ingested, how many unique signals survived dedup, how many entity nodes were created, how many topics were discovered, and total KG edge count. These numbers confirm the brain has been rebuilt from scratch on the latest data.

### Graph Explorer — the KG rendered visually

The Graph section of the frontend renders the output of Stage 3 + Stage 4 directly. Nodes are sized by degree and colored by entity type or integration. Signal nodes show their `label` (first 120 chars of `normalized_text`) and `embed_text`. Entity nodes show their `label`, `entity_type`, and `aliases`. Topic and umbrella nodes show their HDBSCAN-discovered `label` (e.g., "Checkout & Cart Issues") and c-TF-IDF `keywords`.

Clicking a node opens a detail panel showing: inbound and outbound neighbors, `kg_node_facts` (grounded properties like `has_status=succeeded`), the full `normalized_text` of the signal, the `embed_text` receipt (what vector was actually embedded), the source raw payload toggle, and — for entity nodes — a list of all signal mentions resolved from that entity. Edges are labeled by type (MENTIONS, REL_has_version, SHARED_ENTITY, HAS_TOPIC), with confidence and evidence span surfaced on click. The graph filter rail exposes search, node type, integration, entity type, edge type, and a max-nodes slider.

### AI Investigation — the read path downstream

The write path is consumed entirely by the read path, which the user reaches through the AI chat interface. A "why is X happening?" question enters the knowledge graph via topic-scope lookup, traverses SHARED_ENTITY and REL edges to find related signals, runs a juried scoring pass, and synthesizes a cited case file. The case file references specific `kg_node_facts` (evidence spans, NLI confidence, source signal IDs), so every causal claim is traceable back to the original raw payload in `integration_raw`.

From the user's perspective: a natural-language question produces a timeline of reasoning stages, a root-cause narrative with inline citations (e.g., "v2.2.1 affected checkout [Jira AT-355, Stripe ch_123]"), a confidence rating, falsifiers, and a list of supporting signals. The write path's grounded provenance is what allows these citations to be auditable rather than hallucinated.

### Data-flow walkthrough (Integrations section)

The Integrations section includes an interactive walkthrough that picks a random signal from the KG (route-weighted H > T > S) and shows its real journey through all 16 write-path stages — from raw payload to topic membership. For a hybrid signal this includes: the raw payload → dedup identity → normalized text → embedding enrichment → route assignment → header→Lane-S triples + body→Lane-T entities → NLI verification scores → entity resolution method (alias / exact_norm / embed) → KG edge types written → topic membership method (cluster / entity / geometry) + cosine score. Every stage shows the real input, output, and a note on what the stage did. This walkthrough is reconstructed read-only from DB tables; it never re-runs the pipeline.

---

## Key design decisions & moats

### Anti-hallucination guards

**Stored vs. derived causality.** The KG stores only grounded facts (NLI-verified text extractions, deterministic field mappings, measured embedding similarities). Causal claims ("X caused Y") are NEVER stored; they are derived at query time as hypotheses with evidence chains and confidence scores. The KG cannot assert causality — only corroborate it.

**Schema-constrained extraction.** GLiNER2 can only emit the 14 entity types and 8 predicates defined in `config.py`. Per-predicate type constraints (`RELATION_TYPE_CONSTRAINTS`) drop structurally impossible triples before NLI (cheap, deterministic gate). Unknown entity classes and open-ended relations never enter the pipeline.

**NLI grounding gate.** Every text-lane relation triple must pass DeBERTa entailment scoring (premise = source sentence, hypothesis = verbalized triple). Only triples with entailment ≥ 0.55 (calibrated on real data where grounded triples score 0.93–0.99) are verified; others go to `review_queue` or `kg_quarantine`. Structured-lane facts skip NLI (they are field-sourced and provably grounded by construction).

**Content gate in topic population.** A structured stub with 1–2 words of `normalized_text` (e.g., "events", "apparel") embeds near the dense centroid and would trivially clear any cosine floor — contaminating topic membership with semantic noise. The gate (≥3 words AND ≥12 chars of **natural-language** `normalized_text`, NOT enriched text) blocks this. Structured signals reach topics only via shared-ENTITY grounding — a hard receipt — never noisy geometry on stubs.

**Hub guard in entity voting.** An entity mentioned across 20 different topics scatters its votes. The ≥60% concentration requirement for entity-pass topic attachment means a generic hub cannot drag a signal into the wrong topic. Only focused, grounded entity mentions anchor topic membership.

**External-ID identity guard.** Two records with distinct non-empty `external_id` in the same integration (two Jira keys, two GitHub commits) are NEVER deduplicated by text similarity. This was the root cause of ~1,407 false deletions in the old behavior (Sentry 180→33, Jira 151→142); the guard is ON by default.

**No-data exit in the read path.** If 0 survivors pass the jury, the read path returns "I have no grounded evidence" — never fabricates a plausible-sounding answer. All 9 anti-hallucination locks in the read path are gated on write-path provenance (evidence spans, confidence scores, NLI labels stored per edge and fact).

### Determinism and caching

- All write-path stages: temp=0, fixed seeds, sorted iteration order. HDBSCAN on fixed input is deterministic within a run; Stage 4 always resets before rebuild.
- Stage 1.4 (MPS semantic dedup): mildly nondeterministic (±50 survivors / ~<2% variance). Documented and accepted; downstream stages key on KG signature not raw count.
- Hypothesis cache and event-topic cache (read path, `~/.cache/atmos_kg/hyp_*.json`, `evtopic_*.json`): same query + same KG → identical investigation inputs → stable survivors run-to-run.
- KG snapshot cache (read path, signed pickle, ~3.5s→0.17s reload = 21× speedup).

### Provenance and receipts

Every artifact in the write path carries a full audit trail:
- `candidate_triples`: `triple_id`, `source_signal_id`, `raw_id`, `integration`, `stream`, `lane`, `evidence_span` (exact text), `nli_score`, `confidence`, `check_passed`, status lifecycle.
- `kg_edges`: `evidence_span`, `source_signal_id`, `source_raw_id`, `triple_id`, `confidence`, `status`.
- `kg_node_facts`: `fact_id`, `node_id`, `predicate`, `value`, `evidence_span`, `confidence`, `check_passed`, `source_signal_id`.
- `entity_resolution_map`: `mention_text`, `mention_type`, `node_id`, `method`, `confidence`, `source_signal_id`.
- `HAS_TOPIC` edges: `method` (cluster / entity / geometry), `score` (cosine for geometry).
- `signal_clean.embed_text`: receipt for what vector was actually embedded.

Any fact in the graph can be traced back to the original payload in `integration_raw` via `signal_id → raw_id → integration_raw.raw_id`.

### Scale numbers (real Atmos dataset, 2026-06-13)

| Metric | Value |
|---|---|
| Raw payloads | 3,555 rows, 18 integrations |
| Exact duplicates (Stage 1.1) | 1,373 removed |
| Near-dup duplicates (1.2 + 1.3) | 75 removed |
| Semantic duplicates (Stage 1.4) | ~34 removed |
| Unique signal_clean survivors | ~2,182 |
| Candidate triples extracted | ~47,824 |
| NLI-verified triples | ~XX (field-grounded auto-pass ~70%) |
| Distinct entity nodes (Stage 2.ER) | ~658 |
| KG signal + entity nodes | ~2,840 |
| KG edges (all types) | ~8,392 |
| Topics (leaf + umbrella) | ~38 |
| Signal-topic coverage | ~87% |
| Full pipeline runtime (M4 + system python3 + MPS) | ~30–45 min |

---

## Reference tables

### DB Tables / Collections Touched

| Table | Read/Write | Type | Purpose |
|---|---|---|---|
| `integration_raw` | Read + marker writes | DOCUMENT | Source of truth: raw payloads from all 18 integrations. Never mutated. Pipeline markers (`pipeline_status`, `dedup_stage`, `duplicate_of_raw_id`, `supersedes_raw_id`) are the only writes. |
| `signal_dedup_index` | Read + Write | DOCUMENT | Dedup identity store: content hash, guard prefix, MinHash signatures, semantic embedding, route cache. Unique key: `content_hash`. |
| `signal_clean` | Read + Write | DOCUMENT | Canonical survivors post-dedup: normalized_text, structured_fields, embedding (768-d), embed_text, route, route_confidence, route_reason, s_fields_extracted, t_entities_extracted. Unique key: `signal_id`. |
| `candidate_triples` | Read + Write | DOCUMENT | Extraction staging table: subject/predicate/object, lane, evidence_span, nli_score, confidence, check_passed, subject_node_id, object_node_id, status lifecycle. Unique key: `triple_id`. |
| `entity_resolution_map` | Read + Write | DOCUMENT | Many-to-one: mention_text + mention_type → node_id. Records method + confidence + source_signal_id per mapping. Unique key: `mention_id`. |
| `kg_nodes` | Read + Write | VERTEX | Shared graph nodes: signal nodes, entity nodes, topic nodes, umbrella nodes. Fields: node_id, node_type, entity_type, label, canonical_key, aliases, embedding, source_count, first_seen, provenance. Unique key: `node_id`. |
| `kg_edges` | Write | EDGE | Typed graph edges: MENTIONS, REL_*, SHARED_ENTITY, HAS_TOPIC, SUBTOPIC_OF, ENTITY_TOPIC (+ REFERENCES / TEMPORAL_NEAR / SIMILAR_TO when Stage 3b enabled). Fields: edge_id, edge_type, predicate, evidence_span, confidence, source_signal_id, source_raw_id, triple_id, status, valid_from. |
| `kg_node_facts` | Write | DOCUMENT | Signal-local and entity-level grounded properties: node_id, predicate, value, value_type, evidence_span, confidence, check_passed, source_signal_id. Unique key: `fact_id`. |
| `pipeline_alerts` | Write | DOCUMENT | Schema drift and data-quality alerts from Stage 0. Fields: alert_id, alert_type, severity, scope, status, payload, signature. |
| `review_queue` | Write | DOCUMENT | Borderline NLI triples (stage='2.V') and ambiguous ER pairs (stage='2.ER') held for human review. |
| `kg_quarantine` | Write | DOCUMENT | Rejected triples and contradictory facts (audit trail; never enters the KG). |
| `brain_status` | Read + Write | DOCUMENT | Pipeline singleton: running flag, PID, stage progress, per-stage stats, final KG counts. Unique key: `id='current'`. |
| `schema_fingerprints` | Read | DOCUMENT | Per-(integration, stream) baseline JSON schemas for Stage 0 drift detection. |

---

### Models Used

| Model | Stage | Settings |
|---|---|---|
| **EmbeddingGemma-308M** (`google/embeddinggemma-300m`) | 1.4, 2 (embed), 2.ER blocking, 2.ERb backfill, 4 (topic centroid + geometry) | Device: `auto` (MPS / CUDA / CPU). Batch: 64. Prompt: `"Classification"`. Max chars: 2000. Output: 768-d L2-normalized. |
| **GLiNER2** (`fastino/gliner2-base-v1`) | 2.T (NER + RE) | Device: `auto`. Batch: 32. NER threshold: 0.5. RE threshold: 0.5. Max chars: 2000. Schema-constrained to 14 entity types + 8 predicates. |
| **DeBERTa-v3-MNLI** (`MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli`) | 2.V (NLI grounding gate) | Device: `auto`. Premise max chars: 400. Batch: 16. Entailment thresholds: 0.55 (keep), 0.35 (review). |
| **gpt-oss-120b** (NVIDIA endpoint) | 4 (umbrella naming only; background batch job) | `TOPIC_NAME_BATCH=12` topics per call. Lazy on-demand for leaf topics. Used only for ~1% of pipeline cost. |
| **HDBSCAN** | 4 (topic discovery) | `min_cluster_size=8`, `min_samples=2`, `cluster_selection_epsilon=0.18`, `metric=euclidean`, `cluster_selection_method=eom`. Deterministic on fixed input. |

---

### Environment Variable Knobs

| Knob | Default | Purpose |
|---|---|---|
| `BRAIN_DB` | `atmos_kg` | Target ArcadeDB database (NEVER `atmos`; enforced at subprocess spawn). |
| `ARCADE_URL` | `http://localhost:2480` | ArcadeDB HTTP endpoint. |
| `BRAIN_EMBED_MODEL` | `google/embeddinggemma-300m` | EmbeddingGemma model to load. |
| `BRAIN_EMBED_DIM` | `768` | Embedding dimension (must match model). |
| `BRAIN_EMBED_DEVICE` | `auto` | Compute device (MPS / CUDA / CPU). |
| `BRAIN_EMBED_BATCH` | `64` | EmbeddingGemma inference batch size. |
| `BRAIN_EMBED_PROMPT` | `Classification` | sentence-transformers prompt name. |
| `BRAIN_EMBED_MAX_CHARS` | `2000` | Truncate text before encode. |
| `BRAIN_ENRICH_MIN_WORDS` | `5` | Words of normalized_text below which structured enrichment triggers. |
| `BRAIN_DEDUP_EXTERNAL_ID_IDENTITY` | `"1"` (ON) | Never collapse records with distinct non-empty external_id. Set `"0"` to disable. |
| `BRAIN_GLINER_MODEL` | `fastino/gliner2-base-v1` | GLiNER2 model to load. |
| `BRAIN_GLINER_DEVICE` | `auto` | GLiNER2 compute device. |
| `BRAIN_GLINER_BATCH` | `32` | GLiNER2 inference batch size. |
| `BRAIN_SAMPLE_CAP` | `20000` | Max rows processed per run stage. |
| `NLI_ENTAIL_KEEP` | `0.55` | DeBERTa entailment ≥ this → verified. |
| `NLI_REVIEW_LOW` | `0.35` | Entailment ∈ [0.35, 0.55) → review_queue. |
| `NLI_MAX_CHARS` | `400` | Premise truncation for NLI. |
| `NLI_BATCH` | `16` | DeBERTa inference batch size. |
| `S_FACT_CONFIDENCE` | `0.95` | Auto-confidence for field-grounded structured-lane triples. |
| `ER_EMBED_THRESHOLD` | `0.88` | EmbeddingGemma cosine ≥ this → entity merge. |
| `ER_REVIEW_LOW` | `0.80` | Cosine ∈ [0.80, 0.88) → ambiguous, review_queue. |
| `ER_MIN_NAME_LEN` | `2` | Minimum mention length (chars) for entity resolution. |
| `ER_MAX_NAME_LEN` | `80` | Maximum mention length. |
| `KG_WRITE_BATCH` | `200` | ArcadeDB sqlscript batch size (statements per HTTP call). |
| `KG_SHARED_ENTITY_MAX_FANOUT` | `40` | Hub entity threshold: > this → cross-integration backbone only. |
| `KG_SHARED_ENTITY_MAX_PER_ENTITY` | `200` | Max SHARED_ENTITY edges per entity. |
| `BRAIN_TOPIC_MIN_CLUSTER_SIZE` | `8` | HDBSCAN min_cluster_size for text-signal topics. |
| `BRAIN_TOPIC_CLUSTER_EPSILON` | `0.18` | HDBSCAN cluster_selection_epsilon. |
| `BRAIN_TOPIC_UMBRELLA_COSINE` | `0.55` | Cosine floor for complete-linkage umbrella merge. |
| `BRAIN_TOPIC_NOISE_RESCUE_COSINE` | `0.56` | Noise-rescue floor for text/hybrid geometry attachment. |
| `BRAIN_TOPIC_STRUCT_GEOMETRY_COSINE` | `0.60` | Geometry floor for structured signal topic attachment. |
| `BRAIN_TOPIC_STRUCT_MIN_CLUSTER_SIZE` | `20` | HDBSCAN min_cluster_size for structured-signal self-clustering. |
| `BRAIN_TOPIC_POPULATE_MIN_WORDS` | `3` | Content gate: normalized_text words required for geometry attachment. |
| `BRAIN_TOPIC_POPULATE_MIN_TEXT_LEN` | `12` | Content gate: normalized_text chars required for geometry attachment. |
| `BRAIN_WRITE_DEFERRED_EDGES` | `0` | Enable Stage 3b weak edges (REFERENCES / TEMPORAL_NEAR / SIMILAR_TO). |
| `DEFERRED_TEMPORAL_WINDOW_H` | `24.0` | Hours window for TEMPORAL_NEAR edges. |
| `DEFERRED_SIMILAR_COSINE` | `0.60` | Cosine floor for SIMILAR_TO edges. |
| `MISSING_PCT_MAX` | `5.0` | Stage 0: max allowed missing % on critical fields. |
| `INVALID_PCT_MAX` | `1.0` | Stage 0: max allowed invalid % on critical fields. |
| `SCHEMA_DIFF_MAX_DEPTH` | `6` | Stage 0: max JSON nesting depth for schema diff. |
| `HTTP_TIMEOUT` | `30.0` | ArcadeDB HTTP request timeout (seconds). |
| `HTTP_RETRIES` | `3` | ArcadeDB connection-level retries. |
