'use client';
import React from 'react';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { ChannelImage, isChannelImageId } from '@/lib/channelImages';
import Icon from './icons';

// deterministic avatar color from a string id/name
const AVATAR_COLORS = ['#5865f2', '#3ba55d', '#faa61a', '#ed4245', '#9b59b6', '#1abc9c',
  '#e91e63', '#2a40d0', '#f57c00', '#00897b', '#7e57c2', '#c2185b'];
export function colorFor(key) {
  const s = String(key || '?');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) & 0xffffffff;
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}

export function initials(name) {
  const n = (name || '?').trim();
  if (!n) return '?';
  const parts = n.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return n.slice(0, 2).toUpperCase();
}

// Real user avatar — the same DiceBear character avatars the rest of the workspace uses
// (lib/avatars). `avatar` is the user's avatar id (a1…a100); falls back to a deterministic
// seed-derived one so every user always has a real avatar. `group` renders a group glyph; `src`
// renders an explicit image. Overlays a presence dot.
export function Avatar({ name, id, avatar, src, seed, size = 40, status, group }) {
  const bg = colorFor(id || name);
  return (
    <div className="avatar" style={{ position: 'relative', width: size, height: size, background: (src || !group) ? 'transparent' : bg, fontSize: Math.round(size * 0.4), border: 'none', borderRadius: '50%' }}>
      {src ? <img className="avatar__img" src={src} alt={name || ''} />
        : group
          ? <svg width={Math.round(size * 0.56)} height={Math.round(size * 0.56)} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c0-3 2.5-5.5 5.5-5.5" /><path d="M16 5.4a3.3 3.3 0 0 1 0 6.4M16.5 13.6c2.2.5 3.9 2.4 3.9 5.4" /></svg>
          : <RealAvatar id={avatar} seed={seed || name || id || 'user'} size={size} rounded={false} title={name} style={{ borderRadius: '50%' }} />}
      {status ? <span className={`lc-row__pres pres pres--${status}`} /> : null}
    </div>
  );
}

// channel profile tile — a picked ChannelImage (ci…), or a cover-cropped photo URL
// (legacy), into a rounded square; # / lock / megaphone fallback when neither.
export function ChannelTile({ channel, size = 30 }) {
  const [broken, setBroken] = React.useState(false);
  const photo = channel && channel.photo;
  React.useEffect(() => { setBroken(false); }, [photo]);
  if (photo && isChannelImageId(photo)) {
    return (
      <span className="lc-chphoto" style={{ width: size, height: size }}>
        <ChannelImage id={photo} size={size} />
      </span>
    );
  }
  if (photo && !broken) {
    return (
      <span className="lc-chphoto" style={{ width: size, height: size }}>
        <img src={photo} alt="" loading="lazy" onError={() => setBroken(true)} />
      </span>
    );
  }
  const glyph = channel && channel.is_private ? <Icon name="lock" size={Math.round(size * 0.5)} />
    : channel && channel.kind === 'announcement' ? <Icon name="megaphone" size={Math.round(size * 0.5)} /> : '#';
  return <span className="lc-row__hash" style={{ width: size, height: size, fontSize: Math.round(size * 0.47) }}>{glyph}</span>;
}

export function PresenceDot({ status }) {
  return <span className={`pres pres--${status || 'offline'}`} style={{ position: 'static', border: 'none', display: 'inline-block', width: 10, height: 10 }} />;
}

// ── time helpers ──
function pad(n) { return n < 10 ? `0${n}` : `${n}`; }
export function fmtTime(iso) {
  try {
    const d = new Date(iso);
    let h = d.getHours();
    const m = pad(d.getMinutes());
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m} ${ap}`;
  } catch { return ''; }
}
export function fmtDayDivider(iso) {
  try {
    const d = new Date(iso);
    const today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  } catch { return ''; }
}
export function fmtFull(iso) {
  try { return new Date(iso).toLocaleString(); } catch { return ''; }
}
// compact stamp for list rows: today → clock, this week → "3d", older → "Jun 2"
export function fmtShort(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return `${String(d.getHours()).padStart(2, '0')}:${pad(d.getMinutes())}`;
    const days = Math.floor((now - d) / 86400000);
    if (days < 1) return '1d';
    if (days < 7) return `${days}d`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch { return ''; }
}
export function dayKey(iso) {
  try { return new Date(iso).toDateString(); } catch { return ''; }
}

// presence list → map
export function presenceMap(users) {
  const m = {};
  (users || []).forEach((u) => { m[u.id] = u.status || 'online'; });
  return m;
}

// group consecutive messages by same author within a 7-min window (broken by reply/day boundary)
export function groupMessages(messages) {
  const out = [];
  let prev = null;
  for (const msg of messages) {
    const sameAuthor = prev && prev.author_id === msg.author_id && !msg.reply_to
      && prev.kind === 'text' && msg.kind === 'text'
      && dayKey(prev.created_at) === dayKey(msg.created_at)
      && (new Date(msg.created_at) - new Date(prev.created_at)) < 7 * 60 * 1000;
    out.push({ ...msg, _grouped: !!sameAuthor });
    prev = msg;
  }
  return out;
}

// resolve a DM/group display name from members + roster (excluding me)
export function roomTitle(room, rosterMap, myId) {
  if (!room) return '';
  if (room.kind === 'group') {
    if (room.name) return room.name;
    const names = (room.member_ids || []).filter((id) => id !== myId)
      .map((id) => (rosterMap[id] || {}).name || 'Unknown');
    return names.join(', ') || 'Group';
  }
  const other = (room.member_ids || []).find((id) => id !== myId);
  return (rosterMap[other] || {}).name || 'Direct Message';
}

export function roomPeerId(room, myId) {
  if (!room || room.kind !== 'dm') return null;
  return (room.member_ids || []).find((id) => id !== myId) || null;
}
