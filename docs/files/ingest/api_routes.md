# api_routes.py — Integration field-selection + sync HTTP surface

**Location:** `ingest/api_routes.py` · **Subsystem:** Ingestion / Airbyte-style Field Discovery & Sync · **~273 lines** · **Process:** `.venv` FastAPI server (`server.py` registers it at startup via `register(app, q, cmd)`)

---

## What it is

`api_routes.py` is the HTTP API layer for Atmos's Airbyte-style ingestion subsystem. It exposes seven REST endpoints that give the frontend a catalog grid of all 18 SaaS integrations, per-stream grounded field-schema trees (discovery from real stored payloads merged with curated overlay metadata), per-stream field-selection persistence, a bulk-apply path for whole-integration setup, and a dry-run-safe sync that projects stored records to the user's chosen fields and writes an auditable sync-run record. It is entirely isolated from the brain pipeline — it writes only to `connections`, `connection_streams`, `integration_raw`, and `sync_runs`, and it never touches `brain/` or `atmos_kg`.

---

## Where it sits

**Registered by:** `server.py` calls `ingest.api_routes.register(app, q, cmd)` once at startup, injecting the server's shared `arcade_query` / `arcade_command` helpers. This means the routes inherit the server's DB target and connection handling without any duplicated wiring.

**Calls into:**
- `ingest.schema` (`merged_schema`, `stream_summaries`) — the unified field tree (discovery ⊕ overlay)
- `ingest.schema_overlay` (`so`) — curated field metadata, edge cases, stream-level annotations
- `ingest.engine` (`sync_connection`) — the real sync engine (projection + envelope + cursor advance + run tracking); imported lazily inside the sync route so startup is never blocked
- `ingest.projection` (`project`, `selection_for`) — field projection fallback used in the inline sync path

**DB tables read:**
- `integrations` — catalog (slug, name, category, auth_type, auth_fields, dlt_source, docs_url, description, icon, api_base_url)
- `integration_streams` — per-stream metadata (primary_key, cursor_field, default_sync_mode, default_selected, sort_order)
- `integration_raw` — actual stored payloads; read for raw counts, per-stream record counts, and the projection sample in sync
- `connections` — one row per connected integration (status, last_sync_at, last_sync_status, total_records)
- `connection_streams` — per-stream selection state (enabled, field_map JSON, sync_mode, last_synced_at, records_synced)
- `sync_runs` — audit trail of every sync invocation

**DB tables written:**
- `connections` — auto-created on first selection save (status `configured`)
- `connection_streams` — upserted on every selection save (enabled flag + field_map + sync_mode)
- `sync_runs` — one row per sync call (dry_run flag, status, records_total, started_at, finished_at)

**Consumed by:** the frontend `components/integrations/IntegrationConnect.js` + `FieldSelector.js` catalog grid and detail page, which call every endpoint below.

---

## Code walkthrough

### Module-level helpers

```python
def _now():
    return datetime.now(timezone.utc).isoformat()
```
Returns a UTC ISO-8601 timestamp string. Used for every `created_at` / `updated_at` / `started_at` / `finished_at` write — all timestamps are UTC-normalised and ISO-formatted so DB ordering is deterministic.

```python
def _jload(v, default=None):
    if isinstance(v, (dict, list)):
        return v
    if isinstance(v, str) and v.strip():
        try:
            return json.loads(v)
        except Exception:
            return default
    return default
```
Defensive JSON deserialiser. ArcadeDB can return `field_map`, `auth_fields`, and `payload` columns as either already-parsed Python dicts/lists OR as raw JSON strings depending on how the row was stored — `_jload` handles both shapes without raising. Returns `default` on empty string or parse failure, preventing silent `None` propagation downstream.

### `SelectionBody` (Pydantic model)

```python
class SelectionBody(BaseModel):
    enabled: bool = True
    selected_fields: list[str] | None = None
    sync_mode: str | None = None
```
Request body for the per-stream selection save. `selected_fields: None` means "all fields" (no projection); an explicit list is a set of dotted field paths. Pydantic validates the shape before any DB write happens.

---

### `register(app, q, cmd)` — route factory

The entire route set is a closure over the injected `q` (arcade_query) and `cmd` (arcade_command) callables. This design keeps the routes fully decoupled from server.py internals and makes every DB call traceable back to the server's single connection handle.

**Inner helper:**
```python
def _connection_for(slug):
    rows = q("SELECT FROM connections WHERE integration_slug = :s LIMIT 1", {"s": slug})
    return rows[0] if rows else None
```
Re-used by five of the seven routes to look up a connection row by integration slug. Returns `None` (not an error) when the integration has never been configured — the write endpoints auto-create the connection on first use.

---

### `GET /api/integrations/catalog`

**Purpose:** returns the full 18-integration grid — one object per integration with live status, stream count, and raw record count — in a single round-trip.

**Step by step:**
1. `SELECT slug, name, category, auth_type, auth_fields, dlt_source, dlt_source_name, docs_url, description, icon, api_base_url FROM integrations ORDER BY slug` — full catalog from the integrations table.
2. `SELECT integration, count(*) as c FROM integration_raw GROUP BY integration` — one pass to get raw payload counts per integration; stored in a `{slug: count}` dict.
3. `SELECT integration_slug, status, last_sync_at, last_sync_status, total_records FROM connections` — connection state for every slug in one query; stored in a `{slug: row}` dict.
4. `SELECT integration_slug, count(*) as c FROM integration_streams GROUP BY integration_slug` — stream counts per integration.
5. For each catalog row, assembles a response object. The `status` field uses a deliberate fallback chain: `conn.status` if a connection row exists, else `"connected"` if raw data exists for that slug, else `"not_connected"`. This means integrations that were seeded directly into `integration_raw` (without a formal connection row) are still shown as connected.
6. `auth_fields` is passed through `_jload` so the frontend always receives a list, never a raw JSON string.
7. Returns `{"integrations": [...], "total": 18}`.

All four queries run before the merge loop — no N+1.

---

### `GET /api/integrations/{slug}`

**Purpose:** full detail for one integration: catalog metadata + connection state + per-stream summaries with current selection state overlaid.

**Step by step:**
1. Loads catalog row for `slug`; returns `{"error": "unknown integration"}` if absent.
2. Calls `_connection_for(slug)` to get the connection row.
3. Calls `schema_mod.stream_summaries(slug)` — lightweight per-stream summary list (stream name, display_name, description, primary_key, cursor_field, default_sync_mode, default_selected, total_records, curated_field_count, endpoint). No full field trees.
4. If a connection exists, loads every `connection_streams` row for that connection id and builds a `sel` dict keyed by stream name:
   ```python
   fm = _jload(cs.get("field_map"), {}) or {}
   sel[cs["stream"]] = {
       "enabled": cs.get("enabled", True),
       "selected_fields": fm.get("selected"),
       ...
   }
   ```
   `fm.get("selected")` extracts the dotted-path list from the persisted `field_map` JSON — `None` means "all fields selected".
5. Merges selection state back onto each stream summary: streams with no saved selection fall back to `{"enabled": s["default_selected"], "selected_fields": None, "sync_mode": s["default_sync_mode"]}`.
6. Returns the full detail object including the `streams` list with selection state embedded.

---

### `GET /api/integrations/{slug}/streams/{stream}/fields`

**Purpose:** returns the grounded field-schema tree for one stream — the payload the `FieldSelector` recursive checkbox UI renders.

**Step by step:**
1. Calls `schema_mod.merged_schema(slug, stream, sample=sample)`. This is the expensive call — it runs `field_discovery.discover` (samples up to `sample` records from `integration_raw`, walks every payload to build the real type/fill-rate/nesting tree) then merges the curated overlay (`schema_overlay.for_stream`). The result includes every discovered field, documented-but-unseen fields flagged `seen_in_data: false`, curated sub-tables nested as children, edge cases, and the stream's primary_key and cursor_field.
2. If a connection exists and a `connection_streams` row is present for this stream, extracts `fm.get("selected")` and attaches it as `m["selected_fields"]` so the UI pre-checks the previously saved selection.
3. Returns the merged schema dict on success; returns `{"error": ..., "fields": []}` on any exception (never a 500 to the frontend).

The `sample` query parameter is optional — omitting it means the discovery layer uses its default sample cap. Callers can pass a smaller number for a faster (less precise) schema preview.

---

### `POST /api/integrations/{slug}/streams/{stream}/selection`

**Purpose:** persists the user's per-stream field selection (enabled flag + dotted-path list + sync mode). Upserts — safe to call repeatedly.

**Step by step:**
1. Looks up connection via `_connection_for(slug)`. If none exists, auto-creates one:
   ```python
   cmd("INSERT INTO connections CONTENT " + json.dumps({
       "id": cid, "integration_slug": slug, "name": slug,
       "status": "configured", "created_at": _now(), "updated_at": _now()}))
   ```
2. Builds `field_map`:
   ```python
   field_map = {"selected": body.selected_fields, "mode": "include", "updated_at": _now()}
   # if body.selected_fields is None: field_map = {"selected": None}  (all-fields marker)
   ```
   The `mode: "include"` annotation documents the projection semantics (only listed paths kept); `None` means passthrough.
3. Checks for an existing `connection_streams` row with `SELECT id FROM connection_streams WHERE connection_id = :c AND stream = :s`.
4. **UPDATE** if it exists, **INSERT** if not — explicit upsert logic rather than a DB UPSERT, because ArcadeDB's UPSERT requires a unique index and `connection_streams` uses a composite key. The payload includes `enabled`, `field_map` (JSON-serialised), `sync_mode`, and `updated_at`.
5. Returns `{"ok": true, "connection_id": ..., "stream": ..., "enabled": ..., "selected_count": len(selected_fields) or null}`.

---

### `POST /api/integrations/{slug}/selection` (bulk save)

**Purpose:** saves all streams for one integration in a single request — the "Submit" action on the integration detail page after the user configures all streams.

**Step by step:**
1. Same connection auto-create logic as the per-stream endpoint.
2. Iterates `body["streams"]` — a dict mapping stream name → `{enabled, selected_fields, sync_mode}`.
3. For each stream, builds the `field_map` dict and upserts into `connection_streams` (same UPDATE-or-INSERT pattern as the per-stream endpoint).
4. After all streams are saved, stamps the connection as `configured`:
   ```python
   cmd("UPDATE connections SET status = 'configured', updated_at = :u WHERE id = :id", ...)
   ```
5. Returns `{"ok": true, "connection_id": ..., "streams_saved": N}`.

The body is typed as `dict` (not a Pydantic model) because stream names are dynamic keys — the schema cannot be declared statically.

---

### `POST /api/integrations/{slug}/sync`

**Purpose:** executes a sync (dry-run by default) — applies the user's field projection to stored records, writes a `sync_runs` audit row, and returns a per-stream summary with projected key counts.

**Step by step:**
1. `dry_run = bool(body.get("dry_run", True))` — defaults to dry-run. Live sync requires explicit `{"dry_run": false}`.
2. Calls `_connection_for(slug)`; returns `{"error": "no connection configured"}` if none.
3. **Preferred path:** delegates to the real engine:
   ```python
   from . import engine as _engine
   r = _engine.sync_connection(slug, dry_run=dry_run, limit_per_stream=body.get("limit_per_stream"))
   ```
   The engine handles projection (`ingest.projection.project`), envelope construction (external_id from primary_key path, cursor from cursor_field path, SHA-256 content hash), run tracking in `sync_runs`, and cursor advance for live sync. If the engine returns `ok=True`, appends a human-readable `note` and returns.
4. **Fallback path (engine error):** logs the exception and falls back to an inline summary built directly in this file:
   - Queries all enabled `connection_streams` for the connection.
   - Loads `integration_streams` meta (primary_key, cursor_field) for always-keep fields.
   - For each enabled stream: counts records in `integration_raw`, and if a field selection exists, fetches one sample payload and runs `_pj.project(pl, selected, keep_always=keep)` to show exactly which keys survive:
     ```python
     entry["projected_keys"] = sorted(proj.keys())[:20]
     entry["dropped_keys"] = max(0, len(pl) - len(proj))
     ```
   - Writes the sync run to `sync_runs` with `status = "dry_run"` or `"completed"`.
5. Returns `{"ok": true, "run_id": ..., "dry_run": ..., "streams_synced": N, "records_total": N, "per_stream": [...], "note": "..."}`.

The inline fallback is important: it means the API always responds with a usable summary even if the engine import fails, keeping the UI functional during incremental development.

---

### `GET /api/integrations/{slug}/sync/status`

**Purpose:** returns the 10 most recent sync runs for a slug, with connection state — used by the frontend to show sync history and last-sync badges.

**Step by step:**
1. Returns `{"runs": [], "connection": None}` if no connection exists.
2. `SELECT id, status, records_total, started_at, finished_at, dry_run FROM sync_runs WHERE connection_id = :c ORDER BY started_at DESC LIMIT 10` — last 10 runs in reverse chronological order.
3. Returns `{"runs": [...], "connection": {"id": ..., "status": ..., "last_sync_at": ...}}`.

---

## Data in → Data out

| Endpoint | Input | Output |
|---|---|---|
| `GET /catalog` | none | `{integrations: [{slug, name, category, auth_type, auth_fields, dlt_source, docs_url, description, icon, stream_count, raw_count, status, last_sync_at, last_sync_status}], total}` |
| `GET /{slug}` | path: slug | `{slug, name, category, description, auth_type, auth_fields, dlt_source, docs_url, api_base_url, icon, connection, streams: [{stream, display_name, primary_key, cursor_field, total_records, curated_field_count, endpoint, selection: {enabled, selected_fields, sync_mode, last_synced_at, records_synced}}]}` |
| `GET /{slug}/streams/{stream}/fields` | path: slug, stream; query: sample (int) | merged schema dict: `{integration, stream, display_name, description, primary_key, cursor_field, default_sync_mode, endpoint, source_url, edge_cases, records_sampled, total_records, field_count, discovered_count, documented_unseen_count, fields: [{name, path, type, types, fill_rate, nullable, nullable_declared, samples, is_cursor, is_id, description, format, notes, curated_type, seen_in_data, children?}], selected_fields?}` |
| `POST /{slug}/streams/{stream}/selection` | `SelectionBody {enabled, selected_fields, sync_mode}` | `{ok, connection_id, stream, enabled, selected_count}` |
| `POST /{slug}/selection` | `{streams: {stream_name: {enabled, selected_fields, sync_mode}}}` | `{ok, connection_id, streams_saved}` |
| `POST /{slug}/sync` | `{dry_run?, limit_per_stream?}` | `{ok, run_id, dry_run, streams_synced, records_total, per_stream: [{stream, records, selected_fields, projected_keys?, dropped_keys?}], note}` |
| `GET /{slug}/sync/status` | path: slug | `{runs: [{id, status, records_total, started_at, finished_at, dry_run}], connection: {id, status, last_sync_at}}` |

**DB writes:**
- `connections` — INSERT on first selection save (status `configured`)
- `connection_streams` — UPDATE-or-INSERT on every selection save; cursor advance on live sync
- `sync_runs` — INSERT on every sync call

---

## The moat

**Grounded schema from real data, not docs alone.** The field tree served by `GET .../fields` is built by `schema.merged_schema` which runs discovery on actual stored payloads first, then annotates with curated metadata. Fields that are documented but never seen in real data are flagged `seen_in_data: false` (DOC badge in the UI). This prevents the frontend from offering field selections that would silently produce empty columns — a common failure mode in static schema tools.

**No N+1 queries in the catalog.** The catalog endpoint issues exactly four SQL queries and then merges in Python — one for the integration catalog, one for raw counts grouped by integration, one for connection state, one for stream counts. This scales to 18 (or 180) integrations without performance degradation.

**Dry-run-first safety model.** The sync endpoint defaults to `dry_run: True`. A dry run projects stored records through the user's field selection and reports exactly which keys survive and how many are dropped — without writing a single byte of new data. Users see the outcome of their selection before committing to a live API sync. The fallback inline summary guarantees this preview always works even if the engine module has an error, meaning the UI is never broken during development.

**Auto-create with no ceremony.** A connection row is created automatically on first field-selection save — users do not have to hit a separate "connect" endpoint before configuring fields. This eliminates a class of UI errors where the frontend tries to save a selection for a not-yet-created connection.

**Auditable sync history.** Every sync call — including dry runs — writes a row to `sync_runs` with status, record count, start/finish timestamps, and the dry_run flag. The status endpoint exposes the last 10. Product managers can see exactly when data was last synced, how many records were touched, and whether any run was a dry run.

**Projection preserves identity fields.** The always-keep mechanism (`primary_key` + `cursor_field` extracted from `integration_streams.meta`) ensures that even if a user deselects the primary key or cursor fields, projection always keeps them. This protects incremental sync (cursor advance) and dedup (external_id keying in the brain pipeline) from being accidentally broken by field selection.

**Engine isolation.** The sync route imports `engine` lazily inside the try block. If the engine import fails (e.g. a missing dependency during early build), the route falls back to the inline summary and logs the error — the API never returns a 500. This is a deliberate trade-off: the inline fallback is less complete than the engine path but always safe.

---

## Website angle

- **"Connect your 18 tools in minutes — see exactly which fields matter."** The field-selection UI (powered by `GET .../fields`) surfaces a recursive, grounded field tree from your real stored data, not a static schema doc. Every field shows its actual fill rate from your payloads and is pre-annotated with curated descriptions — so the fields you select are the fields that actually exist in your data.

- **"Dry-run before you commit."** The sync API defaults to a safe dry run that shows projected key counts and dropped fields for every stream, with an auditable history of every run. No surprise data loss from field deselection — you see the outcome before anything is written.

- **"One API, 18 integrations, zero boilerplate."** All catalog metadata, connection state, stream summaries, field trees, selection persistence, and sync history are served through a clean seven-endpoint surface that the frontend renders into a premium Airbyte-style UI — with a single `register(app, q, cmd)` call wiring it into the FastAPI server.
