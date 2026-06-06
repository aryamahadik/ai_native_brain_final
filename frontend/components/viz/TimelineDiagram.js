'use client';

import { useState } from 'react';
import { cleanLabel, fmtTime, intColor } from './vizTheme';

export default function TimelineDiagram({ events = [], onSelect, selectedId }) {
  const [sel, setSel] = useState(selectedId || events[0]?.id || null);

  if (!events.length) return null;

  const pick = (id) => {
    setSel(id);
    onSelect?.(id);
  };

  return (
    <div className="iviz-tl" role="list" aria-label="Evidence timeline">
      {events.map((ev, i) => {
        const col = intColor(ev.integration || ev.source);
        const on = sel === ev.id;
        const last = i === events.length - 1;
        return (
          <button
            key={ev.id || i}
            type="button"
            role="listitem"
            className={`iviz-tl-row${on ? ' iviz-tl-row--on' : ''}`}
            style={{ animation: `iviz-reveal var(--dur-2) var(--ease-out) both`, animationDelay: `${Math.min(i, 8) * 30}ms` }}
            onClick={() => pick(ev.id)}
          >
            <div className="iviz-tl-meta">
              <span className="iviz-tl-time">{fmtTime(ev.time) || '—'}</span>
              <span className="iviz-tl-src">{ev.source || ev.integration || 'record'}</span>
            </div>
            <div className="iviz-tl-rail" aria-hidden>
              <span className="iviz-tl-dot" style={{ background: col, boxShadow: on ? `0 0 0 4px ${col}33` : undefined }} />
              {!last && <span className="iviz-tl-line" />}
            </div>
            <div className="iviz-tl-body">
              {ev.ref && <span className="iviz-tl-ref">{ev.ref}</span>}
              <span className="iviz-tl-label">{cleanLabel(ev.label)}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
