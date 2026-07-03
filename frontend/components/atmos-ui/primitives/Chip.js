'use client';
// Chip — `.chip` (atmosphor.css). Filter/selectable tag, radius --r-pill.
//   mono → `.chip--mono` (mono micro) · active → `.chip--active` (solid ink) ·
//   accent → `.chip--accent` (weak orange) · onClose → `.chip__x` close affordance.
// A chip is a state/filter tag — distinct from a StatusPill. Clickable via onClick.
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
    <span ref={ref} className={cls} {...rest}>
      {children}
      {onClose && (
        <span
          className="chip__x"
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
