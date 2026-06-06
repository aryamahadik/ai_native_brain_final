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
   SWIMLANE — every source's events on the same vertical spine.

   The brief's #1 narrow-column bug: with events positioned absolutely on a
   horizontal time axis (left: %), two timestamps that cluster in time — e.g.
   two datadog events five days apart inside an 88-day span — land on top of
   each other and CLIP. The fix is to stop placing cards by horizontal time
   coordinate altogether: each lane stacks its events as a clean vertical list
   on a shared spine (time · dot · wrapping label · cite). Nothing can overlap;
   text wraps instead of truncating; every column aligns at any width.

   Order is deterministic: events within a lane are sorted by timestamp (dated
   first, then undated in source order) — same input → same output, always.
   The shared lo→hi window still rides in the header as the time CONTEXT.
   ──────────────────────────────────────────────────────────────── */
function Swimlane({ lanes, onOpenCitation }) {
  const rows = Array.isArray(lanes) ? lanes.filter((l) => l && Array.isArray(l.events)) : [];

  // Shared time domain across every event that has a timestamp (header context).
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

  const loLabel = hasTime ? fmtAxis(lo) : '';
  const hiLabel = hasTime ? fmtAxis(hi) : '';

  return (
    <div className="cc-swim cc-view">
      <div className="cc-swim-head">
        <h4 className="rb-title rb-title--sub">By source, over time</h4>
        {hasTime && loLabel !== hiLabel ? (
          <span className="cc-swim-axis rb-mono">
            <span>{loLabel}</span>
            <span className="cc-swim-axis-line" aria-hidden="true" />
            <span>{hiLabel}</span>
          </span>
        ) : null}
      </div>

      <div className="cc-swim-lanes">
        {rows.map((lane, li) => {
          const color = intColor(lane.integration);
          // deterministic chronological order; undated sink to the bottom in
          // their original source order (stable since we never re-key on time).
          const events = (lane.events || [])
            .filter(Boolean)
            .map((ev, i) => ({ ev, i }))
            .sort((a, b) => {
              const ta = MS(a.ev.time);
              const tb = MS(b.ev.time);
              if (ta != null && tb != null && ta !== tb) return ta - tb;
              if (ta != null && tb == null) return -1;
              if (ta == null && tb != null) return 1;
              return a.i - b.i;
            })
            .map((x) => x.ev);
          return (
            <div className="cc-lane" key={`${lane.integration || 'lane'}-${li}`}>
              <div className="cc-lane-label" title={lane.integration || ''}>
                <span className="cc-lane-dot" style={{ background: color }} />
                <span className="cc-lane-name">{cleanLabel(lane.integration) || '—'}</span>
                {events.length > 1 ? (
                  <span className="cc-lane-count rb-tnum">{events.length}</span>
                ) : null}
              </div>
              <ol className="cc-lane-events">
                {events.map((ev, ei) => (
                  <li
                    className="cc-event"
                    key={ev.id || `${li}-${ei}`}
                    style={{ '--cc-ev-i': ei + li }}
                  >
                    <span className="cc-event-dot" style={{ background: color }} aria-hidden="true" />
                    <div className="cc-event-body">
                      <div className="cc-event-top">
                        {ev.time_label ? (
                          <span className="cc-event-time">{cleanLabel(ev.time_label)}</span>
                        ) : null}
                        {ev.ref ? (
                          <span className="cc-event-cite">
                            <CiteChip refId={ev.ref} onOpen={onOpenCitation} />
                          </span>
                        ) : null}
                      </div>
                      <span className="cc-event-label">{cleanLabel(ev.label)}</span>
                    </div>
                  </li>
                ))}
              </ol>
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
    <div className="cc-dag cc-view">
      <div className="cc-dag-head">
        <h4 className="rb-title rb-title--sub">Evidence graph</h4>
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
                  <div className="cc-node-box">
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
    <div className="cc-steps cc-view">
      <h4 className="rb-title rb-title--sub">Step by step</h4>
      <div className="cc-steps-wrap">
        {chains.map(([cid, hops], ci) => (
          <ol className="cc-chain" key={`chain-${cid}`}>
            {chains.length > 1 ? <li className="cc-chain-tag">Thread {ci + 1}</li> : null}
            {hops.map(({ s }) => {
              globalI += 1;
              const span = cleanLabel(s.evidence_span);
              const isUuidSpan = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(span); // resolved-entity id, not prose
              const showSpan = span && !isUuidSpan;
              return (
                <li
                  className="cc-step"
                  key={`${cid}-${s.hop}-${globalI}`}
                  style={{ '--cc-step-i': globalI }}
                >
                  {/* A vertical hop: from → [edge] → to, stacked top-to-bottom so
                      nothing clips in a narrow column and every line wraps freely.
                      The connector rail down the left binds the three rows into
                      one hop without a bordered card. */}
                  <span className="cc-step-rail" aria-hidden="true" />
                  <span className="cc-step-node cc-step-from">{cleanLabel(s.from_label) || '—'}</span>
                  <span className={`cc-step-edge cc-step-edge--${s.style || 'solid'}`}>
                    <span className="cc-step-edge-name">{humanizeEdge(s.edge)}</span>
                    {showSpan ? (
                      <span className="cc-step-span" title={span}>“{span}”</span>
                    ) : null}
                  </span>
                  <span className="cc-step-node cc-step-to">{cleanLabel(s.to_label) || '—'}</span>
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

  // The block's confidence (level + score + why) — rendered once, at the end, on
  // the shared chip family. Defensive: only when a level is actually present.
  const conf = block.confidence;
  const confLevel = conf?.level;
  const confLabel = confLevel ? (CONF_LABEL[confLevel] || confLevel) : null;
  const confScore = typeof conf?.score === 'number' ? conf.score : null;
  const hasFoot = !!confLabel || citations.length > 0;

  return (
    <div className="cc">
      <Styles />
      {title || reason ? (
        <div className="cc-blockhead">
          {title ? <h3 className="rb-title">{title}</h3> : null}
          {reason ? <p className="rb-reason">{reason}</p> : null}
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
        <div className="rb-foot">
          {confLabel ? (
            <span
              className={`report-conf-pill report-conf-pill--${confLevel}`}
              title={conf?.why || confLabel}
            >
              {confLabel}
              {confScore != null ? (
                <span className="cc-conf-pct"> {Math.round(confScore * 100)}%</span>
              ) : null}
            </span>
          ) : null}
          {citations.length ? (
            <div className="cc-foot-cites">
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

/* Scoped styling — report.css is the LEAD's file, so this renderer carries its
   own CSS. Apple tokens only; the global reduced-motion guard collapses every
   animation/transition here automatically. */
function Styles() {
  return (
    <style jsx global>{`
      .cc { display: flex; flex-direction: column; gap: var(--s-7); }
      .cc-blockhead { display: flex; flex-direction: column; gap: var(--s-1); }

      /* Each of the three views is one quiet movement of the same case file:
         a sentence-case sub-heading (shared .rb-title--sub demotes it to --ink-2,
         systematically — every in-block sub-heading shares that one rule) over its
         content, spaced with whitespace — no eyebrow, no box, no rule between them.
         The view→content gap (--s-4) is wider than the swimlane-row gap so the
         heading reads as the parent, while the 48px .cc gap parts the three views
         generously (the brief's loudest note: be generous between sections). */
      .cc-view { display: flex; flex-direction: column; gap: var(--s-4); }

      /* The footer pill's percentage echoes the shell conf-pill: quieter, tnum. */
      .cc-conf-pct { opacity: 0.72; font-variant-numeric: tabular-nums; }
      .cc-foot-cites { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); }

      /* ── SWIMLANE (stacked spine — never overlaps) ──────────────
         No absolute time placement: each lane stacks its events vertically on a
         shared spine, so clustered timestamps simply stack instead of clipping.
         Lanes are parted by whitespace; the dot-spine IS the only structure. */
      .cc-swim-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-3); flex-wrap: wrap; }
      .cc-swim-axis {
        display: inline-flex; align-items: center; gap: var(--s-2);
        font-size: var(--t-2xs); color: var(--ink-4);
      }
      .cc-swim-axis-line { width: 56px; height: 1px; background: var(--hairline-strong); }
      .cc-swim-lanes { display: flex; flex-direction: column; gap: var(--s-5); }

      /* a lane = its label row + a vertical event list. */
      .cc-lane { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
      .cc-lane-label { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
      .cc-lane-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
      .cc-lane-name {
        font-size: var(--t-xs); font-weight: 600; color: var(--ink-2);
        text-transform: capitalize; letter-spacing: 0.01em;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;
      }
      .cc-lane-count {
        font-size: var(--t-2xs); font-weight: 600; color: var(--ink-4);
        background: var(--sunken); border-radius: var(--r-pill);
        min-width: 17px; height: 16px; padding: 0 5px;
        display: inline-flex; align-items: center; justify-content: center; flex: none;
      }

      /* the vertical event list — a hairline spine threads the dots; each event
         is a row with generous vertical rhythm so nothing reads cramped. The
         list is inset by the lane-label dot width so events sit under the source. */
      .cc-lane-events {
        list-style: none; margin: 0;
        padding: 0 0 0 2px;
        display: flex; flex-direction: column; gap: var(--s-3);
        position: relative;
      }
      /* the spine: a single hairline behind the dots, threaded through the dot
         centre (2px list pad + 4.5px to the centre of the 9px dot column). */
      .cc-lane-events::before {
        content: ''; position: absolute; top: 9px; bottom: 9px;
        left: 6px; width: 1px; background: var(--hairline);
      }
      .cc-event {
        position: relative;
        display: grid; grid-template-columns: 9px 1fr; align-items: start;
        gap: var(--s-3);
        animation: cc-rise var(--dur-2) var(--ease-out) both;
        animation-delay: calc(var(--cc-ev-i, 0) * 45ms);
      }
      .cc-event-dot {
        width: 9px; height: 9px; border-radius: 50%;
        box-shadow: 0 0 0 3px var(--canvas);
        margin-top: 5px; position: relative; z-index: 1; flex: none;
      }
      .cc-event-body { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
      .cc-event-top { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; min-width: 0; }
      /* the per-event time pin — mono/tnum, held at the --t-2xs floor. */
      .cc-event-time {
        font-family: var(--font-mono); font-size: var(--t-2xs);
        color: var(--ink-4); font-feature-settings: 'tnum'; white-space: nowrap;
      }
      .cc-event-label {
        font-size: var(--t-xs); line-height: 1.5; color: var(--ink-2);
        overflow-wrap: anywhere;
        display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
      }
      .cc-event-cite { display: inline-flex; }

      /* ── DAG ────────────────────────────────────────────────── */
      .cc-dag-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-2) var(--s-3); flex-wrap: wrap; }
      .cc-dag-legend { display: inline-flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); }
      .cc-leg { display: inline-flex; align-items: center; gap: 5px; font-size: var(--t-2xs); color: var(--ink-3); white-space: nowrap; }
      .cc-leg-line { width: 18px; height: 0; border-top: 1.5px solid var(--ink-4); }
      .cc-leg-dashed { border-top-style: dashed; }
      .cc-leg-dotted { border-top-style: dotted; }
      /* The DAG sits directly on the canvas — no card, no dotted-grid fill. The
         node-link drawing itself + the edge encoding carry the structure. It
         scrolls horizontally in a narrow column; -webkit-overflow-scrolling for
         momentum, and overscroll-behavior so the page doesn't rubber-band. */
      .cc-dag-scroll {
        overflow-x: auto;
        overscroll-behavior-x: contain;
        -webkit-overflow-scrolling: touch;
        padding: var(--s-1) 0 var(--s-2);
        /* stay WITHIN the report column — no full-bleed negative margin that
           pokes past the content edge (the scroll affordance lives inside). */
        margin: 0;
        max-width: 100%;
      }
      .cc-dag-svg { display: block; }
      .cc-edge { transition: opacity var(--dur-1) var(--ease); }
      .cc-edge:hover { opacity: 1 !important; }
      /* SVG edge label — mono graph token, held at the app's smallest sanctioned
         size (--t-2xs) so it never dips below the type floor. */
      .cc-edge-label {
        font-size: var(--t-2xs); fill: var(--ink-4);
        font-family: var(--font-mono); letter-spacing: 0.01em;
        paint-order: stroke; stroke: var(--canvas); stroke-width: 3px; stroke-linejoin: round;
      }
      /* The DAG node outline is LOAD-BEARING — this is a node-link diagram, the box
         IS the node — so it stays (unlike the step view, which drops its boxes). But
         it whispers: --hairline-soft, not the full hairline, so the drawing reads as
         quiet structure, never boxed chrome. Within the node, structure still comes
         from the integration dot + whitespace, never a colored stripe or fill; entity
         nodes share the outline and recede via their muted dot. */
      .cc-node-box {
        box-sizing: border-box;
        width: 100%; height: 100%;
        display: flex; flex-direction: column; gap: 3px;
        padding: 7px 10px;
        background: var(--canvas);
        box-shadow: inset 0 0 0 1px var(--hairline-soft);
        border-radius: var(--r-sm);
        overflow: hidden;
      }
      .cc-node-top { display: flex; align-items: center; gap: 5px; min-width: 0; }
      .cc-node-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
      .cc-node-kind {
        font-size: var(--t-2xs); line-height: 1.2; font-weight: 600; letter-spacing: 0.02em;
        color: var(--ink-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0;
        text-transform: capitalize;
      }
      .cc-node-label {
        font-size: var(--t-2xs); line-height: 1.35; color: var(--ink);
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }

      /* ── STEPS (vertical hops — wrap freely, never clip) ────────
         The old 3-column grid (from | edge | to) squeezed every label into a
         third of a ~440px track and clipped. Each hop now stacks top-to-bottom:
         from → [edge + span] → to, every line free to wrap. A hairline rail down
         the left binds the three rows into one hop without a bordered card. */
      .cc-steps-wrap { display: flex; flex-direction: column; gap: var(--s-5); }
      .cc-chain { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-4); }
      /* a true micro-eyebrow (only to split multiple threads) — matches .eyebrow. */
      .cc-chain-tag { font-size: var(--t-2xs); font-weight: 600; color: var(--ink-4); text-transform: uppercase; letter-spacing: 0.06em; }
      .cc-step {
        position: relative;
        display: flex; flex-direction: column;
        gap: var(--s-2);
        padding-left: var(--s-4);
        animation: cc-rise var(--dur-2) var(--ease-out) both;
        animation-delay: calc(var(--cc-step-i, 0) * 60ms);
      }
      /* the connector rail — one hairline binding from→edge→to (no box chrome). */
      .cc-step-rail {
        position: absolute; left: 3px; top: 4px; bottom: 4px; width: 1px;
        background: var(--hairline);
      }
      /* from/to endpoints carry NO resting box (the brief reserves the
         inset-hairline for active state and rejects "a box around every element").
         from = quiet --ink-2; to = the resolved endpoint, a touch darker/heavier. */
      .cc-step-node {
        font-size: var(--t-xs); line-height: 1.5; color: var(--ink-2);
        overflow-wrap: anywhere;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .cc-step-to { font-weight: 600; color: var(--ink); }
      /* the edge band: the predicate token + its verbatim span, indented a hair
         and led by a small caret so the eye reads "...via this link...". */
      .cc-step-edge {
        display: flex; flex-direction: column; gap: 3px;
        padding-left: var(--s-3); position: relative;
      }
      .cc-step-edge::before {
        content: ''; position: absolute; left: 0; top: 6px;
        width: 5px; height: 5px; border-right: 1.5px solid var(--ink-4); border-bottom: 1.5px solid var(--ink-4);
        transform: rotate(45deg);
      }
      /* dashed/dotted edge styles tint the caret quieter so weak links read soft. */
      .cc-step-edge--dashed::before, .cc-step-edge--dotted::before { opacity: 0.6; }
      /* The edge token (the predicate "shared entity" / "references"). The mono
         treatment already marks it as a graph token, so it reads as a quiet caption
         in --ink-3 — accent stays reserved for the CiteChips / links in the block
         (the brief: accent for actions/links/focus, never decorative text). */
      .cc-step-edge-name {
        font-family: var(--font-mono); font-size: var(--t-2xs); font-weight: 600;
        color: var(--ink-3); letter-spacing: 0.01em; text-transform: lowercase;
      }
      /* the verbatim source span — quoted (the “…” marks it verbatim), quiet ink;
         no italic (quotes already signal the quote — italic + quotes reads canned). */
      .cc-step-span {
        font-size: var(--t-2xs); line-height: 1.5; color: var(--ink-3);
        overflow-wrap: anywhere;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }

      @keyframes cc-rise {
        from { opacity: 0; transform: translateY(8px); }
        to   { opacity: 1; transform: translateY(0); }
      }
    `}</style>
  );
}
