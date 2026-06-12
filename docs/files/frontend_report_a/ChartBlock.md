# ChartBlock.js — Defensive, switchable chart renderer for ReportSpec chart blocks

**Location:** `frontend/components/report/blocks/ChartBlock.js` · **Subsystem:** Frontend · Report Renderer A (view, causal, evidence, charts shell, kpis) · **~313 lines** · **Process:** Next.js frontend (browser, client component)

---

## What it is

`ChartBlock` is the client-side React component that renders every `kind === "chart"` block emitted by the backend's R12 Report Composer. It receives a fully self-contained `block` prop (type, data, encoding, alternatives, title, reason) and dispatches it to the correct Recharts-based renderer — time-series (line/area/step/annotated_line) from `lineCharts.js` or categorical (bar/grouped_bar/stacked_bar/column/donut/funnel/lollipop/table) from `catCharts.js`. A `ChartSwitcher` icon menu lets the user swap freely between the primary chart type and its declared alternatives using the same underlying data, with no re-fetch and no data reshape. The component is deliberately defensive throughout: missing data, unbuilt renderers, and malformed payloads all collapse gracefully to a clean "no data" or `FallbackTable` state — it never crashes and never invents data.

---

## Where it sits

**Upstream (what calls it):**
- `ReportView.js` — the top-level report renderer. It registers `ChartBlock` under the `"chart"` key in its block-type dispatch map, loaded via Next.js `dynamic()` import. Every section's block list is iterated by `SectionBlock.js`, which counts `kind === "chart"` blocks to build section summary chips.
- The backend `brain/read/report/contract.py` constructs the `chart_block(...)` dict (type, alternatives, data_shape, data, encoding) that becomes `block.chart`. The `viz_select.py` pure picker determines which primary type and alternatives list to use — driven entirely by `data_shape` + section intent, with no LLM call and no randomness.

**Downstream (what it calls):**
- `../charts/lineCharts` — exports `LineChartView`, `AnnotatedLineChartView`, `AreaChartView`, `StepChartView`, and the shared `ChartSwitcher` component. ChartBlock imports all five.
- `../charts/catCharts` — namespace-imported as `Cat.*`. Exports `BarChartView`, `GroupedBarChartView`, `StackedBarChartView`, `ColumnChartView`, `DonutChartView`, `FunnelChartView`, `LollipopChartView`, `TableView`. All resolved optionally so an unbuilt export simply surfaces as `undefined` without throwing.
- `../CiteChip` — imported but deliberately NOT rendered on chart blocks (see design decision in the code: chart aggregates many records, so a row of `[F1]…[F26]` chips is clutter; provenance lives in the Evidence table below).
- `@/components/viz/vizTheme` — imports `cleanLabel` for sanitizing LLM-generated strings (strips leaked markdown such as `**text**`, word-boundary truncates).

**Data flow:**
```
R12 Report Composer (brain/read/report/)
  └─ contract.chart_block() → {kind:"chart", chart:{type,alternatives,data,encoding,...}}
       └─ SSE /api/investigate → investigateStream.js → Investigation.js
            └─ ReportView.js  (dynamic import ChartBlock)
                 └─ SectionBlock.js → ChartBlock (block prop)
                      ├─ lineCharts: LineChartView / AnnotatedLineChartView / AreaChartView / StepChartView
                      └─ catCharts:  Bar / GroupedBar / StackedBar / Column / Donut / Funnel / Lollipop / Table
```

No DB reads, no API calls. All data is embedded in the block prop.

---

## Code walkthrough

### Module-level: RENDERERS map (lines 37–50)

```js
const RENDERERS = {
  line: LineChartView,
  annotated_line: AnnotatedLineChartView,
  area: AreaChartView,
  step: StepChartView,
  bar: Cat.BarChartView,
  grouped_bar: Cat.GroupedBarChartView,
  stacked_bar: Cat.StackedBarChartView,
  column: Cat.ColumnChartView,
  donut: Cat.DonutChartView,
  funnel: Cat.FunnelChartView,
  lollipop: Cat.LollipopChartView,
  table: TableView,
};
```

The full routing table from chart type string → React component. Time-series renderers (four) come from `lineCharts`; categorical (eight) come from the catCharts namespace import. `TableView` is resolved defensively at line 33: `const TableView = Cat.TableView || null` — if catCharts has not yet exported it, `TableView` is null and the `RENDERERS.table` slot will be falsy, which causes `FallbackTable` to activate instead.

The `catCharts` import uses `import * as Cat from '../charts/catCharts'`, meaning each `Cat.XyzView` is evaluated at module load time. If the catCharts file is mid-build and an export is `undefined`, its slot in `RENDERERS` is `undefined` — treated as "no renderer" by the dispatch logic without any special-casing required.

---

### `FallbackTable({ data, encoding })` (lines 55–82)

The last-resort renderer. Activated when `RENDERERS[active]` is falsy (i.e., the active type has no renderer, typically because a catCharts export does not yet exist).

The component calls `useMemo(() => flattenChartData(data, encoding), [data, encoding])` to normalize whatever data shape the block carries into `{ columns, rows }`. Then renders a standard `<table>` with `cleanLabel`-sanitized column headers and `formatCell`-formatted cells. Empty row arrays return a `"No data to display."` placeholder div. Horizontal scroll is provided by a wrapping `.rb-chart-tablewrap` div so wide tables never clip in narrow columns.

---

### `formatCell(v)` (lines 84–88)

Three-way cell formatter:
- `null / undefined / ''` → `'—'`
- `number` → `String(v)` if integer, `v.toFixed(2)` if float
- anything else → `cleanLabel(String(v))` (strips markdown artifacts)

---

### `flattenChartData(data, encoding)` (lines 92–131)

Normalizes the three data shapes that appear in chart blocks into a `{ columns, rows }` structure suitable for `FallbackTable`:

1. **`rows[]` (tabular — bar/grouped_bar):** Builds a stable column union by iterating all row objects and collecting keys in insertion order. Each row is passed through as-is or wrapped in `{ value: r }` if it is a primitive.

2. **`stages[[label, count]]` (funnel):** Uses `encoding.x` and `encoding.y` as column names (falling back to `'stage'`/`'count'`), then maps each two-element array to `{ [xl]: s[0], [yl]: s[1] }`.

3. **`series[]` (line/area/donut points):** Samples the first non-null item to discover column names, filtering out internal pivot keys (`'is_pivot'`, `'pivot'`, `'pivot_roles'`).

4. Anything else → `{ columns: [], rows: [] }` (renders the empty-state div).

---

### `ChartBlock({ block, onOpenCitation })` (lines 133–213) — the main export

**Prop extraction (lines 134–135):**
```js
const chart = block?.chart;
const baseType = chart?.type || 'table';
```
`?.` guards against a missing or null block; `baseType` defaults to `'table'` if the backend omits a type.

**`types` memo (lines 144–161) — the honest switcher menu:**

```js
const add = (t) => {
  if (!t || seen.has(t)) return;
  if (!RENDERERS[t]) return;   // drop alternatives with no real renderer
  seen.add(t);
  out.push(t);
};
add(baseType);
alts.forEach(add);
if (!seen.has('table')) out.push('table');
```

This is the key correctness mechanism for the switcher. The backend's `alternatives` list may include chart types the frontend has not yet implemented (e.g. `heatmap`, `treemap`, `sankey`, `waterfall`). Rather than offering them and silently falling back to `FallbackTable` under a misleading label, any type whose `RENDERERS[t]` slot is falsy is dropped entirely. An explicit, honest `"table"` option is always appended unless already present. The result is a menu that only offers renderers that actually exist, ordered primary-first.

**Active state:**
```js
const [active, setActive] = useState(baseType);
```
`active` is local component state. `ChartSwitcher` receives `types`, `active`, and `onPick={setActive}`. Switching types triggers a re-render of the canvas `div` (keyed by `active` on line 200 so Recharts remounts cleanly on type change).

**Empty guard (lines 165–173):**
If `chart` is absent or `chart.data` is falsy, the component renders its chrome and title but shows `"No chart data."` rather than passing null data downstream to a renderer.

**Renderer dispatch (lines 175–205):**
```js
const Renderer = RENDERERS[active];
```
The `div.rb-chart-canvas` uses `key={active}` to force a full remount on every type switch (avoids Recharts state leakage between chart types). If `Renderer` is truthy, it renders `<Renderer data={data} encoding={encoding} />`. If falsy, it renders `<FallbackTable data={data} encoding={encoding} />`.

**Citation omission (lines 207–210):**
The `onOpenCitation` prop is accepted but deliberately not used to render `CiteChip` rows on the chart. The comment explains the design decision: a chart aggregates many records, so a full chip row would be pure clutter. Provenance is surfaced in the Evidence table block that accompanies the section.

**Head layout (lines 186–198):**
The `.rb-chart-head` is a non-wrapping flex row (`flex-wrap: nowrap`). Title + reason text are in a flex-1 column on the left; `ChartSwitcher` is pinned top-right. The `--bare` modifier applies `justify-content: flex-end` when neither title nor reason are present. This layout was the fix for a prior bug where the switcher dropped to its own line on the left: the old styled-jsx external template literal form was silently ignored by the babel transform, so `display:flex` never attached.

---

### `ChartChromeStyle()` (lines 305–313) — global style injection

A React component that returns `null` but injects a `<style>` tag into `document.head` on first render, idempotent via `document.getElementById(CHROME_STYLE_ID)`.

**Why global injection instead of styled-jsx:** the file-level comment explains the bug. `styled-jsx` only attaches CSS when the JSX child is an inline static template literal. Passing an external `const styles` string to `<style jsx>{styles}</style>` is silently skipped by the babel transform — so the flex chrome CSS never applied in either dev or prod. The categorical renderers in `catCharts.js` already use the same global-injection pattern (`STYLE_ID` guard); `ChartBlock` now matches it.

**Chrome CSS (lines 230–304):**
The injected CSS defines the layout and visual language for all chart blocks:

- `.rb-chart` — no box, no border, no card fill. Generous vertical margins (`--s-4`/`--s-5`) so charts breathe without a frame. Directly on canvas.
- `.rb-chart-head` — `display:flex; flex-wrap:nowrap` — the non-wrapping head that pins the switcher.
- `.rb-chart-canvas` — full-width, with a subtle fade-in animation (`opacity:0→1; translateY(4px→0)` over `--dur-2 = 0.2s`). `@media (prefers-reduced-motion: reduce)` disables the animation.
- `.rb-chart-empty` — centered muted placeholder, `--ink-4` color, `--t-sm` size.
- `.rb-chart-table` / `th` / `td` — the fallback table inherits the same Apple-rhythm typography as catCharts' own table renderer: muted sentence-case headers, tabular-nums, hairline row separators, horizontal scroll wrapper.

---

## Data in → Data out

**Input (props):**

| Prop | Type | Description |
|---|---|---|
| `block` | object | A `kind=="chart"` block from the ReportSpec. Key sub-fields: `block.chart.type` (primary chart type string), `block.chart.alternatives` (string[]), `block.chart.data` (one of: `{series[]}`, `{rows[]}`, `{stages[]}`), `block.chart.encoding` (`{x, y, color, annotations[]}`), `block.title` (string), `block.reason` (string), `block.citations` (array, not rendered) |
| `onOpenCitation` | function | Accepted but not invoked — citation chips are omitted from chart blocks by design |

**Output (rendered UI):**

A `div.rb-chart` containing:
- Optional title (`h4.rb-title`) and reason (`p.rb-reason`), both `cleanLabel`-sanitized
- `ChartSwitcher` icon menu (only types with real renderers, primary first, always includes Table)
- `div.rb-chart-canvas` (keyed by active type) rendering one of:
  - `LineChartView | AnnotatedLineChartView | AreaChartView | StepChartView` (from lineCharts)
  - `BarChartView | GroupedBarChartView | StackedBarChartView | ColumnChartView | DonutChartView | FunnelChartView | LollipopChartView | TableView` (from catCharts)
  - `FallbackTable` (when no renderer exists for the active type)
  - `"No chart data."` empty-state (when `chart.data` is missing)

No API calls, no side effects, no writes.

---

## The moat

**Honest switcher — no fake charts.** The `types` memo explicitly drops any alternative from the `alternatives` array that lacks a real renderer in `RENDERERS`. This prevents the misleading pattern of offering a chart type by name while silently falling back to a raw data table underneath it. The user only sees options that actually work. This is a correctness-by-construction decision, not a runtime check.

**Never crashes, never invents.** Every data access uses optional chaining (`?.`) or explicit defaults. `flattenChartData` handles all three backend data shapes (`rows`, `stages`, `series`) and returns `{columns:[], rows:[]}` for anything else. `FallbackTable` renders only what's in the block. The component chain from backend-emitted block to rendered pixels has no path to a crash or a fabricated value — directly reflecting the hallucination firewall that governs the investigation pipeline.

**Grounding without clutter.** The deliberate omission of `CiteChip` rows on chart blocks is a product-quality decision: chart aggregates many source signals; showing `[F1]…[F26]` chips on every bar would overwhelm the data. Provenance lives in the accompanying Evidence table instead. This keeps charts readable while keeping the system honest — citations exist, they just surface where they add signal.

**Progressive renderer availability.** The `catCharts` namespace import and the `RENDERERS[t]` truthiness check mean new chart types can be added to `catCharts.js` incrementally. Once an export lands, it is automatically available in the switcher on the next render — no changes to `ChartBlock` required. Conversely, an unbuilt export causes clean degradation to `FallbackTable`, not a JavaScript error.

**The styled-jsx fix guards future devs.** The `ChartChromeStyle` global injection and its inline comment document exactly why the pattern exists and what failure it prevents (`display:flex` silently missing → switcher misaligned). This is a non-obvious gotcha specific to Next.js styled-jsx's static-literal requirement; the explanation in the code is the institutional memory that prevents the bug from returning.

**Cross-integration chart uniformity.** Because all 18 integration data streams flow through the same ReportSpec contract (same `chart_block()` shape) before reaching `ChartBlock`, the component renders Stripe funnel data, Sentry error timelines, and Mixpanel event breakdowns with a single code path and consistent visual language. The user experiences one coherent UI surface regardless of which tools the investigation spans.

---

## Website angle

- **"Switch chart types instantly, no re-query needed."** Every investigation chart ships with a type menu (bar, line, area, funnel, table, and more) driven by the same grounded data — the backend picks the best fit for the data shape, but the user always has the last word. One click, zero latency.

- **"Provenance without noise."** Charts aggregate many source signals. Rather than cluttering them with citation chips, Atmos surfaces citations in the adjacent Evidence table — keeping the chart readable while the full grounded audit trail is one scroll away.

- **"Built to degrade honestly, never to hallucinate."** If a renderer isn't available, the chart switches to a clean data table rather than showing a broken state or fabricated layout. The same rule that governs the AI's evidence-backed answers governs every pixel of the UI: nothing invented, nothing hidden.
