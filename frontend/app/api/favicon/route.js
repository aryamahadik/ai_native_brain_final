// Same-origin favicon relay for canvas-rendered KG source marks.
//
// Google serves its favicon images without Access-Control-Allow-Origin. That is fine
// for a normal <img>, but a canvas cannot draw those pixels when `crossOrigin` is set.
// Keeping the fetch server-side makes each scraped website logo safe to render in a
// canvas while the fixed upstream URL + hostname validation prevent this route from
// becoming an arbitrary URL proxy.

export const runtime = 'nodejs';
export const revalidate = 86400;

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOSTNAME = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`, 'i');
const MAX_IMAGE_BYTES = 256 * 1024;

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

export async function GET(request) {
  const domain = safeDomain(new URL(request.url).searchParams.get('domain'));
  if (!domain) return new Response(null, { status: 400 });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const upstream = await fetch(
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`,
      { redirect: 'follow', signal: controller.signal, next: { revalidate: 86400 } },
    );
    const contentType = (upstream.headers.get('content-type') || '').split(';')[0].toLowerCase();
    if (!upstream.ok || !contentType.startsWith('image/')) return new Response(null, { status: 404 });
    const image = await upstream.arrayBuffer();
    if (!image.byteLength || image.byteLength > MAX_IMAGE_BYTES) return new Response(null, { status: 404 });
    return new Response(image, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400',
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  } finally {
    clearTimeout(timer);
  }
}
