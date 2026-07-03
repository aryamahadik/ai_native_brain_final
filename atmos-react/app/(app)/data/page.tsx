"use client";
/* DATA — Knowledge surface. Faithful port of app/js/views/data.js (Nodes + Scrapes)
   with the embedded graph modes. Two Sections (Nodes / Scrapes), each toggling
   between a full-bleed table (.tbl--flush) and a clustered "Validation graph". The
   node drawer's "Open in validation graph" opens the standalone KG explorer
   (./Graph.tsx, ported from app/js/views/graph.js) as the `explore` viz mode.

   The contextual filter rail lives in ./Subnav.tsx and shares this page's state via
   the URL query string (./useDataState) — see Subnav's note on shell registration. */
import { Suspense, useEffect, useMemo, useState } from "react";
import Icon from "@/components/Icon";
import { Avatar, BrandLogo, Chip, Drawer, Segmented, Select, useFileViewer, useToast } from "@/components/atmos-ui";
import {
  EXTRACTS, getKnowledgeNodes, getScrapes, SCST, SRC, STAGES, STATUS_MAP, TYPE_COL, TYPES,
  type KnowledgeNode, type Scrape,
} from "@/lib/data/data";
import { activeFilterCount, FILTERS, labelFor, passes, type FilterKey } from "./filters";
import { useDataState, type Viz } from "./useDataState";
import { buildClusterGraph, type ClusterItem, GRAPH_H, GRAPH_W } from "./clusterGraph";
import Graph from "./Graph";

/* domain → icon (data.js DOMAINICON) */
const DOMAIN_ICON: Record<string, string> = { Revenue: "card", Reliability: "activity", Compliance: "flag", Product: "grid" };
const confCls = (c: number) => (c >= 0.7 ? "ini-conf__n--ready" : c < 0.5 ? "ini-conf__n--low" : "");
const nodeRadius = (n: { conns: number }) => 7 + Math.min(18, (n.conns || 1) * 0.6);
const scrapeRadius = (n: { recs: number }) => 8 + Math.min(18, Math.sqrt(n.recs || 1) * 0.9);

export default function DataPage() {
  return (
    <Suspense fallback={null}>
      <DataScreen />
    </Suspense>
  );
}

function DataScreen() {
  const toast = useToast();
  const { state, patch, toggleFilter, clearFilters } = useDataState();
  const [nodes, setNodes] = useState<KnowledgeNode[]>([]);
  const [scrapes, setScrapes] = useState<Scrape[]>([]);
  const [nodeDrawer, setNodeDrawer] = useState<KnowledgeNode | null>(null);
  const [runDrawer, setRunDrawer] = useState<Scrape | null>(null);

  useEffect(() => {
    getKnowledgeNodes().then(setNodes);
    getScrapes().then(setScrapes);
  }, []);

  if (state.viz === "explore") {
    return <Graph ctxLabel={nodeDrawer?.label} onClearCtx={() => patch({ viz: "table" })} />;
  }
  if (state.tab === "scrapes") {
    return (
      <ScrapesView
        scrapes={scrapes} state={state} patch={patch} toast={toast}
        onOpen={setRunDrawer} runDrawer={runDrawer} closeRun={() => setRunDrawer(null)}
      />
    );
  }
  return (
    <NodesView
      nodes={nodes} state={state} patch={patch} toggleFilter={toggleFilter} clearFilters={clearFilters}
      toast={toast} onOpen={setNodeDrawer} nodeDrawer={nodeDrawer} closeNode={() => setNodeDrawer(null)}
      openExplorer={() => patch({ viz: "explore" })}
    />
  );
}

/* ------------------------------------------------------------- shared bits -- */
function VizToggle({ value, onChange }: { value: Viz; onChange: (v: Viz) => void }) {
  return (
    <span style={{ marginRight: 2 }}>
      <Segmented<Viz>
        value={value === "explore" ? "graph" : value}
        onChange={onChange}
        items={[
          { value: "table", label: <><Icon name="grid" size={13} />Table</> },
          { value: "graph", label: <><Icon name="share" size={13} />Validation graph</> },
        ]}
      />
    </span>
  );
}

/* ============================================================================
   NODES
   ============================================================================ */
function NodesView({
  nodes, state, patch, toggleFilter, clearFilters, toast, onOpen, nodeDrawer, closeNode, openExplorer,
}: {
  nodes: KnowledgeNode[];
  state: ReturnType<typeof useDataState>["state"];
  patch: ReturnType<typeof useDataState>["patch"];
  toggleFilter: ReturnType<typeof useDataState>["toggleFilter"];
  clearFilters: ReturnType<typeof useDataState>["clearFilters"];
  toast: ReturnType<typeof useToast>;
  onOpen: (n: KnowledgeNode) => void;
  nodeDrawer: KnowledgeNode | null;
  closeNode: () => void;
  openExplorer: () => void;
}) {
  const active = activeFilterCount(state.filters);

  const rows = useMemo(() => {
    const list = nodes.filter((n) => passes(n, state.filters, state.q));
    return list.sort((a, b) => {
      if (state.sort === "conns") return b.conns - a.conns;
      if (state.sort === "conf") return b.conf - a.conf;
      return String(a.label).localeCompare(String(b.label));
    });
  }, [nodes, state.filters, state.q, state.sort]);

  return (
    <div className="view__pad view__pad--wide" style={{ paddingBottom: 0 }}>
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">KNOWLEDGE GRAPH</div>
          <h1>Data</h1>
          <div className="phead__sub">
            <span className="num">{nodes.length}</span><span>validated nodes</span>
            <span>·</span><span>{SRC.length} sources</span>
          </div>
        </div>
        <div className="row gap2">
          <button className="btn" onClick={() => toast(`Exporting ${rows.length} nodes as CSV…`, { kind: "accent" })}>
            <Icon name="upload" size={14} />Export
          </button>
        </div>
      </div>

      <div className="filterbar">
        <VizToggle value={state.viz} onChange={(v) => patch({ viz: v })} />
        <div className="search grow" style={{ maxWidth: 300, position: "relative" }}>
          <Icon name="search" size={14} />
          <input className="input" placeholder="Search nodes, tags, steward…" value={state.q}
            onChange={(e) => patch({ q: e.target.value })} />
          {state.q && (
            <button className="btn btn--icon btn--ghost btn--sm" title="Clear search" style={{ marginLeft: -4 }}
              onClick={() => patch({ q: "" })}><Icon name="x" size={12} /></button>
          )}
        </div>
        {active > 0 && (
          <button className="btn btn--sm btn--ghost" style={{ whiteSpace: "nowrap" }} onClick={clearFilters}>
            <Icon name="x" size={12} />Clear {active}
          </button>
        )}
        {state.viz !== "graph" && (
          <div className="row gap2" style={{ alignItems: "center" }}>
            <span className="faint" style={{ fontSize: "var(--t-xs)" }}>Sort</span>
            <div style={{ width: 168 }}>
              <Select size="sm" value={state.sort} onChange={(v) => patch({ sort: v })}
                options={[
                  { value: "name", label: "Name (A–Z)" },
                  { value: "conns", label: "Most connected" },
                  { value: "conf", label: "Highest confidence" },
                ]} />
            </div>
          </div>
        )}
        <span className="faint mono" style={{ fontSize: "var(--t-xs)", marginLeft: "auto" }}>
          {rows.length} of {nodes.length}{state.viz === "graph" ? " · graph" : ""}
        </span>
      </div>

      {active > 0 && (
        <div className="row gap2" style={{ flexWrap: "wrap", margin: "0 0 8px" }}>
          {FILTERS.flatMap((F) =>
            state.filters[F.key].map((v) => (
              <Chip key={F.key + ":" + v} mono onRemove={() => toggleFilter(F.key, v)}
                style={{ cursor: "pointer" }} title="Remove filter">
                {labelFor(F.key as FilterKey, v)}
              </Chip>
            )),
          )}
        </div>
      )}

      {state.viz === "graph" ? (
        <NodesGraph rows={rows} onOpen={onOpen} />
      ) : rows.length === 0 ? (
        <div className="empty" style={{ padding: "60px 12px", textAlign: "center" }}>
          <div className="empty__icon"><Icon name="db" size={22} /></div>
          <p>{active || state.q ? "No nodes match these filters." : "No knowledge-graph data yet."}</p>
          <p className="faint" style={{ fontSize: "var(--t-xs)" }}>
            {active || state.q ? "Try clearing a filter or the search." : "Connect integrations to populate the graph."}
          </p>
        </div>
      ) : (
        <table className="tbl tbl--flush" style={{ marginTop: 2 }}>
          <thead>
            <tr>
              <th>Node</th><th>Type</th><th>Status</th><th>Source</th><th>Domain</th>
              <th>Steward</th><th>Connections</th><th>Confidence</th><th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((n) => {
              const ty = TYPES.find((t) => t[0] === n.type)!;
              const st = STATUS_MAP[n.status];
              return (
                <tr key={n.id} style={{ cursor: "pointer" }} onClick={() => onOpen(n)}>
                  <td>
                    <div className="ini-name">
                      <span className="ini-name__t" style={{ fontSize: "var(--t-sm)" }}>{n.label}</span>
                      <span className="mono faint" style={{ fontSize: "var(--t-micro)" }}>{n.id}{n.pii ? " · PII" : ""}</span>
                    </div>
                  </td>
                  <td><span className="status" style={{ fontSize: "var(--t-xs)" }}><span className="dot" style={{ background: ty[2] }} />{ty[1]}</span></td>
                  <td><span className="status" style={{ fontSize: "var(--t-xs)" }}><span className="dot" style={{ background: st[2] }} />{st[1]}</span></td>
                  <td><span className="row gap2" style={{ fontSize: "var(--t-xs)" }}><BrandLogo name={n.source} size={16} /><span className="muted">{n.source}</span></span></td>
                  <td><span className="row gap2 muted" style={{ fontSize: "var(--t-xs)" }}><span style={{ color: "var(--ink-3)", display: "inline-flex" }}><Icon name={DOMAIN_ICON[n.domain] || "grid"} size={15} /></span>{n.domain}</span></td>
                  <td><span className="row gap2" style={{ fontSize: "var(--t-xs)" }}><Avatar name={n.steward} size="sm" /><span className="muted">{n.steward}</span></span></td>
                  <td className="td-num muted">{n.conns}</td>
                  <td>
                    <div className="ini-conf">
                      <span className={`ini-conf__n ${confCls(n.conf)}`} style={{ fontSize: 13 }}>{n.conf.toFixed(2)}</span>
                      <span className="bar" style={{ width: 40 }}><span className="bar__fill" style={{ width: `${n.conf * 100}%` }} /></span>
                    </div>
                  </td>
                  <td className="mono faint" style={{ fontSize: "var(--t-xs)" }}>{n.updated} ago</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <NodeDrawer node={nodeDrawer} onClose={closeNode} openExplorer={openExplorer} />
    </div>
  );
}

/* ---- Nodes validation graph (clustered by source, coloured by type, sized by conns) ---- */
function NodesGraph({ rows, onOpen }: { rows: KnowledgeNode[]; onOpen: (n: KnowledgeNode) => void }) {
  const byId = useMemo(() => Object.fromEntries(rows.map((n) => [n.id, n])), [rows]);
  const items: ClusterItem[] = rows.map((n) => {
    const ty = TYPES.find((t) => t[0] === n.type)!;
    return {
      id: n.id, label: n.label, group: n.source, weight: n.conns, ring: ty[2], brand: n.source,
      title: `${n.label} · ${ty[1]} · ${n.source} · ${n.conns} connections`, radius: nodeRadius(n),
    };
  });
  if (!rows.length) {
    return <GraphEmpty msg="No nodes match these filters." hint="The graph shares the table’s type, source & search filters — clear one to see nodes." />;
  }
  const legend = TYPES.map((t) => (
    <span key={t[0]} className="status" style={{ fontSize: "var(--t-micro)" }}><span className="dot" style={{ background: t[2] }} />{t[1]}</span>
  ));
  return (
    <GraphShell legend={legend} caption="size = connections · edges = shared source" items={items}
      onClick={(id) => { const n = byId[id]; if (n) onOpen(n); }} logoSize={(r) => Math.round(r * 1.6)} />
  );
}

/* ============================================================================
   SCRAPES
   ============================================================================ */
function ScrapesView({
  scrapes, state, patch, toast, onOpen, runDrawer, closeRun,
}: {
  scrapes: Scrape[];
  state: ReturnType<typeof useDataState>["state"];
  patch: ReturnType<typeof useDataState>["patch"];
  toast: ReturnType<typeof useToast>;
  onOpen: (r: Scrape) => void;
  runDrawer: Scrape | null;
  closeRun: () => void;
}) {
  const list = useMemo(() => scrapes.filter((r) => {
    if (state.target && r.target !== state.target) return false;
    if (state.q && `${r.target}${r.id}${r.by}${r.scope}`.toLowerCase().indexOf(state.q.toLowerCase()) < 0) return false;
    return true;
  }), [scrapes, state.target, state.q]);

  const ok = scrapes.filter((r) => r.status === "ok").length;
  const run = scrapes.filter((r) => r.status === "running").length;
  const err = scrapes.filter((r) => r.status === "error").length;

  return (
    <div className="view__pad view__pad--wide" style={{ paddingBottom: 0 }}>
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">WEB SCRAPES</div>
          <h1>Data</h1>
          <div className="phead__sub">
            <span className="status"><span className="dot dot--success" />{ok} complete</span>
            <span>·</span><span className="status"><span className="dot dot--accent" />{run} crawling</span>
            <span>·</span><span className="status"><span className="dot dot--danger" />{err} blocked</span>
          </div>
        </div>
        <div className="row gap2">
          <button className="btn btn--accent btn--pill" onClick={() => toast("New web scrape — paste a URL + schedule (prototype)", { kind: "accent" })}>
            <Icon name="plus" size={14} />New scrape
          </button>
        </div>
      </div>

      <div className="filterbar">
        <VizToggle value={state.viz} onChange={(v) => patch({ viz: v })} />
        <div className="search grow" style={{ maxWidth: 300 }}>
          <Icon name="search" size={14} />
          <input className="input" placeholder="Search scrapes…" value={state.q} onChange={(e) => patch({ q: e.target.value })} />
        </div>
        {state.target && (
          <Chip mono onRemove={() => patch({ target: "" })}><Icon name="globe" size={12} />{state.target}</Chip>
        )}
        <span className="faint" style={{ fontSize: "var(--t-xs)", marginLeft: "auto" }}>
          External web crawls — connected tools are <a href="/integrations" className="link">sources in Integrations</a>
        </span>
      </div>

      {state.viz === "graph" ? (
        <ScrapesGraph rows={list} onOpen={onOpen} />
      ) : (
        <table className="tbl tbl--flush" style={{ marginTop: 2 }}>
          <thead>
            <tr><th>Scrape</th><th>URL</th><th>Run by</th><th>Pages</th><th>Records</th><th>Status</th><th>When</th></tr>
          </thead>
          <tbody>
            {list.map((r) => {
              const st = SCST[r.status];
              return (
                <tr key={r.id} style={{ cursor: "pointer" }} onClick={() => onOpen(r)}>
                  <td>
                    <span className="row gap2">
                      <BrandLogo name={r.target} size={18} />
                      <span className="ini-name">
                        <span className="ini-name__t" style={{ fontSize: "var(--t-sm)" }}>{r.target}</span>
                        <span className="mono faint" style={{ fontSize: "var(--t-micro)" }}>{r.scope.toUpperCase()} · {r.id}</span>
                      </span>
                    </span>
                  </td>
                  <td className="mono muted" style={{ fontSize: "var(--t-xs)", maxWidth: 230, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.url.trim()}</td>
                  <td className="muted" style={{ fontSize: "var(--t-xs)" }}>{r.by}</td>
                  <td className="td-num mono muted">{r.pages}</td>
                  <td className="td-num mono">{r.rows ? r.rows.toLocaleString() : "—"}</td>
                  <td><span className="status" style={{ fontSize: "var(--t-xs)" }}><span className={`dot dot--${st[0]}`} />{st[1]}</span></td>
                  <td className="mono faint" style={{ fontSize: "var(--t-xs)" }}>{r.when === "now" ? "now" : r.when + " ago"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <ScrapeDrawer run={runDrawer} onClose={closeRun} toast={toast} />
    </div>
  );
}

/* ---- Scrapes validation graph (clustered by scope, coloured by status, sized by records) ---- */
function ScrapesGraph({ rows, onOpen }: { rows: Scrape[]; onOpen: (r: Scrape) => void }) {
  const byId = useMemo(() => Object.fromEntries(rows.map((r) => [r.id, r])), [rows]);
  const items: ClusterItem[] = rows.map((r) => {
    const col = "var(--" + (SCST[r.status] ? SCST[r.status][0] : "accent") + ")";
    return {
      id: r.id, label: r.target, group: r.scope, weight: r.rows, ring: col, brand: r.target,
      title: `${r.target} · ${r.scope} · ${r.rows ? r.rows.toLocaleString() + " records" : "no records yet"}`,
      radius: scrapeRadius({ recs: r.rows }),
    };
  });
  if (!rows.length) {
    return <GraphEmpty msg="No scrapes match this filter." hint="The graph shares the Targets filter & search — clear them to see every crawl." />;
  }
  const legend = ([["success", "Complete"], ["accent", "Crawling"], ["danger", "Blocked"]] as [string, string][]).map(([tone, lbl]) => (
    <span key={tone} className="status" style={{ fontSize: "var(--t-micro)" }}><span className="dot" style={{ background: `var(--${tone})` }} />{lbl}</span>
  ));
  return (
    <GraphShell legend={legend} caption="size = records · edges = shared scope" items={items}
      onClick={(id) => { const r = byId[id]; if (r) onOpen(r); }} logoSize={(r) => Math.round(r * 1.6)} />
  );
}

/* ---- shared graph shell (clustered SVG canvas, ported from data.js gShell/gGlyph/gEdges) ---- */
function GraphShell({ items, legend, caption, onClick, logoSize }: {
  items: ClusterItem[]; legend: React.ReactNode; caption: string;
  onClick: (id: string) => void; logoSize: (r: number) => number;
}) {
  const { nodes, links } = useMemo(() => buildClusterGraph(items), [items]);
  return (
    <div style={{
      position: "relative", marginTop: 2, border: "1px solid var(--hairline)", borderRadius: "var(--r-lg)", overflow: "hidden",
      background: "radial-gradient(circle at 50% 42%,color-mix(in srgb,var(--accent) 5%,transparent),transparent 60%),var(--bg-elev)",
    }}>
      <svg width="100%" viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`} style={{ display: "block", height: "auto", maxHeight: "calc(var(--vh100) - 320px)", minHeight: 360 }}>
        {links.map((l, i) => (
          <line key={i} x1={l.s.x.toFixed(1)} y1={l.s.y.toFixed(1)} x2={l.t.x.toFixed(1)} y2={l.t.y.toFixed(1)}
            stroke={l.rel === "backbone" ? "var(--accent)" : "var(--hairline)"} strokeWidth={l.rel === "backbone" ? 1.6 : 1.2}
            strokeOpacity={l.rel === "backbone" ? 0.5 : 1} />
        ))}
        {nodes.map((n) => {
          const r = n.radius, d = r * 2;
          const ls = logoSize(r);
          return (
            <g key={n.id} className="gnode" style={{ cursor: "pointer" }} onClick={() => onClick(n.id)}>
              <circle cx={n.x.toFixed(1)} cy={n.y.toFixed(1)} r={(r + 1.5).toFixed(1)} fill="var(--bg)" stroke={n.ring} strokeWidth={2.4}>
                <title>{n.title}</title>
              </circle>
              <foreignObject x={(n.x - r).toFixed(1)} y={(n.y - r).toFixed(1)} width={d} height={d} style={{ pointerEvents: "none" }}>
                <div style={{ width: d, height: d, borderRadius: "50%", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg)" }}>
                  <BrandLogo name={n.brand} size={ls} />
                </div>
              </foreignObject>
              <text x={n.x.toFixed(1)} y={(n.y + r + 12).toFixed(1)} textAnchor="middle" fontFamily="var(--mono)" fontSize={9} fill="var(--text-2)">
                {n.label.length > 22 ? n.label.slice(0, 21) + "…" : n.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="row gap4" style={{ position: "absolute", left: 14, bottom: 12, padding: "6px 12px", borderRadius: "var(--r-pill)", background: "color-mix(in srgb,var(--bg) 84%,transparent)", border: "1px solid var(--hairline)" }}>
        {legend}
        <span className="faint mono" style={{ fontSize: "var(--t-micro)" }}>{caption}</span>
      </div>
    </div>
  );
}

function GraphEmpty({ msg, hint }: { msg: string; hint: string }) {
  return (
    <div className="empty" style={{ padding: "60px 12px" }}>
      <div className="empty__icon"><Icon name="share" size={22} /></div>
      <p>{msg}</p>
      <p className="faint" style={{ fontSize: "var(--t-xs)" }}>{hint}</p>
    </div>
  );
}

/* ============================================================================
   DRAWERS
   ============================================================================ */
function NodeDrawer({ node, onClose, openExplorer }: { node: KnowledgeNode | null; onClose: () => void; openExplorer: () => void }) {
  const openFile = useFileViewer();
  if (!node) return null;
  const ty = TYPES.find((t) => t[0] === node.type)!;
  const payload = {
    id: node.id, label: node.label, type: node.type, status: node.status, source: node.source,
    domain: node.domain, steward: node.steward, connections: node.conns, confidence: node.conf,
    updated: node.updated, pii: !!node.pii,
  };
  return (
    <Drawer open onClose={onClose} eyebrow={`${ty[1].toUpperCase()} · ${node.id}`} title={node.label}>
      <div className="col gap4">
        <div className="row gap5">
          <div className="col gap1">
            <span className="metric__label">Confidence</span>
            <span className="metric__value metric__value--accent" style={{ fontSize: 26 }}>{node.conf.toFixed(2)}</span>
          </div>
          <div className="vline" style={{ height: 40 }} />
          <div className="col gap1">
            <span className="metric__label">Connections</span>
            <span className="metric__value" style={{ fontSize: 26 }}>{node.conns}</span>
          </div>
        </div>
        <div className="field">
          <span className="label">Grounded in</span>
          <div className="col gap2">
            <div className="tres"><Icon name="layers" size={13} /><span>{node.source}</span><span className="tres__d">live</span></div>
            {/* Source documents open the shared FileViewer (reference grounded these in OCR'd docs). */}
            <div className="tres" role="button" tabIndex={0} style={{ cursor: "pointer" }}
              onClick={() => openFile({ name: `${node.label} · source docs.pdf`, ext: "pdf", size: "3 docs", by: node.steward })}>
              <Icon name="file" size={13} /><span>3 source documents</span><span className="tres__d">OCR</span>
            </div>
          </div>
        </div>
        <div className="field">
          <span className="label">Neighbors</span>
          <div className="tchip-row">
            {["Checkout session", "Burst load", "p99 latency", "Tax API"].map((x) => <span key={x} className="tchip">{x}</span>)}
          </div>
        </div>
        <details className="field">
          <summary className="label" style={{ cursor: "pointer", listStyle: "revert" }}>Raw payload</summary>
          <pre className="mono" style={{ fontSize: "var(--t-micro)", whiteSpace: "pre-wrap", background: "var(--fill-2)", padding: 10, borderRadius: "var(--r-md)", overflow: "auto", marginTop: 6 }}>
            {JSON.stringify(payload, null, 2)}
          </pre>
        </details>
        <button className="btn btn--pill" onClick={() => { onClose(); openExplorer(); }}>
          Open in validation graph <Icon name="arrowR" size={13} />
        </button>
      </div>
    </Drawer>
  );
}

function ScrapeDrawer({ run, onClose, toast }: { run: Scrape | null; onClose: () => void; toast: ReturnType<typeof useToast> }) {
  const openFile = useFileViewer();
  if (!run) return null;
  const st = SCST[run.status];
  const ex = EXTRACTS[run.ex] || { cols: ["Field", "Value"], rows: [] };
  return (
    <Drawer open onClose={onClose} eyebrow={`WEB SCRAPE · ${run.id}`} title={run.target}>
      <div className="col gap4">
        <div className="row between">
          <span className="status"><span className={`dot dot--${st[0]}`} />{st[1]}</span>
          <span className="mono faint" style={{ fontSize: "var(--t-xs)" }}>{run.scope} · {run.when === "now" ? "now" : run.when + " ago"}</span>
        </div>
        <div className="field">
          <span className="label">Target URL</span>
          <a className="tres" href={run.url.trim()} target="_blank" rel="noreferrer">
            <Icon name="globe" size={13} />
            <span className="mono" style={{ fontSize: "var(--t-xs)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{run.url.trim()}</span>
            <span className="tres__d">open</span>
          </a>
        </div>
        <div className="row gap5">
          <div className="col gap1"><span className="metric__label">Run by</span><span className="strong" style={{ fontSize: "var(--t-sm)" }}>{run.by}</span></div>
        </div>
        <div className="row gap5">
          <div className="col gap1"><span className="metric__label">Pages crawled</span><span className="metric__value" style={{ fontSize: 24 }}>{run.pages}</span></div>
          <div className="vline" style={{ height: 38 }} />
          <div className="col gap1"><span className="metric__label">Records</span><span className="metric__value" style={{ fontSize: 24 }}>{run.rows ? run.rows.toLocaleString() : "—"}</span></div>
          <div className="vline" style={{ height: 38 }} />
          <div className="col gap1"><span className="metric__label">Duration</span><span className="metric__value" style={{ fontSize: 24 }}>{run.dur}</span></div>
        </div>
        <div className="field">
          <span className="label">Scrape lifecycle</span>
          <div className="steprail" style={{ padding: 0 }}>
            {STAGES.map((stage, i) => {
              const done = i < run.stage;
              const cur = i === run.stage && run.status !== "error";
              const err = i === run.stage && run.status === "error";
              return (
                <div key={i} className={`step ${done ? "step--done" : ""} ${cur ? "step--current" : ""}`}>
                  <div className="step__rail">
                    <span className="step__dot" style={err ? { borderColor: "var(--danger)", color: "var(--danger)" } : undefined}>
                      {done ? <Icon name="check" size={11} /> : i + 1}
                    </span>
                    {i < STAGES.length - 1 && <span className="step__line" />}
                  </div>
                  <div className="step__body"><div className="step__t">{stage}</div></div>
                </div>
              );
            })}
          </div>
        </div>
        {run.status === "error" ? (
          <>
            <div className="cockpit-banner"><Icon name="flag" size={14} />Blocked — the site returned 403 / bot-protection. Retry with a slower rate or a proxy.</div>
            <button className="btn btn--accent btn--pill" onClick={() => toast(`Re-queued ${run.target} at a slower crawl rate`, { kind: "accent" })}>
              <Icon name="bolt" size={14} />Retry scrape
            </button>
          </>
        ) : (
          <div className="field">
            <span className="label">Extracted data{run.rows ? ` · ${run.rows.toLocaleString()} records` : ""}</span>
            <table className="tbl tbl--mini">
              <thead><tr>{ex.cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>
                {ex.rows.map((row, ri) => (
                  <tr key={ri}>{row.map((cell, ci) => <td key={ci} style={{ fontSize: "var(--t-xs)", ...(ci === 0 ? {} : { color: "var(--text-2)" }) }}>{cell}</td>)}</tr>
                ))}
              </tbody>
            </table>
            {/* The extract is a data file — open it in the shared FileViewer (CSV table preview). */}
            <button className="btn btn--pill btn--sm" style={{ marginTop: 8 }}
              onClick={() => openFile({ name: `${run.target} · ${run.scope} extract.csv`, ext: "csv", size: `${(run.rows || 0).toLocaleString()} records`, by: run.by })}>
              <Icon name="arrowR" size={13} />Open full extract
            </button>
          </div>
        )}
      </div>
    </Drawer>
  );
}
