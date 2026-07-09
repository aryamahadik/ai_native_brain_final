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

/* ============================================================================
   PREMIUM BANNERS (Codex-style) — soft, dreamy, frosted-glass AURORA meshes.
   ----------------------------------------------------------------------------
   The look from the reference: several large colour orbs melted together by a
   heavy Gaussian blur into a smooth gradient mesh, lifted by a light bloom and
   a whisper of film grain. Distinct, luxurious, and calm — nothing like the
   graphic pb-set patterns above. id = `px1`…`pxN`, deterministic per id.
   ============================================================================ */

// deterministic PRNG (mulberry-ish) for organic-but-stable orb placement
function _lcg(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Each premium palette: { name, base (light/dark wash), orbs[] (mesh colours),
// bloom (soft light-source colour), dark? (dark canvas → glow instead of wash) }.
const PREMIUM = [
  { name: 'Codex Iris',     base: '#eef1ff', orbs: ['#8ba4ff', '#a78bfa', '#f0abfc', '#bfdbfe', '#c4b5fd'], bloom: '#ffffff' },
  { name: 'Periwinkle',     base: '#eef2ff', orbs: ['#a5b4fc', '#818cf8', '#c084fc', '#f9a8d4', '#93c5fd'], bloom: '#ffffff' },
  { name: 'Aurora Teal',    base: '#e6fbf6', orbs: ['#5eead4', '#34d399', '#38bdf8', '#a7f3d0', '#67e8f9'], bloom: '#ffffff' },
  { name: 'Sunrise Coral',  base: '#fff1ec', orbs: ['#fca5a5', '#fda4af', '#fdba74', '#f9a8d4', '#fecaca'], bloom: '#fff7ed' },
  { name: 'Lavender Haze',  base: '#f5f0ff', orbs: ['#c4b5fd', '#d8b4fe', '#f0abfc', '#e9d5ff', '#a5b4fc'], bloom: '#ffffff' },
  { name: 'Arctic Ice',     base: '#eef6ff', orbs: ['#bae6fd', '#93c5fd', '#a5f3fc', '#e0f2fe', '#c7d2fe'], bloom: '#ffffff' },
  { name: 'Ember Glow',     base: '#fff0e8', orbs: ['#fdba74', '#fb923c', '#f472b6', '#fca5a5', '#fcd34d'], bloom: '#fff7ed' },
  { name: 'Deep Space',     base: '#0b1020', orbs: ['#4f46e5', '#7c3aed', '#0ea5e9', '#db2777', '#6366f1'], bloom: '#a5b4fc', dark: true },
  { name: 'Rose Quartz',    base: '#fff0f4', orbs: ['#fbcfe8', '#f9a8d4', '#fda4af', '#fecdd3', '#f5d0fe'], bloom: '#ffffff' },
  { name: 'Mint Cream',     base: '#ecfdf5', orbs: ['#a7f3d0', '#6ee7b7', '#5eead4', '#bbf7d0', '#99f6e4'], bloom: '#ffffff' },
  { name: 'Nebula',         base: '#12081f', orbs: ['#c026d3', '#7c3aed', '#2563eb', '#db2777', '#a855f7'], bloom: '#f0abfc', dark: true },
  { name: 'Golden Hour',    base: '#fff7e8', orbs: ['#fcd34d', '#fbbf24', '#fb923c', '#f9a8d4', '#fde68a'], bloom: '#fffbeb' },
  { name: 'Cotton Candy',   base: '#fef2ff', orbs: ['#93c5fd', '#f9a8d4', '#c4b5fd', '#a5f3fc', '#fbcfe8'], bloom: '#ffffff' },
  { name: 'Twilight',       base: '#eef1fb', orbs: ['#6366f1', '#8b5cf6', '#ec4899', '#38bdf8', '#818cf8'], bloom: '#ffffff' },
  { name: 'Blush Petal',    base: '#fff4f2', orbs: ['#fecdd3', '#fbcfe8', '#fed7aa', '#f5d0fe', '#fecaca'], bloom: '#ffffff' },
  { name: 'Ocean Deep',     base: '#041225', orbs: ['#0ea5e9', '#2563eb', '#06b6d4', '#3b82f6', '#22d3ee'], bloom: '#7dd3fc', dark: true },
  { name: 'Grape Soda',     base: '#f6f0ff', orbs: ['#c084fc', '#a78bfa', '#818cf8', '#e879f9', '#d8b4fe'], bloom: '#ffffff' },
  { name: 'Peach Fizz',     base: '#fff3ea', orbs: ['#fdba74', '#fca5a5', '#fcd34d', '#fbcfe8', '#fed7aa'], bloom: '#fffbeb' },
  { name: 'Graphite Glow',  base: '#0e1116', orbs: ['#64748b', '#818cf8', '#22d3ee', '#a78bfa', '#94a3b8'], bloom: '#cbd5e1', dark: true },
  { name: 'Coral Reef',     base: '#ecfeff', orbs: ['#5eead4', '#22d3ee', '#f472b6', '#93c5fd', '#67e8f9'], bloom: '#ffffff' },
  { name: 'Amethyst',       base: '#f4f0ff', orbs: ['#a78bfa', '#8b5cf6', '#c4b5fd', '#d8b4fe', '#818cf8'], bloom: '#ffffff' },
  { name: 'Sky Bloom',      base: '#eff6ff', orbs: ['#93c5fd', '#60a5fa', '#a5f3fc', '#c4b5fd', '#bae6fd'], bloom: '#ffffff' },
  { name: 'Flamingo',       base: '#fff0f5', orbs: ['#f9a8d4', '#f472b6', '#fb7185', '#fdba74', '#f5d0fe'], bloom: '#ffffff' },
  { name: 'Seafoam',        base: '#eefdf6', orbs: ['#6ee7b7', '#5eead4', '#38bdf8', '#a7f3d0', '#99f6e4'], bloom: '#ffffff' },
  { name: 'Cosmic Berry',   base: '#150a1e', orbs: ['#db2777', '#7c3aed', '#e11d48', '#8b5cf6', '#f43f5e'], bloom: '#f9a8d4', dark: true },
  { name: 'Honeydew',       base: '#f7fee7', orbs: ['#bef264', '#a3e635', '#86efac', '#fde68a', '#d9f99d'], bloom: '#ffffff' },
  { name: 'Iris Bloom',     base: '#eceafe', orbs: ['#818cf8', '#a78bfa', '#f0abfc', '#60a5fa', '#c4b5fd'], bloom: '#ffffff' },
  { name: 'Sunset Bay',     base: '#fff2ec', orbs: ['#fb923c', '#f472b6', '#c084fc', '#fca5a5', '#fdba74'], bloom: '#fff7ed' },
  { name: 'Frost Violet',   base: '#f2f2ff', orbs: ['#c7d2fe', '#ddd6fe', '#f5d0fe', '#bfdbfe', '#e9d5ff'], bloom: '#ffffff' },
  { name: 'Midnight Aurora', base: '#061018', orbs: ['#22d3ee', '#34d399', '#818cf8', '#0ea5e9', '#5eead4'], bloom: '#6ee7b7', dark: true },
  // ── wide-variety expansion — dreamy pastel skies, tie-dye clouds, watercolour washes ──
  { name: 'Pink Sky',       base: '#fdeef4', orbs: ['#f9a8d4', '#c4b5fd', '#93c5fd', '#fbcfe8', '#a5b4fc'], bloom: '#ffffff' },
  { name: 'Candy Tie-Dye',  base: '#fdf0fb', orbs: ['#f472b6', '#60a5fa', '#a5f3fc', '#f9a8d4', '#c084fc'], bloom: '#ffffff' },
  { name: 'Blush Cloud',    base: '#fff1f2', orbs: ['#fecdd3', '#fda4af', '#fbcfe8', '#fecaca', '#fed7aa'], bloom: '#ffffff' },
  { name: 'Sage Ember',     base: '#f5f4ec', orbs: ['#a3b18a', '#dd8a5b', '#c0553b', '#c8cf7a', '#8f9e6a'], bloom: '#fffaf0' },
  { name: 'Peony',          base: '#fff2f6', orbs: ['#fb7185', '#f0abfc', '#fda4af', '#f9a8d4', '#fecdd3'], bloom: '#ffffff' },
  { name: 'Powder Blue',    base: '#eef4ff', orbs: ['#bfdbfe', '#a5b4fc', '#93c5fd', '#c7d2fe', '#bae6fd'], bloom: '#ffffff' },
  { name: 'Lilac Mist',     base: '#f5f1ff', orbs: ['#ddd6fe', '#c4b5fd', '#e9d5ff', '#a5b4fc', '#f5d0fe'], bloom: '#ffffff' },
  { name: 'Apricot',        base: '#fff4ec', orbs: ['#fed7aa', '#fdba74', '#fca5a5', '#fcd34d', '#fbcfe8'], bloom: '#fffbeb' },
  { name: 'Spearmint',      base: '#ecfdf6', orbs: ['#a7f3d0', '#6ee7b7', '#99f6e4', '#5eead4', '#bbf7d0'], bloom: '#ffffff' },
  { name: 'Cerulean Dream', base: '#eef6ff', orbs: ['#7dd3fc', '#60a5fa', '#a5f3fc', '#93c5fd', '#67e8f9'], bloom: '#ffffff' },
  { name: 'Mulberry',       base: '#1a1024', orbs: ['#a855f7', '#ec4899', '#6366f1', '#c026d3', '#8b5cf6'], bloom: '#f5d0fe', dark: true },
  { name: 'Deep Teal',      base: '#04161a', orbs: ['#14b8a6', '#0ea5e9', '#22d3ee', '#2dd4bf', '#38bdf8'], bloom: '#99f6e4', dark: true },
  { name: 'Rosewood',       base: '#1c0f12', orbs: ['#fb7185', '#f472b6', '#e11d48', '#fda4af', '#c084fc'], bloom: '#fecdd3', dark: true },
  { name: 'Dune',           base: '#fbf6ec', orbs: ['#fde68a', '#fcd34d', '#fdba74', '#facc15', '#fef3c7'], bloom: '#fffbeb' },
  { name: 'Wisteria',       base: '#f3f0ff', orbs: ['#c4b5fd', '#a78bfa', '#818cf8', '#d8b4fe', '#93c5fd'], bloom: '#ffffff' },
  { name: 'Coral Blush',    base: '#fff1ee', orbs: ['#fca5a5', '#fdba74', '#f9a8d4', '#fecaca', '#fed7aa'], bloom: '#ffffff' },
  { name: 'Glacier',        base: '#eefbff', orbs: ['#a5f3fc', '#bae6fd', '#c7d2fe', '#e0f2fe', '#99f6e4'], bloom: '#ffffff' },
  { name: 'Fuchsia Fog',    base: '#fdf0ff', orbs: ['#f0abfc', '#e879f9', '#d8b4fe', '#f9a8d4', '#c084fc'], bloom: '#ffffff' },
  { name: 'Meadow Gold',    base: '#f8fbec', orbs: ['#d9f99d', '#bef264', '#fde68a', '#a3e635', '#bbf7d0'], bloom: '#ffffff' },
  { name: 'Slate Dawn',     base: '#eef1f6', orbs: ['#cbd5e1', '#a5b4fc', '#93c5fd', '#c4b5fd', '#bfdbfe'], bloom: '#ffffff' },
  { name: 'Sunset Peach',   base: '#fff2ea', orbs: ['#fdba74', '#fb7185', '#f9a8d4', '#fca5a5', '#fcd34d'], bloom: '#fff7ed' },
  { name: 'Aurora Night',   base: '#06111c', orbs: ['#22d3ee', '#818cf8', '#34d399', '#38bdf8', '#a78bfa'], bloom: '#7dd3fc', dark: true },
  { name: 'Orchid Milk',    base: '#fbf1fb', orbs: ['#f5d0fe', '#e9d5ff', '#fbcfe8', '#ddd6fe', '#f0abfc'], bloom: '#ffffff' },
  { name: 'Seaglass',       base: '#eefcf7', orbs: ['#99f6e4', '#a7f3d0', '#bae6fd', '#5eead4', '#c7d2fe'], bloom: '#ffffff' },
];

export const PREMIUM_BANNER_COUNT = PREMIUM.length;
export const PREMIUM_BANNERS = Array.from({ length: PREMIUM_BANNER_COUNT }, (_, i) => `px${i + 1}`);

function premiumIndexOfId(id) {
  const m = /^px(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < PREMIUM_BANNER_COUNT ? n : -1;
}
export function isPremiumBannerId(id) { return premiumIndexOfId(id) >= 0; }

// friendly name for a premium id (used as the picker tooltip)
export function premiumBannerName(id) {
  const i = premiumIndexOfId(id);
  return i < 0 ? '' : PREMIUM[i].name;
}

// Deterministic, evenly-spread colour orbs for palette index `i`. Anchored on a
// loose sweep across the canvas (so colours distribute) + seeded jitter, then a
// heavy blur (in the SVG) melts them into a smooth mesh.
const _pxCache = new Map();
function premiumOrbs(i) {
  const hit = _pxCache.get(i);
  if (hit) return hit;
  const pal = PREMIUM[i];
  const rnd = _lcg(9973 + i * 2246822519);
  // anchor sweep — an S-curve of soft light sources across the 320×120 field,
  // plus edge/corner anchors so colour still reaches the sides after the warp.
  const anchors = [[40, 26], [110, 84], [180, 22], [244, 92], [300, 40], [80, 110], [210, 108], [286, 96]];
  const count = 6 + (i % 4); // 6–9 orbs → a richer, cloudier melt
  const orbs = [];
  for (let k = 0; k < count; k++) {
    const a = anchors[k % anchors.length];
    orbs.push({
      cx: a[0] + (rnd() - 0.5) * 80,
      cy: a[1] + (rnd() - 0.5) * 52,
      rx: 96 + rnd() * 88,
      ry: 78 + rnd() * 60,
      color: pal.orbs[(k + (i % pal.orbs.length)) % pal.orbs.length],
      op: (pal.dark ? 0.74 : 0.66) + rnd() * 0.24,
    });
  }
  _pxCache.set(i, orbs);
  return orbs;
}

/** A premium Codex-style hero banner (frosted aurora mesh) as an <svg>.
 *  `id` = px1…pxN. Fills its container; boxy corners applied by the box/CSS. */
export function PremiumBanner({ id, width, height, className, style, title }) {
  const i = premiumIndexOfId(id);
  if (i < 0) return null;
  const pal = PREMIUM[i];
  const orbs = premiumOrbs(i);
  const blurId = `pxb-${id}`, grainId = `pxn-${id}`, bloomId = `pxbl-${id}`;
  const seed = (i * 7 + 3) % 100;                    // stable turbulence seed per palette
  const freq = (0.010 + (i % 3) * 0.004).toFixed(3); // wisp scale variety
  const disp = 30 + (i % 4) * 7;                      // cloud-warp strength
  const dims = {};
  if (width != null) dims.width = width;
  if (height != null) dims.height = height;
  return (
    <svg className={className} style={style} {...dims} viewBox={`0 0 ${W} ${H}`}
         preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg"
         role="img" aria-label={title || pal.name || 'Product banner'}>
      {title ? <title>{title}</title> : null}
      <defs>
        {/* the frosted-glass melt → wispy watercolour clouds: blur the orbs into a
            smooth mesh, warp that mesh with fractal turbulence, then re-soften. */}
        <filter id={blurId} x="-35%" y="-35%" width="170%" height="170%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="24" result="melt" />
          <feTurbulence type="fractalNoise" baseFrequency={freq} numOctaves="2" seed={seed} stitchTiles="stitch" result="warp" />
          <feDisplacementMap in="melt" in2="warp" scale={disp} xChannelSelector="R" yChannelSelector="G" result="disp" />
          <feGaussianBlur in="disp" stdDeviation="7" />
        </filter>
        {/* a whisper of film grain for premium texture */}
        <filter id={grainId} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch" result="n" />
          <feColorMatrix in="n" type="matrix"
            values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.5 0" />
        </filter>
        {/* soft top-light bloom */}
        <radialGradient id={bloomId} cx="0.32" cy="0.1" r="0.9">
          <stop offset="0" stopColor={pal.bloom} stopOpacity={pal.dark ? 0.5 : 0.7} />
          <stop offset="0.55" stopColor={pal.bloom} stopOpacity={pal.dark ? 0.14 : 0.18} />
          <stop offset="1" stopColor={pal.bloom} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* base wash — always fills the edges (blur can't reach them) */}
      <rect x="0" y="0" width={W} height={H} fill={pal.base} />
      {/* the aurora mesh */}
      <g filter={`url(#${blurId})`}>
        {orbs.map((o, k) => (
          <ellipse key={k} cx={o.cx} cy={o.cy} rx={o.rx} ry={o.ry} fill={o.color} opacity={o.op} />
        ))}
      </g>
      {/* light bloom + gentle darken at the base for depth */}
      <rect x="0" y="0" width={W} height={H} fill={`url(#${bloomId})`} />
      {pal.dark ? null : <rect x="0" y="0" width={W} height={H} fill="#ffffff" opacity="0.05" />}
      {/* film grain */}
      <rect x="0" y="0" width={W} height={H} filter={`url(#${grainId})`} opacity={pal.dark ? 0.06 : 0.045} />
    </svg>
  );
}

// ── catalog ──────────────────────────────────────────────────────────────────
export const PRODUCT_BANNER_COUNT = 32;
export const PRODUCT_BANNERS = Array.from({ length: PRODUCT_BANNER_COUNT }, (_, i) => `pb${i + 1}`);

function indexOfId(id) {
  const m = /^pb(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < PRODUCT_BANNER_COUNT ? n : -1;
}

// A valid banner id is either a premium (px…) or a generated-pattern (pb…) id.
export function isProductBannerId(id) { return premiumIndexOfId(id) >= 0 || indexOfId(id) >= 0; }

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
  // premium (px…) ids render the frosted aurora mesh; pb… fall through to the pattern art.
  if (premiumIndexOfId(id) >= 0) {
    return <PremiumBanner id={id} width={width} height={height} className={className} style={style} title={title} />;
  }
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
