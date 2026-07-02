'use client';
import React from 'react';
import Icon from '../Icon';

export default function SegmentedControl({ options = [], value, onChange, box = false, className = '', ...rest }) {
  const cls = ['seg', box && 'seg--box', className].filter(Boolean).join(' ');
  return (
    <div  role="tablist" {...rest}>
      {options.map((o) => {
        const val = o.value ?? o.label;
        const active = val === value;
        return (
          <button
            key={val}
            type="button"
            role="tab"
            aria-selected={active}
            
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
