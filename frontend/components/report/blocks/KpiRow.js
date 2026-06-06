'use client';

import { useEffect, useRef, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* intent → the tile's status color token. The fixture carries neutral/bad/good
   plus an out-of-spec "warn"; map defensively so anything sane lands somewhere. */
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

const COUNT_MS = 600;
const EASE_OUT = (t) => 1 - Math.pow(1 - t, 3); // mirrors --ease-out feel

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* A "%" / plain-symbol unit rides on the number; a word unit (e.g. "slack") is a
   source caption, not a math suffix — render that separately, never glued on. */
function isInlineUnit(unit) {
  if (!unit) return false;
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
  const h = 22;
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
  const inlineUnit = isInlineUnit(kpi?.unit);
  const captionUnit = !inlineUnit && kpi?.unit ? String(kpi.unit).trim() : '';
  const display = useCountUp(numeric ? kpi.value : 0, numeric);
  const color = intentColor(kpi?.intent);

  const valueText = numeric ? fmtNumber(display) : (kpi?.value ?? '—');
  const hasDelta = kpi?.delta !== null && kpi?.delta !== undefined && kpi?.delta !== '';
  const deltaNum = typeof kpi?.delta === 'number' ? kpi.delta : null;
  const deltaSign = deltaNum !== null && deltaNum > 0 ? '+' : '';
  const deltaUnit = inlineUnit ? String(kpi.unit).trim() : '';

  return (
    <div className="rb-kpi-tile" style={{ '--rb-kpi-accent': color }}>
      <div className="rb-kpi-value">
        <span className="rb-kpi-num">{valueText}</span>
        {inlineUnit ? <span className="rb-kpi-unit-inline">{String(kpi.unit).trim()}</span> : null}
        {captionUnit ? <span className="rb-kpi-unit-word">{cleanLabel(captionUnit)}</span> : null}
      </div>
      {hasDelta ? (
        <div className="rb-kpi-delta" style={{ color }}>
          {deltaNum !== null ? `${deltaSign}${fmtNumber(deltaNum)}${deltaUnit}` : cleanLabel(String(kpi.delta))}
        </div>
      ) : null}
      {kpi?.label ? <div className="rb-kpi-label">{cleanLabel(kpi.label)}</div> : null}
      <Sparkline values={kpi?.spark} color={color} />
    </div>
  );
}

export default function KpiRow({ block, onOpenCitation }) {
  const kpis = Array.isArray(block?.kpis) ? block.kpis.filter(Boolean) : [];
  const citations = Array.isArray(block?.citations) ? block.citations : [];
  if (!kpis.length) return null;

  return (
    <div className="rb-kpi-row" data-kind="kpi_row">
      <div className="rb-kpi-grid">
        {kpis.map((kpi, i) => (
          <KpiTile key={kpi?.label ? `${kpi.label}-${i}` : i} kpi={kpi} />
        ))}
      </div>
      {citations.length ? (
        <div className="rb-kpi-cites">
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      <style jsx>{`
        .rb-kpi-row {
          display: flex;
          flex-direction: column;
          gap: var(--s-3);
        }
        .rb-kpi-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
          gap: var(--s-2);
        }
        .rb-kpi-tile {
          position: relative;
          background: var(--canvas);
          border: 1px solid var(--hairline);
          border-radius: var(--r-md);
          padding: var(--s-3) var(--s-4) var(--s-3);
          display: flex;
          flex-direction: column;
          gap: var(--s-1);
          min-width: 0;
          overflow: hidden;
        }
        .rb-kpi-value {
          display: flex;
          align-items: baseline;
          flex-wrap: wrap;
          gap: 4px;
          color: var(--ink);
        }
        .rb-kpi-num {
          font-size: var(--t-title);
          font-weight: 600;
          line-height: 1.05;
          letter-spacing: -0.02em;
          font-variant-numeric: tabular-nums;
        }
        .rb-kpi-unit-inline {
          font-size: var(--t-subtitle);
          font-weight: 600;
          color: var(--ink-2);
          letter-spacing: -0.01em;
        }
        .rb-kpi-unit-word {
          font-size: var(--t-xs);
          font-weight: 500;
          color: var(--ink-3);
          text-transform: lowercase;
          align-self: center;
        }
        .rb-kpi-delta {
          font-size: var(--t-sm);
          font-weight: 600;
          line-height: 1.1;
          font-variant-numeric: tabular-nums;
        }
        .rb-kpi-label {
          font-size: var(--t-xs);
          font-weight: 500;
          color: var(--ink-4);
          text-transform: uppercase;
          letter-spacing: 0.04em;
          margin-top: 2px;
        }
        .rb-kpi-spark {
          margin-top: var(--s-1);
          width: 100%;
          height: 22px;
          opacity: 0.85;
        }
        .rb-kpi-cites {
          display: flex;
          flex-wrap: wrap;
          gap: 4px;
        }
      `}</style>
    </div>
  );
}
