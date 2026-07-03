"use client";
/* DATA subnav (contextual rail), ported from data.js w.SUBNAV.data.
   Section switch (Nodes / Scrapes) + per-tab facets:
     • Nodes   — the full multi-select filter rail with live facet counts.
     • Scrapes — the Targets filter (one row per crawled website).
   State is shared with page.tsx via useDataState (the URL query string), so the
   rail and the table/graph stay in lock-step — the reference used DT + refreshSub().

   NOTE ON WIRING: the shell's SUBNAV registry (components/shell/AppShell.tsx) is a
   shared file this task must NOT edit. To mount this rail, add to that registry:
     import DataSubnav from "@/app/(app)/data/Subnav";
     const SUBNAV = { data: <DataSubnav /> };
   Until then it can also be rendered inline. It portals nothing — it's plain rail
   markup that lives inside `.subnav`. */
import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import { Avatar, BrandLogo } from "@/components/atmos-ui";
import {
  getKnowledgeNodes, getScrapes, scrapeTargets, STATUS_MAP, STEWARDS,
  TYPE_COL, type KnowledgeNode, type Scrape,
} from "@/lib/data/data";
import {
  activeFilterCount, facetCount, FILTERS, type FilterDef, type FilterKey,
} from "./filters";
import { useDataState } from "./useDataState";

/* every filter option gets its own identity: dot · brand logo · person avatar · icon */
function OptVisual({ F, v }: { F: FilterDef; v: string }) {
  if (F.key === "type") return <span className="dot" style={{ background: TYPE_COL[v as keyof typeof TYPE_COL] }} />;
  if (F.key === "status") return <span className="dot" style={{ background: STATUS_MAP[v as keyof typeof STATUS_MAP][2] }} />;
  if (F.key === "source") return <BrandLogo name={v} size={16} />;
  if (F.key === "steward") return <Avatar name={v} size="xs" />;
  if (F.dot) return <span className="dot" style={{ background: F.dot(v) }} />;
  if (F.icon) return <span style={{ color: "var(--ink-3)", display: "inline-flex" }}><Icon name={F.icon} size={15} /></span>;
  const fallback: Partial<Record<FilterKey, string>> = { conf: "target", conns: "share", fresh: "clock", domain: "grid", lang: "globe", flags: "eye" };
  const ic = fallback[F.key];
  return ic ? <span style={{ color: "var(--ink-3)", display: "inline-flex" }}><Icon name={ic} size={15} /></span> : null;
}

export default function DataSubnav() {
  const { state, patch, toggleFilter, clearFilters } = useDataState();
  const [nodes, setNodes] = useState<KnowledgeNode[]>([]);
  const [scrapes, setScrapes] = useState<Scrape[]>([]);

  useEffect(() => {
    getKnowledgeNodes().then(setNodes);
    getScrapes().then(setScrapes);
  }, []);

  const active = activeFilterCount(state.filters);
  const targets = scrapeTargets();

  return (
    <>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">KNOWLEDGE</span>
          <span className="subnav__t">Data</span>
        </div>
      </div>
      <div className="subnav__body">
        <div className="subnav__group">Section</div>
        {([["nodes", "db", "Nodes", nodes.length], ["scrapes", "globe", "Scrapes", scrapes.length]] as [string, string, string, number][]).map(([sec, icon, label, badge]) => {
          const on = state.tab === sec;
          return (
            <div key={sec} className={`subitem ${on ? "subitem--active" : ""}`} style={{ cursor: "pointer" }}
              onClick={() => patch({ tab: sec as "nodes" | "scrapes", target: "" })}>
              <span className="subitem__icon"><Icon name={icon} size={16} /></span>
              <span className="subitem__main"><span className="subitem__t">{label}</span></span>
              <span className="subitem__badge">{badge}</span>
            </div>
          );
        })}

        {state.tab === "nodes" ? (
          <>
            <div className="subnav__group" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>Filters{active ? ` · ${active} on` : ""}</span>
              {active > 0 && (
                <button className="link" style={{ fontSize: "var(--t-xs)", fontWeight: 600 }} onClick={clearFilters}>Clear all</button>
              )}
            </div>
            {FILTERS.map((F) => {
              const sel = state.filters[F.key];
              const opts = F.opts
                .map(([val, lbl]) => ({ val, lbl, count: facetCount(nodes, state.filters, state.q, F, val) }))
                .filter((o) => o.count > 0 || sel.indexOf(o.val) >= 0);
              if (!opts.length) return null;
              return (
                <div key={F.key}>
                  <div className="subnav__group" style={{ fontSize: "var(--t-micro)", opacity: 0.85 }}>
                    {F.title}{sel.length > 0 && <span className="faint" style={{ fontWeight: 400 }}> · {sel.length}</span>}
                  </div>
                  {opts.map((o) => {
                    const isOn = sel.indexOf(o.val) >= 0;
                    return (
                      <div key={o.val} className={`subitem ${isOn ? "subitem--active" : ""}`} style={{ cursor: "pointer" }}
                        onClick={() => toggleFilter(F.key, o.val)}>
                        <span style={{ width: 22, display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none", marginRight: 8 }}>
                          <OptVisual F={F} v={o.val} />
                        </span>
                        <span className="subitem__main"><span className="subitem__t">{o.lbl}</span></span>
                        {isOn && <span className="subitem__icon" style={{ color: "var(--accent)" }}><Icon name="check" size={13} /></span>}
                        <span className={`subitem__badge ${isOn ? "subitem__badge--accent" : ""}`}>{o.count}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </>
        ) : (
          <>
            <div className="subnav__group">Targets <span className="faint" style={{ fontWeight: 400 }}>· filter</span></div>
            <div className={`subitem ${!state.target ? "subitem--active" : ""}`} style={{ cursor: "pointer" }}
              onClick={() => patch({ target: "" })}>
              <span className="subitem__icon"><Icon name="grid" size={16} /></span>
              <span className="subitem__main"><span className="subitem__t">All targets</span></span>
              <span className="subitem__badge">{scrapes.length}</span>
            </div>
            {targets.map((t) => {
              const on = state.target === t;
              const count = scrapes.filter((r) => r.target === t).length;
              return (
                <div key={t} className={`subitem ${on ? "subitem--active" : ""}`} style={{ cursor: "pointer" }}
                  onClick={() => patch({ target: t })}>
                  <span style={{ width: 22, display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "none", marginRight: 8 }}>
                    <BrandLogo name={t} size={16} />
                  </span>
                  <span className="subitem__main"><span className="subitem__t">{t}</span></span>
                  <span className={`subitem__badge ${on ? "subitem__badge--accent" : ""}`}>{count}</span>
                </div>
              );
            })}
          </>
        )}
      </div>
    </>
  );
}
