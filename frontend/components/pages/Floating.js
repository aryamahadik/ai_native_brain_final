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
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return undefined;
    const place = () => {
      const h = el.offsetHeight, w = el.offsetWidth;
      const vw = window.innerWidth, vh = window.innerHeight, pad = 8;
      let top;
      if (anchor.bottom + gap + h <= vh - pad) top = anchor.bottom + gap;        // below (preferred)
      else if (anchor.top - gap - h >= pad) top = anchor.top - gap - h;          // flip above the anchor
      else top = Math.max(pad, vh - h - pad);                                    // too tall both ways → clamp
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
        className={className}
        role={role}
        {...rest}
        style={{ ...extraStyle, position: 'fixed', top: pos ? pos.top : -9999, left: pos ? pos.left : -9999, visibility: pos ? 'visible' : 'hidden', pointerEvents: 'auto' }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
