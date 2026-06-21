'use client';

import { useEffect, useState } from 'react';
import { Avatar } from '@/lib/avatars';
import { getMember, openDMWith, openOwnProfileSettings } from '@/lib/userProfile';
import StatusDot, { usePresenceStatus } from '@/components/StatusDot';
import { getUserCustom } from '@/lib/presence';
import './profile.css';

const STATUS_LABEL = { online: 'Online', away: 'Away', dnd: 'Do Not Disturb', in_call: 'In a call', invisible: 'Invisible', offline: 'Offline' };

function fmtJoined(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

const I = {
  x: <path d="M18 6 6 18M6 6l12 12" />,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>,
  cal: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 9h18M8 3v4M16 3v4" /></>,
  send: <><path d="M4 12 20 4l-6 16-3-7z" /><path d="m11 13 9-9" /></>,
  edit: <><path d="M14 4 20 10 9 21H3v-6z" /><path d="m13 5 6 6" /></>,
};
const Ic = ({ k, w = 16 }) => (
  <svg viewBox="0 0 24 24" width={w} height={w} fill="none" stroke="currentColor"
       strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[k]}</svg>
);

// The profile card itself (scrim + centered card, click-outside + Esc to close).
export function ProfileCard({ user, isMe, onClose, onMessage, onEdit }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [onClose]);
  const copyEmail = async () => {
    if (!user.email) return;
    try { await navigator.clipboard.writeText(user.email); setCopied(true); setTimeout(() => setCopied(false), 1400); }
    catch { /* clipboard blocked — ignore */ }
  };
  const role = (user.role || '').toLowerCase();
  const liveStatus = usePresenceStatus(user.id) || 'offline';   // subscribes → re-renders on change
  const cs = getUserCustom(user.id) || {};
  return (
    <div className="prof-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="prof-card" role="dialog" aria-modal="true" aria-label={`${user.name || 'Member'} profile`}>
        <button className="prof-x" onClick={onClose} aria-label="Close"><Ic k="x" w={15} /></button>

        <div className="prof-hero">
          <span className="prof-av">
            <Avatar id={user.avatar} seed={user.email || user.name || user.id} size={78} />
            <StatusDot status={liveStatus} size={20} ring="var(--canvas)" />
          </span>
          <h2 className="prof-name">{user.name || 'Member'}</h2>
          {user.title ? <p className="prof-title">{user.title}</p> : null}
          <div className="prof-status">
            <span className={`prof-status-dot av-dot av-dot--${liveStatus} av-dot--inline`} aria-hidden="true" />
            <span className="prof-status-txt">{(cs.emoji || cs.text) ? <>{cs.emoji ? `${cs.emoji} ` : ''}{cs.text || STATUS_LABEL[liveStatus]}</> : STATUS_LABEL[liveStatus]}</span>
          </div>
          <div className="prof-badges">
            {role ? <span className={`prof-role prof-role--${role}`}>{cap(role)}</span> : null}
            {isMe ? <span className="prof-you">You</span> : null}
          </div>
        </div>

        <div className="prof-body">
          {user.bio ? <p className="prof-bio">{user.bio}</p> : null}
          <div className="prof-rows">
            {user.email ? (
              <button type="button" className="prof-row prof-row--btn" onClick={copyEmail} title="Copy email address">
                <span className="prof-row-ic"><Ic k="mail" /></span>
                <span className="prof-row-val">{user.email}</span>
                <span className="prof-row-act">{copied ? 'Copied' : 'Copy'}</span>
              </button>
            ) : null}
            {user.joined_at ? (
              <div className="prof-row">
                <span className="prof-row-ic"><Ic k="cal" /></span>
                <span className="prof-row-val">Joined {fmtJoined(user.joined_at)}</span>
              </div>
            ) : null}
          </div>
        </div>

        <div className="prof-foot">
          {isMe ? (
            <button type="button" className="prof-btn prof-btn--primary" onClick={onEdit}>
              <Ic k="edit" w={15} /> Edit profile
            </button>
          ) : (
            <button type="button" className="prof-btn prof-btn--primary" onClick={onMessage}>
              <Ic k="send" w={15} /> Send message
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// Mounted once (in page.js). Listens for `atmos-open-profile`, shows the snapshot immediately, and
// enriches it (role · joined · title · bio) from a cached /api/team lookup.
export default function ProfileCardHost({ meId }) {
  const [target, setTarget] = useState(null);   // the snapshot from the click
  const [extra, setExtra] = useState(null);      // enrichment from /api/team

  useEffect(() => {
    const h = (e) => { const u = e && e.detail && e.detail.user; if (u && u.id) { setTarget(u); setExtra(null); } };
    window.addEventListener('atmos-open-profile', h);
    return () => window.removeEventListener('atmos-open-profile', h);
  }, []);

  useEffect(() => {
    if (!target) return undefined;
    let alive = true;
    // force a fresh /api/team load so the card shows the CURRENT avatar/role even if the member
    // changed their avatar within the cache window.
    getMember(target.id, { force: true }).then((m) => { if (alive && m) setExtra(m); });
    return () => { alive = false; };
  }, [target]);

  if (!target) return null;
  const e = extra || {};
  const merged = {
    id: target.id,
    name: e.name || target.name || 'Member',
    email: e.email || target.email || '',
    avatar: e.avatar || target.avatar || '',
    title: e.title || target.title || '',
    bio: e.bio || target.bio || '',
    role: e.role || '',
    joined_at: e.joined_at || '',
  };
  const isMe = !!meId && target.id === meId;
  return (
    <ProfileCard
      user={merged}
      isMe={isMe}
      onClose={() => setTarget(null)}
      onMessage={() => { setTarget(null); openDMWith(target.id); }}
      onEdit={() => { setTarget(null); openOwnProfileSettings(); }}
    />
  );
}
