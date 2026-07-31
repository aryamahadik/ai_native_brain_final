'use client';

/* =============================================================================
   useResizable — ONE drag-to-resize behaviour for EVERY rail in the app.

   Every information rail that sits at an edge (the master rail, a section
   sub-rail, a right-hand detail panel) should resize the same way, so this owns
   the whole contract and a rail adopts it in three lines:

     const rail = useResizable({ storageKey:'my-rail', side:'left',
                                 defaultWidth:236, min:200, max:420 });
     <aside className="my-rail" style={{ width: rail.width }}>
       …
       <ResizeHandle {...rail.handleProps} />
     </aside>

   The panel needs `position:relative` (the handle pins to its inner edge) — every
   adopting rail either has it already or gets it alongside the two lines above.

   WHICH EDGE. `side` is where the PANEL is docked, not where the handle goes; the
   handle always lands on the panel's INNER edge, which is the only one the user
   can reach:  side:'left'  → handle on the panel's RIGHT edge, drag right = wider
               side:'right' → handle on the panel's LEFT  edge, drag left  = wider
   Getting this from one prop is the point — no rail can wire it backwards.

   POINTER EVENTS, not mouse: trackpad, pen and touch all work, and
   setPointerCapture keeps the drag alive when the cursor outruns the 8px handle
   (which it always does). Listeners live on the captured element, so they are
   torn down with it — nothing leaks if the rail unmounts mid-drag.

   ZOOM. `.app` carries an adaptive CSS `zoom` (AtmosProvider.computeAutoZoom, 0.8
   on a MacBook → 1.0 on a big monitor). Pointer coordinates are TRUE screen px
   while an element's `width` is pre-zoom CSS px, so a raw clientX delta moves the
   edge 1/zoom too fast. The ancestor zoom is measured ONCE per drag and divided
   out — the same correction MasterPanel applies to its fixed drop-ups.

   The visual (nothing at rest → accent hairline on hover → accent wash while
   dragging) is `.rz-handle` in app/styles/app.css.
   ============================================================================= */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

// A layout effect would warn during SSR; an effect would let the default width paint
// for one frame before the stored one lands. Pick per environment so the restored
// width is applied BEFORE paint on the client and nothing runs on the server.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/* Exported because a rail that SWAPS storageKey at runtime (the chat side panel does — a document
   preview wants a different width from a source list) needs to know whether the new key has a stored
   width before deciding to apply its own default. The restore effect below only applies a value that
   EXISTS, so without this the panel would silently inherit the previous key's width. */
export const RAIL_WIDTH_PREFIX = 'atmos_rail_w:';
const STORE_PREFIX = RAIL_WIDTH_PREFIX;

// keyboard nudge (WAI-ARIA window-splitter pattern — the handle is focusable)
const STEP = 16;
const STEP_BIG = 48;

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

/* Multiply the `zoom` of every ancestor: getComputedStyle reports the value declared on
   each element, not the cumulative factor, and only `.app` sets one today — but walking
   the chain means a nested zoom (or none at all, e.g. a standalone story) is handled
   without the caller having to know or pass anything. */
function ancestorZoom(el) {
  let z = 1;
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const v = parseFloat(getComputedStyle(n).zoom);
    if (v && v > 0 && v !== 1) z *= v;
  }
  return z || 1;
}

function readStored(key, min, max) {
  if (!key || typeof window === 'undefined') return null;
  try {
    const v = parseFloat(window.localStorage.getItem(STORE_PREFIX + key));
    return Number.isFinite(v) ? clamp(Math.round(v), min, max) : null;
  } catch {
    return null;   // private mode / storage disabled — the default width is fine
  }
}

/* ── body selection lock ────────────────────────────────────────────────────
   A drag that crosses text would otherwise select it, and the cursor must stay
   `col-resize` even when the pointer is over a button that declares its own.
   Ref-counted so two rails dragging at once (or a stale unmount) can't restore
   the page's own styles from under a live drag. */
let lockCount = 0;
let lockPrev = null;

function lockPage() {
  if (typeof document === 'undefined') return;
  if (lockCount === 0) {
    const b = document.body;
    lockPrev = { user: b.style.userSelect, webkit: b.style.webkitUserSelect, cursor: b.style.cursor };
    b.style.userSelect = 'none';
    b.style.webkitUserSelect = 'none';
    b.style.cursor = 'col-resize';
    b.setAttribute('data-rz-drag', '1');   // app.css forces the cursor + kills width transitions
  }
  lockCount += 1;
}

function unlockPage() {
  if (typeof document === 'undefined' || lockCount === 0) return;
  lockCount -= 1;
  if (lockCount > 0) return;
  const b = document.body;
  b.style.userSelect = lockPrev ? lockPrev.user : '';
  b.style.webkitUserSelect = lockPrev ? lockPrev.webkit : '';
  b.style.cursor = lockPrev ? lockPrev.cursor : '';
  b.removeAttribute('data-rz-drag');
  lockPrev = null;
}

/**
 * Every option is optional, and the JSDoc BRACKETS are what say so — this matters beyond
 * documentation: a .tsx caller reads these annotations through allowJs, so an unbracketed
 * `@param` makes that property REQUIRED at the call site.
 *
 * @param {object}           [o]
 * @param {string}           [o.storageKey]    localStorage key suffix; omit to opt out of persistence
 * @param {'left'|'right'}   [o.side]          which edge the PANEL is docked to (see header)
 * @param {number}           [o.defaultWidth]  the width a double-click resets to (match the CSS)
 * @param {number}           [o.min]           snap-back floor
 * @param {number}           [o.max]           ceiling
 * @param {boolean}          [o.enabled]       false → the handle is inert (e.g. a collapsed rail)
 * @param {string}           [o.label]         aria-label for the separator
 * @param {(w: number) => void} [o.onResize]   mirror the width somewhere else (persistence is automatic)
 */
export function useResizable({
  storageKey,
  side = 'left',
  defaultWidth = 260,
  min = 180,
  max = 640,
  enabled = true,
  label = 'Resize panel',
  onResize,
} = {}) {
  const [width, setWidth] = useState(() => clamp(defaultWidth, min, max));
  const [dragging, setDragging] = useState(false);

  const widthRef = useRef(width);      // the live width during a drag (state lags a frame)
  const rafRef = useRef(0);
  const lockedRef = useRef(false);     // did THIS instance take the page lock?
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;

  // commit: clamp → state → (optionally) persist. Clamping here is what enforces the
  // min/max, so a pointer dragged past either bound simply parks at it and "snaps back".
  const commit = useCallback((next, persist) => {
    const w = clamp(Math.round(next), min, max);
    widthRef.current = w;
    setWidth(w);
    if (persist && storageKey) {
      try { window.localStorage.setItem(STORE_PREFIX + storageKey, String(w)); } catch { /* ignore */ }
    }
    if (onResizeRef.current) onResizeRef.current(w);
    return w;
  }, [min, max, storageKey]);

  // restore the persisted width (client-only, before paint, so SSR renders the default
  // and the stored value never flashes past it)
  useIsoLayoutEffect(() => {
    const stored = readStored(storageKey, min, max);
    if (stored != null && stored !== widthRef.current) {
      widthRef.current = stored;
      setWidth(stored);
      if (onResizeRef.current) onResizeRef.current(stored);
    }
    // min/max are constants per rail; re-running on them would fight a live drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const reset = useCallback(() => { commit(defaultWidth, true); }, [commit, defaultWidth]);

  const onPointerDown = useCallback((e) => {
    if (!enabled) return;
    if (e.button != null && e.button !== 0) return;   // primary button (or touch/pen) only
    e.preventDefault();      // no text selection, no native drag
    e.stopPropagation();     // the handle sits over the panel — don't also click through

    const el = e.currentTarget;
    const zoom = ancestorZoom(el);
    const startX = e.clientX;
    const startW = widthRef.current;
    // a RIGHT-docked panel grows as the pointer moves LEFT
    const dir = side === 'right' ? -1 : 1;

    try { el.setPointerCapture(e.pointerId); } catch { /* capture is an optimisation */ }
    setDragging(true);
    lockPage();
    lockedRef.current = true;

    // Coalesce to one commit per frame: pointermove fires far faster than the screen
    // repaints, and each commit re-renders the whole rail.
    let pending = startW;
    const move = (ev) => {
      pending = startW + (dir * (ev.clientX - startX)) / zoom;
      if (rafRef.current) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        commit(pending, false);
      });
    };
    const end = () => {
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      try { el.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      setDragging(false);
      if (lockedRef.current) { unlockPage(); lockedRef.current = false; }
      commit(pending, true);   // only the settled width is persisted
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }, [enabled, side, commit]);

  const onKeyDown = useCallback((e) => {
    if (!enabled) return;
    const step = e.shiftKey ? STEP_BIG : STEP;
    const dir = side === 'right' ? -1 : 1;
    if (e.key === 'ArrowLeft') { e.preventDefault(); commit(widthRef.current - dir * step, true); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); commit(widthRef.current + dir * step, true); }
    else if (e.key === 'Home') { e.preventDefault(); commit(min, true); }
    else if (e.key === 'End') { e.preventDefault(); commit(max, true); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reset(); }
  }, [enabled, side, commit, reset, min, max]);

  // unmounting mid-drag must not leave the page unselectable forever
  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (lockedRef.current) { unlockPage(); lockedRef.current = false; }
  }, []);

  // The handle lands on the panel's INNER edge — the mirror of where it is docked.
  const edge = side === 'right' ? 'left' : 'right';

  return {
    width,
    dragging,
    reset,
    setWidth: (w) => commit(w, true),
    handleProps: {
      className: `rz-handle rz-handle--${edge}`,
      onPointerDown,
      onDoubleClick: reset,
      onKeyDown,
      role: 'separator',
      tabIndex: enabled ? 0 : -1,
      'aria-orientation': 'vertical',
      'aria-label': label,
      'aria-valuenow': width,
      'aria-valuemin': min,
      'aria-valuemax': max,
      'data-dragging': dragging ? '1' : undefined,
      'data-disabled': enabled ? undefined : '1',
      title: 'Drag to resize · double-click to reset',
    },
  };
}

/* The handle itself — deliberately a bare <div> spreading handleProps, so a rail that
   would rather render its own element can simply do `<span {...rail.handleProps} />`
   and get the identical behaviour and look (both classes ride on handleProps). */
export function ResizeHandle({ className, ...rest }) {
  return <div {...rest} className={className} />;
}

export default useResizable;
