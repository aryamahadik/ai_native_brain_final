// Workspace API client — /api/workspaces*. Each call returns the refreshed session payload
// {user, workspaces, active_workspace_id}; the caller swaps that into app state so the UI (and the
// per-workspace data routing) tracks the active workspace.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.message)) || `Request failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const workspaceApi = {
  list() {
    return call('/api/workspaces');
  },
  create(name, logo) {
    return call('/api/workspaces', { method: 'POST', body: { name, logo } });
  },
  join(invite_code) {
    return call('/api/workspaces/join', { method: 'POST', body: { invite_code } });
  },
  switch(workspace_id) {
    return call('/api/workspaces/switch', { method: 'POST', body: { workspace_id } });
  },
  remove(workspace_id) {
    return call(`/api/workspaces/${encodeURIComponent(workspace_id)}`, { method: 'DELETE' });
  },
  // Full detail for the workspace settings panel: {id,name,slug,description,created_at,owner,role,
  // is_owner,member_count,can_manage_workspace,can_manage_members,invite_code}.
  detail(workspace_id) {
    return call(`/api/workspaces/${encodeURIComponent(workspace_id)}`);
  },
  // Rename / re-describe a workspace (manage_workspace). Returns the refreshed session payload.
  update(workspace_id, fields) {
    return call(`/api/workspaces/${encodeURIComponent(workspace_id)}`, { method: 'POST', body: fields });
  },
  // Rotate the invite code (manage_members) → { ok, invite_code }.
  regenerateInvite(workspace_id) {
    return call(`/api/workspaces/${encodeURIComponent(workspace_id)}/regenerate-invite`, { method: 'POST' });
  },
  // Leave a workspace (non-owners). Returns the refreshed session payload (new active workspace, or none).
  leave(workspace_id) {
    return call(`/api/workspaces/${encodeURIComponent(workspace_id)}/leave`, { method: 'POST' });
  },
  // Accept an email invitation (the signed-in user's email must match). Returns the session payload.
  acceptInvite(token) {
    return call('/api/workspaces/accept-invite', { method: 'POST', body: { token } });
  },
};

export default workspaceApi;
