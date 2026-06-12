# ImpactCharts.js — Grounded telemetry dashboard for a completed investigation

**Location:** `frontend/components/viz/ImpactCharts.js` · **Subsystem:** Frontend · Investigation Vizzes · **~173 lines** · **Process:** Next.js frontend (browser, React 19, `'use client'`)

---

## What it is

`ImpactCharts` is the "Metrics" tab inside the Investigation Evidence panel. When the read-path Investigator completes an investigation, it scopes a batch of events structurally tied to the incident (via the knowledge graph), classifies them by outcome, and ships the aggregated numbers as the `event_scan` payload. `ImpactCharts` turns those numbers into five recharts visualizations — a KPI row, an outcome-split donut, a per-version failure bar, a top-errors bar, a per-integration stacked bar, and a successful-event-types bar — giving a PM an instant quantitative answer to "how bad is this, for whom, and across which tools?". Every number displayed was measured from real telemetry, never fabricated; the component's primary job is faithful presentation with a hard empty-data guard that ensures zero skeleton charts ever ship.

---

## Where it sits

**Upstream (data producer):**

- `brain/read/viz.py` `_impact_viz_data(events)` assembles the `data` prop from the `event_scan` dict that `investigate_all.py` produces at stage R8.5 (`events.intelligent_scan`). That function traverses the KG topic-first, classifies events by outcome via `evidence_tools.classify_events`, and returns a structured dict with keys `total_events`, `distinct_actors`, `failure_actor_count`, `outcomes`, `version_breakdown`, `by_integration_outcome`, `success_by_name`, `top_errors`, `sample_failures`.
- `brain/read/viz.py` `build_all_visualizations(...)` routes to the `"impact"` panel type (line 322, 481–492), calls `_impact_viz_data`, and emits a visualization object `{"id": "impact", "type": "impact", "title": ..., "data": ...}` that is included in the `visualizations` array sent to the frontend via the `/api/investigate` SSE stream.

**Rendering host:**

- `InvestigationViz.js` `VizPanel` (line 84–85): when `viz.type === "impact"` it renders `<ImpactCharts data={viz.data} />`. The `viz.data` object is exactly what `_impact_viz_data` returned.
- `InvestigationViz.js` `InvestigationViz` is the tabbed container; the "Metrics" tab label maps from `TAB_SHORT["impact"]`.

**Sibling visualizations (same tab container):** `TimelineDiagram`, `BlockFlowDiagram`, `EvidenceGraph`, `HypothesisBoard`.

**Shared styling dependency:** `vizTheme.js` — `chartPalette()` + `withAlpha()` for all color resolution.

**DB tables consulted (indirectly, by the upstream write path):** `kg_nodes` (topic/entity nodes), `kg_edges` (HAS_TOPIC, MENTIONS), `signal_clean` (event records, structured_fields, route), `kg_node_facts` (verified triples). The component itself reads no DB and calls no endpoints.

---

## Code walkthrough

### `tooltipProps(c)` (lines 9–24)

```js
function tooltipProps(c) {
  return {
    cursor: { fill: withAlpha(c.muted, 0.08) },
    contentStyle: { background: c.panel, border: `1px solid ${c.border}`, ... },
    labelStyle: { color: c.muted, fontSize: 11, ... },
    itemStyle: { color: c.text },
  };
}
```

A pure helper that takes the resolved `chartPalette` object `c` and returns a recharts-compatible `Tooltip` props blob. The cursor highlight uses `withAlpha` (from `vizTheme.js`) to add 8% opacity to the muted color. Panel background uses `c.panel` (`--pearl` token), border uses `c.border` (`--hairline` token). All sizes and radii are hardcoded constants (11px label, 12px content). This function is called once per render and its output is spread onto every `<Tooltip />` element so the tooltip style is consistent across all five charts in the component.

---

### `Stat({ value, label, danger })` (lines 26–33)

```js
function Stat({ value, label, danger }) {
  return (
    <div className={`iviz-kpi${danger ? ' iviz-kpi--bad' : ''}`}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}
```

A micro-component for the KPI banner at the top. Renders a bold numeric `value` with a text `label` beneath. If `danger` is truthy, adds the CSS modifier class `iviz-kpi--bad` (red/danger treatment). Used three times: total events (neutral), distinct actors (neutral), and failed-users count (danger-flagged). No formatting is applied here; the raw numeric value is displayed as-is.

---

### `ImpactCharts({ data })` — main export (lines 35–173)

#### Guard + data normalization (lines 38–68)

```js
if (!data || !(data.total_events > 0)) return null;
```

**The primary empty-data guard** (Phase 1 / FIX 2, per the inline comment). If `data` is null/undefined, or if `total_events` is zero or falsy, the component returns nothing. This satisfies "doctrine 15.2: real values or nothing" — bare axes or skeleton charts never ship to the user. The expression `!(data.total_events > 0)` safely handles `undefined`, `null`, `0`, and `NaN`.

Five series are then built from the incoming `data` object, each with its own all-zero guard:

**`outcomes`** (lines 39–41): maps `data.outcomes` — an array of `{key, label, value}` objects where `key` is one of `"fail"`, `"success"`, `"neutral"` — into `{name, value, key}`. Entries with `value <= 0` are dropped via `.filter((o) => (o?.value || 0) > 0)`. This means the donut only renders the segments that actually exist; a pure-failure scenario (zero successes) shows only the fail segment.

**`versionRows`** (lines 43–49): maps `data.by_version` into `{name, failed, succeeded, failPct}`. Version strings are truncated to 12 characters (`String(v.version).slice(0, 12)`) to prevent label overflow on the Y-axis. Rows with both `failure` and `success` summing to zero are dropped.

**`errorRows`** (lines 50–53): maps `data.top_errors` into `{name, count}`. Error message strings are truncated to 28 characters. Capped at 5 entries via `.slice(0, 5)`.

**`integRows`** (lines 55–61): maps `data.by_integration_outcome` into `{name, failed, succeeded, neutral}`. Integration name truncated to 14 characters. Capped at 8 entries. Uses `|| 0` defaults to guard against missing keys.

**`successRows`** (lines 63–66): maps `data.success_by_name` into `{name, count}`. Event-type name truncated to 24 characters. Capped at 6 entries.

After all series are built:
```js
const c = chartPalette();
const tip = tooltipProps(c);
const pieColors = { fail: c.fail, success: c.success, neutral: c.neutral };
```
`chartPalette()` (from `vizTheme.js`) calls `readTokens()` to resolve live CSS custom property values from the document (`--danger`, `--success`, `--ink-4`, `--pearl`, `--hairline`, etc.) into concrete color strings. The theme cache in `vizTheme.js` means this is a fast dictionary lookup on re-renders where the theme hasn't changed. `pieColors` maps the semantic outcome keys (`fail`/`success`/`neutral`) to the resolved danger/success/muted colors, enabling key-driven Cell coloring in the donut chart.

---

#### KPI banner (lines 73–77)

```jsx
<div className="iviz-kpi-row">
  <Stat value={data.total_events} label="events" />
  <Stat value={data.distinct_actors} label="users" />
  <Stat value={data.failure_actor_count} label="failed users" danger />
</div>
```

Three headline numbers in a horizontal row. `data.total_events` is the count of all events in the KG-scoped incident window. `data.distinct_actors` is the count of unique users/actors seen in those events. `data.failure_actor_count` is the count of distinct users who experienced at least one failure — rendered with the danger styling.

---

#### Outcome-split donut (lines 80–105)

Renders only when `outcomes.length > 0`. Uses recharts `PieChart` → `Pie` with `innerRadius={58}` and `outerRadius={86}` (donut form). Height is fixed at 220px inside `ResponsiveContainer`. `paddingAngle={2}` provides a small gap between segments. `stroke={c.canvas}` sets the ring between segments to the canvas background color.

Each `<Cell>` gets its fill from `pieColors[e.key]` — the semantic key lookup (`fail`→danger red, `success`→success green, `neutral`→muted ink4). Unknown keys fall back to `c.neutral`.

The `<Legend>` uses a custom formatter:

```js
formatter={(name) => {
  const o = outcomes.find((x) => x.name === name);
  return o ? `${name} — ${Number(o.value).toLocaleString()}` : name;
}}
```

This embeds the actual count directly in the legend label (e.g. "Failed — 209"), not just the category name. The inline comment explains the rationale: the donut alone only shows values on hover, so the legend must carry the real count to satisfy "values-or-nothing (doctrine 15.2)".

---

#### Failure by version (lines 107–121)

Renders only when `versionRows.length > 0`. A horizontal stacked `BarChart` (`layout="vertical"`). Bars are stacked on `stackId="a"`:
- `dataKey="failed"` → `c.fail` (danger red), no rounded corners on its leading edge
- `dataKey="succeeded"` → `c.success` (success green), `radius={[0, 3, 3, 0]}` rounds the trailing edge

The chart height is 220px. `XAxis` is numeric type (the count axis); `YAxis` is categorical with `width={76}` to accommodate version strings up to 12 chars. Both axes suppress their tick lines and axis lines; the `CartesianGrid` shows only vertical lines (`horizontal={false}`), keeping the chart clean.

---

#### Top errors (lines 123–136)

Renders only when `errorRows.length > 0`. Another horizontal `BarChart`, single-bar (no stacking). Bar fill is `c.accent` (the brand blue, `--accent`). Bar size is fixed at 16px (`barSize={16}`). Height is dynamic: `Math.max(160, errorRows.length * 40)` — minimum 160px, grows 40px per error row, accommodating 1–5 rows. YAxis `width={130}` handles longer error message strings (up to 28 chars). Uses the `iviz-chart-panel--wide` CSS modifier to span full width.

---

#### Outcomes by integration (lines 138–154)

Renders only when `integRows.length > 0`. A three-band stacked `BarChart` per integration tool. Stacked on `stackId="o"`:
- `dataKey="failed"` → `c.fail`, no radius
- `dataKey="succeeded"` → `c.success`, no radius
- `dataKey="neutral"` → `c.neutral` (ink4 muted), `radius={[0, 3, 3, 0]}` rounds the trailing (rightmost) edge of the stack

Bar size is 15px per band. Height is dynamic: `Math.max(170, integRows.length * 34)`. YAxis `width={90}`. Includes a `<Legend>` with circle icons. This is the cross-integration comparison chart — it makes the distribution of failure across all 18 possible tools immediately visible in a single view.

---

#### Successful event types (lines 156–169)

Renders only when `successRows.length > 0`. A single-bar horizontal `BarChart` in success green (`c.success`). Bar size 16px. Height dynamic: `Math.max(160, successRows.length * 36)`. YAxis `width={110}`. Shows the breakdown of what specific event names (e.g. "Purchase", "Add-to-Cart", "charges") account for the success-side count, directly answering "what actions were succeeding?".

---

## Data in → Data out

### Input: `data` prop

All fields sourced from `brain/read/viz.py` `_impact_viz_data(events)`, which in turn reads `event_scan` from `events.intelligent_scan`:

| Field | Type | Source | Description |
|---|---|---|---|
| `total_events` | `number` | `event_scan["total_events"]` | Total events in the incident-scoped window |
| `distinct_actors` | `number` | `event_scan["distinct_actors"]` | Unique users/actors across those events |
| `failure_actor_count` | `number` | `event_scan["failure_actor_count"]` | Users who hit at least one failure |
| `outcomes` | `Array<{key, label, value}>` | Derived from `failure_events`/`success_events`/`neutral_events` | Outcome buckets for the donut |
| `by_version` | `Array<{version, failure, success, failure_pct}>` | `event_scan["version_breakdown"][:6]` | Per-version failure/success count |
| `by_integration_outcome` | `Array<{integration, total, failure, success, neutral}>` | `event_scan["by_integration_outcome"][:8]` | Per-tool outcome breakdown |
| `success_by_name` | `Array<{name, count}>` | `event_scan["success_by_name"][:6]` | Successful event type names and counts |
| `top_errors` | `Array<{message, count}>` | `event_scan["top_errors"][:6]` | Most frequent error messages |

### Output: rendered UI

- If `data` is absent or `total_events <= 0`: returns `null` (nothing rendered, no skeleton).
- Otherwise: a `div.iviz-charts` containing:
  - A `div.iviz-kpi-row` with three `Stat` KPI tiles
  - A `div.iviz-chart-grid` with up to 5 conditionally-rendered chart panels, each a `div.iviz-chart-panel` (wide variant for errors and integration charts):
    1. Outcome-split donut (if any outcome > 0)
    2. Failure by version stacked bar (if any version row with nonzero total)
    3. Top errors horizontal bar (if any error with count > 0)
    4. Outcomes by integration stacked bar (if any integration row with nonzero total)
    5. Successful event types horizontal bar (if any success event type with count > 0)

No state is maintained; the component is a pure functional renderer of the passed `data` prop.

---

## The moat

**1. Grounding: every number is measured, not estimated.**
The numbers in these charts trace back through a KG-traversal pipeline: `events.intelligent_scan` traverses the knowledge graph from jury-survivor nodes outward through entity and topic edges to find events structurally tied to the incident. The outcome classification is performed by `evidence_tools.classify_events` — a deterministic vocab-based resolver that discovers whether "Purchase" means success and "Checkout Failed" means failure from the event-name semantics themselves, not from keyword guessing. The component receives already-verified aggregates and merely renders them; it cannot introduce fabrication.

**2. The empty-data guard: the doctrine of real-values-or-nothing.**
The primary guard (`if (!data || !(data.total_events > 0)) return null`) and per-series zero-filters directly implement the product's "no skeleton charts" doctrine. A simpler chart library would render empty axes or zero-bar charts when data is absent, misleading a PM into thinking evidence was checked. Here, if the investigation produced no measurable telemetry, nothing renders — an honest acknowledgement of data absence. This is the same principle that governs the read path's "no-data exit" (0 grounded survivors → honest "I have no evidence").

**3. Cross-integration visibility in one panel.**
The "Outcomes by integration" chart surfaces failures and successes broken down by up to 8 SaaS tools simultaneously, in a single stacked bar chart. This is only possible because the write path uses a single shared 768-d EmbeddingGemma vector space and resolves entities across integration boundaries — a Stripe event and a Mixpanel Purchase event can be co-attributed to the same incident because the KG connected them. Competitors with per-tool dashboards cannot show this view without custom cross-tool join logic.

**4. Success-side visibility: the anti-false-alarm property.**
The dedicated "Successful event types" chart shows the explicit success breakdown alongside the failure charts. This prevents the common PM error of reading a failure count in isolation. The investigation actively surfaces both sides of the funnel because `events.intelligent_scan` uses a topic-first approach that selects BOTH failure and success topics for the query's funnel, correcting the prior failure-biased traversal (described in CLAUDE.md §0k). The viz makes this two-sided nature explicit.

**5. Theme fidelity: CSS-token resolution at render time.**
`chartPalette()` calls `readTokens()` on each render, resolving `--danger`, `--success`, `--ink-4`, `--pearl`, `--hairline`, and `--accent` from live `getComputedStyle` output. This means the charts track dark/light theme switches and the design system's palette exactly, with no hardcoded hex strings and no render-time mismatch between chart colors and the surrounding UI. The `withAlpha` helper handles `#hex`, `hsl(...)`, and `rgb(...)` formats uniformly for transparent fills (cursor highlight).

**6. Label hygiene prevents data leakage.**
String truncation (12 chars for version, 28 chars for error messages, 14 chars for integration names, 24 chars for event type names) prevents long database strings or LLM-generated labels from overflowing chart axes. This mirrors the backend's markdown-stripping policy and the `cleanLabel`/`shortLabel` family in `vizTheme.js`.

---

## Website angle

- **"See the blast radius instantly."** After Atmos traces why checkouts are dropping, the Metrics tab breaks down exactly how many users were affected, which version is failing, which integrations are implicated, and what event types are still succeeding — all in one view, directly from your Stripe + Mixpanel + Sentry data, with no manual querying.

- **"Every number is grounded."** Unlike dashboards that pre-aggregate all telemetry, Atmos first builds a knowledge graph of what actually happened, then scopes measurements to only the events the graph structurally ties to the incident. The result: failure counts that match the investigation, not noisy cross-team telemetry.

- **"Cross-tool impact, not per-tool silos."** The "Outcomes by integration" chart shows failure vs. success vs. neutral breakdowns across all 18 connected tools in a single stacked bar — possible because every integration shares the same vector space and entity resolution layer. This is a view no single-tool dashboard can produce.
