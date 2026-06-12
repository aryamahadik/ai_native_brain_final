# lineCharts.js — Time-series chart renderers and chart-switcher control for the dynamic report

**Location:** `frontend/components/report/charts/lineCharts.js` · **Subsystem:** Frontend — Report Charts (recharts wrappers) · **~664 lines** · **Next.js frontend** (React 19, `'use client'`)

---

## What it is

`lineCharts.js` provides the four time-series recharts renderers (`LineChartView`, `AnnotatedLineChartView`, `AreaChartView`, `StepChartView`) that display the AI Investigator's evidence data—event counts, metric trends, failure spikes—as interactive charts inside the dynamically composed case-file report. It also defines the `ChartSwitcher` control that lets users swap between all chart representations of the same data in one click, and exports `CHART_ICONS` plus helpers used by every other chart family in the report (categorical charts included). All four curve variants share a single `useSeries` normalization hook and identical axis/grid/tooltip setup, so `ChartSwitcher` can transparently swap between them without reshaping data.

---

## Where it sits

**Upstream (what calls these components):**
- `ChartBlock` (the parent in `frontend/components/report/charts/`) receives a `block.chart` descriptor from the LLM-composed report payload and dispatches to the correct renderer. `ChartBlock` also owns the outer styled-jsx tokens that `.rb-switch-*` classes resolve against.
- The `block.chart.type` field from the synthesized report determines which variant is rendered; `ChartBlock` passes the LLM-emitted `data` and `encoding` props through.

**Siblings:**
- `catCharts.js` (categorical bar/column/donut/funnel/lollipop/table renderers) imports `CHART_ICONS`, `chartIcon`, `chartTypeLabel`, `ChartSwitcher` from this file — making `lineCharts.js` the shared icon/switcher registry for the entire report chart system.

**Downstream (what these components use):**
- `@/components/viz/vizTheme` — `chartPalette`, `withAlpha`, `cleanLabel`, `fmtTime`, `CHART_FONTS`, `CHART_TNUM`, `fmtCompact`. These resolve live CSS design tokens to concrete RGB/HSL values at render time because recharts paints to SVG and cannot read CSS custom properties directly.
- `recharts` — `Line`, `Area`, `LineChart`, `AreaChart`, `CartesianGrid`, `XAxis`, `YAxis`, `ReferenceLine`, `ReferenceDot`, `ResponsiveContainer`, `Tooltip`.
- React hooks: `useCallback`, `useEffect`, `useId`, `useMemo`, `useRef`, `useState`.

**Data flow position:**
The report is assembled by the LLM synthesis stage (R10 in the RJR algorithm) which emits structured `block` objects including `chart` descriptors with `type`, `data.series`, `data.y_label`, and `encoding`. These arrive over SSE at the frontend, are rendered by `CaseReport.js` → `ChartBlock` → the appropriate chart view here. No DB reads or API calls happen in this file; it is a pure presentational layer over data already retrieved and grounded by the Investigator.

---

## Code walkthrough

### Module-level comment (lines 1–17)

The file header documents the four chart types (`line`, `annotated_line`, `area`, `step`), the expected data shape (`series:[{time, value, label, source, ref, integration, is_pivot, pivot}]`, `y_label`), and the encoding contract (`{x:"time", y:"value", color:"source"|"integration", annotations:[{at:ISO,label}]}`). It notes the key design decision: all four types render the *same* series data structure—only the recharts mark and deploy/pivot emphasis differ, enabling the `ChartSwitcher` to swap with no data reshape.

### STROKE and SOLID constants (lines 32–33)

```js
const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' };
const SOLID = { fill: 'currentColor', stroke: 'none' };
```

Shared SVG attribute objects spread onto all inline icon `<path>` and `<rect>` elements. `currentColor` means all icons track the parent button's ink color automatically, giving correct rendering in both dark and light themes without any theme-check logic.

### `CHART_ICONS` (lines 35–110)

An object mapping every chart type string to a bespoke 14×14 SVG glyph. Types defined: `line`, `annotated_line`, `area`, `step`, `bar`, `grouped_bar`, `stacked_bar`, `column`, `donut`, `funnel`, `lollipop`, `table`. Each SVG uses a `16×16` viewBox at `width="14" height="14"` and `aria-hidden="true"`. The glyphs are not sprite-mapped—they are deliberately hand-drawn minimal paths that visually represent each chart type:

- `line`: a two-segment zigzag path
- `annotated_line`: the same line plus a vertical dashed stroke representing a change marker
- `area`: a filled polygon with the line on top
- `step`: a staircase path using horizontal-then-vertical segments
- `bar`, `grouped_bar`, `stacked_bar`: combinations of `<rect>` elements at varying opacities
- `donut`: a `<circle>` with a partial-arc overlay at `opacity="0.45"`
- `funnel`: a pentagon path narrowing downward
- `lollipop`: three vertical stems with solid circles on top
- `table`: a rectangle with cross-dividers

These icons are exported and consumed by `catCharts.js` and `ChartSwitcher`, making this file the single icon registry for all chart types in the report.

### `TYPE_LABEL` (lines 112–116)

A plain object mapping type keys to human-readable display strings (e.g., `annotated_line` → `'Annotated line'`). Used by `chartTypeLabel()`.

### `CARET_ICON` and `CHECK_ICON` (lines 119–128)

Two more inline SVGs: a downward-pointing 10×10 chevron used as the ChartSwitcher trigger caret, and a 12×12 checkmark used to mark the active chart type in the open menu. Both use `currentColor`.

### `chartIcon(type)` (lines 130–132)

```js
export function chartIcon(type) {
  return CHART_ICONS[type] || CHART_ICONS.table;
}
```

Safe lookup with `table` as fallback for unknown types.

### `chartTypeLabel(type)` (lines 133–135)

```js
export function chartTypeLabel(type) {
  return TYPE_LABEL[type] || cleanLabel(String(type || '').replace(/_/g, ' '));
}
```

Returns the registered label, or a `cleanLabel`-sanitized version of the type string (underscore-to-space) for unknown types.

### `FONT` and `TNUM` constants (lines 141–145)

```js
const FONT = {
  tick: CHART_FONTS.tick, label: CHART_FONTS.axisLabel,
  tipLabel: CHART_FONTS.tipLabel, tipBody: CHART_FONTS.tipBody,
};
const TNUM = CHART_TNUM;
```

Resolves font sizes from `vizTheme.CHART_FONTS` (`tick=11.5`, `axisLabel=11`, `tipLabel=11`, `tipBody=13`) into a local constant. `TNUM = 'tabular-nums'` is applied to every numeric text element so figures align vertically in the narrow chat column. `TIP_RADIUS = 11` matches the app's `--r-md` CSS variable for consistent popover rounding.

### `tooltipProps(c)` (lines 149–165)

Returns a recharts `<Tooltip>` props object. Sets:
- `cursor`: a dashed stroke at `withAlpha(c.muted, 0.35)` — a quiet hairline crosshair
- `contentStyle`: panel background, 1px border, `TIP_RADIUS` border-radius, `tipBody` font size, `boxShadow: 'var(--shadow-pop)'`, `fontVariantNumeric: TNUM`
- `labelStyle`: muted color, `tipLabel` size
- `itemStyle`: ink color, `tipBody` size

This matches the `ImpactCharts` tooltip so the full report reads as a single visual system.

### `useSeries(data)` (lines 169–187)

```js
function useSeries(data) {
  return useMemo(() => {
    const series = Array.isArray(data?.series) ? data.series : [];
    return series.map((d, i) => {
      const t = d?.time ? new Date(d.time).getTime() : NaN;
      return {
        i,
        time: d?.time ?? null,
        t: Number.isNaN(t) ? i : t,
        value: typeof d?.value === 'number' ? d.value : Number(d?.value) || 0,
        label: cleanLabel(d?.label || ''),
        source: d?.source || d?.integration || '',
        ref: d?.ref || null,
        isPivot: !!d?.is_pivot,
        pivot: d?.pivot || null,
      };
    });
  }, [data]);
}
```

The single data normalization step for all four chart variants. Key behaviors:
- `t`: ISO timestamp parsed via `new Date(...).getTime()` → numeric epoch milliseconds. If the timestamp is invalid/missing, falls back to the array index `i` so the chart still renders sequentially even with bad time data.
- `value`: coerces strings to numbers via `Number(...)`, defaulting to `0` to avoid NaN in the recharts domain.
- `label`: run through `cleanLabel()` to strip any LLM-emitted markdown (bold, backticks, headers, links) from display text — important because the synthesis LLM can emit markdown-formatted labels.
- `source`: prefers `d.source`, falls back to `d.integration` for cross-tool attribution.
- `isPivot` / `pivot`: flags pivot points (first_signal / change / impact moments) for visual emphasis via `PivotDots`.

### `CurveTooltip` (lines 189–218)

A custom recharts tooltip content component. Renders a styled `<div>` with:
- **Header line**: `fmtTime(row.time)` + optionally `· {row.source}` in muted color
- **Value line**: `row.value` in bold + if `row.isPivot && row.pivot`, an accented span showing `cleanLabel(row.pivot.replace(/_/g, ' '))`
- **Label line** (if present): `row.label` truncated to 120 characters with an ellipsis

The truncation `row.label.length > 120 ? ... : ...` prevents very long LLM-emitted signal labels from blowing out the tooltip in the narrow column.

### `dateTickFmt(showTime)` (lines 225–234)

```js
function dateTickFmt(showTime) {
  return (v) => {
    const iso = new Date(v).toISOString();
    if (showTime) return fmtTime(iso);
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso.slice(5, 10)
      : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };
}
```

Returns a tick formatter. When `showTime=true` (short spans, see `spansHours`), delegates to `fmtTime` for a full timestamp. When `showTime=false`, formats as `"Mar 15"` using `toLocaleDateString` — shorter, packing more ticks into a narrow axis. Falls back to `iso.slice(5, 10)` (the `MM-DD` segment) if the date is unparseable.

### `axes(c, rows, opts)` (lines 236–269)

The shared `CartesianGrid`, `XAxis`, and `YAxis` definition used by all four chart variants. Key configuration:
- `CartesianGrid`: `strokeDasharray="1 6"` (a very faint dotted horizontal grid), vertical lines disabled — minimal chrome.
- `XAxis`: `type="number"`, `scale="time"`, `domain` pinned to `[rows[0].t, rows[rows.length-1].t]` (prevents recharts from expanding the domain). `minTickGap={48}` prevents label crowding at narrow widths. `axisLine={false}`, `tickLine={false}` remove visual clutter.
- `YAxis`: `allowDecimals={false}` (counts are always integers), `tickFormatter={fmtCompact}` (abbreviates large numbers as `1.2k`, `3.4M`), `width={34}` — a slim fixed gutter.
- Both axes use `fill: c.axis` (resolved `--ink-4`) and `fontSize: FONT.tick` with `fontVariantNumeric: TNUM`.

### `AxisCaption({ label })` (lines 274–277)

Renders the y-axis label as a plain `<div className="rb-line-ycap">` above the chart instead of recharts' built-in rotated label, which collides with ticks in a slim column. Returns `null` if no label is provided.

### `PivotDots({ rows, c })` (lines 280–295)

Filters rows where `r.isPivot === true` and renders a `<ReferenceDot>` at each pivot position: `r=4.5`, `fill={c.accent}`, `stroke={c.canvas}`, `strokeWidth={2}`, `isFront`. This visually marks the "first signal", "change point", or "impact moment" on the curve — key anchors that connect the chart to the Investigator's narrative timeline.

### `AnnotationLines({ annotations, c })` (lines 297–327)

Renders deploy/change vertical markers from `encoding.annotations[].at` (ISO timestamps). Logic:
- Maps each annotation to a numeric epoch via `new Date(a.at).getTime()`, filtering out `NaN`.
- Renders a `<ReferenceLine>` per timestamp: `stroke={withAlpha(c.fail, 0.5)}` (semi-transparent danger color), `strokeDasharray="3 4"`, `strokeWidth={1}`.
- Only the **first** marker gets a label: if there is more than one, it says `"N changes"`, otherwise `"change"`. Positioned `insideTopLeft` with `offset: 6`. Subsequent markers are unlabeled to avoid overplotting.
- Comment explains the design choice: in a narrow column, multiple labeled dashed lines "turn to mush." The tooltip and timeline carry the details; the lines are purely structural anchors.

### `MARGIN` and `CHART_H` (lines 331–332)

```js
const MARGIN = { top: 14, right: 14, bottom: 2, left: 0 };
const CHART_H = 248;
```

Fixed chart margins and height. `top: 14` and `right: 14` give room for pivot/annotation labels and the last tick; `left: 0` lets the `YAxis width` handle the gutter.

### `spansHours(rows)` (lines 336–341)

```js
function spansHours(rows) {
  if (rows.length < 2) return true;
  const ts = rows.map((r) => r.t).filter((n) => Number.isFinite(n));
  if (ts.length < 2) return true;
  return (Math.max(...ts) - Math.min(...ts)) <= 3 * 24 * 3600 * 1000;
}
```

Returns `true` if the series spans ≤3 days. Used to switch `dateTickFmt` between time-of-day labels (short spans) and date labels (longer spans). Threshold: `3 * 24 * 3600 * 1000` milliseconds.

### `LineShell({ yLabel, height, children })` (lines 346–356)

The shared outer HTML wrapper for all four chart variants. Renders:
1. `<LineStyle />` (injects CSS once into the document head)
2. `<AxisCaption label={yLabel} />` (the y-axis title above the chart)
3. `<ResponsiveContainer width="100%" height={height}>` wrapping the child recharts element

All four exported chart views delegate to this wrapper, guaranteeing identical padding and the de-bordered canvas look.

### `LINE_CURVE` constant (lines 358–365)

```js
const LINE_CURVE = {
  type: 'monotone',
  dataKey: 'value',
  strokeWidth: 2.25,
  dot: false,
  isAnimationActive: true,
  animationDuration: 460,
};
```

Spread onto every `<Line>` and `<Area>` element. `type: 'monotone'` uses cubic interpolation for smooth curves. `dot: false` suppresses per-point dots (too noisy on a dense series). `strokeWidth: 2.25` is slightly over 2px for crispness on retina displays. Animation is 460ms — fast enough to feel snappy, slow enough for the user to follow. `StepChartView` overrides `type` to `"stepAfter"`.

### `LineChartView({ data })` (lines 367–384)

The base line chart. Calls `useSeries(data)`, resolves `chartPalette()`, renders inside `LineShell`. The recharts tree: `LineChart` → `axes(c, rows, {showTime})` → `Tooltip` → `Line` (with `stroke={c.accent}`) → `PivotDots`. Active dot: `r: 4.5`, accent fill, canvas stroke.

### `AnnotatedLineChartView({ data, encoding })` (lines 386–404)

Same as `LineChartView` but:
- Height is `CHART_H + 14` (262px) to give extra room for the annotation labels.
- Margin top is `24` instead of `14`.
- Inserts `<AnnotationLines annotations={encoding?.annotations} c={c} />` before the `<Line>`.

`encoding?.annotations` is an array of `{at: ISO, label: string}` objects emitted by the LLM synthesis stage marking deployment timestamps or notable change points. This is the chart variant chosen when the LLM has correlated the metric trend with a specific deploy event.

### `AreaChartView({ data })` (lines 406–432)

Area chart with a vertical SVG gradient fill. Uses `useId()` to generate a collision-safe `id` for the `<linearGradient>` (the `:` characters from React's `useId` are stripped via `.replace(/[:]/g, '')`):
- Gradient: `stopColor={withAlpha(c.accent, 0.30)}` at 0% → `withAlpha(c.accent, 0.01)` at 100%.
- Uses `<AreaChart>` + `<Area {...LINE_CURVE} fill={url(#fillId)} />`.

The fade-to-transparent gradient prevents the fill from looking like a solid block while still communicating the area-under-curve context.

### `StepChartView({ data })` (lines 434–452)

Identical to `LineChartView` except `LINE_CURVE` is spread with `type="stepAfter"` override — for metrics that are discrete state values (e.g., `status` fields, version numbers) where a step function is semantically more accurate than a smooth interpolation.

### `LineStyle` / `LINE_STYLE_CSS` (lines 455–474)

```js
function LineStyle() {
  if (typeof document !== 'undefined' && !document.getElementById(LINE_STYLE_ID)) {
    const el = document.createElement('style');
    el.id = LINE_STYLE_ID;
    el.textContent = LINE_STYLE_CSS;
    document.head.appendChild(el);
  }
  return null;
}
```

Injects a `<style id="rb-linecharts-style">` tag once into the document `<head>` on first render. CSS defines:
- `.rb-linechart { width: 100%; }` — full-width container
- `.rb-line-ycap` — the axis caption: `--t-2xs` font, `--ink-3` color, 8px bottom margin
- Focus outline suppression on `.recharts-surface:focus` and `.recharts-wrapper:focus` — the report drives focus from its own keyboard controls, so recharts' default SVG outlines are removed

The idempotent guard (`!document.getElementById(LINE_STYLE_ID)`) prevents duplicate injection on re-renders or hot module replacement.

### `ChartSwitcher({ types, active, onPick })` (lines 487–663)

A controlled ghost-button + popover menu that lets the user swap the active chart type. Architecture:

**State:** single `open: boolean` managed by `useState`.

**Refs:** `rootRef` (the container `<div>`) used for click-outside detection; `triggerRef` for programmatic focus return on close.

**`close(refocus)`** (lines 494–498): sets `open=false`, optionally restores focus to the trigger button — important for keyboard accessibility.

**Click-outside + Escape handler** (lines 500–517): a `useEffect` that fires only when `open=true`. Attaches `mousedown` (not `click`) to the document to detect taps outside `rootRef`, and a `keydown` listener for `Escape` with `e.stopPropagation()`. Cleans up both listeners on effect teardown.

**Guard:** `if (list.length < 2) return null` — the switcher renders nothing when there is only one chart type, preventing a useless single-item menu.

**Trigger button** (lines 528–542): `aria-haspopup="menu"`, `aria-expanded={open}`, `aria-controls={menuId}` (when open), and an `aria-label` that reads the current type name for screen readers. Shows: the active type's glyph (`chartIcon(active)`) + label (`chartTypeLabel(active)`) + caret. The caret rotates 180° via CSS when `aria-expanded='true'`.

**Menu** (lines 544–563): `role="menu"`, each item is `role="menuitemradio"` with `aria-checked={on}`. Active item gets `.rb-switch-item--on` styling (accent color + accent-weak background). Check icon appears only on the active item. Clicking an item calls `pick(t)` which calls `onPick?.(t)` only if the type is different from active, then closes the menu.

**Scoped styles** (lines 568–660):
- `.rb-switcher`: `position: relative` so the menu positions against the trigger
- `.rb-switch-trigger`: pill shape (`border-radius: var(--r-pill, 999px)`), ghost style, `font-weight: 550`
- `.rb-switch-menu`: `position: absolute; right: 0; left: auto` — anchored to the trigger's right edge and extends leftward, so it never spills off the right of a narrow chat column. `min-width: 184px`, `max-width: min(240px, 84vw)`. Enter animation: `rb-switch-pop` (`opacity 0→1`, `translateY(-4px)→0`, `scale .98→1`) over `var(--dur-1, .15s)`.
- `@media (prefers-reduced-motion: reduce)`: suppresses the pop animation and caret transition.

---

## Data in → Data out

### Inputs (props)

| Prop | Type | Description |
|------|------|-------------|
| `data.series` | `Array<{time: ISO string, value: number, label: string, source: string, integration: string, is_pivot: boolean, pivot: string, ref: string}>` | The time-series data points from the LLM-synthesized report block |
| `data.y_label` | `string` | The y-axis caption (e.g., "Failed charges", "Error rate") |
| `encoding.annotations` | `Array<{at: ISO string, label: string}>` | Deploy/change markers, used by `AnnotatedLineChartView` only |
| `types` (ChartSwitcher) | `string[]` | All available chart type keys for the current block |
| `active` (ChartSwitcher) | `string` | Currently displayed chart type key |
| `onPick` (ChartSwitcher) | `function(type: string)` | Callback invoked when user selects a new type |

### Outputs

| Output | Description |
|--------|-------------|
| Rendered SVG via recharts | An interactive time-series chart (line/area/step + annotations) at 248px height inside a 100%-wide responsive container |
| `CurveTooltip` on hover | A positioned panel showing timestamp, source integration, value, pivot label, and signal label (truncated to 120 chars) |
| `ChartSwitcher` UI | A ghost pill button + popover menu for switching chart types in-place without data reload |
| `CHART_ICONS` (exported) | Used by `catCharts.js` and any other consumers to render chart-type glyphs |
| `chartIcon(type)` / `chartTypeLabel(type)` (exported) | Helper functions for icon lookup and display label formatting |

---

## The moat

**1. Grounding without re-querying.** The chart data (`series`, `annotations`, pivot flags) is derived entirely from the Investigator's grounded survivors — nodes that passed the EmbeddingGemma cosine gate, the ministral-3b jury consensus, and the DeBERTa-NLI entailment check. The chart renderer never queries a database or calls an LLM: it visualizes evidence already certified through the hallucination firewall. A `PivotDot` on the curve corresponds to a real KG node with a real provenance receipt, not an inferred annotation.

**2. Markdown sanitization at the render layer.** `useSeries` applies `cleanLabel()` to every series label and `CurveTooltip` does the same to pivot labels. `cleanLabel` is the JS twin of `brain/read/casefile.strip_md` and strips bold markers, backticks, link syntax, and headers. This prevents LLM-emitted markdown from appearing as literal `**text**` strings on chart tooltips — a class of display corruption that would undermine user trust in the AI output. The fix is local to the render path and requires no upstream change to the synthesis model.

**3. CSS token resolution without global state.** recharts renders to SVG/canvas and cannot read CSS custom properties at draw time. `chartPalette()` re-reads the live design tokens via `getComputedStyle` on every render (with a theme-keyed cache in `vizTheme.readTokens`), so the chart colors track `--accent`, `--danger`, `--ink-*` correctly in both dark and light themes without any theming prop threading. The alternative — hardcoded colors — would break on theme switch and require per-theme chart color overrides throughout the codebase.

**4. Uniform visual language across cross-integration data.** The same `axes()`, `tooltipProps()`, `FONT`, and `MARGIN` constants are used by all four curve variants and are designed to match `ImpactCharts.js`. A PM reading the report sees a single coherent visual system regardless of whether the data came from Stripe, Mixpanel, or Sentry — the charts don't shout about their source, they show the pattern.

**5. Narrow-column discipline.** Explicit decisions prevent the chart from becoming illegible in the ~480px chat column: `minTickGap={48}` prevents axis crowding, `fmtCompact` abbreviates large numbers in the 34px y-gutter, `AnnotationLines` labels only the first marker (not all N), `CurveTooltip` truncates labels at 120 chars, `spansHours()` switches between time and date tick labels based on data span, and the `ChartSwitcher` menu anchors right-to-left to prevent viewport overflow. These are not default recharts behaviors — each is a deliberate product decision.

**6. Accessible switcher with zero overhead.** `ChartSwitcher` uses standard ARIA roles (`menu`, `menuitemradio`, `aria-checked`, `aria-expanded`, `aria-haspopup`) and keyboard handling (Escape closes, focus returns to trigger) in a ~180-line self-contained component. The chart type swap is instant — the same normalized `rows` array is passed to all four variants, so switching is a pure re-render with no fetch, no normalization re-run (the `useSeries` memo only re-runs if `data` changes).

---

## Website angle

- **"Every chart in the case file is grounded."** The timeline annotated with deploy markers and pivot dots is not decorative — each marked point corresponds to a KG node that survived a multi-stage evidence filter (cosine gate + LLM jury + NLI entailment). The visual and the written conclusion reference the same certified facts.

- **"One visual system across all 18 integrations."** Stripe charges, Mixpanel event counts, Sentry error rates, and Datadog metrics all render through the same chart primitives, color palette, and typography scale. PMs see pattern, not tool noise — the investigation report reads as a single document, not a collage of integration dashboards.

- **"Switch from line to area to step in one click — same data, instant."** The `ChartSwitcher` ghost control lets users choose the representation that makes the pattern clearest (step for discrete state changes, area for volume context, annotated line for deploy correlation) without re-running any query, re-fetching any data, or losing context.
