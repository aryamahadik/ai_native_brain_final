'use client';
import React, { useState } from 'react';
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

  const ChannelRow = (c) => {
    const key = `channel:${c.id}`;
    const u = unread[key] || {};
    const isActive = activeKey === key;
    const hasUnread = (u.unread || 0) > 0 && !isActive;
    const p = previews[key];
    return (
      <div key={c.id} className={`lcn-row ${isActive ? 'lcn-active' : ''} ${hasUnread ? 'lcn-unread' : ''}`}
        onClick={() => onSelectChannel(c)}>
        <span className="lcn-av"><ChannelTile channel={c} /></span>
        <span className="lcn-main">
          <span className="lcn-top">
            <span className="lcn-name">{c.name}</span>
            <span className="lcn-time">{fmtShort(p ? p.created_at : c.last_message_at)}</span>
          </span>
          <span className="lcn-last">{previewLine(p, rosterMap, true)}</span>
        </span>
        {hasUnread && <Badge accent className="lcn-badge">{u.unread > 99 ? '99+' : u.unread}</Badge>}
        {isAdmin && (
          <span className="lcn-row-actions" onClick={(e) => e.stopPropagation()}>
            <IconButton variant="ghost" size="sm" className="lcn-mini" title="Delete channel"
              icon={<Icon name="trash" size={14} />}
              onClick={async () => {
                if (await confirmDialog(`Delete #${c.name}? All its messages are removed.`, { title: 'Delete channel', confirmLabel: 'Delete', danger: true })) onDeleteChannel(c.id);
              }} />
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
      <div key={r.id} className={`lcn-row ${isActive ? 'lcn-active' : ''} ${hasUnread ? 'lcn-unread' : ''}`}
        onClick={() => onSelectRoom(r)}>
        <span className="lcn-av">
          <Avatar name={title} id={r.id} avatar={peerU.avatar} seed={peerU.email || title} size={30}
            status={r.kind === 'dm' ? status : undefined} group={r.kind === 'group'} />
        </span>
        <span className="lcn-main">
          <span className="lcn-top">
            <span className="lcn-name">{title}</span>
            <span className="lcn-time">{fmtShort(p ? p.created_at : r.last_message_at)}</span>
          </span>
          <span className="lcn-last">{previewLine(p, rosterMap, r.kind === 'group')}</span>
        </span>
        {hasUnread && <Badge accent className="lcn-badge">{u.unread > 99 ? '99+' : u.unread}</Badge>}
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
    <div className="lcn">
      <div className="lcn-head">
        <div className="lcn-title">
          <span className="lcn-sub">{workspaceName || 'Team'}</span>
          <span className="lcn-t">Live chat</span>
        </div>
        <div className="lcn-actions">
          {isAdmin && <IconButton variant="ghost" size="sm" className="lcn-icon-btn" title="New channel" icon={<Icon name="hashplus" size={16} />} onClick={() => onCreateChannel()} />}
          <IconButton variant="ghost" size="sm" className="lcn-icon-btn" title="New message" icon={<Icon name="compose" size={16} />} onClick={onNewConversation} />
        </div>
      </div>
      <div className="lcn-scroll">
        <div className="lcn-group">Channels</div>
        {uncategorized.map(ChannelRow)}
        {categories.map((cat) => {
          const list = byCat(cat.id);
          if (!list.length) return null;
          const isCol = collapsed.has(cat.id);
          return (
            <div key={cat.id}>
              <div className="lcn-group lcn-group--cat" onClick={() => toggle(cat.id)}>
                <Icon name="chevron" size={11} className={`lcn-chevron ${isCol ? 'lcn-collapsed' : ''}`} />
                {cat.name}
              </div>
              {(isCol ? list.filter((c) => (unread[`channel:${c.id}`] || {}).unread > 0 || activeKey === `channel:${c.id}`) : list).map(ChannelRow)}
            </div>
          );
        })}
        {!channels.length && <div className="lcn-note">No channels yet{isAdmin ? ' — create one with the # button above.' : '.'}</div>}

        <div className="lcn-group" style={{ marginTop: 10 }}>Direct messages</div>
        {(rooms || []).map(RoomRow)}
        {!rooms.length && <div className="lcn-note">No conversations yet — message a teammate below.</div>}

        {fresh.length > 0 && (
          <>
            <div className="lcn-group" style={{ marginTop: 10 }}>Teammates</div>
            {fresh.map((u) => (
              <div key={u.id} className="lcn-row" onClick={() => onSelectRoom({ _peer: u.id })}>
                <span className="lcn-av">
                  <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={30} status={presence[u.id] || 'offline'} />
                </span>
                <span className="lcn-main">
                  <span className="lcn-top"><span className="lcn-name">{u.name}</span></span>
                  <span className="lcn-last">Start a conversation</span>
                </span>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
