'use client';
// KPIs — `.kpis` / `.kpi` (app.css / views.css). Metrics in ONE hairline-separated
// frame divided by border-left, NOT a box per metric. The hero number gets --accent
// (exactly ONE per DESIGN-RULES). `sub` is a ReactNode (delta/status). Do NOT build
// bespoke metric cards — present metrics through this.
import React from 'react';

export function KPI({ label, value, accent = false, sub, className = '', ...rest }) {
  return (
    <div className={['kpi', className].filter(Boolean).join(' ')} {...rest}>
      <span className="kpi__l">{label}</span>
      <span className={['kpi__v', accent && 'kpi__v--accent'].filter(Boolean).join(' ')}>{value}</span>
      {sub}
    </div>
  );
}

export default function KPIs({ items, className = '', children, ...rest }) {
  return (
    <div className={['kpis', className].filter(Boolean).join(' ')} {...rest}>
      {items ? items.map((k, i) => <KPI key={i} {...k} />) : children}
    </div>
  );
}

// Delta helper — `.delta delta--up/--down` (color = good/bad, mono micro).
export function Delta({ dir = 'up', children }) {
  return <span className={`delta delta--${dir}`}>{children}</span>;
}
