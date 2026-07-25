'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { getDataFacets, getDataRows, getGraph, getGraphNode, getScrapedData } from '@/lib/dataApi';
import { safeHref } from '@/lib/safeHref';
import { clearShellNav, setShellNav } from '@/lib/shellNav';
import DataBrandLogo from './DataBrandLogo';
import {
  Button, IconButton, Chip, Select, Icon, Drawer, Spinner, EmptyState, useMenu, SegmentedControl,
} from '@/components/atmos-ui';
import SectionFilter, { TopBarSearch } from '@/components/common/SectionFilter';
import GraphNodeLimit from './GraphNodeLimit';
import { exportMenuItems, columnsFromRows } from '@/lib/tableExport';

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
  enrichRow, emptyPmFilters, buildFilterDefs, sourceSlugByName,
  pmTypeMeta, facetCountFor, pmFiltersToQuery,
} from './dataPmMeta';
import NodeDetailBody from './NodeDetailBody';
import './validationGraph.css';


const PAGE_SIZE = 50;
// the server's own ceiling for one /api/data request — what an export can pull in one go
const EXPORT_MAX = 5000;

// Columns written to a Data export (CSV/Excel/JSON). Fuller than the visible table — the export
// serializes the ACTIVE filtered set (already ≤5,000 rows; narrow with filters for a specific slice).
const DATA_EXPORT_COLUMNS = [
  { key: 'label', label: 'Name' },
  { key: 'node_type', label: 'Type' },
  { key: 'entity_type', label: 'Entity type' },
  { key: 'integration', label: 'Integration' },
  { key: 'stream', label: 'Stream' },
  { key: 'route', label: 'Lane' },
  { key: 'degree', label: 'Connections' },
  { key: 'source_count', label: 'Sources' },
  { key: 'member_count', label: 'Members' },
  { key: 'source_domain', label: 'Source domain' },
  { key: 'source_url', label: 'Source URL' },
  { key: 'created_at', label: 'Updated' },
  { key: 'id', label: 'Node ID' },
];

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
const sentClass = (s) => { const v = (s || '').toLowerCase(); return v === 'positive' ? 'positive' : v === 'negative' ? 'negative' : v === 'mixed' ? 'mixed' : 'neutral'; };
function hostOf(url) { try { return new URL(url).hostname.replace('www.', ''); } catch { return url || ''; } }

const SORTS = [
  { id: 'label', label: 'Name (A–Z)' },
  { id: 'recent', label: 'Most recent' },
  { id: 'sources', label: 'Most connected' },
];

/* pmTypesToNodeTypes / pmSourcesToSlugs are gone: the Type group now holds REAL node types and the
   Source group holds REAL integration slugs (both come straight from /api/data/facets), so there is
   nothing left to translate between the UI and the query. */

export default function DataPage({ openFilters = null, onConsumeOpen, openNodeId = null, onConsumeNode, onOpenChange } = {}) {
  const openExportMenu = useMenu();
  const [facets, setFacets] = useState(null);
  const [sectionTab, setSectionTab] = useState('nodes');
  const isNodeSection = sectionTab === 'nodes' || sectionTab === 'graph';
  const isGraphView = sectionTab === 'graph';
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

  // Derived filter state. Declared HERE, immediately after the state it reads, because the row
  // fetch effect below both reads `anyFilterActive` in its body and lists it as a dependency.
  // `const` is block-scoped and hoisted into the temporal dead zone, so declaring it further down
  // the component threw "Cannot access 'anyFilterActive' before initialization" the moment the
  // Data section mounted — the effect ran before the declaration was evaluated.
  const pmActiveCount = Object.values(pmFilters).reduce((s, arr) => s + (arr?.length || 0), 0);
  // any narrowing at all — so the fetch effect never mistakes a FILTERED total for the corpus
  // shrinking and kicks off a pointless facets refresh on every filter click.
  const anyFilterActive = pmActiveCount > 0 || !!scopeFilters || !!searchQ || nodeIds.length > 0;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  // "Max nodes" for the graph. mode='all' draws the whole corpus (backend GRAPH_MAX_NODES is the
  // only ceiling); mode='fixed' draws `graphLimitFixed`. Default 5,000 = parity with the old
  // effective cap, so the default graph is unchanged — but "All" and presets/custom now exceed it.
  const [graphLimitMode, setGraphLimitMode] = useState('fixed');
  const [graphLimitFixed, setGraphLimitFixed] = useState(5000);

  const [scraped, setScraped] = useState(null);
  const [scrapedLoading, setScrapedLoading] = useState(false);
  // Scrapes tab filters — Kind (item.type) + Sentiment, multi-select like the node filters.
  const [scrapeFilters, setScrapeFilters] = useState({ kind: [], sentiment: [] });

  const [selected, setSelected] = useState(null);
  // URL deep-link: open a node drawer from /data/:nodeId (one-shot); report the open node UP.
  useEffect(() => { if (openNodeId) { setSelected(openNodeId); onConsumeNode?.(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [openNodeId]);
  useEffect(() => { onOpenChange?.(selected || null); }, [selected, onOpenChange]);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [scrapedSel, setScrapedSel] = useState(null);

  // Facets are authoritative DB counts, not counts inferred from the currently
  // rendered table/graph. A Brain rebuild can replace the topic layer while this
  // section stays open, so refresh on return/focus and whenever a rows response
  // exposes a total mismatch. This prevents a stale rail saying e.g. “6 topics”
  // after the KG already contains the rebuilt set.
  const refreshFacets = useCallback(async () => {
    const next = await getDataFacets();
    if (next) setFacets(next);
  }, []);
  useEffect(() => { void refreshFacets(); }, [refreshFacets]);
  useEffect(() => {
    if (!isNodeSection || typeof window === 'undefined') return undefined;
    const onFocus = () => { void refreshFacets(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [isNodeSection, refreshFacets]);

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

  /* THE TABLE IS SERVER-FILTERED AND SERVER-PAGINATED.
     It used to pull a 5,000-node POOL (scope + search only) and apply the Type/Source filters in
     the browser, while the dropdown badges showed CORPUS counts — so the two disagreed by design.
     Measured on this 24,389-node graph: "Signal 12,961" delivered 2,445 rows. Worse, the pool is
     `sort`-dependent: sorting by "Most recent" made it 5,000 signals and nothing else, so Topic and
     Umbrella were listed with real counts but produced an EMPTY table. Now every filter is a query
     parameter, the server returns exactly one page, and `total` is the server's — badge, table and
     pagination all read the same database. */
  useEffect(() => {
    if (!isNodeSection) return;
    let live = true;
    setLoading(true);
    getDataRows({
      nodeIds, q: searchQ, page, pageSize: PAGE_SIZE, sort,
      ...pmFiltersToQuery(pmFilters, scopeFilters),
    }).then((d) => {
      if (!live) return;
      setData(d);
      setLoading(false);
      if (Number.isFinite(d?.total) && !anyFilterActive && d.total !== facets?.totals?.nodes) {
        void refreshFacets();   // the corpus really changed (a Brain rebuild) — not just a filter
      }
    });
    return () => { live = false; };
  }, [isNodeSection, nodeIds, scopeFilters, pmFilters, searchQ, sort, page, anyFilterActive,
      facets?.totals?.nodes, refreshFacets]);

  const loadScraped = useCallback(() => {
    setScrapedLoading(true);
    getScrapedData()
      .then((d) => setScraped(d))
      .finally(() => setScrapedLoading(false));
  }, []);
  useEffect(() => {
    if (sectionTab === 'scrapes' && !scraped) loadScraped();
  }, [sectionTab, scraped, loadScraped]);

  const scrapedFiltered = useMemo(() => {
    let items = scraped?.items || [];
    if (scrapeTarget) items = items.filter((it) => hostOf(it._url) === scrapeTarget);
    if (scrapeFilters.kind.length) items = items.filter((it) => scrapeFilters.kind.includes((it.type || 'record').toLowerCase()));
    if (scrapeFilters.sentiment.length) items = items.filter((it) => scrapeFilters.sentiment.includes((it.sentiment || '').toLowerCase()));
    if (searchQ) {
      const q = searchQ.toLowerCase();
      items = items.filter((it) => `${it.title || ''} ${it.text || ''} ${it._url || ''}`.toLowerCase().includes(q));
    }
    return items;
  }, [scraped, scrapeTarget, scrapeFilters, searchQ]);

  const slugByName = useMemo(() => sourceSlugByName(facets, integName), [facets]);

  const enrichedPool = useMemo(
    () => (data?.rows || []).map((r) => enrichRow(r, integName)),
    [data],
  );

  // The server already applied every filter, so the fetched page IS the result. (Kept as a named
  // value so the export/empty-state call sites below read the same thing the table renders.)
  const filteredNodes = enrichedPool;

  // Stable arrays for the graph — inline pmSourcesToSlugs/pmTypesToNodeTypes created new refs every
  // render and retriggered DataGraphView's fetch effect in a loop (stutter / constant reload).
  const graphIntegrations = useMemo(
    () => {
      // the Source group's values ARE integration slugs now (they come from the facets), so no
      // display-name → slug round-trip is needed; a deep-link's scope merges in as before.
      return Array.from(new Set([...(pmFilters.source || []), ...(scopeFilters?.integrations || [])]));
    },
    [pmFilters.source, scopeFilters],
  );
  // `pmFilters.type` now holds REAL node types (the synthetic 'metric' moved to the Entity-type
  // group), so it maps straight through — the graph and the table narrow to the same set.
  const graphNodeTypes = useMemo(
    () => Array.from(new Set([...(pmFilters.type || []), ...(scopeFilters?.nodeTypes || [])])),
    [pmFilters.type, scopeFilters],
  );
  const graphEntityTypes = useMemo(
    () => Array.from(new Set([...(pmFilters.entityType || []), ...(scopeFilters?.entityTypes || [])])),
    [pmFilters.entityType, scopeFilters],
  );

  // (pmActiveCount / anyFilterActive are declared near the top, beside the state they derive from —
  // the row-fetch effect above needs them before this point.)
  // A page number only means something for ONE filter set. Changing the filters (or the sort, or
  // the search) must land the user on page 1, or they see "no rows" simply because page 7 of the
  // old result set doesn't exist in the new one.
  const filterSig = `${JSON.stringify(pmFilters)}|${JSON.stringify(scopeFilters)}|${searchQ}|${sort}`;
  // Adjusted DURING RENDER, not in an effect: an effect would let the fetch fire once with the
  // stale page (e.g. still on page 5 of the previous filter, which the new set may not have →
  // a flash of "no rows") and then again with page 1. React re-runs the component before
  // committing, so the fetch below only ever sees the reset value.
  const [lastSig, setLastSig] = useState(filterSig);
  if (lastSig !== filterSig) { setLastSig(filterSig); setPage(1); }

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

  const nodesTotal = facets?.totals?.nodes ?? data?.total ?? 0;
  const sourceCount = facets?.integrations?.length ?? 0;
  // The result endpoint uses snake_case while the client normalizes to
  // camelCase. Supporting both keeps the rail badge correct while a scrape is
  // live and after it is persisted into the KG.
  const scrapedCount = scraped?.item_count ?? scraped?.itemCount ?? scraped?.items?.length ?? 0;

  // Effective node cap sent to the graph. 'fixed' = the chosen preset / custom number. 'all' sends
  // a number ABOVE the backend GRAPH_MAX_NODES ceiling (100k) so the BACKEND is the single source of
  // truth for the real limit — and "All" fetches the full corpus even before the (slow) facets query
  // has resolved nodesTotal, instead of momentarily under-fetching to the interim fallback.
  const graphLimit = graphLimitMode === 'all' ? 100000 : graphLimitFixed;

  useEffect(() => {
    if (sectionTab === 'nodes') {
      clearShellNav('data');
      return undefined;
    }
    const label = sectionTab === 'graph' ? 'Validation graph' : 'Scrapes';
    setShellNav({
      section: 'data',
      trail: [{ label }],
      onRoot: () => setSectionTab('nodes'),
      back: { label: 'Nodes', onClick: () => setSectionTab('nodes') },
    });
    return () => clearShellNav('data');
  }, [sectionTab]);

  const scrapeTargets = useMemo(() => {
    const map = {};
    for (const it of scraped?.items || []) {
      const h = hostOf(it._url);
      if (!h) continue;
      map[h] = (map[h] || 0) + 1;
    }
    return Object.entries(map).map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count);
  }, [scraped]);

  const tableRows = isNodeSection ? filteredNodes : [];
  // `total` is the SERVER's count for the active filter set — not the length of a truncated pool.
  const total = isNodeSection ? (data?.total ?? 0) : scrapedFiltered.length;
  const totalPages = isNodeSection
    ? Math.max(1, data?.total_pages ?? Math.ceil(total / PAGE_SIZE) ?? 1)
    : Math.max(1, Math.ceil(total / PAGE_SIZE));
  const scrapedRows = scrapedFiltered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const startN = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endN = Math.min(page * PAGE_SIZE, total);
  const tableLoading = isNodeSection ? loading : scrapedLoading;

  const filterDefs = buildFilterDefs(Object.keys(slugByName), facets, integName);

  /* The rail rendered every filter group EXPANDED, which is why Data looked like it had
     "a lot of stuff" — it is really just two multi-select groups. Each becomes one dropdown
     row whose submenu carries the same live, intersection-aware counts the rail showed
     (facetCountFor), so nothing is lost by collapsing it. */
  const dataFilterRows = filterDefs.map((def) => ({
    key: def.key,
    label: def.title,
    multi: true,
    emptyLabel: def.key === 'source' ? 'All sources' : 'All types',
    value: pmFilters[def.key] || [],
    onChange: (v) => togglePmFilter(def.key, v),
    onClear: () => { setPmFilters((prev) => ({ ...prev, [def.key]: [] })); setPage(1); },
    options: def.opts.map((o) => ({
      value: o[0],
      label: o[1],
      count: facetCountFor(enrichedPool, def, o[0], pmFilters, searchQ, facets),
    })),
  }));

  const activeChips = [];
  filterDefs.forEach((def) => {
    (pmFilters[def.key] || []).forEach((v) => {
      const lbl = def.opts.find((o) => o[0] === v)?.[1] || v;
      activeChips.push({ key: def.key, value: v, label: lbl });
    });
  });

  // ── Scrapes filters — Kind + Sentiment as the same dropdown anatomy as the node filters.
  // Counts are intersection-aware within the searched corpus (each group counts against the
  // OTHER group's active picks, mirroring facetCountFor's behavior on the nodes side).
  const toggleScrapeFilter = (key, value) => {
    setScrapeFilters((prev) => {
      const arr = prev[key] || [];
      return { ...prev, [key]: arr.includes(value) ? arr.filter((x) => x !== value) : [...arr, value] };
    });
    setPage(1);
  };
  const clearScrapeFilters = () => { setScrapeFilters({ kind: [], sentiment: [] }); setSearchInput(''); setPage(1); };
  const scrapeFilterRows = useMemo(() => {
    let base = scraped?.items || [];
    if (searchQ) {
      const q = searchQ.toLowerCase();
      base = base.filter((it) => `${it.title || ''} ${it.text || ''} ${it._url || ''}`.toLowerCase().includes(q));
    }
    const countBy = (items, get) => {
      const m = new Map();
      for (const it of items) { const v = get(it); if (v) m.set(v, (m.get(v) || 0) + 1); }
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    const kindOf = (it) => (it.type || 'record').toLowerCase();
    const sentOf = (it) => (it.sentiment || '').toLowerCase();
    const kindBase = scrapeFilters.sentiment.length ? base.filter((it) => scrapeFilters.sentiment.includes(sentOf(it))) : base;
    const sentBase = scrapeFilters.kind.length ? base.filter((it) => scrapeFilters.kind.includes(kindOf(it))) : base;
    return [
      {
        key: 'kind', label: 'Kind', multi: true, emptyLabel: 'All kinds',
        value: scrapeFilters.kind,
        onChange: (v) => toggleScrapeFilter('kind', v),
        onClear: () => { setScrapeFilters((prev) => ({ ...prev, kind: [] })); setPage(1); },
        options: countBy(kindBase, kindOf).map(([v, n]) => ({ value: v, label: titleCase(v), count: n })),
      },
      {
        key: 'sentiment', label: 'Sentiment', multi: true, emptyLabel: 'All sentiments',
        value: scrapeFilters.sentiment,
        onChange: (v) => toggleScrapeFilter('sentiment', v),
        onClear: () => { setScrapeFilters((prev) => ({ ...prev, sentiment: [] })); setPage(1); },
        options: countBy(sentBase, sentOf).map(([v, n]) => ({ value: v, label: titleCase(v), count: n })),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scraped, searchQ, scrapeFilters]);

  /* The header is shared by ALL THREE views (2026-07-21). It used to live only inside the table
     branch, so switching to the Validation graph took the Nodes/Graph/Scrapes switch, Sort, Filter
     and Export off screen with no way back except the browser. Extracted so the graph renders
     under the same header. */
  const dataHeader = (
            <div className="phead">
              <div className="phead__title">
                {/* The KNOWLEDGE GRAPH / WEB SCRAPES eyebrow and the scrapes strapline
                    ("External web crawls · <query> · persisted…") were removed 2026-07-23 —
                    the segmented control already names the view; both tabs keep just a count. */}
                <h1>Data</h1>
                {isNodeSection ? (
                  <div className="phead__sub">
                    <span className="num">{fmtNum(nodesTotal)}</span>
                    {/* "nodes", not "validated nodes" — the KG has no validated/unvalidated
                        distinction, so the old label named a property this number never carried. */}
                    <span>nodes</span>
                    <span>·</span>
                    <span>{fmtNum(sourceCount)} sources</span>
                  </div>
                ) : (
                  <div className="phead__sub">
                    <span className="num">{fmtNum(scrapedCount)}</span>
                    <span>scraped record{scrapedCount === 1 ? '' : 's'}</span>
                  </div>
                )}
              </div>
              <div className="phead__actions row gap2">
                <SegmentedControl
                  box
                  value={sectionTab}
                  onChange={(t) => { setSectionTab(t); setPage(1); }}
                  options={[
                    { value: 'nodes', label: 'Nodes', icon: 'db' },
                    { value: 'graph', label: 'Graph', icon: 'share' },
                    { value: 'scrapes', label: 'Scrapes', icon: 'layers' },
                  ]}
                />
                {/* One fixed anatomy across all three tabs: Segmented · [Sort | Refresh] ·
                    Filter · Export. Sort exists only for Nodes; Scrapes puts Refresh in that
                    same slot; Filter + Export never move. */}
                {sectionTab === 'nodes' && (
                  <Select
                    sm
                    value={sort}
                    onChange={(v) => { setSort(v); setPage(1); }}
                    options={SORTS.map((so) => ({ value: so.id, label: `Sort · ${so.label}` }))}
                    width={186}
                    aria-label="Sort"
                  />
                )}
                {sectionTab === 'scrapes' && (
                  <Button icon={scrapedLoading ? <Spinner size={13} /> : 'refresh'} onClick={loadScraped} disabled={scrapedLoading}>Refresh</Button>
                )}
                {/* Graph only: how many nodes to draw — All (full corpus) / preset / custom. */}
                {isGraphView && (
                  <GraphNodeLimit
                    nodesTotal={nodesTotal}
                    mode={graphLimitMode}
                    fixed={graphLimitFixed}
                    onChange={(m, n) => {
                      if (m === 'all') { setGraphLimitMode('all'); }
                      else { setGraphLimitMode('fixed'); setGraphLimitFixed(n); }
                    }}
                  />
                )}
                <SectionFilter
                  ariaLabel="Filter data"
                  rows={isNodeSection ? dataFilterRows : scrapeFilterRows}
                  onReset={isNodeSection ? clearPmFilters : clearScrapeFilters}
                />
                <Button icon="upload"
                  title={`Export ${total.toLocaleString()} ${isNodeSection ? 'node' : 'scrape'}${total === 1 ? '' : 's'} — narrow with filters first, then export exactly that set (up to 5,000 rows)`}
                  onClick={(e) => {
                    if (!isNodeSection) {
                      const rows = scrapedFiltered;
                      openExportMenu(e.currentTarget, exportMenuItems(() => rows, columnsFromRows(rows, ['__raw']), 'atmos-scrapes'));
                      return;
                    }
                    // The table now holds ONE PAGE, so exporting `filteredNodes` would silently
                    // ship 50 rows while the button promised `total`. Re-fetch the whole filtered
                    // set (server cap 5,000) at export time — the same filters, no page.
                    openExportMenu(e.currentTarget, exportMenuItems(async () => {
                      const d = await getDataRows({
                        nodeIds, q: searchQ, page: 1, pageSize: EXPORT_MAX, sort,
                        ...pmFiltersToQuery(pmFilters, scopeFilters),
                      });
                      return (d?.rows || []).map((r) => enrichRow(r, integName));
                    }, DATA_EXPORT_COLUMNS, 'atmos-data'));
                  }}>Export</Button>
              </div>
            </div>
  );

  return (
    <div className="split" style={{ height: 'calc(var(--shell-h) - var(--topbar-h))' }}>
      <TopBarSearch
        value={searchInput}
        onChange={setSearchInput}
        placeholder={sectionTab === 'scrapes' ? 'Search scrapes…' : 'Search nodes, tags, steward…'}
        ariaLabel="Search data"
      />
      {/* The "KNOWLEDGE · Section · Filters" left rail was removed (2026-07-21): the Section
          rows are a VIEW SWITCH (now a segmented control in the header) and everything under
          Filters is a filter (now the header Filter dropdown, multi-select per group). Search
          moved to the breadcrumb bar. Same anatomy as Initiatives. */}

      <div className="split__main">
        {isGraphView ? (
          /* Graph gets the SAME header, then the canvas fills the rest of the column. */
          <div className="view__pad view__pad--wide data-graph-pad">
            {dataHeader}
            <div className="data-graph-fullscreen">
            <DataGraphView
              integrations={graphIntegrations}
              nodeTypes={graphNodeTypes}
              entityTypes={graphEntityTypes}
              search={searchQ}
              nodeIds={nodeIds}
              corpusTotal={nodesTotal}
              graphLimit={graphLimit}
              toolbarSourceTotal={sourceCount}
              toolbarSearchValue={searchInput}
              onToolbarSearchChange={setSearchInput}
              onToolbarClearSearch={() => setSearchInput('')}
              embedDetail
            />
            </div>
          </div>
        ) : (
        <div className="view__pad view__pad--wide" style={{ paddingBottom: 0 }}>
          {dataHeader}
          {scopeLabel && isNodeSection && (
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
                <Button variant="accent" size="sm" icon="share" onClick={() => setSectionTab('graph')}>See in graph</Button>
                <Button variant="ghost" size="sm" onClick={clearScope}>Clear</Button>
              </span>
            </div>
          )}


          {/* Search → breadcrumb bar · Sort + Filter → the header. Only the live result count
              is left, so this is NOT a .filterbar any more — that class carries a border-bottom
              and 10/12px padding, which with a single right-aligned number read as an empty band
              with a stray rule under it. A plain right-aligned caption is the whole content. */}
          {/* Only shown when the set is actually NARROWED. Unfiltered it read "4,851 of 4,851" —
              a restatement of the header's own "4,851 nodes" — and its right-aligned row left a
              tall empty band under the title. Tightened to 6px too. */}
          {total !== (isNodeSection ? nodesTotal : scrapedCount) && (
            <div className="row" style={{ justifyContent: 'flex-end', margin: '0 0 6px' }}>
              <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>
                {fmtNum(total)} of {isNodeSection ? fmtNum(nodesTotal) : fmtNum(scrapedCount)}
              </span>
            </div>
          )}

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

          {/* table view only — the graph is rendered full-bleed in the isGraphView branch above */}
          <div>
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
                  hasFilters={!!scrapeTarget || !!searchQ || scrapeFilters.kind.length > 0 || scrapeFilters.sentiment.length > 0}
                  hasAny={(scraped?.items?.length || 0) > 0}
                />
              )}
            </div>

            <footer className="row between" style={{ padding: '12px 2px', borderTop: '1px solid var(--hairline)' }}>
              <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>
                {total === 0 ? 'No records' : <>Showing <b>{fmtNum(startN)}–{fmtNum(endN)}</b> of <b>{fmtNum(total)}</b></>}
              </span>
              <div className="row gap2" style={{ alignItems: 'center' }}>
                <Button size="sm" variant="ghost" icon="chevLeft" disabled={page <= 1 || tableLoading} onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</Button>
                <span className="mono" style={{ fontSize: 'var(--t-xs)' }}>Page {fmtNum(page)} <i className="faint">/ {fmtNum(totalPages)}</i></span>
                <Button size="sm" variant="ghost" iconRight="chevRight" disabled={page >= totalPages || tableLoading} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            </footer>
          </div>
        </div>
        )}
      </div>

      {/* modal Drawer is for the TABLE view only — the graph view uses its own embedded side panel
          (a modal scrim over the graph was blurring it + blocking clicks/drag). */}
      {/* Data detail drawers FLOAT (2026-07-23): detached from the screen edges with breathing
          room top/right/bottom and all four corners rounded (the Drawer's built-in variant). */}
      {selected && !isGraphView && (
        <Drawer
          open
          floating
          onClose={closeDetail}
          eyebrow={detailKind(detail, detailLoading)}
          title={cleanLabel(detail?.node?.label || detail?.label) || (detailLoading ? 'Loading…' : 'Record')}
        >
          <NodeDetailBody detail={detail} loading={detailLoading} onNavigate={(e) => openRow(e.id)} />
        </Drawer>
      )}
      {scrapedSel && (
        <Drawer
          open
          floating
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
    /* Column widths are DECLARED (colgroup + `table-layout: fixed`, see views.css
       "DATA → Nodes table"), not measured from the current page — so paging, sorting
       or filtering never shifts the columns sideways. */
    <div className="data-nodes-table-wrap">
      <table className="tbl tbl--flush data-nodes-table" style={{ marginTop: 2 }}>
        <colgroup>
          <col className="data-nodes-table__node-col" />
          <col className="data-nodes-table__type-col" />
          <col className="data-nodes-table__source-col" />
          <col className="data-nodes-table__stream-col" />
          <col className="data-nodes-table__conns-col" />
          <col className="data-nodes-table__updated-col" />
        </colgroup>
        <thead>
          <tr>
            <th>Node</th><th>Type</th><th>Source</th><th>Stream</th>
            <th>Connections</th><th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {loading && rows.length === 0
            ? Array.from({ length: 8 }).map((_, i) => (
              <tr key={i}><td colSpan={6}><div className="skel" style={{ height: 14 }} /></td></tr>
            ))
            : rows.map((n) => {
              const ty = pmTypeMeta(n.pmType);
              const name = cleanLabel(n.label) || '(untitled)';
              const idLine = `${n.ref ? `${n.ref} · ` : ''}${n.id}`;
              const when = fmtWhen(n.created_at);
              /* Every truncatable cell carries the FULL value as a title, because the
                 fixed column widths clip rather than wrap (see views.css). */
              return (
                <tr
                  key={n.id}
                  className={selected === n.id ? 'is-active' : ''}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onOpen(n.id)}
                >
                  <td>
                    <div className="ini-name">
                      <span className="ini-name__t data-cell-txt" style={{ fontSize: 'var(--t-sm)' }} title={name}>{name}</span>
                      {/* the record's OWN metadata (status · priority · assignee · …) resolved
                          per integration server-side, plus the reference a person quotes
                          (AT-338 / ENG-220 / #126) instead of only the opaque node id. */}
                      <span className="mono faint data-cell-txt" style={{ fontSize: 'var(--t-micro)' }} title={idLine}>
                        {idLine}
                      </span>
                      <SignalMeta meta={n.meta} />
                    </div>
                  </td>
                  <td>
                    <span className="status" style={{ fontSize: 'var(--t-xs)' }} title={ty[1]}>
                      <Icon name={ty[3] || 'node'} size={13} style={{ color: ty[2], flex: 'none' }} /><span>{ty[1]}</span>
                    </span>
                  </td>
                  <td>
                    {n.pmSource ? (
                      <span className="row gap2 data-cell-src" style={{ fontSize: 'var(--t-xs)' }} title={n.pmSource}>
                        <DataBrandLogo name={n.pmSource} slug={n.pmSourceSlug} size={16} />
                        <span className="muted">{n.pmSource}</span>
                      </span>
                    ) : <span className="faint">—</span>}
                  </td>
                  <td className="muted" style={{ fontSize: 'var(--t-xs)' }}>
                    <span className="data-cell-txt" title={n.stream || ''}>{n.stream || '—'}</span>
                  </td>
                  <td className="td-num muted">{fmtNum(n.pmConns)}</td>
                  <td className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>
                    <span className="data-cell-txt">{when || '—'}</span>
                  </td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}

/* ── a signal's own metadata, inline in the Node cell ────────────────────────────────
   `meta` is {logical_field: value}, resolved server-side from the per-integration catalog
   (brain.config.LOOKUP_FIELD_PATHS) — the SAME resolution the chat lookup and the read
   path use, so one component covers all 18 integrations with no per-tool branching.
   Before this, a jira record's status/priority/assignee lived only inside the raw payload
   blob in the drawer, so the table showed a name and nothing else to judge it by. */
const SIG_META_SHOW = ['status', 'priority', 'severity', 'assignee', 'type', 'author', 'user', 'version'];
const SIG_META_TONE = {
  done: 'ok', closed: 'ok', resolved: 'ok', succeeded: 'ok', complete: 'ok', completed: 'ok',
  merged: 'ok', active: 'ok', current: 'ok',
  failed: 'bad', error: 'bad', blocked: 'bad', unresolved: 'bad', canceled: 'bad', cancelled: 'bad',
  urgent: 'bad', critical: 'bad',
  open: 'warn', 'in progress': 'warn', pending: 'warn', submitted: 'warn', high: 'warn', todo: 'warn',
};
function SignalMeta({ meta }) {
  if (!meta || typeof meta !== 'object') return null;
  const items = [];
  for (const k of SIG_META_SHOW) {
    const v = meta[k];
    if (v != null && String(v).trim()) items.push([k, String(v)]);
    if (items.length >= 4) break;
  }
  if (!items.length) return null;
  return (
    <span className="data-meta">
      {items.map(([k, v]) => {
        const tone = SIG_META_TONE[v.toLowerCase()] || '';
        return (
          <span key={k} className={`data-mchip${tone ? ` data-mchip--${tone}` : ''}`} title={`${k}: ${v}`}>
            <span className="data-mk">{k}</span>
            <span className="data-mv">{v.length > 24 ? `${v.slice(0, 24)}…` : v}</span>
          </span>
        );
      })}
    </span>
  );
}

function scrapedTitle(item) {
  const title = cleanLabel(item?.title || '').replace(/\s+/g, ' ').trim();
  const text = cleanLabel(item?.text || '').replace(/\s+/g, ' ').trim();
  return title || text || '(untitled scraped record)';
}

function scrapedPreview(item, title) {
  const text = cleanLabel(item?.text || '').replace(/\s+/g, ' ').trim();
  return text && text !== title ? text : '';
}

/* ── scraped corpus — one stable, paginated record table ─────────────────── */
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
    <div className="data-scrape-table-wrap" style={{ marginTop: 2 }}>
      <table className="tbl tbl--flush data-scrape-table">
        <colgroup>
          <col className="data-scrape-table__content-col" />
          <col className="data-scrape-table__source-col" />
          <col className="data-scrape-table__kind-col" />
          <col className="data-scrape-table__sentiment-col" />
          <col className="data-scrape-table__rating-col" />
          <col className="data-scrape-table__date-col" />
          <col className="data-scrape-table__open-col" />
        </colgroup>
        <thead>
          <tr>
            <th>Scraped record</th><th>Source</th><th>Kind</th><th>Sentiment</th>
            <th>Rating</th><th>Date</th><th aria-label="Open record" />
          </tr>
        </thead>
        <tbody>
          {loading && rows.length === 0
            ? Array.from({ length: 8 }).map((_, i) => (
              <tr key={i}><td colSpan={7}><div className="skel" style={{ height: 14 }} /></td></tr>
            ))
            : rows.map((it, i) => {
              const title = scrapedTitle(it);
              const preview = scrapedPreview(it, title);
              const host = hostOf(it._url);
              return (
                <tr
                  key={`${it._url || 'scrape'}-${i}`}
                  className={selected === it ? 'is-active' : ''}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onOpen(it)}
                >
                  <td>
                    <div className="data-scrape-content">
                      <span className="data-scrape-content__title">{title}</span>
                      {preview && <span className="data-scrape-content__preview">{preview}</span>}
                    </div>
                  </td>
                  <td>
                    {host ? (
                      <span className="data-scrape-source">
                        <DataBrandLogo name={host} slug={host} size={18} />
                        <span>{host}</span>
                      </span>
                    ) : <span className="faint">—</span>}
                  </td>
                  <td><span className="data-scrape-kind"><Icon name="layers" size={12} />{titleCase(it.type || 'record')}</span></td>
                  <td>
                    {it.sentiment ? (
                      <span className={`data-scrape-sentiment data-scrape-sentiment--${sentClass(it.sentiment)}`}>
                        <span />{titleCase(it.sentiment)}
                      </span>
                    ) : <span className="faint">—</span>}
                  </td>
                  <td className="data-scrape-rating">{it.rating != null ? <>★ {it.rating}{it.scale ? ` / ${it.scale}` : ''}</> : '—'}</td>
                  <td className="data-scrape-date">{fmtWhen(it.date) || it.date || '—'}</td>
                  <td className="data-scrape-open"><Icon name="chevRight" size={15} /></td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}

/* ── scraped item detail drawer body (rides inside the atmos Drawer) ── */
// Meta was referenced here but never defined/imported (NodeDetailBody keeps its own private copy)
// — opening a scraped record CRASHED the tree with a ReferenceError. Same tiny k/v block.
function Meta({ k, v }) {
  return (
    <div className="col gap1">
      <span className="metric__label">{k}</span>
      <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{v}</span>
    </div>
  );
}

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
