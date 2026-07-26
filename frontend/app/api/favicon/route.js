// Same-origin website-logo relay (chat source marks + canvas-rendered KG source marks).
//
// Google serves its favicon images without Access-Control-Allow-Origin. That is fine
// for a normal <img>, but a canvas cannot draw those pixels when `crossOrigin` is set.
// Keeping the fetch server-side makes each scraped website logo safe to render in a
// canvas while the fixed upstream list + hostname validation prevent this route from
// becoming an arbitrary URL proxy.
//
// ⚠️ PRODUCTION ROUTING: this is a NEXT route. `deploy/Caddyfile` must keep its
// `handle /api/favicon*` carve-out or `/api/*` hands it to FastAPI, which 404s and every
// source mark degrades to a letter-tile placeholder. server.py mirrors this route as a
// fallback for a backend-only deploy.
//
// PROVIDER LADDER (2026-07-26): one provider was not enough — measured live, the three
// disagree PER DOMAIN (Google has no icon for some blogspot/forum hosts that DuckDuckGo
// serves fine, and vice versa), and a miss is what renders the placeholder the user sees.
// First image wins; only when ALL of them miss do we 404, which is the contract the
// client's `onError` fallback depends on.

export const runtime = 'nodejs';
export const revalidate = 86400;

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOSTNAME = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`, 'i');
const MAX_IMAGE_BYTES = 256 * 1024;
const PER_PROVIDER_TIMEOUT_MS = 4000;

// Ordered best-hit-rate-first. The third hits the site itself, so `safeDomain` below (which
// already rejects IPs / localhost / private-looking hosts) is the SSRF guard for that hop.
const PROVIDERS = [
  (d) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=64`,
  (d) => `https://icons.duckduckgo.com/ip3/${encodeURIComponent(d)}.ico`,
  (d) => `https://${d}/favicon.ico`,
];

function safeDomain(value) {
  let raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  try {
    raw = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname;
  } catch {
    return null;
  }
  const host = raw.replace(/^www\./, '');
  // Do not ask the upstream service for an IP address, localhost, or a private-looking host.
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || !HOSTNAME.test(host)) return null;
  return host;
}

/** One provider attempt. Returns a Response on a real image, else null (never throws). */
async function tryProvider(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PER_PROVIDER_TIMEOUT_MS);
  try {
    const upstream = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      next: { revalidate: 86400 },
    });
    const contentType = (upstream.headers.get('content-type') || '').split(';')[0].toLowerCase();
    // `upstream.ok` is load-bearing: DuckDuckGo answers 404 with a GENERIC GLOBE png body, so a
    // content-type check alone would happily serve a placeholder as if it were the real logo.
    if (!upstream.ok || !contentType.startsWith('image/')) return null;
    const image = await upstream.arrayBuffer();
    if (!image.byteLength || image.byteLength > MAX_IMAGE_BYTES) return null;
    return new Response(image, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400',
      },
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request) {
  const domain = safeDomain(new URL(request.url).searchParams.get('domain'));
  if (!domain) return new Response(null, { status: 400 });

  for (const build of PROVIDERS) {
    const hit = await tryProvider(build(domain));
    if (hit) return hit;
  }
  // Every provider missed — a body-less 404 so the client's letter-tile fallback is deterministic.
  return new Response(null, { status: 404 });
}
