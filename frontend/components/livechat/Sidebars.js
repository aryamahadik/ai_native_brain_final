'use client';
import React, { useState } from 'react';
import { Avatar, roomTitle, roomPeerId } from './util';
import { confirmDialog } from '@/lib/notify';
import Icon from './icons';

export function ServerSidebar({
  workspaceName, categories, channels, activeId, unread, isAdmin,
  onSelectChannel, onCreateChannel, onDeleteChannel,
}) {
  const [collapsed, setCollapsed] = useState(() => new Set());
  const toggle = (id) => setCollapsed((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const uncategorized = channels.filter((c) => !c.category_id || !categories.find((k) => k.id === c.category_id));
  const byCat = (cid) => channels.filter((c) => c.category_id === cid);

  const ChannelRow = (c) => {
    const u = unread[`channel:${c.id}`] || {};
    const isActive = activeId === c.id;
    const hasUnread = (u.unread || 0) > 0 && !isActive;
    const icon = c.is_private ? 'lock' : c.kind === 'announcement' ? 'megaphone' : 'hash';
    return (
      <div key={c.id} className={`lc-chan ${isActive ? 'lc-active' : ''} ${hasUnread ? 'lc-unread' : ''}`}
        onClick={() => onSelectChannel(c)}>
        <Icon name={icon} size={18} className="lc-chan-ic" />
        <span className="lc-chan-name">{c.name}</span>
        {u.mentions > 0 && <span className="lc-chan-badge">{u.mentions}</span>}
        {isAdmin && (
          <span className="lc-chan-actions" onClick={(e) => e.stopPropagation()}>
            <button className="lc-chan-mini" title="Delete channel" onClick={async () => {
              if (await confirmDialog(`Delete #${c.name}? All its messages are removed.`, { title: 'Delete channel', confirmLabel: 'Delete', danger: true })) onDeleteChannel(c.id);
            }}><Icon name="trash" size={15} /></button>
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="lc-sidebar">
      <div className="lc-sb-head">
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{workspaceName || 'Workspace'}</span>
        {isAdmin && <div className="lc-sb-actions"><button className="lc-icon-btn" title="Create channel" onClick={() => onCreateChannel()}><Icon name="plus" size={18} /></button></div>}
      </div>
      <div className="lc-sb-scroll">
        {uncategorized.map(ChannelRow)}
        {categories.map((cat) => {
          const list = byCat(cat.id);
          const isCol = collapsed.has(cat.id);
          const catUnread = list.some((c) => (unread[`channel:${c.id}`] || {}).unread > 0 && activeId !== c.id);
          return (
            <div className="lc-cat" key={cat.id}>
              <div className="lc-cat-head" onClick={() => toggle(cat.id)}>
                <Icon name="chevron" size={12} className={`lc-cat-chevron ${isCol ? 'lc-collapsed' : ''}`} />
                <span style={{ color: catUnread ? 'var(--ink-2)' : undefined }}>{cat.name}</span>
                {isAdmin && <button className="lc-icon-btn lc-cat-add" title="Create channel" onClick={(e) => { e.stopPropagation(); onCreateChannel(cat.id); }}><Icon name="plus" size={15} /></button>}
              </div>
              {(isCol ? list.filter((c) => (unread[`channel:${c.id}`] || {}).unread > 0 || activeId === c.id) : list).map(ChannelRow)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DirectSidebar({
  rooms, roster, activeId, unread, rosterMap, presence, me,
  onSelectRoom, onNewConversation, onOpenDM,
}) {
  const RoomRow = (r) => {
    const u = unread[`room:${r.id}`] || {};
    const isActive = activeId === r.id;
    const title = roomTitle(r, rosterMap, me);
    const peer = roomPeerId(r, me);
    const status = peer ? (presence[peer] || 'offline') : null;
    const peerU = peer ? (rosterMap[peer] || {}) : {};
    return (
      <div key={r.id} className={`lc-dm ${isActive ? 'lc-active' : ''} ${u.unread > 0 && !isActive ? 'lc-unread' : ''}`} onClick={() => onSelectRoom(r)}>
        <Avatar name={title} id={r.id} avatar={peerU.avatar} seed={peerU.email || title} size={34} status={r.kind === 'dm' ? status : undefined} group={r.kind === 'group'} />
        <span className="lc-dm-name">{title}</span>
        {u.unread > 0 && !isActive && <span className="lc-dm-badge">{u.unread}</span>}
      </div>
    );
  };

  const others = (roster || []).filter((x) => x.id !== me);

  return (
    <div className="lc-sidebar">
      <div className="lc-sb-head">
        <span>Direct Messages</span>
        <div className="lc-sb-actions"><button className="lc-icon-btn" title="New message / group" onClick={onNewConversation}><Icon name="plus" size={18} /></button></div>
      </div>
      <div className="lc-sb-scroll">
        {(rooms || []).map(RoomRow)}
        {!rooms.length && <div className="lc-picker-note" style={{ padding: 12 }}>No conversations yet — start one below.</div>}
        <div className="lc-sb-section-label">Members</div>
        {others.map((u) => (
          <div key={u.id} className="lc-dm" onClick={() => onOpenDM(u.id)}>
            <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={34} status={presence[u.id] || 'offline'} />
            <span className="lc-dm-name">{u.name}</span>
          </div>
        ))}
        {!others.length && <div className="lc-picker-note" style={{ padding: 12 }}>Invite teammates from the Team section to chat.</div>}
      </div>
    </div>
  );
}
