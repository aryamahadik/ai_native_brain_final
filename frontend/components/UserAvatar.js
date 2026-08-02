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
  /* The avatar's real corner radius, so the badge lands on the edge it actually has. `lib/avatars`
     draws `rounded` as a 26% SQUIRCLE, not a circle — the two call sites that want a true circle
     pass `rounded={false}` with an explicit 50% override, and `rounded={false}` alone is a square. */
  const radiusFrac = rounded ? 0.26
    : (avatarStyle && String(avatarStyle.borderRadius) === '50%' ? 0.5 : 0);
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
