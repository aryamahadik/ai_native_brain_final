'use client';

import MeasureSpark from './MeasureSpark';

function Ic({ children, size = 14 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const STATUS_LABEL = {
  tracking: 'Tracking',
  shipped: 'Shipped',
  rolled_back: 'Rolled back',
  paused: 'Paused',
  awaiting: 'Awaiting reading',
  candidate: 'Candidate',
};

// graph = the server launch-metric object (label, series, baseline, current, delta, good, status,
// reading_count, tracked, can_lock, can_read, metric_type, window_label, points…). `good` is
// true (improving) / false (regressing) / null (neutral: awaiting a reading, or a candidate).
export default function MeasureGraphCard({ graph, initiative, showFrom, onClick, onLock, onRead, busy }) {
  const neutral = graph.good === null || graph.good === undefined;
  const col = neutral ? 'var(--ink-3)' : (graph.good ? 'var(--success)' : 'var(--danger)');
  const series = Array.isArray(graph.series) ? graph.series : [];
  const single = series.length < 2;

  // Tooltips read the server's authoritative per-point display strings (initiatives/launches.py
  // `points`) — no unit-reconstruction from `current`, which broke when a value hit exactly 0.
  const pts = (Array.isArray(graph.points) && graph.points.length === series.length && series.length)
    ? graph.points
    : series.map((v, i) => ({ value: v, display: undefined, label: i === 0 ? 'baseline' : (i === series.length - 1 ? 'latest' : `reading ${i + 1}`) }));
  const dispAt = (i) => {
    const p = pts[Math.min(i, pts.length - 1)];
    return (p && p.display) || (p ? String(p.value) : '');
  };
  const sparkValues = single ? [series[0] ?? 0, series[0] ?? 0] : series;
  const sparkFormat = (_v, i) => (single ? dispAt(0) : dispAt(i));
  const sparkLabels = single
    ? [pts[0]?.label || 'baseline', pts[0]?.label || 'baseline']
    : pts.map((p) => p.label);

  const clickable = !!onClick && initiative;
  const stop = (e) => e.stopPropagation();
  const statusLabel = STATUS_LABEL[graph.status] || (graph.tracked ? 'Tracking' : 'Candidate');
  const tagText = !graph.tracked
    ? 'candidate'
    : (neutral ? 'awaiting reading' : (graph.good ? 'improving' : 'regressing'));

  return (
    <article
      className={`lx-graph${clickable ? ' lx-graph--click' : ''}${neutral ? ' lx-graph--neutral' : ''}`}
      onClick={clickable ? () => onClick(initiative) : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick(initiative); } : undefined}
    >
      <div className="lx-graph-top">
        <div className="lx-graph-titles">
          <div className="lx-graph-metric">{graph.label}</div>
          {showFrom && initiative
            ? <div className="lx-graph-from">{initiative.name}</div>
            : <div className="lx-graph-from lx-graph-from--mono">shipped {graph.shipped_at?.slice?.(0, 10) || graph.shipped?.slice?.(0, 10) || ''}</div>}
        </div>
        <span className="lx-graph-delta" style={{ color: col }}>{graph.delta}</span>
      </div>

      <div className="lx-graph-chart">
        {series.length ? (
          <MeasureSpark
            values={sparkValues}
            color={col}
            width={320}
            height={78}
            format={sparkFormat}
            labels={sparkLabels}
          />
        ) : (
          <div className="lx-graph-noplot">No value computed yet</div>
        )}
        {single && series.length > 0 && <span className="lx-graph-single-tag">{pts[0]?.label || 'baseline'}</span>}
      </div>

      <div className="lx-graph-foot">
        <span className="lx-graph-base">
          {graph.baseline}
          <Ic size={11}><path d="M5 12h14M13 6l6 6-6 6" /></Ic>
          <b>{graph.current}</b>
        </span>
        <span className="lx-graph-tag" style={{ color: col }}>
          <span className="lx-graph-dot" style={{ background: col }} />
          {tagText}
        </span>
      </div>

      <div className="lx-graph-meta">
        <span className={`lx-graph-status lx-graph-status--${graph.status || (graph.tracked ? 'tracking' : 'candidate')}`}>{statusLabel}</span>
        {graph.tracked && graph.reading_count > 0 && (
          <span className="lx-graph-readings">{graph.reading_count} reading{graph.reading_count === 1 ? '' : 's'}</span>
        )}
        {graph.window_label && <span className="lx-graph-window">{graph.window_label}</span>}
        <span className="lx-graph-actions">
          {graph.can_lock && onLock && (
            <button type="button" className="lx-mini lx-mini--accent" disabled={busy}
              onClick={(e) => { stop(e); onLock(graph); }}>
              {busy ? '…' : <><Ic size={12}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></Ic> Lock &amp; track</>}
            </button>
          )}
          {graph.tracked && graph.can_read && onRead && (
            <button type="button" className="lx-mini" disabled={busy}
              onClick={(e) => { stop(e); onRead(graph); }}>
              {busy ? '…' : <><Ic size={12}><path d="M4 12a8 8 0 0114-5.3L21 9M20 12a8 8 0 01-14 5.3L3 15M21 4v5h-5M3 20v-5h5" /></Ic> Take a reading</>}
            </button>
          )}
        </span>
      </div>
    </article>
  );
}
