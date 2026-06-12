# EvidenceGraph.js — Trust-ordered force-graph renderer for the investigation evidence network

**Location:** `frontend/components/viz/EvidenceGraph.js` · **Subsystem:** Frontend · Investigation Vizzes · **~173 lines** · **Next.js frontend** (client component, browser-only; canvas rendering via react-force-graph-2d)

---

## What it is

EvidenceGraph renders the bounded evidence subgraph produced by the read-path Investigator (R7 PCST bound) as an interactive force-directed network. Each node is a KG signal or entity colored by its integration source; each directed edge is a grounded relationship (SHARED_ENTITY, REFERENCES, TEMPORAL_NEAR, MENTIONS) drawn at a trust-coded opacity that visually prioritizes hard evidence over weak. The component is one tab inside `InvestigationViz`, surfaced whenever the investigation's bounded subgraph has at least 3 nodes and at least one edge — it makes the chain of evidence the PM can inspect and click through, not just read about in prose.

---

## Where it sits

**Called by:** `InvestigationViz.js` → `VizPanel` switch branch `case 'graph'`, which passes `viz.data` (the `{nodes, links}` payload) as the `data` prop. `InvestigationViz` is itself mounted inside `components/Message.js` in the chat feed.

**Data origin (upstream):** `brain/read/viz.py` → `_subgraph_viz_data(subgraph)` or `_chains_to_graph(chains, kg, pack)` — both produce `{nodes: [...], links: [...]}` from the R7-bounded subgraph (PCST + PPR survivors). This payload is emitted as an SSE `viz` event by `brain/read/investigate_all.py`, serialised by `lib/investigateStream.js`, and collected into the `visualizations` array that `InvestigationViz` receives as a prop.

**Calls/imports:**
- `react-force-graph-2d` — loaded dynamically (SSR disabled) via Next.js `dynamic()` to prevent canvas code from running server-side.
- `./vizTheme` — `cleanLabel` (markdown strip), `intColor` (18-integration color palette), `readTokens`/`refreshTokens` (live CSS design-token resolution), `withAlpha` (color+opacity composer).
- `../InvSpinner` — loading indicator shown while the physics simulation settles.

**Downstream:** purely presentational — no writes, no API calls; clicking a node toggles focus state only within this component.

---

## Code walkthrough

### `linkColor(type, t)` (lines 12–18)

```js
function linkColor(type, t) {
  const k = (type || '').toUpperCase();
  if (k.includes('SHARED') || k.includes('REFERENCE')) return withAlpha(t.accent, 0.7);
  if (k.includes('TEMPORAL')) return withAlpha(t.success, 0.55);
  if (k.includes('MENTION')) return withAlpha(t.ink4, 0.5);
  return withAlpha(t.ink3, 0.45);
}
```

Maps the KG edge type string to a themed opacity-bearing color. The ordering directly encodes the trust hierarchy from CLAUDE.md §5:

- `SHARED_ENTITY` / `REFERENCES` → `accent` at 0.7 — hardest evidence (literal text reference or same resolved entity), drawn in the product's primary action color so the eye finds the strongest chain immediately.
- `TEMPORAL_NEAR` → `success` at 0.55 — measured correlation, visually cooler.
- `MENTIONS` → `ink4` at 0.5 — weakest signal, recedes into the background.
- Default → `ink3` at 0.45 — any unknown/future edge type falls to the dimmest rendering.

The match is done on the uppercased substring of the edge-type string, tolerating both `SHARED_ENTITY` and `SHARED_ENTITY(v2.2.1)` label variants the backend may emit.

### `drawNode(node, ctx, globalScale, focusId, t)` (lines 20–49)

Custom canvas painter replacing the default react-force-graph node renderer. Parameters: the node data object, the Canvas 2D context, the current zoom scale, the currently focused node ID (or null), and the live design-token palette `t`.

**Radius:** `r = Math.sqrt(Math.max(0, node.val || 4)) * 3.2` — react-force-graph passes `val` as the node's area weight (controlled externally via `nodeVal`); the `sqrt` keeps larger nodes visible without them dominating. Default `val=4` → `r ≈ 6.4`.

**Focus halo:** if this node is the focused one, a translucent `accent` filled circle at `r+6` is painted before the node itself — a 16%-opacity glow ring that highlights which node the user clicked without occluding adjacent nodes.

**Fill color:** focused node → `t.accent`; all others → `intColor(node.integration)` which returns a golden-angle HSL color for the specific integration slug (e.g. `stripe`, `jira`, `mixpanel`) from `vizTheme.INT_COLORS`. This makes cross-integration clustering immediately visible: a cluster of jira + stripe nodes touching a github node shows up as three distinct hues.

**Label:** `node.name.slice(0, 24)` painted below the node at `fontSize = Math.max(10 / globalScale, 3)` — the scale division keeps text readable at any zoom level down to a 3px floor. Labels use `ui-sans-serif` at weight 500; the color shifts to full `t.ink` when focused vs 92%-opacity `t.ink2` for resting nodes.

### `GraphLegend({ integrations })` (lines 51–64)

A simple legend rendered above the canvas, capped at 10 integrations (`.slice(0, 10)`) to prevent overflow. Each entry is a colored dot (`intColor(ix)`) next to the integration slug name. Returns null when no integration values are present in the node set.

### `EvidenceGraph({ data, height, dag })` — main component (lines 66–173)

**Props:**
- `data` — `{nodes: [...], links: [...]}` from `viz.py`; nodes have `{id, label, integration, node_type, ref}`; links have `{source, target, type, label}`.
- `height` — canvas height in pixels (default 420).
- `dag` — boolean; when true the force-graph switches to left-right DAG layout mode (`dagMode: 'lr'`, `dagLevelDistance: 110`).

**State:**
- `focus` — the currently clicked node object (null = no selection).
- `width` — tracked from a `ResizeObserver` on the wrapper div, minimum 320px.
- `ready` — becomes true 800ms after the force simulation is initialized; controls the loading spinner and canvas opacity.
- `tk` — the resolved design-token palette; refreshed by a `MutationObserver` on `document.documentElement`'s `data-theme` attribute.

**ResizeObserver** (lines 74–82): watches the wrapper `div` and updates `width` whenever the container resizes. This keeps the canvas exactly as wide as its column — important in the chat layout where the investigation panel may occupy 30–60% of the viewport.

**Theme tracking** (lines 85–92): a `MutationObserver` on `document.documentElement` with `attributeFilter: ['data-theme']` calls `refreshTokens()` then `setTk(readTokens())` whenever the theme changes. This re-triggers `linkColor` and `drawNode` with the new palette so edge and node colors stay correct in both light and dark mode without any re-mount.

**Graph data memo** (lines 94–102):

```js
const graph = useMemo(() => {
  const nodes = (data?.nodes || []).map((n) => ({ ...n, name: cleanLabel(n.label) }));
  const idSet = new Set(nodes.map((n) => n.id));
  const links = (data?.links || []).filter((l) => idSet.has(l.source) && idSet.has(l.target));
  return { nodes, links };
}, [data]);
```

Every node label is run through `cleanLabel` which strips markdown syntax (bold `**…**`, italics `*…*`, backticks, fences, headers, links) — this prevents LLM-generated topic names with leaked markdown characters from rendering as `**checkout error**` inside the canvas. Links whose `source` or `target` IDs do not exist in the node set are filtered out, preventing orphan-edge crashes.

**Integration list memo** (lines 104–107): collects the distinct `integration` values from all nodes for the legend.

**Force simulation setup** (lines 109–118): on first render (or when `graph` or `dag` changes), sets charge repulsion strength to `−220` and link distance to `dag ? 100 : 72`. After 800ms calls `fgRef.current.zoomToFit(500, 56)` to center the full graph in the canvas with a 56px margin. The 800ms delay gives the physics enough time to reach a stable layout before revealing the canvas (opacity goes from 0.35 to 1 and the spinner disappears).

**Node click handler** (lines 120–122): `setFocus((f) => f?.id === node.id ? null : node)` — clicking a focused node clears the selection (toggle); clicking a different node focuses it.

**Empty guard** (line 124): `if (!graph.nodes.length) return null` — avoids rendering a blank canvas frame if the subgraph has no data.

**ForceGraph2D render** (lines 133–162): delegates layout physics and hit-testing to react-force-graph-2d; the following non-default props are noteworthy:

- `nodeVal={(n) => n.id === focus?.id ? 10 : 6}` — focused node gets a larger area weight (val 10 vs 6), making it visually bigger and pushing neighbors slightly away.
- `linkDirectionalParticles` and `linkDirectionalParticleWidth` — animated particles flow along edges connecting the focused node (2 particles per edge); all other edges run without particles. This provides immediate visual feedback for "what is connected to what I clicked" without cluttering the full graph.
- `linkWidth={(l) => focus && (l.source?.id === focus?.id || l.target?.id === focus?.id) ? 2.2 : 1}` — focuses edges thicken.
- `linkLabel` — tooltip string: `"${type}: ${label}"` using the edge `type` with underscores replaced by spaces, plus the evidence span as a subtitle when present.
- `nodeLabel` — tooltip: `"${ref} · ${name} (${integration})"`.
- `nodeCanvasObjectMode={() => 'replace'}` — completely replaces the built-in node renderer with `drawNode`.
- `nodePointerAreaPaint` — explicit hit-test zone: a circle at `r + 4`, slightly larger than the visual node, so pointer events are reliably detected at any zoom level.
- `cooldownTicks={140}` — simulation runs for 140 ticks then stops; prevents the graph from jittering indefinitely on sparse inputs.
- `dagMode={dag ? 'lr' : undefined}` — left-right hierarchical layout when `dag=true`.
- `backgroundColor="rgba(0,0,0,0)"` — transparent canvas background; inherits the card/panel color from CSS.

**Focus bar** (lines 164–170): when a node is selected, a compact bar below the canvas shows the integration color dot, the node's `ref` (citation key like "S3") and `name`, and the integration slug. This anchors the visual selection to the text of the investigation report which cites nodes by their ref keys.

---

## Data in → Data out

**Input (via `data` prop):**

| Field | Type | Source |
|---|---|---|
| `data.nodes[].id` | string | ArcadeDB node RID or UUID from `kg_nodes` |
| `data.nodes[].label` | string | `kg_nodes.label`, markdown-stripped by `cleanLabel` |
| `data.nodes[].integration` | string | integration slug (stripe, jira, github…) |
| `data.nodes[].node_type` | string | `signal` \| `entity` |
| `data.nodes[].ref` | string \| undefined | citation ref (e.g. "S3") from `ref_to_id` map |
| `data.links[].source` | string | from-node id |
| `data.links[].target` | string | to-node id |
| `data.links[].type` | string | KG edge type (SHARED_ENTITY, REFERENCES, TEMPORAL_NEAR, MENTIONS, etc.) |
| `data.links[].label` | string | `evidence_span` (verbatim text from the source signal, ≤72 chars) |
| `height` prop | number | canvas height in px (default 420) |
| `dag` prop | boolean | force left-right DAG layout (default false) |

**Output (rendered UI):**
- Canvas-drawn force-directed graph with trust-colored edges, integration-colored nodes, zoom-to-fit on load.
- Integration color legend (up to 10 integrations) above the canvas.
- Loading spinner + reduced opacity while the physics simulation settles (800ms window).
- Animated edge particles and thickened edges on the focused node's connections.
- Tooltip on hover: node label + integration; edge type + evidence span.
- Focus bar below canvas: shows ref key, label, integration for the clicked node.
- Returns `null` (renders nothing) if `graph.nodes` is empty.

---

## The moat

**Grounding made visible.** Every edge in this graph exists only because the backend wrote it with a receipt: a verbatim `evidence_span` from a source signal, an NLI-verified fact, or a measured shared-entity resolution. The `linkColor` trust hierarchy — accent for SHARED_ENTITY/REFERENCES, muted for MENTIONS — directly exposes the hallucination firewall to the user. A PM can see at a glance which connections are hard evidence and which are weaker correlations, and hover any edge to read the exact source sentence that grounded it. No generic graph visualization tool gives this; it requires the KG edge types and spans to be first-class citizens of the data model.

**Cross-integration linking, spatially.** Because all 18 integrations share one 768-d EmbeddingGemma space and entity resolution collapses cross-tool mentions to single nodes, a single force graph can show a GitHub commit node, a Stripe charge node, and a Jira issue node connected by SHARED_ENTITY(`v2.2.1`) — all in the same layout, colored differently. The PM sees the cross-tool chain visually. A tool that only ingests one integration, or stores causality as a flat claim rather than a traversable edge, cannot produce this.

**Subgraph is bounded, not the full KG.** The component receives the R7 PCST-bounded subgraph — the minimum connected subgraph that spans all jury survivors plus a PPR-ranked set of bridge nodes. This means the graph shows ONLY the incident-relevant slice, not hundreds of unrelated nodes. The 3-node + 1-edge guard in `viz.py` prevents empty or degenerate graphs from reaching the renderer at all.

**Live theme fidelity on a canvas.** Canvas APIs cannot read CSS custom properties. The `MutationObserver`→`readTokens`→`setTk` chain re-resolves the design tokens on every theme flip (dark ↔ light), so edge trust colors, node halos, and labels all recolor correctly without any DOM re-mount. Most canvas components hard-code colors and break on theme change; this one does not.

**DAG mode for flow graphs.** The `dag` prop switches the layout engine to a deterministic left-right hierarchy, useful when the same component is reused for causal chain flow diagrams where a directed acyclic structure (deploy → error → failure) is visually more readable than a physics-relaxed cluster.

**Known limitation:** the component does not wire node clicks back to the KG node-detail panel (unlike `BlockFlowDiagram` and `TimelineDiagram` which pass `selectedId` up to `VizPanel` → `NodeDetail`). The focus bar shows the node's ref and integration label locally, but does not fetch the full node record from `/api/graph/node/{id}`. This is a deliberate scope boundary in the current implementation — the Graph viz was designed for spatial orientation, with the Timeline and Flow tabs handling the drill-down detail use case.

---

## Website angle

- **"See the evidence chain, not just a verdict."** Every edge in Atmos's investigation graph is a grounded relationship — a shared entity, a literal text reference, or a measured timestamp overlap — color-coded by trust level so PMs know immediately which links are hard evidence vs weak correlation. Competitors show you a list of findings; Atmos shows you the graph that derived them.

- **"18 tools, one graph."** Entity resolution collapses cross-tool mentions to single nodes, so a GitHub commit, a Stripe charge, and a Jira issue that all reference `v2.2.1` appear connected in a single force-directed network. The PM can see the cross-integration chain spatially without toggling between dashboards.

- **"Zero hallucination edges."** The edge label tooltip surfaces the verbatim source sentence that grounded the connection. No relationship is stored without a receipt; no edge is drawn without one. This turns the anti-hallucination firewall into a user-visible, inspectable guarantee.
