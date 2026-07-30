'use client';

/*
  BiPage — the BI section. Two modes over one engine:

    EXPLORE    build a chart: data panel -> field wells -> live preview -> save
    DASHBOARD  a grid of saved charts that cross-filter each other

  CROSS-FILTERING is the thing that makes it a dashboard rather than a chart gallery. Clicking a bar
  in one tile filters every OTHER tile — and deliberately not itself, because a chart that filters
  itself collapses to the single bar you clicked and locks you out of changing your mind.

  Layout is a 12-column CSS grid with per-tile spans and native drag-to-reorder. That is a considered
  choice over react-grid-layout: no dependency, no React-19 compat risk, and it survives the app's
  `zoom` ancestor — which breaks getBoundingClientRect-based drag libraries.
*/

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Button, Icon, Spinner } from '@/components/atmos-ui';
import { toast } from '@/lib/notify';
import BiChart from './BiChart';
import { DataPanel, FieldWells, TypePicker, FilterBar } from './BiPanels';
import { CHART_BY_ID, buildSpec, requirements, suggest } from './chartSpec';
import {
  getSchema, runQuery, getValues, listCharts, saveChart, deleteChart,
  listDashboards, getDashboard, saveDashboard, deleteDashboard,
} from '@/lib/biApi';
import './bi.css';

const EMPTY_WELLS = { x: [], y: [], series: [], size: [] };
const SPANS = [[3, 'S'], [4, 'M'], [6, 'L'], [12, 'Full']];

/* One tile on a dashboard: owns its own query, its own error boundary-ish state, and its own
   cancellation. A failing tile must never blank the dashboard. */
function Tile({ chart, filters, onCrossFilter, onRemove, onSpan, onEdit, span, height }) {
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(true);
  const abortRef = useRef(null);

  useEffect(() => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true); setErr('');
    // ambient dashboard filters merge into the tile's own saved filters
    const spec = { ...chart.spec, filters: [...(chart.spec.filters || []), ...filters] };
    runQuery(spec, { signal: ac.signal })
      .then((r) => { setRes(r); setBusy(false); })
      .catch((e) => { if (e.name !== 'AbortError') { setErr(String(e.message || e)); setBusy(false); } });
    return () => ac.abort();
  }, [chart.spec, filters]);

  return (
    <section className="bi-tile" style={{ gridColumn: `span ${span}` }}>
      <header className="bi-tile__hd">
        <span className="bi-tile__t" title={chart.title}>{chart.title}</span>
        {busy ? <Spinner /> : null}
        <span className="bi-tile__acts">
          {SPANS.map(([n, l]) => (
            <button key={n} type="button" className={span === n ? 'on' : undefined}
              onClick={() => onSpan(n)} title={`Width: ${l}`}>{l}</button>
          ))}
          <button type="button" onClick={onEdit} title="Edit in Explore"><Icon name="edit" size={12} /></button>
          <button type="button" onClick={onRemove} title="Remove from dashboard"><Icon name="x" size={12} /></button>
        </span>
      </header>
      <div className="bi-tile__body" style={{ height }}>
        {err ? <div className="bi-tile__err"><Icon name="alertTriangle" size={14} /> {err}</div>
          : <BiChart type={chart.chart_type} result={res} format={chart.spec?.format || {}}
              onSelect={(sel) => onCrossFilter(chart, sel)} />}
      </div>
    </section>
  );
}

export default function BiPage({ onNavigate }) {
  const [schema, setSchema] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState('');
  const [mode, setMode] = useState('explore');

  // explore state
  const [table, setTable] = useState('');
  const [type, setType] = useState('bar');
  const [wells, setWells] = useState(EMPTY_WELLS);
  const [filters, setFilters] = useState([]);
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
  const abortRef = useRef(null);

  // library + dashboard
  const [charts, setCharts] = useState([]);
  const [dashboards, setDashboards] = useState([]);
  const [dash, setDash] = useState(null);
  const [xf, setXf] = useState([]);            // cross-filters, live on the dashboard only

  const tables = schema?.tables || [];
  const activeTable = tables.find((t) => t.name === table);
  const fieldsByName = useMemo(
    () => Object.fromEntries((activeTable?.fields || []).map((f) => [f.name, f])), [activeTable]);

  // ── load the model ──
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s = await getSchema();
        if (!alive) return;
        setSchema(s);
        const first = (s.tables || []).find((t) => t.measure_count > 0) || (s.tables || [])[0];
        if (first) setTable(first.name);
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

  /* A sensible — and LEGAL — default the moment a table is chosen.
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
    const fields = activeTable.fields || [];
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
  }, [activeTable]);

  const spec = useMemo(() => (table
    ? buildSpec({ table, type, wells, filters, limit, calculation: calc })
    : null), [table, type, wells, filters, limit, calc]);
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
  }, [spec, why]);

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

  const onSave = useCallback(async () => {
    if (why) { toast(why); return; }
    try {
      const saved = await saveChart({
        id: editingId, title: title.trim() || autoTitle(wells, fieldsByName, type),
        chart_type: type, spec: { ...spec, format: fmt },
      });
      setCharts((prev) => {
        const rest = prev.filter((c) => c.id !== saved.id);
        return [saved, ...rest];
      });
      setEditingId(saved.id);
      toast(editingId ? 'Chart updated' : 'Chart saved');
    } catch (e) { toast(String(e.message || e)); }
  }, [why, editingId, title, wells, fieldsByName, type, spec, fmt]);

  const loadChart = useCallback((c) => {
    setEditingId(c.id); setTitle(c.title); setType(c.chart_type || 'bar');
    setTable(c.spec?.table || table);
    setFilters(c.spec?.filters || []);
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
  const openDash = useCallback(async (id) => {
    try {
      const d = await getDashboard(id);
      setDash({ ...d.dashboard, charts: d.charts || [] });
      setXf([]); setMode('dashboard');
    } catch (e) { toast(String(e.message || e)); }
  }, []);

  const newDash = useCallback(async () => {
    try {
      const d = await saveDashboard({ title: `Dashboard ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`, layout: [], filters: [] });
      setDashboards((p) => [d, ...p]);
      setDash({ ...d, charts: [] }); setMode('dashboard');
    } catch (e) { toast(String(e.message || e)); }
  }, []);

  const persistLayout = useCallback(async (layout, charts_) => {
    if (!dash) return;
    setDash((d) => ({ ...d, layout, charts: charts_ ?? d.charts }));
    try { await saveDashboard({ id: dash.id, title: dash.title, layout, filters: dash.filters || [] }); }
    catch (e) { toast(String(e.message || e)); }
  }, [dash]);

  const addToDash = useCallback(async (chart) => {
    if (!dash) { toast('Open or create a dashboard first'); return; }
    if ((dash.layout || []).some((t) => t.chart_id === chart.id)) { toast('Already on this dashboard'); return; }
    const layout = [...(dash.layout || []), { chart_id: chart.id, span: 6 }];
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
              <Button size="sm" onClick={onSave} disabled={!!why}>
                <Icon name={editingId ? 'check' : 'plus'} size={14} /> {editingId ? 'Update' : 'Save chart'}
              </Button>
            </>
          ) : <Button size="sm" onClick={newDash}><Icon name="plus" size={14} /> New dashboard</Button>}
        </div>
      </div>

      {mode === 'explore' ? (
        <div className="bi-explore">
          <DataPanel tables={tables} table={table} onTable={(t) => { setTable(t); setWells(EMPTY_WELLS); }}
            onAdd={addField} query={fieldQuery} onQuery={setFieldQuery} />

          <div className="bi-stage">
            <div className="bi-stage__bar">
              <input className="bi-title" value={title} placeholder={autoTitle(wells, fieldsByName, type)}
                onChange={(e) => setTitle(e.target.value)} />
              <span className="grow" />
              {result ? (
                <span className="bi-meta">
                  {result.row_count} rows · {result.elapsed_ms}ms
                  {result.truncated ? ' · truncated' : ''}
                  <button type="button" onClick={() => setShowSql((s) => !s)}>SQL</button>
                </span>
              ) : null}
              {qBusy ? <Spinner /> : null}
            </div>
            <FilterBar filters={filters} setFilters={setFilters} fieldsByName={fieldsByName} />
            {showSql && result?.sql ? <pre className="bi-sql">{result.sql}</pre> : null}
            <div className="bi-canvas">
              {why ? (
                <div className="bi-canvas__hint">
                  <Icon name={CHART_BY_ID[type]?.icon || 'chart'} size={22} />
                  <b>{why}</b>
                  <span className="faint">Drag a field from the left into a well, or press +</span>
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
              <FieldWells type={type} wells={wells} setWells={setWells} fieldsByName={fieldsByName} />
              <div className="bi-panel__grp">Chart type</div>
              <TypePicker type={type} onType={setType} wells={wells} suggested={suggested} />
              <div className="bi-panel__grp">Format</div>
              <div className="bi-opts">
                <label>Numbers
                  <select className="bi-select" value={fmt.style}
                    onChange={(e) => setFmt((f) => ({ ...f, style: e.target.value }))}>
                    <option value="number">Plain</option>
                    <option value="currency">Currency</option>
                    <option value="percent">Percent</option>
                  </select>
                </label>
                <label className="bi-opts__chk">
                  <input type="checkbox" checked={!!fmt.compact}
                    onChange={(e) => setFmt((f) => ({ ...f, compact: e.target.checked }))} />
                  Compact (1.2K)
                </label>
                <label>Calculation
                  <select className="bi-select" value={calc} onChange={(e) => setCalc(e.target.value)}>
                    <option value="none">None</option>
                    <option value="percent_of_total">Percent of total</option>
                    <option value="running_total">Running total</option>
                  </select>
                </label>
                <label>Top N
                  <select className="bi-select" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
                    {[10, 20, 50, 100, 500, 1000].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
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
                      <button type="button" title="Add to dashboard" onClick={() => addToDash(c)}>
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
            <select className="bi-select" value={dash?.id || ''}
              onChange={(e) => e.target.value && openDash(e.target.value)}>
              <option value="">Choose a dashboard…</option>
              {dashboards.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
            {dash ? (
              <>
                <span className="grow" />
                {xf.length ? (
                  <span className="bi-xf">
                    <Icon name="filter" size={12} />
                    {xf.map((f) => `${f.field} = ${f.value}`).join(' · ')}
                    <button type="button" onClick={() => setXf([])}>clear</button>
                  </span>
                ) : <span className="faint bi-hintline">Click any bar or slice to cross-filter the others</span>}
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
              <span className="faint">Build charts in Explore, then add them here with the grid button.</span>
            </div>
          ) : !(dash.layout || []).length ? (
            <div className="bi-canvas__hint">
              <Icon name="grid" size={22} />
              <b>{dash.title} is empty</b>
              <span className="faint">Go to Explore and press the grid button on a saved chart.</span>
            </div>
          ) : (
            <div className="bi-grid">
              {(dash.layout || []).map((tile) => {
                const chart = (dash.charts || []).find((c) => c.id === tile.chart_id);
                if (!chart) return null;
                return (
                  <Tile key={tile.chart_id} chart={chart} span={tile.span || 6} height={280}
                    filters={xf.filter((f) => f.__src !== chart.id)}   /* SELF-EXCLUSION */
                    onCrossFilter={onCrossFilter}
                    onEdit={() => loadChart(chart)}
                    onSpan={(n) => persistLayout((dash.layout || []).map((t) =>
                      (t.chart_id === tile.chart_id ? { ...t, span: n } : t)))}
                    onRemove={() => persistLayout((dash.layout || []).filter((t) => t.chart_id !== tile.chart_id))} />
                );
              })}
            </div>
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
