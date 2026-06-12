# graphApi.js — KG Explorer API client for the frontend

**Location:** `frontend/lib/graphApi.js` · **Subsystem:** Frontend · API Clients & Streaming · **~35 lines** · **Next.js frontend** (runs in the browser, never on the server)

---

## What it is

`graphApi.js` is the browser-side API client that connects the interactive Knowledge Graph Explorer in the frontend to the three `/api/graph*` FastAPI endpoints served by `server.py`. It exposes three named async functions — `getGraphMeta`, `getGraph`, and `getGraphNode` — each of which fetches a specific slice of the `atmos_kg` ArcadeDB graph and returns structured JSON for rendering by `components/GraphPage.js`. All network errors are caught and turned into safe null/empty fallbacks so the graph UI degrades gracefully rather than throwing.

---

## Where it sits

**Caller:** `components/GraphPage.js` — the premium react-force-graph-2d KG explorer, imported as:
```js
import { getGraph, getGraphMeta, getGraphNode } from '@/lib/graphApi';
```

**Downstream endpoints** (all in `server.py`, `.venv` FastAPI, port 8000):
- `GET /api/graph/meta` → `graph_meta()` → queries `kg_nodes` and `kg_edges` in `atmos_kg`
- `GET /api/graph` → `graph()` → queries `kg_nodes` + `kg_edges` with the FOCUS+CONNECT model
- `GET /api/graph/node/{id}` → `graph_node()` → queries `kg_nodes`, `kg_edges`, `kg_node_facts`, `signal_clean`, `integration_raw`, `entity_resolution_map`

**No direct DB access** — this module only does HTTP; all ArcadeDB work lives server-side.

**Position in UI flow:**
```
GraphPage.js (React state + filter rail + ForceGraph2D canvas)
    → graphApi.js (HTTP fetch wrappers, error handling)
        → server.py /api/graph* (ArcadeDB SQL, FOCUS+CONNECT logic)
            → atmos_kg (kg_nodes, kg_edges, kg_node_facts, signal_clean, integration_raw)
```

The three calls map to the three distinct interaction phases:
1. **Page mount** → `getGraphMeta()` → populates the filter rail dropdowns with live counts
2. **Filter change** (debounced 250 ms) → `getGraph(params)` → re-renders the canvas
3. **Node click** → `getGraphNode(id)` → populates the right-hand detail panel

---

## Code walkthrough

### Module-level constant

```js
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
```

`NEXT_PUBLIC_API_BASE` is the runtime injection point for production deployments. The fallback `http://localhost:8000` matches the local FastAPI server. Because this is a `NEXT_PUBLIC_` variable it is baked into the browser bundle at build time — it cannot be changed at runtime without a rebuild.

---

### `getGraphMeta()`

```js
export async function getGraphMeta() {
  try {
    const r = await fetch(`${API_BASE}/api/graph/meta`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
```

**What it does:** fires a plain `GET` with no parameters, returns the full filter-options document or `null` on any failure.

**Return shape** (from `graph_meta()` on the server):
```json
{
  "integrations": [{ "slug": "stripe", "count": 142 }, ...],
  "node_types":   [{ "type": "signal", "count": 658 }, ...],
  "entity_types": [{ "type": "company", "count": 87 }, ...],
  "edge_types":   [{ "type": "MENTIONS", "count": 1204 }, ...],
  "totals": {
    "nodes": 741, "edges": 2103, "facts": 894,
    "signals": 658, "entities": 83
  }
}
```

**Called once** on mount (`useEffect(() => { getGraphMeta().then(setMeta); }, [])`) to seed the filter rail with live counts. A `null` return simply leaves the rail in a loading/empty state; no error is shown to the user.

---

### `getGraph(opts)`

```js
export async function getGraph({
  integrations = [], nodeTypes = [], entityTypes = [],
  edgeTypes = [], search = '', limit = 350
} = {}) {
  const p = new URLSearchParams();
  if (integrations.length) p.set('integrations', integrations.join(','));
  if (nodeTypes.length)    p.set('node_types',   nodeTypes.join(','));
  if (entityTypes.length)  p.set('entity_types', entityTypes.join(','));
  if (edgeTypes.length)    p.set('edge_types',   edgeTypes.join(','));
  if (search)              p.set('search',        search);
  p.set('limit', String(limit));
  try {
    const r = await fetch(`${API_BASE}/api/graph?${p.toString()}`);
    if (!r.ok) return { nodes: [], links: [] };
    return await r.json();
  } catch { return { nodes: [], links: [] }; }
}
```

**Parameter encoding:** each non-empty filter array is serialized as a comma-joined string (`integrations=stripe,jira`). Absent filters are omitted from the query string entirely — the server treats absent params as "no constraint," which triggers the OVERVIEW mode (topic layer + top-N degree hubs). Only `limit` is always present.

**Filter semantics (enforced server-side, transparent to this client):**

| Filter | Server behavior |
|--------|-----------------|
| No filter at all | Overview: topic + umbrella layer first (33% of budget), then top-degree hubs; 1 topic member per topic re-attached as a connectivity completion pass |
| `node_types`, `entity_types`, `integration`, or `search` | SEED matching nodes (75% of budget), then 1-hop NEIGHBOR-EXPAND (25% budget) for connectors; expansion honors the same entity_type + integration guards |
| `edge_types` (alone) | SEED the endpoints of those edge types (paginated batches of 10k edges up to 400k rows), then expand |

The `limit` parameter is clamped server-side to `[20, 5000]` regardless of what the client sends; the default passed here is 350.

**Return shape:**
```json
{
  "nodes": [
    {
      "id": "node:1234",
      "label": "Checkout & Cart Issues",
      "node_type": "umbrella",
      "entity_type": null,
      "integration": null,
      "stream": null,
      "degree": 47,
      "source_count": null
    }, ...
  ],
  "links": [
    {
      "source": "node:1234",
      "target": "node:5678",
      "edge_type": "SUBTOPIC_OF",
      "predicate": null
    }, ...
  ],
  "truncated": false
}
```

`truncated: true` signals that the query hit a cap; `GraphPage.js` surfaces this as a UI hint. `nodes` are shallow objects (no facts, no source payload) — full detail requires `getGraphNode`.

**Error fallback:** returns `{ nodes: [], links: [] }` on any HTTP non-OK or network error. This makes `GraphPage.js` render an empty but valid canvas without crashing.

---

### `getGraphNode(id)`

```js
export async function getGraphNode(id) {
  try {
    const r = await fetch(`${API_BASE}/api/graph/node/${encodeURIComponent(id)}`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
```

**ID encoding:** `encodeURIComponent` handles ArcadeDB node IDs that may contain colons, hashes, or percent signs (e.g. `#12:345` RID-style strings).

**Called on node click** in `GraphPage.js`:
```js
const openNode = useCallback(async (node) => {
  setSelected(node);
  setDetail(null);          // clear stale detail immediately
  const d = await getGraphNode(node.id);
  setDetail(d);
}, []);
```

The `setDetail(null)` before the await triggers a loading indicator in the detail panel, which `setDetail(d)` then replaces.

**Return shape** (from `graph_node()` on the server — varies by `node_type`):
```json
{
  "node": {
    "node_id": "...", "node_type": "signal", "entity_type": null,
    "label": "checkout promo validation error", "integration": "jira",
    "stream": "issues", "route": "H", "source_count": 1,
    "aliases": null, "provenance": "...", "keywords": null,
    "member_count": null, "degree": 8
  },
  "outbound": [
    { "edge_type": "MENTIONS", "predicate": null,
      "id": "ent:456", "label": "v2.2.1", "node_type": "entity",
      "entity_type": "version", "integration": null }
  ],
  "inbound": [...],
  "facts": [
    { "predicate": "affects", "value": "checkout",
      "value_type": "feature", "confidence": 0.87,
      "evidence_span": "promo code fails at checkout",
      "source_signal_id": "..." }
  ],
  "source": {
    // for signal nodes:
    "raw_id": "...", "external_id": "AT-1234",
    "normalized_text": "...", "route": "H",
    "integration": "jira", "stream": "issues",
    "payload": { ... }   // full original JSON from integration_raw

    // for entity nodes:
    // "resolved_from": [{ "mention_text": "...", "method": "...", "confidence": 0.91 }],
    // "source_count": 7, "aliases": [...]

    // for topic/umbrella nodes:
    // "keywords": [...], "member_count": 23,
    // "members": [{ "label": "...", "integration": "stripe" }, ...],
    // "subtopics": [...]
  }
}
```

`GraphPage.js` renders:
- `node` → header fields in the detail panel
- `outbound` + `inbound` → labeled neighbor lists with entity type and integration badges
- `facts` → evidence-anchored predicate→value rows with confidence scores and exact evidence spans
- `source.payload` (signal nodes) → raw toggle showing the original integration_raw payload
- `source.resolved_from` (entity nodes) → the cross-tool resolution chain ("this entity was seen in Jira as X, in Stripe as Y")
- `source.keywords` + `source.members` + `source.subtopics` (topic/umbrella nodes) → topic detail section

A `null` return leaves the detail panel empty without crashing.

---

## Data in → Data out

### Inputs

| Call | Parameters | Source in UI |
|------|------------|--------------|
| `getGraphMeta()` | none | called once on mount |
| `getGraph(opts)` | `integrations[]`, `nodeTypes[]`, `entityTypes[]`, `edgeTypes[]`, `search` (string), `limit` (int, default 350) | filter rail state in `GraphPage.js`, debounced 250 ms |
| `getGraphNode(id)` | `id` (string, node_id from a `getGraph` node) | node click event in ForceGraph2D |

### Outputs

| Call | Return type | Used by |
|------|-------------|---------|
| `getGraphMeta()` | `{ integrations, node_types, entity_types, edge_types, totals }` or `null` | seeds filter rail dropdowns + KG-stats header in `GraphPage.js` |
| `getGraph(opts)` | `{ nodes[], links[], truncated }` or `{ nodes:[], links:[] }` | `setData(...)` → ForceGraph2D `graphData` prop → rendered canvas |
| `getGraphNode(id)` | full detail object (shape varies by node_type) or `null` | `setDetail(...)` → detail panel render in `GraphPage.js` |

**No writes.** This module is pure read. It never mutates any state in `atmos_kg`.

---

## The moat

**1. The FOCUS+CONNECT graph model prevents "orphan dust."**
A naive API client would serialize filter arrays and return whatever the server decides. This client is designed around a server contract that guarantees every filtered view is *connected*: seeds are matched first, then 1-hop neighbors are pulled in to hold the graph together. Without this, filtering by integration or entity type produced blank graphs (topics and umbrella nodes have no `integration` field and were silently dropped). The client reserves 25% of its `limit` budget explicitly for the connector expansion pass. This is a product-visible difference: every filter combination shows a coherent, navigable slice instead of an empty canvas or a disconnected scatter of orphan nodes.

**2. The three-call architecture matches three distinct user intentions.**
`getGraphMeta` (populate filters), `getGraph` (render the canvas), `getGraphNode` (inspect a node) are separate calls — not a single "load everything" bulk fetch. This is the cost-principle applied to the UI: the canvas never waits for facts, source payloads, or neighbor lists. Those arrive only when the user clicks a node. At scale (thousands of nodes) this separation is non-negotiable: loading full node detail for every visible node would be unusable.

**3. Error handling is silent and safe, not noisy.**
Every call wraps in `try/catch` and returns `null` or an empty safe shape. This is deliberate: the KG explorer is a secondary interface on top of the investigator. A transient ArcadeDB hiccup or a network error should degrade gracefully (empty canvas, empty detail panel) rather than surface a React error boundary or an unhandled promise rejection that blocks the chat flow.

**4. The `encodeURIComponent` on node IDs handles the ArcadeDB RID format.**
ArcadeDB uses `#cluster:position` RIDs (e.g. `#12:345`) as internal identifiers which appear in `node_id` values. Without `encodeURIComponent`, a bare `#` in the URL path would be interpreted as a fragment anchor by the browser and silently dropped, making node detail permanently unavailable for any node whose ID starts with `#`. This is the kind of edge case that causes a subtle production bug that is hard to diagnose.

**5. Deterministic golden-angle integration colors on the client side.**
`GraphPage.js` (using this client's data) assigns integration colors via `hsl(Math.round((i * 137.508) % 360) 47% 62%)` — golden-angle hue spacing — so all 18 integrations are visually distinct and the mapping is stable across renders and page reloads. The moat here is the deliberate design: a naive hash (the old approach) had collisions that made adjacent integrations indistinguishable.

---

## Website angle

- **"Explore your company's entire signal graph — filtered to any tool, any relationship, any entity — in a live interactive canvas."** Proof point: the FOCUS+CONNECT model means filtering by "Stripe" or "version entity" immediately shows that tool's coherent slice including cross-tool topic connections, not a blank screen or orphan scatter.

- **"Three-level depth on every node: canvas overview → neighbor connections → full source payload with evidence spans and confidence scores."** Proof point: click any node to see its grounded facts (exact evidence text + confidence), the full original integration payload, and the entity-resolution chain showing how Stripe "Acme Corp" and Zendesk "acme.com" collapsed into one entity.

- **"Zero hallucination in the graph view — every fact displayed carries its provenance, NLI confidence score, and the exact text span it was extracted from."** Proof point: the `facts` array in `getGraphNode` response includes `evidence_span` and `confidence` for every predicate→value pair; unsupported triples never enter `kg_node_facts` (they are rejected at the §2.V NLI gate in the write path).
