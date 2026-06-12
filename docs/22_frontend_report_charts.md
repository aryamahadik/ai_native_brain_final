# Frontend · Report Charts (recharts wrappers)

## Thesis

The report charts subsystem is the presentation contract between the AI Investigator's grounded evidence output and a PM's eyes. When the RJR pipeline completes — having run every signal through an EmbeddingGemma cosine gate, a ministral-3b jury swarm, and a DeBERTa-NLI entailment check — the LLM synthesizer (R10) emits structured `block.chart` descriptors as part of the dynamically composed case file. This subsystem renders those descriptors faithfully using recharts primitives and one bespoke SVG funnel, across twelve distinct chart types (eight categorical, four time-series) that share a single design-token resolution layer, a single icon registry, and a single colour vocabulary spanning all 18 integrations. The moat is not the chart types themselves but three non-obvious guarantees: (1) no number is ever invented — every adapter defaults missing values to `0` or an `<Empty>` placeholder, never a plausible mean; (2) the failure-rate denominator uses `failures / classified` (matching the backend's `evidence_tools` math exactly), so the cohort chart never understates a release's error rate by diluting with uncategorised noise; and (3) because recharts paints to SVG and cannot read live CSS custom properties, `chartPalette()` resolves the full Apple-token design system (`--accent`, `--danger`, `--ink-*`, `--pearl`, `--hairline`) to concrete values at render time with a theme-keyed cache, so dark-to-light flips produce instantly correct chart colours with no prop threading. A PM who has learned "orange = sentry, blue-green = stripe" from the KG graph explorer carries that colour vocabulary into every chart in the report — all visual layers share `vizTheme.INT_COLORS`.

---

## Architecture & data flow

```
RJR pipeline (R10 synthesis)
  └─ LLM emits structured block.chart descriptors over SSE
       ├─ type: "line" | "annotated_line" | "area" | "step"
       │         | "bar" | "lollipop" | "column"
       │         | "grouped_bar" | "stacked_bar" | "donut"
       │         | "funnel" | "table"
       ├─ data: { series[] | rows[] | stages[] | cells[] | labels[]+counts[] }
       └─ encoding: { x, y, annotations[] }
                          │
                   CaseReport.js
                          │
                   SectionBlock
                          │
                   ChartBlock.js  ← owns card chrome, ChartSwitcher, citation footer
                    │        │
                    │        └─ import * as Cat from '../charts/catCharts'
                    │               RENDERERS[block.chart.type] → one of 8 exports
                    │
                    └─ import line chart views from '../charts/lineCharts'
                               RENDERERS[block.chart.type] → one of 4 exports
                                        │
                                   vizTheme
                                   (chartPalette / intColor / withAlpha /
                                    cleanLabel / fmtCompact / CHART_FONTS / CHART_TNUM)
                                        │
                                   recharts SVG → browser DOM
```

**Shared infrastructure (no DB reads, no API calls in this layer):**

1. `vizTheme` — single source of colour truth; `chartPalette()` resolves live CSS tokens on every render (theme-keyed cache); `intColor()` assigns golden-angle hues to the 18 known integrations deterministically.
2. `CHART_FONTS` / `CHART_TNUM` — pixel sizes and `tabular-nums` imported by both files from `vizTheme`; SVG cannot inherit CSS font properties so this resolves the type scale once.
3. `ChartSwitcher` (exported from `lineCharts.js`) — the ghost-pill + popover that `ChartBlock` mounts for every chart block; consumes `CHART_ICONS` from the same file. `catCharts.js` imports `CHART_ICONS`, `chartIcon`, `chartTypeLabel`, and `ChartSwitcher` from `lineCharts.js`, making `lineCharts.js` the single icon/switcher registry for the entire report chart system.
4. One-shot CSS injection — both files inject a `<style>` tag idempotently by `id` on first mount (`rb-catcharts-style` / `rb-linecharts-style`), bypassing styled-jsx's babel transform limitation on externally declared string templates.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`catCharts.js`](files/frontend_report_charts/catCharts.md) | Eight categorical renderers: horizontal bar, lollipop, column, grouped bar, stacked bar, donut, funnel, table | `failures / classified` denominator and multi-shape normalizers that default to `0`, never a fabricated value |
| [`lineCharts.js`](files/frontend_report_charts/lineCharts.md) | Four time-series renderers (line, annotated line, area, step) + `ChartSwitcher` + shared `CHART_ICONS` registry | `useSeries` memo normalizes all four variants identically so type-switching is a pure re-render with no fetch; `cleanLabel` strips LLM markdown at the render layer |

---

## Deep dive

### `catCharts.js`

This file is the categorical presentation layer for the investigator's discrete evidence: release cohort failure rates, integration-level event counts, conversion funnels, multi-field comparison tables. Its public surface is eight named exports all sharing the signature `({ data, encoding, citations, onOpenCitation }) => JSX`. The central intelligence is in four shape adapters — `toCatRows`, `toCohort`, `toFunnel`, `toTable` — that absorb every format the LLM synthesis stage can emit (`rows[]`, `series[]`, `stages[]`, `cells[]`, parallel `labels+counts` arrays, `[label,value]` tuples) without ever inventing a value. The safe numeric coercion `num(v) = Number.isFinite(n) ? n : 0` is the concrete guarantee: a missing count becomes zero, not a mean or a median.

The cleverest single design in the file is `cohortFromCells`: when computing failure rate for a release cohort, it explicitly excludes neutral/unclassified events from the denominator (`failPct = failures / classified`, not `failures / total`). This matches the backend's `evidence_tools.classify_events` math exactly. A competitor who renders `failures / total` systematically understates release error rates when a significant fraction of events carry unknown outcomes — a subtle but PM-visible error for a v2.2.1 post-mortem. `CohortBars` reinforces this by painting the worst-failure-rate version in full `--danger` red and all others at 55% opacity, so the outlier is instantly legible.

`FunnelChartView` is implemented as bespoke animated HTML (CSS `scaleX` from 0.4→1, 0.42s, 70ms per-stage stagger, `prefers-reduced-motion` guard) rather than recharts' native `FunnelChart` because the native primitive silently drops the stage-to-stage drop percentage — `(prev − current) / prev × 100` — which is the primary analytical value of a funnel. The final stage is always rendered in `c.success` green, making the surviving cohort immediately identifiable. Every stage with a drop renders the percentage in `--danger` red; rare gains render in `--success` green.

### `lineCharts.js`

This file handles the temporal dimension of an investigation: error-rate spikes, charge volume collapses, metric trends, deployment correlation. Four chart variants (`LineChartView`, `AnnotatedLineChartView`, `AreaChartView`, `StepChartView`) share a single `useSeries(data)` hook that normalizes the LLM-emitted `series[]` into a stable internal shape: ISO timestamps parsed to epoch milliseconds (with index fallback for invalid times), values coerced via `Number(...)` with a `0` default, labels run through `cleanLabel()` to strip markdown the synthesis model may have emitted, and `isPivot`/`pivot` flags preserved for `PivotDots`. Because all four variants consume the same `rows` array from the same `useMemo`, `ChartSwitcher` switching is a pure re-render — no fetch, no normalization re-run.

The most defensible piece is `AnnotationLines`: it marks deployment timestamps from `encoding.annotations[].at` as `<ReferenceLine>` elements in danger-red dashed strokes, but labels **only the first marker** — subsequent ones are silent anchors. The explicit comment explains: in a 480px chat column, multiple labeled dashed lines collapse into visual noise; the tooltip and timeline carry per-event details. This is the narrow-column discipline that runs throughout the file: `minTickGap={48}` prevents tick crowding, `fmtCompact` abbreviates large numbers in the 34px y-gutter, `CurveTooltip` truncates labels at 120 chars, `spansHours()` (threshold: 3 × 24 × 3600 × 1000 ms) switches between time-of-day and calendar-date tick labels based on data span, and the `ChartSwitcher` menu anchors right-to-left via `right: 0; left: auto` to never spill past the viewport edge.

`ChartSwitcher` is the shared typeswapping control across the whole report. It is a ~180-line self-contained component with full ARIA semantics (`role="menu"`, `role="menuitemradio"`, `aria-checked`, `aria-expanded`, `aria-haspopup`), click-outside detection on `mousedown` (not `click`, to fire before focus events), Escape handling with `stopPropagation`, and focus return to the trigger on close. The guard `if (list.length < 2) return null` prevents a useless single-item menu. The enter animation (`rb-switch-pop`: opacity + translateY + scale over `var(--dur-1, .15s)`) is suppressed under `prefers-reduced-motion`.

---

## Moats in this subsystem

- **No fabricated values.** `num(v)` defaults to `0`; all adapters filter nameless/zero rows and fall back to `<Empty>`. The investigation data is grounded upstream; the chart layer cannot introduce ghost numbers.
- **Failure-rate honesty.** `cohortFromCells` uses `failures / classified` (not `failures / total`), directly mirroring the backend's `evidence_tools.classify_events` math — a PM reading a release cohort chart sees the same rate the evidence analyst computed.
- **Cross-integration colour identity.** `intColor(integration)` assigns the same golden-angle hue to each of the 18 integrations in every visual context — KG explorer, investigation timeline, donut slices, table swatches. Learned associations persist across all report views.
- **CSS token resolution at SVG draw time.** recharts cannot read live CSS custom properties; `chartPalette()` calls `getComputedStyle` on each render with a theme-keyed cache. Dark-to-light theme flips produce instantly correct chart colours with zero prop threading.
- **Markdown sanitization at the render layer.** `useSeries` and `CurveTooltip` both apply `cleanLabel()` (the JS twin of `brain/read/casefile.strip_md`) to series labels and pivot labels, preventing LLM-emitted `**bold**` or `` `code` `` from appearing as literal strings on chart tooltips.
- **Bespoke funnel preserves drop percentages.** recharts' native `FunnelChart` discards stage-to-stage loss; the custom HTML funnel computes `(prev − current) / prev` per stage and renders it in danger red — the number that actually tells a PM where a checkout flow breaks.
- **Instant chart-type switching, zero overhead.** `useSeries` memo means all four time-series variants share the same normalized data; `ChartSwitcher` dispatches a re-render, not a fetch. A PM can flip line → area → step → annotated line while preserving scroll position and context.
- **Narrow-column discipline.** `minTickGap={48}`, `fmtCompact` in a 34px y-gutter, 120-char tooltip truncation, first-marker-only annotation labels, and a right-anchored switcher menu are all deliberate decisions for the ~480px chat column, not recharts defaults.

---

## For the website

- **"Every chart is grounded, not generated."** The bar heights, funnel counts, and failure rates in the investigation report come from events measured at scale (verified at 917k rows) through a multi-stage evidence filter — cosine gate, LLM jury, NLI entailment. The chart layer is a read-only renderer; it adds no inference and invents no numbers.
- **"Eight chart types, one click to switch — same certified data."** The `ChartSwitcher` lets a PM flip between bar, donut, funnel, column, table, and more without re-running the investigation, because all renderers consume the same normalised payload from the LLM synthesis stage.
- **"Failure rates that match the evidence — not diluted by noise."** The cohort chart computes `failures / classified` (excluding uncategorised events from the denominator), matching the backend analyst's math exactly. The worst release cohort is highlighted in full danger red; others at 55% opacity — the problem version is unmissable.
- **"18 integrations, one colour vocabulary."** Stripe, Sentry, Mixpanel, and Datadog each have a fixed hue assigned once in `vizTheme.INT_COLORS` and reused across the KG graph explorer, investigation timeline, and every chart type. PMs develop visual fluency that carries across the entire product.
- **"Deployment correlation built in."** The annotated line chart marks deploy timestamps as `ReferenceLine` anchors derived from `encoding.annotations`, connecting metric trends directly to change events the Investigator identified — visible proof of the investigation's causal chain, not a separate overlay the user has to correlate manually.
