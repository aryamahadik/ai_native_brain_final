// Shared Act constants + helpers (flow/status/color meta, date fmt, avatar). Token-bound — no hardcoded
// theme colors except the categorical state hues (reused from the initiative palette for consistency).
import React from 'react';
import { Avatar as RealAvatar } from '@/lib/avatars';

export const FLOW_META = {
  tech: { label: 'Tech', color: 'var(--accent)' },
  nontech: { label: 'Non-tech', color: '#7a5bd8' },
  design: { label: 'Design', color: '#0e8a9b' },
};

export const FLOW_COLUMNS = {
  tech: ['todo', 'in_progress', 'in_review', 'merged', 'verifying', 'done'],
  nontech: ['todo', 'in_progress', 'done'],
  design: ['todo', 'in_progress', 'in_review', 'approved', 'done'],
};

// columns that advance automatically off incoming git/Sentry signals (read-only on the board)
export const AUTO_COLUMNS = { tech: new Set(['in_progress', 'in_review', 'merged']) };

export const STATUS_LABEL = {
  todo: 'To Do', in_progress: 'In Progress', in_review: 'In Review',
  merged: 'Merged', verifying: 'Verifying', approved: 'Approved', done: 'Done',
};

export const PRIORITY_META = {
  critical: { label: 'Critical', color: '#b30000' },
  high: { label: 'High', color: '#c0492b' },
  medium: { label: 'Medium', color: '#b5781d' },
  low: { label: 'Low', color: '#6b7280' },
};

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
    title={p.name} style={{ borderRadius: '50%' }} />;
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
