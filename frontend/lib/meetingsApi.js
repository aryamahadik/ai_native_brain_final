// Meetings + Inbox API client (per-workspace via the session cookie). Powers the LiveKit video popup,
// the guest member-picker, RSVP, and the inbox notifications.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body = null } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method, credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err = new Error((data && (data.detail || data.error)) || `Request failed (${res.status})`);
    err.status = res.status; throw err;
  }
  return data;
}

// Is LiveKit configured on the server (keys present)? Drives the "not configured yet" UI.
export async function meetingsConfigured() {
  try { const d = await call('/api/meetings/config'); return !!(d && d.configured); }
  catch { return false; }
}

// Join → returns { url, token, room, identity, name, is_organizer, title } (the popup connects with these).
export async function joinMeeting(eid) {
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/join`, { method: 'POST' });
  if (!d?.ok) throw new Error(d?.error || 'Could not join the meeting');
  return d;
}

export async function endMeeting(eid) {
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/end`, { method: 'POST' });
  if (!d?.ok) throw new Error(d?.error || 'Could not end the meeting');
  return true;
}

export async function rsvpMeeting(eid, status) {
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/rsvp`, { method: 'POST', body: { status } });
  return (d && d.rsvps) || {};
}

// Attendee proposes a new time → { proposal, event }. Organizer accepts/declines a proposal → { event }.
export async function proposeTime(eid, start, end) {
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/propose-time`, { method: 'POST', body: { start, end } });
  if (!d?.ok) throw new Error(d?.error || 'Could not send your proposal');
  return d;
}
export async function acceptProposal(eid, pid) {
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/proposals/${encodeURIComponent(pid)}/accept`, { method: 'POST' });
  if (!d?.ok) throw new Error(d?.error || 'Could not accept the proposed time');
  return d.event;
}
export async function declineProposal(eid, pid) {
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/proposals/${encodeURIComponent(pid)}/decline`, { method: 'POST' });
  if (!d?.ok) throw new Error(d?.error || 'Could not decline the proposed time');
  return d.event;
}

// Workspace members for the guest picker → [{id,name,email,role,is_me}].
export async function listWorkspaceMembers() {
  try { const d = await call('/api/workspace/members'); return (d && d.members) || []; }
  catch { return []; }
}

// Inbox notifications.
export async function listInbox() {
  const d = await call('/api/inbox');
  return { items: (d && d.items) || [], unread: (d && d.unread) || 0 };
}
export async function inboxUnread() {
  try { const d = await call('/api/inbox/unread'); return (d && d.unread) || 0; }
  catch { return 0; }
}
export async function markInboxRead(ids = null) {
  try { await call('/api/inbox/read', { method: 'POST', body: { ids: ids || [] } }); } catch { /* ignore */ }
}

// Open the meeting popup from anywhere (calendar event, inbox) — a global MeetingHost listens for this.
export function openMeeting(eid) {
  if (typeof window !== 'undefined' && eid) {
    window.dispatchEvent(new CustomEvent('atmos-join-meeting', { detail: { eid } }));
  }
}

export default {
  meetingsConfigured, joinMeeting, endMeeting, rsvpMeeting, proposeTime, acceptProposal, declineProposal,
  listWorkspaceMembers, listInbox, inboxUnread, markInboxRead, openMeeting,
};
