'use client';

/**
 * Time-series chart renderers for ChartBlock (the chart-core lane).
 *
 *   block.chart.type ∈ { line, annotated_line, area, step }
 *   data = { series:[{ time, value, label, source, ref, integration, is_pivot, pivot }], y_label }
 *   encoding = { x:"time", y:"value", color:"source"|"integration", annotations:[{at:ISO,label}] }
 *
 * All four render the SAME series — only the recharts mark + the deploy-marker /
 * pivot emphasis differ, so the ChartSwitcher can swap freely with no data reshape.
 * annotated_line draws a ReferenceLine at every `encoding.annotations[].at` (the
 * deploy / change markers) and highlights any pivot points on the curve.
 *
 * Charts can't read CSS custom properties at draw time, so colors come from
 * vizTheme (chartPalette / intColor / withAlpha) which resolve the live tokens.
 */

import { useMemo } from 'react';
import {
  Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  chartPalette, withAlpha, cleanLabel, fmtTime,
} from '@/components/viz/vizTheme';

/* ── small inline glyphs for the switcher menu (one per chart type) ─────────── */
/* Sprite icons don't map cleanly to chart kinds, so keep a tight bespoke set.
   currentColor → tracks the button's ink, so dark/light both work. */
const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' };
const SOLID = { fill: 'currentColor', stroke: 'none' };

export const CHART_ICONS = {
  line: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M2 11 L6 6 L9 9 L14 3" {...STROKE} />
    </svg>
  ),
  annotated_line: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M2 11 L6 6 L9 9 L14 3" {...STROKE} />
      <path d="M10 1 L10 13" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2 2" />
    </svg>
  ),
  area: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M2 11 L6 6 L9 9 L14 3 L14 14 L2 14 Z" fill="currentColor" fillOpacity="0.28" stroke="none" />
      <path d="M2 11 L6 6 L9 9 L14 3" {...STROKE} />
    </svg>
  ),
  step: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M2 12 L6 12 L6 7 L10 7 L10 3 L14 3" {...STROKE} />
    </svg>
  ),
  bar: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="2" y="9" width="3" height="5" {...SOLID} />
      <rect x="6.5" y="5" width="3" height="9" {...SOLID} />
      <rect x="11" y="2" width="3" height="12" {...SOLID} />
    </svg>
  ),
  grouped_bar: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="2" y="6" width="2.4" height="8" {...SOLID} />
      <rect x="5" y="9" width="2.4" height="5" fill="currentColor" fillOpacity="0.5" stroke="none" />
      <rect x="9.4" y="3" width="2.4" height="11" {...SOLID} />
      <rect x="12.4" y="7" width="2.4" height="7" fill="currentColor" fillOpacity="0.5" stroke="none" />
    </svg>
  ),
  stacked_bar: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="4" y="8" width="8" height="6" {...SOLID} />
      <rect x="4" y="4" width="8" height="4" fill="currentColor" fillOpacity="0.5" stroke="none" />
    </svg>
  ),
  column: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="2" y="2" width="9" height="2.6" {...SOLID} />
      <rect x="2" y="6.7" width="6" height="2.6" {...SOLID} />
      <rect x="2" y="11.4" width="12" height="2.6" {...SOLID} />
    </svg>
  ),
  donut: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M8 2.4 A5.6 5.6 0 0 1 13.4 9" fill="none" stroke="currentColor" strokeWidth="3" opacity="0.45" />
    </svg>
  ),
  funnel: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M2 3 L14 3 L10 8 L10 13 L6 13 L6 8 Z" {...SOLID} />
    </svg>
  ),
  lollipop: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M3 14 L3 7" {...STROKE} /><circle cx="3" cy="5" r="2" {...SOLID} />
      <path d="M8 14 L8 5" {...STROKE} /><circle cx="8" cy="3" r="2" {...SOLID} />
      <path d="M13 14 L13 9" {...STROKE} /><circle cx="13" cy="7" r="2" {...SOLID} />
    </svg>
  ),
  table: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="2" y="3" width="12" height="10" rx="1.5" {...STROKE} />
      <path d="M2 6.5 L14 6.5 M7 3 L7 13" {...STROKE} />
    </svg>
  ),
};

const TYPE_LABEL = {
  line: 'Line', annotated_line: 'Annotated line', area: 'Area', step: 'Step',
  bar: 'Bar', grouped_bar: 'Grouped bar', stacked_bar: 'Stacked bar', column: 'Column',
  donut: 'Donut', funnel: 'Funnel', lollipop: 'Lollipop', table: 'Table',
};

export function chartIcon(type) {
  return CHART_ICONS[type] || CHART_ICONS.table;
}
export function chartTypeLabel(type) {
  return TYPE_LABEL[type] || cleanLabel(String(type || '').replace(/_/g, ' '));
}

/* ── shared recharts tooltip (mirrors ImpactCharts so the report reads as one) ── */
function tooltipProps(c) {
  return {
    cursor: { stroke: withAlpha(c.muted, 0.35), strokeWidth: 1, strokeDasharray: '3 3' },
    contentStyle: {
      background: c.panel,
      border: `1px solid ${c.border}`,
      borderRadius: 11,
      fontSize: 12,
      color: c.text,
      boxShadow: '0 8px 24px rgba(0,0,0,.28)',
      padding: '8px 12px',
    },
    labelStyle: { color: c.muted, fontSize: 11, marginBottom: 2 },
    itemStyle: { color: c.text },
  };
}

/* Normalize the series into chart rows once: a numeric time axis (recharts wants
   numbers for an even time scale), a cleaned label, and a flag for pivots. */
function useSeries(data) {
  return useMemo(() => {
    const series = Array.isArray(data?.series) ? data.series : [];
    return series.map((d, i) => {
      const t = d?.time ? new Date(d.time).getTime() : NaN;
      return {
        i,
        time: d?.time ?? null,
        t: Number.isNaN(t) ? i : t,
        value: typeof d?.value === 'number' ? d.value : Number(d?.value) || 0,
        label: cleanLabel(d?.label || ''),
        source: d?.source || d?.integration || '',
        ref: d?.ref || null,
        isPivot: !!d?.is_pivot,
        pivot: d?.pivot || null,
      };
    });
  }, [data]);
}

function CurveTooltip({ active, payload, c }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div
      style={{
        background: c.panel, border: `1px solid ${c.border}`, borderRadius: 11,
        padding: '8px 12px', maxWidth: 280, boxShadow: '0 8px 24px rgba(0,0,0,.28)',
      }}
    >
      <div style={{ color: c.muted, fontSize: 11, marginBottom: 2 }}>
        {fmtTime(row.time)}{row.source ? ` · ${row.source}` : ''}
      </div>
      <div style={{ color: c.text, fontSize: 12, fontWeight: 600 }}>
        {row.value}
        {row.isPivot && row.pivot ? (
          <span style={{ color: c.accent, fontWeight: 600, marginLeft: 6 }}>
            · {cleanLabel(row.pivot.replace(/_/g, ' '))}
          </span>
        ) : null}
      </div>
      {row.label ? (
        <div style={{ color: c.muted, fontSize: 11, marginTop: 3, lineHeight: 1.35 }}>
          {row.label.length > 120 ? `${row.label.slice(0, 120)}…` : row.label}
        </div>
      ) : null}
    </div>
  );
}

/* Shared axes/grid so every curve variant lines up identically. */
function axes(c, rows, yLabel) {
  const domain = rows.length
    ? [rows[0].t, rows[rows.length - 1].t]
    : ['dataMin', 'dataMax'];
  return (
    <>
      <CartesianGrid strokeDasharray="2 5" stroke={c.grid} vertical={false} />
      <XAxis
        type="number"
        dataKey="t"
        domain={domain}
        scale="time"
        tickFormatter={(v) => fmtTime(new Date(v).toISOString())}
        tick={{ fill: c.axis, fontSize: 10 }}
        axisLine={false}
        tickLine={false}
        minTickGap={36}
      />
      <YAxis
        type="number"
        allowDecimals={false}
        tick={{ fill: c.axis, fontSize: 10 }}
        axisLine={false}
        tickLine={false}
        width={36}
        label={
          yLabel
            ? { value: cleanLabel(yLabel), angle: -90, position: 'insideLeft', fill: c.muted, fontSize: 10, style: { textAnchor: 'middle' } }
            : undefined
        }
      />
    </>
  );
}

/* Pivot dots — the first_signal / change / impact moments on the curve. */
function PivotDots({ rows, c }) {
  return rows
    .filter((r) => r.isPivot)
    .map((r) => (
      <ReferenceDot
        key={`pivot-${r.i}`}
        x={r.t}
        y={r.value}
        r={4.5}
        fill={c.accent}
        stroke={c.canvas}
        strokeWidth={2}
        isFront
      />
    ));
}

/* Deploy / change markers from encoding.annotations[].at (annotated_line only). */
function AnnotationLines({ annotations, c }) {
  if (!Array.isArray(annotations)) return null;
  return annotations.map((a, idx) => {
    const ts = a?.at ? new Date(a.at).getTime() : NaN;
    if (Number.isNaN(ts)) return null;
    return (
      <ReferenceLine
        key={`ann-${idx}`}
        x={ts}
        stroke={withAlpha(c.fail, 0.7)}
        strokeWidth={1.25}
        strokeDasharray="4 3"
        label={{
          value: cleanLabel(a.label ? a.label.slice(0, 22) : 'marker'),
          position: 'top',
          fill: c.fail,
          fontSize: 9,
          angle: 0,
        }}
      />
    );
  });
}

const MARGIN = { top: 18, right: 18, bottom: 4, left: 4 };

export function LineChartView({ data }) {
  const rows = useSeries(data);
  const c = chartPalette();
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={rows} margin={MARGIN}>
        {axes(c, rows, data?.y_label)}
        <Tooltip content={<CurveTooltip c={c} />} {...tooltipProps(c)} />
        <Line
          type="monotone"
          dataKey="value"
          stroke={c.accent}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, fill: c.accent, stroke: c.canvas, strokeWidth: 2 }}
          isAnimationActive
          animationDuration={420}
        />
        <PivotDots rows={rows} c={c} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function AnnotatedLineChartView({ data, encoding }) {
  const rows = useSeries(data);
  const c = chartPalette();
  return (
    <ResponsiveContainer width="100%" height={272}>
      <LineChart data={rows} margin={{ ...MARGIN, top: 26 }}>
        {axes(c, rows, data?.y_label)}
        <Tooltip content={<CurveTooltip c={c} />} {...tooltipProps(c)} />
        <AnnotationLines annotations={encoding?.annotations} c={c} />
        <Line
          type="monotone"
          dataKey="value"
          stroke={c.accent}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, fill: c.accent, stroke: c.canvas, strokeWidth: 2 }}
          isAnimationActive
          animationDuration={420}
        />
        <PivotDots rows={rows} c={c} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function AreaChartView({ data }) {
  const rows = useSeries(data);
  const c = chartPalette();
  return (
    <ResponsiveContainer width="100%" height={260}>
      <AreaChart data={rows} margin={MARGIN}>
        <defs>
          <linearGradient id="rb-area-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={withAlpha(c.accent, 0.34)} />
            <stop offset="100%" stopColor={withAlpha(c.accent, 0.02)} />
          </linearGradient>
        </defs>
        {axes(c, rows, data?.y_label)}
        <Tooltip content={<CurveTooltip c={c} />} {...tooltipProps(c)} />
        <Area
          type="monotone"
          dataKey="value"
          stroke={c.accent}
          strokeWidth={2}
          fill="url(#rb-area-fill)"
          activeDot={{ r: 4, fill: c.accent, stroke: c.canvas, strokeWidth: 2 }}
          isAnimationActive
          animationDuration={420}
        />
        <PivotDots rows={rows} c={c} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function StepChartView({ data }) {
  const rows = useSeries(data);
  const c = chartPalette();
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={rows} margin={MARGIN}>
        {axes(c, rows, data?.y_label)}
        <Tooltip content={<CurveTooltip c={c} />} {...tooltipProps(c)} />
        <Line
          type="stepAfter"
          dataKey="value"
          stroke={c.accent}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, fill: c.accent, stroke: c.canvas, strokeWidth: 2 }}
          isAnimationActive
          animationDuration={420}
        />
        <PivotDots rows={rows} c={c} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/* ════════════════════════════════════════════════════════════════
   ChartSwitcher — a tiny icon menu of [type, ...alternatives] that
   re-renders the SAME data as the chosen type. Owned here (chart-core)
   and imported by ChartBlock. Controlled: parent holds the active type.
   ════════════════════════════════════════════════════════════════ */
export function ChartSwitcher({ types, active, onPick }) {
  const list = Array.isArray(types) ? types.filter(Boolean) : [];
  if (list.length < 2) return null; // nothing to switch between
  return (
    <div className="rb-switcher" role="group" aria-label="Chart type">
      {list.map((t) => {
        const on = t === active;
        return (
          <button
            key={t}
            type="button"
            className={`rb-switch-btn${on ? ' rb-switch-btn--on' : ''}`}
            aria-pressed={on}
            title={chartTypeLabel(t)}
            onClick={() => onPick?.(t)}
          >
            <span className="rb-switch-ic">{chartIcon(t)}</span>
            <span className="rb-switch-lbl">{chartTypeLabel(t)}</span>
          </button>
        );
      })}
    </div>
  );
}
