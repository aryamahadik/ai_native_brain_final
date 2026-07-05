'use client';

/* ============================================================================
   WORKFLOW CANVAS — a Jira-grade, hand-rolled node/arrow editor for ONE workflow.
   Draggable STATE nodes (rename · set start · cat/role) + directional ARROWS the
   user draws from any node edge. Arrows are ONE-WAY (a reverse arrow is a separate
   edge). Routing is a PURE function of node geometry, re-solved every drag frame:
   for each arrow we pick the pair of node SIDES that gives the shortest clean path
   AND penalize any anchor whose segment would cross another node box — so the line
   snaps to the nearest non-overlapping side and never sits on top of a node.

   Data model (matches products.store): workflow = { id,name,type,tag,icon,desc,
   official,active,initial, stages:[{id,name,cat,role,x,y}], transitions:[{id,src,dst}] }.
   Nodes are absolutely-positioned HTML (crisp text/inputs); arrows are one SVG layer
   beneath them. onChange(nextWorkflow) fires on every committed edit (parent persists).
   ========================================================================== */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/atmos-ui';
import './workflows.css';

const NW = 168;   // node width
const NH = 52;    // node height
const rid = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}`;
const clone = (o) => JSON.parse(JSON.stringify(o || {}));

const CAT_COLOR = { todo: 'var(--text-3)', active: 'var(--accent)', done: 'var(--success)' };
const CAT_LABEL = { todo: 'To Do', active: 'Active', done: 'Done' };

/* ---- normalize a workflow into a laid-out, edge-complete shape --------------- */
function ensureLayout(wf) {
  const w = clone(wf);
  w.stages = (w.stages || []).map((s, i) => ({
    id: s.id || rid('st'),
    name: s.name || 'State',
    cat: s.cat || 'active',
    role: s.role || '',
    x: typeof s.x === 'number' ? s.x : 60 + i * 210,
    y: typeof s.y === 'number' ? s.y : 150 + (i % 2) * 70,
  }));
  const ids = new Set(w.stages.map((s) => s.id));
  let edges = Array.isArray(w.transitions) && w.transitions.length
    ? w.transitions
    : w.stages.flatMap((s) => (s.next || []).map((d) => ({ src: s.id, dst: d })));
  const seen = new Set();
  w.transitions = [];
  edges.forEach((e) => {
    if (!e || !ids.has(e.src) || !ids.has(e.dst) || e.src === e.dst) return;
    const k = `${e.src}>${e.dst}`;
    if (seen.has(k)) return;
    seen.add(k);
    w.transitions.push({ id: e.id || `${e.src}__${e.dst}`, src: e.src, dst: e.dst });
  });
  if (!w.initial || !ids.has(w.initial)) w.initial = w.stages[0] ? w.stages[0].id : '';
  return w;
}

/* ---- geometry: the auto-routing core ---------------------------------------- */
function anchorsOf(n) {
  return [
    { x: n.x + NW / 2, y: n.y, nx: 0, ny: -1 },        // top
    { x: n.x + NW, y: n.y + NH / 2, nx: 1, ny: 0 },     // right
    { x: n.x + NW / 2, y: n.y + NH, nx: 0, ny: 1 },     // bottom
    { x: n.x, y: n.y + NH / 2, nx: -1, ny: 0 },         // left
  ];
}

// Liang–Barsky: does segment (x0,y0)-(x1,y1) intersect the axis-aligned rect?
function segHitsRect(x0, y0, x1, y1, rx, ry, rw, rh) {
  const xmin = rx, xmax = rx + rw, ymin = ry, ymax = ry + rh;
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dy = y1 - y0;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  if (clip(-dx, x0 - xmin) && clip(dx, xmax - x0) && clip(-dy, y0 - ymin) && clip(dy, ymax - y0)) return t0 < t1;
  return false;
}

// pick the (sourceSide, targetSide) pair minimizing distance, biased to facing sides, penalizing
// any pair whose straight segment crosses another node box → the arrow routes around, never over.
function bestAnchors(A, B, nodes) {
  const aA = anchorsOf(A), aB = anchorsOf(B);
  const cA = { x: A.x + NW / 2, y: A.y + NH / 2 };
  const cB = { x: B.x + NW / 2, y: B.y + NH / 2 };
  let best = { a: aA[1], b: aB[3] }, bestScore = Infinity;
  for (const pa of aA) {
    for (const pb of aB) {
      let score = Math.hypot(pa.x - pb.x, pa.y - pb.y);
      if (pa.nx * (cB.x - pa.x) + pa.ny * (cB.y - pa.y) < 0) score += 320;   // A side faces away from B
      if (pb.nx * (cA.x - pb.x) + pb.ny * (cA.y - pb.y) < 0) score += 320;   // B side faces away from A
      for (const n of nodes) {
        if (n.id === A.id || n.id === B.id) continue;
        if (segHitsRect(pa.x, pa.y, pb.x, pb.y, n.x - 12, n.y - 12, NW + 24, NH + 24)) { score += 1400; break; }
      }
      if (score < bestScore) { bestScore = score; best = { a: pa, b: pb }; }
    }
  }
  return best;
}

// a smooth path that exits/enters along each side's normal (so it visibly leaves the correct face) with a
// perpendicular `bow` to fan parallel/reverse edges apart. Arrowhead auto-orients at the target end.
function edgePath(a, b, bow) {
  const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const k = Math.max(46, dist * 0.42);
  const c1 = { x: a.x + a.nx * k, y: a.y + a.ny * k };
  const c2 = { x: b.x + b.nx * k, y: b.y + b.ny * k };
  if (bow) {
    const px = -(b.y - a.y) / dist, py = (b.x - a.x) / dist;
    c1.x += px * bow; c1.y += py * bow; c2.x += px * bow; c2.y += py * bow;
  }
  return `M${a.x},${a.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${b.x},${b.y}`;
}

/* ============================================================================ */
export default function WorkflowCanvas({ workflow, official, onChange, onClose }) {
  const [wf, setWf] = useState(() => ensureLayout(workflow));
  const [sel, setSel] = useState(null);         // { type:'node'|'edge', id }
  const canvasRef = useRef(null);
  const dragRef = useRef(null);                 // { id, dx, dy, moved }
  const linkRef = useRef(null);                 // { from }
  const [link, setLink] = useState(null);       // { from, x, y } live rubber-band
  const [, force] = useState(0);
  const readOnly = !!official;

  // wfRef always holds the latest workflow so mutations can build the next state WITHOUT running side
  // effects inside a setState updater (React updaters must be pure — StrictMode double-invokes them, which
  // would double-fire the network persist). Every mutation computes `next` from wfRef then calls apply().
  const wfRef = useRef(wf);
  useEffect(() => { wfRef.current = wf; }, [wf]);

  useEffect(() => { const nw = ensureLayout(workflow); wfRef.current = nw; setWf(nw); setSel(null); }, [workflow.id]);   // eslint-disable-line

  const apply = useCallback((next, persist = true) => {
    wfRef.current = next;
    setWf(next);
    if (persist && onChange) onChange(next);
  }, [onChange]);
  const commit = useCallback((next) => apply(next), [apply]);
  const nodeById = useMemo(() => { const m = {}; wf.stages.forEach((s) => { m[s.id] = s; }); return m; }, [wf.stages]);

  const toCanvas = (e) => {
    const el = canvasRef.current;
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left + el.scrollLeft, y: e.clientY - r.top + el.scrollTop };
  };

  /* ---- node drag + link drag (window listeners while active) ---------------- */
  useEffect(() => {
    const onMove = (e) => {
      if (dragRef.current) {
        const p = toCanvas(e);
        const d = dragRef.current;
        d.moved = true;
        setWf((cur) => {                         // pure updater (no side effect) — live drag, persisted on up
          const next = clone(cur);
          const s = next.stages.find((x) => x.id === d.id);
          if (s) { s.x = Math.max(0, Math.round(p.x - d.dx)); s.y = Math.max(0, Math.round(p.y - d.dy)); }
          return next;
        });
      } else if (linkRef.current) {
        const p = toCanvas(e);
        setLink({ from: linkRef.current.from, x: p.x, y: p.y });
      }
    };
    const onUp = (e) => {
      if (dragRef.current) {
        const d = dragRef.current; dragRef.current = null;
        if (d.moved) { if (onChange) onChange(wfRef.current); }   // persist the moved position (outside updater)
        else setSel({ type: 'node', id: d.id });
      } else if (linkRef.current) {
        const from = linkRef.current.from; linkRef.current = null; setLink(null);
        const p = toCanvas(e);
        const hit = wfRef.current.stages.find((s) => p.x >= s.x && p.x <= s.x + NW && p.y >= s.y && p.y <= s.y + NH);
        if (hit && hit.id !== from) addEdge(from, hit.id);
        else if (!hit) addNodeFrom(from, p.x - NW / 2, p.y - NH / 2);
      }
      force((n) => n + 1);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onChange]);

  /* ---- keyboard: delete selected ------------------------------------------- */
  useEffect(() => {
    const onKey = (e) => {
      if (readOnly) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel && !/input|textarea/i.test(e.target.tagName)) {
        e.preventDefault();
        if (sel.type === 'node') delNode(sel.id);
        else delEdge(sel.id);
      }
      if (e.key === 'Escape') { if (link) { linkRef.current = null; setLink(null); } else onClose && onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, link, readOnly]);

  /* ---- mutations (all build `next` from wfRef.current → apply(), never a side effect in an updater) ---- */
  const addEdge = (src, dst) => {
    if (readOnly) return;
    const cur = wfRef.current;
    if (cur.transitions.some((e) => e.src === src && e.dst === dst)) return;
    const next = clone(cur);
    next.transitions.push({ id: `${src}__${dst}_${Math.random().toString(36).slice(2, 5)}`, src, dst });
    apply(next);
  };
  const addNodeFrom = (src, x, y) => {
    if (readOnly) return;
    const id = rid('st');
    const next = clone(wfRef.current);
    next.stages.push({ id, name: 'New state', cat: 'active', role: '', x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) });
    if (src) next.transitions.push({ id: `${src}__${id}`, src, dst: id });
    apply(next);
    setSel({ type: 'node', id });
  };
  const addNode = () => {
    const el = canvasRef.current;
    addNodeFrom(null, (el ? el.scrollLeft : 0) + 80, (el ? el.scrollTop : 0) + 90);
  };
  const patchNode = (id, p, persist = true) => {
    const next = clone(wfRef.current);
    const s = next.stages.find((x) => x.id === id);
    if (s) Object.assign(s, p);
    apply(next, persist);
  };
  const delNode = (id) => {
    if (readOnly) return;
    const cur = wfRef.current;
    if (cur.stages.length <= 1) return;
    const next = clone(cur);
    next.stages = next.stages.filter((s) => s.id !== id);
    next.transitions = next.transitions.filter((e) => e.src !== id && e.dst !== id);
    if (next.initial === id) next.initial = next.stages[0].id;
    apply(next);
    setSel(null);
  };
  const delEdge = (eid) => {
    if (readOnly) return;
    const next = clone(wfRef.current);
    next.transitions = next.transitions.filter((e) => e.id !== eid);
    apply(next);
    setSel(null);
  };
  const setInitial = (id) => { if (readOnly) return; const next = clone(wfRef.current); next.initial = id; apply(next); };

  /* ---- geometry for render -------------------------------------------------- */
  const pairIndex = useMemo(() => {
    // fan multiple edges sharing an unordered pair apart with a signed bow.
    const groups = {};
    wf.transitions.forEach((e) => { const k = [e.src, e.dst].sort().join('~'); (groups[k] = groups[k] || []).push(e.id); });
    const idx = {};
    Object.values(groups).forEach((list) => {
      const n = list.length;
      list.forEach((eid, i) => { idx[eid] = n === 1 ? 0 : (i - (n - 1) / 2) * 30; });
    });
    return idx;
  }, [wf.transitions]);

  const bounds = useMemo(() => {
    let w = 900, h = 560;
    wf.stages.forEach((s) => { w = Math.max(w, s.x + NW + 120); h = Math.max(h, s.y + NH + 120); });
    return { w, h };
  }, [wf.stages]);

  const canvasSize = useMemo(() => (canvasRef.current ? { w: canvasRef.current.clientWidth, h: canvasRef.current.clientHeight } : { w: 900, h: 560 }), [wf.stages.length]);
  const svgW = Math.max(bounds.w, canvasSize.w);
  const svgH = Math.max(bounds.h, canvasSize.h);

  const selNode = sel && sel.type === 'node' ? nodeById[sel.id] : null;

  return (
    <div className="wfc-overlay" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose && onClose(); }}>
      <div className="wfc-shell">
        <div className="wfc-topbar">
          <button className="wfc-back" title="Back" onClick={onClose}><Icon name="chevLeft" size={16} /></button>
          <input className="wfc-title" value={wf.name} disabled={readOnly}
            onChange={(e) => setWf((c) => ({ ...c, name: e.target.value }))}
            onBlur={() => commit({ ...wf, name: (wf.name || '').trim() || 'Workflow' })} />
          <span className="wfc-count">{wf.stages.length} states · {wf.transitions.length} arrows</span>
          <span className="grow" />
          {!readOnly && <button className="wfc-btn" onClick={addNode}><Icon name="plus" size={13} /> Add state</button>}
          <button className="wfc-btn wfc-btn--primary" onClick={onClose}>Done</button>
        </div>

        <div className="wfc-hintbar">
          {readOnly
            ? <><Icon name="lock" size={12} /> This workflow is <b>locked</b> — the git → PR → merge → Verifying-gate → auto-bug + Sentry engine depends on these exact states. <b>Duplicate</b> it to build an editable custom flow.</>
            : <><Icon name="info" size={12} /> Drag a node to move it. Drag from a node’s <b>edge dot</b> to draw an arrow to another node — or onto empty space to spawn a new one. Click an arrow to select, <b>Delete</b> to remove.</>}
        </div>

        <div className="wfc-canvas" ref={canvasRef}
          onPointerDown={(e) => { if (e.target === e.currentTarget || e.target.tagName === 'svg' || e.target.classList.contains('wfc-grid')) setSel(null); }}>
          <div className="wfc-grid" style={{ width: svgW, height: svgH }} />
          <svg className="wfc-edges" width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`}>
            <defs>
              <marker id="wfc-arrow" markerWidth="11" markerHeight="11" refX="8.5" refY="4" orient="auto" markerUnits="userSpaceOnUse">
                <path d="M0,0 L9,4 L0,8 Z" className="wfc-arrowhead" />
              </marker>
              <marker id="wfc-arrow-sel" markerWidth="11" markerHeight="11" refX="8.5" refY="4" orient="auto" markerUnits="userSpaceOnUse">
                <path d="M0,0 L9,4 L0,8 Z" className="wfc-arrowhead wfc-arrowhead--sel" />
              </marker>
            </defs>
            {wf.transitions.map((e) => {
              const A = nodeById[e.src], B = nodeById[e.dst];
              if (!A || !B) return null;
              const { a, b } = bestAnchors(A, B, wf.stages);
              const dpath = edgePath(a, b, pairIndex[e.id] || 0);
              const on = sel && sel.type === 'edge' && sel.id === e.id;
              return (
                <g key={e.id}>
                  <path d={dpath} className="wfc-edge-hit" onPointerDown={(ev) => { ev.stopPropagation(); setSel({ type: 'edge', id: e.id }); }} />
                  <path d={dpath} className={`wfc-edge ${on ? 'is-sel' : ''}`} markerEnd={`url(#${on ? 'wfc-arrow-sel' : 'wfc-arrow'})`} />
                </g>
              );
            })}
            {link && nodeById[link.from] && (() => {
              const A = nodeById[link.from];
              const c = { x: A.x + NW / 2, y: A.y + NH / 2 };
              return <line x1={c.x} y1={c.y} x2={link.x} y2={link.y} className="wfc-linkline" markerEnd="url(#wfc-arrow-sel)" />;
            })()}
          </svg>

          {wf.stages.map((s) => {
            const isSel = sel && sel.type === 'node' && sel.id === s.id;
            const isInitial = wf.initial === s.id;
            return (
              <div key={s.id} className={`wfc-node ${isSel ? 'is-sel' : ''} ${isInitial ? 'is-initial' : ''}`}
                style={{ left: s.x, top: s.y, width: NW, height: NH, '--wfc-cat': CAT_COLOR[s.cat] || CAT_COLOR.active }}
                onPointerDown={(e) => {
                  if (readOnly) { setSel({ type: 'node', id: s.id }); return; }
                  if (e.target.classList.contains('wfc-port') || e.target.closest('.wfc-node__del') || e.target.tagName === 'INPUT') return;
                  e.stopPropagation();
                  const p = toCanvas(e);
                  dragRef.current = { id: s.id, dx: p.x - s.x, dy: p.y - s.y, moved: false };
                }}>
                <span className="wfc-node__dot" />
                {isInitial && <span className="wfc-node__badge" title="The default starting stage">START</span>}
                {isSel && !readOnly
                  ? <input className="wfc-node__name-in" autoFocus value={s.name}
                      onChange={(e) => patchNode(s.id, { name: e.target.value }, false)}
                      onBlur={(e) => patchNode(s.id, { name: (e.target.value || '').trim() || 'State' })}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} />
                  : <span className="wfc-node__name" title={s.name}>{s.name}</span>}
                {!readOnly && (
                  <>
                    {[['top', NW / 2, 0], ['right', NW, NH / 2], ['bottom', NW / 2, NH], ['left', 0, NH / 2]].map(([k, px, py]) => (
                      <span key={k} className={`wfc-port wfc-port--${k}`} title="Drag to connect"
                        onPointerDown={(e) => { e.stopPropagation(); linkRef.current = { from: s.id }; const p = toCanvas(e); setLink({ from: s.id, x: p.x, y: p.y }); }} />
                    ))}
                    {isSel && (
                      <button className="wfc-node__del" title="Delete state" onPointerDown={(e) => e.stopPropagation()} onClick={() => delNode(s.id)}>
                        <Icon name="trash" size={11} />
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* inspector — the selected node's cat / role / start / delete + edge delete */}
        {!readOnly && selNode && (
          <div className="wfc-inspector">
            <span className="wfc-insp__t">{selNode.name}</span>
            <span className="wfc-insp__grp">
              <span className="wfc-insp__l">Status kind</span>
              {['todo', 'active', 'done'].map((cc) => (
                <button key={cc} className={`wfc-chip ${selNode.cat === cc ? 'is-on' : ''}`} style={{ '--wfc-cat': CAT_COLOR[cc] }}
                  onClick={() => patchNode(selNode.id, { cat: cc })}><span className="wfc-chip__dot" />{CAT_LABEL[cc]}</button>
              ))}
            </span>
            <span className="wfc-insp__l" style={{ marginLeft: 4 }}>To Do · Active · Done — the state’s status band on the board.</span>
            <span className="grow" />
            {wf.initial !== selNode.id && <button className="wfc-btn" onClick={() => setInitial(selNode.id)}><Icon name="flag" size={12} /> Set as start</button>}
            <button className="wfc-btn wfc-btn--danger" onClick={() => delNode(selNode.id)}><Icon name="trash" size={12} /> Delete state</button>
          </div>
        )}
        {!readOnly && sel && sel.type === 'edge' && (
          <div className="wfc-inspector">
            <span className="wfc-insp__t">Arrow selected</span>
            <span className="wfc-insp__l">A one-way transition. Add a second arrow the other way to allow going back.</span>
            <span className="grow" />
            <button className="wfc-btn wfc-btn--danger" onClick={() => delEdge(sel.id)}><Icon name="trash" size={12} /> Delete arrow</button>
          </div>
        )}
      </div>
    </div>
  );
}
