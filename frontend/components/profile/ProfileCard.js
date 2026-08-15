'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar, isAgentAvatarId } from '@/lib/avatars';
import { getMember, openDMWith, openOwnProfileSettings } from '@/lib/userProfile';
import StatusDot, { usePresenceStatus } from '@/components/StatusDot';
import { getUserCustom } from '@/lib/presence';
import { Button, Chip, IconButton } from '@/components/atmos-ui';
import Icon from '@/components/atmos-ui/Icon';

const STATUS_LABEL = { online: 'Online', away: 'Away', dnd: 'Do Not Disturb', in_call: 'In a call', invisible: 'Invisible', offline: 'Offline' };

function fmtJoined(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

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
  /* The AI gets no presence. It has none to report — nothing ever publishes a status for it — so the
     live lookup always answers "offline", and a grey Offline dot on the assistant is simply untrue:
     it is available whenever the workspace is. Identified by its reserved avatar id, which every
     caller already carries, rather than by threading an is-agent flag through each of them. */
  const isAgent = isAgentAvatarId(user.avatar);
  const liveStatus = usePresenceStatus(user.id) || 'offline';   // subscribes → re-renders on change
  const cs = getUserCustom(user.id) || {};
  const toneClass = liveStatus === 'online' ? 'success'
    : liveStatus === 'dnd' ? 'danger'
    : (liveStatus === 'away' || liveStatus === 'in_call') ? 'warn' : '';
  const statusText = (cs.emoji || cs.text)
    ? `${cs.emoji ? cs.emoji + ' ' : ''}${cs.text || STATUS_LABEL[liveStatus]}`
    : STATUS_LABEL[liveStatus];
  const iconStyle = { color: 'var(--text-3)', flex: 'none' };
  // Portal to <body>. The app shell (`.app`) carries `zoom: var(--zoom,.8)`, and a CSS `zoom != 1`
  // establishes a containing block for `position: fixed` — so a fixed scrim rendered inside the shell
  // is trapped in the zoomed content box (it centred in the content column, offset by the two left
  // rails) instead of covering the true viewport. Rendering on <body>, OUTSIDE `.app`, is exactly how
  // the atmos-ui overlays escape the zoom (their `#atmos-overlay-root` host). Guard SSR (no document).
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="scrim"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      // Flex-center the card. Centering the card with its own transform is unreliable here — the
      // `.pcard` class carries `animation: menu-in` whose final keyframe sets `transform:translateY(0)`,
      // and a running/forwards animation OVERRIDES inline `transform`, which clobbers a
      // `translate(-50%,-50%)` and shoves the card down-right off-centre. Centring on the scrim needs no
      // transform, so the entrance slide plays without breaking alignment.
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
    >
      <div
        className="pcard"
        role="dialog" aria-modal="true" aria-label={`${user.name || 'Member'} profile`}
        style={{ position: 'relative', width: 320, maxWidth: '100%', overflow: 'hidden' }}
      >
        <IconButton
          icon="x" variant="ghost" size="sm" onClick={onClose} aria-label="Close"
          style={{ position: 'absolute', top: 10, right: 10, zIndex: 1 }}
        />

        {/* ── hero: avatar + name + title + status + badges + bio (all centered) ── */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', padding: '30px 20px 20px' }}>
          {/* lineHeight:0 removes the baseline gap so the presence dot lands flush on the avatar's edge */}
          {/* `sd-host` + `--sd-dot`: the badge straddles the avatar's edge and the gap between them is
              masked out of the picture rather than ringed in a guessed colour (StatusDot.css).
              A circular avatar, so the default 85.4% anchor is the right one. A wider cut suits this
              88px hero — 2px would read as a hairline at this scale. */}
          {/* `sd-host` ONLY when a badge is actually drawn. The mask punches a hole for the badge to
              sit in, so applying it to the agent — who never gets one — bit a 22px notch out of the
              brand mark for nothing. No `ring`: the cut-outs show the real card behind them. */}
          <span className={isAgent ? undefined : 'sd-host'} style={{ position: 'relative', display: 'inline-flex', lineHeight: 0, marginBottom: 14, '--sd-dot': '22px', '--sd-gap': '3px' }}>
            <Avatar id={user.avatar} seed={user.email || user.name || user.id} size={88} rounded={false} style={{ borderRadius: '50%' }} />
            {!isAgent && <StatusDot status={liveStatus} size={22} />}
          </span>
          <h2 style={{ fontSize: 'var(--t-h3)', fontWeight: 600, margin: 0, lineHeight: 1.25, color: 'var(--text-strong)' }}>{user.name || 'Member'}</h2>
          {user.title ? <div className="faint" style={{ fontSize: 'var(--t-sm)', marginTop: 3 }}>{user.title}</div> : null}
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 7, marginTop: 12, padding: '4px 12px',
            border: '1px solid var(--hairline)', borderRadius: 999, fontSize: 'var(--t-xs)', color: 'var(--text-2)',
          }}>
            {isAgent
              ? <span>Always available</span>
              : <><span className={`dot${toneClass ? ' dot--' + toneClass : ''}`} /><span>{statusText}</span></>}
          </span>
          {(role || isMe || isAgent) ? (
            <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
              {/* say what it is before what it can do — a reader should never have to work out
                  whether the thing they are about to message is a person */}
              {isAgent ? <Chip mono accent>AI</Chip> : null}
              {role && !isAgent ? <Chip mono>{cap(role)}</Chip> : null}
              {isMe ? <Chip mono accent>You</Chip> : null}
            </div>
          ) : null}
          {user.bio ? <p style={{ fontSize: 'var(--t-sm)', color: 'var(--text-2)', lineHeight: 1.5, margin: '14px 0 0' }}>{user.bio}</p> : null}
        </div>

        {/* ── details: email + joined (aligned icon column) ─────────────────── */}
        {(user.email || user.joined_at) ? (
          <div style={{ padding: '14px 20px', borderTop: '1px solid var(--hairline)', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {user.email ? (
              <button
                type="button" onClick={copyEmail} title="Copy email address"
                style={{ display: 'flex', alignItems: 'center', gap: 11, width: '100%', background: 'none', border: 'none', padding: 0, textAlign: 'left', fontSize: 'var(--t-sm)', color: 'var(--text-2)', cursor: 'pointer' }}
              >
                <Icon name="mail" size={15} style={iconStyle} />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.email}</span>
                <span className="faint mono" style={{ fontSize: 'var(--t-2xs)', flex: 'none' }}>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            ) : null}
            {user.joined_at ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 11, fontSize: 'var(--t-sm)', color: 'var(--text-2)' }}>
                <Icon name="calendar" size={15} style={iconStyle} />
                <span>Joined {fmtJoined(user.joined_at)}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* ── foot: primary CTA ──────────────────────────────────────────────── */}
        <div style={{ padding: '14px 20px 18px', borderTop: '1px solid var(--hairline)' }}>
          {isMe ? (
            <Button variant="primary" pill icon="edit" onClick={onEdit} style={{ width: '100%', justifyContent: 'center' }}>
              Edit profile
            </Button>
          ) : (
            <Button variant="accent" pill icon="arrowR" onClick={onMessage} style={{ width: '100%', justifyContent: 'center' }}>
              Send message
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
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
