'use client';

// A themed, accessible dropdown — replaces native <select> (whose open list is OS-rendered / unthemeable).
// Fully token-driven popup, keyboard nav, checkmark on the selected option, click-outside to close.

import { useState, useRef, useEffect, useCallback } from 'react';
import './ui.css';

export default function Dropdown({ value, onChange, options = [], ariaLabel, className = '', placeholder = 'Select…', align = 'left', minWidth, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const ref = useRef(null);
  const sel = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKeyDoc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKeyDoc);
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKeyDoc); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = useCallback((v) => { onChange(v); setOpen(false); }, [onChange]);
  const onKey = (e) => {
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (active >= 0 && options[active]) pick(options[active].value); }
  };

  return (
    <div className={`ui-dd ${className}${open ? ' open' : ''}${disabled ? ' disabled' : ''}`} ref={ref} style={minWidth ? { minWidth } : undefined}>
      <button type="button" className="ui-dd-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} disabled={disabled}
        onClick={() => setOpen((o) => !o)} onKeyDown={onKey}>
        <span className="ui-dd-val">{sel ? sel.label : placeholder}</span>
        <svg className="ui-dd-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className={`ui-dd-menu ui-dd-menu--${align}`} role="listbox">
          {options.map((o, i) => (
            <button type="button" key={String(o.value)} role="option" aria-selected={o.value === value}
              className={`ui-dd-item${o.value === value ? ' sel' : ''}${i === active ? ' active' : ''}`}
              onMouseEnter={() => setActive(i)} onClick={() => pick(o.value)} disabled={o.disabled}>
              <span className="ui-dd-check"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: o.value === value ? 1 : 0 }}><path d="M5 12.5l4.2 4.2L19 6.5" /></svg></span>
              <span className="ui-dd-label">{o.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
