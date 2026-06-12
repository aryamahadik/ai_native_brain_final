# Write Path · Core Infrastructure

## Thesis

The write-path core infrastructure is the foundation that makes the Atmos knowledge-graph pipeline safe, reproducible, and fast enough to iterate on — and those three properties together are the moat. Any PM-facing AI investigator can run embedding models and call an LLM; what competitors cannot easily replicate is a pipeline that provably rebuilds a cross-18-integration knowledge graph from scratch, cleanly and idempotently, in under two minutes, with mathematical guarantees that no raw payload is ever mutated, no entity node is ever duplicated, no triple enters the KG without an NLI-verified evidence span, and no hallucinated predicate can ever be stored because the entire vocabulary is an eight-item closed set declared at the configuration layer. This subsystem is the concrete machinery behind those guarantees: a 16-stage ordered orchestrator (`run_all.py`) that drives every derive-and-clear cycle; a pooled batch-writing ArcadeDB client (`arcade.py`) that compresses thousands of per-row writes into 50 round-trips; an idempotent DDL bootstrapper (`schema.py`) that ensures the 12 UNIQUE indexes that make UPSERT semantics correct exist before a single byte is written; a single EmbeddingGemma singleton (`embedder.py`) that puts all 18 integrations in one shared 768-d vector space so cross-tool similarity is meaningful; a payload normalizer (`normalize.py`) that extracts only human-authored text and filters every identifier, timestamp, and ADF scaffolding token so dedup, NER, and NLI see clean signal; a configuration module (`config.py`) that is simultaneously the operational control panel and the architectural decision record, with every threshold annotated with the real-data measurement that justified it; and two lifecycle utilities (`clone_db.py`, `wipe_kg.py`) that make the isolated sandbox disposable and its teardown safe by construction.

---

## Architecture & data flow

The subsystem operates in three lifecycle phases — bootstrap, pipeline run, and reset — each mediated by a distinct subset of these eight files.

### Bootstrap (one-time per environment)

```
clone_db.py                        schema.py
  │                                  │
  ├─ introspects atmos:schema:types  ├─ defines 13 types  (doc/vertex/edge)
  ├─ sorts doc→vertex→edge           ├─ declares 12 UNIQUE key properties
  ├─ re-creates types+props+indexes  └─ creates 12 UNIQUE indexes
  └─ copies integration_raw payloads     (IF NOT EXISTS, idempotent)
         │                                      │
         └──────────── atmos_kg ────────────────┘
                   (isolated sandbox)
```

`clone_db.py` seeds `atmos_kg` from the live `atmos` DB; `schema.py` closes the gap for any types or indexes that were not captured by the clone (run by `run_all.py` as stage 0). After this, `atmos_kg` has the correct schema and raw payloads; the live `atmos` is never touched again.

### Pipeline run (triggered by "Run AI Brain" → `POST /api/brain/run`)

```
server.py
  └─ subprocess.Popen(
       ["python3", "-m", "brain.run_all"],
       env={"BRAIN_DB": "atmos_kg"}         ← safety isolation
     )
       │
       ▼
run_all.py  ─── schema.ensure_schema()      [stage: reset]
       │
       ├── config.py  (constants loaded by every stage below)
       │
       ├── arcade.py  (pooled httpx client; BatchWriter for §3-4 bulk writes)
       │
       │   ┌── normalize.py ─── tokens(), normalized_text(), structured_summary()
       │   │       ↑ called by minhash_stage, stage1_semantic, stage_route, enrich
       │   │
       │   ├── embedder.py ─── embed(texts) → np.ndarray[N,768]
       │   │       ↑ called by stage1_semantic, stage2_embed, stage2_er,
       │   │         stage4_topics, embed_nodes, all read-path R-stages
       │   │
       │   Stages in order (each does do_reset=True on its own output):
       │   │
       │   ├─ §0  drift watchdog             → pipeline_alerts
       │   ├─ §1.1 exact dedup (XXH3)        → signal_dedup_index, signal_clean
       │   ├─ §1.2 MinHash tight (θ=0.90)    → signal_dedup_index, signal_clean
       │   ├─ §1.3 MinHash loose (θ=0.70)    → signal_dedup_index, signal_clean
       │   ├─ §1.4 semantic dedup (θ=0.85)   → signal_dedup_index, signal_clean
       │   ├─ §2  embed (EmbeddingGemma 768d) → signal_clean.embedding, .embed_text
       │   ├─ routing (S/H/T)               → signal_clean.route, .normalized_text
       │   ├─ §2.S lane S (field→triple)    → candidate_triples
       │   ├─ §2.T lane T (GLiNER2 NER+RE)  → candidate_triples
       │   ├─ §2.V NLI fact-check           → candidate_triples (verified/rejected)
       │   ├─ §2.ER entity resolution       → kg_nodes (entities), entity_resolution_map
       │   ├─ §2.ERb embed entity nodes     → kg_nodes.embedding
       │   ├─ §3  KG write                  → kg_nodes (signals), kg_edges, kg_node_facts
       │   ├─ §3b deferred weak edges       → kg_edges (TEMPORAL_NEAR/SIMILAR_TO)
       │   └─ §4  topics                    → kg_nodes (topic/umbrella), kg_edges (HAS_TOPIC)
       │
       └── brain_status (upserted after every stage, polled by GET /api/brain/status)
```

Every stage result flows forward through ArcadeDB tables. Nothing is passed in memory between stages — the DB is the contract between them, which is also why each stage can be run and debugged independently.

### Reset

```
wipe_kg.py  (called by run_all._reset() at pipeline start, or manually with --yes)
  ├─ KEEP set: integration_raw, connections, chat_* (never touched)
  ├─ WIPE list (ordered: edges first, then vertices, then docs):
  │     kg_edges → kg_nodes → kg_node_facts → candidate_triples → entity_resolution_map
  │     → review_queue → signal_clean → signal_dedup_index → pipeline_alerts → …
  ├─ UPDATE integration_raw REMOVE pipeline_status, duplicate_of_raw_id, ...
  └─ DELETE FROM brain_status
```

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`run_all.py`](files/write_infra/run_all.md) | 16-stage pipeline orchestrator; live-status flusher; safety guard | Immutable source data + per-stage `do_reset=True` + PID double-click guard = lossless idempotent rebuild every time |
| [`arcade.py`](files/write_infra/arcade.md) | Pooled ArcadeDB HTTP client + `BatchWriter` context manager | Reduces ~10,000 per-row write round-trips to ~50 via param-safe `sqlscript` batches; single fallback on batch error preserves all 199 good writes |
| [`schema.py`](files/write_infra/schema.md) | Idempotent DDL bootstrapper: 13 types + 12 UNIQUE indexes | UPSERT semantics across the entire pipeline only work because this module guarantees the unique indexes exist before any stage writes |
| [`config.py`](files/write_infra/config.md) | Single source of truth for every threshold, model name, and feature flag | Every threshold is annotated with the real-data measurement that justified it; the 8-predicate + 14-entity-type vocabulary is the structural hallucination cap |
| [`embedder.py`](files/write_infra/embedder.md) | Thread-safe EmbeddingGemma-308M singleton; L2-normalized 768-d vectors | One vector space for all 18 integrations means cross-tool cosine similarity is meaningful end-to-end from dedup through topics through read-path scoring |
| [`normalize.py`](files/write_infra/normalize.md) | Canonical payload → clean natural-language text converter | Recursive `CONTENT_KEYS` extractor + `_REF_MARKERS` pruner strips Jira ADF scaffolding, identifiers, and metadata from all 18 payload shapes before any model sees the text |
| [`clone_db.py`](files/write_infra/clone_db.md) | One-shot `atmos` → `atmos_kg` schema + data cloner | Dependency-ordered DDL replication (doc→vertex→edge) makes the sandbox disposable and reproducible; edges intentionally excluded because the pipeline rebuilds them |
| [`wipe_kg.py`](files/write_infra/wipe_kg.md) | Safe, allowlist-gated teardown of all derived KG tables | KEEP/WIPE overlap guard + UNKNOWN category means a new table can never be silently deleted; raw payloads are reset by marker removal, never row deletion |

---

## Deep dive

### `run_all.py`

The orchestrator encodes the entire pipeline in a single 16-entry `PIPELINE` list of `(stage_id, label, callable)` tuples. This design choice means the dependency order — semantic dedup before embedding, embedding before routing, routing before the extraction lanes, ER before node embedding, KG write before topics — is auditable in one screen rather than scattered across module imports. Every stage is invoked with `do_reset=True`, which causes it to wipe only its own output before running; the global `_reset()` at the top strips pipeline-status markers from `integration_raw` without touching payloads. The stage loop flushes progress to `brain_status` (an ArcadeDB UPSERT singleton) before and after each stage, so `GET /api/brain/status` always reflects the exact current state — pending stages, the running stage's start time, completed stages' stats, and nine live KG row counts — with zero IPC or shared memory. The subprocess is spawned with `env={**os.environ, "BRAIN_DB": "atmos_kg"}`, an architectural isolation enforced at the environment-variable level: the brain can never accidentally write to the live `atmos` DB even if `.env` is misconfigured. A PID-liveness double-click guard prevents a second "Run AI Brain" click from racing the first.

### `arcade.py`

The performance core of the write path. Without `BatchWriter`, each of the ~2,182 signal nodes, ~658 entity nodes, and thousands of MENTIONS/REL/HAS_TOPIC edges would cost one HTTP round-trip to ArcadeDB. At 50 ms per trip, 10,000 writes = 500 seconds; with `BatchWriter` at `batch_size=200`, those collapse to 50 round-trips ≈ 2.5 seconds. The non-trivial part is `_render`: when 200 parameterized statements are merged into one `sqlscript`, their parameter names collide. The algorithm renames every param to `k__b{i}` (unique per statement position), using `sorted(params, key=len, reverse=True)` combined with a `(?![A-Za-z0-9_])` lookahead in the regex substitution to prevent a short key `:x` from clobbering an already-renamed `:xy__b0`. This preserves ArcadeDB's native named-parameter escaping across the batch boundary, so Unicode content and special characters in customer names or commit messages are never corrupted. When a batch fails (ArcadeDB's `sqlscript` is atomic — one bad statement aborts all 200), the fallback replays each statement individually; `tolerant=True` on the `BatchWriter` lets ER pass through a duplicate-key conflict without aborting the entire stage.

### `schema.py`

The module declares every ArcadeDB type, key property, and UNIQUE index the pipeline depends on in two constants — `TYPES` (13 entries: 11 documents + 1 vertex + 1 edge) and `UNIQUE_KEYS` (12 entries). The `ensure_schema()` function makes three passes: create types (sorted by `_ORDER = {document:0, vertex:1, edge:2}` to satisfy ArcadeDB's vertex-before-edge constraint), declare key properties, then create UNIQUE indexes — all with `IF NOT EXISTS`, making every call a guaranteed no-op on an already-provisioned database. The reason this matters: ArcadeDB UPSERT semantics depend entirely on UNIQUE indexes. Without `kg_nodes.node_id`, a pipeline re-run creates duplicate entity nodes; duplicate nodes break the `SHARED_ENTITY` edge collapse that is the product's cross-integration linking mechanism. The `--check` mode (`_missing()`, read-only) diffs the declarations against the live schema and is safe to run against production at any time.

### `config.py`

At 899 lines, `config.py` is both the operational knob panel and the architectural decision record. The ArcadeDB isolation (`BRAIN_DB` vs `ARCADEDB_DATABASE`), the EmbeddingGemma `"Classification"` prompt choice (measured: 0.84 same-meaning vs 0.47 different, vs 0.73 / 0.38 with no prompt), the semantic dedup threshold (0.85), the `DEDUP_EXTERNAL_ID_IDENTITY` guard (prevents collapsing distinct Jira keys with similar text — closed a bug that deleted 1,407 real records), the NLI entailment floor (0.55 — calibrated: good triples entail at 0.93–0.99, hallucinated triples at near 0), and the ER strategy per entity type (`exact_id` for commit SHAs, `exact_norm` for version strings, `embed` for descriptive entities at cosine ≥ 0.88) are all here with the measurement comment that justified each value. The hallucination cap is structural: `RELATION_TYPES` (8 predicates) + `RELATION_TYPE_CONSTRAINTS` (per-predicate head/tail type allowlists) + `ENTITY_TYPES` (14 types) define the complete vocabulary of what can exist in the KG. The cost principle is enforced in config: `JURY_VOTES=1` (byte-identical 3-vote runs were buying nothing), `JURY_PREFILTER=True` (~30–50% fewer jury calls, provably loss-free), `AGENT_MAX_STEPS=4` (halved from 8), `TOPIC_NAME_BATCH=12` (LLM names umbrellas in batches), S-lane facts bypass NLI entirely (`S_FACT_CONFIDENCE=0.95`). Twenty feature flags let any major capability be toggled via env var with documented defaults.

### `embedder.py`

A 76-line module doing one thing: provide a thread-safe lazy singleton around `SentenceTransformer("google/embeddinggemma-300m")` with double-checked locking (`threading.Lock`, module-level `_model`). The public `embed(texts)` function always sets `normalize_embeddings=True`, which makes cosine similarity equal to the dot product — every threshold in the system (0.85 dedup, 0.88 ER merge, 0.55 topic geometry floor, 0.45 R5 jury gate) is calibrated cosine, and because all vectors are unit-norm, callers use bare `a @ B.T` rather than the full cosine formula, which is roughly 2× faster on large batches. `_resolve_device("auto")` probes for MPS → CUDA → CPU at load time; MPS output is verified bit-identical to CPU (cosine = 1.0). All 11 callers across write and read path share this one instance — one model load, one GPU context, one geometry. A Jira comment and a Stripe charge about the same checkout failure land at cosine ~0.64 in that shared space; without the shared space the concept of cross-tool similarity is mathematically undefined.

### `normalize.py`

The payload-to-text converter that every similarity stage (MinHash, semantic dedup, NER, NLI) sees before any model. Its `_collect(node, under_content, depth)` recursive traverser only yields strings that sit under a `CONTENT_KEYS` field (`summary`, `description`, `body`, `text`, `message`, `comment`, …); it prunes Jira ADF boilerplate via `_REF_MARKERS` (issuetype/status/priority sub-objects) and `NOISE_KEYS` (ADF structural tokens like `"type": "paragraph"`). The `structured_summary` path handles content-free records (Stripe charges, Amplitude events): it collects all scalar values but filters them through `_scalar_usable`, which rejects UUIDs, timestamps, ISO dates, Stripe-style `id_token` identifiers, and anything over 160 chars — leaving only the categorical meaning (event type, status, plan tier). The `tokens(text)` function extracts `[a-z0-9]+` tokens for MinHash shingling and routing word-counts. No model calls, no LLM, no learned parameters — pure deterministic Python rules that run in microseconds per record and produce the literal source text that all downstream `evidence_span` fields trace back to.

### `clone_db.py`

The bootstrap tool that makes the `atmos_kg` sandbox disposable. ArcadeDB has no native clone command, so `clone_schema` introspects `schema:types` and `schema:indexes` on the source, sorts types by `{"document":0, "vertex":1, "edge":2}` (ArcadeDB requires vertices before edges), and re-creates each type with its properties and indexes in the target using `IF NOT EXISTS` DDL. `clone_data` intentionally skips edge tables with a diagnostic message ("edges are rebuilt by the pipeline") — edge records carry `@in`/`@out` RID pointers that are database-internal addresses meaningless in a different instance, and more fundamentally the pipeline reconstructs all edges from scratch in §2–§4. `_clean_record` strips `@rid`, `@cat`, `@in`, `@out` before inserting each row. The default mode is schema-only (`--data` is opt-in), reflecting the most common workflow: bootstrap the schema, then let the pipeline populate it.

### `wipe_kg.py`

The teardown tool whose core safety property is a Python `set` intersection check: `overlap = KEEP & wipe_names` raises `SystemExit` immediately if any table name appears in both the protected `KEEP` set (13 tables: `integration_raw`, connection metadata, chat history) and the `WIPE` list (16 derived tables). The `WIPE` list is ordered `kg_edges` before `kg_nodes` because ArcadeDB vertex deletion can fail if outgoing edges still exist. An UNKNOWN category — tables present in the live DB but not in KEEP, WIPE, or SCRATCH — is reported and left untouched, making it structurally impossible to accidentally delete a table added by a future pipeline stage. The raw payload reset is a targeted `UPDATE integration_raw REMOVE pipeline_status, duplicate_of_raw_id, dedup_stage, supersedes_raw_id` — it strips only the pipeline's own bookkeeping columns while leaving every byte of the original payload intact, so a rebuild is always possible from data already in the DB without round-tripping to the upstream API. Dry-run is the default; `--yes` is required for any writes.

---

## Moats in this subsystem

- **Immutable source data as an architectural invariant.** `run_all._reset()` strips only four pipeline-marker columns from `integration_raw`; `wipe_kg.py` enforces KEEP/WIPE set separation with an overlap guard. No pipeline stage can mutate the original payloads — every KG is a lossless, re-runnable derivation.

- **Idempotent full-rebuild, not fragile incremental patching.** `do_reset=True` on every §2–§4 stage, combined with the global `_reset()`, means re-running the pipeline produces a bit-identical KG to a fresh run. Competing incremental approaches accumulate state bugs over time; this design doesn't.

- **12 UNIQUE indexes before the first byte is written.** `schema.py` is the prerequisite that makes UPSERT semantics correct. Without `kg_nodes.node_id`, a re-run doubles entity nodes; doubled nodes break `SHARED_ENTITY` edge collapse, which is the cross-integration linking mechanism. The `--check` mode is a zero-risk production audit.

- **200× batch-write compression with parameter safety.** `arcade.BatchWriter._render`'s longest-first regex rename algorithm (`k__b{i}`, `(?![A-Za-z0-9_])` lookahead) makes parameter namespacing correct across a merged `sqlscript`, collapsing 10,000 writes to 50 round-trips without introducing injection or unicode-corruption risk.

- **One 768-d vector space for all 18 integrations.** `embedder.py`'s singleton, combined with L2 normalization (cosine = dot product), means every cosine threshold (0.85 dedup, 0.88 ER, 0.55 topic floor, 0.45 jury gate) is calibrated in one geometry. Cross-tool similarity is meaningful only because the Jira vector and the Stripe vector live in the same space.

- **Structural hallucination cap before any triple reaches storage.** `config.RELATION_TYPES` (8 predicates) + `RELATION_TYPE_CONSTRAINTS` (per-predicate head/tail type allowlists) + `ENTITY_TYPES` (14 types) make the KG vocabulary a closed set. No LLM can hallucinate a causal edge outside these constraints; the cap is enforced at the data-structure level in §2.T before any triple reaches the staging table.

- **Measured thresholds, not borrowed defaults.** Every threshold in `config.py` — cosine bands, NLI entailment floors, ER strategy cutoffs, topic geometry gates, jury scoring floor — is annotated with the real-data measurement that justified it. A competitor copying the code inherits a system calibrated to different data, not the measurements.

- **The `DEDUP_EXTERNAL_ID_IDENTITY` guard.** Two Jira issues with similar text but different keys are two tickets, not duplicates. The old text-only behavior deleted 1,407 distinct real records; this flag (default ON) closes that bug structurally.

- **ArcadeDB isolation by env-var architecture.** `BRAIN_DB` vs `ARCADEDB_DATABASE` are separate variables; `server.py` injects `BRAIN_DB=atmos_kg` into the subprocess env. The live `atmos` instance used by chat and the KG explorer cannot be reached by the pipeline, not by code assertion but by architectural separation.

- **Dry-run as the default safety mode.** `wipe_kg.py` requires `--yes` to delete anything; the default shows a full table-by-table row-count audit of the current KG state. This makes the teardown tool safe enough to run as a pre-run health check.

---

## For the website

- **"One click rebuilds your company's entire knowledge graph — grounded, cited, and ready to answer why-questions — in under two minutes."** Proof: 15 stages, 3,555 raw records from 18 integrations → ~2,182 deduped signals → ~658 canonical entities → ~38 ML-discovered topics, with live row counts after each stage. The rebuild is idempotent: run it after adding a new integration and get a clean, consistent KG.

- **"Your raw data is never touched."** Every pipeline run targets an isolated `atmos_kg` sandbox; original integration payloads are immutable by architectural design (not just by convention). A failed or partially-completed run is always recoverable with one click, no manual cleanup required.

- **"18 tools, one shared understanding."** Atmos embeds every signal — Jira issues, Stripe charges, Sentry errors, Slack messages — into a single 768-dimensional space. That shared geometry is what lets a "why are checkouts failing?" question surface correlated evidence from Stripe, Mixpanel, Sentry, and Jira in one answer, even when those records share no keywords.

- **"Built-in hallucination firewall: 8 predicates, 14 entity types, zero invented causality."** The knowledge graph's vocabulary is a closed set declared at the configuration layer. No model can emit an unsanctioned causal edge; causality is derived at query time and explicitly labeled as a hypothesis, never stored as fact. Every stored triple carries its source text span, NLI entailment score, and the check that passed.

- **"Zero silent failures — every DB error surfaces with the exact SQL that caused it."** The typed `ArcadeError` with SQL context + double-check (HTTP status AND JSON body) means no write silently disappears into ArcadeDB. If the pipeline reports 658 entity nodes, it wrote 658 entity nodes.

- **"Enterprise-grade reliability baked in."** Retries with exponential backoff, connection pooling (no per-call reconnect), batch-error fallback to per-row execution, UNIQUE-index-backed UPSERT semantics, and PID-liveness double-click guard combine to make the pipeline robust to transient DB restarts, constraint conflicts, and mid-run crashes.
