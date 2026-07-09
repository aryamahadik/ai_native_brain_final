// IAM API client — permission catalog, the caller's effective permissions, and PER-USER permission
// management (no roles: the owner assigns each member an explicit permission set).
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function j(path, opts = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    // NEVER let the browser serve a cached permission set — a stale /api/iam/me would keep showing a
    // section the owner just disabled. Permissions must always be fetched fresh.
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || data.error || `Request failed (${res.status})`);
  return data;
}

export const iamApi = {
  catalog: () => j('/api/iam/catalog'),
  me: () => j('/api/iam/me'),
  members: () => j('/api/iam/members'),
  member: (uid) => j(`/api/iam/members/${encodeURIComponent(uid)}`),
  // set a member's FULL explicit permission set (the owner's toggles)
  setMemberPerms: (uid, permissions) =>
    j(`/api/iam/members/${encodeURIComponent(uid)}/permissions`, { method: 'POST', body: JSON.stringify({ permissions }) }),
};

export default iamApi;
