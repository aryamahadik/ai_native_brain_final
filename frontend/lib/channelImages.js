'use client';

/* ============================================================================
   CHANNEL IMAGES — 56 self-contained, deterministic channel picture tiles
   (Discord/Slack-style). Each tile = a distinct two-stop gradient background
   + a distinct geometric SVG glyph. NO external URLs, NO network, no licensing:
   everything is drawn inline as SVG, rendered locally, deterministic per id.

   A channel-image id is `ci1`…`ci56`. Public API mirrors lib/workspaceLogos +
   lib/avatars so callers stay simple:
     CHANNEL_IMAGES · CHANNEL_IMAGE_COUNT
     <ChannelImage id size className/>  → an <svg> React element
     isChannelImageId(id)
   ============================================================================ */

import React from 'react';

// A curated palette of 28 vivid two-stop gradients (from → to).
const GRADS = [
  ['#ff6a3d', '#f9483b'], ['#7b61ff', '#5b8cff'], ['#12b981', '#0891b2'],
  ['#f59e0b', '#ef4444'], ['#ec4899', '#8b5cf6'], ['#06b6d4', '#3b82f6'],
  ['#22c55e', '#84cc16'], ['#f43f5e', '#fb7185'], ['#6366f1', '#a855f7'],
  ['#0ea5e9', '#14b8a6'], ['#eab308', '#f97316'], ['#d946ef', '#6366f1'],
  ['#14b8a6', '#22d3ee'], ['#f97316', '#facc15'], ['#8b5cf6', '#ec4899'],
  ['#3b82f6', '#1e40af'], ['#10b981', '#059669'], ['#ef4444', '#b91c1c'],
  ['#f472b6', '#c026d3'], ['#0891b2', '#155e75'], ['#84cc16', '#22c55e'],
  ['#a855f7', '#7c3aed'], ['#fb923c', '#ea580c'], ['#2dd4bf', '#0d9488'],
  ['#60a5fa', '#6366f1'], ['#fbbf24', '#f59e0b'], ['#e879f9', '#a21caf'],
  ['#34d399', '#10b981'],
];

// 14 geometric glyph builders (viewBox 0 0 24 24). Stroke uses white for pop.
// Each returns an array of SVG child elements.
const S = { fill: 'none', stroke: '#ffffff', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
const F = { fill: '#ffffff' };
function el(tag, props, key) { return React.createElement(tag, { key, ...props }); }

const GLYPHS = [
  // 0 hash
  () => [el('path', { ...S, d: 'M9 4 7 20M17 4l-2 16M5 9h15M4 15h15' }, 'a')],
  // 1 bolt
  () => [el('path', { ...F, d: 'M13 2 4 14h6l-1 8 9-12h-6z' }, 'a')],
  // 2 sparkle
  () => [el('path', { ...F, d: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z' }, 'a'), el('circle', { ...F, cx: 18, cy: 5, r: 1.4 }, 'b')],
  // 3 rocket
  () => [el('path', { ...S, d: 'M12 3c3 1 5 4 5 8l-3 3-4 0-3-3c0-4 2-7 5-8z' }, 'a'), el('circle', { ...F, cx: 12, cy: 9, r: 1.6 }, 'b'), el('path', { ...S, d: 'M9 17l-3 4M15 17l3 4' }, 'c')],
  // 4 heart
  () => [el('path', { ...F, d: 'M12 20s-7-4.3-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.7-7 9-7 9z' }, 'a')],
  // 5 chat bubble
  () => [el('path', { ...S, d: 'M4 5h16v11H9l-4 4V5z' }, 'a'), el('circle', { ...F, cx: 9, cy: 10.5, r: 1.1 }, 'b'), el('circle', { ...F, cx: 12.5, cy: 10.5, r: 1.1 }, 'c'), el('circle', { ...F, cx: 16, cy: 10.5, r: 1.1 }, 'd')],
  // 6 star
  () => [el('path', { ...F, d: 'M12 3l2.6 5.5 6 .6-4.5 4 1.3 5.9L12 16.9 6.6 19l1.3-5.9L3.4 9.1l6-.6z' }, 'a')],
  // 7 target
  () => [el('circle', { ...S, cx: 12, cy: 12, r: 8 }, 'a'), el('circle', { ...S, cx: 12, cy: 12, r: 4 }, 'b'), el('circle', { ...F, cx: 12, cy: 12, r: 1.6 }, 'c')],
  // 8 flame
  () => [el('path', { ...F, d: 'M12 2c1 3-2 4-2 7a4 4 0 0 0 8 0c0-2-1-3-2-4 0 1-.6 2-1.4 2C13 6 13 4 12 2z' }, 'a'), el('path', { ...S, d: 'M10 15a2.5 2.5 0 0 0 4 2' }, 'b')],
  // 9 diamond grid
  () => [el('path', { ...S, d: 'M12 3l9 9-9 9-9-9z' }, 'a'), el('path', { ...S, d: 'M12 8l4 4-4 4-4-4z' }, 'b')],
  // 10 waves
  () => [el('path', { ...S, d: 'M3 8c2-2 4-2 6 0s4 2 6 0 4-2 6 0M3 14c2-2 4-2 6 0s4 2 6 0 4-2 6 0' }, 'a')],
  // 11 leaf
  () => [el('path', { ...F, d: 'M5 19c0-8 6-13 14-14C18 13 13 19 5 19z' }, 'a'), el('path', { ...S, d: 'M8 16c3-4 6-6 10-8' }, 'b')],
  // 12 hexagon
  () => [el('path', { ...S, d: 'M12 3l7 4v10l-7 4-7-4V7z' }, 'a'), el('circle', { ...F, cx: 12, cy: 12, r: 2.4 }, 'b')],
  // 13 megaphone
  () => [el('path', { ...S, d: 'M4 10v4h4l7 4V6l-7 4z' }, 'a'), el('path', { ...S, d: 'M18 9a4 4 0 0 1 0 6' }, 'b')],
];

// ── catalog ──────────────────────────────────────────────────────────────────
export const CHANNEL_IMAGE_COUNT = 56;
export const CHANNEL_IMAGES = Array.from({ length: CHANNEL_IMAGE_COUNT }, (_, i) => `ci${i + 1}`);

function indexOfId(id) {
  const m = /^ci(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < CHANNEL_IMAGE_COUNT ? n : -1;
}

export function isChannelImageId(id) { return indexOfId(id) >= 0; }

// Pair gradient × glyph so all 56 tiles are visibly distinct. Glyph advances
// every tile (period 14); gradient advances by 3 (period 28) AND gets a +1 phase
// bump in the second half so the (glyph, gradient) pair never repeats over 56.
function specFor(i) {
  const grad = GRADS[(i * 3 + (i >= 28 ? 1 : 0)) % GRADS.length];
  const glyph = GLYPHS[i % GLYPHS.length];
  return { grad, glyph };
}

const _cache = new Map();
function childrenFor(id, i) {
  const hit = _cache.get(id);
  if (hit) return hit;
  const { glyph } = specFor(i);
  const kids = glyph();
  _cache.set(id, kids);
  return kids;
}

/** A channel picture (gradient tile + geometric glyph) as an <svg>.
 *  `id` = ci1…ci56. Crisp at 24–64px; boxy corners (radius applied on the box). */
export function ChannelImage({ id, size = 30, className, style, title }) {
  const i = indexOfId(id);
  if (i < 0) return null;
  const { grad } = specFor(i);
  const gid = `chg-${id}`;
  const kids = childrenFor(id, i);
  return (
    <svg className={className} style={style} width={size} height={size} viewBox="0 0 24 24"
         xmlns="http://www.w3.org/2000/svg" role="img" aria-label={title || 'Channel image'}>
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={grad[0]} />
          <stop offset="1" stopColor={grad[1]} />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="24" height="24" fill={`url(#${gid})`} />
      <g>{kids}</g>
    </svg>
  );
}

export default ChannelImage;
