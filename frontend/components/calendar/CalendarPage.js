'use client';

/*
  Calendar — a premium Google-Calendar-style section on OUR theme. A 3-column shell: a LEFT PANEL
  (Create · mini-month · "Meet with" people picker · inline scheduler), the MAIN GRID (Month / Week /
  Day, with a teams overlay — added members' calendars rendered in their colors, and a per-person Day
  column mode), and a RIGHT DETAILS pane for an opened event. No modal popup. Scheduling reuses the
  AvailabilityPanel + AI suggested times. Per-workspace backend (lib/calendarApi). Recurring events are
  expanded client-side. `cal-*` classes, design-system tokens, dark + light.
*/

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import './calendar.css';
import CalendarSidebar from './CalendarSidebar';
import CalendarBell from './CalendarBell';
import EventPopover from './EventPopover';
import Avatar from '@/lib/avatars';
import { Icon, IconButton, Skeleton, useAtmos } from '@/components/atmos-ui';
import { listEvents, createEvent, updateEvent, deleteEvent } from '@/lib/calendarApi';
import { listWorkspaceMembers, rsvpMeeting, proposeTime, acceptProposal, declineProposal, openMeeting } from '@/lib/meetingsApi';
import { listInitiatives, onInitiativesChanged } from '@/lib/initiativesApi';
import { toast } from '@/lib/notify';
import {
  WEEKDAYS, WEEKDAYS_FULL, MONTHS, MONTHS_SHORT, EVENT_COLORS, DEFAULT_EVENT_COLOR,
  startOfDay, addDays, addMonths, startOfWeek, startOfMonth, sameDay,
  dateKey, localISO, fmtTime, fmtTimeRange, fmtMonthYear, expandEvents, parseDT, eventOwnedBy,
  withInstants, eventStart, eventEnd, organizerTimeLabel, offHourRanges,
} from './calUtils';

const HOUR_PX = 48;

/* The start time a brand-new event opens at.
   TODAY  → the next 15-minute boundary from now (so the box is always on/after the now-line, never
            behind it), nudged to the next boundary when we are already inside one.
   ANY OTHER DAY → 09:00, the conventional start of the working day.
   Deliberately NOT clamped to working hours on today: a 7pm meeting is a real thing to schedule,
   and silently jumping the user to tomorrow morning would be worse than offering 7:15pm. */
const NEW_EVENT_SNAP_MIN = 15;
function defaultStart(day, now) {
  const isToday = startOfDay(day).getTime() === startOfDay(now).getTime();
  if (!isToday) return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0);
  const s = new Date(now);
  s.setSeconds(0, 0);
  s.setMinutes(Math.ceil((s.getMinutes() + 1) / NEW_EVENT_SNAP_MIN) * NEW_EVENT_SNAP_MIN);
  // rounding past midnight rolls the date — keep it on today, at the last usable slot
  if (s.getDate() !== now.getDate()) return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 0);
  return s;
}

const MAX_OVERLAY = 8;   // max teammates you can overlay at once (readability ceiling for the grid)
const VIEWS = [{ id: 'month', label: 'Month' }, { id: 'week', label: 'Week' }, { id: 'day', label: 'Day' }];

// greedy interval-graph laning for overlapping timed events
function layoutDay(items) {
  const evs = items.slice().sort((a, b) => a._start - b._start || b._end - a._end);
  const out = []; let cluster = []; let clusterEnd = 0;
  const flush = () => {
    const cols = [];
    for (const e of cluster) {
      let placed = false;
      for (let c = 0; c < cols.length; c += 1) { if (cols[c] <= e._start) { e._col = c; cols[c] = e._end; placed = true; break; } }
      if (!placed) { e._col = cols.length; cols.push(e._end); }
    }
    const n = cols.length;
    for (const e of cluster) { e._cols = n; out.push(e); }
    cluster = []; clusterEnd = 0;
  };
  for (const e of evs) {
    if (cluster.length && e._start >= clusterEnd) flush();
    cluster.push(e); clusterEnd = Math.max(clusterEnd, e._end);
  }
  flush();
  return out;
}

const guestsToPeople = (guests, members, meId) => {
  const seen = new Set();
  const meStr = meId != null ? String(meId) : null;
  return (guests || []).filter((g) => g.user_id && String(g.user_id) !== meStr    // never load yourself as a guest lane
      && !seen.has(String(g.user_id)) && seen.add(String(g.user_id)))
    .map((g, i) => {
      const m = (members || []).find((mm) => String(mm.id) === String(g.user_id));
      return {
        id: String(g.user_id), name: g.name || (m && m.name) || g.email, email: g.email || (m && m.email) || '',
        avatar: m && m.avatar, role: g.role || 'guest', visible: true, color: EVENT_COLORS[(i + 1) % EVENT_COLORS.length].hex,
      };
    });
};

const meOwnerOf = (me) => (me
  ? { id: String(me.id), name: 'You', avatar: me.avatar, email: me.email, isMe: true }
  : { id: '__me', name: 'You', isMe: true });

// RSVP state for an event from a GIVEN user's perspective: 'organizer' (they own it) · 'accepted'/
// 'declined'/'maybe' (they responded) · 'pending' (invited, not responded). Drives the per-viewer color
// (declined = greyed/struck) — used for MY column AND each person's column in the teams day-view.
function rsvpStateFor(o, userId) {
  if (!userId) return 'organizer';
  const uid = String(userId);
  const org = String((o.organizer || {}).id || '');
  if (org === uid) return 'organizer';
  const amGuest = Array.isArray(o.guests) && o.guests.some((g) => String((g || {}).user_id || '') === uid);
  if (amGuest) {
    const s = (o.rsvps || {})[uid];     // an invited guest → their response (or pending)
    return (s === 'accepted' || s === 'declined' || s === 'maybe') ? s : 'pending';
  }
  // not a guest: owned only when the event is TRULY unowned (no org AND no member guests) — mirrors
  // EventPopover's amOrg (!org && !hasMemberGuests) so the block color never disagrees with the card.
  const hasMemberGuests = Array.isArray(o.guests) && o.guests.some((g) => g && g.user_id);
  return (!org && hasMemberGuests) ? 'pending' : 'organizer';
}
function myRsvpState(o, me) { return me ? rsvpStateFor(o, me.id) : 'organizer'; }

// Tag occurrences with their OWNER for the teams overlay (week + month): YOUR events keep their own
// per-event colors; each visible person's events that aren't already yours show in THAT person's color
// (one block per event → no duplicate clutter, scales to many people). `_owner` carries avatar+name so
// every block can show whose calendar it is. `_rsvp` carries your response state for the per-viewer color.
function tagOwners(mineOcc, allOcc, people, me, members) {
  const meOwner = meOwnerOf(me);
  const byId = new Map((members || []).map((m) => [String(m.id), m]));
  // when COMPARING (you've added someone), ALL your events collapse to YOUR color so the calendar reads
  // by PERSON (you vs them) — exactly like the Day teams-columns. Browsing solo, they keep their own
  // per-event colors (out-of-office red, focus purple, …).
  const comparing = (people || []).length > 0;
  const meColor = EVENT_COLORS[0].hex;
  // dedup on the OCCURRENCE itself (not a meId check, which fails while members are still loading and
  // would render a person's event twice — once as You, once in their color)
  const meId = me ? String(me.id) : '';
  const mineKeys = new Set(mineOcc.map((o) => o._key));
  const out = mineOcc.map((o) => {
    // if I'm an invited GUEST (someone else organizes it), carry the ORGANIZER so the block can show
    // their avatar — "whose meeting is this" — in the organizer's (the event's) color.
    const org = o.organizer || {};
    const amGuest = Array.isArray(o.guests) && o.guests.some((g) => String(g.user_id) === meId);
    const inviter = (amGuest && org.id && String(org.id) !== meId)
      ? { id: String(org.id), name: org.name || (byId.get(String(org.id)) || {}).name || org.email, email: org.email || (byId.get(String(org.id)) || {}).email, avatar: (byId.get(String(org.id)) || {}).avatar }
      : null;
    const rsvp = myRsvpState(o, me);
    // _mine = I ORGANIZE this (or it's my personal event) → only these are draggable/reschedulable. An event
    // I'm only a GUEST of shows in my calendar but I can't move it (the organizer owns the time).
    return { ...o, _owner: meOwner, _color: comparing ? meColor : o.color, _rsvp: rsvp, _mine: rsvp === 'organizer', _inviter: inviter, _tkey: `${o._key}__me` };
  });
  (people || []).forEach((p) => {
    allOcc.forEach((o) => {
      if (eventOwnedBy(o, p.id) && !mineKeys.has(o._key)) {
        // color a person's overlay event by THEIR response (declined/pending fade) — same as the teams
        // day-column, so the same event looks identical in week/month overlay and the day view.
        out.push({ ...o, _owner: p, _color: p.color, _rsvp: rsvpStateFor(o, p.id), _tkey: `${o._key}__${p.id}` });
      }
    });
  });
  return out;
}

export default function CalendarPage({ openEventId, onConsumeOpen, onOpenChange } = {}) {
  const [view, setView] = useState('day');
  const [cursor, setCursor] = useState(() => new Date());
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState([]);
  /* WORKING HOURS, by person. Built from the roster rather than threaded through `addPerson` /
     `guestsToPeople` — those are two easy places to forget, and a lane whose schedule silently went
     missing would render as "works around the clock", which is the wrong default in both directions. */
  const scheduleById = useMemo(
    () => new Map((members || []).map((m) => [String(m.id), m.working_hours || null])), [members]);
  const [initiativeOpts, setInitiativeOpts] = useState([]);
  const [overlayPeople, setOverlayPeople] = useState([]);   // others' calendars overlaid on the grid
  const [scheduling, setScheduling] = useState(null);       // draft being created/edited (left panel)
  const [schedStart, setSchedStart] = useState(null);
  const [schedEnd, setSchedEnd] = useState(null);
  // live title of the event being composed — the grid's proposed block mirrors it ("No title" when blank)
  const [schedTitle, setSchedTitle] = useState('');
  const [dayPop, setDayPop] = useState(null);               // month "+N more" day popover {date, items}
  const [popover, setPopover] = useState(null);             // the Google-style event CARD (click an event)
  // Report the open event UP so the shell keeps /calendar/:id in the URL (inbound is the openEventId prop).
  useEffect(() => { onOpenChange?.(popover?.id || null); }, [popover, onOpenChange]);
  const [proposalReview, setProposalReview] = useState(null); // {eid,list,idx} — organizer reviewing proposed times on the grid
  const [proposeReview, setProposeReview] = useState(null);   // {eid,start,end} — an ATTENDEE composing a proposal on the grid
  const [pendingOpenId, setPendingOpenId] = useState(null); // event to open after an Inbox "View" redirect
  const [schedSeq, setSchedSeq] = useState(0);              // bumped on every open → remounts the form fresh
  const [saving, setSaving] = useState(false);
  const gridRef = useRef(null);
  const overlaySnapshot = useRef(null);   // browse-time "Meet with" overlay, restored when scheduling ends
  const [nowTick, setNowTick] = useState(Date.now());

  const me = useMemo(() => members.find((m) => m.is_me) || null, [members]);

  const load = useCallback(async () => {
    setLoading(true);
    try { setEvents(await listEvents()); } catch (e) { toast(e.message || 'Could not load events', { type: 'error' }); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let live = true;
    listWorkspaceMembers().then((m) => { if (live) setMembers(m || []); }).catch(() => {});
    // `label` stays the CLEAN name — it is persisted as `initiative_name` on the saved event, so
    // prefixing the code there would corrupt every stored reference. The code rides alongside in
    // `code` and the pickers render it BEFORE the name themselves.
    // Refetched on create/delete too — mount-only left the meeting picker offering initiatives
    // that no longer exist (same defect as the live-chat picker).
    const loadInits = () => listInitiatives().then((r) => { if (live) setInitiativeOpts((r.items || []).map((it) => ({ value: it.id, label: it.name || 'Initiative', code: it.human_id || '', owner: it.owner || null, assignee: it.assignee || null }))); }).catch(() => {});
    loadInits();
    const offInits = onInitiativesChanged(loadInits);
    return () => { live = false; offInits(); };
  }, []);
  useEffect(() => { const t = setInterval(() => setNowTick(Date.now()), 60000); return () => clearInterval(t); }, []);
  // keep the calendar fresh so an attendee's RSVP shows up on the organizer's side (and vice-versa)
  // without a manual reload — refetch when the tab regains focus + a gentle 60s poll.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState !== 'hidden') load(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const t = setInterval(refresh, 60000);
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); clearInterval(t); };
  }, [load]);
  // keep the OPEN event card live: when events refresh (load/poll/focus), re-derive the popover from the
  // fresh event by id, so a newly-arrived proposal (organizer) or a reschedule/RSVP shows without reopening.
  useEffect(() => {
    setPopover((p) => {
      if (!p || !p.id) return p;
      const fresh = events.find((e) => e.id === p.id);
      if (!fresh) return p;                                  // event vanished elsewhere → leave the card as-is
      const recurring = fresh.recurrence && fresh.recurrence !== 'none';
      return {
        ...p,
        proposals: fresh.proposals, rsvps: fresh.rsvps, guests: fresh.guests, organizer: fresh.organizer,
        meeting_state: fresh.meeting_state, is_meeting: fresh.is_meeting, title: fresh.title, color: fresh.color,
        location: fresh.location, description: fresh.description, notifications: fresh.notifications, all_day: fresh.all_day,
        // refresh the time for a single event; keep the clicked occurrence's time for a recurring series
        ...(recurring ? {} : { start: fresh.start, end: fresh.end, _start: parseDT(fresh.start), _end: parseDT(fresh.end) }),
      };
    });
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps
  // keep an OPEN proposal review live: re-derive its pending list from fresh events so accept/decline never
  // act on a stale id and a proposal resolved elsewhere drops out (an emptied list closes the review below).
  useEffect(() => {
    setProposalReview((r) => {
      if (!r) return r;
      const fresh = events.find((e) => e.id === r.eid);
      const list = ((fresh && fresh.proposals) || []).filter((p) => p && p.status === 'pending');
      const idx = Math.min(r.idx, Math.max(0, list.length - 1));
      const same = list.length === r.list.length && idx === r.idx && list.every((p, i) => r.list[i] && p.id === r.list[i].id);
      return same ? r : { ...r, list, idx };
    });
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps
  // when no pending proposals remain (resolved here or on another device), exit the review + restore overlay
  useEffect(() => { if (proposalReview && proposalReview.list.length === 0) closeProposalReview(); }, [proposalReview]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if ((view === 'week' || view === 'day') && gridRef.current) gridRef.current.scrollTop = 7.5 * HOUR_PX; }, [view]);
  // an Inbox "View" on a calendar invite asks us to open that event. The target id arrives either via the
  // window event (when the calendar is already mounted, e.g. the bell) or the openEventId prop (when the
  // Inbox redirect mounts the calendar AFTER the event fired).
  useEffect(() => {
    const h = (e) => setPendingOpenId((e && e.detail && e.detail.eid) || null);
    window.addEventListener('atmos-open-calendar-event', h);
    return () => window.removeEventListener('atmos-open-calendar-event', h);
  }, []);
  useEffect(() => { if (openEventId) setPendingOpenId(openEventId); }, [openEventId]);

  const today = new Date();

  const range = useMemo(() => {
    if (view === 'month') { const gs = startOfWeek(startOfMonth(cursor)); return { start: gs, end: addDays(gs, 42) }; }
    if (view === 'week') { const ws = startOfWeek(cursor); return { start: ws, end: addDays(ws, 7) }; }
    const ds = startOfDay(cursor); return { start: ds, end: addDays(ds, 1) };
  }, [view, cursor]);

  // base grid = MY events (owned by me) + unowned/legacy; overlay people add theirs on top.
  const myEvents = useMemo(() => events.filter((e) => !me || eventOwnedBy(e, me.id) || !(e.organizer && e.organizer.id)), [events, me]);
  const occurrences = useMemo(() => expandEvents(myEvents, range.start, range.end), [myEvents, range]);
  const allOccurrences = useMemo(() => expandEvents(events, range.start, range.end), [events, range]);
  const visiblePeople = useMemo(() => overlayPeople.filter((p) => p.visible !== false), [overlayPeople]);
  const requiredIds = useMemo(() => new Set(overlayPeople.filter((p) => p.role === 'required').map((p) => String(p.id))), [overlayPeople]);
  // your events (own colors) + every visible person's events (their color + avatar) — Month & Week overlay
  const taggedOcc = useMemo(() => tagOwners(occurrences, allOccurrences, visiblePeople, me, members), [occurrences, allOccurrences, visiblePeople, me, members]);
  // the proposed-time band (blinks across all attendee columns so conflicts are visible) — either the
  // organizer REVIEWING a proposal, or an attendee COMPOSING one (compose = your own, accent-colored).
  const propBand = useMemo(() => {
    if (proposeReview) return { start: proposeReview.start, end: proposeReview.end, compose: true };
    if (!proposalReview) return null;
    const cur = proposalReview.list[proposalReview.idx];
    return cur ? { start: parseDT(cur.start), end: parseDT(cur.end), by: cur.by_name } : null;
  }, [proposalReview, proposeReview]);

  const goToday = () => { if (proposalReview) closeProposalReview(); if (proposeReview) closeProposeReview(); setCursor(new Date()); };
  const nav = (n) => { if (proposalReview) closeProposalReview(); if (proposeReview) closeProposeReview(); setCursor((c) => (view === 'month' ? addMonths(c, n) : addDays(c, view === 'week' ? n * 7 : n))); };

  const headerLabel = useMemo(() => {
    if (view === 'month') return fmtMonthYear(cursor);
    if (view === 'day') return `${WEEKDAYS_FULL[cursor.getDay()]}, ${MONTHS[cursor.getMonth()]} ${cursor.getDate()}, ${cursor.getFullYear()}`;
    const ws = startOfWeek(cursor); const we = addDays(ws, 6);
    if (ws.getMonth() === we.getMonth()) return `${MONTHS[ws.getMonth()]} ${ws.getDate()} – ${we.getDate()}, ${ws.getFullYear()}`;
    return `${MONTHS_SHORT[ws.getMonth()]} ${ws.getDate()} – ${MONTHS_SHORT[we.getMonth()]} ${we.getDate()}, ${we.getFullYear()}`;
  }, [view, cursor]);

  // ── scheduling (left panel, no modal) ──
  const openScheduler = (kind, startDate) => {
    // A new meeting with no clicked slot used to land at a hardcoded 9:00 AM. Open it at 5pm and the
    // drag box appeared hours BEFORE the current time — above "now" on the timeline, often scrolled
    // out of view, and proposing a slot that has already gone. Google Calendar and Outlook both open
    // at the next upcoming boundary when the target day is TODAY, and at the start of the working
    // day otherwise; that is what this does. Clicking a specific slot still wins over both.
    const base = startDate ? new Date(startDate)
      : defaultStart(view === 'month' ? today : cursor, today);
    const s = new Date(base);
    const e = new Date(s.getTime() + 3600000);
    // opening the scheduler EXITS any proposal review — restore the browse overlay from the held snapshot
    // (so the review's attendee overlay can't be captured as the browse baseline below).
    if (proposalReview || proposeReview) { setProposalReview(null); setProposeReview(null); setOverlayPeople(overlaySnapshot.current || []); }
    if (overlaySnapshot.current === null) overlaySnapshot.current = overlayPeople;   // snapshot the browse overlay (never clobber a held one)
    // Create-menu presets: a plain event, a video meeting, personal Focus time, or Out of office.
    const PRESETS = {
      event: {},
      meeting: { is_meeting: true },
      focus: { title: 'Focus time', color: '#6f5388', busy: true },
      ooo: { title: 'Out of office', color: '#a8443a', busy: true, all_day: true, out_of_office: true },
    };
    setScheduling({ __new: true, is_meeting: false, color: DEFAULT_EVENT_COLOR, recurrence: 'none', busy: true, all_day: false,
      notifications: [{ method: 'notification', minutes: 30 }], ...(PRESETS[kind] || {}) });
    setSchedStart(s); setSchedEnd(e); setSchedSeq((n) => n + 1);
    if (startDate) setCursor(startOfDay(startDate));
    if (view === 'month') setView('day');
  };
  // restore the BROWSE "Meet with" overlay you had before scheduling/editing/reviewing (the snapshot is set
  // whenever something temporarily replaces the overlay; null = nothing to restore, leave the overlay alone).
  const restoreOverlay = () => { if (overlaySnapshot.current !== null) { setOverlayPeople(overlaySnapshot.current); overlaySnapshot.current = null; } };
  // clicking an event opens the Google-style CARD popover (details · Going? · gated Join · Edit/Delete).
  const openDetail = (occ) => { setScheduling(null); setProposalReview(null); setProposeReview(null); restoreOverlay(); setPopover(occ); };
  // editing happens in the LEFT PANEL — only the organizer reaches this (via the card's Edit button).
  const openEdit = (occ) => {
    const s = occ._start || parseDT(occ.start) || new Date();
    const en = occ._end || parseDT(occ.end) || new Date(s.getTime() + 3600000);
    setPopover(null);
    if (overlaySnapshot.current === null) overlaySnapshot.current = overlayPeople;   // never clobber a held snapshot
    setScheduling(occ);
    setSchedStart(s); setSchedEnd(en); setSchedSeq((n) => n + 1);
    setOverlayPeople(guestsToPeople(occ.guests, members, me && me.id));
    setCursor(startOfDay(s));
  };
  // open the invite the Inbox asked for, once it's in the loaded events
  useEffect(() => {
    if (!pendingOpenId) return;
    if (proposeReview || proposalReview) return;   // hold the open until a compose/review ends (don't tear it down)
    const ev = events.find((x) => x.id === pendingOpenId);
    if (ev) { openDetail(ev); setPendingOpenId(null); if (onConsumeOpen) onConsumeOpen(); }
    else if (!loading) { setPendingOpenId(null); if (onConsumeOpen) onConsumeOpen(); }   // loaded but not found → give up
  }, [pendingOpenId, events, loading, proposeReview, proposalReview]); // eslint-disable-line react-hooks/exhaustive-deps
  // RSVP from the card (Going? Yes/No/Maybe) — optimistic recolor (block + open card) + reload.
  const handleRsvp = async (eid, status) => {
    if (!eid || !me) return;
    const patch = (o) => (o && o.id === eid ? { ...o, rsvps: { ...(o.rsvps || {}), [String(me.id)]: status } } : o);
    setPopover(patch);
    setEvents((evs) => evs.map((e) => (e.id === eid ? { ...e, rsvps: { ...(e.rsvps || {}), [String(me.id)]: status } } : e)));
    try { await rsvpMeeting(eid, status); await load(); }
    catch (e) { toast(e.message || 'Could not save your response', { type: 'error' }); load(); }
  };
  // delete an event from its card (organizer)
  const deleteFromPopover = async (occ) => {
    if (!occ || !occ.id) { setPopover(null); return; }
    setPopover(null);
    try { await deleteEvent(occ.id); await load(); toast('Event deleted', { type: 'success' }); }
    catch (e) { toast(e.message || 'Could not delete', { type: 'error' }); }
  };
  // ── review a proposed time ON THE CALENDAR: auto-overlay EVERY attendee's calendar, jump to the proposed
  // day, blink a band at the proposed slot (so conflicts are visible), then accept/decline from the banner ──
  // everyone ELSE in the meeting (organizer + all member guests, minus me) → overlay their calendars so the
  // viewer can see conflicts: the organizer reviewing a proposal, OR an attendee composing one. Distinct colors.
  const meetingPeopleOverlay = (occ) => {
    const meId = me ? String(me.id) : '';
    const out = []; const seen = new Set();
    const org = occ.organizer || {};
    if (org.id && String(org.id) !== meId) {
      seen.add(String(org.id));
      out.push({ id: String(org.id), name: org.name || org.email || 'Organizer', email: org.email || '',
                 avatar: (members.find((m) => String(m.id) === String(org.id)) || {}).avatar, role: 'organizer', visible: true });
    }
    guestsToPeople(occ.guests, members, meId).forEach((p) => { if (String(p.id) !== meId && !seen.has(String(p.id))) { seen.add(String(p.id)); out.push(p); } });
    const palette = EVENT_COLORS;
    return out.map((p, i) => ({ ...p, color: palette[i % palette.length].hex }));
  };
  const openProposalReview = (occ, proposal) => {
    const list = (occ.proposals || []).filter((p) => p && p.status === 'pending');
    if (!list.length) return;
    const idx = Math.max(0, list.findIndex((p) => p.id === (proposal && proposal.id)));
    if (overlaySnapshot.current === null) overlaySnapshot.current = overlayPeople;   // remember the browse overlay
    setProposeReview(null);
    setOverlayPeople(meetingPeopleOverlay(occ));                                      // see EVERY attendee's calendar
    setPopover(null); setScheduling(null);
    setProposalReview({ eid: occ.id, list, idx });
    const st = parseDT(list[idx].start);
    if (st) { setCursor(startOfDay(st)); setView('day'); }
  };
  const closeProposalReview = () => { setProposalReview(null); restoreOverlay(); };
  const reviewGoto = (nidx) => setProposalReview((r) => {
    if (!r || r.list.length < 2) return r;
    const idx = (nidx + r.list.length) % r.list.length;
    const st = parseDT(r.list[idx].start); if (st) setCursor(startOfDay(st));
    return { ...r, idx };
  });
  const reviewAccept = async () => {
    const r = proposalReview; if (!r) return;
    const cur = r.list[r.idx];
    try { await acceptProposal(r.eid, cur.id); closeProposalReview(); await load(); toast('Meeting time updated — everyone was notified', { type: 'success' }); }
    catch (e) { toast(e.message || 'Could not accept the time', { type: 'error' }); }
  };
  const reviewDecline = async () => {
    const r = proposalReview; if (!r) return;
    const cur = r.list[r.idx];
    try {
      await declineProposal(r.eid, cur.id);                       // persist FIRST, then advance (so a failure doesn't drop it)
      const remaining = r.list.filter((p) => p.id !== cur.id);
      if (!remaining.length) closeProposalReview();
      else { const idx = Math.min(r.idx, remaining.length - 1); setProposalReview((rr) => (rr ? { ...rr, list: remaining, idx } : rr)); const st = parseDT(remaining[idx].start); if (st) setCursor(startOfDay(st)); }
      load();
    } catch (e) { toast(e.message || 'Could not decline', { type: 'error' }); }
  };
  // ── an ATTENDEE composes a proposal ON THE CALENDAR: overlay everyone's calendar + blink the proposed
  // band; click any slot (or use the day stepper) to move it against the conflicts, then Send proposal ──
  const openProposeReview = (occ, startISO, endISO) => {
    const s = (startISO && parseDT(startISO)) || occ._start || parseDT(occ.start);
    if (!s) return;
    const e = (endISO && parseDT(endISO)) || occ._end || parseDT(occ.end) || new Date(s.getTime() + 3600000);
    if (overlaySnapshot.current === null) overlaySnapshot.current = overlayPeople;
    setProposalReview(null); setPopover(null); setScheduling(null);
    setOverlayPeople(meetingPeopleOverlay(occ));
    setProposeReview({ eid: occ.id, start: s, end: e });
    setCursor(startOfDay(s)); setView('day');
  };
  const closeProposeReview = () => { setProposeReview(null); restoreOverlay(); };
  const moveProposeBy = (deltaDays) => {                                              // shift the proposed day, keep the time
    if (!proposeReview) return;
    const s = proposeReview.start;
    const ns = new Date(s.getFullYear(), s.getMonth(), s.getDate() + deltaDays, s.getHours(), s.getMinutes());
    setProposeReview({ ...proposeReview, start: ns, end: new Date(ns.getTime() + (proposeReview.end - proposeReview.start)) });
    setCursor(startOfDay(ns));
  };
  const setProposeTimeOfDay = (hhmm) => {                                             // type/pick a start time, keep the length
    if (!proposeReview) return;
    const [hh, mm] = String(hhmm).split(':').map(Number);
    const s = proposeReview.start;
    const ns = new Date(s.getFullYear(), s.getMonth(), s.getDate(), hh || 0, mm || 0);
    setProposeReview({ ...proposeReview, start: ns, end: new Date(ns.getTime() + (proposeReview.end - proposeReview.start)) });
  };
  const sendProposeReview = async () => {
    const r = proposeReview; if (!r) return;
    try { await proposeTime(r.eid, localISO(r.start), localISO(r.end)); closeProposeReview(); load(); toast('Proposed time sent to the organizer', { type: 'success' }); }
    catch (e) { toast(e.message || 'Could not send your proposal', { type: 'error' }); }
  };
  // restore the browse overlay you had before scheduling (Cancel keeps it; Save/Delete also restore it)
  const closeScheduler = () => { setScheduling(null); setSchedStart(null); setSchedEnd(null); setSchedTitle(''); restoreOverlay(); };

  // ── "Meet with" people ──
  const addPerson = (m) => {
    // You are already the "You" lane — never add yourself as a guest (would duplicate the column + its key).
    if (me && String(m.id) === String(me.id)) { toast("You're already on this meeting.", { type: 'info' }); return; }
    if (overlayPeople.some((p) => String(p.id) === String(m.id))) return;
    if (overlayPeople.length >= MAX_OVERLAY) { toast(`You can compare up to ${MAX_OVERLAY} calendars at once.`, { type: 'info' }); return; }
    setOverlayPeople((ps) => {
      if (ps.some((p) => String(p.id) === String(m.id))) return ps;
      const used = new Set([EVENT_COLORS[0].hex, ...ps.map((p) => p.color)]);
      const color = (EVENT_COLORS.find((c) => !used.has(c.hex)) || EVENT_COLORS[(ps.length + 1) % EVENT_COLORS.length]).hex;
      return [...ps, { id: String(m.id), name: m.name, email: m.email, avatar: m.avatar, role: 'guest', visible: true, color }];
    });
    // Picking someone to "Meet with" means you're scheduling a MEETING — auto-open the video-meeting
    // settings (same as clicking the manual "Video meeting" toggle):
    //  • already composing a plain event → flip it to a meeting + remount the scheduler (re-inits is_meeting on).
    //  • just browsing (no draft) → START a meeting composition so the video-meeting settings appear.
    if (scheduling) {
      // flip a plain event to a meeting IN PLACE (no remount) — the scheduler's effect syncs its
      // Video-meeting toggle, so the linked-initiative box + guest chips survive the add.
      if (!scheduling.is_meeting) {
        setScheduling((sc) => (sc && !sc.is_meeting ? { ...sc, is_meeting: true } : sc));
      }
    } else {
      openScheduler('meeting');
    }
  };
  const removePerson = (id) => setOverlayPeople((ps) => ps.filter((p) => String(p.id) !== String(id)));
  const togglePerson = (id) => setOverlayPeople((ps) => ps.map((p) => (String(p.id) === String(id) ? { ...p, visible: p.visible === false } : p)));

  // Setting the time (time dropdowns · a suggested slot · the date field) makes the GRID follow:
  // the view moves to the slot's day and scrolls the slot into view — only when it is actually
  // off-screen, so dragging the band on the grid never fights a competing auto-scroll.
  const onTime = (s, e) => {
    setSchedStart(s); setSchedEnd(e);
    if (s) {
      setCursor((c) => (sameDay(c, s) ? c : startOfDay(s)));
      requestAnimationFrame(() => {
        const el = gridRef.current;
        if (!el) return;
        const top = ((s.getHours() * 60 + s.getMinutes()) / 60) * HOUR_PX;
        const bottom = top + Math.max(1, ((e - s) / 3600000)) * HOUR_PX;
        const visible = top >= el.scrollTop && bottom <= el.scrollTop + el.clientHeight;
        if (!visible) el.scrollTo({ top: Math.max(0, top - HOUR_PX), behavior: 'smooth' });
      });
    }
  };
  // clicking an empty slot: while scheduling → set the time (keep duration); else → open the scheduler there
  const onSlot = (day, mins, opts = {}) => {
    const s = opts.allDay ? startOfDay(day) : new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(mins / 60), mins % 60);
    if (proposeReview) {                                  // composing a proposal → a TIMED slot click moves it (keep length)
      if (opts.allDay) return;                            // ignore the all-day strip (a meeting proposal is always timed)
      setProposeReview({ ...proposeReview, start: s, end: new Date(s.getTime() + (proposeReview.end - proposeReview.start)) });
      return;
    }
    if (scheduling) {
      const dur = Math.max(900000, (schedEnd?.getTime() || 0) - (schedStart?.getTime() || 0)) || 3600000;
      setSchedStart(s); setSchedEnd(new Date(s.getTime() + dur));
    } else {
      openScheduler('event', s);
    }
  };

  /* QUICK MEETING — a real event, created now, joined immediately.
     It is a real calendar event rather than an ephemeral room on purpose: the id is what the join
     token, the guest list, the transcript and the inbox notifications all hang off, so an ad-hoc
     call gets exactly the same machinery a scheduled one does — including being able to add people
     to it mid-call. It starts with NO guests, which the join gate reads as "open to this workspace",
     so anyone can be pulled in without a prior invite.
     `openMeeting` is the same event the calendar tile and the inbox dispatch, so the pre-join
     popup (camera/mic check) is unchanged — this does not bypass it. */
  const [starting, setStarting] = useState(false);
  const startQuickMeeting = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const s = new Date();
      const e = new Date(s.getTime() + 30 * 60000);         // a 30-minute block; it can run over
      const ev = await createEvent(withInstants({
        title: me?.name ? `${me.name}’s quick meeting` : 'Quick meeting',
        start: localISO(s), end: localISO(e),
        all_day: false, is_meeting: true, meet: true, color: DEFAULT_EVENT_COLOR,
        recurrence: 'none', busy: true, guests: [], attachments: [],
        notifications: [],                                  // no reminder for something starting now
      }));
      if (ev && ev.id) openMeeting(ev.id);
      load();                                               // the event appears behind the popup
    } catch (e) {
      toast(e.message || 'Could not start the meeting', { type: 'error' });
    }
    setStarting(false);
  };

  const handleSave = async (payload) => {
    setSaving(true);
    try {
      // Stamp the real instant + the author's timezone onto the payload. Without it the server
      // only ever receives a wall-clock time, which every other reader resolves in ITS OWN zone.
      const p = withInstants(payload);
      if (scheduling && scheduling.id) await updateEvent(scheduling.id, p);
      else await createEvent(p);
      await load();
      const wasEdit = scheduling && scheduling.id;
      closeScheduler();
      toast(wasEdit ? 'Event updated' : 'Event created', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not save the event', { type: 'error' }); }
    setSaving(false);
  };
  const handleDelete = async () => {
    const id = scheduling && scheduling.id;
    if (!id) { closeScheduler(); return; }
    try { await deleteEvent(id); await load(); closeScheduler(); toast('Event deleted', { type: 'success' }); }
    catch (e) { toast(e.message || 'Could not delete', { type: 'error' }); }
  };
  // drag-and-drop reschedule: keep every field, just move start/end (optimistic, with reload).
  const rescheduleEvent = async (occ, newStart, newEnd) => {
    if (!occ || !occ.id) return;
    const ad = !!occ.allDay;
    setEvents((evs) => evs.map((e) => (e.id === occ.id   // optimistic: snap immediately
      ? { ...e, start: ad ? dateKey(newStart) : localISO(newStart), end: ad ? dateKey(newEnd) : localISO(newEnd) } : e)));
    try {
      await updateEvent(occ.id, withInstants({
        title: occ.title || '', start: ad ? dateKey(newStart) : localISO(newStart), end: ad ? dateKey(newEnd) : localISO(newEnd),
        all_day: ad, color: occ.color, location: occ.location || '', description: occ.description || '',
        // a drag rebuilds the FULL payload and the backend rewrites every column — omitting attachments
        // here would silently wipe the event's files on every move.
        guests: occ.guests || [], attachments: occ.attachments || [],
        busy: occ.busy !== false, visibility: occ.visibility || 'default',
        recurrence: occ.recurrence || 'none', is_meeting: !!occ.is_meeting,
        initiative_id: occ.initiative_id || '', initiative_name: occ.initiative_name || '',
        notifications: occ.notifications || [], meet: !!occ.meet_link,
      }));
      await load();
    } catch (e) { toast(e.message || 'Could not move the event', { type: 'error' }); load(); }
  };

  return (
    <div className="calx calx-cal">
      <div className="cal-body">
        <CalendarSidebar
          scheduling={!!scheduling} cursor={cursor} onPickDate={(d) => { if (proposalReview) closeProposalReview(); if (proposeReview) closeProposeReview(); setCursor(d); }} rangeStart={range.start} rangeEnd={range.end}
          /* 'quick' is not a scheduler preset — it starts a meeting immediately. Routing it through
             openScheduler would fall through PRESETS[kind] || {} and silently open a blank event
             form instead, which is exactly the kind of quiet wrong-thing this guard prevents. */
          onCreate={(kind) => (kind === 'quick' ? startQuickMeeting() : openScheduler(kind))}
          members={members} me={me} people={overlayPeople}
          onAddPerson={addPerson} onRemovePerson={removePerson} onTogglePerson={togglePerson} requiredIds={requiredIds}
          draft={scheduling} start={schedStart} end={schedEnd} onTime={onTime} schedKey={schedSeq} onTitleChange={setSchedTitle}
          allEvents={events} initiativeOpts={initiativeOpts} myId={me && me.id} onRsvp={handleRsvp}
          onSave={handleSave} onCancel={closeScheduler} onDelete={handleDelete} saving={saving}
          proposalReview={proposalReview} proposeReview={proposeReview}
          onProposeMoveDay={moveProposeBy} onProposeSetTime={setProposeTimeOfDay} onProposeSend={sendProposeReview}
          onReviewPrev={() => reviewGoto(proposalReview.idx - 1)} onReviewNext={() => reviewGoto(proposalReview.idx + 1)}
          onReviewAccept={reviewAccept} onReviewDecline={reviewDecline}
          onReviewClose={() => (proposeReview ? closeProposeReview() : closeProposalReview())}
        />

        <div className="cal-main">
          <div className="cal-toolbar">
            <button type="button" className="cal-today" onClick={goToday}>Today</button>
            <div className="cal-nav">
              <button type="button" className="cal-iconbtn" aria-label="Previous" onClick={() => nav(-1)}><Icon name="chevLeft" size={15} /></button>
              <button type="button" className="cal-iconbtn" aria-label="Next" onClick={() => nav(1)}><Icon name="chevRight" size={15} /></button>
            </div>
            <span className="cal-range">{headerLabel}</span>
            {loading ? <Skeleton width={84} height={12} style={{ borderRadius: 6 }} /> : null}
            <span className="cal-toolbar-sp" />
            <CalendarBell events={events} myId={me && me.id} members={members} onOpen={openDetail} onRsvp={handleRsvp} />
            <div className="cal-viewseg">
              {VIEWS.map((v) => (
                <button key={v.id} type="button" className={`cal-viewseg-btn${view === v.id ? ' on' : ''}`}
                  onClick={() => { if (proposalReview) closeProposalReview(); if (proposeReview) closeProposeReview(); setView(v.id); }}>
                  {v.label}
                </button>
              ))}
            </div>
          </div>
          {/* the proposal controls (Accept/Decline · Send) live in the LEFT PANEL (ProposalPanel); the grid
              keeps the blinking band + everyone's overlaid calendars so conflicts are visible.
              (The "Comparing …" legend strip was removed 2026-07-23 — the Meet-with list and the
              per-block avatars already identify whose calendar is whose.) */}
          {view === 'month'
            ? <MonthView cursor={cursor} taggedOcc={taggedOcc} comparing={visiblePeople.length > 0} today={today}
                onSlot={onSlot} onOpen={openDetail} onMore={(date, items) => setDayPop({ date, items })} />
            : <TimeGrid view={view} cursor={cursor} taggedOcc={taggedOcc} allOccurrences={allOccurrences} scheduleById={scheduleById}
                me={me} people={visiblePeople} comparing={visiblePeople.length > 0} today={today} onSlot={onSlot} onOpen={openDetail}
                onReschedule={rescheduleEvent} onTime={onTime} propBand={propBand}
                gridRef={gridRef} nowTick={nowTick} scheduling={!!scheduling} schedStart={schedStart} schedEnd={schedEnd} schedTitle={schedTitle} />}
        </div>

        {dayPop ? (
          <DayPopover date={dayPop.date} items={dayPop.items} comparing={visiblePeople.length > 0} onOpen={(o) => { setDayPop(null); openDetail(o); }} onClose={() => setDayPop(null)} />
        ) : null}

        {popover ? (
          <EventPopover occ={popover} myId={me && me.id} members={members}
            onRsvp={handleRsvp} onEdit={(o) => openEdit(o)} onDelete={(o) => deleteFromPopover(o)} onClose={() => setPopover(null)}
            onViewProposal={openProposalReview} onProposeOnCalendar={openProposeReview} />
        ) : null}
      </div>
    </div>
  );
}

// (CompareLegend — the "Comparing You · …" strip — was removed 2026-07-23.)

// a single month/day chip — owner color + (avatar when comparing people) + time + title
function OwnerChip({ o, comparing, onOpen }) {
  const rsvpCls = o._rsvp && o._rsvp !== 'organizer' && o._rsvp !== 'accepted' ? ` cal-chip--${o._rsvp}` : '';
  return (
    <button type="button"
      className={`cal-chip${o.allDay ? ' cal-chip--allday' : ''}${rsvpCls}`}
      style={{ '--evc': o._color || EVENT_COLORS[0].hex }}
      onClick={(e) => { e.stopPropagation(); onOpen(o); }} title={`${o.title || '(no title)'}${o._owner && !o._owner.isMe ? ` · ${o._owner.name}` : (o._inviter ? ` · from ${o._inviter.name}` : '')}`}>
      {!o.allDay ? <span className="cal-chip-dot" /> : null}
      {comparing && o._owner ? <Avatar id={o._owner.avatar} seed={o._owner.email || o._owner.name} size={14} />
        : (o._inviter ? <Avatar id={o._inviter.avatar} seed={o._inviter.email || o._inviter.name} size={14} /> : null)}
      {!o.allDay ? <span className="cal-chip-time mono">{fmtTime(o._start)}</span> : null}
      <span className="cal-chip-title">{o.title || '(no title)'}</span>
    </button>
  );
}

// ── MONTH ────────────────────────────────────────────────────────────────────
function MonthView({ cursor, taggedOcc, comparing, today, onSlot, onOpen, onMore }) {
  const gs = startOfWeek(startOfMonth(cursor));
  const month = cursor.getMonth();
  const byDay = useMemo(() => {
    const map = new Map();
    for (const o of taggedOcc) {
      const last = startOfDay(o._end);
      let d = startOfDay(o._start); let g = 0;
      while (d <= last && g < 60) { const k = dateKey(d); if (!map.has(k)) map.set(k, []); map.get(k).push(o); d = addDays(d, 1); g += 1; }
    }
    for (const arr of map.values()) arr.sort((a, b) => (b.allDay - a.allDay) || (a._start - b._start));
    return map;
  }, [taggedOcc]);

  const cap = comparing ? 4 : 3;
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gs, i));
  return (
    <div className="cal-month">
      <div className="cal-month-dow">{WEEKDAYS.map((d) => <div key={d} className="cal-month-dow-cell mono">{d}</div>)}</div>
      <div className="cal-month-grid">
        {cells.map((d, i) => {
          const items = byDay.get(dateKey(d)) || [];
          const out = d.getMonth() !== month;
          const isToday = sameDay(d, today);
          const shown = items.slice(0, cap);
          return (
            <div key={i} className={`cal-month-cell${out ? ' out' : ''}${isToday ? ' today' : ''}`} onClick={() => onSlot(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0), 540)}>
              <div className="cal-month-cell-hd"><span className={`cal-month-daynum mono${isToday ? ' today' : ''}`}>{d.getDate()}</span></div>
              <div className="cal-month-cell-items">
                {shown.map((o) => <OwnerChip key={o._tkey} o={o} comparing={comparing} onOpen={onOpen} />)}
                {items.length > cap ? <button type="button" className="cal-more-btn muted" onClick={(e) => { e.stopPropagation(); onMore(d, items); }}>+{items.length - cap} more</button> : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Google-style day popover — the full day's events for everyone, color + avatar coded
function DayPopover({ date, items, comparing, onOpen, onClose }) {
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="cal-overlay-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cal-daypop" role="dialog" aria-label="Day agenda">
        <div className="cal-daypop-hd">
          <div>
            <div className="muted">{WEEKDAYS_FULL[date.getDay()]}</div>
            <div className="h3">{MONTHS_SHORT[date.getMonth()]} {date.getDate()}</div>
          </div>
          <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} aria-label="Close" />
        </div>
        <div className="cal-daypop-list">
          {items.map((o) => (
            <button type="button" key={o._tkey} className="cal-daypop-row" style={{ '--evc': o._color || EVENT_COLORS[0].hex }} onClick={() => onOpen(o)}>
              <span className="cal-daypop-dot" />
              <span className="cal-daypop-time mono">{o.allDay ? 'all-day' : fmtTime(o._start)}</span>
              <span className="cal-daypop-title">{o.title || '(no title)'}</span>
              {comparing && o._owner ? <span className="cal-daypop-av"><Avatar id={o._owner.avatar} seed={o._owner.email || o._owner.name} size={18} /></span>
                : (o._inviter ? <span className="cal-daypop-av"><Avatar id={o._inviter.avatar} seed={o._inviter.email || o._inviter.name} size={18} /></span> : null)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── WEEK / DAY (time grid) ─────────────────────────────────────────────────────
function TimeGrid({ view, cursor, taggedOcc, allOccurrences, me, people, comparing, today, onSlot, onOpen, onReschedule, onTime, gridRef, nowTick, scheduling, schedStart, schedEnd, schedTitle, propBand, scheduleById }) {
  // teams day-columns: in Day view with people added, each COLUMN is a person (You + each)
  const teamsMode = view === 'day' && (people || []).length > 0;
  const days = view === 'day' ? [startOfDay(cursor)] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i));

  // columns: in teams mode = people lanes; else = day lanes. DEDUPE by id — the "You" lane is always
  // first, and any guest that resolves to you (or a repeated guest) is dropped so no two columns share
  // an id (which would collide React keys → the "two children with the same key" crash).
  const meLane = me ? { id: String(me.id), name: 'You', avatar: me.avatar, email: me.email, color: EVENT_COLORS[0].hex, isMe: true } : { id: '__me', name: 'You', color: EVENT_COLORS[0].hex, isMe: true };
  const columns = teamsMode
    ? (() => {
        const seen = new Set([meLane.id]);
        const lanes = [meLane];
        for (const p of (people || [])) {
          const pid = String(p.id);
          if (seen.has(pid)) continue;
          seen.add(pid);
          lanes.push(p);
        }
        return lanes;
      })()
    : days.map((d) => ({ day: d }));

  const allDayTagged = taggedOcc.filter((o) => o.allDay);

  // events for a column: teams mode → that person's (single color); else → ALL owners' events for that
  // day (your own colors + each person's color), laned together so every calendar is visible side-by-side
  const colTimed = (col) => {
    if (teamsMode) {
      const blocks = allOccurrences.filter((o) => !o.allDay && eventOwnedBy(o, col.id) && sameDay(startOfDay(o._start), cursor));
      // color by THIS column's owner response — so a meeting YOU declined shows faded in your column even
      // while you're viewing others (was always solid: the per-column map skipped _rsvp). Each person's
      // column reflects THAT person's status (organizer = solid, declined = greyed, pending = hatched).
      return layoutDay(blocks.map((o) => { const r = rsvpStateFor(o, col.id); return { ...o, _color: col.color, _owner: col, _rsvp: r, _mine: !!col.isMe && r === 'organizer', _tkey: `${o._key}__${col.id}` }; }));
    }
    return layoutDay(taggedOcc.filter((o) => !o.allDay && sameDay(startOfDay(o._start), col.day)));
  };

  const composing = !!(propBand && propBand.compose);

  /* THE CLICK LANDED IN THE WRONG HOUR, and the reason is a units mismatch.
     `.app` carries an adaptive `zoom` (app.css `.app{zoom:var(--zoom,1)}`), and BOTH
     `getBoundingClientRect()` and `event.clientY` report REAL SCREEN pixels — already multiplied by
     that zoom. `HOUR_PX` and `GUTTER`, meanwhile, are CSS-pixel constants describing the UNZOOMED
     layout. Dividing a screen-pixel offset by a CSS-pixel constant therefore under-reports the time
     by exactly the zoom factor: at zoom 0.8 a click at 2pm computed as roughly 11am, which is why
     the new block appeared well above where the user clicked.
     Everything the grid DRAWS is inside the zoomed subtree and so is already consistent; it is only
     these two hit-tests that cross the boundary. So they convert to CSS pixels once, here. */
  let _zoom = 1;
  try { _zoom = useAtmos().zoom || 1; } catch { /* no provider (standalone render) → no correction */ }

  const _slotMins = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - rect.top) / _zoom;          // screen px → CSS px, the units HOUR_PX is in
    return Math.max(0, Math.min(1410, Math.round((y / HOUR_PX) * 60 / 15) * 15));
  };
  // SINGLE click only acts while SCHEDULING (set the time) or COMPOSING a proposal (move the band). In plain
  // browse — or while an organizer reviews a proposal — a single click does NOTHING (no accidental create).
  const onColClick = (col, e) => {
    if (dragged.current) return;        // ignore the click that trails a drag-drop
    if (!scheduling && !composing) return;
    onSlot(teamsMode ? cursor : col.day, _slotMins(e));
  };
  // DOUBLE click on the empty timeline opens the create scheduler — only in plain browse (not while
  // scheduling/composing/reviewing, where a band is already on the grid).
  const onColDblClick = (col, e) => {
    if (scheduling || propBand) return;
    onSlot(teamsMode ? cursor : col.day, _slotMins(e));
  };

  const now = new Date(nowTick);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const colDay = teamsMode ? cursor : null;

  const blockGeom = (o) => {
    const sMin = o._start.getHours() * 60 + o._start.getMinutes();
    const dayDelta = Math.round((startOfDay(o._end) - startOfDay(o._start)) / 86400000);  // true multi-day span
    const eMin = Math.max(sMin + 20, o._end.getHours() * 60 + o._end.getMinutes() + dayDelta * 1440);
    return { top: (sMin / 60) * HOUR_PX, height: Math.max(18, ((eMin - sMin) / 60) * HOUR_PX - 2) };
  };

  // ── drag-and-drop reschedule (drag an event block, or the proposed-meeting band, to a new time/day) ──
  const bodyRef = useRef(null);
  const dragRef = useRef(null);
  const dragged = useRef(false);          // true right after a MOVED drag → suppresses the trailing click
  const [ghost, setGhost] = useState(null);
  const GUTTER = 60;                       // px of the hour gutter (matches --gutter)
  const colCount = columns.length;

  const _pt = (e) => {
    // Same conversion as `_slotMins`: the rect and the pointer are screen pixels, GUTTER and
    // HOUR_PX are CSS pixels. Normalising the rect once keeps every derived value in one space —
    // and the column hit-test correct, since GUTTER is subtracted from a width that is now CSS px.
    const r = bodyRef.current.getBoundingClientRect();
    const width = r.width / _zoom;
    const x = (e.clientX - r.left) / _zoom;
    const colW = (width - GUTTER) / Math.max(1, colCount);
    const colIndex = Math.max(0, Math.min(colCount - 1, Math.floor((x - GUTTER) / colW)));
    return { colW, colIndex, yIn: (e.clientY - r.top) / _zoom };
  };
  const stableMove = useCallback((e) => { dragRef.current && dragRef.current.move && dragRef.current.move(e); }, []);
  const stableUp = useCallback(() => { dragRef.current && dragRef.current.up && dragRef.current.up(); }, []);
  const stableCancel = useCallback(() => { dragRef.current && dragRef.current.cancel && dragRef.current.cancel(); }, []);
  const teardownDrag = useCallback(() => {
    window.removeEventListener('pointermove', stableMove);
    window.removeEventListener('pointerup', stableUp);
    window.removeEventListener('pointercancel', stableCancel);
    document.body.style.userSelect = '';
    dragRef.current = null; setGhost(null);
  }, [stableMove, stableUp, stableCancel]);

  const startDrag = (e, kind, occ, origCol) => {
    if ((e.button != null && e.button !== 0) || !bodyRef.current) return;
    if (kind === 'event') {
      if (occ.allDay) return;
      if (!occ._mine) return;        // only events YOU ORGANIZE are reschedulable — a meeting you're only a
      // GUEST of (someone else's organized time) can't be dragged; propose a new time instead.
      if (occ.recurrence && occ.recurrence !== 'none') return;    // recurring → edit via the form
    }
    e.stopPropagation();
    const isEv = kind === 'event';
    const { yIn } = _pt(e);
    const sMin = isEv ? (occ._start.getHours() * 60 + occ._start.getMinutes()) : (schedStart.getHours() * 60 + schedStart.getMinutes());
    const top = (sMin / 60) * HOUR_PX;
    const height = isEv ? blockGeom(occ).height : Math.max(18, ((schedEnd - schedStart) / 3600000) * HOUR_PX);
    const durMs = isEv ? (occ._end - occ._start) : (schedEnd - schedStart);
    const durMin = durMs / 60000;
    const d = { kind, occ, origCol, origMin: sMin, grabOffset: yIn - top, height, durMs, moved: false };
    d.move = (ev) => {
      if (!bodyRef.current) return;
      const { colW, colIndex, yIn: y } = _pt(ev);
      let newMin = Math.round(((y - d.grabOffset) / HOUR_PX) * 60 / 15) * 15;
      newMin = Math.max(0, Math.min(Math.max(0, 1440 - durMin), newMin));   // multi-day events (durMin>1440) keep their hour
      const ci = (teamsMode || view === 'day' || kind === 'proposed') ? origCol : colIndex;   // only week events change day
      if (newMin !== d.origMin || ci !== origCol) d.moved = true;
      d.target = { ci, newMin };
      setGhost({ left: GUTTER + ci * colW + 2, width: Math.max(8, colW - 4), top: (newMin / 60) * HOUR_PX, height, min: newMin, durMin });
    };
    d.cancel = teardownDrag;                                        // OS gesture / blur / context-menu interrupts the drag
    d.up = () => {
      teardownDrag();
      if (!d.moved) return;                                         // a tap → let the click open it
      dragged.current = true; setTimeout(() => { dragged.current = false; }, 0);
      const t = d.target;
      const day = teamsMode ? cursor : (days[t.ci] || days[0]);
      const ns = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(t.newMin / 60), t.newMin % 60);
      const ne = new Date(ns.getTime() + durMs);
      if (kind === 'event') { if (onReschedule) onReschedule(occ, ns, ne); }
      else if (onTime) onTime(ns, ne);
    };
    dragRef.current = d;
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', stableMove);
    window.addEventListener('pointerup', stableUp);
    window.addEventListener('pointercancel', stableCancel);
  };
  useEffect(() => teardownDrag, [teardownDrag]);                    // drop listeners on unmount

  return (
    <div className="cal-timegrid" style={{ '--cal-cols': colCount, '--cal-gutter': `${GUTTER}px` }}>
      <div className="cal-timegrid-hd">
        <div className="cal-timegrid-gutter" />
        {columns.map((col, i) => (
          teamsMode ? (
            <div key={col.id || i} className="cal-col-hd cal-col-hd--person">
              <Avatar id={col.avatar} seed={col.email || col.name} size={26} />
              <span className="cal-col-hd-name">{col.name}</span>
            </div>
          ) : (
            <div key={i} className={`cal-col-hd${sameDay(col.day, today) ? ' today' : ''}`} onClick={() => onSlot(new Date(col.day.getFullYear(), col.day.getMonth(), col.day.getDate(), 9, 0), 540)}>
              <span className="cal-col-hd-dow mono">{WEEKDAYS[col.day.getDay()]}</span>
              <span className="cal-col-hd-num">{col.day.getDate()}</span>
            </div>
          )
        ))}
      </div>

      <div className="cal-allday-row">
        <div className="cal-allday-gutter muted mono">all-day</div>
        {columns.map((col, ci) => {
          // teams mode → this person's all-day events (their color); else → every owner's all-day events.
          const cd = teamsMode ? cursor : col.day;
          const items = (teamsMode
            ? allOccurrences.filter((o) => o.allDay && eventOwnedBy(o, col.id)).map((o) => ({ ...o, _color: col.color, _owner: col, _rsvp: rsvpStateFor(o, col.id), _tkey: `${o._key}__${col.id}` }))
            : allDayTagged
          ).filter((o) => startOfDay(o._start) <= startOfDay(cd) && startOfDay(o._end) >= startOfDay(cd));
          return (
            <div key={col.id || ci} className="cal-allday-cell" onClick={() => onSlot(cd, 0, { allDay: true })}>
              {items.map((o) => (
                <button type="button" key={`${o._tkey || o._key}_${col.id || ci}`} className="cal-allday-chip" style={{ '--evc': o._color || EVENT_COLORS[0].hex }} onClick={(e) => { e.stopPropagation(); onOpen(o); }} title={`${o.title}${o._owner && !o._owner.isMe ? ` · ${o._owner.name}` : (o._inviter ? ` · from ${o._inviter.name}` : '')}`}>
                  {comparing && !teamsMode && o._owner ? <Avatar id={o._owner.avatar} seed={o._owner.email || o._owner.name} size={13} />
                    : (o._inviter ? <Avatar id={o._inviter.avatar} seed={o._inviter.email || o._inviter.name} size={13} /> : null)}
                  <span className="cal-allday-chip-title">{o.title || '(no title)'}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>

      <div className="cal-timegrid-scroll" ref={gridRef}>
        <div className="cal-timegrid-body" ref={bodyRef} style={{ '--cal-hourpx': `${HOUR_PX}px`, '--cal-gutter': `${GUTTER}px`, '--cal-cols': colCount }}>
          {ghost ? (() => {
            const ge = ghost.min + ghost.durMin;
            const t1 = fmtTime(new Date(2000, 0, 1, Math.floor(ghost.min / 60), ghost.min % 60));
            const t2 = fmtTime(new Date(2000, 0, 1, Math.floor((ge % 1440) / 60), ge % 60));
            return <div className="cal-ghost" style={{ left: ghost.left, width: ghost.width, top: ghost.top, height: ghost.height }}>
              <span className="mono">{t1} – {t2}</span>
            </div>;
          })() : null}
          {/* the picked time, echoed as a FULL-WIDTH blinking band (left edge to right edge) whose
              height is the meeting's duration — so wherever you set a time (dropdown, suggested
              slot, drag), the grid shows exactly that window at a glance. Pointer-transparent:
              the draggable per-column "New meeting" block underneath stays interactive. */}
          {scheduling && schedStart && schedEnd
            && (teamsMode ? sameDay(startOfDay(schedStart), cursor) : days.some((d) => sameDay(d, startOfDay(schedStart)))) ? (() => {
              const sMin = schedStart.getHours() * 60 + schedStart.getMinutes();
              const eMin = Math.max(sMin + 15, schedEnd.getHours() * 60 + schedEnd.getMinutes());
              return <div className="cal-schedband" style={{ top: (sMin / 60) * HOUR_PX, height: Math.max(18, ((eMin - sMin) / 60) * HOUR_PX) }} />;
            })() : null}
          <div className="cal-hours-col">
            {Array.from({ length: 24 }, (_, h) => (
              <div className="cal-hour-cell mono" key={h}><span>{h === 0 ? '' : `${(h % 12) || 12} ${h < 12 ? 'AM' : 'PM'}`}</span></div>
            ))}
          </div>
          {columns.map((col, ci) => {
            const dayItems = colTimed(col);
            const showProposed = scheduling && schedStart && schedEnd && sameDay(startOfDay(schedStart), teamsMode ? cursor : col.day);
            return (
              <div key={col.id || ci} className="cal-day-col" onClick={(e) => onColClick(col, e)} onDoubleClick={(e) => onColDblClick(col, e)}>
                {Array.from({ length: 24 }, (_, h) => <div className="cal-hour-line" key={h} style={{ top: h * HOUR_PX }} />)}

                {/* NON-WORKING HOURS. In the teams Day view each lane is a PERSON, so it hatches that
                    person's own schedule; in Week/Day the column is a DATE and it hatches the
                    viewer's. Painted after the hour lines and before the blocks so it sits behind
                    everything, and `pointer-events:none` in the CSS keeps the column's own
                    click-to-create working through it. */}
                {(() => {
                  // `me` is the MEMBER OBJECT, not an id — keying on it stringified to
                  // "[object Object]", missed every time, and the band silently never rendered.
                  const sch = teamsMode
                    ? (scheduleById && scheduleById.get(String(col.id)))
                    : (scheduleById && me && me.id && scheduleById.get(String(me.id)));
                  const on = col.day || cursor;
                  if (!sch || !on) return null;
                  return offHourRanges(sch, on).map(([a, z], i) => (
                    <div className="cal-offhours" key={`oh${i}`}
                         style={{ top: (a / 60) * HOUR_PX, height: ((z - a) / 60) * HOUR_PX }} />
                  ));
                })()}

                {/* every owner's events, laned together, colored by owner + avatar (so you see whose it is) */}
                {dayItems.map((o) => {
                  const g = blockGeom(o);
                  const w = 100 / (o._cols || 1);
                  const otherOwner = comparing && !teamsMode && o._owner && !o._owner.isMe;
                  const rsvpCls = o._rsvp && o._rsvp !== 'organizer' && o._rsvp !== 'accepted' ? ` cal-block--${o._rsvp}` : '';
                  return (
                    <button type="button" key={o._tkey || o._key}
                      className={`cal-block${rsvpCls}`}
                      title={`${o.title} · ${fmtTimeRange(o._start, o._end)}${otherOwner ? ` · ${o._owner.name}` : (o._inviter ? ` · from ${o._inviter.name}` : '')}`}
                      style={{ '--evc': o._color || EVENT_COLORS[0].hex, top: g.top, height: g.height, left: `calc(${(o._col || 0) * w}% + 2px)`, width: `calc(${w}% - 4px)` }}
                      onPointerDown={(e) => startDrag(e, 'event', o, ci)}
                      onClick={(e) => { e.stopPropagation(); if (!dragged.current) onOpen(o); }}>
                      <span className="cal-block-lead">
                        {comparing && !teamsMode && o._owner && g.height > 26 ? <Avatar id={o._owner.avatar} seed={o._owner.email || o._owner.name} size={15} />
                          : (o._inviter && g.height > 26 ? <Avatar id={o._inviter.avatar} seed={o._inviter.email || o._inviter.name} size={15} /> : null)}
                        <span className="cal-block-title">{o.title || '(no title)'}</span>
                      </span>
                      {g.height > 30 ? <span className="cal-block-time mono">{fmtTimeRange(o._start, o._end)}</span> : null}
                    </button>
                  );
                })}

                {/* the proposed meeting slot while scheduling — draggable to position it precisely */}
                {showProposed ? (() => {
                  const sMin = schedStart.getHours() * 60 + schedStart.getMinutes();
                  const eMin = Math.max(sMin + 15, schedEnd.getHours() * 60 + schedEnd.getMinutes());
                  return <div className="cal-proposed-block" style={{ top: (sMin / 60) * HOUR_PX, height: Math.max(18, ((eMin - sMin) / 60) * HOUR_PX) }}
                    onPointerDown={(e) => startDrag(e, 'proposed', null, ci)}><span>{String(schedTitle || '').trim() || 'No title'}</span></div>;
                })() : null}

                {/* a proposed-time being REVIEWED — blinks across every column so conflicts are obvious */}
                {propBand && propBand.start && sameDay(startOfDay(propBand.start), teamsMode ? cursor : col.day) ? (() => {
                  const sMin = propBand.start.getHours() * 60 + propBand.start.getMinutes();
                  const eMin = Math.max(sMin + 15, propBand.end ? propBand.end.getHours() * 60 + propBand.end.getMinutes() : sMin + 60);
                  return <div className={`cal-propband${propBand.compose ? ' cal-propband--compose' : ''}`} style={{ top: (sMin / 60) * HOUR_PX, height: Math.max(18, ((eMin - sMin) / 60) * HOUR_PX) }}><span>{propBand.compose ? 'Your new time' : 'Proposed'}</span></div>;
                })() : null}

                {(teamsMode ? sameDay(colDay, today) : sameDay(col.day, today)) ? <div className="cal-now-line" style={{ top: (nowMins / 60) * HOUR_PX }}><span className="cal-now-dot" /></div> : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
