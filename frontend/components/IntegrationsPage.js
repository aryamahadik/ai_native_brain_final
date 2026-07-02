'use client';
// Integrations — re-skinned onto atmos-ui (Path A: data / state / hooks / handlers /
// API calls UNCHANGED, only presentation swapped). The topbar + "Run AI Brain" tab
// adopt the atmosphor design language (`.phead` hero, `.kpis` stats, `.dot`/`.eyebrow`/
// `.mono` instruments, atmos `Button`/`Spinner`/`Chip`/`StatusPill`, `.ig-grid` sources).
// The "Connect & Sync" tab renders the self-scoped IntegrationConnect. Root is wrapped
// in `.atmos-ui`; structural containers (`.intg-page`/`.intg-scroll`/`.intg-content`)
// are kept from IntegrationsPage.css.
import { useState, useEffect, useRef } from 'react';
import './IntegrationsPage.css';
import { getIntegrations, runBrain, getBrainStatus, getBrainTrace } from '@/lib/chatApi';
import IntegrationConnect from './integrations/IntegrationConnect';
import { Button, IconButton, Chip, Spinner, BrandLogo, StatusPill, Icon } from '@/components/atmos-ui';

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
    body = <span className="wt-muted"></span>;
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
    <div className="atmos-ui intg-page">
      <div className="intg-topbar">
        <span className="intg-topbar-title eyebrow">{tab === 'brain' ? 'RUN AI BRAIN' : 'INTEGRATIONS'}</span>
        <div className="intg-topbar-actions row gap2">
          {tab === 'connect' ? (
            <Button variant="accent" pill size="sm" icon="bolt" onClick={() => setTab('brain')}>Run AI Brain</Button>
          ) : (
            <Button variant="ghost" size="sm" icon="chevLeft" onClick={() => setTab('connect')}>Integrations</Button>
          )}
          {onToggleTheme && (
            <IconButton variant="ghost" icon={theme === 'dark' ? 'sun' : 'moon'} onClick={onToggleTheme} title="Toggle theme" aria-label="Toggle theme" />
          )}
        </div>
      </div>

      <div className="intg-scroll">
        {tab === 'connect' && (
          <div className="intg-content">
            <IntegrationConnect />
          </div>
        )}
        {tab === 'brain' && (
        <div className="intg-content view__pad view__pad--wide">
          <div className="phead intg-hero">
            <div className="phead__title intg-hero-text">
              <span className="eyebrow">WRITE PATH · KNOWLEDGE GRAPH</span>
              <h1>Run the AI Brain</h1>
              <p className="faint intg-hero-desc" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.6, maxWidth: 640 }}>
                The complete write path over <strong className="strong">{fmt(data?.total_raw)}</strong> raw records — dedup, embed, route, extract across the S / H / T lanes, verify, resolve, write to the graph, then topics. 15 stages, end to end. Watch each stage report its real numbers, then trace a single record through the brain.
              </p>
            </div>
            <div className="intg-hero-action col gap1" style={{ alignItems: 'flex-end' }}>
              <Button variant="accent" pill onClick={onRun} disabled={running} icon={running ? <Spinner size={14} /> : 'bolt'}>
                {running ? 'Running…' : 'Run AI Brain'}
              </Button>
              <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>15 stages · a few minutes</span>
            </div>
          </div>

          <div className="kpis intg-stats">
            {stats.map((s) => (
              <div key={s.label} className="kpi">
                <span className="kpi__l">{s.label}</span>
                <span className={`kpi__v ${s.accent ? 'kpi__v--accent' : ''}`}>{fmt(s.value)}</span>
              </div>
            ))}
          </div>

          {error && (
            <div className="callout callout--accent"><span className="callout__i">⚠️</span>{error}</div>
          )}

          {status?.stages?.length > 0 && (
            <div className="ig-pagecard intg-result" style={{ padding: '18px 22px' }}>
              <div className="faint intg-result-msg" style={{ fontSize: 'var(--t-sm)', marginBottom: 12 }}>
                {status.running ? 'Pipeline running…' : status.error ? 'Pipeline failed' : 'Pipeline complete'}
                {counts.raw != null && (
                  <> {' · '}raw <strong className="strong">{fmt(counts.raw)}</strong> → dedup index <strong className="strong">{fmt(counts.dedup_index)}</strong> → clean <strong className="strong">{fmt(counts.signal_clean)}</strong> ({fmt(counts.duplicates)} dups)</>
                )}
              </div>
              <div className="intg-stages">
                {status.stages.map((s, i) => (
                  <div key={s.id} className="row gap2 intg-stage" style={{ padding: '7px 0', borderTop: i ? '1px solid var(--hairline)' : undefined }}>
                    <span className="intg-stage-num" style={{ width: 20, flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                      {s.status === 'running' ? <Spinner size={13} />
                        : s.status === 'done' ? <Icon name="check" size={14} className="ok" />
                        : s.status === 'failed' ? <Icon name="x" size={14} />
                        : <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{i + 1}</span>}
                    </span>
                    <span className="intg-stage-label" style={{ flex: 1, fontSize: 'var(--t-sm)' }}>{s.label}</span>
                    <span className="mono faint intg-stage-status" style={{ fontSize: 'var(--t-micro)' }}>{summarize(s)}</span>
                  </div>
                ))}
              </div>
              {status.error && <div className="callout callout--accent" style={{ marginTop: 12 }}><span className="callout__i">⚠️</span>{status.error}</div>}
            </div>
          )}

          {trace?.stages?.length > 0 && (
            <div className="wt">
              <div className="wt-head row between">
                <div>
                  <div className="eyebrow" style={{ color: 'var(--text-strong)', marginBottom: 4 }}>DATA-FLOW WALKTHROUGH</div>
                  <div className="strong wt-title" style={{ fontSize: 'var(--t-subtitle)' }}>Watch one record flow through the brain</div>
                  <div className="faint wt-sub" style={{ fontSize: 'var(--t-sm)' }}>A random example, traced stage by stage — what goes in, what comes out, and how each stage feeds the next.</div>
                </div>
                <Button size="sm" icon={traceLoading ? <Spinner size={13} /> : 'refresh'} onClick={rollTrace} disabled={traceLoading}>
                  {traceLoading ? 'Picking…' : 'Another example'}
                </Button>
              </div>
              <div className="wt-id row gap2" style={{ margin: '14px 0' }}>
                <span className="row gap2"><BrandLogo name={trace.integration} size={18} /><span className="strong">{trace.integration}</span></span>
                <Chip mono>route {trace.route}</Chip>
                <span className="mono faint wt-id-label" style={{ fontSize: 'var(--t-xs)' }}>{trace.label}</span>
              </div>
              <div className="wt-stages">
                {trace.stages.map((s, i) => (
                  <StageCard key={s.key} stage={s} last={i === trace.stages.length - 1} />
                ))}
              </div>
            </div>
          )}

          <div className="block__head row between intg-section-head" style={{ marginTop: 8 }}>
            <span className="eyebrow">SOURCES</span>
            <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{(data?.integrations?.length ?? 18)} integrations · raw payloads</span>
          </div>
          <div className="ig-grid intg-grid">
            {(data?.integrations || []).map((i) => (
              <div key={i.slug} className="card card--pad row between intg-card" style={{ gap: 10 }}>
                <span className="row gap3">
                  <BrandLogo name={i.slug} size={34} />
                  <span className="col gap1">
                    <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{i.slug}</span>
                    <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{fmt(i.raw_count)} records</span>
                  </span>
                </span>
                <span className="dot dot--success" title="Synced" />
              </div>
            ))}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
