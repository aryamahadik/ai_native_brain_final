'use client';

import '@/components/kg/KgLogoGraph.css';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import ForceGraph2D from '@/lib/forceGraphDynamic';
import { getKgTheme, edgeColor, nodeRingColor } from '@/lib/kgGraphPalette';
import { preloadLogo } from '@/lib/kgGraphLogos';
import { glyphSlugFor, preloadGlyph } from '@/lib/kgGraphIcons';
import { drawKgNode, kgNodeRadius, shouldDrawKgLabel } from '@/lib/kgGraphDraw';
import { kgGraphLayout } from '@/lib/kgGraphLayout';

export default function KgLogoGraph({
  nodes = [],
  links = [],
  loading = false,
  truncated = false,
  selectedId = null,
  onNodeClick,
  onBackgroundClick,
  className = '',
  shellClass = '',
  showLegend = true,
  showToolbar = true,
  minHeight = 360,
  emptyMessage = 'No nodes match these filters.',
  emptyHint = 'Clear a filter or run the AI Brain to populate this workspace’s graph.',
}) {
  const fgRef = useRef(null);
  const wrapRef = useRef(null);
  const fittedRef = useRef(false);
  const graphCountsRef = useRef({ nodes: 0, links: 0 });
  const [dims, setDims] = useState({ w: 800, h: minHeight });
  const [themeName, setThemeName] = useState('dark');

  useEffect(() => {
    const read = () => setThemeName(document.documentElement.getAttribute('data-theme') || 'dark');
    read();
    const ob = new MutationObserver(read);
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => ob.disconnect();
  }, []);

  const t = getKgTheme(themeName);

  const data = useMemo(() => ({
    nodes: nodes.map((n) => ({ ...n })),
    links: links.map((l) => ({ ...l })),
  }), [nodes, links]);
  const layout = useMemo(() => kgGraphLayout(data.nodes, data.links), [data.nodes, data.links]);

  useEffect(() => {
    for (const n of nodes) {
      if (n.source_domain || n.integration) {
        const brandKey = n.source_domain || n.integration;
        preloadLogo(brandKey, brandKey);
      }
      else preloadGlyph(glyphSlugFor(n), nodeRingColor(n));   // entity / topic type glyphs
    }
  }, [nodes]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth;
      const h = Math.max(minHeight, el.clientHeight || minHeight);
      if (w > 0 && h > 0) setDims((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const raf = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [minHeight]);

  useEffect(() => {
    fittedRef.current = false;
    graphCountsRef.current = { nodes: 0, links: 0 };
  }, [data.nodes.length, data.links.length]);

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

  useEffect(() => {
    if (loading || !data.nodes.length) return undefined;
    const id = setTimeout(() => {
      if (!fittedRef.current) fgRef.current?.zoomToFit(450, 70);
    }, 500);
    return () => clearTimeout(id);
  }, [data.nodes.length, loading]);

  const focusId = selectedId;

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

  const fit = useCallback(() => {
    fgRef.current?.zoomToFit(450, 70);
  }, []);

  const zoomBy = useCallback((f) => {
    const fg = fgRef.current;
    if (fg) fg.zoom(fg.zoom() * f, 250);
  }, []);

  const handleEngineStop = useCallback(() => {
    if (!fittedRef.current) {
      fgRef.current?.zoomToFit(450, 70);
      fittedRef.current = true;
    }
  }, []);

  const isEmpty = !loading && data.nodes.length === 0;
  const canvasH = dims.h - (showToolbar ? 44 : 0);

  return (
    <div className={`kg-logo-graph ${shellClass} ${className}`.trim()} ref={wrapRef}>
      {showToolbar && (
        <div className="kg-logo-graph__bar">
          <div className="kg-logo-graph__bar-lead">
            <span className="kg-logo-graph__eyebrow">{loading ? 'Loading' : 'Live graph'}</span>
            <span className="kg-logo-graph__counts">
              {loading ? (
                <span className="kg-logo-graph__loading-txt">Building…</span>
              ) : (
                <>
                  <b>{data.nodes.length.toLocaleString()}</b> nodes
                  <span className="kg-logo-graph__sep">·</span>
                  <b>{data.links.length.toLocaleString()}</b> edges
                </>
              )}
            </span>
            {truncated && !loading && <span className="kg-logo-graph__trunc">Top by connectivity</span>}
          </div>
          <div className="kg-logo-graph__tools">
            <button type="button" className="kg-logo-graph__tool" onClick={() => zoomBy(1.25)} aria-label="Zoom in">+</button>
            <button type="button" className="kg-logo-graph__tool" onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out">−</button>
            <button type="button" className="kg-logo-graph__tool" onClick={fit} aria-label="Fit view">Fit</button>
          </div>
        </div>
      )}

      {isEmpty ? (
        <div className="kg-logo-graph__empty">
          <svg className="ic kg-logo-graph__empty-ico" aria-hidden="true"><use href="#i-share" /></svg>
          <p>{emptyMessage}</p>
          <p className="kg-logo-graph__empty-hint">{emptyHint}</p>
        </div>
      ) : null}

      {!isEmpty && dims.w > 0 && (
        <ForceGraph2D
          ref={fgRef}
          graphData={data}
          width={dims.w}
          height={canvasH}
          backgroundColor={t.canvas}
          /* Drag OFF — dragging reheats the whole physics sim every frame (see DataGraphView). Read-only
             explorer: pan/zoom/click still work. */
          enableNodeDrag={false}
          nodeRelSize={3}
          nodeVal={(n) => 0.35 + Math.sqrt(Math.min(n.degree || n.source_count || 1, 48)) * 0.12}
          nodeLabel={() => ''}
          linkColor={(l) => {
            if (neighbors) {
              const a = typeof l.source === 'object' ? l.source.id : l.source;
              const b = typeof l.target === 'object' ? l.target.id : l.target;
              return neighbors.has(a) && neighbors.has(b) ? t.edgeFocus : t.edgeFade;
            }
            return edgeColor(l, t);
          }}
          linkWidth={(l) => {
            if (neighbors) {
              const a = typeof l.source === 'object' ? l.source.id : l.source;
              const b = typeof l.target === 'object' ? l.target.id : l.target;
              return neighbors.has(a) && neighbors.has(b) ? 1.4 : 0.25;
            }
            return (l.edge_type && l.edge_type.startsWith('REL_')) ? 0.65 : 0.4;
          }}
          linkCurvature={layout.linkCurvature}
          linkDirectionalParticles={0}
          onNodeHover={(n) => {
            if (wrapRef.current) wrapRef.current.style.cursor = n ? 'pointer' : 'default';
          }}
          onNodeClick={(n) => onNodeClick?.(n)}
          onBackgroundClick={() => onBackgroundClick?.()}
          /* kgGraphLayout splits its tick budget into headless `warmupTicks` + a painted cooldown tail on
             a heavy graph. Both must be passed or the graph renders under-settled (the cooldown alone is
             only the tail). See lib/kgGraphLayout.js. */
          warmupTicks={layout.warmupTicks}
          cooldownTicks={layout.cooldownTicks}
          d3AlphaDecay={layout.alphaDecay}
          d3VelocityDecay={0.35}
          onEngineStop={handleEngineStop}
          nodeCanvasObjectMode={() => 'replace'}
          nodeCanvasObject={(n, ctx, scale) => {
            const labels = shouldDrawKgLabel(n, scale, neighbors, focusId);
            drawKgNode(n, ctx, scale, t, neighbors, { labels });
          }}
        />
      )}

      {showLegend && !isEmpty && (
        <div className="kg-logo-graph__legend">
          <span className="kg-logo-graph__legend-item"><span className="kg-logo-graph__dot" style={{ background: '#f5a623' }} />Topic</span>
          <span className="kg-logo-graph__legend-item"><span className="kg-logo-graph__dot" style={{ background: '#e8835a' }} />Entity</span>
          <span className="kg-logo-graph__legend-item"><span className="kg-logo-graph__dot" style={{ background: '#1863dc' }} />Signal</span>
          <span className="kg-logo-graph__legend-caption">logo = integration · icon = node type · zoom in for labels</span>
        </div>
      )}
    </div>
  );
}
