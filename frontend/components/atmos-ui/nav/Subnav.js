'use client';
// Subnav — `UI.subnavShell` / `UI.subItem` (ui.js) + `.subnav*` / `.subitem*`
// (app.css). The 236px contextual rail: head (title/sub + actions), scrolling body
// of SubItems (icon/avatar + label + meta + badge), optional foot. Active = --fill-2
// bg + ink (NO left marker, NOT orange).
import React from 'react';
import Icon from '../Icon';
import Avatar from '../primitives/Avatar';
import { Avatar as RealAvatar } from '@/lib/avatars';

export function SubnavShell({ title, sub, actions, foot, className = '', children, ...rest }) {
  return (
    <div className={['subnav', className].filter(Boolean).join(' ')} {...rest}>
      <div className="subnav__head">
        <div className="subnav__title">
          {sub && <span className="subnav__sub">{sub}</span>}
          <span className="subnav__t">{title}</span>
        </div>
        {actions}
      </div>
      <div className="subnav__body">{children}</div>
      {foot && <div className="subnav__foot">{foot}</div>}
    </div>
  );
}

export function SubnavGroup({ children }) {
  return <div className="subnav__group">{children}</div>;
}

// compact large counts so a circular badge never overflows: 1200 → 1.2K, 1500000 → 1.5M
function fmtBadge(v) {
  if (typeof v !== 'number' || !isFinite(v)) return v;
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toFixed(a % 1e6 ? 1 : 0).replace(/\.0$/, '') + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(a % 1e3 ? 1 : 0).replace(/\.0$/, '') + 'K';
  return String(v);
}

export function SubItem({ label, icon, avatar, avatarId, avatarSeed, meta, badge, badgeAccent = false, active = false, className = '', ...rest }) {
  const hasReal = avatarId !== undefined && avatarId !== null;
  return (
    <div className={['subitem', active && 'subitem--active', className].filter(Boolean).join(' ')} {...rest}>
      {hasReal ? <span className="subitem__icon"><RealAvatar id={avatarId} seed={avatarSeed || avatar || label} size={20} rounded style={{ borderRadius: '50%' }} /></span>
        : avatar ? <span className="subitem__icon"><Avatar name={avatar} size="sm" /></span>
        : icon ? <span className="subitem__icon"><Icon name={icon} size={16} /></span> : null}
      <span className="subitem__main">
        <span className="subitem__t">{label}</span>
        {meta && <span className="subitem__meta">{meta}</span>}
      </span>
      {badge != null && <span className={['subitem__badge', badgeAccent && 'subitem__badge--accent'].filter(Boolean).join(' ')}>{fmtBadge(badge)}</span>}
    </div>
  );
}

export default SubnavShell;
