// Cookie-credentials shim (imported once, for side effect).
//
// Auth uses an httpOnly session cookie. Cross-origin fetch (the :3000 page → the :8000 API) does
// NOT send cookies unless `credentials:'include'` is set — and the app has ~28 fetch call sites
// across lib/*.js + components. Rather than thread the option through every one (risking any
// delicate SSE option objects), we patch window.fetch ONCE to
// add `credentials:'include'` — but ONLY for requests aimed at the API base, and only when the
// caller didn't already specify credentials. Same-origin Next.js internals and any other host are
// untouched (and adding the flag to them would be harmless anyway, since cookies are only ever
// sent to their matching origin).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

// CANONICAL HOST. The API base and the Google OAuth return redirect (AUTH_APP_URL) are all wired for
// `localhost`. Opening the app on `127.0.0.1` (a DIFFERENT site) makes every API call cross-site, so
// the SameSite session cookie is never sent and auth silently breaks — you appear logged out, or a
// stale cookie from the other host bleeds through. Send the browser to the canonical host so there is
// ONE cookie jar and everything is same-site. Runs once, before any auth call; harmless on localhost
// or a real deployed domain (only rewrites the literal loopback IP, and never loops).
if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
  try {
    const canonical = new URL(window.location.href);
    canonical.hostname = 'localhost';
    window.location.replace(canonical.href);
  } catch { /* ignore */ }
}

function urlOf(input) {
  try {
    if (typeof input === 'string') return input;
    if (input instanceof Request) return input.url;
    if (input instanceof URL) return input.href;
  } catch { /* ignore */ }
  return '';
}

// SECURITY (SEC-036): attach the session cookie ONLY to the API origin, matched by
// EXACT origin — never by string-prefix. A prefix match (url.startsWith(API_BASE))
// is exploitable: e.g. "http://localhost:8000.evil.com" or "http://localhost:80001"
// both start with "http://localhost:8000" yet are DIFFERENT origins, which would
// leak `credentials:'include'` (the auth cookie) to an attacker-controlled host.
// Resolve each request URL against the page origin and compare its `.origin` to the
// allowlisted API origin. Same-origin /api/* (Next.js rewrite/proxy) stays allowed.
const API_ORIGIN = (() => {
  try { return new URL(API_BASE).origin; } catch { return ''; }
})();

function targetsApiOrigin(url) {
  if (!url) return false;
  let resolved;
  try {
    // Base = current page origin so relative URLs ("/api/...") resolve correctly.
    resolved = new URL(url, (typeof window !== 'undefined' && window.location && window.location.href) || undefined);
  } catch {
    return false;
  }
  // Exact-origin allowlist: the configured API origin, or the same origin as the
  // page when the request targets the /api/ path (Next.js proxy / same-host API).
  if (API_ORIGIN && resolved.origin === API_ORIGIN) return true;
  if (typeof window !== 'undefined' && window.location
      && resolved.origin === window.location.origin
      && resolved.pathname.startsWith('/api/')) return true;
  return false;
}

// ── IN-FLIGHT GET DEDUPE ──────────────────────────────────────────────────────────────────────
// The app fires the SAME GET several times on a single page load. Two causes, both real:
//   1. `reactStrictMode: true` (next.config.mjs) double-mounts every component in DEV, so every
//      useEffect fetch runs TWICE.
//   2. There is no shared data cache (no SWR / react-query), so each component fetches for itself —
//      8+ components independently request /api/initiatives, ProductsPage + others request
//      /api/products, and so on.
// Observed on one page load: /api/initiatives ×4, /api/products ×3,
// /api/presence ×4 — ~2.7x more requests than the UI actually needs. Every duplicate costs a full
// server round-trip (auth resolve + queries), so they crowd out the requests that matter.
//
// This is the standard fix (it is what SWR's `dedupingInterval` does): identical concurrent GETs
// share ONE network request. Second and later callers get a `.clone()` of the same Response, so each
// still reads its own body exactly once. Deliberately narrow:
//   • GET only — never dedupe a POST/PUT/DELETE (they are not idempotent).
//   • API origin only, and only requests with no custom init (no signal/headers/body) — an SSE
//     stream, an AbortController turn, or an auth'd one-off must never be shared.
//   • The entry is dropped the moment the request settles: this collapses a BURST, it is not a
//     cache — a later fetch of the same URL still hits the server and sees fresh data.
//
// ── READ-AFTER-WRITE CORRECTNESS (the bug this dedupe originally introduced) ────────────────────
// Sharing an in-flight GET is only sound while nothing has CHANGED on the server. The app's whole
// mutate-then-refetch idiom is `await api.doThing(); load();` — and if a GET issued BEFORE the
// mutation is still in flight, the refetch would join it and receive the PRE-MUTATION body. The UI
// then renders stale data and the write looks like it silently failed.
// This was not theoretical: GET /api/act/{iid} measured ~5.0s (see act/workflow_resolve.py), and the
// Act board polls it every 8s — so a poll was in flight ~62% of the time, and a drag-drop / stage
// change had a ~62% chance of being answered with the state from BEFORE the move. That is exactly
// the reported "the stage doesn't change", "drag and drop does nothing", and "it only updates when I
// edit some other field" (a later refetch happened to land in the gap).
// FIX: a monotonic MUTATION EPOCH, bumped when a non-GET starts AND when it settles, is part of the
// dedupe key. A GET issued after any mutation therefore can never share an older request. Two GETs
// with no mutation between them still collapse, which is the whole point of the dedupe.
const _inflight = new Map();
let _epoch = 0;

function _isMutation(input, init) {
  const method = ((init && init.method) || (input instanceof Request ? input.method : 'GET') || 'GET').toUpperCase();
  return method !== 'GET' && method !== 'HEAD';
}

function _dedupeKey(input, init) {
  if (init && (init.signal || init.body || init.headers || init.cache)) return null;
  const method = ((init && init.method) || 'GET').toUpperCase();
  if (method !== 'GET') return null;
  if (input instanceof Request) return null;           // opaque; don't touch
  const url = urlOf(input);
  return targetsApiOrigin(url) ? `${_epoch} ${url}` : null;
}

if (typeof window !== 'undefined' && !window.__atmosFetchPatched) {
  window.__atmosFetchPatched = true;
  const orig = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = urlOf(input);
    const targetsApi = targetsApiOrigin(url);
    if (targetsApi && (!init || init.credentials === undefined)) {
      init = { ...(init || {}), credentials: 'include' };
    }
    // A write invalidates every in-flight read: bump the epoch now (so a GET fired while the write is
    // still open cannot join a pre-write request) and again when it settles (so the post-write refetch
    // cannot join a read that started mid-write and missed the commit).
    if (targetsApi && _isMutation(input, init)) {
      _epoch += 1;
      const done = () => { _epoch += 1; };
      return orig(input, init).then(
        (r) => { done(); return r; },
        (e) => { done(); throw e; },
      );
    }
    const key = _dedupeKey(input, init);
    if (!key) return orig(input, init);
    const hit = _inflight.get(key);
    if (hit) return hit.then((r) => r.clone());        // share the in-flight request
    const p = orig(input, init).finally(() => _inflight.delete(key));
    _inflight.set(key, p);
    return p.then((r) => r.clone());                   // the first caller gets a clone too, so the
                                                       // cached promise's body stays unread/reusable
  };
}
