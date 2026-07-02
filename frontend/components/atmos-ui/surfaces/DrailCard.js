'use client';
import React from 'react';

export default function DrailCard({ flat = false, boxed = false, className = '', children, ...rest }) {
  const cls = ['drail', flat && 'drail--flat', boxed && 'drail--boxed', className].filter(Boolean).join(' ');
  return <div  {...rest}>{children}</div>;
}

export function DrailSection({ className = '', children, ...rest }) {
  return <div  {...rest}>{children}</div>;
}

DrailCard.Section = DrailSection;
