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
  Bar, BarChart, CartesianGrid, Cell, LabelList,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  chartPalette, intColor, categoryColor, withAlpha, cleanLabel,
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
  color: var(--ink-4); font-size: var(--t-xs, 12px);
  padding: var(--s-4, 16px) var(--s-3, 12px); text-align: center;
}
/* ── donut: a bespoke SVG ring (NOT recharts — recharts v3's <Pie> in a flex
   ResponsiveContainer renders an EMPTY surface here, so the ring was a smudge).
   The hand-rolled ring fills its box at any width, draws crisp arcs with semantic
   slice colors, and carries the TOTAL in the hole. Plot + values key sit
   side-by-side, stacking in a very narrow column so the key never crushes the
   ring. ── */
.rb-donut {
  display: flex; flex-wrap: wrap; align-items: center;
  gap: var(--s-3, 12px) var(--s-4, 16px);
  /* fill the figure measure so the donut aligns with the text + the other woven
     visuals on ONE right edge (no narrow cluster stranded with dead space to its
     right). The ring stays small (a supporting donut, not a hero); the key takes
     the remaining width with its values/percent right-aligned into a clean column
     at the shared right edge. */
  width: 100%;
}
.rb-donut-plot {
  position: relative; flex: 0 1 124px; min-width: 104px;
  /* hug the LEFT of the plot box (not centered) so the ring's left edge sits on
     the prose/figure left edge — no stray gap before the donut. */
  display: flex; align-items: center; justify-content: flex-start;
}
.rb-donut-svg { display: block; width: 100%; height: auto; max-width: 124px; overflow: visible; }
.rb-donut-arc { transform-origin: center; animation: rb-donut-in var(--dur-3, .42s) var(--ease-out, ease) both; }
@keyframes rb-donut-in { from { opacity: 0; } to { opacity: 1; } }
.rb-donut-center {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; pointer-events: none; gap: 1px;
}
.rb-donut-total {
  font-size: var(--t-lead, 19px); font-weight: 700; color: var(--ink);
  letter-spacing: -0.018em; font-variant-numeric: tabular-nums; line-height: 1.05;
}
.rb-donut-totlbl { font-size: 10px; color: var(--ink-4); font-weight: 500; }
.rb-donut-key {
  flex: 1 1 132px; min-width: 124px; list-style: none; margin: 0; padding: 0;
  display: flex; flex-direction: column; gap: var(--s-1, 4px);
}
.rb-donut-keyrow { display: flex; align-items: baseline; gap: 7px; min-width: 0; }
.rb-donut-swatch {
  width: 8px; height: 8px; border-radius: 2px; flex: 0 0 auto;
  position: relative; top: 1px;
}
.rb-donut-keylbl {
  flex: 1 1 auto; min-width: 0; color: var(--ink-2); font-size: var(--t-xs, 12px);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.rb-donut-keyval {
  flex: 0 0 auto; color: var(--ink); font-size: var(--t-xs, 12px); font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.rb-donut-keypct {
  flex: 0 0 auto; color: var(--ink-4); font-size: 10px;
  font-variant-numeric: tabular-nums; min-width: 28px; text-align: right;
}
@media (prefers-reduced-motion: reduce) {
  .rb-donut-arc { animation: none; }
}

/* ── cohort bars + a bespoke legend row (recharts <Legend> collapses the v3
   ResponsiveContainer surface to ~8px, so we draw our own). ── */
.rb-cohort { display: flex; flex-direction: column; gap: var(--s-1, 4px); }
.rb-legend {
  display: flex; flex-wrap: wrap; justify-content: center;
  gap: var(--s-1, 4px) var(--s-3, 12px); list-style: none; margin: 0; padding: 0;
}
.rb-legend-item {
  display: inline-flex; align-items: center; gap: 6px;
  color: var(--ink-4); font-size: 10.5px; line-height: 1.25;
}
.rb-legend-dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; }

/* bespoke SVG funnel — compact bars so it reads as a supporting strip, not a hero */
.rb-funnel { display: flex; flex-direction: column; gap: var(--s-1, 4px); padding: var(--s-1, 4px) 0; }
.rb-funnel-row { display: flex; align-items: center; gap: var(--s-2, 8px); }
/* the bar TRACK fills the row; the bar + its drop% sit INSIDE it as a flex pair so
   the delta hugs the END of the bar (aligned with the bar) instead of floating at
   the figure's far-right edge with a dead gap. The unused track to the right of a
   short stage is plain whitespace — the funnel's natural taper, no orphan number. */
.rb-funnel-bar-wrap { flex: 1; min-width: 0; height: 22px; display: flex; align-items: center; gap: var(--s-2, 8px); }
.rb-funnel-bar {
  height: 100%; border-radius: var(--r-xs, 5px); display: flex; align-items: center;
  padding: 0 var(--s-2, 8px); color: #fff; font-variant-numeric: tabular-nums;
  font-size: var(--t-xs, 12px); font-weight: 600; white-space: nowrap;
  flex: 0 0 auto; min-width: 26px; box-sizing: border-box;
  /* never fill the whole track: reserve room for the drop% that sits after the
     longest bar so it can hug the bar without spilling past the figure edge. */
  max-width: calc(100% - 60px);
  transform-origin: left center; animation: rb-funnel-grow var(--dur-3, .42s) var(--ease-out, ease) both;
}
@keyframes rb-funnel-grow { from { transform: scaleX(.4); opacity: 0; } to { transform: none; opacity: 1; } }
.rb-funnel-label { width: 30%; min-width: 80px; max-width: 180px; color: var(--ink-2); font-size: var(--t-xs, 12px); line-height: 1.25; }
.rb-funnel-drop {
  flex: 0 0 auto; font-size: 10px; white-space: nowrap;
  color: var(--ink-4); font-variant-numeric: tabular-nums;
}
.rb-funnel-drop b { color: var(--danger); font-weight: 600; }
/* universal small table — sentence-case muted heads (.rb-label rhythm), ink-2 body.
   Compact + quiet: a supporting data grid that reads smaller than the prose. */
.rb-table-wrap { overflow-x: auto; }
.rb-table { width: 100%; border-collapse: collapse; font-size: var(--t-xs, 12px); font-variant-numeric: tabular-nums; }
.rb-table th, .rb-table td {
  text-align: left; padding: 5px var(--s-3, 12px);
  border-bottom: 1px solid var(--hairline); white-space: nowrap;
}
.rb-table th { color: var(--ink-4); font-weight: 600; font-size: 10.5px; letter-spacing: -0.003em; }
.rb-table td { color: var(--ink-2); }
.rb-table td.rb-num { text-align: right; font-variant-numeric: tabular-nums; color: var(--ink-2); }
.rb-table tr:last-child td { border-bottom: none; }
.rb-table-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 6px; vertical-align: -1px; }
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
//
// NOTE: every recharts <Bar> here sets isAnimationActive={false}. Inside the woven
// flow the chart re-renders mid-animation (parent section rise + the canvas `key`),
// which left recharts v3 bars stuck as empty `recharts-inactive-bar` groups (an
// empty plot) and the line frozen as an 11px dasharray stub. Rendering marks fully
// on mount is CERTAIN; the entrance motion comes from the section rise + canvas fade.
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
/* Currency symbol for a chart `data.unit` (USD/$/EUR/…), or '' for non-money units. */
const CURRENCY_SYMBOL = { USD: '$', EUR: '€', GBP: '£', $: '$', '€': '€', '£': '£' };
function moneyFmt(unit) {
  const sym = CURRENCY_SYMBOL[String(unit || '').trim()];
  return sym ? (v) => `${sym}${fmtCompact(v)}` : fmtCompact;
}

export function BarChartView({ data, encoding, citations, onOpenCitation }) {
  const rows = toCatRows(data, encoding)
    .slice()
    .sort((a, b) => b.value - a.value);
  if (!rows.length) return <Frame><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  const vfmt = moneyFmt(data && data.unit);   // $-prefix when the bar carries money
  // tight per-row height — a supporting strip that reads smaller than a paragraph,
  // never a wall of fat bars (thin bar + a little breathing room per row).
  const h = Math.max(92, rows.length * 28 + 8);
  // label gutter sized to the content but capped tighter so the small bars keep
  // most of the slim column; long names ellipsize, full text lives in the tooltip.
  const longest = rows.reduce((m, r) => Math.max(m, r.label.length), 0);
  const labelW = Math.min(132, Math.max(64, longest * 5.8 + 6));
  const maxChars = Math.max(10, Math.round((labelW - 6) / 5.8));
  return (
    <Frame>
      <ResponsiveContainer width="100%" height={h}>
        <BarChart data={rows} layout="vertical" margin={{ left: 2, right: 24, top: 2, bottom: 2 }} barCategoryGap="34%">
          <CartesianGrid strokeDasharray="1 6" stroke={c.grid} horizontal={false} />
          <XAxis
            type="number"
            tick={{ fill: c.axis, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
            tickFormatter={vfmt}
            tickMargin={6}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={labelW}
            tick={{ fill: c.text, fontSize: FONT.tick }}
            axisLine={false}
            tickLine={false}
            tickMargin={5}
            tickFormatter={(s) => truncLabel(s, maxChars)}
          />
          <Tooltip {...tip} cursor={{ fill: withAlpha(c.muted, 0.06) }} formatter={(v) => vfmt(v)} />
          <Bar dataKey="value" name="Count" fill={c.accent} radius={[0, 4, 4, 0]} barSize={11} isAnimationActive={false}>
            <LabelList
              dataKey="value"
              position="right"
              offset={6}
              fill={c.muted}
              fontSize={FONT.tick}
              style={{ fontVariantNumeric: TNUM }}
              formatter={(v) => vfmt(v)}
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
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-1, 4px)', padding: '1px 0' }}>
        {rows.map((r) => (
          <div key={r.label} style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2, 8px)' }}>
            <div
              style={{
                width: '32%', minWidth: 88, maxWidth: 180, color: 'var(--ink-2)', fontSize: 'var(--t-xs, 12px)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}
              title={r.label}
            >
              {r.label}
            </div>
            <div style={{ flex: 1, position: 'relative', height: 11, display: 'flex', alignItems: 'center' }}>
              <div style={{ height: 2, width: `${(r.value / max) * 100}%`, background: withAlpha(c.accent, 0.45), borderRadius: 2 }} />
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: c.accent, marginLeft: -2, flex: '0 0 auto', boxShadow: `0 0 0 2.5px ${withAlpha(c.accent, 0.16)}` }} />
            </div>
            <div style={{ width: 40, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--ink)', fontSize: 'var(--t-xs, 12px)', fontWeight: 600 }}>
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
      <ResponsiveContainer width="100%" height={160}>
        <BarChart data={rows} margin={{ left: 0, right: 8, top: 10, bottom: angled ? 4 : 2 }} barCategoryGap="30%">
          <CartesianGrid strokeDasharray="1 6" stroke={c.grid} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: c.text, fontSize: FONT.tick }}
            axisLine={false}
            tickLine={false}
            interval={0}
            angle={angled ? -22 : 0}
            textAnchor={angled ? 'end' : 'middle'}
            height={angled ? 44 : 20}
            tickMargin={6}
            tickFormatter={(s) => truncLabel(s, angled ? 12 : 16)}
          />
          <YAxis
            tick={{ fill: c.axis, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
            tickFormatter={fmtCompact}
            width={28}
            tickMargin={5}
          />
          <Tooltip {...tip} cursor={{ fill: withAlpha(c.muted, 0.06) }} />
          <Bar dataKey="value" name="Count" fill={c.accent} radius={[4, 4, 0, 0]} maxBarSize={34} isAnimationActive={false}>
            <LabelList
              dataKey="value"
              position="top"
              offset={5}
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

function CohortBars({ data, stacked }) {
  const rows = toCohort(data);
  if (!rows.length) return <Frame><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  // the worst release (highest failure %) gets the danger emphasis.
  const worstPct = Math.max(...rows.map((r) => r.failPct));
  const stackId = stacked ? 'cohort' : undefined;
  // A BESPOKE legend below the plot (NOT recharts <Legend>): in recharts v3 the
  // <Legend> reserves layout inside the ResponsiveContainer and collapsed this
  // plot's SVG surface to ~8px (an empty chart). Our own row is token-styled,
  // collision-free, and lets the plot own its full height. Swatches carry the
  // SEMANTIC tones so "Failures" reads red and "Successful" green.
  return (
    <Frame>
      <div className="rb-cohort">
        <ResponsiveContainer width="100%" height={Math.max(132, rows.length * 40 + 24)}>
          <BarChart data={rows} margin={{ left: 0, right: 8, top: 10, bottom: 2 }} barCategoryGap="30%">
            <CartesianGrid strokeDasharray="1 6" stroke={c.grid} vertical={false} />
            <XAxis dataKey="version" tick={{ fill: c.text, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }} axisLine={false} tickLine={false} interval={0} tickMargin={6} />
            <YAxis tick={{ fill: c.axis, fontSize: FONT.tick, style: { fontVariantNumeric: TNUM } }} axisLine={false} tickLine={false} allowDecimals={false} tickFormatter={fmtCompact} width={28} tickMargin={5} />
            <Tooltip {...tip} cursor={{ fill: withAlpha(c.muted, 0.06) }} />
            <Bar dataKey="failures" name="Failures" stackId={stackId} fill={c.fail} radius={stacked ? [0, 0, 0, 0] : [4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false}>
              {rows.map((r) => (
                // the worst release's failure bar is the loud red; the rest a calmer danger tint.
                <Cell key={r.version} fill={r.failPct >= worstPct && worstPct > 0 ? c.fail : withAlpha(c.fail, 0.55)} />
              ))}
            </Bar>
            <Bar dataKey="successes" name="Successful" stackId={stackId} fill={c.success} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
        <ul className="rb-legend" aria-hidden="true">
          <li className="rb-legend-item">
            <span className="rb-legend-dot" style={{ background: c.fail }} />
            Failures
          </li>
          <li className="rb-legend-item">
            <span className="rb-legend-dot" style={{ background: c.success }} />
            Successful
          </li>
        </ul>
      </div>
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

/* Slice color, descending trust: an integration slice keeps its source hue; a
   semantic outcome (failure/neutral/success) gets its status tone; everything
   else walks a calm categorical palette. So a "failure" slice is danger-red and
   "success" green — never an arbitrary index (the old bug). */
const DONUT_PALETTE = (c) => [c.accent, c.warning, c.success, c.neutral, c.muted, c.fail];

/* One donut arc as an SVG path (outer arc CW, inner arc CCW) for a value's
   angular span. Angles in radians, 0 at 12 o'clock, clockwise. A tiny gap
   between slices reads as the recharts paddingAngle did. A near-full span (one
   slice = the whole ring) is drawn as two arcs so it doesn't collapse to a point. */
function arcPath(cx, cy, rOuter, rInner, a0, a1) {
  const pt = (r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const sweep = a1 - a0;
  // a full ring: stack two 180° arcs (a single 360° arc degenerates).
  if (sweep >= Math.PI * 2 - 1e-3) {
    const mid = a0 + Math.PI;
    return `${arcPath(cx, cy, rOuter, rInner, a0, mid)} ${arcPath(cx, cy, rOuter, rInner, mid, a1)}`;
  }
  const large = sweep > Math.PI ? 1 : 0;
  const [ox0, oy0] = pt(rOuter, a0);
  const [ox1, oy1] = pt(rOuter, a1);
  const [ix1, iy1] = pt(rInner, a1);
  const [ix0, iy0] = pt(rInner, a0);
  return [
    `M ${ox0.toFixed(2)} ${oy0.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${large} 1 ${ox1.toFixed(2)} ${oy1.toFixed(2)}`,
    `L ${ix1.toFixed(2)} ${iy1.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${large} 0 ${ix0.toFixed(2)} ${iy0.toFixed(2)}`,
    'Z',
  ].join(' ');
}

export function DonutChartView({ data, encoding }) {
  const slices = toDonut(data, encoding);
  if (!slices.length) return <Frame><Empty /></Frame>;
  const c = chartPalette();
  const pal = DONUT_PALETTE(c);
  let palIdx = 0;
  const colorOf = (s) => {
    if (s.integration) return intColor(s.integration);
    const sem = categoryColor(s.name, c);
    if (sem) return sem;
    const col = pal[palIdx % pal.length];
    palIdx += 1;
    return col;
  };
  const colored = slices.map((s) => ({ ...s, color: colorOf(s) }));
  const total = colored.reduce((sum, s) => sum + (s.value || 0), 0);

  // Bespoke SVG ring on a 0..200 viewBox (scales to fill the plot at any width).
  // Geometry tuned small + supporting: a slimmer ring (thinner band) so the donut
  // reads quieter than the prose, with the total still legible in the hole.
  // viewBox sized TIGHT to the ring (no 0..200 box that left a ~10% empty band on
  // each side and pushed the ring off the figure's left edge — the "space on the
  // left" the woven donut showed). With cxy = rOuter the ring fills its SVG, so its
  // left edge sits flush with the prose/figure/bar-label left edge.
  const VB = 160;
  const cxy = VB / 2;
  const rOuter = 78;
  const rInner = 54;
  const GAP = colored.length > 1 ? 0.045 : 0; // small radian gap between slices
  const TWO_PI = Math.PI * 2;
  let angle = 0;
  const arcs = total > 0
    ? colored.map((s, i) => {
      const span = (s.value / total) * TWO_PI;
      const a0 = angle + GAP / 2;
      const a1 = angle + span - GAP / 2;
      angle += span;
      // a sliver that's narrower than the gap would invert — guard it.
      const d = a1 > a0
        ? arcPath(cxy, cxy, rOuter, rInner, a0, a1)
        : arcPath(cxy, cxy, rOuter, rInner, angle - span, angle);
      return { d, color: s.color, name: s.name, i, delay: Math.min(i * 70, 280) };
    })
    : [];

  // Donut on the left, a clean key with values + share on the right — wrapping to a
  // stacked layout in a very narrow column. The hole carries the TOTAL so the chart
  // answers "how many" at a glance without reading the key.
  return (
    <Frame>
      <div className="rb-donut">
        <div className="rb-donut-plot">
          <svg
            className="rb-donut-svg"
            viewBox={`0 0 ${VB} ${VB}`}
            role="img"
            aria-label={`Donut: ${colored.map((s) => `${s.name} ${s.value}`).join(', ')}`}
          >
            {arcs.map((a) => (
              <path
                key={`${a.name}-${a.i}`}
                className="rb-donut-arc"
                d={a.d}
                fill={a.color}
                stroke={c.canvas}
                strokeWidth={1.75}
                style={{ animationDelay: `${a.delay}ms` }}
              />
            ))}
          </svg>
          <div className="rb-donut-center" aria-hidden="true">
            <span className="rb-donut-total">{fmtCompact(total)}</span>
            <span className="rb-donut-totlbl">total</span>
          </div>
        </div>
        <ul className="rb-donut-key">
          {colored.map((s, idx) => {
            const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
            return (
              <li key={`${s.name}-${idx}`} className="rb-donut-keyrow">
                <span className="rb-donut-swatch" style={{ background: s.color }} />
                <span className="rb-donut-keylbl" title={s.name}>{s.name}</span>
                <span className="rb-donut-keyval">{fmtCompact(s.value)}</span>
                <span className="rb-donut-keypct">{pct}%</span>
              </li>
            );
          })}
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
                {drop != null ? (
                  <span className="rb-funnel-drop">
                    {drop > 0 ? <b>−{drop}%</b> : <span style={{ color: 'var(--success)' }}>+{Math.abs(drop)}%</span>}
                  </span>
                ) : null}
              </div>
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
