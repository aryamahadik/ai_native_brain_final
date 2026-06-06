'use client';

/* ────────────────────────────────────────────────────────────────────────
   Categorical chart renderers for ChartBlock.

   Each renderer is `({ data, encoding, citations, onOpenCitation }) => JSX`
   and renders ONLY what the block carries — defensive `?.`/defaults, never
   invents a series. ChartBlock dispatches on `block.chart.type` and passes
   `block.chart.data` + `block.chart.encoding` (and the block's citations).

   Exports (the dispatch contract — see catCharts stub header + AGENT_BRIEF):
     BarChartView · GroupedBarChartView · StackedBarChartView · ColumnChartView
     DonutChartView · FunnelChartView · LollipopChartView · TableView

   Colors come from vizTheme so the charts track the live Apple theme in both
   dark + light; the surrounding chrome uses Apple tokens via CSS variables.
   ──────────────────────────────────────────────────────────────────────── */

import {
  Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  chartPalette, intColor, withAlpha, cleanLabel,
  CHART_FONTS, CHART_TNUM, fmtCompact, truncLabel,
} from '@/components/viz/vizTheme';

/* ── one-shot CSS (keyframes + reduced-motion guard) injected once ── */
const STYLE_ID = 'rb-catcharts-style';
const STYLE_CSS = `
/* the chart card chrome (.rb-chart), title (.rb-title), reason (.rb-reason) and the
   citation footer (.rb-foot) are owned by ChartBlock; the cat renderers are BARE
   inside .rb-chart-canvas — matching the lineCharts renderers. Tabular numerics +
   the app type scale (--t-sm/--t-xs) everywhere figures or labels appear. */
.rb-chart-empty {
  color: var(--ink-4); font-size: var(--t-sm, 14px);
  padding: var(--s-6, 32px) var(--s-4, 16px); text-align: center;
}
/* ── donut: plot (with center total) + a values key, side-by-side, stacking in a
   very narrow column so the legend never crushes the ring. ── */
.rb-donut {
  display: flex; flex-wrap: wrap; align-items: center;
  gap: var(--s-4, 16px) var(--s-5, 24px); padding: var(--s-1, 4px) 0;
}
.rb-donut-plot { position: relative; flex: 1 1 200px; min-width: 180px; }
.rb-donut-center {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; pointer-events: none; gap: 1px;
}
.rb-donut-total {
  font-size: var(--t-subtitle, 21px); font-weight: 700; color: var(--ink);
  letter-spacing: -0.018em; font-variant-numeric: tabular-nums; line-height: 1.05;
}
.rb-donut-totlbl { font-size: var(--t-2xs, 11px); color: var(--ink-4); font-weight: 500; }
.rb-donut-key {
  flex: 1 1 160px; min-width: 150px; list-style: none; margin: 0; padding: 0;
  display: flex; flex-direction: column; gap: var(--s-2, 8px);
}
.rb-donut-keyrow { display: flex; align-items: center; gap: var(--s-2, 8px); min-width: 0; }
.rb-donut-swatch { width: 9px; height: 9px; border-radius: 3px; flex: 0 0 auto; }
.rb-donut-keylbl {
  flex: 1 1 auto; min-width: 0; color: var(--ink-2); font-size: var(--t-sm, 14px);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.rb-donut-keyval {
  flex: 0 0 auto; color: var(--ink); font-size: var(--t-sm, 14px); font-weight: 600;
  font-variant-numeric: tabular-nums;
}

/* bespoke SVG funnel */
.rb-funnel { display: flex; flex-direction: column; gap: var(--s-1, 4px); padding: var(--s-1, 4px) 0; }
.rb-funnel-row { display: flex; align-items: center; gap: var(--s-3, 12px); }
.rb-funnel-bar-wrap { flex: 1; min-width: 0; position: relative; height: 34px; }
.rb-funnel-bar {
  height: 100%; border-radius: var(--r-sm, 8px); display: flex; align-items: center;
  padding: 0 var(--s-3, 12px); color: #fff; font-variant-numeric: tabular-nums;
  font-size: var(--t-sm, 14px); font-weight: 600; white-space: nowrap;
  transform-origin: left center; animation: rb-funnel-grow var(--dur-3, .42s) var(--ease-out, ease) both;
}
@keyframes rb-funnel-grow { from { transform: scaleX(.4); opacity: 0; } to { transform: none; opacity: 1; } }
.rb-funnel-label { width: 30%; min-width: 88px; max-width: 200px; color: var(--ink-2); font-size: var(--t-sm, 14px); line-height: 1.3; }
.rb-funnel-drop {
  width: 56px; text-align: right; font-size: var(--t-xs, 12px);
  color: var(--ink-4); font-variant-numeric: tabular-nums;
}
.rb-funnel-drop b { color: var(--danger); font-weight: 600; }
/* universal small table — sentence-case muted heads (.rb-label rhythm), ink-2 body. */
.rb-table-wrap { overflow-x: auto; }
.rb-table { width: 100%; border-collapse: collapse; font-size: var(--t-sm, 14px); font-variant-numeric: tabular-nums; }
.rb-table th, .rb-table td {
  text-align: left; padding: 7px var(--s-3, 12px);
  border-bottom: 1px solid var(--hairline); white-space: nowrap;
}
.rb-table th { color: var(--ink-3); font-weight: 600; font-size: var(--t-xs, 12px); letter-spacing: -0.005em; }
.rb-table td { color: var(--ink); }
.rb-table td.rb-num { text-align: right; font-variant-numeric: tabular-nums; color: var(--ink-2); }
.rb-table tr:last-child td { border-bottom: none; }
.rb-table-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 7px; vertical-align: -1px; }
@media (prefers-reduced-motion: reduce) {
  .rb-funnel-bar { animation: none !important; }
}
`;

function Style() {
  if (typeof document !== 'undefined' && !document.getElementById(STYLE_ID)) {
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLE_CSS;
    document.head.appendChild(el);
  }
  return null;
}

/* recharts draws to SVG/canvas (no live CSS vars), so chart text size — like color
   via vizTheme — is resolved to the app's type SCALE here. ONE shared definition
   (CHART_FONTS) keeps every chart in the report at one size. Numerics carry
   tabular-nums so figures align in the narrow chat column. */
const FONT = {
  tick: CHART_FONTS.tick, label: CHART_FONTS.axisLabel, legend: CHART_FONTS.legend,
  tipLabel: CHART_FONTS.tipLabel, tipBody: CHART_FONTS.tipBody,
};
const TNUM = CHART_TNUM;

/* ── recharts tooltip styled to the theme (mirrors ImpactCharts) ── */
function tooltipProps(c) {
  return {
    cursor: { fill: withAlpha(c.muted, 0.08) },
    contentStyle: {
      background: c.panel,
      border: `1px solid ${c.border}`,
      borderRadius: 'var(--r-md, 11px)',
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

/* shared legend → app type scale + theme ink, tabular for any numeric label, with
   a little top breathing room so it doesn't kiss the plot in the narrow column. */
const legendStyle = (c) => ({
  fontSize: FONT.legend, color: c.muted, fontVariantNumeric: TNUM,
  paddingTop: 6, lineHeight: 1.4,
});

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/* Accept a category/value collection in any shape the backend emits:
   data.rows[{label,value}] | data.series[{label/name/source/...,count/value}]
   | data.series[[label,value]] | data.stages[[label,count]] → [{label,value}]. */
function toCatRows(data, encoding) {
  if (!data) return [];
  const xKey = encoding?.x;
  const yKey = encoding?.y;
  const pick = (o) => {
    const label =
      o.label ?? o.name ?? o.source ?? o.category ?? o.entity ?? o.stage ??
      (xKey && o[xKey] != null ? o[xKey] : undefined);
    const value =
      o.value ?? o.count ?? o.failures ?? o.total ??
      (yKey && o[yKey] != null ? o[yKey] : undefined);
    return { label: cleanLabel(label ?? ''), value: num(value), integration: o.integration };
  };
  const fromArr = (arr) =>
    (Array.isArray(arr) ? arr : [])
      .map((o) => {
        if (Array.isArray(o)) return { label: cleanLabel(o[0] ?? ''), value: num(o[1]) };
        if (o && typeof o === 'object') return pick(o);
        return null;
      })
      .filter((r) => r && r.label !== '');
  if (Array.isArray(data.rows)) return fromArr(data.rows);
  if (Array.isArray(data.series)) return fromArr(data.series);
  if (Array.isArray(data.stages)) return fromArr(data.stages);
  if (Array.isArray(data)) return fromArr(data);
  return [];
}

function Empty() {
  return <div className="rb-chart-empty">No data to plot.</div>;
}

// ChartBlock owns the chart chrome: the on-canvas wrapper (.rb-chart), the title
// (.rb-title) + reason (.rb-reason), and the end-of-block citation footer (.rb-foot).
// It mounts a cat renderer BARE inside .rb-chart-canvas — exactly like the lineCharts
// renderers. So Frame only injects the one-shot stylesheet; no outer card, no nested
// .rb-chart, and NO citation row here (that would double the chips ChartBlock draws).
function Frame({ children }) {
  return (
    <>
      <Style />
      {children}
    </>
  );
}

/* ════════════════════════════════════════════════════════════════════════
   BAR — sorted horizontal bars. data.rows[{label,value}] / series tuples.
   ════════════════════════════════════════════════════════════════════════ */
export function BarChartView({ data, encoding, citations, onOpenCitation }) {
  const rows = toCatRows(data, encoding)
    .slice()
    .sort((a, b) => b.value - a.value);
  if (!rows.length) return <Frame><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  // comfortable per-row height (bar + breathing room) so bars never crush together.
  const h = Math.max(132, rows.length * 44 + 16);
  // label gutter sized to the content but capped so the bars keep most of the width
  // in a slim column; long names ellipsize and the full text lives in the tooltip.
  const longest = rows.reduce((m, r) => Math.max(m, r.label.length), 0);
  const labelW = Math.min(168, Math.max(76, longest * 6.6 + 8));
  const maxChars = Math.max(10, Math.round((labelW - 8) / 6.6));
  return (
    <Frame>
      <ResponsiveContainer width="100%" height={h}>
        <BarChart data={rows} layout="vertical" margin={{ left: 2, right: 28, top: 4, bottom: 2 }} barCategoryGap="28%">
          <CartesianGrid strokeDasharray="1 6" stroke={c.grid} horizontal={false} />
          <XAxis
            type="number"
            tick={{ fill: c.axis, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
            tickFormatter={fmtCompact}
            tickMargin={6}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={labelW}
            tick={{ fill: c.text, fontSize: FONT.tick }}
            axisLine={false}
            tickLine={false}
            tickMargin={6}
            tickFormatter={(s) => truncLabel(s, maxChars)}
          />
          <Tooltip {...tip} cursor={{ fill: withAlpha(c.muted, 0.06) }} />
          <Bar dataKey="value" name="Count" fill={c.accent} radius={[0, 5, 5, 0]} barSize={16} isAnimationActive>
            <LabelList
              dataKey="value"
              position="right"
              offset={8}
              fill={c.muted}
              fontSize={FONT.tick}
              style={{ fontVariantNumeric: TNUM }}
              formatter={(v) => fmtCompact(v)}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </Frame>
  );
}

/* LOLLIPOP — a horizontal-bar variant (thin stems + dots), same data path. */
export function LollipopChartView({ data, encoding, citations, onOpenCitation }) {
  const rows = toCatRows(data, encoding)
    .slice()
    .sort((a, b) => b.value - a.value);
  if (!rows.length) return <Frame><Empty /></Frame>;
  const c = chartPalette();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Frame>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2, 8px)', padding: '2px 0' }}>
        {rows.map((r) => (
          <div key={r.label} style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3, 12px)' }}>
            <div
              style={{
                width: '32%', minWidth: 96, maxWidth: 200, color: 'var(--ink-2)', fontSize: 'var(--t-sm, 14px)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}
              title={r.label}
            >
              {r.label}
            </div>
            <div style={{ flex: 1, position: 'relative', height: 14, display: 'flex', alignItems: 'center' }}>
              <div style={{ height: 2, width: `${(r.value / max) * 100}%`, background: withAlpha(c.accent, 0.45), borderRadius: 2 }} />
              <span style={{ width: 11, height: 11, borderRadius: '50%', background: c.accent, marginLeft: -2, flex: '0 0 auto', boxShadow: `0 0 0 3px ${withAlpha(c.accent, 0.16)}` }} />
            </div>
            <div style={{ width: 48, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--ink)', fontSize: 'var(--t-sm, 14px)', fontWeight: 600 }}>
              {r.value}
            </div>
          </div>
        ))}
      </div>
    </Frame>
  );
}

/* COLUMN — vertical bars (same data as bar, rotated). */
export function ColumnChartView({ data, encoding, citations, onOpenCitation }) {
  const rows = toCatRows(data, encoding);
  if (!rows.length) return <Frame><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  const angled = rows.length > 4;
  return (
    <Frame>
      <ResponsiveContainer width="100%" height={248}>
        <BarChart data={rows} margin={{ left: 0, right: 10, top: 12, bottom: angled ? 6 : 4 }} barCategoryGap="24%">
          <CartesianGrid strokeDasharray="1 6" stroke={c.grid} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: c.text, fontSize: FONT.tick }}
            axisLine={false}
            tickLine={false}
            interval={0}
            angle={angled ? -22 : 0}
            textAnchor={angled ? 'end' : 'middle'}
            height={angled ? 54 : 26}
            tickMargin={8}
            tickFormatter={(s) => truncLabel(s, angled ? 12 : 16)}
          />
          <YAxis
            tick={{ fill: c.axis, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
            tickFormatter={fmtCompact}
            width={32}
            tickMargin={6}
          />
          <Tooltip {...tip} cursor={{ fill: withAlpha(c.muted, 0.06) }} />
          <Bar dataKey="value" name="Count" fill={c.accent} radius={[5, 5, 0, 0]} maxBarSize={52} isAnimationActive>
            <LabelList
              dataKey="value"
              position="top"
              offset={6}
              fill={c.muted}
              fontSize={FONT.tick}
              style={{ fontVariantNumeric: TNUM }}
              formatter={(v) => fmtCompact(v)}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </Frame>
  );
}

/* ════════════════════════════════════════════════════════════════════════
   GROUPED / STACKED BAR — version cohort.
   data.rows[{version, failure_pct, failures, total, classified_total}]
   → failure vs success bars per version; high-failure version highlighted red.
   ════════════════════════════════════════════════════════════════════════ */
/* Pivot a flat list of [version, outcome, count] cells into one cohort row per
   version (failures vs successes). The fixture emits this triple shape under
   `cells` (Conversion by release cohort) and `series` (Failures by release
   version); `neutral`/unclassified counts are kept out of the failure-rate
   denominator so failPct mirrors the backend's failures/classified math. */
function cohortFromCells(cells) {
  const order = [];
  const byVer = new Map();
  for (const cell of cells) {
    if (!Array.isArray(cell)) continue;
    const version = cleanLabel(cell[0] ?? '');
    if (version === '') continue;
    const outcome = String(cell[1] ?? '').toLowerCase();
    const count = num(cell[2]);
    if (!byVer.has(version)) {
      byVer.set(version, { version, failures: 0, successes: 0, classified: 0, total: 0 });
      order.push(version);
    }
    const row = byVer.get(version);
    row.total += count;
    if (outcome === 'failure' || outcome === 'failed' || outcome === 'error') {
      row.failures += count;
      row.classified += count;
    } else if (outcome === 'success' || outcome === 'successful' || outcome === 'ok' || outcome === 'passed') {
      row.successes += count;
      row.classified += count;
    }
    // neutral / unclassified → counted in total only, never the failPct denominator.
  }
  return order.map((v) => {
    const r = byVer.get(v);
    const failPct = r.classified ? (r.failures / r.classified) * 100 : 0;
    return { version: r.version, failures: r.failures, successes: r.successes, failPct, total: r.total };
  });
}

function toCohort(data) {
  // ① flat [version, outcome, count] triples (data.cells, or data.series of tuples).
  if (Array.isArray(data?.cells) && data.cells.length) {
    return cohortFromCells(data.cells);
  }
  const tupleSrc = Array.isArray(data?.series) && data.series.some((r) => Array.isArray(r))
    ? data.series
    : (Array.isArray(data?.rows) && data.rows.some((r) => Array.isArray(r)) ? data.rows : null);
  if (tupleSrc) {
    return cohortFromCells(tupleSrc);
  }

  // ② one object per version with pre-aggregated fields (data.rows / data.series).
  const rows = Array.isArray(data?.rows) ? data.rows : (Array.isArray(data?.series) ? data.series : []);
  return rows
    .map((r) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
      const version = cleanLabel(r.version ?? r.label ?? r.name ?? '');
      const failures = num(r.failures);
      // "success" denominator = the CLASSIFIED total (the portion with an outcome),
      // not the raw event total — matches the backend's failure_pct.
      const denom = r.classified_total != null ? num(r.classified_total) : num(r.total);
      const successes = Math.max(0, denom - failures);
      const failPct = r.failure_pct != null ? num(r.failure_pct) : (denom ? (failures / denom) * 100 : 0);
      return { version, failures, successes, failPct, total: num(r.total) };
    })
    .filter((r) => r && r.version !== '');
}

function CohortBars({ data, encoding, citations, onOpenCitation, stacked }) {
  const rows = toCohort(data);
  if (!rows.length) return <Frame><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  // the worst release (highest failure %) gets the danger emphasis.
  const worstPct = Math.max(...rows.map((r) => r.failPct));
  const stackId = stacked ? 'cohort' : undefined;
  return (
    <Frame>
      <ResponsiveContainer width="100%" height={Math.max(212, rows.length * 60 + 56)}>
        <BarChart data={rows} margin={{ left: 0, right: 12, top: 12, bottom: 4 }} barCategoryGap="26%">
          <CartesianGrid strokeDasharray="1 6" stroke={c.grid} vertical={false} />
          <XAxis dataKey="version" tick={{ fill: c.text, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }} axisLine={false} tickLine={false} interval={0} tickMargin={8} />
          <YAxis tick={{ fill: c.axis, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }} axisLine={false} tickLine={false} allowDecimals={false} tickFormatter={fmtCompact} width={32} tickMargin={6} />
          <Tooltip {...tip} cursor={{ fill: withAlpha(c.muted, 0.06) }} />
          <Legend wrapperStyle={legendStyle(c)} iconType="circle" iconSize={8} />
          <Bar dataKey="failures" name="Failures" stackId={stackId} radius={stacked ? [0, 0, 0, 0] : [5, 5, 0, 0]} maxBarSize={46} isAnimationActive>
            {rows.map((r) => (
              // the worst release's failure bar is the loud red; the rest a calmer danger tint.
              <Cell key={r.version} fill={r.failPct >= worstPct && worstPct > 0 ? c.fail : withAlpha(c.fail, 0.55)} />
            ))}
          </Bar>
          <Bar dataKey="successes" name="Successful" stackId={stackId} fill={c.success} radius={[5, 5, 0, 0]} maxBarSize={46} isAnimationActive />
        </BarChart>
      </ResponsiveContainer>
    </Frame>
  );
}

export function GroupedBarChartView(props) {
  return <CohortBars {...props} stacked={false} />;
}

export function StackedBarChartView(props) {
  return <CohortBars {...props} stacked />;
}

/* ════════════════════════════════════════════════════════════════════════
   DONUT — PieChart innerRadius. data.series[{source|integration,count}]
   OR data.series[[label,value]]. Slice color = intColor(integration) when an
   integration is present, else the categorical palette.
   ════════════════════════════════════════════════════════════════════════ */
function toDonut(data, encoding) {
  if (!data) return [];
  const arr = Array.isArray(data.series) ? data.series : (Array.isArray(data.rows) ? data.rows : (Array.isArray(data) ? data : []));
  return arr
    .map((o, i) => {
      if (Array.isArray(o)) return { name: cleanLabel(o[0] ?? ''), value: num(o[1]), integration: null, i };
      if (o && typeof o === 'object') {
        const name = cleanLabel(o.source ?? o.label ?? o.name ?? o.category ?? o.integration ?? (encoding?.x && o[encoding.x]) ?? '');
        const value = num(o.count ?? o.value ?? (encoding?.y && o[encoding.y]));
        return { name, value, integration: o.integration || null, i };
      }
      return null;
    })
    .filter((d) => d && d.name !== '' && d.value > 0);
}

const DONUT_PALETTE = (c) => [c.accent, c.fail, c.success, c.neutral, c.muted];

export function DonutChartView({ data, encoding, citations, onOpenCitation }) {
  const slices = toDonut(data, encoding);
  if (!slices.length) return <Frame><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  const pal = DONUT_PALETTE(c);
  const colorOf = (s, idx) => (s.integration ? intColor(s.integration) : pal[idx % pal.length]);
  const total = slices.reduce((sum, s) => sum + (s.value || 0), 0);
  // Donut on the left, a clean key with values on the right — wrapping to a stacked
  // layout in a very narrow column. The hole carries the TOTAL so the chart answers
  // "how many" at a glance without reading the legend.
  return (
    <Frame>
      <div className="rb-donut">
        <div className="rb-donut-plot">
          <ResponsiveContainer width="100%" height={188}>
            <PieChart>
              <Pie
                data={slices}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={54}
                outerRadius={82}
                paddingAngle={slices.length > 1 ? 2 : 0}
                stroke={c.canvas}
                strokeWidth={2}
                isAnimationActive
              >
                {slices.map((s, idx) => (
                  <Cell key={`${s.name}-${idx}`} fill={colorOf(s, idx)} />
                ))}
              </Pie>
              <Tooltip {...tip} />
            </PieChart>
          </ResponsiveContainer>
          <div className="rb-donut-center" aria-hidden="true">
            <span className="rb-donut-total">{fmtCompact(total)}</span>
            <span className="rb-donut-totlbl">total</span>
          </div>
        </div>
        <ul className="rb-donut-key">
          {slices.map((s, idx) => (
            <li key={`${s.name}-${idx}`} className="rb-donut-keyrow">
              <span className="rb-donut-swatch" style={{ background: colorOf(s, idx) }} />
              <span className="rb-donut-keylbl" title={s.name}>{s.name}</span>
              <span className="rb-donut-keyval">{fmtCompact(s.value)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Frame>
  );
}

/* ════════════════════════════════════════════════════════════════════════
   FUNNEL — bespoke clean SVG/HTML funnel (recharts FunnelChart loses the
   drop %, which is the point of a funnel). Accepts:
     data.stages[[label,count]]  |  data{steps[],labels[],counts[]}
   Each row is a centered bar scaled to the MAX stage; drop % vs prior stage.
   ════════════════════════════════════════════════════════════════════════ */
function toFunnel(data) {
  if (!data) return [];
  if (Array.isArray(data.stages) && data.stages.length) {
    return data.stages
      .map((s) => (Array.isArray(s) ? { label: cleanLabel(s[0] ?? ''), value: num(s[1]) } : null))
      .filter(Boolean);
  }
  if (Array.isArray(data.labels) && Array.isArray(data.counts)) {
    return data.labels.map((l, i) => ({ label: cleanLabel(l ?? ''), value: num(data.counts[i]) }));
  }
  if (Array.isArray(data.rows)) {
    return data.rows
      .map((r) => (r && typeof r === 'object' ? { label: cleanLabel(r.label ?? r.stage ?? ''), value: num(r.value ?? r.count) } : null))
      .filter(Boolean);
  }
  return [];
}

export function FunnelChartView({ data, encoding, citations, onOpenCitation }) {
  const stages = toFunnel(data);
  if (!stages.length) return <Frame><Empty /></Frame>;
  const c = chartPalette();
  const max = Math.max(1, ...stages.map((s) => s.value));
  return (
    <Frame>
      <div className="rb-funnel">
        {stages.map((s, i) => {
          const prev = i > 0 ? stages[i - 1].value : null;
          const drop = prev != null && prev > 0 ? Math.round(((prev - s.value) / prev) * 100) : null;
          const pct = Math.max(0.06, s.value / max); // keep a sliver visible
          // hue shifts accent → danger as the funnel narrows (intensity of fall-off).
          const t = stages.length > 1 ? i / (stages.length - 1) : 0;
          const fill = i === stages.length - 1 ? c.success : withAlpha(c.accent, 1 - t * 0.35);
          return (
            <div className="rb-funnel-row" key={`${s.label}-${i}`}>
              <span className="rb-funnel-label" title={s.label}>{s.label}</span>
              <div className="rb-funnel-bar-wrap">
                <div
                  className="rb-funnel-bar"
                  style={{ width: `${pct * 100}%`, background: fill, animationDelay: `${i * 70}ms` }}
                >
                  {s.value}
                </div>
              </div>
              <span className="rb-funnel-drop">
                {drop != null ? (
                  drop > 0 ? <><b>−{drop}%</b></> : <span style={{ color: 'var(--success)' }}>+{Math.abs(drop)}%</span>
                ) : '—'}
              </span>
            </div>
          );
        })}
      </div>
    </Frame>
  );
}

/* ════════════════════════════════════════════════════════════════════════
   TABLE — the universal fallback. Renders any rows/series/stages/cohort as a
   small Apple table. Used directly by ChartBlock when an alternative isn't
   implemented, so it must never crash on an unexpected shape.
   ════════════════════════════════════════════════════════════════════════ */
function toTable(data, encoding) {
  // Prefer the richest known shape; fall back to flat cat rows.
  if (Array.isArray(data?.rows) && data.rows.length && typeof data.rows[0] === 'object' && !Array.isArray(data.rows[0])) {
    const keys = Array.from(
      data.rows.reduce((set, r) => {
        Object.keys(r || {}).forEach((k) => set.add(k));
        return set;
      }, new Set()),
    );
    const cols = keys.map((k) => ({ key: k, label: cleanLabel(String(k).replace(/_/g, ' ')) }));
    return { cols, rows: data.rows.map((r) => ({ ...r })) };
  }
  if (Array.isArray(data?.series) && data.series.length && typeof data.series[0] === 'object' && !Array.isArray(data.series[0])) {
    const keys = Array.from(
      data.series.reduce((set, r) => {
        Object.keys(r || {}).forEach((k) => set.add(k));
        return set;
      }, new Set()),
    );
    const cols = keys.map((k) => ({ key: k, label: cleanLabel(String(k).replace(/_/g, ' ')) }));
    return { cols, rows: data.series.map((r) => ({ ...r })) };
  }
  // tuple shapes (series/stages/rows of [label,value]) → two columns.
  const cat = toCatRows(data, encoding);
  return {
    cols: [
      { key: 'label', label: cleanLabel(encoding?.x || 'Label') },
      { key: 'value', label: cleanLabel(encoding?.y || 'Value') },
    ],
    rows: cat.map((r) => ({ label: r.label, value: r.value, integration: r.integration })),
  };
}

const isNumericVal = (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));

export function TableView({ data, encoding, citations, onOpenCitation }) {
  const { cols, rows } = toTable(data, encoding);
  if (!cols.length || !rows.length) return <Frame><Empty /></Frame>;
  const firstKey = cols[0]?.key;
  return (
    <Frame>
      <div className="rb-table-wrap">
        <table className="rb-table">
          <thead>
            <tr>
              {cols.map((col) => (
                <th key={col.key}>{col.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>
                {cols.map((col) => {
                  const raw = r[col.key];
                  const numeric = col.key !== firstKey && isNumericVal(raw);
                  const show = raw == null ? '' : (typeof raw === 'object' ? JSON.stringify(raw) : cleanLabel(String(raw)));
                  return (
                    <td key={col.key} className={numeric ? 'rb-num' : undefined}>
                      {col.key === firstKey && r.integration ? (
                        <span className="rb-table-dot" style={{ background: intColor(r.integration) }} />
                      ) : null}
                      {show}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Frame>
  );
}

/* default export = the universal fallback, so a bad import still renders. */
export default TableView;
