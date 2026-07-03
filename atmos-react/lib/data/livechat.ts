/* ============================================================================
   LIVE CHAT data — the backend seam for the Slack-style Live chat screen.
   ----------------------------------------------------------------------------
   Ported from app/js/data.js (CHANNELS / DMS / CHAT_MSGS) + the reactions and
   shared-file mocks that lived inline in app/js/views/livechat.js.

   People are NOT owned here — conversations reference members by id and the
   component resolves them through getMembers() from "@/lib/data".

   To wire the real backend, replace ONLY the bodies of the async getters below
   with fetch() calls — the component code that consumes them never changes.
   Example:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getChannels(): Promise<Conversation[]> {
       const r = await fetch(`${API}/livechat/channels`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load channels");
       return r.json();
     }
   ============================================================================ */
import type { Presence } from "@/lib/data";

export type ConversationKind = "channel" | "dm";

export interface Conversation {
  id: string;
  name: string;
  kind: ConversationKind;
  /** unread badge count (0 = none) */
  unread: number;
  /** channels: member count · used in header / rail */
  members?: number;
  /** channels: whether this is the live/active incident room */
  active?: boolean;
  /** channel topic (shown in intro + About rail) */
  topic?: string;
  /** member id of the last speaker (channel preview prefix) */
  lastWho?: string;
  /** last message preview text */
  last?: string;
  /** relative time of last message, e.g. "09:40" or "2d" */
  when?: string;
  /** channel cover photo (landscape) */
  photo?: string;
  /** DMs: the member id this conversation is with */
  who?: string;
  /** DMs: presence of the other member */
  presence?: Presence;
}

export interface ChatMessage {
  /** member id of the author */
  who: string;
  /** message body */
  t: string;
  /** relative timestamp, e.g. "09:12" */
  when: string;
}

/** [emoji, count, reactedByMe] */
export type Reaction = [string, number, boolean];

/** A shared/pinned file: [ext, filename, "author · when"] */
export type SharedFile = [string, string, string];

/* ---- mock data (ported from app/js — replace bodies with API) ---- */
const CHANNELS: Conversation[] = [
  { id: "general", name: "general", kind: "channel", unread: 0, members: 24, topic: "Company-wide announcements and chatter.", lastWho: "dh", last: "Welcome to the team 👋", when: "2d", photo: "https://picsum.photos/seed/general-hq/640/240" },
  { id: "checkout", name: "checkout-incident", kind: "channel", unread: 3, members: 8, active: true, topic: "Live incident room for promo-code checkout failures.", lastWho: "jm", last: "Heads up: Stripe webhook retries doubled overnight", when: "09:40", photo: "https://picsum.photos/seed/checkout-incident/640/240" },
  { id: "eng", name: "eng", kind: "channel", unread: 0, members: 16, topic: "Engineering coordination, deploys and on-call.", lastWho: "sl", last: "Deploy window moved to 4pm", when: "1d", photo: "https://picsum.photos/seed/eng-deploys/640/240" },
  { id: "design", name: "design", kind: "channel", unread: 1, members: 9, topic: "Product design crit, specs and Figma links.", lastWho: "pk", last: "New checkout mockups in Figma", when: "3h", photo: "https://picsum.photos/seed/design-crit/640/240" },
  { id: "random", name: "random", kind: "channel", unread: 0, members: 24, topic: "Non-work chatter. Be excellent to each other.", lastWho: "ng", last: "anyone tried the new coffee place?", when: "5h", photo: "https://picsum.photos/seed/random-coffee/640/240" },
];

const DMS: Conversation[] = [
  { id: "d-ng", name: "Nadia Gomez", kind: "dm", who: "ng", unread: 2, presence: "online", last: "async path is 80% there", when: "09:22" },
  { id: "d-pk", name: "Priya Kapoor", kind: "dm", who: "pk", unread: 0, presence: "away", last: "sounds good, will review the specs", when: "1d" },
  { id: "d-jm", name: "James Mori", kind: "dm", who: "jm", unread: 0, presence: "dnd", last: "linking it to the initiative now", when: "2h" },
];

/* Keyed by conversation id. Every non-listed conversation falls back to `checkout`
   (mirrors the reference `S.state.chatMsgs[id] || S.state.chatMsgs.checkout`). */
const CHAT_MSGS: Record<string, ChatMessage[]> = {
  checkout: [
    { who: "ng", t: "Pushed the edge-cache fix to staging — coupon validation p99 down to 240ms", when: "09:12" },
    { who: "sl", t: "Nice. I’ll point the load test at it this afternoon", when: "09:14" },
    { who: "al", t: "Can we get the blocked tax-recompute task unblocked first? It’s on the critical chain", when: "09:21" },
    { who: "ng", t: "Working it now — async path is 80% there", when: "09:22" },
    { who: "jm", t: "Heads up: Stripe webhook retries doubled overnight, might be related", when: "09:40" },
  ],
};

/* Reactions keyed by message index within the checkout thread (ported verbatim
   from livechat.js REACTS). A message with no entry renders no reaction row. */
const REACTS: Record<number, Reaction[]> = {
  0: [["🎯", 2, false], ["🔥", 1, false]],
  3: [["👍", 3, true]],
  4: [["👀", 2, false]],
};

/* Shared/pinned files per conversation (ported from livechat.js SHARED). */
const SHARED: Record<string, SharedFile[]> = {
  checkout: [
    ["pdf", "Incident runbook.pdf", "Nadia · 2d"],
    ["pdf", "Root-cause writeup.pdf", "Alberto · 4h"],
    ["docx", "Postmortem draft.docx", "Sofia · 1d"],
    ["png", "p99-trace.png", "Datadog · 6h"],
    ["png", "validator-dashboard.png", "Nadia · 1d"],
    ["csv", "load-test-results.csv", "Sofia · 5h"],
    ["xlsx", "error-rates.xlsx", "James · 2d"],
  ],
  design: [
    ["fig", "checkout-mockups.fig", "Priya · 1d"],
    ["fig", "components-v2.fig", "Priya · 3d"],
    ["png", "flow-v3.png", "Priya · 3h"],
    ["pdf", "design-spec.pdf", "Priya · 2d"],
  ],
};

const DM_SHARED: SharedFile[] = [
  ["fig", "checkout-mockups.fig", "Priya · 1d"],
  ["pdf", "1-1 notes.pdf", "You · 3d"],
  ["png", "screenshot.png", "You · 1d"],
];

/* ---- getters (the backend seam — swap bodies for fetch) ---- */
export async function getChannels(): Promise<Conversation[]> { return CHANNELS; }
export async function getDMs(): Promise<Conversation[]> { return DMS; }
export async function getConversations(): Promise<Conversation[]> { return [...CHANNELS, ...DMS]; }
export async function getConversation(id: string): Promise<Conversation | undefined> {
  return [...CHANNELS, ...DMS].find((c) => c.id === id);
}
export async function getMessages(id: string): Promise<ChatMessage[]> {
  return (CHAT_MSGS[id] ?? CHAT_MSGS.checkout).map((m) => ({ ...m }));
}
export async function getReactions(id: string): Promise<Record<number, Reaction[]>> {
  /* reactions are authored per-thread; only the checkout thread has seed data */
  return id === "checkout" ? REACTS : {};
}
export async function getSharedFiles(conv: Conversation): Promise<SharedFile[]> {
  if (SHARED[conv.id]) return SHARED[conv.id];
  if (conv.kind === "dm") return DM_SHARED;
  return SHARED.checkout.slice(0, 4);
}

/* ---- shared-file categorisation (ported from livechat.js catOf / CAT_ORDER) ---- */
export const CAT_ORDER = ["Documents", "Images", "Spreadsheets", "Design", "Data", "Other"] as const;
export type FileCategory = (typeof CAT_ORDER)[number];

export function catOf(ext: string): FileCategory {
  const e = (ext || "").toLowerCase();
  if (/^(pdf|docx?|txt|md|rtf|pages|key|pptx?)$/.test(e)) return "Documents";
  if (/^(png|jpe?g|gif|svg|webp|heic)$/.test(e)) return "Images";
  if (/^(csv|xlsx?|tsv|numbers)$/.test(e)) return "Spreadsheets";
  if (/^(fig|sketch|ai|xd|psd)$/.test(e)) return "Design";
  if (/^(json|zip|log|sql|yaml|yml)$/.test(e)) return "Data";
  return "Other";
}

/** default conversation the screen opens to (the live incident room) */
export const DEFAULT_CONVERSATION = "checkout";
