'use client';

import { useState, useEffect, useRef } from 'react';
import { fetchPrompts, fmtTokens } from '@/lib/chatMeta';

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
    <div  ref={ref}>
      <button type="button"  onClick={() => setOpen((o) => !o)}
        title={`Context window: ${fmtTokens(used)} / ${fmtTokens(context)} (${pct}%)`} aria-label="Context window usage">
        <></>
      </button>

      {open && (
        <div  role="dialog">
          <div >
            <button  onClick={() => setTab('usage')}>Context window</button>
            <button  onClick={() => setTab('prompts')}>Prompts</button>
          </div>

          {tab === 'usage' ? (
            <div >
              <div >
                <span >{fmtTokens(used)} / {fmtTokens(context)}</span>
                <span >{pct}%</span>
              </div>
              <div >
                {cats.filter((c) => c.key !== 'free').map((c) => (
                  <span key={c.key} 
                     />
                ))}
              </div>
              <ul >
                {cats.map((c) => (
                  <li key={c.key} >
                    <span   />
                    <span >{c.label}</span>
                    <span >{fmtTokens(c.tokens)}</span>
                    <span >{catPct(c.tokens)}%</span>
                  </li>
                ))}
              </ul>
              <div >
                {m?.label || model} · context {fmtTokens(context)} · tokenizer {meter?.tokenizer || 'mistral'}
              </div>
            </div>
          ) : (
            <div >
              {!prompts ? <div >Loading prompts…</div> : (
                <>
                  <div >{prompts.prompts.length} prompts · {fmtTokens(prompts.total_tokens)} tokens total</div>
                  <ul >
                    {prompts.prompts.map((p) => (
                      <li key={p.name} >
                        <button  onClick={() => setExpanded(expanded === p.name ? null : p.name)}>
                          <span >{p.name}</span>
                          <span >{p.scope}</span>
                          <span >{fmtTokens(p.tokens)}</span>
                        </button>
                        {expanded === p.name && <pre >{p.text}</pre>}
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
