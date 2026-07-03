'use client';

/* ============================================================================
   PRODUCT BANNERS — 32 self-contained, dependency-free HERO banners.
   ----------------------------------------------------------------------------
   Unlike lib/channelImages (small square tiles), these are WIDE hero banners
   (viewBox 320×120) built for the product tile + the detail hero. Each is a
   rich two/three-stop gradient background layered with a distinct decorative
   pattern (waves · mesh dots · concentric rings · isometric grid · aurora
   blobs · diagonal ribbons · topographic contours · bar/step motifs, …).
   Everything is drawn inline as SVG — NO external URLs, NO network, no
   licensing. Deterministic per id.

   A product-banner id is `pb1`…`pb32`. Public API mirrors lib/channelImages:
     PRODUCT_BANNERS · PRODUCT_BANNER_COUNT
     <ProductBanner id width height className style title/>  → an <svg> element
     isProductBannerId(id)
   ============================================================================ */

import React from 'react';

const W = 320, H = 120;

// 32 curated gradient palettes. Each = [from, mid?, to] (mid optional → 3-stop).
const GRADS = [
  ['#ff7a45', '#ff3d6e', '#c026d3'],   // 1  sunset magenta
  ['#3b82f6', '#6366f1', '#8b5cf6'],   // 2  indigo
  ['#0ea5e9', '#06b6d4', '#14b8a6'],   // 3  ocean teal
  ['#f59e0b', '#f97316', '#ef4444'],   // 4  amber flame
  ['#10b981', '#059669'],              // 5  emerald
  ['#8b5cf6', '#a855f7', '#ec4899'],   // 6  violet rose
  ['#0f172a', '#1e293b', '#334155'],   // 7  slate night
  ['#f43f5e', '#fb7185'],              // 8  coral
  ['#22c55e', '#84cc16', '#eab308'],   // 9  lime gold
  ['#6366f1', '#3b82f6', '#0ea5e9'],   // 10 electric blue
  ['#d946ef', '#8b5cf6', '#6366f1'],   // 11 orchid
  ['#f97316', '#facc15'],              // 12 tangerine
  ['#0891b2', '#0e7490', '#155e75'],   // 13 deep cyan
  ['#ec4899', '#f43f5e', '#f97316'],   // 14 hot punch
  ['#14b8a6', '#22d3ee', '#38bdf8'],   // 15 aqua
  ['#7c3aed', '#5b21b6'],              // 16 royal purple
  ['#059669', '#0d9488', '#0891b2'],   // 17 forest sea
  ['#e11d48', '#be123c', '#831843'],   // 18 crimson wine
  ['#2563eb', '#1d4ed8', '#1e3a8a'],   // 19 sapphire
  ['#f59e0b', '#eab308', '#84cc16'],   // 20 harvest
  ['#a21caf', '#c026d3', '#e879f9'],   // 21 fuchsia
  ['#0ea5e9', '#3b82f6'],              // 22 sky
  ['#ef4444', '#f97316', '#f59e0b'],   // 23 ember
  ['#10b981', '#14b8a6', '#06b6d4'],   // 24 mint tide
  ['#6d28d9', '#7c3aed', '#a855f7'],   // 25 amethyst
  ['#1e293b', '#0f766e', '#14b8a6'],   // 26 slate teal
  ['#fb7185', '#f472b6', '#e879f9'],   // 27 blossom
  ['#0369a1', '#0284c7', '#0ea5e9'],   // 28 azure
  ['#65a30d', '#4d7c0f'],              // 29 olive
  ['#c2410c', '#ea580c', '#f97316'],   // 30 rust
  ['#4f46e5', '#7c3aed', '#c026d3'],   // 31 nebula
  ['#0d9488', '#0891b2', '#2563eb'],   // 32 lagoon
];

// ── pattern builders (return SVG child elements over the 320×120 viewBox) ──
const el = (tag, props, key) => React.createElement(tag, { key, ...props });
const wht = (o) => ({ fill: '#ffffff', opacity: o });
const whtS = (o, w = 2) => ({ fill: 'none', stroke: '#ffffff', strokeOpacity: o, strokeWidth: w, strokeLinecap: 'round' });

const PATTERNS = [
  // 0 — flowing waves
  () => {
    const p = [];
    for (let i = 0; i < 4; i++) {
      const y = 42 + i * 20;
      p.push(el('path', { ...whtS(0.14 + i * 0.03, 2.2), d: `M-10 ${y} C 60 ${y - 22}, 120 ${y + 22}, 200 ${y} S 340 ${y - 20}, 340 ${y}` }, `w${i}`));
    }
    return p;
  },
  // 1 — mesh dot field
  () => {
    const p = [];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 14; c++) {
      const x = 16 + c * 22, y = 20 + r * 22;
      p.push(el('circle', { ...wht(0.06 + ((r + c) % 3) * 0.05), cx: x, cy: y, r: 2.2 }, `d${r}-${c}`));
    }
    return p;
  },
  // 2 — concentric rings (right-anchored)
  () => {
    const p = [];
    for (let i = 1; i <= 6; i++) p.push(el('circle', { ...whtS(0.2 - i * 0.02, 1.6), cx: 268, cy: 60, r: i * 20 }, `r${i}`));
    p.push(el('circle', { ...wht(0.9), cx: 268, cy: 60, r: 4 }, 'c'));
    return p;
  },
  // 3 — isometric grid
  () => {
    const p = [];
    for (let i = -4; i < 20; i++) {
      p.push(el('line', { ...whtS(0.1, 1), x1: i * 24, y1: -10, x2: i * 24 + 60, y2: 130 }, `a${i}`));
      p.push(el('line', { ...whtS(0.1, 1), x1: i * 24, y1: 130, x2: i * 24 + 60, y2: -10 }, `b${i}`));
    }
    return p;
  },
  // 4 — aurora blobs
  () => [
    el('ellipse', { ...wht(0.14), cx: 70, cy: 40, rx: 90, ry: 46 }, 'a'),
    el('ellipse', { ...wht(0.1), cx: 240, cy: 90, rx: 110, ry: 54 }, 'b'),
    el('ellipse', { ...wht(0.08), cx: 180, cy: 30, rx: 70, ry: 34 }, 'c'),
  ],
  // 5 — diagonal ribbons
  () => {
    const p = [];
    for (let i = 0; i < 7; i++) p.push(el('path', { ...wht(0.05 + (i % 2) * 0.06), d: `M${i * 52 - 60} 130 L${i * 52 - 20} 130 L${i * 52 + 60} -10 L${i * 52 + 20} -10 Z` }, `rb${i}`));
    return p;
  },
  // 6 — topographic contours
  () => {
    const p = [];
    for (let i = 0; i < 6; i++) {
      const o = 0.16 - i * 0.02;
      p.push(el('path', { ...whtS(o, 1.4), d: `M-10 ${90 - i * 6} C 70 ${60 - i * 10}, 130 ${100 - i * 4}, 200 ${70 - i * 8} S 330 ${50 - i * 6}, 340 ${64 - i * 6}` }, `t${i}`));
    }
    return p;
  },
  // 7 — bar chart rise
  () => {
    const p = [];
    const hs = [30, 46, 38, 58, 50, 72, 64, 84];
    for (let i = 0; i < hs.length; i++) {
      p.push(el('rect', { ...wht(0.1 + i * 0.03), x: 26 + i * 34, y: 104 - hs[i], width: 20, height: hs[i], rx: 3 }, `bar${i}`));
    }
    return p;
  },
  // 8 — hex lattice
  () => {
    const p = [];
    const hex = (cx, cy, s) => {
      const pts = [];
      for (let k = 0; k < 6; k++) { const a = (Math.PI / 3) * k + Math.PI / 6; pts.push(`${(cx + s * Math.cos(a)).toFixed(1)},${(cy + s * Math.sin(a)).toFixed(1)}`); }
      return pts.join(' ');
    };
    for (let r = 0; r < 4; r++) for (let c = 0; c < 9; c++) {
      const cx = 20 + c * 38 + (r % 2 ? 19 : 0), cy = 16 + r * 33;
      p.push(el('polygon', { ...whtS(0.12, 1.3), points: hex(cx, cy, 15) }, `h${r}-${c}`));
    }
    return p;
  },
  // 9 — orbiting nodes
  () => {
    const p = [el('circle', { ...whtS(0.16, 1.4), cx: 160, cy: 60, r: 44 }, 'o1'), el('circle', { ...whtS(0.12, 1.4), cx: 160, cy: 60, r: 68 }, 'o2')];
    const nodes = [[160, 16], [204, 60], [160, 104], [116, 60], [160, -8], [228, 60]];
    nodes.forEach((n, i) => p.push(el('circle', { ...wht(0.55 - i * 0.05), cx: n[0], cy: n[1], r: 4 }, `n${i}`)));
    p.push(el('circle', { ...wht(0.9), cx: 160, cy: 60, r: 6 }, 'core'));
    return p;
  },
  // 10 — soft grid squares
  () => {
    const p = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 11; c++) {
      p.push(el('rect', { ...whtS(0.08, 1), x: 12 + c * 28, y: 12 + r * 26, width: 20, height: 18, rx: 3 }, `s${r}-${c}`));
    }
    return p;
  },
  // 11 — starburst rays
  () => {
    const p = [];
    for (let i = 0; i < 18; i++) {
      const a = (Math.PI * 2 * i) / 18;
      const x2 = 160 + Math.cos(a) * 200, y2 = 60 + Math.sin(a) * 200;
      p.push(el('line', { ...whtS(0.07, 1.4), x1: 160, y1: 60, x2, y2 }, `ray${i}`));
    }
    p.push(el('circle', { ...wht(0.85), cx: 160, cy: 60, r: 7 }, 'core'));
    return p;
  },
];

// ── catalog ──────────────────────────────────────────────────────────────────
export const PRODUCT_BANNER_COUNT = 32;
export const PRODUCT_BANNERS = Array.from({ length: PRODUCT_BANNER_COUNT }, (_, i) => `pb${i + 1}`);

function indexOfId(id) {
  const m = /^pb(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < PRODUCT_BANNER_COUNT ? n : -1;
}

export function isProductBannerId(id) { return indexOfId(id) >= 0; }

// Gradient advances per banner (period 32); the decorative pattern cycles
// through the 12 builders with a +5 offset so every (gradient, pattern) pair
// is visibly distinct across all 32.
function specFor(i) {
  const grad = GRADS[i % GRADS.length];
  const pattern = PATTERNS[(i * 5 + (i >> 3)) % PATTERNS.length];
  const angle = (i % 4); // gradient direction variety
  return { grad, pattern, angle };
}

const _cache = new Map();
function childrenFor(id, i) {
  const hit = _cache.get(id);
  if (hit) return hit;
  const { pattern } = specFor(i);
  const kids = pattern();
  _cache.set(id, kids);
  return kids;
}

// gradient direction per `angle` variety (x1,y1,x2,y2)
const DIRS = [
  { x1: '0', y1: '0', x2: '1', y2: '1' },
  { x1: '0', y1: '0', x2: '1', y2: '0' },
  { x1: '0', y1: '1', x2: '1', y2: '0' },
  { x1: '0.2', y1: '0', x2: '0.8', y2: '1' },
];

/** A wide product hero banner (rich gradient + decorative pattern) as an <svg>.
 *  `id` = pb1…pb32. Fills its container; boxy corners applied by the box/CSS. */
export function ProductBanner({ id, width, height, className, style, title }) {
  const i = indexOfId(id);
  if (i < 0) return null;
  const { grad, angle } = specFor(i);
  const dir = DIRS[angle];
  const gid = `pbg-${id}`;
  const kids = childrenFor(id, i);
  const dims = {};
  if (width != null) dims.width = width;
  if (height != null) dims.height = height;
  const stops = grad.length === 3
    ? [<stop key="0" offset="0" stopColor={grad[0]} />, <stop key="1" offset="0.55" stopColor={grad[1]} />, <stop key="2" offset="1" stopColor={grad[2]} />]
    : [<stop key="0" offset="0" stopColor={grad[0]} />, <stop key="1" offset="1" stopColor={grad[1]} />];
  return (
    <svg className={className} style={style} {...dims} viewBox={`0 0 ${W} ${H}`}
         preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg"
         role="img" aria-label={title || 'Product banner'}>
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={gid} x1={dir.x1} y1={dir.y1} x2={dir.x2} y2={dir.y2}>
          {stops}
        </linearGradient>
      </defs>
      <rect x="0" y="0" width={W} height={H} fill={`url(#${gid})`} />
      <g>{kids}</g>
      {/* subtle top sheen for depth */}
      <rect x="0" y="0" width={W} height={H} fill="#ffffff" opacity="0.04" />
    </svg>
  );
}

export default ProductBanner;
