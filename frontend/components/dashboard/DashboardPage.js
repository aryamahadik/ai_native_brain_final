'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import './dashboard.css';
import { getDashboard } from '@/lib/dashboardApi';
import { toast } from '@/lib/notify';

// ── source brand logos (Iconify `logos:` set — same source the Activity + Integrations pages use) ──
const BRAND_ICON = {
  amplitude: 'amplitude-icon', stripe: 'stripe', github: 'github-icon', gitlab: 'gitlab',
  notion: 'notion-icon', linear: 'linear-icon', sentry: 'sentry-icon', jira: 'jira',
  confluence: 'confluence', zendesk: 'zendesk-icon', posthog: 'posthog-icon', mixpanel: 'mixpanel',
  datadog: 'datadog', slack: 'slack-icon', figma: 'figma', intercom: 'intercom-icon',
  gdrive: 'google-drive', teams: 'microsoft-teams',
};

const STAGE_COLOR = {
  Identify: 'var(--accent)', Validate: 'var(--info)', Decide: '#7a59c0', Act: '#0d7a6a', Measure: '#b8862f',
};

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

function BrandLogo({ slug }) {
  const [bad, setBad] = useState(false);
  const icon = BRAND_ICON[slug];
  if (bad || !icon) {
    return <span className="db-src-fallback">{(slug || '?')[0].toUpperCase()}</span>;
  }
  return (
    <img className="db-src-logo" src={`https://api.iconify.design/logos:${icon}.svg`} alt=""
         loading="lazy" onError={() => setBad(true)} />
  );
}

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
    <div className="db-page">
      {/* ── Header ── */}
      <header className="db-head">
        <div className="db-head-l">
          <div className="db-eyebrow">
            {dateLabel} · {pipelines} {pipelines === 1 ? 'pipeline' : 'pipelines'} live
          </div>
          <h1 className="db-title">Good {greeting}, {firstName}</h1>
        </div>
        <div className="db-head-r">
          <div className="db-seg" role="tablist" aria-label="Time range">
            {RANGES.map(([val, lbl]) => (
              <button key={val} className={`db-seg-item${range === val ? ' is-active' : ''}`}
                      onClick={() => setRange(val)} role="tab" aria-selected={range === val}>{lbl}</button>
            ))}
          </div>
          <button className={`db-icon-btn${refreshing ? ' is-spin' : ''}`} onClick={() => load({ silent: true, manual: true })} title="Refresh">
            <svg className="ic" aria-hidden="true"><use href="#i-refresh" /></svg>
          </button>
          <button className="db-run-btn" onClick={() => nav('integrations')}>
            <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg>New run
          </button>
        </div>
      </header>

      {error ? (
        <div className="db-error">
          <svg className="ic" aria-hidden="true"><use href="#i-warn" /></svg>
          <div><b>Couldn’t load the dashboard.</b><div className="db-error-msg">{error}</div></div>
          <button className="db-btn" onClick={() => load()}>Try again</button>
        </div>
      ) : (
        <>
          {/* ── KPI strip ── */}
          <div className={`db-kpis${loading ? ' is-loading' : ''}`}>
            <Kpi label="Signals" value={loading ? '' : fmtBig(k.signals?.value)}
                 accent sub={k.signals?.source === 'raw' ? 'synced records' : 'in the graph'}
                 onClick={() => nav('data')} loading={loading} />
            <Kpi label="Active runs" value={loading ? '' : pad2(k.active_runs?.value)}
                 sub={<span className="db-live"><span className="db-dot db-dot--accent" />live</span>}
                 onClick={() => nav('integrations')} loading={loading} />
            <Kpi label="Confidence" value={loading ? '' : (k.confidence?.value ?? 0).toFixed(2)}
                 sub={`${k.confidence?.n || 0} tracked`} onClick={() => nav('initiatives')} loading={loading} />
            <Kpi label="Escalations" value={loading ? '' : String(k.escalations?.value ?? 0)}
                 sub="need attention" onClick={() => nav('initiatives')} loading={loading} />
            <Kpi label="Decision-ready" value={loading ? '' : pad2(k.decision_ready?.value)}
                 sub={`of ${k.decision_ready?.total ?? 0}`} onClick={() => nav('initiatives')} loading={loading} />
          </div>

          {/* ── Throughput + Recent activity ── */}
          <div className="db-grid db-grid--2">
            <Throughput series={data?.throughput} loading={loading} />
            <ActivityCard items={data?.activity} q={actq} setQ={setActq} loading={loading} onAll={() => nav('activity')} />
          </div>

          {/* ── Decision-ready · Sources · Where time goes ── */}
          <div className="db-grid db-grid--3">
            <DecisionReady items={data?.decision_ready_list} loading={loading} onOpen={onOpenInitiative} onAll={() => nav('initiatives')} />
            <Sources items={data?.sources} loading={loading} onAll={() => nav('integrations')} />
            <TimeGoes items={data?.time_allocation} loading={loading} onAll={() => nav('initiatives')} />
          </div>
        </>
      )}
    </div>
  );
}

// ── KPI cell ──
function Kpi({ label, value, sub, accent, onClick, loading }) {
  return (
    <button className="db-kpi" onClick={onClick} type="button">
      <span className="db-kpi-l">{label}</span>
      {loading ? <span className="db-kpi-skel" /> : (
        <span className={`db-kpi-v${accent ? ' db-kpi-v--accent' : ''}`}>{value}</span>
      )}
      {!loading && <span className="db-kpi-sub">{sub}</span>}
    </button>
  );
}

// ── Throughput bar chart ──
function Throughput({ series, loading }) {
  const s = series || [];
  const max = Math.max(1, ...s.map((c) => Math.max(c.processed, c.baseline)));
  const empty = !loading && s.length > 0 && s.every((c) => c.processed === 0);
  return (
    <section className="db-card">
      <div className="db-card-head">
        <h3 className="db-card-title">Throughput</h3>
        <div className="db-legend">
          <span className="db-leg"><span className="db-dot db-dot--accent" />processed</span>
          <span className="db-leg"><span className="db-dot db-dot--muted" />baseline</span>
        </div>
      </div>
      {loading ? (
        <div className="db-chart db-chart--skel">{[...Array(7)].map((_, i) => <span key={i} className="db-bar-skel" style={{ height: `${25 + (i * 9) % 60}%` }} />)}</div>
      ) : (
        <div className="db-chart" role="img" aria-label="Throughput by period">
          {s.map((c, i) => {
            const ph = Math.max(3, (c.processed / max) * 100);
            const bh = Math.max(0, (c.baseline / max) * 100);
            return (
              <div className="db-col" key={i} title={`${c.w}: ${c.processed} processed · ${c.baseline} baseline`}>
                <div className="db-bar-wrap">
                  <span className="db-baseline" style={{ bottom: `${bh}%` }} />
                  <span className="db-bar" style={{ height: `${ph}%` }} />
                </div>
                <span className="db-col-x">{c.w}</span>
              </div>
            );
          })}
          {empty && <div className="db-chart-empty">No activity in this range yet</div>}
          {s.length === 0 && <div className="db-chart-empty">No data yet</div>}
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
    <section className="db-card">
      <div className="db-card-head">
        <h3 className="db-card-title">Recent activity</h3>
        <div className="db-search">
          <svg className="ic" aria-hidden="true"><use href="#i-search" /></svg>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter activity…" />
        </div>
      </div>
      {loading ? (
        <div className="db-feed">{[...Array(5)].map((_, i) => <div key={i} className="db-feed-skel" style={{ animationDelay: `${i * 70}ms` }} />)}</div>
      ) : filtered.length ? (
        <div className="db-feed">
          {filtered.map((a) => (
            <div className="db-feed-row" key={a.id}>
              <span className={`db-dot${a.dot ? ` db-dot--${a.dot}` : ''}`} />
              <div className="db-feed-body">
                <div className="db-feed-t">{a.title}</div>
                {a.detail && <div className="db-feed-d">{a.detail}</div>}
              </div>
              <span className="db-feed-when">{relTime(a.ts)}</span>
            </div>
          ))}
          <button className="db-more" onClick={onAll}>View all activity<svg className="ic" aria-hidden="true"><use href="#i-arrow-right" /></svg></button>
        </div>
      ) : (
        <div className="db-empty">{list.length ? 'No matching activity.' : 'No activity yet — as your team works, it shows up here.'}</div>
      )}
    </section>
  );
}

// ── Decision-ready initiatives ──
function DecisionReady({ items, loading, onOpen, onAll }) {
  const list = items || [];
  return (
    <section className="db-card db-card--pad">
      <div className="db-panel-head"><h3 className="db-card-title">Decision-ready initiatives</h3></div>
      {loading ? (
        <div className="db-plist">{[...Array(3)].map((_, i) => <div key={i} className="db-prow-skel" />)}</div>
      ) : list.length ? (
        <div className="db-plist">
          {list.map((it) => (
            <button className="db-prow" key={it.id} onClick={() => (onOpen ? onOpen(it.id) : null)} type="button">
              <span className="db-prow-name">{it.name || 'Untitled initiative'}</span>
              <span className={`db-conf${it.confidence_pct >= 70 ? ' db-conf--hi' : ''}`}>{(it.confidence_pct / 100).toFixed(2)}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="db-empty db-empty--sm">No decision-ready initiatives yet.</div>
      )}
    </section>
  );
}

// ── Source sync health ──
function Sources({ items, loading, onAll }) {
  const list = items || [];
  const LABEL = { healthy: 'healthy', syncing: 'syncing', error: 'error', idle: 'idle' };
  const DOT = { healthy: 'success', syncing: 'accent', error: 'danger', idle: 'muted' };
  return (
    <section className="db-card db-card--pad">
      <div className="db-panel-head"><h3 className="db-card-title">Source sync health</h3></div>
      {loading ? (
        <div className="db-plist">{[...Array(4)].map((_, i) => <div key={i} className="db-prow-skel" />)}</div>
      ) : list.length ? (
        <div className="db-plist">
          {list.map((s) => (
            <div className="db-srow" key={s.slug}>
              <span className="db-src-l"><BrandLogo slug={s.slug} />{s.name}</span>
              <span className="db-src-status"><span className={`db-dot db-dot--${DOT[s.status] || 'muted'}`} />{LABEL[s.status] || s.status}</span>
            </div>
          ))}
        </div>
      ) : (
        <button className="db-empty db-empty--btn" onClick={onAll}>No sources connected — connect one →</button>
      )}
    </section>
  );
}

// ── Where time goes (initiative stage mix) ──
function TimeGoes({ items, loading, onAll }) {
  const list = items || [];
  return (
    <section className="db-card db-card--pad">
      <div className="db-panel-head"><h3 className="db-card-title">Where time goes</h3></div>
      {loading ? (
        <div className="db-tlist">{[...Array(4)].map((_, i) => <div key={i} className="db-trow-skel" />)}</div>
      ) : list.length ? (
        <div className="db-tlist">
          {list.map((t, i) => (
            <div className="db-trow" key={t.label}>
              <div className="db-trow-head">
                <span>{t.label}</span><span className="db-mono">{t.pct}%</span>
              </div>
              <div className="db-track"><span className="db-track-fill" style={{ width: `${t.pct}%`, background: STAGE_COLOR[t.label] || 'var(--accent)' }} /></div>
            </div>
          ))}
        </div>
      ) : (
        <div className="db-empty db-empty--sm">No active initiatives to allocate yet.</div>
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
