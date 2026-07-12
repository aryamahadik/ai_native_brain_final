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
  return { type: [], source: [] };
}

export function buildFilterDefs(sourceNames = [], facets = null, integNameFn = null) {
  let sources;
  if (facets?.integrations?.length && integNameFn) {
    sources = facets.integrations.map((i) => {
      const name = integNameFn(i.value);
      return [name, name];
    });
  } else if (sourceNames.length) {
    sources = sourceNames.map((n) => [n, n]);
  } else {
    sources = ['Stripe', 'Sentry', 'Zendesk', 'Notion', 'Datadog', 'Mixpanel', 'GitHub', 'Linear'].map((s) => [s, s]);
  }
  return [
    { key: 'type', title: 'Node type', opts: TYPE_OPTS.map((t) => [t[0], t[1]]), pred: (n, v) => n.pmType === v },
    { key: 'source', title: 'Source', opts: sources, pred: (n, v) => n.pmSource === v },
  ];
}

function corpusTypeCount(facets, value) {
  if (!facets?.totals) return null;
  const nt = (v) => facets.node_types?.find((x) => x.value === v)?.count ?? 0;
  const metricN = facets.entity_types?.find((e) => e.value === 'metric')?.count ?? 0;
  if (value === 'signal') return facets.totals.signals ?? nt('signal');
  if (value === 'entity') return Math.max(0, (facets.totals.entities ?? nt('entity')) - metricN);
  if (value === 'topic') return nt('topic');
  if (value === 'umbrella') return nt('umbrella');
  if (value === 'metric') return metricN;
  return 0;
}

function corpusSourceCount(facets, sourceName, slugByName) {
  const slug = slugByName?.[sourceName];
  if (!slug || !facets?.integrations) return null;
  const row = facets.integrations.find((i) => i.value === slug);
  return row?.count ?? 0;
}

export function facetCountFor(nodes, def, value, f, q, facets = null, slugByName = null) {
  // Rail badges are corpus facts, not a synthetic intersection with whatever
  // client-only filters happened to be selected. A Jira badge always means real
  // Jira signal count; a Topic badge always means real topic-node count.
  if (def.key === 'type') return corpusTypeCount(facets, value) ?? 0;
  if (def.key === 'source') return corpusSourceCount(facets, value, slugByName) ?? 0;
  const exceptKey = def.key;
  let c = 0;
  for (const n of nodes) {
    if (passesPmFilters(n, f, q, exceptKey, facets, slugByName) && def.pred(n, value)) c += 1;
  }
  return c;
}

export function passesPmFilters(n, f, q, exceptKey = null, facets = null, slugByName = null) {
  const sourceNames = slugByName ? Object.keys(slugByName) : [];
  for (const def of buildFilterDefs(sourceNames, facets)) {
    if (def.key === exceptKey) continue;
    const sel = f[def.key];
    if (!sel?.length) continue;
    if (!sel.some((v) => def.pred(n, v))) return false;
  }
  if (q) {
    const hay = `${n.label || ''} ${n.id || ''} ${n.integration || ''} ${n.stream || ''}`.toLowerCase();
    if (!hay.includes(q.toLowerCase())) return false;
  }
  return true;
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
