"use client";
/* DASHBOARD — single Overview board (no secondary sidebar, no alternate boards).
   Faithful port of app/js/views/dashboard.js: a wide page (view__pad--wide) with a
   page header (eyebrow + greeting + 7d/30d/QTD range + refresh + New run), a
   hairline-separated KPI row (NO per-metric boxes, one orange hero number), and a
   two-row dash-grid: Throughput bar chart + Recent activity feed, then three
   equal panels (Decision-ready initiatives / Source sync health / Where time goes).

   Static markup → real atmosphor classes (phead, kpis/kpi, dash-grid, barchart,
   actfeed, card--pad, bar, status/dot, ini-conf__n…). Interactive → atmos-ui
   (Button, IconButton, Segmented, SearchInput, BrandLogo, useToast). All inline
   colour/type via var(--token); literal px geometry preserved from the source.

   NOTE: the reference dashboard.js does NOT register w.SUBNAV.dashboard — it is a
   single Overview board with no subnav and no pinned-metric switcher, so there is
   no Subnav.tsx for this screen. */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { Button, IconButton, SearchInput, BrandLogo, useToast } from "@/components/atmos-ui";
import { getInitiatives, type Initiative } from "@/lib/data";
import {
  getThroughput,
  getRecentActivity,
  getSourceHealth,
  getPhaseTime,
  type ThroughputCol,
  type ActivityItem,
  type SourceHealth,
  type PhaseTime,
} from "@/lib/data/dashboard";

type Range = "7d" | "30d" | "QTD";
const RANGES: Range[] = ["7d", "30d", "QTD"];

/* ---- dataviz (ported from app/js/ui.js — same classes) ---- */

/** Flat stacked bar chart with a mono x-axis (barchart / barchart__* classes). */
function BarChart({ cols }: { cols: ThroughputCol[] }) {
  const maxT = 124; // fixed y-scale, as in the reference
  return (
    <div className="barchart">
      {cols.map((c, i) => (
        <div className="barchart__col" key={i}>
          <div className="barchart__stack" style={{ height: `${(c.processed / maxT) * 100}%` }}>
            <div className="barchart__seg" style={{ height: `${(c.baseline / c.processed) * 100}%`, background: "var(--fill-2)" }} />
            <div className="barchart__seg" style={{ height: `${((c.processed - c.baseline) / c.processed) * 100}%`, background: "var(--accent)" }} />
          </div>
          <span className="barchart__x">W{i + 1}</span>
        </div>
      ))}
    </div>
  );
}

/** Thin horizontal meter (bar / bar__fill classes). */
function BarMeter({ pct, accent }: { pct: number; accent?: boolean }) {
  return (
    <div className="bar">
      <div className="bar__fill" style={{ width: `${pct}%`, background: accent ? "var(--accent)" : "var(--fill-2)" }} />
    </div>
  );
}

/* ---- small building blocks (match the reference kpi/panel helpers) ---- */

function Kpi({ label, value, accent, sub }: { label: string; value: string; accent?: boolean; sub?: React.ReactNode }) {
  return (
    <div className="kpi">
      <span className="kpi__l">{label}</span>
      <span className={`kpi__v${accent ? " kpi__v--accent" : ""}`}>{value}</span>
      {sub}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card card--pad">
      <div className="block__head" style={{ marginBottom: 6 }}>
        <h3 style={{ fontSize: "var(--t-body)" }}>{title}</h3>
      </div>
      {children}
    </div>
  );
}

export default function DashboardPage() {
  const toast = useToast();
  const router = useRouter();
  const [range, setRange] = useState<Range>("7d");
  const [actq, setActq] = useState("");

  const [throughput, setThroughput] = useState<ThroughputCol[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [sources, setSources] = useState<SourceHealth[]>([]);
  const [phaseTime, setPhaseTime] = useState<PhaseTime[]>([]);
  const [initiatives, setInitiatives] = useState<Initiative[]>([]);

  useEffect(() => {
    let live = true;
    Promise.all([getThroughput(), getRecentActivity(), getSourceHealth(), getPhaseTime(), getInitiatives()]).then(
      ([t, a, s, p, i]) => {
        if (!live) return;
        setThroughput(t);
        setActivity(a);
        setSources(s);
        setPhaseTime(p);
        setInitiatives(i);
      },
    );
    return () => { live = false; };
  }, []);

  const filteredActivity = useMemo(() => {
    const q = actq.toLowerCase();
    return activity.filter((a) => !q || a.t.toLowerCase().includes(q));
  }, [activity, actq]);

  const decisionReady = useMemo(
    () => initiatives.filter((i) => i.confidence >= 0.7 && !i.archived).slice(0, 3),
    [initiatives],
  );

  return (
    <div className="view__pad view__pad--wide">
      {/* header */}
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">MON 24 JUN · 6 PIPELINES LIVE</div>
          <h1>Good morning, Alberto</h1>
        </div>
        <div className="row gap2">
          <span className="seg seg--box">
            {RANGES.map((r) => (
              <button
                key={r}
                className={`seg__item${range === r ? " seg__item--active" : ""}`}
                onClick={() => setRange(r)}
              >
                {r}
              </button>
            ))}
          </span>
          <IconButton title="Refresh" onClick={() => toast("Dashboard refreshed", { kind: "success" })}>
            <Icon name="refresh" size={15} />
          </IconButton>
          <Button variant="accent" pill onClick={() => toast("New run queued", { kind: "accent" })}>
            <Icon name="plus" size={14} />New run
          </Button>
        </div>
      </div>

      {/* KPIs — one hairline frame, no per-metric box, hero number orange */}
      <div className="kpis">
        <Kpi
          label="Signals today"
          value="1.2M"
          accent
          sub={<span className="delta delta--up"><Icon name="arrowUp" size={11} />18.4%</span>}
        />
        <Kpi
          label="Active runs"
          value="06"
          sub={<span className="status" style={{ fontSize: "var(--t-2xs)" }}><span className="dot dot--accent" />live</span>}
        />
        <Kpi
          label="Confidence"
          value="0.78"
          sub={<span className="delta delta--up"><Icon name="arrowUp" size={11} />0.04</span>}
        />
        <Kpi
          label="Escalations"
          value="27"
          sub={<span className="delta delta--down"><Icon name="arrowDn" size={11} />3.2%</span>}
        />
        <Kpi
          label="Decision-ready"
          value="02"
          sub={<span className="faint mono" style={{ fontSize: 9 }}>of 6</span>}
        />
      </div>

      {/* row 1 — throughput + activity */}
      <div className="dash-grid">
        <div className="card card--pad">
          <div className="row between" style={{ marginBottom: 6 }}>
            <div className="block__head" style={{ margin: 0 }}>
              <h3 style={{ fontSize: "var(--t-subtitle)" }}>Throughput</h3>
            </div>
            <div className="row gap3">
              <span className="status" style={{ fontSize: "var(--t-xs)" }}><span className="dot dot--accent" />processed</span>
              <span className="status" style={{ fontSize: "var(--t-xs)" }}><span className="dot" style={{ background: "var(--fill-2)" }} />baseline</span>
            </div>
          </div>
          <BarChart cols={throughput} />
        </div>

        <div className="card card--pad">
          <div className="row between" style={{ marginBottom: 8 }}>
            <div className="block__head" style={{ margin: 0 }}>
              <h3 style={{ fontSize: "var(--t-subtitle)" }}>Recent activity</h3>
            </div>
            <SearchInput
              style={{ maxWidth: 170 }}
              placeholder="Filter activity…"
              value={actq}
              onChange={(e) => setActq(e.target.value)}
            />
          </div>
          {filteredActivity.length ? (
            filteredActivity.map((a, i) => (
              <div className="actfeed__row" key={i}>
                <span className={`dot${a.dot ? ` dot--${a.dot}` : ""}`} style={{ marginTop: 5 }} />
                <div className="grow">
                  <div style={{ fontSize: "var(--t-sm)", color: "var(--text)" }}>{a.t}</div>
                  <div className="actfeed__when">{a.when} ago</div>
                </div>
              </div>
            ))
          ) : (
            <p className="faint" style={{ fontSize: "var(--t-xs)", padding: "12px 2px" }}>No matching activity.</p>
          )}
        </div>
      </div>

      {/* row 2 — three equal panels */}
      <div className="dash-grid" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
        <Panel title="Decision-ready initiatives">
          {decisionReady.map((i) => (
            <a
              className="row between"
              href={`/initiatives/${i.id}`}
              key={i.id}
              onClick={(e) => { e.preventDefault(); router.push(`/initiatives/${i.id}`); }}
              style={{ padding: "8px 0", borderBottom: "1px solid var(--hairline)", cursor: "pointer" }}
            >
              <span style={{ fontSize: "var(--t-sm)", color: "var(--text)" }}>{i.name}</span>
              <span className="ini-conf__n ini-conf__n--ready" style={{ fontSize: 13 }}>{i.confidence.toFixed(2)}</span>
            </a>
          ))}
        </Panel>

        <Panel title="Source sync health">
          {sources.map((s) => (
            <div
              className="row between"
              key={s.name}
              style={{ padding: "8px 0", borderBottom: "1px solid var(--hairline)" }}
            >
              <span className="row gap2" style={{ fontSize: "var(--t-sm)" }}>
                <BrandLogo name={s.name} size={16} />{s.name}
              </span>
              <span className="status" style={{ fontSize: "var(--t-xs)" }}>
                <span className={`dot dot--${s.status === "syncing" ? "warn" : "success"}`} />
                {s.status === "syncing" ? "syncing" : "healthy"}
              </span>
            </div>
          ))}
        </Panel>

        <Panel title="Where time goes">
          <div style={{ padding: "6px 0" }}>
            {phaseTime.map((p, i) => (
              <div key={p.phase} style={{ marginBottom: 9 }}>
                <div className="row between" style={{ fontSize: "var(--t-xs)", color: "var(--text-2)", marginBottom: 3 }}>
                  <span>{p.phase}</span>
                  <span className="mono">{p.pct}%</span>
                </div>
                <BarMeter pct={p.pct} accent={i === 0} />
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}
