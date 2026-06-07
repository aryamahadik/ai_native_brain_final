// Ingestion (ETL) control-plane client — connect/configure/sync the 18 integrations.
// Talks to the ingest.api FastAPI router mounted in server.py. Mirrors lib/chatApi.js conventions.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function jget(path) {
  try {
    const r = await fetch(`${API_BASE}${path}`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

async function jsend(path, method, body) {
  try {
    const r = await fetch(`${API_BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    return await r.json();
  } catch (e) {
    return { ok: false, error: `Could not reach the backend at ${API_BASE}` };
  }
}

// catalog (integrations + their streams)
export const getCatalog = () => jget('/api/integrations/catalog');

// connections
export const getConnections = () => jget('/api/connections');
export const getConnection = (id) => jget(`/api/connections/${id}`);
export const createConnection = (body) => jsend('/api/connections', 'POST', body);
export const seedStreams = (id) => jsend(`/api/connections/${id}/streams/seed`, 'POST');
export const patchStreams = (id, patches) => jsend(`/api/connections/${id}/streams`, 'PATCH', patches);
export const setSchedule = (id, schedule) => jsend(`/api/connections/${id}/schedule`, 'PUT', { schedule });

// sync
export const syncConnection = (id, opts = {}) => jsend(`/api/connections/${id}/sync`, 'POST', { mode: opts.mode || 'incremental', streams: opts.streams || null });
export const syncAll = (opts = {}) => jsend('/api/connections/sync-all', 'POST', { mode: opts.mode || 'incremental' });
export const dryRun = (id, opts = {}) => jsend(`/api/connections/${id}/sync/dry-run`, 'POST', { mode: opts.mode || 'incremental' });
export const getSyncStatus = (id) => jget(`/api/connections/${id}/sync/status`);
export const getActivity = (id, limit = 30) => jget(`/api/connections/${id}/activity?limit=${limit}`);

export { API_BASE };
