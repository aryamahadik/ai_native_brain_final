'use client';

/**
 * CausalChain — the COMPACT relationship graphic ("how it connects").
 *
 * THE REPETITION FIX. The prose already narrates the chain in words; this block
 * must NOT re-list the same signal-text snippets (the user's complaint: "the
 * evidence graph just repeats the prose"). So it renders the STRUCTURE only —
 * who connects to whom, by which grounded edge — as a small SVG node-link
 * diagram that reads SMALLER and lighter than a paragraph of body text:
 *
 *   • SIGNAL nodes (have an integration + a cite ref, but their `label` is the
 *     full prose snippet) collapse to a tiny chip: integration dot · integration
 *     name · cite chip. The prose snippet is DROPPED from the face — it's the
 *     repetition — and kept only on hover (title) for the curious; the cite chip
 *     is the click-through to the full claim.
 *   • ENTITY nodes (`v2.2.1v`, a person — short real names, NOT prose) show that
 *     name: it's the structural glue the diagram exists to surface, and it never
 *     duplicates the prose.
 *
 *   Edges: arrows styled by edge.style (solid|dashed|dotted) + edge.opacity,
 *   labeled with the humanized edge type (REFERENCES / SHARED_ENTITY / …) in
 *   --ink-3 (legible, never accent), evidence_span on hover. Deterministic
 *   layered layout (longest-path topological order, time tiebreak); every
 *   coordinate snapped to a crisp integer pixel. Parallel predicates between the
 *   same pair are fanned apart so their labels don't collide. Fits the narrow
 *   column or scrolls horizontally — never clips, never a void.
 *
 * It never invents a link — every node/edge is drawn straight from `block.dag`.
 * Apple tokens only; colors via vizTheme. Citations via <CiteChip>. All label
 * text passes through cleanLabel. The drawing is static (no per-node motion) —
 * the section shell handles the reveal; the SVG renders byte-identical SSR↔client.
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

/* Entity-name face for a node chip: word-boundary truncation so a long entity
   name (a person, a service) fits the small chip without ever ending mid-word
   (mirrors the graph explorer's shortLabel hygiene). Defensive on empty/short. */
function truncFace(s, max = 22) {
  const t = String(s || '').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.55 ? cut.slice(0, sp) : cut).trim()}…`;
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

/* How far a pill label is lifted above its edge point. Folded into the canvas
   PAD_Y so a label on a top-row edge is never clipped by the viewBox. */
const LABEL_LIFT = 4;

/* ────────────────────────────────────────────────────────────────
   DAG — deterministic layered layout, SVG node-link. This is the SOLE
   view of the block now: the swimlane ("by source, over time") and the
   "Step by step" reveal both restated what this graph already shows and
   were removed. The node-link drawing alone carries "how it connects".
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

  // geometry — COMPACT. The nodes are now small chips (no prose snippet), so the
  // boxes shrink hard and the whole diagram reads smaller than a body paragraph.
  // The column pitch is widened enough that an edge label (a small pill) sits in
  // open space between two columns instead of crowding the next node — and the
  // row pitch is opened so edges that converge on one hub node fan into clear
  // air. The canvas scrolls horizontally in a narrow column.
  const COL_W = 196;
  const ROW_H = 74;
  const PAD_X = 6;
  const PAD_Y = 22;
  const NODE_W = 112;
  const NODE_H = 34;
  const maxRows = Math.max(1, ...layers.map((d) => byLayer.get(d).length));

  // Each column is vertically CENTERED within the tallest column so the graph
  // reads as a converging flow (roots → cause). The centering offset is snapped
  // to a clean half-row and every coordinate is rounded to an integer pixel:
  // a half-pixel cx/cy is the quiet "uncertainty" — a box that looks a touch
  // off / blurry. Crisp integer coords make every node sit on a deliberate grid.
  const pos = new Map();
  layers.forEach((d, col) => {
    const colNodes = byLayer.get(d);
    const n = colNodes.length;
    const offset = Math.round(((maxRows - n) / 2) * 2) / 2; // snap to half-row
    colNodes.forEach((node, row) => {
      const cx = Math.round(PAD_X + col * COL_W + NODE_W / 2);
      const cy = Math.round(PAD_Y + (offset + row) * ROW_H + NODE_H / 2);
      pos.set(node.id, { x: cx, y: cy, node });
    });
  });

  const width = PAD_X * 2 + Math.max(1, layers.length) * COL_W - (COL_W - NODE_W);
  const height = PAD_Y * 2 + maxRows * ROW_H - (ROW_H - NODE_H);

  return {
    pos, safeEdges,
    width: Math.max(width, NODE_W + PAD_X * 2),
    height: Math.max(height, NODE_H + PAD_Y * 2),
    NODE_W, NODE_H,
  };
}

function CausalDag({ dag, onOpenCitation }) {
  const nodes = Array.isArray(dag?.nodes) ? dag.nodes.filter((n) => n && n.id) : [];
  const edges = Array.isArray(dag?.edges) ? dag.edges.filter((e) => e && e.from && e.to) : [];
  const uid = useId().replace(/[:]/g, '');

  const layout = useMemo(() => layoutDag(nodes, edges), [nodes, edges]);

  const { pos, safeEdges, width, height, NODE_W, NODE_H } = layout;

  // collapse duplicate edges for a clean drawing — keying UNDIRECTED on the
  // node-pair + predicate so a relationship the backend recorded both ways
  // (A assigned_to B AND B assigned_to A) draws ONCE, not as two stacked labels
  // (the "uncertain duplication" read). Keep the richest (highest confidence/
  // opacity) representative, preserving ITS direction for the arrowhead — never
  // invent. Then FAN whatever genuinely-distinct predicates remain on the same
  // pair (e.g. "reported by" AND "mentions"): each gets a signed lane index so
  // its curve + label bow clear of its sibling instead of overlapping.
  // NB: kept above the early-return so the hook order is stable when a report
  // arrives with an empty dag (Rules of Hooks).
  const drawnEdges = useMemo(() => {
    const seen = new Map();
    for (const e of safeEdges) {
      const pair = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
      const key = `${pair}|${e.edge}`;
      const prev = seen.get(key);
      if (!prev || (e.confidence ?? e.opacity ?? 0) > (prev.confidence ?? prev.opacity ?? 0)) {
        seen.set(key, e);
      }
    }
    // deterministic draw order (stable across SSR↔client): by pair, then label.
    const list = [...seen.values()].sort((p, q) => {
      const pp = p.from < p.to ? `${p.from}|${p.to}` : `${p.to}|${p.from}`;
      const qq = q.from < q.to ? `${q.from}|${q.to}` : `${q.to}|${q.from}`;
      return pp === qq ? String(p.edge).localeCompare(String(q.edge)) : pp.localeCompare(qq);
    });
    // count siblings per undirected node-pair, then fan them symmetrically.
    const pairTotal = new Map();
    for (const e of list) {
      const pk = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
      pairTotal.set(pk, (pairTotal.get(pk) || 0) + 1);
    }
    const pairSeen = new Map();
    return list.map((e) => {
      const pk = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
      const total = pairTotal.get(pk) || 1;
      const k = pairSeen.get(pk) || 0;
      pairSeen.set(pk, k + 1);
      // symmetric lane index centred on 0: 0; -0.5,+0.5; -1,0,+1 …
      const lane = total > 1 ? k - (total - 1) / 2 : 0;
      // along-edge slot for the label: when a pair carries siblings, push each
      // sibling's label to a DIFFERENT point along the edge (not all at the
      // midpoint) so the two pills never stack on the same coordinate. Single
      // edges keep their label centred. Spread is symmetric around t=0.5.
      const labelT = total > 1
        ? 0.5 + (k - (total - 1) / 2) * (0.34 / total)
        : 0.5;
      return { ...e, lane, labelT };
    });
  }, [safeEdges]);

  if (!nodes.length) return null;

  // Only legend the edge STYLES actually drawn — a key for an absent style is
  // noise (and bloats this compact figure). Most graphs are all hard edges, so
  // the legend then collapses to one quiet entry (or vanishes when only one
  // style is present and it's the obvious solid). Deterministic from the data.
  const styleSet = new Set(
    drawnEdges.map((e) => (e.style === 'dashed' || e.style === 'dotted' ? e.style : 'solid')),
  );
  const showLegend = styleSet.size > 1; // a single uniform style needs no key

  // Per-edge text labels collide when several DIFFERENT edges converge on one hub
  // node (a person every signal "mentions", say) — the same-pair fan can't help
  // cross-pair convergence. So when the graph is crowded — any node of degree >=3,
  // or more than 4 drawn edges — DROP the inline edge labels and name the
  // relationship vocabulary ONCE in a compact key instead. The arrows still carry
  // the structure; hover still gives the exact type per edge. A small, simple
  // graph keeps its clean inline labels.
  const degree = new Map();
  for (const e of drawnEdges) {
    degree.set(e.from, (degree.get(e.from) || 0) + 1);
    degree.set(e.to, (degree.get(e.to) || 0) + 1);
  }
  const crowded = drawnEdges.length > 4 || [...degree.values()].some((d) => d >= 3);
  const showEdgeLabels = !crowded;
  const edgeTypeList = crowded
    ? [...new Set(drawnEdges.map((e) => humanizeEdge(e.edge)))].slice(0, 6)
    : [];

  return (
    <div className="cc-dag cc-view">
      {/* No internal "Evidence graph" heading — the woven lead-in already
          introduces this figure (and in the standalone report the section title
          does). A quiet one-line key carries the edge-STYLE encoding (only when
          styles mix) and, for a crowded graph, the relationship VOCABULARY (since
          the colliding inline labels are dropped). An all-solid simple graph shows
          nothing here — no orphaned chrome. */}
      {(showLegend || edgeTypeList.length > 0) ? (
        <div className="cc-dag-legend">
          {edgeTypeList.length > 0 ? (
            <span className="cc-dag-types">
              {edgeTypeList.map((t) => (
                <span key={t} className="cc-type-chip">{t}</span>
              ))}
            </span>
          ) : null}
          {showLegend ? (
            <span className="cc-dag-styles">
              {styleSet.has('solid') ? (
                <span className="cc-leg"><i className="cc-leg-line cc-leg-solid" />hard edge</span>
              ) : null}
              {styleSet.has('dashed') ? (
                <span className="cc-leg"><i className="cc-leg-line cc-leg-dashed" />similar</span>
              ) : null}
              {styleSet.has('dotted') ? (
                <span className="cc-leg"><i className="cc-leg-line cc-leg-dotted" />temporal</span>
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}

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

            // FAN siblings: bow the control point perpendicular to the edge by
            // the lane index so parallel predicates (and their labels) separate
            // cleanly instead of stacking on one line. 22px per lane pulls the
            // two curves (and their pills) well apart on a hub-converging pair
            // without crossing into a neighbour. The perpendicular is taken in a
            // CANONICAL orientation (always from the lexicographically-smaller
            // node toward the larger) so the two directions of one pair (A→B and
            // B→A) bow to OPPOSITE sides — otherwise the normal flips with the
            // edge direction and both labels land on the same point.
            const lane = e.lane || 0;
            const bow = lane * 22;
            const mx0 = (x1 + x2) / 2;
            const my0 = (y1 + y2) / 2;
            const canon = e.from < e.to; // true → endpoints already in canon order
            const cdx = (canon ? x2 - x1 : x1 - x2);
            const cdy = (canon ? y2 - y1 : y1 - y2);
            const len = Math.hypot(cdx, cdy) || 1;
            const nx = -cdy / len;
            const ny = cdx / len;
            const cxp = mx0 + nx * bow;
            const cyp = my0 + ny * bow;
            const d = bow === 0 && sameCol
              ? `M ${x1} ${y1} L ${x2} ${y2}`
              : `M ${x1} ${y1} Q ${cxp} ${cyp} ${x2} ${y2}`;
            // label rides the quadratic at the edge's assigned slot (labelT) —
            // siblings on one pair sit at DIFFERENT points so their pills don't
            // stack. B(t) = (1-t)²P0 + 2(1-t)t·C + t²P2 (the path is the same Q).
            const t = typeof e.labelT === 'number' ? e.labelT : 0.5;
            const mt = 1 - t;
            const lx = mt * mt * x1 + 2 * mt * t * cxp + t * t * x2;
            const ly = mt * mt * y1 + 2 * mt * t * cyp + t * t * y2;

            const text = humanizeEdge(e.edge);
            return (
              <g key={`${e.from}-${e.to}-${e.edge}-${i}`} className="cc-edge" style={{ opacity: op }}>
                <title>{`${text}${e.evidence_span ? ` — ${cleanLabel(e.evidence_span)}` : ''}`}</title>
                <path
                  d={d}
                  fill="none"
                  stroke="var(--ink-4)"
                  strokeWidth="1.5"
                  strokeDasharray={dash}
                  markerEnd={`url(#cc-arrow-${uid})`}
                />
                {/* The label as a small PILL on a subtle background — so where
                    two edges still pass close, the pill occludes the line and
                    its neighbour and the text stays legible (no bare-text
                    collisions). A foreignObject lets the pill size to its text
                    and round cleanly; it's centred on the curve point + nudged
                    up. width/height are generous + overflow visible so a longer
                    predicate ("shared entity") is never clipped. */}
                {showEdgeLabels ? (
                  <foreignObject
                    className="cc-edge-label-fo"
                    x={lx - 60}
                    y={ly - 9 - LABEL_LIFT}
                    width="120"
                    height="18"
                  >
                    <div className="cc-edge-label-wrap">
                      <span className="cc-edge-label">{text}</span>
                    </div>
                  </foreignObject>
                ) : null}
              </g>
            );
          })}

          {/* nodes on top — COMPACT chips. A signal shows its integration + cite
             (NOT its prose label — that's the repetition); an entity shows its
             short real name (the structural glue). Either way the full text rides
             on the title for the curious, and the cite chip is the click-through. */}
          {[...pos.values()].map(({ x, y, node }) => {
            const isEntity = node.type === 'entity' || !node.integration;
            const color = node.integration ? intColor(node.integration) : 'var(--ink-3)';
            const fullLabel = cleanLabel(node.label);
            // entity face = its name; signal face = the integration (the prose
            // snippet is intentionally dropped). Truncate the face only — never
            // mid-word — so a long entity name fits the small chip.
            const face = isEntity
              ? truncFace(fullLabel)
              : (cleanLabel(node.integration) || 'signal');
            const left = x - NODE_W / 2;
            const top = y - NODE_H / 2;
            return (
              <g key={node.id} className="cc-node">
                <title>{fullLabel || face}</title>
                <foreignObject x={left} y={top} width={NODE_W} height={NODE_H}>
                  <div
                    className="cc-node-box"
                    data-kind={isEntity ? 'entity' : 'signal'}
                  >
                    <span className="cc-node-dot" style={{ background: color }} />
                    <span className="cc-node-face" title={fullLabel || face}>{face}</span>
                    {node.ref ? (
                      <span className="cc-node-cite">
                        <CiteChip refId={node.ref} onOpen={onOpenCitation} />
                      </span>
                    ) : null}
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
/* The cause→effect NARRATIVE (Phase 4 ccb) — NOT a repeat of the DAG's labels: it leads
   with the plain-English MECHANISM of each link and an honesty marker (asserted vs merely
   correlational), plus the counter-evidence. The DAG shows WHO connects; this says WHY/HOW
   and how sure. Rendered only when the backend assembled a grounded chain. */
function shortNode(s) {
  const t = cleanLabel(s || '');
  return t.length > 48 ? `${t.slice(0, 47)}…` : t;
}

function CausalNarrative({ narr, onOpenCitation }) {
  const steps = Array.isArray(narr?.steps) ? narr.steps : [];
  const counter = Array.isArray(narr?.counter_evidence) ? narr.counter_evidence : [];
  if (!steps.length && !counter.length) return null;
  return (
    <div className="cc-narr">
      {narr.story ? <p className="cc-narr-story">{narr.story}</p> : null}
      {steps.map((s, i) => (
        <div className="cc-narr-step" key={i}>
          <span className={`cc-narr-dot cc-narr-dot--${s.kind === 'hard' ? 'hard' : 'corr'}`} aria-hidden="true" />
          <div className="cc-narr-body">
            <div className="cc-narr-head">
              <span className="cc-narr-nodes">{shortNode(s.from?.label)}<span className="cc-narr-arrow"> → </span>{shortNode(s.to?.label)}</span>
              {s.kind !== 'hard' ? <span className="cc-narr-tag">correlational</span> : null}
              {(s.cites || []).filter(Boolean).map((r) => (
                <CiteChip key={r} refId={r} onOpen={onOpenCitation} />
              ))}
            </div>
            <div className="cc-narr-mech">{s.mechanism || s.relation}</div>
          </div>
        </div>
      ))}
      {counter.length ? (
        <div className="cc-narr-counter">
          <span className="cc-narr-counter-h">What could break this</span>
          {counter.map((c, i) => (
            <div className="cc-narr-counter-row" key={i}>{cleanLabel(c.note || c)}</div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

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

  // Does the graph actually have anything to draw? CausalDag returns null on an
  // empty/absent dag — without this guard the block would render a lonely head +
  // a footer hairline floating over a void (the exact "off-feeling empty space"
  // the brief rejects). When there is no graph AND no head AND no foot, render
  // nothing at all; when there's no graph but a head/foot, the --s-4 gap closes
  // cleanly because the empty <CausalDag/> contributes no box.
  const hasGraph = Array.isArray(block.dag?.nodes) && block.dag.nodes.some((n) => n && n.id);
  if (!hasGraph && !title && !reason && !hasFoot) return null;

  return (
    <div className="cc">
      <Styles />
      {/* No block title/reason render: the woven lead-in is the title now (and
          the standalone report section supplies its own header). The graphic
          carries "how it connects" on its own. `title`/`reason` are still read
          above solely for the empty-state guard. */}

      {/* The swimlane ("by source, over time") and the "Step by step" view were
          BOTH removed: the swimlane just restated the main Timeline's chronology,
          and the steps repeated the same long labels — both said what the Evidence
          graph already shows. The DAG alone carries "how it connects". */}
      <CausalDag dag={block.dag} onOpenCitation={onOpenCitation} />

      {/* Phase 4: the cause→effect narrative (mechanism + asserted/correlational + counter-
          evidence) — only when the backend assembled a grounded chain. */}
      {block.narrative ? <CausalNarrative narr={block.narrative} onOpenCitation={onOpenCitation} /> : null}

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
      /* Only the Evidence graph remains (the swimlane + step views were removed
         as redundant; the internal heading + block title/reason were removed too
         — the woven lead-in / report section title introduce the figure now). So
         the block is now ONE movement: the graph and its closing footer, parted
         by a single deliberate --s-4 rhythm. No floating air; the graph IS the
         block. */
      .cc { display: flex; flex-direction: column; gap: var(--s-4); }

      /* The graph view: an optional one-line edge-style legend sits a tight --s-3
         above the drawing — close enough to read as one captioned figure, never a
         caption marooned over a void. With no legend (the common all-solid case)
         the view is just the drawing, and the gap collapses cleanly. */
      .cc-view { display: flex; flex-direction: column; gap: var(--s-3); }

      /* The footer pill's percentage echoes the shell conf-pill: quieter, tnum. */
      .cc-conf-pct { opacity: 0.72; font-variant-numeric: tabular-nums; }
      .cc-foot-cites { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); }

      /* ── cause→effect narrative (Phase 4): mechanism + asserted/correlational honesty.
         Compact + prose-aligned; leads with the mechanism, not repeated labels. ── */
      .cc-narr { display: flex; flex-direction: column; gap: var(--s-2); }
      .cc-narr-story { margin: 0 0 var(--s-1); color: var(--ink-2); font-size: var(--t-sm, 13px); line-height: 1.45; }
      .cc-narr-step { display: flex; gap: var(--s-2); align-items: flex-start; }
      .cc-narr-dot { flex: 0 0 auto; width: 8px; height: 8px; border-radius: 50%; margin-top: 5px; }
      .cc-narr-dot--hard { background: var(--accent, #3b6cff); box-shadow: 0 0 0 3px var(--accent-soft, rgba(59,108,255,0.14)); }
      .cc-narr-dot--corr { background: transparent; box-shadow: inset 0 0 0 1.5px var(--ink-3); }
      .cc-narr-body { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .cc-narr-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); }
      .cc-narr-nodes { font-size: var(--t-xs, 12px); color: var(--ink-2); font-weight: 560; }
      .cc-narr-arrow { color: var(--ink-3); }
      .cc-narr-tag {
        font-size: var(--t-2xs); color: var(--ink-3); padding: 0 6px; border-radius: var(--r-pill);
        background: var(--pearl); box-shadow: inset 0 0 0 1px var(--hairline-soft); white-space: nowrap;
      }
      .cc-narr-mech { font-size: var(--t-sm, 13px); color: var(--ink-1, var(--ink-2)); line-height: 1.4; }
      .cc-narr-counter {
        margin-top: var(--s-1); padding-top: var(--s-2); border-top: 1px solid var(--hairline-soft);
        display: flex; flex-direction: column; gap: 3px;
      }
      .cc-narr-counter-h { font-size: var(--t-2xs); text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink-3); }
      .cc-narr-counter-row { font-size: var(--t-xs, 12px); color: var(--ink-2); line-height: 1.4; }

      /* ── DAG ────────────────────────────────────────────────── */
      /* The trust legend — a quiet one-line key shown ONLY when the graph mixes
         edge styles (most graphs are all-solid → it's absent). It sits on the
         prose left edge; the .cc-view --s-3 gap parts it from the drawing, so
         it reads as a small caption, never floating chrome. */
      .cc-dag-legend { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
      /* the relationship VOCABULARY key (shown for a crowded graph, in place of
         colliding inline labels): small quiet mono chips, never accent. */
      .cc-dag-types { display: inline-flex; flex-wrap: wrap; gap: 4px; }
      .cc-type-chip {
        display: inline-flex; align-items: center; white-space: nowrap;
        padding: 1px 7px; border-radius: var(--r-pill);
        background: var(--pearl); box-shadow: inset 0 0 0 1px var(--hairline-soft);
        font-size: var(--t-2xs); line-height: 1.4; color: var(--ink-3);
        font-family: var(--font-mono); letter-spacing: 0.01em;
      }
      .cc-dag-styles { display: inline-flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); }
      .cc-leg { display: inline-flex; align-items: center; gap: 6px; font-size: var(--t-2xs); color: var(--ink-3); white-space: nowrap; }
      .cc-leg-line { width: 18px; height: 0; border-top: 1.5px solid var(--ink-3); }
      .cc-leg-dashed { border-top-style: dashed; }
      .cc-leg-dotted { border-top-style: dotted; }
      /* The DAG sits directly on the canvas — no card, no dotted-grid fill. The
         node-link drawing itself + the edge encoding carry the structure. It
         scrolls horizontally ONLY when it can't fit (overflow-x:auto with the SVG
         block-level + max-content), so a graph that fits leaves no floating gutter
         and a wide one scrolls cleanly. overscroll-behavior stops page rubber-band;
         no top/bottom padding — OUR --s-3 view gap above + the foot below own the
         vertical rhythm, so there's zero dead air around the drawing. */
      .cc-dag-scroll {
        overflow-x: auto;
        overscroll-behavior-x: contain;
        -webkit-overflow-scrolling: touch;
        /* stay WITHIN the report column — no full-bleed negative margin that
           pokes past the content edge (the scroll affordance lives inside). */
        margin: 0;
        max-width: 100%;
      }
      /* the svg keeps its NATURAL width so it never scales its node text below
         the legibility floor. The global \`svg { max-width: 100% }\` would shrink
         it to the column (squishing the 11px labels to ~8px) — override that so a
         graph wider than the column scrolls cleanly inside .cc-dag-scroll instead,
         and a graph that fits sits at full size with no scrollbar. flex-shrink:0
         stops a flex parent from compressing it either. */
      .cc-dag-svg { display: block; max-width: none; flex: none; }
      .cc-edge { transition: opacity var(--dur-1) var(--ease); }
      .cc-edge:hover { opacity: 1 !important; }
      /* edge label as a tiny PILL (foreignObject) — the overlap fix. A subtle
         --canvas fill + --hairline-soft ring lifts the text off the lines AND
         off any neighbouring label it passes near, so converging edges around a
         hub stay legible instead of colliding into mush. The fO box is wide +
         overflow-visible so a longer predicate is never clipped; the pill
         hugs its text (inline-flex, auto width) and centres on the edge point.
         Mono graph token at --ink-3 — never accent, never the too-faint --ink-4. */
      .cc-edge-label-fo { overflow: visible; }
      .cc-edge-label-wrap {
        display: flex; align-items: center; justify-content: center;
        width: 100%; height: 100%; overflow: visible;
      }
      .cc-edge-label {
        display: inline-flex; align-items: center; white-space: nowrap;
        padding: 1px 5px; border-radius: var(--r-pill);
        background: var(--canvas);
        box-shadow: inset 0 0 0 1px var(--hairline-soft);
        font-size: var(--t-2xs); line-height: 1.3; color: var(--ink-3);
        font-family: var(--font-mono); letter-spacing: 0.01em;
      }
      /* The DAG node is now a COMPACT single-row chip — the box IS the node (this
         is a node-link diagram) but it whispers: --hairline-soft, not the full
         hairline, so the drawing reads as quiet structure, never boxed chrome.
         One tidy row: dot · face · cite. Structure comes from the integration dot
         + whitespace, never a colored fill. An entity chip recedes a touch (pearl
         fill, mono face) so the SIGNAL→ENTITY→SIGNAL glue reads at a glance. */
      .cc-node-box {
        box-sizing: border-box;
        width: 100%; height: 100%;
        display: flex; align-items: center; gap: 5px;
        padding: 0 8px;
        background: var(--canvas);
        box-shadow: inset 0 0 0 1px var(--hairline-soft);
        border-radius: var(--r-sm);
        overflow: hidden;
      }
      /* entity chip = the structural glue; a quiet pearl fill + a stronger hairline
         set it apart from the integration signal chips without any accent color. */
      .cc-node-box[data-kind='entity'] {
        background: var(--pearl);
        box-shadow: inset 0 0 0 1px var(--hairline);
      }
      .cc-node-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
      /* the chip face: a signal's integration name, or an entity's short name.
         One line, ellipsis on overflow, never wraps (the chip is small). */
      .cc-node-face {
        font-size: var(--t-2xs); line-height: 1.2; color: var(--ink); font-weight: 500;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0;
      }
      /* a signal chip's face is its integration → capitalize + quieter ink, so the
         entity NAMES (the actual nouns) read as the prominent text in the diagram. */
      .cc-node-box[data-kind='signal'] .cc-node-face {
        text-transform: capitalize; color: var(--ink-2); font-weight: 600; letter-spacing: 0.01em;
      }
      .cc-node-box[data-kind='entity'] .cc-node-face {
        font-family: var(--font-mono); letter-spacing: 0;
      }
      .cc-node-cite { flex: none; display: inline-flex; }
    `}</style>
  );
}
