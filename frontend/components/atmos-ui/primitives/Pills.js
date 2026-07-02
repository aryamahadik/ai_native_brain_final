'use client';
import React from 'react';

const STATUS_TONE = { default: '', ok: 'status-pill--ok', off: 'status-pill--off' };

export function StatusPill({ tone = 'default', className = '', children, ...rest }) {
  const cls = ['status-pill', STATUS_TONE[tone] || '', className].filter(Boolean).join(' ');
  return <span  {...rest}>{children}</span>;
}

export function PillFlag({ accent = false, dot, className = '', children, ...rest }) {
  const cls = ['pill-flag', accent && 'pill-flag--accent', className].filter(Boolean).join(' ');
  return (
    <span  {...rest}>
      {dot && <span   />}
      {children}
    </span>
  );
}

export function Label({ className = '', children, ...rest }) {
  return <span  {...rest}>{children}</span>;
}

export function TaskChip({ color, className = '', style, children, ...rest }) {
  const cls = ['tchip', className].filter(Boolean).join(' ');
  return (
    <span   {...rest}>{children}</span>
  );
}
