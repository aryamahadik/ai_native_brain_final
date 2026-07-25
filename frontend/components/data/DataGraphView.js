'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import ForceGraph2D from '@/lib/forceGraphDynamic';
import { getGraph, getGraphNode } from '@/lib/dataApi';
import { getKgTheme, edgeColor, displayLabel, ENTITY_COLORS, nodeRingColor } from '@/lib/kgGraphPalette';
import { preloadLogo } from '@/lib/kgGraphLogos';
import { drawKgNode, kgNodeRadius, shouldDrawKgLabel, resetLabelFrame } from '@/lib/kgGraphDraw';
import { kgGraphLayout } from '@/lib/kgGraphLayout';
import { EXIT_MS, reducedMotion } from '@/lib/motion';
import { glyphSlugFor, glyphUrl, preloadGlyph, glyphTint, TYPE_GLYPH, SIGNAL_GLYPH } from '@/lib/kgGraphIcons';
import DataBrandLogo from './DataBrandLogo';
import { Icon, useAtmos } from '@/components/atmos-ui';
import NodeDetailBody from './NodeDetailBody';
import { detailKind } from '@/lib/kgNode';
import './DataGraphView.css';

// react-force-graph-2d touches window → loaded via forceGraphDynamic (client-only)

/* ─────────────────────────────────────────────────────────────────────────────
   DataGraphView — the validation graph embedded INSIDE the Data section. It is the
   GraphPage canvas (force graph + legend + node detail) WITHOUT its own filter rail
   or stats header: the Data section's rail drives it. The active table filters
   (integrations / entity types / node-type tab / search) flow in as props, so the
   "Graph" view shows the SAME scope the table is showing (adaptive — full graph
   when nothing is filtered, narrowed as filters apply).
   ──────────────────────────────────────────────────────────────────────────── */

function cleanLabel(s) { return (s || '').replace(/\*\*/g, '').replace(/`/g, ''); }

// small inline glyph (same Iconify source the canvas draws — the legend mirrors the graph exactly)
function GlyphImg({ slug, color, size = 13 }) {
  if (!slug) return null;
  return (
    <img
      className="gl-glyph"
      width={size}
      height={size}
      alt=""
      loading="lazy"
      src={glyphUrl(slug, color, 64)}
    />
  );
}

/** A node's canonical mark: integration brand logo, else its tinted type glyph. */
function NodeMark({ node, size = 16, isLight = false }) {
  // A web-scraped signal is branded by the site it came from, not the generic
  // `web_scrape` integration. Keep source_url as a fallback for older KG rows.
  const brandKey = node?.source_domain || node?.source_url || node?.integration;
  if (brandKey) return <DataBrandLogo slug={brandKey} name={brandKey} size={size} />;
  const ring = nodeRingColor(node);
  return (
    <span className="nd-mark" style={{ width: size, height: size, background: `${ring}1f` }}>
      <GlyphImg slug={glyphSlugFor(node)} color={glyphTint(ring, isLight)} size={Math.round(size * 0.74)} />
    </span>
  );
}

// node-type chips shown in the collapsed legend bar
const NODE_CHIPS = [
  // Umbrella was missing: the graph paints umbrella nodes (they have their own colour) but the
  // legend never named them, so the widest grouping in the graph read as an unexplained blob.
  { key: 'umbrella', label: 'Umbrella', color: ENTITY_COLORS.umbrella, slug: TYPE_GLYPH.umbrella || TYPE_GLYPH.topic },
  { key: 'topic', label: 'Topic', color: ENTITY_COLORS.topic, slug: TYPE_GLYPH.topic },
  { key: 'entity', label: 'Entity', color: ENTITY_COLORS.feature, slug: TYPE_GLYPH.feature },
  { key: 'signal', label: 'Signal', color: '#1863dc', slug: SIGNAL_GLYPH },
];
// every entity TYPE, each with its creative glyph — the expandable "Types" key
const ENTITY_LEGEND = [
  'feature', 'bug', 'incident', 'version', 'service', 'product',
  'metric', 'event', 'person', 'customer', 'company', 'file', 'commit',
].map((t) => ({ key: t, color: ENTITY_COLORS[t] || '#9aa0a6', slug: TYPE_GLYPH[t] }));

function KgCompactLegend({ integrations = [], themeName = 'dark', className = '' }) {
  const [open, setOpen] = useState(null);   // 'types' | 'sources' | null
  const slugs = useMemo(() => [...new Set(integrations.filter(Boolean))].sort(), [integrations]);
  const toggle = (k) => setOpen((v) => (v === k ? null : k));
  const light = themeName === 'light';

  return (
    <div className={`graph-legend graph-legend--compact ${className}`.trim()}>
      <div className="gl-compact-main">
        {NODE_CHIPS.map((t) => (
          <span key={t.key} className="gl-compact-chip">
            <GlyphImg slug={t.slug} color={glyphTint(t.color, light)} size={13} />
            {t.label}
          </span>
        ))}
        <button
          type="button"
          className={`gl-compact-toggle${open === 'types' ? ' gl-compact-toggle--on' : ''}`}
          onClick={() => toggle('types')}
          aria-expanded={open === 'types'}
        >
          {open === 'types' ? 'Hide types' : 'Types'}
        </button>
        {slugs.length > 0 && (
          <button
            type="button"
            className={`gl-compact-toggle${open === 'sources' ? ' gl-compact-toggle--on' : ''}`}
            onClick={() => toggle('sources')}
            aria-expanded={open === 'sources'}
          >
            {open === 'sources' ? 'Hide sources' : `${slugs.length} sources`}
          </button>
        )}
      </div>
      {open === 'types' && (
        <div className="gl-compact-types">
          {ENTITY_LEGEND.map((e) => (
            <span key={e.key} className="gl-compact-type">
              <span className="gl-type-mark" style={{ background: `${e.color}1f`, borderColor: `${e.color}55` }}>
                <GlyphImg slug={e.slug} color={glyphTint(e.color, light)} size={12} />
              </span>
              {e.key}
            </span>
          ))}
        </div>
      )}
      {open === 'sources' && slugs.length > 0 && (
        <div className="gl-compact-sources">
          {slugs.map((slug) => (
            <span key={slug} className="gl-compact-src">
              <DataBrandLogo slug={slug} name={slug} size={13} />
              {slug}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function DataGraphView({
  integrations = [],
  entityTypes = [],
  nodeTypes = [],
  search = '',
  nodeIds = [],
  corpusTotal = 0,
  graphLimit = null,
  toolbarSourceTotal = 0,
  toolbarSearchValue = '',
  onToolbarSearchChange,
  onToolbarClearSearch,
  selectedId = null,
  onNodeSelect,
  onBackgroundClick,
  onStats,
  embedDetail = true,
}) {
  const [data, setData] = useState({ nodes: [], links: [], truncated: false });
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  // The detail sheet slides in from the right edge, so it must slide back out to it rather than
  // blink away. Hold it mounted + flagged for one beat (flag → animate → unmount).
  const [detailLeaving, setDetailLeaving] = useState(false);
  const detailTimer = useRef(null);
  useEffect(() => () => clearTimeout(detailTimer.current), []);
  // Any NEW selection cancels a leave in flight — otherwise the pending timer would wipe the node
  // the user just opened, ~200ms after they opened it.
  const cancelDetailLeave = useCallback(() => {
    clearTimeout(detailTimer.current);
    setDetailLeaving(false);
  }, []);
  const closeDetail = useCallback(() => {
    if (reducedMotion()) { setSelected(null); setDetail(null); return; }
    setDetailLeaving(true);
    clearTimeout(detailTimer.current);
    detailTimer.current = setTimeout(() => {
      setDetailLeaving(false); setSelected(null); setDetail(null);
    }, EXIT_MS);
  }, []);
  const [fallbackLimit, setFallbackLimit] = useState(() => corpusTotal > 0 ? corpusTotal : 2000);
  const controlledLimit = Number.isFinite(graphLimit) && graphLimit > 0;
  const limit = controlledLimit ? graphLimit : fallbackLimit;

  useEffect(() => {
    if (corpusTotal > 0 && !controlledLimit) setFallbackLimit((prev) => (prev <= 2000 ? corpusTotal : prev));
  }, [corpusTotal, controlledLimit]);

  const fgRef = useRef(null);
  const wrapRef = useRef(null);
  const fittedRef = useRef(false);
  const logoRefreshFrameRef = useRef(null);
  const graphCountsRef = useRef({ nodes: 0, links: 0 });
  const onStatsRef = useRef(onStats);
  onStatsRef.current = onStats;
  const [dims, setDims] = useState({ w: 800, h: 600 });

  // Website favicons load after the first canvas paint. Batch their completions into
  // one animation-frame refresh so every scraped node swaps from its letter fallback
  // to the real source-site mark without restarting the graph simulation.
  const requestLogoRefresh = useCallback(() => {
    if (logoRefreshFrameRef.current !== null) return;
    logoRefreshFrameRef.current = requestAnimationFrame(() => {
      logoRefreshFrameRef.current = null;
      fgRef.current?.refresh?.();
    });
  }, []);
  useEffect(() => () => {
    if (logoRefreshFrameRef.current !== null) cancelAnimationFrame(logoRefreshFrameRef.current);
  }, []);

  // The whole app renders inside a CSS `zoom` on .app (app.css: .app{ zoom:var(--zoom) },
  // value 1.0–1.25 by viewport width, page.js sets it from this same useAtmos().zoom).
  // react-force-graph maps a click via canvas.getBoundingClientRect() (which IS scaled by the
  // ancestor zoom) but samples its hit-buffer in the UN-zoomed logical px we feed as width/height
  // → clicks land Z× off-origin and open a neighbouring node. We counter-zoom an inner wrapper by
  // 1/Z so the canvas's NET zoom is 1 (rect == logical px again), and feed width/height × Z so it
  // still fills the slot. On ≤1200px screens Z==1 → this is a no-op (byte-identical to before).
  const { zoom = 1 } = useAtmos() || {};   // fallback so 1/zoom + dims*zoom can never be NaN

  // theme (reactive to the app-wide data-theme on <html>)
  const [themeName, setThemeName] = useState('dark');
  useEffect(() => {
    const read = () => setThemeName(document.documentElement.getAttribute('data-theme') || 'dark');
    read();
    const ob = new MutationObserver(read);
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => ob.disconnect();
  }, []);
  const t = getKgTheme(themeName);

  const focusId = selectedId || selected?.id || null;
  const layout = useMemo(() => kgGraphLayout(data.nodes, data.links), [data.nodes, data.links]);
  // VIEWPORT CULLING (the other half of the smoothness fix). force-graph does NOT cull: its
  // `visibleNodes` is only the `nodeVisibility` PROP filter, so every node and link is painted every
  // frame regardless of the camera — zoom in on this graph and it still draws ~4.8k nodes + ~17k links
  // to show you ~50. We recompute the camera's graph-space rect once per frame (cheap) in
  // onRenderFramePre — which force-graph calls BEFORE the link/node passes, so the rect is always
  // current — and let nodeVisibility/linkVisibility do an O(1) bounds test per item.
  const viewRef = useRef(null);
  const inView = useCallback((x, y) => {
    const v = viewRef.current;
    if (!v || x == null || y == null) return true;   // pre-first-frame → draw (never hide by accident)
    return x >= v.x0 && x <= v.x1 && y >= v.y0 && y <= v.y1;
  }, []);
  // The canvas now owns the whole pane — the old 54px toolbar band is gone and the
  // chrome that replaced it floats over the graph, so nothing is reserved off the top.
  const canvasHeight = Math.max(1, dims.h);

  const fitGraph = useCallback((duration = 260) => {
    const fg = fgRef.current;
    if (!fg || !data.nodes.length) return;
    const pad = Math.max(48, Math.min(88, Math.round(Math.min(dims.w, canvasHeight) * 0.065)));
    fg.zoomToFit(duration, pad);
  }, [data.nodes.length, dims.w, canvasHeight]);
  // Held in a ref so the pre-layout effect can fit AFTER solving without taking fitGraph as a dependency
  // — fitGraph changes on every resize, and depending on it would restart the whole layout solve.
  const fitGraphRef = useRef(fitGraph);
  fitGraphRef.current = fitGraph;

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

  const fetchKey = useMemo(() => JSON.stringify({
    integrations,
    nodeTypes,
    entityTypes,
    search,
    nodeIds: nodeIds.length ? nodeIds : [],
    limit,
  }), [integrations, nodeTypes, entityTypes, search, nodeIds, limit]);

  useEffect(() => {
    let cancelled = false;
    const id = setTimeout(async () => {
      const hadNodes = graphCountsRef.current.nodes > 0;
      if (!hadNodes) setLoading(true);
      fittedRef.current = false;
      try {
        const g = await getGraph({
          integrations,
          nodeTypes,
          entityTypes,
          search,
          nodeIds: nodeIds.length ? nodeIds : [],
          limit,
        });
        if (cancelled) return;
        // sort by degree DESC so the canvas draws HUBS first → their labels claim space first in the
        // per-frame collision grid (kgGraphDraw), keeping the most important labels when zoomed in.
        const nodes = (g.nodes || []).map((n) => ({ ...n }))
          .sort((a, b) => (b.degree || b.source_count || 0) - (a.degree || a.source_count || 0));
        const links = (g.links || []).map((l) => ({ ...l }));
        setData({ nodes, links, truncated: g.truncated });
        onStatsRef.current?.({ nodes: nodes.length, links: links.length, truncated: g.truncated });
        const light = document.documentElement.getAttribute('data-theme') === 'light';
        for (const n of nodes) {
          // Each web-scraped record carries its actual website in source_domain;
          // loading `web_scrape` here previously made every one fall back to a letter.
          const brandKey = n.source_domain || n.source_url || n.integration;
          if (brandKey) preloadLogo(brandKey, brandKey, requestLogoRefresh);
          else preloadGlyph(glyphSlugFor(n), glyphTint(nodeRingColor(n), light));   // entity / topic glyphs
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(id); };
  }, [fetchKey, requestLogoRefresh]);

  const openNode = useCallback(async (node) => {
    if (onNodeSelect) {
      onNodeSelect(node.id);
      return;
    }
    cancelDetailLeave();
    setSelected(node);
    setDetail(null);
    const d = await getGraphNode(node.id);
    setDetail(d);
  }, [onNodeSelect, cancelDetailLeave]);

  // ── PRE-COMPUTED LAYOUT: solve it OURSELVES, then render it ONCE, fully settled ────────────────
  // The graph used to settle ON SCREEN — react-force-graph ticked its own simulation and painted every
  // step, so you watched thousands of nodes wobble into place while the laptop struggled. The obvious
  // alternative, ForceGraph's own `warmupTicks`, is NOT usable here: it is a SYNCHRONOUS blocking loop
  // (`for (i < warmupTicks) forceLayout.tick()`), so it freezes the whole tab — React can't even paint a
  // loader during it — which is worse lag than the animation it removes.
  //
  // So we run the simulation here, in CHUNKS that yield to the event loop between them. That buys the
  // two things ForceGraph can't give at once: the main thread stays responsive (the loader below paints
  // and shows real progress), and the layout is FINISHED before the canvas ever draws. We then PIN every
  // node (fx/fy) and hand ForceGraph `warmupTicks=0 / cooldownTicks=0`, so its engine stops immediately
  // and never moves anything: the graph simply APPEARS, done. Zero settle animation, by construction.
  // Combined with enableNodeDrag={false}, physics now runs exactly ONCE per data change and never again —
  // every later frame is pure paint (which viewport culling + LOD already made cheap).
  // Progress is written STRAIGHT TO THE DOM, not through React state. This matters more than it looks:
  // a setState per tick re-renders DataGraphView, and this component hands ForceGraph inline lambdas
  // (nodeCanvasObject, linkColor, linkWidth…) that are NEW references every render — react-kapsule diffs
  // props by identity, so it re-applies them and REPAINTS THE CANVAS. A 60-tick solve with a progress
  // setState therefore triggered ~60 full repaints of ~4.8k nodes + ~17k links *while solving*, which is
  // what made "loading" take far longer than the ~2s of actual physics. (visibility:hidden does NOT save
  // you — the canvas draw calls still execute; only compositing is skipped.) Now the solve causes ZERO
  // re-renders: one at the start (show loader) and one at the end (reveal graph).
  const progressRef = useRef(null);
  // THE FLASH FIX. The stage is revealed ONLY when the data currently in state has been fully solved AND
  // fitted — expressed as a DERIVED value off a "which data object did we solve" marker, not as a boolean
  // flipped inside the solve effect. That distinction is the whole bug: a boolean set to false in a
  // useEffect turns false only AFTER the commit that introduced the new `data` has already PAINTED, so
  // there was exactly one visible frame of the raw, un-pinned graph — ForceGraph's own spiral-init
  // positions, fit by its onEngineStop into a roundish "organized-looking" blob — before the effect hid
  // the stage to solve. That reveal → hide → (solve) → reveal is precisely the "organized graph for
  // milliseconds then it disappears" glitch. Because `solvedData` still points at the PREVIOUS data object
  // the instant new `data` lands, `layoutReady` computes false in the very SAME render that sets the new
  // data — the stage never paints an unsolved frame. It flips true only when the solve calls
  // setSolvedData(data), AFTER fitting (see below). Empty data reveals immediately (nothing to solve).
  const [solvedData, setSolvedData] = useState(null);
  const layoutReady = !data.nodes.length || solvedData === data;
  useEffect(() => {
    if (!data.nodes.length) return undefined;   // layoutReady (derived) is already true for empty data
    let cancelled = false;
    fittedRef.current = false;
    (async () => {
      let d3;
      try { d3 = await import('d3-force-3d'); } catch { setSolvedData(data); return; }   // degrade: reveal unsolved
      if (cancelled) return;
      // Solve on lightweight COPIES so we never mutate `data`'s own link objects — d3's forceLink
      // rewrites source/target from id → node reference, and ForceGraph re-ingests the same array.
      const simNodes = data.nodes.map((n) => ({ id: n.id, degree: n.degree, source_count: n.source_count }));
      const simLinks = data.links.map((l) => ({
        source: typeof l.source === 'object' ? l.source.id : l.source,
        target: typeof l.target === 'object' ? l.target.id : l.target,
        edge_type: l.edge_type,
      }));
      const sim = d3.forceSimulation(simNodes, 2).numDimensions(2).stop();
      sim.force('link', d3.forceLink(simLinks).id((d) => d.id)
        .distance(layout.linkDistance).strength(layout.linkStrength));
      sim.force('charge', d3.forceManyBody().strength(layout.chargeStrength).distanceMax(layout.chargeDistance));
      sim.force('center', d3.forceCenter());
      sim.force('collide', d3.forceCollide((n) => kgNodeRadius(n) + layout.collisionPadding)
        .iterations(layout.collisionIterations));
      sim.alphaDecay(layout.alphaDecay);
      const total = Math.max(1, layout.layoutTicks);
      // ONE tick per turn of the event loop: a tick is the atom (d3 has no partial tick), so the longest
      // the UI can ever block = one tick. Yield via MessageChannel, NOT setTimeout(0) — browsers clamp
      // nested setTimeout to a 4ms floor, which would add ~4ms × every tick of dead time for nothing.
      // MessageChannel posts a macrotask on the next loop turn with no clamp, so the browser still gets
      // to paint/handle input between ticks but we don't pay the timer tax.
      const yieldToBrowser = () => new Promise((res) => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => { ch.port1.close(); res(); };
        ch.port2.postMessage(0);
      });
      for (let i = 0; i < total; i++) {
        if (cancelled) return;
        sim.tick();
        // straight to the DOM — no setState, no re-render, no canvas repaint (see progressRef above)
        if (progressRef.current) {
          progressRef.current.style.width = `${Math.max(4, Math.round(((i + 1) / total) * 100))}%`;
        }
        await yieldToBrowser();
      }
      if (cancelled) return;
      const byId = new Map(simNodes.map((n) => [n.id, n]));
      data.nodes.forEach((n) => {
        const s = byId.get(n.id);
        if (!s) return;
        n.x = s.x; n.y = s.y;
        n.fx = s.x; n.fy = s.y;              // PIN: ForceGraph's own sim can never move it
      });
      graphCountsRef.current = { nodes: data.nodes.length, links: data.links.length };
      // FIT WHILE STILL HIDDEN, THEN REVEAL — the second half of the flash fix. The old code revealed the
      // stage first and fit one rAF LATER, so for one frame the solved graph painted at the PREVIOUS camera
      // (the fit ForceGraph's own onEngineStop had applied to the un-pinned spiral-init coords) and then
      // snapped to the real fit — a visible jump. With cooldownTicks=0 that stale onEngineStop fit is
      // unavoidable, so here we run the REAL fit on the pinned positions while the stage is still hidden,
      // and only THEN mark this data solved so `layoutReady` (derived) turns true. The first visible frame
      // is therefore already correctly framed. Instant (0ms) so the camera doesn't animate either.
      requestAnimationFrame(() => {
        if (cancelled) return;
        fitGraphRef.current?.(0);
        fittedRef.current = true;
        setSolvedData(data);   // reveal: layoutReady becomes true for THIS exact data object
      });
    })();
    return () => { cancelled = true; };
  }, [data, layout]);

  // A force graph stores its camera transform internally. ResizeObserver updates
  // the canvas dimensions, but without a refit its old transform can leave nodes
  // outside the new canvas (and the hit buffer no longer lines up with them).
  // Debounce continuous window/panel resizing, then fit once to the real stage.
  useEffect(() => {
    if (!data.nodes.length || !dims.w || !canvasHeight) return undefined;
    const id = window.setTimeout(() => {
      fitGraph(0);
      fgRef.current?.refresh?.();
    }, 80);
    return () => window.clearTimeout(id);
  }, [data.nodes.length, data.links.length, dims.w, canvasHeight, zoom, fitGraph]);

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

  const handleBgClick = () => {
    if (onBackgroundClick) onBackgroundClick();
    else closeDetail();
  };

  const integrationsPresent = useMemo(() => {
    const s = new Set();
    for (const n of data.nodes) if (n.integration) s.add(n.integration);
    return [...s];
  }, [data.nodes]);

  // The node-detail sheet is 408px of opaque panel pinned to the right edge, so the
  // floating chrome slides clear of it while a node is open (otherwise the search
  // — the only way back out of a query that matched nothing — would be buried).
  const detailOpen = embedDetail && !!selected;
  const hudClass = (variant) => `graph-hud graph-hud--${variant}${detailOpen ? ' graph-hud--shifted' : ''}`;

  return (
    <div className="data-graph">
      <div className="graph-canvas data-graph-canvas" ref={wrapRef}>
        {/* The TOP-RIGHT chrome is GONE (2026-07-23): its node-count chip repeated the header's
            own count (and the bottom-right metadata still carries the measured nodes/edges), and
            its graph search had already been removed 2026-07-21 in favor of the ONE universal
            search in the breadcrumb bar. The canvas owns the whole pane. */}
        {/* HIDDEN, NOT UNMOUNTED, until the layout is solved. The canvas must stay mounted so ForceGraph
            ingests the data and the pre-layout can pin it — but showing it mid-solve is exactly the
            "watch it wobble" the user is done with. visibility:hidden keeps it out of sight while the
            loader below reports real progress; the first thing that ever becomes visible is the
            finished graph. */}
        {dims.w > 0 && (
          <div className="graph-stage" style={{ visibility: layoutReady ? 'visible' : 'hidden' }}>
          <div className="graph-zoomfix" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zoom: 1 / zoom, transformOrigin: '0 0' }}>
          <ForceGraph2D
            ref={fgRef}
            graphData={data}
            width={dims.w * zoom}
            height={canvasHeight * zoom}
            backgroundColor={t.canvas}
            /* NODE DRAG OFF (the remaining interaction lag). react-force-graph enables drag by default,
               and dragging a node calls d3ReheatSimulation — which re-runs the ENTIRE physics (charge +
               collision + ~17k link springs) every frame for the whole drag AND its settle. On a graph
               this size that is the worst per-frame cost there is. This is a read-only EXPLORER (click =
               open the node); nobody needs to reposition nodes, so dragging is pure cost. Pan+zoom+click
               all still work (they don't touch physics). */
            enableNodeDrag={false}
            nodeRelSize={3}
            nodeVal={(n) => 0.35 + Math.sqrt(Math.min(n.degree || 1, 48)) * 0.12}
            nodeLabel={(n) => `${displayLabel(n.label, 40)}  ·  ${n.node_type === 'entity' ? n.entity_type : n.integration || 'signal'}`}
            nodeColor={() => t.canvas}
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
                return (neighbors.has(a) && neighbors.has(b)) ? 1.4 : 0.25;
              }
              if (l.edge_type === 'TOPIC_AFFINITY') return 0.24;
              return (l.edge_type && l.edge_type.startsWith('REL_')) ? 0.65 : 0.4;
            }}
            /* Straight links on a heavy graph (kgGraphLayout decides): a curve is a per-link bezier
               recomputed EVERY frame — including every pan/zoom — and with ~17k links that is a big
               share of the paint. Invisible at thousands of nodes anyway. */
            linkCurvature={layout.linkCurvature}
            linkDirectionalParticles={0}
            onNodeHover={(n) => {
              if (wrapRef.current) wrapRef.current.style.cursor = n ? 'pointer' : 'default';
            }}
            onNodeClick={openNode}
            onBackgroundClick={handleBgClick}
            /* CLICK/HOVER hit-area = the DRAWN node radius (drawKgNode uses kgNodeRadius) + a hair for the
               ring, NOT the tiny default nodeVal circle (clicks missed) and NOT an over-generous margin
               (adjacent nodes are only ~4px apart, so a big margin makes hit-areas OVERLAP → clicking one
               node opens a neighbour). Matching the visible node exactly = precise clicks, no overlap. */
            nodePointerAreaPaint={(node, color, ctx) => {
              ctx.fillStyle = color;
              ctx.beginPath();
              ctx.arc(node.x, node.y, kgNodeRadius(node) + 1, 0, 2 * Math.PI);
              ctx.fill();
            }}
            /* ZERO ANIMATION. The layout is already solved and every node is PINNED (fx/fy) by the
               pre-layout effect above, so ForceGraph has nothing to compute: 0 warmup ticks (its warmup
               is a blocking loop — never use it), 0 cooldown ticks → the engine stops on the first frame
               and onEngineStop fits the view. The graph just appears, finished. */
            warmupTicks={0}
            cooldownTicks={0}
            d3AlphaDecay={layout.alphaDecay}
            d3VelocityDecay={0.35}
            onEngineStop={() => {
              if (!fittedRef.current) {
                fitGraph(0);
                fittedRef.current = true;
              }
            }}
            /* Recompute the camera rect ONCE per frame, then cull per node/link below. Margin = one
               node-ish of slack in graph units so items don't pop at the edge while panning. */
            onRenderFramePre={(ctx, globalScale) => {
              resetLabelFrame();
              const fg = fgRef.current;
              if (!fg?.screen2GraphCoords) { viewRef.current = null; return; }
              try {
                const a = fg.screen2GraphCoords(0, 0);
                const b = fg.screen2GraphCoords(dims.w * zoom, canvasHeight * zoom);
                const m = 60 / Math.max(globalScale || 1, 0.05);
                viewRef.current = { x0: Math.min(a.x, b.x) - m, x1: Math.max(a.x, b.x) + m,
                                    y0: Math.min(a.y, b.y) - m, y1: Math.max(a.y, b.y) + m };
              } catch { viewRef.current = null; }
            }}
            nodeVisibility={(n) => inView(n.x, n.y)}
            /* A link is drawn only if EITHER endpoint is on screen — an edge crossing the viewport with
               both ends outside is invisible at these lengths and not worth the per-frame cost. */
            linkVisibility={(l) => {
              const s = l.source, t = l.target;
              if (typeof s !== 'object' || typeof t !== 'object') return true;   // not yet resolved
              return inView(s.x, s.y) || inView(t.x, t.y);
            }}
            nodeCanvasObjectMode={() => 'replace'}
            nodeCanvasObject={(n, ctx, scale) => {
              const labels = shouldDrawKgLabel(n, scale, neighbors, focusId);
              drawKgNode(n, ctx, scale, t, neighbors, { labels });
            }}
          />
          </div>
          </div>
        )}
        {/* LAYING OUT — real progress, not a spinner-forever. The solve yields between chunks, so this
            actually paints and advances instead of the tab locking up. */}
        {!loading && data.nodes.length > 0 && !layoutReady && (
          <div className="data-graph-empty" aria-live="polite">
            <div className="data-graph-empty-title">Laying out the graph…</div>
            <p>{data.nodes.length.toLocaleString()} nodes · {data.links.length.toLocaleString()} connections</p>
            {/* the bar's width is driven imperatively by the solve loop (progressRef) so advancing it
                costs no React render — see the pre-layout effect. */}
            <div className="data-graph-progress">
              <span ref={progressRef} style={{ width: '4%' }} />
            </div>
          </div>
        )}
        {!loading && data.nodes.length === 0 && (
          <div className="data-graph-empty">
            <div className="data-graph-empty-title">Nothing to visualize</div>
            <p>No knowledge-graph nodes match the current filters. Clear a filter or run the AI Brain to build this workspace’s graph.</p>
          </div>
        )}
        {/* BOTTOM-RIGHT metadata — everything here is a real measured count: nodes and edges actually
            rendered, the corpus totals they are drawn from, and the distinct integrations present in
            THIS view. The knowledge graph has no validated/unvalidated distinction, so nothing here
            claims one. Non-interactive, and pointer-transparent so you can still pan through it. */}
        {!loading && data.nodes.length > 0 && (
          <div className={hudClass('meta')}>
            <table className="ghud-table">
              <caption className="ghud-cap">In view</caption>
              <tbody>
                <tr>
                  <th scope="row">Nodes</th>
                  <td>
                    {data.nodes.length.toLocaleString()}
                    {corpusTotal > data.nodes.length ? <span className="ghud-of"> of {corpusTotal.toLocaleString()}</span> : null}
                  </td>
                </tr>
                <tr>
                  <th scope="row">Edges</th>
                  <td>{data.links.length.toLocaleString()}</td>
                </tr>
                <tr>
                  <th scope="row">Sources</th>
                  <td>
                    {integrationsPresent.length.toLocaleString()}
                    {toolbarSourceTotal > integrationsPresent.length ? <span className="ghud-of"> of {Number(toolbarSourceTotal).toLocaleString()}</span> : null}
                  </td>
                </tr>
              </tbody>
            </table>
            {/* Report what was actually drawn, NOT `limit` — `limit` is only the REQUESTED cap
                (DataPage raises it to the whole corpus) and the server clamps it further, so a
                large graph would contradict the Nodes row above. data.nodes.length is always true. */}
            {data.truncated && (
              <p className="ghud-note">Capped at {data.nodes.length.toLocaleString()} nodes — some matching records are not drawn.</p>
            )}
          </div>
        )}
        <KgCompactLegend integrations={integrationsPresent} themeName={themeName} />
      </div>

      {embedDetail && selected && (
        <NodeDetail node={selected} detail={detail} themeName={themeName} leaving={detailLeaving} onClose={closeDetail} onOpen={openNode} />
      )}
    </div>
  );
}

function NodeDetail({ node, detail, onClose, onOpen, themeName = 'dark', leaving = false }) {
  const hn = detail?.node || node || {};
  return (
    <aside className="node-detail" data-leaving={leaving ? '1' : undefined}>
      <div className="nd-head">
        <div className="nd-head-top">
          <span className="eyebrow">{detailKind(detail || { node }, !detail)}</span>
          <button type="button" className="nd-close" onClick={onClose} aria-label="Close panel"><Icon name="x" size={16} /></button>
        </div>
        <div className="nd-title-row">
          <NodeMark node={hn} size={22} isLight={themeName === 'light'} />
          <div className="nd-title">{cleanLabel(hn.label) || (!detail ? 'Loading…' : 'Record')}</div>
        </div>
      </div>
      <div className="nd-body">
        <NodeDetailBody detail={detail} loading={!detail} onNavigate={onOpen} />
      </div>
    </aside>
  );
}
