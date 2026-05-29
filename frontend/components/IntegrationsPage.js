'use client';

import { useState, useEffect } from 'react';
import './IntegrationsPage.css';
import { getIntegrations, runBrain } from '@/lib/chatApi';

function fmt(n) {
  if (n == null) return '…';
  return n.toLocaleString();
}

export default function IntegrationsPage({ theme, onToggleTheme }) {
  const [data, setData] = useState(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => { getIntegrations().then(setData); }, []);

  const onRun = async () => {
    setRunning(true);
    setResult(null);
    const r = await runBrain();
    setResult(r);
    setRunning(false);
    getIntegrations().then(setData);
  };

  const stats = [
    { label: 'Raw records', value: data?.total_raw, accent: true },
    { label: 'Signals', value: data?.signals },
    { label: 'KG nodes', value: data?.kg_nodes },
    { label: 'KG edges', value: data?.kg_edges },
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
                Process <strong>{fmt(data?.total_raw)}</strong> raw records from <code>integration_raw</code> through the brain pipeline into the knowledge graph.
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

          {result && (
            <div className={`intg-result${result.ok ? '' : ' intg-result--error'}`}>
              <div className="intg-result-msg">{result.message}</div>
              {result.stages?.length > 0 && (
                <div className="intg-stages">
                  {result.stages.map((s, i) => (
                    <div key={s.id} className="intg-stage" style={{ animationDelay: `${i * 40}ms` }}>
                      <span className="intg-stage-num">{i + 1}</span>
                      <span className="intg-stage-label">{s.label}</span>
                      <span className="intg-stage-status">ready</span>
                    </div>
                  ))}
                </div>
              )}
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
