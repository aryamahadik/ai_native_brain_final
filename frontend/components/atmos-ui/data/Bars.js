'use client';
// Bars — `UI.bars(values,{highlight})` port. Mini bar sparkline; the last
// `highlight` bars are accent, the rest muted.
import React from 'react';

export default function Bars({ values = [], w = 4, gap = 3, h = 24, highlight }) {
  const max = Math.max.apply(null, values.concat([1]));
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap, height: h }}>
      {values.map((val, i) => {
        const bh = Math.max(2, (val / max) * h);
        const isHi = highlight != null ? i >= values.length - highlight : false;
        return <i key={i} style={{ width: w, height: bh, borderRadius: 1, background: isHi ? 'var(--accent)' : 'var(--fill-2)' }} />;
      })}
    </div>
  );
}
