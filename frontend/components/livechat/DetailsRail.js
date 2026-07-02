'use client';
import React, { useState, useEffect } from 'react';
import { Avatar, fmtShort, roomPeerId } from './util';
import Icon from './icons';
import { listPins, listConversationFiles, fileUrl, updateChannel, updateRoom } from '@/lib/livechatApi';
import { toast, confirmDialog } from '@/lib/notify';
import { FileBadge, IconButton, Button, Badge } from '@/components/atmos-ui';

/* Slack-style details rail: collapsible sections over the open conversation.
   Channel → About · Members · Pinned · Shared files. DM → Profile · Pinned · Shared files.
   Group → Members (add people / leave) · Pinned · Shared files. Re-skinned onto atmos-ui:
   atmos FileBadge (type-colored) / IconButton / Button / Badge; structural lcr-* layout kept. */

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

function Section({ title, count, open, children }) {
  return (
    <details  open={open}>
      <summary >
        <span >{title}</span>
        <span >
          {count != null && <Badge >{count}</Badge>}
          <span ><Icon name="chevron" size={13} /></span>
        </span>
      </summary>
      <div >{children}</div>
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
  if (!files.length) return <div >Nothing shared here yet.</div>;
  return (
    <>
      {CAT_ORDER.filter((c) => groups[c]).map((c) => (
        <React.Fragment key={c}>
          <div ><span >{c}</span><span >{groups[c].length}</span></div>
          {groups[c].map((f) => {
            const url = fileUrl(f.url);
            const isImg = (f.content_type || '').startsWith('image/');
            return (
              <div key={f.id + f.message_id}  title={f.filename}
                onClick={() => { if (isImg && onOpenImage) onOpenImage(url); else window.open(url, '_blank', 'noopener'); }}>
                <FileBadge ext={f._ext} size={26} />
                <div >
                  <div >{f.filename}</div>
                  <div >{(f.author_name || '').split(' ')[0] || 'Someone'} · {fmtShort(f.created_at)}</div>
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
  if (!pins.length) return <div >Nothing pinned yet — hover a message and pick “Pin”.</div>;
  return (
    <>
      {pins.map((p) => (
        <div key={p.id}  onClick={() => onJumpTo && onJumpTo(p.id)} title="Jump to message">
          <span >“</span>
          <div >
            <div >{p.e2ee ? 'Encrypted message' : (p.content || (p.gif ? 'GIF' : p.sticker ? 'Sticker' : 'Attachment'))}</div>
            <div >{p.author_name} · {fmtShort(p.created_at)}</div>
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
      <Button size="sm" icon={<Icon name="plus" size={14} />}  
        onClick={() => { setOpen((o) => !o); setPicked(new Set()); }}>{label}</Button>
      {open && (
        <div >
          {candidates.map((u) => (
            <div key={u.id}   onClick={() => toggle(u.id)}>
              <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={26} />
              <div ><div >{u.name}</div></div>
              <span >{picked.has(u.id) ? <Icon name="check" size={12} /> : ''}</span>
            </div>
          ))}
          <Button variant="accent" pill size="sm" disabled={!picked.size} 
            onClick={() => { onAdd(Array.from(picked)); setOpen(false); }}>
            Add {picked.size || ''}
          </Button>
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
      <div key={u.id}  onClick={() => onOpenProfile && onOpenProfile(u.id)} >
        <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
        <div >
          <div >
            {u.name}{u.id === me ? ' (you)' : ''}
            {(isOwnerRole || isCreator) && <span >{isOwnerRole ? 'owner' : 'creator'}</span>}
          </div>
          {u.email && <div >{u.email}</div>}
        </div>
        <span  />
      </div>
    );
  };

  // ── DM: profile rail ──
  if (isDM) {
    const peer = roomPeerId(view.room, me);
    const pu = rosterMap[peer] || {};
    const st = presence[peer] || 'offline';
    return (
      <aside >
        <div >
          <div >Profile</div>
          <IconButton variant="ghost" size="sm"  title="Close" icon={<Icon name="x" size={15} />} onClick={onClose} />
        </div>
        <div >
          <div >
            <Avatar name={pu.name || view.title} id={peer} avatar={pu.avatar} seed={pu.email || pu.name} size={64} />
            <div >{pu.name || view.title}</div>
            <div ><span  />{st === 'dnd' ? 'do not disturb' : st}</div>
            <div >
              {pu.email && <div ><span >Email</span><span>{pu.email}</span></div>}
              {view.room.e2ee && <div ><span >Encryption</span><span>End-to-end</span></div>}
              <div ><span >Conversation since</span><span>{fmtShort(createdAt) || '—'}</span></div>
            </div>
            <Button pill  onClick={() => onOpenProfile && onOpenProfile(peer)}>
              View full profile
            </Button>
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
      <aside >
        <div >
          <div >
            <div >{view.title}</div>
            <div  >{members.length} people</div>
          </div>
          <IconButton variant="ghost" size="sm"  title="Close" icon={<Icon name="x" size={15} />} onClick={onClose} />
        </div>
        <div >
          <Section title="MEMBERS" count={members.length} open>
            <div ><Icon name="members" size={12} /><span>Group chats — <b>anyone</b> in the group can add people.</span></div>
            <AddPeople candidates={candidates} onAdd={addGroupMembers} label="Add people" />
            {members.map(MemberRow)}
            <Button variant="danger" 
              onClick={async () => {
                if (await confirmDialog('Leave this group? You will stop receiving its messages.', { title: 'Leave group', confirmLabel: 'Leave', danger: true })) onLeaveRoom && onLeaveRoom(view.id);
              }}>
              Leave group
            </Button>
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
    <aside >
      <div >
        <div >
          <div >#{view.title}</div>
          <div  >{members.length} members</div>
        </div>
        <IconButton variant="ghost" size="sm"  title="Close" icon={<Icon name="x" size={15} />} onClick={onClose} />
      </div>
      <div >
        {channel && channel.photo && (
          <div ><></></div>
        )}
        <Section title="ABOUT" open>
          {topicDraft == null ? (
            <p >
              {channel && channel.topic ? channel.topic : <span >No topic yet.</span>}
              {isAdmin && (
                <button  onClick={() => setTopicDraft((channel && channel.topic) || '')}>
                  <Icon name="edit" size={12} /> edit
                </button>
              )}
            </p>
          ) : (
            <div >
              <input  autoFocus value={topicDraft} placeholder="What is this channel about?"
                onChange={(e) => setTopicDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') saveTopic(); if (e.key === 'Escape') setTopicDraft(null); }} />
              <Button variant="accent" size="sm" onClick={saveTopic}>Save</Button>
            </div>
          )}
          <div ><span >Created</span><span>{fmtShort(createdAt) || '—'}{createdBy ? ` · ${createdBy.split(' ')[0]}` : ''}</span></div>
          <div ><span >Visibility</span><span>{channel && channel.is_private ? 'Private' : 'Public'}</span></div>
          {channel && channel.slowmode > 0 && <div ><span >Slowmode</span><span>{channel.slowmode}s</span></div>}
          {isAdmin && (
            photoDraft == null ? (
              <div >
                <span >Photo</span>
                <button  onClick={() => setPhotoDraft((channel && channel.photo) || '')}>
                  {channel && channel.photo ? 'change' : 'add'}
                </button>
              </div>
            ) : (
              <div  >
                <input  autoFocus value={photoDraft} placeholder="Image URL…"
                  onChange={(e) => setPhotoDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') savePhoto(); if (e.key === 'Escape') setPhotoDraft(null); }} />
                <Button variant="accent" size="sm" onClick={savePhoto}>Save</Button>
              </div>
            )
          )}
        </Section>
        <Section title="MEMBERS" count={members.length} open>
          <div >
            <Icon name="members" size={12} />
            <span>Who can add — <b>channels:</b> admins only · <b>group chats:</b> anyone.</span>
          </div>
          {channel && channel.is_private
            ? (isAdmin && <AddPeople candidates={candidates} onAdd={addChannelMembers} />)
            : <div  >Everyone in the workspace is a member.</div>}
          {members.map(MemberRow)}
        </Section>
        <Section title="PINNED" count={pins.length}><PinsSection pins={pins} onJumpTo={onJumpTo} /></Section>
        <Section title="SHARED FILES" count={files.length}><FilesSection files={files} onOpenImage={onOpenImage} /></Section>
      </div>
    </aside>
  );
}
