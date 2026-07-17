'use client';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import ExpressionPicker from './ExpressionPicker';
import { searchEmoji } from './emojiData';
import { Avatar } from './util';
import { toast } from '@/lib/notify';
import Icon from './icons';
import { IconButton } from '@/components/atmos-ui';

// Stage colors from the initiative flow
const STAGE_COLORS = {
  identify: '#5b6ee1',
  validate: '#0e8a9b',
  decide: '#7a5bd8',
  act: '#b8862f',
  measure: '#2f9e6b',
};

// Slash commands typed at the START of a message. Selecting one runs an ACTION (not a text insert).
const SLASH_COMMANDS = [
  { cmd: 'initiatives', label: 'Capture as a signal', desc: 'Attach this message to an initiative', iconName: 'target' },
];

export default function Composer({
  placeholder, onSend, onTyping, replyTo, onCancelReply, roster = [], rosterMap = {},
  channels = [], initiatives = [], convId, disabled, e2ee, uploadFile, slowmode = 0,
}) {
  const [text, setText] = useState('');
  const [picker, setPicker] = useState(false);
  const [atts, setAtts] = useState([]);          // staged attachments {id, filename, ...url}
  const [uploading, setUploading] = useState(false);
  const [ac, setAc] = useState(null);            // {kind:'mention'|'emoji'|'channel', items, active, start}
  const [cooldown, setCooldown] = useState(0);
  const [tags, setTags] = useState([]);          // tagged initiatives [{id, name}] → AI-organized chat signals
  const [tagModal, setTagModal] = useState(false);  // /initiatives search-and-attach popup
  const [tagQ, setTagQ] = useState('');
  const taRef = useRef(null);
  const fileRef = useRef(null);
  const mentionIds = useRef(new Set());
  const lastTyping = useRef(0);
  const coolTimer = useRef(null);

  // close the tag popup on Escape
  useEffect(() => {
    if (!tagModal) return;
    const onKey = (e) => { if (e.key === 'Escape') closeTagModal(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [tagModal]);

  // clear pending initiative tags when the conversation changes — a tag must never bleed into another
  // channel/DM and route a message to the wrong-context initiative.
  useEffect(() => { setTags([]); setTagModal(false); setTagQ(''); }, [convId]);

  const toggleTag = (it) => setTags((t) => (t.some((x) => x.id === it.id) ? t.filter((x) => x.id !== it.id) : [...t, { id: it.id, name: it.name, human_id: it.human_id || '', stage: it.stage || it.type || 'identify' }]));
  const removeTag = (id) => setTags((t) => t.filter((x) => x.id !== id));
  const closeTagModal = () => { setTagModal(false); setTagQ(''); if (taRef.current) taRef.current.focus(); };
  const tagModalOptions = initiatives
    .filter((i) => !tagQ || (i.name || '').toLowerCase().includes(tagQ.toLowerCase()))
    .slice(0, 50);

  useEffect(() => { if (taRef.current) taRef.current.focus(); }, [replyTo]);
  useEffect(() => () => coolTimer.current && clearInterval(coolTimer.current), []);

  const autogrow = () => {
    const el = taRef.current;
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 220) + 'px'; }
  };

  const updateAutocomplete = (val, caret) => {
    const before = val.slice(0, caret);
    let m;
    // slash command — only at the very start of the message (Discord/Slack style)
    if ((m = val.match(/^\/([\w-]*)$/))) {
      const q = m[1].toLowerCase();
      const items = SLASH_COMMANDS.filter((c) => !q || c.cmd.startsWith(q) || c.label.toLowerCase().includes(q));
      if (items.length) { setAc({ kind: 'slash', items, active: 0, start: 0 }); return; }
    }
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
    // slash command → run an ACTION, clear the /command text (no insertion)
    if (ac.kind === 'slash') {
      setAc(null);
      setText('');
      if (taRef.current) taRef.current.style.height = 'auto';
      if (item.cmd === 'initiatives') { setTagQ(''); setTagModal(true); }
      return;
    }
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
    onSend({ content, kind: 'text', mentions, mention_everyone, attachments: atts,
             tagged_initiatives: tags.map((t) => ({ id: t.id, name: t.name, human_id: t.human_id || '' })), reply_to: replyTo ? replyTo.id : '' });
    setText(''); setAtts([]); setTags([]); mentionIds.current = new Set();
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
    <div className="lc__composer">
      {replyTo && (
        <div className="row between" style={{ padding: '5px 10px', marginBottom: 4, background: 'var(--fill)', borderRadius: 'var(--r-sm)', fontSize: 'var(--t-xs)' }}>
          <span className="row gap1"><Icon name="reply" size={14} style={{ transform: 'scaleX(-1)' }} />Replying to <b className="strong">{replyTo.author_name}</b></span>
          <IconButton variant="ghost" size="sm" title="Cancel reply" icon={<Icon name="x" size={15} />} onClick={onCancelReply} />
        </div>
      )}
      {atts.length > 0 && (
        <div className="row gap2 wrap" style={{ marginBottom: 6 }}>
          {atts.map((a) => (
            <div key={a.id} className="lc-file" style={{ position: 'relative', width: 120, flexDirection: 'column', alignItems: 'flex-start' }}>
              <button className="btn btn--icon btn--ghost btn--sm" style={{ position: 'absolute', top: 2, right: 2 }}
                onClick={() => setAtts((x) => x.filter((y) => y.id !== a.id))}><Icon name="x" size={13} /></button>
              {(a.content_type || '').startsWith('image/')
                ? <img src={a.url} alt="" style={{ width: '100%', height: 60, objectFit: 'cover', borderRadius: 'var(--r-sm)' }} />
                : <div className="center" style={{ width: '100%', height: 60 }}><Icon name="file" size={30} /></div>}
              <div className="lc-file__name" style={{ marginTop: 4 }}>{a.filename}</div>
            </div>
          ))}
          {uploading && <div className="row center"><div className="thinking"><i /><i /><i /></div></div>}
        </div>
      )}

      {tags.length > 0 && (
        <div className="lc-tags" style={{ marginBottom: 6 }}>
          <span className="lc-tags__lbl"><Icon name="spark" size={11} />Captured as signal</span>
          {tags.map((t) => {
            const stageColor = STAGE_COLORS[String(t.stage || 'identify').toLowerCase()] || STAGE_COLORS.identify;
            return (
              <span className="lc-tag" key={t.id} title={`${t.human_id ? t.human_id + ' · ' : ''}${t.name}`}>
                <span className="lc-tag__ic" style={{ color: stageColor }}><Icon name="target" size={11} /></span>
                {t.human_id && <span className="lc-tag__code">{t.human_id}</span>}
                <span className="lc-tag__name">{t.name}</span>
                <button className="lc-tag__x" onClick={() => removeTag(t.id)} title="Remove tag"><Icon name="x" size={11} /></button>
              </span>
            );
          })}
          <button className="btn btn--icon btn--ghost btn--sm" onClick={() => { setTagQ(''); setTagModal(true); }} title="Tag another initiative"><Icon name="plus" size={13} /></button>
        </div>
      )}

      {ac && (
        <div className="card" style={{ position: 'absolute', bottom: '100%', left: 20, right: 20, marginBottom: 6, maxHeight: 260, overflowY: 'auto', zIndex: 20, boxShadow: 'var(--shadow-pop)' }}>
          <div className="eyebrow" style={{ padding: '6px 10px' }}>{ac.kind === 'mention' ? 'Members' : ac.kind === 'emoji' ? 'Emoji' : ac.kind === 'slash' ? 'Commands' : 'Channels'}</div>
          {ac.items.map((it, i) => (
            <div key={it.id || it.char || it.cmd || i} className="row gap2" style={{ padding: '6px 10px', cursor: 'pointer', background: i === ac.active ? 'var(--hover)' : 'transparent' }}
              onMouseEnter={() => setAc({ ...ac, active: i })} onMouseDown={(e) => { e.preventDefault(); applyAc(it); }}>
              {ac.kind === 'mention' && (it.special ? <span className="faint"><Icon name="at" size={18} /></span> : <Avatar name={it.name} id={it.id} userId={it.id} avatar={it.avatar} seed={it.email || it.name} size={22} />)}
              {ac.kind === 'emoji' && <span style={{ fontSize: 18 }}>{it.char}</span>}
              {ac.kind === 'channel' && <span className="faint"><Icon name="hash" size={16} /></span>}
              {ac.kind === 'slash' && <span aria-hidden="true" className="faint">{it.iconName ? <Icon name={it.iconName} size={16} /> : (it.icon || '/')}</span>}
              {ac.kind === 'slash' ? (
                <span className="col"><b>/{it.cmd}</b><span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{it.desc}</span></span>
              ) : (
                <span>{ac.kind === 'mention' ? `@${it.name}` : ac.kind === 'emoji' ? `:${it.name}:` : `#${it.name}`}</span>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="composer__box" style={{ borderRadius: 'var(--r)', position: 'relative' }} onMouseDown={(e) => {
        // clicking dead space in the box focuses the textarea (dummy behavior) — but never steal
        // focus from real controls or the expression picker's own search inputs
        if (taRef.current && e.target !== taRef.current && !e.target.closest('button, input, textarea, .lc-picker')) { e.preventDefault(); taRef.current.focus(); }
      }}>
        <textarea ref={taRef} rows={1} value={text} placeholder={cooldown > 0 ? `Slowmode — wait ${cooldown}s` : (placeholder || 'Message')}
          onChange={onChange} onKeyDown={onKeyDown} disabled={disabled} />
        <div className="composer__bar">
          <button className="btn btn--icon btn--ghost btn--sm" title="Attach a file" onClick={() => fileRef.current && fileRef.current.click()} disabled={disabled}><Icon name="plus" size={16} /></button>
          <input ref={fileRef} type="file" multiple hidden onChange={onFiles} />
          <button className="btn btn--icon btn--ghost btn--sm" title="Mention someone" disabled={disabled} onClick={() => {
            const el = taRef.current;
            if (!el) return;
            const caret = el.selectionStart != null ? el.selectionStart : text.length;
            const next = text.slice(0, caret) + '@' + text.slice(caret);
            setText(next);
            requestAnimationFrame(() => { el.focus(); el.setSelectionRange(caret + 1, caret + 1); updateAutocomplete(next, caret + 1); });
          }}><Icon name="at" size={16} /></button>
          <button className="btn btn--sm btn--ghost" title="Attach this message to an initiative as a signal"
            disabled={disabled} onClick={() => { setTagQ(''); setTagModal(true); }}>
            <Icon name="spark" size={13} />Capture as signal
          </button>
          <span className="grow" />
          {e2ee && <span className="faint" title="End-to-end encrypted" style={{ marginRight: 4 }}><Icon name="lock" size={14} /></span>}
          <span className="faint mono" style={{ fontSize: 9 }}>⏎ send</span>
          <button className="btn btn--icon btn--ghost btn--sm" title="Emoji · GIF · Sticker" onClick={() => setPicker((p) => !p)} disabled={disabled}><Icon name="smiley" size={18} /></button>
          <button className="btn btn--icon btn--accent btn--sm" title="Send" onClick={doSend} disabled={disabled || cooldown > 0 || (!text.trim() && !atts.length)}><Icon name="send" size={16} /></button>
        </div>
        {picker && <ExpressionPicker mode="full" onPick={onPickExpression} onClose={() => setPicker(false)} />}
      </div>

      {tagModal && (
        <div className="scrim" onMouseDown={closeTagModal}>
          <div className="modal" style={{ width: 'min(460px, calc(100vw - 48px))' }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Tag an initiative">
            <div className="modal__head">
              <span aria-hidden="true" className="faint" style={{ color: 'var(--accent)' }}><Icon name="target" size={19} /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <span className="strong" style={{ fontSize: 'var(--t-body)' }}>Capture as a signal</span>
                <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 2 }}>Attach this message to an initiative — Vernais analyzes it as a signal and routes it into the investigation.</div>
              </div>
              <button className="btn btn--icon btn--ghost btn--sm" onClick={closeTagModal} title="Close"><Icon name="x" size={16} /></button>
            </div>
            <div style={{ padding: '0 var(--s6)', marginBottom: 10 }}>
              <div className="row gap2" style={{ alignItems: 'center', height: 36, padding: '0 11px', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', background: 'var(--field)' }}>
                <span className="faint" style={{ display: 'flex' }}><Icon name="search" size={15} /></span>
                <input style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent', font: 'inherit', fontSize: 'var(--t-sm)', color: 'var(--text)' }} autoFocus placeholder="Search initiatives…" value={tagQ}
                  onChange={(e) => setTagQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && tagModalOptions[0]) { e.preventDefault(); toggleTag(tagModalOptions[0]); } }} />
              </div>
            </div>
            <div className="modal__body" style={{ maxHeight: 320, overflowY: 'auto' }}>
              {tagModalOptions.length === 0 ? (
                <div className="empty">
                  <span aria-hidden="true" className="empty__icon"><Icon name="target" size={22} /></span>
                  {initiatives.length ? 'No initiatives match your search.' : 'No initiatives yet — create one in the Initiatives section.'}
                </div>
              ) : tagModalOptions.map((i) => {
                const on = tags.some((t) => t.id === i.id);
                const stage = i.stage || i.type || 'identify';
                const stageColor = STAGE_COLORS[String(stage).toLowerCase()] || STAGE_COLORS.identify;
                return (
                  <button key={i.id} className="row between" style={{ width: '100%', padding: '8px 10px', border: 0, background: on ? 'var(--fill-2)' : 'transparent', borderRadius: 'var(--r-sm)', textAlign: 'left', cursor: 'pointer' }} onClick={() => toggleTag(i)}>
                    <span aria-hidden="true" style={{ color: stageColor }}><Icon name="target" size={16} /></span>
                    <span className="col" style={{ flex: 1, minWidth: 0 }}>
                      <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{i.name}</span>
                      <span className="row gap1">
                        {(i.product_name || i.product_id) && <span className="faint mono" style={{ fontSize: 9 }}>{i.product_name || i.product_id}</span>}
                        <span className="status none" style={{ fontSize: 9 }}><span className="dot" style={{ background: stageColor }} />{stage}</span>
                      </span>
                    </span>
                    <span aria-hidden="true">{on ? <Icon name="check" size={13} /> : null}</span>
                  </button>
                );
              })}
            </div>
            <div className="modal__foot row between">
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{tags.length ? `${tags.length} initiative${tags.length === 1 ? '' : 's'} attached` : 'Select initiatives to attach'}</span>
              <button className="btn btn--accent btn--pill" onClick={closeTagModal}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
