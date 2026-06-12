# 15 · Ingestion — Airbyte-style Field Discovery & Sync

## Thesis

The ingestion subsystem is the gatekeeper between 18 raw SaaS APIs and the knowledge graph that reasons over them. It gives product managers an Airbyte-style connect-and-configure experience — a recursive, grounded field-checkbox tree, per-stream selection persistence, dry-run previews, and an auditable sync history — while enforcing a hard write boundary that ensures the brain pipeline (`brain/`) never processes a field the user did not explicitly choose. The moat is layered and structural: field schema is never invented from static docs alone but derived from real stored payloads (589 fields discovered across 106 live streams); curated descriptions from a hand-reviewed 4,884-field reference doc are overlaid as annotations, not sources of truth; fields documented but unseen in real data are visually flagged, never silently presented as real; and projection is applied at write time so that only the user-curated subset ever reaches `integration_raw`. Because `integration_raw` is the sole input to the KG write path, this design propagates field discipline all the way through entity extraction, embedding, and graph construction without requiring any downstream awareness of what the user selected. The same anti-hallucination principle that governs the KG (grounded facts, no invented claims) is applied here, one layer upstream, to the schema itself.

---

## Architecture & data flow

The subsystem is a pure pipeline: each stage consumes the output of the stage before it, and the stages are isolated by well-defined interfaces. The HTTP layer (api_routes) orchestrates the flow; no stage except the engine ever writes to the DB.

```
ArcadeDB integration_raw (stored payloads)
         │
         ▼
[field_discovery.py]            ← samples real payloads; builds type-annotated,
         │                          fill-rate, nested field tree (589 fields / 106 streams)
         │
[schema_overlay.py]             ← parses schemas/integrations_schema.md (18 integrations,
         │                          113 stream sections, 4,884 curated fields) into
         │                          {slug → stream → {fields, subfields, edge_cases}}
         │
         ▼
[schema.py]                     ← MERGE: discovery (existence + real shape) ⊕ overlay
         │                          (descriptions / nullability / enums / edge-cases)
         │                          → documented-but-unseen fields flagged seen_in_data=false
         │
         ▼
[api_routes.py]                 ← exposes 7 REST endpoints; routes field tree to FieldSelector;
         │                          persists selection to connection_streams.field_map
         │
         ▼
[projection.py]                 ← pure, stateless transform: applies selected dotted paths
         │                          to each payload; preserves primary_key + cursor_field
         │                          unconditionally; passthrough when selected=None
         │
         ▼
[engine.py]                     ← dry-run or live sync: builds envelope (external_id from PK
         │                          path, compound PK for Slack; SHA-256 content_hash;
         │                          cursor_value); UPSERT into integration_raw;
         │                          writes sync_runs audit row; advances cursor
         │
         ▼
ArcadeDB integration_raw        ← sole input to brain/ write path; contains ONLY
                                    user-selected projected fields; never mutated by brain/
```

**Shared DB tables**

| Table | Written by | Read by |
|---|---|---|
| `integration_raw` | engine.py (live mode) | field_discovery.py · engine.py (dry-run) · brain/ |
| `integration_streams` | (static catalog) | schema.py · engine.py · api_routes.py |
| `connection_streams` | api_routes.py (selection save) · engine.py (cursor advance) | engine.py · api_routes.py |
| `connections` | api_routes.py (auto-create) | api_routes.py · engine.py |
| `sync_runs` | engine.py | api_routes.py (status endpoint) |

**Frontend entry points**

- `components/integrations/IntegrationConnect.js` — catalog grid + detail (stream toggles + Sync button)
- `components/integrations/FieldSelector.js` — recursive tri-state checkbox tree (discovery + overlay merged output)
- Both call the seven endpoints in `api_routes.py` exclusively; no direct DB access from the frontend.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`files/ingest/field_discovery.md`](files/ingest/field_discovery.md) | Grounded field-tree introspection from real `integration_raw` payloads | Every field shown is a field actually observed in stored data — zero-hallucination by construction |
| [`files/ingest/schema_overlay.md`](files/ingest/schema_overlay.md) | Curated annotation layer parsed from the 18-integration markdown reference doc | Slug-voting + subtable-leak fix ensure no description ever lands on the wrong integration or field |
| [`files/ingest/schema.md`](files/ingest/schema.md) | Merge layer: discovery ⊕ overlay → unified field tree served to the UI | `is_top` nesting guard eliminates curated-type inheritance pollution across deep API schemas |
| [`files/ingest/projection.md`](files/ingest/projection.md) | Stateless field-projection kernel: applies selected dotted paths to each payload | Identity fields are unforgeable — PK and cursor survive even if the user deselects them |
| [`files/ingest/engine.md`](files/ingest/engine.md) | Sync engine: projection + envelope + UPSERT + run tracking | Projection-before-envelope means `integration_raw` stores only the user-curated subset; brain/ never sees excluded fields |
| [`files/ingest/api_routes.md`](files/ingest/api_routes.md) | HTTP surface: 7 REST endpoints wiring catalog / field tree / selection / sync to the frontend | No N+1 queries in the catalog (4 SQL queries merged in Python for 18 integrations); dry-run-first safety model |

---

## Deep dive

### field_discovery.py

`field_discovery` is the zero-hallucination ground layer. Given `(integration, stream)` it issues a single ArcadeDB SELECT for up to 400 sample records, then walks every payload through a recursive `_merge` function that accumulates a `_Node` tree: each node tracks `types` (a `defaultdict(int)` — union types across records are accumulated, not collapsed), `present` vs `nonnull` separately (so a field that is always present but always null reports `fill_rate=0, present_rate=1`), and up to 5 distinct sample values. The `_parse` function handles ArcadeDB's storage artifact where `payload` columns arrive as raw JSON strings rather than native objects. Explosion guards (`MAX_DEPTH=6`, `MAX_CHILDREN=200`, 50-element array cap, `DISCOVER_SAMPLE=400`) are all env-tunable and exist specifically to handle Jira's `fields` and Notion's `properties` objects, which have been observed with 200+ keys and 6+ levels of nesting in production.

The cleverest detail is the cursor/id hinting logic in `_serialize`: when the stream catalog declares a `cursor_field` or `primary_key`, those win exclusively via exact path match; the leaf-name heuristic fallback (`_CURSOR_LEAVES`, `_ID_LEAVES`) only fires on leaf nodes when the catalog has no opinion. This prevents every timestamp field in a wide record from being badged as a cursor candidate. The final sort (`is_id` first, `is_cursor` second, then `fill_rate` descending, then alphabetical) gives users a premium default ordering where the most structurally important fields appear at the top of the selector without any configuration.

### schema_overlay.py

`schema_overlay` parses a flat 163-`##`-section markdown file (`schemas/integrations_schema.md`) into a nested `{slug → stream → {fields, subfields, edge_cases, endpoint, source}}` dict. The integration boundary problem — which of the doc's 18 blocks belongs to which slug — is solved by **slug voting**: every `##`-section name within a block is looked up against the live `integration_streams` catalog (`stream_name → set[slug]`), and the plurality-slug wins. This is robust to doc-section renaming as long as the majority of stream names still match the catalog.

Two bugs found in the 22-agent audit are fixed here. First, the **subtable-leak fix**: without the `i = next_i; continue` advance after parsing a `###` sub-table, the sub-table rows re-entered the outer loop as flat top-level fields (GDrive's `capabilities` sub-objects surfaced as top-level fields with type `"can"` from truncated description text). Second, the **type-column detection fix**: many sub-tables are 2-column `| Field | What it means |` with no type column; without a null-check on `ti = col("type")`, the description string was stored as the type. Both bugs were silent — they produced valid-looking but wrong data that would have misled the field-selection UI. The mtime-based cache (`os.path.getmtime`) means editing the schema doc updates the UI on the next request without a server restart.

### schema.py

`schema.py` is the merge orchestrator. It calls `field_discovery.discover` for the real shape and `schema_overlay.for_stream` for the curated metadata, then fuses them with `_annotate` — a recursive function that walks the discovered tree, stamps curated attributes (description, nullable_declared, format, notes, curated_type) onto each node, and appends documented-but-unseen children as `_curated_node` stubs with `seen_in_data: False` and `fill_rate: 0.0`. The `_is_top` nesting guard is the critical architectural decision: `meta = ovfields.get(node["name"]) if is_top else None` ensures that a nested field (e.g. `jira fields.description`) never inherits the annotation of the top-level `description` field. Without this one-line guard, any nested field whose leaf name coincidentally matched a top-level curated field would silently receive the wrong type, description, and nullability — a class of schema merge bugs that naive overlay implementations hit at the depth of Jira's `fields.*` subfields.

Wildcard rows (`<custom_key>`, `<locale_code>`) in the curated doc are intercepted by `_is_wildcard` and converted to parent-level `dynamic_key` annotations rather than concrete field nodes — the correct representation for APIs like Amplitude (custom event properties) and Figma (variable maps) where keys are runtime-determined. The `stream_summaries` function is a deliberately lightweight counterpart: it queries only counts and catalog metadata (no field trees) to power the integration overview panel, so browsing 18 integrations is millisecond-fast; heavy `merged_schema` is deferred until the user actually opens a stream.

### projection.py

`projection.py` is the pure, stateless field-filtering kernel. Given `(payload, selected_paths, keep_always)` it builds a minimal non-redundant path set (ancestor subsumption: if both `"fields"` and `"fields.status"` are selected, the child is dropped since copying the parent already includes it) and then copies each path from source to output with `_copy_path`. The three shapes that break naive projection are all handled: deep Jira nesting (`fields.assignee.displayName`) via recursive dict descent; GitHub array-of-objects (`labels.name`) via a parallel-list builder that extends the output list to match the source length and recurses into each element; Amplitude dollar-prefixed keys (`$insert_id`) transparently (a dollar sign is just a regular Python dict key). Missing paths are silently skipped rather than raising, so a selection built against one schema version does not error when a field is absent on a particular record.

The `selected_paths is None` case returns the original payload object immediately with no copy and no allocation — the zero-overhead passthrough for the common "all fields" default. The `keep_always` mechanism (PK and cursor paths appended unconditionally) means incremental sync and dedup can never be accidentally broken by a user deselecting the wrong field. `selection_for` is the thin bridge that decodes `connection_streams.field_map` into the `(selected, keep)` inputs for `project()`, returning `(None, ())` when the field_map is absent (passthrough) without any special-casing in the callers.

### engine.py

`engine.py` is the handoff from user-curated selection to the brain pipeline. Its most important architectural decision is **projection-before-envelope**: the user's field selection is applied to the payload before `build_envelope` is called, so what is written to `integration_raw` — and therefore what the entire `brain/` write path ever processes — is already the user-curated subset. `build_envelope` computes the stable `external_id` through a four-level fallback (compound PK via `:` join → scalar PK → well-known field names `id`/`uuid`/`key` → SHA-256 content hash as last resort), and the `content_hash` itself (SHA-256 on `sort_keys=True` serialization, 32-hex) provides idempotent UPSERT semantics: re-syncing unchanged data produces the same hash, so the brain pipeline is not re-triggered on unchanged records.

The compound PK path (`"channel,ts"` for Slack) is a direct outcome of the 22-agent integration audit that identified which integrations have no single stable identity field — this is not a generic feature but a specifically derived requirement. Dry-run mode (the default) re-projects all stored records against the current selection and reports projected field names, without writing a byte, giving PMs a preview before any live API call. The `_fetch_live` stub raises `NotImplementedError` per stream and is caught gracefully, so the entire surrounding machinery (envelope, projection, UPSERT, run tracking, cursor advance) is production-ready while waiting only for a dlt source registry to be wired per integration.

### api_routes.py

`api_routes.py` exposes seven REST endpoints registered on the FastAPI server via a single `register(app, q, cmd)` call. The catalog endpoint (`GET /api/integrations/catalog`) issues exactly four SQL queries (integration catalog, raw counts grouped by integration, connection state, stream counts) and merges them in Python — no N+1 regardless of how many integrations are in the catalog. The status fallback chain (`conn.status` → `"connected"` if raw data exists → `"not_connected"`) correctly handles integrations seeded directly into `integration_raw` without a formal connection row.

The selection endpoints use an explicit UPDATE-or-INSERT pattern (ArcadeDB UPSERT requires a unique index that does not exist on the composite `(connection_id, stream)` key in `connection_streams`) and auto-create the connection row on first save — eliminating the class of UI errors where saving a field selection fails because no "connect" step was performed first. The sync endpoint defaults to `dry_run: True` and imports the engine lazily inside a try/except: if the engine module has a dependency problem during early development, the route falls back to the inline summary path (which re-projects one sample payload and counts projected/dropped keys) and always returns a usable response without a 500.

---

## Moats in this subsystem

- **Zero-hallucination field inventory.** `field_discovery.discover` samples up to 400 real stored payloads before showing the user any field — 589 fields across 106 live streams in the live deployment. Fields that are only present in 3% of records appear with `fill_rate: 0.03`, not hidden or inflated.

- **Union-type and payload-edge-case handling across all 18 integrations.** A single `_merge` accumulator handles JSON-as-string columns (ArcadeDB storage artifact), deeply nested objects (Jira `fields`, Notion `properties`), arrays of heterogeneous objects (Stripe line items), union types across records, and absent fields — without any per-integration special casing.

- **Curated annotations without fabrication.** `schema_overlay` parses a hand-reviewed 4,884-field, 113-stream reference doc verbatim. The `seen_in_data: false` flag makes the boundary explicit: the UI shows documentation but visually distinguishes fields never observed in real payloads, applying the same anti-hallucination discipline to schema metadata that the KG applies to facts.

- **Sub-table-leak and type-column-detection fixes — both silent bugs caught by 22-agent audit.** Without these fixes, GDrive capabilities sub-objects surfaced as top-level fields with type `"can"`; Jira 2-column sub-tables stored description text as the type. Both were fixed by structural advances in the markdown parser, not per-integration workarounds.

- **`is_top` nesting guard in schema.py eliminates curated-type inheritance pollution.** One line (`meta = ovfields.get(node["name"]) if is_top else None`) prevents any nested field from inheriting the wrong annotation from a coincidentally-named top-level field — a silent correctness bug at the depth of Jira's 100+ `fields.*` subfields.

- **Projection-before-envelope ensures the brain pipeline is structurally insulated from user field choices.** The user's selection is applied to the payload before the UPSERT; `integration_raw` stores only the projected subset; no `brain/` module needs to know what was selected. Any field in `brain/` was explicitly kept.

- **Compound PK handling derived from real integration audits.** Slack's `"channel,ts"` compound primary key is wired directly into `build_envelope` as a result of the per-integration audit — correct UPSERT semantics for integrations with no single stable identity field, with no bespoke code path per integration.

- **Identity fields are unforgeable through projection.** `projection.project`'s `keep_always` mechanism ensures PK and cursor fields survive even if a user deselects them, protecting incremental sync state and `external_id`-keyed dedup.

- **No N+1 in the catalog endpoint.** 4 SQL queries + Python merge for 18 integrations — not 18×(catalog + counts + connection + streams).

- **Dry-run as a first-class mode.** The sync endpoint defaults to `dry_run: True` and has an inline fallback path so the preview always works, reducing the configure-sync-break-debug iteration cycle to configure-preview-confirm.

---

## For the website

- **"Every field you see, we've actually seen in your data."** Atmos discovers fields from up to 400 real stored payloads per stream — not a static API spec. Fill-rate bars, sample values, and the DOC badge for rarely-seen fields are computed from your actual records. Proof: 589 fields discovered across 106 live streams in the live deployment.

- **"18 integrations, every field explained — zero guesswork."** Atmos parses a hand-curated 4,884-field reference doc (113 stream sections across Stripe, Jira, GitHub, Zendesk, Sentry, Mixpanel, Amplitude, and 11 more) and merges it onto the discovered field tree. Descriptions, nullability flags, enums, and edge-case warnings appear inline in the field picker — grounded on real data, not hallucinated from a language model.

- **"Choose exactly what data enters your AI brain — down to the nested field."** Field selection applies at write time: only the fields you checked reach `integration_raw`, and therefore only those fields influence entity extraction, embeddings, and the knowledge graph. Jira `fields.assignee.displayName`, GitHub `labels.name`, Stripe line-item amounts — all selectable as individual dotted paths with correct nested-array projection.

- **"Dry-run before you commit."** The sync API defaults to a safe preview that shows which field names survive your selection and how many are dropped — without writing a byte. An auditable history of every run (including dry runs) is kept in `sync_runs`.

- **"Built for 18 integrations, not one."** Compound primary keys (Slack `channel,ts`), custom cursor fields (Amplitude `server_upload_time`, Figma `lastModified`), deeply nested schemas (Jira `fields.*`, Notion `properties`), and dynamic-key maps (Amplitude custom event properties) are all handled by the same pipeline, derived from a real per-integration audit — not a configuration file that breaks in production.

- **"The connect experience is grounded, not guessed."** A PM enabling a new integration sees the fields that actually exist in their account, ordered by fill-rate so the most data-rich fields appear first — all from one `register(app, q, cmd)` call wiring seven REST endpoints into the FastAPI server.
