'use client';
// Switch — `.switch` (atmosphor.css). 34×20 track, thumb translates 14px, on = --accent.
// Controlled: checked + onChange(nextChecked). Toggles are orange when on.
import React from 'react';

export default function Switch({ checked = false, onChange, disabled = false, className = '', ...rest }) {
  return (
    <label className={['switch', className].filter(Boolean).join(' ')} {...rest}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange && onChange(e.target.checked)}
      />
      <span className="switch__track" />
      <span className="switch__thumb" />
    </label>
  );
}
