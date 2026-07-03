'use client';

import { useEffect, useMemo, useState } from 'react';
import { intColor, cleanLabel } from '@/components/viz/vizTheme';
import Icon from '@/components/atmos-ui/Icon';
import CiteChip from '../CiteChip';

/* The three pivot roles → an UPPERCASE marker label. The KG never stores a
   "deploy" clock; the read path surfaces the change pivot as the deploy moment,
   so `change` reads as DEPLOY (matches the causal/impact narrative). */
const PIVOT_LABEL = {
  first_signal: 'FIRST SIGNAL',
  change: 'DEPLOY',
  impact: 'IMPACT',
};

/* Default cap: even when the section is expanded, a 40-row wall buries the
   answer. Show the most-significant slice first (every pivot + chronological
   context up to the cap), with a quiet "Show all N events" toggle. */
const DEFAULT_CAP = 9;

/* Word-boundary truncation so a label never ends mid-word (mirrors the graph
   explorer's shortLabel hygiene). Defensive: empty/short → cleaned as-is. */
function truncLabel(s, max = 120) {
  const t = cleanLabel(s);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trim()}…`;
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);
  return reduced;
}

/* Pick the most-significant ≤cap events, DETERMINISTICALLY and in chronological
   order. The events arrive pre-sorted oldest→newest from the composer; we keep
   that order. Selection (no wall-clock, no randomness):
     1. ALWAYS keep every pivot (first signal / deploy / impact — the rows the
        narrative pivots on) plus the very first and very last event (the span
        endpoints a reader expects to bookend the timeline).
     2. Fill the remaining budget with evenly-spaced context rows so the kept
        set still spans the whole window, not just a clump.
   Returns the kept events in their original index order + a per-event flag of
   whether a time GAP was collapsed before it (so the UI can show an ellipsis). */
function selectSignificant(events, cap) {
  const n = events.length;
  if (n <= cap) {
    return { shown: events.map((ev, i) => ({ ev, gapBefore: false, idx: i })), capped: false };
  }
  const keep = new Set();
  keep.add(0);
  keep.add(n - 1);
  events.forEach((ev, i) => {
    if (ev?.is_pivot) keep.add(i);
  });
  // Fill remaining budget with evenly-spaced indices (deterministic rounding).
  if (keep.size < cap) {
    const need = cap - keep.size;
    // step across the interior so added rows are spread across the window.
    for (let s = 1; s <= need; s += 1) {
      const idx = Math.round((s * (n - 1)) / (need + 1));
      keep.add(idx);
      if (keep.size >= cap) break;
    }
  }
  const ordered = [...keep].sort((a, b) => a - b);
  const shown = [];
  let prev = -1;
  for (const idx of ordered) {
    shown.push({ ev: events[idx], gapBefore: prev >= 0 && idx > prev + 1, idx });
    prev = idx;
  }
  return { shown, capped: true };
}

export default function TimelineBlock({ block, onOpenCitation }) {
  const reduced = usePrefersReducedMotion();
  const [showAll, setShowAll] = useState(false);

  const events = useMemo(
    () => (Array.isArray(block?.events) ? block.events.filter(Boolean) : []),
    [block],
  );
  const citations = Array.isArray(block?.citations) ? block.citations.filter(Boolean) : [];

  const { shown } = useMemo(
    () => (showAll
      ? { shown: events.map((ev, i) => ({ ev, gapBefore: false, idx: i })), capped: false }
      : selectSignificant(events, DEFAULT_CAP)),
    [events, showAll],
  );

  if (!events.length) {
    return (
      <div style={{ padding: 'var(--s-2) 0' }}>
        <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>No timed events.</span>
      </div>
    );
  }

  const isCapped = !showAll && events.length > DEFAULT_CAP;

  return (
    <div className="trace">
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {shown.map(({ ev, gapBefore }, i) => {
          const key = ev.id || `${ev.ref || ev.source || 'ev'}-${i}`;
          const isPivot = !!ev.is_pivot;
          const pivotLabel = isPivot ? PIVOT_LABEL[ev.pivot] : null;
          const color = intColor(ev.integration);
          const dateLabel = ev.date_label || '';
          const label = truncLabel(ev.label);
          const isLast = i === shown.length - 1;

          return (
            <li
              key={key}
              className="row gap3"
              style={{ paddingBottom: isLast ? 0 : 'var(--s-4)', alignItems: 'flex-start' }}
            >
              {/* The shared spine + the integration-colored node. The spine runs
                 the full row height behind the node so consecutive rows form one
                 continuous, perfectly-aligned line. */}
              <div style={{ position: 'relative', width: 18, flex: 'none', alignSelf: 'stretch' }} aria-hidden="true">
                <span
                  style={{
                    position: 'absolute', left: '50%', top: 0, bottom: isLast ? 'auto' : 0,
                    height: isLast ? 9 : undefined, width: 1, transform: 'translateX(-50%)',
                    background: 'var(--hairline)',
                  }}
                />
                {gapBefore ? (
                  <span style={{ position: 'absolute', left: '50%', top: -16, transform: 'translateX(-50%)', color: 'var(--ink-4)', fontSize: 'var(--t-xs)', lineHeight: 1, background: 'var(--canvas)', padding: '2px 0' }} title="events omitted">⋮</span>
                ) : null}
                <span
                  style={{
                    position: 'absolute', left: '50%', top: isPivot ? 3 : 4,
                    width: isPivot ? 11 : 9, height: isPivot ? 11 : 9,
                    transform: 'translateX(-50%)', borderRadius: 'var(--r-pill)',
                    boxShadow: '0 0 0 2px var(--canvas)', background: color,
                  }}
                  title={ev.integration || undefined}
                />
              </div>

              <div className="col gap1" style={{ minWidth: 0, flex: 1 }}>
                {/* The meta line: DATE-first (the report's shared mono/tabular
                   timestamp face) + the pivot marker, so a reader scans the
                   spine by date and the pivots jump out at a glance. */}
                <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  {dateLabel ? <time className="mono strong" style={{ fontSize: 'var(--t-xs)' }}>{dateLabel}</time> : null}
                  {pivotLabel ? (
                    <span
                      className="mono"
                      style={{
                        fontSize: 9.5, fontWeight: 700, letterSpacing: '.06em',
                        padding: '.12em 5px', borderRadius: 'var(--r-xs, 3px)',
                        textTransform: 'uppercase', whiteSpace: 'nowrap',
                        color, background: 'var(--fill-2)',
                      }}
                    >
                      {pivotLabel}
                    </span>
                  ) : null}
                </div>

                {/* The event itself — label wraps cleanly; the cite chip rides
                   at the end of the same flow line and never clips at narrow. */}
                <div className="row gap2" style={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
                  {label ? (
                    <span style={{ fontSize: 'var(--t-sm)', color: isPivot ? 'var(--ink)' : 'var(--ink-2)', fontWeight: isPivot ? 500 : 400, lineHeight: 1.55 }} title={cleanLabel(ev.label)}>
                      {label}
                    </span>
                  ) : null}
                  {ev.ref ? <CiteChip refId={ev.ref} onOpen={onOpenCitation} /> : null}
                </div>

                {ev.source ? <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{cleanLabel(ev.source)}</span> : null}
              </div>
            </li>
          );
        })}
      </ol>

      {/* Cap affordance — the report's quiet interactive-row idiom (chevron +
         muted label). Hidden count is honest; toggling is pure state, no fetch. */}
      {events.length > DEFAULT_CAP ? (
        <button
          type="button"
          className="row gap2"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          style={{
            alignItems: 'center', marginTop: 'var(--s-4)', padding: 0, background: 'none',
            border: 0, cursor: 'pointer', fontSize: 'var(--t-xs)', fontWeight: 500,
            color: 'var(--ink-3)',
          }}
        >
          <Icon name="chevRight" size={13} style={{ transform: showAll ? 'rotate(90deg)' : 'none', color: 'var(--ink-4)' }} />
          {isCapped ? `Show all ${events.length} events` : 'Show fewer'}
        </button>
      ) : null}

      {citations.length ? (
        <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap', marginTop: 'var(--s-3)', paddingTop: 'var(--s-2)', borderTop: '1px solid var(--hairline)' }}>
          <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>Sources</span>
          {citations.map((c) => (
            <CiteChip key={c} refId={c} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
