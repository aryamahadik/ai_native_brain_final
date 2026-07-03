"use client";
/* LAUNCHES — every post-ship outcome graph from every initiative's Measure phase,
   shown as green (improving) / red (regressing) line graphs, filterable.
   Faithful port of app/js/views/launches.js (+ the shared measureGraphCard /
   spark helpers from initiatives.js / ui.js). */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { Avatar } from "@/components/atmos-ui";
import { getMembers, type Member } from "@/lib/data";
import { getLaunchMetrics, type Impact, type LaunchMetric } from "@/lib/data/launches";

type Outcome = "all" | "good" | "bad";

/* ---------------------------------------------------------------- Sparkline ---
   Interactive line + hover crosshair/dot/tip — ported from UI.spark(). Values map
   to the derived display scale so the tip reads like the card ("$1.42M", "312ms"). */
function Sparkline({ values, color, format, labels }:
  { values: number[]; color: string; format: (v: number, i: number) => string; labels: string[]; }) {
  const W = 320, H = 78;
  const max = Math.max(...values), min = Math.min(...values), rng = (max - min) || 1;
  const coords = values.map((v, i) => ({
    x: values.length > 1 ? (i / (values.length - 1)) * W : W / 2,
    y: H - ((v - min) / rng) * (H - 3) - 1.5,
  }));
  const pts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const data = values.map((v, i) => ({ x: coords[i].x / W, y: coords[i].y / H, v: format(v, i), l: labels[i] }));

  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ idx: number } | null>(null);

  function move(clientX: number) {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    let idx = 0, best = Infinity;
    data.forEach((d, i) => { const g = Math.abs(d.x - frac); if (g < best) { best = g; idx = i; } });
    setHover({ idx });
  }

  const p = hover ? data[hover.idx] : null;
  const left = p ? `${p.x * 100}%` : "0";
  return (
    <div
      ref={ref}
      className={`spark${hover ? " spark--on" : ""}`}
      onMouseMove={(e) => move(e.clientX)}
      onMouseLeave={() => setHover(null)}
    >
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} fill="none">
        <polyline points={pts} stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="spark__cross" style={{ left }} />
      <span className="spark__dot" style={{ left, top: p ? `${p.y * 100}%` : 0, background: color }} />
      <span className="spark__tip" style={{ left, top: p ? `${p.y * 100}%` : 0 }}>
        {p && <><b>{p.v}</b><span>{p.l}</span></>}
      </span>
    </div>
  );
}

/* -------------------------------------------------------- measureGraphCard ----
   Shared post-ship graph card (initiatives.js w.measureGraphCard). Derives the
   display unit/scale from `current` so hover values read like the card. */
function MeasureGraphCard({ m, onOpen }: { m: LaunchMetric; onOpen: () => void }) {
  const col = m.good ? "var(--success)" : "var(--danger)";
  const last = m.series[m.series.length - 1];
  const mm = String(m.current).match(/^([^0-9-]*)(-?[0-9][0-9.,]*)\s*(.*)$/);
  const pre = mm ? mm[1] : "", num = mm ? parseFloat(mm[2].replace(/,/g, "")) : last, suf = mm ? mm[3] : "";
  const scale = last && num ? num / last : 1;
  const fmt = (v: number) => {
    const r = Math.round(v * scale * 100) / 100;
    return pre + (Math.abs(r) >= 1000 ? r.toLocaleString("en-US") : r) + suf;
  };
  const labels = m.series.map((_, i) => (i === 0 ? "baseline" : i === m.series.length - 1 ? "latest" : `reading ${i + 1}`));

  return (
    <div className="lgraph" data-ginit={m.initId} onClick={onOpen}>
      <div className="lgraph__top">
        <div style={{ minWidth: 0 }}>
          <div className="lgraph__metric">{m.label}</div>
          <div className="lgraph__from">{m.initName}</div>
        </div>
        <span className="lgraph__delta" style={{ color: col }}>{m.delta}</span>
      </div>
      <div className="lgraph__chart">
        <Sparkline values={m.series} color={col} format={fmt} labels={labels} />
      </div>
      <div className="lgraph__foot">
        <span className="lgraph__base">
          {m.baseline} <Icon name="arrowR" size={11} /> <b className="strong">{m.current}</b>
        </span>
        <span className="lgraph__tag" style={{ color: col }}>
          <span className="dot" style={{ background: col }} />
          {m.good ? "improving" : "regressing"}
        </span>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------- Page --- */
export default function LaunchesPage() {
  const router = useRouter();
  const [metrics, setMetrics] = useState<LaunchMetric[]>([]);
  const [members, setMembers] = useState<Record<string, Member>>({});

  /* filter state — outcome is driven inline; product/owner/impact are set by the
     contextual subnav in the reference (see summary for the registration seam). */
  const [outcome, setOutcome] = useState<Outcome>("all");
  const [product, setProduct] = useState<string>("all");
  const [owner, setOwner] = useState<string>("all");
  const [impact, setImpact] = useState<Impact | "all">("all");

  useEffect(() => {
    getLaunchMetrics().then(setMetrics);
    getMembers().then((ms) => setMembers(Object.fromEntries(ms.map((m) => [m.id, m]))));
  }, []);

  const ownerName = (id: string) => members[id]?.name ?? id;

  const nGood = useMemo(() => metrics.filter((x) => x.good).length, [metrics]);
  const nBad = metrics.length - nGood;
  const inits = useMemo(() => new Set(metrics.map((x) => x.initId)).size, [metrics]);

  const shown = useMemo(() => metrics.filter((x) => {
    if (outcome === "good" && !x.good) return false;
    if (outcome === "bad" && x.good) return false;
    if (product !== "all" && x.product !== product) return false;
    if (owner !== "all" && x.owner !== owner) return false;
    if (impact !== "all" && x.impact !== impact) return false;
    return true;
  }), [metrics, outcome, product, owner, impact]);

  const seg: [Outcome, string, number][] = [
    ["all", "All", metrics.length],
    ["good", "Improving", nGood],
    ["bad", "Regressing", nBad],
  ];

  const hasCtx = product !== "all" || owner !== "all" || impact !== "all";
  const clearAll = () => { setProduct("all"); setOwner("all"); setImpact("all"); };
  const openInitiative = (id: string) =>
    router.push(`/initiatives/${id}?phase=Measure`);

  const xsFaint: CSSProperties = { fontSize: "var(--t-xs)" };

  return (
    <div className="view__pad view__pad--wide">
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">POST-SHIP OUTCOMES</div>
          <h1>Launches</h1>
          <div className="phead__sub">
            <span className="num">{metrics.length}</span>
            <span>tracked metrics</span>
            <span>·</span>
            <span>from {inits} initiatives</span>
            {nBad > 0 && <><span>·</span><span style={{ color: "var(--danger)" }}>{nBad} regressing</span></>}
          </div>
        </div>
        <div className="row gap2">
          <span className="seg seg--box">
            {seg.map(([val, label, n]) => (
              <button
                key={val}
                className={`seg__item${outcome === val ? " seg__item--active" : ""}`}
                data-out={val}
                onClick={() => setOutcome(val)}
              >
                {label} <span className="seg__n">{n}</span>
              </button>
            ))}
          </span>
        </div>
      </div>

      {hasCtx && (
        <div className="ctxbar">
          <span className="row gap2">
            <Icon name="filter" size={14} />
            {product !== "all" && (
              <><span className="faint" style={xsFaint}>Product</span> <b className="strong">{product}</b></>
            )}
            {product !== "all" && owner !== "all" && <span className="faint">·</span>}
            {owner !== "all" && (
              <>
                <span className="faint" style={xsFaint}>Owner</span>{" "}
                <Avatar name={ownerName(owner)} size="sm" /> <b className="strong">{ownerName(owner)}</b>
              </>
            )}
            {owner !== "all" && impact !== "all" && <span className="faint">·</span>}
            {impact !== "all" && (
              <><span className="faint" style={xsFaint}>Impact</span> <b className="strong">{impact}</b></>
            )}
          </span>
          <button className="btn btn--sm btn--ghost" data-clearall onClick={clearAll}>Clear</button>
        </div>
      )}

      {shown.length > 0 ? (
        <div className="lgrid">
          {shown.map((m) => (
            <MeasureGraphCard key={m.id} m={m} onOpen={() => openInitiative(m.initId)} />
          ))}
        </div>
      ) : (
        <div className="empty" style={{ padding: "60px 0", textAlign: "center" }}>
          <div className="faint">No metrics match this filter.</div>
        </div>
      )}
    </div>
  );
}
