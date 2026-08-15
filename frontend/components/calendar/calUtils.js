// Shared calendar date helpers + recurrence expansion. Pure functions, no React.

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const EVENT_COLORS = [
  { name: 'Sage', hex: '#4f7d5e' }, { name: 'Plum', hex: '#6f5388' },
  { name: 'Rose', hex: '#b06a64' }, { name: 'Ochre', hex: '#a9842f' }, { name: 'Clay', hex: '#b56a3d' },
  { name: 'Teal', hex: '#2f6f86' }, { name: 'Graphite', hex: '#5c5852' }, { name: 'Basil', hex: '#3f7349' },
  { name: 'Brick', hex: '#a8443a' },
];

export const PICKABLE_EVENT_COLORS = EVENT_COLORS;
export const DEFAULT_EVENT_COLOR = EVENT_COLORS[0].hex;   // Sage

// Does an event/occurrence belong to user `uid` — i.e. they organize it or are a guest? The single
// source of truth for "whose calendar is this" (the teams overlay + the availability timeline share it).
export const eventOwnedBy = (ev, uid) => !!uid && (
  String((ev.organizer || {}).id || '') === String(uid)
  || (Array.isArray(ev.guests) && ev.guests.some((g) => String((g || {}).user_id || '') === String(uid)))
);

export const pad2 = (n) => String(n).padStart(2, '0');
export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, d.getDate());
export const startOfWeek = (d) => addDays(startOfDay(d), -d.getDay());      // Sunday
export const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
export const sameDay = (a, b) => !!a && !!b
  && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

// 'YYYY-MM-DD' for a Date (local)
export const dateKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
// 'YYYY-MM-DDTHH:MM:SS' local (what we store for timed events — no timezone suffix)
export const localISO = (d) => `${dateKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:00`;

// parse a stored start/end ('YYYY-MM-DD' for all-day, or 'YYYY-MM-DDTHH:MM:SS') → Date (local)
export function parseDT(s) {
  if (!s) return null;
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) { const d = new Date(s); return isNaN(d) ? null : d; }
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
}

/* ── TIMEZONES ────────────────────────────────────────────────────────────────────────────────────
   THE BUG. `ev.start` is a naive wall-clock string with NO zone on it, and `parseDT` above builds a
   Date with the LOCAL constructor — so it reads "14:00" as 2pm in whatever zone the READER happens
   to be in. The organizer's 2pm New York meeting therefore rendered as 2pm in London, 2pm in Delhi,
   2pm everywhere, each a different actual moment. The server made the same string mean a third
   thing (it stamped UTC on it), so reminders fired at yet another time.

   THE FIX. Events now also carry `start_utc`/`end_utc` — a real instant, identical for everyone —
   and `tz`, the zone the event was authored in. `new Date(isoWithZ)` converts that instant into the
   VIEWER's own zone for free, which is exactly what every reader wants.

   TWO CASES DELIBERATELY KEEP THE OLD BEHAVIOUR:
     · ALL-DAY events, which are a floating DATE. A birthday is the 3rd everywhere; converting it to
       an instant would shift it a day for anyone far enough east or west — the same bug inverted.
     · LEGACY rows written before `start_utc` existed. Their true instant is genuinely unknowable
       (nobody recorded the author's zone), so the naive reading stays — it is the best available
       answer, and changing it would silently move every historical event. */
export const localTz = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
};

// A Date for the UTC instant, or null. Kept separate from parseDT because the two are opposites:
// this one is zone-CORRECT, parseDT is zone-BLIND.
const instant = (s) => {
  if (!s) return null;
  const d = new Date(String(s));
  return isNaN(d) ? null : d;
};

/** An event's START as a real Date in the VIEWER's timezone. */
export function eventStart(ev) {
  if (!ev) return null;
  if (!ev.all_day) { const d = instant(ev.start_utc); if (d) return d; }
  return parseDT(ev.start);
}

/** An event's END as a real Date in the VIEWER's timezone. */
export function eventEnd(ev) {
  if (!ev) return null;
  if (!ev.all_day) { const d = instant(ev.end_utc); if (d) return d; }
  return parseDT(ev.end);
}

/** Stamp a create/update payload with the UNAMBIGUOUS instant + the zone it was authored in.
 *
 *  Every write goes through here so no call site can forget — a payload that reaches the server with
 *  only a wall-clock time is precisely the bug this fixes, and it fails silently (the event looks
 *  right to its author and wrong to everyone else).
 *
 *  `p.start` is the local wall time this browser produced via `localISO`, so `parseDT` — which reads
 *  it back with the local constructor — round-trips to exactly the Date the user picked. Its
 *  `toISOString()` is therefore the true instant, with no timezone arithmetic needed on the client.
 *  All-day events send no instant at all: they are a floating date on purpose. */
export function withInstants(payload) {
  const p = { ...(payload || {}) };
  p.tz = p.tz || localTz();
  if (p.all_day) { p.start_utc = ''; p.end_utc = ''; return p; }
  const s = parseDT(p.start);
  const e = parseDT(p.end);
  if (s) p.start_utc = s.toISOString();
  if (e) p.end_utc = e.toISOString();
  return p;
}

/** Short zone label for a Date, e.g. "GMT+5:30" / "EDT" — used to say whose clock a time is on. */
export function tzLabel(d = new Date(), tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, timeZoneName: 'short' })
      .formatToParts(d);
    return (parts.find((p) => p.type === 'timeZoneName') || {}).value || '';
  } catch { return ''; }
}

/** The same instant on the ORGANIZER's clock — "2:00pm EDT" — so a guest in another zone can see
 *  both readings. Returns '' when there is nothing extra to say (no zone, or the same zone). */
export function organizerTimeLabel(ev) {
  const tz = ev && ev.tz;
  const d = eventStart(ev);
  if (!tz || !d || ev.all_day || tz === localTz()) return '';
  try {
    const t = new Intl.DateTimeFormat('en-US',
      { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d).toLowerCase().replace(/\s/g, '');
    return `${t} ${tzLabel(d, tz)}`.trim();
  } catch { return ''; }
}

export function fmtTime(d) {
  let h = d.getHours(); const mn = d.getMinutes();
  const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12;
  return mn ? `${h}:${pad2(mn)}${ap}` : `${h}${ap}`;
}
export const fmtTimeRange = (a, b) => `${fmtTime(a)} – ${fmtTime(b)}`;

export function fmtMonthYear(d) { return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; }

// a normalized in-UI occurrence of an event: { ...ev, _start:Date, _end:Date, allDay:bool, _key }
function step(d, recur) {
  // preserve the time-of-day on every step (addDays zeroes it → recurring events showed 12am)
  if (recur === 'daily') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, d.getHours(), d.getMinutes());
  if (recur === 'weekly') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7, d.getHours(), d.getMinutes());
  if (recur === 'monthly') return new Date(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes());
  if (recur === 'yearly') return new Date(d.getFullYear() + 1, d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, d.getHours(), d.getMinutes());
}

// Expand all events into concrete occurrences overlapping [rangeStart, rangeEnd] (Dates).
export function expandEvents(events, rangeStart, rangeEnd) {
  const out = [];
  for (const ev of events || []) {
    // The ONE place every grid view resolves an event's time, so reading the real instant here is
    // what makes month/week/day correct in the viewer's own zone. See eventStart/eventEnd.
    const s = eventStart(ev);
    if (!s) continue;
    const e = eventEnd(ev) || s;
    const allDay = !!ev.all_day;
    const durMs = Math.max(0, e - s);
    const push = (cs, ce, occKey) => out.push({ ...ev, _start: cs, _end: ce, allDay, _key: `${ev.id}|${occKey}` });

    if (!ev.recurrence || ev.recurrence === 'none') {
      // all-day end is inclusive in our store → treat as spanning through end-of-day
      const eEff = allDay ? addDays(startOfDay(e), 1) : e;
      if (eEff >= rangeStart && s <= rangeEnd) push(s, e, dateKey(s));
      continue;
    }
    // recurring — fast-forward for daily/weekly so a long-running series stays cheap
    let cur = new Date(s);
    if (ev.recurrence === 'daily' || ev.recurrence === 'weekly') {
      const stepMs = (ev.recurrence === 'daily' ? 1 : 7) * 86400000;
      const occEnd0 = s.getTime() + durMs + (allDay ? 86400000 : 0);
      if (occEnd0 < rangeStart.getTime()) {
        const skip = Math.floor((rangeStart.getTime() - occEnd0) / stepMs);
        if (skip > 0) cur = new Date(s.getTime() + skip * stepMs);
      }
    }
    let guard = 0;
    while (cur <= rangeEnd && guard < 800) {
      guard += 1;
      const ce = new Date(cur.getTime() + durMs);
      const ceEff = allDay ? addDays(startOfDay(ce), 1) : ce;
      if (ceEff >= rangeStart) push(new Date(cur), ce, dateKey(cur));
      cur = step(cur, ev.recurrence);
    }
  }
  return out;
}

/* ── WORKING HOURS ────────────────────────────────────────────────────────────────────────────────
   A schedule is {tz, days:{"0".."6": [[startMin,endMin], …]}} where the minutes are on the OWNER's
   clock (see auth/working_hours.py). The calendar renders in the VIEWER's zone, so painting one
   person's raw minutes into a shared grid would repeat exactly the bug `eventStart` above exists to
   fix — a 9am Delhi start is not 9am on a London screen. */

/** Minutes on `tz`'s clock → minutes on the VIEWER's clock, for THIS date.
 *  Resolved against the date rather than cached, because the offset between two zones changes when
 *  either one crosses a DST boundary — and they rarely cross on the same day. */
function shiftMin(mins, tz, onDate) {
  if (!tz || tz === localTz()) return mins;
  try {
    const probe = new Date(onDate.getFullYear(), onDate.getMonth(), onDate.getDate(), 12, 0, 0);
    const asUTC = new Date(probe.toLocaleString('en-US', { timeZone: 'UTC' }));
    const asZone = new Date(probe.toLocaleString('en-US', { timeZone: tz }));
    const offsetMin = Math.round((asUTC - asZone) / 60000) - probe.getTimezoneOffset();
    /* ⚠️ PLUS, not minus. `offsetMin` is (viewer offset − tz offset) in minutes, i.e. exactly how far
       AHEAD the viewer's clock reads at the same instant, so a time on `tz`'s clock becomes
       `mins + offsetMin` on the viewer's. Subtracting inverted it AND doubled the error, and the
       result is still a plausible-looking time of day, which is why it survived: measured from
       New York against independently-derived ground truth, 09:00 on the remote clock rendered as

           Asia/Kolkata        23:30 true   →  18:30
           Europe/London       04:00 true   →  14:00
           America/Los_Angeles 12:00 true   →  06:00
           Australia/Sydney    19:00 true   →  23:00
           UTC                 05:00 true   →  13:00

       Every zone wrong, none of them obviously so. This feeds the off-hours hatching in the teams
       Day view AND — the part that matters — `workingRanges` → `AvailabilityPanel`'s `offHourRanges`,
       which are merged into the busy set POSTED to the slot suggester. So the AI was ranking free
       slots against inverted working hours: proposing times inside a colleague's night and refusing
       times inside their working day. */
    return mins + offsetMin;
  } catch { return mins; }
}

/** The person's WORKING ranges for `date`, in viewer-local minutes, clamped to the day. */
export function workingRanges(schedule, date) {
  if (!schedule || !date) return [];
  const days = schedule.days || {};
  const raw = days[String(date.getDay())];
  if (!Array.isArray(raw) || !raw.length) return [];
  const tz = schedule.tz || '';
  const out = [];
  for (const r of raw) {
    if (!Array.isArray(r) || r.length !== 2) continue;
    // A shifted range can fall off either end of the day; clamp rather than spill into the
    // neighbouring column — this drives a background band, not a scheduling decision.
    const a = Math.max(0, Math.min(1440, shiftMin(Number(r[0]) || 0, tz, date)));
    const b = Math.max(0, Math.min(1440, shiftMin(Number(r[1]) || 0, tz, date)));
    if (b > a) out.push([a, b]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}

/** The COMPLEMENT — the non-working bands to hatch. A day with no ranges is hatched end to end,
 *  which is the honest rendering of "this person does not work that day". */
export function offHourRanges(schedule, date) {
  const work = workingRanges(schedule, date);
  if (!work.length) return [[0, 1440]];
  const out = [];
  let at = 0;
  for (const [a, b] of work) {
    if (a > at) out.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < 1440) out.push([at, 1440]);
  return out;
}
