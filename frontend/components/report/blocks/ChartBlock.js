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
    return <div className="muted" style={{ fontSize: 'var(--t-sm)', padding: 'var(--s-3) 0' }}>No data to display.</div>;
  }
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="tbl">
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
  if (v === null || v === undefined || v === '') return '';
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
      <div>
        {block?.title ? <h4 className="strong" style={{ fontSize: 'var(--t-sm)', margin: '0 0 var(--s-2)' }}>{cleanLabel(block.title)}</h4> : null}
        <div className="muted" style={{ fontSize: 'var(--t-sm)' }}>No chart data.</div>
      </div>
    );
  }

  // Resolve the renderer for the active type; anything missing → fallback table.
  const Renderer = RENDERERS[active];
  const data = chart.data;
  const encoding = chart.encoding || {};
  const hasTitle = !!block?.title;
  const hasReason = !!block?.reason;

  return (
    <div>
      <div className="between" style={{ alignItems: 'flex-start', marginBottom: 'var(--s-3)', gap: 'var(--s-3)' }}>
        {(hasTitle || hasReason) ? (
          <div style={{ minWidth: 0 }}>
            {hasTitle ? <h4 className="strong" style={{ fontSize: 'var(--t-sm)', margin: 0 }}>{cleanLabel(block.title)}</h4> : null}
            {hasReason ? <p className="muted" style={{ fontSize: 'var(--t-xs)', margin: 'var(--s-1) 0 0' }}>{cleanLabel(block.reason)}</p> : null}
          </div>
        ) : <span />}
        {/* The switcher is pinned top-right and travels WITH its popover (the menu
            anchors to the trigger, opening directly beneath it). The head never
            wraps it to a separate line, so the "button left / menu right" split is
            impossible at any column width. */}
        <ChartSwitcher types={types} active={active} onPick={setActive} />
      </div>

      <div key={active}>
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
