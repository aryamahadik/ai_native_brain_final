'use client';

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

/* Word-boundary truncation so a label never ends mid-word (mirrors the graph
   explorer's shortLabel hygiene). Defensive: empty/short → cleaned as-is. */
function truncLabel(s, max = 96) {
  const t = cleanLabel(s);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trim()}…`;
}

/* Per-row stagger, capped so a 40-event timeline still settles quickly. */
const ROW_STAGGER_MS = 36;
const ROW_STAGGER_CAP_MS = 720;

export default function TimelineBlock({ block, onOpenCitation }) {
  const events = Array.isArray(block?.events) ? block.events : [];
  const citations = Array.isArray(block?.citations) ? block.citations : [];

  if (!events.length) {
    return (
      <div className="rb-tl rb-tl--empty">
        <span className="rb-tl-emptytxt">No timed events.</span>
        <style jsx>{styles}</style>
      </div>
    );
  }

  return (
    <div className="rb-tl">
      <ol className="rb-tl-list">
        {events.map((ev, i) => {
          if (!ev) return null;
          const key = ev.id || `${ev.ref || ev.source || 'ev'}-${i}`;
          const isPivot = !!ev.is_pivot;
          const pivotLabel = isPivot ? PIVOT_LABEL[ev.pivot] : null;
          const color = intColor(ev.integration);
          const dateLabel = ev.date_label || '';
          const label = truncLabel(ev.label);
          const delay = Math.min(i * ROW_STAGGER_MS, ROW_STAGGER_CAP_MS);
          const isLast = i === events.length - 1;

          return (
            <li
              key={key}
              className={`rb-tl-row${isPivot ? ' rb-tl-row--pivot' : ''}`}
              style={{ animationDelay: `${delay}ms` }}
            >
              {/* The shared spine + the integration-colored node */}
              <div className="rb-tl-rail" aria-hidden="true">
                <span className={`rb-tl-spine${isLast ? ' rb-tl-spine--last' : ''}`} />
                <span
                  className={`rb-tl-dot${isPivot ? ' rb-tl-dot--pivot' : ''}`}
                  style={
                    isPivot
                      ? { background: color, boxShadow: `0 0 0 4px ${withAlpha(color, 0.22)}` }
                      : { background: color }
                  }
                  title={ev.integration || undefined}
                />
              </div>

              <div className="rb-tl-body">
                {/* DATE FIRST + bold */}
                {dateLabel ? <time className="rb-tl-date">{dateLabel}</time> : null}

                <div className="rb-tl-line">
                  {pivotLabel ? (
                    <span
                      className="rb-tl-pivot"
                      style={{ color, background: withAlpha(color, 0.14), borderColor: withAlpha(color, 0.4) }}
                    >
                      {pivotLabel}
                    </span>
                  ) : null}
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

      {citations.length ? (
        <div className="rb-tl-citations">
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

  /* Each row = [rail | body]. The rail holds the spine + node; the spine is
     drawn from the node downward so consecutive rows form one continuous line. */
  .rb-tl-row {
    display: grid;
    grid-template-columns: 18px 1fr;
    gap: var(--s-3);
    padding: 0 0 var(--s-4);
    animation: rb-tl-in var(--dur-3) var(--ease-out) both;
  }
  .rb-tl-row:last-child { padding-bottom: 0; }

  @keyframes rb-tl-in {
    from { opacity: 0; transform: translateY(6px); }
    to   { opacity: 1; transform: translateY(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .rb-tl-row { animation: none; }
  }

  .rb-tl-rail {
    position: relative;
    width: 18px;
  }
  .rb-tl-spine {
    position: absolute;
    left: 50%;
    top: 6px;
    bottom: calc(-1 * var(--s-4));
    width: 1px;
    transform: translateX(-50%);
    background: var(--hairline);
  }
  /* Last row: don't trail a spine past the final node. */
  .rb-tl-spine--last { display: none; }

  .rb-tl-dot {
    position: absolute;
    left: 50%;
    top: 6px;
    width: 9px;
    height: 9px;
    margin-left: -4.5px;
    border-radius: var(--r-pill);
    box-shadow: 0 0 0 2px var(--canvas);
  }
  .rb-tl-dot--pivot {
    width: 12px;
    height: 12px;
    margin-left: -6px;
    top: 4px;
  }

  .rb-tl-body {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-top: 1px;
  }

  .rb-tl-date {
    font-size: var(--t-xs);
    font-weight: 650;
    color: var(--ink);
    letter-spacing: -0.005em;
    font-variant-numeric: tabular-nums;
  }
  .rb-tl-row--pivot .rb-tl-date { color: var(--ink); }

  .rb-tl-line {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: var(--s-1) var(--s-2);
    min-width: 0;
  }

  .rb-tl-pivot {
    flex: none;
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.06em;
    line-height: 1.4;
    padding: 0.1em var(--s-1);
    border-radius: var(--r-xs);
    border: 1px solid transparent;
    text-transform: uppercase;
    white-space: nowrap;
  }

  .rb-tl-label {
    font-size: var(--t-sm);
    color: var(--ink-2);
    line-height: 1.45;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .rb-tl-row--pivot .rb-tl-label { color: var(--ink); font-weight: 500; }

  .rb-tl-cite { flex: none; align-self: center; }

  .rb-tl-source {
    font-size: var(--t-2xs);
    color: var(--ink-4);
    letter-spacing: 0.01em;
  }

  .rb-tl-citations {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1);
    margin-top: var(--s-4);
    padding-top: var(--s-3);
    border-top: 1px solid var(--hairline);
  }

  .rb-tl--empty {
    padding: var(--s-4);
    border: 1px dashed var(--hairline);
    border-radius: var(--r-md);
  }
  .rb-tl-emptytxt { font-size: var(--t-sm); color: var(--ink-4); }
`;
