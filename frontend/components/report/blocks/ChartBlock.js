'use client';

/**
 * ChartBlock — renders a `chart` block from the ReportSpec.
 *
 *   block.chart = { type, alternatives[], data_shape, data, encoding }
 *
 * Holds local state for the ACTIVE chart type (default = block.chart.type) and
 * renders a small ChartSwitcher (icon menu of [type, ...alternatives]) that
 * re-renders the SAME `data` as the chosen type. The active type is dispatched
 * to a renderer:
 *   - time-series (line / annotated_line / area / step) → ../charts/lineCharts
 *   - categorical (bar / grouped_bar / stacked_bar / column / donut / funnel /
 *     lollipop / table) → ../charts/catCharts (written by the chart-cat agent)
 *
 * Defensive: any alternative whose renderer doesn't exist yet falls back to the
 * `table` renderer (a clean data table). Never crashes, never invents data —
 * renders only what's in the block, with `?.`/defaults throughout.
 */

import { useMemo, useState } from 'react';

import CiteChip from '../CiteChip';
import { cleanLabel } from '@/components/viz/vizTheme';
import {
  LineChartView, AnnotatedLineChartView, AreaChartView, StepChartView, ChartSwitcher,
} from '../charts/lineCharts';
import * as Cat from '../charts/catCharts';

/* The chart-cat agent owns catCharts.js; until each export lands it may be
   undefined. Resolve each optionally so a not-yet-built renderer simply falls
   back to the table view rather than throwing. */
const TableView = Cat.TableView || null;

/* Active type → renderer. Time-series come from THIS lane (lineCharts); the rest
   from catCharts (may be undefined while that file is being built). */
const RENDERERS = {
  line: LineChartView,
  annotated_line: AnnotatedLineChartView,
  area: AreaChartView,
  step: StepChartView,
  bar: Cat.BarChartView,
  grouped_bar: Cat.GroupedBarChartView,
  stacked_bar: Cat.StackedBarChartView,
  column: Cat.ColumnChartView,
  donut: Cat.DonutChartView,
  funnel: Cat.FunnelChartView,
  lollipop: Cat.LollipopChartView,
  table: TableView,
};

/* Last-resort table when neither catCharts.TableView nor a typed renderer exists.
   Flattens whatever shape the chart data carries (series / rows / stages) into a
   simple two-or-more column grid — purely from the block, nothing invented. */
function FallbackTable({ data, encoding }) {
  const { columns, rows } = useMemo(() => flattenChartData(data, encoding), [data, encoding]);
  if (!rows.length) {
    return <div className="rb-chart-empty">No data to display.</div>;
  }
  return (
    <div className="rb-chart-tablewrap">
      <table className="rb-chart-table">
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col}>{cleanLabel(col)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {columns.map((col) => (
                <td key={col}>{formatCell(r[col])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function formatCell(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  return cleanLabel(String(v));
}

/* Coerce any of the three chart data shapes the fixture uses into table rows.
   series[] (time/category points) · rows[] (already tabular) · stages[[label,count]]. */
function flattenChartData(data, encoding) {
  if (!data || typeof data !== 'object') return { columns: [], rows: [] };

  // rows[] — already tabular (bar / grouped_bar). Take a stable column union.
  if (Array.isArray(data.rows) && data.rows.length) {
    const cols = [];
    data.rows.forEach((r) => {
      if (r && typeof r === 'object') {
        Object.keys(r).forEach((k) => {
          if (!cols.includes(k)) cols.push(k);
        });
      }
    });
    return {
      columns: cols.length ? cols : ['value'],
      rows: data.rows.map((r) => (r && typeof r === 'object' ? r : { value: r })),
    };
  }

  // stages[[label,count]] — funnel.
  if (Array.isArray(data.stages) && data.stages.length) {
    const xl = cleanLabel(encoding?.x || 'stage');
    const yl = cleanLabel(encoding?.y || 'count');
    return {
      columns: [xl, yl],
      rows: data.stages.map((s) => ({ [xl]: s?.[0], [yl]: s?.[1] })),
    };
  }

  // series[] — line / donut points.
  if (Array.isArray(data.series) && data.series.length) {
    const sample = data.series.find((d) => d && typeof d === 'object') || {};
    const cols = Object.keys(sample).filter(
      (k) => !['is_pivot', 'pivot', 'pivot_roles'].includes(k),
    );
    return { columns: cols.length ? cols : ['value'], rows: data.series };
  }

  return { columns: [], rows: [] };
}

export default function ChartBlock({ block, onOpenCitation }) {
  const chart = block?.chart;
  const baseType = chart?.type || 'table';

  // The switcher options: the native type first, then its declared alternatives,
  // de-duped and order-preserving — but ONLY types that have a real renderer in
  // RENDERERS. Alternatives the backend emits but we don't implement (heatmap,
  // treemap, sankey, waterfall…) would silently degrade to FallbackTable under a
  // misleading label, so we DROP them here rather than offer a fake chart. We then
  // always append an explicit, honest "Table" option (a deliberate choice, not an
  // accidental fallback). One type per offered entry; the primary stays first.
  const types = useMemo(() => {
    const alts = Array.isArray(chart?.alternatives) ? chart.alternatives : [];
    const seen = new Set();
    const out = [];
    const add = (t) => {
      if (!t || seen.has(t)) return;
      // a "real" renderer = present in the map AND actually a component (catCharts
      // exports may be undefined mid-build; only offer what truly renders).
      if (!RENDERERS[t]) return;
      seen.add(t);
      out.push(t);
    };
    add(baseType);
    alts.forEach(add);
    // guarantee the honest table choice (its renderer is TableView/FallbackTable).
    if (!seen.has('table')) out.push('table');
    return out;
  }, [baseType, chart?.alternatives]);

  const [active, setActive] = useState(baseType);

  if (!chart || !chart.data) {
    return (
      <div className="rb-chart">
        <ChartChromeStyle />
        {block?.title ? <h4 className="rb-title">{cleanLabel(block.title)}</h4> : null}
        <div className="rb-chart-empty">No chart data.</div>
      </div>
    );
  }

  // Resolve the renderer for the active type; anything missing → fallback table.
  const Renderer = RENDERERS[active];
  const data = chart.data;
  const encoding = chart.encoding || {};
  const citations = Array.isArray(block?.citations) ? block.citations : [];
  const hasTitle = !!block?.title;
  const hasReason = !!block?.reason;
  // BARE = no in-block title/caption (e.g. the woven time-series, whose title is on
  // the section header). Then the switcher pins to the chart's top-right corner
  // instead of stranding itself on an empty row, and the canvas reserves clearance.
  const bare = !hasTitle && !hasReason;

  return (
    <div className={`rb-chart${bare ? ' rb-chart--bare' : ''}`}>
      <ChartChromeStyle />
      <div className={`rb-chart-head${bare ? ' rb-chart-head--bare' : ''}`}>
        {(hasTitle || hasReason) ? (
          <div className="rb-chart-headtext">
            {hasTitle ? <h4 className="rb-title">{cleanLabel(block.title)}</h4> : null}
            {hasReason ? <p className="rb-reason">{cleanLabel(block.reason)}</p> : null}
          </div>
        ) : null}
        {/* The switcher is pinned top-right and travels WITH its popover (the menu
            anchors to the trigger, opening directly beneath it). The head never
            wraps it to a separate line, so the "button left / menu right" split is
            impossible at any column width. */}
        <ChartSwitcher types={types} active={active} onPick={setActive} />
      </div>

      <div className="rb-chart-canvas" key={active}>
        {Renderer ? (
          <Renderer data={data} encoding={encoding} />
        ) : (
          <FallbackTable data={data} encoding={encoding} />
        )}
      </div>

      {/* No citation-chip row on charts: a chart aggregates many records, so a row
          of [F1]…[F26] chips was pure clutter. The chart stays clean; provenance
          lives in the Evidence table (inside the full breakdown). */}
    </div>
  );
}

/* Apple-token chrome for the chart, injected ONCE as a global stylesheet.

   Why a global <style> and not `<style jsx>`: styled-jsx's babel transform only
   attaches CSS when the JSX child is an INLINE static template literal. The old
   code passed an external `const styles` string to `<style jsx>{styles}</style>`,
   which the transform silently skipped — so .rb-chart-head NEVER got `display:flex`,
   the head fell back to block flow, and the switcher dropped to its own line on the
   LEFT (the "button left / menu on the wrong side" bug). The categorical renderers
   already use this global-injection pattern (catCharts `STYLE_ID`); ChartBlock now
   matches it so the chrome reliably attaches in dev + prod. Idempotent by id.

   Per the design contract the chart sits DIRECTLY ON THE CANVAS — no border, no
   --pearl fill, no card radius. Structure comes from the title/caption, the chart's
   own gridlines/axes, and the citation chips below, breathing in whitespace. */
const CHROME_STYLE_ID = 'rb-chartblock-chrome';
const CHROME_CSS = `
.rb-chart {
  /* on-canvas: no box. A tight, supporting vertical rhythm so a small chart never
     opens a dead band around itself (in the woven flow the section/beat owns the
     spacing; this margin only governs the standalone report). position context so
     a BARE chart's switcher can pin to the top-right corner instead of stranding
     itself on its own row above a void. */
  position: relative;
  margin: var(--s-3, 12px) 0 var(--s-4, 16px);
}
/* The head is a single non-wrapping row: the title/caption flex and wrap WITHIN
   their own column, while the switcher stays pinned top-right and travels with its
   popover. nowrap guarantees the trigger never drops to a separate line (which is
   what split the trigger from its menu before). */
.rb-chart-head {
  display: flex;
  flex-wrap: nowrap;
  align-items: flex-start;
  gap: var(--s-3, 12px);
  margin-bottom: var(--s-3, 12px);
}
/* BARE head (no title — e.g. the woven time-series, whose title lives on the
   section header): don't reserve a whole empty row with a lonely switcher floating
   over a void. Pin the head itself into the chart's top-right corner (we position
   the HEAD, not the inner .rb-switcher, because styled-jsx scopes the switcher's
   own position:relative and would beat a plain override). The canvas reserves a
   little top clearance so the pill never sits on a mark. */
.rb-chart-head--bare {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  justify-content: flex-end;
  margin-bottom: 0;
  z-index: 2;
}
/* clearance = just the switcher's own height (a tight band, not a 16px void) so
   content starts right below the control and nothing reads stranded. */
.rb-chart--bare .rb-chart-canvas { padding-top: 24px; }
.rb-chart-headtext {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
/* the chart title gets a touch more room to breathe above its caption. */
.rb-chart-headtext .rb-reason { max-width: 64ch; }

.rb-chart-canvas {
  width: 100%;
  animation: rb-chart-fade var(--dur-2, .2s) var(--ease-out, ease) both;
}
@keyframes rb-chart-fade {
  from { opacity: 0; transform: translateY(4px); }
  to   { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .rb-chart-canvas { animation: none; }
}
.rb-chart-empty {
  padding: var(--s-4, 16px) var(--s-3, 12px);
  text-align: center;
  color: var(--ink-4);
  font-size: var(--t-xs, 12px);
}

/* ── fallback table (last-resort when no typed renderer / catCharts table is
   unavailable). Same Apple rhythm as the catCharts table: muted sentence-case
   heads, ink cells, hairline rows, tabular numerics, comfortable padding, and a
   horizontal scroll so a wide table never clips in the narrow column. ── */
.rb-chart-tablewrap { width: 100%; overflow-x: auto; }
.rb-chart-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--t-xs, 12px);
  font-variant-numeric: tabular-nums;
}
.rb-chart-table th {
  text-align: left;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: -0.003em;
  color: var(--ink-4);
  padding: 6px var(--s-3, 12px);
  border-bottom: 1px solid var(--hairline-strong);
  white-space: nowrap;
}
.rb-chart-table td {
  color: var(--ink-2);
  padding: 6px var(--s-3, 12px);
  border-bottom: 1px solid var(--hairline);
  vertical-align: top;
}
.rb-chart-table tbody tr:last-child td { border-bottom: 0; }
`;
function ChartChromeStyle() {
  if (typeof document !== 'undefined' && !document.getElementById(CHROME_STYLE_ID)) {
    const el = document.createElement('style');
    el.id = CHROME_STYLE_ID;
    el.textContent = CHROME_CSS;
    document.head.appendChild(el);
  }
  return null;
}
