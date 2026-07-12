'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import ForceGraph2D from '@/lib/forceGraphDynamic';
import { getGraph, getGraphNode } from '@/lib/dataApi';
import { getKgTheme, edgeColor, displayLabel, ENTITY_COLORS, nodeRingColor } from '@/lib/kgGraphPalette';
import { preloadLogo } from '@/lib/kgGraphLogos';
import { drawKgNode, kgNodeRadius, shouldDrawKgLabel, resetLabelFrame } from '@/lib/kgGraphDraw';
import { kgGraphLayout } from '@/lib/kgGraphLayout';
import { glyphSlugFor, glyphUrl, preloadGlyph, glyphTint, TYPE_GLYPH, SIGNAL_GLYPH } from '@/lib/kgGraphIcons';
import DataBrandLogo from './DataBrandLogo';
import { Icon, Select, useAtmos } from '@/components/atmos-ui';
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
  { key: 'topic', label: 'Topic', color: ENTITY_COLORS.topic, slug: TYPE_GLYPH.topic },
  { key: 'entity', label: 'Entity', color: ENTITY_COLORS.feature, slug: TYPE_GLYPH.feature },
  { key: 'signal', label: 'Signal', color: '#1863dc', slug: SIGNAL_GLYPH },
];
// every entity TYPE, each with its creative glyph — the expandable "Types" key
const ENTITY_LEGEND = [
  'feature', 'bug', 'incident', 'version', 'service', 'product',
  'metric', 'event', 'person', 'customer', 'company', 'file', 'commit',
].map((t) => ({ key: t, color: ENTITY_COLORS[t] || '#9aa0a6', slug: TYPE_GLYPH[t] }));
const GRAPH_TOOLBAR_HEIGHT = 54;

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
  onGraphLimitChange,
  showToolbar = true,
  toolbarTitle = 'Validation graph',
  toolbarNodeTotal = 0,
  toolbarSourceTotal = 0,
  toolbarSearchValue = '',
  onToolbarSearchChange,
  onToolbarClearSearch,
  canAddNode = false,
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
  const [fallbackLimit, setFallbackLimit] = useState(() => corpusTotal > 0 ? corpusTotal : 2000);
  const controlledLimit = Number.isFinite(graphLimit) && graphLimit > 0;
  const limit = controlledLimit ? graphLimit : fallbackLimit;
  const setLimit = useCallback((next) => {
    const value = Number(next);
    if (!Number.isFinite(value) || value <= 0) return;
    if (controlledLimit) onGraphLimitChange?.(value);
    else setFallbackLimit(value);
  }, [controlledLimit, onGraphLimitChange]);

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
  // The stage deliberately excludes the floating graph toolbar. Previously the
  // force canvas measured the entire wrapper, so fit could place nodes behind the
  // toolbar and a later resize retained stale pan/zoom coordinates.
  const canvasHeight = Math.max(1, dims.h - (showToolbar ? GRAPH_TOOLBAR_HEIGHT : 0));

  const fitGraph = useCallback((duration = 260) => {
    const fg = fgRef.current;
    if (!fg || !data.nodes.length) return;
    const pad = Math.max(48, Math.min(88, Math.round(Math.min(dims.w, canvasHeight) * 0.065)));
    fg.zoomToFit(duration, pad);
  }, [data.nodes.length, dims.w, canvasHeight]);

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
    setSelected(node);
    setDetail(null);
    const d = await getGraphNode(node.id);
    setDetail(d);
  }, [onNodeSelect]);

  // anti-overlap forces — reheat only when the graph payload size actually changes
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg || !data.nodes.length) return;
    const prev = graphCountsRef.current;
    const needsReheat = prev.nodes !== data.nodes.length || prev.links !== data.links.length;
    const charge = fg.d3Force && fg.d3Force('charge');
    if (charge) charge.strength(layout.chargeStrength).distanceMax(layout.chargeDistance);
    const link = fg.d3Force && fg.d3Force('link');
    if (link) link.distance(layout.linkDistance).strength(layout.linkStrength);
    import('d3-force-3d').then(({ forceCollide }) => {
      if (!fgRef.current) return;
      fgRef.current.d3Force('collide',
        forceCollide((n) => kgNodeRadius(n) + layout.collisionPadding).iterations(layout.collisionIterations));
      if (needsReheat) fgRef.current.d3ReheatSimulation?.();
      graphCountsRef.current = { nodes: data.nodes.length, links: data.links.length };
    }).catch(() => {
      if (needsReheat) fg.d3ReheatSimulation?.();
      graphCountsRef.current = { nodes: data.nodes.length, links: data.links.length };
    });
  }, [data.nodes, data.links, layout]);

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
    else { setSelected(null); setDetail(null); }
  };

  const limitOptions = useMemo(() => {
    const base = [350, 500, 1000, 2000, 3000];
    // The API is bounded at 5k. Present the real corpus total as "full"
    // instead of a deceptive 100k option that silently becomes a cap.
    if (corpusTotal > 0 && !base.includes(corpusTotal)) base.push(corpusTotal);
    if (corpusTotal > 5000) base.push(5000);
    return [...new Set(base)].sort((a, b) => a - b);
  }, [corpusTotal]);

  const integrationsPresent = useMemo(() => {
    const s = new Set();
    for (const n of data.nodes) if (n.integration) s.add(n.integration);
    return [...s];
  }, [data.nodes]);

  return (
    <div className="data-graph">
      <div className={`graph-canvas data-graph-canvas${showToolbar ? '' : ' data-graph-canvas--bare'}`} ref={wrapRef}>
        {showToolbar && <div className="graph-canvas-bar">
          <div className="gcb-title">
            <Icon name="share" size={15} />
            <span>{toolbarTitle}</span>
          </div>
          <div className="gcb-corpus">
            <span><b>{Number(toolbarNodeTotal || 0).toLocaleString()}</b> validated</span>
            <span><b>{Number(toolbarSourceTotal || 0).toLocaleString()}</b> sources</span>
          </div>
          <div className="gcb-search">
            <Icon name="search" size={14} />
            <input
              value={toolbarSearchValue}
              onChange={(e) => onToolbarSearchChange?.(e.target.value)}
              placeholder="Search graph…"
              aria-label="Search graph"
            />
            {toolbarSearchValue && (
              <button type="button" onClick={onToolbarClearSearch} aria-label="Clear graph search"><Icon name="x" size={13} /></button>
            )}
          </div>
          <div className="gcb-live">
            <span className="gcb-eyebrow">{loading ? 'Loading' : 'Live view'}</span>
            {loading ? <span className="spin spin--sm gcb-spin" aria-hidden="true" /> : (
              <span className="gcb-count">
                <b className="gcb-num">{data.nodes.length.toLocaleString()}</b><span className="gcb-unit">{corpusTotal > data.nodes.length ? `of ${corpusTotal.toLocaleString()} nodes` : 'nodes'}</span>
                <b className="gcb-num">{data.links.length.toLocaleString()}</b><span className="gcb-unit">edges</span>
              </span>
            )}
            {data.truncated ? <span className="gcb-trunc">Capped</span> : null}
          </div>
          <div className="gcb-actions">
            {canAddNode && <button type="button" title="Export (coming soon)"><Icon name="upload" size={14} /><span>Export</span></button>}
            {canAddNode && <button type="button" className="gcb-action--primary" title="New node (coming soon)"><Icon name="plus" size={14} /><span>New node</span></button>}
            <div className="data-graph-limit" title="Max nodes to render">
              <span>Max</span>
              <Select
                sm
                value={String(limit)}
                onChange={(v) => setLimit(Number(v))}
                width={92}
                options={limitOptions.map((n) => ({
                  value: String(n),
                  label: `${n.toLocaleString()}${corpusTotal > 0 && n === corpusTotal ? ' (full)' : ''}`,
                }))}
                aria-label="Max nodes to render"
              />
            </div>
            <button type="button" onClick={() => fitGraph(300)} title="Fit to view">
              <Icon name="target" size={14} />
              <span>Fit</span>
            </button>
          </div>
        </div>}
        {dims.w > 0 && (
          <div className="graph-stage">
          <div className="graph-zoomfix" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zoom: 1 / zoom, transformOrigin: '0 0' }}>
          <ForceGraph2D
            ref={fgRef}
            graphData={data}
            width={dims.w * zoom}
            height={canvasHeight * zoom}
            backgroundColor={t.canvas}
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
            linkCurvature={0.14}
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
            cooldownTicks={layout.cooldownTicks}
            d3AlphaDecay={layout.alphaDecay}
            d3VelocityDecay={0.35}
            onEngineStop={() => {
              if (!fittedRef.current) {
                fitGraph(0);
                fittedRef.current = true;
              }
            }}
            onRenderFramePre={() => resetLabelFrame()}
            nodeCanvasObjectMode={() => 'replace'}
            nodeCanvasObject={(n, ctx, scale) => {
              const labels = shouldDrawKgLabel(n, scale, neighbors, focusId);
              drawKgNode(n, ctx, scale, t, neighbors, { labels });
            }}
          />
          </div>
          </div>
        )}
        {!loading && data.nodes.length === 0 && (
          <div className="data-graph-empty">
            <div className="data-graph-empty-title">Nothing to visualize</div>
            <p>No knowledge-graph nodes match the current filters. Clear a filter or run the AI Brain to build this workspace’s graph.</p>
          </div>
        )}
        <KgCompactLegend integrations={integrationsPresent} themeName={themeName} />
      </div>

      {embedDetail && selected && (
        <NodeDetail node={selected} detail={detail} themeName={themeName} onClose={() => { setSelected(null); setDetail(null); }} onOpen={openNode} />
      )}
    </div>
  );
}

function NodeDetail({ node, detail, onClose, onOpen, themeName = 'dark' }) {
  const hn = detail?.node || node || {};
  return (
    <aside className="node-detail">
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
