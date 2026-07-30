'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getDashboard } from '@/lib/dashboardApi';
import { toast } from '@/lib/notify';
import {
  Button, IconButton, Search, BrandLogo, Skeleton, Icon,
} from '@/components/atmos-ui';
import GlobalSearch from '@/components/common/GlobalSearch';
import UserAvatar from '@/components/UserAvatar';
import { PlatformAvatar } from '@/components/AtmosphorLogo';

/* The BI entry point. Portalled into the breadcrumb bar's LEFT slot (#atmos-topbar-left-slot) the
   same way GlobalSearch and SectionFilter portal into the right slot — portalling rather than
   rendering inline is what puts it in the BAR instead of inside the page body. The slot only exists
   once TopBar has mounted, so it is resolved in an effect: a render-time getElementById would be
   null on the first pass and the button would never appear. */
function BiDashboardButton({ onOpen }) {
  const [slot, setSlot] = useState(null);
  useEffect(() => { setSlot(document.getElementById('atmos-topbar-left-slot')); }, []);
  if (!slot) return null;
  return createPortal(
    <Button size="sm" variant="ghost" onClick={onOpen} title="Charts and dashboards on your live data">
      <Icon name="chart" size={15} />
      BI Dashboard
    </Button>,
    slot,
  );
}

// PLATFORM notifications (admin announcements / digests / notices) are FROM THE PRODUCT, not a
// person — they carry the platform sender name ("Vernais · Atmosphor") with no avatar, so feeding
// that name into a seeded avatar produced a random face. They show the brand mark instead.
const PLATFORM_KINDS = new Set(['announcement', 'digest', 'notice']);

// ── Stage-mix bar tint: ONE accent (the top / most-important stage) + neutral for the rest,
//    matching app3's Overview "Where time goes" (accent first bar, --fill-2 otherwise). No raw hex. ──

// ── time helpers (match ActivityLog: server stores naive UTC) ──
function toDate(iso) {
  if (!iso) return null;
  let s = iso.includes('T') ? iso : iso.replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s += 'Z';
  const d = new Date(s);
  return isNaN(d) ? null : d;
}
function relTime(iso) {
  const d = toDate(iso);
  if (!d) return '';
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 90) return '1m ago';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 5400) return '1h ago';
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  const days = Math.round(s / 86400);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const RANGES = [['7d', '7d'], ['30d', '30d'], ['qtd', 'QTD']];

export default function DashboardPage({ user, onNavigate, onOpenInitiative, onOpenInitiatives, onOpenEntity, onOpenTask }) {
  const [range, setRange] = useState('7d');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [actq, setActq] = useState('');
  const firstLoad = useRef(true);

  // `silent` = don't flip the full-page loading state (used by the manual Refresh + the 30s poll,
  // both of which keep the current data on screen). `manual` distinguishes the user-clicked Refresh
  // (surface a toast on failure) from the background interval (stay quiet).
  const load = useCallback(async ({ silent = false, manual = false } = {}) => {
    if (silent) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const d = await getDashboard(range);
      setData(d);
    } catch (e) {
      if (!silent) setError(e.message || 'Could not load the dashboard.');
      else if (manual) toast(e.message || 'Could not refresh the dashboard.', { type: 'error' });
    } finally {
      setLoading(false); setRefreshing(false); firstLoad.current = false;
    }
  }, [range]);

  useEffect(() => { load(); }, [load]);

  // gentle live refresh (only when tab visible)
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') load({ silent: true });
    }, 30000);
    return () => clearInterval(id);
  }, [load]);

  const nav = (s) => onNavigate && onNavigate(s);
  // Open Initiatives, optionally pre-scoped to the KPI the user clicked ('escalated' |
  // 'decision_ready'). Falls back to a plain navigate so the mock-data mount in
  // app/atmos-lab/dashboard still works without the shell's deep-link prop.
  const goInitiatives = (filter) => (onOpenInitiatives ? onOpenInitiatives(filter) : nav('initiatives'));

  // greeting + date (client-side → correct timezone)
  const hr = new Date().getHours();
  const greeting = hr < 12 ? 'morning' : hr < 18 ? 'afternoon' : 'evening';
  const name = (data?.user?.name || user?.name || '').trim();
  const firstName = name.split(/\s+/)[0] || 'there';
  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();

  const k = data?.kpis || {};
  const integrations = data?.integrations || k.connected_integrations || { value: 0, total: 0 };
  const connectedIntegrations = integrations.connected ?? integrations.value ?? 0;
  const totalIntegrations = integrations.total ?? 0;

  return (
    <div className="view__pad view__pad--wide">
      {/* Universal search — the dashboard is the app's front door, so its breadcrumb-bar search
          spans EVERY entity rather than filtering this one page. */}
      <GlobalSearch onOpenEntity={onOpenEntity} onNavigate={onNavigate} />
      <BiDashboardButton onOpen={() => onNavigate && onNavigate('bi')} />
      {/* ── Header ── */}
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">{dateLabel} · {connectedIntegrations} of {totalIntegrations || '—'} sources connected</div>
          <h1>Good {greeting}, {firstName}</h1>
        </div>
        <div className="row gap2">
          <span className="seg seg--box" role="tablist" aria-label="Time range">
            {RANGES.map(([val, lbl]) => (
              <button
                key={val}
                className={`seg__item${range === val ? ' seg__item--active' : ''}`}
                onClick={() => setRange(val)}
                role="tab"
                aria-selected={range === val}
              >
                {lbl}
              </button>
            ))}
          </span>
          <IconButton
            variant="ghost"
            size="sm"
            title="Refresh"
            onClick={() => load({ silent: true, manual: true })}
          >
            {refreshing ? <Spinner /> : <Icon name="refresh" size={15} />}
          </IconButton>
        </div>
      </div>

      {error ? (
        <div className="card card--pad row gap3" style={{ alignItems: 'center' }}>
          <Icon name="flag" size={18} />
          <div className="grow">
            <b>Couldn&rsquo;t load the dashboard.</b>
            <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>{error}</div>
          </div>
          <Button size="sm" variant="ghost" onClick={() => load()}>Try again</Button>
        </div>
      ) : (
        <>
          {/* ── Stat strip — simple cards: icon · label · value · meaning text (no charts) ── */}
          <div className="dkpis">
            <StatCard
              hero icon="db" label="Signals" loading={loading}
              value={fmtBig(k.signals?.value)}
              foot={k.signals?.source === 'raw' ? 'synced records across your sources' : 'grounded in the knowledge graph'}
              onClick={() => nav('data')}
            />
            <StatCard
              icon="plug" label="Connected integrations" loading={loading}
              value={totalIntegrations ? `${connectedIntegrations}/${totalIntegrations}` : String(connectedIntegrations)}
              foot={totalIntegrations
                ? `${totalIntegrations - connectedIntegrations} available to connect`
                : 'connection catalog unavailable'}
              onClick={() => nav('integrations')}
            />
            <StatCard
              icon="target" label="Confidence" loading={loading}
              value={(k.confidence?.value ?? 0).toFixed(2)}
              foot={`average across ${k.confidence?.n || 0} tracked initiative${(k.confidence?.n || 0) === 1 ? '' : 's'}`}
              onClick={() => nav('initiatives')}
            />
            <StatCard
              icon="flag" label="Escalations" loading={loading}
              danger={(k.escalations?.value ?? 0) > 0}
              value={String(k.escalations?.value ?? 0)}
              foot={(k.escalations?.value ?? 0) > 0 ? 'need your attention' : 'all clear — nothing blocked'}
              onClick={() => goInitiatives('escalated')}
            />
            <StatCard
              icon="check" label="Decision-ready" loading={loading}
              value={pad2(k.decision_ready?.value)}
              foot={`of ${k.decision_ready?.total ?? 0} initiative${(k.decision_ready?.total ?? 0) === 1 ? '' : 's'} cleared the bar`}
              onClick={() => goInitiatives('decision_ready')}
            />
          </div>

          {/* ── My tasks + Inbox ── (auto-fit so it collapses to one column on a narrow content area;
              an inline fixed 2-col grid would override the responsive media query) */}
          {/* ── Initiative timeline — a wide premium chart of when initiatives were created ── */}
          {/* The timeline's buckets carry no ISO range, so there is nothing to scope by — its
              "View all" stays a plain, unfiltered navigation. */}
          <InitiativeTimeline series={data?.initiatives_series} total={data?.initiatives_total_active} createdTotal={data?.initiatives_created_total} loading={loading} onAll={() => goInitiatives(null)} />

          <div className="dash-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
            <MyTasksCard data={data?.tasks} loading={loading} onAll={() => nav('tasks')}
              onOpen={(iid, tid) => (onOpenTask && iid ? onOpenTask(iid, tid) : nav('tasks'))} />
            <InboxCard items={data?.inbox} unread={data?.inbox_unread} q={actq} setQ={setActq} loading={loading} onAll={() => nav('inbox')} />
          </div>

          {/* ── Decision-ready · Sources · Where time goes ── (auto-fit → 3/2/1 cols by container width) */}
          <div className="dash-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(258px, 1fr))' }}>
            <DecisionReady items={data?.decision_ready_list} loading={loading} onOpen={onOpenInitiative} onAll={() => goInitiatives('decision_ready')} />
            <Sources items={data?.sources} loading={loading} onAll={() => nav('integrations')} />
            <TimeGoes items={data?.time_allocation} loading={loading} onAll={() => goInitiatives(null)} />
          </div>
        </>
      )}
    </div>
  );
}

// tiny spinning refresh glyph
function Spinner() { return <Icon name="refresh" size={13} className="spin" />; }

// One simple stat card: icon medallion + mono label, big display value, and a
// plain-English meaning line. No charts — just the number and its text.
function StatCard({ icon, label, value, foot, hero, danger, onClick, loading }) {
  return (
    <button
      type="button"
      className={`dkpi${hero ? ' dkpi--hero' : ''}${danger ? ' dkpi--danger' : ''}`}
      onClick={onClick}
    >
      <div className="dkpi__head">
        <span className="dkpi__ico"><Icon name={icon} size={13} /></span>
        <span className="dkpi__l">{label}</span>
        <Icon name="arrowR" size={12} className="dkpi__go" />
      </div>
      <div className="dkpi__mid">
        <span className="dkpi__v">{loading ? <Skeleton width={64} height={28} /> : value}</span>
      </div>
      <div className="dkpi__foot">{loading ? <Skeleton width={110} height={10} /> : foot}</div>
    </button>
  );
}

// ── My tasks — the signed-in user's cross-initiative queue (replaces Throughput). A summary
//    (Active / To do / Done) over the whole queue + the top open rows so the PM sees what's on
//    their plate at a glance. All numbers come straight from `data.tasks` (no fabrication). ──
const TASK_CAT = {
  active: { dot: 'accent', label: 'In progress' },
  todo: { dot: 'muted', label: 'To do' },
  done: { dot: 'success', label: 'Done' },
};
// The real Act priority values are critical | high | medium | low (`urgent` was never one of
// them, so a critical task rendered with no chip at all). Keep `urgent` mapped as a harmless alias
// in case an older row still carries it.
const PRI_TONE = { critical: 'danger', urgent: 'danger', high: 'warn' };

function dueLabel(iso) {
  if (!iso) return '';
  // target_date is a plain YYYY-MM-DD (no clock) → compare on the date only, local.
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return '';
  const due = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((due.getTime() - today.getTime()) / 86400000);
  if (days < 0) return `${Math.abs(days)}d overdue`;
  if (days === 0) return 'due today';
  if (days === 1) return 'due tomorrow';
  if (days <= 7) return `due in ${days}d`;
  return due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function MyTasksCard({ data, loading, onAll, onOpen }) {
  const d = data || {};
  const items = d.items || [];
  const open = (d.open || 0) + (d.active || 0);   // everything not done = on your plate
  return (
    <section className="card card--pad">
      <div className="row between" style={{ marginBottom: 12, alignItems: 'flex-start' }}>
        <div className="col gap1">
          <div className="block__head" style={{ margin: 0 }}><h3 style={{ fontSize: 'var(--t-subtitle)' }}>My tasks</h3></div>
          {!loading ? (
            <div className="row gap2" style={{ alignItems: 'baseline', marginTop: 2 }}>
              <span style={{ fontSize: 24, fontWeight: 500, letterSpacing: '-.03em', color: 'var(--text-strong)', fontFeatureSettings: '"tnum" 1' }}>{pad2(open)}</span>
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>on your plate</span>
            </div>
          ) : <Skeleton width={120} height={22} style={{ marginTop: 4 }} />}
        </div>
        {!loading ? (
          <div className="row gap3" style={{ marginTop: 3 }}>
            <span className="status" style={{ fontSize: 'var(--t-xs)' }}><span className="dot dot--accent" />{d.active || 0} active</span>
            <span className="status" style={{ fontSize: 'var(--t-xs)' }}><span className="dot" style={{ background: 'var(--fill-2)' }} />{d.open || 0} to do</span>
            <span className="status" style={{ fontSize: 'var(--t-xs)' }}><span className="dot dot--success" />{d.done || 0} done</span>
          </div>
        ) : null}
      </div>
      {loading ? (
        <div>{[...Array(4)].map((_, i) => <Skeleton key={i} height={34} style={{ marginBottom: 6 }} />)}</div>
      ) : items.length ? (
        <div>
          {items.map((t) => {
            const cat = TASK_CAT[t.status_cat] || TASK_CAT.todo;
            const due = dueLabel(t.target_date);
            const overdue = due.includes('overdue');
            const tone = PRI_TONE[t.priority];
            return (
              <button
                type="button" key={t.id} onClick={() => onOpen(t.initiative_id, t.id)}
                className="row between dash-task"
                style={{ width: '100%', textAlign: 'left', background: 'none', border: 'none', borderBottom: '1px solid var(--hairline)', padding: '9px 0', cursor: 'pointer', gap: 10, alignItems: 'center' }}
              >
                <span className={`dot dot--${cat.dot}`} style={{ flex: 'none' }} title={cat.label} />
                <span className="grow" style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 'var(--t-sm)', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</span>
                  {t.initiative ? <span className="faint" style={{ display: 'block', fontSize: 'var(--t-2xs)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.initiative}</span> : null}
                </span>
                {tone ? <span className="chip" style={{ fontSize: 'var(--t-2xs)', flex: 'none', color: `var(--${tone})`, borderColor: `var(--${tone})` }}>{t.priority}</span> : null}
                {due ? <span className="mono" style={{ fontSize: 'var(--t-2xs)', flex: 'none', color: overdue ? 'var(--danger)' : 'var(--text-3)' }}>{due}</span> : null}
              </button>
            );
          })}
          <button className="row gap1" onClick={onAll} style={{ fontSize: 'var(--t-xs)', color: 'var(--text-2)', padding: '8px 2px 0', cursor: 'pointer', background: 'none', border: 'none' }}>
            View all tasks<Icon name="arrowR" size={13} />
          </button>
        </div>
      ) : (
        <p className="faint" style={{ fontSize: 'var(--t-xs)', padding: '12px 2px' }}>
          {(d.done || 0) > 0 ? 'You’re all caught up — no open tasks.' : 'No tasks assigned to you yet.'}
        </p>
      )}
    </section>
  );
}

// ── Inbox — the signed-in user's notifications (replaces Recent activity). Each row carries the
//    ACTOR who triggered it (real avatar via UserAvatar), the message, and when. Unread items get an
//    accent marker. Data is the same feed the /inbox section renders, condensed. ──
function InboxCard({ items, unread, q, setQ, loading, onAll }) {
  const list = items || [];
  const ql = (q || '').toLowerCase();
  const filtered = list.filter((a) => !ql || (a.title + ' ' + (a.detail || '')).toLowerCase().includes(ql));
  const n = Number(unread || 0);
  return (
    <section className="card card--pad">
      <div className="row between" style={{ marginBottom: 8 }}>
        <div className="row gap2" style={{ alignItems: 'center' }}>
          <div className="block__head" style={{ margin: 0 }}><h3 style={{ fontSize: 'var(--t-subtitle)' }}>Inbox</h3></div>
          {n > 0 ? <span className="chip chip--accent" style={{ fontSize: 'var(--t-2xs)' }}>{n} new</span> : null}
        </div>
        <Search
          style={{ maxWidth: 170 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter inbox…"
        />
      </div>
      {loading ? (
        <div>{[...Array(5)].map((_, i) => <Skeleton key={i} height={30} style={{ marginBottom: 6 }} />)}</div>
      ) : filtered.length ? (
        <div>
          {filtered.map((a) => {
            const isPlatform = PLATFORM_KINDS.has(a.kind);
            const actor = a.actor && (a.actor.id || a.actor.name) ? a.actor : null;
            return (
              <div className="actfeed__row" key={a.id} style={{ alignItems: 'flex-start', gap: 10, opacity: a.read ? 0.72 : 1 }}>
                {isPlatform ? (
                  <PlatformAvatar size={26} />
                ) : actor ? (
                  <UserAvatar user={actor} size={26} showStatus={false} avatarStyle={{ flex: 'none' }} />
                ) : (
                  <span className="dkpi__ico" style={{ width: 26, height: 26, flex: 'none' }}><Icon name="bell" size={13} /></span>
                )}
                <div className="grow" style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    {!a.read ? <span className="dot dot--accent" style={{ flex: 'none' }} title="Unread" /> : null}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.title}</span>
                  </div>
                  {a.detail ? <div className="actfeed__when" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.detail}</div> : null}
                </div>
                <span className="actfeed__when" style={{ flex: 'none' }}>{relTime(a.ts)}</span>
              </div>
            );
          })}
          <button className="row gap1" onClick={onAll} style={{ fontSize: 'var(--t-xs)', color: 'var(--text-2)', padding: '8px 2px 0', cursor: 'pointer', background: 'none', border: 'none' }}>
            View all in inbox<Icon name="arrowR" size={13} />
          </button>
        </div>
      ) : (
        <p className="faint" style={{ fontSize: 'var(--t-xs)', padding: '12px 2px' }}>
          {list.length ? 'No matching notifications.' : 'Your inbox is empty — invitations and updates show up here.'}
        </p>
      )}
    </section>
  );
}

// ── Decision-ready initiatives (merged hairline list) ──
function DecisionReady({ items, loading, onOpen, onAll }) {
  const list = items || [];
  return (
    <section className="card card--pad">
      <div className="block__head" style={{ marginBottom: 6 }}><h3 style={{ fontSize: 'var(--t-body)' }}>Decision-ready initiatives</h3></div>
      {loading ? (
        <div>{[...Array(3)].map((_, i) => <Skeleton key={i} height={30} style={{ marginBottom: 6 }} />)}</div>
      ) : list.length ? (
        <div>
          {list.map((it, i) => (
            <button
              className="row between"
              key={it.id}
              onClick={() => (onOpen ? onOpen(it.id) : null)}
              type="button"
              /* The BOLD dark rule here was an inline-style ordering bug: `borderBottom:
                 '1px solid var(--hairline)'` was immediately reset by a later `border:'none'`,
                 and `borderBottomStyle:'solid'` then re-enabled the bottom edge with NO width or
                 colour of its own — so it painted at the default `medium` width in currentColor
                 (the text ink) instead of a 1px hairline. Set `border:0` FIRST, then the one
                 hairline; and the last row has no rule, so the list doesn't end on a stray line. */
              style={{
                width: '100%',
                padding: '8px 0',
                cursor: 'pointer',
                background: 'none',
                border: 0,
                borderBottom: i === list.length - 1 ? 'none' : '1px solid var(--hairline)',
              }}
            >
              <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text)' }}>{it.name || 'Untitled initiative'}</span>
              <span className="ini-conf__n ini-conf__n--ready" style={{ fontSize: 13 }}>
                {(it.confidence_pct / 100).toFixed(2)}
              </span>
            </button>
          ))}
          {/* onAll was accepted but never rendered — the card shows only the top 4, so the way out
              to the FULL decision-ready set was missing. Same footer anatomy as My tasks. */}
          <button className="row gap1" onClick={onAll} style={{ fontSize: 'var(--t-xs)', color: 'var(--text-2)', padding: '8px 2px 0', cursor: 'pointer', background: 'none', border: 'none' }}>
            View all decision-ready<Icon name="arrowR" size={13} />
          </button>
        </div>
      ) : (
        <p className="faint" style={{ fontSize: 'var(--t-xs)', padding: '12px 2px' }}>No decision-ready initiatives yet.</p>
      )}
    </section>
  );
}

// ── Source sync health ──
function Sources({ items, loading, onAll }) {
  const list = items || [];
  const LABEL = { healthy: 'healthy', syncing: 'syncing', error: 'error', idle: 'idle' };
  const DOT = { healthy: 'success', syncing: 'warn', error: 'danger', idle: 'muted' };
  return (
    <section className="card card--pad">
      <div className="block__head" style={{ marginBottom: 6 }}><h3 style={{ fontSize: 'var(--t-body)' }}>Source sync health</h3></div>
      {loading ? (
        <div>{[...Array(4)].map((_, i) => <Skeleton key={i} height={28} style={{ marginBottom: 6 }} />)}</div>
      ) : list.length ? (
        <div>
          {list.map((s) => (
            <div className="row between" key={s.slug} style={{ padding: '8px 0', borderBottom: '1px solid var(--hairline)' }}>
              <span className="row gap2" style={{ fontSize: 'var(--t-sm)' }}><BrandLogo name={s.slug} size={16} />{s.name}</span>
              <span className="status" style={{ fontSize: 'var(--t-xs)' }}>
                <span className={`dot dot--${DOT[s.status] || 'muted'}`} />
                {LABEL[s.status] || s.status}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <button
          className="faint"
          onClick={onAll}
          style={{ fontSize: 'var(--t-xs)', padding: '12px 2px', cursor: 'pointer', background: 'none', border: 'none', textAlign: 'left' }}
        >
          No sources connected — connect one →
        </button>
      )}
    </section>
  );
}

// ── Where time goes (initiative stage mix) — user can flip between Bar / Donut / Rank ──
const CHART_TYPES = [
  { id: 'bar',   icon: 'chart', title: 'Bars' },
  { id: 'donut', icon: 'grid',  title: 'Donut' },
  { id: 'rank',  icon: 'layers', title: 'Rank' },
];
function TimeGoes({ items, loading, onAll }) {
  const list = items || [];
  const [chartType, setChartType] = useState('bar');
  return (
    <section className="card card--pad">
      <div className="row between" style={{ marginBottom: 8, alignItems: 'center' }}>
        <h3 style={{ fontSize: 'var(--t-body)', margin: 0 }}>Where time goes</h3>
        {list.length > 0 && (
          <div className="dchart-seg" role="tablist" aria-label="Chart type">
            {CHART_TYPES.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={chartType === t.id}
                className={`dchart-seg__btn${chartType === t.id ? ' dchart-seg__btn--on' : ''}`}
                onClick={() => setChartType(t.id)} title={t.title}>
                <Icon name={t.icon} size={11} />
              </button>
            ))}
          </div>
        )}
      </div>
      {loading ? (
        <div>{[...Array(4)].map((_, i) => <Skeleton key={i} height={26} style={{ marginBottom: 8 }} />)}</div>
      ) : list.length === 0 ? (
        <p className="faint" style={{ fontSize: 'var(--t-xs)', padding: '12px 2px' }}>No active initiatives to allocate yet.</p>
      ) : chartType === 'bar' ? (
        <StageBars items={list} />
      ) : chartType === 'donut' ? (
        <StageDonut items={list} />
      ) : (
        <StageRank items={list} />
      )}
    </section>
  );
}

// Shared color ramp — the top stage gets the accent, the rest fade toward neutral.
const stageColor = (i) => (
  i === 0 ? 'var(--accent)' :
  i === 1 ? 'color-mix(in oklab, var(--accent) 55%, var(--fill-2))' :
  i === 2 ? 'color-mix(in oklab, var(--accent) 35%, var(--fill-2))' :
  'var(--fill-2)'
);

// BARS — CSS grid keeps label / % / bar aligned across every row perfectly
function StageBars({ items }) {
  return (
    <ul className="stage-list stage-list--bars">
      {items.map((t, i) => (
        <li key={t.label} className="stage-row">
          <span className="stage-row__dot" style={{ background: stageColor(i) }} />
          <span className="stage-row__label">{t.label}</span>
          <span className="stage-row__pct mono">{t.pct}%</span>
          <span className="stage-row__bar">
            <span className="stage-row__fill" style={{ width: `${t.pct}%`, background: stageColor(i) }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

// DONUT — SVG donut on the left, aligned legend rows on the right
function StageDonut({ items }) {
  const total = items.reduce((a, b) => a + (b.pct || 0), 0) || 100;
  const R = 42, C = 2 * Math.PI * R, stroke = 12;
  let acc = 0;
  return (
    <div className="stage-donut">
      <svg viewBox="0 0 120 120" width="128" height="128" className="stage-donut__svg">
        <circle cx="60" cy="60" r={R} fill="none" stroke="var(--fill-2)" strokeWidth={stroke} />
        {items.map((t, i) => {
          const frac = (t.pct || 0) / total;
          const dashon = frac * C;
          const off = -acc * C;
          acc += frac;
          return (
            <circle key={t.label} cx="60" cy="60" r={R} fill="none"
              stroke={stageColor(i)} strokeWidth={stroke}
              strokeDasharray={`${dashon.toFixed(2)} ${(C - dashon).toFixed(2)}`}
              strokeDashoffset={off.toFixed(2)}
              transform="rotate(-90 60 60)"
              strokeLinecap="butt" />
          );
        })}
        <text x="60" y="57" textAnchor="middle" className="stage-donut__num">{items[0]?.pct || 0}%</text>
        <text x="60" y="72" textAnchor="middle" className="stage-donut__lbl">TOP STAGE</text>
      </svg>
      <ul className="stage-list stage-list--legend">
        {items.map((t, i) => (
          <li key={t.label} className="stage-row stage-row--legend">
            <span className="stage-row__dot" style={{ background: stageColor(i) }} />
            <span className="stage-row__label">{t.label}</span>
            <span className="stage-row__pct mono">{t.pct}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// RANK — leaderboard: # badge + name + % on a clean grid, hairlines between
function StageRank({ items }) {
  return (
    <ol className="stage-list stage-list--rank">
      {items.map((t, i) => (
        <li key={t.label} className={`stage-row stage-row--rank${i === 0 ? ' stage-row--top' : ''}`}>
          <span className="stage-row__rank mono">{i + 1}</span>
          <span className="stage-row__dot" style={{ background: stageColor(i) }} />
          <span className="stage-row__label">{t.label}</span>
          <span className="stage-row__pct mono">{t.pct}%</span>
        </li>
      ))}
    </ol>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
//  INITIATIVE TIMELINE — premium monitoring-grade chart (Vercel/Linear/Datadog feel)
//  Smooth monotone-cubic curve · gradient area · Y-axis ticks + dotted gridlines ·
//  evenly-spaced X labels · animated line-draw · hover crosshair + glowing dot + a
//  floating tooltip card. Renders at exact pixel width (ResizeObserver) so strokes
//  and dots stay perfectly crisp — no viewBox stretching.
// ═══════════════════════════════════════════════════════════════════════════════
const TIMELINE_TYPES = [
  { id: 'area', icon: 'sparkLine', title: 'Area' },
  { id: 'line', icon: 'activity',  title: 'Line' },
  { id: 'bar',  icon: 'chart',     title: 'Bars' },
];

// "nice" Y-axis ticks (0 … max), integer-friendly, at most `targetCount`
function niceTicks(max, targetCount = 5) {
  if (!max || max < 1) return [0, 1];
  const rawStep = max / (targetCount - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const top = Math.ceil(max / step) * step;
  const out = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

// monotone cubic spline (Fritsch–Carlson) → smooth, non-overshooting premium curve
function monotonePath(pts) {
  const n = pts.length;
  if (n === 0) return '';
  // ONE point cannot be a curve, but it must still be VISIBLE. A bare `M x y` draws nothing at all
  // — no line and (once fed to areaPath) no area either — so the card rendered as an empty 200px
  // box with a single dot in it. Draw a short flat mark through the point instead. The backend now
  // pads the series to a minimum bucket count so this should not be reached in practice; it stays
  // because a chart that silently renders NOTHING for valid data is a bug on its own.
  if (n === 1) {
    const [x, y] = pts[0];
    return `M ${(x - 16).toFixed(2)} ${y.toFixed(2)} L ${(x + 16).toFixed(2)} ${y.toFixed(2)}`;
  }
  if (n === 2) return `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)} L ${pts[1][0].toFixed(2)} ${pts[1][1].toFixed(2)}`;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const dx = [], dy = [], m = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = xs[i + 1] - xs[i]; dy[i] = ys[i + 1] - ys[i]; m[i] = dx[i] ? dy[i] / dx[i] : 0; }
  const t = new Array(n);
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = (m[i - 1] * m[i] <= 0) ? 0 : (m[i - 1] + m[i]) / 2;
  let d = `M ${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const c1x = xs[i] + dx[i] / 3, c1y = ys[i] + t[i] * dx[i] / 3;
    const c2x = xs[i + 1] - dx[i] / 3, c2y = ys[i + 1] - t[i + 1] * dx[i] / 3;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${xs[i + 1].toFixed(2)} ${ys[i + 1].toFixed(2)}`;
  }
  return d;
}

function InitiativeTimeline({ series, total, createdTotal, loading, onAll }) {
  const [chartType, setChartType] = useState('area');
  const data = Array.isArray(series) ? series : [];
  // total created = last cumulative point (falls back to the prop / per-bucket sum)
  const created = createdTotal != null ? createdTotal
    : data.length ? (data[data.length - 1].cumulative ?? data.reduce((a, b) => a + (b.created || 0), 0)) : 0;
  const spanLabel = data.length ? `${data[0].w} – ${data[data.length - 1].w}` : '';
  // new since the previous bucket (the most recent creation activity)
  const recent = data.length ? (data[data.length - 1].created || 0) : 0;

  return (
    <section className="card card--pad dchart-card">
      <div className="dchart-head">
        <div className="dchart-head__l">
          <span className="dchart-head__eyebrow">Initiative timeline</span>
          <div className="dchart-head__figure">
            <span className="dchart-head__num">{created}</span>
            {recent > 0 && (
              <span className="dchart-delta dchart-delta--up">
                <Icon name="arrowUp" size={11} />{recent} new
              </span>
            )}
          </div>
          <span className="dchart-head__sub">total created · {total || 0} active{spanLabel ? ` · ${spanLabel}` : ''}</span>
        </div>
        <div className="dchart-head__r">
          <div className="dchart-seg" role="tablist" aria-label="Chart type">
            {TIMELINE_TYPES.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={chartType === t.id}
                className={`dchart-seg__btn${chartType === t.id ? ' dchart-seg__btn--on' : ''}`}
                onClick={() => setChartType(t.id)} title={t.title}>
                <Icon name={t.icon} size={12} />
              </button>
            ))}
          </div>
          {onAll && (
            <button type="button" className="dchart-viewall" onClick={onAll}>View all <Icon name="arrowR" size={12} /></button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="dchart-skel"><Skeleton height={200} /></div>
      ) : data.length === 0 ? (
        <div className="dchart-empty">
          <span className="dchart-empty__ico"><Icon name="sparkLine" size={20} /></span>
          <span className="dchart-empty__t">No initiative data yet</span>
          <span className="dchart-empty__s">New initiatives will chart here as your team creates them.</span>
        </div>
      ) : (
        <TimelineChart data={data} variant={chartType} />
      )}
    </section>
  );
}

function TimelineChart({ data, variant }) {
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const lineRef = useRef(null);
  const [w, setW] = useState(760);
  const [hover, setHover] = useState(null);

  // responsive width — render at EXACT px so the stroke + dots stay crisp (no distortion)
  useEffect(() => {
    const el = wrapRef.current; if (!el) return undefined;
    const measure = () => { const cw = el.clientWidth; if (cw > 0) setW(cw); };
    measure();
    let ro;
    try { ro = new ResizeObserver(measure); ro.observe(el); }
    catch { window.addEventListener('resize', measure); }
    return () => { if (ro) ro.disconnect(); else window.removeEventListener('resize', measure); };
  }, []);

  const H = 200;
  const PAD_L = 34, PAD_R = 14, PAD_T = 14, PAD_B = 26;
  const iw = Math.max(10, w - PAD_L - PAD_R), ih = H - PAD_T - PAD_B;
  // line/area plot the CUMULATIVE total (the growth story); bars plot per-bucket CREATED.
  const val = (d) => (variant === 'bar' ? (d.created || 0) : (d.cumulative ?? d.created ?? 0));
  const maxVal = Math.max(1, ...data.map(val));
  const ticks = niceTicks(maxVal, 5);
  const yMax = ticks[ticks.length - 1] || 1;
  const n = data.length;
  const step = n > 1 ? iw / (n - 1) : iw;
  const xAt = (i) => PAD_L + (n > 1 ? i * step : iw / 2);
  const yAt = (v) => PAD_T + ih - (v / yMax) * ih;
  const pts = data.map((d, i) => [xAt(i), yAt(val(d))]);
  const baselineY = PAD_T + ih;
  const linePath = monotonePath(pts);
  // The area closes the line down to the baseline, so it must close at the LINE's real extent. At
  // n===1 monotonePath widens the point into a 32px flat mark, and using pts[0]/pts[n-1] (the same
  // x twice) would collapse the fill to a zero-width sliver.
  const [axL, axR] = n === 1 ? [pts[0][0] - 16, pts[0][0] + 16] : [pts[0]?.[0], pts[n - 1]?.[0]];
  const areaPath = pts.length
    ? `${linePath} L ${axR.toFixed(2)} ${baselineY} L ${axL.toFixed(2)} ${baselineY} Z`
    : '';
  const barW = Math.max(5, Math.min(26, step * 0.5));

  // animated line-draw on mount / data / size / variant change
  useEffect(() => {
    const p = lineRef.current; if (!p || variant === 'bar') return;
    try {
      const L = p.getTotalLength();
      p.style.transition = 'none';
      p.style.strokeDasharray = String(L);
      p.style.strokeDashoffset = String(L);
      void p.getBoundingClientRect();   // reflow
      p.style.transition = 'stroke-dashoffset .9s cubic-bezier(.22,.61,.36,1)';
      p.style.strokeDashoffset = '0';
    } catch { /* getTotalLength unavailable — chart still renders, just no draw anim */ }
  }, [linePath, variant, w]);

  // which X labels to show — up to ~6 evenly spaced, always first + last
  const labelIdxs = (() => {
    if (n <= 7) return data.map((_, i) => i);
    const s = new Set([0, n - 1]);
    for (let k = 1; k < 5; k++) s.add(Math.round((k / 5) * (n - 1)));
    return [...s].sort((a, b) => a - b);
  })();

  const onMove = (e) => {
    const svg = svgRef.current; if (!svg) return;
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * w;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < pts.length; i++) { const dd = Math.abs(pts[i][0] - x); if (dd < bd) { bd = dd; bi = i; } }
    setHover(bi);
  };

  return (
    <div className="dchart-wrap" ref={wrapRef}>
      <svg ref={svgRef} width={w} height={H} viewBox={`0 0 ${w} ${H}`} className="dchart-svg"
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="dchart-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="72%" stopColor="var(--accent)" stopOpacity="0.04" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* dotted gridlines + Y-axis ticks */}
        {ticks.map((t) => {
          const y = yAt(t);
          return (
            <g key={t}>
              <line x1={PAD_L} y1={y} x2={w - PAD_R} y2={y} className="dchart-grid" />
              <text x={PAD_L - 9} y={y + 3.5} textAnchor="end" className="dchart-ytick">{fmtBig(t)}</text>
            </g>
          );
        })}

        {/* area + line */}
        {variant === 'area' && <path d={areaPath} className="dchart-area" />}
        {variant !== 'bar' && <path ref={lineRef} d={linePath} className="dchart-line" />}

        {/* bars */}
        {variant === 'bar' && data.map((d, i) => {
          if (!(d.created > 0)) return null;
          const h = (d.created / yMax) * ih;
          return (
            <rect key={i} x={pts[i][0] - barW / 2} y={baselineY - h} width={barW} height={h}
              rx="3" className={`dchart-bar${hover === i ? ' dchart-bar--on' : ''}`} />
          );
        })}

        {/* hover crosshair + glowing focus dot */}
        {hover != null && (
          <g pointerEvents="none">
            <line x1={pts[hover][0]} y1={PAD_T} x2={pts[hover][0]} y2={baselineY} className="dchart-cross" />
            {variant !== 'bar' && (
              <>
                <circle cx={pts[hover][0]} cy={pts[hover][1]} r="7" className="dchart-dot-halo" />
                <circle cx={pts[hover][0]} cy={pts[hover][1]} r="3.5" className="dchart-dot" />
              </>
            )}
          </g>
        )}

        {/* baseline */}
        <line x1={PAD_L} y1={baselineY} x2={w - PAD_R} y2={baselineY} className="dchart-baseline" />

        {/* X-axis labels */}
        {labelIdxs.map((i) => (
          <text key={i} x={pts[i][0]} y={H - 7}
            textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
            className="dchart-xtick">{data[i].w}</text>
        ))}
      </svg>

      {/* floating tooltip card */}
      {hover != null && (() => {
        const d = data[hover];
        const tw = 150;
        const left = Math.max(tw / 2 + 2, Math.min(w - tw / 2 - 2, pts[hover][0]));
        const flip = pts[hover][1] < 60;   // near the top → drop the tooltip below the point
        const isBar = variant === 'bar';
        const primary = isBar ? (d.created || 0) : (d.cumulative ?? 0);
        return (
          <div className={`dchart-tip${flip ? ' dchart-tip--below' : ''}`}
            style={{ left, top: pts[hover][1] }}>
            <div className="dchart-tip__lbl">{d.w}</div>
            <div className="dchart-tip__val">
              <span className="dchart-tip__dot" />
              <b>{primary}</b>
              <span className="dchart-tip__unit">{isBar ? (primary === 1 ? 'created' : 'created') : 'total'}</span>
            </div>
            {!isBar && d.created > 0 && <div className="dchart-tip__new">+{d.created} new</div>}
          </div>
        );
      })()}
    </div>
  );
}


// ── format helpers ──
function fmtBig(n) {
  const v = Number(n || 0);
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}K`;
  return String(v);
}
function pad2(n) {
  const v = Number(n || 0);
  return v < 10 ? `0${v}` : String(v);
}
