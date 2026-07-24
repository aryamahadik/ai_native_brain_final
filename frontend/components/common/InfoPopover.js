'use client';
/* ─────────────────────────────────────────────────────────────────────────────
   InfoPopover — an "i" icon button that opens a compact dropdown of read-only
   stats, using the EXACT chrome of the shared <SectionFilter> popover
   (.iv-filterpop, app.css) so a section's two header controls read as one
   family. It replaces the always-on stat CARDS that used to occupy a whole
   right-rail block for four numbers nobody needs on screen permanently.

   Behaviour is copied from SectionFilter deliberately (same file, same idiom):
   portalled to the un-zoomed overlay host (the app shell applies `zoom`, and a
   position:fixed panel inside a zoomed ancestor is DOUBLE-zoomed — see the note
   in SectionFilter), closes on outside-click/Escape, RE-ANCHORS on page scroll
   and only closes when the trigger itself leaves the viewport.

   items: [{ key, label, value, onClick?, active? }]
     · onClick makes a stat actionable (the Data deep-links keep working)
   ───────────────────────────────────────────────────────────────────────────── */
import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAtmos, Icon } from '@/components/atmos-ui';

const POP_W = 268;   // keep in sync with .iv-filterpop width in app.css

export default function InfoPopover({
  title = 'Summary',
  items = [],
  note = '',
  ariaLabel = 'Information',
  size = 14,
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const popRef = useRef(null);
  const { host } = useAtmos();

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 6, left: Math.max(8, r.right - POP_W) });
  };
  const toggle = () => {
    if (open) { setOpen(false); return; }
    place();
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return undefined;
    const overlayHost = typeof document !== 'undefined'
      ? document.getElementById('atmos-overlay-root') : null;
    const onDown = (e) => {
      if (popRef.current?.contains(e.target)) return;
      if (btnRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const onScroll = (e) => {
      // the panel's own body scrolls freely — never treat that as a page scroll
      if (e.target instanceof Node) {
        if (popRef.current?.contains(e.target)) return;
        if (overlayHost?.contains(e.target)) return;
      }
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      if (r.bottom < 0 || r.top > window.innerHeight) { setOpen(false); return; }
      setPos({ top: r.bottom + 6, left: Math.max(8, r.right - POP_W) });
    };
    const onResize = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const popTree = (
    <div ref={popRef} className="iv-filterpop iv-infopop atmos-ui" role="dialog" aria-label={ariaLabel}
         style={{ position: 'fixed', top: pos.top, left: pos.left }}>
      <div className="iv-filterpop__hd">
        <span className="iv-filterpop__title">{title}</span>
      </div>
      <div className="iv-infopop__grid">
        {items.map((it) => {
          const clickable = typeof it.onClick === 'function';
          const Tag = clickable ? 'button' : 'div';
          return (
            <Tag
              key={it.key ?? it.label}
              {...(clickable
                ? { type: 'button', onClick: () => { it.onClick(); setOpen(false); } }
                : {})}
              className={`iv-infopop__row${clickable ? ' is-link' : ''}`}
            >
              <span className="iv-infopop__k">{it.label}</span>
              <span className="iv-infopop__v">{it.value}</span>
              {clickable && <span className="iv-infopop__go"><Icon name="chevRight" size={12} /></span>}
            </Tag>
          );
        })}
      </div>
      {note ? <p className="iv-infopop__note">{note}</p> : null}
    </div>
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`iv-infobtn${open ? ' is-open' : ''}`}
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={ariaLabel}
        title={ariaLabel}
      >
        <Icon name="info" size={size} />
      </button>
      {open && (host ? createPortal(popTree, host) : popTree)}
    </>
  );
}
