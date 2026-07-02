'use client';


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
const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' };
const SOLID = { fill: 'currentColor', stroke: 'none' };

export const CHART_ICONS = {
  line: (
    <></>
  ),
  annotated_line: (
    <></>
  ),
  area: (
    <></>
  ),
  step: (
    <></>
  ),
  bar: (
    <></>
  ),
  grouped_bar: (
    <></>
  ),
  stacked_bar: (
    <></>
  ),
  column: (
    <></>
  ),
  donut: (
    <></>
  ),
  funnel: (
    <></>
  ),
  lollipop: (
    <></>
  ),
  table: (
    <></>
  ),
};

const TYPE_LABEL = {
  line: 'Line', annotated_line: 'Annotated line', area: 'Area', step: 'Step',
  bar: 'Bar', grouped_bar: 'Grouped bar', stacked_bar: 'Stacked bar', column: 'Column',
  donut: 'Donut', funnel: 'Funnel', lollipop: 'Lollipop', table: 'Table',
};

const CARET_ICON = (
  <></>
);
const CHECK_ICON = (
  <></>
);

export function chartIcon(type) {
  return CHART_ICONS[type] || CHART_ICONS.table;
}
export function chartTypeLabel(type) {
  return TYPE_LABEL[type] || cleanLabel(String(type || '').replace(/_/g, ' '));
}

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
      
    >
      <div >
        {fmtTime(row.time)}{row.source ? ` · ${row.source}` : ''}
      </div>
      <div >
        {row.value}
        {row.isPivot && row.pivot ? (
          <span >
            · {cleanLabel(row.pivot.replace(/_/g, ' '))}
          </span>
        ) : null}
      </div>
      {row.label ? (
        <div >
          {row.label.length > 120 ? `${row.label.slice(0, 120)}…` : row.label}
        </div>
      ) : null}
    </div>
  );
}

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
        width={34}
        tickMargin={6}
      />
    </>
  );
}

/* A quiet upright axis caption rendered as plain HTML above the chart (NOT a
   rotated recharts label, which overlaps ticks in a slim column). Sentence-case,
   muted — it tells the reader what the y-axis measures without eating gutter. */
function AxisCaption({ label }) {
  if (!label) return null;
  return <div >{cleanLabel(label)}</div>;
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
   end aren't clipped, modest left/bottom (the y-gutter width lives on the YAxis). */
const MARGIN = { top: 14, right: 14, bottom: 2, left: 0 };
const CHART_H = 248; // comfortable, not tall — keeps the narrow report scannable

/* Show the clock on the x-axis only when the whole series fits inside ~3 days;
   over a longer span, dates alone are clearer and pack more ticks. */
function spansHours(rows) {
  if (rows.length < 2) return true;
  const ts = rows.map((r) => r.t).filter((n) => Number.isFinite(n));
  if (ts.length < 2) return true;
  return (Math.max(...ts) - Math.min(...ts)) <= 3 * 24 * 3600 * 1000;
}

function LineShell({ yLabel, height = CHART_H, children }) {
  return (
    <div >
<AxisCaption label={yLabel} />
      <ResponsiveContainer width="100%" height={height}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

const LINE_CURVE = {
  type: 'monotone',
  dataKey: 'value',
  strokeWidth: 2.25,
  dot: false,
  isAnimationActive: true,
  animationDuration: 460,
};

export function LineChartView({ data }) {
  return null;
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
          activeDot={{ r: 4.5, fill: c.accent, stroke: c.canvas, strokeWidth: 2 }}
        />
        <PivotDots rows={rows} c={c} />
      </LineChart>
    </LineShell>
  );
}

export function AnnotatedLineChartView({ data, encoding }) {
  return null;
  const rows = useSeries(data);
  const c = chartPalette();
  return (
    <LineShell yLabel={data?.y_label} height={CHART_H + 14}>
      <LineChart data={rows} margin={{ ...MARGIN, top: 24 }}>
        {axes(c, rows, { showTime: spansHours(rows) })}
        <Tooltip content={<CurveTooltip c={c} />} {...tooltipProps(c)} />
        <AnnotationLines annotations={encoding?.annotations} c={c} />
        <Line
          {...LINE_CURVE}
          stroke={c.accent}
          activeDot={{ r: 4.5, fill: c.accent, stroke: c.canvas, strokeWidth: 2 }}
        />
        <PivotDots rows={rows} c={c} />
      </LineChart>
    </LineShell>
  );
}

export function AreaChartView({ data }) {
  return null;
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
          activeDot={{ r: 4.5, fill: c.accent, stroke: c.canvas, strokeWidth: 2 }}
        />
        <PivotDots rows={rows} c={c} />
      </AreaChart>
    </LineShell>
  );
}

export function StepChartView({ data }) {
  return null;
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
          activeDot={{ r: 4.5, fill: c.accent, stroke: c.canvas, strokeWidth: 2 }}
        />
        <PivotDots rows={rows} c={c} />
      </LineChart>
    </LineShell>
  );
}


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
    <div  ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Chart type: ${chartTypeLabel(active)}. Change view`}
        title="Change chart view"
        onClick={() => setOpen((v) => !v)}
      >
        <span >{chartIcon(active)}</span>
        <span >{chartTypeLabel(active)}</span>
        <span >{CARET_ICON}</span>
      </button>

      {open ? (
        <div  role="menu" id={menuId} aria-label="Chart type">
          {list.map((t) => {
            const on = t === active;
            return (
              <button
                key={t}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                
                onClick={() => pick(t)}
              >
                <span >{chartIcon(t)}</span>
                <span >{chartTypeLabel(t)}</span>
                <span >{on ? CHECK_ICON : null}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Scoped styles live WITH the component (not :global in ChartBlock) so they
          reliably attach to these elements — the popover is a real vertical menu. */}
      <></>
    </div>
  );
}
