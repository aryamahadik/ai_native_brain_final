'use client';

/* AiDotField — the "AI is working HERE" indicator for the Pages section.

   NO TEXT. The surface itself is the message: a fine field of tiny dots covering the ENTIRE box being
   changed, pulsing as a wave that travels across it. (It replaces the old `.pg-ai-think` pill — a
   bordered chip holding 8 fat dots plus a label like "Updating the table with AI…" — which said that
   AI was busy but never showed WHERE, and centred itself in the box regardless of its size.)

   HOW THE WAVE IS MADE (the part worth reading):
     · The grid is MEASURED, not guessed — a ResizeObserver reads the host box and lays out exactly the
       dots that fit at `GAP` spacing, edge to edge. That is what makes it one component for any box:
       a table, a single block, a whole page — with no per-call-site geometry.
     · Each dot's `animation-delay` is a function of its POSITION: `(col + row) * step`, so dots on the
       same diagonal fire together and the pulse sweeps across the field instead of twinkling randomly.
     · The delay is NEGATIVE (the animation starts part-way through, so the whole field is alive on the
       first frame) and taken MODULO the duration, which folds one long diagonal ramp into repeating
       bands — that is what actually reads as a travelling wave rather than a single pass.
     · `step` is derived from the grid, not fixed, so the number of bands on screen stays the same on a
       small block and on a full-page table.

   Cost is kept honest: dots animate OPACITY only (no transform, no `will-change` — thousands of
   promoted layers would cost far more than this animation is worth), spacing widens automatically on a
   large surface so the count stays under MAX_DOTS, and the whole thing is a pure overlay
   (`position:absolute; inset:0; pointer-events:none`) so it never takes layout space or eats clicks.
   Every call site just needs its container to be a positioned ancestor.
   Styles + the keyframe live in pages.css (`.pg-aif*`). */

import { useEffect, useRef, useState } from 'react';

const GAP = 8;          // px between dot centres — a fine field, not a scatter
const MAX_DOTS = 4800;  // ceiling; spacing grows past GAP until the field fits under it
const MAX_GAP = 96;     // how far spacing may widen — high enough that MAX_DOTS is always reachable,
                        // even over a whole-page box (AiDotField also covers a single block / the page)
const DUR = 2.2;        // seconds — MUST match the `pg-aif-wave` keyframe duration in pages.css
const BANDS = 2.6;      // wave crests visible across the field at once (grid-size independent)

export default function AiDotField({ label, className = '', style }) {
  const hostRef = useRef(null);
  const [grid, setGrid] = useState(null);   // { cols, rows }

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) { setGrid(null); return; }
      // widen the spacing until the dot count fits under the ceiling (never tighter than GAP)
      let gap = GAP;
      let cols = Math.max(1, Math.floor(w / gap));
      let rows = Math.max(1, Math.floor(h / gap));
      while (cols * rows > MAX_DOTS && gap < MAX_GAP) {
        gap += 1;
        cols = Math.max(1, Math.floor(w / gap));
        rows = Math.max(1, Math.floor(h / gap));
      }
      setGrid((p) => (p && p.cols === cols && p.rows === rows ? p : { cols, rows }));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    return () => { if (ro) ro.disconnect(); };
  }, []);

  const dots = [];
  if (grid) {
    // seconds of delay per diagonal step, derived so BANDS crests are on screen at any grid size
    const step = (BANDS * DUR) / Math.max(1, grid.cols + grid.rows);
    for (let r = 0; r < grid.rows; r += 1) {
      for (let c = 0; c < grid.cols; c += 1) {
        const delay = -(((c + r) * step) % DUR);
        dots.push(<i key={`${r}_${c}`} className="pg-aif__d" style={{ animationDelay: `${delay.toFixed(3)}s` }} />);
      }
    }
  }

  return (
    <div
      ref={hostRef}
      className={`pg-aif ${className}`.trim()}
      style={style}
      role="status"
      aria-live="polite"
      aria-label={label || 'AI is working'}
    >
      <div
        className="pg-aif__grid"
        aria-hidden="true"
        style={grid ? { gridTemplateColumns: `repeat(${grid.cols}, 1fr)`, gridTemplateRows: `repeat(${grid.rows}, 1fr)` } : undefined}
      >
        {dots}
      </div>
    </div>
  );
}
