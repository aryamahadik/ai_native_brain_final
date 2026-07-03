'use client';

/*
  Pages — a Notion-like workspace section. A left rail shows a NESTED tree of FOLDERS and pages
  (parent_id hierarchy, expand/collapse, add sub-items, VS-Code-style drag-and-drop to move items
  between folders); the main area is the block editor (PageEditor). A FOLDER is a page with
  is_folder=true (a pure container, no document). A pinned 'Transcript' folder sits at the bottom.
  Folder icons are customizable via an emoji picker. Pages are stored as block trees in ArcadeDB.
*/

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { listPages, createPage, deletePage, saveBlocks, updatePageMeta, getTranscriptFolder, getInitiativesFolder, movePage } from '@/lib/pagesApi';
import { listInitiatives } from '@/lib/initiativesApi';
import { confirmDialog } from '@/lib/notify';
import PageEditor from './PageEditor';
import EmojiPicker from './EmojiPicker';
import Dropdown from '@/components/ui/Dropdown';
import { Button, IconButton, Icon, Search, Spinner, EmptyState } from '@/components/atmos-ui';
import { PAGE_TEMPLATES } from './pageTemplates';
import './pages.css';

// A portaled popover that positions itself against an anchor rect and ALWAYS stays in the viewport:
// it opens below the anchor by default, but FLIPS above when there's no room below (e.g. the
// bottom-pinned Transcript folder, whose menu/emoji-picker would otherwise render off-screen), and
// clamps horizontally. Renders hidden until measured so there's no flash at the origin.
function Floating({ anchor, className = '', role, zIndex = 250, gap = 4, onDismiss, children }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return undefined;
    const place = () => {
      const h = el.offsetHeight, w = el.offsetWidth;
      const vw = window.innerWidth, vh = window.innerHeight, pad = 8;
      let top;
      if (anchor.bottom + gap + h <= vh - pad) top = anchor.bottom + gap;        // below (preferred)
      else if (anchor.top - gap - h >= pad) top = anchor.top - gap - h;          // flip above the anchor
      else top = Math.max(pad, vh - h - pad);                                    // too tall both ways → clamp
      const left = Math.max(pad, Math.min(anchor.x, vw - w - pad));              // clamp into the viewport
      setPos({ top, left });
    };
    place();
    // re-pin when the popover's OWN height changes (e.g. the emoji picker's category row toggles as
    // the user types) — a flipped-above popover is bottom-pinned to its height, so it must re-place
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', place);
    // the anchor lives in a scrollable rail; once it scrolls away its captured coords are stale, so
    // dismiss (capture phase: scroll doesn't bubble) — but ignore scrolls INSIDE the popover (the grid)
    const onScroll = (e) => { if (!el.contains(e.target) && dismissRef.current) dismissRef.current(); };
    window.addEventListener('scroll', onScroll, true);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [anchor, gap]);
  // portal lands OUTSIDE the .atmos-ui root, so re-scope the atmos styles here
  return createPortal(
    <div className="atmos-ui" style={{ position: 'fixed', inset: 0, zIndex, pointerEvents: 'none' }}>
      <div
        ref={ref}
        className={className}
        role={role}
        style={{ position: 'fixed', top: pos ? pos.top : -9999, left: pos ? pos.left : -9999, visibility: pos ? 'visible' : 'hidden', pointerEvents: 'auto' }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

// the chooser shown from the pinned Initiatives folder: pick an initiative to MAP into a new dashboard page
function InitRailPicker({ onPick, busyId }) {
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    let alive = true;
    listInitiatives()
      .then((r) => { if (alive) setItems((r.items || []).map((i) => ({ id: i.id, label: i.name || 'Untitled initiative', sub: i.stage || '', signals: i.signals }))); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, []);
  const filtered = (items || []).filter((it) => it.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="menu menu--search">
      <div className="menu__search">
        <Icon name="target" size={13} />
        <input className="menu__sinput" autoFocus placeholder="Search initiatives…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="menu__list">
        {items === null ? <div className="menu__item muted">Loading…</div>
          : filtered.length === 0 ? <div className="menu__item muted" style={{ cursor: 'default' }}>No initiatives yet. Create one from a completed investigation in the Initiatives section.</div>
            : filtered.map((it) => (
              <div key={it.id} className="menu__item" role="button" aria-disabled={!!busyId}
                onClick={() => !busyId && onPick(it)}>
                <Icon name="target" size={14} />
                <span className="menu__item-t">
                  <span>{it.label}</span>
                  <span className="menu__item-sub" style={{ display: 'block' }}>{it.sub || 'initiative'}{it.signals ? ` · ${(it.signals).toLocaleString()} signals` : ''}</span>
                </span>
                {busyId === it.id ? <Spinner size={13} /> : null}
              </div>
            ))}
      </div>
    </div>
  );
}

// page-list filters (by visibility + state)
const PAGE_FILTERS = [
  { value: 'all', label: 'All pages' },
  { value: 'public', label: '🌐 Public' },
  { value: 'private', label: '🔒 Private' },
  { value: 'verified', label: '✔ Verified' },
  { value: 'locked', label: '🔒 Locked' },
];
function matchesFilter(p, f) {
  if (f === 'all') return true;
  if (f === 'public') return (p.visibility || 'public') === 'public';
  if (f === 'private') return p.visibility === 'private';
  if (f === 'verified') return !!p.verified;
  if (f === 'locked') return !!p.locked;
  return true;
}

export default function PagesPage({ onNavigate }) {
  const [pages, setPages] = useState(null);  // null = loading; flat array, each has parent_id
  const [err, setErr] = useState(null);
  const [active, setActive] = useState(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [creating, setCreating] = useState(false);
  const [expanded, setExpanded] = useState(() => new Set());
  const [newMenu, setNewMenu] = useState(false);
  const [transcriptId, setTranscriptId] = useState(null);
  const [transcriptFolder, setTranscriptFolder] = useState(null);  // the pinned folder object (fallback if listPages raced)
  const [initiativesId, setInitiativesId] = useState(null);
  const [initiativesFolder, setInitiativesFolder] = useState(null);  // the pinned Initiatives folder object
  const [initPick, setInitPick] = useState(null);  // { x, top, bottom } anchor for the "add initiative" chooser
  const [initBusy, setInitBusy] = useState(null);  // id of the initiative currently being mapped into a page
  const [dragId, setDragId] = useState(null);      // item being dragged
  const [dropId, setDropId] = useState(null);      // item (or '__root__') being hovered as a drop target
  const [menu, setMenu] = useState(null);          // { id, x, top, bottom } anchor for the floating context menu
  const [iconPick, setIconPick] = useState(null);  // { id, x, top, bottom } anchor for the folder-icon emoji picker
  const [renaming, setRenaming] = useState(null);  // id of the item whose name is being edited inline
  const creatingRef = useRef(false);
  const dragRef = useRef(null);
  const newMenuRef = useRef(null);

  const load = useCallback(() => {
    let live = true; setErr(null);
    // ensure the pinned Transcript + Initiatives folders exist, then load the tree (which includes them)
    getTranscriptFolder().then((f) => { if (live && f) { setTranscriptId(f.id); setTranscriptFolder(f); } }).catch(() => {});
    getInitiativesFolder().then((f) => { if (live && f) { setInitiativesId(f.id); setInitiativesFolder(f); } }).catch(() => {});
    listPages().then((ps) => { if (!live) return; setPages(ps); setActive((cur) => cur || (ps.find((p) => !p.is_folder) || {}).id || null); })
      .catch((e) => { if (live) setErr(e.message || 'Could not load pages'); });
    return () => { live = false; };
  }, []);
  useEffect(() => load(), [load]);
  useEffect(() => {
    if (!newMenu) return undefined;
    const h = (e) => { if (newMenuRef.current && !newMenuRef.current.contains(e.target)) setNewMenu(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [newMenu]);
  useEffect(() => {
    if (!menu) return undefined;
    const h = (e) => { if (!e.target.closest || !e.target.closest('.pg-ctx')) setMenu(null); };
    const k = (e) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [menu]);
  useEffect(() => {
    if (!initPick) return undefined;
    const h = (e) => { if (!e.target.closest || !e.target.closest('.piv-railpick')) setInitPick(null); };
    const k = (e) => { if (e.key === 'Escape') setInitPick(null); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [initPick]);

  // open the "add initiative" chooser anchored to a row/button
  const openInitPick = useCallback((e) => {
    e.preventDefault(); e.stopPropagation(); setMenu(null);
    const r = (e.currentTarget.closest('.doctree__item') || e.currentTarget).getBoundingClientRect();
    setInitPick({ x: r.left, top: r.top, bottom: r.bottom });
  }, []);

  // map a chosen initiative into a NEW dashboard page inside the pinned Initiatives folder, then open it
  const addInitiativePage = useCallback(async (it) => {
    if (!initiativesId || initBusy) return;
    setInitBusy(it.id);
    try {
      const p = await createPage({ title: it.label || 'Initiative', icon: '🎯', parent_id: initiativesId });
      const blocks = [{ id: `b_${Math.random().toString(36).slice(2, 11)}`, type: 'initiative_view', ref_id: it.id, label: it.label || '' }];
      try { const res = await saveBlocks(p.id, blocks, p.rev || 0); if (res?.rev != null) p.rev = res.rev; } catch { /* keep page even if seed fails */ }
      setPages((prev) => ((prev || []).some((x) => x.id === p.id) ? prev : [p, ...(prev || [])]));
      setExpanded((s) => new Set([...s, initiativesId]));
      setActive(p.id);
      setInitPick(null);
    } catch (e) { setErr(e.message || 'Could not add the initiative'); }
    finally { setInitBusy(null); }
  }, [initiativesId, initBusy]);

  const updateLocal = useCallback((id, patch) => {
    setPages((prev) => (prev || []).map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }, []);

  // create a page or folder (optionally a child + from a template); seeds template blocks, opens it (pages only)
  const createWith = useCallback(async ({ parent_id = null, template = null, is_folder = false } = {}) => {
    if (creatingRef.current) return; creatingRef.current = true; setCreating(true); setNewMenu(false); setMenu(null);
    try {
      const tpl = template;
      const p = await createPage({ title: is_folder ? 'New folder' : (tpl?.title || ''), icon: is_folder ? '📁' : (tpl?.icon || ''), parent_id, is_folder });
      if (!is_folder && tpl && tpl.id !== 'blank') {
        const blocks = tpl.blocks();
        try { const res = await saveBlocks(p.id, blocks, p.rev || 0); if (res?.rev != null) p.rev = res.rev; } catch { /* keep */ }
      }
      setPages((prev) => ((prev || []).some((x) => x.id === p.id) ? prev : [p, ...(prev || [])]));
      if (parent_id) setExpanded((s) => new Set([...s, parent_id]));
      if (is_folder) { setExpanded((s) => new Set([...s, p.id])); setRenaming(p.id); }   // folder → inline-rename it
      else setActive(p.id);
    } catch (e) { setErr(e.message || 'Could not create'); }
    finally { creatingRef.current = false; setCreating(false); }
  }, []);

  // create a child of the current page WITHOUT navigating (for the inline sub-page block); returns the page
  const onCreateChild = useCallback(async (parent_id, title = '') => {
    try {
      const p = await createPage({ title, parent_id });
      setPages((prev) => ((prev || []).some((x) => x.id === p.id) ? prev : [...(prev || []), p]));
      setExpanded((s) => new Set([...s, parent_id]));
      return p;
    } catch (e) { setErr(e.message || 'Could not create the sub-page'); return null; }
  }, []);

  const onDelete = useCallback(async (id, e) => {
    e?.stopPropagation(); setMenu(null);
    if (id === transcriptId || id === initiativesId) return;   // the pinned folders can't be deleted
    const list0 = pages || [];
    const target = list0.find((p) => p.id === id);
    const kids = list0.filter((p) => p.parent_id === id);
    const noun = target?.is_folder ? 'folder' : 'page';
    if (kids.length || target?.is_folder) { const ok = await confirmDialog(`Delete this ${noun}${kids.length ? ` and its ${kids.length} item${kids.length > 1 ? 's' : ''}` : ''}?`, { title: `Delete ${noun}`, danger: true, confirmLabel: 'Delete' }); if (!ok) return; }
    const toRemove = new Set([id]); let changed = true;
    while (changed) { changed = false; for (const p of list0) { if (p.parent_id && toRemove.has(p.parent_id) && !toRemove.has(p.id)) { toRemove.add(p.id); changed = true; } } }
    setPages((prev) => (prev || []).filter((p) => !toRemove.has(p.id)));
    if (toRemove.has(active)) { const rest = list0.filter((p) => !toRemove.has(p.id) && !p.is_folder); setActive(rest[0] ? rest[0].id : null); }
    try { await deletePage(id); } catch { load(); }
  }, [pages, active, load, transcriptId, initiativesId]);

  const onMeta = useCallback((p) => {
    if (!p) return;
    setPages((prev) => (prev || []).map((x) => (x.id === p.id ? { ...x, title: p.title, icon: p.icon, visibility: p.visibility, parent_id: p.parent_id ?? x.parent_id, updated_at: p.updated_at } : x)));
  }, []);

  // Set a folder's visibility — the backend CASCADES it to everything inside (private folder → all
  // contents private). Reload so the whole subtree reflects the change.
  const onSetVisibility = useCallback(async (id, vis) => {
    setMenu(null);
    setPages((prev) => (prev || []).map((x) => (x.id === id ? { ...x, visibility: vis } : x)));
    try { await updatePageMeta(id, { visibility: vis }); } catch { /* ignore */ }
    load();
  }, [load]);

  // rename (inline) — commit a folder/page title
  const commitRename = useCallback(async (id, title) => {
    setRenaming(null);
    const t = (title || '').trim();
    const cur = (pages || []).find((p) => p.id === id);
    if (!cur || (cur.title || '') === t) return;
    updateLocal(id, { title: t });
    try { await updatePageMeta(id, { title: t }); } catch (e) { setErr(e.message || 'Could not rename'); }
  }, [pages, updateLocal]);

  // change icon
  const changeIcon = useCallback(async (id, icon) => {
    setIconPick(null);
    updateLocal(id, { icon: icon || '' });
    try { await updatePageMeta(id, { icon: icon || '' }); } catch (e) { setErr(e.message || 'Could not update icon'); }
  }, [updateLocal]);

  const list = pages || [];
  const byId = Object.fromEntries(list.map((p) => [p.id, p]));
  const childrenOf = (pid) => list.filter((p) => (p.parent_id || null) === pid);
  // is `id` inside the subtree of `ancestorId`? (for cycle-safe drag-and-drop)
  const isDescendant = (id, ancestorId) => { let cur = byId[id]; const seen = new Set(); while (cur && !seen.has(cur.id)) { if (cur.parent_id === ancestorId) return true; seen.add(cur.id); cur = cur.parent_id ? byId[cur.parent_id] : null; } return false; };

  // breadcrumb chain for the active page (root → active)
  const crumbs = [];
  { let cur = byId[active]; const seen = new Set(); while (cur && !seen.has(cur.id)) { seen.add(cur.id); crumbs.unshift({ id: cur.id, title: cur.title || 'Untitled', icon: cur.icon }); cur = cur.parent_id ? byId[cur.parent_id] : null; } }

  // search OR a non-"all" filter flattens the tree to matching pages; otherwise render the hierarchy
  const searching = q.trim().length > 0;
  const filtering = searching || filter !== 'all';
  const flatMatches = list.filter((p) => !p.is_folder && (!searching || (p.title || 'Untitled').toLowerCase().includes(q.toLowerCase())) && matchesFilter(p, filter));

  // ── drag & drop (VS-Code style: move an item under a new parent) ──
  const canDrop = (srcId, dstId) => {
    if (!srcId) return false;
    const realDst = dstId === '__root__' ? null : dstId;
    if (srcId === realDst) return false;
    if (realDst && (realDst === srcId || isDescendant(realDst, srcId))) return false;  // no cycle
    const src = byId[srcId];
    if (src && (src.parent_id || null) === (realDst || null)) return false;             // already there
    if (srcId === transcriptId || srcId === initiativesId) return false;                // don't move the pinned folders
    return true;
  };
  const doMove = useCallback(async (srcId, dstId) => {
    setDropId(null); setDragId(null); dragRef.current = null;
    const realDst = dstId === '__root__' ? null : dstId;
    updateLocal(srcId, { parent_id: realDst });
    if (realDst) setExpanded((s) => new Set([...s, realDst]));
    try { await movePage(srcId, realDst); } catch (e) { setErr(e.message || 'Could not move'); load(); }
  }, [updateLocal, load]);

  const openMenu = (id, e) => { e.preventDefault(); e.stopPropagation(); const r = (e.currentTarget.closest('.doctree__item') || e.currentTarget).getBoundingClientRect(); setMenu({ id, x: r.right - 4, top: r.top, bottom: r.bottom }); };

  const renderNode = (p, depth, flat = false) => {
    const kids = flat ? [] : childrenOf(p.id);
    const isFolder = !!p.is_folder;
    const open = expanded.has(p.id);
    const hasTwist = isFolder || kids.length > 0;
    const dropping = dropId === p.id && canDrop(dragRef.current, p.id);
    return (
      <div key={p.id}>
        <div
          className={`doctree__item${active === p.id ? ' doctree__item--active' : ''}${dragId === p.id ? ' doctree__item--dragging' : ''}${dropping ? ' doctree__item--drop' : ''}`}
          style={{ marginLeft: `${depth * 14}px`, opacity: dragId === p.id ? 0.4 : 1, outline: dropping ? '1.5px dashed var(--accent)' : 'none' }}
          role="button" tabIndex={0}
          draggable={p.id !== transcriptId && p.id !== initiativesId}
          onDragStart={(e) => { e.stopPropagation(); dragRef.current = p.id; setDragId(p.id); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.id); } catch { /* ignore */ } }}
          onDragEnd={() => { dragRef.current = null; setDragId(null); setDropId(null); }}
          onDragOver={(e) => { if (canDrop(dragRef.current, p.id)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; if (dropId !== p.id) setDropId(p.id); } }}
          onDragLeave={(e) => { if (dropId === p.id && !e.currentTarget.contains(e.relatedTarget)) setDropId(null); }}
          onDrop={(e) => { if (canDrop(dragRef.current, p.id)) { e.preventDefault(); e.stopPropagation(); doMove(dragRef.current, p.id); } }}
          onClick={() => { if (isFolder) { setExpanded((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; }); } else setActive(p.id); }}
          onContextMenu={(e) => openMenu(p.id, e)}
        >
          <span
            role="button" tabIndex={-1} title={hasTwist ? (open ? 'Collapse' : 'Expand') : ''}
            style={{ width: 14, height: 14, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)', transform: open ? 'rotate(90deg)' : 'none', transition: 'transform var(--d1)' }}
            onClick={(e) => { e.stopPropagation(); if (hasTwist) setExpanded((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; }); }}>
            {hasTwist ? <Icon name="chevRight" size={12} /> : null}
          </span>
          <span
            role="button" tabIndex={-1} title={isFolder ? 'Change folder icon' : ''}
            style={{ flex: 'none', cursor: isFolder ? 'pointer' : 'default', fontSize: 14, lineHeight: 1 }}
            onClick={(e) => { if (isFolder) { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setIconPick({ id: p.id, x: r.left, top: r.top, bottom: r.bottom }); } }}>
            {p.icon || (isFolder ? (open ? '📂' : '📁') : '📄')}
          </span>
          {renaming === p.id ? (
            <input className="input" style={{ height: 24, padding: '0 6px', fontSize: 'var(--t-sm)' }} autoFocus defaultValue={p.title || ''}
              onClick={(e) => e.stopPropagation()}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitRename(p.id, e.currentTarget.value); } if (e.key === 'Escape') setRenaming(null); }}
              onBlur={(e) => commitRename(p.id, e.currentTarget.value)} />
          ) : (
            <span className="subitem__t">{p.title || (isFolder ? 'Untitled folder' : 'Untitled')}</span>
          )}
          {p.visibility === 'private' ? <span style={{ flex: 'none', fontSize: 11, opacity: 0.7 }} title={isFolder ? 'Private folder — only you' : 'Private — only you'}>🔒</span> : null}
          <span role="button" tabIndex={-1} title={p.id === initiativesId ? 'Add an initiative' : (isFolder ? 'Add inside' : 'Add a sub-page')}
            style={{ flex: 'none', display: 'flex', color: 'var(--text-3)' }}
            onClick={(e) => { e.stopPropagation(); if (p.id === initiativesId) openInitPick(e); else createWith({ parent_id: p.id }); }}><Icon name="plus" size={13} /></span>
          <span role="button" tabIndex={-1} title="More"
            style={{ flex: 'none', display: 'flex', color: 'var(--text-3)' }}
            onClick={(e) => openMenu(p.id, e)}><Icon name="dots" size={14} /></span>
        </div>
        {open && kids.length ? kids.map((k) => renderNode(k, depth + 1)) : null}
        {open && isFolder && !kids.length && !flat ? <div className="muted" style={{ marginLeft: `${(depth + 1) * 14 + 22}px`, fontSize: 'var(--t-xs)', padding: '4px 0' }}>Empty</div> : null}
      </div>
    );
  };

  // the menu's item (folder vs page) decides the available actions
  const menuItem = menu ? byId[menu.id] : null;
  // prefer the in-tree node; fall back to the fetched folder object so the pinned section renders even
  // if listPages() raced ahead of the lazy folder creation on a fresh workspace's first load
  const transcript = (transcriptId && byId[transcriptId]) || transcriptFolder;
  const initiatives = (initiativesId && byId[initiativesId]) || initiativesFolder;
  const rootItems = childrenOf(null).filter((p) => p.id !== transcriptId && p.id !== initiativesId);   // tree minus the pinned folders

  return (
    <div className="split" style={{ flex: 1, minHeight: 0 }}>
      <aside className="subnav subnav--pages">
        <div className="subnav__head">
          <div className="subnav__title">
            <span className="subnav__sub">WORKSPACE</span>
            <span className="subnav__t">Pages</span>
          </div>
          <div style={{ position: 'relative' }} ref={newMenuRef}>
            <IconButton variant="ghost" size="sm" icon="plus" title="New page or folder" disabled={creating} onClick={() => setNewMenu((v) => !v)} />
            {newMenu ? (
              <div className="menu pg-new-menu" style={{ position: 'absolute', top: '100%', right: 0, marginTop: 4, minWidth: 200, zIndex: 60 }}>
                <div className="menu__item" role="button" onClick={() => createWith({ is_folder: true })}>
                  <span>📁</span><span className="menu__item-t">New folder</span>
                </div>
                <div className="menu__sep" />
                <div className="menu__group" style={{ fontFamily: 'var(--mono)', fontSize: 9, textTransform: 'uppercase', letterSpacing: '.1em', color: 'var(--text-3)', padding: '6px 9px 2px' }}>Start from a template</div>
                {PAGE_TEMPLATES.map((t) => (
                  <div key={t.id} className="menu__item" role="button" onClick={() => createWith({ template: t })}>
                    <span>{t.icon}</span><span className="menu__item-t">{t.name}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <div className="pg-rail-search">
          <Search value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages" className="grow" />
        </div>
        <div className="pg-rail-filter row gap2">
          {/* atmos Select needs AtmosProvider (added with the shell later); the legacy
              Dropdown is provider-free and already NOT a native <select> */}
          <Dropdown value={filter} onChange={setFilter} options={PAGE_FILTERS} ariaLabel="Filter pages" className="grow" />
          {filtering ? <span className="chip chip--mono">{flatMatches.length}</span> : null}
        </div>
        <div
          className="subnav__body"
          onDragOver={(e) => { if (dragRef.current && canDrop(dragRef.current, '__root__')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dropId !== '__root__') setDropId('__root__'); } }}
          onDragLeave={(e) => { if (dropId === '__root__' && !e.currentTarget.contains(e.relatedTarget)) setDropId(null); }}
          onDrop={(e) => { if (dragRef.current && canDrop(dragRef.current, '__root__')) { e.preventDefault(); doMove(dragRef.current, '__root__'); } }}>
          {pages === null ? (
            [...Array(4)].map((_, i) => <span key={i} className="skel" style={{ height: 30, marginBottom: 6 }} />)
          ) : filtering ? (
            flatMatches.length ? flatMatches.map((p) => renderNode(p, 0, true)) : <div className="muted" style={{ fontSize: 'var(--t-xs)', padding: '10px 8px' }}>{filter !== 'all' ? `No ${(PAGE_FILTERS.find((f) => f.value === filter) || {}).label.replace(/^[^ ]+ /, '').toLowerCase()} pages` : 'No matching pages'}</div>
          ) : rootItems.length === 0 ? (
            <div className="muted" style={{ fontSize: 'var(--t-xs)', padding: '10px 8px' }}>No pages yet</div>
          ) : (
            rootItems.map((p) => renderNode(p, 0))
          )}
        </div>
        {(transcript || initiatives) && !filtering ? (
          <div className="subnav__foot">
            {initiatives ? renderNode(initiatives, 0) : null}
            {transcript ? renderNode(transcript, 0) : null}
          </div>
        ) : null}
      </aside>

      <main className="main">
        {err && <div role="alert" style={{ margin: '14px 28px 0', padding: '10px 14px', borderRadius: 'var(--r)', background: 'var(--danger-weak)', border: '1px solid var(--danger)', color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>{err}</div>}
        {active && byId[active] && !byId[active].is_folder ? (
          <PageEditor key={active} pid={active} onMeta={onMeta} onDeleted={() => onDelete(active)}
            crumbs={crumbs} onOpenCrumb={(id) => { const t = byId[id]; if (t && !t.is_folder) setActive(id); }}
            onAddSubpage={() => createWith({ parent_id: active })}
            onCreateChild={(title) => onCreateChild(active, title)} onNavigate={onNavigate} />
        ) : (
          <div className="view__pad" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '70vh' }}>
            <EmptyState icon="file" title="Your pages live here">
              Create pages and folders, drag items between folders, and write like in Notion — headings, lists,
              to-dos, tables, databases, equations and more. Everything is stored as structured blocks, not files.
              <div style={{ marginTop: 16 }}>
                <Button variant="accent" pill icon="plus" onClick={() => createWith({})}>New page</Button>
              </div>
            </EmptyState>
          </div>
        )}
      </main>

      {menu && menuItem ? (
        <Floating anchor={menu} className="menu pg-ctx" role="menu" zIndex={240} gap={2} onDismiss={() => setMenu(null)}>
          {menu.id === initiativesId ? (
            <><div className="menu__item" role="button" onClick={(e) => { openInitPick(e); }}><Icon name="target" size={14} /><span className="menu__item-t">Add initiative</span></div><div className="menu__sep" /></>
          ) : null}
          <div className="menu__item" role="button" onClick={() => createWith({ parent_id: menu.id })}><Icon name="file" size={14} /><span className="menu__item-t">New page inside</span></div>
          <div className="menu__item" role="button" onClick={() => createWith({ parent_id: menu.id, is_folder: true })}><Icon name="layers" size={14} /><span className="menu__item-t">New folder inside</span></div>
          <div className="menu__sep" />
          <div className="menu__item" role="button" onClick={(e) => { const it = menuItem; setMenu(null); const r = e.currentTarget.getBoundingClientRect(); setIconPick({ id: it.id, x: r.left, top: r.top, bottom: r.bottom }); }}><Icon name="edit" size={14} /><span className="menu__item-t">Change icon</span></div>
          <div className="menu__item" role="button" onClick={() => { setRenaming(menu.id); setMenu(null); }}><Icon name="edit" size={14} /><span className="menu__item-t">Rename</span></div>
          {(menuItem.is_folder && menu.id !== transcriptId && menu.id !== initiativesId && menuItem.can_manage !== false) ? (
            <div className="menu__item" role="button" onClick={() => onSetVisibility(menu.id, menuItem.visibility === 'private' ? 'public' : 'private')}>
              <Icon name={menuItem.visibility === 'private' ? 'globe' : 'eye'} size={14} />
              <span className="menu__item-t">{menuItem.visibility === 'private' ? 'Make folder public' : 'Make folder private'}</span>
            </div>
          ) : null}
          {(menu.id !== transcriptId && menu.id !== initiativesId && menuItem.can_manage !== false) ? (<><div className="menu__sep" /><div className="menu__item menu__item--danger" role="button" onClick={() => onDelete(menu.id)}><Icon name="trash" size={14} /><span className="menu__item-t">Delete</span></div></>) : null}
        </Floating>
      ) : null}

      {iconPick ? (
        <Floating anchor={iconPick} zIndex={250} gap={4} onDismiss={() => setIconPick(null)}>
          <EmojiPicker onPick={(emoji) => changeIcon(iconPick.id, emoji)} onRemove={() => changeIcon(iconPick.id, '')} onClose={() => setIconPick(null)} />
        </Floating>
      ) : null}

      {initPick ? (
        <Floating anchor={initPick} className="piv-railpick" zIndex={250} gap={4} onDismiss={() => setInitPick(null)}>
          <InitRailPicker onPick={addInitiativePage} busyId={initBusy} />
        </Floating>
      ) : null}
    </div>
  );
}
