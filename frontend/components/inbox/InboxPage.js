'use client';

/*
  Inbox — a premium, full-screen, two-pane notification center (think Linear / a top-tier AI-SaaS inbox).
  LEFT: searchable, filterable, day-grouped list of notifications, each with the triggering person's AVATAR
  + a type badge. RIGHT: a rich detail pane — who/what/when, a live meeting card (organizer + attendee
  avatars with RSVP state, a Join-now / open-in-calendar action). Per-item read on open + Mark-all-read;
  polls so a meeting going live appears without a refresh. OUR theme (design-system tokens, ib-* classes).

  Data per item (enriched server-side): {id, kind, title, body, read, created_at, meeting_id,
    actor:{id,name,email,avatar}, joinable, meeting:{title,starts_at,ends_at,all_day,meeting_state,
    ended_reason, organizer:{...}, attendees:[{...,status}]}}.
*/

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import Avatar from '@/lib/avatars';
import { AtmosphorMark } from '@/components/AtmosphorLogo';
import { listInbox, markInboxRead, openMeeting } from '@/lib/meetingsApi';
import './inbox.css';

// PURE system reminders (the scheduler, no human acted) wear the Atmos "A" mark. Everything else is a
// person's action (rsvp / proposal / start / invite / a time the organizer changed) and shows that person —
// the actor, falling back to the meeting organizer — and only the Atmos "A" if no real person resolves
// (never a blank "?").
const SYSTEM_KINDS = new Set(['meeting_ready', 'meeting_overtime']);
const isSystem = (kind) => SYSTEM_KINDS.has(kind);
// a usable person = a real chosen avatar OR a real name (not the "" / "Someone" placeholder)
const hasPerson = (a) => !!(a && (a.avatar || (a.name && a.name.trim() && a.name !== 'Someone')));

// ── per-kind presentation (icon glyph + label + a CSS tint class) ────────────────────────────────────
const KIND = {
  meeting_ready:     { label: 'Ready to start',   icon: 'cal',   cls: 'ready' },
  meeting_live:      { label: 'Live now',          icon: 'cam',   cls: 'live' },
  meeting_overtime:  { label: 'Overtime',          icon: 'clock', cls: 'warn' },
  invite:            { label: 'Invitation',        icon: 'cal',   cls: 'invite' },
  meeting_invite:    { label: 'Invitation',        icon: 'cal',   cls: 'invite' },
  rsvp:              { label: 'Response',           icon: 'check', cls: 'rsvp' },
  proposal:          { label: 'New time proposed',  icon: 'clock', cls: 'rsvp' },
  time_changed:      { label: 'Time changed',       icon: 'clock', cls: 'invite' },
  proposal_declined: { label: 'Proposal declined',  icon: 'x',     cls: 'muted' },
  ooo_declined:      { label: 'Out of office',      icon: 'moon',  cls: 'muted' },
};
const META = (k) => KIND[k] || { label: 'Notification', icon: 'bell', cls: 'muted' };

const G = {
  cal:   <><rect x="3.5" y="4.5" width="17" height="16" rx="2" /><path d="M3.5 9h17M8 2.5v4M16 2.5v4" /></>,
  cam:   <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m21 8-5 4 5 4V8z" /></>,
  bell:  <><path d="M6 8a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" /><path d="M9.5 20a2.5 2.5 0 0 0 5 0" /></>,
  check: <path d="M20 6 9 17l-5-5" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  x:     <path d="M18 6 6 18M6 6l12 12" />,
  moon:  <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z" />,
  search:<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  refresh:<><path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v5h-5" /></>,
  inbox: <><path d="M3 13h5l2 3h4l2-3h5" /><path d="M5 5h14l2 8v6H3v-6L5 5Z" /></>,
  pin:   <><path d="M12 21v-7" /><path d="M9 3h6l-1 6 3 2v2H7v-2l3-2-1-6Z" /></>,
  back:  <path d="M15 18l-6-6 6-6" />,
  dot:   <circle cx="12" cy="12" r="4" />,
};
function Ic({ k, size = 18 }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{G[k] || G.bell}</svg>;
}

function openInCalendar(eid) {
  if (typeof window !== 'undefined' && eid) window.dispatchEvent(new CustomEvent('atmos-open-calendar-event', { detail: { eid } }));
}

// ── time helpers ─────────────────────────────────────────────────────────────────────────────────────
function asDate(ts) {
  if (!ts) return null;
  const d = new Date(ts.includes('Z') || ts.includes('+') ? ts : `${ts}Z`);   // notification ts are UTC
  return isNaN(d) ? null : d;
}
function relTime(ts) {
  const d = asDate(ts);
  if (!d) return '';
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
function dayBucket(ts) {
  const d = asDate(ts);
  if (!d) return 'Earlier';
  const now = new Date();
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return 'This week';
  return 'Earlier';
}
// meeting times are LOCAL naive ISO (no Z) — parse as local
function localDate(ts) { if (!ts) return null; const d = new Date(ts); return isNaN(d) ? null : d; }
function fmtMeetingWhen(m) {
  const s = localDate(m.starts_at), e = localDate(m.ends_at);
  if (!s) return '';
  const day = s.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  if (m.all_day) return `${day} · All day`;
  const t = (x) => x.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${day} · ${t(s)}${e ? ` to ${t(e)}` : ''}`;
}
function stateMeta(m) {
  if (!m) return null;
  const st = m.meeting_state;
  if (st === 'live') return { label: 'Live now', cls: 'live' };
  if (st === 'ended') return m.ended_reason === 'not_started'
    ? { label: 'Not held', cls: 'muted' } : { label: 'Ended', cls: 'muted' };
  return { label: 'Scheduled', cls: 'sched' };
}

const RSVP_BADGE = {
  accepted:  { t: 'Going',     cls: 'ok' },
  declined:  { t: 'Declined',  cls: 'no' },
  maybe:     { t: 'Maybe',     cls: 'maybe' },
  organizer: { t: 'Organizer', cls: 'org' },
  pending:   { t: 'Invited',   cls: 'pend' },
};

const TILE_COLORS = ['#dbeafe', '#dcfce7', '#fef3c7', '#fae8ff', '#e0e7ff', '#fee2e2', '#d1fae5', '#ffedd5'];
function tileColor(seed) {
  const s = String(seed || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length];
}
function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts[1] ? parts[1][0] : '')).toUpperCase();
}
function PersonAvatar({ person, size = 40 }) {
  const p = person || {};
  // Show ONLY a real, chosen avatar (resolved from the users table). If none resolves, render clean
  // INITIALS — never a fabricated DiceBear character, so the inbox can't show a "stranger" who isn't a
  // real workspace user. The same unresolved person always renders the same initials tile.
  if (p.avatar) return <Avatar id={p.avatar} seed={p.id || p.email || p.name || 'x'} size={size} rounded />;
  return (
    <span className="ib-initials" style={{ width: size, height: size, background: tileColor(p.id || p.email || p.name), fontSize: Math.round(size * 0.4) }}>
      {initialsOf(p.name)}
    </span>
  );
}

// the Atmos "A" mark on a soft branded tile — the avatar for system notifications
function SystemAvatar({ size = 40 }) {
  return (
    <span className="ib-sysava" style={{ width: size, height: size }}>
      <AtmosphorMark size={Math.round(size * 0.62)} />
    </span>
  );
}

// system reminders wear the Atmos mark; a person's action shows that person; an unresolvable person
// (legacy / deleted meeting) falls back to the Atmos mark — NEVER a blank "?" face.
function ActorAvatar({ n, size = 40 }) {
  if (isSystem(n.kind)) return <SystemAvatar size={size} />;
  if (hasPerson(n.actor)) return <PersonAvatar person={n.actor} size={size} />;
  return <SystemAvatar size={size} />;
}

// ── the list row ───────────────────────────────────────────────────────────────────────────────────
function Row({ n, active, onClick }) {
  const meta = META(n.kind);
  return (
    <button type="button" className={`ib-row${active ? ' active' : ''}${n.read ? '' : ' unread'}`} onClick={onClick}>
      <span className="ib-row-dot" aria-hidden="true" />
      <span className="ib-ava">
        <ActorAvatar n={n} size={40} />
        <span className={`ib-ava-badge k-${meta.cls}`} title={meta.label}><Ic k={meta.icon} size={11} /></span>
      </span>
      <span className="ib-row-main">
        <span className="ib-row-top">
          <span className="ib-row-title">{n.title || meta.label}</span>
          <span className="ib-row-time">{relTime(n.created_at)}</span>
        </span>
        {n.body ? <span className="ib-row-body">{n.body}</span> : null}
        <span className="ib-row-meta">
          <span className={`ib-chip k-${meta.cls}`}>{meta.label}</span>
          {n.kind === 'meeting_live' ? <span className="ib-livedot" aria-hidden="true" /> : null}
        </span>
      </span>
    </button>
  );
}

// ── the detail pane ─────────────────────────────────────────────────────────────────────────────────
function Detail({ n, onJoin, onView, onBack }) {
  const meta = META(n.kind);
  const m = n.meeting;
  const sm = stateMeta(m);
  const when = m ? fmtMeetingWhen(m) : '';
  const abs = asDate(n.created_at);
  return (
    <div className="ib-detail">
      <div className="ib-detail-bar">
        <button type="button" className="ib-back" onClick={onBack} aria-label="Back"><Ic k="back" size={18} /></button>
        <span className={`ib-chip lg k-${meta.cls}`}><Ic k={meta.icon} size={13} /> {meta.label}</span>
        <span className="ib-detail-time">{abs ? abs.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</span>
      </div>

      <div className="ib-detail-scroll">
        <div className="ib-detail-head">
          <span className="ib-ava xl">
            <ActorAvatar n={n} size={64} />
            <span className={`ib-ava-badge k-${meta.cls}`}><Ic k={meta.icon} size={13} /></span>
          </span>
          <div className="ib-detail-who">
            <div className="ib-detail-actor">{(!isSystem(n.kind) && hasPerson(n.actor)) ? n.actor.name : 'Atmos'}</div>
            <div className="ib-detail-sub">{meta.label}{relTime(n.created_at) ? ` · ${relTime(n.created_at)} ago` : ''}</div>
          </div>
        </div>

        <h2 className="ib-detail-title">{n.title || meta.label}</h2>
        {n.body ? <p className="ib-detail-body">{n.body}</p> : null}

        {m ? (
          <div className="ib-mcard">
            <div className="ib-mcard-top">
              <span className="ib-mcard-ic"><Ic k={m.meeting_state === 'live' ? 'cam' : 'cal'} size={18} /></span>
              <div className="ib-mcard-headtext">
                <div className="ib-mcard-title">{m.title}</div>
                <div className="ib-mcard-when">{when}</div>
              </div>
              {sm ? <span className={`ib-state k-${sm.cls}`}>{sm.cls === 'live' ? <span className="ib-livedot" /> : null}{sm.label}</span> : null}
            </div>

            {Array.isArray(m.attendees) && m.attendees.length ? (
              <div className="ib-att">
                <div className="ib-att-label">{m.attendees.length} {m.attendees.length === 1 ? 'person' : 'people'}</div>
                <div className="ib-att-list">
                  {m.attendees.map((a) => {
                    const rb = RSVP_BADGE[a.status] || RSVP_BADGE.pending;
                    return (
                      <div className="ib-att-row" key={a.id || a.name}>
                        <PersonAvatar person={a} size={30} />
                        <span className="ib-att-name">{a.name}</span>
                        <span className={`ib-rsvp r-${rb.cls}`}>{rb.t}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="ib-mcard-acts">
              {n.joinable ? (
                <button type="button" className="ib-btn primary" onClick={onJoin}><Ic k="cam" size={15} /> Join now</button>
              ) : null}
              <button type="button" className="ib-btn ghost" onClick={onView}><Ic k="cal" size={15} /> Open in calendar</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DetailEmpty() {
  return (
    <div className="ib-detail empty">
      <div className="ib-empty-art"><Ic k="inbox" size={30} /></div>
      <div className="ib-empty-h">Select a notification</div>
      <p className="ib-empty-p">Invites, responses, time changes and live meetings show up here. Pick one to see the details and respond or join.</p>
    </div>
  );
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'meetings', label: 'Meetings' },
];
const MEETING_KINDS = new Set(['meeting_ready', 'meeting_live', 'meeting_overtime', 'invite', 'meeting_invite', 'time_changed']);

export default function InboxPage({ demoItems }) {
  const [items, setItems] = useState(demoItems ? demoItems : null);   // null = loading
  const [selId, setSelId] = useState(null);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [mobileDetail, setMobileDetail] = useState(false);
  const aliveRef = useRef(true);

  const load = useCallback(async (showBusy) => {
    if (demoItems) return;
    if (showBusy) setBusy(true);
    try { const d = await listInbox(); if (aliveRef.current) setItems(d.items || []); }
    catch { if (aliveRef.current) setItems((p) => p || []); }
    finally { if (aliveRef.current && showBusy) setBusy(false); }
  }, [demoItems]);

  useEffect(() => {
    aliveRef.current = true;
    load(false);
    const t = demoItems ? null : setInterval(() => load(false), 20000);
    return () => { aliveRef.current = false; if (t) clearInterval(t); };
  }, [load, demoItems]);

  const all = items || [];
  const unreadCount = all.filter((n) => !n.read).length;

  const filtered = useMemo(() => {
    let list = all;
    if (filter === 'unread') list = list.filter((n) => !n.read);
    else if (filter === 'meetings') list = list.filter((n) => MEETING_KINDS.has(n.kind));
    const term = q.trim().toLowerCase();
    if (term) list = list.filter((n) => `${n.title} ${n.body} ${(n.actor && n.actor.name) || ''} ${(n.meeting && n.meeting.title) || ''}`.toLowerCase().includes(term));
    return list;
  }, [all, filter, q]);

  // group filtered list by day, preserving server order (newest first)
  const groups = useMemo(() => {
    const order = ['Today', 'Yesterday', 'This week', 'Earlier'];
    const by = {};
    filtered.forEach((n) => { const b = dayBucket(n.created_at); (by[b] = by[b] || []).push(n); });
    return order.filter((g) => by[g] && by[g].length).map((g) => ({ g, items: by[g] }));
  }, [filtered]);

  // keep a valid selection; auto-select the first when nothing is chosen (desktop)
  useEffect(() => {
    if (selId && !all.some((n) => n.id === selId)) setSelId(null);
  }, [all, selId]);

  const selected = all.find((n) => n.id === selId) || null;

  const select = (n) => {
    setSelId(n.id);
    setMobileDetail(true);
    if (!n.read) {
      setItems((prev) => (prev || []).map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      markInboxRead([n.id]);
    }
  };
  const markAll = () => {
    setItems((prev) => (prev || []).map((x) => ({ ...x, read: true })));
    markInboxRead();
  };

  return (
    <div className={`ib-shell${mobileDetail ? ' show-detail' : ''}`}>
      {/* LEFT — list */}
      <section className="ib-list-col">
        <header className="ib-lh">
          <div className="ib-lh-top">
            <div>
              <div className="ib-eyebrow">Notifications</div>
              <h1 className="ib-title">Inbox{unreadCount ? <span className="ib-unread-pill">{unreadCount}</span> : null}</h1>
            </div>
            <div className="ib-lh-acts">
              <button type="button" className="ib-iconbtn" onClick={() => load(true)} title="Refresh" disabled={busy}><Ic k="refresh" size={16} /></button>
              <button type="button" className="ib-markall" onClick={markAll} disabled={!unreadCount}>Mark all read</button>
            </div>
          </div>
          <div className="ib-searchwrap">
            <Ic k="search" size={15} />
            <input className="ib-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notifications" />
          </div>
          <div className="ib-tabs">
            {FILTERS.map((f) => (
              <button type="button" key={f.id} className={`ib-tab${filter === f.id ? ' on' : ''}`} onClick={() => setFilter(f.id)}>
                {f.label}{f.id === 'unread' && unreadCount ? <span className="ib-tab-c">{unreadCount}</span> : null}
              </button>
            ))}
          </div>
        </header>

        <div className="ib-scroll">
          {items === null ? (
            [...Array(5)].map((_, i) => <div key={i} className="ib-skel" />)
          ) : filtered.length === 0 ? (
            <div className="ib-listempty">
              <div className="ib-empty-art sm"><Ic k="inbox" size={22} /></div>
              <div className="ib-empty-h">{all.length === 0 ? 'You’re all caught up' : 'Nothing here'}</div>
              <p className="ib-empty-p">{all.length === 0 ? 'Invites, responses and live meetings will appear here.' : 'Try a different filter or search.'}</p>
            </div>
          ) : (
            groups.map(({ g, items: rows }) => (
              <div className="ib-group" key={g}>
                <div className="ib-group-h">{g}</div>
                {rows.map((n) => <Row key={n.id} n={n} active={n.id === selId} onClick={() => select(n)} />)}
              </div>
            ))
          )}
        </div>
      </section>

      {/* RIGHT — detail */}
      <section className="ib-detail-col">
        {selected ? (
          <Detail
            n={selected}
            onJoin={() => selected.meeting_id && openMeeting(selected.meeting_id)}
            onView={() => selected.meeting_id && openInCalendar(selected.meeting_id)}
            onBack={() => setMobileDetail(false)}
          />
        ) : <DetailEmpty />}
      </section>
    </div>
  );
}
