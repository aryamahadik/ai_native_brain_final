'use client';
// States — `.empty` / `.thinking` / `.spin` / `.skel` (atmosphor.css / app.css).
//   EmptyState — dashed-frame icon + muted text.
//   Thinking   — the bobbing accent-dots "agent thinking" state.
//   Spinner    — a spinning glyph.
//   Skeleton   — shimmer placeholder.
import React from 'react';
import Icon from '../Icon';

export function EmptyState({ icon = 'inbox', title, children, className = '', ...rest }) {
  return (
    <div className={['empty', className].filter(Boolean).join(' ')} {...rest}>
      <span className="empty__icon"><Icon name={icon} size={20} /></span>
      {title && <h3>{title}</h3>}
      {children && <div>{children}</div>}
    </div>
  );
}

export function Thinking({ className = '', ...rest }) {
  return <span className={['thinking', className].filter(Boolean).join(' ')} {...rest}><i /><i /><i /></span>;
}

export function Spinner({ size = 16, icon = 'refresh', className = '', ...rest }) {
  return <Icon name={icon} size={size} className={['spin', className].filter(Boolean).join(' ')} {...rest} />;
}

export function Skeleton({ width, height = 14, className = '', style, ...rest }) {
  return <span className={['skel', className].filter(Boolean).join(' ')} style={{ display: 'block', width: width || '100%', height, ...style }} {...rest} />;
}
