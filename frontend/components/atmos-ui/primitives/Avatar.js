'use client';
// Avatar — `UI.avatar(name)` port. DiceBear 'micah' seeded by name, colored bg,
// initials fallback (`.avatar__ini` under `.avatar__img`; the img covers the
// initials, which show only if it fails to load). Carries `data-pname` so the
// global person-click handler (wired with PersonCard) opens the profile in place
// — people NEVER navigate. Sizes xs/sm/(base 24)/lg/xl.
import React from 'react';

export const AV_COLORS = ['#d0673f', '#3f7fd0', '#2f9e63', '#9a5cb8', '#c1435a', '#cf8f2b', '#0e9488', '#7c5cff'];
export function avColor(name) {
  let s = 0;
  for (let i = 0; i < (name || '').length; i++) s += name.charCodeAt(i);
  return AV_COLORS[s % AV_COLORS.length];
}
export function initials(name) {
  const p = (name || '?').trim().split(/\s+/);
  return ((p[0] || '')[0] || '').toUpperCase() + (p[1] ? p[1][0].toUpperCase() : '');
}

const SIZE = { xs: 'avatar--xs', sm: 'avatar--sm', md: '', lg: 'avatar--lg', xl: 'avatar--xl' };

export default function Avatar({ name, size = 'md', src, person, className = '', style, ...rest }) {
  const col = avColor(name);
  const url = src || `https://api.dicebear.com/9.x/micah/svg?seed=${encodeURIComponent(name || '?')}&backgroundColor=${col.replace('#', '')}&radius=50`;
  const cls = ['avatar', SIZE[size] || '', className].filter(Boolean).join(' ');
  return (
    <span
      className={cls}
      style={{ background: col, ...style }}
      title={name}
      data-pname={name}
      data-person={person || undefined}
      {...rest}
    >
      <img
        className="avatar__img"
        src={url}
        alt=""
        loading="lazy"
        onError={(e) => { e.currentTarget.style.display = 'none'; }}
      />
      <span className="avatar__ini">{initials(name)}</span>
    </span>
  );
}

// AvatarStack — overlapping row (−7px). Pass `names` for a quick stack or children.
export function AvatarStack({ names, size = 'sm', className = '', children, ...rest }) {
  return (
    <span className={['avatar-stack', className].filter(Boolean).join(' ')} {...rest}>
      {names ? names.map((n) => <Avatar key={n} name={n} size={size} />) : children}
    </span>
  );
}
