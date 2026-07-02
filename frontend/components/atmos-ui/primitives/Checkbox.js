'use client';
// Checkbox — `.check` / `.check--on` (atmosphor.css). 16×16, radius --r-xs;
// on = --accent + white check glyph. Ink (not orange) is fine for doc checkboxes
// but the ON fill is accent per the reference. Controlled: checked + onChange(next).
import React from 'react';
import Icon from '../Icon';

export default function Checkbox({ checked = false, onChange, disabled = false, className = '', ...rest }) {
  const cls = ['check', checked && 'check--on', className].filter(Boolean).join(' ');
  return (
    <span
      className={cls}
      role="checkbox"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onClick={() => !disabled && onChange && onChange(!checked)}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onChange && onChange(!checked); }
      }}
      {...rest}
    >
      {checked && <Icon name="check" size={11} />}
    </span>
  );
}
