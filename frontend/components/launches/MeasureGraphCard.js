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
  const tagText = !graph.tracked
    ? 'candidate'
    : (neutral ? 'awaiting reading' : (graph.good ? 'improving' : 'regressing'));
  const chip = statusChip(graph.status, graph.tracked);

  return (
    <article
      className={`lgraph${neutral ? ' lgraph--neutral' : ''}`}
      {...(clickable ? { 'data-ginit': initiative.id } : {})}
      onClick={clickable ? () => onClick(initiative) : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick(initiative); } : undefined}
      style={neutral ? { borderStyle: 'dashed' } : undefined}
    >
      <div className="lgraph__top">
        <div style={{ minWidth: 0 }}>
          <div className="lgraph__metric">{graph.label}</div>
          {showFrom && initiative
            ? <div className="lgraph__from">{initiative.name}</div>
            : <div className="lgraph__from mono">shipped {graph.shipped_at?.slice?.(0, 10) || graph.shipped?.slice?.(0, 10) || ''}</div>}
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
            className="mono faint"
            style={{ height: 78, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 'var(--t-xs)', border: '1px dashed var(--hairline)', borderRadius: 'var(--r-xs)' }}
          >
            No value computed yet
          </div>
        )}
        {single && series.length > 0 && (
          <span
            className="mono faint"
            style={{ position: 'absolute', top: 4, right: 4, fontSize: 8, textTransform: 'uppercase', letterSpacing: '.05em', background: 'var(--fill)', padding: '1px 6px', borderRadius: 999 }}
          >
            {pts[0]?.label || 'baseline'}
          </span>
        )}
      </div>

      <div className="lgraph__foot">
        <span className="lgraph__base">
          {graph.baseline}
          <Icon name="arrowR" size={11} />
          <b className="strong">{graph.current}</b>
        </span>
        <span className="lgraph__tag" style={{ color: col }}>
          <span className="dot" style={{ background: col, width: 6, height: 6 }} />
          {tagText}
        </span>
      </div>

      <div
        className="row gap2"
        style={{ flexWrap: 'wrap', paddingTop: 9, borderTop: '1px solid var(--hairline)' }}
      >
        <Chip
          mono
          className={chip.variant === 'ok' ? 'chip--ok' : ''}
          style={chip.variant === 'danger' ? { color: 'var(--danger)', background: 'var(--danger-weak)' } : undefined}
        >
          {statusLabel}
        </Chip>
        {graph.tracked && graph.reading_count > 0 && (
          <span className="mono faint" style={{ fontSize: 9 }}>
            {graph.reading_count} reading{graph.reading_count === 1 ? '' : 's'}
          </span>
        )}
        {graph.window_label && (
          <span className="mono faint" style={{ fontSize: 9, maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {graph.window_label}
          </span>
        )}
        <span className="row gap1" style={{ marginLeft: 'auto' }}>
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
