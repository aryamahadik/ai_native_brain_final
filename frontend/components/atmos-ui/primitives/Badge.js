'use client';
// Badge — count bubble (app.css `.subitem__badge`, +`--accent` for attention).
// Mono micro. Nav/Subnav render their own badge inline; this is the standalone
// count bubble for lists/tabs. Accent only when it's a genuine attention signal.
import React from 'react';

export default function Badge({ accent = false, className = '', children, ...rest }) {
  const cls = ['subitem__badge', accent && 'subitem__badge--accent', className].filter(Boolean).join(' ');
  return <span className={cls} {...rest}>{children}</span>;
}
