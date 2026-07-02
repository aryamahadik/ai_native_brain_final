'use client';
// Cluster / ClusterList — `.cluster` / `.cluster-list` (views.css). Labeled
// bar-chart rows (Identify signal clusters). `related` marks it with the accent dot;
// `bars` renders the `.cluster__bars` 7-day trend. Refined further during the
// Identify screen migration; this is the reusable shell.
import React from 'react';

export function ClusterList({ className = '', children, ...rest }) {
  return <div className={['cluster-list', className].filter(Boolean).join(' ')} {...rest}>{children}</div>;
}

export default function Cluster({ title, related = false, bars, count, className = '', children, ...rest }) {
  return (
    <div className={['cluster', className].filter(Boolean).join(' ')} {...rest}>
      <div className="cluster__head">
        <span className="cluster__t">
          {related && <span className="dot dot--accent" />}
          {title}
        </span>
        {count != null && <span className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>{count}</span>}
      </div>
      {bars && (
        <span className="cluster__bars" title="7-day trend">
          {bars.map((b, i) => <i key={i} style={{ height: (b + 3) + 'px' }} />)}
        </span>
      )}
      {children}
    </div>
  );
}
