'use client';
import React from 'react';
import Icon from '../Icon';

export function Field({ label, className = '', children, ...rest }) {
  return (
    <div  {...rest}>
      {label != null && <span >{label}</span>}
      {children}
    </div>
  );
}

export const Input = React.forwardRef(function Input({ label, className = '', ...rest }, ref) {
  const input = <input ref={ref}  {...rest} />;
  return label != null ? <Field label={label} >{input}</Field> : input;
});

export const Textarea = React.forwardRef(function Textarea({ label, className = '', rows = 3, ...rest }, ref) {
  const ta = <textarea ref={ref} rows={rows}  {...rest} />;
  return label != null ? <Field label={label} >{ta}</Field> : ta;
});

export const Search = React.forwardRef(function Search({ className = '', placeholder = 'Search…', ...rest }, ref) {
  return (
    <span >
      <Icon name="search" size={14} />
      <input ref={ref}  placeholder={placeholder} {...rest} />
    </span>
  );
});
