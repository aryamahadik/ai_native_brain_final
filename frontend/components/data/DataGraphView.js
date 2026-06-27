'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import '@/components/GraphPage.css';
import { getGraph, getGraphMeta, getGraphNode } from '@/lib/dataApi';

// react-force-graph-2d touches window → load client-only
const ForceGraph2D = dynamic(() => import('react-force-graph-2d'), { ssr: false });

/* ─────────────────────────────────────────────────────────────────────────────
   DataGraphView — the validation graph embedded INSIDE the Data section. It is the
   GraphPage canvas (force graph + legend + node detail) WITHOUT its own filter rail
   or stats header: the Data section's rail drives it. The active table filters
   (integrations / entity types / node-type tab / search) flow in as props, so the
   "Graph" view shows the SAME scope the table is showing (adaptive — full graph
   when nothing is filtered, narrowed as filters apply).
   ──────────────────────────────────────────────────────────────────────────── */

const ENTITY_COLORS = {
  person: '#e8835a', customer: '#e0a740', company: '#bd7d4c',
  product: '#5b9bd5', feature: '#52b86e', service: '#23b0a0',
  version: '#9d7fd6', bug: '#e8593f', incident: '#cf3b32',
  metric: '#36bccf', event: '#7d6cf2', file: '#9aa0a8', commit: '#8fa850',
  topic: '#f5a623', umbrella: '#f6c46a',
};
const INTEGRATIONS = [
  'jira', 'linear', 'github', 'gitlab', 'zendesk', 'intercom', 'slack', 'teams', 'notion',
  'confluence', 'figma', 'gdrive', 'stripe', 'amplitude', 'mixpanel', 'posthog', 'datadog', 'sentry',
];
const INTEGRATION_COLORS = Object.fromEntries(
  INTEGRATIONS.map((slug, i) => [slug, `hsl(${Math.round((i * 137.508) % 360)} 47% 62%)`]),
);
const INTEGRATION_COLOR = '#8a8680';
function hashHue(s) { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
function signalColor(integration) {
  if (!integration) return INTEGRATION_COLOR;
  return INTEGRATION_COLORS[integration] || `hsl(${hashHue(integration)} 47% 62%)`;
}
function nodeColor(n) {
  if (n.node_type === 'entity') return ENTITY_COLORS[n.entity_type] || '#9aa0a6';
  if (n.node_type === 'topic' || n.node_type === 'umbrella') return ENTITY_COLORS[n.node_type];
  return signalColor(n.integration);
}
const THEME = {
  dark: {
    bg: '#0e1014', label: '#e7e9ed', dimNode: 'rgba(140,142,150,0.16)',
    edgeMentions: 'rgba(140,142,150,0.18)', edgeShared: 'rgba(111,147,238,0.22)',
    edgeRel: 'rgba(86,184,110,0.30)', edgeBase: 'rgba(140,142,150,0.15)',
    edgeFocus: 'rgba(111,147,238,0.95)', edgeFade: 'rgba(140,142,150,0.045)',
  },
  light: {
    bg: '#ffffff', label: '#212121', dimNode: 'rgba(120,120,130,0.18)',
    edgeMentions: 'rgba(120,120,130,0.26)', edgeShared: 'rgba(24,99,220,0.22)',
    edgeRel: 'rgba(29,138,78,0.42)', edgeBase: 'rgba(120,120,130,0.22)',
    edgeFocus: 'rgba(24,99,220,0.92)', edgeFade: 'rgba(120,120,130,0.10)',
  },
};
function edgeColor(e, t) {
  const et = e.edge_type || '';
  if (et === 'MENTIONS') return t.edgeMentions;
  if (et === 'SHARED_ENTITY') return t.edgeShared;
  if (et.startsWith('REL_')) return t.edgeRel;
  return t.edgeBase;
}
function fmt(n) { return n == null ? '…' : n.toLocaleString(); }
function cleanLabel(s) { return (s || '').replace(/\*\*/g, '').replace(/`/g, ''); }
function shortLabel(s, n = 30) {
  s = cleanLabel(s);
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const sp = cut.lastIndexOf(' ');
  return (sp > 12 ? cut.slice(0, sp) : cut).trimEnd() + '…';
}

export default function DataGraphView({ integrations = [], entityTypes = [], nodeTypes = [], search = '' }) {
  const [data, setData] = useState({ nodes: [], links: [] });
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [limit, setLimit] = useState(500);

  const fgRef = useRef(null);
  const wrapRef = useRef(null);
  const fittedRef = useRef(false);
  const [dims, setDims] = useState({ w: 800, h: 600 });

  // theme (reactive to the app-wide data-theme on <html>)
  const [themeName, setThemeName] = useState('dark');
  useEffect(() => {
    const read = () => setThemeName(document.documentElement.getAttribute('data-theme') || 'dark');
    read();
    const ob = new MutationObserver(read);
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => ob.disconnect();
  }, []);
  const t = THEME[themeName] || THEME.dark;

  // measure canvas
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) setDims((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const raf = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const g = await getGraph({ integrations, nodeTypes, entityTypes, search, limit });
    fittedRef.current = false;
    setData({
      nodes: (g.nodes || []).map((n) => ({ ...n })),
      links: (g.links || []).map((l) => ({ ...l })),
      truncated: g.truncated,
    });
    setLoading(false);
  }, [integrations, nodeTypes, entityTypes, search, limit]);

  useEffect(() => { const id = setTimeout(load, 250); return () => clearTimeout(id); }, [load]);

  const openNode = useCallback(async (node) => {
    setSelected(node);
    setDetail(null);
    const d = await getGraphNode(node.id);
    setDetail(d);
  }, []);

  // anti-overlap forces + reheat (same tuning as the standalone graph)
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg || !data.nodes.length) return;
    const charge = fg.d3Force && fg.d3Force('charge');
    if (charge) charge.strength(-95).distanceMax(560);
    const link = fg.d3Force && fg.d3Force('link');
    if (link) link.distance(42);
    import('d3-force-3d').then(({ forceCollide }) => {
      if (!fgRef.current) return;
      fgRef.current.d3Force('collide',
        forceCollide((n) => 4 * (1 + Math.sqrt(n.degree || 1)) * 0.55 + 2.5).iterations(2));
      fgRef.current.d3ReheatSimulation && fgRef.current.d3ReheatSimulation();
    }).catch(() => { fg.d3ReheatSimulation && fg.d3ReheatSimulation(); });
  }, [data]);

  useEffect(() => {
    if (loading || !data.nodes.length) return undefined;
    const id = setTimeout(() => { if (!fittedRef.current) fgRef.current?.zoomToFit(400, 70); }, 500);
    return () => clearTimeout(id);
  }, [data.nodes.length, loading]);

  const focusId = selected?.id || null;
  const neighbors = useMemo(() => {
    if (!focusId) return null;
    const s = new Set([focusId]);
    for (const l of data.links) {
      const a = typeof l.source === 'object' ? l.source.id : l.source;
      const b = typeof l.target === 'object' ? l.target.id : l.target;
      if (a === focusId) s.add(b);
      if (b === focusId) s.add(a);
    }
    return s;
  }, [focusId, data.links]);

  return (
    <div className="data-graph">
      <div className="graph-canvas data-graph-canvas" ref={wrapRef}>
        <div className="graph-canvas-bar">
          <div className="gcb-lead">
            <span className="gcb-eyebrow">{loading ? 'Loading' : 'Live view'}</span>
            <span className="gcb-count">
              {loading ? <span className="spin spin--sm gcb-spin" aria-hidden="true" /> : null}
              {loading ? (
                <span className="gcb-loading">Building graph…</span>
              ) : (
                <>
                  <b className="gcb-num">{data.nodes.length.toLocaleString()}</b>
                  <span className="gcb-unit">nodes</span>
                  <span className="gcb-sep" />
                  <b className="gcb-num">{data.links.length.toLocaleString()}</b>
                  <span className="gcb-unit">edges</span>
                </>
              )}
            </span>
            {data.truncated ? <span className="gcb-trunc">Top by connectivity</span> : null}
          </div>
          <div className="gcb-actions">
            <label className="data-graph-limit" title="Max nodes to render">
              <span>Max</span>
              <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
                <option value={250}>250</option>
                <option value={500}>500</option>
                <option value={1000}>1,000</option>
                <option value={3000}>3,000</option>
                <option value={100000}>All</option>
              </select>
            </label>
            <button onClick={() => fgRef.current?.zoomToFit(500, 60)} title="Fit to view">
              <svg className="ic"><use href="#i-target" /></svg>
              <span>Fit</span>
            </button>
          </div>
        </div>
        {dims.w > 0 && (
          <ForceGraph2D
            ref={fgRef}
            graphData={data}
            width={dims.w}
            height={dims.h}
            backgroundColor={t.bg}
            nodeRelSize={4}
            nodeVal={(n) => 1 + Math.sqrt(n.degree || 1)}
            nodeLabel={(n) => `${cleanLabel(n.label)}  ·  ${n.node_type === 'entity' ? n.entity_type : n.integration || 'signal'}`}
            nodeColor={(n) => {
              if (neighbors && !neighbors.has(n.id)) return t.dimNode;
              return nodeColor(n);
            }}
            linkColor={(l) => {
              if (neighbors) {
                const a = typeof l.source === 'object' ? l.source.id : l.source;
                const b = typeof l.target === 'object' ? l.target.id : l.target;
                if (neighbors.has(a) && neighbors.has(b)) return t.edgeFocus;
                return t.edgeFade;
              }
              return edgeColor(l, t);
            }}
            linkWidth={(l) => {
              if (neighbors) {
                const a = typeof l.source === 'object' ? l.source.id : l.source;
                const b = typeof l.target === 'object' ? l.target.id : l.target;
                return (neighbors.has(a) && neighbors.has(b)) ? 2 : 0.5;
              }
              return (l.edge_type && l.edge_type.startsWith('REL_')) ? 1.6 : 1.1;
            }}
            linkDirectionalParticles={0}
            onNodeHover={(n) => { if (wrapRef.current) wrapRef.current.style.cursor = n ? 'pointer' : 'default'; }}
            onNodeClick={openNode}
            onBackgroundClick={() => { setSelected(null); setDetail(null); }}
            cooldownTicks={200}
            onEngineStop={() => { fgRef.current?.zoomToFit(450, 70); fittedRef.current = true; }}
            nodeCanvasObjectMode={() => 'after'}
            nodeCanvasObject={(n, ctx, scale) => {
              const inFocus = neighbors && neighbors.has(n.id);
              if (neighbors) { if (!inFocus) return; }
              else if (scale < 3) return;
              const size = Math.max(3.5, 11 / scale);
              ctx.font = `${size}px ui-sans-serif, sans-serif`;
              ctx.fillStyle = t.label;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'top';
              const r = 1 + Math.sqrt(n.degree || 1);
              ctx.fillText(shortLabel(n.label, 30), n.x, n.y + r + 2 / scale);
            }}
          />
        )}
        {!loading && data.nodes.length === 0 && (
          <div className="data-graph-empty">
            <div className="data-graph-empty-title">Nothing to visualize</div>
            <p>No knowledge-graph nodes match the current filters. Clear a filter or run the AI Brain to build this workspace’s graph.</p>
          </div>
        )}
        {/* legend */}
        <div className="graph-legend">
          <div className="gl-head">
            <span className="eyebrow eyebrow--dot">Legend</span>
            <span className="gl-head-meta">color = type · size = degree</span>
          </div>
          <div className="gl-title">Topics</div>
          <div className="gl-items">
            <span className="gl-item"><span className="gl-dot" style={{ background: ENTITY_COLORS.umbrella }} />umbrella</span>
            <span className="gl-item"><span className="gl-dot" style={{ background: ENTITY_COLORS.topic }} />topic</span>
          </div>
          <div className="gl-title">Entities</div>
          <div className="gl-items">
            {Object.entries(ENTITY_COLORS).filter(([k]) => !['topic', 'umbrella'].includes(k)).map(([k, c]) => (
              <span key={k} className="gl-item"><span className="gl-dot" style={{ background: c }} />{k}</span>
            ))}
          </div>
          <div className="gl-title">Signals · by integration</div>
          <div className="gl-items gl-items--scroll">
            {INTEGRATIONS.map((slug) => (
              <span key={slug} className="gl-item"><span className="gl-dot" style={{ background: INTEGRATION_COLORS[slug] }} />{slug}</span>
            ))}
          </div>
        </div>
      </div>

      {selected && (
        <NodeDetail node={selected} detail={detail} onClose={() => { setSelected(null); setDetail(null); }} onOpen={openNode} />
      )}
    </div>
  );
}

// ── source payload renderer (per-integration friendly summary + raw) ─────────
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
function toScalar(v) {
  if (v == null) return null;
  if (typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const flat = v.map((x) => (x && typeof x === 'object' ? x.name || x.title || x.text || x.displayName : x)).filter((x) => x != null && x !== '');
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
    if (v != null && String(v).length && !seen.has(k)) { seen.add(k); rows.push([k, v]); }
  };
  for (const k of SUMMARY_KEYS[integ] || []) add(k, p[k] !== undefined ? p[k] : fields ? fields[k] : undefined);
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
    <aside className="node-detail">
      <div className="nd-head">
        <div className="nd-head-top">
          <span className="eyebrow">Node detail</span>
          <button className="nd-close" onClick={onClose} aria-label="Close panel"><svg className="ic"><use href="#i-x" /></svg></button>
        </div>
        <div className="nd-type" style={{ color: nodeColor(node) }}>
          {isEntity ? node.entity_type : (node.integration || 'signal')} · {node.node_type}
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
          {!isEntity && src?.normalized_text && (
            <div className="nd-section">
              <div className="nd-section-title">Signal text</div>
              <div className="nd-text">{src.normalized_text}</div>
            </div>
          )}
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
