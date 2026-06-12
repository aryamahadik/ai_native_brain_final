# GraphPage.js — Interactive force-graph explorer for the live knowledge graph

**`frontend/components/GraphPage.js`** · subsystem: Frontend · KG Graph Explorer · ~621 lines · Next.js frontend (browser, React 19)

---

## What it is

GraphPage.js is the interactive visual explorer for Atmos's two-layer knowledge graph. It renders every node and edge written by the brain pipeline — signals, resolved entities, topics, and umbrellas — as a live physics-simulated force graph using `react-force-graph-2d`. A filter rail on the left lets the user slice the graph by integration (all 18 SaaS tools), node type, entity type, edge type, and a text search, plus a slider to cap the number of nodes loaded. Clicking any node opens a detail panel that shows the node's full normalized signal text, a curated per-integration field summary, resolved-from entity mentions, NLI-verified facts, and clickable inbound/outbound neighbor buttons — giving the user a direct audit trail from graph node back to the raw source payload.

---

## Where it sits

**Upstream callers:**
- `frontend/app/page.js` (or the router) — mounts `<GraphPage />` as the "Graph" tab of the product UI.
- `frontend/components/GraphPage.css` — all visual styling (dark + light explicit palette).

**Downstream calls:**
- `lib/graphApi.js` — three async fetch helpers:
  - `getGraphMeta()` → `GET /api/graph/meta` — returns node-type counts, integration list, entity-type list, edge-type list, and KG totals (nodes / edges / facts) used to populate the filter rail.
  - `getGraph({ integrations, nodeTypes, entityTypes, edgeTypes, search, limit })` → `GET /api/graph` — returns the `{ nodes, links, truncated }` subgraph for the current filter state. Integration filter uses NEIGHBOR-EXPANSION on the server side (seeds on integration's signals → pulls 1-hop neighbors so topic/umbrella nodes are always included).
  - `getGraphNode(id)` → `GET /api/graph/node/{id}` — returns per-node detail: `{ source, facts, inbound, outbound }`.
- `react-force-graph-2d` — D3-based force-directed WebGL/canvas renderer, loaded client-only via `next/dynamic` with `{ ssr: false }` because it touches `window`.
- `d3-force-3d` — dynamically imported at runtime solely to create a `forceCollide` instance for anti-overlap layout.

**Backend targets (read-only from frontend perspective):**
- ArcadeDB `atmos_kg` — queried by `server.py` `/api/graph*` routes; the frontend never writes.

**Props / exports:**
- Default export `GraphPage` — a self-contained page component; takes no props; manages all state internally.
- Internal sub-component `NodeDetail` — rendered conditionally when a node is selected; receives `{ node, detail, onClose, onOpen }`.

---

## Code walkthrough

### Palette + color system (lines 11–80)

The coloring strategy intentionally uses three visually separated classes so the viewer can immediately read "what is what" in a dense graph:

**Topic/umbrella nodes** use signature amber (`#f5a623` topic, `#f6c46a` umbrella) so the navigation layer always pops against any background. These are the KG's index layer — making them visually dominant is a deliberate product choice.

**Entity nodes** use a hand-tuned, meaning-grouped categorical set:
```js
const ENTITY_COLORS = {
  person: '#e8835a', customer: '#e0a740', company: '#bd7d4c',   // warm: people / orgs
  product: '#5b9bd5', feature: '#52b86e', service: '#23b0a0',   // cool: product surface
  version: '#9d7fd6', bug: '#e8593f', incident: '#cf3b32',      // purple + reds: problems
  metric: '#36bccf', event: '#7d6cf2', file: '#9aa0a8', commit: '#8fa850',
};
```
Colors are grouped by semantic meaning (warm = people, cool = product features, reds/purple = problems) at a restrained saturation so many types stay distinct without going garish at scale.

**Signal nodes** are colored by integration using golden-angle hue spacing:
```js
const INTEGRATION_COLORS = Object.fromEntries(
  INTEGRATIONS.map((slug, i) => [slug, `hsl(${Math.round((i * 137.508) % 360)} 47% 62%)`]),
);
```
137.508° is the golden angle — successive hues are maximally separated so no two adjacent integrations look alike. All 18 integrations share the same S/L band (`47% 62%`) so signals read as one class while remaining individually distinct. Unknown integrations fall back to a `hashHue` function (polynomial hash of the slug string → a hue in `hsl(..., 47%, 62%)`).

`nodeColor(n)` dispatches: entity → `ENTITY_COLORS[n.entity_type]`, topic/umbrella → their amber, signal → `signalColor(n.integration)`.

**Per-theme canvas palette** (`THEME.dark` / `THEME.light`, lines 60–73): the React DOM can read CSS variables, but the `<canvas>` element cannot. The component resolves concrete color values for the canvas here — background, label color, and per-edge-type alpha-blended strokes:
- `MENTIONS` edges: quiet neutral (rgba ~18% opacity dark)
- `SHARED_ENTITY` edges: blue accent (the cross-integration backbone — the most semantically meaningful edge)
- `REL_*` edges: green tint
- Default: near-invisible neutral
- Focus state: full-opacity blue (`edgeFocus`) so the selected neighborhood is unmistakable

`edgeColor(e, t)` dispatches on `e.edge_type` to these slots.

### Label utilities (lines 83–92)

`cleanLabel(s)`: strips leaked markdown (`**bold**`, backtick code) from any label string. This was a real production bug — LLM-generated topic names from the pipeline contained `**` markers that rendered as literal asterisks on the canvas.

`shortLabel(s, n=30)`: calls `cleanLabel`, then word-boundary truncates at `n` characters. The cut point snaps back to the last space if the naive cut position is past character 12, avoiding mid-word chops. Appends `…`.

### `GraphPage` component state (lines 94–112)

| State | Type | Purpose |
|---|---|---|
| `meta` | object | KG totals + filter rail options from `/api/graph/meta` |
| `data` | `{ nodes, links, truncated }` | Current subgraph from `/api/graph` |
| `loading` | bool | Spinner / "Loading" status in canvas bar |
| `selected` | node object | Clicked node (drives neighbor highlight + opens detail panel) |
| `detail` | object | Per-node async detail from `/api/graph/node/{id}` |
| `fInteg` | string[] | Active integration filter |
| `fNodeTypes` | string[] | Active node-type filter |
| `fEntityTypes` | string[] | Active entity-type filter |
| `fEdgeTypes` | string[] | Active edge-type filter |
| `search` | string | Text search filter |
| `limit` | number | Max nodes (default 350) |
| `themeName` | `'dark'/'light'` | Active theme |
| `dims` | `{ w, h }` | Canvas container pixel size |

### Theme observer (lines 114–129)

Reads `document.documentElement.getAttribute('data-theme')` to initialize theme, then attaches a `MutationObserver` on `{ attributes: true, attributeFilter: ['data-theme'] }` to track the app-wide toggle reactively. `toggleTheme()` writes back to the attribute AND to `localStorage` for persistence across page loads. This ensures the canvas palette (which cannot use CSS variables) stays in sync with the DOM theme without polling.

### Canvas size measurement (lines 134–156)

Attaches a `ResizeObserver` to `wrapRef` (the canvas container div) plus a `window.resize` listener. A `requestAnimationFrame` fires once to avoid the initial stale-layout race (the container's clientWidth can be 0 on first render). `setDims` guards against no-op updates with a prev-compare: `prev.w === w && prev.h === h ? prev : { w, h }`. Ignores degenerate measurements (`w > 0 && h > 0` required).

### Data load: `load` callback + debounce (lines 158–174)

`load` is a `useCallback` that fires whenever any filter changes. It calls `getGraph(...)` with all active filters, sets `fittedRef.current = false` (allowing exactly one auto-fit on the new data), and deep-copies incoming nodes and links (`{ ...n }`, `{ ...l }`) because `react-force-graph-2d` mutates the objects in-place during simulation — sharing references across renders causes stale-state bugs.

The `useEffect` wrapping `load` debounces by 250ms (`setTimeout`/`clearTimeout`) so rapid filter changes don't fire multiple parallel requests.

### Node click handler: `openNode` (lines 176–181)

```js
const openNode = useCallback(async (node) => {
  setSelected(node);
  setDetail(null);
  const d = await getGraphNode(node.id);
  setDetail(d);
}, []);
```
Sets `selected` immediately (triggers neighbor highlight in the canvas) and clears any prior `detail` to show the "Loading detail…" spinner. Fetches detail asynchronously and sets it when it arrives.

### D3 force simulation customization (lines 183–204)

Applied every time `data` changes. The default D3 simulation has no collision detection — nodes physically stack on top of each other in dense clusters. Three forces are customized:

1. **Charge strength**: `-95`, `distanceMax(560)` — stronger repulsion than the default, but capped so distant satellite clusters don't push apart.
2. **Link distance**: `42` — longer than default to open up the layout.
3. **Collision radius** (dynamically imported `d3-force-3d.forceCollide`):
   ```js
   forceCollide((n) => 4 * (1 + Math.sqrt(n.degree || 1)) * 0.55 + 2.5).iterations(2)
   ```
   Each node's collision radius is proportional to its drawn radius (`nodeVal = 1 + Math.sqrt(degree)`, `nodeRelSize = 4`), scaled by 0.55 plus 2.5px breathing room. 2 iterations per tick balances accuracy vs performance. `d3ReheatSimulation()` is called after applying the force so the new constraints actually take effect.

### Auto-fit logic (lines 206–216)

Two-stage auto-fit per data load:
- **Interim** (500ms timeout, does NOT set `fittedRef`): calls `fgRef.current?.zoomToFit(400, 70)` to give the user a responsive "something appeared" signal while the slower collision-aware simulation is still settling.
- **Authoritative** (in `onEngineStop` prop on the ForceGraph2D): calls `zoomToFit(450, 70)` THEN sets `fittedRef.current = true`. This is the only call that locks the flag. The `ResizeObserver` and mid-simulation ticks do not set the flag, so the user's zoom/pan is never snapped back after the initial settle.

### Neighbor highlight: `focusId` + `neighbors` memo (lines 219–230)

```js
const neighbors = useMemo(() => {
  if (!focusId) return null;
  const s = new Set([focusId]);
  for (const l of data.links) {
    const a = typeof l.source === 'object' ? l.source.id : l.source;
    const b = typeof l.target === 'object' ? l.target.id : l.target;
    if (a === focusId) s.add(b);
    if (b === focusId) s.add(a);
  }
  return s;
}, [focusId, data.links]);
```
After `react-force-graph-2d` runs its simulation, `l.source` and `l.target` become object references (D3 mutates strings → objects). The memo handles both the raw-id string form (before simulation) and the post-simulation object form with `typeof l.source === 'object' ? l.source.id : l.source`.

When `neighbors !== null`, the canvas renders focus mode: non-neighbor nodes get `t.dimNode` color, edges between non-neighbor pairs get `t.edgeFade` (near-invisible), and edges between neighbor pairs get `t.edgeFocus` (full-opacity blue) at `linkWidth=2` vs 0.5. Labels are suppressed for non-focus nodes at any zoom level.

### `toggle` helper (line 232)

```js
const toggle = (arr, setArr, v) =>
  setArr(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
```
Shared by all four multi-select filter groups (integration, node type, entity type, edge type). Immutable toggle — creates a new array on every change.

### Filter rail JSX (lines 237–333)

The `<aside className="graph-filters">` renders six sections driven entirely by the `meta` response from `/api/graph/meta`:

1. **Header + KG stats**: total nodes / edges / facts from `meta.totals`, formatted with `fmt(n)` (locale-formatted with `toLocaleString`, `…` on null).
2. **Search input**: live filter with a clear button (shown only when `search` is non-empty).
3. **Node type checkboxes**: `meta.node_types` array — each entry has `{ type, count }`. Color dots from `NODE_TYPE_DOT`.
4. **Integrations checkboxes**: `meta.integrations` array — each entry has `{ slug, count }`. Color dots from `signalColor(slug)` using the same golden-angle palette as the canvas.
5. **Entity type checkboxes**: `meta.entity_types` — color dots from `ENTITY_COLORS[et.type]`.
6. **Edge type checkboxes**: `meta.edge_types`.
7. **Max nodes slider**: range from 50 to `meta.totals.nodes`, step 50, defaulting to 350. Label shows "all" when the value equals the total. Hint text warns about slow render at full scale.
8. **Clear filters button**: shown only when any filter is active.

### Canvas area JSX + ForceGraph2D props (lines 336–428)

The canvas bar shows a spinner + "Loading" during fetch, then "N nodes · M edges" with "· top by connectivity" if `data.truncated` is true (the server capped the result).

`ForceGraph2D` key prop bindings:
- `nodeVal={(n) => 1 + Math.sqrt(n.degree || 1)}` — hub nodes (high degree) are physically larger. `nodeRelSize={4}` scales the base radius.
- `nodeColor={(n) => ...}` — in focus mode returns `t.dimNode` for non-neighbors; otherwise `nodeColor(n)` from the palette.
- `linkColor={(l) => ...}` — in focus mode: blue `t.edgeFocus` for neighborhood edges, near-invisible `t.edgeFade` for the rest. Unfocused: dispatches by edge type.
- `linkWidth={(l) => ...}` — focus mode: `2` for neighborhood edges, `0.5` for background. Unfocused: `REL_*` edges get 1.6 (semantic relation edges are visually heavier), others 1.1.
- `linkDirectionalParticles={0}` — animated flow particles disabled (performance).
- `onNodeHover` — cursor: pointer on hover.
- `onNodeClick={openNode}` — triggers neighbor focus + async detail fetch.
- `onBackgroundClick` — clears selection.
- `cooldownTicks={200}` — simulation runs for up to 200 alpha-decay ticks.
- `onEngineStop` — authoritative auto-fit + locks `fittedRef`.
- `nodeCanvasObjectMode={() => 'after'}` + `nodeCanvasObject` — draws text labels on the canvas AFTER the node circles. Label visibility rule:
  - If focus mode: show ONLY for nodes in the neighborhood (at any zoom).
  - If no focus: show ONLY when `scale >= 3` (zoomed in).
  - Font size = `max(3.5, 11 / scale)` — labels don't scale blindly with zoom; they stay readable.
  - Position: centered above the node, offset by `r + 2/scale` pixels.

### Legend (lines 408–427)

Three sections rendered from static constants (not from `meta`): Topics (umbrella + topic amber), Entities (all `ENTITY_COLORS` keys except topic/umbrella), Signals by integration (all 18 slugs from `INTEGRATIONS` with their golden-angle hues). The integrations section has a scrollable class for overflow.

### `SUMMARY_KEYS` (lines 443–462)

A static map of integration slug → ordered list of curated display fields. These are the fields that matter most for each integration, verified against the real payload shapes in the DB (jira nests under `.fields`; everything else is flat):

```js
const SUMMARY_KEYS = {
  jira:      ['key', 'summary', 'status', 'priority', 'issuetype', 'assignee', ...],
  stripe:    ['amount', 'currency', 'status', 'customer', 'description', ...],
  sentry:    ['title', 'level', 'status', 'count', 'culprit', ...],
  amplitude: ['event_type', 'user_id', 'platform', 'country', 'event_time'],
  // ... all 18 integrations
};
```

### `toScalar(v)` (lines 465–475)

Normalizes any field value to a display string:
- `null` → `null`
- primitives → returned as-is
- arrays → maps each element: if object, tries `.name`, `.title`, `.text`, `.displayName`; filters nulls/empty; joins with `, `
- objects → tries `.name`, `.displayName`, `.login`, `.title`, `.email`, `.value`; returns null if none match

This handles the deeply nested object shapes that integrations like Jira and GitHub embed in their payloads (e.g., `status: { name: "In Progress", ... }` → `"In Progress"`).

### `summarizeSource(src)` (lines 477–507)

Builds an ordered `[key, value]` row list for the node detail panel:

1. Extracts `src.payload` and detects whether Jira's field-nesting applies (`p.fields`).
2. Iterates `SUMMARY_KEYS[integ]` in priority order, looking up each key first in the flat payload then in `p.fields`, calling `toScalar` to normalize the value.
3. Backfills with any remaining keys from the payload (up to 12 total rows) to avoid hiding useful information not in the curated list.
4. Uses a `seen` Set to deduplicate keys across the curated + backfill passes.
5. Skips the `'fields'` key itself to avoid re-iterating the entire Jira fields blob.

### `NodeDetail` component (lines 509–620)

Rendered in `<aside className="node-detail">` when a node is clicked. Receives:
- `node` — minimal graph node object (always available immediately on click)
- `detail` — async full detail from `/api/graph/node/{id}` (may be null while loading)
- `onClose` — clears selection
- `onOpen(node)` — navigates to another node by reconstructing a minimal node object and calling `openNode` again

Content sections rendered when `detail` is loaded:

**Header**: `nodeColor(node)` tinted type label (`entity_type · node_type` for entities, `integration · signal` for signals), the cleaned `node.label`, degree count, `source_count` (how many source signals resolved to this entity, shown for entities), and stream name.

**Signal text** (`!isEntity && src?.normalized_text`): the full normalized text of the source signal — the human-readable content the KG node represents. This is what the investigation read path actually reasons over.

**Source fields** (`summarizeSource(src)`): the per-integration curated field display. Values capped at 240 characters to avoid overwhelming the panel.

**Resolved from** (`isEntity && src?.resolved_from`): for entity nodes, shows the list of raw mention texts that the ER (entity resolution) matchmaker collapsed into this canonical node. Up to 30 mentions shown as chips with `mention_type` and `method` on hover. This is the direct audit trail for cross-integration entity merging.

**Facts** (`detail.facts`): NLI-verified predicate→value pairs stored in `kg_node_facts`. Up to 40 shown. Each fact has a `predicate` key and a `value` (capped at 120 characters).

**Outbound / inbound edges** (`detail.outbound`, `detail.inbound`): up to 60 each. Each neighbor is a clickable button that calls `onOpen({ id, label, node_type, entity_type, integration, degree: 0 })` — the `degree: 0` is intentional because the degree of the newly-opened node is unknown until the graph is fetched; the detail panel header shows the real degree from the fetched `detail` object. The predicate / edge_type label is displayed to show what relationship connects the nodes.

**Raw payload** (`!isEntity && src?.payload`): a `<details>/<summary>` collapsible that renders `JSON.stringify(src.payload, null, 2)`. Collapsed by default so it doesn't dominate the panel, but fully available for debugging.

---

## Data in → Data out

### Inputs

| Source | Shape | Used for |
|---|---|---|
| `GET /api/graph/meta` | `{ totals: { nodes, edges, facts }, node_types: [{type, count}], integrations: [{slug, count}], entity_types: [{type, count}], edge_types: [{type, count}] }` | Filter rail options, KG stats header, slider max |
| `GET /api/graph` with filters | `{ nodes: [{id, label, node_type, entity_type, integration, stream, degree, source_count, ...}], links: [{source, target, edge_type, predicate, ...}], truncated: bool }` | ForceGraph2D `graphData`, neighbor highlight, legend |
| `GET /api/graph/node/{id}` | `{ source: { integration, stream, normalized_text, payload, resolved_from: [{mention_text, mention_type, method}] }, facts: [{predicate, value}], inbound: [{id, label, node_type, entity_type, integration, predicate, edge_type}], outbound: [{...}] }` | NodeDetail panel content |
| User filter interactions | `fInteg[]`, `fNodeTypes[]`, `fEntityTypes[]`, `fEdgeTypes[]`, `search: string`, `limit: number` | Query params to `/api/graph` |
| `document.documentElement` `data-theme` attribute | `'dark'/'light'` | Canvas palette + CSS |

### Outputs

| Output | Shape | Destination |
|---|---|---|
| Rendered force-graph canvas | WebGL/2D canvas via ForceGraph2D | Browser, `<div className="graph-canvas">` |
| Filter rail | Checkbox groups + slider + search | Browser, `<aside className="graph-filters">` |
| Node detail panel | `<aside className="node-detail">` | Browser, right panel on node click |
| Theme toggle | `data-theme` attribute + `localStorage.theme` | App-wide (other components observe the same attribute) |
| Cursor style | `pointer` / `default` via `wrapRef.current.style.cursor` | Browser UX |

---

## The moat

**Cross-integration graph made navigable, not overwhelming.** A raw force graph of 2,000+ nodes from 18 tools would be an unusable hairball. The filter rail is powered by the same `meta` endpoint that knows the REAL schema of the live KG — the integration list, node type distribution, entity type taxonomy — so filters are never stale. The integration filter uses server-side NEIGHBOR-EXPANSION rather than flat filtering: selecting "stripe" seeds on Stripe signals and then pulls their 1-hop neighbors (entities and topics), so the slice includes the topic/umbrella navigation layer that would otherwise disappear. This was a hard-won fix: the old flat filter produced blank graphs because topics carry no `integration` field.

**Every number is auditable to its source.** Clicking any graph node reveals the full path back to the original payload — signal text, per-integration curated fields (18 different field maps, verified against real data), the list of raw mentions that the ER matchmaker collapsed into this entity, NLI-verified predicate facts with their evidence spans, and the full raw JSON. For entity nodes specifically, the "resolved from N mention(s)" section makes the cross-tool entity resolution transparent: the user can see that "Acme Corp" in Stripe and "acme.com" in Zendesk were merged into one canonical node and why.

**Label hygiene prevents a class of LLM data corruption bugs.** The `cleanLabel` function strips `**bold**` and backtick markdown that leaked into LLM-generated topic names in the pipeline. Without this, a topic node would render as `**Checkout Failures**` with literal asterisks on the canvas — a subtle corruption that undermines trust. The word-boundary truncation in `shortLabel` ensures labels are never mid-word chopped, which would look like the data is incomplete.

**Physics-simulation anti-overlap was a first-principles engineering decision.** The default D3 force graph stacks nodes on top of each other in dense clusters. The custom `forceCollide` radius (`4 * (1 + sqrt(degree)) * 0.55 + 2.5`) mirrors the node's actual drawn radius (which is itself `nodeRelSize=4 × nodeVal = 4 × (1 + sqrt(degree))`), so each node gets exactly enough clearance to read. The dynamic import of `d3-force-3d.forceCollide` (rather than the bundled D3) means this works with whatever D3 version the force-graph library uses internally.

**Deterministic, semantically-meaningful color assignment at scale.** Golden-angle hue spacing (`i * 137.508° mod 360`) guarantees maximum perceptual separation between adjacent integrations in the list — no two are confusable — while the fixed S/L band (`47% 62%`) ensures all 18 signal colors read as one visual class. The entity color palette groups semantically (warm = people, cool = product, red/purple = problems) so a glance at a cluster's color mix reveals what kind of entities the incident involves. This is not configurable by the user but was deliberately tuned for the dark-canvas (`#161617`) baseline.

**Theme-reactive canvas without CSS variable access.** The `<canvas>` element cannot read CSS custom properties. The `THEME` lookup table pre-resolves every canvas color (background, label, all six edge-type alphas) to concrete values per theme, and a `MutationObserver` on `data-theme` keeps the component state in sync reactively. Without this, switching the app theme would leave the canvas on the wrong background indefinitely.

**Auto-fit that doesn't steal the user's view.** The two-stage fit strategy (interim 500ms + authoritative `onEngineStop`) is a nuanced UX decision: the `fittedRef` flag is set ONLY at `onEngineStop`, so `ResizeObserver` callbacks, mid-simulation ticks, and the interim fit cannot snap the user's manually panned/zoomed view back after the graph loads. Most force-graph implementations either never auto-fit (user sees a blank canvas) or always auto-fit (user's zoom is constantly reset) — this threads the needle.

---

## Website angle

- **"See exactly how your company brain connects."** The graph explorer makes the two-layer knowledge graph — signals, entities, topics, and the edges between them — tangible and interactive. Filter to any of your 18 integrations and see which entities, topics, and signals are structurally connected. Click any node to read the original source payload and the NLI-verified facts the brain extracted from it — every claim is auditable without leaving the screen.
- **"The cross-integration entity graph, made navigable."** When the graph shows that a Stripe charge, a GitHub commit, and three Jira issues all resolve to the same `v2.2.1` entity node, that's the cross-tool entity resolution system made visible. The "resolved from N mentions" panel shows exactly which raw text snippets from each tool the matchmaker merged — proof that the brain understood the connection, not coincidence.
- **18 tools, one graph.** All signals from Jira, GitHub, Stripe, Sentry, Datadog, Mixpanel, Amplitude, Slack, Zendesk, and 9 more live in the same shared 768-dimensional embedding space. The graph explorer reflects that unity: a single color-coded canvas where golden-angle hue spacing makes each integration visually distinct, topic nodes glow amber as the navigation layer, and one click traces any anomaly back to its source record.
