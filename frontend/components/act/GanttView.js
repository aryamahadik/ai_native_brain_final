// Act → Gantt: the SELF-COMPUTING schedule, premium. Bars positioned from the engine's computed dates and
// painted by the color-state machine (green/red trailing, blue slip, red-leading blocked=hatch vs
// contention=dots, split, orange OOO). Month header band, today marker, swimlanes, dependency arrows, a rich
// hover-decode popover (every slip names its cause), progress underlay, zoom, click-to-highlight-blockers.
import React, { useMemo, useState, useRef } from 'react';
import { Ic } from './icons';
import { COLOR_META, STATUS_LABEL, ActAvatar, isClosed, fmtDate } from './util';

const ZOOMS = { day: 46, week: 17, sprint: 10 };
const GUTTER = 240;
const ROW_H = 40;
const LANE_HDR = 26;
const LANE_PAD = 10;
const DAY = 86400000;
const parse = (s) => (s ? new Date(s.length <= 10 ? `${s}T00:00:00` : s) : null);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function GanttView({ tasks, allTasks, rollup, onOpen, regionWarning }) {
  const [zoom, setZoom] = useState('day');
  const [sel, setSel] = useState(null);
  const [hover, setHover] = useState(null);   // { task, x, y }
  const dayW = ZOOMS[zoom];
  const tree = allTasks || tasks;

  const lanes = useMemo(() => {
    const t = tasks.filter((x) => (x.sched || {}).planned_starts_at);
    const order = [...t].sort((a, b) => ((a.sched.lane ?? 9) - (b.sched.lane ?? 9)) || ((a.position || 0) - (b.position || 0)));
    const out = []; const seen = {};
    order.forEach((x) => { const k = x.assignee?.id || '__un'; if (!seen[k]) { seen[k] = { key: k, person: x.assignee, items: [] }; out.push(seen[k]); } seen[k].items.push(x); });
    return out;
  }, [tasks]);

  const range = useMemo(() => {
    const ds = [];
    tasks.forEach((t) => { const s = parse(t.sched?.planned_starts_at), e = parse(t.sched?.planned_ends_at); if (s) ds.push(s); if (e) ds.push(e); });
    const now = new Date(); ds.push(now);
    if (ds.length <= 1) return { start: new Date(now.getFullYear(), now.getMonth(), now.getDate()), days: 21 };
    let min = new Date(Math.min(...ds)), max = new Date(Math.max(...ds));
    min = new Date(min.getFullYear(), min.getMonth(), min.getDate() - 1);
    max = new Date(max.getFullYear(), max.getMonth(), max.getDate() + 2);
    return { start: min, days: Math.max(7, Math.ceil((max - min) / DAY) + 1) };
  }, [tasks]);

  const xOf = (dt) => Math.max(0, ((parse(dt) - range.start) / DAY) * dayW);
  const trackW = range.days * dayW;

  // y for each task (lane header offset included)
  const yOf = useMemo(() => { let y = 0; const map = {}; lanes.forEach((ln) => { y += LANE_HDR; ln.items.forEach((it) => { map[it.id] = y + ROW_H / 2; y += ROW_H; }); y += LANE_PAD; }); return map; }, [lanes]);
  const totalH = useMemo(() => { let y = 0; lanes.forEach((ln) => { y += LANE_HDR + ln.items.length * ROW_H + LANE_PAD; }); return y; }, [lanes]);

  const highlight = useMemo(() => {
    if (!sel) return null;
    const s = new Set([sel]); const t = tasks.find((x) => x.id === sel);
    (t?.blocked_by || []).forEach((b) => s.add(b));
    tasks.forEach((x) => { if ((x.blocked_by || []).includes(sel)) s.add(x.id); });
    return s;
  }, [sel, tasks]);

  // day columns + month bands
  const cols = [], months = [];
  for (let i = 0; i < range.days; i += 1) {
    const d = new Date(range.start.getTime() + i * DAY);
    cols.push({ i, d, weekend: d.getDay() === 0 || d.getDay() === 6 });
    if (d.getDate() === 1 || i === 0) months.push({ i, label: `${MONTHS[d.getMonth()]} ${d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() : ''}`.trim() });
  }
  months.forEach((m, k) => { m.w = ((months[k + 1]?.i ?? range.days) - m.i) * dayW; });
  const now = new Date();
  const nowX = (now >= range.start && (now - range.start) / DAY <= range.days) ? xOf(now.toISOString()) : null;

  const arrows = [];
  tasks.forEach((t) => (t.blocked_by || []).forEach((b) => {
    const bt = tasks.find((x) => x.id === b);
    if (!bt?.sched?.planned_ends_at || !t.sched?.planned_starts_at || yOf[bt.id] == null || yOf[t.id] == null) return;
    arrows.push({ x1: xOf(bt.sched.planned_ends_at), y1: yOf[bt.id], x2: xOf(t.sched.planned_starts_at), y2: yOf[t.id],
      dim: highlight && !(highlight.has(t.id) && highlight.has(b)), cross: bt.initiative_id !== t.initiative_id });
  }));

  return (
    <div className="act-gantt">
      <div className="act-gantt-bar">
        <div className="act-zoom">
          {Object.keys(ZOOMS).map((z) => <button key={z} className={`act-zoom-b${zoom === z ? ' on' : ''}`} onClick={() => setZoom(z)}>{z[0].toUpperCase() + z.slice(1)}</button>)}
        </div>
        <GanttLegend />
      </div>
      {regionWarning && <div className="act-warn-chip"><Ic k="warn" size={13} /> {regionWarning}</div>}

      <div className="act-gantt-scroll">
        <div className="act-gantt-inner" style={{ width: GUTTER + trackW }}>
          {/* month band */}
          <div className="act-g-months" style={{ height: 22 }}>
            <div className="act-g-gutter act-g-gutter--mon" style={{ width: GUTTER }} />
            <div className="act-g-track" style={{ width: trackW }}>
              {months.map((m) => <span key={m.i} className="act-g-mon" style={{ left: m.i * dayW, width: m.w }}>{m.label}</span>)}
            </div>
          </div>
          {/* day header */}
          <div className="act-g-headrow" style={{ height: 28 }}>
            <div className="act-g-gutter act-g-gutter--head" style={{ width: GUTTER }}>Task · {tasks.length}</div>
            <div className="act-g-track" style={{ width: trackW }}>
              {cols.map((c) => (
                <div key={c.i} className={`act-g-daycol${c.weekend ? ' wknd' : ''}${c.d.toDateString() === now.toDateString() ? ' today' : ''}`} style={{ left: c.i * dayW, width: dayW }}>
                  <span className="act-g-dnum">{c.d.getDate()}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="act-g-body" style={{ position: 'relative', height: totalH }}>
            <div className="act-g-bands" style={{ left: GUTTER, width: trackW, height: totalH }}>
              {cols.filter((c) => c.weekend).map((c) => <div key={c.i} className="act-g-band" style={{ left: c.i * dayW, width: dayW }} />)}
              {nowX != null && <div className="act-g-now" style={{ left: nowX }}><span className="act-g-now-pin">Today</span></div>}
            </div>

            <svg className="act-g-arrows" style={{ left: GUTTER, width: trackW, height: totalH }}>
              {arrows.map((a, i) => { const mx = Math.max(a.x1 + 12, (a.x1 + a.x2) / 2);
                return <path key={i} className={`act-g-arrow${a.dim ? ' dim' : ''}${a.cross ? ' cross' : ''}`}
                  d={`M${a.x1} ${a.y1} C ${mx} ${a.y1}, ${mx} ${a.y2}, ${a.x2 - 7} ${a.y2}`} markerEnd="url(#act-arr)" />; })}
              <defs><marker id="act-arr" markerWidth="8" markerHeight="8" refX="6" refY="3.6" orient="auto"><path d="M0 0L7 3.6L0 7Z" fill="var(--ink-4)" /></marker></defs>
            </svg>

            {lanes.map((ln) => (
              <div key={ln.key} className="act-g-lane">
                <div className="act-g-lanehdr" style={{ width: GUTTER + trackW }}>
                  {ln.person?.id ? <ActAvatar person={ln.person} size={18} /> : <span className="act-av-empty act-av-empty--sm" />}
                  <span className="act-g-lanename">{ln.person?.name || 'Unassigned'}</span>
                  <span className="act-g-lanecount">{ln.items.length}</span>
                </div>
                {ln.items.map((t) => {
                  const left = xOf(t.sched.planned_starts_at);
                  const w = Math.max(10, xOf(t.sched.planned_ends_at) - left);
                  const dim = highlight && !highlight.has(t.id);
                  return (
                    <div key={t.id} className="act-g-row" style={{ height: ROW_H }}>
                      <div className="act-g-gutter" style={{ width: GUTTER }} onClick={() => onOpen(t)} title={t.title}>
                        <span className={`act-g-flowdot act-g-flowdot--${t.flow}`} />
                        <span className="act-g-ref">{t.human_id || t.task_ref}</span>
                        <span className="act-g-name">{t.title}</span>
                      </div>
                      <div className="act-g-track" style={{ width: trackW }}>
                        <GanttBar t={t} left={left} width={w} dim={dim} selected={sel === t.id}
                          onClick={() => { setSel(sel === t.id ? null : t.id); onOpen(t); }}
                          onHover={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover({ task: t, x: r.left + r.width / 2, y: r.top }); }}
                          onLeave={() => setHover(null)} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            {lanes.length === 0 && <div className="act-empty" style={{ padding: 50 }}>No scheduled tasks — set dev-hours & assignees, then compute the schedule.</div>}
          </div>
        </div>
      </div>
      {hover && <BarPopover {...hover} />}
    </div>
  );
}

function GanttBar({ t, left, width, dim, selected, onClick, onHover, onLeave }) {
  const s = t.sched || {};
  const stripes = s.split && s.split.length ? s.split : [{ rule: s.color || 'neutral', detail: s.cause }];
  const closed = isClosed(t);
  const prog = closed ? 1 : (s.actual_start ? 0.5 : 0);
  return (
    <div className={`act-bar${dim ? ' dim' : ''}${selected ? ' sel' : ''}${closed ? ' closed' : ''}${(s.cause || {}).kind === 'regression' ? ' reg' : ''}`}
      style={{ left, width }} onClick={(e) => { e.stopPropagation(); onClick(); }} onMouseEnter={onHover} onMouseLeave={onLeave}>
      <div className="act-bar-stripes">
        {stripes.map((st, i) => { const m = COLOR_META[st.rule] || COLOR_META.neutral;
          return <span key={i} className={`act-bar-seg pat-${m.pat}`} style={{ background: m.c }} />; })}
      </div>
      {prog > 0 && <div className="act-bar-prog" style={{ width: `${prog * 100}%` }} />}
      {width > 50 && (
        <span className="act-bar-face">
          {t.assignee?.id && <ActAvatar person={t.assignee} size={17} />}
          {t.dev_hours ? <span className="act-bar-h">{t.dev_hours}h</span> : null}
        </span>
      )}
    </div>
  );
}

function BarPopover({ task, x, y }) {
  const s = task.sched || {};
  const stripes = s.split && s.split.length ? s.split : (s.color && s.color !== 'neutral' ? [{ rule: s.color, detail: s.cause }] : []);
  const lines = stripes.map((st) => {
    const d = st.detail || {};
    if (st.rule === 'red_blocked') return ['Blocked', `waiting on ${d.blocker_ref || ''} (${d.blocker_owner || ''})`];
    if (st.rule === 'red_contention') return ['Contention', `also on ${(d.tickets || []).join(', ')}`];
    if (st.rule === 'red') return [d.kind === 'regression' ? 'Regression' : 'Overrun', d.child_ref ? `bug ${d.child_ref}` : 'extended hours'];
    if (st.rule === 'blue') return ['Slipped start', 'real start later than planned'];
    if (st.rule === 'green') return ['Early', 'finished ahead of plan'];
    if (st.rule === 'orange') return ['Calendar', 'OOO / weekend pushed work'];
    return [(COLOR_META[st.rule] || {}).label || st.rule, ''];
  });
  const style = { left: Math.min(Math.max(12, x), window.innerWidth - 280), top: y - 12, transform: 'translate(-50%, -100%)' };
  return (
    <div className="act-barpop" style={style}>
      <div className="act-barpop-head"><span className="act-barpop-ref">{task.task_ref}</span> {task.title}</div>
      <div className="act-barpop-dates"><Ic k="calendar" size={11} /> {fmtDate(s.planned_starts_at)} → {fmtDate(s.planned_ends_at)} · {task.dev_hours || 0}h · {STATUS_LABEL[task.status] || task.status}</div>
      {lines.map((l, i) => (
        <div key={i} className="act-barpop-state"><b>{l[0]}</b>{l[1] ? <span> — {l[1]}</span> : null}</div>
      ))}
    </div>
  );
}

function GanttLegend() {
  const items = ['neutral', 'green', 'red', 'blue', 'red_blocked', 'red_contention', 'orange'];
  return (
    <div className="act-g-legend">
      {items.map((k) => { const m = COLOR_META[k];
        return <span key={k} className="act-g-leg"><i className={`pat-${m.pat}`} style={{ background: m.c }} /> {m.label}</span>; })}
    </div>
  );
}
