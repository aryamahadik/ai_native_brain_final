'use client';

/* ============================================================================
   WORKSPACE LOGOS — 100 original PIXEL-ART LANDSCAPE scenes (mountains, lakes,
   night skies, deserts, oceans, pine forests, auroras) across time-of-day
   palettes. Crisp pixel art, generated math, deterministic per id, rendered
   locally as SVG. Original art — no external assets, no licensing.

   A logo id is `w1`…`w100`. Public API is UNCHANGED so every caller keeps working:
     LOGO_IDS · LOGO_COUNT
     <WorkspaceLogo id seed size rounded/>  → an <svg> React element
     logoIdForSeed(seed) · resolveLogoId(id, seed)
   ============================================================================ */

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
function shade(hex, f) {
  const n = parseInt(String(hex).slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = Math.max(0, Math.min(255, Math.round(r * f)));
  g = Math.max(0, Math.min(255, Math.round(g * f)));
  b = Math.max(0, Math.min(255, Math.round(b * f)));
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

// ── grid ─────────────────────────────────────────────────────────────────────
const W = 24, H = 24;

function blankGrid() { return Array.from({ length: H }, () => Array(W).fill(null)); }
function fillRow(g, y, x0, x1, c) { if (y < 0 || y >= H) return; for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) g[y][x] = c; }
function setPx(g, x, y, c) { if (x >= 0 && x < W && y >= 0 && y < H) g[y][x] = c; }

// sky bands across rows [0,bottom): top→horizon mapped over the colour list
function skyColorAt(sky, y, bottom) {
  const t = Math.min(0.999, Math.max(0, y / Math.max(1, bottom - 1)));
  return sky[Math.min(sky.length - 1, Math.floor(t * sky.length))];
}
function paintSky(g, sky, bottom) {
  for (let y = 0; y < bottom; y++) fillRow(g, y, 0, W, skyColorAt(sky, y, bottom));
}

// a filled pixel disk (sun / moon) with an optional soft glow ring, sky-only above `maxY`
function disk(g, cx, cy, r, color, glow, maxY = H) {
  for (let y = -r - 1; y <= r + 1; y++) {
    for (let x = -r - 1; x <= r + 1; x++) {
      const d = Math.hypot(x, y), px = cx + x, py = cy + y;
      if (py >= maxY) continue;
      if (d <= r) setPx(g, px, py, color);
      else if (glow && d <= r + 1) setPx(g, px, py, glow);
    }
  }
}

// a ridge contour: returns the top row per column (lower number = taller peak)
function ridgeTops(rng, baseTop, amp, rough) {
  const p1 = rng() * 6.283, p2 = rng() * 6.283;
  const f1 = 0.16 + rng() * 0.12, f2 = 0.45 + rng() * 0.45;
  const tops = [];
  for (let x = 0; x < W; x++) {
    let v = 0.5 + 0.36 * Math.sin(x * f1 + p1) + 0.16 * Math.sin(x * f2 + p2);
    v += (rng() - 0.5) * rough * 0.18;
    v = Math.max(0, Math.min(1, v));
    tops[x] = Math.round(baseTop - v * amp);
  }
  return tops;
}
// fill a ridge (its contour down to `bottom`)
function ridgeFill(g, tops, color, bottom = H) {
  for (let x = 0; x < W; x++) for (let y = tops[x]; y < bottom; y++) setPx(g, x, y, color);
}
// smooth rolling hill (one big sine), filled to bottom
function hill(g, rng, baseTop, amp, color, bottom = H) {
  const p = rng() * 6.283, f = 0.10 + rng() * 0.10;
  for (let x = 0; x < W; x++) {
    const top = Math.round(baseTop - (0.5 + 0.5 * Math.sin(x * f + p)) * amp);
    for (let y = top; y < bottom; y++) setPx(g, x, y, color);
  }
}
function stars(g, rng, bottom, color, count) {
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rng() * W), y = Math.floor(rng() * (bottom - 1));
    if (g[y] && g[y][x] != null) g[y][x] = (rng() > 0.7) ? '#ffffff' : color;
  }
}
// mirror the sky into water below the horizon (darker), with a sun-glitter column
function water(g, sky, hor, sunX, sunCol) {
  for (let y = hor; y < H; y++) {
    const mirrorY = Math.max(0, hor - (y - hor) - 1);
    fillRow(g, y, 0, W, shade(skyColorAt(sky, mirrorY, hor), 0.78));
  }
  if (sunX != null) for (let y = hor; y < H; y++) if ((y - hor) % 2 === 0) setPx(g, sunX, y, shade(sunCol, 0.92));
}

// ── palettes (time of day / biome) ───────────────────────────────────────────
const P = {
  dawn:    { sky: ['#2b2d57', '#6b4a8a', '#c96b9a', '#f3a3a0', '#ffd9a0'], sun: '#fff1c9', glow: '#ffb98f', mtn: ['#7a6a9a', '#564a7a', '#352b52'], ground: '#6a8a5a', sand: '#e6b27a' },
  golden:  { sky: ['#3a4a8a', '#6f7fc0', '#eaa861', '#f7d27a', '#ffe9a8'], sun: '#fff6d0', glow: '#ffcf7a', mtn: ['#8a86b0', '#655f8e', '#403c60'], ground: '#5f9e4f', sand: '#edc079' },
  sunset:  { sky: ['#36204f', '#7a2f63', '#cf463c', '#f5743a', '#ffb24d'], sun: '#ffe7b0', glow: '#ff9140', mtn: ['#763a59', '#54243c', '#2f1322'], ground: '#5a7a3a', sand: '#e89a55' },
  dusk:    { sky: ['#1f1f44', '#39306c', '#684a98', '#9a6ab0', '#d39ac0'], sun: '#ffe6f0', glow: '#c79ad6', mtn: ['#564b82', '#3b3361', '#221d40'], ground: '#4a6a5a', sand: '#cfa0b0' },
  day:     { sky: ['#2f7fd0', '#4f9fe0', '#86c5f0', '#bfe3fb', '#e6f4ff'], sun: '#fff8e0', glow: '#ffe9a0', mtn: ['#9ab0c8', '#7790ac', '#4f5d6c'], ground: '#52a45a', sand: '#e8c887' },
  teal:    { sky: ['#1f8a9a', '#3fb0b0', '#8fd9cf', '#c3eee6', '#e8f8f4'], sun: '#fff3d0', glow: '#ffe39a', mtn: ['#7fb0a8', '#5c8d85', '#395c56'], ground: '#3f9e7a', sand: '#d8d08a' },
  autumn:  { sky: ['#7a4a2a', '#b06a2a', '#d98a3a', '#f0b45a', '#ffe0a0'], sun: '#fff0c0', glow: '#ffbf6a', mtn: ['#9a6a3a', '#774725', '#472a15'], ground: '#b5662a', sand: '#e0a85a' },
  arctic:  { sky: ['#3a5a8a', '#6a8ab8', '#a8c6e0', '#d6e9f5', '#f0f8ff'], sun: '#ffffff', glow: '#dfeeff', mtn: ['#aebfd2', '#8a9db5', '#5d6e86'], ground: '#cfe0ea', sand: '#dbe8f2' },
  night:   { sky: ['#070b22', '#0e1640', '#1c2a66', '#2f4a8a'], sun: '#eef2ff', glow: '#aebbe0', mtn: ['#1a2347', '#101733', '#070b1c'], star: '#dfe7ff', ground: '#16203f' },
  nightP:  { sky: ['#140828', '#251347', '#3a2068', '#553090'], sun: '#f3e9ff', glow: '#c8a8e8', mtn: ['#2a1c4a', '#181030', '#0c0820'], star: '#ecdcff', ground: '#1c1338' },
  lavender:{ sky: ['#3a3a6a', '#665a9a', '#967ab8', '#c79ad0', '#f0c6e0'], sun: '#fff0fa', glow: '#e0a0d0', mtn: ['#6a5f96', '#473d6e', '#2a2346'], ground: '#5a6a8a', sand: '#d6b0cf' },
  ember:   { sky: ['#1a0a14', '#4a1422', '#8a2424', '#c23a2a', '#f5662a'], sun: '#ffd08a', glow: '#ff5e26', mtn: ['#5a2424', '#391418', '#1a0a0e'], ground: '#4a2218', sand: '#c87a40' },
};
const AURORA = ['#3ad6a0', '#3aa0d6', '#7a5ad6', '#46d68a'];

// ── scene builders ───────────────────────────────────────────────────────────
function bMountains(g, pal, rng) {
  paintSky(g, pal.sky, H);
  const sx = 4 + Math.floor(rng() * 16), sy = 3 + Math.floor(rng() * 5);
  disk(g, sx, sy, 3, pal.sun, pal.glow);
  ridgeFill(g, ridgeTops(rng, 15, 8, 1.1), pal.mtn[0]);
  ridgeFill(g, ridgeTops(rng, 18, 8, 1.6), pal.mtn[1]);
  ridgeFill(g, ridgeTops(rng, 21, 6, 2.2), pal.mtn[2]);
}
function bLake(g, pal, rng) {
  const hor = 13;
  paintSky(g, pal.sky, hor);
  const sx = 5 + Math.floor(rng() * 14), sy = 3 + Math.floor(rng() * 5);
  disk(g, sx, sy, 2, pal.sun, pal.glow, hor);
  ridgeFill(g, ridgeTops(rng, hor, 5, 1.3), pal.mtn[1], hor);
  water(g, pal.sky, hor, sx, pal.sun);
}
function bNight(g, pal, rng) {
  paintSky(g, pal.sky, H);
  stars(g, rng, 16, pal.star || '#ffffff', 26);
  const sx = 5 + Math.floor(rng() * 13), sy = 4 + Math.floor(rng() * 4);
  disk(g, sx, sy, 3, pal.sun, pal.glow);
  setPx(g, sx - 1, sy - 1, shade(pal.sun, 0.86)); setPx(g, sx + 1, sy + 1, shade(pal.sun, 0.86));
  ridgeFill(g, ridgeTops(rng, 17, 7, 1.4), pal.mtn[1]);
  ridgeFill(g, ridgeTops(rng, 21, 6, 2.0), pal.mtn[2]);
}
function bHills(g, pal, rng) {
  paintSky(g, pal.sky, H);
  const sx = 4 + Math.floor(rng() * 16), sy = 3 + Math.floor(rng() * 4);
  disk(g, sx, sy, 3, pal.sun, pal.glow);
  hill(g, rng, 15, 6, shade(pal.ground, 1.18));
  hill(g, rng, 18, 6, pal.ground);
  hill(g, rng, 21, 5, shade(pal.ground, 0.78));
}
function bDesert(g, pal, rng) {
  paintSky(g, pal.sky, H);
  const sx = 5 + Math.floor(rng() * 14), sy = 4 + Math.floor(rng() * 4);
  disk(g, sx, sy, 3, pal.sun, pal.glow);
  hill(g, rng, 16, 5, shade(pal.sand, 1.12));
  hill(g, rng, 19, 5, pal.sand);
  hill(g, rng, 22, 4, shade(pal.sand, 0.82));
}
function bOcean(g, pal, rng) {
  const hor = 14;
  paintSky(g, pal.sky, hor);
  const sx = 5 + Math.floor(rng() * 14), sy = 3 + Math.floor(rng() * 5);
  disk(g, sx, sy, 2, pal.sun, pal.glow, hor);
  water(g, pal.sky, hor, sx, pal.sun);
  // a couple of ripple lines
  for (let y = hor + 2; y < H; y += 3) for (let x = 0; x < W; x++) if ((x + y) % 5 === 0) g[y][x] = shade(g[y][x], 1.12);
}
function pine(g, x, baseY, color) {
  // a little pixel pine tree, tip at (x, baseY-4)
  setPx(g, x, baseY - 4, color);
  fillRow(g, baseY - 3, x - 1, x + 2, color);
  fillRow(g, baseY - 2, x - 1, x + 2, color);
  fillRow(g, baseY - 1, x - 2, x + 3, color);
  setPx(g, x, baseY, shade(color, 0.7));
}
function bForest(g, pal, rng) {
  paintSky(g, pal.sky, H);
  const sx = 4 + Math.floor(rng() * 16), sy = 3 + Math.floor(rng() * 4);
  disk(g, sx, sy, 3, pal.sun, pal.glow);
  hill(g, rng, 16, 5, shade(pal.ground, 1.12));
  const base = 18;
  fillRow(g, base, 0, W, pal.ground);
  for (let y = base + 1; y < H; y++) fillRow(g, y, 0, W, shade(pal.ground, 0.82));
  const treeC = shade(pal.mtn[2], 1.25);
  for (let x = 2; x < W; x += 4) pine(g, x + (rng() > 0.5 ? 1 : 0), base, shade(treeC, 0.9 + rng() * 0.3));
}
function bAurora(g, pal, rng) {
  paintSky(g, pal.sky, H);
  stars(g, rng, 14, pal.star || '#ffffff', 22);
  // wavy aurora ribbons
  for (let band = 0; band < 3; band++) {
    const col = AURORA[(band + Math.floor(rng() * AURORA.length)) % AURORA.length];
    const p = rng() * 6.283, f = 0.3 + rng() * 0.3, baseY = 4 + band * 2;
    for (let x = 0; x < W; x++) {
      const y = Math.round(baseY + 2.5 * Math.sin(x * f + p));
      setPx(g, x, y, col); setPx(g, x, y + 1, shade(col, 0.82));
    }
  }
  disk(g, 4 + Math.floor(rng() * 4), 3, 1, pal.sun, null);
  ridgeFill(g, ridgeTops(rng, 18, 6, 1.6), pal.mtn[1]);
  ridgeFill(g, ridgeTops(rng, 22, 5, 2.0), pal.mtn[2]);
}

// ── curated scene × palette pairings (all look good) ─────────────────────────
const SCENES = [];
const add = (fn, keys) => keys.forEach((k) => SCENES.push([fn, P[k]]));
add(bMountains, ['dawn', 'golden', 'sunset', 'dusk', 'ember', 'lavender', 'autumn']);
add(bLake,      ['golden', 'sunset', 'day', 'teal', 'dusk', 'arctic', 'lavender']);
add(bNight,     ['night', 'nightP', 'dusk']);
add(bHills,     ['day', 'teal', 'autumn', 'golden', 'dawn']);
add(bDesert,    ['golden', 'sunset', 'ember', 'dawn', 'autumn']);
add(bOcean,     ['day', 'teal', 'arctic', 'sunset', 'golden', 'lavender']);
add(bForest,    ['day', 'autumn', 'teal', 'dusk', 'night']);
add(bAurora,    ['night', 'nightP']);

// ── catalog ──────────────────────────────────────────────────────────────────
export const LOGO_COUNT = 100;
export const LOGO_IDS = Array.from({ length: LOGO_COUNT }, (_, i) => `w${i + 1}`);

function indexOfId(id) {
  const m = /^w(\d+)$/.exec(String(id || ''));
  if (!m) return -1;
  const n = parseInt(m[1], 10) - 1;
  return n >= 0 && n < LOGO_COUNT ? n : -1;
}

export function logoIdForSeed(seed) { return `w${(hashStr(seed) % LOGO_COUNT) + 1}`; }
export function resolveLogoId(id, seed) {
  return indexOfId(id) >= 0 ? id : logoIdForSeed(seed || id || 'workspace');
}

// run-length encode each row into <rect> runs (keeps the SVG light + crisp)
function renderRects(g) {
  const out = [];
  for (let y = 0; y < H; y++) {
    let x = 0;
    while (x < W) {
      const c = g[y][x];
      if (c == null) { x++; continue; }
      let x2 = x + 1;
      while (x2 < W && g[y][x2] === c) x2++;
      out.push(<rect key={`${x}-${y}`} x={x} y={y} width={x2 - x} height={1} fill={c} shapeRendering="crispEdges" />);
      x = x2;
    }
  }
  return out;
}

const _cache = new Map();
function rectsFor(id) {
  const hit = _cache.get(id);
  if (hit) return hit;
  const i = indexOfId(id);
  const [fn, pal] = SCENES[i % SCENES.length];
  const rng = mulberry32(hashStr(id) ^ 0x9e3779b9);
  const g = blankGrid();
  fn(g, pal, rng);
  const rects = renderRects(g);
  _cache.set(id, rects);
  return rects;
}

/** A workspace logo (pixel-art landscape) as an <svg>. */
export function WorkspaceLogo({ id, seed, size = 40, rounded = true, className, style, title }) {
  const real = resolveLogoId(id, seed);
  const rects = rectsFor(real);
  const radius = rounded ? 6 : 0;
  const clipId = `wls-${real}`;
  return (
    <svg className={className} style={style} width={size} height={size} viewBox="0 0 24 24"
         xmlns="http://www.w3.org/2000/svg" role="img" aria-label={title || 'Workspace logo'}
         shapeRendering="crispEdges">
      {title ? <title>{title}</title> : null}
      <defs>
        <clipPath id={clipId}><rect x="0" y="0" width="24" height="24" rx={radius} ry={radius} /></clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>{rects}</g>
      {rounded && (
        <rect x="0.25" y="0.25" width="23.5" height="23.5" rx={radius} ry={radius}
              fill="none" stroke="#000" strokeOpacity="0.12" strokeWidth="0.5" />
      )}
    </svg>
  );
}

export default WorkspaceLogo;
