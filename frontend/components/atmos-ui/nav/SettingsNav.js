'use client';
import React from 'react';
import Icon from '../Icon';

export default function SettingsNav({ items = [], value, onChange, className = '', ...rest }) {
  return (
    <div  {...rest}>
      {items.map((it) => {
        const val = it.value ?? it.label;
        const active = val === value;
        const cls = ['pset-item', active && 'pset-item--active', it.danger && 'pset-item--danger'].filter(Boolean).join(' ');
        return (
          <button key={val} type="button"  onClick={() => onChange && onChange(val)}>
            {it.icon && <Icon name={it.icon} size={15} />}
            {it.label}
            {it.badge != null && <span >{it.badge}</span>}
          </button>
        );
      })}
    </div>
  );
}
