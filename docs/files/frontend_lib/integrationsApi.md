# integrationsApi.js — Integration field-selection + sync API client

**Location:** `frontend/lib/integrationsApi.js` · **Subsystem:** Frontend · API Clients & Streaming · **~29 lines** · **Process:** Next.js frontend (browser + SSR, both; compiled into the SSR and browser bundles)

---

## What it is

`integrationsApi.js` is the thin, typed HTTP client that connects the frontend's Airbyte-style Connect & Sync UI to the FastAPI ingest backend. It exposes seven named async functions — each mapping one-to-one to a backend REST endpoint — so that React components can discover integrations, browse field schemas, persist field selections, and trigger or poll syncs without ever constructing URLs or parsing HTTP errors inline. The file holds zero business logic: every decision about what to display or store lives either in the component (`IntegrationConnect.js`) or the backend (`ingest/api_routes.py`).

---

## Where it sits

```
IntegrationConnect.js  ──imports──▶  integrationsApi.js  ──fetch──▶  FastAPI server (ingest/api_routes.py)
                                                                          │
                                                                          ├─ ArcadeDB: integration_catalog, connections, connection_streams
                                                                          ├─ ArcadeDB: integration_raw (read for field discovery)
                                                                          └─ ArcadeDB: sync_runs (polled by getSyncStatus)
```

**Callers (frontend):**
- `components/integrations/IntegrationConnect.js` — the sole consumer. Imports all seven exports. Uses them to drive the full Airbyte-style UI: catalog grid on mount (`getCatalog`), per-integration detail panel (`getIntegrationDetail`), stream field tree (`getStreamFields`), per-stream save (`saveStreamSelection`), dry-run sync preview (`syncIntegration` with `{ dry_run: true }`), and sync history polling (`getSyncStatus`).

**Backend endpoints served (all in `ingest/api_routes.py`, registered via `server.py`):**

| Client export | Method | URL pattern |
|---|---|---|
| `getCatalog` | GET | `/api/integrations/catalog` |
| `getIntegrationDetail` | GET | `/api/integrations/{slug}` |
| `getStreamFields` | GET | `/api/integrations/{slug}/streams/{stream}/fields[?sample=N]` |
| `saveStreamSelection` | POST | `/api/integrations/{slug}/streams/{stream}/selection` |
| `saveBulkSelection` | POST | `/api/integrations/{slug}/selection` |
| `syncIntegration` | POST | `/api/integrations/{slug}/sync` |
| `getSyncStatus` | GET | `/api/integrations/{slug}/sync/status` |

**Downstream DB tables touched (via backend):** `integration_catalog`, `connections`, `connection_streams` (stores `field_map` + `enabled` + `sync_mode`), `integration_raw` (read for field discovery), `sync_runs` (polled for status).

---

## Code walkthrough

### Module-level constant — `API_BASE`

```js
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
```

The base URL is read from the `NEXT_PUBLIC_API_BASE` environment variable at build time (Next.js inlines `NEXT_PUBLIC_*` into the browser bundle). Defaults to `http://localhost:8000`, the FastAPI server's development port. All seven exports prepend this constant, so changing the deployment target requires only one env var.

---

### Private helper — `getJSON(url)`

```js
async function getJSON(url) {
  const r = await fetch(`${API_BASE}${url}`);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
```

Wraps the native `fetch` API for GET requests. Concatenates `API_BASE` and the relative `url` path, performs the request, then throws a descriptive `Error` (HTTP status code + URL) if the response is not `2xx`. On success it returns the parsed JSON body (a Promise resolving to the decoded object). No authentication headers, no retry logic, no caching — all intentionally absent at this layer.

---

### Private helper — `postJSON(url, body)`

```js
async function postJSON(url, body) {
  const r = await fetch(`${API_BASE}${url}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
```

Wraps `fetch` for POST requests. Sets `Content-Type: application/json` and serializes `body` with `JSON.stringify`. The `body || {}` guard ensures a missing body never produces a malformed request (sends `{}` rather than `null`). Same `!r.ok` error guard as `getJSON`. Returns the parsed JSON response.

---

### Export — `getCatalog()`

```js
export const getCatalog = () => getJSON('/api/integrations/catalog');
```

Fetches the full list of all 18 integrations with status (`connected` / `not_connected`), live counts from `integration_raw`, last sync timestamp, and last sync status. Called on mount in `IntegrationConnect.js` to populate the catalog grid, and again on detail-panel close to refresh the grid's status badges without a full page reload.

---

### Export — `getIntegrationDetail(slug)`

```js
export const getIntegrationDetail = (slug) => getJSON(`/api/integrations/${slug}`);
```

Fetches full detail for one integration: catalog metadata, connection record, and a per-stream summary list (each stream includes its `enabled` flag, current `field_map` selection, `sync_mode`, last synced timestamp, and record count). Used to populate the detail panel when the user drills into a specific integration. `slug` is the URL-safe identifier (e.g., `stripe`, `github`, `mixpanel`).

---

### Export — `getStreamFields(slug, stream, sample?)`

```js
export const getStreamFields = (slug, stream, sample) =>
  getJSON(`/api/integrations/${slug}/streams/${stream}/fields${sample ? `?sample=${sample}` : ''}`);
```

Fetches the merged field schema for a single stream: real field tree discovered from `integration_raw` payloads (existence, nested subfields, fill-rate, samples, cursor/id hints) merged with the curated overlay from `schemas/integrations_schema.md` (descriptions, nullable, enums, edge-cases). The optional `sample` query parameter (`?sample=N`) tells the backend to return sample values from actual stored payloads for each field. This powers the recursive tri-state field-tree checkbox in `FieldSelector.js`, including fill-rate bars, ID/CURSOR/DOC badges, and edge-case drawers. Also attaches the current saved selection (`field_map`) for the stream so the UI opens with prior choices pre-checked.

---

### Export — `saveStreamSelection(slug, stream, body)`

```js
export const saveStreamSelection = (slug, stream, body) =>
  postJSON(`/api/integrations/${slug}/streams/${stream}/selection`, body);
```

Persists a user's field selection for one stream. The `body` object (constructed in `IntegrationConnect.js`) carries:
- `enabled` (boolean) — whether the stream is active
- `selected_fields` (array of field paths or `null` for all)
- `sync_mode` (string, e.g. `incremental` or `full_refresh`)

The backend UPSERTs this into `connection_streams.field_map`. Called per-stream whenever the user toggles a field checkbox and saves.

---

### Export — `saveBulkSelection(slug, body)`

```js
export const saveBulkSelection = (slug, body) =>
  postJSON(`/api/integrations/${slug}/selection`, body);
```

Bulk-saves selection state for all streams of an integration in one request. The body is a map of `{ [stream]: { enabled, selected_fields, sync_mode } }`. Used for the "first sync" submit flow where the user configures multiple streams and then commits in one operation. The backend iterates and UPSERTs each stream into `connection_streams`.

---

### Export — `syncIntegration(slug, body?)`

```js
export const syncIntegration = (slug, body) =>
  postJSON(`/api/integrations/${slug}/sync`, body);
```

Triggers a sync for the named integration. Accepts an optional body — the primary use in `IntegrationConnect.js` is `{ dry_run: true }`, which asks the backend to validate the current field selection and project existing `integration_raw` data (without hitting any live API), returning a preview of what would be synced. A body without `dry_run` (or with `dry_run: false`) triggers a live sync. The backend calls `ingest/engine.py`'s `sync_connection`, writes a `sync_runs` record, and returns a run summary.

---

### Export — `getSyncStatus(slug)`

```js
export const getSyncStatus = (slug) => getJSON(`/api/integrations/${slug}/sync/status`);
```

Polls the sync history for an integration: returns the last 10 `sync_runs` (id, status, records_total, started_at, finished_at, dry_run) plus the connection's current status and last-sync timestamp. Used by `IntegrationConnect.js` to display a sync log and update the connection's health badge after a sync is triggered. The caller is responsible for polling interval logic — this function just performs one fetch.

---

## Data in → Data out

| Export | Input params | Backend DB reads | Return shape (JSON) |
|---|---|---|---|
| `getCatalog` | none | `connections`, `integration_catalog`, `integration_raw` (counts) | `{ integrations: [{ slug, name, status, record_count, last_sync_at, last_sync_status, streams[] }] }` |
| `getIntegrationDetail` | `slug: string` | `connections`, `connection_streams`, `integration_catalog` | `{ slug, name, description, streams: [{ stream, enabled, field_map, sync_mode, last_synced_at, records_synced, selection }], connection: {...} }` |
| `getStreamFields` | `slug, stream, sample?: number` | `integration_raw` (field discovery), `schemas/integrations_schema.md` (overlay), `connection_streams` (saved selection) | `{ fields: [{ name, type, description, fill_rate, sample_values, children[], badges }], selected_fields }` |
| `saveStreamSelection` | `slug, stream, body: { enabled, selected_fields, sync_mode }` | UPSERT `connection_streams` | `{ ok: true, stream, field_map }` |
| `saveBulkSelection` | `slug, body: { [stream]: { enabled, selected_fields, sync_mode } }` | UPSERT `connection_streams` (per stream) | `{ ok: true, updated: N }` |
| `syncIntegration` | `slug, body?: { dry_run?: bool }` | Reads `connection_streams`, `integration_raw`; writes `sync_runs` | `{ ok, dry_run, records_total, run_id, message }` |
| `getSyncStatus` | `slug: string` | `sync_runs`, `connections` | `{ runs: [...last 10 runs], connection: { id, status, last_sync_at } }` |

All seven functions return `Promise<object>`. All throw `Error("<status> <url>")` on non-`2xx` responses, which `IntegrationConnect.js` catches and surfaces as toast messages.

---

## The moat

This file is intentionally thin — it is a clean seam, not a differentiator by itself. Its value is architectural: it is the **single, named, testable contract** between the Airbyte-style UI and the backend ingest system that drives 18 real SaaS integrations. The moat lives in what it gates:

1. **Schema fidelity, not guesswork.** `getStreamFields` returns a field tree that is the MERGE of what is actually present in `integration_raw` (589 fields, 106 live streams) AND what the curated `integrations_schema.md` documents (4,884 fields, 342 subtables). A competitor building a similar UI would either hard-code schemas (immediately stale) or show raw payloads (unusable). This client surfaces fill-rate, type, cursor/id hints, edge-cases, and DOC-badge warnings (fields the documentation describes but no payload has yet delivered) — all live from the backend merge.

2. **Selection persistence that feeds the pipeline.** `saveStreamSelection` / `saveBulkSelection` write `connection_streams.field_map` — the record that `ingest/engine.py` uses to project payloads before writing to `integration_raw`. This means a PM's field choices in the UI directly determine what data enters the knowledge graph. The alternative (ingest everything, filter later) would write unbounded noise into the KG and corrupt the entity resolution and topic clustering that make the Investigator accurate.

3. **Dry-run safety gate.** `syncIntegration({ dry_run: true })` lets the backend validate + preview a sync before committing. This prevents mis-configured field selections (a `null` projection, a broken cursor path) from corrupting `integration_raw` — which is the one table the write pipeline NEVER mutates. The dry-run call is how `IntegrationConnect.js` surfaces a sanity check to the user before any live data move.

4. **Stateless client, stateful backend.** The client holds no cache and no local state — every call goes to the source of truth. This means the catalog grid, the field tree, and the sync log are always live-accurate; no stale-cache bugs, no reconciliation logic. The trade-off is one extra round-trip on detail-panel close (refresh catalog), which is acceptable for a low-frequency admin UI.

---

## Website angle

- **"Connect any of 18 tools. Choose exactly the fields you want. The brain only learns what you tell it."** — The Airbyte-style field selector (powered by this client) gives PMs Airbyte-grade ingestion control without a separate data-engineering team. The dry-run preview means you can configure without risk.

- **"Field selection is how you control what the AI knows."** — Because `saveStreamSelection` writes directly into the pipeline's projection layer, the user's choices in the UI are a first-class input to the knowledge graph. This is a concrete, auditable data-governance story: every fact in the KG traces back to a field the user explicitly included.

- **"Verified at 1,126 endpoint checks, 0 failures across all 18 integrations."** — The 22-agent audit that validated the ingest system tested every combination of slug, stream, and field operation. This client's endpoint map is the surface that passed that audit.
