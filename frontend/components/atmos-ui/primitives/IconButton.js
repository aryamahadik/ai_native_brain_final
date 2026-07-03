'use client';
// IconButton — `.btn.btn--icon` → 30×30 circular icon-only button (26×26 when
// size="sm"). Pair variant="ghost" for toolbar / close actions. Verbatim classes.
import React from 'react';
import Icon from '../Icon';

const VARIANT = { default: '', primary: 'btn--primary', accent: 'btn--accent', ghost: 'btn--ghost', danger: 'btn--danger' };
const SIZE = { sm: 'btn--sm', md: '' };

const IconButton = React.forwardRef(function IconButton(
  { icon, variant = 'default', size = 'md', className = '', type = 'button', children, ...rest },
  ref
) {
  const cls = ['btn', 'btn--icon', VARIANT[variant] || '', SIZE[size] || '', className].filter(Boolean).join(' ');
  return (
    <button ref={ref} type={type} className={cls} {...rest}>
      {typeof icon === 'string' ? <Icon name={icon} size={15} /> : icon}
      {children}
    </button>
  );
});

export default IconButton;
