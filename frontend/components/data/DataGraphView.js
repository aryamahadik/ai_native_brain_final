'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import ForceGraph2D from '@/lib/forceGraphDynamic';
import { getGraph, getGraphNode } from '@/lib/dataApi';
import { getKgTheme, edgeColor, displayLabel, ENTITY_COLORS, signalColor, nodeRingColor } from '@/lib/kgGraphPalette';
import { preloadLogo } from '@/lib/kgGraphLogos';
import { drawKgNode, kgNodeRadius, shouldDrawKgLabel, resetLabelFrame } from '@/lib/kgGraphDraw';
import { glyphSlugFor, glyphUrl, preloadGlyph, glyphTint, TYPE_GLYPH, SIGNAL_GLYPH } from '@/lib/kgGraphIcons';
import DataBrandLogo from './DataBrandLogo';
import { Icon, Select, useAtmos } from '@/components/atmos-ui';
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

function nodeColor(n) {
  if (n.node_type === 'entity') return ENTITY_COLORS[n.entity_type] || '#9aa0a6';
  if (n.node_type === 'topic' || n.node_type === 'umbrella') return ENTITY_COLORS[n.node_type];
  return signalColor(n.integration);
}
function fmt(n) { return n == null ? '…' : n.toLocaleString(); }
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
  if (node?.integration) return <DataBrandLogo slug={node.integration} name={node.integration} size={size} />;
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
  const [limit, setLimit] = useState(() => corpusTotal > 0 ? corpusTotal : 2000);

  useEffect(() => {
    if (corpusTotal > 0) setLimit((prev) => (prev <= 2000 ? corpusTotal : prev));
  }, [corpusTotal]);

  const fgRef = useRef(null);
  const wrapRef = useRef(null);
  const fittedRef = useRef(false);
  const graphCountsRef = useRef({ nodes: 0, links: 0 });
  const onStatsRef = useRef(onStats);
  onStatsRef.current = onStats;
  const [dims, setDims] = useState({ w: 800, h: 600 });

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
          if (n.integration) preloadLogo(n.integration, n.integration);
          else preloadGlyph(glyphSlugFor(n), glyphTint(nodeRingColor(n), light));   // entity / topic glyphs
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(id); };
  }, [fetchKey]);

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
    if (charge) charge.strength(-42).distanceMax(420);
    const link = fg.d3Force && fg.d3Force('link');
    if (link) link.distance(28).strength(0.35);
    import('d3-force-3d').then(({ forceCollide }) => {
      if (!fgRef.current) return;
      fgRef.current.d3Force('collide',
        forceCollide((n) => kgNodeRadius(n) + 2).iterations(2));
      if (needsReheat) fgRef.current.d3ReheatSimulation?.();
      graphCountsRef.current = { nodes: data.nodes.length, links: data.links.length };
    }).catch(() => {
      if (needsReheat) fg.d3ReheatSimulation?.();
      graphCountsRef.current = { nodes: data.nodes.length, links: data.links.length };
    });
  }, [data.nodes.length, data.links.length]);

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
    const base = [350, 500, 1000, 2000, 3000, 5000, 100000];
    if (corpusTotal > 0 && !base.includes(corpusTotal)) base.splice(3, 0, corpusTotal);
    return base;
  }, [corpusTotal]);

  const integrationsPresent = useMemo(() => {
    const s = new Set();
    for (const n of data.nodes) if (n.integration) s.add(n.integration);
    return [...s];
  }, [data.nodes]);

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
            <div className="data-graph-limit" title="Max nodes to render">
              <span>Max</span>
              <Select
                sm
                value={String(limit)}
                onChange={(v) => setLimit(Number(v))}
                width={92}
                options={limitOptions.map((n) => ({
                  value: String(n),
                  label: `${n >= 100000 ? 'All' : n.toLocaleString()}${corpusTotal > 0 && n === corpusTotal ? ' (full)' : ''}`,
                }))}
                aria-label="Max nodes to render"
              />
            </div>
            <button type="button" onClick={() => fgRef.current?.zoomToFit(500, 60)} title="Fit to view">
              <Icon name="target" size={14} />
              <span>Fit</span>
            </button>
          </div>
        </div>
        {dims.w > 0 && (
          <div className="graph-zoomfix" style={{ position: 'absolute', inset: 0, zoom: 1 / zoom }}>
          <ForceGraph2D
            ref={fgRef}
            graphData={data}
            width={dims.w * zoom}
            height={dims.h * zoom}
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
            cooldownTicks={120}
            d3AlphaDecay={0.022}
            d3VelocityDecay={0.35}
            onEngineStop={() => {
              if (!fittedRef.current) {
                fgRef.current?.zoomToFit(450, 70);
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

function NodeDetail({ node, detail, onClose, onOpen, themeName = 'dark' }) {
  const isEntity = node.node_type === 'entity';
  const src = detail?.source;
  const summary = !isEntity ? summarizeSource(src) : null;
  return (
    <aside className="node-detail">
      <div className="nd-head">
        <div className="nd-head-top">
          <span className="eyebrow">Node detail</span>
          <button type="button" className="nd-close" onClick={onClose} aria-label="Close panel"><Icon name="x" size={16} /></button>
        </div>
        <div className="nd-type" style={{ color: nodeColor(node) }}>
          {isEntity ? node.entity_type : (node.integration || 'signal')} · {node.node_type}
        </div>
        <div className="nd-title-row">
          <NodeMark node={node} size={26} isLight={themeName === 'light'} />
          <div className="nd-title">{cleanLabel(node.label)}</div>
        </div>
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
                  <Icon name="arrowR" size={13} className="nd-edge-arrow" />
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
                  <Icon name="arrowR" size={13} className="nd-edge-arrow" />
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
