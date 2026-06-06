# ReportView — Frontend Build Brief (the shared contract)

You are building ONE part of **ReportView** — the frontend that renders the structured
investigation **ReportSpec** (produced by the R12 backend, already built + verified). Obey this
brief exactly so the pieces compose. Next.js + React, the app's Apple design system is live.

## Test harness (build + verify against the REAL spec)
A real composed ReportSpec is at **`frontend/.report-fixture.json`** (the "why are checkouts
dropping?" report — 16 sections, 29 blocks, all 10 block kinds, 6 chart types). The LEAD creates a
dev page **`app/report-preview/page.js`** that imports it and renders `<ReportView report={fixture} />`
so every renderer is verifiable in the browser (server already running on :3007 → /report-preview).
Build your component to consume the REAL shapes below; open the fixture to see real values.

## Hard rules
- **Render only what's in the block.** Never invent a number/label/series/citation. If a field is
  missing, render nothing for it (the backend already gated — but be defensive with `?.`/defaults).
- **Edit ONLY your assigned file(s).** Don't touch ReportView.js/SectionBlock.js/report.css (LEAD) or
  another renderer. Import shared helpers from the LEAD's files.
- **Apple design tokens only** (`--ink/--ink-2/--ink-3/--ink-4`, `--canvas/--pearl/--parchment/--sunken`,
  `--hairline/--hairline-strong`, `--accent/--accent-weak`, `--success/--warning/--danger` (+`-weak`),
  `--s-1..9`, `--r-*`, `--t-*`, `--dur-*`, `--ease-out`). NO hardcoded hex except inside `.report-fixture` charts via vizTheme.
- **Charts use `components/viz/vizTheme.js`** (`readTokens()`, `chartPalette()`, `intColor(integration)`,
  `withAlpha`, `cleanLabel`, `fmtTime`) so they track the theme. Charts: prefer **recharts** (already a
  dep; see `components/viz/ImpactCharts.js` for the pattern) + custom SVG/HTML for the bespoke ones.
- **Citations**: render every `citations:["F#","E#"]` as small inline `<CiteChip ref onOpen={onOpenCitation}/>`
  (LEAD provides CiteChip). `onOpenCitation(node_id|ref)` opens the existing CitationDetailPanel — wire it through.
- **Valid JSX, compiles clean.** Re-read your file. Strip leaked `**` from any text (`cleanLabel`).

## The ReportSpec (what ReportView receives)
```
report = { archetype, coverage{total_tools,contributed[{integration,count,streams,reasons}],empty[],trust_line}, sections[] }
section = { id, kind, title, when, layer(1|2|3), reason, territory|null, provenance[str], confidence{level,score,why}|null, actions[], blocks[] }
block   = { id, kind, title|null, reason|null, citations[str], confidence{level,score}|null, layer, ...payload }
```
**Section kinds (16 in the fixture, in order):** verdict-sticky, verdict-headline, tldr, kpis,
timeline, causal, evidence, territory-observability, territory-analytics, territory-voice, impact,
ruled-out, caveats, actions, coverage, appendix. `territory-*` sections carry `territory` + a panel title.

## Block payloads (EXACT — from the real fixture)
- **prose** `{text, headline, role:"verdict"|..., citations, confidence}` → headline (big, role=verdict = the lede) + markdown body + cite chips. Use react-markdown (already a dep) for `text`.
- **kpi_row** `{kpis:[{label,value,delta,unit,intent:"neutral"|"bad"|"good",spark}]}` → stat tiles, count-up animate, delta colored by intent, unit suffix.
- **timeline** `{events:[{id,time,date_label,source,label,ref,integration,is_pivot,pivot,pivot_roles}]}` → **vertical annotated timeline, DATE FIRST + bold** (`date_label`), hairline spine, integration-dot per event (intColor), the 3 pivots (first_signal/change/impact) emphasized with a labeled marker. Cite chip per `ref`.
- **chart** `{chart:{type,alternatives[],data_shape,data,encoding:{x,y,color,annotations:[{at,label}]}}}` → see chart types below; render ChartSwitcher with `alternatives`.
- **causal_chain** `{lanes:[{integration,events:[{id,label,time,time_label,ref}]}], dag:{nodes:[{id,label,integration,time}],edges:[{from,to,edge,evidence_span,confidence,style:"solid"|"dashed"|"dotted",opacity}]}, steps:[hop cards]}` → **hybrid: a swimlane (lanes on a shared clock) + a causal DAG (SVG node-link)** with edges drawn per `style`+`opacity` (solid=hard, dashed=weak SIMILAR_TO, dotted=TEMPORAL_NEAR) labeled with `edge`/`evidence_span`. `steps` = ordered "from → [edge] → to" reveal cards. The detective centerpiece.
- **evidence_table** `{rows:[{ref,claim,node_id,integration,timestamp,entail_icon:"confirms"|"correlates"|"insufficient",nli_score}], columns:[{key,label,type}]}` → filterable table; entail_icon → ✓(success)/⚠(warning)/?(muted); ref → cite chip → onOpenCitation(node_id).
- **ruled_out** `{items:[{hypothesis,why,assessment:"likely"|"possible"|"ruled_out",evidence_for[],evidence_against[],citations}]}` → **accordions**, badge per assessment (ruled_out=muted/strikethrough feel, possible=amber, likely=neutral), evidence_for/against as cite chips.
- **caveats** `{cards:[{id,kind,severity:"warn"|"info",title,body,citations,detail}]}` → **amber/neutral warning cards** (severity warn=amber border, info=neutral). The causal caveat is mandatory honesty.
- **actions** `{actions:[{id,label,kind:"primary"|"secondary"|"tertiary"|"danger",target,icon}]}` → tiered buttons (primary=accent solid, secondary=neutral, danger=red w/ confirm). Buttons are non-functional stubs (no backend) — `onClick` may toast "coming soon" or no-op; keep them visually real.
- **coverage_strip** `{coverage:{total_tools:18,contributed:[{integration,count,streams,reasons}],empty[],trust_line}}` → **18 chips** (fixed order jira,linear,github,gitlab,zendesk,intercom,slack,teams,notion,confluence,figma,gdrive,stripe,amplitude,mixpanel,posthog,datadog,sentry): lit chip = contributed (integration color dot + name + count, e.g. "Datadog · 14"), dimmed = in `empty`, with the `trust_line` above.

## Chart types + data (recharts unless noted)
- **line / annotated_line** `data={series:[{time,value,label,source,ref,is_pivot,pivot}],y_label}`, `encoding.annotations:[{at:ISO,label}]` → LineChart over time; annotated_line adds `ReferenceLine` deploy markers at each annotation `at`; pivots highlighted.
- **bar** `data={rows:[{label,value}]}` `[entity,value]` → sorted horizontal BarChart.
- **grouped_bar** `data={rows:[{version,failure_pct,failures,total,classified_total,...}]}` `[version,outcome,count]` → grouped/stacked bars failure vs success per version; highlight the high-failure version (red).
- **donut** `data={series:[{source|integration,count}],x_label,y_label}` `[category,value]` → PieChart innerRadius, intColor per slice, legend.
- **funnel** `data={stages:[[label,count]],steps,labels,counts}` `[stage,count]` → recharts FunnelChart (or custom SVG funnel) with step labels + drop %.
- **ChartSwitcher**: a small icon menu offering `alternatives`; re-renders the SAME `data` as another type. Implement the common alternatives (area, step, column, stacked_bar, lollipop, table); for any alternative you don't implement, fall back to a clean data **table** (never crash).

## Design / motion
- **Detective reveal**: sections animate in **sequence** (fade+rise, `--ease-out`, ~80ms stagger) as ReportView mounts — verdict first, then timeline, causal, etc. Respect `prefers-reduced-motion` (the global guard handles it; don't fight it).
- **Sticky verdict**: the `verdict-sticky` section sticks to the top of the scroll area (position:sticky, glass background) — the conclusion never scrolls away.
- **Section shell** (SectionBlock, LEAD): left **confidence border** (high=success / medium=warning / low=warning / unverifiable=ink-4) when `section.confidence`; a small `reason` caption (ink-4, italic-ish) for auditability; the `provenance` tools as tiny chips; section `actions` top-right.
- **Progressive disclosure**: `layer:3` sections (appendix) render collapsed by default (accordion).
- Density: airy but efficient, 8px grid, hairline separation — matches the rest of the app.

## File plan (one owner per file)
| File | Owner |
|---|---|
| `report/ReportView.js` · `report/SectionBlock.js` · `report/report.css` · `report/CiteChip.js` · `app/report-preview/page.js` · Message.js wiring | **LEAD** |
| `report/blocks/ProseBlock.js` | prose agent |
| `report/blocks/KpiRow.js` | kpi agent |
| `report/blocks/TimelineBlock.js` | timeline agent |
| `report/blocks/CausalChain.js` (swimlane + DAG + steps) | causal agent |
| `report/blocks/EvidenceTable.js` | evidence agent |
| `report/blocks/RuledOut.js` | ruled-out agent |
| `report/blocks/Caveats.js` | caveats agent |
| `report/blocks/ActionBar.js` | actions agent |
| `report/blocks/CoverageStrip.js` | coverage agent |
| `report/blocks/ChartBlock.js` + `report/charts/lineCharts.js` (line/annotated/area/step + ChartSwitcher) | chart-core agent |
| `report/charts/catCharts.js` (bar/grouped_bar/stacked_bar/column/donut/funnel/lollipop/table) | chart-cat agent |

LEAD's `ReportView.js` maps `block.kind` → renderer (a registry). Each renderer is
`export default function XBlock({ block, section, onOpenCitation }) {...}`. `ChartBlock` dispatches
on `block.chart.type` to the chart renderers (imported from charts/lineCharts + charts/catCharts).

## Wiring (LEAD) — Message.js, fallback-safe
In `components/Message.js`, where the investigation answer + viz render: when
`message.investigation?.result?.report` exists and `!typing`, render `<ReportView report={result.report}
result={result} onOpenCitation={onOpenCitation} />` INSTEAD of the current InvestigationAnswer +
InvestigationViz; else keep the current rendering exactly (zero regression). Import ReportView lazily
(next/dynamic, ssr:false) if needed for the charts.

## Verify (every agent): `npm --prefix frontend run dev` is live on :3007. Your renderer must compile
(no errors in the dev log) and render its block from the fixture on /report-preview without throwing.
