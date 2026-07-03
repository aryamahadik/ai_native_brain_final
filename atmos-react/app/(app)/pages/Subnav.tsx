"use client";
/* PAGES SUBNAV — the contextual doc-tree rail (port of w.SUBNAV.pages in
   app/js/views/pages.js). Uses the real .subnav__* shell classes + the
   .doctree__item tree. Selection is shared with the main page via the `?p=<id>`
   search param (useSearchParams), so clicking a doc re-renders the document.

   NOTE ON WIRING: the shared AppShell subnav registry (components/shell/
   AppShell.tsx → SUBNAV) is currently empty and must NOT be edited by this
   screen. When the shell owner wires it, add:
       SUBNAV.pages = <PagesSubnav />;
   Until then this component stands ready at app/(app)/pages/Subnav.tsx.

   Static markup → real atmosphor classes. Interactive (search filter, New-page
   toast) → atmos-ui. Inline color/spacing/type via var(--token). */
import { useMemo, useState } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import Icon from "@/components/Icon";
import { IconButton, useToast } from "@/components/atmos-ui";
import { DEFAULT_PAGE, pageTree } from "@/lib/data/pages";

export default function PagesSubnav() {
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const sel = params.get("p") || DEFAULT_PAGE;
  const [q, setQ] = useState("");

  const tree = useMemo(() => pageTree(), []);
  const filtered = useMemo(
    () => tree.filter((t) => t.label.toLowerCase().includes(q.toLowerCase())),
    [tree, q]
  );

  const select = (id: string) => {
    const next = new URLSearchParams(Array.from(params.entries()));
    next.set("p", id);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };

  return (
    <>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">WORKSPACE</span>
          <span className="subnav__t">Pages</span>
        </div>
        <IconButton
          size="sm"
          title="New page"
          onClick={() => toast("New page (prototype)")}
          aria-label="New page"
        >
          <Icon name="plus" size={15} />
        </IconButton>
      </div>

      <div className="subnav__body">
        <div className="search" style={{ margin: "4px 4px 8px", display: "flex" }}>
          <span
            style={{
              position: "absolute",
              left: "9px",
              top: "8px",
              color: "var(--text-3)",
            }}
          >
            <Icon name="search" size={13} />
          </span>
          <input
            className="input"
            placeholder="Search pages…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ height: "30px", paddingLeft: "28px" }}
          />
        </div>

        {filtered.map((t) => (
          <div
            key={t.id}
            className={`doctree__item${sel === t.id ? " doctree__item--active" : ""}`}
            style={{ marginLeft: `${t.depth * 14}px` }}
            onClick={() => select(t.id)}
          >
            <Icon name={t.icon} size={14} />
            <span className="subitem__t">{t.label}</span>
          </div>
        ))}
      </div>
    </>
  );
}
