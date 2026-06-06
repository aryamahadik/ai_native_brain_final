'use client';

/**
 * CausalChain — the detective centerpiece.
 *
 * Renders a `causal_chain` block as a hybrid of three honest views of the SAME
 * verified edges (it never invents a link — everything is drawn from block.lanes
 * / block.dag / block.steps):
 *
 *   1. SWIMLANE  — block.lanes as horizontal lanes (labeled by integration, dot
 *                  in intColor), events placed left→right on a shared time axis.
 *   2. CAUSAL DAG — block.dag drawn as an SVG node-link: nodes colored by
 *                  integration, edges as arrows styled by edge.style
 *                  (solid|dashed|dotted) + edge.opacity, labeled with the
 *                  humanized edge type, evidence_span on hover. Deterministic
 *                  layered layout (longest-path topological order, time tiebreak).
 *   3. STEPS     — block.steps as ordered "from → [edge: span] → to" reveal cards.
 *
 * Apple tokens only; charts/colors via vizTheme. Citations via <CiteChip>. All
 * label text passes through cleanLabel. Tasteful, reduced-motion-safe motion
 * (the global guard collapses every animation/transition; nothing extra needed).
 */

import { useId, useMemo } from 'react';
import { intColor, cleanLabel } from '@/components/viz/vizTheme';
import CiteChip from '../CiteChip';

/* REL_reported_by → "reported by"; SHARED_ENTITY → "shared entity"; etc. */
function humanizeEdge(edge) {
  const raw = String(edge || 'link');
  const stripped = raw.replace(/^REL_/i, '');
  return stripped.replace(/_/g, ' ').toLowerCase();
}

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

/* Locale-independent "Mon D" so the SSR HTML matches the client byte-for-byte
   (toLocaleDateString varies by the runtime's locale → hydration mismatch). */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtAxis = (ms) => {
  if (ms == null) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};

/* ────────────────────────────────────────────────────────────────
   SWIMLANE — lanes on a shared clock.
   ──────────────────────────────────────────────────────────────── */
function Swimlane({ lanes, onOpenCitation }) {
  const rows = Array.isArray(lanes) ? lanes.filter((l) => l && Array.isArray(l.events)) : [];

  // Shared time domain across every event that has a timestamp.
  const { lo, hi, hasTime } = useMemo(() => {
    let mn = Infinity;
    let mx = -Infinity;
    for (const lane of rows) {
      for (const ev of lane.events || []) {
        const t = MS(ev?.time);
        if (t == null) continue;
        if (t < mn) mn = t;
        if (t > mx) mx = t;
      }
    }
    const ok = mn !== Infinity && mx !== -Infinity;
    return { lo: mn, hi: mx, hasTime: ok };
  }, [rows]);

  if (!rows.length) return null;

  const span = hasTime ? Math.max(1, hi - lo) : 1;
  // place an event 0..100% across the axis; undated events pin left.
  const posPct = (iso) => {
    const t = MS(iso);
    if (t == null || !hasTime) return 0;
    return ((t - lo) / span) * 100;
  };

  const loLabel = hasTime ? fmtAxis(lo) : '';
  const hiLabel = hasTime ? fmtAxis(hi) : '';

  return (
    <div className="cc-swim">
      <div className="cc-swim-head">
        <span className="cc-eyebrow">Swimlane</span>
        {hasTime ? (
          <span className="cc-swim-axis">
            <span>{loLabel}</span>
            <span className="cc-swim-axis-line" aria-hidden="true" />
            <span>{hiLabel}</span>
          </span>
        ) : null}
      </div>

      <div className="cc-swim-lanes">
        {rows.map((lane, li) => {
          const color = intColor(lane.integration);
          const events = (lane.events || []).filter(Boolean);
          return (
            <div className="cc-lane" key={`${lane.integration || 'lane'}-${li}`}>
              <div className="cc-lane-label" title={lane.integration || ''}>
                <span className="cc-lane-dot" style={{ background: color }} />
                <span className="cc-lane-name">{cleanLabel(lane.integration) || '—'}</span>
              </div>
              <div className="cc-lane-track">
                <span className="cc-lane-rail" aria-hidden="true" />
                {events.map((ev, ei) => {
                  const left = posPct(ev.time);
                  // keep the bubble inside the track at the extremes
                  const align = left > 72 ? 'flex-end' : left < 6 ? 'flex-start' : 'center';
                  return (
                    <div
                      className="cc-event"
                      key={ev.id || `${li}-${ei}`}
                      style={{ left: `${left}%`, '--cc-ev-i': ei + li }}
                    >
                      <span className="cc-event-dot" style={{ background: color, borderColor: color }} />
                      <div className="cc-event-card" style={{ alignItems: align }}>
                        {ev.time_label ? <span className="cc-event-time">{cleanLabel(ev.time_label)}</span> : null}
                        <span className="cc-event-label" title={cleanLabel(ev.label)}>
                          {cleanLabel(ev.label)}
                        </span>
                        {ev.ref ? (
                          <span className="cc-event-cite">
                            <CiteChip refId={ev.ref} onOpen={onOpenCitation} />
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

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

  // geometry
  const COL_W = 224;
  const ROW_H = 96;
  const PAD_X = 16;
  const PAD_Y = 28;
  const NODE_W = 168;
  const NODE_H = 56;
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
    <div className="cc-dag">
      <div className="cc-dag-head">
        <span className="cc-eyebrow">Causal graph</span>
        <span className="cc-dag-legend">
          <span className="cc-leg"><i className="cc-leg-line cc-leg-solid" />hard edge</span>
          <span className="cc-leg"><i className="cc-leg-line cc-leg-dashed" />similar</span>
          <span className="cc-leg"><i className="cc-leg-line cc-leg-dotted" />temporal</span>
        </span>
      </div>

      <div className="cc-dag-scroll">
        <svg
          className="cc-dag-svg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Causal graph of verified edges"
        >
          <defs>
            <marker
              id={`cc-arrow-${uid}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0,0 L10,5 L0,10 z" fill="var(--ink-4)" />
            </marker>
          </defs>

          {/* edges first, under the nodes */}
          {drawnEdges.map((e, i) => {
            const a = pos.get(e.from);
            const b = pos.get(e.to);
            if (!a || !b) return null;
            const op = typeof e.opacity === 'number' ? Math.max(0.22, Math.min(1, e.opacity)) : 0.55;
            const dash = dashFor(e.style);

            // anchor on the node box edges so the line doesn't pierce the card.
            const sameCol = Math.abs(a.x - b.x) < 1;
            let x1 = a.x;
            let y1 = a.y;
            let x2 = b.x;
            let y2 = b.y;
            if (!sameCol) {
              const dir = b.x > a.x ? 1 : -1;
              x1 = a.x + dir * (NODE_W / 2);
              x2 = b.x - dir * (NODE_W / 2);
            } else {
              const dir = b.y > a.y ? 1 : -1;
              y1 = a.y + dir * (NODE_H / 2);
              y2 = b.y - dir * (NODE_H / 2);
            }

            // gentle cubic so crossing edges read apart
            const mx = (x1 + x2) / 2;
            const d = sameCol
              ? `M ${x1} ${y1} L ${x2} ${y2}`
              : `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
            const lx = (x1 + x2) / 2;
            const ly = (y1 + y2) / 2;

            return (
              <g key={`${e.from}-${e.to}-${e.edge}-${i}`} className="cc-edge" style={{ opacity: op }}>
                <title>{`${humanizeEdge(e.edge)}${e.evidence_span ? ` — ${cleanLabel(e.evidence_span)}` : ''}`}</title>
                <path
                  d={d}
                  fill="none"
                  stroke="var(--ink-4)"
                  strokeWidth="1.5"
                  strokeDasharray={dash}
                  markerEnd={`url(#cc-arrow-${uid})`}
                />
                <text className="cc-edge-label" x={lx} y={ly - 5} textAnchor="middle">
                  {humanizeEdge(e.edge)}
                </text>
              </g>
            );
          })}

          {/* nodes on top */}
          {[...pos.values()].map(({ x, y, node }) => {
            const isEntity = node.type === 'entity' || !node.integration;
            const color = node.integration ? intColor(node.integration) : 'var(--ink-3)';
            const label = cleanLabel(node.label);
            const left = x - NODE_W / 2;
            const top = y - NODE_H / 2;
            return (
              <g key={node.id} className="cc-node">
                <title>{label}</title>
                <foreignObject x={left} y={top} width={NODE_W} height={NODE_H}>
                  <div
                    className={`cc-node-box${isEntity ? ' cc-node-box--entity' : ''}`}
                    style={{ '--cc-node': color }}
                  >
                    <span className="cc-node-top">
                      <span className="cc-node-dot" style={{ background: color }} />
                      <span className="cc-node-kind">
                        {isEntity ? 'entity' : cleanLabel(node.integration)}
                      </span>
                      {node.ref ? <CiteChip refId={node.ref} onOpen={onOpenCitation} /> : null}
                    </span>
                    <span className="cc-node-label" title={label}>{label}</span>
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

/* ────────────────────────────────────────────────────────────────
   STEPS — ordered "from → [edge: span] → to" reveal cards.
   ──────────────────────────────────────────────────────────────── */
function StepCards({ steps, onOpenCitation }) {
  const rows = Array.isArray(steps) ? steps.filter(Boolean) : [];

  // group hops into chains so multiple causal threads read as separate stacks.
  // Kept above the early-return so the hook order stays stable when a report has
  // no steps (Rules of Hooks).
  const chains = useMemo(() => {
    const m = new Map();
    rows.forEach((s, i) => {
      const c = s.chain ?? 0;
      if (!m.has(c)) m.set(c, []);
      m.get(c).push({ s, i });
    });
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [rows]);

  if (!rows.length) return null;

  let globalI = -1;
  return (
    <div className="cc-steps">
      <span className="cc-eyebrow">The chain</span>
      <div className="cc-steps-wrap">
        {chains.map(([cid, hops], ci) => (
          <ol className="cc-chain" key={`chain-${cid}`}>
            {chains.length > 1 ? <li className="cc-chain-tag">Thread {ci + 1}</li> : null}
            {hops.map(({ s }) => {
              globalI += 1;
              const span = cleanLabel(s.evidence_span);
              const isUuidSpan = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(span); // resolved-entity id, not prose
              return (
                <li
                  className="cc-step"
                  key={`${cid}-${s.hop}-${globalI}`}
                  style={{ '--cc-step-i': globalI }}
                >
                  <span className="cc-step-node cc-step-from" title={cleanLabel(s.from_label)}>
                    {cleanLabel(s.from_label) || '—'}
                  </span>
                  <span className={`cc-step-edge cc-step-edge--${s.style || 'solid'}`}>
                    <span className="cc-step-arrow" aria-hidden="true" />
                    <span className="cc-step-edge-name">{humanizeEdge(s.edge)}</span>
                    {span && !isUuidSpan ? (
                      <span className="cc-step-span" title={span}>“{span}”</span>
                    ) : null}
                  </span>
                  <span className="cc-step-node cc-step-to" title={cleanLabel(s.to_label)}>
                    {cleanLabel(s.to_label) || '—'}
                  </span>
                </li>
              );
            })}
          </ol>
        ))}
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

  return (
    <div className="cc">
      <Styles />
      {(title || reason || citations.length) ? (
        <div className="cc-blockhead">
          {title ? <h3 className="rb-block-title">{title}</h3> : null}
          {reason ? <p className="rb-block-reason">{reason}</p> : null}
          {citations.length ? (
            <div className="cc-blockcites">
              {citations.map((ref) => (
                <CiteChip key={ref} refId={ref} onOpen={onOpenCitation} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <Swimlane lanes={block.lanes} onOpenCitation={onOpenCitation} />
      <CausalDag dag={block.dag} onOpenCitation={onOpenCitation} />
      <StepCards steps={block.steps} onOpenCitation={onOpenCitation} />
    </div>
  );
}

/* Scoped styling — report.css is the LEAD's file, so this renderer carries its
   own CSS. Apple tokens only; the global reduced-motion guard collapses every
   animation/transition here automatically. */
function Styles() {
  return (
    <style jsx global>{`
      .cc { display: flex; flex-direction: column; gap: var(--s-5); }
      .cc-blockhead .cc-blockcites { display: flex; flex-wrap: wrap; gap: 2px; margin-top: var(--s-1); }
      .cc-eyebrow {
        display: inline-block;
        font-size: var(--t-2xs);
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--ink-4);
        margin-bottom: var(--s-2);
      }

      /* ── SWIMLANE ───────────────────────────────────────────── */
      .cc-swim {
        border: 1px solid var(--hairline);
        border-radius: var(--r-md);
        background: var(--pearl);
        padding: var(--s-4);
      }
      .cc-swim-head { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); }
      .cc-swim-axis {
        display: inline-flex; align-items: center; gap: var(--s-2);
        font-family: var(--font-mono); font-size: var(--t-2xs); color: var(--ink-3);
        font-feature-settings: 'tnum';
      }
      .cc-swim-axis-line { width: 80px; height: 1px; background: var(--hairline-strong); }
      .cc-swim-lanes { display: flex; flex-direction: column; gap: var(--s-2); margin-top: var(--s-1); }
      .cc-lane { display: grid; grid-template-columns: 96px 1fr; align-items: center; gap: var(--s-3); min-height: 64px; }
      .cc-lane-label { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
      .cc-lane-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
      .cc-lane-name {
        font-size: var(--t-xs); font-weight: 600; color: var(--ink-2);
        text-transform: capitalize; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .cc-lane-track { position: relative; height: 64px; }
      .cc-lane-rail {
        position: absolute; left: 0; right: 0; top: 50%;
        height: 1px; background: var(--hairline); transform: translateY(-0.5px);
      }
      .cc-event {
        position: absolute; top: 50%; transform: translate(-50%, -50%);
        display: flex; flex-direction: column; align-items: center;
        animation: cc-pop var(--dur-2) var(--ease-out) both;
        animation-delay: calc(var(--cc-ev-i, 0) * 40ms);
      }
      .cc-event-dot {
        width: 11px; height: 11px; border-radius: 50%;
        border: 2px solid; box-shadow: 0 0 0 3px var(--pearl);
        position: relative; z-index: 1;
      }
      .cc-event-card {
        position: absolute; bottom: calc(50% + 9px);
        display: flex; flex-direction: column; gap: 2px;
        width: 168px; max-width: 168px;
        background: var(--canvas); border: 1px solid var(--hairline);
        border-radius: var(--r-sm); padding: 6px 8px;
        box-shadow: var(--shadow-product);
      }
      .cc-event-time { font-family: var(--font-mono); font-size: 10px; color: var(--ink-4); font-feature-settings: 'tnum'; }
      .cc-event-label {
        font-size: var(--t-2xs); line-height: 1.4; color: var(--ink-2);
        display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
      }
      .cc-event-cite { margin-top: 1px; }

      /* ── DAG ────────────────────────────────────────────────── */
      .cc-dag { }
      .cc-dag-head { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); flex-wrap: wrap; }
      .cc-dag-legend { display: inline-flex; gap: var(--s-3); }
      .cc-leg { display: inline-flex; align-items: center; gap: 5px; font-size: var(--t-2xs); color: var(--ink-3); }
      .cc-leg-line { width: 18px; height: 0; border-top: 1.5px solid var(--ink-4); }
      .cc-leg-dashed { border-top-style: dashed; }
      .cc-leg-dotted { border-top-style: dotted; }
      .cc-dag-scroll {
        overflow-x: auto; border: 1px solid var(--hairline); border-radius: var(--r-md);
        background:
          radial-gradient(circle at 1px 1px, var(--hairline) 1px, transparent 0) 0 0 / 22px 22px,
          var(--pearl);
        padding: var(--s-2);
      }
      .cc-dag-svg { display: block; }
      .cc-edge { transition: opacity var(--dur-1) var(--ease); }
      .cc-edge:hover { opacity: 1 !important; }
      .cc-edge-label {
        font-size: 9.5px; fill: var(--ink-4);
        font-family: var(--font-mono); letter-spacing: 0.01em;
        paint-order: stroke; stroke: var(--pearl); stroke-width: 3px; stroke-linejoin: round;
      }
      .cc-node-box {
        box-sizing: border-box;
        width: 100%; height: 100%;
        display: flex; flex-direction: column; gap: 3px;
        padding: 6px 9px;
        background: var(--canvas);
        border: 1px solid var(--hairline-strong);
        border-left: 3px solid var(--cc-node);
        border-radius: var(--r-sm);
        box-shadow: var(--shadow-product);
        overflow: hidden;
      }
      .cc-node-box--entity { border-style: dashed; background: var(--sunken); }
      .cc-node-top { display: flex; align-items: center; gap: 5px; min-width: 0; }
      .cc-node-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
      .cc-node-kind {
        font-size: 9.5px; font-weight: 600; letter-spacing: 0.03em; text-transform: uppercase;
        color: var(--ink-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0;
      }
      .cc-node-label {
        font-size: var(--t-2xs); line-height: 1.35; color: var(--ink);
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }

      /* ── STEPS ──────────────────────────────────────────────── */
      .cc-steps { }
      .cc-steps-wrap { display: flex; flex-direction: column; gap: var(--s-4); }
      .cc-chain { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
      .cc-chain-tag { font-size: var(--t-2xs); font-weight: 600; color: var(--ink-4); text-transform: uppercase; letter-spacing: 0.03em; }
      .cc-step {
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: stretch;
        gap: var(--s-2);
        animation: cc-rise var(--dur-2) var(--ease-out) both;
        animation-delay: calc(var(--cc-step-i, 0) * 60ms);
      }
      .cc-step-node {
        display: flex; align-items: center;
        font-size: var(--t-xs); line-height: 1.4; color: var(--ink-2);
        background: var(--pearl); border: 1px solid var(--hairline);
        border-radius: var(--r-sm); padding: 8px 10px;
        overflow: hidden;
      }
      .cc-step-from {
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
      }
      .cc-step-to {
        font-weight: 500; color: var(--ink);
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
      }
      .cc-step-edge {
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        gap: 4px; min-width: 140px; max-width: 220px; padding: 0 var(--s-1); text-align: center;
      }
      .cc-step-arrow {
        position: relative; width: 100%; height: 2px; min-width: 56px;
        background: var(--hairline-strong);
      }
      .cc-step-arrow::after {
        content: ''; position: absolute; right: -1px; top: 50%;
        width: 6px; height: 6px; border-top: 2px solid var(--ink-4); border-right: 2px solid var(--ink-4);
        transform: translateY(-50%) rotate(45deg);
      }
      .cc-step-edge--dashed .cc-step-arrow { background: repeating-linear-gradient(90deg, var(--hairline-strong) 0 6px, transparent 6px 11px); }
      .cc-step-edge--dotted .cc-step-arrow { background: repeating-linear-gradient(90deg, var(--hairline-strong) 0 2px, transparent 2px 6px); }
      .cc-step-edge-name {
        font-family: var(--font-mono); font-size: 10px; font-weight: 600;
        color: var(--accent); letter-spacing: 0.01em;
      }
      .cc-step-span {
        font-size: var(--t-2xs); line-height: 1.4; color: var(--ink-3); font-style: italic;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }

      @keyframes cc-pop {
        from { opacity: 0; transform: translate(-50%, -42%) scale(0.94); }
        to   { opacity: 1; transform: translate(-50%, -50%) scale(1); }
      }
      @keyframes cc-rise {
        from { opacity: 0; transform: translateY(8px); }
        to   { opacity: 1; transform: translateY(0); }
      }
    `}</style>
  );
}
