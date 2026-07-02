'use client';

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import Avatar from '@/lib/avatars';
import { AtmosphorMark } from '@/components/AtmosphorLogo';
import {
  listInbox, markInboxRead, markInboxUnread, archiveInbox, deleteInbox,
  openMeeting, openInCalendar,
} from '@/lib/meetingsApi';
import * as livechatApi from '@/lib/livechatApi';
import { toast } from '@/lib/notify';
import './inbox.css';

// ── taxonomy (keep in sync with backend `kind` values) ───────────────────────
const MEETING_KINDS = new Set([
  'meeting', 'meeting_ready', 'meeting_live', 'meeting_overtime',
  'invite', 'meeting_invite', 'rsvp', 'proposal', 'time_changed', 'proposal_declined', 'ooo_declined',
]);

const TYPES = {
  meeting:     { icon: 'cal',     label: 'Meeting',     tint: 'neutral', cat: 'meeting' },
  mention:     { icon: 'at',      label: 'Mention',     tint: 'neutral', cat: 'mention' },
  signal:      { icon: 'target',  label: 'Signal',      tint: 'accent',  cat: 'signal' },
  decision:    { icon: 'check',   label: 'Decision',    tint: 'accent',  cat: 'decision' },
  act_task:    { icon: 'flag',    label: 'Act task',    tint: 'warn',    cat: 'task' },
  task:        { icon: 'flag',    label: 'Act task',    tint: 'warn',    cat: 'task' },
  launch:      { icon: 'rocket',  label: 'Launch',      tint: 'success', cat: 'launch' },
  integration: { icon: 'plug',    label: 'Integration', tint: 'danger',  cat: 'integration' },
  digest:      { icon: 'inbox',   label: 'Digest',      tint: 'neutral', cat: 'digest' },
};

function resolveType(kind) {
  if (MEETING_KINDS.has(kind)) return TYPES.meeting;
  return TYPES[kind] || { icon: 'bell', label: 'Notification', tint: 'neutral', cat: 'other' };
}

function categoryOf(kind) {
  return resolveType(kind).cat;
}

const VIEW_FILTERS = [
  { id: 'all', label: 'All', section: 'views' },
  { id: 'unread', label: 'Unread', section: 'views', accent: true },
];

const CAT_FILTERS = [
  { id: 'meeting', label: 'Meetings', icon: 'cal' },
  { id: 'mention', label: 'Mentions', icon: 'at' },
  { id: 'signal', label: 'Signals', icon: 'target' },
  { id: 'decision', label: 'Decisions', icon: 'check' },
  { id: 'task', label: 'Act tasks', icon: 'flag' },
  { id: 'launch', label: 'Launches', icon: 'rocket' },
  { id: 'integration', label: 'Integrations', icon: 'plug' },
  { id: 'digest', label: 'Digests', icon: 'inbox' },
];

const SYSTEM_KINDS = new Set(['meeting_ready', 'meeting_overtime']);
const hasPerson = (a) => !!(a && (a.avatar || (a.name && a.name.trim() && a.name !== 'Someone')));

const G = {
  cal: <><rect x="3.5" y="4.5" width="17" height="16" rx="2" /><path d="M3.5 9h17M8 2.5v4M16 2.5v4" /></>,
  cam: <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m21 8-5 4 5 4V8z" /></>,
  bell: <><path d="M6 8a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" /><path d="M9.5 20a2.5 2.5 0 0 0 5 0" /></>,
  check: <path d="M20 6 9 17l-5-5" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  at: <><circle cx="12" cy="12" r="10" /><path d="M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z" /><path d="M12 16v2" /></>,
  target: <><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>,
  flag: <path d="M5 3v18M5 4h11l-2 4 2 4H5" />,
  rocket: <path d="M4.5 16.5c3-3 6-8 7.5-12 4 1.5 9 4.5 12 7.5-4 1.5-9 4-12 4.5ZM9 12l3 3" />,
  plug: <><path d="M12 22v-5" /><path d="M9 8V2M15 8V2M7 8h10v4a5 5 0 0 1-10 0V8Z" /></>,
  inbox: <><path d="M3 13h5l2 3h4l2-3h5" /><path d="M5 5h14l2 8v6H3v-6L5 5Z" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  archive: <><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" /><path d="M10 12h4" /></>,
  trash: <><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></>,
  share: <><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98" /></>,
  arrowR: <path d="M5 12h14M13 6l6 6-6 6" />,
  file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>,
  dot: <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />,
};

function Ic({ k, size = 18 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {G[k] || G.bell}
    </svg>
  );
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

function PersonAvatar({ person, size = 32 }) {
  const p = person || {};
  if (p.avatar) return <Avatar id={p.avatar} seed={p.id || p.email || p.name || 'x'} size={size} rounded />;
  const seed = p.id || p.email || p.name || '?';
  const initials = String(p.name || '?').trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase() || '?';
  return <span className="ib-initials" style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}>{initials}</span>;
}

function SystemAvatar({ size = 32 }) {
  return (
    <span className="ib-sysava" style={{ width: size, height: size }}>
      <AtmosphorMark size={Math.round(size * 0.58)} />
    </span>
  );
}

function ActorAvatar({ n, size = 32 }) {
  if (isSystem(n.kind)) return <SystemAvatar size={size} />;
  if (hasPerson(n.actor)) return <PersonAvatar person={n.actor} size={size} />;
  return <SystemAvatar size={size} />;
}

function Medal({ type, size = 'md' }) {
  const cat = type.cat || 'other';
  const cls = `ib-medal ib-medal--${cat} ib-medal--tone-${type.tint}${size === 'lg' ? ' ib-medal--lg' : size === 'xs' ? ' ib-medal--xs' : ''}`;
  return <span className={cls}><Ic k={type.icon} size={size === 'lg' ? 20 : 14} /></span>;
}

// ── filter rail ───────────────────────────────────────────────────────────────
function FilterRail({ filter, counts, onFilter }) {
  return (
    <aside className="ib-filters">
      <div className="ib-filters__head">
        <span className="ib-filters__title">Inbox</span>
      </div>
      <div className="ib-filters__body">
        <div className="ib-filters__group">Views</div>
        {VIEW_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`ib-filter ib-filter--${f.id}${filter === f.id ? ' active' : ''}`}
            onClick={() => onFilter(f.id)}
          >
            <span className="ib-filter__label">{f.label}</span>
            <span className={`ib-filter__count${f.accent && counts.unread ? ' accent' : ''}`}>
              {f.id === 'all' ? counts.all : counts.unread}
            </span>
          </button>
        ))}
        <div className="ib-filters__group">Categories</div>
        {CAT_FILTERS.map((f) => {
          const n = counts[f.id] || 0;
          return (
            <button
              key={f.id}
              type="button"
              className={`ib-filter ib-filter--${f.id}${filter === f.id ? ' active' : ''}`}
              onClick={() => onFilter(f.id)}
            >
              <span className="ib-filter__icon"><Ic k={f.icon} size={14} /></span>
              <span className="ib-filter__label">{f.label}</span>
              <span className="ib-filter__count">{n}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

// ── list row ──────────────────────────────────────────────────────────────────
function InboxItemRow({ n, active, onClick }) {
  const t = resolveType(n.kind);
  return (
    <button
      type="button"
      className={`ib-item ib-item--${t.cat}${active ? ' active' : ''}${n.read ? '' : ' unread'}`}
      onClick={onClick}
    >
      <Medal type={t} />
      <span className="ib-item__body">
        <span className="ib-item__top">
          {!n.read ? <span className="ib-item__dot" aria-hidden="true" /> : null}
          <span className={`ib-item__tag ib-item__tag--${t.tint}`}>{t.label}</span>
          <span className="ib-item__when">{relTime(n.created_at)}</span>
        </span>
        <span className="ib-item__title">{n.title || t.label}</span>
        {n.body ? <span className="ib-item__sub">{n.body}</span> : null}
      </span>
      <Ic k="arrowR" size={14} />
    </button>
  );
}

// ── reading pane heroes ───────────────────────────────────────────────────────
function StatTriplet({ rows }) {
  return (
    <div className="ib-stats">
      {rows.map((r, i) => (
        <div key={r.label} className="ib-stats__cell">
          {i > 0 ? <span className="ib-stats__sep" aria-hidden="true" /> : null}
          <span className="ib-stats__label">{r.label}</span>
          <span className={`ib-stats__val${r.accent ? ' accent' : ''}`}>{r.v}</span>
        </div>
      ))}
    </div>
  );
}

function MeetingHero({ n }) {
  const m = n.meta || {};
  const items = m.action_items || [];
  return (
    <div className="ib-hero">
      <div className="ib-hero__head">
        <span className="ib-hero__eyebrow">Captured from meeting</span>
        {m.dur ? <span className="ib-hero__meta"><Ic k="clock" size={13} /> {m.dur}</span> : null}
      </div>
      <StatTriplet rows={[
        { label: 'Action items', v: m.actions ?? items.length ?? 0 },
        { label: 'Signals', v: m.signals ?? 0, accent: true },
        { label: 'Decisions', v: m.decisions ?? 0 },
      ]} />
      {items.length ? (
        <div className="ib-rows">
          {items.map((a, i) => (
            <div key={i} className="ib-row">
              <span className="ib-row__t">{a.t}</span>
              <span className={`ib-chip${a.routed ? ' ok' : ''}`}>{a.routed ? 'ROUTED' : 'OPEN'}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function MentionHero({ n, reply, onReplyChange, onReplySend, replyBusy }) {
  const m = n.meta || {};
  const quote = m.quote || n.body;
  return (
    <>
      <div className="ib-hero ib-quote">
        <div className="ib-quote__head">
          <ActorAvatar n={n} size={28} />
          <div>
            <div className="ib-quote__who">{n.actor?.name || 'Someone'}</div>
            <div className="ib-quote__ctx">in #{m.thread || m.channel_name || 'thread'} · {relTime(n.created_at)} ago</div>
          </div>
        </div>
        <p className="ib-quote__body">{quote}</p>
      </div>
      <div className="ib-reply">
        <textarea
          className="ib-reply__input"
          rows={3}
          placeholder="Write a reply…"
          value={reply}
          onChange={(e) => onReplyChange(e.target.value)}
        />
        <button type="button" className="ib-btn primary" disabled={!reply.trim() || replyBusy} onClick={onReplySend}>
          {replyBusy ? 'Sending…' : 'Send reply'}
        </button>
      </div>
    </>
  );
}

function SignalHero({ n }) {
  const m = n.meta || {};
  const conf = m.conf ?? 0.74;
  const threshold = m.threshold ?? 0.7;
  return (
    <div className="ib-hero ib-hero--row">
      <div className="ib-gauge" aria-hidden="true">
        <svg viewBox="0 0 120 120" width="100" height="100">
          <circle cx="60" cy="60" r="52" fill="none" stroke="var(--hairline)" strokeWidth="8" />
          <circle cx="60" cy="60" r="52" fill="none" stroke="var(--ib-orange, var(--accent))" strokeWidth="8"
            strokeDasharray={`${conf * 327} 327`} transform="rotate(-90 60 60)" strokeLinecap="round" />
          <text x="60" y="64" textAnchor="middle" fontSize="18" fontWeight="600" fill="var(--ink)">{conf.toFixed(2)}</text>
        </svg>
        <span className="ib-gauge__label">Confidence</span>
      </div>
      <div className="ib-hero__side">
        <div className="ib-hero__block">
          <span className="ib-hero__eyebrow">Threshold</span>
          <span>Crossed {threshold.toFixed(2)} — now {conf.toFixed(2)}</span>
        </div>
        {m.solution ? (
          <div className="ib-hero__block">
            <span className="ib-hero__eyebrow">Subject</span>
            <span>{m.solution}</span>
          </div>
        ) : null}
        {m.ready !== false ? (
          <span className="ib-pill accent"><Ic k="check" size={12} /> Decision-ready</span>
        ) : null}
      </div>
    </div>
  );
}

function DecisionHero({ n }) {
  const m = n.meta || {};
  const conf = m.conf ?? 0.78;
  return (
    <div className="ib-hero">
      <div className="ib-hero__head">
        <span className="ib-hero__eyebrow">Recommended solution</span>
        <span className="ib-chip">{m.options || 1} candidates scored</span>
      </div>
      <div className="ib-hero__split">
        <div>
          <div className="ib-hero__solution">{m.solution || n.title}</div>
          <p className="ib-hero__hint">Clears the decision bar — approve to generate Act tasks.</p>
        </div>
        <div className="ib-conf-big">{conf.toFixed(2)}</div>
      </div>
    </div>
  );
}

function TaskHero({ n }) {
  const m = n.meta || {};
  return (
    <div className={`ib-hero${m.atrisk ? ' risk' : ''}`}>
      {m.atrisk ? <div className="ib-banner risk"><Ic k="flag" size={13} /> At risk — scheduled finish is past the committed date.</div> : null}
      <div className="ib-props">
        <div className="ib-prop"><span className="ib-prop__k">Status</span><span className="ib-prop__v">{m.status || 'In Progress'}</span></div>
        <div className="ib-prop"><span className="ib-prop__k">Assignee</span><span className="ib-prop__v">{m.assignee || '—'}</span></div>
        <div className="ib-prop"><span className="ib-prop__k">Due</span><span className="ib-prop__v mono">{m.due || '—'}</span></div>
        {m.blocker ? (
          <div className="ib-prop danger">
            <span className="ib-prop__k">Blocked by</span>
            <span className="ib-prop__v">{m.blocker.name || m.blocker.code}</span>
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
  const max = Math.max(...series, 1);
  return (
    <div className="ib-hero">
      <div className="ib-hero__head">
        <span className="ib-hero__eyebrow">Post-ship metric</span>
        <span className="ib-pill" style={{ color: col }}>{good ? 'Improving' : 'Regressing'}</span>
      </div>
      <div className="ib-hero__split">
        <div>
          <div className="ib-hero__solution">{m.metric || 'Metric'}</div>
          <div className="ib-conf-big" style={{ color: col, fontSize: 28 }}>{m.delta || ''}</div>
        </div>
        <svg className="ib-spark" viewBox={`0 0 ${series.length * 12} 48`} width={120} height={48}>
          {series.map((v, i) => (
            <rect key={i} x={i * 12 + 2} y={48 - (v / max) * 40} width={8} height={(v / max) * 40} fill={col} rx={2} />
          ))}
        </svg>
      </div>
    </div>
  );
}

function IntegrationHero({ n }) {
  const m = n.meta || {};
  const st = m.status || 'error';
  const labels = { error: 'Disconnected', auth: 'Needs re-auth', synced: 'Healthy' };
  return (
    <div className="ib-hero ib-hero--row">
      <span className="ib-tool-logo">{(m.tool || 'Integration').slice(0, 2).toUpperCase()}</span>
      <div>
        <div className="ib-hero__solution">{m.tool || n.title}</div>
        <span className={`ib-pill${st === 'error' ? ' danger' : ''}`}>{labels[st] || labels.error}</span>
        <p className="ib-hero__hint">{m.detail || n.body}</p>
      </div>
    </div>
  );
}

function DigestHero({ n }) {
  const stats = (n.meta || {}).stats || [];
  return (
    <div className="ib-hero">
      <span className="ib-hero__eyebrow">Since you were away</span>
      <div className="ib-rows">
        {stats.map((s, i) => (
          <button key={i} type="button" className="ib-row link" onClick={() => s.route && (window.location.hash = s.route)}>
            <span className={`ib-stats__val${s.accent ? ' accent' : ''}`} style={{ minWidth: 34 }}>{s.n}</span>
            <span className="ib-row__t">{s.label}</span>
            <Ic k="arrowR" size={13} />
          </button>
        ))}
      </div>
    </div>
  );
}

function RoutedCard({ initiativeId, initiativeName, onOpen }) {
  if (!initiativeId) return null;
  return (
    <div className="ib-routed">
      <div>
        <span className="ib-hero__eyebrow">Routed to initiative</span>
        <div className="ib-routed__name">{initiativeName || initiativeId}</div>
      </div>
      <button type="button" className="ib-btn pill" onClick={() => onOpen(initiativeId, 'Identify')}>
        Open <Ic k="arrowR" size={13} />
      </button>
    </div>
  );
}

function ReadingPane({
  n, reply, onReplyChange, onReplySend, replyBusy,
  onOpenInitiative, onOpenCalendar, onOpenLiveChat, onNavigate, onJoin,
  onMarkUnread, onArchive, onDelete,
}) {
  if (!n) {
    return (
      <div className="ib-read-empty">
        <Medal type={{ icon: 'inbox', tint: 'neutral' }} size="lg" />
        <h3>Inbox zero</h3>
        <p>Nothing selected in this folder.</p>
      </div>
    );
  }

  const t = resolveType(n.kind);
  const m = n.meta || {};
  const tags = m.tags || [];
  const cat = categoryOf(n.kind);
  const initId = m.initiative_id || m.initiative;
  const initName = m.initiative_name || '';

  let hero = null;
  if (cat === 'meeting' && (n.kind === 'meeting' || m.action_items)) hero = <MeetingHero n={n} />;
  else if (cat === 'mention') hero = <MentionHero n={n} reply={reply} onReplyChange={onReplyChange} onReplySend={onReplySend} replyBusy={replyBusy} />;
  else if (cat === 'signal') hero = <SignalHero n={n} />;
  else if (cat === 'decision') hero = <DecisionHero n={n} />;
  else if (cat === 'task') hero = <TaskHero n={n} />;
  else if (cat === 'launch') hero = <LaunchHero n={n} />;
  else if (cat === 'integration') hero = <IntegrationHero n={n} />;
  else if (cat === 'digest') hero = <DigestHero n={n} />;
  else if (n.meeting) {
    hero = (
      <div className="ib-hero">
        <div className="ib-hero__solution">{n.meeting.title}</div>
        <p className="ib-hero__hint">{n.body}</p>
        {n.joinable ? (
          <button type="button" className="ib-btn primary" onClick={onJoin}><Ic k="cam" size={14} /> Join now</button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="ib-read">
      <header className="ib-read__head">
        <Medal type={t} size="lg" />
        <span className="ib-read__eyebrow">{t.label} review</span>
        <h1 className="ib-read__title">{n.title || t.label}</h1>
        <p className="ib-read__sub">{n.body}</p>
        <div className="ib-read__src">
          <ActorAvatar n={n} size={18} />
          <span>{hasPerson(n.actor) ? n.actor.name : 'Atmos'} · {relTime(n.created_at)} ago</span>
        </div>
      </header>

      {hero}
      <RoutedCard initiativeId={initId} initiativeName={initName} onOpen={onOpenInitiative} />

      {tags.length ? (
        <div className="ib-tags">
          {tags.map((tg) => <span key={tg} className="ib-tag">{tg}</span>)}
        </div>
      ) : null}

      <div className="ib-read__actions">
        {cat === 'meeting' && m.page_id ? (
          <button type="button" className="ib-btn primary" onClick={() => onOpenInitiative(initId, 'Identify')}>
            <Ic k="file" size={13} /> Open summary
          </button>
        ) : null}
        {cat === 'meeting' && n.meeting_id ? (
          <>
            <button type="button" className="ib-btn ghost" onClick={() => onOpenCalendar(n.meeting_id)}>Transcript</button>
            <button type="button" className="ib-btn ghost" onClick={() => onOpenCalendar(n.meeting_id)}><Ic k="eye" size={13} /> Recording</button>
          </>
        ) : null}
        {cat === 'mention' ? (
          <button type="button" className="ib-btn primary" onClick={() => onOpenLiveChat({ scope: m.scope, parent_id: m.parent_id })}>
            Open in Live chat <Ic k="arrowR" size={13} />
          </button>
        ) : null}
        {cat === 'decision' && initId ? (
          <button type="button" className="ib-btn primary" onClick={() => onOpenInitiative(initId, 'Decide')}>
            Approve & plan <Ic k="check" size={13} />
          </button>
        ) : null}
        {cat === 'signal' && initId ? (
          <button type="button" className="ib-btn primary" onClick={() => onOpenInitiative(initId, 'Validate')}>
            Review evidence <Ic k="arrowR" size={13} />
          </button>
        ) : null}
        {cat === 'task' && initId ? (
          <button type="button" className="ib-btn primary" onClick={() => onOpenInitiative(initId, 'Act')}>
            Open ticket <Ic k="arrowR" size={13} />
          </button>
        ) : null}
        {cat === 'launch' && initId ? (
          <button type="button" className="ib-btn primary" onClick={() => onOpenInitiative(initId, 'Measure')}>
            Open in Measure <Ic k="arrowR" size={13} />
          </button>
        ) : null}
        {cat === 'integration' ? (
          <button type="button" className="ib-btn primary" onClick={() => onNavigate && onNavigate('integrations')}>
            <Ic k="plug" size={13} /> Reconnect
          </button>
        ) : null}
        {n.joinable ? (
          <button type="button" className="ib-btn primary" onClick={onJoin}><Ic k="cam" size={14} /> Join meeting</button>
        ) : null}
      </div>

      <footer className="ib-read__foot">
        <button type="button" className="ib-link" onClick={() => { navigator.clipboard?.writeText(n.title || ''); toast('Link copied', { kind: 'success' }); }}>Share</button>
        <button type="button" className="ib-link" onClick={onMarkUnread}>Mark as unread</button>
        <button type="button" className="ib-link" onClick={onArchive}>Archive</button>
        <button type="button" className="ib-link danger" onClick={onDelete}>Delete</button>
      </footer>
    </div>
  );
}

export default function InboxPage({
  onOpenInitiative,
  onOpenCalendar,
  onOpenLiveChat,
  onNavigate,
}) {
  const [items, setItems] = useState(null);
  const [selId, setSelId] = useState(null);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const aliveRef = useRef(true);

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

  useEffect(() => {
    aliveRef.current = true;
    load(false);
    const t = setInterval(() => load(false), 20000);
    return () => { aliveRef.current = false; clearInterval(t); };
  }, [load]);

  const all = items || [];

  const counts = useMemo(() => {
    const c = { all: all.length, unread: 0 };
    CAT_FILTERS.forEach((f) => { c[f.id] = 0; });
    all.forEach((n) => {
      if (!n.read) c.unread += 1;
      const cat = categoryOf(n.kind);
      if (c[cat] != null) c[cat] += 1;
    });
    return c;
  }, [all]);

  const filtered = useMemo(() => {
    let list = all;
    if (filter === 'unread') list = list.filter((n) => !n.read);
    else if (filter !== 'all') list = list.filter((n) => categoryOf(n.kind) === filter);
    const term = q.trim().toLowerCase();
    if (term) {
      list = list.filter((n) =>
        `${n.title} ${n.body} ${(n.actor && n.actor.name) || ''} ${(n.meeting && n.meeting.title) || ''}`.toLowerCase().includes(term));
    }
    return list;
  }, [all, filter, q]);

  useEffect(() => {
    if (selId && !all.some((n) => n.id === selId)) setSelId(null);
  }, [all, selId]);

  useEffect(() => {
    if (!filtered.length) return;
    if (!selId || !filtered.some((n) => n.id === selId)) setSelId(filtered[0].id);
  }, [filtered, filter]);

  const selected = all.find((n) => n.id === selId) || null;

  useEffect(() => { setReply(''); }, [selId]);

  const select = (n) => {
    setSelId(n.id);
    if (!n.read) {
      setItems((prev) => (prev || []).map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      markInboxRead([n.id]);
    }
  };

  const markAll = () => {
    setItems((prev) => (prev || []).map((x) => ({ ...x, read: true })));
    markInboxRead();
  };

  const handleMarkUnread = async () => {
    if (!selected) return;
    setItems((prev) => (prev || []).map((x) => (x.id === selected.id ? { ...x, read: false } : x)));
    await markInboxUnread([selected.id]);
  };

  const handleArchive = async () => {
    if (!selected) return;
    const id = selected.id;
    setItems((prev) => (prev || []).filter((x) => x.id !== id));
    setSelId(null);
    await archiveInbox([id]);
    toast('Archived', { kind: 'success' });
  };

  const handleDelete = async () => {
    if (!selected) return;
    const id = selected.id;
    setItems((prev) => (prev || []).filter((x) => x.id !== id));
    setSelId(null);
    await deleteInbox([id]);
    toast('Deleted', { kind: 'danger' });
  };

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
    <div className="ib-v3">
      <div className="ib-v3-split">
        <FilterRail filter={filter} counts={counts} onFilter={setFilter} />

        <section className="ib-list-col">
          <header className="ib-list-col__head">
            <div className="ib-list-col__top">
              <div>
                <span className="ib-list-col__eyebrow">{folderLabel.toUpperCase()}</span>
                <h2 className="ib-list-col__title">
                  Inbox
                  {counts.unread ? <span className="ib-list-col__badge">{counts.unread}</span> : null}
                </h2>
              </div>
              <button type="button" className="ib-markall" onClick={markAll} disabled={!counts.unread}>
                <Ic k="check" size={13} /> Mark all read
              </button>
            </div>
            <label className="ib-search">
              <Ic k="search" size={14} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search inbox" />
            </label>
          </header>
          <div className="ib-list-col__scroll">
            {items === null ? (
              [...Array(6)].map((_, i) => <div key={i} className="ib-skel" />)
            ) : filtered.length === 0 ? (
              <div className="ib-list-empty">
                <Ic k="inbox" size={22} />
                <p>Nothing in {folderLabel.toLowerCase()}.</p>
              </div>
            ) : (
              filtered.map((n) => (
                <InboxItemRow key={n.id} n={n} active={n.id === selId} onClick={() => select(n)} />
              ))
            )}
          </div>
        </section>

        <section className="ib-read-wrap">
          <ReadingPane
            n={selected}
            reply={reply}
            onReplyChange={setReply}
            onReplySend={handleReplySend}
            replyBusy={replyBusy}
            onOpenInitiative={onOpenInitiative || (() => {})}
            onOpenCalendar={openCal}
            onOpenLiveChat={onOpenLiveChat || (() => {})}
            onNavigate={onNavigate}
            onJoin={() => selected?.meeting_id && openMeeting(selected.meeting_id)}
            onMarkUnread={handleMarkUnread}
            onArchive={handleArchive}
            onDelete={handleDelete}
          />
        </section>
      </div>
    </div>
  );
}

function isSystem(kind) { return SYSTEM_KINDS.has(kind); }
