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
export const STATUS_OPTS = [
  ['validated', 'Validated', 'var(--success)', 'check'],
  ['review', 'Needs review', 'var(--warning)', 'eye'],
  ['stale', 'Stale', 'var(--danger)', 'clock'],
  ['draft', 'Draft', 'var(--ink-3)', 'edit'],
];
export const STEWARDS = ['Alberto Ruiz', 'Mara Lin', 'Priya Rao', 'Devon Park'];
export const DOMAINS = ['Revenue', 'Reliability', 'Compliance', 'Product'];
export const TAG_OPTS = ['checkout', 'billing', 'payments', 'security', 'infra', 'compliance', 'growth', 'data'];
export const LANG_OPTS = ['English', 'Spanish', 'German'];

/** Mock source rotation for nodes without an integration slug (entity/topic rows). */
export const MOCK_SOURCES = [
  ['Stripe', 'stripe'], ['Sentry', 'sentry'], ['Zendesk', 'zendesk'], ['Notion', 'notion'],
  ['Datadog', 'datadog'], ['Mixpanel', 'mixpanel'], ['GitHub', 'github'], ['Linear', 'linear'],
];

const STATUS_MAP = Object.fromEntries(STATUS_OPTS.map((s) => [s[0], s]));
const TYPE_MAP = Object.fromEntries(TYPE_OPTS.map((t) => [t[0], t]));

function hashStr(s) {
  let h = 2166136261;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function hoursAgoFromDate(d) {
  if (!d) return null;
  const t = new Date(d).getTime();
  if (!t || Number.isNaN(t)) return null;
  return Math.max(1, Math.round((Date.now() - t) / 3600000));
}

function confidenceFromRow(row, h) {
  const mentions = row.source_count || row.member_count;
  if (mentions != null && mentions > 0) {
    return +Math.min(0.92, 0.42 + Math.log10(mentions + 1) * 0.18).toFixed(2);
  }
  return +(0.4 + (h % 6) * 0.1).toFixed(2);
}

export function pmDisplayType(nodeType) {
  if (nodeType === 'signal') return 'signal';
  if (nodeType === 'topic') return 'topic';
  if (nodeType === 'umbrella') return 'umbrella';
  if (nodeType === 'entity') return 'entity';
  return 'entity';   // safe fallback (metric is refined from entity_type in enrichRow)
}

export function enrichRow(row, integNameFn) {
  const id = row.id || row.label || '';
  const h = hashStr(id);
  const conns = row.source_count || row.member_count || 1 + (h % 12);
  const conf = confidenceFromRow(row, h);
  const hoursAgo = hoursAgoFromDate(row.created_at) ?? (1 + (h * 37) % 600);
  let pmType = pmDisplayType(row.node_type);
  if (pmType === 'entity' && row.entity_type === 'metric') pmType = 'metric';   // metric = a metric-typed entity
  const mockSrc = MOCK_SOURCES[h % MOCK_SOURCES.length];
  const sourceName = row.integration ? integNameFn(row.integration) : mockSrc[0];
  const sourceSlug = row.integration || mockSrc[1];
  return {
    ...row,
    pmType,
    pmStatus: STATUS_OPTS[h % 4][0],
    pmSource: sourceName,
    pmSourceSlug: sourceSlug,
    pmConf: conf,
    pmConns: conns,
    pmHours: hoursAgo,
    pmDomain: DOMAINS[(h * 3) % 4],
    pmSteward: STEWARDS[h % 4],
    pmLang: LANG_OPTS[(h * 2) % 3],
    pmTags: [TAG_OPTS[h % 8], TAG_OPTS[(h * 5 + 2) % 8]].filter((v, i, a) => a.indexOf(v) === i),
    pmPii: h % 4 === 0,
    pmDocs: h % 3 !== 0,
    pmVerified: h % 5 !== 0,
  };
}

export function bandConf(c) { return c >= 0.7 ? 'high' : c < 0.5 ? 'low' : 'med'; }
export function bandConns(n) { return n >= 15 ? 'hub' : n >= 5 ? 'conn' : 'sparse'; }
export function bandFresh(h) { return h < 24 ? 'today' : h < 168 ? 'week' : 'old'; }

export function emptyPmFilters() {
  return {
    type: [], status: [], source: [], conf: [], conns: [], fresh: [],
    domain: [], steward: [], tags: [], lang: [], flags: [],
  };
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
    { key: 'status', title: 'Status', opts: STATUS_OPTS.map((s) => [s[0], s[1]]), pred: (n, v) => n.pmStatus === v },
    { key: 'source', title: 'Source', opts: sources, pred: (n, v) => n.pmSource === v },
    { key: 'conf', title: 'Confidence', opts: [['high', 'High · ≥ 0.70'], ['med', 'Medium · 0.50–0.69'], ['low', 'Low · < 0.50']], pred: (n, v) => bandConf(n.pmConf) === v },
    { key: 'conns', title: 'Connectivity', opts: [['hub', 'Hub · 15+'], ['conn', 'Connected · 5–14'], ['sparse', 'Sparse · < 5']], pred: (n, v) => bandConns(n.pmConns) === v },
    { key: 'fresh', title: 'Freshness', opts: [['today', 'Updated today'], ['week', 'This week'], ['old', 'Older']], pred: (n, v) => bandFresh(n.pmHours) === v },
    { key: 'domain', title: 'Domain', opts: DOMAINS.map((d) => [d, d]), pred: (n, v) => n.pmDomain === v },
    { key: 'steward', title: 'Steward', opts: STEWARDS.map((s) => [s, s]), pred: (n, v) => n.pmSteward === v },
    { key: 'tags', title: 'Tags', opts: TAG_OPTS.map((t) => [t, t]), pred: (n, v) => n.pmTags.includes(v) },
    { key: 'lang', title: 'Language', opts: LANG_OPTS.map((x) => [x, x]), pred: (n, v) => n.pmLang === v },
    { key: 'flags', title: 'Flags', opts: [['pii', 'Contains PII'], ['docs', 'Has source docs'], ['verified', 'Verified']], pred: (n, v) => v === 'pii' ? n.pmPii : v === 'docs' ? n.pmDocs : n.pmVerified },
  ];
}

function filtersActive(f, exceptKey = null, q = '') {
  if (q) return true;
  for (const [k, arr] of Object.entries(f || {})) {
    if (k === exceptKey) continue;
    if (arr?.length) return true;
  }
  return false;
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
  const exceptKey = def.key;
  if (!filtersActive(f, exceptKey, q)) {
    if (def.key === 'type') {
      const n = corpusTypeCount(facets, value);
      if (n != null) return n;
    }
    if (def.key === 'source') {
      const n = corpusSourceCount(facets, value, slugByName);
      if (n != null) return n;
    }
  }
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
    const hay = `${n.label || ''} ${n.id || ''} ${n.pmTags.join(' ')} ${n.pmSteward}`.toLowerCase();
    if (!hay.includes(q.toLowerCase())) return false;
  }
  return true;
}

export function pmStatusMeta(status) { return STATUS_MAP[status] || STATUS_OPTS[1]; }
export function pmTypeMeta(type) { return TYPE_MAP[type] || TYPE_OPTS[0]; }

export function formatFresh(hours) {
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

/** Build { displayName → integration slug } from facets for corpus source counts. */
export function sourceSlugByName(facets, integNameFn) {
  const map = {};
  for (const i of facets?.integrations || []) {
    if (i?.value) map[integNameFn(i.value)] = i.value;
  }
  return map;
}
