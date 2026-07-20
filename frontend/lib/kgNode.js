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
  // API plumbing that carries no product meaning (Jira/Confluence/GitHub REST all ship these).
  // DELIBERATELY CONSERVATIVE: the point of this panel is to show the real record, so a key is
  // only listed here when it is demonstrably transport/rendering detail. An earlier draft also
  // dropped `active`, `timezone`, `url` and `accountType` — all of which are genuine product data
  // (a Linear user record LOST a field to it), so they are not excluded.
  'entityid', 'avatarid', 'hierarchylevel', 'iconurls',
  'self_url', 'api_url', 'gravatar_id', '48x48', '32x32', '24x24', '16x16',
]);

// The fields a human looks for FIRST, in reading order. Anything not listed keeps its natural
// order after these — so Jira leads with key/summary/status/priority/reporter instead of burying
// them under `issuetype.description`.
const FIELD_PRIORITY = [
  'key', 'id', 'number', 'external id', 'summary', 'title', 'name', 'subject', 'description',
  'status', 'state', 'resolution', 'priority', 'severity', 'level', 'type', 'issuetype',
  'reporter', 'author', 'creator', 'assignee', 'owner', 'user', 'customer', 'from', 'to',
  'project', 'repository', 'repo', 'branch', 'channel', 'space', 'team', 'labels', 'tags',
  'components', 'version', 'amount', 'currency', 'created', 'created at', 'updated', 'updated at',
];

function fieldRank(label) {
  const l = String(label).toLowerCase();
  // exact match first, then "ends with" so `Fields · Reporter · Display Name` ranks as `reporter`
  let best = FIELD_PRIORITY.indexOf(l);
  if (best >= 0) return best;
  for (let i = 0; i < FIELD_PRIORITY.length; i += 1) {
    const k = FIELD_PRIORITY[i];
    if (l === k || l.endsWith(` ${k}`) || l.startsWith(`${k} `)) return i;
  }
  return FIELD_PRIORITY.length + 1;
}

// Build clean [Label, value] rows from signal_clean.structured_fields, unwrapping ONE level of
// nesting (Jira's `.fields`, Stripe's `.metadata`, …) so nested integrations show their real
// fields instead of a `.fields` blob that toScalar drops (why the Jira drawer showed only
// expand/self/id/key). Plumbing keys are skipped; every leaf that resolves to a scalar is kept.
export function buildFieldRows(src, cap = 60) {
  return flattenRecord(src?.structured_fields, cap);
}

/* FULL recursive flatten of an integration record → [[Label, value, path]].
 *
 * The previous version dove exactly ONE level ("Jira .fields, Stripe .metadata"). That is enough
 * for Stripe, whose fields are shallow, but Jira's real properties live two and three levels down
 * — `fields.reporter.displayName`, `fields.priority.name`, `fields.status.statusCategory.name` —
 * so a Jira record showed a handful of rows and hid the ~99 leaves that actually describe it.
 * This walks the whole record, keeps the dotted PATH (shown on hover, and used to de-duplicate),
 * and renders a readable label from it.
 *
 * `toScalar` is still tried at every object BEFORE descending, so a `{name, self, iconUrl}` shape
 * collapses to just its name instead of exploding into three plumbing rows.
 */
export function flattenRecord(obj, cap = 200, maxDepth = 6) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  const rows = [];
  const seen = new Set();
  const label = (path) => path.split('.').map((p) => titleCase(p)).join(' · ');

  const push = (path, v) => {
    if (rows.length >= cap) return;
    const s = toScalar(v);
    if (s == null || s === '') return;
    const l = label(path);
    const key = l.toLowerCase();
    if (!l || seen.has(key)) return;
    seen.add(key);
    rows.push([l, s, path]);
  };

  const walk = (o, path, depth) => {
    if (rows.length >= cap || depth > maxDepth) return;
    for (const [k, v] of Object.entries(o)) {
      if (rows.length >= cap) return;
      if (FIELD_NOISE.has(String(k).toLowerCase())) continue;
      if (v == null || v === '') continue;
      const p = path ? `${path}.${k}` : k;
      if (Array.isArray(v)) { push(p, v); continue; }
      if (typeof v === 'object') {
        // an object that reduces to a single meaningful scalar stays ONE row
        const s = toScalar(v);
        if (s != null && s !== '') push(p, s);
        else walk(v, p, depth + 1);
        continue;
      }
      push(p, v);
    }
  };
  walk(obj, '', 0);

  // reading order: the fields a person looks for first, then everything else as found
  return rows
    .map((r, i) => ({ r, i, rank: fieldRank(r[0]) }))
    .sort((a, b) => (a.rank - b.rank) || (a.i - b.i))
    .map((x) => x.r);
}

/* The COMPLETE record for a signal: its curated structured_fields PLUS every raw-payload leaf the
 * curated set doesn't already cover. NodeDetailBody used to show the payload only when there were
 * no structured_fields at all, which is exactly backwards for the integrations that need it most:
 * Jira HAS structured_fields (5 shallow keys), so its 99-leaf payload was suppressed entirely. */
export function buildCompleteRows(src, cap = 200) {
  const fields = flattenRecord(src?.structured_fields, cap);
  const have = new Set(fields.map(([l]) => l.toLowerCase()));
  const extra = flattenRecord(src?.payload, cap).filter(([l]) => !have.has(l.toLowerCase()));
  return { fields, extra };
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
