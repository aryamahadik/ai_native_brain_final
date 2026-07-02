'use client';
import React from 'react';
import Icon from '../Icon';

const Chip = React.forwardRef(function Chip(
  { mono = false, active = false, accent = false, onClose, className = '', children, ...rest },
  ref
) {
  const cls = ['chip', mono && 'chip--mono', active && 'chip--active', accent && 'chip--accent', className]
    .filter(Boolean)
    .join(' ');
  return (
    <span ref={ref}  {...rest}>
      {children}
      {onClose && (
        <span
          
          role="button"
          aria-label="Remove"
          onClick={(e) => { e.stopPropagation(); onClose(e); }}
        >
          <Icon name="x" size={12} />
        </span>
      )}
    </span>
  );
});

export default Chip;
