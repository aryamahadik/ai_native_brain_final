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
  // de-duped and order-preserving.
  const types = useMemo(() => {
    const alts = Array.isArray(chart?.alternatives) ? chart.alternatives : [];
    const seen = new Set();
    return [baseType, ...alts].filter((t) => {
      if (!t || seen.has(t)) return false;
      seen.add(t);
      return true;
    });
  }, [baseType, chart?.alternatives]);

  const [active, setActive] = useState(baseType);

  if (!chart || !chart.data) {
    return (
      <div className="rb-chart">
        {block?.title ? <h4 className="rb-chart-title">{cleanLabel(block.title)}</h4> : null}
        <div className="rb-chart-empty">No chart data.</div>
        <style jsx>{styles}</style>
      </div>
    );
  }

  // Resolve the renderer for the active type; anything missing → fallback table.
  const Renderer = RENDERERS[active];
  const data = chart.data;
  const encoding = chart.encoding || {};
  const citations = Array.isArray(block?.citations) ? block.citations : [];

  return (
    <div className="rb-chart">
      <div className="rb-chart-head">
        <div className="rb-chart-headtext">
          {block?.title ? <h4 className="rb-chart-title">{cleanLabel(block.title)}</h4> : null}
          {block?.reason ? <p className="rb-chart-reason">{cleanLabel(block.reason)}</p> : null}
        </div>
        <ChartSwitcher types={types} active={active} onPick={setActive} />
      </div>

      <div className="rb-chart-canvas" key={active}>
        {Renderer ? (
          <Renderer data={data} encoding={encoding} />
        ) : (
          <FallbackTable data={data} encoding={encoding} />
        )}
      </div>

      {citations.length ? (
        <div className="rb-chart-cites">
          {citations.map((ref) => (
            <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
          ))}
        </div>
      ) : null}

      <style jsx>{styles}</style>
    </div>
  );
}

/* Apple-token chrome for the chart card + the switcher pills. Charts themselves
   are themed by vizTheme inside the renderers. Motion is brief and respects the
   global prefers-reduced-motion guard (it collapses --dur-* / disables animation). */
const styles = `
  .rb-chart {
    border: 1px solid var(--hairline);
    border-radius: var(--r-lg, 16px);
    background: var(--pearl);
    padding: var(--s-4) var(--s-4) var(--s-3);
  }
  .rb-chart-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--s-3);
    margin-bottom: var(--s-3);
  }
  .rb-chart-headtext { min-width: 0; }
  .rb-chart-title {
    font-size: var(--t-body);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--ink);
    margin: 0;
  }
  .rb-chart-reason {
    font-size: var(--t-xs);
    color: var(--ink-4);
    margin: var(--s-1) 0 0;
    max-width: 72ch;
    line-height: 1.4;
  }
  .rb-chart-canvas {
    width: 100%;
    animation: rb-chart-fade var(--dur-2, .28s) var(--ease-out, ease) both;
  }
  @keyframes rb-chart-fade {
    from { opacity: 0; transform: translateY(4px); }
    to   { opacity: 1; transform: none; }
  }
  .rb-chart-empty {
    padding: var(--s-6) var(--s-4);
    text-align: center;
    color: var(--ink-4);
    font-size: var(--t-sm);
  }
  .rb-chart-cites {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    margin-top: var(--s-3);
    padding-top: var(--s-2);
    border-top: 1px solid var(--hairline);
  }

  /* ── ChartSwitcher pills ── */
  :global(.rb-switcher) {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    flex-shrink: 0;
    background: var(--sunken, var(--canvas));
    border: 1px solid var(--hairline);
    border-radius: var(--r-md, 12px);
  }
  :global(.rb-switch-btn) {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    padding: 4px var(--s-2);
    border: 0;
    border-radius: var(--r-sm, 8px);
    background: transparent;
    color: var(--ink-3);
    font-size: var(--t-xs);
    font-weight: 500;
    line-height: 1;
    cursor: pointer;
    transition: background var(--dur-1, .15s) var(--ease, ease),
                color var(--dur-1, .15s) var(--ease, ease);
  }
  :global(.rb-switch-btn:hover) { color: var(--ink); background: var(--hairline); }
  :global(.rb-switch-btn--on) {
    color: var(--accent);
    background: var(--accent-weak);
    box-shadow: inset 0 0 0 1px var(--accent-weak-line);
  }
  :global(.rb-switch-btn:focus-visible) { outline: none; box-shadow: var(--ring); }
  :global(.rb-switch-ic) { display: inline-flex; }
  :global(.rb-switch-lbl) { white-space: nowrap; }
  @media (max-width: 560px) {
    :global(.rb-switch-lbl) { display: none; }
  }

  /* ── fallback / catCharts table ── */
  .rb-chart-tablewrap { width: 100%; overflow-x: auto; }
  .rb-chart-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--t-sm);
  }
  .rb-chart-table th {
    text-align: left;
    font-weight: 600;
    color: var(--ink-3);
    padding: var(--s-2) var(--s-3);
    border-bottom: 1px solid var(--hairline-strong);
    white-space: nowrap;
  }
  .rb-chart-table td {
    color: var(--ink-2);
    padding: var(--s-2) var(--s-3);
    border-bottom: 1px solid var(--hairline);
    vertical-align: top;
  }
  .rb-chart-table tbody tr:last-child td { border-bottom: 0; }
`;
