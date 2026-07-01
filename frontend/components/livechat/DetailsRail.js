'use client';
import React, { useState, useEffect } from 'react';
import { Avatar, fmtShort, roomPeerId } from './util';
import Icon from './icons';
import { listPins, listConversationFiles, fileUrl, updateChannel, updateRoom } from '@/lib/livechatApi';
import { toast, confirmDialog } from '@/lib/notify';

/* Slack-style details rail: collapsible sections over the open conversation.
   Channel → About · Members · Pinned · Shared files. DM → Profile · Pinned · Shared files.
   Group → Members (add people / leave) · Pinned · Shared files. */

const FILE_COLORS = {
  pdf: '#e0443d', csv: '#1f9d57', xls: '#1f9d57', xlsx: '#1f9d57', doc: '#2f6bff', docx: '#2f6bff',
  ppt: '#d0673f', pptx: '#d0673f', key: '#d0673f', png: '#9a5cb8', jpg: '#9a5cb8', jpeg: '#9a5cb8',
  gif: '#9a5cb8', webp: '#9a5cb8', svg: '#9a5cb8', fig: '#cf3f93', sketch: '#cf3f93', zip: '#c77d12',
  json: '#0e9488', txt: '#6c665e', md: '#6c665e', mp4: '#3f7fd0', mov: '#3f7fd0',
};
const CAT_ORDER = ['Documents', 'Images', 'Video', 'Spreadsheets', 'Design', 'Data', 'Other'];
function catOf(ext) {
  ext = (ext || '').toLowerCase();
  if (/^(pdf|docx?|txt|md|rtf|pages|key|pptx?)$/.test(ext)) return 'Documents';
  if (/^(png|jpe?g|gif|svg|webp|heic)$/.test(ext)) return 'Images';
  if (/^(mp4|mov|webm|m4v)$/.test(ext)) return 'Video';
  if (/^(csv|xlsx?|tsv|numbers)$/.test(ext)) return 'Spreadsheets';
  if (/^(fig|sketch|ai|xd|psd)$/.test(ext)) return 'Design';
  if (/^(json|zip|log|sql|ya?ml)$/.test(ext)) return 'Data';
  return 'Other';
}
function extOf(name) { const m = /\.([a-z0-9]+)$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; }

function FileBadge({ ext, size = 26 }) {
  const c = FILE_COLORS[(ext || '').toLowerCase()] || '#6c665e';
  return <span className="lcr-fbadge" style={{ width: size, height: size, background: c }}>{(ext || '?').toUpperCase().slice(0, 4)}</span>;
}

function Section({ title, count, open, children }) {
  return (
    <details className="lcr-sec" open={open}>
      <summary className="lcr-sec-h">
        <span className="lcr-sec-t">{title}</span>
        <span className="lcr-sec-side">
          {count != null && <span className="lcr-count">{count}</span>}
          <span className="lcr-chev"><Icon name="chevron" size={13} /></span>
        </span>
      </summary>
      <div className="lcr-sec-body">{children}</div>
    </details>
  );
}

function FilesSection({ files, onOpenImage }) {
  const groups = {};
  files.forEach((f) => {
    const ext = extOf(f.filename) || ((f.content_type || '').split('/')[1] || '');
    const c = catOf(ext);
    (groups[c] = groups[c] || []).push({ ...f, _ext: ext });
  });
  if (!files.length) return <div className="lcr-empty">Nothing shared here yet.</div>;
  return (
    <>
      {CAT_ORDER.filter((c) => groups[c]).map((c) => (
        <React.Fragment key={c}>
          <div className="lcr-fcat"><span className="lcr-fcat-t">{c}</span><span className="lcr-fcat-n">{groups[c].length}</span></div>
          {groups[c].map((f) => {
            const url = fileUrl(f.url);
            const isImg = (f.content_type || '').startsWith('image/');
            return (
              <div key={f.id + f.message_id} className="lcr-file" title={f.filename}
                onClick={() => { if (isImg && onOpenImage) onOpenImage(url); else window.open(url, '_blank', 'noopener'); }}>
                <FileBadge ext={f._ext} size={26} />
                <div className="lcr-file-main">
                  <div className="lcr-file-name">{f.filename}</div>
                  <div className="lcr-file-meta">{(f.author_name || '').split(' ')[0] || 'Someone'} · {fmtShort(f.created_at)}</div>
                </div>
                <Icon name="arrowr" size={12} />
              </div>
            );
          })}
        </React.Fragment>
      ))}
    </>
  );
}

function PinsSection({ pins, onJumpTo }) {
  if (!pins.length) return <div className="lcr-empty">Nothing pinned yet — hover a message and pick “Pin”.</div>;
  return (
    <>
      {pins.map((p) => (
        <div key={p.id} className="lcr-pin" onClick={() => onJumpTo && onJumpTo(p.id)} title="Jump to message">
          <span className="lcr-pin-q">“</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="lcr-pin-t">{p.e2ee ? 'Encrypted message' : (p.content || (p.gif ? 'GIF' : p.sticker ? 'Sticker' : 'Attachment'))}</div>
            <div className="lcr-file-meta">{p.author_name} · {fmtShort(p.created_at)}</div>
          </div>
        </div>
      ))}
    </>
  );
}

function AddPeople({ candidates, onAdd, label = 'Add member' }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  if (!candidates.length) return null;
  return (
    <div>
      <button className="lcr-add" onClick={() => { setOpen((o) => !o); setPicked(new Set()); }}>
        <span className="lcr-add-ic"><Icon name="plus" size={14} /></span>{label}
      </button>
      {open && (
        <div className="lcr-addlist">
          {candidates.map((u) => (
            <div key={u.id} className="lcr-mem" style={{ cursor: 'pointer' }} onClick={() => toggle(u.id)}>
              <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={26} />
              <div className="lcr-mem-main"><div className="lcr-mem-name">{u.name}</div></div>
              <span className={`lcr-check ${picked.has(u.id) ? 'lcr-on' : ''}`}>{picked.has(u.id) ? '✓' : ''}</span>
            </div>
          ))}
          <button className="lcr-btn lcr-btn--primary" disabled={!picked.size}
            onClick={() => { onAdd(Array.from(picked)); setOpen(false); }}>
            Add {picked.size || ''}
          </button>
        </div>
      )}
    </div>
  );
}

export default function DetailsRail({
  view, rosterMap, presence, me, isAdmin, roster = [], tick = 0,
  onClose, onJumpTo, onOpenProfile, onOpenImage, onChannelUpdated, onRoomUpdated, onLeaveRoom,
}) {
  const [pins, setPins] = useState([]);
  const [files, setFiles] = useState([]);
  const [topicDraft, setTopicDraft] = useState(null);   // null = not editing
  const [photoDraft, setPhotoDraft] = useState(null);

  const scope = view.kind === 'room' ? 'room' : 'channel';
  const isDM = view.kind === 'room' && view.room && view.room.kind === 'dm';
  const isGroup = view.kind === 'room' && view.room && view.room.kind === 'group';
  const channel = view.channel;

  useEffect(() => {
    let alive = true;
    setTopicDraft(null); setPhotoDraft(null);
    listPins(scope, view.id).then((p) => { if (alive) setPins(p); }).catch(() => { if (alive) setPins([]); });
    listConversationFiles(scope, view.id).then((f) => { if (alive) setFiles(f); }).catch(() => { if (alive) setFiles([]); });
    return () => { alive = false; };
  }, [scope, view.id, tick]);

  const memberIds = view.kind === 'room'
    ? (view.room.member_ids || [])
    : (channel && channel.is_private ? (channel.member_ids || []) : roster.map((r) => r.id));
  const members = memberIds.map((id) => rosterMap[id]).filter(Boolean);
  const createdAt = (view.kind === 'room' ? view.room.created_at : channel && channel.created_at) || '';
  const createdBy = channel ? (rosterMap[channel.created_by] || {}).name : '';

  const saveTopic = async () => {
    try {
      const ch = await updateChannel(channel.id, { topic: topicDraft || '' });
      onChannelUpdated && onChannelUpdated(ch);
      setTopicDraft(null);
      toast('Topic updated', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not update topic', { type: 'error' }); }
  };
  const savePhoto = async () => {
    try {
      const ch = await updateChannel(channel.id, { photo: photoDraft || '' });
      onChannelUpdated && onChannelUpdated(ch);
      setPhotoDraft(null);
      toast('Channel photo updated', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not update photo', { type: 'error' }); }
  };

  const addChannelMembers = async (ids) => {
    try {
      const ch = await updateChannel(channel.id, { member_ids: Array.from(new Set([...(channel.member_ids || []), ...ids])) });
      onChannelUpdated && onChannelUpdated(ch);
      toast('Members added', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not add members', { type: 'error' }); }
  };
  const addGroupMembers = async (ids) => {
    try {
      const room = await updateRoom(view.id, { add_member_ids: ids });
      onRoomUpdated && onRoomUpdated(room);
      toast('People added to the group', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not add people', { type: 'error' }); }
  };

  const MemberRow = (u) => {
    const st = presence[u.id] || 'offline';
    const isOwnerRole = u.role === 'owner';
    const isCreator = channel && channel.created_by === u.id;
    return (
      <div key={u.id} className="lcr-mem" onClick={() => onOpenProfile && onOpenProfile(u.id)} style={{ cursor: 'pointer' }}>
        <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
        <div className="lcr-mem-main">
          <div className="lcr-mem-name">
            {u.name}{u.id === me ? ' (you)' : ''}
            {(isOwnerRole || isCreator) && <span className="lcr-mem-admin">{isOwnerRole ? 'owner' : 'creator'}</span>}
          </div>
          {u.email && <div className="lcr-file-meta">{u.email}</div>}
        </div>
        <span className={`lcr-pres lcr-pres--${st}`} />
      </div>
    );
  };

  // ── DM: profile rail ──
  if (isDM) {
    const peer = roomPeerId(view.room, me);
    const pu = rosterMap[peer] || {};
    const st = presence[peer] || 'offline';
    return (
      <aside className="lcr">
        <div className="lcr-head">
          <div className="lcr-head-t">Profile</div>
          <button className="lcn-icon-btn" title="Close" onClick={onClose}><Icon name="x" size={15} /></button>
        </div>
        <div className="lcr-scroll">
          <div className="lcr-prof">
            <Avatar name={pu.name || view.title} id={peer} avatar={pu.avatar} seed={pu.email || pu.name} size={64} />
            <div className="lcr-prof-name">{pu.name || view.title}</div>
            <div className="lcr-prof-status"><span className={`lcr-pres lcr-pres--${st}`} />{st === 'dnd' ? 'do not disturb' : st}</div>
            <div className="lcr-prof-meta">
              {pu.email && <div className="lcr-about-row"><span className="lcr-faint">Email</span><span>{pu.email}</span></div>}
              {view.room.e2ee && <div className="lcr-about-row"><span className="lcr-faint">Encryption</span><span>End-to-end</span></div>}
              <div className="lcr-about-row"><span className="lcr-faint">Conversation since</span><span>{fmtShort(createdAt) || '—'}</span></div>
            </div>
            <button className="lcr-btn" style={{ width: '100%', marginTop: 12 }} onClick={() => onOpenProfile && onOpenProfile(peer)}>
              View full profile
            </button>
          </div>
          <Section title="PINNED" count={pins.length}><PinsSection pins={pins} onJumpTo={onJumpTo} /></Section>
          <Section title="SHARED FILES" count={files.length}><FilesSection files={files} onOpenImage={onOpenImage} /></Section>
        </div>
      </aside>
    );
  }

  // ── group: members rail ──
  if (isGroup) {
    const candidates = roster.filter((u) => u.id !== me && !memberIds.includes(u.id));
    return (
      <aside className="lcr">
        <div className="lcr-head">
          <div className="lcr-head-title">
            <div className="lcr-head-t">{view.title}</div>
            <div className="lcr-faint" style={{ fontSize: 10 }}>{members.length} people</div>
          </div>
          <button className="lcn-icon-btn" title="Close" onClick={onClose}><Icon name="x" size={15} /></button>
        </div>
        <div className="lcr-scroll">
          <Section title="MEMBERS" count={members.length} open>
            <div className="lcr-rule"><Icon name="members" size={12} /><span>Group chats — <b>anyone</b> in the group can add people.</span></div>
            <AddPeople candidates={candidates} onAdd={addGroupMembers} label="Add people" />
            {members.map(MemberRow)}
            <button className="lcr-btn lcr-btn--danger" style={{ width: '100%', marginTop: 10 }}
              onClick={async () => {
                if (await confirmDialog('Leave this group? You will stop receiving its messages.', { title: 'Leave group', confirmLabel: 'Leave', danger: true })) onLeaveRoom && onLeaveRoom(view.id);
              }}>
              Leave group
            </button>
          </Section>
          <Section title="PINNED" count={pins.length}><PinsSection pins={pins} onJumpTo={onJumpTo} /></Section>
          <Section title="SHARED FILES" count={files.length}><FilesSection files={files} onOpenImage={onOpenImage} /></Section>
        </div>
      </aside>
    );
  }

  // ── channel rail ──
  const candidates = channel && channel.is_private ? roster.filter((u) => u.id !== me && !memberIds.includes(u.id)) : [];
  return (
    <aside className="lcr">
      <div className="lcr-head">
        <div className="lcr-head-title">
          <div className="lcr-head-t">#{view.title}</div>
          <div className="lcr-faint" style={{ fontSize: 10 }}>{members.length} members</div>
        </div>
        <button className="lcn-icon-btn" title="Close" onClick={onClose}><Icon name="x" size={15} /></button>
      </div>
      <div className="lcr-scroll">
        {channel && channel.photo && (
          <div className="lcr-banner"><img src={channel.photo} alt="" loading="lazy" onError={(e) => { e.target.parentNode.style.display = 'none'; }} /></div>
        )}
        <Section title="ABOUT" open>
          {topicDraft == null ? (
            <p className="lcr-about">
              {channel && channel.topic ? channel.topic : <span className="lcr-faint">No topic yet.</span>}
              {isAdmin && (
                <button className="lcr-link-btn" onClick={() => setTopicDraft((channel && channel.topic) || '')}>
                  <Icon name="edit" size={12} /> edit
                </button>
              )}
            </p>
          ) : (
            <div className="lcr-editrow">
              <input className="lcr-input" autoFocus value={topicDraft} placeholder="What is this channel about?"
                onChange={(e) => setTopicDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') saveTopic(); if (e.key === 'Escape') setTopicDraft(null); }} />
              <button className="lcr-btn lcr-btn--primary" onClick={saveTopic}>Save</button>
            </div>
          )}
          <div className="lcr-about-row"><span className="lcr-faint">Created</span><span>{fmtShort(createdAt) || '—'}{createdBy ? ` · ${createdBy.split(' ')[0]}` : ''}</span></div>
          <div className="lcr-about-row"><span className="lcr-faint">Visibility</span><span>{channel && channel.is_private ? 'Private' : 'Public'}</span></div>
          {channel && channel.slowmode > 0 && <div className="lcr-about-row"><span className="lcr-faint">Slowmode</span><span>{channel.slowmode}s</span></div>}
          {isAdmin && (
            photoDraft == null ? (
              <div className="lcr-about-row">
                <span className="lcr-faint">Photo</span>
                <button className="lcr-link-btn" onClick={() => setPhotoDraft((channel && channel.photo) || '')}>
                  {channel && channel.photo ? 'change' : 'add'}
                </button>
              </div>
            ) : (
              <div className="lcr-editrow" style={{ marginTop: 8 }}>
                <input className="lcr-input" autoFocus value={photoDraft} placeholder="Image URL…"
                  onChange={(e) => setPhotoDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') savePhoto(); if (e.key === 'Escape') setPhotoDraft(null); }} />
                <button className="lcr-btn lcr-btn--primary" onClick={savePhoto}>Save</button>
              </div>
            )
          )}
        </Section>
        <Section title="MEMBERS" count={members.length} open>
          <div className="lcr-rule">
            <Icon name="members" size={12} />
            <span>Who can add — <b>channels:</b> admins only · <b>group chats:</b> anyone.</span>
          </div>
          {channel && channel.is_private
            ? (isAdmin && <AddPeople candidates={candidates} onAdd={addChannelMembers} />)
            : <div className="lcr-empty" style={{ padding: '2px 0 8px', textAlign: 'left' }}>Everyone in the workspace is a member.</div>}
          {members.map(MemberRow)}
        </Section>
        <Section title="PINNED" count={pins.length}><PinsSection pins={pins} onJumpTo={onJumpTo} /></Section>
        <Section title="SHARED FILES" count={files.length}><FilesSection files={files} onOpenImage={onOpenImage} /></Section>
      </div>
    </aside>
  );
}
