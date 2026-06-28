// Knowledge-graph explorer API (reads atmos_kg via FastAPI).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function getGraphMeta() {
  try {
    const r = await fetch(`${API_BASE}/api/graph/meta`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

export async function getGraph({ integrations = [], nodeTypes = [], entityTypes = [], edgeTypes = [], search = '', nodeIds = [], limit = 350 } = {}) {
  const p = new URLSearchParams();
  if (integrations.length) p.set('integrations', integrations.join(','));
  if (nodeTypes.length) p.set('node_types', nodeTypes.join(','));
  if (entityTypes.length) p.set('entity_types', entityTypes.join(','));
  if (edgeTypes.length) p.set('edge_types', edgeTypes.join(','));
  if (nodeIds.length) p.set('node_ids', nodeIds.join(','));
  if (search) p.set('search', search);
  p.set('limit', String(limit));
  try {
    const r = await fetch(`${API_BASE}/api/graph?${p.toString()}`);
    if (!r.ok) return { nodes: [], links: [] };
    return await r.json();
  } catch { return { nodes: [], links: [] }; }
}

export async function getGraphNode(id) {
  try {
    const r = await fetch(`${API_BASE}/api/graph/node/${encodeURIComponent(id)}`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
