'use client';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import ExpressionPicker from './ExpressionPicker';
import { searchEmoji } from './emojiData';
import { Avatar, DocThumb, QuotedText } from './util';
import { toast, toastLoading } from '@/lib/notify';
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
  // Anchor rect for the capture-signal dropdown. Measured from the trigger like the model picker,
  // and rendered position:FIXED in a portal so it can never be clipped by the composer's overflow
  // or trapped inside the `.app{zoom}` coordinate space.
  const tagBtnRef = useRef(null);
  const emojiBtnRef = useRef(null);
  const [tagPos, setTagPos] = useState(null);
  useEffect(() => {
    if (!tagModal) { setTagPos(null); return undefined; }
    const place = () => {
      const el = tagBtnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const width = Math.max(300, Math.min(380, window.innerWidth - 24));
      const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
      // prefer opening UPWARD (the composer sits at the bottom of the screen)
      const above = r.top - 8;
      const below = window.innerHeight - r.bottom - 8;
      if (above >= 220 || above >= below) {
        setTagPos({ left, width, bottom: window.innerHeight - r.top + 8, maxHeight: Math.min(420, above) });
      } else {
        setTagPos({ left, width, top: r.bottom + 8, maxHeight: Math.min(420, below) });
      }
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [tagModal]);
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

  const doSend = async () => {
    if (disabled || cooldown > 0) return;
    const content = text.trim();
    if (!content && !atts.length) return;
    const { mentions, mention_everyone } = computeMentions(text);
    // Clear as soon as the message has been accepted into the optimistic send queue. Waiting for the
    // HTTP response made Enter look broken on a slow server: the message was already visible in the
    // conversation, but its draft stayed in the composer until the request finished. Keep a snapshot
    // so a rejected send is recoverable, without overwriting text the user starts typing meanwhile.
    const draft = { text, atts, tags, mentionIds: new Set(mentionIds.current) };
    const clearDraft = () => {
      setText(''); setAtts([]); setTags([]); mentionIds.current = new Set();
      if (taRef.current) taRef.current.style.height = 'auto';
    };
    const restoreDraft = () => {
      setText((current) => current || draft.text);
      setAtts((current) => current.length ? current : draft.atts);
      setTags((current) => current.length ? current : draft.tags);
      if (!mentionIds.current.size) mentionIds.current = draft.mentionIds;
      if (taRef.current) requestAnimationFrame(() => { if (taRef.current) taRef.current.style.height = 'auto'; autogrow(); });
    };
    clearDraft();
    // TAGGING FEEDBACK. The message posts immediately, but each tagged initiative is then
    // CLASSIFIED server-side (tens of seconds) before the signal shows up on the ticket. Without a
    // word on screen the user cannot tell that from nothing happening, so say what is running.
    // Resolved on the send call, and the wording stays honest about the async half.
    if (tags.length) {
      const prog = toastLoading(
        `Attaching to ${tags.length} initiative${tags.length === 1 ? '' : 's'}…`);
      try {
        const sent = await onSend({ content, kind: 'text', mentions, mention_everyone, attachments: atts,
          tagged_initiatives: tags.map((t) => ({ id: t.id, name: t.name, human_id: t.human_id || '' })), reply_to: replyTo ? replyTo.id : '' });
        if (!sent) { prog.error('Could not attach to the initiative'); restoreDraft(); return; }
        prog.success(`Message tagged — filing the signal with ${tags.length} initiative${tags.length === 1 ? '' : 's'} now`);
      } catch (e) {
        prog.error(e?.message || 'Could not attach to the initiative');
        restoreDraft();
        return;
      }
    } else {
      const sent = await onSend({ content, kind: 'text', mentions, mention_everyone, attachments: atts,
        tagged_initiatives: [], reply_to: replyTo ? replyTo.id : '' });
      if (!sent) { restoreDraft(); return; }
    }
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
      // send the sticker's IDENTITY only ({id, char, name}) — a built-in sticker is an emoji
      // glyph, and picker-internal fields (pack membership, render state) have no business on a
      // stored message
      const s = p.sticker || {};
      onSend({ content: '', kind: 'sticker', reply_to: replyTo ? replyTo.id : '',
               sticker: { id: s.id || '', char: s.char || '', name: s.name || '' } });
      setPicker(false); if (onCancelReply) onCancelReply();
    }
  };

  const onFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    setUploading(true);
    for (const f of files) {
      // Stage the file IMMEDIATELY with a local preview, then let the real upload fill in behind it.
      // Before, nothing appeared until the upload finished, so a file looked like it had vanished and
      // then reappeared out of nowhere. An image previews from a local object URL (instant, no
      // round-trip); the URL is revoked as soon as the server's own URL replaces it.
      const tmpId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const isImg = (f.type || '').startsWith('image/');
      const localUrl = isImg ? URL.createObjectURL(f) : '';
      setAtts((a) => [...a, {
        id: tmpId, filename: f.name, content_type: f.type, size: f.size,
        url: localUrl, _pending: true, _pct: 0,
      }]);
      try {
        const meta = await uploadFile(f, false, (pct) => {
          setAtts((a) => a.map((x) => (x.id === tmpId ? { ...x, _pct: pct } : x)));
        });
        setAtts((a) => a.map((x) => (x.id === tmpId ? { ...meta, _pending: false } : x)));
        if (localUrl) URL.revokeObjectURL(localUrl);
      } catch (err) {
        setAtts((a) => a.filter((x) => x.id !== tmpId));
        if (localUrl) URL.revokeObjectURL(localUrl);
        toast(err.message || 'Upload failed', { type: 'error' });
      }
    }
    setUploading(false);
  };

  /* The bar quotes the message you are answering, not just its author. `content` on an E2EE
     message is ciphertext this component never decrypts, so it is named rather than shown. */
  const replyQuote = !replyTo ? ''
    : replyTo.deleted ? 'Original message was deleted'
      : replyTo.e2ee ? 'Encrypted message'
        : (replyTo.content || '').replace(/\s+/g, ' ').trim()
          || ((replyTo.attachments || []).length ? 'Attachment' : '');

  return (
    <div className="lc__composer">
      {replyTo && (
        <div className="lc-replybar">
          <Icon name="reply" size={14} style={{ transform: 'scaleX(-1)', flex: 'none' }} />
          <span className="lc-replybar__who">Replying to <b className="strong">
            {/* live roster first, snapshot as fallback — a rename must not leave the reply bar
                addressing the name someone used to have */}
            {((rosterMap || {})[replyTo.author_id] || {}).name || replyTo.author_name}</b></span>
          {replyQuote && <QuotedText text={replyQuote} className="lc-replybar__q" />}
          <IconButton variant="ghost" size="sm" title="Cancel reply" icon={<Icon name="x" size={15} />} onClick={onCancelReply} />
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
        {/* STAGED ATTACHMENTS + SIGNAL TAGS live INSIDE the box, above the textarea, so the
            composer visibly grows to hold them (they used to float above it as separate strips,
            reading as unrelated UI). A pending upload shows its own preview + progress bar. */}
        {atts.length > 0 && (
          <div className="lc-stage">
            {atts.map((a) => {
              const isImg = (a.content_type || '').startsWith('image/');
              return (
                <div key={a.id} className={`lc-stage__it${a._pending ? ' lc-stage__it--up' : ''}`} title={a.filename}>
                  {isImg && a.url
                    ? <img className="lc-stage__img" src={a.url} alt={a.filename} />
                    : <DocThumb att={a} size={34} radius={7}
                        fallback={<span className="lc-stage__ico"><Icon name="file" size={20} /></span>} />}
                  <span className="lc-stage__name">{a.filename}</span>
                  {!a._pending && (
                    <button className="lc-stage__x" title="Remove" onClick={() => setAtts((x) => x.filter((y) => y.id !== a.id))}>
                      <Icon name="x" size={12} />
                    </button>
                  )}
                  {a._pending && (
                    <>
                      <span className="lc-stage__spin" aria-hidden="true" />
                      <span className="lc-stage__bar"><span className="lc-stage__fill" style={{ width: `${a._pct || 0}%` }} /></span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {tags.length > 0 && (
          <div className="lc-tags lc-tags--inbox">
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

        <textarea ref={taRef} rows={1} value={text} placeholder={cooldown > 0 ? `Slowmode — wait ${cooldown}s` : (placeholder || 'Message')}
          onChange={onChange} onKeyDown={onKeyDown} disabled={disabled} />
        {/* One toolbar, grouped by PURPOSE: everything that inserts something into the message
            sits together on the left (attach · mention · emoji), and the two things that ACT on
            the message sit together on the right (capture · send). It used to be attach/mention
            on the left, the wordy "Capture as signal" button next to them, then a "⏎ send" mono
            hint, then emoji, then send — five different jobs interleaved in one strip, which is
            what made it read as cluttered. */}
        <div className="composer__bar lc-cbar">
          <button className="lc-cbtn" title="Attach a file" aria-label="Attach a file" onClick={() => fileRef.current && fileRef.current.click()} disabled={disabled}><Icon name="attach" size={17} /></button>
          <input ref={fileRef} type="file" multiple hidden onChange={onFiles} />
          <button className="lc-cbtn" title="Mention someone" aria-label="Mention someone" disabled={disabled} onClick={() => {
            const el = taRef.current;
            if (!el) return;
            const caret = el.selectionStart != null ? el.selectionStart : text.length;
            const next = text.slice(0, caret) + '@' + text.slice(caret);
            setText(next);
            requestAnimationFrame(() => { el.focus(); el.setSelectionRange(caret + 1, caret + 1); updateAutocomplete(next, caret + 1); });
          }}><Icon name="at" size={17} /></button>
          <button ref={emojiBtnRef} className={`lc-cbtn${picker ? ' is-on' : ''}`} title="Emoji · GIF · Sticker"
            aria-label="Emoji, GIF or sticker" aria-expanded={picker}
            onClick={() => setPicker((p) => !p)} disabled={disabled}><Icon name="smiley" size={18} /></button>

          <span className="grow" />

          {e2ee && <span className="lc-cbar__lock faint" title="End-to-end encrypted"><Icon name="lock" size={14} /></span>}
          {/* icon-only until it is toggled ON, where the label confirms what you turned on. The
              permanent "Capture as signal" text was the widest thing in the bar for a feature
              used occasionally. */}
          <button ref={tagBtnRef} className={`lc-cbtn lc-cbtn--tag${tagModal ? ' is-on' : ''}`}
            title="Attach this message to an initiative as a signal"
            aria-haspopup="listbox" aria-expanded={tagModal} aria-label="Capture as signal"
            disabled={disabled} onClick={() => { setTagQ(''); setTagModal((o) => !o); }}>
            {/* `target`, NOT `ai`. There is no `ai` in this icon set, and `Icon` returns null for a
                name it does not know — so this button rendered EMPTY, invisible in both themes,
                while looking perfectly correct in the source. `target` is already what an initiative
                looks like everywhere in this feature: the chip this button produces (below), the
                signal fold on a message, and the proposal card. */}
            <Icon name="target" size={16} />
          </button>
          <button className="lc-csend" title="Send message (Enter)" aria-label="Send message"
            onClick={doSend} disabled={disabled || cooldown > 0 || (!text.trim() && !atts.length)}>
            <Icon name="send" size={16} />
          </button>
        </div>
        {picker && <ExpressionPicker mode="full" triggerRef={emojiBtnRef} onPick={onPickExpression} onClose={() => setPicker(false)} />}
      </div>

      {/* CAPTURE AS SIGNAL — an anchored dropdown, not a modal.
          Attaching a signal is a PICK, the same shape of action as choosing a model: you are
          already composing, you know which initiative you want, and you want it in one gesture.
          A full-screen scrim + header + footer + Done button asked for four. This is the model
          picker's pattern — fixed-position portal anchored to its trigger, search on top, the
          list under it, click to toggle, click-away to dismiss. */}
      {tagModal && tagPos && createPortal(
        <>
          <div className="lc-pop__veil" onMouseDown={closeTagModal} />
          <div
            /* NOT `.menu` — that class sets `opacity:0` and relies on its OWN
               `animation: menu-in … forwards` to reveal itself. `.lc-pop` overrides the animation
               property, so the reveal never ran and the dropdown stayed invisible: it was mounted,
               positioned and interactive, just fully transparent. `.lc-pop` is self-sufficient
               (surface, border, radius, shadow, padding, overflow), so it stands alone. */
            className="lc-pop"
            role="listbox"
            aria-label="Attach to an initiative"
            style={{
              position: 'fixed', left: tagPos.left, width: tagPos.width,
              maxHeight: tagPos.maxHeight,
              ...(tagPos.top != null ? { top: tagPos.top } : { bottom: tagPos.bottom }),
              zIndex: 'var(--z-pop, 1400)',
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {/* A titled header. The panel used to open straight onto a bare search field, so it
                gave no account of itself — you had to already know that "capture as signal" means
                "file this message against an initiative for the AI to reason over". */}
            <div className="lc-sig__head">
              <span className="lc-sig__head-ic"><Icon name="target" size={14} /></span>
              <span className="lc-sig__head-tx">
                <b>Capture as signal</b>
                <span>File this message against an initiative</span>
              </span>
            </div>
            <div className="lc-pop__search">
              <Icon name="search" size={14} />
              <input
                autoFocus
                placeholder="Search initiatives…"
                value={tagQ}
                onChange={(e) => setTagQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && tagModalOptions[0]) { e.preventDefault(); toggleTag(tagModalOptions[0]); }
                  if (e.key === 'Escape') { e.preventDefault(); closeTagModal(); }
                }}
              />
              {tagQ ? (
                <button type="button" className="lc-pop__clear" aria-label="Clear" onClick={() => setTagQ('')}>
                  <Icon name="x" size={11} />
                </button>
              ) : null}
            </div>

            <div className="lc-pop__list">
              {tagModalOptions.length === 0 ? (
                <div className="lc-pop__empty">
                  {initiatives.length ? `No initiatives match "${tagQ}".` : 'No initiatives yet.'}
                </div>
              ) : tagModalOptions.map((i) => {
                const on = tags.some((t) => t.id === i.id);
                const stage = String(i.stage || i.type || 'identify').toLowerCase();
                const stageColor = STAGE_COLORS[stage] || STAGE_COLORS.identify;
                const product = i.product_name || i.product_id;
                return (
                  <button key={i.id} type="button" role="option" aria-selected={on}
                    className={`lc-sig__it${on ? ' is-on' : ''}`} onClick={() => toggleTag(i)}>
                    {/* the CHECKBOX is the affordance — this is a multi-select, and a row that
                        only reveals its state after you click it reads as a menu, not a picker */}
                    <span className="lc-sig__box" aria-hidden="true">{on ? <Icon name="check" size={12} /> : null}</span>
                    <span className="lc-sig__main">
                      <span className="lc-sig__top">
                        {/* the initiative CODE, which the old row dropped entirely — it is the
                            identifier a PM actually refers to (INI-204), and the reason to show
                            a code at all is that names are long and get truncated */}
                        {i.human_id ? <span className="lc-sig__code">{i.human_id}</span> : null}
                        <span className="lc-sig__name">{i.name}</span>
                      </span>
                      <span className="lc-sig__meta">
                        {/* stage as a real PILL with its dot, not a bare coloured word that read
                            as a hyperlink and disagreed in weight from row to row */}
                        <span className="lc-sig__stage" style={{ '--sg': stageColor }}>
                          <i /><span>{stage}</span>
                        </span>
                        {product ? <span className="lc-sig__prod">{product}</span> : null}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            {/* A real footer: what is attached, and a way to finish. The old one was a single line
                of grey text ("3 attached — click again to remove") with no way out except clicking
                into the page, which is why the flow felt unfinished. */}
            <div className="lc-sig__foot">
              <span className="lc-sig__count">
                {tags.length
                  ? `${tags.length} initiative${tags.length === 1 ? '' : 's'} attached`
                  : 'Select one or more initiatives'}
              </span>
              <button type="button" className="lc-sig__done" onClick={closeTagModal}>Done</button>
            </div>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}
