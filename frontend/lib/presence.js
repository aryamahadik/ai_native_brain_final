// Shared user presence status (online / away / do-not-disturb / in-a-call / invisible).
// Lives at the app level: the picker is on the MasterPanel account avatar, the Live Chat section
// broadcasts it over its WebSocket, and the notification dispatcher (lib/notifications) reads it to
// decide whether to alert. Persisted in localStorage + a window event so every surface stays in sync.

const KEY = 'atmos_presence';

// `notify` = the per-status notification policy the dispatcher enforces:
//   all      → every enabled notification type fires
//   mentions → only @mentions + direct messages (quieter)
//   urgent   → only urgent items (a meeting/call starting)
//   none     → nothing at all
export const PRESENCE_OPTIONS = [
  { id: 'online', label: 'Online', color: '#2fb867', dot: 'online',
    desc: 'Available — you get all notifications', notify: 'all' },
  { id: 'away', label: 'Away', color: '#e3a91f', dot: 'idle',
    desc: 'Idle — only mentions & direct messages', notify: 'mentions' },
  { id: 'dnd', label: 'Do Not Disturb', color: '#e0484d', dot: 'dnd',
    desc: 'No notifications at all', notify: 'none' },
  { id: 'in_call', label: 'In a call', color: '#9b6ef5', dot: 'dnd',
    desc: 'Busy — only an urgent meeting alert', notify: 'urgent' },
  { id: 'invisible', label: 'Invisible', color: '#8a8a93', dot: 'offline',
    desc: 'Appear offline — notifications still follow your settings', notify: 'all' },
];

const BY_ID = Object.fromEntries(PRESENCE_OPTIONS.map((o) => [o.id, o]));

export function getPresence() {
  if (typeof window === 'undefined') return 'online';
  try {
    const v = localStorage.getItem(KEY) || 'online';
    // migrate the old 'idle'/'offline' ids → the new vocabulary
    if (v === 'idle') return 'away';
    if (v === 'offline') return 'invisible';
    return BY_ID[v] ? v : 'online';
  } catch { return 'online'; }
}

export function presenceMeta(id) { return BY_ID[id] || BY_ID.online; }

// the dot/broadcast state others see (the realtime layer knows online|idle|dnd|offline)
export function coarsePresence(id) { return (BY_ID[id] || BY_ID.online).dot; }

// the notification policy for the current (or given) status
export function notifyPolicy(id) { return (BY_ID[id || getPresence()] || BY_ID.online).notify; }

export function setPresence(status) {
  if (typeof window === 'undefined') return;
  const id = BY_ID[status] ? status : 'online';
  try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('atmos-presence-change', { detail: id }));
}

export function onPresence(cb) {
  if (typeof window === 'undefined') return () => {};
  const h = (e) => cb((e && e.detail) || getPresence());
  window.addEventListener('atmos-presence-change', h);
  return () => window.removeEventListener('atmos-presence-change', h);
}
