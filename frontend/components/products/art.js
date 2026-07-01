'use client';

/* ============================================================================
   PRODUCT ART — static generative-style tile graphics (mapped from the app-2
   MG set: funnel · ladder · coins · globe · pipeline · heatgrid · orbit).
   The MG originals are an animated runtime; these are faithful STATIC SVG
   recreations in the same visual language — thin ink construction lines,
   near-black iso faces, a single orange (accent) data accent — token-bound so
   they read correctly in light and dark. Deterministic: same product → same art.
   ========================================================================== */

import React from 'react';

/* palette helpers (tokens so the art tracks the theme) */
const LINE = 'color-mix(in srgb, var(--ink) 30%, transparent)';
const LINE_SOFT = 'color-mix(in srgb, var(--ink) 16%, transparent)';
const FORM = 'var(--ink)';
const FORM_DK = 'color-mix(in srgb, var(--ink) 82%, transparent)';
const ORANGE = 'var(--accent)';

/* deterministic pseudo-random scatter (seeded) */
function scatter(seed, n, cx, cy, rx, ry) {
  const pts = [];
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2; const r = Math.sqrt(rnd());
    pts.push([cx + Math.cos(a) * r * rx, cy + Math.sin(a) * r * ry * 0.5]);
  }
  return pts;
}

/* 14 · FUNNEL — an iso hopper; scatter pours in, one orange stream drips out */
function FunnelArt() {
  const dots = scatter(31, 34, 280, 96, 96, 52);
  return (
    <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {/* mouth rhombus */}
      <polygon points="280,52 408,96 280,140 152,96" fill="none" stroke={LINE} strokeWidth="1.3" />
      {/* converging walls */}
      <polygon points="152,96 280,140 280,216 252,206" fill={FORM} opacity=".92" />
      <polygon points="280,140 408,96 308,206 280,216" fill={FORM_DK} opacity=".85" />
      {/* stem */}
      <polygon points="252,206 308,206 304,238 256,238" fill={FORM} opacity=".95" />
      {/* far construction edges */}
      <path d="M152,96 L252,206 M408,96 L308,206" stroke={LINE_SOFT} strokeWidth="1" fill="none" />
      {/* the loud mass */}
      {dots.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2" fill={FORM} opacity=".55" />)}
      {/* the orange high-value stream */}
      <path d="M280,120 L280,262" stroke={ORANGE} strokeWidth="2.2" strokeLinecap="round" fill="none" />
      <circle cx="280" cy="262" r="3.4" fill={ORANGE} />
      <circle cx="280" cy="262" r="8" fill="none" stroke={ORANGE} strokeWidth="1.1" opacity=".7" />
      <path d="M286,262 L392,254" stroke={ORANGE} strokeWidth="1" strokeDasharray="3 3" fill="none" opacity=".8" />
    </svg>
  );
}

/* 29 · LADDER — an iso plank of steps + a small orange gauge with a pin */
function LadderArt() {
  const steps = [0, 1, 2, 3, 4];
  return (
    <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {/* rising plank */}
      <polygon points="96,196 356,92 408,112 148,218" fill={FORM} opacity=".9" />
      <polygon points="96,196 148,218 148,232 96,210" fill={FORM_DK} />
      <polygon points="148,218 408,112 408,126 148,232" fill={FORM_DK} opacity=".8" />
      {/* step notches */}
      {steps.map((i) => {
        const t = i / 4; const x = 116 + t * 244; const y = 190 - t * 98;
        return <path key={i} d={`M${x},${y} l40,16`} stroke="color-mix(in srgb, var(--canvas) 70%, transparent)" strokeWidth="1.2" fill="none" />;
      })}
      {/* orange pin at a step */}
      <circle cx="288" cy="124" r="4" fill={ORANGE} />
      <path d="M288,124 L288,86" stroke={ORANGE} strokeWidth="1.4" fill="none" />
      {/* gauge */}
      <rect x="440" y="96" width="14" height="118" fill="none" stroke={LINE} strokeWidth="1.2" />
      <rect x="443" y="128" width="8" height="83" fill={ORANGE} />
      <path d="M96,246 L440,246" stroke={LINE_SOFT} strokeWidth="1" strokeDasharray="2 4" fill="none" />
    </svg>
  );
}

/* 46 · COINS — one small orange coin in a wide calm field (value density) */
function CoinsArt() {
  return (
    <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <ellipse cx="280" cy="188" rx="188" ry="54" fill="none" stroke={LINE_SOFT} strokeWidth="1" />
      <ellipse cx="280" cy="188" rx="120" ry="34" fill="none" stroke={LINE_SOFT} strokeWidth="1" strokeDasharray="3 5" />
      {/* the coin */}
      <ellipse cx="280" cy="176" rx="26" ry="9" fill={ORANGE} />
      <path d="M254,176 v10 a26,9 0 0 0 52,0 v-10" fill={ORANGE} opacity=".8" />
      <ellipse cx="280" cy="176" rx="26" ry="9" fill="none" stroke="color-mix(in srgb, var(--ink) 45%, transparent)" strokeWidth=".8" />
      {/* leader */}
      <path d="M306,180 L420,168" stroke={ORANGE} strokeWidth="1" strokeDasharray="3 3" fill="none" opacity=".8" />
      <circle cx="280" cy="176" r="40" fill="none" stroke={ORANGE} strokeWidth=".9" opacity=".35" />
    </svg>
  );
}

/* 01 · GLOBE — a wireframe sphere with one orange point of presence */
function GlobeArt() {
  const lat = [-52, -26, 0, 26, 52];
  return (
    <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <circle cx="280" cy="150" r="104" fill="none" stroke={LINE} strokeWidth="1.3" />
      {lat.map((d, i) => {
        const y = 150 + d; const r = Math.sqrt(Math.max(0, 104 * 104 - d * d));
        return <ellipse key={i} cx="280" cy={y} rx={r} ry={r * 0.16} fill="none" stroke={LINE_SOFT} strokeWidth="1" />;
      })}
      {[0.28, 0.62, 1].map((t, i) => (
        <ellipse key={i} cx="280" cy="150" rx={104 * t} ry="104" fill="none" stroke={LINE_SOFT} strokeWidth="1" />
      ))}
      <ellipse cx="280" cy="150" rx="1" ry="104" fill="none" stroke={LINE_SOFT} strokeWidth="1" />
      <circle cx="330" cy="118" r="4.2" fill={ORANGE} />
      <circle cx="330" cy="118" r="9.5" fill="none" stroke={ORANGE} strokeWidth="1" opacity=".6" />
    </svg>
  );
}

/* 03 · PIPELINE — extruded stage blocks on a dashed rail + a rising curve */
function PipelineArt() {
  const blocks = [0, 1, 2, 3, 4];
  return (
    <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {blocks.map((i) => {
        const x = 96 + i * 82; const y = 176;
        return (
          <g key={i}>
            <polygon points={`${x},${y} ${x + 30},${y - 12} ${x + 52},${y - 4} ${x + 22},${y + 8}`} fill="none" stroke={LINE} strokeWidth="1" />
            <polygon points={`${x},${y} ${x + 22},${y + 8} ${x + 22},${y + 34} ${x},${y + 26}`} fill={FORM} opacity=".92" />
            <polygon points={`${x + 22},${y + 8} ${x + 52},${y - 4} ${x + 52},${y + 22} ${x + 22},${y + 34}`} fill={FORM_DK} opacity=".85" />
            <circle cx={x + 26} cy={y - 2} r="3" fill={ORANGE} />
          </g>
        );
      })}
      {/* rising throughput curve */}
      <path d="M96,120 C 220,116 330,96 470,64" stroke={ORANGE} strokeWidth="1.8" fill="none" />
      <circle cx="470" cy="64" r="3.2" fill={ORANGE} />
      {/* dashed baseline scale */}
      <path d="M96,238 L500,238" stroke={LINE_SOFT} strokeWidth="1" strokeDasharray="2 5" fill="none" />
      {blocks.concat([5]).map((i) => <path key={i} d={`M${96 + i * 82},234 v8`} stroke={LINE_SOFT} strokeWidth="1" />)}
    </svg>
  );
}

/* 16 · HEATGRID — an iso diamond grid with a hot orange core */
function HeatgridArt() {
  const N = 7; const cells = [];
  const cx = 280; const cy = 150; const w = 30; const h = 15;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const x = cx + (i - j) * w; const y = cy + (i + j - (N - 1)) * h;
      const d = Math.abs(i - 3.4) + Math.abs(j - 3.2);
      const hot = d < 1.6 ? 1 : d < 2.8 ? 0.55 : d < 3.6 ? 0.22 : 0;
      cells.push(
        <polygon key={`${i}-${j}`} points={`${x},${y - h} ${x + w},${y} ${x},${y + h} ${x - w},${y}`}
          fill={hot ? ORANGE : FORM} opacity={hot ? 0.25 + hot * 0.75 : 0.88}
          stroke="color-mix(in srgb, var(--canvas) 55%, transparent)" strokeWidth=".7" />,
      );
    }
  }
  return (
    <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {cells}
      <path d="M280,44 L280,20 L360,20" stroke={ORANGE} strokeWidth="1" strokeDasharray="3 3" fill="none" opacity=".7" />
    </svg>
  );
}

/* 18 · ORBIT — fallback: nested orbits with one orange satellite */
function OrbitArt() {
  return (
    <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <ellipse cx="280" cy="150" rx="170" ry="66" fill="none" stroke={LINE_SOFT} strokeWidth="1" />
      <ellipse cx="280" cy="150" rx="118" ry="44" fill="none" stroke={LINE} strokeWidth="1.1" />
      <ellipse cx="280" cy="150" rx="64" ry="24" fill="none" stroke={LINE_SOFT} strokeWidth="1" strokeDasharray="3 4" />
      <circle cx="280" cy="150" r="13" fill={FORM} />
      <circle cx="398" cy="150" r="4.4" fill={ORANGE} />
      <circle cx="398" cy="150" r="10" fill="none" stroke={ORANGE} strokeWidth="1" opacity=".55" />
    </svg>
  );
}

const ARTS = [
  { slug: 'funnel',   C: FunnelArt,   tag: 'Conversion & funnel',  kw: ['checkout', 'cart', 'convert', 'funnel', 'promo', 'payment', 'commerce', 'dtf'] },
  { slug: 'ladder',   C: LadderArt,   tag: 'Activation flow',      kw: ['onboard', 'activation', 'signup', 'sign-up', 'growth'] },
  { slug: 'coins',    C: CoinsArt,    tag: 'Revenue & dunning',    kw: ['billing', 'revenue', 'invoice', 'dunning', 'pricing', 'subscription'] },
  { slug: 'globe',    C: GlobeArt,    tag: 'Reach & platform',     kw: ['mobile', 'app', 'ios', 'android', 'web', 'reach', 'ai'] },
  { slug: 'pipeline', C: PipelineArt, tag: 'Core services',        kw: ['api', 'service', 'infra', 'platform', 'pipeline', 'backend'] },
  { slug: 'heatgrid', C: HeatgridArt, tag: 'Instrumentation',      kw: ['analytic', 'instrument', 'metric', 'data', 'insight', 'telemetry'] },
  { slug: 'orbit',    C: OrbitArt,    tag: 'Product area',         kw: [] },
];

const hashOf = (s) => { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };

/* Pick an art for a product: keyword match on name+area, else stable hash. */
export function artFor(product) {
  const hay = `${product?.name || ''} ${product?.area || ''} ${product?.description || ''}`.toLowerCase();
  for (const a of ARTS) if (a.kw.some((k) => hay.includes(k))) return a;
  return ARTS[hashOf(product?.id || product?.name || '?') % (ARTS.length - 1)]; // exclude orbit from rotation tail? keep simple: any of first 6
}

export function ProductArt({ product, className }) {
  const a = artFor(product);
  const C = a.C;
  return <div className={className}><C /></div>;
}

export function artTagline(product) {
  return (product?.area || '').trim() || artFor(product).tag;
}
