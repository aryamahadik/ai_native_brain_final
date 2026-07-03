"use client";
/* INITIATIVE DETAIL — the per-initiative 5-phase workspace.
   Faithful port of the detail half of app/js/views/initiatives.js: a full-width
   .detail-grid (main column + sticky .drail rail), a creative header .metastrip
   (code / type / product token / impact bars / owner), a phase nav that switches
   panes, and the panes themselves:

     Overview  — KPIs + Problem / Current direction / Next best actions + rail
     Identify  — signal clusters (pre / post toggle) + AI statement + rail
     Validate  — hypothesis list → per-hypothesis page (status band, causal chain,
                 evidence tables, confidence gauge + factors) + signal graph
     Decide    — solution candidates list → per-solution page (impact KPIs, plan
                 tasks, hypothesis alignment) + incoming-signal routing
     Act       — link out to the dedicated board (the full Act board is its own
                 screen; see summary — deferred here to avoid duplicating it)
     Measure   — post-ship outcome graphs (shared measureGraphCard + spark)
     Files     — uploaded evidence list

   Dataviz (Gauge half-gauge, Sparkline) are local components ported from
   app/js/ui.js. Phase is held in the ?phase= search param (shared with the rail
   and deep-links like /initiatives/i1?phase=Measure from Launches). */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useParams, useRouter, useSearchParams, type ReadonlyURLSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import {
  Avatar, AvatarStack, BrandLogo, Button, Drawer, FileBadge, Menu, Segmented, useToast, type MenuItem,
} from "@/components/atmos-ui";
import { STAGES, memberName, getMembers, type Member } from "@/lib/data";
import {
  getInitiativeDetail, hypCode, iniCode, solCode,
  type Correlation, type Hypothesis, type InitiativeDetail, type Solution, type ValLink,
} from "@/lib/data/initiatives";
import TicketDetail from "@/components/TicketDetail";
import CreateTaskModal from "@/components/CreateTaskModal";
import {
  INIS, LADDERS, PHASE, PHASE_ORDER, PRIO, TYPE, iniKeyForId,
  childrenOf, compareTickets, countTasks, getInitiativeTickets, isDone, phaseOf, siForPhase, stageOf,
  type IniKey, type MetricKey, type Phase as ActPhase, type Priority, type Stage,
  type TaskType, type Ticket,
} from "@/lib/data/tasks";

type Phase = "Overview" | "Identify" | "Validate" | "Decide" | "Act" | "Measure" | "Files";
const PHASES: Phase[] = ["Overview", "Identify", "Validate", "Decide", "Act", "Measure", "Files"];

const confCls = (c: number) => (c >= 0.7 ? "ini-conf__n--ready" : c < 0.5 ? "ini-conf__n--low" : "");
const AV_COLORS = ["#d0673f", "#3f7fd0", "#2f9e63", "#9a5cb8", "#c1435a", "#cf8f2b", "#0e9488", "#7c5cff"];
const avColor = (name: string) => { let n = 0; for (let i = 0; i < (name || "?").length; i++) n += name.charCodeAt(i); return AV_COLORS[n % AV_COLORS.length]; };
const xs: CSSProperties = { fontSize: "var(--t-xs)" };

/* ============================================================ dataviz ==== */
/* half-gauge (confidence) — value 0..1 · ported from UI.gauge */
function Gauge({ value, size = 132, stroke = 9, label = "CONFIDENCE", display, color }:
  { value: number; size?: number; stroke?: number; label?: string; display?: string; color?: string; }) {
  const v = Math.max(0, Math.min(1, value));
  const r = (size - stroke) / 2, cx = size / 2, cy = size / 2, circ = Math.PI * r;
  const col = color || (v >= 0.66 ? "var(--accent)" : v >= 0.4 ? "var(--warn)" : "var(--text-3)");
  const arc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const h = Math.ceil(size / 2) + stroke;
  const disp = display != null ? display : v.toFixed(2);
  return (
    <div className="gauge" style={{ width: size }}>
      <svg width={size} height={h} viewBox={`0 0 ${size} ${h}`}>
        <path d={arc} fill="none" stroke="var(--fill-2)" strokeWidth={stroke} strokeLinecap="round" />
        <path d={arc} fill="none" stroke={col} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={circ * (1 - v)} style={{ transition: "stroke-dashoffset .6s var(--ease)" }} />
      </svg>
      <div className="gauge__num" style={{ top: "auto", bottom: 2, transform: "translateX(-50%)" }}>
        <div className="gauge__v">{disp}</div><div className="gauge__l">{label}</div>
      </div>
    </div>
  );
}

/* interactive line sparkline — ported from UI.spark (hover crosshair + dot + tip) */
function Sparkline({ values, color, format, labels, w = 320, h = 78 }:
  { values: number[]; color: string; format: (v: number, i: number) => string; labels: string[]; w?: number; h?: number; }) {
  const max = Math.max(...values), min = Math.min(...values), rng = (max - min) || 1;
  const coords = values.map((v, i) => ({ x: values.length > 1 ? (i / (values.length - 1)) * w : w / 2, y: h - ((v - min) / rng) * (h - 3) - 1.5 }));
  const pts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const data = values.map((v, i) => ({ x: coords[i].x / w, y: coords[i].y / h, v: format(v, i), l: labels[i] }));
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  function move(clientX: number) {
    const el = ref.current; if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    let idx = 0, best = Infinity;
    data.forEach((d, i) => { const g = Math.abs(d.x - frac); if (g < best) { best = g; idx = i; } });
    setHover(idx);
  }
  const p = hover != null ? data[hover] : null;
  const left = p ? `${p.x * 100}%` : "0";
  return (
    <div ref={ref} className={`spark${hover != null ? " spark--on" : ""}`} onMouseMove={(e) => move(e.clientX)} onMouseLeave={() => setHover(null)}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} fill="none">
        <polyline points={pts} stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="spark__cross" style={{ left }} />
      <span className="spark__dot" style={{ left, top: p ? `${p.y * 100}%` : 0, background: color }} />
      <span className="spark__tip" style={{ left, top: p ? `${p.y * 100}%` : 0 }}>{p && <><b>{p.v}</b><span>{p.l}</span></>}</span>
    </div>
  );
}

/* shared post-ship graph card — ported from w.measureGraphCard */
function MeasureGraphCard({ g, initName }: { g: InitiativeDetail["measure"][number]; initName?: string }) {
  const col = g.good ? "var(--success)" : "var(--danger)";
  const last = g.series[g.series.length - 1];
  const m = String(g.current).match(/^([^0-9-]*)(-?[0-9][0-9.,]*)\s*(.*)$/);
  const pre = m ? m[1] : "", num = m ? parseFloat(m[2].replace(/,/g, "")) : last, suf = m ? m[3] : "";
  const scale = last && num ? num / last : 1;
  const fmt = (v: number) => { const r = Math.round(v * scale * 100) / 100; return pre + (Math.abs(r) >= 1000 ? r.toLocaleString("en-US") : r) + suf; };
  const labels = g.series.map((_, i) => (i === 0 ? "baseline" : i === g.series.length - 1 ? "latest" : `reading ${i + 1}`));
  return (
    <div className="lgraph">
      <div className="lgraph__top">
        <div style={{ minWidth: 0 }}>
          <div className="lgraph__metric">{g.label}</div>
          <div className="lgraph__from mono">{initName ? initName : `shipped ${g.shipped}`}</div>
        </div>
        <span className="lgraph__delta" style={{ color: col }}>{g.delta}</span>
      </div>
      <div className="lgraph__chart"><Sparkline values={g.series} color={col} format={fmt} labels={labels} /></div>
      <div className="lgraph__foot">
        <span className="lgraph__base">{g.baseline} <Icon name="arrowR" size={11} /> <b className="strong">{g.current}</b></span>
        <span className="lgraph__tag" style={{ color: col }}><span className="dot" style={{ background: col }} />{g.good ? "improving" : "regressing"}</span>
      </div>
    </div>
  );
}

/* ============================================================ shared bits === */
function Ladder({ idx }: { idx: number }) {
  return (
    <span className="au-ladder">
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={`au-ladder__seg${i < idx ? " is-done" : ""}${i === idx ? " is-done is-current" : ""}`} />
      ))}
    </span>
  );
}
/* labelled block (block() / bblock() in the reference) */
function Block({ eyebrow, title, boxed, children }: { eyebrow: string; title?: string; boxed?: boolean; children: ReactNode }) {
  return (
    <div className={`block${boxed ? " block--box" : ""}`}>
      <div className="block__head"><div className="col gap1"><span className="eyebrow">{eyebrow}</span>{title && <h3>{title}</h3>}</div></div>
      {children}
    </div>
  );
}
function delta(txt: string, bad?: boolean) {
  const dir = /^\s*[-−↓]/.test(txt) ? "arrowDn" : "arrowUp";
  return <span className={`delta delta--${bad ? "down" : "up"}`}><Icon name={dir} size={11} />{txt}</span>;
}
/* KPI cell (kpiLink) — link variant shows an arrow */
function Kpi({ l, v, mod, sub, onClick }: { l: string; v: ReactNode; mod?: string; sub?: ReactNode; onClick?: () => void }) {
  return (
    <div className={`kpi${onClick ? " kpi--link" : ""}`} onClick={onClick}>
      <span className="kpi__l">{l}{onClick && <> <Icon name="arrowR" size={10} /></>}</span>
      <span className={`kpi__v ${mod ? `kpi__v--${mod}` : ""}`}>{v}</span>
      {sub}
    </div>
  );
}
/* flat rail stat (lstat) */
function Lstat({ label, v, onClick, mod }: { label: string; v: ReactNode; onClick?: () => void; mod?: string }) {
  return (
    <div className="col gap1 lstat" onClick={onClick}>
      <span className="metric__label">{label} <Icon name="arrowR" size={10} /></span>
      <span className={`metric__value ${mod ? `metric__value--${mod}` : ""}`} style={{ fontSize: 23 }}>{v}</span>
    </div>
  );
}

/* ============================================================ Page ========= */
export default function InitiativeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const [it, setIt] = useState<InitiativeDetail | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [ownerMenu, setOwnerMenu] = useState<HTMLElement | null>(null);
  const [ownerId, setOwnerId] = useState<string | null>(null);

  useEffect(() => { getInitiativeDetail(id).then((d) => { setIt(d); setOwnerId(d?.owner ?? null); setLoaded(true); }); }, [id]);
  useEffect(() => { getMembers().then(setMembers); }, []);

  const phase = (params.get("phase") as Phase) || "Overview";
  const setPhase = (p: Phase) => {
    const q = new URLSearchParams(params.toString());
    if (p === "Overview") q.delete("phase"); else q.set("phase", p);
    q.delete("ticket"); // an open Act ticket is scoped to the Act pane; never carry it across a phase switch
    router.push(`/initiatives/${id}${q.toString() ? `?${q}` : ""}`);
  };

  if (loaded && !it) {
    return <div className="view__pad"><p className="faint">Initiative not found. <a href="/initiatives">Back to list</a></p></div>;
  }
  if (!it) return <div className="view__pad"><p className="faint">Loading…</p></div>;

  const owner = ownerId ?? it.owner;
  const ownerMem = members.find((m) => m.id === owner);
  const typeCls = it.type === "Problem" ? "is-problem" : "is-opp";
  const div = <span className="ms__div" />;

  const ownerItems: MenuItem[] = members.map((m) => ({
    label: m.name, sub: m.role, avatar: m.name, selected: m.id === owner,
    onClick: () => { setOwnerId(m.id); toast("Owner → " + m.name.split(" ")[0], { kind: "accent" }); },
  }));

  return (
    <div className="detail fade-in">
      <div className="dhead">
        <div className="dhead__top">
          <div className="dhead__title">
            <a className="row gap1 faint" href="/initiatives" style={{ fontSize: "var(--t-xs)", marginBottom: 2 }}>
              <Icon name="chevLeft" size={13} />All initiatives
            </a>
            <div className="dhead__name">{it.name}</div>
            <div className="dhead__meta metastrip">
              <span className="ms__code">{iniCode(it.id)}</span>{div}
              <span className={`ms__item ms__type ${typeCls}`}><span className="ms__tdot" />{it.type}</span>{div}
              <span className="ms__item ms__product"><span className="ms__pdot" style={{ background: avColor(it.product) }} />{it.product}</span>{div}
              <span className={`ms__item ms__impact ms__impact--${it.impact.toLowerCase()}`}>
                <ImpactBars level={it.impact} />{it.impact} impact
              </span>{div}
              <button className="ms__owner" title="Change owner" onClick={(e) => setOwnerMenu(e.currentTarget)}>
                {ownerMem && <Avatar name={ownerMem.name} size="sm" />}
                <span className="ms__owner-txt"><span className="ms__owner-k">Owner</span><span className="ms__owner-n">{ownerMem?.name ?? memberName(owner)}</span></span>
                <Icon name="chevDown" size={11} />
              </button>
            </div>
          </div>
          <div className="dhead__stats">
            <div className="dstat dstat--link" title="Open these signals in Data" onClick={() => router.push("/data")}>
              <span className="dstat__l">Signals <Icon name="arrowR" size={10} /></span><span className="dstat__v">{it.signals}</span>
            </div>
            <div className="dstat"><span className="dstat__l">Confidence</span><span className="dstat__v" style={{ color: "var(--accent)" }}>{it.conf.toFixed(2)}</span></div>
            <div className="dstat"><span className="dstat__l">Phase</span><span className="dstat__v" style={{ fontSize: 13, alignSelf: "flex-start", marginTop: 3 }}><Ladder idx={it.stageIdx} /></span></div>
          </div>
        </div>
      </div>

      {/* phase switching lives in the left subnav (InitiativesSubnav detail mode) */}
      <div className="dbody">
        <PaneRouter phase={phase} it={it} owner={owner} setPhase={setPhase} router={router} toast={toast} members={members} params={params} />
      </div>

      <Menu anchorEl={ownerMenu} open={!!ownerMenu} onClose={() => setOwnerMenu(null)} items={ownerItems} search placeholder="Set owner…" />
    </div>
  );
}

function ImpactBars({ level }: { level: InitiativeDetail["impact"] }) {
  const on = level === "High" ? 3 : level === "Medium" ? 2 : 1;
  return <span className={`ms__bars ms__bars--${level.toLowerCase()}`}>{[1, 2, 3].map((i) => <i key={i} className={i <= on ? "on" : undefined} />)}</span>;
}

/* ============================================================ Pane router == */
type PaneProps = {
  it: InitiativeDetail; owner: string; setPhase: (p: Phase) => void;
  router: ReturnType<typeof useRouter>; toast: ReturnType<typeof useToast>; members: Member[];
  params: ReadonlyURLSearchParams;
};
function PaneRouter({ phase, ...p }: { phase: Phase } & PaneProps) {
  switch (phase) {
    case "Identify": return <IdentifyPane {...p} />;
    case "Validate": return <ValidatePane {...p} />;
    case "Decide": return <DecidePane {...p} />;
    case "Act": return <ActPane {...p} />;
    case "Measure": return <MeasurePane {...p} />;
    case "Files": return <FilesPane {...p} />;
    default: return <OverviewPane {...p} />;
  }
}

/* ============================================================ Overview ===== */
function OverviewPane({ it, owner, setPhase, router }: PaneProps) {
  const cur = it.solutions.find((s) => s.current) || it.solutions[0];
  const anchored = it.hypotheses.filter((h) => h.anchored).length;
  const M = it.metrics, ns = M.northstar;
  const corrN = it.correlations.length;
  const [scraped, setScraped] = useState(false);
  const drill = (label: string, count: number, type: string) => router.push("/data");

  const nba = [
    "Clear the blocked tasks in Act",
    "Confirm the anchored hypothesis with one more source",
    "Assign an owner to the open Decide candidate",
  ];

  return (
    <div className="fade-in">
      <div className="kpis kpis--hero" style={{ marginBottom: 22 }}>
        <Kpi l={"North star · " + ns.label} v={ns.value} mod="accent" sub={delta(ns.delta, ns.bad)} onClick={() => drill(ns.drill.label, ns.drill.count, ns.drill.type)} />
        {M.internal.slice(0, 3).map((m) => (
          <Kpi key={m.label} l={m.label} v={m.value} sub={delta(m.delta, m.bad)} onClick={() => drill(m.drill.label, m.drill.count, m.drill.type)} />
        ))}
        <div className="kpi kpi--link" onClick={() => setScraped(true)}>
          <span className="kpi__l">{M.external.label} <Icon name="arrowR" size={10} /></span>
          <span className="kpi__v">{M.external.value}</span>{delta(M.external.delta, true)}
        </div>
      </div>

      <div className="detail-grid">
        <div className="col" style={{ gap: 0 }}>
          <div className="block-card">
            <Block eyebrow="THE PROBLEM" title="What we're solving" boxed><p className="lead">{it.problem}</p></Block>
            <Block eyebrow="CURRENT DIRECTION" title="Working solution" boxed>
              <div className="hcard hcard--current">
                <div className="row between"><div className="hcard__t">{cur.t}</div><span className="chip chip--accent chip--mono">CURRENT</span></div>
                <div className="row gap3 faint" style={xs}>
                  <span>Effort {cur.effort}</span><span>·</span><span>targets {cur.impact?.metric}</span><span>·</span><span>{cur.impact?.current} → {cur.impact?.target}</span>
                </div>
              </div>
            </Block>
            <Block eyebrow="NEXT BEST ACTIONS" title="What to do now" boxed>
              {nba.map((a, i) => (
                <div key={i} className="row gap3" style={{ padding: "9px 0", borderBottom: "1px solid var(--hairline)" }}>
                  <span className="num faint" style={xs}>0{i + 1}</span>
                  <span style={{ fontSize: "var(--t-sm)", color: "var(--text)" }}>{a}</span>
                </div>
              ))}
            </Block>
          </div>
          <div className="row gap2" style={{ marginTop: 14 }}>
            <Button variant="accent" pill onClick={() => setPhase("Act")}>Open the Act board <Icon name="arrowR" size={14} /></Button>
            <Button pill onClick={() => setPhase("Validate")}>Review validation</Button>
          </div>
        </div>

        <div className="drail">
          <div className="drail-card">
            <div className="drail__card"><span className="eyebrow">THE FLOW SO FAR</span>
              <div className="statgrid">
                <Lstat label="Revenue at risk" v="$2.3M" onClick={() => drill(it.name, it.signals, "signals")} />
                <Lstat label="Signals" v={it.signals} onClick={() => drill(it.name + " signals", it.signals, "signals")} />
                <Lstat label="Hypotheses" v={it.hypotheses.length} onClick={() => drill("Hypotheses", it.hypotheses.length, "entity")} />
                <Lstat label="Relationships" v={corrN} onClick={() => drill("Relationships", corrN, "metric")} />
                <Lstat label="Solutions" v={it.solutions.length} onClick={() => drill("Solution candidates", it.solutions.length, "entity")} />
                <Lstat label="Tasks in Act" v={5} onClick={() => drill("Act tasks", 5, "document")} />
              </div>
            </div>
            <div className="drail__card" style={{ textAlign: "center" }}>
              <span className="eyebrow">CONFIDENCE</span>
              <Gauge value={it.conf} size={150} stroke={9} label="GROUNDED" />
              <div className="faint" style={{ ...xs, marginTop: 4 }}>{anchored} of {it.hypotheses.length} hypotheses anchored</div>
            </div>
            <div className="drail__card"><span className="eyebrow">TEAM</span>
              {([["Owner", owner], ["Assignee", it.assignee]] as [string, string | null][]).filter((r) => r[1]).map((r) => (
                <div key={r[0]} className="tk__row person-row" data-person={r[1]!} style={{ padding: "6px 4px", margin: "0 -4px", cursor: "pointer" }}>
                  <span className="tk__k">{r[0]}</span>
                  <span className="row gap2"><Avatar name={memberName(r[1]!)} size="sm" /><span style={{ fontSize: "var(--t-sm)" }}>{memberName(r[1]!)}</span></span>
                </div>
              ))}
            </div>
            <div className="drail__card"><span className="eyebrow">RECENT</span>
              {([["accent", "Advanced to " + it.stage, "2h"], ["", "Hypothesis anchored", "5h"], ["", "New signal cluster", "1d"]] as [string, string, string][]).map((a, i) => (
                <div key={i} className="row gap2 rlink" style={{ padding: "6px 4px", margin: "0 -4px" }} onClick={() => router.push("/activity")}>
                  <span className={`dot ${a[0] ? "dot--" + a[0] : ""}`} style={{ marginTop: 6 }} />
                  <div style={{ fontSize: "var(--t-xs)", color: "var(--text-2)" }}>{a[1]}<div className="mono faint" style={{ fontSize: 9 }}>{a[2]} ago</div></div>
                  <span className="rlink__a" style={{ marginLeft: "auto", alignSelf: "center" }}><Icon name="arrowR" size={11} /></span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <Drawer open={scraped} onClose={() => setScraped(false)} wide eyebrow="EXTERNAL · WEB SCRAPING" title={`${M.external.label} · ${M.external.value}`}>
        <p className="faint" style={{ ...xs, marginBottom: 8, lineHeight: 1.6 }}>
          Harvested from public web sources by the scraping agents. <b className="strong">{M.external.delta}</b>. Each mention links out to its source.
        </p>
        {M.external.scraped.map((m, i) => (
          <a key={i} className="extrow" href={m.url} target="_blank" rel="noopener noreferrer">
            <BrandLogo name={m.site} size={20} />
            <div className="extrow__main">
              <div className="extrow__top"><span className="strong" style={{ fontSize: "var(--t-sm)" }}>{m.handle}</span><span className="extrow__when">{m.when} ago</span></div>
              <div className="extrow__txt">{m.text}</div>
            </div>
            <span className="extrow__go"><Icon name="arrowR" size={13} /></span>
          </a>
        ))}
        <Button size="sm" style={{ marginTop: 14 }} onClick={() => router.push("/data")}>See all {M.external.value} in Data <Icon name="arrowR" size={12} /></Button>
      </Drawer>
    </div>
  );
}

/* ============================================================ Identify ===== */
function IdentifyPane({ it, router }: PaneProps) {
  const [ph, setPh] = useState<"pre" | "post">("pre");
  const [kind, setKind] = useState<"solution" | "statement">("solution");
  const [rec, setRec] = useState<number | null>(null);
  const mix: [string, number][] = [["Sentry", 42], ["Stripe", 31], ["Support", 18], ["Datadog", 9]];
  const sols = it.clusters.filter((c) => c.kind !== "statement");
  const stmts = it.clusters.filter((c) => c.kind === "statement");
  const isPre = ph === "pre";

  const phaseSeg = (
    <div className="block__head">
      <h3>Signal clusters</h3><span className="tab__count">{it.clusters.length}</span><span className="grow" />
      <span className="seg">
        <button className={`seg__item ${isPre ? "seg__item--active" : ""}`} onClick={() => setPh("pre")}>Pre-initiative creation</button>
        <button className={`seg__item ${!isPre ? "seg__item--active" : ""}`} onClick={() => setPh("post")}>Post-initiative creation</button>
      </span>
    </div>
  );

  const kindSeg = (
    <span className="seg">
      <button className={`seg__item ${kind === "solution" ? "seg__item--active" : ""}`} onClick={() => setKind("solution")}>Solutions &amp; tasks</button>
      <button className={`seg__item ${kind === "statement" ? "seg__item--active" : ""}`} onClick={() => setKind("statement")}>Statements</button>
    </span>
  );

  const active = kind === "solution" ? sols : stmts;
  const related = active.filter((c) => c.related);
  const other = active.filter((c) => !c.related);

  return (
    <div className="detail-grid">
      <div className="col" style={{ gap: 0 }}>
        <div className="ai-statement">
          <div className="row gap2" style={{ marginBottom: 8 }}><span className="eyebrow">AI PROBLEM STATEMENT</span><span className="thinking"><i /><i /><i /></span></div>
          <p className="lead" style={{ color: "var(--text)" }}>{it.problem}</p>
          <div className="row gap2" style={{ marginTop: 10 }}>
            <span className="chip chip--mono">SYNTHESIZED FROM {it.signals} SIGNALS</span><span className="chip chip--mono">4 SOURCES</span>
          </div>
        </div>

        {isPre ? (
          <>
            {phaseSeg}
            <p className="faint" style={{ ...xs, margin: "-6px 0 14px", lineHeight: 1.5 }}>
              Signals Atmos clustered <b className="strong">before this initiative was created</b> — the evidence that surfaced the problem.
            </p>
            <div className="cluster-list">{it.clusters.map((c, i) => <ClusterCard key={i} c={c} onView={() => setRec(i)} />)}</div>
          </>
        ) : (
          <>
            {phaseSeg}
            <p className="faint" style={{ ...xs, margin: "-6px 0 14px", lineHeight: 1.5 }}>
              {kind === "solution"
                ? <>Actionable clusters captured after creation. These <b className="strong">move to Validate</b> as signals you score against hypotheses.</>
                : <>Qualitative claims and sentiment captured after creation. These <b className="strong">stay in Identify</b> as context — they don’t become scored signals.</>}
            </p>
            <ClusterBox title="Related signal clusters" sub="tie back to this initiative" list={related} seg={kindSeg} onView={(c) => setRec(it.clusters.indexOf(c))} />
            <ClusterBox title="Non-related signal clusters" sub="newly surfaced, not yet linked" list={other} seg={kindSeg} onView={(c) => setRec(it.clusters.indexOf(c))} />
          </>
        )}
      </div>

      <div className="drail">
        <div className="drail-card">
          <div className="drail__card"><span className="eyebrow">SIGNAL SUMMARY</span>
            <div className="statgrid">
              <Lstat label="Captured" v={it.signals} onClick={() => router.push("/data")} />
              <Lstat label="Clusters" v={it.clusters.length} onClick={() => router.push("/data")} />
              <Lstat label="→ Validate" v={sols.length} onClick={() => router.push("/data")} />
              <Lstat label="Statements" v={stmts.length} onClick={() => router.push("/data")} />
            </div>
          </div>
          <div className="drail__card"><span className="eyebrow">SOURCE MIX</span>
            {mix.map((m, i) => (
              <div key={m[0]} className="rlink" style={{ padding: "6px 4px", margin: "0 -4px" }} onClick={() => router.push("/data")}>
                <div className="row between" style={{ fontSize: "var(--t-xs)", color: "var(--text-2)", marginBottom: 3 }}>
                  <span className="row gap2"><BrandLogo name={m[0]} size={14} />{m[0]}</span>
                  <span className="row gap1"><span className="mono">{m[1]}%</span><span className="rlink__a"><Icon name="arrowR" size={10} /></span></span>
                </div>
                <div className="bar"><div className="bar__fill" style={{ width: `${m[1]}%`, background: i === 0 ? "var(--accent)" : "var(--fill-2)" }} /></div>
              </div>
            ))}
          </div>
          <div className="drail__card"><div className="row gap2"><span className="thinking"><i /><i /><i /></span>
            <span className="faint" style={xs}>Atmos clusters every new signal into a <b className="strong">solution/task</b> or a <b className="strong">statement</b>. Only solution/task clusters flow to Validate as signals.</span>
          </div></div>
        </div>
      </div>

      <RecordsDrawer it={it} idx={rec} onClose={() => setRec(null)} />
    </div>
  );
}

function ClusterCard({ c, onView }: { c: InitiativeDetail["clusters"][number]; onView: () => void }) {
  const sevCol = c.severity === "High" ? "danger" : c.severity === "Medium" ? "warn" : "text-3";
  return (
    <div className="cluster" style={{ gap: 11 }}>
      <div className="cluster__head" style={{ alignItems: "flex-start" }}>
        <div className="col gap1">
          <span className="cluster__t">{c.related ? <span className="dot dot--accent" /> : <span className="dot" />}{c.title}</span>
          <span className="ini-name__m">{c.signals}</span>
        </div>
        <div className="row gap2 none">
          {c.kind === "statement"
            ? <span className="chip chip--mono" style={{ color: "var(--text-3)" }} title="Stays in Identify as context"><Icon name="eye" size={11} /> STATEMENT</span>
            : <span className="chip chip--mono" style={{ color: "var(--text-strong)", borderColor: "var(--frame)" }} title="Moves to Validate as a linked signal"><Icon name="arrowR" size={11} /> TO VALIDATE</span>}
          <span className="chip chip--mono" style={{ color: `var(--${sevCol})`, borderColor: `var(--${sevCol})` }}>
            <span className={`dot ${sevCol === "text-3" ? "" : "dot--" + sevCol}`} />{c.severity.toUpperCase()}
          </span>
        </div>
      </div>
      <div className="row between" style={{ borderTop: "1px solid var(--hairline)", paddingTop: 10 }}>
        <div className="row gap5">
          <div className="col gap1"><span className="metric__label">Records</span><span className="num strong">{c.count}</span></div>
          <div className="col gap1"><span className="metric__label">Frequency</span><span className="num strong">{c.freq}</span></div>
          <div className="col gap1"><span className="metric__label">Trend</span><span className="num strong" style={{ color: "var(--danger)" }}>{c.trend}</span></div>
          <div className="col gap1"><span className="metric__label">First → last</span><span className="num strong" style={xs}>{c.first} → {c.last}</span></div>
        </div>
        <div className="row gap3">
          <span className="cluster__bars" title="7-day trend">{c.bars.map((b, i) => <i key={i} style={{ height: b + 3 }} />)}</span>
          <Button size="sm" onClick={onView}>View records <Icon name="arrowR" size={12} /></Button>
        </div>
      </div>
    </div>
  );
}
function ClusterBox({ title, sub, list, seg, onView }:
  { title: string; sub: string; list: InitiativeDetail["clusters"]; seg: ReactNode; onView: (c: InitiativeDetail["clusters"][number]) => void }) {
  return (
    <div className="block block--box" style={{ marginBottom: 18 }}>
      <div className="block__head"><h3>{title}</h3><span className="tab__count">{list.length}</span>{seg}<span className="grow" /><span className="faint" style={xs}>{sub}</span></div>
      {list.length
        ? <div className="cluster-list">{list.map((c, i) => <ClusterCard key={i} c={c} onView={() => onView(c)} />)}</div>
        : <p className="faint" style={{ ...xs, margin: 0 }}>No clusters in this group yet.</p>}
    </div>
  );
}
function RecordsDrawer({ it, idx, onClose }: { it: InitiativeDetail; idx: number | null; onClose: () => void }) {
  const c = idx != null ? it.clusters[idx] : null;
  const recs = c ? Array.from({ length: 8 }, (_, i) => ({ id: "SIG-" + (4120 + i), src: ["Sentry", "Stripe", "Support", "Datadog"][i % 4], t: c.title + " — instance " + (i + 1), when: (i + 1) + "h" })) : [];
  return (
    <Drawer open={!!c} onClose={onClose} wide eyebrow={c ? `CLUSTER · ${c.count} RECORDS` : ""} title={c?.title ?? ""}>
      {c && (
        <>
          <table className="tbl">
            <thead><tr><th>ID</th><th>Source</th><th>Detail</th><th>When</th></tr></thead>
            <tbody>
              {recs.map((r) => (
                <tr key={r.id}>
                  <td className="mono faint" style={xs}>{r.id}</td>
                  <td><span className="status"><span className="dot dot--info" />{r.src}</span></td>
                  <td style={{ fontSize: "var(--t-sm)" }}>{r.t}</td>
                  <td className="mono faint" style={xs}>{r.when} ago</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row between" style={{ marginTop: 14 }}>
            <span className="faint" style={xs}>Showing 8 of {c.count}</span>
            <div className="row gap2"><Button size="sm">Prev</Button><Button size="sm">Next</Button></div>
          </div>
        </>
      )}
    </Drawer>
  );
}

/* ============================================================ Validate ===== */
const BAND: Record<string, [string, string]> = { high: ["var(--success)", "Likely"], mid: ["var(--warn)", "Possible"], low: ["var(--text-3)", "Unlikely"] };
const ATT_TAG: Record<string, string> = { meeting: "MEETING", transcript: "TRANSCRIPT", message: "MESSAGE", statement: "STATEMENT", file: "FILE" };

function ValidatePane(props: PaneProps) {
  const [open, setOpen] = useState<{ hyp: number } | { hyp: "unrelated" } | { graph: 1 } | null>(null);
  if (open && "graph" in open) return <ValidateGraph {...props} onBack={() => setOpen(null)} />;
  if (open && open.hyp === "unrelated") return <UnrelatedPage {...props} onBack={() => setOpen(null)} />;
  if (open && typeof open.hyp === "number") return <HypothesisPage {...props} i={open.hyp} onBack={() => setOpen(null)} openHyp={(i) => setOpen({ hyp: i })} />;
  return <HypothesisList {...props} onOpen={setOpen} />;
}

function HypothesisList({ it, onOpen }: PaneProps & { onOpen: (o: { hyp: number } | { hyp: "unrelated" } | { graph: 1 }) => void }) {
  const toast = useToast();
  const anchored = it.hypotheses.filter((h) => h.anchored).length;
  const unrelN = 3;
  return (
    <>
      <div className="block__head">
        <h3 style={{ fontSize: "var(--t-subtitle)" }}>Hypotheses</h3><span className="tab__count">{it.hypotheses.length}</span>
        <span className="grow" /><span className="faint" style={{ ...xs, marginRight: 8 }}>{anchored} anchored</span>
        <Button size="sm" onClick={() => onOpen({ graph: 1 })}><Icon name="share" size={13} />Signal graph</Button>
        <Button size="sm" onClick={() => toast("Add a hypothesis")}><Icon name="plus" size={13} />Add</Button>
      </div>
      <p className="faint" style={{ ...xs, margin: "-4px 0 14px" }}>Each hypothesis is a possible cause. Open one to see the signals that support or contradict it.</p>
      <div className="hyplist">
        {it.hypotheses.map((h, i) => {
          const L = it.valLink[i] || { for: [], against: [] };
          return (
            <div key={i} className="hyprow" onClick={() => onOpen({ hyp: i })}>
              <span className="hyprow__rank">{h.anchored ? <Icon name="star" size={15} /> : "H" + (i + 1)}</span>
              <div className="hyprow__main">
                <div className="hyprow__t">{h.t}</div>
                <div className="hyprow__m">
                  <span className="ent-code">{hypCode(i)}</span>
                  {h.anchored && <span className="chip chip--accent chip--mono">ANCHORED</span>}
                  <span>{L.for.length} supporting</span><span>·</span><span>{L.against.length} against</span>
                </div>
              </div>
              <div className="hyprow__bar">
                <span className="metric__label" style={{ display: "block", marginBottom: 3 }}>confidence</span>
                <div className="bar"><div className="bar__fill" style={{ width: `${h.conf * 100}%` }} /></div>
              </div>
              <div className="hyprow__score">
                <span className={`ini-conf__n ${confCls(h.conf)}`} style={{ fontSize: 20 }}>{h.conf.toFixed(2)}</span>
                <span className="metric__label">R {(h.conf * 10).toFixed(1)}</span>
              </div>
              <span className="hyprow__chev"><Icon name="chevRight" size={16} /></span>
            </div>
          );
        })}
        <div className="hyprow" style={{ background: "var(--bg-elev)" }} onClick={() => onOpen({ hyp: "unrelated" })}>
          <span className="hyprow__rank"><Icon name="inbox" size={15} /></span>
          <div className="hyprow__main">
            <div className="hyprow__t" style={{ color: "var(--text-2)" }}>Unrelated post-initiative proposed solution</div>
            <div className="hyprow__m"><span>{unrelN} signals</span><span>·</span><span>don’t map to any hypothesis yet</span></div>
          </div>
          <div className="hyprow__bar" />
          <div className="hyprow__score"><span className="num strong" style={{ fontSize: 20, color: "var(--text-3)" }}>{unrelN}</span><span className="metric__label">unsorted</span></div>
          <span className="hyprow__chev"><Icon name="chevRight" size={16} /></span>
        </div>
      </div>
    </>
  );
}

function HypothesisPage({ it, i, onBack, setPhase, router, openHyp }:
  PaneProps & { i: number; onBack: () => void; openHyp: (i: number) => void }) {
  const toast = useToast();
  const [anchoredI, setAnchoredI] = useState(it.hypotheses.findIndex((h) => h.anchored));
  const h = it.hypotheses[i];
  const anchored = anchoredI === i;
  const L = it.valLink[i] || { for: [], against: [] };
  const band = BAND[h.band] || BAND.mid;
  const aligned = it.solutions.filter((s) => s.hyp === i);
  return (
    <div className="fade-in">
      <Button size="sm" variant="ghost" style={{ marginBottom: 14, paddingLeft: 6 }} onClick={onBack}><Icon name="chevLeft" size={14} />All hypotheses</Button>
      <div className="detail-grid">
        <div className="col" style={{ gap: 0 }}>
          <div className="detail-hero">
            <div className="row gap2" style={{ marginBottom: 11 }}>
              <span className="chip chip--mono ent-chip">{hypCode(i)}</span>
              <span className="chip chip--mono" style={{ color: band[0], borderColor: band[0] }}><span className="dot" style={{ background: band[0] }} />{h.status.toUpperCase()}</span>
              {anchored && <span className="chip chip--accent chip--mono">ANCHORED</span>}
              <span className="chip chip--mono">FROM {h.origin.toUpperCase()}</span>
            </div>
            <h2 style={{ fontSize: 23, lineHeight: 1.3 }}>{h.t}</h2>
          </div>
          <div className="block-card">
            <Block eyebrow="PROPOSED MECHANISM" boxed>
              <div className="chain">
                {h.chain.map((c, ci) => (
                  <span key={ci} style={{ display: "contents" }}>
                    {ci > 0 && <span className="chain__arrow"><Icon name="arrowR" size={13} /></span>}
                    <span className="chain__node">{c}</span>
                  </span>
                ))}
              </div>
              <p className="hyp-mech-why">{h.rationale}</p>
            </Block>
            <EvidenceBox it={it} i={i} L={L} />
            <Block eyebrow="PROPOSE NEW SOLUTION POST INITIATIVE" boxed>
              {aligned.length ? (
                <div className="col gap2">
                  {aligned.map((s) => {
                    const si = it.solutions.indexOf(s);
                    return (
                      <div key={si} className="hcard" style={{ cursor: "pointer" }} onClick={() => setPhase("Decide")}>
                        <div className="row between"><div className="hcard__t" style={{ fontSize: "var(--t-sm)" }}>{s.t}</div><span className="status none" style={xs}><span className="dot dot--success" />aligns</span></div>
                        <div className="ini-name__m">Effort {s.effort} · {s.signals} signals · verdict {s.verdict}</div>
                        <div className="sol-why">
                          <div className="sol-why__row"><span className="metric__label">SOURCE</span><span className="sol-why__tx">{s.srcLabel ?? "Originated from " + s.origin}</span></div>
                          <div className="sol-why__row"><span className="metric__label">WHY IT ALIGNS</span><span className="sol-why__tx">{s.aligns ?? "Maps to " + h.t + "."}</span></div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : <p className="faint" style={xs}>No solution maps to this hypothesis yet.</p>}
            </Block>
          </div>
        </div>
        <div className="drail">
          <div className="drail-card">
            <div className="drail__card" style={{ textAlign: "center" }}>
              <span className="eyebrow">CONFIDENCE</span>
              <Gauge value={h.conf} size={150} stroke={9} label="R / 10" display={(h.conf * 10).toFixed(1)} />
              <div className="faint" style={{ ...xs, marginTop: 2 }}>base {Math.round(h.conf * 100 - 8)} + boost 8 · threshold 60</div>
            </div>
            <div className="drail__card"><span className="eyebrow">CONFIDENCE FACTORS</span>
              {h.factors.map((f) => {
                const hot = f[0] === "Counter-evidence";
                return (
                  <div key={f[0]} className="rlink" style={{ margin: "9px -4px 0", padding: "5px 4px" }} onClick={() => router.push("/data")}>
                    <div className="row between" style={{ fontSize: "var(--t-xs)", color: "var(--text-2)", marginBottom: 3 }}>
                      <span>{f[0]}</span><span className="row gap1"><span className="mono">{f[1]}/10</span><span className="rlink__a"><Icon name="arrowR" size={10} /></span></span>
                    </div>
                    <div className="bar"><div className="bar__fill" style={{ width: `${f[1] * 10}%`, background: hot ? "var(--warn)" : f[1] >= 7 ? "var(--accent)" : "var(--fill-2)" }} /></div>
                  </div>
                );
              })}
            </div>
            <div className="drail__card"><span className="eyebrow">EVIDENCE</span>
              <div className="statgrid">
                <Lstat label="Supporting" v={h.evidence} onClick={() => router.push("/data")} />
                <Lstat label="Against" v={h.counter} onClick={() => router.push("/data")} />
                <Lstat label="Signals" v={h.signals} onClick={() => router.push("/data")} />
                <Lstat label="Sources" v={4} onClick={() => router.push("/data")} />
              </div>
            </div>
          </div>
          <button className={`btn btn--pill btn--lg ${anchored ? "btn--accent" : "btn--primary"}`} style={{ width: "100%", justifyContent: "center" }}
            onClick={() => { const was = anchored; setAnchoredI(was ? -1 : i); toast(was ? "Unanchored" : "Anchored · this drives Decide", { kind: "accent" }); }}>
            {anchored ? <><Icon name="check" size={14} />Anchored</> : "Anchor this hypothesis"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* Evidence box — expandable · pre/post sections · supporting|counter toggle */
function EvidenceBox({ it, i, L }: { it: InitiativeDetail; i: number; L: { for: number[]; against: number[] } }) {
  const [open, setOpen] = useState(true);
  const total = L.for.length + L.against.length;
  return (
    <div className="block block--box ev-block">
      <div className="block__head ev-block__head" onClick={() => setOpen(!open)}>
        <div className="col gap1"><span className="eyebrow">EVIDENCE</span></div>
        <span className="grow" /><span className="chip chip--mono">{total} LINKED</span>
        <span className={`ev-block__chev ${open ? "open" : ""}`}><Icon name="chevDown" size={16} /></span>
      </div>
      {open && (
        <div className="ev-block__body">
          <EvSection it={it} i={i} L={L} phase="pre" label="Pre-initiative evidence" sub="captured before the initiative existed" />
          <EvSection it={it} i={i} L={L} phase="post" label="Post-initiative evidence" sub="captured after the initiative was created" />
          <p className="ev-note">A signal can back more than one hypothesis — those are tagged <b className="strong">SHARED</b> and repeated under each. Unlinking recomputes confidence.</p>
        </div>
      )}
    </div>
  );
}
function EvSection({ it, i, L, phase, label, sub }:
  { it: InitiativeDetail; i: number; L: { for: number[]; against: number[] }; phase: "pre" | "post"; label: string; sub: string }) {
  const inPhase = (indices: number[]) => indices.filter((ci) => (it.correlations[ci].phase || "post") === phase);
  const forIdx = inPhase(L.for), agIdx = inPhase(L.against);
  const [tab, setTab] = useState<"for" | "against">("for");
  if (!forIdx.length && !agIdx.length) {
    return (
      <div className="ev-sec">
        <div className="ev-sec__head"><span className="eyebrow">{label}</span><span className="ev-sec__sub">{sub}</span></div>
        <p className="ev-note" style={{ marginTop: 9 }}>No {phase === "pre" ? "pre-initiative" : "post-initiative"} signals map to this hypothesis yet.</p>
      </div>
    );
  }
  let t = tab;
  if (t === "against" && !agIdx.length) t = "for";
  if (t === "for" && !forIdx.length) t = "against";
  const active = t === "against" ? agIdx : forIdx;
  return (
    <div className="ev-sec">
      <div className="ev-sec__head">
        <span className="eyebrow">{label}</span><span className="ev-sec__sub">{sub}</span><span className="grow" />
        <span className="seg seg--box ev-seg">
          <button className={`seg__item ${t === "for" ? "seg__item--active" : ""}`} onClick={() => setTab("for")}>Supporting evidence<span className="ev-seg__n">{forIdx.length}</span></button>
          <button className={`seg__item ${t === "against" ? "seg__item--active" : ""}`} onClick={() => setTab("against")}>Counter-evidence<span className="ev-seg__n">{agIdx.length}</span></button>
        </span>
      </div>
      <CorrTable it={it} indices={active} />
    </div>
  );
}
function CorrTable({ it, indices }: { it: InitiativeDetail; indices: number[] }) {
  const [att, setAtt] = useState<{ ci: number; ai: number } | null>(null);
  if (!indices.length) return <p className="faint" style={xs}>None linked yet.</p>;
  return (
    <div className="col gap2">
      {indices.map((ci) => {
        const c = it.correlations[ci];
        return (
          <div key={ci} className={`corr-item open ${c.rejected ? "corr-item--rej " : ""}`}>
            <div className="corr-item__att">
              {(c.attached || []).map((a, ai) => (
                <div key={ai} className="att-row" onClick={() => setAtt({ ci, ai })}>
                  <span className="att-row__lead"><AttLead a={a} /></span>
                  <span className="att-row__t">{a.label}</span>
                  <span className="att-row__tag">{ATT_TAG[a.type]}</span>
                  <span className="att-row__by"><AttMeta a={a} /></span>
                  <span className="att-row__go"><Icon name="chevRight" size={13} /></span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
      <AttDrawer it={it} att={att} onClose={() => setAtt(null)} />
    </div>
  );
}
function AttLead({ a }: { a: Correlation["attached"][number] }) {
  if (a.type === "file") { const ext = (a.label.split(".").pop() || "txt").toLowerCase(); return <FileBadge ext={ext} size={22} />; }
  if (a.by && a.by !== "system") return <Avatar name={memberName(a.by)} size="sm" />;
  const b = /datadog/i.test(a.label) ? "datadog" : /stripe/i.test(a.label) ? "stripe" : /apple|rum/i.test(a.label) ? "apple" : /edge|cdn/i.test(a.label) ? "cloudflare" : "datadog";
  return <BrandLogo name={b} size={22} />;
}
function AttMeta({ a }: { a: Correlation["attached"][number] }) {
  if (a.type === "meeting") return <>{a.when}</>;
  return <>{a.by === "system" ? "Atmos · " + a.when : memberName(a.by!) + " · " + a.when}</>;
}
function AttDrawer({ it, att, onClose }: { it: InitiativeDetail; att: { ci: number; ai: number } | null; onClose: () => void }) {
  const c = att ? it.correlations[att.ci] : null;
  const a = c ? c.attached[att!.ai] : null;
  const who = a && a.by && a.by !== "system" ? memberName(a.by) : "Atmos";
  return (
    <Drawer open={!!a} onClose={onClose} eyebrow={a && c ? `${ATT_TAG[a.type] || "EVIDENCE"} · ${c.a} ↔ ${c.b}` : ""} title={a?.label ?? ""}>
      {a && c && (
        <div className="att-detail">
          {a.type === "message" ? (
            <div className="att-bubble">
              <div className="att-bubble__head"><Avatar name={who} size="sm" /><span className="strong">{who}</span><span className="att-bubble__ch">#checkout-incident</span><span className="att-bubble__time">{a.when} ago</span></div>
              <div className="att-bubble__txt">{a.label}. Repro is consistent when traffic scales from zero — the first request eats the cold-start. Trace attached in thread.</div>
            </div>
          ) : a.type === "transcript" ? (
            <div className="att-script">
              {[[who, a.label + "."], ["Alberto Ruiz", "So it only shows up under burst — not steady load?"], [who, "Right. Steady state is fine. It’s the scale-from-zero window that hurts."]].map((t, i) => (
                <div key={i} className="att-turn"><span className="att-turn__sp">{t[0]}</span><span className="att-turn__tx">{t[1]}</span></div>
              ))}
            </div>
          ) : (
            <div className="att-state">
              <div className="att-state__row"><span className="att-state__k">Statement</span><span className="strong">{a.label}</span></div>
              <div className="att-state__row"><span className="att-state__k">Source</span><span className="row gap2"><BrandLogo name={c.src.split(" ")[0].toLowerCase()} /><span>{c.src}</span></span></div>
              <div className="att-state__row"><span className="att-state__k">Observed</span><span className="num">{a.when} ago · across {c.records} records</span></div>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

function UnrelatedPage({ onBack }: PaneProps & { onBack: () => void }) {
  const toast = useToast();
  const SRC_ICON: Record<string, string> = { chat: "💬", transcript: "🎙️", meeting: "🎙️", file: "📄", page: "📃" };
  const [signals, setSignals] = useState([
    { source: "chat", label: "Wishlist save fails intermittently", when: "2h" },
    { source: "page", label: "Search latency complaint (EU)", when: "5h" },
    { source: "transcript", label: "PM asked about gift-card flow", when: "1d" },
  ]);
  const move = (i: number, verb: string) => { const s = signals[i]; setSignals(signals.filter((_, k) => k !== i)); toast(verb === "task" ? `Task created from “${s.label.slice(0, 28)}…” · sent to Decide` : "Dismissed as noise", { kind: verb === "task" ? "accent" : undefined }); };
  return (
    <div className="fade-in">
      <Button size="sm" variant="ghost" style={{ marginBottom: 14, paddingLeft: 6 }} onClick={onBack}><Icon name="chevLeft" size={14} />All hypotheses</Button>
      <div className="block__head">
        <h3 style={{ fontSize: "var(--t-subtitle)" }}>Unrelated post-initiative proposed solution</h3><span className="tab__count">{signals.length}</span>
        <span className="grow" /><span className="chip chip--mono"><span className="dot" />UNSORTED</span>
      </div>
      <p className="faint" style={{ ...xs, margin: "-4px 0 14px" }}>Captured signals the agent could not map to a hypothesis. Create a task from one, or dismiss it as noise.</p>
      <table className="tbl">
        <thead><tr><th>Signal</th><th>Source</th><th>When</th><th /></tr></thead>
        <tbody>
          {signals.map((s, i) => (
            <tr key={i}>
              <td><span className="strong" style={{ fontSize: "var(--t-sm)" }}>{s.label}</span></td>
              <td><span className="status" style={xs}>{SRC_ICON[s.source] || "📄"} {s.source}</span></td>
              <td className="mono faint" style={xs}>{s.when} ago</td>
              <td className="td-right">
                <Button size="sm" onClick={() => move(i, "task")}><Icon name="arrowR" size={13} />Move to Decide</Button>{" "}
                <Button size="sm" variant="ghost" onClick={() => move(i, "dismiss")}>Dismiss</Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* signal graph page (SVG) */
function ValidateGraph({ onBack }: PaneProps & { onBack: () => void }) {
  const [sel, setSel] = useState<string | null>(null);
  const W = 880, H = 480, cx = W / 2, cy = H / 2;
  const col: Record<string, string> = { core: "var(--ink-panel)", entity: "var(--accent)", signal: "var(--info)", kg: "var(--success)" };
  const groups: Record<string, string[]> = { entity: ["Coupon validator", "Tax API", "Edge cache"], signal: ["Burst load", "p99 latency", "Apple Pay drop"], kg: ["Session resume", "Cart token"] };
  const rings: Record<string, { rx: number; ry: number }> = { entity: { rx: 188, ry: 100 }, signal: { rx: 312, ry: 162 }, kg: { rx: 402, ry: 196 } };
  type N = { id: string; label: string; kind: string; x: number; y: number; r: number };
  const nodes: N[] = [{ id: "core", label: "Problem", kind: "core", x: cx, y: cy, r: 34 }];
  const byId: Record<string, N> = { core: nodes[0] };
  Object.keys(groups).forEach((k, gi) => {
    groups[k].forEach((label, i) => {
      const a = (i / groups[k].length) * Math.PI * 2 + gi * 0.8 - Math.PI / 2;
      const n: N = { id: k[0] + i, label, kind: k, x: cx + Math.cos(a) * rings[k].rx, y: cy + Math.sin(a) * rings[k].ry, r: 17 };
      nodes.push(n); byId[n.id] = n;
    });
  });
  const edgeDefs = nodes.slice(1).map((n) => ({ from: "core", to: n.id }))
    .concat(([["e0", "s0"], ["e1", "s1"], ["s2", "k0"], ["e2", "s1"], ["k1", "s2"], ["e0", "k0"]] as [string, string][]).map((e) => ({ from: e[0], to: e[1] })));
  const legend: [string, string][] = [["Entities", "var(--accent)"], ["Live signals", "var(--info)"], ["KG nodes", "var(--success)"]];
  const nbr: Record<string, boolean> = {};
  if (sel) { nbr[sel] = true; edgeDefs.forEach((e) => { if (e.from === sel || e.to === sel) { nbr[e.from] = true; nbr[e.to] = true; } }); }

  return (
    <div className="fade-in">
      <Button size="sm" variant="ghost" style={{ marginBottom: 14, paddingLeft: 6 }} onClick={onBack}><Icon name="chevLeft" size={14} />All hypotheses</Button>
      <div className="block__head">
        <div className="col gap1"><span className="eyebrow">KNOWLEDGE GRAPH</span><h3>How this problem is grounded</h3></div>
        <span className="grow" />
        <div className="row gap4" style={{ flexWrap: "wrap" }}>
          {legend.map((l) => <span key={l[0]} className="status" style={xs}><span className="dot" style={{ background: l[1] }} />{l[0]}</span>)}
        </div>
      </div>
      <div className="cgraph-card">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%">
          {Object.keys(rings).map((k) => <ellipse key={k} cx={cx} cy={cy} rx={rings[k].rx} ry={rings[k].ry} fill="none" stroke="var(--hairline)" strokeWidth={1} opacity={0.45} />)}
          {edgeDefs.map((e, i) => {
            const a = byId[e.from], b = byId[e.to]; if (!a || !b) return null;
            const on = sel ? e.from === sel || e.to === sel : null;
            return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              stroke={on == null ? "var(--hairline)" : on ? "var(--accent)" : "var(--hairline)"}
              strokeWidth={on ? 2.4 : 1.3} opacity={on == null ? 1 : on ? 1 : 0.35} />;
          })}
          {nodes.map((n) => {
            const c = col[n.kind];
            const dim = sel ? (nbr[n.id] || n.id === "core" ? 1 : 0.3) : 1;
            if (n.kind === "core") return (
              <g key={n.id} style={{ cursor: "pointer", opacity: dim }} onClick={() => setSel(null)}>
                <circle cx={n.x} cy={n.y} r={n.r} fill={c} />
                <text x={n.x} y={n.y + 4} textAnchor="middle" fontFamily="var(--mono)" fontSize={11} fontWeight={500} fill="#fff">Problem</text>
              </g>
            );
            return (
              <g key={n.id} style={{ cursor: "pointer", opacity: dim }} onClick={() => setSel(sel === n.id ? null : n.id)}>
                <circle cx={n.x} cy={n.y} r={n.r} fill={`color-mix(in srgb, ${c} 13%, var(--over))`} stroke={c} strokeWidth={1.7} />
                <circle cx={n.x} cy={n.y} r={3.2} fill={c} />
                <text x={n.x} y={n.y + n.r + 14} textAnchor="middle" fontFamily="var(--mono)" fontSize={10} fill="var(--text-2)">{n.label}</text>
              </g>
            );
          })}
        </svg>
        <div className="cgraph-foot">
          <span className="mono faint" style={xs}>{nodes.length} nodes · {edgeDefs.length} edges · avg grounding <b className="strong" style={{ color: "var(--accent)" }}>0.63</b></span>
          <span className="faint" style={{ ...xs, marginLeft: "auto" }}>Click a node to trace its path back to the problem</span>
        </div>
      </div>
    </div>
  );
}

/* ============================================================ Decide ======= */
const FLOW_LABEL: Record<string, string> = { tech: "Tech", design: "Design", nontech: "Non-tech" };
/* attached-signal vocab (ported from paneDecide WORTH/REL/SRC_ICON):
   worth verdict → [label, color]; relation → [label, color]; source → icon. */
const WORTH: Record<string, [string, string]> = {
  green: ["worth it", "var(--success)"], yellow: ["maybe", "var(--warn)"],
  grey: ["neutral", "var(--text-3)"], red: ["not worth it", "var(--danger)"],
};
const REL: Record<string, [string, string]> = {
  aligns: ["aligns", "var(--success)"], contradicts: ["contradicts", "var(--danger)"], neither: ["related", "var(--text-3)"],
};
const SRC_ICON: Record<string, string> = { chat: "💬", transcript: "🎙️", meeting: "🎙️", file: "📄", page: "📃" };
function solEstimate(s: Solution) {
  const plan = s.plan || [], dd = plan.reduce((a, t) => a + (t.devDays || 0), 0);
  const team = (s.team || []).reduce((a, r) => a + r.count, 0) || 1;
  const mx = plan.reduce((a, t) => Math.max(a, t.devDays || 0), 0);
  return { devDays: dd, team, weeks: Math.max(1, Math.ceil(Math.max(mx, dd / team) / 5)) };
}
function topHypIdx(it: InitiativeDetail) { let b = 0, bc = -1; it.hypotheses.forEach((h, i) => { if (h.conf > bc) { bc = h.conf; b = i; } }); return b; }

/* ATTACHED SIGNALS — the signals routed onto this solution, rendered as .signal-card
   cells. Each card: source icon + label, a colored relation + worth verdict, a "how"
   line, and member sub-signals. Verdict/relation colors ported from paneDecide. */
function AttachedSignals({ sigs }: { sigs: NonNullable<Solution["attachedSignals"]> }) {
  const worthOf = (k: string) => WORTH[k] || WORTH.grey;
  const relOf = (k: string) => REL[k] || REL.neither;
  return (
    <Block eyebrow="ATTACHED SIGNALS" title="Evidence routed onto this solution" boxed>
      <p className="faint" style={{ ...xs, margin: "0 0 12px", lineHeight: 1.5 }}>
        Signals Atmos routed here from Validate — each carries a <b className="strong">worth verdict</b> and a <b className="strong">relation</b> to this solution.
      </p>
      <div className="sig-grid">
        {sigs.map((sig) => {
          const wv = worthOf(sig.worth), rl = relOf(sig.relation);
          return (
            <div key={sig.id} className="signal-card">
              <div className="row gap2" style={{ alignItems: "flex-start" }}>
                <span style={{ fontSize: 16, lineHeight: 1.2, flex: "none" }}>{SRC_ICON[sig.source] || "📄"}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="strong" style={{ fontSize: "var(--t-sm)", lineHeight: 1.35 }}>{sig.label}</div>
                  <div className="row gap2" style={{ ...xs, fontWeight: 500, marginTop: 4, flexWrap: "wrap" }}>
                    <span style={{ color: rl[1] }}>{rl[0]}</span>
                    <span style={{ color: "var(--text-3)" }}>·</span>
                    <span className="status" style={{ color: wv[1] }}><span className="dot" style={{ background: wv[1] }} />{wv[0]}</span>
                  </div>
                </div>
              </div>
              <p className="signal-card__how">{sig.how}</p>
              {sig.subs.length > 0 && (
                <div className="col" style={{ gap: 0, marginTop: 8 }}>
                  {sig.subs.map((sub, k) => (
                    <div key={k} className="row gap2" style={{ padding: "5px 0", alignItems: "flex-start" }}>
                      <Avatar name={memberName(sub.by)} size="sm" />
                      <span style={{ fontSize: "var(--t-xs)", color: "var(--text-2)", lineHeight: 1.4 }}>{sub.label}</span>
                      <span className="mono faint" style={{ fontSize: 9, marginLeft: "auto", whiteSpace: "nowrap" }}>{sub.when} ago</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Block>
  );
}

/* HYPOTHESIS ALIGNMENT — the scored-against-every-hypothesis body the reference
   renders (port of solAlignSection): the All / Anchored-only filter header + one
   hcard per hypothesis, anchored sorted first, the aligned one highlighted, each
   carrying its rationale. Shared by the per-candidate-row expansion in the list
   AND the opened-solution detail page so both stay identical to the reference. */
function AlignSection({ it, s }: { it: InitiativeDetail; s: Solution }) {
  const [filter, setFilter] = useState<"all" | "anchored">("all");
  const top = topHypIdx(it);
  let idx = it.hypotheses.map((_, k) => k);
  idx.sort((a, b) => {
    const aa = it.hypotheses[a].anchored ? 1 : 0, ba = it.hypotheses[b].anchored ? 1 : 0;
    if (aa !== ba) return ba - aa;
    return it.hypotheses[b].conf - it.hypotheses[a].conf;
  });
  if (filter === "anchored") idx = idx.filter((k) => it.hypotheses[k].anchored);
  return (
    <>
      <div className="row between wrap gap2" style={{ marginBottom: 11, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <span className="eyebrow" style={{ display: "block" }}>HYPOTHESIS ALIGNMENT</span>
          <span className="faint" style={{ ...xs, lineHeight: 1.5 }}>Every hypothesis this solution is scored against — the aligned one is highlighted.</span>
        </div>
        <span className="seg seg--box">
          {(["all", "anchored"] as const).map((f) => (
            <button key={f} className={`seg__item ${filter === f ? "seg__item--active" : ""}`} onClick={(e) => { e.stopPropagation(); setFilter(f); }}>
              {f === "all" ? "All" : "Anchored only"}
            </button>
          ))}
        </span>
      </div>
      <div className="col gap2">
        {idx.length ? idx.map((k) => {
          const h = it.hypotheses[k], aligned = s.hyp === k;
          return (
            <div key={k} className={`hcard${aligned ? " hcard--current" : ""}`} style={{ cursor: "default", gap: 8 }}>
              <div className="row gap2" style={{ flexWrap: "wrap", alignItems: "center" }}>
                {h.anchored
                  ? <span className="chip chip--accent chip--mono">ANCHORED · {hypCode(k)}</span>
                  : <span className="chip chip--mono">{hypCode(k)}</span>}
                {k === top && <span className="chip chip--mono chip--ok">TOP CONFIDENCE</span>}
                {aligned && <span className="chip chip--mono chip--active">ALIGNED</span>}
                <span className="grow" />
                <span className="chip chip--mono">{h.conf.toFixed(2)}</span>
              </div>
              <div className="hcard__t" style={{ fontSize: "var(--t-sm)" }}>{h.t}</div>
              <p className="faint" style={{ ...xs, lineHeight: 1.5, margin: 0 }}>
                {aligned && <b className="strong" style={{ color: "var(--accent)" }}>This solution is aligned to this hypothesis. </b>}
                {h.rationale}
              </p>
            </div>
          );
        }) : <p className="faint" style={xs}>No anchored hypothesis to show — switch the filter to “All”.</p>}
      </div>
    </>
  );
}
/* Detail-page usage: the AlignSection rendered inside the opened solution page's
   block-card (kept intact per the task). */
function SolAlignment({ it, s }: { it: InitiativeDetail; s: Solution }) {
  return <AlignSection it={it} s={s} />;
}

function DecidePane(props: PaneProps) {
  const [sol, setSol] = useState<number | null>(null);
  if (sol != null) return <SolutionPage {...props} i={sol} onBack={() => setSol(null)} />;
  return <SolutionList {...props} onOpen={setSol} />;
}
function SolutionList({ it, onOpen }: PaneProps & { onOpen: (i: number) => void }) {
  return (
    <>
      <div className="block__head"><h3 style={{ fontSize: "var(--t-subtitle)" }}>Solution candidates</h3><span className="tab__count">{it.solutions.length}</span></div>
      <div className="sol-list">
        {it.solutions.map((s, i) => <SolutionRow key={i} it={it} s={s} i={i} onOpen={onOpen} />)}
      </div>
    </>
  );
}
/* One candidate row (port of the reference solBlock): the row carries a per-row
   ALIGNMENT affordance — the ANCHORED·HYP / ALIGNS·HYP chip inline in the meta AND
   a dedicated "Alignment" toggle button that expands the full solAlignSection
   (every hypothesis this solution is scored against, with the All / Anchored
   filter) inline beneath the row. Clicking the row body/rank/chev opens the
   solution detail page as before. */
function SolutionRow({ it, s, i, onOpen }: { it: InitiativeDetail; s: Solution; i: number; onOpen: (i: number) => void }) {
  const [alignOpen, setAlignOpen] = useState(false);
  const top = topHypIdx(it);
  const h = s.hyp != null ? it.hypotheses[s.hyp] : null;
  return (
    <div className="sol-block">
      <div className="sol-block__head">
        <span className="hyprow__rank" onClick={() => onOpen(i)} style={{ cursor: "pointer" }}>{s.current ? <Icon name="star" size={15} /> : i + 1}</span>
        <div className="grow" onClick={() => onOpen(i)} style={{ cursor: "pointer", minWidth: 0 }}>
          <div className="hyprow__t">{s.t}</div>
          <div className="hyprow__m">
            <span className="ent-code">{solCode(i)}</span>
            {s.current && <span className="chip chip--accent chip--mono">CURRENT</span>}
            {s.hyp == null
              ? <span className="chip chip--mono">UNALIGNED</span>
              : h && <><span className={`chip chip--mono${h.anchored ? " chip--accent" : ""}`}>{h.anchored ? "ANCHORED · " : "ALIGNS · "}{hypCode(s.hyp)}</span>{s.hyp === top && <span className="chip chip--mono chip--ok">TOP CONFIDENCE</span>}</>}
            <span>Effort {s.effort}</span><span>·</span>
            <span className="status"><span className={`dot ${s.verdict === "worth it" ? "dot--success" : "dot--warn"}`} />{s.verdict}</span>
          </div>
        </div>
        <Button size="sm" className={alignOpen ? "sol-block__toggle open" : "sol-block__toggle"}
          onClick={(e) => { e.stopPropagation(); setAlignOpen((o) => !o); }}>
          <Icon name="layers" size={13} />Alignment <Icon name="chevDown" size={13} />
        </Button>
        <span className="hyprow__chev" onClick={() => onOpen(i)} style={{ cursor: "pointer" }}><Icon name="chevRight" size={16} /></span>
      </div>
      {alignOpen && (
        <div className="sol-block__sigs" style={{ paddingTop: 13 }}>
          <AlignSection it={it} s={s} />
        </div>
      )}
    </div>
  );
}
function SolutionPage({ it, i, onBack, setPhase, router }: PaneProps & { i: number; onBack: () => void }) {
  const toast = useToast();
  const [openTask, setOpenTask] = useState<Record<string, boolean>>({});
  const s = it.solutions[i];
  const hyp = (s.hyp != null && it.hypotheses[s.hyp]) || it.hypotheses.find((h) => h.anchored) || it.hypotheses[0];
  const im = s.impact;
  const est = solEstimate(s);
  return (
    <div className="fade-in">
      <Button size="sm" variant="ghost" style={{ marginBottom: 14, paddingLeft: 6 }} onClick={onBack}><Icon name="chevLeft" size={14} />All candidates</Button>
      <div className="detail-grid">
        <div className="col" style={{ gap: 0, minWidth: 0 }}>
          <div className="detail-hero">
            <div className="row gap2" style={{ marginBottom: 11 }}>
              <span className="chip chip--mono ent-chip">{solCode(i)}</span>
              {s.current ? <span className="chip chip--accent chip--mono">CURRENT</span> : <span className="chip chip--mono">CANDIDATE</span>}
              <span className="chip chip--mono">EFFORT {s.effort}</span>
              <span className="status" style={xs}><span className={`dot ${s.verdict === "worth it" ? "dot--success" : "dot--warn"}`} />{s.verdict}</span>
            </div>
            <h2 style={{ fontSize: 24, lineHeight: 1.3, marginBottom: 13 }}>{s.t}</h2>
            <p className="lead" style={{ marginBottom: 0 }}>{s.detail}</p>
          </div>
          <div className="block-card">
            {im && (
              <Block eyebrow={(im.northstar ? "NORTH STAR · " : "") + "WHAT WE'RE TARGETING"} title={im.metric} boxed>
                <div className="kpis">
                  <Kpi l="Current" v={im.current} />
                  <Kpi l="Target" v={im.target} mod="accent" onClick={() => router.push("/data")} />
                  <Kpi l="Expected lift" v={im.lift} />
                  <Kpi l="Confidence" v={im.conf.toFixed(2)} />
                </div>
                <p className="faint" style={{ ...xs, marginTop: 10, lineHeight: 1.5 }}>≈ <b className="strong">{im.dollars}</b> recovered{im.window ? " · " + im.window : ""}</p>
              </Block>
            )}
            <Block eyebrow="THE IMPACT" title="What changes if we ship this" boxed>
              {(s.secondary || []).map((x, k) => (
                <div key={k} className="tk__row" style={{ padding: "9px 0", borderBottom: "1px solid var(--hairline)" }}>
                  <span className="tk__k" style={{ fontSize: "var(--t-sm)" }}>{x.label}</span>
                  <span className="row gap2" style={{ fontSize: "var(--t-sm)" }}><span className="faint">{x.from}</span><Icon name="arrowR" size={12} /><span className="strong">{x.to}</span></span>
                </div>
              ))}
              <p style={{ fontSize: "var(--t-body)", lineHeight: 1.7, color: "var(--text)", marginTop: 14 }}>{s.outcome}</p>
            </Block>
            <Block eyebrow="HOW IT WORKS" boxed><p style={{ fontSize: "var(--t-body)", lineHeight: 1.7, color: "var(--text)" }}>{s.how ?? s.detail}</p></Block>
            {s.risks && s.risks.length > 0 && (
              <Block eyebrow="RISKS & DEPENDENCIES" boxed>
                {s.risks.map((r, k) => (
                  <div key={k} className="row gap2" style={{ padding: "7px 0", fontSize: "var(--t-sm)", color: "var(--text-2)", lineHeight: 1.5 }}><Icon name="flag" size={13} /><span>{r}</span></div>
                ))}
              </Block>
            )}
          </div>
          {s.attachedSignals && s.attachedSignals.length > 0 && (
            <div className="block-card"><AttachedSignals sigs={s.attachedSignals} /></div>
          )}
          {/* HYPOTHESIS ALIGNMENT — pad the inner content off the block-card
              border so the All / Anchored toggle and HYP rows don't sit flush
              against the edge (matches the .block--box padding of the sections
              above). AlignSection renders raw content, not a padded <Block>. */}
          <div className="block-card"><div style={{ padding: "20px 24px" }}><SolAlignment it={it} s={s} /></div></div>
          <div className="block-card">
            <Block eyebrow="WHAT IT TAKES" title="The team, the effort, and every task this creates in Act" boxed>
              <div className="kpis"><Kpi l="Team" v={est.team + " people"} /><Kpi l="Effort" v={est.devDays + " dev-days"} /><Kpi l="Timeline" v={"≈" + est.weeks + "w"} /></div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 16, margin: "14px 0 22px" }}>
                {(s.team || []).map((r, k) => (
                  <span key={k} className="status" style={xs}>
                    <AvatarStack>{(r.who || []).slice(0, r.count).map((id) => <Avatar key={id} name={memberName(id)} size="sm" />)}</AvatarStack>
                    <span className="faint" style={{ marginLeft: 3 }}>{r.count} {r.role}</span>
                  </span>
                ))}
              </div>
              <div className="block__head" style={{ marginBottom: 2 }}><span className="eyebrow">TASKS CREATED IN ACT</span><span className="tab__count">{(s.plan || []).length}</span><span className="grow" /><span className="faint" style={{ fontSize: 9 }}>expand any for detail</span></div>
              <div className="col" style={{ gap: 0, borderTop: "1px solid var(--hairline)" }}>
                {(s.plan || []).map((t, ti) => {
                  const key = i + "_" + ti, isOpen = !!openTask[key], who = t.who ? memberName(t.who) : null;
                  return (
                    <div key={ti} className={`xrow${isOpen ? " open" : ""}`}>
                      <div className="xrow__head" onClick={() => setOpenTask({ ...openTask, [key]: !isOpen })}>
                        <span className="xrow__exp"><Icon name="chevDown" size={14} /></span>
                        <span className="xrow__name">{t.name}</span>
                        <span className="xrow__meta">
                          {who && <Avatar name={who} size="sm" />}
                          {t.flow && <span className="role-pill">{FLOW_LABEL[t.flow] || t.flow}</span>}
                          <span className="xrow__dd">{t.devDays}d</span>
                        </span>
                      </div>
                      <div className="xrow__body">
                        <p className="xrow__means">{t.means}</p>
                        {(t.subs || []).map((x, k) => <div key={k} className="xrow__sub"><Icon name="check" size={12} /><span>{x}</span></div>)}
                        <Button size="sm" variant="accent" style={{ marginTop: 13 }} onClick={() => setPhase("Act")}>Open full ticket in Act <Icon name="arrowR" size={12} /></Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Block>
          </div>
        </div>
        <div className="drail">
          <div className="drail-card">
            <div className="drail__card"><span className="eyebrow">AT A GLANCE</span>
              <div className="statgrid">
                <Lstat label="Effort" v={s.effort} onClick={() => router.push("/data")} />
                <Lstat label="Supporting" v={s.signals} onClick={() => router.push("/data")} />
                <Lstat label="Dev-days" v={est.devDays} onClick={() => router.push("/data")} />
                <Lstat label="Team" v={est.team} onClick={() => router.push("/data")} />
              </div>
            </div>
            <div className="drail__card"><span className="eyebrow">ADDRESSES HYPOTHESIS</span>
              <div className="rlink" style={{ padding: "8px 4px", margin: "6px -4px 0" }} onClick={() => setPhase("Validate")}>
                <div className="hcard__t" style={{ fontSize: "var(--t-sm)", marginBottom: 8 }}>{hyp.t}</div>
                <span className="row gap2"><span className="chip chip--accent chip--mono">{hyp.anchored ? "ANCHORED · " : ""}{hyp.conf.toFixed(2)}</span><span className="rlink__a"><Icon name="arrowR" size={12} /></span></span>
              </div>
            </div>
          </div>
          <div className="drail__card"><span className="eyebrow">ACTIONS</span>
            <div className="col gap2" style={{ marginTop: 10 }}>
              {s.current
                ? <Button variant="accent" pill style={{ justifyContent: "center" }} onClick={() => setPhase("Act")}>Move to Act <Icon name="arrowR" size={13} /></Button>
                : <Button variant="primary" pill style={{ justifyContent: "center" }} onClick={() => toast("Set as current solution", { kind: "success" })}>Make current</Button>}
              <Button pill style={{ justifyContent: "center" }} onClick={() => toast("Added candidate tasks to Act", { kind: "accent" })}>Add tasks to Act</Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================ Act (board) === */
/* FIX 1 — the Act pane renders THIS initiative's real ticket board (Board · List ·
   Table), scoped to the initiative's tickets from @/lib/data/tasks. Clicking a
   ticket sets ?phase=Act&ticket=<id>; the expanded ticket page (shared
   TicketDetail) opens when ?ticket= is present; a back control clears ?ticket.
   Mirrors the reference paneAct + the .tkt ticket page in tasks.js. */
type ActView = "board" | "list" | "table";
/* the typed workflows a board can group by — one column per stage of the chosen
   type's ladder (Engineering / Design / Content / Bug), derived from LADDERS. */
const BOARD_TYPES: TaskType[] = ["tech", "design", "nontech", "bug"];

/* ------ Act atoms (real act.css classes, same as the tasks page) ------------- */
function ActTypeChip({ type }: { type: TaskType }) {
  const ty = TYPE[type] || TYPE.tech;
  return <span className="tchip" style={{ ["--tc" as any]: ty.color }}>{ty.short}</span>;
}
function ActPrioTag({ p }: { p: Priority }) {
  const pr = PRIO[p] || PRIO.P3;
  return (
    <span className="prio" title={`Priority · ${pr.label}`}>
      <span className="prio__dot" style={{ background: pr.color }} />{p}
    </span>
  );
}
function ActStagePill({ tk }: { tk: Ticket }) {
  const s = stageOf(tk);
  return (
    <span className="spill">
      <span className="spill__dot" style={{ background: PHASE[s.phase].color }} />{s.name}
    </span>
  );
}
const ActLabels = ({ labels }: { labels: string[] }) =>
  labels.length ? <>{labels.map((l) => <span key={l} className="lbl">{l}</span>)}</> : null;

const ACT_KPI_COLOR: Record<string, string> = {
  total: "var(--accent)", progress: "var(--accent)", review: "var(--info)",
  bugs: "var(--danger)", done: "var(--success)",
};

function ActPane({ it, router, params, toast }: PaneProps) {
  const iniKey = iniKeyForId(it.id);
  const [tasks, setTasks] = useState<Ticket[]>([]);
  const [view, setView] = useState<ActView>("board");
  /* board mode is scoped to ONE workflow type — its columns are that type's
     stages. Switching type swaps the columns (mirrors ref ACT.board). */
  const [board, setBoard] = useState<TaskType>("tech");
  const [q, setQ] = useState("");
  const [localF, setLocalF] = useState<{ type: string; pri: string; metric: string }>({ type: "", pri: "", metric: "" });
  /* "New task" flow — the shared CreateTaskModal (Task / Bug picker inside). */
  const [createOpen, setCreateOpen] = useState(false);
  const addTicket = (t: Ticket) => setTasks((prev) => [...prev, t]);

  useEffect(() => { getInitiativeTickets(it.id).then(setTasks); }, [it.id]);

  /* FIX 2 — fill the pane: add `act-fill` to the ancestor <main class="main"> so
     act.css collapses the vacant top/left space (dbody padding:0, .actx / .tkt
     flex-fill) and the board owns its own scroll. Removed on unmount / phase
     switch so the other panes scroll normally. */
  useEffect(() => {
    const m = document.querySelector(".main");
    m?.classList.add("act-fill");
    return () => m?.classList.remove("act-fill");
  }, []);

  const ticketId = params.get("ticket");
  const openT = ticketId ? tasks.find((t) => t.id === ticketId) || null : null;

  /* clicking a ticket → ?phase=Act&ticket=<id>; back → clears ?ticket. */
  const openTicket = (id: string) => {
    const nq = new URLSearchParams(params.toString());
    nq.set("phase", "Act"); nq.set("ticket", id);
    router.push(`/initiatives/${it.id}?${nq}`);
  };
  const closeTicket = () => {
    const nq = new URLSearchParams(params.toString());
    nq.delete("ticket");
    router.push(`/initiatives/${it.id}${nq.toString() ? `?${nq}` : ""}`);
  };

  /* stage move (click-to-move; DnD deferred like the tasks page). */
  const move = (id: string, ph: ActPhase) => {
    setTasks((prev) => prev.map((t) => {
      if (t.id !== id || phaseOf(t) === ph) return t;
      const moved = { ...t, si: siForPhase(t, ph) };
      toast(`${moved.id} → ${stageOf(moved).name}`, { kind: "success" });
      return moved;
    }));
  };
  /* board move → a SPECIFIC stage index in the workflow's ladder (the board's
     columns are stages, not the 4 universal phases). */
  const moveToStage = (id: string, si: number) => {
    setTasks((prev) => prev.map((t) => {
      if (t.id !== id || t.si === si) return t;
      const moved = { ...t, si };
      toast(`${moved.id} → ${stageOf(moved).name}`, { kind: "success" });
      return moved;
    }));
  };

  const c = useMemo(() => countTasks(tasks.filter((t) => !t.sub)), [tasks]); // KPIs count board tickets, not sub-tasks
  const visible = useMemo(() => {
    const needle = q.toLowerCase();
    const met = localF.metric ? ACT_METRICS[localF.metric as MetricKey] : null;
    return tasks.filter((t) => {
      if (t.sub) return false; // sub-tasks live only under their parent, never on the board (ref .sub)
      if (localF.type && t.type !== localF.type) return false;
      if (localF.pri && t.pri !== localF.pri) return false;
      if (met && !met(t)) return false;
      if (needle && !t.title.toLowerCase().includes(needle) && !t.id.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [tasks, localF.type, localF.pri, localF.metric, q]);

  const anyFilter = !!(localF.type || localF.pri || localF.metric || q);
  const clearFilters = () => { setLocalF({ type: "", pri: "", metric: "" }); setQ(""); };

  /* no Act board mapped for this initiative → keep the honest empty state. */
  if (!iniKey) {
    return (
      <div className="empty" style={{ padding: "72px 24px" }}>
        <div className="empty__icon"><Icon name="rocket" size={22} /></div>
        <h3 style={{ fontSize: 16 }}>No tickets yet</h3>
        <p style={{ maxWidth: 460 }}>
          This initiative doesn’t have an Act board with execution tickets yet. Tickets appear
          here once a solution moves to Act.
        </p>
      </div>
    );
  }

  /* expanded ticket page (shared with My tasks). Sub-tasks + bugs are real child
     tickets from this pool; clicking one opens its own page; creating one adds it
     to the pool (so it also shows on the board). */
  if (openT) return (
    <TicketDetail tk={openT} backLabel="Act board" onBack={closeTicket} onMove={move}
      subTickets={childrenOf(tasks, openT.id)} pool={tasks} onOpenTicket={openTicket} onCreateChild={addTicket} />
  );

  return (
    <div className="actx fade-in">
      <ActHead
        view={view}
        setView={(v) => { setView(v); if (v === "board") setLocalF((s) => ({ ...s, type: "" })); }}
        board={board} setBoard={setBoard}
        f={localF} setLocalF={setLocalF} q={q} setQ={setQ}
        anyFilter={anyFilter} clearFilters={clearFilters}
        c={c} pool={tasks}
        onNew={() => setCreateOpen(true)}
      />
      <div className="actx-body">
        {view === "list" ? (
          <ActListView tickets={visible} onOpen={openTicket} />
        ) : view === "table" ? (
          <ActTableView tickets={visible} onOpen={openTicket} />
        ) : (
          <ActBoardView tickets={visible} type={board} onOpen={openTicket} onMoveStage={moveToStage} />
        )}
      </div>
      <CreateTaskModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        initiativeId={it.id}
        pool={tasks}
        onCreate={addTicket}
      />
    </div>
  );
}

/* KPI metric predicates (mirror lib/data/tasks METRICS, local to keep the pane self-contained). */
const ACT_METRICS: Record<MetricKey, (tk: Ticket) => boolean> = {
  progress: (tk) => phaseOf(tk) === "progress",
  review: (tk) => phaseOf(tk) === "review",
  bugs: (tk) => tk.bug && !isDone(tk),
  done: isDone,
};

function ActHead({
  view, setView, board, setBoard, f, setLocalF, q, setQ, anyFilter, clearFilters, c, pool, onNew,
}: {
  view: ActView; setView: (v: ActView) => void;
  board: TaskType; setBoard: (t: TaskType) => void;
  f: { type: string; pri: string; metric: string };
  setLocalF: React.Dispatch<React.SetStateAction<{ type: string; pri: string; metric: string }>>;
  q: string; setQ: (v: string) => void;
  anyFilter: boolean; clearFilters: () => void;
  c: ReturnType<typeof countTasks>; pool: Ticket[]; onNew: () => void;
}) {
  const [menu, setMenu] = useState<{ el: HTMLElement; items: MenuItem[] } | null>(null);
  const openMenu = (el: HTMLElement, items: MenuItem[]) => setMenu({ el, items });

  /* board mode: pick the WORKFLOW whose stages become the columns (ref ACT.board). */
  const boardMenu = (el: HTMLElement) => openMenu(el, BOARD_TYPES.map((k) => ({
    label: TYPE[k].label, sub: `${LADDERS[k].length} stages · ${pool.filter((t) => t.type === k && !t.sub).length} tasks`,
    dot: TYPE[k].color, selected: board === k, onClick: () => setBoard(k),
  })));

  const typeMenu = (el: HTMLElement) => openMenu(el, [
    { label: "All types", selected: !f.type, onClick: () => setLocalF((s) => ({ ...s, type: "" })) },
    { sep: true, label: "" },
    ...(Object.keys(TYPE) as TaskType[]).map((k) => ({
      label: TYPE[k].label, sub: String(pool.filter((t) => t.type === k).length),
      dot: TYPE[k].color, selected: f.type === k,
      onClick: () => setLocalF((s) => ({ ...s, type: k })),
    })),
  ]);
  const priMenu = (el: HTMLElement) => openMenu(el, [
    { label: "All priorities", selected: !f.pri, onClick: () => setLocalF((s) => ({ ...s, pri: "" })) },
    { sep: true, label: "" },
    ...(["P1", "P2", "P3", "P4"] as Priority[]).map((p) => ({
      label: `${p} · ${PRIO[p].label}`, dot: PRIO[p].color, selected: f.pri === p,
      onClick: () => setLocalF((s) => ({ ...s, pri: p })),
    })),
  ]);
  const metricMenu = (el: HTMLElement) => openMenu(el, [
    { label: "All tasks", selected: !f.metric, onClick: () => setLocalF((s) => ({ ...s, metric: "" })) },
    { sep: true, label: "" },
    ...(["progress", "review", "bugs", "done"] as MetricKey[]).map((mk) => ({
      label: ACT_METRIC_LABEL[mk], selected: f.metric === mk,
      onClick: () => setLocalF((s) => ({ ...s, metric: mk })),
    })),
  ]);

  const kpiClick = (key: string) => {
    if (key === "total") { setLocalF((s) => ({ ...s, metric: "" })); setView("list"); return; }
    setLocalF((s) => ({ ...s, metric: s.metric === key ? "" : key }));
    setView("list");
  };

  const kpiCell = (key: string, label: string, value: ReactNode) => {
    const on = key !== "total" && f.metric === key;
    return (
      <button type="button" className={`actx-kpi actx-kpi--btn ${on ? "is-on" : ""}`}
        data-kpi={key} style={{ ["--kc" as any]: ACT_KPI_COLOR[key] || "var(--text-strong)" }}
        title={`Show ${label.toLowerCase()} in a list`} onClick={() => kpiClick(key)}>
        <div className="actx-kpi__l">{label}</div>
        <div className="actx-kpi__v">{value}</div>
      </button>
    );
  };

  return (
    <div className="actx-head">
      <div className="actx-top">
        <div className="actx-views">
          <Segmented<ActView>
            value={view} onChange={setView}
            items={[
              { value: "board", label: <><Icon name="grid" size={13} />Board</> },
              { value: "list", label: <><Icon name="card" size={13} />List</> },
              { value: "table", label: <><Icon name="db" size={13} />Table</> },
            ]}
          />
        </div>
        <div className="actx-filters">
          {view === "board" ? (
            <button className="actx-fbtn is-sel" data-filter="wf" title="Workflow — its stages are the board columns"
              onClick={(e) => boardMenu(e.currentTarget)}>
              <span className="tchip" style={{ ["--tc" as any]: TYPE[board].color }}>{TYPE[board].short}</span>
              {TYPE[board].label}<Icon name="chevDown" size={10} />
            </button>
          ) : (
            <button className={`actx-fbtn ${f.type ? "is-on" : ""}`} data-filter="type" onClick={(e) => typeMenu(e.currentTarget)}>
              {f.type ? TYPE[f.type as TaskType].label : "Type"}<Icon name="chevDown" size={10} />
            </button>
          )}
          <button className={`actx-fbtn ${f.pri ? "is-on" : ""}`} data-filter="pri" onClick={(e) => priMenu(e.currentTarget)}>
            {f.pri ? PRIO[f.pri as Priority].label : "Priority"}<Icon name="chevDown" size={10} />
          </button>
          {f.metric && (
            <button className="actx-fbtn is-on" data-filter="metric" onClick={(e) => metricMenu(e.currentTarget)}>
              <Icon name="filter" size={11} />{ACT_METRIC_LABEL[f.metric as MetricKey]}<Icon name="chevDown" size={10} />
            </button>
          )}
          {anyFilter && (
            <button className="actx-fbtn actx-fbtn--clear" data-fclear onClick={clearFilters}>
              <Icon name="x" size={11} />Clear
            </button>
          )}
        </div>
        <div className="actx-search">
          <Icon name="search" size={13} />
          <input placeholder="Search tasks…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Button size="sm" variant="accent" onClick={onNew} style={{ marginLeft: "auto" }}>
          <Icon name="plus" size={13} />New task
        </Button>
      </div>

      <div className="actx-kpis">
        {kpiCell("total", "Tasks", c.total)}
        {kpiCell("progress", "In progress", c.progress)}
        {kpiCell("review", "In review", c.review)}
        {kpiCell("bugs", "Open bugs", c.bugs)}
        {kpiCell("done", "Done", `${c.done} / ${c.total}`)}
        <div className="actx-kpi actx-kpi--prog" style={{ flex: "none", maxWidth: 240 }}>
          <div className="actx-kpi__l">Completion</div>
          <div className="actx-progwrap">
            <div className="actx-prog"><span style={{ width: `${c.pct}%` }} /></div>
            <span className="actx-kpi__pct">{c.pct}%</span>
          </div>
        </div>
      </div>

      {menu && <Menu anchorEl={menu.el} open onClose={() => setMenu(null)} items={menu.items} />}
    </div>
  );
}
const ACT_METRIC_LABEL: Record<MetricKey, string> = {
  progress: "In progress", review: "In review", bugs: "Open bugs", done: "Done",
};

const ActEmpty = () => (
  <div className="actx-empty">
    <div className="actx-empty__i"><Icon name="search" size={22} /></div>
    <h3>Nothing here</h3>
    <p className="muted">No tasks match — adjust filters or clear the search.</p>
  </div>
);

/* ---- BOARD (one column per stage of the SELECTED workflow type) ----
   Columns come from LADDERS[type], so switching the workflow selector swaps the
   whole column set (Engineering → Backlog·In Progress·In Review·QA·Done, Bug →
   Triage·Investigating·Fixing·Verifying·Closed, …). Only tickets of that type
   show, grouped by their stage index; moving a card sets that stage. */
function ActBoardView({ tickets, type, onOpen, onMoveStage }:
  { tickets: Ticket[]; type: TaskType; onOpen: (id: string) => void; onMoveStage: (id: string, si: number) => void }) {
  const [moveMenu, setMoveMenu] = useState<{ el: HTMLElement; id: string } | null>(null);
  if (!tickets.length) return <ActEmpty />;
  const ladder: Stage[] = LADDERS[type];
  const inType = tickets.filter((t) => t.type === type);
  const cols = ladder.map((stage, i) => ({
    i, stage,
    items: inType.filter((t) => t.si === i).slice().sort(compareTickets),
  }));
  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100%" }}>
      <div className="kb-cap">
        <span className="kb-cap__l">BOARD</span>
        <span className="kb-cap__n"><span className="tchip" style={{ ["--tc" as any]: TYPE[type].color }}>{TYPE[type].short}</span>{TYPE[type].label}</span>
        <span className="faint" style={{ fontSize: 10 }}>stages flow left → right</span>
      </div>
      {inType.length === 0 ? (
        <div className="actx-empty" style={{ flex: 1 }}>
          <div className="actx-empty__i"><Icon name="grid" size={22} /></div>
          <h3>No {TYPE[type].label.toLowerCase()} tickets</h3>
          <p className="muted">Switch the workflow above, or create a task on this workflow.</p>
        </div>
      ) : (
        <div className="kb" style={{ flex: 1, minHeight: 0 }}>
          <div className="kb-cols" style={{ height: "100%" }}>
            {cols.map((col) => (
              <div key={col.i} className="kb-col">
                <div className="kb-col__h">
                  <span className="kb-col__t"><span className="spill__dot" style={{ background: PHASE[col.stage.phase].color }} />{col.stage.name}</span>
                  <span className="kb-col__n">{col.items.length}</span>
                </div>
                <div className="kb-col__body">
                  {col.items.length
                    ? col.items.map((t) => (
                      <ActBoardCard key={t.id} tk={t} onOpen={onOpen}
                        onMoveMenu={(el) => setMoveMenu({ el, id: t.id })} />
                    ))
                    : <div className="kb-empty faint">—</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {moveMenu && (
        <Menu anchorEl={moveMenu.el} open onClose={() => setMoveMenu(null)}
          items={ladder.map((stage, i) => ({
            label: stage.name, dot: PHASE[stage.phase].color,
            onClick: () => onMoveStage(moveMenu.id, i),
          }))} />
      )}
    </div>
  );
}
function ActBoardCard({ tk, onOpen, onMoveMenu }:
  { tk: Ticket; onOpen: (id: string) => void; onMoveMenu: (el: HTMLElement) => void }) {
  return (
    <div className="kb-card" data-card={tk.id}
      onClick={(e) => { if ((e.target as HTMLElement).closest("button")) return; onOpen(tk.id); }}>
      <div className="kb-card__top">
        <span className="kb-card__id">{tk.id}</span>
        <ActTypeChip type={tk.type} />
        {tk.bug && <span className="kb-flag" title="Bug"><Icon name="flag" size={10} /></span>}
        {tk.blocked && <span className="kb-block" title="Blocked"><Icon name="link" size={10} /></span>}
      </div>
      <div className={`kb-card__t ${isDone(tk) ? "lst-title--done" : ""}`}>{tk.title}</div>
      {tk.labels.length > 0 && <div className="kb-card__labels"><ActLabels labels={tk.labels} /></div>}
      <div className="kb-card__foot">
        <ActPrioTag p={tk.pri} />
        <span className="kb-card__est">{tk.est}h</span>
        <span className="grow" />
        <button className="kb-card__due mono" title="Move to…"
          onClick={(e) => { e.stopPropagation(); onMoveMenu(e.currentTarget); }}
          style={{ border: 0, background: "transparent", cursor: "pointer", color: "inherit", font: "inherit" }}>
          {tk.due || "—"}
        </button>
      </div>
    </div>
  );
}

/* ---- LIST (grouped by stage phase) ---- */
function ActListView({ tickets, onOpen }: { tickets: Ticket[]; onOpen: (id: string) => void }) {
  if (!tickets.length) return <ActEmpty />;
  const groups = PHASE_ORDER
    .map((k) => [PHASE[k].label, tickets.filter((t) => phaseOf(t) === k), PHASE[k].color] as [string, Ticket[], string])
    .filter((g) => g[1].length);
  return (
    <div className="lst">
      <div className="lst-head">
        <span className="lst-c-title">Task</span>
        <span className="lst-c-as">Initiative</span>
        <span className="lst-c-pri">Priority</span>
        <span className="lst-c-st">Stage</span>
        <span className="lst-c-est">Est</span>
        <span className="lst-c-due">Due</span>
      </div>
      {groups.map((g, gi) => {
        const rows = g[1].slice().sort(compareTickets);
        const doneN = rows.filter(isDone).length;
        return (
          <div key={gi} className="lst-group">
            <div className="lst-group__h">
              <span className="lst-group__dot" style={{ background: g[2] }} />
              <span className="lst-group__t">{g[0]}</span>
              <span className="lst-group__n">{rows.length}</span>
              <span className="lst-group__pct faint mono">{doneN}/{rows.length} done</span>
            </div>
            {rows.map((t) => <ActListRow key={t.id} tk={t} onOpen={onOpen} />)}
          </div>
        );
      })}
    </div>
  );
}
function ActListRow({ tk, onOpen }: { tk: Ticket; onOpen: (id: string) => void }) {
  return (
    <div className="lst-row" data-open={tk.id} onClick={() => onOpen(tk.id)}>
      <span className="lst-c-title">
        <span className="lst-id">{tk.id}</span>
        <ActTypeChip type={tk.type} />
        <span className={`lst-title ${isDone(tk) ? "lst-title--done" : ""}`}>
          {tk.bug && <><span className="kb-flag"><Icon name="flag" size={10} /></span>{" "}</>}
          {tk.title}
        </span>
        {tk.blocked && <span className="lst-blk" title="Blocked"><Icon name="link" size={11} /></span>}
        <ActLabels labels={tk.labels} />
      </span>
      <span className="lst-c-as"><ActIniChip k={tk.ini} /></span>
      <span className="lst-c-pri"><ActPrioTag p={tk.pri} /></span>
      <span className="lst-c-st"><ActStagePill tk={tk} /></span>
      <span className="lst-c-est mono">{tk.est}h</span>
      <span className="lst-c-due mono">{tk.due || "—"}</span>
    </div>
  );
}
function ActIniChip({ k }: { k: IniKey }) {
  const x = INIS[k];
  return (
    <span className="spill" title={`${x.code} · ${x.name}`}>
      <span className="spill__dot" style={{ background: x.color }} />{x.code}
    </span>
  );
}

/* ---- TABLE ---- */
function ActTableView({ tickets, onOpen }: { tickets: Ticket[]; onOpen: (id: string) => void }) {
  if (!tickets.length) return <ActEmpty />;
  const rows = tickets.slice().sort(compareTickets);
  return (
    <div className="atbl">
      <table>
        <thead>
          <tr>
            <th>ID</th><th>Task</th><th>Type</th>
            <th>Priority</th><th>Stage</th><th className="ar">Est</th><th className="ar">Due</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} data-open={t.id} onClick={() => onOpen(t.id)} style={{ cursor: "pointer" }}>
              <td className="mono atbl-id">{t.id}</td>
              <td className="atbl-t">
                {t.bug && <><span className="kb-flag"><Icon name="flag" size={10} /></span>{" "}</>}
                <span className={isDone(t) ? "lst-title--done" : ""}>{t.title}</span>
              </td>
              <td><ActTypeChip type={t.type} /></td>
              <td><ActPrioTag p={t.pri} /></td>
              <td><ActStagePill tk={t} /></td>
              <td className="ar mono">{t.est}h</td>
              <td className="ar mono">{t.due || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ============================================================ Measure ====== */
function MeasurePane({ it, router }: PaneProps) {
  const graphs = it.measure;
  const nBad = graphs.filter((g) => !g.good).length;
  return (
    <div className="detail-grid">
      <div className="col" style={{ gap: 0 }}>
        <div className="block__head"><div className="col gap1"><span className="eyebrow">POST-SHIP</span><h3>Outcome graphs</h3></div><span className="grow" /><span className="tab__count">{graphs.length}</span></div>
        <p className="faint" style={{ ...xs, margin: "-6px 0 16px" }}>
          The metrics this initiative set out to move, tracked since ship. These same graphs roll up into <a href="/launches" style={{ color: "var(--text-2)" }}>Launches</a>.
        </p>
        {graphs.length
          ? <div className="lgrid">{graphs.map((g) => <MeasureGraphCard key={g.id} g={g} />)}</div>
          : <p className="faint">No post-ship metrics yet — this initiative hasn’t shipped.</p>}
      </div>
      <div className="drail drail-card">
        <div className="drail__card"><span className="eyebrow">TARGET vs ACTUAL</span>
          {([["Failure rate", "−63%", "−50% goal", true], ["Revenue recovered", "$1.4M", "$1.0M goal", true], ["Time to ship", "24d", "21d plan", false]] as [string, string, string, boolean][]).map((r) => (
            <div key={r[0]} className="tk__row rlink" style={{ padding: "7px 4px", margin: "0 -4px", borderBottom: "1px solid var(--hairline)" }} onClick={() => router.push("/data")}>
              <div className="col"><span style={{ fontSize: "var(--t-sm)", color: "var(--text)" }}>{r[0]}</span><span className="mono faint" style={{ fontSize: 9 }}>{r[2]}</span></div>
              <span className="row gap1"><span className="num strong" style={{ color: r[3] ? "var(--success)" : "var(--warn)" }}>{r[1]}</span><span className="rlink__a"><Icon name="arrowR" size={10} /></span></span>
            </div>
          ))}
        </div>
        <div className="drail__card"><span className="eyebrow">VERDICT</span>
          <div className="row gap2"><span className={`dot ${nBad ? "dot--warn" : "dot--success"}`} style={{ marginTop: 5 }} />
            <span style={{ fontSize: "var(--t-sm)", color: "var(--text-2)" }}>{nBad ? `${nBad} metric${nBad > 1 ? "s" : ""} regressing — hold before closing.` : "Goals met. Holding for one more cycle before closing."}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================ Files ======== */
function FilesPane({ it, router }: PaneProps) {
  const toast = useToast();
  const [files, setFiles] = useState(it.files);
  return (
    <div className="detail-grid">
      <div className="col" style={{ gap: 0 }}>
        <div className="block__head"><h3>Files</h3><span className="tab__count">{files.length}</span></div>
        <div className="card card--frame" style={{ padding: 26, textAlign: "center", cursor: "pointer", marginBottom: 16 }}
          onClick={() => { setFiles([{ name: "Uploaded evidence " + (files.length + 1) + ".pdf", kind: "pdf", size: "420 KB", by: "al" }, ...files]); toast("Uploaded · OCR read + judged as fresh evidence", { kind: "success" }); }}>
          <div className="empty__icon" style={{ margin: "0 auto 10px" }}><Icon name="upload" size={20} /></div>
          <div className="strong">Drop files or click to upload</div>
          <p className="faint" style={{ ...xs, marginTop: 4 }}>Read via PP-OCRv5 · judged as fresh evidence against open hypotheses</p>
        </div>
        <div className="col gap2">
          {files.map((f, i) => (
            <div key={i} className="row between fl-row" style={{ padding: "11px 8px", cursor: "pointer", ...(i < files.length - 1 ? { borderBottom: "1px solid var(--hairline)" } : {}) }} onClick={() => toast("Opening " + f.name)}>
              <div className="row gap3">
                <FileBadge ext={f.kind} size={32} />
                <div className="col"><span className="strong" style={{ fontSize: "var(--t-sm)" }}>{f.name}</span><span className="mono faint" style={xs}>{f.kind.toUpperCase()} · {f.size} · {memberName(f.by)}</span></div>
              </div>
              <button className="btn btn--icon btn--ghost btn--sm"><Icon name="arrowR" size={15} /></button>
            </div>
          ))}
        </div>
      </div>
      <div className="drail drail-card" style={{ marginTop: 31 }}>
        <div className="drail__card"><span className="eyebrow">STORAGE</span>
          <div className="statgrid"><Lstat label="Files" v={files.length} onClick={() => router.push("/data")} /><Lstat label="Size" v="1.7MB" onClick={() => router.push("/data")} /></div>
        </div>
        <div className="drail__card"><span className="eyebrow">EVIDENCE STATUS</span>
          <div className="row gap2" style={{ padding: "5px 0" }}><span className="dot dot--success" /><span style={{ fontSize: "var(--t-xs)", color: "var(--text-2)" }}>All files OCR-read &amp; judged against open hypotheses</span></div>
        </div>
      </div>
    </div>
  );
}
