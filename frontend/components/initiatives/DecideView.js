'use client';


import { useState, useEffect, useCallback, useRef } from 'react';
import { getSolutions, getHypotheses, getInitiative, selectSolution, selectSolutionSet, removeSolution, removeSolutionSignal } from '@/lib/initiativesApi';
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
// The server emits EXACTLY four statuses (`_hyp_cards`): "Leading" · "Plausible" · "Provisional" ·
// "Ruled out" — and NOT ONE of them was in this map. Every real status therefore fell through to
// `tone=undefined`, and TagPill hashes the TEXT into a hue when no tone is given: "RULED OUT" rendered
// in whatever colour djb2('ruled out') happened to produce. A verdict that reads as decorative is worse
// than no pill at all, and this is the one pill that has to stop a PM.
// NOTE on the two quiet rows: the tone vocabulary has a single neutral (`muted`), so "Plausible" takes
// it. "Provisional" keeps `warn` because that is what this section already uses for it everywhere else
// (the dedicated "PROVISIONAL · REVIEW REQUIRED" pill below is warn) — two greys would have been the
// same colour anyway. The lowercase legacy keys below belong to older stored cards and are kept so an
// initiative written before the four-status vocabulary still colours its pill.
const HYP_STATUS_TONE = {
  'ruled out': 'danger',   // the investigation disproved it
  leading: 'accent',       // the chosen root cause — accent is this section's "this is the one"
  plausible: 'muted',      // still in play, nothing decided
  provisional: 'warn',     // needs review before it can carry a decision
  validated: 'success', supported: 'success', confirmed: 'success',
  rejected: 'danger', refuted: 'danger', invalidated: 'danger', disproven: 'danger',
  testing: 'warn', pending: 'warn',
  proposed: 'muted', draft: 'muted',
};
// `assessment` ∈ likely | possible | ruled_out — the investigation's OWN verdict. It ships on every
// hypothesis card and was read nowhere in the initiatives frontend, which is how a disproved cause
// could win the BEST FIT slot. `status` is the derived display string; either one settling on
// ruled-out is enough (a legacy card may carry only one of them).
const isRuledOut = (h) => String(h?.assessment || '').toLowerCase() === 'ruled_out'
  || String(h?.status || '').toLowerCase() === 'ruled out';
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
   evidence. Renders nothing when the backend has neither (uploads, system signals).
   `inline` drops the block gap + shrinks the avatar so it can ride ON a `.hyprow__m`
   meta line as one more inline fact rather than as its own tier. */
function SignalAttribution({ a, src, inline = false }) {
  const person = a.by || a.marked_by || null;
  const when = a.at || a.time || '';
  const origin = a.integration || (src && src.label) || a.source || '';
  if (!person && !origin && !when) return null;
  return (
    <div className={`iv-attrib${inline ? ' iv-attrib--inline' : ''}`}
      title={person ? `From ${person.name || person.email || 'a teammate'}` : undefined}>
      {person && (
        <UserAvatar
          user={{ id: person.id, name: person.name, email: person.email, avatar: person.avatar }}
          size={inline ? 15 : 17}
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
   One proposed/attached signal, as a ROW in the section's shared list grammar —
   `.hyplist > .hyprow-wrap > .hyprow` (app.css), the exact recipe the Validate
   hypothesis list and the Decide solution list already use:

     [lead glyph] [title + ONE wrapping meta line] [inline actions] [chevron]

   It used to stack the same facts as SIX full-width tiers (title / verdict pills /
   routing / provenance / actions), which made one proposal ~2.5× the height of the
   solution row it sits under — the list read as a stack of cards rather than as rows.
   The wrapping `.hyprow__m` line solves the readability problem the tiers were fixing
   (nine facts running together) without spending the vertical space: it wraps only
   when it must, and only the two facts that carry a semantic COLOUR stay `TagPill`s —
   state and worth. Relation, R-score, count and routing are plain spans, exactly like
   the solution row's "Effort M" and the hypothesis row's "2 supporting · 1 against".

   ONE component, so the decide ROW drawer, the Proposed-new drawer, the solution
   DETAIL page and the unassigned list all get the identical row. */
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
    <div className="hyprow-wrap">
      <div className={`hyprow iv-prow${expandable ? ' iv-prow--x' : ''}`}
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
            source keeps its kind icon. No text → the type glyph. The rank slot is squared off
            for this row — a file thumbnail in a 27px circle reads as a clipped mistake. */}
        <span className="hyprow__rank iv-prow__lead" aria-hidden="true">
          {a.source === 'file'
            ? <FileThumb size={20} it={toFileItem({ name: a.label || 'File' },
                { id: '', has_content: false, preview: a.how || a.excerpt || '' })} />
            : <Icon name={src.icon} size={15} />}
        </span>
        <div className="hyprow__main">
          <div className="hyprow__t">{a.label || 'Signal'}{a.count > 1 ? ` ×${a.count}` : ''}</div>
          {/* ONE wrapping meta line, the same grammar as the hypothesis row's
              "IN-5-H1 · ANCHORED · 2 supporting". Only STATE and WORTH stay pills — they are
              the two facts whose colour means something. Relation, R-score, count and routing
              are plain spans (app.css pins `.hyprow__m > span{flex:none}` so they read in full
              and wrap as a unit instead of being squeezed). */}
          <div className="hyprow__m tag-group">
            {isProposal && (
              <TagPill tone={reviewAccepted ? 'success' : 'warn'}>
                {reviewAccepted ? `TASK CREATED${a.review_task_ref ? ` · ${a.review_task_ref}` : ''}` : 'PROPOSAL'}
              </TagPill>
            )}
            {isLive && <TagPill tone="accent">LIVE</TagPill>}
            <TagPill mono={false} tone={w.tone}>{w.label}</TagPill>
            <span style={{ color: rel.color }}>{rel.label}</span>
            {worthScore && <span title="Worth score, out of 10">{worthScore}</span>}
            {memberCount > 0 && <span>{`${memberCount} attached`}</span>}
            {showRouting && <span style={{ color: routing.color }}>{routing.label}</span>}
            {/* WHO — a post-creation proposal is somebody's suggestion, so the person is part
                of the evidence, not decoration. Inline, so it costs no extra row height. */}
            <SignalAttribution a={a} src={src} inline />
          </div>
        </div>
        {canEdit && reviewAccepted && <TagPill tone="success">REVIEW COMPLETED</TagPill>}
        {canEdit && !reviewAccepted && (
          // the row itself toggles the drawer, so the buttons must swallow their own clicks
          <span className="iv-prow__acts" onClick={(e) => e.stopPropagation()}>
            <Button size="sm" icon="check" disabled={acceptBusy || !canAccept}
              title={a.worth === 'green' ? 'Recommended' : 'Review first'}
              onClick={() => onAccept && onAccept(a)}>
              {acceptBusy ? 'Adding…' : 'Accept'}
            </Button>
            <Button variant="ghost" size="sm" className="btn--ghost-danger" disabled={rejectBusy}
              onClick={() => onReject && onReject(a)}>Reject</Button>
          </span>
        )}
        {expandable && (
          <span className={`hyprow__chev${open ? ' iv-prow__chev--open' : ''}`} aria-hidden="true">
            <Icon name="chevDown" size={14} />
          </span>
        )}
      </div>

      {/* the unmatched note is rare AND long — kept below the row so it can never inflate it */}
      {isProposal && a.alignment_status !== 'matched' && a.match_reason && (
        <div className="iv-rc__note">Not linked to a hypothesis automatically: {a.match_reason}</div>
      )}

      {/* RATIONALE — the reasoning behind the proposal. Padded and ruled so a paragraph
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
    // A hypothesis the investigation RULED OUT sinks below everything still in play — ahead of the
    // anchored key, because a disproved cause heading the alignment list is what made "BEST FIT" and
    // "RULED OUT" read as one verdict. It is still listed, with its real score: the PM needs to see
    // that it was considered and rejected, just not first.
    if (isRuledOut(a) !== isRuledOut(b)) return isRuledOut(a) ? 1 : -1;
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
      {/* WHY the alignment looks the way it does, when the server had to drop a link it would
          otherwise have used (a grounded provenance link into a since-ruled-out hypothesis, or an
          investigation where every hypothesis was ruled out). Silently re-aligning is what makes an
          alignment panel untrustworthy — say it once, quietly, above the list. */}
      {sol.alignment_note && <p className="iv-align-note">Alignment note — {sol.alignment_note}.</p>}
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
            const ruledOut = isRuledOut(h);
            // The server already refuses to let a ruled-out hypothesis win the slot. Re-asserting it
            // here is deliberate and not redundant: solution cards are SERVED FROM A CACHE, so a card
            // written before that rule can still carry a best_fit_hyp_id pointing at a hypothesis the
            // investigation has since disproved — and this row must never be able to show BEST FIT and
            // RULED OUT at the same time.
            const aligned = !ruledOut && sol.best_fit_hyp_id != null && h.id === sol.best_fit_hyp_id;
            const score = fitById[h.id];
            const anchored = isAnchored(h);
            const band = HYP_BAND[h.band] || HYP_BAND.low;
            const pct = h.confidence_pct || 0;
            const conf = pct / 100;
            // The Validate list accents its FIRST row (highest confidence). Here the sort is
            // anchored-then-fit, so index 0 carries no meaning — accent the BEST FIT instead.
            const lead = aligned;
            return (
              <div key={h.id} className={`hyprow${ruledOut ? ' iv-align-row--out' : ''}`}
                role="button" tabIndex={0}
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
                    {/* RULED OUT is UNCONDITIONAL, unlike the generic status pill below — that one
                        stands down on an anchored or provisional row, and "the investigation
                        disproved this" is not a fact a PM may be shown a solution against without. */}
                    {ruledOut && <TagPill tone="danger">RULED OUT</TagPill>}
                    {h.provisional && <TagPill tone="warn">PROVISIONAL · REVIEW REQUIRED</TagPill>}
                    {h.status && !ruledOut && !anchored && !h.provisional && (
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
  if (!hyps || !hyps.length) return null;
  if (sol.best_fit_hyp_id == null) {
    // No hypothesis carries this solution. Stay silent unless the server said WHY: "nothing matched"
    // and "the link was dropped for a reason" are different facts, and only the second one is worth a
    // chip on a row the PM may never expand.
    return sol.alignment_note
      ? <TagPill tone="muted" title={sol.alignment_note}>NOT ALIGNED</TagPill>
      : null;
  }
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

/* ACCEPT IS NOT GATED ON `is_current`.
   It used to be `canAccept={!!sol.is_current}`, so a proposal sitting on any solution other than
   the currently-selected one rendered an Accept button that was permanently disabled, with no
   explanation. The ticket accumulated a valid proposal and then offered a control you could not
   press. Whether a proposal becomes work is a permission question (canEdit), not a question of
   which card happens to be selected. */
function SolBlockRow({ sol, index, pendingSignals, reviewOpen, onToggleReview, onOpenDetail, onAccept, onReject, acceptBusySig, attBusy, canAccept, hyps, alignOpen, onToggleAlign, alignFilter, onSetAlignFilter, anchoredId, canEdit = true, onHypClick, picked = false, onTogglePick }) {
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
        {/* multi-select checkbox — pick this solution for Act (each becomes its own task group) */}
        {onTogglePick && (
          <label className="iv-sol-pick" onClick={(e) => e.stopPropagation()}
            title={picked ? 'Selected for Act — click to deselect' : 'Select this solution for Act'}>
            <input type="checkbox" checked={picked} disabled={!canEdit}
              onChange={(e) => { e.stopPropagation(); onTogglePick(sol); }} />
          </label>
        )}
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
            {/* A proposal the initiative ACCRUED that is aimed at a DIFFERENT problem (the taxonomy's
                `unrelated + solution`). It is kept — somebody asked for it — but it must never read as
                one more answer to THIS root cause, so it is coloured, not silent. */}
            {sol.relatedness === 'unrelated' && (
              <TagPill tone="warn" title="Classified as addressing a different problem than this initiative">
                UNRELATED
              </TagPill>
            )}
            {sol.review_origin === 'post_initiative_solution' && <TagPill tone="warn">POST-INITIATIVE</TagPill>}
            <AlignChip sol={sol} hyps={hyps} />
            {(sol.tags || sol.labels || []).length > 0 && <TagPills tags={sol.tags || sol.labels} limit={4} />}
            <span style={{ color: 'var(--text-2)' }}>Effort {effort}</span>
            {/* WHEN it arrived, not where from — provenance in TIME carries no semantic colour, so it
                rides as a plain span like "Effort M" rather than as a sixth pill. */}
            {sol.origin_kind === 'post_initiative' && (
              <span className="faint" title="Proposed after this initiative was created — not part of the original investigation">
                added after creation
              </span>
            )}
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
          {/* `.hyplist`, not a bare `.col` — the proposals are rows in the SAME list chrome
              (hairline dividers) as the solutions above them; inside `.iv-dec-expandbox` the
              list's own border is already stripped so it reads as nested, not as a second box. */}
          <div className="hyplist">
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

function ProposedNewBlock({ sol, open, onToggle, onOpenDetail, onAccept, onReject, acceptBusySig, attBusy, canAccept, canEdit = true, picked = false, onTogglePick }) {
  const atts = sol.attachments || [];
  const verdict = deriveVerdict(sol);
  return (
    <div className="hyprow-wrap">
      <div className="hyprow" style={{ background: 'var(--bg-elev)' }}>
        {/* pick a NEW/proposed solution for Act too — so a freshly-carried solution can be made current */}
        {onTogglePick && (
          <label className="iv-sol-pick" onClick={(e) => e.stopPropagation()}
            title={picked ? 'Selected for Act — click to deselect' : 'Select this solution for Act'}>
            <input type="checkbox" checked={picked} disabled={!canEdit}
              onChange={(e) => { e.stopPropagation(); onTogglePick(sol); }} />
          </label>
        )}
        <span className="hyprow__rank" onClick={onToggle} role="button" tabIndex={0} style={{ cursor: 'pointer' }}>
          {sol.is_current ? <Icon name="star" size={14} /> : <Icon name="plus" size={14} />}
        </span>
        <div className="hyprow__main" onClick={() => onOpenDetail(sol)} role="button" tabIndex={0} style={{ cursor: 'pointer' }}>
          <div className="hyprow__t">New solution · {sol.statement}</div>
          <div className="hyprow__m">
            <Chip mono>NEW</Chip>
            {/* Only the relatedness verdict is worth repeating here: every card in this list is
                signal-born and therefore post-initiative by construction, so an "added after
                creation" marker would be the same word on every row. */}
            {sol.relatedness === 'unrelated' && (
              <TagPill tone="warn" title="Classified as addressing a different problem than this initiative">
                UNRELATED
              </TagPill>
            )}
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
          <div className="hyplist">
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
              {/* The detail page has to tell the SAME truth as the row it was opened from — a PM who
                  lands here from a deep link never saw those chips. */}
              {sol.relatedness === 'unrelated' && (
                <span className="iv-hero-flag" style={{ color: 'var(--warn)' }}
                  title="Classified as addressing a different problem than this initiative">Unrelated</span>
              )}
              {sol.origin_kind === 'post_initiative' && (
                <span className="iv-hero-flag">Added after creation</span>
              )}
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
                <div className="hyplist">
                  {pend.map((a) => (
                    <RouteCard key={a.signal_id} a={a}
                      routing={{ label: reviewRouteLabel(a), color: 'var(--accent)', hideTarget: false }}
                      onAccept={onAddSignal ? () => onAddSignal(a) : null}
                      onReject={onDeleteAtt ? () => onDeleteAtt(a) : null}
                      acceptBusy={addBusySig === a.signal_id}
                      rejectBusy={attBusy === a.signal_id}
                      canAccept={canEdit} canEdit={canEdit} />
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
                    {/* The hypothesis shown here is the FALLBACK (the anchored one) whenever the real
                        link was dropped, so the reason has to travel with it — otherwise this card
                        silently presents a hypothesis this solution was never generated from. */}
                    {sol.alignment_note && (
                      <p className="iv-align-note" style={{ marginTop: 8 }}>Alignment note — {sol.alignment_note}.</p>
                    )}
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
  // MULTI-SELECT staging set (which solutions to carry into Act — each becomes its own task group).
  // null = follow the server's committed selection; a Set = the PM's in-progress pick.
  const [pickIds, setPickIds] = useState(null);
  // Alignment panel — "which hypothesis does this solution best fit" (beside "N to review").
  const [hyps, setHyps] = useState([]);
  const [openAlign, setOpenAlign] = useState({});
  const [alignFilter, setAlignFilter] = useState('all'); // 'all' | 'anchored' — one shared filter for every row
  const mounted = useRef(true);
  const openedSolRef = useRef(null);   // deep-link: open a solution's detail once (/initiative/:id/decide/:sid)
  // Monotonic ticket for the persist-on-toggle writes below. Ticking checkboxes quickly fires
  // overlapping POSTs, and without this an EARLIER response landing last would setData() the older
  // selection back over the newer one — the box would visibly re-tick itself.
  const pickSeq = useRef(0);
  const detailSol = detailId ? (data?.solutions || []).find((solution) => solution.id === detailId) : null;
  // set true in the effect SETUP (React Strict Mode mounts→unmounts→remounts; the first cleanup sets false,
  // which would otherwise drop the select's setData on the re-mount).
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // `blank` = show the skeleton (only when the initiative genuinely changes). A manual reload after an
  // action keeps the PRIOR data on screen and swaps it in when the fresh data arrives — so Decide never
  // flashes "loading" again and again while the same initiative is open (the repeated-reload complaint).
  const fetchSolutions = useCallback((blank) => {
    let live = true;
    if (blank) setData(null);
    setErr(null);
    getSolutions(iid)
      .then((d) => { if (live && mounted.current) setData(d || {}); })
      .catch((e) => { if (live && mounted.current && blank) setErr(e.message || 'Could not load the solutions'); });
    return () => { live = false; };
  }, [iid]);
  const load = useCallback(() => fetchSolutions(false), [fetchSolutions]);

  useEffect(() => fetchSolutions(true), [iid]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Hypotheses for the Alignment panel — a best-effort side fetch (Decide still works if this fails).
  useEffect(() => {
    let live = true;
    getHypotheses(iid)
      .then((d) => { if (live && mounted.current) setHyps((d && d.hypotheses) || []); })
      .catch(() => { /* Alignment button just won't show without hypotheses */ });
    return () => { live = false; };
  }, [iid]);

  // Keep the multi-select staging set in lockstep with the server's committed selection whenever the
  // data reloads (so a refetch / another tab's change is reflected). Keyed on the committed id list.
  const committedSel = (data?.selected_ids || []).join(',');
  useEffect(() => { setPickIds(new Set((data?.selected_ids || []))); /* eslint-disable-next-line */ }, [committedSel, iid]);
  const pickSet = pickIds || new Set();
  // PERSIST ON TOGGLE — the selection is committed to the server the moment a box is ticked (select-set
  // is non-destructive, so this never wipes Act). This is what makes the selection DURABLE: it survives a
  // reload / navigating away to Act and back (fixes "the selected solution is gone"), and it means the
  // WHOLE selected set is what moves to Act (fixes "only one solution goes / one task"). Optimistic first.
  const togglePick = async (sol) => {
    const cards = data?.solutions || [];
    const next = new Set(pickSet);
    if (next.has(sol.id)) next.delete(sol.id); else next.add(sol.id);
    const ids = cards.filter((s) => next.has(s.id)).map((s) => s.id);   // card order → primary first
    setPickIds(new Set(ids));   // optimistic — the checkbox flips instantly
    const seq = (pickSeq.current += 1);
    try {
      const res = await selectSolutionSet(iid, ids);
      // LAST WRITE WINS, BY TICKET. An out-of-order response must never re-apply an older selection.
      if (!mounted.current || seq !== pickSeq.current) return;
      // adopt the server envelope so data.selected_ids matches (the sync effect then stays a no-op),
      // and onInitiativeUpdated bubbles the fresh current-solution to the shell (Overview/table).
      if (res && res.ok) {
        setData(res);
        try {
          const fresh = await getInitiative(iid);
          if (mounted.current && seq === pickSeq.current) onInitiativeUpdated?.(fresh);
        } catch { /* shell refresh is best-effort */ }
      }
    } catch { /* keep the optimistic pick; a later reload reconciles */ }
  };

  // Commit the staged selection → move the WHOLE set into Act (each solution becomes its own task
  // group). Confirms before a destructive re-plan when Act already holds committed tasks.
  const moveSelectedToAct = async () => {
    if (moveBusyId) return;
    const cards = data?.solutions || [];
    const ids = cards.filter((s) => pickSet.has(s.id)).map((s) => s.id); // card order → primary first
    if (!ids.length) return;
    const committed = (data?.selected_ids || []);
    // ADDING a solution is NON-destructive (its tasks are appended). We ONLY confirm when a solution is
    // being DESELECTED and Act already has tasks — those specific tasks are removed, the rest stay.
    const removed = committed.filter((id) => !ids.includes(id));
    if (removed.length > 0) {
      let actN = 0;
      try { const r = await listTasks(iid); actN = (r?.tasks || []).length; } catch { /* best-effort */ }
      if (actN > 0) {
        const ok = await confirmDialog(
          `You deselected ${removed.length} solution${removed.length === 1 ? '' : 's'}. Their Act tasks will be removed — the other solutions' tasks stay. Continue?`,
          { title: 'Remove deselected solutions from Act?', confirmLabel: 'Remove & continue', cancelLabel: 'Keep them' });
        if (!ok) return;
      }
    }
    setMoveBusyId('multi');
    try {
      const sel = await selectSolutionSet(iid, ids);
      if (mounted.current && sel && sel.ok) setData(sel);
      const res = await moveToAct(iid, { solution_id: ids[0] });
      if (!mounted.current) return;
      if (res && res.ok) {
        const n = res.pending_solutions || 0;
        toast(n > 0
          ? `Moved to Act — planning ${n} solution${n === 1 ? '' : 's'}${res.removed_tasks ? ` (removed ${res.removed_tasks} old task${res.removed_tasks === 1 ? '' : 's'})` : ''}.`
          : (res.removed_tasks ? `Act updated — removed ${res.removed_tasks} task${res.removed_tasks === 1 ? '' : 's'}.` : 'Act is up to date for the selected solutions.'));
        onInitiativeUpdated?.(await getInitiative(iid));
        onGoToAct && onGoToAct();
      } else toast(res?.error ? `Could not move to Act: ${res.error}` : 'Could not move to Act.');
    } catch (e) {
      if (mounted.current) toast(e.message || 'Could not move to Act.');
    } finally {
      if (mounted.current) setMoveBusyId(null);
    }
  };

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
      // SEND THE PROPOSED INTERVENTION, NOT THE CHAT/PAGE TITLE.
      // `label` is the SOURCE's name (initiatives/files.py `_clean_signal_title` — the page or chat
      // title), while `proposal_statement` is the normalized action the classifier actually
      // extracted. Sending `label` is why an accepted proposal became a task titled after the page
      // it came from ("Customers in #support keep hitting…") instead of the work to do
      // ("Gate the promo path behind a feature flag…"). files.py documents the split explicitly:
      // "The normalized intervention is deliberately separate from the chat title."
      const res = await addSolutionTask(iid, {
        solution_id: sol.id,
        signal_id: a.signal_id,
        statement: a.proposal_statement || a.label,
        detail: a.how || a.label,
      });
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
      {sols.length > 0 && !intro.has_current && pickSet.size === 0 && (
        <p className="faint" style={{ marginBottom: 16, fontSize: 'var(--t-sm)', lineHeight: 1.5 }}>
          Select the solution(s) you&apos;ll pursue — tick one or more, then Move to Act. Each selected solution becomes its own Act task group.
        </p>
      )}

      {/* MULTI-SELECT action bar — appears when the PM has ticked one or more solutions */}
      {canEdit && pickSet.size > 0 && (
        <div className="row between iv-dec-selectbar" style={{
          marginBottom: 16, padding: '10px 14px', borderRadius: 12,
          border: '1px solid var(--border)', background: 'var(--surface-2, var(--surface))',
          alignItems: 'center', position: 'sticky', top: 8, zIndex: 3 }}>
          <div style={{ fontSize: 'var(--t-sm)' }}>
            <b className="strong">{pickSet.size}</b> solution{pickSet.size === 1 ? '' : 's'} selected
            {pickSet.size > 1 && <span className="faint"> — Act will get a task group for each</span>}
          </div>
          <div className="row gap2" style={{ alignItems: 'center' }}>
            {/* Clear must PERSIST, like every tick does. It only reset local state, so the server kept
                the selection and the boxes re-checked themselves on the next load — the selection
                looked un-clearable. Same last-write-wins ticket as togglePick. */}
            <Button pill size="sm" disabled={moveBusyId === 'multi'} onClick={async () => {
              setPickIds(new Set());
              const seq = (pickSeq.current += 1);
              try {
                const res = await selectSolutionSet(iid, []);
                if (!mounted.current || seq !== pickSeq.current) return;
                if (res && res.ok) {
                  setData(res);
                  try {
                    const fresh = await getInitiative(iid);
                    if (mounted.current && seq === pickSeq.current) onInitiativeUpdated?.(fresh);
                  } catch { /* shell refresh is best-effort */ }
                }
              } catch { /* keep the optimistic clear; a later reload reconciles */ }
            }}>Clear</Button>
            <Button variant="accent" pill size="sm" iconRight="arrowR" onClick={moveSelectedToAct} disabled={moveBusyId === 'multi'}>
              {moveBusyId === 'multi' ? 'Working…' : `Move ${pickSet.size > 1 ? `${pickSet.size} ` : ''}to Act`}
            </Button>
          </div>
        </div>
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
                  canAccept={canEdit}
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
                  picked={pickSet.has(s.id)}
                  onTogglePick={canEdit ? togglePick : undefined}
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
                    picked={pickSet.has(s.id)}
                    onTogglePick={canEdit ? togglePick : undefined}
                    canAccept={canEdit} canEdit={canEdit} />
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
              <div className="hyplist">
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
