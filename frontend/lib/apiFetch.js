// Cookie-credentials shim (imported once, for side effect).
//
// Auth uses an httpOnly session cookie. Cross-origin fetch (the :3000 page → the :8000 API) does
// NOT send cookies unless `credentials:'include'` is set — and the app has ~28 fetch call sites
// across lib/*.js + components. Rather than thread the option through every one (risking the
// delicate SSE option objects in chatComplete/investigateStream), we patch window.fetch ONCE to
// add `credentials:'include'` — but ONLY for requests aimed at the API base, and only when the
// caller didn't already specify credentials. Same-origin Next.js internals and any other host are
// untouched (and adding the flag to them would be harmless anyway, since cookies are only ever
// sent to their matching origin).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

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

if (typeof window !== 'undefined' && !window.__atmosFetchPatched) {
  window.__atmosFetchPatched = true;
  const orig = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = urlOf(input);
    const targetsApi = targetsApiOrigin(url);
    if (targetsApi && (!init || init.credentials === undefined)) {
      init = { ...(init || {}), credentials: 'include' };
    }
    return orig(input, init);
  };
}
