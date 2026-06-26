// Data browser API — paginated/filtered/searchable reads over the workspace KG (atmos_kg-shaped).
// Mirrors the graph endpoints' DB (active workspace, else global) via the server's arcade_kg.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

// Filter options + totals for the rail/tabs: {node_types, integrations, entity_types, streams, routes, totals}.
export async function getDataFacets() {
  try {
    const r = await fetch(`${API_BASE}/api/data/facets`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

// One page of rows. Returns {rows, total, page, page_size, total_pages, has_more}.
export async function getDataRows({
  nodeType = '', integrations = [], entityTypes = [], streams = [], routes = [], nodeIds = [],
  q = '', page = 1, pageSize = 50, sort = 'label',
} = {}) {
  const p = new URLSearchParams();
  if (nodeType) p.set('node_type', nodeType);
  if (integrations.length) p.set('integration', integrations.join(','));
  if (entityTypes.length) p.set('entity_type', entityTypes.join(','));
  if (streams.length) p.set('stream', streams.join(','));
  if (routes.length) p.set('route', routes.join(','));
  if (nodeIds.length) p.set('node_ids', nodeIds.join(','));
  if (q) p.set('q', q);
  p.set('page', String(page));
  p.set('page_size', String(pageSize));
  p.set('sort', sort);
  try {
    const r = await fetch(`${API_BASE}/api/data?${p.toString()}`);
    if (!r.ok) return { rows: [], total: 0, page: 1, total_pages: 1, has_more: false };
    return await r.json();
  } catch { return { rows: [], total: 0, page: 1, total_pages: 1, has_more: false }; }
}

export { getGraphNode } from './graphApi';
