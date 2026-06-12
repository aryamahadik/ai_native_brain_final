# FieldSelector.js — Airbyte-style recursive field-selection tree for one integration stream

**Location:** `frontend/components/integrations/FieldSelector.js` · **Subsystem:** Integrations Connect & Sync UI · **~152 lines** · **Next.js frontend** (React 19, `'use client'`)

---

## What it is

`FieldSelector` is the field-projection control panel at the heart of the Integrations tab. Given the merged schema for one integration stream (discovered from real payloads combined with curated API-doc annotations), it renders a recursive, tri-state checkbox tree that lets a user pick exactly which fields flow into the company brain's `integration_raw` table. Every checkbox click instantly propagates selection down the entire subtree. The component emits `null` (meaning "keep all fields") when everything is selected, and an explicit dotted-path array otherwise — a compact contract that maps directly to `connection_streams.field_map` on the backend.

---

## Where it sits

**Upstream (caller):** `IntegrationConnect.js` renders `FieldSelector` inside `.ig-fieldpanel` whenever a user clicks a stream row in the sidebar. It passes three props: `schema` (the merged field tree from `GET /api/integrations/{slug}/streams/{stream}/fields`), `value` (the current `selected_fields` array or `null` from the per-stream `sel` state dict), and `onChange` (wired to `onFieldChange`, which calls `setStream` → debounced `persist` → `saveStreamSelection` → `POST /api/integrations/{slug}/streams/{stream}/selection`).

**Downstream (what it feeds):**
- Changes call `onChange(paths | null)` → `IntegrationConnect.persist` debounces (400 ms) → `integrationsApi.saveStreamSelection` → FastAPI `POST /api/integrations/{slug}/streams/{stream}/selection` → writes `connection_streams.field_map = {"selected": paths, "mode": "include"}` (or `{"selected": null}` for all-fields) to ArcadeDB.
- The persisted `field_map.selected` array is consumed by `ingest/projection.py` at sync time: it projects each raw payload to only the chosen dotted paths, producing the slim records that land in `integration_raw`.
- `integration_raw` is the immutable input to the entire write-path brain pipeline (§0–§4).

**Schema source (`schema` prop):** produced by `ingest/schema.py` `merged_schema()`, which fuses `field_discovery.py` (real payload scan → existence, fill rates, samples, cursor/id hints) with `schema_overlay.py` (curated API-doc annotations → descriptions, nullability, enums, edge cases). Curated sub-tables nest as children of their parent object. Fields that appear in the curated doc but were never seen in sampled data are appended with `seen_in_data: false`.

---

## Code walkthrough

### `collectPaths(field, acc)` — lines 5–9

```js
function collectPaths(field, acc) {
  acc.push(field.path);
  (field.children || []).forEach((c) => collectPaths(c, acc));
  if (field.element?.children) field.element.children.forEach((c) => collectPaths(c, acc));
  return acc;
}
```

Recursive accumulator. Walks the full subtree of a field node depth-first, collecting every dotted path it encounters. The dual traversal (`field.children` for plain nested objects; `field.element?.children` for array-typed fields, where `element` holds the array element's schema) mirrors the backend's schema shape exactly — arrays of objects (e.g. a Stripe `line_items[]` field) expose their sub-fields under `element.children`. Used in two contexts: (1) computing the "all descendants" set for tri-state resolution, and (2) bulk-toggling a field and every path beneath it on a single click.

### `allPaths(fields)` — lines 11–15

Calls `collectPaths` over the top-level `fields` array to produce the flat `everyPath` list — the total universe of selectable paths for this stream. Used as the denominator for tri-state and the "all selected" check.

### `Check({ state, onClick })` — lines 17–27

A standalone tri-state checkbox with three visual states: `off` (empty border), `on` (filled accent, SVG checkmark), `partial` (accent-soft background, SVG dash/minus). Fully accessible: `role="checkbox"`, `aria-checked`, `tabIndex={0}`, and a `onKeyDown` handler that fires the toggle on Space or Enter. Stops propagation on click to avoid triggering the parent row's expand/collapse. The SVG checkmark and dash are inline so they work in both dark and light themes via `currentColor` and `var(--ig-accent)`.

### `FillBar({ rate })` — lines 29–33

```js
const pct = Math.round((rate || 0) * 100);
const cls = pct === 0 ? 'ig-fill--zero' : pct < 40 ? 'ig-fill--low' : '';
```

A narrow 46px progress bar showing field fill rate (fraction of records where this field is non-null/non-empty, as measured by `field_discovery.py`). Three color bands: green (≥40%), amber (`ig-fill--low`, <40%), and faint grey (0%). The inner `<i>` width is `Math.max(pct, 3)%` so a non-zero bar always has a visible sliver. Hidden for `seen_in_data === false` fields (replaced by the DOC badge instead, since fill rate is meaningless for fields not in the data).

### `FieldRow({ field, depth, selected, onToggle, query, forceOpen })` — lines 36–81

The core recursive field row. Each instance renders itself, then its children if expanded.

**State:** `open` (boolean), initialized `true` when `depth < 1` so the first level always starts expanded.

**Descendants computation:**
```js
const descendants = useMemo(() => (hasKids ? collectPaths(field, []) : [field.path]), [field, hasKids]);
```
Memoized full subtree path list. Leaf nodes just return `[field.path]`.

**Tri-state derivation:**
```js
const selfSel = selected.has(field.path);
const selCount = descendants.filter((p) => selected.has(p)).length;
const state = selCount === 0 ? 'off' : selCount === descendants.length ? 'on' : 'partial';
```
The state is computed purely from the `selected` set and the descendant count — no local checked state. This means the entire tree re-renders correctly from any external change (e.g. "Select All" or "None" from the toolbar).

**Search filtering:**
```js
const q = (query || '').toLowerCase();
const matches = !q || field.name.toLowerCase().includes(q) ||
  (field.description || '').toLowerCase().includes(q) ||
  descendants.some((p) => p.toLowerCase().includes(q));
if (!matches) return null;
```
Three match surfaces: field name, description, or any descendant path. This ensures that typing a deeply nested field name bubbles up visibility to its ancestor rows — searching for `"promo_code"` will show `metadata` if `metadata.promo_code` is a match. When a search query is active, `forceOpen={!!query}` is passed to every top-level `FieldRow` so all expandable nodes open automatically to expose matches.

**Layout:** a 3-column CSS grid (`22px 1fr auto`) shared with `.ig-fp-cols`. Depth indentation is inline: `paddingLeft: 12 + depth * 18` (pixels). Each row shows:
- Left: `Check` tri-state control.
- Center: twirl arrow (only if `hasKids`; rotates 90° on open via `.ig-twirl.open` CSS), field name in monospace with `unseen` grey styling when `seen_in_data === false`, type badge (appends `[]` for array-typed fields), and description text.
- Right: `id` badge (purple, `is_id`), `cursor` badge (accent blue, `is_cursor`), `doc` badge (faint, `seen_in_data === false`), or `FillBar` (normal fields with real data).

**Recursive children:** rendered only when `hasKids && isOpen`, each at `depth + 1`.

### `FieldSelector({ schema, value, onChange })` — lines 87–152 (default export)

The top-level component.

**Path universe:**
```js
const everyPath = useMemo(() => allPaths(fields), [fields]);
```

**Selection materialization:**
```js
const selected = useMemo(() => new Set(value === null || value === undefined ? everyPath : value),
  [value, everyPath]);
```
`null` and `undefined` both mean "all fields selected" — the component materializes this to the full path set so the tree renders correctly (all checkboxes `on`). The `Set` allows O(1) `has()` lookups across all rendered rows.

**`emit(set)`:**
```js
const arr = [...set];
onChange(arr.length === everyPath.length ? null : arr);
```
Re-compacts to `null` if the resulting selection covers every path — the backend stores `null` as the efficient "all fields" sentinel rather than a verbose explicit list.

**`onToggle(field, turnOn)`:**
```js
const paths = collectPaths(field, []);  // toggle the field + all its descendants
paths.forEach((p) => (turnOn ? next.add(p) : next.delete(p)));
emit(next);
```
A single click on any branch node propagates to its entire subtree. The comment notes that turning a child on implies its ancestors remain visible (the tri-state handles partial display); turning a child off may un-set its parent — the visual tri-state handles this gracefully without needing to explicitly track partial ancestry.

**Header (`.ig-fp-head`):**
- Stream display name and stats line: `<b>{selCount}</b> of {everyPath.length} fields selected · {schema.discovered_count} seen in data [· {schema.documented_unseen_count} documented] [· {schema.total_records} records]`. All three optional segments are conditional — only rendered when the counts exist.
- Search input (filters the tree live, clears per-stream).
- "All" button: calls `onChange(null)` directly (bypasses `emit`, immediately signals "all fields" to the parent).
- "None" button: calls `onChange([])` directly (empty array = nothing selected).

**Body (`.ig-fp-body`):** max-height 560px scrollable; column header row; then top-level `fields` mapped to `FieldRow` with `forceOpen={!!query}`.

**Edge cases drawer (`.ig-notes`):** a `<details>` element rendered only when `schema.edge_cases?.length > 0`. Shows up to 12 stream-specific gotchas sourced from the curated schema overlay (e.g. known nullability quirks, compound primary keys, full-refresh-only streams). Collapsed by default so it doesn't clutter normal use but is always accessible.

**Empty state:** if `fields` is empty, renders either "No records stored for this stream yet — run a sync to discover its fields." (when `total_records === 0`) or "No fields discovered." — the first message is more actionable, guiding the user toward running a sync.

---

## Data in → Data out

**Props in:**
| Prop | Type | Meaning |
|---|---|---|
| `schema` | object | Merged field tree from `GET /api/integrations/{slug}/streams/{stream}/fields`. Key sub-fields: `fields` (recursive tree), `field_count`, `discovered_count`, `documented_unseen_count`, `total_records`, `display_name`, `edge_cases[]`. Each field node: `path` (dotted), `name`, `type`, `description`, `fill_rate` (0–1), `is_id`, `is_cursor`, `seen_in_data`, `children[]`, `element` (for arrays). |
| `value` | `string[] \| null \| undefined` | Currently selected dotted paths. `null`/`undefined` = all fields. Sourced from `IntegrationConnect`'s `sel[stream].selected_fields`, which is initialized from `connection_streams.field_map`. |
| `onChange` | `(paths: string[] \| null) => void` | Fires on every toggle or toolbar action. Receives `null` for all-selected, `[]` for none, or the explicit dotted-path array. Wires up to `IntegrationConnect.onFieldChange` → `persist` → `saveStreamSelection` → `POST /api/integrations/{slug}/streams/{stream}/selection`. |

**State:**
| State | Location | Purpose |
|---|---|---|
| `query` | `FieldSelector` | Live search string; drives `FieldRow` visibility filtering. |
| `open` | each `FieldRow` | Whether the node is expanded; initialized `true` at depth 0. |

**Effective outputs:**
- Calls `onChange(null)` when all paths selected (compact representation).
- Calls `onChange(paths: string[])` for any partial selection — these dotted paths are persisted to `connection_streams.field_map.selected` and consumed by `ingest/projection.py` at sync time to project payloads.
- No direct DB writes; no API calls — pure controlled component.

---

## The moat

**Grounded field inventory, not a guess.** The schema the tree renders is the product of `ingest/field_discovery.py` scanning real `integration_raw` payloads (589 fields, 106 live streams) merged with `schema_overlay.py` parsing 4,884 curated fields from the API schema doc. The UI copy in `IntegrationConnect` states this directly: "Every field shown is discovered from real data or your API schema — nothing invented." The DOC badge on unseen fields makes the grounding boundary visible — a user can see at a glance which fields are documented-but-absent and decide whether to select them speculatively.

**Fill-rate bars prevent silent data quality problems.** `FillBar` turns amber below 40% and grey at 0%, making sparse fields immediately obvious before they end up in the KG as misleading nulls. A competitor's generic field picker shows names and types; this one shows you which fields actually have data.

**Tri-state + subtree propagation prevents partial-subtree blindness.** Nested schemas (e.g. Stripe `metadata`, Jira `fields.description`) can be dozens of paths deep. The recursive `collectPaths` + tri-state logic means a single click on a parent either selects or deselects its entire subtree, and the partial state visually flags when only some children are selected. Without this, users would silently miss nested sub-fields — a subtle but real data loss issue.

**The `null` = "all fields" compaction is a cost guard at scale.** Rather than storing explicit lists of 50–100 paths per stream across 18 integrations, `emit` normalizes full selection back to `null`. The backend `projection.py` interprets `null` as "pass all fields through" — no unnecessary payload transformation. Partial selections produce slim records; full selections produce zero overhead. This is consequential at 917k+ rows scale.

**Search across three surfaces (name + description + descendant paths) prevents navigation blindness.** In a schema with hundreds of fields and several nesting levels, a user who knows the field name but not the object path can find it immediately. Ancestor rows auto-expand (`forceOpen={!!query}`) so the match is always visible in context.

**Edge cases drawer keeps stream-specific gotchas surfaced, not buried.** The `schema.edge_cases` data comes from the curated overlay (e.g. "zendesk ticket_metrics is full-refresh only", "slack uses compound PKs") — engineering knowledge that would otherwise live in a separate doc, forgotten. Surfacing it inline, at the moment of field selection, prevents a class of misconfigured syncs.

---

## Website angle

- **"Know exactly what goes into your AI brain."** Atmos shows you every field from every integration — discovered from real data, annotated from the API docs, with fill-rate bars so you see which fields actually carry signal. Select what matters; the brain ingests only that. Screenshot of the tree with a partial nested selection and fill-rate bars visible.

- **"No black-box ingestion."** Competitors pipe everything through opaque connectors. Atmos exposes the full field inventory (including documented-but-unseen fields flagged separately), lets you decide at stream granularity, and persists the selection as a reviewable filter applied at sync time — full audit trail from checkbox to KG node.

- **"18 integrations, one unified control panel."** The same recursive field-selection UI works identically across Stripe, Jira, GitHub, Zendesk, Mixpanel, Amplitude, and 12 more — because the schema merge layer normalizes discovery + overlay into one consistent tree shape regardless of how differently structured each integration's API is.
