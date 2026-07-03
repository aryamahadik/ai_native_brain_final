'use client';

import { useEffect, useRef, useState } from 'react';
import { cleanLabel } from '@/components/viz/vizTheme';
import { KPIs, KPI, Bars } from '@/components/atmos-ui';
import CiteChip from '../CiteChip';

const INTENT_COLOR = {
  bad: 'var(--danger)',
  good: 'var(--success)',
  warn: 'var(--warning, var(--warn))',
  warning: 'var(--warning, var(--warn))',
  neutral: 'var(--ink-3)',
};

function intentColor(intent) {
  return INTENT_COLOR[intent] || 'var(--ink-3)';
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

function KpiTile({ kpi, accent }) {
  const numeric = typeof kpi?.value === 'number' && !Number.isNaN(kpi.value);
  const inlineUnit = isInlineUnit(kpi?.unit);
  const captionUnit = !inlineUnit && kpi?.unit ? String(kpi.unit).trim() : '';
  const display = useCountUp(numeric ? kpi.value : 0, numeric);
  const color = intentColor(kpi?.intent);

  const valueText = numeric ? fmtNumber(display) : (kpi?.value ?? '');
  const hasDelta = kpi?.delta !== null && kpi?.delta !== undefined && kpi?.delta !== '';
  const deltaNum = typeof kpi?.delta === 'number' ? kpi.delta : null;
  const deltaSign = deltaNum !== null && deltaNum > 0 ? '+' : '';
  const deltaText = deltaNum !== null ? `${deltaSign}${fmtNumber(deltaNum)}%` : (hasDelta ? cleanLabel(String(kpi.delta)) : null);

  const sparkValues = Array.isArray(kpi?.spark)
    ? kpi.spark.filter((v) => typeof v === 'number' && !Number.isNaN(v))
    : [];

  const valueNode = (
    <span className="row gap2" style={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
      <span>{valueText}</span>
      {inlineUnit ? <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{String(kpi.unit).trim()}</span> : null}
      {hasDelta ? (
        <span
          className="mono"
          style={{ fontSize: 'var(--t-2xs)', color, fontWeight: 500 }}
        >
          {deltaText}
        </span>
      ) : null}
    </span>
  );

  const sub = (
    <>
      {captionUnit ? (
        <span className="faint mono" style={{ fontSize: 'var(--t-2xs)', display: 'block', marginTop: 2 }}>
          {cleanLabel(captionUnit)}
        </span>
      ) : null}
      {sparkValues.length >= 2 ? (
        <div style={{ marginTop: 'var(--s-2)' }}>
          <Bars values={sparkValues} w={3} gap={2} h={18} highlight={kpi?.intent && kpi.intent !== 'neutral' ? 1 : 0} />
        </div>
      ) : null}
    </>
  );

  return <KPI label={cleanLabel(kpi?.label)} value={valueNode} accent={accent} sub={sub} />;
}

export default function KpiRow({ block, onOpenCitation }) {
  const kpis = Array.isArray(block?.kpis) ? block.kpis.filter(Boolean) : [];
  const citations = Array.isArray(block?.citations) ? block.citations : [];
  if (!kpis.length) return null;

  // Exactly ONE hero number gets --accent (DESIGN-RULES §Orange discipline):
  // the first kpi carrying a "bad"/non-neutral intent, else the first kpi.
  const heroIdx = kpis.findIndex((k) => k?.intent && k.intent !== 'neutral');
  const accentIdx = heroIdx >= 0 ? heroIdx : 0;

  return (
    <div data-kind="kpi_row">
      <KPIs>
        {kpis.map((kpi, i) => (
          <KpiTile key={kpi?.label ? `${kpi.label}-${i}` : i} kpi={kpi} accent={i === accentIdx} />
        ))}
      </KPIs>

      {citations.length ? (
        <div className="row gap2" style={{ flexWrap: 'wrap', marginTop: 'var(--s-2)' }}>
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
