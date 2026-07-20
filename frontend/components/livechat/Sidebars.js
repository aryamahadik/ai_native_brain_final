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

const TABS = [
  { id: 'all',     label: 'All' },
  { id: 'channels', label: 'Channels' },
  { id: 'direct',  label: 'Direct' },
];

export default function ChatNav({
  workspaceName, categories, channels, rooms, previews = {}, unread, presence, rosterMap, me,
  activeKey, isAdmin, onSelectChannel, onSelectRoom, onNewConversation, onCreateChannel, onDeleteChannel,
}) {
  const [tab, setTab] = useState('all');
  const [q, setQ] = useState('');
  const [menuFor, setMenuFor] = useState(null);
  useEffect(() => {
    if (menuFor == null) return;
    const away = () => setMenuFor(null);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [menuFor]);

  const ChannelRow = (c) => {
    const key = `channel:${c.id}`;
    const u = unread[key] || {};
    const isActive = activeKey === key;
    const hasUnread = (u.unread || 0) > 0 && !isActive;
    const p = previews[key];
    return (
      <div key={c.id} className={`lc-row${isActive ? ' lc-row--active' : ''}${hasUnread ? ' lc-row--unread' : ''}`}
        onClick={() => onSelectChannel(c)}>
        <span className="lc-row__av"><ChannelTile channel={c} size={36} /></span>
        <span className="lc-row__main">
          {/* No timestamp on a CHANNEL row. A channel is an ongoing place, not a dated item —
              "when did #general last get a message" is noise next to the name, and dropping it
              gives the name the full width it needs in this narrow rail. DM/group rows keep
              their time, where "when did we last talk" is the useful signal. */}
          <span className="lc-row__top">
            <span className="lc-row__name">{c.name}</span>
          </span>
          <span className="lc-row__last">{previewLine(p, rosterMap, true)}</span>
        </span>
        {hasUnread && <Badge accent>{u.unread > 99 ? '99+' : u.unread}</Badge>}
        {isAdmin && (
          <span className="lc-chan-menu" onClick={(e) => e.stopPropagation()}>
            <IconButton variant="ghost" size="sm" title="Channel options"
              icon={<Icon name="more" size={14} />}
              onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === c.id ? null : c.id); }} />
            {menuFor === c.id && (
              <div className="menu lc-chan-menu__pop" onMouseDown={(e) => e.stopPropagation()}>
                <div className="menu__item menu__item--danger" role="button" tabIndex={0}
                  onClick={async () => {
                    setMenuFor(null);
                    if (await confirmDialog(`Delete #${c.name}? All its messages are removed.`, { title: 'Delete channel', confirmLabel: 'Delete', danger: true })) onDeleteChannel(c.id);
                  }}>
                  <Icon name="trash" size={14} />
                  <span className="menu__item-t">Delete channel</span>
                </div>
              </div>
            )}
          </span>
        )}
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
          <Avatar name={title} id={r.id} avatar={peerU.avatar} seed={peerU.email || title} size={36}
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
      </div>
    );
  };

  // people you haven't started a conversation with yet
  const roomPeerIds = new Set();
  (rooms || []).forEach((r) => { if (r.kind === 'dm') { const p = roomPeerId(r, me); if (p) roomPeerIds.add(p); } });
  const fresh = Object.values(rosterMap).filter((x) => x.id && x.id !== me && !roomPeerIds.has(x.id));

  // ── build a unified item list sorted by activity, filtered by tab + query ────
  const items = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const matchesQ = (name) => !ql || String(name || '').toLowerCase().includes(ql);
    const sortKey = (m) => new Date(m || 0).getTime() || 0;
    const list = [];
    if (tab === 'all' || tab === 'channels') {
      channels.forEach((c) => {
        if (!matchesQ(c.name)) return;
        const p = previews[`channel:${c.id}`];
        list.push({ kind: 'channel', row: c, ts: sortKey(p ? p.created_at : c.last_message_at) });
      });
    }
    if (tab === 'all' || tab === 'direct') {
      (rooms || []).forEach((r) => {
        const title = roomTitle(r, rosterMap, me);
        if (!matchesQ(title)) return;
        const p = previews[`room:${r.id}`];
        list.push({ kind: 'room', row: r, ts: sortKey(p ? p.created_at : r.last_message_at) });
      });
    }
    return list.sort((a, b) => b.ts - a.ts);
  }, [tab, q, channels, rooms, previews, rosterMap, me]);

  const totalUnread = Object.values(unread || {}).reduce((s, x) => s + (x?.unread || 0), 0);
  // Each tab shows its own count, exactly like Inbox's All/Unread/Archived. `all` shows unread
  // (the number you act on); the others show how many conversations that tab holds.
  const TAB_COUNT = {
    all: totalUnread > 99 ? '99+' : totalUnread,
    channels: (channels || []).length,
    direct: (rooms || []).length,
  };

  return (
    <div className="subnav subnav--lc lc-inbox" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="lc-inbox__head">
        <div className="lc-inbox__title-row">
          <div className="lc-inbox__title">
            <span className="lc-inbox__eyebrow">{(workspaceName || 'Team').toUpperCase()}</span>
            <span className="lc-inbox__t">Your Inbox</span>
          </div>
          <div className="row gap1">
            {isAdmin && <IconButton variant="ghost" size="sm" title="New channel" icon={<Icon name="hashplus" size={15} />} onClick={() => onCreateChannel()} />}
            <IconButton variant="ghost" size="sm" title="New message" icon={<Icon name="compose" size={15} />} onClick={onNewConversation} />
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
        <div className="nxl-seg" role="tablist" aria-label="View">
          {TABS.map((t) => (
            <button
              key={t.id} role="tab" type="button"
              aria-selected={tab === t.id}
              className={`nxl-seg__item${tab === t.id ? ' nxl-seg__item--on' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              <span className={`nxl-seg__n${t.id === 'all' && totalUnread ? ' nxl-seg__n--accent' : ''}`}>
                {TAB_COUNT[t.id]}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="lc-inbox__body">
        {items.length === 0 && (
          <div className="lc-inbox__empty">
            {q ? `No matches for "${q}".` : tab === 'channels' ? 'No channels yet.' : 'No conversations yet.'}
          </div>
        )}
        {items.map(({ kind, row }) => kind === 'channel' ? ChannelRow(row) : RoomRow(row))}

        {tab !== 'channels' && fresh.length > 0 && !q && (
          <>
            <div className="lc-inbox__group">Teammates</div>
            {fresh.map((u) => (
              <div key={u.id} className="lc-row" onClick={() => onSelectRoom({ _peer: u.id })}>
                <span className="lc-row__av">
                  <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={36} />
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
