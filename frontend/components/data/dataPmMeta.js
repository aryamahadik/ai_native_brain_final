/** PM-facing metadata + client filter groups (frontend_map parity). */

// [key, label, color, icon] — the 4th element is a small monochrome icon (no background)
// used in the Data table instead of a filled colour dot (premium, minimal).
export const TYPE_OPTS = [
  ['entity', 'Entity', 'var(--accent)', 'node'],
  ['signal', 'Signal', '#1863dc', 'activity'],
  ['topic', 'Topic', '#f5a623', 'layers'],
  ['umbrella', 'Umbrella', '#f6c46a', 'grid'],
  ['metric', 'Metric', 'var(--warning)', 'chart'],
];
const TYPE_MAP = Object.fromEntries(TYPE_OPTS.map((t) => [t[0], t]));

export function pmDisplayType(nodeType) {
  if (nodeType === 'signal') return 'signal';
  if (nodeType === 'topic') return 'topic';
  if (nodeType === 'umbrella') return 'umbrella';
  if (nodeType === 'entity') return 'entity';
  return 'entity';   // safe fallback (metric is refined from entity_type in enrichRow)
}

export function enrichRow(row, integNameFn) {
  let pmType = pmDisplayType(row.node_type);
  if (pmType === 'entity' && row.entity_type === 'metric') pmType = 'metric';   // metric = a metric-typed entity
  return {
    ...row,
    pmType,
    // A source belongs only to a real signal integration. Never invent a source
    // for entities/topics: that was the root cause of contradictory facet counts.
    pmSource: row.integration ? integNameFn(row.integration) : null,
    pmSourceSlug: row.integration || null,
    pmConns: Number(row.degree || 0),
  };
}

export function emptyPmFilters() {
  return { type: [], entityType: [], source: [], stream: [], route: [] };
}

/* ── THE FILTER GROUPS ────────────────────────────────────────────────────────────────────────
   Every group maps 1:1 onto a REAL `/api/data` query parameter, and its options come from
   `/api/data/facets` — i.e. from the corpus itself, not a hardcoded list.

   Why that matters: the table used to fetch a 5,000-node POOL and filter it in the browser, while
   the option badges showed CORPUS counts. The two disagreed badly (measured on 24,389 nodes:
   "Signal 12,961" delivered 2,445 rows) and, because the pool is `sort`-dependent, sorting by
   "Most recent" made the pool 5,000 signals and NOTHING else — so "Topic 156" and "Umbrella 18"
   were listed but selecting either returned an empty table. Driving both the options and the query
   from the same source is what makes the badge and the result agree.

   `route` (the S/H/T extraction lane) and `stream` were already computed by the facets endpoint and
   never surfaced; `entity_type` likewise. They are real, cheap, and useful — so they are groups now.

   NOTE `metric` is deliberately NOT a node type. It is an ENTITY whose entity_type is 'metric', and
   listing it beside Entity double-counted (Entity's badge subtracted metrics, so it read 10,152 for
   11,255 real entities). It lives in the Entity type group instead. `pmType`/`pmTypeMeta` still
   surface a Metric chip in the TABLE — display and filtering are separate concerns. */
const LANE_LABEL = { S: 'S · structured', H: 'H · hybrid', T: 'T · text' };
const NODE_TYPE_ORDER = ['signal', 'entity', 'topic', 'umbrella'];

function facetOpts(list, labelFn) {
  return (list || []).map((r) => [r.value, labelFn ? labelFn(r.value) : titleish(r.value)]);
}
function titleish(v) {
  const s = String(v || '');
  return s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : s;
}

export function buildFilterDefs(sourceNames = [], facets = null, integNameFn = null) {
  const name = integNameFn || ((s) => titleish(s));

  // Node type — ordered signal → entity → topic → umbrella, and only the types this KG ACTUALLY
  // has (a workspace with no umbrellas shouldn't offer a dead "Umbrella 0" row).
  const ntFacet = facets?.node_types || [];
  const types = NODE_TYPE_ORDER
    .filter((t) => ntFacet.some((x) => x.value === t))
    .map((t) => [t, TYPE_MAP[t]?.[1] || titleish(t)]);
  const typeOpts = types.length ? types : NODE_TYPE_ORDER.map((t) => [t, TYPE_MAP[t]?.[1] || titleish(t)]);

  // Source — from the facets when we have them, else whatever the caller knows about.
  let sources;
  if (facets?.integrations?.length) sources = facets.integrations.map((i) => [i.value, name(i.value)]);
  else if (sourceNames.length) sources = sourceNames.map((n) => [n, n]);
  else sources = [];

  const defs = [
    { key: 'type', param: 'node_type', title: 'Node type', opts: typeOpts,
      facet: 'node_types', pred: (n, v) => n.node_type === v },
    { key: 'entityType', param: 'entity_type', title: 'Entity type', opts: facetOpts(facets?.entity_types),
      facet: 'entity_types', pred: (n, v) => n.entity_type === v },
    { key: 'source', param: 'integration', title: 'Source', opts: sources,
      facet: 'integrations', pred: (n, v) => n.integration === v },
    { key: 'stream', param: 'stream', title: 'Stream', opts: facetOpts(facets?.streams),
      facet: 'streams', pred: (n, v) => n.stream === v },
    { key: 'route', param: 'route', title: 'Lane', opts: facetOpts(facets?.routes, (v) => LANE_LABEL[v] || v),
      facet: 'routes', pred: (n, v) => n.route === v },
  ];
  // A group with nothing in it is noise, not a filter — drop it rather than park an empty dropdown.
  return defs.filter((d) => d.opts.length > 0);
}

/* The corpus count for one option, straight from the facets. It is a CORPUS fact on purpose:
   the server applies the filters, so this number and the table's `total` come from the same
   database — which is exactly what was broken before. */
export function facetCountFor(_nodes, def, value, _f, _q, facets = null) {
  const row = (facets?.[def.facet] || []).find((x) => x.value === value);
  return row?.count ?? 0;
}

/* Client-side predicate. The TABLE no longer uses this (the server filters), but the graph view
   and any deep-linked scope still reason about a node in memory. */
export function passesPmFilters(n, f, q, exceptKey = null, facets = null) {
  for (const def of buildFilterDefs([], facets)) {
    if (def.key === exceptKey) continue;
    const sel = f?.[def.key];
    if (!sel?.length) continue;
    if (!sel.some((v) => def.pred(n, v))) return false;
  }
  if (q) {
    const hay = `${n.label || ''} ${n.id || ''} ${n.integration || ''} ${n.stream || ''}`.toLowerCase();
    if (!hay.includes(q.toLowerCase())) return false;
  }
  return true;
}

/* pmFilters → the `/api/data` query params, merged with any deep-linked scope. ONE place that
   knows the mapping, so the table fetch, the export fetch and the graph can never drift. */
export function pmFiltersToQuery(pmFilters = {}, scope = null) {
  const merge = (a, b) => Array.from(new Set([...(a || []), ...(b || [])]));
  return {
    nodeType: merge(pmFilters.type, scope?.nodeTypes).join(','),
    entityTypes: merge(pmFilters.entityType, scope?.entityTypes),
    integrations: merge(pmFilters.source, scope?.integrations),
    streams: merge(pmFilters.stream, scope?.streams),
    routes: merge(pmFilters.route, scope?.routes),
  };
}

export function pmTypeMeta(type) { return TYPE_MAP[type] || TYPE_OPTS[0]; }

/** Build { displayName → integration slug } from facets for corpus source counts. */
export function sourceSlugByName(facets, integNameFn) {
  const map = {};
  for (const i of facets?.integrations || []) {
    if (i?.value) map[integNameFn(i.value)] = i.value;
  }
  return map;
}
