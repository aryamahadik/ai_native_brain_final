"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV, sectionFromPath } from "@/lib/nav";
import { useStore } from "@/lib/store";
import Icon from "@/components/Icon";

/* Left sidebar — ported from shell.js renderSidebar(). Uses the real .side/.nav-*
   classes (styled by the copied atmosphor/app css). Active state via usePathname. */
export default function Sidebar() {
  const active = sectionFromPath(usePathname());
  const { workspace } = useStore();
  return (
    <aside className="side">
      <div className="brand"><span className="brand__mark"><i /></span><span className="brand__name">Atmos</span></div>

      <div className="ws" data-ws>
        <span className="ws__tile" style={{ background: "#1b1815" }}>AC</span>
        <div><div className="ws__name">{workspace}</div><div className="ws__plan">Growth plan</div></div>
        <span className="ws__chev"><Icon name="chevDown" size={14} /></span>
      </div>

      <nav className="nav">
        {NAV.map((g) => (
          <div className="nav-group" key={g.title}>
            <div className="nav-group__title">{g.title}</div>
            {g.items.map((it) => (
              <Link key={it.id} href={`/${it.id}`} data-nav={it.id}
                className={"nav-item" + (it.id === active ? " nav-item--active" : "")}>
                <span className="nav-item__icon"><Icon name={it.icon} size={16} /></span>
                <span className="nav-item__label">{it.label}</span>
                {it.badge ? <span className="nav-item__badge">{it.badge}</span> : null}
              </Link>
            ))}
          </div>
        ))}
      </nav>

      <div className="acct" data-acct>
        <span className="acct__av">
          <span className="avatar avatar--sm" style={{ background: "#3f7fd0" }}>AR</span>
          <span className="acct__pres" />
        </span>
        <div className="acct__meta"><div className="acct__name">Alberto Ruiz</div><div className="acct__status">Online</div></div>
      </div>
    </aside>
  );
}
