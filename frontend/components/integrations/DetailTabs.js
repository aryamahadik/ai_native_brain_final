'use client';
// ETL detail tabs — Events · Logs · Webhooks · Permissions · Settings.
// Airbyte/n8n-grade, grounded in real backend data. Built on the app's OWN design language
// (.block/.block__head/.eyebrow/.kpis/.tk-prop/.detail-grid/.drail + the shared `.tbl .tbl--card`
// table, the same one the Activity log uses) so the tabs align with Overview / Field-mapping.
import { Fragment, useState, useEffect, useCallback, useRef } from 'react';
import { Button, Chip, Icon, Spinner, Skeleton, Select, Switch, Input, StatusPill, EmptyState } from '@/components/atmos-ui';
import UserAvatar from '@/components/UserAvatar';
import {
  getIntegrationEvents, saveIntegrationSettings, getIntegrationPermissions,
  getIntegrationWebhook, configIntegrationWebhook, testIntegrationWebhook, saveStreamSelection,
  setIntegrationVisibility,
} from '@/lib/integrationsApi';

// ── formatters ──────────────────────────────────────────────────────────────
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString());
const parseTs = (s) => { const t = s ? new Date(s).getTime() : NaN; return Number.isNaN(t) ? null : t; };
function dt(s) { const t = parseTs(s); return t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'; }
function ago(s) {
  const t = parseTs(s); if (!t) return '—';
  const m = Math.round(Math.max(0, Date.now() - t) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
function dur(a, b) {
  const s = parseTs(a), e = parseTs(b); if (!s || !e || e < s) return '—';
  const ms = e - s; if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000; return sec < 60 ? `${sec.toFixed(1)}s` : `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
}
const titleCase = (s) => (s || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
function statusTone(s) { s = (s || '').toLowerCase(); return (s.includes('fail') || s.includes('error') || s === 'rejected') ? 'off' : s === 'running' ? 'default' : 'ok'; }
function copy(text, toast) { try { navigator.clipboard.writeText(text); toast && toast('Copied', 'ok'); } catch { toast && toast('Copy failed', 'err'); } }

// label-left / value-right fact row (matches the Overview .tk-prop)
function Fact({ k, v, mono, children }) {
  return (
    <div className="tk-prop">
      <span className="tk-prop__k">{k}</span>
      <span className="tk-prop__v">{children ?? <span className={mono ? 'mono' : undefined}>{v ?? '—'}</span>}</span>
    </div>
  );
}
// section header (eyebrow) — optional trailing actions
function Head({ label, children }) {
  return <div className="block__head" style={{ justifyContent: 'space-between' }}><div className="eyebrow">{label}</div>{children}</div>;
}

// The three connection actions (Sync now · Test sync · Pause) — rendered as a fragment so the
// enclosing `.ig-actions` provides the shared toolbar styling. Used in the Overview header AND every
// ETL tab's upper toolbar so the actions look and behave identically everywhere.
// They are deliberately NOT accent-filled: a solid accent surface here read as a loud coloured slab
// in the middle of a data toolbar. `ig-act--go` gives Sync-now a neutral raised weight instead, and
// `ig-act--on` is the neutral counterpart of `btn--on` for the toggles (see integrations.css).
export function IgActions({ syncing, onSync, testing, onTest, hasCreds, paused, onTogglePause }) {
  return (
    <>
      <Button size="sm" className="ig-act--go" icon={syncing ? <Spinner size={14} /> : 'play'} onClick={onSync} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</Button>
      <Button size="sm" icon="activity" onClick={onTest} disabled={testing || !hasCreds}>{testing ? 'Testing…' : 'Test sync'}</Button>
      <Button size="sm" className={paused ? 'ig-act--on' : undefined} icon="clock" onClick={onTogglePause}>{paused ? 'Resume' : 'Pause'}</Button>
    </>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
//  EVENTS — the ingested-records feed
// ═══════════════════════════════════════════════════════════════════════════════
export function EventsTab({ slug, actions }) {
  const [data, setData] = useState(null);
  const [stream, setStream] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);
  const [auto, setAuto] = useState(false);
  const timer = useRef(null);
  const searchT = useRef(null);

  const load = useCallback(() => {
    setLoading(true);
    getIntegrationEvents(slug, { stream, search, page, pageSize: 40 })
      .then(setData).catch(() => setData({ events: [], total: 0, streams: [] })).finally(() => setLoading(false));
  }, [slug, stream, search, page]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!auto) { if (timer.current) clearInterval(timer.current); return; }
    timer.current = setInterval(load, 5000);
    return () => timer.current && clearInterval(timer.current);
  }, [auto, load]);

  const events = data?.events || [];
  const streams = data?.streams || [];
  const totalPages = data?.total_pages || 1;

  return (
    <div className="dbody ig-dbody"><div className="ig-tab">
      <div className="ig-panel">
        <div className="ig-panel__bar">
          <div className="ig-panel__title">
            <div className="eyebrow">EVENT STREAM</div>
            <div className="faint" style={{ fontSize: 'var(--t-sm)' }}>{fmt(data?.total)} records ingested from this source</div>
          </div>
          {actions && <div className="ig-actions"><IgActions {...actions} /></div>}
        </div>
        <div className="row gap2" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
          <Input placeholder="Search id…" defaultValue={search} style={{ flex: 1, minWidth: 160 }}
            onChange={(e) => { const v = e.target.value; if (searchT.current) clearTimeout(searchT.current); searchT.current = setTimeout(() => { setSearch(v); setPage(1); }, 300); }} />
          <Select sm width={158} value={stream} onChange={(v) => { setStream(v); setPage(1); }}
            options={[{ value: '', label: 'All streams' }, ...streams.map((s) => ({ value: s.stream, label: `${titleCase(s.stream)} · ${s.count}` }))]} />
          <Button size="sm" className={auto ? 'ig-act--on' : undefined} icon="bolt" onClick={() => setAuto((a) => !a)} title="Auto-refresh 5s">Live</Button>
          <Button size="sm" icon={loading ? <Spinner size={13} /> : 'refresh'} onClick={load} disabled={loading} />
        </div>

        {loading && !data ? (
          <div className="col gap1">{[...Array(7)].map((_, i) => <Skeleton key={i} height={42} />)}</div>
        ) : !events.length ? (
          <EmptyState icon="activity" title="No events yet">
            <p className="faint" style={{ maxWidth: 380, margin: '6px auto 0', fontSize: 'var(--t-sm)' }}>Nothing ingested for this filter. Sync the integration or send a webhook and events land here.</p>
          </EmptyState>
        ) : (
          /* The app's shared table (`.tbl .tbl--card`, same as the Activity log) — flat, hairline
             row dividers, mono uppercase heads. It used to be a bespoke CSS-grid of divs with a
             filled header inside its own box, so the two ETL tabs looked like a different product
             from every other table in the app. */
          <table className="tbl tbl--card ig-etl-tbl" aria-label="Ingested records">
            <thead>
              <tr>
                {/* widths include the cell's 12px gutters (`*{box-sizing:border-box}`), so an
                    icon-only column needs ~40px, not ~16px */}
                <th style={{ width: 122 }}>When</th>
                <th style={{ width: 136 }}>Stream</th>
                <th>External ID</th>
                <th style={{ width: 118 }}>Status</th>
                <th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <Fragment key={e.raw_id}>
                  <tr style={{ cursor: 'pointer' }} tabIndex={0}
                    onClick={() => setOpen(open === e.raw_id ? null : e.raw_id)}
                    onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setOpen(open === e.raw_id ? null : e.raw_id); } }}>
                    <td className="faint mono" title={dt(e.fetched_at)}>{ago(e.fetched_at)}</td>
                    <td><Chip mono>{e.stream || '—'}</Chip></td>
                    <td className="mono ellipsis">{e.external_id || '—'}</td>
                    <td><StatusPill tone={e.pipeline_status === 'duplicate' ? 'default' : 'ok'} style={{ fontSize: 'var(--t-2xs)' }}>{e.pipeline_status || 'raw'}</StatusPill></td>
                    <td className="td-right"><Icon name={open === e.raw_id ? 'chevDown' : 'chevRight'} size={13} className="faint" /></td>
                  </tr>
                  {open === e.raw_id && (
                    /* the payload must be a sibling <tr> — a <pre> as a direct <tbody> child is
                       hoisted out of the table by the browser */
                    <tr><td className="ig-tbl__x" colSpan={5}><pre className="ig-tbl__json">{JSON.stringify(e.payload, null, 2)}</pre></td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}

        {totalPages > 1 && (
          <div className="row between" style={{ marginTop: 14, alignItems: 'center' }}>
            <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>Page {page} of {totalPages} · {fmt(data?.total)} events</span>
            <div className="row gap1">
              <Button size="sm" icon="chevLeft" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} />
              <Button size="sm" icon="chevRight" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} />
            </div>
          </div>
        )}
      </div>
    </div></div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
//  LOGS — sync-run history
// ═══════════════════════════════════════════════════════════════════════════════
export function LogsTab({ runs, actions }) {
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState(null);
  const all = runs || [];
  const list = all.filter((r) => filter === 'all' || (filter === 'live' && !r.dry_run) || (filter === 'errors' && (r.error_count || 0) > 0));
  const real = all.filter((r) => !r.dry_run);
  const okRuns = real.filter((r) => (r.error_count || 0) === 0 && r.status !== 'failed');
  const successPct = real.length ? Math.round((okRuns.length / real.length) * 100) : null;
  const totalRecords = real.reduce((a, r) => a + (r.records_total || 0), 0);
  const last = all[0];

  const kpi = (l, v, s) => <div className="kpi"><span className="kpi__l">{l}</span><span className="kpi__v">{v}</span><span className="faint" style={{ fontSize: 'var(--t-micro)' }}>{s}</span></div>;

  return (
    <div className="dbody ig-dbody"><div className="ig-tab">
      <div className="kpis">
        {kpi('Sync runs', fmt(all.length), 'recorded')}
        <div className="kpi"><span className="kpi__l">Success rate</span><span className="kpi__v" style={{ color: 'var(--accent)' }}>{successPct == null ? '—' : `${successPct}%`}</span><span className="faint" style={{ fontSize: 'var(--t-micro)' }}>{okRuns.length}/{real.length} live</span></div>
        {kpi('Records synced', fmt(totalRecords), 'across live runs')}
        {kpi('Last run', last ? ago(last.started_at) : '—', last ? (last.dry_run ? 'dry-run' : 'live') : 'never')}
      </div>

      <div className="ig-panel">
        <div className="ig-panel__bar">
          <div className="ig-panel__title"><div className="eyebrow">SYNC LOG</div></div>
          <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Select sm width={132} value={filter} onChange={setFilter}
              options={[{ value: 'all', label: 'All runs' }, { value: 'live', label: 'Live only' }, { value: 'errors', label: 'With errors' }]} />
            {actions && <div className="ig-actions"><IgActions {...actions} /></div>}
          </div>
        </div>
        {!list.length ? <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>No sync runs yet — hit “Sync now”.</p> : (
          /* The app's shared table (`.tbl .tbl--card`, same as the Activity log). Each run fact owns
             a column — records · duration · errors used to be dot-joined inside one cell, so nothing
             lined up between rows; the numbers are right-aligned + tabular to compare down. */
          <table className="tbl tbl--card ig-etl-tbl" aria-label="Sync runs">
            <thead>
              <tr>
                {/* widths include the cell's 12px gutters (`*{box-sizing:border-box}`) */}
                <th style={{ width: 40 }} />
                <th>Started</th>
                <th style={{ width: 112 }}>Source</th>
                <th className="ig-runs__num" style={{ width: 100 }}>Records</th>
                <th className="ig-runs__num" style={{ width: 104 }}>Duration</th>
                <th className="ig-runs__num" style={{ width: 86 }}>Errors</th>
                <th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const errs = r.error_count || 0;
                const results = Array.isArray(r.stream_results) ? r.stream_results : [];
                const expandable = results.length > 0;
                return (
                  <Fragment key={r.id}>
                    <tr style={expandable ? { cursor: 'pointer' } : undefined}
                      tabIndex={expandable ? 0 : undefined}
                      onClick={() => expandable && setOpen(open === r.id ? null : r.id)}
                      onKeyDown={(e) => { if (expandable && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOpen(open === r.id ? null : r.id); } }}>
                      <td className="ig-run__st">
                        {r.status === 'running' ? <Spinner size={13} />
                          : errs ? <Icon name="x" size={14} style={{ color: 'var(--warning)' }} />
                            : <Icon name="check" size={14} style={{ color: 'var(--success)' }} />}
                      </td>
                      <td>
                        <span className="ig-run__when">
                          <span className="ig-run__date">{dt(r.started_at)}</span>
                          <span className="ig-run__ago">{ago(r.started_at)}</span>
                        </span>
                      </td>
                      <td><Chip mono>{r.dry_run ? 'dry-run' : (r.run_source || 'live')}</Chip></td>
                      <td className="ig-runs__num mono">{fmt(r.records_total)}</td>
                      <td className="ig-runs__num mono faint">{dur(r.started_at, r.finished_at)}</td>
                      <td className={`ig-runs__num mono${errs ? ' ig-run__err' : ' faint'}`}>{errs || '—'}</td>
                      <td className="td-right ig-run__chev">
                        {expandable && <Icon name={open === r.id ? 'chevDown' : 'chevRight'} size={13} />}
                      </td>
                    </tr>
                    {open === r.id && expandable && (
                      <tr><td className="ig-tbl__x" colSpan={7}>
                        <div className="ig-run__body">
                          {results.map((sr, i) => (
                            <div key={i} className="ig-run__s">
                              <Icon name={sr.error ? 'x' : 'check'} size={12} style={{ color: sr.error ? 'var(--danger)' : 'var(--success)' }} />
                              <span className="strong">{titleCase(sr.stream)}</span>
                              <span className="ig-runs__num mono">{fmt(sr.records)}</span>
                              <span className="faint mono">{sr.source || '—'}</span>
                              <span className="faint mono">{sr.selected_fields != null ? (sr.selected_fields === 'all' ? 'all fields' : `${sr.selected_fields} fields`) : '—'}</span>
                              <span className="ig-run__serr faint ellipsis">{sr.error ? String(sr.error).slice(0, 90) : ''}</span>
                            </div>
                          ))}
                        </div>
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div></div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
//  WEBHOOKS — inbound real-time ingestion
// ═══════════════════════════════════════════════════════════════════════════════
export function WebhooksTab({ slug, connected, toast }) {
  const [wh, setWh] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [showSecret, setShowSecret] = useState(false);

  const load = useCallback(() => { setLoading(true); getIntegrationWebhook(slug).then(setWh).catch(() => setWh({ enabled: false })).finally(() => setLoading(false)); }, [slug]);
  useEffect(() => { load(); }, [load]);

  const act = async (action) => {
    setBusy(action);
    try { await configIntegrationWebhook(slug, { action }); toast && toast(action === 'disable' ? 'Webhook disabled' : action === 'rotate' ? 'Secret + URL rotated' : 'Webhook enabled', 'ok'); load(); }
    catch { toast && toast('Could not update webhook', 'err'); } finally { setBusy(''); }
  };
  const sendTest = async () => {
    setBusy('test');
    try { const r = await testIntegrationWebhook(slug); toast && toast(`Test delivered · ${r.ingested} event ingested`, 'ok'); setTimeout(load, 500); }
    catch { toast && toast('Test failed', 'err'); } finally { setBusy(''); }
  };

  if (loading) return <div className="dbody ig-dbody"><div className="ig-tab"><Skeleton height={96} /><Skeleton height={220} /></div></div>;
  if (!connected) return <div className="dbody ig-dbody"><EmptyState icon="bolt" title="Connect first"><p className="faint" style={{ maxWidth: 380, margin: '6px auto 0', fontSize: 'var(--t-sm)' }}>Connect this integration, then generate an inbound webhook for real-time event delivery.</p></EmptyState></div>;

  const stats = wh?.stats || {};
  const deliveries = wh?.deliveries || [];
  const kpi = (l, v, s, accent) => <div className="kpi"><span className="kpi__l">{l}</span><span className="kpi__v" style={accent ? { color: 'var(--accent)' } : undefined}>{v}</span><span className="faint" style={{ fontSize: 'var(--t-micro)' }}>{s}</span></div>;

  return (
    <div className="dbody ig-dbody"><div className="ig-tab">
      {!wh?.enabled ? (
        /* full-width like ENDPOINT / RECENT DELIVERIES — it was the one panel on the tab capped
           to 680px, so it read as a floating box beside empty space. The prose keeps its own
           measure (the pattern used for the Overview description). */
        <div className="ig-panel">
          <Head label="INBOUND WEBHOOK" />
          <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.65, marginBottom: 16, maxWidth: 640 }}>
            Push events into Vernais in real time instead of waiting for the next sync. Enable a webhook to get a
            unique, token-gated URL + a signing secret — point any source (or your own service) at it and every
            POST lands in this integration’s event stream, then flows through the AI Brain.</p>
          <Button variant="accent" icon={busy === 'enable' ? <Spinner size={14} /> : 'bolt'} onClick={() => act('enable')} disabled={!!busy}>Enable webhook</Button>
        </div>
      ) : (
        <>
          <div className="kpis">
            {kpi('Status', 'Active', 'receiving')}
            {kpi('Deliveries', fmt(stats.total), `${fmt(stats.delivered)} ok · ${fmt(stats.rejected)} rejected`, true)}
            {kpi('Events ingested', fmt(stats.records), 'via webhook')}
            {kpi('Target stream', wh.stream, 'events land here')}
          </div>

          <div className="ig-panel">
            <Head label="ENDPOINT"><Switch checked={wh.enabled} onChange={() => act('disable')} disabled={!!busy} /></Head>
            <div className="ig-sfield">
              <span className="ig-sfield__l">Webhook URL</span>
              <div className="ig-sfield__row"><code className="ig-code">{wh.url}</code><Button size="sm" icon="copy" onClick={() => copy(wh.url, toast)} /></div>
            </div>
            <div className="ig-sfield">
              <span className="ig-sfield__l">Signing secret</span>
              <div className="ig-sfield__row"><code className="ig-code">{showSecret ? wh.secret : '•'.repeat(28)}</code>
                <Button size="sm" icon="eye" onClick={() => setShowSecret((s) => !s)} /><Button size="sm" icon="copy" onClick={() => copy(wh.secret, toast)} /></div>
            </div>
            <div className="ig-sfield">
              <span className="ig-sfield__l">Signature header</span>
              <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>X-Atmos-Signature: sha256=HMAC_SHA256(secret, body)</span>
            </div>
            <div className="row gap2" style={{ marginTop: 16, flexWrap: 'wrap' }}>
              <Button size="sm" variant="accent" icon={busy === 'test' ? <Spinner size={13} /> : 'bolt'} onClick={sendTest} disabled={!!busy}>Send test event</Button>
              <Button size="sm" icon={busy === 'rotate' ? <Spinner size={13} /> : 'refresh'} onClick={() => act('rotate')} disabled={!!busy}>Rotate secret</Button>
            </div>
          </div>

          <div className="ig-panel">
            <Head label="RECENT DELIVERIES" />
            {!deliveries.length ? <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>No deliveries yet — click “Send test event” to try it.</p> : (
              /* same shared `.tbl` treatment as Events / Sync log */
              <table className="tbl tbl--card ig-etl-tbl" aria-label="Webhook deliveries">
                <thead>
                  <tr><th style={{ width: 40 }} /><th style={{ width: 172 }}>When</th><th style={{ width: 118 }}>Status</th><th>Detail</th></tr>
                </thead>
                <tbody>
                  {deliveries.map((d, i) => (
                    <tr key={i}>
                      <td><Icon name={d.status === 'delivered' ? 'check' : 'x'} size={13} style={{ color: d.status === 'delivered' ? 'var(--success)' : 'var(--danger)' }} /></td>
                      <td className="strong">{dt(d.received_at)}</td>
                      <td><StatusPill tone={statusTone(d.status)} style={{ fontSize: 'var(--t-2xs)' }}>{d.status}</StatusPill></td>
                      <td className="faint mono ellipsis" style={{ fontSize: 'var(--t-xs)' }}>{fmt(d.records)} events · {fmt(d.bytes)} bytes{d.error ? ` · ${d.error}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div></div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
//  PERMISSIONS — credentials/access + RBAC governance (2-col like Overview)
// ═══════════════════════════════════════════════════════════════════════════════
export function PermissionsTab({ slug, onTest, testing }) {
  const [p, setP] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => { getIntegrationPermissions(slug).then(setP).catch(() => setP({})).finally(() => setLoading(false)); }, [slug]);
  if (loading) return <div className="dbody ig-dbody"><Skeleton height={220} style={{ marginBottom: 16 }} /><Skeleton height={180} /></div>;

  const fields = p?.auth_fields || [];
  const setKeys = p?.credential_keys || {};
  const members = p?.governance?.members || [];
  const testTone = p?.last_test_status === 'live' ? 'ok' : p?.last_test_status ? 'off' : 'default';

  return (
    <div className="dbody ig-dbody">
      <div className="detail-grid">
        <div className="col ig-pagecard" style={{ gap: 0, minWidth: 0 }}>
          <div className="block">
            <Head label="CREDENTIALS & ACCESS">
              {onTest && <Button size="sm" icon={testing ? <Spinner size={13} /> : 'activity'} onClick={onTest} disabled={testing || !p?.has_credentials}>{testing ? 'Testing…' : 'Test'}</Button>}
            </Head>
            <div className="tk-props">
              <Fact k="Auth method" v={titleCase(p?.auth_type) || '—'} />
              <Fact k="Status">{p?.has_credentials
                ? <StatusPill tone="ok" style={{ fontSize: 'var(--t-2xs)' }}>Installed</StatusPill>
                : <StatusPill tone="off" style={{ fontSize: 'var(--t-2xs)' }}>Not connected</StatusPill>}</Fact>
              <Fact k="Last test">
                <span className="row gap2" style={{ alignItems: 'center' }}>
                  <StatusPill tone={testTone} style={{ fontSize: 'var(--t-2xs)' }}>{p?.last_test_status === 'live' ? 'Live' : p?.last_test_status ? 'Failed' : 'Never'}</StatusPill>
                  {p?.last_test_at && <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{ago(p.last_test_at)}</span>}
                </span>
              </Fact>
            </div>
          </div>
          <div className="block">
            <Head label="REQUIRED CREDENTIALS" />
            <div className="tk-props">
              {fields.length ? fields.map((f) => (
                <Fact key={f.key} k={f.label || f.key}>
                  {setKeys[f.key] ? <><span className="mono">{setKeys[f.key]}</span><Chip mono>set</Chip></> : <span className="faint">not set</span>}
                  {f.secret && <Chip mono>secret</Chip>}
                </Fact>
              )) : <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>No credential fields declared for this source.</p>}
            </div>
          </div>
        </div>

        <div className="drail drail--boxed">
          <div className="drail__card">
            <span className="eyebrow">WHO CAN MANAGE</span>
            <p className="faint" style={{ fontSize: 'var(--t-xs)', lineHeight: 1.55, margin: '0 0 8px' }}>{p?.governance?.policy}</p>
            {members.length ? members.map((m) => (
              <div key={m.user_id} className="ig-mem">
                <UserAvatar
                  user={{ id: m.user_id, name: m.name, email: m.email, avatar: m.avatar }}
                  size={24}
                  showStatus
                  title={m.name || m.email || 'Member'}
                />
                <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                  <span className="strong ellipsis" style={{ fontSize: 'var(--t-sm)' }}>{m.name}</span>
                  <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{titleCase(m.role)}</span>
                </span>
                {m.can_manage ? <Chip mono className="au-chip">Manage</Chip> : <Chip mono>View</Chip>}
              </div>
            )) : <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>Just you.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
//  SETTINGS — persisted config (narrow column) + danger zone
// ═══════════════════════════════════════════════════════════════════════════════
export function SettingsTab({ slug, detail, streams, onSaved, onDisconnect, onPurge, toast }) {
  const conn = detail?.connection || {};
  const base = conn.name || detail?.name || slug;
  const [name, setName] = useState(base);
  const [interval, setInterval] = useState(conn.auto_sync_interval || 'off');
  const [paused, setPaused] = useState(!!conn.paused);
  const [saving, setSaving] = useState(false);
  const [modes, setModes] = useState(() => Object.fromEntries((streams || []).map((s) => [s.stream, s.selection?.sync_mode || s.default_sync_mode || 'full_refresh'])));
  const dirty = name !== base || interval !== (conn.auto_sync_interval || 'off') || paused !== !!conn.paused;
  // per-account privacy toggle — restrict this integration to the owner account only
  const [ownerOnly, setOwnerOnly] = useState(!!conn.owner_only);
  const [visBusy, setVisBusy] = useState(false);
  const toggleVisibility = async () => {
    const next = !ownerOnly;
    setVisBusy(true);
    try {
      await setIntegrationVisibility(slug, next);
      setOwnerOnly(next);
      toast && toast(next ? 'Restricted to your account' : 'Shared across the workspace', 'ok');
      onSaved && onSaved();
    } catch { toast && toast('Could not update visibility', 'err'); }
    finally { setVisBusy(false); }
  };

  const save = async () => {
    setSaving(true);
    try { await saveIntegrationSettings(slug, { name: name.trim(), auto_sync_interval: interval, paused }); toast && toast('Settings saved', 'ok'); onSaved && onSaved(); }
    catch { toast && toast('Could not save settings', 'err'); } finally { setSaving(false); }
  };
  const setStreamMode = async (stream, mode) => {
    setModes((m) => ({ ...m, [stream]: mode }));
    const st = (streams || []).find((s) => s.stream === stream);
    try { await saveStreamSelection(slug, stream, { enabled: st?.selection?.enabled ?? true, selected_fields: st?.selection?.selected_fields ?? null, sync_mode: mode }); toast && toast(`${titleCase(stream)} → ${mode.replace('_', ' ')}`, 'ok'); }
    catch { toast && toast('Could not update sync mode', 'err'); }
  };

  return (
    /* Centred, like the main Settings page: one measured column on a page card with vacant space
       either side, instead of a narrow strip pinned to the left edge of a full-width body. */
    <div className="dbody ig-dbody ig-dbody--set"><div className="ig-tab ig-set">
      <div className="ig-set__sec">
        <Head label="CONNECTION" />
        <div className="ig-set__panel">
          <div className="tk-props">
            <Fact k="Display name"><Input value={name} onChange={(e) => setName(e.target.value)} style={{ maxWidth: 260 }} /></Fact>
            <Fact k="Integration" v={slug} mono />
            <Fact k="Connection id" v={conn.id || '—'} mono />
          </div>
        </div>
      </div>

      <div className="ig-set__sec">
        <Head label="SYNC SCHEDULE" />
        <div className="ig-set__panel">
          <div className="tk-props">
            <Fact k="Auto-sync">
              <Select sm width={168} value={interval} onChange={setInterval}
                options={[{ value: 'off', label: 'Manual only' }, { value: '15m', label: 'Every 15 min' }, { value: '1h', label: 'Every hour' }, { value: '6h', label: 'Every 6 hours' }, { value: '24h', label: 'Daily' }]} />
            </Fact>
            <Fact k="Paused">
              <span className="row gap2" style={{ alignItems: 'center' }}><Switch checked={paused} onChange={() => setPaused((v) => !v)} />
                <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>{paused ? 'Paused' : 'Runs on schedule'}</span></span>
            </Fact>
          </div>
        </div>
        <div className="ig-set__save">
          <Button variant="accent" size="sm" icon={saving ? <Spinner size={13} /> : 'check'} onClick={save} disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </div>

      {conn.is_owner && (
        <div className="ig-set__sec">
          <Head label="ACCESS" />
          <div className="ig-set__panel">
            <div className="tk-props">
              <Fact k="Private to my account">
                <span className="row gap2" style={{ alignItems: 'center' }}>
                  <Switch checked={ownerOnly} onChange={toggleVisibility} disabled={visBusy} />
                  <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>
                    {ownerOnly ? 'Only you can see & use this integration' : 'Shared with this workspace'}
                  </span>
                </span>
              </Fact>
            </div>
          </div>
          <span className="ig-set__note">
            When on, this integration is visible only to your account across all your workspaces, and hidden from every other account and workspace.
          </span>
        </div>
      )}

      {!!(streams || []).length && (
        <div className="ig-set__sec">
          <Head label="STREAM SYNC MODE" />
          <div className="ig-set__panel">
            <div className="tk-props">
              {streams.map((s) => (
                <Fact key={s.stream} k={s.display_name || titleCase(s.stream)}>
                  <Select sm width={158} value={modes[s.stream] || 'full_refresh'} onChange={(v) => setStreamMode(s.stream, v)}
                    options={[{ value: 'full_refresh', label: 'Full refresh' }, { value: 'incremental', label: 'Incremental' }]} />
                </Fact>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="ig-set__sec">
        <div className="block__head"><div className="eyebrow" style={{ color: 'var(--danger)' }}>DANGER ZONE</div></div>
        <div className="ig-set__danger">
          <div className="ig-danger-row">
            <div className="col" style={{ gap: 2 }}><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>Disconnect</span>
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Remove the connection + stream selections. Synced data is kept.</span></div>
            <Button size="sm" className="ig-danger" onClick={onDisconnect}>Disconnect</Button>
          </div>
          <div className="ig-danger-row">
            <div className="col" style={{ gap: 2 }}><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>Purge data</span>
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Delete every record this integration ingested (raw, signals, graph). Keeps the connection.</span></div>
            <Button size="sm" variant="ghost" className="ig-danger" onClick={onPurge}>Purge data</Button>
          </div>
        </div>
      </div>
    </div></div>
  );
}
