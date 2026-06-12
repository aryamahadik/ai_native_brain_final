# CausalChain.js — Evidence-graph renderer for the causal chain block

**Location:** `frontend/components/report/blocks/CausalChain.js` · **Subsystem:** Frontend · Report Renderer A (view, causal, evidence, charts shell, KPIs) · **~741 lines** · **Process:** Next.js frontend (React 19, runs in the browser).

---

## What it is

`CausalChain` is the React component responsible for rendering the `causal_chain` block of the AI investigator's report — the section that shows, in a visual node-link graph, exactly how signals from different integrations are connected by verified edges. It accepts a `block` prop produced by the LLM-synthesis read-path stage and renders it as an SVG causal DAG whose topology, edge styles, and opacity come entirely from pre-computed, NLI-grounded backend data. The component never invents a link: every node and arrow it draws corresponds to a KG edge that passed the two-step NLI fact-check and entity-resolution pipeline. A confidence pill and clickable citation chips at the foot ground the entire block in traceable provenance.

---

## Where it sits

**Upstream:**
- The `block` prop is a `causal_chain`-typed JSON object emitted by the read-path synthesis stage (`brain/read/synthesize.py`, `brain/read/report/dynamic.py`), streamed to the frontend over the `/api/investigate` SSE endpoint.
- The parent report renderer (`CaseReport.js`) dispatches each block by type and passes a `causal_chain` block here along with the shared `onOpenCitation` callback.

**Downstream / sibling calls:**
- `@/components/viz/vizTheme` — imports `intColor` (per-integration color palette) and `cleanLabel` (strips leaked markdown, truncates at word boundaries). Every label and dot color in the component routes through these two helpers.
- `../CiteChip` — renders a clickable inline citation chip for any `ref` field on a node or event row; triggers the `onOpenCitation` callback, opening the source-evidence drawer.

**React hooks used:** `useId` (stable SVG arrowhead marker ID, avoids collisions in multi-block pages), `useMemo` (layout computation and duplicate-edge deduplication are memoized to avoid re-running on every render).

**No DB calls, no API calls, no SSR data fetching.** This component is purely presentational; all data arrives pre-computed in `block`.

---

## Code walkthrough

### `humanizeEdge(edge)` (lines 29–33)

```js
function humanizeEdge(edge) {
  const raw = String(edge || 'link');
  const stripped = raw.replace(/^REL_/i, '');
  return stripped.replace(/_/g, ' ').toLowerCase();
}
```

Converts the raw KG edge type token (e.g. `REL_reported_by`, `SHARED_ENTITY`, `TEMPORAL_NEAR`) to a human-readable label. Strips the `REL_` prefix (case-insensitive) then replaces underscores with spaces and lowercases everything. The fallback when `edge` is falsy is the string `"link"`. This runs on every rendered edge token in the DAG and the step view.

---

### `CONF_LABEL` constant (lines 37–42)

```js
const CONF_LABEL = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
  unverifiable: 'Unverifiable',
};
```

A lookup table mapping the backend's four-level `block.confidence.level` vocabulary to display strings for the confidence pill. Unknown levels fall back to rendering the raw string. Deliberately matches the same vocabulary used by the shell-level section confidence pills, keeping the entire report on a single chip family.

---

### `dashFor(style)` (lines 47–51)

```js
function dashFor(style) {
  if (style === 'dashed') return '7 5';
  if (style === 'dotted') return '2 5';
  return undefined; // solid
}
```

Translates the backend-assigned edge style (`solid`, `dashed`, `dotted`) into an SVG `strokeDasharray` value. These edge styles directly encode semantic weight: the backend assigns `solid` for hard structural edges (`REFERENCES`, `SHARED_ENTITY`), `dashed` for embedding-similar edges (`SIMILAR_TO`), and `dotted` for temporal proximity edges (`TEMPORAL_NEAR`). The frontend never re-derives this — it reads `e.style` directly from the block.

---

### `MS(iso)` (lines 53–57)

```js
const MS = (iso) => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
};
```

Safe ISO-to-milliseconds converter. Returns `null` for falsy input or unparseable strings. Used throughout for timestamp comparisons in sorting logic; treating bad timestamps as `null` and sinking them to the bottom of sorted lists rather than crashing.

---

### `fmtAxis(ms)` (lines 61–67)

```js
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', ...];
const fmtAxis = (ms) => {
  if (ms == null) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};
```

Formats a millisecond timestamp into a `"Mon D"` string (e.g., `"Jun 3"`) using a hardcoded month array and UTC accessors. The deliberate UTC-only approach (`getUTCMonth`, `getUTCDate`) and explicit month array ensure the formatted string is identical whether the component renders server-side or client-side — avoiding React hydration mismatches that would arise from locale-dependent `toLocaleDateString` output.

---

### `Swimlane({ lanes, onOpenCitation })` (lines 84–177)

The swimlane view groups events by their source integration and renders them on a shared vertical spine. While the component's current export renders only the DAG view (the `<Swimlane>` and `<StepCards>` renders are commented out at lines 493–494 with an explanation), the component code is complete and production-quality.

**Time domain computation (lines 88–101):**
```js
const { lo, hi, hasTime } = useMemo(() => {
  let mn = Infinity; let mx = -Infinity;
  for (const lane of rows) {
    for (const ev of lane.events || []) {
      const t = MS(ev?.time);
      if (t == null) continue;
      if (t < mn) mn = t;
      if (t > mx) mx = t;
    }
  }
  const ok = mn !== Infinity && mx !== -Infinity;
  return { lo: mn, hi: mx, hasTime: ok };
}, [rows]);
```

Scans all events across all lanes in a single memoized pass to find the shared lo/hi timestamps displayed in the header as a visual time context bar. Only events with parseable timestamps contribute; if no events have timestamps, `hasTime=false` and the axis is hidden.

**Deterministic per-lane sort (lines 127–137):**
```js
const events = (lane.events || [])
  .map((ev, i) => ({ ev, i }))
  .sort((a, b) => {
    const ta = MS(a.ev.time); const tb = MS(b.ev.time);
    if (ta != null && tb != null && ta !== tb) return ta - tb;
    if (ta != null && tb == null) return -1;
    if (ta == null && tb != null) return 1;
    return a.i - b.i;  // stable: original source order for undated events
  })
  .map((x) => x.ev);
```

Events within each lane are sorted chronologically; undated events sink to the bottom in their original source order (stable because the original index `i` is preserved). This guarantees the same input always produces the same rendering order — no random-looking layout changes across re-renders.

**Vertical-spine layout design (comment at lines 69–82):** The component comment explicitly documents why absolute horizontal time-positioning was abandoned: two events clustered within a short time window inside a long span (e.g., two Datadog events five days apart in an 88-day window) would overlap and clip in a narrow column. The fix stacks events as a clean vertical list on a shared dot-spine. The time range rides in the header as context, not as a positioning coordinate.

**Rendering:** Each lane renders a label row (integration color dot, name from `cleanLabel`, event count badge if more than one), then an `<ol>` of event cards. Each card is a CSS grid (`9px dot | 1fr body`), where the body holds an optional time label, an optional `<CiteChip>`, and the event text. A CSS pseudo-element `::before` threads a hairline spine through the dot column. Each event carries a `--cc-ev-i` custom property for the staggered `cc-rise` entrance animation.

---

### `layoutDag(nodes, edges)` (lines 182–258)

The pure layout function for the evidence DAG. It takes the `dag.nodes` and `dag.edges` arrays and returns pixel positions for every node plus the safe (filtered) edge list.

**Step 1 — edge safety filter (lines 185–186):**
```js
const safeEdges = edges.filter((e) => idSet.has(e.from) && idSet.has(e.to));
```
Drops any edge whose endpoints are not present in the node list, preventing crashes from backend data inconsistencies.

**Step 2 — longest-path layering via Kahn's topological sort (lines 188–210):**
```js
const depth = new Map(ids.map((id) => [id, 0]));
const queue = ids.filter((id) => (indeg.get(id) || 0) === 0);
let guard = ids.length * 4 + 8;
while (queue.length && guard-- > 0) {
  const u = queue.shift();
  const du = depth.get(u);
  for (const v of adj.get(u) || []) {
    if (du + 1 > depth.get(v)) depth.set(v, du + 1);
    ...
  }
}
```

Self-loops are skipped in the adjacency build. A `guard` counter (`ids.length * 4 + 8`) bounds the while-loop against cycles that could slip through (the graph is "a DAG by construction" but the guard is defensive). The result is a `depth` map assigning each node to the longest path from any source — this becomes the horizontal column index in the layout.

**Step 3 — within-layer ordering (lines 213–229):** Nodes in the same layer are sorted by timestamp first, then label (`localeCompare`). Undated nodes sink below dated ones. This ensures the visual layout is deterministic given the same data.

**Step 4 — geometry (lines 232–257):**
```js
const COL_W = 212;
const ROW_H = 104;
const PAD_X = 14;
const PAD_Y = 30;
const NODE_W = 164;
const NODE_H = 58;
```

Column pitch (`COL_W=212`) gives edge labels room to breathe between the `NODE_W=164` boxes. Vertical centering within each column aligns shorter columns to the tallest column's midpoint: `const offset = (maxRows - n) / 2`. The SVG canvas dimensions are computed from the actual number of layers and rows, not hard-coded. The function returns `{ pos, safeEdges, width, height, NODE_W, NODE_H }`.

---

### `CausalDag({ dag, onOpenCitation })` (lines 260–400)

The SVG DAG renderer.

**Stable arrowhead marker ID (line 263):**
```js
const uid = useId().replace(/[:]/g, '');
```
`useId()` generates a stable string per component mount; colons are stripped since SVG `id` attributes cannot contain them. The marker is referenced as `url(#cc-arrow-${uid})`. Multiple `CausalChain` blocks on the same page each get their own unique arrowhead marker without collision.

**Duplicate-edge deduplication (lines 273–283):**
```js
const drawnEdges = useMemo(() => {
  const seen = new Map();
  for (const e of safeEdges) {
    const key = `${e.from}|${e.to}|${e.edge}`;
    const prev = seen.get(key);
    if (!prev || (e.confidence ?? e.opacity ?? 0) > (prev.confidence ?? prev.opacity ?? 0)) {
      seen.set(key, e);
    }
  }
  return [...seen.values()];
}, [safeEdges]);
```

Collapses parallel edges with identical `(from, to, edge)` keys, keeping the highest-confidence/opacity representative. This is purely visual deduplication — the underlying data is never discarded; the comment notes "never invent" as the invariant.

**Edge rendering (lines 322–369):** For each edge in `drawnEdges`:
- Opacity is clamped: `Math.max(0.22, Math.min(1, e.opacity))` — the floor of 0.22 ensures no edge fully disappears even if the backend assigns very low confidence.
- Anchor points are computed to land on the node box boundary rather than the center, so arrows don't pierce the card. For horizontal edges (different columns): `x1 = a.x ± NODE_W/2`. For vertical same-column edges: `y1 = a.y ± NODE_H/2`.
- Path shape: same-column edges are straight lines (`M x1 y1 L x2 y2`); cross-column edges use a cubic Bezier curve (`M x1 y1 C mx y1, mx y2, x2 y2`) so crossing edges read visually distinct.
- A `<title>` SVG element provides the hover tooltip: `humanizeEdge(e.edge)` plus the verbatim `evidence_span` if present.
- The edge label is rendered as a monospace `<text>` element at the midpoint, with `paint-order: stroke` in CSS to prevent the label bleeding into crossing paths.
- The SVG uses `<defs>` + `<marker>` for the arrowhead; all edges reference the same marker via `markerEnd`.

**Node rendering (lines 372–396):** Nodes are rendered as `<foreignObject>` elements (allowing full HTML and text wrapping inside SVG). Each node box contains:
- A color dot: `intColor(node.integration)` for signal nodes, `var(--ink-3)` for entity nodes (those without an `integration` field).
- A kind label: `"entity"` or the integration name from `cleanLabel(node.integration)`.
- An optional `<CiteChip>` if `node.ref` is present.
- The node label (2-line clamp via `-webkit-line-clamp`).

The legend at the top of the view encodes the three edge styles (solid = hard edge, dashed = similar, dotted = temporal) as CSS border-top variants.

---

### `StepCards({ steps, onOpenCitation })` (lines 405–463)

Renders `block.steps` as ordered "from → [edge + evidence span] → to" hop cards. Like the swimlane view, this component code is complete but currently not rendered by the export (commented out at lines 493–494 with the explanation that both repeated information the DAG already shows).

**Chain grouping (lines 411–419):**
```js
const chains = useMemo(() => {
  const m = new Map();
  rows.forEach((s, i) => {
    const c = s.chain ?? 0;
    if (!m.has(c)) m.set(c, []);
    m.get(c).push({ s, i });
  });
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}, [rows]);
```

Groups hops by their `chain` index (defaulting to `0`), enabling multiple independent causal threads to render as separate labeled stacks. If only one chain exists, no "Thread N" label is rendered. The global index `globalI` is accumulated across all chains to drive the staggered `--cc-step-i` animation delay.

**Evidence span display (lines 433–435):**
```js
const isUuidSpan = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(span);
const showSpan = span && !isUuidSpan;
```

Filters out entity-resolution UUIDs that can leak into `evidence_span` when an ER match resolves to a node ID rather than a text span. A UUID span is not meaningful as human-readable evidence; this guard ensures only prose spans are displayed as verbatim quotes.

**Layout design (comment at lines 674–677):** The old three-column CSS grid (`from | edge | to`) clipped labels in narrow columns by forcing each into a third of ~440px. Each hop now stacks vertically: `from → [edge-name + quoted span] → to`, every line wrapping freely. A hairline `::before` rail on the left binds the three rows visually without a bordered card.

---

### `CausalChain({ block, onOpenCitation })` — default export (lines 466–522)

The top-level export and the only component called by the parent report renderer.

**Props:**
- `block` — the full `causal_chain` block object.
- `onOpenCitation` — callback fired when a `<CiteChip>` is clicked; opens the source evidence drawer in the parent shell.

**Confidence pill (lines 475–478):**
```js
const conf = block.confidence;
const confLevel = conf?.level;
const confLabel = confLevel ? (CONF_LABEL[confLevel] || confLevel) : null;
const confScore = typeof conf?.score === 'number' ? conf.score : null;
```

Defensive: the pill only renders when `confLevel` is actually present. The score displays as `Math.round(confScore * 100)%` in a `tabular-nums` span, optionally alongside the level label. A `title` tooltip on the pill shows `conf.why` — the backend's reasoning for the assigned confidence level.

**Render structure:**
1. Optional block header: `block.title` as `<h3>` and `block.reason` as `<p>`.
2. `<CausalDag dag={block.dag} onOpenCitation={onOpenCitation} />` — the only view rendered in the current production build.
3. Footer `rb-foot`: confidence pill + block-level `<CiteChip>` rows from `block.citations`.

**Comment at lines 491–494** explicitly records the design decision to suppress both the swimlane and step-card views in the current build: they were found to restate information the DAG already carries clearly.

---

### `Styles()` (lines 527–739)

A scoped JSX global style block delivered with the component. All tokens are Apple design-system variables (`--s-*` spacing, `--t-*` typography, `--canvas`, `--ink-*`, `--hairline`, `--hairline-soft`, `--r-*` radii, `--dur-*` durations, `--ease-out`). Key design decisions recorded in comments:

- The DAG scroll container uses `overflow-x: auto` + `overscroll-behavior-x: contain` + `-webkit-overflow-scrolling: touch` and sits within the report column (no negative-margin full-bleed breakout) so the scroll affordance is contained.
- The DAG node outline (`box-shadow: inset 0 0 0 1px var(--hairline-soft)`) is intentionally the soft hairline rather than the stronger `--hairline` because "the drawing reads as quiet structure, never boxed chrome."
- The `cc-rise` keyframe (`opacity 0 → 1, translateY 8px → 0`) is the single entrance animation; the global `prefers-reduced-motion` media query in the app's CSS collapses every animation and transition automatically, so no extra reduced-motion handling is needed here.
- Edge labels use `paint-order: stroke; stroke: var(--canvas); stroke-width: 3px` to knock out the background behind the text, preventing readability issues when labels cross edges.

---

## Data in → Data out

### Inputs

| Source | Shape |
|---|---|
| `block.title` | `string \| undefined` — human-readable block title |
| `block.reason` | `string \| undefined` — one-sentence reason this block is included |
| `block.dag.nodes` | `Array<{ id, label, type, integration?, time?, ref? }>` — graph nodes |
| `block.dag.edges` | `Array<{ from, to, edge, style, opacity, confidence?, evidence_span? }>` — directed edges |
| `block.lanes` | `Array<{ integration, events: Array<{id?, time?, time_label?, label, ref?}> }>` — swimlane data (parsed but not currently rendered) |
| `block.steps` | `Array<{ chain?, hop, from_label, to_label, edge, style, evidence_span? }>` — step-by-step hops (parsed but not currently rendered) |
| `block.confidence` | `{ level: 'high'\|'medium'\|'low'\|'unverifiable', score?: number, why?: string }` |
| `block.citations` | `Array<string>` — ref IDs for block-level citations |
| `onOpenCitation` | `(refId: string) => void` — callback from parent shell |

### Outputs

**Rendered UI:**
- Optional block header (title + reason prose).
- SVG evidence graph: layered node-link diagram with integration-colored nodes, directed edges styled by semantic type (solid/dashed/dotted), arrowheads, hover tooltips showing edge type and verbatim evidence span, inline citation chips on nodes.
- Optional footer: confidence level pill with percentage and hover reason, plus block-level citation chips.

**No side effects, no API calls, no state mutations.** Pure renderer.

---

## The moat

**1. The graph is the grounding receipt, rendered as-is.** Every arrow in the SVG corresponds to a KG edge that survived the two-step NLI fact-check pipeline (DeBERTa/LettuceDetect grounding gate + consistency check in `brain/read/` and the `2.V` stage). The component never invents topology — it is a faithful projection of the backend's verified edge set. A competitor building a "causal graph" feature with a raw LLM generating the edges would produce hallucinated chains; this graph is post-NLI, post-entity-resolution, post-confidence-scored.

**2. Edge encoding is semantically load-bearing.** The three visual styles (solid, dashed, dotted) are not decorative — they map to the backend's descending-trust hierarchy: `REFERENCES`/`SHARED_ENTITY` (hard structural edges, the text literally says it or ER confirmed it) render solid; `SIMILAR_TO` (embedding cosine) renders dashed; `TEMPORAL_NEAR` (co-occurrence in time) renders dotted. A PM reading the graph can immediately distinguish "we are certain these two events share the same entity" from "these two events happened near each other." This honest uncertainty encoding prevents the product from presenting weak correlations as strong causal claims.

**3. Cross-integration provenance in a single view.** Because all 18 integrations share one EmbeddingGemma vector space and one entity-resolution pipeline, the DAG can show a Stripe charge node connected to a GitHub commit node connected to a Jira issue in the same diagram — colored by integration, each with citation chips pointing to the raw source records. No competitor offering single-integration analytics can produce this view.

**4. Determinism across renders.** The layout algorithm (longest-path topological Kahn sort, timestamp tiebreak within layers) is fully deterministic: the same block data always produces the same SVG. The swimlane sort is also deterministic (time-primary, original-index stable for undated events). This means engineers and PMs can share a specific investigation's URL and see the exact same graph.

**5. The UUID span guard and duplicate-edge deduplication prevent visual corruption from backend imperfections.** The `isUuidSpan` regex silently drops entity-resolution IDs that leak into `evidence_span`; the `drawnEdges` dedup Map collapses parallel edges cleanly. These are small guards but they prevent the product from looking broken when the backend produces technically valid but visually confusing data.

**6. Horizontal scrolling inside the column (not full-bleed breakout).** The DAG can exceed the report column width for large graphs. The scroll container is explicitly kept within the column bounds (`max-width: 100%`, no negative margin) so the overall page layout is never disrupted. This engineering discipline is what separates a polished product from a prototype.

---

## Website angle

- **"See exactly why — not just what."** Atmos renders the verified evidence graph — every node a real signal from your tools, every arrow a KG edge that survived NLI fact-checking and entity resolution. The investigator never draws a connection it can't point to in the raw data. Proof point: the edge legend distinguishes hard structural links from similarity-based and temporal links, so the confidence level is visible at a glance.

- **"One diagram, 18 integrations."** The causal chain DAG can show a Stripe charge, a GitHub commit, and a Jira issue in the same node-link graph, colored by their source integration, because Atmos resolves entities across tools into a shared knowledge graph. No single-integration analytics tool can offer this cross-tool causality view.

- **"Grounded confidence, not vibes."** Every causal chain block closes with a confidence pill (High / Medium / Low / Unverifiable) derived from the NLI chain rate of the surviving jury signals — not from the LLM's self-assessment. PMs can act on the finding or escalate to engineering with a full evidence trail attached.
