'use client';

import { useState, useEffect, useCallback } from 'react';
import KgLogoGraph from '@/components/kg/KgLogoGraph';
import { preloadLogo } from '@/lib/kgGraphLogos';
import { getGraph, getGraphMeta, getGraphNode } from '@/lib/graphApi';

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
      if (n.integration) preloadLogo(n.integration, n.integration);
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
    <div >
      {/* ── filter rail ── */}
      <aside >
        <div >
          <span >Graph explorer</span>
          <h2>Knowledge<br /><span >graph</span></h2>
          <p>Explore your company brain — every node, edge &amp; source.</p>
        </div>

        <div >
          <div><span >{fmt(meta?.totals?.nodes)}</span><span >nodes</span></div>
          <div><span >{fmt(meta?.totals?.edges)}</span><span >edges</span></div>
          <div><span >{fmt(meta?.totals?.facts)}</span><span >facts</span></div>
        </div>

        <div ><span >Filters</span></div>

        <div >
          <></>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search nodes…" />
          {search ? (
            <button  onClick={() => setSearch('')} title="Clear search" aria-label="Clear search">
              <></>
            </button>
          ) : null}
        </div>

        <div >
          <div >Node type</div>
          {(meta?.node_types || []).map((nt) => (
            <label key={nt.type} >
              <input type="checkbox" checked={fNodeTypes.includes(nt.type)} onChange={() => toggle(fNodeTypes, setFNodeTypes, nt.type)} />
              <span   />
              <span >{nt.type}</span>
              <span >{fmt(nt.count)}</span>
            </label>
          ))}
        </div>

        <div >
          <div >Integrations</div>
          <div >
            {(meta?.integrations || []).map((ig) => (
              <label key={ig.slug} >
                <input type="checkbox" checked={fInteg.includes(ig.slug)} onChange={() => toggle(fInteg, setFInteg, ig.slug)} />
                <span   />
                <span >{ig.slug}</span>
                <span >{fmt(ig.count)}</span>
              </label>
            ))}
          </div>
        </div>

        <div >
          <div >Entity type</div>
          <div >
            {(meta?.entity_types || []).map((et) => (
              <label key={et.type} >
                <input type="checkbox" checked={fEntityTypes.includes(et.type)} onChange={() => toggle(fEntityTypes, setFEntityTypes, et.type)} />
                <span   />
                <span >{et.type}</span>
                <span >{fmt(et.count)}</span>
              </label>
            ))}
          </div>
        </div>

        <div >
          <div >Edge type</div>
          <div >
            {(meta?.edge_types || []).map((ed) => (
              <label key={ed.type} >
                <input type="checkbox" checked={fEdgeTypes.includes(ed.type)} onChange={() => toggle(fEdgeTypes, setFEdgeTypes, ed.type)} />
                <span >{ed.type}</span>
                <span >{fmt(ed.count)}</span>
              </label>
            ))}
          </div>
        </div>

        <div >
          <div >Max nodes · {limit >= (meta?.totals?.nodes || 1e9) ? 'all' : limit.toLocaleString()}</div>
          <input
            type="range"
            min="50"
            max={meta?.totals?.nodes || 1000}
            step="50"
            value={Math.min(limit, meta?.totals?.nodes || 1000)}
            onChange={(e) => setLimit(Number(e.target.value))}
            
          />
          <div >Drag full-right to load the entire graph ({fmt(meta?.totals?.nodes)} nodes). Large views may render slower.</div>
        </div>

        {(fInteg.length || fNodeTypes.length || fEntityTypes.length || fEdgeTypes.length || search) ? (
          <button  onClick={() => { setFInteg([]); setFNodeTypes([]); setFEntityTypes([]); setFEdgeTypes([]); setSearch(''); }}>
            <></>
            Clear filters
          </button>
        ) : null}
      </aside>

      {/* ── canvas ── */}
      <div >
        <KgLogoGraph
          nodes={data.nodes}
          links={data.links}
          loading={loading}
          truncated={data.truncated}
          selectedId={selected?.id}
          onNodeClick={openNode}
          onBackgroundClick={() => { setSelected(null); setDetail(null); }}
          minHeight={520}
          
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
  return (
    <aside >
      <div >
        <div >
          <span >Node detail</span>
          <button  onClick={onClose} aria-label="Close panel"><></></button>
        </div>
        <div  >
          {isEntity ? node.entity_type : (node.integration || 'signal')} · {node.node_type}
        </div>
        <div >{cleanLabel(node.label)}</div>
      </div>

      <div >
        <div >
          <span >{fmt(node.degree)}</span>
          <span >connections</span>
        </div>
        {node.source_count != null && (
          <div >
            <span >{fmt(node.source_count)}</span>
            <span >sources</span>
          </div>
        )}
        {node.stream && (
          <div >
            <span >{node.stream}</span>
            <span >stream</span>
          </div>
        )}
      </div>

      {!detail && <div >Loading detail…</div>}

      {detail && (
        <div >
          {/* full clean signal text — so you can actually READ the record */}
          {!isEntity && src?.normalized_text && (
            <div >
              <div >Signal text</div>
              <div >{src.normalized_text}</div>
            </div>
          )}
          {/* source — per integration */}
          {summary && summary.length > 0 && (
            <div >
              <div >{src.integration} · source</div>
              <div >
                {summary.map(([k, v]) => (
                  <div key={k} ><span >{k}</span><span >{String(v).slice(0, 240)}</span></div>
                ))}
              </div>
            </div>
          )}

          {isEntity && src?.resolved_from && (
            <div >
              <div >Resolved from {src.resolved_from.length} mention(s)</div>
              <div >
                {src.resolved_from.slice(0, 30).map((m, i) => (
                  <span key={i}  title={`${m.mention_type} · ${m.method}`}>{m.mention_text}</span>
                ))}
              </div>
            </div>
          )}

          {/* facts */}
          {detail.facts?.length > 0 && (
            <div >
              <div >Facts ({detail.facts.length})</div>
              <div >
                {detail.facts.slice(0, 40).map((f, i) => (
                  <div key={i} >
                    <span >{f.predicate}</span>
                    <span >{String(f.value ?? '').slice(0, 120)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* connections */}
          <div >
            <div >Outbound ({detail.outbound?.length || 0})</div>
            <div >
              {(detail.outbound || []).slice(0, 60).map((e, i) => (
                <button key={i}  onClick={() => onOpen({ id: e.id, label: e.label, node_type: e.node_type, entity_type: e.entity_type, integration: e.integration, degree: 0 })}>
                  <span >{e.predicate || e.edge_type}</span>
                  <></>
                  <span >{e.label}</span>
                </button>
              ))}
              {!detail.outbound?.length && <span >none</span>}
            </div>
          </div>

          <div >
            <div >Inbound ({detail.inbound?.length || 0})</div>
            <div >
              {(detail.inbound || []).slice(0, 60).map((e, i) => (
                <button key={i}  onClick={() => onOpen({ id: e.id, label: e.label, node_type: e.node_type, entity_type: e.entity_type, integration: e.integration, degree: 0 })}>
                  <span >{e.label}</span>
                  <></>
                  <span >{e.predicate || e.edge_type}</span>
                </button>
              ))}
              {!detail.inbound?.length && <span >none</span>}
            </div>
          </div>

          {/* raw payload */}
          {!isEntity && src?.payload && (
            <details >
              <summary>Raw payload</summary>
              <pre>{JSON.stringify(src.payload, null, 2)}</pre>
            </details>
          )}
        </div>
      )}
    </aside>
  );
}
