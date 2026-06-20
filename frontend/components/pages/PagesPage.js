'use client';

/*
  Pages — a Notion-like workspace section. A left rail lists the workspace's pages; the main area is the
  block editor (PageEditor). Pages are stored as a block tree in ArcadeDB (per-workspace), NOT as files.
*/

import { useState, useEffect, useCallback, useRef } from 'react';
import { listPages, createPage, deletePage } from '@/lib/pagesApi';
import PageEditor from './PageEditor';
import './pages.css';

function Ic({ d, size = 16 }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
}
const I = {
  plus: <path d="M12 5v14M5 12h14" />,
  doc: <path d="M7 3h7l5 5v13H7zM14 3v5h5" />,
  trash: <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" />,
  search: <g><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></g>,
};

export default function PagesPage() {
  const [pages, setPages] = useState(null);  // null = loading
  const [err, setErr] = useState(null);
  const [active, setActive] = useState(null);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);   // synchronous guard (the `creating` state guard has a TOCTOU gap)

  const load = useCallback(() => {
    let live = true;
    setErr(null);
    listPages().then((ps) => {
      if (!live) return;
      setPages(ps);
      setActive((cur) => cur || (ps[0] ? ps[0].id : null));
    }).catch((e) => { if (live) setErr(e.message || 'Could not load pages'); });
    return () => { live = false; };
  }, []);
  useEffect(() => load(), [load]);

  const onNew = async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    try {
      const p = await createPage({ title: '' });
      setPages((prev) => ((prev || []).some((x) => x.id === p.id) ? prev : [p, ...(prev || [])]));
      setActive(p.id);
    } catch (e) { setErr(e.message || 'Could not create the page'); }
    finally { creatingRef.current = false; setCreating(false); }
  };

  const onDelete = async (id, e) => {
    e?.stopPropagation();
    setPages((prev) => (prev || []).filter((p) => p.id !== id));
    if (active === id) setActive((prev) => { const rest = (pages || []).filter((p) => p.id !== id); return rest[0] ? rest[0].id : null; });
    try { await deletePage(id); } catch { load(); }
  };

  // editor pushed new title/icon → reflect in the rail
  const onMeta = useCallback((p) => {
    if (!p) return;
    setPages((prev) => (prev || []).map((x) => (x.id === p.id ? { ...x, title: p.title, icon: p.icon, visibility: p.visibility, updated_at: p.updated_at } : x)));
  }, []);

  const filtered = (pages || []).filter((p) => !q || (p.title || 'Untitled').toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="pg-page">
      <aside className="pg-rail">
        <div className="pg-rail-top">
          <span className="pg-rail-title">Pages</span>
          <button className="pg-new" onClick={onNew} disabled={creating} title="New page"><Ic d={I.plus} size={16} /></button>
        </div>
        <div className="pg-rail-search">
          <Ic d={I.search} size={14} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages" />
        </div>
        <div className="pg-rail-list">
          {pages === null ? (
            [...Array(4)].map((_, i) => <div key={i} className="pg-rail-skel" />)
          ) : filtered.length === 0 ? (
            <div className="pg-rail-empty">{q ? 'No matching pages' : 'No pages yet'}</div>
          ) : (
            filtered.map((p) => (
              <button key={p.id} className={`pg-rail-item${active === p.id ? ' on' : ''}`} onClick={() => setActive(p.id)}>
                <span className="pg-rail-ic">{p.icon || '📄'}</span>
                <span className="pg-rail-name">{p.title || 'Untitled'}</span>
                {p.visibility === 'private' ? <span className="pg-rail-lock" title="Private — only you">🔒</span> : null}
                <span className="pg-rail-del" role="button" tabIndex={-1} title="Delete page"
                  onClick={(e) => onDelete(p.id, e)}><Ic d={I.trash} size={13} /></span>
              </button>
            ))
          )}
        </div>
        <button className="pg-new-wide" onClick={onNew} disabled={creating}><Ic d={I.plus} size={15} /> New page</button>
      </aside>

      <main className="pg-main">
        {err && <div className="pg-err" role="alert">{err}</div>}
        {active ? (
          <PageEditor key={active} pid={active} onMeta={onMeta} onDeleted={() => onDelete(active)} />
        ) : (
          <div className="pg-blank">
            <div className="pg-blank-ic"><Ic d={I.doc} size={26} /></div>
            <div className="pg-blank-title">Your pages live here</div>
            <p>Create a page and write like in Notion — headings, lists, to-dos, tables and more. Everything is stored as structured blocks, not files.</p>
            <button className="pg-blank-btn" onClick={onNew}><Ic d={I.plus} size={15} /> New page</button>
          </div>
        )}
      </main>
    </div>
  );
}
