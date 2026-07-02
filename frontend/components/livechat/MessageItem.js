'use client';
import React, { useState, useRef, useEffect } from 'react';
import renderMarkdown from './markdown';
import { emojiByName, QUICK_REACTIONS } from './emojiData';
import { stickerById } from './stickers';
import { Avatar, fmtTime, fmtFull, colorFor } from './util';
import Icon from './icons';
import ExpressionPicker from './ExpressionPicker';
import { fileUrl } from '@/lib/livechatApi';

// split plain text into nodes with <mark> around case-insensitive matches of q
function highlightNodes(text, q) {
  const out = [];
  const low = text.toLowerCase(); const ql = q.toLowerCase();
  let pos = 0; let idx;
  while ((idx = low.indexOf(ql, pos)) > -1) {
    if (idx > pos) out.push(text.slice(pos, idx));
    out.push(<mark className="lca-hit" key={idx}>{text.slice(idx, idx + q.length)}</mark>);
    pos = idx + q.length;
  }
  out.push(text.slice(pos));
  return out;
}

export default function MessageItem({
  msg, grouped, me, rosterMap, isAdmin, decrypted, replyPreview, highlight = '',
  onReact, onUnreact, onReply, onEdit, onDelete, onPin, onForward, onJumpTo, onOpenImage, onOpenProfile,
}) {
  const [editing, setEditing] = useState(false);
  const [editVal, setEditVal] = useState('');
  const [showReact, setShowReact] = useState(false);
  const mine = msg.author_id === me;
  const mentionsMe = (msg.mentions || []).includes(me) || msg.mention_everyone;

  const userMap = rosterMap;
  let body = msg.content;
  if (msg.e2ee) body = (decrypted != null) ? decrypted : null;

  const startEdit = () => { setEditVal(msg.content || ''); setEditing(true); };
  const saveEdit = () => {
    const v = editVal.trim();
    if (v && v !== msg.content) onEdit(msg.id, v);
    setEditing(false);
  };

  const reactToggle = (emoji) => {
    const r = (msg.reactions || []).find((x) => x.emoji === emoji);
    if (r && (r.users || []).includes(me)) onUnreact(msg.id, emoji);
    else onReact(msg.id, emoji);
  };

  if (msg.kind === 'system') {
    return <div className="lc-divider" style={{ color: 'var(--lc-muted)' }}>{msg.content}</div>;
  }

  return (
    <div className={`lc-msg ${grouped ? '' : 'lc-msg--first'} ${mentionsMe ? 'lc-msg--mention' : ''}`}>
      {/* reply reference */}
      {msg.reply_to && !grouped && (
        <ReplyRef preview={replyPreview} onJump={() => onJumpTo && onJumpTo(msg.reply_to)} />
      )}

      {/* hover toolbar */}
      <div className="lc-msg-tools">
        {QUICK_REACTIONS.slice(0, 3).map((e) => (
          <button key={e} className="lc-tool-btn lc-tool-emoji" title={`React ${e}`} onClick={() => reactToggle(e)}>{e}</button>
        ))}
        <button className="lc-tool-btn" title="Add reaction" onClick={() => setShowReact((s) => !s)}><Icon name="reactadd" size={18} /></button>
        <button className="lc-tool-btn" title="Reply" onClick={() => onReply(msg)}><Icon name="reply" size={18} /></button>
        {mine && !msg.e2ee && <button className="lc-tool-btn" title="Edit" onClick={startEdit}><Icon name="edit" size={17} /></button>}
        <button className="lc-tool-btn" title={msg.pinned ? 'Unpin' : 'Pin'} onClick={() => onPin(msg.id, !msg.pinned)}><Icon name="pin" size={17} /></button>
        <button className="lc-tool-btn" title="Forward" onClick={() => onForward(msg)}><Icon name="forward" size={18} /></button>
        {(mine || isAdmin) && <button className="lc-tool-btn lc-danger" title="Delete" onClick={() => onDelete(msg.id)}><Icon name="trash" size={17} /></button>}
      </div>

      {showReact && (
        <ExpressionPicker mode="emoji" anchorStyle={{ bottom: 'calc(100% + 4px)', top: 'auto', right: 16, height: 360, width: 360 }}
          onPick={({ char }) => { reactToggle(char); setShowReact(false); }} onClose={() => setShowReact(false)} />
      )}

      {/* gutter: avatar (first) or hover-time (grouped) */}
      {grouped ? (
        <div className="lc-msg-gutter"><span className="lc-msg-gutter-time">{fmtTime(msg.created_at)}</span></div>
      ) : (
        <div className="lc-msg-avatar" onClick={() => onOpenProfile && onOpenProfile(msg.author_id)} style={{ cursor: 'pointer' }}>
          <Avatar name={msg.author_name} id={msg.author_id}
            avatar={(rosterMap[msg.author_id] || {}).avatar || msg.author_avatar}
            seed={(rosterMap[msg.author_id] || {}).email || msg.author_name} size={40} />
        </div>
      )}

      <div className="lc-msg-main">
        {!grouped && (
          <div className="lc-msg-head">
            <span className="lc-msg-author" style={{ '--lc-author': colorFor(msg.author_name || msg.author_id) }}
              onClick={() => onOpenProfile && onOpenProfile(msg.author_id)}>{msg.author_name || 'Someone'}</span>
            <span className="lc-msg-time" title={fmtFull(msg.created_at)}>{fmtTime(msg.created_at)}</span>
            {msg.e2ee && <span className="lc-e2ee-badge" title="End-to-end encrypted"><Icon name="lock" size={12} /></span>}
          </div>
        )}

        {editing ? (
          <div>
            <textarea className="lc-input" autoFocus value={editVal} onChange={(e) => setEditVal(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
                if (e.key === 'Escape') setEditing(false);
              }} />
            <div style={{ fontSize: 12, color: 'var(--lc-muted)', marginTop: 4 }}>
              escape to <a className="lc-link" onClick={() => setEditing(false)}>cancel</a> · enter to <a className="lc-link" onClick={saveEdit}>save</a>
            </div>
          </div>
        ) : msg.deleted ? (
          <div className="lc-msg-body lc-msg-deleted">This message was deleted.</div>
        ) : (
          <>
            {(msg.kind === 'text' || msg.content) && body != null && (
              <div className="lc-msg-body">
                {highlight ? highlightNodes(body, highlight) : renderMarkdown(body, { userMap, emojiByName })}
                {msg.edited && <span className="lc-msg-edited" title={fmtFull(msg.updated_at)}>(edited)</span>}
              </div>
            )}
            {msg.e2ee && body == null && (
              <div className="lc-msg-body lc-msg-deleted">🔒 Encrypted message — your device can’t read it.</div>
            )}

            {/* gif */}
            {msg.gif && msg.gif.url && (
              <img className="lc-gif" src={msg.gif.url} alt={msg.gif.name || 'gif'}
                onClick={() => onOpenImage && onOpenImage(msg.gif.url)} />
            )}

            {/* sticker */}
            {msg.sticker && (msg.sticker.url || msg.sticker.char || msg.sticker.id) && (
              <div className="lc-sticker">
                {msg.sticker.url ? <img src={msg.sticker.url} alt={msg.sticker.name} style={{ width: 160, height: 160, objectFit: 'contain' }} />
                  : <span className="lc-sticker-emoji">{msg.sticker.char || stickerChar(msg.sticker.id)}</span>}
              </div>
            )}

            {/* attachments */}
            {(msg.attachments || []).length > 0 && (
              <div className="lc-att-grid">
                {msg.attachments.map((a) => <Attachment key={a.id} att={a} onOpenImage={onOpenImage} />)}
              </div>
            )}

            {/* tagged initiatives — this message was attached to these initiatives as AI-organized signals */}
            {(msg.tagged_initiatives || []).length > 0 && (
              <div className="lc-msg-tags">
                {msg.tagged_initiatives.map((t, i) => {
                  const name = (t && typeof t === 'object') ? (t.name || 'Initiative') : 'Initiative';
                  return (
                    <span className="lc-msg-tag" key={(t && typeof t === 'object' ? t.id : t) || i} title={`Captured as a signal · ${name}`}>
                      <span className="lc-msg-tag-ic" aria-hidden="true"><Icon name="target" size={11} /></span>
                      <span className="lc-msg-tag-name">{name}</span>
                    </span>
                  );
                })}
              </div>
            )}

            {/* link embeds */}
            {(msg.embeds || []).map((em, i) => <Embed key={i} embed={em} />)}

            {/* reactions */}
            {(msg.reactions || []).length > 0 && (
              <div className="lc-reacts">
                {msg.reactions.map((r) => {
                  const meReacted = (r.users || []).includes(me);
                  const who = (r.users || []).map((u) => (rosterMap[u] || {}).name || 'Someone').join(', ');
                  return (
                    <button key={r.emoji} className={`lc-react ${meReacted ? 'lc-react--me' : ''}`} title={who}
                      onClick={() => reactToggle(r.emoji)}>
                      <span className="lc-react-emoji">{r.emoji}</span>
                      <span className="lc-react-count">{r.count}</span>
                    </button>
                  );
                })}
                <button className="lc-react lc-react-add" title="Add reaction" onClick={() => setShowReact((s) => !s)}><Icon name="reactadd" size={16} /></button>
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

function ReplyRef({ preview, onJump }) {
  const p = preview || {};
  return (
    <div className="lc-reply-ref" onClick={onJump} title="Jump to the replied message" role="button" tabIndex={0}
         onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onJump && onJump(); } }}>
      <span className="lc-reply-spine" aria-hidden="true" />
      <Icon name="reply" size={13} className="lc-reply-ic" />
      {p.author ? (
        <span className="lc-reply-av"><Avatar name={p.author} id={p.authorId} avatar={p.avatar} seed={p.author} size={16} /></span>
      ) : null}
      {p.author ? <span className="lc-reply-author">{p.author}</span> : null}
      <span className="lc-reply-text">{p.text || (p.missing ? 'Original message' : 'Replying to a message')}</span>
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
      <span className="lc-att-file" style={{ cursor: 'default' }}>
        <span className="lc-att-file-icon"><Icon name="file" size={22} /></span>
        <span className="lc-att-file-name" style={{ color: 'var(--lc-muted)' }}>{att.filename || 'file'}</span>
      </span>
    );
  }
  if (isImg) {
    return (
      <img className="lc-att-img" src={url} alt={att.filename}
        style={att.is_spoiler && !revealed ? { filter: 'blur(28px)', cursor: 'pointer' } : undefined}
        onClick={() => { if (att.is_spoiler && !revealed) setRevealed(true); else onOpenImage && onOpenImage(url); }} />
    );
  }
  if (isVid) {
    return <video className="lc-att-img" src={url} controls />;
  }
  return (
    <a className="lc-att-file" href={url} target="_blank" rel="noopener noreferrer" download>
      <span className="lc-att-file-icon"><Icon name="file" size={22} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="lc-att-file-name">{att.filename}</div>
        <div className="lc-att-file-size">{prettySize(att.size)}</div>
      </div>
      <Icon name="download" size={18} style={{ color: 'var(--lc-muted)' }} />
    </a>
  );
}

function Embed({ embed }) {
  if (!embed) return null;
  return (
    <div className="lc-embed">
      {embed.site && <a className="lc-embed-site" href={embed.url} target="_blank" rel="noopener noreferrer">{embed.site}</a>}
      {embed.title && <a className="lc-embed-title" href={embed.url} target="_blank" rel="noopener noreferrer">{embed.title}</a>}
      {embed.description && <div className="lc-embed-desc">{embed.description}</div>}
      {embed.image && <img className="lc-embed-img" src={embed.image} alt="" />}
    </div>
  );
}

function prettySize(n) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
