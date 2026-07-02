'use client';

/* InlineScheduler — the meeting/event composer that lives in the LEFT PANEL (replaces the old modal).
   Title, date/time, video-meeting + initiative, location, color, notifications, description, plus the
   embedded AvailabilityPanel (everyone's schedule + AI suggested times). Guests are the "Meet with"
   people (passed in), so adding someone shows their calendar AND invites them. start/end are CONTROLLED
   by CalendarPage so the main grid can draw + drive the proposed slot. */
import { useState, useRef, useEffect, useMemo } from 'react';
import Dropdown from '@/components/ui/Dropdown';
import Avatar from '@/lib/avatars';
import { confirmDialog } from '@/lib/notify';
import { openMeeting } from '@/lib/meetingsApi';
import AvailabilityPanel from './AvailabilityPanel';
import {
  WEEKDAYS, MONTHS, MONTHS_SHORT, EVENT_COLORS, pad2, sameDay, addDays, addMonths,
  startOfMonth, startOfDay, dateKey, fmtTime,
} from './calUtils';

function DateField({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => startOfMonth(value || new Date()));
  const ref = useRef(null);
  useEffect(() => { if (open) setView(startOfMonth(value || new Date())); }, [open, value]);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const label = value ? `${WEEKDAYS[value.getDay()]}, ${MONTHS_SHORT[value.getMonth()]} ${value.getDate()}` : 'Pick a date';
  const y = view.getFullYear(); const m = view.getMonth();
  const first = new Date(y, m, 1).getDay();
  const cells = Array.from({ length: 42 }, (_, i) => new Date(y, m, 1 - first + i));
  const today = new Date();
  return (
    <div className="cal-datefield" ref={ref}>
      <button type="button" className="cal-pillbtn" onClick={() => setOpen((o) => !o)}>{label}</button>
      {open ? (
        <div className="cal-pop cal-datepop" role="dialog">
          <div className="cal-datepop-hd">
            <button type="button" className="cal-iconbtn" onClick={() => setView(addMonths(view, -1))} aria-label="Previous month"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M10 3 5 8l5 5" /></svg></button>
            <span className="cal-datepop-title">{MONTHS[m]} {y}</span>
            <button type="button" className="cal-iconbtn" onClick={() => setView(addMonths(view, 1))} aria-label="Next month"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M6 3l5 5-5 5" /></svg></button>
          </div>
          <div className="cal-datepop-dow">{WEEKDAYS.map((d) => <span key={d}>{d[0]}</span>)}</div>
          <div className="cal-datepop-grid">
            {cells.map((d, i) => (
              <button type="button" key={i}
                className={`cal-datepop-cell${d.getMonth() !== m ? ' out' : ''}${sameDay(d, value) ? ' sel' : ''}${sameDay(d, today) ? ' today' : ''}`}
                onClick={() => { onChange(d); setOpen(false); }}>{d.getDate()}</button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const TIME_OPTS = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4); const mn = (i % 4) * 15;
  return { value: `${pad2(h)}:${pad2(mn)}`, label: fmtTime(new Date(2000, 0, 1, h, mn)) };
});
const REPEAT_OPTS = [
  { value: 'none', label: 'Does not repeat' }, { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' },
];
const BUSY_OPTS = [{ value: 'busy', label: 'Busy' }, { value: 'free', label: 'Free' }];
const NOTIF_UNIT = [{ value: 'minutes', label: 'min' }, { value: 'hours', label: 'hours' }, { value: 'days', label: 'days' }];
const UNIT_MIN = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };
function minutesToUnit(min) {
  for (const u of ['days', 'hours']) { if (min && min % UNIT_MIN[u] === 0) return { n: min / UNIT_MIN[u], unit: u }; }
  return { n: min, unit: 'minutes' };
}
const timeVal = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
function setTimeOn(d, hhmm) { const [h, mn] = hhmm.split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, mn); }

const I = {
  clock: <><circle cx="10" cy="10" r="7.2" /><path d="M10 5.8V10l3 2" /></>,
  pin: <><path d="M10 18s6-5.3 6-10A6 6 0 0 0 4 8c0 4.7 6 10 6 10Z" /><circle cx="10" cy="8" r="2.2" /></>,
  bell: <><path d="M5.5 8a4.5 4.5 0 0 1 9 0c0 4 1.7 5.2 1.7 5.2H3.8S5.5 12 5.5 8Z" /><path d="M8.4 16a1.8 1.8 0 0 0 3.2 0" /></>,
  align: <><path d="M3.5 6h13M3.5 10h13M3.5 14h9" /></>,
  cam: <><rect x="3" y="6" width="9.5" height="8" rx="1.6" /><path d="M12.5 9l4-2.2v6.4l-4-2.2Z" /></>,
  palette: <><circle cx="10" cy="10" r="7" /><circle cx="7" cy="8" r="0.9" fill="currentColor" stroke="none" /><circle cx="10.5" cy="6.6" r="0.9" fill="currentColor" stroke="none" /><circle cx="13.3" cy="9" r="0.9" fill="currentColor" stroke="none" /></>,
};
function Ico({ k }) {
  return <svg className="cal-ev-ico" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[k]}</svg>;
}

export default function InlineScheduler({
  draft, start, end, onTime, people, me, allEvents, initiativeOpts, members, myId, onRsvp, onSave, onCancel, onDelete, saving,
}) {
  const ev = draft || {};
  const isNew = !ev.id;
  const [title, setTitle] = useState(ev.title || '');
  const [allDay, setAllDay] = useState(!!ev.all_day);
  const [recurrence, setRecurrence] = useState(ev.recurrence || 'none');
  const [color, setColor] = useState(ev.color || EVENT_COLORS[0].hex);
  const [location, setLocation] = useState(ev.location || '');
  const [description, setDescription] = useState(ev.description || '');
  const [busy, setBusy] = useState(ev.busy === false ? 'free' : 'busy');
  const [isMeeting, setIsMeeting] = useState(!!ev.is_meeting);
  const [initiativeId, setInitiativeId] = useState(ev.initiative_id || '');
  const [notifs, setNotifs] = useState(() => {
    const n = Array.isArray(ev.notifications) && ev.notifications.length ? ev.notifications : [{ method: 'notification', minutes: 30 }];
    return n.map((x) => ({ method: x.method || 'notification', ...minutesToUnit(x.minutes ?? 30) }));
  });
  const [colorOpen, setColorOpen] = useState(false);
  const [showMore, setShowMore] = useState(false);   // progressive disclosure — a fresh event stays compact (dummy parity)
  const colorRef = useRef(null);
  const titleRef = useRef(null);
  useEffect(() => { if (titleRef.current) titleRef.current.focus(); }, []);
  useEffect(() => {
    if (!colorOpen) return undefined;
    const h = (e) => { if (colorRef.current && !colorRef.current.contains(e.target)) setColorOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [colorOpen]);

  // controlled start/end (CalendarPage owns them so the grid mirrors the proposed slot)
  const changeStartDate = (d) => { const delta = startOfDay(d) - startOfDay(start); const days = Math.round(delta / 86400000); onTime(addDays(start, days), addDays(end, days)); };
  const changeStartTime = (hhmm) => { const ns = setTimeOn(start, hhmm); const dur = end - start; onTime(ns, new Date(ns.getTime() + Math.max(0, dur))); };
  const changeEndTime = (hhmm) => { let ne = setTimeOn(end, hhmm); if (ne <= start) ne = new Date(start.getTime() + 900000); onTime(start, ne); };
  const setAllDayFlag = (v) => setAllDay(v);

  const attendees = useMemo(() => {
    const list = [];
    if (me) list.push({ id: String(me.id), name: me.name, email: me.email, avatar: me.avatar, color: EVENT_COLORS[0].hex, isMe: true });
    (people || []).forEach((p) => list.push({ id: String(p.id), name: p.name, email: p.email, avatar: p.avatar, color: p.color, isMe: false }));
    return list;
  }, [me, people]);

  const addNotif = () => setNotifs([...notifs, { method: 'notification', n: 10, unit: 'minutes' }]);
  const patchNotif = (i, patch) => setNotifs(notifs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const buildPayload = () => {
    const s = allDay ? startOfDay(start) : start;
    const e = allDay ? startOfDay(end) : end;
    const guests = (people || []).map((p) => ({ user_id: String(p.id), name: p.name || '', email: p.email || '', role: p.role || 'guest' }));
    return {
      title: title.trim(),
      start: allDay ? dateKey(s) : `${dateKey(s)}T${pad2(s.getHours())}:${pad2(s.getMinutes())}:00`,
      end: allDay ? dateKey(e) : `${dateKey(e)}T${pad2(e.getHours())}:${pad2(e.getMinutes())}:00`,
      all_day: allDay, color, location: location.trim(), description,
      guests, busy: busy === 'busy', visibility: 'default', recurrence,
      out_of_office: !!ev.out_of_office,   // carried from the "Out of office" preset — drives auto-decline
      is_meeting: isMeeting,
      initiative_id: isMeeting ? (initiativeId || '') : '',
      initiative_name: isMeeting && initiativeId ? (initiativeOpts.find((o) => o.value === initiativeId)?.label || '') : '',
      notifications: notifs.map((x) => ({ method: x.method, minutes: Math.max(0, Math.round((x.n || 0) * UNIT_MIN[x.unit || 'minutes'])) })),
    };
  };

  const colorName = EVENT_COLORS.find((c) => c.hex === color)?.name || 'Color';
  // Progressive disclosure (dummy parity): a fresh, guest-less event shows a compact form
  // (title · date · time · all-day · repeat · availability) + a "More options" button. The
  // video/location/color/reminders/description reveal once you expand, add a guest, or edit.
  const moreShown = showMore || !isNew || (people || []).length > 0;

  // DETAIL view — 'rsvp' (you're an invited guest: see everything + respond Going? + join) or 'view'
  // (another person's overlaid event, look only). Mirrors the Google-Calendar event card.
  if (ev._readOnly) {
    const rsvpMode = ev._mode === 'rsvp';
    const ownerName = (ev.organizer && ev.organizer.name) || (ev._owner && ev._owner.name) || 'Someone';
    const dateLabel = start ? `${WEEKDAYS[start.getDay()]}, ${MONTHS[start.getMonth()]} ${start.getDate()}` : '';
    const timeLabel = ev.all_day ? 'All day' : `${fmtTime(start)} – ${fmtTime(end)}`;
    const byId = new Map((members || []).map((m) => [String(m.id), m]));
    const rsvps = ev.rsvps && typeof ev.rsvps === 'object' ? ev.rsvps : {};
    const myStatus = rsvps[String(myId)] || 'pending';
    // build the attendee list: organizer first, then guests (deduped), with avatar + RSVP badge
    const org = ev.organizer && ev.organizer.id ? ev.organizer : null;
    const seen = new Set();
    const attendees = [];
    if (org) { attendees.push({ id: String(org.id), name: org.name || org.email, email: org.email, role: 'organizer' }); seen.add(String(org.id)); }
    (Array.isArray(ev.guests) ? ev.guests : []).forEach((g) => {
      const uid = String(g.user_id || '');
      if (!uid || seen.has(uid)) return;
      seen.add(uid);
      attendees.push({ id: uid, name: g.name || (byId.get(uid) || {}).name || g.email, email: g.email || (byId.get(uid) || {}).email, role: g.role === 'required' ? 'required' : 'guest' });
    });
    const statusOf = (a) => (a.role === 'organizer' ? 'accepted' : (rsvps[a.id] || 'pending'));
    const yes = attendees.filter((a) => statusOf(a) === 'accepted').length;
    const no = attendees.filter((a) => statusOf(a) === 'declined').length;
    const maybe = attendees.filter((a) => statusOf(a) === 'maybe').length;
    const badge = (st) => ({
      accepted: { d: 'M4 8.5l2.5 2.5L12 5', bg: '#0b8043' },
      declined: { d: 'M5 5l6 6M11 5l-6 6', bg: '#d93025' },
      maybe: { d: 'M6 6a2 2 0 1 1 2.6 1.9c-.6.2-.6.6-.6 1.1M8 12h.01', bg: '#f4b400' },
    }[st]);

    return (
      <div className="cal-sched">
        <div className="cal-sched-top">
          <span className="cal-sched-ttl">{rsvpMode ? 'Invitation' : 'Event details'}</span>
          <button type="button" className="cal-btn-ghost" onClick={onCancel}>Close</button>
        </div>
        <div className="cal-sched-readtitle"><span className="cal-dot" style={{ background: ev.color }} />{ev.title || '(no title)'}</div>
        <div className="cal-sched-readmeta">{dateLabel}<br />{timeLabel}</div>

        {ev.is_meeting ? (
          <button type="button" className="cal-meet-join" onClick={() => openMeeting(ev.id)}>
            <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="6" width="9.5" height="8" rx="1.6" /><path d="M12.5 9l4-2.2v6.4l-4-2.2Z" /></svg>
            {ev.meeting_state === 'live' ? 'Join now' : 'Join meeting'}
          </button>
        ) : null}

        {/* Going? — only when YOU are an invited guest */}
        {rsvpMode ? (
          <div className="cal-rsvp">
            <span className="cal-rsvp-q">Going?</span>
            <div className="cal-rsvp-btns">
              {[['accepted', 'Yes'], ['declined', 'No'], ['maybe', 'Maybe']].map(([st, lbl]) => (
                <button type="button" key={st} className={`cal-rsvp-btn${myStatus === st ? ` on ${st}` : ''}`}
                  onClick={() => onRsvp && onRsvp(ev.id, st)}>{lbl}</button>
              ))}
            </div>
          </div>
        ) : null}

        {ev.location ? <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Location</span><span>{ev.location}</span></div> : null}

        {attendees.length ? (
          <div className="cal-guests-block">
            <div className="cal-guests-sum">{attendees.length} guest{attendees.length > 1 ? 's' : ''}{(yes || no || maybe) ? ` · ${yes} yes${no ? ` · ${no} no` : ''}${maybe ? ` · ${maybe} maybe` : ''}` : ''}</div>
            {attendees.map((a) => {
              const st = statusOf(a);
              const b = badge(st);
              return (
                <div className="cal-guest-line" key={a.id}>
                  <span className="cal-guest-av-wrap">
                    <Avatar id={(byId.get(a.id) || {}).avatar} seed={a.email || a.id} size={24} />
                    {b ? <span className="cal-guest-badge" style={{ background: b.bg }}><svg viewBox="0 0 16 16" width="9" height="9" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d={b.d} /></svg></span> : null}
                  </span>
                  <span className="cal-guest-info">
                    <span className="cal-guest-nm">{a.name || a.email || 'Member'}{a.id === String(myId) ? ' (you)' : ''}</span>
                    <span className="cal-guest-rl">{a.role === 'organizer' ? 'Organizer' : (a.role === 'required' ? 'Required' : 'Optional')}</span>
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}

        {ev.description ? <div className="cal-sched-readrow"><span className="cal-sched-readlbl">Notes</span><span style={{ whiteSpace: 'pre-wrap' }}>{ev.description}</span></div> : null}
        {!rsvpMode ? <div className="cal-sched-readnote">This is <b>{ownerName}</b>’s event — view only.</div> : null}
      </div>
    );
  }

  return (
    <div className="cal-sched">
      <div className="cal-sched-top">
        <span className="cal-sched-ttl">{isNew ? (isMeeting ? 'New meeting' : 'New event') : 'Edit event'}</span>
      </div>

      <input ref={titleRef} className="cal-sched-title" placeholder="Add title" value={title}
        onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onSave(buildPayload()); }} />

      <div className="cal-sched-field">
        <span className="cal-sched-accent" style={{ background: color }} />
        <div className="cal-sched-when">
          <DateField value={start} onChange={changeStartDate} />
          {!allDay ? (
            <div className="cal-sched-times">
              <Dropdown className="cal-time-dd" value={timeVal(start)} onChange={changeStartTime} options={TIME_OPTS} ariaLabel="Start time" />
              <span className="cal-when-to">to</span>
              <Dropdown className="cal-time-dd" value={timeVal(end)} onChange={changeEndTime} options={TIME_OPTS} ariaLabel="End time" />
            </div>
          ) : null}
        </div>
      </div>
      <div className="cal-sched-opts">
        <label className="cal-check"><input type="checkbox" checked={allDay} onChange={(e) => setAllDayFlag(e.target.checked)} /><span>All day</span></label>
        <Dropdown className="cal-repeat-dd" value={recurrence} onChange={setRecurrence} options={REPEAT_OPTS} ariaLabel="Repeat" />
      </div>

      {/* AI SUGGESTED TIMES — right after the "Meet with" people (only once you've added someone) */}
      {(people || []).length > 0 ? (
        <div className="cal-sched-avail">
          <AvailabilityPanel attendees={attendees} allEvents={allEvents} excludeEventId={ev.id}
            start={start} end={end} onPickSlot={(s, e) => onTime(s, e)} compact />
        </div>
      ) : null}

      {moreShown ? (
      <>
      <div className="cal-sched-div" />

      {/* video meeting */}
      <div className="cal-sched-field">
        <Ico k="cam" />
        <div className="cal-meet-block">
          <label className="cal-check cal-meet-toggle"><input type="checkbox" checked={isMeeting} onChange={(e) => setIsMeeting(e.target.checked)} /><span>Video meeting</span></label>
          {isMeeting ? (
            <div className="cal-meet-panel">
              {!isNew ? (
                <button type="button" className="cal-meet-join" onClick={() => openMeeting(ev.id)}>
                  <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="6" width="9.5" height="8" rx="1.6" /><path d="M12.5 9l4-2.2v6.4l-4-2.2Z" /></svg>
                  Join meeting now
                </button>
              ) : null}
              <div className="cal-meet-init">
                <span className="cal-meet-init-lbl">Initiative</span>
                <Dropdown className="cal-meet-init-dd" value={initiativeId || ''} onChange={setInitiativeId}
                  options={[{ value: '', label: 'None — anyone in workspace can join' }, ...(initiativeOpts || [])]} ariaLabel="Link an initiative" />
              </div>
              {initiativeId ? <div className="cal-meet-note">The initiative’s owner/assignee is added as a <b>required</b> guest; the transcript stays private to attendees.</div> : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="cal-sched-div" />

      <div className="cal-sched-field">
        <Ico k="pin" />
        <input className="cal-field-input" placeholder="Add location" value={location} onChange={(e) => setLocation(e.target.value)} />
      </div>

      <div className="cal-sched-field">
        <Ico k="palette" />
        <div className="cal-meta-row">
          <div className="cal-colorpick" ref={colorRef}>
            <button type="button" className="cal-pillbtn cal-color-btn" onClick={() => setColorOpen((o) => !o)}><span className="cal-dot" style={{ background: color }} />{colorName}</button>
            {colorOpen ? (
              <div className="cal-pop cal-colorpop" role="menu">
                {EVENT_COLORS.map((c) => (
                  <button type="button" key={c.hex} className={`cal-swatch${c.hex === color ? ' sel' : ''}`} title={c.name} style={{ background: c.hex }} onClick={() => { setColor(c.hex); setColorOpen(false); }} aria-label={c.name}>
                    {c.hex === color ? <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <Dropdown className="cal-busy-dd" value={busy} onChange={setBusy} options={BUSY_OPTS} ariaLabel="Busy or free" />
        </div>
      </div>

      <div className="cal-sched-field cal-field--top">
        <Ico k="bell" />
        <div className="cal-notifs">
          {notifs.map((n, i) => (
            <div className="cal-notif-row" key={i}>
              <input className="cal-notif-num" type="number" min="0" value={n.n} onChange={(e) => patchNotif(i, { n: Math.max(0, Number(e.target.value) || 0) })} />
              <Dropdown className="cal-notif-unit" value={n.unit} onChange={(v) => patchNotif(i, { unit: v })} options={NOTIF_UNIT} ariaLabel="Notification unit" />
              <span className="cal-notif-before">before</span>
              <button type="button" className="cal-mini-x" onClick={() => setNotifs(notifs.filter((_, j) => j !== i))} aria-label="Remove">×</button>
            </div>
          ))}
          <button type="button" className="cal-addbtn" onClick={addNotif}>Add notification</button>
        </div>
      </div>

      <div className="cal-sched-field cal-field--top">
        <Ico k="align" />
        <textarea className="cal-desc" placeholder="Add description" value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      </>
      ) : (
        <button type="button" className="cal-morebtn" onClick={() => setShowMore(true)}>
          More options
          <svg className="cal-chev" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6l4 4 4-4" /></svg>
        </button>
      )}

      {/* actions at the BOTTOM of the panel (sticky so Save is always reachable) */}
      <div className="cal-sched-footer">
        {!isNew && onDelete ? (
          <button type="button" className="cal-btn-ghost cal-btn-danger" onClick={async () => { if (await confirmDialog('Delete this event?', { title: 'Delete event', confirmLabel: 'Delete', danger: true })) onDelete(); }}>Delete</button>
        ) : null}
        <span className="cal-sched-footer-sp" />
        <button type="button" className="cal-btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="button" className="cal-btn-primary" onClick={() => onSave(buildPayload())} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}
