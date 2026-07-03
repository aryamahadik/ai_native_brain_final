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
