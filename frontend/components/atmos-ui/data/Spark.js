'use client';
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
    <></>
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
    <div ref={ref}  onMouseMove={onMove} onMouseLeave={() => setIdx(-1)}>
      {svg}
      <span   />
      <span   />
      <span  >
        {p && <><b>{p.v}</b><span>{p.l}</span></>}
      </span>
    </div>
  );
}
