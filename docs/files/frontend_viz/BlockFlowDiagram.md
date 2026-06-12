# BlockFlowDiagram.js — Horizontal chain renderer for cross-tool signal flows

**Location:** `frontend/components/viz/BlockFlowDiagram.js` · **Subsystem:** Frontend · Investigation Vizzes · **~83 lines** · **Next.js frontend (browser)**

---

## What it is

`BlockFlowDiagram` renders a horizontally scrollable chain of KG signal nodes connected by labeled directional arrows — the "Flow" tab inside the investigation Evidence panel. Each node card shows the source integration (e.g. `stripe`, `github`, `jira`), a reference ID, a cleaned label, and an optional timestamp; connectors between cards display the KG edge type (e.g. `shared entity`, `temporal near`, `references`). It gives the PM a literal visual trace of how data from different tools is connected inside the knowledge graph, turning an abstract subgraph into a left-to-right causal chain they can click through.

---

## Where it sits

**Upstream callers:**
- `frontend/components/InvestigationViz.js` → `VizPanel` (the `case 'flow':` branch) passes `blocks`, `edges`, `selectedId`, and `onSelect` as props. `VizPanel` normalises edge field names from the raw viz payload before handing them in (e.g. `e.from || e.source`, `e.to || e.target`).
- `InvestigationViz` is rendered by `InvestigationViz.js`'s exported `InvestigationViz` component, which is embedded below the cited case-file text inside the chat answer area in `app/page.js`.

**Downstream / what it calls:**
- `vizTheme.js` utilities: `cleanLabel` (strip markdown), `edgeLabel` (normalise edge type string), `fmtTime` (ISO → locale timestamp), `intColor` (golden-angle HSL per integration slug).
- Fires `onSelect(blockId)` on click, which propagates up to `VizPanel` → `NodeDetail` (fetches `/api/graph/node/{id}` for the full KG node panel).

**Data source:** The `blocks` and `edges` arrays originate from the investigation's `visualizations` list emitted by the SSE `/api/investigate` endpoint; the `flow`-typed viz is built in the read-path synthesiser from the PCST-bounded subgraph that the investigator traversed.

---

## Code walkthrough

### `layoutOrder(blocks, edges)` — topological sort, lines 6–25

```js
function layoutOrder(blocks, edges) {
  const byId = Object.fromEntries(blocks.map((b) => [b.id, b]));
  const incoming = new Set(edges.map((e) => e.to));
  const roots = blocks.filter((b) => !incoming.has(b.id)).map((b) => b.id);
  ...
}
```

**Purpose:** order the block list so visually left-to-right matches the graph's natural direction (root nodes first, then depth-first successors).

**Algorithm:**
1. Build a lookup `byId` from all block ids.
2. Compute `incoming` — the set of all edge targets. Any block not in `incoming` is a root (no parent → first in the chain).
3. If roots exist, run a depth-first walk (`walk`) starting from each root. `walk` guards against cycles with a `seen` Set, pushes the id, then recurses into outgoing edges.
4. After the DFS, any block not yet visited (disconnected components or pure sinks with no matching root) is appended via `blocks.forEach`.
5. The fallback when `roots.length === 0` (fully cyclic or single-node) just uses declaration order: `order = blocks.map(b => b.id)`.
6. Returns the filtered, hydrated block array: `order.filter(id => byId[id]).map(id => byId[id])` — skips any id that appeared in an edge but has no matching block.

This is a lightweight DAG linearisation — no library dependency, O(nodes + edges), sufficient for the small PCST-bounded subgraphs (typically 5–30 nodes) that the investigator returns.

---

### `BlockFlowDiagram({ blocks, edges, onSelect, selectedId })` — main component, lines 27–83

**Props:**
- `blocks` — array of KG node objects: `{ id, ref, integration, node_type, label, time }`. Defaults to `[]`.
- `edges` — array of KG edge objects: `{ from, to, type }`. Defaults to `[]`.
- `onSelect(id)` — callback fired when a node card is clicked; parent uses it to open `NodeDetail`.
- `selectedId` — externally controlled selection (from parent tab state); merged with hover for the "on" highlight.

#### State and memos

```js
const [hover, setHover] = useState(null);
const order = useMemo(() => layoutOrder(blocks, edges), [blocks, edges]);
const sel = selectedId || hover;
```

- `hover` tracks the currently moused-over block id.
- `order` is memoised so `layoutOrder` only re-runs when `blocks` or `edges` actually change.
- `sel = selectedId || hover` — the "active" id is whichever is set: external selection takes priority, hover is the fallback. This means a clicked selection stays highlighted even after the mouse leaves.

```js
const edgeByTarget = useMemo(() => {
  const m = {};
  edges.forEach((e) => { m[e.to] = e; });
  return m;
}, [edges]);
```

`edgeByTarget` is a lookup from target block id → edge, used during render to retrieve the connector metadata (the edge type label) for the connector that arrives at a given block. Because a block has at most one entering connector in a linearised chain, a simple dict keyed on `to` is sufficient.

If `blocks` is empty the component returns `null` (no DOM noise).

#### Render — the scrollable track

```jsx
<div className="iviz-flow-stage">
  <div className="iviz-flow-scroll">
    <div className="iviz-flow-track">
      {order.map((b, i) => { ... })}
    </div>
  </div>
</div>
```

`iviz-flow-scroll` has `overflow-x: auto` so long chains scroll horizontally. `iviz-flow-track` is a `flex-direction: row` container with `width: max-content` so it grows as wide as needed.

#### Per-step rendering (inside `order.map`)

For each block at index `i`:

**1. Integration colour**
```js
const col = intColor(b.integration);
```
Calls `vizTheme.intColor` which applies the golden-angle formula `hsl(i * 137.508 % 360, 47%, 62%)` for the 18 known integration slugs, falling back to `hsl(212 47% 62%)`. The result is injected as the CSS custom property `--flow-accent` on the node button, which drives the 3px left-border accent stripe via `.iviz-flow-node::before { background: var(--flow-accent, var(--accent)) }`.

**2. Active state flag**
```js
const on = sel === b.id;
```
Used to apply `iviz-flow-node--on` (accent border + soft background fill) and `iviz-flow-connector--on` (accent line + label colour) to the node and its incoming connector simultaneously.

**3. Staggered entrance animation**
```jsx
style={{ animation: `iviz-reveal var(--dur-3) var(--ease-out) both`,
         animationDelay: `${Math.min(i, 8) * 45}ms` }}
```
The `iviz-reveal` keyframe fades in with a `translateY(8px)` lift. The delay is capped at `i=8` (8 × 45ms = 360ms maximum stagger) so chains longer than 9 nodes don't have a 10-second tail — the last nodes snap in together.

**4. Connector (for i > 0)**
```jsx
{i > 0 && (
  <div className={`iviz-flow-connector${on || sel === order[i-1]?.id ? ' iviz-flow-connector--on' : ''}`}>
    <span className="iviz-flow-connector-line" />
    {edge?.type && <span className="iviz-flow-connector-label">{edgeLabel(edge.type)}</span>}
    <svg className="iviz-flow-connector-arrow ic" ...><use href="#i-arrow-right" /></svg>
  </div>
)}
```
The connector renders between consecutive steps. It highlights (--on state, accent colour) when either the current node or its predecessor is active, making the highlighted path visually contiguous. The edge type is displayed as a micro-label via `edgeLabel(type)` which lowercases and replaces underscores: `SHARED_ENTITY` → `shared entity`.

**5. Node button**
```jsx
<button
  type="button"
  className={`iviz-flow-node${on ? ' iviz-flow-node--on' : ''}`}
  style={{ '--flow-accent': col }}
  onMouseEnter={() => setHover(b.id)}
  onMouseLeave={() => setHover(null)}
  onClick={() => onSelect?.(b.id)}
>
  <span className="iviz-flow-node-ref">{b.ref || '·'}</span>
  <span className="iviz-flow-node-int">{b.integration || b.node_type || 'record'}</span>
  <span className="iviz-flow-node-title">{cleanLabel(b.label)}</span>
  {b.time && <span className="iviz-flow-node-time">{fmtTime(b.time)}</span>}
</button>
```

Four stacked spans inside each card:
- **ref** — monospace, accent colour — the KG node short reference (e.g. `JIRA-355`, `SHA:a3f9c`). Falls back to `·` if absent.
- **int** — uppercase, ink-4 — the integration slug or node_type; acts as a source badge (`STRIPE`, `GITHUB`).
- **title** — the node label, passed through `cleanLabel` which strips all markdown syntax (bold `**`, italics `*`, code backticks, fences, links, headers) — the same strip as the backend `casefile.strip_md`. Without this, LLM-generated node labels would leak `**promo-code failure**` raw markdown into the UI.
- **time** — mono, accent colour — formatted via `fmtTime` which parses ISO 8601 and formats as `Jun 10, 02:34 PM` (locale-aware); falls back to `iso.slice(0, 16)` for unparseable strings.

The `onSelect?.()` call is safe — if no `onSelect` prop is passed the click is a no-op.

---

## Data in → Data out

**Inputs (props):**

| Prop | Type | Shape |
|---|---|---|
| `blocks` | array | `[{ id: string, ref?: string, integration?: string, node_type?: string, label: string, time?: string(ISO) }]` |
| `edges` | array | `[{ from: string, to: string, type?: string }]` |
| `selectedId` | string \| null | externally controlled active node id (from parent tab state) |
| `onSelect` | function | `(id: string) => void` — fires on node click |

The `blocks` and `edges` are normalised by the caller (`VizPanel`) before being passed in: `e.from || e.source` and `e.to || e.target` handle both naming conventions that may appear in the raw viz payload from the SSE stream.

**Output:** Renders a scrollable horizontal chain of interactive node cards inside `iviz-flow-stage`. Side-effects: calls `onSelect(id)` on click, `setHover(id)` on mouse events (local state only).

---

## The moat

**Cross-integration causal tracing made visual.** The entire point of the Atmos KG is that a `github` commit and a `stripe` charge failure can be connected through a shared entity (`v2.2.1`). `BlockFlowDiagram` is the surface where this insight becomes legible to a non-technical PM: a horizontal chain reading left-to-right like `jira issue → (shared entity) → github commit → (temporal near) → stripe failed charge` with each card colour-coded by source tool and the edge relationship labeled between them. No competitor product surfaces this cross-tool causal chain as an interactive diagram because they do not have the grounded KG that makes such a chain trustworthy.

**Grounding is explicit on every connector.** The edge type label (`shared entity`, `references`, `temporal near`) is displayed on the connector arrow itself. A `SHARED_ENTITY` edge means both nodes provably resolved to the same canonical entity via the ER matchmaker with a receipt — not a vague similarity. The diagram makes the epistemic quality of each link immediately visible, which distinguishes it from a generic similarity-based graph where the PM cannot tell whether two nodes are connected by evidence or by cosine coincidence.

**Markdown firewall.** `cleanLabel` is a direct JS twin of the backend `casefile.strip_md`. Because node labels are generated by an LLM during topic naming or synthesis, they may contain raw markdown. Without the strip, `**promo-code failure**` would render verbatim in the node title — a UX regression that signals an unpolished AI product. The symmetry between frontend and backend stripping means the label is clean whether the node is rendered here or serialised to the case file.

**Animation capping prevents UX degradation at scale.** The stagger delay cap (`Math.min(i, 8) * 45ms`) means a 30-node flow chain does not have a 1.35-second tail of late-appearing cards. Nodes 9+ snap in at the same time as node 8. This is a deliberate trade-off: the animation communicates "new evidence just arrived" for the leading nodes without making long chains feel broken.

**Zero library footprint.** The topological sort, the hover/selection state management, and the edge-connector highlighting are all implemented in ~80 lines of plain React + CSS custom properties. There is no d3, no dagre, no react-flow dependency — just a flex row and a DFS. This keeps the investigation panel bundle lean and the layout deterministic (no force-simulation jitter).

---

## Website angle

- **"See the evidence chain, not just the answer."** BlockFlowDiagram turns the abstract KG subgraph into a left-to-right visual trace showing exactly which records from which tools are connected, and how — `jira → (shared entity: v2.2.1) → github → (temporal near) → stripe` — so the PM can see the reasoning path, not just the conclusion.
- **"Every link is labeled with its proof type."** Each connector between nodes displays the KG edge kind (`shared entity`, `temporal near`, `references`), making the epistemic quality of each connection explicit and auditable — not a black-box similarity score.
- **Cross-tool evidence surfaced in one panel.** A single flow diagram can contain cards from Jira, GitHub, Stripe, and Sentry side by side because Atmos resolves entities across all 18 integrations into a single shared knowledge graph — the diagram is proof that the cross-tool wiring works.
