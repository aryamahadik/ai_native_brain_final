// Calendar API client — per-workspace events (workspace-scoped via the session cookie).
// An event = { id, title, start, end, all_day, color, location, description,
//   guests:[{email,name}], notifications:[{method,minutes}], busy, visibility, recurrence, meet_link }.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body = null } = {}) {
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
    const detail = (data && (data.detail || data.error || data.message)) || `Request failed (${res.status})`;
    const err = new Error(detail); err.status = res.status; throw err;
  }
  return data;
}

// Upload one file attached while scheduling → the storage RECEIPT that rides on the event
// ({id,name,mime,size_bytes}). Bytes live in the storage service (one blob store, not two); attendees
// read them back through the event-scoped download route (see meetingsApi.eventAttachmentUrl).
export async function uploadAttachment(file) {
  const fd = new FormData();
  fd.append('file', file);
  let res;
  try {
    res = await fetch(`${API_BASE}/api/storage/upload`, { method: 'POST', credentials: 'include', body: fd });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok || !data.id) throw new Error((data && (data.error || data.detail)) || `Could not upload “${file.name}”`);
  return { id: data.id, name: file.name, mime: file.type || '', size_bytes: file.size || 0 };
}

export async function listEvents() {
  const data = await call('/api/calendar/events');
  return (data && data.events) || [];
}

export async function createEvent(fields) {
  const data = await call('/api/calendar/events', { method: 'POST', body: fields });
  if (!data?.ok || !data.event) throw new Error(data?.error || 'Could not create the event');
  return data.event;
}

export async function updateEvent(id, fields) {
  const data = await call(`/api/calendar/events/${encodeURIComponent(id)}`, { method: 'POST', body: fields });
  if (!data?.ok || !data.event) throw new Error(data?.error || 'Could not update the event');
  return data.event;
}

export async function deleteEvent(id) {
  const data = await call(`/api/calendar/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!data?.ok) throw new Error(data?.error || 'Could not delete the event');
  return true;
}

// AI "find a time" — given the merged busy intervals (minutes-from-midnight) of all attendees on a day,
// returns up to 3 ranked free slots [{start_min,end_min,label,reason}]. The slot math is deterministic
// server-side (a suggested time provably has no overlap); the AI only ranks + labels.
export async function suggestSlots(payload) {
  try {
    const data = await call('/api/calendar/suggest-slots', { method: 'POST', body: payload });
    return { slots: (data && data.slots) || [], note: (data && data.note) || '' };
  } catch {
    return { slots: [], note: '' };
  }
}
