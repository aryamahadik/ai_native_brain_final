// Shared KG node-detail formatters — ONE source of truth for both node-detail panels
// (the Data table Drawer body and the validation-graph side sheet). Keeps labels, value
// flattening, and the fact/field fixes identical everywhere, for all 18 integrations.
import { ENTITY_COLORS, signalColor, cleanLabel } from './kgGraphPalette';

export { cleanLabel };

export const INTEGRATION_NAMES = {
  jira: 'Jira', linear: 'Linear', github: 'GitHub', gitlab: 'GitLab', zendesk: 'Zendesk',
  intercom: 'Intercom', slack: 'Slack', teams: 'Teams', notion: 'Notion', confluence: 'Confluence',
  figma: 'Figma', gdrive: 'Google Drive', stripe: 'Stripe', amplitude: 'Amplitude',
  mixpanel: 'Mixpanel', posthog: 'PostHog', datadog: 'Datadog', sentry: 'Sentry',
};
export const NODE_TYPE_LABEL = { signal: 'Signal', entity: 'Entity', topic: 'Topic', umbrella: 'Umbrella' };
export const ROUTE_NAME = { S: 'Structured (S)', T: 'Text (T)', H: 'Hybrid (H)' };

export const integName = (slug) => INTEGRATION_NAMES[slug] || (slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : '');
export const titleCase = (s) => (s || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
export const fmtNum = (n) => (n == null ? '' : Number(n).toLocaleString());

export function nodeColor(r) {
  if (!r) return '#9aa0a6';
  if (r.node_type === 'entity') return ENTITY_COLORS[r.entity_type] || '#9aa0a6';
  if (r.node_type === 'topic' || r.node_type === 'umbrella') return ENTITY_COLORS[r.node_type] || '#f5a623';
  return signalColor(r.integration);
}

// Flatten any value to a display STRING (never a raw object → no "[object Object]" rows).
// Objects → their best human field (if that field is itself scalar); arrays → first 6 joined.
export function toScalar(v) {
  if (v == null) return null;
  if (typeof v !== 'object') return String(v);
  if (Array.isArray(v)) {
    const flat = v
      .map((x) => (x && typeof x === 'object' ? (x.name || x.title || x.text || x.displayName || x.value) : x))
      .filter((x) => x != null && x !== '' && typeof x !== 'object');
    return flat.length ? flat.slice(0, 6).map(String).join(', ') : null;
  }
  const best = v.name ?? v.displayName ?? v.login ?? v.title ?? v.email ?? v.value;
  return (best != null && best !== '' && typeof best !== 'object') ? String(best) : null;
}

// The record's kind line for the panel eyebrow: integration·stream / entity type / node type.
export function detailKind(detail, loading) {
  const node = detail?.node || detail || {};
  if (loading && !detail) return 'RECORD';
  const k = node.node_type === 'signal'
    ? `${integName(node.integration)}${node.stream ? ` · ${titleCase(node.stream)}` : ''}`
    : node.node_type === 'entity' ? titleCase(node.entity_type || 'entity')
    : NODE_TYPE_LABEL[node.node_type] || 'Record';
  return (k || 'Record').toUpperCase();
}

// ── Facts: correct the label (the "Has Status ×3" bug) ───────────────────────
// Lane-S folds several DISTINCT source fields (status / priority / labels / state / category /
// level / event / *_version …) into the single sanctioned predicate `has_status`, so the
// predicate alone is ambiguous — three facts read "Has Status". The TRUE source field is kept
// in `evidence_span`. When that's a clean field id (short, no spaces — unlike T-lane facts,
// whose evidence_span is a whole sentence), use it as the label → Status / Priority / Labels.
export function factLabel(f) {
  const pred = (f?.predicate || '').trim();
  const ev = (f?.evidence_span || '').trim();
  const fieldLike = ev && ev.length <= 40 && !/\s/.test(ev);
  if (pred === 'has_status' && fieldLike) return titleCase(ev);
  return titleCase(pred) || (fieldLike ? titleCase(ev) : 'Fact');
}

// ── Integration fields: show ALL the real data ───────────────────────────────
// API plumbing keys that are never useful as "fields" (Jira & co. carry a lot of these).
const FIELD_NOISE = new Set([
  'expand', 'self', 'schema', 'operations', 'editmeta', 'names', 'renderedfields', 'changelog',
  'transitions', 'versionedrepresentations', '_links', 'links', 'avatarurls', 'iconurl', 'icon_url',
  'avatar_url', 'avatar', 'statuscategory', 'watches', 'votes', 'worklog', 'timetracking',
  'aggregateprogress', 'progress', 'workratio', 'lastviewed', 'timeestimate', 'timespent',
]);

// Build clean [Label, value] rows from signal_clean.structured_fields, unwrapping ONE level of
// nesting (Jira's `.fields`, Stripe's `.metadata`, …) so nested integrations show their real
// fields instead of a `.fields` blob that toScalar drops (why the Jira drawer showed only
// expand/self/id/key). Plumbing keys are skipped; every leaf that resolves to a scalar is kept.
export function buildFieldRows(src, cap = 60) {
  const sf = src?.structured_fields;
  if (!sf || typeof sf !== 'object' || Array.isArray(sf)) return [];
  const rows = [];
  const seen = new Set();
  const push = (k, v) => {
    if (rows.length >= cap) return;
    const s = toScalar(v);
    if (s == null || s === '') return;
    const label = titleCase(String(k));
    const key = label.toLowerCase();
    if (!label || seen.has(key)) return;
    seen.add(key);
    rows.push([label, s]);
  };
  const walk = (obj, depth) => {
    for (const [k, v] of Object.entries(obj)) {
      if (rows.length >= cap) return;
      if (FIELD_NOISE.has(String(k).toLowerCase())) continue;
      if (v == null || v === '') continue;
      if (Array.isArray(v)) { push(k, v); continue; }
      if (typeof v === 'object') {
        const s = toScalar(v);
        if (s != null && s !== '') push(k, s);
        else if (depth < 1) walk(v, depth + 1);   // dive ONE level (Jira .fields, Stripe .metadata)
        continue;
      }
      push(k, v);
    }
  };
  walk(sf, 0);
  return rows;
}

// Fallback source rows when there are no structured_fields — a curated allowlist over raw payload.
export const PAYLOAD_KEYS = ['summary', 'title', 'subject', 'name', 'status', 'state', 'priority', 'type',
  'issuetype', 'amount', 'currency', 'level', 'assignee', 'reporter', 'author', 'event', 'event_type',
  'channel', 'space', 'project', 'team', 'labels', 'tags', 'merged', 'created', 'created_at',
  'created_time', 'createdAt', 'event_time', 'timestamp', 'customer', 'description', 'message', 'culprit'];

export function buildPayloadRows(src, cap = 14) {
  const p = src?.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return [];
  const out = [];
  for (const k of PAYLOAD_KEYS) {
    if (p[k] != null) { const v = toScalar(p[k]); if (v) out.push([titleCase(k), v]); }
    if (out.length >= cap) break;
  }
  return out;
}
