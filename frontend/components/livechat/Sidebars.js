'use client';
import React, { useState, useEffect, useMemo } from 'react';
import { Avatar, roomTitle, roomPeerId, fmtShort, ChannelTile } from './util';
import { confirmDialog } from '@/lib/notify';
import Icon from './icons';
import { IconButton, Badge } from '@/components/atmos-ui';

/* Inbox-style nav — matches the Front reference (image 1): tab bar at the top
   (All / Channels / Direct), a search field, and one uniform list of contact-card rows
   (avatar 36 · name+time · preview · unread badge). The channels+DMs+groups data model
   is unchanged; only the visual grouping shifts to the inbox pattern. */

function previewLine(p, rosterMap, isChannel) {
  if (!p) return 'No messages yet';
  const who = isChannel && p.author_name ? `${(p.author_name || '').split(' ')[0]}: ` : '';
  return who + (p.text || 'No messages yet');
}

export default function ChatNav({
  workspaceName, categories, channels, rooms, previews = {}, unread, presence, rosterMap, me,
  activeKey, isAdmin, onSelectChannel, onSelectRoom, onNewConversation, onCreateChannel, onDeleteChannel,
  onHideRoom, onHideChannel,
}) {
  const [q, setQ] = useState('');
  /* `menuFor` is now {id, x, y} — the popup is `position:fixed` (livechat.css) because an
     absolutely-positioned one was CLIPPED by the `.lc-inbox__body` scroller for rows low in the
     rail, which is a large part of why the delete "wasn't there". Coordinates come from the
     trigger's own rect, flipped up when the menu wouldn't fit below the fold. */
  const [menuFor, setMenuFor] = useState(null);
  useEffect(() => {
    if (menuFor == null) return;
    const away = () => setMenuFor(null);
    document.addEventListener('mousedown', away);
    window.addEventListener('resize', away);
    window.addEventListener('scroll', away, true);   // capture → any scrolling ancestor
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('resize', away);
      window.removeEventListener('scroll', away, true);
    };
  }, [menuFor]);

  const MENU_H = 96;   // ~2 items + padding; only used to decide flip-up vs drop-down
  const openRowMenu = (e, id) => {
    e.stopPropagation();
    if (menuFor?.id === id) { setMenuFor(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    setMenuFor({
      id,
      x: Math.max(8, Math.min(r.right - 168, window.innerWidth - 176)),
      y: below >= MENU_H ? r.bottom + 4 : Math.max(8, r.top - MENU_H - 4),
    });
  };
  const menuStyle = () => ({ left: menuFor?.x ?? 0, top: menuFor?.y ?? 0, right: 'auto' });

  const ChannelRow = (c) => {
    const key = `channel:${c.id}`;
    const u = unread[key] || {};
    const isActive = activeKey === key;
    const hasUnread = (u.unread || 0) > 0 && !isActive;
    const p = previews[key];
    return (
      <div key={c.id} className={`lc-row${isActive ? ' lc-row--active' : ''}${hasUnread ? ' lc-row--unread' : ''}`}
        onClick={() => onSelectChannel(c)}>
        <span className="lc-row__av"><ChannelTile channel={c} size={32} /></span>
        <span className="lc-row__main">
          {/* No timestamp on a CHANNEL row. A channel is an ongoing place, not a dated item —
              "when did this channel last get a message" is noise next to the name, and dropping
              it gives the name the full width it needs in this narrow rail. DM/group rows keep
              their time, where "when did we last talk" is the useful signal. */}
          <span className="lc-row__top">
            <span className="lc-row__name">{c.name}</span>
          </span>
          <span className="lc-row__last">{previewLine(p, rosterMap, true)}</span>
        </span>
        {hasUnread && <Badge accent>{u.unread > 99 ? '99+' : u.unread}</Badge>}
        {/* The menu is no longer admin-only. EVERY member gets "Delete for me" — the per-user
            delete (the row goes AND their copy of the history is cleared), matching the DM/group
            row below — because a non-admin previously had no way at all to clear a channel they
            don't follow. The admin's "Delete for everyone" is kept, but below a separator and
            labelled with what it actually does, so the two can't be confused for each other. */}
        <span className="lc-chan-menu" onClick={(e) => e.stopPropagation()}>
          <IconButton variant="ghost" size="sm" title="Channel options"
            icon={<Icon name="more" size={14} />}
            onClick={(e) => openRowMenu(e, c.id)} />
          {menuFor?.id === c.id && (
            <div className="menu lc-chan-menu__pop" style={menuStyle()} onMouseDown={(e) => e.stopPropagation()}>
              <div className="menu__item menu__item--danger" role="button" tabIndex={0}
                onClick={async () => {
                  setMenuFor(null);
                  const ok = await confirmDialog(
                    `Delete #${c.name} for you? Your copy of the messages is cleared and the channel leaves your list for good. Everyone else keeps theirs — new posts won't bring it back.`,
                    { title: 'Delete for me', confirmLabel: 'Delete for me', danger: true });
                  if (ok && onHideChannel) onHideChannel(c.id);
                }}>
                <Icon name="trash" size={14} />
                <span className="menu__item-t">Delete for me</span>
              </div>
              {isAdmin && <div className="menu__sep" />}
              {isAdmin && (
                <div className="menu__item menu__item--danger" role="button" tabIndex={0}
                  onClick={async () => {
                    setMenuFor(null);
                    if (await confirmDialog(`Delete #${c.name} for everyone? All its messages are removed. This cannot be undone.`, { title: 'Delete channel', confirmLabel: 'Delete for everyone', danger: true })) onDeleteChannel(c.id);
                  }}>
                  <Icon name="trash" size={14} />
                  <span className="menu__item-t">Delete for everyone</span>
                </div>
              )}
            </div>
          )}
        </span>
      </div>
    );
  };

  const RoomRow = (r) => {
    const key = `room:${r.id}`;
    const u = unread[key] || {};
    const isActive = activeKey === key;
    const hasUnread = (u.unread || 0) > 0 && !isActive;
    const title = roomTitle(r, rosterMap, me);
    const peer = roomPeerId(r, me);
    const peerU = peer ? (rosterMap[peer] || {}) : {};
    const p = previews[key];
    return (
      <div key={r.id} className={`lc-row${isActive ? ' lc-row--active' : ''}${hasUnread ? ' lc-row--unread' : ''}`}
        onClick={() => onSelectRoom(r)}>
        <span className="lc-row__av">
          <Avatar name={title} id={r.id} avatar={peerU.avatar} seed={peerU.email || title} size={32}
            userId={r.kind === 'dm' ? peer : undefined} group={r.kind === 'group'} />
        </span>
        <span className="lc-row__main">
          <span className="lc-row__top">
            <span className="lc-row__name">{title}</span>
            <span className="lc-row__time">{fmtShort(p ? p.created_at : r.last_message_at)}</span>
          </span>
          <span className="lc-row__last">{previewLine(p, rosterMap, r.kind === 'group')}</span>
        </span>
        {hasUnread && <Badge accent>{u.unread > 99 ? '99+' : u.unread}</Badge>}
        {/* Same hover menu as a channel row, but the action is per-USER by construction: it
            deletes THIS person's copy — the row goes and their message history is cleared. It is
            not a leave and there is no "for everyone" variant for a DM/group: the other side's
            copy is theirs, not ours to destroy. A new message reopens it, empty. */}
        <span className="lc-chan-menu" onClick={(e) => e.stopPropagation()}>
          <IconButton variant="ghost" size="sm" title="Conversation options"
            icon={<Icon name="more" size={14} />}
            onClick={(e) => openRowMenu(e, r.id)} />
          {menuFor?.id === r.id && (
            <div className="menu lc-chan-menu__pop" style={menuStyle()} onMouseDown={(e) => e.stopPropagation()}>
              <div className="menu__item menu__item--danger" role="button" tabIndex={0}
                onClick={async () => {
                  setMenuFor(null);
                  const ok = await confirmDialog(
                    r.kind === 'group'
                      ? 'Delete this group chat for you? Your copy of the messages is cleared. Everyone else keeps theirs, and it reappears — empty — if someone sends a new message.'
                      : `Delete this chat for you? Your copy of the messages is cleared. ${title} keeps theirs, and it reappears — empty — if they message you again.`,
                    { title: 'Delete for me', confirmLabel: 'Delete for me', danger: true });
                  if (ok && onHideRoom) onHideRoom(r.id);
                }}>
                <Icon name="trash" size={14} />
                <span className="menu__item-t">Delete for me</span>
              </div>
            </div>
          )}
        </span>
      </div>
    );
  };

  // people you haven't started a conversation with yet
  const roomPeerIds = new Set();
  (rooms || []).forEach((r) => { if (r.kind === 'dm') { const p = roomPeerId(r, me); if (p) roomPeerIds.add(p); } });
  const fresh = Object.values(rosterMap).filter((x) => x.id && x.id !== me && !roomPeerIds.has(x.id));

  /* ── TWO NAMED SECTIONS, NOT A FILTER ────────────────────────────────────────
     This was an All / Channels / Direct segmented control over one merged, activity-sorted
     list. It had to go for two reasons:
       · it read as broken — the "All" tab's number is the UNREAD count, so with nothing
         unread the default tab permanently said "All 0" next to a list of conversations;
       · a filter is the wrong instrument. Channels and DMs are different KINDS of thing, not
         two views of one thing, and hiding one to see the other costs a click every time.
     Discord and Slack both list them as separate labelled groups in one scroll. So do we now.
     The search box still filters BOTH groups, which is the only filtering this rail needs. */
  const ql = q.trim().toLowerCase();
  const matchesQ = (name) => !ql || String(name || '').toLowerCase().includes(ql);
  const sortKey = (m) => new Date(m || 0).getTime() || 0;

  /* CHANNELS ARE GROUPED BY THEIR REAL CATEGORIES. `categories` has always been fetched and
     passed into this rail and was then simply never read — every channel rendered in one flat
     list, so the Product / Engineering grouping an admin sets up when creating a channel had no
     effect anywhere in the UI. Channels with no category fall into a trailing "Channels" group. */
  const channelGroups = useMemo(() => {
    const hit = (channels || []).filter((c) => matchesQ(c.name));
    const by = new Map();
    hit.forEach((c) => {
      const k = c.category_id || '';
      if (!by.has(k)) by.set(k, []);
      by.get(k).push({ row: c, ts: sortKey((previews[`channel:${c.id}`] || {}).created_at || c.last_message_at) });
    });
    by.forEach((v) => v.sort((a, b) => b.ts - a.ts));
    const ordered = (categories || [])
      .slice().sort((a, b) => (a.position || 0) - (b.position || 0))
      .filter((cat) => by.has(cat.id))
      .map((cat) => ({ id: cat.id, label: cat.name, items: by.get(cat.id) }));
    if (by.has('')) ordered.push({ id: '', label: 'Channels', items: by.get('') });
    return ordered;
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [channels, categories, previews, ql]);

  /* DIRECT MESSAGES GET THE SAME TREATMENT — the "category" a DM actually has is its KIND.
     A 1:1 conversation and a group thread are different things and Discord/Slack separate them,
     so they are two labelled groups rather than one mixed list. This is derived from data that
     already exists (`room.kind`); no new schema, nothing invented. */
  const roomGroups = useMemo(() => {
    const hit = (rooms || [])
      .filter((r) => matchesQ(roomTitle(r, rosterMap, me)))
      .map((r) => ({ row: r, ts: sortKey((previews[`room:${r.id}`] || {}).created_at || r.last_message_at) }))
      .sort((a, b) => b.ts - a.ts);
    const dms = hit.filter((x) => x.row.kind !== 'group');
    const groups = hit.filter((x) => x.row.kind === 'group');
    const out = [];
    if (dms.length) out.push({ id: 'dm', label: 'Direct messages', items: dms, add: true });
    if (groups.length) out.push({ id: 'group', label: 'Groups', items: groups, add: true });
    return out;
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [rooms, previews, rosterMap, me, ql]);

  const nothing = !channelGroups.length && !roomGroups.length;

  return (
    <div className="subnav subnav--lc lc-inbox" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="lc-inbox__head">
        <div className="lc-inbox__title-row">
          <div className="lc-inbox__title">
            <span className="lc-inbox__t">Your Inbox</span>
          </div>
          {/* These were two 15px ghost glyphs on a white rail — the only way to create anything
              here, and all but invisible. They are real buttons now: a filled tile, a tooltip,
              and the SIMPLEST glyph that says the thing — a plain `#` for a channel and a plain
              pencil for a message. (Was `hashplus`/`compose`: compound two-path drawings that
              at 18px resolved into an unreadable smudge.) */}
          <div className="lc-inbox__acts">
            {isAdmin && (
              <button type="button" className="lc-inbox__act" title="New channel" aria-label="New channel"
                onClick={() => onCreateChannel()}>
                <Icon name="hash" size={18} />
              </button>
            )}
            <button type="button" className="lc-inbox__act lc-inbox__act--primary" title="New message" aria-label="New message"
              onClick={onNewConversation}>
              <Icon name="edit" size={17} />
            </button>
          </div>
        </div>
        {/* Search + tabs are the INBOX's own controls (`.nxl-search` / `.nxl-seg`, inbox.css),
            reused verbatim rather than re-implemented: same markup, same classes, same order
            (search above the segmented control), so the two inboxes are identical by
            construction and can never drift apart. inbox.css ships in this same route bundle
            (AppShell imports InboxPage statically), so the styles are already present. */}
        <div className="nxl-search">
          <Icon name="search" size={13} />
          <input
            type="search" placeholder="Search conversations…"
            value={q} onChange={(e) => setQ(e.target.value)}
            aria-label="Search conversations"
          />
          {q ? (
            <button type="button" className="nxl-search__clear" aria-label="Clear search" onClick={() => setQ('')}>
              <Icon name="x" size={11} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="lc-inbox__body">
        {nothing && (
          <div className="lc-inbox__empty">
            {q ? `No matches for "${q}".` : 'No conversations yet.'}
          </div>
        )}

        {channelGroups.map((g) => (
          <React.Fragment key={`cat-${g.id}`}>
            <div className="lc-inbox__group">
              <span>{g.label}</span>
              {isAdmin && (
                /* creating INTO the category you clicked from, so a new channel lands where you
                   were looking instead of always at the top level */
                <button type="button" className="lc-inbox__group-add" title={`New channel in ${g.label}`}
                  aria-label={`New channel in ${g.label}`} onClick={() => onCreateChannel(g.id || '')}>
                  <Icon name="plus" size={13} />
                </button>
              )}
            </div>
            {g.items.map(({ row }) => ChannelRow(row))}
          </React.Fragment>
        ))}

        {roomGroups.map((g) => (
          <React.Fragment key={`room-${g.id}`}>
            <div className="lc-inbox__group">
              <span>{g.label}</span>
              <button type="button" className="lc-inbox__group-add" title="New message"
                aria-label="New message" onClick={onNewConversation}>
                <Icon name="plus" size={13} />
              </button>
            </div>
            {g.items.map(({ row }) => RoomRow(row))}
          </React.Fragment>
        ))}

        {fresh.length > 0 && !q && (
          <>
            <div className="lc-inbox__group"><span>Teammates</span></div>
            {fresh.map((u) => (
              <div key={u.id} className="lc-row" onClick={() => onSelectRoom({ _peer: u.id })}>
                <span className="lc-row__av">
                  <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={32} />
                </span>
                <span className="lc-row__main">
                  <span className="lc-row__top"><span className="lc-row__name">{u.name}</span></span>
                  <span className="lc-row__last">Start a conversation</span>
                </span>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
