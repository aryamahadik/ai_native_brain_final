'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import './storage.css';
import {
  listStorage, listFolders, getStorageUsage, getStorageItem,
  createFolder, renameFolder, deleteFolder, updateItem, deleteItem, uploadFile, storageDownloadUrl,
} from '@/lib/storageApi';
import { toast, confirmDialog } from '@/lib/notify';
import FileViewer from './FileViewer';

/* ─────────────────────────────────────────────────────────────────────────────
   Storage — the workspace file registry as a premium, Finder-grade browser.
   A 3-zone layout: a left rail (smart views + auto-folder tree + a pinned quota
   meter) · a main pane (breadcrumb + toolbar + grid/list of files with domain
   status badges) · a right Inspector drawer (preview, metadata, the storage
   receipt, inline-rename, star, delete). Every file across the app (chat,
   initiatives, pages, reports, recordings, scrapes, uploads) is indexed here.
   Metadata-only — direct uploads register name/size, never the bytes.
   Token-driven so dark mode auto-switches. `st-` prefix.
   ──────────────────────────────────────────────────────────────────────────── */

const GB = 1024 ** 3;

// source → display label · color · short badge (grounded in the app's domains)
const SOURCE_META = {
  recording:  { label: 'Recording',  badge: 'REC',     color: '#e8593f' },
  initiative: { label: 'Initiative', badge: 'Initiative', color: '#1863dc' },
  report:     { label: 'Report',     badge: 'Report',  color: '#36bccf' },
  chat:       { label: 'Chat',       badge: 'Chat',    color: '#9d7fd6' },
  page:       { label: 'Page',       badge: 'Page',    color: '#52b86e' },
  scrape:     { label: 'Web scrape', badge: 'Scrape',  color: '#e0a740' },
  upload:     { label: 'Upload',     badge: 'Upload',  color: '#5b9bd5' },
};
const srcMeta = (s) => SOURCE_META[s] || { label: s || 'File', badge: 'File', color: '#8a8680' };

// file_kind → tint (the dog-eared glyph body) + a one-letter/extension hint
const KIND_TINT = {
  pdf: '#e8593f', doc: '#3b6fd6', sheet: '#1d9d63', slides: '#e0813a', image: '#9d7fd6',
  video: '#cf3b6e', audio: '#23b0a0', archive: '#9aa0a8', code: '#5b9bd5', file: '#8a8680',
};
const kindTint = (k) => KIND_TINT[k] || KIND_TINT.file;

function fmtBytes(n) {
  n = Number(n || 0);
  if (n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / Math.pow(1024, i);
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
function fmtWhen(iso) {
  if (!iso) return '';
  const d = new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T'));
  if (isNaN(d)) return '';
  const days = (Date.now() - d.getTime()) / 86400000;
  if (days < 1) return 'Today';
  if (days < 2) return 'Yesterday';
  if (days < 7) return `${Math.floor(days)}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
// middle-truncate so the extension stays visible (research: critical in a file manager)
function midTrunc(name, max = 34) {
  if (!name || name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  const base = dot > 0 ? name.slice(0, dot) : name;
  const keep = max - ext.length - 1;
  if (keep < 6) return name.slice(0, max - 1) + '…';
  return base.slice(0, Math.ceil(keep * 0.6)) + '…' + base.slice(-Math.floor(keep * 0.4)) + ext;
}

const Ic = ({ n, className = 'st-ic' }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true"><use href={`#${n}`} /></svg>
);

// a dog-eared file-type glyph (rounded sheet + folded corner), tinted per kind
function FileGlyph({ kind, ext, size = 40 }) {
  const tint = kindTint(kind);
  const label = (ext || kind || '').slice(0, 4).toUpperCase();
  return (
    <svg className="st-glyph" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <path d="M9 3h15l8 8v23a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z"
            fill={`color-mix(in oklab, ${tint} 14%, var(--canvas))`} stroke={`color-mix(in oklab, ${tint} 42%, var(--hairline))`} strokeWidth="1.2" />
      <path d="M24 3l8 8h-6a2 2 0 0 1-2-2V3z" fill={`color-mix(in oklab, ${tint} 26%, var(--canvas))`} />
      <text x="20" y="29" textAnchor="middle" fontSize="7.5" fontWeight="700"
            fill={tint} fontFamily="var(--font-mono)">{label}</text>
    </svg>
  );
}

const SMART_VIEWS = [
  { id: 'home', label: 'Home', icon: 'i-home' },
  { id: 'all', label: 'All files', icon: 'i-folder' },
  { id: 'recent', label: 'Recent', icon: 'i-clock' },
  { id: 'starred', label: 'Starred', icon: 'i-star' },
];
const SMART_IDS = ['home', 'all', 'recent', 'starred'];
const SORTS = [
  { id: 'recent', label: 'Recent first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'name', label: 'Name (A–Z)' },
  { id: 'name_desc', label: 'Name (Z–A)' },
  { id: 'size', label: 'Largest first' },
  { id: 'size_asc', label: 'Smallest first' },
];

export default function StoragePage({ onNavigate, openFileId, onConsumeOpen }) {
  const [folders, setFolders] = useState([]);
  const [usage, setUsage] = useState(null);
  const [view, setView] = useState('home');        // 'home' | 'all' | 'recent' | 'starred' | <folderId>
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('recent');
  const [layout, setLayout] = useState('grid');     // 'grid' | 'list'
  const [selected, setSelected] = useState(null);   // open item (inspector)
  const [viewing, setViewing] = useState(null);     // item shown in the Quick Look viewer
  const [renamingId, setRenamingId] = useState(null);  // folder id being inline-renamed
  const [expanded, setExpanded] = useState(() => new Set());
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);
  const debRef = useRef(null);

  const folderById = useMemo(() => Object.fromEntries(folders.map((f) => [f.id, f])), [folders]);
  const childFolders = useCallback((pid) => folders.filter((f) => (f.parent_id || '') === (pid || '')), [folders]);

  const isFolderView = !SMART_IDS.includes(view);
  const isHome = view === 'home';
  const currentFolder = isFolderView ? folderById[view] : null;

  // breadcrumb chain from parent_id
  const crumbs = useMemo(() => {
    if (!isFolderView) return [];
    const chain = [];
    let cur = folderById[view];
    let guard = 0;
    while (cur && guard++ < 30) { chain.unshift(cur); cur = cur.parent_id ? folderById[cur.parent_id] : null; }
    return chain;
  }, [view, folderById, isFolderView]);

  const loadFolders = useCallback(async () => {
    setFolders(await listFolders());
  }, []);
  const loadUsage = useCallback(async () => {
    setUsage(await getStorageUsage());
  }, []);

  const loadRows = useCallback(async (p = 1, append = false) => {
    setLoading(true);
    const opts = { page: p, pageSize: 60, sort, q };
    if (view === 'home') opts.folderId = '__root__';      // Home: loose files only — never files inside a folder
    else if (view === 'starred') opts.starred = true;
    else if (isFolderView) opts.folderId = view;
    // 'all' / 'recent' → no folder filter (every file, on purpose)
    if (view === 'recent') opts.sort = 'recent';
    const res = await listStorage(opts);
    setTotal(res.total || 0);
    setHasMore(!!res.has_more);
    setPage(res.page || p);
    setRows((prev) => (append ? [...prev, ...(res.rows || [])] : (res.rows || [])));
    setLoading(false);
  }, [view, sort, q, isFolderView]);

  useEffect(() => { loadFolders(); loadUsage(); }, [loadFolders, loadUsage]);
  useEffect(() => { loadRows(1, false); /* eslint-disable-next-line */ }, [view, sort]);
  // deep-link: open a specific file's viewer when navigated here from a Page attachment
  useEffect(() => {
    if (!openFileId) return;
    let alive = true;
    getStorageItem(openFileId).then((it) => { if (alive && it) setViewing(it); onConsumeOpen && onConsumeOpen(); });
    return () => { alive = false; };
    /* eslint-disable-next-line */
  }, [openFileId]);
  // debounced search
  useEffect(() => {
    if (debRef.current) clearTimeout(debRef.current);
    debRef.current = setTimeout(() => loadRows(1, false), 280);
    return () => clearTimeout(debRef.current);
    /* eslint-disable-next-line */
  }, [q]);

  const subFolders = isHome ? childFolders('') : isFolderView ? childFolders(view) : [];

  // ── actions ──
  const onOpenFolder = (fid) => { setView(fid); setSelected(null); setQ(''); };
  const openItem = async (it) => {
    setSelected(it);
    const full = await getStorageItem(it.id);
    if (full) setSelected(full);
  };
  const openViewer = async (it) => {
    setViewing(it);
    const full = await getStorageItem(it.id);
    if (full) setViewing(full);
  };
  const onStar = async (it, e) => {
    e && e.stopPropagation();
    await updateItem(it.id, { starred: !it.starred });
    setRows((rs) => rs.map((r) => (r.id === it.id ? { ...r, starred: !it.starred } : r)));
    if (selected && selected.id === it.id) setSelected({ ...selected, starred: !it.starred });
  };
  const onDelete = async (it) => {
    const ok = await confirmDialog(
      `“${it.name}” will be removed from your storage index. The original stays where it was created.`,
      { title: 'Remove from storage?', confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    await deleteItem(it.id);
    setRows((rs) => rs.filter((r) => r.id !== it.id));
    setTotal((t) => Math.max(0, t - 1));
    if (selected && selected.id === it.id) setSelected(null);
    loadUsage();
    toast('Removed from storage');
  };
  const onNewFolder = async () => {
    // Create a fresh folder under the current location, then drop straight into inline-rename
    // (no native prompt — §0 notify rule). You can make as many as you like.
    const r = await createFolder('New folder', isFolderView ? view : '');
    if (r && r.ok) { await loadFolders(); setRenamingId(r.id); }
  };
  const commitRename = async (fid, name) => {
    setRenamingId(null);
    const n = (name || '').trim();
    if (!n) return;
    await renameFolder(fid, n);
    await loadFolders();
  };
  const onDeleteFolder = async (f) => {
    const ok = await confirmDialog(
      `“${f.name}” will be removed. The files inside aren’t deleted — they move to “All files”.`,
      { title: 'Delete folder?', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    await deleteFolder(f.id);
    if (view === f.id) setView('home');
    await Promise.all([loadFolders(), loadRows(1, false)]);
    toast('Folder deleted');
  };

  // upload real files (multipart) — bytes stored (capped) so they can be viewed + downloaded
  const doUpload = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const dest = isFolderView ? view : '';   // upload INTO the folder you have open (any folder)
    let over = 0;
    for (const f of files) {
      const r = await uploadFile(f, dest);
      if (r && r.over_cap) over += 1;
    }
    toast(over ? `Added ${files.length} file${files.length > 1 ? 's' : ''} · ${over} too large to preview`
               : `${files.length} file${files.length > 1 ? 's' : ''} added to storage`);
    await Promise.all([loadRows(1, false), loadUsage(), loadFolders()]);
  };
  const onDrop = (e) => {
    e.preventDefault(); setDragOver(false);
    if (e.dataTransfer && e.dataTransfer.files) doUpload(e.dataTransfer.files);
  };

  const totalGb = usage && usage.included_gb != null ? usage.included_gb : null;
  const usedGb = usage ? usage.used_gb : 0;
  const pct = usage ? Math.min(usage.pct || 0, 100) : 0;

  return (
    <div className={`st-page${dragOver ? ' st-dragging' : ''}`}
         onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
         onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
         onDrop={onDrop}>
      {/* ── LEFT RAIL ── */}
      <aside className="st-rail">
        <div className="st-rail-head">
          <span className="st-rail-eyebrow">Storage</span>
          <button className="st-new" onClick={() => fileInputRef.current && fileInputRef.current.click()}>
            <Ic n="i-upload" /> Upload
          </button>
        </div>

        <nav className="st-views">
          {SMART_VIEWS.map((v) => (
            <button key={v.id} className={`st-view${view === v.id ? ' is-active' : ''}`} onClick={() => { setView(v.id); setSelected(null); }}>
              <Ic n={v.icon} /><span>{v.label}</span>
            </button>
          ))}
        </nav>

        <div className="st-tree-head">
          <span>Folders</span>
          <button className="st-tree-add" title="New folder" onClick={onNewFolder}><Ic n="i-plus" /></button>
        </div>
        <div className="st-tree">
          <FolderTree nodes={childFolders('')} folders={folders} childFolders={childFolders}
                      expanded={expanded} setExpanded={setExpanded} active={view}
                      onOpen={onOpenFolder} onDelete={onDeleteFolder} rows={rows}
                      renamingId={renamingId} onStartRename={setRenamingId} onRename={commitRename} />
          {!folders.length && <div className="st-tree-empty">Folders appear as files arrive.</div>}
        </div>

        {/* quota meter pinned to the rail bottom */}
        <div className="st-meter">
          <div className="st-meter-top">
            <span className="st-meter-used">{usedGb < 1 ? fmtBytes(usage ? usage.used_bytes : 0) : `${usedGb.toFixed(usedGb < 10 ? 2 : 0)} GB`}</span>
            <span className="st-meter-total">{usage && usage.unlimited ? 'Unlimited' : (totalGb != null ? `of ${totalGb} GB` : '')}</span>
          </div>
          {!(usage && usage.unlimited) && (
            <div className="st-meter-bar">
              <SegBar usage={usage} pct={pct} />
            </div>
          )}
          <div className="st-meter-cap">
            {usage && usage.plan ? `${usage.plan} plan` : 'Storage'}
            {usage && usage.over_bytes > 0 ? <span className="st-meter-over"> · {usage.over_gb} GB over{usage.overage_per_gb ? ` ($${usage.overage_cost})` : ''}</span> : null}
          </div>
          <StatLegend usage={usage} />
        </div>
      </aside>

      {/* ── MAIN ── */}
      <main className="st-main">
        <header className="st-band">
          <div className="st-band-top">
            <div className="st-crumbs">
              <button className="st-crumb" onClick={() => setView('all')}><Ic n="i-home" /></button>
              {crumbs.map((c) => (
                <span key={c.id} className="st-crumb-seg">
                  <Ic n="i-chev-right" className="st-crumb-sep" />
                  <button className="st-crumb" onClick={() => setView(c.id)}>{c.name}</button>
                </span>
              ))}
              {!isFolderView && <span className="st-crumb-cur">{SMART_VIEWS.find((v) => v.id === view)?.label}</span>}
            </div>
            <div className="st-search">
              <Ic n="i-search" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files…" />
              {q && <button className="st-search-x" onClick={() => setQ('')}><Ic n="i-x" /></button>}
            </div>
          </div>
          <div className="st-toolbar">
            <div className="st-tool-left">
              <span className="st-count">{total} item{total === 1 ? '' : 's'}</span>
            </div>
            <div className="st-tool-right">
              <label className="st-sort">
                <select value={sort} onChange={(e) => setSort(e.target.value)}>
                  {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
                <Ic n="i-chev-down" />
              </label>
              <div className="st-seg">
                <button className={layout === 'list' ? 'is-active' : ''} onClick={() => setLayout('list')} title="List"><Ic n="i-layers" /></button>
                <button className={layout === 'grid' ? 'is-active' : ''} onClick={() => setLayout('grid')} title="Grid"><Ic n="i-grid" /></button>
              </div>
              <button className="st-new-folder" onClick={onNewFolder}><Ic n="i-plus" /> Folder</button>
            </div>
          </div>
        </header>

        <div className="st-body">
          {/* FOLDERS — big Finder/Eden tiles */}
          {subFolders.length > 0 && (
            <section className="st-section">
              <h3 className="st-section-h">Folders <span className="st-section-n">{subFolders.length}</span></h3>
              <div className="st-tiles">
                {subFolders.map((f) => (
                  <FolderTile key={f.id} f={f} onOpen={() => onOpenFolder(f.id)} onDelete={() => onDeleteFolder(f)}
                              renaming={renamingId === f.id} onStartRename={() => setRenamingId(f.id)}
                              onRename={(name) => commitRename(f.id, name)} />
                ))}
              </div>
            </section>
          )}

          {/* FILES — only the current location's files (Home shows none unless a file is loose) */}
          {loading && !rows.length ? (
            <div className="st-skel-grid">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="st-skel" />)}</div>
          ) : !rows.length ? (
            subFolders.length ? null
              : <EmptyState view={view} onUpload={() => fileInputRef.current && fileInputRef.current.click()} onNavigate={onNavigate} />
          ) : (
            <section className="st-section">
              {subFolders.length > 0 && <h3 className="st-section-h">Files <span className="st-section-n">{total}</span></h3>}
              {layout === 'grid' ? (
                <div className="st-grid">
                  {rows.map((it) => (
                    <FileCard key={it.id} it={it} active={selected && selected.id === it.id}
                              onOpen={() => openItem(it)} onView={() => openViewer(it)} onStar={(e) => onStar(it, e)} />
                  ))}
                </div>
              ) : (
                <div className="st-list">
                  <div className="st-list-head">
                    <span>Name</span><span>Source</span><span className="st-c-right">Size</span><span className="st-c-right">Modified</span><span />
                  </div>
                  {rows.map((it) => (
                    <FileRow key={it.id} it={it} active={selected && selected.id === it.id}
                             onOpen={() => openItem(it)} onView={() => openViewer(it)} onStar={(e) => onStar(it, e)} onDelete={() => onDelete(it)} />
                  ))}
                </div>
              )}
            </section>
          )}

          {hasMore && (
            <div className="st-more"><button onClick={() => loadRows(page + 1, true)} disabled={loading}>
              {loading ? 'Loading…' : 'Load more'}</button></div>
          )}
        </div>
      </main>

      {/* ── INSPECTOR DRAWER ── */}
      {selected && (
        <Inspector it={selected} onClose={() => setSelected(null)} onView={() => openViewer(selected)}
                   onStar={() => onStar(selected)} onDelete={() => onDelete(selected)}
                   onRename={async (name) => {
                     await updateItem(selected.id, { name });
                     setRows((rs) => rs.map((r) => (r.id === selected.id ? { ...r, name } : r)));
                     setSelected((s) => ({ ...s, name }));
                   }} />
      )}

      {/* ── QUICK LOOK VIEWER ── */}
      {viewing && <FileViewer item={viewing} onClose={() => setViewing(null)} />}

      {/* full-window drop overlay */}
      {dragOver && (
        <div className="st-drop-overlay"><div className="st-drop-card"><Ic n="i-upload" className="st-drop-ic" />
          <div className="st-drop-title">Drop to add to storage</div>
          <div className="st-drop-sub">Files are indexed by name &amp; size — no bytes leave your machine.</div></div></div>
      )}

      <input ref={fileInputRef} type="file" multiple hidden onChange={(e) => { doUpload(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

// ── folder tree (recursive) ──
function FolderTree({ nodes, folders, childFolders, expanded, setExpanded, active, onOpen, onDelete, renamingId, onStartRename, onRename, depth = 0 }) {
  return nodes.map((f) => {
    const kids = childFolders(f.id);
    const isOpen = expanded.has(f.id);
    const renaming = renamingId === f.id;
    const toggle = (e) => { e.stopPropagation(); setExpanded((s) => { const n = new Set(s); n.has(f.id) ? n.delete(f.id) : n.add(f.id); return n; }); };
    return (
      <div key={f.id}>
        <div className={`st-tree-row${active === f.id ? ' is-active' : ''}`} style={{ paddingLeft: 8 + depth * 14 }}
             onClick={() => !renaming && onOpen(f.id)} onDoubleClick={() => onStartRename(f.id)}>
          <button className={`st-tw${isOpen ? ' is-open' : ''}${kids.length ? '' : ' is-leaf'}`} onClick={kids.length ? toggle : undefined}>
            {kids.length ? <Ic n="i-chev-right" /> : null}
          </button>
          <Ic n={f.icon || 'i-folder'} className="st-tree-ic" />
          {renaming ? (
            <input className="st-tree-rename" autoFocus defaultValue={f.name}
                   onClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()}
                   onBlur={(e) => onRename(f.id, e.target.value)}
                   onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = f.name; e.currentTarget.blur(); } }} />
          ) : (
            <span className="st-tree-label">{f.name}</span>
          )}
          <button className="st-tree-act" title="Rename" onClick={(e) => { e.stopPropagation(); onStartRename(f.id); }}><Ic n="i-edit" /></button>
          <button className="st-tree-del" title="Delete folder" onClick={(e) => { e.stopPropagation(); onDelete(f); }}><Ic n="i-trash" /></button>
        </div>
        {isOpen && kids.length > 0 && (
          <FolderTree nodes={kids} folders={folders} childFolders={childFolders} expanded={expanded}
                      setExpanded={setExpanded} active={active} onOpen={onOpen} onDelete={onDelete}
                      renamingId={renamingId} onStartRename={onStartRename} onRename={onRename} depth={depth + 1} />
        )}
      </div>
    );
  });
}

// ── segmented quota bar (by source) ──
function SegBar({ usage, pct }) {
  const bySource = (usage && usage.stats && usage.stats.by_source) || {};
  const total = (usage && usage.limit_bytes) || (usage && usage.used_bytes) || 1;
  const segs = Object.entries(bySource).sort((a, b) => b[1].bytes - a[1].bytes);
  if (!segs.length) return <div className="st-seg-track"><i style={{ width: `${pct}%`, background: 'var(--accent)' }} /></div>;
  return (
    <div className="st-seg-track">
      {segs.map(([s, v]) => (
        <i key={s} style={{ width: `${Math.max(0.5, (v.bytes / total) * 100)}%`, background: srcMeta(s).color }} title={`${srcMeta(s).label} · ${fmtBytes(v.bytes)}`} />
      ))}
    </div>
  );
}
function StatLegend({ usage }) {
  const bySource = (usage && usage.stats && usage.stats.by_source) || {};
  const segs = Object.entries(bySource).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 5);
  if (!segs.length) return null;
  return (
    <ul className="st-legend">
      {segs.map(([s, v]) => (
        <li key={s}><i style={{ background: srcMeta(s).color }} /><span>{srcMeta(s).label}</span><b>{v.count}</b></li>
      ))}
    </ul>
  );
}

// ── folder glyph, themed to the product accent (Finder / Eden form, cobalt fill) ──
function FolderGlyph({ size = 64 }) {
  return (
    <svg width={size} height={Math.round(size * 0.82)} viewBox="0 0 64 52" aria-hidden="true">
      <path d="M3 11a5 5 0 0 1 5-5h12.6a3 3 0 0 1 2.1.9l3.6 3.6a3 3 0 0 0 2.1.9H56a5 5 0 0 1 5 5v4H3z"
            fill="color-mix(in oklab, var(--accent), #000 16%)" />
      <path d="M3 15a4 4 0 0 1 4-4h50a4 4 0 0 1 4 4v28a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z"
            fill="var(--accent)" />
      <path d="M3 17h58v1.6H3z" fill="#ffffff" opacity=".22" />
    </svg>
  );
}

// ── big folder tile (double-click to open · hover rename / delete) ──
function FolderTile({ f, onOpen, onDelete, renaming, onStartRename, onRename }) {
  const sub = f.count ? `${f.count} item${f.count === 1 ? '' : 's'}` : 'Empty';
  return (
    <div className="st-tile" onDoubleClick={renaming ? undefined : onOpen}
         onClick={(e) => { if (!renaming && e.detail === 0) onOpen(); }}
         role="button" tabIndex={0} title="Double-click to open"
         onKeyDown={(e) => { if (!renaming && e.key === 'Enter') onOpen(); }}>
      <div className="st-tile-acts">
        <button className="st-tile-act" title="Rename" onClick={(e) => { e.stopPropagation(); onStartRename(); }}><Ic n="i-edit" /></button>
        <button className="st-tile-act st-tile-del" title="Delete folder" onClick={(e) => { e.stopPropagation(); onDelete(); }}><Ic n="i-trash" /></button>
      </div>
      <span className="st-tile-glyph"><FolderGlyph size={64} /></span>
      {renaming ? (
        <input className="st-tile-rename" autoFocus defaultValue={f.name}
               onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
               onFocus={(e) => e.target.select()}
               onBlur={(e) => onRename(e.target.value)}
               onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = f.name; e.currentTarget.blur(); } }} />
      ) : (
        <span className="st-tile-name" title={f.name}>{f.name}</span>
      )}
      <span className="st-tile-sub">{sub}</span>
    </div>
  );
}

// ── grid card ──
function FileCard({ it, active, onOpen, onView, onStar }) {
  const sm = srcMeta(it.source);
  return (
    <div className={`st-card${active ? ' is-active' : ''}`} onClick={onOpen} onDoubleClick={onView} tabIndex={0}
         title="Double-click to open" onKeyDown={(e) => { if (e.key === 'Enter') onView(); }}>
      <div className="st-card-thumb">
        <FileGlyph kind={it.file_kind} ext={it.ext} size={46} />
        <span className="st-badge" style={{ '--bc': sm.color }}>{it.source === 'recording' && <i className="st-rec-dot" />}{sm.badge}</span>
        <button className={`st-star${it.starred ? ' is-on' : ''}`} onClick={onStar} title={it.starred ? 'Unstar' : 'Star'}><Ic n="i-star" /></button>
        <div className="st-card-hover">
          <button onClick={(e) => { e.stopPropagation(); onView(); }} title="View"><Ic n="i-eye" /></button>
          <a href={storageDownloadUrl(it.id)} download={it.name} onClick={(e) => e.stopPropagation()} title="Download"><Ic n="i-download" /></a>
        </div>
      </div>
      <div className="st-card-name" title={it.name}>{midTrunc(it.name, 30)}</div>
      <div className="st-card-meta"><span>{fmtBytes(it.size_bytes)}</span><span>·</span><span>{fmtWhen(it.created_at)}</span></div>
    </div>
  );
}

// ── list row ──
function FileRow({ it, active, onOpen, onView, onStar, onDelete }) {
  const sm = srcMeta(it.source);
  return (
    <div className={`st-row${active ? ' is-active' : ''}`} onClick={onOpen} onDoubleClick={onView} title="Double-click to open">
      <div className="st-row-name">
        <FileGlyph kind={it.file_kind} ext={it.ext} size={26} />
        <div className="st-row-name-txt"><span title={it.name}>{midTrunc(it.name, 48)}</span>
          {it.preview ? <small>{it.preview.slice(0, 70)}</small> : null}</div>
      </div>
      <div className="st-row-src"><span className="st-chip" style={{ '--bc': sm.color }}>{it.source === 'recording' && <i className="st-rec-dot" />}{sm.label}</span></div>
      <div className="st-row-size st-c-right">{fmtBytes(it.size_bytes)}</div>
      <div className="st-row-when st-c-right">{fmtWhen(it.created_at)}</div>
      <div className="st-row-actions">
        <button onClick={(e) => { e.stopPropagation(); onView(); }} title="View"><Ic n="i-eye" /></button>
        <a href={storageDownloadUrl(it.id)} download={it.name} onClick={(e) => e.stopPropagation()} title="Download"><Ic n="i-download" /></a>
        <button className={it.starred ? 'is-on' : ''} onClick={(e) => { e.stopPropagation(); onStar(e); }} title="Star"><Ic n="i-star" /></button>
        <button onClick={(e) => { e.stopPropagation(); onDelete(); }} title="Remove"><Ic n="i-trash" /></button>
      </div>
    </div>
  );
}

// ── inspector drawer ──
function Inspector({ it, onClose, onView, onStar, onDelete, onRename }) {
  const sm = srcMeta(it.source);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(it.name);
  useEffect(() => { setName(it.name); }, [it.id, it.name]);
  const meta = it.meta || {};
  return (
    <aside className="st-inspector">
      <div className="st-insp-head">
        <span className="st-insp-eyebrow">{sm.label}</span>
        <button className="st-insp-x" onClick={onClose}><Ic n="i-x" /></button>
      </div>
      <div className="st-insp-hero">
        <FileGlyph kind={it.file_kind} ext={it.ext} size={72} />
      </div>
      <div className="st-insp-name">
        {editing ? (
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)}
                 onBlur={() => { setEditing(false); if (name.trim() && name !== it.name) onRename(name.trim()); }}
                 onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(it.name); setEditing(false); } }} />
        ) : (
          <h3 onClick={() => setEditing(true)} title="Click to rename">{it.name}</h3>
        )}
      </div>
      {it.preview ? <div className="st-insp-preview">{it.preview}</div> : null}
      <dl className="st-insp-grid">
        <dt>Kind</dt><dd>{it.file_kind}{it.ext ? ` · .${it.ext}` : ''}</dd>
        <dt>Size</dt><dd>{fmtBytes(it.size_bytes)}</dd>
        {it.mime ? <><dt>Type</dt><dd className="st-mono">{it.mime}</dd></> : null}
        <dt>Source</dt><dd><span className="st-chip" style={{ '--bc': sm.color }}>{sm.label}</span></dd>
        <dt>Added</dt><dd>{fmtWhen(it.created_at)}</dd>
        {it.created_by && it.created_by.name ? <><dt>By</dt><dd>{it.created_by.name}</dd></> : null}
      </dl>
      <div className="st-insp-receipt">
        <span className="st-insp-rlabel">Stored as</span>
        <code>{it.content_ref || `${it.source}:${it.source_id || it.id}`}</code>
        <p className="st-insp-rnote">Indexed reference — the original lives where it was created. No bytes are copied.</p>
      </div>
      <div className="st-insp-actions">
        <button onClick={onView}><Ic n="i-eye" /> View</button>
        <a className="st-insp-dl" href={storageDownloadUrl(it.id)} download={it.name}><Ic n="i-download" /> Download</a>
      </div>
      <div className="st-insp-actions st-insp-actions--sec">
        <button className={it.starred ? 'is-on' : ''} onClick={onStar}><Ic n="i-star" /> {it.starred ? 'Starred' : 'Star'}</button>
        <button className="st-danger" onClick={onDelete}><Ic n="i-trash" /> Remove</button>
      </div>
    </aside>
  );
}

// ── empty state ──
function EmptyState({ view, onUpload, onNavigate }) {
  return (
    <div className="st-empty">
      <div className="st-empty-glyph"><Ic n="i-folder" /></div>
      <h3>{view === 'starred' ? 'No starred files yet' : 'Your storage is empty'}</h3>
      <p>Files land here automatically as you work — meeting recordings, files added to initiatives and pages,
        exported reports, chat attachments, and web scrapes all appear in their own folders. You can also add files directly.</p>
      <div className="st-empty-actions">
        <button className="st-empty-up" onClick={onUpload}><Ic n="i-upload" /> Upload a file</button>
        {onNavigate && <button className="st-empty-link" onClick={() => onNavigate('initiatives')}>Go to Initiatives →</button>}
      </div>
    </div>
  );
}
