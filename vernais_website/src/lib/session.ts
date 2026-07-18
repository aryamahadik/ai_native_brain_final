import { useEffect, useState } from 'react';

// Reads the PRODUCT session cross-origin (all localhost = same-site, so the HttpOnly session cookie is
// sent). One shared fetch + a tiny subscription store so the nav (on every page) and the sign-in page
// don't each hit /api/auth/me, and a logout updates both instantly. It also RE-CHECKS whenever the user
// returns to the page (browser back / bfcache restore, tab focus, visibility) so the nav never shows a
// stale session after signing in or out on the product.
const API_BASE = import.meta.env.VITE_API_BASE ?? 'http://localhost:8000';
export const PRODUCT_URL = import.meta.env.VITE_PRODUCT_URL ?? 'http://localhost:3000/';

export type SessionUser = {
  email: string;
  name: string;
  avatar: string | null;
  code_verified: boolean;
};
// anon → not signed in · pending → signed in but NOT activated · verified → signed in AND activated
export type SessionState = 'loading' | 'anon' | 'pending' | 'verified';

type Snapshot = { state: SessionState; user: SessionUser | null };

let _snap: Snapshot = { state: 'loading', user: null };
let _inflight: Promise<void> | null = null;
let _lastFetch = 0;
let _listening = false;
const _subs = new Set<() => void>();

function _emit() {
  _subs.forEach((cb) => cb());
}

function _refresh(): Promise<void> {
  if (_inflight) return _inflight;
  _lastFetch = Date.now();
  // NOTE: the current snapshot is kept while this runs (we do NOT flip back to 'loading' on a re-check),
  // so a focus/return refetch never flashes a placeholder — it only updates if the session changed.
  // /me/public returns ONLY {email,name,avatar,code_verified} — the marketing site must never receive
  // the full session payload (invite codes, admin identity, IAM, billing) cross-origin.
  _inflight = fetch(`${API_BASE}/api/auth/me/public`, { credentials: 'include', cache: 'no-store' })
    .then(async (r) => {
      if (!r.ok) {
        _snap = { state: 'anon', user: null };
        return;
      }
      const data = await r.json().catch(() => null);
      const u = data && data.user;
      if (!u) {
        _snap = { state: 'anon', user: null };
        return;
      }
      const user: SessionUser = {
        email: u.email || '',
        name: u.name || '',
        avatar: u.avatar || null,
        code_verified: !!u.code_verified,
      };
      _snap = { state: user.code_verified ? 'verified' : 'pending', user };
    })
    .catch(() => {
      _snap = { state: 'anon', user: null };
    })
    .finally(() => {
      _inflight = null;
      _emit();
    });
  return _inflight;
}

// Re-check when the user RETURNS to the page: they may have just signed in / out on the product in this
// tab (a full navigation away and back), a back/forward-cache restore (browser Back), or another tab.
// Throttled so rapid focus events don't hammer /me.
function _recheck() {
  if (_inflight) return;
  if (Date.now() - _lastFetch < 1500) return;
  _refresh();
}
function _attachReturnListeners() {
  if (_listening || typeof window === 'undefined') return;
  _listening = true;
  window.addEventListener('pageshow', (e) => {
    // persisted === true → the page was restored from the bfcache (module state is frozen/stale).
    if ((e as PageTransitionEvent).persisted) _recheck();
  });
  window.addEventListener('focus', _recheck);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') _recheck();
  });
}

/** End the product session from the website too. Clears the shared snapshot and notifies subscribers. */
export async function logout(): Promise<void> {
  try {
    await fetch(`${API_BASE}/api/auth/logout`, { method: 'POST', credentials: 'include' });
  } catch {
    /* clear locally regardless */
  }
  _snap = { state: 'anon', user: null };
  _lastFetch = Date.now(); // suppress an immediate focus-refetch racing the just-cleared cookie
  _emit();
}

/** Subscribe a component to the shared product-session snapshot (kicks off one fetch on first use, and
 *  wires the return-to-page re-check listeners once). */
export function useSession(): Snapshot & { logout: typeof logout; productUrl: string } {
  const [, force] = useState(0);
  useEffect(() => {
    const cb = () => force((n) => n + 1);
    _subs.add(cb);
    _attachReturnListeners();
    if (_snap.state === 'loading' && !_inflight) _refresh();
    return () => {
      _subs.delete(cb);
    };
  }, []);
  return { ..._snap, logout, productUrl: PRODUCT_URL };
}
