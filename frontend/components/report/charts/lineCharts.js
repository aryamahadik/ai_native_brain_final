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

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  chartPalette, withAlpha, cleanLabel, fmtTime,
  CHART_FONTS, CHART_TNUM, fmtCompact,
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

/* tiny chevron (popover open/close) + check (active item) glyphs, currentColor. */
const CARET_ICON = (
  <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true">
    <path d="M4 6 L8 10 L12 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const CHECK_ICON = (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <path d="M3 8.5 L6.5 12 L13 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function chartIcon(type) {
  return CHART_ICONS[type] || CHART_ICONS.table;
}
export function chartTypeLabel(type) {
  return TYPE_LABEL[type] || cleanLabel(String(type || '').replace(/_/g, ' '));
}

/* recharts draws to SVG/canvas and can't read CSS custom properties at draw time,
   so chart text size — like color via vizTheme — is resolved to the app's type
   SCALE here. ONE definition shared with catCharts via CHART_FONTS so every chart
   in the report reads at one size. Numerics carry tabular-nums so figures align. */
const FONT = {
  tick: CHART_FONTS.tick, label: CHART_FONTS.axisLabel,
  tipLabel: CHART_FONTS.tipLabel, tipBody: CHART_FONTS.tipBody,
};
const TNUM = CHART_TNUM;
const TIP_RADIUS = 11; // matches --r-md popover radius for chart tooltips

/* ── shared recharts tooltip (mirrors ImpactCharts so the report reads as one) ── */
function tooltipProps(c) {
  return {
    cursor: { stroke: withAlpha(c.muted, 0.35), strokeWidth: 1, strokeDasharray: '3 3' },
    contentStyle: {
      background: c.panel,
      border: `1px solid ${c.border}`,
      borderRadius: TIP_RADIUS,
      fontSize: FONT.tipBody,
      color: c.text,
      boxShadow: 'var(--shadow-pop)',
      padding: '8px 12px',
      fontVariantNumeric: TNUM,
    },
    labelStyle: { color: c.muted, fontSize: FONT.tipLabel, marginBottom: 2 },
    itemStyle: { color: c.text, fontSize: FONT.tipBody },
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
        background: c.panel, border: `1px solid ${c.border}`, borderRadius: 'var(--r-md, 11px)',
        padding: '8px 12px', maxWidth: 280, boxShadow: 'var(--shadow-pop)',
      }}
    >
      <div style={{ color: c.muted, fontSize: FONT.tipLabel, marginBottom: 2, fontVariantNumeric: TNUM }}>
        {fmtTime(row.time)}{row.source ? ` · ${row.source}` : ''}
      </div>
      <div style={{ color: c.text, fontSize: FONT.tipBody, fontWeight: 600, fontVariantNumeric: TNUM }}>
        {row.value}
        {row.isPivot && row.pivot ? (
          <span style={{ color: c.accent, fontWeight: 600, marginLeft: 6 }}>
            · {cleanLabel(row.pivot.replace(/_/g, ' '))}
          </span>
        ) : null}
      </div>
      {row.label ? (
        <div style={{ color: c.muted, fontSize: FONT.tipLabel, marginTop: 3, lineHeight: 1.35 }}>
          {row.label.length > 120 ? `${row.label.slice(0, 120)}…` : row.label}
        </div>
      ) : null}
    </div>
  );
}

/* Shared axes/grid so every curve variant lines up identically. Tuned for the
   narrow chat column: faint horizontal-only gridlines (a calm dashed dot), a
   roomy minTickGap so the time axis never crowds at ~480px, compact y-numbers
   (1.2k) in a slim gutter, and a quiet upright y-axis caption ABOVE the axis
   (recharts' rotated insideLeft label collides with ticks in a slim column). */
function dateTickFmt(showTime) {
  return (v) => {
    const iso = new Date(v).toISOString();
    if (showTime) return fmtTime(iso);
    // date-only is shorter → fits more ticks on a narrow axis.
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso.slice(5, 10)
      : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };
}

function axes(c, rows, opts = {}) {
  const { showTime = false } = opts;
  const domain = rows.length
    ? [rows[0].t, rows[rows.length - 1].t]
    : ['dataMin', 'dataMax'];
  return (
    <>
      <CartesianGrid strokeDasharray="1 6" stroke={c.grid} vertical={false} />
      <XAxis
        type="number"
        dataKey="t"
        domain={domain}
        scale="time"
        tickFormatter={dateTickFmt(showTime)}
        tick={{ fill: c.axis, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }}
        axisLine={false}
        tickLine={false}
        tickMargin={8}
        minTickGap={48}
        padding={{ left: 6, right: 10 }}
      />
      <YAxis
        type="number"
        allowDecimals={false}
        tickFormatter={fmtCompact}
        tick={{ fill: c.axis, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }}
        axisLine={false}
        tickLine={false}
        width={28}
        tickMargin={5}
      />
    </>
  );
}

/* A quiet upright axis caption rendered as plain HTML above the chart (NOT a
   rotated recharts label, which overlaps ticks in a slim column). Sentence-case,
   muted — it tells the reader what the y-axis measures without eating gutter. */
function AxisCaption({ label }) {
  if (!label) return null;
  return <div className="rb-line-ycap">{cleanLabel(label)}</div>;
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
        r={3.5}
        fill={c.accent}
        stroke={c.canvas}
        strokeWidth={1.75}
        isFront
      />
    ));
}

/* Deploy / change markers from encoding.annotations[].at (annotated_line only).
   In the narrow column 9 dashed lines with text labels turn to mush, so each
   marker is a quiet vertical hairline topped with a small diamond — no crowded
   text (the curve tooltip + the timeline carry the detail). A single small
   "deploys" caption sits over the first marker so the reader knows what they are. */
function AnnotationLines({ annotations, c }) {
  if (!Array.isArray(annotations) || !annotations.length) return null;
  const valid = annotations
    .map((a) => (a?.at ? new Date(a.at).getTime() : NaN))
    .filter((ts) => !Number.isNaN(ts));
  return valid.map((ts, idx) => (
    <ReferenceLine
      key={`ann-${idx}`}
      x={ts}
      stroke={withAlpha(c.fail, 0.5)}
      strokeWidth={1}
      strokeDasharray="3 4"
      label={
        idx === 0
          ? {
            value: valid.length > 1 ? `${valid.length} changes` : 'change',
            position: 'insideTopLeft',
            fill: withAlpha(c.fail, 0.9),
            fontSize: FONT.tick,
            offset: 6,
          }
          : undefined
      }
    />
  ));
}

/* Roomy margins: top for pivot/annotation labels, right so the last tick + curve
   end aren't clipped, modest left/bottom (the y-gutter width lives on the YAxis).
   Top is just enough for the activeDot/pivot halo — kept tight so a sparse or
   time-clustered curve doesn't leave a hollow band above it. */
const MARGIN = { top: 8, right: 12, bottom: 2, left: 0 };
const CHART_H = 152; // small + supporting — a curve that reads quieter than the prose

/* Show the clock on the x-axis only when the whole series fits inside ~3 days;
   over a longer span, dates alone are clearer and pack more ticks. */
function spansHours(rows) {
  if (rows.length < 2) return true;
  const ts = rows.map((r) => r.t).filter((n) => Number.isFinite(n));
  if (ts.length < 2) return true;
  return (Math.max(...ts) - Math.min(...ts)) <= 3 * 24 * 3600 * 1000;
}

/* One styled HTML shell around every curve: the y-axis caption + the responsive
   chart, so all four variants share identical padding and the de-bordered canvas
   look. .rb-line-* CSS is injected once (LineStyle), mirroring catCharts. */
function LineShell({ yLabel, height = CHART_H, children }) {
  return (
    <div className="rb-linechart">
      <LineStyle />
      <AxisCaption label={yLabel} />
      <ResponsiveContainer width="100%" height={height}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

/* The curve renders FULLY on mount (no recharts draw-on animation). The draw-on
   (stroke-dasharray) animation is fragile here — inside the woven flow the chart
   re-renders mid-animation (parent rise + canvas key), which froze the curve as an
   11px stub and left the plot looking empty. The entrance motion comes from the
   canvas fade + the section rise; the line itself is always whole = CERTAIN. */
const LINE_CURVE = {
  type: 'monotone',
  dataKey: 'value',
  strokeWidth: 1.75,
  dot: false,
  isAnimationActive: false,
};

export function LineChartView({ data }) {
  const rows = useSeries(data);
  const c = chartPalette();
  return (
    <LineShell yLabel={data?.y_label}>
      <LineChart data={rows} margin={MARGIN}>
        {axes(c, rows, { showTime: spansHours(rows) })}
        <Tooltip content={<CurveTooltip c={c} />} {...tooltipProps(c)} />
        <Line
          {...LINE_CURVE}
          stroke={c.accent}
          activeDot={{ r: 3.5, fill: c.accent, stroke: c.canvas, strokeWidth: 1.75 }}
        />
        <PivotDots rows={rows} c={c} />
      </LineChart>
    </LineShell>
  );
}

export function AnnotatedLineChartView({ data, encoding }) {
  const rows = useSeries(data);
  const c = chartPalette();
  return (
    <LineShell yLabel={data?.y_label} height={CHART_H + 10}>
      <LineChart data={rows} margin={{ ...MARGIN, top: 14 }}>
        {axes(c, rows, { showTime: spansHours(rows) })}
        <Tooltip content={<CurveTooltip c={c} />} {...tooltipProps(c)} />
        <AnnotationLines annotations={encoding?.annotations} c={c} />
        <Line
          {...LINE_CURVE}
          stroke={c.accent}
          activeDot={{ r: 3.5, fill: c.accent, stroke: c.canvas, strokeWidth: 1.75 }}
        />
        <PivotDots rows={rows} c={c} />
      </LineChart>
    </LineShell>
  );
}

export function AreaChartView({ data }) {
  const rows = useSeries(data);
  const c = chartPalette();
  const gid = useId().replace(/[:]/g, '');
  const fillId = `rb-area-${gid}`;
  return (
    <LineShell yLabel={data?.y_label}>
      <AreaChart data={rows} margin={MARGIN}>
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={withAlpha(c.accent, 0.30)} />
            <stop offset="100%" stopColor={withAlpha(c.accent, 0.01)} />
          </linearGradient>
        </defs>
        {axes(c, rows, { showTime: spansHours(rows) })}
        <Tooltip content={<CurveTooltip c={c} />} {...tooltipProps(c)} />
        <Area
          {...LINE_CURVE}
          stroke={c.accent}
          fill={`url(#${fillId})`}
          activeDot={{ r: 3.5, fill: c.accent, stroke: c.canvas, strokeWidth: 1.75 }}
        />
        <PivotDots rows={rows} c={c} />
      </AreaChart>
    </LineShell>
  );
}

export function StepChartView({ data }) {
  const rows = useSeries(data);
  const c = chartPalette();
  return (
    <LineShell yLabel={data?.y_label}>
      <LineChart data={rows} margin={MARGIN}>
        {axes(c, rows, { showTime: spansHours(rows) })}
        <Tooltip content={<CurveTooltip c={c} />} {...tooltipProps(c)} />
        <Line
          {...LINE_CURVE}
          type="stepAfter"
          stroke={c.accent}
          activeDot={{ r: 3.5, fill: c.accent, stroke: c.canvas, strokeWidth: 1.75 }}
        />
        <PivotDots rows={rows} c={c} />
      </LineChart>
    </LineShell>
  );
}

/* ── one-shot CSS for the line-chart shell (injected once, like catCharts) ── */
const LINE_STYLE_ID = 'rb-linecharts-style';
const LINE_STYLE_CSS = `
.rb-linechart { width: 100%; }
/* the y-axis caption sits at the EXACT prose/title left edge (margin-left 0) so
   nothing reads offset by a hair; a small bottom gap separates it from the plot. */
.rb-line-ycap {
  font-size: 10px; font-weight: 500; color: var(--ink-4);
  letter-spacing: -0.002em; margin: 0 0 var(--s-1, 4px) 0; line-height: 1.25;
}
/* recharts focus outlines off — the report drives focus from its own controls. */
.rb-linechart .recharts-surface:focus,
.rb-linechart .recharts-wrapper:focus { outline: none; }
`;
function LineStyle() {
  if (typeof document !== 'undefined' && !document.getElementById(LINE_STYLE_ID)) {
    const el = document.createElement('style');
    el.id = LINE_STYLE_ID;
    el.textContent = LINE_STYLE_CSS;
    document.head.appendChild(el);
  }
  return null;
}

/* ════════════════════════════════════════════════════════════════
   ChartSwitcher — ONE quiet ghost icon-button (active chart glyph +
   caret) that opens a small popover menu of [type, ...alternatives].
   Picking an option re-renders the SAME data as that type; the active
   one is checked. Click-outside / Escape closes. This collapses the
   old noisy pill-row into a single tasteful, top-right control.

   Controlled: the parent (ChartBlock) holds `active` and feeds the
   already-filtered `types` (only real renderers + an honest Table).
   Styling (.rb-switch-*) lives in ChartBlock's styled-jsx (tokened).
   ════════════════════════════════════════════════════════════════ */
export function ChartSwitcher({ types, active, onPick }) {
  const list = Array.isArray(types) ? types.filter(Boolean) : [];
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuId = useId();

  const close = useCallback((refocus) => {
    setOpen(false);
    if (refocus && triggerRef.current) triggerRef.current.focus();
  }, []);

  // close on click-outside + Escape while open (a lightweight popover, no portal).
  useEffect(() => {
    if (!open) return undefined;
    const onDocPointer = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(true);
      }
    };
    document.addEventListener('mousedown', onDocPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  if (list.length < 2) return null; // nothing to switch between

  const pick = (t) => {
    if (t !== active) onPick?.(t);
    close(true);
  };

  return (
    <div className="rb-switcher" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="rb-switch-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Chart type: ${chartTypeLabel(active)}. Change view`}
        title="Change chart view"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="rb-switch-glyph">{chartIcon(active)}</span>
        <span className="rb-switch-lbl">{chartTypeLabel(active)}</span>
        <span className="rb-switch-caret">{CARET_ICON}</span>
      </button>

      {open ? (
        <div className="rb-switch-menu" role="menu" id={menuId} aria-label="Chart type">
          {list.map((t) => {
            const on = t === active;
            return (
              <button
                key={t}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                className={`rb-switch-item${on ? ' rb-switch-item--on' : ''}`}
                onClick={() => pick(t)}
              >
                <span className="rb-switch-item-ic">{chartIcon(t)}</span>
                <span className="rb-switch-item-lbl">{chartTypeLabel(t)}</span>
                <span className="rb-switch-item-check">{on ? CHECK_ICON : null}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Scoped styles live WITH the component (not :global in ChartBlock) so they
          reliably attach to these elements — the popover is a real vertical menu. */}
      <style jsx>{`
        .rb-switcher { position: relative; flex-shrink: 0; }
        .rb-switch-trigger {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 4px 9px;
          border: 1px solid var(--hairline);
          border-radius: var(--r-pill, 999px);
          background: transparent;
          color: var(--ink-3);
          font-size: var(--t-xs);
          font-weight: 550;
          line-height: 1;
          cursor: pointer;
          white-space: nowrap;
          transition: background var(--dur-1, .15s) var(--ease, ease),
                      border-color var(--dur-1, .15s) var(--ease, ease),
                      color var(--dur-1, .15s) var(--ease, ease);
        }
        .rb-switch-trigger:hover,
        .rb-switch-trigger[aria-expanded='true'] {
          color: var(--ink);
          background: var(--pearl);
          border-color: var(--ink-4);
        }
        .rb-switch-trigger:focus-visible { outline: none; box-shadow: var(--ring); }
        .rb-switch-glyph { display: inline-flex; color: inherit; }
        .rb-switch-glyph :global(svg) { width: 14px; height: 14px; display: block; }
        .rb-switch-lbl { letter-spacing: -0.005em; }
        .rb-switch-caret { display: inline-flex; color: var(--ink-4); transition: transform var(--dur-1, .15s) var(--ease, ease); }
        .rb-switch-caret :global(svg) { width: 11px; height: 11px; display: block; }
        .rb-switch-trigger[aria-expanded='true'] .rb-switch-caret { transform: rotate(180deg); }

        .rb-switch-menu {
          position: absolute;
          top: calc(100% + 6px);
          /* Anchored to the trigger's RIGHT edge and extends leftward, so the menu
             opens directly under its button and can never spill off the right of a
             narrow chat column. (The head keeps the trigger pinned top-right, so
             "right:0 of .rb-switcher" == "under the trigger".) */
          right: 0;
          left: auto;
          z-index: var(--z-dropdown, 300);
          min-width: 184px;
          max-width: min(240px, 84vw);
          display: flex;
          flex-direction: column;
          gap: 1px;
          padding: 5px;
          /* canonical popover: canvas card + hairline + the product pop shadow. */
          background: var(--canvas);
          border: 1px solid var(--hairline);
          border-radius: var(--r-md, 11px);
          box-shadow: var(--shadow-pop);
          transform-origin: top right;
          animation: rb-switch-pop var(--dur-1, .15s) var(--ease-out, ease) both;
        }
        @keyframes rb-switch-pop {
          from { opacity: 0; transform: translateY(-4px) scale(.98); }
          to   { opacity: 1; transform: none; }
        }
        .rb-switch-item {
          display: flex;
          align-items: center;
          gap: 9px;
          width: 100%;
          padding: 7px 10px;
          border: 0;
          border-radius: var(--r-sm, 8px);
          background: transparent;
          color: var(--ink-2);
          font-size: var(--t-sm);
          font-weight: 500;
          line-height: 1.2;
          text-align: left;
          cursor: pointer;
          transition: background var(--dur-1, .15s) var(--ease, ease), color var(--dur-1, .15s) var(--ease, ease);
        }
        .rb-switch-item:hover,
        .rb-switch-item:focus-visible { outline: none; background: var(--hairline-soft); color: var(--ink); }
        .rb-switch-item--on { color: var(--accent); background: var(--accent-weak); }
        .rb-switch-item-ic { display: inline-flex; flex: 0 0 auto; color: var(--ink-4); width: 16px; justify-content: center; }
        .rb-switch-item-ic :global(svg) { width: 14px; height: 14px; display: block; }
        .rb-switch-item--on .rb-switch-item-ic { color: var(--accent); }
        .rb-switch-item-lbl { flex: 1 1 auto; white-space: nowrap; }
        .rb-switch-item-check { display: inline-flex; flex: 0 0 auto; color: var(--accent); width: 14px; justify-content: center; }
        .rb-switch-item-check :global(svg) { width: 13px; height: 13px; display: block; }
        @media (prefers-reduced-motion: reduce) {
          .rb-switch-menu { animation: none; }
          .rb-switch-caret { transition: none; }
        }
      `}</style>
    </div>
  );
}
