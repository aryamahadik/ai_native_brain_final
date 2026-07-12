// Web-scrape live-status client — read the running scrape's status/logs + scraped result, and stop it.
// Backed by the GLOBAL scrape state (server.py _WEBSCRAPE), so it reflects ANY scrape in flight (started
// from chat or the Sources page). Used by the chat ScrapeDock (background-task chip + live right panel).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET' } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, credentials: 'include' });
  } catch {
    throw new Error(`offline`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw new Error((data && (data.detail || data.error)) || `Request failed (${res.status})`);
  return data;
}

// Includes `kg_ingest`: the live, serial scrape→KG incremental-worker receipt.
// { ok, status: 'idle'|'running'|'done'|'stopped'|'error', query, scrape_id, error, logs, kg_ingest }
export const getScrapeStatus = () => call('/api/webscrape/status');
// { ok, status, page_count, item_count, pages:[...], items:[{title,text,_url,...}] }
export const getScrapeResult = () => call('/api/webscrape/result');
// The current scrape's actual persisted KG lineage (raw → relationship bridge → topic).
export const getScrapeTrace = () => call('/api/webscrape/trace');
export const stopScrape = () => call('/api/webscrape/stop', { method: 'POST' });

export default { getScrapeStatus, getScrapeResult, getScrapeTrace, stopScrape };
