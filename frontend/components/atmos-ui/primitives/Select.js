'use client';
import React from 'react';
import Icon from '../Icon';
import { useMenu, ItemVisual } from '../overlays/Menu';

export default function Select({
  value, options = [], onChange, placeholder = 'Select', search, searchPlaceholder,
  sm = false, width, icon, className = '', ...rest
}) {
  const openMenu = useMenu();
  const cur = options.find((o) => o.value === value);
  const isSet = value !== '' && value != null;

  const open = (e) => {
    const useSearch = search != null ? search : options.length >= 6;
    openMenu(e.currentTarget, options.map((op) => ({
      label: op.label, sub: op.sub, avatar: op.avatar, brand: op.brand, dot: op.dot, icon: op.icon,
      selected: op.value === value,
      onClick: () => onChange && onChange(op.value),
    })), { search: useSearch, placeholder: searchPlaceholder || `Search ${String(placeholder || 'options').toLowerCase()}…` });
  };

  const cls = ['dd', sm && 'dd--sm', isSet && 'dd--set', className].filter(Boolean).join(' ');
  const lead = cur ? <ItemVisual it={cur} /> : icon ? <span ><Icon name={icon} size={14} /></span> : null;

  return (
    <button type="button"   onClick={open} {...rest}>
      <span >{lead}</span>
      <span >{cur ? cur.label : placeholder}</span>
      <Icon name="chevDown" size={13} />
    </button>
  );
}
