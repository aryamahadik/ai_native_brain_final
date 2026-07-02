'use client';
import React from 'react';

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

export default function Gauge({ value, size = 132, stroke = 9, label = 'CONFIDENCE', display, color }) {
  const r = (size - stroke) / 2, cx = size / 2, cy = size / 2;
  const circ = Math.PI * r; // semicircle length
  const v = clamp(value, 0, 1);
  const col = color || (v >= 0.66 ? 'var(--accent)' : v >= 0.4 ? 'var(--warn)' : 'var(--text-3)');
  const arc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const h = Math.ceil(size / 2) + stroke;
  const disp = display != null ? display : v.toFixed(2);
  return (
    <div  >
      <></>
      <div  >
        <div >{disp}</div>
        <div >{label}</div>
      </div>
    </div>
  );
}
