# catCharts.js — Categorical chart renderers for the LLM-composed investigation report

**Location:** `frontend/components/report/charts/catCharts.js` · **Subsystem:** Frontend · Report Charts · ~681 lines · **Process:** Next.js frontend (React 19, `'use client'`)

---

## What it is

`catCharts.js` is the collection of categorical chart renderers that visualise the data payloads the LLM investigation engine embeds inside its dynamically composed report. It exports eight distinct view components — horizontal bar, lollipop, vertical column, grouped bar, stacked bar, donut, funnel, and a universal table — each of which accepts whatever data shape the backend emits and renders it faithfully using recharts primitives and a bespoke SVG funnel. Every chart automatically tracks the live Apple-token design system in both dark and light mode, never invents a data series, and degrades gracefully to an empty-state rather than crashing on malformed input.

---

## Where it sits

**Called by:** `ChartBlock.js` (`frontend/components/report/blocks/ChartBlock.js`), which receives a `block` object from `ReportView.js`. `ChartBlock` imports all eight exports via `import * as Cat from '../charts/catCharts'` and maps `block.chart.type` → the matching renderer. `ChartBlock` owns the outer card chrome (title, reason caption, `ChartSwitcher` icon-menu, citation footer); `catCharts` renderers are mounted bare inside `.rb-chart-canvas` with no additional wrapper.

**Calls out to:**
- `@/components/viz/vizTheme` — `chartPalette()` (theme-resolved color object), `intColor()` (per-integration hue), `withAlpha()` (alpha compositing), `cleanLabel()` (markdown stripper), `CHART_FONTS`, `CHART_TNUM`, `fmtCompact()`, `truncLabel()`
- `recharts` — `Bar`, `BarChart`, `CartesianGrid`, `Cell`, `LabelList`, `Legend`, `Pie`, `PieChart`, `ResponsiveContainer`, `Tooltip`, `XAxis`, `YAxis`

**UI flow:**
```
ReportView → SectionBlock → ChartBlock
                                 └─ RENDERERS[active] = catCharts export
                                         ↑
                               block.chart.{type, data, encoding, alternatives}
                               (emitted by the LLM synthesizer / report/dynamic.py)
```

No DB tables are read. No API calls are made. The component renders purely from the `data` and `encoding` props passed by `ChartBlock`.

---

## Code walkthrough

### Module header and contract (lines 1–17)

The `'use client'` directive marks this as a React Client Component. The leading comment states the dispatch contract: every renderer has the signature `({ data, encoding, citations, onOpenCitation }) => JSX` and renders *only* what `block.chart` carries. `ChartBlock` dispatches on `block.chart.type` and passes `block.chart.data` + `block.chart.encoding`. The eight named exports are the complete public surface.

---

### `Style()` and `STYLE_CSS` — one-shot CSS injection (lines 29–112)

```js
const STYLE_ID = 'rb-catcharts-style';
function Style() {
  if (typeof document !== 'undefined' && !document.getElementById(STYLE_ID)) {
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLE_CSS;
    document.head.appendChild(el);
  }
  return null;
}
```

Injects a global stylesheet exactly once (idempotent by `STYLE_ID`). The approach mirrors `ChartBlock`'s own `ChartChromeStyle` pattern because styled-jsx's babel transform silently skips externally-declared string templates, making the injection the only reliable cross-environment approach. The CSS block defines:

- `.rb-chart-empty` — centred muted "No data to plot." placeholder using `--ink-4` and `--t-sm`.
- `.rb-donut` / `.rb-donut-plot` / `.rb-donut-center` / `.rb-donut-total` / `.rb-donut-totlbl` / `.rb-donut-key` / `.rb-donut-keyrow` / `.rb-donut-swatch` / `.rb-donut-keylbl` / `.rb-donut-keyval` — the donut ring + values-key side-by-side layout with `flex-wrap` for narrow column fallback.
- `.rb-funnel*` — the bespoke HTML funnel: a `flex-direction:column` row list; each bar uses `scaleX` animation (`rb-funnel-grow`, `var(--dur-3, .42s)`) with `animation-delay` stagger per stage; `.rb-funnel-drop` shows the drop-off percentage in `--danger` red.
- `.rb-table*` — the universal table with muted sentence-case `th` at `--t-xs`, hairline row separators, right-aligned numeric cells (`.rb-num`), and an `rb-table-dot` integration colour swatch.
- `@media (prefers-reduced-motion)` guard disables the funnel bar animation.

---

### `FONT`, `TNUM` — type-scale bridge (lines 118–122)

```js
const FONT = {
  tick: CHART_FONTS.tick, label: CHART_FONTS.axisLabel, legend: CHART_FONTS.legend,
  tipLabel: CHART_FONTS.tipLabel, tipBody: CHART_FONTS.tipBody,
};
const TNUM = CHART_TNUM;
```

recharts paints to SVG and cannot read live CSS custom properties at draw time, so pixel sizes are resolved here from `CHART_FONTS` (defined in `vizTheme`: tick=11.5, axisLabel=11, legend=12, tipLabel=11, tipBody=13). A single import point means both `catCharts` and `lineCharts` share the same type scale across the whole report.

---

### `tooltipProps(c)` — shared tooltip factory (lines 125–141)

```js
function tooltipProps(c) {
  return {
    cursor: { fill: withAlpha(c.muted, 0.08) },
    contentStyle: {
      background: c.panel, border: `1px solid ${c.border}`,
      borderRadius: 'var(--r-md, 11px)', fontSize: FONT.tipBody, color: c.text,
      boxShadow: 'var(--shadow-pop)', padding: '8px 12px',
      fontVariantNumeric: TNUM,
    },
    labelStyle: { color: c.muted, fontSize: FONT.tipLabel, marginBottom: 2 },
    itemStyle: { color: c.text, fontSize: FONT.tipBody },
  };
}
```

Produces recharts `<Tooltip>` props styled to the resolved theme palette `c` (from `chartPalette()`). Uses `c.panel` (= `--pearl`) for background and `c.border` (= `--hairline`) for the border — mirrors `ImpactCharts` tooltip style for visual consistency across the product.

---

### `legendStyle(c)` — shared legend (lines 144–148)

Returns inline style for recharts `<Legend>`, pinned to `FONT.legend` (12px) with `paddingTop: 6` to prevent the legend from kissing the plot area.

---

### `num(v)` — safe numeric coercion (lines 150–153)

```js
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
```

Coerces any value to a finite number, defaulting to 0. Guards all value reads against `null`, `undefined`, and non-numeric strings throughout the file.

---

### `toCatRows(data, encoding)` — universal shape normalizer (lines 155–184)

The central adapter that handles every format the LLM backend may emit for single-series categorical data:

```js
function toCatRows(data, encoding) {
  // …
  const pick = (o) => {
    const label = o.label ?? o.name ?? o.source ?? o.category ?? o.entity ?? o.stage
                  ?? (xKey && o[xKey] != null ? o[xKey] : undefined);
    const value = o.value ?? o.count ?? o.failures ?? o.total
                  ?? (yKey && o[yKey] != null ? o[yKey] : undefined);
    return { label: cleanLabel(label ?? ''), value: num(value), integration: o.integration };
  };
}
```

Priority for shape detection:
1. `data.rows[]` (already tabular objects)
2. `data.series[]` (may be objects or `[label, value]` tuples)
3. `data.stages[]` (funnel shapes, `[label, count]` tuples)
4. `data` directly (if itself an array)

Label candidates: `label`, `name`, `source`, `category`, `entity`, `stage`, then `encoding.x` key. Value candidates: `value`, `count`, `failures`, `total`, then `encoding.y` key. Tuples (`Array.isArray(o)`) are parsed as `[label, value]`. All labels pass through `cleanLabel()` to strip leaked markdown. Rows where the resulting label is `''` are filtered out.

---

### `Empty()` and `Frame()` (lines 186–202)

`Empty` renders the `.rb-chart-empty` placeholder. `Frame` injects the stylesheet once and wraps children — deliberately renders *no* outer card (ChartBlock owns the card chrome to avoid nesting).

---

### `BarChartView` — horizontal sorted bars (lines 207–261)

```js
export function BarChartView({ data, encoding, citations, onOpenCitation }) {
  const rows = toCatRows(data, encoding).slice().sort((a, b) => b.value - a.value);
  // …
  const h = Math.max(132, rows.length * 44 + 16);
  const longest = rows.reduce((m, r) => Math.max(m, r.label.length), 0);
  const labelW = Math.min(168, Math.max(76, longest * 6.6 + 8));
  const maxChars = Math.max(10, Math.round((labelW - 8) / 6.6));
```

Key decisions:
- Data is always **sorted descending by value** before render (the longest bar is at top).
- **Dynamic height:** `max(132, rows.length × 44 + 16)` — each row gets 44px breathing room, minimum 132px.
- **Dynamic Y-axis gutter:** `labelW` is computed from the longest label character count at ~6.6px/char, capped at 168px and floored at 76px so bars always keep most of the horizontal width.
- **Tick truncation:** `maxChars` back-computed from `labelW` passed to `truncLabel()` on the Y-axis formatter; full label text is available in the tooltip.
- `barCategoryGap="28%"`, `barSize={16}`, `radius={[0, 5, 5, 0]}` (right-side rounded), `fill={c.accent}`.
- `LabelList` renders the compact value to the right of each bar in `c.muted`.
- Grid: vertical only (`horizontal={false}`), dashed `1 6`.

---

### `LollipopChartView` — thin-stem dot chart (lines 263–297)

Same data path as `BarChartView` (sorted descending). Renders a fully bespoke HTML layout — not recharts — because recharts has no native lollipop primitive:

```js
<div style={{ height: 2, width: `${(r.value / max) * 100}%`, background: withAlpha(c.accent, 0.45), borderRadius: 2 }} />
<span style={{ width: 11, height: 11, borderRadius: '50%', background: c.accent, marginLeft: -2,
               boxShadow: `0 0 0 3px ${withAlpha(c.accent, 0.16)}` }} />
```

Stem width is proportional to `value / max` (the row with the highest value fills 100%). The terminal dot (11×11px circle) has a 3px halo ring at 16% accent alpha. Values are right-aligned in 48px, `font-weight: 600`. Label column: 32% width, max 200px, ellipsis overflow; full text in `title` attribute.

---

### `ColumnChartView` — vertical bars (lines 299–348)

```js
const angled = rows.length > 4;
// …
angle={angled ? -22 : 0}
textAnchor={angled ? 'end' : 'middle'}
height={angled ? 54 : 26}
tickFormatter={(s) => truncLabel(s, angled ? 12 : 16)}
```

Data is **not pre-sorted** (column charts usually respect a natural order). Fixed height of 248px. Auto-angles X-axis tick labels at −22° when there are more than 4 categories to prevent overlap, with tighter truncation (12 vs 16 chars) to fit the rotated space. `maxBarSize={52}`, `radius={[5, 5, 0, 0]}` (top-rounded), `LabelList` above bars.

---

### `cohortFromCells(cells)` — version/outcome pivot (lines 360–389)

Pivots a flat list of `[version, outcome, count]` triples into one cohort row per version:

```js
for (const cell of cells) {
  const outcome = String(cell[1] ?? '').toLowerCase();
  // …
  if (outcome === 'failure' || outcome === 'failed' || outcome === 'error') {
    row.failures += count; row.classified += count;
  } else if (outcome === 'success' || outcome === 'successful' || outcome === 'ok' || outcome === 'passed') {
    row.successes += count; row.classified += count;
  }
  // neutral / unclassified → counted in total only, never the failPct denominator.
}
```

`failPct = failures / classified` (not `failures / total`). Neutral/unclassified events are deliberately excluded from the denominator to match the backend's `failure_pct` math and avoid diluting the failure rate with uncategorised noise. Insertion order is preserved via the `order` array for stable version sequencing.

---

### `toCohort(data)` — cohort shape adapter (lines 391–418)

Three input shapes are handled, in priority order:
1. `data.cells[]` — flat `[version, outcome, count]` triples → `cohortFromCells`.
2. `data.series[]` or `data.rows[]` where elements are arrays → treated as tuples → `cohortFromCells`.
3. `data.rows[]` or `data.series[]` of pre-aggregated objects with `version/failures/total/classified_total/failure_pct` fields. When `classified_total` is present it is used as the denominator (matching the backend); otherwise falls back to `total`. `failure_pct` is trusted from the backend when present; computed otherwise.

---

### `CohortBars({ …, stacked })` — shared grouped/stacked renderer (lines 420–448)

```js
const worstPct = Math.max(...rows.map((r) => r.failPct));
// …
<Cell key={r.version} fill={r.failPct >= worstPct && worstPct > 0 ? c.fail : withAlpha(c.fail, 0.55)} />
```

The worst-failure-rate version's failure bar gets full `c.fail` (= `--danger`); all other versions get a 55%-opacity tint. The success bar is always `c.success` (= `--success`). When `stacked=true`, both bars share `stackId="cohort"` and the failure bar loses its rounded top radius (the stacked shape is a single rectangle). Height: `max(212, rows.length × 60 + 56)`.

`GroupedBarChartView` and `StackedBarChartView` are thin wrappers that simply toggle the `stacked` prop:

```js
export function GroupedBarChartView(props) { return <CohortBars {...props} stacked={false} />; }
export function StackedBarChartView(props)  { return <CohortBars {...props} stacked />; }
```

---

### `toDonut(data, encoding)` — donut shape adapter (lines 463–477)

Accepts `data.series[]`, `data.rows[]`, or `data` directly (as an array). For each element: object forms read `source ?? label ?? name ?? category ?? integration ?? encoding.x` for the name and `count ?? value ?? encoding.y` for the value. Tuple forms (`Array.isArray(o)`) parsed as `[name, value]`. Filters out zero-value and nameless slices.

---

### `DonutChartView` — ring chart with centred total (lines 481–535)

```js
const colorOf = (s, idx) => (s.integration ? intColor(s.integration) : pal[idx % pal.length]);
const total = slices.reduce((sum, s) => sum + (s.value || 0), 0);
```

Key design decisions:
- If a slice carries `integration`, its color comes from `intColor()` — the golden-angle hue assignment for the 18 known integrations. Otherwise a 5-color categorical palette (`[accent, fail, success, neutral, muted]`) cycles.
- The donut hole centre carries the **formatted grand total** (`fmtCompact(total)`) + "total" label positioned via `position:absolute; inset:0` over the recharts SVG — answers "how many" at a glance.
- `innerRadius={54}`, `outerRadius={82}`, `paddingAngle={2}` when multiple slices, `strokeWidth={2}` in `c.canvas` color creates the gap between slices.
- Values key is a `<ul>` rendered to the right of the donut ring, each row containing a 9×9px rounded swatch, label (ellipsis overflow), and bold right-aligned value — wraps to a stacked layout at narrow widths via `flex-wrap`.

---

### `toFunnel(data)` — funnel shape adapter (lines 543–559)

Three input shapes:
1. `data.stages[[label, count]]` — array of tuples (primary).
2. `data.labels[]` + `data.counts[]` — parallel arrays.
3. `data.rows[]` — objects with `label ?? stage` and `value ?? count`.

---

### `FunnelChartView` — bespoke animated funnel (lines 561–598)

Recharts' own `FunnelChart` is not used because it discards the stage-to-stage drop percentage, which is the primary value of a funnel visualisation:

```js
const drop = prev != null && prev > 0
  ? Math.round(((prev - s.value) / prev) * 100) : null;
const pct = Math.max(0.06, s.value / max); // keep a sliver visible
const t = stages.length > 1 ? i / (stages.length - 1) : 0;
const fill = i === stages.length - 1 ? c.success : withAlpha(c.accent, 1 - t * 0.35);
```

- Each bar's **width** is proportional to `value / max`, floored at 6% so even a near-zero stage remains visible.
- Colour transitions: `withAlpha(c.accent, 1 - t × 0.35)` fades the accent by 35% from top to bottom to convey narrowing; the **final stage** is always `c.success` green.
- Drop % is computed as `(prev - current) / prev × 100`. Positive drops render in `--danger` red (`<b>−{drop}%</b>`); rare gains render in `--success` green.
- Animation: CSS `scaleX` from 0.4 → 1 (`rb-funnel-grow`, 0.42s), with a 70ms stagger per stage (`animationDelay: ${i * 70}ms`). Disabled under `prefers-reduced-motion`.

---

### `toTable(data, encoding)` — richest-shape table adapter (lines 605–636)

Tries shapes in descending richness order:
1. `data.rows[]` of plain objects → column union across all rows (preserves all fields the backend emitted).
2. `data.series[]` of plain objects → same column-union approach.
3. Falls back to `toCatRows(data, encoding)` → two columns (`encoding.x ?? 'Label'`, `encoding.y ?? 'Value'`).

Column labels are produced by `cleanLabel(key.replace(/_/g, ' '))` — underscores → spaces, markdown stripped.

---

### `TableView` — universal table renderer (lines 640–678)

```js
const isNumericVal = (v) => typeof v === 'number'
  || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
```

For each cell: the first column is always treated as the label (not right-aligned). All other columns that pass `isNumericVal` receive class `rb-num` (right-aligned, tabular-nums). If the first column's value is accompanied by an `integration` field, an `rb-table-dot` colour swatch is prepended using `intColor(r.integration)`. Object values fall back to `JSON.stringify`. `null/undefined` renders as `''`. Horizontal overflow is handled by `.rb-table-wrap { overflow-x: auto }`.

`TableView` is also the **default export**, so a bad `import catCharts from '...'` (default instead of named) still gets a working renderer.

---

## Data in → Data out

### Inputs (props from ChartBlock)

| Prop | Type | Source |
|---|---|---|
| `data` | object | `block.chart.data` — emitted by the LLM synthesizer; may contain `rows[]`, `series[]`, `stages[]`, `cells[]`, `labels[]`+`counts[]` |
| `encoding` | object | `block.chart.encoding` — optional `{ x: string, y: string }` keys naming the axis fields |
| `citations` | array | `block.citations[]` — citation references (accepted but not rendered here; ChartBlock owns the citation footer) |
| `onOpenCitation` | function | Citation-open callback (accepted but not called in catCharts; reserved for future use) |

### Outputs

Each renderer returns a React element tree rooted inside `<Frame>` (stylesheet injection + bare wrapper). The element tree contains:

- A recharts `<ResponsiveContainer>` wrapping a `<BarChart>` or `<PieChart>` (for all except `LollipopChartView` and `FunnelChartView` which are pure HTML/CSS)
- Or, for `LollipopChartView`: a flex column of div rows
- Or, for `FunnelChartView`: a `.rb-funnel` flex column with animated `.rb-funnel-bar` divs
- Or, for `TableView`: a `.rb-table-wrap > table.rb-table`
- Falls back to `<Empty />` (`<div class="rb-chart-empty">`) when normalised data is empty

No state mutations. No API calls. No writes to any store or table.

---

## The moat

**Defensive data normalisation without hallucination.** The LLM synthesizer can emit chart data in multiple shapes (`rows`, `series`, `stages`, `cells`, tuples, pre-aggregated objects) because different investigation queries produce structurally different outputs. `toCatRows`, `toCohort`, `toFunnel`, and `toTable` absorb all of these without ever inventing a series or defaulting a missing value to a plausible-but-wrong number. The `num(v)` coercion defaults to `0` (not a mean or a median), and empty data renders the `<Empty>` placeholder rather than a misleading zero-bar chart.

**Failure-rate honesty (cohort charts).** `cohortFromCells` and `toCohort` explicitly exclude neutral/unclassified events from the failure-rate denominator. This directly mirrors the backend's `failures / classified` math rather than the simpler `failures / total`. A competitor who renders `failures / total` would systematically understate failure rates when a significant fraction of events are unclassified — a subtle but meaningful error for a PM interpreting a release-cohort chart.

**Cross-integration colour identity.** Donut slices and table rows carrying `integration` metadata get `intColor(integration)` — the same golden-angle hue assignments used in the KG explorer, the investigation timeline, and the ImpactCharts. A PM who has learned "orange = sentry, blue-green = stripe" from the KG graph carries that colour vocabulary into every chart in the report without re-learning. This is only possible because all visual layers share `vizTheme.INT_COLORS`.

**Theme fidelity at SVG draw time.** recharts renders to SVG and cannot read live CSS custom properties. `chartPalette()` calls `getComputedStyle(document.documentElement)` on each render and resolves the full design-token set (`--accent`, `--danger`, `--success`, `--ink-*`, `--hairline`, `--pearl`) to concrete hex/hsl values, then caches per theme. The cache key is `document.documentElement.getAttribute('data-theme')`, so a theme flip (dark ↔ light) automatically invalidates the cache and produces correct chart colours on the next render — with no manual wiring.

**Cost principle.** All rendering is client-side React/SVG with zero LLM calls. The LLM produces the data once during investigation; the charts are pure presentation of that grounded data. The expensive work (hypothesis generation, jury scoring, evidence measurement) is upstream; the chart layer costs nothing per render.

**The bespoke funnel (no recharts FunnelChart).** The decision to implement `FunnelChartView` as custom HTML rather than using recharts' built-in `FunnelChart` prevents a silent loss of the most analytically valuable piece of funnel data: the stage-to-stage drop percentage. recharts' funnel primitive does not expose this. A report that shows "Add-to-Cart: 427 → Checkout: 244 → Purchase: 138" without "−43% → −43%" tells a PM far less than one that does.

---

## Website angle

- **"Every chart in the report is grounded data, never a guess"** — the investigation engine measures real event counts from the knowledge graph (scale-verified at 917k rows); the charts are read-only renderers of that grounded output. The cohort chart's failure rate uses `failures / classified` (matching the backend exactly), so numbers on screen match numbers in the evidence table — no rounding artifacts, no invented baselines.

- **"Dark and light, 18 integrations, one colour vocabulary"** — integration colours are consistent across the KG graph explorer, the investigation timeline, and every chart type, because all visual layers share the same `vizTheme` token layer. PMs instantly recognise Stripe vs Sentry data at a glance regardless of which chart type is active.

- **"One report, eight chart types, one click to switch"** — `ChartBlock`'s `ChartSwitcher` lets a PM flip the same grounded data between bar, column, donut, funnel, lollipop, stacked, grouped, or table views without re-running the investigation, because all eight renderers in `catCharts.js` accept the same normalised `data` prop.
