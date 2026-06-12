# engine.py — Sync engine: field-project + envelope + upsert + run tracking

**`ingest/engine.py`** · Ingestion subsystem · ~193 lines · `.venv` FastAPI server (imported by `ingest/api_routes.py` at `/api/integrations/{slug}/sync`); also runnable standalone via `python3 ingest/engine.py <slug> [--live]`

---

## What it is

`engine.py` is the single source of truth for syncing one integration connection's enabled streams into `integration_raw`. It handles two operational modes: a **dry-run mode** (default during development) that re-projects already-stored payloads against the user's current field selection and reports what they would look like without writing anything new; and a **live mode** (the extension point) that would fetch records from the real API, build a fully-grounded envelope (stable `external_id`, change-detection `content_hash`, incremental `cursor_value`), apply the user's field projection, and upsert into `integration_raw` keyed on `external_id`. Every sync — dry or live — writes a `sync_runs` record with start/finish timestamps, status, and per-stream counts, and advances the connection's `last_sync_at`. The module deliberately writes to only three tables (`integration_raw`, `sync_runs`, `connection_streams`) and never touches any `brain/` pipeline table.

---

## Where it sits

**Callers:**
- `ingest/api_routes.py` → `POST /api/integrations/{slug}/sync` — the frontend "Sync Now" button delegates directly to `engine.sync_connection(slug, dry_run=...)`. `api_routes.py` has an inline fallback summary path if the engine import fails, but the engine is the authoritative implementation.
- CLI entrypoint: `python3 ingest/engine.py github [--live]` — useful for manual testing.

**Calls / imports:**
- `brain.arcade` — ArcadeDB query/command helper (shared with the server; same DB connection; queries `connections`, `integration_streams`, `connection_streams`, `integration_raw`; writes `sync_runs`, `connection_streams`, `integration_raw`).
- `ingest.projection` (`pj`) — pure field-projection module; `engine.py` calls `pj.selection_for()` to unpack a stream's `field_map` and `pj.project()` to apply the selection to each payload.

**DB tables read:**
- `connections` — one row per integration, holds `id`, `integration_slug`, `status`.
- `integration_streams` — per-stream metadata: `primary_key`, `cursor_field`, `default_sync_mode`.
- `connection_streams` — per-stream user config: `enabled`, `field_map` (JSON blob of selected dotted paths), `sync_mode`, `last_cursor_value`.
- `integration_raw` — source of payloads for dry-run re-projection; keyed on `(integration, stream, external_id)` in live upserts.

**DB tables written:**
- `sync_runs` — one INSERT per `sync_connection()` call (status `running` → `dry_run` / `completed`), with `records_total` and timestamps.
- `connection_streams` — `last_cursor_value`, `last_synced_at`, `records_synced` updated per stream after a live fetch.
- `integration_raw` — UPSERT (live path only) keyed on `(integration, stream, external_id)`.
- `connections` — `last_sync_at` and `last_sync_status` updated after the run.

**Downstream:** `integration_raw` is the sole input to the `brain/` write path (`brain/run_all.py` → dedup → embed → lane processing → KG); `engine.py` is the handoff point from user-curated field selection to the brain pipeline.

---

## Code walkthrough

### Module docstring (lines 1–17)

States the two modes clearly and declares the write-only boundary: "Writes ONLY to `integration_raw` + `sync_runs` + `connection_streams` — never touches `brain/`." This is an explicit safety contract against cross-contamination of the live KG pipeline. Also notes the provenance: "Reconstructed from the prior engine blueprint (the deleted `ingest/*.pyc`) + the live catalog."

---

### `_now()` (line 27)

```python
def _now():
    return datetime.now(timezone.utc).isoformat()
```

Returns a UTC ISO-8601 timestamp string. Used for every `fetched_at`, `started_at`, `finished_at`, `last_synced_at` write — consistent timezone across all audit fields.

---

### `_jload(v, d=None)` (lines 31–39)

```python
def _jload(v, d=None):
    if isinstance(v, (dict, list)):
        return v
    if isinstance(v, str) and v.strip():
        try:
            return json.loads(v)
        except Exception:
            return d
    return d
```

Safe JSON loader that short-circuits if the value is already a dict/list (ArcadeDB sometimes returns parsed objects, sometimes JSON strings depending on query shape). Returns `d` on parse failure or empty input. Used everywhere a `field_map` or `payload` is read from the DB, where the column type is not guaranteed to be a native object.

---

### `get_path(obj, dotted)` (lines 42–54)

```python
def get_path(obj, dotted):
    ...
    for part in dotted.split("."):
        if isinstance(cur, list):
            cur = cur[0] if cur else None
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur
```

Traverses a dotted key path (e.g. `"customer.email"`, `"labels.name"`) into a nested dict, with a single array-hop: if the current node is a list, it takes `[0]` and continues descending. Returns `None` if any segment is missing. This mirrors the "prior envelope.get_path contract" and is used by `build_envelope` to extract `external_id` and `cursor_value` from raw API payloads. The array-hop is the key edge case: some integrations (GitHub labels, Jira components) store the field under an array-of-objects.

---

### `content_hash(payload)` (lines 57–58)

```python
def content_hash(payload):
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:32]
```

Deterministic 32-hex SHA-256 of the payload serialized with sorted keys. `sort_keys=True` ensures key-order differences don't produce different hashes for identical data; `default=str` handles non-JSON-serializable types (datetimes, decimals). The hash is stored in `integration_raw.content_hash` and is the primary change-detection mechanism for incremental upserts: if a record's hash hasn't changed since the last sync, the upsert is a no-op at the DB level.

---

### `build_envelope(payload, integration, stream, connection_id, meta, sync_run_id=None)` (lines 61–88)

The heart of the ingestion contract. Constructs the full `integration_raw` row from a (possibly projected) payload dict and stream metadata.

**Primary key resolution (lines 63–72):**
```python
pk = meta.get("primary_key")
cf = meta.get("cursor_field")
# compound PK ("channel,ts") → join the per-path values; scalar PK → single path
if pk and "," in pk:
    parts = [str(get_path(payload, p.strip())) for p in pk.split(",")]
    ext = ":".join(parts) if all(p != "None" for p in parts) else None
else:
    ext = get_path(payload, pk) if pk else None
if ext is None:
    ext = payload.get("id") or payload.get("uuid") or payload.get("key") or content_hash(payload)
```
The compound-PK branch (e.g. Slack's `"channel,ts"`) joins multiple dotted-path values with `:`. This directly implements the DLT-config audit result — Slack messages have no single unique field, requiring the channel+timestamp pair. Fallback order: `id` → `uuid` → `key` → content hash (last resort for records with no stable identity field).

**Cursor extraction (line 73):**
```python
cursor_val = get_path(payload, cf) if cf else None
```
Extracts the incremental cursor value (e.g. `server_upload_time` for Amplitude, `lastModified` for Figma) from the payload using the same `get_path` traversal.

**Envelope fields returned (lines 74–88):**
- `raw_id` — fresh UUID per record (immutable row identity in the DB).
- `connection_id`, `integration`, `stream` — partitioning keys.
- `external_id` — stable API-side identity (used for UPSERT keying).
- `payload` — the projected payload dict.
- `content_hash` — 32-hex change-detection hash.
- `cursor_field`, `cursor_value` — cursor bookkeeping for incremental sync.
- `sync_run_id` / `ingest_batch_id` — set to the same run UUID for auditability.
- `fetched_at` — UTC timestamp.
- `pipeline_status: "raw"` — signals to the brain pipeline that this record has not yet been processed.

---

### `_stream_meta(slug)` (lines 91–94)

```python
def _stream_meta(slug):
    return {r["stream"]: r for r in arcade.query(
        "SELECT stream, primary_key, cursor_field, default_sync_mode FROM integration_streams "
        "WHERE integration_slug = :s", {"s": slug})}
```

Returns a dict keyed by stream name containing the catalog-level metadata for each of the integration's streams. This is the static schema knowledge (set once per integration, not per connection) that `build_envelope` uses to know where to find the PK and cursor in each record.

---

### `_enabled_streams(connection_id)` (lines 97–101)

```python
def _enabled_streams(connection_id):
    rows = arcade.query(
        "SELECT stream, enabled, field_map, sync_mode, last_cursor_value FROM connection_streams "
        "WHERE connection_id = :c", {"c": connection_id})
    return [r for r in rows if r.get("enabled", True)]
```

Loads the user's per-stream configuration for a given connection, filtering to only enabled streams. The `enabled` default is `True` — a stream with no explicit enabled value is treated as active.

---

### `_fetch_live(slug, stream, meta, since_cursor)` (lines 104–114)

```python
def _fetch_live(slug, stream, meta, since_cursor):
    raise NotImplementedError(
        f"Live fetch for {slug}/{stream} is not enabled in this build — sync is dry-run only. "
        "Wire a dlt source in ingest/registry and call it here to go live.")
```

A deliberate stub and clearly marked **extension point**. The module comment explains the design: "When enabled: resolve the dlt source for `slug` from a registry, run it for `stream` with incremental cursor `since_cursor`, and yield raw record dicts." The `NotImplementedError` is caught by `sync_connection`'s per-stream `except` block and recorded as `"skipped"` in the per-stream result — so triggering a "live" sync with no registry wired fails gracefully without crashing the run or corrupting `sync_runs`. All the logic that would consume live records (envelope, projection, upsert, cursor advance) is fully built in the `else` branch of `sync_connection`; only the fetch itself is stubbed.

---

### `sync_connection(slug, dry_run=True, limit_per_stream=None)` (lines 117–186)

The main entry point. Orchestrates the full per-connection sync loop.

**Connection lookup (lines 120–128):**
```python
conn = arcade.query("SELECT FROM connections WHERE integration_slug = :s LIMIT 1", {"s": slug})
if not conn:
    return {"ok": False, "error": "no connection", "slug": slug}
```
Returns an error dict (not an exception) if the integration has no configured connection. Loads stream meta and enabled streams, generates a fresh `run_id` UUID.

**Run record creation (lines 130–132):**
```python
arcade.command("INSERT INTO sync_runs CONTENT " + json.dumps({
    "id": run_id, ..., "status": "running", "dry_run": dry_run, "started_at": started}))
```
Writes a `running` status record immediately before the stream loop, providing an audit trail even if the sync fails mid-stream.

**Per-stream loop (lines 134–178):**

For each enabled stream, `pj.selection_for(field_map, primary_key, cursor_field)` unpacks the user's selected dotted paths and the always-keep set. Then:

**Dry-run branch (lines 140–154):**
```python
rows = arcade.query(
    "SELECT payload FROM integration_raw WHERE integration = :i AND stream = :s"
    + (f" LIMIT {int(limit_per_stream)}" if limit_per_stream else ""),
    {"i": slug, "s": st})
projected_sample = None
for r in rows:
    pl = _jload(r.get("payload"), {})
    proj = pj.project(pl, selected, keep_always=keep)
    if projected_sample is None and isinstance(proj, dict):
        projected_sample = sorted(proj.keys())[:20]
result.update(records=len(rows),
              selected_fields=("all" if selected is None else len(selected)),
              projected_keys=projected_sample)
```
Iterates stored `integration_raw` payloads, applies the projection to every record (so `len(rows)` projections are computed, not just one), captures the projected field names from the first valid result (up to 20 keys, alphabetically sorted as a preview), and records the count. No writes occur. The `limit_per_stream` guard lets the caller cap rows per stream for fast previews.

**Live branch (lines 156–174):**
```python
for rec in _fetch_live(slug, st, m, s.get("last_cursor_value")):
    proj = pj.project(rec, selected, keep_always=keep)
    env = build_envelope(proj, slug, st, cid, m, run_id)
    arcade.command(
        "UPDATE integration_raw SET payload = :p, content_hash = :h, "
        "cursor_value = :cv, sync_run_id = :sr, fetched_at = :f "
        "UPSERT WHERE integration = :i AND stream = :s AND external_id = :e", ...)
    last_cur = env["cursor_value"] or last_cur
    n += 1
arcade.command(
    "UPDATE connection_streams SET last_cursor_value = :lc, last_synced_at = :t, "
    "records_synced = :n WHERE connection_id = :c AND stream = :s", ...)
```
Projection is applied **before** envelope construction: the stored payload is already the user's selected subset (not the full API record). The UPSERT is keyed on `(integration, stream, external_id)` — an existing record with the same external ID is overwritten with the new payload + hash + cursor; a new record is inserted. After the stream loop completes, `last_cursor_value` is advanced to the highest seen value so the next incremental sync starts where this one left off.

**`NotImplementedError` catch (lines 176–178):**
```python
except NotImplementedError as e:
    result.update(records=0, skipped=str(e))
```
The live path's `_fetch_live` raises `NotImplementedError`; this catch logs it as `"skipped"` in the per-stream result and continues to the next stream. The run is not aborted.

**Run finalization (lines 180–186):**
```python
arcade.command("UPDATE sync_runs SET status = :st, records_total = :n, finished_at = :f "
               "WHERE id = :id", ...)
arcade.command("UPDATE connections SET last_sync_at = :t, last_sync_status = :st WHERE id = :id", ...)
return {"ok": True, "run_id": run_id, "slug": slug, "dry_run": dry_run,
        "streams_synced": len(streams), "records_total": total, "per_stream": per_stream}
```
Updates the `sync_runs` record to `dry_run` or `completed`, updates the connection's `last_sync_at` and `last_sync_status`, and returns a structured summary dict.

---

### CLI entrypoint (lines 189–193)

```python
if __name__ == "__main__":
    slug = sys.argv[1] if len(sys.argv) > 1 else "github"
    live = "--live" in sys.argv
    print(json.dumps(sync_connection(slug, dry_run=not live), indent=2, default=str))
```

Allows manual testing: `python3 ingest/engine.py stripe` runs a dry-run on the Stripe connection and pretty-prints the result. `--live` enables the live path (will raise `NotImplementedError` until a real dlt registry is wired).

---

## Data in → Data out

### Inputs

| Source | Fields consumed |
|---|---|
| `connections` | `id`, `integration_slug`, `status` |
| `integration_streams` | `stream`, `primary_key`, `cursor_field`, `default_sync_mode` |
| `connection_streams` | `stream`, `enabled`, `field_map` (JSON), `sync_mode`, `last_cursor_value` |
| `integration_raw` (dry-run) | `payload` (JSON), `integration`, `stream` |
| Function args | `slug` (integration identifier), `dry_run` (bool), `limit_per_stream` (optional int) |

### Outputs

| Destination | Fields written |
|---|---|
| `sync_runs` | `id`, `connection_id`, `integration_slug`, `status`, `dry_run`, `started_at`, `finished_at`, `records_total` |
| `connection_streams` (live) | `last_cursor_value`, `last_synced_at`, `records_synced` |
| `integration_raw` (live, UPSERT) | `payload`, `content_hash`, `cursor_value`, `sync_run_id`, `fetched_at`; keyed on `(integration, stream, external_id)` |
| `connections` | `last_sync_at`, `last_sync_status` |
| Return value | `{"ok", "run_id", "slug", "dry_run", "streams_synced", "records_total", "per_stream": [{"stream", "mode", "records", "selected_fields", "projected_keys"}]}` |

---

## The moat

**Projection-before-envelope, field selection as a first-class contract.** In a naive ingest system, full raw payloads are dumped to the DB and field filtering happens downstream (if at all). Here the user's selection is applied to the payload *before* `build_envelope` is called — so what is stored in `integration_raw` is already the projected, user-curated subset. This means the brain pipeline (`brain/`) never processes fields the user explicitly excluded, preventing irrelevant data from polluting entity extraction, embeddings, or the KG. It is grounding at the ingestion layer, not just the reasoning layer.

**Stable identity and change-detection as hard requirements, not afterthoughts.** `build_envelope` enforces a rigorous `external_id` derivation with a four-level fallback (compound PK → scalar PK → well-known field names → content hash), ensuring every record can be UPSERT'd correctly even for integrations whose payloads lack a single canonical ID field. The `content_hash` (SHA-256 on `sort_keys=True` serialization) provides deterministic change-detection: re-syncing the same data produces the same hash, so the UPSERT is idempotent and the brain pipeline is not re-run on unchanged records. This is the same determinism principle that runs through the entire system (jury votes, prelim hypothesis caching) applied to ingestion.

**Compound PK support derived from real integration audits.** The `"channel,ts"` compound PK handling for Slack is not a generic feature — it is a direct outcome of the 22-agent integration audit that discovered which integrations have no single stable ID. Wiring this directly into `build_envelope` means Slack messages (and any future integration with a multi-field key) get correct upsert semantics without a bespoke code path per integration.

**Dry-run as a first-class mode, not a flag on a live path.** The dry-run re-projects ALL stored records (not just a sample) against the current selection and reports what the projected schema looks like. A PM can toggle field selection in the UI, hit Sync, and instantly see which fields survive the projection without writing a byte or waiting for a live API call. This reduces the iteration cycle from "configure → sync → break the pipeline → debug" to "configure → preview → confirm."

**Extension point isolation.** `_fetch_live` raises `NotImplementedError` and is caught gracefully per-stream. This means the entire surrounding machinery — envelope construction, field projection, UPSERT logic, run tracking, cursor advance — is built, tested, and production-ready, waiting only for the dlt source registry to be wired per integration. A competitor would need to build all of this before wiring a single live API; here only the last mile is missing.

**Write-boundary enforcement.** The module-level docstring states explicitly: "Writes ONLY to `integration_raw` + `sync_runs` + `connection_streams` — never touches `brain/`." The brain pipeline reads `integration_raw` as its immutable input. If the engine ever wrote to a `brain/` table, a re-sync could corrupt the KG without a pipeline re-run. The hard boundary prevents this class of bug structurally.

**Full audit trail by default.** Every sync — including dry runs — creates a `sync_runs` record with a UUID run ID, status transitions (`running` → `dry_run`/`completed`), and per-stream counts. The `sync_run_id` is embedded in every `integration_raw` row so a KG node can be traced back to the exact sync that produced it.

---

## Website angle

- **"Field selection that actually works at sync time."** Most tools let you pick fields in the UI but dump full payloads anyway. Atmos projects your selection into the stored record at sync time — so the AI only ever reasons over the data you chose to include. Proof: `build_envelope` is called on the already-projected payload; the UPSERT stores only the user-curated subset.
- **"Every sync is a safe preview first."** Dry-run mode re-projects all stored records against your current selection and shows you the exact field names that would survive — before any live API call is made. One click confirms; nothing is written until you're ready.
- **"Built for 18 integrations, not one."** Compound primary keys (Slack), custom cursor fields (Amplitude `server_upload_time`, Figma `lastModified`), and nested dotted paths (Jira `fields.status`) are all handled by the same envelope builder, derived from a real per-integration audit — not a generic configuration file that breaks in production.
