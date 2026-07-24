'use client';
// Avatar — the design-system person primitive.
//
// 2026-07-24: this used to fetch `https://api.dicebear.com/9.x/micah/svg?...` at RUNTIME — one
// network image per avatar. That path is invisible whenever the request is slow, rate-limited,
// blocked, or the user is offline, and it renders a DIFFERENT single style (micah) from the
// premium 100-character bundle every other surface uses (UserAvatar · MasterPanel · livechat ·
// team · settings). Result: avatars silently missing across sections. It now renders the SAME
// LOCAL premium bundle (`@/lib/avatars`, SVG built in-process, zero network) so it is always
// visible, in light AND dark, and matches the rest of the product.
//
// Drop-in API (unchanged for callers): <Avatar name size src person className style/>.
//   • name        — display name; seeds a deterministic avatar and labels the person-card.
//   • person      — a user snapshot ({id,name,email,avatar}); its `avatar` id (a1…a100) picks the
//                   EXACT stored character, and its email/id makes the seed stable across renders.
//   • avatar      — an explicit avatar id, if the caller has it without a full person object.
//   • src         — a real photo URL still wins when provided (none in the app today, kept for the
//                   day uploads land); a failed photo falls back to the premium SVG, never a blank.
//   • size        — 'xs'|'sm'|'md'|'lg'|'xl' OR a pixel number.
// Carries `data-pname`/`data-person` so the global PersonClickHandler opens the profile in place.
import React from 'react';
import { Avatar as PremiumAvatar, resolveAvatarId } from '@/lib/avatars';

// kept for back-compat — a few call sites import these names from atmos-ui.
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

// size token → px (mirrors .avatar / .avatar--* box sizes in atmosphor.css).
const SIZE_PX = { xs: 15, sm: 20, md: 24, lg: 34, xl: 46 };
const SIZE_CLS = { xs: 'avatar--xs', sm: 'avatar--sm', md: '', lg: 'avatar--lg', xl: 'avatar--xl' };

export default function Avatar({ name, size = 'md', src, person, avatar, className = '', style, ...rest }) {
  const numeric = typeof size === 'number';
  const px = numeric ? size : (SIZE_PX[size] ?? 24);
  const cls = ['avatar', numeric ? '' : (SIZE_CLS[size] || ''), className].filter(Boolean).join(' ');
  const id = avatar || person?.avatar;
  const seed = person?.email || person?.id || name || 'user';
  const label = name || person?.name;
  // strip our own consumed keys so they don't leak onto the DOM span (React warns on unknown attrs)
  const { members, dotSize, dotRing, showStatus, rounded, ...domRest } = rest; // eslint-disable-line no-unused-vars
  // A NUMERIC size gets an explicit box — the .avatar CSS classes only cover the named tiers, so a
  // `size={28}` used to silently render at the 24px base (a real bug the network version also had).
  const box = numeric ? { width: px, height: px, ...style } : style;
  return (
    <span
      className={cls}
      style={box}
      title={label}
      data-pname={label || undefined}
      data-person={person?.id || undefined}
      {...domRest}
    >
      {src ? (
        // a real uploaded photo, if one is ever supplied — the .avatar span clips it to the circle,
        // and a load failure reveals the premium SVG painted beneath it.
        <img className="avatar__img" src={src} alt="" loading="lazy"
             onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      ) : null}
      <PremiumAvatar
        id={resolveAvatarId(id, seed)}
        seed={seed}
        size={px}
        rounded
        title={label || 'Avatar'}
        // fill the .avatar box exactly (it owns the circle + hairline border + sizing) and sit
        // BELOW a real photo if one loads.
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', borderRadius: 'inherit', zIndex: 1 }}
      />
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
