// Shared user presence status (online / idle / dnd / offline-invisible).
// Lives at the app level so the control sits on the MasterPanel account button, and the Live Chat
// section reads it to broadcast over its WebSocket. Persisted in localStorage + a window event.

const KEY = 'atmos_presence';
export const PRESENCE_OPTIONS = [
  { id: 'online', label: 'Online' },
  { id: 'idle', label: 'Idle' },
  { id: 'dnd', label: 'Do Not Disturb' },
  { id: 'offline', label: 'Invisible' },
];

export function getPresence() {
  if (typeof window === 'undefined') return 'online';
  try { return localStorage.getItem(KEY) || 'online'; } catch { return 'online'; }
}

export function setPresence(status) {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(KEY, status); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('atmos-presence-change', { detail: status }));
}

export function onPresence(cb) {
  if (typeof window === 'undefined') return () => {};
  const h = (e) => cb((e && e.detail) || getPresence());
  window.addEventListener('atmos-presence-change', h);
  return () => window.removeEventListener('atmos-presence-change', h);
}
