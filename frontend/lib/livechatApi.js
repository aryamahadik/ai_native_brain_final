// livechat REST client. Cookie auth is added globally by lib/apiFetch (credentials:'include'
// for API-base URLs), so we only set Content-Type. Every call throws on a non-2xx with the
// server's detail message so components can surface it via lib/notify.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body = null } = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.error || data.message)) || `Request failed (${res.status})`;
    const err = new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
    err.status = res.status;
    throw err;
  }
  return data;
}

// ── bootstrap / roster ──────────────────────────────────────────────────────
export const bootstrap = () => call('/api/livechat/bootstrap');

// ── @Vernais interactive cards ──────────────────────────────────────────────
// `keys` are only the items the human ticked. `targets` may be "new" or an initiative ID the stored
// card already offered for that exact item; the SERVER re-reads and validates both before writing.
export const cardAction = (mid, action, keys = [], targets = {}) =>
  call(`/api/livechat/messages/${mid}/card`, { method: 'POST', body: { action, keys, targets } });
export const getRoster = () => call('/api/livechat/roster').then((d) => d.roster || []);

// ── channels + categories ────────────────────────────────────────────────────
export const listChannels = () => call('/api/livechat/channels');
export const createChannel = (fields) =>
  call('/api/livechat/channels', { method: 'POST', body: fields }).then((d) => d.channel);
export const updateChannel = (cid, fields) =>
  call(`/api/livechat/channels/${encodeURIComponent(cid)}`, { method: 'POST', body: fields }).then((d) => d.channel);
// DESTRUCTIVE, admin-only: removes the channel and every message in it, for everyone.
export const deleteChannel = (cid) =>
  call(`/api/livechat/channels/${encodeURIComponent(cid)}`, { method: 'DELETE' });
// "delete for me" — drops the channel from MY sidebar AND clears MY copy of its messages (the
// server records a per-user history watermark). Everyone else keeps theirs; a new post brings the
// channel back for me, but EMPTY — only what was written after the delete. Any member may do this.
export const hideChannel = (cid) =>
  call(`/api/livechat/channels/${encodeURIComponent(cid)}/hide`, { method: 'POST', body: {} });
export const unhideChannel = (cid) =>
  call(`/api/livechat/channels/${encodeURIComponent(cid)}/hide`, { method: 'DELETE' });
export const createCategory = (fields) =>
  call('/api/livechat/categories', { method: 'POST', body: fields }).then((d) => d.category);
export const updateCategory = (cid, fields) =>
  call(`/api/livechat/categories/${encodeURIComponent(cid)}`, { method: 'POST', body: fields }).then((d) => d.category);
export const deleteCategory = (cid) =>
  call(`/api/livechat/categories/${encodeURIComponent(cid)}`, { method: 'DELETE' });

// ── DMs + groups ───────────────────────────────────────────────────────────
export const openDM = (peer_id) =>
  call('/api/livechat/dm', { method: 'POST', body: { peer_id } }).then((d) => d.room);
export const createGroup = (member_ids, name = '', forward_message_id = '') =>
  call('/api/livechat/groups', { method: 'POST', body: { member_ids, name, forward_message_id } }).then((d) => d);
export const listRooms = () => call('/api/livechat/rooms').then((d) => d.rooms || []);
export const updateRoom = (rid, fields) =>
  call(`/api/livechat/rooms/${encodeURIComponent(rid)}`, { method: 'POST', body: fields }).then((d) => d.room);
export const leaveRoom = (rid) =>
  call(`/api/livechat/rooms/${encodeURIComponent(rid)}/leave`, { method: 'POST', body: {} });
// "delete for me" — removes the conversation from MY list AND clears MY copy of its messages.
// Membership and the other person's copy are untouched; a new message brings it back EMPTY.
export const hideRoom = (rid) =>
  call(`/api/livechat/rooms/${encodeURIComponent(rid)}/hide`, { method: 'POST', body: {} });
export const unhideRoom = (rid) =>
  call(`/api/livechat/rooms/${encodeURIComponent(rid)}/hide`, { method: 'DELETE' });

// ── messages ────────────────────────────────────────────────────────────────
export function listMessages({ scope, parent_id, thread_id = '', before = null, since = null, limit = 80 }) {
  const q = new URLSearchParams({ scope, parent_id, thread_id, limit: String(limit) });
  if (before != null) q.set('before', String(before));
  if (since != null) q.set('since', String(since));
  return call(`/api/livechat/messages?${q.toString()}`).then((d) => d.messages || []);
}
export const sendMessage = (msg) =>
  call('/api/livechat/messages', { method: 'POST', body: msg }).then((d) => d.message);
export const editMessage = (mid, content, mentions = []) =>
  call(`/api/livechat/messages/${encodeURIComponent(mid)}/edit`, { method: 'POST', body: { content, mentions } }).then((d) => d.message);
export const deleteMessage = (mid) =>
  call(`/api/livechat/messages/${encodeURIComponent(mid)}`, { method: 'DELETE' });
export const pinMessage = (mid, pinned = true) =>
  call(`/api/livechat/messages/${encodeURIComponent(mid)}/pin`, { method: 'POST', body: { pinned } }).then((d) => d.message);
export const listPins = (scope, parent_id) => {
  const q = new URLSearchParams({ scope, parent_id });
  return call(`/api/livechat/pins?${q.toString()}`).then((d) => d.pins || []);
};
export const searchMessages = (scope, parent_id, q) => {
  const qs = new URLSearchParams({ scope, parent_id, q });
  return call(`/api/livechat/search?${qs.toString()}`).then((d) => d.results || []);
};
export const getPreviews = () => call('/api/livechat/previews').then((d) => d.previews || {});
export const listConversationFiles = (scope, parent_id) => {
  const q = new URLSearchParams({ scope, parent_id });
  return call(`/api/livechat/attachments?${q.toString()}`).then((d) => d.files || []);
};

// ── reactions ──────────────────────────────────────────────────────────────
export const addReaction = (mid, emoji) =>
  call(`/api/livechat/messages/${encodeURIComponent(mid)}/react`, { method: 'POST', body: { emoji } }).then((d) => d.reactions || []);
export const removeReaction = (mid, emoji) =>
  call(`/api/livechat/messages/${encodeURIComponent(mid)}/react?emoji=${encodeURIComponent(emoji)}`, { method: 'DELETE' }).then((d) => d.reactions || []);

// ── read state / unread ───────────────────────────────────────────────────────
export const markRead = (scope, parent_id, last_seq) =>
  call('/api/livechat/read', { method: 'POST', body: { scope, parent_id, last_seq } });
export const getUnread = () => call('/api/livechat/unread').then((d) => d.unread || {});

// ── gifs ───────────────────────────────────────────────────────────────────
export const searchGifs = (q = '', pos = '') => {
  const qs = new URLSearchParams({ q, pos });
  return call(`/api/livechat/gifs?${qs.toString()}`);
};

// ── E2EE device keys ────────────────────────────────────────────────────────
export const registerDevice = (device_id, pub_jwk) =>
  call('/api/livechat/devices', { method: 'POST', body: { device_id, pub_jwk } });
export const getDevices = (user_id) =>
  call(`/api/livechat/devices/${encodeURIComponent(user_id)}`).then((d) => d.devices || []);

// ── file upload ──────────────────────────────────────────────────────────────
export async function uploadFile(file, isSpoiler = false, onProgress = null) {
  // XHR, not fetch, when the caller wants PROGRESS: fetch cannot report request-body progress, and
  // an attachment that vanishes and reappears finished (with nothing on screen in between) reads as
  // a bug. `onProgress(pct)` tracks bytes actually on the wire; the brief server-side store step
  // afterwards is genuinely unmeasurable from here, so callers should show an indeterminate state
  // at 100 rather than claim completion.
  if (typeof onProgress === 'function') {
    return new Promise((resolve, reject) => {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('is_spoiler', isSpoiler ? 'true' : 'false');
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/api/livechat/upload`);
      xhr.withCredentials = true;           // cross-origin in dev; XHR sends no cookie by default
      if (xhr.upload) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
        };
      }
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* handled below */ }
        if (xhr.status < 200 || xhr.status >= 300 || !data || !data.attachment) {
          reject(new Error((data && data.detail) || 'Upload failed'));
          return;
        }
        resolve(data.attachment);
      };
      xhr.onerror = () => reject(new Error('Network error'));
      xhr.onabort = () => reject(new Error('Upload canceled'));
      xhr.send(fd);
    });
  }
  const fd = new FormData();
  fd.append('file', file);
  fd.append('is_spoiler', isSpoiler ? 'true' : 'false');
  const res = await fetch(`${API_BASE}/api/livechat/upload`, {
    method: 'POST', credentials: 'include', body: fd,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.detail) || 'Upload failed');
  return data.attachment;
}

// absolute URL for a stored attachment / file route
// Same-origin in production (Caddy proxies /api on the page's own domain) so a mis-baked API_BASE can't
// break attachment downloads/previews; cross-port API_BASE only in local dev.
const _fileBase = () => {
  if (typeof window !== 'undefined') { const o = window.location.origin; if (o && !/localhost|127\.0\.0\.1/.test(o)) return o; }
  return API_BASE;
};
export const fileUrl = (path) => (path && path.startsWith('/api/') ? `${_fileBase()}${path}` : path);

export default {
  cardAction,
  bootstrap, getRoster, listChannels, createChannel, updateChannel, deleteChannel,
  hideChannel, unhideChannel,
  createCategory, updateCategory, deleteCategory, openDM, createGroup, listRooms,
  updateRoom, leaveRoom, hideRoom, unhideRoom, listMessages, sendMessage, editMessage, deleteMessage,
  pinMessage, listPins, searchMessages, getPreviews, listConversationFiles,
  addReaction, removeReaction, markRead,
  getUnread, searchGifs, registerDevice, getDevices, uploadFile, fileUrl,
};
