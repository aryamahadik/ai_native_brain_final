"use client";
/* INTEGRATIONS SUBNAV — the contextual secondary sidebar (ported from
   w.SUBNAV.integrations in app/js/views/integrations.js).

   Two faces, exactly like the reference:
     • catalog open  → category filter list (All / Connected / each category)
     • connection open → the per-connection tab nav (Overview · Events · …)

   Shared state with the page is the URL: ?cat= (catalog filter), ?slug= (open
   connection), ?tab= (active detail tab). The page reads the same params, so
   the two stay in lockstep with no cross-component store.

   The app shell renders an (empty) `.subnav` slot for this route; we can't edit
   AppShell, so the page portals THIS component into `#subnav` — keeping the real
   `.subnav` / `.subitem` DOM + classes in the shell's grid column. */
import { useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { CAT_ORDER, isConnected, type Integration } from "@/lib/data/integrations";

const DETAIL_TABS = ["Overview", "Events", "Field mapping", "Products", "Webhooks", "Logs", "Permissions", "Settings"] as const;
const TAB_ICON: Record<string, string> = {
  Overview: "home", Events: "activity", "Field mapping": "link", Products: "layers",
  Webhooks: "bolt", Logs: "file", Permissions: "eye", Settings: "settings",
};

/* -------- one row (ported from UI.subItem) -------- */
function SubItem({ icon, label, badge, active, onClick, back }:
  { icon: string; label: string; badge?: number | string; active?: boolean; onClick: () => void; back?: boolean; }) {
  return (
    <div className={`subitem${active ? " subitem--active" : ""}${back ? " subitem--back" : ""}`} onClick={onClick}>
      <span className="subitem__icon"><Icon name={icon} size={16} /></span>
      <span className="subitem__main"><span className="subitem__t">{label}</span></span>
      {badge != null && <span className="subitem__badge">{badge}</span>}
    </div>
  );
}

export default function IntegrationsSubnav({ apps }: { apps: Integration[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const cat = params.get("cat") || "all";
  const slug = params.get("slug");
  const tab = params.get("tab") || "Overview";

  const openApp = useMemo(() => apps.find((a) => a.slug === slug), [apps, slug]);

  const setParams = (next: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v == null) sp.delete(k); else sp.set(k, v);
    }
    const qs = sp.toString();
    router.replace(qs ? `/integrations?${qs}` : "/integrations", { scroll: false });
  };

  /* ---- connection open → per-connection tab nav ---- */
  if (slug && openApp) {
    return (
      <>
        <div className="subnav__head">
          <div className="subnav__title">
            <span className="subnav__sub">SETUP</span>
            <span className="subnav__t">{openApp.name}</span>
          </div>
        </div>
        <div className="subnav__body">
          <SubItem icon="chevLeft" label="All integrations" back onClick={() => setParams({ slug: null, tab: null })} />
          <div className="subnav__group">Connection</div>
          {DETAIL_TABS.map((t) => (
            <SubItem key={t} icon={TAB_ICON[t] || "file"} label={t} active={tab === t} onClick={() => setParams({ tab: t })} />
          ))}
        </div>
      </>
    );
  }

  /* ---- catalog open → category filter list ---- */
  const cats: [string, string, string, number][] = [
    ["all", "grid", "All", apps.length],
    ["connected", "check", "Connected", apps.filter(isConnected).length],
  ];
  CAT_ORDER.forEach((c) => {
    const n = apps.filter((a) => a.category === c).length;
    if (n) cats.push([c.toLowerCase(), "layers", c, n]);
  });

  return (
    <>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">SETUP</span>
          <span className="subnav__t">Integrations</span>
        </div>
      </div>
      <div className="subnav__body">
        <div className="subnav__group">Categories</div>
        {cats.map(([value, icon, label, n]) => (
          <SubItem key={value} icon={icon} label={label} badge={n} active={cat === value} onClick={() => setParams({ cat: value })} />
        ))}
      </div>
    </>
  );
}
