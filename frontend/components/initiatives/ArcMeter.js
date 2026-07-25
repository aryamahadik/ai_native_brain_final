'use client';
/* ArcMeter — the premium segmented half-arc confidence meter (2026-07-22).
   A 180° ring of rounded radial bars: filled bars sweep a violet→magenta→amber→gold
   ramp up to the value, the remainder sits as a faint ghost of the same ramp, and a
   quiet tick marks the threshold. The vivid ramp is deliberately theme-stable (it
   reads on the white card and the dark card alike); everything else — the ghost
   bars, tick, number, captions — rides the design tokens so both themes stay native.

   value:      0..max (e.g. R score 0..10)
   max:        scale ceiling (default 10)
   threshold:  0..100 (percent) — the anchor line, drawn as a tick (optional)
   display:    big number override (defaults to value.toFixed(1))
   label:      small unit label under the number (e.g. "R / 10")
   caption:    quiet line under the meter (e.g. "base 4.2 + boost 0.7 · threshold 60")
   empty:      no real value exists yet (e.g. a manually-created initiative with no
               investigation behind it) — renders an all-ghost ring, "—" for the number,
               and "Not yet assessed" in the unit slot, instead of a fabricated 0%.
*/
import React from 'react';

// the ramp (image-derived): deep violet → violet → magenta → orange → gold
const STOPS = [
  [0.0, [76, 29, 149]],   // #4c1d95
  [0.35, [139, 92, 246]], // #8b5cf6
  [0.6, [217, 70, 239]],  // #d946ef
  [0.8, [249, 115, 22]],  // #f97316
  [1.0, [234, 179, 8]],   // #eab308
];
function rampColor(t) {
  const x = Math.max(0, Math.min(1, t));
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i - 1];
    const [t2, c2] = STOPS[i];
    if (x <= t2) {
      const f = (x - t1) / (t2 - t1 || 1);
      const c = c1.map((v, k) => Math.round(v + (c2[k] - v) * f));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  const c = STOPS[STOPS.length - 1][1];
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export default function ArcMeter({
  value = 0,
  max = 10,
  threshold = null,
  display = null,
  label = '',
  caption = '',
  size = 190,
  segments = 20,
  empty = false,
}) {
  const p = empty ? 0 : Math.max(0, Math.min(1, (Number(value) || 0) / max));
  const W = size;
  const H = size * 0.62;
  const cx = W / 2;
  const cy = H - 6;
  const rOut = W / 2 - 8;
  const rIn = rOut * 0.62;
  const GAP = 3.2;                     // degrees of air between bars
  const span = (180 - GAP) / segments; // per-bar slot
  const filledCount = empty ? 0 : Math.round(p * segments);

  // fixed-precision coords: full-precision floats serialize differently between the SSR
  // pass and the client (93.4853564601048 vs "…481") and trip React's hydration diff.
  const r2 = (n) => Math.round(n * 100) / 100;

  const bar = (i) => {
    const t = segments <= 1 ? 0 : i / (segments - 1);
    const a0 = 180 - (GAP / 2 + i * span + GAP / 2);       // degrees, 180 = left
    const a1 = 180 - (GAP / 2 + (i + 1) * span - GAP / 2);
    const mid = ((a0 + a1) / 2) * (Math.PI / 180);
    const filled = i < filledCount;
    // the bar at the value's edge gets a touch more reach — the "needle" emphasis
    const tip = filled && i === filledCount - 1;
    const ro = tip ? rOut + 3 : rOut;
    const x1 = cx + rIn * Math.cos(mid);
    const y1 = cy - rIn * Math.sin(mid);
    const x2 = cx + ro * Math.cos(mid);
    const y2 = cy - ro * Math.sin(mid);
    // stroke width from the slot's arc length at mid radius, minus the gap
    const wPx = ((span - GAP) * Math.PI / 180) * ((rIn + ro) / 2);
    return (
      <line
        key={i}
        x1={r2(x1)} y1={r2(y1)} x2={r2(x2)} y2={r2(y2)}
        stroke={rampColor(t)}
        strokeOpacity={filled ? 1 : 0.16}
        strokeWidth={r2(Math.max(3, wPx))}
        strokeLinecap="round"
      />
    );
  };

  // threshold tick — a thin radial line just outside the ring (never drawn on an empty
  // meter — there is nothing measured yet for it to be relative to)
  let tick = null;
  if (!empty && threshold != null) {
    const tp = Math.max(0, Math.min(1, threshold / 100));
    const a = (180 - tp * 180) * (Math.PI / 180);
    const x1 = cx + (rOut + 4) * Math.cos(a);
    const y1 = cy - (rOut + 4) * Math.sin(a);
    const x2 = cx + (rOut + 9) * Math.cos(a);
    const y2 = cy - (rOut + 9) * Math.sin(a);
    tick = (
      <line x1={r2(x1)} y1={r2(y1)} x2={r2(x2)} y2={r2(y2)}
        stroke="var(--text-3)" strokeWidth={2} strokeLinecap="round" />
    );
  }

  const numText = empty ? '—' : (display ?? (Number(value) || 0).toFixed(1));
  const unitText = empty ? 'Not yet assessed' : label;

  return (
    <div className={`iv-arcmeter${empty ? ' iv-arcmeter--empty' : ''}`} style={{ width: W }}>
      <svg width={W} height={H + 4} viewBox={`0 0 ${W} ${H + 4}`} role="img"
        aria-label={empty ? 'Not yet assessed' : `${display ?? (Number(value) || 0).toFixed(1)} of ${max}`}>
        {Array.from({ length: segments }, (_, i) => bar(i))}
        {tick}
      </svg>
      <div className="iv-arcmeter__num">{numText}</div>
      {unitText && <div className="iv-arcmeter__unit">{unitText}</div>}
      {!empty && caption && <div className="iv-arcmeter__cap">{caption}</div>}
    </div>
  );
}
