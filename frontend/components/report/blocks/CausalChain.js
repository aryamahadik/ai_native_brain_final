'use client';

import { useId, useMemo } from 'react';
import { intColor, cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* REL_reported_by → "reported by"; SHARED_ENTITY → "shared entity"; etc. */
function humanizeEdge(edge) {
  const raw = String(edge || 'link');
  const stripped = raw.replace(/^REL_/i, '');
  return stripped.replace(/_/g, ' ').toLowerCase();
}

/* The end-of-block confidence pill — same shape/vocabulary the shell uses at the
   section title, so the block closes on the report's one chip family. */
const CONF_LABEL = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
  unverifiable: 'Unverifiable',
};

/* Two cohorts of edge: structural (REFERENCES/SHARED_ENTITY/MENTIONS/REL_*) draw
   as hard links; weak (SIMILAR_TO/TEMPORAL_NEAR) lean on the style the backend
   already chose. We never re-derive — style/opacity come straight from the edge. */
function dashFor(style) {
  if (style === 'dashed') return '7 5';
  if (style === 'dotted') return '2 5';
  return undefined; // solid
}

const MS = (iso) => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
};

/* ────────────────────────────────────────────────────────────────
   DAG — deterministic layered layout, SVG node-link.
   ──────────────────────────────────────────────────────────────── */
function layoutDag(nodes, edges) {
  const ids = nodes.map((n) => n.id);
  const idSet = new Set(ids);
  // keep only edges whose endpoints both exist as nodes (defensive).
  const safeEdges = edges.filter((e) => idSet.has(e.from) && idSet.has(e.to));

  // longest-path layering (a DAG by construction; guard cycles with a visited cap).
  const adj = new Map(ids.map((id) => [id, []]));
  const indeg = new Map(ids.map((id) => [id, 0]));
  for (const e of safeEdges) {
    if (e.from === e.to) continue; // ignore self-loops in layout
    adj.get(e.from).push(e.to);
    indeg.set(e.to, (indeg.get(e.to) || 0) + 1);
  }
  const depth = new Map(ids.map((id) => [id, 0]));
  // process in topological order (Kahn); fall back to insertion order on cycles.
  const queue = ids.filter((id) => (indeg.get(id) || 0) === 0);
  const localIndeg = new Map(indeg);
  let guard = ids.length * 4 + 8;
  while (queue.length && guard-- > 0) {
    const u = queue.shift();
    const du = depth.get(u);
    for (const v of adj.get(u) || []) {
      if (du + 1 > depth.get(v)) depth.set(v, du + 1);
      const d = (localIndeg.get(v) || 0) - 1;
      localIndeg.set(v, d);
      if (d === 0) queue.push(v);
    }
  }

  // group nodes by computed layer; order within a layer by time then label.
  const byLayer = new Map();
  for (const n of nodes) {
    const d = depth.get(n.id) || 0;
    if (!byLayer.has(d)) byLayer.set(d, []);
    byLayer.get(d).push(n);
  }
  const layers = [...byLayer.keys()].sort((a, b) => a - b);
  for (const d of layers) {
    byLayer.get(d).sort((a, b) => {
      const ta = MS(a.time);
      const tb = MS(b.time);
      if (ta != null && tb != null && ta !== tb) return ta - tb;
      if (ta != null && tb == null) return -1;
      if (ta == null && tb != null) return 1;
      return String(a.label || '').localeCompare(String(b.label || ''));
    });
  }

  // geometry — column pitch leaves a comfortable gap between node boxes for the
  // edge labels to breathe; the canvas scrolls horizontally in a narrow column.
  const COL_W = 212;
  const ROW_H = 104;
  const PAD_X = 14;
  const PAD_Y = 30;
  const NODE_W = 164;
  const NODE_H = 58;
  const maxRows = Math.max(1, ...layers.map((d) => byLayer.get(d).length));

  const pos = new Map();
  layers.forEach((d, col) => {
    const colNodes = byLayer.get(d);
    const n = colNodes.length;
    // vertically center each column within the tallest column.
    const offset = (maxRows - n) / 2;
    colNodes.forEach((node, row) => {
      const cx = PAD_X + col * COL_W + NODE_W / 2;
      const cy = PAD_Y + (offset + row) * ROW_H + NODE_H / 2;
      pos.set(node.id, { x: cx, y: cy, node });
    });
  });

  const width = PAD_X * 2 + Math.max(1, layers.length) * COL_W - (COL_W - NODE_W);
  const height = PAD_Y * 2 + maxRows * ROW_H - (ROW_H - NODE_H);

  return { pos, safeEdges, width: Math.max(width, NODE_W + PAD_X * 2), height, NODE_W, NODE_H };
}

function edgeColor(edge, style) {
  if (style === 'dashed') return 'var(--ink-4)';
  if (style === 'dotted') return 'var(--ink-4)';
  return 'var(--ink-3)';
}

function CausalDag({ dag, onOpenCitation }) {
  const nodes = Array.isArray(dag?.nodes) ? dag.nodes.filter((n) => n && n.id) : [];
  const edges = Array.isArray(dag?.edges) ? dag.edges.filter((e) => e && e.from && e.to) : [];
  const uid = useId().replace(/[:]/g, '');

  const layout = useMemo(() => layoutDag(nodes, edges), [nodes, edges]);

  const { pos, safeEdges, width, height, NODE_W, NODE_H } = layout;

  // collapse duplicate parallel edges (same from→to→type) for a clean drawing;
  // keep the richest (highest confidence/opacity) representative — never invent.
  // NB: kept above the early-return so the hook order is stable when a report
  // arrives with an empty dag (Rules of Hooks).
  const drawnEdges = useMemo(() => {
    const seen = new Map();
    for (const e of safeEdges) {
      const key = `${e.from}|${e.to}|${e.edge}`;
      const prev = seen.get(key);
      if (!prev || (e.confidence ?? e.opacity ?? 0) > (prev.confidence ?? prev.opacity ?? 0)) {
        seen.set(key, e);
      }
    }
    return [...seen.values()];
  }, [safeEdges]);

  if (!nodes.length) return null;

  return (
    <div>
      <div className="between" style={{ alignItems: 'center', marginBottom: 'var(--s-2)' }}>
        <h4 className="strong" style={{ fontSize: 'var(--t-sm)', margin: 0 }}>Evidence graph</h4>
        <span className="row gap3 faint mono" style={{ fontSize: 'var(--t-2xs)', alignItems: 'center' }}>
          <span className="row gap1" style={{ alignItems: 'center' }}><i style={{ width: 12, height: 1, background: 'var(--ink-3)', display: 'inline-block' }} />hard edge</span>
          <span className="row gap1" style={{ alignItems: 'center' }}><i style={{ width: 12, height: 0, borderTop: '1px dashed var(--ink-4)', display: 'inline-block' }} />similar</span>
          <span className="row gap1" style={{ alignItems: 'center' }}><i style={{ width: 12, height: 0, borderTop: '1px dotted var(--ink-4)', display: 'inline-block' }} />temporal</span>
        </span>
      </div>

      <div style={{ overflowX: 'auto', border: '1px solid var(--hairline)', borderRadius: 'var(--r)' }}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: 'block' }}>
          <defs>
            <marker id={`${uid}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" fill="var(--ink-3)" />
            </marker>
          </defs>
          {drawnEdges.map((e, i) => {
            const a = pos.get(e.from);
            const b = pos.get(e.to);
            if (!a || !b) return null;
            const dash = dashFor(e.style);
            const opacity = typeof e.opacity === 'number' ? e.opacity : (typeof e.confidence === 'number' ? Math.max(0.35, e.confidence) : 0.8);
            const midX = (a.x + b.x) / 2;
            const midY = (a.y + b.y) / 2;
            return (
              <g key={`${e.from}-${e.to}-${i}`}>
                <line
                  x1={a.x + NODE_W / 2} y1={a.y}
                  x2={b.x - NODE_W / 2} y2={b.y}
                  stroke={edgeColor(e.edge, e.style)}
                  strokeWidth={1.4}
                  strokeDasharray={dash}
                  opacity={opacity}
                  markerEnd={`url(#${uid}-arrow)`}
                />
                <text x={midX} y={midY - 6} textAnchor="middle" fontSize="9.5" fill="var(--ink-4)" fontFamily="var(--mono)">
                  {humanizeEdge(e.edge)}
                </text>
              </g>
            );
          })}
          {nodes.map((n) => {
            const p = pos.get(n.id);
            if (!p) return null;
            const color = intColor(n.integration);
            return (
              <g key={n.id} style={{ cursor: n.ref && onOpenCitation ? 'pointer' : 'default' }} onClick={n.ref && onOpenCitation ? () => onOpenCitation(n.id, n.ref) : undefined}>
                <rect
                  x={p.x - NODE_W / 2} y={p.y - NODE_H / 2}
                  width={NODE_W} height={NODE_H}
                  rx="3"
                  fill="var(--canvas)"
                  stroke="var(--hairline-strong)"
                  strokeWidth="1"
                />
                <rect x={p.x - NODE_W / 2} y={p.y - NODE_H / 2} width="3" height={NODE_H} fill={color} />
                <foreignObject x={p.x - NODE_W / 2 + 9} y={p.y - NODE_H / 2 + 6} width={NODE_W - 16} height={NODE_H - 12}>
                  <div style={{ fontSize: 11, lineHeight: 1.35, color: 'var(--ink-2)', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' }}>
                    {cleanLabel(n.label)}
                  </div>
                </foreignObject>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────── */
export default function CausalChain({ block, onOpenCitation }) {
  if (!block) return null;
  const title = cleanLabel(block.title);
  const reason = cleanLabel(block.reason);
  const citations = Array.isArray(block.citations) ? block.citations.filter(Boolean) : [];

  // The block's confidence (level + score + why) — rendered once, at the end, on
  // the shared chip family. Defensive: only when a level is actually present.
  const conf = block.confidence;
  const confLevel = conf?.level;
  const confLabel = confLevel ? (CONF_LABEL[confLevel] || confLevel) : null;
  const confScore = typeof conf?.score === 'number' ? conf.score : null;
  const hasFoot = !!confLabel || citations.length > 0;

  return (
    <div>
      {title || reason ? (
        <div style={{ marginBottom: 'var(--s-3)' }}>
          {title ? <h3 className="strong" style={{ fontSize: 'var(--t-sm)', margin: 0 }}>{title}</h3> : null}
          {reason ? <p className="muted" style={{ fontSize: 'var(--t-xs)', margin: 'var(--s-1) 0 0' }}>{reason}</p> : null}
        </div>
      ) : null}

      {/* The swimlane ("by source, over time") and the "Step by step" view were
          BOTH removed: the swimlane just restated the main Timeline's chronology,
          and the steps repeated the same long labels — both said what the Evidence
          graph already shows. The DAG alone carries "how it connects". */}
      <CausalDag dag={block.dag} onOpenCitation={onOpenCitation} />

      {/* The consistent "end of block" moment: confidence + provenance, the one
          sanctioned in-block hairline. Mirrors how every other block closes. */}
      {hasFoot ? (
        <div className="row gap2" style={{ alignItems: 'center', flexWrap: 'wrap', marginTop: 'var(--s-3)', paddingTop: 'var(--s-2)', borderTop: '1px solid var(--hairline)' }}>
          {confLabel ? (
            <span className="status mono" title={conf?.why || confLabel} style={{ fontSize: 'var(--t-2xs)' }}>
              {confLabel}
              {confScore != null ? <span className="faint"> {Math.round(confScore * 100)}%</span> : null}
            </span>
          ) : null}
          {citations.length ? (
            <div className="row gap2" style={{ flexWrap: 'wrap' }}>
              {citations.map((ref) => (
                <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
