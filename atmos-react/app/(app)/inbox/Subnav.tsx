"use client";
/* INBOX SUBNAV — folders (Views + Categories) — ported from w.SUBNAV.inbox in
   app/js/views/inbox.js. Uses the real .subnav__* / .subitem classes.

   The active folder is the shared source of truth between this rail and the page:
   both read/write it via the `folder` URL search param (useSearchParams), so
   clicking a folder here re-filters the list in page.tsx with no cross-component
   wiring. This file is NOT wired into the shared AppShell (per the migration
   contract, AppShell is not edited) — register it there when the shell grows an
   Inbox subnav slot: SUBNAV.inbox = <InboxSubnav/>. */
import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { getInbox, type Notification, type NotificationKind } from "@/lib/data/inbox";
import { useEffect, useState } from "react";

/** Folder key: the two views + one per notification kind. */
export type Folder = "all" | "unread" | NotificationKind;

type FolderRow =
  | { k: "sep" }
  | { k: Folder; icon: string; label: string };

/* verbatim from FOLDERS in inbox.js */
const FOLDERS: FolderRow[] = [
  { k: "all", icon: "inbox", label: "All" },
  { k: "unread", icon: "spark", label: "Unread" },
  { k: "sep" },
  { k: "meeting", icon: "calendar", label: "Meetings" },
  { k: "mention", icon: "team", label: "Mentions" },
  { k: "signal", icon: "target", label: "Signals" },
  { k: "decision", icon: "check", label: "Decisions" },
  { k: "task", icon: "flag", label: "Act tasks" },
  { k: "launch", icon: "rocket", label: "Launches" },
  { k: "integration", icon: "plug", label: "Integrations" },
  { k: "digest", icon: "inbox", label: "Digests" },
];

export default function InboxSubnav() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const folder = (params.get("folder") as Folder) || "all";

  const [inbox, setInbox] = useState<Notification[]>([]);
  useEffect(() => { getInbox().then(setInbox); }, []);

  const count = useCallback((k: Folder) =>
    k === "all" ? inbox.length
      : k === "unread" ? inbox.filter((i) => i.unread).length
        : inbox.filter((i) => i.kind === k).length, [inbox]);

  const go = (k: Folder) => {
    const next = new URLSearchParams(params.toString());
    if (k === "all") next.delete("folder"); else next.set("folder", k);
    next.delete("sel");
    router.push(`${pathname}?${next.toString()}`);
  };

  return (
    <>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">NOTIFICATIONS</span>
          <span className="subnav__t">Inbox</span>
        </div>
      </div>
      <div className="subnav__body">
        <div className="subnav__group">Views</div>
        {FOLDERS.map((f, i) => {
          if (f.k === "sep") return <div key={`sep${i}`} className="subnav__group">Categories</div>;
          const n = count(f.k);
          const badgeAccent = f.k === "unread" && n > 0;
          return (
            <div
              key={f.k}
              className={`subitem ${folder === f.k ? "subitem--active" : ""}`}
              data-folder={f.k}
              onClick={() => go(f.k)}
            >
              <span className="subitem__icon"><Icon name={f.icon} size={16} /></span>
              <span className="subitem__main"><span className="subitem__t">{f.label}</span></span>
              <span className={`subitem__badge ${badgeAccent ? "subitem__badge--accent" : ""}`}>{n}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}
