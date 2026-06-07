'use client';

import { useEffect, useMemo, useState } from 'react';
import { intColor, cleanLabel, withAlpha } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* The three pivot roles → an UPPERCASE marker label. The KG never stores a
   "deploy" clock; the read path surfaces the change pivot as the deploy moment,
   so `change` reads as DEPLOY (matches the causal/impact narrative). */
const PIVOT_LABEL = {
  first_signal: 'FIRST SIGNAL',
  change: 'DEPLOY',
  impact: 'IMPACT',
};

/* Default cap: a 40-row wall buries the answer in the woven flow, so the block
   is collapsed by default to a tight, most-significant slice (every pivot + the
   span endpoints + a little evenly-spaced context), with a quiet "Show all N
   events" toggle for the genuinely raw detail (brief rule 4). Kept small so the
   timeline reads compact, never a wall. */
const DEFAULT_CAP = 7;

/* Word-boundary truncation so a label never ends mid-word (mirrors the graph
   explorer's shortLabel hygiene). Defensive: empty/short → cleaned as-is. */
function truncLabel(s, max = 120) {
  const t = cleanLabel(s);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trim()}…`;
}

/* Per-row stagger, capped so the timeline still settles quickly. */
const ROW_STAGGER_MS = 36;
const ROW_STAGGER_CAP_MS = 540;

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
      <div className="rb-tl rb-tl--empty">
        <span className="rb-tl-emptytxt">No timed events.</span>
        <style jsx>{styles}</style>
      </div>
    );
  }

  const isCapped = !showAll && events.length > DEFAULT_CAP;

  return (
    <div className="rb-tl">
      <ol className="rb-tl-list">
        {shown.map(({ ev, gapBefore }, i) => {
          const key = ev.id || `${ev.ref || ev.source || 'ev'}-${i}`;
          const isPivot = !!ev.is_pivot;
          const pivotLabel = isPivot ? PIVOT_LABEL[ev.pivot] : null;
          const color = intColor(ev.integration);
          const dateLabel = ev.date_label || '';
          const label = truncLabel(ev.label);
          const delay = reduced ? 0 : Math.min(i * ROW_STAGGER_MS, ROW_STAGGER_CAP_MS);
          const isLast = i === shown.length - 1;

          return (
            <li
              key={key}
              className={`rb-tl-row${isPivot ? ' rb-tl-row--pivot' : ''}${gapBefore ? ' rb-tl-row--gap' : ''}`}
              style={{ animationDelay: `${delay}ms` }}
            >
              {/* The shared spine + the integration-colored node. The spine runs
                 the full row height behind the node so consecutive rows form one
                 continuous, perfectly-aligned line. */}
              <div className="rb-tl-rail" aria-hidden="true">
                <span className={`rb-tl-spine${isLast ? ' rb-tl-spine--last' : ''}`} />
                {gapBefore ? <span className="rb-tl-skip" title="events omitted">⋮</span> : null}
                <span
                  className={`rb-tl-dot${isPivot ? ' rb-tl-dot--pivot' : ''}`}
                  style={
                    isPivot
                      ? { background: color, boxShadow: `0 0 0 4px ${withAlpha(color, 0.20)}, 0 0 0 2px var(--canvas)` }
                      : { background: color }
                  }
                  title={ev.integration || undefined}
                />
              </div>

              <div className="rb-tl-body">
                {/* The meta line: DATE-first (the report's shared mono/tabular
                   timestamp face) + the pivot marker, so a reader scans the
                   spine by date and the pivots jump out at a glance. */}
                <div className="rb-tl-meta">
                  {dateLabel ? <time className="rb-tl-date rb-mono">{dateLabel}</time> : null}
                  {pivotLabel ? (
                    <span
                      className="rb-tl-pivot"
                      style={{ color, background: withAlpha(color, 0.12) }}
                    >
                      {pivotLabel}
                    </span>
                  ) : null}
                </div>

                {/* The event itself — label wraps cleanly; the cite chip rides
                   at the end of the same flow line and never clips at narrow. */}
                <div className="rb-tl-line">
                  {label ? <span className="rb-tl-label" title={cleanLabel(ev.label)}>{label}</span> : null}
                  {ev.ref ? (
                    <span className="rb-tl-cite">
                      <CiteChip refId={ev.ref} onOpen={onOpenCitation} />
                    </span>
                  ) : null}
                </div>

                {ev.source ? <span className="rb-tl-source">{cleanLabel(ev.source)}</span> : null}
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
          className="rb-tl-more"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
        >
          <svg
            className="rb-tl-more-chev"
            aria-hidden="true"
            style={{
              transform: showAll ? 'rotate(90deg)' : 'rotate(0deg)',
              transition: reduced ? 'none' : 'transform var(--dur-2) var(--ease-out)',
            }}
          >
            <use href="#i-chev-right" />
          </svg>
          {isCapped ? `Show all ${events.length} events` : 'Show fewer'}
        </button>
      ) : null}

      {citations.length ? (
        <div className="rb-foot">
          <span className="rb-foot-label">Sources</span>
          {citations.map((c) => (
            <CiteChip key={c} refId={c} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      <style jsx>{styles}</style>
    </div>
  );
}

const styles = `
  .rb-tl { margin-top: var(--s-1); }

  .rb-tl-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  /* Each row = [rail | body]. The rail is a fixed 16px column so EVERY date,
     marker, label, cite and source hangs off one shared left edge — the spine
     is dead-centre of that column and the body column starts at the same x for
     every row. Compact-but-airy row spacing (s-4); the last row drops it. */
  .rb-tl-row {
    display: grid;
    grid-template-columns: 16px minmax(0, 1fr);
    column-gap: var(--s-3);
    padding-bottom: var(--s-4);
    animation: rb-tl-in var(--dur-3) var(--ease-out) both;
  }
  .rb-tl-row:last-child { padding-bottom: 0; }
  /* a row that follows a collapsed gap gets a touch more lead so the ⋮ breathes */
  .rb-tl-row--gap { padding-top: var(--s-3); }

  @keyframes rb-tl-in {
    from { opacity: 0; transform: translateY(6px); }
    to   { opacity: 1; transform: translateY(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .rb-tl-row { animation: none; }
  }

  .rb-tl-rail {
    position: relative;
    width: 16px;
  }
  /* The spine spans the FULL row (top:0 → bottom:0) so abutting rows join into
     one unbroken line regardless of row height — no gaps at tall/wrapped rows. */
  .rb-tl-spine {
    position: absolute;
    left: 50%;
    top: 0;
    bottom: 0;
    width: 1px;
    transform: translateX(-50%);
    background: var(--hairline);
  }
  /* Last row: stop the line at the node so it doesn't trail into empty space. */
  .rb-tl-spine--last { bottom: auto; height: 9px; }

  /* Centre via transform (NOT a size-dependent negative margin) so a 9px
     regular dot and an 11px pivot dot share the EXACT same centre x on the
     spine — no sub-pixel drift between row sizes. */
  .rb-tl-dot {
    position: absolute;
    left: 50%;
    top: 4px;
    width: 9px;
    height: 9px;
    transform: translateX(-50%);
    border-radius: var(--r-pill);
    box-shadow: 0 0 0 2px var(--canvas);
  }
  .rb-tl-dot--pivot {
    width: 11px;
    height: 11px;
    top: 3px;
  }
  /* the "events omitted" mark sits on the spine just above the next node */
  .rb-tl-skip {
    position: absolute;
    left: 50%;
    top: -16px;
    transform: translateX(-50%);
    color: var(--ink-4);
    font-size: var(--t-xs);
    line-height: 1;
    background: var(--canvas);
    padding: 2px 0;
  }

  .rb-tl-body {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    /* nudge the body down so its first text baseline sits level with the node */
    padding-top: 0;
  }

  /* date + pivot on one quiet meta line above the event text */
  .rb-tl-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--s-2);
    min-width: 0;
  }
  /* .rb-mono supplies the mono family + tabular numerics (the report's shared
     timestamp typography); this rule carries ONLY the date's prominence. */
  .rb-tl-date {
    font-size: var(--t-xs);
    font-weight: 600;
    color: var(--ink);
    line-height: 1.3;
    white-space: nowrap;
  }

  /* A quiet labeled marker — color + faintest tint carry the pivot, no border box. */
  .rb-tl-pivot {
    flex: none;
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.06em;
    line-height: 1.5;
    padding: 0.12em var(--s-1);
    border-radius: var(--r-xs);
    text-transform: uppercase;
    white-space: nowrap;
  }

  .rb-tl-line {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: var(--s-1) var(--s-2);
    min-width: 0;
  }

  .rb-tl-label {
    font-size: var(--t-sm);
    color: var(--ink-2);
    line-height: 1.55;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .rb-tl-row--pivot .rb-tl-label { color: var(--ink); font-weight: 500; }

  .rb-tl-cite { flex: none; align-self: center; }

  /* the source tool, e.g. "github/commits" — quiet provenance, legible but
     subordinate to the label. */
  .rb-tl-source {
    font-size: var(--t-2xs);
    color: var(--ink-3);
    letter-spacing: 0.01em;
    line-height: 1.4;
  }

  /* the cap toggle — the report's quiet interactive-row idiom (matches the
     accordion/appendix toggles): chevron + muted label, no button chrome. */
  .rb-tl-more {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    margin-top: var(--s-4);
    padding: 0;
    background: none;
    border: 0;
    cursor: pointer;
    font-size: var(--t-xs);
    font-weight: 500;
    letter-spacing: -0.003em;
    color: var(--ink-3);
    transition: color var(--dur-1) var(--ease-out);
  }
  .rb-tl-more:hover { color: var(--ink); }
  .rb-tl-more:focus-visible { outline: none; box-shadow: var(--ring); border-radius: var(--r-xs); }
  .rb-tl-more-chev { width: 14px; height: 14px; flex: none; color: var(--ink-4); }

  .rb-tl--empty {
    padding: var(--s-2) 0;
  }
  .rb-tl-emptytxt { font-size: var(--t-sm); color: var(--ink-4); }
`;
