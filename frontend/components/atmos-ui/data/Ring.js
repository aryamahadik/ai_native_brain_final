'use client';
// Ring — `UI.ring(value)` port. Small accent progress ring. value 0..1.
import React from 'react';
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

export default function Ring({ value, size = 38, stroke = 4 }) {
  const r = (size - stroke) / 2, c = size / 2, circ = 2 * Math.PI * r;
  const v = clamp(value, 0, 1);
  return (
    <></>
  );
}
