'use client';

import { Avatar } from '@/lib/avatars';
import { openUserProfile } from '@/lib/userProfile';
import StatusDot from '@/components/StatusDot';
import './profile/profile.css';

// A drop-in for <Avatar> that represents a REAL workspace user: clicking it opens that user's
// profile card (name · title · role · email · joined · bio · Send message), and it shows that user's
// LIVE presence status dot (online / away / dnd / in-call / offline). Pass a `user` snapshot
// ({id,name,email,avatar,...}); with no id it renders a plain, non-clickable, dot-less avatar (so it's
// safe for free-text owners too). Uses a role="button" span (not <button>) so it nests safely inside
// other clickable rows; the click is stopped so it opens the profile, not the row action.
export default function UserAvatar({ user, size = 40, rounded = true, className, style, title, showStatus = true, dotRing }) {
  const u = user || {};
  const inner = (
    <Avatar id={u.avatar} seed={u.email || u.name || u.id} size={size} rounded={rounded}
            className={className} style={style} title={title || u.name} />
  );
  if (!u.id) return inner;
  const open = (e) => { e.preventDefault(); e.stopPropagation(); openUserProfile(u); };
  return (
    <span role="button" tabIndex={0} className={`user-av${rounded ? '' : ' user-av--sq'}`}
          onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') open(e); }}
          aria-label={`View ${u.name || 'profile'}`} title={title || u.name || 'View profile'}>
      {inner}
      {showStatus ? <StatusDot userId={u.id} size={Math.max(8, Math.round(size * 0.34))} ring={dotRing} /> : null}
    </span>
  );
}
