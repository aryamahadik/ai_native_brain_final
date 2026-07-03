'use client';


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
  if (err) return <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '8px 0' }}>Couldn’t load availability.</div>;
  if (!av) return (
    <div className="row gap2" style={{ alignItems: 'center', fontSize: 'var(--t-xs)', color: 'var(--text-2)', padding: '8px 0' }}>
      <Spinner size={13} /> Reading {name || 'their'} calendar…
    </div>
  );

  const overK = av.conflict_count || 0;
  const laneH = 20;
  return (
    <div className="card" style={{ padding: 12, width: '100%' }}>
      <div className="row gap2" style={{ alignItems: 'center', marginBottom: 9, flexWrap: 'wrap' }}>
        <span className="mono faint" style={{ fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase' }}>{name ? `${name}’S SCHEDULE` : 'SCHEDULE'}</span>
        {overK > 0
          ? <span className="lbl" style={{ color: 'var(--danger)' }}>{overK} overlap{overK === 1 ? '' : 's'}</span>
          : <span className="lbl" style={{ color: 'var(--success)' }}>No conflicts</span>}
        <span className="faint" style={{ fontSize: 10.5 }}>{av.busy_count || 0} commitment{(av.busy_count || 0) === 1 ? '' : 's'}</span>
      </div>

      {model?.empty ? (
        <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '10px 0' }}>Fully open — no calendar events or assigned tasks.</div>
      ) : (
        <>
          <div style={{ position: 'relative', height: Math.max(46, model.laneCount * laneH + 22), background: 'var(--fill)', borderRadius: 6, overflow: 'hidden' }}>
            {/* day gridlines */}
            {model.days.map((d, i) => {
              const left = ((d.getTime() - model.lo) / model.span) * 100;
              const wkend = d.getDay() === 0 || d.getDay() === 6;
              return <span key={`g${i}`} style={{ position: 'absolute', left: `${left}%`, top: 0, bottom: 18, width: 1, background: wkend ? 'var(--border)' : 'var(--hairline)' }} />;
            })}
            {/* conflict bands (drawn under the bars) */}
            {model.conf.map((c, i) => {
              const left = ((c._a.getTime() - model.lo) / model.span) * 100;
              const w = ((c._b.getTime() - c._a.getTime()) / model.span) * 100;
              return <span key={`c${i}`} style={{ position: 'absolute', left: `${left}%`, width: `${Math.max(w, 0.6)}%`, top: 0, bottom: 18, background: 'color-mix(in srgb, var(--danger) 16%, transparent)' }}
                title={`Overlap: ${c.a?.title || ''} × ${c.b?.title || ''}`} />;
            })}
            {/* commitment bars */}
            {model.items.map((it, i) => {
              const left = ((it._a.getTime() - model.lo) / model.span) * 100;
              const w = ((it._b.getTime() - it._a.getTime()) / model.span) * 100;
              const m = KIND_META[it.kind] || KIND_META.event;
              return (
                <span key={`b${i}`} title={`${it.title || ''} · ${dayStr(it._a)}–${dayStr(it._b)} (${m.label})`}
                  style={{
                    position: 'absolute', left: `${left}%`, width: `${Math.max(w, 1.2)}%`, top: 4 + it._lane * laneH, height: laneH - 4,
                    background: m.c, borderRadius: 3, display: 'flex', alignItems: 'center', padding: '0 6px', overflow: 'hidden',
                  }}>
                  <span style={{ fontSize: 9.5, color: '#fff', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.title}</span>
                </span>
              );
            })}
            {/* date axis */}
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 18 }}>
              {model.days.filter((_, i) => i % Math.ceil(model.days.length / 6) === 0).map((d, i) => {
                const left = ((d.getTime() - model.lo) / model.span) * 100;
                return <span key={`a${i}`} className="mono faint" style={{ position: 'absolute', left: `${left}%`, fontSize: 9, transform: 'translateX(-2px)' }}>{dayStr(d)}</span>;
              })}
            </div>
          </div>

          {overK > 0 && !compact && (
            <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
              {model.conf.slice(0, 5).map((c, i) => (
                <li key={`cl${i}`} className="row gap2" style={{ alignItems: 'center', fontSize: 11 }}>
                  <span className="dot dot--danger" />
                  <b className="strong" style={{ flex: 'none' }}>{dayStr(c._a)}{c._b - c._a > DAY ? `–${dayStr(c._b)}` : ''}</b>
                  <span className="muted">{c.a?.title || '—'} <em>overlaps</em> {c.b?.title || '—'}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="row gap3" style={{ marginTop: 10, flexWrap: 'wrap' }}>
            {['task', 'event', 'ooo'].map((k) => (
              <span key={k} className="row gap1 faint" style={{ alignItems: 'center', fontSize: 10 }}><span className="dot" style={{ background: KIND_META[k].c }} /> {KIND_META[k].label}</span>
            ))}
            <span className="row gap1 faint" style={{ alignItems: 'center', fontSize: 10 }}><span style={{ width: 7, height: 7, borderRadius: 2, background: 'color-mix(in srgb, var(--danger) 40%, transparent)', display: 'inline-block' }} /> Overlap</span>
          </div>
        </>
      )}
    </div>
  );
}
