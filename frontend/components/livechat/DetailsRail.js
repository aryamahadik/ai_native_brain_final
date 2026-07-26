'use client';
import React, { useState, useEffect } from 'react';
import { Avatar, DocThumb, fmtShort, roomPeerId, presDotClass } from './util';
import Icon from './icons';
import { ChannelImage, isChannelImageId } from '@/lib/channelImages';
import { ChannelImagePicker } from './modals';
import { listPins, listConversationFiles, fileUrl, updateChannel, updateRoom } from '@/lib/livechatApi';
import { toast, confirmDialog } from '@/lib/notify';
import { IconButton, Button, Badge, Switch } from '@/components/atmos-ui';

/* Slack-style details rail: collapsible sections over the open conversation.
   Channel → About · Members · Pinned · Shared files. DM → Profile · Pinned · Shared files.
   Group → Members (add people / leave) · Pinned · Shared files. Re-skinned onto atmos-ui:
   atmos IconButton / Button / Badge; structural lcr-* layout kept. Every shared file leads with
   its REAL content (FileThumb via DocThumb), never a type badge. */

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

/* A collapsible rail section. `open` is the INITIAL state only.
   It used to be passed straight through to <details open={open}> — which in React is a
   CONTROLLED attribute, so every re-render re-asserted it. Collapsing About or Members held
   for a moment and then sprang back open on the next render (a presence tick, a new message,
   a rail resize — constantly), which is why they read as permanently stuck open. Holding the
   state here and syncing from `onToggle` makes the disclosure actually work, and remembers
   the user's choice for as long as the rail is mounted. */
function Section({ title, count, open, children }) {
  const [isOpen, setIsOpen] = useState(!!open);
  return (
    <details className="rail-sec lc-acc" open={isOpen}
      onToggle={(e) => setIsOpen(e.currentTarget.open)}>
      <summary className="rail-sec__h lc-acc__h">
        <span className="eyebrow">{title}</span>
        <span className="row gap2">
          {count != null && <Badge>{count}</Badge>}
          <span className="lc-acc__chev"><Icon name="chevron" size={13} /></span>
        </span>
      </summary>
      <div className="lc-acc__body">{children}</div>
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
  if (!files.length) return <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '6px 0' }}>Nothing shared here yet.</div>;
  return (
    <>
      {CAT_ORDER.filter((c) => groups[c]).map((c) => (
        <React.Fragment key={c}>
          <div className="lc-fcat"><span className="lc-fcat__t">{c}</span><span className="lc-fcat__n">{groups[c].length}</span></div>
          {groups[c].map((f) => {
            const url = fileUrl(f.url);
            const isImg = (f.content_type || '').startsWith('image/');
            return (
              /* EVERY file shows its ACTUAL content: an image shows the image, a document its
                 server-rendered first page (PDF/office), a text file its typeset first lines.
                 The generic mark survives only for a type with nothing renderable (zip/audio). */
              <div key={f.id + f.message_id} className="lc-file" title={f.filename}
                onClick={() => { if (isImg && onOpenImage) onOpenImage(url); else window.open(url, '_blank', 'noopener'); }}>
                {isImg
                  ? <img className="lc-file__thumb" src={url} alt={f.filename} loading="lazy" />
                  : <DocThumb att={f} size={26} radius={7}
                      fallback={<span className="lc-file__glyph" style={{ width: 26, height: 26, borderRadius: 7 }}><Icon name="file" size={14} /></span>} />}
                <div className="lc-file__main">
                  <div className="lc-file__name">{f.filename}</div>
                  <div className="lc-file__meta">{(f.author_name || '').split(' ')[0] || 'Someone'} · {fmtShort(f.created_at)}</div>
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
  if (!pins.length) return <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '6px 0' }}>Nothing pinned yet — hover a message and pick "Pin".</div>;
  return (
    <>
      {pins.map((p) => (
        <div key={p.id} className="lc-pin" onClick={() => onJumpTo && onJumpTo(p.id)} title="Jump to message" style={{ cursor: 'pointer' }}>
          <span className="lc-pin__q">"</span>
          <div style={{ minWidth: 0 }}>
            {/* a sticker has no text body, so show its glyph — it is the whole message */}
            <div className="lc-pin__t">{p.e2ee ? 'Encrypted message'
              : (p.content || (p.gif ? 'GIF'
                : p.sticker ? `${p.sticker.char || ''} Sticker`.trim() : 'Attachment'))}</div>
            <div className="lc-file__meta">{p.author_name} · {fmtShort(p.created_at)}</div>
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
  return (
    // A full-width SOLID ACCENT bar for a secondary action was the single loudest thing on the
    // screen — louder than the send button, the mentions, and the active channel, all of which
    // actually mean something. It is a quiet ghost row now; accent stays for state, not chrome.
    <div className="lc-addppl">
      <button type="button" className="lc-addppl__btn"
        onClick={() => { setOpen((o) => !o); setPicked(new Set()); }}>
        <Icon name="plus" size={14} /><span>{label}</span>
      </button>
      {open && (
        <div className="card card--pad" style={{ marginTop: 6 }}>
          {!candidates.length && <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '4px 0' }}>Everyone in the workspace is already in this channel.</div>}
          {candidates.map((u) => (
            <div key={u.id} className="row gap2" style={{ padding: '6px 0', cursor: 'pointer' }} onClick={() => toggle(u.id)}>
              <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={26} />
              <div className="grow"><div style={{ fontSize: 'var(--t-xs)' }}>{u.name}</div></div>
              <span className="faint">{picked.has(u.id) ? <Icon name="check" size={12} /> : ''}</span>
            </div>
          ))}
          <Button variant="accent" pill size="sm" disabled={!picked.size} style={{ marginTop: 6, width: '100%', justifyContent: 'center' }}
            onClick={() => { onAdd(Array.from(picked)); setOpen(false); }}>
            Add {picked.size || ''}
          </Button>
        </div>
      )}
    </div>
  );
}

/* RESIZE GRIP — the rail was a fixed 300px, which is too narrow for a long file list and too wide
   when you just want the member list out of the way. Drag the left edge to size it.
   Pointer events (not mouse) so it works with a trackpad, pen and touch; capture keeps the drag
   alive when the cursor outruns the 6px handle. Width is clamped and reported UP so the page can
   persist it. Double-click resets to the default. */
const RAIL_MIN = 240;
const RAIL_MAX = 620;
const RAIL_DEFAULT = 300;

function useRailResize(width, onResize) {
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e) => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = width || RAIL_DEFAULT;
    const target = e.currentTarget;
    try { target.setPointerCapture(e.pointerId); } catch { /* not fatal */ }
    setDragging(true);
    // the rail is on the RIGHT, so dragging LEFT (negative dx) makes it WIDER
    const move = (ev) => {
      const next = Math.max(RAIL_MIN, Math.min(RAIL_MAX, startW + (startX - ev.clientX)));
      onResize(next);
    };
    const up = () => {
      setDragging(false);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      try { target.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };
  return { dragging, onPointerDown };
}

function RailGrip({ width, onResize }) {
  const { dragging, onPointerDown } = useRailResize(width, onResize);
  return (
    <span
      className={`lc-rail__grip${dragging ? ' lc-rail__grip--on' : ''}`}
      onPointerDown={onPointerDown}
      onDoubleClick={() => onResize(RAIL_DEFAULT)}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panel"
      title="Drag to resize · double-click to reset"
    />
  );
}

export default function DetailsRail({
  view, rosterMap, presence, me, isAdmin, roster = [], tick = 0, width = RAIL_DEFAULT, onResize = () => {},
  onClose, onJumpTo, onOpenProfile, onOpenImage, onChannelUpdated, onRoomUpdated, onLeaveRoom,
  // set for one beat by LiveChatPage while the rail slides back out to the right edge
  leaving = false,
}) {
  const [pins, setPins] = useState([]);
  const [files, setFiles] = useState([]);
  const [topicDraft, setTopicDraft] = useState(null);   // null = not editing
  const [photoDraft, setPhotoDraft] = useState(null);
  const [visBusy, setVisBusy] = useState(false);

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
  const savePhoto = async (val) => {
    const next = val != null ? val : (photoDraft || '');
    try {
      const ch = await updateChannel(channel.id, { photo: next });
      onChannelUpdated && onChannelUpdated(ch);
      setPhotoDraft(null);
      toast('Channel image updated', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not update image', { type: 'error' }); }
  };

  /* Flip a channel between public and private.
     THE FOOTGUN: `list_channels` shows a private channel only to its `member_ids` (plus
     platform admins). A public channel has no member list — everyone can see it — so turning
     one private with `member_ids` untouched would hand it an EMPTY list and make it vanish for
     every regular member, including whoever is reading it right now. So going private seeds the
     membership with the people who could already see it (the current roster), which preserves
     access and leaves the manager to remove people deliberately. Going public just clears the
     restriction. Confirmed first, because it changes who can read the history. */
  const setVisibility = async (makePrivate) => {
    if (!channel || !!channel.is_private === !!makePrivate) return;
    const ok = await confirmDialog(
      makePrivate
        ? `#${channel.name} becomes invite-only. Everyone currently in the workspace stays a member — you can remove people below.`
        : `#${channel.name} becomes visible to everyone in the workspace, including its history.`,
      { title: makePrivate ? 'Make channel private?' : 'Make channel public?',
        confirmLabel: makePrivate ? 'Make private' : 'Make public' });
    if (!ok) return;
    setVisBusy(true);
    try {
      const patch = makePrivate
        ? { is_private: true,
            member_ids: (channel.member_ids || []).length
              ? channel.member_ids
              : (roster || []).map((r) => r.id) }
        : { is_private: false };
      const ch = await updateChannel(channel.id, patch);
      onChannelUpdated && onChannelUpdated(ch);
      toast(makePrivate ? 'Channel is now private' : 'Channel is now public', { type: 'success' });
    } catch (e) { toast(e.message || 'Could not change visibility', { type: 'error' }); }
    finally { setVisBusy(false); }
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
    const isOwnerRole = u.role === 'owner';
    const isCreator = channel && channel.created_by === u.id;
    return (
      /* Presence lives ON the avatar (the Avatar's live StatusDot) — the old extra bare dot
         floated at the row's far right doubled the same signal and broke the alignment. */
      <div key={u.id} className="lc-mem person-row" onClick={() => onOpenProfile && onOpenProfile(u.id)} style={{ cursor: 'pointer' }}>
        <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
        <div className="lc-mem__main">
          <div className="lc-mem__name">
            <span className="lc-mem__nm">{u.name}{u.id === me ? ' (you)' : ''}</span>
            {(isOwnerRole || isCreator) && <span className="lc-mem__admin">{isOwnerRole ? 'owner' : 'creator'}</span>}
          </div>
          {u.email && <div className="lc-mem__mail">{u.email}</div>}
        </div>
      </div>
    );
  };

  // ── DM: profile rail ──
  if (isDM) {
    const peer = roomPeerId(view.room, me);
    const pu = rosterMap[peer] || {};
    const st = presence[peer] || 'offline';
    return (
      <aside className="split__rail lc-rail" data-leaving={leaving ? '1' : undefined} style={{ width }}>
        <RailGrip width={width} onResize={onResize} />
        <div className="lc-rail__head">
          <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>Profile</div>
          <IconButton variant="ghost" size="sm" title="Close" icon={<Icon name="x" size={15} />} onClick={onClose} />
        </div>
        <div style={{ padding: '10px 14px' }}>
          <div className="rail-sec lc-prof">
            <Avatar name={pu.name || view.title} id={peer} userId={peer} avatar={pu.avatar} seed={pu.email || pu.name} size={56} />
            <div className="lc-prof__name">{pu.name || view.title}</div>
            <div className="status center" style={{ fontSize: 'var(--t-xs)', marginTop: 3 }}><span className={`pres pres--${presDotClass(st)}`} />{st === 'dnd' ? 'do not disturb' : st}</div>
            <div className="lc-prof__meta">
              {pu.email && <div className="lc-about__row"><span className="faint">Email</span><span>{pu.email}</span></div>}
              {view.room.e2ee && <div className="lc-about__row"><span className="faint">Encryption</span><span>End-to-end</span></div>}
              {fmtShort(createdAt) && <div className="lc-about__row"><span className="faint">Conversation since</span><span>{fmtShort(createdAt)}</span></div>}
            </div>
            <Button size="sm" pill style={{ marginTop: 12, width: '100%', justifyContent: 'center' }} onClick={() => onOpenProfile && onOpenProfile(peer)}>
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
      <aside className="split__rail lc-rail" data-leaving={leaving ? '1' : undefined} style={{ width }}>
        <RailGrip width={width} onResize={onResize} />
        <div className="lc-rail__head">
          <div className="lc-rail__title">
            <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>{view.title}</div>
            <div className="faint" style={{ fontSize: 9 }}>{members.length} people</div>
          </div>
          <IconButton variant="ghost" size="sm" title="Close" icon={<Icon name="x" size={15} />} onClick={onClose} />
        </div>
        <div style={{ padding: '10px 14px' }}>
          <Section title="MEMBERS" count={members.length} open>
            <div className="lc-rule"><Icon name="members" size={12} /><span>Group chats — <b className="strong">anyone</b> in the group can add people.</span></div>
            <AddPeople candidates={candidates} onAdd={addGroupMembers} label="Add people" />
            {members.map(MemberRow)}
            <Button variant="danger" style={{ marginTop: 10, width: '100%', justifyContent: 'center' }}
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
  const candidates = channel ? roster.filter((u) => u.id !== me && !memberIds.includes(u.id)) : [];
  // admins AND the channel owner (creator) can manage members + the channel image
  const canManageChannel = !!channel && (isAdmin || channel.created_by === me);
  return (
    <aside className="split__rail lc-rail" data-leaving={leaving ? '1' : undefined} style={{ width }}>
      <RailGrip width={width} onResize={onResize} />
      <div className="lc-rail__head">
        <div className="lc-rail__title">
          <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>#{view.title}</div>
          <div className="faint" style={{ fontSize: 9 }}>{members.length} members</div>
        </div>
        <IconButton variant="ghost" size="sm" title="Close" icon={<Icon name="x" size={15} />} onClick={onClose} />
      </div>
      <div style={{ padding: '10px 14px' }}>
        {channel && channel.photo && (
          <div className="lc-rail__banner">
            {isChannelImageId(channel.photo)
              ? <ChannelImage id={channel.photo} className="lc-rail__banner-img" />
              : <img src={channel.photo} alt="" loading="lazy" />}
          </div>
        )}
        <Section title="ABOUT" open>
          {topicDraft == null ? (
            /* The edit button used to be a child of the <p>, so it flowed INLINE with the topic
               and — the moment the topic wrapped — landed in the middle of the last line instead
               of at a predictable place. It is its own block under the text now. */
            <div className="lc-about">
              <p className="lc-about__text">
                {channel && channel.topic ? channel.topic : <span className="faint">No topic yet.</span>}
              </p>
              {canManageChannel && (
                <button className="lc-about__edit" onClick={() => setTopicDraft((channel && channel.topic) || '')}>
                  <Icon name="edit" size={12} /> Edit topic
                </button>
              )}
            </div>
          ) : (
            <div className="row gap2" style={{ marginBottom: 8 }}>
              <input className="field" style={{ flex: 1 }} autoFocus value={topicDraft} placeholder="What is this channel about?"
                onChange={(e) => setTopicDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') saveTopic(); if (e.key === 'Escape') setTopicDraft(null); }} />
              <Button variant="accent" size="sm" onClick={saveTopic}>Save</Button>
            </div>
          )}
          {/* ONE meta list, ONE row grammar — label left, value/control right, same height and
              hairline for every row. The old stack mixed four different layouts (a bordered
              switch card, two bare rows, a lowercase "add" link), which is exactly what read
              as disorganised. Rows with nothing to show are dropped, never dash-filled. */}
          <div className="lc-meta">
            {fmtShort(createdAt) && (
              <div className="lc-meta__row">
                <span className="lc-meta__k">Created</span>
                <span className="lc-meta__v">{fmtShort(createdAt)}{createdBy ? ` · ${createdBy.split(' ')[0]}` : ''}</span>
              </div>
            )}
            {/* VISIBILITY IS EDITABLE (backend always accepted is_private on update_channel).
                A switch — one control with room for the line that matters: WHO can read it. */}
            {canManageChannel ? (
              <div className="lc-meta__row lc-meta__row--stack">
                <div className="lc-meta__top">
                  <span className="lc-meta__k lc-meta__k--strong">Private channel</span>
                  <Switch checked={!!(channel && channel.is_private)} disabled={visBusy}
                    onChange={(v) => setVisibility(v)} aria-label="Private channel" />
                </div>
                <span className="lc-meta__sub">
                  {channel && channel.is_private
                    ? 'Only invited members can find it or read its history.'
                    : 'Everyone in the workspace can find it and read its history.'}
                </span>
              </div>
            ) : (
              <div className="lc-meta__row">
                <span className="lc-meta__k">Visibility</span>
                <span className="lc-meta__v">{channel && channel.is_private ? 'Private' : 'Public'}</span>
              </div>
            )}
            {channel && channel.slowmode > 0 && (
              <div className="lc-meta__row">
                <span className="lc-meta__k">Slowmode</span>
                <span className="lc-meta__v">{channel.slowmode}s</span>
              </div>
            )}
            {canManageChannel && photoDraft == null && (
              <div className="lc-meta__row">
                <span className="lc-meta__k">Channel image</span>
                <button className="lc-meta__act" onClick={() => setPhotoDraft((channel && channel.photo) || '')}>
                  {channel && channel.photo ? 'Change' : 'Add'}
                </button>
              </div>
            )}
          </div>
          {canManageChannel && photoDraft != null && (
            <div className="lc-chimg-edit">
              <div className="lc-chimg-edit__head">
                <span className="eyebrow">Pick a channel image</span>
                <button className="btn btn--ghost btn--sm" onClick={() => setPhotoDraft(null)}>done</button>
              </div>
              <ChannelImagePicker value={isChannelImageId(photoDraft) ? photoDraft : ''}
                onChange={(id) => { setPhotoDraft(id); savePhoto(id); }} />
            </div>
          )}
        </Section>
        <Section title="MEMBERS" count={members.length} open>
          {/* Add-member button — always available to a channel admin/owner (private OR public) */}
          {canManageChannel
            ? <AddPeople candidates={candidates} onAdd={addChannelMembers} label="Add member" />
            : (!(channel && channel.is_private) && <div className="faint" style={{ fontSize: 'var(--t-xs)', marginBottom: 8 }}>Everyone in the workspace is a member.</div>)}
          {members.map(MemberRow)}
        </Section>
        <Section title="PINNED" count={pins.length}><PinsSection pins={pins} onJumpTo={onJumpTo} /></Section>
        <Section title="SHARED FILES" count={files.length}><FilesSection files={files} onOpenImage={onOpenImage} /></Section>
      </div>
    </aside>
  );
}
