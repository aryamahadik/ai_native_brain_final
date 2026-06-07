'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import './GraphPage.css';
import { getGraph, getGraphMeta, getGraphNode } from '@/lib/graphApi';

// react-force-graph-2d touches window → load client-only.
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

// ── layout / spacing ─────────────────────────────────────────────────────────
// Goal: a wide, EVENLY-SPREAD field (like a star map), not a dense hairball — even though
// this graph is edge-heavy (~25k edges). The mechanism is COLLIDE-DOMINATED spacing:
//   • forceCollide gives every node a fixed personal-space radius → nodes pack EVENLY with a
//     guaranteed gap between them (this is the spread + the "margin", not a few nodes flung far).
//   • GENTLE, LOCAL repulsion → nudges clusters apart without exploding the field to infinity.
//   • short, moderate links → connected nodes stay near; collide supplies the gap.
// The whole field scales ~√N; you zoom out to see it all. Nodes are small & near-uniform.
const NODE_REL_SIZE = 3;            // small dots
const CHARGE_STRENGTH = -90;        // GENTLE repulsion — collide does the spacing, charge just separates
const CHARGE_DISTANCE_MAX = 360;    // LOCAL reach → even fill (no nodes flung to infinity → no tiny smudge)
const LINK_DISTANCE = 60;           // short edges; connected nodes sit close, collide keeps them apart
const LINK_STRENGTH = 0.22;         // loose pull → the field can spread wide without clumping
const NODE_GAP = 34;                // forceCollide padding = a BIG guaranteed gap around EVERY node (max spread)
const MIN_SPREAD_ZOOM = 0.42;       // initial framing never zooms out past this → nodes stay SEPARATED on
                                    // screen (the graph overflows; pan/wheel to roam) instead of collapsing
                                    // a dense graph into a fit-to-everything haze.
const LIVE_SETTLE_MAX = 1100;       // ≤ this many nodes lays out LIVE (instant, so filters feel responsive);
                                    // only bigger graphs hide behind the spinner while they settle.
// gentle degree scaling → mostly-uniform small nodes (only big hubs read a touch larger).
const nodeVal = (n) => 1 + Math.sqrt(n.degree || 1) * 0.5;
const nodeRadiusPx = (n) => Math.sqrt(Math.max(0, nodeVal(n))) * NODE_REL_SIZE;

function nodeColor(n) {
  if (n.node_type === 'entity') return ENTITY_COLORS[n.entity_type] || '#9aa0a6';
  if (n.node_type === 'topic' || n.node_type === 'umbrella') return ENTITY_COLORS[n.node_type];
  return signalColor(n.integration);
}
// Per-theme canvas palette. The React DOM uses CSS vars, but the <canvas> can't —
// so we resolve concrete colors here from the active theme.
// Canvas palette resolved to concrete values (the <canvas> can't read CSS vars). bg matches
// --canvas so the graph blends into the page. EDGES ARE A SINGLE QUIET NEUTRAL — color
// encodes NODES (entity type / integration), never edges (matches the airy reference look).
// The only non-neutral edges are the focused neighborhood when a node is clicked.
const THEME = {
  dark: {
    bg: '#161617', label: '#f5f5f7', dimNode: 'rgba(152,152,157,0.16)',
    edgeBase: 'rgba(180,180,186,0.07)',
    edgeFocus: 'rgba(41,151,255,0.92)', edgeFade: 'rgba(152,152,157,0.035)',
  },
  light: {
    bg: '#ffffff', label: '#1d1d1f', dimNode: 'rgba(110,110,115,0.18)',
    edgeBase: 'rgba(120,122,130,0.14)',
    edgeFocus: 'rgba(0,113,227,0.92)', edgeFade: 'rgba(150,150,155,0.08)',
  },
};
// Every edge is the same neutral hairline (the focused neighborhood is recolored inline).
function edgeColor(_e, t) { return t.edgeBase; }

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
  const [laidOut, setLaidOut] = useState(false);      // false while the layout settles HIDDEN → no visible animation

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
    const nodes = (g.nodes || []).map((n) => ({ ...n }));
    const links = (g.links || []).map((l) => ({ ...l }));
    fittedRef.current = false;   // new data → allow exactly one auto-fit
    // Small graphs settle in a blink, so let them lay out LIVE — a filter change then updates the
    // view instantly (responsive). Only the big, slow-to-animate graph hides behind the spinner.
    setLaidOut(nodes.length <= LIVE_SETTLE_MAX);
    setData({ nodes, links, truncated: g.truncated });
    setLoading(false);
  }, [fInteg, fNodeTypes, fEntityTypes, fEdgeTypes, search, limit]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const openNode = useCallback(async (node) => {
    setSelected(node);
    setDetail(null);
    const d = await getGraphNode(node.id);
    setDetail(d);
  }, []);

  // Frame the WHOLE spread graph in view, INSTANTLY (no zoom animation). It fits a near-full
  // bbox (drops only the most extreme ~1% fliers so a single stray node can't shrink everything
  // to a dot) and centers on it. The graph is large by design — you zoom out to see it all and
  // pan/wheel to roam. Default ms=0 keeps it animation-free.
  const frameView = useCallback((ms = 0) => {
    const fg = fgRef.current;
    if (!fg) return;
    const ns = (data.nodes || []).filter((n) => Number.isFinite(n.x) && Number.isFinite(n.y));
    if (ns.length < 8) { fg.zoomToFit?.(ms, 60); return; }
    const xs = ns.map((n) => n.x).sort((a, b) => a - b);
    const ys = ns.map((n) => n.y).sort((a, b) => a - b);
    const q = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(p * (arr.length - 1))))];
    const x0 = q(xs, 0.01), x1 = q(xs, 0.99), y0 = q(ys, 0.01), y1 = q(ys, 0.99);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
    const pad = 70;
    const fit = Math.min((dims.w - pad) / w, (dims.h - pad) / h);
    // Never zoom out past MIN_SPREAD_ZOOM: fitting a dense graph to the whole viewport scales
    // the spread away into a haze. Keeping a floor leaves nodes visibly separated and lets the
    // graph overflow (pan/wheel to roam). Small graphs (fit > floor) still just fit.
    const z = Math.min(2, Math.max(fit, MIN_SPREAD_ZOOM));
    fg.centerAt(cx, cy, ms);
    fg.zoom(z, ms);
  }, [data.nodes, dims.w, dims.h]);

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
    if (charge) charge.strength(CHARGE_STRENGTH).distanceMax(CHARGE_DISTANCE_MAX);
    const link = fg.d3Force && fg.d3Force('link');
    if (link) link.distance(LINK_DISTANCE).strength(LINK_STRENGTH);
    // collision radius = the node's drawn radius + a generous MARGIN → every node keeps a
    // clear gap around it, so the field spreads evenly instead of stacking into a ball.
    import('d3-force-3d').then(({ forceCollide }) => {
      if (!fgRef.current) return;
      fgRef.current.d3Force('collide',
        forceCollide((n) => nodeRadiusPx(n) + NODE_GAP).iterations(2));
      fgRef.current.d3ReheatSimulation && fgRef.current.d3ReheatSimulation();
    }).catch(() => { fg.d3ReheatSimulation && fg.d3ReheatSimulation(); });
  }, [data]);

  // Safety net: the layout settles HIDDEN and is revealed on engine-stop (below). If that
  // signal is ever missed, reveal + fit anyway after a few seconds so the canvas can't get
  // stuck behind the spinner.
  useEffect(() => {
    if (loading || laidOut || !data.nodes.length) return undefined;
    const id = setTimeout(() => {
      if (!fittedRef.current) { frameView(0); fittedRef.current = true; setLaidOut(true); }
    }, 12000);
    return () => clearTimeout(id);
  }, [loading, laidOut, data.nodes.length, frameView]);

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
          <h2>Knowledge Graph</h2>
          <p>Explore your company brain — every node, edge & source.</p>
        </div>

        <div className="gf-stats">
          <div><span className="gf-stat-v">{fmt(meta?.totals?.nodes)}</span><span className="gf-stat-l">nodes</span></div>
          <div><span className="gf-stat-v">{fmt(meta?.totals?.edges)}</span><span className="gf-stat-l">edges</span></div>
          <div><span className="gf-stat-v">{fmt(meta?.totals?.facts)}</span><span className="gf-stat-l">facts</span></div>
        </div>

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
        <div className="graph-canvas-bar">
          <span className="gcb-count">
            {loading ? <span className="spin spin--sm gcb-spin" aria-hidden="true" /> : null}
            {loading ? 'Loading' : `${data.nodes.length} nodes · ${data.links.length} edges`}{data.truncated ? ' · top by connectivity' : ''}
          </span>
          <div className="gcb-actions">
            <button onClick={toggleTheme} title="Toggle theme">
              <svg className="ic"><use href={themeName === 'dark' ? '#i-sun' : '#i-moon'} /></svg>
              {themeName === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button onClick={() => fgRef.current?.zoomToFit(500, 60)} title="Fit whole graph in view">
              <svg className="ic"><use href="#i-target" /></svg>
              Fit
            </button>
          </div>
        </div>
        {dims.w > 0 && (
          <div className="graph-stage" style={{ opacity: laidOut ? 1 : 0 }}>
          <ForceGraph2D
            ref={fgRef}
            graphData={data}
            width={dims.w}
            height={dims.h}
            backgroundColor={t.bg}
            nodeRelSize={NODE_REL_SIZE}
            nodeVal={nodeVal}
            enableNodeDrag={false}
            d3VelocityDecay={0.5}
            d3AlphaDecay={0.038}
            warmupTicks={30}
            linkVisibility={() => laidOut}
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
                return (neighbors.has(a) && neighbors.has(b)) ? 1.6 : 0.4;
              }
              return 0.5;   // thin, uniform neutral hairline
            }}
            linkDirectionalParticles={0}
            onNodeHover={(n) => { if (wrapRef.current) wrapRef.current.style.cursor = n ? 'pointer' : 'default'; }}
            onNodeClick={openNode}
            onBackgroundClick={() => { setSelected(null); setDetail(null); }}
            cooldownTicks={Math.min(240, Math.max(70, Math.round(data.nodes.length / 14)))}
            onEngineStop={() => {
              if (fittedRef.current) return;   // settle is done → fit the whole graph instantly + reveal
              frameView(0);
              fittedRef.current = true;
              setLaidOut(true);
            }}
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
              const r = nodeRadiusPx(n);
              ctx.fillText(shortLabel(n.label, 30), n.x, n.y + r + 2 / scale);
            }}
          />
          </div>
        )}
        {dims.w > 0 && !loading && !laidOut && (
          <div className="graph-laying-out">
            <span className="spin spin--sm" aria-hidden="true" />
            Spreading {data.nodes.length.toLocaleString()} nodes…
          </div>
        )}
        {/* legend — three classes: topics, entity types, integrations (signals) */}
        <div className="graph-legend">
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
        <div>
          <div className="nd-type" style={{ color: nodeColor(node) }}>
            {isEntity ? node.entity_type : (node.integration || 'signal')} · {node.node_type}
          </div>
          <div className="nd-title">{cleanLabel(node.label)}</div>
        </div>
        <button className="nd-close" onClick={onClose} aria-label="Close panel"><svg className="ic"><use href="#i-x" /></svg></button>
      </div>

      <div className="nd-meta">
        <span>{node.degree} connections</span>
        {node.source_count != null && <span>· seen {node.source_count}×</span>}
        {node.stream && <span>· {node.stream}</span>}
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
