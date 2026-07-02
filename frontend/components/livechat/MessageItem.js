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
    out.push(<mark  key={idx}>{text.slice(idx, idx + q.length)}</mark>);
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
    return <div  >{msg.content}</div>;
  }

  return (
    <div >
      {/* reply reference */}
      {msg.reply_to && !grouped && (
        <ReplyRef preview={replyPreview} onJump={() => onJumpTo && onJumpTo(msg.reply_to)} />
      )}

      {/* hover toolbar */}
      <div >
        {QUICK_REACTIONS.slice(0, 3).map((e) => (
          <button key={e}  title={`React ${e}`} onClick={() => reactToggle(e)}>{e}</button>
        ))}
        <button  title="Add reaction" onClick={() => setShowReact((s) => !s)}><Icon name="reactadd" size={18} /></button>
        <button  title="Reply" onClick={() => onReply(msg)}><Icon name="reply" size={18} /></button>
        {mine && !msg.e2ee && <button  title="Edit" onClick={startEdit}><Icon name="edit" size={17} /></button>}
        <button  title={msg.pinned ? 'Unpin' : 'Pin'} onClick={() => onPin(msg.id, !msg.pinned)}><Icon name="pin" size={17} /></button>
        <button  title="Forward" onClick={() => onForward(msg)}><Icon name="forward" size={18} /></button>
        {(mine || isAdmin) && <button  title="Delete" onClick={() => onDelete(msg.id)}><Icon name="trash" size={17} /></button>}
      </div>

      {showReact && (
        <ExpressionPicker mode="emoji" anchorStyle={{ bottom: 'calc(100% + 4px)', top: 'auto', right: 16, height: 360, width: 360 }}
          onPick={({ char }) => { reactToggle(char); setShowReact(false); }} onClose={() => setShowReact(false)} />
      )}

      {/* gutter: avatar (first) or hover-time (grouped) */}
      {grouped ? (
        <div ><span >{fmtTime(msg.created_at)}</span></div>
      ) : (
        <div  onClick={() => onOpenProfile && onOpenProfile(msg.author_id)} >
          <Avatar name={msg.author_name} id={msg.author_id}
            avatar={(rosterMap[msg.author_id] || {}).avatar || msg.author_avatar}
            seed={(rosterMap[msg.author_id] || {}).email || msg.author_name} size={40} />
        </div>
      )}

      <div >
        {!grouped && (
          <div >
            <span  
              onClick={() => onOpenProfile && onOpenProfile(msg.author_id)}>{msg.author_name || 'Someone'}</span>
            <span  title={fmtFull(msg.created_at)}>{fmtTime(msg.created_at)}</span>
            {msg.e2ee && <span  title="End-to-end encrypted"><Icon name="lock" size={12} /></span>}
          </div>
        )}

        {editing ? (
          <div>
            <textarea  autoFocus value={editVal} onChange={(e) => setEditVal(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
                if (e.key === 'Escape') setEditing(false);
              }} />
            <div >
              escape to <a  onClick={() => setEditing(false)}>cancel</a> · enter to <a  onClick={saveEdit}>save</a>
            </div>
          </div>
        ) : msg.deleted ? (
          <div >This message was deleted.</div>
        ) : (
          <>
            {(msg.kind === 'text' || msg.content) && body != null && (
              <div >
                {highlight ? highlightNodes(body, highlight) : renderMarkdown(body, { userMap, emojiByName })}
                {msg.edited && <span  title={fmtFull(msg.updated_at)}>(edited)</span>}
              </div>
            )}
            {msg.e2ee && body == null && (
              <div >🔒 Encrypted message — your device can’t read it.</div>
            )}

            {/* gif */}
            {msg.gif && msg.gif.url && (
              <></>
            )}

            {/* sticker */}
            {msg.sticker && (msg.sticker.url || msg.sticker.char || msg.sticker.id) && (
              <div >
                {msg.sticker.url ? <></>
                  : <span >{msg.sticker.char || stickerChar(msg.sticker.id)}</span>}
              </div>
            )}

            {/* attachments */}
            {(msg.attachments || []).length > 0 && (
              <div >
                {msg.attachments.map((a) => <Attachment key={a.id} att={a} onOpenImage={onOpenImage} />)}
              </div>
            )}

            {/* tagged initiatives — this message was attached to these initiatives as AI-organized signals */}
            {(msg.tagged_initiatives || []).length > 0 && (
              <div >
                {msg.tagged_initiatives.map((t, i) => {
                  const name = (t && typeof t === 'object') ? (t.name || 'Initiative') : 'Initiative';
                  return (
                    <span  key={(t && typeof t === 'object' ? t.id : t) || i} title={`Captured as a signal · ${name}`}>
                      <span  aria-hidden="true"><Icon name="target" size={11} /></span>
                      <span >{name}</span>
                    </span>
                  );
                })}
              </div>
            )}

            {/* link embeds */}
            {(msg.embeds || []).map((em, i) => <Embed key={i} embed={em} />)}

            {/* reactions */}
            {(msg.reactions || []).length > 0 && (
              <div >
                {msg.reactions.map((r) => {
                  const meReacted = (r.users || []).includes(me);
                  const who = (r.users || []).map((u) => (rosterMap[u] || {}).name || 'Someone').join(', ');
                  return (
                    <button key={r.emoji}  title={who}
                      onClick={() => reactToggle(r.emoji)}>
                      <span >{r.emoji}</span>
                      <span >{r.count}</span>
                    </button>
                  );
                })}
                <button  title="Add reaction" onClick={() => setShowReact((s) => !s)}><Icon name="reactadd" size={16} /></button>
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
    <div  onClick={onJump} title="Jump to the replied message" role="button" tabIndex={0}
         onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onJump && onJump(); } }}>
      <span  aria-hidden="true" />
      <Icon name="reply" size={13}  />
      {p.author ? (
        <span ><Avatar name={p.author} id={p.authorId} avatar={p.avatar} seed={p.author} size={16} /></span>
      ) : null}
      {p.author ? <span >{p.author}</span> : null}
      <span >{p.text || (p.missing ? 'Original message' : 'Replying to a message')}</span>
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
      <span  >
        <span ><Icon name="file" size={22} /></span>
        <span  >{att.filename || 'file'}</span>
      </span>
    );
  }
  if (isImg) {
    return (
      <></>
    );
  }
  if (isVid) {
    return <video  src={url} controls />;
  }
  return (
    <a  href={url} target="_blank" rel="noopener noreferrer" download>
      <span ><Icon name="file" size={22} /></span>
      <div >
        <div >{att.filename}</div>
        <div >{prettySize(att.size)}</div>
      </div>
      <Icon name="download" size={18}  />
    </a>
  );
}

function Embed({ embed }) {
  if (!embed) return null;
  return (
    <div >
      {embed.site && <a  href={embed.url} target="_blank" rel="noopener noreferrer">{embed.site}</a>}
      {embed.title && <a  href={embed.url} target="_blank" rel="noopener noreferrer">{embed.title}</a>}
      {embed.description && <div >{embed.description}</div>}
      {embed.image && <></>}
    </div>
  );
}

function prettySize(n) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
