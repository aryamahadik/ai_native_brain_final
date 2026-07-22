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

// one layout for every picker tab — see the note at the tab row
const PICKER_TAB = {
  flex: 1,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 5,
  padding: '8px 0',
  cursor: 'pointer',
  fontSize: 'var(--t-xs)',
  lineHeight: 1,
};

export default function ExpressionPicker({ mode = 'full', onPick, onClose, anchorStyle, triggerRef }) {
  const [tab, setTab] = useState('emoji');
  const ref = useRef(null);

  useEffect(() => {
    /* The click-away must IGNORE the button that opened the picker. It didn't, and that is why
       clicking the emoji icon a second time never closed it: `mousedown` on the trigger ran this
       handler and closed the picker, then the trigger's own `click` fired `setPicker(p => !p)` on
       the now-false state and opened it straight back up. Excluding the trigger lets its toggle
       be the single source of truth. */
    const onDoc = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      if (triggerRef && triggerRef.current && triggerRef.current.contains(e.target)) return;
      onClose && onClose();
    };
    const onEsc = (e) => { if (e.key === 'Escape') onClose && onClose(); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onEsc); };
  }, [onClose, triggerRef]);

  return (
    <div className="lc-picker card" ref={ref}
      style={{
        // The composer lives at the bottom of the chat pane. Opening below it used to
        // render the picker off-canvas, visually tearing the whole Live Chat layout.
        // Default to a bounded drop-up; reaction pickers can still pass their own
        // `anchorStyle` (also a drop-up) without changing behavior.
        // LEFT-anchored: the emoji button sits in the composer's LEFT control group (attach ·
        // mention · emoji), but this was still pinned `right:0` from when the button lived on the
        // far right — so the panel opened at the opposite end of the bar from the icon that
        // summoned it. A reaction picker still passes its own `anchorStyle` and is unaffected.
        position: 'absolute', bottom: 'calc(100% + 8px)', top: 'auto', left: 0, right: 'auto',
        // 360×380 was most of the message column — a picker that covered the conversation you
        // were reacting to. Slack's is ~300×320 and Discord's ~320×380; this sits with them, and
        // the grid below reflows to it (the emoji cells are auto-fill, not a fixed column count).
        width: 'min(304px, calc(100vw - 32px))', height: 'min(324px, calc(100vh - 160px))',
        display: 'flex', flexDirection: 'column', boxShadow: 'var(--shadow-pop)', zIndex: 120, overflow: 'hidden',
        ...anchorStyle,
      }}
      onClick={(e) => e.stopPropagation()}>
      {/* All three tabs share ONE style object. Emoji was the only one laid out as a centred flex
          box (it has an icon); GIF and Stickers relied on `text-align:center` alone, so their
          labels sat differently within the same row — the mis-alignment you can see between them.
          One object = they cannot drift apart again. */}
      {mode === 'full' && (
        <div className="row" style={{ flex: 'none', borderBottom: '1px solid var(--hairline)' }}>
          {[
            { id: 'emoji', label: 'Emoji', icon: 'smiley' },
            { id: 'gif', label: 'GIF', icon: null },
            { id: 'sticker', label: 'Stickers', icon: null },
          ].map((t) => (
            <div
              key={t.id}
              className={`tab${tab === t.id ? ' tab--active' : ''}`}
              style={PICKER_TAB}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
            >
              {t.icon ? <Icon name={t.icon} size={17} /> : null}
              {t.label}
            </div>
          ))}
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

  const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 2 };
  const btnStyle = { fontSize: 19, background: 'transparent', border: 0, borderRadius: 'var(--r-sm)', cursor: 'pointer', padding: 4, lineHeight: 1 };

  return (
    <>
      {/* the search ROW owns its own padding + divider — an outer bordered box would double it */}
      <div style={{ flex: 'none' }}>
        <div className="lc-pick__search">
          <Icon name="search" size={14} />
          <input autoFocus placeholder="Search emoji" value={q} onChange={(e) => setQ(e.target.value)} />
          {q ? <button type="button" className="lc-pick__clear" aria-label="Clear" onClick={() => setQ('')}><Icon name="x" size={11} /></button> : null}
        </div>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: 8 }} ref={bodyRef}>
        {results ? (
          <div style={gridStyle}>
            {results.map((e, i) => (
              <button key={e.char + i} style={btnStyle} title={e.name} onClick={() => onPick(applySkin(e.char, mod))}>{applySkin(e.char, mod)}</button>
            ))}
            {!results.length && <div className="faint" style={{ fontSize: 'var(--t-xs)', gridColumn: '1 / -1', padding: 8 }}>No emoji found</div>}
          </div>
        ) : (
          <>
            <div className="eyebrow" style={{ margin: '4px 0' }}>Frequently used</div>
            <div style={gridStyle}>
              {FREQUENT_DEFAULT.map((c, i) => (
                <button key={`f${i}`} style={btnStyle} onClick={() => onPick(applySkin(c, mod))}>{applySkin(c, mod)}</button>
              ))}
            </div>
            {EMOJI_CATEGORIES.map((c) => (
              <div key={c.id} data-cat={c.id}>
                <div className="eyebrow" style={{ margin: '10px 0 4px' }}>{c.label}</div>
                <div style={gridStyle}>
                  {c.emojis.map((e, i) => (
                    <button key={e.char + i} style={btnStyle} title={e.name} onClick={() => onPick(applySkin(e.char, mod))}>{applySkin(e.char, mod)}</button>
                  ))}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="row gap1" style={{ flex: 'none', padding: '4px 8px', borderTop: '1px solid var(--hairline)' }}>
        {SKIN_TONES.map((s) => (
          <button key={s.id} style={{ ...btnStyle, fontSize: 15, opacity: skin === s.id ? 1 : 0.55 }} title={s.label}
            onClick={() => setSkin(s.id)}>
            {s.mod ? `👋${s.mod}` : '👋'}
          </button>
        ))}
      </div>
      <div className="row gap1" style={{ flex: 'none', padding: '4px 8px', borderTop: '1px solid var(--hairline)', overflowX: 'auto' }}>
        {EMOJI_CATEGORIES.map((c) => (
          <button key={c.id} style={{ ...btnStyle, fontSize: 15, opacity: cat === c.id ? 1 : 0.55 }} title={c.label} onClick={() => jump(c.id)}>{c.icon}</button>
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
      {/* the search ROW owns its own padding + divider — an outer bordered box would double it */}
      <div style={{ flex: 'none' }}>
        <div className="lc-pick__search">
          <Icon name="search" size={14} />
          <input autoFocus placeholder="Search Tenor / Giphy" value={q} onChange={(e) => setQ(e.target.value)} />
          {q ? <button type="button" className="lc-pick__clear" aria-label="Clear" onClick={() => setQ('')}><Icon name="x" size={11} /></button> : null}
        </div>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
        {note && <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: 8 }}>{note}</div>}
        {loading && !items.length && <div className="row center" style={{ padding: 20 }}><div className="thinking"><i /><i /><i /></div></div>}
        <div style={{ columnCount: 2, columnGap: 6 }}>
          {items.map((g, i) => (
            <img key={g.id || i} src={g.preview || g.url} alt="" loading="lazy"
              style={{ width: '100%', display: 'block', marginBottom: 6, borderRadius: 'var(--r-sm)', cursor: 'pointer', breakInside: 'avoid' }}
              onClick={() => onPick(g)} />
          ))}
        </div>
        {!loading && !items.length && !note && <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: 8 }}>No GIFs found</div>}
      </div>
    </>
  );
}

function StickerTab({ onPick }) {
  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
      {STICKER_PACKS.map((p) => (
        <div key={p.id}>
          <div className="eyebrow" style={{ margin: '6px 0 4px' }}>{p.name}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
            {p.stickers.map((s) => (
              <button key={s.id} style={{ fontSize: 30, background: 'transparent', border: 0, borderRadius: 'var(--r-sm)', cursor: 'pointer', padding: 4 }} title={s.name} onClick={() => onPick(s)}>{s.char}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
