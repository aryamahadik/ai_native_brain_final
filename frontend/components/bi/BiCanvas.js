'use client';

/*
  BiCanvas — the dashboard's row/column canvas: drag a tile anywhere, drop it beside or above
  another, drag the seam between two columns to rebalance them, drag a tile's bottom edge to make it
  taller. This REPLACES the old S/M/L span buttons, which were the entire placement model.

  It is a deliberate port of the Pages editor's block canvas (components/pages/PageEditor.js), so the
  gesture and the yellow dotted drop target are literally the same thing the user already knows from
  a Codex page. Four properties of that implementation are load-bearing and are kept verbatim:

  1. NATIVE POINTER EVENTS ON `window`, not a DnD library and not HTML5 drag. The app root carries
     `zoom`, and a library doing its own getBoundingClientRect transform math breaks under it —
     whereas PointerEvent.clientX/Y and getBoundingClientRect() are in the SAME post-zoom space, so
     every comparison below is consistent for free. It also means BI's existing HTML5 field-drag
     (BiPanels) and this tile-drag are different systems that cannot collide.
  2. THE THREE DROP LAYERS ARE ABSOLUTE CHILDREN of `.bi-colitem`, never wrappers, because the hit
     test walks `:scope > .bi-col` / `:scope > .bi-colitem`. A wrapper silently kills drag, with no
     error anywhere.
  3. `data-bid` lives on `.bi-colitem` — it is what the hit test reads back.
  4. The 3-level resolve (row by Y band -> column by X, with a nearest-column fallback for the page
     padding -> item by Y) and the `edge = min(48, colWidth * 0.25)` zone rule.

  ONE deliberate divergence: Pages' `normalizeSpans` forces span:1 on every column of a row (equal
  widths). Copying that would erase every column resize the instant anything else moved — the bug
  would present as "resize doesn't stick". `normalizeRows` below keeps the user's width.

  PERSISTENCE: `onLayout` is called on pointer-UP only, never per pointermove. It does a network
  save; firing it 60x/second would hammer the store and race its own optimistic update.
*/

import { useCallback, useMemo, useRef, useState } from 'react';

const MIN_COL_PX = 140;     // a column narrower than this cannot render a legible chart
const MIN_H = 180;          // matches the tile-height floor: below this ECharts clips its own axis
const MAX_H = 900;

const rnd = () => Math.random().toString(36).slice(2, 9);

/* Group a flat layout array into rows -> columns -> items, exactly as PageEditor does.
   A tile with no `row` is its own full-width row, which is what makes an OLD layout persisted as
   `{chart_id, span:6}` degrade to a clean vertical stack instead of crashing. */
export function groupRows(items) {
  const rows = [];
  let cur = null;
  for (const it of items) {
    const rid = it.row || null;
    if (rid && cur && cur.rid === rid) cur.items.push(it);
    else { cur = { rid: rid || `solo-${it.chart_id}`, items: [it] }; rows.push(cur); }
  }
  for (const row of rows) {
    const cols = []; const map = {};
    for (const it of row.items) {
      const key = it.col || it.chart_id;
      if (!map[key]) { map[key] = { key, w: 1, items: [] }; cols.push(map[key]); }
      map[key].items.push(it);
    }
    // A column's width is the first width any tile IN it declares — not the first tile's. Reading it
    // off item[0] meant stacking a fresh tile on top of a column the user had widened silently reset
    // that column to 1 (the fresh tile carries no `w`).
    for (const c of cols) {
      const declared = c.items.find((i) => Number(i.w) > 0);
      c.w = declared ? Number(declared.w) : 1;
    }
    row.cols = cols;
  }
  return rows;
}

/* A row that has collapsed to one column is not a row any more — strip its layout keys so it goes
   back to plain full width. Unlike Pages this does NOT clamp `w`. */
export function normalizeRows(arr) {
  const colsByRow = {};
  const widthOf = {};                     // "row|col" -> the first width any tile in it declares
  for (const t of arr) {
    if (!t.row) continue;
    const col = t.col || t.chart_id;
    (colsByRow[t.row] = colsByRow[t.row] || new Set()).add(col);
    const k = `${t.row}|${col}`;
    if (widthOf[k] == null && Number(t.w) > 0) widthOf[k] = Number(t.w);
  }
  return arr.map((t) => {
    if (!t.row || (colsByRow[t.row] || new Set()).size <= 1) {
      const { row, col, w, ...rest } = t;                          // eslint-disable-line no-unused-vars
      return rest;
    }
    // Every tile STACKED in one column must persist the SAME width, or the next grouping pass reads
    // whichever value happens to come first and the column jumps back to 1.
    return { ...t, w: widthOf[`${t.row}|${t.col || t.chart_id}`] || 1 };
  });
}

export default function BiCanvas({ items, onLayout, renderItem }) {
  const rootRef = useRef(null);
  const dragInfo = useRef(null);
  const dropRef = useRef(null);
  const [dragId, setDragId] = useState(null);
  const [drop, setDrop] = useState(null);          // { id, zone: 'left'|'right'|'top'|'bottom' }
  const [preview, setPreview] = useState(null);    // live resize, LOCAL only until pointerup
  /* The committed value is read from a REF, not from inside a setState updater. React may invoke an
     updater twice (StrictMode), and `onLayout` writes to the network — a double call would fire two
     saves that race each other. */
  const previewRef = useRef(null);
  const setPreviewNow = useCallback((p) => { previewRef.current = p; setPreview(p); }, []);

  const rows = useMemo(() => groupRows(items || []), [items]);

  // ── move ──────────────────────────────────────────────────────────────────────────────────
  const applyDrop = useCallback((srcId, targetId, zone) => {
    const arr = (items || []).slice();
    const si = arr.findIndex((t) => t.chart_id === srcId); if (si < 0) return;
    const [src] = arr.splice(si, 1);
    const ti = arr.findIndex((t) => t.chart_id === targetId); if (ti < 0) return;
    const tgt = arr[ti];
    const colKey = (t) => (t && (t.col || t.chart_id));
    if (zone === 'left' || zone === 'right') {
      // a NEW column beside the target's column
      let rowId = tgt.row;
      if (!rowId) { rowId = `row_${rnd()}`; arr[ti] = { ...tgt, row: rowId, col: tgt.chart_id, w: 1 }; }
      const cur = arr[ti]; const tCol = colKey(cur);
      let s = ti; while (s > 0 && arr[s - 1].row === rowId && colKey(arr[s - 1]) === tCol) s -= 1;
      let en = ti; while (en < arr.length - 1 && arr[en + 1].row === rowId && colKey(arr[en + 1]) === tCol) en += 1;
      arr.splice(zone === 'left' ? s : en + 1, 0, { ...src, row: rowId, col: `col_${rnd()}`, w: 1 });
    } else if (tgt.row) {
      // STACK inside the target's column, above or below it
      const cid = colKey(tgt);
      if (!tgt.col) arr[ti] = { ...tgt, col: cid };
      const { w, ...rest } = src;                                   // eslint-disable-line no-unused-vars
      arr.splice(zone === 'top' ? ti : ti + 1, 0, { ...rest, row: tgt.row, col: cid });
    } else {
      const { row, col, w, ...solo } = src;                         // eslint-disable-line no-unused-vars
      arr.splice(zone === 'top' ? ti : ti + 1, 0, solo);
    }
    onLayout(normalizeRows(arr));
  }, [items, onLayout]);

  const onMove = useCallback((e) => {
    const inf = dragInfo.current; const cont = rootRef.current;
    if (!inf || !cont) return;
    if (!inf.moved && Math.hypot(e.clientX - inf.sx, e.clientY - inf.sy) < 4) return;   // dead zone
    if (!inf.moved) { inf.moved = true; setDragId(inf.id); }

    // Resolve in 3 levels: the ROW under the cursor (Y band) -> the COLUMN under it (X, falling back
    // to the nearest column in that row so the canvas gutter is still a valid target) -> the TILE in
    // that column nearest the cursor (Y).
    let colEl = null; let colR = null; let fallback = null;
    for (const rowEl of cont.querySelectorAll(':scope > .bi-row')) {
      const rr = rowEl.getBoundingClientRect();
      if (rr.height < 1 || e.clientY < rr.top || e.clientY > rr.bottom) continue;
      for (const el of rowEl.querySelectorAll(':scope > .bi-col')) {
        const cr = el.getBoundingClientRect();
        if (cr.width < 1) continue;
        if (e.clientX >= cr.left && e.clientX <= cr.right) { colEl = el; colR = cr; break; }
        const d = Math.min(Math.abs(e.clientX - cr.left), Math.abs(e.clientX - cr.right));
        if (!fallback || d < fallback.d) fallback = { el, cr, d };
      }
      break;
    }
    if (!colEl && fallback) { colEl = fallback.el; colR = fallback.cr; }
    if (!colEl) { dropRef.current = null; setDrop(null); return; }

    let blkEl = null; let blkR = null; let best = Infinity;
    for (const bel of colEl.querySelectorAll(':scope > .bi-colitem')) {
      if (bel.dataset.bid === inf.id) continue;
      const br = bel.getBoundingClientRect();
      if (br.height < 1) continue;
      if (e.clientY >= br.top && e.clientY <= br.bottom) { blkEl = bel; blkR = br; break; }
      const d = e.clientY < br.top ? br.top - e.clientY : e.clientY - br.bottom;
      if (d < best) { best = d; blkEl = bel; blkR = br; }
    }
    if (!blkEl) { dropRef.current = null; setDrop(null); return; }

    // A NEW COLUMN is the deliberate gesture of dragging to the column's true left/right edge; the
    // whole middle is reorder, decided by the tile's vertical midpoint (robust when the cursor sits
    // just outside the box).
    const edge = Math.min(48, colR.width * 0.25);
    const mid = blkR.top + blkR.height / 2;
    const zone = e.clientX > colR.right - edge ? 'right'
      : e.clientX < colR.left + edge ? 'left'
        : (e.clientY < mid ? 'top' : 'bottom');
    const d = { id: blkEl.dataset.bid, zone };
    dropRef.current = d; setDrop(d);
  }, []);

  const endMove = useCallback(() => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', endMove);
    const inf = dragInfo.current; const d = dropRef.current;
    dragInfo.current = null; dropRef.current = null;
    setDragId(null); setDrop(null);
    if (inf && inf.moved && d && d.id && d.id !== inf.id) applyDrop(inf.id, d.id, d.zone);
  }, [onMove, applyDrop]);

  const startMove = useCallback((e, item) => {
    e.preventDefault();                    // no native drag, no text selection
    dragInfo.current = { id: item.chart_id, sx: e.clientX, sy: e.clientY, moved: false };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', endMove);
  }, [onMove, endMove]);

  // ── resize: column width ──────────────────────────────────────────────────────────────────
  const startColResize = useCallback((e, row, ci) => {
    e.preventDefault();
    e.stopPropagation();                   // must never reach the move grip
    const a = row.cols[ci]; const b = row.cols[ci + 1];
    if (!a || !b) return;
    const root = rootRef.current;
    const px = (key) => {
      const el = root?.querySelector(`.bi-col[data-colkey="${CSS.escape(key)}"]`);
      return el ? el.getBoundingClientRect().width : 0;
    };
    const info = { x0: e.clientX, wa: a.w || 1, wb: b.w || 1, pa: px(a.key), pb: px(b.key) };
    const total = info.pa + info.pb; const sum = info.wa + info.wb;
    if (total < MIN_COL_PX * 2) return;
    const move = (ev) => {
      const want = Math.max(MIN_COL_PX, Math.min(total - MIN_COL_PX, info.pa + (ev.clientX - info.x0)));
      const wa = Math.round((want / total) * sum * 20) / 20;              // 0.05 steps
      setPreviewNow({ kind: 'w', w: { [a.key]: wa, [b.key]: Math.round((sum - wa) * 20) / 20 } });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const p = previewRef.current;
      setPreviewNow(null);
      if (p?.kind === 'w') {
        onLayout((items || []).map((t) => {
          const k = t.col || t.chart_id;
          return t.row === row.rid && p.w[k] != null ? { ...t, w: p.w[k] } : t;
        }));
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [items, onLayout, setPreviewNow]);

  // ── resize: tile height ───────────────────────────────────────────────────────────────────
  const startHeightResize = useCallback((e, item) => {
    e.preventDefault();
    e.stopPropagation();
    const h0 = Number(item.h) > 0 ? Number(item.h) : 320;
    const y0 = e.clientY;
    const move = (ev) => {
      const h = Math.max(MIN_H, Math.min(MAX_H, Math.round(h0 + (ev.clientY - y0))));
      setPreviewNow({ kind: 'h', id: item.chart_id, h });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const p = previewRef.current;
      setPreviewNow(null);
      if (p?.kind === 'h') {
        onLayout((items || []).map((t) => (t.chart_id === p.id ? { ...t, h: p.h } : t)));
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [items, onLayout, setPreviewNow]);

  const dragging = dragId != null;

  return (
    <div className="bi-canvas-root" ref={rootRef}>
      {rows.map((row) => (
        <div className={`bi-row${row.cols.length > 1 ? ' bi-row--cols' : ''}`} key={row.rid}>
          {row.cols.map((col, ci) => {
            const w = (preview?.kind === 'w' && preview.w[col.key] != null) ? preview.w[col.key] : col.w;
            return (
              <div className="bi-col" data-colkey={col.key} key={col.key}
                style={row.cols.length > 1 ? { flex: `${w} 1 0`, minWidth: 0 } : { width: '100%' }}>
                {col.items.map((it) => {
                  const dz = drop && drop.id === it.chart_id ? drop.zone : null;
                  const isSrc = dragId === it.chart_id;
                  /* Live SIZE preview: a left/right drop normally ADDS a column, so the incoming tile
                     ends up with nCols/(nCols+1) of THIS item's width and the ghost visibly narrows.
                     EXCEPTION: applyDrop splices the source OUT first, so when the source is already
                     a lone column of THIS row the count is unchanged. */
                  const srcColGone = dragging
                    && row.cols.some((c) => c.items.length === 1 && c.items[0].chart_id === dragId);
                  const nAfter = row.cols.length + (srcColGone ? 0 : 1);
                  const ghostW = (dz === 'left' || dz === 'right')
                    ? `${(100 * row.cols.length) / nAfter}%` : undefined;
                  const h = (preview?.kind === 'h' && preview.id === it.chart_id)
                    ? preview.h : (Number(it.h) > 0 ? Number(it.h) : 320);
                  return (
                    <div className={`bi-colitem${dz ? ' bi-colitem--target' : ''}`}
                      data-bid={it.chart_id} key={it.chart_id}>
                      {dragging && !isSrc ? <span className="bi-dropzone" aria-hidden="true" /> : null}
                      {dz ? <span className={`bi-dropghost bi-dropghost--${dz}`} aria-hidden="true"
                        style={ghostW ? { width: ghostW } : undefined} /> : null}
                      {dz ? <span className={`bi-dropline bi-dropline--${dz}`} aria-hidden="true" /> : null}
                      {renderItem(it, {
                        height: h,
                        dragging: isSrc,
                        onMoveStart: (ev) => startMove(ev, it),
                        onHeightStart: (ev) => startHeightResize(ev, it),
                      })}
                    </div>
                  );
                })}
                {row.cols.length > 1 && ci < row.cols.length - 1 ? (
                  <span className="bi-colresize" role="separator" aria-orientation="vertical"
                    title="Drag to resize" onPointerDown={(e) => startColResize(e, row, ci)} />
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
