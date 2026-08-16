'use client';
import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import renderMarkdown from './markdown';
import { emojiByName, QUICK_REACTIONS } from './emojiData';
import { stickerById } from './stickers';
import { Avatar, DocThumb, QuotedText, fmtTime, fmtFull, colorFor } from './util';
import Icon from './icons';
import { isAgentId, AgentChip } from './agentBrand';
import AgentTrace from './AgentTrace';
import InitiativeProposalCard from './InitiativeProposalCard';
import ExpressionPicker from './ExpressionPicker';
import { Button } from '@/components/atmos-ui';
import { fileUrl } from '@/lib/livechatApi';
import { safeHref } from '@/lib/safeHref';
import { toast } from '@/lib/notify';

// the edit box's own chrome (2 × 6px padding + 2 × 1px border, .lc-edit__ta) — added to the
// measured message height so the TEXT inside the box occupies the same lines it just did
const EDIT_CHROME = 14;
const EDIT_MIN = 34;

/* emoji-only message? (item: solo emoji render larger, like Discord's jumbo). True when the text
   is nothing but 1–10 pictographic emoji (+ ZWJ sequences / skin tones / whitespace). */
const EMOJI_ONLY_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F\s])+$/u;
function isEmojiOnly(text) {
  const t = (text || '').trim();
  if (!t || t.length > 60) return false;
  if (!EMOJI_ONLY_RE.test(t)) return false;
  // count pictographs AND flag pairs (regional indicators are not Extended_Pictographic)
  const count = (t.match(/\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]{2}/gu) || []).length;
  return count >= 1 && count <= 10;
}

// split plain text into nodes with <mark> around case-insensitive matches of q
function highlightNodes(text, q) {
  const out = [];
  const low = text.toLowerCase(); const ql = q.toLowerCase();
  let pos = 0; let idx;
  while ((idx = low.indexOf(ql, pos)) > -1) {
    if (idx > pos) out.push(text.slice(pos, idx));
    out.push(<mark className="lc__hit" key={idx}>{text.slice(idx, idx + q.length)}</mark>);
    pos = idx + q.length;
  }
  out.push(text.slice(pos));
  return out;
}

/* The avatar shown INSIDE an @mention. Prefers the LIVE roster entry (so a changed avatar is
   reflected in old messages too) and falls back to whatever the mention itself carried. */
const mentionAvatar = (userId, um, k) => (
  // NO `userId` here on purpose: passing it overlays the live 8px StatusDot + ring on a
  // 16px face — at inline-text size the dot buries a quarter of the avatar and reads as
  // broken. A mention is a reference, not a presence surface; the clean face is enough.
  <span className="lc-mention__av" key={k} aria-hidden="true">
    <Avatar name={(um && um.name) || 'Someone'} id={userId}
      avatar={um && um.avatar} seed={(um && (um.email || um.name)) || userId} size={16} />
  </span>
);

export default function MessageItem({
  msg, grouped, me, rosterMap, isAdmin, decrypted, replyPreview, highlight = '',
  onReact, onUnreact, onReply, onEdit, onDelete, onPin, onForward, onJumpTo, onOpenImage, onOpenProfile,
  liveSteps,
}) {
  const [editing, setEditing] = useState(false);
  const [editVal, setEditVal] = useState('');
  const [reactAt, setReactAt] = useState(null);   // {left, width, height, top|bottom} — fixed coords
  const [copied, setCopied] = useState(false);
  const actionsRef = useRef(null);
  const reactTriggerRef = useRef(null);
  const textRef = useRef(null);   // the RENDERED message — measured to seed the edit box
  const editRef = useRef(null);
  const seedH = useRef(0);

  /* Open the EXPANDED emoji picker anchored directly ABOVE the per-message action bar (falls
     back to below when the row is at the very top of the viewport). Rendered in a PORTAL with
     fixed coords so the chat scroll container can never clip it. */
  const openReact = (e) => {
    if (reactAt) { setReactAt(null); return; }
    reactTriggerRef.current = e.currentTarget;
    const bar = actionsRef.current || e.currentTarget;
    const r = bar.getBoundingClientRect();
    const W = Math.min(340, window.innerWidth - 16);
    const H = 330;
    const left = Math.max(8, Math.min(r.right - W, window.innerWidth - W - 8));
    if (r.top < H + 16) {
      setReactAt({ left, width: W, top: r.bottom + 6, bottom: 'auto',
                   height: Math.min(H, Math.max(220, window.innerHeight - r.bottom - 16)) });
    } else {
      setReactAt({ left, width: W, bottom: window.innerHeight - r.top + 6, top: 'auto', height: H });
    }
  };
  const mine = msg.author_id === me;
  // A DELETED message keeps its `mentions` array (the row is tombstoned, not erased), so the
  // "you were mentioned" highlight — an accent wash plus an accent rail down the row — stayed
  // painted around "This message was deleted." There is nothing left to be mentioned in, so the
  // highlight is dropped the moment the message is gone.
  const mentionsMe = !msg.deleted && ((msg.mentions || []).includes(me) || msg.mention_everyone);

  const userMap = rosterMap;
  // LIVE NAME, snapshot as fallback — the same rule the avatar already followed one line below.
  // `author_name` is frozen into the message at send time, so a rename left every earlier message
  // showing the old name. The backend now refreshes it when listing history, but a message arriving
  // over the WEBSOCKET carries the sender's snapshot and never passes through that path, so the
  // roster has to win here too. Falls back to the snapshot for a former member the roster no longer
  // lists, which is better than "Someone".
  const authorName = (rosterMap[msg.author_id] || {}).name || msg.author_name;
  // Trust the message's own `is_agent` first (it is set server-side at write time and survives a
  // roster miss), then fall back to matching the bootstrap-supplied agent id.
  const isAgentMsg = !!msg.is_agent || isAgentId(msg.author_id);
  let body = msg.content;
  if (msg.e2ee) body = (decrypted != null) ? decrypted : null;

  /* The editor opens at the height the RENDERED message occupied — a five-line message must not
     collapse into a one-row field the moment you click Edit. Measured here, while the message is
     still on screen (the edit branch replaces it). */
  const startEdit = () => {
    const el = textRef.current;
    seedH.current = el ? Math.round(el.getBoundingClientRect().height) : 0;
    setEditVal(msg.content || '');
    setEditing(true);
  };
  const saveEdit = () => {
    const v = editVal.trim();
    if (v && v !== msg.content) onEdit(msg.id, v);
    setEditing(false);
  };

  // grow with the content — imperative (not a style prop) so a re-render can't stomp the height
  const growEdit = (el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(EDIT_MIN, el.scrollHeight)}px`;
  };
  useLayoutEffect(() => {
    if (!editing) return;
    const el = editRef.current;
    if (!el) return;
    // Open at the message's own height — but never SHORTER than the text needs in this box
    // (its padding narrows the measure slightly), or the first keystroke would jump the height.
    el.style.height = 'auto';
    el.style.height = `${Math.max(EDIT_MIN, seedH.current ? seedH.current + EDIT_CHROME : 0, el.scrollHeight)}px`;
  }, [editing]);

  /* `navigator.clipboard` is unavailable on a non-secure origin and can be permission-denied,
     so the failure is reported rather than silently doing nothing while the tick flashes. */
  const copyText = async () => {
    const t = body || '';
    if (!t) return;
    try {
      await navigator.clipboard.writeText(t);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch { toast('Could not copy — your browser blocked clipboard access', { type: 'error' }); }
  };

  const reactToggle = (emoji) => {
    const r = (msg.reactions || []).find((x) => x.emoji === emoji);
    if (r && (r.users || []).includes(me)) onUnreact(msg.id, emoji);
    else onReact(msg.id, emoji);
  };

  if (msg.kind === 'system') {
    return <div className="faint mono" style={{ fontSize: 11, textAlign: 'center', padding: '6px 0' }}>{msg.content}</div>;
  }

  return (
    <div className={`lc__msg${grouped ? ' lc__msg--grouped' : ''}${mentionsMe ? ' lc__msg--mention' : ''}${mine ? ' lc__msg--mine' : ''}`} data-i={msg.id}>
      {reactAt && typeof document !== 'undefined' && createPortal(
        <ExpressionPicker mode="emoji" triggerRef={reactTriggerRef}
          anchorStyle={{ position: 'fixed', left: reactAt.left, width: reactAt.width, height: reactAt.height,
                         top: reactAt.top, bottom: reactAt.bottom, right: 'auto', zIndex: 1500 }}
          onPick={({ char }) => { reactToggle(char); setReactAt(null); }} onClose={() => setReactAt(null)} />,
        document.body,
      )}

      {/* gutter: avatar (first) or hover-time (grouped) */}
      {grouped ? (
        <div className="lc__gutter"><span className="lc__gtime">{fmtTime(msg.created_at)}</span></div>
      ) : (
        <div className="lc__gutter person-row" onClick={() => onOpenProfile && onOpenProfile(msg.author_id)} style={{ cursor: 'pointer' }}>
          <Avatar name={authorName} id={msg.author_id} userId={msg.author_id}
            avatar={(rosterMap[msg.author_id] || {}).avatar || msg.author_avatar}
            seed={(rosterMap[msg.author_id] || {}).email || authorName} size={34} />
        </div>
      )}

      <div className="grow" style={{ minWidth: 0 }}>
        {/* The hover toolbar lives INSIDE the content column, so it inherits that column's side
            alignment (flex-end for --mine, flex-start for theirs) and therefore always appears
            over the bubble it belongs to — no matter how short the message or how many are
            grouped together. As a child of the ROW it was anchored to the row's edge instead,
            which is what put it across the screen from short messages. */}
      <div className="lc__actions" ref={actionsRef}>
        {QUICK_REACTIONS.slice(0, 3).map((e) => (
          <button key={e} className="btn btn--icon btn--ghost btn--sm" title={`React ${e}`} onClick={() => reactToggle(e)}>{e}</button>
        ))}
        <button className="btn btn--icon btn--ghost btn--sm" title="Add reaction" onClick={openReact}><Icon name="reactadd" size={18} /></button>
        <button className="btn btn--icon btn--ghost btn--sm" title="Reply" onClick={() => onReply(msg)}><Icon name="reply" size={18} /></button>
        {mine && !msg.e2ee && <button className="btn btn--icon btn--ghost btn--sm" title="Edit" onClick={startEdit}><Icon name="edit" size={17} /></button>}
        <button className="btn btn--icon btn--ghost btn--sm" title={msg.pinned ? 'Unpin' : 'Pin'} onClick={() => onPin(msg.id, !msg.pinned)}><Icon name="pin" size={17} /></button>
        {/* COPY — the one action every chat client has and this toolbar didn't. Copies the
            message TEXT, not the rendered markup, so what lands on the clipboard is what was
            typed. Hidden for an E2EE message this device can't read (there is nothing to copy)
            and for a deleted one. */}
        {!msg.deleted && body != null && (
          <button className="btn btn--icon btn--ghost btn--sm" title={copied ? 'Copied' : 'Copy text'}
            onClick={copyText}><Icon name={copied ? 'check' : 'copy'} size={17} /></button>
        )}
        <button className="btn btn--icon btn--ghost btn--sm" title="Forward" onClick={() => onForward(msg)}><Icon name="forward" size={18} /></button>
        {(mine || isAdmin) && <button className="btn btn--icon btn--ghost btn--sm" title="Delete" onClick={() => onDelete(msg.id)}><Icon name="trash" size={17} /></button>}
      </div>

        {/* reply reference — lives INSIDE the content column so it stacks ABOVE the bubble and
            inherits the row's side alignment (right for --mine via align-items:flex-end, left for
            theirs). As a flex sibling of the gutter it landed inline beside the message. */}
        {msg.reply_to && !grouped && (
          <ReplyRef preview={replyPreview} onJump={() => onJumpTo && onJumpTo(msg.reply_to)} />
        )}
        {!grouped && (
          <div className="lc__mwho">
            <span className="lc__mname person-row" style={{ color: isAgentMsg ? 'var(--ink)' : colorFor(msg.author_id || msg.author_name), cursor: 'pointer' }}
              onClick={() => onOpenProfile && onOpenProfile(msg.author_id)}>{authorName || 'Someone'}</span>
            {/* Authorship must never be ambiguous — every platform's own agent guidance requires that
                a reader can tell at a glance they are not talking to a person. */}
            {isAgentMsg && <AgentChip />}
            <span className="lc__mtime" title={fmtFull(msg.created_at)}>{fmtTime(msg.created_at)}</span>
            {msg.e2ee && <span className="faint" title="End-to-end encrypted"><Icon name="lock" size={12} /></span>}
          </div>
        )}
        {/* The agent's live tool trace. Rendered from the MESSAGE ROW (agent_steps), not from the
            websocket frame, so a reload or a second device shows the true state — `_publish` is
            fire-and-forget and a frame is never a delivery guarantee. */}
        {isAgentMsg && <AgentTrace status={msg.agent_status} steps={liveSteps || msg.agent_steps} /> }

        {editing ? (
          <div className="lc-edit">
            <textarea className="lc-edit__ta" ref={editRef}
              autoFocus value={editVal}
              onChange={(e) => { setEditVal(e.target.value); growEdit(e.target); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
                if (e.key === 'Escape') setEditing(false);
              }} />
            {/* The shortcuts still work — these are the visible way to do the same thing (a
                keyboard-only affordance is invisible on a touch device). */}
            <div className="lc-edit__acts">
              <span className="lc-edit__hint">enter to save · esc to cancel</span>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
              <Button size="sm" variant="accent" onClick={saveEdit}>Save</Button>
            </div>
          </div>
        ) : msg.deleted ? (
          <div className="faint" style={{ fontSize: 'var(--t-sm)', fontStyle: 'italic' }}>This message was deleted.</div>
        ) : (
          <>
            {(msg.kind === 'text' || msg.content) && body != null && (
              <div className={`lc__mtext${isEmojiOnly(body) ? ' lc__mtext--jumbo' : ''}`} ref={textRef}>
                {highlight ? highlightNodes(body, highlight)
                  : renderMarkdown(body, { userMap, emojiByName, renderAvatar: mentionAvatar,
                                           onMentionClick: onOpenProfile })}
                {msg.edited && <span className="faint mono" style={{ fontSize: 9, marginLeft: 5 }} title={fmtFull(msg.updated_at)}>(edited)</span>}
              </div>
            )}
            {msg.e2ee && body == null && (
              <div className="faint" style={{ fontSize: 'var(--t-sm)' }}>🔒 Encrypted message — your device can't read it.</div>
            )}

            {/* An agent proposal (initiative capture). Rendered from the MESSAGE ROW, so its
                actionable/committed state is the server's, not this component's — a second tab or a
                reload shows the same thing. */}
            {msg.card && <InitiativeProposalCard card={msg.card} messageId={msg.id} />}

            {/* gif */}
            {msg.gif && msg.gif.url && (
              <div style={{ marginTop: 6 }}>
                <img src={msg.gif.url} alt="" style={{ maxWidth: 280, borderRadius: 'var(--r-sm)', display: 'block' }} />
              </div>
            )}

            {/* sticker */}
            {msg.sticker && (msg.sticker.url || msg.sticker.char || msg.sticker.id) && (
              <div style={{ marginTop: 6 }}>
                {msg.sticker.url
                  ? <img src={msg.sticker.url} alt="" style={{ width: 96, height: 96 }} />
                  : <span style={{ fontSize: 64, lineHeight: 1 }}>{msg.sticker.char || stickerChar(msg.sticker.id)}</span>}
              </div>
            )}
            {/* LEGACY rows only: stickers sent before the server had a sticker-shaped normalizer
                were stored with `sticker: null` and an empty body, so they rendered as a blank
                bubble. The id was never persisted either, so nothing can be recovered — say what
                the message was instead of showing an empty row. */}
            {msg.kind === 'sticker' && !msg.sticker && (
              <div className="faint" style={{ fontSize: 'var(--t-sm)', fontStyle: 'italic' }}>Sticker unavailable</div>
            )}

            {/* attachments */}
            {(msg.attachments || []).length > 0 && (
              <div className="col gap2" style={{ marginTop: 6 }}>
                {msg.attachments.map((a) => <Attachment key={a.id} att={a} onOpenImage={onOpenImage} />)}
              </div>
            )}

            {/* tagged initiatives — COLLAPSED by default under the message: one quiet
                "N signals" disclosure; expanding lists each initiative as an icon bullet. */}
            {(msg.tagged_initiatives || []).length > 0 && (
              <SignalTags tags={msg.tagged_initiatives} />
            )}

            {/* link embeds */}
            {(msg.embeds || []).map((em, i) => <Embed key={i} embed={em} />)}

            {/* reactions */}
            {(msg.reactions || []).length > 0 && (
              <div className="reacts">
                {msg.reactions.map((r) => {
                  const meReacted = (r.users || []).includes(me);
                  const who = (r.users || []).map((u) => (rosterMap[u] || {}).name || 'Someone').join(', ');
                  return (
                    <button key={r.emoji} className={`react${meReacted ? ' react--me' : ''}`} title={who}
                      onClick={() => reactToggle(r.emoji)}>
                      <span>{r.emoji}</span>
                      <b>{r.count}</b>
                    </button>
                  );
                })}
                <button className="react react--add" title="Add reaction" onClick={openReact}><Icon name="reactadd" size={16} /></button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function stickerChar(id) {
  return (stickerById(id) || {}).char || '🏷️';
}

/* Signals attached to a message — collapsed to a single "N signals" line by default; expanding
   shows each attached initiative as an icon bullet (code + name). */
function SignalTags({ tags }) {
  const [open, setOpen] = useState(false);
  const list = (tags || []).map((t, i) => {
    const obj = (t && typeof t === 'object') ? t : { id: t };
    return { key: obj.id || i, name: obj.name || 'Initiative', code: obj.human_id || '' };
  });
  if (!list.length) return null;
  return (
    <div className="lc-sigfold" style={{ marginTop: 5 }}>
      <button type="button" className={`lc-sigfold__btn${open ? ' is-open' : ''}`}
        aria-expanded={open} onClick={() => setOpen((o) => !o)}
        title={open ? 'Hide attached signals' : 'Show attached signals'}>
        {/* `target` — see Composer.js: `ai` is not in this icon set, so this rendered nothing and
            the row read as a bare "N signals" with a missing leading glyph. */}
        <Icon name="target" size={12} />
        <span>{list.length} signal{list.length === 1 ? '' : 's'}</span>
        <Icon name="chevron" size={11} />
      </button>
      {open && (
        <ul className="lc-sigfold__list">
          {list.map((t) => (
            <li key={t.key} className="lc-sigfold__it" title={`${t.code ? t.code + ' · ' : ''}${t.name}`}>
              <span className="lc-sigfold__ic" aria-hidden="true"><Icon name="target" size={11} /></span>
              {t.code && <span className="lc-sigfold__code">{t.code}</span>}
              <span className="lc-sigfold__name">{t.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReplyRef({ preview, onJump }) {
  const p = preview || {};
  return (
    <div className="row gap1 lc__rr" style={{ marginBottom: 3, maxWidth: 'min(560px, 76%)', fontSize: 'var(--t-xs)', color: 'var(--text-3)', cursor: 'pointer' }}
      onClick={onJump} title="Jump to the replied message" role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onJump && onJump(); } }}>
      <Icon name="reply" size={13} style={{ transform: 'scaleX(-1)', flex: 'none' }} />
      {p.author ? (
        <span style={{ flex: 'none', lineHeight: 0 }}><Avatar name={p.author} id={p.authorId} avatar={p.avatar} seed={p.author} size={16} /></span>
      ) : null}
      {p.author ? <span className="strong" style={{ fontSize: 'var(--t-xs)', flex: 'none' }}>{p.author}</span> : null}
      <QuotedText text={p.text || (p.missing ? 'Original message' : 'Replying to a message')} />
    </div>
  );
}

function Attachment({ att, onOpenImage }) {
  // href/src safety: only the internal file route or a plain http(s) URL — anything else
  // (javascript:, data:, vbscript:) is a stored-XSS sink and renders unlinked
  let url = fileUrl(att.url || '');
  if (url && !/^https?:\/\//i.test(url) && !url.startsWith('/')) url = '';
  const isImg = (att.content_type || '').startsWith('image/');
  const isVid = (att.content_type || '').startsWith('video/');
  const [revealed, setRevealed] = useState(!att.is_spoiler);
  if (!url) {
    return (
      <span className="lc-file" style={{ maxWidth: 280 }}>
        <span><Icon name="file" size={22} /></span>
        <span className="lc-file__name">{att.filename || 'file'}</span>
      </span>
    );
  }
  if (isImg) {
    return (
      <div style={{ position: 'relative', display: 'inline-block' }}>
        <img src={url} alt={att.filename || ''} onClick={() => revealed && onOpenImage && onOpenImage(url)}
          style={{ maxWidth: 320, maxHeight: 260, borderRadius: 'var(--r-sm)', cursor: revealed ? 'pointer' : 'default', filter: revealed ? 'none' : 'blur(24px)', display: 'block' }} />
        {!revealed && (
          <button className="btn btn--sm" style={{ position: 'absolute', inset: 0, margin: 'auto', width: 120, height: 32 }}
            onClick={() => setRevealed(true)}>Show spoiler</button>
        )}
      </div>
    );
  }
  if (isVid) {
    return <video style={{ maxWidth: 320, borderRadius: 'var(--r-sm)' }} src={url} controls />;
  }
  // document — lead with the file's REAL first page (server-rendered thumbnail), like Storage;
  // falls back to the generic file glyph only when no preview exists for the type.
  return (
    <a className="lc-file lc-file--doc" style={{ maxWidth: 300 }} href={url} target="_blank" rel="noopener noreferrer" download>
      <DocThumb att={att} size={40} radius={8}
        fallback={<span className="lc-file__glyph"><Icon name="file" size={22} /></span>} />
      <div className="lc-file__main">
        <div className="lc-file__name">{att.filename}</div>
        <div className="lc-file__meta">{prettySize(att.size)}</div>
      </div>
      <Icon name="download" size={18} />
    </a>
  );
}

function Embed({ embed }) {
  if (!embed) return null;
  // embed.url/image are derived from another user's posted/unfurled content and shown to every
  // member — gate the href scheme (safeHref → http(s)/relative only) so a javascript:/data: value
  // can't render as a clickable cross-user XSS sink; restrict the image to http(s)/data:image.
  const href = safeHref(embed.url);
  const img = (typeof embed.image === 'string' && /^(https?:|data:image\/)/i.test(embed.image.trim())) ? embed.image : '';
  return (
    <div className="card card--pad" style={{ maxWidth: 380, marginTop: 6, borderLeft: '3px solid var(--accent-line)' }}>
      {embed.site && <a style={{ color: 'var(--text-3)', fontSize: 9, fontFamily: 'var(--mono)', textTransform: 'uppercase', letterSpacing: '.06em' }} href={href} target="_blank" rel="noopener noreferrer">{embed.site}</a>}
      {embed.title && <a style={{ display: 'block', color: 'var(--accent)', fontSize: 'var(--t-sm)', fontWeight: 500, marginTop: 2 }} href={href} target="_blank" rel="noopener noreferrer">{embed.title}</a>}
      {embed.description && <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 3 }}>{embed.description}</div>}
      {img && <img src={img} alt="" style={{ marginTop: 6, maxWidth: '100%', borderRadius: 'var(--r-sm)' }} />}
    </div>
  );
}

function prettySize(n) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
