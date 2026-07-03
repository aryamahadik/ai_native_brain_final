"use client";
/* ============================================================================
   CHAT SUBNAV — the thread-history rail (ported from chat.js w.SUBNAV.chat).
   Rows show title + last-message preview + time (NO avatar). Selection is shared
   with the page via the `?t=<id>` search param (useSearchParams), so clicking a
   row navigates the page to that thread and the page reads the same param.

   WIRING: AppShell's SUBNAV registry is currently empty and the task forbids
   editing AppShell. To activate this rail, register it there:
       import ChatSubnav from "@/app/(app)/chat/Subnav";
       const SUBNAV = { chat: <ChatSubnav /> };
   ============================================================================ */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { Menu, type MenuItem, useToast } from "@/components/atmos-ui";
import { getThreads, type ChatThread } from "@/lib/data/chat";

/** last message → a plain-text preview (strip **bold** + [n] citations). */
function previewOf(t: ChatThread): string {
  const msgs = t.messages || [];
  const last = msgs[msgs.length - 1];
  if (!last) return "New conversation";
  return last.role === "user"
    ? (last.text || "")
    : (last.answer || "").replace(/\*\*/g, "").replace(/\[\d+\]/g, "");
}

// getThreads() is synchronous-mock today; read it once for the initial render.
// Swap for a fetch-backed hook when the backend lands (see lib/data/chat.ts).
let SEED: ChatThread[] = [];
getThreads().then((t) => { SEED = t; });

export default function ChatSubnav() {
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const cur = params.get("t");
  const [q, setQ] = useState("");
  const [menuFor, setMenuFor] = useState<{ id: string; el: HTMLElement } | null>(null);
  const [threads, setThreads] = useState<ChatThread[]>(SEED);
  if (!threads.length && SEED.length) setThreads(SEED); // resolve async mock

  const cq = q.trim().toLowerCase();
  const hit = (t: ChatThread) => !cq || (t.title + " " + previewOf(t)).toLowerCase().includes(cq);
  const pinned = useMemo(() => threads.filter((t) => t.pinned && hit(t)), [threads, cq]);
  const recent = useMemo(() => threads.filter((t) => !t.pinned && hit(t)), [threads, cq]);
  const anyHit = pinned.length || recent.length;

  const menuItems: MenuItem[] = [
    { label: "Rename", icon: "edit", onClick: () => toast("Rename chat") },
    { sep: true, label: "" },
    { label: "Delete", icon: "trash", danger: true, onClick: () => toast("Chat deleted", { kind: "danger" }) },
  ];

  const Row = (t: ChatThread) => {
    const prev = previewOf(t);
    return (
      <div key={t.id} className="chatthread-wrap ct-rowfix">
        <Link className={`chatthread ${t.id === cur ? "chatthread--active" : ""}`} href={`/chat?t=${t.id}`}>
          <div className="chatthread__b">
            <div className="chatthread__top">
              <span className="chatthread__t">{t.title}</span>
              <span className="chatthread__time">{t.when}</span>
            </div>
            <div className="chatthread__prev">{prev.slice(0, 72)}</div>
          </div>
        </Link>
        <button className="btn btn--icon btn--ghost btn--sm ct-rowfix__opts" title="Options"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setMenuFor({ id: t.id, el: e.currentTarget }); }}>
          <Icon name="dots" size={14} />
        </button>
      </div>
    );
  };

  return (
    <>
      {/* Scoped row-layout fix (owned file only — never touches shared views.css).
         The reference row keeps the time top-right AND an absolutely-positioned ⋯
         at the same corner, so at rest they overlap. Here the row reserves a slot
         on its right edge for the ⋯, and the ⋯ is revealed on hover/focus while
         the time keeps its own space — title/preview still flex + ellipsis. */}
      <style>{`
        .ct-rowfix { position: relative; }
        /* reserve the ⋯ slot so the time never sits under the button */
        .ct-rowfix .chatthread { padding-right: 30px; }
        /* time gets breathing room from the reserved slot */
        .ct-rowfix .chatthread__time { margin-right: 2px; }
        /* ⋯ button: pinned top-right, hidden until the row is hovered/focused */
        .ct-rowfix__opts {
          position: absolute; right: 5px; top: 5px;
          opacity: 0; pointer-events: none;
          transition: opacity var(--d1);
        }
        .ct-rowfix:hover .ct-rowfix__opts,
        .ct-rowfix:focus-within .ct-rowfix__opts { opacity: 1; pointer-events: auto; }
      `}</style>

      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">AI WORKSPACE</span>
          <span className="subnav__t">Chat</span>
        </div>
        <button className="btn btn--icon btn--ghost btn--sm" title="New thread" onClick={() => router.push("/chat")}>
          <Icon name="plus" size={15} />
        </button>
      </div>

      <div className="subnav__body">
        <div className="search" style={{ margin: "4px 4px 8px", position: "relative" }}>
          <Icon name="search" size={13} />
          <input className="input" placeholder="Search chats…" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button className="btn btn--icon btn--ghost btn--sm" title="Clear" onClick={() => setQ("")}>
              <Icon name="x" size={12} />
            </button>
          )}
        </div>

        {anyHit ? (
          <>
            {pinned.length > 0 && <><div className="subnav__group">Pinned</div>{pinned.map(Row)}</>}
            {recent.length > 0 && <><div className="subnav__group">Recent</div>{recent.map(Row)}</>}
          </>
        ) : (
          <div className="empty" style={{ padding: "24px 8px" }}>
            <p className="faint" style={{ fontSize: "var(--t-sm)" }}>No chats match “{q}”.</p>
          </div>
        )}
      </div>

      <Menu anchorEl={menuFor?.el || null} open={!!menuFor} onClose={() => setMenuFor(null)} items={menuItems} />
    </>
  );
}
