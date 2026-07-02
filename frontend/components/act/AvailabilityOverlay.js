'use client';

// AvailabilityOverlay — the assigner's window into a person's real load. Given a user id, it fetches their
// full commitment timeline (calendar busy ∪ assigned Act tasks ∪ OOO/festival) and renders a compact LANED
// mini-Gantt: overlapping commitments stack into rows so a double-booking is impossible to miss, and the
// overlap windows are called out explicitly. This is what lets a PM "see the overlap times" of a person
// BEFORE (or right after) assigning work — the headline of the Act calendar-sync feature.
//
// Re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only presentation swapped). Chrome adopts
// the app3 design language — `.eyebrow` title, mono instruments, `.ini-conf` style overlap chip, atmos
// Spinner. The mini-Gantt itself is a data-viz canvas (KEEP SEPARATE per DESIGN-RULES) whose bars carry the
// sanctioned categorical Gantt-state colors (task=accent, meeting/OOO muted), styled inline. Scoped under
// `.atmos-ui`; structural Gantt geometry kept in act.css.

import React, { useEffect, useMemo, useState } from 'react';
import { Icon, Spinner } from '@/components/atmos-ui';
import api from '@/lib/actApi';

const DAY = 86400000;

function parseDT(s) {
  if (!s) return null;
  const t = String(s).trim();
  const d = t.includes('T') ? new Date(t.replace('Z', '')) : new Date(t + 'T00:00:00');
  return isNaN(d.getTime()) ? null : d;
}
function dayStr(d) { return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }

// categorical Gantt-state colors — sanctioned data-viz palette (DESIGN-RULES §Orange discipline allows
// multi-color where the data needs it: the Gantt state machine). task uses the one accent; the rest recede.
const KIND_META = {
  task: { c: 'var(--accent)', label: 'Task' },
  event: { c: '#5b8def', label: 'Meeting' },
  ooo: { c: '#e0a740', label: 'Out of office' },
  festival: { c: '#e0a740', label: 'Holiday' },
};

// greedy lane packing — each interval drops into the first lane it doesn't overlap (so overlaps stack).
function lanes(items) {
  const sorted = [...items].filter((i) => i._a && i._b).sort((a, b) => a._a - b._a);
  const laneEnds = [];
  sorted.forEach((it) => {
    let placed = false;
    for (let l = 0; l < laneEnds.length; l++) {
      if (it._a >= laneEnds[l]) { it._lane = l; laneEnds[l] = it._b; placed = true; break; }
    }
    if (!placed) { it._lane = laneEnds.length; laneEnds.push(it._b); }
  });
  return { items: sorted, laneCount: Math.max(1, laneEnds.length) };
}

export default function AvailabilityOverlay({ uid, name, compact = false }) {
  const [av, setAv] = useState(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    if (!uid) return undefined;
    let live = true;
    setAv(null); setErr(false);
    api.getPersonAvailability(uid).then((r) => { if (live) setAv(r); }).catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, [uid]);

  const model = useMemo(() => {
    if (!av) return null;
    const items = (av.intervals || []).map((iv) => ({ ...iv, _a: parseDT(iv.from), _b: parseDT(iv.to) }))
      .filter((iv) => iv._a && iv._b && iv._b > iv._a);
    if (!items.length) return { empty: true };
    let lo = Math.min(...items.map((i) => i._a.getTime()));
    let hi = Math.max(...items.map((i) => i._b.getTime()));
    // pad to whole days, ensure ≥ 7-day axis so a single block isn't full-width
    lo = Math.floor(lo / DAY) * DAY; hi = Math.ceil(hi / DAY) * DAY;
    if (hi - lo < 7 * DAY) hi = lo + 7 * DAY;
    const span = hi - lo || DAY;
    const conf = (av.conflicts || []).map((c) => ({ ...c, _a: parseDT(c.from), _b: parseDT(c.to) }))
      .filter((c) => c._a && c._b);
    const { items: laid, laneCount } = lanes(items);
    const days = [];
    for (let t = lo; t <= hi; t += DAY) days.push(new Date(t));
    return { lo, hi, span, items: laid, laneCount, conf, days, empty: false };
  }, [av]);

  if (!uid) return null;
  if (err) return <div className="atmos-ui act-av-msg muted" style={{ fontSize: 'var(--t-sm)' }}>Couldn’t load availability.</div>;
  if (!av) return <div className="atmos-ui act-av-msg muted row gap2" style={{ fontSize: 'var(--t-sm)' }}><Spinner size={13} /> Reading {name || 'their'} calendar…</div>;

  const overK = av.conflict_count || 0;
  return (
    <div className={`atmos-ui act-av${compact ? ' act-av--compact' : ''}`}>
      <div className="act-av-head row gap2" style={{ alignItems: 'center' }}>
        <span className="eyebrow" style={{ margin: 0 }}>{name ? `${name}’S SCHEDULE` : 'SCHEDULE'}</span>
        {overK > 0
          ? <span className="ini-conf__n ini-conf__n--low" style={{ fontSize: 'var(--t-micro)' }}>{overK} overlap{overK === 1 ? '' : 's'}</span>
          : <span className="ini-conf__n ini-conf__n--ready" style={{ fontSize: 'var(--t-micro)' }}>No conflicts</span>}
        <span className="mono faint" style={{ fontSize: 'var(--t-xs)', marginLeft: 'auto' }}>{av.busy_count || 0} commitment{(av.busy_count || 0) === 1 ? '' : 's'}</span>
      </div>

      {model?.empty ? (
        <div className="act-av-msg muted" style={{ fontSize: 'var(--t-sm)' }}>Fully open — no calendar events or assigned tasks.</div>
      ) : (
        <>
          <div className="act-av-timeline" style={{ height: model.laneCount * 22 + 18 }}>
            {/* day gridlines */}
            {model.days.map((d, i) => {
              const left = ((d.getTime() - model.lo) / model.span) * 100;
              const wkend = d.getDay() === 0 || d.getDay() === 6;
              return <span key={`g${i}`} className={`act-av-grid${wkend ? ' act-av-grid--wk' : ''}`} style={{ left: `${left}%` }} />;
            })}
            {/* conflict bands (drawn under the bars) */}
            {model.conf.map((c, i) => {
              const left = ((c._a.getTime() - model.lo) / model.span) * 100;
              const w = ((c._b.getTime() - c._a.getTime()) / model.span) * 100;
              return <span key={`c${i}`} className="act-av-conflict" style={{ left: `${left}%`, width: `${Math.max(w, 0.6)}%`, height: model.laneCount * 22 }}
                title={`Overlap: ${c.a?.title || ''} × ${c.b?.title || ''}`} />;
            })}
            {/* commitment bars */}
            {model.items.map((it, i) => {
              const left = ((it._a.getTime() - model.lo) / model.span) * 100;
              const w = ((it._b.getTime() - it._a.getTime()) / model.span) * 100;
              const m = KIND_META[it.kind] || KIND_META.event;
              return (
                <span key={`b${i}`} className="act-av-bar" title={`${it.title || ''} · ${dayStr(it._a)}–${dayStr(it._b)} (${m.label})`}
                  style={{ left: `${left}%`, width: `${Math.max(w, 1.2)}%`, top: it._lane * 22 + 2, background: m.c, opacity: it.kind === 'ooo' || it.kind === 'festival' ? 0.55 : 1 }}>
                  <span className="act-av-bar-t">{it.title}</span>
                </span>
              );
            })}
            {/* date axis */}
            <div className="act-av-axis">
              {model.days.filter((_, i) => i % Math.ceil(model.days.length / 6) === 0).map((d, i) => {
                const left = ((d.getTime() - model.lo) / model.span) * 100;
                return <span key={`a${i}`} className="act-av-tick mono" style={{ left: `${left}%` }}>{dayStr(d)}</span>;
              })}
            </div>
          </div>

          {overK > 0 && !compact && (
            <ul className="act-av-conflicts">
              {model.conf.slice(0, 5).map((c, i) => (
                <li key={`cl${i}`}>
                  <span className="act-av-cdot" />
                  <b className="mono strong">{dayStr(c._a)}{c._b - c._a > DAY ? `–${dayStr(c._b)}` : ''}</b>
                  <span className="act-av-cx muted">{c.a?.title || '—'} <em>overlaps</em> {c.b?.title || '—'}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="act-av-legend row gap3" style={{ flexWrap: 'wrap' }}>
            {['task', 'event', 'ooo'].map((k) => (
              <span key={k} className="act-av-leg mono faint row gap1" style={{ fontSize: 'var(--t-micro)' }}><span className="act-av-leg-dot" style={{ background: KIND_META[k].c }} /> {KIND_META[k].label}</span>
            ))}
            <span className="act-av-leg mono faint row gap1" style={{ fontSize: 'var(--t-micro)' }}><span className="act-av-leg-dot act-av-leg-dot--conf" /> Overlap</span>
          </div>
        </>
      )}
    </div>
  );
}
