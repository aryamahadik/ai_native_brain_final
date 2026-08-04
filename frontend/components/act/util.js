import React from 'react';
import { Avatar as RealAvatar } from '@/lib/avatars';

export const FLOW_COLUMNS = {
  tech: ['todo', 'in_progress', 'in_review', 'merged', 'verifying', 'done'],
  nontech: ['todo', 'in_progress', 'done'],
  design: ['todo', 'in_progress', 'in_review', 'approved', 'done'],
};

// FLOW_META — the workflow display atoms (reference lib/data/tasks TYPE). `short` drives the .tchip,
// `columns` are the board's stage columns (its FLOW_COLUMNS), reused by the board + the workflow menu.
export const FLOW_META = {
  tech: { label: 'Engineering', short: 'Tech', color: '#3b6ea5', columns: FLOW_COLUMNS.tech },
  design: { label: 'Design', short: 'Design', color: '#7c5cc4', columns: FLOW_COLUMNS.design },
  nontech: { label: 'Non-tech', short: 'Non-tech', color: '#2f8e7a', columns: FLOW_COLUMNS.nontech },
};

// columns that advance automatically off incoming git/Sentry signals (read-only on the board)
export const AUTO_COLUMNS = { tech: new Set(['in_progress', 'in_review', 'merged']) };

export const STATUS_LABEL = {
  todo: 'To Do', in_progress: 'In Progress', in_review: 'In Review',
  merged: 'Merged', verifying: 'Verifying', approved: 'Approved', done: 'Done',
};

export const PRIORITY_META = {
  critical: { label: 'Urgent', color: 'var(--danger)' },
  high: { label: 'High', color: 'var(--warn)' },
  medium: { label: 'Medium', color: '#3b6ea5' },
  low: { label: 'Low', color: 'var(--text-3)' },
};

// our priority strings ↔ the reference's P1..P4 tags (critical→P1 … low→P4).
export const PRI_TAG = { critical: 'P1', high: 'P2', medium: 'P3', low: 'P4' };
export const TAG_PRI = { P1: 'critical', P2: 'high', P3: 'medium', P4: 'low' };
export const priToTag = (p) => PRI_TAG[p] || 'P3';

// TYPE_ICON — a DISTINCT glyph per task category (Engineering/Design/Non-tech/Bug), used as the
// `icon:` field on Select/Menu items in place of a colored dot. `bug` has no FLOW_META entry (a bug
// is always filed under an existing task), so its icon lives here alongside the three real flows.
export const TYPE_ICON = { tech: 'bolt', design: 'grid', nontech: 'card', bug: 'flag' };

// universal PHASE (the reference's board grouping colors + list groups). A stage/status maps to a phase.
export const PHASE_META = {
  todo: { key: 'todo', label: 'To Do', color: '#9a948c' },
  progress: { key: 'progress', label: 'In Progress', color: 'var(--accent)' },
  review: { key: 'review', label: 'In Review', color: 'var(--info)' },
  done: { key: 'done', label: 'Done', color: 'var(--success)' },
};
export const PHASE_ORDER = ['todo', 'progress', 'review', 'done'];
// our status strings → a universal phase (drives column dot colors + list grouping).
const STATUS_PHASE = {
  todo: 'todo', in_progress: 'progress', in_review: 'review',
  merged: 'progress', verifying: 'review', approved: 'review', done: 'done',
};
export const PHASE_OF = (status) => STATUS_PHASE[status] || 'todo';

// the Gantt color-state machine → swatch + label + pattern (pattern differentiates the three reds for a11y)
export const COLOR_META = {
  neutral: { c: 'var(--ink-4)', label: 'On plan', pat: 'solid' },
  green: { c: '#2f9e6b', label: 'Early', pat: 'solid' },
  red: { c: '#c0492b', label: 'Overrun / regression', pat: 'solid' },
  blue: { c: '#1863dc', label: 'Slipped start', pat: 'solid' },
  red_blocked: { c: '#c0492b', label: 'Blocked', pat: 'hatch' },
  red_contention: { c: '#c0492b', label: 'Contention', pat: 'dots' },
  orange: { c: '#d98a2b', label: 'OOO / weekend', pat: 'solid' },
  split: { c: '#c0492b', label: 'Blocked + contention', pat: 'split' },
};

export function ActAvatar({ person, size = 22 }) {
  const p = person || {};
  return <RealAvatar id={p.avatar} seed={p.name || p.email || '?'} size={size} rounded
    title={p.name}  />;
}

export function fmtDate(s) {
  if (!s) return '';
  const d = new Date(s.length <= 10 ? `${s}T00:00:00` : s);
  if (isNaN(d)) return s;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function fmtDateTime(s) {
  if (!s) return '';
  const d = new Date(s.length <= 10 ? `${s}T00:00:00` : s);
  if (isNaN(d)) return s;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function isClosed(t) {
  return t.status === 'done' || (t.cross_flags || []).includes('canceled');
}

// build the parent→children tree from a flat task list
export function buildTree(tasks) {
  const byParent = {};
  tasks.forEach((t) => { (byParent[t.parent_id || ''] = byParent[t.parent_id || ''] || []).push(t); });
  return byParent;
}

export function childrenOf(tid, tasks) {
  return tasks.filter((t) => t.parent_id === tid);
}

// ═══════════════════════════════════════════════════════════════════════════════════
// WORKFLOW-DRIVEN board model. The Act board/table/list columns + legal moves + phase
// colors now derive from the initiative's governing WORKFLOW (cockpit.workflows), NOT the
// hardcoded FLOW_META above (which remains only the type-chip color + a fallback). A workflow
// = { id, name, type, tag, official, active, initial, stages:[{id,name,cat,role,x,y}],
// transitions:[{src,dst}] }. The three built-in flows arrive in this exact shape too.
// ═══════════════════════════════════════════════════════════════════════════════════

// role/cat → universal phase (drives column dot colors + list grouping). verifying reads as
// "review" (info blue) to preserve the existing look.
const ROLE_PHASE = { start: 'todo', active: 'progress', review: 'review', merged: 'progress', verifying: 'review', done: 'done' };
export const catToPhase = (cat) => (cat === 'todo' ? 'todo' : cat === 'done' ? 'done' : 'progress');

export function wfStateMap(wf) {
  const m = {};
  (wf?.stages || []).forEach((s) => { m[s.id] = s; });
  return m;
}

export function wfInitial(wf) {
  return wf?.initial || (wf?.stages && wf.stages[0] && wf.stages[0].id) || 'todo';
}

// columns in a sensible left→right order: primary = category band (To Do → Active → Done), secondary =
// authored order within the band. This is ROBUST to back-arrows (in_progress→todo, done→verifying, …),
// which a longest-path rank would let inflate the early nodes and flip the board (To Do ends up on the
// right). The initial state is forced first so a workflow whose start isn't a "todo"-cat still leads.
const CAT_ORDER = { todo: 0, active: 1, done: 2 };
export function wfColumns(wf) {
  const stages = wf?.stages || [];
  if (!stages.length) return [];
  const initial = wfInitial(wf);
  return stages
    .map((s, i) => ({ id: s.id, c: CAT_ORDER[s.cat] ?? 1, i, init: s.id === initial ? 0 : 1 }))
    .sort((a, b) => a.init - b.init || a.c - b.c || a.i - b.i)
    .map((o) => o.id);
}

export const wfNext = (wf, from) => (wf?.transitions || []).filter((e) => e.src === from).map((e) => e.dst);
export const wfIsLegal = (wf, frm, to) => (wf?.transitions || []).some((e) => e.src === frm && e.dst === to);
export const wfLabel = (wf, sid) => { const s = wfStateMap(wf)[sid]; return s ? s.name : (STATUS_LABEL[sid] || sid); };
export const wfPhaseOf = (wf, sid) => {
  const s = wfStateMap(wf)[sid];
  if (!s) return PHASE_OF(sid);
  return (s.role && ROLE_PHASE[s.role]) || catToPhase(s.cat);
};
export function wfDoneStates(wf) {
  return new Set((wf?.stages || []).filter((s) => s.role === 'done' || s.cat === 'done').map((s) => s.id));
}
export const wfHasState = (wf, sid) => !!wfStateMap(wf)[sid];

// a column that advances automatically from git/Sentry (locked on the board). ONLY the tech (Engineering)
// workflow has a git→PR→merge→Verifying engine, so only its role-tagged states are auto. Design/Bug/etc.
// are fully manual — their review/approved states are ordinary draggable columns.
const AUTO_ROLES = new Set(['review', 'merged', 'verifying']);
export function wfAutoStates(wf) {
  if (wf?.type !== 'tech') return new Set();
  return new Set((wf?.stages || []).filter((s) => AUTO_ROLES.has(s.role)).map((s) => s.id));
}

/* ── MOVING A TASK — ONE rule set, shared by every surface that offers the move ──────────────────
   These two lived inside BoardView, so the board was the only place a stage could be changed and
   the list views were read-only. Lifting them here is what lets a list row offer exactly the moves
   the board offers, on the same evidence, instead of a second implementation that drifts — the same
   reason My tasks reuses BoardView itself rather than re-drawing a wall.

   NOTE both take the workflow as an argument. The board has ONE selected workflow; a list is a
   cross-workflow surface, so each row must resolve its own via `taskWorkflow(t, …)`. */

/** The states a person may send `status` to: the legal onward arrows (minus the git-driven ones),
 *  then any Done state that is not already one arrow away. `skip` marks that second group, which
 *  the caller labels — closing a task is always one tap, never a ceremony to argue with. */
export function wfMoveTargets(wf, status) {
  const auto = wfAutoStates(wf);
  const legal = wfNext(wf, status).filter((to) => !auto.has(to));
  const skip = [...wfDoneStates(wf)].filter((d) => d !== status && !legal.includes(d));
  return [...legal, ...skip].map((to) => ({ to, skip: !legal.includes(to) }));
}

/** May `from → to` happen, and does it need the server's `force`?
 *  `{ ok:false }` with no reason is a silent no-op (same state); a reason is worth a toast. */
export function wfMoveCheck(wf, from, to) {
  if (!to || from === to) return { ok: false, force: false, reason: '' };
  const auto = wfAutoStates(wf);
  // The git → PR → merge → Verifying engine owns these columns; a person does not hand-move into one.
  if (auto.has(to)) return { ok: false, force: false, reason: `“${wfLabel(wf, to)}” advances automatically from git.` };
  /* MOVING TO DONE IS ALWAYS HONOURED, DIRECTLY. Saying a task is finished is a statement, not a
     request; `force` skips the server's legality check, while its real guards (an open child bug,
     cancelation) still apply and still come back as a refusal. */
  if (wfDoneStates(wf).has(to)) return { ok: true, force: true, reason: '' };
  if (to !== 'canceled' && !wfIsLegal(wf, from, to)) {
    return {
      ok: false,
      force: false,
      reason: auto.has(from)
        ? 'This column advances from git — move only along an allowed path.'
        : `Not an allowed move on ${wf?.name || 'this workflow'}.`,
    };
  }
  return { ok: true, force: false, reason: '' };
}

/** The "move to…" menu for a task, in the `useMenu` item shape. Every surface that can change a
 *  stage builds its menu from here, so the board card and a list row always offer the same options
 *  in the same order with the same labels. */
export function wfMoveMenuItems(wf, status, onPick) {
  const targets = wfMoveTargets(wf, status);
  if (!targets.length) return [{ label: 'No available moves', sub: 'This state has no outgoing arrow' }];
  return targets.map(({ to, skip }) => ({
    label: wfLabel(wf, to),
    dot: (PHASE_META[wfPhaseOf(wf, to)] || PHASE_META.todo).color,
    sub: skip ? 'skip ahead' : undefined,
    onClick: () => onPick(to),
  }));
}

/* The card DESCRIPTION snippet — the task's definition, shown clamped on board cards.
   Strips the machine-appended code-analysis section (implementation evidence, not task
   prose) and flattens markdown syntax so the snippet reads as plain text. */
export function cardDesc(t) {
  let d = String(t?.description || '');
  if (!d) return '';
  d = d.replace(/<!-- atmos:code-analysis:start -->[\s\S]*?(?:<!-- atmos:code-analysis:end -->|$)/g, '');
  d = d
    .replace(/```[\s\S]*?```/g, ' ')          // fenced code blocks
    .replace(/^#{1,6}\s+/gm, '')               // headings
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')  // links → text
    .replace(/[*_`>~]/g, '')                   // inline markdown
    .replace(/\s+/g, ' ')
    .trim();
  return d;
}

// build an id→workflow map + per-task resolvers (used across the cockpit KPIs + views).
export function wfById(workflows) {
  const m = {};
  (workflows || []).forEach((w) => { m[w.id] = w; });
  return m;
}
export function taskWorkflow(t, byId, workflows) {
  if (t.workflow_id && byId[t.workflow_id]) return byId[t.workflow_id];
  const flow = t.flow || 'tech';
  return (workflows || []).find((w) => (w.type || '') === flow) || (workflows || [])[0] || null;
}
export function phaseOfTask(t, byId, workflows) {
  const w = taskWorkflow(t, byId, workflows);
  return w ? wfPhaseOf(w, t.status) : PHASE_OF(t.status);
}
export function isTaskClosed(t, byId, workflows) {
  if ((t.cross_flags || []).includes('canceled')) return true;
  const w = taskWorkflow(t, byId, workflows);
  return w ? wfDoneStates(w).has(t.status) : isClosed(t);
}
