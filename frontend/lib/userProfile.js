// Global "click an avatar → open that user's profile card" + "Send message → DM" plumbing.
//
// Any avatar anywhere in the app can open a profile card without threading props through every
// component: it dispatches a window event that a single <ProfileCardHost> (mounted in page.js)
// listens for. The card shows the snapshot passed in immediately, then enriches it (role, joined
// date, title, bio) from a cached /api/team lookup. "Send message" reuses the existing live-chat
// deep-link (`atmos-open-livechat`) with a userId so the DM is opened/created idempotently.

import teamApi from '@/lib/teamApi';

// ── open a profile card ───────────────────────────────────────────────────────
// `user` may be a full snapshot ({id,name,email,avatar,...}) or just an id string. id is required.
export function openUserProfile(user) {
  if (typeof window === 'undefined') return;
  const u = typeof user === 'string' ? { id: user } : (user || {});
  if (!u.id) return;
  window.dispatchEvent(new CustomEvent('atmos-open-profile', { detail: { user: u } }));
}

// Open (creating if needed) a 1:1 DM with a workspace member → jumps to Live chat.
export function openDMWith(userId) {
  if (typeof window === 'undefined' || !userId) return;
  window.dispatchEvent(new CustomEvent('atmos-open-livechat', { detail: { userId } }));
}

// Open the Settings → Profile pane (used for "edit your own profile" from the card).
export function openOwnProfileSettings() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('atmos-open-settings', { detail: { category: 'profile' } }));
}

// ── member enrichment (cached /api/team) ──────────────────────────────────────
let _byId = null;       // { [user_id]: member }
let _at = 0;
let _inflight = null;
let _epoch = 0;         // bumped on resetMemberCache() so an in-flight load from the OLD workspace is discarded

async function _load() {
  if (_inflight) return _inflight;
  const epoch = _epoch;
  _inflight = teamApi.get()
    .then((d) => {
      const map = {};
      for (const m of (d && d.members) || []) if (m && m.user_id) map[m.user_id] = m;
      if (epoch === _epoch) { _byId = map; _at = Date.now(); }   // discard if the workspace switched mid-load
      return _byId || map;
    })
    .catch(() => _byId || {})   // keep any stale map on failure
    .finally(() => { _inflight = null; });
  return _inflight;
}

// Resolve a member's full record by id (from cache; refreshes if stale/missing). `force` bypasses the
// TTL — used when opening a profile card so it always shows the CURRENT avatar/role (another user may
// have just changed their avatar; the 60s cache would otherwise serve the old one). Returns null on miss.
export async function getMember(id, { force = false } = {}) {
  if (!id) return null;
  try {
    if (force || !_byId || Date.now() - _at > 60000) await _load();
    if (_byId && _byId[id]) return _byId[id];
    // not in the (possibly stale) cache → one fresh pull before giving up
    if (Date.now() - _at > 2000) { await _load(); return (_byId && _byId[id]) || null; }
    return null;
  } catch { return null; }
}

// Drop the cache (e.g. after switching workspaces) so the next lookup re-fetches. Bumping _epoch makes
// any in-flight _load() from the previous workspace discard its result instead of repopulating the cache.
export function resetMemberCache() { _byId = null; _at = 0; _epoch += 1; }
