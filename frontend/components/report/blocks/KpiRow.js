'use client';

import { useEffect, useRef, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* intent → the tile's status color token. The fixture carries neutral/bad/good
   plus an out-of-spec "warn"; map defensively so anything sane lands somewhere.
   Neutral stays quiet (--ink-3) for the delta pill text. */
const INTENT_VAR = {
  bad: 'var(--danger)',
  good: 'var(--success)',
  warn: 'var(--warning)',
  warning: 'var(--warning)',
  neutral: 'var(--ink-3)',
};

function intentColor(intent) {
  return INTENT_VAR[intent] || 'var(--ink-3)';
}

/* The sparkline needs a VISIBLE stroke even with no intent — ink-3 at 1.5px is
   nearly invisible. A neutral trend falls back to --hairline-strong (a real,
   theme-aware divider tone) so the curve always reads; colored intents keep
   their status tint. */
function sparkColor(intent) {
  if (intent && intent !== 'neutral' && INTENT_VAR[intent]) return INTENT_VAR[intent];
  return 'var(--hairline-strong)';
}

const COUNT_MS = 600;
const EASE_OUT = (t) => 1 - Math.pow(1 - t, 3); // mirrors --ease-out feel

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* A currency symbol ($ € £ ¥) is a PREFIX ("$2,202.63"); a "%" / plain symbol is a
   suffix that rides on the number; a word unit (e.g. "slack") is a source caption, not a
   math suffix — render that separately, never glued on. */
const PREFIX_UNITS = new Set(['$', '€', '£', '¥', 'USD', 'EUR', 'GBP']);
function isPrefixUnit(unit) {
  return !!unit && PREFIX_UNITS.has(String(unit).trim());
}
function unitSymbol(unit) {
  const u = String(unit || '').trim();
  return ({ USD: '$', EUR: '€', GBP: '£' })[u] || u;
}
function isInlineUnit(unit) {
  if (!unit || isPrefixUnit(unit)) return false;
  const u = String(unit).trim();
  return u.length <= 2 && !/[a-z]{2,}/i.test(u);
}

/* Count-up from 0 to the numeric target on mount; reduced-motion → final value. */
function useCountUp(target, enabled) {
  const [val, setVal] = useState(enabled ? 0 : target);
  const rafRef = useRef(0);

  useEffect(() => {
    if (!enabled) {
      setVal(target);
      return undefined;
    }
    if (prefersReducedMotion()) {
      setVal(target);
      return undefined;
    }
    let start = 0;
    const decimals = Number.isInteger(target) ? 0 : 1;
    const step = (ts) => {
      if (!start) start = ts;
      const p = Math.min((ts - start) / COUNT_MS, 1);
      const eased = EASE_OUT(p);
      const cur = target * eased;
      setVal(decimals ? Number(cur.toFixed(decimals)) : Math.round(cur));
      if (p < 1) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [target, enabled]);

  return val;
}

/* Locale-independent grouped formatting (always "," thousands / "." decimal) so
   the SSR HTML matches the client byte-for-byte. toLocaleString() varies with the
   runtime locale → hydration mismatch. */
function fmtNumber(n) {
  if (typeof n !== 'number' || Number.isNaN(n)) return n;
  const rounded = Number.isInteger(n) ? n : Number(n.toFixed(1));
  const neg = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const [intPart, decPart] = String(abs).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg}${grouped}${decPart ? `.${decPart}` : ''}`;
}

/* Minimal SVG sparkline — only drawn when spark is a real number array. */
function Sparkline({ values, color }) {
  const nums = Array.isArray(values) ? values.filter((v) => typeof v === 'number' && !Number.isNaN(v)) : [];
  if (nums.length < 2) return null;
  const w = 88;
  const h = 18;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  const pts = nums
    .map((v, i) => {
      const x = (i / (nums.length - 1)) * w;
      const y = h - ((v - min) / span) * h;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg className="rb-kpi-spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true" preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function KpiTile({ kpi }) {
  const numeric = typeof kpi?.value === 'number' && !Number.isNaN(kpi.value);
  const prefixUnit = isPrefixUnit(kpi?.unit);
  const inlineUnit = isInlineUnit(kpi?.unit);
  const captionUnit = !inlineUnit && !prefixUnit && kpi?.unit ? String(kpi.unit).trim() : '';
  const display = useCountUp(numeric ? kpi.value : 0, numeric);
  const color = intentColor(kpi?.intent);
  const spark = sparkColor(kpi?.intent);

  const valueText = numeric ? fmtNumber(display) : (kpi?.value ?? '—');
  const hasDelta = kpi?.delta !== null && kpi?.delta !== undefined && kpi?.delta !== '';
  const deltaNum = typeof kpi?.delta === 'number' ? kpi.delta : null;
  const deltaSign = deltaNum !== null && deltaNum > 0 ? '+' : '';

  /* A non-numeric value (a date like "Mar 1, 2026 · 03:52") must NOT render at the
     28px metric size — it wraps to three ugly lines in a narrow tile. Numbers get
     the big tabular metric; text values get a calmer, wrap-tolerant treatment. */
  const valueClass = numeric ? 'rb-metric rb-kpi-num' : 'rb-kpi-num rb-kpi-num--text';

  return (
    <div className="rb-kpi-item">
      <div className={`rb-kpi-value${numeric ? '' : ' rb-kpi-value--text'}`}>
        {prefixUnit && numeric ? <span className="rb-kpi-unit-inline">{unitSymbol(kpi.unit)}</span> : null}
        <span className={valueClass}>{valueText}</span>
        {inlineUnit ? <span className="rb-kpi-unit-inline">{String(kpi.unit).trim()}</span> : null}
        {/* delta rides INSIDE the value row (a small chip), so every tile is
            exactly [value][label] and labels align across the row. Numeric deltas
            are percentages here, so always suffix % (never the value's own unit).
            On a tight tile the row may wrap → the delta drops to the next line
            rather than jamming into the number. */}
        {hasDelta ? (
          <span className="rb-kpi-delta" style={{ '--d': color }}>
            {deltaNum !== null ? `${deltaSign}${fmtNumber(deltaNum)}%` : cleanLabel(String(kpi.delta))}
          </span>
        ) : null}
      </div>
      {/* A word unit (e.g. "github" / "slack") is a SOURCE caption, not a math
          suffix — render it on the label line under the value so the value row
          stays clean and labels line up across tiles. */}
      {(kpi?.label || captionUnit) ? (
        <div className="rb-label rb-kpi-label">
          {kpi?.label ? <span className="rb-kpi-labeltext">{cleanLabel(kpi.label)}</span> : null}
          {captionUnit ? <span className="rb-kpi-unit-word">{cleanLabel(captionUnit)}</span> : null}
        </div>
      ) : null}
      <Sparkline values={kpi?.spark} color={spark} />
    </div>
  );
}

export default function KpiRow({ block, onOpenCitation }) {
  const kpis = Array.isArray(block?.kpis) ? block.kpis.filter(Boolean) : [];
  const citations = Array.isArray(block?.citations) ? block.citations : [];
  if (!kpis.length) return null;

  /* Cap the column count at the actual KPI count so a 1–2 metric block never
     blows a lonely tile across a wide 3/6-up row. The CSS picks 2/3/6 by
     container width; this just clamps the ceiling. */
  const colCap = Math.min(kpis.length, 6);

  return (
    <div className="rb-kpi-row" data-kind="kpi_row">
      <div className="rb-kpi-grid" style={{ '--kpi-cap': colCap }}>
        {kpis.map((kpi, i) => (
          <KpiTile key={kpi?.label ? `${kpi.label}-${i}` : i} kpi={kpi} />
        ))}
      </div>{/* number row — no bordered tiles, no dividers; grid whitespace separates the metrics */}
      {/* Citations close the block in the ONE sanctioned in-block hairline
          (.rb-foot) — the same end-of-block moment every other report block
          uses. This anchors the cite chip instead of leaving it floating in a
          void below the numbers (the "lonely element" the redesign kills). */}
      {citations.length ? (
        <div className="rb-foot rb-kpi-foot">
          <span className="rb-foot-label">Cited</span>
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      {/* GLOBAL: the styled elements live in the KpiTile sub-component, so a
          scoped <style jsx> never attaches its hash to them. The rb-kpi-* names
          are unique to this block, so global is safe and reliable. */}
      <style jsx global>{`
        .rb-kpi-row {
          /* The grid owns its own rhythm; the foot owns its own (hairline +
             margin). No parent gap — that would double-space the foot from the
             numbers and reintroduce a floating gap. */
          display: block;
          container-type: inline-size;
        }
        /* Columns that divide cleanly (2 / 3 / 6) so a 6-KPI row never leaves a
           lonely orphan tile, and each tile gets real room. Container-query keyed
           so it tracks the ACTUAL available width (chat bubble / page), not the
           viewport. Whitespace — not dividers — separates them. The chosen count
           is clamped by --kpi-cap (= the real KPI count) so a 1–2 metric block
           never strands a lonely tile across a wide row. */
        .rb-kpi-grid {
          display: grid;
          grid-template-columns: repeat(min(2, var(--kpi-cap, 6)), minmax(0, 1fr));
          /* DENSITY A: a tight metric strip, not big empty tiles. Row gap < column
             gap so tiles stacked in a column read as ONE group while the two rows
             stay tied together; both pulled in so the block reads compact and never
             sprawls vertically. */
          gap: var(--s-3) var(--s-5);
          align-items: start;
        }
        /* ~430-560px chat column → a comfortable 3-up (6 KPIs = two clean rows). */
        @container (min-width: 432px) {
          .rb-kpi-grid { grid-template-columns: repeat(min(3, var(--kpi-cap, 6)), minmax(0, 1fr)); }
        }
        /* 6-up only when the column is genuinely wide enough that a tile still
           breathes (a 6-KPI strip on one row in a wide report). */
        @container (min-width: 820px) {
          .rb-kpi-grid { grid-template-columns: repeat(min(6, var(--kpi-cap, 6)), minmax(0, 1fr)); }
        }
        .rb-kpi-item {
          min-width: 0;
          display: flex;
          flex-direction: column;
          /* value → label → spark each get one tight, deliberate step of air —
             DENSITY A: just enough to separate, never a gap. */
          gap: var(--s-1);
        }
        /* value + unit + delta share ONE baseline-aligned line, but the line is
           allowed to WRAP at a tight tile so a long value + delta never collide —
           the delta drops cleanly to the next line instead of jamming. */
        .rb-kpi-value {
          display: flex;
          align-items: baseline;
          flex-wrap: wrap;
          row-gap: 4px;
          column-gap: var(--s-2);
          color: var(--ink);
          min-width: 0;
        }
        /* Weight/tnum/ink owned by the shared .rb-metric. DENSITY A pulls the
           SIZE down from the standalone-report --t-title (28px) to --t-subtitle
           (21px): in the woven flow the number must read smaller than a paragraph
           of body copy, a tight metric in a strip — not a hero tile. Line-height
           kept tight so it baseline-aligns with an inline unit/delta. */
        .rb-kpi-num {
          font-size: var(--t-subtitle);
          line-height: 1.1;
          min-width: 0;
        }
        /* A text value (date/string) is calm, not a giant tabular number — and a
           hair smaller than the numeric metric so a date tile never reads louder
           than a number tile. Wraps to at most two tidy lines inside the tile. */
        .rb-kpi-num--text {
          font-size: var(--t-lead);
          font-weight: 600;
          letter-spacing: -0.012em;
          line-height: 1.2;
          color: var(--ink);
          font-variant-numeric: tabular-nums;
        }
        .rb-kpi-value--text { row-gap: 2px; }
        /* the inline unit (% / symbol) matches the numeric metric size so the
           figure + suffix read as one number. */
        .rb-kpi-unit-inline {
          font-size: var(--t-subtitle);
          font-weight: 600;
          color: var(--ink-3);
          letter-spacing: -0.01em;
        }
        /* the source caption ("github"/"slack") sits on the LABEL line, separated
           from the field name by a thin middot, so the big value row stays clean. */
        .rb-kpi-unit-word {
          font-size: var(--t-xs);
          font-weight: 500;
          color: var(--ink-4);
          text-transform: lowercase;
        }
        .rb-kpi-unit-word::before {
          content: '·';
          margin: 0 5px 0 4px;
          color: var(--ink-4);
        }
        /* small colored pill beside the number (intent-tinted). It rides the
           number's optical baseline — nudged down a hair from a pure baseline so
           the pill's vertical centre sits against the digits, not their feet —
           so [number][pill] reads as one figure, never a floating tag. */
        .rb-kpi-delta {
          align-self: baseline;
          transform: translateY(-0.12em);
          font-size: var(--t-2xs);
          font-weight: 650;
          line-height: 1.4;
          letter-spacing: -0.01em;
          font-variant-numeric: tabular-nums;
          color: var(--d, var(--ink-3));
          background: color-mix(in srgb, var(--d, var(--ink-3)) 13%, transparent);
          padding: 2px 7px;
          border-radius: var(--r-pill, 999px);
          white-space: nowrap;
        }
        /* Type/tone owned by the shared .rb-label (--t-sm / 500 / --ink-3,
           sentence-case). RESERVE two label lines so a tile whose caption wraps
           ("Actors hitting a failure") occupies the SAME vertical band as its
           single-line neighbours — the grid bottom stays dead even and every
           tile reads as the same shape, no ragged droop. The reserved line is
           the deliberate cost of perfect alignment, not wasted space. */
        .rb-kpi-label {
          display: flex;
          align-items: baseline;
          flex-wrap: wrap;
          min-width: 0;
          /* No reserved 2-line band: single-line labels were carrying ~18px of
             dead space under them (the "empty space" tell). Tiles top-align via
             the grid, so a label that wraps is simply taller — no padding void. */
        }
        .rb-kpi-labeltext { min-width: 0; }
        .rb-kpi-spark {
          margin-top: 2px;
          width: 100%;
          max-width: 104px;
          height: 18px;
          opacity: 0.8;
        }
        /* Citations close the block via the shared .rb-foot (hairline + its own
           margin-top). Only the cite-specific spacing lives here: the "Cited"
           label hugs its chips a touch tighter than the default footer gap so
           the row reads as one labelled cluster. */
        .rb-kpi-foot {
          row-gap: var(--s-1);
          column-gap: 6px;
        }
      `}</style>
    </div>
  );
}
