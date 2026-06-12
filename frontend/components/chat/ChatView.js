'use client';

import { useRef, useEffect, useState } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';

export default function ChatView({ thread, loading, panelCollapsed, onTogglePanel, onSend, theme, onToggleTheme }) {
  const messages = thread?.messages || [];
  const scrollRef = useRef(null);
  const taRef = useRef(null);
  const [draft, setDraft] = useState('');

  // stick to bottom as messages arrive / thread switches
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, thread?.id]);

  // auto-grow the textarea
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, [draft]);

  const submit = () => {
    const v = draft.trim();
    if (!v) return;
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
                Ask anything about your workspace. This is the chat shell — the answer engine gets wired up next.
              </p>
            </div>
          )
        ) : (
          <div className="cw-messages">
            {messages.map((m) => (
              <div key={m.id} className={`cw-msg cw-msg--${m.role}`}>
                <div className="cw-bubble">{m.text}</div>
              </div>
            ))}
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
          <button className="cw-send" onClick={submit} disabled={!draft.trim()} title="Send" aria-label="Send message">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19V5" />
              <path d="m6 11 6-6 6 6" />
            </svg>
          </button>
        </div>
        <div className="cw-composer-hint">Press Enter to send · Shift + Enter for a new line</div>
      </div>
    </main>
  );
}
