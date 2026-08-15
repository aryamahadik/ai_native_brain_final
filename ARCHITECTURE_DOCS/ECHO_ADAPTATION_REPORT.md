# Atmos → ECHO: Adaptation Report

## 1. What the brain is today

**Write path.** A deterministic, model-light batch pipeline orchestrated by `brain/run_all.py` (full rebuild) and `brain/run_incremental.py` (streaming), with `brain/drain.py` providing bounded batching, a `remaining` count and a no-progress `stalled` detector for 9 of ~15 stages. Order: `stage0_drift` → `stage1_exact` (XXH3 content hash) → `stage1_minhash_tight/loose` → `stage1_semantic` (EmbeddingGemma + hnswlib) → `stage2_embed` → `stage_route` (76 hardcoded `integration:stream` keys → lanes S/H/T) → `stage2_s` (deterministic field→triple via `brain/s_mapper.py`) and `stage2_t` (GLiNER2 NER + schema-guided relations) → `stage2_v` (DeBERTa NLI grounding gate) → `stage2_er` (entity resolution) → `embed_nodes` → `stage3_kg` (nodes + edges + facts) → `stage3b_edges` (weak edges) → `stage4_topics` / `stage4_online`. There is **zero LLM in the write path** — verified. Idempotency is by watermark columns, not by a ledger.

**Read path.** Two investigators coexist: the shipped agentic one (`brain/read/agentic/{controller,tools,kgstore,probe,causal,bound}.py`, selected by `INVESTIGATOR_V3`, default ON) and the legacy R0–R11 pipeline (`brain/read/investigate_all.py`, still imported for its `Emitter`). Fast retrieval is a resident FastAPI worker, `brain/read/kg_worker.py`, fusing dense (numpy matmul), BM25 (`brain/read/sparse_index.py`, host-file index) and a query-conditioned graph hop via weighted RRF. Exact counting lives in `brain/read/evidence_tools.py` (receipt-carrying). Synthesis and the abstain gate are in `brain/read/synthesize.py`; NLI verification in `brain/verifier.py`.

**Connector layer.** `ingest/` is catalog-driven: `catalog.py` (18 integrations, ~72 streams) declares endpoint/pk/cursor/pagination; `live_fetch.py` performs one generic paginated REST loop; `projection.py` projects to user-selected fields; `engine.py` builds an immutable envelope and does read-before-write content-hash comparison with a retract-then-supersede revision chain. `api_routes.py` also hosts a synchronous webhook receiver.

**Storage model.** One ArcadeDB database *pair* per workspace (`ws_<slug>` / `ws_<slug>_kg`), selected by an `auth.context` contextvar. Tenancy is the connection string — **no row carries a tenant column.**

| Physical type | Kind | Role |
|---|---|---|
| `integration_raw` | doc | raw receipts (immutable payload; **no index at all**) |
| `signal_dedup_index` | doc | hashes + MinHash sigs + semantic embedding |
| `signal_clean` | doc | dedup survivor: normalized_text, embedding, route |
| `candidate_triples` | doc | staging, status ladder → `written` |
| `entity_resolution_map` | doc | per-mention ER audit trail |
| `kg_nodes` | **vertex** | node_type ∈ signal, entity, topic, umbrella |
| `kg_edges` | **edge** | MENTIONS, REL_*, SHARED_ENTITY, HAS_TOPIC, TEMPORAL_NEAR, SIMILAR_TO, REFERENCES, TOPIC_AFFINITY |
| `kg_node_facts` | doc | verified triples + receipts |
| `review_queue`, `kg_quarantine`, `pipeline_alerts`, `schema_fingerprints`, `brain_status` | doc | quarantine/alerts/baselines/run singleton |
| `connections`, `connection_streams`, `sync_runs`, `webhook_deliveries` | doc (global `atmos`) | connector state |
| `storage_items`, `storage_folders` | doc | files (flat blob rows) |

**Model layer.** `brain/provider.py` is a correct config registry (declared-not-sniffed provider, mutually-exclusive reasoning shapes, output clamp) — read by **six independent dispatchers**, plus a **hand-mirrored TypeScript copy** in `frontend/app/api/aichat/route.ts` serving the live chat. Local models: EmbeddingGemma 768d (`brain/embedder.py`), GLiNER2, DeBERTa-NLI, a cross-encoder reranker. **No model call anywhere is recorded** — `grep ModelRun` returns zero.

---

## 2. Where today's design already IS ECHO

These need a rename, a property, or a projection — not a rebuild.

- **RawSourceRecord + SourceVersion.** `ingest/engine.py:74 build_envelope` is genuinely correct: immutable payload, content hash, and `_retire_revision` → `revision+1` / `previous_raw_id` / `superseded_by_raw_id`. Missing only `tenant`, `instance`, `object_type`, and the provider's own `source_version`.
- **Deduplication (Stage 6)** is *stronger* than ECHO asks: four tiers, incremental seeding from persisted signatures, `DEDUP_EXTERNAL_ID_IDENTITY` protection, and a deterministic `uuid5(raw_id)` signal id that made the build reproducible.
- **DOMAIN_RELATION is rename-only.** A closed 8-predicate vocabulary with per-predicate head/tail type constraints already exists in `brain/config.py`. The delta is that the type is a string suffix on `edge_type` rather than a `relation_type_id`.
- **Entity ≈ `kg_nodes[node_type='entity']`, Evidence ≈ `kg_nodes[node_type='signal']`** — rename-only at the vertex level.
- **The grounding discipline is real.** Every edge and fact carries `evidence_span`, `confidence`, `source_signal_id`, `check_passed`. `stage2_t` requires a literal padded-substring match; `stage2_v` runs a calibrated NLI gate whose thresholds were re-derived from 800 real pairs.
- **Abstain (Stage 36) exists and works.** `synthesize._causal_evidence_gate` admits a verdict via three named routes, replaces the root cause with "Unverified hypothesis" otherwise, and confidence is computed then only ever *lowered*.
- **Minimum Sufficient Truth (Stage 31) is already PCST, not top-k.** `brain/read/bound.py` runs a Steiner approximation with jury survivors as un-droppable terminals; the node cap governs only bridges. It is computed and then **discarded** — a plumbing gap, not a design gap.
- **Stop When Enough (Stage 30) has a real estimator.** `agentic/probe.coverage` does Chapman capture–recapture over three independent retrievers plus saturation and leakage, and *declares its own independence assumption*. It runs on every investigation and feeds nothing.
- **Model boundary by role is observed by convention**: embedder never decides truth in retrieval; reranker is fail-open and ranking-only; no LLM authorizes an action; causality is derived at query time and never stored.
- **Tenant isolation is stronger than ECHO's row-scoped design** — DB-per-tenant, membership re-checked per request, subprocesses pinned with `BRAIN_DB`, `kg_worker` 409s on a db mismatch.

---

## 3. The six structural gaps

**Gap 1 — The graph projects RECORDS, not EVIDENCE.** ECHO wants MetricObservation for firehoses and Evidence as an extracted observation. `stage3_kg._signal_rows()` is `WHERE t_entities_extracted OR s_fields_extracted` — every extracted signal becomes a vertex, so 1,000 Stripe charges are 1,000 nodes (22,607 nodes / 111,047 edges on a 13k-row corpus). There is no MetricObservation type to route them to, and `signal_clean` stores no source-class discriminator, so this cannot be fixed retroactively by a filter — the destination and the label must be built first. This is what makes Stages 8, 12, 15–16, 19–21 and 30–31 unbuildable on the current substrate. **Structural, not cosmetic.**

**Gap 2 — There is no permission model below the workspace.** `grep permission_snapshot` returns zero across `ingest/` and `brain/`. `discover_permissions` does not exist on any connector, so source ACLs are never captured; no node carries a snapshot id, so the ECHO invariant "filter before any external model call" is *unenforceable from the data*. Worse, it is unenforced at the surface too: `frontend/app/api/aichat/route.ts:3044` gates on `isAuthed()` only, and `_attached_docs` (`server.py:6470`) SELECTs `created_by_id` and never uses it. **Ingest-side is a rebuild; the read-side seam is cheap.**

**Gap 3 — No temporality, and delete-and-rebuild is the mechanism.** `valid_to`/`transaction_from`/`transaction_to` appear nowhere in `brain/` (the only hits are ordinals in the unwired `read/rag/ledger.py`). `kg_edges.valid_from` is written at three sites and read by none. `record_status='superseded'` is only an *admission filter* — the derived signal, vertex, edges and facts survive. `run_all._reset` and `stage3_kg`'s `DELETE VERTEX` are the only correction path. Stages 13, 14 and 41 have nothing to build on.

**Gap 4 — No run, model or processing ledger.** Zero ModelRun (~11 neural call sites, none recorded). No QueryRun — an investigation leaves a case file and a replay cache, never a run. `brain_status` is a *singleton* overwritten every run, so a stalled batch's identity dies on the next run. No `processor_version` anywhere, so a prompt or threshold change silently reprocesses nothing (`scope._hyp_cache_key` is `db|query|sig|model|k` — editing the R3.5 prompt keeps serving old hypotheses forever). `kg_quarantine` is declared and **never written**. Every ECHO lineage/repair stage joins on records that do not exist.

**Gap 5 — No file substrate.** `gdrive:files`, `confluence:pages`, `slack:files` are ordinary route-S/H signals: one flat row, label = `normalized_text[:120]`, no version, no sections, no embeddings on the file path. Nothing can cite a passage. The mature extractor exists (`chat_files.extract_text`, PP-OCRv6 → pdfminer → MarkItDown, licence-audited) but serves chat attachments and never reaches the graph. **Rebuild**, blocked upstream on ingest fetching bytes at all.

**Gap 6 — The connector contract is one generic loop.** Roughly 6 of 22 verbs exist. `safe_incremental_cursor` is set on **0 of ~72 streams** (verified) so the computed, persisted cursor is discarded and every live sync replays the same first 2,000 records — record 2,001 is permanently unreachable. Zero rate-limit handling (`grep 429|Retry-After` → 0 hits in `live_fetch.py`/`engine.py`). Ten streams hard-raise `needs a parent id`, including **`slack:messages`** — the #1 V1 connector cannot ingest its primary content.

---

## 4. Where current code CONFLICTS with the contract

Deduped across subsystems. These must *change*, not merely be extended.

1. **Firehose → graph nodes** (`stage3_kg.py:58-63`, `stage_route.POLICY`). Non-regression rule broken directly; see Gap 1.
2. **Webhook processes before ack, has no delivery id, and orphans derived data.** `ingest/api_routes.py:1070-1111` returns only after the full KG write; `:1048-1049` does a bare `DELETE FROM integration_raw` **without** calling `_retire_revision` — which has exactly one call site (`engine.py:504`). Every webhook update to a synced record permanently orphans its signal, vertex, edges and facts. Four ECHO webhook clauses broken in ~15 lines, plus a live data-integrity bug.
3. **Delete-and-rebuild is the correction mechanism** (`run_all.py:107-114`, `stage3_kg.py:49`, `_retire_revision`). Directly breaks "never physically delete normal historical versions."
4. **Compliance erasure is incomplete and reports success.** `ingest/purge.py` deliberately preserves `integration_source` (full original payloads, in the **global** `atmos`), and `~/.cache/atmos_kg/{embed,model}_cache.sqlite3` are machine-wide and survive workspace deletion.
5. **Entity merge is embedding-only for five types and irreversible.** `ER_TYPE_STRATEGY` sends incident/feature/service/product/metric to `embed`; the corroborating gate is also cosine. `grep 'def split|unmerge|re_resolve'` → zero. Because the build is now reproducible, a rebuild deterministically reproduces the same wrong merge.
6. **Topic ids are re-minted every run.** `stage4_topics.run()` resets unconditionally and mints fresh UUIDs (`:504`) — no persisted downstream reference to a topic can survive a rebuild.
7. **Scrape bypasses the dedup contract.** `brain/ingest_scrape.py:448/456` writes `integration_raw` at `pipeline_status='clean'` and inserts `signal_clean` directly, invisible to §1.1–§1.4.
8. **Two contradictory rules about `signal_clean` indexes both execute.** `brain/schema.py:40` creates `UNIQUE(signal_clean, signal_id)` on every run; `auth/workspaces.py:62` declares `_NO_INDEX = ("signal_clean",)` and drops any index found. Two workspaces of the same product run on different index topology — on the one table with a *measured* wrong-count incident.
9. **ACL applied after the model's decision.** `route.ts:3175` hands all 13 tool schemas unconditionally; authorization runs inside whichever backend endpoint the model already chose. The correct pattern (`server.py:18919 _agent_tool_names`) exists only on an orphaned endpoint.
10. **`chat.use` is not enforced on the primary AI surface** — so the billing seat ceiling does not bind there.
11. **The live chat has no exact-count tool and no number protocol.** `analyze_data` counts server-side for *attached files* only; for KG questions the model receives rows and does the arithmetic. This regressed with the Next.js rewrite.
12. **Copied text counts as independent corroboration.** `synthesize._qualitative_corroboration` defines independence as *distinct integration slug*. Dedup is scoped per `(integration, stream)`, so a Slack message quoting a Jira ticket is never even compared.
13. **Uniform RRF ships in the investigator** (`agentic/tools.py:572`) — the configuration our own 757-label benchmark measured at 0.773 nDCG@10, *below plain dense at 0.811*. Note: read-retrieval's caution is the correct one — the weighted numbers were measured on the fast lane's three-leg corpus and do not transfer by assumption. Flag and re-measure; do not flip blind.
14. **Two EDGE_TRUST tables** (`config.py:756` vs `agentic/kgstore.py:83`) differing up to 4.4× on TOPIC_AFFINITY, driving PPR and graph-seed expansion respectively.
15. **An uncorrected minimum-p is formatted as a p-value** (`agentic/causal.py:85-137`) and injected verbatim into the R8/R10 evidence prose.

**Plus six live bugs, verified, not ECHO items:** (a) `_dense_matrix(KG)` at `kg_worker.py:532` against a 2-arg signature — TypeError swallowed by a bare `except`, so the *only* exhaustive/saturation primitive is permanently `[TOOL ERROR]`; (b) five bare `json.loads` readers of a base64-encoded embedding column (`VECTOR_FORMAT` defaults to `"base64"`) — `stage2_scrape_scope._vector`, `stage4_topics:913`, `stage4_online:207/239/270`, `stage3b_edges:126`, `stage2_er:340`, silently killing the scrape-admission lane, all entity TOPIC_AFFINITY edges, and cross-run ER vector seeding; (c) `entity_resolution_map` UNIQUE index on `mention_id` while the writer writes `map_id` — the ER audit trail's index is inert; (d) `kg_edges.source_raw_id` is NULL on every edge (`stage3_kg:328` selects `source_raw_id`; `stage2_s:39`/`stage2_t:38` write `raw_id`); (e) `schema_fingerprints` is declared, read (`stage0_drift:199`) and **never written** — drift detection has never compared anything while reporting success; (f) `_attached_docs` IDOR.

---

## 5. The adaptation moves, in order

**Phase 0 — fix what is silently broken (do this before measuring anything).**

1. **Fix `_dense_matrix(KG)` → `_dense_matrix(KG, np)`** (`brain/read/kg_worker.py:532`) and add a gate asserting both call sites pass two args. *Additive; zero blast radius today (flag-gated off).* **Unlocks Stages 30/31.**
2. **Fix the five bare embedding readers to call `vecio.decode`.** *Files above.* **Do not touch `stage4_online.py:33`** — that reads topic centroids, which `stage4_topics:506` correctly writes as raw JSON. *Breaking in effect (quarantined scrape rows start being admitted); diff node/edge counts on a cloned DB first.*
3. **Repair the three schema/writer mismatches** (`entity_resolution_map` index, `source_raw_id`, `kg_quarantine` write-or-delete) and **give `schema_fingerprints` a writer** in `stage0_drift`. *Additive; expect a first-run drift-alert flood.*
4. **Add the ownership gate to `_attached_docs`** (`server.py:6470`) via `storage.api_routes._forbidden_item`, failing closed to `unreadable`. *Breaking for non-`storage.view_all` members — which is the bug.*
5. **Resolve the `signal_clean` index contradiction** in one shared constant, and re-run `tools/verify_index_safety.py` before shipping either direction. *Breaking either way; it is already inconsistent.*

**Phase 1 — stamp identity while it is free (each is a migration if deferred).** ⭐ *highest downstream leverage*

6. ⭐ **Add `tenant_id` to every write-path INSERT** (`build_envelope`, `stage1_semantic`, `stage2_s/t`, `stage2_er`, `stage3_kg`, `stage3b_edges`, `stage4_topics`, `ingest_scrape`), sourced from `active_workspace_id()` and a new `BRAIN_TENANT_ID` beside `BRAIN_DB` at all subprocess spawns. Written, read by nothing. *Additive; ArcadeDB is schemaless for these types.*
7. ⭐ **Add `valid_from`/`valid_to`/`transaction_from`/`transaction_to`** to `signal_clean`, `kg_nodes`, `kg_node_facts`, `candidate_triples` (kg_edges has `valid_from` already). Populate the `_from` pair; leave `_to` NULL. *Additive. Does **not** make anything bitemporal — say so.*
8. **Stamp model + processor provenance on derived rows**: `candidate_triples.nli_model`/`nli_truncation`/`extractor_model`, `kg_nodes.embed_model`/`embed_prompt`, plus a per-stage `processor_version`. *Additive.* The §0az NLI-encoding fix already left un-markable rows behind once.
9. **Add `content_sha256` + `extractor{name,version,cap}`** to `storage.store.register` and `chat_artifacts._persist`. *Additive; the bytes are already in hand.*
10. **Add `permission_snapshot_id` (NULL) + an ignored `principal`/`_filter_visible` identity hook** to `signal_clean`, `kg_nodes`, and every retriever's output path. *Zero behaviour change; this buys the SEAM, not the capability.*

**Phase 2 — build the ledgers.** ⭐

11. ⭐ **`brain/model_run.py` + a `model_runs` type**, written fire-and-forget (copy `activity/store.py`'s daemon-thread shape) from the four real dispatch points: `brain/llm_core.py:265,372`, `brain/read/llm.py:688`, `webtool/providers._parse_openai_stream`, and `route.ts` `streamText.onFinish` (currently unwired). Wrap `brain/embedder.embed`, `brain/extractor.extract_many`, `brain/verifier.entailment_scores` too. **The jury must record one row per BATCH**, not per vote. Include `allowed_input_object_ids`. *Additive; unlocks Stages 35 and 41 and cost governance.*
12. **`ProcessingLedger` + `DeadLetterItem`, seeded from `brain/drain.py`** — it already knows batch boundaries, `remaining` and `stalled`. Add `processor_version` to the key, and to `scope._hyp_cache_key`. *Additive; do not add a uniqueness index without re-reading §0h/§0bw.*
13. **Persist `QueryRun`** (run_id minted server-side in `server.py` before spawn, so a crashed child still records a failed run) and link `store_case_file` to it. *Additive.*
14. **Persist the ReasoningSubgraph** `bound.bound` already computes and drops (`agentic/tools.py:2790`) onto `result['subgraph']`. *One dict copy. Trivial, high value.*

**Phase 3 — make the model boundary real.**

15. **Enforce `chat.use` in `route.ts`** using the `can_use_ai` already returned by `/api/auth/me`; fail open on transport error, log loudly. *Breaking for Power seats — the intent.*
16. **Add `count_records` to the live chat belt + a NUMBER PROTOCOL clause** (`kg_count` already exists in `kg_worker`). *Additive; costs one prompt-cache re-prefill.*
17. **Port permission-filtered tool schemas** into `makeTools` (mirror `_agent_tool_names`). *Behaviour-changing per role; flag it.*
18. **`tools/verify_model_governance.py`**, plus add the ~37 unpinned gates to `tools/run_all_gates.py`. AST assertions, never substrings — assert the TS registry in `route.ts` agrees key-for-key with `brain/provider.py`. **Run the newly-pinned gates BEFORE any ECHO work** so a stale red is not mistaken for a regression.
19. **Freeze — do not execute — the `/api/chat/complete` deletion** in `DEAD_CODE_CLEANUP_PLAN.md:270` until `_agent_tool_names` and the seat gate are ported. Then remove it, `chat_vision.py`, `webtool/{agent,deep}.py`, and neutralize `rag/rerank.py` (its URL resolves to Fireworks regardless of `LLM_PROVIDER`).

**Phase 4 — the substrate changes (real cost).**

20. **Add a `class` field to every `ingest/catalog.py` stream** (`entity|telemetry|document|file`), change no behaviour. Then **build MetricObservation and dual-write** telemetry streams behind a default-off flag; migrate `evidence_tools`/`chat_lookup`/`events.intelligent_scan` consumers one at a time, measuring each; only then flip. *This is the largest and most regression-prone move here — sequence it exactly.*
21. **Fix the webhook**: read the delivery-id header, persist `WebhookDelivery` **first**, ack, process on a background thread with `contextvars.copy_context()`, add `UNIQUE(integration_slug, provider_delivery_id)` (NOTUNIQUE → backfill → promote), and call `_retire_revision` instead of the bare DELETE.
22. **Backfill lane + rate limits** in `live_fetch.py`: per-stream opt-in `cursor_param`, per-page checkpointing, 429/`Retry-After` handling, and a `ingest/failures.py::classify` returning ECHO's nine classes as metadata only at first.
23. **Reconciliation + tombstones**, gated on the failure classifier and shipped read-only (report the would-be tombstone set) for weeks before it writes.
24. **Reversible ER**: durable `entity_merge_events` + require one non-cosine corroborator for `embed`-strategy types, else `review_queue`. *Changes graph shape — measure entity/edge/topic counts on a scratch DB via `tools/e2e_scratch_run.py`.*
25. **File substrate** (`FileAsset`/`FileVersion`/`DocumentSection`) as a mapper over `storage_items` + an async shadow `document_sections` index. *Rebuild. Blocked on ingest fetching bytes. Load embeddings under `brain.embedder.MODEL_LOAD_LOCK`.*

---

## 6. What must NOT be touched

- **The four-tier dedup cascade and its determinism work.** `uuid5(raw_id)` signal ids, shared MinHash permutations, sort-before-cap, incremental LSH/HNSW seeding. This is what made the build reproducible (416.9s → 21.5s rebuild, seven graph metrics identical).
- **`brain/schema.py`'s index reasoning and the §0h ban.** ArcadeDB has *measured* wrong-count failures here (3,127 vs 15,872) and a ~5% false-positive index. Do not adopt ECHO's index list as a spec — treat each entry as a hypothesis, prove it with a full result-set comparison (`tools/verify_edge_queries`-style), never a sampled staleness check.
- **The NLI calibration.** Thresholds were re-derived from data after the encoding fix (AUC 0.9342 → 0.9657, strict Pareto). Do not "retune" alongside an `evidence_class` split.
- **The abstain gate, the confidence cap, and closed-vocabulary citations** in `synthesize.py` — the anti-hallucination locks that let the prompt shrink from 12,084 to 2,065 tokens safely.
- **`brain/read/bound.py`'s terminal semantics** — survivors are un-droppable; the cap governs bridges only.
- **`agentic/probe.coverage`'s post-publication placement.** Moving it earlier re-creates the abandoned-generator bug. Cap confidence post-hoc instead.
- **The receipt discipline in `evidence_tools`** — every number carries its filter recipe, `capped`, `rows_scanned`. This is the closest thing to ECHO's audit contract already shipping.
- **The write path's model-free-ness.** No LLM has ever promoted ontology or extracted open relations here. Preserve it by construction, not by policy.
- **DB-per-tenant isolation**, the contextvar binding, per-request membership re-check, and `kg_worker`'s 409-on-mismatch.
- **`brain/vecio.py`'s dual-format decode**, `embed_cache`/`model_cache` key construction (model + prompt + every threshold — a change *misses*), and `MODEL_LOAD_LOCK`.
- **The measured retrieval numbers and the benchmark harness** (`tools/bench_retrieval.py`, 757 independently-judged labels) — this is the only instrument that can adjudicate a fusion change.

---

## 7. Open questions for the owner

1. **Tenancy: keep DB-per-tenant, or converge on a shared store?** ECHO's uniqueness keys are all `tenant+…`, which presupposes a shared table. DB-per-tenant is *stronger* isolation but makes those keys degenerate. Decide explicitly now — otherwise it is settled implicitly by whoever writes the first canonical type. (Move 6 is correct either way.)
2. **Is per-source-ACL permission in scope for V1?** Gap 2's read-side seam is cheap; capturing real ACLs at ingest (`discover_permissions` across 18 connectors + PermissionSnapshot + repair on revocation) is the single largest build in this report. Everything downstream of "permissions filtered before retrieval" waits on that answer.
3. **Do telemetry events keep individual graph identity?** Move 20 is the biggest behavioural change and the read path depends on those vertices today. Aggregating is right for ECHO; it will change investigation results and needs a measured migration budget.
4. **Compliance posture on `integration_source` and the machine-wide model caches.** Today an erasure cannot be honoured completely. Deleting `integration_source` breaks credential-less demo re-sync; keying the caches per tenant forfeits the measured 991×/8528×/819× warm-rebuild win. This is a product/legal call, not an engineering one.
5. **Fork or evolve the investigator?** Two complete implementations exist and ECHO Stages 22–23 and 32–36 map onto both. Committing to `agentic/` (extract `Emitter`, move the legacy modules under `legacy/`) or dropping `INVESTIGATOR_V3` is a prerequisite for anyone adding an ECHO stage.
6. **Stage 33 causal testing — build or defer?** There is no causal test at all today (no dowhy/econml/PCMCI+; `scipy` appears only as `scipy.sparse`). The current gate is a *grounding* gate, correctly labelled. Building real causal inference is a rebuild with its own data requirements; deferring it means Stage 34/35 keep certifying explanation, not causation.
7. **Deprecations to approve:** `/api/chat/complete` + `_stream_openrouter` (~2,824 LOC), `chat_vision.py`, `webtool/{agent,deep}.py`, `brain/read/think.py` (zero importers), `ingest/sources/` (bytecode only, nothing imports it), and the ten legacy read modules. Each removal deletes a live control or a gate's target — sequence them after Moves 15 and 19.
8. **Budget for the connector contract.** Slack messages, GitHub commits/releases, Teams channels and Figma projects **cannot sync at all today** (`_PARENT_REQUIRES` raises). If Slack is the #1 V1 connector, `enumerate_scope` is not a Phase-4 item — it is a Phase-0 blocker for the ECHO V1 order as written.