'use client';
import React from 'react';
import { Avatar as RealAvatar, isAgentAvatarId } from '@/lib/avatars';
import { ChannelImage, isChannelImageId } from '@/lib/channelImages';
import StatusDot, { dotAnchor } from '@/components/StatusDot';
import { fileUrl } from '@/lib/livechatApi';
import FileThumb from '@/components/common/FileThumb';
import { toFileItem } from '@/components/common/fileRecord';
import Icon from './icons';
import { AgentAvatar, isAgentId, agentName } from './agentBrand';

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

// Map any presence status (rich OR coarse) → a `.pres--` dot class. Every status the app can hold
// now HAS a class (views.css), reading the same --st-* palette as the avatar badge.
//
// `in_call` USED TO BE FOLDED INTO `dnd` HERE, and that painted an in-a-call teammate RED beside
// the word "do not disturb" while the avatar badge 8px away showed the correct purple — the same
// person, two contradicting indicators in one header. The fold existed only because `.pres--in_call`
// did not exist; it does now. An unknown status still falls to `offline` rather than emitting a
// class with no rule, which would render an invisible dot.
const PRES_CLASSES = new Set(['online', 'away', 'idle', 'dnd', 'in_call', 'offline', 'invisible']);
export function presDotClass(status) {
  const s = String(status || 'offline');
  return PRES_CLASSES.has(s) ? s : 'offline';
}

// The human label beside that dot. `in_call` and the other underscored ids must never reach the UI
// raw — the call sites hardcoded a single `dnd → 'do not disturb'` special case and would have
// printed the literal string "in_call" the moment the fold above was removed.
const PRES_LABELS = {
  online: 'online', away: 'away', idle: 'away', dnd: 'do not disturb',
  in_call: 'in a call', offline: 'offline', invisible: 'offline',
};
export function presLabel(status) {
  return PRES_LABELS[String(status || 'offline')] || 'offline';
}

// Real user avatar — the same DiceBear character avatars the rest of the workspace uses
// (lib/avatars). `avatar` is the user's avatar id (a1…a100); falls back to a deterministic
// seed-derived one so every user always has a real avatar. `group` renders a group glyph; `src`
// renders an explicit image.
//
// Presence dot: pass `userId` (a real workspace user id) to overlay that user's LIVE status —
// reusing the app-wide presence store via StatusDot/usePresenceStatus, the SAME state the
// MasterPanel / Team / profile card use (and which the Live-chat WS keeps fresh via
// applyRealtimeStatus). `status` forces a fixed one. The badge is rendered as a SIBLING of the
// `.avatar` box (which is overflow:hidden) inside a positioned wrapper, so the corner dot isn't
// clipped. Groups/channels get no dot.
export function Avatar({ name, id, avatar, src, seed, size = 40, status, userId, group, dotRing, isAgent }) {
  // @Vernais SHORT-CIRCUIT. Handled inside the ONE shared Avatar rather than branched at each of the
  // ~22 call sites, so every surface (message row, member list, mention autocomplete, mention chip,
  // quoted reply, DM sidebar, typing row, compose modals) shows the brand mark and it is impossible for
  // one to be missed and fall back to a random human cartoon face.
  // `isAgent` is only needed where the `id` is a CONVERSATION id rather than a user id (a DM header /
  // DM sidebar row), where the caller resolves the peer itself.
  /* `isAgentAvatarId(avatar)` is a SECOND, race-free signal. The other three all depend on
     AGENT_ID, a module global set once from the livechat bootstrap inside a swallowing try/catch —
     so any avatar rendered before that lands (or if the payload omits `agent`) defeats all of them
     at once, and the bot falls through to the HUMAN path: a random DiceBear face plus, because
     /api/presence knows nothing about it, a permanent grey "offline" ring. That is precisely what
     agentBrand's own comment says must never happen. The reserved avatar id travels ON the roster
     row, so it is already there on the first frame; `lib/avatars` keeps it allowlisted so a user
     cannot masquerade by picking it. A roster that does not carry it makes this a no-op. */
  if (isAgent || isAgentId(id) || isAgentId(userId) || isAgentAvatarId(avatar)) {
    return <AgentAvatar size={size} title={name || agentName()} />;
  }
  const bg = colorFor(id || name);
  // soft-corner "squircle" — a rounded SQUARE, not a circle, everywhere in live chat.
  // ~28% of the edge reads as Notion/Slack's tile; clamped so a tiny 16px mention avatar
  // still shows visible (but soft) corners.
  const rad = Math.max(4, Math.round(size * 0.28));
  const inner = (
    <span className="avatar" style={{ position: 'relative', width: size, height: size, background: (src || !group) ? 'transparent' : bg, fontSize: Math.round(size * 0.4), border: 'none', borderRadius: rad }}>
      {src ? <img className="avatar__img" src={src} alt={name || ''} style={{ borderRadius: rad }} />
        : group
          ? <svg width={Math.round(size * 0.56)} height={Math.round(size * 0.56)} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c0-3 2.5-5.5 5.5-5.5" /><path d="M16 5.4a3.3 3.3 0 0 1 0 6.4M16.5 13.6c2.2.5 3.9 2.4 3.9 5.4" /></svg>
          : <RealAvatar id={avatar} seed={seed || name || id || 'user'} size={size} rounded={false} title={name} style={{ borderRadius: rad }} />}
    </span>
  );
  if (group || !(userId || status)) return inner;
  // Give the wrapper the avatar's EXACT definite box (width/height + flex:none) — like the bare
  // `.avatar` it replaces — so a flex parent (e.g. the message gutter, align-items:stretch) can't
  // stretch it tall. An auto-height wrapper WOULD stretch, pushing StatusDot's `bottom:6%` far below
  // the avatar. A definite size keeps the parent's own alignment (centered rows stay centered).
  // The badge straddles the avatar's edge, with the gap masked OUT of the picture (StatusDot.css).
  // The anchor must be the SQUIRCLE's 45° point, not a circle's — the circle's 85.4% would sink the
  // badge back inside this tile. `rad` is the tile's ACTUAL corner radius in px, so `dotAnchor`
  // derives it rather than assuming: a 16px mention avatar's radius is clamped to 4px, i.e. a
  // proportionally rounder corner than a 40px one, and a single fixed percentage would be wrong for
  // one of them.
  const dot = Math.max(8, Math.round(size * 0.32));
  return (
    <span className="lc-av sd-host" style={{ position: 'relative', display: 'inline-flex', flex: 'none', width: size, height: size, lineHeight: 0, verticalAlign: 'middle', '--sd-dot': `${dot}px`, '--sd-anchor': dotAnchor(rad / size) }}>
      {inner}
      <StatusDot userId={userId} status={status} size={dot} ring={dotRing} />
    </span>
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
  return <span className={`pres pres--${presDotClass(status)}`} style={{ position: 'static', border: 'none', display: 'inline-block', width: 10, height: 10 }} />;
}

/* ── DocThumb — the ACTUAL content of a shared document, not a placeholder glyph ──────
   A thin live-chat binding of the app-wide <FileThumb>: same real-content contract as the
   Storage tiles (PDF/office first page, image re-rastered, a text file typeset on a paper
   sheet), served by /api/livechat/files/{aid}/thumbnail — which reuses storage's ONE
   renderer. A type with nothing renderable (zip, audio) degrades to FileThumb's own type
   glyph; `fallback` still overrides it for a caller that wants its own mark. A file that is
   still UPLOADING has no id on the server yet, so it shows the fallback until it lands.
   Shared by the message attachment card, the composer's staged strip and the details rail. */
export function DocThumb({ att, size = 34, radius = 7, fallback = null, className = '' }) {
  const base = att && att.url && String(att.url).startsWith('/api/') ? att.url : '';
  if (!base || att._pending) return fallback;
  const it = toFileItem(att, { id: att.id || base });
  return (
    <FileThumb it={it} size={size} radius={radius} className={`lc-docthumb ${className}`.trim()}
               thumbUrl={() => fileUrl(`${base}/thumbnail`)}
               mediaUrl={() => fileUrl(base)} />
  );
}

/* ── QuotedText — the message you are replying to, on ONE line ────────────────────────
   A quote is a reference, not the message itself, so it clamps to a single line with an
   ellipsis and offers "Show more" to read the rest in place. The toggle only appears when the
   quote ACTUALLY overflows — measured off the clamped box (scrollWidth vs clientWidth), never
   guessed from a character count, so a short quote never sprouts a pointless control.
   Shared by the message list's reply reference and the composer's reply bar so both read the same. */
export function QuotedText({ text, className = '' }) {
  const ref = React.useRef(null);
  const [open, setOpen] = React.useState(false);
  const [over, setOver] = React.useState(false);

  // a new quote starts collapsed again
  React.useEffect(() => { setOpen(false); }, [text]);

  // Only the CLAMPED box can be measured: expanded, scrollWidth === clientWidth by definition,
  // so measuring there would drop the toggle and strand the quote open.
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return undefined;
    const measure = () => setOver(el.scrollWidth - el.clientWidth > 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);   // the rail/composer resizes → re-measure
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);

  return (
    <span className={`lc-rq${open ? ' lc-rq--open' : ''}${className ? ` ${className}` : ''}`}>
      <span className="lc-rq__t" ref={ref}>{text}</span>
      {(over || open) && (
        // stopPropagation: the reply reference row is itself a jump-to-message button
        <button type="button" className="lc-rq__more" aria-expanded={open}
          onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
          onKeyDown={(e) => e.stopPropagation()}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </span>
  );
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
