"use client";
import { Suspense } from "react";
import { usePathname } from "next/navigation";
import { useStore } from "@/lib/store";
import { sectionFromPath } from "@/lib/nav";
import Sidebar from "./Sidebar";
import Topbar from "./Topbar";
import PagesSubnav from "@/app/(app)/pages/Subnav";
import InboxSubnav from "@/app/(app)/inbox/Subnav";
import LiveChatSubnav from "@/app/(app)/livechat/Subnav";
import ChatSubnav from "@/app/(app)/chat/Subnav";
import SettingsSubnav from "@/app/(app)/settings/Subnav";
import ProductsSubnav from "@/app/(app)/products/Subnav";
import TasksSubnav from "@/app/(app)/tasks/Subnav";
import InitiativesSubnav from "@/app/(app)/initiatives/Subnav";
import DataSubnav from "@/app/(app)/data/Subnav";

/* The fixed-height shell (ported from shell.js mount()): sidebar + contextual subnav
   + topbar + the single scrolling <main>. Density zoom is applied here on `.app`
   exactly like the original; `.atmos-app` lets atmos-ui overlays match the zoom. */

/* Shell-managed contextual rails (one per section, matching w.SUBNAV.<section>). */
const SUBNAV: Record<string, React.ComponentType> = {
  pages: PagesSubnav,
  inbox: InboxSubnav,
  livechat: LiveChatSubnav,
  chat: ChatSubnav,
  settings: SettingsSubnav,
  products: ProductsSubnav,
  tasks: TasksSubnav,
  initiatives: InitiativesSubnav,
  data: DataSubnav,
};
/* Screens that inject their own content into the #subnav slot (keep the column visible). */
const SELF_SUBNAV = new Set(["integrations", "calendar", "help"]);

export default function AppShell({ children }: { children: React.ReactNode }) {
  const section = sectionFromPath(usePathname());
  const { zoom } = useStore();
  const Sub = SUBNAV[section];
  const showSub = !!Sub || SELF_SUBNAV.has(section);

  return (
    <div
      className="app atmos-app"
      data-route={section}
      data-subnav={showSub ? "1" : "0"}
      data-collapsed="0"
      style={{
        zoom,
        ["--zoom" as any]: String(zoom),
        ["--atmos-zoom" as any]: String(zoom),
        ["--vh100" as any]: `calc(100vh / ${zoom})`,
      }}
    >
      <Sidebar />
      <div className={"subnav" + (section === "calendar" ? " subnav--cal" : "")} id="subnav">
        {Sub ? <Suspense fallback={null}><Sub /></Suspense> : null}
      </div>
      <main className="main">
        <Topbar />
        <div className="view" id="view">{children}</div>
      </main>
    </div>
  );
}
