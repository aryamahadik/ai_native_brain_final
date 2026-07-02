'use client';

// A themed, accessible dropdown — replaces native <select> (whose open list is OS-rendered / unthemeable).
// Fully token-driven popup, keyboard nav, checkmark on the selected option, click-outside to close.

import { useState, useRef, useEffect, useCallback } from 'react';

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
    <div  ref={ref} >
      <button type="button"  aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} disabled={disabled}
        onClick={() => setOpen((o) => !o)} onKeyDown={onKey}>
        <span >{sel ? sel.label : placeholder}</span>
        <></>
      </button>
      {open && (
        <div  role="listbox">
          {options.map((o, i) => (
            <button type="button" key={String(o.value)} role="option" aria-selected={o.value === value}
              
              onMouseEnter={() => setActive(i)} onClick={() => pick(o.value)} disabled={o.disabled}>
              <span ><></></span>
              <span >{o.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
