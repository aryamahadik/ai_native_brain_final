'use client';
// Text inputs — `.field` / `.label` / `.input` / `.textarea` / `.search` (atmosphor.css).
// 32px, radius --r, bg --field; focus = --accent border + --accent-weak ring.
// Controlled: value + onChange(event) (native input semantics). No native <select>.
import React from 'react';
import Icon from '../Icon';

// label + control column (gap 6px)
export function Field({ label, className = '', children, ...rest }) {
  return (
    <div className={['field', className].filter(Boolean).join(' ')} {...rest}>
      {label != null && <span className="label">{label}</span>}
      {children}
    </div>
  );
}

export const Input = React.forwardRef(function Input({ label, className = '', ...rest }, ref) {
  const input = <input ref={ref} className={['input', label ? '' : className].filter(Boolean).join(' ')} {...rest} />;
  return label != null ? <Field label={label} className={className}>{input}</Field> : input;
});

export const Textarea = React.forwardRef(function Textarea({ label, className = '', rows = 3, ...rest }, ref) {
  const ta = <textarea ref={ref} rows={rows} className={['textarea', label ? '' : className].filter(Boolean).join(' ')} {...rest} />;
  return label != null ? <Field label={label} className={className}>{ta}</Field> : ta;
});

// input with a leading search glyph (padding-left:30px via `.search .input`)
export const Search = React.forwardRef(function Search({ className = '', placeholder = 'Search…', ...rest }, ref) {
  return (
    <span className={['search', className].filter(Boolean).join(' ')}>
      <Icon name="search" size={14} />
      <input ref={ref} className="input" placeholder={placeholder} {...rest} />
    </span>
  );
});
