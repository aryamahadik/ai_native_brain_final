# ReportView.js — the structured investigation report shell and block dispatcher

**`frontend/components/report/ReportView.js`** · subsystem: Frontend · Report Renderer A (view, causal, evidence, charts shell, KPIs) · ~151 lines · **Next.js frontend** (React client component; runs in the browser, never on the server-render path for block content).

---

## What it is

`ReportView` is the top-level shell that turns an LLM-composed `ReportSpec` object (the structured investigation report produced by the RJR read path) into a two-zone React UI: a calm "lead" zone showing only the highest-signal visuals, and a full "breakdown" zone hidden behind a single toggle. It owns the block-kind-to-renderer **registry** — a flat map of ten block types (`prose`, `kpi_row`, `timeline`, `chart`, `causal_chain`, `evidence_table`, `ruled_out`, `caveats`, `actions`, `coverage_strip`) — and delegates every render to the correct specialist component. Its job is structure and pacing, not content: it never invents, filters, or transforms the investigation's data.

---

## Where it sits

**Called by:**
- `components/Message.js` — dynamically imported (`next/dynamic`, `ssr:false`) and mounted when an RJR investigation result carries a `report` object and the route is not `lookup`.
- `app/report-preview/page.js` — the dev/verify harness that renders the real composed ReportSpec fixture (`frontend/.report-fixture.json`) so every renderer is checkable in isolation.

**Calls into:**
- `SectionBlock` (same directory) — the per-section shell: renders confidence pills, provenance chips, section actions, accordion disclosure, and delegates blocks to the registry.
- `blocks/ProseBlock` — markdown narrative, verdict lede, TL;DR bullets, appendix items.
- `blocks/KpiRow` — headline metric tiles with count-up animation and inline sparklines.
- `blocks/TimelineBlock` — chronological event list with pivot markers and a "show all N events" overflow toggle.
- `blocks/ChartBlock` — lazy-loaded (`dynamic`, `ssr:false`) chart dispatcher (recharts + bespoke SVG); dispatches further on `block.chart.type`.
- `blocks/CausalChain` — three-view causal renderer: swimlane by source, deterministic layered DAG (SVG node-link), step-by-step hop cards. As of the current build, only `CausalDag` is rendered; the swimlane and steps views were removed as redundant with the timeline and DAG.
- `blocks/EvidenceTable` — the grounded evidence table: ref, claim text, source integration, timestamp, NLI entailment icon (✓/⚠/?), NLI score; filterable by integration, sortable by score; responsive wide-table / narrow-stacked-card switch.
- `blocks/RuledOut` — collapsed-by-default accordion list of theories tested and discarded, each with assessment badge, "why" reasoning, and evidence-for/evidence-against cite chips.
- `blocks/Caveats` — honesty block: amber left-accent notes for warnings; mandatory "Causality note" card placed first.
- `blocks/ActionBar` — tiered next-step buttons (primary/secondary/tertiary/danger), stubs in the current build.
- `blocks/CoverageStrip` — the 18-integration coverage mosaic (lit chips for contributing tools, dimmed for tools queried with no result).
- `CiteChip` — inline citation handles `[F12]` / `[E4]` wired to the parent's `CitationDetailPanel`.
- `report.css` — the shared design foundation (all `.rb-*` tokens, animation keyframes, confidence pill family, reduced-motion guard).

**Upstream data shape:** `report` is `{ archetype?: string, sections: Section[] }`. Each `Section` is `{ id, kind, layer, title, reason, when, confidence, provenance, actions, blocks: Block[] }`. Each `Block` is `{ kind, ...kind-specific fields }`. The `archetype` string is forwarded as `data-archetype` on the root `<div>`.

**Upstream context:** `result` (the full `rjrResult`) and `onOpenCitation` are threaded from `Message.js`. `onOpenCitation` resolves a `(nodeIdOrRef, ref)` pair to a `CitationDetailPanel` payload.

---

## Code walkthrough

### Imports and lazy chart loading (lines 1–25)

```js
const ChartBlock = dynamic(() => import('./blocks/ChartBlock'), {
  ssr: false,
  loading: () => <div className="rb-stub" data-kind="chart"><span className="rb-stub-tag">chart</span></div>,
});
```

`ChartBlock` bundles recharts and bespoke SVG renderers; lazy-loading keeps the chart bundle out of the server render so the prose, timeline, and KPI tiles can paint first. The `loading` fallback is a `.rb-stub` placeholder consistent with the "unknown kind" stubs in `SectionBlock.renderBlocks`, so layout does not shift when the chart code arrives. All other block renderers are imported statically — they have no heavy external dependencies.

### REGISTRY (lines 32–43)

```js
const REGISTRY = {
  prose: ProseBlock,
  kpi_row: KpiRow,
  timeline: TimelineBlock,
  chart: ChartBlock,
  causal_chain: CausalChain,
  evidence_table: EvidenceTable,
  ruled_out: RuledOut,
  caveats: Caveats,
  actions: ActionBar,
  coverage_strip: CoverageStrip,
};
```

A flat object keyed on `block.kind`. `SectionBlock.renderBlocks` does a single `registry?.[block.kind]` lookup; an unknown kind renders a labeled `.rb-stub` placeholder — never a crash. Adding a new block type is a one-line registry entry plus the component file. The registry is passed as a prop to every `SectionBlock` instance, keeping the block dispatch path explicit and testable.

### Animation constants (lines 45–48)

```js
const STAGGER_MS = 80;
const STAGGER_CAP_MS = 900;
```

Lead sections stagger their reveal at 80ms per section, hard-capped at 900ms total. A 16-section report completes its entrance animation in under a second. The stagger delay is computed in `renderSection` and passed as `style={{ animationDelay: '${delay}ms' }}` into each `SectionBlock`. The actual keyframe (`rb-rise`) lives in `report.css` and is zeroed by the global `prefers-reduced-motion` guard.

### PROSE_RESTATEMENT_IDS and LEAD_IDS (lines 52–62)

```js
const PROSE_RESTATEMENT_IDS = new Set(['verdict-sticky', 'verdict-headline', 'tldr']);
const LEAD_IDS = new Set(['verdict-sticky', 'verdict-headline', 'tldr', 'kpis', 'impact']);
```

`PROSE_RESTATEMENT_IDS` names the verdict and TL;DR sections. When `leadWithProse=false` (chat context), these are filtered out because the investigation's prose answer above has already stated the verdict; showing them again produces a redundant double-restatement.

`LEAD_IDS` defines the "always open" lead zone. Verdict/TL;DR are included so standalone / dev-preview mode shows them. In the chat render path they are already suppressed by `PROSE_RESTATEMENT_IDS`, so the lead effectively shows only `kpis` and `impact` (the headline numbers and the key impact chart).

### Default export `ReportView` props (line 64)

```js
export default function ReportView({ report, result, onOpenCitation, leadWithProse = true })
```

- `report` — the ReportSpec object.
- `result` — raw rjrResult; not used directly in ReportView but passed for downstream use.
- `onOpenCitation` — `(nodeIdOrRef, ref) => void`; opens the CitationDetailPanel.
- `leadWithProse` — `true` in standalone / dev-preview; `false` in the chat render path.

### `handleOpenCitation` (lines 68–74)

A `useCallback`-stable pass-through wrapper over `onOpenCitation`. Its only purpose is to produce a stable function reference so that passing it as a prop does not re-render every `SectionBlock` on parent renders.

### `handleAction` (lines 77–78)

```js
const handleAction = useCallback(() => {}, []);
```

A stable no-op. Section-level action buttons (from `SectionBlock`'s `SectionActions`) are visual stubs. Block-level `ActionBar` renders its own "Not wired in this build" inline note independently.

### `showBreakdown` state (line 82)

```js
const [showBreakdown, setShowBreakdown] = useState(false);
```

One boolean for the entire breakdown zone. Default `false` — every investigation opens in the calm lead view. The breakdown (timeline, causal chain, evidence table, territories, ruled-out, caveats, sources, methodology) mounts only when this is `true`. The sections are conditionally mounted, not just hidden, so they are absent from the DOM until the user expands.

### Lead/breakdown split via `useMemo` (lines 89–98)

```js
allSections.forEach((section) => {
  if (!section) return;
  if (!leadWithProse && PROSE_RESTATEMENT_IDS.has(section.id)) return;
  (LEAD_IDS.has(section.id) ? lead : breakdown).push(section);
});
```

One pass over `report.sections`. Each section goes to either `lead` or `breakdown` based on `LEAD_IDS`; in chat context, `PROSE_RESTATEMENT_IDS` sections are dropped before the split. The memo is keyed on `[allSections, leadWithProse]`, recomputing only when the report or mode changes.

### Empty guard (lines 100–102)

When both arrays are empty, returns `<div className="report-empty">No report sections to display.</div>` rather than blank space.

### `renderSection` helper (lines 106–121)

```js
const renderSection = (section, i, forceOpen = false) => {
  const delay = Math.min(i * STAGGER_MS, STAGGER_CAP_MS);
  return (
    <SectionBlock
      key={section.id || `${section.kind}-${i}`}
      section={section}
      registry={REGISTRY}
      onOpenCitation={handleOpenCitation}
      onAction={handleAction}
      index={i}
      forceOpen={forceOpen}
      style={{ animationDelay: `${delay}ms` }}
    />
  );
};
```

`forceOpen=true` is passed for lead sections (rendered open, no accordion chrome). `forceOpen=false` for breakdown sections (disclosure controlled by `SectionBlock`'s `layer`-based logic). The `style` prop carries only the animation delay.

### Render output (lines 123–150)

Root `<div className="report-view" data-archetype={...}>`. Lead sections render unconditionally via `lead.map((s, i) => renderSection(s, i, true))`.

The breakdown zone:
```jsx
<div className="report-appendix">
  <button ... onClick={() => setShowBreakdown((v) => !v)} aria-expanded={showBreakdown}>
    <svg ...><use href="#i-chev-right" /></svg>
    <span>{showBreakdown ? 'Hide the full breakdown' : 'Show the full breakdown'}</span>
  </button>
  {showBreakdown && (
    <div className="report-appendix-body">
      {breakdown.map((s, i) => renderSection(s, lead.length + i))}
    </div>
  )}
</div>
```

Breakdown section indices start at `lead.length + i` so the stagger delay computation treats the breakdown as a continuation, not a reset to zero.

---

### Collaborating block renderers — key behaviors

**`ProseBlock`:** Handles `role="verdict"` (hero-weight headline `.rb-title--hero` + lead body `.rb-body--lead`), plain markdown prose (`react-markdown` + `remark-gfm`), `bullets` arrays (TL;DR), and `items` arrays (appendix). Every text path runs through `cleanLabel` to strip leaked `**` from upstream LLM output. Confidence pill appended in a `.rb-foot` hairline when `confidence.level` is present.

**`KpiRow`:** `useCountUp(target, enabled)` animates from 0 to target over 600ms using `EASE_OUT = 1 - (1-t)^3`, falling back to the final value for `prefers-reduced-motion` and non-numeric values. `fmtNumber` uses a locale-independent regex-based comma formatter (no `toLocaleString`) to prevent SSR hydration mismatches. Sparklines are minimal `<polyline>` SVGs over a fixed 88×22 viewbox. The grid uses CSS container queries at 432px (3-up) and 820px (6-up), tracking the actual column width rather than the viewport.

**`CausalChain` / `layoutDag`:** The only active view is `CausalDag`. `layoutDag` runs Kahn's longest-path topological sort with a guard counter of `ids.length * 4 + 8` iterations (cycle protection). Within each layer, nodes sort by ISO timestamp then label — deterministic. Duplicate parallel edges (same `from|to|edge` key) are collapsed before drawing, keeping the richest by `confidence ?? opacity`. Edge anchoring: `x1 = a.x + dir * (NODE_W / 2)`, `x2 = b.x - dir * (NODE_W / 2)` keeps arrowheads on box edges, not piercing through. Edge paths are cubic beziers (`M x1 y1 C mx y1, mx y2, x2 y2`) so crossing lines read apart. Hover on an edge reveals the verbatim `evidence_span` in a `<title>`.

**`EvidenceTable`:** `entailMeta(icon)` maps `confirms → ✓ success`, `correlates → ⚠ warning`, all else `→ ? muted`. NLI scores display to 3 decimal places (`fmtScore`). The responsive switch is a container query at 560px: above it, the `<table>` shows and the stacked-cards `<ul>` hides; below it, the reverse. Both views share the same `visible` array (filtered by integration, sorted by `nli_score` desc/asc/null toggle cycling).

**`RuledOut`:** Uses CSS `grid-template-rows: 1fr / 0fr` for smooth accordion reveal without height transitions causing layout thrash. A `usePrefersReducedMotion` hook subscribes to the `matchMedia` change event and kills the transition inline: `style={{ transition: reduced ? 'none' : '...' }}`. The `data-static="true"` attribute disables pointer cursor for items with no body (nothing to expand).

**`Caveats`:** Cards are sorted so `kind === "causal"` always comes first (the mandatory "correlation, not entailment" note). `warn` severity: 2px amber left-accent + `--warning-weak` tint. `info` severity: neutral hairline + plain pearl. Causal card: 3px amber + more padding. Detail entries format `pass_rate` and `*_rate` keys as `Math.round(value * 100)%`, `root_cause_score < 0.01` as `toExponential(1)`, integers as `String(value)`, other floats as `toFixed(2)`.

**`CoverageStrip`:** Renders all 18 tools in fixed `TOOL_ORDER` regardless of which contributed. Tools not in `TOOL_ORDER` are appended from the live data (defensive — future integrations stay visible). Each chip stagger-delays by `Math.min(i * 22, 360)ms`. The tooltip for a contributed tool includes its signal count, stream names, and reasons. Non-contributors show a hollow border dot and `opacity: 0.7`.

**`CiteChip`:** `id.toUpperCase().startsWith('E')` → `.rb-cite--telemetry` (warning tint); otherwise → `.rb-cite--fact` (accent tint). `onOpen(nodeId || id, id)` passes the KG `node_id` when present so the panel can resolve to the exact node.

---

## Data in → Data out

**Inputs:**

| Prop | Type | Description |
|---|---|---|
| `report` | `{ archetype?: string, sections: Section[] }` | Composed ReportSpec from the RJR read path |
| `result` | `object` | Raw rjrResult (threaded through; not directly consumed in ReportView) |
| `onOpenCitation` | `(nodeIdOrRef, ref) => void` | Opens CitationDetailPanel in the parent |
| `leadWithProse` | `boolean` (default `true`) | `false` in chat context to suppress verdict/TL;DR restatement |

Section shape:
```
{
  id: string,            // 'kpis' | 'impact' | 'timeline' | 'causal' | 'evidence' | 'ruled_out' | …
  kind: string,          // same as id or more specific ('timeline', 'actions', …)
  layer: 1|2|3,          // 1=open, 2/3=collapsed-by-default
  title: string,
  reason?: string,
  when?: string,
  confidence?: { level: 'high'|'medium'|'low'|'unverifiable', why?: string, score?: number },
  provenance?: string[], // integration slugs
  actions?: Action[],
  blocks: Block[]
}
```

**Outputs:**

- Rendered React tree: `<div className="report-view" data-archetype={...}>` containing:
  - Zero or more lead `<section>` elements (via `SectionBlock`, always mounted).
  - One `<div className="report-appendix">` with a toggle button and conditionally-mounted breakdown `<section>` elements.
- `onOpenCitation` forwarded to every block renderer that contains `CiteChip` instances. Clicking a chip triggers the parent's `CitationDetailPanel` with `(nodeId || refId, refId)`.
- No writes to any DB table, no API calls, no side effects beyond the `onOpenCitation` callback.

---

## The moat

**Progressive disclosure without information hiding.** A "why is checkout dropping?" investigation returns 40+ evidence events, a causal DAG with 8+ nodes, 3–5 ruled-out theories, and 6 KPI metrics. Rendering everything at once produces an unreadable wall; hiding everything produces a useless black box. The two-zone split — lead (verdict + headline numbers, always open) / breakdown (all detail, one click) — is the editorial product decision that makes the answer usable at a glance while keeping every piece of evidence one click away and fully auditable. A competitor that renders a flat list of sections misses this pacing entirely.

**Zero hallucination surface in the render layer.** `ReportView` is a pure structural dispatcher: it never reads signal text, never calls an LLM, never interpolates values. Every number in a `KpiRow`, every claim in an `EvidenceTable`, every edge in a `CausalChain` comes from the serialized `ReportSpec` emitted by the read path's NLI-gated synthesis stage. `cleanLabel` strips `**` leaked from upstream LLM output but otherwise renders evidence verbatim. The renderer cannot fabricate because it has no content generation path.

**Grounding is visible, not just claimed.** The `EvidenceTable` shows each claim alongside its source integration, NLI entailment icon (✓/⚠/?), and NLI score to 3 decimal places. The `CausalChain` DAG renders edge types visually (solid = hard grounded, dashed = similarity, dotted = temporal) with verbatim `evidence_span` on hover. `CoverageStrip` shows all 18 integrations queried — including the ones that returned no data — so a PM can see the investigation's full scope, not just its hits. `RuledOut` surfaces every theory the system discarded with the counter-evidence that killed it. Together these components make the full audit trail visible without the user needing to ask for it.

**Deterministic layout from deterministic data.** The `CausalChain` DAG layout (Kahn's topological sort, within-layer sort by timestamp then label) produces identical output for identical input. `fmtNumber` uses a locale-independent formatter to prevent SSR/client hydration mismatches. `CoverageStrip` renders tools in a fixed `TOOL_ORDER` regardless of which contributed — the strip is stable across re-renders. This consistency is essential for a PM sharing an investigation screenshot to Slack: the report reads identically in live view, in a saved thread, and in the screenshot.

**Scale-aware rendering.** `TimelineBlock` caps the default visible events at 9 (pivots always guaranteed) with a "Show all N events" toggle, so a 40-event investigation timeline does not bury the verdict. `EvidenceTable`'s container-query responsive switch (560px breakpoint) renders correctly in both a full-width report page and a narrow chat bubble. `KpiRow`'s container-query grid (2-up → 3-up → 6-up at 432px / 820px) adapts to actual column width, not viewport. None of this requires the caller to know anything about the rendering context.

**The causality note is mandatory, never optional.** `Caveats` always sorts `kind === "causal"` first, rendering it with a 3px amber accent and the "Causality note" eyebrow label. This is the report's legal disclaimer: the correlation/entailment distinction is never buried in a collapsed breakdown section. A PM reading only the lead zone sees this note before drawing a causal conclusion.

---

## Website angle

- **"The answer at a glance, every proof point one click away."** Atmos shows PMs the verdict and headline numbers immediately in the lead view; the full causal graph, evidence table, ruled-out theories, and 18-tool coverage strip are a single "Show the full breakdown" click away — no scrolling past walls of data to find the answer.
- **"Every number is auditable to the source signal."** Each metric, timeline event, and causal edge in the report carries a clickable citation chip (`[F12]`, `[E4]`) that opens the exact KG node — provenance, NLI score, verbatim evidence span — in a side panel. No black-box numbers.
- **"Honest about what it does not know."** The "Ruled out" section shows every theory the investigation tested and discarded with the counter-evidence. The 18-integration coverage strip shows all tools queried, dimming the ones that returned nothing. The mandatory causality caveat distinguishes correlation from entailment on every answer.
