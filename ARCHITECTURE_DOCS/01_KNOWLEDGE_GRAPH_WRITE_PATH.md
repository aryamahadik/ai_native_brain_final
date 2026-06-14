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
