"use client";
/* SETTINGS SUBNAV — the contextual left rail = the section feature-nav, ported
   from `w.SUBNAV.settings` in app/js/views/settings.js. Real `.subnav__*` /
   `.subitem` classes (subnavShell + subItem reproduced as JSX). The active
   section is the URL: ?section=… — SHARED with settings/page.tsx via
   useSearchParams so the rail and the forms stay in lockstep.

   NOT wired into AppShell here (its SUBNAV registry is intentionally left for a
   later shell change — do not edit AppShell). To mount it, register in
   components/shell/AppShell.tsx: SUBNAV.settings = <SettingsSubnav/>. */
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { getPanes, type Pane, type PaneId } from "@/lib/data/settings";

export default function SettingsSubnav() {
  const router = useRouter();
  const params = useSearchParams();
  const [panes, setPanes] = useState<Pane[]>([]);

  useEffect(() => { getPanes().then(setPanes); }, []);

  const active = (params.get("section") ?? "profile") as PaneId;

  const go = (id: PaneId) => {
    const next = new URLSearchParams(params.toString());
    if (id === "profile") next.delete("section");
    else next.set("section", id);
    const qs = next.toString();
    router.push(`/settings${qs ? `?${qs}` : ""}`);
  };

  return (
    <>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">WORKSPACE</span>
          <span className="subnav__t">Settings</span>
        </div>
      </div>
      <div className="subnav__body">
        <div className="subnav__group">Settings</div>
        {panes.map((p) => (
          <div
            key={p.id}
            className={`subitem ${active === p.id ? "subitem--active" : ""}`}
            role="button"
            tabIndex={0}
            onClick={() => go(p.id)}
          >
            <span className="subitem__icon"><Icon name={p.icon} size={16} /></span>
            <span className="subitem__main"><span className="subitem__t">{p.label}</span></span>
          </div>
        ))}
      </div>
    </>
  );
}
