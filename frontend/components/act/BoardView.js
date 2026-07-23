// Act → Board — ported to the atmos-react reference ActBoardView. One column per STAGE of the selected
// workflow (its FLOW_COLUMNS), grouped by our task `status`. Cards match the reference kb-card exactly
// (ID · type chip · flag/block · title · labels · priority tag · est · due · move-to menu). Wired to our live
// backend: a card move calls transitionTask(id, targetStatus); tech's git-driven columns stay auto
// (locked, system-advanced) — dropping onto them is guarded like before.
import React, { useMemo, useState } from 'react';
import { toast } from '@/lib/notify';
import {
  FLOW_META, PRIORITY_META, PHASE_META, PHASE_ORDER, priToTag, isClosed, childrenOf,
  wfColumns, wfLabel, wfPhaseOf, wfIsLegal, wfNext, wfAutoStates, wfInitial, taskWorkflow, ActAvatar, fmtDate, cardDesc,
} from './util';
import { Icon, useMenu } from '@/components/atmos-ui';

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

// live gate badge on a Verifying tech card — reflects the Sentry gate state (poller/scan writes it back).
function GateBadge({ t }) {
  if (t.status !== 'verifying' || t.flow !== 'tech') return null;
  const sen = (t.gate || {}).sentry || {};
  const review = (sen.candidates || []).filter((c) => c.tier === 'medium').length;
  let color = 'var(--accent)'; let text = 'Verifying';
  if (sen.state === 'fired') { color = 'var(--danger)'; text = 'Regression'; }
  else if (review) { color = 'var(--warn)'; text = `${review} to review`; }
  else if (sen.state === 'clean') { color = 'var(--success)'; text = 'Verified'; }
  return (
    <span className="spill" title="Sentry verifying gate">
      <span className="spill__dot" style={{ background: color }} />{text}
    </span>
  );
}

const isBug = (t) => t.kind === 'subbug';
const isBlocked = (t) => (t.blocked_by || []).length > 0
  || (t.cross_flags || []).includes('blocked') || (t.cross_flags || []).includes('blocked_in_progress');
// due date — the scheduled end (or the done day), same source the My Tasks board card shows.
const dueOf = (t) => fmtDate((t.sched && t.sched.ends_at) || t.done_day || '');

// board sort — by phase, then priority, then id (reference compareTickets).
const PRI_RANK = { critical: 0, high: 1, medium: 2, low: 3 };

// column header icon per universal phase (mirrors the My Tasks / Initiatives kanban icon chips).
const PHASE_ICON = { todo: 'clock', progress: 'spark', review: 'search', done: 'check' };

export default function BoardView({ tasks, allTasks, workflow, wfBy, workflows, onOpen, onTransition }) {
  const [drag, setDrag] = useState(null);
  const [overCol, setOverCol] = useState(null);    // column being drag-hovered → drop affordance
  const openMenu = useMenu();                       // card "move to…" menu (portaled, zoom-correct)
  const tree = allTasks || tasks;
  const wf = workflow || null;
  const cols = useMemo(() => wfColumns(wf), [wf]);         // ordered state ids = the columns
  const auto = useMemo(() => wfAutoStates(wf), [wf]);      // git-advanced (locked) columns
  const initial = wfInitial(wf);

  // tasks that belong to THIS workflow's board (explicit workflow_id, else flow→tag match).
  const inType = useMemo(
    () => tasks.filter((t) => !t.parent_id && wf && (taskWorkflow(t, wfBy, workflows) || {}).id === wf.id),
    [tasks, wf, wfBy, workflows],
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
  const byCol = useMemo(() => {
    const m = {}; cols.forEach((c) => { m[c] = []; });
    inType.forEach((t) => {
      const canceled = (t.cross_flags || []).includes('canceled');
      const k = canceled ? null : (m[t.status] ? t.status : colForUnknown(t.status));
      if (k && m[k]) m[k].push(t);
    });
    Object.keys(m).forEach((k) => m[k].sort(cmp));
    return m;
  }, [inType, cols, initial]);   // eslint-disable-line

  const move = (id, to) => {
    const t = tree.find((x) => x.id === id); if (!t || t.status === to) return;
    // A card can be hand-moved between MANUAL columns. The git-driven columns (In Review / Merged /
    // Verifying on the Engineering board) stay locked — the two guards below reject a drop INTO a git-auto
    // column and any move the workflow doesn't allow, so the git → PR → merge → Verifying engine still owns
    // those transitions while To Do / In Progress / Done are freely draggable.
    if (auto.has(to)) { toast(`“${wfLabel(wf, to)}” advances automatically from git.`); return; }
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

  // the card's "move to…" menu — the legal onward states of THIS task on the current workflow.
  const openMoveMenu = (el, t) => {
    const targets = wfNext(wf, t.status).filter((to) => !auto.has(to));
    openMenu(el, targets.length
      ? targets.map((to) => ({ label: wfLabel(wf, to), dot: PHASE_META[wfPhaseOf(wf, to)].color, onClick: () => move(t.id, to) }))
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
                    <ActBoardCard key={t.id} t={t} tree={tree} onOpen={onOpen}
                      draggable={!auto.has(t.status)}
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

export function ActBoardCard({ t, tree, onOpen, draggable, dragging, onDragStart, onDragEnd, onMoveMenu }) {
  const bug = isBug(t);
  const openBugs = childrenOf(t.id, tree).filter((k) => k.kind === 'subbug' && !isClosed(k)).length;
  const due = dueOf(t);
  const desc = cardDesc(t);
  return (
    <div className={`kcard act-card ${dragging ? 'is-drag' : ''}`} data-card={t.id} draggable={draggable}
      onDragStart={(e) => { try { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; } catch { /* ignore */ } onDragStart && onDragStart(); }}
      onDragEnd={onDragEnd}
      onClick={(e) => { if (e.target.closest('button')) return; onOpen(t); }} role="button" tabIndex={0}>
      {/* TOP — identity on the left, the status-change control pinned to the upper-right corner. */}
      <div className="act-card__top">
        <span className="act-card__id">{t.human_id || t.task_ref || t.id}</span>
        <ActTypeChip flow={t.flow} bug={bug} sub={t.kind === 'subtask'} />
        {bug && <span className="kb-flag" title="Bug"><Icon name="flag" size={10} /></span>}
        {isBlocked(t) && <span className="kb-block" title="Blocked"><Icon name="link" size={10} /></span>}
        <span className="grow" />
        <button className="act-card__move" title="Change status — move to…"
          onClick={(e) => { e.stopPropagation(); onMoveMenu(e.currentTarget); }}>
          <Icon name="move" size={12} />
        </button>
      </div>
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
        {openBugs > 0 && <span className="lbl"><Icon name="flag" size={10} /> {openBugs}</span>}
        <GateBadge t={t} />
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
