// Team / roles API client — /api/team*. Every call returns the refreshed team payload
// {workspace, members, roles, permissions, matrix, assignable_roles, my_role, is_owner,
//  can_manage_members, invite_code}. Sends the session cookie (credentials:'include').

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
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.message)) || `Request failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const teamApi = {
  get() {
    return call('/api/team');
  },
  setMemberRole(userId, role) {
    return call(`/api/team/members/${encodeURIComponent(userId)}/role`, { method: 'POST', body: { role } });
  },
  removeMember(userId) {
    return call(`/api/team/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  },
  setRolePermissions(role, permissions) {
    return call(`/api/team/roles/${encodeURIComponent(role)}/permissions`, { method: 'POST', body: { permissions } });
  },
  // Configure a member's seat: 'chat' (Max — full AI) or 'power' (no AI chat).
  setSeatType(userId, seat_type) {
    return call(`/api/team/members/${encodeURIComponent(userId)}/seat-type`, { method: 'POST', body: { seat_type } });
  },
  // Invite a teammate by email with a role + seat type. Returns the team payload (+ dev_invite_link when no mailer).
  invite(email, role, seat_type) {
    return call('/api/team/invite', { method: 'POST', body: { email, role, seat_type } });
  },
  revokeInvite(inviteId) {
    return call(`/api/team/invites/${encodeURIComponent(inviteId)}`, { method: 'DELETE' });
  },
  // Set the role + seat new members get when they join via the generic invite CODE.
  setJoinDefault(seat_type, role) {
    return call('/api/team/join-default', { method: 'POST', body: { seat_type, role } });
  },
  // SUPER INVITE toggle: when on, ANY email may join via the code (bypasses the org-domain restriction).
  setOpenInvite(open) {
    return call('/api/team/open-invite', { method: 'POST', body: { open } });
  },
};

export default teamApi;
