'use client';

import { useEffect, useRef, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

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

/* A "%" / plain-symbol unit rides on the number; a word unit (e.g. "slack") is a
   source caption, not a math suffix — render that separately, never glued on. */
function isInlineUnit(unit) {
  if (!unit) return false;
  const u = String(unit).trim();
  return u.length <= 2 && !/[a-z]{2,}/i.test(u);
}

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
    <></>
  );
}

function KpiTile({ kpi }) {
  const numeric = typeof kpi?.value === 'number' && !Number.isNaN(kpi.value);
  const inlineUnit = isInlineUnit(kpi?.unit);
  const captionUnit = !inlineUnit && kpi?.unit ? String(kpi.unit).trim() : '';
  const display = useCountUp(numeric ? kpi.value : 0, numeric);
  const color = intentColor(kpi?.intent);
  const spark = sparkColor(kpi?.intent);

  const valueText = numeric ? fmtNumber(display) : (kpi?.value ?? '');
  const hasDelta = kpi?.delta !== null && kpi?.delta !== undefined && kpi?.delta !== '';
  const deltaNum = typeof kpi?.delta === 'number' ? kpi.delta : null;
  const deltaSign = deltaNum !== null && deltaNum > 0 ? '+' : '';

  const valueClass = numeric ? 'rb-metric rb-kpi-num' : 'rb-kpi-num rb-kpi-num--text';

  return (
    <div >
      <div >
        <span >{valueText}</span>
        {inlineUnit ? <span >{String(kpi.unit).trim()}</span> : null}
        {/* delta rides INSIDE the value row (a small chip), so every tile is
            exactly [value][label] and labels align across the row. Numeric deltas
            are percentages here, so always suffix % (never the value's own unit).
            On a tight tile the row may wrap → the delta drops to the next line
            rather than jamming into the number. */}
        {hasDelta ? (
          <span  >
            {deltaNum !== null ? `${deltaSign}${fmtNumber(deltaNum)}%` : cleanLabel(String(kpi.delta))}
          </span>
        ) : null}
      </div>
      {/* A word unit (e.g. "github" / "slack") is a SOURCE caption, not a math
          suffix — render it on the label line under the value so the value row
          stays clean and labels line up across tiles. */}
      {(kpi?.label || captionUnit) ? (
        <div >
          {kpi?.label ? <span >{cleanLabel(kpi.label)}</span> : null}
          {captionUnit ? <span >{cleanLabel(captionUnit)}</span> : null}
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

  return (
    <div  data-kind="kpi_row">
      <div >
        {kpis.map((kpi, i) => (
          <KpiTile key={kpi?.label ? `${kpi.label}-${i}` : i} kpi={kpi} />
        ))}
      </div>{/* number row — no bordered tiles, no dividers; grid whitespace separates the metrics */}
      {citations.length ? (
        <div >
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      {/* GLOBAL: the styled elements live in the KpiTile sub-component, so a
          scoped <style jsx> never attaches its hash to them. The rb-kpi-* names
          are unique to this block, so global is safe and reliable. */}
      <></>
    </div>
  );
}
