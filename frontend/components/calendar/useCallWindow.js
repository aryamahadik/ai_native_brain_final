'use client';

/*
  useCallWindow — the window manager for the meeting call surface (Google-Meet / Zoom grade).

  Modes:
    · 'normal'  — a floating, DRAGGABLE + RESIZABLE window (position + size persisted to localStorage)
    · 'max'     — fills the viewport (maximized, still in-page)
    · 'min'     — a compact picture-in-picture pill parked in a corner (draggable)
    plus native FULLSCREEN (Fullscreen API) on the room element, tracked separately from 'max'.

  ZOOM SAFETY (load-bearing): the app shell applies `.app { zoom: var(--zoom) }`. getBoundingClientRect /
  pointer coords are in the ZOOMED visual space while a CSS transform/left/top inside that ancestor is in
  PRE-zoom layout space — mixing them mis-places the window by (1-zoom)x distance (the same class of bug as
  the remote-caret drift). The call window is therefore PORTALED TO document.body (outside `.app`), where
  1 CSS px === 1 pointer px, so drag/resize math is exact at any zoom. Do not render it inside `.app`.

  Pointer Events are used (not mouse) so it works with trackpad, touch and pen, and setPointerCapture keeps
  the drag alive if the cursor outruns the element. Movement is committed in a rAF so a fast drag can't
  queue more state updates than the browser can paint.
*/

import { useCallback, useEffect, useRef, useState } from 'react';

const LS_KEY = 'atmos_call_window';
const MIN_W = 460;
const MIN_H = 340;
const PIP_W = 300;   // minimized pill size
const PIP_H = 188;
const MARGIN = 12;

const vw = () => (typeof window === 'undefined' ? 1280 : window.innerWidth);
const vh = () => (typeof window === 'undefined' ? 800 : window.innerHeight);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function defaultRect() {
  const w = Math.round(clamp(vw() * 0.78, MIN_W, 1240));
  const h = Math.round(clamp(vh() * 0.8, MIN_H, 820));
  return { x: Math.round((vw() - w) / 2), y: Math.round((vh() - h) / 2), w, h };
}

function loadRect() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (raw && typeof raw.w === 'number' && typeof raw.h === 'number') {
      // re-clamp to the CURRENT viewport (the user may have resized/changed monitor since)
      const w = clamp(raw.w, MIN_W, vw() - MARGIN * 2);
      const h = clamp(raw.h, MIN_H, vh() - MARGIN * 2);
      return { w, h, x: clamp(raw.x ?? 0, MARGIN - w + 120, vw() - 120), y: clamp(raw.y ?? 0, MARGIN, vh() - 80) };
    }
  } catch { /* ignore */ }
  return defaultRect();
}

export default function useCallWindow() {
  const [mode, setMode] = useState('normal');          // normal | max | min
  const [rect, setRect] = useState(() => (typeof window === 'undefined' ? { x: 0, y: 0, w: 960, h: 640 } : loadRect()));
  const [pip, setPip] = useState(() => ({ x: vw() - PIP_W - 18, y: vh() - PIP_H - 18 }));
  const [isFull, setIsFull] = useState(false);
  const rootRef = useRef(null);
  const dragRef = useRef(null);                         // { kind, edge, sx, sy, base }
  const rafRef = useRef(0);
  const pendingRef = useRef(null);

  // persist the windowed rect (not max/min — those are transient view states)
  // debounced: rect ticks once per rAF while dragging, and only the RESTING rect is ever read back —
  // writing every frame puts a synchronous storage write in the middle of the drag's paint budget
  useEffect(() => {
    if (mode !== 'normal') return undefined;
    const t = setTimeout(() => {
      try { localStorage.setItem(LS_KEY, JSON.stringify(rect)); } catch { /* ignore */ }
    }, 250);
    return () => clearTimeout(t);
  }, [rect, mode]);

  // keep the window on-screen when the viewport changes
  useEffect(() => {
    const onResize = () => {
      setRect((r) => ({
        w: clamp(r.w, MIN_W, Math.max(MIN_W, vw() - MARGIN * 2)),
        h: clamp(r.h, MIN_H, Math.max(MIN_H, vh() - MARGIN * 2)),
        x: clamp(r.x, MARGIN - r.w + 120, Math.max(MARGIN, vw() - 120)),
        y: clamp(r.y, MARGIN, Math.max(MARGIN, vh() - 80)),
      }));
      setPip((p) => ({ x: clamp(p.x, MARGIN, vw() - PIP_W - MARGIN), y: clamp(p.y, MARGIN, vh() - PIP_H - MARGIN) }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // track NATIVE fullscreen (Esc / F11 / the OS chrome can exit it behind our back)
  useEffect(() => {
    const onFs = () => setIsFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const commit = useCallback(() => {
    rafRef.current = 0;
    const p = pendingRef.current;
    if (!p) return;
    pendingRef.current = null;
    if (p.kind === 'pip') setPip(p.value); else setRect(p.value);
  }, []);

  const schedule = useCallback((kind, value) => {
    pendingRef.current = { kind, value };
    if (!rafRef.current) rafRef.current = requestAnimationFrame(commit);
  }, [commit]);

  // ── drag (header) / resize (edge handles) ──────────────────────────────────
  const onPointerMove = useCallback((e) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (d.kind === 'move') {
      schedule('rect', {
        ...d.base,
        // keep at least a sliver on screen so the window can never be lost
        x: clamp(d.base.x + dx, MARGIN - d.base.w + 120, vw() - 120),
        y: clamp(d.base.y + dy, MARGIN, vh() - 80),
      });
      return;
    }
    if (d.kind === 'pip') {
      schedule('pip', {
        x: clamp(d.base.x + dx, MARGIN, vw() - PIP_W - MARGIN),
        y: clamp(d.base.y + dy, MARGIN, vh() - PIP_H - MARGIN),
      });
      return;
    }
    // resize — each edge letter moves that side; opposite side stays pinned
    const b = d.base;
    let { x, y, w, h } = b;
    // the ceilings must never fall BELOW the current size, or the first move snaps the rect and the handle
    // goes dead (the drag bounds legitimately allow an edge to sit outside the viewport)
    if (d.edge.includes('e')) w = clamp(b.w + dx, MIN_W, Math.max(MIN_W, b.w, vw() - b.x - MARGIN));
    if (d.edge.includes('s')) h = clamp(b.h + dy, MIN_H, Math.max(MIN_H, b.h, vh() - b.y - MARGIN));
    if (d.edge.includes('w')) { const nw = clamp(b.w - dx, MIN_W, Math.max(MIN_W, b.x + b.w - Math.min(MARGIN, b.x))); x = b.x + b.w - nw; w = nw; }
    if (d.edge.includes('n')) { const nh = clamp(b.h - dy, MIN_H, b.y + b.h - MARGIN); y = b.y + b.h - nh; h = nh; }
    schedule('rect', { x, y, w, h });
  }, [schedule]);

  const endDrag = useCallback((e) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; commit(); }
    try { if (d && d.el && e) d.el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    document.body.classList.remove('mtg-dragging');
  }, [commit, onPointerMove]);

  const begin = useCallback((kind, edge, e) => {
    if (e.button != null && e.button !== 0) return;      // primary button only
    e.preventDefault();
    dragRef.current = {
      kind, edge, el: e.currentTarget, sx: e.clientX, sy: e.clientY,
      base: kind === 'pip' ? { ...pip } : { ...rect },
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    document.body.classList.add('mtg-dragging');
  }, [pip, rect, onPointerMove, endDrag]);

  useEffect(() => () => {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    document.body.classList.remove('mtg-dragging');
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, [onPointerMove, endDrag]);

  // ── public actions ─────────────────────────────────────────────────────────
  const startMove = useCallback((e) => { if (mode === 'normal') begin('move', '', e); }, [mode, begin]);
  const startPipMove = useCallback((e) => begin('pip', '', e), [begin]);
  const startResize = useCallback((edge) => (e) => { if (mode === 'normal') begin('resize', edge, e); }, [mode, begin]);

  // a mode flip must leave NATIVE fullscreen first — the UA `:fullscreen` rules are !important and would
  // otherwise keep the element full-screen while the pip/normal chrome is applied (controls hidden, no exit)
  const dropFullscreen = () => { try { if (document.fullscreenElement) document.exitFullscreen(); } catch { /* ignore */ } };
  const minimize = useCallback(() => { dropFullscreen(); setMode('min'); }, []);
  const restore = useCallback(() => setMode('normal'), []);
  const toggleMax = useCallback(() => { dropFullscreen(); setMode((m) => (m === 'max' ? 'normal' : 'max')); }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (rootRef.current) await rootRef.current.requestFullscreen();
    } catch { /* browser refused (e.g. not a user gesture) — ignore */ }
  }, []);

  // the style for the window surface, per mode (fullscreen is handled by the browser)
  const frameStyle = isFull || mode === 'max'
    ? { inset: 0, width: '100%', height: '100%', borderRadius: 0 }
    : { left: rect.x, top: rect.y, width: rect.w, height: rect.h };

  return {
    mode, setMode, isFull, rect, pip, rootRef,
    frameStyle, pipStyle: { left: pip.x, top: pip.y, width: PIP_W, height: PIP_H },
    startMove, startPipMove, startResize,
    minimize, restore, toggleMax, toggleFullscreen,
  };
}

export const RESIZE_EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
