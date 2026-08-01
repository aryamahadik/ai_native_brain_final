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

/* Add workspace members to a meeting that is ALREADY RUNNING.
   `keep` = the identities currently in the room. An ad-hoc "quick meeting" starts with no guest
   list, and the join gate treats a guest-less meeting as open to the whole workspace — so the
   moment it gains its first guest it stops being open. Sending who is already here lets the server
   carry them onto the list in the same write, instead of locking them out on their next join. */
export async function inviteToMeeting(eid, userIds, keep = []) {
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/invite`,
    { method: 'POST', body: { user_ids: userIds, keep } });
  if (!d?.ok) throw new Error(d?.error || 'Could not add people to the meeting');
  return d;
}

export async function rsvpMeeting(eid, status) {
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/rsvp`, { method: 'POST', body: { status } });
  return (d && d.rsvps) || {};
}

// Attendee proposes a new time → { proposal, event }. Organizer accepts/declines a proposal → { event }.
export async function proposeTime(eid, start, end) {
  /* `start`/`end` are the PROPOSER's local wall clock, so the zone has to travel with them. Without
     it the organizer's accept resolves "3pm" on the organizer's clock and the meeting silently
     lands in the wrong hour — the same ambiguity the event times themselves used to carry. */
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* no Intl → server derives nothing */ }
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/propose-time`, { method: 'POST', body: { start, end, tz } });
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

// Organizer toggles whether this meeting's transcript is recorded + saved → returns the new state.
export async function setRecording(eid, on) {
  const d = await call(`/api/meetings/${encodeURIComponent(eid)}/recording`, { method: 'POST', body: { on: !!on } });
  if (!d?.ok) throw new Error(d?.error || 'Could not change recording');
  return !!d.recording;
}

// A participant POSTs one finalized utterance of its OWN speech (only buffered while recording is on).
// Best-effort + fire-and-forget; a 'recording-off' error tells the caller to stop capturing.
export async function postCaption(eid, text) {
  const t = (text || '').trim();
  if (!t) return { ok: true };
  try {
    const res = await fetch(`${API_BASE}/api/meetings/${encodeURIComponent(eid)}/captions`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }),
    });
    return await res.json().catch(() => ({ ok: false }));
  } catch { return { ok: false }; }
}

// End-of-meeting transcript routing trigger. Idempotent server-side. Uses sendBeacon so it survives a tab
// close (cookie is sent for the same-site API origin); falls back to a normal POST otherwise.
// `last` = this client believes nobody else is left. It is a HINT: the server re-checks with LiveKit and
// only closes/routes when the room is genuinely empty, so sending it on every leave is safe.
export function finalizeMeeting(eid, { beacon = false, last = true } = {}) {
  if (!eid) return;
  const url = `${API_BASE}/api/meetings/${encodeURIComponent(eid)}/finalize?last=${last ? 1 : 0}`;
  if (beacon && typeof navigator !== 'undefined' && navigator.sendBeacon) {
    try { navigator.sendBeacon(url, new Blob([], { type: 'text/plain' })); return; } catch { /* fall through */ }
  }
  try { fetch(url, { method: 'POST', credentials: 'include', keepalive: true }).catch(() => {}); } catch { /* ignore */ }
}

// Download URL for a file attached to a calendar event / meeting. Routed through the EVENT (not the
// storage item) on purpose: the storage download gate is per-user-owner, so a guest would 404 there —
// this route gates on the event's audience instead, which is who was actually invited to the file.
export function eventAttachmentUrl(eid, itemId) {
  if (!eid || !itemId) return '';
  return `${API_BASE}/api/calendar/events/${encodeURIComponent(eid)}/attachment/${encodeURIComponent(itemId)}`;
}

// The file's own CONTENT as a thumbnail (first page / first frame / the image itself), rendered by
// the same backend renderer Storage and live chat use — so a calendar attachment looks identical to
// the same file anywhere else in the product instead of a generic glyph. Same event-audience gate as
// the download above.
export function eventAttachmentThumbUrl(eid, itemId) {
  if (!eid || !itemId) return '';
  return `${API_BASE}/api/calendar/events/${encodeURIComponent(eid)}/attachment/${encodeURIComponent(itemId)}/thumbnail`;
}

// Human file size for an attachment chip ('' when the size is unknown).
export function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '';
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${Math.round(v / 1024)} KB`;
  return `${(v / (1024 * 1024)).toFixed(v < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

// Workspace members for the guest picker → [{id,name,email,role,is_me}].
export async function listWorkspaceMembers() {
  try { const d = await call('/api/workspace/members'); return (d && d.members) || []; }
  catch { return []; }
}

// Inbox notifications.
export async function listInbox(archived = false) {
  const d = await call(`/api/inbox${archived ? '?archived=1' : ''}`);
  return { items: (d && d.items) || [], unread: (d && d.unread) || 0 };
}
export async function inboxUnread() {
  try { const d = await call('/api/inbox/unread'); return (d && d.unread) || 0; }
  catch { return 0; }
}
export async function markInboxRead(ids = null) {
  try { await call('/api/inbox/read', { method: 'POST', body: { ids: ids || [] } }); } catch { /* ignore */ }
}
export async function markInboxUnread(ids) {
  if (!ids?.length) return;
  await call('/api/inbox/unread', { method: 'POST', body: { ids } });
}
export async function archiveInbox(ids) {
  if (!ids?.length) return;
  await call('/api/inbox/archive', { method: 'POST', body: { ids } });
}
export async function unarchiveInbox(ids) {
  if (!ids?.length) return;
  await call('/api/inbox/unarchive', { method: 'POST', body: { ids } });
}
export async function deleteInbox(ids) {
  if (!ids?.length) return;
  await call('/api/inbox/delete', { method: 'POST', body: { ids } });
}

// Open the meeting popup from anywhere (calendar event, inbox) — a global MeetingHost listens for this.
export function openMeeting(eid) {
  if (typeof window !== 'undefined' && eid) {
    window.dispatchEvent(new CustomEvent('atmos-join-meeting', { detail: { eid } }));
  }
}

export function openInCalendar(eid) {
  if (typeof window !== 'undefined' && eid) {
    window.dispatchEvent(new CustomEvent('atmos-open-calendar-event', { detail: { eid } }));
  }
}

export default {
  meetingsConfigured, joinMeeting, endMeeting, inviteToMeeting, rsvpMeeting, proposeTime, acceptProposal, declineProposal,
  setRecording, postCaption, finalizeMeeting, eventAttachmentUrl, eventAttachmentThumbUrl, fmtBytes,
  listWorkspaceMembers, listInbox, inboxUnread, markInboxRead, markInboxUnread, archiveInbox, deleteInbox,
  openMeeting, openInCalendar,
};
