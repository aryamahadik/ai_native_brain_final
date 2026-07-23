'use client';
// Post-ship outcome card — re-skinned onto atmos-ui (Path A: data/props/logic UNCHANGED,
// only presentation). Adopts app3's `.lgraph` card + the interactive atmos `Spark`; the
// product's richer meta row (status · readings · window · lock/read actions) is preserved
// via atmos Chip/PillFlag/Button. Green=improving, red=regressing, neutral=awaiting/candidate.
import { Spark, Chip, PillFlag, Button, Icon } from '@/components/atmos-ui';

const STATUS_LABEL = {
  tracking: 'Tracking',
  shipped: 'Shipped',
  rolled_back: 'Rolled back',
  paused: 'Paused',
  awaiting: 'Awaiting reading',
  candidate: 'Candidate',
};

// status → atmos chip variant (kept muted; the ONE orange accent is the "Lock & track" CTA)
function statusChip(status, tracked) {
  const s = status || (tracked ? 'tracking' : 'candidate');
  if (s === 'shipped' || s === 'tracking') return { variant: 'ok' };
  if (s === 'rolled_back') return { variant: 'danger' };
  return { variant: 'mono' };
}

// graph = the server launch-metric object (label, series, baseline, current, delta, good, status,
// reading_count, tracked, can_lock, can_read, metric_type, window_label, points…). `good` is
// true (improving) / false (regressing) / null (neutral: awaiting a reading, or a candidate).
export default function MeasureGraphCard({ graph, initiative, showFrom, onClick, onLock, onRead, busy }) {
  const neutral = graph.good === null || graph.good === undefined;
  const col = neutral ? 'var(--text-3)' : (graph.good ? 'var(--success)' : 'var(--danger)');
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
  // Window dates ("2026-04-18 → 2026-05-03") flank the baseline label under the chart on
  // single-point cards (start left · label center · end right) instead of sitting in the
  // meta row — so the meta row drops them once they've moved.
  const winDates = (graph.window_label || '').split('→').map((s) => s.trim()).filter(Boolean);
  const flankDates = single && series.length > 0 && winDates.length === 2;
  const tagText = !graph.tracked
    ? 'candidate'
    : (neutral ? 'awaiting reading' : (graph.good ? 'improving' : 'regressing'));
  const chip = statusChip(graph.status, graph.tracked);

  return (
    <article
      className="lgraph"
      {...(clickable ? { 'data-ginit': initiative.id } : {})}
      onClick={clickable ? () => onClick(initiative) : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick(initiative); } : undefined}
    >
      <div className="lgraph__top">
        <div style={{ minWidth: 0 }}>
          <div className="lgraph__metric">{graph.label}</div>
          {showFrom && initiative
            ? <div className="lgraph__from">{initiative.name}</div>
            : <div className="lgraph__from">shipped {graph.shipped_at?.slice?.(0, 10) || graph.shipped?.slice?.(0, 10) || ''}</div>}
        </div>
        <span className="lgraph__delta" style={{ color: col }}>{graph.delta}</span>
      </div>

      <div className="lgraph__chart">
        {series.length ? (
          <Spark
            values={sparkValues}
            color={col}
            w={320}
            h={78}
            interactive
            format={sparkFormat}
            labels={sparkLabels}
          />
        ) : (
          <div
            className="faint"
            style={{ padding: '20px 0', textAlign: 'center', fontSize: 'var(--t-xs)' }}
          >
            No value computed yet
          </div>
        )}
        {single && series.length > 0 && (flankDates ? (
          <span
            className="faint"
            style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, fontSize: 'var(--t-xs)', marginTop: 4 }}
          >
            <span>{winDates[0]}</span>
            <span>{pts[0]?.label || 'baseline'}</span>
            <span>{winDates[1]}</span>
          </span>
        ) : (
          <span
            className="faint"
            style={{ display: 'block', textAlign: 'center', fontSize: 'var(--t-xs)', marginTop: 4 }}
          >
            {pts[0]?.label || 'baseline'}
          </span>
        ))}
      </div>

      <div className="lgraph__foot">
        <span className="lgraph__base">
          {graph.baseline}
          <Icon name="arrowR" size={11} />
          <b className="strong">{graph.current}</b>
        </span>
        <span className="lgraph__tag" style={{ color: col }}>
          <span className="dot" style={{ background: col }} />
          {tagText}
        </span>
      </div>

      <div
        className="row gap2 wrap"
        style={{ paddingTop: 8, borderTop: '1px solid var(--hairline)' }}
      >
        {/* "Awaiting reading" chip removed (user 2026-07-23) — the neutral foot tag already says it */}
        {statusLabel !== STATUS_LABEL.awaiting && (
          <Chip
            mono
          >
            {statusLabel}
          </Chip>
        )}
        {graph.tracked && graph.reading_count > 0 && (
          <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>
            {graph.reading_count} reading{graph.reading_count === 1 ? '' : 's'}
          </span>
        )}
        {graph.window_label && !flankDates && (
          <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>
            {graph.window_label}
          </span>
        )}
        <span className="row gap2" style={{ marginLeft: 'auto' }}>
          {graph.can_lock && onLock && (
            <Button
              size="sm"
              variant="accent"
              pill
              icon="target"
              disabled={busy}
              onClick={(e) => { stop(e); onLock(graph); }}
            >
              {busy ? '…' : 'Lock & track'}
            </Button>
          )}
          {graph.tracked && graph.can_read && onRead && (
            <Button
              size="sm"
              pill
              icon="refresh"
              disabled={busy}
              onClick={(e) => { stop(e); onRead(graph); }}
            >
              {busy ? '…' : 'Take a reading'}
            </Button>
          )}
        </span>
      </div>
    </article>
  );
}
