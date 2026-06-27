'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import './data.css';
import { getDataFacets, getDataRows, getGraphNode, getScrapedData } from '@/lib/dataApi';
import Dropdown from '@/components/ui/Dropdown';
import DataGraphView from './DataGraphView';

/* ─────────────────────────────────────────────────────────────────────────────
   Data — the single hub for ALL of this workspace's data. KG node tabs
   (All / Signals / Entities / Topics) + a "Scraped" tab over the web-scraped
   corpus. A top-left Table ⇄ Graph toggle re-renders the SAME filtered scope as
   the interactive validation graph. Rich filter rail · live search · pagination ·
   a row-detail drawer. Workspace-scoped server-side via arcade_kg.
   ──────────────────────────────────────────────────────────────────────────── */

const PAGE_SIZE = 50;

// ── color + label helpers (shared with the Graph explorer for visual consistency) ──
const INTEGRATIONS_ORDER = ['jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack',
  'teams', 'notion', 'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog',
  'datadog', 'sentry'];
const INTEGRATION_COLORS = Object.fromEntries(
  INTEGRATIONS_ORDER.map((slug, i) => [slug, `hsl(${Math.round((i * 137.508) % 360)} 47% 62%)`]));
const INTEGRATION_NAMES = {
  jira: 'Jira', linear: 'Linear', github: 'GitHub', gitlab: 'GitLab', zendesk: 'Zendesk',
  intercom: 'Intercom', slack: 'Slack', teams: 'Teams', notion: 'Notion', confluence: 'Confluence',
  figma: 'Figma', gdrive: 'Google Drive', stripe: 'Stripe', amplitude: 'Amplitude',
  mixpanel: 'Mixpanel', posthog: 'PostHog', datadog: 'Datadog', sentry: 'Sentry',
};
const ENTITY_COLORS = {
  person: '#e8835a', customer: '#e0a740', company: '#bd7d4c', product: '#5b9bd5', feature: '#52b86e',
  service: '#23b0a0', version: '#9d7fd6', bug: '#e8593f', incident: '#cf3b32', metric: '#36bccf',
  event: '#1863dc', file: '#9aa0a8', commit: '#8fa850', topic: '#f5a623', umbrella: '#f6c46a',
};
const NODE_TYPE_LABEL = { signal: 'Signal', entity: 'Entity', topic: 'Topic', umbrella: 'Umbrella' };
function hashHue(s) { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
const integColor = (slug) => (slug ? (INTEGRATION_COLORS[slug] || `hsl(${hashHue(slug)} 47% 62%)`) : '#8a8680');
const integName = (slug) => INTEGRATION_NAMES[slug] || (slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : '');
const titleCase = (s) => (s || '').replace(/[_-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
function nodeColor(r) {
  if (r.node_type === 'entity') return ENTITY_COLORS[r.entity_type] || '#9aa0a6';
  if (r.node_type === 'topic' || r.node_type === 'umbrella') return ENTITY_COLORS[r.node_type];
  return integColor(r.integration);
}
const cleanLabel = (s) => (s || '').replace(/\*\*/g, '').replace(/`/g, '').trim();
const fmtNum = (n) => (n == null ? '' : Number(n).toLocaleString());
function fmtWhen(iso) {
  if (!iso) return '';
  const d = new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T'));
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function toScalar(v) {
  if (v == null) return null;
  if (typeof v !== 'object') return String(v);
  if (Array.isArray(v)) {
    const flat = v.map((x) => (x && typeof x === 'object' ? x.name || x.title || x.text || x.displayName : x)).filter((x) => x != null && x !== '');
    return flat.length ? flat.slice(0, 6).join(', ') : null;
  }
  return v.name || v.displayName || v.login || v.title || v.email || v.value || null;
}
const SENTIMENT_COLOR = { positive: '#52b86e', negative: '#e8593f', neutral: '#9aa0a6', mixed: '#e0a740' };
const sentClass = (s) => { const v = (s || '').toLowerCase(); return v === 'positive' ? 'positive' : v === 'negative' ? 'negative' : v === 'mixed' ? 'mixed' : 'neutral'; };
function hostOf(url) { try { return new URL(url).hostname.replace('www.', ''); } catch { return url || ''; } }

const TABS = [
  { id: '', label: 'All', totalKey: 'nodes' },
  { id: 'signal', label: 'Signals', totalKey: 'signals' },
  { id: 'entity', label: 'Entities', totalKey: 'entities' },
  { id: 'topic', label: 'Topics', totalKey: 'topics' },
  { id: 'scraped', label: 'Scraped', totalKey: 'scraped' },
];
const SORTS = [
  { id: 'label', label: 'Name (A–Z)' },
  { id: 'recent', label: 'Most recent' },
  { id: 'sources', label: 'Most connected' },
];

function Icon({ id, className = 'ic' }) { return <svg className={className} aria-hidden="true"><use href={`#${id}`} /></svg>; }

function TypeBadge({ row }) {
  const c = nodeColor(row);
  return (
    <span className="data-typebadge" style={{ color: c, background: `${c}1c` }}>
      <span className="data-dot" style={{ background: c }} />
      {NODE_TYPE_LABEL[row.node_type] || row.node_type}
    </span>
  );
}

export default function DataPage({ openFilters = null, onConsumeOpen } = {}) {
  const [facets, setFacets] = useState(null);
  const [selTypes, setSelTypes] = useState([]);   // multi-select tabs; [] = All. ids ⊂ {signal,entity,topic,scraped}
  const [view, setView] = useState('table');      // table | graph
  const [searchInput, setSearchInput] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [integrations, setIntegrations] = useState([]);
  const [entityTypes, setEntityTypes] = useState([]);
  const [streams, setStreams] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [nodeIds, setNodeIds] = useState([]);      // exact node-id scope (deep-link from a signal cluster)
  const [scopeLabel, setScopeLabel] = useState(''); // context banner, e.g. "Cluster · Checkout failures"
  const [sort, setSort] = useState('label');
  const [page, setPage] = useState(1);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  // scraped corpus (the former Sources & scrapes section, now a tab here)
  const [scraped, setScraped] = useState(null);    // {items, status, query, ...}
  const [scrapedLoading, setScrapedLoading] = useState(false);
  const [sentiments, setSentiments] = useState([]); // scraped sentiment filter
  const [scrapedTypes, setScrapedTypes] = useState([]); // scraped type filter

  const [selected, setSelected] = useState(null);  // node id (KG) | scraped item
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [scrapedSel, setScrapedSel] = useState(null); // a scraped item being viewed

  // ── derived multi-select state ──
  const isAll = selTypes.length === 0;                          // nothing picked = All KG node types
  const kgTypes = useMemo(() => selTypes.filter((x) => x !== 'scraped'), [selTypes]);
  const wantScraped = selTypes.includes('scraped');
  const onlyScraped = wantScraped && kgTypes.length === 0;       // scraped-only view
  const showKg = isAll || kgTypes.length > 0;                    // render the KG table?
  const isScraped = onlyScraped;                                 // back-compat alias (scraped-only)
  const colKey = kgTypes.length === 1 ? kgTypes[0] : '';         // table columns: single type → its cols, else All
  const kgTypeParam = isAll ? '' : kgTypes.join(',');            // node_type list for the server

  // facets once
  useEffect(() => { getDataFacets().then(setFacets); }, []);

  // debounce the search box → searchQ (+ reset to page 1)
  useEffect(() => {
    const t = setTimeout(() => { setSearchQ(searchInput.trim()); setPage(1); }, 280);
    return () => clearTimeout(t);
  }, [searchInput]);

  // consume a deep-link filter (from an Identify signal-cluster → show its exact signals here)
  useEffect(() => {
    if (!openFilters) return;
    if (openFilters.tab != null) setSelTypes(openFilters.tab ? [openFilters.tab] : []);
    if (Array.isArray(openFilters.integrations)) setIntegrations(openFilters.integrations.filter(Boolean));
    if (Array.isArray(openFilters.nodeIds)) setNodeIds(openFilters.nodeIds);
    setScopeLabel(openFilters.title ? `Cluster · ${openFilters.title}` : 'Filtered from an initiative');
    setPage(1);
    onConsumeOpen && onConsumeOpen();
    // eslint-disable-next-line
  }, [openFilters]);

  // fetch a KG page whenever the query changes (table view, when KG types are in scope)
  useEffect(() => {
    if (!showKg) return;
    let live = true;
    setLoading(true);
    getDataRows({ nodeType: kgTypeParam, integrations, entityTypes, streams, routes, nodeIds, q: searchQ, page, pageSize: PAGE_SIZE, sort })
      .then((d) => { if (live) { setData(d); setLoading(false); } });
    return () => { live = false; };
  }, [showKg, kgTypeParam, integrations, entityTypes, streams, routes, nodeIds, searchQ, sort, page]);

  // load the scraped corpus on demand (first time the Scraped chip is selected)
  const loadScraped = useCallback(() => {
    setScrapedLoading(true);
    getScrapedData().then((d) => { setScraped(d); setScrapedLoading(false); });
  }, []);
  useEffect(() => { if (wantScraped && !scraped) loadScraped(); }, [wantScraped, scraped, loadScraped]);

  // scraped facets (sentiment / type) derived from the corpus
  const scrapedFacets = useMemo(() => {
    const items = scraped?.items || [];
    const sent = {}; const typ = {};
    for (const it of items) {
      const s = (it.sentiment || '').toLowerCase(); if (s) sent[s] = (sent[s] || 0) + 1;
      const ty = (it.type || '').toLowerCase(); if (ty) typ[ty] = (typ[ty] || 0) + 1;
    }
    const toArr = (o) => Object.entries(o).map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
    return { sentiments: toArr(sent), types: toArr(typ) };
  }, [scraped]);

  const scrapedFiltered = useMemo(() => {
    let items = scraped?.items || [];
    if (sentiments.length) items = items.filter((it) => sentiments.includes((it.sentiment || '').toLowerCase()));
    if (scrapedTypes.length) items = items.filter((it) => scrapedTypes.includes((it.type || '').toLowerCase()));
    if (searchQ) { const q = searchQ.toLowerCase(); items = items.filter((it) => `${it.title || ''} ${it.text || ''} ${it._url || ''}`.toLowerCase().includes(q)); }
    return items;
  }, [scraped, sentiments, scrapedTypes, searchQ]);

  const toggle = (arr, setArr, v) => { setArr(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]); setPage(1); };
  const selectAll = () => { setSelTypes([]); setPage(1); };   // the "All" chip = clear the multi-select
  const toggleType = (id) => {
    setSelTypes((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      // a scraped-ONLY selection has no graph → fall back to the table
      if (next.includes('scraped') && next.filter((x) => x !== 'scraped').length === 0) setView('table');
      return next;
    });
    setPage(1);
  };
  const activeFilterCount =
    (showKg ? integrations.length + entityTypes.length + streams.length + routes.length : 0) +
    (wantScraped ? sentiments.length + scrapedTypes.length : 0);
  const clearFilters = () => {
    setIntegrations([]); setEntityTypes([]); setStreams([]); setRoutes([]); setNodeIds([]); setScopeLabel('');
    setSentiments([]); setScrapedTypes([]); setPage(1);
  };
  const clearScope = () => { setNodeIds([]); setScopeLabel(''); setPage(1); };

  const openRow = useCallback(async (id) => {
    setScrapedSel(null); setSelected(id); setDetail(null); setDetailLoading(true);
    const d = await getGraphNode(id);
    setDetail(d); setDetailLoading(false);
  }, []);
  const closeDetail = () => { setSelected(null); setDetail(null); };

  // which filter groups are relevant for the current selection
  const hasSignal = isAll || kgTypes.includes('signal');
  const hasEntity = isAll || kgTypes.includes('entity');
  const showInteg = hasSignal;
  const showStreams = hasSignal;
  const showRoutes = hasSignal;
  const showEntityTypes = hasEntity;

  // node-types passed to the embedded graph, derived from the selection (adaptive scope)
  const graphNodeTypes = isAll ? [] : kgTypes.flatMap((x) => (x === 'topic' ? ['topic', 'umbrella'] : [x]));

  const rows = data?.rows || [];
  // unified table totals — KG comes from the server, scraped is client-side
  const total = isScraped ? scrapedFiltered.length : (data?.total || 0);
  const totalPages = isScraped ? Math.max(1, Math.ceil(scrapedFiltered.length / PAGE_SIZE)) : (data?.total_pages || 1);
  const scrapedRows = scrapedFiltered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const startN = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endN = Math.min(page * PAGE_SIZE, total);
  const tableLoading = isScraped ? scrapedLoading : loading;

  // scraped tab count for the tab strip
  const scrapedCount = scraped?.itemCount ?? (scraped?.items?.length ?? null);
  const tabCount = (tt) => (tt.id === 'scraped' ? (scrapedCount != null ? fmtNum(scrapedCount) : '') : fmtNum(facets?.totals?.[tt.totalKey]));

  const STATS = [
    { key: 'nodes', label: 'Records' },
    { key: 'signals', label: 'Signals' },
    { key: 'entities', label: 'Entities' },
    { key: 'topics', label: 'Topics' },
  ];

  return (
    <div className="data-page">
      {/* ── dark command band: title + tabular stat strip ── */}
      <header className="data-band">
        <div className="data-band-inner">
          <div className="data-band-titles">
            <span className="eyebrow data-eyebrow">Knowledge graph · explorer</span>
            <h1 className="data-title">Data <span className="data-title-2">browser</span></h1>
            <p className="data-band-lead">
              Every signal, entity, topic and web-scraped source in this workspace — search, filter, inspect the source-grounded record, or visualize the validation graph.
            </p>
          </div>
          <dl className="data-stats">
            {STATS.map((s) => (
              <div key={s.key} className={`data-stat${s.key === 'nodes' ? ' data-stat--lead' : ''}`}>
                <dt className="data-stat-label">{s.label}</dt>
                <dd className="data-stat-num">{facets ? fmtNum(facets?.totals?.[s.key]) : ''}</dd>
              </div>
            ))}
          </dl>
        </div>
      </header>

      {/* ── command bar: view toggle + search + node-type tabs + sort ── */}
      <div className="data-commandbar">
        {/* top-left: Table ⇄ Graph (visualize) toggle — hidden on the scraped tab */}
        {!isScraped && (
          <div className="data-viewtoggle" role="tablist" aria-label="View mode">
            <button role="tab" aria-selected={view === 'table'}
              className={`data-vt${view === 'table' ? ' data-vt--on' : ''}`} onClick={() => setView('table')}>
              <Icon id="i-db" /> Table
            </button>
            <button role="tab" aria-selected={view === 'graph'}
              className={`data-vt${view === 'graph' ? ' data-vt--on' : ''}`} onClick={() => setView('graph')}>
              <Icon id="i-share" /> Graph
            </button>
          </div>
        )}

        <div className="data-search">
          <Icon id="i-search" />
          <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
            placeholder={isScraped ? 'Search scraped sources…' : 'Search records by name…'} aria-label="Search data" />
          {searchInput
            ? <button className="data-search-x" onClick={() => setSearchInput('')} aria-label="Clear search"><Icon id="i-x" /></button>
            : <kbd className="data-search-kbd">/</kbd>}
        </div>

        {/* multi-select chips — pick any combination to mix & match (All = clear) */}
        <div className="data-tabs" role="group" aria-label="Data type (select any to combine)">
          {TABS.map((tt) => {
            const on = tt.id === '' ? isAll : selTypes.includes(tt.id);
            return (
              <button key={tt.id || 'all'} type="button" aria-pressed={on}
                className={`data-tab${on ? ' data-tab--on' : ''}`}
                onClick={() => (tt.id === '' ? selectAll() : toggleType(tt.id))}>
                {tt.label}
                <span className="data-tab-count">{tabCount(tt)}</span>
              </button>
            );
          })}
        </div>

        {!onlyScraped && view === 'table' && (
          <label className="data-sort">
            <span className="data-sort-lbl">Sort</span>
            <Dropdown className="data-dd" value={sort} onChange={(v) => { setSort(v); setPage(1); }} ariaLabel="Sort"
              options={SORTS.map((s) => ({ value: s.id, label: s.label }))} />
          </label>
        )}
        {wantScraped && (
          <button className="data-refresh" onClick={loadScraped} disabled={scrapedLoading} title="Refresh scraped data">
            <Icon id="i-refresh" /> Refresh
          </button>
        )}
      </div>

      {/* ── body: filter rail + content ── */}
      <div className="data-body">
        <aside className="data-rail">
          <div className="data-rail-top">
            <span className="data-rail-eyebrow"><Icon id="i-filter" className="ic data-rail-ico" />Refine</span>
            {activeFilterCount > 0 && <button className="data-rail-clear" onClick={clearFilters}>Clear ({activeFilterCount})</button>}
          </div>

          {showKg && (
            <>
              {showInteg && (
                <FilterGroup title="Integration" items={facets?.integrations} selected={integrations}
                  onToggle={(v) => toggle(integrations, setIntegrations, v)}
                  dot={(v) => integColor(v)} label={(v) => integName(v)} />
              )}
              {showEntityTypes && (
                <FilterGroup title="Entity type" items={facets?.entity_types} selected={entityTypes}
                  onToggle={(v) => toggle(entityTypes, setEntityTypes, v)}
                  dot={(v) => ENTITY_COLORS[v] || '#9aa0a6'} label={(v) => titleCase(v)} />
              )}
              {showStreams && view === 'table' && (
                <FilterGroup title="Stream" items={facets?.streams} selected={streams}
                  onToggle={(v) => toggle(streams, setStreams, v)} label={(v) => titleCase(v)} max={10} />
              )}
              {showRoutes && view === 'table' && (
                <FilterGroup title="Lane" items={facets?.routes} selected={routes}
                  onToggle={(v) => toggle(routes, setRoutes, v)} label={(v) => ROUTE_NAME[v] || v} />
              )}
            </>
          )}
          {wantScraped && (
            <>
              <FilterGroup title="Sentiment" items={scrapedFacets.sentiments} selected={sentiments}
                onToggle={(v) => toggle(sentiments, setSentiments, v)}
                dot={(v) => SENTIMENT_COLOR[v] || '#9aa0a6'} label={(v) => titleCase(v)} />
              <FilterGroup title="Type" items={scrapedFacets.types} selected={scrapedTypes}
                onToggle={(v) => toggle(scrapedTypes, setScrapedTypes, v)} label={(v) => titleCase(v)} max={12} />
              {(scrapedFacets.sentiments.length === 0 && scrapedFacets.types.length === 0) && (
                <p className="data-rail-note">Scraped filters appear once a scrape has collected data.</p>
              )}
            </>
          )}
          {view === 'graph' && showKg && (
            <p className="data-rail-note">Showing the validation graph for the selection above{(streams.length || routes.length) ? ' (stream / lane filters apply to the table only)' : ''}.</p>
          )}
        </aside>

        <section className="data-content">
          {/* GRAPH VIEW — the validation graph of the current selection (KG in scope) */}
          {showKg && view === 'graph' ? (
            <DataGraphView integrations={integrations} entityTypes={entityTypes} nodeTypes={graphNodeTypes} search={searchQ} />
          ) : (
            <>
              {/* result-context strip */}
              {showKg && scopeLabel && (
                <div className="data-scope">
                  <Icon id="i-share" className="ic" />
                  <span className="data-scope-label">{scopeLabel}</span>
                  <span className="data-scope-count">{nodeIds.length} signal{nodeIds.length === 1 ? '' : 's'}</span>
                  <button className="data-scope-x" onClick={clearScope} title="Clear this scope">Clear scope <Icon id="i-x" className="ic" /></button>
                </div>
              )}

              <div className="data-resultbar">
                <span className="data-resultbar-count">
                  {total === 0 && !wantScraped ? 'No records' : <><b>{fmtNum(total)}</b> {onlyScraped ? 'scraped source' + (total === 1 ? '' : 's') : (colKey ? (TABS.find((t) => t.id === colKey)?.label.toLowerCase() || 'records') : 'records')}</>}
                  {showKg && wantScraped && <span className="data-resultbar-extra"> + {fmtNum(scrapedFiltered.length)} scraped</span>}
                  {(activeFilterCount > 0 || searchQ || (showKg && scopeLabel)) && <span className="data-resultbar-filtered"> · filtered</span>}
                </span>
                {wantScraped && scraped?.query && <span className="data-resultbar-q">scrape: “{scraped.query}”</span>}
                {!wantScraped && searchQ && <span className="data-resultbar-q">“{searchQ}”</span>}
              </div>

              <div className="data-table-wrap">
                {onlyScraped ? (
                  <ScrapedTable rows={scrapedRows} loading={scrapedLoading} selected={scrapedSel}
                    onOpen={(it) => { setScrapedSel(it); setSelected(null); }} empty={!scrapedLoading && scrapedFiltered.length === 0}
                    hasFilters={activeFilterCount > 0 || !!searchQ} hasAny={(scraped?.items?.length || 0) > 0} />
                ) : (
                  <>
                    <DataTable tab={colKey} rows={rows} loading={loading} selected={selected} onOpen={openRow}
                      empty={!loading && rows.length === 0 && !wantScraped} hasFilters={activeFilterCount > 0 || !!searchQ} />
                    {wantScraped && (
                      <div className="data-mixscraped">
                        <div className="data-mixscraped-h"><Icon id="i-layers" className="ic" /> Scraped sources <span className="data-mixscraped-n">{fmtNum(scrapedFiltered.length)}</span></div>
                        <ScrapedTable rows={scrapedFiltered} loading={scrapedLoading} selected={scrapedSel}
                          onOpen={(it) => { setScrapedSel(it); setSelected(null); }} empty={!scrapedLoading && scrapedFiltered.length === 0}
                          hasFilters={activeFilterCount > 0 || !!searchQ} hasAny={(scraped?.items?.length || 0) > 0} />
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* ── pagination (KG rows; scraped is shown in full) ── */}
              <footer className="data-foot">
                <span className="data-foot-count">
                  {total === 0 ? (wantScraped ? `${fmtNum(scrapedFiltered.length)} scraped` : 'No records') : <>Showing <b>{fmtNum(startN)}–{fmtNum(endN)}</b> of <b>{fmtNum(total)}</b></>}
                </span>
                <div className="data-pager">
                  <button className="data-pgbtn" disabled={page <= 1 || tableLoading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    <Icon id="i-chev-left" /> Prev
                  </button>
                  <span className="data-pgnum">Page {fmtNum(page)} <i>/ {fmtNum(totalPages)}</i></span>
                  <button className="data-pgbtn" disabled={page >= totalPages || tableLoading} onClick={() => setPage((p) => p + 1)}>
                    Next <Icon id="i-chev-right" />
                  </button>
                </div>
              </footer>
            </>
          )}
        </section>
      </div>

      {/* ── detail drawers ── */}
      {selected && (
        <DetailDrawer detail={detail} loading={detailLoading} onClose={closeDetail} onOpen={openRow} />
      )}
      {scrapedSel && (
        <ScrapedDrawer item={scrapedSel} onClose={() => setScrapedSel(null)} />
      )}
    </div>
  );
}

const ROUTE_NAME = { S: 'Structured (S)', T: 'Text (T)', H: 'Hybrid (H)' };

function FilterGroup({ title, items, selected, onToggle, dot, label, max = 20 }) {
  const [expanded, setExpanded] = useState(false);
  if (!items || items.length === 0) return null;
  const shown = expanded ? items : items.slice(0, max);
  const sel = items.filter((it) => selected.includes(it.value)).length;
  return (
    <div className="data-fgroup">
      <div className="data-fgroup-head">
        <span className="data-fgroup-title">{title}</span>
        <span className="data-fgroup-tally">{sel ? `${sel}/${items.length}` : items.length}</span>
      </div>
      <div className="data-fgroup-items">
        {shown.map((it) => {
          const on = selected.includes(it.value);
          return (
            <button key={it.value} className={`data-fitem${on ? ' data-fitem--on' : ''}`} onClick={() => onToggle(it.value)}>
              <span className={`data-fcheck${on ? ' data-fcheck--on' : ''}`}>{on && <Icon id="i-check" />}</span>
              {dot && <span className="data-dot" style={{ background: dot(it.value) }} />}
              <span className="data-fitem-label">{label ? label(it.value) : it.value}</span>
              <span className="data-fitem-count">{fmtNum(it.count)}</span>
            </button>
          );
        })}
      </div>
      {items.length > max && (
        <button className="data-fgroup-more" onClick={() => setExpanded((x) => !x)}>
          {expanded ? 'Show less' : `Show ${items.length - max} more`}
        </button>
      )}
    </div>
  );
}

// columns per tab — a declarative grid so each view stays clean + scannable
const COLS = {
  '': ['name', 'type', 'integration', 'stream', 'route'],
  signal: ['name', 'integration', 'stream', 'route', 'when'],
  entity: ['name', 'etype', 'mentions', 'when'],
  topic: ['name', 'members'],
};
const COL_HEAD = { name: 'Name', type: 'Type', integration: 'Integration', stream: 'Stream',
  route: 'Lane', when: 'Added', etype: 'Entity type', mentions: 'Mentions', members: 'Members' };

function Cell({ col, row }) {
  switch (col) {
    case 'name': {
      const c = nodeColor(row);
      const sub = row.node_type === 'signal' ? [integName(row.integration), row.stream].filter(Boolean).join(' · ')
        : row.node_type === 'entity' ? titleCase(row.entity_type || 'entity')
        : `${fmtNum(row.member_count)} members`;
      return (
        <div className="data-cell-name">
          <span className="data-name-dot" style={{ background: c }} />
          <div className="data-name-text">
            <span className="data-name-main">{cleanLabel(row.label) || '(untitled)'}</span>
            <span className="data-name-sub">{sub}</span>
          </div>
        </div>
      );
    }
    case 'type': return <TypeBadge row={row} />;
    case 'integration': return row.integration
      ? <span className="data-pill"><span className="data-dot" style={{ background: integColor(row.integration) }} />{integName(row.integration)}</span>
      : <span className="data-muted"></span>;
    case 'stream': return row.stream ? <span className="data-mono">{titleCase(row.stream)}</span> : <span className="data-muted"></span>;
    case 'route': return row.route
      ? <span className={`data-route data-route--${row.route}`}>{row.route}</span>
      : <span className="data-muted"></span>;
    case 'when': return <span className="data-muted">{fmtWhen(row.created_at)}</span>;
    case 'etype': return row.entity_type
      ? <span className="data-pill"><span className="data-dot" style={{ background: ENTITY_COLORS[row.entity_type] || '#9aa0a6' }} />{titleCase(row.entity_type)}</span>
      : <span className="data-muted"></span>;
    case 'mentions': return <span className="data-num">{fmtNum(row.source_count)}</span>;
    case 'members': return <span className="data-num">{fmtNum(row.member_count)}</span>;
    default: return null;
  }
}

function DataTable({ tab, rows, loading, selected, onOpen, empty, hasFilters }) {
  const cols = COLS[tab] || COLS[''];
  const gridClass = `data-grid data-grid--${tab || 'all'}`;
  if (empty) {
    return (
      <div className="data-empty">
        <Icon id="i-db" className="data-empty-ico" />
        <div className="data-empty-title">{hasFilters ? 'No records match these filters' : 'No knowledge-graph data yet'}</div>
        <p className="data-empty-sub">
          {hasFilters
            ? 'Try clearing a filter or changing your search.'
            : 'Connect integrations and run the AI Brain to build this workspace’s knowledge graph — it’ll show up here.'}
        </p>
      </div>
    );
  }
  return (
    <div className={`data-table${loading ? ' data-table--loading' : ''}`}>
      <div className={`${gridClass} data-row data-row--head`}>
        {cols.map((c) => <div key={c} className={`data-th data-th--${c}`}>{COL_HEAD[c]}</div>)}
        <div className="data-th data-th--chev" />
      </div>
      {loading && rows.length === 0
        ? Array.from({ length: 10 }).map((_, i) => <div key={i} className={`${gridClass} data-row`}><div className="data-skelrow" /></div>)
        : rows.map((r) => (
          <button key={r.id} className={`${gridClass} data-row data-row--clickable${selected === r.id ? ' data-row--active' : ''}`} onClick={() => onOpen(r.id)}>
            {cols.map((c) => <div key={c} className={`data-td data-td--${c}`}><Cell col={c} row={r} /></div>)}
            <div className="data-td data-td--chev"><Icon id="i-chev-right" /></div>
          </button>
        ))}
    </div>
  );
}

/* ── scraped corpus table ── */
function ScrapedTable({ rows, loading, selected, onOpen, empty, hasFilters, hasAny }) {
  if (empty) {
    return (
      <div className="data-empty">
        <Icon id="i-layers" className="data-empty-ico" />
        <div className="data-empty-title">{hasFilters && hasAny ? 'No scraped sources match these filters' : 'No scraped data yet'}</div>
        <p className="data-empty-sub">
          {hasFilters && hasAny
            ? 'Try clearing a filter or changing your search.'
            : 'Ask the AI chat to scrape the web (e.g. “scrape reviews of …”). The collected sources land here.'}
        </p>
      </div>
    );
  }
  return (
    <div className={`data-table data-table--scraped${loading ? ' data-table--loading' : ''}`}>
      {rows.map((it, i) => (
        <button key={i} className={`data-scard${selected === it ? ' data-scard--active' : ''}`} onClick={() => onOpen(it)}>
          <div className="data-scard-head">
            <span className="data-scrapebadge"><Icon id="i-layers" className="ic" /> Scraped</span>
            {it.type && <span className="data-spill">{titleCase(it.type)}</span>}
            {it.sentiment && <span className={`data-sent data-sent--${sentClass(it.sentiment)}`}>{titleCase(it.sentiment)}</span>}
            {it.rating != null && <span className="data-srating">★ {it.rating}{it.scale ? ` / ${it.scale}` : ''}</span>}
            {it.date && <span className="data-sdate">{it.date}</span>}
            <Icon id="i-chev-right" className="ic data-scard-chev" />
          </div>
          {it.title && <div className="data-scard-title">{it.title}</div>}
          {it.text && <div className="data-scard-text">{it.text}</div>}
          {it._url && <span className="data-scard-src"><Icon id="i-link" className="ic" /> {hostOf(it._url)}</span>}
        </button>
      ))}
    </div>
  );
}

/* ── scraped item detail drawer ── */
function ScrapedDrawer({ item, onClose }) {
  const host = hostOf(item._url);
  return (
    <>
      <div className="data-drawer-scrim" onClick={onClose} />
      <aside className="data-drawer" role="dialog" aria-label="Scraped source detail">
        <header className="data-drawer-head">
          <span className="data-drawer-dot" style={{ background: SENTIMENT_COLOR[sentClass(item.sentiment)] }} />
          <div className="data-drawer-titles">
            <span className="data-drawer-kind">Scraped source{item.type ? ` · ${titleCase(item.type)}` : ''}</span>
            <h2 className="data-drawer-title">{item.title || host || 'Scraped item'}</h2>
          </div>
          <button className="data-drawer-x" onClick={onClose} aria-label="Close"><Icon id="i-x" /></button>
        </header>
        <div className="data-drawer-body">
          <div className="data-meta-grid">
            {item.sentiment && <Meta k="Sentiment" v={titleCase(item.sentiment)} />}
            {item.type && <Meta k="Type" v={titleCase(item.type)} />}
            {item.rating != null && <Meta k="Rating" v={`${item.rating}${item.scale ? ` / ${item.scale}` : ''}`} />}
            {item.date && <Meta k="Date" v={item.date} />}
            {host && <Meta k="Source" v={host} />}
          </div>
          {item.text && (
            <Section title="Content"><p className="data-text">{item.text}</p></Section>
          )}
          {item._url && (
            <Section title="Link">
              <a className="data-extlink" href={item._url} target="_blank" rel="noreferrer noopener">
                <Icon id="i-link" className="ic" /> {item._url}
              </a>
            </Section>
          )}
          <details className="data-raw">
            <summary>Raw item</summary>
            <pre>{JSON.stringify(item, null, 2)}</pre>
          </details>
        </div>
      </aside>
    </>
  );
}

/* ── KG node detail drawer ── */
const PAYLOAD_KEYS = ['summary', 'title', 'subject', 'name', 'status', 'state', 'priority', 'type',
  'issuetype', 'amount', 'currency', 'level', 'assignee', 'reporter', 'author', 'event', 'event_type',
  'channel', 'space', 'project', 'team', 'labels', 'tags', 'merged', 'created', 'created_at',
  'created_time', 'createdAt', 'event_time', 'timestamp', 'customer', 'description', 'message', 'culprit'];

function DetailDrawer({ detail, loading, onClose, onOpen }) {
  const node = detail?.node || detail || {};
  const src = detail?.source || {};
  const color = nodeColor({ node_type: node.node_type, entity_type: node.entity_type, integration: node.integration });
  const payloadRows = useMemo(() => {
    const p = src.payload || {};
    const out = [];
    for (const k of PAYLOAD_KEYS) {
      if (p[k] != null) { const v = toScalar(p[k]); if (v) out.push([k, v]); }
      if (out.length >= 12) break;
    }
    return out;
  }, [src.payload]);
  const fieldRows = useMemo(() => {
    const sf = src.structured_fields;
    if (!sf || typeof sf !== 'object') return [];
    return Object.entries(sf)
      .map(([k, v]) => [k, toScalar(v)])
      .filter(([, v]) => v != null && v !== '');
  }, [src.structured_fields]);
  const neighbors = [...(detail?.outbound || []).map((e) => ({ ...e, dir: 'out' })),
    ...(detail?.inbound || []).map((e) => ({ ...e, dir: 'in' }))].slice(0, 40);

  return (
    <>
      <div className="data-drawer-scrim" onClick={onClose} />
      <aside className="data-drawer" role="dialog" aria-label="Record detail">
        <header className="data-drawer-head">
          <span className="data-drawer-dot" style={{ background: color }} />
          <div className="data-drawer-titles">
            <span className="data-drawer-kind">
              {node.node_type === 'signal' ? `${integName(node.integration)}${node.stream ? ` · ${titleCase(node.stream)}` : ''}`
                : node.node_type === 'entity' ? titleCase(node.entity_type || 'entity')
                : NODE_TYPE_LABEL[node.node_type] || 'Record'}
            </span>
            <h2 className="data-drawer-title">{cleanLabel(node.label) || (loading ? 'Loading…' : 'Record')}</h2>
          </div>
          <button className="data-drawer-x" onClick={onClose} aria-label="Close"><Icon id="i-x" /></button>
        </header>

        {loading ? (
          <div className="data-drawer-body"><div className="data-skel" /><div className="data-skel" /></div>
        ) : !detail ? (
          <div className="data-drawer-body"><div className="data-empty-sub">Could not load this record.</div></div>
        ) : (
          <div className="data-drawer-body">
            <div className="data-meta-grid">
              {node.node_type && <Meta k="Type" v={NODE_TYPE_LABEL[node.node_type] || node.node_type} />}
              {node.integration && <Meta k="Integration" v={integName(node.integration)} />}
              {node.stream && <Meta k="Stream" v={titleCase(node.stream)} />}
              {node.route && <Meta k="Lane" v={ROUTE_NAME[node.route] || node.route} />}
              {node.entity_type && <Meta k="Entity type" v={titleCase(node.entity_type)} />}
              {node.degree != null && <Meta k="Connections" v={fmtNum(node.degree)} />}
              {node.source_count != null && <Meta k="Mentions" v={fmtNum(node.source_count)} />}
              {node.member_count != null && <Meta k="Members" v={fmtNum(node.member_count)} />}
            </div>

            {src.normalized_text && (
              <Section title="Signal text"><p className="data-text">{src.normalized_text}</p></Section>
            )}

            {fieldRows.length > 0 && (
              <Section title={`${integName(node.integration) || 'Integration'} fields`}>
                <div className="data-kv">{fieldRows.map(([k, v]) => (
                  <div className="data-kv-row" key={k}><span className="data-kv-k">{titleCase(k)}</span><span className="data-kv-v">{v}</span></div>
                ))}</div>
              </Section>
            )}

            {fieldRows.length === 0 && payloadRows.length > 0 && (
              <Section title="Source">
                <div className="data-kv">{payloadRows.map(([k, v]) => (
                  <div className="data-kv-row" key={k}><span className="data-kv-k">{titleCase(k)}</span><span className="data-kv-v">{v}</span></div>
                ))}</div>
              </Section>
            )}

            {Array.isArray(src.resolved_from) && src.resolved_from.length > 0 && (
              <Section title="Resolved from">
                <div className="data-chips">{src.resolved_from.slice(0, 30).map((m, i) => (
                  <span className="data-chip" key={i}>{m.mention_text}</span>
                ))}</div>
              </Section>
            )}

            {Array.isArray(src.keywords) && src.keywords.length > 0 && (
              <Section title="Keywords">
                <div className="data-chips">{src.keywords.slice(0, 24).map((k, i) => <span className="data-chip" key={i}>{k}</span>)}</div>
              </Section>
            )}

            {Array.isArray(detail.facts) && detail.facts.length > 0 && (
              <Section title="Facts">
                <div className="data-kv">{detail.facts.slice(0, 30).map((f, i) => (
                  <div className="data-kv-row" key={i}><span className="data-kv-k">{titleCase(f.predicate)}</span><span className="data-kv-v">{toScalar(f.value)}</span></div>
                ))}</div>
              </Section>
            )}

            {neighbors.length > 0 && (
              <Section title={`Connections (${neighbors.length})`}>
                <div className="data-neighbors">{neighbors.map((e, i) => (
                  <button key={i} className="data-neighbor" onClick={() => onOpen(e.id)}>
                    <span className="data-neighbor-dot" style={{ background: nodeColor({ node_type: e.node_type, entity_type: e.entity_type, integration: e.integration }) }} />
                    <span className="data-neighbor-rel">{e.dir === 'out' ? '→' : '←'} {(e.predicate || e.edge_type || '').toLowerCase().replace(/_/g, ' ')}</span>
                    <span className="data-neighbor-label">{cleanLabel(e.label)}</span>
                  </button>
                ))}</div>
              </Section>
            )}

            {src.payload && (
              <details className="data-raw">
                <summary>Raw payload</summary>
                <pre>{JSON.stringify(src.payload, null, 2)}</pre>
              </details>
            )}
          </div>
        )}
      </aside>
    </>
  );
}

function Meta({ k, v }) { return <div className="data-meta"><span className="data-meta-k">{k}</span><span className="data-meta-v">{v}</span></div>; }
function Section({ title, children }) {
  return <section className="data-section"><h3 className="data-section-title">{title}</h3>{children}</section>;
}
