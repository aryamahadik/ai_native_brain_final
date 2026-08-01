'use client';

/*
  chartSpec — the chart-type registry, the number formatter, and the Show-Me rules.

  ONE registry drives everything: which wells a chart type shows, what it will accept, whether the
  configuration is currently legal, and what the picker greys out. The alternative (each chart
  component deciding for itself) is how a builder ends up offering a pie chart three measures and
  rendering nonsense.

  A WELL declares:
    key            where it lands in the query spec
    kind           'grouping' (goes in GROUP BY) | 'measure' (aggregated)
    min / max      how many fields it accepts
    accept         which field kinds may be dropped
    label / hint   what the user sees

  `requirements()` returns a human sentence when a type is not currently satisfiable — the picker
  shows it on hover instead of silently disabling a button, which is the difference between a tool
  that teaches and one that feels broken.
*/

// ── wells ────────────────────────────────────────────────────────────────────────────────────
const W = {
  x: { key: 'x', kind: 'grouping', min: 1, max: 1, accept: ['text', 'date', 'number', 'boolean'],
       label: 'X axis', hint: 'The category or time axis' },
  xOpt: { key: 'x', kind: 'grouping', min: 0, max: 1, accept: ['text', 'date', 'number', 'boolean'],
          label: 'X axis', hint: 'Optional' },
  y: { key: 'y', kind: 'measure', min: 1, max: 6, accept: ['number', 'text', 'date', 'boolean'],
       label: 'Y axis', hint: 'One or more values to plot' },
  y1: { key: 'y', kind: 'measure', min: 1, max: 1, accept: ['number', 'text', 'date', 'boolean'],
        label: 'Value', hint: 'A single value' },
  y2: { key: 'y', kind: 'measure', min: 2, max: 2, accept: ['number', 'text', 'date', 'boolean'],
        label: 'Values', hint: 'Two values — one per axis' },
  series: { key: 'series', kind: 'grouping', min: 0, max: 1, accept: ['text', 'date', 'boolean', 'number'],
            label: 'Series', hint: 'Splits into coloured series' },
  category: { key: 'x', kind: 'grouping', min: 1, max: 1, accept: ['text', 'date', 'boolean', 'number'],
              label: 'Category', hint: 'One slice per value' },
  size: { key: 'size', kind: 'measure', min: 0, max: 1, accept: ['number'],
          label: 'Size', hint: 'Bubble area' },
  rows: { key: 'x', kind: 'grouping', min: 1, max: 1, accept: ['text', 'date', 'boolean', 'number'],
          label: 'Rows', hint: 'Row grouping' },
  cols: { key: 'series', kind: 'grouping', min: 1, max: 1, accept: ['text', 'date', 'boolean', 'number'],
          label: 'Columns', hint: 'Column grouping' },
  from: { key: 'x', kind: 'grouping', min: 1, max: 1, accept: ['text'], label: 'From', hint: 'Source node' },
  to: { key: 'series', kind: 'grouping', min: 1, max: 1, accept: ['text'], label: 'To', hint: 'Target node' },
  tableDims: { key: 'x', kind: 'grouping', min: 0, max: 3, accept: ['text', 'date', 'boolean', 'number'],
               label: 'Columns', hint: 'Group by these' },
  tableMeas: { key: 'y', kind: 'measure', min: 0, max: 6, accept: ['number', 'text', 'date', 'boolean'],
               label: 'Values', hint: 'Aggregated columns' },
};

// ── the catalogue ────────────────────────────────────────────────────────────────────────────
// `family` groups the picker. `render` tells BiChart which builder to use.
export const CHART_TYPES = [
  { id: 'bar',        name: 'Column',            family: 'Comparison', icon: 'chart',  render: 'cartesian', wells: [W.x, W.y, W.series] },
  { id: 'bar_stacked', name: 'Stacked column',   family: 'Comparison', icon: 'layers', render: 'cartesian', wells: [W.x, W.y, W.series], stack: true },
  { id: 'bar_100',    name: '100% stacked',      family: 'Comparison', icon: 'layers', render: 'cartesian', wells: [W.x, W.y, W.series], stack: true, pct: true },
  { id: 'hbar',       name: 'Bar',               family: 'Comparison', icon: 'chart',  render: 'cartesian', wells: [W.x, W.y, W.series], horizontal: true },
  { id: 'line',       name: 'Line',              family: 'Trend',      icon: 'trendUp', render: 'cartesian', wells: [W.x, W.y, W.series] },
  { id: 'area',       name: 'Area',              family: 'Trend',      icon: 'activity', render: 'cartesian', wells: [W.x, W.y, W.series] },
  { id: 'area_stacked', name: 'Stacked area',    family: 'Trend',      icon: 'activity', render: 'cartesian', wells: [W.x, W.y, W.series], stack: true },
  { id: 'combo',      name: 'Column + line',     family: 'Trend',      icon: 'sparkLine', render: 'cartesian', wells: [W.x, W.y2], dualAxis: true },
  { id: 'scatter',    name: 'Scatter',           family: 'Correlation', icon: 'dot',   render: 'cartesian', wells: [W.x, W.y2, W.series] },
  { id: 'bubble',     name: 'Bubble',            family: 'Correlation', icon: 'dot',   render: 'cartesian', wells: [W.x, W.y2, W.size, W.series] },
  { id: 'heatmap',    name: 'Heatmap',           family: 'Correlation', icon: 'grid',  render: 'heatmap',   wells: [W.rows, W.cols, W.y1] },
  { id: 'pie',        name: 'Pie',               family: 'Composition', icon: 'target', render: 'pie',      wells: [W.category, W.y1] },
  { id: 'donut',      name: 'Donut',             family: 'Composition', icon: 'target', render: 'pie',      wells: [W.category, W.y1], donut: true },
  { id: 'treemap',    name: 'Treemap',           family: 'Composition', icon: 'grid',  render: 'treemap',   wells: [W.category, W.y1, W.series] },
  { id: 'funnel',     name: 'Funnel',            family: 'Composition', icon: 'filter', render: 'funnel',   wells: [W.category, W.y1] },
  { id: 'waterfall',  name: 'Waterfall',         family: 'Composition', icon: 'layers', render: 'waterfall', wells: [W.category, W.y1] },
  { id: 'radar',      name: 'Radar',             family: 'Composition', icon: 'target', render: 'radar',    wells: [W.category, W.y, W.series] },
  { id: 'gauge',      name: 'Gauge',             family: 'Single value', icon: 'target', render: 'gauge',   wells: [W.y1] },
  { id: 'kpi',        name: 'KPI card',          family: 'Single value', icon: 'zap',   render: 'kpi',      wells: [W.y1, W.xOpt] },
  { id: 'table',      name: 'Table',             family: 'Detail',     icon: 'db',     render: 'table',     wells: [W.tableDims, W.tableMeas] },
  { id: 'pivot',      name: 'Pivot table',       family: 'Detail',     icon: 'db',     render: 'pivot',     wells: [W.rows, W.cols, W.y1] },
];

export const CHART_BY_ID = Object.fromEntries(CHART_TYPES.map((c) => [c.id, c]));
export const FAMILIES = [...new Set(CHART_TYPES.map((c) => c.family))];

export function wellsFor(typeId) {
  return (CHART_BY_ID[typeId] || CHART_BY_ID.bar).wells;
}

/* Is this configuration renderable? Returns '' when legal, else the sentence to show the user. */
export function requirements(typeId, wellState) {
  const t = CHART_BY_ID[typeId];
  if (!t) return 'Unknown chart type';
  const missing = [];
  for (const w of t.wells) {
    const n = (wellState[w.key] || []).length;
    if (n < w.min) missing.push(w.min === 1 ? `a field in ${w.label}` : `${w.min} fields in ${w.label}`);
  }
  if (missing.length) return `Needs ${missing.join(' and ')}`;
  // a shared key (Rows/Columns both map to x/series) can collide — say so plainly
  for (const w of t.wells) {
    const n = (wellState[w.key] || []).length;
    if (w.max && n > w.max) return `${w.label} takes at most ${w.max === 1 ? 'one field' : `${w.max} fields`}`;
  }
  return '';
}

/* SHOW ME — pick the best chart type for the fields currently chosen.
   Rules are ordered most-specific first, mirroring how Tableau's Show Me ranks: the shape of the
   data decides, not a default. Returns an ordered list of type ids, best first. */
export function suggest(wellState, fieldsByName = {}) {
  const dims = [...(wellState.x || []), ...(wellState.series || [])];
  const meas = wellState.y || [];
  const kind = (f) => (fieldsByName[f?.field]?.kind) || 'text';
  const hasDate = dims.some((d) => kind(d) === 'date');
  const nDim = dims.length;
  const nMea = meas.length;
  const out = [];
  const push = (...ids) => ids.forEach((i) => { if (!out.includes(i)) out.push(i); });

  if (nMea === 1 && nDim === 0) push('kpi', 'gauge');
  else if (hasDate && nMea >= 2) push('combo', 'line', 'area');
  else if (hasDate && nDim === 1) push('line', 'area', 'bar');
  else if (hasDate && nDim >= 2) push('line', 'area_stacked', 'bar_stacked');
  else if (nMea >= 2 && nDim >= 1) push('scatter', 'bubble', 'combo', 'bar');
  else if (nDim === 2 && nMea === 1) push('bar_stacked', 'heatmap', 'bar', 'pivot');
  else if (nDim === 1 && nMea === 1) {
    // few categories reads better as a composition; many as a ranked bar
    const d = fieldsByName[dims[0]?.field];
    const card = d?.distinct;
    if (card && card <= 6) push('donut', 'pie', 'bar');
    else push('bar', 'hbar', 'treemap');
  }
  push('bar', 'line', 'table');                      // always leave a legal fallback
  return out.filter((id) => !requirements(id, wellState));
}

// ── number + label formatting ────────────────────────────────────────────────────────────────
const COMPACT = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];

/* One formatter for axes, labels, tooltips and tables, so the same number never renders two ways.
   `fmt` = {style:'number'|'currency'|'percent', decimals, compact, currency, prefix, suffix} */
export function formatNumber(v, fmt = {}) {
  if (v === null || v === undefined || v === '') return '—';
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return String(v);
  const { style = 'number', decimals, compact = false, currency = 'USD', prefix = '', suffix = '' } = fmt;
  if (style === 'percent') {
    const d = decimals ?? 1;
    return `${prefix}${(n).toFixed(d)}%${suffix}`;
  }
  let body;
  if (compact) {
    const hit = COMPACT.find(([f]) => Math.abs(n) >= f);
    body = hit ? `${(n / hit[0]).toFixed(decimals ?? 1).replace(/\.0$/, '')}${hit[1]}`
               : n.toLocaleString(undefined, { maximumFractionDigits: decimals ?? 0 });
  } else {
    const d = decimals ?? (Number.isInteger(n) ? 0 : 2);
    body = n.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  if (style === 'currency') {
    const sym = { USD: '$', EUR: '€', GBP: '£', INR: '₹', JPY: '¥' }[currency] || '';
    return `${prefix}${sym}${body}${suffix}`;
  }
  return `${prefix}${body}${suffix}`;
}

/* Axis/legend labels: a long category or an ISO timestamp both need shortening, differently. */
export function shortLabel(v, max = 18) {
  const s = v === null || v === undefined ? '—' : String(v);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s.slice(0, 10);
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

/* The query spec the backend expects, built from the well state. ONE place converts UI -> API, so
   the wells can be rearranged without touching the query contract.

   TWO scoping inputs join the filters here rather than at the call sites:

   `integration` + `scopeColumn` become a leading `eq` filter. That is a CORRECTNESS fix, not a
   convenience: `signal_clean` is 19 tools in one table, so an unscoped payload key like
   `structured_fields.status` mashes Stripe + Zendesk + Sentry onto one axis and is 86% null
   (measured). `origin:'scope'` marks it so the filter bar can render it as the scope rather than a
   removable chip — the backend ignores unknown filter keys.

   `dateRange` rides as `spec.date_range`, NOT as a hand-built `between`. Only the spec block gets
   the backend's per-table field resolution (bi/query.py::resolve_date_range), which is what lets
   ONE dashboard-wide range apply across tiles sitting on different tables with different date
   columns instead of 400-ing every tile that lacks the named field. */
export function buildSpec({ table, type, wells, filters = [], limit, calculation, sort,
  integration, scopeColumn, dateRange }) {
  const t = CHART_BY_ID[type] || CHART_BY_ID.bar;
  const dimensions = [];
  for (const w of t.wells.filter((w) => w.kind === 'grouping')) {
    for (const f of (wells[w.key] || [])) {
      if (dimensions.some((d) => d.field === f.field)) continue;   // Rows+Columns can share a key
      dimensions.push({ field: f.field, ...(f.grain ? { grain: f.grain } : {}), label: f.label });
    }
  }
  const measures = [];
  for (const w of t.wells.filter((w) => w.kind === 'measure')) {
    for (const f of (wells[w.key] || [])) {
      measures.push({ field: f.field, agg: f.agg || 'count', label: f.label });
    }
  }
  const scoped = (integration && scopeColumn)
    ? [{ field: scopeColumn, op: 'eq', value: integration, origin: 'scope' }, ...filters]
    : filters;
  const spec = { table, dimensions, measures, filters: scoped };
  if (limit) spec.limit = limit;
  if (sort?.ref) spec.sort = [sort];
  if (dateRange && (dateRange.from || dateRange.to)) spec.date_range = dateRange;
  // a 100% stacked chart IS percent-of-total; don't make the user set it twice
  const calc = t.pct ? 'percent_of_total' : calculation;
  if (calc && calc !== 'none') spec.options = { calculation: calc };
  return spec;
}
