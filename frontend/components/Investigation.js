'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import './Investigation.css';
import { fetchNode } from '@/lib/investigateStream';
import { AtmosThinkingMark } from './AtmosThinkingMark';
import InvSpinner from './InvSpinner';

// Each pipeline stage gets its own clean monochrome line-logo in the timeline.
const ICON_PATHS = {
  compass: <><circle cx="8" cy="8" r="6.2" /><path d="M10.6 5.4 7.2 7.2 5.4 10.6 8.8 8.8Z" /></>,
  database: <><ellipse cx="8" cy="4" rx="5" ry="2" /><path d="M3 4v8c0 1.1 2.24 2 5 2s5-.9 5-2V4" /><path d="M3 8c0 1.1 2.24 2 5 2s5-.9 5-2" /></>,
  split: <><path d="M8 14V9" /><path d="M8 9 4 3.5" /><path d="M8 9 12 3.5" /></>,
  target: <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.4" /></>,
  lightbulb: <><path d="M6.2 12.5h3.6" /><path d="M6.8 14.3h2.4" /><path d="M8 1.7a4.1 4.1 0 0 1 2.6 7.3c-.5.4-.6.8-.6 1.3H6c0-.5-.1-.9-.6-1.3A4.1 4.1 0 0 1 8 1.7Z" /></>,
  network: <><circle cx="3.6" cy="4.2" r="1.6" /><circle cx="12.4" cy="4.2" r="1.6" /><circle cx="8" cy="12" r="1.6" /><path d="M4.9 5.4 7.1 10.6M11.1 5.4 8.9 10.6M5.2 4.2h5.6" /></>,
  ruler: <><rect x="2.5" y="5.4" width="11" height="5.2" rx="1" /><path d="M5 5.4v2M7.5 5.4v2.6M10 5.4v2M12.2 5.4v2" /></>,
  gavel: <><circle cx="5.6" cy="6" r="1.9" /><circle cx="10.6" cy="6" r="1.9" /><path d="M2.5 13c0-1.9 1.4-3.1 3.1-3.1 1 0 1.9.4 2.4 1.1" /><path d="M9 11c.5-.7 1.4-1.1 2.4-1.1 1.7 0 3.1 1.2 3.1 3.1" /></>,
  'share-nodes': <><circle cx="4" cy="8" r="1.8" /><circle cx="12" cy="4" r="1.8" /><circle cx="12" cy="12" r="1.8" /><path d="M5.6 7.1 10.4 4.9M5.6 8.9 10.4 11.1" /></>,
  brain: <><path d="M8 3.4a2.1 2.1 0 0 0-3.9 1.1A2 2 0 0 0 2.8 8a2 2 0 0 0 1 2.7 1.9 1.9 0 0 0 2.1 1.8c.5.4 1.2.6 2.1.6" /><path d="M8 3.4a2.1 2.1 0 0 1 3.9 1.1A2 2 0 0 1 13.2 8a2 2 0 0 1-1 2.7 1.9 1.9 0 0 1-2.1 1.8c-.5.4-1.2.6-2.1.6" /><path d="M8 3.4v9.5" /></>,
  'scale-balanced': <><path d="M8 2.6v10.8M4.2 13.4h7.6" /><path d="M2.8 5.2h10.4" /><path d="M2.8 5.2 1.4 9h2.8L2.8 5.2ZM13.2 5.2 11.8 9h2.8L13.2 5.2Z" /></>,
  'file-pen': <><path d="M9 2.2H4.6A1.5 1.5 0 0 0 3.1 3.7v8.6a1.5 1.5 0 0 0 1.5 1.5h6.8a1.5 1.5 0 0 0 1.5-1.5V6.2Z" /><path d="M8.9 2.2v3.9h3.9" /><path d="M5.4 9h4M5.4 11h2.6" /></>,
  'magnifying-glass': <><circle cx="6.8" cy="6.8" r="4" /><path d="M9.8 9.8 13.6 13.6" /></>,
  'compass-expand': <><path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3" /></>,
  clock: <><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.8" /></>,
  flow: <><path d="M3.5 4h6M3.5 8h4M3.5 12h6" /><circle cx="12.5" cy="4" r="1.2" fill="currentColor" stroke="none" /><circle cx="10.5" cy="8" r="1.2" fill="currentColor" stroke="none" /><circle cx="12.5" cy="12" r="1.2" fill="currentColor" stroke="none" /></>,
  'chart-bar': <><path d="M3 12V8M6 12V5M9 12V9M12 12V4" /></>,
  // ── Traversal V2 stage logos (Phase 0 prep) — the card is already resilient to new
  //    stages (unknown icon → `default`); these give the V2 stages a proper logo the
  //    moment they stream (Phase 2+). The backend Emitter.stage(...) `icon` for each new
  //    stage is the key here: plan→"map", verify→"shield-check", execute→"network"
  //    (existing), coverage→"list-check", causal→"sitemap". Unused until V2 is on.
  map: <><path d="M2 4 6 2.5 10 4l4-1.5v9.5L10 13.5 6 12 2 13.5Z" /><path d="M6 2.5v9.5M10 4v9.5" /></>,
  'shield-check': <><path d="M8 2 3 4v4c0 3 2.2 5 5 6 2.8-1 5-3 5-6V4Z" /><path d="M5.8 8.2 7.3 9.7 10.6 6.4" /></>,
  'list-check': <><path d="M6 4.5h7M6 8h7M6 11.5h7" /><path d="M2.6 4.2 3.4 5 4.8 3.4M2.6 7.7 3.4 8.5 4.8 6.9" /></>,
  sitemap: <><rect x="6" y="2" width="4" height="3" rx="0.6" /><rect x="2" y="11" width="4" height="3" rx="0.6" /><rect x="10" y="11" width="4" height="3" rx="0.6" /><path d="M8 5v3M4 11V8h8v3" /></>,
  default: <circle cx="8" cy="8" r="1.6" />,
};

// Stages whose meaning maps cleanly to a mounted sprite icon → reuse the sprite so the
// timeline aligns with the rest of the product. The remaining stages (split, lightbulb,
// gavel, scale-balanced, compass-expand, brain, network, ruler, …) keep their bespoke
// path so the set still reads as one family.
const STAGE_SPRITE = {
  target: 'i-target',
  database: 'i-db',
  clock: 'i-clock',
  'chart-bar': 'i-chart',
  'magnifying-glass': 'i-search',
  'share-nodes': 'i-share',
  'file-pen': 'i-file',
};

function StageIcon({ name }) {
  const spriteId = STAGE_SPRITE[name];
  if (spriteId) {
    return (
      <svg className="inv-svg" aria-hidden="true"><use href={`#${spriteId}`} /></svg>
    );
  }
  return (
    <svg className="inv-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICON_PATHS[name] || ICON_PATHS.default}
    </svg>
  );
}

// A sprite chevron used by every disclosure (stage cards + section headers). Rotates via
// the `.inv-chev.open` rule, so the rotation contract is unchanged from the old "▾".
function Chev({ open }) {
  return (
    <span className={`inv-chev${open ? ' open' : ''}`} aria-hidden="true">
      <svg className="ic"><use href="#i-chev-down" /></svg>
    </span>
  );
}

// Pass / fail / neutral verdict mark from the sprite (was "✓ / ✗ / ·").
function VerdictMark({ state, cls = '', title }) {
  const id = state === 'ok' ? 'i-check' : state === 'bad' ? 'i-x' : 'i-minus';
  return (
    <span className={`inv-mark ${cls}`.trim()} title={title}>
      <svg className="ic"><use href={`#${id}`} /></svg>
    </span>
  );
}

const CONF_CLASS = { high: 'ok', medium: 'warn', low: 'bad' };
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
  const hasThink = visible.some((s) => s.stage === 'think');
  const isInvestigation = visible.some((s) => s.stage === 'decompose');
  const routeKnown = visible.some((s) => ['decompose', 'retrieve', 'think'].includes(s.stage));
  if (!routeKnown) return true;
  if (isInvestigation && !hasThink) return true;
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
        <p key={i} className="inv-p">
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
  return <span className="inv-bar"><span className="inv-bar-fill" style={{ width: `${pct}%` }} /></span>;
}

// ── shared renderers for the telemetry scan + agent exploration ──────────────
// Phase 5: the active grounding backend → a display name (the answer gate is pluggable now).
const GROUNDING_LABEL = { lettucedetect: 'LettuceDetect', minicheck: 'MiniCheck', hhem: 'HHEM', nli: 'NLI' };
function groundingLabel(backend) { return GROUNDING_LABEL[backend] || 'NLI'; }

function fmtMoney(n, cur) {
  if (n == null || isNaN(Number(n))) return '';
  const sym = (!cur || cur === 'USD') ? '$' : `${cur} `;
  return sym + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function EventBreakdown({ ev }) {
  if (!ev || !ev.total_events) return null;
  const money = ev.money || null;
  return (
    <div className="inv-ev">
      <div className="inv-ev-stats">
        <span className="inv-ev-stat"><b>{ev.total_events}</b> events</span>
        <span className="inv-ev-stat"><b>{ev.distinct_actors}</b> distinct users</span>
        <span className="inv-ev-stat bad"><b>{ev.failure_events}</b> failed</span>
        <span className="inv-ev-stat ok"><b>{ev.success_events}</b> succeeded</span>
        {ev.failure_actor_count > 0 &&
          <span className="inv-ev-stat bad"><b>{ev.failure_actor_count}</b> users hit a failure</span>}
        {money?.failed?.total > 0 &&
          <span className="inv-ev-stat bad"><b>{fmtMoney(money.failed.total, money.currency)}</b> at risk</span>}
      </div>

      {money?.failed?.by_reason?.length > 0 && (
        <>
          <div className="inv-sub">$ at risk by decline reason</div>
          {money.failed.by_reason.slice(0, 5).map((r, i) => (
            <div className="inv-row" key={i}>
              <span className="inv-row-label">{r.reason}</span>
              <Bar value={r.amount} max={money.failed.total} />
              <span className="inv-num">{fmtMoney(r.amount, money.currency)} · {r.count}×</span>
            </div>
          ))}
        </>
      )}

      {ev.version_breakdown?.length > 0 && (
        <>
          <div className="inv-sub">By version</div>
          <table className="inv-table">
            <thead><tr><th>version</th><th>events</th><th>failed</th><th>succeeded</th><th>fail %</th></tr></thead>
            <tbody>
              {ev.version_breakdown.map((v, i) => (
                <tr key={i}>
                  <td className="inv-mono">{v.version}</td><td>{v.total}</td>
                  <td className="bad">{v.failure}</td><td className="ok">{v.success}</td>
                  <td><span className={`inv-pct ${v.failure_pct >= 50 ? 'bad' : ''}`}>{v.failure_pct}%</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {ev.top_errors?.length > 0 && (
        <>
          <div className="inv-sub">Top errors</div>
          {ev.top_errors.map((e, i) => (
            <div className="inv-row" key={i}>
              <span className="inv-row-label inv-mono">{e.message}</span>
              <span className="inv-num">×{e.count}</span>
            </div>
          ))}
        </>
      )}

      {ev.top_affected_actors?.length > 0 && (
        <>
          <div className="inv-sub">Most-affected users</div>
          <div className="inv-chips">
            {ev.top_affected_actors.map((a, i) => (
              <span className="inv-chip" key={i}>{a.actor} · {a.failures}×</span>
            ))}
          </div>
        </>
      )}

      {ev.by_event_name?.length > 0 && (
        <>
          <div className="inv-sub">By event</div>
          {ev.by_event_name.slice(0, 8).map((r, i) => (
            <div className="inv-row" key={i}>
              <span className="inv-row-label">{r.key}</span>
              <Bar value={r.count} max={ev.total_events} /><span className="inv-num">{r.count}</span>
            </div>
          ))}
        </>
      )}

      {ev.sample_failures?.length > 0 && (
        <>
          <div className="inv-sub">Sample failing events</div>
          {ev.sample_failures.slice(0, 6).map((s, i) => (
            <div className="inv-row inv-row--exp" key={i}>
              <span className="inv-tag">{s.integration}</span>
              <ExpandableNode id={s.id} className="inv-row-label link" title="Open record">
                {s.name}{s.version ? ` · ${s.version}` : ''}{s.actor ? ` · ${s.actor}` : ''}
              </ExpandableNode>
            </div>
          ))}
        </>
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
    <div className="inv-agent">
      {agent.summary && <p className="inv-p">{agent.summary}</p>}
      {agent.findings?.length > 0 && (
        <>
          <div className="inv-sub">What it grounded</div>
          <ul className="inv-evilist">
            {agent.findings.map((f, i) => (
              <li className="inv-evi" key={i}>
                <VerdictMark state="ok" cls="ok" />
                <span className="inv-evi-claim">{f.observation}</span>
                {(f.node_ids || []).map((nid, j) => (
                  <ExpandableNode key={j} id={nid} className="inv-cite">open</ExpandableNode>
                ))}
              </li>
            ))}
          </ul>
        </>
      )}
      {agent.steps?.length > 0 && (
        <>
          <div className="inv-sub">Exploration trace</div>
          <ol className="inv-trace">
            {agent.steps.map((s, i) => (
              <li key={i}>
                <span className="inv-trace-tool">{TOOL_LABEL[s.tool] || s.tool}</span>
                {s.input && Object.keys(s.input).length > 0 &&
                  <span className="inv-trace-arg">{Object.values(s.input).join(', ')}</span>}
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
      return <div className="inv-kv"><b>route</b> {d.route} · <span className="inv-dim">{d.reason}</span></div>;
    case 'decompose':
      return (
        <ol className="inv-list">
          {(d.sub_questions || []).map((q, i) => <li key={i}>{q}</li>)}
        </ol>
      );
    case 'scope':
      return (
        <div>
          <div className="inv-sub">Topics entered</div>
          {(d.topics || []).map((t, i) => (
            <div className="inv-row" key={i}>
              <span className="inv-tag">{t.node_type}</span>
              <span className="inv-row-label">{t.label}</span>
              <Bar value={t.cosine} /><span className="inv-num">{t.cosine?.toFixed?.(2)}</span>
            </div>
          ))}
          <div className="inv-sub">Anchor entities</div>
          <div className="inv-chips">
            {(d.anchors?.entities || []).map((e, i) => <span className="inv-chip" key={i}>{e.label}</span>)}
          </div>
          <div className="inv-dim">{d.scope_size} records in scope</div>
        </div>
      );
    case 'traversal_plan':
      return (
        <div>
          <div className="inv-kv">intent <b>{d.intent || '—'}</b>
            {d.source ? <> · <span className="inv-dim">{d.source === 'default' ? 'deterministic plan' : 'AI-planned'}</span></> : null}</div>
          {d.entry?.rationale && <div className="inv-dim" style={{ margin: '4px 0 6px' }}>{d.entry.rationale}</div>}
          <div className="inv-sub">Entry point</div>
          <div className="inv-chips">
            {d.entry?.umbrella && <span className="inv-chip">⛁ {d.entry.umbrella}</span>}
            {(d.entry?.topics || []).map((t, i) => <span className="inv-chip" key={`t${i}`}>{t}</span>)}
            {(d.entry?.entity_pivots || []).map((p, i) => <span className="inv-chip" key={`p${i}`}>⟡ {p}</span>)}
          </div>
          <div className="inv-sub">Planned traversal steps</div>
          {(d.clauses || []).map((c, i) => (
            <div className="inv-row" key={i}>
              <span className="inv-tag">{c.lens || c.id}</span>
              <span className="inv-row-label">
                {c.via || 'SEED'}{c.integration ? ` · ${c.integration}${c.stream ? '/' + c.stream : ''}` : ''}
                {(c.where || []).length ? ` · where ${(c.where || []).map((w) => `${w.field} ${w.op} ${w.value ?? ''}`.trim()).join(', ')}` : ''}
              </span>
            </div>
          ))}
        </div>
      );
    case 'verify': {
      const fw = d.firewall || {};
      const rew = fw.rewrote_via || [];
      const df = fw.dropped_fields || [];
      const di = fw.dropped_integrations || [];
      const clean = !rew.length && !df.length && !di.length;
      return (
        <div>
          <div className="inv-kv">✓ {d.gathered} records gathered deterministically · <span className="inv-dim">no LLM picked any node</span></div>
          {clean ? (
            <div className="inv-dim">Every planned step uses a real edge · field · integration — nothing dropped.</div>
          ) : (
            <>
              <div className="inv-sub">Firewall — ungrounded steps removed</div>
              {rew.map((r, i) => { const [k, v] = Object.entries(r)[0]; return (
                <div className="inv-row" key={`r${i}`}><span className="inv-tag">rewrote</span>
                  <span className="inv-row-label">{k}: {v.from} → {v.to || '(dropped)'}</span></div>); })}
              {df.map((r, i) => { const [k, v] = Object.entries(r)[0]; return (
                <div className="inv-row" key={`f${i}`}><span className="inv-tag">bad field</span>
                  <span className="inv-row-label">{k}: {v}</span></div>); })}
              {di.map((x, i) => (
                <div className="inv-row" key={`i${i}`}><span className="inv-tag">bad source</span>
                  <span className="inv-row-label">{x}</span></div>))}
            </>
          )}
          {(d.exec_stats || []).length ? (
            <>
              <div className="inv-sub">What each step found</div>
              {(d.exec_stats || []).map((s, i) => (
                <div className="inv-row" key={`s${i}`}>
                  <span className="inv-tag">{s.lens || 'step'}</span>
                  <span className="inv-row-label">{s.clause}</span>
                  <span className="inv-num">{s.count}</span>
                </div>
              ))}
            </>
          ) : null}
        </div>
      );
    }
    case 'causal':
      return (
        <div>
          {d.story && <div className="inv-dim" style={{ marginBottom: 6 }}>{d.story}</div>}
          <div className="inv-kv">confidence <b>{d.confidence}</b> · {d.stats?.hard ?? 0} asserted ·
            {' '}{d.stats?.correlational ?? 0} correlational · <span className="inv-dim">derived at query time</span></div>
          <div className="inv-sub">Cause → effect</div>
          {(d.steps || []).map((s, i) => (
            <div key={i} style={{ marginBottom: 5 }}>
              <div className="inv-row">
                <span className={`inv-tag${s.kind === 'hard' ? '' : ' dim'}`}>
                  {s.kind === 'hard' ? s.relation : `~ ${s.relation}`}</span>
                <span className="inv-row-label">{s.from?.label} → {s.to?.label}</span>
                <span className="inv-num">{s.confidence?.toFixed?.(2)}</span>
              </div>
              {s.mechanism && <div className="inv-dim" style={{ paddingLeft: 4 }}>{s.mechanism}</div>}
              {s.evidence_span && <span className="inv-quote">“{s.evidence_span}”</span>}
            </div>
          ))}
          {(d.counter_evidence || []).length > 0 && (
            <>
              <div className="inv-sub">Counter-evidence</div>
              {d.counter_evidence.map((c, i) => (
                <div className="inv-row" key={i}>
                  <span className="inv-tag dim">{c.source}</span>
                  <span className="inv-row-label">{c.note}</span>
                </div>
              ))}
            </>
          )}
        </div>
      );
    case 'coverage':
      return (
        <div>
          <div className="inv-sub">Grounded sources ({d.diversity}/{d.integrations_total}
            {d.distinct_content != null && <span className="inv-dim"> · {d.distinct_content} distinct finding{d.distinct_content === 1 ? '' : 's'}</span>})</div>
          <div className="inv-chips">
            {Object.entries(d.survivors_by_integration || {}).map(([ix, n], i) => (
              <span className="inv-chip" key={i}>{ix} · {n}</span>
            ))}
          </div>
          {(d.gaps || []).length > 0 ? (
            <>
              <div className="inv-sub">Coverage gaps</div>
              {(d.gaps || []).map((g, i) => (
                <div className="inv-row" key={i}>
                  <span className="inv-tag">{g.kind}</span>
                  <span className="inv-row-label">{g.integration} — {g.note}</span>
                </div>
              ))}
            </>
          ) : (
            <div className="inv-dim">
              No priority coverage gaps · {d.n_candidates} candidates gathered across {d.candidate_diversity} sources.
            </div>
          )}
        </div>
      );
    case 'hypotheses_prelim':
      return (
        <ul className="inv-list">
          {(d.hypotheses || []).map((h) => <li key={h.id}><b>{h.id}</b> {h.text}</li>)}
        </ul>
      );
    case 'critic': {
      const subqGaps = d.subquestion_gaps || [];
      const otherGaps = (d.gaps_remaining || []).filter((g) => g.kind !== 'subquestion');
      return (
        <div>
          <div className="inv-kv">folded <b>{d.added}</b> more grounded record(s) over {d.rounds} round(s)</div>
          {subqGaps.length > 0 ? (
            <>
              <div className="inv-sub">Sub-questions still without grounded evidence</div>
              {subqGaps.map((g, i) => (
                <div className="inv-row" key={i}>
                  <span className="inv-tag dim">no evidence</span>
                  <span className="inv-row-label">{g.label}</span>
                  {g.best != null && <span className="inv-num">{g.best?.toFixed?.(2)}</span>}
                </div>
              ))}
            </>
          ) : (
            <div className="inv-dim">Every sub-question now has grounded support.</div>
          )}
          {otherGaps.length > 0 && (
            <>
              <div className="inv-sub">Uncovered sources / entities</div>
              <div className="inv-chips">
                {otherGaps.map((g, i) => <span className="inv-chip" key={i}>{g.kind}: {g.label}</span>)}
              </div>
            </>
          )}
        </div>
      );
    }
    case 'recall':
      return (
        <div>
          <div className="inv-dim">{d.candidates} candidate records (by structure)</div>
          {(d.per_subquestion || []).slice(0, 4).map((p, i) => (
            <div key={i} className="inv-mini">
              <div className="inv-mini-q">{p.q}</div>
              <div className="inv-chips">{(p.top || []).slice(0, 4).map((n, j) =>
                <span className="inv-chip dim" key={j}>{n.label}</span>)}</div>
            </div>
          ))}
        </div>
      );
    case 'score':
      return <div className="inv-kv">scorer <b>{d.scorer}</b> · {d.scored} candidates rated (reproducible)</div>;
    case 'jury': {
      const s = d.stats || {};
      return (
        <div>
          <div className="inv-funnel">
            <span>{s.judged} judged</span><span>→ {s.passed_ml} cleared ML</span>
            <span>→ {s.passed_consensus} consensus</span><span className="inv-strong">→ {s.survivors} survivors</span>
          </div>
          <div className="inv-sub">Grounded survivors</div>
          {(d.survivors || []).slice(0, 12).map((sv, i) => (
            <div className="inv-survivor" key={i}>
              <span className="inv-num">{sv.ml?.toFixed?.(2)}</span>
              <span className="inv-row-label">{sv.label}</span>
              {sv.verdict && Object.keys(sv.verdict).length > 0 &&
                <span className="inv-verdict-tag">{Object.entries(sv.verdict).map(([k, v]) => `${k}:${v}`).join(' ')}</span>}
              {sv.span && <span className="inv-quote">“{sv.span}”</span>}
            </div>
          ))}
        </div>
      );
    }
    case 'hypothesize':
      return (
        <div>
          {(d.hypotheses || []).map((h) => (
            <div className="inv-hyp" key={h.id}>
              <span className={`inv-assess ${h.assessment}`}>{(h.assessment || '').replace('_', ' ')}</span>
              <b>{h.id}</b> {h.statement}
              {(h.for?.length || h.against?.length) ?
                <div className="inv-dim">for: {(h.for || []).join(', ') || '—'} · against: {(h.against || []).join(', ') || '—'}</div> : null}
            </div>
          ))}
          {d.timeline?.length > 0 && (
            <>
              <div className="inv-sub">Timeline</div>
              {d.timeline.map((r, i) => (
                <div className="inv-tl" key={i}><span className="inv-tl-time">{r.time}</span>
                  <span className="inv-tag">{r.source}</span><span className="inv-row-label">{r.label}</span></div>
              ))}
            </>
          )}
        </div>
      );
    case 'debate':
      return (
        <div className="inv-debate">
          {d.pm_view && <p><b>PM lens.</b> {d.pm_view}</p>}
          {d.eng_view && <p><b>Engineer lens.</b> {d.eng_view}</p>}
          {(d.counter_evidence || []).length > 0 &&
            <p><b>Counter-evidence.</b> {d.counter_evidence.join('; ')}</p>}
          {d.missing_data && <p className="inv-dim"><b>Missing:</b> {d.missing_data}</p>}
        </div>
      );
    case 'synthesize': {
      const g = d.grounding || {};
      return <div className="inv-kv">confidence <b>{d.confidence}</b> · {groundingLabel(g.backend)} grounding {g.entailed}/{g.checked}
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
          {d.tool && <div className="inv-kv">tool <b>{d.tool}</b></div>}
          {(d.planned || []).length > 0 && (
            <>
              <div className="inv-sub">Planned views</div>
              <ul className="inv-list">
                {(d.planned || []).map((p, i) => (
                  <li key={i}>{p.progress || p.label} <span className="inv-dim">({p.type})</span></li>
                ))}
              </ul>
            </>
          )}
          {d.panel && (
            <div className="inv-kv">built <b>{d.panel.type}</b>{d.panel.title ? ` — ${d.panel.title}` : ''}</div>
          )}
          {(d.visualizations || []).length > 0 && (
            <>
              <div className="inv-sub">Ready</div>
              <div className="inv-chips">
                {(d.visualizations || []).map((v, i) => (
                  <span className="inv-chip" key={i}>{v.type || v.id}</span>
                ))}
              </div>
            </>
          )}
        </div>
      );
    case 'retrieve':
      return (
        <div>{(d.hits || []).map((h, i) =>
          <div className="inv-row" key={i}><span className="inv-tag">{h.integration}</span>
            <span className="inv-row-label">{h.label}</span></div>)}</div>
      );
    default:
      return d && Object.keys(d).length
        ? <pre className="inv-json">{JSON.stringify(d, null, 2)}</pre> : null;
  }
}

// Plain thinking prose — no timeline node, just the text above the stage list.
function ThinkText({ stage, live, onThinkComplete }) {
  const cot = stage.cot || '';
  const isPlaceholder = !cot || cot === THINK_PLACEHOLDER;
  const hasRealCot = !isPlaceholder;
  const animate = live && hasRealCot;
  const { shown, typing } = useTypewriter(cot, animate);
  // The opening COT is "complete" once it has fully typed out (shown === cot, no longer
  // typing). The pipeline timeline is HELD until this latches, so the COT animates ALONE
  // first — never the racy "busy" flag, which had a gap on arrival that leaked the timeline.
  const complete = hasRealCot && !typing && shown === cot;

  useEffect(() => {
    if (live && complete) onThinkComplete?.();
  }, [live, complete, onThinkComplete]);

  if (!hasRealCot) return null;

  return (
    <div className="inv-think-text">
      <MD text={animate ? shown : cot} />
      {typing && <span className="inv-stream-cursor" />}
    </div>
  );
}

// Live chain-of-thought from the R10 reasoning model — streamed during synthesis via the
// OpenRouter `reasoning` field (Nemotron/Qwen) or NVIDIA `reasoning_content`. Auto-scrolls
// while live; collapsible. `label` overrides the header text and `defaultOpen` controls the
// initial collapsed state (persisted views start closed).
export function ReasoningStream({ text, live, label, defaultOpen }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(defaultOpen ?? true);
  useEffect(() => {
    if (live && open && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text, live, open]);
  if (!text) return null;
  const head = label || (live ? 'Model reasoning · live' : 'Model reasoning');
  return (
    <div className="inv-reason">
      <button
        className="inv-reason-head"
        onClick={() => setOpen((o) => !o)}
        style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none',
                 padding: 0, cursor: 'pointer', color: 'var(--ink-3)', fontSize: 'var(--t-2xs, 11px)',
                 textTransform: 'uppercase', letterSpacing: '0.04em' }}
      >
        <span style={{ width: 6, height: 6, borderRadius: '50%',
                       background: live ? 'var(--accent, #3b6cff)' : 'var(--ink-3)' }} />
        {head}{!open ? ' ▸' : ''}
      </button>
      {open && (
        <div
          ref={ref}
          style={{ marginTop: 4, maxHeight: 220, overflowY: 'auto', fontSize: 'var(--t-xs, 12px)',
                   lineHeight: 1.5, color: 'var(--ink-2)', whiteSpace: 'pre-wrap',
                   borderLeft: '2px solid var(--hairline-soft, #e6e6e6)', paddingLeft: 10 }}
        >
          {text}{live && <span className="inv-stream-cursor" />}
        </div>
      )}
    </div>
  );
}

function StageCard({ stage, live = false, stageIndex = 0, onProseIdle, isFrontier = false }) {
  const [open, setOpen] = useState(false);
  const animate = live && isFrontier;
  const running = stage.status === 'running' || (live && isFrontier && stage.status !== 'done');
  const hasDetail = stage.detail && Object.keys(stage.detail).length > 0;
  const prog = stage.progress;
  const cot = stage.cot || '';
  const summary = stage.summary && stage.summary !== cot ? stage.summary : null;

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

  return (
    <div className={`inv-stage ${running ? 'running' : 'done'}`}>
      <div className="inv-rail">
        <span className="inv-icon">{running ? <InvSpinner size={13} /> : <StageIcon name={stage.icon} />}</span>
      </div>
      <div className="inv-body">
        <button className="inv-head" onClick={() => hasDetail && setOpen((o) => !o)} disabled={!hasDetail}>
          <span className="inv-title">{stage.title}</span>
          {prog && prog.total ? (
            <span className="inv-prog"><Bar value={prog.done} max={prog.total} />{prog.done}/{prog.total}</span>
          ) : null}
          <span className="inv-time">{stage.t?.toFixed?.(1)}s</span>
          {hasDetail && <Chev open={open} />}
        </button>
        {cot && (
          <div className="inv-cot">
            {animate ? cotShown : cot}
            {animate && cotTyping && <span className="inv-stream-cursor" />}
          </div>
        )}
        {summary && (!cot || cotComplete) && (
          <div className="inv-summary">
            <span className="inv-summary-mark" aria-hidden="true"><svg className="ic"><use href="#i-check" /></svg></span>
            {animate ? sumShown : summary}
            {animate && sumTyping && <span className="inv-stream-cursor" />}
          </div>
        )}
        {stage.reasoning && <ReasoningStream text={stage.reasoning} live={running} />}
        {open && hasDetail && <div className="inv-detail"><StageDetail stage={stage} /></div>}
      </div>
    </div>
  );
}

function EvidenceItem({ c }) {
  const [open, setOpen] = useState(false);
  const state = c.entailed === true ? 'ok' : c.entailed === false ? 'bad' : 'dim';
  return (
    <li className="inv-evi">
      <VerdictMark state={state} cls={state} title={c.nli_score != null ? `support ${c.nli_score}` : undefined} />
      <span className="inv-evi-claim">{c.claim}</span>
      {c.cite && (
        <button className={`inv-cite${open ? ' open' : ''}`}
          onClick={() => c.node_id && setOpen((o) => !o)}
          disabled={!c.node_id}>{c.cite}</button>
      )}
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

  if (data === undefined) return <div className="inv-nd inv-nd--loading"><InvSpinner size={13} /> loading…</div>;
  if (!data || data.error || (!data.node && !data.source)) return <div className="inv-nd inv-dim">No detail available.</div>;

  const node = data.node || {};
  const src = data.source || {};
  const facts = data.facts || [];
  const text = (src.normalized_text || '').trim();
  const fields = readableFields(src.payload || src.structured_fields || {});
  const nbrs = [...(data.outbound || []), ...(data.inbound || [])]
    .filter((e) => e && e.label).slice(0, 8);
  const meta = [node.integration, node.stream, node.entity_type || node.node_type].filter(Boolean).join(' · ');

  return (
    <div className="inv-nd">
      <div className="inv-nd-h">{cleanLabel(node.label || nodeId)}</div>
      {meta && <div className="inv-dim inv-nd-meta">{meta}</div>}
      {text && <div className="inv-nd-text">{text}</div>}
      {fields.length > 0 && (
        <div className="inv-nd-fields">
          {fields.map(([k, v], i) => (
            <div className="inv-nd-field" key={i}>
              <span className="inv-nd-key">{k}</span><span className="inv-nd-val">{v}</span>
            </div>
          ))}
        </div>
      )}
      {facts.length > 0 && (
        <>
          <div className="inv-sub">Facts</div>
          {facts.slice(0, 8).map((f, i) => (
            <div className="inv-nd-field" key={i}>
              <span className="inv-nd-key">{String(f.predicate || '').replace(/_/g, ' ')}</span>
              <span className="inv-nd-val">{String(f.value)}</span>
            </div>
          ))}
        </>
      )}
      {nbrs.length > 0 && (
        <>
          <div className="inv-sub">Connected to</div>
          <div className="inv-chips">
            {nbrs.map((e, i) => (
              <span className="inv-chip dim" key={i}>{(e.edge_type || '').replace(/_/g, ' ').toLowerCase()} → {cleanLabel(e.label)}</span>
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
function ExpandableNode({ id, className = 'inv-chip click', title, children }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`${className}${open ? ' open' : ''}`}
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
    <div className="inv-section">
      <button className="inv-section-h" onClick={() => setOpen((o) => !o)}>
        <Chev open={open} />{title}
        {count != null && <span className="inv-count">{count}</span>}
      </button>
      {open && <div className="inv-section-body">{children}</div>}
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
  ['traversal_plan', 'Planning the traversal path'],
  ['verify', 'Verifying the plan against the graph'],
  ['hypotheses_prelim', 'Forming candidate explanations'],
  ['recall', 'Gathering connected evidence'],
  ['score', 'Scoring relevance'],
  ['jury', 'Convening the node jury'],
  ['coverage', 'Checking source coverage'],
  ['events', 'Scanning behavioral & payment events'],
  ['critic', 'Re-querying for evidence gaps'],
  ['bound', 'Bounding the evidence subgraph'],
  ['hypothesize', 'Reasoning over the evidence'],
  ['agent', 'Exploring the graph with tools'],
  ['debate', 'Pressure-testing the verdict'],
  ['causal', 'Tracing the causal chain'],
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

function RjrTimeline({ stages = [], live = false, hidePending = false, onFlowComplete }) {
  const visible = filterMainStages(stages);
  const thinkStage = visible.find((s) => s.stage === 'think');
  const pipelineStages = visible.filter((s) => s.stage !== 'think');
  const pipelineLen = pipelineStages.length;
  const [thinkDone, setThinkDone] = useState(false);
  const [revealed, setRevealed] = useState(live ? 0 : pipelineLen);
  const [frontierIdle, setFrontierIdle] = useState(!live);
  const revealedAtRef = useRef(0);
  const advanceTimerRef = useRef(null);
  const flowDoneRef = useRef(false);
  const markThinkComplete = useCallback(() => setThinkDone(true), []);
  const hasThink = !!thinkStage;
  const routeKnown = visible.some((s) => ['decompose', 'retrieve', 'think'].includes(s.stage));
  const isInvestigation = visible.some((s) => s.stage === 'decompose');
  // Safety net: if the opening COT never arrives but the pipeline has clearly moved on,
  // stop waiting so the timeline can never hang forever.
  const thinkSkipped = isInvestigation && !hasThink &&
    pipelineStages.some((s) => ['scope', 'traversal_plan', 'recall', 'score', 'jury'].includes(s.stage));
  // Hold the ENTIRE pipeline (incl. "Knowledge graph ready") until the opening COT has fully
  // typed out — the AI writing animation plays ALONE first, then the timeline starts. Uses a
  // latching thinkDone (not a per-render busy flag) so there's no arrival gap to leak through.
  const waitingForThink = live && isInvestigation && !thinkDone && !thinkSkipped;
  const blockReveal = !routeKnown || waitingForThink;

  // Non-live: show every stage immediately (collapsed Thought dropdown).
  useEffect(() => {
    if (!live) setRevealed(pipelineLen);
  }, [live, pipelineLen]);

  // Live: reveal the first pipeline stage once think prose finishes.
  useEffect(() => {
    if (!live || blockReveal) return;
    if (pipelineLen > 0 && revealed === 0) {
      setRevealed(1);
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
      {thinkStage && <ThinkText stage={thinkStage} live={live} onThinkComplete={markThinkComplete} />}
      <div className={`inv-timeline${live ? ' inv-timeline--live' : ''}`}>
        {shownPipeline.map((s, i) => (
          <StageCard
            key={`${s.stage}-${i}`}
            stage={s}
            live={live}
            stageIndex={i}
            onProseIdle={onProseIdle}
            isFrontier={live && i === shownPipeline.length - 1}
          />
        ))}
        {live && upNext && (
          <div className="inv-stage running inv-stage--pending">
            <div className="inv-rail"><span className="inv-icon"><InvSpinner size={13} /></span></div>
            <div className="inv-body">
              <div className="inv-head">
                <span className="inv-title inv-title--pending">{upNext}</span>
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
      <div className="inv-viz-build">
        <div className="inv-viz-build-wait"><InvSpinner size={12} /> Assembling visual summaries…</div>
      </div>
    );
  }

  return (
    <div className="inv-viz-build">
      <button type="button" className={`inv-viz-build-toggle${open ? ' inv-viz-build-toggle--open' : ''}`}
        onClick={() => setOpen((o) => !o)}>
        <svg className="investigation-toggle-chevron" width="11" height="11" viewBox="0 0 11 11" fill="none">
          <path d="M2.5 4l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="inv-viz-build-label">Building visual summaries…</span>
        <span className="inv-thinking-time">{fmtSecs(elapsed)}</span>
      </button>
      <div className={`inv-viz-build-body${open ? '' : ' inv-viz-build-body--collapsed'}`}>
        <div className="inv-timeline inv-timeline--live">
          {shown.map((s, i) => (
            <StageCard
              key={`${s.stage}-${i}`}
              stage={s}
              live
              stageIndex={i}
              onProseIdle={onProseIdle}
              isFrontier={i === shown.length - 1}
            />
          ))}
          {revealed >= pipelineLen && frontierIdle && ordered[pipelineLen - 1]?.status !== 'done' && (
              <div className="inv-stage running inv-stage--pending">
                <div className="inv-rail"><span className="inv-icon"><InvSpinner size={13} /></span></div>
                <div className="inv-body">
                  <div className="inv-head">
                    <span className="inv-title inv-title--pending">Next view…</span>
                  </div>
                </div>
              </div>
            )}
          </div>
      </div>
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
    <div className="inline-investigation">
      <button className={`investigation-toggle${open ? ' investigation-toggle--open' : ''}`}
        onClick={() => setOpen((o) => !o)}>
        <svg className="investigation-toggle-chevron" width="11" height="11" viewBox="0 0 11 11" fill="none">
          <path d="M2.5 4l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>{label}</span>
      </button>
      <div className={`investigation-expanded${open ? '' : ' investigation-expanded--collapsed'}`}>
          <RjrTimeline
            stages={stages}
          />
          {filterVizStages(stages).length > 0 && (
            <div className="inv-viz-build inv-viz-build--saved">
              <div className="inv-viz-build-label">Visual summaries</div>
              <RjrTimeline stages={filterVizStages(stages)} />
            </div>
          )}
          <RjrDetails result={investigation?.result} />
        </div>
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
    <div className="inline-investigation">
      <button className={`investigation-toggle${open ? ' investigation-toggle--open' : ''}`}
        onClick={() => setOpen((o) => !o)}>
        <svg className="investigation-toggle-chevron" width="11" height="11" viewBox="0 0 11 11" fill="none">
          <path d="M2.5 4l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <AtmosThinkingMark size={16} className="inv-thinking-mark" />
        <span className="inv-thinking-live">Thinking…</span>
        <span className="inv-thinking-time">{fmtSecs(elapsed)}</span>
      </button>
      <div className={`investigation-expanded${open ? '' : ' investigation-expanded--collapsed'}`}>
        <RjrTimeline
          stages={timelineStages}
          live
          hidePending={showWaitMark}
          onFlowComplete={onFlowComplete}
        />
      </div>
    </div>
  );
}

// The grounded supporting evidence, rendered FLAT (no card). Lives inside the Thought
// dropdown. Every clickable record opens its detail INLINE (a dropdown), not a modal.
export function RjrDetails({ result }) {
  if (!result) return null;
  const hasAny = result.evidence_chain?.length || (result.events && result.events.total_events) ||
    result.agent?.summary || result.hypotheses?.length || result.ruled_out?.length ||
    result.missing_data || result.subgraph?.nodes?.length || result.hits?.length;
  if (!hasAny && !(result.grounding && result.grounding.checked > 0)) return null;

  return (
    <div className="inv-details">
      {result.confidence && result.confidence !== 'none' && (
        <span className={`inv-conf ${CONF_CLASS[result.confidence] || 'warn'}`}>{result.confidence} confidence</span>
      )}

      {result.evidence_chain?.length > 0 && (
        <Section title="Evidence chain" count={result.evidence_chain.length}>
          <ul className="inv-evilist">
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
            <div className="inv-hyp" key={h.id}>
              <span className={`inv-assess ${h.assessment}`}>{(h.assessment || '').replace('_', ' ')}</span>
              <b>{h.id}</b> {h.statement}
            </div>
          ))}
        </Section>
      )}

      {result.ruled_out?.length > 0 && (
        <Section title="Ruled out" count={result.ruled_out.length} defaultOpen={false}>
          <ul className="inv-list">
            {result.ruled_out.map((r, i) => <li key={i}><b>✗ {r.hypothesis}</b> — {r.why}</li>)}
          </ul>
        </Section>
      )}

      {(result.missing_data || (result.counter_evidence || []).length > 0) && (
        <Section title="What I'm not sure about" defaultOpen={false}>
          {result.missing_data && <p className="inv-p"><b>Missing data:</b> {result.missing_data}</p>}
          {(result.counter_evidence || []).length > 0 &&
            <ul className="inv-list">{result.counter_evidence.map((c, i) => <li key={i}>{c}</li>)}</ul>}
        </Section>
      )}

      {result.subgraph?.nodes?.length > 0 && (
        <Section title="Evidence graph"
          count={`${result.subgraph.nodes.length} records · ${result.subgraph.edges?.length || 0} links`}
          defaultOpen={false}>
          <div className="inv-chips">
            {result.subgraph.nodes.slice(0, 40).map((n, i) => (
              <ExpandableNode key={i} id={n.id} className="inv-chip click">
                {n.integration ? `${n.integration}: ` : ''}{n.label}
              </ExpandableNode>
            ))}
          </div>
        </Section>
      )}

      {result.hits?.length > 0 && (
        <Section title="Matching records" count={result.hits.length}>
          {result.hits.map((h, i) => (
            <div className="inv-row inv-row--exp" key={i}><span className="inv-tag">{h.integration}</span>
              <ExpandableNode id={h.id} className="inv-row-label link">{h.label}</ExpandableNode></div>
          ))}
        </Section>
      )}

      {result.grounding && result.grounding.checked > 0 && (
        <div className="inv-grounding">
          {groundingLabel(result.grounding.backend)} ground-check: {result.grounding.entailed}/{result.grounding.checked} claims supported by their sources
          {result.caveat && <span className="inv-caveat"> · {result.caveat}</span>}
        </div>
      )}
    </div>
  );
}

// Default export — the LIVE timeline while an investigation is streaming.
export default function Investigation({ stages = [], result = null, live = false }) {
  const isChat = result && result.route === 'chat';
  if (isChat) return <div className="inv-chatreply"><MD text={result.answer} /></div>;
  return (
    <div className="investigation">
      <RjrTimeline stages={stages} live={live} />
    </div>
  );
}
