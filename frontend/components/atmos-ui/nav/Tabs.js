'use client';
// Tabs — `.tabs` / `.tab` (atmosphor.css). Active = accent underline (2px). Optional
// `.tab__count`. Controlled: value + onChange. (The active state IS accent here —
// this is the sanctioned accent-underline tab, distinct from nav/subnav active.)
import React from 'react';

export default function Tabs({ tabs = [], value, onChange, className = '', ...rest }) {
  return (
    <div className={['tabs', className].filter(Boolean).join(' ')} role="tablist" {...rest}>
      {tabs.map((t) => {
        const val = t.value ?? t.label;
        const active = val === value;
        return (
          <button key={val} type="button" role="tab" aria-selected={active}
            className={`tab${active ? ' tab--active' : ''}`} onClick={() => onChange && onChange(val)}>
            {t.label}
            {t.count != null && <span className="tab__count">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
