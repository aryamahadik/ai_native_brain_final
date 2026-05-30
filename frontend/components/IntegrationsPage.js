'use client';

import { useState, useEffect, useRef } from 'react';
import './IntegrationsPage.css';
import { getIntegrations, runBrain, getBrainStatus } from '@/lib/chatApi';

function fmt(n) {
  if (n == null) return '…';
  return n.toLocaleString();
}

// Compact, human summary of a finished stage's stats (numeric fields only).
function summarize(s) {
  if (s.status === 'running') return 'running…';
  if (s.status === 'pending') return 'queued';
  if (s.status === 'failed') return 'failed';
  const st = s.stats || {};
  const order = ['new_signals', 'exact_dups', 'survivors', 'near_dups', 'semantic_dups',
    'embedded', 'embedded_fresh', 'reused', 'no_text_passthrough', 'errors'];
  const parts = [];
  for (const k of order) {
    if (typeof st[k] === 'number') parts.push(`${st[k].toLocaleString()} ${k.replace(/_/g, ' ')}`);
  }
  return parts.slice(0, 2).join(' · ') || 'done';
}

export default function IntegrationsPage({ theme, onToggleTheme }) {
  const [data, setData] = useState(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const pollTimer = useRef(null);
  const seenRunning = useRef(false);

  useEffect(() => {
    getIntegrations().then(setData);
    return () => { if (pollTimer.current) clearTimeout(pollTimer.current); };
  }, []);

  const pollLoop = async () => {
    const s = await getBrainStatus();
    if (s) {
      setStatus(s);
      if (s.running) seenRunning.current = true;
      if (seenRunning.current && !s.running) {       // run finished
        setRunning(false);
        getIntegrations().then(setData);
        return;
      }
    }
    pollTimer.current = setTimeout(pollLoop, 1500);
  };

  const onRun = async () => {
    setRunning(true);
    setStatus(null);
    setError(null);
    seenRunning.current = false;
    const r = await runBrain();
    if (!r.ok && r.status !== 'already_running') {
      setRunning(false);
      setError(r.message || 'Could not start the pipeline.');
      return;
    }
    pollLoop();
  };

  const counts = status?.counts || {};
  const stats = [
    { label: 'Raw records', value: data?.total_raw, accent: true },
    { label: 'Signals (clean)', value: counts.signal_clean ?? data?.signals },
    { label: 'Duplicates', value: counts.duplicates },
    { label: 'Dedup index', value: counts.dedup_index },
  ];

  return (
    <div className="intg-page">
      <div className="intg-header">
        <div className="intg-title-wrap">
          <h1 className="intg-title">Integrations</h1>
          <p className="intg-sub">Build the knowledge graph from your synced integration data</p>
        </div>
        {onToggleTheme && (
          <button className="topbar-btn" onClick={onToggleTheme} title="Toggle theme">
            {theme === 'dark' ? (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <circle cx="9" cy="9" r="3.5" stroke="currentColor" strokeWidth="1.5" />
                <path d="M9 1.5v2M9 14.5v2M1.5 9h2M14.5 9h2M3.7 3.7l1.4 1.4M12.9 12.9l1.4 1.4M3.7 14.3l1.4-1.4M12.9 5.1l1.4-1.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path d="M15 10.3A6.5 6.5 0 1 1 7.7 3a5 5 0 0 0 7.3 7.3z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        )}
      </div>

      <div className="intg-scroll">
        <div className="intg-content">
          <div className="intg-hero">
            <div className="intg-hero-text">
              <div className="intg-hero-title">AI Brain — build the knowledge graph</div>
              <div className="intg-hero-desc">
                Process <strong>{fmt(data?.total_raw)}</strong> raw records from <code>integration_raw</code> through the dedup → embed pipeline into <code>signal_clean</code>. Takes a few minutes — watch each stage below.
              </div>
            </div>
            <button className={`intg-run-btn${running ? ' intg-run-btn--running' : ''}`} onClick={onRun} disabled={running}>
              {running ? <span className="intg-spinner" /> : (
                <svg width="15" height="15" viewBox="0 0 15 15" fill="currentColor"><path d="M8 1L3 8.5h3.2L6 14l5.2-7.5H8z" /></svg>
              )}
              {running ? 'Running…' : 'Run AI Brain'}
            </button>
          </div>

          <div className="intg-stats">
            {stats.map((s) => (
              <div key={s.label} className={`intg-stat${s.accent ? ' intg-stat--accent' : ''}`}>
                <div className="intg-stat-value">{fmt(s.value)}</div>
                <div className="intg-stat-label">{s.label}</div>
              </div>
            ))}
          </div>

          {error && (
            <div className="intg-result intg-result--error">
              <div className="intg-result-msg">{error}</div>
            </div>
          )}

          {status?.stages?.length > 0 && (
            <div className="intg-result">
              <div className="intg-result-msg">
                {status.running ? 'Pipeline running…' : status.error ? 'Pipeline failed' : 'Pipeline complete'}
                {counts.raw != null && (
                  <> {' · '}raw <strong>{fmt(counts.raw)}</strong> → dedup index <strong>{fmt(counts.dedup_index)}</strong> → clean <strong>{fmt(counts.signal_clean)}</strong> ({fmt(counts.duplicates)} dups)</>
                )}
              </div>
              <div className="intg-stages">
                {status.stages.map((s, i) => (
                  <div key={s.id} className={`intg-stage intg-stage--${s.status}`} style={{ animationDelay: `${i * 30}ms` }}>
                    <span className="intg-stage-num">
                      {s.status === 'running' ? <span className="intg-spinner intg-spinner--sm" />
                        : s.status === 'done' ? '✓'
                        : s.status === 'failed' ? '✕'
                        : i + 1}
                    </span>
                    <span className="intg-stage-label">{s.label}</span>
                    <span className="intg-stage-status">{summarize(s)}</span>
                  </div>
                ))}
              </div>
              {status.error && <div className="intg-result-msg" style={{ color: 'var(--danger)', marginTop: 8 }}>{status.error}</div>}
            </div>
          )}

          <div className="intg-section-label">{(data?.integrations?.length ?? 18)} integrations · raw payloads</div>
          <div className="intg-grid">
            {(data?.integrations || []).map((i) => (
              <div key={i.slug} className="intg-card">
                <span className="intg-card-dot" />
                <span className="intg-card-name">{i.slug}</span>
                <span className="intg-card-count">{fmt(i.raw_count)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
