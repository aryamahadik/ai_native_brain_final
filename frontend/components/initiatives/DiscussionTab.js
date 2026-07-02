'use client';

/*
  DiscussionTab — a chat-style discussion thread for this initiative.
  Users can leave notes, ask questions, discuss trade-offs.
  Stored as initiative messages on the backend.
*/

import { useState, useEffect, useRef } from 'react';
import { authApi } from '@/lib/authApi';
import { Avatar, Button, Input, EmptyState } from '@/components/atmos-ui';

export default function DiscussionTab({ iid, initiative }) {
  const [me, setMe] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    authApi.me().then((u) => setMe(u?.user || u || null)).catch(() => {});
  }, []);

  async function loadMsgs() {
    try {
      const r = await fetch(`/api/initiatives/${encodeURIComponent(iid)}/messages`);
      const d = await r.json();
      if (d?.ok) setMessages(d.messages || []);
    } catch {
      setMessages([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadMsgs(); }, [iid]);

  async function send(e) {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      const payload = { text: text.trim() };
      if (me) payload.user_id = me.id;
      await fetch(`/api/initiatives/${encodeURIComponent(iid)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setText('');
      await loadMsgs();
    } catch {
      // silent
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    if (messages.length) bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const now = new Date();
    const same = d.toDateString() === now.toDateString();
    if (same) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  if (loading) {
    return (
      <div className="atmos-ui iv-disc">
        <div className="iv-disc-empty faint">Loading discussion…</div>
      </div>
    );
  }

  return (
    <div className="atmos-ui iv-disc">
      <div className="block__head iv-disc-head">
        <h3 className="iv-disc-title">Discussion</h3>
        <span className="tab__count">{messages.length}</span>
      </div>

      <div className="iv-disc-body">
        {messages.length === 0 ? (
          <EmptyState icon="inbox" title="No messages yet">
            Ask a question, note a concern, or discuss trade-offs.
          </EmptyState>
        ) : (
          messages.map((m, i) => {
            const mine = me && m.user_id === me.id;
            const who = m.user_name || 'Anonymous';
            return (
              <div key={m.id || i} className={`iv-disc-msg${mine ? ' mine' : ''}`}>
                {!mine && <Avatar name={who} size="sm" className="iv-disc-avatar" />}
                <div className={`iv-disc-bubble${mine ? ' mine' : ''}`}>
                  {!mine && <div className="iv-disc-author strong">{who}</div>}
                  <div className="iv-disc-text">{m.text}</div>
                  <div className="iv-disc-time mono faint">{formatTime(m.created_at)}</div>
                </div>
                {mine && <Avatar name={who} size="sm" className="iv-disc-avatar mine" />}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form className="iv-disc-input" onSubmit={send}>
        <Input
          type="text"
          placeholder="Type a message…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={sending}
          style={{ flex: 1 }}
        />
        <Button type="submit" variant="accent" disabled={!text.trim() || sending}>
          {sending ? '…' : 'Send'}
        </Button>
      </form>
    </div>
  );
}
