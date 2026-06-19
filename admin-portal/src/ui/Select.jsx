// Themed Select — a fully custom, keyboard-accessible listbox. Never a native <select>.
import React, { useEffect, useId, useRef, useState } from 'react'
import { Icon } from '../lib/icons.jsx'

export function Select({ value, onChange, options, placeholder = 'Select…', size, disabled, render }) {
  const [open, setOpen] = useState(false)
  const [hl, setHl] = useState(-1)
  const wrapRef = useRef(null)
  const menuRef = useRef(null)
  const id = useId()
  const opts = (options || []).map((o) => (typeof o === 'string' ? { value: o, label: o } : o))
  const current = opts.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  useEffect(() => { if (open) setHl(Math.max(0, opts.findIndex((o) => o.value === value))) }, [open])

  // keep the keyboard-highlighted option scrolled into view
  useEffect(() => {
    if (!open || hl < 0 || !menuRef.current) return
    const el = menuRef.current.children[hl]
    el?.scrollIntoView({ block: 'nearest' })
  }, [hl, open])

  const pick = (o) => { if (o.disabled) return; onChange(o.value); setOpen(false) }

  const onKey = (e) => {
    if (disabled) return
    if (!open && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) { e.preventDefault(); setOpen(true); return }
    if (!open) return
    if (e.key === 'Escape') { setOpen(false); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setHl((h) => Math.min(opts.length - 1, h + 1)) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHl((h) => Math.max(0, h - 1)) }
    if (e.key === 'Enter') { e.preventDefault(); if (opts[hl]) pick(opts[hl]) }
  }

  return (
    <div className="sel" ref={wrapRef}>
      <button type="button" className={`sel-btn ${open ? 'open' : ''} ${size === 'sm' ? 'sm' : ''}`}
        disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => !disabled && setOpen((o) => !o)} onKeyDown={onKey}>
        <span className={`sel-val ${current ? '' : 'ph'}`}>
          {current ? (render ? render(current) : current.label) : placeholder}
        </span>
        <Icon name="chevDown" className="chev" size={15} />
      </button>
      {open && opts.length > 0 && (
        <div className="sel-menu" role="listbox" id={id} ref={menuRef}>
          {opts.map((o, i) => (
            <button type="button" key={o.value} role="option" aria-selected={o.value === value}
              className={`sel-opt ${o.value === value ? 'sel-active' : ''} ${i === hl ? 'hl' : ''} ${o.disabled ? 'is-disabled' : ''}`}
              onMouseEnter={() => setHl(i)} onClick={() => pick(o)}
              style={o.disabled ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}>
              {o.dot && <span className="dot" style={{ background: o.dot }} />}
              <span>{render ? render(o) : o.label}</span>
              {o.sub && <span className="sub">{o.sub}</span>}
              <Icon name="check" className="tick" size={14} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default Select
