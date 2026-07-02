'use client';
import React from 'react';

export default function Badge({ accent = false, className = '', children, ...rest }) {
  const cls = ['subitem__badge', accent && 'subitem__badge--accent', className].filter(Boolean).join(' ');
  return <span  {...rest}>{children}</span>;
}
