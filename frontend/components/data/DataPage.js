'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import './data.css';
import { getDataFacets, getDataRows, getGraphNode } from '@/lib/dataApi';
import Dropdown from '@/components/ui/Dropdown';

/* ─────────────────────────────────────────────────────────────────────────────
   Data — a full-screen, premium browser over ALL knowledge-graph nodes for the
   active workspace. Node-type tabs · rich filter rail (integration / entity type /
   stream / route) · live search · 50-rows-a-page with Prev/Next · a row-detail
   drawer (full signal text, source payload, facts, neighbors). Workspace-scoped
   server-side via arcade_kg, exactly like the Graph explorer.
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

const TABS = [
  { id: '', label: 'All', totalKey: 'nodes' },
  { id: 'signal', label: 'Signals', totalKey: 'signals' },
  { id: 'entity', label: 'Entities', totalKey: 'entities' },
  { id: 'topic', label: 'Topics', totalKey: 'topics' },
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
  const [tab, setTab] = useState('');             // '' = all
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

  const [selected, setSelected] = useState(null);  // node id
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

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
    if (openFilters.tab != null) setTab(openFilters.tab);
    if (Array.isArray(openFilters.integrations)) setIntegrations(openFilters.integrations.filter(Boolean));
    if (Array.isArray(openFilters.nodeIds)) setNodeIds(openFilters.nodeIds);
    setScopeLabel(openFilters.title ? `Cluster · ${openFilters.title}` : 'Filtered from an initiative');
    setPage(1);
    onConsumeOpen && onConsumeOpen();
    // eslint-disable-next-line
  }, [openFilters]);

  // fetch a page whenever the query changes
  useEffect(() => {
    let live = true;
    setLoading(true);
    getDataRows({ nodeType: tab, integrations, entityTypes, streams, routes, nodeIds, q: searchQ, page, pageSize: PAGE_SIZE, sort })
      .then((d) => { if (live) { setData(d); setLoading(false); } });
    return () => { live = false; };
  }, [tab, integrations, entityTypes, streams, routes, nodeIds, searchQ, sort, page]);

  const activeFilterCount = integrations.length + entityTypes.length + streams.length + routes.length;
  const toggle = (arr, setArr, v) => { setArr(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]); setPage(1); };
  const switchTab = (id) => {
    setTab(id); setPage(1);
    // drop filters that don't apply to the new tab so the rail + query stay coherent
    if (id === 'entity' || id === 'topic') { setIntegrations([]); setStreams([]); setRoutes([]); }
    if (id === 'signal' || id === 'topic') setEntityTypes([]);
  };
  const clearFilters = () => { setIntegrations([]); setEntityTypes([]); setStreams([]); setRoutes([]); setNodeIds([]); setScopeLabel(''); setPage(1); };
  const clearScope = () => { setNodeIds([]); setScopeLabel(''); setPage(1); };

  const openRow = useCallback(async (id) => {
    setSelected(id); setDetail(null); setDetailLoading(true);
    const d = await getGraphNode(id);
    setDetail(d); setDetailLoading(false);
  }, []);
  const closeDetail = () => { setSelected(null); setDetail(null); };

  // which filter groups are relevant for the current tab
  const showInteg = tab === '' || tab === 'signal';
  const showStreams = tab === '' || tab === 'signal';
  const showRoutes = tab === '' || tab === 'signal';
  const showEntityTypes = tab === '' || tab === 'entity';

  const rows = data?.rows || [];
  const total = data?.total || 0;
  const totalPages = data?.total_pages || 1;
  const startN = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endN = Math.min(page * PAGE_SIZE, total);
  const wsTotal = facets?.totals?.nodes;

  // dark-band stat strip — the Cohere signature: tabular totals on a navy field
  const STATS = [
    { key: 'nodes', label: 'Records' },
    { key: 'signals', label: 'Signals' },
    { key: 'entities', label: 'Entities' },
    { key: 'topics', label: 'Topics' },
  ];

  return (
    <div className="data-page">
      {/* ── dark command band: title + tabular stat strip (Cohere signature) ── */}
      <header className="data-band">
        <div className="data-band-inner">
          <div className="data-band-titles">
            <span className="eyebrow data-eyebrow">Knowledge graph · explorer</span>
            <h1 className="data-title">Data <span className="data-title-2">browser</span></h1>
            <p className="data-band-lead">
              Every signal, entity and topic in this workspace’s knowledge graph — search, filter and inspect the source-grounded record behind each node.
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

      {/* ── command bar: search + node-type tabs + sort ── */}
      <div className="data-commandbar">
        <div className="data-search">
          <Icon id="i-search" />
          <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search records by name…" aria-label="Search data" />
          {searchInput
            ? <button className="data-search-x" onClick={() => setSearchInput('')} aria-label="Clear search"><Icon id="i-x" /></button>
            : <kbd className="data-search-kbd">/</kbd>}
        </div>

        <div className="data-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id || 'all'} role="tab" aria-selected={tab === t.id}
              className={`data-tab${tab === t.id ? ' data-tab--on' : ''}`} onClick={() => switchTab(t.id)}>
              {t.label}
              <span className="data-tab-count">{fmtNum(facets?.totals?.[t.totalKey])}</span>
            </button>
          ))}
        </div>

        <label className="data-sort">
          <span className="data-sort-lbl">Sort</span>
          <Dropdown className="data-dd" value={sort} onChange={(v) => { setSort(v); setPage(1); }} ariaLabel="Sort"
            options={SORTS.map((s) => ({ value: s.id, label: s.label }))} />
        </label>
      </div>

      {/* ── body: filter rail + table ── */}
      <div className="data-body">
        <aside className="data-rail">
          <div className="data-rail-top">
            <span className="data-rail-eyebrow"><Icon id="i-filter" className="ic data-rail-ico" />Refine</span>
            {activeFilterCount > 0 && <button className="data-rail-clear" onClick={clearFilters}>Clear ({activeFilterCount})</button>}
          </div>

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
          {showStreams && (
            <FilterGroup title="Stream" items={facets?.streams} selected={streams}
              onToggle={(v) => toggle(streams, setStreams, v)} label={(v) => titleCase(v)} max={10} />
          )}
          {showRoutes && (
            <FilterGroup title="Lane" items={facets?.routes} selected={routes}
              onToggle={(v) => toggle(routes, setRoutes, v)} label={(v) => ROUTE_NAME[v] || v} />
          )}
        </aside>

        <section className="data-content">
          {/* result-context strip — the dense table's mono caption line */}
          {scopeLabel && (
            <div className="data-scope">
              <Icon id="i-share" className="ic" />
              <span className="data-scope-label">{scopeLabel}</span>
              <span className="data-scope-count">{nodeIds.length} signal{nodeIds.length === 1 ? '' : 's'}</span>
              <button className="data-scope-x" onClick={clearScope} title="Clear this scope">Clear scope <Icon id="i-x" className="ic" /></button>
            </div>
          )}

          <div className="data-resultbar">
            <span className="data-resultbar-count">
              {total === 0 ? 'No records' : <><b>{fmtNum(total)}</b> {tab ? (TABS.find((t) => t.id === tab)?.label.toLowerCase() || 'records') : 'records'}</>}
              {(activeFilterCount > 0 || searchQ || scopeLabel) && <span className="data-resultbar-filtered"> · filtered</span>}
            </span>
            {searchQ && <span className="data-resultbar-q">“{searchQ}”</span>}
          </div>

          <div className="data-table-wrap">
            <DataTable tab={tab} rows={rows} loading={loading} selected={selected} onOpen={openRow}
              empty={!loading && rows.length === 0} hasFilters={activeFilterCount > 0 || !!searchQ} />
          </div>

          {/* ── pagination ── */}
          <footer className="data-foot">
            <span className="data-foot-count">
              {total === 0 ? 'No records' : <>Showing <b>{fmtNum(startN)}–{fmtNum(endN)}</b> of <b>{fmtNum(total)}</b></>}
            </span>
            <div className="data-pager">
              <button className="data-pgbtn" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                <Icon id="i-chev-left" /> Prev
              </button>
              <span className="data-pgnum">Page {fmtNum(page)} <i>/ {fmtNum(totalPages)}</i></span>
              <button className="data-pgbtn" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
                Next <Icon id="i-chev-right" />
              </button>
            </div>
          </footer>
        </section>
      </div>

      {/* ── detail drawer ── */}
      {selected && (
        <DetailDrawer detail={detail} loading={detailLoading} onClose={closeDetail} onOpen={openRow} />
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

/* ── detail drawer ── */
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
  // the integration's REAL cleaned fields (every named field for this integration/stream)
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

            {/* the integration's REAL named fields (Jira: priority/status/labels/assignee/…) — every field, every integration */}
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
