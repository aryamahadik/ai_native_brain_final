'use client';

/* MiniMonth — the compact month grid in the left panel (Google-Calendar-style). Navigates the main
   view: clicking a day moves the cursor; the days inside the visible main-view range get a soft pill. */
import { useState, useEffect } from 'react';
import { IconButton } from '@/components/atmos-ui';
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
    <div >
      <div >
        <span >{MONTHS[m]} {y}</span>
        <div >
          <IconButton variant="ghost" size="sm" icon="chevLeft"  onClick={() => setView(addMonths(view, -1))} aria-label="Previous month" />
          <IconButton variant="ghost" size="sm" icon="chevRight"  onClick={() => setView(addMonths(view, 1))} aria-label="Next month" />
        </div>
      </div>
      <div >{WEEKDAYS.map((d) => <span key={d}>{d[0]}</span>)}</div>
      <div >
        {cells.map((d, i) => (
          <button type="button" key={i}
            
            onClick={() => onPick(addDays(startOfDay(d), 0))}>{d.getDate()}</button>
        ))}
      </div>
    </div>
  );
}
