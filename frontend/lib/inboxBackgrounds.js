'use client';

/* ============================================================================
   INBOX BACKGROUNDS — premium, self-contained ambient WALLPAPERS.
   ----------------------------------------------------------------------------
   A user-selectable art background for the Inbox reading pane. Unlike the product
   banners (opaque hero art), these are TRANSPARENT ambient washes: several large
   colour orbs melted by a heavy Gaussian blur, drawn over NOTHING — so the app's
   own canvas (`var(--ground)`) shows through as the base and the orbs merely tint
   it. That keeps text readable and makes each wallpaper adapt to light AND dark
   theme automatically (dark canvas → soft glow, light canvas → soft wash).

   Everything is inline SVG — NO external URLs, NO network, deterministic per id.
   A wallpaper id is `ib1`…`ibN`. Public API:
     INBOX_BG_IDS · INBOX_BG_COUNT
     <InboxBackground id className style title/>  → an <svg> element
     isInboxBgId(id) · inboxBgName(id)
     getStoredInboxBg() · storeInboxBg(id)         (localStorage, per device)
   ============================================================================ */

import React from 'react';

const W = 400, H = 300;

// 24 curated ambient palettes — soft pastels + a few bolder washes. Each = a set
// of orb colours; there is NO base colour (the SVG is transparent over the canvas).
const BGS = [
  { name: 'Dawn',         orbs: ['#f9a8d4', '#c4b5fd', '#93c5fd', '#fbcfe8'] },
  { name: 'Aurora',       orbs: ['#5eead4', '#38bdf8', '#818cf8', '#a7f3d0'] },
  { name: 'Blush',        orbs: ['#fecdd3', '#fda4af', '#fbcfe8', '#fed7aa'] },
  { name: 'Lavender',     orbs: ['#c4b5fd', '#ddd6fe', '#f0abfc', '#a5b4fc'] },
  { name: 'Mint',         orbs: ['#a7f3d0', '#6ee7b7', '#99f6e4', '#bbf7d0'] },
  { name: 'Sky',          orbs: ['#93c5fd', '#bae6fd', '#a5f3fc', '#c7d2fe'] },
  { name: 'Peach',        orbs: ['#fed7aa', '#fdba74', '#fca5a5', '#fcd34d'] },
  { name: 'Orchid',       orbs: ['#f0abfc', '#e879f9', '#d8b4fe', '#f9a8d4'] },
  { name: 'Sea',          orbs: ['#67e8f9', '#22d3ee', '#5eead4', '#93c5fd'] },
  { name: 'Rose Gold',    orbs: ['#fda4af', '#fdba74', '#f9a8d4', '#fecdd3'] },
  { name: 'Periwinkle',   orbs: ['#a5b4fc', '#818cf8', '#c4b5fd', '#bfdbfe'] },
  { name: 'Sage',         orbs: ['#bef264', '#a3e635', '#d9f99d', '#bbf7d0'] },
  { name: 'Coral',        orbs: ['#fca5a5', '#fb7185', '#fdba74', '#f9a8d4'] },
  { name: 'Glacier',      orbs: ['#bae6fd', '#c7d2fe', '#a5f3fc', '#e0f2fe'] },
  { name: 'Grape',        orbs: ['#c084fc', '#a78bfa', '#818cf8', '#d8b4fe'] },
  { name: 'Sunrise',      orbs: ['#fbbf24', '#fb923c', '#f472b6', '#fcd34d'] },
  { name: 'Teal Ice',     orbs: ['#5eead4', '#2dd4bf', '#38bdf8', '#99f6e4'] },
  { name: 'Fuchsia',      orbs: ['#f472b6', '#ec4899', '#c084fc', '#f0abfc'] },
  { name: 'Amber',        orbs: ['#fcd34d', '#fbbf24', '#fde68a', '#fdba74'] },
  { name: 'Iris',         orbs: ['#818cf8', '#a78bfa', '#60a5fa', '#c4b5fd'] },
  { name: 'Flamingo',     orbs: ['#f9a8d4', '#fb7185', '#fbcfe8', '#fda4af'] },
  { name: 'Emerald Mist', orbs: ['#34d399', '#6ee7b7', '#5eead4', '#a7f3d0'] },
  { name: 'Cobalt',       orbs: ['#60a5fa', '#3b82f6', '#818cf8', '#93c5fd'] },
  { name: 'Twilight',     orbs: ['#8b5cf6', '#ec4899', '#38bdf8', '#a78bfa'] },
];

export const INBOX_BG_COUNT = BGS.length;
// PHOTO backgrounds — the user's own art images in public/art/artN.jpg. Listed FIRST in the picker.
export const ART_COUNT = 9;
const ART_IDS = Array.from({ length: ART_COUNT }, (_, i) => `art${i + 1}`);

// A DETERMINISTIC art background per notification — each notification always maps to the same art,
// and different notifications spread across art1..art9. No picker; the wallpaper just appears per card.
export function inboxBgFor(n) {
  if (!n) return '';
  const key = String(n.id || n.kind || n.category || '');
  let h = 5381; for (let i = 0; i < key.length; i++) { h = ((h << 5) + h + key.charCodeAt(i)) >>> 0; }  // djb2
  return `art${(h % ART_COUNT) + 1}`;
}
export const INBOX_BG_IDS = [
  ...ART_IDS,
  ...Array.from({ length: INBOX_BG_COUNT }, (_, i) => `ib${i + 1}`),
];

function idxOfId(id) {
  const m = /^ib(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < INBOX_BG_COUNT ? n : -1;
}
function artIdx(id) {
  const m = /^art(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10);
  return (n >= 1 && n <= ART_COUNT) ? n : -1;
}
export function isInboxBgId(id) { return artIdx(id) >= 1 || idxOfId(id) >= 0; }
export function inboxBgName(id) { const a = artIdx(id); if (a >= 1) return `Art ${a}`; const i = idxOfId(id); return i < 0 ? '' : BGS[i].name; }

// deterministic PRNG (mulberry-ish) for organic-but-stable orb placement
function _lcg(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const _cache = new Map();
function bgOrbs(i) {
  const hit = _cache.get(i);
  if (hit) return hit;
  const pal = BGS[i];
  const rnd = _lcg(4703 + i * 2654435761);
  // large soft light sources spread across the 400×300 field + a couple beyond
  // the edges so colour reaches the corners.
  const anchors = [[70, 60], [200, 40], [330, 90], [110, 200], [280, 210], [360, 260], [40, 250], [220, 150]];
  const count = 5 + (i % 3); // 5–7 orbs
  const orbs = [];
  for (let k = 0; k < count; k++) {
    const a = anchors[k % anchors.length];
    orbs.push({
      cx: a[0] + (rnd() - 0.5) * 120,
      cy: a[1] + (rnd() - 0.5) * 90,
      rx: 130 + rnd() * 120,
      ry: 110 + rnd() * 100,
      color: pal.orbs[(k + (i % pal.orbs.length)) % pal.orbs.length],
      op: 0.16 + rnd() * 0.12, // subtle — a tint, not a wall of colour
    });
  }
  _cache.set(i, orbs);
  return orbs;
}

/** An ambient inbox wallpaper (transparent soft aurora) as an <svg>.
 *  `id` = ib1…ibN. Fills its container; renders over whatever is behind it. */
export function InboxBackground({ id, className, style, title }) {
  // Photo art background — the user's own images (public/art/artN.jpg). The .nread-bg::after canvas
  // overlay softens it to a readable ambient wash, same as the SVG washes.
  const a = artIdx(id);
  if (a >= 1) {
    return (
      <div className={className} role="img" aria-label={title || `Art ${a}`}
        style={{ ...style, backgroundImage: `url(/art/art${a}.jpg)`, backgroundSize: 'cover',
                 backgroundPosition: 'center', backgroundRepeat: 'no-repeat', width: '100%', height: '100%' }} />
    );
  }
  const i = idxOfId(id);
  if (i < 0) return null;
  const pal = BGS[i];
  const orbs = bgOrbs(i);
  const blurId = `ibb-${id}`, grainId = `ibn-${id}`;
  const seed = (i * 11 + 5) % 100;
  const freq = (0.008 + (i % 3) * 0.003).toFixed(3);
  return (
    <svg className={className} style={style} viewBox={`0 0 ${W} ${H}`}
         preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg"
         role="img" aria-label={title || pal.name || 'Inbox background'}>
      <defs>
        {/* melt the orbs into a smooth wash, warp with fractal turbulence, re-soften */}
        <filter id={blurId} x="-40%" y="-40%" width="180%" height="180%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="40" result="melt" />
          <feTurbulence type="fractalNoise" baseFrequency={freq} numOctaves="2" seed={seed} stitchTiles="stitch" result="warp" />
          <feDisplacementMap in="melt" in2="warp" scale="42" xChannelSelector="R" yChannelSelector="G" result="disp" />
          <feGaussianBlur in="disp" stdDeviation="10" />
        </filter>
        {/* a whisper of film grain for premium texture */}
        <filter id={grainId} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch" result="n" />
          <feColorMatrix in="n" type="matrix"
            values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.5 0" />
        </filter>
      </defs>
      <g filter={`url(#${blurId})`}>
        {orbs.map((o, k) => (
          <ellipse key={k} cx={o.cx} cy={o.cy} rx={o.rx} ry={o.ry} fill={o.color} opacity={o.op} />
        ))}
      </g>
      <rect x="0" y="0" width={W} height={H} filter={`url(#${grainId})`} opacity="0.025" />
    </svg>
  );
}

// ── per-device persistence (localStorage), mirroring lib accent helpers ──────
const BG_KEY = 'atmos_inbox_bg';
const DEFAULT_BG = 'art1';   // the inbox is colorful out of the box (the user's art); pick 'none' to turn off
export function getStoredInboxBg() {
  try {
    const v = localStorage.getItem(BG_KEY);
    if (v === null) return DEFAULT_BG;   // never chosen → default to a colorful art background
    if (v === 'none') return '';          // explicitly turned off
    return isInboxBgId(v) ? v : DEFAULT_BG;
  } catch { return DEFAULT_BG; }
}
export function storeInboxBg(id) {
  try { localStorage.setItem(BG_KEY, (id && isInboxBgId(id)) ? id : 'none'); } catch { /* ignore */ }
}

export default InboxBackground;
