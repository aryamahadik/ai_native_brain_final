'use client';

import { useState, useEffect, useCallback } from 'react';
import './GraphPage.css';
import KgLogoGraph from '@/components/kg/KgLogoGraph';
import { preloadLogo } from '@/lib/kgGraphLogos';
import { getGraph, getGraphMeta, getGraphNode } from '@/lib/graphApi';

// ── palette ────────────────────────────────────────────────────────────────
// THREE visually-separated CLASSES so it's clear "what is what":
//   • topics/umbrellas = signature GOLD (the navigation layer — they pop)
//   • entities = a hand-tuned, well-separated categorical set (grouped by meaning:
//     warm = people/orgs, cool = product, red = problems, purple/cyan = tech)
//   • signals = colored by integration from a DISTINCT golden-angle hue wheel
//     (deterministic per slug → no two integrations are confusable, unlike the old
//     hash which collided). Legend shows both sets.
// Tuned to sit on the Apple canvas (#161617 dark / #ffffff light): jewel tones at a
// restrained saturation so many categories stay distinct without going garish, grouped
// by meaning. Topics keep a signature amber so the navigation layer reads as the "index".
const ENTITY_COLORS = {
  person: '#e8835a', customer: '#e0a740', company: '#bd7d4c',   // warm: people / orgs
  product: '#5b9bd5', feature: '#52b86e', service: '#23b0a0',   // cool: product surface
  version: '#9d7fd6', bug: '#e8593f', incident: '#cf3b32',      // purple + reds: problems
  metric: '#36bccf', event: '#7d6cf2', file: '#9aa0a8', commit: '#8fa850',
  topic: '#f5a623', umbrella: '#f6c46a',                        // signature amber: navigation
};
// node-type swatch colors for the rail filters (one representative hue per type).
const NODE_TYPE_DOT = { entity: '#e8835a', signal: '#6e9fd8', topic: '#f5a623', umbrella: '#f6c46a' };
// 18 integration slugs → evenly distributed distinct hues (golden-angle spacing so
// adjacent ones never look alike), in a consistent S/L band so signals read as one class.
const INTEGRATIONS = [
  'jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack', 'teams', 'notion',
  'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog', 'datadog', 'sentry',
];
const INTEGRATION_COLORS = Object.fromEntries(
  INTEGRATIONS.map((slug, i) => [slug, `hsl(${Math.round((i * 137.508) % 360)} 47% 62%)`]),
);
const INTEGRATION_COLOR = '#8a8680';
function hashHue(s) {
  let h = 0;
  for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}
function signalColor(integration) {
  if (!integration) return INTEGRATION_COLOR;
  return INTEGRATION_COLORS[integration] || `hsl(${hashHue(integration)} 47% 62%)`;
}
// color for a node in the detail panel — entity types use the categorical set,
// topics/umbrellas get the signature amber, signals fall back to their integration hue.
function nodeColor(node) {
  if (!node) return INTEGRATION_COLOR;
  if (node.node_type === 'entity') return ENTITY_COLORS[node.entity_type] || '#9a958a';
  if (node.node_type === 'topic' || node.node_type === 'umbrella') return ENTITY_COLORS[node.node_type];
  return signalColor(node.integration);
}

function fmt(n) { return n == null ? '…' : n.toLocaleString(); }
// strip leaked markdown (**bold**, `code`) from any label — LLM topic names carried it.
function cleanLabel(s) { return (s || '').replace(/\*\*/g, '').replace(/`/g, ''); }
// canvas label: clean + word-boundary truncate with an ellipsis (never chop mid-word).
function shortLabel(s, n = 30) {
  s = cleanLabel(s);
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const sp = cut.lastIndexOf(' ');
  return (sp > 12 ? cut.slice(0, sp) : cut).trimEnd() + '…';
}

export default function GraphPage() {
  const [meta, setMeta] = useState(null);
  const [data, setData] = useState({ nodes: [], links: [], truncated: false });
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);

  // filters
  const [fInteg, setFInteg] = useState([]);
  const [fNodeTypes, setFNodeTypes] = useState([]);
  const [fEntityTypes, setFEntityTypes] = useState([]);
  const [fEdgeTypes, setFEdgeTypes] = useState([]);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(2000);

  useEffect(() => { getGraphMeta().then(setMeta); }, []);

  useEffect(() => {
    const total = meta?.totals?.nodes;
    if (total > 0) setLimit((prev) => (prev <= 350 ? total : prev));
  }, [meta?.totals?.nodes]);

  const load = useCallback(async () => {
    setLoading(true);
    const g = await getGraph({
      integrations: fInteg, nodeTypes: fNodeTypes, entityTypes: fEntityTypes,
      edgeTypes: fEdgeTypes, search, limit,
    });
    const nodes = (g.nodes || []).map((n) => ({ ...n }));
    for (const n of nodes) {
      const brandKey = n.source_domain || n.integration;
      if (brandKey) preloadLogo(brandKey, brandKey);
    }
    setData({
      nodes,
      links: (g.links || []).map((l) => ({ ...l })),
      truncated: g.truncated,
    });
    setLoading(false);
  }, [fInteg, fNodeTypes, fEntityTypes, fEdgeTypes, search, limit]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const openNode = useCallback(async (node) => {
    setSelected(node);
    setDetail(null);
    const d = await getGraphNode(node.id);
    setDetail(d);
  }, []);

  const toggle = (arr, setArr, v) =>
    setArr(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  return (
    <div className="graph-page">
      {/* ── filter rail ── */}
      <aside className="graph-filters">
        <div className="gf-head">
          <span className="gf-eyebrow">Graph explorer</span>
          <h2>Knowledge<br /><span className="gf-head-2">graph</span></h2>
          <p>Explore your company brain — every node, edge &amp; source.</p>
        </div>

        <div className="gf-stats">
          <div><span className="gf-stat-v">{fmt(meta?.totals?.nodes)}</span><span className="gf-stat-l">nodes</span></div>
          <div><span className="gf-stat-v">{fmt(meta?.totals?.edges)}</span><span className="gf-stat-l">edges</span></div>
          <div><span className="gf-stat-v">{fmt(meta?.totals?.facts)}</span><span className="gf-stat-l">facts</span></div>
        </div>

        <div className="gf-rail-marker"><span className="eyebrow">Filters</span></div>

        <div className="gf-search">
          <svg className="ic gf-search-ic"><use href="#i-search" /></svg>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search nodes…" />
          {search ? (
            <button className="gf-search-clear" onClick={() => setSearch('')} title="Clear search" aria-label="Clear search">
              <svg className="ic"><use href="#i-x" /></svg>
            </button>
          ) : null}
        </div>

        <div className="gf-group">
          <div className="gf-group-title">Node type</div>
          {(meta?.node_types || []).map((nt) => (
            <label key={nt.type} className="gf-check">
              <input type="checkbox" checked={fNodeTypes.includes(nt.type)} onChange={() => toggle(fNodeTypes, setFNodeTypes, nt.type)} />
              <span className="gf-dot" style={{ background: NODE_TYPE_DOT[nt.type] || '#9aa0a8' }} />
              <span className="gf-check-label">{nt.type}</span>
              <span className="gf-count">{fmt(nt.count)}</span>
            </label>
          ))}
        </div>

        <div className="gf-group">
          <div className="gf-group-title">Integrations</div>
          <div className="gf-scrollable">
            {(meta?.integrations || []).map((ig) => (
              <label key={ig.slug} className="gf-check">
                <input type="checkbox" checked={fInteg.includes(ig.slug)} onChange={() => toggle(fInteg, setFInteg, ig.slug)} />
                <span className="gf-dot" style={{ background: signalColor(ig.slug) }} />
                <span className="gf-check-label">{ig.slug}</span>
                <span className="gf-count">{fmt(ig.count)}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="gf-group">
          <div className="gf-group-title">Entity type</div>
          <div className="gf-scrollable">
            {(meta?.entity_types || []).map((et) => (
              <label key={et.type} className="gf-check">
                <input type="checkbox" checked={fEntityTypes.includes(et.type)} onChange={() => toggle(fEntityTypes, setFEntityTypes, et.type)} />
                <span className="gf-dot" style={{ background: ENTITY_COLORS[et.type] || '#9a958a' }} />
                <span className="gf-check-label">{et.type}</span>
                <span className="gf-count">{fmt(et.count)}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="gf-group">
          <div className="gf-group-title">Edge type</div>
          <div className="gf-scrollable">
            {(meta?.edge_types || []).map((ed) => (
              <label key={ed.type} className="gf-check">
                <input type="checkbox" checked={fEdgeTypes.includes(ed.type)} onChange={() => toggle(fEdgeTypes, setFEdgeTypes, ed.type)} />
                <span className="gf-check-label gf-edge-label">{ed.type}</span>
                <span className="gf-count">{fmt(ed.count)}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="gf-group">
          <div className="gf-group-title">Max nodes · {limit >= (meta?.totals?.nodes || 1e9) ? 'all' : limit.toLocaleString()}</div>
          <input
            type="range"
            min="50"
            max={meta?.totals?.nodes || 1000}
            step="50"
            value={Math.min(limit, meta?.totals?.nodes || 1000)}
            onChange={(e) => setLimit(Number(e.target.value))}
            className="gf-range"
          />
          <div className="gf-range-hint">Drag full-right to load the entire graph ({fmt(meta?.totals?.nodes)} nodes). Large views may render slower.</div>
        </div>

        {(fInteg.length || fNodeTypes.length || fEntityTypes.length || fEdgeTypes.length || search) ? (
          <button className="gf-clear" onClick={() => { setFInteg([]); setFNodeTypes([]); setFEntityTypes([]); setFEdgeTypes([]); setSearch(''); }}>
            <svg className="ic"><use href="#i-x" /></svg>
            Clear filters
          </button>
        ) : null}
      </aside>

      {/* ── canvas ── */}
      <div className="graph-canvas">
        <KgLogoGraph
          nodes={data.nodes}
          links={data.links}
          loading={loading}
          truncated={data.truncated}
          selectedId={selected?.id}
          onNodeClick={openNode}
          onBackgroundClick={() => { setSelected(null); setDetail(null); }}
          minHeight={520}
          className="graph-canvas-kg"
          emptyMessage="No nodes match these filters."
          emptyHint="Clear a filter or widen the max-nodes slider to load more of the graph."
        />
      </div>

      {/* ── node detail panel ── */}
      {selected && (
        <NodeDetail node={selected} detail={detail} onClose={() => { setSelected(null); setDetail(null); }} onOpen={openNode} />
      )}
    </div>
  );
}

// ── source payload renderer (per-integration friendly summary + raw) ─────────
// Curated, human-readable field lists per integration — key names match the
// REAL payload shapes in this DB (verified against the live data). jira nests
// its fields under `.fields`; everything else is flat. summarizeSource tolerates
// BOTH shapes and unwraps nested objects (status → status.name, etc.).
const SUMMARY_KEYS = {
  jira: ['key', 'summary', 'status', 'priority', 'issuetype', 'assignee', 'reporter', 'project', 'created'],
  linear: ['number', 'title', 'state', 'priority', 'assignee', 'team', 'labels'],
  zendesk: ['subject', 'status', 'priority', 'type', 'channel', 'tags', 'createdAt'],
  intercom: ['title', 'state', 'type', 'priority', 'author', 'tags'],
  github: ['title', 'merged', 'labels', 'additions', 'deletions', 'changed_files', 'created_at', 'body'],
  gitlab: ['title', 'state', 'sha', 'author', 'labels', 'web_url', 'merged_at', 'created_at'],
  stripe: ['amount', 'currency', 'status', 'customer', 'description', 'payment_method', 'created', 'id'],
  sentry: ['title', 'level', 'status', 'count', 'culprit', 'platform', 'firstSeen'],
  datadog: ['title', 'priority', 'message', 'tags', 'groups', 'created'],
  amplitude: ['event_type', 'user_id', 'platform', 'country', 'event_time'],
  posthog: ['event', 'distinct_id', 'timestamp'],
  mixpanel: ['event', 'distinct_id', 'time'],
  notion: ['title', 'object', 'url', 'created_time', 'last_edited_time'],
  confluence: ['title', 'type', 'space', 'status', 'version', 'created'],
  figma: ['name', 'editorType', 'role', 'version', 'lastModified'],
  gdrive: ['name', 'mimeType', 'size', 'owners', 'createdTime', 'modifiedTime'],
  slack: ['text', 'user', 'channel', 'ts', 'type'],
  teams: ['body', 'from', 'createdDateTime'],
};

// reduce any value to a display string (unwrap {name}/{displayName}/{login}, arrays, etc.)
function toScalar(v) {
  if (v == null) return null;
  if (typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const flat = v
      .map((x) => (x && typeof x === 'object' ? x.name || x.title || x.text || x.displayName : x))
      .filter((x) => x != null && x !== '');
    return flat.length ? flat.join(', ') : null;
  }
  return v.name || v.displayName || v.login || v.title || v.email || v.value || null;
}

function summarizeSource(src) {
  if (!src) return null;
  const p = src.payload || {};
  if (!p || typeof p !== 'object' || Array.isArray(p)) return [];
  const integ = src.integration;
  const fields = p.fields && typeof p.fields === 'object' ? p.fields : null;

  const seen = new Set();
  const rows = [];
  const add = (k, raw) => {
    const v = toScalar(raw);
    if (v != null && String(v).length && !seen.has(k)) {
      seen.add(k);
      rows.push([k, v]);
    }
  };

  // 1) curated important keys for this integration (flat value, else nested in .fields)
  for (const k of SUMMARY_KEYS[integ] || []) {
    add(k, p[k] !== undefined ? p[k] : fields ? fields[k] : undefined);
  }
  // 2) backfill with any remaining scalar fields so nothing useful is hidden
  const extra = fields || p;
  for (const k of Object.keys(extra)) {
    if (rows.length >= 12) break;
    if (k === 'fields') continue;
    add(k, extra[k]);
  }

  return rows;
}

function NodeDetail({ node, detail, onClose, onOpen }) {
  const isEntity = node.node_type === 'entity';
  const src = detail?.source;
  const summary = !isEntity ? summarizeSource(src) : null;
  const sourceDomain = node.source_domain || src?.structured_fields?.source_domain;
  const sourceUrl = node.source_url || src?.structured_fields?.source_url;
  return (
    <aside className="node-detail">
      <div className="nd-head">
        <div className="nd-head-top">
          <span className="eyebrow">Node detail</span>
          <button className="nd-close" onClick={onClose} aria-label="Close panel"><svg className="ic"><use href="#i-x" /></svg></button>
        </div>
        <div className="nd-type" style={{ color: nodeColor(node) }}>
          {isEntity ? node.entity_type : (sourceDomain || node.integration || 'signal')} · {node.node_type}
        </div>
        <div className="nd-title">{cleanLabel(node.label)}</div>
      </div>

      <div className="nd-meta">
        <div className="nd-metric">
          <span className="nd-metric-v">{fmt(node.degree)}</span>
          <span className="nd-metric-l">connections</span>
        </div>
        {node.source_count != null && (
          <div className="nd-metric">
            <span className="nd-metric-v">{fmt(node.source_count)}</span>
            <span className="nd-metric-l">sources</span>
          </div>
        )}
        {node.stream && (
          <div className="nd-metric nd-metric--text">
            <span className="nd-metric-v nd-metric-v--text">{node.stream}</span>
            <span className="nd-metric-l">stream</span>
          </div>
        )}
      </div>

      {!detail && <div className="nd-loading">Loading detail…</div>}

      {detail && (
        <div className="nd-body">
          {/* full clean signal text — so you can actually READ the record */}
          {!isEntity && src?.normalized_text && (
            <div className="nd-section">
              <div className="nd-section-title">Signal text</div>
              <div className="nd-text">{src.normalized_text}</div>
            </div>
          )}
          {!isEntity && sourceDomain && (
            <div className="nd-section">
              <div className="nd-section-title">Website source</div>
              <div className="nd-text">{sourceDomain}{sourceUrl ? ` · ${sourceUrl}` : ''}</div>
            </div>
          )}
          {/* source — per integration */}
          {summary && summary.length > 0 && (
            <div className="nd-section">
              <div className="nd-section-title">{src.integration} · source</div>
              <div className="nd-kv">
                {summary.map(([k, v]) => (
                  <div key={k} className="nd-kv-row"><span className="nd-k">{k}</span><span className="nd-v">{String(v).slice(0, 240)}</span></div>
                ))}
              </div>
            </div>
          )}

          {isEntity && src?.resolved_from && (
            <div className="nd-section">
              <div className="nd-section-title">Resolved from {src.resolved_from.length} mention(s)</div>
              <div className="nd-chips">
                {src.resolved_from.slice(0, 30).map((m, i) => (
                  <span key={i} className="nd-chip" title={`${m.mention_type} · ${m.method}`}>{m.mention_text}</span>
                ))}
              </div>
            </div>
          )}

          {/* facts */}
          {detail.facts?.length > 0 && (
            <div className="nd-section">
              <div className="nd-section-title">Facts ({detail.facts.length})</div>
              <div className="nd-kv">
                {detail.facts.slice(0, 40).map((f, i) => (
                  <div key={i} className="nd-kv-row">
                    <span className="nd-k">{f.predicate}</span>
                    <span className="nd-v">{String(f.value ?? '').slice(0, 120)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* connections */}
          <div className="nd-section">
            <div className="nd-section-title">Outbound ({detail.outbound?.length || 0})</div>
            <div className="nd-edges">
              {(detail.outbound || []).slice(0, 60).map((e, i) => (
                <button key={i} className="nd-edge" onClick={() => onOpen({ id: e.id, label: e.label, node_type: e.node_type, entity_type: e.entity_type, integration: e.integration, degree: 0 })}>
                  <span className="nd-edge-pred">{e.predicate || e.edge_type}</span>
                  <svg className="ic nd-edge-arrow"><use href="#i-arrow-right" /></svg>
                  <span className="nd-edge-target">{e.label}</span>
                </button>
              ))}
              {!detail.outbound?.length && <span className="nd-empty">none</span>}
            </div>
          </div>

          <div className="nd-section">
            <div className="nd-section-title">Inbound ({detail.inbound?.length || 0})</div>
            <div className="nd-edges">
              {(detail.inbound || []).slice(0, 60).map((e, i) => (
                <button key={i} className="nd-edge" onClick={() => onOpen({ id: e.id, label: e.label, node_type: e.node_type, entity_type: e.entity_type, integration: e.integration, degree: 0 })}>
                  <span className="nd-edge-target">{e.label}</span>
                  <svg className="ic nd-edge-arrow"><use href="#i-arrow-right" /></svg>
                  <span className="nd-edge-pred">{e.predicate || e.edge_type}</span>
                </button>
              ))}
              {!detail.inbound?.length && <span className="nd-empty">none</span>}
            </div>
          </div>

          {/* raw payload */}
          {!isEntity && src?.payload && (
            <details className="nd-raw">
              <summary>Raw payload</summary>
              <pre>{JSON.stringify(src.payload, null, 2)}</pre>
            </details>
          )}
        </div>
      )}
    </aside>
  );
}
