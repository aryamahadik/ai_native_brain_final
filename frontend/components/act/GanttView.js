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
      <div >
        <div ><GanttZoom zoom={zoom} setZoom={setZoom} /></div>
        {regionWarning && <div ><Ic k="warn" size={13} /> {regionWarning}</div>}
        <EmptyState icon="calendar" title="Nothing scheduled yet">
          Set dev-hours &amp; assignees, then hit <b>Compute</b>.
        </EmptyState>
      </div>
    );
  }

  const cols = [];
  for (let d = 0; d < win; d += 1) cols.push(d);

  return (
    <div >
      <div >
        <GanttZoom zoom={zoom} setZoom={setZoom} />
        <span >scroll → for later dates · ◆ = committed deadline</span>
      </div>
      {regionWarning && <div ><Ic k="warn" size={13} /> {regionWarning}</div>}

      <div >
        <div  >
          {/* day-index axis */}
          <div  >
            <div  >Task · {rows.length}</div>
            <div  >
              {cols.map((d) => {
                const wk = weekendSet.has(d); const ft = festSet.has(d); const td = d === today;
                return (
                  <div key={d} 
                    >
                    <span >D{d}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div  >
            {/* weekend / festival / today bands behind everything */}
            <div  >
              {cols.filter((d) => weekendSet.has(d) || festSet.has(d)).map((d) => (
                <div key={d}   />
              ))}
              {today != null && <div  ><span >Today</span></div>}
            </div>

            {/* dependency arrows */}
            <></>

            {/* rows */}
            {rows.map((r) => {
              const dim = highlight && !highlight.has(r.id);
              const over = overalloc[r.assignee?.id] || 0;
              return (
                <div key={r.id}  >
                  <div   onClick={() => onOpen?.({ id: r.id })} title={r.name}>
                    <span  />
                    <span >{r.human_id || r.ref}</span>
                    <span >{r.name}</span>
                  </div>
                  <div  >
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

      <div >
        {LEGEND.map((k) => <span key={k} ><i  /> {SEG_LABEL[k]}</span>)}
        <span ><i  /> ◆ deadline</span>
      </div>

      {hover && <BarPopover {...hover} />}
    </div>
  );
}

function GanttBar({ r, dayW, over, onClick, onHover, onLeave }) {
  const left = r.left_day * dayW;
  const tickAt = (r.base_day - r.left_day) * dayW;   // committed deadline tick, relative to the bar's left
  return (
    <div  
      onClick={(e) => { e.stopPropagation(); onClick(); }} onMouseEnter={onHover} onMouseLeave={onLeave}>
      {(r.segs || []).map((s, i) => (
        <span key={i}   data-kind={s[0]} />
      ))}
      {/* committed deadline tick — 1px neutral mark, drawn on top, never a fill */}
      {r.base_day != null && <span   title={`Committed deadline · D${r.base_day}`} />}
      {/* current owner avatar pinned to the left of the bar (always hittable, any zoom) */}
      {r.assignee?.id && (
        <span  title={r.assignee.name}>
          <ActAvatar person={r.assignee} size={16} />
          {over > 0 && <span  title={`${over} overlapping commitment${over === 1 ? '' : 's'}`}>{over}</span>}
        </span>
      )}
      {r.dev_hours ? <span >{r.dev_hours}h</span> : null}
    </div>
  );
}

function BarPopover({ row, x, y }) {
  const kinds = [...new Set((row.segs || []).map((s) => s[0]))];
  const style = { left: Math.min(Math.max(196, x), (typeof window !== 'undefined' ? window.innerWidth : 1200) - 280), top: y - 12, transform: 'translate(-50%, -100%)' };
  return (
    <div  >
      <div ><span >{row.human_id || row.ref}</span> {row.name}</div>
      <div >
        <Ic k="calendar" size={11} /> D{row.left_day} → D{row.end_day} · {row.dev_hours || 0}h · {STATUS_LABEL[row.status] || row.status}
        {row.at_risk ? <span > · at-risk</span> : null}
      </div>
      <div >
        {kinds.map((k) => <span key={k} ><i  /> {SEG_LABEL[k] || k}</span>)}
      </div>
      {row.assignee?.id && <div ><ActAvatar person={row.assignee} size={15} /> {row.assignee.name}</div>}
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
