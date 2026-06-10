'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import './integrations.css';
import FieldSelector from './FieldSelector';
import {
  getCatalog, getIntegrationDetail, getStreamFields,
  saveStreamSelection, syncIntegration, getSyncStatus,
} from '@/lib/integrationsApi';

const fmt = (n) => (n == null ? '—' : n.toLocaleString());
const initials = (name) => (name || '?').slice(0, 2).toUpperCase();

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

// ── catalog grid ────────────────────────────────────────────────────────────
function Catalog({ items, onOpen, stats }) {
  return (
    <>
      <div className="ig-hero">
        <div>
          <h1>Integrations</h1>
          <p>Connect your tools, choose exactly which streams and fields to ingest, and sync into the company brain. Every field shown is discovered from real data or your API schema — nothing invented.</p>
        </div>
        <div className="ig-hero-stats">
          <div className="ig-stat"><div className="ig-stat-v">{stats.connected}</div><div className="ig-stat-l">Connected</div></div>
          <div className="ig-stat"><div className="ig-stat-v">{fmt(stats.records)}</div><div className="ig-stat-l">Records</div></div>
          <div className="ig-stat"><div className="ig-stat-v">{stats.streams}</div><div className="ig-stat-l">Streams</div></div>
        </div>
      </div>
      <div className="ig-grid">
        {items.map((it) => (
          <div className="ig-card" key={it.slug} onClick={() => onOpen(it.slug)}
               role="button" tabIndex={0} onKeyDown={onKey(() => onOpen(it.slug))}
               aria-label={`Configure ${it.name}`}>
            <div className="ig-card-top">
              <div className="ig-logo">{initials(it.name)}</div>
              <div style={{ minWidth: 0 }}>
                <div className="ig-card-name">{it.name}</div>
                <div className="ig-card-cat">{it.category || it.dlt_source}</div>
              </div>
            </div>
            <div className="ig-card-desc">{it.description || `${it.stream_count} streams available.`}</div>
            <div className="ig-card-foot">
              <StatusPill status={it.status} />
              <div className="ig-card-meta"><span>{it.stream_count} streams</span><span>{fmt(it.raw_count)} recs</span></div>
            </div>
          </div>
        ))}
      </div>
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

  useEffect(() => {
    let live = true;
    getIntegrationDetail(slug).then((d) => {
      if (!live) return;
      setDetail(d);
      const s0 = {};
      (d.streams || []).forEach((st) => { s0[st.stream] = st.selection || { enabled: st.default_selected, selected_fields: null }; });
      setSel(s0);
      const first = (d.streams || []).find((s) => s.total_records > 0) || d.streams?.[0];
      if (first) setActive(first.stream);
    });
    return () => { live = false; };
  }, [slug]);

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
      const r = await syncIntegration(slug, { dry_run: true });
      toast(`Validated ${r.streams_synced} streams · ${fmt(r.records_total)} records ready`, 'ok');
    } catch { toast('Sync failed — check the connection', 'err'); }
    setSyncing(false);
  }, [slug, toast]);

  if (!detail) return <div className="ig-detail"><div className="ig-skel" style={{ height: 300 }} /><div className="ig-skel" style={{ height: 480 }} /></div>;

  const enabledCount = Object.values(sel).filter((s) => s?.enabled).length;
  const activeStream = detail.streams.find((s) => s.stream === active);

  return (
    <>
      <button className="ig-back" onClick={onBack}>← All integrations</button>
      <div className="ig-detail">
        <aside className="ig-sidebar">
          <div className="ig-panel">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              <div className="ig-logo">{initials(detail.name)}</div>
              <div>
                <div style={{ fontSize: 17, fontWeight: 660 }}>{detail.name}</div>
                <StatusPill status={detail.connection?.status || (detail.streams.some(s => s.total_records) ? 'active' : 'not_connected')} />
              </div>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--ig-muted)', lineHeight: 1.5, margin: '0 0 12px' }}>{detail.description}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12 }}>
              <Row k="Auth" v={detail.auth_type} />
              <Row k="Source" v={detail.dlt_source} />
              <Row k="Streams" v={`${enabledCount}/${detail.streams.length} enabled`} />
              {detail.docs_url && <Row k="Docs" v={<a href={detail.docs_url} target="_blank" rel="noreferrer" style={{ color: 'var(--ig-accent)' }}>API ↗</a>} />}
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
    connected: catalog.integrations.filter((i) => i.raw_count > 0).length,
    records: catalog.integrations.reduce((a, i) => a + (i.raw_count || 0), 0),
    streams: catalog.integrations.reduce((a, i) => a + (i.stream_count || 0), 0),
  } : { connected: 0, records: 0, streams: 0 };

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
