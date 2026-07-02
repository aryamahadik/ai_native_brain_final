'use client';
import { useState, useEffect, useRef } from 'react';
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
    body = <span ></span>;
  } else if (Array.isArray(value)) {
    body = value.length
      ? <div >{value.map((x, i) => <span  key={i}>{itemStr(x)}</span>)}</div>
      : <span >none</span>;
  } else if (typeof value === 'object') {
    const entries = Object.entries(value);
    const deep = entries.some(([, v]) => v && typeof v === 'object' && !Array.isArray(v));
    body = deep
      ? <pre >{JSON.stringify(value, null, 2)}</pre>
      : <div >{entries.map(([k, v]) => <Field key={k} label={k} value={v} />)}</div>;
  } else {
    body = <div >{String(value)}</div>;
  }
  return <div ><span >{label}</span><div >{body}</div></div>;
}

function StageCard({ stage, last }) {
  return (
    <div >
      <div >
        <div >{stage.title}</div>
        <Field label="in" value={stage.input} />
        <Field label="out" value={stage.output} />
        {stage.note && <div >{stage.note}</div>}
      </div>
      {!last && <div >feeds the next stage ↓</div>}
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
    <div >
      <div >
        <span >{tab === 'brain' ? 'RUN AI BRAIN' : 'INTEGRATIONS'}</span>
        <div >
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

      <div >
        {tab === 'connect' && (
          <div >
            <IntegrationConnect />
          </div>
        )}
        {tab === 'brain' && (
        <div >
          <div >
            <div >
              <span >WRITE PATH · KNOWLEDGE GRAPH</span>
              <h1>Run the AI Brain</h1>
              <p  >
                The complete write path over <strong >{fmt(data?.total_raw)}</strong> raw records — dedup, embed, route, extract across the S / H / T lanes, verify, resolve, write to the graph, then topics. 15 stages, end to end. Watch each stage report its real numbers, then trace a single record through the brain.
              </p>
            </div>
            <div  >
              <Button variant="accent" pill onClick={onRun} disabled={running} icon={running ? <Spinner size={14} /> : 'bolt'}>
                {running ? 'Running…' : 'Run AI Brain'}
              </Button>
              <span  >15 stages · a few minutes</span>
            </div>
          </div>

          <div >
            {stats.map((s) => (
              <div key={s.label} >
                <span >{s.label}</span>
                <span >{fmt(s.value)}</span>
              </div>
            ))}
          </div>

          {error && (
            <div ><span >⚠️</span>{error}</div>
          )}

          {status?.stages?.length > 0 && (
            <div  >
              <div  >
                {status.running ? 'Pipeline running…' : status.error ? 'Pipeline failed' : 'Pipeline complete'}
                {counts.raw != null && (
                  <> {' · '}raw <strong >{fmt(counts.raw)}</strong> → dedup index <strong >{fmt(counts.dedup_index)}</strong> → clean <strong >{fmt(counts.signal_clean)}</strong> ({fmt(counts.duplicates)} dups)</>
                )}
              </div>
              <div >
                {status.stages.map((s, i) => (
                  <div key={s.id}  >
                    <span  >
                      {s.status === 'running' ? <Spinner size={13} />
                        : s.status === 'done' ? <Icon name="check" size={14}  />
                        : s.status === 'failed' ? <Icon name="x" size={14} />
                        : <span  >{i + 1}</span>}
                    </span>
                    <span  >{s.label}</span>
                    <span  >{summarize(s)}</span>
                  </div>
                ))}
              </div>
              {status.error && <div  ><span >⚠️</span>{status.error}</div>}
            </div>
          )}

          {trace?.stages?.length > 0 && (
            <div >
              <div >
                <div>
                  <div  >DATA-FLOW WALKTHROUGH</div>
                  <div  >Watch one record flow through the brain</div>
                  <div  >A random example, traced stage by stage — what goes in, what comes out, and how each stage feeds the next.</div>
                </div>
                <Button size="sm" icon={traceLoading ? <Spinner size={13} /> : 'refresh'} onClick={rollTrace} disabled={traceLoading}>
                  {traceLoading ? 'Picking…' : 'Another example'}
                </Button>
              </div>
              <div  >
                <span ><BrandLogo name={trace.integration} size={18} /><span >{trace.integration}</span></span>
                <Chip mono>route {trace.route}</Chip>
                <span  >{trace.label}</span>
              </div>
              <div >
                {trace.stages.map((s, i) => (
                  <StageCard key={s.key} stage={s} last={i === trace.stages.length - 1} />
                ))}
              </div>
            </div>
          )}

          <div  >
            <span >SOURCES</span>
            <span  >{(data?.integrations?.length ?? 18)} integrations · raw payloads</span>
          </div>
          <div >
            {(data?.integrations || []).map((i) => (
              <div key={i.slug}  >
                <span >
                  <BrandLogo name={i.slug} size={34} />
                  <span >
                    <span  >{i.slug}</span>
                    <span  >{fmt(i.raw_count)} records</span>
                  </span>
                </span>
                <span  title="Synced" />
              </div>
            ))}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
