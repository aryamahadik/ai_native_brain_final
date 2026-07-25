'use client';

/* AiDotField — the "AI is working here" indicator for the Pages section.

   It replaces the old `.pg-ai-think` PILL (a bordered chip holding 8 dots + a text label such as
   "Updating the table with AI…", duplicated as `AiThinking` in PageEditor and `AiThinkOverlay` in
   PageDatabase). The chip reported that AI was busy; it never showed WHERE. This shows where:

     · NO label — the surface itself is the message.
     · Very small dots (3px), laid out edge-to-edge across the ENTIRE box being changed.
     · The blink travels as a WAVE: each dot's animation-delay is a function of (col + row), so the
       pulse sweeps diagonally across the field instead of the old left-to-right 1-D stagger.

   The grid is measured, not guessed: a ResizeObserver reads the host box and renders exactly the
   dots that fit. That is what makes it a FIELD over any box — a table, a single block, a whole
   page — with one component and no per-call-site geometry. Spacing widens automatically on a big
   surface so the dot count stays bounded (MAX_DOTS) and the animation stays cheap.

   It is a pure overlay (`position:absolute; inset:0; pointer-events:none`) — every call site just
   needs its container to be a positioned ancestor. Styles live in pages.css (`.pg-aif*`). */

import { useEffect, useRef, useState } from 'react';

const BASE_GAP = 26;    // px between dot centres on a small box
const MAX_DOTS = 900;   // hard ceiling — spacing grows until the field fits under it
const DUR = 1.9;        // seconds, must match the `pg-aif-wave` keyframe duration in pages.css
const STEP = 0.085;     // seconds of delay per diagonal step — sets the wave's apparent speed

export default function AiDotField({ label, className = '', style }) {
  const hostRef = useRef(null);
  const [grid, setGrid] = useState(null);   // { cols, rows, gap }

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) { setGrid(null); return; }
      // widen the spacing until the dot count fits under the ceiling (never below BASE_GAP)
      let gap = BASE_GAP;
      let cols = Math.max(1, Math.floor(w / gap));
      let rows = Math.max(1, Math.floor(h / gap));
      while (cols * rows > MAX_DOTS && gap < 96) {
        gap += 6;
        cols = Math.max(1, Math.floor(w / gap));
        rows = Math.max(1, Math.floor(h / gap));
      }
      setGrid((p) => (p && p.cols === cols && p.rows === rows && p.gap === gap ? p : { cols, rows, gap }));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    return () => { if (ro) ro.disconnect(); };
  }, []);

  const dots = [];
  if (grid) {
    for (let r = 0; r < grid.rows; r += 1) {
      for (let c = 0; c < grid.cols; c += 1) {
        // A NEGATIVE delay starts the animation already part-way through, so the whole field is
        // alive on the first frame (no empty ramp-in). Taking it modulo the duration turns the
        // single long diagonal ramp into repeating bands — that is what reads as a travelling wave.
        const delay = -((((c + r) * STEP) % DUR)).toFixed(3);
        dots.push(<i key={`${r}_${c}`} className="pg-aif__d" style={{ animationDelay: `${delay}s` }} />);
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
