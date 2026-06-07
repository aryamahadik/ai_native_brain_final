'use client';
// Shared primitives for the Integrations connect/sync UI. The 18 bespoke per-integration
// panels (panels/<slug>.js) compose these. See GenericPanel.js for the reference arrangement.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createConnection, patchStreams, setSchedule, syncConnection, dryRun,
  getSyncStatus, getActivity,
} from '@/lib/ingestApi';

export function fmt(n) {
  if (n == null) return '—';
  return typeof n === 'number' ? n.toLocaleString() : String(n);
}

export function relTime(ts) {
  if (!ts || ts === 'None') return 'never';
  const d = new Date(String(ts).replace(' ', 'T'));
  if (isNaN(d)) return 'never';
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// ── live sync status poll (mirrors the brain poll-loop pattern) ───────────────
export function useSyncStatus(connectionId) {
  const [status, setStatus] = useState(null);
  const timer = useRef(null);
  const polling = useRef(false);

  const refresh = useCallback(async () => {
    if (!connectionId) return null;
    const s = await getSyncStatus(connectionId);
    if (s) setStatus(s);
    return s;
  }, [connectionId]);

  const loop = useCallback(async () => {
    const s = await refresh();
    if (s && s.running) {
      timer.current = setTimeout(loop, 1500);
    } else {
      polling.current = false;
    }
  }, [refresh]);

  const startPolling = useCallback(() => {
    if (polling.current) return;
    polling.current = true;
    loop();
  }, [loop]);

  useEffect(() => {
    refresh();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [refresh]);

  return { status, refresh, startPolling };
}

// ── status pill ───────────────────────────────────────────────────────────────
export function StatusPill({ status, label }) {
  const s = (status || 'idle').toLowerCase();
  const cls = ['running', 'partial'].includes(s) ? 'run'
    : ['success', 'active'].includes(s) ? 'ok'
    : ['error', 'failed'].includes(s) ? 'err' : 'idle';
  return <span className={`ig-pill ig-pill--${cls}`}>{label || status || 'not connected'}</span>;
}

// ── activity graph (sync_runs history as bars) ────────────────────────────────
export function ActivityGraph({ connectionId, runs: runsProp, height = 40 }) {
  const [runs, setRuns] = useState(runsProp || null);
  useEffect(() => {
    if (runsProp) { setRuns(runsProp); return; }
    if (connectionId) getActivity(connectionId, 24).then((r) => setRuns((r && r.runs) || []));
  }, [connectionId, runsProp]);
  if (!runs) return <div className="ig-activity ig-activity--empty" style={{ height }} />;
  if (!runs.length) return <div className="ig-activity ig-activity--empty" style={{ height }}>no sync history yet</div>;
  const max = Math.max(1, ...runs.map((r) => r.records_total || 0));
  return (
    <div className="ig-activity" style={{ height }}>
      {[...runs].reverse().map((r, i) => {
        const h = Math.max(3, Math.round(((r.records_total || 0) / max) * (height - 6)));
        const cls = r.status === 'error' ? 'err' : r.status === 'partial' ? 'warn' : 'ok';
        return <span key={r.id || i} className={`ig-bar ig-bar--${cls}`} style={{ height: h }}
          title={`${r.records_total ?? 0} records · ${r.status} · ${relTime(r.started_at)}`} />;
      })}
    </div>
  );
}

// ── connect form (renders auth_fields from the catalog) ───────────────────────
export function ConnectForm({ integration, connection, onSaved }) {
  const fields = integration?.auth_fields || [];
  const regions = integration?.api_base_url_options || null;
  const [vals, setVals] = useState(() => ({ ...(connection?.auth_config || {}) }));
  const [region, setRegion] = useState(connection?.region || (regions?.[0]?.label ?? ''));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const connected = !!connection?.has_credentials;

  const save = async () => {
    setSaving(true); setMsg(null);
    const r = await createConnection({
      integration_slug: integration.slug, auth_config: vals, region: region || null,
    });
    setSaving(false);
    setMsg(r && r.ok ? `Connected · ${r.streams_seeded ?? 0} streams available` : (r?.error || 'Failed'));
    if (r && r.ok && onSaved) onSaved(r);
  };

  return (
    <div className="ig-connect">
      <div className="ig-connect-head">
        <span className="ig-connect-title">Credentials</span>
        <StatusPill status={connected ? 'active' : 'idle'} label={connected ? 'connected' : 'not connected'} />
      </div>
      {fields.map((f) => (
        <label key={f.key} className="ig-field">
          <span className="ig-field-label">{f.label || f.key}{f.required ? ' *' : ''}</span>
          <input
            className="ig-input"
            type={f.secret ? 'password' : 'text'}
            placeholder={f.placeholder || (f.secret ? '••••••••' : '')}
            value={vals[f.key] ?? ''}
            onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
          />
        </label>
      ))}
      {regions && (
        <label className="ig-field">
          <span className="ig-field-label">Region</span>
          <select className="ig-input" value={region} onChange={(e) => setRegion(e.target.value)}>
            {regions.map((o) => <option key={o.label} value={o.label}>{o.label} — {o.url}</option>)}
          </select>
        </label>
      )}
      <div className="ig-connect-actions">
        <button className="ig-btn ig-btn--primary" onClick={save} disabled={saving}>
          {saving ? 'Saving…' : connected ? 'Update credentials' : 'Connect'}
        </button>
        {msg && <span className="ig-connect-msg">{msg}</span>}
      </div>
    </div>
  );
}

// ── stream toggles (what to sync + how it maps to integration_raw) ────────────
export function StreamToggles({ integration, connection, onChanged }) {
  const catStreams = integration?.streams || [];
  const byName = Object.fromEntries((connection?.streams || []).map((s) => [s.stream, s]));
  const [busy, setBusy] = useState(null);

  const toggle = async (stream, enabled) => {
    if (!connection?.id) return;
    setBusy(stream);
    await patchStreams(connection.id, [{ stream, enabled }]);
    setBusy(null);
    if (onChanged) onChanged();
  };
  const setMode = async (stream, sync_mode) => {
    if (!connection?.id) return;
    await patchStreams(connection.id, [{ stream, sync_mode }]);
    if (onChanged) onChanged();
  };

  if (!connection?.id) return <div className="ig-empty">Connect first to choose what to sync.</div>;

  return (
    <div className="ig-streams">
      <div className="ig-streams-head">
        <span>Streams → <code>integration_raw</code></span>
        <span className="ig-streams-meta">{(connection.streams || []).filter((s) => s.enabled).length} of {catStreams.length} enabled</span>
      </div>
      {catStreams.map((cs) => {
        const st = byName[cs.stream] || {};
        const mode = st.sync_mode || cs.default_sync_mode || 'full_refresh';
        return (
          <div key={cs.stream} className={`ig-stream${st.enabled ? ' ig-stream--on' : ''}`}>
            <label className="ig-switch">
              <input type="checkbox" checked={!!st.enabled} disabled={busy === cs.stream}
                onChange={(e) => toggle(cs.stream, e.target.checked)} />
              <span className="ig-switch-track" />
            </label>
            <div className="ig-stream-body">
              <div className="ig-stream-name">{cs.display_name || cs.stream}
                <code className="ig-stream-raw">stream="{cs.stream}"</code></div>
              <div className="ig-stream-desc">{cs.description || ''}</div>
              <div className="ig-stream-meta">
                <span>pk <code>{cs.primary_key || '—'}</code></span>
                <span>{cs.cursor_field ? <>cursor <code>{cs.cursor_field}</code></> : 'no cursor'}</span>
                {st.records_synced ? <span>{fmt(st.records_synced)} synced</span> : null}
              </div>
            </div>
            <button className={`ig-mode ig-mode--${mode}`} title="Toggle sync mode"
              onClick={() => setMode(cs.stream, mode === 'incremental' ? 'full_refresh' : 'incremental')}>
              {mode === 'incremental' ? 'incremental' : 'full refresh'}
            </button>
          </div>
        );
      })}
    </div>
  );
}

// ── sync controls (sync / dry-run + live status) ─────────────────────────────
export function SyncControls({ connection, mode = 'incremental', onSynced }) {
  const { status, refresh, startPolling } = useSyncStatus(connection?.id);
  const [dry, setDry] = useState(null);
  const [busy, setBusy] = useState(false);

  const runSync = async () => {
    if (!connection?.id) return;
    setBusy(true); setDry(null);
    await syncConnection(connection.id, { mode });
    setBusy(false);
    setTimeout(() => { startPolling(); if (onSynced) onSynced(); }, 400);
  };
  const runDry = async () => {
    if (!connection?.id) return;
    setBusy(true);
    const r = await dryRun(connection.id, { mode });
    setBusy(false); setDry(r);
  };

  const running = status?.running;
  return (
    <div className="ig-sync">
      <div className="ig-sync-actions">
        <button className="ig-btn ig-btn--primary" onClick={runSync} disabled={!connection?.id || busy || running}>
          {running ? <span className="ig-spin" /> : <svg className="ic" aria-hidden="true"><use href="#i-bolt" /></svg>}
          {running ? 'Syncing…' : 'Sync now'}
        </button>
        <button className="ig-btn" onClick={runDry} disabled={!connection?.id || busy || running}>Dry run</button>
        {status && status.status !== 'never' && (
          <span className="ig-sync-meta">
            <StatusPill status={status.status} label={status.status} /> {relTime(status.started_at)}
            {status.records_total != null ? ` · ${fmt(status.records_total)} records` : ''}
          </span>
        )}
      </div>
      {running && status?.streams?.length > 0 && (
        <div className="ig-sync-streams">
          {status.streams.map((s) => (
            <div key={s.stream} className={`ig-sync-stream ig-sync-stream--${s.status}`}>
              <span>{s.stream}</span><span>{s.status === 'running' ? '…' : fmt(s.records)}</span>
            </div>
          ))}
        </div>
      )}
      {dry && (
        <div className="ig-dry">
          <div className="ig-dry-head">Dry run — would sync (no API calls made):</div>
          {dry.source_built === false && <div className="ig-dry-err">source build error: {dry.build_error || dry.error}</div>}
          {(dry.streams || []).map((s) => (
            <div key={s.stream} className="ig-dry-row">
              <code>{s.stream}</code><span>{s.sync_mode}</span>
              <span>{s.cursor_field ? `cursor ${s.cursor_field}${s.from_cursor ? ` ≥ ${s.from_cursor}` : ' (first sync)'}` : 'full'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── auto-sync interval dropdown ───────────────────────────────────────────────
const SCHEDULES = [
  ['manual', 'Manual'], ['every:30m', 'Every 30 min'], ['every:1h', 'Hourly'],
  ['every:6h', 'Every 6 hours'], ['daily', 'Daily'], ['weekly', 'Weekly'],
];
export function AutoSyncDropdown({ connection, onChanged }) {
  const [val, setVal] = useState(connection?.schedule || 'manual');
  const [saved, setSaved] = useState(false);
  const change = async (v) => {
    setVal(v);
    if (!connection?.id) return;
    await setSchedule(connection.id, v);
    setSaved(true); setTimeout(() => setSaved(false), 1500);
    if (onChanged) onChanged();
  };
  return (
    <label className="ig-autosync">
      <span className="ig-autosync-label">Auto-sync</span>
      <select className="ig-input ig-autosync-sel" value={val} onChange={(e) => change(e.target.value)} disabled={!connection?.id}>
        {SCHEDULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {saved && <span className="ig-autosync-ok">saved</span>}
    </label>
  );
}
