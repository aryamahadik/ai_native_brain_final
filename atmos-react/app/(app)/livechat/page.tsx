"use client";
/* LIVE CHAT — Slack, but premium. Channels + DMs · reactions · typing · live feed.
   Ported from app/js/views/livechat.js. Reference DOM reproduced 1:1 with the real
   atmosphor classes (.lc / .lc-row / .lc-rail / .react / .rail-sec …). Interactive
   bits go through atmos-ui (IconButton, Button, Avatar, AvatarStack, FileBadge,
   Menu, Modal, useToast) — never a native <select>, overlays are sharp-cornered.
   People never navigate: rows carry `person-row` + `data-person` (wired globally).

   The chat layout depends on min-height:0 all the way down the flex chain (.lc,
   .lc__main, .lc__scroll) — those come from views.css; do not override them.

   Selection is driven by the `?c=` search param shared with Subnav.tsx. */
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from "react";
import { useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import {
  Avatar, AvatarStack, Button, FileBadge, IconButton, Menu,
  useFileViewer, useToast, type MenuItem,
} from "@/components/atmos-ui";
import { getMembers, memberName, type Member } from "@/lib/data";
import {
  CAT_ORDER, catOf, DEFAULT_CONVERSATION, getConversations, getMessages,
  getReactions, getSharedFiles,
  type ChatMessage, type Conversation, type Reaction, type SharedFile,
} from "@/lib/data/livechat";

/* avatar bg colour — mirrors atmos-ui's palette so the coloured mname matches the face */
const AV_COLORS = ["#d0673f", "#3f7fd0", "#2f9e63", "#9a5cb8", "#c1435a", "#cf8f2b", "#0e9488", "#7c5cff"];
const avColor = (name: string) => {
  let n = 0;
  for (let i = 0; i < name.length; i++) n += name.charCodeAt(i);
  return AV_COLORS[n % AV_COLORS.length];
};

const PRES_CYCLE = ["online", "online", "away", "dnd", "online", "offline"] as const;

/* A message that also carries its own reaction list once seeded/edited locally. */
interface LiveMessage extends ChatMessage { reactions?: Reaction[] }

export default function LiveChatPage() {
  const toast = useToast();
  const params = useSearchParams();
  const convId = params.get("c") || DEFAULT_CONVERSATION;

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [messages, setMessages] = useState<LiveMessage[]>([]);
  const [railOpen, setRailOpen] = useState(true);

  useEffect(() => {
    getConversations().then(setConversations);
    getMembers().then(setMembers);
  }, []);

  const conv = useMemo(
    () => conversations.find((c) => c.id === convId) ?? conversations[1],
    [conversations, convId],
  );

  /* load the thread + fold seed reactions into the messages so a message owns its
     own reaction state (matches the reference REACTS-by-index seeding). */
  useEffect(() => {
    if (!conv) return;
    let live = true;
    Promise.all([getMessages(conv.id), getReactions(conv.id)]).then(([msgs, reacts]) => {
      if (!live) return;
      setMessages(msgs.map((m, i) => ({ ...m, reactions: reacts[i] })));
    });
    return () => { live = false; };
  }, [conv]);

  const nameOf = useCallback(
    (id: string) => members.find((m) => m.id === id)?.name ?? memberName(id),
    [members],
  );

  if (!conv) return <div className="lc" />;

  const online = Math.max(0, members.length - 1);
  /* the "New" divider sits above the last two messages (reference unreadFrom) */
  const unreadFrom = Math.max(0, messages.length - 2);

  return (
    <div className="lc">
      <Main
        conv={conv}
        messages={messages}
        setMessages={setMessages}
        members={members}
        nameOf={nameOf}
        online={online}
        unreadFrom={unreadFrom}
        railOpen={railOpen}
        toggleRail={() => setRailOpen((o) => !o)}
        toast={toast}
      />
      {railOpen && (
        <Rail
          conv={conv}
          members={members}
          nameOf={nameOf}
          onClose={() => setRailOpen(false)}
          toast={toast}
        />
      )}
    </div>
  );
}

/* ============================================================================
   MAIN column — header, thread, typing, composer
   ============================================================================ */
function Main({
  conv, messages, setMessages, members, nameOf, online, unreadFrom,
  railOpen, toggleRail, toast,
}: {
  conv: Conversation;
  messages: LiveMessage[];
  setMessages: React.Dispatch<React.SetStateAction<LiveMessage[]>>;
  members: Member[];
  nameOf: (id: string) => string;
  online: number;
  unreadFrom: number;
  railOpen: boolean;
  toggleRail: () => void;
  toast: ReturnType<typeof useToast>;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [typing, setTyping] = useState<Member | null>(null);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");

  /* per-message action menu (the ⋯ button) */
  const menuBtns = useRef<Record<number, HTMLButtonElement | null>>({});
  const [menuFor, setMenuFor] = useState<number | null>(null);

  /* keep pinned to the bottom on new content */
  useLayoutEffect(() => {
    const sc = scrollRef.current;
    if (sc) sc.scrollTop = sc.scrollHeight;
  }, [messages, typing]);

  /* live feed: after a beat someone starts typing, then a message lands + toast.
     Ported from scheduleLive(). Re-armed whenever the conversation changes. */
  useEffect(() => {
    const jm = members.find((m) => m.id === "jm");
    if (!jm) return;
    const t1 = setTimeout(() => {
      setTyping(jm);
      const t2 = setTimeout(() => {
        setTyping(null);
        setMessages((prev) => [...prev, {
          who: "jm",
          t: "Confirmed — the webhook retries line up with the coupon p99 spikes. Linking it to the initiative.",
          when: "now",
        }]);
        toast(`New message in #${conv.name}`, { kind: "accent", ms: 1600 });
      }, 1900);
      timers.push(t2);
    }, 3600);
    const timers: ReturnType<typeof setTimeout>[] = [t1];
    return () => timers.forEach(clearTimeout);
  }, [conv, members, setMessages, toast]);

  const send = () => {
    const ta = inputRef.current;
    const v = (ta?.value || "").trim();
    if (!v || !ta) return;
    ta.value = "";
    ta.style.height = "";
    setMessages((prev) => [...prev, { who: "al", t: v, when: "now" }]);
  };

  const toggleReaction = (mi: number, ri: number) => {
    setMessages((prev) => prev.map((m, i) => {
      if (i !== mi || !m.reactions) return m;
      const reactions = m.reactions.map((r, j): Reaction =>
        j === ri ? [r[0], r[2] ? r[1] - 1 : r[1] + 1, !r[2]] : r);
      return { ...m, reactions };
    }));
  };

  const reply = (mi: number) => {
    const ta = inputRef.current;
    const first = nameOf(messages[mi].who).split(" ")[0];
    if (ta) { ta.focus(); ta.value = `@${first} ${ta.value}`; }
    toast("Replying in thread");
  };

  const msgMenuItems = (mi: number): MenuItem[] => [
    {
      label: "Copy text", icon: "copy",
      onClick: () => { try { navigator.clipboard?.writeText(messages[mi].t); } catch { /* noop */ } toast("Copied message"); },
    },
    { label: "Pin message", icon: "star", onClick: () => toast("Pinned message") },
    { sep: true, label: "" },
    {
      label: "Delete message", icon: "trash", danger: true,
      onClick: () => { setMessages((prev) => prev.filter((_, i) => i !== mi)); toast("Message deleted", { kind: "danger" }); },
    },
  ];

  const isChannel = conv.kind === "channel";
  const facepile = members.slice(0, 5);

  /* in-thread search: which message indexes match, for filtering + highlight */
  const q = query.trim();
  const matchCount = q
    ? messages.filter((m) => m.t.toLowerCase().includes(q.toLowerCase())).length
    : 0;

  const closeSearch = () => { setSearch(false); setQuery(""); };

  return (
    <div className="lc__main">
      <div className="lc__head">
        {isChannel ? <ChannelPhoto conv={conv} size={30} /> : <Avatar name={conv.name} size="sm" />}
        <button className="lc__title" title="Toggle details" onClick={toggleRail}>
          {conv.name}<Icon name="chevDown" size={13} />
        </button>
        {isChannel ? (
          <span className="status none" style={{ fontSize: "var(--t-xs)" }}>
            <span className="pres pres--online" />{online} online
          </span>
        ) : (
          <span className="status none" style={{ fontSize: "var(--t-xs)" }}>
            <span className={`pres pres--${conv.presence ?? "offline"}`} />{conv.presence}
          </span>
        )}
        <span className="grow" />
        {isChannel && (
          <span className="lc__faces avatar-stack" title={`${online} online`}>
            {facepile.map((m) => <Avatar key={m.id} name={m.name} size="sm" />)}
          </span>
        )}
        <IconButton size="sm" onClick={() => toast("Pinned channel")}><Icon name="star" size={15} /></IconButton>
        <IconButton size="sm" title="Search this conversation" className={search ? "btn--on" : undefined}
          onClick={() => setSearch(true)}>
          <Icon name="search" size={15} />
        </IconButton>
      </div>

      {search && (
        <div className="lc__search">
          <span className="lc__search-ic"><Icon name="search" size={14} /></span>
          <input
            className="lc__search-in" autoFocus placeholder="Search this conversation…"
            value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") closeSearch(); }}
          />
          <span className="lc__search-count faint mono">
            {q ? `${matchCount} ${matchCount === 1 ? "result" : "results"}` : ""}
          </span>
          <IconButton size="sm" title="Close search" onClick={closeSearch}><Icon name="x" size={14} /></IconButton>
        </div>
      )}

      <div className="lc__scroll" ref={scrollRef}>
        {!q && (
          <div className="lc__intro">
            {isChannel ? <ChannelPhoto conv={conv} size={38} /> : <Avatar name={conv.name} size="xl" />}
            <h3 className="lc__intro-t">{isChannel ? "# " : ""}{conv.name}</h3>
            <p className="lc__intro-p">
              {conv.topic || "The start of your conversation. Captured signals and chatter live here."}
            </p>
            {isChannel && (
              <div className="lc__intro-meta">
                <span className="lc__faces avatar-stack">
                  {members.slice(0, 4).map((m) => <Avatar key={m.id} name={m.name} size="xs" />)}
                </span>
                <span className="faint" style={{ fontSize: "var(--t-xs)" }}>
                  {conv.members ?? 6} members · created Jun 2
                </span>
              </div>
            )}
          </div>
        )}

        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const grouped = i !== unreadFrom && !!prev && prev.who === m.who;
          const matches = !q || m.t.toLowerCase().includes(q.toLowerCase());
          if (q && !matches) return null;
          return (
            <div key={i}>
              {!q && i === unreadFrom && (
                <div className="lc__divider"><span>New</span></div>
              )}
              <MessageRow
                m={m} index={i} grouped={grouped} query={q}
                nameOf={nameOf}
                onReact={(ri) => toggleReaction(i, ri)}
                onAddReact={() => toast("Pick a reaction")}
                onEmoji={() => toast("Reacted 👍")}
                onReply={() => reply(i)}
                menuBtnRef={(el) => { menuBtns.current[i] = el; }}
                onMenu={() => setMenuFor((cur) => (cur === i ? null : i))}
              />
              <Menu
                anchorEl={menuBtns.current[i] ?? null}
                open={menuFor === i}
                onClose={() => setMenuFor(null)}
                items={msgMenuItems(i)}
              />
            </div>
          );
        })}
      </div>

      <div className="lc__typing" style={{ display: typing ? "flex" : "none" }}>
        {typing && (
          <>
            <Avatar name={typing.name} size="sm" />
            <span className="faint" style={{ fontSize: "var(--t-xs)" }}>
              {typing.name.split(" ")[0]} is typing
            </span>
            <span className="thinking"><i /><i /><i /></span>
          </>
        )}
      </div>

      <Composer conv={conv} inputRef={inputRef} onSend={send} toast={toast} />
    </div>
  );
}

/* ---- one message row (.lc__msg) ---- */
function MessageRow({
  m, index, grouped, query, nameOf, onReact, onAddReact, onEmoji, onReply,
  menuBtnRef, onMenu,
}: {
  m: LiveMessage; index: number; grouped: boolean; query: string;
  nameOf: (id: string) => string;
  onReact: (ri: number) => void; onAddReact: () => void; onEmoji: () => void; onReply: () => void;
  menuBtnRef: (el: HTMLButtonElement | null) => void; onMenu: () => void;
}) {
  const name = nameOf(m.who);
  const reacts = m.reactions ?? [];

  return (
    <div className={`lc__msg${grouped ? " lc__msg--grouped" : ""}`} data-i={index}>
      <div className="lc__gutter">
        {grouped
          ? <span className="lc__gtime">{m.when}</span>
          : <span className="person-row" data-person={m.who}><Avatar name={name} size="md" /></span>}
      </div>
      <div className="grow">
        {!grouped && (
          <div className="lc__mwho">
            <span className="lc__mname person-row" data-person={m.who} style={{ color: avColor(name), cursor: "pointer" }}>
              {name}
            </span>
            <span className="lc__mtime">{m.when}</span>
          </div>
        )}
        <div className="lc__mtext"><Highlight text={m.t} query={query} /></div>
        {reacts.length > 0 && (
          <div className="reacts">
            {reacts.map((r, ri) => (
              <button key={ri} className={`react${r[2] ? " react--me" : ""}`} onClick={() => onReact(ri)}>
                {r[0]} <b>{r[1]}</b>
              </button>
            ))}
            <button className="react react--add" onClick={onAddReact}><Icon name="plus" size={11} /></button>
          </div>
        )}
      </div>
      <div className="lc__actions">
        <button className="btn btn--icon btn--ghost btn--sm" title="React" onClick={onEmoji}>🙂</button>
        <button className="btn btn--icon btn--ghost btn--sm" title="Reply" onClick={onReply}>
          <Icon name="share" size={14} />
        </button>
        <button ref={menuBtnRef} className="btn btn--icon btn--ghost btn--sm" title="More" onClick={onMenu}>
          <Icon name="dots" size={14} />
        </button>
      </div>
    </div>
  );
}

/* in-thread search highlight (ported from highlight()) */
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const low = text.toLowerCase();
  const ql = query.toLowerCase();
  const parts: React.ReactNode[] = [];
  let pos = 0, idx: number, key = 0;
  while ((idx = low.indexOf(ql, pos)) > -1) {
    if (idx > pos) parts.push(text.slice(pos, idx));
    parts.push(<mark key={key++} className="lc__hit">{text.slice(idx, idx + query.length)}</mark>);
    pos = idx + query.length;
  }
  if (pos < text.length) parts.push(text.slice(pos));
  return <>{parts}</>;
}

/* ---- composer (auto-grow textarea + bar) ---- */
function Composer({ conv, inputRef, onSend, toast }: {
  conv: Conversation;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  onSend: () => void;
  toast: ReturnType<typeof useToast>;
}) {
  const grow = () => {
    const ta = inputRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
  };
  return (
    <div className="lc__composer">
      <div
        className="composer__box" style={{ borderRadius: "var(--r)" }}
        onMouseDown={(e) => {
          const t = e.target as HTMLElement;
          if (t !== inputRef.current && !t.closest("button")) { e.preventDefault(); inputRef.current?.focus(); }
        }}
      >
        <textarea
          ref={inputRef} rows={1} placeholder={`Message #${conv.name}`}
          onInput={grow}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSend(); } }}
        />
        <div className="composer__bar">
          <button className="btn btn--icon btn--ghost btn--sm" title="Attach" onClick={() => toast("Attach a file")}>
            <Icon name="plus" size={14} />
          </button>
          <button className="btn btn--icon btn--ghost btn--sm" title="Mention" onClick={() => toast("Mention someone")}>
            <Icon name="team" size={14} />
          </button>
          <button className="btn btn--sm btn--ghost" onClick={() => toast("Thread captured as a signal → routed to the initiative", { kind: "accent" })}>
            <Icon name="spark" size={13} />Capture as signal
          </button>
          <span className="grow" />
          <span className="faint mono" style={{ fontSize: 9 }}>⏎ send</span>
          <button className="btn btn--icon btn--accent btn--sm" onClick={onSend}><Icon name="arrowUp" size={15} /></button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   RIGHT RAIL — channel: About / Members / Pinned / Shared files
                DM:      profile card / Add people / Pinned / Shared files
   ============================================================================ */
function Rail({ conv, members, nameOf, onClose, toast }: {
  conv: Conversation; members: Member[]; nameOf: (id: string) => string;
  onClose: () => void; toast: ReturnType<typeof useToast>;
}) {
  const [shared, setShared] = useState<SharedFile[]>([]);
  const openViewer = useFileViewer();

  /* add-member menu */
  const addBtn = useRef<HTMLButtonElement>(null);
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => { getSharedFiles(conv).then(setShared); }, [conv]);

  const isChannel = conv.kind === "channel";
  /* open any file in the shared FileViewer overlay (matches U.fileViewer in the reference) */
  const openFile = (name: string, by?: string) =>
    openViewer({ name, ext: name.split(".").pop() || "", by });

  const addNote = (
    <div className="lc-rule">
      <Icon name="users" size={12} />
      <span>
        Who can add — <b className="strong">channels:</b> admins only · <b className="strong">group chats:</b> anyone.
      </span>
    </div>
  );
  const addButton = (
    <button ref={addBtn} className="lc-add" onClick={() => setAddOpen((o) => !o)}>
      <span className="lc-add__ic"><Icon name="plus" size={14} /></span>
      Add {isChannel ? "member" : "people to a group"}
    </button>
  );
  const addMenuItems: MenuItem[] = members.slice(1).map((m) => ({
    label: m.name, sub: m.role, avatar: m.name,
    onClick: () => toast(
      `Invited ${m.name.split(" ")[0]}${isChannel ? ` to #${conv.name}` : " to the group"}`,
      { kind: "accent" },
    ),
  }));

  const pinned = (
    <>
      <div className="lc-file" onClick={() => openFile("Incident runbook.pdf", "pinned by Alberto")}>
        <FileBadge ext="pdf" size={20} />
        <div className="lc-file__main">
          <div className="lc-file__name">Incident runbook</div>
          <div className="lc-file__meta">pinned by Alberto</div>
        </div>
        <Icon name="arrowR" size={12} />
      </div>
      <div className="lc-pin" onClick={() => toast("Jump to pinned message")}>
        <span className="lc-pin__q">“</span>
        <div style={{ minWidth: 0 }}>
          <div className="lc-pin__t">p99 down to 240ms after edge cache in staging</div>
          <div className="lc-file__meta">Nadia · 09:12</div>
        </div>
      </div>
    </>
  );

  return (
    <aside className="split__rail lc-rail">
      {isChannel ? (
        <div className="lc-rail__head">
          <div className="lc-rail__title">
            <ChannelPhoto conv={conv} size={26} />
            <div style={{ minWidth: 0 }}>
              <div className="strong" style={{ fontSize: "var(--t-sm)" }}>{conv.name}</div>
              <div className="faint" style={{ fontSize: 9 }}>{conv.members ?? 6} members</div>
            </div>
          </div>
          <IconButton size="sm" title="Close" onClick={onClose}><Icon name="x" size={15} /></IconButton>
        </div>
      ) : (
        <div className="lc-rail__head">
          <div className="strong" style={{ fontSize: "var(--t-sm)" }}>Profile</div>
          <IconButton size="sm" title="Close" onClick={onClose}><Icon name="x" size={15} /></IconButton>
        </div>
      )}

      {isChannel ? (
        <>
          {conv.photo && (
            <div className="lc-rail__banner"><img src={conv.photo} alt="" loading="lazy" /></div>
          )}
          <Accordion title="ABOUT" defaultOpen>
            <p className="lc-about">{conv.topic || ""}</p>
            <div className="lc-about__row"><span className="faint">Created</span><span>Jun 2 · Alberto</span></div>
            <div className="lc-about__row">
              <span className="faint">Linked</span>
              <a href="/initiatives/i1" style={{ color: "var(--accent)" }}>Promo-code failures</a>
            </div>
          </Accordion>
          <Accordion title="MEMBERS" count={conv.members ?? 6} defaultOpen>
            {addNote}
            {addButton}
            <div className="lc-mem-list">
              {members.map((m, idx) => {
                const pres = PRES_CYCLE[idx % PRES_CYCLE.length];
                return (
                  <div key={m.id} className="lc-mem person-row" data-person={m.id} style={{ cursor: "pointer" }}>
                    <Avatar name={m.name} size="sm" />
                    <div className="lc-mem__main">
                      <div className="lc-mem__name">
                        {m.name}{idx === 0 && <span className="lc-mem__admin">admin</span>}
                      </div>
                      <div className="lc-file__meta">{m.role}</div>
                    </div>
                    <span className={`pres pres--${pres}`} />
                  </div>
                );
              })}
            </div>
          </Accordion>
        </>
      ) : (
        <>
          <ProfileCard conv={conv} nameOf={nameOf} members={members} toast={toast} />
          <Accordion title="ADD PEOPLE">
            {addNote}
            {addButton}
          </Accordion>
        </>
      )}

      <Accordion title="PINNED" count={2}>{pinned}</Accordion>
      <Accordion title="SHARED FILES" count={shared.length}>
        <SharedSection files={shared} onOpen={openFile} />
      </Accordion>

      <Menu anchorEl={addBtn.current} open={addOpen} onClose={() => setAddOpen(false)}
        items={addMenuItems} search placeholder="Add a member…" />
    </aside>
  );
}

/* DM profile card (the reference's `.lc-prof` section) */
function ProfileCard({ conv, nameOf, members, toast }: {
  conv: Conversation; nameOf: (id: string) => string; members: Member[];
  toast: ReturnType<typeof useToast>;
}) {
  const mem = members.find((m) => m.id === conv.who);
  const name = mem?.name ?? (conv.who ? nameOf(conv.who) : conv.name);
  const role = mem?.role ?? "";
  return (
    <div className="rail-sec lc-prof">
      <Avatar name={name} size="xl" />
      <div className="lc-prof__name">{name}</div>
      <div className="status center" style={{ fontSize: "var(--t-xs)", marginTop: 3 }}>
        <span className={`pres pres--${conv.presence ?? "offline"}`} />{conv.presence}
      </div>
      <div className="lc-prof__meta">
        <div className="lc-about__row"><span className="faint">Role</span><span>{role}</span></div>
        <div className="lc-about__row"><span className="faint">Local time</span><span>9:41 AM</span></div>
      </div>
      <Button size="sm" pill style={{ marginTop: 12, width: "100%", justifyContent: "center" }}
        onClick={() => toast(`Opening ${name.split(" ")[0]}’s profile`)}>
        View full profile
      </Button>
    </div>
  );
}

/* shared-files section grouped by category (ported from sharedSection) */
function SharedSection({ files, onOpen }: { files: SharedFile[]; onOpen: (name: string, by?: string) => void }) {
  const groups: Record<string, SharedFile[]> = {};
  files.forEach((f) => { const c = catOf(f[0]); (groups[c] = groups[c] || []).push(f); });
  return (
    <>
      {CAT_ORDER.filter((c) => groups[c]).map((c) => (
        <div key={c}>
          <div className="lc-fcat"><span className="lc-fcat__t">{c}</span><span className="lc-fcat__n">{groups[c].length}</span></div>
          {groups[c].map((f) => (
            <div key={f[1]} className="lc-file" onClick={() => onOpen(f[1], f[2])}>
              <FileBadge ext={f[0]} size={20} />
              <div className="lc-file__main">
                <div className="lc-file__name">{f[1]}</div>
                <div className="lc-file__meta">{f[2]}</div>
              </div>
              <Icon name="arrowR" size={12} />
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

/* ---- collapsible rail section (<details> — header name toggles it) ---- */
function Accordion({ title, count, defaultOpen, children }: {
  title: string; count?: number; defaultOpen?: boolean; children: React.ReactNode;
}) {
  return (
    <details className="rail-sec lc-acc" open={defaultOpen}>
      <summary className="rail-sec__h lc-acc__h">
        <span className="eyebrow">{title}</span>
        <span className="row gap2">
          {count != null && <span className="chip chip--mono">{count}</span>}
          <span className="lc-acc__chev"><Icon name="chevDown" size={13} /></span>
        </span>
      </summary>
      <div className="lc-acc__body">{children}</div>
    </details>
  );
}

/* ---- channel photo — cover-cropped square thumb, # fallback ---- */
function ChannelPhoto({ conv, size }: { conv: Conversation; size: number }) {
  if (!conv.photo) {
    return (
      <span className="lc-row__hash" style={{ width: size, height: size }}>#</span>
    );
  }
  return (
    <span className="lc-chphoto" style={{ width: size, height: size }} title={conv.name}>
      <img src={conv.photo} alt="" loading="lazy" />
    </span>
  );
}
