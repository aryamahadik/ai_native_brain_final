'use client';
// MergedList — DESIGN-RULES §Lists: a homogeneous vertical stack of the SAME
// repeated row renders as ONE box with internal hairline dividers, NOT separate
// floating cards. Generic `.au-list` (local.css). Pass `className` to use a
// context-specific list class (.hyplist/.sol-list/.cluster-list) instead.
//   JOIN: solution candidates, signal clusters, hypothesis rows, notifications, tables.
//   KEEP SEPARATE: grids/tiles, chart canvases, distinct semantic sections.
import React from 'react';

export default function MergedList({ className = '', children, ...rest }) {
  return <div className={['au-list', className].filter(Boolean).join(' ')} {...rest}>{children}</div>;
}
