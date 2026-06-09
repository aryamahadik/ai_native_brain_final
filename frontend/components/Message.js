'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import './Message.css';
import Timeline from './Timeline';
import { RjrThinking, LiveVizBuilding } from './Investigation';
import { InvestigationViz, VizPanel } from './InvestigationViz';
import InvestigationAnswer from './InvestigationAnswer';
import InvestigationFlow from './InvestigationFlow';
import LookupResults from './LookupResults';
import { buildEvidenceCitations } from '@/lib/parseCaseFile';
import '@/components/InvestigationViz.css';

// Structured ReportSpec renderer (R12). Lazy + ssr:false — it pulls in recharts.
const ReportView = dynamic(() => import('./report/ReportView'), { ssr: false });

const CITATION_RE = /^\[(e?\d+)\]$/;

function preprocessCitations(md) {
  let out = (md || '').replace(/\](\s*)\[/g, '] [');
  out = out.replace(/\[(e?\d+)\]/g, '`[$1]`');
  return out;
}

function fmtThinkingTime(seconds) {
  if (seconds < 1) return `${Math.round(seconds * 1000)}ms`;
  if (seconds < 60) return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return s ? `${m}m ${s}s` : `${m}m`;
}

function isMeaningful(inv) {
  return !!(inv && (inv.cotText || inv.route));
}

// Client-side typewriter — visible word-by-word reveal for investigation answers.
const _answerTwDone = new Set();

function useTypewriter(text, enabled, messageId) {
  const alreadyDone = messageId ? _answerTwDone.has(messageId) : false;
  const shouldAnimate = enabled && !alreadyDone;
  const [shown, setShown] = useState(shouldAnimate ? '' : (text || ''));
  const [typing, setTyping] = useState(!!shouldAnimate);
  useEffect(() => {
    if (!shouldAnimate) {
      setShown(text || '');
      setTyping(false);
      if (messageId && text) _answerTwDone.add(messageId);
      return undefined;
    }
    const src = text || '';
    setShown('');
    setTyping(true);
    const tokens = src.split(/(\s+)/);
    const total = tokens.length;
    if (!total) {
      setShown(src);
      setTyping(false);
      if (messageId) _answerTwDone.add(messageId);
      return undefined;
    }
    const step = Math.max(1, Math.ceil(total / 200));
    let i = 0;
    const id = setInterval(() => {
      i += step;
      if (i >= total) {
        setShown(src);
        setTyping(false);
        if (messageId) _answerTwDone.add(messageId);
        clearInterval(id);
      } else {
        setShown(tokens.slice(0, i).join(''));
      }
    }, 30);
    return () => clearInterval(id);
  }, [text, shouldAnimate, messageId]);
  return { shown, typing };
}

function fmtSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function CitationChip({ id, citations, onOpenCitation }) {
  const num = id.replace(/^e/, '');
  const citation = citations?.[id];
  const clickable = !!citation && !!onOpenCitation;
  return (
    <span
      className={`md-citation${clickable ? ' md-citation--clickable' : ''}`}
      onClick={clickable ? () => onOpenCitation(citation) : undefined}
      onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenCitation(citation); } } : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      title={citation?.claim || `Citation ${num}`}
      aria-label={`Citation ${num}`}
    >
      {num}
    </span>
  );
}

function CodeBlock({ language, value }) {
  const [copied, setCopied] = useState(false);
  const onCopy = () => {
    navigator.clipboard?.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="code-block">
      <div className="code-block-header">
        <span className="code-block-lang">{language || 'code'}</span>
        <button className={`code-block-copy${copied ? ' copied' : ''}`} onClick={onCopy}>
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <SyntaxHighlighter
        language={language || 'text'}
        style={vscDarkPlus}
        wrapLongLines
        customStyle={{
          margin: 0,
          padding: '14px 16px',
          background: '#0d1117',
          fontSize: '12.5px',
          lineHeight: '1.6',
          fontFamily: 'var(--font-mono)',
          borderRadius: '0 0 8px 8px',
        }}
      >
        {value.replace(/\n$/, '')}
      </SyntaxHighlighter>
    </div>
  );
}

function CopyBtn({ text }) {
  const [copied, setCopied] = useState(false);
  const onCopy = () => {
    navigator.clipboard?.writeText(text || '');
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button className={`copy-btn${copied ? ' copy-btn--copied' : ''}`} onClick={onCopy} title="Copy">
      {copied ? (
        <svg className="copy-check ic" style={{ width: 15, height: 15 }}><use href="#i-check" /></svg>
      ) : (
        <svg className="ic" style={{ width: 15, height: 15 }}><use href="#i-copy" /></svg>
      )}
    </button>
  );
}

function InlineInvestigation({ investigation }) {
  const [open, setOpen] = useState(false);
  const label = investigation.thinkingSeconds > 0
    ? `Thought for ${fmtThinkingTime(investigation.thinkingSeconds)}`
    : 'Thought';
  return (
    <div className="inline-investigation">
      <button
        className={`investigation-toggle${open ? ' investigation-toggle--open' : ''}`}
        onClick={() => setOpen((o) => !o)}
      >
        <svg className="investigation-toggle-chevron ic" style={{ width: 12, height: 12 }}><use href="#i-chev-down" /></svg>
        <span>{label}</span>
      </button>
      {open && (
        <div className="investigation-expanded">
          <Timeline
            cotText={investigation.cotText || ''}
            cotStreaming={false}
            routeInfo={investigation.route ? { route: investigation.route, tools: investigation.tools || [], integrations: investigation.integrations || [], reason: investigation.reason } : null}
          />
        </div>
      )}
    </div>
  );
}

// Investigation answer = the model's RAW markdown + its LLM-placed grounded charts. The model
// drops [[CHART:ref]] markers; we split on them, render markdown between, and drop the grounded
// chart panel inline at each marker (data is real — the model only chose which/where).
// Split the answer into reveal-blocks: chart markers + paragraph blocks (split on blank lines so
// tables/lists stay whole and never break mid-reveal).
function splitAnswerBlocks(content) {
  const out = [];
  for (const part of String(content || '').split(/(\[\[CHART:[a-z_]+\]\])/)) {
    const m = part.match(/^\[\[CHART:([a-z_]+)\]\]$/);
    if (m) { out.push({ kind: 'chart', ref: m[1] }); continue; }
    for (const para of part.split(/\n{2,}/)) {
      if (para.trim()) out.push({ kind: 'md', value: para });
    }
  }
  return out;
}
const _revealDone = new Set();   // animate the reveal once per message, never on re-render/toggle

// ── Graph-generation reveal — when a chart first appears its data elements BUILD IN (flow nodes
// pop, timeline rows / hypothesis cards rise, KPIs rise, any SVG bars grow + lines draw) with a
// stagger, instead of materialising fully-formed. Runs once per chart DOM, honours reduced-motion,
// and only sets inline `animation` (the keyframes live in InvestigationViz.css). The wrapper's
// .chart-making opacity fade masks the first-frame state, so there's no pop-then-hide flash. ──
const _CH_EASE = 'cubic-bezier(.16,1,.3,1)';
const _CH_SPRING = 'cubic-bezier(.34,1.56,.64,1)';
const _chartRevealed = typeof WeakSet !== 'undefined' ? new WeakSet() : null;

function revealChart(root) {
  if (!root || (_chartRevealed && _chartRevealed.has(root))) return;
  if (_chartRevealed) _chartRevealed.add(root);
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  } catch (e) { /* no matchMedia */ }
  const stagger = (sel, make, cap = 28) => {
    root.querySelectorAll(sel).forEach((el, i) => { el.style.animation = make(Math.min(i, cap)); });
  };
  // flow: nodes pop in one by one, then their connectors fade
  stagger('.iviz-flow-node', (i) => `ch-pop .44s ${_CH_SPRING} ${0.04 + i * 0.08}s backwards`);
  stagger('.iviz-flow-connector-line, .iviz-flow-connector-label, .iviz-flow-connector-arrow',
          (i) => `ch-edge .5s ease ${0.34 + i * 0.05}s backwards`, 32);
  // timeline TABLE rows fade in row-by-row (opacity-only — safe on <tr>), hypothesis cards rise
  stagger('.iviz-tlt-row', (i) => `ch-edge .4s ${_CH_EASE} ${i * 0.045}s backwards`, 40);
  stagger('.iviz-hyp-card', (i) => `ch-rise .52s ${_CH_EASE} ${i * 0.09}s backwards`);
  // impact KPIs + chart panels rise
  stagger('.iviz-kpi-row > *, .iviz-chart-panel', (i) => `ch-rise .5s ${_CH_EASE} ${i * 0.07}s backwards`);
  // any SVG charts: bars grow from baseline, nodes pop, lines/edges draw
  root.querySelectorAll('svg rect').forEach((el, i) => {
    el.style.transformBox = 'fill-box'; el.style.transformOrigin = 'center bottom';
    el.style.animation = `ch-grow .5s ${_CH_EASE} ${Math.min(i, 26) * 0.04}s backwards`;
  });
  root.querySelectorAll('svg circle, svg ellipse').forEach((el, i) => {
    el.style.transformBox = 'fill-box'; el.style.transformOrigin = 'center';
    el.style.animation = `ch-pop .42s ${_CH_SPRING} ${0.15 + Math.min(i, 24) * 0.045}s backwards`;
  });
  root.querySelectorAll('svg path, svg line, svg polyline').forEach((el, i) => {
    try {
      const L = el.getTotalLength ? el.getTotalLength() : 0;
      if (L) {
        el.style.strokeDasharray = String(L); el.style.strokeDashoffset = String(L);
        el.style.animation = `ch-draw .55s ${_CH_EASE} ${0.1 + Math.min(i, 20) * 0.04}s forwards`;
      }
    } catch (e) { /* svg not laid out yet */ }
  });
}

function InlineChart({ viz, animate }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!animate) return undefined;
    const root = ref.current;
    // one frame so VizPanel has painted its DOM, then build its elements in
    const raf = requestAnimationFrame(() => revealChart(root));
    return () => cancelAnimationFrame(raf);
  }, [animate]);
  return (
    <figure ref={ref} className={`inline-chart${animate ? ' chart-making' : ''}`}>
      {viz.title && (
        <figcaption className="inline-chart-title">{String(viz.title).replace(/\*\*/g, '')}</figcaption>
      )}
      <VizPanel viz={viz} />
    </figure>
  );
}

function InvestigationMarkdown({ content, charts, components, animate, messageId }) {
  const blocks = useMemo(() => splitAnswerBlocks(content), [content]);
  const already = !animate || (messageId && _revealDone.has(messageId));
  const [revealed, setRevealed] = useState(already ? blocks.length : 0);

  useEffect(() => {
    if (already) { setRevealed(blocks.length); return undefined; }
    if (revealed >= blocks.length) { if (messageId) _revealDone.add(messageId); return undefined; }
    const cur = blocks[revealed];
    const delay = revealed === 0 ? 60 : (cur && cur.kind === 'chart' ? 460 : 190);
    const t = setTimeout(() => setRevealed((r) => r + 1), delay);
    return () => clearTimeout(t);
  }, [already, revealed, blocks.length, messageId]);

  const writing = !already && revealed < blocks.length;
  return (
    <>
      {blocks.slice(0, revealed).map((b, i) => {
        if (b.kind === 'chart') {
          const viz = charts && charts[b.ref];
          if (!viz) return null;
          return <InlineChart key={`c${i}`} viz={viz} animate={animate} />;
        }
        return (
          <div key={`b${i}`} className={`ans-block${animate ? ' ans-block--in' : ''}`}>
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
              {preprocessCitations(b.value)}
            </ReactMarkdown>
          </div>
        );
      })}
      {writing && <span className="write-caret" aria-hidden="true" />}
    </>
  );
}

export default function Message({
  message,
  index = 0,
  isLast = false,
  isStreaming = false,
  onOpenCitation,
  liveVizBuilding = null,
  onVizTimelineComplete,
  onAnswerTypingChange,
}) {
  const isUser = message.role === 'user';
  const delay = Math.min(index * 30, 120);

  const components = useMemo(() => ({
    pre: ({ children }) => <>{children}</>,
    code: ({ className, children }) => {
      const text = String(children ?? '');
      const trimmed = text.trim();
      const cite = trimmed.match(CITATION_RE);
      if (cite) return <CitationChip id={cite[1]} citations={message.citations} onOpenCitation={onOpenCitation} />;
      const match = /language-(\w+)/.exec(className || '');
      const multiline = text.includes('\n');
      if (match || multiline) return <CodeBlock language={match?.[1]} value={text} />;
      return <code className="inline-code">{children}</code>;
    },
    p: ({ children }) => <p className="md-p">{children}</p>,
    h1: ({ children }) => <h1 className="md-h1">{children}</h1>,
    h2: ({ children }) => <h2 className="md-h2">{children}</h2>,
    h3: ({ children }) => <h3 className="md-h3">{children}</h3>,
    ul: ({ children }) => <ul className="md-ul">{children}</ul>,
    ol: ({ children }) => <ol className="md-ol">{children}</ol>,
    li: ({ children }) => <li className="md-li">{children}</li>,
    blockquote: ({ children }) => <blockquote className="md-blockquote">{children}</blockquote>,
    a: ({ children, href }) => <a className="md-link" href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
    table: ({ children }) => <div className="md-table-wrap"><table className="md-table">{children}</table></div>,
    strong: ({ children }) => <strong className="md-strong">{children}</strong>,
    em: ({ children }) => <em className="md-em">{children}</em>,
    hr: () => <hr className="md-hr" />,
  }), [message.citations, onOpenCitation]);

  const isRjr = !isStreaming && message.investigation?.kind === 'rjr';
  const showInvestigation = !isStreaming && !isRjr && isMeaningful(message.investigation);
  const rjrResult = message.investigation?.result;
  const rjrCitations = useMemo(
    () => (isRjr ? buildEvidenceCitations(rjrResult) : null),
    [isRjr, rjrResult],
  );
  // R12 structured report: when present, the woven InvestigationFlow replaces the
  // separate prose answer + ReportView. Lookup route + pre-R12 results (no report)
  // keep their CURRENT rendering exactly — zero regression.
  const hasReport = isRjr && !!rjrResult?.report;
  const useFlow = hasReport && rjrResult?.route !== 'lookup';
  // RAW-PROSE investigations: render the model's markdown answer directly (tables / code blocks via
  // remark-gfm) and DROP the deterministic report template + its graphs. The LLM places its own data
  // presentations inline. Lookup + chat keep their existing rendering untouched.
  const isInvestigation = isRjr && rjrResult?.route !== 'lookup';
  // ReportView's cite handles fire onOpenCitation(node_id|ref, ref). Adapt to the
  // existing CitationDetailPanel, which expects a citation object. Look the ref up
  // in the evidence-citation map; fall back to a minimal object so a click still opens.
  const onOpenReportCitation = useMemo(() => {
    if (!hasReport || !onOpenCitation) return undefined;
    return (nodeIdOrRef, ref) => {
      const key = ref || nodeIdOrRef;
      const meta = (rjrCitations && key && rjrCitations[key]) || null;
      onOpenCitation(meta || { id: ref || nodeIdOrRef, node_id: nodeIdOrRef });
    };
  }, [hasReport, onOpenCitation, rjrCitations]);
  const animate = !isUser && !isStreaming && !!message.animate;
  const { shown, typing } = useTypewriter(message.content || '', animate, message.id);
  const content = useMemo(() => preprocessCitations(shown), [shown]);
  const vizGate = liveVizBuilding ? liveVizBuilding.complete : true;
  const showGraphs = isRjr && !typing && vizGate
    && message.investigation?.result?.visualizations?.length > 0;

  useEffect(() => {
    if (!onAnswerTypingChange || !isRjr) return;
    onAnswerTypingChange(typing);
  }, [typing, onAnswerTypingChange, isRjr]);

  return (
    <div className={`message-wrapper message-wrapper--${isUser ? 'user' : 'ai'}`} style={{ animationDelay: `${delay}ms` }}>
      <div className={`message-row${isUser ? ' message-row--user' : ''}`}>
        <div className={`message-bubble message-bubble--${isUser ? 'user' : 'ai'}${message.isError ? ' message-bubble--error' : ''}`}>
          {isUser ? (
            <>
              {message.attachments?.length > 0 && (
                <div className="message-attachments">
                  {message.attachments.map((a, i) => (
                    <div key={i} className={`msg-att msg-att--${a.kind}`}>
                      <span className="msg-att-icon">
                        <svg className="ic" style={{ width: 14, height: 14 }}><use href="#i-file" /></svg>
                      </span>
                      <div className="msg-att-meta">
                        <span className="msg-att-name" title={a.name}>{a.name}</span>
                        {a.size > 0 && <span className="msg-att-size">{fmtSize(a.size)}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {message.content && message.content !== '(see attached files)' && (
                <p className="message-user-text">{message.content}</p>
              )}
            </>
          ) : (
            <>
              {showInvestigation && <InlineInvestigation investigation={message.investigation} />}
              {isRjr && !liveVizBuilding?.running && <RjrThinking investigation={message.investigation} />}
              {isRjr && message.investigation?.result?.route === 'lookup' && (
                <LookupResults
                  result={message.investigation.result}
                  onOpenRecord={(r) => onOpenCitation?.({
                    id: r.external_id || r.id, claim: r.label, node_id: r.id, timestamp: r.timestamp,
                  })}
                />
              )}
              {/* The answer. For RJR + a structured report → ONE woven flow
                  (prose spine + report visuals inline + caret). Otherwise the
                  plain prose: case-file for RJR, markdown elsewhere. */}
              <div className={`message-content${(isStreaming || typing) ? ' message-content--streaming' : ''}`}>
                {isInvestigation ? (
                  // The model's RAW markdown investigation + its LLM-placed grounded charts inline.
                  <InvestigationMarkdown
                    content={message.content || ''}
                    charts={rjrResult?.charts}
                    components={components}
                    animate={animate}
                    messageId={message.id}
                  />
                ) : isRjr ? (
                  <InvestigationAnswer
                    content={shown}
                    typing={typing}
                    citations={rjrCitations}
                    onOpenCitation={onOpenCitation}
                  />
                ) : (
                  // chat / plain assistant reply — SAME block-by-block generation reveal as the
                  // investigation (fade-up blocks + caret), not the old char-by-char typewriter.
                  <InvestigationMarkdown
                    content={message.content || ''}
                    charts={null}
                    components={components}
                    animate={animate}
                    messageId={message.id}
                  />
                )}
                {!useFlow && isStreaming && <span className="streaming-cursor" />}
              </div>
              {isRjr && !typing && liveVizBuilding?.running && (
                <LiveVizBuilding
                  stages={liveVizBuilding.stages}
                  startedAt={liveVizBuilding.startedAt}
                  running={liveVizBuilding.running !== false}
                  onComplete={onVizTimelineComplete}
                />
              )}
              {/* Non-woven fallback: a report on the lookup route never renders
                  a ReportView; pre-R12 results (no report) fall back to the old
                  5-panel viz — zero regression. The woven flow above already
                  rendered the report's visuals, so it adds nothing here. */}
              {/* Template report + deterministic graphs REMOVED for investigations — the model
                  places its own data presentations (tables / diagrams) inline in the raw markdown
                  above. Non-investigation (legacy) results keep the old viz panel. */}
              {!isInvestigation && !useFlow && showGraphs && (
                <InvestigationViz visualizations={message.investigation.result.visualizations} />
              )}
            </>
          )}
        </div>
      </div>

      {!isUser && !isStreaming && (
        <div className={`message-actions${isLast ? ' message-actions--visible' : ''}`}>
          <CopyBtn text={message.content} />
          {message.tokensPerSecond != null && (
            <div className="message-token-stat">
              <svg className="ic" style={{ width: 12, height: 12 }}><use href="#i-clock" /></svg>
              <span>{message.tokensPerSecond} t/s</span>
            </div>
          )}
          <button className="message-action-btn" title="Good response" aria-label="Good response">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M5 7l2.5-4.5c.8 0 1.5.7 1.5 1.5V6h3.2c.7 0 1.2.6 1 1.3l-1.1 4.2c-.1.6-.7 1-1.3 1H5z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
              <rect x="2" y="7" width="3" height="6.5" rx="1" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </button>
          <button className="message-action-btn" title="Bad response" aria-label="Bad response">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M11 9L8.5 13.5c-.8 0-1.5-.7-1.5-1.5V10H3.8c-.7 0-1.2-.6-1-1.3l1.1-4.2c.1-.6.7-1 1.3-1H11z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
              <rect x="11" y="2.5" width="3" height="6.5" rx="1" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
