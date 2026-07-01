// Dashboard (Overview) API client — GET /api/dashboard/overview (workspace-scoped via the session cookie).
// Returns the whole overview payload in one shot: KPIs, throughput series, recent activity,
// decision-ready initiatives, source sync health, and the initiative stage mix. Every number is
// stitched from real workspace data (KG volume · initiatives · activity log · integrations).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function getDashboard(range = '7d') {
  const params = new URLSearchParams();
  params.set('range', range || '7d');

  let res;
  try {
    res = await fetch(`${API_BASE}/api/dashboard/overview?${params.toString()}`, { credentials: 'include' });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.message)) || `Request failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data || {};
}

export default { getDashboard };
