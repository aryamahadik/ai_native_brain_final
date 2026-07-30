// BI API client — the NATIVE engine (bi/ on the backend). No Superset, no data copy: every chart is
// a live query against the ACTIVE workspace's own graph database.
//
// There is deliberately no workspace parameter in any signature. The backend resolves the workspace
// from the session contextvar, so a client cannot name one — which means it cannot name the wrong one.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body = null, signal } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;          // a superseded query, not a failure
    throw new Error(`Could not reach the server at ${API_BASE}`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const d = data && (data.detail || data.error);
    throw new Error(typeof d === 'string' ? d : `Request failed (${res.status})`);
  }
  return data;
}

/* The chartable surface of this workspace: tables -> fields, each typed dimension|measure with its
   allowed aggregations. Includes the JSON payload fields (structured_fields.amount, .country, …),
   which is where the actual business data lives. First call on a cold cache samples every table. */
export function getSchema({ refresh = false } = {}) {
  return call(`/api/bi/schema${refresh ? '?refresh=1' : ''}`);
}

/* Run a chart definition. Returns {columns, rows, sql, row_count, truncated, elapsed_ms}.
   `signal` lets a newer edit cancel an in-flight query — without it, out-of-order responses render
   the wrong state with no error. */
export function runQuery(spec, { signal } = {}) {
  return call('/api/bi/query', { method: 'POST', body: { spec }, signal });
}

/* Distinct values of one dimension, most frequent first — for filter pickers. */
export function getValues(table, field, { search = '', limit = 200 } = {}) {
  const q = new URLSearchParams({ table, field, limit: String(limit) });
  if (search) q.set('search', search);
  return call(`/api/bi/values?${q.toString()}`);
}

// ── saved charts ──
export async function listCharts() {
  return (await call('/api/bi/charts'))?.charts || [];
}
export async function saveChart({ id, title, chart_type, spec }) {
  const d = await call(id ? `/api/bi/charts/${encodeURIComponent(id)}` : '/api/bi/charts',
    { method: 'POST', body: { title, chart_type, spec } });
  return d?.chart;
}
export function deleteChart(id) {
  return call(`/api/bi/charts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ── dashboards ──
export async function listDashboards() {
  return (await call('/api/bi/dashboards'))?.dashboards || [];
}
export function getDashboard(id) {
  return call(`/api/bi/dashboards/${encodeURIComponent(id)}`);
}
export async function saveDashboard({ id, title, layout, filters }) {
  const d = await call(id ? `/api/bi/dashboards/${encodeURIComponent(id)}` : '/api/bi/dashboards',
    { method: 'POST', body: { title, layout, filters } });
  return d?.dashboard;
}
export function deleteDashboard(id) {
  return call(`/api/bi/dashboards/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export default {
  getSchema, runQuery, getValues,
  listCharts, saveChart, deleteChart,
  listDashboards, getDashboard, saveDashboard, deleteDashboard,
};
