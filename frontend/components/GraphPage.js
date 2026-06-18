'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import './GraphPage.css';
import { getGraph, getGraphMeta, getGraphNode } from '@/lib/graphApi';

// react-force-graph-2d touches window → load client-only
const ForceGraph2D = dynamic(() => import('react-force-graph-2d'), { ssr: false });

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
function nodeColor(n) {
  if (n.node_type === 'entity') return ENTITY_COLORS[n.entity_type] || '#9aa0a6';
  if (n.node_type === 'topic' || n.node_type === 'umbrella') return ENTITY_COLORS[n.node_type];
  return signalColor(n.integration);
}
// Per-theme canvas palette. The React DOM uses CSS vars, but the <canvas> can't —
// so we resolve concrete colors here from the active theme.
// Canvas palette resolved to concrete values (the <canvas> can't read CSS vars). bg matches
// --canvas so the graph blends into the page; edges stay quiet neutral with the single blue
// accent reserved for the cross-integration backbone + the focused neighborhood.
// Canvas chrome colors. The focus/shared-entity (cross-integration backbone) edges
// are SIGNAL chrome, not categorical data — so they carry the single editorial accent
// (Cohere action-blue var(--accent) #1863dc) per theme, matching the active/focused
// convention used across the app. Categorical edge meaning (REL_ = green) stays semantic.
// bg/label match the Cohere canvas (near-black #0e1014 dark / stark white #ffffff light)
// + ink so the graph blends into the page; edges stay quiet neutral grey.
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
  const [data, setData] = useState({ nodes: [], links: [] });
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);     // node detail + focus highlight
  const [detail, setDetail] = useState(null);

  // filters
  const [fInteg, setFInteg] = useState([]);
  const [fNodeTypes, setFNodeTypes] = useState([]);
  const [fEntityTypes, setFEntityTypes] = useState([]);
  const [fEdgeTypes, setFEdgeTypes] = useState([]);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(350);

  const fgRef = useRef(null);
  const wrapRef = useRef(null);
  const fittedRef = useRef(false);   // auto-fit ONCE per data load — never steal the user's zoom after
  const [dims, setDims] = useState({ w: 800, h: 600 });

  // ── theme (reactive to the app-wide data-theme on <html>) ──
  const [themeName, setThemeName] = useState('dark');
  useEffect(() => {
    const read = () => setThemeName(document.documentElement.getAttribute('data-theme') || 'dark');
    read();
    const ob = new MutationObserver(read);
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => ob.disconnect();
  }, []);
  const t = THEME[themeName] || THEME.dark;
  const toggleTheme = () => {
    const next = themeName === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch { /* ignore */ }
    setThemeName(next);
  };

  useEffect(() => { getGraphMeta().then(setMeta); }, []);

  // measure canvas
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      // ignore degenerate mid-layout measurements (the initial stale-width race)
      if (w > 0 && h > 0) {
        setDims((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    measure();
    // re-measure after first paint settles, and whenever the container resizes
    const raf = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const g = await getGraph({
      integrations: fInteg, nodeTypes: fNodeTypes, entityTypes: fEntityTypes,
      edgeTypes: fEdgeTypes, search, limit,
    });
    // react-force-graph mutates nodes; give it fresh objects
    fittedRef.current = false;   // new data → allow exactly one auto-fit
    setData({
      nodes: (g.nodes || []).map((n) => ({ ...n })),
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

  // ANTI-OVERLAP + spread. The dense ball isn't just close spacing — nodes physically
  // STACK on top of each other because d3 has no size/collision by default. Fix:
  //  • forceCollide — gives every node a real radius (its visual size + padding) so two
  //    nodes can't occupy the same spot → the overlap clears, the cluster "breathes".
  //  • stronger charge + longer links → more open overall (zoom out to see it whole).
  //  • distanceMax caps repulsion range so the satellite clusters keep their positions.
  // The library re-creates forces on every graphData change, so re-apply + reheat here.
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg || !data.nodes.length) return;
    const charge = fg.d3Force && fg.d3Force('charge');
    if (charge) charge.strength(-95).distanceMax(560);
    const link = fg.d3Force && fg.d3Force('link');
    if (link) link.distance(42);
    // collision radius ≈ the node's drawn radius (nodeRelSize 4 × nodeVal) + breathing room
    import('d3-force-3d').then(({ forceCollide }) => {
      if (!fgRef.current) return;
      fgRef.current.d3Force('collide',
        forceCollide((n) => 4 * (1 + Math.sqrt(n.degree || 1)) * 0.55 + 2.5).iterations(2));
      fgRef.current.d3ReheatSimulation && fgRef.current.d3ReheatSimulation();
    }).catch(() => { fg.d3ReheatSimulation && fg.d3ReheatSimulation(); });
  }, [data]);

  // Fit the view after a fresh data load. An interim fit at 500ms keeps the UI
  // responsive; the AUTHORITATIVE fit happens at onEngineStop once the (now slower,
  // more spread-out) simulation settles — and only that one locks `fittedRef`, so the
  // ResizeObserver / mid-sim ticks can't snap the user's zoom back later.
  useEffect(() => {
    if (loading || !data.nodes.length) return undefined;
    const id = setTimeout(() => {
      if (!fittedRef.current) fgRef.current?.zoomToFit(400, 70);   // interim, does NOT lock
    }, 500);
    return () => clearTimeout(id);
  }, [data.nodes.length, loading]);

  // neighbor highlight set — driven by the CLICKED (selected) node, not hover.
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
      <div className="graph-canvas" ref={wrapRef}>
        {/* near-black Cohere toolbar band — display-face count + live status + actions */}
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
            <button onClick={toggleTheme} title="Toggle theme">
              <svg className="ic"><use href={themeName === 'dark' ? '#i-sun' : '#i-moon'} /></svg>
              <span>{themeName === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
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
              // Labels only when zoomed IN (scale ≥ 3) → clean when zoomed out to the
              // full-graph view. When a node is selected (focus), label ONLY its
              // highlighted neighborhood, readable at any zoom; hide all the rest.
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
        {/* legend — three classes: topics, entity types, integrations (signals) */}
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
          {/* full clean signal text — so you can actually READ the record */}
          {!isEntity && src?.normalized_text && (
            <div className="nd-section">
              <div className="nd-section-title">Signal text</div>
              <div className="nd-text">{src.normalized_text}</div>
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
