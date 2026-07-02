'use client';
import React from 'react';
import Icon from '../Icon';

const VARIANT = { default: '', primary: 'btn--primary', accent: 'btn--accent', ghost: 'btn--ghost', danger: 'btn--danger' };
const SIZE = { sm: 'btn--sm', md: '', lg: 'btn--lg' };

function renderIcon(icon, size) {
  if (!icon) return null;
  return typeof icon === 'string' ? <Icon name={icon} size={size} /> : icon;
}

const Button = React.forwardRef(function Button(
  { variant = 'default', size = 'md', pill = false, icon, iconRight, className = '', children, type = 'button', ...rest },
  ref
) {
  const cls = ['btn', VARIANT[variant] || '', SIZE[size] || '', pill ? 'btn--pill' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <button ref={ref} type={type}  {...rest}>
      {renderIcon(icon, 14)}
      {children}
      {renderIcon(iconRight, 14)}
    </button>
  );
});

export default Button;
