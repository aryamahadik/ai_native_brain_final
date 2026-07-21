'use client';
// Button — CSS `.btn` (atmosphor.css). Two registers + variants, verbatim classes.
//   register: box (default `--r-sm` — the tight control radius, deliberately crisper than the
//             softer card radius `--r-lg`) for dense operator surfaces · pill (`--r-pill`)
//             for human-facing / primary / onboarding flows.
//   variant:  default(box, bordered) · primary(--ink-panel) · accent(--accent, the
//             ONE CTA) · ghost(recedes) · danger(--danger).
//   size:     sm(26px) · md(30px, default) · lg(36px).
// Icons are 14px inside a .btn (CSS enforces .btn svg{14px}); pass a name or node.
// One solid action per context — see DESIGN-RULES §Buttons.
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
    <button ref={ref} type={type} className={cls} {...rest}>
      {renderIcon(icon, 14)}
      {children}
      {renderIcon(iconRight, 14)}
    </button>
  );
});

export default Button;
