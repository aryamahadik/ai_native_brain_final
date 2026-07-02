'use client';
// Small state markers (atmosphor.css / views.css / act.css), verbatim classes:
//   StatusPill  `.status-pill`  — neutral state pill (tone ok/off).
//   PillFlag    `.pill-flag`    — flag pill, optional leading dot; accent variant.
//   Label       `.lbl`          — tiny mono-ish label pill (Act board).
//   TaskChip    `.tchip`        — Act-board typed chip, colored via `--tc` + color-mix.
// These are DISTINCT from Chip (a filter/selectable tag). Small, uppercase-ish.
import React from 'react';

const STATUS_TONE = { default: '', ok: 'status-pill--ok', off: 'status-pill--off' };

export function StatusPill({ tone = 'default', className = '', children, ...rest }) {
  const cls = ['status-pill', STATUS_TONE[tone] || '', className].filter(Boolean).join(' ');
  return <span className={cls} {...rest}>{children}</span>;
}

export function PillFlag({ accent = false, dot, className = '', children, ...rest }) {
  const cls = ['pill-flag', accent && 'pill-flag--accent', className].filter(Boolean).join(' ');
  return (
    <span className={cls} {...rest}>
      {dot && <span className="dot" style={typeof dot === 'string' ? { background: dot } : undefined} />}
      {children}
    </span>
  );
}

export function Label({ className = '', children, ...rest }) {
  return <span className={['lbl', className].filter(Boolean).join(' ')} {...rest}>{children}</span>;
}

export function TaskChip({ color, className = '', style, children, ...rest }) {
  const cls = ['tchip', className].filter(Boolean).join(' ');
  return (
    <span className={cls} style={color ? { '--tc': color, ...style } : style} {...rest}>{children}</span>
  );
}
