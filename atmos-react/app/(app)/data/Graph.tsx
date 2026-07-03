"use client";
/* VALIDATION GRAPH — the standalone KG explorer, ported from app/js/views/graph.js.
   Large SVG graph (a core "problem" node ringed by entity / signal / KG layers) +
   a node-inspector rail with layer toggles and stats. Embedded as a mode of the
   Data screen (the reference registered it as its own w.VIEWS.graph route; here it
   renders in-place when the Data page's viz is switched to the explorer). */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/Icon";
import { Switch, useToast } from "@/components/atmos-ui";
import {
  getValidationGraph, GRAPH_COL, type GraphEdge, type GraphKind, type GraphNode,
} from "@/lib/data/data";

type Placed = GraphNode & { x: number; y: number; r: number };
type LayerFilter = Record<Exclude<GraphKind, "core">, boolean>;

/** Ring layout — core at centre, each kind on its own radius (mirrors graph.js layout). */
function layout(nodes: GraphNode[], W: number, H: number): Placed[] {
  const cx = W / 2, cy = H / 2;
  const rings: Record<Exclude<GraphKind, "core">, GraphNode[]> = { entity: [], signal: [], kg: [] };
  nodes.forEach((n) => { if (n.kind !== "core") rings[n.kind].push(n); });
  const radii = { entity: Math.min(W, H) * 0.22, signal: Math.min(W, H) * 0.36, kg: Math.min(W, H) * 0.47 };
  const out: Placed[] = [];
  const core = nodes.find((n) => n.kind === "core");
  if (core) out.push({ ...core, x: cx, y: cy, r: core.r ?? 30 });
  (Object.keys(rings) as Exclude<GraphKind, "core">[]).forEach((k, ri) => {
    rings[k].forEach((n, i) => {
      const a = (i / rings[k].length) * Math.PI * 2 + ri * 0.6;
      out.push({
        ...n, x: cx + Math.cos(a) * radii[k], y: cy + Math.sin(a) * radii[k],
        r: n.r ?? (k === "signal" ? 13 : 16),
      });
    });
  });
  return out;
}

export default function Graph({ ctxLabel, onClearCtx }: { ctxLabel?: string; onClearCtx?: () => void }) {
  const toast = useToast();
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [filter, setFilter] = useState<LayerFilter>({ entity: true, signal: true, kg: true });

  const canvasRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 700, h: 460 });

  useEffect(() => { getValidationGraph().then((g) => { setNodes(g.nodes); setEdges(g.edges); }); }, []);

  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth || 700, h: el.clientHeight || 460 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const placed = useMemo(() => layout(nodes, size.w, size.h), [nodes, size]);
  const byId = useMemo(() => Object.fromEntries(placed.map((n) => [n.id, n])), [placed]);

  const selNode = sel ? nodes.find((n) => n.id === sel) ?? null : null;

  /** Neighbours of the selected node (dim everything else). */
  const nbr = useMemo(() => {
    const s = new Set<string>();
    if (sel) edges.forEach(([a, b]) => { if (a === sel) s.add(b); if (b === sel) s.add(a); });
    return s;
  }, [sel, edges]);

  const visible = placed.filter((n) => n.kind === "core" || filter[n.kind as Exclude<GraphKind, "core">]);
  const visIds = new Set(visible.map((n) => n.id));

  const edgesOf = useCallback(
    (id: string) => edges.filter(([a, b]) => a === id || b === id),
    [edges],
  );

  return (
    <div className="split" style={{ minHeight: "calc(var(--vh100) - 52px)" }}>
      <div className="split__main">
        <div className="view__pad" style={{ padding: "16px 20px 0", maxWidth: "none" }}>
          {ctxLabel && (
            <div className="ctxbar" style={{ marginBottom: 10 }}>
              <span className="row gap2">
                <Icon name="share" size={14} />
                <span className="faint" style={{ fontSize: "var(--t-xs)" }}>Graph filtered to</span>{" "}
                <b className="strong">{ctxLabel}</b>
              </span>
              <button className="btn btn--sm btn--ghost" onClick={onClearCtx}>Clear</button>
            </div>
          )}
          <div className="phead" style={{ marginBottom: 10 }}>
            <div className="phead__title">
              <div className="eyebrow">KNOWLEDGE GRAPH</div>
              <h1 style={{ fontSize: 24 }}>Validation graph</h1>
            </div>
            <div className="row gap2">
              <button className="btn btn--sm" onClick={() => setSel(null)}>
                <Icon name="target" size={13} />Fit
              </button>
              <button className="btn btn--sm" onClick={() => toast(`Exporting graph · ${nodes.length} nodes, ${edges.length} edges`, { kind: "accent" })}>
                <Icon name="upload" size={13} />Export
              </button>
            </div>
          </div>
        </div>

        <div ref={canvasRef} style={{ flex: 1, position: "relative", minHeight: 420 }}>
          <svg width="100%" height="100%" viewBox={`0 0 ${size.w} ${size.h}`} style={{ position: "absolute", inset: 0 }}>
            {edges
              .filter(([a, b]) => visIds.has(a) && visIds.has(b))
              .map(([a, b], i) => {
                const p = byId[a], q = byId[b];
                if (!p || !q) return null;
                const on = !!sel && (a === sel || b === sel);
                return (
                  <line key={i} x1={p.x} y1={p.y} x2={q.x} y2={q.y}
                    stroke={on ? "var(--accent)" : "var(--hairline)"} strokeWidth={on ? 2 : 1.3} />
                );
              })}
            {visible.map((n) => {
              const dim = !!sel && n.id !== sel && !nbr.has(n.id) && n.kind !== "core";
              const fill = n.kind === "core" ? GRAPH_COL.core : n.id === sel ? GRAPH_COL[n.kind] : "var(--over)";
              const isHot = n.kind === "core" || n.id === sel;
              return (
                <g key={n.id} className="gnode" style={{ cursor: "pointer", opacity: dim ? 0.3 : 1, transition: "opacity .2s" }}
                  onClick={() => setSel(n.id)}>
                  <circle cx={n.x} cy={n.y} r={n.r} fill={fill} stroke={GRAPH_COL[n.kind]} strokeWidth={isHot ? 0 : 1.6} />
                  <text x={n.x} y={n.kind === "core" ? n.y + 4 : n.y + n.r + 12} textAnchor="middle"
                    fontFamily="var(--mono)" fontSize={9.5} fill={n.kind === "core" ? "#fff" : "var(--text-2)"}>
                    {n.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <aside className="split__rail split__rail--wide">
        {selNode ? (
          <div className="rail-sec fade-in">
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              {selNode.kind === "core" ? "PROBLEM" : selNode.kind.toUpperCase()}
            </div>
            <h3 style={{ fontSize: "var(--t-subtitle)", marginBottom: 10 }}>{selNode.label}</h3>
            <div className="row gap4" style={{ marginBottom: 14 }}>
              <div className="col gap1">
                <span className="metric__label">Grounding</span>
                <span className="num strong" style={{ fontSize: 17, color: "var(--accent)" }}>
                  {selNode.kind === "core" ? "0.74" : "0.68"}
                </span>
              </div>
              <div className="col gap1">
                <span className="metric__label">Edges</span>
                <span className="num strong" style={{ fontSize: 17 }}>{edgesOf(selNode.id).length}</span>
              </div>
            </div>
            <div className="field">
              <span className="label">Connected to</span>
              <div className="tchip-row">
                {edgesOf(selNode.id).map(([a, b], i) => {
                  const otherId = a === selNode.id ? b : a;
                  const nn = nodes.find((n) => n.id === otherId);
                  return <span key={i} className="tchip">{nn?.label ?? otherId}</span>;
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="rail-sec">
            <div className="empty" style={{ padding: "32px 12px" }}>
              <div className="empty__icon"><Icon name="node" size={20} /></div>
              <p style={{ fontSize: "var(--t-xs)" }}>Click any node to inspect its grounded edges and confidence.</p>
            </div>
          </div>
        )}

        <div className="rail-sec">
          <div className="rail-sec__h"><span className="eyebrow">LAYERS</span></div>
          {([["entity", "Entities"], ["signal", "Live signals"], ["kg", "KG nodes"]] as [Exclude<GraphKind, "core">, string][]).map(([k, lbl]) => (
            <label key={k} className="row between" style={{ padding: "6px 0", cursor: "pointer" }}>
              <span className="status" style={{ fontSize: "var(--t-xs)" }}>
                <span className="dot" style={{ background: GRAPH_COL[k] }} />{lbl}
              </span>
              <Switch checked={filter[k]} onChange={(v) => setFilter((f) => ({ ...f, [k]: v }))} />
            </label>
          ))}
        </div>

        <div className="rail-sec">
          <div className="rail-sec__h"><span className="eyebrow">STATS</span></div>
          {([["Nodes", String(nodes.length)], ["Edges", String(edges.length)], ["Avg grounding", "0.63"]] as [string, string][]).map(([k, v], i) => (
            <div key={i} className="row between" style={{ fontSize: "var(--t-xs)", color: "var(--text-2)", padding: "4px 0" }}>
              <span>{k}</span>
              <span className="mono" style={k === "Avg grounding" ? { color: "var(--accent)" } : undefined}>{v}</span>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
