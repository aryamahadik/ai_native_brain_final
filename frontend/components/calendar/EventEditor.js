'use client';

import { useState, useRef, useEffect, useMemo } from 'react';
import Dropdown from '@/components/ui/Dropdown';
import { confirmDialog } from '@/lib/notify';
import {
  WEEKDAYS, MONTHS, MONTHS_SHORT, EVENT_COLORS, pad2, sameDay, addDays, addMonths,
  startOfMonth, startOfDay, dateKey, fmtTime,
} from './calUtils';

// ── icons ────────────────────────────────────────────────────────────────────
const I = {
  close: <path d="M5 5l10 10M15 5L5 15" />,
  clock: <><circle cx="10" cy="10" r="7.2" /><path d="M10 5.8V10l3 2" /></>,
  pin: <><path d="M10 18s6-5.3 6-10A6 6 0 0 0 4 8c0 4.7 6 10 6 10Z" /><circle cx="10" cy="8" r="2.2" /></>,
  bell: <><path d="M5.5 8a4.5 4.5 0 0 1 9 0c0 4 1.7 5.2 1.7 5.2H3.8S5.5 12 5.5 8Z" /><path d="M8.4 16a1.8 1.8 0 0 0 3.2 0" /></>,
  users: <><circle cx="7.5" cy="7" r="2.6" /><path d="M3 16c0-2.5 2-4 4.5-4S12 13.5 12 16" /><path d="M13 5.4a2.6 2.6 0 0 1 0 4.6M14 16c0-1.7-.6-3-1.6-3.6" /></>,
  align: <><path d="M3.5 6h13M3.5 10h13M3.5 14h9" /></>,
  cam: <><rect x="3" y="6" width="9.5" height="8" rx="1.6" /><path d="M12.5 9l4-2.2v6.4l-4-2.2Z" /></>,
  trash: <><path d="M4.5 6h11M8 6V4.6A1 1 0 0 1 9 3.6h2a1 1 0 0 1 1 1V6M6 6l.7 9a1 1 0 0 0 1 1h4.6a1 1 0 0 0 1-1L15 6" /></>,
  busy: <><rect x="4" y="6" width="12" height="9" rx="1.5" /><path d="M7 6V4.5h6V6" /></>,
  palette: <><circle cx="10" cy="10" r="7" /><circle cx="7" cy="8" r="0.9" fill="currentColor" stroke="none" /><circle cx="10.5" cy="6.6" r="0.9" fill="currentColor" stroke="none" /><circle cx="13.3" cy="9" r="0.9" fill="currentColor" stroke="none" /></>,
};
function Ico({ k, s = 18 }) {
  return <svg className="cal-ev-ico" viewBox="0 0 20 20" width={s} height={s} fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[k]}</svg>;
}

// ── a compact themed date-picker popover (no OS popup) ─────────────────────────
function DateField({ value, onChange, ariaLabel }) {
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
      <button type="button" className="cal-pillbtn" onClick={() => setOpen((o) => !o)} aria-label={ariaLabel}>{label}</button>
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

// 15-minute time slots → themed Dropdown options
const TIME_OPTS = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4); const mn = (i % 4) * 15;
  const d = new Date(2000, 0, 1, h, mn);
  return { value: `${pad2(h)}:${pad2(mn)}`, label: fmtTime(d) };
});

const REPEAT_OPTS = [
  { value: 'none', label: 'Does not repeat' }, { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' },
];
const VIS_OPTS = [{ value: 'default', label: 'Default visibility' }, { value: 'public', label: 'Public' }, { value: 'private', label: 'Private' }];
const BUSY_OPTS = [{ value: 'busy', label: 'Busy' }, { value: 'free', label: 'Free' }];
const NOTIF_METHOD = [{ value: 'notification', label: 'Notification' }, { value: 'email', label: 'Email' }];
const NOTIF_UNIT = [{ value: 'minutes', label: 'minutes' }, { value: 'hours', label: 'hours' }, { value: 'days', label: 'days' }, { value: 'weeks', label: 'weeks' }];

const UNIT_MIN = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };
function minutesToUnit(min) {
  for (const u of ['weeks', 'days', 'hours']) { if (min && min % UNIT_MIN[u] === 0) return { n: min / UNIT_MIN[u], unit: u }; }
  return { n: min, unit: 'minutes' };
}

const timeVal = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
function setTimeOn(d, hhmm) { const [h, mn] = hhmm.split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, mn); }

export default function EventEditor({ event, onSave, onDelete, onClose, saving }) {
  const isNew = !event?.id;
  const init = useMemo(() => {
    const s = event?._start ? new Date(event._start) : (event?.start ? new Date(event.start) : new Date());
    const e = event?._end ? new Date(event._end) : (event?.end ? new Date(event.end) : new Date(s.getTime() + 3600000));
    return { s, e };
  }, [event]);

  const [title, setTitle] = useState(event?.title || '');
  const [start, setStart] = useState(init.s);
  const [end, setEnd] = useState(init.e);
  const [allDay, setAllDay] = useState(!!event?.all_day);
  const [recurrence, setRecurrence] = useState(event?.recurrence || 'none');
  const [color, setColor] = useState(event?.color || EVENT_COLORS[0].hex);
  const [location, setLocation] = useState(event?.location || '');
  const [description, setDescription] = useState(event?.description || '');
  const [busy, setBusy] = useState(event?.busy === false ? 'free' : 'busy');
  const [visibility, setVisibility] = useState(event?.visibility || 'default');
  const [meet, setMeet] = useState(!!event?.meet_link);
  const [meetLink] = useState(event?.meet_link || '');
  const [guests, setGuests] = useState(Array.isArray(event?.guests) ? event.guests : []);
  const [guestInput, setGuestInput] = useState('');
  const [notifs, setNotifs] = useState(() => {
    const n = Array.isArray(event?.notifications) && event.notifications.length ? event.notifications : [{ method: 'notification', minutes: 30 }];
    return n.map((x) => ({ method: x.method || 'notification', ...minutesToUnit(x.minutes ?? 30) }));
  });
  const [colorOpen, setColorOpen] = useState(false);
  const colorRef = useRef(null);
  const titleRef = useRef(null);
  useEffect(() => { if (isNew && titleRef.current) titleRef.current.focus(); }, [isNew]);
  useEffect(() => {
    if (!colorOpen) return undefined;
    const h = (e) => { if (colorRef.current && !colorRef.current.contains(e.target)) setColorOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [colorOpen]);

  // changing the START shifts the END to keep the duration (Google-Calendar behavior)
  const changeStartDate = (d) => { const delta = startOfDay(d) - startOfDay(start); setStart(addDays(start, Math.round(delta / 86400000))); setEnd(addDays(end, Math.round(delta / 86400000))); };
  const changeStartTime = (hhmm) => { const ns = setTimeOn(start, hhmm); const dur = end - start; setStart(ns); setEnd(new Date(ns.getTime() + Math.max(0, dur))); };
  const changeEndDate = (d) => { let ne = setTimeOn(d, timeVal(end)); if (ne < start) ne = new Date(start.getTime() + 1800000); setEnd(ne); };
  const changeEndTime = (hhmm) => { let ne = setTimeOn(end, hhmm); if (ne <= start) ne = new Date(start.getTime() + 900000); setEnd(ne); };

  const addGuest = () => {
    const v = guestInput.trim();
    if (!v) return;
    if (!guests.some((g) => (g.email || '').toLowerCase() === v.toLowerCase())) setGuests([...guests, { email: v, name: '' }]);
    setGuestInput('');
  };
  const addNotif = () => setNotifs([...notifs, { method: 'notification', n: 10, unit: 'minutes' }]);
  const patchNotif = (i, patch) => setNotifs(notifs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const buildPayload = () => {
    const s = allDay ? startOfDay(start) : start;
    const e = allDay ? startOfDay(end) : end;
    return {
      title: title.trim(),
      start: allDay ? dateKey(s) : `${dateKey(s)}T${pad2(s.getHours())}:${pad2(s.getMinutes())}:00`,
      end: allDay ? dateKey(e) : `${dateKey(e)}T${pad2(e.getHours())}:${pad2(e.getMinutes())}:00`,
      all_day: allDay, color, location: location.trim(), description,
      guests, busy: busy === 'busy', visibility, recurrence,
      meet, meet_link: meet ? meetLink : '',
      notifications: notifs.map((x) => ({ method: x.method, minutes: Math.max(0, Math.round((x.n || 0) * UNIT_MIN[x.unit || 'minutes'])) })),
    };
  };

  const doDelete = async () => {
    const ok = await confirmDialog('Delete this event?', { title: 'Delete event', confirmLabel: 'Delete', danger: true });
    if (ok) onDelete();
  };

  const colorName = EVENT_COLORS.find((c) => c.hex === color)?.name || 'Color';

  return (
    <div className="cal-modal-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cal-modal" role="dialog" aria-label={isNew ? 'Create event' : 'Edit event'}>
        <div className="cal-modal-top">
          <button type="button" className="cal-iconbtn cal-modal-x" onClick={onClose} aria-label="Close"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">{I.close}</svg></button>
          <div className="cal-modal-actions">
            {!isNew ? <button type="button" className="cal-btn-ghost" onClick={doDelete}><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{I.trash}</svg>Delete</button> : null}
            <button type="button" className="cal-btn-primary" onClick={() => onSave(buildPayload())} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>

        <div className="cal-modal-body">
          <input ref={titleRef} className="cal-title-input" placeholder="Add title" value={title}
            onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onSave(buildPayload()); }} />

          {/* date / time row */}
          <div className="cal-row cal-when">
            <span className="cal-when-accent" style={{ background: color }} />
            <div className="cal-when-fields">
              <DateField value={start} onChange={changeStartDate} ariaLabel="Start date" />
              {!allDay ? <Dropdown className="cal-time-dd" value={timeVal(start)} onChange={changeStartTime} options={TIME_OPTS} ariaLabel="Start time" /> : null}
              <span className="cal-when-to">to</span>
              {!allDay ? <Dropdown className="cal-time-dd" value={timeVal(end)} onChange={changeEndTime} options={TIME_OPTS} ariaLabel="End time" /> : null}
              <DateField value={end} onChange={changeEndDate} ariaLabel="End date" />
            </div>
          </div>
          <div className="cal-row cal-when-opts">
            <label className="cal-check"><input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /><span>All day</span></label>
            <Dropdown className="cal-repeat-dd" value={recurrence} onChange={setRecurrence} options={REPEAT_OPTS} ariaLabel="Repeat" />
          </div>

          <div className="cal-divider" />

          {/* Google Meet */}
          <div className="cal-field">
            <Ico k="cam" />
            {meet ? (
              <div className="cal-meet-on">
                <span className="cal-meet-link">{meetLink || 'Google Meet — link added on save'}</span>
                <button type="button" className="cal-mini-x" onClick={() => setMeet(false)} aria-label="Remove Meet">×</button>
              </div>
            ) : (
              <button type="button" className="cal-addbtn cal-meet-add" onClick={() => setMeet(true)}>Add Google Meet video conferencing</button>
            )}
          </div>

          {/* location */}
          <div className="cal-field">
            <Ico k="pin" />
            <input className="cal-field-input" placeholder="Add location" value={location} onChange={(e) => setLocation(e.target.value)} />
          </div>

          {/* notifications */}
          <div className="cal-field cal-field--top">
            <Ico k="bell" />
            <div className="cal-notifs">
              {notifs.map((n, i) => (
                <div className="cal-notif-row" key={i}>
                  <Dropdown className="cal-notif-method" value={n.method} onChange={(v) => patchNotif(i, { method: v })} options={NOTIF_METHOD} ariaLabel="Notification method" />
                  <input className="cal-notif-num" type="number" min="0" value={n.n} onChange={(e) => patchNotif(i, { n: Math.max(0, Number(e.target.value) || 0) })} />
                  <Dropdown className="cal-notif-unit" value={n.unit} onChange={(v) => patchNotif(i, { unit: v })} options={NOTIF_UNIT} ariaLabel="Notification unit" />
                  <button type="button" className="cal-mini-x" onClick={() => setNotifs(notifs.filter((_, j) => j !== i))} aria-label="Remove notification">×</button>
                </div>
              ))}
              <button type="button" className="cal-addbtn" onClick={addNotif}>Add notification</button>
            </div>
          </div>

          {/* color · busy · visibility */}
          <div className="cal-field">
            <Ico k="palette" />
            <div className="cal-meta-row">
              <div className="cal-colorpick" ref={colorRef}>
                <button type="button" className="cal-pillbtn cal-color-btn" onClick={() => setColorOpen((o) => !o)}>
                  <span className="cal-dot" style={{ background: color }} />{colorName}
                </button>
                {colorOpen ? (
                  <div className="cal-pop cal-colorpop" role="menu">
                    {EVENT_COLORS.map((c) => (
                      <button type="button" key={c.hex} className={`cal-swatch${c.hex === color ? ' sel' : ''}`} title={c.name}
                        style={{ background: c.hex }} onClick={() => { setColor(c.hex); setColorOpen(false); }} aria-label={c.name}>
                        {c.hex === color ? <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <Dropdown className="cal-busy-dd" value={busy} onChange={setBusy} options={BUSY_OPTS} ariaLabel="Busy or free" />
              <Dropdown className="cal-vis-dd" value={visibility} onChange={setVisibility} options={VIS_OPTS} ariaLabel="Visibility" />
            </div>
          </div>

          {/* description */}
          <div className="cal-field cal-field--top">
            <Ico k="align" />
            <textarea className="cal-desc" placeholder="Add description" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          <div className="cal-divider" />

          {/* guests */}
          <div className="cal-field cal-field--top">
            <Ico k="users" />
            <div className="cal-guests">
              <input className="cal-field-input" placeholder="Add guests (email)" value={guestInput}
                onChange={(e) => setGuestInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addGuest(); } }}
                onBlur={addGuest} />
              {guests.length ? (
                <div className="cal-guest-list">
                  {guests.map((g, i) => (
                    <span className="cal-guest-chip" key={i}>
                      <span className="cal-guest-av" style={{ background: EVENT_COLORS[i % EVENT_COLORS.length].hex }}>{(g.name || g.email || '?').slice(0, 1).toUpperCase()}</span>
                      <span className="cal-guest-email">{g.name || g.email}</span>
                      <button type="button" className="cal-mini-x" onClick={() => setGuests(guests.filter((_, j) => j !== i))} aria-label="Remove guest">×</button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
