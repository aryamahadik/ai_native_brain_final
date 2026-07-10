'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { getDashboard } from '@/lib/dashboardApi';
import { toast } from '@/lib/notify';
import {
  Button, IconButton, Search, BrandLogo, Skeleton, Icon,
} from '@/components/atmos-ui';
import UserAvatar from '@/components/UserAvatar';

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

export default function DashboardPage({ user, onNavigate, onOpenInitiative }) {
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

  // greeting + date (client-side → correct timezone)
  const hr = new Date().getHours();
  const greeting = hr < 12 ? 'morning' : hr < 18 ? 'afternoon' : 'evening';
  const name = (data?.user?.name || user?.name || '').trim();
  const firstName = name.split(/\s+/)[0] || 'there';
  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();

  const k = data?.kpis || {};
  const pipelines = data?.pipelines_live ?? 0;

  return (
    <div className="view__pad view__pad--wide">
      {/* ── Header ── */}
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">{dateLabel} · {pipelines} {pipelines === 1 ? 'pipeline' : 'pipelines'} live</div>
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
          <Button size="sm" onClick={() => load()}>Try again</Button>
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
              icon="bolt" label="Active runs" loading={loading}
              value={pad2(k.active_runs?.value)}
              foot={(k.active_runs?.value ?? 0) > 0
                ? <span className="dkpi__live"><span className="dkpi__pulse" />pipelines syncing now</span>
                : 'no pipelines running'}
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
              onClick={() => nav('initiatives')}
            />
            <StatCard
              icon="check" label="Decision-ready" loading={loading}
              value={pad2(k.decision_ready?.value)}
              foot={`of ${k.decision_ready?.total ?? 0} initiative${(k.decision_ready?.total ?? 0) === 1 ? '' : 's'} cleared the bar`}
              onClick={() => nav('initiatives')}
            />
          </div>

          {/* ── My tasks + Inbox ── (auto-fit so it collapses to one column on a narrow content area;
              an inline fixed 2-col grid would override the responsive media query) */}
          <div className="dash-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
            <MyTasksCard data={data?.tasks} loading={loading} onAll={() => nav('tasks')} />
            <InboxCard items={data?.inbox} unread={data?.inbox_unread} q={actq} setQ={setActq} loading={loading} onAll={() => nav('inbox')} />
          </div>

          {/* ── Decision-ready · Sources · Where time goes ── (auto-fit → 3/2/1 cols by container width) */}
          <div className="dash-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(258px, 1fr))' }}>
            <DecisionReady items={data?.decision_ready_list} loading={loading} onOpen={onOpenInitiative} onAll={() => nav('initiatives')} />
            <Sources items={data?.sources} loading={loading} onAll={() => nav('integrations')} />
            <TimeGoes items={data?.time_allocation} loading={loading} onAll={() => nav('initiatives')} />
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
const PRI_TONE = { urgent: 'danger', high: 'warn' };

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

function MyTasksCard({ data, loading, onAll }) {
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
                type="button" key={t.id} onClick={onAll}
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
            const actor = a.actor && (a.actor.id || a.actor.name) ? a.actor : null;
            return (
              <div className="actfeed__row" key={a.id} style={{ alignItems: 'flex-start', gap: 10, opacity: a.read ? 0.72 : 1 }}>
                {actor ? (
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
          {list.map((it) => (
            <button
              className="row between"
              key={it.id}
              onClick={() => (onOpen ? onOpen(it.id) : null)}
              type="button"
              style={{ width: '100%', padding: '8px 0', borderBottom: '1px solid var(--hairline)', cursor: 'pointer', background: 'none', border: 'none', borderBottomStyle: 'solid' }}
            >
              <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text)' }}>{it.name || 'Untitled initiative'}</span>
              <span className="ini-conf__n ini-conf__n--ready" style={{ fontSize: 13 }}>
                {(it.confidence_pct / 100).toFixed(2)}
              </span>
            </button>
          ))}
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

// ── Where time goes (initiative stage mix) — one accent (top stage), rest neutral ──
function TimeGoes({ items, loading, onAll }) {
  const list = items || [];
  return (
    <section className="card card--pad">
      <div className="block__head" style={{ marginBottom: 6 }}><h3 style={{ fontSize: 'var(--t-body)' }}>Where time goes</h3></div>
      {loading ? (
        <div>{[...Array(4)].map((_, i) => <Skeleton key={i} height={26} style={{ marginBottom: 8 }} />)}</div>
      ) : list.length ? (
        <div style={{ padding: '6px 0' }}>
          {list.map((t, i) => (
            <div key={t.label} style={{ marginBottom: 9 }}>
              <div className="row between" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-2)', marginBottom: 3 }}>
                <span>{t.label}</span><span className="mono">{t.pct}%</span>
              </div>
              <div className="bar"><span className="bar__fill" style={{ width: `${t.pct}%`, background: i === 0 ? 'var(--accent)' : 'var(--fill-2)' }} /></div>
            </div>
          ))}
        </div>
      ) : (
        <p className="faint" style={{ fontSize: 'var(--t-xs)', padding: '12px 2px' }}>No active initiatives to allocate yet.</p>
      )}
    </section>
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
