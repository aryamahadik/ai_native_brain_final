'use client';

import { useState, useEffect, useRef } from 'react';
import './IntegrationsPage.css';
import { getIntegrations, runBrain, getBrainStatus, getBrainTrace } from '@/lib/chatApi';

function fmt(n) {
  if (n == null) return '…';
  return n.toLocaleString();
}

// Compact, human summary of a finished stage's REAL stats (the live run-log line per
// stage). Shows the 2 most salient numeric fields the stage emitted, whatever they are
// (so every one of the 15 stages surfaces its own real output, not a generic word).
function summarize(s) {
  if (s.status === 'running') return 'running…';
  if (s.status === 'pending') return 'queued';
  if (s.status === 'failed') return 'failed';
  const st = s.stats || {};
  // preferred fields first (the headline metric per stage), then any other numbers
  const preferred = ['survivors', 'new_signals', 'exact_dups', 'near_dups', 'semantic_dups',
    'embedded', 'embedded_fresh', 'reused', 'enriched', 'routed', 'S', 'H', 'T',
    'relations', 'entities', 'verified', 'rejected', 'resolved', 'distinct_entity_nodes',
    'nodes', 'edges', 'facts', 'leaf_topics', 'struct_topics', 'umbrellas',
    'signals_with_topic', 'coverage_pct', 'has_topic_cluster', 'errors'];
  const seen = new Set();
  const parts = [];
  for (const k of preferred) {
    if (typeof st[k] === 'number') { parts.push(`${st[k].toLocaleString()} ${k.replace(/_/g, ' ')}`); seen.add(k); }
  }
  for (const [k, v] of Object.entries(st)) {
    if (parts.length >= 3) break;
    if (typeof v === 'number' && !seen.has(k)) parts.push(`${v.toLocaleString()} ${k.replace(/_/g, ' ')}`);
  }
  return parts.slice(0, 3).join(' · ') || 'done';
}

// ── data-flow walkthrough renderers ──────────────────────────────────────────
// Compact human string for one item inside a stage's output (triple / fact / etc.)
function itemStr(x) {
  if (x == null) return '';
  if (typeof x !== 'object') return String(x);
  if (x.s && x.p) return `${x.s}  —${x.p}→  ${x.o ?? ''}`;
  if (x.triple) return `${x.triple}${x.status ? `  ·  ${x.status}` : ''}${x.nli ? `  ·  ${x.nli}${x.score != null ? ' ' + x.score : ''}` : ''}`;
  if (x.p !== undefined && x.v !== undefined) return `${x.p}: ${x.v}`;
  return JSON.stringify(x);
}

// Renders a stage's input/output value: string → text, array → chips,
// shallow object → labeled sub-fields, deep object (raw payload) → JSON.
function Field({ label, value }) {
  let body;
  if (value == null || value === '') {
    body = <span className="wt-muted">—</span>;
  } else if (Array.isArray(value)) {
    body = value.length
      ? <div className="wt-chips">{value.map((x, i) => <span className="wt-chip" key={i}>{itemStr(x)}</span>)}</div>
      : <span className="wt-muted">none</span>;
  } else if (typeof value === 'object') {
    const entries = Object.entries(value);
    const deep = entries.some(([, v]) => v && typeof v === 'object' && !Array.isArray(v));
    body = deep
      ? <pre className="wt-json">{JSON.stringify(value, null, 2)}</pre>
      : <div className="wt-sub">{entries.map(([k, v]) => <Field key={k} label={k} value={v} />)}</div>;
  } else {
    body = <div className="wt-val">{String(value)}</div>;
  }
  return <div className="wt-field"><span className="wt-flabel">{label}</span><div className="wt-fbody">{body}</div></div>;
}

function StageCard({ stage, last }) {
  return (
    <div className="wt-stage">
      <div className="wt-card">
        <div className="wt-card-title">{stage.title}</div>
        <Field label="in" value={stage.input} />
        <Field label="out" value={stage.output} />
        {stage.note && <div className="wt-note">{stage.note}</div>}
      </div>
      {!last && <div className="wt-feed">feeds the next stage ↓</div>}
    </div>
  );
}

export default function IntegrationsPage({ theme, onToggleTheme }) {
  const [data, setData] = useState(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const pollTimer = useRef(null);
  const seenRunning = useRef(false);
  const [trace, setTrace] = useState(null);
  const [traceLoading, setTraceLoading] = useState(false);

  const rollTrace = async () => {
    setTraceLoading(true);
    const t = await getBrainTrace();
    if (t && !t.error) setTrace(t);
    setTraceLoading(false);
  };

  useEffect(() => {
    getIntegrations().then(setData);
    getBrainTrace().then((t) => { if (t && !t.error) setTrace(t); });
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
        getBrainTrace().then((t) => { if (t && !t.error) setTrace(t); });  // fresh random example each run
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
                Run the WHOLE write path on <strong>{fmt(data?.total_raw)}</strong> raw records: dedup → embed → route → extract (S/H/T lanes) → verify → resolve → KG write → topics. 15 stages, end to end. Takes a few minutes — watch each stage's real numbers below, then trace one record through the brain.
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

          {trace?.stages?.length > 0 && (
            <div className="wt">
              <div className="wt-head">
                <div>
                  <div className="wt-title">Watch one record flow through the brain</div>
                  <div className="wt-sub">A random example, traced stage by stage — what goes in, what comes out, and how each stage feeds the next.</div>
                </div>
                <button className="wt-reroll" onClick={rollTrace} disabled={traceLoading}>
                  {traceLoading ? 'Picking…' : '🎲 Another example'}
                </button>
              </div>
              <div className="wt-id">
                <span className="wt-id-int">{trace.integration}</span>
                <span className="wt-id-route">route {trace.route}</span>
                <span className="wt-id-label">{trace.label}</span>
              </div>
              <div className="wt-stages">
                {trace.stages.map((s, i) => (
                  <StageCard key={s.key} stage={s} last={i === trace.stages.length - 1} />
                ))}
              </div>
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
