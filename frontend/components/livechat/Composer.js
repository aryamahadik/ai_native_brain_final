'use client';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import ExpressionPicker from './ExpressionPicker';
import { searchEmoji } from './emojiData';
import { Avatar } from './util';
import { toast } from '@/lib/notify';
import Icon from './icons';

export default function Composer({
  placeholder, onSend, onTyping, replyTo, onCancelReply, roster = [], rosterMap = {},
  channels = [], disabled, e2ee, uploadFile, slowmode = 0,
}) {
  const [text, setText] = useState('');
  const [picker, setPicker] = useState(false);
  const [atts, setAtts] = useState([]);          // staged attachments {id, filename, ...url}
  const [uploading, setUploading] = useState(false);
  const [ac, setAc] = useState(null);            // {kind:'mention'|'emoji'|'channel', items, active, start}
  const [cooldown, setCooldown] = useState(0);
  const taRef = useRef(null);
  const fileRef = useRef(null);
  const mentionIds = useRef(new Set());
  const lastTyping = useRef(0);
  const coolTimer = useRef(null);

  useEffect(() => { if (taRef.current) taRef.current.focus(); }, [replyTo]);
  useEffect(() => () => coolTimer.current && clearInterval(coolTimer.current), []);

  const autogrow = () => {
    const el = taRef.current;
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 220) + 'px'; }
  };

  const updateAutocomplete = (val, caret) => {
    const before = val.slice(0, caret);
    let m;
    if ((m = before.match(/@([\w.\- ]{0,20})$/)) && m[1].length <= 20) {
      const q = m[1].trim().toLowerCase();
      const items = [{ id: '@everyone', name: 'everyone', special: true }, { id: '@here', name: 'here', special: true }]
        .concat(roster)
        .filter((u) => !q || (u.name || '').toLowerCase().includes(q))
        .slice(0, 8);
      if (items.length) { setAc({ kind: 'mention', items, active: 0, start: caret - m[0].length }); return; }
    }
    if ((m = before.match(/:([\w+-]{2,})$/))) {
      const items = searchEmoji(m[1], 8);
      if (items.length) { setAc({ kind: 'emoji', items, active: 0, start: caret - m[0].length }); return; }
    }
    if ((m = before.match(/#([\w-]{0,30})$/))) {
      const q = m[1].toLowerCase();
      const items = channels.filter((c) => !q || c.name.toLowerCase().includes(q)).slice(0, 8);
      if (items.length) { setAc({ kind: 'channel', items, active: 0, start: caret - m[0].length }); return; }
    }
    setAc(null);
  };

  const onChange = (e) => {
    const val = e.target.value;
    setText(val);
    autogrow();
    updateAutocomplete(val, e.target.selectionStart);
    const now = Date.now();
    if (onTyping && now - lastTyping.current > 3000) { lastTyping.current = now; onTyping(); }
  };

  const applyAc = (item) => {
    if (!ac) return;
    const el = taRef.current;
    const caret = el ? el.selectionStart : text.length;
    const before = text.slice(0, ac.start);
    const after = text.slice(caret);
    let insert = '';
    if (ac.kind === 'mention') {
      insert = `@${item.name} `;
      if (!item.special) mentionIds.current.add(item.id);
    } else if (ac.kind === 'emoji') {
      insert = `${item.char} `;
    } else if (ac.kind === 'channel') {
      insert = `#${item.name} `;
    }
    const next = before + insert + after;
    setText(next);
    setAc(null);
    requestAnimationFrame(() => {
      if (el) { const pos = (before + insert).length; el.focus(); el.setSelectionRange(pos, pos); autogrow(); }
    });
  };

  const onKeyDown = (e) => {
    if (ac) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setAc({ ...ac, active: (ac.active + 1) % ac.items.length }); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setAc({ ...ac, active: (ac.active - 1 + ac.items.length) % ac.items.length }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyAc(ac.items[ac.active]); return; }
      if (e.key === 'Escape') { setAc(null); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); }
  };

  const computeMentions = (val) => {
    const ids = [];
    let everyone = false;
    if (/@everyone\b/.test(val) || /@here\b/.test(val)) everyone = true;
    mentionIds.current.forEach((id) => { const u = rosterMap[id]; if (u && val.includes(`@${u.name}`)) ids.push(id); });
    return { mentions: ids, mention_everyone: everyone };
  };

  const startCooldown = () => {
    if (!slowmode) return;
    setCooldown(slowmode);
    coolTimer.current && clearInterval(coolTimer.current);
    coolTimer.current = setInterval(() => setCooldown((c) => { if (c <= 1) { clearInterval(coolTimer.current); return 0; } return c - 1; }), 1000);
  };

  const doSend = () => {
    if (disabled || cooldown > 0) return;
    const content = text.trim();
    if (!content && !atts.length) return;
    const { mentions, mention_everyone } = computeMentions(text);
    onSend({ content, kind: 'text', mentions, mention_everyone, attachments: atts, reply_to: replyTo ? replyTo.id : '' });
    setText(''); setAtts([]); mentionIds.current = new Set();
    if (taRef.current) taRef.current.style.height = 'auto';
    if (onCancelReply) onCancelReply();
    startCooldown();
  };

  const onPickExpression = (p) => {
    if (p.kind === 'emoji') {
      const el = taRef.current; const caret = el ? el.selectionStart : text.length;
      setText(text.slice(0, caret) + p.char + text.slice(caret));
      requestAnimationFrame(() => { if (el) { el.focus(); const pos = caret + p.char.length; el.setSelectionRange(pos, pos); } });
      // keep picker open for multiple emoji
    } else if (p.kind === 'gif') {
      onSend({ content: '', kind: 'gif', gif: p.gif, reply_to: replyTo ? replyTo.id : '' });
      setPicker(false); if (onCancelReply) onCancelReply();
    } else if (p.kind === 'sticker') {
      onSend({ content: '', kind: 'sticker', sticker: p.sticker, reply_to: replyTo ? replyTo.id : '' });
      setPicker(false); if (onCancelReply) onCancelReply();
    }
  };

  const onFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    setUploading(true);
    for (const f of files) {
      try { const meta = await uploadFile(f); setAtts((a) => [...a, meta]); }
      catch (err) { toast(err.message || 'Upload failed', { type: 'error' }); }
    }
    setUploading(false);
  };

  return (
    <div className="lc-composer">
      {replyTo && (
        <div className="lc-reply-bar">
          <span><Icon name="reply" size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />Replying to <b>{replyTo.author_name}</b></span>
          <button className="lc-icon-btn" onClick={onCancelReply}><Icon name="x" size={15} /></button>
        </div>
      )}
      {atts.length > 0 && (
        <div className="lc-att-tray">
          {atts.map((a) => (
            <div className="lc-att-chip" key={a.id}>
              <button className="lc-att-chip-x" onClick={() => setAtts((x) => x.filter((y) => y.id !== a.id))}><Icon name="x" size={13} /></button>
              {(a.content_type || '').startsWith('image/') ? <img src={(process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000') + a.url} alt="" /> : <div style={{ textAlign: 'center', padding: '14px 0', color: 'var(--lc-muted)' }}><Icon name="file" size={30} /></div>}
              <div className="lc-att-chip-name">{a.filename}</div>
            </div>
          ))}
          {uploading && <div className="lc-att-chip"><div className="lc-spinner" /></div>}
        </div>
      )}

      {ac && (
        <div className="lc-ac">
          <div className="lc-ac-label">{ac.kind === 'mention' ? 'Members' : ac.kind === 'emoji' ? 'Emoji' : 'Channels'}</div>
          {ac.items.map((it, i) => (
            <div key={it.id || it.char || i} className={`lc-ac-item ${i === ac.active ? 'lc-active' : ''}`}
              onMouseEnter={() => setAc({ ...ac, active: i })} onMouseDown={(e) => { e.preventDefault(); applyAc(it); }}>
              {ac.kind === 'mention' && (it.special ? <span className="lc-ac-emoji"><Icon name="at" size={18} /></span> : <Avatar name={it.name} id={it.id} avatar={it.avatar} seed={it.email || it.name} size={22} />)}
              {ac.kind === 'emoji' && <span className="lc-ac-emoji">{it.char}</span>}
              {ac.kind === 'channel' && <span className="lc-ac-emoji"><Icon name="hash" size={16} /></span>}
              <span>{ac.kind === 'mention' ? `@${it.name}` : ac.kind === 'emoji' ? `:${it.name}:` : `#${it.name}`}</span>
            </div>
          ))}
        </div>
      )}

      <div className="lc-comp-box">
        <button className="lc-comp-btn lc-comp-attach" title="Attach a file" onClick={() => fileRef.current && fileRef.current.click()} disabled={disabled}><Icon name="plus-circle" size={22} /></button>
        <input ref={fileRef} type="file" multiple hidden onChange={onFiles} />
        <textarea ref={taRef} className="lc-comp-input" rows={1} value={text} placeholder={cooldown > 0 ? `Slowmode — wait ${cooldown}s` : (placeholder || 'Message')}
          onChange={onChange} onKeyDown={onKeyDown} disabled={disabled} />
        <div className="lc-comp-actions">
          {e2ee && <span className="lc-e2ee-badge" title="End-to-end encrypted" style={{ marginRight: 2 }}><Icon name="lock" size={15} /></span>}
          <button className={`lc-comp-btn ${picker ? 'lc-active' : ''}`} title="Emoji · GIF · Sticker" onClick={() => setPicker((p) => !p)} disabled={disabled}><Icon name="smiley" size={21} /></button>
          <button className="lc-comp-btn lc-comp-send" title="Send" onClick={doSend} disabled={disabled || cooldown > 0}><Icon name="send" size={19} /></button>
        </div>
        {picker && <ExpressionPicker mode="full" onPick={onPickExpression} onClose={() => setPicker(false)} />}
      </div>
    </div>
  );
}
