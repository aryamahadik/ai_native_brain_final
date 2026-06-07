# REPORT_WOVEN_FLOW_RECON — ground truth for the woven-flow redesign

Recon for the builders of the Woven Flow v2 (`REPORT_WOVEN_FLOW_BRIEF.md`). Everything
below is verified against the live backend (`brain/read/report/*`) and the live frontend
fixture + renderers. file:line everywhere. **Read-only recon — no code was changed.**

Key facts up front:
- The data the frontend receives = `result.report` = `{ archetype, coverage, sections[] }`.
  Each section = `{ id, kind, title, when, layer, reason, territory, provenance[], confidence, actions[], blocks[] }` (`brain/read/report/contract.py:219-242`).
- The prose spine = `result.answer` (NOT in the report). The fixture has **no** `answer`;
  the preview injects `PREVIEW_PROSE` (`app/report-preview/page.js:17-26`).
- Every block = `{ id, kind, title|null, reason|null, citations[], confidence, layer, ...payload }` (`contract.py:139-159`).
  `title`/`reason` are markdown-stripped and may be `null`. `citations` = `["F1","E2",...]`.
- **Multiple chart blocks per section happen in: `impact` (4), and EVERY `territory-*` (2 each).** Single chart: `timeline` (1). `pickBestVisual` must collapse these.

---

## 1. SECTION + BLOCK FIELD MAP

### 1.1 The fixed section order + gating (`brain/read/report/sections.py:175-400`)

Order is fixed. Each section is dropped if its builders return no blocks. The fixture's
present sections (16) are listed in §3. Order as emitted:

`verdict-sticky -> tldr -> kpis -> timeline -> causal -> evidence -> territory-eng -> territory-observability -> territory-analytics -> territory-finance -> territory-voice -> impact -> ruled-out -> caveats -> actions -> coverage -> appendix`

(`territory-finance` is gated out on the checkout fixture — no $ amount fields; see §7.)

Disclosure `layer` per id (`sections.py:37-59`, SECTION_LAYERS): L1 = `verdict-sticky, verdict-headline, tldr, kpis, causal, actions`; L2 = `timeline, evidence, territory-*, impact, ruled-out, caveats, coverage`; L3 = `appendix`. Unknown id -> L2.

### 1.2 Section -> kind -> block kinds (what each section CARRIES)

| section id | section `kind` | block kinds inside | gate (sections.py) |
|---|---|---|---|
| `verdict-sticky` | `verdict` | `prose` (role=`verdict`) | always |
| `tldr` | `prose` | `prose` (role=`tldr`, has `bullets`) | only if tldr block present |
| `kpis` | `kpi_row` | `kpi_row` | `events.total_events>0` OR stripe scoped (`:156-172`) |
| `timeline` | `timeline` | `timeline`, **`chart`** | >=2 timed events (`:230`) |
| `causal` | `causal_chain` | `causal_chain` | >=1 chain w/ >=2 hops OR subgraph >=3 connected (`:129-146`) |
| `evidence` | `evidence_table` | `evidence_table` | `len(evidence_chain)>=1` (`:250`) |
| `territory-eng` | `chart` | `kpi_row`, **`chart`**, **`chart`** | change_tools INT scope (`:271`) |
| `territory-observability` | `chart` | **`chart`**, **`chart`**, `prose`(gap note) | error_tools INT scope (`:275`) |
| `territory-analytics` | `chart` | **`chart`**, **`chart`** | telemetry_tools INT scope (`:279`) |
| `territory-finance` | `chart` | `chart`+ (or prose gap note) | stripe scoped AND $ field (gated out here) |
| `territory-voice` | `chart` | `kpi_row`, **`chart`**, **`chart`** | voice_tools INT scope (`:287`) |
| `impact` | `chart` | **`chart`x4** | version_breakdown\|by_event_name\|top_errors (`:149-153`) |
| `ruled-out` | `ruled_out` | `ruled_out` | `len(ruled_out)>=1` OR >=2 hypotheses (`:335`) |
| `caveats` | `caveats` | `caveats` | always (`:351`) |
| `actions` | `actions` | `actions` | only if `ctx.actions.primary` non-empty (`:360`) |
| `coverage` | `coverage_strip` | `coverage_strip` | always when coverage data (`:373`) |
| `appendix` | `prose` | `prose`, `prose` | always (L3) |

**Bold `chart`** = the kinds that can repeat in one section. NOTE the *section* `kind` for a
territory or impact is `chart`, but the section's blocks may include a leading `kpi_row` and
a trailing `prose` gap-note — not only charts. The builder must look at the BLOCKS, not the
section kind, when picking the best visual.

### 1.3 EXACT data fields per block kind

All blocks carry the common envelope (`contract.py:147-155`): `id, kind, title, reason,
citations[], confidence, layer`. Below = the kind-specific payload + the source builder.

#### `prose` (verdict.py / appendix in sections.py)
Three flavors, distinguished by `role` + which payload key is present:
- **verdict** (`role:"verdict"`, `verdict.py:223-233`): `text` (string, the narrative lead, 2-4 sentences), `headline` (string, = root cause), `title` (= root cause too).
- **tldr** (`role:"tldr"`, `verdict.py:258-266`): `bullets` (string[], <=5).
- **appendix** (`sections.py:386-393`): either `text` (string, "What we could not see") OR `items` (string[], "Sub-questions investigated"). No `role`.
- Real values (fixture): verdict `text`="The checkouts are dropping due to a recent release, v2.2.1v..."; tldr `bullets[2]`="Impact: 193 failed checkout events across 164 affected users."

#### `kpi_row` (kpis.py:130 / eng.py / voice.py)
- `kpis`: array of `{ label, value, delta|null, unit|null, intent, spark|null }` (`contract.py:185-202`).
- `intent` in `neutral|good|bad|warn` (drives color). `value` is a number or a formatted string (eng "First change" tile uses a date string + `unit`=integration).
- Real: `{"label":"Events analyzed","value":405,"delta":null,"unit":null,"intent":"neutral","spark":null}`; `{"label":"Failed events","value":193,"delta":"47.7%","intent":"bad"}`.

#### `timeline` (timeline.py:210-225)
- `events`: array of `{ id, time(ISO), date_label, source("integration/stream"), label, ref("F#"|null), integration, is_pivot(bool), pivot("first_signal"|"change"|"impact"|null), pivot_roles[] }`.
- `pivots`: array of `{ kind, id, ref, source, date_label }` (one per role, canonical order).
- `annotations`: array of `{ at(ISO), label }` (deploy markers).
- `span`: `{ from, to, count }`. `data_shape`: "[time,value]".
- **Fixture: 40 events** (this is the "40-row event list" the brief says may hide behind a tiny "show all"). The companion `chart` block is separate (see §2).

#### `chart` (chart_block, `contract.py:162-182`)
- `chart`: `{ type, alternatives[], data_shape, data{}, encoding{}, territory|null }`.
- Block-level `title` + `reason` ride on the block, NOT inside `chart`.
- See §2 for every chart type + the `data` shape per type.

#### `causal_chain` (causal.py:367-377)
- `lanes`: array of `{ integration, events:[{ id, label, time, time_label, ref }] }` (swimlane).
- `dag`: `{ nodes:[{ id, label, integration, time, type, ref }], edges:[{ from, to, edge, evidence_span|null, confidence|null, style("solid"|"dashed"|"dotted"), opacity(0.35-1) }] }`.
- `steps`: array of `{ chain, hop, from, from_label, edge, evidence_span, to, to_label, style }`.
- Fixture: dag has **7 nodes / 8 edges**, **5 steps**, **4 lanes**. `edge` values like `REL_reported_by`, `SHARED_ENTITY`, `TEMPORAL_NEAR`. `evidence_span` is a short string (e.g. "user").
- **This is the repetition culprit** (brief rule 6): `steps[].from_label`/`to_label` are the same signal-text snippets the prose already wrote. F5 builder must render a COMPACT relationship graphic (use `dag` nodes/edges or a tight lane view), NOT a re-listing of `steps` labels.

#### `evidence_table` (evidence.py:115-124)
- `columns`: fixed array of `{ key, label, type }` — keys: `ref, claim, integration, timestamp, entail_icon, nli_score`; types: `ref, text, integration, date, icon, score`.
- `rows`: array of `{ ref, claim, node_id, integration|null, timestamp|null, entail_icon, nli_score|null }`.
- `entail_icon` in `confirms|correlates|insufficient` (CSS `.rb-entail--*` already exists, `report.css:550-568`).
- Fixture: **10 rows**. Real row: `{"ref":"F6","claim":"The system allowed orders to complete checkout despite items being unavailable...","integration":"jira","timestamp":"Apr 19, 2026 - 23:54","entail_icon":"insufficient","nli_score":0.391}`.
- **Brief rule 6**: evidence repeats the prose's claims -> render lean (a tight strip / compact table), must NOT restate prose.

#### `ruled_out` (ruled_out.py:158-166)
- `items`: array of `{ hypothesis, why|null, assessment("ruled_out"|"possible"), evidence_for[], evidence_against[], citations[] }`.
- Fixture: **2 items**. Real: `{"hypothesis":"Inventory management issues led to checkout failures.","why":"The primary issue was linked to the promo-code validation in v2.2.1v, not inventory management.","assessment":"possible","evidence_for":["F6","F4"],"evidence_against":["F11","F12","F19","F23"]}`.

#### `caveats` (ruled_out.py:315-323)
- `cards`: array of `{ id, kind("causal"|"grounding"|"missing_data"|"counter_evidence"), severity("warn"|"info"), title, body, citations[], detail?{} }`.
- Fixture: **5 cards** (kinds: causal, grounding, missing_data, counter_evidence, counter_evidence). Real causal card body: "The root-cause statement is not directly entailed by a cited source. Confidence is therefore capped at medium...".

#### `actions` (sections.py:364-366; action shape `contract.py:205-216`)
- `actions`: array of `{ id, label, kind("primary"|"secondary"|"tertiary"|"danger"), target|null, icon|null }`.
- ALSO present on the SECTION as `section.actions` (same array). Fixture: **4 actions**. Real: `{"id":"act-create-incident","label":"Create incident ticket in github","kind":"primary","target":"github","icon":"ticket"}`.

#### `coverage_strip` (sections.py:377)
- `coverage`: `{ total_tools(int), contributed:[{ integration, count, streams[], reasons[] }], empty:[str], trust_line(str) }`.
- Fixture: `total_tools:18`, `empty:["intercom","notion"]`, `trust_line:"Based on data from 16 of 18 connected sources."`, `contributed[0]={"integration":"jira","count":10,"streams":["issues"],"reasons":["10 nodes in retrieved subgraph"]}`.

---

## 2. CHART TYPES + WHICH SECTIONS HAVE MULTIPLE CHARTS

### 2.1 Renderable chart types (the ONLY ones the frontend draws)
Backend `RENDERABLE_CHARTS` (`viz_select.py:132-136`) is filtered to what `ChartBlock`
implements (`ChartBlock.js:37-50` RENDERERS):
`line - annotated_line - area - step` (lineCharts.js) and
`bar - grouped_bar - stacked_bar - column - donut - funnel - lollipop - table` (catCharts.js).
A `type`/`alternative` outside this set is dropped to the honest `table` (`ChartBlock.js:144-161`).
NON-renderable types the backend may name (and are stripped): `treemap, sankey, waterfall, heatmap, sunburst, chord, multi_line, stacked_area, small_multiples`.

### 2.2 `data` shape per chart type (what each renderer reads)
- **time-series** (`line/annotated_line/area/step`): `data.series=[{ time(ISO), value(num), label, source|integration, ref, is_pivot, pivot, pivot_roles }]`, `data.y_label`. `encoding={x:"time",y:"value",color:..,annotations:[{at,label}]}` (`lineCharts.js:169-187`). annotated_line draws a ReferenceLine per `encoding.annotations[].at`.
- **bar / lollipop** (h-bars, `[entity,value]` / `[category,value]`): accepts `data.rows[{label,value}]` OR `data.series[{label/name/source,count/value}]` OR `data.series[[label,value]]` OR `data.stages[[label,count]]` (`catCharts.js:187-213`, `toCatRows`). Sorted desc.
- **column** (v-bars): same `toCatRows` source.
- **donut** (`[category,value]`): `data.series[{source|integration,count}]` or `[[label,value]]` (`catCharts.js:514-528`, `toDonut`). Slice color: integration hue, else semantic (failure->red), else palette.
- **grouped_bar / stacked_bar** (`[version,outcome,count]` cohort): `data.cells=[[version,outcome,count]]` OR `data.series` of triples OR `data.rows[{version,failure_pct,failures,total,classified_total}]` (`catCharts.js:426-453`, `toCohort`).
- **funnel** (`[stage,count]`): `data.stages=[[label,count]]` OR `data{labels[],counts[]}` OR `data.rows[{label,value}]` (`catCharts.js:655-671`, `toFunnel`).
- **table** (universal fallback): any of the above (`catCharts.js:717-748`).

### 2.3 Charts per section (FIXTURE — verified)
| section | # chart blocks | block id : type (alternatives) |
|---|---|---|
| `timeline` | **1** | `timeline_chart` : `line` (area, step, column, annotated_line) |
| `territory-eng` | **2** | `eng-by-stream` : `donut`; `eng-over-time` : `annotated_line` |
| `territory-observability` | **2** | `obs-top-errors` : `bar`; `obs-version-cohort` : `grouped_bar` |
| `territory-analytics` | **2** | `analytics-funnel` : `funnel`; `analytics-cohort` : `grouped_bar` |
| `territory-voice` | **2** | `voice-by-source` : `donut`; `voice-over-time` : `annotated_line` |
| `impact` | **4** | `impact_version_cohort`:grouped_bar; `impact_outcome_split`:donut; `impact_top_events`:bar; `impact_top_errors`:bar |

**So `pickBestVisual` must reduce multi-chart sections (impact + all four territories).**
Source of truth on which builders emit a LIST of charts:
- `impact.py:305-312` -> up to 4 chart blocks.
- `eng.py` (KPI + 2 charts), `voice.py` (KPI + 2 charts), `observability.py` (up to 2 charts + prose gap), `analytics.py` (up to 2 charts), `finance.py` (up to 2 charts + prose gap).
- `timeline.py:275` -> exactly `[timeline_block, chart_block]` (one chart).

Importance signal for `pickBestVisual`: datapoint count. Counts are in the data —
`series`/`rows`/`cells`/`stages` length, or for cohort the number of versions. Note
`impact_top_events` and `impact_top_errors` in the fixture share the SAME leading value (62)
and `impact_top_errors` duplicates the observability `obs-top-errors` chart — duplicate-chart
guard (brief rule 3) matters here. A donut/cohort with >=2 categories generally beats a 1-bar
chart. The timeline chart (40 cumulative points) is the natural visual for the `timeline`
beat; the causal section is a graphic, not a chart.

---

## 3. FIXTURE PATH + SECTION INVENTORY

**Absolute path:** `/Users/aryamahadik/Documents/final_ai_brain/frontend/.report-fixture.json`
(70,281 bytes, single-line minified JSON — `wc -l` reports 0; parse, don't `cat`).

**Top-level keys:** `archetype` ("incident"), `coverage`, `sections` (16). **No `answer`/`result`.**
The preview supplies prose via `PREVIEW_PROSE` (`app/report-preview/page.js:17-26`) and renders
`InvestigationFlow` with `result={...fixture, answer: PREVIEW_PROSE}` at `?lead=0` (woven), or
`ReportView` otherwise (`page.js:76-99`).

**Section inventory (verified):**
| # | id | section kind | layer | nblocks | charts | block kinds |
|---|---|---|---|---|---|---|
| 1 | verdict-sticky | verdict | 1 | 1 | 0 | [prose] |
| 2 | tldr | prose | 1 | 1 | 0 | [prose] |
| 3 | kpis | kpi_row | 1 | 1 | 0 | [kpi_row] |
| 4 | timeline | timeline | 2 | 2 | **1** | [timeline, chart] |
| 5 | causal | causal_chain | 1 | 1 | 0 | [causal_chain] |
| 6 | evidence | evidence_table | 2 | 1 | 0 | [evidence_table] |
| 7 | territory-eng | chart | 2 | 3 | **2** | [kpi_row, chart, chart] |
| 8 | territory-observability | chart | 2 | 3 | **2** | [chart, chart, prose] |
| 9 | territory-analytics | chart | 2 | 2 | **2** | [chart, chart] |
| 10 | territory-voice | chart | 2 | 3 | **2** | [kpi_row, chart, chart] |
| 11 | impact | chart | 2 | 4 | **4** | [chart, chart, chart, chart] |
| 12 | ruled-out | ruled_out | 2 | 1 | 0 | [ruled_out] |
| 13 | caveats | caveats | 2 | 1 | 0 | [caveats] |
| 14 | actions | actions | 1 | 1 | 0 | [actions] |
| 15 | coverage | coverage_strip | 2 | 1 | 0 | [coverage_strip] |
| 16 | appendix | prose | 3 | 2 | 0 | [prose, prose] |

Real per-kind examples are in §1.3. The chart per-section breakdown is in §2.3.

---

## 4. CURRENT CHART SIZES TO SHRINK (file:line + value)

Target per brief F3: canvas heights ~140-200px (not 280-320), thin bars, tight category
gaps, axis/label/legend ~10-11px, tight margins. Current values:

### 4.1 `components/report/charts/lineCharts.js` (time-series)
| file:line | what | current value |
|---|---|---|
| lineCharts.js:334 | `CHART_H` (line/area/step canvas height) | **220** |
| lineCharts.js:396 | annotated_line height | `CHART_H + 14` = **234** |
| lineCharts.js:397 | annotated_line top margin override | `top: 24` |
| lineCharts.js:333 | `MARGIN` | `{ top:10, right:14, bottom:2, left:0 }` |
| lineCharts.js:254 | XAxis `minTickGap` | **48** |
| lineCharts.js:253 | XAxis `tickMargin` | 8 |
| lineCharts.js:264 | YAxis `width` (gutter) | **34** |
| lineCharts.js:265 | YAxis `tickMargin` | 6 |
| lineCharts.js:243 | grid `strokeDasharray` | "1 6" |
| lineCharts.js:365-371 | `LINE_CURVE.strokeWidth` | 2.25 |
| lineCharts.js:466-469 | `.rb-line-ycap` y-cap font | `var(--t-2xs,11px)` / weight 500 |

### 4.2 `components/report/charts/catCharts.js` (categorical)
| file:line | what | current value |
|---|---|---|
| catCharts.js:250 | **bar** canvas height | `Math.max(132, rows.length*44 + 16)` |
| catCharts.js:259 | bar margin / `barCategoryGap` | `{left:2,right:28,top:4,bottom:2}` / `"28%"` |
| catCharts.js:281 | bar `barSize` | **16** |
| catCharts.js:254 | bar label gutter `labelW` | `min(168, max(76, longest*6.6+8))` |
| catCharts.js:343 | **column** canvas height | **248** |
| catCharts.js:344 | column margin / `barCategoryGap` | `{left:0,right:10,top:12,bottom:angled?6:4}` / `"24%"` |
| catCharts.js:354 | column XAxis `height` (angled labels) | `angled?54:26` |
| catCharts.js:364 | column YAxis `width` | 32 |
| catCharts.js:368 | column `maxBarSize` | **52** |
| catCharts.js:471 | **cohort** (grouped/stacked) height | `Math.max(196, rows.length*58 + 40)` |
| catCharts.js:472 | cohort margin / `barCategoryGap` | `{left:0,right:12,top:12,bottom:4}` / `"26%"` |
| catCharts.js:477,483 | cohort bar `maxBarSize` | **46** |
| catCharts.js:475 | cohort YAxis `width` | 32 |
| catCharts.js:56 | **donut** svg `max-width` | 208px |
| catCharts.js:45-51 | `.rb-donut` `max-width` | 460px |
| catCharts.js:52-54 | `.rb-donut-plot` flex-basis / min | `0 1 200px` / `min-width:168px` |
| catCharts.js:582-584 | donut SVG geometry | viewBox 200, rOuter **92**, rInner **60** |
| catCharts.js:63-66 | `.rb-donut-total` font | `var(--t-subtitle,21px)` / weight 700 |
| catCharts.js:107-117 | **funnel** row/bar | `.rb-funnel` gap `--s-1`; `.rb-funnel-bar-wrap` height **34px** |
| catCharts.js:118-122 | funnel drop / label fonts | `--t-xs` / `--t-sm` |
| catCharts.js:308-309 | **lollipop** row gap / padding | `--s-2` / `2px 0` |

### 4.3 `components/viz/vizTheme.js` (chart fonts — shared by both files)
| file:line | what | current value |
|---|---|---|
| vizTheme.js:154 | `CHART_FONTS.tick` (axis ticks) | **11.5** |
| vizTheme.js:155 | `CHART_FONTS.axisLabel` (y-title) | **11** |
| vizTheme.js:156 | `CHART_FONTS.legend` | **12** |
| vizTheme.js:157 | `CHART_FONTS.tipLabel` (tooltip header) | 11 |
| vizTheme.js:158 | `CHART_FONTS.tipBody` (tooltip value) | **13** |

### 4.4 `ChartBlock.js` (chart chrome margins)
| file:line | what | current value |
|---|---|---|
| ChartBlock.js:240 | `.rb-chart` outer margin | `var(--s-4,16px) 0 var(--s-5,24px)` (neutralized in flow by report.css:232-235) |
| ChartBlock.js:251 | `.rb-chart-head` margin-bottom | `var(--s-4,16px)` |
| ChartBlock.js:270 | `.rb-chart--bare .rb-chart-canvas` top padding | 28px |
| ChartBlock.js:283 | `.rb-chart-canvas` fade animation | `rb-chart-fade var(--dur-2,.2s)` |

---

## 5. CURRENT SPACING + DESIGN TOKENS

### 5.1 `--s-*` SPACING SCALE (px) — `app/design-system.css:74-84`
`--s-1:4 - --s-2:8 - --s-3:12 - --s-4:16 - --s-5:24 - --s-6:32 - --s-7:48 - --s-8:64 - --s-9:80`

### 5.2 `--t-*` TYPE SCALE (px) — `app/design-system.css:90-98`
`--t-hero:56 - --t-display:40 - --t-title:28 - --t-subtitle:21 - --t-lead:19 - --t-body:16 - --t-sm:14 - --t-xs:12 - --t-2xs:11`

### 5.3 `--ink*` (text) — `design-system.css:33-37` (light) / `:132-136` (dark)
`--ink:#1d1d1f|#f5f5f7 - --ink-2:#424245|#c7c7cc - --ink-3:#6e6e73|#98989d - --ink-4:#86868b|#6e6e73 - --ink-disabled:#aeaeb2|#4a4a4e`

### 5.4 Other tokens builders will use
- **Lines:** `--hairline:#e4e4e7|#2c2c2e - --hairline-strong:#d2d2d7|#3a3a3c - --hairline-soft:rgba(0,0,0,.06)|rgba(255,255,255,.08)` (`:46-48`/`:143-145`).
- **Accent:** `--accent:#0066cc|#2997ff - --accent-weak:#e8f1fc|#142536 - --accent-weak-line` (`:16-20`/`:122-126`).
- **Status:** `--success/-weak - --warning/-weak - --danger/-weak` (`:23-28`/`:128-130`).
- **Surfaces:** `--canvas - --parchment - --pearl - --sunken` (`:40-43`/`:138-141`).
- **Radius:** `--r-xs:5 - --r-sm:8 - --r-md:11 - --r-lg:16 - --r-xl:22 - --r-pill:9999` (`:67-72`).
- **Motion:** `--ease - --ease-out - --ease-spring`; `--dur-1:.12s - --dur-2:.2s - --dur-3:.32s - --dur-4:.5s` (`:101-107`).
- **Elevation:** `--shadow-pop - --shadow-product - --shadow-modal - --ring` (`:61-64`).

### 5.5 `--rb-*` REPORT TOKENS — `report.css`
- `--rb-section-gap: 40px` (whitespace between sections) — `report.css:24` (on `.report-view`) and `:40` (floor re-declared on `.report-section`).
- `--rb-block-gap: var(--s-5)` (24px between blocks in a section) — `report.css:25` and `:41`.

### 5.6 `report.css` — section / block / accordion / footer spacing (file:line + value)
| file:line | selector | value |
|---|---|---|
| report.css:71 | `.report-section` padding-top | `var(--rb-section-gap,40px) 0 0` |
| report.css:74-76 | `.report-section:first-child` | padding-top 0 |
| report.css:83 | `.report-section-head` margin-bottom | `var(--s-4)` = 16 |
| report.css:82 | `.report-section-head` gap | `var(--s-2) var(--s-3)` |
| report.css:220-224 | `.report-section-blocks` | `display:flex; flex-direction:column; gap: var(--rb-block-gap, var(--s-5))` |
| report.css:232-235 | `.report-section-blocks > .rb-chart` | margin-top/bottom 0 (neutralizes chart's own margin) |
| report.css:143 | `.report-section-reason` | `margin: var(--s-1) 0 0; --t-xs; --ink-4; max-width 72ch` |
| report.css:244-246 | collapsible head margin-bottom | 0 |
| report.css:298-300 | `.report-accordion-body` | `margin-top: var(--s-4); rb-rise dur-2` |
| report.css:323-327 | `.report-appendix` | `margin-top: var(--rb-section-gap,40px); padding-top: var(--s-5); border-top: 1px hairline` |
| report.css:485-493 | `.rb-foot` (the ONE sanctioned in-block hairline) | `margin-top: var(--s-3); padding-top: var(--s-2); border-top: 1px hairline` |
| report.css:47-49 | `.report-section` reveal | `rb-rise var(--dur-3) var(--ease-out) both` |

Shared `.rb-*` type API (block agents code to these): `.rb-title` (`:413` --t-body/600), `.rb-title--hero` (--t-subtitle), `.rb-reason` (`:428` --t-xs/--ink-4/72ch), `.rb-metric` (`:438` --t-title/700/tnum), `.rb-label` (`:449` --t-sm/--ink-3), `.rb-body` (`:458` --t-sm/--ink-2/74ch), `.rb-body--lead` (--t-body/--ink), `.rb-pill*` (`:514-543`), `.rb-entail*` (`:550-568`), `.rb-cite*` (`:367-398`).

### 5.7 `InvestigationAnswer.css` — prose spine spacing (file:line + value)
| file:line | selector | value |
|---|---|---|
| InvestigationAnswer.css:31-41 | `.case-file` | `--t-sm/1.6/--ink-2`; `margin-bottom: var(--s-6)` (standalone only) |
| InvestigationAnswer.css:50-56 | `.case-lead .case-p` | `margin: 0 0 var(--s-3); --t-body/1.62/--ink` |
| InvestigationAnswer.css:65-76 | `.case-heading` | `margin: 0 0 var(--s-3); font-size var(--t-lead)/600/--ink` |
| InvestigationAnswer.css:82 | `.case-section-body` | `--ink-2; max-width 70ch` |
| InvestigationAnswer.css:84-93 | `.case-p` | `margin: 0 0 var(--s-3); 1.6; tabular-nums; overflow-wrap anywhere` |
| InvestigationAnswer.css:105-107 | `.case-verdict-body` | `--ink; max-width 70ch` |
| InvestigationAnswer.css:116-118 | `.case-file .case-lead/.case-section/.case-verdict` | `margin-top: var(--s-5)` (STANDALONE only — scoped to `.case-file`) |
| InvestigationAnswer.css:122-136 | `.case-when` | inline timestamp chip (mono/--t-2xs/sunken) |
| InvestigationAnswer.css:143-183 | `.case-cite*` | inline cite chip (byte-identical to `.rb-cite`) |

### 5.8 `InvestigationFlow.js` — current woven-flow rhythm (F7 owns; styled-jsx)
**Note: the integrator already exists** but currently weaves the full report behind a single
breakdown toggle (NOT per-section with lead-ins). Current rhythm classes/values:
| file:line | selector / token | value |
|---|---|---|
| InvestigationFlow.js:457-466 | `.iflow` | flow column wrapper |
| InvestigationFlow.js:467-475 | `.iflow-seg` | one prose beat; **--s-6 (32px)** is the stated rhythm |
| InvestigationFlow.js:476-479 | `.iflow-visual` margin-top | `var(--s-6)` = 32 |
| InvestigationFlow.js:482-489 | `.iflow-visual > .report-section` | padding-top 0; sibling section +32 |
| InvestigationFlow.js:491-500 | prose-after-visual / first-child | `margin-top: var(--s-6)` / first hugs top (0) |
| InvestigationFlow.js:508-516 | `.iflow-visual--rise` / `--still` | `iflow-rise var(--dur-3)` / reduced-motion still |
| InvestigationFlow.js:519-520 | `.iflow-breakdown` | margin-top var(--s-6) (the toggle the brief REMOVES) |
| InvestigationFlow.js:248-258 | breakdown toggle markup (`report-appendix iflow-breakdown`) | **to be removed per brief rule 4** |
| InvestigationFlow.js:202 | `iflow-visual` className construction | rise/still motion class |
| InvestigationFlow.js:152-187 | prose segment renderers | reuse `.case-lead/.case-section/.case-heading/.case-p/.case-cite` |

There is currently **no `.iflow-leadin`** class — F7 must add it (the brief's per-section AI
lead-in line). The brief contract: `lib/flowNarration.js` (NEW) + `lib/flowPlan.js` (NEW)
feed F7; both files do not yet exist.

---

## 6. PROSE MARKER GRAMMAR (`lib/parseCaseFile.js`)

`parseCaseFile(text)` (`parseCaseFile.js:1-35`) splits `result.answer` into beats:
- **Markers** (`:8-12`): `## What happened`, `## Measured impact`, `## Verdict` — matched
  case-insensitive, MULTILINE, whitespace-flexible: regex `^##\s*<title>\s*$` (`:15`). The
  title's internal spaces match `\s+`.
- Returns `{ lead, happened, impact, verdict, hasSections }`.
- **`lead`** = everything BEFORE the first marker (`:27`). If **no markers found**, `lead` =
  the whole text and `hasSections=false` (`:20-24`) — the no-markers fallback.
- Each section's body = text between its marker's end and the next marker (or EOF) (`:29-34`).

The preview's `PREVIEW_PROSE` (`app/report-preview/page.js:17-26`) is the canonical sample:
- lead paragraph (1 para, ends with `(F1)`), then `## What happened`, `## Measured impact`,
  `## Verdict`, each 1-2 paragraphs with inline `(F#)`/`(E#)` cites.

`buildFlowPlan` (brief) must map these beat keys -> section ids:
- `happened` -> timeline (chart only), causal, evidence.
- `impact` -> kpis, impact, territory-*.
- `verdict` (last beat) -> ruled-out, caveats, actions, coverage.
- absent beat -> cascade to nearest present beat; no markers -> everything after `lead`.
- DROP: appendix, verdict-sticky, verdict-headline, tldr (prose restates).

**Streaming offsets:** `buildFlowPlan` items need char offsets into the FULL prose. Note
the integrator already aligns `typedLen` to a `trimmedProse` (leading-whitespace handling,
`InvestigationFlow.js:277-278`) — offsets must be computed against the same string the
typewriter advances through.

Citation tokenization (already built, reuse — do NOT re-implement): `tokenizeProse(text)`
(`parseCaseFile.js:74-113`) -> `[{kind:'text'|'cite'|'when'|'bold', ...}]`. `(F#)`/`(E#)`
parenthesized AND bare `F#`/`E#` both become cite tokens; readable dates -> `when`; `**x**`
-> `bold`. `buildEvidenceCitations(result)` (`:38-55`) -> `{F1:{id,claim,node_id,timestamp},...}`
(used by the preview at `page.js:88`). `splitParagraphs` (`:115-120`) splits on blank lines.

---

## 7. TRAPS (read before building)

1. **Fixture has NO `answer`/`result.answer`.** The report is `{archetype,coverage,sections}`.
   Prose arrives separately as `result.answer`; the preview injects `PREVIEW_PROSE`. Code that
   reads `result.answer` must `?.`-guard and tolerate it being absent (then prose-only / report-only).
2. **A section's `kind` lies about its blocks.** territory/impact `kind:"chart"` but blocks
   can include a leading `kpi_row` (eng/voice) and a trailing `prose` gap-note
   (observability/finance). `pickBestVisual` must inspect `blocks`, not `section.kind`.
3. **`timeline` section has TWO blocks**: a `timeline` block (40 events) AND a `chart` block.
   The brief says weave "its chart only" after `happened`. Pick the `chart`, not the 40-row
   timeline block (which is the "long event list" -> optional tiny "show all").
4. **`impact` (4) and every `territory-*` (2) have multiple charts** — `pickBestVisual` MUST
   collapse to one. `territory-finance` is ABSENT on this fixture (gated out, finance.py:340-344);
   don't assume it exists.
5. **Duplicate / low-signal charts.** `impact_top_errors` == `obs-top-errors` (same data),
   and `impact_top_events`/`impact_top_errors` share value 62. A donut/cohort with >=2
   categories outranks a 1-bar chart. Drop <=1-datapoint and duplicate charts (brief rule 3).
6. **Causal repeats prose.** `causal_chain.steps[].from_label/to_label` are the SAME signal
   snippets the prose wrote (brief rule 6). Render a compact relationship graphic from `dag`
   (7 nodes/8 edges) — NOT a list of `steps` labels. Edge `style` is already `solid/dashed/dotted`
   and `opacity` already computed.
7. **`title`/`reason` can be `null`** on any block (`contract.py:151`). ChartBlock already
   pins the switcher top-right when both are absent (`bare` mode, `ChartBlock.js:185-186`) —
   the woven section header supplies the title, so feed the picked chart block with `title`/
   `reason` stripped to keep the chart small (the brief wants the lead-in to introduce it).
8. **Chart margins double-stack.** `.rb-chart` ships its own `margin: 16px 0 24px`
   (`ChartBlock.js:240`); `report.css:232-235` neutralizes it ONLY for a direct child of
   `.report-section-blocks`. In the woven flow (no `.report-section-blocks` wrapper around a
   lone forced-open block) that neutralizer may not apply — F7/F6 must ensure the woven
   visual's spacing is governed by ONE beat (the brief's known "floating gap" bug).
9. **Two spacing contexts, one feel.** `.case-*` structural margins are deliberately scoped
   to `.case-file` (standalone) and OFF inside `.iflow` (woven), where `InvestigationFlow`'s
   own `--s-6` beat owns rhythm (`InvestigationAnswer.css:21-29, 109-118`). Don't add
   margins to `.case-*` globally — it re-creates the floating gap.
10. **Charts can't read CSS vars at draw time.** All chart colors/fonts come from `vizTheme`
    (`chartPalette`, `CHART_FONTS`, `intColor`, `categoryColor`, `withAlpha`). To shrink
    fonts, edit `CHART_FONTS` (vizTheme.js:153-159) — editing CSS won't reach recharts.
11. **recharts animations are OFF on purpose.** Every `<Bar isAnimationActive={false}>` and
    `LINE_CURVE.isAnimationActive:false` (catCharts.js:281 etc.; lineCharts.js:370) — because
    mid-flow re-render froze marks. Entrance motion comes from the canvas fade + section rise.
    Don't re-enable draw-on animation.
12. **Non-renderable backend chart types are silently dropped to `table`** (ChartBlock.js:144-161).
    If `pickBestVisual` ever prefers a type, confirm it's in the RENDERERS set (§2.1).
13. **`evidence`/`tldr`/`verdict` restate the prose.** The verdict+tldr SECTIONS are DROPPED
    in the woven plan (prose covers them, brief placement map). Evidence must render lean and
    not re-list claim sentences (brief rule 6).
14. **File ownership is disjoint** (brief FILE OWNERSHIP) — F1 `lib/flowPlan.js`(new), F2
    `lib/flowNarration.js`(new), F3 charts+vizTheme, F4 KpiRow/EvidenceTable/CoverageStrip/
    ActionBar, F5 CausalChain/RuledOut/Caveats/TimelineBlock/ProseBlock, F6 report.css,
    F7 InvestigationFlow.js (+ minimal Message.js). Stay in your set.
15. **`fixture.coverage`** lives at the report ROOT (`fixture.coverage`) AND the coverage block
    carries its own `coverage` payload (`sections[15].blocks[0].coverage`). Use the block's.
