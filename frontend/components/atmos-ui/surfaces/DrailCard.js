'use client';
// DrailCard — `.drail` / `.drail__card` (app.css). Sticky 322px detail rail.
//   flat  → drops border/padding (flat on the canvas, hairline dividers only)
//   boxed → forces white bg (a panel/box under the page)
// See DESIGN-RULES §Box vs flat. Compose multiple <DrailCard.Card> inside <DrailCard>.
import React from 'react';

export default function DrailCard({ flat = false, boxed = false, className = '', children, ...rest }) {
  const cls = ['drail', flat && 'drail--flat', boxed && 'drail--boxed', className].filter(Boolean).join(' ');
  return <div className={cls} {...rest}>{children}</div>;
}

export function DrailSection({ className = '', children, ...rest }) {
  return <div className={['drail__card', className].filter(Boolean).join(' ')} {...rest}>{children}</div>;
}

DrailCard.Section = DrailSection;
