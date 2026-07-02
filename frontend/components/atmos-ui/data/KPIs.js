'use client';
import React from 'react';

export function KPI({ label, value, accent = false, sub, className = '', ...rest }) {
  return (
    <div  {...rest}>
      <span >{label}</span>
      <span >{value}</span>
      {sub}
    </div>
  );
}

export default function KPIs({ items, className = '', children, ...rest }) {
  return (
    <div  {...rest}>
      {items ? items.map((k, i) => <KPI key={i} {...k} />) : children}
    </div>
  );
}

// Delta helper — `.delta delta--up/--down` (color = good/bad, mono micro).
export function Delta({ dir = 'up', children }) {
  return <span >{children}</span>;
}
