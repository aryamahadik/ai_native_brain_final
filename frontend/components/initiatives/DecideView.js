'use client';


import { useState, useEffect, useCallback, useRef } from 'react';
import { getSolutions, getHypotheses, getInitiative, selectSolution, removeSolution, removeSolutionSignal } from '@/lib/initiativesApi';
import { addSolutionTask, moveToAct, listTasks } from '@/lib/actApi';
import { toast, confirmDialog } from '@/lib/notify';
import { Button, Chip, Icon, EmptyState, Skeleton } from '@/components/atmos-ui';
import TagPill, { TagPills } from './TagPill';
import UserAvatar from '@/components/UserAvatar';
import FileThumb from '@/components/common/FileThumb';
import { toFileItem } from '@/components/common/fileRecord';

// ── data colours (kept as tokens — the worth scale + relation carry meaning) ──
// `tone` is the TagPill tone the judgement pill renders with — the same semantic colours the
// rest of the section tags with, so a verdict can't invent a palette of its own.
const WORTH = {
  green:  { color: 'var(--success)', tone: 'success', label: 'worth it' },
  yellow: { color: 'var(--warn)', tone: 'warn', label: 'a little worth it' },
  grey:   { color: 'var(--text-3)', tone: 'muted', label: 'neutral' },
  red:    { color: 'var(--danger)', tone: 'danger', label: 'not worth it' },
};
// The Alignment panel renders the SAME row as the Validate hypothesis list, so it needs that
// list's OWN maps verbatim (high = success, not the accent the solution band dot used).
const HYP_BAND = { high: 'var(--success)', medium: 'var(--warn)', low: 'var(--text-3)' };
const HYP_STATUS_TONE = {
  validated: 'success', supported: 'success', confirmed: 'success',
  rejected: 'danger', refuted: 'danger', invalidated: 'danger', disproven: 'danger',
  testing: 'warn', pending: 'warn', provisional: 'warn',
  proposed: 'muted', draft: 'muted',
};
const RELATION = {
  aligns:      { label: 'aligns',      color: 'var(--success)', tone: 'success' },
  contradicts: { label: 'contradicts', color: 'var(--danger)',  tone: 'danger' },
  neither:     { label: 'related',     color: 'var(--text-3)',  tone: 'muted' },
};
/* icon names, not emoji — see components/initiatives/signalIcons.js */
const SRC = {
  chat:       { icon: 'inbox', label: 'Live chat' },
  transcript: { icon: 'mic',   label: 'Meeting' },
  meeting:    { icon: 'mic',   label: 'Meeting' },
  file:       { icon: 'file',  label: 'File' },
  page:       { icon: 'file',  label: 'Page' },
};

function reviewRouteLabel(a, fallback = 'this solution') {
  if (a?.alignment_status === 'matched') {
    const solution = a.matched_solution_human_id || 'existing solution';
    const hypothesis = a.matched_hypothesis_human_id;
    const score = a.match_score != null ? ` · match ${Math.round(Number(a.match_score) * 100)}%` : '';
    return `matches ${solution}${hypothesis ? ` · addresses ${hypothesis}` : ''}${score}`;
  }
  if (a?.alignment_status === 'ambiguous') return 'needs human routing · ambiguous match';
  return a?.review_origin === 'post_initiative_solution' ? 'needs human routing' : fallback;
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

const xs = { fontSize: 'var(--t-xs)' };

/* ── SIGNAL ATTRIBUTION ───────────────────────────────────────────────────────────
   Where a signal came FROM and WHO it came from, with their avatar. A post-creation
   proposal is a person's suggestion, so "who said this" is part of the evidence, not
   decoration — a PM reviewing a proposal needs to know whose it is before acting.
   `by` is the person who tagged/sent it; `marked_by` is a PM who hand-marked it as
   evidence. Renders nothing when the backend has neither (uploads, system signals). */
function SignalAttribution({ a, src }) {
  const person = a.by || a.marked_by || null;
  const when = a.at || a.time || '';
  const origin = a.integration || (src && src.label) || a.source || '';
  if (!person && !origin && !when) return null;
  return (
    <div className="iv-attrib" title={person ? `From ${person.name || person.email || 'a teammate'}` : undefined}>
      {person && (
        <UserAvatar
          user={{ id: person.id, name: person.name, email: person.email, avatar: person.avatar }}
          size={17}
        />
      )}
      {person && <span className="iv-attrib__who">{person.name || person.email || 'Unknown'}</span>}
      {origin && (
        <>
          {person && <span className="iv-attrib__sep">·</span>}
          <span className="iv-attrib__src">
            {a.marked_by && !a.by ? 'marked as evidence from ' : 'via '}{origin}
            {a.stream ? ` / ${a.stream}` : ''}
          </span>
        </>
      )}
      {when && (
        <>
          <span className="iv-attrib__sep">·</span>
          <span className="iv-attrib__when mono">{relTime(when)}</span>
        </>
      )}
    </div>
  );
}

/* compact relative time — "3d ago"; falls back to the raw value if it isn't a date */
function relTime(v) {
  const t = new Date(v).getTime();
  if (!t || Number.isNaN(t)) return String(v || '');
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 2592000) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString();
}

/* ── ROUTE CARD ───────────────────────────────────────────────────────────────────
   One proposed/attached signal. It was a single run-on meta line that jammed nine
   unrelated facts together — judgement ("aligns", "worth it", "R 7.0"), routing
   ("matches IN-5-S1 · addresses IN-5-H1 · match 92%"), state chips, counts — behind a
   title that ellipsised, so it read as one unbroken string of words. Rebuilt as SIX
   tiers, each answering ONE question and each with its own line, so the card is
   scannable top-to-bottom:

     ① WHAT      title (wraps — a filename/quote must read in full) + its STATE badge
     ② JUDGEMENT the assessment as gapped pills: relation · worth · R-score · count
     ③ LINKAGE   what it matches/addresses (own quiet line — this string is long)
     ④ WHO       provenance (person, source, when)
     ⑤ RATIONALE the "how", padded and ruled so the prose is readable
     ⑥ ACTIONS   accept / reject, with the recommendation pushed to the far edge

   The judgement facts are real `TagPill`s (the section's one tag primitive) rather than
   bare coloured words — three verdicts butted together with nothing but a gap between
   them is exactly what read as "alignsworth itR 7.0".

   Its own `iv-rc-*` namespace rather than the shared `.att-row` from app.css, which
   the Files view also uses — restyling that would have changed an unrelated surface.
   ONE component, so the decide ROW drawer, the Proposed-new drawer, the solution
   DETAIL page and the unassigned list all get the identical card. */
function RouteCard({ a, routing, onAccept, onReject, acceptBusy, rejectBusy, canAccept, canEdit = true }) {
  const [open, setOpen] = useState(false);
  const w = WORTH[a.worth] || WORTH.grey;
  const rel = RELATION[a.relation] || RELATION.neither;
  const src = SRC[a.source] || SRC.chat;
  const isLive = a.source === 'chat' || a.source === 'transcript';
  const memberCount = a.member_count || (a.members ? a.members.length : 0);
  const worthScore = a.worth_score != null ? `R ${Number(a.worth_score).toFixed(1)}` : null;
  const reviewAccepted = a.review_origin === 'post_initiative_solution' && a.review_status === 'accepted';
  const isProposal = a.review_origin === 'post_initiative_solution';
  const showRouting = !!(routing && !routing.hideTarget);
  const expandable = !!(a.how || (a.members && a.members.length > 0));
  return (
    <div className="iv-rc">
      <div className={`iv-rc__head${expandable ? ' iv-rc__head--x' : ''}`}
        {...(expandable
          ? {
            onClick: () => setOpen(!open),
            role: 'button',
            tabIndex: 0,
            'aria-expanded': open,
            onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open); } },
          }
          : {})}>
        {/* a FILE signal leads with the file itself, typeset from the text the signal carries
            (an initiative file keeps no bytes, so there is nothing to rasterize); every other
            source keeps its kind icon. No text → the type glyph. */}
        <span className="iv-rc__lead" aria-hidden="true">
          {a.source === 'file'
            ? <FileThumb size={22} it={toFileItem({ name: a.label || 'File' },
                { id: '', has_content: false, preview: a.how || a.excerpt || '' })} />
            : <Icon name={src.icon} size={15} />}
        </span>
        <div className="iv-rc__body">
          {/* ① WHAT — the name and WHAT KIND OF THING it is, together. The state badge used
              to sit two lines down, wedged behind the long routing string. The title wraps to
              as many lines as it needs; a truncated filename is useless. */}
          <div className="iv-rc__title">
            <span className="iv-rc__t">{a.label || 'Signal'}{a.count > 1 ? ` ×${a.count}` : ''}</span>
            {isLive && <TagPill tone="accent">LIVE</TagPill>}
          </div>

          {/* ② JUDGEMENT — one pill per verdict, on ONE horizontal row. The status tag
              (POST-CREATION PROPOSAL / TASK CREATED) rides here too so it reads inline with
              "aligns · worth it · R 7.0" instead of stacked on its own line above the title. */}
          <div className="iv-rc__verdict">
            {isProposal && (
              <TagPill tone={reviewAccepted ? 'success' : 'warn'}>
                {reviewAccepted ? `TASK CREATED${a.review_task_ref ? ` · ${a.review_task_ref}` : ''}` : 'POST-CREATION PROPOSAL'}
              </TagPill>
            )}
            <TagPill mono={false} tone={rel.tone}>{rel.label}</TagPill>
            <TagPill mono={false} tone={w.tone}>{w.label}</TagPill>
            {worthScore && <TagPill tone="muted" title="Worth score, out of 10">{worthScore}</TagPill>}
            {memberCount > 0 && <TagPill mono={false} tone="muted">{`${memberCount} attached`}</TagPill>}
          </div>

          {/* ③ LINKAGE — its own quiet line, because `matches … · addresses … · match N%`
              is long enough to shove everything after it off a shared row */}
          {showRouting && (
            <div className="iv-rc__route">
              <span className="iv-rc__target" style={{ color: routing.color }}>
                <Icon name="arrowR" size={11} />{routing.label}
              </span>
            </div>
          )}

          {/* ④ WHO — where this came from and who it came from. A post-creation proposal is
              somebody's suggestion, so the person (with their avatar) is part of the evidence. */}
          <SignalAttribution a={a} src={src} />

          {isProposal && a.alignment_status !== 'matched' && a.match_reason && (
            <div className="iv-rc__note">Not linked to a hypothesis automatically: {a.match_reason}</div>
          )}
        </div>
        {expandable && (
          <span className={`iv-rc__go${open ? ' iv-rc__go--open' : ''}`}><Icon name="chevDown" size={14} /></span>
        )}
      </div>

      {/* ⑤ RATIONALE — the reasoning behind the proposal. Padded and ruled so a paragraph
          reads as prose instead of as another meta line. */}
      {open && a.how && <div className="iv-rc__how">{a.how}</div>}
      {open && a.members && a.members.length > 0 && (
        <div className="iv-rc__members">
          {a.members.map((m, mi) => (
            <div className="iv-rc__member" key={mi}>
              <span aria-hidden="true" className="row"><Icon name={src.icon} size={13} /></span>
              <span className="iv-rc__member-t">{m.label}</span>
              {m.count > 1 && <span className="mono">×{m.count}</span>}
            </div>
          ))}
        </div>
      )}

      {/* ⑥ ACTIONS — one row on the body's left edge, the recommendation pushed to the far
          right so the buttons and the advice can never butt into each other. */}
      {canEdit && reviewAccepted && (
        <div className="iv-rc__act">
          <TagPill tone="success">REVIEW COMPLETED</TagPill>
          <span className="iv-rc__hint">{a.review_task_ref ? `Act task ${a.review_task_ref} was created.` : 'An Act task was created.'}</span>
        </div>
      )}
      {canEdit && !reviewAccepted && (
        <div className="iv-rc__act">
          <Button size="sm" icon="check" disabled={acceptBusy || !canAccept}
            onClick={() => onAccept && onAccept(a)}>
            {acceptBusy ? 'Adding…' : 'Accept · create task'}
          </Button>
          <Button variant="ghost" size="sm" className="btn--ghost-danger" disabled={rejectBusy}
            onClick={() => onReject && onReject(a)}>Reject</Button>
          <span className="iv-rc__hint">{a.worth === 'green' ? 'recommended' : 'review first'}</span>
        </div>
      )}
    </div>
  );
}

// ── Alignment panel — every hypothesis this solution is scored against (server-computed embedding-cosine
// fit, sol.hyp_fit), the best fit highlighted, sorted anchored-first so the PM can see at a glance whether
// a solution actually addresses the ANCHORED hypothesis (not just whichever one it fits best). ──────────
function HypAlignPanel({ sol, hyps, filter, onSetFilter, anchoredId, onHypClick }) {
  const isAnchored = (h) => !!h.anchored || (anchoredId != null && h.id === anchoredId);
  const fitById = {};
  for (const f of (sol.hyp_fit || [])) fitById[f.id] = f.score;
  const hasFit = (sol.hyp_fit || []).length > 0;
  // when cosine scores exist, show the hypotheses that were scored; when they don't (embedder cold / legacy
  // card), still list every hypothesis so a GROUNDED alignment (best_fit_hyp_id) stays visible + marked BEST FIT.
  let list = hasFit ? hyps.filter((h) => fitById[h.id] != null) : [...hyps];
  if (filter === 'anchored') list = list.filter((h) => isAnchored(h));
  list = [...list].sort((a, b) => {
    if (isAnchored(b) !== isAnchored(a)) return (isAnchored(b) ? 1 : 0) - (isAnchored(a) ? 1 : 0);
    return (fitById[b.id] || 0) - (fitById[a.id] || 0);
  });
  const anchoredCount = hyps.filter((h) => isAnchored(h)).length;

  return (
    // `iv-dec-expandbox` (initiatives.css): the SHARED row-expander box — drops the head's
    // divider rule and insets the panel so it reads as nested INSIDE the solutions list, not
    // as a full-bleed block. The task/review drawer uses the same class, so a row's two
    // expanders open at the same width and inset.
    <div className="block block--box iv-dec-expandbox">
      <div className="block__head">
        <span className="eyebrow">Hypothesis alignment</span>
        <span className="grow" />
        <span className="seg" role="tablist" aria-label="Alignment filter">
          <button type="button" role="tab" aria-selected={filter === 'all'}
            className={`seg__item ${filter === 'all' ? 'seg__item--active' : ''}`}
            onClick={() => onSetFilter('all')}>All</button>
          <button type="button" role="tab" aria-selected={filter === 'anchored'}
            className={`seg__item ${filter === 'anchored' ? 'seg__item--active' : ''}`}
            onClick={() => onSetFilter('anchored')} disabled={!anchoredCount}>Anchored only</button>
        </span>
      </div>
      {list.length === 0 ? (
        <p className="faint" style={xs}>
          {filter === 'anchored'
            ? 'No anchored hypothesis to show — switch the filter to "All".'
            : 'No hypotheses scored against this solution yet.'}
        </p>
      ) : (
        // The SAME row the Validate page lists hypotheses with (HypothesesView → HypList):
        // `.hyplist` wrapper + `.hyprow` rank/main/bar/chev. Alignment-specific facts (BEST FIT,
        // the embedding fit %) ride in the row's own meta line rather than a second layout.
        <div className="hyplist">
          {list.map((h, i) => {
            const aligned = sol.best_fit_hyp_id != null && h.id === sol.best_fit_hyp_id;
            const score = fitById[h.id];
            const anchored = isAnchored(h);
            const band = HYP_BAND[h.band] || HYP_BAND.low;
            const pct = h.confidence_pct || 0;
            const conf = pct / 100;
            // The Validate list accents its FIRST row (highest confidence). Here the sort is
            // anchored-then-fit, so index 0 carries no meaning — accent the BEST FIT instead.
            const lead = aligned;
            return (
              <div key={h.id} className="hyprow" role="button" tabIndex={0}
                onClick={() => onHypClick?.(h)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onHypClick?.(h); } }}>
                <span className="hyprow__rank">
                  {anchored ? <Icon name="target" size={15} /> : `H${(String(h.human_id || '').match(/-H(\d+)$/) || [])[1] || i + 1}`}
                </span>
                <div className="hyprow__main">
                  <div className="hyprow__t">{h.statement}</div>
                  <div className="hyprow__m">
                    <span className="ent-code">{h.human_id || h.id}</span>
                    {anchored && <TagPill tone="accent">ANCHORED</TagPill>}
                    {aligned && <TagPill tone="success">BEST FIT</TagPill>}
                    {h.provisional && <TagPill tone="warn">PROVISIONAL · REVIEW REQUIRED</TagPill>}
                    {h.status && !anchored && !h.provisional && (
                      <TagPill tone={HYP_STATUS_TONE[String(h.status).toLowerCase()] || undefined}>
                        {String(h.status).toUpperCase()}
                      </TagPill>
                    )}
                    {(h.tags || h.labels || []).length > 0 && <TagPills tags={h.tags || h.labels} limit={4} />}
                    {score != null && (
                      <span title="Embedding comparison against this solution — semantic relatedness, not action-effectiveness evidence.">
                        {Math.round(score * 100)}% fit
                      </span>
                    )}
                  </div>
                </div>
                <div className="hyprow__bar">
                  <span className="metric__label" style={{ display: 'block', marginBottom: 3 }}>confidence</span>
                  <div className="hyprow__barrow">
                    <div className="bar">
                      <div className="bar__fill" style={{ width: `${conf * 100}%`, background: lead ? 'var(--accent)' : band }} />
                    </div>
                    <span className="hyprow__pct" style={lead ? { color: 'var(--accent)' } : null}>{Math.round(pct)}%</span>
                  </div>
                </div>
                <span className="hyprow__chev" aria-hidden="true"><Icon name="chevRight" size={16} /></span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AlignChip({ sol, hyps }) {
  if (!hyps || !hyps.length || sol.best_fit_hyp_id == null) return null;
  const h = hyps.find((x) => x.id === sol.best_fit_hyp_id);
  if (!h) return null;
  return (
    <TagPill tone={h.anchored ? 'accent' : 'success'}>
      {`${h.anchored ? 'ANCHORED · ' : 'ALIGNS · '}${h.human_id || h.id}`}
    </TagPill>
  );
}

function chainMath(sol, hyps = []) {
  const cc = sol.confidence_components || {};
  const hyp = hyps.find((h) => h?.id === (cc.hypothesis_id || sol.best_fit_hyp_id)) || null;
  const hypothesisPct = cc.hypothesis_context_pct ?? hyp?.confidence_pct ?? null;
  const semanticPct = cc.semantic_relatedness_pct;
  const alignmentPct = cc.hypothesis_solution_fit_pct ?? semanticPct ?? null;
  const lexicalPct = cc.lexical_target_overlap_pct ?? null;
  const fitMethod = cc.fit_method || '';
  const linkage = cc.solution_hypothesis_linkage || (sol.fit_source === 'grounded' ? 'ledger_link' : sol.fit_source === 'cosine' ? 'semantic_fallback' : 'unlinked');
  const linkageLabel = linkage === 'ledger_link' ? 'Ledger-linked'
    : linkage === 'semantic_fallback' ? 'Semantic fallback' : 'Not linked';
  const evidenceReady = cc.has_direct_grounding === true && sol.confidence_pct != null;
  return {
    cc, hyp, hypothesisPct, semanticPct, alignmentPct, lexicalPct, fitMethod, linkage, linkageLabel, evidenceReady,
    directEvidencePct: cc.direct_solution_evidence_pct ?? null,
    chainPct: cc.chain_confidence_pct ?? (evidenceReady ? sol.confidence_pct : null),
  };
}

function SolBlockRow({ sol, index, pendingSignals, reviewOpen, onToggleReview, onOpenDetail, onAccept, onReject, acceptBusySig, attBusy, canAccept, hyps, alignOpen, onToggleAlign, alignFilter, onSetAlignFilter, anchoredId, canEdit = true, onHypClick }) {
  const effort = deriveEffort(sol);
  // Direct attachments are already accepted evidence.  The review control is
  // intentionally reserved for post-creation solution/task proposals; statements
  // never reach this component from the server.
  const reviewItems = pendingSignals || [];
  const openReviews = reviewItems.filter((a) => a.review_status !== 'accepted');
  const completedReviews = reviewItems.filter((a) => a.review_status === 'accepted');
  const totalReview = reviewItems.length;
  return (
    <div className="hyprow-wrap">
      <div className="hyprow">
        <span className="hyprow__rank" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') onOpenDetail(sol); }}>
          {sol.is_current ? <Icon name="star" size={15} /> : index + 1}
        </span>
        <div className="hyprow__main" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          style={{ cursor: 'pointer' }}
          onKeyDown={(e) => { if (e.key === 'Enter') onOpenDetail(sol); }}>
          <div className="hyprow__t">{sol.statement}</div>
          {/* Minimal, readable meta: the ID, which HYPOTHESIS this solution addresses (the mapping), effort,
              and the one actionable count. The full confidence math (Hypothesis %, Fit %, evidence, chain) lives
              in the solution detail + the Alignment panel — it made this row an unreadable wall of badges. */}
          <div className="hyprow__m tag-group">
            <span className="ent-code">{sol.human_id || sol.id}</span>
            {/* row tags carry colour + a border so a solution's state and provenance are readable
                at a glance instead of being five identical grey chips. */}
            {sol.is_current && <TagPill tone="accent">CURRENT</TagPill>}
            {sol.origin === 'signal' && <TagPill>FROM SIGNAL</TagPill>}
            {sol.review_origin === 'post_initiative_solution' && <TagPill tone="warn">POST-INITIATIVE</TagPill>}
            <AlignChip sol={sol} hyps={hyps} />
            {(sol.tags || sol.labels || []).length > 0 && <TagPills tags={sol.tags || sol.labels} limit={4} />}
            <span style={{ color: 'var(--text-2)' }}>Effort {effort}</span>
            {openReviews.length > 0 && (
              <span style={{ color: 'var(--accent)' }}>{openReviews.length} to review</span>
            )}
          </div>
        </div>
        {totalReview > 0 && (
          <Button size="sm" iconRight="chevDown" aria-expanded={reviewOpen}
            onClick={(e) => { e.stopPropagation(); onToggleReview(); }}>
            {openReviews.length ? `${openReviews.length} to review` : `${completedReviews.length} completed`}
          </Button>
        )}
        {hyps.length > 0 && (
          <Button size="sm" icon="layers" iconRight="chevDown" aria-expanded={alignOpen}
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
      {/* The two expanders are MUTUALLY EXCLUSIVE (see DecideView's toggles): Alignment shows
          hypotheses only, the review control shows tasks/proposals only. Same box either way. */}
      {reviewOpen && totalReview > 0 && (
        <div className="block block--box iv-dec-expandbox">
          <div className="block__head">
            <span className="eyebrow">Solution / task proposals · {totalReview}</span>
          </div>
          <div className="col">
            {reviewItems.map((a) => (
              <RouteCard key={a.signal_id} a={a}
                routing={{ label: reviewRouteLabel(a), color: 'var(--accent)', hideTarget: false }}
                onAccept={onAccept} onReject={onReject}
                acceptBusy={acceptBusySig === a.signal_id}
                rejectBusy={attBusy === a.signal_id}
                canAccept={canAccept} canEdit={canEdit} />
            ))}
          </div>
        </div>
      )}
      {alignOpen && hyps.length > 0 && (
        <HypAlignPanel sol={sol} hyps={hyps} filter={alignFilter} onSetFilter={onSetAlignFilter} anchoredId={anchoredId} onHypClick={onHypClick} />
      )}
    </div>
  );
}

function ProposedNewBlock({ sol, open, onToggle, onOpenDetail, onAccept, onReject, acceptBusySig, attBusy, canAccept, canEdit = true }) {
  const atts = sol.attachments || [];
  const verdict = deriveVerdict(sol);
  return (
    <div className="hyprow-wrap">
      <div className="hyprow" style={{ background: 'var(--bg-elev)' }}>
        <span className="hyprow__rank" onClick={onToggle} role="button" tabIndex={0} style={{ cursor: 'pointer' }}>
          <Icon name="plus" size={14} />
        </span>
        <div className="hyprow__main" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0} style={{ cursor: 'pointer' }}>
          <div className="hyprow__t">New solution · {sol.statement}</div>
          <div className="hyprow__m">
            <Chip mono>NEW</Chip>
            <span>contradicts every hypothesis</span>
            <span>·</span>
            <span className="row gap1" style={{ display: 'inline-flex', alignItems: 'center' }}>
              <span className="dot" style={{ background: WORTH[sol.worth]?.color || 'var(--text-3)' }} />
              {verdict.label}
            </span>
          </div>
        </div>
        <span onClick={onToggle} role="button" tabIndex={0}
          style={{ cursor: 'pointer' }} aria-expanded={open}>
          <Icon name="chevDown" size={14} />
        </span>
        <span className="hyprow__chev" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0}
          style={{ cursor: 'pointer' }} aria-label="Open solution detail">
          <Icon name="chevRight" size={16} />
        </span>
      </div>
      {open && atts.length > 0 && (
        <div className="block block--box iv-dec-expandbox">
          <div className="col">
            {atts.map((a) => (
              <RouteCard key={a.signal_id} a={a}
                routing={{ label: 'new solution', color: 'var(--success)', hideTarget: false }}
                onAccept={onAccept} onReject={onReject}
                acceptBusy={acceptBusySig === a.signal_id}
                rejectBusy={attBusy === a.signal_id}
                canAccept={canAccept} canEdit={canEdit} />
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

function SolutionDetail({ sol, initiative, hyps, pendingSignals, onSelect, onRemove, onDeleteAtt, onAddSignal, addBusySig,
  attBusy, busy, onMoveToAct, moveBusy, addBusyId, canEdit = true }) {
  const pend = pendingSignals || [];
  const tm = initiative?.tracking_metric;
  const ps = initiative?.problem_statement || {};
  const snap = initiative?.snapshot || {};
  // the hypothesis THIS solution addresses (grounded best_fit), preferring the freshly-fetched cards (they
  // carry the boosted confidence_pct); fall back to the initiative's stored hyps, then the anchored one.
  const alignedHyp = (sol.best_fit_hyp_id
    && ((hyps || []).find((h) => h && h.id === sol.best_fit_hyp_id)
        || [...(initiative?.hypotheses || []), ...(initiative?.hypotheses_src || [])].find((h) => h && h.id === sol.best_fit_hyp_id)))
    || null;
  const hyp = alignedHyp || anchoredHypothesis(initiative);
  const math = chainMath(sol, hyps || []);

  return (
    <div className="fade-in">
      <div className="detail-grid">
        <div className="col" style={{ gap: 0 }}>
          {/* solution header — the header-card grammar: accent code → status dot → quiet
              flags, statement as the display line. The `sol.detail` paragraph used to repeat
              here directly under the heading AND again in the HOW IT WORKS block below; the
              hero copy was dropped (2026-07-23) so the explanation appears once, under its label. */}
          <div className="detail-hero iv-hero">
            <div className="iv-hero-eyerow">
              <span className="iv-hero-code">{sol.human_id || sol.id}</span>
              <span className="iv-hero-sep" aria-hidden="true" />
              {sol.is_current ? (
                <span className="iv-hero-status" style={{ color: 'var(--accent)' }}>
                  <span className="dot" style={{ background: 'var(--accent)' }} />
                  Current
                </span>
              ) : (
                <span className="iv-hero-status">
                  <span className="dot" />
                  Candidate
                </span>
              )}
              {sol.origin === 'signal' && <span className="iv-hero-flag">From signal</span>}
            </div>
            <h2 className="iv-hero-t">{sol.statement}</h2>
          </div>

          <div className="block-card">
            {tm?.metric_name && (
              <div className="block block--box">
                <div className="block__head"><span className="eyebrow">NORTH STAR · WHAT WE'RE TARGETING</span></div>
                <div className="row gap4" style={{ marginTop: 6 }}>
                  <div className="col" style={{ flex: 1, minWidth: 0 }}>
                    <div className="strong" style={{ fontSize: 17, lineHeight: 1.3, marginBottom: 4 }}>{tm.metric_name}</div>
                    {tm.definition && (
                      <p className="faint" style={{ ...xs, lineHeight: 1.5, wordBreak: 'break-word' }}>{tm.definition}</p>
                    )}
                    {tm.formula && (
                      <p className="mono" style={{ ...xs, color: 'var(--text-2)', marginTop: 6 }}>{tm.formula}</p>
                    )}
                  </div>
                  <div className="col" style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                    <span className="metric__label">At investigation</span>
                    <span className="num strong" style={{ fontSize: 28, lineHeight: 1 }}>{tm.value_display || tm.value || ''}</span>
                  </div>
                </div>
              </div>
            )}

            {(ps.what || snap.root_cause) && (
              <div className="block block--box">
                <div className="block__head"><span className="eyebrow">THE IMPACT</span></div>
                <h3 style={{ marginBottom: 6 }}>What changes if we ship this</h3>
                <div style={{ fontSize: 'var(--t-sm)' }}>
                  {ps.what && <p><b className="strong">Problem:</b> {ps.what}</p>}
                  {snap.root_cause && <p><b className="strong">Root cause:</b> {snap.root_cause}</p>}
                </div>
              </div>
            )}

            {sol.detail && (
              <div className="block block--box">
                <div className="block__head"><span className="eyebrow">HOW IT WORKS</span></div>
                <div style={{ fontSize: 'var(--t-sm)' }}>{sol.detail}</div>
              </div>
            )}

            {pend.length > 0 && (
              <div className="block block--box">
                <div className="block__head"><span className="eyebrow">POST-CREATION SOLUTION/TASK REVIEW · {pend.length}</span></div>
                <p className="faint" style={{ ...xs, margin: '-4px 0 10px' }}>Only later solution/task proposals appear here. Grounded statements are shown with their hypothesis evidence; accepting a proposal creates Act work and does not turn it into direct solution evidence.</p>
                <div className="col">
                  {pend.map((a) => (
                    <RouteCard key={a.signal_id} a={a}
                      routing={{ label: reviewRouteLabel(a), color: 'var(--accent)', hideTarget: false }}
                      onAccept={onAddSignal ? () => onAddSignal(a) : null}
                      onReject={onDeleteAtt ? () => onDeleteAtt(a) : null}
                      acceptBusy={addBusySig === a.signal_id}
                      rejectBusy={attBusy === a.signal_id}
                      canAccept={!!sol.is_current} canEdit={canEdit} />
                  ))}
                </div>
              </div>
            )}

          </div>
        </div>

        <div className="drail">
          {/* `.drail-card` draws its own border, so it is gated on having something to hold —
              with AT A GLANCE gone (2026-07-23) the hypothesis card is its only child, and an
              ungated wrapper would render an empty bordered box on a solution with no hypothesis. */}
          {hyp?.statement && (
          <div className="drail-card">
            {(() => {
              const pct = hyp.confidence_pct != null
                ? hyp.confidence_pct
                : (typeof hyp.confidence === 'number' ? Math.round(hyp.confidence * 100) : null);
              return (
                <div className="drail__card">
                  <span className="eyebrow">{alignedHyp ? 'ADDRESSES HYPOTHESIS' : 'RELATED HYPOTHESIS'}</span>
                  <div className="hcard iv-hypref">
                    <div className="row gap1" style={{ marginBottom: 6 }}>
                      <span className="ent-code">{hyp.human_id || hyp.id}</span>
                      {alignedHyp && <Chip mono accent>{sol.fit_source === 'grounded' ? 'GROUNDED FIT' : 'ALIGNS'}</Chip>}
                      {hyp.anchored && <Chip mono>ANCHORED</Chip>}
                    </div>
                    <div className="hcard__t" style={{ fontSize: 'var(--t-sm)' }}>{hyp.statement}</div>
                    {pct != null && (
                      <div style={{ marginTop: 10 }}>
                        <div className="row between" style={xs}>
                          <span className="mono faint">HYPOTHESIS CONFIDENCE</span>
                          <span className="mono strong">{pct}%</span>
                        </div>
                        <div className="bar" style={{ marginTop: 5 }}>
                          <span className="bar__fill" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
                        </div>
                      </div>
                    )}
                    {alignedHyp && (
                      <p className="faint" style={{ ...xs, marginTop: 8 }}>
                        Hypothesis → solution fit: <b className="strong" style={{ color: 'var(--text)' }}>{math.alignmentPct != null ? `${math.alignmentPct}%` : 'unlinked'}</b>
                        {` · ${math.linkageLabel}`}{math.semanticPct != null ? ` · semantic relatedness ${math.semanticPct}%` : math.lexicalPct != null ? ` · target overlap ${math.lexicalPct}%` : ''}.
                      </p>
                    )}
                    {alignedHyp && (() => {
                      const cc = math.cc;
                      if (!math.evidenceReady) {
                        return (
                          <p className="faint" style={{ ...xs, marginTop: 8 }}>
                            Candidate only — this hypothesis supplies context, but this solution has no direct
                            supporting signal attached yet. It is intentionally not assigned a confidence score.
                          </p>
                        );
                      }
                      return (
                        <p className="faint" style={{ ...xs, marginTop: 8 }}>
                          <b className="strong" style={{ color: 'var(--text)' }}>{math.chainPct}% whole-chain confidence</b>
                          {' '}from {cc.direct_attachments || 0} direct supporting signal{(cc.direct_attachments || 0) === 1 ? '' : 's'}
                          {cc.source_count ? ` across ${cc.source_count} source${cc.source_count === 1 ? '' : 's'}` : ''};
                          {' '}the hypothesis contributes context ({cc.hypothesis_context_pct || 0}%), not an inherited score.
                          {cc.counter_attachments ? ` ${cc.counter_attachments} counter-signal${cc.counter_attachments === 1 ? '' : 's'} lowers it.` : ''}
                        </p>
                      );
                    })()}
                  </div>
                </div>
              );
            })()}
          </div>
          )}
          {canEdit && (
            <div className="drail__card">
              <span className="eyebrow">ACTIONS</span>
              <div className="col gap2" style={{ marginTop: 8 }}>
                {sol.is_current ? (
                  <Button variant="accent" pill iconRight="arrowR" style={{ width: '100%', justifyContent: 'center' }} onClick={() => onMoveToAct(sol)} disabled={moveBusy}>
                    {moveBusy ? 'Working…' : 'Move to Act'}
                  </Button>
                ) : (
                  <Button variant="primary" pill icon="target" style={{ width: '100%', justifyContent: 'center' }} onClick={() => onSelect(sol)} disabled={busy}>
                    {busy ? '…' : 'Make current'}
                  </Button>
                )}
                {sol.origin === 'signal' && (
                  <Button pill icon="trash" style={{ width: '100%', justifyContent: 'center' }} onClick={() => onRemove(sol)} disabled={busy}>
                    Remove from Decide
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function DecideView({ iid, initiative, onGoToAct, canEdit = true, onNavigateDetail, initialSolutionId = null, onOpenSolutionChange, onInitiativeUpdated, onGoToValidate, search = "" }) {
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
  const openedSolRef = useRef(null);   // deep-link: open a solution's detail once (/initiative/:id/decide/:sid)
  const detailSol = detailId ? (data?.solutions || []).find((solution) => solution.id === detailId) : null;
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

  useEffect(() => {
    if (!detailSol) {
      onNavigateDetail?.(null);
      return undefined;
    }
    onNavigateDetail?.({
      trail: [{ label: detailSol.human_id || detailSol.id || 'Solution' }],
      back: { label: 'All solutions', onClick: () => setDetailId(null) },
    });
    return () => onNavigateDetail?.(null);
  }, [detailSol?.id, detailSol?.human_id, onNavigateDetail]);

  // URL deep-link: open a solution from /initiative/:id/decide/:sid once its solutions have loaded
  // (guarded so it doesn't re-open a solution the user has since closed).
  useEffect(() => {
    if (!initialSolutionId || openedSolRef.current === initialSolutionId) return;
    if ((data?.solutions || []).some((s) => s.id === initialSolutionId)) { setDetailId(initialSolutionId); openedSolRef.current = initialSolutionId; }
  }, [initialSolutionId, data]);
  // Report the open solution UP so the shell keeps /initiative/:id/decide/:sid in the URL.
  useEffect(() => { onOpenSolutionChange?.(detailId || null); }, [detailId, onOpenSolutionChange]);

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
      // The server persists the proposal's accepted-review receipt with the Act
      // task. Reload the decision payload so this row immediately changes from
      // "Accept" to the durable completed state instead of looking pending.
      if (res && res.ok && mounted.current) load();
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
        // Making a current solution advances the canonical initiative to Decide. Refresh the shared shell
        // so its phase ladders and the portfolio table update immediately.
        onInitiativeUpdated?.(await getInitiative(iid));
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
      `Remove "${(a.label || 'this signal').slice(0, 90)}" from this solution? It won't be re-attached.`,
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
      `"${(sol.statement || '').slice(0, 120)}" will be removed from Decide and won't be carried back in.`,
      { title: 'Remove this solution?', confirmLabel: 'Remove', cancelLabel: 'Keep' });
    if (!ok) return;
    setBusyId(sol.id);
    try {
      const res = await removeSolution(iid, sol.id);
      if (mounted.current && res && res.ok) { setData(res); toast('Solution removed from Decide.'); }
    } catch (e) { if (mounted.current) toast(e.message || 'Could not remove the solution.'); }
    finally { if (mounted.current) setBusyId(null); }
  };

  if (err) return <div className="fade-in"><EmptyState icon="help" title="Could not load solutions">{err}</EmptyState></div>;
  if (!data) {
    return (
      <div className="col gap3">
        <Skeleton height={46} />
        {[...Array(3)].map((_, i) => <Skeleton key={i} height={72} />)}
      </div>
    );
  }

  const sols = data.solutions || [];
  const intro = data.intro || {};
  const pending = data.pending || {};
  const unassignedReviews = data.unassigned_reviews || [];
  if (detailSol) {
    return (
      <div className="fade-in">
        <SolutionDetail
          sol={detailSol}
          initiative={initiative}
          hyps={hyps}
          pendingSignals={pending[detailSol.id] || []}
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
          canEdit={canEdit}
        />
      </div>
    );
  }

  const anchoredId = initiative?.primary_hyp_id || anchoredHypothesis(initiative)?.id || null;
  // the universal initiative search narrows both lists by statement / id / detail
  const nq = search.trim().toLowerCase();
  const solHit = (x) => !nq || `${x.statement || ''} ${x.human_id || ''} ${x.detail || ''}`.toLowerCase().includes(nq);
  const candidates = sols.filter((s) => s.origin !== 'signal').filter(solHit);
  const proposed = sols.filter((s) => s.origin === 'signal').filter(solHit);

  return (
    <div className="fade-in">
      {sols.length > 0 && !intro.has_current && (
        <p className="faint" style={{ marginBottom: 16, fontSize: 'var(--t-sm)', lineHeight: 1.5 }}>
          Pick your starting solution. Choose the one you&apos;ll pursue, then select Make current.
        </p>
      )}

      {sols.length === 0 ? (
        <EmptyState icon="spark" title="No solutions yet">
          {data.note || "This initiative didn't generate default solutions — run a deeper investigation, or mark chat/meeting signals as evidence in Validate → Correlations and proceed to Decide."}
        </EmptyState>
      ) : (
        <>
          {/* ONE panel per section — the h3 band used to float bare on the canvas above the
              bordered list (the same bare-band defect fixed across Identify/Validate). */}
          <section className="iv-hyppanel">
          <div className="iv-hyppanel-head">
            <div className="iv-idblock-head-l">
              <h3 className="iv-idblock-title">Solution candidates</h3>
              <span className="iv-idblock-n">{candidates.length}</span>
            </div>
          </div>

          {candidates.length > 0 ? (
            <div className="hyplist">
              {candidates.map((s, i) => (
                <SolBlockRow key={s.id} sol={s} index={i}
                  pendingSignals={pending[s.id] || []}
                  reviewOpen={!!openReview[s.id]}
                  /* ONE drawer per row: Alignment shows HYPOTHESES, the review control shows
                     TASKS/proposals. Opening either closes the other so the two never stack. */
                  onToggleReview={() => {
                    setOpenAlign((prev) => ({ ...prev, [s.id]: false }));
                    setOpenReview((prev) => ({ ...prev, [s.id]: !prev[s.id] }));
                  }}
                  onOpenDetail={(sol) => setDetailId(sol.id)}
                  onAccept={(a) => addSignalToAct(s, a)}
                  onReject={(a) => deleteAtt(s, a)}
                  acceptBusySig={addBusyId}
                  attBusy={attBusy}
                  canAccept={!!s.is_current}
                  hyps={hyps}
                  alignOpen={!!openAlign[s.id]}
                  onToggleAlign={() => {
                    setOpenReview((prev) => ({ ...prev, [s.id]: false }));
                    setOpenAlign((prev) => ({ ...prev, [s.id]: !prev[s.id] }));
                  }}
                  alignFilter={alignFilter}
                  onSetAlignFilter={setAlignFilter}
                  anchoredId={anchoredId}
                  canEdit={canEdit}
                  onHypClick={(h) => onGoToValidate?.(h.id)} />
              ))}
            </div>
          ) : (
            <p className="iv-idbox-empty">
              Default solutions will appear here after the investigation generates them.
            </p>
          )}
          </section>

          {proposed.length > 0 && (
            <section className="iv-hyppanel">
              <div className="iv-hyppanel-head">
                <div className="iv-idblock-head-l">
                  <h3 className="iv-idblock-title">Proposed new solutions</h3>
                  <span className="iv-idblock-n">{proposed.length}</span>
                </div>
              </div>
              <p className="iv-idblock-sub">
                Signal-born solution clusters carried from Validate. Accept signals to add Act tasks, or open the solution for detail.
              </p>
              <div className="hyplist">
                {proposed.map((s) => (
                  <ProposedNewBlock key={s.id} sol={s}
                    open={!!proposedOpen[s.id]}
                    onToggle={() => setProposedOpen((prev) => ({ ...prev, [s.id]: !prev[s.id] }))}
                    onOpenDetail={(sol) => setDetailId(sol.id)}
                    onAccept={(a) => addSignalToAct(s, a)}
                    onReject={(a) => deleteAtt(s, a)}
                    acceptBusySig={addBusyId}
                    attBusy={attBusy}
                    canAccept={!!s.is_current} canEdit={canEdit} />
                ))}
              </div>
            </section>
          )}

          {unassignedReviews.length > 0 && (
            <div className="block block--box" style={{ marginTop: 22 }}>
              <div className="block__head">
                <span className="eyebrow">UNASSIGNED POST-CREATION PROPOSALS · {unassignedReviews.length}</span>
              </div>
              <p className="faint" style={{ ...xs, margin: '-4px 0 10px' }}>
                These actions did not safely match an existing intervention. They remain separate for human review; they are not new solution cards and do not affect hypothesis confidence.
              </p>
              <div className="col">
                {unassignedReviews.map((a) => (
                  <RouteCard key={a.signal_id} a={a}
                    routing={{ label: reviewRouteLabel(a), color: 'var(--warn)', hideTarget: false }}
                    canAccept={false} canEdit={false} />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
