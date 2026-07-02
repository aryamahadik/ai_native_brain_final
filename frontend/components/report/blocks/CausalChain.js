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
    <div >
      <div >
        <h4 >By source, over time</h4>
        {hasTime && loLabel !== hiLabel ? (
          <span >
            <span>{loLabel}</span>
            <span  aria-hidden="true" />
            <span>{hiLabel}</span>
          </span>
        ) : null}
      </div>

      <div >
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
            <div  key={`${lane.integration || 'lane'}-${li}`}>
              <div  title={lane.integration || ''}>
                <span   />
                <span >{cleanLabel(lane.integration) || ''}</span>
                {events.length > 1 ? (
                  <span >{events.length}</span>
                ) : null}
              </div>
              <ol >
                {events.map((ev, ei) => (
                  <li
                    
                    key={ev.id || `${li}-${ei}`}
                    
                  >
                    <span   aria-hidden="true" />
                    <div >
                      <div >
                        {ev.time_label ? (
                          <span >{cleanLabel(ev.time_label)}</span>
                        ) : null}
                        {ev.ref ? (
                          <span >
                            <CiteChip refId={ev.ref} onOpen={onOpenCitation} />
                          </span>
                        ) : null}
                      </div>
                      <span >{cleanLabel(ev.label)}</span>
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
    <div >
      <div >
        <h4 >Evidence graph</h4>
        <span >
          <span ><i  />hard edge</span>
          <span ><i  />similar</span>
          <span ><i  />temporal</span>
        </span>
      </div>

      <div >
        <></>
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
    <div >
      <h4 >Step by step</h4>
      <div >
        {chains.map(([cid, hops], ci) => (
          <ol  key={`chain-${cid}`}>
            {chains.length > 1 ? <li >Thread {ci + 1}</li> : null}
            {hops.map(({ s }) => {
              globalI += 1;
              const span = cleanLabel(s.evidence_span);
              const isUuidSpan = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(span); // resolved-entity id, not prose
              const showSpan = span && !isUuidSpan;
              return (
                <li
                  
                  key={`${cid}-${s.hop}-${globalI}`}
                  
                >
                  {/* A vertical hop: from → [edge] → to, stacked top-to-bottom so
                      nothing clips in a narrow column and every line wraps freely.
                      The connector rail down the left binds the three rows into
                      one hop without a bordered card. */}
                  <span  aria-hidden="true" />
                  <span >{cleanLabel(s.from_label) || ''}</span>
                  <span >
                    <span >{humanizeEdge(s.edge)}</span>
                    {showSpan ? (
                      <span  title={span}>“{span}”</span>
                    ) : null}
                  </span>
                  <span >{cleanLabel(s.to_label) || ''}</span>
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
    <div >
{title || reason ? (
        <div >
          {title ? <h3 >{title}</h3> : null}
          {reason ? <p >{reason}</p> : null}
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
        <div >
          {confLabel ? (
            <span
              
              title={conf?.why || confLabel}
            >
              {confLabel}
              {confScore != null ? (
                <span > {Math.round(confScore * 100)}%</span>
              ) : null}
            </span>
          ) : null}
          {citations.length ? (
            <div >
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

