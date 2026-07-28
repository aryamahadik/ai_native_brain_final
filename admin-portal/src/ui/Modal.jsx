// Modal + Drawer shells — scrim, ESC to close, focus on mount, reduced-motion safe.
import React, { useEffect, useRef } from 'react'
import { Icon } from '../lib/icons.jsx'

function useEsc(onClose) {
  useEffect(() => {
    const fn = (e) => { if (e.key === 'Escape') onClose?.() }
    document.addEventListener('keydown', fn)
    return () => document.removeEventListener('keydown', fn)
  }, [onClose])
}

export function Modal({ title, sub, children, footer, onClose, width }) {
  useEsc(onClose)
  const ref = useRef(null)
  // The file header has always claimed "focus on mount", but only Drawer did it — so a Modal opened
  // by keyboard left focus behind on the trigger, and anything inside was reachable only by tabbing
  // through the whole page. Focus the dialog itself, but ONLY when nothing inside has already taken
  // it: several modals here use an `autoFocus` input, and stealing focus from one is a documented
  // way to break a form in this codebase.
  useEffect(() => {
    const el = ref.current
    if (el && !el.contains(document.activeElement)) el.focus()
  }, [])
  return (
    <div className="modal-wrap">
      {/* width was accepted and silently ignored; the CSS caps the modal at min(520px, 96vw).
          Honour it as an override that still respects the viewport. */}
      <div className="scrim" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" tabIndex={-1} ref={ref}
        style={width ? { maxWidth: `min(${width}px, 96vw)` } : undefined}>
        <div className="modal-head row between">
          <div>
            <h3>{title}</h3>
            {sub && <p>{sub}</p>}
          </div>
          <button className="iconbtn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

export function Drawer({ title, sub, badge, children, footer, onClose }) {
  useEsc(onClose)
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus() }, [])
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" tabIndex={-1} ref={ref}>
        <div className="drawer-head">
          <div className="grow">
            {sub && <div className="eyebrow" >{sub}</div>}
            <div className="row gap8" >
              <h3 className="serif" >{title}</h3>
              {badge}
            </div>
          </div>
          <button className="iconbtn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </aside>
    </>
  )
}
