'use client';

/*
  Calendar — a premium month-view calendar on OUR theme (design-system tokens, cal-* classes). Navigable
  month-by-month with a Today shortcut, today highlighted, days outside the month dimmed, click to select.
  Self-contained for now (no events backend) — the section + month grid; scheduling lands later.
*/

import { useState } from 'react';
import './calendar.css';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

const sameDay = (a, b) => !!a && !!b
  && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function Chev({ dir }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dir === 'left' ? <path d="M10 3 5 8l5 5" /> : <path d="M6 3l5 5-5 5" />}
    </svg>
  );
}

export default function CalendarPage() {
  const today = new Date();
  const [view, setView] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selected, setSelected] = useState(today);

  const year = view.getFullYear();
  const month = view.getMonth();
  const firstDow = new Date(year, month, 1).getDay();          // 0 = Sunday
  const gridStart = new Date(year, month, 1 - firstDow);        // first cell (may spill into the prev month)

  // 6 weeks × 7 days = a stable 42-cell grid
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    return {
      date: d,
      inMonth: d.getMonth() === month,
      isToday: sameDay(d, today),
      isWeekend: d.getDay() === 0 || d.getDay() === 6,
    };
  });

  const goMonth = (delta) => setView(new Date(year, month + delta, 1));
  const goToday = () => { const t = new Date(); setView(new Date(t.getFullYear(), t.getMonth(), 1)); setSelected(t); };

  return (
    <div className="cal-page">
      <header className="cal-head">
        <div className="cal-head-l">
          <div className="cal-eyebrow">Planning</div>
          <h1 className="cal-title">Calendar</h1>
        </div>
        <div className="cal-head-r">
          <div className="cal-month">{MONTHS[month]} {year}</div>
          <div className="cal-nav">
            <button className="cal-navbtn" onClick={() => goMonth(-1)} aria-label="Previous month"><Chev dir="left" /></button>
            <button className="cal-today" onClick={goToday}>Today</button>
            <button className="cal-navbtn" onClick={() => goMonth(1)} aria-label="Next month"><Chev dir="right" /></button>
          </div>
        </div>
      </header>

      <div className="cal-card">
        <div className="cal-weekdays">
          {WEEKDAYS.map((w) => <div key={w} className="cal-weekday">{w}</div>)}
        </div>
        <div className="cal-grid">
          {cells.map((c, i) => (
            <button key={i} type="button" onClick={() => setSelected(c.date)}
              className={`cal-cell${c.inMonth ? '' : ' cal-cell--out'}${c.isWeekend ? ' cal-cell--wknd' : ''}`
                + `${c.isToday ? ' cal-cell--today' : ''}${sameDay(c.date, selected) ? ' cal-cell--sel' : ''}`}
              aria-pressed={sameDay(c.date, selected)}>
              <span className="cal-cell-num">{c.date.getDate()}</span>
              {c.isToday && <span className="cal-cell-today">Today</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="cal-foot">
        <span className="cal-sel">
          {selected
            ? `${WEEKDAYS[selected.getDay()]}, ${MONTHS[selected.getMonth()]} ${selected.getDate()}, ${selected.getFullYear()}`
            : 'Select a day'}
        </span>
        <span className="cal-foot-note">Events &amp; scheduling are coming soon.</span>
      </div>
    </div>
  );
}
