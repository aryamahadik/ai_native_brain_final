import React, { useMemo, useState, useEffect } from 'react';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { ActAvatar, STATUS_LABEL } from './util';
import { SegmentedControl, EmptyState } from '@/components/atmos-ui';

const ZOOMS = { week: 54, '2wk': 32, month: 18 };   // px per day at each zoom (dummy density)
const GUTTER = 224;
const ROW_H = 40;
const HEAD_H = 30;
const BAR_TOP = 9;
const BAR_H = 22;                                   // dummy bar height

const SEG_LABEL = {
  doing: 'Work', block: 'Blocked (named)', vacant: 'Reassign gap', overdue: 'Overdue',
  saved: 'Saved', spare: 'Spare', risk: 'At-risk', ooo: 'Weekend / OOO',
};
const SEG_COLOR = {
  doing: 'var(--accent)', block: 'var(--danger)', vacant: 'var(--warn)', overdue: 'var(--danger)',
  saved: 'var(--success)', spare: 'var(--fill-2)', risk: 'var(--warn)', ooo: 'var(--text-3)',
};
const LEGEND = ['doing', 'block', 'vacant', 'saved', 'spare', 'risk', 'ooo'];

export default function GanttView({ gantt, tasks = [], allTasks, rollup, regionWarning, onOpen }) {
  const [zoom, setZoom] = useState('2wk');
  const [sel, setSel] = useState(null);
  const [hover, setHover] = useState(null);          // { row, x, y }
  const [overalloc, setOveralloc] = useState({});    // { uid: conflict_count }
  const dayW = ZOOMS[zoom];

  useEffect(() => {
    let live = true;
    api.getOverallocation().then((r) => { if (live && r?.ok) setOveralloc(r.overallocation || {}); }).catch(() => {});
    return () => { live = false; };
  }, [tasks.length]);

  const model = gantt && Array.isArray(gantt.rows) ? gantt : null;
  // honour the cockpit filter: only show rows whose task is in the (filtered) set
  const visibleIds = useMemo(() => new Set((tasks || []).map((t) => t.id)), [tasks]);
  const rows = useMemo(() => {
    if (!model) return [];
    const r = model.rows.filter((x) => visibleIds.size === 0 || visibleIds.has(x.id));
    return r.length ? r : model.rows;   // if the filter empties it, show all (never a blank Gantt)
  }, [model, visibleIds]);

  const win = model?.window_days || 21;
  const trackW = win * dayW;
  const weekendSet = useMemo(() => new Set(model?.weekend_days || []), [model]);
  const festSet = useMemo(() => new Set(model?.festival_days || []), [model]);
  const today = model?.today_day;

  // y position per row (flat list)
  const yOf = useMemo(() => { const m = {}; rows.forEach((r, i) => { m[r.id] = HEAD_H + i * ROW_H + ROW_H / 2; }); return m; }, [rows]);
  const totalH = rows.length * ROW_H + HEAD_H;

  const highlight = useMemo(() => {
    if (!sel) return null;
    const s = new Set([sel]);
    const t = rows.find((x) => x.id === sel);
    (t?.blocked_by || []).forEach((b) => s.add(b));
    rows.forEach((x) => { if ((x.blocked_by || []).includes(sel)) s.add(x.id); });
    return s;
  }, [sel, rows]);

  // dependency arrows (blocker end → dependent start) in the px frame
  const arrows = useMemo(() => {
    const byId = {}; rows.forEach((r) => { byId[r.id] = r; });
    const out = [];
    rows.forEach((t) => (t.blocked_by || []).forEach((b) => {
      const bt = byId[b];
      if (!bt || yOf[bt.id] == null || yOf[t.id] == null) return;
      out.push({ x1: bt.end_day * dayW, y1: yOf[bt.id], x2: t.left_day * dayW, y2: yOf[t.id],
        dim: highlight && !(highlight.has(t.id) && highlight.has(b)) });
    }));
    return out;
  }, [rows, yOf, dayW, highlight]);

  if (!model || rows.length === 0) {
    return (
      <div className="col gap3">
        <div className="row between" style={{ alignItems: 'center' }}><GanttZoom zoom={zoom} setZoom={setZoom} /></div>
        {regionWarning && (
          <div className="row gap2" style={{ alignItems: 'center', color: 'var(--warn)', fontSize: 'var(--t-sm)' }}>
            <Ic k="warn" size={13} /> {regionWarning}
          </div>
        )}
        <EmptyState icon="calendar" title="Nothing scheduled yet">
          Set dev-hours &amp; assignees, then hit <b>Compute</b>.
        </EmptyState>
      </div>
    );
  }

  const cols = [];
  for (let d = 0; d < win; d += 1) cols.push(d);

  return (
    <div className="col gap2">
      <div className="row between" style={{ alignItems: 'center' }}>
        <GanttZoom zoom={zoom} setZoom={setZoom} />
        <span className="faint mono" style={{ fontSize: 10 }}>scroll → for later dates · ◆ = committed deadline</span>
      </div>
      {regionWarning && (
        <div className="row gap2" style={{ alignItems: 'center', color: 'var(--warn)', fontSize: 'var(--t-sm)' }}>
          <Ic k="warn" size={13} /> {regionWarning}
        </div>
      )}

      <div className="card" style={{ overflow: 'auto', position: 'relative' }}>
        <div style={{ display: 'flex', minWidth: GUTTER + trackW }}>
          {/* day-index axis */}
          <div style={{ position: 'sticky', left: 0, zIndex: 3, background: 'var(--over)', flex: 'none', width: GUTTER, borderRight: '1px solid var(--hairline)' }}>
            <div className="mono faint" style={{ height: HEAD_H, display: 'flex', alignItems: 'center', padding: '0 12px', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', borderBottom: '1px solid var(--hairline)' }}>
              Task · {rows.length}
            </div>
            <div style={{ position: 'relative' }}>
              {rows.map((r) => {
                const dim = highlight && !highlight.has(r.id);
                const over = overalloc[r.assignee?.id] || 0;
                return (
                  <div key={r.id} className="row gap2" style={{
                    height: ROW_H, alignItems: 'center', padding: '0 12px', cursor: 'pointer',
                    opacity: dim ? 0.4 : 1, borderBottom: '1px solid var(--hairline)',
                  }} onClick={() => onOpen?.({ id: r.id })} title={r.name}>
                    <span className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-3)' }}>{r.human_id || r.ref}</span>
                    <span style={{ fontSize: 'var(--t-xs)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* day-header row (aligned above the track) */}
          <div style={{ flex: 'none', position: 'relative', width: trackW }}>
            <div style={{ height: HEAD_H, display: 'flex', borderBottom: '1px solid var(--hairline)' }}>
              {cols.map((d) => {
                const wk = weekendSet.has(d); const ft = festSet.has(d); const td = d === today;
                return (
                  <div key={d} className="mono faint" style={{
                    width: dayW, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9,
                    background: td ? 'var(--accent-weak)' : (wk || ft) ? 'var(--fill)' : 'transparent',
                    color: td ? 'var(--accent)' : undefined,
                  }}>
                    <span>D{d}</span>
                  </div>
                );
              })}
            </div>

            <div style={{ position: 'relative', height: rows.length * ROW_H }}>
              {/* weekend / festival / today bands behind everything */}
              <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
                {cols.filter((d) => weekendSet.has(d) || festSet.has(d)).map((d) => (
                  <div key={d} style={{ position: 'absolute', left: d * dayW, top: 0, width: dayW, height: '100%', background: 'var(--fill)' }} />
                ))}
                {today != null && (
                  <div style={{ position: 'absolute', left: today * dayW, top: 0, width: 1, height: '100%', background: 'var(--accent)' }}>
                    <span className="mono" style={{ position: 'absolute', top: -HEAD_H + 2, left: 2, fontSize: 9, color: 'var(--accent)', whiteSpace: 'nowrap' }}>Today</span>
                  </div>
                )}
              </div>

              {/* dependency arrows */}
              <svg style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'visible' }} width={trackW} height={rows.length * ROW_H}>
                {arrows.map((a, i) => (
                  <path key={i}
                    d={`M ${a.x1} ${a.y1 - HEAD_H} C ${a.x1 + 16} ${a.y1 - HEAD_H}, ${a.x2 - 16} ${a.y2 - HEAD_H}, ${a.x2} ${a.y2 - HEAD_H}`}
                    fill="none" stroke="var(--text-3)" strokeWidth="1.2" strokeDasharray="3 2"
                    opacity={a.dim ? 0.2 : 0.6} />
                ))}
              </svg>

              {/* rows */}
              {rows.map((r, i) => {
                const dim = highlight && !highlight.has(r.id);
                const over = overalloc[r.assignee?.id] || 0;
                return (
                  <div key={r.id} style={{ position: 'absolute', left: 0, top: i * ROW_H, width: trackW, height: ROW_H, borderBottom: '1px solid var(--hairline)', opacity: dim ? 0.35 : 1 }}>
                    <GanttBar r={r} dayW={dayW} over={over}
                      onClick={() => { setSel(sel === r.id ? null : r.id); onOpen?.({ id: r.id }); }}
                      onHover={(e) => { const b = e.currentTarget.getBoundingClientRect(); setHover({ row: r, x: b.left + b.width / 2, y: b.top }); }}
                      onLeave={() => setHover(null)} />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="row gap3" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
        {LEGEND.map((k) => (
          <span key={k} className="row gap1 faint mono" style={{ alignItems: 'center', fontSize: 10 }}>
            <i style={{ width: 8, height: 8, borderRadius: 2, background: SEG_COLOR[k], display: 'inline-block' }} /> {SEG_LABEL[k]}
          </span>
        ))}
        <span className="row gap1 faint mono" style={{ alignItems: 'center', fontSize: 10 }}>
          <i style={{ width: 8, height: 8, background: 'var(--text-3)', display: 'inline-block' }} /> ◆ deadline
        </span>
      </div>

      {hover && <BarPopover {...hover} />}
    </div>
  );
}

function GanttBar({ r, dayW, over, onClick, onHover, onLeave }) {
  const left = r.left_day * dayW;
  const width = Math.max((r.end_day - r.left_day) * dayW, 4);
  const tickAt = (r.base_day - r.left_day) * dayW;   // committed deadline tick, relative to the bar's left
  return (
    <div
      className="row gap1"
      style={{
        position: 'absolute', left, top: BAR_TOP, width, height: BAR_H, alignItems: 'center',
        borderRadius: 'var(--r-xs)', background: 'var(--fill-2)', overflow: 'hidden', cursor: 'pointer',
        boxShadow: 'inset 0 0 0 1px var(--hairline)',
      }}
      onClick={(e) => { e.stopPropagation(); onClick(); }} onMouseEnter={onHover} onMouseLeave={onLeave}>
      {(r.segs || []).map((s, i) => (
        <span key={i} data-kind={s[0]} style={{ flex: `${s[1] || 1} 0 0`, alignSelf: 'stretch', background: SEG_COLOR[s[0]] || 'var(--fill-2)' }} />
      ))}
      {/* committed deadline tick — 1px neutral mark, drawn on top, never a fill */}
      {r.base_day != null && (
        <span style={{ position: 'absolute', left: tickAt, top: -3, bottom: -3, width: 2, background: 'var(--ink)' }}
          title={`Committed deadline · D${r.base_day}`} />
      )}
      {/* current owner avatar pinned to the left of the bar (always hittable, any zoom) */}
      {r.assignee?.id && (
        <span style={{ position: 'absolute', left: -2, top: 3, zIndex: 2 }} title={r.assignee.name}>
          <ActAvatar person={r.assignee} size={16} />
          {over > 0 && (
            <span className="mono" style={{
              position: 'absolute', right: -4, bottom: -4, background: 'var(--danger)', color: '#fff',
              fontSize: 8, borderRadius: '50%', width: 12, height: 12, display: 'flex', alignItems: 'center', justifyContent: 'center',
            }} title={`${over} overlapping commitment${over === 1 ? '' : 's'}`}>{over}</span>
          )}
        </span>
      )}
      {r.dev_hours ? <span className="mono" style={{ fontSize: 9, color: 'var(--on-panel)', marginLeft: 'auto', paddingRight: 6 }}>{r.dev_hours}h</span> : null}
    </div>
  );
}

function BarPopover({ row, x, y }) {
  const kinds = [...new Set((row.segs || []).map((s) => s[0]))];
  const style = { left: Math.min(Math.max(196, x), (typeof window !== 'undefined' ? window.innerWidth : 1200) - 280), top: y - 12, transform: 'translate(-50%, -100%)' };
  return (
    <div className="card card--pad col gap1" style={{ position: 'fixed', zIndex: 50, width: 240, ...style }}>
      <div className="row gap2" style={{ alignItems: 'baseline' }}>
        <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{row.human_id || row.ref}</span> {row.name}
      </div>
      <div className="row gap1 faint mono" style={{ fontSize: 'var(--t-xs)', alignItems: 'center' }}>
        <Ic k="calendar" size={11} /> D{row.left_day} → D{row.end_day} · {row.dev_hours || 0}h · {STATUS_LABEL[row.status] || row.status}
        {row.at_risk ? <span style={{ color: 'var(--warn)' }}> · at-risk</span> : null}
      </div>
      <div className="row gap2" style={{ flexWrap: 'wrap' }}>
        {kinds.map((k) => (
          <span key={k} className="row gap1 faint mono" style={{ alignItems: 'center', fontSize: 10 }}>
            <i style={{ width: 7, height: 7, borderRadius: 2, background: SEG_COLOR[k], display: 'inline-block' }} /> {SEG_LABEL[k] || k}
          </span>
        ))}
      </div>
      {row.assignee?.id && (
        <div className="row gap1" style={{ alignItems: 'center' }}><ActAvatar person={row.assignee} size={15} /> {row.assignee.name}</div>
      )}
    </div>
  );
}

function GanttZoom({ zoom, setZoom }) {
  return (
    <SegmentedControl
      box
      value={zoom}
      onChange={setZoom}
      options={[{ value: 'week', label: 'Week' }, { value: '2wk', label: '2 wks' }, { value: 'month', label: 'Month' }]}
    />
  );
}
