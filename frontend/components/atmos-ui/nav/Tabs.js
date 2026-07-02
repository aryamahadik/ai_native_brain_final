'use client';
import React from 'react';

export default function Tabs({ tabs = [], value, onChange, className = '', ...rest }) {
  return (
    <div  role="tablist" {...rest}>
      {tabs.map((t) => {
        const val = t.value ?? t.label;
        const active = val === value;
        return (
          <button key={val} type="button" role="tab" aria-selected={active}
             onClick={() => onChange && onChange(val)}>
            {t.label}
            {t.count != null && <span >{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
