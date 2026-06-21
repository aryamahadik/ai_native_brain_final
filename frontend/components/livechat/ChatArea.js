'use client';
import React, { useRef, useEffect, useLayoutEffect, useState, useCallback } from 'react';
import MessageItem from './MessageItem';
import Composer from './Composer';
import { groupMessages, dayKey, fmtDayDivider, Avatar, roomPeerId } from './util';
import { listPins, searchMessages } from '@/lib/livechatApi';
import Icon from './icons';

export default function ChatArea({
  view, messages, me, rosterMap, presence, isAdmin, typingUsers = [], e2eeMap = {},
  roster, channels, initiatives = [], hasMore, loadingMore, lastReadSeq = 0,
  onSend, onTyping, onReact, onUnreact, onEdit, onDelete, onPin, onForward,
  onLoadMore, onOpenImage, onOpenProfile, onToggleMembers, membersOpen, onJumpTo,
}) {
  const scrollRef = useRef(null);
  const [replyTo, setReplyTo] = useState(null);
  const [pins, setPins] = useState(null);
  const [searchQ, setSearchQ] = useState('');
  const [searchRes, setSearchRes] = useState(null);
  const prevFirst = useRef(null);
  const prevLen = useRef(0);
  const prevScrollH = useRef(0);
  const atBottom = useRef(true);

  const scope = view.kind === 'room' ? 'room' : 'channel';

  useEffect(() => { setReplyTo(null); setPins(null); setSearchRes(null); setSearchQ(''); }, [view.id]);

  // scroll management: keep bottom on append if already at bottom; preserve position on prepend
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const first = messages[0] && messages[0].id;
    const grew = messages.length > prevLen.current;
    const prepended = grew && prevFirst.current && first !== prevFirst.current
      && messages.some((m) => m.id === prevFirst.current) && messages[0].id !== prevFirst.current;
    if (prepended) {
      // restore position so the viewport doesn't jump when older messages load on top
      el.scrollTop = el.scrollHeight - prevScrollH.current;
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
    prevFirst.current = first;
    prevLen.current = messages.length;
    prevScrollH.current = el.scrollHeight;
  }, [messages]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    if (el.scrollTop < 80 && hasMore && !loadingMore) {
      prevScrollH.current = el.scrollHeight;
      onLoadMore();
    }
  };

  const openPins = async () => {
    if (pins) { setPins(null); return; }
    try { setPins(await listPins(scope, view.id)); } catch { setPins([]); }
  };
  const doSearch = async (q) => {
    setSearchQ(q);
    if (!q.trim()) { setSearchRes(null); return; }
    try { setSearchRes(await searchMessages(scope, view.id, q)); } catch { setSearchRes([]); }
  };

  const grouped = groupMessages(messages);
  const msgById = {};
  for (const mm of messages) msgById[mm.id] = mm;
  // Resolve a message's reply target → a small preview {author, avatar, text} for the reply line.
  const replyPreview = (m) => {
    if (!m.reply_to) return null;
    const rt = msgById[m.reply_to];
    if (!rt) return { author: '', avatar: '', text: 'Original message', missing: true };
    const ru = rosterMap[rt.author_id] || {};
    let text;
    if (rt.deleted) text = 'Original message was deleted';
    else if (rt.e2ee) text = 'Encrypted message';
    else {
      const body = (rt.content || '').replace(/\s+/g, ' ').trim();
      text = body || ((rt.attachments && rt.attachments.length) ? 'Attachment' : 'Message');
    }
    return { author: rt.author_name || ru.name || 'Someone', authorId: rt.author_id, avatar: ru.avatar || rt.author_avatar, text: text.slice(0, 160) };
  };
  let dividerShown = false;
  const rows = [];
  let lastDay = null;
  grouped.forEach((m) => {
    const dk = dayKey(m.created_at);
    if (dk !== lastDay) { rows.push({ type: 'day', key: 'd' + m.id, label: fmtDayDivider(m.created_at) }); lastDay = dk; m._grouped = false; }
    if (!dividerShown && lastReadSeq > 0 && (m.seq || 0) > lastReadSeq && m.author_id !== me) {
      rows.push({ type: 'new', key: 'n' + m.id }); dividerShown = true; m._grouped = false;
    }
    rows.push({ type: 'msg', key: m.id, msg: m });
  });

  const title = view.title || '';
  const isDM = view.kind === 'room';

  return (
    <div className="lc-chat">
      <div className="lc-header">
        {!isDM && <Icon name={view.channel && view.channel.is_private ? 'lock' : view.channel && view.channel.kind === 'announcement' ? 'megaphone' : 'hash'} size={22} className="lc-h-hash" />}
        {isDM && (() => { const peer = roomPeerId(view.room, me); const pu = peer ? (rosterMap[peer] || {}) : {}; return <Avatar name={title} id={view.id} avatar={pu.avatar} seed={pu.email || title} size={26} group={view.room && view.room.kind === 'group'} />; })()}
        <span className="lc-h-title">{title}</span>
        {view.topic && <span className="lc-h-topic">{view.topic}</span>}
        {view.room && view.room.e2ee && <span className="lc-e2ee-badge" title="End-to-end encrypted"><Icon name="lock" size={13} /> E2EE</span>}
        <div className="lc-h-actions">
          <div className="lc-h-searchwrap">
            <Icon name="search" size={15} className="lc-h-searchic" />
            <input className="lc-h-search" placeholder="Search" value={searchQ} onChange={(e) => doSearch(e.target.value)} />
          </div>
          <button className={`lc-icon-btn ${pins ? 'lc-active' : ''}`} title="Pinned messages" onClick={openPins}><Icon name="pin" size={19} /></button>
          {!isDM && <button className={`lc-icon-btn ${membersOpen ? 'lc-active' : ''}`} title="Members" onClick={onToggleMembers}><Icon name="members" size={19} /></button>}
        </div>

        {pins && (
          <div className="lc-popover">
            <div className="lc-popover-head">Pinned Messages <button className="lc-icon-btn" onClick={() => setPins(null)}><Icon name="x" size={16} /></button></div>
            <div className="lc-popover-body">
              {!pins.length && <div className="lc-picker-note">No pinned messages yet.</div>}
              {pins.map((p) => (
                <div className="lc-pin-card" key={p.id}>
                  <div className="lc-pin-meta"><b style={{ color: 'var(--ink-2)' }}>{p.author_name}</b><button className="lc-link" onClick={() => { onJumpTo && onJumpTo(p.id); setPins(null); }}>Jump</button></div>
                  <div style={{ fontSize: 14, color: 'var(--ink-2)' }}>{p.content || (p.gif ? '🖼️ GIF' : p.sticker ? '🏷️ Sticker' : '📎 attachment')}</div>
                </div>
              ))}
            </div>
          </div>
        )}
        {searchRes && (
          <div className="lc-popover">
            <div className="lc-popover-head">{searchRes.length} result{searchRes.length === 1 ? '' : 's'} <button className="lc-icon-btn" onClick={() => { setSearchRes(null); setSearchQ(''); }}><Icon name="x" size={16} /></button></div>
            <div className="lc-popover-body">
              {!searchRes.length && <div className="lc-picker-note">No messages found.</div>}
              {searchRes.map((p) => (
                <div className="lc-pin-card" key={p.id}>
                  <div className="lc-pin-meta"><b style={{ color: 'var(--ink-2)' }}>{p.author_name}</b><button className="lc-link" onClick={() => { onJumpTo && onJumpTo(p.id); setSearchRes(null); }}>Jump</button></div>
                  <div style={{ fontSize: 14, color: 'var(--ink-2)' }}>{p.content}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="lc-messages" ref={scrollRef} onScroll={onScroll}>
        {loadingMore && <div style={{ textAlign: 'center', padding: 8 }}><div className="lc-spinner" style={{ margin: '0 auto' }} /></div>}
        {!hasMore && (
          <div className="lc-welcome">
            <div className="lc-welcome-hash">{isDM ? '💬' : '#'}</div>
            <h2>{isDM ? title : `Welcome to #${title}`}</h2>
            <p>{isDM ? 'This is the beginning of your conversation.' : (view.topic || `This is the start of the #${title} channel.`)}</p>
          </div>
        )}
        {rows.map((r) => {
          if (r.type === 'day') return <div className="lc-divider" key={r.key}>{r.label}</div>;
          if (r.type === 'new') return <div className="lc-divider lc-divider--new" key={r.key}>NEW MESSAGES</div>;
          const m = r.msg;
          return (
            <div key={r.key} id={`lcmsg-${m.id}`}>
              <MessageItem msg={m} grouped={m._grouped} me={me} rosterMap={rosterMap} isAdmin={isAdmin}
                decrypted={m.e2ee ? e2eeMap[m.id] : undefined} replyPreview={replyPreview(m)}
                onReact={onReact} onUnreact={onUnreact} onReply={setReplyTo} onEdit={onEdit}
                onDelete={onDelete} onPin={onPin} onForward={onForward} onJumpTo={onJumpTo}
                onOpenImage={onOpenImage} onOpenProfile={onOpenProfile} />
            </div>
          );
        })}
      </div>

      <div className="lc-typing">
        {typingUsers.length > 0 && (
          <>
            <span className="lc-typing-dots"><span /><span /><span /></span>
            <span>{typingText(typingUsers)}</span>
          </>
        )}
      </div>

      <Composer
        placeholder={isDM ? `Message ${title}` : `Message #${title}`}
        onSend={(m) => { onSend(m); }}
        onTyping={onTyping}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        roster={roster}
        rosterMap={rosterMap}
        channels={channels}
        initiatives={initiatives}
        convId={`${view.kind}:${view.id}`}
        e2ee={!!(view.room && view.room.e2ee)}
        uploadFile={(f) => import('@/lib/livechatApi').then((m) => m.uploadFile(f))}
        slowmode={view.channel ? view.channel.slowmode : 0}
      />
    </div>
  );
}

function typingText(names) {
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing…`;
  return 'Several people are typing…';
}
