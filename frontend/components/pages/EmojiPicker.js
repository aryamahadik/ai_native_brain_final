'use client';

/* EmojiPicker — a Notion-style full emoji picker (all 1900+ Unicode emojis, every Android/iOS emoji),
   searchable, category tabs, recent list. Themed with our design tokens. */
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
    <div className="pg-emojipick" ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      <div className="pg-emojipick-top">
        <span className="search pg-emojipick-search-wrap"><Icon name="search" size={13} /><input className="input" autoFocus placeholder="Search all emoji…" value={q} onChange={(e) => setQ(e.target.value)} /></span>
        {onRemove ? <button type="button" className="btn btn--ghost btn--sm pg-emojipick-remove" onClick={onRemove} title="Remove icon">Remove</button> : null}
      </div>
      <div className="pg-emojipick-scroll">
        {!q && recent.length ? (
          <>
            <div className="pg-emojipick-secttl">Recent</div>
            <div className="pg-emojipick-grid">{recent.map((e, i) => <button type="button" key={`r${i}`} className="pg-emojipick-cell" onClick={() => pick(e)}>{e}</button>)}</div>
          </>
        ) : null}
        <div className="pg-emojipick-secttl">{q ? 'Results' : cat}</div>
        {results.length ? (
          <div className="pg-emojipick-grid">{results.map((e, i) => <button type="button" key={i} className="pg-emojipick-cell" title={e.name} onClick={() => pick(e.emoji)}>{e.emoji}</button>)}</div>
        ) : <div className="pg-emojipick-empty">No emoji found</div>}
      </div>
      {!q ? (
        <div className="pg-emojipick-cats">
          {GROUPS.map((g) => <button type="button" key={g.name} className={`pg-emojipick-cat${cat === g.name ? ' on' : ''}`} title={g.name} onClick={() => { setCat(g.name); }}>{CAT_ICON[g.name]}</button>)}
        </div>
      ) : null}
    </div>
  );
}
