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
  EmptyState, Skeleton, Icon,
} from '@/components/atmos-ui';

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
  return <Avatar name={seed} size={size <= 20 ? 'xs' : size <= 26 ? 'sm' : 'md'}  />;
}

function SystemAvatar({ size = 32 }) {
  return (
    <span  >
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
  const dim = size === 'lg' ? 54 : size === 'xs' ? 22 : 34;
  return <span  ><Icon name={type.icon} size={size === 'lg' ? 20 : 15} /></span>;
}

// ── list row ──────────────────────────────────────────────────────────────────
function InboxItemRow({ n, active, onClick }) {
  const t = resolveType(n.kind);
  return (
    <div
      
      onClick={onClick}
      role="button"
      tabIndex={0}
    >
      <span ><Icon name={t.icon} size={15} /></span>
      <div >
        <div >
          {!n.read ? <span  /> : null}
          <span >{t.label}</span>
          <span >{relTime(n.created_at)}</span>
        </div>
        <div  >{n.title || t.label}</div>
        {n.body ? <div >{n.body}</div> : null}
      </div>
    </div>
  );
}

// ── reading-pane heroes ─────────────────────────────────────────────────────────
function StatTriplet({ rows }) {
  return (
    <div >
      {rows.map((r, i) => (
        <div key={r.label}  >
          {i > 0 ? <span   /> : null}
          <div >
            <span >{r.label}</span>
            <span  >{r.v}</span>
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
    <div >
      <div  >
        <span >CAPTURED FROM MEETING</span>
        {m.dur ? <span  ><Icon name="clock" size={13} />{m.dur}</span> : null}
      </div>
      <StatTriplet rows={[
        { label: 'Action items', v: m.actions ?? items.length ?? 0 },
        { label: 'Signals', v: m.signals ?? 0, accent: true },
        { label: 'Decisions', v: m.decisions ?? 0 },
      ]} />
      {items.length ? (
        <div  >
          {items.map((a, i) => (
            <div key={i} >
              <span >{a.t}</span>
              <span >{a.routed ? 'ROUTED' : 'OPEN'}</span>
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
      <div >
        <div  >
          <ActorAvatar n={n} size={28} />
          <div  >
            <span  >{n.actor?.name || 'Someone'}</span>
            <span  >in #{m.thread || m.channel_name || 'thread'} · {relTime(n.created_at)} ago</span>
          </div>
        </div>
        <p >{quote}</p>
      </div>
      <div  >
        <textarea
          
          rows={3}
          placeholder="Write a reply…"
          value={reply}
          onChange={(e) => onReplyChange(e.target.value)}
        />
        <Button variant="accent" pill icon="share" disabled={!reply.trim() || replyBusy} onClick={onReplySend} >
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
    <div  >
      <Gauge value={conf} size={120} label="CONFIDENCE" display={conf.toFixed(2)} />
      <div  >
        <div >
          <span >THRESHOLD</span>
          <span >Crossed {threshold.toFixed(2)} — now {conf.toFixed(2)}</span>
        </div>
        {m.solution ? (
          <div >
            <span >SUBJECT</span>
            <span>{m.solution}</span>
          </div>
        ) : null}
        {m.ready !== false ? (
          <span ><Icon name="check" size={12} />Decision-ready</span>
        ) : null}
      </div>
    </div>
  );
}

function DecisionHero({ n }) {
  const m = n.meta || {};
  const conf = m.conf ?? 0.78;
  return (
    <div >
      <div  >
        <span >RECOMMENDED SOLUTION</span>
        <span >{m.options || 1} CANDIDATES SCORED</span>
      </div>
      <div  >
        <div >
          <span  >{m.solution || n.title}</span>
          <span  >Clears the decision bar — approve to generate Act tasks.</span>
        </div>
        <div  >
          <span  >{conf.toFixed(2)}</span>
          <span >CONFIDENCE</span>
        </div>
      </div>
    </div>
  );
}

function TaskHero({ n }) {
  const m = n.meta || {};
  return (
    <div >
      {m.atrisk ? <div ><Icon name="flag" size={13} />At risk — scheduled finish is past the committed date.</div> : null}
      <div >
        <div ><span >Status</span><span ><span >{m.status || 'In Progress'}</span></span></div>
        <div >
          <span >Assignee</span>
          <span  >
            {m.assignee ? <><Avatar name={m.assignee} size="xs" /><span>{m.assignee}</span></> : <span>—</span>}
          </span>
        </div>
        <div ><span >Due</span><span >{m.due || '—'}</span></div>
        {m.blocker ? (
          <div >
            <span >Blocked by</span>
            <span >
              {m.blocker.code ? <span >{m.blocker.code}</span> : null} <span>{m.blocker.name || m.blocker.code}</span>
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
    <div >
      <div  >
        <span >POST-SHIP METRIC</span>
        <span  >
          <Icon name={good ? 'arrowUp' : 'arrowDn'} size={12} />{good ? 'Improving' : 'Regressing'}
        </span>
      </div>
      <div  >
        <div >
          <span  >{m.metric || 'Metric'}</span>
          <span  >{m.delta || ''}</span>
        </div>
        <div ><Spark values={series} w={180} h={48} color={col} /></div>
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
    <div  >
      <span ><BrandLogo name={m.tool || 'Datadog'} size={30} /></span>
      <div  >
        <div  >
          <span >{m.tool || n.title}</span>
          <span  ><span   />{s.t}</span>
        </div>
        <span  >{m.detail || n.body}</span>
      </div>
    </div>
  );
}

function DigestHero({ n }) {
  const stats = (n.meta || {}).stats || [];
  return (
    <div >
      <div  >
        <span >SINCE YOU WERE AWAY</span>
      </div>
      <div >
        {stats.map((s, i) => (
          <a key={i}  href={s.route || '#'} onClick={(e) => { if (s.route) { e.preventDefault(); window.location.hash = s.route; } }}>
            <span  >{s.n}</span>
            <span >{s.label}</span>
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
    <div >
      <div >
        <div >
          <span >ROUTED TO INITIATIVE</span>
          <span >{initiativeName || initiativeId}</span>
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
      <div >
        <div ><Icon name="inbox" size={22} /></div>
        <h3 >Inbox zero</h3>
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
      <div >
        <div  >{n.meeting.title}</div>
        <p  >{n.body}</p>
        {n.joinable ? (
          <Button variant="accent" pill icon="video" onClick={onJoin} >Join now</Button>
        ) : null}
      </div>
    );
  }

  return (
    <div >
      <div >
        <Medal type={t} size="lg" />
        <div >
          <div  >
            <span >{t.label.toUpperCase()}</span>
            <span  >{relTime(n.created_at)} ago</span>
          </div>
          <h1 >{n.title || t.label}</h1>
          <div >
            <ActorAvatar n={n} size={18} />
            <span  >{hasPerson(n.actor) ? n.actor.name : 'Atmos'} · {n.body}</span>
          </div>
        </div>
      </div>

      {hero}
      <RoutedCard initiativeId={initId} initiativeName={initName} onOpen={onOpenInitiative} />

      {tags.length ? (
        <div >
          {tags.map((tg) => <span key={tg} >{String(tg).toUpperCase()}</span>)}
        </div>
      ) : null}

      <div >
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

        <span   />
        <Button variant="ghost" size="sm" icon="share" onClick={() => { navigator.clipboard?.writeText(n.title || ''); toast('Link copied', { kind: 'success' }); }}>Share</Button>
        <Button variant="ghost" size="sm" onClick={onMarkUnread}>Mark unread</Button>
        <Button variant="ghost" size="sm" icon="archive" onClick={onArchive}>Archive</Button>
        <Button variant="danger" size="sm" icon="trash" onClick={onDelete}>Delete</Button>
      </div>
      <div >Select a notification to review it · Archive keeps it, Delete removes it</div>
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
    <div >
      <div >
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

        <div >
          <div >
            <div >
              <span >{folderLabel.toUpperCase()}</span>
              <h2  >
                Inbox
                {counts.unread ? <span  >{counts.unread}</span> : null}
              </h2>
            </div>
            <Button size="sm" icon="check" disabled={!counts.unread} onClick={markAll}>Mark all read</Button>
          </div>
          <div >
            <span  >
              <Icon name="search" size={13} />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search inbox"
                
              />
            </span>
          </div>
          <div >
            {items === null ? (
              [...Array(6)].map((_, i) => <Skeleton key={i} height={64}  />)
            ) : filtered.length === 0 ? (
              <EmptyState icon="inbox" >Nothing in {folderLabel.toLowerCase()}.</EmptyState>
            ) : (
              filtered.map((n) => (
                <div  key={n.id}>
                  <InboxItemRow n={n} active={n.id === selId} onClick={() => select(n)} />
                </div>
              ))
            )}
          </div>
        </div>

        <div >
          <div >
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
    </div>
  );
}
