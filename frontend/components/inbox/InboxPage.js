'use client';

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { toast } from '@/lib/notify';
import {
  listInbox, markInboxRead, markInboxUnread, archiveInbox, deleteInbox,
  openMeeting, openInCalendar,
} from '@/lib/meetingsApi';
import * as livechatApi from '@/lib/livechatApi';
import {
  SubnavShell, SubnavGroup, SubItem,
  Button, Avatar, BrandLogo, Gauge, Spark,
  EmptyState, Skeleton, Icon, Textarea,
} from '@/components/atmos-ui';
import { Avatar as RealAvatar } from '@/lib/avatars';
import './inbox.css';

// ── taxonomy (keep in sync with backend `kind` values) ───────────────────────
const MEETING_KINDS = new Set([
  'meeting', 'meeting_ready', 'meeting_live', 'meeting_overtime',
  'invite', 'meeting_invite', 'rsvp', 'proposal', 'time_changed', 'proposal_declined', 'ooo_declined',
]);

// atmos Icon name per kind (app3 `at`→team mention glyph, cam→video)
const TYPES = {
  meeting:     { icon: 'calendar', label: 'Meeting',     tint: 'neutral', cat: 'meeting' },
  mention:     { icon: 'team',     label: 'Mention',     tint: 'neutral', cat: 'mention' },
  signal:      { icon: 'target',   label: 'Signal',      tint: 'accent',  cat: 'signal' },
  decision:    { icon: 'check',    label: 'Decision',    tint: 'accent',  cat: 'decision' },
  act_task:    { icon: 'flag',     label: 'Act task',    tint: 'warn',    cat: 'task' },
  task:        { icon: 'flag',     label: 'Act task',    tint: 'warn',    cat: 'task' },
  launch:      { icon: 'rocket',   label: 'Launch',      tint: 'success', cat: 'launch' },
  integration: { icon: 'plug',     label: 'Integration', tint: 'danger',  cat: 'integration' },
  digest:      { icon: 'inbox',    label: 'Digest',      tint: 'neutral', cat: 'digest' },
};

function resolveType(kind) {
  if (MEETING_KINDS.has(kind)) return TYPES.meeting;
  return TYPES[kind] || { icon: 'bell', label: 'Notification', tint: 'neutral', cat: 'other' };
}

function categoryOf(kind) {
  return resolveType(kind).cat;
}

const VIEW_FILTERS = [
  { id: 'all', label: 'All', icon: 'inbox' },
  { id: 'unread', label: 'Unread', icon: 'spark', accent: true },
];

const CAT_FILTERS = [
  { id: 'meeting', label: 'Meetings', icon: 'calendar' },
  { id: 'mention', label: 'Mentions', icon: 'team' },
  { id: 'signal', label: 'Signals', icon: 'target' },
  { id: 'decision', label: 'Decisions', icon: 'check' },
  { id: 'task', label: 'Act tasks', icon: 'flag' },
  { id: 'launch', label: 'Launches', icon: 'rocket' },
  { id: 'integration', label: 'Integrations', icon: 'plug' },
  { id: 'digest', label: 'Digests', icon: 'inbox' },
];

const SYSTEM_KINDS = new Set(['meeting_ready', 'meeting_overtime']);
const hasPerson = (a) => !!(a && (a.avatar || (a.name && a.name.trim() && a.name !== 'Someone')));
function isSystem(kind) { return SYSTEM_KINDS.has(kind); }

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

// ── people: atmos Avatar (carries data-pname → PersonCard); system → Atmos mono medal
function PersonAvatar({ person, size = 32 }) {
  const p = person || {};
  const seed = p.name || p.id || p.email || '?';
  // Real per-user avatar (the DiceBear character they picked), not a name-seeded generic.
  return <RealAvatar id={p.avatar} seed={seed} size={size} rounded title={p.name || p.email} />;
}

function SystemAvatar({ size = 32 }) {
  return (
    <span className="nmedal nmedal--neutral nmedal--xs" style={{ width: size, height: size }}>
      <Icon name="spark" size={Math.round(size * 0.55)} />
    </span>
  );
}

function ActorAvatar({ n, size = 32 }) {
  if (isSystem(n.kind)) return <SystemAvatar size={size} />;
  if (hasPerson(n.actor)) return <PersonAvatar person={n.actor} size={size} />;
  return <SystemAvatar size={size} />;
}

// tinted medallion
function Medal({ type, size = 'md' }) {
  const cls = `nmedal nmedal--${type.tint || 'neutral'}${size === 'lg' ? ' nhead__medal' : size === 'xs' ? ' nmedal--xs' : ''}`;
  return <span className={cls}><Icon name={type.icon} size={size === 'lg' ? 20 : 15} /></span>;
}

// ── list row (swipe LEFT = archive, RIGHT = delete — ported from the reference
//    ItemRow's pointer-drag gesture; a plain click/tap still selects) ──────────
function InboxItemRow({ n, active, onClick, onSwipe }) {
  const t = resolveType(n.kind);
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
    if (d.dx < -TH) { item.style.transform = 'translateX(-110%)'; setTimeout(() => onSwipe('archive'), 130); }
    else if (d.dx > TH) { item.style.transform = 'translateX(110%)'; setTimeout(() => onSwipe('delete'), 130); }
    else { item.style.transform = 'translateX(0)'; bgA.style.opacity = '0'; bgD.style.opacity = '0'; }
  };

  return (
    <div className="swipe" data-swipe={n.id}>
      <div ref={bgARef} className="swipe__bg swipe__bg--archive"><Icon name="archive" size={16} /><span>Archive</span></div>
      <div ref={bgDRef} className="swipe__bg swipe__bg--delete"><span>Delete</span><Icon name="trash" size={16} /></div>
      <div
        ref={itemRef}
        className={`inbox-item ${!n.read ? 'inbox-item--unread' : ''} ${active ? 'inbox-item--active' : ''}`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onEnd} onPointerCancel={onEnd}
      >
        <span className={`inbox-item__icon nmedal nmedal--${t.tint}`}><Icon name={t.icon} size={15} /></span>
        <div className="inbox-item__body">
          <div className="inbox-item__top">
            {!n.read ? <span className="dot dot--accent" /> : null}
            <span className={`ntag ntag--${t.tint}`}>{t.label}</span>
            <span className="inbox-item__when">{relTime(n.created_at)}</span>
          </div>
          <div className="inbox-item__t" style={{ marginTop: 3 }}>{n.title || t.label}</div>
          {n.body ? <div className="inbox-item__sub">{n.body}</div> : null}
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

function MentionHero({ n, reply, onReplyChange, onReplySend, replyBusy }) {
  const m = n.meta || {};
  const quote = m.quote || n.body;
  return (
    <>
      <div className="card card--pad nhero nquote">
        <div className="row gap2" style={{ marginBottom: 8 }}>
          <ActorAvatar n={n} size={28} />
          <div className="col gap1" style={{ gap: 1 }}>
            <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{n.actor?.name || 'Someone'}</span>
            <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>in #{m.thread || m.channel_name || 'thread'} · {relTime(n.created_at)} ago</span>
          </div>
        </div>
        <p className="nquote__body">{quote}</p>
      </div>
      <div className="col gap2 inbox-reply">
        <Textarea
          rows={3}
          placeholder="Write a reply…"
          value={reply}
          onChange={(e) => onReplyChange(e.target.value)}
        />
        <Button variant="accent" pill icon="share" disabled={!reply.trim() || replyBusy} onClick={onReplySend} style={{ alignSelf: 'flex-start' }}>
          {replyBusy ? 'Sending…' : 'Send reply'}
        </Button>
      </div>
    </>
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
            {m.assignee ? <><Avatar name={m.assignee} size="xs" /><span>{m.assignee}</span></> : <span>—</span>}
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

function DigestHero({ n }) {
  const stats = (n.meta || {}).stats || [];
  return (
    <div className="card card--pad nhero">
      <div className="row between" style={{ marginBottom: 6 }}>
        <span className="eyebrow">SINCE YOU WERE AWAY</span>
      </div>
      <div className="nlist">
        {stats.map((s, i) => (
          <a key={i} className="nrow nrow--link" href={s.route || '#'} onClick={(e) => { if (s.route) { e.preventDefault(); window.location.hash = s.route; } }}>
            <span className={`metric__value ${s.accent ? 'metric__value--accent' : ''}`} style={{ fontSize: 22, minWidth: 34, textAlign: 'right' }}>{s.n}</span>
            <span className="nrow__t">{s.label}</span>
            <Icon name="arrowR" size={13} />
          </a>
        ))}
      </div>
    </div>
  );
}

function RoutedCard({ initiativeId, initiativeName, onOpen }) {
  if (!initiativeId) return null;
  return (
    <div className="card card--fill card--pad nrouted">
      <div className="row between">
        <div className="col gap1">
          <span className="eyebrow">ROUTED TO INITIATIVE</span>
          <span className="strong">{initiativeName || initiativeId}</span>
        </div>
        <Button pill iconRight="arrowR" onClick={() => onOpen(initiativeId, 'Identify')}>Open</Button>
      </div>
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
      <div className="empty">
        <div className="empty__icon"><Icon name="inbox" size={22} /></div>
        <h3 style={{ fontSize: 16 }}>Inbox zero</h3>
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
      <div className="card card--pad nhero">
        <div className="strong" style={{ fontSize: 15 }}>{n.meeting.title}</div>
        <p className="faint" style={{ fontSize: 'var(--t-xs)' }}>{n.body}</p>
        {n.joinable ? (
          <Button variant="accent" pill icon="video" onClick={onJoin}>Join now</Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="fade-in nread">
      <div className="nhead">
        <Medal type={t} size="lg" />
        <div className="nhead__main">
          <div className="row gap2" style={{ alignItems: 'center' }}>
            <span className="eyebrow">{t.label.toUpperCase()}</span>
            <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{relTime(n.created_at)} ago</span>
          </div>
          <h1 className="nhead__title">{n.title || t.label}</h1>
          <div className="row gap2 nhead__src">
            <ActorAvatar n={n} size={18} />
            <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{hasPerson(n.actor) ? n.actor.name : 'Atmos'} · {n.body}</span>
          </div>
        </div>
      </div>

      {hero}
      <RoutedCard initiativeId={initId} initiativeName={initName} onOpen={onOpenInitiative} />

      {tags.length ? (
        <div className="row gap2 nread__tags">
          {tags.map((tg) => <span key={tg} className="chip chip--mono">{String(tg).toUpperCase()}</span>)}
        </div>
      ) : null}

      <div className="nread__foot">
        {cat === 'meeting' && m.page_id ? (
          <Button variant="accent" pill icon="file" onClick={() => onOpenInitiative(initId, 'Identify')}>Open summary</Button>
        ) : null}
        {cat === 'meeting' && n.meeting_id ? (
          <>
            <Button pill onClick={() => onOpenCalendar(n.meeting_id)}>Transcript</Button>
            <Button pill icon="eye" onClick={() => onOpenCalendar(n.meeting_id)}>Recording</Button>
          </>
        ) : null}
        {cat === 'mention' ? (
          <Button variant="accent" pill iconRight="arrowR" onClick={() => onOpenLiveChat({ scope: m.scope, parent_id: m.parent_id })}>Open in Live chat</Button>
        ) : null}
        {cat === 'decision' && initId ? (
          <Button variant="accent" pill icon="check" onClick={() => onOpenInitiative(initId, 'Decide')}>Approve &amp; plan</Button>
        ) : null}
        {cat === 'signal' && initId ? (
          <Button variant="accent" pill iconRight="arrowR" onClick={() => onOpenInitiative(initId, 'Validate')}>Review evidence</Button>
        ) : null}
        {cat === 'task' && initId ? (
          <Button variant="accent" pill iconRight="arrowR" onClick={() => onOpenInitiative(initId, 'Act')}>Open ticket</Button>
        ) : null}
        {cat === 'launch' && initId ? (
          <Button variant="accent" pill iconRight="arrowR" onClick={() => onOpenInitiative(initId, 'Measure')}>Open in Measure</Button>
        ) : null}
        {cat === 'integration' ? (
          <Button variant="accent" pill icon="plug" onClick={() => onNavigate && onNavigate('integrations')}>Reconnect</Button>
        ) : null}
        {n.joinable ? (
          <Button variant="accent" pill icon="video" onClick={onJoin}>Join meeting</Button>
        ) : null}

        <span className="grow" />
        <Button variant="ghost" size="sm" icon="share" onClick={() => { navigator.clipboard?.writeText(n.title || ''); toast('Link copied', { kind: 'success' }); }}>Share</Button>
        <Button variant="ghost" size="sm" onClick={onMarkUnread}>Mark unread</Button>
        <Button variant="ghost" size="sm" icon="archive" onClick={onArchive}>Archive</Button>
        <Button variant="danger" size="sm" icon="trash" onClick={onDelete}>Delete</Button>
      </div>
      <div className="nread__hint faint">Select a notification to review it · Archive keeps it, Delete removes it</div>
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

  // swipe-to-archive/delete on a list row (LEFT = archive, RIGHT = delete) —
  // ported from the reference's doSwipe; works for any row, selected or not.
  const doSwipe = useCallback((n, action) => {
    const id = n.id;
    setItems((prev) => (prev || []).filter((x) => x.id !== id));
    if (selId === id) setSelId(null);
    if (action === 'archive') {
      archiveInbox([id]);
      toast(`Archived · ${n.title || resolveType(n.kind).label}`, { kind: 'success' });
    } else {
      deleteInbox([id]);
      toast(`Deleted · ${n.title || resolveType(n.kind).label}`, { kind: 'danger' });
    }
  }, [selId]);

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
      <SubnavShell sub="NOTIFICATIONS" title="Inbox">
        <SubnavGroup>Views</SubnavGroup>
        {VIEW_FILTERS.map((f) => (
          <SubItem
            key={f.id}
            icon={f.icon}
            label={f.label}
            badge={f.id === 'all' ? counts.all : counts.unread}
            badgeAccent={f.accent && counts.unread > 0}
            active={filter === f.id}
            onClick={() => { setFilter(f.id); setSelId(null); }}
          />
        ))}
        <SubnavGroup>Categories</SubnavGroup>
        {CAT_FILTERS.map((f) => (
          <SubItem
            key={f.id}
            icon={f.icon}
            label={f.label}
            badge={counts[f.id] || 0}
            active={filter === f.id}
            onClick={() => { setFilter(f.id); setSelId(null); }}
          />
        ))}
      </SubnavShell>

      <div className="inbox-list-col">
        <div className="inbox-list-col__head row between">
          <div className="col gap1">
            <span className="eyebrow">{folderLabel.toUpperCase()}</span>
            <h2 style={{ fontSize: 17 }} className="row gap2">
              Inbox
              {counts.unread ? <span className="ntag ntag--accent" style={{ fontSize: 'var(--t-2xs)' }}>{counts.unread}</span> : null}
            </h2>
          </div>
          <Button size="sm" icon="check" disabled={!counts.unread} onClick={markAll}>Mark all read</Button>
        </div>
        <div className="inbox-list-col__search">
          <span className="input input--sm row gap2" style={{ alignItems: 'center' }}>
            <Icon name="search" size={13} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search inbox"
              style={{ border: 0, background: 'none', outline: 'none', flex: 1, color: 'inherit', font: 'inherit' }}
            />
          </span>
        </div>
        <div className="inbox-list-col__scroll">
          {items === null ? (
            [...Array(6)].map((_, i) => <Skeleton key={i} height={64} style={{ margin: '8px 16px' }} />)
          ) : filtered.length === 0 ? (
            <EmptyState icon="inbox" style={{ padding: '48px 24px' }}>Nothing in {folderLabel.toLowerCase()}.</EmptyState>
          ) : (
            filtered.map((n) => (
              <InboxItemRow key={n.id} n={n} active={n.id === selId} onClick={() => select(n)} onSwipe={(a) => doSwipe(n, a)} />
            ))
          )}
        </div>
      </div>
      <div className="split__main nread-wrap">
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
            onNavigate={onNavigate}
            onJoin={() => selected?.meeting_id && openMeeting(selected.meeting_id)}
            onMarkUnread={handleMarkUnread}
            onArchive={handleArchive}
            onDelete={handleDelete}
          />
        </div>
      </div>
    </div>
  );
}
