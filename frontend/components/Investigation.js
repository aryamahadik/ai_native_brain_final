'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { fetchNode } from '@/lib/investigateStream';
import { AtmosThinkingMark } from './AtmosThinkingMark';
import InvSpinner from './InvSpinner';
import { Icon } from '@/components/atmos-ui';

// Each pipeline stage gets its own clean monochrome line-icon in the timeline — mapped onto
// the shared atmos-ui sprite set (`Icon` / ATMOS_ICONS) so the RJR trace matches every other
// reasoning timeline in the app (`.trace` / `.tstep`, app/styles/views.css).
const STAGE_ICON = {
  compass: 'target', database: 'db', split: 'share', target: 'target', lightbulb: 'bolt',
  network: 'share', ruler: 'chart', gavel: 'flag', 'share-nodes': 'share', brain: 'ai',
  'scale-balanced': 'flag', 'file-pen': 'edit', 'magnifying-glass': 'search',
  'compass-expand': 'target', clock: 'clock', flow: 'layers', 'chart-bar': 'chart',
  default: 'dots',
};

function StageIcon({ name }) {
  return <Icon name={STAGE_ICON[name] || STAGE_ICON.default} size={13} />;
}

function Chev({ open }) {
  return <Icon name="chevDown" size={13} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .18s' }} />;
}

// Pass / fail / neutral verdict mark (was "✓ / ✗ / ·").
function VerdictMark({ state, title }) {
  const name = state === 'ok' ? 'check' : state === 'bad' ? 'x' : 'dots';
  const cls = state === 'ok' ? 'ro-claim--ok' : state === 'bad' ? 'ro-claim--hedge' : '';
  return <span className={cls} title={title}><Icon name={name} size={12} /></span>;
}

const CONF_CLASS = { high: 'tbadge--good', medium: 'tbadge--warn', low: 'tbadge--bad' };
const THINK_PLACEHOLDER = 'Thinking through how to investigate this…';

/** Viz-building stages stream AFTER the cited answer (Claude Code-style tool timeline). */
export function isVizStage(stage) {
  const k = stage?.stage || '';
  return k === 'visualize' || k.startsWith('viz_');
}

export function filterVizStages(stages) {
  return (stages || []).filter(isVizStage);
}

export function filterMainStages(stages) {
  return (stages || []).filter((s) => s.stage !== 'route' && !isVizStage(s));
}

const VIZ_STAGE_ORDER = [
  'viz_plan', 'viz_timeline', 'viz_flow', 'viz_impact', 'viz_graph', 'viz_theories', 'viz_ready',
];

function isThinkWaiting(stage) {
  if (!stage) return true;
  const cot = stage.cot || '';
  return stage.status === 'running' && (!cot || cot === THINK_PLACEHOLDER);
}

function shouldShowWaitMark(stages) {
  const visible = stages.filter((s) => s.stage !== 'route');
  const routeKnown = visible.some((s) => ['decompose', 'retrieve', 'think'].includes(s.stage));
  if (!routeKnown) return true;   // before the route resolves, show the wait mark
  // (the 'think' stage was removed in the gpt-oss swap) — once any real stage is in, stop waiting.
  if (visible.some((s) => s.stage !== 'think')) return false;
  return isThinkWaiting(visible.find((s) => s.stage === 'think'));
}
// Remember completed typewriter reveals so toggling the dropdown never replays them.
const _twDone = new Set();

// Word-by-word reveal — makes thinking text feel generated, not pasted in.
function useTypewriter(text, enabled, fresh = false) {
  const already = text && !fresh && _twDone.has(text);
  const shouldAnimate = enabled && !already;
  const [shown, setShown] = useState(shouldAnimate ? '' : (text || ''));
  const doneRef = useRef(!shouldAnimate);
  const prevRef = useRef(text);

  useEffect(() => {
    if (!shouldAnimate) { setShown(text || ''); doneRef.current = true; return; }
    if (!text) { setShown(''); return; }
    if (text !== prevRef.current) { prevRef.current = text; doneRef.current = false; setShown(''); }
    if (doneRef.current) { setShown(text); return; }
    const tokens = text.split(/(\s+)/);
    const total = tokens.length;
    if (!total) { setShown(text); doneRef.current = true; _twDone.add(text); return; }
    const step = Math.max(1, Math.ceil(total / 110));
    let i = 0;
    const id = setInterval(() => {
      i += step;
      if (i >= total) {
        setShown(text); doneRef.current = true; _twDone.add(text); clearInterval(id);
      } else setShown(tokens.slice(0, i).join(''));
    }, 22);
    return () => clearInterval(id);
  }, [text, shouldAnimate]);

  return { shown, typing: shouldAnimate && !doneRef.current && shown !== text };
}

/** True when a stage's cot + summary have finished typing (or there's nothing left to type). */
function stageProseIdle(stage, live, isFrontier, cot, summary, cotTyping, cotShown, sumTyping, sumShown) {
  if (!live || !isFrontier) return true;
  if (stage.status === 'running' && !cot && !summary) return false;
  if (cot && (cotTyping || cotShown !== cot)) return false;
  if (summary) {
    if (cot && cotShown !== cot) return false;
    if (sumTyping || sumShown !== summary) return false;
  }
  return true;
}

// tiny markdown: **bold** + paragraphs
function MD({ text }) {
  if (!text) return null;
  return (
    <>
      {String(text).split(/\n{2,}/).map((para, i) => (
        <p key={i} className="tstep__detail" style={{ marginTop: i ? 8 : 0 }}>
          {para.split(/(\*\*[^*]+\*\*)/g).map((seg, j) =>
            seg.startsWith('**') && seg.endsWith('**')
              ? <strong key={j}>{seg.slice(2, -2)}</strong>
              : <span key={j}>{seg}</span>)}
        </p>
      ))}
    </>
  );
}

function Bar({ value, max = 1 }) {
  const pct = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  return <span className="bar bar--thin" style={{ width: 60, display: 'inline-block' }}><span className="bar__fill" style={{ width: `${pct}%` }} /></span>;
}

// ── shared renderers for the telemetry scan + agent exploration ──────────────
function EventBreakdown({ ev }) {
  if (!ev || !ev.total_events) return null;
  return (
    <div className="ro ro-barlist">
      <div className="ro__h" style={{ flexWrap: 'wrap', gap: 10 }}>
        <span><b style={{ color: 'var(--text-strong)' }}>{ev.total_events}</b> events</span>
        <span><b style={{ color: 'var(--text-strong)' }}>{ev.distinct_actors}</b> distinct users</span>
        <span><b style={{ color: 'var(--danger)' }}>{ev.failure_events}</b> failed</span>
        <span><b style={{ color: 'var(--success)' }}>{ev.success_events}</b> succeeded</span>
        {ev.failure_actor_count > 0 &&
          <span><b style={{ color: 'var(--text-strong)' }}>{ev.failure_actor_count}</b> users hit a failure</span>}
      </div>

      {ev.version_breakdown?.length > 0 && (
        <div style={{ padding: '9px 11px' }}>
          <div className="ro__h" style={{ border: 0, padding: 0, marginBottom: 6 }}>By version</div>
          <table className="tbl tbl--flush">
            <thead><tr><th>version</th><th>events</th><th>failed</th><th>succeeded</th><th>fail %</th></tr></thead>
            <tbody>
              {ev.version_breakdown.map((v, i) => (
                <tr key={i}>
                  <td className="mono">{v.version}</td><td className="td-num">{v.total}</td>
                  <td className="td-num" style={{ color: 'var(--danger)' }}>{v.failure}</td>
                  <td className="td-num" style={{ color: 'var(--success)' }}>{v.success}</td>
                  <td className="td-right"><span className="tbadge tbadge--bad">{v.failure_pct}%</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {ev.top_errors?.length > 0 && (
        <div style={{ padding: '9px 11px', borderTop: '1px solid var(--hairline)' }}>
          <div className="ro__h" style={{ border: 0, padding: 0, marginBottom: 6 }}>Top errors</div>
          {ev.top_errors.map((e, i) => (
            <div className="ro-msg" key={i} style={{ padding: '5px 0' }}>
              <span className="ro-msg__t">{e.message}</span>
              <span className="ro-msg__meta">×{e.count}</span>
            </div>
          ))}
        </div>
      )}

      {ev.top_affected_actors?.length > 0 && (
        <div style={{ padding: '9px 11px', borderTop: '1px solid var(--hairline)' }}>
          <div className="ro__h" style={{ border: 0, padding: 0, marginBottom: 6 }}>Most-affected users</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {ev.top_affected_actors.map((a, i) => (
              <span className="tcode" key={i}>{a.actor} · {a.failures}×</span>
            ))}
          </div>
        </div>
      )}

      {ev.by_event_name?.length > 0 && (
        <div style={{ padding: '9px 11px', borderTop: '1px solid var(--hairline)' }}>
          <div className="ro__h" style={{ border: 0, padding: 0, marginBottom: 6 }}>By event</div>
          {ev.by_event_name.slice(0, 8).map((r, i) => (
            <div className="tbar" key={i}>
              <span>{r.key}</span>
              <Bar value={r.count} max={ev.total_events} /><b>{r.count}</b>
            </div>
          ))}
        </div>
      )}

      {ev.sample_failures?.length > 0 && (
        <div style={{ padding: '9px 11px', borderTop: '1px solid var(--hairline)' }}>
          <div className="ro__h" style={{ border: 0, padding: 0, marginBottom: 6 }}>Sample failing events</div>
          {ev.sample_failures.slice(0, 6).map((s, i) => (
            <div className="ro-msg" key={i} style={{ padding: '5px 0' }}>
              <span className="ro-msg__who">{s.integration}</span>
              <ExpandableNode id={s.id} className="cite" title="Open record">
                {s.name}{s.version ? ` · ${s.version}` : ''}{s.actor ? ` · ${s.actor}` : ''}
              </ExpandableNode>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const TOOL_LABEL = {
  schema: 'inspected the schema', search: 'searched by meaning', get_node: 'opened a record',
  neighbors: 'walked the edges', find_path: 'traced a path', aggregate_events: 'counted events',
};

function AgentTrace({ agent }) {
  if (!agent || (!agent.summary && !(agent.findings || []).length && !(agent.steps || []).length)) return null;
  return (
    <div>
      {agent.summary && <p className="tstep__detail">{agent.summary}</p>}
      {agent.findings?.length > 0 && (
        <>
          <div className="ro__h" style={{ border: 0, padding: '9px 0 6px' }}>What it grounded</div>
          <ul className="ro ro-checks" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {agent.findings.map((f, i) => (
              <li className="ro-check" key={i}>
                <VerdictMark state="ok" />
                <span>{f.observation}</span>
                {(f.node_ids || []).map((nid, j) => (
                  <ExpandableNode key={j} id={nid} className="cite">open</ExpandableNode>
                ))}
              </li>
            ))}
          </ul>
        </>
      )}
      {agent.steps?.length > 0 && (
        <>
          <div className="ro__h" style={{ border: 0, padding: '9px 0 6px' }}>Exploration trace</div>
          <ol className="ro ro-plan">
            {agent.steps.map((s, i) => (
              <li key={i}>
                <span>{TOOL_LABEL[s.tool] || s.tool}</span>
                {s.input && Object.keys(s.input).length > 0 &&
                  <span className="tstep__tool" style={{ marginLeft: 6 }}>{Object.values(s.input).join(', ')}</span>}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

// ── per-stage detail renderers ───────────────────────────────────────────────
function StageDetail({ stage }) {
  const d = stage.detail || {};
  switch (stage.stage) {
    case 'events':
      return <EventBreakdown ev={d} />;
    case 'agent':
      return <AgentTrace agent={d} />;
    case 'route':
      return <div className="tstep__detail"><b>route</b> {d.route} · <span className="tstep__tool">{d.reason}</span></div>;
    case 'decompose':
      return (
        <ol className="ro ro-plan">
          {(d.sub_questions || []).map((q, i) => <li key={i}>{q}</li>)}
        </ol>
      );
    case 'scope':
      return (
        <div>
          <div className="ro__h" style={{ border: 0, padding: 0, marginBottom: 6 }}>Topics entered</div>
          {(d.topics || []).map((t, i) => (
            <div className="tbar" key={i}>
              <span className="tcode">{t.node_type}</span>
              <span style={{ flex: 1, color: 'var(--text-2)' }}>{t.label}</span>
              <Bar value={t.cosine} /><b>{t.cosine?.toFixed?.(2)}</b>
            </div>
          ))}
          <div className="ro__h" style={{ border: 0, padding: '9px 0 6px' }}>Anchor entities</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(d.anchors?.entities || []).map((e, i) => <span className="tcode" key={i}>{e.label}</span>)}
          </div>
          <div className="tstep__detail" style={{ marginTop: 8 }}>{d.scope_size} records in scope</div>
        </div>
      );
    case 'hypotheses_prelim':
      return (
        <ul className="ro ro-checks" style={{ listStyle: 'none', margin: 0, padding: '9px 11px' }}>
          {(d.hypotheses || []).map((h) => <li key={h.id} style={{ padding: '3px 0' }}><b>{h.id}</b> {h.text}</li>)}
        </ul>
      );
    case 'recall':
      return (
        <div>
          <div className="tstep__detail">{d.candidates} candidate records (before evidence gates)</div>
          {d.hybrid_recall?.mode && (
            <div className="tstep__detail" style={{ color: 'var(--text-3)', marginTop: 5 }}>
              Hybrid traversal · {d.hybrid_recall.ppr_candidates || 0} graph paths · {d.hybrid_recall.semantic_ranked || 0} semantic text units · {d.hybrid_recall.lexical_matches || 0} literal matches · {d.hybrid_recall.priority_reserves || 0} source reserves
            </div>
          )}
          {(d.per_subquestion || []).slice(0, 4).map((p, i) => (
            <div key={i} style={{ marginTop: 8 }}>
              <div className="tstep__tool">{p.q}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                {(p.top || []).slice(0, 4).map((n, j) =>
                  <span className="tcode" key={j}>{n.label}</span>)}
              </div>
            </div>
          ))}
        </div>
      );
    case 'score':
      return <div className="tstep__detail">scorer <b>{d.scorer}</b> · {d.scored} candidates rated (reproducible)</div>;
    case 'jury': {
      const s = d.stats || {};
      return (
        <div>
          <div className="ro__h" style={{ border: 0, padding: 0, gap: 12, flexWrap: 'wrap' }}>
            <span>{s.judged} judged</span><span>→ {s.passed_ml} cleared ML</span>
            <span>→ {s.passed_consensus} consensus</span><span style={{ color: 'var(--text-strong)' }}>→ {s.survivors} survivors</span>
          </div>
          <div className="ro__h" style={{ border: 0, padding: '9px 0 6px' }}>Grounded survivors</div>
          {(d.survivors || []).slice(0, 12).map((sv, i) => (
            <div className="ro-msg" key={i} style={{ padding: '5px 0', alignItems: 'flex-start' }}>
              <span className="mono" style={{ color: 'var(--accent)' }}>{sv.ml?.toFixed?.(2)}</span>
              <span className="ro-msg__t" style={{ whiteSpace: 'normal' }}>{sv.label}</span>
              {sv.verdict && Object.keys(sv.verdict).length > 0 &&
                <span className="ro-msg__meta">{Object.entries(sv.verdict).map(([k, v]) => `${k}:${v}`).join(' ')}</span>}
              {sv.span && <span className="tstep__detail" style={{ flexBasis: '100%' }}>“{sv.span}”</span>}
            </div>
          ))}
        </div>
      );
    }
    case 'hypothesize':
      return (
        <div>
          {d.causal_status === 'hypothesis_only' && (
            <div className="tstep__detail" style={{ color: 'var(--warn)', marginBottom: 9 }}>
              <b>Hypothesis only.</b> {d.reasons?.join('; ') || 'The final evidence gate did not verify a causal conclusion.'}
            </div>
          )}
          {(d.hypotheses || []).map((h) => (
            <div className="tstep__detail" key={h.id} style={{ marginBottom: 8 }}>
              <span className={`tbadge ${CONF_CLASS[h.assessment] || 'tbadge--muted'}`} style={{ marginRight: 6 }}>{(h.assessment || '').replace('_', ' ')}</span>
              <b>{h.id}</b> {h.statement}
              {(h.for?.length || h.against?.length) ?
                <div className="tstep__tool" style={{ marginTop: 3 }}>for: {(h.for || []).join(', ') || ''} · against: {(h.against || []).join(', ') || ''}</div> : null}
            </div>
          ))}
          {d.timeline?.length > 0 && (
            <>
              <div className="ro__h" style={{ border: 0, padding: '9px 0 6px' }}>Timeline</div>
              {d.timeline.map((r, i) => (
                <div className="ro-msg" key={i} style={{ padding: '5px 0' }}>
                  <span className="ro-msg__meta" style={{ marginLeft: 0 }}>{r.time}</span>
                  <span className="tcode">{r.source}</span><span className="ro-msg__t">{r.label}</span>
                </div>
              ))}
            </>
          )}
        </div>
      );
    case 'debate':
      return (
        <div className="tstep__detail">
          {d.causal_status === 'hypothesis_only' && (
            <p style={{ color: 'var(--warn)' }}><b>Verdict withheld.</b> {(d.reasons || []).join('; ')}</p>
          )}
          {d.pm_view && <p><b>PM lens.</b> {d.pm_view}</p>}
          {d.eng_view && <p><b>Engineer lens.</b> {d.eng_view}</p>}
          {(d.counter_evidence || []).length > 0 &&
            <p><b>Counter-evidence.</b> {d.counter_evidence.join('; ')}</p>}
          {d.missing_data && <p style={{ color: 'var(--warn)' }}><b>Missing:</b> {d.missing_data}</p>}
        </div>
      );
    case 'synthesize': {
      const g = d.grounding || {};
      return <div className="tstep__detail">{d.causal_status === 'hypothesis_only' && <><b style={{ color: 'var(--warn)' }}>hypothesis only</b> · </>}confidence <b>{d.confidence}</b> · NLI grounding {g.entailed}/{g.checked}
        {g.pass_rate != null && ` (${Math.round(g.pass_rate * 100)}%)`}</div>;
    }
    case 'visualize':
    case 'viz_plan':
    case 'viz_timeline':
    case 'viz_flow':
    case 'viz_impact':
    case 'viz_graph':
    case 'viz_theories':
    case 'viz_ready':
      return (
        <div>
          {d.tool && <div className="tstep__detail">tool <b>{d.tool}</b></div>}
          {(d.planned || []).length > 0 && (
            <>
              <div className="ro__h" style={{ border: 0, padding: '9px 0 6px' }}>Planned views</div>
              <ul className="ro ro-plan">
                {(d.planned || []).map((p, i) => (
                  <li key={i}>{p.progress || p.label} <span className="tstep__tool">({p.type})</span></li>
                ))}
              </ul>
            </>
          )}
          {d.panel && (
            <div className="tstep__detail">built <b>{d.panel.type}</b>{d.panel.title ? ` — ${d.panel.title}` : ''}</div>
          )}
          {(d.visualizations || []).length > 0 && (
            <>
              <div className="ro__h" style={{ border: 0, padding: '9px 0 6px' }}>Ready</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {(d.visualizations || []).map((v, i) => (
                  <span className="tbadge tbadge--good" key={i}>{v.type || v.id}</span>
                ))}
              </div>
            </>
          )}
        </div>
      );
    case 'retrieve':
      return (
        <div>{(d.hits || []).map((h, i) =>
          <div className="ro-msg" key={i} style={{ padding: '5px 0' }}><span className="tcode">{h.integration}</span>
            <span className="ro-msg__t">{h.label}</span></div>)}</div>
      );
    default:
      return d && Object.keys(d).length
        ? <pre className="ro-code__b" style={{ padding: '9px 11px', fontSize: 10.5 }}>{JSON.stringify(d, null, 2)}</pre> : null;
  }
}

// Plain thinking prose — no timeline node, just the text above the stage list.
function ThinkText({ stage, live, onThinkBusy }) {
  const running = stage.status === 'running';
  const cot = stage.cot || '';
  const isPlaceholder = !cot || cot === THINK_PLACEHOLDER;
  const hasRealCot = !isPlaceholder;
  const animate = live && hasRealCot;
  const { shown, typing } = useTypewriter(cot, animate);
  const stillActive = running || (live && hasRealCot && typing);

  useEffect(() => {
    if (!live) return;
    onThinkBusy?.(stillActive);
  }, [live, stillActive, onThinkBusy]);

  if (!hasRealCot) return null;

  return (
    <div className="tstep__detail" style={{ marginBottom: 10 }}>
      <MD text={animate ? shown : cot} />
      {typing && <span className="thinking"><i /><i /><i /></span>}
    </div>
  );
}

function StageCard({ stage, live = false, stageIndex = 0, onProseIdle, isFrontier = false, last = false }) {
  const [open, setOpen] = useState(false);
  const animate = live && isFrontier;
  const running = stage.status === 'running' || (live && isFrontier && stage.status !== 'done');
  const hasDetail = stage.detail && Object.keys(stage.detail).length > 0;
  const prog = stage.progress;
  // Coerce to strings: a stage event must never white-screen the timeline if the
  // backend ever sends a non-string cot/summary (these render directly as React children).
  const cot = typeof stage.cot === 'string' ? stage.cot : '';
  const summary =
    typeof stage.summary === 'string' && stage.summary && stage.summary !== cot ? stage.summary : null;

  const { shown: cotShown, typing: cotTyping } = useTypewriter(cot, animate && !!cot, live);
  const cotComplete = !cot || (!cotTyping && cotShown === cot);
  const { shown: sumShown, typing: sumTyping } = useTypewriter(
    summary || '',
    animate && !!summary && cotComplete,
    live,
  );
  const proseIdle = stageProseIdle(
    stage, live, isFrontier, cot, summary, cotTyping, cotShown, sumTyping, sumShown,
  );

  useEffect(() => {
    if (!live || !onProseIdle || !isFrontier) return;
    onProseIdle(stageIndex, proseIdle);
  }, [live, onProseIdle, stageIndex, proseIdle, isFrontier]);

  // Live streaming reasoning (e.g. the synth step): keep the box pinned to the latest line.
  const cotRef = useRef(null);
  useEffect(() => {
    if (stage.status === 'running' && cotRef.current) {
      cotRef.current.scrollTop = cotRef.current.scrollHeight;
    }
  }, [cot, stage.status]);

  const cls = ['tstep', `tstep--${running ? 'run' : 'done'}`];

  return (
    <div className={cls.join(' ')} data-step>
      <div className="tstep__rail">
        <span className="tstep__dot">{running ? <InvSpinner size={13} /> : <StageIcon name={stage.icon} />}</span>
        {!last && <span className="tstep__line" />}
      </div>
      <div className="tstep__body">
        <button
          type="button"
          className="tstep__top"
          style={{ background: 'none', border: 0, padding: 0, width: '100%', textAlign: 'left', cursor: hasDetail ? 'pointer' : 'default' }}
          onClick={() => hasDetail && setOpen((o) => !o)}
          disabled={!hasDetail}
        >
          <span className="tstep__name">{stage.title}</span>
          {stage.detail?.causal_status === 'hypothesis_only' &&
            <span className="tbadge tbadge--warn" style={{ marginLeft: 7 }}>hypothesis only</span>}
          {prog && prog.total ? (
            <span className="tstep__tool" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Bar value={prog.done} max={prog.total} />{prog.done}/{prog.total}</span>
          ) : null}
          <span className="tstep__ms">{stage.t?.toFixed?.(1)}s</span>
          {hasDetail && <Chev open={open} />}
        </button>
        {cot && (
          <div ref={cotRef} className="tstep__detail">
            {/* A running stage's cot is ALREADY streaming from the backend — render it directly
                (no per-update typewriter reset, which was the stutter). Done stages reveal normally. */}
            {stage.status === 'running' ? cot : (animate ? cotShown : cot)}
            {animate && cotTyping && stage.status !== 'running' && <span className="thinking"><i /><i /><i /></span>}
          </div>
        )}
        {summary && (!cot || cotComplete) && (
          <div className="tstep__sub" style={{ display: 'block', marginTop: 4 }}>
            <Icon name="check" size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
            {animate ? sumShown : summary}
            {animate && sumTyping && <span className="thinking"><i /><i /><i /></span>}
          </div>
        )}
        {open && hasDetail && <div className="tstep__out"><StageDetail stage={stage} /></div>}
      </div>
    </div>
  );
}

function EvidenceItem({ c }) {
  const [open, setOpen] = useState(false);
  const state = c.entailed === true ? 'ok' : c.entailed === false ? 'bad' : 'dim';
  return (
    <li className="ro-check" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <VerdictMark state={state} title={c.nli_score != null ? `NLI ${c.nli_score}` : undefined} />
        <span>{c.claim}</span>
        {c.cite && (
          <button
            type="button"
            className="cite"
            onClick={() => c.node_id && setOpen((o) => !o)}
            disabled={!c.node_id}
          >{c.cite}</button>
        )}
      </div>
      {open && c.node_id && <NodeDetailInline nodeId={c.node_id} />}
    </li>
  );
}

// Collect a handful of readable scalar fields from a raw payload (≤2 levels deep) — so a
// structured signal with no narrative text (an amplitude event, a stripe charge) still
// shows its real values: user_id, event_type, version, error, amount, etc.
const _SKIP_FIELD = /^(\$|uuid$|insert_id$|_id$|id$|object$|api_version$|livemode$|pending_webhooks$|content_hash$)/i;
function readableFields(obj, depth = 0, prefix = '', out = []) {
  if (!obj || typeof obj !== 'object' || depth > 2 || out.length >= 18) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (out.length >= 18) break;
    if (_SKIP_FIELD.test(k)) continue;
    if (v == null || v === '') continue;
    if (typeof v === 'object' && !Array.isArray(v)) {
      readableFields(v, depth + 1, prefix ? `${prefix}.${k}` : k, out);
    } else if (Array.isArray(v)) {
      if (v.length && typeof v[0] !== 'object') out.push([prefix ? `${prefix}.${k}` : k, v.slice(0, 6).join(', ')]);
    } else {
      out.push([prefix ? `${prefix}.${k}` : k, String(v).slice(0, 120)]);
    }
  }
  return out;
}

// Inline, expandable node detail — opens in place (a dropdown), not a floating modal.
// Shows the record's text OR its real structured fields, its facts, and what it links to.
function NodeDetailInline({ nodeId }) {
  const [data, setData] = useState(undefined);
  useEffect(() => {
    let alive = true;
    setData(undefined);
    fetchNode(nodeId).then((d) => { if (alive) setData(d || null); });
    return () => { alive = false; };
  }, [nodeId]);

  if (data === undefined) return <div className="tstep__detail" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><InvSpinner size={13} /> loading…</div>;
  if (!data || data.error || (!data.node && !data.source)) return <div className="tstep__detail">No detail available.</div>;

  const node = data.node || {};
  const src = data.source || {};
  const facts = data.facts || [];
  const text = (src.normalized_text || '').trim();
  const fields = readableFields(src.payload || src.structured_fields || {});
  const nbrs = [...(data.outbound || []), ...(data.inbound || [])]
    .filter((e) => e && e.label).slice(0, 8);
  const meta = [node.integration, node.stream, node.entity_type || node.node_type].filter(Boolean).join(' · ');

  return (
    <div className="ro ro-page" style={{ marginTop: 6, width: '100%' }}>
      <div className="ro-page__h">{cleanLabel(node.label || nodeId)}</div>
      {meta && <div className="tstep__tool" style={{ padding: '4px 11px' }}>{meta}</div>}
      {text && <p className="ro-page__q">{text}</p>}
      {fields.length > 0 && (
        <div style={{ padding: '6px 11px', display: 'flex', flexDirection: 'column', gap: 3 }}>
          {fields.map(([k, v], i) => (
            <div className="ro-filter" key={i} style={{ display: 'flex', gap: 6, background: 'none', border: 0, padding: 0 }}>
              <span style={{ color: 'var(--text-3)' }}>{k}</span><span>{v}</span>
            </div>
          ))}
        </div>
      )}
      {facts.length > 0 && (
        <>
          <div className="ro__h" style={{ marginTop: 4 }}>Facts</div>
          {facts.slice(0, 8).map((f, i) => (
            <div className="ro-msg" key={i}>
              <span className="ro-msg__who">{String(f.predicate || '').replace(/_/g, ' ')}</span>
              <span className="ro-msg__t">{String(f.value)}</span>
            </div>
          ))}
        </>
      )}
      {nbrs.length > 0 && (
        <>
          <div className="ro__h">Connected to</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '8px 11px' }}>
            {nbrs.map((e, i) => (
              <span className="tcode" key={i}>{(e.edge_type || '').replace(/_/g, ' ').toLowerCase()} → {cleanLabel(e.label)}</span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// clean leaked markdown + clip a label (mirrors backend hygiene)
function cleanLabel(s) {
  return String(s || '').replace(/\*\*/g, '').replace(/__/g, '').trim().slice(0, 120);
}

// A clickable node trigger that expands its detail inline (dropdown), reusable anywhere.
function ExpandableNode({ id, className = 'cite', title, children }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className}
        onClick={() => id && setOpen((o) => !o)} disabled={!id} title={title}>
        {children}
      </button>
      {open && id && <NodeDetailInline nodeId={id} />}
    </>
  );
}

function Section({ title, count, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rail-sec" style={{ padding: '12px 0', borderBottom: '1px solid var(--hairline)' }}>
      <button
        type="button"
        className="rail-sec__h"
        style={{ background: 'none', border: 0, width: '100%', padding: 0, cursor: 'pointer' }}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="rail-sec__hl"><span className="rail-sec__caret"><Chev open={open} /></span><span className="eyebrow">{title}</span></span>
        {count != null && <span className="chip chip--mono">{count}</span>}
      </button>
      {open && <div className="rail-sec__body" style={{ marginTop: 10 }}>{children}</div>}
    </div>
  );
}

// The canonical investigation pipeline — used while LIVE to show the user what step is
// coming up next (so the timeline reveals as a flow, not a pile appearing out of nowhere).
const PIPELINE = [
  ['think', 'Thinking'],
  ['load', 'Loading the knowledge graph'],
  ['decompose', 'Breaking down the question'],
  ['scope', 'Picking the relevant topics'],
  ['hypotheses_prelim', 'Forming candidate explanations'],
  ['recall', 'Recalling connected evidence'],
  ['score', 'Scoring relevance'],
  ['jury', 'Convening the node jury'],
  ['events', 'Scanning behavioral & payment events'],
  ['bound', 'Bounding the evidence subgraph'],
  ['hypothesize', 'Reasoning over the evidence'],
  ['agent', 'Exploring the graph with tools'],
  ['debate', 'Pressure-testing the verdict'],
  ['synthesize', 'Writing the cited answer'],
];

function nextStepTitle(stages) {
  const visible = stages.filter((s) => s.stage !== 'route');
  if (!visible.length) return null;
  const seen = new Set(visible.map((s) => s.stage));
  // The lookup route has its own short pipeline (plan → retrieve) — never suggest the
  // investigation stages, which made a lookup look stuck on "Breaking down the question".
  if (seen.has('plan') || seen.has('retrieve')) {
    return seen.has('retrieve') ? null : 'Retrieving matching records';
  }
  const last = visible[visible.length - 1];
  if (last && last.status === 'running') return null;
  for (const [key, title] of PIPELINE) {
    if (key === 'think') continue; // LiveThinking header + A mark cover the think phase
    if (!seen.has(key)) return title;
  }
  return null;
}

// ── the plan timeline (used live while streaming AND inside the Thought dropdown) ──
// Minimum time each stage stays visible before the next one appears (flow, not burst).
const MIN_STAGE_MS = 850;

export function RjrTimeline({ stages = [], live = false, hidePending = false, onFlowComplete }) {
  const visible = filterMainStages(stages);
  const thinkStage = visible.find((s) => s.stage === 'think');
  const pipelineStages = visible.filter((s) => s.stage !== 'think');
  const pipelineLen = pipelineStages.length;
  const [thinkBusy, setThinkBusy] = useState(false);
  const [revealed, setRevealed] = useState(live ? 0 : pipelineLen);
  const [frontierIdle, setFrontierIdle] = useState(!live);
  const revealedAtRef = useRef(0);
  const advanceTimerRef = useRef(null);
  const flowDoneRef = useRef(false);
  const hasThink = !!thinkStage;
  const routeKnown = visible.some((s) => ['decompose', 'retrieve', 'think'].includes(s.stage));
  const isInvestigation = visible.some((s) => s.stage === 'decompose');
  const waitingForThink = live && isInvestigation && hasThink && thinkBusy;  // think removed → never blocks reveal now
  const blockReveal = !routeKnown || waitingForThink;

  // Non-live: show every stage immediately (collapsed Thought dropdown).
  useEffect(() => {
    if (!live) setRevealed(pipelineLen);
  }, [live, pipelineLen]);

  // Live: REAL-TIME — reveal stages the moment their events arrive (no reveal queue /
  // dwell theatre). Running cards stream the model's actual reasoning as it generates,
  // Claude-style; the old sequential reveal stalled the whole timeline behind any card
  // that was still running (which, with live stage CoT, is most of them).
  useEffect(() => {
    if (!live || blockReveal) return;
    if (pipelineLen > revealed) {
      setRevealed(pipelineLen);
      setFrontierIdle(false);
      revealedAtRef.current = Date.now();
    }
  }, [live, blockReveal, pipelineLen, revealed]);

  // Live: advance one stage at a time — frontier prose done + backend done + minimum dwell.
  const tryAdvance = useCallback(() => {
    if (!live || blockReveal || !frontierIdle || revealed === 0 || revealed >= pipelineLen) return;
    const current = pipelineStages[revealed - 1];
    if (current?.status === 'running') return;
    const elapsed = Date.now() - revealedAtRef.current;
    const go = () => {
      setRevealed((r) => r + 1);
      setFrontierIdle(false);
      revealedAtRef.current = Date.now();
    };
    if (elapsed >= MIN_STAGE_MS) go();
    else {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = setTimeout(go, MIN_STAGE_MS - elapsed);
    }
  }, [live, blockReveal, frontierIdle, revealed, pipelineLen, pipelineStages]);

  useEffect(() => {
    tryAdvance();
    return () => clearTimeout(advanceTimerRef.current);
  }, [tryAdvance]);

  // Wait until investigation pipeline (through synthesize) finishes before showing answer.
  useEffect(() => {
    flowDoneRef.current = false;
  }, [pipelineLen, onFlowComplete]);

  useEffect(() => {
    if (!live || !onFlowComplete || flowDoneRef.current || blockReveal) return;
    const pipelineReady = pipelineLen === 0 || (revealed >= pipelineLen && frontierIdle);
    const synth = pipelineStages[pipelineLen - 1];
    const synthReady = !synth || synth.stage !== 'synthesize' || synth.status === 'done';
    if (!pipelineReady || !synthReady) return;
    flowDoneRef.current = true;
    onFlowComplete();
  }, [live, onFlowComplete, blockReveal, revealed, pipelineLen, frontierIdle, pipelineStages]);

  const onProseIdle = useCallback((index, idle) => {
    if (!live) return;
    if (index === revealed - 1) setFrontierIdle(idle);
  }, [live, revealed]);

  const shownPipeline = live ? pipelineStages.slice(0, revealed) : pipelineStages;

  const upNext = live && !blockReveal && !hidePending && frontierIdle && revealed >= pipelineLen
    ? nextStepTitle(visible)
    : null;

  return (
    <>
      {thinkStage && <ThinkText stage={thinkStage} live={live} onThinkBusy={setThinkBusy} />}
      <div className="trace__body">
        {shownPipeline.map((s, i) => (
          <StageCard
            key={`${s.stage}-${i}`}
            stage={s}
            live={live}
            stageIndex={i}
            onProseIdle={onProseIdle}
            isFrontier={live && i === shownPipeline.length - 1}
            last={i === shownPipeline.length - 1 && !upNext}
          />
        ))}
        {live && upNext && (
          <div className="tstep tstep--wait" data-step>
            <div className="tstep__rail"><span className="tstep__dot"><InvSpinner size={13} /></span></div>
            <div className="tstep__body">
              <div className="tstep__top">
                <span className="tstep__name">{upNext}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

const VIZ_MIN_STAGE_MS = 850;

/** Live tool timeline for graph building — starts only after the cited answer typewriter finishes. */
export function LiveVizBuilding({ stages = [], startedAt, onComplete, running = true }) {
  const [open, setOpen] = useState(true);
  const startMs = startedAt || Date.now();
  const [elapsed, setElapsed] = useState(() => (Date.now() - startMs) / 1000);
  const raw = filterVizStages(stages);
  const ordered = [...raw].sort(
    (a, b) => VIZ_STAGE_ORDER.indexOf(a.stage) - VIZ_STAGE_ORDER.indexOf(b.stage),
  );
  const pipelineLen = ordered.length;
  const [revealed, setRevealed] = useState(0);
  const [frontierIdle, setFrontierIdle] = useState(false);
  const revealedAtRef = useRef(0);
  const advanceTimerRef = useRef(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (pipelineLen > 0 && revealed === 0) {
      setRevealed(1);
      setFrontierIdle(false);
      revealedAtRef.current = Date.now();
    }
  }, [pipelineLen, revealed]);

  const tryAdvance = useCallback(() => {
    if (!frontierIdle || revealed === 0 || revealed >= pipelineLen) return;
    const current = ordered[revealed - 1];
    if (current?.status === 'running') return;
    const elapsed = Date.now() - revealedAtRef.current;
    const go = () => {
      setRevealed((r) => r + 1);
      setFrontierIdle(false);
      revealedAtRef.current = Date.now();
    };
    if (elapsed >= VIZ_MIN_STAGE_MS) go();
    else {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = setTimeout(go, VIZ_MIN_STAGE_MS - elapsed);
    }
  }, [frontierIdle, revealed, pipelineLen, ordered]);

  useEffect(() => {
    tryAdvance();
    return () => clearTimeout(advanceTimerRef.current);
  }, [tryAdvance]);

  useEffect(() => {
    doneRef.current = false;
  }, [pipelineLen, onComplete]);

  useEffect(() => {
    if (!onComplete || doneRef.current || !pipelineLen) return;
    const last = ordered[pipelineLen - 1];
    const backendDone = last?.stage === 'viz_ready' && last?.status === 'done';
    if (!backendDone || revealed < pipelineLen || !frontierIdle) return;
    doneRef.current = true;
    onComplete();
  }, [onComplete, ordered, pipelineLen, revealed, frontierIdle]);

  const onProseIdle = useCallback((index, idle) => {
    if (index === revealed - 1) setFrontierIdle(idle);
  }, [revealed]);

  useEffect(() => {
    const base = startedAt || Date.now();
    setElapsed((Date.now() - base) / 1000);
    const id = setInterval(() => setElapsed((Date.now() - base) / 1000), 200);
    return () => clearInterval(id);
  }, [startedAt]);

  if (!running && !pipelineLen) return null;

  const shown = ordered.slice(0, revealed);

  if (!pipelineLen) {
    return (
      <div className="trace" style={{ margin: '10px 0' }}>
        <div className="tstep__detail" style={{ display: 'flex', alignItems: 'center', gap: 7 }}><InvSpinner size={12} /> Assembling visual summaries…</div>
      </div>
    );
  }

  return (
    <div className="trace" data-trace>
      <button type="button" className="trace__head"
        style={{ background: 'none', border: 0, width: '100%' }}
        onClick={() => setOpen((o) => !o)}>
        <span className="trace__logo"><Icon name="layers" size={15} /></span>
        <span className="trace__title">Building visual summaries…</span>
        <span className="trace__meta">{fmtSecs(elapsed)}</span>
      </button>
      {open && (
        <div className="trace__body" data-tracebody>
          {shown.map((s, i) => (
            <StageCard
              key={`${s.stage}-${i}`}
              stage={s}
              live
              stageIndex={i}
              onProseIdle={onProseIdle}
              isFrontier={i === shown.length - 1}
              last={i === shown.length - 1 && !(revealed >= pipelineLen && frontierIdle && ordered[pipelineLen - 1]?.status !== 'done')}
            />
          ))}
          {revealed >= pipelineLen && frontierIdle && ordered[pipelineLen - 1]?.status !== 'done' && (
            <div className="tstep tstep--wait" data-step>
              <div className="tstep__rail"><span className="tstep__dot"><InvSpinner size={13} /></span></div>
              <div className="tstep__body">
                <div className="tstep__top">
                  <span className="tstep__name">Next view…</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function fmtSecs(s) {
  if (s == null) return '';
  if (s < 1) return `${Math.round(s * 1000)}ms`;
  if (s < 60) return s < 10 ? `${s.toFixed(1)}s` : `${Math.round(s)}s`;
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return r ? `${m}m ${r}s` : `${m}m`;
}

// The collapsed "Thought for Xs ▾" header that expands to the full plan timeline —
// the Claude-style thinking box. Lives ABOVE the plain-text answer in a message.
export function RjrThinking({ investigation, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const stages = investigation?.stages || [];
  const secs = investigation?.thinkingSeconds ??
    stages.reduce((mx, s) => Math.max(mx, s.t || 0), 0);
  const label = secs ? `Thought for ${fmtSecs(secs)}` : 'Thought';
  return (
    <div className="trace" data-trace>
      <button
        type="button"
        className="trace__head"
        style={{ background: 'none', border: 0, width: '100%' }}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="trace__logo"><Icon name="ai" size={15} /></span>
        <span className="trace__title">{label}</span>
        <Icon name="chevDown" size={14} style={{ transform: open ? 'rotate(180deg)' : 'none', marginLeft: 'auto' }} />
      </button>
      {open && (
        <div className="trace__body" data-tracebody>
          <RjrTimeline stages={stages} />
          {filterVizStages(stages).length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div className="ro__h" style={{ border: 0, padding: '4px 0 8px' }}>Visual summaries</div>
              <RjrTimeline stages={filterVizStages(stages)} />
            </div>
          )}
          <RjrDetails result={investigation?.result} />
        </div>
      )}
    </div>
  );
}

// LIVE state — a "Thinking… {elapsed} ▾" dropdown (open by default) with the streaming
// timeline inside it and a ticking elapsed timer. Collapses into "Thought for Xs" (the
// RjrThinking above) once the investigation finishes.
export function LiveThinking({ stages = [], startedAt, onFlowComplete }) {
  const [open, setOpen] = useState(true);
  const startMs = startedAt || Date.now();
  const [elapsed, setElapsed] = useState(() => (Date.now() - startMs) / 1000);
  const timelineStages = filterMainStages(stages);
  const showWaitMark = shouldShowWaitMark(timelineStages);
  useEffect(() => {
    const base = startedAt || Date.now();
    setElapsed((Date.now() - base) / 1000);
    const id = setInterval(() => setElapsed((Date.now() - base) / 1000), 200);
    return () => clearInterval(id);
  }, [startedAt]);
  return (
    <div className="trace trace--live" data-trace>
      <button
        type="button"
        className="trace__head"
        style={{ background: 'none', border: 0, width: '100%' }}
        onClick={() => setOpen((o) => !o)}
      >
        <AtmosThinkingMark size={16} />
        <span className="trace__title">Thinking…</span>
        <span className="thinking"><i /><i /><i /></span>
        <span className="trace__meta">{fmtSecs(elapsed)}</span>
      </button>
      {open && (
        <div className="trace__body" data-tracebody>
          <RjrTimeline
            stages={timelineStages}
            live
            hidePending={showWaitMark}
            onFlowComplete={onFlowComplete}
          />
        </div>
      )}
    </div>
  );
}

// The grounded supporting evidence, rendered FLAT (no card). Lives inside the Thought
// dropdown. Every clickable record opens its detail INLINE (a dropdown), not a modal.
// Tracking metric (North-Star) — derived by the post-answer sidecar with the FULL math
// (formula + grounded num/den counts + the value computed at investigation time). Read-only
// preview here; the PM locks + tracks it in the initiative's Measure tab.
const METRIC_ROLE_LABEL = { northstar: 'North star', supporting: 'Supporting', external: 'External' };

function MetricMini({ m }) {
  if (!m || !m.metric_name) return null;
  const suit = m.suitability?.level;
  const external = m.role === 'external';
  const awaiting = external && m.status === 'awaiting_data';
  const dir = m.delta_direction;
  const dcol = dir === 'good' ? 'var(--success)' : dir === 'bad' ? 'var(--danger)' : 'var(--text-3, #888)';
  return (
    <div className={`ro ro-barlist${m.role === 'northstar' ? ' ro--ns' : ''}`} style={{ padding: 12 }}>
      <div className="row between" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span className="strong">
          {m.role && <span className="tbadge tbadge--muted" style={{ marginRight: 6 }}>{METRIC_ROLE_LABEL[m.role] || 'Metric'}</span>}
          {m.metric_name}
        </span>
        <span className="num" style={{ fontSize: 20, fontWeight: 700, color: 'var(--accent)' }}>{awaiting ? '—' : m.value_display}</span>
      </div>
      {m.delta_display && !awaiting && (
        <span className="tbadge" style={{ color: dcol, borderColor: dcol, marginTop: 4, display: 'inline-block' }}>{m.delta_display}</span>
      )}
      {m.definition && <p className="tstep__detail">{m.definition}</p>}
      <div style={{ margin: '6px 0' }}><code className="mono" style={{ fontSize: 11 }}>{m.formula}</code></div>
      {external ? (
        awaiting ? (
          <p className="tstep__detail">Awaiting external data — scrape a source to populate this metric.</p>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            <span className="tstep__tool"><b>Source</b> {(m.external_source || {}).tool || 'web scrape'}</span>
            <span className="tstep__tool"><b>Keywords</b> <i>{((m.external_source || {}).keywords || []).join(', ')}</i></span>
            {typeof (m.external_source || {}).corpus === 'number' && <span className="tstep__tool"><b>Corpus</b> {(m.external_source).corpus} · {(m.external_source).matched || 0} matched</span>}
          </div>
        )
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
          <span className="tstep__tool"><b>Numerator</b> {m.numerator?.count} <i>{(m.numerator?.events || []).join(' + ')}</i></span>
          {m.denominator && <span className="tstep__tool"><b>Denominator</b> {m.denominator?.count} <i>{(m.denominator?.events || []).join(' + ')}</i></span>}
        </div>
      )}
      {m.derivation_reasoning && <p className="tstep__detail">{m.derivation_reasoning}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        {suit && <span className="tbadge tbadge--muted">{suit.replace('_', ' ')}</span>}
        {m.confidence && <span className={`tbadge ${CONF_CLASS[m.confidence] || 'tbadge--muted'}`}>{m.confidence} confidence</span>}
        {(m.scope_integrations || []).map((s) => <span key={s} className="tcode">{s}</span>)}
        <span className="tstep__tool" style={{ marginLeft: 'auto' }}>→ lock &amp; track in Measure</span>
      </div>
    </div>
  );
}

// The metric SET (north-star + supporting + external) from a result's tracking_metric.metric_set,
// with a backward-compat shim (a lone tracking_metric → one north-star card).
function resultMetrics(result) {
  const tm = result && result.tracking_metric;
  if (!tm || !tm.metric_name) return [];
  const mset = tm.metric_set && typeof tm.metric_set === 'object' ? tm.metric_set : null;
  const defs = mset
    ? [mset.northstar, ...(mset.supporting || []), ...(mset.external ? [mset.external] : [])]
    : [{ ...tm, role: 'northstar', slot_id: 'main' }];
  return defs.filter((x) => x && x.metric_name);
}

export function RjrDetails({ result }) {
  if (!result) return null;
  const isLandscape = result.analysis_mode === 'landscape';
  const metrics = resultMetrics(result);
  const tm = metrics.length ? metrics[0] : null;
  const hasAny = result.evidence_chain?.length || (result.events && result.events.total_events) ||
    result.agent?.summary || result.hypotheses?.length || result.ruled_out?.length ||
    result.missing_data || result.subgraph?.nodes?.length || result.hits?.length || metrics.length;
  if (!hasAny && !(result.grounding && result.grounding.checked > 0)) return null;

  return (
    <div style={{ marginTop: 12 }}>
      {result.confidence && result.confidence !== 'none' && (
        <span className={`tbadge ${CONF_CLASS[result.confidence] || 'tbadge--muted'}`} style={{ marginBottom: 10, display: 'inline-block' }}>{result.confidence} confidence</span>
      )}

      {result.evidence_chain?.length > 0 && (
        <Section title={isLandscape ? 'Discussion themes' : 'Evidence chain'} count={result.evidence_chain.length}>
          <ul className="ro ro-checks" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {result.evidence_chain.map((c, i) => <EvidenceItem key={i} c={c} />)}
          </ul>
        </Section>
      )}

      {result.events && result.events.total_events > 0 && (
        <Section title="Measured impact (telemetry)"
          count={`${result.events.failure_events} failed · ${result.events.distinct_actors} users`}>
          <EventBreakdown ev={result.events} />
        </Section>
      )}

      {metrics.length > 0 && (
        <Section title={metrics.length > 1 ? 'Tracking metrics' : 'Tracking metric (North-Star)'}
          count={metrics.length > 1 ? `${metrics.length} metrics` : tm.value_display}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 10 }}>
            {metrics.map((m, i) => <MetricMini key={m.slot_id || i} m={m} />)}
          </div>
        </Section>
      )}

      {result.agent && (result.agent.summary || (result.agent.findings || []).length > 0) && (
        <Section title="Graph exploration (agent)"
          count={result.agent.steps?.length ? `${result.agent.steps.length} tool calls` : null}
          defaultOpen={false}>
          <AgentTrace agent={result.agent} />
        </Section>
      )}

      {result.hypotheses?.length > 0 && (
        <Section title="Hypotheses considered" count={result.hypotheses.length} defaultOpen={false}>
          {result.hypotheses.map((h) => (
            <div className="tstep__detail" key={h.id} style={{ marginBottom: 6 }}>
              <span className={`tbadge ${CONF_CLASS[h.assessment] || 'tbadge--muted'}`} style={{ marginRight: 6 }}>{(h.assessment || '').replace('_', ' ')}</span>
              <b>{h.id}</b> {h.statement}
            </div>
          ))}
        </Section>
      )}

      {result.ruled_out?.length > 0 && (
        <Section title="Ruled out" count={result.ruled_out.length} defaultOpen={false}>
          <ul className="ro ro-plan" style={{ listStyle: 'none' }}>
            {result.ruled_out.map((r, i) => <li key={i}><b style={{ color: 'var(--danger)' }}>✗ {r.hypothesis}</b> — {r.why}</li>)}
          </ul>
        </Section>
      )}

      {(result.missing_data || (result.counter_evidence || []).length > 0) && (
        <Section title="What I'm not sure about" defaultOpen={false}>
          {result.missing_data && <p className="tstep__detail"><b>Missing data:</b> {result.missing_data}</p>}
          {(result.counter_evidence || []).length > 0 &&
            <ul className="ro ro-plan">{result.counter_evidence.map((c, i) => <li key={i}>{c}</li>)}</ul>}
        </Section>
      )}

      {result.subgraph?.nodes?.length > 0 && (
        <Section title="Evidence graph"
          count={`${result.subgraph.nodes.length} records · ${result.subgraph.edges?.length || 0} links`}
          defaultOpen={false}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {result.subgraph.nodes.slice(0, 40).map((n, i) => (
              <ExpandableNode key={i} id={n.id} className="tcode">
                {n.integration ? `${n.integration}: ` : ''}{n.label}
              </ExpandableNode>
            ))}
          </div>
        </Section>
      )}

      {result.hits?.length > 0 && (
        <Section title="Matching records" count={result.hits.length}>
          {result.hits.map((h, i) => (
            <div className="ro-msg" key={i}><span className="ro-msg__who">{h.integration}</span>
              <ExpandableNode id={h.id} className="cite">{h.label}</ExpandableNode></div>
          ))}
        </Section>
      )}

      {result.grounding && result.grounding.checked > 0 && (
        <div className="tstep__detail" style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--hairline)' }}>
          NLI ground-check: {result.grounding.entailed}/{result.grounding.checked} claims entailed by their sources
          {result.caveat && <span style={{ color: 'var(--text-3)' }}> · {result.caveat}</span>}
        </div>
      )}
    </div>
  );
}

// Default export — the LIVE timeline while an investigation is streaming.
export default function Investigation({ stages = [], result = null, live = false }) {
  const isChat = result && result.route === 'chat';
  if (isChat) return <div className="msg__answer"><MD text={result.answer} /></div>;
  return (
    <div className="trace" data-trace>
      <RjrTimeline stages={stages} live={live} />
    </div>
  );
}
