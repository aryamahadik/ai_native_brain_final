'use client';

import { Avatar } from '@/lib/avatars';
import { openUserProfile } from '@/lib/userProfile';
import StatusDot from '@/components/StatusDot';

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
  const inner = (
    <Avatar id={u.avatar} seed={u.email || u.name || u.id} size={size} rounded={rounded}
              title={title || u.name} style={avatarStyle} />
  );
  if (!u.id) return inner;
  const open = (e) => { e.preventDefault(); e.stopPropagation(); openUserProfile(u); };
  return (
    <span role="button" tabIndex={0}
          className={className}
          onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') open(e); }}
          aria-label={`View ${u.name || 'profile'}`} title={title || u.name || 'View profile'}
          // position:relative + inline-flex so the absolutely-positioned presence dot anchors to THIS
          // avatar (not a distant positioned ancestor) and lands flush on its corner.
          style={{ position: 'relative', display: 'inline-flex', flex: 'none', lineHeight: 0, verticalAlign: 'middle', cursor: 'pointer', ...style }}>
      {inner}
      {showStatus ? <StatusDot userId={u.id} size={dotSize ?? Math.max(8, Math.round(size * 0.32))} ring={dotRing} /> : null}
    </span>
  );
}
