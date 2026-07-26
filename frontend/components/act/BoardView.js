// Act → Board — ported to the atmos-react reference ActBoardView. One column per STAGE of the selected
// workflow (its FLOW_COLUMNS), grouped by our task `status`. Cards match the reference kb-card exactly
// (ID · type chip · flag/block · title · labels · priority tag · est · due · move-to menu). Wired to our live
// backend: a card move calls transitionTask(id, targetStatus); tech's git-driven columns stay auto
// (locked, system-advanced) — dropping onto them is guarded like before.
import React, { useMemo, useState } from 'react';
import { toast } from '@/lib/notify';
import {
  FLOW_META, PRIORITY_META, PHASE_META, PHASE_ORDER, priToTag, isClosed, childrenOf,
  wfColumns, wfLabel, wfPhaseOf, wfIsLegal, wfNext, wfAutoStates, wfInitial, wfDoneStates,
  taskWorkflow, ActAvatar, fmtDate, cardDesc,
} from './util';
import { Icon, useMenu } from '@/components/atmos-ui';
import './board.css';

// ---- Act atoms (reference ActTypeChip / ActPrioTag) — the exact act.css classes -----------------
function ActTypeChip({ flow, bug, sub }) {
  const meta = bug ? { short: 'Bug', color: '#c0432f' }
    : sub ? { short: 'Subtask', color: 'var(--accent)' }
      : (FLOW_META[flow] || FLOW_META.tech);
  return <span className="tchip" style={{ '--tc': meta.color }}>{meta.short}</span>;
}
function ActPrioTag({ priority }) {
  const pr = PRIORITY_META[priority] || PRIORITY_META.medium;
  return (
    <span className="prio" title={`Priority · ${pr.label}`}>
      <span className="prio__dot" style={{ background: pr.color }} />{priToTag(priority)}
    </span>
  );
}
const ActLabels = ({ labels }) => (labels && labels.length
  ? labels.map((l) => <span key={l} className="lbl">{l}</span>) : null);

/* The card's CURRENT STATUS, as text — the workflow state's own label (so a custom workflow shows
   ITS state name, never a hardcoded ladder), colored by that state's universal phase.
   The Sentry verifying gate REPLACES the plain "Verifying" text with what the gate actually found
   (Regression / N to review / Verified) instead of sitting beside it as a second, competing badge —
   the gate IS the status of a card in that state. */
function cardStatus(wf, t) {
  const label = wfLabel(wf, t.status);
  const ph = PHASE_META[wfPhaseOf(wf, t.status)] || PHASE_META.todo;
  const base = { text: label, color: ph.color, title: `Status · ${label}` };
  if (t.status !== 'verifying' || t.flow !== 'tech') return base;
  const sen = (t.gate || {}).sentry || {};
  const review = (sen.candidates || []).filter((c) => c.tier === 'medium').length;
  if (sen.state === 'fired') return { text: 'Regression', color: 'var(--danger)', title: 'Verifying gate · Sentry attributed a regression to this task' };
  if (review) return { text: `${review} to review`, color: 'var(--warn)', title: `Verifying gate · ${review} Sentry candidate${review > 1 ? 's' : ''} to review` };
  if (sen.state === 'clean') return { text: 'Verified', color: 'var(--success)', title: 'Verifying gate · clean' };
  return { ...base, title: `Status · ${label} — soaking on the Sentry gate` };
}

const isBug = (t) => t.kind === 'subbug';
const isBlocked = (t) => (t.blocked_by || []).length > 0
  || (t.cross_flags || []).includes('blocked') || (t.cross_flags || []).includes('blocked_in_progress');
// due date — the ticket's OWN due date first (an explicit human commitment beats a computed one,
// and requirement 8 asks for the field edited in the rail to show up on the card), then the
// scheduled end, then the day it was completed.
const dueOf = (t) => fmtDate(t.due || (t.sched && t.sched.ends_at) || t.done_day || '');

// board sort — by phase, then priority, then id (reference compareTickets).
const PRI_RANK = { critical: 0, high: 1, medium: 2, low: 3 };

// column header icon per universal phase (mirrors the My Tasks / Initiatives kanban icon chips).
const PHASE_ICON = { todo: 'clock', progress: 'spark', review: 'search', done: 'check' };

/* `scopeOf`/`boardKey` make the board's SCOPE injectable so a cross-initiative board (My tasks) can
   reuse this component verbatim. Act passes neither, and the defaults reproduce its own rule exactly
   — scope by the task's resolved workflow id, board key = the selected workflow's id. */
export default function BoardView({
  tasks, allTasks, workflow, wfBy, workflows, canEdit = true, onOpen, onTransition,
  scopeOf = null, boardKey = null,
}) {
  const [drag, setDrag] = useState(null);
  const [overCol, setOverCol] = useState(null);    // column being drag-hovered → drop affordance
  const openMenu = useMenu();                       // card "move to…" menu (portaled, zoom-correct)
  const tree = allTasks || tasks;
  const wf = workflow || null;
  const cols = useMemo(() => wfColumns(wf), [wf]);         // ordered state ids = the columns
  const auto = useMemo(() => wfAutoStates(wf), [wf]);      // git-advanced (locked) columns
  const doneCols = useMemo(() => wfDoneStates(wf), [wf]);  // the workflow's terminal (Done) states
  const initial = wfInitial(wf);

  // tasks that belong to THIS workflow's board (explicit workflow_id, else flow→tag match).
  // A CHILD follows its PARENT's board: a sub-task/bug belongs next to the work it hangs off,
  // whatever flow tag it happens to carry (an auto-filed bug is always flow=tech). Parent lookup
  // uses the FULL tree, so a child still lands correctly when its parent is filtered out.
  const boardWf = (t) => {
    const p = t.parent_id ? tree.find((x) => x.id === t.parent_id) : null;
    return taskWorkflow(p || t, wfBy, workflows);
  };
  const scopeKey = boardKey != null ? boardKey : (wf && wf.id);
  const scope = scopeOf || ((t) => (boardWf(t) || {}).id);
  const inType = useMemo(
    () => tasks.filter((t) => scopeKey != null && scope(t) === scopeKey),
    [tasks, tree, wf, wfBy, workflows, scopeKey, scopeOf],   // eslint-disable-line react-hooks/exhaustive-deps
  );

  const cmp = (a, b) => (
    PHASE_ORDER.indexOf(wfPhaseOf(wf, a.status)) - PHASE_ORDER.indexOf(wfPhaseOf(wf, b.status))
    || (PRI_RANK[a.priority] ?? 2) - (PRI_RANK[b.priority] ?? 2)
    || ((a.human_id || a.id) > (b.human_id || b.id) ? 1 : -1)
  );
  // a status that isn't one of THIS workflow's columns (a just-swapped task the backend heal hasn't
  // rewritten yet) drops into the first column of its PHASE band — preserving To Do/Active/Done rather
  // than always snapping to the start.
  const colForUnknown = (status) => {
    const ph = wfPhaseOf(wf, status);
    return cols.find((c) => wfPhaseOf(wf, c) === ph) || initial;
  };
  /* Keep a child card DIRECTLY under its parent when both sit in the same column (real nesting where
     the statuses allow it); a child whose parent is elsewhere stays in its own column and carries the
     parent line instead. Stable — it only re-orders, never drops. */
  const nest = (list) => {
    const here = new Set(list.map((t) => t.id));
    const kids = {};
    list.forEach((t) => { if (t.parent_id && here.has(t.parent_id)) (kids[t.parent_id] = kids[t.parent_id] || []).push(t); });
    // walk the whole subtree, not just one generation: a bug filed under a sub-task is two levels
    // down, and emitting only direct children DROPPED it from the board and from the column count.
    const out = [];
    const emit = (t, depth) => {
      out.push(t);
      if (depth > 6) return;                              // cycle guard on self-referential data
      (kids[t.id] || []).forEach((k) => emit(k, depth + 1));
    };
    list.forEach((t) => { if (!(t.parent_id && here.has(t.parent_id))) emit(t, 0); });
    return out;
  };
  const byCol = useMemo(() => {
    const m = {}; cols.forEach((c) => { m[c] = []; });
    inType.forEach((t) => {
      const canceled = (t.cross_flags || []).includes('canceled');
      const k = canceled ? null : (m[t.status] ? t.status : colForUnknown(t.status));
      if (k && m[k]) m[k].push(t);
    });
    Object.keys(m).forEach((k) => { m[k] = nest(m[k].sort(cmp)); });
    return m;
  }, [inType, cols, initial]);   // eslint-disable-line

  const move = (id, to) => {
    const t = tree.find((x) => x.id === id); if (!t || t.status === to) return;
    // A card can be hand-moved between MANUAL columns. The git-driven columns (In Review / Merged /
    // Verifying on the Engineering board) stay locked — the two guards below reject a drop INTO a git-auto
    // column and any move the workflow doesn't allow, so the git → PR → merge → Verifying engine still owns
    // those transitions while To Do / In Progress / Done are freely draggable.
    if (auto.has(to)) { toast(`“${wfLabel(wf, to)}” advances automatically from git.`); return; }
    // MOVING TO DONE IS ALWAYS HONOURED, DIRECTLY — no confirm, no rejection. Dropping a card on the
    // Done column is an explicit statement that the work is finished; the branch/merge/verify ceremony
    // is the AUTOMATED path, not a gate on the person telling the board. `force` skips the legality
    // check server-side (act/engine.transition); its real guards — an open child bug, cancelation —
    // still apply and still surface as a toast.
    if (doneCols.has(to)) { onTransition(id, to, true); return; }
    if (auto.has(t.status) && to !== 'canceled' && !wfIsLegal(wf, t.status, to)) {
      toast('This column advances from git — move only along an allowed path.'); return;
    }
    if (to !== 'canceled' && !wfIsLegal(wf, t.status, to)) {
      toast(`Not an allowed move on ${wf?.name || 'this workflow'}.`); return;
    }
    onTransition(id, to);
  };
  const endDrag = () => { setDrag(null); setOverCol(null); };
  const drop = (to) => { const t = drag; endDrag(); if (!t) return; move(t.id, to); };

  // the card's "move to…" menu — the legal onward states of THIS task on the current workflow, PLUS
  // the workflow's Done state even when it isn't one arrow away (same rule as the drop above: closing
  // a task is always one direct tap, never a ceremony to argue with).
  const openMoveMenu = (el, t) => {
    const legal = wfNext(wf, t.status).filter((to) => !auto.has(to));
    const skip = [...doneCols].filter((d) => d !== t.status && !legal.includes(d));
    const targets = [...legal, ...skip];
    const item = (to) => ({
      label: wfLabel(wf, to),
      dot: (PHASE_META[wfPhaseOf(wf, to)] || PHASE_META.todo).color,
      sub: legal.includes(to) ? undefined : 'skip ahead',
      onClick: () => move(t.id, to),
    });
    openMenu(el, targets.length
      ? targets.map(item)
      : [{ label: 'No available moves', sub: 'This state has no outgoing arrow' }]);
  };

  if (!tasks.length) return <ActEmpty />;
  if (!wf || !cols.length) {
    return (
      <div className="actx-empty" style={{ flex: 1 }}>
        <div className="actx-empty__i"><Icon name="grid" size={22} /></div>
        <h3>No workflow selected</h3>
        <p className="muted">Pick a workflow above to see its board.</p>
      </div>
    );
  }

  if (inType.length === 0) {
    const manual = (wf.type || '') === 'custom';   // a custom-tag board — AI never populates it
    return (
      <div className="actx-empty" style={{ flex: 1 }}>
        <div className="actx-empty__i"><Icon name="grid" size={22} /></div>
        <h3>No tickets on {wf.name}</h3>
        <p className="muted">
          {manual
            ? 'This is a manual board — the AI won’t add tasks here. Use “New task” to add them yourself.'
            : 'Switch the workflow above, or create a task on this workflow.'}
        </p>
      </div>
    );
  }

  return (
    <>
      <div className={`kanban act-kanban${drag ? ' is-dragging' : ''}`}>
        {cols.map((c) => {
          const ph = wfPhaseOf(wf, c);
          const items = byCol[c] || [];
          const label = wfLabel(wf, c);
          return (
            <div key={c} className={`kcol act-kcol ${overCol === c ? 'is-over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); if (drag && overCol !== c) setOverCol(c); }}
              onDragLeave={(e) => { if (overCol === c && !e.currentTarget.contains(e.relatedTarget)) setOverCol(null); }}
              onDrop={() => drop(c)}>
              <div className="kcol__head">
                <span className="kcol__ico" style={{ color: PHASE_META[ph].color }}>
                  <Icon name={PHASE_ICON[ph]} size={14} />
                </span>
                <span className="kcol__name" title={label}>{label}</span>
                <span className="kcol__n">{items.length}</span>
              </div>
              <div className="act-kcol__body">
                {items.length
                  ? items.map((t) => (
                    <ActBoardCard key={t.id} t={t} tree={tree} wf={wf} onOpen={onOpen} canEdit={canEdit}
                      draggable={canEdit && !auto.has(t.status)}
                      dragging={!!drag && drag.id === t.id}
                      onDragStart={() => setDrag(t)}
                      onDragEnd={endDrag}
                      onMoveMenu={(el) => openMoveMenu(el, t)} />
                  ))
                  : <div className="act-kcol__empty faint">None</div>}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function ActBoardCard({ t, tree, wf = null, canEdit = true, onOpen, draggable, dragging, onDragStart, onDragEnd, onMoveMenu }) {
  const bug = isBug(t);
  const openBugs = childrenOf(t.id, tree).filter((k) => k.kind === 'subbug' && !isClosed(k)).length;
  const due = dueOf(t);
  const desc = cardDesc(t);
  const st = cardStatus(wf, t);
  const parent = t.parent_id ? (tree || []).find((x) => x.id === t.parent_id) : null;
  return (
    <div className={`kcard act-card ${t.parent_id ? 'act-card--child ' : ''}${dragging ? 'is-drag' : ''}`} data-card={t.id} draggable={draggable}
      onDragStart={(e) => { try { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; } catch { /* ignore */ } onDragStart && onDragStart(); }}
      onDragEnd={onDragEnd}
      onClick={(e) => { if (e.target.closest('button')) return; onOpen(t); }} role="button" tabIndex={0}>
      {/* TOP — identity + the bug/blocked flags on the left (both keep their tooltip), the card's
          CURRENT STATUS as readable text in the upper-right corner. The pill is still the
          change-status trigger the move icon used to be. */}
      <div className="act-card__top">
        <span className="act-card__id">{t.human_id || t.task_ref || t.id}</span>
        <ActTypeChip flow={t.flow} bug={bug} sub={t.kind === 'subtask'} />
        {bug && <span className="kb-flag" title="Bug"><Icon name="flag" size={10} /></span>}
        {isBlocked(t) && <span className="kb-block" title="Blocked"><Icon name="link" size={10} /></span>}
        <span className="grow" />
        <button className="act-card__status" style={{ '--sc': st.color }} disabled={!canEdit}
          title={canEdit ? `${st.title} — change status` : st.title}
          onClick={(e) => { e.stopPropagation(); if (canEdit) onMoveMenu(e.currentTarget); }}>
          <span className="act-card__status-dot" />
          <span className="act-card__status-t">{st.text}</span>
          {canEdit && <Icon name="chevDown" size={10} />}
        </button>
      </div>
      {/* a CHILD names the ticket it hangs off (and jumps to it) — otherwise a sub-task/bug reads as
          an anonymous duplicate of its parent when the board shows both. */}
      {parent && (
        <button type="button" className="act-card__parent" title={`Sub-item of ${parent.title}`}
          onClick={(e) => { e.stopPropagation(); onOpen && onOpen(parent); }}>
          <Icon name="subtask" size={10} />
          <span className="act-card__parent-id">{parent.human_id || parent.task_ref || parent.id}</span>
          <span className="act-card__parent-t">{parent.title}</span>
        </button>
      )}
      <div className={`act-card__t ${isClosed(t) ? 'lst-title--done' : ''}`}>{t.title}</div>
      {/* the DEFINITION — the task's description, clamped to two quiet lines. The style is
          INLINE, atomic with the markup: a dev tab can hold a stale global-CSS chunk while
          running fresh JS, which rendered this line in dark body ink — inline can't be stripped. */}
      {desc && (
        <div className="kcard__desc" style={{
          fontSize: 11, color: 'var(--text-3)', lineHeight: 1.45,
          display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
        }}>{desc}</div>
      )}
      {(t.labels || []).length > 0 && <div className="act-card__labels"><ActLabels labels={t.labels} /></div>}
      {/* FOOT — metadata on the left, the assignee's avatar in the bottom-right corner. */}
      <div className="act-card__foot">
        <ActPrioTag priority={t.priority} />
        {t.dev_hours ? <span className="act-card__est"><Icon name="clock" size={10} />{t.dev_hours}h</span> : null}
        {due ? <span className="act-card__due" title={`Due · ${due}`}>{due}</span> : null}
        {openBugs > 0 && <span className="lbl" title={`${openBugs} open bug${openBugs > 1 ? 's' : ''}`}><Icon name="flag" size={10} /> {openBugs}</span>}
        <span className="grow" />
        {t.assignee && t.assignee.id
          ? (
            <span className="act-card__who" title={`Assigned to ${t.assignee.name || t.assignee.email || 'someone'}`}>
              <ActAvatar person={t.assignee} size={22} />
            </span>
          )
          : <span className="act-card__who act-card__who--none" title="Unassigned"><Icon name="team" size={12} /></span>}
      </div>
    </div>
  );
}

export function ActEmpty() {
  return (
    <div className="actx-empty">
      <div className="actx-empty__i"><Icon name="search" size={22} /></div>
      <h3>Nothing here</h3>
      <p className="muted">No tasks match — adjust filters or clear the search.</p>
    </div>
  );
}
