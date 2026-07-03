"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { NAV, navLabel, sectionFromPath } from "@/lib/nav";
import { useStore } from "@/lib/store";
import { useToast, Menu, Modal, SearchInput } from "@/components/atmos-ui";
import Icon from "@/components/Icon";

type Flow = "newini" | "newreport" | null;

/* Topbar — breadcrumb, command palette (⌘K), quick-add with choice modals
   (mirrors shell.js newInitiativeFlow / newReportFlow), notifications, density, theme. */
export default function Topbar() {
  const active = sectionFromPath(usePathname());
  const { workspace, theme, toggleTheme, densityLabel, cycleDensity } = useStore();
  const toast = useToast();
  const router = useRouter();
  const addRef = useRef<HTMLButtonElement>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [flow, setFlow] = useState<Flow>(null);
  const [palette, setPalette] = useState(false);
  const [q, setQ] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette(true); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const results = useMemo(() => {
    const items = NAV.flatMap((g) => g.items.map((it) => ({ id: it.id, label: it.label, icon: it.icon })));
    const s = q.trim().toLowerCase();
    return s ? items.filter((i) => i.label.toLowerCase().includes(s)) : items;
  }, [q]);

  const go = (path: string) => { setPalette(false); setFlow(null); setQ(""); router.push(path); };

  return (
    <header className="topbar">
      <div className="crumb">
        <Link className="crumb__link" href="/dashboard">{workspace}</Link>
        <Icon name="chevRight" size={14} />
        <b>{navLabel(active)}</b>
      </div>
      <div className="topbar__spacer" />

      <button className="cmd" data-cmd onClick={() => setPalette(true)}>
        <Icon name="search" size={14} /><span>Search or jump to…</span><kbd>⌘K</kbd>
      </button>

      <button ref={addRef} className="btn btn--icon btn--ghost" title="Quick add" onClick={() => setAddOpen((o) => !o)}>
        <Icon name="plus" size={16} />
      </button>
      <Menu anchorEl={addRef.current} open={addOpen} onClose={() => setAddOpen(false)} items={[
        { label: "New initiative", icon: "star", onClick: () => setFlow("newini") },
        { label: "New page", icon: "file", onClick: () => go("/pages") },
        { label: "New report", icon: "chart", onClick: () => setFlow("newreport") },
      ]} />

      <Link className="btn btn--icon btn--ghost" href="/inbox" title="Notifications" style={{ position: "relative" }}>
        <Icon name="bell" size={16} /><span className="dot dot--accent" style={{ position: "absolute", top: 5, right: 5 }} />
      </Link>
      <button className="btn btn--sm" title="Display density (Auto adapts to screen size)" onClick={cycleDensity}>{densityLabel}</button>
      <button className="btn btn--icon btn--ghost" title="Theme" onClick={toggleTheme}>
        <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
      </button>

      {/* Command palette */}
      <Modal open={palette} onClose={() => { setPalette(false); setQ(""); }} eyebrow="JUMP TO" title="Search or jump to…">
        <SearchInput autoFocus placeholder="Search sections…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 2, maxHeight: 320, overflow: "auto" }}>
          {results.map((r) => (
            <button key={r.id} className="subitem" style={{ width: "100%", textAlign: "left" }} onClick={() => go("/" + r.id)}>
              <span className="subitem__icon"><Icon name={r.icon} size={16} /></span>
              <span className="subitem__main"><span className="subitem__t">{r.label}</span></span>
            </button>
          ))}
          {results.length === 0 && <div className="faint" style={{ padding: "10px 4px", fontSize: "var(--t-sm)" }}>No matches</div>}
        </div>
      </Modal>

      {/* New initiative — choice modal */}
      <Modal open={flow === "newini"} onClose={() => setFlow(null)} eyebrow="NEW INITIATIVE" title="How do you want to start?">
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <ChoiceRow icon="spark" title="With AI" desc="Atmos frames the problem with you in Chat" onClick={() => { toast("Frame your initiative with Atmos", { kind: "accent" }); go("/chat"); }} />
          <ChoiceRow icon="edit" title="Without AI" desc="Fill in the initiative yourself" onClick={() => go("/initiatives")} />
        </div>
      </Modal>

      {/* New report — choice modal */}
      <Modal open={flow === "newreport"} onClose={() => setFlow(null)} eyebrow="NEW REPORT" title="What is this report about?">
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <ChoiceRow icon="star" title="From an existing initiative" desc="Overview, tracking, or both" onClick={() => { toast("Generating report…", { kind: "accent" }); go("/reports"); }} />
          <ChoiceRow icon="spark" title="A new question" desc="Ask Atmos in Chat — no initiative needed" onClick={() => { toast("Ask your question — Atmos will synthesize a cited report", { kind: "accent" }); go("/chat"); }} />
        </div>
      </Modal>
    </header>
  );
}

function ChoiceRow({ icon, title, desc, onClick }: { icon: string; title: string; desc: string; onClick: () => void }) {
  return (
    <button onClick={onClick}
      style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", textAlign: "left", padding: "12px 14px", border: "1px solid var(--border)", borderRadius: "var(--r)", background: "var(--over)", cursor: "pointer" }}>
      <span style={{ display: "inline-flex", color: "var(--accent)" }}><Icon name={icon} size={18} /></span>
      <span style={{ flex: 1 }}>
        <span style={{ display: "block", fontWeight: 500, color: "var(--text-strong)", fontSize: "var(--t-sm)" }}>{title}</span>
        <span style={{ display: "block", color: "var(--text-2)", fontSize: "var(--t-xs)" }}>{desc}</span>
      </span>
      <Icon name="arrowR" size={15} />
    </button>
  );
}
