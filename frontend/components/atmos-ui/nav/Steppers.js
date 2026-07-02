'use client';
import React from 'react';
import Icon from '../Icon';

// horizontal numbered phase stepper (Identify → Validate → Decide → Act → Measure)
export function PhaseNav({ phases = [], value, onChange, className = '', ...rest }) {
  return (
    <div  {...rest}>
      {phases.map((p, i) => {
        const val = p.value ?? p.label;
        const state = p.state || (val === value ? 'active' : '');
        const cls = ['phasetab', state && `phasetab--${state}`].filter(Boolean).join(' ');
        return (
          <button key={val} type="button"  onClick={() => onChange && onChange(val)}>
            <span >{p.done ? <Icon name="check" size={10} /> : (p.num ?? i + 1)}</span>
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

// vertical dot+line progress rail
export function StepRail({ steps = [], onSelect, className = '', ...rest }) {
  return (
    <div  {...rest}>
      {steps.map((s, i) => {
        const state = s.state || '';
        const last = i === steps.length - 1;
        return (
          <div key={s.value ?? s.label ?? i}  onClick={() => onSelect && onSelect(s.value ?? s.label)}>
            <span >
              <span >{state === 'done' ? <Icon name="check" size={11} /> : (s.num ?? i + 1)}</span>
              {!last && <span  />}
            </span>
            <span >
              <span >{s.label}</span>
              {s.meta && <span >{s.meta}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}
