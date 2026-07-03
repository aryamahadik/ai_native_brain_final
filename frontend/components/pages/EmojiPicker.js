'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import GROUPS from 'unicode-emoji-json/data-by-group.json';
import { Icon } from '@/components/atmos-ui';

const CAT_ICON = {
  'Smileys & Emotion': '😀', 'People & Body': '👋', 'Animals & Nature': '🐻', 'Food & Drink': '🍔',
  'Travel & Places': '✈️', 'Activities': '⚽', 'Objects': '💡', 'Symbols': '❤️', 'Flags': '🏳️',
};
const RECENT_KEY = 'pg_emoji_recent';
const ALL = GROUPS.flatMap((g) => g.emojis.map((e) => ({ emoji: e.emoji, name: e.name, slug: e.slug })));

export default function EmojiPicker({ onPick, onRemove, onClose }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(GROUPS[0].name);
  const [recent, setRecent] = useState([]);
  const ref = useRef(null);

  useEffect(() => { try { setRecent(JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')); } catch { /* ignore */ } }, []);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose && onClose(); };
    const k = (e) => { if (e.key === 'Escape') onClose && onClose(); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [onClose]);

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (term) return ALL.filter((e) => e.name.includes(term) || e.slug.includes(term)).slice(0, 280);
    return (GROUPS.find((g) => g.name === cat) || GROUPS[0]).emojis.map((e) => ({ emoji: e.emoji, name: e.name }));
  }, [q, cat]);

  const pick = (emoji) => {
    onPick(emoji);
    setRecent((prev) => { const next = [emoji, ...prev.filter((x) => x !== emoji)].slice(0, 24); try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ } return next; });
  };

  return (
    <div className="menu" style={{ width: 300, padding: 0 }} ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      <div className="row gap2 between" style={{ padding: '8px 10px', borderBottom: '1px solid var(--hairline)' }}>
        <span className="row gap1 grow" style={{ minWidth: 0 }}>
          <Icon name="search" size={13} />
          <input className="input" style={{ border: 0, background: 'none', width: '100%', padding: '2px 0' }} autoFocus placeholder="Search all emoji…" value={q} onChange={(e) => setQ(e.target.value)} />
        </span>
        {onRemove ? <button type="button" className="faint" style={{ border: 0, background: 'none', cursor: 'pointer', fontSize: 'var(--t-xs)', flex: 'none' }} onClick={onRemove} title="Remove icon">Remove</button> : null}
      </div>
      <div style={{ padding: '8px 10px', maxHeight: 260, overflowY: 'auto' }}>
        {!q && recent.length ? (
          <>
            <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 6 }}>Recent</div>
            <div className="row gap1 wrap" style={{ marginBottom: 10 }}>
              {recent.map((e, i) => (
                <button type="button" key={`r${i}`} style={{ border: 0, background: 'none', cursor: 'pointer', fontSize: 19, padding: 4, borderRadius: 'var(--r-sm)' }} onClick={() => pick(e)}>{e}</button>
              ))}
            </div>
          </>
        ) : null}
        <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 6 }}>{q ? 'Results' : cat}</div>
        {results.length ? (
          <div className="row gap1 wrap">
            {results.map((e, i) => (
              <button type="button" key={i} style={{ border: 0, background: 'none', cursor: 'pointer', fontSize: 19, padding: 4, borderRadius: 'var(--r-sm)' }} title={e.name} onClick={() => pick(e.emoji)}>{e.emoji}</button>
            ))}
          </div>
        ) : <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '6px 0' }}>No emoji found</div>}
      </div>
      {!q ? (
        <div className="row gap1" style={{ padding: '6px 8px', borderTop: '1px solid var(--hairline)', overflowX: 'auto' }}>
          {GROUPS.map((g) => (
            <button type="button" key={g.name} style={{ border: 0, background: g.name === cat ? 'var(--fill)' : 'none', cursor: 'pointer', fontSize: 16, padding: 5, borderRadius: 'var(--r-sm)', flex: 'none' }} title={g.name} onClick={() => { setCat(g.name); }}>{CAT_ICON[g.name]}</button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
