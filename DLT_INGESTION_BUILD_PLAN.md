# Atmos V2 — dlt Ingestion Tool: Build Plan

Companion to `DLT_INGESTION_RESEARCH.md` (the grounded per-integration specs). This is the
*how we build it* plan. Nothing here touches `brain/`.

---

## 0. Locked constraints & decisions

- **Never touch `brain/` logic.** Ingestion only *writes* `integration_raw` (+ `sync_runs`,
  `sync_run_streams`, `connection_streams` cursors). Brain consumes it. They meet only at tables.
- **Dry-run during build.** No live external API calls from Claude. Verified against the 3,555
  existing seed rows + import/config validation. The user triggers the first live sync.
- **Frontend = fully bespoke per integration** — each integration its OWN component file
  (isolated → parallel agents never collide), built on shared primitives. PLUS a **global
  control panel** (sync-all, bulk config). PLUS **relocate + redesign** the brain "Watch one
  record flow" walkthrough + "Sources" strip (move down; connect/sync becomes primary).
- **Sync semantics:** incremental cursor (`dlt.sources.incremental`) + `write_disposition="merge"`
  on `primary_key` → re-sync fetches only new/changed; updated records replace in place (same
  `external_id`), never appended. Cursor mirrored to `connection_streams.last_cursor_value`.

### Engine-level open questions — RESOLVED (firm calls)
1. **POST-body incremental** (intercom search, datadog logs, teams chat): do NOT rely on dlt
   declarative body-cursor. Use hand-written `@dlt.resource` for those streams. *(safe default)*
2. **Cursor authority:** `connection_streams.last_cursor_value` (DB) is authoritative — it seeds
   each run's `initial_value`. dlt's own state is a within-run optimization only.
3. **`content_hash`:** match the EXISTING format (seed rows show 16-hex = **XXH3-64**, not SHA-256
   — the research doc's SHA-256 was wrong). Compute XXH3 of the canonical (sorted-key) payload,
   verifying byte-for-byte against `brain/stage1_exact.py` + `brain/normalize.py` in Phase 1.
4. **Backfill vs incremental:** the engine supports an explicit `mode ∈ {backfill, incremental}`.
   Window-export (amplitude/mixpanel) + client-side-only streams use bounded windows +
   `ingest_batch_id` on backfill; steady-state is incremental.
5. **`pipeline_status` handshake:** ingestion sets `pipeline_status="raw"` ONLY on genuinely new
   rows OR when `content_hash` changed (a real update → brain should reprocess). On an UPSERT of
   an unchanged `external_id`, **preserve** the existing status (never reset a brain-processed row).
6. **Scheduling:** a lightweight server-side scheduler (`ingest/scheduler.py`) honors
   `connections.schedule` (`manual` | `every:<interval>`), spawning the same detached sync the
   manual button uses. Powers the auto-sync dropdown. (Stays no-op under dry-run.)

### Source-strategy refinement (recommended)
The research found the **verified dlt sources are incomplete** (GitHub verified omits
commits/comments/releases; Notion verified too weak; Stripe's `stripe_analytics` omits charges;
Jira/Sentry need gap-fillers). A verified+rest_api *hybrid* is therefore MORE code, not less.
**Recommendation: use dlt's declarative `rest_api` source for all 14 REST integrations**
(with hand-written `@dlt.resource` shims for the awkward streams) **+ fully-custom for the 4**
(amplitude, mixpanel, figma, linear). One uniform pattern, full control over streams + the
envelope, no `dlt init` scaffolding dumped into the repo. *(Override available: use the verified
packages for the clean ones — zendesk especially — if you prefer.)*

---

## 1. Backend — new `ingest/` package (sibling of `brain/`, never imports it)

| File | Role |
|---|---|
| `ingest/arcade_io.py` | ArcadeDB HTTP client for control-plane tables + `integration_raw` writes (mirrors `brain/arcade.py` pooled pattern; separate so ingestion never imports brain) |
| `ingest/envelope.py` | Per-record `external_id` / `cursor_value` / `content_hash` derivation + the per-stream override table (the §4 PK/cursor rules: `$insert_id`, `eventID`, `tag_name`, `sha`, `version.createdAt`, `$distinct_id`, compound keys…) |
| `ingest/auth.py` | `auth_config` → dlt auth per `auth_type` (pat/api_key/basic_token/api_secret_key/api_app_key/service_account-JWT/oauth2); two-header datadog; non-Bearer linear; region/base-URL from `api_base_url_options` + `connections.region` |
| `ingest/paginators.py` | Reusable non-standard paginators: POST-body cursor, gdrive two-token changes, Sentry Link-header, Slack `next_cursor`, GraphQL Relay |
| `ingest/destination.py` | The custom `@dlt.destination` `arcade_integration_raw` — populates the envelope (§2 of research) + idempotent UPSERT keyed `(connection_id, stream, external_id)` |
| `ingest/registry.py` | `slug → source builder` dispatch (rest_api / custom); region + stream selection |
| `ingest/engine.py` | `sync_connection(connection_id, trigger, mode)` — reads control plane → builds source → runs per-connection `dlt.pipeline` through the destination → writes `sync_runs`/`sync_run_streams` + mirrors cursors. Supports `--dry-run`. |
| `ingest/run_sync.py` | Detached CLI entry (`python3 -m ingest.run_sync <connection_id>`), the ingestion analogue of `brain/run_all.py` |
| `ingest/scheduler.py` | Honors `connections.schedule`; spawns due syncs |
| `ingest/sources/rest_api/<slug>.py` | ×14 — one declarative `rest_api_source` builder per REST integration (+ inline custom shims) |
| `ingest/sources/custom/<slug>.py` | ×4 — amplitude, mixpanel, figma, linear |

### Backend API (in `server.py`, NOT under `brain/` — mirrors the `/api/brain/*` spawn pattern)
- `GET  /api/integrations/catalog` — `integrations` + `integration_streams` for the connect UI.
- `GET  /api/connections` — list + last_sync status + per-stream state.
- `POST /api/connections` — create/update a connection (auth_config, region) + seed `connection_streams`.
- `PATCH /api/connections/{id}/streams` — toggle `enabled` / `sync_mode` / `filters` / `field_map`.
- `POST /api/connections/{id}/sync` — spawn detached `ingest.run_sync` (like `/api/brain/run`).
- `POST /api/connections/sync-all` — fan-out spawn across all active connections (the "Sync all" button).
- `GET  /api/connections/{id}/sync/status` — latest `sync_runs` + `sync_run_streams` (live poll).
- `GET  /api/connections/{id}/activity` — `sync_runs` history for the activity graph.
- `PUT  /api/connections/{id}/schedule` — set auto-sync interval.

---

## 2. Frontend

### 2a. Section restructure (relocate + redesign)
`IntegrationsPage.js` becomes a router/shell for the Integrations section with sub-views. The
current **brain walkthrough** + **Sources strip** move into a redesigned "Pipeline" sub-view
**below** the new primary connect/sync surface (existing run-brain controls preserved).

### 2b. Shared primitives (built once, before the 18 panels)
- `lib/ingestApi.js` — client for all the endpoints above.
- `hooks/useSyncStatus.js` — poll `/sync/status` (mirrors the existing brain poll-loop pattern).
- `components/integrations/shared/` — `ActivityGraph.js` (sync history sparkline/bars),
  `ConnectForm.js` (renders `auth_fields` from the catalog), `StreamToggles.js` (per-stream
  enable + sync-mode + cursor display), `SyncControls.js` (Sync button + status),
  `AutoSyncDropdown.js` (interval picker → schedule), `StatusPill.js`.
- `components/integrations/ControlPanel.js` — the **global control panel**: all 18 at a glance,
  **Sync all**, bulk auto-sync config, aggregate activity graph.

### 2c. Bespoke per-integration panels (the fan-out)
- `components/integrations/panels/<slug>.js` ×18 — each owns its integration's full experience:
  connect (its real `auth_fields`), its streams (real names/cursors/edge-case hints from research),
  its activity graph, sync + auto-sync controls, and integration-specific UI (e.g. Amplitude's
  date-window backfill, Figma's team/project picker, Linear's GraphQL note, region selectors).
  One file each → isolated → parallel-agent-safe.

---

## 3. Verification (dry-run — no live API calls)
1. **Import + config validation:** every `ingest/` module + all 18 source builders import cleanly;
   each `rest_api_source` config is structurally valid; `auth.py` builds the right object per type.
2. **Envelope replay against seed data:** for each of the 3,555 existing `integration_raw` rows,
   re-derive `external_id`/`cursor_value`/`content_hash` from the stored `payload` and confirm they
   match (or correctly *fix* the known seed bugs: Sentry/Mixpanel null ids, Confluence cursor object).
3. **Engine dry-run:** `sync_connection(..., dry_run=True)` builds sources, resolves cursors, prints
   the plan + the would-write envelope for a sample, writes NOTHING.
4. **Frontend:** dev-server + preview tools — render the control panel + a few bespoke panels,
   confirm catalog/streams load, screenshot.

---

## 4. Phased execution (collision-free: interfaces first, then isolated fan-out)

| Phase | What | Parallelism |
|---|---|---|
| **P1** | Backend scaffolding (`arcade_io, envelope, auth, paginators, destination, registry, engine, run_sync, scheduler`) + envelope-replay verification. **Defines the source interface.** | I build (coherent, sequential) |
| **P2** | **18 source builders** — one isolated file each, grounded in its research spec, against the P1 interface | **18 parallel agents** |
| **P3** | Backend endpoints in `server.py` + wire scheduler | I build |
| **P4** | Frontend scaffolding: `ingestApi`, section restructure (relocate walkthrough), shared primitives, control-panel shell | I build (coherent) |
| **P5** | **18 bespoke integration panels** — one isolated file each, against P4 primitives + research | **18 parallel agents** |
| **P6** | Integrate, dry-run verify, screenshot, fix | I build + verify |

Matches your "18 + 18" framing (sources + panels); the shared scaffolding I build first so the
fan-out agents have a stable contract and never edit the same file. Total new files ≈ 45.

---

## 5. How this avoids a mess
- **Interfaces before fan-out** (P1 before P2, P4 before P5) — agents code against a fixed contract.
- **One file per agent** — zero shared-file contention in the parallel phases.
- **One uniform source pattern** (rest_api + custom) instead of verified/rest_api/custom hybrids.
- **Nothing under `brain/`**; ingestion and reasoning meet only at `integration_raw`.
- **Dry-run + seed-replay verification** — correctness proven without touching real APIs.
