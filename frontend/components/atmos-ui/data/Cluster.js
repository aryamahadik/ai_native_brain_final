'use client';
import React from 'react';

export function ClusterList({ className = '', children, ...rest }) {
  return <div  {...rest}>{children}</div>;
}

export default function Cluster({ title, related = false, bars, count, className = '', children, ...rest }) {
  return (
    <div  {...rest}>
      <div >
        <span >
          {related && <span  />}
          {title}
        </span>
        {count != null && <span  >{count}</span>}
      </div>
      {bars && (
        <span  title="7-day trend">
          {bars.map((b, i) => <i key={i}  />)}
        </span>
      )}
      {children}
    </div>
  );
}
