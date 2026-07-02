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
    <></>
  );
}

/* 29 · LADDER — an iso plank of steps + a small orange gauge with a pin */
function LadderArt() {
  const steps = [0, 1, 2, 3, 4];
  return (
    <></>
  );
}

/* 46 · COINS — one small orange coin in a wide calm field (value density) */
function CoinsArt() {
  return (
    <></>
  );
}

/* 01 · GLOBE — a wireframe sphere with one orange point of presence */
function GlobeArt() {
  const lat = [-52, -26, 0, 26, 52];
  return (
    <></>
  );
}

/* 03 · PIPELINE — extruded stage blocks on a dashed rail + a rising curve */
function PipelineArt() {
  const blocks = [0, 1, 2, 3, 4];
  return (
    <></>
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
    <></>
  );
}

/* 18 · ORBIT — fallback: nested orbits with one orange satellite */
function OrbitArt() {
  return (
    <></>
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
  return <div ><C /></div>;
}

export function artTagline(product) {
  return (product?.area || '').trim() || artFor(product).tag;
}
