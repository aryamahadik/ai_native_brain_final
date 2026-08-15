'use client';
/* ComposeView — the "New message" surface (Slack / iMessage pattern).
   Clicking "New message" opens THIS blank view instead of a modal: a "To:" bar at the top where
   people are added as chips (typeahead over the roster). The body is live:
     · no one picked            → a quiet hero inviting you to add people;
     · people picked, NO prior  → a hero naming who the conversation will be with — the DM/group
       conversation exists       is only CREATED the moment the first message is sent;
     · people picked, an        → that conversation's actual messages, shown LIVE (it refreshes
       existing DM/group match    whenever a new message lands anywhere in that room), and the
                                  hero keeps re-resolving as people are added or removed.
   One person = DM · several = group. The backend reuses an existing group with the exact same
   member set, so the same combination of people can never fork into a duplicate room. */
import React, { useState, useEffect, useMemo, useRef } from 'react';
import MessageItem from './MessageItem';
import Composer from './Composer';
import { Avatar, dayKey, fmtDayDivider, groupMessages, roomTitle } from './util';
import api from '@/lib/livechatApi';
import Icon from './icons';
import { toast } from '@/lib/notify';

const uploadWithArgs = (...args) => import('@/lib/livechatApi').then((m) => m.uploadFile(...args));

export default function ComposeView({
  me, roster = [], rosterMap = {}, rooms = [], previews = {},
  channels = [], initiatives = [], onOpenRoom, onRoomReady, onOpenProfile, onOpenImage,
}) {
  const [picked, setPicked] = useState([]);      // ordered user ids in the To: bar
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [messages, setMessages] = useState([]);
  const inputRef = useRef(null);
  const scrollRef = useRef(null);

  useEffect(() => { inputRef.current && inputRef.current.focus(); }, []);

  const ql = q.trim().toLowerCase();
  const sugg = roster
    .filter((u) => u.id && u.id !== me && !picked.includes(u.id)
      && (!ql || (u.name || '').toLowerCase().includes(ql) || (u.email || '').toLowerCase().includes(ql)))
    .slice(0, 8);

  /* the EXISTING conversation for exactly this set of people — a 1:1 DM for one person,
     a group whose member SET matches for several. Recomputed on every chip change, which is
     what makes the hero "keep updating as you add people". */
  const match = useMemo(() => {
    if (!picked.length) return null;
    if (picked.length === 1) {
      return rooms.find((r) => r.kind === 'dm'
        && (r.member_ids || []).includes(picked[0]) && (r.member_ids || []).includes(me)) || null;
    }
    const want = new Set([me, ...picked]);
    return rooms.find((r) => {
      if (r.kind !== 'group') return false;
      const m = r.member_ids || [];
      return m.length === want.size && m.every((id) => want.has(id));
    }) || null;
  }, [picked, rooms, me]);

  /* NOTHING AUTO-NAVIGATES OUT OF COMPOSE. There used to be a 900ms timer here that opened
     `match` as soon as it resolved — and because `add()` clears the query, picking the FIRST
     person satisfied its guard and yanked you into that person's existing DM, unmounting this
     view (and its `picked` list) before you could add a second. Compose now stays open until YOU
     leave it: the "Open →" button on the Continuing strip, or the first message being sent.
     The existing conversation is still surfaced — read-only, live — right below. */

  /* Load (and keep LIVE) the matched conversation. `previews[room:{id}].seq` is bumped by the
     page for EVERY incoming socket message workspace-wide, so keying on it re-fetches the
     preview the moment someone posts in that room — live without a second socket. */
  const matchId = match ? match.id : null;
  const matchSeq = match ? ((previews[`room:${match.id}`] || {}).seq || 0) : 0;
  useEffect(() => {
    let alive = true;
    if (!matchId) { setMessages([]); return undefined; }
    api.listMessages({ scope: 'room', parent_id: matchId, limit: 60 })
      .then((ms) => { if (alive) setMessages(ms); })
      .catch(() => { if (alive) setMessages([]); });
    return () => { alive = false; };
  }, [matchId, matchSeq]);

  // the preview always rests on the LATEST message
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const add = (u) => {
    if (!u) return;
    setPicked((p) => (p.includes(u.id) ? p : [...p, u.id]));
    setQ(''); setHi(0);
    requestAnimationFrame(() => inputRef.current && inputRef.current.focus());
  };
  const remove = (id) => setPicked((p) => p.filter((x) => x !== id));

  const onKeyDown = (e) => {
    if (e.key === 'Backspace' && !q && picked.length) { remove(picked[picked.length - 1]); return; }
    if (!sugg.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => (h + 1) % sugg.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h - 1 + sugg.length) % sugg.length); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); add(sugg[Math.min(hi, sugg.length - 1)]); }
  };

  /* SEND — the moment the conversation becomes real. An existing match is reused as-is; with no
     match the FIRST message is what creates the DM/group (backend group-create also dedupes by
     member set, so a concurrent create can never fork a duplicate). Then the full conversation
     opens in place of this compose surface. */
  const sending = useRef(false);
  // The Composer READS this return value: a truthy result means "sent, drop the draft", and a falsy
  // one means "keep the draft so the text is not lost". Returning nothing therefore reads as a
  // failure on EVERY send and puts the message back in the box after it has already posted — which
  // is what it used to do here, on the first message of a new conversation.
  //
  // ⚠️ `sending.current = false` MUST stay in a `finally`. It used to sit after the try/catch, where
  // a plain `return` inside the try would skip it and leave the guard latched true — every later
  // send silently refused by line 1 of this function.
  const onSend = async (payload) => {
    if (!picked.length || sending.current) return null;
    sending.current = true;
    try {
      let room = match;
      if (!room) {
        if (picked.length === 1) room = await api.openDM(picked[0]);
        else {
          // createGroup answers HTTP 200 with {ok:false, error} on a refusal, so the real reason
          // has to be read off the body — it was being swallowed into the generic message below.
          const res = await api.createGroup(picked);
          if (!res || !res.ok || !res.room) throw new Error((res && res.error) || 'Could not start the group');
          room = res.room;
        }
      }
      if (!room) throw new Error('Could not start the conversation');
      const saved = await api.sendMessage({ ...payload, scope: 'room', parent_id: room.id });
      onRoomReady && onRoomReady(room);
      return saved || true;
    } catch (e) {
      toast(e.message || 'Could not send', { type: 'error' });
      return null;
    } finally {
      sending.current = false;
    }
  };

  const people = picked.map((id) => rosterMap[id]).filter(Boolean);
  const names = people.map((u) => (u.name || '').split(' ')[0]).filter(Boolean);
  const title = names.length ? names.join(', ') : 'New message';
  const noop = () => {};

  // reply previews inside the live conversation preview
  const msgById = {};
  for (const mm of messages) msgById[mm.id] = mm;
  const replyPreview = (m) => {
    if (!m.reply_to) return null;
    const rt = msgById[m.reply_to];
    if (!rt) return { author: '', avatar: '', text: 'Original message', missing: true };
    const ru = rosterMap[rt.author_id] || {};
    const body = rt.deleted ? 'Original message was deleted'
      : rt.e2ee ? 'Encrypted message'
        : ((rt.content || '').replace(/\s+/g, ' ').trim()
          || ((rt.attachments && rt.attachments.length) ? 'Attachment' : 'Message'));
    // the quote clamps to ONE line in the UI and "Show more" expands it (QuotedText), so the full
    // message has to travel with it — a 160-char cut made "more" reveal a truncated quote.
    // Kept in step with ChatArea.js's replyPreview, which feeds the identical <MessageItem>.
    return { author: rt.author_name || ru.name || 'Someone', authorId: rt.author_id, avatar: ru.avatar || rt.author_avatar, text: body.slice(0, 1200) };
  };

  const grouped = groupMessages(messages);
  const rows = [];
  let lastDay = null;
  grouped.forEach((m) => {
    const dk = dayKey(m.created_at);
    if (dk !== lastDay) { rows.push({ type: 'day', key: 'd' + m.id, label: fmtDayDivider(m.created_at) }); lastDay = dk; m._grouped = false; }
    rows.push({ type: 'msg', key: m.id, msg: m });
  });

  /* the conversation header, live. Everything is derived from `picked` + `match`, so it
     re-resolves on every chip add/remove with no extra plumbing — and it is the ONE summary that
     survives the body swapping between the hero and the existing-conversation preview. */
  const kindLabel = match
    ? `Existing ${match.kind === 'group' ? 'group' : 'conversation'}`
    : people.length > 1 ? 'New group' : people.length ? 'New direct message' : 'New message';

  return (
    <div className="lc__main lc-compose">
      {/* ── live header: who this is with, right now ─────────────────────────── */}
      <div className="lc-compose__hdr">
        {people.length > 0 && (
          <span className="avatar-stack lc-compose__hdr-faces">
            {people.slice(0, 5).map((u) => (
              <span key={u.id}><Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={22} /></span>
            ))}
          </span>
        )}
        <span className="lc-compose__hdr-t">{match ? roomTitle(match, rosterMap, me) : title}</span>
        {/* with nobody picked the title already says "New message" — don't echo it in the chip */}
        {people.length > 0 && <span className="lc-compose__hdr-chip">{kindLabel}</span>}
        {people.length > 1 && (
          <span className="lc-compose__hdr-n">{people.length} people</span>
        )}
      </div>

      {/* ── To: bar ─────────────────────────────────────────────────────────── */}
      <div className="lc-compose__head">
        <span className="lc-compose__lbl">To:</span>
        <div className="lc-compose__field">
          {people.map((u) => (
            <span key={u.id} className="lc-compose__chip">
              <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={18} />
              <span className="lc-compose__chip-nm">{u.name}</span>
              <button type="button" className="lc-compose__chip-x" aria-label={`Remove ${u.name}`}
                onClick={() => remove(u.id)}><Icon name="x" size={10} /></button>
            </span>
          ))}
          <input
            ref={inputRef} className="lc-compose__in" value={q}
            placeholder={picked.length ? 'Add more people…' : 'Type a name…'}
            onChange={(e) => { setQ(e.target.value); setHi(0); }}
            onKeyDown={onKeyDown}
            aria-label="Add people to this conversation"
          />
        </div>
        {/* the old "Group" pill lived here; the live header above now states the kind (and the
            count) for every case, so repeating it in the To: bar was noise. */}
        {q.trim() && (
          <div className="lc-compose__sugg">
            {sugg.map((u, i) => (
              <button type="button" key={u.id} className={`lc-compose__sg${i === hi ? ' is-hi' : ''}`}
                onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); add(u); }}>
                <Avatar name={u.name} id={u.id} userId={u.id} avatar={u.avatar} seed={u.email || u.name} size={26} />
                <span className="lc-compose__sg-nm">{u.name}</span>
                {u.email && <span className="lc-compose__sg-em">{u.email}</span>}
              </button>
            ))}
            {!sugg.length && <div className="lc-compose__sg-none">No one matches "{q.trim()}".</div>}
          </div>
        )}
      </div>

      {/* ── body: live existing conversation OR the blank hero ──────────────── */}
      {match ? (
        <>
          <div className="lc-compose__cont">
            <Icon name="message" size={13} />
            <span>Continuing your existing {match.kind === 'group' ? 'group' : 'conversation'}
              {' '}<b>{roomTitle(match, rosterMap, me)}</b></span>
            <button type="button" className="lc-compose__open" onClick={() => onOpenRoom && onOpenRoom(match)}>
              Open <Icon name="arrowr" size={11} />
            </button>
          </div>
          <div className="lc__scroll lc-compose__preview" ref={scrollRef}>
            {rows.map((r) => {
              if (r.type === 'day') return <div className="lc__divider" key={r.key}><span>{r.label}</span></div>;
              const m = r.msg;
              return (
                <MessageItem key={r.key} msg={m} grouped={m._grouped} me={me} rosterMap={rosterMap}
                  isAdmin={false} replyPreview={replyPreview(m)}
                  onReact={noop} onUnreact={noop} onReply={noop} onEdit={noop} onDelete={noop}
                  onPin={noop} onForward={noop} onJumpTo={noop}
                  onOpenImage={onOpenImage} onOpenProfile={onOpenProfile} />
              );
            })}
          </div>
        </>
      ) : (
        <div className="lc-compose__hero">
          {people.length ? (
            <>
              <span className="avatar-stack lc-compose__faces">
                {people.slice(0, 5).map((u) => (
                  <span key={u.id}><Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={40} /></span>
                ))}
              </span>
              <h3 className="lc__intro-t">{title}</h3>
              <p className="lc__intro-p">
                {people.length === 1
                  ? `No conversation with ${people[0].name} yet — your first message starts the DM.`
                  : `No group with these ${people.length} people yet — your first message creates it.`}
              </p>
            </>
          ) : (
            <>
              <span className="lc-compose__glyph"><Icon name="edit" size={22} /></span>
              <h3 className="lc__intro-t">New message</h3>
              <p className="lc__intro-p">Add one person for a direct message, or several to start a group.
                If a conversation with those people already exists it shows up right here.</p>
            </>
          )}
        </div>
      )}

      {/* ── composer ─────────────────────────────────────────────────────────── */}
      <div className="lc__composer-wrap">
        <Composer
          placeholder={picked.length ? `Message ${title}` : 'Add people first…'}
          disabled={!picked.length}
          onSend={onSend}
          replyTo={null}
          onCancelReply={noop}
          roster={roster}
          rosterMap={rosterMap}
          channels={channels}
          initiatives={initiatives}
          convId="compose:new"
          e2ee={false}
          uploadFile={uploadWithArgs}
          slowmode={0}
        />
      </div>
    </div>
  );
}
