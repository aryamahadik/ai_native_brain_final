'use client';

/*
  BiPage — the BI section. Two modes over one engine:

    EXPLORE    build a chart: table -> tool -> field -> wells -> live preview -> save
    DASHBOARD  a canvas of saved charts that cross-filter each other

  LAYOUT: the chart-type gallery is a NARROW LEFT RAIL (icon + label per type); everything you
  build WITH — table, tool, fields, wells, format, saved charts — is in ONE right panel. Nothing
  else is on the left, which is what makes the stage the widest thing on the page.

  SCOPE BEFORE FIELDS. `signal_clean` is nineteen connected tools in one table, so a payload key
  like `structured_fields.status` is 86% null and mixes four products onto one axis unless the
  query is scoped to a tool. The tool dropdown therefore emits a real `integration = x` filter
  (buildSpec, `origin:'scope'`) — it is what makes the numbers correct, not a navigation aid.

  CROSS-FILTERING is what makes a dashboard more than a chart gallery: clicking a mark filters every
  OTHER tile — deliberately not itself, because a chart that filters itself collapses to the single
  bar you clicked and locks you out of changing your mind.

  PLACEMENT is the Pages drag model (see BiCanvas): tiles live in rows of columns, you drag one onto
  another's edge to place it, drag the seam to rebalance widths, drag the bottom edge for height.
  That replaced S/M/L width buttons, which were the whole placement model and could not express
  "these two side by side, that one full width".
*/

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Button, Icon, Select, Spinner, useMenu } from '@/components/atmos-ui';
import { toast } from '@/lib/notify';
import BiChart from './BiChart';
import BiCanvas from './BiCanvas';
import BiDateRange, { EMPTY_RANGE, toDateRange, rangeFromSpec, rangeLabel } from './BiDateRange';
import BiSaveModal from './BiSaveModal';
import { DataPanel, FieldWells, TypeRail, FilterBar, fieldInScope, fieldLeaf, VALUELESS_OPS } from './BiPanels';
import { CHART_BY_ID, buildSpec, requirements, suggest } from './chartSpec';
import {
  getSchema, runQuery, getValues, listCharts, saveChart, deleteChart,
  listDashboards, getDashboard, saveDashboard, deleteDashboard,
} from '@/lib/biApi';
import { saveChartToDashboards } from './biExtra';
import './bi.css';

const EMPTY_WELLS = { x: [], y: [], series: [], size: [] };
// the engine's own ceiling is BI_MAX_ROWS=5000 (bi/query.py); offering less made "Top N" look
// like the limit when it was only the picker's
const LIMITS = [10, 20, 50, 100, 500, 1000, 2000, 5000];
const FMT_STYLES = [{ value: 'number', label: 'Plain' }, { value: 'currency', label: 'Currency' },
  { value: 'percent', label: 'Percent' }];
const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'JPY'].map((c) => ({ value: c, label: c }));
const CALCS = [{ value: 'none', label: 'None' }, { value: 'percent_of_total', label: 'Percent of total' },
  { value: 'running_total', label: 'Running total' }];
// 'Auto' is a real, distinct behaviour in chartSpec.formatNumber (integers render with none,
// fractions with two, compact with one) — offering only 0-3 would silently change every chart the
// moment the control was touched, and would misreport the current state as "0".
const DECIMALS = [{ value: '', label: 'Auto' }, ...[0, 1, 2, 3].map((n) => ({ value: n, label: String(n) }))];

/* One tile on a dashboard: owns its own query, its own error state, and its own cancellation. A
   failing tile must never blank the dashboard. */
function Tile({ chart, filters, dateRange, nonce, onCrossFilter, onRemove, onEdit,
  height, dragging, onMoveStart, onHeightStart }) {
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(true);
  const abortRef = useRef(null);

  /* MEMOISED, not built inline in the effect. `filters` and `dateRange` arrive as stable
     identities from the parent for exactly this reason: the effect keys on `spec`, and a fresh
     object every render would re-run a full query on every parent re-render — including every
     frame of a drag. */
  const spec = useMemo(() => {
    const s = { ...chart.spec, filters: [...(chart.spec.filters || []), ...filters] };
    if (dateRange) s.date_range = dateRange;
    return s;
  }, [chart.spec, filters, dateRange]);

  useEffect(() => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true); setErr('');
    runQuery(spec, { signal: ac.signal })
      .then((r) => { setRes(r); setBusy(false); })
      .catch((e) => { if (e.name !== 'AbortError') { setErr(String(e.message || e)); setBusy(false); } });
    return () => ac.abort();
  }, [spec, nonce]);

  /* A dashboard-wide range resolves PER TABLE, so a tile can legitimately be filtered on a
     different column — or not at all. Saying so is the point: a silently-unfiltered tile beside
     nine filtered ones reads as real data. */
  const dr = res?.date_range;
  const note = !dateRange || !dr ? ''
    : dr.applied === false ? 'Not date-scoped — this table has no date field'
      : dr.substituted ? `Date range applied on ${dr.field}` : '';

  return (
    <section className="bi-tile" style={dragging ? { opacity: 0.4 } : undefined}>
      <header className="bi-tile__hd">
        {/* Always visible, unlike the hover-revealed actions: an invisible drag handle is an
            undiscoverable feature, and drag is now the ONLY way to place a tile. */}
        <button type="button" className="bi-tile__grab" title="Drag to move"
          onPointerDown={onMoveStart}><Icon name="move" size={12} /></button>
        <span className="bi-tile__t" title={chart.title}>{chart.title}</span>
        {busy ? <Spinner /> : null}
        {note ? <span className="bi-tile__note" title={note}><Icon name="info" size={11} /></span> : null}
        <span className="bi-tile__acts">
          <button type="button" onClick={onEdit} title="Edit in Explore"><Icon name="edit" size={12} /></button>
          <button type="button" onClick={onRemove} title="Remove from dashboard"><Icon name="x" size={12} /></button>
        </span>
      </header>
      <div className="bi-tile__body" style={{ height }}>
        {err ? <div className="bi-tile__err"><Icon name="alertTriangle" size={14} /> {err}</div>
          : <BiChart type={chart.chart_type} result={res} format={chart.spec?.format || {}}
              onSelect={(sel) => onCrossFilter(chart, sel)} />}
      </div>
      <span className="bi-tile__grip" title="Drag to resize" onPointerDown={onHeightStart} />
    </section>
  );
}

/* The workspace's biggest connected tool for a table. `scope.values` is sorted by row count
   descending by the schema, so [0] is the one with the most data — the best default to open on. */
const firstTool = (t) => (t && t.scope && t.scope.values && t.scope.values[0] && t.scope.values[0].value) || '';

export default function BiPage({ onNavigate }) {
  const [schema, setSchema] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState('');
  const [mode, setMode] = useState('explore');
  const openMenu = useMenu();

  // explore state
  const [table, setTable] = useState('');
  const [integration, setIntegration] = useState('');
  const [type, setType] = useState('bar');
  const [wells, setWells] = useState(EMPTY_WELLS);
  const [filters, setFilters] = useState([]);
  const [range, setRange] = useState(EMPTY_RANGE);
  const [sort, setSort] = useState({ ref: '', dir: 'desc' });
  const [fieldQuery, setFieldQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const [calc, setCalc] = useState('none');
  const [fmt, setFmt] = useState({ style: 'number', compact: true });
  const [result, setResult] = useState(null);
  const [qErr, setQErr] = useState('');
  const [qBusy, setQBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [showSql, setShowSql] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [saveOpen, setSaveOpen] = useState(false);
  /* WHICH dashboard this chart was opened from — so the update choice can say where the change
     lands. A chart opened from the library belongs to no dashboard, and the copy says so instead. */
  const [originDashId, setOriginDashId] = useState(null);
  const abortRef = useRef(null);

  // library + dashboard
  const [charts, setCharts] = useState([]);
  const [dashboards, setDashboards] = useState([]);
  const [dash, setDash] = useState(null);
  const [dashRange, setDashRange] = useState(EMPTY_RANGE);
  const [dashNonce, setDashNonce] = useState(0);
  const [xf, setXf] = useState([]);            // cross-filters, live on the dashboard only

  const tables = schema?.tables || [];
  const activeTable = tables.find((t) => t.name === table);
  const fieldsByName = useMemo(
    () => Object.fromEntries((activeTable?.fields || []).map((f) => [f.name, f])), [activeTable]);
  // the second dropdown's source of truth: the chosen tool's own fields, plus every real column
  const scopedFields = useMemo(
    () => (activeTable?.fields || []).filter((f) => fieldInScope(f, integration)),
    [activeTable, integration]);
  const dateFields = activeTable?.date_fields || [];

  // ── load the model ──
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s = await getSchema();
        if (!alive) return;
        setSchema(s);
        const first = (s.tables || []).find((t) => t.measure_count > 0) || (s.tables || [])[0];
        if (first) { setTable(first.name); setIntegration(firstTool(first)); }
      } catch (e) {
        if (alive) setFatal(String(e.message || e));
      } finally {
        if (alive) setLoading(false);
      }
      try {
        const [c, d] = await Promise.all([listCharts(), listDashboards()]);
        if (!alive) return;
        setCharts(c); setDashboards(d);
      } catch { /* the library is not fatal to exploring */ }
    })();
    return () => { alive = false; };
  }, []);

  /* A sensible — and LEGAL — default the moment a table OR TOOL is chosen.
     This must satisfy `requirements()` for the current chart type, or the stage renders the
     "needs a field in X axis" hint instead of a chart and the tool looks broken on arrival.
     Two things this gets right that the obvious version did not:
       · the dimension is picked WITHOUT a cardinality filter. Profiling is lazy (a DISTINCT per
         column cost 68.9s), so `f.distinct` is usually absent and a `distinct <= 40` test rejected
         every field — leaving X empty and the chart illegal.
       · the measure defaults to COUNT OF ROWS, not SUM of the first numeric field. On a mixed table
         the first measure is often a sparse payload field (slack's reply_count) that is null for
         most rows, so the opening chart would be empty but "valid". */
  useEffect(() => {
    if (!activeTable || wells.x.length || wells.y.length) return;
    const fields = scopedFields;
    const idish = (n) => /(^|[._])(id|uuid|hash|rid|key)$/i.test(n);
    const dim = fields.find((f) => f.role === 'dimension' && f.kind === 'text'
                             && !idish(f.name) && f.source === 'column')
      || fields.find((f) => f.role === 'dimension' && f.kind === 'text' && !idish(f.name))
      || fields.find((f) => f.role === 'dimension' && !idish(f.name))
      || fields[0];
    const anchor = fields.find((f) => f.source === 'column') || fields[0];
    if (!dim || !anchor) return;
    setWells({
      ...EMPTY_WELLS,
      x: [{ field: dim.name, grain: dim.kind === 'date' ? 'day' : undefined, label: dim.label }],
      y: [{ field: anchor.name, agg: 'count', label: 'Count' }],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTable, integration]);

  const dateRange = useMemo(() => toDateRange(range), [range]);

  /* A filter the user has added but not given a value yet is NOT sent. `bi/query.py::_where` turns
     `eq ''` into a real `= ''` comparison, so an unfinished filter would blank the whole chart the
     instant it was created — which reads as the tool breaking, not as "choose a value". */
  const activeFilters = useMemo(
    () => filters.filter((f) => VALUELESS_OPS.has(f.op) || !(f.value === '' || f.value == null)),
    [filters]);

  /* Built WITHOUT sort first, so the sort picker's options can be derived from the very spec they
     apply to. `bi/query.py` rejects a sort ref that is not an emitted column (a 400 that blanks the
     chart), so an option list derived from anything else would eventually lie. */
  const specBase = useMemo(() => (table
    ? buildSpec({
      table, type, wells, filters: activeFilters, limit, calculation: calc,
      integration, scopeColumn: activeTable?.scope?.column, dateRange,
    })
    : null), [table, type, wells, activeFilters, limit, calc, integration, activeTable, dateRange]);

  const sortKeys = useMemo(() => {
    if (!specBase) return [];
    return [
      ...specBase.dimensions.map((d, i) => ({ value: `d${i}`, label: d.label || d.field, icon: 'card' })),
      ...specBase.measures.map((m, i) => ({
        value: `m${i}`, label: m.label || `${m.agg} of ${m.field}`, icon: 'chart',
      })),
    ];
  }, [specBase]);

  const spec = useMemo(() => {
    if (!specBase) return null;
    if (!sort.ref || !sortKeys.some((k) => k.value === sort.ref)) return specBase;
    return { ...specBase, sort: [{ ref: sort.ref, dir: sort.dir }] };
  }, [specBase, sort, sortKeys]);

  const why = requirements(type, wells);
  const suggested = useMemo(() => suggest(wells, fieldsByName), [wells, fieldsByName]);

  // ── the live preview: debounced, and every edit cancels the previous query ──
  useEffect(() => {
    if (!spec || why) { setResult(null); return undefined; }
    const t0 = setTimeout(() => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setQBusy(true); setQErr('');
      runQuery(spec, { signal: ac.signal })
        .then((r) => { setResult(r); setQBusy(false); })
        .catch((e) => { if (e.name !== 'AbortError') { setQErr(String(e.message || e)); setQBusy(false); } });
    }, 220);
    return () => clearTimeout(t0);
  }, [spec, why, nonce]);

  const addField = useCallback((f) => {
    // the "+" path: put it where it belongs for the current chart type
    setWells((prev) => {
      if (f.role === 'measure') {
        return { ...prev, y: [...prev.y, { field: f.name, agg: 'sum', label: f.label }].slice(0, 6) };
      }
      if (!prev.x.length) return { ...prev, x: [{ field: f.name, grain: f.kind === 'date' ? 'day' : undefined, label: f.label }] };
      if (!prev.series.length) return { ...prev, series: [{ field: f.name, label: f.label }] };
      return { ...prev, x: [{ field: f.name, grain: f.kind === 'date' ? 'day' : undefined, label: f.label }] };
    });
  }, []);

  const onTable = useCallback((t) => {
    setTable(t); setIntegration(firstTool(tables.find((x) => x.name === t))); setOriginDashId(null); setWells(EMPTY_WELLS); setFilters([]); setSort({ ref: '', dir: 'desc' });
    setRange((r) => ({ ...r, field: '' }));       // a date field belongs to a table, not to a range
  }, []);

  /* Switching tool PRUNES the wells and filters rather than clearing them, and that matters: a
     jira-only field left in a well after switching to stripe still COMPILES (it is a real field on
     the table) and renders a silently all-null chart — the worse failure. Anything that survives is
     a real column, which belongs to every tool. */
  const onIntegration = useCallback((v) => {
    setIntegration(v);
    const ok = (it) => { const f = fieldsByName[it.field]; return !f || fieldInScope(f, v); };
    setWells((prev) => ({
      x: (prev.x || []).filter(ok), y: (prev.y || []).filter(ok),
      series: (prev.series || []).filter(ok), size: (prev.size || []).filter(ok),
    }));
    setFilters((prev) => prev.filter((f) => {
      const fd = fieldsByName[f.field];
      return !fd || fieldInScope(fd, v);
    }));
  }, [fieldsByName]);

  /* The filter VALUE picker, finally wired: /api/bi/values returns distinct values ordered by
     FREQUENCY, which is why a plain menu is usable without paging — the values you want are first. */
  const pickValues = useCallback(async (anchor, i) => {
    const f = filters[i];
    if (!f || VALUELESS_OPS.has(f.op)) return;
    try {
      const d = await getValues(table, f.field, { limit: 200 });
      const vals = d?.values || [];
      openMenu(anchor, vals.length ? vals.map((v) => ({
        label: v.value === null || v.value === '' ? '(blank)' : String(v.value),
        sub: v.count != null ? Number(v.count).toLocaleString() : undefined,
        selected: String(f.value) === String(v.value),
        onClick: () => setFilters((prev) => prev.map((x, j) => (j === i ? { ...x, value: v.value } : x))),
      })) : [{ label: 'No values found', onClick: () => {} }], { search: true, placeholder: 'Search values…' });
    } catch (e) { toast(String(e.message || e)); }
  }, [filters, table, openMenu]);

  const persistChart = useCallback(async ({ asNew = false } = {}) => {
    // `asNew` FORKS: sending no id makes the backend create a chart instead of overwriting the one
    // that was loaded, which is what "Save as a new chart" has to mean — the original must be left
    // exactly as it was, including on every dashboard already showing it.
    const saved = await saveChart({
      id: asNew ? null : editingId, title: title.trim() || autoTitle(wells, fieldsByName, type),
      chart_type: type, spec: { ...spec, format: fmt },
    });
    setCharts((prev) => [saved, ...prev.filter((c) => c.id !== saved.id)]);
    setEditingId(saved.id);
    return saved;
  }, [editingId, title, wells, fieldsByName, type, spec, fmt]);

  const onSave = useCallback(async () => {
    if (why) { toast(why); return; }
    try {
      await persistChart();
      toast(editingId ? 'Chart updated' : 'Chart saved');
    } catch (e) { toast(String(e.message || e)); }
  }, [why, editingId, persistChart]);

  const openDash = useCallback(async (id) => {
    try {
      const d = await getDashboard(id);
      const stored = (d.dashboard?.filters || []).find((f) => f && f.origin === 'daterange');
      // The dashboard range is persisted as its PRESET, so "Last 30 days" stays relative across
      // reloads. A chart saved in Explore stores concrete dates instead — the query needs them, and
      // re-relativising someone's saved chart would quietly change what it reports.
      setDashRange(stored
        ? { preset: stored.preset || 'custom', custom: stored.custom || null, field: stored.field || '' }
        : { ...EMPTY_RANGE });
      setDash({ ...d.dashboard, charts: d.charts || [] });
      setXf([]); setMode('dashboard');
    } catch (e) { toast(String(e.message || e)); }
  }, []);

  const submitSave = useCallback(async ({ dashboardIds, newTitles, asNew = false }) => {
    const saved = await persistChart({ asNew });
    if (asNew) setOriginDashId(null);        // a fork belongs to no dashboard until it is added to one
    if (!dashboardIds.length && !newTitles.length) {
      toast(editingId && !asNew ? 'Chart updated' : 'Chart saved');
      return;
    }
    const r = await saveChartToDashboards(saved.id, { dashboardIds, newTitles });
    setDashboards((prev) => {
      const byId = Object.fromEntries(r.dashboards.map((d) => [d.id, d]));
      const merged = prev.map((d) => byId[d.id] || d);
      return [...r.dashboards.filter((d) => !prev.some((p) => p.id === d.id)), ...merged];
    });
    if (dash && r.dashboards.some((d) => d.id === dash.id)) await openDash(dash.id);
    const missed = r.requested - r.added;
    toast(`Saved to ${r.added} dashboard${r.added === 1 ? '' : 's'}${missed > 0 ? ` · ${missed} could not be found` : ''}`);
  }, [persistChart, editingId, dash, openDash]);

  // `fromDashId` records that this chart was opened FROM a dashboard, so the save control can say
  // where an update lands. Opening from the library passes nothing and the copy stays general.
  const loadChart = useCallback((c, fromDashId = null) => {
    setOriginDashId(fromDashId);
    setEditingId(c.id); setTitle(c.title); setType(c.chart_type || 'bar');
    setTable(c.spec?.table || table);
    // the tool scope round-trips out of the saved filters; buildSpec re-adds it from `integration`,
    // so it must NOT stay in the editable filter list or it would be applied twice
    const saved = c.spec?.filters || [];
    const scopeF = saved.find((f) => f && f.origin === 'scope');
    setIntegration(scopeF ? String(scopeF.value ?? '') : '');
    setFilters(saved.filter((f) => f && f.origin !== 'scope'));
    setRange(rangeFromSpec(c.spec?.date_range));
    setSort({ ref: c.spec?.sort?.[0]?.ref || '', dir: c.spec?.sort?.[0]?.dir || 'desc' });
    setLimit(c.spec?.limit || 50);
    setCalc(c.spec?.options?.calculation || 'none');
    setFmt(c.spec?.format || { style: 'number', compact: true });
    // rebuild the wells from the saved spec
    const t = CHART_BY_ID[c.chart_type] || CHART_BY_ID.bar;
    const nx = { ...EMPTY_WELLS };
    const gwells = t.wells.filter((w) => w.kind === 'grouping');
    (c.spec?.dimensions || []).forEach((d, i) => {
      const w = gwells[Math.min(i, gwells.length - 1)];
      if (w) nx[w.key] = [...(nx[w.key] || []), { field: d.field, grain: d.grain, label: d.label }];
    });
    nx.y = (c.spec?.measures || []).map((m) => ({ field: m.field, agg: m.agg, label: m.label }));
    setWells(nx);
    setMode('explore');
  }, [table]);

  // ── dashboard ──
  const newDash = useCallback(async () => {
    try {
      const d = await saveDashboard({ title: `Dashboard ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`, layout: [], filters: [] });
      setDashboards((p) => [d, ...p]);
      setDash({ ...d, charts: [] }); setDashRange({ ...EMPTY_RANGE }); setMode('dashboard');
    } catch (e) { toast(String(e.message || e)); }
  }, []);

  const persistLayout = useCallback(async (layout, charts_) => {
    if (!dash) return;
    setDash((d) => ({ ...d, layout, charts: charts_ ?? d.charts }));
    try { await saveDashboard({ id: dash.id, title: dash.title, layout, filters: dash.filters || [] }); }
    catch (e) { toast(String(e.message || e)); }
  }, [dash]);

  /* The dashboard range lives in `bi_dashboards.filters` — a column that was round-tripped and never
     read. It is stored there and stripped before the query, never merged into the tile's filter
     list: it has to reach `spec.date_range` to get per-table field resolution. */
  const persistRange = useCallback(async (next) => {
    setDashRange(next);
    if (!dash) return;
    const rest = (dash.filters || []).filter((f) => !(f && f.origin === 'daterange'));
    const nf = next.preset === 'all' ? rest : [...rest, { origin: 'daterange', ...next }];
    setDash((d) => ({ ...d, filters: nf }));
    try { await saveDashboard({ id: dash.id, title: dash.title, layout: dash.layout || [], filters: nf }); }
    catch (e) { toast(String(e.message || e)); }
  }, [dash]);

  const addToDash = useCallback(async (chart) => {
    if (!dash) { toast('Open or create a dashboard first'); return; }
    if ((dash.layout || []).some((t) => t.chart_id === chart.id)) { toast('Already on this dashboard'); return; }
    const layout = [...(dash.layout || []), { chart_id: chart.id }];
    await persistLayout(layout, [...(dash.charts || []), chart]);
    toast(`Added to ${dash.title}`);
  }, [dash, persistLayout]);

  /* Clicking a mark filters every OTHER tile. Self-exclusion is the load-bearing rule: without it
     the source chart collapses to the one bar you clicked and you cannot deselect. */
  const onCrossFilter = useCallback((sourceChart, sel) => {
    const dimField = sourceChart.spec?.dimensions?.[0]?.field;
    if (!dimField) return;
    setXf((prev) => {
      const same = prev.find((f) => f.field === dimField && f.__src === sourceChart.id);
      if (same && String(same.value) === String(sel.category)) return prev.filter((f) => f !== same);
      const rest = prev.filter((f) => !(f.field === dimField && f.__src === sourceChart.id));
      return [...rest, { field: dimField, op: 'eq', value: sel.category, origin: 'crossfilter', __src: sourceChart.id }];
    });
  }, []);

  /* A STABLE filter array per tile. `Tile`'s query effect keys on its spec, so handing each tile a
     freshly-built `xf.filter(...)` would re-run every tile's query on every parent render — a query
     storm during a resize drag. The cache is rebuilt only when `xf` itself changes. */
  const filtersFor = useMemo(() => {
    const cache = new Map();
    return (cid) => {
      if (!cache.has(cid)) cache.set(cid, xf.filter((f) => f.__src !== cid));
      return cache.get(cid);
    };
  }, [xf]);
  const dashDateRange = useMemo(() => toDateRange(dashRange), [dashRange]);

  const exportCsv = useCallback(() => {
    if (!result?.rows?.length) return;
    const cols = result.columns;
    const esc = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      // a cell starting with = + - @ is executed as a formula by Excel; a leading quote neutralises it
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csv = [cols.map((c) => esc(c.label)).join(','),
      ...result.rows.map((r) => cols.map((c) => esc(r[c.key])).join(','))].join('\n');
    // the BOM is what stops Excel mangling non-ASCII
    const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(title || 'chart').replace(/[^\w-]+/g, '_')}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
  }, [result, title]);

  // ── render ──
  if (loading) {
    return (
      <div className="view__pad view__pad--wide">
        <div className="phead"><div className="phead__title"><h1>BI Dashboard</h1></div></div>
        <div className="card card--pad row gap2"><Spinner /> Reading your data model…</div>
      </div>
    );
  }
  if (fatal) {
    return (
      <div className="view__pad view__pad--wide">
        <div className="phead"><div className="phead__title"><h1>BI Dashboard</h1></div></div>
        <div className="card card--pad bi-fatal">
          <Icon name="alertTriangle" size={18} />
          <div><b>Could not read the data model.</b><div className="faint">{fatal}</div></div>
        </div>
      </div>
    );
  }

  /* A BRAND-NEW workspace has all 32 KG types but ZERO rows, so there is genuinely nothing to
     chart. Say that, and say what fixes it — rendering an empty panel reads as a broken tool.
     (The Data and Graph sections behave the same way for the same reason.) */
  if (!tables.length) {
    return (
      <div className="view__pad view__pad--wide">
        <div className="phead">
          <div className="phead__title">
            <div className="eyebrow">{schema?.database ? `LIVE · ${schema.database}` : 'BUSINESS INTELLIGENCE'}</div>
            <h1>BI Dashboard</h1>
          </div>
        </div>
        <div className="card card--pad bi-fatal">
          <Icon name="chart" size={20} />
          <div>
            <b>This workspace has no data to chart yet.</b>
            <div className="faint" style={{ fontSize: 'var(--t-sm)', marginTop: 4 }}>
              BI reads <code>{schema?.database || 'this workspace'}</code> live — nothing is copied.
              Connect a source and run the AI Brain, and every table appears here automatically.
            </div>
          </div>
          <Button size="sm" variant="ghost" onClick={() => onNavigate && onNavigate('integrations')}>
            Connect a source
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="view__pad view__pad--wide bi-root">
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">
            {schema?.database ? `LIVE · ${schema.database}` : 'BUSINESS INTELLIGENCE'}
            {schema?.total_rows ? ` · ${schema.total_rows.toLocaleString()} rows` : ''}
          </div>
          <h1>BI Dashboard</h1>
        </div>
        <div className="row gap2">
          <span className="seg seg--box" role="tablist">
            <button className={`seg__item${mode === 'explore' ? ' seg__item--active' : ''}`}
              onClick={() => setMode('explore')} role="tab">Explore</button>
            <button className={`seg__item${mode === 'dashboard' ? ' seg__item--active' : ''}`}
              onClick={() => setMode('dashboard')} role="tab">Dashboards</button>
          </span>
          {mode === 'explore' ? (
            <>
              <Button size="sm" variant="ghost" onClick={exportCsv} disabled={!result?.rows?.length}>
                <Icon name="upload" size={14} /> CSV
              </Button>
              {/* Split control, upper right: the button saves the chart, the caret opens the
                  dashboard picker (one or many, plus create-new). */}
              <span className="bi-savebtn">
                <Button size="sm" onClick={onSave} disabled={!!why}>
                  <Icon name={editingId ? 'check' : 'plus'} size={14} /> {editingId ? 'Update' : 'Save chart'}
                </Button>
                <button type="button" className="bi-savebtn__more" disabled={!!why}
                  title="Save to dashboards…" onClick={() => (why ? toast(why) : setSaveOpen(true))}>
                  <Icon name="chevDown" size={12} />
                </button>
                {/* Rendered INSIDE the split control so it hangs off it — the whole point of the
                    change from a modal is that the choice appears where the button is. */}
                <BiSaveModal open={saveOpen} onClose={() => setSaveOpen(false)} editingId={editingId}
                  title={title} onTitle={setTitle} placeholder={autoTitle(wells, fieldsByName, type)}
                  originDash={dashboards.find((d) => d.id === originDashId) || null}
                  onSubmit={submitSave} />
              </span>
            </>
          ) : <Button size="sm" onClick={newDash}><Icon name="plus" size={14} /> New dashboard</Button>}
        </div>
      </div>

      {mode === 'explore' ? (
        <div className="bi-explore">
          <TypeRail type={type} onType={setType} wells={wells} suggested={suggested} />

          <div className="bi-stage">
            <div className="bi-stage__bar">
              <input className="bi-title" value={title} placeholder={autoTitle(wells, fieldsByName, type)}
                onChange={(e) => setTitle(e.target.value)} />
              <BiDateRange range={range} onRange={setRange} disabled={!dateFields.length}
                title={dateFields.length ? undefined : 'This table has no date field to filter on'} />
              {dateFields.length > 1 ? (
                <Select sm className="bi-dd bi-dd--inline" value={range.field || ''}
                  placeholder="Auto date field" searchPlaceholder="Search date fields…"
                  onChange={(v) => setRange((r) => ({ ...r, field: v }))}
                  options={[{ value: '', label: 'Auto date field', icon: 'calendar' },
                    ...dateFields.map((n) => ({ value: n, label: n.split('.').pop(), sub: n, icon: 'calendar' }))]} />
              ) : null}
              <span className="grow" />
              {result ? (
                <span className="bi-meta">
                  {result.row_count} rows · {result.elapsed_ms}ms
                  {result.truncated ? ' · truncated' : ''}
                  {/* a count_distinct above BI_DISTINCT_SCAN_CAP silently under-counts; saying so is
                      a correctness disclosure, not decoration */}
                  {result.approximate ? <b title="A distinct count exceeded the scan cap, so it is a lower bound"> · approximate</b> : null}
                  {dateRange && result.date_range?.applied === false
                    ? <b title="This table has no date field, so the range was skipped"> · no date field</b> : null}
                  <button type="button" onClick={() => setShowSql((s) => !s)}>SQL</button>
                </span>
              ) : null}
              <button type="button" className="bi-icobtn" title="Re-run the query"
                onClick={() => setNonce((n) => n + 1)}><Icon name="refresh" size={13} /></button>
              {qBusy ? <Spinner /> : null}
            </div>
            <FilterBar filters={filters} setFilters={setFilters}
              scope={activeTable?.scope ? integration : ''}
              fieldsByName={fieldsByName} fields={scopedFields}
              onPickValues={pickValues} />
            {showSql && result?.sql ? <pre className="bi-sql">{result.sql}</pre> : null}
            <div className="bi-canvas">
              {why ? (
                <div className="bi-canvas__hint">
                  <Icon name={CHART_BY_ID[type]?.icon || 'chart'} size={22} />
                  <b>{why}</b>
                  <span className="faint">Pick a tool and a field on the right, or drag one into a well</span>
                </div>
              ) : qErr ? (
                <div className="bi-canvas__hint bi-canvas__hint--err">
                  <Icon name="alertTriangle" size={20} /><b>{qErr}</b>
                </div>
              ) : (
                <BiChart type={type} result={result} format={fmt}
                  onSelect={(sel) => {
                    const d = spec?.dimensions?.[0]?.field;
                    if (d) setFilters((p) => [...p.filter((f) => f.field !== d),
                      { field: d, op: 'eq', value: sel.category }]);
                  }} />
              )}
            </div>
          </div>

          <aside className="bi-panel bi-panel--cfg">
            <div className="bi-panel__hd">Build</div>
            <div className="bi-panel__scroll">
              <div className="bi-panel__grp">Data source</div>
              {/* Source only: which table, which tool. Every FIELD choice happens in the well that
                  will hold it — see the note in DataPanel. */}
              <DataPanel tables={tables} table={table} onTable={onTable}
                scope={activeTable?.scope} integration={integration} onIntegration={onIntegration} />
              <div className="bi-panel__grp">Fields</div>
              <FieldWells type={type} wells={wells} setWells={setWells} fieldsByName={fieldsByName}
                fields={scopedFields} integration={integration} />
              <div className="bi-panel__grp">Sort &amp; limit</div>
              <div className="bi-opts">
                <div className="bi-opts__f"><span>Sort by</span>
                  <span className="bi-opts__row">
                    <Select sm className="bi-dd" value={sort.ref}
                      placeholder="Default (top values)" search={false}
                      onChange={(v) => setSort((s) => ({ ...s, ref: v }))}
                      options={[{ value: '', label: 'Default (top values)', icon: 'dot' }, ...sortKeys]} />
                    <button type="button" className="bi-icobtn"
                      title={sort.dir === 'desc' ? 'Descending' : 'Ascending'}
                      onClick={() => setSort((s) => ({ ...s, dir: s.dir === 'desc' ? 'asc' : 'desc' }))}>
                      <Icon name={sort.dir === 'desc' ? 'arrowDn' : 'arrowUp'} size={13} />
                    </button>
                  </span>
                </div>
                <div className="bi-opts__f"><span>Top N</span>
                  <Select sm className="bi-dd" value={limit} search={false}
                    onChange={(v) => setLimit(Number(v))}
                    options={LIMITS.map((n) => ({ value: n, label: n.toLocaleString() }))} />
                </div>
                <div className="bi-opts__f"><span>Calculation</span>
                  <Select sm className="bi-dd" value={calc} search={false} onChange={setCalc} options={CALCS} />
                </div>
              </div>
              <div className="bi-panel__grp">Format</div>
              <div className="bi-opts">
                <div className="bi-opts__f"><span>Numbers</span>
                  <Select sm className="bi-dd" value={fmt.style} search={false}
                    onChange={(v) => setFmt((f) => ({ ...f, style: v }))} options={FMT_STYLES} />
                </div>
                {fmt.style === 'currency' ? (
                  <div className="bi-opts__f"><span>Currency</span>
                    <Select sm className="bi-dd" value={fmt.currency || 'USD'} search={false}
                      onChange={(v) => setFmt((f) => ({ ...f, currency: v }))} options={CURRENCIES} />
                  </div>
                ) : null}
                <div className="bi-opts__f"><span>Decimals</span>
                  <Select sm className="bi-dd" value={fmt.decimals ?? ''} search={false}
                    onChange={(v) => setFmt((f) => ({ ...f, decimals: v === '' ? undefined : Number(v) }))}
                    options={DECIMALS} />
                </div>
                <label className="bi-opts__chk">
                  <input type="checkbox" checked={!!fmt.compact}
                    onChange={(e) => setFmt((f) => ({ ...f, compact: e.target.checked }))} />
                  Compact (1.2K)
                </label>
              </div>
              {charts.length ? (
                <>
                  <div className="bi-panel__grp">Saved charts<span>{charts.length}</span></div>
                  {charts.map((c) => (
                    <div key={c.id} className={`bi-saved${editingId === c.id ? ' bi-saved--on' : ''}`}>
                      <button type="button" className="bi-saved__m" onClick={() => loadChart(c)}>
                        <Icon name={CHART_BY_ID[c.chart_type]?.icon || 'chart'} size={12} />
                        <span>{c.title}</span>
                      </button>
                      <button type="button" title="Add to the open dashboard" onClick={() => addToDash(c)}>
                        <Icon name="grid" size={11} />
                      </button>
                      <button type="button" title="Delete" onClick={async () => {
                        await deleteChart(c.id);
                        setCharts((p) => p.filter((x) => x.id !== c.id));
                        if (editingId === c.id) setEditingId(null);
                      }}><Icon name="trash" size={11} /></button>
                    </div>
                  ))}
                </>
              ) : null}
            </div>
          </aside>
        </div>
      ) : (
        <div className="bi-dash">
          <div className="bi-dash__bar">
            <Select className="bi-dd" value={dash?.id || ''} placeholder="Choose a dashboard…"
              icon="grid" searchPlaceholder="Search dashboards…"
              onChange={(v) => v && openDash(v)}
              options={dashboards.map((d) => ({
                value: d.id, label: d.title, icon: 'grid',
                sub: d.tile_count != null ? `${d.tile_count} tile${d.tile_count === 1 ? '' : 's'}` : undefined,
              }))} />
            {dash ? (
              <>
                {/* ONE range for the whole board. No field picker here on purpose: tiles sit on
                    different tables, and the backend resolves the right date column per table. */}
                <BiDateRange range={dashRange} onRange={persistRange}
                  title={`Applies to every tile · ${rangeLabel(dashRange)}`} />
                <button type="button" className="bi-icobtn" title="Re-run every tile"
                  onClick={() => setDashNonce((n) => n + 1)}><Icon name="refresh" size={13} /></button>
                <span className="grow" />
                {xf.length ? (
                  <span className="bi-xf">
                    <Icon name="filter" size={12} />
                    {xf.map((f) => `${fieldLeaf({ name: f.field })} = ${f.value}`).join(' · ')}
                    <button type="button" onClick={() => setXf([])}>clear</button>
                  </span>
                ) : <span className="faint bi-hintline">Click a mark to cross-filter · drag a tile by its grip to place it</span>}
                <Button size="sm" variant="ghost" onClick={async () => {
                  await deleteDashboard(dash.id);
                  setDashboards((p) => p.filter((d) => d.id !== dash.id));
                  setDash(null);
                }}><Icon name="trash" size={13} /> Delete</Button>
              </>
            ) : null}
          </div>
          {!dash ? (
            <div className="bi-canvas__hint">
              <Icon name="grid" size={22} />
              <b>{dashboards.length ? 'Choose a dashboard above' : 'No dashboards yet'}</b>
              <span className="faint">Build charts in Explore, then save them onto one or more dashboards.</span>
            </div>
          ) : !(dash.layout || []).length ? (
            <div className="bi-canvas__hint">
              <Icon name="grid" size={22} />
              <b>{dash.title} is empty</b>
              <span className="faint">
                In Explore, open the caret beside Save chart and tick this dashboard.
              </span>
            </div>
          ) : (
            <BiCanvas items={dash.layout || []} onLayout={(next) => persistLayout(next)}
              renderItem={(tile, ctx) => {
                const chart = (dash.charts || []).find((c) => c.id === tile.chart_id);
                if (!chart) return null;
                return (
                  <Tile chart={chart} height={ctx.height}
                    dragging={ctx.dragging} onMoveStart={ctx.onMoveStart} onHeightStart={ctx.onHeightStart}
                    filters={filtersFor(chart.id)}          /* SELF-EXCLUSION, stable identity */
                    dateRange={dashDateRange} nonce={dashNonce}
                    onCrossFilter={onCrossFilter}
                    onEdit={() => loadChart(chart, dash.id)}
                    onRemove={() => persistLayout((dash.layout || []).filter((t) => t.chart_id !== tile.chart_id))} />
                );
              }} />
          )}
        </div>
      )}

    </div>
  );
}

function autoTitle(wells, fieldsByName, type) {
  const m = wells.y?.[0];
  const d = wells.x?.[0];
  // `count` is a count of ROWS, so naming the anchor field reads as nonsense ("Count of integration
  // by integration"). Only a real aggregate names its field.
  const mn = !m ? ''
    : m.agg === 'count' ? 'Count'
      : `${(m.agg || 'sum').replace('_', ' ')} of ${fieldsByName[m.field]?.label || m.field}`;
  const dn = d ? ` by ${fieldsByName[d.field]?.label || d.field}` : '';
  const t = (mn + dn).trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : (CHART_BY_ID[type]?.name || 'Untitled chart');
}
