'use client';
// Breadcrumb — `.crumb` / `.crumb__link` (app.css). Chevron-separated trail; the
// last item is the current page (plain text).
import React from 'react';
import Icon from '../Icon';

export default function Breadcrumb({ items = [], className = '', ...rest }) {
  return (
    <nav className={['crumb', className].filter(Boolean).join(' ')} {...rest}>
      {items.map((it, i) => {
        const last = i === items.length - 1;
        return (
          <React.Fragment key={i}>
            {i > 0 && <Icon name="chevRight" size={14} style={{ color: 'var(--text-3)' }} />}
            {last || !(it.href || it.onClick)
              ? <span>{it.label}</span>
              : <a className="crumb__link" href={it.href} onClick={it.onClick}>{it.label}</a>}
          </React.Fragment>
        );
      })}
    </nav>
  );
}
