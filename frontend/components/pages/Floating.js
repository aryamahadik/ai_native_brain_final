'use client';

/* Floating — a portaled popover that positions itself against an anchor rect and ALWAYS stays in the
   viewport: it opens below the anchor by default, but FLIPS above when there's no room below, and
   clamps horizontally. Renders hidden until measured (real offsetHeight/Width, not an estimate) so
   there's no flash at the origin. Shared by PagesPage (folder/context menus, emoji picker, initiative
   picker) and PageEditor (slash menu, block "⋮" menu) — anywhere a Pages popover needs to escape the
   editor's zoomed `.app` ancestor (see app.css `.app{zoom:...}`) and never render off-screen. */
import { useRef, useState, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';

export default function Floating({ anchor, className = '', role, zIndex = 250, gap = 4, onDismiss, children, style: extraStyle, ...rest }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  const [cap, setCap] = useState(null);          // viewport height budget, mirrored into the style
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return undefined;
    const place = () => {
      // ── HEIGHT FIT (computed from the ANCHOR only, never from the element) ──────────────
      // A menu taller than the space on both sides used to be clamped to `pad` and then simply
      // ran off the bottom of the screen (its own height is unchanged by moving it). Cap it to
      // the larger of the two gaps and let it scroll, so the WHOLE menu is always reachable.
      // Deriving the cap from the anchor (not from offsetHeight) keeps this loop-free: the cap
      // never depends on the measurement it feeds, so the ResizeObserver below can't oscillate.
      const vw = window.innerWidth, vh = window.innerHeight, pad = 8;
      const below = vh - anchor.bottom - gap - pad;
      const above = anchor.top - gap - pad;
      const room = Math.max(below, above, 0);
      const fit = Math.max(160, Math.min(room, vh - 2 * pad));   // never squeeze below usable
      // Written straight to the node AND mirrored into React state below. The DOM write must
      // land BEFORE the offsetHeight read on the next line (otherwise we'd place using the
      // uncapped height); the state keeps React's rendered style in agreement so the next
      // render can't silently drop the cap.
      el.style.maxHeight = `${fit}px`;
      setCap(fit);

      // MEASURE THE CHILD WHEN THE WRAPPER COLLAPSES. `.menu` is `position:fixed` (atmosphor.css),
      // so a child that is itself a positioned surface takes ITSELF out of this wrapper's flow and
      // `offsetHeight`/`offsetWidth` read 0. With h=0 the "does it fit below?" test on the next
      // line is true for EVERY anchor, so the flip never fires and the popover paints straight off
      // the bottom of the screen — the invisible emoji picker on the pinned Transcripts/Initiatives
      // rows. Falling back to the child's own box restores the flip AND both clamps.
      const kid = el.firstElementChild;
      const h = el.offsetHeight || (kid ? kid.offsetHeight : 0);
      const w = el.offsetWidth || (kid ? kid.offsetWidth : 0);
      let top;
      if (anchor.bottom + gap + h <= vh - pad) top = anchor.bottom + gap;        // below (preferred)
      else if (anchor.top - gap - h >= pad) top = anchor.top - gap - h;          // flip above the anchor
      else top = Math.max(pad, Math.min(anchor.top - gap - h, vh - h - pad));    // too tall both ways → clamp
      top = Math.max(pad, Math.min(top, vh - h - pad));                          // final vertical clamp
      const left = Math.max(pad, Math.min(anchor.x, vw - w - pad));              // clamp into the viewport
      setPos({ top, left });
    };
    place();
    // re-pin when the popover's OWN height changes (e.g. the emoji picker's category row toggles as
    // the user types) — a flipped-above popover is bottom-pinned to its height, so it must re-place
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', place);
    // UNIVERSAL "click outside → close" for every Pages popover (item), plus Escape. A `ready` guard
    // (180ms) means the OPENING interaction — the click that spawned this popover, or the caret being
    // scrolled into view as the block re-focuses — can NEVER immediately dismiss it (the flicker bug).
    let ready = false;
    const readyT = setTimeout(() => { ready = true; }, 180);
    const onDown = (e) => { if (ready && el && !el.contains(e.target) && dismissRef.current) dismissRef.current(); };
    const onKey = (e) => { if (e.key === 'Escape' && dismissRef.current) { e.stopPropagation(); dismissRef.current(); } };
    // the anchor lives in a scrollable pane; once it scrolls away its captured coords are stale, so
    // dismiss (capture phase: scroll doesn't bubble) — but ignore scrolls INSIDE the popover, and the
    // open-time caret scroll (guarded by `ready`).
    const onScroll = (e) => { if (ready && !el.contains(e.target) && dismissRef.current) dismissRef.current(); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      clearTimeout(readyT);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', place);
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [anchor, gap]);
  // portal lands OUTSIDE the .atmos-ui root, so re-scope the atmos styles here
  return createPortal(
    <div className="atmos-ui" style={{ position: 'fixed', inset: 0, zIndex, pointerEvents: 'none' }}>
      <div
        ref={ref}
        /* `pg-float` is the hook that puts a positioned CHILD back in flow (pages.css) so this
           wrapper measures its real size. The height fallback above covers the placement math;
           this makes the maxHeight cap + internal scroll work too. */
        className={`pg-float${className ? ` ${className}` : ''}`}
        role={role}
        {...rest}
        style={{
          overflowY: 'auto',                                     // a capped popover must scroll, not clip
          ...extraStyle,                                         // a caller's own maxHeight/overflow still wins…
          // …except the viewport fit, which is the whole point: take the SMALLER of the two so a
          // caller's generous `maxHeight: 320` can never push the menu off the bottom of the screen.
          maxHeight: cap == null ? extraStyle?.maxHeight
            : Math.min(cap, typeof extraStyle?.maxHeight === 'number' ? extraStyle.maxHeight : Infinity),
          position: 'fixed',
          top: pos ? pos.top : -9999,
          left: pos ? pos.left : -9999,
          visibility: pos ? 'visible' : 'hidden',
          pointerEvents: 'auto',
        }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
