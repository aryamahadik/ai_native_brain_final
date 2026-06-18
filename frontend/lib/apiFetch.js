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

if (typeof window !== 'undefined' && !window.__atmosFetchPatched) {
  window.__atmosFetchPatched = true;
  const orig = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = urlOf(input);
    const targetsApi = url.startsWith(API_BASE) || url.startsWith('/api/');
    if (targetsApi && (!init || init.credentials === undefined)) {
      init = { ...(init || {}), credentials: 'include' };
    }
    return orig(input, init);
  };
}
