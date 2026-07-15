import { nodeRingColor, displayLabel, mixHex } from '@/lib/kgGraphPalette';
import { drawLogoInCircle, preloadLogo } from '@/lib/kgGraphLogos';
import { glyphSlugFor, drawGlyphInCircle, preloadGlyph, glyphTint } from '@/lib/kgGraphIcons';

export function kgNodeRadius(n) {
  const deg = Math.min(n.degree || n.source_count || n.pmConns || 1, 64);
  return 2.6 + Math.sqrt(deg) * 0.72;
}

// ── label de-clutter: a per-frame COLLISION GRID so labels never overlap ───────────────────────
// react-force-graph draws nodes in array order, so DataGraphView sorts nodes by degree DESC → HUBS
// draw first and claim label space first; lower-degree labels are dropped where they'd overlap. The
// grid is reset every frame via resetLabelFrame() (wired to ForceGraph's onRenderFramePre). This is the
// root fix for the "unreadable mess when zoomed in" — before, EVERY node drew its label past scale 3.2.
let _frameLabels = [];
export function resetLabelFrame() { _frameLabels = []; }
function _labelFits(box) {
  for (let i = 0; i < _frameLabels.length; i++) {
    const o = _frameLabels[i];
    if (box.x1 < o.x2 && box.x2 > o.x1 && box.y1 < o.y2 && box.y2 > o.y1) return false;
  }
  return true;
}

/** Premium node glyph — soft fill, thin ring, integration logo or letter; collision-gated label. */
// Below this many SCREEN pixels of node radius, the logo/glyph is sub-pixel mush and the 3px drop shadow
// is invisible — so drawing them is pure cost. Measured context: at zoom-to-fit on the real 4.8k-node KG
// the scale is ~0.17, i.e. a 4.1px node renders at ~0.7 SCREEN px — every one of those 4,851 shadow+image
// draws was landing under a single pixel. See LOD_PX below.
const LOD_PX = 4;

/**
 * @param {object} opts.labels  draw the text label (already de-cluttered by the caller)
 */
export function drawKgNode(n, ctx, globalScale, theme, neighbors, { labels = false } = {}) {
  const dim = neighbors && !neighbors.has(n.id);
  ctx.globalAlpha = dim ? 0.22 : 1;

  const r = kgNodeRadius(n);
  const ring = nodeRingColor(n);
  const scale = Math.max(globalScale, 0.35);

  // ── LEVEL OF DETAIL — the zoomed-out fast path (the smoothness fix) ──────────────────────────
  // The full node below costs ~15 canvas ops: save/restore, a shadowBlur (one of the most expensive
  // things in canvas2d), two arcs, a stroke, an image blit, sometimes a re-stroke. Times ~4,851 nodes,
  // EVERY frame, on every pan and zoom. At overview zoom none of that detail is even resolvable, so
  // draw ONE filled dot in the node's own type/brand colour instead. It is both far cheaper AND more
  // readable: the overview reads as coloured clusters, and the logos fade in as you zoom in — the
  // Google-Maps LOD contract. `r * globalScale` is the node's real on-screen radius, so this keys on
  // what the user can actually SEE, independent of graph size.
  if (r * globalScale < LOD_PX) {
    ctx.beginPath();
    ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.globalAlpha = 1;
    return;
  }
  // Prefer the originating website for scraped signals. `source_url` is retained as
  // a compatibility fallback for older records that predate `source_domain`.
  const brandKey = n.source_domain || n.source_url || n.integration;
  const isBrand = !!brandKey;                   // integration signal or scraped source → brand favicon
  const isHexRing = ring.charAt(0) === '#';     // entity/topic colours are hex; integration hsl() is not

  ctx.save();
  ctx.shadowColor = dim ? 'transparent' : 'rgba(0,0,0,0.08)';
  ctx.shadowBlur = 3 / scale;
  ctx.shadowOffsetY = 0.8 / scale;

  // soft TINTED tile per type (entities/topics) — gives every node a subtle hue of its kind;
  // brand signals keep the neutral fill (the logo paints its own white tile on top).
  const baseFill = (!isBrand && isHexRing)
    ? mixHex(theme.nodeFill || '#ffffff', ring, 0.16)
    : (theme.nodeFill || '#fff');
  ctx.beginPath();
  ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
  ctx.fillStyle = baseFill;
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.beginPath();
  ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
  ctx.strokeStyle = ring;
  ctx.lineWidth = 1.25 / scale;
  ctx.stroke();

  // GLYPH: integration → brand logo; everything else → its tinted type icon (feature ✦, bug, tag…).
  // Glyph colour darkens on a LIGHT tile so the icon clears 3:1 contrast (the tile/ring stay vivid).
  const glyphSlug = isBrand ? null : glyphSlugFor(n);
  const glyphColor = isHexRing ? glyphTint(ring, theme.isLight) : ring;
  if (isBrand) preloadLogo(brandKey, brandKey);
  else preloadGlyph(glyphSlug, glyphColor);

  const logoR = r * 0.82;
  const drew = isBrand
    ? drawLogoInCircle(ctx, n.x, n.y, logoR, brandKey, brandKey)
    : drawGlyphInCircle(ctx, n.x, n.y, logoR, glyphSlug, glyphColor);

  // re-stroke the ring on TOP so the coloured type-ring stays crisp over the (white) brand tile
  if (drew && isBrand) {
    ctx.beginPath();
    ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
    ctx.strokeStyle = ring;
    ctx.lineWidth = 1.25 / scale;
    ctx.stroke();
  }

  // graceful fallback while a glyph/logo is still loading — a tinted initial, never a blank node.
  // only accept a label-derived char when it's an actual letter/number (an emoji-only Notion title
  // would otherwise slice to a lone surrogate → a tofu box), else fall through to the type initial.
  if (!drew) {
    const lbl = displayLabel(n.label, 1);
    const ch = lbl && /[\p{L}\p{N}]/u.test(lbl) ? lbl[0] : '';
    const letter = (ch || (n.entity_type || n.node_type || '?')[0] || '?').toUpperCase();
    ctx.fillStyle = (!isBrand && isHexRing) ? glyphColor : (theme.labelMuted || theme.label);
    ctx.globalAlpha = dim ? 0.22 : 0.9;
    ctx.font = `600 ${Math.max(7.5, logoR * 0.95) / scale}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(letter, n.x, n.y);
    ctx.globalAlpha = dim ? 0.22 : 1;
  }

  // LABEL — only if it CLEARS every already-drawn label this frame (hubs win, drawn first)
  if (labels) {
    const text = displayLabel(n.label, 22);
    if (text) {
      const size = Math.max(7, 9 / scale);
      ctx.font = `400 ${size}px ui-sans-serif, system-ui, sans-serif`;
      const tw = ctx.measureText(text).width;
      const pad = 2 / scale;
      const lx = n.x;
      const ly = n.y + r + 3 / scale;
      const box = { x1: lx - tw / 2 - pad, y1: ly - pad, x2: lx + tw / 2 + pad, y2: ly + size + pad };
      if (_labelFits(box)) {
        _frameLabels.push(box);
        ctx.globalAlpha = dim ? 0.4 : 0.92;
        // legibility halo so text reads over edges / dense areas, then the label
        ctx.lineWidth = 2.4 / scale;
        ctx.strokeStyle = theme.canvas || 'rgba(0,0,0,0.6)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.strokeText(text, lx, ly);
        ctx.fillStyle = theme.label;
        ctx.fillText(text, lx, ly);
      }
    }
  }

  ctx.restore();
  ctx.globalAlpha = 1;
}

export function shouldDrawKgLabel(n, globalScale, neighbors, focusId) {
  if (focusId) return neighbors?.has(n.id);   // focus mode: only the selected node's neighbours
  // PROGRESSIVE DISCLOSURE: only hubs label when zoomed out; more reveal as you zoom in. The per-frame
  // collision grid (above) then drops any that would still overlap — so labels stay readable at any zoom.
  const deg = n.degree || n.source_count || 1;
  if (globalScale < 1.6) return false;        // overview: a clean constellation, no labels
  if (globalScale < 2.6) return deg >= 16;    // top hubs
  if (globalScale < 4.5) return deg >= 7;
  if (globalScale < 7) return deg >= 3;
  return true;                                // very zoomed: all candidates (collision grid keeps it clean)
}
