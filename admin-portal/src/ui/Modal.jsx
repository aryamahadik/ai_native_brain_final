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
  return (
    <div className="modal-wrap">
      <div className="scrim" onClick={onClose} />
      <div className="modal" style={width ? { width } : undefined} role="dialog" aria-modal="true">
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
            {sub && <div className="eyebrow" style={{ marginBottom: 4 }}>{sub}</div>}
            <div className="row gap8" style={{ alignItems: 'center' }}>
              <h3 className="serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>{title}</h3>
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
