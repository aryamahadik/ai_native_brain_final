'use client';
import React, { useState, useEffect } from 'react';
import { Avatar, roomTitle, roomPeerId, fmtShort, ChannelTile } from './util';
import { confirmDialog } from '@/lib/notify';
import Icon from './icons';
import { IconButton, Badge } from '@/components/atmos-ui';

/* Slack-style nav: one list — Channels (grouped by category) then Direct messages.
   Every row carries the photo/hash tile or avatar+presence, the last-message
   preview ("Who: text"), a compact timestamp and the unread badge. */

function previewLine(p, rosterMap, isChannel) {
  if (!p) return 'No messages yet';
  const who = isChannel && p.author_name ? `${(p.author_name || '').split(' ')[0]}: ` : '';
  return who + (p.text || 'No messages yet');
}

export default function ChatNav({
  workspaceName, categories, channels, rooms, previews = {}, unread, presence, rosterMap, me,
  activeKey, isAdmin, onSelectChannel, onSelectRoom, onNewConversation, onCreateChannel, onDeleteChannel,
}) {
  const [collapsed, setCollapsed] = useState(() => new Set());
  const toggle = (id) => setCollapsed((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const [menuFor, setMenuFor] = useState(null); // channel id whose ⋯ menu is open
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
        <span className="lc-row__av"><ChannelTile channel={c} /></span>
        <span className="lc-row__main">
          <span className="lc-row__top">
            <span className="lc-row__name">{c.name}</span>
            <span className="lc-row__time">{fmtShort(p ? p.created_at : c.last_message_at)}</span>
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
    const status = peer ? (presence[peer] || 'offline') : null;
    const p = previews[key];
    return (
      <div key={r.id} className={`lc-row${isActive ? ' lc-row--active' : ''}${hasUnread ? ' lc-row--unread' : ''}`}
        onClick={() => onSelectRoom(r)}>
        <span className="lc-row__av">
          <Avatar name={title} id={r.id} avatar={peerU.avatar} seed={peerU.email || title} size={30}
            status={r.kind === 'dm' ? status : undefined} group={r.kind === 'group'} />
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

  const uncategorized = channels.filter((c) => !c.category_id || !categories.find((k) => k.id === c.category_id));
  const byCat = (cid) => channels.filter((c) => c.category_id === cid);

  // people you haven't started a conversation with yet
  const roomPeerIds = new Set();
  (rooms || []).forEach((r) => { if (r.kind === 'dm') { const p = roomPeerId(r, me); if (p) roomPeerIds.add(p); } });
  const fresh = Object.values(rosterMap).filter((x) => x.id && x.id !== me && !roomPeerIds.has(x.id));

  return (
    <div className="subnav subnav--lc" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">{(workspaceName || 'Team').toUpperCase()}</span>
          <span className="subnav__t">Live chat</span>
        </div>
        <div className="row gap1">
          {isAdmin && <IconButton variant="ghost" size="sm" title="New channel" icon={<Icon name="hashplus" size={16} />} onClick={() => onCreateChannel()} />}
          <IconButton variant="ghost" size="sm" title="New message" icon={<Icon name="compose" size={16} />} onClick={onNewConversation} />
        </div>
      </div>
      <div className="subnav__body">
        <div className="subnav__group">Channels</div>
        {uncategorized.map(ChannelRow)}
        {categories.map((cat) => {
          const list = byCat(cat.id);
          if (!list.length) return null;
          const isCol = collapsed.has(cat.id);
          return (
            <div key={cat.id}>
              <div className="subnav__group" style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }} onClick={() => toggle(cat.id)}>
                <Icon name="chevron" size={11} style={{ transform: isCol ? 'rotate(-90deg)' : 'none' }} />
                {cat.name}
              </div>
              {(isCol ? list.filter((c) => (unread[`channel:${c.id}`] || {}).unread > 0 || activeKey === `channel:${c.id}`) : list).map(ChannelRow)}
            </div>
          );
        })}
        {!channels.length && <div className="faint" style={{ padding: '4px 16px', fontSize: 'var(--t-xs)' }}>No channels yet{isAdmin ? ' — create one with the # button above.' : '.'}</div>}

        <div className="subnav__group">Direct messages</div>
        {(rooms || []).map(RoomRow)}
        {!rooms.length && <div className="faint" style={{ padding: '4px 16px', fontSize: 'var(--t-xs)' }}>No conversations yet — message a teammate below.</div>}

        {fresh.length > 0 && (
          <>
            <div className="subnav__group">Teammates</div>
            {fresh.map((u) => (
              <div key={u.id} className="lc-row" onClick={() => onSelectRoom({ _peer: u.id })}>
                <span className="lc-row__av">
                  <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={30} status={presence[u.id] || 'offline'} />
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
