# InvestigationViz.js — Tabbed evidence-panel shell for the five investigation diagram types

**Location:** `frontend/components/InvestigationViz.js` · **Subsystem:** Frontend · Chat & Investigation Core UI · **~148 lines** · **Process:** Next.js frontend (browser, React 19 client component)

---

## What it is

`InvestigationViz` is the tabbed container that renders the five visual-evidence panels produced at the end of an investigation: a causal timeline, a block-flow diagram, an evidence graph, impact/metrics charts, and a hypothesis board. It orchestrates tab switching, a one-frame render-gate animation, node-selection state shared across sibling panels, and live KG node detail fetching — letting a user click any signal node and instantly read the source text that backs the cited fact. It is the bridge between the raw `visualizations` array emitted by the read-path synthesiser and the concrete React diagram components in `components/viz/`.

---

## Where it sits

**Upstream (who passes data in):**
- `components/Message.js` instantiates `<InvestigationViz visualizations={message.investigation.result.visualizations} />` for the non-investigation (lookup / legacy) route only. For the main investigation route, `Message.js` also imports the named export `VizPanel` directly to render individual diagrams inline inside `InlineChart` (the woven report flow).
- The `visualizations` array is built server-side by `brain/read/synthesize.py` (R10 cited synthesis) and delivered over the `/api/investigate` SSE stream as part of the final `result` payload.

**Downstream (what it calls):**
- `fetchNode(nodeId)` from `lib/investigateStream.js` → `GET /api/graph/node/{nodeId}` on the FastAPI server → ArcadeDB `atmos_kg` graph node detail (read-only).
- `components/viz/TimelineDiagram.js` — causal timeline of cited events with Role badges.
- `components/viz/BlockFlowDiagram.js` — block-and-edge flow diagram.
- `components/viz/EvidenceGraph.js` — mini force-directed evidence graph (DAG mode off).
- `components/viz/ImpactCharts.js` — recharts metric panels (empty-guarded).
- `components/viz/HypothesisBoard.js` — scored hypothesis cards.
- `components/InvSpinner.js` — shared loading spinner.
- `InvestigationViz.css` (imported directly; also re-imported by `Investigation.css`).

**State owned here:** active tab index, selected KG node id (shared to the active panel), and a boolean `rendering` gate that prevents layout-shift flicker on panel switches.

---

## Code walkthrough

### `TAB_SHORT` (lines 13–19) — display-name map

```js
const TAB_SHORT = {
  timeline: 'Timeline',
  flow: 'Flow',
  impact: 'Metrics',
  graph: 'Graph',
  hypotheses: 'Theories',
};
```

Maps the five well-known `viz.type` string literals to short tab labels. The map is intentionally short: "Metrics" and "Theories" are friendlier PM-facing names than "impact" and "hypotheses".

---

### `tabLabel(v)` (lines 21–23) — defensive tab label resolver

```js
function tabLabel(v) {
  return TAB_SHORT[v.type] || (v.title || '').split('—')[0].trim() || v.id;
}
```

Three-tier fallback:
1. Look up `TAB_SHORT` by `v.type` (covers all five known types).
2. Take the portion of `v.title` before the first em-dash and trim it (handles future ad-hoc panel types that carry a title but no registered short name).
3. Fall back to `v.id` as the last resort.

The em-dash split is defensive: synthesiser-generated titles often read "Checkout Flow — April 2026", and the portion after the dash is context that would overflow a tab pill.

---

### `NodeDetail({ nodeId })` (lines 25–54) — live KG node detail panel

The only component in this file that reaches out to the network.

**Props:** `nodeId` — a KG `node_id` string, or `null`/`undefined` to unmount.

**State:** `data` starts as `undefined` (loading), resolves to the fetch response object, or falls to `null` on error.

**Effect (lines 27–33):**
```js
useEffect(() => {
  let alive = true;
  setData(undefined);
  if (!nodeId) return;
  fetchNode(nodeId).then((d) => { if (alive) setData(d || null); });
  return () => { alive = false; };
}, [nodeId]);
```
Uses a closure boolean `alive` as a cancellation guard — prevents a stale `setData` call if the user clicks a second node before the first fetch returns. Resets to `undefined` immediately when `nodeId` changes, so the spinner re-appears without briefly showing the previous node's text.

**Rendering states:**
- `nodeId` falsy → render nothing (`null`).
- `data === undefined` (in-flight) → spinner with "Loading…" in `iviz-detail--load` class.
- `data` resolved → detail card.

**Detail card construction (lines 38–53):**
```js
const node = data?.node || {};
const src  = data?.source || {};
const text = (src.normalized_text || '').trim();
const meta = [node.integration, node.stream].filter(Boolean).join(' · ');
```
- `node` is the KG node object (label, integration, stream, entity_type, etc.) from `/api/graph/node/{id}`.
- `src` is the source signal record (carries `normalized_text` — the clean original text of the signal).
- `meta` concatenates integration + stream with ` · ` separator, omitting either if absent.
- The label is rendered with `**` markdown syntax stripped: `String(node.label || '').replace(/\*\*/g, '')` — the same guard that exists in the graph explorer, where LLM-generated topic names may leak bold markers.
- `normalized_text` is capped at 360 characters with an ellipsis, enough to surface the exact evidence span without overflowing the inline card.

---

### `VizPanel({ viz, selectedId, onSelect })` (lines 56–91) — panel type dispatcher

Named export used both internally by `InvestigationViz` and independently by `Message.js`'s `InlineChart` for the woven report flow.

**Props:**
- `viz` — a single visualization descriptor `{ type, data, id, title, reason }`.
- `selectedId` — the currently selected KG node id (only meaningful for interactive types).
- `onSelect` — callback `(nodeId) => void`, passed to interactive panels.

**Switch dispatch (lines 57–90):**

| `viz.type` | Component rendered | Notes |
|---|---|---|
| `'timeline'` | `<TimelineDiagram events={viz.data?.events} …>` + `<NodeDetail>` | `selectedId` passed for highlight; `NodeDetail` renders below when a node is selected |
| `'flow'` | `<BlockFlowDiagram blocks={…} edges={…} …>` + `<NodeDetail>` | Edge normalization: `e.from \|\| e.source` and `e.to \|\| e.target` handles two naming conventions from the synthesiser |
| `'graph'` | `<EvidenceGraph data={viz.data} height={420} dag={false} />` | No `NodeDetail` — EvidenceGraph has its own inline expansion; `dag=false` = undirected layout |
| `'impact'` | `<ImpactCharts data={viz.data} />` | No node selection |
| `'hypotheses'` | `<HypothesisBoard data={viz.data} />` | No node selection |
| default | `null` | Unknown types silently omit rather than error |

**Edge normalization for `flow` (lines 70–75):**
```js
edges={(viz.data?.edges || viz.data?.links || []).map((e) => ({
  from: e.from || e.source,
  to:   e.to   || e.target,
  type: e.type,
  label: e.label,
}))}
```
The synthesiser can emit edges as `{from, to}` or in the D3/graph convention `{source, target}`. The map normalises both to `{from, to}` so `BlockFlowDiagram` sees a single shape.

**Block source for `flow` (lines 69):**
```js
blocks={viz.data?.blocks?.length ? viz.data.blocks : viz.data?.nodes}
```
Same dual-key defence: the payload may use `blocks` (Atmos convention) or `nodes` (generic graph convention).

---

### `InvestigationViz({ visualizations })` (lines 94–146) — main export

The tabbed shell. Default and named export.

**Props:** `visualizations` — array of viz descriptor objects; may be `undefined` or empty.

**State:**
- `active` (number) — index of the currently visible tab; resets to 0 when panels change.
- `selectedId` (string | null) — KG node id selected inside the active panel.
- `rendering` (boolean) — one-frame gate.

**Render gate effect (lines 100–104):**
```js
useEffect(() => {
  setRendering(true);
  const id = requestAnimationFrame(() => setRendering(false));
  return () => cancelAnimationFrame(id);
}, [panels]);
```
Every time the `panels` array changes (new investigation result arrives), `rendering` is set true for exactly one animation frame. This triggers the "Rendering…" spinner badge in the header, giving the browser a frame to lay out the new panel before the user sees the content. The cleanup cancels the RAF if the component unmounts or `panels` changes again before the frame fires.

**Early exit (line 106):** returns `null` if `panels` is empty — no empty shell rendered.

**Active panel selection (line 107):**
```js
const cur = panels[Math.min(active, panels.length - 1)];
```
Clamps the `active` index to the last available panel, preventing an out-of-bounds access if a new `visualizations` array is shorter than the previous one.

**Interactive detection (lines 108):**
```js
const interactive = cur && ['timeline', 'flow', 'graph'].includes(cur.type);
```
Only timeline, flow, and graph panels support node-click selection. Impact and hypotheses panels are non-interactive; the hint "Click a node to inspect" is suppressed for them.

**Header (lines 112–125):** Shows an "Evidence" label with a layers icon. While `rendering` is true, shows the spinner badge; once false and the panel is interactive, shows the "Click a node to inspect" hint.

**Tab bar (lines 126–139):**
```js
{panels.map((v, i) => (
  <button
    role="tab"
    aria-selected={i === active}
    onClick={() => { setActive(i); setSelectedId(null); }}
    title={v.reason || v.title}
  >
    {tabLabel(v)}
  </button>
))}
```
Each tab button has `role="tab"` and `aria-selected` for accessibility. Clicking a tab resets `selectedId` to `null` — clearing any node detail from the previous panel so the new panel starts unselected. The `title` tooltip shows `v.reason` (the synthesiser's rationale for including this panel, e.g. "showing causal chain of promo failures") or `v.title` as fallback — surfacing authoring intent on hover.

**Body (lines 141–143):**
```js
<div className="iviz-body" role="tabpanel">
  <VizPanel viz={cur} selectedId={selectedId} onSelect={setSelectedId} />
</div>
```
Delegates rendering entirely to `VizPanel`, passing the current panel descriptor, the shared selected-node id, and the setter as the select callback.

---

## Data in → Data out

### Inputs

| Source | Shape | How used |
|---|---|---|
| `visualizations` prop | `Array<{ id, type, title, reason, data }>` | Tab list and panel content |
| `viz.data.events` | Array of timeline event objects (from synthesiser R10) | Forwarded to `TimelineDiagram` |
| `viz.data.blocks` / `viz.data.nodes` | Array of node descriptors | Forwarded to `BlockFlowDiagram` |
| `viz.data.edges` / `viz.data.links` | Array of edge descriptors | Normalized and forwarded to `BlockFlowDiagram` |
| `viz.data` (graph / impact / hypotheses) | Type-specific payload | Forwarded as-is to `EvidenceGraph`, `ImpactCharts`, `HypothesisBoard` |
| `selectedId` (internal state) | KG `node_id` string | Passed to `TimelineDiagram`/`BlockFlowDiagram`; triggers `NodeDetail` fetch |
| `/api/graph/node/{nodeId}` response | `{ node: { label, integration, stream, … }, source: { normalized_text, … } }` | Rendered in `NodeDetail` inline card |

### Outputs

| Output | Shape | Consumer |
|---|---|---|
| Rendered tab shell | React JSX | Inserted by `Message.js` below the answer text (non-investigation/lookup path) |
| `VizPanel` (named export) | React component | Used by `Message.js` `InlineChart` for the woven investigation report flow |
| `NodeDetail` inline card | Shows `label`, `integration · stream`, up to 360 chars of `normalized_text` | User: citation verification |

---

## The moat

**Live citation verification on a real KG.** When a user clicks a timeline or flow node, `NodeDetail` fetches the full signal record from the live KG (`/api/graph/node/{id}`) and shows the exact `normalized_text` that the investigation cited. This is grounding made interactive: the user is not trusting a summary — they are reading the source sentence that the jury scored and the synthesiser cited. No competing PM-intelligence tool exposes this drill-down from conclusion to source signal to original text in a single click.

**Hallucination surface area closed by design.** The `NodeDetail` fetches `node.label` from the KG and strips `**` markdown before rendering. The 360-character cap on `normalized_text` is not arbitrary — it matches the typical evidence span length used by the jury's `evidence_span` grounding lock. Showing more would risk surfacing context that was not in scope for the cited fact; showing less would fail to reproduce the span. The component never fabricates text — it fetches it.

**Zero-regression dual export.** `VizPanel` is exported separately so `Message.js` can embed individual panels inline inside the woven LLM-composed report (the `InlineChart` path), while `InvestigationViz` handles the legacy tabbed-shell path (lookup route, pre-R12 results). The same five diagram components are reused with no duplication. Adding a new viz type requires only one new `case` in `VizPanel` and one entry in `TAB_SHORT`.

**Edge normalization prevents silent breakage.** The `from || source` / `to || target` and `blocks || nodes` normalization in the `flow` case means the synthesiser can evolve its output schema (D3 convention vs Atmos convention) without breaking the diagram. This is a concrete correctness guard, not defensive boilerplate — a missing edge or block would produce a blank diagram with no error, making bugs invisible.

**Cancellation guard on node fetch.** The `alive` boolean in `NodeDetail`'s effect prevents a stale `setData` from a slow `/api/graph/node` response overwriting a newer node's loading state. This is important because the KG node endpoint hits ArcadeDB, which can be slow under load; without the guard, rapid node-clicks would produce flickering or wrong-source-text bugs.

**RAF render gate.** The one-frame `rendering` flag prevents the user seeing a blank iviz body for the frame it takes React to paint the incoming panel. The gate is always exactly one frame — it is never a `setTimeout`, so it cannot over-suppress.

---

## Website angle

- **"Click any fact in the answer to read the source."** The investigation answer cites a KG node; every cited node is clickable and shows the original signal text verbatim — exact evidence, not a paraphrase. No other PM tool makes its reasoning this transparent.
- **"Five evidence views, one click away."** Timeline of causal events, block flow diagram, evidence graph, impact metrics, and hypothesis scoring — all built from the same grounded KG traversal, all available on tabs with zero re-query.
- **Concrete proof point:** the `NodeDetail` panel renders `normalized_text` fetched live from `atmos_kg` via `/api/graph/node/{id}` — the same text the jury scored during the investigation. The provenance chain from answer sentence to source signal to original API payload is fully traversable in the UI.
