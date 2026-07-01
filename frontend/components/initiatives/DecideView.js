'use client';

/*
  Decide → Solutions tab. Shows the initiative's SOLUTIONS: the DEFAULT set generated from the investigation
  at create (the PM picks the starting / current one), plus solutions that new signals attached to, branched
  to, or seeded. Each attached signal carries a 4-level WORTH verdict (green/yellow/grey/red) + a grounded
  "how it helps" note. Built + cached server-side (no LLM re-run on view) — this is a pure read + a select.

  Self-contained like HypothesesView/CorrelationsView, OUR theme (design-system tokens, iv-dec-*).
*/

import { useState, useEffect, useCallback, useRef } from 'react';
import { getSolutions, getHypotheses, selectSolution, removeSolution, removeSolutionSignal } from '@/lib/initiativesApi';
import { addSolutionTask, moveToAct, listTasks } from '@/lib/actApi';
import { toast, confirmDialog } from '@/lib/notify';

// ── data colours (kept hardcoded per the theme rule — the worth scale + relation) ──
const WORTH = {
  green:  { color: '#2f9e6b', label: 'worth it' },
  yellow: { color: '#b8862f', label: 'a little worth it' },
  grey:   { color: '#8a8478', label: 'neutral' },
  red:    { color: '#c0492b', label: 'not worth it' },
};
const RELATION = {
  aligns:      { label: 'aligns',      color: '#2f9e6b' },
  contradicts: { label: 'contradicts', color: '#c0492b' },
  neither:     { label: 'related',     color: '#8a8478' },
};
const SRC = {
  chat:       { icon: '💬', label: 'Live chat' },
  transcript: { icon: '🎙️', label: 'Meeting' },
  meeting:    { icon: '🎙️', label: 'Meeting' },
  file:       { icon: '📄', label: 'File' },
  page:       { icon: '📃', label: 'Page' },
};

// ── inline icons (stroke, currentColor) ──
const G = {
  chev: <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  pin: <g><circle cx="12" cy="5" r="2.3" /><path d="M12 7.3V21M5.5 12.5a6.5 6.5 0 0013 0M5.5 12.5H3M18.5 12.5H21" strokeLinecap="round" strokeLinejoin="round" /></g>,
  check: <path d="M5 12.5l4.2 4.2L19 6.5" strokeLinecap="round" strokeLinejoin="round" />,
  spark: <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z" strokeLinejoin="round" />,
  bulb: <g><path d="M9 18h6M10 21h4" strokeLinecap="round" /><path d="M12 3a6 6 0 00-4 10.5c.8.8 1.3 1.5 1.5 2.5h5c.2-1 .7-1.7 1.5-2.5A6 6 0 0012 3z" strokeLinejoin="round" /></g>,
  link: <path d="M9 15l6-6M10.5 7l1.2-1.2a3.5 3.5 0 015 5L16.5 12M13.5 17l-1.2 1.2a3.5 3.5 0 01-5-5L8.5 12" strokeLinecap="round" strokeLinejoin="round" />,
  trash: <path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m-9 0l1 13a1 1 0 001 1h6a1 1 0 001-1l1-13" strokeLinecap="round" strokeLinejoin="round" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />,
  chevL: <path d="M15 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />,
  chevR: <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />,
  star: <path d="M12 3l2.4 7.4H22l-6.2 4.5 2.4 7.3L12 17.8l-6.2 4.4 2.4-7.3L2 10.4h7.6z" strokeLinejoin="round" />,
  plus: <path d="M12 5v14M5 12h14" strokeLinecap="round" />,
  dot: <circle cx="12" cy="12" r="3.2" />,
  layers: <path d="M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" strokeLinecap="round" strokeLinejoin="round" />,
};
function Ic({ k, size = 14, fill = false }) {
  return (
    <svg className="iv-dec-ic" viewBox="0 0 24 24" width={size} height={size} fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" aria-hidden="true">{G[k] || G.dot}</svg>
  );
}

function deriveEffort(sol) {
  const n = sol.support || (sol.attachments || []).length;
  if (n <= 5) return 'S';
  if (n <= 20) return 'M';
  return 'L';
}

function deriveVerdict(sol) {
  const atts = sol.attachments || [];
  if (!atts.length) return { label: 'review', kind: 'warn' };
  const rank = { green: 4, yellow: 3, grey: 2, red: 1 };
  let best = 'grey';
  let bestR = 0;
  for (const a of atts) {
    const r = rank[a.worth] || 2;
    if (r > bestR) { bestR = r; best = a.worth; }
  }
  if (best === 'green') return { label: 'worth it', kind: 'success' };
  if (best === 'yellow') return { label: 'maybe', kind: 'warn' };
  if (best === 'red') return { label: 'not worth it', kind: 'danger' };
  return { label: 'neutral', kind: 'warn' };
}

function RouteCard({ a, routing, onAccept, onReject, acceptBusy, rejectBusy, canAccept }) {
  const [open, setOpen] = useState(false);
  const w = WORTH[a.worth] || WORTH.grey;
  const rel = RELATION[a.relation] || RELATION.neither;
  const src = SRC[a.source] || SRC.chat;
  const isLive = a.source === 'chat' || a.source === 'transcript';
  const memberCount = a.member_count || (a.members ? a.members.length : 0);
  const worthScore = a.worth_score != null ? `R ${Number(a.worth_score).toFixed(1)}` : null;
  return (
    <div className={`iv-dec-route${open ? ' open' : ''}`}>
      <div className="iv-dec-route-head" onClick={() => setOpen(!open)} role="button" tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open); } }}>
        <span className="iv-dec-route-src" aria-hidden="true">{src.icon}</span>
        <div className="iv-dec-route-grow">
          <div className="iv-dec-route-t">{a.label || 'Signal'}{a.count > 1 ? ` (×${a.count})` : ''}</div>
          <div className="iv-dec-route-meta">
            <span style={{ color: rel.color }}>{rel.label}</span>
            <span className="iv-dec-route-dot">·</span>
            <span style={{ color: w.color }}>{w.label}</span>
            {worthScore && (
              <>
                <span className="iv-dec-route-dot">·</span>
                <span className="iv-dec-route-score">{worthScore}</span>
              </>
            )}
            {routing && !routing.hideTarget && (
              <>
                <span className="iv-dec-route-arrow"><Ic k="arrowR" size={11} /></span>
                <span style={{ color: routing.color }}>{routing.label}</span>
              </>
            )}
            {isLive && (
              <>
                <span className="iv-dec-route-dot">·</span>
                <span className="iv-dec-route-live">LIVE</span>
              </>
            )}
            {a.count > 0 && (
              <>
                <span className="iv-dec-route-dot">·</span>
                <span className="">{a.count} record{a.count > 1 ? 's' : ''}</span>
              </>
            )}
            {memberCount > 0 && (
              <>
                <span className="iv-dec-route-dot">·</span>
                <span className="iv-dec-route-members-count">{memberCount} attached</span>
              </>
            )}
          </div>
        </div>
        <span className="iv-dec-route-exp"><Ic k="chev" size={14} /></span>
      </div>
      {open && a.how && <div className="iv-dec-route-why">{a.how}</div>}
      {open && a.members && a.members.length > 0 && (
        <div className="iv-dec-route-members">
          {a.members.map((m, mi) => (
            <div className="iv-dec-route-member" key={mi}>
              <span className="iv-dec-route-member-src">{src.icon}</span>
              <span className="iv-dec-route-member-label">{m.label}</span>
              {m.count > 1 && <span className="iv-dec-route-member-count">×{m.count}</span>}
            </div>
          ))}
        </div>
      )}
      <div className="iv-dec-route-act">
        <button type="button" className="iv-btn iv-btn--accent iv-btn--sm" disabled={acceptBusy || !canAccept}
          onClick={() => onAccept && onAccept(a)}>
          <Ic k="check" size={13} /> {acceptBusy ? 'Adding…' : 'Accept · create task'}
        </button>
        <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" disabled={rejectBusy}
          onClick={() => onReject && onReject(a)}>Reject</button>
        <span className="iv-dec-route-rec">{a.worth === 'green' ? 'recommended' : 'review first'}</span>
      </div>
    </div>
  );
}

// ── Alignment panel — every hypothesis this solution is scored against (server-computed embedding-cosine
// fit, sol.hyp_fit), the best fit highlighted, sorted anchored-first so the PM can see at a glance whether
// a solution actually addresses the ANCHORED hypothesis (not just whichever one it fits best). ──────────
function HypAlignPanel({ sol, hyps, filter, onSetFilter }) {
  const fitById = {};
  for (const f of (sol.hyp_fit || [])) fitById[f.id] = f.score;
  let topConfId = null, topConf = -1;
  for (const h of hyps) {
    const pct = h.confidence_pct != null ? h.confidence_pct : -1;
    if (pct > topConf) { topConf = pct; topConfId = h.id; }
  }
  let list = hyps.filter((h) => fitById[h.id] != null);
  if (filter === 'anchored') list = list.filter((h) => h.anchored);
  list = [...list].sort((a, b) => {
    if (!!b.anchored !== !!a.anchored) return (b.anchored ? 1 : 0) - (a.anchored ? 1 : 0);
    return (fitById[b.id] || 0) - (fitById[a.id] || 0);
  });
  const anchoredCount = hyps.filter((h) => h.anchored).length;

  return (
    <div className="iv-dec-align">
      <div className="iv-dec-align-head">
        <div className="iv-dec-align-head-l">
          <span className="iv-dec-block-eyebrow">Hypothesis alignment</span>
          <span className="iv-dec-align-sub">Every hypothesis this solution is scored against — the best fit is highlighted.</span>
        </div>
        <span className="iv-clsfilter">
          <button type="button" className={`iv-clsfilter-btn${filter === 'all' ? ' on' : ''}`}
            onClick={() => onSetFilter('all')}>All</button>
          <button type="button" className={`iv-clsfilter-btn${filter === 'anchored' ? ' on' : ''}`}
            onClick={() => onSetFilter('anchored')} disabled={!anchoredCount}>Anchored only</button>
        </span>
      </div>
      {list.length === 0 ? (
        <p className="iv-dec-faint" style={{ margin: 0 }}>
          {filter === 'anchored'
            ? 'No anchored hypothesis to show — switch the filter to "All".'
            : 'No hypotheses scored against this solution yet.'}
        </p>
      ) : (
        <div className="iv-dec-align-list">
          {list.map((h) => {
            const aligned = sol.best_fit_hyp_id != null && h.id === sol.best_fit_hyp_id;
            const score = fitById[h.id];
            return (
              <div key={h.id} className={`iv-dec-align-card${aligned ? ' iv-dec-align-card--best' : ''}`}>
                <div className="iv-dec-align-card-top">
                  <span className="iv-dec-align-tags">
                    <span className={`iv-dec-chip${h.anchored ? ' iv-dec-chip--accent' : ''}`}>
                      {h.anchored ? `ANCHORED · ${h.human_id || h.id}` : (h.human_id || h.id)}
                    </span>
                    {h.id === topConfId && <span className="iv-dec-chip iv-dec-chip--ok">TOP CONFIDENCE</span>}
                    {aligned && <span className="iv-dec-chip iv-dec-chip--active">BEST FIT</span>}
                  </span>
                  <span className="iv-dec-align-score">{score != null ? score.toFixed(2) : '—'}</span>
                </div>
                <div className="iv-dec-align-card-t">{h.statement}</div>
                {h.rationale && (
                  <p className="iv-dec-align-card-r">
                    {aligned && <b className="iv-dec-align-strong">This solution best fits this hypothesis. </b>}
                    {h.rationale}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SolBlockRow({ sol, index, pendingSignals, reviewOpen, onToggleReview, onOpenDetail, onAccept, onReject, acceptBusySig, attBusy, canAccept, hyps, alignOpen, onToggleAlign, alignFilter, onSetAlignFilter }) {
  const atts = sol.attachments || [];
  const verdict = deriveVerdict(sol);
  const effort = deriveEffort(sol);
  const totalReview = atts.length + (pendingSignals || []).length;
  return (
    <div className="iv-dec-sol-block">
      <div className="iv-dec-sol-head">
        <span className="iv-dec-hyprow-rank" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') onOpenDetail(sol); }}>
          {sol.is_current ? <Ic k="star" size={15} fill /> : index + 1}
        </span>
        <div className="iv-dec-sol-grow" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') onOpenDetail(sol); }}>
          <div className="iv-dec-hyprow-t">{sol.statement}</div>
          <div className="iv-dec-hyprow-m">
            <span className="iv-ent-code">{sol.human_id || sol.id}</span>
            {sol.is_current && <span className="iv-dec-chip iv-dec-chip--accent">CURRENT</span>}
            <span>Effort {effort}</span>
            <span className="iv-isep">·</span>
            <span className="iv-dec-status">
              <span className={`iv-dec-dot iv-dec-dot--${verdict.kind}`} />
              {verdict.label}
            </span>
            {atts.length > 0 && (
              <>
                <span className="iv-isep">·</span>
                <span style={{ color: '#2f9e6b' }}>{atts.length} attached</span>
              </>
            )}
            {(pendingSignals || []).length > 0 && (
              <>
                <span className="iv-isep">·</span>
                <span style={{ color: 'var(--accent)' }}>{(pendingSignals || []).length} pending</span>
              </>
            )}
          </div>
        </div>
        {totalReview > 0 && (
          <button type="button" className={`iv-btn iv-btn--sm iv-dec-review-btn${reviewOpen ? ' open' : ''}`}
            onClick={(e) => { e.stopPropagation(); onToggleReview(); }}>
            <span className="iv-dec-dot iv-dec-dot--accent" />
            {totalReview} to review <Ic k="chev" size={13} />
          </button>
        )}
        {hyps.length > 0 && (
          <button type="button" className={`iv-btn iv-btn--sm iv-dec-align-btn${alignOpen ? ' open' : ''}`}
            onClick={(e) => { e.stopPropagation(); onToggleAlign(); }}>
            <Ic k="layers" size={13} /> Alignment <Ic k="chev" size={13} />
          </button>
        )}
        <span className="iv-dec-hyprow-chev" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') onOpenDetail(sol); }} aria-label="Open solution detail">
          <Ic k="chevR" size={16} />
        </span>
      </div>
      {reviewOpen && totalReview > 0 && (
        <div className="iv-dec-sol-sigs">
          <div className="iv-dec-sig-grid">
            {(pendingSignals || []).map((a) => (
              <RouteCard key={a.signal_id} a={a}
                routing={{ label: 'this solution', color: 'var(--accent)', hideTarget: false }}
                onAccept={onAccept} onReject={onReject}
                acceptBusy={acceptBusySig === a.signal_id}
                rejectBusy={attBusy === a.signal_id}
                canAccept={canAccept} />
            ))}
            {atts.map((a) => (
              <RouteCard key={a.signal_id} a={a}
                routing={{ label: 'this solution', color: 'var(--accent)', hideTarget: true }}
                onAccept={onAccept} onReject={onReject}
                acceptBusy={acceptBusySig === a.signal_id}
                rejectBusy={attBusy === a.signal_id}
                canAccept={canAccept} />
            ))}
          </div>
        </div>
      )}
      {alignOpen && hyps.length > 0 && (
        <div className="iv-dec-sol-sigs">
          <HypAlignPanel sol={sol} hyps={hyps} filter={alignFilter} onSetFilter={onSetAlignFilter} />
        </div>
      )}
    </div>
  );
}

function ProposedNewBlock({ sol, open, onToggle, onOpenDetail, onAccept, onReject, acceptBusySig, attBusy, canAccept }) {
  const atts = sol.attachments || [];
  const verdict = deriveVerdict(sol);
  return (
    <div className="iv-dec-sol-block iv-dec-sol-block--new">
      <div className="iv-dec-sol-head">
        <span className="iv-dec-hyprow-rank" onClick={onToggle} role="button" tabIndex={0}>
          <Ic k="plus" size={14} />
        </span>
        <div className="iv-dec-sol-grow" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}>
          <div className="iv-dec-hyprow-t">New solution · {sol.statement}</div>
          <div className="iv-dec-hyprow-m">
            <span className="iv-dec-chip iv-dec-chip--mono">NEW</span>
            <span>from validated signal cluster</span>
            <span className="iv-isep">·</span>
            <span className="iv-dec-status">
              <span className={`iv-dec-dot iv-dec-dot--${verdict.kind}`} />
              {verdict.label}
            </span>
          </div>
        </div>
        <span className={`iv-dec-sol-toggle${open ? ' open' : ''}`} onClick={onToggle} role="button" tabIndex={0}
          aria-expanded={open}>
          <Ic k="chev" size={14} />
        </span>
        <span className="iv-dec-hyprow-chev" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          aria-label="Open solution detail">
          <Ic k="chevR" size={16} />
        </span>
      </div>
      {open && atts.length > 0 && (
        <div className="iv-dec-sol-sigs">
          <div className="iv-dec-sig-grid">
            {atts.map((a) => (
              <RouteCard key={a.signal_id} a={a}
                routing={{ label: 'new solution', color: 'var(--success)', hideTarget: false }}
                onAccept={onAccept} onReject={onReject}
                acceptBusy={acceptBusySig === a.signal_id}
                rejectBusy={attBusy === a.signal_id}
                canAccept={canAccept} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function anchoredHypothesis(initiative) {
  if (!initiative) return null;
  const hyps = [...(initiative.hypotheses || []), ...(initiative.hypotheses_src || [])];
  const pid = initiative.primary_hyp_id;
  if (pid) {
    const hit = hyps.find((h) => h && h.id === pid);
    if (hit) return hit;
  }
  return hyps.find((h) => h && h.anchored) || hyps[0] || null;
}

function SolutionDetail({ sol, initiative, pendingSignals, onBack, onSelect, onRemove, onDeleteAtt, onAddSignal, addBusySig,
  attBusy, busy, onMoveToAct, moveBusy, addBusyId }) {
  const atts = sol.attachments || [];
  const pend = pendingSignals || [];
  const tm = initiative?.tracking_metric;
  const ps = initiative?.problem_statement || {};
  const snap = initiative?.snapshot || {};
  const hyp = anchoredHypothesis(initiative);

  return (
    <div className="iv-dec-detail">
      <button type="button" className="iv-dec-dback" onClick={onBack}>
        <Ic k="chevL" size={14} /> All solutions
      </button>

      <div className="iv-dec-dgrid">
        <div className="iv-dec-dmain">
          <div className="iv-dec-hero">
            <div className="iv-dec-hero-chips">
              <span className="iv-dec-hero-chip">{sol.human_id || sol.id}</span>
              {sol.is_current
                ? <span className="iv-dec-hero-chip iv-dec-hero-chip--cur">CURRENT</span>
                : <span className="iv-dec-hero-chip">CANDIDATE</span>}
              {sol.origin === 'signal' && <span className="iv-dec-hero-chip">FROM SIGNAL</span>}
            </div>
            <h2 className="iv-dec-hero-title">{sol.statement}</h2>
            {sol.detail && <p className="iv-dec-hero-lead">{sol.detail}</p>}
          </div>

          {tm?.metric_name && (
            <section className="iv-dec-block">
              <span className="iv-dec-block-eyebrow">NORTH STAR · WHAT WE&apos;RE TARGETING</span>
              <div className="iv-dec-block-title">{tm.metric_name}</div>
              <div className="iv-dec-kpis">
                <div className="iv-dec-kpi">
                  <span className="iv-dec-kpi-l">At investigation</span>
                  <span className="iv-dec-kpi-v">{tm.value_display || tm.value || '—'}</span>
                </div>
                {tm.definition && (
                  <div className="iv-dec-kpi">
                    <span className="iv-dec-kpi-l">Definition</span>
                    <span className="iv-dec-kpi-v iv-dec-kpi-v--accent" style={{ fontSize: '13px', fontWeight: 500 }}>
                      {tm.definition.length > 48 ? `${tm.definition.slice(0, 48)}…` : tm.definition}
                    </span>
                  </div>
                )}
              </div>
              {tm.formula && (
                <p className="iv-dec-block-body" style={{ marginTop: 10, fontFamily: 'var(--font-mono)', fontSize: '11px' }}>
                  {tm.formula}
                </p>
              )}
            </section>
          )}

          {(ps.what || snap.root_cause) && (
            <section className="iv-dec-block">
              <span className="iv-dec-block-eyebrow">THE IMPACT</span>
              <div className="iv-dec-block-title">What changes if we ship this</div>
              <div className="iv-dec-block-body">
                {ps.what && <p style={{ margin: '0 0 8px' }}><b>Problem:</b> {ps.what}</p>}
                {snap.root_cause && <p style={{ margin: 0 }}><b>Root cause:</b> {snap.root_cause}</p>}
              </div>
            </section>
          )}

          {sol.detail && (
            <section className="iv-dec-block">
              <span className="iv-dec-block-eyebrow">HOW IT WORKS</span>
              <div className="iv-dec-block-body">{sol.detail}</div>
            </section>
          )}

          {pend.length > 0 && (
            <section className="iv-dec-block">
              <span className="iv-dec-block-eyebrow">PENDING REVIEW · {pend.length}</span>
              <p className="iv-dec-faint" style={{ marginTop: 4, marginBottom: 10 }}>Signals from Validate mapped to this solution — accept to attach them as evidence, or reject.</p>
              <div className="iv-dec-sig-grid" style={{ marginTop: 6 }}>
                {pend.map((a) => (
                  <RouteCard key={a.signal_id} a={a}
                    routing={{ label: 'this solution', color: 'var(--accent)', hideTarget: false }}
                    onAccept={onAddSignal ? () => onAddSignal(a) : null}
                    onReject={onDeleteAtt ? () => onDeleteAtt(a) : null}
                    acceptBusy={addBusySig === a.signal_id}
                    rejectBusy={attBusy === a.signal_id}
                    canAccept={!!sol.is_current} />
                ))}
              </div>
            </section>
          )}

          <section className="iv-dec-block">
            <span className="iv-dec-block-eyebrow">ATTACHED SIGNALS · {atts.length}</span>
            {atts.length > 0 ? (
              <div className="iv-dec-sig-grid" style={{ marginTop: 10 }}>
                {atts.map((a) => (
                  <RouteCard key={a.signal_id} a={a}
                    routing={{ label: 'this solution', color: 'var(--accent)', hideTarget: true }}
                    onAccept={onAddSignal ? () => onAddSignal(a) : null}
                    onReject={onDeleteAtt ? () => onDeleteAtt(a) : null}
                    acceptBusy={addBusySig === a.signal_id}
                    rejectBusy={attBusy === a.signal_id}
                    canAccept={!!sol.is_current} />
                ))}
              </div>
            ) : (
              <p className="iv-dec-block-body iv-dec-muted">No signals attached yet.</p>
            )}
          </section>
        </div>

        <aside className="iv-dec-drail">
          <div className="iv-dec-drail-stack">
            <div className="iv-dec-drail-card">
              <span className="iv-dec-block-eyebrow">AT A GLANCE</span>
              <div className="iv-dec-statgrid">
                <div className="iv-dec-stat">
                  <span className="iv-dec-stat-l">Signals</span>
                  <span className="iv-dec-stat-v">{atts.length}</span>
                </div>
                <div className="iv-dec-stat">
                  <span className="iv-dec-stat-l">Support</span>
                  <span className="iv-dec-stat-v">{sol.support || 0}</span>
                </div>
                <div className="iv-dec-stat">
                  <span className="iv-dec-stat-l">Origin</span>
                  <span className="iv-dec-stat-v" style={{ fontSize: '12px' }}>{sol.origin === 'signal' ? 'Signal' : 'Default'}</span>
                </div>
                <div className="iv-dec-stat">
                  <span className="iv-dec-stat-l">Status</span>
                  <span className="iv-dec-stat-v" style={{ fontSize: '12px' }}>{sol.is_current ? 'Current' : 'Candidate'}</span>
                </div>
              </div>
            </div>
            {hyp?.statement && (
              <div className="iv-dec-drail-card">
                <span className="iv-dec-block-eyebrow">ADDRESSES HYPOTHESIS</span>
                <div className="iv-dec-hyp-link">{hyp.statement}</div>
                {(hyp.confidence_pct || hyp.confidence) && (
                  <span className="iv-dec-hyp-conf">
                    {hyp.anchored ? 'ANCHORED · ' : ''}
                    {hyp.confidence_pct != null ? `${hyp.confidence_pct}%` : hyp.confidence}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="iv-dec-drail-card">
            <span className="iv-dec-block-eyebrow">ACTIONS</span>
            <div className="iv-dec-drail-actions">
              {sol.is_current ? (
                <button type="button" className="iv-dec-drail-btn iv-dec-drail-btn--accent" onClick={() => onMoveToAct(sol)} disabled={moveBusy}>
                  <Ic k="arrow" size={13} /> {moveBusy ? 'Working…' : 'Move to Act'}
                </button>
              ) : (
                <button type="button" className="iv-dec-drail-btn iv-dec-drail-btn--accent" onClick={() => onSelect(sol)} disabled={busy}>
                  <Ic k="pin" size={13} /> {busy ? '…' : 'Make current'}
                </button>
              )}
              {sol.origin === 'signal' && (
                <button type="button" className="iv-dec-drail-btn" onClick={() => onRemove(sol)} disabled={busy}>
                  <Ic k="trash" size={13} /> Remove from Decide
                </button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function DecideView({ iid, initiative, onGoToAct }) {
  const [data, setData] = useState(null);   // null = loading
  const [err, setErr] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [openReview, setOpenReview] = useState({});
  const [proposedOpen, setProposedOpen] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [addBusyId, setAddBusyId] = useState(null);
  const [moveBusyId, setMoveBusyId] = useState(null);
  // Alignment panel — "which hypothesis does this solution best fit" (beside "N to review").
  const [hyps, setHyps] = useState([]);
  const [openAlign, setOpenAlign] = useState({});
  const [alignFilter, setAlignFilter] = useState('all'); // 'all' | 'anchored' — one shared filter for every row
  const mounted = useRef(true);
  // set true in the effect SETUP (React Strict Mode mounts→unmounts→remounts; the first cleanup sets false,
  // which would otherwise drop the select's setData on the re-mount).
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const load = useCallback(() => {
    let live = true;
    setData(null); setErr(null);
    getSolutions(iid)
      .then((d) => { if (live && mounted.current) setData(d || {}); })
      .catch((e) => { if (live && mounted.current) setErr(e.message || 'Could not load the solutions'); });
    return () => { live = false; };
  }, [iid]);

  useEffect(() => load(), [load]);

  // Hypotheses for the Alignment panel — a best-effort side fetch (Decide still works if this fails).
  useEffect(() => {
    let live = true;
    getHypotheses(iid)
      .then((d) => { if (live && mounted.current) setHyps((d && d.hypotheses) || []); })
      .catch(() => { /* Alignment button just won't show without hypotheses */ });
    return () => { live = false; };
  }, [iid]);

  // push ONE attached signal/cluster into the Act phase as its own task (the per-attachment "Add to Act" button)
  const addSignalToAct = async (sol, a) => {
    if (addBusyId) return;
    setAddBusyId(a.signal_id);
    try {
      const res = await addSolutionTask(iid, { solution_id: sol.id, signal_id: a.signal_id, statement: a.label, detail: a.how });
      if (!mounted.current) return;
      if (res && res.ok) toast(res.already ? `Already in Act as ${res.task?.task_ref || 'a task'}.`
        : res.analyzing ? `Technical task — analyzing the codebase. It'll appear in Act when ready.`
        : `Added to Act as ${res.task?.task_ref || 'a new task'}.`);
      else toast(res?.error === 'not_found' ? 'Open the Act tab once to start it, then try again.' : 'Could not add to Act.');
    } catch (e) {
      if (mounted.current) toast(e.message || 'Could not add to Act.');
    } finally {
      if (mounted.current) setAddBusyId(null);
    }
  };

  // "Move to Act": turn the CURRENT/selected solution into ONE Act task (technical → code analysis runs first).
  const handleMoveToAct = async (sol) => {
    if (moveBusyId) return;
    setMoveBusyId(sol.id);
    try {
      const res = await moveToAct(iid, { solution_id: sol.id, statement: sol.statement, detail: sol.detail });
      if (!mounted.current) return;
      if (res && res.ok) {
        toast('Moved to Act — the AI is planning the tasks for your solution.');
        onGoToAct && onGoToAct();   // jump to the Act tab where the task-plan review appears
      } else toast(res?.error === 'not_found' ? 'Could not load this initiative.' : 'Could not move to Act.');
    } catch (e) {
      if (mounted.current) toast(e.message || 'Could not move to Act.');
    } finally {
      if (mounted.current) setMoveBusyId(null);
    }
  };

  const makeCurrent = async (sol) => {
    if (busyId || sol.is_current) return;
    // CHANGING an existing current solution wipes the Act work built from the previous one — confirm first,
    // but only when there's actually Act work to lose (don't nag on the first pick or when Act is empty).
    if (data?.intro?.has_current) {
      let actN = 0;
      try { const r = await listTasks(iid); actN = (r?.tasks || []).length; } catch { /* best-effort */ }
      if (actN > 0) {
        const ok = await confirmDialog(
          `Switching to a different solution will delete the ${actN} Act task${actN === 1 ? '' : 's'} built from the current solution. The Act board starts fresh for the new solution — this can't be undone.`,
          { title: 'Change the main solution?', confirmLabel: 'Change & clear Act', cancelLabel: 'Keep current' });
        if (!ok) return;
      }
    }
    setBusyId(sol.id);
    // optimistic — flip is_current on the picked one, clear it on the rest
    setData((d) => ({ ...d, solutions: (d.solutions || []).map((x) => ({ ...x, is_current: x.id === sol.id })),
      intro: { ...(d.intro || {}), current_id: sol.id, has_current: true } }));
    try {
      const res = await selectSolution(iid, sol.id, true);
      if (mounted.current && res && res.ok) {
        setData(res);
        if (res.wiped_act) toast(`Cleared ${res.wiped_act} Act task${res.wiped_act === 1 ? '' : 's'} from the previous solution.`);
      }
    } catch {
      if (mounted.current) load();   // revert by reloading the truth
    } finally {
      if (mounted.current) setBusyId(null);
    }
  };

  const [attBusy, setAttBusy] = useState(null);
  const deleteAtt = async (sol, a) => {
    if (attBusy) return;
    const ok = await confirmDialog(
      `Remove “${(a.label || 'this signal').slice(0, 90)}” from this solution? It won't be re-attached.`,
      { title: 'Remove attached signal?', confirmLabel: 'Remove', cancelLabel: 'Keep' });
    if (!ok) return;
    setAttBusy(a.signal_id);
    try {
      const res = await removeSolutionSignal(iid, sol.id, a.signal_id);
      if (mounted.current && res && res.ok) { setData(res); toast('Signal removed from the solution.'); }
    } catch (e) { if (mounted.current) toast(e.message || 'Could not remove the signal.'); }
    finally { if (mounted.current) setAttBusy(null); }
  };

  const remove = async (sol) => {
    if (busyId) return;
    const ok = await confirmDialog(
      `“${(sol.statement || '').slice(0, 120)}” will be removed from Decide and won't be carried back in.`,
      { title: 'Remove this solution?', confirmLabel: 'Remove', cancelLabel: 'Keep' });
    if (!ok) return;
    setBusyId(sol.id);
    try {
      const res = await removeSolution(iid, sol.id);
      if (mounted.current && res && res.ok) { setData(res); toast('Solution removed from Decide.'); }
    } catch (e) { if (mounted.current) toast(e.message || 'Could not remove the solution.'); }
    finally { if (mounted.current) setBusyId(null); }
  };

  if (err) return <div className="iv-dec"><div className="iv-dec-error" role="alert">{err}</div></div>;
  if (!data) {
    return (
      <div className="iv-dec">
        <div className="iv-dec-intro iv-dec-intro--skel" />
        {[...Array(3)].map((_, i) => <div key={i} className="iv-dec-skel" />)}
      </div>
    );
  }

  const sols = data.solutions || [];
  const intro = data.intro || {};
  const pending = data.pending || {};
  const detailSol = detailId ? sols.find((s) => s.id === detailId) : null;

  if (detailSol) {
    return (
      <div className="iv-dec">
        <SolutionDetail
          sol={detailSol}
          initiative={initiative}
          pendingSignals={pending[detailSol.id] || []}
          onBack={() => setDetailId(null)}
          onSelect={makeCurrent}
          onRemove={remove}
          onDeleteAtt={(a) => deleteAtt(detailSol, a)}
          onAddSignal={(a) => addSignalToAct(detailSol, a)}
          addBusySig={addBusyId}
          attBusy={attBusy}
          busy={busyId === detailSol.id}
          onMoveToAct={handleMoveToAct}
          moveBusy={moveBusyId === detailSol.id}
          addBusyId={addBusyId}
        />
      </div>
    );
  }

  const hyp = anchoredHypothesis(initiative);
  const candidates = sols.filter((s) => s.origin !== 'signal');
  const proposed = sols.filter((s) => s.origin === 'signal');

  return (
    <div className="iv-dec">
      {sols.length > 0 && !intro.has_current && (
        <div className="iv-dec-pick">
          <Ic k="bulb" size={15} /> Pick your starting solution — choose the one you&apos;ll pursue with <b>Make current</b>.
        </div>
      )}

      {sols.length === 0 ? (
        <div className="iv-dec-empty">
          <div className="iv-dec-empty-ic"><Ic k="bulb" size={20} /></div>
          <div className="iv-dec-empty-title">No solutions yet</div>
          <p>{data.note || 'This initiative didn’t generate default solutions — run a deeper investigation, or mark chat/meeting signals as evidence in Validate → Correlations and proceed to Decide.'}</p>
        </div>
      ) : (
        <>
          <div className="iv-dec-block-head">
            <h3 className="iv-dec-section-title">Solution candidates</h3>
            <span className="iv-dec-tab-count">{candidates.length}</span>
            <span className="iv-spacer" />
            <button type="button" className="iv-btn iv-btn--sm" onClick={() => toast('Add a candidate solution')}>
              <Ic k="plus" size={13} /> Add candidate
            </button>
          </div>
          <p className="iv-dec-faint">
            Ways to solve the anchored hypothesis — &ldquo;{hyp?.statement || initiative?.problem_statement?.what || initiative?.name || 'this initiative'}&rdquo;.
            Signals from validation are routed here — expand <b>&ldquo;to review&rdquo;</b> to accept (creates a task) or reject. Click a solution for detail.
          </p>

          {candidates.length > 0 ? (
            <div className="iv-dec-sol-list">
              {candidates.map((s, i) => (
                <SolBlockRow key={s.id} sol={s} index={i}
                  pendingSignals={pending[s.id] || []}
                  reviewOpen={!!openReview[s.id]}
                  onToggleReview={() => setOpenReview((prev) => ({ ...prev, [s.id]: !prev[s.id] }))}
                  onOpenDetail={(sol) => setDetailId(sol.id)}
                  onAccept={(a) => addSignalToAct(s, a)}
                  onReject={(a) => deleteAtt(s, a)}
                  acceptBusySig={addBusyId}
                  attBusy={attBusy}
                  canAccept={!!s.is_current}
                  hyps={hyps}
                  alignOpen={!!openAlign[s.id]}
                  onToggleAlign={() => setOpenAlign((prev) => ({ ...prev, [s.id]: !prev[s.id] }))}
                  alignFilter={alignFilter}
                  onSetAlignFilter={setAlignFilter} />
              ))}
            </div>
          ) : (
            <div className="iv-dec-sol-list">
              <div className="iv-dec-sol-head" style={{ justifyContent: 'center', color: 'var(--ink-3)', fontSize: 'var(--t-sm)' }}>
                Default solutions will appear here after the investigation generates them.
              </div>
            </div>
          )}

          {proposed.length > 0 && (
            <div className="iv-dec-proposed">
              <div className="iv-dec-block-head">
                <h3 className="iv-dec-section-title">Proposed new solutions</h3>
                <span className="iv-dec-tab-count">{proposed.length}</span>
              </div>
              <p className="iv-dec-faint">
                Signal-born solution clusters carried from Validate. Accept signals to add Act tasks, or open the solution for detail.
              </p>
              <div className="iv-dec-sol-list">
                {proposed.map((s) => (
                  <ProposedNewBlock key={s.id} sol={s}
                    open={!!proposedOpen[s.id]}
                    onToggle={() => setProposedOpen((prev) => ({ ...prev, [s.id]: !prev[s.id] }))}
                    onOpenDetail={(sol) => setDetailId(sol.id)}
                    onAccept={(a) => addSignalToAct(s, a)}
                    onReject={(a) => deleteAtt(s, a)}
                    acceptBusySig={addBusyId}
                    attBusy={attBusy}
                    canAccept={!!s.is_current} />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
