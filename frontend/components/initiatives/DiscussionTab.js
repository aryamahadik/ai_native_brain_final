'use client';

/*
  DiscussionTab — a chat-style discussion thread for this initiative.
  Users can leave notes, ask questions, discuss trade-offs.
  Stored as initiative messages on the backend.
*/

import { useState, useEffect, useRef } from 'react';
import { authApi } from '@/lib/authApi';
import { Button, Input, EmptyState } from '@/components/atmos-ui';
import UserAvatar from '@/components/UserAvatar';

const xs = { fontSize: 'var(--t-xs)' };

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
      <div className="fade-in">
        <div className="faint" style={xs}>Loading discussion…</div>
      </div>
    );
  }

  return (
    <div className="fade-in col iv-hyppanel" style={{ gap: 0, height: '100%' }}>
      <div className="iv-hyppanel-head">
        <div className="iv-idblock-head-l">
          <h3 className="iv-idblock-title">Discussion</h3>
          <span className="iv-idblock-n">{messages.length}</span>
        </div>
      </div>

      <div className="col gap3" style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
        {messages.length === 0 ? (
          <EmptyState icon="inbox" title="No messages yet">
            Ask a question, note a concern, or discuss trade-offs.
          </EmptyState>
        ) : (
          messages.map((m, i) => {
            const mine = me && m.user_id === me.id;
            const who = m.user_name || 'Anonymous';
            return (
              <div key={m.id || i} className="row gap2" style={{ justifyContent: mine ? 'flex-end' : 'flex-start', alignItems: 'flex-end' }}>
                {!mine && <UserAvatar user={{ id: m.user_id, name: m.user_name || who, email: m.user_email, avatar: m.user_avatar }} size={28} avatarStyle={{ borderRadius: '50%' }} title={who} dotRing="var(--surface)" showStatus />}
                <div style={{ maxWidth: '72%' }}>
                  {!mine && <div className="faint" style={{ ...xs, marginBottom: 2 }}>{who}</div>}
                  <div style={{
                    fontSize: 'var(--t-sm)', padding: '8px 12px', borderRadius: 10,
                    background: mine ? 'var(--accent)' : 'var(--bg-elev)',
                    color: mine ? 'var(--on-accent, #fff)' : 'var(--text)',
                    border: mine ? 'none' : '1px solid var(--hairline)',
                  }}>{m.text}</div>
                  <div className="mono faint" style={{ ...xs, marginTop: 2, textAlign: mine ? 'right' : 'left' }}>{formatTime(m.created_at)}</div>
                </div>
                {mine && <UserAvatar user={{ id: m.user_id || me?.id, name: m.user_name || who, email: m.user_email || me?.email, avatar: m.user_avatar || me?.avatar }} size={28} avatarStyle={{ borderRadius: '50%' }} title={who} dotRing="var(--surface)" showStatus />}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form className="row gap2" style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--hairline)' }} onSubmit={send}>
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
