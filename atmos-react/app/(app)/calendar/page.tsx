"use client";
/* CALENDAR — a full Google-Calendar surface, ported from app/js/views/calendar.js.
   Reference DOM reproduced 1:1 with the real `.cal-*` / `.mtg-*` atmosphor classes
   (already imported globally via styles/views.css — never restyled here). The muted
   PREMIUM category palette (tint fill / saturated rail / ink text per category) is
   preserved by the CSS; we only pass `--evc` per block. Interactive pickers go
   through atmos-ui (Select — never a native <select>; useToast) so overlays stay
   sharp-cornered and match the app density zoom.

   Layout mirrors the original: the LEFT RAIL (Create + mini-month + Meet-with /
   inline scheduler) lives in `.subnav--cal` and the toolbar + Month/Week/Day grid
   + popovers render in the main surface — here composed together in one client
   screen because the shell's subnav registry is not wired for calendar (see the
   Subnav note in the migration summary; a shared Subnav.tsx also exists).
   Flow: Create → inline scheduler → Save → block lands on the grid → open it →
   Join → the meeting-room overlay. */
import {
  useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import Icon from "@/components/Icon";
import { Select, useToast } from "@/components/atmos-ui";
import { getInitiatives, memberName, type Initiative } from "@/lib/data";
import {
  EVENT_COLORS, getCalendarPeople, getEvents, getRooms,
  type CalEvent, type CalPerson, type MeetingRoom, type RsvpStatus,
} from "@/lib/data/calendar";

/* ===================== constants ===================== */
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const HOUR_PX = 48;

/* ===================== date utils ===================== */
const pad2 = (n: number) => String(n).padStart(2, "0");
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, d.getDate());
const startOfWeek = (d: Date) => addDays(startOfDay(d), -d.getDay());
const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const sameDay = (a?: Date | null, b?: Date | null) =>
  !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const dateKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
function fmtTime(d: Date) {
  let h = d.getHours(); const m = d.getMinutes(); const ap = h < 12 ? "AM" : "PM";
  h = h % 12 || 12; return m ? `${h}:${pad2(m)} ${ap}` : `${h} ${ap}`;
}
const fmtTimeRange = (s: Date, e: Date) => `${fmtTime(s)} – ${fmtTime(e)}`;
const parseDT = (s?: string | null): Date | null => (!s ? null : s.length <= 10 ? new Date(s + "T00:00:00") : new Date(s));
const initials = (n: string) => (n || "?").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const timeVal = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/* ===================== derived / occurrence types ===================== */
type ViewMode = "month" | "week" | "day";
interface Owner { id: string; name: string; color?: string; isMe?: boolean; visible?: boolean; email?: string; role?: string; }
interface Occurrence extends CalEvent {
  _start: Date; _end: Date; allDay: boolean;
  _owner?: Owner; _color?: string; _rsvp?: RsvpStatus | "organizer"; _mine?: boolean; _tkey?: string;
  _col?: number; _cols?: number;
}

function eventOwnedBy(ev: CalEvent, uid?: string): boolean {
  return !!uid && (String(ev.organizer?.id || "") === String(uid) ||
    (Array.isArray(ev.guests) && ev.guests.some((g) => String(g?.user_id || "") === String(uid))));
}
function rsvpStateFor(o: CalEvent, userId?: string): RsvpStatus | "organizer" {
  if (!userId) return "organizer";
  const uid = String(userId); const org = String(o.organizer?.id || "");
  if (org === uid) return "organizer";
  const amGuest = Array.isArray(o.guests) && o.guests.some((g) => String(g?.user_id || "") === uid);
  if (amGuest) {
    const s = (o.rsvps || {})[uid];
    return s === "accepted" || s === "declined" || s === "maybe" ? s : "pending";
  }
  const hasMG = Array.isArray(o.guests) && o.guests.some((g) => g && g.user_id);
  return !org && hasMG ? "pending" : "organizer";
}
function occurrencesIn(list: CalEvent[], start: Date, end: Date): Occurrence[] {
  return list
    .map((e) => ({ ...e, _start: parseDT(e.start)!, _end: parseDT(e.end) || parseDT(e.start)!, allDay: !!e.all_day }))
    .filter((o) => o._end >= start && o._start < end);
}
/* interval-graph column packing for overlapping day blocks */
function layoutDay(items: Occurrence[]): Occurrence[] {
  const evs = items.slice().sort((a, b) => +a._start - +b._start || +b._end - +a._end);
  const out: Occurrence[] = []; let cluster: Occurrence[] = []; let clusterEnd = 0;
  const flush = () => {
    const cols: number[] = [];
    cluster.forEach((e) => {
      let placed = false;
      for (let c = 0; c < cols.length; c++) { if (cols[c] <= +e._start) { e._col = c; cols[c] = +e._end; placed = true; break; } }
      if (!placed) { e._col = cols.length; cols.push(+e._end); }
    });
    const n = cols.length; cluster.forEach((e) => { e._cols = n; out.push(e); });
    cluster = []; clusterEnd = 0;
  };
  evs.forEach((e) => { if (cluster.length && +e._start >= clusterEnd) flush(); cluster.push(e); clusterEnd = Math.max(clusterEnd, +e._end); });
  flush(); return out;
}
function blockGeom(o: Occurrence) {
  const sMin = o._start.getHours() * 60 + o._start.getMinutes();
  const dayDelta = Math.round((+startOfDay(o._end) - +startOfDay(o._start)) / 86400000);
  const eMin = Math.max(sMin + 20, o._end.getHours() * 60 + o._end.getMinutes() + dayDelta * 1440);
  return { top: (sMin / 60) * HOUR_PX, height: Math.max(18, ((eMin - sMin) / 60) * HOUR_PX - 2) };
}

/* ===================== tiny SVG helpers (ported inline glyphs) ===================== */
function Chev({ dir }: { dir: "l" | "r" | "d" }) {
  const p = dir === "l" ? "M10 3 5 8l5 5" : dir === "d" ? "M3 6l5 5 5-5" : "M6 3l5 5-5 5";
  return (
    <svg className={`cal-chev cal-chev--${dir}`} viewBox="0 0 16 16" width={13} height={13} fill="none"
      stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={p} />
    </svg>
  );
}
function EvIco({ children }: { children: ReactNode }) {
  return (
    <svg className="cal-ev-ico" viewBox="0 0 20 20" width={17} height={17} fill="none"
      stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}
const ICO_VIDEO = <><rect x="3" y="6" width="9.5" height="8" rx="1.6" /><path d="M12.5 9l4-2.2v6.4l-4-2.2Z" /></>;
const ICO_LOC = <><path d="M10 18s6-5.3 6-10A6 6 0 0 0 4 8c0 4.7 6 10 6 10Z" /><circle cx="10" cy="8" r="2.2" /></>;
const ICO_COLOR = <circle cx="10" cy="10" r="7" />;
const ICO_BELL = <><path d="M5.5 8a4.5 4.5 0 0 1 9 0c0 4 1.7 5.2 1.7 5.2H3.8S5.5 12 5.5 8Z" /><path d="M8.4 16a1.8 1.8 0 0 0 3.2 0" /></>;
const ICO_LINES = <path d="M3.5 6h13M3.5 10h13M3.5 14h9" />;
const ICO_FOCUS = <><circle cx="10" cy="10" r="6.5" /><circle cx="10" cy="10" r="2.5" /></>;
const ICO_OOO = <><path d="M3.5 9.5 10 4l6.5 5.5" /><path d="M5.5 9v7h9V9" /><path d="M8.5 16v-4h3v4" /></>;
const ICO_EVENT = <><rect x="3.5" y="4.5" width="13" height="12" rx="1.5" /><path d="M3.5 8h13M7 2.8v3M13 2.8v3" /></>;
const ICO_STAR = <path d="M10 3l1.8 3.7 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4L4.2 7.3l4-.6L10 3Z" />;
function JoinIcon() {
  return (
    <svg viewBox="0 0 20 20" width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="6" width="9.5" height="8" rx="1.6" /><path d="M12.5 9l4-2.2v6.4l-4-2.2Z" />
    </svg>
  );
}
function EyeOn() {
  return <svg viewBox="0 0 20 20" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"><path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5Z" /><circle cx="10" cy="10" r="2" /></svg>;
}
function EyeOff() {
  return <svg viewBox="0 0 20 20" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"><path d="M4 4l12 12M8 5.5A8.6 8.6 0 0 1 10 5c5 0 8 5 8 5a13 13 0 0 1-2 2.3M6 6.7C3.6 8 2 10 2 10s3 5 8 5a8 8 0 0 0 2-.25" /></svg>;
}
const ICO_PLUS_S = <svg viewBox="0 0 16 16" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M8 3.5v9M3.5 8h9" /></svg>;
const ICO_CHECK_S = <svg viewBox="0 0 16 16" width={13} height={13} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>;

/* time options for the start/end Select (15-min grid across 24h) */
const TIME_OPTS = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4), mn = (i % 4) * 15;
  return { value: `${pad2(h)}:${pad2(mn)}`, label: fmtTime(new Date(2000, 0, 1, h, mn)) };
});

/* ===================== scheduler form model ===================== */
type SchedKind = "event" | "meeting" | "focus" | "ooo";
interface SchedNotif { n: number; unit: "minutes" | "hours" | "days" }
interface SchedState {
  id?: number;
  _kind: SchedKind;
  _title: string;
  _autoTitle?: string;
  _allDay: boolean;
  _color: string;
  _recurrence: string;
  _location: string;
  _description: string;
  _busy: "busy" | "free";
  _isMeeting: boolean;
  _initiativeIds: string[];
  _notifs: SchedNotif[];
  _showMore: boolean;
  _autoDecline: boolean;
}
const KIND_LBL: Record<SchedKind, string> = { event: "event", meeting: "meeting", focus: "focus time", ooo: "out of office" };

/* ============================================================================
   PAGE
   ============================================================================ */
export default function CalendarPage() {
  const toast = useToast();

  const [events, setEvents] = useState<CalEvent[]>([]);
  const [people, setPeople] = useState<CalPerson[]>([]);
  const [rooms, setRooms] = useState<MeetingRoom[]>([]);
  const [initiatives, setInitiatives] = useState<Initiative[]>([]);
  const nextId = useRef(100);

  useEffect(() => {
    getEvents().then(setEvents);
    getCalendarPeople().then(setPeople);
    getRooms().then(setRooms);
    getInitiatives().then(setInitiatives);
  }, []);

  const ME = people.find((p) => p.is_me);
  const meColor = EVENT_COLORS[0].hex;

  /* navigation / view state */
  const [cursor, setCursor] = useState(() => new Date());
  const [view, setView] = useState<ViewMode>("day");
  const [miniView, setMiniView] = useState(() => startOfMonth(new Date()));

  /* overlay ("Meet with") people + scheduler form */
  const [overlayPeople, setOverlayPeople] = useState<Owner[]>([]);
  const [sched, setSched] = useState<SchedState | null>(null);
  const [schedStart, setSchedStart] = useState<Date | null>(null);
  const [schedEnd, setSchedEnd] = useState<Date | null>(null);

  /* overlays */
  const [detail, setDetail] = useState<Occurrence | null>(null);
  const [dayPop, setDayPop] = useState<{ date: Date; items: Occurrence[] } | null>(null);
  const [meetingRoomFor, setMeetingRoomFor] = useState<CalEvent | null>(null);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [rooms_open, setRoomsOpen] = useState(false);

  const wide = !!(sched || overlayPeople.length);

  /* ---- occurrence tagging (mine + visible overlay people) ---- */
  const myEvents = useCallback(
    () => events.filter((e) => eventOwnedBy(e, "me") || !e.organizer?.id),
    [events],
  );
  const visiblePeople = useCallback(() => overlayPeople.filter((p) => p.visible !== false), [overlayPeople]);

  const rangeOf = useCallback((): { start: Date; end: Date } => {
    if (view === "month") { const gs = startOfWeek(startOfMonth(cursor)); return { start: gs, end: addDays(gs, 42) }; }
    if (view === "week") { const ws = startOfWeek(cursor); return { start: ws, end: addDays(ws, 7) }; }
    const ds = startOfDay(cursor); return { start: ds, end: addDays(ds, 1) };
  }, [view, cursor]);

  const taggedOccurrences = useCallback((rg: { start: Date; end: Date }): Occurrence[] => {
    const mine = occurrencesIn(myEvents(), rg.start, rg.end);
    const all = occurrencesIn(events, rg.start, rg.end);
    const comparing = visiblePeople().length > 0;
    const mineKeys = new Set(mine.map((o) => o.id));
    const out: Occurrence[] = mine.map((o) => {
      const rsvp = rsvpStateFor(o, "me");
      return { ...o, _owner: { id: "me", name: "You", isMe: true }, _color: comparing ? meColor : o.color, _rsvp: rsvp, _mine: rsvp === "organizer", _tkey: `${o.id}__me` };
    });
    visiblePeople().forEach((p) => {
      all.forEach((o) => {
        if (eventOwnedBy(o, p.id) && !mineKeys.has(o.id)) {
          out.push({ ...o, _owner: p, _color: p.color, _rsvp: rsvpStateFor(o, p.id), _tkey: `${o.id}__${p.id}` });
        }
      });
    });
    return out;
  }, [events, myEvents, visiblePeople, meColor]);

  const findOccFlex = useCallback((tkey: string): Occurrence | null => {
    const tag = taggedOccurrences(rangeOf());
    const o = tag.find((x) => x._tkey === tkey);
    if (o) return o;
    const id = Number(tkey.split("__")[0]);
    const ev = events.find((e) => e.id === id);
    return ev ? { ...ev, _start: parseDT(ev.start)!, _end: parseDT(ev.end)!, allDay: !!ev.all_day } : null;
  }, [taggedOccurrences, rangeOf, events]);

  /* ---- header label ---- */
  const headerLabel = () => {
    if (view === "month") return `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;
    if (view === "day") return `${WEEKDAYS_FULL[cursor.getDay()]}, ${MONTHS[cursor.getMonth()]} ${cursor.getDate()}, ${cursor.getFullYear()}`;
    const ws = startOfWeek(cursor), we = addDays(ws, 6);
    if (ws.getMonth() === we.getMonth()) return `${MONTHS[ws.getMonth()]} ${ws.getDate()} – ${we.getDate()}, ${ws.getFullYear()}`;
    return `${MONTHS_SHORT[ws.getMonth()]} ${ws.getDate()} – ${MONTHS_SHORT[we.getMonth()]} ${we.getDate()}, ${ws.getFullYear()}`;
  };

  /* ---- toast bridge (matches calendar.js opts.type) ---- */
  const notify = (msg: string, type?: "error" | "success" | "info") =>
    toast(msg, { kind: type === "error" ? "danger" : type === "success" ? "success" : "accent" });

  /* ---- auto title ----
     Computes the default title from the kind + guest list, and only ever
     overwrites a title the user hasn't hand-typed. The _autoTitle vs _title
     distinction is the guard: if _title differs from the last _autoTitle the
     user edited it, so we leave it alone.
       • Focus time    → "Focus time"
       • Out of office → "Out of office"
       • Event         → stays blank
       • Meeting / 1:1 (organizer + exactly one other person) → that person's NAME
       • Group (organizer + 2+ others) → cleared to blank so the user names it   */
  const autoTitleFor = useCallback((kind: SchedKind, ppl: Owner[]): string => {
    if (kind === "focus") return "Focus time";
    if (kind === "ooo") return "Out of office";
    /* event + meeting: a 1:1 names itself after the one other person; the moment a
       third person joins (2+ others) the auto title clears for a group name. */
    return ppl.length === 1 ? ppl[0].name : "";
  }, []);
  const syncAutoTitle = useCallback((next: SchedState, ppl: Owner[]): SchedState => {
    if (next._title && next._title !== next._autoTitle) return next; // keep user-typed
    const t = autoTitleFor(next._kind, ppl);
    return { ...next, _autoTitle: t, _title: t };
  }, [autoTitleFor]);

  /* ---- Meet-with add / remove ---- */
  const addPerson = useCallback((id: string) => {
    if (overlayPeople.some((p) => p.id === id)) return;
    if (overlayPeople.length >= 8) { notify("You can compare up to 8 calendars at once.", "info"); return; }
    const m = people.find((x) => x.id === id); if (!m) return;
    const used = new Set([EVENT_COLORS[0].hex, ...overlayPeople.map((p) => p.color!)]);
    const color = (EVENT_COLORS.find((c) => !used.has(c.hex)) || EVENT_COLORS[(overlayPeople.length + 1) % EVENT_COLORS.length]).hex;
    const nextPeople: Owner[] = [...overlayPeople, { id: m.id, name: m.name, email: m.email, role: "guest", visible: true, color }];
    setOverlayPeople(nextPeople);
    /* searching a person with no scheduler open drops into a new meeting for them;
       pass nextPeople so the 1:1 auto-title is that person's name (overlayPeople in
       this closure is still stale/empty at this point). */
    if (!sched) { openScheduler("meeting", undefined, nextPeople); return; }
    setSched((s) => (s ? syncAutoTitle(s, nextPeople) : s));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayPeople, people, sched]);

  const removePerson = (id: string) =>
    setOverlayPeople((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (sched) setSched((s) => (s ? syncAutoTitle(s, next) : s));
      return next;
    });

  const toggleEye = (id: string) =>
    setOverlayPeople((prev) => prev.map((p) => (p.id === id ? { ...p, visible: p.visible === false } : p)));

  /* a guest add reveals all options + drops to Day (side-by-side) view */
  const addGuest = (id: string) => { setSched((s) => (s ? { ...s, _showMore: true } : s)); if (view !== "day") setView("day"); addPerson(id); };

  /* ---- scheduler open / edit / save / delete ---- */
  function openScheduler(kind: SchedKind, startDate?: Date, ppl?: Owner[]) {
    const base = startDate ? new Date(startDate) : new Date(cursor.getFullYear(), cursor.getMonth(), view === "month" ? new Date().getDate() : cursor.getDate(), 9, 0);
    const s = new Date(base); const e = new Date(s.getTime() + 3600000);
    /* per-kind presets (title is derived by syncAutoTitle below, not hard-set here,
       so the Focus time / Out of office / 1:1 defaults all flow through one path). */
    const presets: Record<SchedKind, Partial<SchedState>> = {
      event: {}, meeting: { _isMeeting: true },
      focus: { _color: "#6f5388" },
      ooo: { _color: "#a8443a", _allDay: true },
    };
    const next: SchedState = {
      _kind: kind, _title: "", _allDay: false, _color: EVENT_COLORS[0].hex, _recurrence: "none",
      _location: "", _description: "", _busy: "busy", _isMeeting: false, _initiativeIds: [],
      _notifs: [{ n: 30, unit: "minutes" }], _showMore: false, _autoDecline: true,
      ...presets[kind],
    };
    setSchedStart(s); setSchedEnd(e);
    if (startDate) setCursor(startOfDay(startDate));
    if (view === "month") setView("day");
    setDetail(null);
    setSched(syncAutoTitle(next, ppl ?? overlayPeople));
  }
  function openEdit(occ: Occurrence) {
    const next: SchedState = {
      id: occ.id, _kind: occ.out_of_office ? "ooo" : occ.is_meeting ? "meeting" : (occ.busy && /focus/i.test(occ.title || "") ? "focus" : "event"),
      _title: occ.title || "", _allDay: !!occ.all_day, _color: occ.color || EVENT_COLORS[0].hex,
      _recurrence: occ.recurrence || "none", _location: occ.location || "", _description: occ.description || "",
      _busy: occ.busy === false ? "free" : "busy", _isMeeting: !!occ.is_meeting,
      _initiativeIds: occ.initiative_ids ? occ.initiative_ids.slice() : occ.initiative_id ? [occ.initiative_id] : [],
      _notifs: (occ.notifications?.length ? occ.notifications : [{ method: "notification", minutes: 30 }]).map((n) => ({ n: n.minutes || 30, unit: "minutes" as const })),
      _showMore: true, _autoDecline: occ.auto_decline !== false,
    };
    const ss = occ._start || parseDT(occ.start) || new Date();
    const se = occ._end || parseDT(occ.end) || new Date(ss.getTime() + 3600000);
    setSchedStart(ss); setSchedEnd(se);
    setOverlayPeople(guestsToPeople(occ.guests));
    setCursor(startOfDay(ss));
    setDetail(null);
    setSched(next);
  }
  function guestsToPeople(guests?: CalEvent["guests"]): Owner[] {
    return (guests || []).filter((g) => g.user_id).map((g, i) => {
      const m = people.find((mm) => mm.id === String(g.user_id));
      return { id: String(g.user_id), name: g.name || m?.name || g.email, email: g.email || m?.email || "", role: g.role || "guest", visible: true, color: EVENT_COLORS[(i + 1) % EVENT_COLORS.length].hex };
    });
  }
  const closeScheduler = () => { setSched(null); setSchedStart(null); setSchedEnd(null); };

  function saveScheduler() {
    if (!sched || !schedStart || !schedEnd) return;
    if (sched._isMeeting && overlayPeople.length === 0) { notify("Add at least one guest to schedule a meeting.", "error"); return; }
    const UNIT = { minutes: 1, hours: 60, days: 1440 };
    const payload: CalEvent = {
      id: sched.id ?? nextId.current++,
      title: (sched._title || "").trim() || "(no title)",
      start: sched._allDay ? dateKey(schedStart) : `${dateKey(schedStart)}T${pad2(schedStart.getHours())}:${pad2(schedStart.getMinutes())}:00`,
      end: sched._allDay ? dateKey(schedEnd) : `${dateKey(schedEnd)}T${pad2(schedEnd.getHours())}:${pad2(schedEnd.getMinutes())}:00`,
      all_day: sched._allDay, color: sched._color, location: (sched._location || "").trim(), description: sched._description,
      busy: sched._busy === "busy", recurrence: sched._recurrence, is_meeting: sched._isMeeting,
      out_of_office: sched._kind === "ooo", auto_decline: sched._kind === "ooo" ? sched._autoDecline : undefined,
      initiative_ids: sched._initiativeIds.slice(),
      guests: overlayPeople.map((p) => ({ user_id: p.id, name: p.name, email: p.email || "", role: (p.role as "required" | "guest") || "guest" })),
      rsvps: {}, organizer: { id: "me", name: "You", email: "you@acme.co" },
      notifications: sched._notifs.map((n) => ({ method: "notification" as const, minutes: Math.round(n.n * UNIT[n.unit]) })),
    };
    setEvents((prev) => {
      if (sched.id) return prev.map((x) => (x.id === sched.id ? { ...x, ...payload, id: sched.id } : x));
      return [...prev, payload];
    });
    notify(sched.id ? "Event updated" : payload.is_meeting ? "Meeting scheduled" : "Event created", "success");
    closeScheduler();
  }
  function deleteEvent(id?: number) {
    if (id == null) return;
    setEvents((prev) => prev.filter((e) => e.id !== id));
    closeScheduler(); setDetail(null);
    notify("Event deleted", "success");
  }

  /* pick a slot from the grid: adjust the in-progress event or open a new one */
  function onSlot(day: Date, mins: number) {
    if (sched && schedStart && schedEnd) {
      const dur = Math.max(900000, schedEnd.getTime() - schedStart.getTime()) || 3600000;
      const ns = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(mins / 60), mins % 60);
      setSchedStart(ns); setSchedEnd(new Date(ns.getTime() + dur));
    } else {
      openScheduler("event", new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(mins / 60), mins % 60));
    }
  }

  /* ---- RSVP / proposal actions on the event card ---- */
  function setRsvp(occ: Occurrence, status: RsvpStatus) {
    setEvents((prev) => prev.map((e) => (e.id === occ.id ? { ...e, rsvps: { ...(e.rsvps || {}), me: status } } : e)));
    setDetail((d) => (d && d.id === occ.id ? { ...d, rsvps: { ...(d.rsvps || {}), me: status } } : d));
    notify("Response saved", "success");
  }
  function acceptProposal(occ: Occurrence, propId: string) {
    setEvents((prev) => prev.map((e) => {
      if (e.id !== occ.id || !e.proposals) return e;
      const p = e.proposals.find((x) => x.id === propId);
      if (!p) return e;
      return { ...e, start: p.start, end: p.end, proposals: e.proposals.map((x) => (x.id === propId ? { ...x, status: "accepted" as const } : x)) };
    }));
    notify("Meeting time updated — everyone notified", "success"); setDetail(null);
  }

  /* Escape closes any open overlay */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setDetail(null); setDayPop(null); setMeetingRoomFor(null); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Portal the left rail into the shell's #subnav column (like the reference SUBNAV.calendar).
  const [subEl, setSubEl] = useState<HTMLElement | null>(null);
  useEffect(() => { setSubEl(document.getElementById("subnav")); }, []);
  useEffect(() => { if (subEl) subEl.classList.toggle("subnav--cal-wide", !!wide); }, [subEl, wide]);

  if (!ME) return <div className="calx calx-cal" />;

  /* ======================= RENDER ======================= */
  return (
    <>
      {/* -------- LEFT RAIL — portaled into the shell's #subnav column -------- */}
      {subEl && createPortal(
        <CalRail
          me={ME} people={people} overlayPeople={overlayPeople} sched={sched}
          cursor={cursor} setCursor={setCursor}
          miniView={miniView} setMiniView={setMiniView}
          rangeOf={rangeOf}
          createMenuOpen={createMenuOpen} setCreateMenuOpen={setCreateMenuOpen}
          openScheduler={openScheduler}
          addPerson={addPerson} removePerson={removePerson} toggleEye={toggleEye}
          onSchedField={(patch) => setSched((s) => (s ? { ...s, ...patch } : s))}
          schedStart={schedStart} schedEnd={schedEnd} setSchedStart={setSchedStart} setSchedEnd={setSchedEnd}
          initiatives={initiatives}
          addGuest={addGuest}
          onSaveScheduler={saveScheduler} onCancelScheduler={closeScheduler} onDeleteScheduler={() => deleteEvent(sched?.id)}
          onJoinFromForm={(ev) => setMeetingRoomFor(ev)}
          setSched={setSched}
        />,
        subEl
      )}

      {/* -------- MAIN SURFACE (toolbar + grid) -------- */}
      <div className="calx calx-cal">
        <div className="cal-toolbar">
          <button type="button" className="cal-today" onClick={() => { setCursor(new Date()); setMiniView(startOfMonth(new Date())); }}>Today</button>
          <div className="cal-nav">
            <button type="button" className="cal-iconbtn" aria-label="Previous"
              onClick={() => setCursor((c) => (view === "month" ? addMonths(c, -1) : addDays(c, view === "week" ? -7 : -1)))}><Chev dir="l" /></button>
            <button type="button" className="cal-iconbtn" aria-label="Next"
              onClick={() => setCursor((c) => (view === "month" ? addMonths(c, 1) : addDays(c, view === "week" ? 7 : 1)))}><Chev dir="r" /></button>
          </div>
          <span className="cal-range">{headerLabel()}</span>
          <span className="cal-toolbar-sp" />
          <button type="button" className="cal-bell" aria-label="Invites" title="Invites & RSVP updates"
            onClick={() => {
              const inv = events.find((e) => e.organizer && e.organizer.id !== "me" && (e.guests || []).some((g) => g.user_id === "me"));
              if (inv) { setCursor(startOfDay(parseDT(inv.start)!)); setDetail({ ...inv, _start: parseDT(inv.start)!, _end: parseDT(inv.end)!, allDay: !!inv.all_day }); }
              else notify("No new invites", "info");
            }}>
            <svg viewBox="0 0 20 20" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5.5 8a4.5 4.5 0 0 1 9 0c0 4 1.7 5.2 1.7 5.2H3.8S5.5 12 5.5 8Z" /><path d="M8.4 16a1.8 1.8 0 0 0 3.2 0" />
            </svg>
            <span className="cal-bell-dot" />
          </button>
          <div className="cal-viewseg">
            {(["month", "week", "day"] as ViewMode[]).map((v) => (
              <button key={v} type="button" className={`cal-viewseg-btn${view === v ? " on" : ""}`} onClick={() => setView(v)}>
                {v[0].toUpperCase() + v.slice(1)}
              </button>
            ))}
          </div>
        </div>

        <div className="cal-surface">
          <Legend me={ME} visible={visiblePeople()} />
          <div style={{ flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column" }}>
            {view === "month" ? (
              <MonthGrid
                cursor={cursor} tagged={taggedOccurrences(rangeOf())} comparing={visiblePeople().length > 0}
                onSlot={(d) => openScheduler("event", new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0))}
                onOpen={(tkey) => { const o = findOccFlex(tkey); if (o) setDetail(o); }}
                onMore={(date, items) => setDayPop({ date, items })}
              />
            ) : (
              <TimeGrid
                view={view} cursor={cursor} events={events} tagged={taggedOccurrences(rangeOf())}
                visible={visiblePeople()} comparing={visiblePeople().length > 0}
                sched={sched} schedStart={schedStart} schedEnd={schedEnd}
                onOpen={(tkey) => { const o = findOccFlex(tkey); if (o) setDetail(o); }}
                onDayHead={(d) => openScheduler("event", new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0))}
                onSlot={onSlot} onAllDay={(d) => { if (!sched) openScheduler("ooo", startOfDay(d)); }}
              />
            )}
          </div>
        </div>
      </div>

      {/* -------- OVERLAYS -------- */}
      {detail && (
        <EventCard
          occ={detail} people={people}
          onClose={() => setDetail(null)}
          onEdit={() => openEdit(detail)}
          onDelete={() => deleteEvent(detail.id)}
          onJoin={() => { setMeetingRoomFor(detail); setDetail(null); }}
          onRsvp={(s) => setRsvp(detail, s)}
          onAcceptProposal={(pid) => acceptProposal(detail, pid)}
          onPropose={() => { notify("Compose proposal opened on the grid", "info"); setDetail(null); }}
        />
      )}
      {dayPop && (
        <DayPopover date={dayPop.date} items={dayPop.items} onClose={() => setDayPop(null)}
          onPick={(o) => { setDayPop(null); setDetail(o); }} />
      )}
      {meetingRoomFor && <MeetingRoomOverlay occ={meetingRoomFor} onClose={(msg) => { setMeetingRoomFor(null); notify(msg, "info"); }} />}

      {/* rooms picker (bookable resources) lives off the rail's Meet-with — kept feasible/simple */}
      {rooms_open && (
        <RoomsModal rooms={rooms} onClose={() => setRoomsOpen(false)}
          onBook={(r) => { setRoomsOpen(false); notify(`Booked ${r.name}`, "success"); }} />
      )}
    </>
  );
}

/* ============================================================================
   LEFT RAIL — Create + mini-month + Meet-with / scheduler
   ============================================================================ */
function CalRail(props: {
  me: CalPerson; people: CalPerson[]; overlayPeople: Owner[]; sched: SchedState | null;
  cursor: Date; setCursor: (d: Date) => void;
  miniView: Date; setMiniView: (d: Date) => void;
  rangeOf: () => { start: Date; end: Date };
  createMenuOpen: boolean; setCreateMenuOpen: (b: boolean) => void;
  openScheduler: (k: SchedKind, d?: Date) => void;
  addPerson: (id: string) => void; removePerson: (id: string) => void; toggleEye: (id: string) => void;
  onSchedField: (patch: Partial<SchedState>) => void;
  schedStart: Date | null; schedEnd: Date | null; setSchedStart: (d: Date) => void; setSchedEnd: (d: Date) => void;
  initiatives: Initiative[]; addGuest: (id: string) => void;
  onSaveScheduler: () => void; onCancelScheduler: () => void; onDeleteScheduler: () => void;
  onJoinFromForm: (ev: CalEvent) => void;
  setSched: React.Dispatch<React.SetStateAction<SchedState | null>>;
}) {
  const {
    me, people, overlayPeople, sched, cursor, setCursor, miniView, setMiniView, rangeOf,
    createMenuOpen, setCreateMenuOpen, openScheduler, addPerson, removePerson, toggleEye,
  } = props;
  const createWrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!createMenuOpen) return;
    const onDown = (e: MouseEvent) => { if (createWrap.current && !createWrap.current.contains(e.target as Node)) setCreateMenuOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [createMenuOpen, setCreateMenuOpen]);

  return (
    <div className="cal-side calx">
      <div className="cal-side-section">
        <div className="cal-create-wrap" ref={createWrap}>
          <button type="button" className="cal-create cal-create--full" onClick={() => openScheduler("event")}>
            <svg viewBox="0 0 18 18" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round"><path d="M9 4v10M4 9h10" /></svg>Create
          </button>
          <button type="button" className="cal-create-caret" aria-label="Create options" onClick={(e) => { e.stopPropagation(); setCreateMenuOpen(!createMenuOpen); }}>
            <svg viewBox="0 0 16 16" width={13} height={13} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M4 6l4 4 4-4" /></svg>
          </button>
          <div className={`cal-pop cal-create-menu${createMenuOpen ? "" : " hidden"}`} role="menu">
            {([["event", "#3b6390", "Event"], ["meeting", "#2f6f86", "Video meeting"], ["focus", "#6f5388", "Focus time"], ["ooo", "#a8443a", "Out of office"]] as [SchedKind, string, string][]).map(([k, c, l]) => (
              <button key={k} type="button" onClick={() => { setCreateMenuOpen(false); openScheduler(k); }}>
                <span className="cal-create-ico" style={{ background: c }} />{l}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="cal-side-section">
        <MiniMonth cursor={cursor} setCursor={setCursor} miniView={miniView} setMiniView={setMiniView} rangeOf={rangeOf} />
      </div>

      <div className="cal-side-section cal-side-grow">
        {sched ? (
          <Scheduler {...props} />
        ) : (
          <MeetWith me={me} people={people} overlayPeople={overlayPeople} addPerson={addPerson} removePerson={removePerson} toggleEye={toggleEye} />
        )}
      </div>
    </div>
  );
}

function MiniMonth({ cursor, setCursor, miniView, setMiniView, rangeOf }: {
  cursor: Date; setCursor: (d: Date) => void; miniView: Date; setMiniView: (d: Date) => void; rangeOf: () => { start: Date; end: Date };
}) {
  const y = miniView.getFullYear(), m = miniView.getMonth();
  const first = new Date(y, m, 1).getDay();
  const cells = Array.from({ length: 42 }, (_, i) => new Date(y, m, 1 - first + i));
  const today = new Date(); const rg = rangeOf();
  const inRange = (d: Date) => startOfDay(d) >= startOfDay(rg.start) && startOfDay(d) < startOfDay(rg.end);
  return (
    <div className="cal-mini">
      <div className="cal-mini-hd">
        <span className="cal-mini-title">{MONTHS[m]} {y}</span>
        <div className="cal-mini-nav">
          <button type="button" className="cal-iconbtn cal-mini-arrow" aria-label="Previous month" onClick={() => setMiniView(addMonths(miniView, -1))}><Chev dir="l" /></button>
          <button type="button" className="cal-iconbtn cal-mini-arrow" aria-label="Next month" onClick={() => setMiniView(addMonths(miniView, 1))}><Chev dir="r" /></button>
        </div>
      </div>
      <div className="cal-mini-dow">{WEEKDAYS.map((d) => <span key={d}>{d[0]}</span>)}</div>
      <div className="cal-mini-grid">
        {cells.map((d) => {
          const cls = ["cal-mini-cell"];
          if (d.getMonth() !== m) cls.push("out");
          if (sameDay(d, cursor)) cls.push("sel");
          if (sameDay(d, today)) cls.push("today");
          if (inRange(d)) cls.push("inrange");
          return <button key={dateKey(d)} type="button" className={cls.join(" ")} onClick={() => setCursor(d)}>{d.getDate()}</button>;
        })}
      </div>
    </div>
  );
}

function MeetWith({ me, people, overlayPeople, addPerson, removePerson, toggleEye }: {
  me: CalPerson; people: CalPerson[]; overlayPeople: Owner[];
  addPerson: (id: string) => void; removePerson: (id: string) => void; toggleEye: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const ql = q.trim().toLowerCase();
  const candidates = ql
    ? people.filter((m) => !m.is_me && !overlayPeople.some((p) => p.id === m.id))
      .filter((m) => m.name.toLowerCase().includes(ql) || m.email.toLowerCase().includes(ql))
    : [];
  return (
    <>
      <div className="cal-mw-hd"><span className="cal-mw-title">Meet with</span><span style={{ fontSize: 10, color: "var(--ink-4)" }}>{overlayPeople.length}/8</span></div>
      <div className="cal-mw-search"><input className="input" placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="cal-mw-list">
        {overlayPeople.map((p) => (
          <div key={p.id} className="cal-mw-row added" title={p.email}>
            <button type="button" className="cal-mw-eye" title="Show / hide overlay" onClick={() => toggleEye(p.id)}>{p.visible === false ? <EyeOff /> : <EyeOn />}</button>
            <span className="cal-mw-av" style={{ background: p.color }}>{initials(p.name)}</span>
            <span className="cal-mw-dot" style={{ background: p.color }} />
            <div className="cal-mw-info"><div className="cal-mw-nm">{p.name}</div><div className="cal-mw-em">{p.email}</div></div>
            <button type="button" className="cal-mw-x" title="Remove" onClick={() => removePerson(p.id)}>×</button>
          </div>
        ))}
        {ql && candidates.length === 0 && <div className="cal-mw-empty">No people match “{q}”</div>}
        {candidates.map((m) => (
          <div key={m.id} className="cal-mw-row" title={m.email}>
            <span className="cal-mw-av" style={{ background: m.color }}>{initials(m.name)}</span>
            <div className="cal-mw-info"><div className="cal-mw-nm">{m.name}</div><div className="cal-mw-em">{m.email}</div></div>
            <button type="button" className="cal-mw-add" title="Compare this calendar" onClick={() => addPerson(m.id)}>+</button>
          </div>
        ))}
        {!ql && overlayPeople.length === 0 && <div className="cal-mw-empty">Search a teammate to overlay their calendar next to yours.</div>}
      </div>
    </>
  );
}

function Legend({ me, visible }: { me: CalPerson; visible: Owner[] }) {
  if (!visible.length) return <div />;
  return (
    <div className="cal-legend">
      <span className="cal-legend-lbl">Comparing</span>
      <span className="cal-legend-chip">
        <span className="cal-av" style={{ width: 18, height: 18, background: me.color, fontSize: 9 }}>{initials(me.name)}</span><span>You</span>
      </span>
      {visible.map((p) => (
        <span key={p.id} className="cal-legend-chip" title={p.email}>
          <span className="cal-legend-dot" style={{ background: p.color }} />
          <span className="cal-av" style={{ width: 18, height: 18, background: p.color, fontSize: 9 }}>{initials(p.name)}</span>
          <span>{p.name}</span>
        </span>
      ))}
    </div>
  );
}

/* ============================================================================
   SCHEDULER FORM (inline in the rail)
   ============================================================================ */
function Scheduler(props: React.ComponentProps<typeof CalRail>) {
  const {
    sched, schedStart, schedEnd, setSchedStart, setSchedEnd, onSchedField, overlayPeople,
    initiatives, addPerson, addGuest, removePerson, onSaveScheduler, onCancelScheduler, onDeleteScheduler,
    onJoinFromForm, setSched,
  } = props;
  if (!sched || !schedStart || !schedEnd) return null;
  const ev = sched; const isNew = !ev.id; const kind = ev._kind;
  const dateLbl = `${WEEKDAYS[schedStart.getDay()]}, ${MONTHS_SHORT[schedStart.getMonth()]} ${schedStart.getDate()}`;
  const kindIco = kind === "focus" ? ICO_FOCUS : kind === "ooo" ? ICO_OOO : kind === "meeting" ? ICO_VIDEO : ICO_EVENT;

  const setStartTime = (v: string) => {
    const [h, mn] = v.split(":").map(Number); const dur = +schedEnd - +schedStart;
    const ns = new Date(schedStart.getFullYear(), schedStart.getMonth(), schedStart.getDate(), h, mn);
    setSchedStart(ns); setSchedEnd(new Date(ns.getTime() + Math.max(0, dur)));
  };
  const setEndTime = (v: string) => {
    const [h, mn] = v.split(":").map(Number);
    let ne = new Date(schedEnd.getFullYear(), schedEnd.getMonth(), schedEnd.getDate(), h, mn);
    if (ne <= schedStart) ne = new Date(schedStart.getTime() + 900000);
    setSchedEnd(ne);
  };

  const showMore = ev._showMore || overlayPeople.length > 0 || !isNew;

  return (
    <div className={`cal-sched cal-sched--${kind}`}>
      <div className="cal-sched-top">
        <span className="cal-sched-kind"><EvIco>{kindIco}</EvIco>{isNew ? "New " : "Edit "}{KIND_LBL[kind]}</span>
        <span style={{ position: "relative", display: "inline-flex" }}>
          <button type="button" className="cal-pillbtn cal-sched-date">{dateLbl}<Chev dir="d" /></button>
        </span>
      </div>

      <input className="cal-sched-title" placeholder={kind === "ooo" ? "Out of office" : kind === "focus" ? "Focus time" : "Add title"}
        value={ev._title} onChange={(e) => onSchedField({ _title: e.target.value })} />

      <div className="cal-sched-field">
        <span className="cal-sched-accent" style={{ background: ev._color }} />
        <div className="cal-sched-when">
          {!ev._allDay ? (
            <div className="cal-sched-times">
              <Select className="cal-tdd" size="sm" value={timeVal(schedStart)} options={TIME_OPTS} onChange={setStartTime} placeholder="Start" />
              <span className="cal-when-to">to</span>
              <Select className="cal-tdd" size="sm" value={timeVal(schedEnd)} options={TIME_OPTS} onChange={setEndTime} placeholder="End" />
            </div>
          ) : (
            <div className="cal-allday-flag">All day · {dateLbl}</div>
          )}
        </div>
      </div>

      <div className="cal-sched-opts">
        <label className="cal-check"><input type="checkbox" checked={ev._allDay} onChange={(e) => onSchedField({ _allDay: e.target.checked })} /><span>All day</span></label>
        <Select className="cal-grow-dd" size="sm" value={ev._recurrence} placeholder="Does not repeat" onChange={(v) => onSchedField({ _recurrence: v })}
          options={[["none", "Does not repeat"], ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["yearly", "Yearly"]].map(([value, label]) => ({ value, label }))} />
      </div>

      {kind === "focus" && (
        <>
          <div className="cal-sched-note">Focus time blocks your calendar so teammates see you as busy. No guests.</div>
          <div className="cal-sched-div" />
          <ColorRow ev={ev} onSchedField={onSchedField} />
          <NotifRow ev={ev} onSchedField={onSchedField} />
        </>
      )}

      {kind === "ooo" && (
        <>
          <div className="cal-sched-div" />
          <label className="cal-toggle-row">
            <span className="cal-toggle-txt">
              <span className="cal-toggle-ttl">Automatically decline invitations</span>
              <span className="cal-toggle-sub">People who invite you will see you&apos;re out and get an auto-reply.</span>
            </span>
            <span className="cal-switch">
              <input type="checkbox" checked={ev._autoDecline} onChange={(e) => onSchedField({ _autoDecline: e.target.checked })} />
              <span className="cal-switch-track" />
            </span>
          </label>
          {ev._autoDecline && (
            <div className="cal-sched-field cal-field--top">
              <EvIco>{ICO_LINES}</EvIco>
              <textarea className="cal-desc" placeholder="Auto-decline message (optional)" value={ev._description} onChange={(e) => onSchedField({ _description: e.target.value })} />
            </div>
          )}
        </>
      )}

      {(kind === "event" || kind === "meeting") && (
        <>
          <InitiativeField ev={ev} initiatives={initiatives} overlayPeople={overlayPeople} addGuest={addGuest}
            onAddInitiative={(id) => onSchedField({ _initiativeIds: [...ev._initiativeIds, id] })}
            onRemoveInitiative={(id) => onSchedField({ _initiativeIds: ev._initiativeIds.filter((x) => x !== id) })} />
          <GuestsBlock overlayPeople={overlayPeople} people={props.people} addGuest={addGuest} removePerson={removePerson} />
          {overlayPeople.length > 0 && (
            <SuggestedTimes schedStart={schedStart} schedEnd={schedEnd}
              onPick={(sh, sm, eh, em) => { const b = startOfDay(schedStart); setSchedStart(new Date(b.getFullYear(), b.getMonth(), b.getDate(), sh, sm)); setSchedEnd(new Date(b.getFullYear(), b.getMonth(), b.getDate(), eh, em)); }} />
          )}
          {kind === "meeting" && <VideoRow ev={ev} isNew={isNew} onSchedField={onSchedField} onJoin={() => onJoinFromForm({ ...eventFromSched(ev, schedStart, schedEnd, overlayPeople) })} />}
          {showMore ? (
            <>
              <div className="cal-sched-div" />
              {kind === "event" && <VideoRow ev={ev} isNew={isNew} onSchedField={onSchedField} onJoin={() => onJoinFromForm({ ...eventFromSched(ev, schedStart, schedEnd, overlayPeople) })} />}
              <LocationRow ev={ev} onSchedField={onSchedField} />
              <ColorBusyRow ev={ev} onSchedField={onSchedField} />
              <NotifRow ev={ev} onSchedField={onSchedField} />
              <DescRow ev={ev} onSchedField={onSchedField} />
            </>
          ) : (
            <button type="button" className="cal-morebtn" onClick={() => setSched((s) => (s ? { ...s, _showMore: true } : s))}>More options<Chev dir="d" /></button>
          )}
        </>
      )}

      <div className="cal-sched-footer">
        {!isNew && <button type="button" className="cal-btn-ghost cal-btn-danger" onClick={onDeleteScheduler}>Delete</button>}
        <span className="cal-sched-footer-sp" />
        <button type="button" className="cal-btn-ghost" onClick={onCancelScheduler}>Cancel</button>
        <button type="button" className="cal-btn-primary" onClick={onSaveScheduler}>Save</button>
      </div>
    </div>
  );
}

/* build a CalEvent shape from the in-progress form (for the Join-now meeting room) */
function eventFromSched(ev: SchedState, s: Date, e: Date, ppl: Owner[]): CalEvent {
  return {
    id: ev.id ?? -1, title: ev._title || "Meeting", start: timeVal(s), end: timeVal(e), color: ev._color,
    is_meeting: true, guests: ppl.map((p) => ({ user_id: p.id, name: p.name, email: p.email || "", role: "guest" })),
  };
}

/* --- reusable scheduler field rows --- */
function ColorRow({ ev, onSchedField }: { ev: SchedState; onSchedField: (p: Partial<SchedState>) => void }) {
  return (
    <div className="cal-sched-field"><EvIco>{ICO_COLOR}</EvIco>
      <div className="cal-meta-row">
        <Select className="cal-grow-dd" size="sm" value={ev._color} placeholder="Color" onChange={(v) => onSchedField({ _color: v })}
          options={EVENT_COLORS.map((c) => ({ value: c.hex, label: c.name, dot: c.hex }))} />
      </div>
    </div>
  );
}
function ColorBusyRow({ ev, onSchedField }: { ev: SchedState; onSchedField: (p: Partial<SchedState>) => void }) {
  return (
    <div className="cal-sched-field"><EvIco>{ICO_COLOR}</EvIco>
      <div className="cal-meta-row">
        <Select className="cal-grow-dd" size="sm" value={ev._color} placeholder="Color" onChange={(v) => onSchedField({ _color: v })}
          options={EVENT_COLORS.map((c) => ({ value: c.hex, label: c.name, dot: c.hex }))} />
        <Select className="cal-grow-dd" size="sm" value={ev._busy} onChange={(v) => onSchedField({ _busy: v as "busy" | "free" })}
          options={[{ value: "busy", label: "Busy" }, { value: "free", label: "Free" }]} />
      </div>
    </div>
  );
}
function LocationRow({ ev, onSchedField }: { ev: SchedState; onSchedField: (p: Partial<SchedState>) => void }) {
  return (
    <div className="cal-sched-field"><EvIco>{ICO_LOC}</EvIco>
      <input className="cal-field-input" placeholder="Add location" value={ev._location} onChange={(e) => onSchedField({ _location: e.target.value })} />
    </div>
  );
}
function DescRow({ ev, onSchedField }: { ev: SchedState; onSchedField: (p: Partial<SchedState>) => void }) {
  return (
    <div className="cal-sched-field cal-field--top"><EvIco>{ICO_LINES}</EvIco>
      <textarea className="cal-desc" placeholder="Add description" value={ev._description} onChange={(e) => onSchedField({ _description: e.target.value })} />
    </div>
  );
}
function VideoRow({ ev, isNew, onSchedField, onJoin }: { ev: SchedState; isNew: boolean; onSchedField: (p: Partial<SchedState>) => void; onJoin: () => void }) {
  return (
    <div className="cal-sched-field"><EvIco>{ICO_VIDEO}</EvIco>
      <div className="cal-meet-block">
        <label className="cal-check cal-meet-toggle"><input type="checkbox" checked={ev._isMeeting} onChange={(e) => onSchedField({ _isMeeting: e.target.checked })} /><span>Video meeting</span></label>
        {ev._isMeeting && (
          <div className="cal-meet-panel">
            {!isNew ? (
              <button type="button" className="cal-meet-join" onClick={onJoin}><JoinIcon />Join meeting now</button>
            ) : (
              <div className="cal-meet-note">An Atmos Meet link is added when you save. Guests get the join link.</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
function NotifRow({ ev, onSchedField }: { ev: SchedState; onSchedField: (p: Partial<SchedState>) => void }) {
  const [open, setOpen] = useState(false);
  const ns = ev._notifs;
  const summary = !ns.length ? "No reminder"
    : ns.length === 1 ? `${ns[0].n} ${ns[0].unit === "minutes" ? "min" : ns[0].unit} before`
      : `${ns.length} reminders`;
  const patch = (next: SchedNotif[]) => onSchedField({ _notifs: next.length ? next : [{ n: 10, unit: "minutes" }] });
  return (
    <div className="cal-sched-field cal-field--top"><EvIco>{ICO_BELL}</EvIco>
      <div className="cal-notifwrap">
        <button type="button" className="cal-pillbtn cal-notif-btn" onClick={() => setOpen(!open)}>{summary}<Chev dir="d" /></button>
        <div className={`cal-notif-drop${open ? "" : " hidden"}`}>
          <div className="cal-notif-poplist">
            {ns.map((n, i) => (
              <div key={i} className="cal-notif-row">
                <input className="cal-notif-num" type="number" min={0} value={n.n}
                  onChange={(e) => patch(ns.map((x, j) => (j === i ? { ...x, n: Math.max(0, +e.target.value || 0) } : x)))} />
                <Select className="cal-notif-unit" size="sm" value={n.unit} onChange={(v) => patch(ns.map((x, j) => (j === i ? { ...x, unit: v as SchedNotif["unit"] } : x)))}
                  options={[{ value: "minutes", label: "min" }, { value: "hours", label: "hours" }, { value: "days", label: "days" }]} />
                <span className="cal-notif-before">before</span>
                <button type="button" className="cal-mini-x" aria-label="Remove" onClick={() => patch(ns.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
          </div>
          <button type="button" className="cal-addbtn" onClick={() => patch([...ns, { n: 10, unit: "minutes" }])}>+ Add reminder</button>
        </div>
      </div>
    </div>
  );
}

function InitiativeField({ ev, initiatives, overlayPeople, addGuest, onAddInitiative, onRemoveInitiative }: {
  ev: SchedState; initiatives: Initiative[]; overlayPeople: Owner[]; addGuest: (id: string) => void;
  onAddInitiative: (id: string) => void; onRemoveInitiative: (id: string) => void;
}) {
  const added = ev._initiativeIds;
  const options = initiatives.filter((i) => !i.archived && !added.includes(i.id)).slice(0, 12)
    .map((i) => ({ value: i.id, label: i.name }));
  /* owner + assignee (reporter derived) — the three people of an initiative */
  const rolePeople = (it: Initiative) => {
    const pool = initiatives.map((m) => m.owner).filter((id) => id !== it.owner);
    const reporter = pool.length ? pool[it.id.charCodeAt(it.id.length - 1) % pool.length] : it.owner;
    const arr = [{ role: "Owner", id: it.owner }, { role: "Assignee", id: it.owner }, { role: "Reporter", id: reporter }];
    const seen = new Set<string>();
    return arr.filter((r) => { if (!r.id || seen.has(r.id)) return false; seen.add(r.id); return true; });
  };
  return (
    <div className="cal-sched-field cal-field--top"><EvIco>{ICO_STAR}</EvIco>
      <div className="cal-initwrap">
        <Select className="cal-grow-dd" value="" search placeholder={added.length ? "Add another initiative…" : "Link to initiative…"}
          onChange={(v) => { if (v) onAddInitiative(v); }} options={options} />
        {added.map((id) => {
          const it = initiatives.find((i) => i.id === id); if (!it) return null;
          return (
            <div key={id} className="cal-initbox">
              <div className="cal-initbox-hd">{it.name}<button type="button" className="cal-initbox-x" aria-label="Remove initiative" onClick={() => onRemoveInitiative(id)}>×</button></div>
              {rolePeople(it).map((r) => {
                const isAdded = overlayPeople.some((p) => p.id === r.id);
                const nm = memberName(r.id);
                return (
                  <button key={r.role} type="button" className={`cal-initrow${isAdded ? " added" : ""}`} onClick={() => addGuest(r.id)}>
                    <span className="cal-av" style={{ width: 26, height: 26, fontSize: 9, background: "#888" }}>{initials(nm)}</span>
                    <span className="cal-initrow-info"><span className="cal-initrow-nm">{nm}</span><span className="cal-initrow-rl">{r.role}</span></span>
                    <span className="cal-initrow-add">{isAdded ? ICO_CHECK_S : ICO_PLUS_S}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function GuestsBlock({ overlayPeople, people, addGuest, removePerson }: {
  overlayPeople: Owner[]; people: CalPerson[]; addGuest: (id: string) => void; removePerson: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const ql = q.trim().toLowerCase();
  const avail = ql
    ? people.filter((m) => !m.is_me && !overlayPeople.some((p) => p.id === m.id))
      .filter((m) => m.name.toLowerCase().includes(ql) || m.email.toLowerCase().includes(ql)).slice(0, 6)
    : [];
  const me = people.find((p) => p.is_me)!;
  return (
    <div className="cal-guests">
      <div className="cal-guests-lbl">Guests <span>{overlayPeople.length} invited</span></div>
      <div className="cal-guest-chips">
        <span className="cal-gchip cal-gchip--host"><span className="cal-av" style={{ width: 20, height: 20, fontSize: 9, background: me.color }}>{initials(me.name)}</span>You<span className="cal-gtag">host</span></span>
        {overlayPeople.map((p) => (
          <span key={p.id} className="cal-gchip"><span className="cal-av" style={{ width: 20, height: 20, fontSize: 9, background: p.color }}>{initials(p.name)}</span>{p.name.split(" ")[0]}<button type="button" className="cal-gchip-x" aria-label="Remove" onClick={() => removePerson(p.id)}>×</button></span>
        ))}
      </div>
      <div className="cal-gsearch">
        <input className="cal-gsearch-in" placeholder="Search people to invite…" autoComplete="off" value={q}
          onChange={(e) => setQ(e.target.value)} onFocus={() => setFocused(true)} onBlur={() => setTimeout(() => setFocused(false), 160)} />
        <div className={`cal-gresults${focused && ql ? "" : " hidden"}`}>
          {avail.length === 0 ? <div className="cal-gempty">No matches</div> : avail.map((m) => (
            <button key={m.id} type="button" className="cal-gresult" onMouseDown={(e) => { e.preventDefault(); addGuest(m.id); setQ(""); }}>
              <span className="cal-av" style={{ width: 24, height: 24, fontSize: 9, background: m.color }}>{initials(m.name)}</span>
              <span><div>{m.name}</div><div className="cal-gresult-em">{m.email}</div></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function SuggestedTimes({ schedStart, schedEnd, onPick }: {
  schedStart: Date; schedEnd: Date; onPick: (sh: number, sm: number, eh: number, em: number) => void;
}) {
  const curS = timeVal(schedStart), curE = timeVal(schedEnd);
  const sugg = [
    { s: [10, 30], e: [11, 30], r: "Everyone free" },
    { s: [13, 0], e: [14, 0], r: "Everyone free" },
    { s: [15, 30], e: [16, 30], r: "1 tentative" },
  ];
  return (
    <div className="cal-sched-sugg">
      <div className="cal-sugg-hd">Suggested times<span>everyone&apos;s availability</span></div>
      <div className="cal-sugg-list">
        {sugg.map((s, i) => {
          const sv = `${pad2(s.s[0])}:${pad2(s.s[1])}`, evv = `${pad2(s.e[0])}:${pad2(s.e[1])}`;
          const sel = sv === curS && evv === curE;
          const lbl = `${fmtTime(new Date(2000, 0, 1, s.s[0], s.s[1]))} – ${fmtTime(new Date(2000, 0, 1, s.e[0], s.e[1]))}`;
          return (
            <button key={i} type="button" className={`cal-sugg-row${sel ? " sel" : ""}`} onClick={() => onPick(s.s[0], s.s[1], s.e[0], s.e[1])}>
              <span className="cal-sugg-bullet" /><span className="cal-sugg-time">{lbl}</span><span className="cal-sugg-reason">{s.r}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================================
   MONTH GRID
   ============================================================================ */
function MonthGrid({ cursor, tagged, comparing, onSlot, onOpen, onMore }: {
  cursor: Date; tagged: Occurrence[]; comparing: boolean;
  onSlot: (d: Date) => void; onOpen: (tkey: string) => void; onMore: (date: Date, items: Occurrence[]) => void;
}) {
  const gs = startOfWeek(startOfMonth(cursor)); const month = cursor.getMonth();
  const byDay = new Map<string, Occurrence[]>();
  tagged.forEach((o) => { const k = dateKey(o._start); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k)!.push(o); });
  byDay.forEach((a) => a.sort((x, y) => (Number(y.allDay) - Number(x.allDay)) || (+x._start - +y._start)));
  const cap = comparing ? 4 : 3; const today = new Date();
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gs, i));
  return (
    <div className="cal-month">
      <div className="cal-month-dow">{WEEKDAYS.map((d) => <div key={d} className="cal-dow">{d}</div>)}</div>
      <div className="cal-month-grid">
        {cells.map((d) => {
          const items = byDay.get(dateKey(d)) || []; const out = d.getMonth() !== month; const isToday = sameDay(d, today);
          const shown = items.slice(0, cap);
          return (
            <div key={dateKey(d)} className={`cal-cell${out ? " out" : ""}`} onClick={() => onSlot(d)}>
              <div className="cal-cell-hd"><span className={`cal-cell-num${isToday ? " today" : ""}`}>{d.getDate()}</span></div>
              <div className="cal-cell-evs">
                {shown.map((o) => <MonthChip key={o._tkey} o={o} comparing={comparing} onOpen={onOpen} />)}
                {items.length > cap && (
                  <button type="button" className="cal-more" onClick={(e) => { e.stopPropagation(); onMore(d, items); }}>+{items.length - cap} more</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
function MonthChip({ o, comparing, onOpen }: { o: Occurrence; comparing: boolean; onOpen: (tkey: string) => void }) {
  const rsvpCls = o._rsvp && o._rsvp !== "organizer" && o._rsvp !== "accepted" ? ` cal-chip--${o._rsvp}` : "";
  const otherOwner = comparing && o._owner && !o._owner.isMe;
  const click = (e: React.MouseEvent) => { e.stopPropagation(); onOpen(o._tkey!); };
  if (o.allDay) {
    return (
      <button type="button" className={`cal-chip allday${rsvpCls}`} style={{ ["--evc" as any]: o._color } as CSSProperties} title={o.title} onClick={click}>
        {otherOwner && <span className="cal-av" style={{ width: 14, height: 14, background: o._color, fontSize: 8 }}>{initials(o._owner!.name)}</span>}
        <span className="cal-chip-title">{o.title}</span>
      </button>
    );
  }
  return (
    <button type="button" className={`cal-chip${rsvpCls}`} title={`${o.title}${otherOwner ? ` · ${o._owner!.name}` : ""}`} onClick={click}>
      <span className="cal-chip-dot" style={{ background: o._color }} />
      {otherOwner && <span className="cal-av" style={{ width: 14, height: 14, background: o._color, fontSize: 8 }}>{initials(o._owner!.name)}</span>}
      <span className="cal-chip-time">{fmtTime(o._start)}</span>
      <span className="cal-chip-title">{o.title}</span>
    </button>
  );
}

/* ============================================================================
   TIME GRID (week / day / teams overlay)
   ============================================================================ */
function TimeGrid({ view, cursor, events, tagged, visible, comparing, sched, schedStart, schedEnd, onOpen, onDayHead, onSlot, onAllDay }: {
  view: ViewMode; cursor: Date; events: CalEvent[]; tagged: Occurrence[]; visible: Owner[]; comparing: boolean;
  sched: SchedState | null; schedStart: Date | null; schedEnd: Date | null;
  onOpen: (tkey: string) => void; onDayHead: (d: Date) => void; onSlot: (d: Date, mins: number) => void; onAllDay: (d: Date) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 7.5 * HOUR_PX; }, [view]);

  const teamsMode = view === "day" && visible.length > 0;
  const days = view === "day" ? [startOfDay(cursor)] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i));
  const meLane: Owner = { id: "me", name: "You", color: EVENT_COLORS[0].hex, isMe: true };
  type Col = { day?: Date } & Partial<Owner>;
  const columns: Col[] = teamsMode ? [meLane, ...visible] : days.map((d) => ({ day: d }));
  const rg = view === "month" ? { start: startOfDay(cursor), end: addDays(startOfDay(cursor), 1) } : { start: days[0], end: addDays(days[days.length - 1], 1) };
  const allOcc = occurrencesIn(events, rg.start, rg.end);
  const today = new Date();
  const colCount = columns.length;
  const cols = `var(--gutter) repeat(${colCount},1fr)`;
  let cls = "cal-tg"; if (view === "day") cls += " cal-tg--day"; if (teamsMode) cls += " cal-tg--teams";

  const colTimed = (col: Col): Occurrence[] => {
    if (teamsMode) {
      const blocks = allOcc.filter((o) => !o.allDay && eventOwnedBy(o, col.id) && sameDay(startOfDay(o._start), cursor));
      return layoutDay(blocks.map((o) => { const r = rsvpStateFor(o, col.id); return { ...o, _color: col.color, _owner: col as Owner, _rsvp: r, _mine: !!col.isMe && r === "organizer", _tkey: `${o.id}__${col.id}` }; }));
    }
    return layoutDay(tagged.filter((o) => !o.allDay && sameDay(startOfDay(o._start), col.day!)));
  };

  const now = new Date(); const nowMins = now.getHours() * 60 + now.getMinutes();
  const showHead = !(view === "day" && !teamsMode);

  return (
    <div className={cls} style={teamsMode ? ({ ["--cal-cols" as any]: colCount } as CSSProperties) : undefined}>
      {showHead && (
        <div className="cal-tg-head" style={{ gridTemplateColumns: cols }}>
          <div className="cal-tg-gutter" />
          {columns.map((col, i) => teamsMode ? (
            <div key={i} className="cal-tg-dayhd cal-tg-teamhd">
              <span className="cal-av" style={{ width: 26, height: 26, background: col.color, fontSize: 11 }}>{initials(col.name!)}</span>
              <span className="cal-tg-team-name" style={{ color: col.color }}>{col.name}</span>
            </div>
          ) : (
            <div key={i} className={`cal-tg-dayhd${sameDay(col.day, today) ? " today" : ""}`} onClick={() => onDayHead(col.day!)}>
              <span className="cal-tg-dow">{WEEKDAYS[col.day!.getDay()]}</span>
              <span className="cal-tg-date">{col.day!.getDate()}</span>
            </div>
          ))}
        </div>
      )}

      {/* all-day row */}
      <div className="cal-tg-allday" style={{ gridTemplateColumns: cols }}>
        <div className="cal-tg-gutter cal-tg-allday-lbl">all-day</div>
        {columns.map((col, i) => {
          const cd = teamsMode ? cursor : col.day!;
          let items: Occurrence[];
          if (teamsMode) items = allOcc.filter((o) => o.allDay && eventOwnedBy(o, col.id)).map((o) => ({ ...o, _color: col.color, _owner: col as Owner, _tkey: `${o.id}__${col.id}` }));
          else items = tagged.filter((o) => o.allDay);
          items = items.filter((o) => startOfDay(o._start) <= startOfDay(cd) && startOfDay(o._end) >= startOfDay(cd));
          return (
            <div key={i} className="cal-tg-allday-cell" onClick={() => onAllDay(cd)}>
              {items.map((o) => (
                <button key={o._tkey} type="button" className="cal-chip allday" style={{ ["--evc" as any]: o._color || o.color } as CSSProperties} title={o.title}
                  onClick={(e) => { e.stopPropagation(); onOpen(o._tkey!); }}>
                  <span className="cal-chip-title">{o.title}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>

      {/* scrollable body */}
      <div className="cal-tg-scroll" ref={scrollRef}>
        <div className="cal-tg-body" style={{ height: 24 * HOUR_PX, gridTemplateColumns: cols }}>
          <div className="cal-tg-gutter cal-tg-hours">
            {Array.from({ length: 24 }, (_, hh) => (
              <div key={hh} className="cal-tg-hour" style={{ height: HOUR_PX }}>
                <span>{hh === 0 ? "" : `${(hh % 12) || 12} ${hh < 12 ? "AM" : "PM"}`}</span>
              </div>
            ))}
          </div>
          {columns.map((col, ci) => {
            const dayItems = colTimed(col);
            const colDay = teamsMode ? cursor : col.day!;
            const showProposed = sched && schedStart && schedEnd && sameDay(startOfDay(schedStart), colDay);
            const isToday = teamsMode ? sameDay(cursor, today) : sameDay(col.day, today);
            return (
              <TimeCol key={ci} colDay={colDay} onSlot={onSlot} disabled={false}>
                {Array.from({ length: 24 }, (_, h2) => <div key={h2} className="cal-tg-line" style={{ top: h2 * HOUR_PX }} />)}
                {dayItems.map((o) => {
                  const g = blockGeom(o); const wd = 100 / (o._cols || 1);
                  const otherOwner = comparing && !teamsMode && o._owner && !o._owner.isMe;
                  let evcls = "cal-tg-ev"; if (otherOwner) evcls += " cal-tg-ev--other"; if (o._mine) evcls += " cal-tg-ev--drag";
                  if (o._rsvp && o._rsvp !== "organizer" && o._rsvp !== "accepted") evcls += ` cal-tg-ev--${o._rsvp}`;
                  return (
                    <button key={o._tkey} type="button" className={evcls} title={`${o.title} · ${fmtTimeRange(o._start, o._end)}`}
                      style={{ top: g.top, height: g.height, left: `calc(${(o._col || 0) * wd}% + 2px)`, width: `calc(${wd}% - 4px)`, ["--evc" as any]: o._color || o.color } as CSSProperties}
                      onClick={(e) => { e.stopPropagation(); onOpen(o._tkey!); }}>
                      <span className="cal-tg-ev-row">
                        {otherOwner && g.height > 26 && <span className="cal-av" style={{ width: 15, height: 15, background: o._color, fontSize: 8 }}>{initials(o._owner!.name)}</span>}
                        <span className="cal-tg-ev-title">{o.title}</span>
                      </span>
                      {g.height > 30 && <span className="cal-tg-ev-time">{fmtTimeRange(o._start, o._end)}</span>}
                    </button>
                  );
                })}
                {showProposed && schedStart && schedEnd && (() => {
                  const sMin = schedStart.getHours() * 60 + schedStart.getMinutes();
                  const eMin = Math.max(sMin + 15, schedEnd.getHours() * 60 + schedEnd.getMinutes());
                  return <div className="cal-tg-proposed" style={{ top: (sMin / 60) * HOUR_PX, height: ((eMin - sMin) / 60) * HOUR_PX }}><span>New event</span></div>;
                })()}
                {isToday && <div className="cal-tg-now" style={{ top: (nowMins / 60) * HOUR_PX }}><span className="cal-tg-now-dot" /></div>}
              </TimeCol>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* one day column — click/dblclick picks a 15-min slot (respecting app zoom) */
function TimeCol({ colDay, onSlot, disabled, children }: { colDay: Date; onSlot: (d: Date, mins: number) => void; disabled: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pick = (clientY: number) => {
    const el = ref.current; if (!el) return;
    const rect = el.getBoundingClientRect();
    const appEl = document.querySelector(".app");
    const z = appEl ? parseFloat(getComputedStyle(appEl).zoom as string) || 1 : 1;
    const y = (clientY - rect.top) / z;
    const mins = Math.max(0, Math.min(1410, Math.round((y / HOUR_PX) * 60 / 15) * 15));
    onSlot(colDay, mins);
  };
  return (
    <div ref={ref} className="cal-tg-col"
      onDoubleClick={(e) => { if (!disabled) pick(e.clientY); }}
      onClick={(e) => { /* single click only creates while scheduling; handled by dblclick otherwise */ if ((e.target as HTMLElement).closest(".cal-tg-ev")) return; pick(e.clientY); }}>
      {children}
    </div>
  );
}

/* ============================================================================
   OVERLAYS: EventCard / DayPopover / MeetingRoom / RoomsModal (portal to body)
   ============================================================================ */
function BodyPortal({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const [z, setZ] = useState(1);
  useEffect(() => {
    setMounted(true);
    const appEl = document.querySelector(".app");
    if (appEl) setZ(parseFloat(getComputedStyle(appEl).zoom as string) || 1);
  }, []);
  if (!mounted) return null;
  /* id="popoverHost" carries the calendar alias layer (--canvas / --ink / --parchment
     …) — those vars are scoped to `.app, #popoverHost` in views.css. Portaling to
     <body> escapes `.app`, so WITHOUT this id every overlay surface resolves
     background:var(--canvas) to nothing and renders transparent. We deliberately use
     the id (not class="app") because `.app` also sets zoom:var(--zoom) and we already
     apply the app's computed zoom inline here — class="app" would double it. Base
     tokens (--scrim / --z-modal / --shadow-modal / --hairline) live on :root, so they
     resolve on <body> already. */
  return createPortal(<div id="popoverHost" style={{ zoom: z }}>{children}</div>, document.body);
}

const BADGE: Record<string, { d: string; bg: string }> = {
  accepted: { d: "M4 8.5l2.5 2.5L12 5", bg: "var(--success)" },
  declined: { d: "M5 5l6 6M11 5l-6 6", bg: "var(--danger)" },
  maybe: { d: "M6 6a2 2 0 1 1 2.6 1.9c-.6.2-.6.6-.6 1.1M8 12h.01", bg: "var(--warn)" },
};

function EventCard({ occ, people, onClose, onEdit, onDelete, onJoin, onRsvp, onAcceptProposal, onPropose }: {
  occ: Occurrence; people: CalPerson[];
  onClose: () => void; onEdit: () => void; onDelete: () => void; onJoin: () => void;
  onRsvp: (s: RsvpStatus) => void; onAcceptProposal: (pid: string) => void; onPropose: () => void;
}) {
  const me = "me";
  const s = occ._start || parseDT(occ.start)!; const e = occ._end || parseDT(occ.end) || s;
  const org = String(occ.organizer?.id || "");
  const hasMG = Array.isArray(occ.guests) && occ.guests.some((g) => g.user_id);
  const amOrg = org === me || (!org && !hasMG);
  const amGuest = Array.isArray(occ.guests) && occ.guests.some((g) => String(g.user_id) === me);
  const rsvps = occ.rsvps || {};
  const raw = rsvps[me];
  const myStatus: RsvpStatus = amOrg ? "accepted" : raw === "accepted" || raw === "declined" || raw === "maybe" ? raw : "pending";
  const dateLabel = s ? `${WEEKDAYS_FULL[s.getDay()]}, ${MONTHS[s.getMonth()]} ${s.getDate()}` : "";
  const timeLabel = occ.all_day ? "All day" : s && e ? `${fmtTime(s)} – ${fmtTime(e)}` : "";
  const ended = occ.meeting_state === "ended";
  const canJoin = occ.is_meeting && !ended && (amOrg || myStatus === "accepted" || myStatus === "maybe");
  const mustRespond = occ.is_meeting && amGuest && !amOrg && myStatus === "pending";
  const pendingProps = (occ.proposals || []).filter((p) => p && p.status === "pending");
  const canPropose = occ.is_meeting && amGuest && !amOrg && !occ.all_day && (!occ.recurrence || occ.recurrence === "none");

  const byId = new Map(people.map((m) => [m.id, m]));
  const seen = new Set<string>(); const att: { id: string; name?: string; email?: string; role: string }[] = [];
  if (org) { att.push({ id: org, name: occ.organizer?.name || occ.organizer?.email, email: occ.organizer?.email, role: "organizer" }); seen.add(org); }
  (occ.guests || []).forEach((g) => { const uid = String(g.user_id || ""); if (!uid || seen.has(uid)) return; seen.add(uid); att.push({ id: uid, name: g.name || byId.get(uid)?.name || g.email, email: g.email, role: g.role === "required" ? "required" : "guest" }); });
  const statusOf = (a: { id: string; role: string }) => (a.role === "organizer" ? "accepted" : rsvps[a.id] || "pending");
  const counts: Record<string, number> = {}; att.forEach((a) => { const st = statusOf(a); counts[st] = (counts[st] || 0) + 1; });
  const fmtProp = (p: { start: string; end: string }) => { const ps = parseDT(p.start)!; const pe = parseDT(p.end); return `${WEEKDAYS[ps.getDay()]}, ${MONTHS_SHORT[ps.getMonth()]} ${ps.getDate()} · ${fmtTime(ps)}${pe ? ` – ${fmtTime(pe)}` : ""}`; };

  return (
    <BodyPortal>
      <div className="cal-evpop-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="cal-evpop" role="dialog">
          <div className="cal-evpop-top">
            {amOrg ? (
              <div className="cal-evpop-acts">
                <button type="button" className="cal-iconbtn" aria-label="Edit" onClick={onEdit}><svg viewBox="0 0 20 20" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"><path d="M13 4l3 3M4 16l1-3 8-8 2 2-8 8-3 1Z" /></svg></button>
                <button type="button" className="cal-iconbtn" aria-label="Delete" onClick={onDelete}><svg viewBox="0 0 20 20" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 6h11M8 6V4.6h4V6M6 6l.7 9h6.6L15 6" /></svg></button>
              </div>
            ) : (
              <span className="cal-evpop-kind">{amGuest ? "Invitation" : "Event"}</span>
            )}
            <button type="button" className="cal-iconbtn" aria-label="Close" onClick={onClose}><svg viewBox="0 0 20 20" width={17} height={17} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg></button>
          </div>
          <div className="cal-evpop-body">
            <div className="cal-evpop-title"><span className="cal-dot" style={{ background: occ.color }} /><h3>{occ.title || "(no title)"}</h3></div>
            <div className="cal-evpop-time">{dateLabel}<br />{timeLabel}</div>

            {canJoin && <button type="button" className="cal-meet-join" onClick={onJoin}><JoinIcon />{occ.meeting_state === "live" ? "Join now" : "Join meeting"}</button>}
            {mustRespond && <div className="cal-evpop-hint">Respond <b>Yes</b> below to get the join link when it&apos;s time.</div>}

            {amOrg && pendingProps.length > 0 && (
              <div className="cal-prop-block">
                <div className="cal-prop-hd">Proposed times</div>
                <div className="cal-prop-tip">Open one in the calendar to see it against everyone&apos;s schedule — then accept or decline there.</div>
                {pendingProps.map((p) => (
                  <div key={p.id} className="cal-prop-card">
                    <div className="cal-prop-info"><span className="cal-prop-by">{p.by_name || "A guest"} proposed</span><span className="cal-prop-when">{fmtProp(p)}</span></div>
                    <button type="button" className="cal-prop-view" onClick={() => onAcceptProposal(p.id)}><svg viewBox="0 0 20 20" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="4.5" width="13" height="12" rx="2" /><path d="M3.5 8h13M7 2.5v3M13 2.5v3" /></svg>Accept</button>
                  </div>
                ))}
              </div>
            )}

            {amGuest && !amOrg && (
              <div className="cal-rsvp">
                <span className="cal-rsvp-q">Going?</span>
                <div className="cal-rsvp-btns">
                  {([["accepted", "Yes"], ["declined", "No"], ["maybe", "Maybe"]] as [RsvpStatus, string][]).map(([v, l]) => (
                    <button key={v} type="button" className={`cal-rsvp-btn${myStatus === v ? ` on ${v}` : ""}`} onClick={() => onRsvp(v)}>{l}</button>
                  ))}
                </div>
              </div>
            )}

            {canPropose && (
              <div className="cal-prop-block">
                <button type="button" className="cal-prop-open" onClick={onPropose}><svg viewBox="0 0 20 20" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="4.5" width="13" height="12" rx="2" /><path d="M3.5 8h13M7 2.5v3M13 2.5v3M10 10.5v3M8.5 12h3" /></svg>Propose a new time</button>
              </div>
            )}

            {occ.location && <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Location</span><span>{occ.location}</span></div>}

            {att.length > 0 && (
              <div className="cal-guests-block">
                <div className="cal-guests-sum">{att.length} guest{att.length > 1 ? "s" : ""}{(counts.accepted || counts.declined || counts.maybe) ? ` · ${counts.accepted || 0} yes${counts.declined ? ` · ${counts.declined} no` : ""}${counts.maybe ? ` · ${counts.maybe} maybe` : ""}` : ""}</div>
                {att.map((a) => {
                  const b = BADGE[statusOf(a)]; const mm = byId.get(a.id);
                  return (
                    <div key={a.id} className="cal-guest-line">
                      <span className="cal-guest-av-wrap">
                        <span className="cal-av" style={{ width: 24, height: 24, background: mm?.color || "#888", fontSize: 10 }}>{initials(a.name || a.id)}</span>
                        {b && <span className="cal-guest-badge" style={{ background: b.bg }}><svg viewBox="0 0 16 16" width={9} height={9} fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d={b.d} /></svg></span>}
                      </span>
                      <span className="cal-guest-info"><span className="cal-guest-nm">{(a.name || a.email)}{a.id === me ? " (you)" : ""}</span><span className="cal-guest-rl">{a.role === "organizer" ? "Organizer" : a.role === "required" ? "Required" : "Optional"}</span></span>
                    </div>
                  );
                })}
              </div>
            )}

            {occ.description && <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Notes</span><span style={{ whiteSpace: "pre-wrap" }}>{occ.description}</span></div>}
            {occ.notifications && occ.notifications.length > 0 && <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Reminder</span><span>{occ.notifications.map((n) => `${n.minutes} min before`).join(" · ")}</span></div>}
            {occ.organizer?.name && <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Calendar</span><span>{occ.organizer.name}</span></div>}
          </div>
        </div>
      </div>
    </BodyPortal>
  );
}

function DayPopover({ date, items, onClose, onPick }: { date: Date; items: Occurrence[]; onClose: () => void; onPick: (o: Occurrence) => void }) {
  return (
    <BodyPortal>
      <div className="cal-daypop-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="cal-daypop" role="dialog">
          <div className="cal-daypop-hd">
            <div><div className="cal-daypop-dow">{WEEKDAYS_FULL[date.getDay()]}</div><div className="cal-daypop-num">{MONTHS_SHORT[date.getMonth()]} {date.getDate()}</div></div>
            <button type="button" className="cal-iconbtn" aria-label="Close" onClick={onClose}><svg viewBox="0 0 20 20" width={17} height={17} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg></button>
          </div>
          <div className="cal-daypop-list">
            {items.map((o) => (
              <button key={o._tkey} type="button" className="cal-daypop-row" onClick={() => onPick(o)}>
                <span className="cal-daypop-dot" style={{ background: o._color }} />
                <span className="cal-daypop-time">{o.allDay ? "all-day" : fmtTime(o._start)}</span>
                <span className="cal-daypop-ttl">{o.title || "(no title)"}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </BodyPortal>
  );
}

/* meeting room overlay (mic / cam / share / record / chat / leave) */
function MeetingRoomOverlay({ occ, onClose }: { occ: CalEvent; onClose: (msg: string) => void }) {
  const tiles = useMemo(() => {
    const t = [{ name: "You", self: true }, ...(occ.guests || []).map((g) => ({ name: g.name || g.email, self: false }))];
    if (t.length < 2) t.push({ name: "Priya Kapoor", self: false });
    return t;
  }, [occ]);
  const [micOn, setMic] = useState(true);
  const [camOn, setCam] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [chatOpen, setChat] = useState(false);
  const [handUp, setHand] = useState(false);
  const [rec, setRec] = useState(false);

  return (
    <BodyPortal>
      <div className="mtg-overlay" role="dialog">
        <div className="mtg-window">
          <header className="mtg-head">
            <span className="mtg-title">{occ.title || "Meeting"}</span>
            {rec && <span className="mtg-recpill"><span className="mtg-recdot" /> Recording</span>}
            <span className="mtg-count">{tiles.length} in call</span>
            <button className="mtg-x" aria-label="Leave" onClick={() => onClose("Left the meeting")}>✕</button>
          </header>
          <div className="mtg-body">
            <div className="mtg-stage">
              <div className={`mtg-grid n${Math.min(tiles.length, 9)}`}>
                {tiles.map((t, i) => (
                  <div key={i} className={`mtg-tile${i === 1 ? " speaking" : ""}`}>
                    <div className="mtg-tile-avatar">{(t.name[0] || "?").toUpperCase()}</div>
                    <div className="mtg-tile-bar"><span className="mtg-tile-name">{t.name}{t.self ? " (you)" : ""}</span></div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <footer className="mtg-bar">
            <button className={`mtg-ctrl${micOn ? "" : " off"}`} title={micOn ? "Mute" : "Unmute"} onClick={() => setMic(!micOn)}>{micOn ? "🎤" : "🚫"}</button>
            <button className={`mtg-ctrl${camOn ? "" : " off"}`} title={camOn ? "Camera off" : "Camera on"} onClick={() => setCam(!camOn)}>{camOn ? "📷" : "📵"}</button>
            <button className={`mtg-ctrl${sharing ? " on" : ""}`} title="Share screen" onClick={() => setSharing(!sharing)}>🖥</button>
            <span className="mtg-bar-div" />
            <button className="mtg-ctrl" title="Reactions" onClick={() => onClose("👍 reaction sent")}>😀</button>
            <button className={`mtg-ctrl${handUp ? " on" : ""}`} title="Raise hand" onClick={() => setHand(!handUp)}>✋</button>
            <button className={`mtg-ctrl${rec ? " on" : ""}`} title="Record transcript" onClick={() => setRec(!rec)}>⏺</button>
            <button className={`mtg-ctrl${chatOpen ? " on" : ""}`} title="Chat" onClick={() => setChat(!chatOpen)}>💬</button>
            <span className="mtg-bar-sp" />
            <button className="mtg-end" title="End for everyone" onClick={() => onClose("Meeting ended for everyone")}>End for all</button>
            <button className="mtg-leave" onClick={() => onClose("Left the meeting")}>Leave</button>
          </footer>
        </div>
      </div>
    </BodyPortal>
  );
}

/* meeting-room booking — a simple bookable-resource picker (feasible slice) */
function RoomsModal({ rooms, onClose, onBook }: { rooms: MeetingRoom[]; onClose: () => void; onBook: (r: MeetingRoom) => void }) {
  return (
    <BodyPortal>
      <div className="cal-daypop-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="cal-daypop" role="dialog" style={{ width: 360 }}>
          <div className="cal-daypop-hd">
            <div><div className="cal-daypop-dow">Book a room</div><div className="cal-daypop-num">Meeting rooms</div></div>
            <button type="button" className="cal-iconbtn" aria-label="Close" onClick={onClose}><svg viewBox="0 0 20 20" width={17} height={17} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg></button>
          </div>
          <div className="cal-daypop-list">
            {rooms.map((r) => (
              <button key={r.id} type="button" className="cal-daypop-row" onClick={() => onBook(r)}>
                <span className="cal-daypop-dot" style={{ background: "var(--success)" }} />
                <span className="cal-daypop-ttl">{r.name} · {r.floor} · {r.capacity} seats</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </BodyPortal>
  );
}
