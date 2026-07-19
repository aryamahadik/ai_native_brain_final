// Shared calendar date helpers + recurrence expansion. Pure functions, no React.

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const EVENT_COLORS = [
  { name: 'Steel', hex: '#3b6390' }, { name: 'Sage', hex: '#4f7d5e' }, { name: 'Plum', hex: '#6f5388' },
  { name: 'Rose', hex: '#b06a64' }, { name: 'Ochre', hex: '#a9842f' }, { name: 'Clay', hex: '#b56a3d' },
  { name: 'Teal', hex: '#2f6f86' }, { name: 'Graphite', hex: '#5c5852' }, { name: 'Basil', hex: '#3f7349' },
  { name: 'Brick', hex: '#a8443a' },
];

// Index 0 (Steel) is STRUCTURALLY reserved as the "You" lane — CalendarPage slices it off to build
// the attendee palette so no guest ever wears your color. It must therefore stay in EVENT_COLORS
// (legacy events store its hex, and the create-menu resolves by name), but it is never offered as a
// pickable event color. These two constants are the single expression of that rule — use them for
// the picker grid, the new-event seed and any color default, so it stops being restated per call site.
export const PICKABLE_EVENT_COLORS = EVENT_COLORS.filter((c) => c.name !== 'Steel');
export const DEFAULT_EVENT_COLOR = PICKABLE_EVENT_COLORS[0].hex;   // Sage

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
    const s = parseDT(ev.start);
    if (!s) continue;
    const e = parseDT(ev.end) || s;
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
