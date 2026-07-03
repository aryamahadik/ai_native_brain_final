'use client';
// Gauge — `UI.gauge(value,{label,display,color})` + `.gauge` (app.css). Half-gauge
// (confidence): accent arc ≥.66, warn ≥.4, else muted. value 0..1. Pass `gradient`
// to stroke the value arc with the theme accent gradient (--accent → --accent-2).
import React, { useId } from 'react';

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

export default function Gauge({ value, size = 132, stroke = 9, label = 'CONFIDENCE', display, color, gradient }) {
  const r = (size - stroke) / 2, cx = size / 2, cy = size / 2;
  const circ = Math.PI * r; // semicircle length
  const v = clamp(value, 0, 1);
  const col = color || (v >= 0.66 ? 'var(--accent)' : v >= 0.4 ? 'var(--warn)' : 'var(--text-3)');
  const arc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const h = Math.ceil(size / 2) + stroke;
  const disp = display != null ? display : v.toFixed(2);
  const gid = useId().replace(/[:]/g, '');
  const arcStroke = gradient ? `url(#${gid})` : col;
  return (
    <div className="gauge" style={{ width: size }}>
      <svg width={size} height={h} viewBox={`0 0 ${size} ${h}`}>
        {gradient && (
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="var(--accent)" />
              <stop offset="100%" stopColor="var(--accent-2)" />
            </linearGradient>
          </defs>
        )}
        <path d={arc} fill="none" stroke="var(--fill-2)" strokeWidth={stroke} strokeLinecap="round" />
        <path d={arc} fill="none" stroke={arcStroke} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={circ * (1 - v)} style={{ transition: 'stroke-dashoffset .6s var(--ease)' }} />
      </svg>
      <div className="gauge__num" style={{ top: 'auto', bottom: 2, transform: 'translateX(-50%)' }}>
        <div className="gauge__v">{disp}</div>
        <div className="gauge__l">{label}</div>
      </div>
    </div>
  );
}
