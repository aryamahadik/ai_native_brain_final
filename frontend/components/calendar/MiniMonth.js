'use client';

/* MiniMonth — the compact month grid in the left panel (Google-Calendar-style). Navigates the main
   view: clicking a day moves the cursor; the days inside the visible main-view range get a soft pill. */
import { useState, useEffect } from 'react';
import { WEEKDAYS, MONTHS, addMonths, addDays, startOfMonth, startOfDay, sameDay } from './calUtils';

export default function MiniMonth({ value, onPick, rangeStart, rangeEnd }) {
  const [view, setView] = useState(() => startOfMonth(value || new Date()));
  useEffect(() => { setView(startOfMonth(value || new Date())); }, [value && value.getFullYear(), value && value.getMonth()]); // eslint-disable-line react-hooks/exhaustive-deps

  const y = view.getFullYear();
  const m = view.getMonth();
  const first = new Date(y, m, 1).getDay();
  const cells = Array.from({ length: 42 }, (_, i) => new Date(y, m, 1 - first + i));
  const today = new Date();
  const inRange = (d) => rangeStart && rangeEnd && startOfDay(d) >= startOfDay(rangeStart) && startOfDay(d) < startOfDay(rangeEnd);

  return (
    <div className="cal-mini">
      <div className="cal-mini-hd">
        <span className="cal-mini-title">{MONTHS[m]} {y}</span>
        <div className="cal-mini-nav">
          <button type="button" className="cal-iconbtn cal-mini-arrow" onClick={() => setView(addMonths(view, -1))} aria-label="Previous month">
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M10 3 5 8l5 5" /></svg>
          </button>
          <button type="button" className="cal-iconbtn cal-mini-arrow" onClick={() => setView(addMonths(view, 1))} aria-label="Next month">
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 3l5 5-5 5" /></svg>
          </button>
        </div>
      </div>
      <div className="cal-mini-dow">{WEEKDAYS.map((d) => <span key={d}>{d[0]}</span>)}</div>
      <div className="cal-mini-grid">
        {cells.map((d, i) => (
          <button type="button" key={i}
            className={`cal-mini-cell${d.getMonth() !== m ? ' out' : ''}${sameDay(d, value) ? ' sel' : ''}${sameDay(d, today) ? ' today' : ''}${inRange(d) ? ' inrange' : ''}`}
            onClick={() => onPick(addDays(startOfDay(d), 0))}>{d.getDate()}</button>
        ))}
      </div>
    </div>
  );
}
