'use client';

import { useState, useEffect, useRef } from 'react';
import { fmtTokens } from '@/lib/chatMeta';
import './ContextMeter.css';

// Compact context-window meter in the composer bar. Click the ring to open a small popover
// showing the per-category breakdown of what's in the current context window.
export default function ContextMeter({ meter, model, models }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const m = models?.find((x) => x.id === model);
  const context = meter?.context || m?.context || 0;
  const used = meter?.used || 0;
  const pct = meter?.pct != null ? meter.pct : Math.round((100 * used) / Math.max(1, context));
  const cats = meter?.categories || [];
  // Every category is a slice of the FULL context window, so system + conversation + memory + reserve
  // + free sum to 100%. Sub-1% slices keep one decimal so the system prompt isn't flattened to 0%.
  const denom = Math.max(1, context);
  const catPct = (t) => { const v = (100 * (t || 0)) / denom; return v > 0 && v < 1 ? v.toFixed(1) : Math.round(v); };

  return (
    <div className="cw-meter" ref={ref}>
      <button type="button" className="cw-meter-btn" onClick={() => setOpen((o) => !o)}
        title={`Context window: ${fmtTokens(used)} / ${fmtTokens(context)} (${pct}%)`} aria-label="Context window usage">
        <svg className="cw-meter-ring" viewBox="0 0 24 24" aria-hidden="true">
          <circle className="cw-ring-track" cx="12" cy="12" r="9" />
          <circle className="cw-ring-fill" cx="12" cy="12" r="9"
            style={{ strokeDasharray: 56.55, strokeDashoffset: 56.55 * (1 - Math.min(100, pct) / 100) }} />
        </svg>
      </button>

      {open && (
        <div className="cw-meter-pop" role="dialog">
          <div className="cw-meter-title">Context window</div>
          <div className="cw-meter-usage">
            <div className="cw-meter-head">
              <span className="mono">{fmtTokens(used)} / {fmtTokens(context)}</span>
              <span className="cw-meter-pct2 mono">{pct}%</span>
            </div>
            <div className="cw-meter-track">
              {cats.filter((c) => c.key !== 'free').map((c) => (
                <span key={c.key} className="cw-meter-seg"
                  style={{ width: `${(100 * (c.tokens || 0)) / denom}%`, background: c.color }} />
              ))}
            </div>
            <ul className="cw-meter-cats">
              {cats.map((c) => (
                <li key={c.key} className="cw-meter-cat">
                  <span className="cw-meter-dot" style={{ background: c.color }} />
                  <span className="cw-meter-cat-label">{c.label}</span>
                  <span className="cw-meter-cat-val mono">{fmtTokens(c.tokens)}</span>
                  <span className="cw-meter-cat-pct mono">{catPct(c.tokens)}%</span>
                </li>
              ))}
            </ul>
            <div className="cw-meter-foot">
              {m?.label || model} · context {fmtTokens(context)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
