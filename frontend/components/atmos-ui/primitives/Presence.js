'use client';
import React from 'react';

const STATUS = { online: 'pres--online', away: 'pres--away', dnd: 'pres--dnd', offline: 'pres--offline' };

export default function Presence({ status = 'online', className = '', ...rest }) {
  const cls = ['pres', STATUS[status] || 'pres--offline', className].filter(Boolean).join(' ');
  return <span  {...rest} />;
}
