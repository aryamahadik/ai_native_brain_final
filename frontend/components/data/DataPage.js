'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { getDataFacets, getDataRows, getGraph, getGraphNode, getScrapedData } from '@/lib/dataApi';
import { safeHref } from '@/lib/safeHref';
import DataSubnav from './DataSubnav';
import DataBrandLogo from './DataBrandLogo';
import StewardAvatar from './StewardAvatar';
import {
  Button, IconButton, Chip, Select, Icon, Drawer, Spinner, EmptyState, SegmentedControl,
} from '@/components/atmos-ui';

const DataGraphView = dynamic(() => import('./DataGraphView'), {
  ssr: false,
  loading: () => (
    <div className="row center gap2" style={{ padding: '80px 12px' }}>
      <Spinner size={16} />
      <p className="faint">Loading graph…</p>
    </div>
  ),
});
import {
  enrichRow, emptyPmFilters, passesPmFilters, buildFilterDefs, sourceSlugByName,
  pmTypeMeta, pmStatusMeta, formatFresh,
} from './dataPmMeta';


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
// drawer eyebrow — the record's kind line (integration·stream / entity type / node type)
function detailKind(detail, loading) {
  const node = detail?.node || detail || {};
  if (loading && !detail) return 'RECORD';
  const k = node.node_type === 'signal'
    ? `${integName(node.integration)}${node.stream ? ` · ${titleCase(node.stream)}` : ''}`
    : node.node_type === 'entity' ? titleCase(node.entity_type || 'entity')
    : NODE_TYPE_LABEL[node.node_type] || 'Record';
  return (k || 'Record').toUpperCase();
}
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

const SORTS = [
  { id: 'label', label: 'Name (A–Z)' },
  { id: 'recent', label: 'Most recent' },
  { id: 'sources', label: 'Most connected' },
];

function pmTypesToNodeTypes(types) {
  const out = new Set();
  for (const t of types || []) {
    if (t === 'entity') out.add('entity');
    if (t === 'signal') out.add('signal');
    if (t === 'topic') out.add('topic');
    if (t === 'umbrella') out.add('umbrella');
    if (t === 'metric') out.add('entity');   // metric = a metric-typed entity → scope to entity, refined client-side
  }
  return [...out];
}

function pmSourcesToSlugs(names, pool) {
  const slugs = [];
  for (const name of names || []) {
    const row = pool.find((n) => n.pmSource === name);
    if (row?.pmSourceSlug) slugs.push(row.pmSourceSlug);
  }
  return slugs;
}

export default function DataPage({ openFilters = null, onConsumeOpen, can = () => true } = {}) {
  const canAddNode = can('data.add_node');   // create/export KG nodes = ELEVATED (admin); everyone can browse
  const [facets, setFacets] = useState(null);
  const [sectionTab, setSectionTab] = useState('nodes');
  const [view, setView] = useState('table');
  const [searchInput, setSearchInput] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [pmFilters, setPmFilters] = useState(emptyPmFilters());
  const [nodeIds, setNodeIds] = useState([]);
  // A deep-link may also scope by category (integration/stream/entity-type/route/node-type) instead of,
  // or in addition to, an explicit node-id set — e.g. an initiative's "source diversity" or a metric side.
  const [scopeFilters, setScopeFilters] = useState(null);
  const [scopeLabel, setScopeLabel] = useState('');
  const [sort, setSort] = useState('label');
  const [page, setPage] = useState(1);
  const [scrapeTarget, setScrapeTarget] = useState('');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [graphStats, setGraphStats] = useState({ nodes: 0, links: 0, truncated: false });

  const [scraped, setScraped] = useState(null);
  const [scrapedLoading, setScrapedLoading] = useState(false);

  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [scrapedSel, setScrapedSel] = useState(null);

  useEffect(() => { getDataFacets().then(setFacets); }, []);

  useEffect(() => {
    const t = setTimeout(() => { setSearchQ(searchInput.trim()); setPage(1); }, 280);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!openFilters) return;
    setSectionTab(openFilters.tab === 'scraped' ? 'scrapes' : 'nodes');
    // accept both key styles (the cluster path uses camelCase nodeIds; the ⌘K path uses snake_case node_ids)
    const ids = Array.isArray(openFilters.nodeIds) ? openFilters.nodeIds
      : Array.isArray(openFilters.node_ids) ? openFilters.node_ids : null;
    setNodeIds(ids ? ids.map(String).filter(Boolean) : []);   // a new deep-link fully REPLACES the scope
    const asArr = (v) => Array.isArray(v) ? v.map(String).filter(Boolean) : (v ? [String(v)] : []);
    const sf = {
      integrations: asArr(openFilters.integrations),
      streams: asArr(openFilters.streams),
      entityTypes: asArr(openFilters.entityTypes || openFilters.entity_types),
      nodeTypes: asArr(openFilters.nodeTypes || openFilters.node_types),
      routes: asArr(openFilters.routes || openFilters.route),
    };
    const anySf = sf.integrations.length || sf.streams.length || sf.entityTypes.length || sf.nodeTypes.length || sf.routes.length;
    setScopeFilters(anySf ? sf : null);
    if (typeof openFilters.q === 'string' && openFilters.q) { setSearchInput(openFilters.q); setSearchQ(openFilters.q); }
    // a meaningful scope label (title if provided, else describe the filter dimensions)
    const parts = [];
    if (ids && ids.length) parts.push(`${ids.length} signal${ids.length === 1 ? '' : 's'}`);
    if (sf.integrations.length) parts.push(sf.integrations.join(', '));
    if (sf.streams.length) parts.push(sf.streams.join(', '));
    if (sf.entityTypes.length) parts.push(sf.entityTypes.join(', '));
    if (sf.nodeTypes.length) parts.push(sf.nodeTypes.join(', '));
    if (sf.routes.length) parts.push(`route ${sf.routes.join(', ')}`);
    setScopeLabel(openFilters.title || (parts.length ? parts.join(' · ') : 'an initiative'));
    setPage(1);
    onConsumeOpen?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openFilters]);

  useEffect(() => {
    if (sectionTab !== 'nodes') return;
    let live = true;
    setLoading(true);
    const poolSize = Math.min(facets?.totals?.nodes ?? 2000, 5000);
    getDataRows({
      nodeIds, q: searchQ, page: 1, pageSize: poolSize, sort,
      integrations: scopeFilters?.integrations || [],
      streams: scopeFilters?.streams || [],
      entityTypes: scopeFilters?.entityTypes || [],
      routes: scopeFilters?.routes || [],
      nodeType: (scopeFilters?.nodeTypes || []).join(','),
    }).then((d) => { if (live) { setData(d); setLoading(false); } });
    return () => { live = false; };
  }, [sectionTab, nodeIds, scopeFilters, searchQ, sort, facets?.totals?.nodes]);

  const loadScraped = useCallback(() => {
    setScrapedLoading(true);
    getScrapedData().then((d) => { setScraped(d); setScrapedLoading(false); });
  }, []);
  useEffect(() => {
    if (sectionTab === 'scrapes' && !scraped) loadScraped();
  }, [sectionTab, scraped, loadScraped]);

  const scrapedFiltered = useMemo(() => {
    let items = scraped?.items || [];
    if (scrapeTarget) items = items.filter((it) => hostOf(it._url) === scrapeTarget);
    if (searchQ) {
      const q = searchQ.toLowerCase();
      items = items.filter((it) => `${it.title || ''} ${it.text || ''} ${it._url || ''}`.toLowerCase().includes(q));
    }
    return items;
  }, [scraped, scrapeTarget, searchQ]);

  const slugByName = useMemo(() => sourceSlugByName(facets, integName), [facets]);

  const enrichedPool = useMemo(
    () => (data?.rows || []).map((r) => enrichRow(r, integName)),
    [data],
  );

  const filteredNodes = useMemo(
    () => enrichedPool.filter((n) => passesPmFilters(n, pmFilters, searchQ, null, facets, slugByName)),
    [enrichedPool, pmFilters, searchQ, facets, slugByName],
  );

  // Stable arrays for the graph — inline pmSourcesToSlugs/pmTypesToNodeTypes created new refs every
  // render and retriggered DataGraphView's fetch effect in a loop (stutter / constant reload).
  const graphIntegrations = useMemo(
    () => {
      const base = pmSourcesToSlugs(pmFilters.source, enrichedPool);
      const scoped = scopeFilters?.integrations || [];
      return Array.from(new Set([...base, ...scoped]));   // honor a deep-link's integration scope in the graph too
    },
    [pmFilters.source, enrichedPool, scopeFilters],
  );
  const graphNodeTypes = useMemo(
    () => {
      const base = pmTypesToNodeTypes(pmFilters.type);
      const scoped = scopeFilters?.nodeTypes || [];
      return Array.from(new Set([...base, ...scoped]));
    },
    [pmFilters.type, scopeFilters],
  );

  const pmActiveCount = Object.values(pmFilters).reduce((s, arr) => s + (arr?.length || 0), 0);

  const togglePmFilter = (key, value) => {
    setPmFilters((prev) => {
      const arr = prev[key] || [];
      const next = arr.includes(value) ? arr.filter((x) => x !== value) : [...arr, value];
      return { ...prev, [key]: next };
    });
    setPage(1);
  };

  const clearPmFilters = () => {
    setPmFilters(emptyPmFilters());
    setSearchInput('');
    setPage(1);
  };

  const clearScope = () => { setNodeIds([]); setScopeFilters(null); setScopeLabel(''); setPage(1); };

  const openRow = useCallback(async (id) => {
    setScrapedSel(null); setSelected(id); setDetail(null); setDetailLoading(true);
    const d = await getGraphNode(id);
    setDetail(d); setDetailLoading(false);
  }, []);
  const closeDetail = () => { setSelected(null); setDetail(null); };

  const nodesTotal = facets?.totals?.nodes ?? enrichedPool.length;
  const sourceCount = facets?.integrations?.length ?? 0;
  const scrapedCount = scraped?.itemCount ?? scraped?.items?.length ?? 0;

  const scrapeTargets = useMemo(() => {
    const map = {};
    for (const it of scraped?.items || []) {
      const h = hostOf(it._url);
      if (!h) continue;
      map[h] = (map[h] || 0) + 1;
    }
    return Object.entries(map).map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count);
  }, [scraped]);

  const isGraphView = sectionTab === 'nodes' && view === 'graph';
  const tableRows = sectionTab === 'nodes'
    ? filteredNodes.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    : [];
  const total = sectionTab === 'nodes' ? filteredNodes.length : scrapedFiltered.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const scrapedRows = scrapedFiltered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const startN = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endN = Math.min(page * PAGE_SIZE, total);
  const tableLoading = sectionTab === 'nodes' ? loading : scrapedLoading;

  const filterDefs = buildFilterDefs(Object.keys(slugByName), facets, integName);

  const activeChips = [];
  filterDefs.forEach((def) => {
    (pmFilters[def.key] || []).forEach((v) => {
      const lbl = def.opts.find((o) => o[0] === v)?.[1] || v;
      activeChips.push({ key: def.key, value: v, label: lbl });
    });
  });

  return (
    <div className="split" style={{ height: 'calc(var(--vh100) - 52px)' }}>
        <DataSubnav
          sectionTab={sectionTab}
          onSectionTab={(t) => { setSectionTab(t); setPage(1); if (t === 'scrapes') setView('table'); }}
          nodesCount={nodesTotal}
          scrapesCount={scrapedCount}
          pmFilters={pmFilters}
          onTogglePmFilter={togglePmFilter}
          onClearPmFilters={clearPmFilters}
          enrichedPool={enrichedPool}
          searchQ={searchQ}
          facets={facets}
          integNameFn={integName}
          scrapeTargets={scrapeTargets}
          scrapeTarget={scrapeTarget}
          onScrapeTarget={(t) => { setScrapeTarget(t); setPage(1); }}
        />

      <div className="split__main">
        <div className={`view__pad view__pad--wide${isGraphView ? ' data-pad' : ''}`} style={{ paddingBottom: 0 }}>
          {scopeLabel && sectionTab === 'nodes' && (
            <div className="ctxbar" style={{ marginBottom: 10 }}>
              <span className="row gap2">
                <Icon name="filter" size={14} />
                <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Filtered from</span>
                <b className="strong">{scopeLabel}</b>
                {nodeIds.length > 0 && (
                  <Chip mono>{nodeIds.length} SIGNAL{nodeIds.length === 1 ? '' : 'S'}</Chip>
                )}
                {(scopeFilters?.integrations || []).map((s) => <Chip key={`i-${s}`} mono>{s}</Chip>)}
                {(scopeFilters?.streams || []).map((s) => <Chip key={`s-${s}`} mono>{s}</Chip>)}
                {(scopeFilters?.entityTypes || []).map((s) => <Chip key={`e-${s}`} mono>{s}</Chip>)}
                {(scopeFilters?.nodeTypes || []).map((s) => <Chip key={`n-${s}`} mono>{s}</Chip>)}
                {(scopeFilters?.routes || []).map((s) => <Chip key={`r-${s}`} mono>route {s}</Chip>)}
                {nodeIds.length === 0 && !scopeFilters && (
                  <Chip mono>{total} RECORD{total === 1 ? '' : 'S'}</Chip>
                )}
              </span>
              <span className="row gap2">
                <Button variant="accent" size="sm" icon="share" onClick={() => setView('graph')}>See in graph</Button>
                <Button variant="ghost" size="sm" onClick={clearScope}>Clear</Button>
              </span>
            </div>
          )}

          <div className="phead">
            <div className="phead__title">
              <div className="eyebrow">{sectionTab === 'nodes' ? 'KNOWLEDGE GRAPH' : 'WEB SCRAPES'}</div>
              <h1>Data</h1>
              {sectionTab === 'nodes' ? (
                <div className="phead__sub">
                  <span className="num">{fmtNum(nodesTotal)}</span>
                  <span>validated nodes</span>
                  <span>·</span>
                  <span>{fmtNum(sourceCount)} sources</span>
                </div>
              ) : (
                <div className="phead__sub">
                  <span>External web crawls</span>
                  {scraped?.query && <span>· &ldquo;{scraped.query}&rdquo;</span>}
                </div>
              )}
            </div>
            <div className="phead__actions row gap2">
              {canAddNode && <Button icon="upload" title="Export (coming soon)">Export</Button>}
              {sectionTab === 'nodes' && canAddNode && (
                <Button variant="accent" pill icon="plus" title="New node (coming soon)">New node</Button>
              )}
              {sectionTab === 'scrapes' && (
                <Button variant="accent" pill icon={scrapedLoading ? <Spinner size={13} /> : 'refresh'} onClick={loadScraped} disabled={scrapedLoading}>Refresh</Button>
              )}
            </div>
          </div>

          <div className="filterbar">
            {sectionTab === 'nodes' && (
              <SegmentedControl
                box
                aria-label="View mode"
                value={view}
                onChange={setView}
                style={{ marginRight: 2 }}
                options={[
                  { value: 'table', label: <><Icon name="grid" size={13} /> Table</> },
                  { value: 'graph', label: <><Icon name="share" size={13} /> Validation graph</> },
                ]}
              />
            )}

            <div className="search grow" style={{ maxWidth: 300, position: 'relative' }}>
              <Icon name="search" size={14} />
              <input
                className="input"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={sectionTab === 'scrapes' ? 'Search scrapes…' : 'Search nodes, tags, steward…'}
                aria-label="Search data"
              />
              {searchInput
                ? <IconButton variant="ghost" size="sm" icon="x" onClick={() => setSearchInput('')} aria-label="Clear" style={{ marginLeft: -4 }} />
                : null}
            </div>

            {pmActiveCount > 0 && sectionTab === 'nodes' && (
              <Button variant="ghost" size="sm" icon="x" onClick={clearPmFilters} style={{ whiteSpace: 'nowrap' }}>Clear {pmActiveCount}</Button>
            )}

            {sectionTab === 'nodes' && view === 'table' && (
              <div className="row gap2" style={{ alignItems: 'center' }}>
                <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Sort</span>
                <Select
                  sm
                  value={sort}
                  onChange={(v) => { setSort(v); setPage(1); }}
                  options={SORTS.map((s) => ({ value: s.id, label: s.label }))}
                  width={168}
                  aria-label="Sort"
                />
              </div>
            )}

            <span className="faint mono" style={{ fontSize: 'var(--t-xs)', marginLeft: 'auto' }}>
              {sectionTab === 'nodes' && view === 'graph'
                ? <>
                  {fmtNum(graphStats.nodes)} of {fmtNum(nodesTotal)}
                  {graphStats.truncated ? ' · capped' : ''} · graph
                </>
                : <>
                  {fmtNum(total)} of {sectionTab === 'nodes' ? fmtNum(enrichedPool.length) : fmtNum(scrapedCount)}
                </>}
            </span>
          </div>

          {activeChips.length > 0 && (
            <div className="row gap2" style={{ flexWrap: 'wrap', margin: '0 0 8px' }}>
              {activeChips.map((c) => (
                <Chip
                  key={`${c.key}-${c.value}`}
                  mono
                  onClose={() => togglePmFilter(c.key, c.value)}
                  style={{ cursor: 'pointer' }}
                >
                  {c.label}
                </Chip>
              ))}
            </div>
          )}

          <div className={isGraphView ? 'data-viewbody--graph' : undefined}>
            {sectionTab === 'nodes' && view === 'graph' ? (
              // embedDetail = the graph's OWN non-modal side panel (no modal Drawer scrim over the
              // graph), so it stays un-blurred, clickable and draggable while a node is open.
              <DataGraphView
                integrations={graphIntegrations}
                nodeTypes={graphNodeTypes}
                search={searchQ}
                nodeIds={nodeIds}
                corpusTotal={nodesTotal}
                onStats={setGraphStats}
                embedDetail
              />
            ) : (
              <>
                <div>
                  {sectionTab === 'nodes' ? (
                    <RichNodesTable
                      rows={tableRows}
                      loading={tableLoading}
                      selected={selected}
                      onOpen={openRow}
                      empty={!tableLoading && filteredNodes.length === 0}
                      hasFilters={pmActiveCount > 0 || !!searchQ}
                    />
                  ) : (
                    <ScrapedTable
                      rows={scrapedRows}
                      loading={scrapedLoading}
                      selected={scrapedSel}
                      onOpen={(it) => { setScrapedSel(it); setSelected(null); }}
                      empty={!scrapedLoading && scrapedFiltered.length === 0}
                      hasFilters={!!scrapeTarget || !!searchQ}
                      hasAny={(scraped?.items?.length || 0) > 0}
                    />
                  )}
                </div>

                <footer className="row between" style={{ padding: '12px 2px', borderTop: '1px solid var(--hairline)' }}>
                  <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>
                    {total === 0 ? 'No records' : <>Showing <b>{fmtNum(startN)}–{fmtNum(endN)}</b> of <b>{fmtNum(total)}</b></>}
                  </span>
                  <div className="row gap2" style={{ alignItems: 'center' }}>
                    <Button size="sm" icon="chevLeft" disabled={page <= 1 || tableLoading} onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</Button>
                    <span className="mono" style={{ fontSize: 'var(--t-xs)' }}>Page {fmtNum(page)} <i className="faint">/ {fmtNum(totalPages)}</i></span>
                    <Button size="sm" iconRight="chevRight" disabled={page >= totalPages || tableLoading} onClick={() => setPage((p) => p + 1)}>Next</Button>
                  </div>
                </footer>
              </>
            )}
          </div>
        </div>
      </div>

      {/* modal Drawer is for the TABLE view only — the graph view uses its own embedded side panel
          (a modal scrim over the graph was blurring it + blocking clicks/drag). */}
      {selected && !isGraphView && (
        <Drawer
          open
          onClose={closeDetail}
          eyebrow={detailKind(detail, detailLoading)}
          title={cleanLabel(detail?.node?.label || detail?.label) || (detailLoading ? 'Loading…' : 'Record')}
        >
          <DetailDrawerBody detail={detail} loading={detailLoading} onOpen={openRow} />
        </Drawer>
      )}
      {scrapedSel && (
        <Drawer
          open
          onClose={() => setScrapedSel(null)}
          eyebrow={`SCRAPED SOURCE${scrapedSel.type ? ` · ${titleCase(scrapedSel.type).toUpperCase()}` : ''}`}
          title={scrapedSel.title || hostOf(scrapedSel._url) || 'Scraped item'}
        >
          <ScrapedDrawerBody item={scrapedSel} />
        </Drawer>
      )}
    </div>
  );
}

function RichNodesTable({ rows, loading, selected, onOpen, empty, hasFilters }) {
  if (empty) {
    return (
      <EmptyState
        icon="db"
        title={hasFilters ? 'No nodes match these filters' : 'No knowledge-graph data yet'}
      >
        {hasFilters
          ? 'Try clearing a filter or changing your search.'
          : 'Connect integrations and run the AI Brain to build this workspace’s knowledge graph.'}
      </EmptyState>
    );
  }
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="tbl tbl--flush" style={{ marginTop: 2 }}>
        <thead>
          <tr>
            <th>Node</th><th>Type</th><th>Status</th><th>Source</th><th>Domain</th>
            <th>Steward</th><th>Connections</th><th>Confidence</th><th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {loading && rows.length === 0
            ? Array.from({ length: 8 }).map((_, i) => (
              <tr key={i}><td colSpan={9}><div className="skel" style={{ height: 14 }} /></td></tr>
            ))
            : rows.map((n) => {
              const ty = pmTypeMeta(n.pmType);
              const st = pmStatusMeta(n.pmStatus);
              return (
                <tr
                  key={n.id}
                  className={selected === n.id ? 'is-active' : ''}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onOpen(n.id)}
                >
                  <td>
                    <div className="ini-name">
                      <span className="ini-name__t" style={{ fontSize: 'var(--t-sm)' }}>{cleanLabel(n.label) || '(untitled)'}</span>
                      <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{n.id}{n.pmPii ? ' · PII' : ''}</span>
                    </div>
                  </td>
                  <td>
                    <span className="status" style={{ fontSize: 'var(--t-xs)' }}>
                      <Icon name={ty[3] || 'node'} size={13} style={{ color: ty[2], flex: 'none' }} />{ty[1]}
                    </span>
                  </td>
                  <td>
                    <span className="status" style={{ fontSize: 'var(--t-xs)' }}>
                      <Icon name={st[3] || 'dot'} size={13} style={{ color: st[2], flex: 'none' }} />{st[1]}
                    </span>
                  </td>
                  <td>
                    <span className="row gap2" style={{ fontSize: 'var(--t-xs)' }}>
                      <DataBrandLogo name={n.pmSource} slug={n.pmSourceSlug} size={16} />
                      <span className="muted">{n.pmSource}</span>
                    </span>
                  </td>
                  <td className="muted" style={{ fontSize: 'var(--t-xs)' }}>{n.pmDomain}</td>
                  <td>
                    <span className="row gap2" style={{ fontSize: 'var(--t-xs)' }}>
                      <StewardAvatar name={n.pmSteward} size={22} />
                      <span className="muted">{n.pmSteward}</span>
                    </span>
                  </td>
                  <td className="td-num muted">{fmtNum(n.pmConns)}</td>
                  <td>
                    <div className="ini-conf">
                      <span className="ini-conf__n" style={{ fontSize: 13 }}>
                        {n.pmConf.toFixed(2)}
                      </span>
                      <span className="bar" style={{ width: 40 }}><span className="bar__fill" style={{ width: `${n.pmConf * 100}%` }} /></span>
                    </div>
                  </td>
                  <td className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{formatFresh(n.pmHours)} ago</td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}

const ROUTE_NAME = { S: 'Structured (S)', T: 'Text (T)', H: 'Hybrid (H)' };

/* ── scraped corpus table (list of same-shaped cards → merged list of hairline rows) ── */
function ScrapedTable({ rows, loading, selected, onOpen, empty, hasFilters, hasAny }) {
  if (empty) {
    return (
      <EmptyState
        icon="layers"
        title={hasFilters && hasAny ? 'No scraped sources match these filters' : 'No scraped data yet'}
      >
        {hasFilters && hasAny
          ? 'Try clearing a filter or changing your search.'
          : 'Ask the AI chat to scrape the web (e.g. “scrape reviews of …”). The collected sources land here.'}
      </EmptyState>
    );
  }
  return (
    <div className="data-scrows" style={{ marginTop: 2 }}>
      {rows.map((it, i) => (
        <button
          key={i}
          type="button"
          className="data-scrow"
          onClick={() => onOpen(it)}
        >
          <div className="row gap2" style={{ alignItems: 'center', marginBottom: 4 }}>
            <Chip mono>
              <Icon name="layers" size={12} /> Scraped
            </Chip>
            {it.type && <Chip mono>{titleCase(it.type)}</Chip>}
            {it.sentiment && (
              <span className="status" style={{ fontSize: 'var(--t-xs)' }}>
                <span className="dot" style={{ background: SENTIMENT_COLOR[sentClass(it.sentiment)] }} />{titleCase(it.sentiment)}
              </span>
            )}
            {it.rating != null && <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>★ {it.rating}{it.scale ? ` / ${it.scale}` : ''}</span>}
            {it.date && <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{it.date}</span>}
            <Icon name="chevRight" size={14} style={{ marginLeft: 'auto', color: 'var(--ink-3)' }} />
          </div>
          {it.title && <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>{it.title}</div>}
          {it.text && <div className="muted" style={{ fontSize: 'var(--t-xs)', marginTop: 2 }}>{it.text}</div>}
          {it._url && (
            <span className="faint mono row gap1" style={{ fontSize: 'var(--t-micro)', marginTop: 4 }}>
              <Icon name="link" size={12} /> {hostOf(it._url)}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/* ── scraped item detail drawer body (rides inside the atmos Drawer) ── */
function ScrapedDrawerBody({ item }) {
  const host = hostOf(item._url);
  return (
    <div className="col gap4">
      <div className="row between">
        <span className="status">
          <span className="dot dot--accent" />
          {item.type ? titleCase(item.type) : 'Scraped source'}
        </span>
        {item.date && <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{item.date}</span>}
      </div>

      <div className="row gap5" style={{ flexWrap: 'wrap' }}>
        {item.sentiment && <Meta k="Sentiment" v={titleCase(item.sentiment)} />}
        {item.type && <Meta k="Type" v={titleCase(item.type)} />}
        {item.rating != null && <Meta k="Rating" v={`${item.rating}${item.scale ? ` / ${item.scale}` : ''}`} />}
        {item.date && <Meta k="Date" v={item.date} />}
        {host && <Meta k="Source" v={host} />}
      </div>

      {item.text && (
        <div className="field"><span className="label">Content</span><p style={{ fontSize: 'var(--t-sm)', lineHeight: 1.55 }}>{item.text}</p></div>
      )}
      {item._url && (
        <div className="field">
          <span className="label">Link</span>
          <a className="tres" href={safeHref(item._url)} target="_blank" rel="noreferrer noopener">
            <Icon name="globe" size={13} />
            <span className="mono" style={{ fontSize: 'var(--t-xs)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item._url}</span>
            <span className="tres__d">open</span>
          </a>
        </div>
      )}
      <details className="field">
        <summary className="label" style={{ cursor: 'pointer', listStyle: 'revert' }}>Raw item</summary>
        <pre className="mono" style={{ fontSize: 'var(--t-micro)', whiteSpace: 'pre-wrap', background: 'var(--fill-2)', padding: 10, borderRadius: 'var(--r-md)', overflow: 'auto', marginTop: 6 }}>
          {JSON.stringify(item, null, 2)}
        </pre>
      </details>
    </div>
  );
}

/* ── KG node detail drawer body ── */
const PAYLOAD_KEYS = ['summary', 'title', 'subject', 'name', 'status', 'state', 'priority', 'type',
  'issuetype', 'amount', 'currency', 'level', 'assignee', 'reporter', 'author', 'event', 'event_type',
  'channel', 'space', 'project', 'team', 'labels', 'tags', 'merged', 'created', 'created_at',
  'created_time', 'createdAt', 'event_time', 'timestamp', 'customer', 'description', 'message', 'culprit'];

function DetailDrawerBody({ detail, loading, onOpen }) {
  const node = detail?.node || detail || {};
  const src = detail?.source || {};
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
    <div className="col gap4">
      {loading ? (
        <div className="col gap2"><div className="skel" style={{ height: 14 }} /><div className="skel" style={{ height: 14, width: '70%' }} /></div>
      ) : !detail ? (
        <div className="muted">Could not load this record.</div>
      ) : (
        <>
          <div className="row gap4" style={{ flexWrap: 'wrap' }}>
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
            <div className="field"><span className="label">Signal text</span><p style={{ fontSize: 'var(--t-sm)', lineHeight: 1.55 }}>{src.normalized_text}</p></div>
          )}

          {fieldRows.length > 0 && (
            <div className="field">
              <span className="label">{integName(node.integration) || 'Integration'} fields</span>
              <div className="col gap1">{fieldRows.map(([k, v]) => (
                <div className="row between" key={k}><span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{titleCase(k)}</span><span className="mono" style={{ fontSize: 'var(--t-xs)' }}>{v}</span></div>
              ))}</div>
            </div>
          )}

          {fieldRows.length === 0 && payloadRows.length > 0 && (
            <div className="field">
              <span className="label">Source</span>
              <div className="col gap1">{payloadRows.map(([k, v]) => (
                <div className="row between" key={k}><span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{titleCase(k)}</span><span className="mono" style={{ fontSize: 'var(--t-xs)' }}>{v}</span></div>
              ))}</div>
            </div>
          )}

          {Array.isArray(src.resolved_from) && src.resolved_from.length > 0 && (
            <div className="field">
              <span className="label">Resolved from</span>
              <div className="tchip-row">{src.resolved_from.slice(0, 30).map((m, i) => (
                <span className="tchip" key={i}>{m.mention_text}</span>
              ))}</div>
            </div>
          )}

          {Array.isArray(src.keywords) && src.keywords.length > 0 && (
            <div className="field">
              <span className="label">Keywords</span>
              <div className="tchip-row">{src.keywords.slice(0, 24).map((k, i) => <span className="tchip" key={i}>{k}</span>)}</div>
            </div>
          )}

          {Array.isArray(detail.facts) && detail.facts.length > 0 && (
            <div className="field">
              <span className="label">Facts</span>
              <div className="col gap1">{detail.facts.slice(0, 30).map((f, i) => (
                <div className="row between" key={i}><span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{titleCase(f.predicate)}</span><span className="mono" style={{ fontSize: 'var(--t-xs)' }}>{toScalar(f.value)}</span></div>
              ))}</div>
            </div>
          )}

          {neighbors.length > 0 && (
            <div className="field">
              <span className="label">Connections ({neighbors.length})</span>
              <div className="col gap1">{neighbors.map((e, i) => (
                <button key={i} className="tres" style={{ cursor: 'pointer', width: '100%', textAlign: 'left' }} onClick={() => onOpen(e.id)}>
                  <span className="dot" style={{ background: nodeColor(e) }} />
                  <span className="muted" style={{ fontSize: 'var(--t-xs)' }}>{e.dir === 'out' ? '→' : '←'} {(e.predicate || e.edge_type || '').toLowerCase().replace(/_/g, ' ')}</span>
                  <span style={{ fontSize: 'var(--t-xs)' }}>{cleanLabel(e.label)}</span>
                </button>
              ))}</div>
            </div>
          )}

          {src.payload && (
            <details className="field">
              <summary className="label" style={{ cursor: 'pointer', listStyle: 'revert' }}>Raw payload</summary>
              <pre className="mono" style={{ fontSize: 'var(--t-micro)', whiteSpace: 'pre-wrap', background: 'var(--fill-2)', padding: 10, borderRadius: 'var(--r-md)', overflow: 'auto', marginTop: 6 }}>
                {JSON.stringify(src.payload, null, 2)}
              </pre>
            </details>
          )}
        </>
      )}
    </div>
  );
}

function Meta({ k, v }) { return <div className="col gap1"><span className="metric__label">{k}</span><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{v}</span></div>; }
