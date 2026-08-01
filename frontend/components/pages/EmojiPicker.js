'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import GROUPS from 'unicode-emoji-json/data-by-group.json';
import { Icon } from '@/components/atmos-ui';
import { WorkspaceLogo } from '@/lib/workspaceLogos';

const CAT_ICON = {
  'Smileys & Emotion': '😀', 'People & Body': '👋', 'Animals & Nature': '🐻', 'Food & Drink': '🍔',
  'Travel & Places': '✈️', 'Activities': '⚽', 'Objects': '💡', 'Symbols': '❤️', 'Flags': '🏳️',
};
const RECENT_KEY = 'pg_emoji_recent';
const ALL = GROUPS.flatMap((g) => g.emojis.map((e) => ({ emoji: e.emoji, name: e.name, slug: e.slug })));

/* The picker offers three KINDS of page icon, not just emoji: an emoji, an uploaded logo, or the
   workspace's own mark. `onUpload(file)` is supplied by the caller (it needs the page id to store the
   asset) and resolves to the stored URL; `workspace` is {logo, slug, name} for the company option.
   Both are OPTIONAL — without them the picker is exactly the emoji picker it has always been, which
   is what the other call sites (block icons) still want. */
export default function EmojiPicker({ onPick, onRemove, onClose, onUpload, workspace }) {
  const canUpload = typeof onUpload === 'function';
  const wsLogo = workspace && workspace.logo;
  const [tab, setTab] = useState('emoji');          // emoji | upload
  const [busy, setBusy] = useState(false);
  const [upErr, setUpErr] = useState('');
  const fileRef = useRef(null);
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

  /* Store the file as a page ASSET and hand back an "img:<url>" icon. Errors are shown in the picker
     rather than thrown, because the picker is a popover — a rejected upload must not close it. */
  const upload = async (file) => {
    if (!file || !canUpload) return;
    if (!/^image\//.test(file.type || '')) { setUpErr('That file is not an image.'); return; }
    if (file.size > 4 * 1024 * 1024) { setUpErr('Images must be under 4 MB.'); return; }
    setUpErr(''); setBusy(true);
    try {
      const url = await onUpload(file);
      if (url) onPick(`img:${url}`);
      else setUpErr('Upload failed.');
    } catch (e) {
      setUpErr((e && e.message) || 'Upload failed.');
    } finally { setBusy(false); }
  };

  const pick = (emoji) => {
    onPick(emoji);
    setRecent((prev) => { const next = [emoji, ...prev.filter((x) => x !== emoji)].slice(0, 24); try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ } return next; });
  };

  return (
    <div className="menu" style={{ width: 300, padding: 0 }} ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      {canUpload ? (
        <div className="row gap1" style={{ padding: '6px 8px 0' }}>
          {[['emoji', 'Emoji'], ['upload', 'Upload']].map(([id, label]) => (
            <button
              type="button" key={id}
              className={tab === id ? 'pg-icontab pg-icontab--on' : 'pg-icontab'}
              onClick={() => { setTab(id); setUpErr(''); }}
            >{label}</button>
          ))}
        </div>
      ) : null}
      {tab === 'upload' ? (
        <div style={{ padding: '10px' }}>
          {/* THE COMPANY LOGO — offered first, because "use our logo" is the common case and it needs
              no upload at all: it reuses the workspace mark the app already shows everywhere. */}
          {wsLogo ? (
            <>
              <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 6 }}>Company logo</div>
              <button
                type="button" className="pg-iconopt"
                onClick={() => onPick(`logo:${wsLogo}`)}
                title="Use the workspace logo"
              >
                <WorkspaceLogo id={wsLogo} seed={(workspace && (workspace.slug || workspace.name)) || ''} size={30} rounded />
                <span className="grow" style={{ textAlign: 'left' }}>{(workspace && workspace.name) || 'Workspace'} logo</span>
              </button>
            </>
          ) : null}
          <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', margin: '12px 0 6px' }}>Upload an image</div>
          <input
            ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files && e.target.files[0]; if (e.target) e.target.value = ''; upload(f); }}
          />
          <button type="button" className="pg-iconopt" disabled={busy} onClick={() => fileRef.current && fileRef.current.click()}>
            <span style={{ fontSize: 18 }}>🖼</span>
            <span className="grow" style={{ textAlign: 'left' }}>{busy ? 'Uploading…' : 'Choose an image…'}</span>
          </button>
          <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 8 }}>PNG, JPG or SVG · up to 4 MB · square works best</div>
          {upErr ? <div style={{ color: 'var(--danger)', fontSize: 'var(--t-xs)', marginTop: 6 }}>{upErr}</div> : null}
          {onRemove ? (
            <button type="button" className="pg-iconopt" style={{ marginTop: 10 }} onClick={onRemove}>
              <span style={{ fontSize: 15 }}>✕</span><span className="grow" style={{ textAlign: 'left' }}>Remove icon</span>
            </button>
          ) : null}
        </div>
      ) : (<>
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
      </>)}
    </div>
  );
}
