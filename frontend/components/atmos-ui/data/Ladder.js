'use client';
// Ladder — `UI.ladder(done,total,current)` + `.ladder` (atmosphor.css). The
// signature segmented step-ladder progress motif. `current` highlights the next seg.
import React from 'react';

export default function Ladder({ done = 0, total = 0, current = false, sm = false, className = '' }) {
  const segs = [];
  for (let i = 0; i < total; i++) {
    const cls = i < done ? 'ladder__seg--done' : (i === done && current ? 'ladder__seg--current' : '');
    segs.push(<span key={i} className={['ladder__seg', cls].filter(Boolean).join(' ')} />);
  }
  return <span className={['ladder', sm && 'ladder--sm', className].filter(Boolean).join(' ')}>{segs}</span>;
}
