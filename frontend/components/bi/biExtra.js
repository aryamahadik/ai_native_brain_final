'use client';

/*
  The two BI endpoints `lib/biApi.js` does not cover yet, kept beside the section that uses them.

  Both are the SAVE path:
    · `/api/bi/dashboards?chart_id=` reports, per dashboard, whether it ALREADY holds this chart —
      so the save picker's checkboxes are pre-ticked from the server's truth instead of the browser
      re-deriving it from raw layouts (and getting it wrong for a chart that was added elsewhere).
    · `/api/bi/charts/{cid}/dashboards` appends ONE chart to MANY dashboards in a single call. It
      has to be a server endpoint rather than a client read-modify-write loop: `POST /dashboards/{id}`
      replaces the whole layout, so N concurrent round-trips race each other and any dropped response
      blanks a board. The endpoint is append-only and idempotent — a chart already on a dashboard
      keeps the exact tile the user placed.

  Same contract as lib/biApi.js: no workspace parameter anywhere, because the backend resolves it
  from the session and a client that cannot name a workspace cannot name the wrong one.
*/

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
    if (e?.name === 'AbortError') throw e;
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

/* Dashboards, each with `tile_count` and — when `chartId` is given — `has_chart`. */
export async function listDashboardsFor(chartId) {
  const q = chartId ? `?chart_id=${encodeURIComponent(chartId)}` : '';
  return (await call(`/api/bi/dashboards${q}`))?.dashboards || [];
}

/* Append one chart to any number of dashboards, creating new ones by title in the same call.
   Returns {dashboards, requested, added} — `added < requested` means an id resolved to nothing
   (deleted, or another workspace's), which the caller should report rather than swallow. */
export async function saveChartToDashboards(chartId, { dashboardIds = [], newTitles = [], span = 6 } = {}) {
  const d = await call(`/api/bi/charts/${encodeURIComponent(chartId)}/dashboards`, {
    method: 'POST',
    body: { dashboard_ids: dashboardIds, new_dashboards: newTitles, span },
  });
  return { dashboards: d?.dashboards || [], requested: d?.requested || 0, added: d?.added || 0 };
}

export default { listDashboardsFor, saveChartToDashboards };
