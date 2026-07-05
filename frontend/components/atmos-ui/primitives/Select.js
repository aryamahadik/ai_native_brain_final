'use client';
// Select / Dropdown — `UI.dd` port + `.dd` (atmosphor.css). THE only select in the
// app; native <select> is banned. A button that opens the Menu popover; the trigger
// shows the selected option's leading visual (`.dd__lead`) + label. Auto search box
// when ≥6 options (or forced). Controlled: value + onChange(value).
//   option: { value, label, avatar|brand|dot|icon, sub }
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
      label: op.label, sub: op.sub, avatar: op.avatar, avatarId: op.avatarId, avatarSeed: op.avatarSeed,
      brand: op.brand, dot: op.dot, icon: op.icon,
      selected: op.value === value,
      onClick: () => onChange && onChange(op.value),
    })), { search: useSearch, placeholder: searchPlaceholder || `Search ${String(placeholder || 'options').toLowerCase()}…` });
  };

  const cls = ['dd', sm && 'dd--sm', isSet && 'dd--set', className].filter(Boolean).join(' ');
  const lead = cur ? <ItemVisual it={cur} /> : icon ? <span className="dd__i"><Icon name={icon} size={14} /></span> : null;

  return (
    <button type="button" className={cls} style={width ? { minWidth: width } : undefined} onClick={open} {...rest}>
      <span className="dd__lead">{lead}</span>
      <span className="dd__v">{cur ? cur.label : placeholder}</span>
      <Icon name="chevDown" size={13} />
    </button>
  );
}
