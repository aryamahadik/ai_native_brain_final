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

// The web-scraped corpus for the active workspace. Uses the live file while a
// scrape is running, then the durable KG receipts for completed scrape history.
export async function getScrapedData() {
  try {
    const [r, s] = await Promise.all([
      fetch(`${API_BASE}/api/webscrape/result`).then((x) => x.json()).catch(() => null),
      fetch(`${API_BASE}/api/webscrape/status`).then((x) => x.json()).catch(() => null),
    ]);
    const items = (r && Array.isArray(r.items)) ? r.items : [];
    const isLive = (r && r.source) === 'live';
    return {
      items,
      // A completed job's in-memory status/query may be stale. Once the
      // result endpoint switches to durable KG history, it is authoritative.
      status: (isLive && s && s.status) || (r && r.status) || 'idle',
      query: (isLive && s && s.query) || (r && r.query) || '',
      pageCount: (r && r.page_count) || 0,
      itemCount: (r && r.item_count) || items.length,
      source: (r && r.source) || 'live',
      runCount: (r && r.run_count) || 0,
    };
  } catch {
    return { items: [], status: 'idle', query: '', pageCount: 0, itemCount: 0 };
  }
}

export { getGraphNode, getGraph } from './graphApi';
