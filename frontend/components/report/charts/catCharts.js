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
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { chartPalette, intColor, withAlpha, cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* ── one-shot CSS (keyframes + reduced-motion guard) injected once ── */
const STYLE_ID = 'rb-catcharts-style';
const STYLE_CSS = `
/* the chart card chrome (.rb-chart), title and cites are owned by ChartBlock;
   cat renderers are bare inside .rb-chart-canvas — matching the lineCharts renderers. */
.rb-chart-empty {
  color: var(--ink-4); font-size: var(--t-xs, 12px); font-style: italic;
  padding: var(--s-3, 12px); text-align: center;
}
/* bespoke SVG funnel */
.rb-funnel { display: flex; flex-direction: column; gap: 2px; padding: var(--s-1, 4px) 0; }
.rb-funnel-row { display: flex; align-items: center; gap: var(--s-3, 12px); }
.rb-funnel-bar-wrap { flex: 1; min-width: 0; position: relative; height: 30px; }
.rb-funnel-bar {
  height: 100%; border-radius: var(--r-2, 9px); display: flex; align-items: center;
  padding: 0 var(--s-3, 12px); color: #fff; font-variant-numeric: tabular-nums;
  font-size: var(--t-sm, 13px); font-weight: 600; white-space: nowrap;
  transform-origin: left center; animation: rb-funnel-grow var(--dur-3, .42s) var(--ease-out, ease) both;
}
@keyframes rb-funnel-grow { from { transform: scaleX(.4); opacity: 0; } to { transform: none; opacity: 1; } }
.rb-funnel-label { width: 38%; min-width: 110px; color: var(--ink-2); font-size: var(--t-sm, 13px); }
.rb-funnel-drop {
  width: 64px; text-align: right; font-size: var(--t-xs, 12px);
  color: var(--ink-4); font-variant-numeric: tabular-nums;
}
.rb-funnel-drop b { color: var(--danger); font-weight: 600; }
/* universal small table */
.rb-table-wrap { overflow-x: auto; }
.rb-table { width: 100%; border-collapse: collapse; font-size: var(--t-sm, 13px); }
.rb-table th, .rb-table td {
  text-align: left; padding: 7px var(--s-3, 12px);
  border-bottom: 1px solid var(--hairline); white-space: nowrap;
}
.rb-table th { color: var(--ink-3); font-weight: 600; font-size: var(--t-xs, 12px); letter-spacing: .01em; }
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

/* ── recharts tooltip styled to the theme (mirrors ImpactCharts) ── */
function tooltipProps(c) {
  return {
    cursor: { fill: withAlpha(c.muted, 0.08) },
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

function Cites({ citations, onOpenCitation }) {
  const cites = Array.isArray(citations) ? citations.filter(Boolean) : [];
  if (!cites.length) return null;
  return (
    <div className="rb-chart-cites">
      {cites.map((ref) => (
        <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
      ))}
    </div>
  );
}

function Empty() {
  return <div className="rb-chart-empty">No data to plot.</div>;
}

// ChartBlock already renders the .rb-chart card (border + padding), the title, and
// the citation chips, and mounts us inside .rb-chart-canvas — so we render BARE,
// exactly like the lineCharts renderers. No outer wrapper (was a duplicate .rb-chart
// nested in ChartBlock's), no inner card, no double citation row.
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
  if (!rows.length) return <Frame citations={citations} onOpenCitation={onOpenCitation}><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  const h = Math.max(120, rows.length * 38 + 24);
  return (
    <Frame citations={citations} onOpenCitation={onOpenCitation}>
      <ResponsiveContainer width="100%" height={h}>
        <BarChart data={rows} layout="vertical" margin={{ left: 4, right: 18, top: 4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="2 5" stroke={c.grid} horizontal={false} />
          <XAxis type="number" tick={{ fill: c.axis, fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={false} />
          <YAxis
            type="category"
            dataKey="label"
            width={150}
            tick={{ fill: c.text, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(s) => (String(s).length > 22 ? `${String(s).slice(0, 21)}…` : s)}
          />
          <Tooltip {...tip} />
          <Bar dataKey="value" name="Count" fill={c.accent} radius={[0, 4, 4, 0]} barSize={18} isAnimationActive />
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
  if (!rows.length) return <Frame citations={citations} onOpenCitation={onOpenCitation}><Empty /></Frame>;
  const c = chartPalette();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Frame citations={citations} onOpenCitation={onOpenCitation}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2, 8px)', padding: '2px 0' }}>
        {rows.map((r) => (
          <div key={r.label} style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3, 12px)' }}>
            <div
              style={{
                width: '40%', minWidth: 120, color: 'var(--ink-2)', fontSize: 'var(--t-sm, 13px)',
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
            <div style={{ width: 48, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--ink)', fontSize: 'var(--t-sm, 13px)', fontWeight: 600 }}>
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
  if (!rows.length) return <Frame citations={citations} onOpenCitation={onOpenCitation}><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  return (
    <Frame citations={citations} onOpenCitation={onOpenCitation}>
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={rows} margin={{ left: 0, right: 8, top: 10, bottom: 8 }}>
          <CartesianGrid strokeDasharray="2 5" stroke={c.grid} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: c.text, fontSize: 10 }}
            axisLine={false}
            tickLine={false}
            interval={0}
            angle={rows.length > 4 ? -20 : 0}
            textAnchor={rows.length > 4 ? 'end' : 'middle'}
            height={rows.length > 4 ? 48 : 24}
            tickFormatter={(s) => (String(s).length > 14 ? `${String(s).slice(0, 13)}…` : s)}
          />
          <YAxis tick={{ fill: c.axis, fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={false} width={32} />
          <Tooltip {...tip} />
          <Bar dataKey="value" name="Count" fill={c.accent} radius={[4, 4, 0, 0]} maxBarSize={56} isAnimationActive />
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
  if (!rows.length) return <Frame citations={citations} onOpenCitation={onOpenCitation}><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  // the worst release (highest failure %) gets the danger emphasis.
  const worstPct = Math.max(...rows.map((r) => r.failPct));
  const stackId = stacked ? 'cohort' : undefined;
  return (
    <Frame citations={citations} onOpenCitation={onOpenCitation}>
      <ResponsiveContainer width="100%" height={Math.max(200, rows.length * 64 + 40)}>
        <BarChart data={rows} margin={{ left: 0, right: 12, top: 10, bottom: 8 }}>
          <CartesianGrid strokeDasharray="2 5" stroke={c.grid} vertical={false} />
          <XAxis dataKey="version" tick={{ fill: c.text, fontSize: 11 }} axisLine={false} tickLine={false} interval={0} />
          <YAxis tick={{ fill: c.axis, fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={false} width={34} />
          <Tooltip {...tip} />
          <Legend wrapperStyle={{ fontSize: 11, color: c.muted }} iconType="circle" iconSize={8} />
          <Bar dataKey="failures" name="Failures" stackId={stackId} radius={stacked ? [0, 0, 0, 0] : [4, 4, 0, 0]} maxBarSize={48} isAnimationActive>
            {rows.map((r) => (
              // the worst release's failure bar is the loud red; the rest a calmer danger tint.
              <Cell key={r.version} fill={r.failPct >= worstPct && worstPct > 0 ? c.fail : withAlpha(c.fail, 0.55)} />
            ))}
          </Bar>
          <Bar dataKey="successes" name="Successful" stackId={stackId} fill={c.success} radius={stacked ? [4, 4, 0, 0] : [4, 4, 0, 0]} maxBarSize={48} isAnimationActive />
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
  if (!slices.length) return <Frame citations={citations} onOpenCitation={onOpenCitation}><Empty /></Frame>;
  const c = chartPalette();
  const tip = tooltipProps(c);
  const pal = DONUT_PALETTE(c);
  const colorOf = (s, idx) => (s.integration ? intColor(s.integration) : pal[idx % pal.length]);
  return (
    <Frame citations={citations} onOpenCitation={onOpenCitation}>
      <ResponsiveContainer width="100%" height={240}>
        <PieChart>
          <Pie
            data={slices}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius={56}
            outerRadius={88}
            paddingAngle={2}
            stroke={c.canvas}
            strokeWidth={2}
            isAnimationActive
          >
            {slices.map((s, idx) => (
              <Cell key={`${s.name}-${idx}`} fill={colorOf(s, idx)} />
            ))}
          </Pie>
          <Tooltip {...tip} />
          <Legend wrapperStyle={{ fontSize: 11, color: c.muted }} iconType="circle" iconSize={8} />
        </PieChart>
      </ResponsiveContainer>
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
  if (!stages.length) return <Frame citations={citations} onOpenCitation={onOpenCitation}><Empty /></Frame>;
  const c = chartPalette();
  const max = Math.max(1, ...stages.map((s) => s.value));
  return (
    <Frame citations={citations} onOpenCitation={onOpenCitation}>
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
  if (!cols.length || !rows.length) return <Frame citations={citations} onOpenCitation={onOpenCitation}><Empty /></Frame>;
  const firstKey = cols[0]?.key;
  return (
    <Frame citations={citations} onOpenCitation={onOpenCitation}>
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
