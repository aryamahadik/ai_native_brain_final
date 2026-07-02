'use client';

import { useState } from 'react';
import { cleanLabel, fmtTime } from './vizTheme';

// Plain table of the timestamped evidence — no rail/dots theme. Collapses to the first few rows
// with a "show all" toggle when the event list is long.
const COLLAPSE_AT = 8;

export default function TimelineDiagram({ events = [], onSelect, selectedId }) {
  const [sel, setSel] = useState(selectedId || null);
  const [open, setOpen] = useState(false);

  if (!events.length) return null;

  const pick = (id) => { if (!id) return; setSel(id); onSelect?.(id); };
  const long = events.length > COLLAPSE_AT;
  const rows = open || !long ? events : events.slice(0, COLLAPSE_AT);
  // Phase 1 / FIX 1 — the reasoner's record classification, rendered as a Role badge.
  // Tags only exist when the backend selected rows from the Case-File contract.
  const hasTags = events.some((ev) => ev.tag);

  return (
    <div >
      <table >
        <thead>
          <tr>
            <th >Time</th>
            <th >Source</th>
            <th >Record</th>
            {hasTags && <th >Role</th>}
            <th >What happened</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((ev, i) => (
            <tr
              key={ev.id || i}
              
              onClick={() => pick(ev.id)}
            >
              <td >{fmtTime(ev.time) || ''}</td>
              <td >{ev.source || ev.integration || 'record'}</td>
              <td >{ev.ref || ''}</td>
              {hasTags && (
                <td >
                  {ev.tag ? (
                    <span >{ev.tag.replace('_', '-')}</span>
                  ) : null}
                </td>
              )}
              <td >{cleanLabel(ev.label)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {long && (
        <button type="button"  onClick={() => setOpen((o) => !o)}>
          {open ? 'Show less' : `Show all ${events.length} events`}
        </button>
      )}
    </div>
  );
}
