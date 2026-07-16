/** Integration logo cache + canvas drawing for KG graph nodes.
 *
 *  Marks come from lib/integrationLogos — the ONE bundled source of truth — as local
 *  data URIs, so a brand looks identical here and in the DOM (<BrandLogo>). This module
 *  used to carry its own slug→icon map and fetch api.iconify.design with an /api/favicon
 *  fallback; those two maps drifted, which is why canvas logos looked inconsistent.
 *
 *  BACKGROUNDLESS: nothing is painted behind a mark here. The node's own tile and ring
 *  (kgGraphDraw) are the only shapes; this module used to fill a white disc under every
 *  logo, which is exactly the background that had to go.
 */

import { getLogo, logoDataUri } from '@/lib/integrationLogos';

// Canvas gets no CSS, so a mono mark's currentColor has to be resolved to a literal hex
// before it is rasterised — otherwise it paints near-black on the dark canvas. Only an
// explicit 'light' is light: layout.js sets data-theme in a blocking <head> script and
// the app (and both graph components) default to dark when it is absent.
function canvasTheme() {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

// ONE cache per theme — a mono mark's colour is baked into its data URI, so a single
// shared key would keep serving the previous theme's colour after a switch.
const caches = { light: new Map(), dark: new Map() };

// A source that is not one of the 18 integrations (a scraped "reddit.com", an unknown
// tool). Always-failed so the caller draws its own letter fallback: we never fetch a
// favicon or guess a mark for a brand we do not ship.
const UNKNOWN = { img: null, ready: false, failed: true, listeners: null };

function notifySettled(entry) {
  for (const listener of entry.listeners || []) {
    try { listener(entry); } catch { /* a redraw listener must never break logo loading */ }
  }
  entry.listeners?.clear();
}

function listenForSettlement(entry, onSettled) {
  if (typeof onSettled !== 'function') return;
  if (entry.ready || entry.failed) {
    queueMicrotask(() => onSettled(entry));
    return;
  }
  entry.listeners.add(onSettled);
}

function entryFor(key, theme) {
  const cache = caches[theme];
  const cached = cache.get(key);
  if (cached) return cached;
  const logo = getLogo(key);
  if (!logo) { cache.set(key, UNKNOWN); return UNKNOWN; }
  const entry = { img: null, ready: false, failed: false, scale: logo.scale || 1, listeners: new Set() };
  cache.set(key, entry);
  const img = new Image();
  entry.img = img;
  img.onload = () => { entry.ready = true; notifySettled(entry); };
  img.onerror = () => { entry.failed = true; notifySettled(entry); };
  img.src = logoDataUri(logo.slug, theme);   // local data URI — no network, never taints the canvas
  return entry;
}

// `onSettled` is optional. Canvas graphs use it to repaint once a mark has decoded;
// without that repaint they can remain stuck on their initial-letter fallback.
export function preloadLogo(slug, name, onSettled) {
  const key = slug || name || '';
  if (!key || typeof window === 'undefined') return undefined;
  const theme = canvasTheme();
  const entry = entryFor(key, theme);
  listenForSettlement(entry, onSettled);
  // Warm the OTHER theme now. Both graphs repaint off a data-theme MutationObserver, which
  // is a single frame — a mark that only started decoding at flip time would miss it and sit
  // on its letter fallback until the next pan. Settling is reported for both so a flip that
  // lands mid-decode still repaints.
  if (entry !== UNKNOWN) listenForSettlement(entryFor(key, theme === 'dark' ? 'light' : 'dark'), onSettled);
  return entry;
}

/** Draw an integration mark centred at (x,y), contained in a circle of radius r. */
export function drawLogoInCircle(ctx, x, y, r, slug, name) {
  const entry = preloadLogo(slug, name);
  if (!entry?.ready || entry.failed) return false;
  const img = entry.img;
  // CONTAIN, aspect-preserved: mapping the LONGEST side to the box is what stops a wide mark
  // (posthog 1.8:1) or a tall one (figma 0.67:1) overflowing its node. `scale` is the measured
  // optical normalisation — shrink-only, applied exactly as <BrandLogo> applies it in the DOM,
  // so the same brand carries the same weight on canvas as it does in the UI.
  const box = r * 1.4 * entry.scale;
  const iw = img.naturalWidth || 64;
  const ih = img.naturalHeight || 64;
  const s = box / Math.max(iw, ih);
  const w = iw * s;
  const h = ih * s;
  ctx.drawImage(img, x - w / 2, y - h / 2, w, h);
  return true;
}
