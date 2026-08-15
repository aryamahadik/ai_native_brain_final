'use client';
import React, { useRef, useEffect, useLayoutEffect, useState } from 'react';
import MessageItem from './MessageItem';
import Composer from './Composer';
import { groupMessages, dayKey, fmtDayDivider, fmtShort, Avatar, ChannelTile, roomPeerId, presDotClass } from './util';
import { searchMessages } from '@/lib/livechatApi';
import { confirmDialog } from '@/lib/notify';
import Icon from './icons';
import { IconButton, useMenu } from '@/components/atmos-ui';

// Forward EVERY argument to the upload API. The composer calls (file, isSpoiler, onProgress); a
// 1-arg wrapper silently swallowed the progress callback, which would leave the new upload bar
// frozen at 0% for the whole transfer.
const uploadWithArgs = (...args) => import('@/lib/livechatApi').then((m) => m.uploadFile(...args));

export default function ChatArea({
  view, messages, me, rosterMap, presence, isAdmin, typingUsers = [], e2eeMap = {},
  roster, channels, initiatives = [], hasMore, loadingMore, newFromSeq = 0,
  onSend, onTyping, onReact, onUnreact, onEdit, onDelete, onPin, onForward,
  onLoadMore, onOpenImage, onOpenProfile, onToggleRail, railOpen, onJumpTo,
  onDeleteConversation, onDeleteChannelForEveryone,
  agentSteps = {},
  rail = null,
}) {
  const scrollRef = useRef(null);
  const searchRef = useRef(null);
  const [replyTo, setReplyTo] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const openMenu = useMenu();                         // header ⋯ — portaled (see Sidebars.js)
  // The portaled menu lives in an overlay host, so unlike the old inline popup it does NOT die with
  // this header. Its items close over the CONVERSATION THAT WAS OPEN WHEN IT WAS OPENED, so leaving
  // it up across a switch would leave a floating "Delete chat" aimed at the conversation you just
  // left. Hold the handle and shut it whenever the view changes or the header unmounts.
  const menuHandle = useRef(null);
  const openHeaderMenu = (e, items) => {
    e.stopPropagation();
    menuHandle.current = openMenu(e.currentTarget, items);
  };
  const closeHeaderMenu = () => {
    try { menuHandle.current?.close?.(); } catch { /* already closed */ }
    menuHandle.current = null;
  };
  useEffect(() => closeHeaderMenu, []);
  const [searchQ, setSearchQ] = useState('');
  const [serverHits, setServerHits] = useState([]);   // full-history matches beyond the loaded page
  const [showJump, setShowJump] = useState(false);    // Discord-style "jump to latest" when scrolled up
  const prevFirst = useRef(null);
  const prevLen = useRef(0);
  const prevScrollH = useRef(0);
  const atBottom = useRef(true);
  /* Has THIS conversation been placed at its opening position yet?
     Opening a conversation used to walk itself all the way to the oldest message. The layout effect
     pins to the bottom, but that assignment FIRES A SCROLL EVENT, and until the pin actually lands
     (the column is still growing as avatars/embeds/fonts lay out) `scrollTop` is still 0 — so
     `onScroll`'s "near the top → load older" branch read it as the user scrolling up, prepended a
     page, and did it again, and again. Slack and Discord open at the newest message; nothing may
     react to scrolling until we have put the view there. */
  const positioned = useRef(false);

  const scope = view.kind === 'room' ? 'room' : 'channel';
  const isDM = view.kind === 'room';
  const title = view.title || '';

  useEffect(() => {
    setReplyTo(null); setSearchOpen(false); setSearchQ(''); setServerHits([]);
    // Opening a channel/DM must land at the BOTTOM (newest) like Discord/Slack — reset the scroll refs so
    // the layout effect below pins to bottom for the new view (they otherwise carry over from the last one).
    atBottom.current = true; prevFirst.current = null; prevLen.current = 0; prevScrollH.current = 0;
    positioned.current = false;   // a new conversation must be placed before scroll means anything
    setShowJump(false);
    closeHeaderMenu();
  }, [view.id]);
  useEffect(() => { if (searchOpen && searchRef.current) searchRef.current.focus(); }, [searchOpen]);

  // full-history search: the local pass covers the loaded page (and is the only way E2EE messages
  // are findable); the server pass (debounced) brings in older matches beyond the loaded window
  useEffect(() => {
    const q = searchQ.trim();
    if (!searchOpen || !q) { setServerHits([]); return undefined; }
    let alive = true;
    const t = setTimeout(() => {
      searchMessages(view.kind === 'room' ? 'room' : 'channel', view.id, q)
        .then((res) => { if (alive) setServerHits(res || []); })
        .catch(() => { if (alive) setServerHits([]); });
    }, 260);
    return () => { alive = false; clearTimeout(t); };
  }, [searchOpen, searchQ, view.id, view.kind]);

  // scroll management: keep bottom on append if already at bottom; preserve position on prepend
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const first = messages[0] && messages[0].id;
    const grew = messages.length > prevLen.current;
    const prepended = grew && prevFirst.current && first !== prevFirst.current
      && messages.some((m) => m.id === prevFirst.current) && messages[0].id !== prevFirst.current;
    if (prepended && positioned.current) {
      el.scrollTop = el.scrollHeight - prevScrollH.current;
    } else if (atBottom.current || !positioned.current) {
      // Opening pin. Forced while unpositioned — `atBottom` is meaningless before the view has
      // been placed, and an empty/short column makes every reading of it true anyway.
      el.scrollTop = el.scrollHeight;
      // Late layout (fonts, avatars, embeds) keeps growing the column after this effect, so re-pin
      // across the next couple of frames and only THEN call the view placed: from that moment a
      // scroll event is a real user gesture and "near the top" may load older messages.
      const settle = () => {
        const s = scrollRef.current;
        if (!s) return;
        if (atBottom.current || !positioned.current) s.scrollTop = s.scrollHeight;
      };
      requestAnimationFrame(() => {
        settle();
        requestAnimationFrame(() => {
          settle();
          // Only call the view PLACED if it actually had a layout box to be placed in. AppShell
          // keeps Wire MOUNTED under display:none while another section is active, so it can mount
          // and load its messages with no box at all — scrollHeight and clientHeight are both 0,
          // the pin above assigns scrollTop = 0, and marking it placed there is exactly what left
          // the list sitting on the OLDEST message when the user came back to it. rAF still fires
          // for a hidden subtree, so nothing else caught this. The observer below finishes the job
          // the moment the view gains height.
          const s2 = scrollRef.current;
          // The `|| no ResizeObserver` arm keeps the old behaviour on a browser that cannot
          // observe the size change: without the observer below, leaving this false forever would
          // strand onScroll's early-return and kill scrolling, jump-to-latest and load-older.
          if (s2 && (s2.clientHeight > 0 || typeof ResizeObserver === 'undefined')) {
            positioned.current = true;
          }
        });
      });
    }
    prevFirst.current = first;
    prevLen.current = messages.length;
    prevScrollH.current = el.scrollHeight;
  }, [messages]);

  /* The view can be given its layout box long AFTER it mounted — Wire is kept mounted under
     display:none while another section is active, so after a reload the whole conversation loads
     with nothing to measure, and it only gains height when the user navigates back to it. Nothing
     re-runs at that moment (`messages` has not changed), so whatever scrollTop it was left with —
     0, the oldest message — is what they see. Watching the container's size catches exactly that
     transition and puts the view where it should have opened. It also keeps a resize (window,
     composer growing) pinned to the newest message, which is the behaviour Slack and Discord have.
     A user who has deliberately scrolled up is never yanked to the bottom: once the view is really
     placed, this only acts while they are already at the bottom. */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let hadBox = el.clientHeight > 0;
    const ro = new ResizeObserver(() => {
      const s = scrollRef.current;
      if (!s) return;
      const has = s.clientHeight > 0;
      if (!has) { hadBox = false; return; }              // hidden — nothing to place yet
      const revealed = !hadBox;                          // 0 → real height: a genuine hide→show
      hadBox = true;
      // A reveal ALWAYS re-opens at the newest message. The browser does not keep scrollTop for an
      // element that lost its box, so coming back from another section lands at 0 = the oldest
      // message no matter how the view was left — which is the bug being fixed. Discord and Slack
      // both re-open a conversation at the bottom, so this is also the expected behaviour.
      // An ordinary resize (window, composer growing) must NOT yank someone reading history, so
      // there it only re-pins when they are already at the bottom.
      if (!revealed && positioned.current && !atBottom.current) return;
      s.scrollTop = s.scrollHeight;
      atBottom.current = true;
      positioned.current = true;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // images/GIFs/video posters load asynchronously and grow the scroll column long after the
  // layout effect ran — while the user is still "at bottom", every media load re-pins to the
  // latest message (capture-phase `load` bubbles nothing, so listen on the container in capture).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const onMedia = () => { if (atBottom.current) el.scrollTop = el.scrollHeight; };
    el.addEventListener('load', onMedia, true);
    return () => el.removeEventListener('load', onMedia, true);
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    // Ignore scroll events until the opening position has been placed. They are OUR OWN pin
    // echoing back, and acting on them is what walked a freshly-opened conversation to its oldest
    // message (scrollTop still 0 → "near the top" → load older → repeat).
    if (!positioned.current) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottom.current = dist < 140;
    setShowJump(dist >= 140);   // show the jump-to-latest pill once the user has scrolled up
    if (el.scrollTop < 80 && hasMore && !loadingMore) {
      prevScrollH.current = el.scrollHeight;
      onLoadMore();
    }
  };
  const jumpToBottom = () => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottom.current = true; positioned.current = true; setShowJump(false);
  };

  // visible plain text of a message (for the in-thread search filter)
  const visibleText = (m) => {
    if (m.deleted) return '';
    if (m.e2ee) return e2eeMap[m.id] || '';
    return m.content || '';
  };
  const q = searchQ.trim().toLowerCase();
  const searching = searchOpen && q.length > 0;

  const grouped = groupMessages(messages);
  const msgById = {};
  for (const mm of messages) msgById[mm.id] = mm;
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
    // the preview clamps to ONE line in the UI and "Show more" expands it, so the full message
    // has to travel with it — the old 160-char cut made "more" reveal a truncated quote
    // roster FIRST for the name, matching `avatar` on this same line — it was the other way round,
    // so a reply preview kept quoting the name the author had when they wrote it.
    return { author: ru.name || rt.author_name || 'Someone', authorId: rt.author_id, avatar: ru.avatar || rt.author_avatar, text: text.slice(0, 1200) };
  };

  let matchCount = 0;
  let dividerShown = false;
  const rows = [];
  let lastDay = null;
  if (searching) {
    // merge loaded-page matches (covers E2EE) with full-history server hits, deduped by id
    const seen = new Set();
    const merged = [];
    grouped.forEach((m) => {
      if (m.kind === 'system' || !visibleText(m).toLowerCase().includes(q)) return;
      seen.add(m.id); merged.push(m);
    });
    (serverHits || []).forEach((m) => { if (!seen.has(m.id)) { seen.add(m.id); merged.push(m); } });
    merged.sort((a, b) => (a.seq || 0) - (b.seq || 0));
    merged.forEach((m) => {
      matchCount += 1;
      rows.push({ type: 'msg', key: m.id, msg: { ...m, _grouped: false } });
    });
  }
  grouped.forEach((m) => {
    if (searching) return;
    const dk = dayKey(m.created_at);
    if (dk !== lastDay) { rows.push({ type: 'day', key: 'd' + m.id, label: fmtDayDivider(m.created_at) }); lastDay = dk; m._grouped = false; }
    if (!dividerShown && newFromSeq > 0 && (m.seq || 0) >= newFromSeq && m.author_id !== me) {
      rows.push({ type: 'new', key: 'n' + m.id }); dividerShown = true; m._grouped = false;
    }
    rows.push({ type: 'msg', key: m.id, msg: m });
  });

  // header presence + facepile
  const memberIds = isDM
    ? (view.room.member_ids || [])
    : (view.channel && view.channel.is_private ? (view.channel.member_ids || []) : (roster || []).map((r) => r.id));
  const members = memberIds.map((id) => rosterMap[id]).filter(Boolean);
  const onlineCount = members.filter((u) => (presence[u.id] || 'offline') !== 'offline').length;
  const peer = isDM ? roomPeerId(view.room, me) : null;
  const peerStatus = peer ? (presence[peer] || 'offline') : null;
  const isGroup = isDM && view.room && view.room.kind === 'group';

  const headStatus = !isDM
    ? <span className="status none" style={{ fontSize: 'var(--t-xs)' }}><span className="pres pres--online" />{onlineCount} online</span>
    : isGroup
      ? <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{members.length} people</span>
      : <span className="status none" style={{ fontSize: 'var(--t-xs)' }}><span className={`pres pres--${presDotClass(peerStatus)}`} />{peerStatus === 'dnd' ? 'do not disturb' : peerStatus}</span>;

  const createdLabel = fmtShort((isDM ? view.room.created_at : view.channel && view.channel.created_at) || '');

  return (
    <div className="lc__main">
      <div className="lc__head">
        {isDM
          ? (() => { const pu = peer ? (rosterMap[peer] || {}) : {}; return <Avatar name={title} id={view.id} userId={isGroup ? undefined : peer} avatar={pu.avatar} seed={pu.email || title} size={24} group={isGroup} />; })()
          : <ChannelTile channel={view.channel} size={24} />}
        <button className="lc__title" title={railOpen ? 'Hide details' : 'Show details'} onClick={onToggleRail}>
          <span>{title}</span>
          <Icon name="chevron" size={13} />
        </button>
        {headStatus}
        {view.room && view.room.e2ee && (
          <span className="chip chip--mono" title="End-to-end encrypted"><Icon name="lock" size={13} /> E2EE</span>
        )}
        <span className="grow" />
        {!isDM && members.length > 1 && (
          <span className="lc__faces avatar-stack" title={`${onlineCount} online`}>
            {members.slice(0, 5).map((u) => (
              <span key={u.id}>
                <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={20} />
              </span>
            ))}
          </span>
        )}
        <IconButton variant="ghost" size="sm" title="Search this conversation"
          icon={<Icon name="search" size={16} />}
          onClick={() => { setSearchOpen((s) => !s); setSearchQ(''); }} />
        <IconButton variant="ghost" size="sm" title="Conversation details"
          icon={<Icon name="members" size={17} />} onClick={onToggleRail} />
        {/* Delete lived ONLY in the sidebar row's hover menu, which is invisible while you are
            reading the conversation you want gone. Same two actions as that menu, same wording,
            so they can't drift: "Delete for me" (my copy only) and — channels, admins only — the
            destructive "Delete for everyone", separated so they are never mistaken for each other. */}
        <span className="lc-chan-menu lc__headmenu" onClick={(e) => e.stopPropagation()}>
          <IconButton variant="ghost" size="sm" title="Conversation options"
            icon={<Icon name="more" size={17} />}
            onClick={(e) => {
              openHeaderMenu(e, [
                {
                  label: isDM ? (isGroup ? 'Delete group chat' : 'Delete chat') : 'Delete for me',
                  icon: 'trash', danger: true,
                  onClick: async () => {
                    const ok = await confirmDialog(
                      isDM
                        ? (isGroup
                          ? 'Delete this group chat for you? Your copy of the messages is cleared. Everyone else keeps theirs, and it reappears — empty — if someone sends a new message.'
                          : `Delete this chat for you? Your copy of the messages is cleared. ${title} keeps theirs, and it reappears — empty — if they message you again.`)
                        // A CHANNEL does not come back — lc_send deliberately skips clear_hidden for
                        // channels (a busy one used to undo its own delete within seconds). This used
                        // to promise it reappeared, which is the opposite of what happens; the sidebar
                        // row menu already said the right thing.
                        : `Delete #${title} for you? Your copy of the messages is cleared and the channel leaves your list for good. Everyone else keeps theirs — new posts won't bring it back.`,
                      { title: 'Delete for me', confirmLabel: 'Delete', danger: true });
                    if (ok && onDeleteConversation) onDeleteConversation(view);
                  },
                },
                ...(!isDM && isAdmin && onDeleteChannelForEveryone ? [{ sep: true }, {
                  label: 'Delete for everyone', icon: 'trash', danger: true,
                  onClick: async () => {
                    const ok = await confirmDialog(
                      `Delete #${title} for everyone? All its messages are removed. This cannot be undone.`,
                      { title: 'Delete channel', confirmLabel: 'Delete for everyone', danger: true });
                    if (ok) onDeleteChannelForEveryone(view.id);
                  },
                }] : []),
              ]);
            }} />
        </span>
      </div>

      {searchOpen && (
        <div className="lc__search">
          <span className="lc__search-ic"><Icon name="search" size={14} /></span>
          <input ref={searchRef} className="lc__search-in" placeholder="Search this conversation…"
            value={searchQ} onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { setSearchOpen(false); setSearchQ(''); } }} />
          <span className="lc__search-count faint mono">{searching ? `${matchCount} result${matchCount === 1 ? '' : 's'}` : ''}</span>
          <IconButton variant="ghost" size="sm" title="Close search"
            icon={<Icon name="x" size={14} />} onClick={() => { setSearchOpen(false); setSearchQ(''); }} />
        </div>
      )}

      {/* BODY — the conversation column and the details rail sit SIDE BY SIDE *below* the
          full-width header, so the header (and search bar) span the whole workspace and the
          rail opens underneath them instead of running the full height beside them. */}
      <div className="lc__body">
      <div className="lc__col">
      <div className="lc__scroll" ref={scrollRef} onScroll={onScroll}>
        {loadingMore && <div className="row center" style={{ padding: '8px 0' }}><div className="thinking"><i /><i /><i /></div></div>}
        {!hasMore && !searching && (
          <div className="lc__intro">
            {isDM
              ? (() => { const pu = peer ? (rosterMap[peer] || {}) : {}; return <Avatar name={title} id={view.id} userId={isGroup ? undefined : peer} avatar={pu.avatar} seed={pu.email || title} size={40} group={isGroup} />; })()
              : <ChannelTile channel={view.channel} size={40} />}
            <h3 className="lc__intro-t">{isDM ? title : `# ${title}`}</h3>
            <p className="lc__intro-p">{isDM
              ? (isGroup ? 'The start of your group conversation.' : `This is the beginning of your conversation with ${title}.`)
              : (view.topic || 'The start of your conversation. Captured signals and chatter live here.')}</p>
            {!isDM && members.length > 0 && (
              <div className="lc__intro-meta">
                <span className="lc__faces avatar-stack">
                  {members.slice(0, 4).map((u) => (
                    <span key={u.id}><Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={18} /></span>
                  ))}
                </span>
                <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{members.length} member{members.length === 1 ? '' : 's'}{createdLabel ? ` · created ${createdLabel}` : ''}</span>
              </div>
            )}
          </div>
        )}
        {searching && !rows.length && <div className="faint" style={{ padding: '20px 0', fontSize: 'var(--t-sm)' }}>No messages match "{searchQ.trim()}".</div>}
        {rows.map((r) => {
          if (r.type === 'day') return <div className="lc__divider" key={r.key}><span>{r.label}</span></div>;
          if (r.type === 'new') return <div className="lc__divider" key={r.key}><span>New</span></div>;
          const m = r.msg;
          return (
            <div key={r.key} id={`lcmsg-${m.id}`}>
              <MessageItem msg={m} grouped={m._grouped} me={me} rosterMap={rosterMap} isAdmin={isAdmin}
                decrypted={m.e2ee ? e2eeMap[m.id] : undefined} replyPreview={replyPreview(m)}
                highlight={searching ? searchQ.trim() : ''}
                onReact={onReact} onUnreact={onUnreact} onReply={setReplyTo} onEdit={onEdit}
                onDelete={onDelete} onPin={onPin} onForward={onForward} onJumpTo={onJumpTo}
                onOpenImage={onOpenImage} onOpenProfile={onOpenProfile}
                liveSteps={agentSteps[m.id]} />
            </div>
          );
        })}
      </div>

      {/* The jump pill, the typing row and the composer share ONE relatively-positioned wrapper so
          the pill can sit centred directly ABOVE the text box (`bottom:100%`). As a loose sibling
          it had no anchor to hang off and sat in the bottom-right corner instead. */}
      <div className="lc__composer-wrap">
      {showJump && (
        <button type="button" className="lc__jump" onClick={jumpToBottom} title="Back to the latest message">
          {/* `chevron` ALREADY points down — the old rotate(90deg) turned it sideways, which is
              the wrong-looking glyph on a "go down" control. No rotation. */}
          <Icon name="chevron" size={14} />
          <span>Back to bottom</span>
        </button>
      )}

      <div className="lc__typing" style={{ display: typingUsers.length > 0 ? 'flex' : 'none' }}>
        {typingUsers.length > 0 && (
          <>
            {typingUsers[0] && typingUsers[0].id && (
              <Avatar name={typingUsers[0].name} id={typingUsers[0].id}
                avatar={(rosterMap[typingUsers[0].id] || {}).avatar}
                seed={(rosterMap[typingUsers[0].id] || {}).email || typingUsers[0].name} size={18} />
            )}
            <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{typingText(typingUsers.map((t) => (t.name || '').split(' ')[0]))}</span>
            <span className="thinking"><i /><i /><i /></span>
          </>
        )}
      </div>

      <Composer
        placeholder={isDM ? `Message ${title}` : `Message #${title}`}
        // Pass the handler STRAIGHT THROUGH. It is an async function whose return value is a
        // contract the Composer depends on: a saved message on success, null on a rejected send,
        // undefined when there is no view. A wrapper of the form `(m) => { onSend(m); }` calls it
        // correctly but discards that value, so `await onSend(...)` in Composer.doSend resolved to
        // undefined on EVERY send — falsy — and restoreDraft() put the text back into the box after
        // a message that had in fact posted. The send worked; only the composer thought it failed.
        onSend={onSend}
        onTyping={onTyping}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        roster={roster}
        rosterMap={rosterMap}
        channels={channels}
        initiatives={initiatives}
        convId={`${view.kind}:${view.id}`}
        e2ee={!!(view.room && view.room.e2ee)}
        uploadFile={uploadWithArgs}
        slowmode={view.channel ? view.channel.slowmode : 0}
      />
      </div>
      </div>
      {rail}
      </div>
    </div>
  );
}

function typingText(names) {
  if (names.length === 1) return `${names[0]} is typing`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing`;
  return 'Several people are typing';
}
