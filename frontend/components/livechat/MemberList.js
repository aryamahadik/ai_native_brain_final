'use client';
import React from 'react';
import { Avatar } from './util';

export default function MemberList({ members = [], presence = {}, onOpenProfile, onOpenDM, me }) {
  const online = [];
  const offline = [];
  members.forEach((u) => {
    const st = presence[u.id];
    if (st && st !== 'offline') online.push({ ...u, status: st });
    else offline.push({ ...u, status: 'offline' });
  });
  const sortFn = (a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : (a.name || '').localeCompare(b.name || ''));
  online.sort(sortFn);
  offline.sort(sortFn);

  // Clicking a member opens their PROFILE CARD (which has "Send message") — consistent with the rest
  // of the app. (A click+dblclick on the same node can't reliably mean two things, so the quick-DM
  // lives on the card's Send-message button, not a double-click.)
  const open = (u) => onOpenProfile && onOpenProfile(u.id);

  const Row = (u, off) => (
    <div className={`lc-mem${off ? ' lc-offline' : ''}`} key={u.id} onClick={() => open(u)}>
      <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={32} status={u.status} />
      <span className="lc-mem-name">{u.name}{u.id === me ? ' (you)' : ''}</span>
      {u.role === 'owner' && <span className="lc-mem-crown" title="Owner">👑</span>}
    </div>
  );

  return (
    <div className="lc-members">
      {online.length > 0 && <div className="lc-mem-group-label">Online — {online.length}</div>}
      {online.map((u) => Row(u, false))}
      {offline.length > 0 && <div className="lc-mem-group-label">Offline — {offline.length}</div>}
      {offline.map((u) => Row(u, true))}
    </div>
  );
}
