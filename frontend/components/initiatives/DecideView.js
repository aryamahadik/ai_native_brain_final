'use client';

/*
  Decide → Solutions tab. Shows the initiative's SOLUTIONS: the DEFAULT set generated from the investigation
  at create (the PM picks the starting / current one), plus solutions that new signals attached to, branched
  to, or seeded. Each attached signal carries a 4-level WORTH verdict (green/yellow/grey/red) + a grounded
  "how it helps" note. Built + cached server-side (no LLM re-run on view) — this is a pure read + a select.

  Re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only presentation swapped). Adopts app3's
  Decide design language: `.sol-list` merged candidate list, `.sol-block`/`hyprow__*` rows, `.route-card`
  signal-routing cards, `.detail-hero`/`.block-card`/`.block--box` detail, `.kpis` metrics, `.drail`/
  `.drail-card` right rail, atmos Button/Chip/Avatar/Gauge. Scoped under `.atmos-ui`; structural layout
  containers kept in decide.css.
*/

import { useState, useEffect, useCallback, useRef } from 'react';
import { getSolutions, getHypotheses, selectSolution, removeSolution, removeSolutionSignal } from '@/lib/initiativesApi';
import { addSolutionTask, moveToAct, listTasks } from '@/lib/actApi';
import { toast, confirmDialog } from '@/lib/notify';
import { Button, Chip, Icon, EmptyState } from '@/components/atmos-ui';
import './decide.css';

// ── data colours (kept as tokens — the worth scale + relation carry meaning) ──
const WORTH = {
  green:  { color: 'var(--success)', label: 'worth it' },
  yellow: { color: 'var(--warn)', label: 'a little worth it' },
  grey:   { color: 'var(--text-3)', label: 'neutral' },
  red:    { color: 'var(--danger)', label: 'not worth it' },
};
const RELATION = {
  aligns:      { label: 'aligns',      color: 'var(--success)' },
  contradicts: { label: 'contradicts', color: 'var(--danger)' },
  neither:     { label: 'related',     color: 'var(--text-3)' },
};
const SRC = {
  chat:       { icon: '💬', label: 'Live chat' },
  transcript: { icon: '🎙️', label: 'Meeting' },
  meeting:    { icon: '🎙️', label: 'Meeting' },
  file:       { icon: '📄', label: 'File' },
  page:       { icon: '📃', label: 'Page' },
};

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
    <div className={`route-card${open ? ' open' : ''}`}>
      <div className="route-card__head" onClick={() => setOpen(!open)} role="button" tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open); } }}>
        <span className="route-card__src" aria-hidden="true">{src.icon}</span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="route-card__t">{a.label || 'Signal'}{a.count > 1 ? ` (×${a.count})` : ''}</div>
          <div className="route-card__meta">
            <span style={{ color: rel.color }}>{rel.label}</span>
            <span className="route-card__dot">·</span>
            <span style={{ color: w.color }}>{w.label}</span>
            {worthScore && (
              <>
                <span className="route-card__dot">·</span>
                <span className="dec-route-score mono">{worthScore}</span>
              </>
            )}
            {routing && !routing.hideTarget && (
              <>
                <span className="route-card__arrow"><Icon name="arrowR" size={11} /></span>
                <span style={{ color: routing.color, fontWeight: 500 }}>{routing.label}</span>
              </>
            )}
            {isLive && (
              <>
                <span className="route-card__dot">·</span>
                <span className="dec-route-live mono">LIVE</span>
              </>
            )}
            {a.count > 0 && (
              <>
                <span className="route-card__dot">·</span>
                <span>{a.count} record{a.count > 1 ? 's' : ''}</span>
              </>
            )}
            {memberCount > 0 && (
              <>
                <span className="route-card__dot">·</span>
                <span className="muted">{memberCount} attached</span>
              </>
            )}
          </div>
        </div>
        <span className="route-card__exp"><Icon name="chevDown" size={14} /></span>
      </div>
      {open && a.how && <div className="route-card__why">{a.how}</div>}
      {open && a.members && a.members.length > 0 && (
        <div className="dec-route-members">
          {a.members.map((m, mi) => (
            <div className="dec-route-member" key={mi}>
              <span className="dec-route-member-src">{src.icon}</span>
              <span className="dec-route-member-label">{m.label}</span>
              {m.count > 1 && <span className="dec-route-member-count mono">×{m.count}</span>}
            </div>
          ))}
        </div>
      )}
      <div className="route-card__act">
        <Button variant="accent" size="sm" icon="check" disabled={acceptBusy || !canAccept}
          onClick={() => onAccept && onAccept(a)}>
          {acceptBusy ? 'Adding…' : 'Accept · create task'}
        </Button>
        <Button variant="ghost" size="sm" disabled={rejectBusy}
          onClick={() => onReject && onReject(a)}>Reject</Button>
        <span className="route-card__rec">{a.worth === 'green' ? 'recommended' : 'review first'}</span>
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
    <div className="dec-align">
      <div className="dec-align-head">
        <div className="dec-align-head-l">
          <span className="eyebrow" style={{ display: 'block' }}>Hypothesis alignment</span>
          <span className="dec-align-sub faint">Every hypothesis this solution is scored against — the best fit is highlighted.</span>
        </div>
        <span className="seg seg--box" role="tablist" aria-label="Alignment filter">
          <button type="button" role="tab" aria-selected={filter === 'all'}
            className={`seg__item${filter === 'all' ? ' seg__item--active' : ''}`}
            onClick={() => onSetFilter('all')}>All</button>
          <button type="button" role="tab" aria-selected={filter === 'anchored'}
            className={`seg__item${filter === 'anchored' ? ' seg__item--active' : ''}`}
            onClick={() => onSetFilter('anchored')} disabled={!anchoredCount}>Anchored only</button>
        </span>
      </div>
      {list.length === 0 ? (
        <p className="faint" style={{ margin: 0, fontSize: 'var(--t-xs)' }}>
          {filter === 'anchored'
            ? 'No anchored hypothesis to show — switch the filter to "All".'
            : 'No hypotheses scored against this solution yet.'}
        </p>
      ) : (
        <div className="dec-align-cards">
          {list.map((h) => {
            const aligned = sol.best_fit_hyp_id != null && h.id === sol.best_fit_hyp_id;
            const score = fitById[h.id];
            return (
              <div key={h.id} className={`route-card dec-hcard${aligned ? ' dec-hcard--best' : ''}`}>
                <div className="dec-hcard-top">
                  <Chip mono accent={!!h.anchored}>
                    {h.anchored ? `ANCHORED · ${h.human_id || h.id}` : (h.human_id || h.id)}
                  </Chip>
                  {h.id === topConfId && <Chip mono active>TOP CONFIDENCE</Chip>}
                  {aligned && <Chip mono accent>BEST FIT</Chip>}
                  <span className="dec-hcard-score mono">{score != null ? score.toFixed(2) : ''}</span>
                </div>
                <div className="hcard__t">{h.statement}</div>
                {h.rationale && (
                  <p className="dec-hcard-r faint">
                    {aligned && <b className="strong" style={{ color: 'var(--accent)' }}>This solution best fits this hypothesis. </b>}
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

function AlignChip({ sol, hyps }) {
  // "ANCHORED · HYP-1" / "ALIGNS · HYP-2" chip — mirrors the app2 alignChip helper.
  if (!hyps || !hyps.length || sol.best_fit_hyp_id == null) return null;
  const h = hyps.find((x) => x.id === sol.best_fit_hyp_id);
  if (!h) return null;
  let topConfId = null, topConf = -1;
  for (const x of hyps) {
    const pct = x.confidence_pct != null ? x.confidence_pct : -1;
    if (pct > topConf) { topConf = pct; topConfId = x.id; }
  }
  return (
    <>
      <Chip mono accent={!!h.anchored}>
        {h.anchored ? 'ANCHORED · ' : 'ALIGNS · '}{h.human_id || h.id}
      </Chip>
      {h.id === topConfId && <Chip mono active>TOP CONFIDENCE</Chip>}
    </>
  );
}

function SolBlockRow({ sol, index, pendingSignals, reviewOpen, onToggleReview, onOpenDetail, onAccept, onReject, acceptBusySig, attBusy, canAccept, hyps, alignOpen, onToggleAlign, alignFilter, onSetAlignFilter }) {
  const atts = sol.attachments || [];
  const verdict = deriveVerdict(sol);
  const effort = deriveEffort(sol);
  const totalReview = atts.length + (pendingSignals || []).length;
  return (
    <div className="sol-block">
      <div className="sol-block__head">
        <span className="hyprow__rank" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') onOpenDetail(sol); }}>
          {sol.is_current ? <Icon name="star" size={15} /> : index + 1}
        </span>
        <div className="grow hyprow__main" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          style={{ cursor: 'pointer' }}
          onKeyDown={(e) => { if (e.key === 'Enter') onOpenDetail(sol); }}>
          <div className="hyprow__t">{sol.statement}</div>
          <div className="hyprow__m">
            <span className="ent-code">{sol.human_id || sol.id}</span>
            {sol.is_current && <Chip mono accent>CURRENT</Chip>}
            <AlignChip sol={sol} hyps={hyps} />
            <span>Effort {effort}</span>
            <span>·</span>
            <span className="status">
              <span className={`dot dot--${verdict.kind}`} />
              {verdict.label}
            </span>
            {atts.length > 0 && (
              <>
                <span>·</span>
                <span style={{ color: 'var(--success)' }}>{atts.length} attached</span>
              </>
            )}
            {(pendingSignals || []).length > 0 && (
              <>
                <span>·</span>
                <span style={{ color: 'var(--accent)' }}>{(pendingSignals || []).length} pending</span>
              </>
            )}
          </div>
        </div>
        {totalReview > 0 && (
          <Button size="sm" className={`sol-block__toggle${reviewOpen ? ' open' : ''}`}
            onClick={(e) => { e.stopPropagation(); onToggleReview(); }}>
            <span className="dot dot--accent" />
            {totalReview} to review <Icon name="chevDown" size={13} />
          </Button>
        )}
        {hyps.length > 0 && (
          <Button size="sm" icon="layers" iconRight="chevDown" className={`sol-block__toggle${alignOpen ? ' open' : ''}`}
            onClick={(e) => { e.stopPropagation(); onToggleAlign(); }}>
            Alignment
          </Button>
        )}
        <span className="hyprow__chev" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          style={{ cursor: 'pointer' }}
          onKeyDown={(e) => { if (e.key === 'Enter') onOpenDetail(sol); }} aria-label="Open solution detail">
          <Icon name="chevRight" size={16} />
        </span>
      </div>
      {reviewOpen && totalReview > 0 && (
        <div className="sol-block__sigs">
          <div className="sig-grid">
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
        <div className="sol-block__sigs">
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
    <div className="sol-block sol-block--new">
      <div className="sol-block__head">
        <span className="hyprow__rank" onClick={onToggle} role="button" tabIndex={0} style={{ cursor: 'pointer' }}>
          <Icon name="plus" size={14} />
        </span>
        <div className="grow hyprow__main" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0} style={{ cursor: 'pointer' }}>
          <div className="hyprow__t">New solution · {sol.statement}</div>
          <div className="hyprow__m">
            <Chip mono>NEW</Chip>
            <span>contradicts every hypothesis</span>
            <span>·</span>
            <span className="status">
              <span className={`dot dot--${verdict.kind}`} />
              {verdict.label}
            </span>
          </div>
        </div>
        <span className={`sol-block__toggle hyprow__chev${open ? ' open' : ''}`} onClick={onToggle} role="button" tabIndex={0}
          style={{ cursor: 'pointer' }} aria-expanded={open}>
          <Icon name="chevDown" size={14} />
        </span>
        <span className="hyprow__chev" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          style={{ cursor: 'pointer' }} aria-label="Open solution detail">
          <Icon name="chevRight" size={16} />
        </span>
      </div>
      {open && atts.length > 0 && (
        <div className="sol-block__sigs">
          <div className="sig-grid">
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
  // decision-ready confidence ≥0.7 → accent (the one attention signal in the rail)
  const hypConf = hyp?.confidence_pct != null ? hyp.confidence_pct / 100
    : (typeof hyp?.confidence === 'number' ? hyp.confidence : null);

  return (
    <div className="fade-in dec-detail">
      <Button variant="ghost" size="sm" icon="chevLeft" onClick={onBack} className="dec-back">All solutions</Button>

      <div className="detail-grid">
        <div className="col" style={{ gap: 0, minWidth: 0 }}>
          <div className="detail-hero">
            <div className="row gap2 wrap" style={{ marginBottom: 11 }}>
              <Chip mono className="ent-chip">{sol.human_id || sol.id}</Chip>
              {sol.is_current
                ? <Chip mono accent>CURRENT</Chip>
                : <Chip mono>CANDIDATE</Chip>}
              {sol.origin === 'signal' && <Chip mono>FROM SIGNAL</Chip>}
            </div>
            <h2 className="dec-hero-title">{sol.statement}</h2>
            {sol.detail && <p className="lead" style={{ marginBottom: 0 }}>{sol.detail}</p>}
          </div>

          <div className="block-card">
            {tm?.metric_name && (
              <section className="block block--box">
                <div className="block__head"><span className="eyebrow">NORTH STAR · WHAT WE&apos;RE TARGETING</span></div>
                <div className="dec-block-title strong">{tm.metric_name}</div>
                <div className="kpis">
                  <div className="kpi">
                    <span className="kpi__l">At investigation</span>
                    <span className="kpi__v kpi__v--accent">{tm.value_display || tm.value || ''}</span>
                  </div>
                  {tm.definition && (
                    <div className="kpi">
                      <span className="kpi__l">Definition</span>
                      <span className="kpi__v dec-kpi-v--sub">
                        {tm.definition.length > 48 ? `${tm.definition.slice(0, 48)}…` : tm.definition}
                      </span>
                    </div>
                  )}
                </div>
                {tm.formula && <p className="dec-formula mono">{tm.formula}</p>}
              </section>
            )}

            {(ps.what || snap.root_cause) && (
              <section className="block block--box">
                <div className="block__head"><span className="eyebrow">THE IMPACT</span></div>
                <div className="dec-block-title strong">What changes if we ship this</div>
                <div className="dec-block-body">
                  {ps.what && <p><b className="strong">Problem:</b> {ps.what}</p>}
                  {snap.root_cause && <p><b className="strong">Root cause:</b> {snap.root_cause}</p>}
                </div>
              </section>
            )}

            {sol.detail && (
              <section className="block block--box">
                <div className="block__head"><span className="eyebrow">HOW IT WORKS</span></div>
                <div className="dec-block-body">{sol.detail}</div>
              </section>
            )}
          </div>

          {pend.length > 0 && (
            <div className="block-card">
              <section className="block block--box">
                <div className="block__head"><span className="eyebrow">PENDING REVIEW · {pend.length}</span></div>
                <p className="dec-block-body faint" style={{ marginBottom: 10 }}>Signals from Validate mapped to this solution — accept to attach them as evidence, or reject.</p>
                <div className="sig-grid">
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
            </div>
          )}

          <div className="block-card">
            <section className="block block--box">
              <div className="block__head"><span className="eyebrow">ATTACHED SIGNALS · {atts.length}</span></div>
              {atts.length > 0 ? (
                <div className="sig-grid">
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
                <p className="dec-block-body faint">No signals attached yet.</p>
              )}
            </section>
          </div>
        </div>

        <aside className="drail">
          <div className="drail-card">
            <div className="drail__card">
              <span className="eyebrow">AT A GLANCE</span>
              <div className="statgrid">
                <div className="dec-stat">
                  <span className="metric__label">Signals</span>
                  <span className="dec-stat-v mono">{atts.length}</span>
                </div>
                <div className="dec-stat">
                  <span className="metric__label">Support</span>
                  <span className="dec-stat-v mono">{sol.support || 0}</span>
                </div>
                <div className="dec-stat">
                  <span className="metric__label">Origin</span>
                  <span className="dec-stat-v dec-stat-v--sm mono">{sol.origin === 'signal' ? 'Signal' : 'Default'}</span>
                </div>
                <div className="dec-stat">
                  <span className="metric__label">Status</span>
                  <span className="dec-stat-v dec-stat-v--sm mono">{sol.is_current ? 'Current' : 'Candidate'}</span>
                </div>
              </div>
            </div>
            {hyp?.statement && (
              <div className="drail__card">
                <span className="eyebrow">ADDRESSES HYPOTHESIS</span>
                <div className="dec-hyplink">
                  <div className="hcard__t" style={{ fontSize: 'var(--t-sm)', marginBottom: 8 }}>{hyp.statement}</div>
                  {(hyp.confidence_pct || hyp.confidence) && (
                    <Chip mono accent={hypConf == null || hypConf >= 0.7}>
                      {hyp.anchored ? 'ANCHORED · ' : ''}
                      {hyp.confidence_pct != null ? `${hyp.confidence_pct}%` : hyp.confidence}
                    </Chip>
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="drail__card dec-drail-solo">
            <span className="eyebrow">ACTIONS</span>
            <div className="col gap2 dec-drail-actions">
              {sol.is_current ? (
                <Button variant="accent" pill iconRight="arrowR" style={{ justifyContent: 'center' }} onClick={() => onMoveToAct(sol)} disabled={moveBusy}>
                  {moveBusy ? 'Working…' : 'Move to Act'}
                </Button>
              ) : (
                <Button variant="primary" pill icon="target" style={{ justifyContent: 'center' }} onClick={() => onSelect(sol)} disabled={busy}>
                  {busy ? '…' : 'Make current'}
                </Button>
              )}
              {sol.origin === 'signal' && (
                <Button pill icon="trash" style={{ justifyContent: 'center' }} onClick={() => onRemove(sol)} disabled={busy}>
                  Remove from Decide
                </Button>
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

  if (err) return <div className="atmos-ui iv-dec2"><div className="dec-error" role="alert">{err}</div></div>;
  if (!data) {
    return (
      <div className="atmos-ui iv-dec2">
        <div className="skel dec-skel-head" />
        {[...Array(3)].map((_, i) => <div key={i} className="skel dec-skel" />)}
      </div>
    );
  }

  const sols = data.solutions || [];
  const intro = data.intro || {};
  const pending = data.pending || {};
  const detailSol = detailId ? sols.find((s) => s.id === detailId) : null;

  if (detailSol) {
    return (
      <div className="atmos-ui iv-dec2">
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
    <div className="atmos-ui iv-dec2">
      {sols.length > 0 && !intro.has_current && (
        <div className="dec-pick">
          <Icon name="spark" size={15} /> Pick your starting solution — choose the one you&apos;ll pursue with <b className="strong">Make current</b>.
        </div>
      )}

      {sols.length === 0 ? (
        <EmptyState icon="spark" title="No solutions yet">
          {data.note || 'This initiative didn’t generate default solutions — run a deeper investigation, or mark chat/meeting signals as evidence in Validate → Correlations and proceed to Decide.'}
        </EmptyState>
      ) : (
        <>
          <section className="dec-section">
            <div className="block__head">
              <h3 style={{ fontSize: 'var(--t-subtitle)' }}>Solution candidates</h3>
              <span className="tab__count">{candidates.length}</span>
              <span className="grow" />
              <Button size="sm" icon="plus" onClick={() => toast('Add a candidate solution')}>Add candidate</Button>
            </div>
            <p className="dec-sub faint">
              Ways to solve the anchored hypothesis — &ldquo;{hyp?.statement || initiative?.problem_statement?.what || initiative?.name || 'this initiative'}&rdquo;.
              Signals from validation are routed here — expand <b className="strong">&ldquo;to review&rdquo;</b> to accept (creates a task) or reject. Click a solution for detail.
            </p>

            {candidates.length > 0 ? (
              <div className="sol-list">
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
              <div className="sol-list">
                <div className="dec-empty-row faint">
                  Default solutions will appear here after the investigation generates them.
                </div>
              </div>
            )}
          </section>

          {proposed.length > 0 && (
            <section className="dec-section">
              <div className="block__head">
                <h3 style={{ fontSize: 'var(--t-subtitle)' }}>Proposed new solutions</h3>
                <span className="tab__count">{proposed.length}</span>
              </div>
              <p className="dec-sub faint">
                Signal-born solution clusters carried from Validate. Accept signals to add Act tasks, or open the solution for detail.
              </p>
              <div className="sol-list">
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
            </section>
          )}
        </>
      )}
    </div>
  );
}
