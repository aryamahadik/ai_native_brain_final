'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { cleanLabel, intColor, readTokens, refreshTokens, withAlpha } from './vizTheme';
import InvSpinner from '../InvSpinner';

const ForceGraph2D = dynamic(() => import('react-force-graph-2d'), { ssr: false });

// Trust-ordered link colors (§5): hard edges read in accent, weak edges recede
// to ink — so the eye follows the grounded relationships first.
function linkColor(type, t) {
  const k = (type || '').toUpperCase();
  if (k.includes('SHARED') || k.includes('REFERENCE')) return withAlpha(t.accent, 0.7);
  if (k.includes('TEMPORAL')) return withAlpha(t.success, 0.55);
  if (k.includes('MENTION')) return withAlpha(t.ink4, 0.5);
  return withAlpha(t.ink3, 0.45);
}

function drawNode(node, ctx, globalScale, focusId, t) {
  const r = Math.sqrt(Math.max(0, node.val || 4)) * 3.2;
  const focused = node.id === focusId;
  const col = focused ? t.accent : intColor(node.integration);

  if (focused) {
    ctx.beginPath();
    ctx.arc(node.x, node.y, r + 6, 0, 2 * Math.PI);
    ctx.fillStyle = withAlpha(t.accent, 0.16);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
  ctx.fillStyle = col;
  ctx.fill();

  ctx.strokeStyle = focused ? t.ink : withAlpha(t.ink, 0.22);
  ctx.lineWidth = focused ? 1.5 : 0.8;
  ctx.stroke();

  const label = node.name || '';
  if (!label) return;
  const fontSize = Math.max(10 / globalScale, 3);
  ctx.font = `500 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillStyle = focused ? t.ink : withAlpha(t.ink2, 0.92);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(label.slice(0, 24), node.x, node.y + r + 4 / globalScale);
}

function GraphLegend({ integrations }) {
  const shown = integrations.filter(Boolean).slice(0, 10);
  if (!shown.length) return null;
  return (
    <div className="iviz-legend">
      {shown.map((ix) => (
        <span key={ix} className="iviz-legend-item">
          <span className="iviz-legend-dot" style={{ background: intColor(ix) }} />
          {ix}
        </span>
      ))}
    </div>
  );
}

export default function EvidenceGraph({ data, height = 420, dag = false }) {
  const wrapRef = useRef(null);
  const fgRef = useRef();
  const [focus, setFocus] = useState(null);
  const [width, setWidth] = useState(520);
  const [ready, setReady] = useState(false);
  const [tk, setTk] = useState(() => readTokens());

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const sync = () => setWidth(Math.max(320, el.clientWidth || 520));
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    sync();
    return () => ro.disconnect();
  }, []);

  // Track the active theme so the canvas recolors to the live design tokens.
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    const apply = () => { refreshTokens(); setTk(readTokens()); };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);

  const graph = useMemo(() => {
    const nodes = (data?.nodes || []).map((n) => ({
      ...n,
      name: cleanLabel(n.label),
    }));
    const idSet = new Set(nodes.map((n) => n.id));
    const links = (data?.links || []).filter((l) => idSet.has(l.source) && idSet.has(l.target));
    return { nodes, links };
  }, [data]);

  const integrations = useMemo(
    () => [...new Set(graph.nodes.map((n) => n.integration).filter(Boolean))],
    [graph.nodes],
  );

  useEffect(() => {
    if (!fgRef.current || !graph.nodes.length) return;
    fgRef.current.d3Force('charge')?.strength?.(-220);
    fgRef.current.d3Force('link')?.distance?.(dag ? 100 : 72);
    const t = setTimeout(() => {
      fgRef.current?.zoomToFit?.(500, 56);
      setReady(true);
    }, 800);
    return () => clearTimeout(t);
  }, [graph, dag, width]);

  const onNodeClick = useCallback((node) => {
    setFocus((f) => (f?.id === node.id ? null : node));
  }, []);

  if (!graph.nodes.length) return null;

  return (
    <div className="iviz-graph-stage" ref={wrapRef}>
      <GraphLegend integrations={integrations} />
      {!ready && (
        <div className="iviz-graph-loading"><InvSpinner size={14} /> Mapping evidence…</div>
      )}
      <div className="iviz-graph-canvas" style={{ height, opacity: ready ? 1 : 0.35 }}>
        <ForceGraph2D
          ref={fgRef}
          graphData={graph}
          width={width}
          height={height}
          backgroundColor="rgba(0,0,0,0)"
          nodeRelSize={6}
          nodeVal={(n) => (n.id === focus?.id ? 10 : 6)}
          linkColor={(l) => linkColor(l.type, tk)}
          linkDirectionalArrowLength={6}
          linkDirectionalArrowRelPos={0.92}
          linkDirectionalParticles={(l) => (l.source?.id === focus?.id || l.target?.id === focus?.id ? 2 : 0)}
          linkDirectionalParticleWidth={(l) => (l.source?.id === focus?.id || l.target?.id === focus?.id ? 2 : 0.8)}
          linkWidth={(l) => (l.source?.id === focus?.id || l.target?.id === focus?.id ? 2.2 : 1)}
          linkLabel={(l) => `${(l.type || 'link').replace(/_/g, ' ')}${l.label ? ': ' + l.label : ''}`}
          nodeLabel={(n) => `${n.ref ? n.ref + ' · ' : ''}${n.name}${n.integration ? ` (${n.integration})` : ''}`}
          nodeCanvasObjectMode={() => 'replace'}
          nodeCanvasObject={(node, ctx, globalScale) => drawNode(node, ctx, globalScale, focus?.id, tk)}
          nodePointerAreaPaint={(node, color, ctx) => {
            const r = Math.sqrt(Math.max(0, node.val || 4)) * 3.2;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(node.x, node.y, r + 4, 0, 2 * Math.PI);
            ctx.fill();
          }}
          onNodeClick={onNodeClick}
          cooldownTicks={140}
          dagMode={dag ? 'lr' : undefined}
          dagLevelDistance={dag ? 110 : undefined}
        />
      </div>
      {focus && (
        <div className="iviz-focus-bar">
          <span className="iviz-legend-dot" style={{ background: intColor(focus.integration) }} />
          <strong>{focus.ref ? `${focus.ref} · ` : ''}{focus.name}</strong>
          <span className="iviz-focus-meta">{focus.integration}</span>
        </div>
      )}
    </div>
  );
}
