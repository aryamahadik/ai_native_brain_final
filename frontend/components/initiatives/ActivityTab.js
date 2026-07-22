'use client';

/*
  ActivityTab — timeline of activity events for this initiative.
  Fetches from the workspace activity feed, filtered to this initiative's events.
*/

import { useState, useEffect } from 'react';
import { Icon, EmptyState, Skeleton } from '@/components/atmos-ui';

const xs = { fontSize: 'var(--t-xs)' };

// Monochrome line icons + neutral tones (orange discipline: the feed is ink/neutral).
const CATEGORY_ACTIONS = {
  'initiative.created':        { label: 'Created initiative', icon: 'spark', tone: 'muted' },
  'initiative.deleted':        { label: 'Deleted initiative', icon: 'trash', tone: 'danger' },
  'initiative.signal_deleted': { label: 'Deleted a signal', icon: 'x', tone: 'warn' },
  'initiative.chat_signal':    { label: 'Marked chat signal', icon: 'inbox', tone: 'muted' },
  'initiative.page_signal':     { label: 'Marked page signal', icon: 'file', tone: 'muted' },
  'initiative.meeting_transcript': { label: 'Marked meeting transcript', icon: 'video', tone: 'muted' },
  'initiative.evidence_marked':   { label: 'Marked evidence', icon: 'check', tone: 'success' },
  'initiative.evidence_unmarked': { label: 'Removed evidence', icon: 'x', tone: 'muted' },
  'initiative.hypothesis_anchored':   { label: 'Anchored hypothesis', icon: 'target', tone: 'muted' },
  'initiative.hypothesis_unanchored': { label: 'Unanchored hypothesis', icon: 'target', tone: 'muted' },
  'initiative.hypothesis_removed':    { label: 'Removed hypothesis', icon: 'x', tone: 'warn' },
  'initiative.solution_removed':      { label: 'Removed solution', icon: 'x', tone: 'warn' },
  'initiative.solution_attachment_removed': { label: 'Removed signal', icon: 'x', tone: 'warn' },
  'initiative.solution_signal_moved': { label: 'Moved signal', icon: 'move', tone: 'muted' },
  'initiative.solution_selected':    { label: 'Selected solution', icon: 'star', tone: 'muted' },
  'initiative.solution_deselected':  { label: 'Deselected solution', icon: 'star', tone: 'muted' },
  'initiative.metric_locked':        { label: 'Locked metric', icon: 'target', tone: 'muted' },
  'initiative.metric_status':        { label: 'Updated metric', icon: 'refresh', tone: 'muted' },
  'initiative.file_attached':        { label: 'Attached file', icon: 'upload', tone: 'muted' },
  'initiative.file_removed':         { label: 'Removed file', icon: 'x', tone: 'warn' },
  'initiative.solution_cluster_marked':   { label: 'Marked cluster', icon: 'check', tone: 'success' },
  'initiative.solution_cluster_unmarked': { label: 'Unmarked cluster', icon: 'x', tone: 'muted' },
  'default': { label: 'Updated', icon: 'activity', tone: 'muted' },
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
      <div className="col gap2">
        <Skeleton height={52} />
        <Skeleton height={52} />
      </div>
    );
  }

  if (events.length === 0) {
    return (
      <div className="fade-in">
        <EmptyState icon="activity" title="No activity yet">
          Activity on this initiative will appear here.
        </EmptyState>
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

  // Tone → neutral ink by default; success/warn/danger stay meaningful. Never orange (kept for the one accent).
  const toneColors = {
    accent: 'var(--text-2)',
    success: 'var(--success)',
    warn: 'var(--warn)',
    danger: 'var(--danger)',
    muted: 'var(--text-3)',
  };

  return (
    <div className="fade-in iv-hyppanel">
      <div className="iv-hyppanel-head">
        <div className="iv-idblock-head-l">
          <h3 className="iv-idblock-title">Activity</h3>
          <span className="iv-idblock-n">{events.length}</span>
        </div>
      </div>
      {grouped.map((group) => (
        <div key={group.label} style={{ marginBottom: 18 }}>
          <div className="row gap2" style={{ alignItems: 'center', margin: '10px 0' }}>
            <span style={{ flex: '0 0 auto', fontSize: 'var(--t-xs)', color: 'var(--text-3)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.02em' }}>{group.label}</span>
            <span style={{ flex: 1, height: 1, background: 'var(--hairline)' }} />
          </div>
          <div className="col" style={{ gap: 0 }}>
            {group.items.map((e, i) => {
              const action = CATEGORY_ACTIONS[e.action] || CATEGORY_ACTIONS.default;
              const color = toneColors[action.tone] || toneColors.muted;
              return (
                <div key={e.id || i} className="row gap3" style={{ padding: '10px 0', borderBottom: '1px solid var(--hairline)', alignItems: 'flex-start' }}>
                  <span style={{ color, marginTop: 1 }}>
                    <Icon name={action.icon} size={15} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 'var(--t-sm)' }}>{e.title || action.label}</div>
                    {e.detail && <div className="faint" style={{ ...xs, marginTop: 2 }}>{e.detail}</div>}
                  </div>
                  <div className="mono faint" style={xs}>{formatTime(e.created_at)}</div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
