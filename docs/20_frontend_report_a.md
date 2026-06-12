# Frontend · Report Renderer A — View, Causal, Evidence, Charts Shell, KPIs

## Thesis

The Report Renderer A subsystem is the product surface that converts a 15-stage, NLI-gated investigation into a readable, auditable, and visually honest case file for a PM. It is not a generic dashboard or a styled LLM-output renderer: every architectural decision — the lead/breakdown progressive-disclosure split, the confidence-capped section pills, the NLI-scored evidence table, the semantically encoded causal DAG, the citation chips wired to real KG node IDs, the intent-grounded KPI tiles — is a direct consequence of the hallucination firewall in the write and read paths. The subsystem's moat is that grounding is visible, not just claimed: every number is pinned to a citation, every causal arrow carries its edge type (hard structural / similarity / temporal), every section header shows its confidence level capped by what the NLI gate will allow, and the "Ruled out" list surfaces every theory the investigator tested and discarded. A competitor rendering an LLM answer as prose produces an output that looks similar; this renderer produces an output that is auditable to the signal. At 17–40+ evidence events per investigation, the two-zone split (lead = verdict + KPIs + impact, breakdown = timeline + causal graph + evidence table + ruled-out + caveats) is the editorial product judgment that makes the answer usable at a glance while keeping every proof one click away.

---

## Architecture & data flow

```
SSE /api/investigate
    └─ investigate_all.py  →  brain/read/synthesize.py  →  brain/read/report/dynamic.py
         emits: ReportSpec JSON  { archetype, sections: [ { id, kind, layer, confidence, provenance, blocks: [ {kind, ...} ] } ] }

                   ↓  (over SSE stream)

    frontend / lib / investigateStream.js
         parses the stream → rjrResult.report

                   ↓  (prop)

    components / Message.js
         next/dynamic import (ssr:false)  →  ReportView.js
              │
              ├─ [lead sections]  →  SectionBlock.js   (forceOpen=true, stagger delay 0..900ms)
              │       │
              │       └─ renderBlocks() via REGISTRY:
              │             kpi_row       →  blocks/KpiRow.js
              │             chart         →  blocks/ChartBlock.js  (dynamic/ssr:false)
              │             causal_chain  →  blocks/CausalChain.js
              │             evidence_table→  blocks/EvidenceTable.js
              │             prose/ruled_out/caveats/actions/coverage_strip/timeline  (other renderers)
              │
              └─ [breakdown sections]  →  SectionBlock.js  (layer 2/3, collapsed-by-default)
                      │
                      └─ same REGISTRY dispatch (timeline always force-collapsed)
              │
              └─ CiteChip.js  (leaf component used by EVERY block renderer that references evidence)
                      ↓  onOpenCitation(nodeId || refId, refId)
                      CitationDetailPanel  (KG node: provenance, evidence_span, nli_score)
```

**Key shared contracts:**
- `section.confidence.level` ∈ `{high, medium, low, unverifiable}` — computed by the R11 NLI gate; causal hypotheses are capped at `medium` (never `high` without verbatim entailment).
- `section.provenance[]` — integration slugs that contributed survivors to the section's scope.
- `block.kind` — the dispatch key. Unknown kinds produce a `.rb-stub` placeholder in `SectionBlock.renderBlocks()`, never a crash.
- Citation refs `[F…]` = NLI-verified KG facts; `[E…]` = telemetry/measured counts from `evidence_tools.py` M-lines. Both resolve via `onOpenCitation` to a `CitationDetailPanel`.
- All CSS uses Apple design tokens (`--s-*`, `--t-*`, `--ink-*`, `--canvas`, `--hairline`) and `prefers-reduced-motion` guards; container queries (not viewport queries) drive responsive layout so the same components work in both the full-page report and narrow chat bubbles.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [ReportView.js](files/frontend_report_a/ReportView.md) | Top-level shell: lead/breakdown split, block-kind registry, staggered reveal | Two-zone progressive disclosure + pure structural dispatcher with zero content-generation surface |
| [SectionBlock.js](files/frontend_report_a/SectionBlock.md) | Per-section shell: confidence pill, provenance chips, accordion, registry dispatch | NLI-capped confidence and integration provenance are structural artifacts, not editorial labels |
| [CiteChip.js](files/frontend_report_a/CiteChip.md) | Inline citation handle `[F12]`/`[E4]` → CitationDetailPanel | Makes every KG provenance receipt interactive; semantic tint distinguishes grounded facts from measured counts |
| [CausalChain.js](files/frontend_report_a/CausalChain.md) | SVG evidence DAG: Kahn-sorted node-link graph with semantically encoded edge styles | Post-NLI edges rendered with honest trust hierarchy (solid/dashed/dotted) across all 18 integrations in one diagram |
| [EvidenceTable.js](files/frontend_report_a/EvidenceTable.md) | Grounded evidence rows: NLI icon, score to 3dp, per-integration filter, container-query responsive | DeBERTa R11 gate exposed as a sortable, filterable UX column — hallucination firewall visible to the PM |
| [ChartBlock.js](files/frontend_report_a/ChartBlock.md) | Chart dispatcher: 12 chart types, honest switcher, FallbackTable degradation | Switcher only offers types with real renderers; never crashes, never invents; styled-jsx bug fixed via global injection |
| [KpiRow.js](files/frontend_report_a/KpiRow.md) | Headline metrics: count-up animation, intent coloring, sparklines, citation pins | Intent color is outcome-grounded (discovered semantics, not keyword match); `fmtNumber` is SSR-safe locale-independent |

---

## Deep dive

### ReportView.js

`ReportView` is the structural spine of the entire report: a flat `REGISTRY` object (`{ prose, kpi_row, timeline, chart, causal_chain, evidence_table, ruled_out, caveats, actions, coverage_strip }`) and a single `useMemo` pass that partitions `report.sections` into a LEAD zone (verdict, KPIs, impact — always open) and a BREAKDOWN zone (everything else — behind one toggle, conditionally mounted so the DOM is absent until expanded). `ChartBlock` is the only lazy-loaded renderer (`next/dynamic`, `ssr:false`) keeping recharts out of the server render so prose, KPIs, and the causal chain can paint first.

Two hard-coded sets govern context-sensitive rendering: `PROSE_RESTATEMENT_IDS` (`verdict-sticky`, `verdict-headline`, `tldr`) are dropped when `leadWithProse=false` (chat context — the investigation's prose answer already stated the verdict, showing it again would double-restate); `LEAD_IDS` defines the always-open first-read zone. Lead sections receive `forceOpen=true` and stagger at 80ms per section, hard-capped at 900ms total for a 16-section report. The cleverest single decision here is the REGISTRY pattern itself: adding a new block type is a one-line registry entry plus a component file, and unknown kinds never crash (they render a visible `.rb-stub`), so backend spec evolution is automatically safe.

---

### SectionBlock.js

`SectionBlock` is the universal section wrapper: it contributes the auditability furniture (confidence pill, temporal label, integration provenance chips) and dispatches the section's typed blocks to renderers via the passed-in registry, keeping itself completely decoupled from any specific block type. The confidence pill (`ConfidencePill`) and provenance row (`Provenance`) are not editorial — they are computed artifacts surfaced from the NLI gate and evidence chain in the read path. A "Medium confidence" pill on a root-cause finding is the product contract: the NLI gate explicitly caps causal hypotheses at `medium`; `ConfidencePill` makes that cap visible.

The cleverest mechanism is `blockCountLabel`, a 9-branch content analysis function that produces semantically meaningful accordion hints ("4 claims", "3 theories", "7 events", "N/18 sources") rather than a generic item count, so a PM can decide whether expanding a section is worth their time before clicking. A separate deliberate product override unconditionally collapses the timeline section regardless of its stored `layer` — a 40-event timeline rendered open inline would bury the conclusions, and the guard is future-proof against composer changes. Duplicate heading dedup (lowercased markdown-stripped `title` comparison) silently suppresses the double-header anti-pattern that LLM composers naturally produce by echoing the section title inside the first block.

---

### CiteChip.js

`CiteChip` is a 47-line leaf component but it is the terminal surface of the entire hallucination firewall: it makes every KG provenance receipt reachable from anywhere in the report with a single click. The prefix-based kind classification (`id.toUpperCase().startsWith('E')` → `telemetry` (warning-amber); else → `fact` (accent-blue)) communicates epistemic trust level without a legend — blue = NLI-verified KG node, amber = measured event count from `evidence_tools.py` M-lines. When `onOpen` is provided the chip becomes a keyboard-accessible button (`role="button"`, `tabIndex=0`, `Enter`/`Space` handler) that calls `onOpen(nodeId || id, id)` — the `nodeId` (an ArcadeDB RID like `#1:4372`) lets the parent fetch the full KG node rather than just the string ref.

The design decision documented in the component's own JSDoc is that all visual behavior lives in `report.css` under `rb-cite` design tokens — no inline styles, no local CSS — so the chip automatically adapts to dark/light themes without code changes. The moat is not the 47 lines; it is the 15-stage write path that populates the `node_id`s the chip surfaces.

---

### CausalChain.js

`CausalChain` is the 741-line SVG evidence graph that renders the `causal_chain` block as a layered node-link DAG where every arrow is a post-NLI, post-entity-resolution KG edge. The layout function `layoutDag` runs Kahn's longest-path topological sort (guard counter `ids.length * 4 + 8` for cycle protection) to assign each node a horizontal column, then sorts within each layer by ISO timestamp then label — fully deterministic, same input always produces the same SVG. Within-column nodes are vertically centered against the tallest column; cross-column edges use cubic Bezier paths so crossing lines read apart; same-column edges are straight lines.

The semantically critical decision is `dashFor(style)`: `solid` (strokeDasharray: undefined) for hard structural edges (`REFERENCES`, `SHARED_ENTITY` — the text literally says it, or ER confirmed it), `'7 5'` (dashed) for `SIMILAR_TO` (embedding cosine), `'2 5'` (dotted) for `TEMPORAL_NEAR` (temporal co-occurrence). This maps directly to the descending-trust edge hierarchy in §5 of the design spec. A PM reading the graph can immediately distinguish "we are certain these signals share an entity" from "these events happened near each other." Duplicate parallel edges are collapsed before drawing via a `(from|to|edge)` key Map, keeping the richest by `confidence ?? opacity`. The swimlane and step-card views are fully implemented but currently suppressed as redundant with the DAG — an explicit design record in the code comments.

---

### EvidenceTable.js

`EvidenceTable` makes the R11 DeBERTa-NLI gate public-facing: it renders every evidence fact the investigator retrieved as a table row carrying the verbatim claim, its source integration with a `intColor` dot, its timestamp, an entailment icon (✓ `confirms` / ⚠ `correlates` / `?` `insufficient`), and the NLI score to 3 decimal places in tabular-nums monospace. The filter pills (one per integration slug, derived from `rows` in a stable insertion-ordered `useMemo`) let a user narrow the evidence to a single tool without re-running the investigation; the Score column header cycles a 3-state sort (`null → desc → asc → null`) to triage confidence.

The container-query responsive switch (CSS `container-type: inline-size` + `@container (max-width: 559px)`) renders a standard `<table>` above 560px and a stacked `EvidenceCard` list below — both views share the same three atom components (`EntailBadge`, `SourceTag`, `ScoreText`) and the same `visible` array, so the two layouts can never drift. `fmtScore` handles `null`/`NaN`/`undefined` gracefully with an em-dash; `DEFAULT_COLUMNS` is the fallback when the block omits a column spec; `if (!rows.length) return null` prevents an empty container. The combination of cross-integration provenance per row, NLI score per fact, and filterable integration pills is only possible because the read path maintains full provenance from extraction through synthesis.

---

### ChartBlock.js

`ChartBlock` is the report's chart dispatcher: it resolves the `block.chart.type` to one of 12 Recharts-based renderers across two files (`lineCharts.js`: `line`, `annotated_line`, `area`, `step`; `catCharts.js`: `bar`, `grouped_bar`, `stacked_bar`, `column`, `donut`, `funnel`, `lollipop`, `table`) via a flat `RENDERERS` map, and provides a `ChartSwitcher` icon menu for the user to swap between the primary type and declared alternatives using the same underlying data.

The cleverest correctness mechanism is the `types` memo: it explicitly drops any alternative from `chart.alternatives` whose `RENDERERS[t]` slot is falsy — unbuilt chart types (heatmap, waterfall, treemap) are simply not offered, preventing the misleading pattern of listing a type name while silently falling back to a raw data table underneath it. The always-present `"table"` option ensures there is always one working fallback. `FallbackTable` itself handles all three backend data shapes (`rows[]`, `stages[][]`, `series[]`) via `flattenChartData`. The deliberate omission of `CiteChip` on chart blocks is documented in the code: a chart aggregates many source signals; showing `[F1]…[F26]` chips on every bar would overwhelm the data, and provenance lives in the adjacent Evidence table. The `ChartChromeStyle` global injection (with inline comment explaining the styled-jsx static-literal bug it prevents) is institutional memory against a non-obvious Next.js gotcha.

---

### KpiRow.js

`KpiRow` renders the investigation's headline metrics as an animated responsive grid of tiles, each showing a count-up animated number, an intent-tinted delta pill, an optional SVG sparkline, and a citation row pinning the metrics to their evidence nodes. The `useCountUp(target, enabled)` hook drives a `requestAnimationFrame` loop over 600ms using `EASE_OUT = 1 - (1-t)^3`; `prefersReducedMotion()` short-circuits to the final value for accessibility (WCAG 2.1 §2.3.3); the hook cleans up the rAF on unmount.

`fmtNumber` is the SSR-safety decision that prevents React hydration mismatches: it uses a locale-independent regex-based comma formatter (`/\B(?=(\d{3})+(?!\d))/g`) rather than `toLocaleString()`, which varies between Node.js SSR runtime and browser. `isInlineUnit` disambiguates math suffixes (`%`, `$`, `ms`) from word-level source captions (`github`, `slack`) via a two-character length + no-multi-letter-run rule, preventing a source name from rendering at 28px inside the metric value row. The `intent` color (bad/good/warn → `--danger`/`--success`/`--warning`) is outcome-grounded — it is set by the R8.5 evidence agent's outcome-discovery stage, not keyword-matched sentiment — so the red/green coloring carries real meaning. The CSS container-query grid (`2-up → 3-up at 432px → 6-up at 820px`) adapts to actual column width, not viewport, so the same tiles render correctly in a chat bubble and a wide report panel.

---

## Moats in this subsystem

- **Progressive disclosure without information hiding.** Lead zone (verdict, KPIs, impact) always open; 40-event timelines, causal graphs, evidence tables, ruled-out theories behind one toggle, conditionally mounted. Proof: `LEAD_IDS`/`PROSE_RESTATEMENT_IDS` sets in `ReportView`; `isCollapsible` unconditional-timeline guard in `SectionBlock`.

- **Grounding is visible, not just claimed.** `EvidenceTable` exposes the R11 DeBERTa-NLI scores to 3 decimal places in a sortable column. `CausalChain` encodes edge trust as solid/dashed/dotted SVG dash patterns directly from the backend's descending-trust edge hierarchy. `SectionBlock` renders NLI-capped confidence pills and integration provenance chips as structural artifacts computed from the read path. Proof: `ENTAIL` table in EvidenceTable; `dashFor()` in CausalChain; `CONF_LABEL` / `ConfidencePill` in SectionBlock.

- **Every number is a citation.** Every `KpiRow` metric, every `EvidenceTable` row, every `CausalChain` node is pinned to a `CiteChip` that resolves to a real ArcadeDB KG node — provenance, NLI score, verbatim evidence span. Proof: `block.citations` → `CiteChip` → `onOpenCitation(nodeId, refId)` wired throughout all block renderers.

- **Semantic tinting as trust signaling.** `[F…]` chips (accent-blue) = NLI-verified KG facts; `[E…]` chips (warning-amber) = measured event counts from `evidence_tools.py`. `KpiRow` intent coloring is outcome-grounded (discovered from event-name/status semantics), not keyword-matched. Proof: `CiteChip` prefix dispatch; `INTENT_VAR` in KpiRow.

- **Deterministic rendering for shareable investigations.** `layoutDag` (Kahn topological sort, timestamp tiebreak) produces the same SVG for the same data. `fmtNumber` is locale-independent (regex, not `toLocaleString`). `CoverageStrip` renders all 18 tools in fixed `TOOL_ORDER` regardless of which contributed. Proof: `layoutDag` lines 188–257 in CausalChain; `fmtNumber` comment in KpiRow; `TOOL_ORDER` in CoverageStrip.

- **Honest chart switcher — no fake types.** `ChartBlock`'s `types` memo drops any alternative whose `RENDERERS[t]` slot is falsy before presenting the switcher menu. Users never see a chart type label that silently degrades. Proof: `add(t)` guard `if (!RENDERERS[t]) return` in ChartBlock.

- **Cross-integration provenance in every view.** `CausalChain` DAG colors nodes by `intColor(node.integration)` — Stripe, GitHub, Jira in the same SVG. `EvidenceTable` carries per-row integration dots and filter pills. `SectionBlock` shows provenance chips per section. All 18 tools share one EmbeddingGemma vector space so the topology reflects actual entity-resolution matches, not text proximity alone. Proof: `intColor` usage in CausalChain, EvidenceTable, SectionBlock; ER pipeline in `brain/stage2_er.py`.

- **Registry dispatch is crash-safe on spec evolution.** Unknown `block.kind` produces a `.rb-stub` labeled placeholder, never a JavaScript error. New chart types in `catCharts.js` become available in the switcher without changes to `ChartBlock`. Proof: `registry?.[block.kind]` fallback in `SectionBlock.renderBlocks`; `Cat.*` namespace import in ChartBlock.

- **Container-query responsive layout, not viewport.** `EvidenceTable` (560px), `KpiRow` (432px / 820px), and chart containers all use `container-type: inline-size` + `@container` queries so they render correctly in both narrow chat bubbles and wide report panels without JavaScript measurement. Proof: CSS in EvidenceTable and KpiRow style blocks.

---

## For the website

**"The answer at a glance — the full proof one click away."**
Atmos shows PMs the verdict and headline numbers immediately in the lead view. The full causal graph, evidence table, ruled-out theories, and 18-integration coverage strip are a single "Show the full breakdown" click away — no scrolling past walls of data, no missing detail.

**"Every number is a citation, not a black box."**
Each metric, timeline event, and causal edge in the Atmos report carries a clickable citation chip (`[F12]`, `[E4]`) that opens the exact KG node — provenance, NLI entailment score, verbatim evidence span. PMs can trace any headline figure to the raw source signal, not accept it on faith. Proof point: the investigation for "why are checkouts dropping?" pins "183 failed events" to the exact Stripe charge records.

**"Cross-tool causality in one diagram."**
The causal chain view shows a Stripe charge, a GitHub commit, and a Jira issue in the same node-link graph, colored by integration, because Atmos resolves entities across all 18 connected tools. No single-integration analytics tool can offer this. Proof point: every arrow is a KG edge that survived NLI fact-checking and entity resolution — the edge legend distinguishes hard structural links from similarity-based and temporal links.

**"Two colors. Two trust levels."**
Blue chips are NLI-verified KG facts. Amber chips are measured event counts from the evidence agent. Red/green on a KPI tile reflects outcome semantics discovered from event names and status fields — not keyword-matched sentiment. The AI's epistemic confidence is visible at a glance before a PM draws a conclusion.

**"Honest about what it does not know."**
The "Ruled out" section surfaces every hypothesis the investigation tested and discarded, with the counter-evidence that killed it. The causality note — always sorted first in the Caveats block with a 3px amber accent — distinguishes correlation from entailment on every answer. The 18-integration coverage strip shows all tools queried, dimming the ones that returned no data.

**"Confidence you can sort."**
The NLI score column in the evidence table is sortable: highest-grounded facts surface in one click. No other PM-facing AI investigation tool exposes the underlying entailment scores that separate a confirmed fact from a loose correlation.
