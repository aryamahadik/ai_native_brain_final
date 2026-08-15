'use client';

import { Avatar, isAgentAvatarId } from '@/lib/avatars';
import { openUserProfile } from '@/lib/userProfile';
import StatusDot, { dotAnchor } from '@/components/StatusDot';

// A drop-in for <Avatar> that represents a REAL workspace user: clicking it opens that user's
// profile card (name · title · role · email · joined · bio · Send message), and it shows that user's
// LIVE presence status dot (online / away / dnd / in-call / offline). Pass a `user` snapshot
// ({id,name,email,avatar,...}); with no id it renders a plain, non-clickable, dot-less avatar (so it's
// safe for free-text owners too). Uses a role="button" span (not <button>) so it nests safely inside
// other clickable rows; the click is stopped so it opens the profile, not the row action.
// `dotSize` overrides the auto-scaled presence dot (defaults to ~32% of the avatar with an 8px
// floor). Use it wherever the avatar wants to be larger but the dot should stay UI-fine — e.g.
// the initiative row, where a 24-26px avatar with an 8px dot reads too loud.
/* The avatar's REAL corner radius as a fraction of its box, so the badge lands on the edge the
   picture actually has (see dotAnchor).

   ⚠️ THE OVERRIDE IS CHECKED FIRST BECAUSE THE RENDERER CHECKS IT LAST. `lib/avatars` builds
   `borderRadius: rounded ? Math.round(size*0.26) : 0` and then spreads `...style` AFTER it, so an
   `avatarStyle.borderRadius` BEATS `rounded` in the DOM. Nine call sites (activity ×2, initiatives
   owner/assignee/team/tagged-by, page comments, products ×2) pass `avatarStyle={{borderRadius:
   '50%'}}` while leaving `rounded` at its default true — they draw a CIRCLE. Reading `rounded`
   first gave them the 26% squircle's 92.38% anchor instead of the circle's 85.36%, pushing the
   badge ~2.5% of the box further down the diagonal than the edge it is meant to straddle, and
   taking the mask hole with it. Mirroring the renderer's own precedence is what keeps the two in
   agreement no matter which prop a caller reaches for.

   `rounded` is a PX round-trip (`Math.round(size*0.26)`), so the true fraction is
   round(size*0.26)/size — 0.250 at 16px, 0.278 at 18px — not a flat 0.26. */
export function radiusFraction(size, rounded, avatarStyle) {
  const ov = avatarStyle && avatarStyle.borderRadius != null ? String(avatarStyle.borderRadius) : '';
  if (ov === '50%') return 0.5;
  const px = /^([\d.]+)px$/.exec(ov);
  if (px) return Math.min(0.5, parseFloat(px[1]) / (size || 1));
  return rounded ? Math.round(size * 0.26) / (size || 1) : 0;
}

export default function UserAvatar({ user, size = 40, rounded = true, className, style, title, showStatus = true, dotRing, dotSize, avatarStyle }) {
  const u = user || {};
  /* The AI is a member row, so it reaches every one of these surfaces — but it has no presence to
     report and nothing ever publishes one for it, so the live lookup always answers "offline". A
     grey Offline dot on the assistant is simply untrue, and it is the kind of small wrongness a
     reader notices before anything else. Suppressed here rather than at each caller, so the Team
     list, the activity feed and everything else that draws a member get it for free. */
  if (isAgentAvatarId(u.avatar)) showStatus = false;
  const inner = (
    <Avatar id={u.avatar} seed={u.email || u.name || u.id} size={size} rounded={rounded}
              title={title || u.name} style={avatarStyle} />
  );
  if (!u.id) return inner;
  const open = (e) => { e.preventDefault(); e.stopPropagation(); openUserProfile(u); };
  // The badge straddles the avatar's edge and the gap between the two is masked OUT of the picture,
  // so the host has to tell the mask how wide the badge is (`--sd-dot`). See StatusDot.css.
  // `sd-host` only when a badge is actually drawn — the mask punches a hole for the badge to sit in,
  // so applying it with `showStatus={false}` would bite a notch out of the avatar for nothing.
  const dot = dotSize ?? Math.max(8, Math.round(size * 0.32));
  const radiusFrac = radiusFraction(size, rounded, avatarStyle);
  return (
    <span role="button" tabIndex={0}
          className={`${showStatus ? 'sd-host' : ''}${className ? ` ${className}` : ''}`.trim() || undefined}
          onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') open(e); }}
          aria-label={`View ${u.name || 'profile'}`} title={title || u.name || 'View profile'}
          // position:relative + inline-flex so the absolutely-positioned presence dot anchors to THIS
          // avatar (not a distant positioned ancestor) and lands on its edge.
          style={{ position: 'relative', display: 'inline-flex', flex: 'none', lineHeight: 0, verticalAlign: 'middle', cursor: 'pointer', '--sd-dot': `${dot}px`, '--sd-anchor': dotAnchor(radiusFrac), ...style }}>
      {inner}
      {showStatus ? <StatusDot userId={u.id} size={dot} ring={dotRing} /> : null}
    </span>
  );
}
