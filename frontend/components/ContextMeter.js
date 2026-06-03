'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import './ContextMeter.css';

function fmt(n) {
  if (!n || n === 0) return '0';
  if (n >= 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}
function meterState(p) {
  if (p >= 85) return 'danger';
  if (p >= 70) return 'warning';
  return 'normal';
}

const CATEGORIES = [
  { key: 'sys', src: 'system', label: 'System prompt', color: '#6db4e6' },
  { key: 'msg', src: 'thread_messages', label: 'Messages', color: '#a7c7ff' },
  { key: 'mem', src: 'thread_context', label: 'Memory', color: '#c89eff' },
  { key: 'tool', src: 'tool_results', label: 'Tool data', color: '#d4884b' },
  { key: 'output', src: 'output_reserved', label: 'Output reserved', color: '#6e7681' },
  { key: 'auto', src: 'autocompact_buffer', label: 'Autocompact buffer', color: '#f5c76b' },
];

export default function ContextMeter({ tokenBudget }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const [mounted, setMounted] = useState(false);
  const btnRef = useRef(null);
  const popRef = useRef(null);

  useEffect(() => { setMounted(true); }, []);

  const reposition = useCallback(() => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (rect) setPos({ bottom: window.innerHeight - rect.top + 8, left: rect.left });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    reposition();
    const onScroll = () => reposition();
    const onResize = () => reposition();
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, reposition]);

  if (!tokenBudget) return null;

  const used = tokenBudget.used || 0;
  const win = tokenBudget.window || 128000;
  const usedPct = Math.min(100, Math.round((used / win) * 100));
  const state = meterState(usedPct);
  const breakdown = tokenBudget.breakdown || {};

  const rows = CATEGORIES
    .map((c) => ({ ...c, value: breakdown[c.src] || 0 }))
    .filter((c) => c.value > 0);
  const usedSum = rows.reduce((a, r) => a + r.value, 0);
  const free = Math.max(0, win - usedSum);
  const allRows = [...rows, { key: 'free', label: 'Free space', color: 'var(--border)', value: free, muted: true }];

  return (
    <div className="cm-root">
      <button
        ref={btnRef}
        className={`cm-pill cm-pill--${state}`}
        onClick={() => setOpen((o) => !o)}
        title="Context window usage"
      >
        <span className="cm-bar-track">
          <span className={`cm-bar-fill cm-bar-fill--${state}`} style={{ width: `${usedPct}%` }} />
        </span>
        <span className="cm-label">
          {fmt(used)} / {fmt(win)}
          {tokenBudget.source === 'estimated' && <span className="cm-est"> est.</span>}
        </span>
      </button>

      {open && mounted && pos && createPortal(
        <div ref={popRef} className="cm-popover" style={{ position: 'fixed', bottom: pos.bottom, left: pos.left }}>
          <div className="cm-popover-header">
            <span className="cm-popover-title">Context window</span>
            <span className="cm-popover-total">{used.toLocaleString()} / {win.toLocaleString()} ({usedPct}%)</span>
          </div>
          <div className="cm-stack">
            {allRows.map((r) => {
              const pct = (r.value / win) * 100;
              if (pct < 0.4) return null;
              return <span key={r.key} className="cm-stack-seg" style={{ width: `${pct}%`, background: r.color }} />;
            })}
          </div>
          <div className="cm-rows">
            {allRows.map((r) => {
              const pct = (r.value / win) * 100;
              return (
                <div key={r.key} className={`cm-row${r.muted ? ' cm-row--muted' : ''}`}>
                  <span className="cm-row-dot" style={{ background: r.color }} />
                  <span className="cm-row-label">{r.label}</span>
                  <span className="cm-row-value">{fmt(r.value)}</span>
                  <span className="cm-row-pct">{pct >= 0.1 ? `${pct.toFixed(1)}%` : '0.0%'}</span>
                </div>
              );
            })}
          </div>
          <div className="cm-note">
            {tokenBudget.source === 'estimated'
              ? 'Counts are estimated'
              : 'Exact counts · Mistral tokenizer'}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
