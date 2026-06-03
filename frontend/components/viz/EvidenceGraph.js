'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { cleanLabel, intColor } from './vizTheme';
import InvSpinner from '../InvSpinner';

const ForceGraph2D = dynamic(() => import('react-force-graph-2d'), { ssr: false });

function drawNode(node, ctx, globalScale, focusId) {
  const r = Math.sqrt(Math.max(0, node.val || 4)) * 3.2;
  const col = node.id === focusId ? '#cc785c' : intColor(node.integration);
  const glow = node.id === focusId;

  if (glow) {
    ctx.beginPath();
    ctx.arc(node.x, node.y, r + 6, 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(204, 120, 92, 0.15)';
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
  ctx.fillStyle = col;
  ctx.fill();

  ctx.strokeStyle = glow ? '#f4f3ee' : 'rgba(255,249,237,0.25)';
  ctx.lineWidth = glow ? 1.5 : 0.8;
  ctx.stroke();

  const label = node.name || '';
  if (!label) return;
  const fontSize = Math.max(10 / globalScale, 3);
  ctx.font = `500 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(244,243,238,0.92)';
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

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const sync = () => setWidth(Math.max(320, el.clientWidth || 520));
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    sync();
    return () => ro.disconnect();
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
          linkColor={(l) => {
            const t = (l.type || '').toUpperCase();
            if (t.includes('SHARED')) return 'rgba(204,120,92,0.7)';
            if (t.includes('TEMPORAL')) return 'rgba(135,169,101,0.55)';
            if (t.includes('MENTION')) return 'rgba(180,175,165,0.35)';
            return 'rgba(204,120,92,0.4)';
          }}
          linkDirectionalArrowLength={6}
          linkDirectionalArrowRelPos={0.92}
          linkDirectionalParticles={2}
          linkDirectionalParticleWidth={(l) => (l.source?.id === focus?.id || l.target?.id === focus?.id ? 2 : 0.8)}
          linkWidth={(l) => (l.source?.id === focus?.id || l.target?.id === focus?.id ? 2.2 : 1)}
          linkLabel={(l) => `${(l.type || 'link').replace(/_/g, ' ')}${l.label ? ': ' + l.label : ''}`}
          nodeLabel={(n) => `${n.ref ? n.ref + ' · ' : ''}${n.name}${n.integration ? ` (${n.integration})` : ''}`}
          nodeCanvasObjectMode={() => 'replace'}
          nodeCanvasObject={(node, ctx, globalScale) => drawNode(node, ctx, globalScale, focus?.id)}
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
