# IntegrationConnect.js — Airbyte-style catalog, stream config, and field-selection shell for all 18 integrations

**Location:** `frontend/components/integrations/IntegrationConnect.js` · **Subsystem:** Frontend — Integrations Connect & Sync UI · **~255 lines** · **Process:** Next.js frontend (browser; no server-side rendering, all data fetched from `.venv` FastAPI via `lib/integrationsApi.js`)

---

## What it is

`IntegrationConnect` is the top-level React component for the "Connect & Sync" tab inside `IntegrationsPage`. It renders a two-screen flow: a catalog grid showing all 18 connected integrations with live record counts and connection status, and a detail screen where users configure which streams to ingest and drill into individual fields via the embedded `FieldSelector`. The component owns the state machine that governs which integration is open, dispatches debounced saves for every stream or field-selection change, and triggers dry-run syncs that validate stream projections before they hit the write path. It is the product entry point through which a PM decides exactly what data flows into the knowledge graph.

---

## Where it sits

**Upstream (what mounts it):**
`IntegrationsPage.js` renders `<IntegrationConnect />` when the active tab is `'connect'` (default tab on load). `IntegrationsPage` itself is mounted from `app/page.js` under the Integrations section of the main shell.

**Downstream (what it calls):**
- `./FieldSelector` — receives the merged `schema` object and the current `selected_fields` array for the active stream; emits field-path changes back via `onChange`.
- `lib/integrationsApi.js` — all network calls; proxies to the FastAPI server at `NEXT_PUBLIC_API_BASE` (default `http://localhost:8000`):

| Call | Endpoint | Purpose |
|---|---|---|
| `getCatalog()` | `GET /api/integrations/catalog` | All 18 integrations with status + raw counts |
| `getIntegrationDetail(slug)` | `GET /api/integrations/{slug}` | Streams list + connection meta + saved selection state |
| `getStreamFields(slug, stream)` | `GET /api/integrations/{slug}/streams/{stream}/fields` | Merged discovery + curated schema for the active stream |
| `saveStreamSelection(slug, stream, body)` | `POST /api/integrations/{slug}/streams/{stream}/selection` | Persist `enabled` + `selected_fields` + `sync_mode` |
| `syncIntegration(slug, {dry_run:true})` | `POST /api/integrations/{slug}/sync` | Validate projections; returns `streams_synced` + `records_total` |

**Backend behind the API:**
`ingest/api_routes.py` (`register()` plugs these routes into FastAPI in `server.py`). The catalog and stream-fields responses are built from `ingest/field_discovery.py` (589 real fields / 106 live streams discovered from `integration_raw` payloads) merged with `ingest/schema_overlay.py` (4,884 curated fields, 342 subtables from the schema doc). Selections persist into `connection_streams.field_map` in ArcadeDB.

---

## Code walkthrough

### Utility helpers (lines 10–27)

```js
const fmt = (n) => (n == null ? '—' : n.toLocaleString());
const initials = (name) => (name || '?').slice(0, 2).toUpperCase();
```

`fmt` renders a number with locale-aware thousands separators and a dash for null/undefined (used everywhere counts are shown so a missing `raw_count` never displays `0` deceptively).
`initials` produces a two-letter monogram from any integration name for the logo placeholder.

```js
function onKey(fn) {
  return (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };
}
```

Keyboard-parity helper: every `div` that acts as a button gets `onKeyDown={onKey(...)}` so the entire UI is keyboard-navigable without a separate ARIA widget implementation.

---

### `StatusPill` (lines 13–17)

A tiny display component that maps raw connection status strings (`'active'`, `'connected'`, `'configured'`, `'not_connected'`) to human-readable labels and CSS modifier classes:
- `ig-pill--active` / `ig-pill--connected` → green dot
- `ig-pill--configured` → amber dot
- `ig-pill--not_connected` → muted grey dot

The CSS pseudo-element `::before` renders the colored dot; the class suffix drives both dot color and background tint. Unrecognised status strings fall through to the raw value, preventing silent blank badges.

---

### `Toast` (lines 19–23)

A fixed-bottom notification bar. Renders `null` when `msg` is falsy. Two variants: `ig-toast--ok` (green) and `ig-toast--err` (red) — the distinction was added in an a11y audit after failures were found rendering green (see CSS comment line 209). Auto-dismissed by the `toast` callback in `IntegrationConnect` after 2,600 ms.

---

### `Catalog` (lines 30–66)

A pure presentational component. Receives:
- `items` — the `catalog.integrations` array from the `/api/integrations/catalog` response
- `onOpen(slug)` — called when a card is clicked or activated via keyboard
- `stats` — a pre-computed `{ connected, records, streams }` object

**Hero bar (lines 33–43):** Shows total connected integrations, total records (locale-formatted), and total stream count as three right-aligned stat chips. The headline tagline ("Every field shown is discovered from real data or your API schema — nothing invented") is product copy baked into the component, directly advertising the grounding guarantee.

**Catalog grid (lines 44–65):** Renders one `.ig-card` per integration using CSS `grid` with `repeat(auto-fill, minmax(248px, 1fr))` — reflows automatically from 1 column on mobile to 4+ on wide viewports. Each card:
- Shows a two-letter gradient logo (`initials(it.name)`), integration name, and category/source.
- Clips the description to two lines via `-webkit-line-clamp: 2`.
- Shows stream count + record count in the card footer via `fmt()`.
- Renders a `StatusPill` driven by `it.status` from the catalog response.
- Is `role="button"` with `tabIndex={0}` and `aria-label` for full keyboard + screen-reader access.

---

### `Detail` (lines 69–219)

The per-integration configuration screen. All mutable state lives here; the parent only holds which slug is open.

**State:**
| Variable | Type | Role |
|---|---|---|
| `detail` | object\|null | Full integration detail from `/api/integrations/{slug}` |
| `active` | string\|null | Currently selected stream name |
| `schema` | object\|null | Merged field schema for the active stream |
| `loadingFields` | boolean | Controls skeleton shimmer in the field panel |
| `sel` | `{[stream]: {enabled, selected_fields}}` | Client-side mirror of all stream selections |
| `syncing` | boolean | Disables sync buttons while in-flight |
| `interval` | string | Auto-sync interval setting (UI only; not yet wired to a scheduler) |
| `saved` | `''`\|`'saving'`\|`'saved'` | Drives the quiet save indicator |
| `saveTimer` | ref | Holds the debounce timer id for `persist()` |

**Detail fetch effect (lines 80–92):**
```js
useEffect(() => {
  let live = true;
  getIntegrationDetail(slug).then((d) => {
    if (!live) return;
    setDetail(d);
    const s0 = {};
    (d.streams || []).forEach((st) => {
      s0[st.stream] = st.selection || { enabled: st.default_selected, selected_fields: null };
    });
    setSel(s0);
    const first = (d.streams || []).find((s) => s.total_records > 0) || d.streams?.[0];
    if (first) setActive(first.stream);
  });
  return () => { live = false; };
}, [slug]);
```
Uses the standard `live` flag pattern to prevent state updates on an unmounted component. Initialises `sel` from the saved `st.selection` on the server, falling back to `{ enabled: st.default_selected, selected_fields: null }` (null = all fields). Automatically activates the first stream that has real data, or the first stream if none do.

**Schema fetch effect (lines 94–101):**
Fires whenever `active` changes. Sets `loadingFields` to display the skeleton. Uses the same `live` flag. Errors are swallowed silently (just clears the loading state) — the UI degrades to the skeleton and the user can retry by clicking a different stream.

**`persist()` — debounced save (lines 103–112):**
```js
const persist = useCallback((stream, next) => {
  clearTimeout(saveTimer.current);
  setSaved('saving');
  saveTimer.current = setTimeout(() => {
    saveStreamSelection(slug, stream, {
      enabled: next.enabled, selected_fields: next.selected_fields, sync_mode: next.sync_mode,
    }).then(() => { setSaved('saved'); setTimeout(() => setSaved(''), 1800); })
      .catch(() => setSaved(''));
  }, 400);
}, [slug]);
```
Debounces at 400 ms: rapid toggle/checkbox changes don't flood the API. Sets `saved` to `'saving'` immediately (user sees "Saving…" right away) then `'saved'` on success (transitions to green "✓ Saved" in the sync bar) and auto-clears after 1,800 ms. Silently clears on failure (avoids a distracting error for a non-critical auto-save).

**`setStream()` (lines 114–120):**
```js
const setStream = useCallback((stream, patch) => {
  setSel((prev) => {
    const next = { ...prev[stream], ...patch };
    persist(stream, next);
    return { ...prev, [stream]: next };
  });
}, [persist]);
```
Merges a partial patch (`{ enabled }` for toggle, `{ selected_fields }` for field change) into the existing stream state and triggers `persist` with the new merged value. React's functional updater form ensures the merge always sees the latest `prev`.

**`onFieldChange()` (lines 122–125):**
```js
const onFieldChange = useCallback((paths) => {
  if (!active) return;
  setStream(active, { selected_fields: paths });
}, [active, setStream]);
```
Receives a flat array of dot-path strings from `FieldSelector` (e.g. `["id", "customer.email", "metadata.amount"]`) and writes them as `selected_fields` for the active stream.

**`doSync()` (lines 127–134):**
```js
const doSync = useCallback(async () => {
  setSyncing(true);
  try {
    const r = await syncIntegration(slug, { dry_run: true });
    toast(`Validated ${r.streams_synced} streams · ${fmt(r.records_total)} records ready`, 'ok');
  } catch { toast('Sync failed — check the connection', 'err'); }
  setSyncing(false);
}, [slug, toast]);
```
Always runs as `dry_run: true`. This is a deliberate safety decision: the button labeled "Sync now" actually validates that the saved field projections can be applied to the stored records without committing any changes. The toast on success ("Validated N streams · M records ready") shows proof of a clean projection. A failed sync shows a red toast via the `'err'` variant.

**Skeleton state (line 136):**
```js
if (!detail) return <div className="ig-detail"><div className="ig-skel" style={{height:300}} />...</div>;
```
Returns a two-panel shimmer skeleton while the detail is loading. The CSS shimmer is a gradient animation that respects `prefers-reduced-motion` (disables the animation entirely).

**Sidebar — identity panel (lines 146–160):**
Shows the integration logo, name, `StatusPill`, description blurb, and four metadata rows: Auth type, DLT source, stream count (`enabledCount/total`), and a docs link when `detail.docs_url` is present.

**Sidebar — streams list (lines 162–183):**
Renders every stream as a row with:
- A toggle button (`aria-pressed`, stops event propagation so clicking the toggle doesn't also activate the stream) that calls `setStream(st.stream, { enabled: !s.enabled })`.
- Stream display name + a subtitle showing either record count and field count (if synced) or "not synced".
- A selected-field count chip (`ig-stream-sel`) showing `'all'` when `selected_fields` is null or the numeric count when a subset is saved. Only rendered when the stream is enabled.
- Active stream highlighted with `ig-stream-row.active` (accent background).

**Sidebar — sync panel (lines 185–199):**
A primary "Sync N streams" button + an auto-sync interval dropdown (`off` / `15m` / `1h` / `6h` / `24h`). The interval state is local only — it is read but not yet persisted to the backend.

**Field panel (lines 202–215):**
Renders a skeleton shimmer while `loadingFields || !schema`. On load, mounts `<FieldSelector schema={{...schema, display_name: activeStream?.display_name}} value={sel[active]?.selected_fields} onChange={onFieldChange} />`. The `display_name` field is injected from the active stream's catalog entry (not from the schema response) so the panel header shows the human-readable stream name.

A sticky `ig-syncbar` at the bottom shows the active stream name, enabled/disabled state, selected field count (or "all fields"), the debounced save indicator, and a second "Sync now" button.

---

### `Row` (lines 221–225)

Micro layout helper for the two-column key/value rows in the identity panel sidebar. Left side in `--ig-faint`, right side in `font-weight: 540` with `text-transform: capitalize`.

---

### `IntegrationConnect` — root (lines 228–255)

The exported default. Owns:
- `catalog` — loaded once on mount from `/api/integrations/catalog`, reset after navigating back from detail.
- `openSlug` — null = catalog screen, non-null = detail screen.
- `toastMsg` / `toastKind` — global toast state passed as the `toast` callback into `Detail`.

**Stats computation (lines 237–241):**
```js
const stats = catalog ? {
  connected: catalog.integrations.filter((i) => i.raw_count > 0).length,
  records: catalog.integrations.reduce((a, i) => a + (i.raw_count || 0), 0),
  streams: catalog.integrations.reduce((a, i) => a + (i.stream_count || 0), 0),
} : { connected: 0, records: 0, streams: 0 };
```
`connected` counts integrations with at least one raw record (rather than using a `status` field), which is a grounding decision: an integration "counts" only if data has actually landed. Uses `(i.raw_count || 0)` to safely sum when some integrations report null.

**Render (lines 243–254):**
Three-way conditional on `catalog` (null → skeleton grid of 8 shimmer cards) / `openSlug` (non-null → `Detail`) / else → `Catalog`. When navigating back from `Detail`, the catalog is re-fetched (`getCatalog().then(setCatalog)`) to pick up any changed record counts or status from the session's save operations.

`<Toast>` is always mounted at root level, outside the conditional, so it survives navigation between catalog and detail.

---

## Data in → Data out

**Inputs:**
- `GET /api/integrations/catalog` → `{ integrations: [{slug, name, category, dlt_source, status, stream_count, raw_count, description}] }`
- `GET /api/integrations/{slug}` → `{ name, description, auth_type, dlt_source, docs_url, connection: {status}, streams: [{stream, display_name, total_records, curated_field_count, default_selected, selection: {enabled, selected_fields}}] }`
- `GET /api/integrations/{slug}/streams/{stream}/fields` → merged `schema` object consumed by `FieldSelector`
- User interaction: stream toggles, field-path selections from `FieldSelector`, sync button clicks

**Outputs:**
- `POST /api/integrations/{slug}/streams/{stream}/selection` with `{ enabled: bool, selected_fields: string[]|null, sync_mode: string }` → persisted to `connection_streams.field_map` in ArcadeDB
- `POST /api/integrations/{slug}/sync` with `{ dry_run: true }` → returns `{ streams_synced: int, records_total: int }`, shown in toast
- **Rendered UI:** catalog grid → detail panel (sidebar: identity + stream list + sync controls; main panel: `FieldSelector` for field tree + sticky sync bar)

---

## The moat

**Grounded field inventory, not a schema guesser.** The field tree shown in `FieldSelector` comes from `ingest/field_discovery.py` (running against real `integration_raw` payloads: 589 fields across 106 live streams) merged with `ingest/schema_overlay.py` (4,884 curated fields from the schema doc). The hero copy acknowledges this explicitly: "Every field shown is discovered from real data or your API schema — nothing invented." A competitor building on API docs alone shows phantom fields that never appear in real payloads; Atmos shows fill-rate bars, `DOC` badges for documented-but-unseen fields, and real sample values. The UI is honest about data shape, which directly prevents a PM from enabling a field that will silently be empty after sync.

**Safety-by-default sync.** The sync button is hard-wired to `dry_run: true`. There is no "go live" button in this component — it validates projections, shows the record count, and lets the user confirm before any data moves. This guards against a misconfigured field selection that would corrupt the write path.

**Selection state round-trips through the server.** When the detail screen opens, `sel` is initialised from the server's saved `st.selection`, not from client-side session storage. If a user opens the same integration in a second browser tab or returns after a day, they see the same selection. This is essential for a multi-person PM team where one analyst configures a field selection that others rely on.

**Debounced auto-save prevents data loss and API storms.** `persist()` debounces at 400 ms and shows a `saving → saved` indicator. Every checkbox click saves automatically — there is no "Save" button that can be forgotten. The 400 ms window coalesces rapid checkbox clicks into a single API call.

**Cross-integration uniform UX over 18 heterogeneous APIs.** Each integration has different auth types, stream names, field shapes, cursor strategies, and sync modes. The component presents all 18 through one consistent interaction model: catalog card → stream list → field tree. The backend handles the schema diversity; the frontend never branches on integration type.

**Keyboard + reduced-motion accessibility.** Every clickable non-button element has `role="button"`, `tabIndex={0}`, `aria-label`, and `onKeyDown={onKey(...)}`. Toggle buttons carry `aria-pressed`. The CSS shimmer animation is disabled under `prefers-reduced-motion: reduce`. This was hardened in a post-build audit (errors in the CSS comments: focus rings were previously invisible, error toasts were green, reduced-motion was not honored). The level of accessibility detail signals production quality to enterprise buyers.

---

## Website angle

- **"Connect any of 18 tools in one click — choose exactly which fields go into the brain."** Proof point: the catalog grid shows real record counts and connection status across all 18 integrations; the field tree shows fill-rate bars and DOC badges so you never enable a field that isn't in your data.
- **"Field selection that's grounded in your actual data, not API documentation."** Proof point: 589 fields discovered from real payloads, merged with 4,884 curated schema fields — phantom fields are flagged, not silently included.
- **"Safe by design: every sync validates projections before any data moves."** Proof point: the "Sync now" button runs a dry-run that counts records ready for projection, giving PMs confirmation before committing changes to the knowledge graph pipeline.
