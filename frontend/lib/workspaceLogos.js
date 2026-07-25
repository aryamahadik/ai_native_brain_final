'use client';

/* ============================================================================
   WORKSPACE LOGOS — 100 original WATER-ART tiles: liquid colour fields in the
   house "frosted aurora mesh" language (the same Codex-style DNA as
   lib/productBanners.js `PremiumBanner`), adapted from a wide hero to a small
   identity tile. Original art — drawn inline as SVG, generated maths,
   deterministic per id. NO external assets, no network, no licensing.

   HOW A TILE IS BUILT (each step is load-bearing — see the notes):
     1. one analogous HUE FAMILY per tile (a ~45° travel, never a rainbow)
     2. a VALUE RAMP: shadow → base → body → luminous crest
     3. three blobs laid along one of 6 FLOW ARCHETYPES (dark fold → bright
        crest), so the light has a direction and 100 tiles aren't all
        "a blob in the middle"
     4. feTurbulence + feDisplacementMap warps the melted blobs into fluid
     5. a crest-side sheen + a whisper of film grain

   WHY THESE PARAMS (measured, not guessed — don't "tidy" them):
   · baseFrequency is per USER-SPACE UNIT. These are the hero's 0.010-0.018
     values ×5 because the viewBox is 5× smaller (320→64). Lower it and the
     warp vanishes; raise it and the fluid turns to fizz.
   · The melt blur is 2.6, NOT the hero's 24×0.2. Blurring to mush BEFORE
     displacing gives the warp no structure to tear → frosted glass, not water.
   · The base fill is the MID tone and the shadow is a BLOB, not the
     background. When a dark tone was the background it showed through the
     corners as a muddy wedge wherever the blobs didn't reach.
   · There is deliberately NO vignette. A #000 vignette over an unreached
     corner is exactly what produced that wedge.
   · Saturation is restrained on purpose. Hot saturation reads neon/cheap;
     restraint is what makes the reference art look expensive.
   Perf: 100 tiles = 200 feTurbulence + 100 displacement maps. Measured in
   headless Chromium at +44ms cold first paint vs unfiltered flat gradients
   (132→176ms) for the whole 100-tile picker, which mounts once. Affordable.

   A logo id is `w1`…`w100` — the scheme is FIXED: existing workspaces persist
   it (`workspaces.logo`) and the backend hard-validates `^w\d{1,3}$`
   (auth/routes.py). Changing ids/count would orphan every existing workspace.

   Public API is UNCHANGED so every caller keeps working, and stays
   prop-compatible with lib/avatars.js `Avatar` (IdentityGrid substitutes one
   for the other):
     LOGO_IDS · LOGO_COUNT
     <WorkspaceLogo id seed size rounded className style title/>  → an <svg>
     logoIdForSeed(seed) · resolveLogoId(id, seed)
   ============================================================================ */

import React from 'react';

// ── deterministic helpers ───────────────────────────────────────────────────
function hashStr(s) {
  let h = 2166136261;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hsl(h, s, l) {
  h = ((h % 360) + 360) % 360; s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(Math.min(k(n) - 3, 9 - k(n)), 1));
  const to = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}

const W = 64;                 // viewBox
const R = 16;                 // rounded radius = 25% of the side (matches the old 6/24)

// 14 hue-family anchors. Each tile takes ONE and travels ≤45° from it, so a
// tile is always analogous (iridescent), never a rainbow.
const FAM = [232, 258, 280, 305, 336, 12, 32, 158, 174, 190, 205, 218, 268, 320];

// 6 flow archetypes — an ordered path the liquid travels:
// [0] head = the shadow fold · [1] body · [2] the luminous crest.
function flowPath(kind, rnd) {
  const j = () => (rnd() - 0.5) * 7;
  switch (kind) {
    case 0:  return [[4 + j(), 6 + j()],    [30 + j(), 30 + j()], [60 + j(), 58 + j()]];  // diagonal sweep
    case 1:  return [[4 + j(), 60 + j()],   [28 + j(), 32 + j()], [60 + j(), 4 + j()]];   // counter-diagonal
    case 2:  return [[8 + j(), 8 + j()],    [44 + j(), 24 + j()], [22 + j(), 58 + j()]];  // S-curve
    case 3:  return [[30 + j(), -4 + j()],  [32 + j(), 30 + j()], [34 + j(), 64 + j()]];  // vertical drift
    case 4:  return [[-2 + j(), 30 + j()],  [32 + j(), 34 + j()], [64 + j(), 32 + j()]];  // horizontal wash
    default: return [[6 + j(), 58 + j()],   [30 + j(), 36 + j()], [50 + j(), 10 + j()]];  // corner bloom
  }
}

// ── catalog ──────────────────────────────────────────────────────────────────
export const LOGO_COUNT = 100;
// Photo ART logos (public/art/artN.jpg — the user's art images). These are the DEFAULT workspace image
// now, and appear FIRST in the picker. Existing workspaces with a stored w-id keep their water-art.
export const ART_COUNT = 9;
const ART_IDS = Array.from({ length: ART_COUNT }, (_, i) => `wa${i + 1}`);
// The PICKER offers the photo art logos ONLY. The generated water-art tiles ('w1'…'w100') are
// retired from selection but deliberately still RENDER (see WorkspaceLogo/specFor below) and are
// still accepted by the backend, so any workspace that already stored one keeps its mark.
export const LOGO_IDS = [...ART_IDS];

function indexOfId(id) {
  const m = /^w(\d+)$/.exec(String(id || ''));   // matches w1..w100 only (NOT wa1 — 'a' isn't a digit)
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < LOGO_COUNT ? n : -1;
}
function artIdx(id) {
  const m = /^wa(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10);
  return (n >= 1 && n <= ART_COUNT) ? n : -1;
}

// ── uploaded logos ──────────────────────────────────────────────────────────
// A workspace can upload its REAL logo instead of picking one of the built-in marks. The backend
// stores the file and returns an opaque `ph:<32 hex>` id, written into the same `workspaces.logo`
// column — so every existing <WorkspaceLogo id={ws.logo}> renders it with no call-site change.
// (Kept as a 4-line local, not an import from lib/avatars, so this module stays asset-free.)
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
const PHOTO_RX = /^ph:[0-9a-f]{32}$/;
export function isPhotoLogo(id) { return PHOTO_RX.test(String(id || '')); }
export function logoPhotoUrl(id) {
  return isPhotoLogo(id) ? `${API_BASE}/api/auth/photo/${String(id).slice(3)}` : '';
}

export function logoIdForSeed(seed) { return `wa${(hashStr(seed) % ART_COUNT) + 1}`; }   // default = art photo
export function resolveLogoId(id, seed) {
  if (artIdx(id) >= 1 || indexOfId(id) >= 0 || isPhotoLogo(id)) return id;
  return logoIdForSeed(seed || id || 'workspace');
}

// ── the art: one deterministic spec per id (cached — this is the maths) ──────
const _cache = new Map();
function specFor(id) {
  const hit = _cache.get(id);
  if (hit) return hit;

  const i = indexOfId(id);
  const rnd = mulberry32(hashStr(id) ^ 0x9e3779b9);
  const h = FAM[i % FAM.length] + (rnd() - 0.5) * 12;
  const dir = rnd() > 0.5 ? 1 : -1;          // which way the hue travels
  const deep = (i % 3) === 0;                // 1/3 jewel fields, 2/3 airy — set variety

  // [0] shadow · [1] base/mid · [2] body · [3] crest
  const ramp = deep
    ? [hsl(h - dir * 10, 68, 34), hsl(h, 62, 52), hsl(h + dir * 18, 74, 66), hsl(h + dir * 38, 82, 84)]
    : [hsl(h - dir * 10, 46, 60), hsl(h, 50, 72), hsl(h + dir * 18, 62, 82), hsl(h + dir * 38, 74, 93)];

  const p = flowPath(i % 6, rnd);
  const blobs = [
    { cx: p[0][0], cy: p[0][1], rx: 30 + rnd() * 8, ry: 28 + rnd() * 8, fill: ramp[0], opacity: 0.9 },
    { cx: p[1][0], cy: p[1][1], rx: 25 + rnd() * 7, ry: 23 + rnd() * 7, fill: ramp[2], opacity: 0.95 },
    { cx: p[2][0], cy: p[2][1], rx: 19 + rnd() * 6, ry: 17 + rnd() * 6, fill: ramp[3], opacity: 0.95 },
  ];

  const spec = {
    base: ramp[1],
    crest: ramp[3],
    blobs,
    seed: (i * 7 + 3) % 100,
    freq: (0.018 + (i % 4) * 0.006).toFixed(3),   // see the header note on units
    disp: (12 + (i % 4) * 2.5).toFixed(1),
    sheen: { cx: (p[2][0] / W).toFixed(2), cy: (p[2][1] / W).toFixed(2), o: deep ? 0.46 : 0.55 },
    grain: deep ? 0.06 : 0.05,
  };
  _cache.set(id, spec);
  return spec;
}

/** A workspace logo (water-art liquid field) as an <svg>.
 *  `id` = w1…w100 · wa1…wa9 · `ph:<hex>` (an uploaded image); falls back to a seed-derived id —
 *  never renders nothing. */
export function WorkspaceLogo({ id, seed, size = 40, rounded = true, className, style, title }) {
  const real = resolveLogoId(id, seed);
  // An UPLOADED logo — cover-cropped into the same tile box as the built-in marks.
  if (isPhotoLogo(real)) {
    return (
      <div className={className} role="img" aria-label={title || 'Workspace'}
        style={{ ...style, width: size, height: size, borderRadius: rounded ? '22%' : 0, flex: 'none',
                 overflow: 'hidden', backgroundImage: `url(${logoPhotoUrl(real)})`,
                 backgroundSize: 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }} />
    );
  }
  // Photo art logo — the user's art image, rendered as a rounded cover tile.
  const a = artIdx(real);
  if (a >= 1) {
    return (
      <div className={className} role="img" aria-label={title || 'Workspace'}
        style={{ ...style, width: size, height: size, borderRadius: rounded ? '22%' : 0, flex: 'none',
                 backgroundImage: `url(/art/art${a}.jpg)`, backgroundSize: 'cover', backgroundPosition: 'center' }} />
    );
  }
  const s = specFor(real);
  const radius = rounded ? R : 0;
  const P = `wl-${real}`;
  const meltId = `${P}-melt`, grainId = `${P}-grain`, sheenId = `${P}-sheen`, clipId = `${P}-clip`;

  return (
    <svg className={className} style={style} width={size} height={size} viewBox={`0 0 ${W} ${W}`}
         xmlns="http://www.w3.org/2000/svg" role="img" aria-label={title || 'Workspace logo'}>
      {title ? <title>{title}</title> : null}
      <defs>
        {/* melt the blobs together, warp that mesh with fractal noise, re-soften */}
        <filter id={meltId} x="-25%" y="-25%" width="150%" height="150%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="2.6" result="melt" />
          <feTurbulence type="fractalNoise" baseFrequency={s.freq} numOctaves="3" seed={s.seed}
                        stitchTiles="stitch" result="warp" />
          <feDisplacementMap in="melt" in2="warp" scale={s.disp} xChannelSelector="R" yChannelSelector="G" result="d" />
          <feGaussianBlur in="d" stdDeviation="1.2" />
        </filter>
        {/* a whisper of film grain */}
        <filter id={grainId} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" stitchTiles="stitch" result="n" />
          <feColorMatrix in="n" type="matrix"
                         values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.5 0" />
        </filter>
        {/* specular sheen, centred on the crest so the light has a source */}
        <radialGradient id={sheenId} cx={s.sheen.cx} cy={s.sheen.cy} r="0.72">
          <stop offset="0" stopColor={s.crest} stopOpacity={s.sheen.o} />
          <stop offset="1" stopColor={s.crest} stopOpacity="0" />
        </radialGradient>
        <clipPath id={clipId}>
          <rect x="0" y="0" width={W} height={W} rx={radius} ry={radius} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {/* the mid tone — never a gap behind the art */}
        <rect x="0" y="0" width={W} height={W} fill={s.base} />
        <g filter={`url(#${meltId})`}>
          {s.blobs.map((b, k) => (
            <ellipse key={k} cx={b.cx.toFixed(1)} cy={b.cy.toFixed(1)}
                     rx={b.rx.toFixed(1)} ry={b.ry.toFixed(1)} fill={b.fill} opacity={b.opacity} />
          ))}
        </g>
        <rect x="0" y="0" width={W} height={W} fill={`url(#${sheenId})`} />
        <rect x="0" y="0" width={W} height={W} filter={`url(#${grainId})`} opacity={s.grain} />
      </g>
    </svg>
  );
}

export default WorkspaceLogo;
