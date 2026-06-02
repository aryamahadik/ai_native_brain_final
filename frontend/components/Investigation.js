'use client';

import { useState } from 'react';
import './Investigation.css';
import { fetchNode } from '@/lib/investigateStream';

// Each pipeline stage gets its own logo in the timeline.
const ICONS = {
  compass: '🧭', database: '🗄️', split: '✂️', target: '🎯', lightbulb: '💡',
  network: '🕸️', ruler: '📏', gavel: '👥', 'share-nodes': '🔗', brain: '🧠',
  'scale-balanced': '⚔️', 'file-pen': '✍️', 'magnifying-glass': '🔍',
  'compass-expand': '🧭', default: '•',
};

const CONF_CLASS = { high: 'ok', medium: 'warn', low: 'bad' };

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

// ── per-stage detail renderers ───────────────────────────────────────────────
function StageDetail({ stage }) {
  const d = stage.detail || {};
  switch (stage.stage) {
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
    case 'hypotheses_prelim':
      return (
        <ul className="inv-list">
          {(d.hypotheses || []).map((h) => <li key={h.id}><b>{h.id}</b> {h.text}</li>)}
        </ul>
      );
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
      return <div className="inv-kv">confidence <b>{d.confidence}</b> · NLI grounding {g.entailed}/{g.checked}
        {g.pass_rate != null && ` (${Math.round(g.pass_rate * 100)}%)`}</div>;
    }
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

function StageCard({ stage }) {
  const [open, setOpen] = useState(false);
  const icon = ICONS[stage.icon] || ICONS.default;
  const running = stage.status === 'running';
  const hasDetail = stage.detail && Object.keys(stage.detail).length > 0;
  const prog = stage.progress;
  return (
    <div className={`inv-stage ${running ? 'running' : 'done'}`}>
      <div className="inv-rail">
        <span className="inv-icon">{running ? <span className="inv-spin" /> : icon}</span>
      </div>
      <div className="inv-body">
        <button className="inv-head" onClick={() => hasDetail && setOpen((o) => !o)} disabled={!hasDetail}>
          <span className="inv-title">{stage.title}</span>
          {prog && prog.total ? (
            <span className="inv-prog"><Bar value={prog.done} max={prog.total} />{prog.done}/{prog.total}</span>
          ) : null}
          <span className="inv-time">{stage.t?.toFixed?.(1)}s</span>
          {hasDetail && <span className={`inv-chev ${open ? 'open' : ''}`}>▾</span>}
        </button>
        {stage.cot && <div className="inv-cot">💭 {stage.cot}</div>}
        {open && hasDetail && <div className="inv-detail"><StageDetail stage={stage} /></div>}
      </div>
    </div>
  );
}

function EvidenceItem({ c, onOpenNode }) {
  const mark = c.entailed === true ? '✓' : c.entailed === false ? '✗' : '·';
  const cls = c.entailed === true ? 'ok' : c.entailed === false ? 'bad' : 'dim';
  return (
    <li className="inv-evi">
      <span className={`inv-mark ${cls}`} title={c.nli_score != null ? `NLI ${c.nli_score}` : ''}>{mark}</span>
      <span className="inv-evi-claim">{c.claim}</span>
      {c.cite && (
        <button className="inv-cite" onClick={() => c.node_id && onOpenNode?.(c.node_id)}>{c.cite}</button>
      )}
    </li>
  );
}

function NodePeek({ nodeId, onClose }) {
  const [data, setData] = useState(undefined);
  if (data === undefined) { fetchNode(nodeId).then((d) => setData(d || null)); }
  return (
    <div className="inv-peek" onClick={onClose}>
      <div className="inv-peek-card" onClick={(e) => e.stopPropagation()}>
        <button className="inv-peek-x" onClick={onClose}>×</button>
        {data === undefined ? <div className="inv-dim">loading…</div>
          : !data ? <div className="inv-dim">No detail.</div>
            : (
              <>
                <div className="inv-peek-h">{data.label || data.node?.label}</div>
                <div className="inv-dim">{data.integration || data.node?.integration} · {data.node_type || data.node?.node_type}</div>
                <div className="inv-peek-text">{data.normalized_text || data.text || data.node?.normalized_text || '—'}</div>
              </>
            )}
      </div>
    </div>
  );
}

function Section({ title, count, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="inv-section">
      <button className="inv-section-h" onClick={() => setOpen((o) => !o)}>
        <span className={`inv-chev ${open ? 'open' : ''}`}>▾</span>{title}
        {count != null && <span className="inv-count">{count}</span>}
      </button>
      {open && <div className="inv-section-body">{children}</div>}
    </div>
  );
}

export default function Investigation({ stages = [], result = null, live = false, onOpenNode }) {
  const [peek, setPeek] = useState(null);
  const openNode = onOpenNode || setPeek;

  const isChat = result && result.route === 'chat';
  if (isChat) return <div className="inv-chatreply"><MD text={result.answer} /></div>;

  return (
    <div className="investigation">
      <div className="inv-timeline">
        {stages.map((s, i) => <StageCard key={`${s.stage}-${i}`} stage={s} />)}
        {live && <div className="inv-running"><span className="inv-spin" /> investigating…</div>}
      </div>

      {result && !live && (
        <div className="inv-case">
          <div className="inv-think">💭 {result.root_cause
            ? "I've gathered and weighed the evidence — here's the verdict."
            : "I looked, but I don't have grounded evidence for this — here's what I can honestly say."}</div>

          {result.root_cause && (
            <div className="inv-rootcause">
              <span className={`inv-conf ${CONF_CLASS[result.confidence] || 'warn'}`}>{result.confidence} confidence</span>
              <h3>{result.root_cause}</h3>
            </div>
          )}

          {result.answer && <div className="inv-answer"><MD text={result.answer} /></div>}

          {result.evidence_chain?.length > 0 && (
            <Section title="Evidence chain" count={result.evidence_chain.length}>
              <ul className="inv-evilist">
                {result.evidence_chain.map((c, i) => <EvidenceItem key={i} c={c} onOpenNode={openNode} />)}
              </ul>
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
                  <button className="inv-chip click" key={i} onClick={() => n.id && openNode(n.id)}>
                    {n.integration ? `${n.integration}: ` : ''}{n.label}
                  </button>
                ))}
              </div>
            </Section>
          )}

          {result.hits?.length > 0 && (
            <Section title="Matching records" count={result.hits.length}>
              {result.hits.map((h, i) => (
                <div className="inv-row" key={i}><span className="inv-tag">{h.integration}</span>
                  <button className="inv-row-label link" onClick={() => h.id && openNode(h.id)}>{h.label}</button></div>
              ))}
            </Section>
          )}

          {result.grounding && result.grounding.checked > 0 && (
            <div className="inv-grounding">
              NLI ground-check: {result.grounding.entailed}/{result.grounding.checked} claims entailed by their sources
              {result.caveat && <span className="inv-caveat"> · {result.caveat}</span>}
            </div>
          )}
        </div>
      )}

      {peek && !onOpenNode && <NodePeek nodeId={peek} onClose={() => setPeek(null)} />}
    </div>
  );
}
