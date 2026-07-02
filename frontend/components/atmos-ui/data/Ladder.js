'use client';
import React from 'react';

export default function Ladder({ done = 0, total = 0, current = false, sm = false, className = '' }) {
  const segs = [];
  for (let i = 0; i < total; i++) {
    const cls = i < done ? 'ladder__seg--done' : (i === done && current ? 'ladder__seg--current' : '');
    segs.push(<span key={i}  />);
  }
  return <span >{segs}</span>;
}
