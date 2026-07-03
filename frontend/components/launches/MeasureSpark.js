'use client';

import { useRef, useState, useMemo, useCallback } from 'react';
import './MeasureSpark.css';

export default function MeasureSpark({
  values,
  color = 'var(--accent)',
  width = 320,
  height = 78,
  format,
  labels,
}) {
  const ref = useRef(null);
  const [hover, setHover] = useState(null);

  const coords = useMemo(() => {
    const max = Math.max(...values);
    const min = Math.min(...values);
    const rng = max - min || 1;
    return values.map((v, i) => {
      const x = values.length > 1 ? (i / (values.length - 1)) * width : width / 2;
      const y = height - ((v - min) / rng) * (height - 3) - 1.5;
      return { x, y, v };
    });
  }, [values, width, height]);

  const pts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const fmt = format || ((v) => String(v));
  const lbl = labels || values.map((_, i) => (
    i === 0 ? 'baseline' : (i === values.length - 1 ? 'latest' : `reading ${i + 1}`)
  ));

  const onMove = useCallback((e) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    let idx = 0;
    let best = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const d = Math.abs(coords[i].x / width - frac);
      if (d < best) { best = d; idx = i; }
    }
    setHover({
      idx,
      left: (coords[idx].x / width) * 100,
      top: (coords[idx].y / height) * 100,
      v: fmt(coords[idx].v, idx),
      l: lbl[idx],
    });
  }, [coords, fmt, lbl, width, height]);

  return (
    <div
      ref={ref}
      className={`lx-spark${hover ? ' lx-spark--on' : ''}`}
      onMouseMove={onMove}
      onMouseLeave={() => setHover(null)}
    >
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <polyline
          points={pts}
          fill="none"
          stroke={color}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {hover && (
        <>
          <span className="lx-spark-cross" style={{ left: `${hover.left}%` }} />
          <span
            className="lx-spark-dot"
            style={{ left: `${hover.left}%`, top: `${hover.top}%`, background: color }}
          />
          <span className="lx-spark-tip" style={{ left: `${hover.left}%`, top: `${hover.top}%` }}>
            <b>{hover.v}</b><span>{hover.l}</span>
          </span>
        </>
      )}
    </div>
  );
}
