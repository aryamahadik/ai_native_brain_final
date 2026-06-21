'use client';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { EMOJI_CATEGORIES, ALL_EMOJI, searchEmoji, SKIN_TONES, FREQUENT_DEFAULT } from './emojiData';
import { STICKER_PACKS } from './stickers';
import { searchGifs } from '@/lib/livechatApi';
import Icon from './icons';

// emoji that support a Fitzpatrick skin-tone modifier (hands/people gestures)
const SUPPORTS_SKIN = new Set('👋✋🤚🖐✊👊🤛🤜👏🙌👐🤲🙏✍💪👈👉👆👇☝✌🤞🫰🤟🤘🤙👍👎🫶🫳🫴🫱🫲🤏👌🖕🦵🦶👂👃👶🧒👦👧🧑👨👩'.split(''));

function applySkin(char, mod) {
  if (!mod) return char;
  const base = char.replace(/️/g, '');
  return SUPPORTS_SKIN.has(base[0]) ? base + mod : char;
}

export default function ExpressionPicker({ mode = 'full', onPick, onClose, anchorStyle }) {
  const [tab, setTab] = useState('emoji');
  const ref = useRef(null);

  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose && onClose(); };
    const onEsc = (e) => { if (e.key === 'Escape') onClose && onClose(); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onEsc); };
  }, [onClose]);

  return (
    <div className="lc-picker" ref={ref} style={anchorStyle} onClick={(e) => e.stopPropagation()}>
      {mode === 'full' && (
        <div className="lc-picker-tabs">
          <div className={`lc-picker-tab ${tab === 'emoji' ? 'lc-active' : ''}`} onClick={() => setTab('emoji')}><Icon name="smiley" size={17} /> Emoji</div>
          <div className={`lc-picker-tab ${tab === 'gif' ? 'lc-active' : ''}`} onClick={() => setTab('gif')}>GIF</div>
          <div className={`lc-picker-tab ${tab === 'sticker' ? 'lc-active' : ''}`} onClick={() => setTab('sticker')}>Stickers</div>
        </div>
      )}
      {tab === 'emoji' && <EmojiTab onPick={(char) => onPick({ kind: 'emoji', char })} />}
      {tab === 'gif' && <GifTab onPick={(gif) => onPick({ kind: 'gif', gif })} />}
      {tab === 'sticker' && <StickerTab onPick={(s) => onPick({ kind: 'sticker', sticker: s })} />}
    </div>
  );
}

function EmojiTab({ onPick }) {
  const [q, setQ] = useState('');
  const [skin, setSkin] = useState('default');
  const [cat, setCat] = useState('smileys');
  const bodyRef = useRef(null);
  const mod = (SKIN_TONES.find((s) => s.id === skin) || {}).mod || '';
  const results = q.trim() ? searchEmoji(q, 120) : null;

  const jump = (id) => {
    setCat(id);
    const el = bodyRef.current && bodyRef.current.querySelector(`[data-cat="${id}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <>
      <div className="lc-picker-search">
        <input autoFocus placeholder="Search emoji" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="lc-picker-body" ref={bodyRef}>
        {results ? (
          <div className="lc-emoji-grid">
            {results.map((e, i) => (
              <button key={e.char + i} className="lc-emoji-btn" title={e.name} onClick={() => onPick(applySkin(e.char, mod))}>{applySkin(e.char, mod)}</button>
            ))}
            {!results.length && <div className="lc-picker-note">No emoji found</div>}
          </div>
        ) : (
          <>
            <div className="lc-emoji-section-label">Frequently used</div>
            <div className="lc-emoji-grid">
              {FREQUENT_DEFAULT.map((c, i) => (
                <button key={`f${i}`} className="lc-emoji-btn" onClick={() => onPick(applySkin(c, mod))}>{applySkin(c, mod)}</button>
              ))}
            </div>
            {EMOJI_CATEGORIES.map((c) => (
              <div key={c.id} data-cat={c.id}>
                <div className="lc-emoji-section-label">{c.label}</div>
                <div className="lc-emoji-grid">
                  {c.emojis.map((e, i) => (
                    <button key={e.char + i} className="lc-emoji-btn" title={e.name} onClick={() => onPick(applySkin(e.char, mod))}>{applySkin(e.char, mod)}</button>
                  ))}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="lc-skinrow">
        {SKIN_TONES.map((s) => (
          <button key={s.id} className={`lc-skin ${skin === s.id ? 'lc-active' : ''}`} title={s.label}
            onClick={() => setSkin(s.id)} style={{ background: s.mod ? undefined : 'var(--lc-sidebar)' }}>
            {s.mod ? `👋${s.mod}` : '👋'}
          </button>
        ))}
      </div>
      <div className="lc-emoji-catrail">
        {EMOJI_CATEGORIES.map((c) => (
          <button key={c.id} className={`lc-emoji-cat ${cat === c.id ? 'lc-active' : ''}`} title={c.label} onClick={() => jump(c.id)}>{c.icon}</button>
        ))}
      </div>
    </>
  );
}

function GifTab({ onPick }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const tRef = useRef(null);

  const load = useCallback(async (query) => {
    setLoading(true);
    try {
      const d = await searchGifs(query || '');
      setItems(d.results || []);
      setNote(d.configured ? '' : (d.note || ''));
    } catch (e) { setItems([]); setNote('GIF search unavailable'); }
    setLoading(false);
  }, []);

  useEffect(() => { load(''); }, [load]);
  useEffect(() => {
    if (tRef.current) clearTimeout(tRef.current);
    tRef.current = setTimeout(() => load(q), 350);
    return () => tRef.current && clearTimeout(tRef.current);
  }, [q, load]);

  return (
    <>
      <div className="lc-picker-search">
        <input autoFocus placeholder="Search Tenor / Giphy" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="lc-picker-body">
        {note && <div className="lc-picker-note">{note}</div>}
        {loading && !items.length && <div className="lc-loading"><div className="lc-spinner" /></div>}
        <div className="lc-gif-grid">
          {items.map((g, i) => (
            <img key={i} className="lc-gif" src={g.preview || g.url} alt={g.name || 'gif'} loading="lazy"
              onClick={() => onPick(g)} />
          ))}
        </div>
        {!loading && !items.length && !note && <div className="lc-picker-note">No GIFs found</div>}
      </div>
    </>
  );
}

function StickerTab({ onPick }) {
  return (
    <div className="lc-picker-body" style={{ paddingTop: 8 }}>
      {STICKER_PACKS.map((p) => (
        <div key={p.id}>
          <div className="lc-emoji-section-label">{p.name}</div>
          <div className="lc-sticker-grid">
            {p.stickers.map((s) => (
              <button key={s.id} className="lc-sticker-cell" title={s.name} onClick={() => onPick(s)}>{s.char}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
