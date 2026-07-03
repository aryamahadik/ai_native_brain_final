/* ============================================================================
   CALENDAR data — the backend seam for the Calendar screen.
   ----------------------------------------------------------------------------
   Ported from app/js/views/calendar.js (the seed EVENTS array + the muted
   category palette + the meeting-room / availability shapes). The workspace
   PEOPLE reuse getMembers() from "@/lib/data"; this file only owns
   CALENDAR-SPECIFIC mock: the event list, the category color palette, the
   "meeting rooms" catalog, and the (mocked) availability suggestions.

   To wire the real backend, replace ONLY the bodies of the async getters below
   with fetch() calls — the component code that consumes them never changes.
   Example:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getEvents(): Promise<CalEvent[]> {
       const r = await fetch(`${API}/calendar/events`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load events");
       return r.json();
     }
   ============================================================================ */

import { getMembers, type Member } from "@/lib/data";

/* ---- category palette ---------------------------------------------------- */
/* Muted, premium tones — desaturated so they read calm at full bleed, dark
   enough for ink-on-tint event blocks. NEVER loud Google-calendar colors. */
export interface EventColor {
  name: string;
  hex: string;
}
export const EVENT_COLORS: EventColor[] = [
  { name: "Steel", hex: "#3b6390" }, { name: "Sage", hex: "#4f7d5e" }, { name: "Plum", hex: "#6f5388" },
  { name: "Rose", hex: "#b06a64" }, { name: "Ochre", hex: "#a9842f" }, { name: "Clay", hex: "#b56a3d" },
  { name: "Teal", hex: "#2f6f86" }, { name: "Graphite", hex: "#5c5852" }, { name: "Basil", hex: "#3f7349" },
  { name: "Brick", hex: "#a8443a" },
];

/* ---- domain types -------------------------------------------------------- */
export type RsvpStatus = "accepted" | "declined" | "maybe" | "pending";
export type MeetingState = "scheduled" | "live" | "ended";

export interface EventPerson {
  id: string;
  name: string;
  email?: string;
}
export interface EventGuest {
  user_id: string;
  name: string;
  email: string;
  role: "required" | "guest";
}
export interface EventNotification {
  method: "notification" | "email";
  minutes: number;
}
export interface EventProposal {
  id: string;
  by: string;
  by_name: string;
  start: string;
  end: string;
  status: "pending" | "accepted" | "declined";
}

export interface CalEvent {
  id: number;
  title: string;
  /** ISO — "YYYY-MM-DD" for all-day, "YYYY-MM-DDTHH:mm:ss" for timed. */
  start: string;
  end: string;
  color: string;
  all_day?: boolean;
  busy?: boolean;
  is_meeting?: boolean;
  out_of_office?: boolean;
  auto_decline?: boolean;
  meeting_state?: MeetingState;
  location?: string;
  description?: string;
  recurrence?: string;
  organizer?: EventPerson;
  guests?: EventGuest[];
  rsvps?: Record<string, RsvpStatus>;
  notifications?: EventNotification[];
  proposals?: EventProposal[];
  initiative_ids?: string[];
  initiative_id?: string;
  initiative_name?: string;
}

/* ---- a "meeting room" bookable resource ---------------------------------- */
export interface MeetingRoom {
  id: string;
  name: string;
  capacity: number;
  floor: string;
  features: string[];
}

/* ---- one person's availability lane (for the Meet-with overlay) ---------- */
export interface AvailBlock {
  start: string; // "HH:mm"
  end: string;   // "HH:mm"
}
export interface Availability {
  memberId: string;
  busy: AvailBlock[];
}

/* ---- seed helpers: build ISO stamps relative to *today* ------------------ */
const pad2 = (n: number) => String(n).padStart(2, "0");
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dateKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const T = startOfDay(new Date());
const at = (dayOff: number, h: number, m = 0) => `${dateKey(addDays(T, dayOff))}T${pad2(h)}:${pad2(m)}:00`;
const allDayAt = (dayOff: number) => dateKey(addDays(T, dayOff));

/* ---- mock data (ported from calendar.js — replace with API) -------------- */
const EVENTS: CalEvent[] = [
  {
    id: 1, title: "Checkout funnel sync", start: at(0, 9, 30), end: at(0, 10, 30), color: "#3b6390", is_meeting: true,
    organizer: { id: "me", name: "You", email: "you@acme.co" },
    guests: [
      { user_id: "ng", name: "Nadia Gomez", email: "nadia@acme.co", role: "required" },
      { user_id: "pk", name: "Priya Kapoor", email: "priya@acme.co", role: "guest" },
    ],
    rsvps: { ng: "accepted", pk: "maybe" }, location: "Meet · Atmos room", description: "Walk through the v2.2.1 promo-code regression.",
    notifications: [{ method: "notification", minutes: 30 }], meeting_state: "scheduled", initiative_name: "Checkout reliability",
  },
  {
    id: 2, title: "Sentry triage — PromoValidationError", start: at(0, 11, 0), end: at(0, 11, 45), color: "#b56a3d",
    organizer: { id: "me", name: "You" }, guests: [], rsvps: {}, description: "62 failed charges traced to SAVE20.",
  },
  {
    id: 3, title: "Stripe disputes review", start: at(0, 14, 0), end: at(0, 15, 0), color: "#6f5388",
    organizer: { id: "pk", name: "Priya Kapoor", email: "priya@acme.co" },
    guests: [{ user_id: "me", name: "You", email: "you@acme.co", role: "required" }], rsvps: { me: "pending" },
    is_meeting: true, meeting_state: "scheduled", location: "Zoom",
  },
  { id: 4, title: "Focus time", start: at(0, 16, 0), end: at(0, 17, 30), color: "#6f5388", organizer: { id: "me", name: "You" }, guests: [], rsvps: {}, busy: true },
  {
    id: 5, title: "Datadog alerting workshop", start: at(1, 10, 0), end: at(1, 12, 0), color: "#2f6f86", is_meeting: true,
    organizer: { id: "me", name: "You" },
    guests: [
      { user_id: "jm", name: "James Mori", email: "james@acme.co", role: "guest" },
      { user_id: "sl", name: "Sofia Lindqvist", email: "sofia@acme.co", role: "guest" },
    ],
    rsvps: { jm: "accepted", sl: "accepted" }, meeting_state: "scheduled",
    proposals: [{ id: "p1", by: "jm", by_name: "James Mori", start: at(1, 13, 0), end: at(1, 15, 0), status: "pending" }],
  },
  { id: 6, title: "Out of office", start: allDayAt(2), end: allDayAt(2), color: "#a8443a", all_day: true, organizer: { id: "me", name: "You" }, guests: [], rsvps: {}, out_of_office: true },
  {
    id: 7, title: "Jira sprint planning", start: at(2, 9, 0), end: at(2, 10, 30), color: "#4f7d5e", is_meeting: true,
    organizer: { id: "me", name: "You" },
    guests: [
      { user_id: "ng", name: "Nadia Gomez", email: "nadia@acme.co", role: "required" },
      { user_id: "dh", name: "Derek Hayes", email: "derek@acme.co", role: "guest" },
    ],
    rsvps: { ng: "accepted", dh: "declined" }, meeting_state: "scheduled",
  },
  { id: 8, title: "Zendesk escalations standup", start: at(-1, 9, 0), end: at(-1, 9, 30), color: "#2f6f86", organizer: { id: "me", name: "You" }, guests: [], rsvps: {} },
  { id: 9, title: "GitHub release cut — v2.2.2", start: at(3, 15, 0), end: at(3, 16, 0), color: "#3f7349", organizer: { id: "me", name: "You" }, guests: [], rsvps: {} },
  {
    id: 10, title: "Amplitude dashboard review", start: at(4, 11, 0), end: at(4, 12, 0), color: "#a9842f", is_meeting: true,
    organizer: { id: "me", name: "You" },
    guests: [{ user_id: "sl", name: "Sofia Lindqvist", email: "sofia@acme.co", role: "guest" }], rsvps: { sl: "accepted" }, meeting_state: "scheduled",
  },
];

const ROOMS: MeetingRoom[] = [
  { id: "r1", name: "Atmos — Madrid", capacity: 8, floor: "3F", features: ["Display", "Whiteboard", "Meet"] },
  { id: "r2", name: "Cartographer", capacity: 4, floor: "3F", features: ["Display", "Meet"] },
  { id: "r3", name: "Signal Room", capacity: 12, floor: "4F", features: ["Display", "Whiteboard", "Speakerphone"] },
  { id: "r4", name: "Focus Pod A", capacity: 2, floor: "2F", features: ["Speakerphone"] },
];

/* Mocked "everyone's busy blocks" for the Meet-with availability overlay,
   keyed by the shared member ids. (Backend: derive from each user's events.) */
const AVAILABILITY: Availability[] = [
  { memberId: "ng", busy: [{ start: "09:00", end: "10:30" }, { start: "14:00", end: "15:00" }] },
  { memberId: "pk", busy: [{ start: "11:00", end: "12:30" }, { start: "16:00", end: "17:00" }] },
  { memberId: "jm", busy: [{ start: "10:00", end: "12:00" }] },
  { memberId: "sl", busy: [{ start: "09:30", end: "10:00" }, { start: "13:00", end: "14:30" }] },
  { memberId: "dh", busy: [{ start: "15:00", end: "16:30" }] },
];

/* ---- getters (the backend seam — swap bodies for fetch) ------------------ */
export async function getEvents(): Promise<CalEvent[]> { return EVENTS.map((e) => ({ ...e })); }
export async function getRooms(): Promise<MeetingRoom[]> { return ROOMS; }
export async function getAvailability(): Promise<Availability[]> { return AVAILABILITY; }

/* The calendar people are "You" (the current account) + every workspace member,
   each tinted with a category color for the overlay. Reuses getMembers(). */
export interface CalPerson {
  id: string;
  name: string;
  email: string;
  color: string;
  is_me?: boolean;
}
export async function getCalendarPeople(): Promise<CalPerson[]> {
  const members: Member[] = await getMembers();
  const me: CalPerson = { id: "me", name: "You", email: "you@acme.co", color: EVENT_COLORS[0].hex, is_me: true };
  return [me].concat(
    members.map((m, i) => ({
      id: m.id, name: m.name, email: m.email || `${m.id}@acme.co`,
      color: EVENT_COLORS[(i + 1) % EVENT_COLORS.length].hex,
    })),
  );
}
