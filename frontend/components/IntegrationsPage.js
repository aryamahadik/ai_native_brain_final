'use client';

import { useState, useEffect, useRef } from 'react';
import './IntegrationsPage.css';
import { getIntegrations, runBrain, getBrainStatus, getBrainTrace } from '@/lib/chatApi';
import IntegrationConnect from './integrations/IntegrationConnect';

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
      : <div className="wt-subfields">{entries.map(([k, v]) => <Field key={k} label={k} value={v} />)}</div>;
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
  const [tab, setTab] = useState('connect');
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
          <button className="topbar-btn" onClick={onToggleTheme} title="Toggle theme" aria-label="Toggle theme">
            <svg className="ic"><use href={theme === 'dark' ? '#i-sun' : '#i-moon'} /></svg>
          </button>
        )}
      </div>

      <div className="intg-tabs" style={{ display: 'flex', gap: 4, padding: '0 28px', borderBottom: '1px solid var(--ig-border-soft, rgba(255,255,255,.08))' }}>
        {['connect', 'brain'].map((t) => (
          <button key={t} className={`intg-tab${tab === t ? ' intg-tab--on' : ''}`} onClick={() => setTab(t)}
            style={{ background: 'none', border: 'none', borderBottom: tab === t ? '2px solid var(--accent,#6c8cff)' : '2px solid transparent',
              color: tab === t ? 'var(--text)' : 'var(--text-muted, #8a8f98)', fontSize: 13.5, fontWeight: 580, padding: '12px 14px', cursor: 'pointer', marginBottom: -1 }}>
            {t === 'connect' ? 'Connect & Sync' : 'Run AI Brain'}
          </button>
        ))}
      </div>

      <div className="intg-scroll">
        {tab === 'connect' && (
          <div className="intg-content" style={{ paddingTop: 22 }}>
            <IntegrationConnect />
          </div>
        )}
        {tab === 'brain' && (
        <div className="intg-content">
          <div className="intg-hero">
            <div className="intg-hero-text">
              <span className="intg-hero-eyebrow">Write path · knowledge graph</span>
              <h2 className="intg-hero-title">Run the AI Brain</h2>
              <p className="intg-hero-desc">
                The complete write path over <strong>{fmt(data?.total_raw)}</strong> raw records — dedup, embed, route, extract across the S / H / T lanes, verify, resolve, write to the graph, then topics. 15 stages, end to end. Watch each stage report its real numbers, then trace a single record through the brain.
              </p>
            </div>
            <div className="intg-hero-action">
              <button className={`intg-run-btn${running ? ' intg-run-btn--running' : ''}`} onClick={onRun} disabled={running}>
                {running ? <span className="intg-spinner" /> : (
                  <svg className="ic" aria-hidden="true"><use href="#i-bolt" /></svg>
                )}
                {running ? 'Running…' : 'Run AI Brain'}
              </button>
              <span className="intg-hero-meta">15 stages · a few minutes</span>
            </div>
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
                        : s.status === 'done' ? <svg className="ic" aria-hidden="true"><use href="#i-check" /></svg>
                        : s.status === 'failed' ? <svg className="ic" aria-hidden="true"><use href="#i-x" /></svg>
                        : i + 1}
                    </span>
                    <span className="intg-stage-label">{s.label}</span>
                    <span className="intg-stage-status">{summarize(s)}</span>
                  </div>
                ))}
              </div>
              {status.error && <div className="intg-result-err">{status.error}</div>}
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
                  <svg className="ic" aria-hidden="true"><use href="#i-refresh" /></svg>
                  {traceLoading ? 'Picking…' : 'Another example'}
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

          <div className="intg-section-head">
            <span className="intg-section-label">Sources</span>
            <span className="intg-section-meta">{(data?.integrations?.length ?? 18)} integrations · raw payloads</span>
          </div>
          <div className="intg-grid">
            {(data?.integrations || []).map((i, idx) => (
              <div key={i.slug} className="intg-card" style={{ animationDelay: `${Math.min(idx, 12) * 22}ms` }}>
                <span className="intg-card-logo" aria-hidden="true">{(i.slug || '?').charAt(0).toUpperCase()}</span>
                <span className="intg-card-body">
                  <span className="intg-card-name">{i.slug}</span>
                  <span className="intg-card-count">{fmt(i.raw_count)} records</span>
                </span>
                <span className="intg-card-dot" title="Synced" />
              </div>
            ))}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
