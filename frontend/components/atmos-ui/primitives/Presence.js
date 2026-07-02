'use client';
// Presence — `.pres--online/away/dnd/offline` (views.css). 8px status dot
// (success/warn/danger/text-3). Attach to an Avatar or a status row.
import React from 'react';

const STATUS = { online: 'pres--online', away: 'pres--away', dnd: 'pres--dnd', offline: 'pres--offline' };

export default function Presence({ status = 'online', className = '', ...rest }) {
  const cls = ['pres', STATUS[status] || 'pres--offline', className].filter(Boolean).join(' ');
  return <span className={cls} {...rest} />;
}
