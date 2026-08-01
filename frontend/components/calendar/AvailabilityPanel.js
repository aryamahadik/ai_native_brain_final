'use client';

/*
  AvailabilityPanel — the Google-Calendar-style "Find a time" assistant inside the event editor.
  Shows every attendee's schedule for a day as a colored timeline (each person in their own color),
  draws the proposed meeting slot across all lanes with a live conflict check, lets you page day-to-day,
  and asks the AI to suggest free slots (where everyone is available) that you tap to apply.

  Pure presentational + client-side busy computation from the already-loaded workspace events — no
  per-keystroke backend calls except the (debounced) AI slot suggestion.
*/
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import UserAvatar from '@/components/UserAvatar';
import { IconButton, Button, Icon } from '@/components/atmos-ui';
import { suggestSlots } from '@/lib/calendarApi';
import {
  WEEKDAYS, MONTHS_SHORT, startOfDay, addDays, sameDay, dateKey, expandEvents, fmtTime, eventOwnedBy,
  offHourRanges, workingRanges,
} from './calUtils';

const minOfDay = (d) => d.getHours() * 60 + d.getMinutes();

// merge [ [s,e], … ] (minutes) into non-overlapping sorted intervals
function mergeIntervals(list) {
  const s = list.filter((iv) => iv[1] > iv[0]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const iv of s) {
    if (out.length && iv[0] <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], iv[1]);
    else out.push([iv[0], iv[1]]);
  }
  return out;
}

// busy blocks (minutes-from-midnight) for one attendee on `date`, from the workspace events
function attendeeBusy(uid, allEvents, date, excludeId) {
  const ds = startOfDay(date);
  const de = addDays(ds, 1);
  const mine = (allEvents || []).filter((ev) => ev.id !== excludeId && ev.busy !== false && eventOwnedBy(ev, uid));
  const occ = expandEvents(mine, ds, de);
  const blocks = [];
  let allDay = null;
  for (const o of occ) {
    if (o.allDay) { allDay = o.title || 'All day'; continue; }
    const s = Math.max(ds.getTime(), o._start.getTime());
    const e = Math.min(de.getTime(), o._end.getTime());
    const sm = Math.round((s - ds.getTime()) / 60000);
    const em = Math.round((e - ds.getTime()) / 60000);
    if (em > sm) blocks.push({ s: sm, e: em, title: o.title || 'Busy', color: o.color });
  }
  blocks.sort((a, b) => a.s - b.s);
  return { blocks, allDay };
}

export default function AvailabilityPanel({ attendees, allEvents, excludeEventId, start, end, onPickSlot, compact, scheduleById }) {
  const [viewDate, setViewDate] = useState(() => startOfDay(start || new Date()));
  const [aiSlots, setAiSlots] = useState([]);
  const [aiNote, setAiNote] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [pickedSlot, setPickedSlot] = useState(-1);
  const reqRef = useRef(0);

  // keep the panel's day in sync when the proposed start moves to a new day (e.g. via the date field)
  useEffect(() => { if (start) setViewDate(startOfDay(start)); }, [start && dateKey(start)]); // eslint-disable-line react-hooks/exhaustive-deps

  const durMin = Math.max(15, Math.round(((end?.getTime() || 0) - (start?.getTime() || 0)) / 60000) || 60);

  // per-attendee busy for the viewed day
  const lanes = useMemo(() => (attendees || []).map((a) => ({
    ...a, ...attendeeBusy(a.id, allEvents, viewDate, excludeEventId),
  })), [attendees, allEvents, viewDate, excludeEventId]);

  // display window: 7am–9pm, widened to include any busy block or the proposed slot
  const [winStart, winEnd] = useMemo(() => {
    let lo = 7 * 60; let hi = 21 * 60;
    for (const ln of lanes) for (const b of ln.blocks) { lo = Math.min(lo, b.s); hi = Math.max(hi, b.e); }
    if (start && sameDay(viewDate, start)) { lo = Math.min(lo, minOfDay(start)); hi = Math.max(hi, minOfDay(end || start)); }
    lo = Math.max(0, Math.floor(lo / 60) * 60);
    hi = Math.min(1440, Math.ceil(hi / 60) * 60);
    if (hi - lo < 240) hi = Math.min(1440, lo + 240);
    return [lo, hi];
    // durMin in deps: extending the end time on the same day must widen the window so the proposed-slot
    // band (which uses the live slotE) stays aligned with the memoized span.
  }, [lanes, start && dateKey(start), end && dateKey(end), viewDate, durMin]); // eslint-disable-line react-hooks/exhaustive-deps

  const span = Math.max(60, winEnd - winStart);
  const pct = (m) => `${((m - winStart) / span) * 100}%`;
  const hours = [];                                  // hourly gridlines
  for (let h = Math.ceil(winStart / 60); h * 60 <= winEnd; h += 1) hours.push(h);
  // axis LABELS every 2h (every 3h for a very wide window) so they never overlap in the panel
  const labelStep = span > 13 * 60 ? 3 : 2;
  const labelHours = hours.filter((h) => h % labelStep === 0);

  // proposed slot (only drawn on the day it falls on)
  const showSlot = start && end && sameDay(viewDate, start);
  const slotS = showSlot ? minOfDay(start) : null;
  const slotE = showSlot ? Math.max(slotS + 15, minOfDay(end)) : null;

  // conflict: any attendee busy block overlaps the proposed slot
  const conflictIds = useMemo(() => {
    const out = new Set();
    if (!showSlot) return out;
    for (const ln of lanes) {
      if (ln.allDay) { out.add(ln.id); continue; }
      if (ln.blocks.some((b) => b.s < slotE && b.e > slotS)) out.add(ln.id);
    }
    return out;
  }, [lanes, showSlot, slotS, slotE]);

  // AI suggestions — merged busy of everyone, debounced on attendees/day/duration
  const attKey = (attendees || []).map((a) => a.id).join(',');

  // The merged busy intervals are the ONLY thing about `allEvents` that can change the answer.
  // Deriving them here (and keying the request on their VALUE) is what stops the suggestion from
  // re-running for no reason: `allEvents` is an array prop, so every calendar refetch — including
  // the one that fires when you switch away and come back — hands over a NEW array identity with
  // identical contents. The effect below depended on that identity, so returning to the tab threw
  // the results away, showed "Finding times…" again and re-hit the backend for the same answer.
  /* NON-WORKING TIME IS FOLDED IN AS BUSY. That is deliberately the whole of the suggester change:
     the server's `_free_gaps` already computes the complement of `busy`, so teaching it about
     working hours here means no protocol change and no second notion of "free" that could drift out
     of step with the band the grid paints. An attendee who does not work that day contributes
     [[0,1440]] and no slot is offered — which is the correct answer, not a failure.
     It also lands inside the memo the request is keyed on, so changing a schedule re-fetches with
     no extra wiring. */
  const mergedBusy = useMemo(() => mergeIntervals((attendees || []).flatMap((a) => {
    const { blocks, allDay } = attendeeBusy(a.id, allEvents, viewDate, excludeEventId);
    const off = offHourRanges((scheduleById && scheduleById.get(String(a.id))) || null, viewDate);
    if (allDay) return [[0, 1440]];
    return [...off, ...blocks.map((b) => [b.s, b.e])];
  })), [attKey, allEvents, dateKey(viewDate), excludeEventId, scheduleById]); // eslint-disable-line react-hooks/exhaustive-deps

  /* The search WINDOW is the union of everyone's working hours that day, instead of a hardcoded
     07:00-21:00. Narrower means fewer pointless candidates; wider (someone starts at 6am) means a
     real slot is not missed. Falls back to the old constants when nobody has a schedule. */
  const [winLo, winHi] = useMemo(() => {
    let lo = null; let hi = null;
    for (const a of (attendees || [])) {
      for (const [x, y] of workingRanges((scheduleById && scheduleById.get(String(a.id))) || null, viewDate)) {
        lo = lo == null ? x : Math.min(lo, x);
        hi = hi == null ? y : Math.max(hi, y);
      }
    }
    return (lo == null || hi == null || hi <= lo) ? [7 * 60, 21 * 60] : [lo, hi];
  }, [attKey, dateKey(viewDate), scheduleById]); // eslint-disable-line react-hooks/exhaustive-deps
  // a stable VALUE signature — same busy schedule, same string, no refetch
  const busyKey = JSON.stringify(mergedBusy);

  const fetchSuggest = useCallback(async () => {
    const myReq = ++reqRef.current;
    setAiLoading(true); setAiNote('');
    // `now_min` ONLY when the day being scheduled is today — it is what stops the suggester
    // proposing a slot that has already gone, and what lets it say "the day is over" instead of
    // blaming everyone's calendars.
    const nowD = new Date();
    const isToday = dateKey(viewDate) === dateKey(nowD);
    const r = await suggestSlots({
      date: dateKey(viewDate), duration_min: durMin, busy: mergedBusy,
      attendees: (attendees || []).map((a) => a.name || a.email || 'Member'),
      day_start_min: winLo, day_end_min: winHi,
      ...(isToday ? { now_min: nowD.getHours() * 60 + nowD.getMinutes() } : {}),
    });
    if (myReq !== reqRef.current) return;           // a newer request superseded this one
    setAiSlots(r.slots || []); setAiNote(r.note || ''); setAiLoading(false);
  }, [attendees, mergedBusy, viewDate, durMin, winLo, winHi]); // eslint-disable-line react-hooks/exhaustive-deps

  // clear stale slots/note immediately when attendees change (never show old "no free slot" message)
  useEffect(() => { setAiSlots([]); setAiNote(''); }, [attKey]);
  useEffect(() => {
    const t = setTimeout(fetchSuggest, 450);
    return () => clearTimeout(t);
  }, [attKey, dateKey(viewDate), durMin, busyKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const applySlot = (slot) => {
    const s = new Date(viewDate.getFullYear(), viewDate.getMonth(), viewDate.getDate(),
      Math.floor(slot.start_min / 60), slot.start_min % 60);
    const e = new Date(viewDate.getFullYear(), viewDate.getMonth(), viewDate.getDate(),
      Math.floor(slot.end_min / 60), slot.end_min % 60);
    onPickSlot(s, e);
  };

  const isToday = sameDay(viewDate, new Date());
  const anyConflict = conflictIds.size > 0;

  return (
    <div className={`cal-avail${compact ? ' cal-avail--compact' : ''}`}>
      {!compact ? (
        <div className="row between center cal-avail-hd">
          <div className="row center gap1">
            <IconButton variant="ghost" size="sm" icon="chevLeft" onClick={() => setViewDate(addDays(viewDate, -1))} aria-label="Previous day" />
            <span className="cal-avail-daylbl">{WEEKDAYS[viewDate.getDay()]}, {MONTHS_SHORT[viewDate.getMonth()]} {viewDate.getDate()}</span>
            <IconButton variant="ghost" size="sm" icon="chevRight" onClick={() => setViewDate(addDays(viewDate, 1))} aria-label="Next day" />
            {!isToday ? <Button variant="ghost" size="sm" onClick={() => setViewDate(startOfDay(new Date()))}>Today</Button> : null}
          </div>
          {/* only ever surface a PROBLEM — an all-clear pill on a slot the user just picked is noise */}
          {showSlot && anyConflict ? (
            <span className="status status--danger">
              <span className="dot dot--danger" />
              {`${conflictIds.size} conflict${conflictIds.size > 1 ? 's' : ''}`}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* the per-person timeline — hidden in compact mode (the main calendar grid already shows it) */}
      {!compact ? (
        <div className="cal-avail-tl">
          <div className="cal-avail-axis">
            {labelHours.map((h) => (
              <span key={h} className="cal-avail-axis-lbl" style={{ left: pct(h * 60) }}>
                {fmtTime(new Date(2000, 0, 1, h, 0))}
              </span>
            ))}
          </div>
          <div className="cal-avail-lanes">
            {lanes.map((ln) => (
              <div className="cal-avail-lane" key={ln.id}>
                <div className="cal-avail-lane-who" title={ln.email || ln.name}>
                  <UserAvatar user={{ id: ln.id, name: ln.name, email: ln.email, avatar: ln.avatar }} size={22} />
                  <span className="cal-avail-lane-nm">{ln.isMe ? 'You' : (ln.name || ln.email || 'Member')}</span>
                </div>
                <div className="cal-avail-lane-track">
                  {hours.map((h) => <span key={h} className="cal-avail-grid" style={{ left: pct(h * 60) }} />)}
                  {ln.allDay ? (
                    <span className="cal-avail-block cal-avail-block--allday" style={{ left: 0, width: '100%' }} title={`All day · ${ln.allDay}`} />
                  ) : ln.blocks.map((b, i) => (
                    <span key={i} className="cal-avail-block"
                      style={{ left: pct(b.s), width: `calc(${pct(b.e)} - ${pct(b.s)})`, background: b.color || ln.color }}
                      title={`${b.title} · ${fmtTime(new Date(2000, 0, 1, Math.floor(b.s / 60), b.s % 60))}–${fmtTime(new Date(2000, 0, 1, Math.floor(b.e / 60), b.e % 60))}`} />
                  ))}
                </div>
              </div>
            ))}
            {showSlot ? (
              <div className={`cal-avail-slot${anyConflict ? ' cal-avail-slot--conflict' : ''}`}
                style={{ left: pct(slotS), width: `calc(${pct(slotE)} - ${pct(slotS)})` }} />
            ) : null}
          </div>
        </div>
      ) : null}

      {/* compact mode shows just a one-line free/conflict status above the AI suggestions */}
      {compact && showSlot && anyConflict ? (
        <span className="status status--danger cal-avail-compact-status">
          <span className="dot dot--danger" />
          {`${conflictIds.size} conflict${conflictIds.size > 1 ? 's' : ''} at this time`}
        </span>
      ) : null}

      {/* AI suggestions */}
      <div className="cal-avail-ai">
        <div className="row between center cal-avail-ai-hd">
          <span className="cal-avail-ai-title"><Icon name="ai" size={13} /> Suggested times</span>
          <button type="button" className="cal-avail-ai-refresh" onClick={fetchSuggest} disabled={aiLoading} aria-label="Refresh suggestions">
            {aiLoading ? 'Finding…' : 'Refresh'}
          </button>
        </div>
        {aiLoading ? (
          /* the same box + row geometry as the loaded state, so the panel never reflows
             when the suggestions land — placeholders only, never interactive */
          <div className="cal-avail-slotbox" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="cal-avail-slotrow cal-avail-slotrow--skel">
                <span className="skel cal-avail-skel-radio" />
                <span className="cal-avail-slot-main"><span className="skel cal-avail-skel-bar" /></span>
              </div>
            ))}
          </div>
        ) : aiSlots.length ? (
          <div className="cal-avail-slotbox" role="radiogroup" aria-label="Suggested times">
            {aiSlots.map((s, i) => (
              <label key={i} className={`cal-avail-slotrow${pickedSlot === i ? ' is-picked' : ''}`} title={s.reason || undefined}>
                <input type="radio" name="cal-avail-slot" className="cal-avail-radio" checked={pickedSlot === i}
                  onChange={() => { setPickedSlot(i); applySlot(s); }} />
                <span className="cal-avail-slot-main">
                  <b>{s.label}</b>
                  {s.reason ? <small className="muted faint">{s.reason}</small> : null}
                </span>
              </label>
            ))}
          </div>
        ) : (
          <div className="muted faint cal-avail-ai-empty">{aiNote || ((attendees || []).length <= 1 ? '' : 'No free slot fits everyone on this day — try another date or a shorter meeting.')}</div>
        )}
      </div>
    </div>
  );
}
