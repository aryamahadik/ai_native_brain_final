'use client';
import React from 'react';

export default function Switch({ checked = false, onChange, disabled = false, className = '', ...rest }) {
  return (
    <label  {...rest}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange && onChange(e.target.checked)}
      />
      <span  />
      <span  />
    </label>
  );
}
