'use client';

/*
  Calendar — a premium, fully-working Google-Calendar-style section on OUR theme. Month / Week / Day
  views, create / edit / delete events (title, date-time, all-day, repeat, location, notifications,
  color, busy-free, visibility, description, guests, Google Meet). Per-workspace backend
  (lib/calendarApi → /api/calendar/events). Recurring events are expanded client-side for display.
  NOT activity-logged (by design). `cal-*` classes, design-system tokens, dark + light.
*/

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import './calendar.css';
import EventEditor from './EventEditor';
import { listEvents, createEvent, updateEvent, deleteEvent } from '@/lib/calendarApi';
import { toast } from '@/lib/notify';
import {
  WEEKDAYS, WEEKDAYS_FULL, MONTHS, MONTHS_SHORT, EVENT_COLORS,
  startOfDay, addDays, addMonths, startOfWeek, startOfMonth, sameDay,
  dateKey, fmtTime, fmtTimeRange, fmtMonthYear, expandEvents,
} from './calUtils';

const HOUR_PX = 48;             // pixel height of one hour in week/day grids
const VIEWS = [{ id: 'month', label: 'Month' }, { id: 'week', label: 'Week' }, { id: 'day', label: 'Day' }];

function Chev({ dir }) {
  return <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{dir === 'left' ? <path d="M10 3 5 8l5 5" /> : <path d="M6 3l5 5-5 5" />}</svg>;
}

// layout overlapping timed events into side-by-side columns (greedy interval-graph coloring)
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

export default function CalendarPage() {
  const [view, setView] = useState('month');
  const [cursor, setCursor] = useState(() => new Date());
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);   // event/occurrence being edited, or a {__new} template
  const [saving, setSaving] = useState(false);
  const gridRef = useRef(null);
  const [nowTick, setNowTick] = useState(Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    try { setEvents(await listEvents()); } catch (e) { toast(e.message || 'Could not load events', { type: 'error' }); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  // live "now" line refresh
  useEffect(() => { const t = setInterval(() => setNowTick(Date.now()), 60000); return () => clearInterval(t); }, []);
  // scroll the week/day grid to ~8am on entry
  useEffect(() => { if ((view === 'week' || view === 'day') && gridRef.current) gridRef.current.scrollTop = 7.5 * HOUR_PX; }, [view]);

  const today = new Date();

  // visible range per view
  const range = useMemo(() => {
    if (view === 'month') { const gs = startOfWeek(startOfMonth(cursor)); return { start: gs, end: addDays(gs, 42) }; }
    if (view === 'week') { const ws = startOfWeek(cursor); return { start: ws, end: addDays(ws, 7) }; }
    const ds = startOfDay(cursor); return { start: ds, end: addDays(ds, 1) };
  }, [view, cursor]);

  const occurrences = useMemo(() => expandEvents(events, range.start, range.end), [events, range]);

  // navigation
  const goToday = () => setCursor(new Date());
  const nav = (n) => setCursor((c) => (view === 'month' ? addMonths(c, n) : addDays(c, view === 'week' ? n * 7 : n)));

  const headerLabel = useMemo(() => {
    if (view === 'month') return fmtMonthYear(cursor);
    if (view === 'day') return `${WEEKDAYS_FULL[cursor.getDay()]}, ${MONTHS[cursor.getMonth()]} ${cursor.getDate()}, ${cursor.getFullYear()}`;
    const ws = startOfWeek(cursor); const we = addDays(ws, 6);
    if (ws.getMonth() === we.getMonth()) return `${MONTHS[ws.getMonth()]} ${ws.getDate()} – ${we.getDate()}, ${ws.getFullYear()}`;
    return `${MONTHS_SHORT[ws.getMonth()]} ${ws.getDate()} – ${MONTHS_SHORT[we.getMonth()]} ${we.getDate()}, ${we.getFullYear()}`;
  }, [view, cursor]);

  // create / edit
  const openCreate = (startDate, { allDay = false } = {}) => {
    const s = allDay ? startOfDay(startDate) : new Date(startDate);
    const e = allDay ? startOfDay(startDate) : new Date(s.getTime() + 3600000);
    setEditing({ __new: true, _start: s, _end: e, all_day: allDay, color: EVENT_COLORS[0].hex,
      start: s.toISOString(), end: e.toISOString(), busy: true, visibility: 'default', recurrence: 'none', notifications: [{ method: 'notification', minutes: 30 }], guests: [] });
  };
  const openEvent = (occ) => setEditing(occ);

  const handleSave = async (payload) => {
    setSaving(true);
    try {
      if (editing && editing.id) await updateEvent(editing.id, payload);
      else await createEvent(payload);
      await load();
      setEditing(null);
      toast(editing && editing.id ? 'Event updated' : 'Event created', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not save the event', { type: 'error' }); }
    setSaving(false);
  };
  const handleDelete = async () => {
    if (!editing?.id) { setEditing(null); return; }
    try { await deleteEvent(editing.id); await load(); setEditing(null); toast('Event deleted', { type: 'success' }); }
    catch (e) { toast(e.message || 'Could not delete', { type: 'error' }); }
  };

  return (
    <div className="cal-root">
      <header className="cal-header">
        <div className="cal-header-l">
          <h1 className="cal-h1">Calendar</h1>
          <button type="button" className="cal-today" onClick={goToday}>Today</button>
          <div className="cal-nav">
            <button type="button" className="cal-iconbtn" onClick={() => nav(-1)} aria-label="Previous"><Chev dir="left" /></button>
            <button type="button" className="cal-iconbtn" onClick={() => nav(1)} aria-label="Next"><Chev dir="right" /></button>
          </div>
          <span className="cal-range">{headerLabel}</span>
          {loading ? <span className="cal-loading" /> : null}
        </div>
        <div className="cal-header-r">
          <div className="cal-viewseg">
            {VIEWS.map((v) => (
              <button type="button" key={v.id} className={`cal-viewseg-btn${view === v.id ? ' on' : ''}`} onClick={() => setView(v.id)}>{v.label}</button>
            ))}
          </div>
          <button type="button" className="cal-create" onClick={() => openCreate(new Date(cursor.getFullYear(), cursor.getMonth(), view === 'month' ? today.getDate() : cursor.getDate(), 9, 0))}>
            <svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M9 4v10M4 9h10" /></svg>
            Create
          </button>
        </div>
      </header>

      <div className="cal-surface">
        {view === 'month' ? <MonthView cursor={cursor} occurrences={occurrences} today={today} onCreate={openCreate} onOpen={openEvent} />
          : <TimeGrid view={view} cursor={cursor} occurrences={occurrences} today={today} onCreate={openCreate} onOpen={openEvent} gridRef={gridRef} nowTick={nowTick} />}
      </div>

      {editing ? <EventEditor event={editing.__new ? { ...editing, id: undefined } : editing} saving={saving}
        onSave={handleSave} onDelete={handleDelete} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

// ── MONTH ────────────────────────────────────────────────────────────────────
function MonthView({ cursor, occurrences, today, onCreate, onOpen }) {
  const gs = startOfWeek(startOfMonth(cursor));
  const month = cursor.getMonth();
  const byDay = useMemo(() => {
    const map = new Map();
    for (const o of occurrences) {
      const last = startOfDay(o._end);
      let d = startOfDay(o._start); let g = 0;
      while (d <= last && g < 60) { const k = dateKey(d); if (!map.has(k)) map.set(k, []); map.get(k).push(o); d = addDays(d, 1); g += 1; }
    }
    for (const arr of map.values()) arr.sort((a, b) => (b.allDay - a.allDay) || (a._start - b._start));
    return map;
  }, [occurrences]);

  const cells = Array.from({ length: 42 }, (_, i) => addDays(gs, i));
  return (
    <div className="cal-month">
      <div className="cal-month-dow">{WEEKDAYS.map((d) => <div key={d} className="cal-dow">{d}</div>)}</div>
      <div className="cal-month-grid">
        {cells.map((d, i) => {
          const items = byDay.get(dateKey(d)) || [];
          const out = d.getMonth() !== month;
          const isToday = sameDay(d, today);
          const shown = items.slice(0, 3);
          return (
            <div key={i} className={`cal-cell${out ? ' out' : ''}`} onClick={() => onCreate(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0))}>
              <div className="cal-cell-hd"><span className={`cal-cell-num${isToday ? ' today' : ''}`}>{d.getDate()}</span></div>
              <div className="cal-cell-evs">
                {shown.map((o) => (
                  <button type="button" key={o._key} className={`cal-chip${o.allDay ? ' allday' : ''}`}
                    style={o.allDay ? { background: o.color, color: '#fff' } : undefined}
                    onClick={(e) => { e.stopPropagation(); onOpen(o); }} title={o.title}>
                    {!o.allDay ? <span className="cal-chip-dot" style={{ background: o.color }} /> : null}
                    {!o.allDay ? <span className="cal-chip-time">{fmtTime(o._start)}</span> : null}
                    <span className="cal-chip-title">{o.title || '(no title)'}</span>
                  </button>
                ))}
                {items.length > 3 ? <button type="button" className="cal-more" onClick={(e) => { e.stopPropagation(); onOpen(items[3]); }}>+{items.length - 3} more</button> : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── WEEK / DAY (time grid) ─────────────────────────────────────────────────────
function TimeGrid({ view, cursor, occurrences, today, onCreate, onOpen, gridRef, nowTick }) {
  const days = view === 'day' ? [startOfDay(cursor)] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i));
  const allDayItems = occurrences.filter((o) => o.allDay);
  const timed = occurrences.filter((o) => !o.allDay);

  const slotClick = (day, e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    let mins = Math.round((y / HOUR_PX) * 60 / 15) * 15;
    mins = Math.max(0, Math.min(1410, mins));
    onCreate(new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(mins / 60), mins % 60));
  };

  const now = new Date(nowTick);
  const nowMins = now.getHours() * 60 + now.getMinutes();

  return (
    <div className={`cal-tg${view === 'day' ? ' cal-tg--day' : ''}`}>
      <div className="cal-tg-head">
        <div className="cal-tg-gutter" />
        {days.map((d, i) => (
          <div key={i} className={`cal-tg-dayhd${sameDay(d, today) ? ' today' : ''}`} onClick={() => onCreate(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0))}>
            <span className="cal-tg-dow">{WEEKDAYS[d.getDay()]}</span>
            <span className="cal-tg-date">{d.getDate()}</span>
          </div>
        ))}
      </div>
      <div className="cal-tg-allday">
        <div className="cal-tg-gutter cal-tg-allday-lbl">all-day</div>
        {days.map((d, i) => {
          const items = allDayItems.filter((o) => startOfDay(o._start) <= startOfDay(d) && startOfDay(o._end) >= startOfDay(d));
          return (
            <div key={i} className="cal-tg-allday-cell" onClick={() => onCreate(d, { allDay: true })}>
              {items.map((o) => (
                <button type="button" key={o._key} className="cal-chip allday" style={{ background: o.color, color: '#fff' }} onClick={(e) => { e.stopPropagation(); onOpen(o); }} title={o.title}>
                  <span className="cal-chip-title">{o.title || '(no title)'}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <div className="cal-tg-scroll" ref={gridRef}>
        <div className="cal-tg-body" style={{ height: 24 * HOUR_PX }}>
          <div className="cal-tg-gutter cal-tg-hours">
            {Array.from({ length: 24 }, (_, h) => (
              <div className="cal-tg-hour" key={h} style={{ height: HOUR_PX }}><span>{h === 0 ? '' : `${(h % 12) || 12} ${h < 12 ? 'AM' : 'PM'}`}</span></div>
            ))}
          </div>
          {days.map((day, di) => {
            const dayItems = layoutDay(timed.filter((o) => sameDay(startOfDay(o._start), day)));
            return (
              <div key={di} className="cal-tg-col" onClick={(e) => slotClick(day, e)}>
                {Array.from({ length: 24 }, (_, h) => <div key={h} className="cal-tg-line" style={{ top: h * HOUR_PX }} />)}
                {dayItems.map((o) => {
                  const sMin = o._start.getHours() * 60 + o._start.getMinutes();
                  const eMin = Math.max(sMin + 20, o._end.getHours() * 60 + o._end.getMinutes() + (o._end.getDate() !== o._start.getDate() ? 1440 : 0));
                  const top = (sMin / 60) * HOUR_PX;
                  const height = Math.max(18, ((eMin - sMin) / 60) * HOUR_PX - 2);
                  const w = 100 / (o._cols || 1);
                  return (
                    <button type="button" key={o._key} className="cal-tg-ev" title={`${o.title} · ${fmtTimeRange(o._start, o._end)}`}
                      style={{ top, height, left: `calc(${(o._col || 0) * w}% + 2px)`, width: `calc(${w}% - 4px)`, background: o.color }}
                      onClick={(e) => { e.stopPropagation(); onOpen(o); }}>
                      <span className="cal-tg-ev-title">{o.title || '(no title)'}</span>
                      {height > 30 ? <span className="cal-tg-ev-time">{fmtTimeRange(o._start, o._end)}</span> : null}
                    </button>
                  );
                })}
                {sameDay(day, today) ? <div className="cal-tg-now" style={{ top: (nowMins / 60) * HOUR_PX }}><span className="cal-tg-now-dot" /></div> : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
