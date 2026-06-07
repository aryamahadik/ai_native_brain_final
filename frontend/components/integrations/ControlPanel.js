'use client';
// Global control panel for all 18 integrations — connect/sync at a glance, "Sync all", bulk
// auto-sync, aggregate activity. Clicking a tile opens that integration's bespoke panel (registry).

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { getCatalog, getConnections, syncAll, setSchedule } from '@/lib/ingestApi';
import { StatusPill, ActivityGraph, relTime, fmt } from './shared';
import { getPanel } from './panels/registry';

export default function ControlPanel() {
  const [catalog, setCatalog] = useState(null);
  const [conns, setConns] = useState(null);
  const [openSlug, setOpenSlug] = useState(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [bulkSchedule, setBulkSchedule] = useState('');

  const load = useCallback(async () => {
    const [cat, cn] = await Promise.all([getCatalog(), getConnections()]);
    if (cat) setCatalog(cat.integrations || []);
    if (cn) setConns(cn.connections || []);
  }, []);

  useEffect(() => { load(); }, [load]);

  const connBySlug = useMemo(
    () => Object.fromEntries((conns || []).map((c) => [c.integration_slug, c])), [conns]);

  const agg = useMemo(() => {
    const cs = conns || [];
    return {
      connected: cs.filter((c) => c.has_credentials).length,
      total: catalog?.length || 18,
      enabled: cs.reduce((a, c) => a + (c.enabled_count || 0), 0),
      records: cs.reduce((a, c) => a + (c.total_records || 0), 0),
    };
  }, [conns, catalog]);

  const onSyncAll = async () => {
    setSyncingAll(true);
    await syncAll({ mode: 'incremental' });
    setTimeout(() => { load(); setSyncingAll(false); }, 2500);
  };

  const onBulkSchedule = async (v) => {
    setBulkSchedule(v);
    if (!v) return;
    await Promise.all((conns || []).filter((c) => c.has_credentials).map((c) => setSchedule(c.id, v)));
    load();
  };

  const openInteg = catalog?.find((i) => i.slug === openSlug);
  const openConn = openSlug ? connBySlug[openSlug] : null;
  const Panel = openSlug ? getPanel(openSlug) : null;

  return (
    <div className="ig-control">
      <div className="ig-control-head">
        <div className="ig-control-title-wrap">
          <span className="ig-eyebrow">Connect &amp; sync · ETL</span>
          <h2 className="ig-control-title">Integration control panel</h2>
          <p className="ig-control-sub">Connect each tool's API, choose what to sync, and pull records into <code>integration_raw</code> — incrementally, deduped by cursor + primary key.</p>
        </div>
        <div className="ig-control-actions">
          <button className="ig-btn ig-btn--primary ig-btn--lg" onClick={onSyncAll} disabled={syncingAll}>
            {syncingAll ? <span className="ig-spin" /> : <svg className="ic" aria-hidden="true"><use href="#i-bolt" /></svg>}
            {syncingAll ? 'Syncing all…' : 'Sync all'}
          </button>
          <label className="ig-autosync">
            <span className="ig-autosync-label">Auto-sync all</span>
            <select className="ig-input ig-autosync-sel" value={bulkSchedule} onChange={(e) => onBulkSchedule(e.target.value)}>
              <option value="">Set interval…</option>
              <option value="manual">Manual</option>
              <option value="every:1h">Hourly</option>
              <option value="every:6h">Every 6 hours</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </label>
        </div>
      </div>

      <div className="ig-agg">
        <div className="ig-agg-item"><span className="ig-agg-v">{agg.connected}/{agg.total}</span><span className="ig-agg-l">connected</span></div>
        <div className="ig-agg-item"><span className="ig-agg-v">{fmt(agg.enabled)}</span><span className="ig-agg-l">streams enabled</span></div>
        <div className="ig-agg-item"><span className="ig-agg-v">{fmt(agg.records)}</span><span className="ig-agg-l">records in integration_raw</span></div>
      </div>

      <div className="ig-grid">
        {(catalog || []).map((it) => {
          const c = connBySlug[it.slug];
          return (
            <button key={it.slug} className="ig-tile" onClick={() => setOpenSlug(it.slug)}>
              <div className="ig-tile-top">
                <span className="ig-tile-logo" data-slug={it.slug}>{(it.slug || '?').charAt(0).toUpperCase()}</span>
                <div className="ig-tile-name-wrap">
                  <span className="ig-tile-name">{it.name || it.slug}</span>
                  <span className="ig-tile-cat">{it.category}</span>
                </div>
                <StatusPill status={c?.has_credentials ? (c.last_sync_status || c.status) : 'idle'}
                  label={c?.has_credentials ? (c.last_sync_status || 'active') : 'connect'} />
              </div>
              <ActivityGraph connectionId={c?.id} height={28} />
              <div className="ig-tile-foot">
                <span>{c ? `${c.enabled_count}/${c.stream_count || it.streams?.length || 0} streams` : `${it.streams?.length || 0} streams`}</span>
                <span>{c?.last_sync_at ? relTime(c.last_sync_at) : 'not synced'}</span>
              </div>
            </button>
          );
        })}
        {!catalog && <div className="ig-empty">Loading integrations…</div>}
      </div>

      {openSlug && Panel && (
        <div className="ig-drawer-scrim" onClick={() => setOpenSlug(null)}>
          <div className="ig-drawer" onClick={(e) => e.stopPropagation()}>
            <Suspense fallback={<div className="ig-empty">Loading panel…</div>}>
              <Panel integration={openInteg} connection={openConn} onClose={() => setOpenSlug(null)} refresh={load} />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );
}
