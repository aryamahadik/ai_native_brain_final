'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  listStorage, listFolders, getStorageUsage, getStorageItem,
  createFolder, renameFolder, deleteFolder, updateItem, deleteItem, uploadFile, storageDownloadUrl,
} from '@/lib/storageApi';
import { toast, confirmDialog } from '@/lib/notify';
import { clearShellNav, setShellNav } from '@/lib/shellNav';
import { Button, IconButton, Icon, Select, Search, EmptyState as AtmosEmpty, Spinner } from '@/components/atmos-ui';
import UserAvatar from '@/components/UserAvatar';
import FileViewer from './FileViewer';
import './storage.css';


const GB = 1024 ** 3;

// source → display label · color · short badge (grounded in the app's domains —
// categorical file/source identity, allowed per DESIGN-RULES §Logos/avatars/files)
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

// a dog-eared file-type glyph (rounded sheet + folded corner), tinted per kind —
// a semantic file-type instrument (FileBadge covers extensions; this shows the kind
// family with a colored dog-ear). Categorical color per DESIGN-RULES §Logos/files.
// Premium file-type logo — a light-tinted sheet with a folded corner and a solid
// colour band showing the extension (PDF/DOCX/XLSX/…) in white. Reads like a real
// storage app (Dropbox/Linear) instead of a flat glyph.
function FileGlyph({ kind, ext, size = 40 }) {
  const c = kindTint(kind);
  const label = (ext || (kind && kind !== 'file' ? kind : '') || '').slice(0, 4).toUpperCase();
  const bw = Math.max(15, 6 + label.length * 5.4); // band width fits the label
  return (
    <svg className="stg-fglyph" style={{ width: size, height: size, flex: 'none' }}
         viewBox="0 0 40 40" fill="none" aria-hidden="true" role="img">
      <path d="M9 3.2h13.6L31 11.6v23.2a2.4 2.4 0 0 1-2.4 2.4H9a2.4 2.4 0 0 1-2.4-2.4V5.6A2.4 2.4 0 0 1 9 3.2z"
            fill={`color-mix(in oklab, ${c}, white 85%)`}
            stroke={`color-mix(in oklab, ${c}, transparent 52%)`} strokeWidth="1.3" />
      <path d="M22.6 3.2V9.6a2.4 2.4 0 0 0 2.4 2.4H31"
            fill="none" stroke={`color-mix(in oklab, ${c}, transparent 52%)`} strokeWidth="1.3" />
      {label ? <>
        <rect x={19 - bw / 2} y="21.2" width={bw} height="9.6" rx="2.2" fill={c} />
        <text x="19" y="28.4" textAnchor="middle" fontSize="6.3" fontWeight="700"
              fill="#fff" letterSpacing="0.15"
              fontFamily="var(--mono, ui-monospace, monospace)">{label}</text>
      </> : null}
    </svg>
  );
}

// smart-view → atmos Icon name
const SMART_VIEWS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'all', label: 'All files', icon: 'layers' },
  { id: 'recent', label: 'Recent', icon: 'clock' },
  { id: 'starred', label: 'Starred', icon: 'star' },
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
const SORT_OPTS = SORTS.map((s) => ({ value: s.id, label: s.label }));

export default function StoragePage({ onNavigate, openFileId, onConsumeOpen, can = () => true }) {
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

  useEffect(() => {
    const smart = SMART_VIEWS.find((entry) => entry.id === view);
    const folderTrail = crumbs.map((folder, index) => ({
      label: folder.name || 'Folder',
      onClick: index < crumbs.length - 1 ? () => setView(folder.id) : undefined,
    }));
    if (viewing) {
      setShellNav({
        section: 'storage',
        trail: [...folderTrail, { label: viewing.name || 'File' }],
        onRoot: () => { setViewing(null); setView('home'); },
        back: { label: currentFolder?.name || smart?.label || 'Storage', onClick: () => setViewing(null) },
      });
      return () => clearShellNav('storage');
    }
    if (folderTrail.length) {
      const parent = crumbs[crumbs.length - 2];
      setShellNav({
        section: 'storage',
        trail: folderTrail,
        onRoot: () => setView('home'),
        back: { label: parent?.name || 'Storage', onClick: () => setView(parent?.id || 'home') },
      });
      return () => clearShellNav('storage');
    }
    if (smart && smart.id !== 'home') {
      setShellNav({ section: 'storage', trail: [{ label: smart.label }], onRoot: () => setView('home'), back: { label: 'Home', onClick: () => setView('home') } });
      return () => clearShellNav('storage');
    }
    clearShellNav('storage');
    return undefined;
  }, [view, crumbs, currentFolder, viewing]);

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
    if (r && r.ok) {
      // Folder tiles only render in Home or inside a folder — the flat 'all'/'recent'/'starred'
      // views list files only, so a folder created there would be invisible and its rename input
      // unreachable. Land on Home so the new (root) folder shows and can be renamed right away.
      if (!isFolderView && !isHome) setView('home');
      await loadFolders();
      setRenamingId(r.id);
    }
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
    <div className="view stg" onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
         onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
         onDrop={onDrop}>
      {/* ── LEFT RAIL ── */}
      <aside className="stg-rail">
        <div className="stg-rail__head">
          <span className="eyebrow">STORAGE</span>
          <Button size="sm" icon="upload" onClick={() => fileInputRef.current && fileInputRef.current.click()}>Upload</Button>
        </div>

        <nav className="stg-nav">
          {SMART_VIEWS.map((v) => (
            <button key={v.id} className={`stg-nav__i${view === v.id ? ' stg-nav__i--active' : ''}`} onClick={() => { setView(v.id); setSelected(null); }}>
              <Icon name={v.icon} size={16} /><span>{v.label}</span>
            </button>
          ))}
        </nav>

        <div className="stg-rail__sub">
          <span>Folders</span>
          <IconButton variant="ghost" size="sm" icon="plus" title="New folder" onClick={onNewFolder} />
        </div>
        <div className="stg-tree">
          <FolderTree nodes={childFolders('')} folders={folders} childFolders={childFolders}
                      expanded={expanded} setExpanded={setExpanded} active={view}
                      onOpen={onOpenFolder} onDelete={onDeleteFolder} rows={rows}
                      renamingId={renamingId} onStartRename={setRenamingId} onRename={commitRename} />
          {!folders.length && <div className="faint" style={{ fontSize: 'var(--t-2xs)', padding: '4px 10px' }}>Folders appear as files arrive.</div>}
        </div>

        {/* quota meter pinned to the rail bottom. A MEMBER sees only how much THEY uploaded (no plan
            limit — that's a workspace/owner concern); an admin/owner sees the whole workspace usage
            against the plan limit + the breakdown. */}
        <div className="stg-quota">
          <div className="stg-quota__head">
            <span className="mono strong" style={{ fontSize: 'var(--t-sm)' }}>{usedGb < 1 ? fmtBytes(usage ? usage.used_bytes : 0) : `${usedGb.toFixed(usedGb < 10 ? 2 : 0)} GB`}</span>
            <span className="faint" style={{ fontSize: 'var(--t-2xs)' }}>
              {usage && usage.can_view_all
                ? (usage.unlimited ? 'Unlimited' : (totalGb != null ? `of ${totalGb} GB` : ''))
                : 'you’ve uploaded'}
            </span>
          </div>
          {usage && usage.can_view_all && !usage.unlimited && (
            <div className="bar" style={{ marginTop: 8 }}>
              <SegBar usage={usage} pct={pct} />
            </div>
          )}
          {usage && usage.can_view_all && (
            <div className="faint mono" style={{ fontSize: 'var(--t-2xs)', marginTop: 8 }}>
              {usage.plan ? `${usage.plan} plan` : 'Storage'}
              {usage.over_bytes > 0 ? <span style={{ color: 'var(--danger)' }}> · {usage.over_gb} GB over{usage.overage_per_gb ? ` ($${usage.overage_cost})` : ''}</span> : null}
            </div>
          )}
          {usage && usage.can_view_all && <StatLegend usage={usage} />}
        </div>
      </aside>

      {/* ── MAIN ── */}
      <main className="stg-main">
        <header className="phead stg-head">
          {/* single compact row: breadcrumb · count · search · sort · layout · Folder */}
          <div className="stg-head__bar">
            <span style={{ flex: 1 }} />
            {/* item count sits on the RIGHT with the toolbar controls (was center-left after the crumbs) */}
            <span className="mono faint" style={{ fontSize: 'var(--t-xs)', flex: 'none' }}>{total} item{total === 1 ? '' : 's'}</span>
            <Search className="stg-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files…" />
            <Select value={sort} options={SORT_OPTS} onChange={setSort} sm search={false} />
            <div className="seg seg--box" role="tablist">
              <button className={`seg__item${layout === 'list' ? ' seg__item--active' : ''}`} onClick={() => setLayout('list')} title="List"><Icon name="layers" size={15} /></button>
              <button className={`seg__item${layout === 'grid' ? ' seg__item--active' : ''}`} onClick={() => setLayout('grid')} title="Grid"><Icon name="grid" size={15} /></button>
            </div>
            <Button size="sm" icon="plus" onClick={onNewFolder}>Folder</Button>
          </div>
        </header>

        <div className="view__pad stg-body">
          {/* FOLDERS — atmos .ptile tile grid */}
          {subFolders.length > 0 && (
            <section className="stg-section">
              <h3 className="stg-section__h">Folders <span className="mono faint">{subFolders.length}</span></h3>
              <div className="ptile-grid">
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
            <div className="ptile-grid">{Array.from({ length: 8 }).map((_, i) => <span key={i} className="skel" style={{ height: 130, display: 'block' }} />)}</div>
          ) : !rows.length ? (
            subFolders.length ? null
              : <StorageEmpty view={view} onUpload={() => fileInputRef.current && fileInputRef.current.click()} onNavigate={onNavigate} />
          ) : (
            <section className="stg-section">
              {subFolders.length > 0 && <h3 className="stg-section__h">Files <span className="mono faint">{total}</span></h3>}
              {layout === 'grid' ? (
                <div className="ptile-grid">
                  {rows.map((it) => (
                    <FileCard key={it.id} it={it} active={selected && selected.id === it.id}
                              onOpen={() => openItem(it)} onView={() => openViewer(it)} onStar={(e) => onStar(it, e)} />
                  ))}
                </div>
              ) : (
                <div className="tbl stg-tbl">
                  <div className="stg-tbl__head">
                    <span>Name</span><span>Source</span><span className="td-right">Size</span><span className="td-right">Modified</span><span />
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
            <div className="row center" style={{ padding: '18px 0' }}>
              <Button size="sm" variant="ghost" onClick={() => loadRows(page + 1, true)} disabled={loading}
                      icon={loading ? <Spinner size={13} /> : undefined}>
                {loading ? 'Loading…' : 'Load more'}
              </Button>
            </div>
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
        <div className="stg-drop">
          <div className="stg-drop__card">
            <Icon name="upload" size={30} style={{ color: 'var(--accent)' }} />
            <div className="strong" style={{ fontSize: 'var(--t-lg)', marginTop: 10 }}>Drop to add to storage</div>
            <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 4 }}>Files are indexed by name &amp; size — no bytes leave your machine.</div>
          </div>
        </div>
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
        <div className={`stg-tree__row${active === f.id ? ' stg-tree__row--active' : ''}`} style={{ paddingLeft: 10 + depth * 14 }}
             onClick={() => !renaming && onOpen(f.id)} onDoubleClick={() => onStartRename(f.id)}>
          <button className="stg-tree__caret" onClick={kids.length ? toggle : undefined}>
            {kids.length ? <Icon name={isOpen ? 'chevDown' : 'chevRight'} size={13} /> : null}
          </button>
          <Icon name="layers" size={16} className="faint" />
          {renaming ? (
            <input className="input stg-tree__input" autoFocus defaultValue={f.name}
                   onClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()}
                   onBlur={(e) => onRename(f.id, e.target.value)}
                   onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = f.name; e.currentTarget.blur(); } }} />
          ) : (
            <span className="stg-tree__name">{f.name}</span>
          )}
          <button className="stg-tree__act" title="Rename" onClick={(e) => { e.stopPropagation(); onStartRename(f.id); }}><Icon name="edit" size={13} /></button>
          <button className="stg-tree__act" title="Delete folder" onClick={(e) => { e.stopPropagation(); onDelete(f); }}><Icon name="trash" size={13} /></button>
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
  if (!segs.length) return <div className="bar__fill" style={{ width: `${pct}%`, background: 'var(--accent)' }} />;
  return (
    <div className="stg-segbar">
      {segs.map(([s, v]) => (
        <i key={s} style={{ width: `${Math.max(1.5, (v.bytes / total) * 100)}%`, background: srcMeta(s).color }}
           title={`${srcMeta(s).label} · ${fmtBytes(v.bytes)}`} />
      ))}
    </div>
  );
}
function StatLegend({ usage }) {
  const bySource = (usage && usage.stats && usage.stats.by_source) || {};
  const segs = Object.entries(bySource).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 5);
  if (!segs.length) return null;
  return (
    <ul className="stg-legend">
      {segs.map(([s, v]) => (
        <li key={s}><i style={{ background: srcMeta(s).color }} /><span>{srcMeta(s).label}</span><b className="mono">{v.count}</b></li>
      ))}
    </ul>
  );
}

// ── folder glyph, themed to the product accent (Finder / Eden form, orange fill) ──
function FolderGlyph({ size = 64 }) {
  return (
    <svg width={size} height={size * 0.78} viewBox="0 0 64 50" fill="none" aria-hidden="true">
      <path d="M2 8a3 3 0 0 1 3-3h15l5 6h34a3 3 0 0 1 3 3v30a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z"
            fill="color-mix(in oklab, var(--accent), transparent 84%)"
            stroke="color-mix(in oklab, var(--accent), transparent 45%)" strokeWidth="1.5" />
    </svg>
  );
}

// ── folder tile — atmos .ptile (double-click to open · hover rename / delete) ──
function FolderTile({ f, onOpen, onDelete, renaming, onStartRename, onRename }) {
  const sub = f.count ? `${f.count} item${f.count === 1 ? '' : 's'}` : 'Empty';
  return (
    <div className="ptile stg-ptile" onDoubleClick={renaming ? undefined : onOpen}
         onClick={(e) => { if (!renaming && e.detail === 0) onOpen(); }}
         role="button" tabIndex={0} aria-label={f.name}
         onKeyDown={(e) => { if (!renaming && e.key === 'Enter') onOpen(); }}>
      <div className="stg-ptile__acts">
        <button title="Rename" onClick={(e) => { e.stopPropagation(); onStartRename(); }}><Icon name="edit" size={13} /></button>
        <button title="Delete folder" onClick={(e) => { e.stopPropagation(); onDelete(); }}><Icon name="trash" size={13} /></button>
      </div>
      <span className="stg-ptile__glyph"><FolderGlyph size={64} /></span>
      {renaming ? (
        <input className="input stg-ptile__input" autoFocus defaultValue={f.name}
               onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
               onFocus={(e) => e.target.select()}
               onBlur={(e) => onRename(e.target.value)}
               onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = f.name; e.currentTarget.blur(); } }} />
      ) : (
        <span className="stg-ptile__name" title={f.name}>{f.name}</span>
      )}
      <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{sub}</span>
    </div>
  );
}

// ── grid card ──
function FileCard({ it, active, onOpen, onView, onStar }) {
  const sm = srcMeta(it.source);
  return (
    <div className={`ptile stg-ptile${active ? ' stg-ptile--active' : ''}`} onClick={onOpen} onDoubleClick={onView} tabIndex={0}
         onKeyDown={(e) => { if (e.key === 'Enter') onView(); }}>
      <div className="stg-ptile__top">
        <FileGlyph kind={it.file_kind} ext={it.ext} size={46} />
        <span className="chip" style={{ '--chip-fg': sm.color, borderColor: `color-mix(in oklab, ${sm.color}, transparent 55%)` }}>
          {it.source === 'recording' && <i className="dot dot--danger" style={{ marginRight: 4 }} />}{sm.badge}
        </span>
        <button className="stg-ptile__star" onClick={onStar} title={it.starred ? 'Unstar' : 'Star'}>
          <Icon name="star" size={15} style={it.starred ? { color: 'var(--accent)' } : undefined} />
        </button>
        <div className="stg-ptile__hover">
          <button onClick={(e) => { e.stopPropagation(); onView(); }} title="View"><Icon name="eye" size={15} /></button>
          <a href={storageDownloadUrl(it.id)} download={it.name} onClick={(e) => e.stopPropagation()} title="Download"><Icon name="upload" size={15} /></a>
        </div>
      </div>
      <div className="stg-ptile__name" title={it.name}>{midTrunc(it.name, 30)}</div>
      <div className="stg-ptile__meta">
        {(it.created_by && (it.created_by.avatar || it.created_by.name)) ? (
          <span className="stg-by" title={`Uploaded by ${it.created_by.name || it.created_by.email || 'someone'}`}>
            <UserAvatar user={{ id: it.created_by.id, name: it.created_by.name, email: it.created_by.email, avatar: it.created_by.avatar }}
                        size={16} showStatus={false} avatarStyle={{ borderRadius: '50%' }} />
          </span>
        ) : null}
        <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{fmtBytes(it.size_bytes)} · {fmtWhen(it.created_at)}</span>
      </div>
    </div>
  );
}

// ── list row ──
function FileRow({ it, active, onOpen, onView, onStar, onDelete }) {
  const sm = srcMeta(it.source);
  return (
    <div className={`stg-tbl__row${active ? ' stg-tbl__row--active' : ''}`} onClick={onOpen} onDoubleClick={onView}>
      <div className="stg-tbl__name">
        <FileGlyph kind={it.file_kind} ext={it.ext} size={26} />
        {(it.created_by && (it.created_by.avatar || it.created_by.name)) ? (
          <span className="stg-by" title={`Uploaded by ${it.created_by.name || it.created_by.email || 'someone'}`}>
            <UserAvatar user={{ id: it.created_by.id, name: it.created_by.name, email: it.created_by.email, avatar: it.created_by.avatar }}
                        size={20} showStatus={false} avatarStyle={{ borderRadius: '50%' }} />
          </span>
        ) : null}
        <div className="col" style={{ minWidth: 0 }}>
          <span title={it.name}>{midTrunc(it.name, 48)}</span>
          {it.preview ? <small className="faint">{it.preview.slice(0, 70)}</small> : null}
        </div>
      </div>
      <div><span className="chip" style={{ '--chip-fg': sm.color }}>{it.source === 'recording' && <i className="dot dot--danger" style={{ marginRight: 4 }} />}{sm.label}</span></div>
      <div className="mono td-right">{fmtBytes(it.size_bytes)}</div>
      <div className="mono faint td-right">{fmtWhen(it.created_at)}</div>
      <div className="stg-tbl__acts">
        <button onClick={(e) => { e.stopPropagation(); onView(); }} title="View"><Icon name="eye" size={14} /></button>
        <a href={storageDownloadUrl(it.id)} download={it.name} onClick={(e) => e.stopPropagation()} title="Download"><Icon name="upload" size={14} /></a>
        <button onClick={(e) => { e.stopPropagation(); onStar(e); }} title="Star"><Icon name="star" size={14} style={it.starred ? { color: 'var(--accent)' } : undefined} /></button>
        <button onClick={(e) => { e.stopPropagation(); onDelete(); }} title="Remove"><Icon name="trash" size={14} /></button>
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
    <aside className="drail stg-inspector">
      <div className="drail__head">
        <span className="chip" style={{ '--chip-fg': sm.color }}>{sm.label}</span>
        <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} title="Close" />
      </div>
      <div className="stg-inspector__glyph">
        <FileGlyph kind={it.file_kind} ext={it.ext} size={72} />
      </div>
      <div className="stg-inspector__name">
        {editing ? (
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
                 onBlur={() => { setEditing(false); if (name.trim() && name !== it.name) onRename(name.trim()); }}
                 onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(it.name); setEditing(false); } }} />
        ) : (
          <h3 onClick={() => setEditing(true)} title="Click to rename">{it.name}</h3>
        )}
      </div>
      {it.preview ? <div className="stg-inspector__preview faint">{it.preview}</div> : null}
      <dl className="stg-dl">
        <dt>Kind</dt><dd>{it.file_kind}{it.ext ? ` · .${it.ext}` : ''}</dd>
        <dt>Size</dt><dd className="mono">{fmtBytes(it.size_bytes)}</dd>
        {it.mime ? <><dt>Type</dt><dd className="mono faint">{it.mime}</dd></> : null}
        <dt>Source</dt><dd><span className="chip" style={{ '--chip-fg': sm.color }}>{sm.label}</span></dd>
        <dt>Added</dt><dd className="mono">{fmtWhen(it.created_at)}</dd>
        {it.created_by && it.created_by.name ? <><dt>By</dt><dd>{it.created_by.name}</dd></> : null}
      </dl>
      <div className="stg-inspector__ref">
        <span className="label">Stored as</span>
        <code className="mono">{it.content_ref || `${it.source}:${it.source_id || it.id}`}</code>
        <p className="faint" style={{ fontSize: 'var(--t-2xs)' }}>Indexed reference — the original lives where it was created. No bytes are copied.</p>
      </div>
      <div className="row gap2" style={{ marginTop: 14 }}>
        <Button size="sm" icon="eye" onClick={onView}>View</Button>
        <a className="btn btn--sm" href={storageDownloadUrl(it.id)} download={it.name}><Icon name="upload" size={14} /> Download</a>
      </div>
      <div className="row gap2" style={{ marginTop: 8 }}>
        <Button size="sm" variant="ghost" icon="star" onClick={onStar}>{it.starred ? 'Starred' : 'Star'}</Button>
        <Button size="sm" variant="danger" icon="trash" onClick={onDelete}>Remove</Button>
      </div>
    </aside>
  );
}

// ── empty state (atmos EmptyState) ──
function StorageEmpty({ view, onUpload, onNavigate }) {
  return (
    <AtmosEmpty
      icon="layers"
      title={view === 'starred' ? 'No starred files yet' : 'Your storage is empty'}
    >
      <p>Files land here automatically as you work — meeting recordings, files added to initiatives and pages,
        exported reports, chat attachments, and web scrapes all appear in their own folders. You can also add files directly.</p>
      <div className="row gap2" style={{ marginTop: 12, justifyContent: 'center' }}>
        <Button icon="upload" onClick={onUpload}>Upload a file</Button>
        {onNavigate && <Button variant="ghost" iconRight="arrowR" onClick={() => onNavigate('initiatives')}>Go to Initiatives</Button>}
      </div>
    </AtmosEmpty>
  );
}
