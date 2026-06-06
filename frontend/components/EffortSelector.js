'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import './EffortSelector.css';

const LEVELS = [
  { id: 'low', label: 'Low' },
  { id: 'med', label: 'Med' },
  { id: 'high', label: 'High' },
  { id: 'extra', label: 'Extra' },
  { id: 'max', label: 'Max' },
];

export default function EffortSelector({ effort, onChange }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const [mounted, setMounted] = useState(false);
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => { setMounted(true); }, []);

  const reposition = useCallback(() => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (rect) setPos({ bottom: window.innerHeight - rect.top + 6, left: rect.left });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    reposition();
    const onScroll = () => reposition();
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, reposition]);

  const current = LEVELS.find((l) => l.id === effort) || LEVELS[1];

  return (
    <div className="effort-root">
      <button
        ref={btnRef}
        className={`effort-btn${open ? ' effort-btn--open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        title="Thinking effort"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <svg className="ic effort-icon" aria-hidden="true"><use href="#i-bolt" /></svg>
        <span className="effort-label">Effort</span>
        <span className="effort-value">{current.label}</span>
        <svg className="ic effort-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
      </button>
      {open && mounted && pos && createPortal(
        <div ref={menuRef} className="effort-menu" role="listbox" style={{ position: 'fixed', bottom: pos.bottom, left: pos.left }}>
          {LEVELS.map((l) => (
            <button
              key={l.id}
              role="option"
              aria-selected={l.id === effort}
              className={`effort-option${l.id === effort ? ' effort-option--active' : ''}`}
              onClick={() => { onChange(l.id); setOpen(false); }}
            >
              <span className={`effort-dot${l.id === effort ? ' active' : ''}`} />
              <span className="effort-option-label">{l.label}</span>
              {l.id === effort && (
                <svg className="ic effort-check" aria-hidden="true"><use href="#i-check" /></svg>
              )}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
