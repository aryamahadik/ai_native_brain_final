'use client';

import { useRef, useEffect, useState } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import { CHAT_MODELS } from '@/lib/chatModels';
import ChatMarkdown from './ChatMarkdown';

// Minimal Claude-style thinking block: shimmering "Thinking…" while the model
// reasons (expanded, live), then auto-collapses to "Thought for Ns" with a chevron.
function ThinkingBlock({ text, active, ms }) {
  const [open, setOpen] = useState(active);
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) setOpen(false); // collapse once thinking finishes
    wasActive.current = active;
  }, [active]);
  const secs = Math.max(1, Math.round((ms || 0) / 1000));
  return (
    <div className="cw-think">
      <button type="button" className="cw-think-head" onClick={() => setOpen((o) => !o)}>
        <svg className={`cw-think-chev${open ? ' cw-think-chev--open' : ''}`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 4 4 4-4 4" />
        </svg>
        <span className={`cw-think-label${active ? ' cw-think-label--live' : ''}`}>
          {active ? 'Thinking…' : `Thought for ${secs} second${secs === 1 ? '' : 's'}`}
        </span>
      </button>
      {open && text ? <div className="cw-think-body">{text}</div> : null}
    </div>
  );
}

// Model selector for the chat bar.
function ModelPicker({ model, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const cur = CHAT_MODELS.find((m) => m.id === model) || CHAT_MODELS[0];
  return (
    <div className="cw-model" ref={ref}>
      <button type="button" className="cw-model-btn" onClick={() => !disabled && setOpen((o) => !o)} disabled={disabled} title="Switch model">
        <span className="cw-model-dot" aria-hidden="true" />
        <span>{cur.label}</span>
        <svg className="cw-model-chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m4 6 4 4 4-4" /></svg>
      </button>
      {open && (
        <div className="cw-model-menu" role="listbox">
          {CHAT_MODELS.map((m) => (
            <button
              key={m.id}
              type="button"
              role="option"
              aria-selected={m.id === model}
              className={`cw-model-item${m.id === model ? ' cw-model-item--active' : ''}`}
              onClick={() => { onChange(m.id); setOpen(false); }}
            >
              <span>{m.label}</span>
              {m.id === model && (
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m3 8 3.5 3.5L13 5" /></svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ChatView({ thread, loading, busy, model, onModelChange, panelCollapsed, onTogglePanel, onSend, theme, onToggleTheme }) {
  const messages = thread?.messages || [];
  const scrollRef = useRef(null);
  const taRef = useRef(null);
  const [draft, setDraft] = useState('');
  const last = messages[messages.length - 1];

  // stick to bottom as messages arrive AND as the last message streams (text/reasoning grow)
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, thread?.id, last?.text, last?.reasoning]);

  // auto-grow the textarea
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, [draft]);

  const submit = () => {
    const v = draft.trim();
    if (!v || busy) return;
    onSend(v);
    setDraft('');
    requestAnimationFrame(() => { if (taRef.current) taRef.current.style.height = 'auto'; });
  };
  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  };

  return (
    <main className="cw-main">
      <div className="cw-topbar">
        <div className="cw-topbar-left">
          {panelCollapsed && (
            <button className="cw-iconbtn" onClick={onTogglePanel} title="Show chats" aria-label="Show chats">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
          )}
          <span className="cw-title">{thread?.title || 'New chat'}</span>
        </div>
        <div className="cw-topbar-right">
          {!panelCollapsed && (
            <button className="cw-iconbtn" onClick={onTogglePanel} title="Hide chats" aria-label="Hide chats">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
          )}
          <button className="cw-iconbtn" onClick={onToggleTheme} title="Toggle theme" aria-label="Toggle theme">
            {theme === 'dark' ? (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <circle cx="9" cy="9" r="3.5" stroke="currentColor" strokeWidth="1.5" />
                <path d="M9 1.5v2M9 14.5v2M1.5 9h2M14.5 9h2M3.7 3.7l1.4 1.4M12.9 12.9l1.4 1.4M3.7 14.3l1.4-1.4M12.9 5.1l1.4-1.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path d="M15 10.3A6.5 6.5 0 1 1 7.7 3a5 5 0 0 0 7.3 7.3z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        </div>
      </div>

      <div className="cw-scroll" ref={scrollRef}>
        {messages.length === 0 ? (
          loading ? (
            <div className="cw-loading"><span className="spin spin--sm" aria-hidden="true" />Loading…</div>
          ) : (
            <div className="cw-welcome">
              <div className="cw-welcome-mark"><AtmosphorLogo height={34} /></div>
              <h2 className="cw-welcome-title">How can I help?</h2>
              <p className="cw-welcome-sub">
                Ask anything — pick a model below and watch it think, then answer.
              </p>
            </div>
          )
        ) : (
          <div className="cw-messages">
            {messages.map((m) => (m.role === 'assistant' ? (
              <div key={m.id} className="cw-msg cw-msg--assistant">
                {m.reasoning ? <ThinkingBlock text={m.reasoning} active={m.streaming && !m.text} ms={m.thinkMs} /> : null}
                {m.text ? (
                  <div className="cw-answer">
                    <ChatMarkdown text={m.text} theme={theme} streaming={m.streaming} />
                    {m.streaming ? <span className="cw-caret" aria-hidden="true" /> : null}
                  </div>
                ) : (m.streaming && !m.reasoning ? (
                  <div className="cw-pending"><span className="spin spin--sm" aria-hidden="true" />Thinking…</div>
                ) : null)}
              </div>
            ) : (
              <div key={m.id} className="cw-msg cw-msg--user">
                <div className="cw-bubble">{m.text}</div>
              </div>
            )))}
          </div>
        )}
      </div>

      <div className="cw-composer">
        <div className="cw-composer-inner">
          <textarea
            ref={taRef}
            className="cw-textarea"
            rows={1}
            value={draft}
            placeholder="Message Atmosphor…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label="Message"
          />
          <div className="cw-composer-row">
            <ModelPicker model={model} onChange={onModelChange} disabled={busy} />
            <button className="cw-send" onClick={submit} disabled={busy || !draft.trim()} title="Send" aria-label="Send message">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 19V5" />
                <path d="m6 11 6-6 6 6" />
              </svg>
            </button>
          </div>
        </div>
        <div className="cw-composer-hint">{busy ? 'Generating…' : 'Press Enter to send · Shift + Enter for a new line'}</div>
      </div>
    </main>
  );
}
