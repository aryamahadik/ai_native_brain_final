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
    <div className="lc-picker" ref={ref}  onClick={(e) => e.stopPropagation()}>
      {mode === 'full' && (
        <div >
          <div  onClick={() => setTab('emoji')}><Icon name="smiley" size={17} /> Emoji</div>
          <div  onClick={() => setTab('gif')}>GIF</div>
          <div  onClick={() => setTab('sticker')}>Stickers</div>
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
      <div >
        <input autoFocus placeholder="Search emoji" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div  ref={bodyRef}>
        {results ? (
          <div >
            {results.map((e, i) => (
              <button key={e.char + i}  title={e.name} onClick={() => onPick(applySkin(e.char, mod))}>{applySkin(e.char, mod)}</button>
            ))}
            {!results.length && <div >No emoji found</div>}
          </div>
        ) : (
          <>
            <div >Frequently used</div>
            <div >
              {FREQUENT_DEFAULT.map((c, i) => (
                <button key={`f${i}`}  onClick={() => onPick(applySkin(c, mod))}>{applySkin(c, mod)}</button>
              ))}
            </div>
            {EMOJI_CATEGORIES.map((c) => (
              <div key={c.id} data-cat={c.id}>
                <div >{c.label}</div>
                <div >
                  {c.emojis.map((e, i) => (
                    <button key={e.char + i}  title={e.name} onClick={() => onPick(applySkin(e.char, mod))}>{applySkin(e.char, mod)}</button>
                  ))}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
      <div >
        {SKIN_TONES.map((s) => (
          <button key={s.id}  title={s.label}
            onClick={() => setSkin(s.id)} >
            {s.mod ? `👋${s.mod}` : '👋'}
          </button>
        ))}
      </div>
      <div >
        {EMOJI_CATEGORIES.map((c) => (
          <button key={c.id}  title={c.label} onClick={() => jump(c.id)}>{c.icon}</button>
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
      <div >
        <input autoFocus placeholder="Search Tenor / Giphy" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div >
        {note && <div >{note}</div>}
        {loading && !items.length && <div ><div  /></div>}
        <div >
          {items.map((g, i) => (
            <></>
          ))}
        </div>
        {!loading && !items.length && !note && <div >No GIFs found</div>}
      </div>
    </>
  );
}

function StickerTab({ onPick }) {
  return (
    <div  >
      {STICKER_PACKS.map((p) => (
        <div key={p.id}>
          <div >{p.name}</div>
          <div >
            {p.stickers.map((s) => (
              <button key={s.id}  title={s.name} onClick={() => onPick(s)}>{s.char}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
