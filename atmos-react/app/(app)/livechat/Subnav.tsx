"use client";
/* LIVE CHAT subnav — the contextual conversation list (channels + DMs).
   Ported from app/js/views/livechat.js `w.SUBNAV.livechat`. Each row is
   avatar/photo + name + last-message preview + time (.lc-row), exactly like
   the reference. Selection is shared with the page via the `?c=` search param
   (the reference used `#/livechat/:id`); clicking a row updates it in place.

   WIRING NOTE: the shell's SUBNAV registry (components/shell/AppShell.tsx) is a
   shared file this task must not edit. To surface this rail, register it there:
       import LiveChatSubnav from "@/app/(app)/livechat/Subnav";
       SUBNAV.livechat = <LiveChatSubnav />;
   The reference also tags the `.subnav` container with `subnav--lc` (236px) — do
   that on the shell's <div className="subnav">. Until then this component renders
   its own width-matched wrapper so it looks correct wherever it is mounted. */
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { Avatar, IconButton, useToast } from "@/components/atmos-ui";
import { getMembers, memberName, type Member } from "@/lib/data";
import {
  getChannels, getDMs, DEFAULT_CONVERSATION, type Conversation,
} from "@/lib/data/livechat";

export default function LiveChatSubnav() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const current = params.get("c") || DEFAULT_CONVERSATION;

  const [channels, setChannels] = useState<Conversation[]>([]);
  const [dms, setDMs] = useState<Conversation[]>([]);
  const [members, setMembers] = useState<Member[]>([]);

  useEffect(() => {
    getChannels().then(setChannels);
    getDMs().then(setDMs);
    getMembers().then(setMembers);
  }, []);

  const select = (id: string) => {
    const q = new URLSearchParams(Array.from(params.entries()));
    q.set("c", id);
    router.push(`/livechat?${q.toString()}`);
  };

  return (
    <div className="subnav subnav--lc" style={{ width: 236, display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">TEAM</span>
          <span className="subnav__t">Live chat</span>
        </div>
        <IconButton size="sm" title="New message" onClick={() => toast("Start a new message")}><Icon name="plus" size={15} /></IconButton>
      </div>
      <div className="subnav__body">
        <div className="subnav__group">Channels</div>
        {channels.map((c) => (
          <Row key={c.id} c={c} active={c.id === current} members={members} onSelect={select} />
        ))}
        <div className="subnav__group">Direct messages</div>
        {dms.map((c) => (
          <Row key={c.id} c={c} active={c.id === current} members={members} onSelect={select} />
        ))}
      </div>
    </div>
  );
}

function Row({ c, active, members, onSelect }:
  { c: Conversation; active: boolean; members: Member[]; onSelect: (id: string) => void }) {
  const unread = c.unread > 0;
  const whoName = c.lastWho ? memberName(c.lastWho) : c.kind === "dm" ? c.name : "";
  const prefix = c.kind === "channel" && whoName ? `${whoName.split(" ")[0]}: ` : "";
  const known = members.length > 0; // avatars resolve once members load

  return (
    <a
      className={`lc-row${active ? " lc-row--active" : ""}${unread ? " lc-row--unread" : ""}`}
      href={`/livechat?c=${c.id}`}
      onClick={(e) => { e.preventDefault(); onSelect(c.id); }}
    >
      {c.kind === "dm" ? (
        <span className="lc-row__av">
          {known && <Avatar name={c.name} size="sm" />}
          <span className={`lc-row__pres pres pres--${c.presence ?? "offline"}`} />
        </span>
      ) : c.photo ? (
        <span className="lc-row__av lc-chphoto">
          <img src={c.photo} alt="" loading="lazy" />
        </span>
      ) : (
        <span className="lc-row__av lc-row__hash">#</span>
      )}
      <span className="lc-row__main">
        <span className="lc-row__top">
          <span className="lc-row__name">{c.name}</span>
          <span className="lc-row__time">{c.when || ""}</span>
        </span>
        <span className="lc-row__last">{prefix}{c.last || "No messages yet"}</span>
      </span>
      {unread && <span className="lc-row__badge">{c.unread}</span>}
    </a>
  );
}
