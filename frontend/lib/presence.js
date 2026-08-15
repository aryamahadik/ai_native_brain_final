// User presence / status — account-level, shared across the whole app.
//
//  • The CURRENT user picks a status (online / away / dnd / in-a-call / invisible) + an optional
//    CUSTOM status (text + emoji) from the MasterPanel avatar. It's stored locally (instant UI),
//    synced to the backend, and heartbeated so others can tell you're actually online.
//  • Every avatar in the app shows the user's status dot via getUserStatus(id): the current user's
//    own choice, and OTHER users' EFFECTIVE status fetched (lazily + polled) from /api/presence —
//    where "invisible" and a stale heartbeat both collapse to OFFLINE, so invisible = appears offline.
//
// Backward-compatible: getPresence / setPresence / onPresence / coarsePresence / notifyPolicy /
// PRESENCE_OPTIONS keep working (Live chat WS + the notification dispatcher rely on them).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
const KEY = 'atmos_presence';
const CKEY = 'atmos_presence_custom';

// `notify` = the per-status notification policy the dispatcher enforces. `emoji` = the status glyph.
// `color` paints the PICKER swatch, and it must equal the --st-* palette in components/StatusDot.css
// that draws the avatar badge and the .pres--* dots — these were a THIRD, slightly different set
// (#2fb867 vs #23a55a green, #e0484d vs #f23f43 red), so the swatch you picked never quite matched
// the badge it produced. Change one, change both.
export const PRESENCE_OPTIONS = [
  { id: 'online', label: 'Online', color: '#23a55a', dot: 'online', icon: 'check', emoji: '🟢',
    desc: 'Available — you get all notifications', notify: 'all' },
  { id: 'away', label: 'Away', color: '#f0b232', dot: 'idle', icon: 'clock', emoji: '🌙',
    desc: 'Idle — only mentions & direct messages', notify: 'mentions' },
  { id: 'dnd', label: 'Do Not Disturb', color: '#f23f43', dot: 'dnd', icon: 'minus', emoji: '⛔',
    desc: 'No notifications at all', notify: 'none' },
  { id: 'in_call', label: 'In a call', color: '#9b6ef5', dot: 'dnd', icon: 'video', emoji: '📞',
    desc: 'Busy — only an urgent meeting alert', notify: 'urgent' },
  { id: 'invisible', label: 'Invisible', color: '#80848e', dot: 'offline', icon: 'moon', emoji: '👻',
    desc: 'Appear offline to everyone — you still get your notifications', notify: 'all' },
];
const BY_ID = Object.fromEntries(PRESENCE_OPTIONS.map((o) => [o.id, o]));

// Suggest an emoji that matches a typed CUSTOM status (so "out for lunch" auto-picks 🍔). Ordered
// keyword→emoji; returns '' when nothing matches confidently (the caller keeps any hand-picked emoji).
const EMOJI_HINTS = [
  [/lunch|food|eat|meal|hungry|dinner|breakfast/i, '🍔'],
  [/coffee|tea|brew|caffeine/i, '☕'],
  [/break|afk|back soon|brb/i, '⏳'],
  [/meet|call|zoom|standup|stand-up|sync|1:1|huddle/i, '📞'],
  [/sick|ill|unwell|flu|cold|fever/i, '🤒'],
  [/vacation|holiday|ooo|out of office|pto|leave|away|off/i, '🌴'],
  [/home|wfh|remote/i, '🏠'],
  [/focus|deep work|heads?\s?down|do not disturb|busy|concentrat/i, '🎯'],
  [/travel|commut|flight|driving|on the road|train/i, '✈️'],
  [/sleep|bed|nap|tired|resting|zzz/i, '😴'],
  [/gym|workout|exercise|running|fitness/i, '🏋️'],
  [/celebrat|party|birthday|congrats/i, '🎉'],
  [/cod(e|ing)|dev|build|shipping|debug|pairing/i, '💻'],
  [/read|learn|study|research/i, '📚'],
  [/music|listening|playlist/i, '🎧'],
  [/happy|great|good vibes|excited/i, '😄'],
  [/writing|docs|notes/i, '✍️'],
];
export function suggestEmoji(text) {
  if (!text) return '';
  for (const [rx, em] of EMOJI_HINTS) if (rx.test(text)) return em;
  return '';
}

// ── current user's own status (local, instant) ────────────────────────────────
export function getPresence() {
  if (typeof window === 'undefined') return 'online';
  try {
    const v = localStorage.getItem(KEY) || 'online';
    if (v === 'idle') return 'away';
    if (v === 'offline') return 'invisible';
    return BY_ID[v] ? v : 'online';
  } catch { return 'online'; }
}
export function getCustomStatus() {
  if (typeof window === 'undefined') return { text: '', emoji: '' };
  try { return JSON.parse(localStorage.getItem(CKEY) || '{}') || {}; } catch { return {}; }
}
// the coarse dot the realtime (Live chat WS) layer understands: online|idle|dnd|offline
export function coarsePresence(id) { return (BY_ID[id] || BY_ID.online).dot; }
export function notifyPolicy(id) { return (BY_ID[id || getPresence()] || BY_ID.online).notify; }

// ── module state ──────────────────────────────────────────────────────────────
let _myId = null;
const _cache = {};            // { userId: { status, custom_text, custom_emoji } } — OTHER users (effective)
const _wanted = new Set();    // ids queued for the next batch fetch
let _flushTimer = null;
let _hbTimer = null;
let _pollTimer = null;
const _subs = new Set();

function _emit() { for (const cb of [..._subs]) { try { cb(); } catch { /* ignore */ } } }

// Subscribe to ANY presence change (my status, my custom, or another user's cached status updating).
export function subscribePresence(cb) {
  if (typeof cb !== 'function') return () => {};
  _subs.add(cb);
  return () => _subs.delete(cb);
}

// ── set my status ──────────────────────────────────────────────────────────────
function _post(body) {
  if (typeof window === 'undefined') return;
  try {
    fetch(`${API_BASE}/api/presence`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => {});
  } catch { /* ignore */ }
}

export function setPresence(status) {
  if (typeof window === 'undefined') return;
  const id = BY_ID[status] ? status : 'online';
  try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('atmos-presence-change', { detail: id }));   // Live chat WS + notifications
  _post({ status: id });
  _emit();
}

export function setCustomStatus(text, emoji) {
  if (typeof window === 'undefined') return;
  const t = (text || '').slice(0, 120);
  const e = (emoji || '').slice(0, 24);
  try { localStorage.setItem(CKEY, JSON.stringify({ text: t, emoji: e })); } catch { /* ignore */ }
  _post(t || e ? { custom_text: t, custom_emoji: e } : { clear_custom: true });
  window.dispatchEvent(new CustomEvent('atmos-presence-custom', { detail: { text: t, emoji: e } }));
  _emit();
}
export function clearCustomStatus() { setCustomStatus('', ''); }

// the legacy current-user-only subscription (Live chat / notifications)
export function onPresence(cb) {
  if (typeof window === 'undefined') return () => {};
  const h = (e) => cb((e && e.detail) || getPresence());
  window.addEventListener('atmos-presence-change', h);
  return () => window.removeEventListener('atmos-presence-change', h);
}

// ── read any user's status (for avatar dots) ────────────────────────────────────
// Returns 'online'|'away'|'dnd'|'in_call'|'invisible'|'offline', or null while unknown (then lazily
// fetches it and re-emits when it arrives). My OWN id returns my local choice (so I see my invisible).
export function getUserStatus(userId) {
  if (!userId) return null;
  if (_myId && userId === _myId) return getPresence();
  const c = _cache[userId];
  if (c) return c.status || 'offline';
  _want(userId);
  return null;
}
export function getUserCustom(userId) {
  if (_myId && userId === _myId) return getCustomStatus();
  const c = _cache[userId];
  return c ? { text: c.custom_text || '', emoji: c.custom_emoji || '' } : null;
}

function _want(id) {
  if (_cache[id] !== undefined || _wanted.has(id) || id === _myId) return;
  _wanted.add(id);
  if (!_flushTimer) _flushTimer = setTimeout(_flush, 180);
}

async function _flush() {
  _flushTimer = null;
  const ids = [..._wanted]; _wanted.clear();
  if (!ids.length) return;
  await _fetchIds(ids);
}

function _same(a, b) { return !!a && !!b && a.status === b.status && (a.custom_text || '') === (b.custom_text || '') && (a.custom_emoji || '') === (b.custom_emoji || ''); }

async function _fetchIds(ids) {
  if (typeof window === 'undefined' || !ids.length) return;
  let changed = false;
  try {
    const r = await fetch(`${API_BASE}/api/presence?ids=${encodeURIComponent(ids.join(','))}`, { credentials: 'include' });
    const d = await r.json().catch(() => null);
    const p = (d && d.presence) || {};
    for (const id of ids) { const nv = p[id] || { status: 'offline' }; if (!_same(_cache[id], nv)) { _cache[id] = nv; changed = true; } }
  } catch {
    for (const id of ids) if (_cache[id] === undefined) { _cache[id] = { status: 'offline' }; changed = true; }
  }
  if (changed) _emit();   // only re-render avatars when a status ACTUALLY changed
}

// A push update from the Live chat WS (coarse online|idle|dnd|offline). Maps it back to a status, but
// never CLOBBERS a richer poll value with a lossy one (the WS can't carry 'in_call', which coarsens to
// 'dnd' — don't downgrade an in_call cache to dnd), and skips a no-op (avoids a needless re-render storm).
export function applyRealtimeStatus(userId, coarse) {
  if (!userId || userId === _myId) return;
  const map = { online: 'online', idle: 'away', dnd: 'dnd', offline: 'offline' };
  const st = map[coarse] || 'offline';
  const prev = _cache[userId];
  if (prev && prev.status === st) return;                            // unchanged → no emit
  if (st === 'dnd' && prev && prev.status === 'in_call') return;     // keep the richer in_call
  /* `dnd` is the ONE ambiguous coarsening: the WS vocabulary is online|idle|dnd|offline, so an
     in-a-call teammate arrives here as `dnd`. The guard above defends a cache that ALREADY knows
     `in_call` — it cannot defend a COLD one, which is the ordinary case, because the WS ready frame
     lands before the lazy /api/presence batch. Seeding red and waiting for the 40s poll to correct
     it is up to 40 seconds of a visibly wrong status on a real person, so ask for the authoritative
     value now (~180ms). MUST run BEFORE the cache is written: _want() no-ops on a known id. */
  if (st === 'dnd' && prev === undefined) _want(userId);
  _cache[userId] = { ...(prev || {}), status: st };
  _emit();
}

// ── lifecycle: heartbeat + periodic refresh of known statuses ───────────────────
export function initPresence(userId) {
  if (typeof window === 'undefined' || !userId) return;
  if (_myId && _myId !== userId) { _clearCache(); }   // a different account signed in → drop the old peers
  _myId = userId;
  const beat = () => _post({ status: getPresence() });   // re-applies status + refreshes last_active
  // Load MY authoritative status + custom from the backend first (so a new account / another device shows
  // the right thing, not a stale localStorage value from a previous login), THEN heartbeat. Falls back to
  // local on failure. The is_me path returns my real status (incl. invisible).
  fetch(`${API_BASE}/api/presence?ids=${encodeURIComponent(userId)}`, { credentials: 'include' })
    .then((r) => r.json()).then((d) => {
      const mine = d && d.presence && d.presence[userId];
      if (mine && mine.status && BY_ID[mine.status]) {
        try { localStorage.setItem(KEY, mine.status); } catch { /* ignore */ }
        try { localStorage.setItem(CKEY, JSON.stringify({ text: mine.custom_text || '', emoji: mine.custom_emoji || '' })); } catch { /* ignore */ }
        window.dispatchEvent(new CustomEvent('atmos-presence-change', { detail: getPresence() }));
        window.dispatchEvent(new CustomEvent('atmos-presence-custom', { detail: getCustomStatus() }));
        _emit();
      }
    }).catch(() => { /* ignore */ }).finally(() => beat());
  if (_hbTimer) clearInterval(_hbTimer);
  _hbTimer = setInterval(beat, 35000);
  if (_pollTimer) clearInterval(_pollTimer);
  _pollTimer = setInterval(() => {
    const ids = Object.keys(_cache);
    if (ids.length) _fetchIds(ids);   // keep already-shown avatars' statuses live
  }, 40000);
  // (no beforeunload beacon — the 90s heartbeat TTL flips a departed user to offline on its own, without
  //  corrupting their stored status.)
}

function _clearCache() {
  for (const k in _cache) delete _cache[k];
  _wanted.clear();
  if (_flushTimer) { clearTimeout(_flushTimer); _flushTimer = null; }
}

export function stopPresence() {
  if (_hbTimer) { clearInterval(_hbTimer); _hbTimer = null; }
  if (_pollTimer) { clearInterval(_pollTimer); _pollTimer = null; }
  _clearCache();
}
