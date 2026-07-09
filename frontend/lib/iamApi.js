// IAM API client — permission catalog, the caller's effective permissions, and custom-role management.
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function j(path, opts = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || data.error || `Request failed (${res.status})`);
  return data;
}

export const iamApi = {
  catalog: () => j('/api/iam/catalog'),
  me: () => j('/api/iam/me'),
  roles: () => j('/api/iam/roles'),
  upsertRole: (role, permissions, label, color) =>
    j('/api/iam/roles', { method: 'POST', body: JSON.stringify({ role, permissions, label, color }) }),
  deleteRole: (role) => j(`/api/iam/roles/${encodeURIComponent(role)}`, { method: 'DELETE' }),
  member: (uid) => j(`/api/iam/members/${encodeURIComponent(uid)}`),
  setMemberPerms: (uid, grants, revokes) =>
    j(`/api/iam/members/${encodeURIComponent(uid)}/permissions`, { method: 'POST', body: JSON.stringify({ grants, revokes }) }),
};

export default iamApi;
