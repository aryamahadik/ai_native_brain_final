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
