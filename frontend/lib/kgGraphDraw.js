import { nodeRingColor, displayLabel } from '@/lib/kgGraphPalette';
import { drawLogoInCircle, preloadLogo } from '@/lib/kgGraphLogos';

export function kgNodeRadius(n) {
  const deg = Math.min(n.degree || n.source_count || n.pmConns || 1, 64);
  return 2.6 + Math.sqrt(deg) * 0.72;
}

/** Premium node glyph — soft fill, thin ring, integration logo or letter. */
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
  const logoR = r * 0.78;
  const drew = n.integration
    ? drawLogoInCircle(ctx, n.x, n.y, logoR, n.integration, n.integration)
    : false;

  if (!drew) {
    const letter = displayLabel(n.label, 1)[0]?.toUpperCase()
      || (n.entity_type || n.node_type || '?')[0]?.toUpperCase() || '?';
    ctx.fillStyle = theme.labelMuted || theme.label;
    ctx.font = `500 ${Math.max(7.5, logoR * 0.95) / scale}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(letter, n.x, n.y);
  }

  if (labels) {
    ctx.globalAlpha = dim ? 0.4 : 0.88;
    const size = Math.max(7.5, 9 / scale);
    ctx.font = `400 ${size}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = theme.label;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(displayLabel(n.label, 24), n.x, n.y + r + 3);
  }

  ctx.restore();
  ctx.globalAlpha = 1;
}

export function shouldDrawKgLabel(n, globalScale, neighbors, focusId) {
  if (focusId) return neighbors?.has(n.id);
  return globalScale >= 3.2;
}
