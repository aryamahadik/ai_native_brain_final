'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { getDashboard } from '@/lib/dashboardApi';
import { toast } from '@/lib/notify';
import {
  Button, IconButton, Search, Chip, BrandLogo, EmptyState, Skeleton,
  KPIs, KPI, Delta, Icon,
} from '@/components/atmos-ui';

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
          <div className="eyebrow"><span className="dot dot--accent" style={{ marginRight: 6 }} />{dateLabel} · {pipelines} {pipelines === 1 ? 'pipeline' : 'pipelines'} live</div>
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
          <Button variant="accent" pill onClick={() => nav('integrations')}>
            <Icon name="plus" size={14} />New run
          </Button>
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
          {/* ── KPI strip (one hairline frame, hero = orange) ── */}
          <KPIs>
            <Kpi label="Signals" value={loading ? '' : fmtBig(k.signals?.value)}
                 accent sub={<span className="faint mono" style={{ fontSize: 9 }}>{k.signals?.source === 'raw' ? 'synced records' : 'in the graph'}</span>}
                 onClick={() => nav('data')} loading={loading} />
            <Kpi label="Active runs" value={loading ? '' : pad2(k.active_runs?.value)}
                 sub={<span className="status" style={{ fontSize: 'var(--t-2xs)' }}><span className="dot dot--accent" />live</span>}
                 onClick={() => nav('integrations')} loading={loading} />
            <Kpi label="Confidence" value={loading ? '' : (k.confidence?.value ?? 0).toFixed(2)}
                 sub={<span className="faint mono" style={{ fontSize: 9 }}>{`${k.confidence?.n || 0} tracked`}</span>}
                 onClick={() => nav('initiatives')} loading={loading} />
            <Kpi label="Escalations" value={loading ? '' : String(k.escalations?.value ?? 0)}
                 sub={<span className="faint mono" style={{ fontSize: 9 }}>need attention</span>} onClick={() => nav('initiatives')} loading={loading} />
            <Kpi label="Decision-ready" value={loading ? '' : pad2(k.decision_ready?.value)}
                 sub={<span className="faint mono" style={{ fontSize: 9 }}>{`of ${k.decision_ready?.total ?? 0}`}</span>}
                 onClick={() => nav('initiatives')} loading={loading} />
          </KPIs>

          {/* ── Throughput + Recent activity ── */}
          <div className="dash-grid">
            <Throughput series={data?.throughput} loading={loading} />
            <ActivityCard items={data?.activity} q={actq} setQ={setActq} loading={loading} onAll={() => nav('activity')} />
          </div>

          {/* ── Decision-ready · Sources · Where time goes ── */}
          <div className="dash-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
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

function Kpi({ label, value, sub, accent, onClick, loading }) {
  return (
    <KPI
      className="kpi--link"
      label={<>{label} <Icon name="arrowR" size={11} /></>}
      accent={accent}
      value={loading ? <Skeleton width={72} height={26} /> : value}
      sub={!loading ? sub : null}
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick && onClick(); } }}
      style={{ cursor: 'pointer' }}
    />
  );
}

// ── Throughput bar chart (app3 .barchart: baseline seg + processed seg stacked) ──
function Throughput({ series, loading }) {
  const s = series || [];
  const max = Math.max(1, ...s.map((c) => Math.max(c.processed, c.baseline)));
  const empty = !loading && s.length > 0 && s.every((c) => c.processed === 0);
  return (
    <section className="card card--pad">
      <div className="row between" style={{ marginBottom: 6 }}>
        <div className="block__head" style={{ margin: 0 }}><h3 style={{ fontSize: 'var(--t-subtitle)' }}>Throughput</h3></div>
        <div className="row gap3">
          <span className="status" style={{ fontSize: 'var(--t-xs)' }}><span className="dot dot--accent" />processed</span>
          <span className="status" style={{ fontSize: 'var(--t-xs)' }}><span className="dot" style={{ background: 'var(--fill-2)' }} />baseline</span>
        </div>
      </div>
      {loading ? (
        <div className="row gap2" style={{ alignItems: 'flex-end', height: 124 }}>
          {[...Array(7)].map((_, i) => <Skeleton key={i} width={24} height={40 + (i % 3) * 20} />)}
        </div>
      ) : (
        <div className="barchart" role="img" aria-label="Throughput by period">
          {s.map((c, i) => {
            const ph = Math.max(3, (c.processed / max) * 100);
            const bh = c.processed > 0 ? Math.min(100, (c.baseline / c.processed) * 100) : 0;
            return (
              <div className="barchart__col" key={i} title={`${c.w}: ${c.processed} processed · ${c.baseline} baseline`}>
                <div className="barchart__stack" style={{ height: `${ph}%` }}>
                  <div className="barchart__seg" style={{ height: `${bh}%`, background: 'var(--fill-2)' }} />
                  <div className="barchart__seg" style={{ height: `${100 - bh}%`, background: 'var(--accent)' }} />
                </div>
                <span className="barchart__x">{c.w}</span>
              </div>
            );
          })}
          {empty && <p className="faint" style={{ fontSize: 'var(--t-xs)', padding: '12px 2px' }}>No activity in this range yet</p>}
          {s.length === 0 && <p className="faint" style={{ fontSize: 'var(--t-xs)', padding: '12px 2px' }}>No data yet</p>}
        </div>
      )}
    </section>
  );
}

// ── Recent activity ──
function ActivityCard({ items, q, setQ, loading, onAll }) {
  const list = items || [];
  const ql = (q || '').toLowerCase();
  const filtered = list.filter((a) => !ql || (a.title + ' ' + (a.detail || '')).toLowerCase().includes(ql));
  return (
    <section className="card card--pad">
      <div className="row between" style={{ marginBottom: 8 }}>
        <div className="block__head" style={{ margin: 0 }}><h3 style={{ fontSize: 'var(--t-subtitle)' }}>Recent activity</h3></div>
        <Search
          style={{ maxWidth: 170 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter activity…"
        />
      </div>
      {loading ? (
        <div>{[...Array(5)].map((_, i) => <Skeleton key={i} height={28} style={{ marginBottom: 6 }} />)}</div>
      ) : filtered.length ? (
        <div>
          {filtered.map((a) => (
            <div className="actfeed__row" key={a.id}>
              <span className={`dot${a.dot ? ` dot--${a.dot}` : ''}`} style={{ marginTop: 5 }} />
              <div className="grow">
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text)' }}>{a.title}</div>
                {a.detail && <div className="actfeed__when">{a.detail}</div>}
              </div>
              <span className="actfeed__when">{relTime(a.ts)}</span>
            </div>
          ))}
          <button className="row gap1" onClick={onAll} style={{ fontSize: 'var(--t-xs)', color: 'var(--text-2)', padding: '8px 2px 0', cursor: 'pointer' }}>
            View all activity<Icon name="arrowR" size={13} />
          </button>
        </div>
      ) : (
        <p className="faint" style={{ fontSize: 'var(--t-xs)', padding: '12px 2px' }}>
          {list.length ? 'No matching activity.' : 'No activity yet — as your team works, it shows up here.'}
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
