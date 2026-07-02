'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  listStorage, listFolders, getStorageUsage, getStorageItem,
  createFolder, renameFolder, deleteFolder, updateItem, deleteItem, uploadFile, storageDownloadUrl,
} from '@/lib/storageApi';
import { toast, confirmDialog } from '@/lib/notify';
import { Button, IconButton, Icon, Select, Search, EmptyState as AtmosEmpty, Spinner } from '@/components/atmos-ui';
import FileViewer from './FileViewer';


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
function FileGlyph({ kind, ext, size = 40 }) {
  const tint = kindTint(kind);
  const label = (ext || kind || '').slice(0, 4).toUpperCase();
  return (
    <></>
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
    <div 
         onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
         onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
         onDrop={onDrop}>
      {/* ── LEFT RAIL ── */}
      <aside >
        <div >
          <span >Storage</span>
          <Button size="sm" icon="upload" onClick={() => fileInputRef.current && fileInputRef.current.click()}>Upload</Button>
        </div>

        <nav >
          {SMART_VIEWS.map((v) => (
            <button key={v.id}  onClick={() => { setView(v.id); setSelected(null); }}>
              <Icon name={v.icon} size={16} /><span>{v.label}</span>
            </button>
          ))}
        </nav>

        <div >
          <span>Folders</span>
          <IconButton variant="ghost" size="sm" icon="plus" title="New folder" onClick={onNewFolder} />
        </div>
        <div >
          <FolderTree nodes={childFolders('')} folders={folders} childFolders={childFolders}
                      expanded={expanded} setExpanded={setExpanded} active={view}
                      onOpen={onOpenFolder} onDelete={onDeleteFolder} rows={rows}
                      renamingId={renamingId} onStartRename={setRenamingId} onRename={commitRename} />
          {!folders.length && <div >Folders appear as files arrive.</div>}
        </div>

        {/* quota meter pinned to the rail bottom */}
        <div >
          <div >
            <span >{usedGb < 1 ? fmtBytes(usage ? usage.used_bytes : 0) : `${usedGb.toFixed(usedGb < 10 ? 2 : 0)} GB`}</span>
            <span >{usage && usage.unlimited ? 'Unlimited' : (totalGb != null ? `of ${totalGb} GB` : '')}</span>
          </div>
          {!(usage && usage.unlimited) && (
            <div >
              <SegBar usage={usage} pct={pct} />
            </div>
          )}
          <div >
            {usage && usage.plan ? `${usage.plan} plan` : 'Storage'}
            {usage && usage.over_bytes > 0 ? <span > · {usage.over_gb} GB over{usage.overage_per_gb ? ` ($${usage.overage_cost})` : ''}</span> : null}
          </div>
          <StatLegend usage={usage} />
        </div>
      </aside>

      {/* ── MAIN ── */}
      <main >
        <header >
          <div >
            <div >
              <button  onClick={() => setView('all')}><Icon name="home" size={15} /></button>
              {crumbs.map((c) => (
                <span key={c.id} >
                  <Icon name="chevRight" size={13}  />
                  <button  onClick={() => setView(c.id)}>{c.name}</button>
                </span>
              ))}
              {!isFolderView && <span >{SMART_VIEWS.find((v) => v.id === view)?.label}</span>}
            </div>
            <Search  value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files…" />
          </div>
          <div >
            <div >
              <span >{total} item{total === 1 ? '' : 's'}</span>
            </div>
            <div >
              <Select value={sort} options={SORT_OPTS} onChange={setSort} sm search={false}  />
              <div  role="tablist">
                <button  onClick={() => setLayout('list')} title="List"><Icon name="layers" size={15} /></button>
                <button  onClick={() => setLayout('grid')} title="Grid"><Icon name="grid" size={15} /></button>
              </div>
              <Button size="sm" icon="plus" onClick={onNewFolder}>Folder</Button>
            </div>
          </div>
        </header>

        <div >
          {/* FOLDERS — atmos .ptile tile grid */}
          {subFolders.length > 0 && (
            <section >
              <h3 >Folders <span >{subFolders.length}</span></h3>
              <div >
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
            <div >{Array.from({ length: 8 }).map((_, i) => <div key={i}  />)}</div>
          ) : !rows.length ? (
            subFolders.length ? null
              : <StorageEmpty view={view} onUpload={() => fileInputRef.current && fileInputRef.current.click()} onNavigate={onNavigate} />
          ) : (
            <section >
              {subFolders.length > 0 && <h3 >Files <span >{total}</span></h3>}
              {layout === 'grid' ? (
                <div >
                  {rows.map((it) => (
                    <FileCard key={it.id} it={it} active={selected && selected.id === it.id}
                              onOpen={() => openItem(it)} onView={() => openViewer(it)} onStar={(e) => onStar(it, e)} />
                  ))}
                </div>
              ) : (
                <div >
                  <div >
                    <span>Name</span><span>Source</span><span >Size</span><span >Modified</span><span />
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
            <div >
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
        <div ><div ><Icon name="upload" size={30}  />
          <div >Drop to add to storage</div>
          <div >Files are indexed by name &amp; size — no bytes leave your machine.</div></div></div>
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
        <div  
             onClick={() => !renaming && onOpen(f.id)} onDoubleClick={() => onStartRename(f.id)}>
          <button  onClick={kids.length ? toggle : undefined}>
            {kids.length ? <Icon name="chevRight" size={13} /> : null}
          </button>
          <Icon name="layers" size={16}  />
          {renaming ? (
            <input  autoFocus defaultValue={f.name}
                   onClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()}
                   onBlur={(e) => onRename(f.id, e.target.value)}
                   onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = f.name; e.currentTarget.blur(); } }} />
          ) : (
            <span >{f.name}</span>
          )}
          <button  title="Rename" onClick={(e) => { e.stopPropagation(); onStartRename(f.id); }}><Icon name="edit" size={13} /></button>
          <button  title="Delete folder" onClick={(e) => { e.stopPropagation(); onDelete(f); }}><Icon name="trash" size={13} /></button>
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
  if (!segs.length) return <div ><i  /></div>;
  return (
    <div >
      {segs.map(([s, v]) => (
        <i key={s}  title={`${srcMeta(s).label} · ${fmtBytes(v.bytes)}`} />
      ))}
    </div>
  );
}
function StatLegend({ usage }) {
  const bySource = (usage && usage.stats && usage.stats.by_source) || {};
  const segs = Object.entries(bySource).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 5);
  if (!segs.length) return null;
  return (
    <ul >
      {segs.map(([s, v]) => (
        <li key={s}><i  /><span>{srcMeta(s).label}</span><b >{v.count}</b></li>
      ))}
    </ul>
  );
}

// ── folder glyph, themed to the product accent (Finder / Eden form, orange fill) ──
function FolderGlyph({ size = 64 }) {
  return (
    <></>
  );
}

// ── folder tile — atmos .ptile (double-click to open · hover rename / delete) ──
function FolderTile({ f, onOpen, onDelete, renaming, onStartRename, onRename }) {
  const sub = f.count ? `${f.count} item${f.count === 1 ? '' : 's'}` : 'Empty';
  return (
    <div  onDoubleClick={renaming ? undefined : onOpen}
         onClick={(e) => { if (!renaming && e.detail === 0) onOpen(); }}
         role="button" tabIndex={0} title="Double-click to open"
         onKeyDown={(e) => { if (!renaming && e.key === 'Enter') onOpen(); }}>
      <div >
        <button  title="Rename" onClick={(e) => { e.stopPropagation(); onStartRename(); }}><Icon name="edit" size={13} /></button>
        <button  title="Delete folder" onClick={(e) => { e.stopPropagation(); onDelete(); }}><Icon name="trash" size={13} /></button>
      </div>
      <span ><FolderGlyph size={64} /></span>
      {renaming ? (
        <input  autoFocus defaultValue={f.name}
               onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
               onFocus={(e) => e.target.select()}
               onBlur={(e) => onRename(e.target.value)}
               onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = f.name; e.currentTarget.blur(); } }} />
      ) : (
        <span  title={f.name}>{f.name}</span>
      )}
      <span >{sub}</span>
    </div>
  );
}

// ── grid card ──
function FileCard({ it, active, onOpen, onView, onStar }) {
  const sm = srcMeta(it.source);
  return (
    <div  onClick={onOpen} onDoubleClick={onView} tabIndex={0}
         title="Double-click to open" onKeyDown={(e) => { if (e.key === 'Enter') onView(); }}>
      <div >
        <FileGlyph kind={it.file_kind} ext={it.ext} size={46} />
        <span  >{it.source === 'recording' && <i  />}{sm.badge}</span>
        <button  onClick={onStar} title={it.starred ? 'Unstar' : 'Star'}><Icon name="star" size={15} /></button>
        <div >
          <button onClick={(e) => { e.stopPropagation(); onView(); }} title="View"><Icon name="eye" size={15} /></button>
          <a href={storageDownloadUrl(it.id)} download={it.name} onClick={(e) => e.stopPropagation()} title="Download"><Icon name="upload" size={15} /></a>
        </div>
      </div>
      <div  title={it.name}>{midTrunc(it.name, 30)}</div>
      <div ><span>{fmtBytes(it.size_bytes)}</span><span>·</span><span>{fmtWhen(it.created_at)}</span></div>
    </div>
  );
}

// ── list row ──
function FileRow({ it, active, onOpen, onView, onStar, onDelete }) {
  const sm = srcMeta(it.source);
  return (
    <div  onClick={onOpen} onDoubleClick={onView} title="Double-click to open">
      <div >
        <FileGlyph kind={it.file_kind} ext={it.ext} size={26} />
        <div ><span title={it.name}>{midTrunc(it.name, 48)}</span>
          {it.preview ? <small>{it.preview.slice(0, 70)}</small> : null}</div>
      </div>
      <div ><span  >{it.source === 'recording' && <i  />}{sm.label}</span></div>
      <div >{fmtBytes(it.size_bytes)}</div>
      <div >{fmtWhen(it.created_at)}</div>
      <div >
        <button onClick={(e) => { e.stopPropagation(); onView(); }} title="View"><Icon name="eye" size={14} /></button>
        <a href={storageDownloadUrl(it.id)} download={it.name} onClick={(e) => e.stopPropagation()} title="Download"><Icon name="upload" size={14} /></a>
        <button  onClick={(e) => { e.stopPropagation(); onStar(e); }} title="Star"><Icon name="star" size={14} /></button>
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
    <aside >
      <div >
        <span >{sm.label}</span>
        <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} title="Close" />
      </div>
      <div >
        <FileGlyph kind={it.file_kind} ext={it.ext} size={72} />
      </div>
      <div >
        {editing ? (
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)}
                 onBlur={() => { setEditing(false); if (name.trim() && name !== it.name) onRename(name.trim()); }}
                 onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(it.name); setEditing(false); } }} />
        ) : (
          <h3 onClick={() => setEditing(true)} title="Click to rename">{it.name}</h3>
        )}
      </div>
      {it.preview ? <div >{it.preview}</div> : null}
      <dl >
        <dt>Kind</dt><dd>{it.file_kind}{it.ext ? ` · .${it.ext}` : ''}</dd>
        <dt>Size</dt><dd >{fmtBytes(it.size_bytes)}</dd>
        {it.mime ? <><dt>Type</dt><dd >{it.mime}</dd></> : null}
        <dt>Source</dt><dd><span  >{sm.label}</span></dd>
        <dt>Added</dt><dd >{fmtWhen(it.created_at)}</dd>
        {it.created_by && it.created_by.name ? <><dt>By</dt><dd>{it.created_by.name}</dd></> : null}
      </dl>
      <div >
        <span >Stored as</span>
        <code >{it.content_ref || `${it.source}:${it.source_id || it.id}`}</code>
        <p >Indexed reference — the original lives where it was created. No bytes are copied.</p>
      </div>
      <div >
        <Button size="sm" icon="eye" onClick={onView}>View</Button>
        <a  href={storageDownloadUrl(it.id)} download={it.name}><Icon name="upload" size={14} /> Download</a>
      </div>
      <div >
        <Button size="sm" variant="ghost"  icon="star" onClick={onStar}>{it.starred ? 'Starred' : 'Star'}</Button>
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
      <div >
        <Button icon="upload" onClick={onUpload}>Upload a file</Button>
        {onNavigate && <Button variant="ghost" iconRight="arrowR" onClick={() => onNavigate('initiatives')}>Go to Initiatives</Button>}
      </div>
    </AtmosEmpty>
  );
}
