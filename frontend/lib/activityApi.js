// Activity-log API client — GET /api/activity (workspace-scoped via the session cookie).
// Returns { events:[{id, ts, actor:{id,name,email}, category, action, title, detail, target, meta}],
//           has_more, counts:{category:n}, total }.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function getActivity({ limit = 40, offset = 0, category = null, q = null } = {}) {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  params.set('offset', String(offset));
  if (category && category !== 'all') params.set('category', category);
  if (q && q.trim()) params.set('q', q.trim());

  let res;
  try {
    res = await fetch(`${API_BASE}/api/activity?${params.toString()}`, { credentials: 'include' });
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
  return data || { events: [], has_more: false, counts: {}, total: 0 };
}

export default { getActivity };
