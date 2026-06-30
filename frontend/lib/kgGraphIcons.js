/** Per-type vector glyphs for the validation-graph nodes.
 *
 *  Every node in the KG carries a meaningful, recognizable mark — not a bare letter:
 *  source-bearing signals draw their integration BRAND logo (kgGraphLogos), while
 *  entities, topics and sourceless signals draw a tinted Tabler glyph from here, so
 *  "feature" reads as ✦ sparkles, "bug" as a bug, "version" as a tag, etc. Glyphs are
 *  served pre-coloured by Iconify (`?color=`) and cached as canvas-ready <img>s, exactly
 *  like the brand logos — same architecture, same crossOrigin, same draw-in-circle.
 */

import { mixHex } from '@/lib/kgGraphPalette';

// entity_type / node_type → Tabler slug. All verified to resolve on api.iconify.design.
export const TYPE_GLYPH = {
  // ── entities (kg_nodes.entity_type) ──
  person: 'tabler:user',
  customer: 'tabler:user-heart',
  company: 'tabler:building',
  product: 'tabler:package',
  feature: 'tabler:sparkles',        // a feature = something new & shiny
  service: 'tabler:server-2',
  version: 'tabler:tag',
  bug: 'tabler:bug',
  incident: 'tabler:alert-triangle',
  metric: 'tabler:chart-line',
  event: 'tabler:bolt',              // an analytics event = a fired bolt
  file: 'tabler:file-text',
  commit: 'tabler:git-commit',
  // ── extended vocab (build-spec §13b) so every typed thing has a mark ──
  work_item: 'tabler:checkbox',
  money: 'tabler:coin',
  datetime: 'tabler:clock',
  location: 'tabler:map-pin',
  channel: 'tabler:hash',
  status: 'tabler:circle-check',
  // ── node-type level ──
  topic: 'tabler:category',
  umbrella: 'tabler:stack-2',
};

export const SIGNAL_GLYPH = 'tabler:antenna-bars-5';   // a sourceless signal
export const ENTITY_FALLBACK_GLYPH = 'tabler:circle-dot';

/** Resolve a graph node to its glyph slug (integration nodes draw a brand logo elsewhere). */
export function glyphSlugFor(n) {
  if (!n) return ENTITY_FALLBACK_GLYPH;
  const nt = n.node_type;
  if (nt === 'topic' || nt === 'umbrella') return TYPE_GLYPH[nt];
  if (nt === 'entity') return TYPE_GLYPH[n.entity_type] || ENTITY_FALLBACK_GLYPH;
  // signal: a real integration draws its brand logo; only sourceless signals reach here
  if (n.pmType && TYPE_GLYPH[n.pmType]) return TYPE_GLYPH[n.pmType];
  return SIGNAL_GLYPH;
}

/** Shared URL builder — one source of truth for canvas Images AND inline <img> legends. */
export function glyphUrl(slug, color, px = 64) {
  const c = encodeURIComponent(color || '#8a8680');
  return `https://api.iconify.design/${slug}.svg?color=${c}&width=${px}&height=${px}`;
}

/** On a LIGHT tile the solid ring colour washes out (glyph & tile share the hue) → darken the glyph
 *  toward black so the type icon clears the WCAG 1.4.11 3:1 non-text floor. Dark tiles keep the vivid
 *  ring colour (already high-contrast). `light` = the node sits on a light tile. */
export function glyphTint(color, light) {
  if (light && color && color.charAt(0) === '#') return mixHex(color, '#000000', 0.34);
  return color || '#8a8680';
}

// canvas image cache, keyed by slug|color (entity colours are stable, so this stays tiny)
const gcache = new Map();

export function preloadGlyph(slug, color) {
  if (!slug || typeof window === 'undefined') return null;
  const key = `${slug}|${color}`;
  if (gcache.has(key)) return gcache.get(key);
  const entry = { img: null, ready: false, failed: false };
  gcache.set(key, entry);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  entry.img = img;
  img.onload = () => { entry.ready = true; };
  img.onerror = () => { entry.failed = true; };
  img.src = glyphUrl(slug, color);
  return entry;
}

/** Draw a tinted glyph centred in a circle of radius r (contain, aspect-preserved). */
export function drawGlyphInCircle(ctx, x, y, r, slug, color) {
  const entry = preloadGlyph(slug, color);
  if (!entry?.ready || entry.failed) return false;
  const img = entry.img;
  const box = r * 1.5;                                  // glyph ≈ 75% of the disc diameter
  const iw = img.naturalWidth || 64;
  const ih = img.naturalHeight || 64;
  const s = box / Math.max(iw, ih);
  const w = iw * s;
  const h = ih * s;
  ctx.drawImage(img, x - w / 2, y - h / 2, w, h);
  return true;
}
