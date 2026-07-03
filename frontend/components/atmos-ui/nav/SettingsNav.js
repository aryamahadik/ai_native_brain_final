'use client';
// SettingsNav — `.pset-nav` / `.pset-item` (app.css). Sticky local nav for
// settings / product-detail. Active = --fill-2 bg + ink (NO left marker, NOT orange).
// `danger` variant for destructive entries.
import React from 'react';
import Icon from '../Icon';

export default function SettingsNav({ items = [], value, onChange, className = '', ...rest }) {
  return (
    <div className={['pset-nav', className].filter(Boolean).join(' ')} {...rest}>
      {items.map((it) => {
        const val = it.value ?? it.label;
        const active = val === value;
        const cls = ['pset-item', active && 'pset-item--active', it.danger && 'pset-item--danger'].filter(Boolean).join(' ');
        return (
          <button key={val} type="button" className={cls} onClick={() => onChange && onChange(val)}>
            {it.icon && <Icon name={it.icon} size={15} />}
            {it.label}
            {it.badge != null && <span className="pset-item__badge">{it.badge}</span>}
          </button>
        );
      })}
    </div>
  );
}
