import { nodeRingColor, displayLabel } from '@/lib/kgGraphPalette';
import { drawLogoInCircle, preloadLogo } from '@/lib/kgGraphLogos';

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
export function drawKgNode(n, ctx, globalScale, theme, neighbors, { labels = false } = {}) {
  const dim = neighbors && !neighbors.has(n.id);
  ctx.globalAlpha = dim ? 0.22 : 1;

  const r = kgNodeRadius(n);
  const ring = nodeRingColor(n);
  const scale = Math.max(globalScale, 0.35);

  ctx.save();
  ctx.shadowColor = dim ? 'transparent' : 'rgba(0,0,0,0.08)';
  ctx.shadowBlur = 3 / scale;
  ctx.shadowOffsetY = 0.8 / scale;

  ctx.beginPath();
  ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
  ctx.fillStyle = theme.nodeFill || '#fff';
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.beginPath();
  ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
  ctx.strokeStyle = ring;
  ctx.lineWidth = 1.25 / scale;
  ctx.stroke();

  if (n.integration) preloadLogo(n.integration, n.integration);
  const logoR = r * 0.82;
  const drew = n.integration
    ? drawLogoInCircle(ctx, n.x, n.y, logoR, n.integration, n.integration)
    : false;
  // re-stroke the ring on TOP of the white logo tile so the colored type-ring stays crisp
  if (drew) {
    ctx.beginPath();
    ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
    ctx.strokeStyle = ring;
    ctx.lineWidth = 1.25 / scale;
    ctx.stroke();
  }

  if (!drew) {
    const letter = displayLabel(n.label, 1)[0]?.toUpperCase()
      || (n.entity_type || n.node_type || '?')[0]?.toUpperCase() || '?';
    ctx.fillStyle = theme.labelMuted || theme.label;
    ctx.font = `500 ${Math.max(7.5, logoR * 0.95) / scale}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(letter, n.x, n.y);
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
