'use client';

import { useState } from 'react';
import { cleanLabel, fmtTime } from './vizTheme';
import './TimelineDiagram.css';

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
    <div className="iviz-tlt">
      <table className="iviz-tlt-table">
        <thead>
          <tr>
            <th className="iviz-tlt-th">Time</th>
            <th className="iviz-tlt-th">Source</th>
            <th className="iviz-tlt-th">Record</th>
            {hasTags && <th className="iviz-tlt-th">Role</th>}
            <th className="iviz-tlt-th">What happened</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((ev, i) => (
            <tr
              key={ev.id || i}
              className={`iviz-tlt-row${sel === ev.id ? ' iviz-tlt-row--on' : ''}${ev.id ? ' iviz-tlt-row--click' : ''}`}
              onClick={() => pick(ev.id)}
            >
              <td className="iviz-tlt-time">{fmtTime(ev.time) || ''}</td>
              <td className="iviz-tlt-src">{ev.source || ev.integration || 'record'}</td>
              <td className="iviz-tlt-ref">{ev.ref || ''}</td>
              {hasTags && (
                <td className="iviz-tlt-tagcell">
                  {ev.tag ? (
                    <span className={`iviz-tag iviz-tag--${ev.tag}`}>{ev.tag.replace('_', '-')}</span>
                  ) : null}
                </td>
              )}
              <td className="iviz-tlt-label">{cleanLabel(ev.label)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {long && (
        <button type="button" className="iviz-tlt-more" onClick={() => setOpen((o) => !o)}>
          {open ? 'Show less' : `Show all ${events.length} events`}
        </button>
      )}
    </div>
  );
}
