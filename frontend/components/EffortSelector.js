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
      <button ref={btnRef} className="effort-btn" onClick={() => setOpen((o) => !o)} title="Thinking effort">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="effort-icon">
          <path d="M6.5 1L2.5 6.8h2.6L5 11l4.2-5.8H6.6z" fill="currentColor" />
        </svg>
        <span className="effort-label">Effort</span>
        <span className="effort-sep">·</span>
        <span className="effort-value">{current.label}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 180ms ease' }}>
          <path d="M2 6.5l3-3 3 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && mounted && pos && createPortal(
        <div ref={menuRef} className="effort-menu" style={{ position: 'fixed', bottom: pos.bottom, left: pos.left }}>
          {LEVELS.map((l) => (
            <button
              key={l.id}
              className={`effort-option${l.id === effort ? ' effort-option--active' : ''}`}
              onClick={() => { onChange(l.id); setOpen(false); }}
            >
              <span className={`effort-dot${l.id === effort ? ' active' : ''}`} />
              {l.label}
              {l.id === effort && (
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ marginLeft: 'auto' }}>
                  <path d="M2 6l3 3 5-5" stroke="var(--color-accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
