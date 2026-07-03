"use client";
/* INITIATIVES SUBNAV — the contextual rail for the Initiatives list.
   Faithful port of subnavList() in app/js/views/initiatives.js: a Views group
   (All / My / Needs validation / Stale / Archived) + a By-stage group, using the
   real .subnav / .subnav__head / .subnav__group / .subitem classes.

   The reference registers this as w.SUBNAV.initiatives and shell.js mounts it into
   #subnav. In this Next.js app the shell's SUBNAV registry (components/shell/
   AppShell.tsx) is intentionally left empty and MUST NOT be edited here — so this
   component is provided ready-to-wire. Central wiring needed: register it in
   AppShell's SUBNAV map, e.g.  SUBNAV.initiatives = <InitiativesSubnav/>.

   It reads/writes the shared filter preset via useSearchParams (?view=&stage=), so
   the list page can honour it. */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { useEffect, useState } from "react";
import { STAGES } from "@/lib/data";
import { getInitiativeRows, type IniRow } from "@/lib/data/initiatives";

type ViewKey = "all" | "mine" | "needs" | "stale" | "archived";

export default function InitiativesSubnav() {
  const router = useRouter();
  const params = useSearchParams();
  const pathname = usePathname();
  const [rows, setRows] = useState<IniRow[]>([]);
  useEffect(() => { getInitiativeRows().then(setRows); }, []);

  const active = rows.filter((i) => !i.archived);
  const mine = active.filter((i) => i.owner === "al").length;
  const needs = active.filter((i) => i.conf < 0.5).length;
  const stale = active.filter((i) => i.stale).length;
  const arch = rows.filter((i) => i.archived).length;

  const preset = (params.get("view") as ViewKey) || "all";
  const stageSel = params.get("stage") || "";

  const setView = (k: ViewKey) => {
    const p = new URLSearchParams();
    if (k !== "all") p.set("view", k);
    router.push(`/initiatives${p.toString() ? `?${p}` : ""}`);
  };
  const setStage = (st: string) => {
    const p = new URLSearchParams(params.toString());
    if (stageSel === st) p.delete("stage"); else p.set("stage", st);
    router.push(`/initiatives${p.toString() ? `?${p}` : ""}`);
  };

  const views: { k: ViewKey; icon: string; label: string; badge: number; accent?: boolean }[] = [
    { k: "all", icon: "star", label: "All initiatives", badge: active.length },
    { k: "mine", icon: "team", label: "My initiatives", badge: mine },
    { k: "needs", icon: "target", label: "Needs validation", badge: needs, accent: needs > 0 },
    { k: "stale", icon: "clock", label: "Stale", badge: stale },
    { k: "archived", icon: "archive", label: "Archived", badge: arch },
  ];

  // Detail route (/initiatives/<id>) → show the initiative's phase steps as the rail,
  // matching the reference subnavDetail(). Phase is shared with the page via ?phase=.
  const detailMatch = pathname.match(/^\/initiatives\/([^/]+)/);
  if (detailMatch) {
    const id = detailMatch[1];
    const detailRow = rows.find((r) => r.id === id);
    const phase = params.get("phase") || "Overview";
    const setPhaseNav = (p: string) => {
      const q = new URLSearchParams(params.toString());
      if (p === "Overview") q.delete("phase"); else q.set("phase", p);
      router.push(`/initiatives/${id}${q.toString() ? `?${q}` : ""}`);
    };
    const PHASE_ITEMS: { k: string; icon: string }[] = [
      { k: "Overview", icon: "home" }, { k: "Identify", icon: "target" }, { k: "Validate", icon: "share" },
      { k: "Decide", icon: "spark" }, { k: "Act", icon: "rocket" }, { k: "Measure", icon: "chart" }, { k: "Files", icon: "file" },
    ];
    return (
      <>
        <div className="subnav__head">
          <div className="subnav__title">
            <span className="subnav__sub">INITIATIVE</span>
            <span className="subnav__t">{detailRow?.name || "Initiative"}</span>
          </div>
        </div>
        <div className="subnav__body">
          <div className="subitem" onClick={() => router.push("/initiatives")}>
            <span className="subitem__icon"><Icon name="chevLeft" size={16} /></span>
            <span className="subitem__main"><span className="subitem__t">All initiatives</span></span>
          </div>
          <div className="subnav__group">Phases</div>
          {PHASE_ITEMS.map((p) => (
            <div key={p.k} className={`subitem ${phase === p.k ? "subitem--active" : ""}`} onClick={() => setPhaseNav(p.k)}>
              <span className="subitem__icon"><Icon name={p.icon} size={16} /></span>
              <span className="subitem__main"><span className="subitem__t">{p.k}</span></span>
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">PRODUCT OPS</span>
          <span className="subnav__t">Initiatives</span>
        </div>
        <button className="btn btn--icon btn--ghost btn--sm" title="New initiative"><Icon name="plus" size={15} /></button>
      </div>
      <div className="subnav__body">
        <div className="subnav__group">Views</div>
        {views.map((v) => (
          <div key={v.k} className={`subitem ${preset === v.k ? "subitem--active" : ""}`} onClick={() => setView(v.k)}>
            <span className="subitem__icon"><Icon name={v.icon} size={16} /></span>
            <span className="subitem__main"><span className="subitem__t">{v.label}</span></span>
            <span className={`subitem__badge ${v.accent ? "subitem__badge--accent" : ""}`}>{v.badge}</span>
          </div>
        ))}
        <div className="subnav__group">By stage</div>
        {STAGES.map((st) => {
          const n = active.filter((i) => i.stage === st).length;
          return (
            <div key={st} className={`subitem ${stageSel === st ? "subitem--active" : ""}`} onClick={() => setStage(st)}>
              <span className="subitem__main"><span className="subitem__t">{st}</span></span>
              <span className="subitem__badge">{n}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}
