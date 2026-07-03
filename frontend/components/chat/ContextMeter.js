'use client';

import { useState, useEffect, useRef } from 'react';
import { fetchPrompts, fmtTokens } from '@/lib/chatMeta';
import './ContextMeter.css';

// Claude-style context-window meter: a compact bar in the topbar (used / context · pct), click to
// expand the per-category breakdown; a "Prompts" tab lists every system prompt the chat uses with
// its token cost. `meter` = the /api/chat/tokens payload; `model`/`models` give the active context.
export default function ContextMeter({ meter, model, models }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('usage'); // 'usage' | 'prompts'
  const [prompts, setPrompts] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (tab === 'prompts' && !prompts) fetchPrompts().then(setPrompts);
  }, [tab, prompts]);

  const m = models?.find((x) => x.id === model);
  const context = meter?.context || m?.context || 0;
  const used = meter?.used || 0;
  const usable = meter?.usable || Math.max(1, context - (meter?.reserve || m?.reserve || 0));
  const pct = meter?.pct != null ? meter.pct : Math.round((100 * used) / Math.max(1, context));
  const cats = meter?.categories || [];
  // Every category is a slice of the FULL context window, so system + conversation + memory + reserve
  // + free sum to 100% (the old code divided by `usable`, which excludes the reserve → segments added
  // up to ~114% and "Free space" read 100%). Sub-1% slices keep one decimal so the system prompt isn't
  // flattened to a misleading 0%.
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
          <div className="cw-meter-tabs">
            <button className={`cw-meter-tab${tab === 'usage' ? ' on' : ''}`} onClick={() => setTab('usage')}>Context window</button>
            <button className={`cw-meter-tab${tab === 'prompts' ? ' on' : ''}`} onClick={() => setTab('prompts')}>Prompts</button>
          </div>

          {tab === 'usage' ? (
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
                {m?.label || model} · context {fmtTokens(context)} · tokenizer {meter?.tokenizer || 'mistral'}
              </div>
            </div>
          ) : (
            <div className="cw-meter-prompts">
              {!prompts ? <div className="cw-meter-loading">Loading prompts…</div> : (
                <>
                  <div className="cw-meter-foot">{prompts.prompts.length} prompts · {fmtTokens(prompts.total_tokens)} tokens total</div>
                  <ul className="cw-meter-plist">
                    {prompts.prompts.map((p) => (
                      <li key={p.name} className="cw-meter-prow">
                        <button className="cw-meter-phead" onClick={() => setExpanded(expanded === p.name ? null : p.name)}>
                          <span className="cw-meter-pname mono">{p.name}</span>
                          <span className="cw-meter-pscope">{p.scope}</span>
                          <span className="cw-meter-ptok mono">{fmtTokens(p.tokens)}</span>
                        </button>
                        {expanded === p.name && <pre className="cw-meter-ptext">{p.text}</pre>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
