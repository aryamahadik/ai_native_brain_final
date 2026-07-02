// Act → Gantt (v7). The SELF-COMPUTING schedule in the v7 visual contract (ACT-SCHEDULING-RULES-v7 §4/§8):
// ONE absolute day-index frame (D0 = timebox start), one row per task, per-day 6-state segments
// (doing/block/vacant/overdue/risk solid · saved solid-green · spare dotted-green · ooo orange), a neutral
// 1px committed-deadline tick, weekend/today column shading, dependency arrows, over-allocation badges,
// and a rich hover decode. Driven by the backend render model `gantt` (act.gantt_v7). Falls back to a
// friendly empty state when nothing is scheduled.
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
      <div className="atmos-ui act-gantt">
        <div className="act-gantt-bar"><GanttZoom zoom={zoom} setZoom={setZoom} /></div>
        {regionWarning && <div className="act-warn-chip"><Ic k="warn" size={13} /> {regionWarning}</div>}
        <EmptyState icon="calendar" title="Nothing scheduled yet">
          Set dev-hours &amp; assignees, then hit <b>Compute</b>.
        </EmptyState>
      </div>
    );
  }

  const cols = [];
  for (let d = 0; d < win; d += 1) cols.push(d);

  return (
    <div className="atmos-ui act-gantt">
      <div className="act-gantt-bar">
        <GanttZoom zoom={zoom} setZoom={setZoom} />
        <span className="act-g-hint">scroll → for later dates · ◆ = committed deadline</span>
      </div>
      {regionWarning && <div className="act-warn-chip"><Ic k="warn" size={13} /> {regionWarning}</div>}

      <div className="act-gantt-scroll">
        <div className="act-gantt-inner" style={{ width: GUTTER + trackW }}>
          {/* day-index axis */}
          <div className="act-g-headrow" style={{ height: HEAD_H }}>
            <div className="act-g-gutter act-g-gutter--head" style={{ width: GUTTER }}>Task · {rows.length}</div>
            <div className="act-g-track" style={{ width: trackW }}>
              {cols.map((d) => {
                const wk = weekendSet.has(d); const ft = festSet.has(d); const td = d === today;
                return (
                  <div key={d} className={`act-g-daycol${wk ? ' wknd' : ''}${ft ? ' fest' : ''}${td ? ' today' : ''}`}
                    style={{ left: d * dayW, width: dayW }}>
                    <span className="act-g-dnum">D{d}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="act-g-body" style={{ position: 'relative', height: totalH - HEAD_H }}>
            {/* weekend / festival / today bands behind everything */}
            <div className="act-g-bands" style={{ left: GUTTER, width: trackW, height: totalH - HEAD_H }}>
              {cols.filter((d) => weekendSet.has(d) || festSet.has(d)).map((d) => (
                <div key={d} className={`act-g-band${festSet.has(d) ? ' fest' : ''}`} style={{ left: d * dayW, width: dayW }} />
              ))}
              {today != null && <div className="act-g-now" style={{ left: today * dayW + dayW / 2 }}><span className="act-g-now-pin">Today</span></div>}
            </div>

            {/* dependency arrows */}
            <svg className="act-g-arrows" style={{ left: GUTTER, width: trackW, height: totalH - HEAD_H }}>
              {arrows.map((a, i) => { const y1 = a.y1 - HEAD_H, y2 = a.y2 - HEAD_H; const mx = Math.max(a.x1 + 12, (a.x1 + a.x2) / 2);
                return <path key={i} className={`act-g-arrow${a.dim ? ' dim' : ''}`} d={`M${a.x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${a.x2 - 7} ${y2}`} markerEnd="url(#act-arr)" />; })}
              <defs><marker id="act-arr" markerWidth="8" markerHeight="8" refX="6" refY="3.6" orient="auto"><path d="M0 0L7 3.6L0 7Z" fill="var(--ink-4)" /></marker></defs>
            </svg>

            {/* rows */}
            {rows.map((r) => {
              const dim = highlight && !highlight.has(r.id);
              const over = overalloc[r.assignee?.id] || 0;
              return (
                <div key={r.id} className={`act-g-row${dim ? ' dim' : ''}${sel === r.id ? ' sel' : ''}`} style={{ height: ROW_H }}>
                  <div className="act-g-gutter" style={{ width: GUTTER }} onClick={() => onOpen?.({ id: r.id })} title={r.name}>
                    <span className={`act-g-flowdot act-g-flowdot--${r.flow}`} />
                    <span className="act-g-ref">{r.human_id || r.ref}</span>
                    <span className="act-g-name">{r.name}</span>
                  </div>
                  <div className="act-g-track" style={{ width: trackW }}>
                    <GanttBar r={r} dayW={dayW} over={over}
                      onClick={() => { setSel(sel === r.id ? null : r.id); onOpen?.({ id: r.id }); }}
                      onHover={(e) => { const b = e.currentTarget.getBoundingClientRect(); setHover({ row: r, x: b.left + b.width / 2, y: b.top }); }}
                      onLeave={() => setHover(null)} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="act-g-legend">
        {LEGEND.map((k) => <span key={k} className="act-g-leg"><i className={`act-gseg act-gseg--${k}`} /> {SEG_LABEL[k]}</span>)}
        <span className="act-g-leg"><i className="act-g-leg-tick" /> ◆ deadline</span>
      </div>

      {hover && <BarPopover {...hover} />}
    </div>
  );
}

function GanttBar({ r, dayW, over, onClick, onHover, onLeave }) {
  const left = r.left_day * dayW;
  const tickAt = (r.base_day - r.left_day) * dayW;   // committed deadline tick, relative to the bar's left
  return (
    <div className="act-gbar" style={{ left, height: BAR_H, top: BAR_TOP }}
      onClick={(e) => { e.stopPropagation(); onClick(); }} onMouseEnter={onHover} onMouseLeave={onLeave}>
      {(r.segs || []).map((s, i) => (
        <span key={i} className={`act-gseg act-gseg--${s[0]}`} style={{ width: s[1] * dayW }} data-kind={s[0]} />
      ))}
      {/* committed deadline tick — 1px neutral mark, drawn on top, never a fill */}
      {r.base_day != null && <span className="act-gtick" style={{ left: tickAt }} title={`Committed deadline · D${r.base_day}`} />}
      {/* current owner avatar pinned to the left of the bar (always hittable, any zoom) */}
      {r.assignee?.id && (
        <span className="act-gbar-av" title={r.assignee.name}>
          <ActAvatar person={r.assignee} size={16} />
          {over > 0 && <span className="act-av-badge act-av-badge--sm" title={`${over} overlapping commitment${over === 1 ? '' : 's'}`}>{over}</span>}
        </span>
      )}
      {r.dev_hours ? <span className="act-gbar-h">{r.dev_hours}h</span> : null}
    </div>
  );
}

function BarPopover({ row, x, y }) {
  const kinds = [...new Set((row.segs || []).map((s) => s[0]))];
  const style = { left: Math.min(Math.max(196, x), (typeof window !== 'undefined' ? window.innerWidth : 1200) - 280), top: y - 12, transform: 'translate(-50%, -100%)' };
  return (
    <div className="act-barpop" style={style}>
      <div className="act-barpop-head"><span className="act-barpop-ref">{row.human_id || row.ref}</span> {row.name}</div>
      <div className="act-barpop-dates">
        <Ic k="calendar" size={11} /> D{row.left_day} → D{row.end_day} · {row.dev_hours || 0}h · {STATUS_LABEL[row.status] || row.status}
        {row.at_risk ? <span className="act-barpop-risk"> · at-risk</span> : null}
      </div>
      <div className="act-barpop-legrow">
        {kinds.map((k) => <span key={k} className="act-barpop-state"><i className={`act-gseg act-gseg--${k}`} /> {SEG_LABEL[k] || k}</span>)}
      </div>
      {row.assignee?.id && <div className="act-barpop-who"><ActAvatar person={row.assignee} size={15} /> {row.assignee.name}</div>}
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
