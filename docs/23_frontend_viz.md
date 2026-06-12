# 23. Frontend — Investigation Vizzes

## Thesis

The Investigation Vizzes subsystem is the proof layer of the Atmos Investigator: six tightly
coordinated React components that turn the read path's grounded, NLI-verified, PCST-bounded
evidence into interactive, inspectable, auditable visuals. Where most AI products answer a
"why" question with prose and ask the user to trust it, Atmos answers with prose *and* a force-
directed evidence network colored by edge trust, a cross-integration horizontal flow trace, a
timestamped Role-badged evidence table, a competing-hypothesis funnel, and a full impact
metrics dashboard — every number and every edge traceable to a real KG record with a receipt.
The moat is not that the charts are pretty; it is that every pixel reflects a grounded fact
from the write-path knowledge graph, all six renderers stay in perfect dark/light parity because
design tokens are resolved through a single `getComputedStyle` bridge that Canvas, SVG, and DOM
renderers all share, and every LLM-generated string is Markdown-stripped by both the backend
and a JS-twin firewall at the render boundary. A competitor would need to replicate the full
two-layer KG, the entity-resolution matchmaker, the PCST-bounded jury survivors, the Case-File
Contract role taxonomy, and the cross-renderer token bridge just to reach feature parity.

---

## Architecture & data flow

The subsystem has one shared utility layer (`vizTheme.js`) and five specialized renderers. Data
originates in the read-path pipeline running in system python3, flows over the `/api/investigate`
SSE endpoint as a `visualizations` array, and is assembled by `lib/investigateStream.js` before
being handed to the React component tree.

```
brain/read/investigate_all.py  (system python3, PURE READ)
  └── R8 hypothesize  →  investigate.py       →  viz.py:_hypothesis_viz_data()
  └── R8.5 events     →  events.intelligent_scan
                          evidence_tools.classify_events  →  viz.py:_impact_viz_data()
  └── R7 PCST bound   →  viz.py:_subgraph_viz_data()     → EvidenceGraph
                          viz.py:_flow_chain()            → BlockFlowDiagram
  └── casefile.py     →  contract_timeline_rows()
                          viz.py:_timeline_events()       → TimelineDiagram
  ↓  SSE  /api/investigate  (FastAPI .venv)
lib/investigateStream.js        (browser)
  └── collects all SSE viz chunks → visualizations[]
components/InvestigationViz.js  (browser)
  └── VizPanel tab dispatcher
        ├── viz.type === 'impact'      → ImpactCharts.js
        ├── viz.type === 'graph'       → EvidenceGraph.js
        ├── viz.type === 'flow'        → BlockFlowDiagram.js
        ├── viz.type === 'timeline'    → TimelineDiagram.js
        └── viz.type === 'hypotheses'  → HypothesisBoard.js
              (all five import from vizTheme.js)

app/page.js  →  calls vizTheme.refreshTokens() on theme toggle
```

**Shared data contracts:**
- All renderers receive data from `brain/read/viz.py`; they never query the DB directly.
- DB tables consulted upstream: `kg_nodes`, `kg_edges`, `kg_node_facts`, `signal_clean`,
  `candidate_triples` (via `evidence_tools`).
- Node drill-down: `TimelineDiagram` and `BlockFlowDiagram` fire `onSelect(id)` →
  `VizPanel` → `NodeDetail` → `GET /api/graph/node/{id}` (live KG, never stale cache).
- Theme: `vizTheme.readTokens()` is the single source of truth for every color in every
  renderer; `app/page.js` calls `vizTheme.refreshTokens()` on toggle.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [vizTheme.js](files/frontend_viz/vizTheme.md) | Shared design-token resolver, 18-integration palette, formatters, and Markdown stripper | Single `getComputedStyle` bridge makes Canvas + SVG + DOM track live CSS tokens; golden-angle palette guarantees perceptual separation across all 18 integrations |
| [ImpactCharts.js](files/frontend_viz/ImpactCharts.md) | Five-panel recharts metrics dashboard (KPI row, outcome donut, version failure bars, cross-integration stacked bars, success-type breakdown) | Every number is KG-scoped and outcome-classified by `evidence_tools.classify_events`; never renders on zero data |
| [EvidenceGraph.js](files/frontend_viz/EvidenceGraph.md) | Interactive react-force-graph-2d canvas showing the PCST-bounded evidence subgraph with trust-coded edge colors | `linkColor` encodes the full KG trust hierarchy (SHARED_ENTITY → accent 0.7, TEMPORAL_NEAR → success 0.55, MENTIONS → ink 0.5); edge tooltip surfaces the verbatim `evidence_span` |
| [BlockFlowDiagram.js](files/frontend_viz/BlockFlowDiagram.md) | Horizontally scrollable topological-sort chain of KG nodes with labeled directional connectors | Zero-dependency DFS linearization makes cross-tool causal chains (jira → github → stripe) legible as a left-to-right flow; each connector labels its KG edge type explicitly |
| [TimelineDiagram.js](files/frontend_viz/TimelineDiagram.md) | Timestamped evidence table of reasoner-cited KG records with Role badges (causal / falsifier / pre_trigger / background / impact) | Rows are selected from the synth model's own `(F#)`/`(E#)` inline citations via the Case-File Contract, not a heuristic scan; Role badges expose the reasoning classification directly |
| [HypothesisBoard.js](files/frontend_viz/HypothesisBoard.md) | Competing-theory funnel (likely / possible / ruled_out cards) with NLI-verified verdict panel | `data.root_cause` is the One-Brain synthesizer output that passed the DeBERTa-NLI gate, not the raw R8 hypothesis; ruled-out theories are shown, not suppressed |

---

## Deep dive

### vizTheme.js

`vizTheme.js` is the single contract that lets Canvas (react-force-graph-2d), SVG (recharts),
and DOM elements all track the same live design system. Both rendering engines are opaque to
the CSS cascade at draw time, so the module reads `getComputedStyle(document.documentElement)`
once per theme change, caches the resolved object keyed on the `data-theme` attribute, and
hands concrete hex/hsl strings to every renderer. `refreshTokens()` is the two-line cache-bust
called from `app/page.js` on theme toggle; every subsequent `readTokens()` call on the same
theme is a direct object return with zero DOM access.

The 18-integration categorical palette (`INT_COLORS`) uses the golden-angle hue step
(`i × 137.508° mod 360°`), the mathematically optimal strategy for maximum perceptual
separation across any prefix of N categories — 20° equal spacing would produce perceptually
adjacent pairs at N=18, golden angle does not. All 18 hues share fixed saturation (47%) and
lightness (62%) so the palette is cohesive on both canvas backgrounds and neither color shouts.

`cleanLabel` is the defense-in-depth piece: an 8-regex Markdown strip (fences, inline code,
bold `**`, italic `*`, underline `__`, strikethrough `~~`, links, heading markers) that is the
explicit JS twin of `casefile.strip_md` in the backend. It was tracked as "Phase 1 / FIX 4"
and resolves the "letters not complete" bug where LLM-emitted `**Checkout & Cart Issues**` in
a topic name appeared as raw asterisks inside chart legends and axis labels. Stripping happens
on both sides: backend on KG write, frontend at render — either layer can fail without
corrupting what the PM sees.

---

### ImpactCharts.js

`ImpactCharts` is the "Metrics" tab: a grounded telemetry dashboard built from numbers the KG
actually measured, not estimated. The data arrives from `brain/read/viz.py:_impact_viz_data`,
which takes the `event_scan` dict produced by `events.intelligent_scan` — the topic-first,
graph-grounded event retrieval that traverses KG topic and entity edges outward from jury
survivors, then classifies event names by outcome using `evidence_tools.classify_events`'s
deterministic vocabulary (e.g. Mixpanel `Purchase` = success, Stripe `status=failed` = failure,
not keyword guessing).

The component renders five conditional charts: an outcome-split donut, a per-version failure
stacked bar, a top-errors horizontal bar (capped at 5 entries), a per-integration stacked bar
(up to 8 tools), and a successful-event-types bar. The primary guard is `if (!data ||
!(data.total_events > 0)) return null` — the expression handles `undefined`, `null`, `0`, and
`NaN` and enforces the product's "real values or nothing" doctrine. Each series additionally
filters out zero-value rows before rendering, so a pure-failure scenario shows only the fail
segment in the donut rather than empty success/neutral segments. Legend entries on the donut
embed the actual count inline (`"Failed — 209"`) because the donut geometry alone only shows
values on hover; the embedded label satisfies the doctrine without forcing the PM to hover.

The cross-integration stacked bar is the view no single-tool dashboard can produce: it shows
failure/success/neutral breakdowns across all implicated SaaS tools simultaneously, a direct
product of the shared 768-d EmbeddingGemma vector space and cross-tool entity resolution that
the write path built.

---

### EvidenceGraph.js

`EvidenceGraph` renders the R7 PCST-bounded evidence subgraph as a force-directed network.
The cleverest piece is `linkColor`: a four-branch function that maps the KG edge type string
to a themed, opacity-bearing color that directly encodes the trust hierarchy defined in
`CLAUDE.md §5`. `SHARED_ENTITY` and `REFERENCES` edges — the hardest evidence (resolved
canonical entity, or literal text citation) — are drawn in `accent` at opacity 0.7. `TEMPORAL_NEAR`
(measured correlation) gets `success` at 0.55. `MENTIONS` (weakest) gets `ink4` at 0.5.
Unknown edge types fall to `ink3` at 0.45. The result is that the PM's eye finds the strongest
chain immediately without reading any legend — the grounding hierarchy is spatially encoded.

The component loads `react-force-graph-2d` via Next.js `dynamic()` with SSR disabled (Canvas
APIs are browser-only). A `MutationObserver` on `document.documentElement`'s `data-theme`
attribute calls `refreshTokens()` then `setTk(readTokens())` on theme flip, so node halos,
edge colors, and labels recolor without re-mount — the standard approach of hardcoding canvas
colors would silently break on theme change. Node labels are run through `cleanLabel` inside
the `useMemo` graph-data computation, and orphan edges (whose source or target IDs do not
appear in the node set) are filtered out before the graph is handed to the renderer, preventing
crashes on sparse PCST subgraphs. The 3-node + 1-edge guard is applied upstream in `viz.py`
before the payload reaches the component at all.

---

### BlockFlowDiagram.js

`BlockFlowDiagram` renders the cross-tool causal chain as a horizontally scrollable,
topologically sorted sequence of node cards with labeled connector arrows — the most
legible view for a non-technical PM who wants to read `jira issue → (shared entity) →
github commit → (temporal near) → stripe failed charge` as a left-to-right story.

The topological sort (`layoutOrder`) is a self-contained DFS with a cycle guard, running
in O(nodes + edges), with no library dependency. Root detection uses the `incoming` set
(any node not appearing as an edge target is a root). After the DFS, any unreached node
(disconnected components) is appended in declaration order. The fallback for fully-cyclic
or single-node inputs uses declaration order directly. The animation stagger delay is capped
at `Math.min(i, 8) * 45ms` so chains longer than 9 nodes do not produce a multi-second reveal
tail; nodes 9+ land simultaneously with node 8. The connector between cards highlights when
either the current node or its predecessor is active (`on || sel === order[i-1]?.id`), making
the highlighted path visually contiguous along the chain rather than just spotlighting a single
card. Every node title passes through `cleanLabel` before rendering.

---

### TimelineDiagram.js

`TimelineDiagram` is the timestamped evidence table — but the rows are not a raw event log.
They are the specific KG records the AI reasoner cited, selected by `casefile.contract_timeline_rows`
from the synthesis model's own inline `(F#)` and `(E#)` citation markers (or from the Case-File
Contract trailer's `ref_classes`). The connection between "what the AI wrote" and "what appears
in the table" is mechanical and auditable, not heuristic.

The Role badge system (`causal` / `pre_trigger` / `falsifier` / `background` / `impact` /
`cited`) is the component's deepest moat. The `hasTags` detection (`events.some(ev => ev.tag)`)
suppresses the column entirely when no tags are present (avoiding a blank column for older
investigations). When tags are present, `causal` renders in `--danger` red, `falsifier` in
`--accent` blue, `background` in `--ink-4` muted — a semantic color system derived from
`VALID_CLASSES` in `casefile.py`, not a second LLM pass. The old design had a `_ruled_out_llm`
function that fabricated verification claims; Phase 1 of the read-path architecture audit
deleted it and the badges replaced it with the grounded classification. The component slices
but never re-sorts the event array, preserving the upstream chronological ordering established
by `contract_timeline_rows`. Collapse threshold is `COLLAPSE_AT = 8`; beyond that a "Show all
N events" toggle is rendered.

---

### HypothesisBoard.js

`HypothesisBoard` renders the "Theories" tab: 2–4 competing root-cause hypotheses from the
R8 Hypothesize stage, each tagged `likely` / `possible` / `ruled_out`, followed by a verdict
panel showing the NLI-verified conclusion. The primary hypothesis carries a 4px accent border
(`iviz-hyp-card--primary`) to make it visually dominant without hiding the others — `ruled_out`
cards are de-emphasized (opacity 0.55) but never suppressed, exposing the AI's deliberation.

The critical subtlety is the data source of `data.root_cause`: it is NOT the raw R8 primary
hypothesis statement but the `result.root_cause` produced by the One-Brain R10 synthesizer —
the sentence that has already passed DeBERTa-NLI grounding against retrieved evidence and the
arithmetic consistency check in `casefile.py`. The `viz.py` source comment is explicit: "the
verdict shown in widgets is the narrative-derived root_cause (One Brain) — sanitized but NOT
truncated to a fragment." An earlier version surfaced the raw R8 output, which could be a
hypothesis that later failed the NLI gate. Phase 1 / FIX 3 closed that path.

The assessment vocabulary is locked upstream: `investigate.py` normalizes any out-of-vocabulary
value from the LLM to `"possible"`, so the three CSS modifier classes (`--likely`, `--possible`,
`--ruled_out`) are exhaustive and the component never misses a class. The confidence badge uses
the full-pipeline `result.confidence` (no floor forced), ensuring the badge matches the prose —
the mismatch that was patched in Stage 3 of the chat reliability audit.

---

## Moats in this subsystem

- **Cross-renderer design-token bridge.** A single `getComputedStyle` read per theme change
  feeds resolved color values to Canvas, SVG, and DOM renderers simultaneously. No other chart
  stack in this space tracks live CSS custom properties across all three rendering engines.

- **Golden-angle categorical palette.** `i × 137.508° mod 360°` guarantees maximum perceptual
  separation for any N integrations; 18 tools at 20° spacing produces perceptually adjacent
  pairs, golden angle does not. Proven mathematically, not tweaked by hand.

- **JS-twin Markdown firewall.** `vizTheme.cleanLabel` is the explicit frontend parity of
  `casefile.strip_md`. Eight regex passes close every LLM markdown-bleed vector at the render
  boundary, independent of whether the backend stripped on write. This is the documented fix
  for the "letters not complete" bug.

- **KG trust hierarchy in `linkColor`.** Four opacity levels for four edge types directly
  encode the CLAUDE.md §5 trust ordering (SHARED_ENTITY > TEMPORAL_NEAR > MENTIONS > unknown)
  as a spatial visual signal — no legend required to see which evidence is hard and which is weak.

- **Role badge taxonomy.** Six-value enum (`causal / pre_trigger / falsifier / background /
  impact / cited`) sourced from `casefile.VALID_CLASSES`, not a second LLM pass, replaces the
  deleted `_ruled_out_llm` fabrication path. The PM sees the reasoning classification directly.

- **Citation-anchored timeline rows.** Rows are selected from the synth model's own inline
  citation markers via `contract_timeline_rows` — the link between the narrative and the table
  is mechanical, not a re-scoring pass. Proven by the One-Brain architecture audit (Phase 1).

- **NLI-gated verdict in HypothesisBoard.** `data.root_cause` is the R10 synthesizer output
  that has passed DeBERTa-NLI grounding before being stored in `result.root_cause`. The UI
  cannot surface a hypothesis that failed the grounding gate.

- **KG-scoped, outcome-classified metrics.** ImpactCharts numbers trace back to
  `events.intelligent_scan` (topic-first graph traversal, not a full-scan of all telemetry)
  plus `evidence_tools.classify_events` (deterministic outcome vocabulary). The blast-radius
  numbers are specific to the incident, not noisy cross-team aggregates.

- **"Real values or nothing" doctrine.** Every chart and every tab has an explicit empty guard
  returning `null` rather than skeleton axes. Zero grounded events → zero charts rendered →
  honest "no data" — mirroring the read path's no-data exit for 0 grounded survivors.

---

## For the website

- **"See the evidence chain, not just the verdict."** Atmos renders the cross-tool causal chain
  as an interactive force-directed network and a horizontal flow diagram — every edge color-coded
  by its type of proof (shared entity, text reference, timestamp overlap) — so the PM can inspect
  the reasoning path rather than accept a black-box conclusion.

- **"18 tools, one force graph."** Entity resolution collapses cross-tool mentions to single KG
  nodes, so a GitHub commit, a Stripe charge, and a Jira issue that all reference `v2.2.1` appear
  connected in the same canvas with three distinct integration colors. No per-tool dashboard produces
  this view.

- **"See every theory, not just the winner."** The Theories tab shows all competing hypotheses the
  AI generated — `likely`, `possible`, and `ruled_out` — in a visual funnel ending in the NLI-verified
  verdict. The AI shows its deliberation; the PM audits it.

- **"Every evidence row has a reason."** The Timeline table shows only the records the synthesis
  model actually cited in its narrative, tagged by their reasoning role: causal driver,
  counter-evidence tested and rejected (`falsifier`), background context, or measured impact.
  Not a log dump — a grounded audit trail.

- **"Every number is grounded."** The Metrics tab measures only events the KG structurally ties
  to the incident, classified by real outcome semantics. The failure count, the per-version breakdown,
  and the cross-integration stacked bar all trace back to receipts in the knowledge graph.

- **"Dark and light mode, everywhere, for real."** Investigation charts, force graphs, and flow
  diagrams track the live design system in real time — canvas, SVG, and DOM stay pixel-perfect in
  both themes because design tokens are resolved once through a single `getComputedStyle` bridge and
  fed to every renderer. No hardcoded colors, no broken dark-mode charts.

- **"AI-safe labels, double-firewalled."** LLM-generated topic names and hypothesis statements are
  Markdown-stripped at the backend write stage and again at the frontend render boundary. Charts and
  timelines show clean labels regardless of what the model emits — a two-layer guard against AI bleed
  into the product UI.
