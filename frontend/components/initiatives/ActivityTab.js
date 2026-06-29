'use client';

/*
  ActivityTab — timeline of activity events for this initiative.
  Fetches from the workspace activity feed, filtered to this initiative's events.
*/

import { useState, useEffect } from 'react';

const CATEGORY_ACTIONS = {
  'initiative.created':        { label: 'Created initiative', icon: '✨', tone: 'accent' },
  'initiative.deleted':        { label: 'Deleted initiative', icon: '🗑', tone: 'danger' },
  'initiative.signal_deleted': { label: 'Deleted a signal', icon: '✕', tone: 'warn' },
  'initiative.chat_signal':    { label: 'Marked chat signal', icon: '💬', tone: 'accent' },
  'initiative.page_signal':     { label: 'Marked page signal', icon: '📃', tone: 'accent' },
  'initiative.meeting_transcript': { label: 'Marked meeting transcript', icon: '🎙', tone: 'accent' },
  'initiative.evidence_marked':   { label: 'Marked evidence', icon: '✓', tone: 'success' },
  'initiative.evidence_unmarked': { label: 'Removed evidence', icon: '○', tone: 'muted' },
  'initiative.hypothesis_anchored':   { label: 'Anchored hypothesis', icon: '⚓', tone: 'accent' },
  'initiative.hypothesis_unanchored': { label: 'Unanchored hypothesis', icon: '◌', tone: 'muted' },
  'initiative.hypothesis_removed':    { label: 'Removed hypothesis', icon: '✕', tone: 'warn' },
  'initiative.solution_removed':      { label: 'Removed solution', icon: '✕', tone: 'warn' },
  'initiative.solution_attachment_removed': { label: 'Removed signal', icon: '✕', tone: 'warn' },
  'initiative.solution_signal_moved': { label: 'Moved signal', icon: '→', tone: 'accent' },
  'initiative.solution_selected':    { label: 'Selected solution', icon: '★', tone: 'accent' },
  'initiative.solution_deselected':  { label: 'Deselected solution', icon: '☆', tone: 'muted' },
  'initiative.metric_locked':        { label: 'Locked metric', icon: '🔒', tone: 'accent' },
  'initiative.metric_status':        { label: 'Updated metric', icon: '↻', tone: 'accent' },
  'initiative.file_attached':        { label: 'Attached file', icon: '📎', tone: 'accent' },
  'initiative.file_removed':         { label: 'Removed file', icon: '✕', tone: 'warn' },
  'initiative.solution_cluster_marked':   { label: 'Marked cluster', icon: '✓', tone: 'success' },
  'initiative.solution_cluster_unmarked': { label: 'Unmarked cluster', icon: '○', tone: 'muted' },
  'default': { label: 'Updated', icon: '·', tone: 'muted' },
};

function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function timeGroup(iso) {
  if (!iso) return 'Earlier';
  const d = new Date(iso);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const msgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = (today - msgDay) / 86400000;
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export default function ActivityTab({ iid, initiative }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    // Fetch activity feed scoped to workspace, then filter client-side for this initiative
    fetch(`/api/activity?limit=200`)
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        const all = d?.events || [];
        // Filter: events that mention this initiative by id or name
        const filtered = all.filter((e) => {
          const meta = e.meta || {};
          if (meta.initiative_id === iid) return true;
          if (meta.title && initiative?.name && meta.title.includes(initiative.name)) return true;
          if (e.title && initiative?.name && e.title.includes(initiative.name)) return true;
          if (e.detail && initiative?.name && e.detail.includes(initiative.name)) return true;
          // Also include if no initiative context (general workspace activity)
          return false;
        });
        setEvents(filtered.length > 0 ? filtered : all.slice(0, 30)); // fallback to recent
      })
      .catch(() => { if (live) setEvents([]); })
      .finally(() => { if (live) setLoading(false); });
  }, [iid, initiative?.name]);

  if (loading) {
    return (
      <div className="iv-act">
        <div className="iv-act-skel" />
        <div className="iv-act-skel" />
      </div>
    );
  }

  if (events.length === 0) {
    return (
      <div className="iv-act">
        <div className="iv-act-empty">
          <div className="iv-act-empty-ic">⌚</div>
          <div>No activity yet</div>
          <div className="iv-act-empty-sub">Activity on this initiative will appear here.</div>
        </div>
      </div>
    );
  }

  // Group by day
  const grouped = [];
  let currentGroup = null;
  for (const e of events) {
    const g = timeGroup(e.created_at);
    if (!currentGroup || currentGroup.label !== g) {
      currentGroup = { label: g, items: [] };
      grouped.push(currentGroup);
    }
    currentGroup.items.push(e);
  }

  const toneColors = {
    accent: 'var(--accent)',
    success: 'var(--success)',
    warn: 'var(--warn)',
    danger: 'var(--danger)',
    muted: 'var(--ink-4)',
  };

  return (
    <div className="iv-act">
      <div className="iv-act-head">
        <div>Activity</div>
        <span className="iv-act-count">{events.length} events</span>
      </div>
      {grouped.map((group) => (
        <div key={group.label} className="iv-act-group">
          <div className="iv-act-group-label">
            <span className="iv-act-group-line" />
            <span>{group.label}</span>
            <span className="iv-act-group-line" />
          </div>
          {group.items.map((e, i) => {
            const action = CATEGORY_ACTIONS[e.action] || CATEGORY_ACTIONS.default;
            const color = toneColors[action.tone] || toneColors.muted;
            return (
              <div key={e.id || i} className="iv-act-row">
                <div className="iv-act-ico" style={{ background: `${color}16`, color }}>
                  {action.icon}
                </div>
                <div className="iv-act-body">
                  <div className="iv-act-title">{e.title || action.label}</div>
                  {e.detail && <div className="iv-act-detail">{e.detail}</div>}
                </div>
                <div className="iv-act-time">{formatTime(e.created_at)}</div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
