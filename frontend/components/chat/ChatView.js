'use client';

import { useRef, useEffect, useState } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import { CHAT_MODELS } from '@/lib/chatModels';
import ChatMarkdown from './ChatMarkdown';
import ContextMeter from './ContextMeter';
import { fmtTokens } from '@/lib/chatMeta';
import { RjrTimeline, RjrDetails } from '@/components/Investigation';
import { VizPanel } from '@/components/InvestigationViz';

function fmtThought(ms) {
  const s = Math.max(1, Math.round((ms || 0) / 1000));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

// render **bold** inline (the lookup step details emphasize the operation, e.g. "operation **latest**")
function inlineBold(text) {
  return String(text || '').split(/(\*\*[^*]+\*\*)/g).map((seg, i) => {
    const m = seg.match(/^\*\*([^*]+)\*\*$/);
    return m ? <b key={i}>{m[1]}</b> : <span key={i}>{seg}</span>;
  });
}

// A website logo (favicon) with a graceful globe fallback if the favicon 404s.
function Favicon({ src, domain }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) {
    return (
      <span className="cw-fav cw-fav--fallback" aria-hidden="true">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
          <circle cx="8" cy="8" r="6.2" /><path d="M1.8 8h12.4M8 1.8c2.2 2 2.2 10.4 0 12.4M8 1.8c-2.2 2-2.2 10.4 0 12.4" />
        </svg>
      </span>
    );
  }
  return <img className="cw-fav" src={src} alt="" title={domain} loading="lazy" onError={() => setBad(true)} />;
}

// One web_search step: the query + the source cards it surfaced (favicon · title · domain · snippet),
// each clickable to verify — the "what query ran / what was seen" half of the Claude-style timeline.
function WebSources({ s }) {
  const sources = s.sources || [];
  return (
    <div className="cw-web">
      {s.query ? (
        <div className="cw-web-q">
          <svg className="cw-web-q-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" /><path d="m11 11 3 3" strokeLinecap="round" />
          </svg>
          <span>{s.query}</span>
        </div>
      ) : null}
      {s.error ? <div className="cw-web-err">Couldn’t search: {s.error}</div> : null}
      {sources.length > 0 ? (
        <ul className="cw-web-srcs">
          {sources.map((src, i) => (
            <li key={`${src.url || 'src'}-${i}`} className="cw-web-src">
              <a href={src.url} target="_blank" rel="noopener noreferrer" className="cw-web-link">
                <Favicon src={src.favicon} domain={src.domain} />
                <span className="cw-web-src-main">
                  <span className="cw-web-src-title">{src.title}</span>
                  <span className="cw-web-src-dom">{src.domain}</span>
                </span>
              </a>
              {src.snippet ? <div className="cw-web-src-snip">{src.snippet}</div> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// One read_page step: the site whose full page was actually READ (favicon + page title).
function WebRead({ s }) {
  return (
    <a href={s.url} target="_blank" rel="noopener noreferrer" className="cw-web-read">
      <Favicon src={s.favicon} domain={s.domain} />
      <span className="cw-web-read-main">
        <span className="cw-web-read-dom">Read {s.domain || 'page'}</span>
        {s.detail ? <span className="cw-web-read-title">{s.detail}</span> : null}
      </span>
    </a>
  );
}

// The deep-research PLAN — the sub-question angles the parallel agents will each chase.
function DeepPlan({ s }) {
  const subs = s.subquestions || [];
  return (
    <ol className="cw-deep-plan">
      {subs.map((q, i) => (
        <li key={i} className="cw-deep-plan-item"><span className="cw-deep-plan-n">{i + 1}</span><span>{q}</span></li>
      ))}
    </ol>
  );
}

// The OPERATION TIMELINE — a compact, live "how it's executing" list (data lookup: scope → plan →
// execute; web search: query → sources → read; deep research: plan → N parallel agents → findings),
// like the investigation timeline but lightweight. The last step pulses while live.
// minimal grey line-icons for a timeline step — picked by the step's kind, else its title. Replaces
// the dot+rail so the timeline reads as clean Claude-style icon rows (no stacked vertical lines).
const STEP_ICONS = {
  search: <><circle cx="7" cy="7" r="4.3" /><path d="m13 13-2.8-2.8" /></>,
  doc: <><path d="M4 2.5h4.8L12 5.7V13a.5.5 0 0 1-.5.5h-7A.5.5 0 0 1 4 13z" /><path d="M8.6 2.6V6H12" /></>,
  graph: <><circle cx="4" cy="5" r="1.5" /><circle cx="12" cy="4" r="1.5" /><circle cx="9" cy="12" r="1.5" /><path d="m5.4 5.6 5 4.9M5.6 4.7l4.9-.9" /></>,
  funnel: <path d="M2.5 3.5h11l-4.2 5v3.6l-2.6 1.3V8.5z" />,
  count: <path d="M3 13V8.5M7 13V4M11 13v-3" />,
  list: <><path d="M5.5 4.5h7.5M5.5 8h7.5M5.5 11.5h7.5" /><path d="M2.8 4.5h.01M2.8 8h.01M2.8 11.5h.01" /></>,
  sparkle: <path d="M8 2.4 9.2 6 12.6 7 9.2 8 8 11.6 6.8 8 3.4 7 6.8 6z" />,
  check: <path d="m3.5 8.4 3 3 6-6.3" />,
  dot: <circle cx="8" cy="8" r="2.3" />,
};
function stepIconKey(s) {
  const k = s.kind || '';
  if (k === 'web_query' || k === 'web_sources') return 'search';
  if (k === 'web_read') return 'doc';
  if (k === 'deep_plan') return 'list';
  if (k === 'deep_finding') return 'sparkle';
  if (k === 'deep_round') return 'search';   // a new gap-filling research wave
  if (k === 'deep_reflect') return 'check';  // lead review (sufficiency / gap detection)
  if (k === 'web_factcheck') return 'check';
  const t = (s.title || '').toLowerCase();
  if (/read|reading|page|source/.test(t)) return 'doc';
  if (/graph|connect|loading|knowledge/.test(t)) return 'graph';
  if (/scop|scan|select|filter|funnel/.test(t)) return 'funnel';
  if (/count|break|retriev|tally|total/.test(t)) return 'count';
  if (/search|plan|tool|look|integration|composed/.test(t)) return 'search';
  return 'dot';
}
function StepIcon({ s, running }) {
  if (running) return <span className="cw-step-spin" />;
  return (
    <svg className="cw-step-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {STEP_ICONS[stepIconKey(s)] || STEP_ICONS.dot}
    </svg>
  );
}

function LookupTimeline({ steps, live }) {
  return (
    <ol className="cw-steps">
      {steps.map((s, i) => {
        const running = live && i === steps.length - 1;
        const isWebSearch = s.kind === 'web_sources' || s.kind === 'web_query';
        const isWebRead = s.kind === 'web_read';
        const isDeepPlan = s.kind === 'deep_plan';
        const isWebish = isWebSearch || isWebRead || isDeepPlan || s.kind === 'deep_finding'
          || s.kind === 'deep_round' || s.kind === 'deep_reflect' || s.kind === 'web_factcheck';
        return (
          <li key={s.title || `${s.kind}-${i}`} className={`cw-step${running ? ' cw-step--running' : ''}${isWebish ? ' cw-step--web' : ''}`}>
            <span className="cw-step-ico-wrap" aria-hidden="true"><StepIcon s={s} running={running} /></span>
            <div className="cw-step-body">
              {isWebRead ? (
                <WebRead s={s} />
              ) : (
                <>
                  <span className="cw-step-title">{s.title}</span>
                  {isWebSearch ? <WebSources s={s} />
                    : isDeepPlan ? <DeepPlan s={s} />
                    : s.detail ? <span className="cw-step-detail">{inlineBold(s.detail)}</span> : null}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// Minimal Claude-style thinking block: shimmering "Thinking…" while the model reasons
// (expanded, live), then auto-collapses to "Thought for …" with a chevron. Used for BOTH the
// plain-chat reasoning (`text`) AND the investigation timeline (`children`) so the thinking
// UI + animation are identical everywhere in the chat.
function ThinkingBlock({ text, children, active, ms, bodyClass = '', liveText = 'Thinking…', doneText = 'Thought for' }) {
  const [open, setOpen] = useState(active);
  const wasActive = useRef(active);
  const bodyRef = useRef(null);
  useEffect(() => {
    if (wasActive.current && !active) setOpen(false); // collapse once thinking finishes
    wasActive.current = active;
  }, [active]);
  // while live, keep the (capped, scrollable) timeline box pinned to its latest step — runs on every
  // render so the box auto-follows as steps/sources stream in (Claude/GPT-style).
  useEffect(() => {
    if (open && active && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  });
  // children may be an array of conditional nodes that are all null (the initial "Thinking…" state,
  // before any route-thought / timeline / reasoning) — treat that as no body so it renders just the
  // live label, not an empty bordered box.
  const rawBody = children ?? text;
  const body = Array.isArray(rawBody) ? (rawBody.some(Boolean) ? rawBody : null) : rawBody;
  return (
    <div className="cw-think">
      <button type="button" className="cw-think-head" onClick={() => setOpen((o) => !o)}>
        <svg className={`cw-think-chev${open ? ' cw-think-chev--open' : ''}`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 4 4 4-4 4" />
        </svg>
        <span className={`cw-think-label${active ? ' cw-think-label--live' : ''}`}>
          {active ? liveText : `${doneText} ${fmtThought(ms)}`}
        </span>
      </button>
      {open && body ? <div ref={bodyRef} className={`cw-think-body${bodyClass ? ' ' + bodyClass : ''}`}>{body}</div> : null}
    </div>
  );
}

// A nested, collapsible TOOL disclosure shown INSIDE the master ThinkingBlock (Claude-style) — e.g.
// "Web search" / "Data lookup" / "Deep research" with its operation timeline tucked inside it. So the
// thinking reads: router decision → [tool ▸ timeline] → the model's reasoning over the results.
function ToolDisclosure({ label, liveLabel, active, children }) {
  const [open, setOpen] = useState(active);
  const wasActive = useRef(active);
  const bodyRef = useRef(null);
  useEffect(() => {
    if (wasActive.current && !active) setOpen(false);   // collapse the tool box once it finishes
    wasActive.current = active;
  }, [active]);
  useEffect(() => {
    if (open && active && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  });
  return (
    <div className="cw-tool">
      <button type="button" className="cw-tool-head" onClick={() => setOpen((o) => !o)}>
        <svg className={`cw-think-chev${open ? ' cw-think-chev--open' : ''}`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 4 4 4-4 4" />
        </svg>
        <span className={`cw-tool-label${active ? ' cw-tool-label--live' : ''}`}>{active ? (liveLabel || label) : label}</span>
      </button>
      {open && children ? <div ref={bodyRef} className="cw-tool-body">{children}</div> : null}
    </div>
  );
}

// Model selector for the chat bar — each model shows its CONTEXT WINDOW so the user can switch by
// need (e.g. MiniMax M3 · 1M for a huge context). `models` = server meta with per-model context.
function ModelPicker({ model, onChange, disabled, models }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const ctxOf = (id) => (models || []).find((x) => x.id === id)?.context;
  const cur = CHAT_MODELS.find((m) => m.id === model) || CHAT_MODELS[0];
  const curCtx = ctxOf(cur.id);
  return (
    <div className="cw-model" ref={ref}>
      <button type="button" className="cw-model-btn" onClick={() => !disabled && setOpen((o) => !o)} disabled={disabled} title="Switch model">
        <span className="cw-model-dot" aria-hidden="true" />
        <span>{cur.label}</span>
        {curCtx ? <span className="cw-model-ctx">{fmtTokens(curCtx)}</span> : null}
        <svg className="cw-model-chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m4 6 4 4 4-4" /></svg>
      </button>
      {open && (
        <div className="cw-model-menu" role="listbox">
          {CHAT_MODELS.map((m) => {
            const c = ctxOf(m.id);
            return (
              <button
                key={m.id}
                type="button"
                role="option"
                aria-selected={m.id === model}
                className={`cw-model-item${m.id === model ? ' cw-model-item--active' : ''}`}
                onClick={() => { onChange(m.id); setOpen(false); }}
              >
                <span className="cw-model-item-label">{m.label}</span>
                {c ? <span className="cw-model-item-ctx">{fmtTokens(c)} ctx</span> : null}
                {m.id === model && (
                  <svg className="cw-model-item-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m3 8 3.5 3.5L13 5" /></svg>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Find the visualization a [[CHART:key]] marker refers to — match by id or type, with the
// result.charts dict as a fallback. Flexible so the model can reference any chart it emits.
function findViz(result, key) {
  const k = String(key || '').toLowerCase().trim();
  const list = result?.visualizations || [];
  const hit = list.find((v) => String(v.id).toLowerCase() === k || String(v.type).toLowerCase() === k);
  if (hit) return hit;
  const charts = result?.charts || {};
  return charts[key] || charts[k] || null;
}

// Render the investigation answer with its charts: each [[CHART:xxx]] marker becomes the live
// chart inline (via VizPanel — handles timeline/flow/graph/impact/hypotheses), and any chart the
// model didn't place inline is appended after, so no diagram is lost. Adaptive to whatever the
// investigation emits.
function AnswerWithCharts({ text, result, theme }) {
  const [selectedId, setSelectedId] = useState(null);
  const used = new Set();
  const chart = (viz, key) => {
    if (!viz) return null;
    used.add(viz.id || viz.type);
    return (
      <div className="cw-chart" key={key}>
        {viz.title ? <div className="cw-chart-title">{viz.title}</div> : null}
        <VizPanel viz={viz} selectedId={selectedId} onSelect={setSelectedId} />
        {viz.reason ? <div className="cw-chart-note">{viz.reason}</div> : null}
      </div>
    );
  };
  const parts = String(text || '').split(/(\[\[CHART:[^\]]+\]\])/g);
  const body = parts.map((seg, i) => {
    const m = seg.match(/^\[\[CHART:([^\]]+)\]\]$/);
    if (m) return chart(findViz(result, m[1]), `c${i}`);
    return seg.trim() ? <ChatMarkdown key={`t${i}`} text={seg} theme={theme} /> : null;
  });
  const extras = (result?.visualizations || [])
    .filter((v) => !used.has(v.id || v.type))
    .map((v, i) => chart(v, `e${i}`));
  return <div className="cw-answer">{body}{extras}</div>;
}

export default function ChatView({ thread, loading, busy, model, onModelChange, panelCollapsed, onTogglePanel, onSend, onStop, meter, models, theme, onToggleTheme }) {
  const messages = thread?.messages || [];
  const scrollRef = useRef(null);
  const taRef = useRef(null);
  const stickRef = useRef(true); // auto-stick to bottom only while the user is already at the bottom
  const [draft, setDraft] = useState('');
  const [showJump, setShowJump] = useState(false);
  const [deepResearch, setDeepResearch] = useState(false);   // chat-bar "Deep research" toggle
  const last = messages[messages.length - 1];
  const lastStages = last?.stages ? last.stages.length : 0;
  const lastSteps = last?.lookupSteps ? last.lookupSteps.length : 0;
  // a step's CONTENT grows on an UPSERT (web sources fill in, details/findings stream) without the
  // step COUNT changing — so track a size signature too, else the web-search timeline won't auto-scroll.
  const lastStepsSig = last?.lookupSteps
    ? last.lookupSteps.reduce((n, s) => n + (s.sources ? s.sources.length : 0) + (s.detail ? s.detail.length : 0), lastSteps)
    : 0;
  const lastStagesSig = last?.stages ? last.stages.reduce((n, s) => n + (s.cot ? s.cot.length : 0), lastStages) : 0;

  // stick to bottom as messages arrive AND as the last message streams (text / reasoning /
  // investigation steps / lookup steps grow) — but only if the user hasn't scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, thread?.id, last?.text, last?.reasoning, lastStages, lastSteps, lastStepsSig, lastStagesSig]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stickRef.current = near;
    setShowJump(!near);
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    stickRef.current = true;
    setShowJump(false);
  };

  // auto-grow the textarea
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, [draft]);

  const submit = () => {
    const v = draft.trim();
    if (!v || busy) return;
    onSend(v, deepResearch);
    setDraft('');
    requestAnimationFrame(() => { if (taRef.current) taRef.current.style.height = 'auto'; });
  };
  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  };

  return (
    <main className="cw-main">
      <div className="cw-topbar">
        <div className="cw-topbar-left">
          {panelCollapsed && (
            <button className="cw-iconbtn" onClick={onTogglePanel} title="Show chats" aria-label="Show chats">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
          )}
          <span className="cw-title">{thread?.title || 'New chat'}</span>
        </div>
        <div className="cw-topbar-right">
          {!panelCollapsed && (
            <button className="cw-iconbtn" onClick={onTogglePanel} title="Hide chats" aria-label="Hide chats">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
          )}
          <button className="cw-iconbtn" onClick={onToggleTheme} title="Toggle theme" aria-label="Toggle theme">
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
        </div>
      </div>

      <div className="cw-scroll" ref={scrollRef} onScroll={onScroll}>
        {messages.length === 0 ? (
          loading ? (
            <div className="cw-loading"><span className="spin spin--sm" aria-hidden="true" />Loading…</div>
          ) : (
            <div className="cw-welcome">
              <div className="cw-welcome-mark"><AtmosphorLogo height={34} /></div>
              <h2 className="cw-welcome-title">How can I help?</h2>
              <p className="cw-welcome-sub">
                Ask anything — pick a model below and watch it think, then answer.
              </p>
            </div>
          )
        ) : (
          <div className="cw-messages">
            {messages.map((m) => {
              if (m.role !== 'assistant') {
                return (
                  <div key={m.id} className="cw-msg cw-msg--user">
                    <div className="cw-bubble">{m.text}</div>
                  </div>
                );
              }
              // INVESTIGATION turn: SAME thinking block as plain chat (shimmer "Thinking…" →
              // "Thought for …" + chevron), with the live step timeline + evidence as its body,
              // then the cited case-file answer below.
              if (m.kind === 'investigation') {
                const secs = (m.stages || []).reduce((mx, s) => Math.max(mx, s.t || 0), 0);
                return (
                  <div key={m.id} className="cw-msg cw-msg--assistant">
                    <ThinkingBlock active={!!m.streaming} ms={m.thinkMs || secs * 1000} bodyClass="cw-think-body--inv">
                      {m.reasoning ? <div className="cw-think-reason">{m.reasoning}</div> : null}
                      <RjrTimeline stages={m.stages || []} live={!!m.streaming} />
                      {!m.streaming && m.result ? <RjrDetails result={m.result} /> : null}
                    </ThinkingBlock>
                    {m.result && m.result.route !== 'chat' && m.result.answer ? (
                      <AnswerWithCharts text={m.result.answer} result={m.result} theme={theme} />
                    ) : null}
                    {m.error ? <div className="cw-answer">⚠️ {m.error}</div> : null}
                  </div>
                );
              }
              // plain chat turn — a data lookup shows its OPERATION TIMELINE (scope → plan →
              // execute), a normal model turn shows its reasoning; both use the same collapsible block.
              const hasSteps = m.lookupSteps && m.lookupSteps.length > 0;
              const isDeepTurn = hasSteps && m.lookupSteps.some((s) => typeof s.kind === 'string' && s.kind.startsWith('deep'));
              const isWebTurn = isDeepTurn || (hasSteps && m.lookupSteps.some((s) => typeof s.kind === 'string' && s.kind.startsWith('web')));
              return (
                <div key={m.id} className="cw-msg cw-msg--assistant">
                  {/* ONE thinking block per turn, labeled with the TASK (web search / lookup / deep
                      research). Its body reads top→bottom: the router's decision → the tool TIMELINE →
                      the model's live reasoning over the results. The answer renders below it. There is
                      never a second "Thinking…" block. */}
                  {(m.routeThought || m.reasoning || hasSteps || (m.streaming && !m.text)) ? (
                    <ThinkingBlock active={m.streaming && !m.text} ms={m.thinkMs}
                      liveText="Thinking…" doneText="Thought for">
                      {/* Claude-style nested thinking: the router's decision, then the TOOL (web search /
                          lookup / deep research) as its OWN collapsible box with the timeline inside,
                          then the model's reasoning over the results. The answer renders below. */}
                      {m.routeThought ? <div className="cw-think-reason">{m.routeThought}</div> : null}
                      {hasSteps ? (
                        <ToolDisclosure active={m.streaming && !m.text}
                          label={isDeepTurn ? 'Deep research' : isWebTurn ? 'Web search' : 'Data lookup'}
                          liveLabel={isDeepTurn ? 'Researching the web…' : isWebTurn ? 'Searching the web…' : 'Looking it up…'}>
                          <LookupTimeline steps={m.lookupSteps} live={m.streaming && !m.text} />
                        </ToolDisclosure>
                      ) : null}
                      {m.reasoning ? <div className={`cw-think-reason${hasSteps ? ' cw-think-reason--after' : ''}`}>{m.reasoning}</div> : null}
                    </ThinkingBlock>
                  ) : null}
                  {m.text ? (
                    <div className="cw-answer">
                      <ChatMarkdown text={m.text} theme={theme} streaming={m.streaming} />
                      {m.streaming ? <span className="cw-caret" aria-hidden="true" /> : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="cw-composer">
        {showJump && (
          <button className="cw-jump" onClick={scrollToBottom} title="Scroll to bottom" aria-label="Scroll to bottom">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14" />
              <path d="m19 12-7 7-7-7" />
            </svg>
          </button>
        )}
        <div className="cw-composer-inner">
          <textarea
            ref={taRef}
            className="cw-textarea"
            rows={1}
            value={draft}
            placeholder="Message Atmosphor…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label="Message"
          />
          <div className="cw-composer-row">
            <ModelPicker model={model} onChange={onModelChange} disabled={busy} models={models} />
            <button
              type="button"
              className={`cw-deep${deepResearch ? ' cw-deep--on' : ''}`}
              onClick={() => setDeepResearch((v) => !v)}
              disabled={busy}
              aria-pressed={deepResearch}
              title={deepResearch ? 'Deep research is ON — runs parallel web research agents' : 'Deep research: run parallel web research agents'}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m21 21-4.3-4.3" />
                <path d="M11 8v6M8 11h6" />
              </svg>
              <span>Deep research</span>
            </button>
            <span className="cw-composer-spacer" />
            <ContextMeter meter={meter} model={model} models={models} />
            {busy ? (
              <button className="cw-send cw-send--stop" onClick={() => onStop?.()} title="Stop generating" aria-label="Stop generating">
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="7" y="7" width="10" height="10" rx="2" />
                </svg>
              </button>
            ) : (
              <button className="cw-send" onClick={submit} disabled={!draft.trim()} title="Send" aria-label="Send message">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 19V5" />
                  <path d="m6 11 6-6 6 6" />
                </svg>
              </button>
            )}
          </div>
        </div>
        <div className="cw-composer-hint">{busy ? 'Generating…' : 'Press Enter to send · Shift + Enter for a new line'}</div>
      </div>
    </main>
  );
}
