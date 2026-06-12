# TimelineDiagram.js — Timestamped evidence table with reasoner-role badges

**Location:** `frontend/components/viz/TimelineDiagram.js` · **Subsystem:** Frontend · Investigation Vizzes · **~64 lines** · **Next.js frontend** (React 19 client component, `'use client'`)

---

## What it is

TimelineDiagram renders the timestamped evidence table inside an investigation answer — the chronological list of KG signals the reasoner actually cited or classified, presented as a scannable HTML table rather than a visual rail or dot-chart. Each row is one real KG record (jira issue, stripe charge, github commit, sentry error, etc.) with its timestamp, source integration, reference ID, a short label, and — when the backend's Case-File Contract is present — a color-coded **Role badge** that tells the user exactly what part each record played in the AI's reasoning (causal driver, background context, pre-trigger, falsifier, or measured impact). Rows beyond the collapse threshold are hidden behind a "Show all N events" toggle to keep the chat column readable.

The component is purely presentational and deterministic: it never fetches data, never re-orders rows, and never invents content — it faithfully renders what the backend already selected and tagged through the grounded RJR pipeline.

---

## Where it sits

**Called by:** `components/InvestigationViz.js` → `VizPanel` switch-case `'timeline'`. When the active tab is "Timeline", `VizPanel` passes `viz.data?.events` (an array built by `brain/read/viz.py:_timeline_events`) plus `selectedId` and `onSelect` down to `TimelineDiagram`. A `NodeDetail` overlay is rendered alongside it in `VizPanel` whenever `selectedId` is non-null.

**Calls / imports:**
- `cleanLabel` from `./vizTheme` — strips all markdown formatting from labels before display.
- `fmtTime` from `./vizTheme` — formats an ISO timestamp into a locale-aware "MMM D, HH:MM" string.
- React `useState` — two pieces of local state: the selected row ID and the expand/collapse toggle.

**Upstream data pipeline:**
1. `brain/read/casefile.py:select_timeline()` or `contract_timeline_rows()` — chooses which KG rows appear and stamps each with a `tag` (classification from the reasoner's cited evidence).
2. `brain/read/viz.py:_timeline_events()` — normalises each row into `{id, time, label, source, ref, tag, integration}`, truncates labels to 90 chars (after `strip_md`), and skips rows with no resolvable timestamp.
3. The evidence pack is wired into the full `build_all_visualizations` / `plan_visualizations` flow in `brain/read/viz.py`, emitted over the `/api/investigate` SSE endpoint as part of the `visualizations` payload.
4. `lib/investigateStream.js` receives the SSE stream; `components/Investigation.js` parses it; the final `visualizations` array is passed as props to `InvestigationViz` → `VizPanel` → `TimelineDiagram`.

**Downstream:** clicking a row fires `onSelect(id)` which sets `selectedId` in `InvestigationViz`; `VizPanel` then renders a `NodeDetail` panel that fetches the live KG node via `fetchNode(nodeId)` → `GET /api/graph/node/{id}`.

---

## Code walkthrough

### Module-level constant

```js
const COLLAPSE_AT = 8;
```

Hard threshold: if the event list has more than 8 rows the table is initially collapsed to the first 8. This is the only tunable parameter in the file. There is no prop override for it.

---

### `TimelineDiagram({ events, onSelect, selectedId })` — the sole export

**Signature:** `export default function TimelineDiagram({ events = [], onSelect, selectedId })`

**Props:**
- `events` — array of event objects from `viz.py:_timeline_events`; defaults to `[]`.
- `onSelect` — optional callback, called with the node id string when a row is clicked.
- `selectedId` — optional externally-controlled selected-row id (passed in from `VizPanel` via `InvestigationViz`'s `selectedId` state).

**Step 1 — local state initialisation**

```js
const [sel, setSel] = useState(selectedId || null);
const [open, setOpen] = useState(false);
```

`sel` mirrors the external `selectedId` at mount time and tracks click-selection internally; `open` controls collapse expansion. There is no `useEffect` to sync with a later `selectedId` prop change — the component treats the initial prop as the seed and owns selection state after that.

**Step 2 — empty guard**

```js
if (!events.length) return null;
```

The component renders nothing at all when there are no events. This matches the "never show an empty panel" principle throughout the viz layer — `InvestigationViz` only adds the "Timeline" tab if `viz.data?.events` is non-empty, so in practice this guard is a belt-and-suspenders safety net.

**Step 3 — click handler**

```js
const pick = (id) => { if (!id) return; setSel(id); onSelect?.(id); };
```

Guards against null ids (rows without a resolved KG node id are non-clickable — the `iviz-tlt-row--click` CSS class is conditionally applied only when `ev.id` is truthy). Both the local `sel` state and the parent callback are updated together so the highlight and the `NodeDetail` panel stay in sync.

**Step 4 — collapse logic**

```js
const long = events.length > COLLAPSE_AT;
const rows = open || !long ? events : events.slice(0, COLLAPSE_AT);
```

`long` is true when there are more than 8 events. `rows` is either the full array (if the list is short, or the user expanded) or the first 8 entries. The slice preserves the original order exactly as delivered by the backend (chronological from `contract_timeline_rows` / `select_timeline`).

**Step 5 — tag detection**

```js
const hasTags = events.some((ev) => ev.tag);
```

The "Role" column is inserted into the table header and every row's `<td>` only when at least one event carries a `tag`. Tags are set by `casefile.select_timeline` (from the trailer's `ref_classes`) or `contract_timeline_rows`; they are absent when the Case-File Contract is missing or thin (fewer than 2 classifiable refs). The column suppression is exact: the header cell `<th className="iviz-tlt-th">Role</th>` is conditionally rendered with `{hasTags && ...}` and each row's tag cell follows the same guard.

**Step 6 — table render**

The component returns a `<div className="iviz-tlt">` wrapper containing a `<table className="iviz-tlt-table">`. Column layout:

| Column | Class | Data source | Notes |
|--------|-------|-------------|-------|
| Time | `iviz-tlt-time` | `fmtTime(ev.time)` | Monospace, accent-coloured, `tnum` feature; falls back to `'—'` |
| Source | `iviz-tlt-src` | `ev.source \|\| ev.integration \|\| 'record'` | All-caps, `--ink-4`, integration name |
| Record | `iviz-tlt-ref` | `ev.ref` | Monospace, accent-coloured reference ID (e.g. `F12`, `E3`) |
| Role | `iviz-tlt-tagcell` | `ev.tag` | Only when `hasTags`; badge with class `iviz-tag--{tag}` |
| What happened | `iviz-tlt-label` | `cleanLabel(ev.label)` | Normal body text |

Row-level interactive behaviour:
```js
className={`iviz-tlt-row${sel === ev.id ? ' iviz-tlt-row--on' : ''}${ev.id ? ' iviz-tlt-row--click' : ''}`}
onClick={() => pick(ev.id)}
```
- `iviz-tlt-row--on` applies `background: var(--accent-soft)` to the selected row.
- `iviz-tlt-row--click` applies `cursor: pointer` and a hover highlight only to rows that have a resolvable node id.
- Rows without `ev.id` (events not matched to a KG node) render but are not interactive — the `pick` guard ignores null ids.

**Step 7 — Role badge rendering**

```js
{ev.tag ? (
  <span className={`iviz-tag iviz-tag--${ev.tag}`}>{ev.tag.replace('_', '-')}</span>
) : null}
```

The tag value is one of: `causal`, `background`, `pre_trigger`, `falsifier`, `impact`, or `cited` (the fallback when a ref was used but not explicitly classified). The display text replaces the first underscore with a hyphen (`pre_trigger` → `pre-trigger`). The CSS in `InvestigationViz.css` maps each tag to a distinct semantic colour:

| Tag | Color | Semantic meaning |
|-----|-------|-----------------|
| `causal` | `--danger` (red) | Record the reasoner identified as a root-cause driver |
| `impact` | `--warning` (amber) | Measured downstream effect |
| `pre_trigger` | `--accent` (blue) | Signal that preceded the incident |
| `falsifier` | `--accent` (blue) | Counter-evidence the reasoner tested and kept |
| `background` | `--ink-4` (muted) | Contextual signal, not causally linked |
| `cited` | `--ink-3` (muted) | Referenced in the narrative but unclassified |

**Step 8 — collapse toggle button**

```js
{long && (
  <button type="button" className="iviz-tlt-more" onClick={() => setOpen((o) => !o)}>
    {open ? 'Show less' : `Show all ${events.length} events`}
  </button>
)}
```

Only rendered when `long` is true (> 8 rows). The button label alternates between "Show all N events" and "Show less". The total event count displayed in the label is `events.length` (the full array), not `rows.length`.

---

## Data in → Data out

**Input props:**

| Prop | Type | Shape | Source |
|------|------|-------|--------|
| `events` | `Array` | `[{id?, time, label, source?, integration?, ref?, tag?}]` | `brain/read/viz.py:_timeline_events()` → SSE `visualizations` payload → `InvestigationViz` |
| `onSelect` | `Function?` | `(nodeId: string) => void` | `InvestigationViz` → sets `selectedId` → triggers `NodeDetail` fetch |
| `selectedId` | `string?` | KG node id string | `InvestigationViz` state (reset to null on tab switch) |

**Event object fields (from `viz.py:_timeline_events`):**

| Field | Always present | Content |
|-------|---------------|---------|
| `id` | No (null when node lookup fails) | ArcadeDB KG node id — enables click-to-inspect |
| `time` | Yes (rows without time are skipped by `_timeline_events`) | ISO timestamp string, truncated to 19 chars |
| `label` | Yes | `strip_md`-cleaned text, max 90 chars (word-boundary truncated with `…`) |
| `source` | Yes | Integration name (e.g. `stripe`, `jira`) or `'?'` |
| `ref` | No | Citation reference (e.g. `F12`, `E3`) matching the narrative's inline citations |
| `tag` | No | Reasoner classification: one of `causal/background/pre_trigger/falsifier/impact/cited`, set by `casefile.select_timeline` or `contract_timeline_rows` |
| `integration` | No | Raw integration field from KG node (fallback for `source`) |

**Rendered output:** An `<div.iviz-tlt>` containing a responsive `<table>` with 4–5 columns, collapsed to 8 rows by default, with an optional expand button. Clicking an interactive row fires `onSelect(id)`; the calling parent (`VizPanel`) renders a `NodeDetail` overlay fetching `/api/graph/node/{id}`.

**Returns `null`** when `events` is empty or not provided.

---

## The moat

**Reasoner-anchored evidence, not a generic log dump.** The timeline rows are not a raw chronological export of all events from the investigation window. They are the specific records the AI reasoner actually cited — selected by `casefile.contract_timeline_rows` from the synth model's own inline `(F#)` and `(E#)` citation markers in the narrative, or from the Case-File Contract trailer's `ref_classes`. A competitor building a "show related events" UI would show everything matching the time window; this component shows only the records that *the reasoning chain used*, with the reasoning role attached to each one. The user can see at a glance which records the AI called causal vs counter-evidence vs background noise — that is a qualitatively different level of transparency.

**The Role badge system closes the hallucination audit gap.** Without the badge, a PM reading the timeline has no way to know why a particular record is shown — did the AI use it as evidence for the conclusion, or as a falsifier that was tested and rejected? The `tag` values (`causal`, `falsifier`, `pre_trigger`, `impact`, `background`) come directly from the reasoner's classification in the Case-File Contract trailer (or the grounded `select_timeline` fallback), not from a second LLM call. The old design had a separate `_ruled_out_llm` call that fabricated verification claims (Phase 1 fix in the read path). This component surfaces the grounded classification that replaced it — no fabrication is possible because the badge value is an enum from a fixed vocabulary (`VALID_CLASSES` in `casefile.py`).

**Markdown sanitization at the display layer prevents label corruption.** The `cleanLabel(ev.label)` call applies the full 8-regex markdown strip (fences, backticks, bold `**`, italics `*`, underline `__`, strikethrough `~~`, links `[text](url)`, line-start headers `#`) as a safety net on every row label. The backend's `viz.py:_clean()` already runs `casefile.strip_md` before sending the event, so the frontend `cleanLabel` is a second firewall against any leaked markdown — the same defect that caused the "letters not complete" bug in the KG graph explorer (where LLM-generated topic names containing `**bold**` truncated mid-word at the `*` character). Both sides use the same regex set (backend `casefile.strip_md` / frontend `vizTheme.cleanLabel` are documented as twins).

**Deterministic ordering and collapse-safety.** The component slices but never sorts `events`; the chronological ordering was established upstream by `contract_timeline_rows` (sorted by ISO time string) or `select_timeline`. This means the first 8 rows shown in collapsed mode are always the earliest-timestamped events — the collapse threshold is a stable, predictable slice, not a ranking. The `NodeDetail` click-to-inspect path uses `fetchNode` which hits the live KG over `GET /api/graph/node/{id}` — the displayed record is always sourced from the ground-truth DB, never from cached or stale state.

**Cost principle respected.** The component is entirely client-side rendering with zero additional API calls at render time. Node detail is fetched lazily only on explicit click. No re-computation happens on re-render; the tag detection (`events.some(ev => ev.tag)`) is an O(n) scan that runs once per render on the typically small events array (capped at 24 rows by `viz.py:_timeline_events`).

---

## Website angle

- **"Every evidence row has a reason."** Atmos doesn't show a log of events — it shows only the records the AI actually used in its reasoning, tagged by their role: causal driver, counter-evidence, background context, or measured impact. PMs see the reasoning, not a flood of data.

- **"The timeline is grounded in the model's own citations."** The rows are selected directly from the inline `(F#)` / `(E#)` reference markers the synthesis model wrote into its own narrative answer, via the Case-File Contract. There is no second AI pass, no re-scoring, no heuristic matching — the connection between "what the AI said" and "what appears in the timeline" is mechanical and auditable.

- **"Role badges make counter-evidence visible."** The `falsifier` badge shows which records the AI tested against its hypothesis and kept — making the reasoning process transparent instead of a black box. This is a concrete capability that no standard BI or log tool offers.
