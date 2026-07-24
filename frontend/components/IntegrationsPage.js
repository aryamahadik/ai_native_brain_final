'use client';
import { useState, useEffect, useRef } from 'react';
import { getIntegrations, runBrain, getBrainStatus, getBrainTrace, stopBrain } from '@/lib/chatApi';
import IntegrationConnect from './integrations/IntegrationConnect';
import { Button, Chip, Spinner, BrandLogo, Icon } from '@/components/atmos-ui';
import { clearShellNav, setShellNav } from '@/lib/shellNav';
import { back as navBack } from '@/lib/navStack';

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
    body = <span className="faint">—</span>;
  } else if (Array.isArray(value)) {
    body = value.length
      ? <div className="row wrap gap1">{value.map((x, i) => <Chip mono key={i}>{itemStr(x)}</Chip>)}</div>
      : <span className="faint">none</span>;
  } else if (typeof value === 'object') {
    const entries = Object.entries(value);
    const deep = entries.some(([, v]) => v && typeof v === 'object' && !Array.isArray(v));
    body = deep
      ? <pre className="mono" style={{ fontSize: 'var(--t-micro)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: 'var(--fill)', border: '1px solid var(--hairline)', borderRadius: 'var(--r-sm)', padding: '8px 10px', margin: 0 }}>{JSON.stringify(value, null, 2)}</pre>
      : <div className="col gap1">{entries.map(([k, v]) => <Field key={k} label={k} value={v} />)}</div>;
  } else {
    body = <div className="mono" style={{ fontSize: 'var(--t-sm)' }}>{String(value)}</div>;
  }
  return (
    <div className="tk-prop" style={{ alignItems: 'flex-start' }}>
      <span className="tk-prop__k faint mono" style={{ fontSize: 'var(--t-micro)' }}>{label}</span>
      <div style={{ flex: 1, minWidth: 0 }}>{body}</div>
    </div>
  );
}

function StageCard({ stage, last }) {
  return (
    <div className="col">
      <div className="card card--pad">
        <div className="strong" style={{ marginBottom: 8 }}>{stage.title}</div>
        <div className="col gap1">
          <Field label="in" value={stage.input} />
          <Field label="out" value={stage.output} />
        </div>
        {stage.note && <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 6 }}>{stage.note}</div>}
      </div>
      {!last && <div className="faint mono" style={{ fontSize: 'var(--t-micro)', textAlign: 'center', margin: '4px 0' }}>feeds the next stage ↓</div>}
    </div>
  );
}

// ── stage progress row ────────────────────────────────────────────────────────
function StageRow({ s, i }) {
  return (
    <div className="row gap2" style={{ padding: '7px 0', borderBottom: '1px solid var(--hairline)' }}>
      <span className="row center" style={{ width: 20 }}>
        {s.status === 'running' ? <Spinner size={13} />
          : s.status === 'done' ? <Icon name="check" size={14} style={{ color: 'var(--success)' }} />
          : s.status === 'failed' ? <Icon name="x" size={14} style={{ color: 'var(--danger)' }} />
          : <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{i + 1}</span>}
      </span>
      <span className="strong" style={{ fontSize: 'var(--t-sm)', minWidth: 160 }}>{s.label}</span>
      <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{summarize(s)}</span>
    </div>
  );
}

// ── "Run AI Brain" — the write-path pipeline runner (target-only; no reference
//    screen — restyled onto the same phead/block/card/kpis language as the rest
//    of the port) ────────────────────────────────────────────────────────────
function BrainRun({ onExit }) {
  const [data, setData] = useState(null);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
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
      if (seenRunning.current && !s.running) {       // run finished (or force-stopped)
        setRunning(false);
        setStopping(false);
        getIntegrations().then(setData);
        getBrainTrace().then((t) => { if (t && !t.error) setTrace(t); });  // fresh random example each run
        return;
      }
    }
    pollTimer.current = setTimeout(pollLoop, 1500);
  };

  const onRun = async () => {
    setRunning(true);
    setStopping(false);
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

  const onStop = async () => {
    setStopping(true);
    const r = await stopBrain();
    if (!r.ok && r.status !== 'not_running') {
      setStopping(false);
      setError(r.message || 'Could not stop the build.');
    }
    // the poll loop will observe running:false (the stopped receipt) and reset `running`.
  };

  const counts = status?.counts || {};
  const stats = [
    { label: 'Raw records', value: data?.total_raw, accent: true },
    { label: 'Signals (clean)', value: counts.signal_clean ?? data?.signals },
    { label: 'Duplicates', value: counts.duplicates },
    { label: 'Dedup index', value: counts.dedup_index },
  ];

  return (
    <div className="view">
      <div className="view__pad view__pad--wide fade-in" style={{ maxWidth: 1100 }}>
        <div className="phead">
          <div className="phead__title">
            <div className="eyebrow">WRITE PATH · KNOWLEDGE GRAPH</div>
            <h1>Run the AI Brain</h1>
            <p className="faint" style={{ maxWidth: 640, lineHeight: 1.6, marginTop: 6 }}>
              The complete write path over <strong className="strong">{fmt(data?.total_raw)}</strong> raw records — dedup, embed, route, extract across the S / H / T lanes, verify, resolve, write to the graph, then topics. 15 stages, end to end. Watch each stage report its real numbers, then trace a single record through the brain.
            </p>
          </div>
          <div className="row gap2">
            {/* history first (wherever you came from), the old hardcoded tab flip as the fallback */}
            <Button variant="ghost" icon="chevLeft" onClick={() => navBack(onExit)}>Integrations</Button>
            <div className="col gap1" style={{ alignItems: 'flex-end' }}>
              <div className="row gap1">
                {running && (
                  <Button variant="danger" pill onClick={onStop} disabled={stopping}
                          icon={stopping ? <Spinner size={14} /> : 'x'} title="Force-stop the build (safe — the next run is a clean rebuild)">
                    {stopping ? 'Stopping…' : 'Stop'}
                  </Button>
                )}
                <Button variant="accent" pill onClick={onRun} disabled={running} icon={running ? <Spinner size={14} /> : 'bolt'}>
                  {running ? 'Running…' : 'Run AI Brain'}
                </Button>
              </div>
              <span className="faint mono" style={{ fontSize: 'var(--t-micro)' }}>
                {running ? 'runs in the background — safe to leave' : '15 stages · a few minutes · runs in the background'}
              </span>
            </div>
          </div>
        </div>

        <div className="kpis" style={{ marginBottom: 18 }}>
          {stats.map((s) => (
            <div className="kpi" key={s.label}>
              <span className="kpi__l">{s.label}</span>
              <span className={`kpi__v${s.accent ? ' kpi__v--accent' : ''}`}>{fmt(s.value)}</span>
            </div>
          ))}
        </div>

        {error && (
          <div className="callout callout--danger" style={{ marginBottom: 16 }}><span>⚠️</span>{error}</div>
        )}

        {status?.stages?.length > 0 && (
          <div className="block">
            <div className="faint" style={{ fontSize: 'var(--t-sm)', marginBottom: 10 }}>
              {status.running ? 'Pipeline running…' : status.error ? 'Pipeline failed' : 'Pipeline complete'}
              {counts.raw != null && (
                <> {' · '}raw <strong className="strong">{fmt(counts.raw)}</strong> → dedup index <strong className="strong">{fmt(counts.dedup_index)}</strong> → clean <strong className="strong">{fmt(counts.signal_clean)}</strong> ({fmt(counts.duplicates)} dups)</>
              )}
            </div>
            <div className="col gap1">
              {status.stages.map((s, i) => <StageRow key={s.id} s={s} i={i} />)}
            </div>
            {status.error && <div className="callout callout--danger" style={{ marginTop: 10 }}><span>⚠️</span>{status.error}</div>}
          </div>
        )}

        {trace?.stages?.length > 0 && (
          <div className="block">
            <div className="row between" style={{ marginBottom: 10, alignItems: 'flex-start' }}>
              <div>
                <div className="eyebrow">DATA-FLOW WALKTHROUGH</div>
                <div className="strong" style={{ margin: '4px 0 2px' }}>Watch one record flow through the brain</div>
                <div className="faint" style={{ fontSize: 'var(--t-sm)' }}>A random example, traced stage by stage — what goes in, what comes out, and how each stage feeds the next.</div>
              </div>
              <Button size="sm" variant="ghost" icon={traceLoading ? <Spinner size={13} /> : 'refresh'} onClick={rollTrace} disabled={traceLoading}>
                {traceLoading ? 'Picking…' : 'Another example'}
              </Button>
            </div>
            <div className="row gap2" style={{ marginBottom: 12, alignItems: 'center' }}>
              <span className="row gap1" style={{ alignItems: 'center' }}><BrandLogo name={trace.integration} size={18} /><span className="strong">{trace.integration}</span></span>
              <Chip mono>route {trace.route}</Chip>
              <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{trace.label}</span>
            </div>
            <div className="col gap1">
              {trace.stages.map((s, i) => (
                <StageCard key={s.key} stage={s} last={i === trace.stages.length - 1} />
              ))}
            </div>
          </div>
        )}

        <div className="block__head row between" style={{ marginTop: 20, marginBottom: 12 }}>
          <span className="eyebrow">SOURCES</span>
          <span className="faint mono" style={{ fontSize: 'var(--t-micro)' }}>{(data?.integrations?.length ?? 18)} integrations · raw payloads</span>
        </div>
        <div className="ig-grid">
          {(data?.integrations || []).map((i) => (
            <div key={i.slug} className="card card--pad row between" style={{ alignItems: 'center' }}>
              <span className="row gap2" style={{ alignItems: 'center' }}>
                <BrandLogo name={i.slug} size={34} />
                <span className="col gap1">
                  <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{i.slug}</span>
                  <span className="faint mono" style={{ fontSize: 'var(--t-micro)' }}>{fmt(i.raw_count)} records</span>
                </span>
              </span>
              <span className="dot dot--success" title="Synced" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── root: Connect & Sync ⇄ Run AI Brain ─────────────────────────────────────────
export default function IntegrationsPage({ theme, onToggleTheme, deepLink, onConsumeDeepLink, onOpenChange, onSubChange }) {
  const [tab, setTab] = useState('connect');   // 'connect' | 'brain'
  // A /integrations/:slug deep-link must land on the Connect view (where the detail lives).
  useEffect(() => { if (deepLink?.slug) setTab('connect'); }, [deepLink]);

  useEffect(() => {
    if (tab !== 'brain') {
      clearShellNav('integrations');
      return undefined;
    }
    setShellNav({
      section: 'integrations',
      trail: [{ label: 'Run AI Brain' }],
      onRoot: () => setTab('connect'),
      back: { label: 'Integrations', onClick: () => setTab('connect') },
    });
    return () => clearShellNav('integrations');
  }, [tab]);

  return (
    // The contextual rail deliberately rises through the global TopBar.  Its wrappers must not
    // clip that 52px escape; the shell's main column remains the viewport clip boundary instead.
    <div className="view integrations-layout">
      <div className="integrations-layout__stage">
        {tab === 'connect' && (
          <div className="integrations-layout__pane">
            <IntegrationConnect onRunBrain={() => setTab('brain')} deepLink={deepLink} onConsumeDeepLink={onConsumeDeepLink} onOpenChange={onOpenChange} onSubChange={onSubChange} />
          </div>
        )}
        {tab === 'brain' && (
          <div className="integrations-layout__pane">
            {/* No rail. It held exactly two rows — "Connect & Sync" and "Run AI Brain" — i.e. a
                236px column spent on a two-way switch that already exists at both ends: the
                catalog header has a "Run AI Brain" button, and BrainRun leads with its own
                "← Integrations". */}
            <div className="ig-work" style={{ flex: 1, minHeight: 0 }}>
              <div className="grow" style={{ minHeight: 0, overflowY: 'auto' }}>
                <BrainRun onExit={() => setTab('connect')} />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
