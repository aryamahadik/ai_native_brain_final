'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import './integrations.css';
import FieldSelector from './FieldSelector';
import ConnectModal from './ConnectModal';
import {
  getCatalog, getIntegrationDetail, getStreamFields,
  saveStreamSelection, syncIntegration, getSyncStatus,
  connectIntegration, testConnection, disconnectIntegration, purgeIntegrationData,
} from '@/lib/integrationsApi';

const fmt = (n) => (n == null ? '—' : n.toLocaleString());
const initials = (name) => (name || '?').slice(0, 2).toUpperCase();

// real brand logos via Simple Icons CDN (brand SVGs by slug); initials fallback if it 404s/offline.
const SIMPLE_ICON = {
  amplitude: 'amplitude', stripe: 'stripe', github: 'github', gitlab: 'gitlab', notion: 'notion',
  linear: 'linear', sentry: 'sentry', jira: 'jira', confluence: 'confluence', zendesk: 'zendesk',
  posthog: 'posthog', mixpanel: 'mixpanel', datadog: 'datadog', slack: 'slack', figma: 'figma',
  intercom: 'intercom', gdrive: 'googledrive', teams: 'microsoftteams',
};
function Logo({ slug, name }) {
  const [bad, setBad] = useState(false);
  const icon = SIMPLE_ICON[slug];
  if (!icon || bad) return <div className="ig-logo">{initials(name)}</div>;
  return (
    <div className="ig-logo ig-logo--brand">
      <img src={`https://cdn.simpleicons.org/${icon}`} alt={`${name} logo`} loading="lazy" onError={() => setBad(true)} />
    </div>
  );
}

function StatusPill({ status }) {
  const label = { active: 'connected', connected: 'connected', configured: 'configured',
    not_connected: 'not connected' }[status] || status || 'not connected';
  return <span className={`ig-pill ig-pill--${status || 'not_connected'}`}>{label}</span>;
}

function Toast({ msg, kind }) {
  if (!msg) return null;
  return <div className={`ig-toast ig-toast--${kind || 'ok'}`}>{msg}</div>;
}

// open something on Enter/Space (keyboard parity with onClick)
function onKey(fn) {
  return (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };
}

// confirm dialog for destructive actions (purge / disconnect)
function ConfirmDialog({ title, body, confirmLabel, danger, busy, onConfirm, onCancel }) {
  return (
    <div className="ig-modal-overlay" onClick={onCancel} role="presentation">
      <div className="ig-modal ig-modal--sm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="ig-modal-head"><div className="ig-modal-title">{title}</div></div>
        <div className="ig-modal-body"><p className="ig-confirm-body">{body}</p>
          <div className="ig-modal-foot">
            <div style={{ flex: 1 }} />
            <button className="ig-btn" onClick={onCancel} disabled={busy}>Cancel</button>
            <button className={`ig-btn ${danger ? 'ig-btn--danger' : 'ig-btn--primary'}`} onClick={onConfirm} disabled={busy}>
              {busy ? 'Working…' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// curated category order (premium connector pages group, not just list); unknowns fall to the end alpha.
const CAT_ORDER = ['Analytics', 'Dev', 'Issue Tracking', 'Observability', 'Payments',
  'Support', 'Communication', 'Docs & Knowledge', 'Design'];
const catRank = (c) => { const i = CAT_ORDER.indexOf(c || ''); return i === -1 ? 99 : i; };
const isConnected = (it) => it.has_credentials || it.status === 'connected';

function SearchIcon() {
  return (<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
    <path d="M21 21l-4.3-4.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>);
}

// one premium connector card — whole card is the click target; the CTA is a visual affordance.
function Card({ it, onOpen }) {
  const conn = isConnected(it);
  return (
    <div className={`ig-card ${conn ? 'ig-card--on' : ''}`} onClick={() => onOpen(it.slug)}
         role="button" tabIndex={0} onKeyDown={onKey(() => onOpen(it.slug))}
         aria-label={`${conn ? 'Manage' : 'Connect'} ${it.name}`}>
      <div className="ig-card-top">
        <Logo slug={it.slug} name={it.name} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="ig-card-name">{it.name}</div>
          <div className="ig-card-cat">{it.category || it.dlt_source}</div>
        </div>
        <span className={`ig-dot ig-dot--${conn ? 'on' : 'off'}`} title={conn ? 'Connected' : 'Not connected'} />
      </div>
      <div className="ig-card-desc">{it.description || `${it.stream_count} streams available.`}</div>
      <div className="ig-card-foot">
        <div className="ig-card-meta">
          <span>{it.stream_count} streams</span>
          <span className="ig-card-dotsep">·</span>
          <span>{fmt(it.raw_count)} records</span>
        </div>
        <span className={`ig-card-cta ${conn ? 'ig-card-cta--manage' : ''}`}>
          {conn ? 'Manage' : 'Connect'}
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
      </div>
    </div>
  );
}

// ── catalog: premium connector page (search · status filter · category sections) ──
function Catalog({ items, onOpen, stats }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');   // all | connected | available

  const q = query.trim().toLowerCase();
  const matches = (it) => !q
    || (it.name || '').toLowerCase().includes(q)
    || (it.slug || '').toLowerCase().includes(q)
    || (it.category || '').toLowerCase().includes(q)
    || (it.description || '').toLowerCase().includes(q);
  const passFilter = (it) => filter === 'all' || (filter === 'connected' ? isConnected(it) : !isConnected(it));

  const shown = items.filter((it) => matches(it) && passFilter(it));

  // group by category, ordered; within a group connected-first then by record count
  const groups = [];
  const byCat = {};
  shown.forEach((it) => { const c = it.category || 'Other'; (byCat[c] ||= []).push(it); });
  Object.keys(byCat)
    .sort((a, b) => catRank(a) - catRank(b) || a.localeCompare(b))
    .forEach((c) => {
      const rows = byCat[c].sort((a, b) =>
        (isConnected(b) - isConnected(a)) || (b.raw_count || 0) - (a.raw_count || 0) || a.name.localeCompare(b.name));
      groups.push([c, rows]);
    });

  const chips = [
    { id: 'all', label: 'All', n: items.length },
    { id: 'connected', label: 'Connected', n: stats.connected },
    { id: 'available', label: 'Available', n: items.length - stats.connected },
  ];

  return (
    <>
      <div className="ig-hero">
        <div>
          <h1>Integrations</h1>
          <p>Connect your tools, choose exactly which streams and fields to ingest, and sync into the company brain. Every field shown is discovered from real data or your API schema — nothing invented.</p>
        </div>
        <div className="ig-hero-stats">
          <div className="ig-stat"><div className="ig-stat-v">{stats.connected}<span className="ig-stat-of"> / {stats.total}</span></div><div className="ig-stat-l">Connected</div></div>
          <div className="ig-stat"><div className="ig-stat-v">{fmt(stats.records)}</div><div className="ig-stat-l">Records</div></div>
          <div className="ig-stat"><div className="ig-stat-v">{stats.streams}</div><div className="ig-stat-l">Streams</div></div>
        </div>
      </div>

      <div className="ig-toolbar">
        <div className="ig-search-wrap">
          <span className="ig-search-ico"><SearchIcon /></span>
          <input className="ig-search-in" placeholder="Search integrations…" value={query}
                 onChange={(e) => setQuery(e.target.value)} aria-label="Search integrations" />
          {query && <button className="ig-search-clear" onClick={() => setQuery('')} aria-label="Clear search">×</button>}
        </div>
        <div className="ig-chips">
          {chips.map((c) => (
            <button key={c.id} className={`ig-chip ${filter === c.id ? 'ig-chip--on' : ''}`}
                    onClick={() => setFilter(c.id)} aria-pressed={filter === c.id}>
              {c.label}<span className="ig-chip-n">{c.n}</span>
            </button>
          ))}
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="ig-empty">No integrations match “{query}”.</div>
      ) : (
        groups.map(([cat, rows]) => (
          <section className="ig-catsec" key={cat}>
            <div className="ig-cathead">
              <span className="ig-cathead-name">{cat}</span>
              <span className="ig-cathead-n">{rows.length}</span>
            </div>
            <div className="ig-grid">
              {rows.map((it) => <Card key={it.slug} it={it} onOpen={onOpen} />)}
            </div>
          </section>
        ))
      )}
    </>
  );
}

// ── detail (streams + field selector + sync) ────────────────────────────────
function Detail({ slug, onBack, toast }) {
  const [detail, setDetail] = useState(null);
  const [active, setActive] = useState(null);          // active stream name
  const [schema, setSchema] = useState(null);
  const [loadingFields, setLoadingFields] = useState(false);
  const [sel, setSel] = useState({});                  // stream -> {enabled, selected_fields}
  const [syncing, setSyncing] = useState(false);
  const [interval, setIntervalVal] = useState('off');
  const [saved, setSaved] = useState('');
  const saveTimer = useRef(null);
  // connection-lifecycle state
  const [showConnect, setShowConnect] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [busyAction, setBusyAction] = useState(false);   // purge / disconnect in flight
  const [confirm, setConfirm] = useState(null);          // {kind:'purge'|'disconnect'}

  const applyDetail = useCallback((d) => {
    setDetail(d);
    const s0 = {};
    (d.streams || []).forEach((st) => { s0[st.stream] = st.selection || { enabled: st.default_selected, selected_fields: null }; });
    setSel(s0);
    setActive((prev) => prev || ((d.streams || []).find((s) => s.total_records > 0) || d.streams?.[0])?.stream || null);
  }, []);

  const reload = useCallback(() => getIntegrationDetail(slug).then(applyDetail).catch(() => {}), [slug, applyDetail]);

  useEffect(() => {
    let live = true;
    getIntegrationDetail(slug).then((d) => { if (live) applyDetail(d); });
    return () => { live = false; };
  }, [slug, applyDetail]);

  useEffect(() => {
    if (!active) return;
    let live = true;
    setLoadingFields(true);
    getStreamFields(slug, active).then((s) => { if (live) { setSchema(s); setLoadingFields(false); } })
      .catch(() => { if (live) setLoadingFields(false); });
    return () => { live = false; };
  }, [slug, active]);

  const persist = useCallback((stream, next) => {
    clearTimeout(saveTimer.current);
    setSaved('saving');
    saveTimer.current = setTimeout(() => {
      saveStreamSelection(slug, stream, {
        enabled: next.enabled, selected_fields: next.selected_fields, sync_mode: next.sync_mode,
      }).then(() => { setSaved('saved'); setTimeout(() => setSaved(''), 1800); })
        .catch(() => setSaved(''));
    }, 400);
  }, [slug]);

  const setStream = useCallback((stream, patch) => {
    setSel((prev) => {
      const next = { ...prev[stream], ...patch };
      persist(stream, next);
      return { ...prev, [stream]: next };
    });
  }, [persist]);

  const onFieldChange = useCallback((paths) => {
    if (!active) return;
    setStream(active, { selected_fields: paths });
  }, [active, setStream]);

  const doSync = useCallback(async () => {
    setSyncing(true);
    try {
      const r = await syncIntegration(slug, { dry_run: false });
      const src = (r.per_stream || []).map((p) => p.source).find(Boolean);
      toast(`Synced ${fmt(r.records_total)} records across ${r.streams_synced} streams${src ? ` · ${src}` : ''}`, 'ok');
      await reload();
    } catch { toast('Sync failed — check the connection', 'err'); }
    setSyncing(false);
  }, [slug, toast, reload]);

  const doConnect = useCallback(async (credentials) => {
    setConnecting(true);
    try {
      await connectIntegration(slug, credentials);
      setShowConnect(false);
      toast('Connected ✓ — now test or sync', 'ok');
      await reload();
    } catch { toast('Connect failed', 'err'); }
    setConnecting(false);
  }, [slug, toast, reload]);

  const doTest = useCallback(async () => {
    setTesting(true);
    try {
      const r = await testConnection(slug);
      toast(r.live ? `Live ✓ — ${r.message || 'connection ok'}` : (r.message || 'Connection not live'), r.live ? 'ok' : 'err');
      await reload();
    } catch { toast('Test failed', 'err'); }
    setTesting(false);
  }, [slug, toast, reload]);

  const doDisconnect = useCallback(async () => {
    setBusyAction(true);
    try {
      await disconnectIntegration(slug);
      setConfirm(null);
      toast('Disconnected', 'ok');
      await reload();
    } catch { toast('Disconnect failed', 'err'); }
    setBusyAction(false);
  }, [slug, toast, reload]);

  const doPurge = useCallback(async () => {
    setBusyAction(true);
    try {
      const r = await purgeIntegrationData(slug);
      setConfirm(null);
      toast(r.ok ? `Purged ${fmt(r.total_deleted ?? 0)} records — connection kept` : (r.error || 'Purge failed'), r.ok ? 'ok' : 'err');
      await reload();
    } catch { toast('Purge failed', 'err'); }
    setBusyAction(false);
  }, [slug, toast, reload]);

  if (!detail) return <div className="ig-detail"><div className="ig-skel" style={{ height: 300 }} /><div className="ig-skel" style={{ height: 480 }} /></div>;

  const enabledCount = Object.values(sel).filter((s) => s?.enabled).length;
  const activeStream = detail.streams.find((s) => s.stream === active);
  const cinfo = detail.connection || {};
  // status is REAL: connected only when credentials exist; otherwise the saved-but-not-connected
  // "configured", else "not connected". Backup record counts no longer fake a connection.
  const isConnected = !!cinfo.has_credentials || cinfo.status === 'connected';
  const status = isConnected ? 'connected' : (cinfo.status || 'not_connected');

  return (
    <>
      <button className="ig-back" onClick={onBack}>← All integrations</button>
      <div className="ig-detail">
        <aside className="ig-sidebar">
          <div className="ig-panel">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              <Logo slug={detail.slug} name={detail.name} />
              <div>
                <div style={{ fontSize: 17, fontWeight: 660 }}>{detail.name}</div>
                <StatusPill status={status} />
              </div>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--ig-muted)', lineHeight: 1.5, margin: '0 0 12px' }}>{detail.description}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12 }}>
              <Row k="Auth" v={detail.auth_type} />
              <Row k="Source" v={detail.dlt_source} />
              <Row k="Streams" v={`${enabledCount}/${detail.streams.length} enabled`} />
              {cinfo.last_test_status && <Row k="Last test" v={cinfo.last_test_status === 'live' ? 'live ✓' : 'failed'} />}
              <Row k="Setup" v={<button type="button" className="ig-linkbtn" style={{ padding: 0, fontSize: 12 }} onClick={() => setShowConnect(true)}>Setup guide ↗</button>} />
            </div>
            <div className="ig-conn-actions">
              {!isConnected ? (
                <button className="ig-btn ig-btn--primary" onClick={() => setShowConnect(true)} style={{ flex: 1, justifyContent: 'center' }}>Connect</button>
              ) : (
                <>
                  <button className="ig-btn" onClick={() => setShowConnect(true)} disabled={connecting}>{cinfo.has_credentials ? 'Edit creds' : 'Add creds'}</button>
                  <button className="ig-btn" onClick={doTest} disabled={testing || !cinfo.has_credentials}>{testing ? 'Testing…' : 'Test'}</button>
                  <button className="ig-btn ig-btn--ghost" onClick={() => setConfirm({ kind: 'disconnect' })} disabled={busyAction}>Disconnect</button>
                </>
              )}
            </div>
          </div>

          <div className="ig-panel">
            <h3>Streams</h3>
            <div className="ig-streams">
              {detail.streams.map((st) => {
                const s = sel[st.stream] || {};
                const selFields = s.selected_fields;
                return (
                  <div key={st.stream} className={`ig-stream-row ${active === st.stream ? 'active' : ''}`}
                       onClick={() => setActive(st.stream)} role="button" tabIndex={0}
                       onKeyDown={onKey(() => setActive(st.stream))} aria-label={`Configure ${st.display_name || st.stream} stream`}>
                    <button className={`ig-toggle ${s.enabled ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); setStream(st.stream, { enabled: !s.enabled }); }} aria-label={`${s.enabled ? 'Disable' : 'Enable'} ${st.stream}`} aria-pressed={!!s.enabled} />
                    <div className="ig-stream-info">
                      <div className="ig-stream-name">{st.display_name || st.stream}</div>
                      <div className="ig-stream-sub">{st.total_records ? `${fmt(st.total_records)} records · ${st.curated_field_count} fields` : `${st.curated_field_count} fields · not synced`}</div>
                    </div>
                    {s.enabled && <span className="ig-stream-sel">{selFields == null ? 'all' : selFields.length}</span>}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="ig-panel">
            <h3>Sync</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button className="ig-btn ig-btn--primary" onClick={doSync} disabled={syncing} style={{ justifyContent: 'center' }}>
                {syncing ? 'Syncing…' : `Sync ${enabledCount} streams`}
              </button>
              <select className="ig-select" value={interval} onChange={(e) => setIntervalVal(e.target.value)}>
                <option value="off">Auto-sync: Off</option>
                <option value="15m">Every 15 minutes</option>
                <option value="1h">Every hour</option>
                <option value="6h">Every 6 hours</option>
                <option value="24h">Daily</option>
              </select>
              <button className="ig-btn ig-btn--danger" onClick={() => setConfirm({ kind: 'purge' })} disabled={busyAction} style={{ justifyContent: 'center' }}>
                {busyAction && confirm == null ? 'Purging…' : 'Purge data'}
              </button>
              <div className="ig-hint">Purge deletes this integration’s synced data from the brain but keeps the connection — re-sync to pull fresh data.</div>
            </div>
          </div>
        </aside>

        <section className="ig-fieldpanel">
          {loadingFields || !schema
            ? <div style={{ padding: 24 }}><div className="ig-skel" style={{ height: 40, marginBottom: 10 }} />{[...Array(8)].map((_, i) => <div key={i} className="ig-skel" style={{ height: 32, marginBottom: 6 }} />)}</div>
            : <FieldSelector schema={{ ...schema, display_name: activeStream?.display_name }}
                             value={sel[active]?.selected_fields} onChange={onFieldChange} />}
          <div className="ig-syncbar">
            <div className="ig-syncbar-info">
              <b>{activeStream?.display_name || active}</b> · {sel[active]?.enabled ? 'enabled' : 'disabled'} ·{' '}
              {sel[active]?.selected_fields == null ? 'all fields' : `${sel[active].selected_fields.length} fields`}
              {saved && <span className={`ig-saved ${saved === 'saved' ? 'show' : ''}`} style={{ marginLeft: 10 }}>{saved === 'saving' ? 'Saving…' : '✓ Saved'}</span>}
            </div>
            <button className="ig-btn ig-btn--primary" onClick={doSync} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</button>
          </div>
        </section>
      </div>

      {showConnect && (
        <ConnectModal
          name={detail.name} slug={slug} authType={detail.auth_type}
          authFields={detail.auth_fields} docsUrl={detail.docs_url}
          busy={connecting} onSubmit={doConnect} onClose={() => setShowConnect(false)}
        />
      )}
      {confirm?.kind === 'disconnect' && (
        <ConfirmDialog
          title={`Disconnect ${detail.name}?`}
          body="This removes the connection and its stream selections. Synced data is not deleted — use Purge for that."
          confirmLabel="Disconnect" busy={busyAction}
          onConfirm={doDisconnect} onCancel={() => setConfirm(null)}
        />
      )}
      {confirm?.kind === 'purge' && (
        <ConfirmDialog
          title={`Purge ${detail.name} data?`}
          body="Deletes all of this integration’s synced records and knowledge-graph data. The connection (and credentials) stays — you can re-sync to pull fresh data."
          confirmLabel="Purge data" danger busy={busyAction}
          onConfirm={doPurge} onCancel={() => setConfirm(null)}
        />
      )}
    </>
  );
}

function Row({ k, v }) {
  return <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
    <span style={{ color: 'var(--ig-faint)' }}>{k}</span><span style={{ fontWeight: 540, textTransform: 'capitalize' }}>{v}</span>
  </div>;
}

// ── root ────────────────────────────────────────────────────────────────────
export default function IntegrationConnect() {
  const [catalog, setCatalog] = useState(null);
  const [openSlug, setOpenSlug] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const [toastKind, setToastKind] = useState('ok');
  const toast = useCallback((m, kind = 'ok') => { setToastMsg(m); setToastKind(kind); setTimeout(() => setToastMsg(''), 2600); }, []);

  useEffect(() => { getCatalog().then(setCatalog).catch(() => setCatalog({ integrations: [] })); }, []);

  const stats = catalog ? {
    // REAL connected = the integration has credentials (status 'connected'), not just seed data
    connected: catalog.integrations.filter((i) => i.has_credentials || i.status === 'connected').length,
    records: catalog.integrations.reduce((a, i) => a + (i.raw_count || 0), 0),
    streams: catalog.integrations.reduce((a, i) => a + (i.stream_count || 0), 0),
    total: catalog.integrations.length,
  } : { connected: 0, records: 0, streams: 0, total: 0 };

  return (
    <div className="ig-root">
      {!catalog ? (
        <div className="ig-grid">{[...Array(8)].map((_, i) => <div key={i} className="ig-skel" style={{ height: 132 }} />)}</div>
      ) : openSlug ? (
        <Detail slug={openSlug} onBack={() => { setOpenSlug(null); getCatalog().then(setCatalog); }} toast={toast} />
      ) : (
        <Catalog items={catalog.integrations} onOpen={setOpenSlug} stats={stats} />
      )}
      <Toast msg={toastMsg} kind={toastKind} />
    </div>
  );
}
