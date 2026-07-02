'use client';
// SegmentedControl — `.seg` / `.seg__item` (atmosphor.css). Pill track; the active
// item goes solid `--ink-panel` (box variant → `.seg--box`, active gets a white
// raised tile). Controlled view switch (Board/List/Table). Options may carry an icon.
import React from 'react';
import Icon from '../Icon';

export default function SegmentedControl({ options = [], value, onChange, box = false, className = '', ...rest }) {
  const cls = ['seg', box && 'seg--box', className].filter(Boolean).join(' ');
  return (
    <div className={cls} role="tablist" {...rest}>
      {options.map((o) => {
        const val = o.value ?? o.label;
        const active = val === value;
        return (
          <button
            key={val}
            type="button"
            role="tab"
            aria-selected={active}
            className={`seg__item${active ? ' seg__item--active' : ''}`}
            onClick={() => onChange && onChange(val)}
          >
            {o.icon && <Icon name={o.icon} size={14} />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
