'use client';

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { toast } from '@/lib/notify';
import {
  listInbox, markInboxRead, markInboxUnread, archiveInbox, unarchiveInbox, deleteInbox,
  openMeeting, openInCalendar, rsvpMeeting, acceptProposal, declineProposal,
  eventAttachmentUrl, fmtBytes,
} from '@/lib/meetingsApi';
import * as livechatApi from '@/lib/livechatApi';
import {
  Button, IconButton, BrandLogo, Gauge, Spark,
  Skeleton, Icon, Textarea,
} from '@/components/atmos-ui';
import SectionFilter from '@/components/common/SectionFilter';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { PlatformAvatar } from '@/components/AtmosphorLogo';
import { InboxBackground, INBOX_BG_IDS, inboxBgName, getStoredInboxBg, storeInboxBg, inboxBgFor } from '@/lib/inboxBackgrounds';
import './inbox.css';

// ── taxonomy (keep in sync with backend `kind` values) ───────────────────────
const MEETING_KINDS = new Set([
  'meeting', 'meeting_ready', 'meeting_live', 'meeting_overtime',
  'invite', 'rsvp', 'proposal', 'time_changed', 'proposal_declined', 'ooo_declined',
]);

// atmos Icon name per kind (app3 `at`→team mention glyph, cam→video)
const TYPES = {
  meeting:     { icon: 'calendar', label: 'Meeting',     tint: 'neutral', cat: 'meeting' },
  mention:     { icon: 'team',     label: 'Mention',     tint: 'neutral', cat: 'mention' },
  signal:      { icon: 'target',   label: 'Signal',      tint: 'accent',  cat: 'signal' },
  decision:    { icon: 'check',    label: 'Decision',    tint: 'accent',  cat: 'decision' },
  task:        { icon: 'flag',     label: 'Act task',    tint: 'warn',    cat: 'task' },
  launch:      { icon: 'rocket',   label: 'Launch',      tint: 'success', cat: 'launch' },
  integration: { icon: 'plug',     label: 'Integration', tint: 'danger',  cat: 'integration' },
  digest:      { icon: 'inbox',    label: 'Digest',      tint: 'neutral', cat: 'digest' },
  // A PLATFORM announcement from the Vernais team — not workspace activity, which is why it gets
  // its own category and its own hero rather than falling through to the generic bell.
  announcement: { icon: 'bell',    label: 'Announcement', tint: 'accent', cat: 'announcement' },
  notice:      { icon: 'bell',     label: 'Notice',      tint: 'neutral', cat: 'other' },
};

// ONE CANONICAL KIND PER CONCEPT, with legacy aliases folded in AT THE READ BOUNDARY.
// `meeting_invite` and `act_task` were duplicate entries of `invite` and `task` with identical
// rendering and no producer — two names for one thing is how a taxonomy rots, because every new
// switch has to remember both. Normalising on read (rather than deleting outright) keeps any row
// already stored under an alias rendering correctly, so this needs no migration.
const KIND_ALIASES = { meeting_invite: 'invite', act_task: 'task' };
function canonicalKind(kind) {
  const k = String(kind || '');
  return KIND_ALIASES[k] || k;
}

function resolveType(kind) {
  const k = canonicalKind(kind);
  if (MEETING_KINDS.has(k)) return TYPES.meeting;
  return TYPES[k] || { icon: 'bell', label: 'Notification', tint: 'neutral', cat: 'other' };
}

function categoryOf(kind) {
  return resolveType(kind).cat;
}

const VIEW_FILTERS = [
  { id: 'all', label: 'All', icon: 'inbox' },
  { id: 'unread', label: 'Unread', icon: 'dot', accent: true },
  { id: 'archived', label: 'Archived', icon: 'archive' },
];

// RSVP is only a real action on a meeting you have not answered yet. A finished, running or
// already-declined event is not something to say "maybe" to.
const RSVPABLE = new Set(['invite', 'rsvp', 'time_changed', 'proposal']);

const CAT_FILTERS = [
  { id: 'meeting', label: 'Meetings', icon: 'calendar' },
  { id: 'mention', label: 'Mentions', icon: 'team' },
  { id: 'signal', label: 'Signals', icon: 'target' },
  { id: 'decision', label: 'Decisions', icon: 'check' },
  { id: 'task', label: 'Act tasks', icon: 'flag' },
  { id: 'launch', label: 'Launches', icon: 'rocket' },
  { id: 'integration', label: 'Integrations', icon: 'plug' },
  { id: 'digest', label: 'Digests', icon: 'inbox' },
  { id: 'announcement', label: 'Announcements', icon: 'bell' },
  // `other` is where every unrecognised kind lands (`notice` did, and still does). It had no
  // filter chip, so such a row was in the list but unreachable by any category filter.
  { id: 'other', label: 'Other', icon: 'bell' },
];

/* PLATFORM messages are FROM THE PRODUCT, never from a person. An announcement is composed by a
   staff operator in the admin portal, but it speaks for Vernais and is read by every tenant — so
   showing the operator's display name (and a generated character avatar for them) is wrong twice:
   it misattributes the message, and it discloses which staff member sent it to every customer.
   `admin/broadcast.py` already writes the platform name as the actor; forcing it HERE as well is
   what also repairs rows delivered before that existed, which is what the user is looking at. */
const PLATFORM_SENDER = 'Vernais · Atmosphor';
const PLATFORM_KINDS = new Set(['announcement', 'digest', 'notice']);
const isPlatform = (kind) => PLATFORM_KINDS.has(kind);
/* System = drawn with the product mark instead of a person avatar. Platform messages qualify. */
const SYSTEM_KINDS = new Set(['meeting_ready', 'meeting_overtime', ...PLATFORM_KINDS]);
const hasPerson = (a) => !!(a && (a.avatar || (a.name && a.name.trim() && a.name !== 'Someone')));
function isSystem(kind) { return SYSTEM_KINDS.has(kind); }
/** WHO a notification is from, as shown. Platform kinds always read as the product. */
function senderName(n, fallback = null) {
  if (isPlatform(n && n.kind)) return PLATFORM_SENDER;
  return hasPerson(n && n.actor) ? n.actor.name : fallback;
}

function relTime(ts) {
  if (!ts) return '';
  const d = new Date(ts.includes('Z') || ts.includes('+') ? ts : `${ts}Z`);
  if (Number.isNaN(d.getTime())) return '';
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

// ── people: atmos Avatar (carries data-pname → PersonCard); system → Vernais mono medal
function PersonAvatar({ person, size = 32 }) {
  const p = person || {};
  const seed = p.name || p.id || p.email || '?';
  // Real per-user avatar (the DiceBear character they picked), not a name-seeded generic.
  return <RealAvatar id={p.avatar} seed={seed} size={size} rounded title={p.name || p.email} />;
}

function SystemAvatar({ size = 32 }) {
  return (
    <span className="nmedal nmedal--neutral nmedal--xs" style={{ width: size, height: size }}>
      <Icon name="ai" size={Math.round(size * 0.55)} />
    </span>
  );
}

function ActorAvatar({ n, size = 32 }) {
  // A PLATFORM message (announcement / digest / notice) is FROM THE PRODUCT — it shows the Vernais ·
  // Atmosphor brand mark, never a person avatar and never the generic system glyph.
  if (isPlatform(n.kind)) return <PlatformAvatar size={size} />;
  if (isSystem(n.kind)) return <SystemAvatar size={size} />;
  if (hasPerson(n.actor)) return <PersonAvatar person={n.actor} size={size} />;
  return <SystemAvatar size={size} />;
}

// ── list-row lead visual: WHO/WHAT sent it (person avatar · integration brand logo ·
//    tinted type medallion) with a small type-glyph badge overlaid (Slack-style) ──
function LeadVisual({ n, size = 36 }) {
  const t = resolveType(n.kind);
  const m = n.meta || {};
  let core = null;
  let badged = true;
  if (isPlatform(n.kind)) {
    // FROM VERNAIS · ATMOSPHOR — the brand mark, not a seeded person face (the announcement bug).
    core = <PlatformAvatar size={size} />;
    badged = false;
  } else if (t.cat === 'integration' && (m.tool || n.title)) {
    core = <span className="nxi-logo"><BrandLogo name={m.tool || n.title} size={Math.round(size * 0.55)} /></span>;
  } else if (!isSystem(n.kind) && hasPerson(n.actor)) {
    core = <PersonAvatar person={n.actor} size={size} />;
  } else {
    core = <span className={`nxi-typemedal nmedal nmedal--${t.tint}`}><Icon name={t.icon} size={16} /></span>;
    badged = false; // the medallion IS the type glyph — no duplicate badge
  }
  return (
    <span className="nxi-lead" style={{ width: size, height: size }}>
      {core}
      {badged ? <span className={`nxi-badge nxi-badge--${t.tint}`}><Icon name={t.icon} size={9} /></span> : null}
    </span>
  );
}

// ── day grouping for the list (Today / Yesterday / date) ──
function dayLabel(ts) {
  if (!ts) return 'Earlier';
  const d = new Date(ts.includes('Z') || ts.includes('+') ? ts : `${ts}Z`);
  if (Number.isNaN(d.getTime())) return 'Earlier';
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (d >= midnight) return 'Today';
  if (d >= new Date(midnight.getTime() - 86400000)) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
function groupByDay(list) {
  const groups = [];
  let cur = null;
  list.forEach((n) => {
    const label = dayLabel(n.created_at);
    if (!cur || cur.label !== label) { cur = { label, items: [] }; groups.push(cur); }
    cur.items.push(n);
  });
  return groups;
}

// ── list row (swipe LEFT = archive, RIGHT = delete — ported from the reference
//    ItemRow's pointer-drag gesture; a plain click/tap still selects). Hover shows
//    quick actions (archive / delete) over the timestamp, email-client style. ────
function InboxItemRow({ n, active, onClick, onSwipe, archived = false }) {
  const t = resolveType(n.kind);
  const m = n.meta || {};
  const itemRef = useRef(null);
  const bgARef = useRef(null);
  const bgDRef = useRef(null);
  const drag = useRef({ startX: 0, dx: 0, dragging: false });
  const TH = 92;

  const zoom = () => {
    if (typeof document === 'undefined') return 1;
    const el = document.querySelector('.app');
    const z = el ? parseFloat(getComputedStyle(el).zoom) : 1;
    return z && !Number.isNaN(z) ? z : 1;
  };

  const onDown = (e) => {
    const item = itemRef.current;
    drag.current = { startX: e.clientX, dx: 0, dragging: true };
    item.style.transition = 'none';
    try { item.setPointerCapture(e.pointerId); } catch { /* noop */ }
  };
  const onMove = (e) => {
    const d = drag.current; if (!d.dragging) return;
    const item = itemRef.current, bgA = bgARef.current, bgD = bgDRef.current;
    d.dx = (e.clientX - d.startX) / zoom();
    item.style.transform = `translateX(${d.dx}px)`;
    const a = Math.min(1, Math.abs(d.dx) / TH);
    if (d.dx < 0) { bgA.style.opacity = String(a); bgD.style.opacity = '0'; }
    else { bgD.style.opacity = String(a); bgA.style.opacity = '0'; }
  };
  const onEnd = () => {
    const d = drag.current; if (!d.dragging) return;
    d.dragging = false;
    const item = itemRef.current, bgA = bgARef.current, bgD = bgDRef.current;
    item.style.transition = '';
    if (Math.abs(d.dx) < 6) { onClick(); return; }
    if (d.dx < -TH) { item.style.transform = 'translateX(-110%)'; setTimeout(() => onSwipe(archived ? 'unarchive' : 'archive'), 130); }
    else if (d.dx > TH) { item.style.transform = 'translateX(110%)'; setTimeout(() => onSwipe('delete'), 130); }
    else { item.style.transform = 'translateX(0)'; bgA.style.opacity = '0'; bgD.style.opacity = '0'; }
  };

  // quick actions must not start the drag gesture or select the row
  const quick = (action) => (e) => { e.stopPropagation(); onSwipe(action); };
  const stop = (e) => e.stopPropagation();

  const actorName = senderName(n);
  const initName = m.initiative_name;

  const primaryAction = archived ? 'unarchive' : 'archive';
  return (
    <div className="swipe" data-swipe={n.id}>
      <div ref={bgARef} className="swipe__bg swipe__bg--archive">
        <Icon name={archived ? 'refresh' : 'archive'} size={16} /><span>{archived ? 'Restore' : 'Archive'}</span>
      </div>
      <div ref={bgDRef} className="swipe__bg swipe__bg--delete"><span>Delete</span><Icon name="trash" size={16} /></div>
      <div
        ref={itemRef}
        className={`nxi ${!n.read ? 'nxi--unread' : ''} ${active ? 'nxi--active' : ''}`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onEnd} onPointerCancel={onEnd}
      >
        <LeadVisual n={n} />
        <div className="nxi__body">
          <div className="nxi__top">
            {!n.read ? <span className="nxi__dot" aria-label="Unread" /> : null}
            <span className="nxi__title">{n.title || t.label}</span>
            <span className="nxi__when">{relTime(n.created_at)}</span>
            <span className="nxi__quick" onPointerDown={stop}>
              <button type="button" className="nxi__qbtn" title={archived ? 'Restore' : 'Archive'} aria-label={archived ? 'Restore' : 'Archive'} onClick={quick(primaryAction)}>
                <Icon name={archived ? 'refresh' : 'archive'} size={13} />
              </button>
              <button type="button" className="nxi__qbtn nxi__qbtn--danger" title="Delete" aria-label="Delete" onClick={quick('delete')}>
                <Icon name="trash" size={13} />
              </button>
            </span>
          </div>
          {n.body ? <div className="nxi__preview">{n.body}</div> : null}
          <div className="nxi__meta">
            <span className={`nxi__tag nxi__tag--${t.tint}`}>{t.label}</span>
            {actorName ? <span className="nxi__from">{actorName}</span> : null}
            {initName ? <span className="nxi__init"><Icon name="target" size={9} />{initName}</span> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── reading-pane heroes ─────────────────────────────────────────────────────────
function StatTriplet({ rows }) {
  return (
    <div className="row gap5 nstats">
      {rows.map((r, i) => (
        <div key={r.label} className="row gap5" style={{ alignItems: 'flex-start' }}>
          {i > 0 ? <span className="vline" style={{ height: 38 }} /> : null}
          <div className="col gap1">
            <span className="metric__label">{r.label}</span>
            <span className={`metric__value ${r.accent ? 'metric__value--accent' : ''}`} style={{ fontSize: 24 }}>{r.v}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function MeetingHero({ n }) {
  const m = n.meta || {};
  const items = m.action_items || [];
  return (
    <div className="card card--pad nhero">
      <div className="row between" style={{ marginBottom: 12 }}>
        <span className="eyebrow">CAPTURED FROM MEETING</span>
        {m.dur ? <span className="status" style={{ fontSize: 'var(--t-xs)' }}><Icon name="clock" size={13} />{m.dur}</span> : null}
      </div>
      <StatTriplet rows={[
        { label: 'Action items', v: m.actions ?? items.length ?? 0 },
        { label: 'Signals', v: m.signals ?? 0, accent: true },
        { label: 'Decisions', v: m.decisions ?? 0 },
      ]} />
      {items.length ? (
        <div className="nlist" style={{ marginTop: 14 }}>
          {items.map((a, i) => (
            <div key={i} className="nrow">
              <span className="nrow__t">{a.t}</span>
              <span className={`chip chip--mono ${a.routed ? 'chip--ok' : ''}`}>{a.routed ? 'ROUTED' : 'OPEN'}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ── meeting-status hero (meeting_ready / meeting_live / meeting_overtime / invite /
//    rsvp / proposal / time_changed / declined — every notification carrying a real
//    `n.meeting` event). ONE defined card: status pill · title · when · attendee
//    facepile · a single row of premium actions. Owns its own CTAs so the outer
//    `.nxr__cta` never repeats Join/Transcript/Recording underneath it. ──
const MEETING_STATUS = {
  meeting_ready:     { label: 'Ready to join',            tone: 'accent' },
  meeting_live:      { label: 'Live now',                 tone: 'success' },
  meeting_overtime:  { label: 'Time is up',                tone: 'warn' },
  invite:            { label: 'Invited',                  tone: 'neutral' },
  rsvp:              { label: 'RSVP requested',           tone: 'neutral' },
  proposal:          { label: 'New time proposed',        tone: 'accent' },
  time_changed:      { label: 'Time changed',             tone: 'warn' },
  proposal_declined: { label: 'Declined',                 tone: 'danger' },
  ooo_declined:      { label: 'Declined · out of office',  tone: 'danger' },
};
const MEETING_TONE_COLOR = { accent: 'var(--accent)', warn: 'var(--warn)', danger: 'var(--danger)', success: 'var(--success)', neutral: 'var(--text-3)' };

function fmtMeetingWhen(mt) {
  if (!mt || !mt.starts_at) return '';
  const parse = (s) => new Date(s.includes('Z') || s.includes('+') ? s : `${s}Z`);
  const start = parse(mt.starts_at);
  if (Number.isNaN(start.getTime())) return '';
  const dateStr = start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const timeStr = start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const end = mt.ends_at ? parse(mt.ends_at) : null;
  if (end && !Number.isNaN(end.getTime())) {
    return `${dateStr} · ${timeStr} – ${end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }
  return `${dateStr} · ${timeStr}`;
}

function MeetingEventHero({ n }) {
  const mt = n.meeting || {};
  const rawTitle = (mt.title || '').trim();
  const title = rawTitle && rawTitle.toLowerCase() !== '(no title)' ? rawTitle : 'Untitled meeting';
  const s = MEETING_STATUS[n.kind] || (mt.meeting_state === 'ended' ? { label: 'Ended', tone: 'neutral' } : { label: 'Scheduled', tone: 'neutral' });
  const col = MEETING_TONE_COLOR[s.tone] || MEETING_TONE_COLOR.neutral;
  const when = fmtMeetingWhen(mt);
  const attendees = mt.attendees || [];
  // what the meeting is ABOUT — the description and the files attached when it was scheduled. Both ride
  // on the enriched meeting context, so the invite notification shows them without opening the calendar.
  const desc = (mt.description || '').trim();
  const files = Array.isArray(mt.attachments) ? mt.attachments : [];

  // Actions live in the card footer now — this hero is a recessed content panel only.
  return (
    <div className="nhero nmeet">
      <div className="row between" style={{ marginBottom: 13 }}>
        <span className="eyebrow">MEETING</span>
        <span className="pill-flag" style={{ color: col, background: `color-mix(in srgb,${col} 14%,transparent)` }}>
          <span className="dot" style={{ background: col }} />{s.label}
        </span>
      </div>
      <div className="row gap3" style={{ alignItems: 'center' }}>
        <span className={`nmedal nmedal--${s.tone}`} style={{ width: 38, height: 38, borderRadius: 11 }}>
          <Icon name="video" size={17} />
        </span>
        <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
          <span className="strong" style={{ fontSize: 15 }}>{title}</span>
          {when ? <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{when}</span> : null}
        </div>
      </div>
      {attendees.length ? (
        <div className="row" style={{ marginTop: 13, marginLeft: 2 }}>
          {attendees.slice(0, 6).map((a, i) => (
            <RealAvatar
              key={a.id || a.name || i}
              id={a.avatar} seed={a.name || a.id} size={24} rounded
              title={a.name}
              style={{ marginLeft: i ? -8 : 0, border: '2px solid var(--bg-elev)', borderRadius: '50%', boxShadow: 'var(--shadow-sm)' }}
            />
          ))}
          {attendees.length > 6 ? (
            <span className="faint mono" style={{ fontSize: 'var(--t-2xs)', marginLeft: 6, alignSelf: 'center' }}>+{attendees.length - 6}</span>
          ) : null}
        </div>
      ) : null}
      {desc ? (
        <p style={{
          margin: '13px 0 0', fontSize: 'var(--t-sm)', lineHeight: 1.55, color: 'var(--text-2)',
          whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
          display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden',
        }}>{desc}</p>
      ) : null}
      {files.length ? (
        <div className="row gap2" style={{ marginTop: 11, flexWrap: 'wrap' }}>
          {files.map((f) => (
            <a key={f.id} href={eventAttachmentUrl(mt.id, f.id)} target="_blank" rel="noreferrer" download
               title={`Download ${f.name}`}
               style={{
                 display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: 240, textDecoration: 'none',
                 padding: '4px 8px', border: '1px solid var(--hairline)', borderRadius: 'var(--r-sm)',
                 background: 'var(--bg-elev)', color: 'var(--text-2)', fontSize: 'var(--t-xs)',
               }}>
              <Icon name="paperclip" size={13} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
              {fmtBytes(f.size_bytes) ? <span className="faint" style={{ fontSize: 'var(--t-2xs)' }}>{fmtBytes(f.size_bytes)}</span> : null}
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function MentionHero({ n }) {
  const m = n.meta || {};
  const quote = m.quote || n.body;
  // Just the quoted message — the reply composer docks in the card footer (see ReadingPane).
  return (
    <div className="nxr__quote">
      <div className="nxr__quote-head">
        <ActorAvatar n={n} size={24} />
        <span className="nxr__quote-name">{senderName(n, 'Someone')}</span>
        <span className="nxr__quote-meta">in #{m.thread || m.channel_name || 'thread'} · {relTime(n.created_at)} ago</span>
      </div>
      <p className="nxr__quote-body">{quote}</p>
    </div>
  );
}

function SignalHero({ n }) {
  const m = n.meta || {};
  const conf = m.conf ?? 0.74;
  const threshold = m.threshold ?? 0.7;
  return (
    <div className="card card--pad nhero row gap5" style={{ alignItems: 'center' }}>
      <Gauge value={conf} size={120} label="CONFIDENCE" display={conf.toFixed(2)} />
      <div className="col gap2" style={{ flex: 1 }}>
        <div className="col gap1">
          <span className="eyebrow">THRESHOLD</span>
          <span className="strong">Crossed {threshold.toFixed(2)} — now {conf.toFixed(2)}</span>
        </div>
        {m.solution ? (
          <div className="col gap1">
            <span className="eyebrow">SUBJECT</span>
            <span>{m.solution}</span>
          </div>
        ) : null}
        {m.ready !== false ? (
          <span className="pill-flag pill-flag--accent"><Icon name="check" size={12} />Decision-ready</span>
        ) : null}
      </div>
    </div>
  );
}

function DecisionHero({ n }) {
  const m = n.meta || {};
  const conf = m.conf ?? 0.78;
  return (
    <div className="card card--pad nhero">
      <div className="row between" style={{ marginBottom: 12 }}>
        <span className="eyebrow">RECOMMENDED SOLUTION</span>
        <span className="chip chip--mono">{m.options || 1} CANDIDATES SCORED</span>
      </div>
      <div className="row between" style={{ alignItems: 'center' }}>
        <div className="col gap1">
          <span className="strong" style={{ fontSize: 16 }}>{m.solution || n.title}</span>
          <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Clears the decision bar — approve to generate Act tasks.</span>
        </div>
        <div className="col gap1" style={{ alignItems: 'flex-end', flex: 'none' }}>
          <span className="metric__value metric__value--accent" style={{ fontSize: 30 }}>{conf.toFixed(2)}</span>
          <span className="metric__label">CONFIDENCE</span>
        </div>
      </div>
    </div>
  );
}

function TaskHero({ n }) {
  const m = n.meta || {};
  return (
    <div className={`card card--pad nhero ${m.atrisk ? 'nhero--risk' : ''}`}>
      {m.atrisk ? <div className="nbanner nbanner--risk"><Icon name="flag" size={13} />At risk — scheduled finish is past the committed date.</div> : null}
      <div className="nprops">
        <div className="nprop"><span className="nprop__k">Status</span><span className="nprop__v"><span className="status-pill">{m.status || 'In Progress'}</span></span></div>
        <div className="nprop">
          <span className="nprop__k">Assignee</span>
          <span className="nprop__v row gap1" style={{ alignItems: 'center' }}>
            {m.assignee ? <><RealAvatar id={m.assignee_avatar} seed={m.assignee} size={18} rounded style={{ borderRadius: '50%' }} /><span>{m.assignee}</span></> : <span>—</span>}
          </span>
        </div>
        <div className="nprop"><span className="nprop__k">Due</span><span className="nprop__v mono">{m.due || '—'}</span></div>
        {m.blocker ? (
          <div className="nprop nprop--danger">
            <span className="nprop__k">Blocked by</span>
            <span className="nprop__v">
              {m.blocker.code ? <span className="ent-code">{m.blocker.code}</span> : null} <span>{m.blocker.name || m.blocker.code}</span>
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function LaunchHero({ n }) {
  const m = n.meta || {};
  const good = m.good !== false;
  const col = good ? 'var(--success)' : 'var(--danger)';
  const series = m.series || [12, 14, 16, 18, 21];
  return (
    <div className="card card--pad nhero">
      <div className="row between" style={{ marginBottom: 10 }}>
        <span className="eyebrow">POST-SHIP METRIC</span>
        <span className="pill-flag" style={{ color: col, background: `color-mix(in srgb,${col} 14%,transparent)` }}>
          <Icon name={good ? 'arrowUp' : 'arrowDn'} size={12} />{good ? 'Improving' : 'Regressing'}
        </span>
      </div>
      <div className="row between" style={{ alignItems: 'flex-end' }}>
        <div className="col gap1">
          <span className="strong" style={{ fontSize: 15 }}>{m.metric || 'Metric'}</span>
          <span className="metric__value" style={{ fontSize: 28, color: col }}>{m.delta || ''}</span>
        </div>
        <div style={{ flex: 'none' }}><Spark values={series} w={180} h={48} color={col} /></div>
      </div>
    </div>
  );
}

function IntegrationHero({ n }) {
  const m = n.meta || {};
  const st = m.status || 'error';
  const map = {
    error: { c: 'var(--danger)', t: 'Disconnected' },
    auth: { c: 'var(--warn)', t: 'Needs re-auth' },
    synced: { c: 'var(--success)', t: 'Healthy' },
  };
  const s = map[st] || map.error;
  return (
    <div className="card card--pad nhero row gap2" style={{ alignItems: 'center' }}>
      <span className="nlogo"><BrandLogo name={m.tool || 'Datadog'} size={30} /></span>
      <div className="col gap1" style={{ flex: 1 }}>
        <div className="row gap2" style={{ alignItems: 'center' }}>
          <span className="strong">{m.tool || n.title}</span>
          <span className="pill-flag" style={{ color: s.c, background: `color-mix(in srgb,${s.c} 14%,transparent)` }}><span className="dot" style={{ background: s.c }} />{s.t}</span>
        </div>
        <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{m.detail || n.body}</span>
      </div>
    </div>
  );
}

function AnnouncementHero({ n }) {
  const m = n.meta || {};
  const level = String(m.level || 'info').toLowerCase();
  const tone = level === 'critical' ? 'danger' : level === 'warn' ? 'warn' : 'accent';
  const badge = level === 'critical' ? 'Critical' : level === 'warn' ? 'Important' : 'Announcement';
  return (
    <div className={`card card--pad nhero nhero--ann nhero--${tone}`}>
      <div className="row between" style={{ marginBottom: 8, alignItems: 'center' }}>
        <span className="row gap1" style={{ alignItems: 'center' }}>
          <PlatformAvatar size={22} style={{ marginRight: 2 }} />
          <span className="eyebrow">FROM VERNAIS</span>
        </span>
        <span className={`nann__badge nann__badge--${tone}`}>{badge}</span>
      </div>
      {/* PLAIN TEXT, ALWAYS. The body is authored by a platform admin but rendered inside every
          tenant's UI — treating it as markup would make the admin console an injection vector into
          every workspace. `white-space: pre-wrap` keeps the author's line breaks without it. */}
      <p className="nann__body">{String(n.body || '').trim() || 'No further detail was included.'}</p>
      <div className="nann__foot">
        <span>Platform announcement · every workspace</span>
      </div>
    </div>
  );
}

function DigestHero({ n, onNavigate, onOpenInitiative }) {
  const stats = (n.meta || {}).stats || [];
  return (
    <div className="card card--pad nhero">
      <div className="row between" style={{ marginBottom: 6 }}>
        <span className="eyebrow">SINCE YOU WERE AWAY</span>
      </div>
      {/* `window.location.hash = ...` navigated NOWHERE: this app routes by `activeSection`, not by
          hash, so every digest row was a dead link. These route through the same navigators every
          other card uses — a section id via onNavigate, an initiative target via onOpenInitiative
          (note `act` is a TAB on an initiative, not a section). */}
      <div className="nlist">
        {stats.map((s, i) => (
          <a key={i} className="nrow nrow--link" href="#" onClick={(e) => {
            e.preventDefault();
            if (s.initiative_id && onOpenInitiative) onOpenInitiative(s.initiative_id, s.tab || undefined);
            else if (s.section && onNavigate) onNavigate(s.section);
            else if (s.route && onNavigate) onNavigate(String(s.route).replace(/^#?\/?/, ''));
          }}>
            <span className={`metric__value ${s.accent ? 'metric__value--accent' : ''}`} style={{ fontSize: 22, minWidth: 34, textAlign: 'right' }}>{s.n}</span>
            <span className="nrow__t">{s.label}</span>
            <Icon name="arrowR" size={13} />
          </a>
        ))}
      </div>
    </div>
  );
}

// A quiet hairline row inside the card body (not a nested card) — the card is the only lifted surface.
function RoutedRow({ initiativeId, initiativeName, onOpen }) {
  if (!initiativeId) return null;
  return (
    <div className="nxr__routed">
      <span className="nxr__routed-main">
        <span className="nxr__routed-k"><Icon name="target" size={12} />Routed to</span>
        <span className="nxr__routed-v">{initiativeName || initiativeId}</span>
      </span>
      <Button variant="ghost" pill iconRight="arrowR" onClick={() => onOpen(initiativeId, 'Identify')}>Open</Button>
    </div>
  );
}

function ReadingPane({
  n, reply, onReplyChange, onReplySend, replyBusy,
  onOpenInitiative, onOpenCalendar, onOpenLiveChat, onOpenIntegration, onNavigate, onJoin,
  onMarkUnread, onArchive, onUnarchive, onDelete, archivedView = false,
}) {
  // RSVP local state — MUST be ABOVE the early return below (rules of hooks). A click reflects instantly.
  const [rsvp, setRsvp] = useState((n && n.meeting && n.meeting.my_rsvp) || null);
  useEffect(() => { setRsvp((n && n.meeting && n.meeting.my_rsvp) || null); }, [n && n.id]);  // eslint-disable-line
  if (!n) {
    return (
      <div className="nxr nxr--empty fade-in">
        <span className="nxr-empty__ring"><Icon name="inbox" size={22} /></span>
        <h3>Inbox zero</h3>
        <p>Nothing selected in this folder — signals, mentions, decisions and meeting notes land here as your workspace works.</p>
      </div>
    );
  }

  const t = resolveType(n.kind);
  const m = n.meta || {};
  const tags = m.tags || [];
  const cat = categoryOf(n.kind);
  const initId = m.initiative_id || m.initiative;
  const initName = m.initiative_name || '';
  const isMention = cat === 'mention';
  const isMeetingSummary = cat === 'meeting' && (n.kind === 'meeting' || m.action_items);
  const isMeetingEvent = !isMeetingSummary && !!n.meeting;
  const mt = n.meeting || {};
  // TRANSCRIPT TARGET. `target_id` is the ROUTING target and is an INITIATIVE id whenever the
  // meeting is linked to one — feeding that to the page opener opened nothing, which is why
  // "See transcript" appeared to do nothing. `page_id` is the transcript page itself. Old rows
  // have no `page_id`, so they fall back only when the ref really was a page; an old
  // initiative-kind ref now renders NO button rather than a broken one.
  const transcriptPageId = mt.transcript_ref
    && (mt.transcript_ref.page_id
        || (mt.transcript_ref.kind === 'page' ? mt.transcript_ref.target_id : null));

  // Open a Pages page (the meeting transcript) — the app deep-links a page via this event,
  // mirroring atmos-open-calendar-event / atmos-open-initiative (AppShell → setPageDeepLink).
  const openPage = (pageId) => {
    if (!pageId) return;
    try { window.dispatchEvent(new CustomEvent('atmos-open-page', { detail: { id: pageId } })); } catch { /* noop */ }
  };
  const doRsvp = async (e, status) => {
    e.stopPropagation();
    if (!n.meeting_id) return;
    const prev = rsvp;
    setRsvp(status);                 // optimistic — reflect the choice immediately
    const label = status === 'accepted' ? 'Going' : status === 'declined' ? 'Not going' : 'Maybe';
    try {
      // AWAITED. This was fire-and-forget with an unconditional success toast, so a failed RSVP
      // still told the user it was sent and left the wrong answer on screen.
      await rsvpMeeting(n.meeting_id, status);
      toast(`RSVP sent · ${label}`, { type: 'success' });
    } catch (err) {
      setRsvp(prev);                 // put the truth back
      toast(err?.message || 'Could not send your RSVP', { type: 'error' });
    }
  };

  // A REAL link to whatever this notification is about, so "Copy link" means something.
  const copyDeepLink = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    let path = '/inbox';
    if (initId) path = `/initiatives/${initId}`;
    else if (transcriptPageId || m.page_id) path = `/pages/${transcriptPageId || m.page_id}`;
    else if (n.meeting_id) path = `/calendar?event=${encodeURIComponent(n.meeting_id)}`;
    const url = `${origin}${path}`;
    try {
      navigator.clipboard?.writeText(url);
      toast(path === '/inbox' ? 'Inbox link copied' : 'Link copied', { type: 'success' });
    } catch {
      toast('Could not copy the link', { type: 'error' });
    }
  };

  const doProposal = async (e, accept) => {
    e.stopPropagation();
    if (!n.meeting_id || !m.proposal_id) return;
    try {
      await (accept ? acceptProposal : declineProposal)(n.meeting_id, m.proposal_id);
      toast(accept ? 'Time accepted — the meeting was moved' : 'Proposed time declined', { type: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not answer the proposal', { type: 'error' });
    }
  };

  // BODY hero — a recessed content panel; it never renders its own actions (those dock in the footer).
  let hero = null;
  if (isMeetingSummary) hero = <MeetingHero n={n} />;
  else if (isMention) hero = <MentionHero n={n} />;
  else if (cat === 'signal') hero = <SignalHero n={n} />;
  else if (cat === 'decision') hero = <DecisionHero n={n} />;
  else if (cat === 'task') hero = <TaskHero n={n} />;
  else if (cat === 'launch') hero = <LaunchHero n={n} />;
  else if (cat === 'integration') hero = <IntegrationHero n={n} />;
  else if (cat === 'announcement') hero = <AnnouncementHero n={n} />;
  else if (cat === 'digest') hero = <DigestHero n={n} onNavigate={onNavigate} onOpenInitiative={onOpenInitiative} />;
  else if (isMeetingEvent) hero = <MeetingEventHero n={n} />;

  // FOOTER actions — exactly ONE accent primary + ghost secondaries, all in one place.
  const actions = [];
  const push = (el) => actions.push(el);
  if (isMeetingSummary && m.page_id) push(<Button key="sum" variant="accent" pill icon="file" onClick={() => onOpenInitiative(initId, 'Identify')}>Open summary</Button>);
  // Transcript opens the transcript PAGE (not the calendar), and ONLY when a transcript exists.
  if (isMeetingSummary && m.page_id) {
    push(<Button key="tr" variant="ghost" pill icon="file" onClick={(e) => { e.stopPropagation(); openPage(m.page_id); }}>Transcript</Button>);
  }
  if (isMeetingEvent) {
    if (n.joinable) push(<Button key="join" variant="accent" pill icon="video" onClick={onJoin}>Join now</Button>);
    // RSVP ONLY WHERE IT MEANS SOMETHING. These three rendered on every meeting-event card,
    // including one that is already over (`meeting_overtime`), already running (`meeting_live`) or
    // whose proposal was already declined — where answering yes/no/maybe is not a real action.
    if (RSVPABLE.has(canonicalKind(n.kind))) {
      push(<Button key="rsvp-y" size="sm" variant="ghost" pill className={`rsvp-btn rsvp-btn--yes${rsvp === 'accepted' ? ' rsvp-btn--on' : ''}`} onClick={(e) => doRsvp(e, 'accepted')}>Yes</Button>);
      push(<Button key="rsvp-n" size="sm" variant="ghost" pill className={`rsvp-btn rsvp-btn--no${rsvp === 'declined' ? ' rsvp-btn--on' : ''}`} onClick={(e) => doRsvp(e, 'declined')}>No</Button>);
      push(<Button key="rsvp-m" size="sm" variant="ghost" pill className={`rsvp-btn rsvp-btn--maybe${rsvp === 'maybe' ? ' rsvp-btn--on' : ''}`} onClick={(e) => doRsvp(e, 'maybe')}>Maybe</Button>);
    }
    // ACCEPT / DECLINE A PROPOSED TIME. Both clients already existed in lib/meetingsApi and the
    // endpoints are live; the notification simply never offered them, so a time proposal was a
    // dead end in the inbox.
    if (canonicalKind(n.kind) === 'proposal' && m.proposal_id) {
      push(<Button key="pa" variant="accent" pill icon="check" onClick={(e) => doProposal(e, true)}>Accept time</Button>);
      push(<Button key="pd" variant="ghost" pill icon="x" onClick={(e) => doProposal(e, false)}>Decline</Button>);
    }
    if (transcriptPageId) {
      push(<Button key="mtr" variant="ghost" pill icon="file" onClick={(e) => { e.stopPropagation(); openPage(transcriptPageId); }}>Transcript</Button>);
    }
    // OPEN IN CALENDAR — `onOpenCalendar` was plumbed all the way from AppShell and never called,
    // so an invite had no way to reach its own event.
    if (n.meeting_id && onOpenCalendar) {
      push(<Button key="cal" variant="ghost" pill icon="calendar" onClick={(e) => { e.stopPropagation(); onOpenCalendar(n.meeting_id); }}>Open in Beam</Button>);
    }
  }
  // Carry the SPECIFIC solution/task through — InitiativesPage already reads deepLink.solutionId
  // and deepLink.taskId, so landing on the tab and making the user hunt for the row was avoidable.
  if (cat === 'decision' && initId) push(<Button key="dec" variant="accent" pill icon="check" onClick={() => onOpenInitiative(initId, 'Decide', m.solution_id ? { solutionId: m.solution_id } : undefined)}>Approve &amp; plan</Button>);
  if (cat === 'signal' && initId) push(<Button key="sig" variant="accent" pill iconRight="arrowR" onClick={() => onOpenInitiative(initId, 'Validate')}>Review evidence</Button>);
  if (cat === 'task' && initId) push(<Button key="task" variant="accent" pill iconRight="arrowR" onClick={() => onOpenInitiative(initId, 'Act', m.task_id ? { taskId: m.task_id } : undefined)}>Open ticket</Button>);
  if (cat === 'launch' && initId) push(<Button key="l" variant="accent" pill iconRight="arrowR" onClick={() => onOpenInitiative(initId, 'Measure')}>Open in Measure</Button>);
  // Reconnect lands on the SPECIFIC integration when the producer named one.
  if (cat === 'integration') push(<Button key="int" variant="accent" pill icon="plug" onClick={() => (m.slug && onOpenIntegration ? onOpenIntegration(m.slug) : onNavigate && onNavigate('integrations'))}>Reconnect</Button>);
  if (isMention) push(<Button key="lc" variant="ghost" pill iconRight="arrowR" onClick={() => onOpenLiveChat({ scope: m.scope, parent_id: m.parent_id })}>Open in Wire</Button>);
  if (n.joinable && !isMeetingEvent && !isMeetingSummary) push(<Button key="jn" variant="accent" pill icon="video" onClick={onJoin}>Join meeting</Button>);

  const hasFooter = isMention || actions.length > 0;
  const hint = archivedView
    ? 'Swipe a row left to restore, right to delete · Restore returns it to your inbox'
    : 'Swipe a row left to archive, right to delete · Archive keeps it, Delete removes it';

  return (
    <>
      <div className="nxr fade-in">
        {/* HEADER band — crumb + tools · title · sender identity */}
        <div className="nxr__header">
          <div className="nxr__crumbrow">
            <span className="nxr__crumb">
              <span className={`nxr__crumb-medal nmedal nmedal--${t.tint}`}><Icon name={t.icon} size={12} /></span>
              <span className="nxr__crumb-label">{t.label}</span>
            </span>
            <div className="nxr__tools">
              {/* COPY LINK — it copied the TITLE and then claimed "Link copied". A control that
                  lies about what it did is worse than one that is absent, so it now copies a real
                  deep link to the notification's own target and says which. */}
              <IconButton variant="ghost" size="sm" title="Copy link" onClick={() => copyDeepLink()}>
                <Icon name="copy" size={14} />
              </IconButton>
              {/* MARK UNREAD — `onMarkUnread`, `markInboxUnread` and POST /api/inbox/unread all
                  existed and were plumbed all the way down here, and nothing ever called it. */}
              {!archivedView && onMarkUnread && (
                <IconButton variant="ghost" size="sm" title="Mark unread" onClick={onMarkUnread}>
                  <Icon name="inbox" size={14} />
                </IconButton>
              )}
              {archivedView ? (
                <IconButton variant="ghost" size="sm" title="Restore to inbox" onClick={onUnarchive}><Icon name="refresh" size={14} /></IconButton>
              ) : (
                <IconButton variant="ghost" size="sm" title="Archive" onClick={onArchive}><Icon name="archive" size={14} /></IconButton>
              )}
              <IconButton variant="ghost" size="sm" title="Delete" className="nxr__tool-danger" onClick={onDelete}><Icon name="trash" size={14} /></IconButton>
            </div>
          </div>
          <h1 className="nxr__title">{n.title || t.label}</h1>
          <div className="nxr__meta">
            <ActorAvatar n={n} size={30} />
            <span className="nxr__actor">{senderName(n, 'Vernais')}</span>
            {n.body ? (
              <>
                <span className="nxr__sep" aria-hidden="true">·</span>
                <span className="nxr__srcline">{n.body}</span>
              </>
            ) : null}
            <span className="nxr__when">{relTime(n.created_at)} ago</span>
          </div>
        </div>

        {/* BODY band — the type panel, then a quiet routed row + tags */}
        <div className="nxr__body">
          {hero}
          <RoutedRow initiativeId={initId} initiativeName={initName} onOpen={onOpenInitiative} />
          {tags.length ? (
            <div className="nxr__tags">
              {tags.map((tg) => <span key={tg} className="chip chip--mono">{String(tg).toUpperCase()}</span>)}
            </div>
          ) : null}
        </div>

        {/* FOOTER band — the reply composer (mentions) + the action row */}
        {hasFooter ? (
          <div className="nxr__footer">
            {isMention ? (
              <div className="nxr__reply">
                <Textarea rows={2} placeholder="Write a reply…" value={reply} onChange={(e) => onReplyChange(e.target.value)} />
                <Button variant="accent" pill icon="share" disabled={!reply.trim() || replyBusy} onClick={onReplySend} style={{ alignSelf: 'flex-end' }}>
                  {replyBusy ? 'Sending…' : 'Send reply'}
                </Button>
              </div>
            ) : null}
            {actions.length ? <div className="nxr__cta">{actions}</div> : null}
          </div>
        ) : null}
      </div>
      <div className="nxr__hint">{hint}</div>
    </>
  );
}

/* ── Wallpaper picker — a small control pinned to the reading pane; opens a
   popover grid of ambient backgrounds (+ None). Persists per device. ── */
function InboxBgPicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="ibx-wall" ref={ref}>
      <button
        type="button"
        className={`ibx-wall__btn${value ? ' ibx-wall__btn--on' : ''}`}
        title="Background" aria-label="Choose inbox background" aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="layers" size={15} />
      </button>
      {open ? (
        <div className="ibx-wallpop" role="dialog" aria-label="Inbox background">
          <div className="ibx-wallpop__head">
            <span className="ibx-wallpop__t">Background</span>
            {value ? <span className="ibx-wallpop__name">{inboxBgName(value)}</span> : <span className="ibx-wallpop__name">None</span>}
          </div>
          <div className="ibx-wallpop__grid" role="listbox" aria-label="Backgrounds">
            <button
              type="button"
              className={`ibx-cell ibx-cell--none${!value ? ' ibx-cell--on' : ''}`}
              role="option" aria-selected={!value} title="None"
              onClick={() => { onChange(''); setOpen(false); }}
            >
              {!value ? <span className="ibx-cell__check"><Icon name="check" size={11} /></span> : <Icon name="x" size={13} />}
            </button>
            {INBOX_BG_IDS.map((id) => (
              <button
                key={id}
                type="button"
                className={`ibx-cell${value === id ? ' ibx-cell--on' : ''}`}
                role="option" aria-selected={value === id} title={inboxBgName(id)}
                onClick={() => { onChange(id); setOpen(false); }}
              >
                <InboxBackground id={id} className="ibx-cell__art" />
                {value === id ? <span className="ibx-cell__check"><Icon name="check" size={11} /></span> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function InboxPage({
  onOpenInitiative,
  onOpenCalendar,
  onOpenLiveChat,
  onOpenIntegration,
  onNavigate,
}) {
  const [items, setItems] = useState(null);            // active (non-archived) items
  const [archivedItems, setArchivedItems] = useState(null); // the archived bin
  const [selId, setSelId] = useState(null);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const aliveRef = useRef(true);

  const viewingArchived = filter === 'archived';

  // Keep the MasterPanel inbox badge in sync — dispatched after every read/archive/delete. Carrying
  // the NEW unread count in `detail.unread` lets the shell drop the badge INSTANTLY (optimistic)
  // instead of waiting a full API round-trip for its re-poll — the "dot disappears late" fix.
  // Callers that already know the post-change active list pass its count; otherwise it falls back to
  // the freshest rendered items (via a ref, since setItems is async).
  const itemsRef = useRef([]);
  useEffect(() => { itemsRef.current = items; }, [items]);
  const emitChanged = useCallback((unread) => {
    const n = typeof unread === 'number'
      ? unread
      : (itemsRef.current || []).filter((x) => !x.read).length;
    try { window.dispatchEvent(new CustomEvent('atmos-inbox-changed', { detail: { unread: n } })); } catch { /* noop */ }
  }, []);

  const load = useCallback(async (showBusy) => {
    if (showBusy) setBusy(true);
    try {
      const d = await listInbox();
      if (aliveRef.current) setItems(d.items || []);
    } catch {
      if (aliveRef.current) setItems((p) => p || []);
    } finally {
      if (aliveRef.current && showBusy) setBusy(false);
    }
  }, []);

  const loadArchived = useCallback(async () => {
    try {
      const d = await listInbox(true);
      if (aliveRef.current) setArchivedItems(d.items || []);
    } catch {
      if (aliveRef.current) setArchivedItems((p) => p || []);
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    load(false);
    loadArchived();
    const t = setInterval(() => load(false), 20000);
    return () => { aliveRef.current = false; clearInterval(t); };
  }, [load, loadArchived]);

  const activeAll = items || [];
  const archivedAll = archivedItems || [];
  const all = viewingArchived ? archivedAll : activeAll;   // the displayed list

  const counts = useMemo(() => {
    const c = { all: activeAll.length, unread: 0, archived: archivedAll.length };
    CAT_FILTERS.forEach((f) => { c[f.id] = 0; });
    activeAll.forEach((n) => {
      if (!n.read) c.unread += 1;
      const cat = categoryOf(n.kind);
      if (c[cat] != null) c[cat] += 1;
    });
    return c;
  }, [activeAll, archivedAll]);

  const filtered = useMemo(() => {
    let list = all;
    if (!viewingArchived) {
      if (filter === 'unread') list = list.filter((n) => !n.read);
      else if (filter !== 'all') list = list.filter((n) => categoryOf(n.kind) === filter);
    }
    const term = q.trim().toLowerCase();
    if (term) {
      list = list.filter((n) =>
        `${n.title} ${n.body} ${(n.actor && n.actor.name) || ''} ${(n.meeting && n.meeting.title) || ''}`.toLowerCase().includes(term));
    }
    return list;
  }, [all, filter, q, viewingArchived]);

  useEffect(() => {
    if (selId && !all.some((n) => n.id === selId)) setSelId(null);
  }, [all, selId]);

  useEffect(() => {
    if (!filtered.length) return;
    if (!selId || !filtered.some((n) => n.id === selId)) setSelId(filtered[0].id);
  }, [filtered, filter]);

  const selected = all.find((n) => n.id === selId) || null;
  const bg = inboxBgFor(selected);   // per-notification art wallpaper — deterministic + automatic (no picker)

  useEffect(() => { setReply(''); }, [selId]);

  const select = (n) => {
    setSelId(n.id);
    if (!viewingArchived && !n.read) {
      const next = (items || []).map((x) => (x.id === n.id ? { ...x, read: true } : x));
      setItems(next);
      markInboxRead([n.id]);
      emitChanged(next.filter((x) => !x.read).length);
    }
  };

  const markAll = () => {
    setItems((prev) => (prev || []).map((x) => ({ ...x, read: true })));
    markInboxRead();
    emitChanged(0);
  };

  const handleMarkUnread = async () => {
    if (!selected) return;
    const next = (items || []).map((x) => (x.id === selected.id ? { ...x, read: false } : x));
    setItems(next);
    emitChanged(next.filter((x) => !x.read).length);
    await markInboxUnread([selected.id]);
  };

  const handleArchive = async () => {
    if (!selected) return;
    const it = selected;
    const next = (items || []).filter((x) => x.id !== it.id);
    setItems(next);
    setArchivedItems((prev) => [{ ...it, archived: true }, ...(prev || []).filter((x) => x.id !== it.id)]);
    setSelId(null);
    emitChanged(next.filter((x) => !x.read).length);
    await archiveInbox([it.id]);
    toast('Archived', { kind: 'success' });
  };

  const handleUnarchive = async () => {
    if (!selected) return;
    const it = selected;
    setArchivedItems((prev) => (prev || []).filter((x) => x.id !== it.id));
    setSelId(null);
    await unarchiveInbox([it.id]);
    load(false);          // pull the restored item back into the active list
    emitChanged();
    toast('Restored to inbox', { kind: 'success' });
  };

  const handleDelete = async () => {
    if (!selected) return;
    const id = selected.id;
    const next = (items || []).filter((x) => x.id !== id);
    setItems(next);
    setArchivedItems((prev) => (prev || []).filter((x) => x.id !== id));
    setSelId(null);
    emitChanged(next.filter((x) => !x.read).length);
    await deleteInbox([id]);
    toast('Deleted', { kind: 'danger' });
  };

  // swipe on a list row (LEFT = archive / restore, RIGHT = delete) — works for any row.
  const doSwipe = useCallback((n, action) => {
    const id = n.id;
    if (selId === id) setSelId(null);
    if (action === 'archive') {
      setItems((prev) => (prev || []).filter((x) => x.id !== id));
      setArchivedItems((prev) => [{ ...n, archived: true }, ...(prev || []).filter((x) => x.id !== id)]);
      archiveInbox([id]);
      toast(`Archived · ${n.title || resolveType(n.kind).label}`, { kind: 'success' });
    } else if (action === 'unarchive') {
      setArchivedItems((prev) => (prev || []).filter((x) => x.id !== id));
      unarchiveInbox([id]).then(() => load(false));
      toast(`Restored · ${n.title || resolveType(n.kind).label}`, { kind: 'success' });
    } else {
      setItems((prev) => (prev || []).filter((x) => x.id !== id));
      setArchivedItems((prev) => (prev || []).filter((x) => x.id !== id));
      deleteInbox([id]);
      toast(`Deleted · ${n.title || resolveType(n.kind).label}`, { kind: 'danger' });
    }
    emitChanged();
  }, [selId, emitChanged, load]);

  const handleReplySend = async () => {
    if (!selected || categoryOf(selected.kind) !== 'mention') return;
    const m = selected.meta || {};
    const text = reply.trim();
    if (!text || !m.parent_id) return;
    setReplyBusy(true);
    try {
      await livechatApi.sendMessage({
        scope: m.scope || 'channel',
        parent_id: m.parent_id,
        content: text,
        kind: 'text',
        mentions: selected.actor?.id ? [selected.actor.id] : [],
      });
      setReply('');
      toast('Reply sent', { kind: 'success' });
    } catch (e) {
      toast(e.message || 'Could not send reply', { kind: 'danger' });
    } finally {
      setReplyBusy(false);
    }
  };

  const openCal = (eid) => {
    if (onOpenCalendar) onOpenCalendar(eid);
    else openInCalendar(eid);
  };

  const folderLabel = [...VIEW_FILTERS, ...CAT_FILTERS].find((f) => f.id === filter)?.label || 'All';

  return (
    <div className="split inbox-split">
      {/* The "NOTIFICATIONS · Views · Categories" left rail was removed (2026-07-21). Every
          entry was a filter, so both groups now live in the list header's Filter dropdown,
          matching Initiatives. No topbar search here — the list keeps its own inline search. */}

      <div className="inbox-list-col">
        {/* list header — folder + live unread count, search, All·Unread segmented control */}
        <div className="nxl-head">
          <div className="nxl-titlerow">
            <h2 className="nxl-title">{folderLabel === 'All' || folderLabel === 'Unread' ? 'Inbox' : folderLabel}</h2>
            {viewingArchived ? (
              <span className="nxl-count nxl-count--zero"><Icon name="archive" size={10} />{counts.archived} archived</span>
            ) : counts.unread > 0 ? (
              <span className="nxl-count">{counts.unread} new</span>
            ) : (
              <span className="nxl-count nxl-count--zero"><Icon name="check" size={10} />caught up</span>
            )}
            <span className="grow" />
            {!viewingArchived && (
              <IconButton variant="ghost" size="sm" title="Mark all read" disabled={!counts.unread} onClick={markAll}>
                <Icon name="check" size={14} />
              </IconButton>
            )}
            <SectionFilter
              ariaLabel="Filter notifications"
              rows={[
                { key: 'view', label: 'View',
                  value: VIEW_FILTERS.some((f) => f.id === filter) ? filter : 'all',
                  onChange: (v) => { setFilter(v); setSelId(null); },
                  options: VIEW_FILTERS.map((f) => ({ value: f.id, label: f.label,
                    count: f.id === 'all' ? counts.all : f.id === 'archived' ? counts.archived : counts.unread })) },
                { key: 'cat', label: 'Category',
                  value: CAT_FILTERS.some((f) => f.id === filter) ? filter : 'all',
                  onChange: (v) => { setFilter(v); setSelId(null); },
                  options: [{ value: 'all', label: 'All categories', count: counts.all },
                    ...CAT_FILTERS.map((f) => ({ value: f.id, label: f.label, count: counts[f.id] || 0 }))] },
              ]}
              onReset={() => { setFilter('all'); setSelId(null); setQ(''); }}
            />
          </div>
          <div className="nxl-search">
            <Icon name="search" size={13} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search notifications…"
              aria-label="Search inbox"
            />
            {q ? (
              <button type="button" className="nxl-search__clear" aria-label="Clear search" onClick={() => setQ('')}>
                <Icon name="x" size={11} />
              </button>
            ) : null}
          </div>
        </div>
        <div className="inbox-list-col__scroll">
          {(viewingArchived ? archivedItems : items) === null ? (
            <div className="nxl-skel">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="nxl-skel__row">
                  <Skeleton width={36} height={36} style={{ borderRadius: 10, flex: 'none' }} />
                  <div className="nxl-skel__lines">
                    <Skeleton width="72%" height={12} />
                    <Skeleton width="48%" height={10} />
                  </div>
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="nxl-empty">
              <span className="nxl-empty__ring"><Icon name={viewingArchived ? 'archive' : 'inbox'} size={18} /></span>
              <div className="nxl-empty__t">{viewingArchived ? 'No archived notifications' : `Nothing in ${folderLabel.toLowerCase()}`}</div>
              <div className="nxl-empty__s">{viewingArchived ? 'Archived items you keep will show up here.' : 'New notifications land here in real time.'}</div>
            </div>
          ) : (
            groupByDay(filtered).map((g) => (
              <div key={g.label} className="nxl-group">
                <div className="nxl-day"><span>{g.label}</span></div>
                {g.items.map((n) => (
                  <InboxItemRow key={n.id} n={n} active={n.id === selId} archived={viewingArchived} onClick={() => select(n)} onSwipe={(a) => doSwipe(n, a)} />
                ))}
              </div>
            ))
          )}
        </div>
      </div>
      <div className={`split__main nread-wrap${bg ? ' nread-wrap--wall' : ''}${bg && bg.startsWith('art') ? ' nread-wrap--photo' : ''}`}>
        {bg ? (
          <div className="nread-bg" aria-hidden="true">
            <InboxBackground id={bg} className="nread-bg__art" />
          </div>
        ) : null}
        <div className="nread-col">
          <ReadingPane
            n={selected}
            reply={reply}
            onReplyChange={setReply}
            onReplySend={handleReplySend}
            replyBusy={replyBusy}
            onOpenInitiative={onOpenInitiative || (() => {})}
            onOpenCalendar={openCal}
            onOpenLiveChat={onOpenLiveChat || (() => {})}
            onOpenIntegration={onOpenIntegration}
            onNavigate={onNavigate}
            onJoin={() => selected?.meeting_id && openMeeting(selected.meeting_id)}
            onMarkUnread={handleMarkUnread}
            onArchive={handleArchive}
            onUnarchive={handleUnarchive}
            onDelete={handleDelete}
            archivedView={viewingArchived}
          />
        </div>
      </div>
    </div>
  );
}
