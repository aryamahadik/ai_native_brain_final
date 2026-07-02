'use client';
// Spark — `UI.spark(values,{interactive,labels,format})` + `.spark` (app.css).
// Line sparkline; interactive adds a hover crosshair + dot + tooltip tracking the
// line (the value at each "section" of the graph). Hover handled locally in React.
import React, { useMemo, useRef, useState } from 'react';

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

export default function Spark({ values = [], w = 90, h = 26, color = 'var(--accent)', interactive = false, labels, format }) {
  const ref = useRef(null);
  const [idx, setIdx] = useState(-1);

  const { pts, pdata } = useMemo(() => {
    const max = Math.max.apply(null, values), min = Math.min.apply(null, values);
    const rng = (max - min) || 1;
    const coords = values.map((v, i) => {
      const x = values.length > 1 ? (i / (values.length - 1) * w) : w / 2;
      const y = h - ((v - min) / rng) * (h - 3) - 1.5;
      return { x, y };
    });
    const fmt = format || ((v) => String(v));
    return {
      pts: coords.map((c) => c.x.toFixed(1) + ',' + c.y.toFixed(1)).join(' '),
      pdata: coords.map((c, i) => ({
        x: c.x / w, y: c.y / h, v: fmt(values[i], i),
        l: (labels && labels[i]) || `${i + 1} / ${values.length}`,
      })),
    };
  }, [values, w, h, labels, format]);

  const svg = (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} fill="none">
      <polyline points={pts} stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  if (!interactive) return svg;

  const onMove = (e) => {
    const el = ref.current; if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    let best = Infinity, bi = 0;
    for (let i = 0; i < pdata.length; i++) { const d = Math.abs(pdata[i].x - frac); if (d < best) { best = d; bi = i; } }
    setIdx(bi);
  };
  const p = idx >= 0 ? pdata[idx] : null;
  const left = p ? p.x * 100 + '%' : 0;

  return (
    <div ref={ref} className={`spark${p ? ' spark--on' : ''}`} onMouseMove={onMove} onMouseLeave={() => setIdx(-1)}>
      {svg}
      <span className="spark__cross" style={{ left }} />
      <span className="spark__dot" style={{ left, top: p ? p.y * 100 + '%' : 0, background: color }} />
      <span className="spark__tip" style={{ left, top: p ? p.y * 100 + '%' : 0 }}>
        {p && <><b>{p.v}</b><span>{p.l}</span></>}
      </span>
    </div>
  );
}
