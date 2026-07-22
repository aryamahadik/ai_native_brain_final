'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  listStorage, listFolders, getStorageUsage, getStorageItem,
  createFolder, renameFolder, deleteFolder, updateItem, deleteItem, uploadFile, storageDownloadUrl, downloadStorageItem,
} from '@/lib/storageApi';
import { toast, confirmDialog } from '@/lib/notify';
import { clearShellNav, setShellNav } from '@/lib/shellNav';
import { Button, IconButton, Icon, Select, Tabs, EmptyState as AtmosEmpty, Spinner, useMenu } from '@/components/atmos-ui';
import SectionFilter, { TopBarSearch } from '@/components/common/SectionFilter';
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
  // The backend stores '%Y-%m-%dT%H:%M:%S' in UTC with NO timezone suffix (storage/store.py).
  // Per spec a date-time with no offset parses as LOCAL, so every timestamp was silently shifted
  // by the viewer's offset (+5:30 in IST — enough to flip Today/Yesterday). Force UTC when the
  // string carries no offset of its own.
  const s = String(iso).replace(' ', 'T');
  const d = new Date(/(?:Z|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s}Z`);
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

// The four scopes. These used to be rows in the left rail; they are now the page's tab strip —
// primary navigation belongs on the page, not hidden behind a control.
const SMART_VIEWS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'all', label: 'All files', icon: 'layers' },
  { id: 'recent', label: 'Recent', icon: 'clock' },
  { id: 'starred', label: 'Starred', icon: 'star' },
];
const SMART_IDS = ['home', 'all', 'recent', 'starred'];

// file_kind values the backend actually stores (storage/store.py) — offered as a filter row.
// `source` options are derived from LIVE usage stats instead of being hardcoded, so the list only
// ever shows sources this workspace really has.
const KIND_OPTS = [
  { value: 'all', label: 'Any kind' },
  { value: 'pdf', label: 'PDF' }, { value: 'doc', label: 'Document' },
  { value: 'sheet', label: 'Spreadsheet' }, { value: 'slides', label: 'Slides' },
  { value: 'image', label: 'Image' }, { value: 'video', label: 'Video' },
  { value: 'audio', label: 'Audio' }, { value: 'archive', label: 'Archive' },
  { value: 'code', label: 'Code' }, { value: 'file', label: 'Other' },
];
const SORTS = [
  { id: 'recent', label: 'Recent first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'name', label: 'Name (A–Z)' },
  { id: 'name_desc', label: 'Name (Z–A)' },
  { id: 'size', label: 'Largest first' },
  { id: 'size_asc', label: 'Smallest first' },
];
const SORT_OPTS = SORTS.map((s) => ({ value: s.id, label: s.label }));

export default function StoragePage({ onNavigate, openFileId, onConsumeOpen, onOpenChange, can = () => true }) {
  const [folders, setFolders] = useState([]);
  const [usage, setUsage] = useState(null);
  const [view, setView] = useState('home');        // 'home' | 'all' | 'recent' | 'starred' | <folderId>
  const [rows, setRows] = useState([]);
  const [latest, setLatest] = useState([]);        // Home-only "Latest files" strip (its own fetch)
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('recent');
  // Source / kind filters. The backend has supported both since day one (storage/store.py
  // list_items) and storageApi already forwarded them — no UI ever set them. The capacity strip's
  // legend and the header Filter control both drive `source`, so they stay in lockstep.
  const [source, setSource] = useState('all');
  const [kind, setKind] = useState('all');
  const [layout, setLayout] = useState(() => {
    try {
      const saved = localStorage.getItem('atmos_storage_layout');
      return saved === 'list' || saved === 'grid' ? saved : 'grid';
    } catch {
      return 'grid';
    }
  });     // 'grid' | 'list'
  const [selected, setSelected] = useState(null);   // open item (inspector)
  const [viewing, setViewing] = useState(null);     // item shown in the Quick Look viewer
  // Report the open file UP so the shell keeps /storage/:id in the URL (inbound is the openFileId prop).
  useEffect(() => { onOpenChange?.(viewing?.id || null); }, [viewing, onOpenChange]);
  // A bare folder id again — and it is SAFE now. The old value was {id, surface} because a root
  // folder rendered in BOTH the tree rail and the tile grid, so one id mounted TWO autoFocus inputs
  // in a single commit; they stole focus from each other and the blur handler committed/cancelled
  // before a keystroke landed. Removing the rail removes the second surface, so a folder can only
  // ever have one rename input. (If a second surface is ever added back, re-scope this.)
  const [renaming, setRenaming] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);
  const debRef = useRef(null);
  const reqRef = useRef(0);         // load sequence — only the NEWEST request may commit rows

  useEffect(() => {
    try { localStorage.setItem('atmos_storage_layout', layout); } catch { /* ignore */ }
  }, [layout]);

  // ── LOCATION CHANGE — drop the old location's rows BEFORE they can paint ──
  // Opening a folder only flipped `view`; `rows` still held the PREVIOUS location's files, so the
  // render gate below (`loading && !rows.length`) saw a non-empty list, skipped the skeleton, and
  // painted those stale files until the fetch landed ~1s later — an EMPTY folder visibly showed
  // files that then vanished. Adjusting state during render (React's documented "value from a
  // previous render" pattern) re-renders before the browser paints, so the wrong rows never show.
  // `loading` MUST flip here too: a cleared list with loading=false falls straight through to the
  // EMPTY state, which would just trade one wrong screen ("no files") for another for that second.
  // The key is view+filters, not just view: switching the source/kind filter changes the result set
  // exactly like navigating does, so it needs the same stale-rows guard.
  const locKey = `${view} ${source} ${kind}`;
  const [loadedView, setLoadedView] = useState(locKey);
  if (loadedView !== locKey) {
    setLoadedView(locKey);
    setRows([]);
    setTotal(0);
    setHasMore(false);
    setPage(1);
    setLoading(true);
  }

  // Folders are workspace-SHARED structure, so the server requires `storage.view_all` to
  // create/rename/delete one (storage/api_routes.py::_forbidden_folder). That permission is
  // `elevated` — every default viewer/engineer was 403'd while the UI cheerfully rendered the
  // buttons. `can` was already threaded in from page.js and never called; call it.
  const canManageFolders = can('storage.view_all');
  const openMenu = useMenu();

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
    // Same defect class as the stale-rows flash above, but PERSISTENT: navigate A → B fast enough
    // and A's slower response lands last, dropping A's files into B for good. Only the newest
    // request commits; a superseded one leaves `loading` alone since the winner still owns it.
    const req = ++reqRef.current;
    setLoading(true);
    const opts = { page: p, pageSize: 60, sort, q };
    if (source !== 'all') opts.source = source;
    if (kind !== 'all') opts.fileKind = kind;
    if (view === 'home') opts.folderId = '__root__';      // Home: loose files only — never files inside a folder
    else if (view === 'starred') opts.starred = true;
    else if (isFolderView) opts.folderId = view;
    // 'all' / 'recent' → no folder filter (every file, on purpose)
    if (view === 'recent') opts.sort = 'recent';
    const res = await listStorage(opts);
    if (req !== reqRef.current) return;
    setTotal(res.total || 0);
    setHasMore(!!res.has_more);
    setPage(res.page || p);
    setRows((prev) => (append ? [...prev, ...(res.rows || [])] : (res.rows || [])));
    setLoading(false);
  }, [view, sort, q, source, kind, isFolderView]);

  useEffect(() => { loadFolders(); loadUsage(); }, [loadFolders, loadUsage]);
  useEffect(() => { loadRows(1, false); /* eslint-disable-next-line */ }, [view, sort, source, kind]);
  // "Latest files" is a dashboard affordance, NOT a filter surface — it must stay newest-first
  // regardless of the table's sort/search, so it fetches independently instead of slicing `rows`.
  // Guard matches the RENDER gate (isHome && !q) so we never fetch for a hidden strip — typing in
  // the Home search changes `total`, which would otherwise fire a round-trip nobody can see.
  useEffect(() => {
    if (!isHome || q) { setLatest((l) => (l.length ? [] : l)); return; }
    let alive = true;
    listStorage({ sort: 'recent', pageSize: 6 }).then((r) => { if (alive) setLatest((r && r.rows) || []); });
    return () => { alive = false; };
  }, [isHome, q, total]);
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
  const countLabel = (() => {
    const n = subFolders.length;
    const files = `${total} file${total === 1 ? '' : 's'}`;
    return n ? `${n} folder${n === 1 ? '' : 's'} · ${files}` : files;
  })();

  // ── actions ──
  const onOpenFolder = (fid) => { setView(fid); setSelected(null); setQ(''); };
  // Single-click SELECTS a folder (shows its info, like the reference's Information panel);
  // double-click OPENS it — the desktop convention. Before, a single click did nothing at all.
  // Tagged __folder so the inspector can branch; it is NOT an item id (getStorageItem would 404).
  const onSelectFolder = (f) => setSelected({ __folder: true, ...f });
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
    const next = !it.starred;
    const paint = (v) => {
      setRows((rs) => rs.map((r) => (r.id === it.id ? { ...r, starred: v } : r)));
      setLatest((ls) => ls.map((r) => (r.id === it.id ? { ...r, starred: v } : r)));
      setSelected((s) => (s && s.id === it.id ? { ...s, starred: v } : s));
    };
    paint(next);                                   // optimistic
    const r = await updateItem(it.id, { starred: next });
    if (!r.ok) { paint(!next); toast('Could not update that file'); }   // roll back, don't lie
  };
  const onDelete = async (it) => {
    const ok = await confirmDialog(
      `“${it.name}” will be removed from your storage index. The original stays where it was created.`,
      { title: 'Remove from storage?', confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    // Check the result before claiming success: this used to drop the row and toast "Removed"
    // even on a 403/500, so the file silently reappeared on the next refresh.
    const r = await deleteItem(it.id);
    if (!r.ok) {
      // Deliberately generic: the ITEM routes answer 200 {ok:false, error:'not_found'} — never 403 —
      // for a file you may not touch, precisely so the reply can't confirm the file exists
      // (storage/api_routes.py::_forbidden_item). A permission-specific message would leak that.
      toast('Could not remove that file');
      return;
    }
    // Only decrement when the file was actually part of THIS location's count. The Latest-files
    // strip is unfiltered, so it can surface a file that lives inside a folder — deleting that
    // from Home must not decrement Home's root-only total.
    const counted = rows.some((x) => x.id === it.id);
    setRows((rs) => rs.filter((x) => x.id !== it.id));
    setLatest((ls) => ls.filter((x) => x.id !== it.id));
    if (counted) setTotal((t) => Math.max(0, t - 1));
    if (selected && selected.id === it.id) setSelected(null);
    loadUsage();
    toast('Removed from storage');
  };
  const onNewFolder = async () => {
    // Create a fresh folder under the current location, then drop straight into inline-rename
    // (no native prompt — §0 notify rule). You can make as many as you like.
    const r = await createFolder('New folder', isFolderView ? view : '');
    if (!r.ok || !r.id) {
      // Was a total silent no-op on a rejected create — the button read as dead.
      toast(r.status === 403 ? 'You don’t have permission to create folders'
                             : 'Could not create that folder');
      return;
    }
    // Folder tiles only render in Home or inside a folder — the flat 'all'/'recent'/'starred'
    // views list files only, so a folder created there would be invisible and its rename input
    // unreachable. Land on Home so the new (root) folder shows and can be renamed right away.
    if (!isFolderView && !isHome) setView('home');
    await loadFolders();
    setRenaming({ id: r.id, surface: 'tile' });   // it lands as a tile (we just forced Home)
  };
  const cancelRename = () => setRenaming(null);
  const commitRename = async (fid, name) => {
    const prev = folderById[fid];
    const n = (name || '').trim();
    setRenaming(null);
    if (!n || n === prev?.name) return false;  // no-op / Escape → zero writes (was POSTing the old name)
    // Optimistic: paint the new name the instant the input unmounts, roll back if the server says no.
    setFolders((fs) => fs.map((f) => (f.id === fid ? { ...f, name: n } : f)));
    const r = await renameFolder(fid, n);
    if (!r.ok) {
      setFolders((fs) => fs.map((f) => (f.id === fid ? { ...f, name: prev?.name ?? f.name } : f)));
      toast(r.status === 403 ? 'You don’t have permission to rename folders'
                             : 'Could not rename that folder');
      return false;
    }
    loadFolders();   // reconcile with the server
    return true;     // callers (the folder inspector) need to know before repainting their copy
  };
  const onDeleteFolder = async (f) => {
    const ok = await confirmDialog(
      `“${f.name}” will be removed. The files inside aren’t deleted — they move to “All files”.`,
      { title: 'Delete folder?', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    const r = await deleteFolder(f.id);
    if (!r.ok) {
      toast(r.status === 403 ? 'You don’t have permission to delete folders'
                             : 'Could not delete that folder');
      return;
    }
    if (view === f.id) setView('home');
    await Promise.all([loadFolders(), loadRows(1, false)]);
    toast('Folder deleted');
  };

  // ── RIGHT-CLICK CONTEXT MENUS (the ONLY way to reach the inspector / row actions now) ──
  // A cursor-positioned virtual anchor: useMenu positions off getBoundingClientRect, so a
  // zero-size rect at the click point drops the menu right where the user right-clicked.
  const cursorAnchor = (e) => ({
    getBoundingClientRect: () => ({
      left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY,
      width: 0, height: 0, x: e.clientX, y: e.clientY,
    }),
  });
  const onMoveToRoot = async (it) => {
    const r = await updateItem(it.id, { folder_id: '' });
    if (!r.ok) { toast('Could not move that file'); return; }
    await Promise.all([loadRows(1, false), loadFolders()]);   // it leaves this folder → refetch the location + folder counts
    toast('Moved to root');
  };
  const fileMenu = (it) => [
    { label: 'Open', icon: 'eye', onClick: () => openViewer(it) },
    { label: 'Information', icon: 'panelRight', onClick: () => openItem(it) },
    { sep: true },
    { label: 'Copy link', icon: 'copy', onClick: () => navigator.clipboard.writeText(storageDownloadUrl(it.id)) },
    { label: 'Move to root', icon: 'move', onClick: () => onMoveToRoot(it) },
    { label: 'Rename', icon: 'edit', onClick: () => openItem(it) },
    { label: 'Download', icon: 'arrowDn', onClick: () => downloadStorageItem(it.id, it.name) },
    { sep: true },
    { label: 'Delete', icon: 'trash', danger: true, onClick: () => onDelete(it) },
  ];
  const folderMenu = (f) => [
    { label: 'Open', icon: 'eye', onClick: () => onOpenFolder(f.id) },
    { label: 'Information', icon: 'panelRight', onClick: () => onSelectFolder(f) },
    ...(canManageFolders ? [
      { sep: true },
      { label: 'Rename', icon: 'edit', onClick: () => setRenaming({ id: f.id, surface: 'tile' }) },
      { label: 'Delete folder', icon: 'trash', danger: true, onClick: () => onDeleteFolder(f) },
    ] : []),
  ];
  const onCtx = (e, node, isFolder) => {
    e.preventDefault(); e.stopPropagation();
    openMenu(cursorAnchor(e), isFolder ? folderMenu(node) : fileMenu(node));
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

  // The inspector is an overlay drawer now, so it needs the overlay contract: Esc dismisses it.
  // (The scrim handles the click-away half.)
  useEffect(() => {
    if (!selected) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setSelected(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  // Source filter options come from the LIVE usage breakdown, so the control only ever offers
  // sources this workspace actually has (plus whatever is currently selected, so a filter can
  // always be cleared even if its last file just went away).
  const sourceOpts = useMemo(() => {
    const by = (usage && usage.stats && usage.stats.by_source) || {};
    const entries = Object.entries(by).sort((a, b) => (b[1].count || 0) - (a[1].count || 0));
    const opts = entries.map(([s, v]) => ({ value: s, label: srcMeta(s).label, count: v.count }));
    if (source !== 'all' && !opts.some((o) => o.value === source)) {
      opts.push({ value: source, label: srcMeta(source).label });
    }
    return [{ value: 'all', label: 'Any source' }, ...opts];
  }, [usage, source]);

  const heading = currentFolder?.name || SMART_VIEWS.find((v) => v.id === view)?.label || 'Storage';
  const filtered = source !== 'all' || kind !== 'all';

  return (
    <div className="view__pad view__pad--wide stg"
         onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
         onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
         onDrop={onDrop}>
      {/* Search lives in the breadcrumb bar — same as every other section. */}
      <TopBarSearch value={q} onChange={setQ} placeholder="Search files…" ariaLabel="Search files" />

      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">STORAGE</div>
          <h1>{heading}</h1>
          <div className="phead__sub">
            <span>{countLabel}</span>
            {usage ? <><span>·</span><span>{capacityLine(usage)}</span></> : null}
          </div>
        </div>
        <div className="row gap2">
          <SectionFilter
            ariaLabel="Filter files"
            rows={[
              { key: 'source', label: 'Source', value: source, onChange: setSource, options: sourceOpts },
              { key: 'kind', label: 'File kind', value: kind, onChange: setKind, options: KIND_OPTS },
            ]}
            onReset={() => { setSource('all'); setKind('all'); setQ(''); }}
          />
          <Select value={sort} options={SORT_OPTS} onChange={setSort} sm search={false} />
          <div className="seg seg--box" role="tablist" aria-label="Layout">
            <button className={`seg__item${layout === 'list' ? ' seg__item--active' : ''}`} onClick={() => setLayout('list')} title="List" aria-label="List layout"><Icon name="layers" size={15} /></button>
            <button className={`seg__item${layout === 'grid' ? ' seg__item--active' : ''}`} onClick={() => setLayout('grid')} title="Grid" aria-label="Grid layout"><Icon name="grid" size={15} /></button>
          </div>
          {canManageFolders && <Button size="sm" variant="ghost" icon="plus" onClick={onNewFolder}>Folder</Button>}
          <Button size="sm" icon="upload" onClick={() => fileInputRef.current && fileInputRef.current.click()}>Upload</Button>
        </div>
      </div>

      {/* CAPACITY — the rail's quota block, re-cut as a full-width strip. The legend segments are
          real filter buttons now (the rail's were decorative), which is what the extra width buys. */}
      <CapacityStrip usage={usage} pct={pct} usedGb={usedGb} totalGb={totalGb}
                     source={source} onPickSource={setSource} />

      {/* SCOPE — the rail's four smart views, now the page's tab strip. */}
      <Tabs
        className="stg-scope"
        value={SMART_IDS.includes(view) ? view : ''}
        onChange={(v) => { setView(v); setSelected(null); }}
        tabs={SMART_VIEWS.map((v) => ({ value: v.id, label: v.label }))}
      />

      {/* Inside a folder the h1 above names it, and the breadcrumb bar carries the way back up
          (setShellNav supplies both the trail and a labelled Back), so the body needs no header. */}
      <div className="stg-body">
        {/* FOLDERS — tile grid (grid mode) OR compact rows (list mode), so the layout toggle
            visibly reorganizes Home even when there are no loose files. Hidden while a source/kind
            filter is on: those filter FILES, so leaving folders up would imply they were filtered too. */}
        {subFolders.length > 0 && !filtered && (
            <section className="stg-section">
              <h3 className="stg-section__h">Folders <span className="mono faint">{subFolders.length}</span></h3>
              {layout === 'list' ? (
                <div className="stg-frows">
                  {subFolders.map((f) => (
                    <FolderRow key={f.id} f={f} onOpen={() => onOpenFolder(f.id)}
                               active={!!selected && selected.__folder && selected.id === f.id}
                               onCtx={(e) => onCtx(e, f, true)} />
                  ))}
                </div>
              ) : (
                <div className="stg-fgrid">
                  {subFolders.map((f) => (
                    <FolderTile key={f.id} f={f} onOpen={() => onOpenFolder(f.id)} onDelete={() => onDeleteFolder(f)}
                                active={!!selected && selected.__folder && selected.id === f.id}
                                onSelect={() => onSelectFolder(f)} onCtx={(e) => onCtx(e, f, true)}
                                renaming={renaming === f.id}
                                onStartRename={() => setRenaming(f.id)}
                                onRename={(name) => commitRename(f.id, name)}
                                onCancelRename={cancelRename} canManage={canManageFolders} />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* LATEST FILES — Home only, and only when neither searching nor filtering (both must show
              results, not a dashboard strip). Deliberately overlaps the list below. */}
          {isHome && !q && !filtered && latest.length > 0 && (
            <section className="stg-section">
              <h3 className="stg-section__h">Latest files</h3>
              {layout === 'list' ? (
                <div className="tbl stg-tbl">
                  <div className="stg-tbl__head">
                    <span>Name</span><span>Source</span><span className="td-right">Size</span><span className="td-right">Added</span><span />
                  </div>
                  {latest.map((it) => (
                    <FileRow key={`latest-${it.id}`} it={it} active={selected && selected.id === it.id}
                             onOpen={() => openItem(it)} onView={() => openViewer(it)} onStar={(e) => onStar(it, e)} onDelete={() => onDelete(it)}
                             onCtx={(e) => onCtx(e, it, false)} />
                  ))}
                </div>
              ) : (
                <div className="ptile-grid">
                  {latest.map((it) => (
                    <FileCard key={`latest-${it.id}`} it={it} active={selected && selected.id === it.id}
                              onOpen={() => openItem(it)} onView={() => openViewer(it)} onStar={(e) => onStar(it, e)}
                              onCtx={(e) => onCtx(e, it, false)} />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* FILES — only the current location's files (Home shows none unless a file is loose) */}
          {loading && !rows.length ? (
            <div className="ptile-grid">{Array.from({ length: 8 }).map((_, i) => <span key={i} className="skel" style={{ height: 130, display: 'block' }} />)}</div>
          ) : !rows.length ? (
            (subFolders.length && !filtered) ? null
              : <StorageEmpty view={view} q={q} filtered={filtered}
                              onClear={() => { setSource('all'); setKind('all'); setQ(''); }}
                              onUpload={() => fileInputRef.current && fileInputRef.current.click()} onNavigate={onNavigate} />
          ) : (
            <section className="stg-section">
              {(subFolders.length > 0 && !filtered) && <h3 className="stg-section__h">Files <span className="mono faint">{total}</span></h3>}
              {layout === 'grid' ? (
                <div className="ptile-grid">
                  {rows.map((it) => (
                    <FileCard key={it.id} it={it} active={selected && selected.id === it.id}
                              onOpen={() => openItem(it)} onView={() => openViewer(it)} onStar={(e) => onStar(it, e)}
                              onCtx={(e) => onCtx(e, it, false)} />
                  ))}
                </div>
              ) : (
                <div className="tbl stg-tbl">
                  <div className="stg-tbl__head">
                    {/* "Added", not "Modified": this cell renders created_at, and updated_at is
                        only bumped by rename/move/star — it never sees a content edit. */}
                    <span>Name</span><span>Source</span><span className="td-right">Size</span><span className="td-right">Added</span><span />
                  </div>
                  {rows.map((it) => (
                    <FileRow key={it.id} it={it} active={selected && selected.id === it.id}
                             onOpen={() => openItem(it)} onView={() => openViewer(it)} onStar={(e) => onStar(it, e)} onDelete={() => onDelete(it)}
                             onCtx={(e) => onCtx(e, it, false)} />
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

      {/* ── INSPECTOR — a right-hand drawer over the page (it used to be a third grid column).
             Click the scrim or Esc to dismiss; folder XOR file, never both. ── */}
      {selected && <div className="stg-scrim" onClick={() => setSelected(null)} aria-hidden="true" />}
      {selected && selected.__folder && (
        <FolderInspector f={selected} canManage={canManageFolders}
                         onClose={() => setSelected(null)}
                         onOpen={() => onOpenFolder(selected.id)}
                         onDelete={() => { const f = selected; setSelected(null); onDeleteFolder(f); }}
                         onRename={async (name) => {
                           // `selected` is a snapshot of the folder, so repaint it — but ONLY if
                           // the write actually landed (commitRename rolls back + toasts on failure).
                           const id = selected.id;
                           if (await commitRename(id, name)) {
                             setSelected((s) => (s && s.__folder && s.id === id ? { ...s, name } : s));
                           }
                         }} />
      )}
      {selected && !selected.__folder && (
        <Inspector it={selected} onClose={() => setSelected(null)} onView={() => openViewer(selected)}
                   onStar={() => onStar(selected)} onDelete={() => onDelete(selected)}
                   onRename={async (name) => {
                     // Optimistic, but roll back + say so if the server rejects — the old code
                     // painted the new name unconditionally, so a failed write looked like a success.
                     const id = selected.id;
                     const prev = selected.name;
                     const apply = (n) => {
                       setRows((rs) => rs.map((r) => (r.id === id ? { ...r, name: n } : r)));
                       setLatest((ls) => ls.map((r) => (r.id === id ? { ...r, name: n } : r)));
                       setSelected((s) => (s && s.id === id ? { ...s, name: n } : s));
                     };
                     apply(name);
                     const r = await updateItem(id, { name });
                     // generic on purpose — see the note in onDelete (the item routes never 403)
                     if (!r.ok) { apply(prev); toast('Could not rename that file'); }
                   }} />
      )}

      {/* ── QUICK LOOK VIEWER ── */}
      {viewing && (
        <FileViewer
          item={viewing}
          /* the viewer is full-screen at z-index 500, so the TopBar back (z-index 200) is
             painted under it — it carries its own Back, labelled with where it returns to. */
          backLabel={currentFolder?.name || SMART_VIEWS.find((s) => s.id === view)?.label || 'Storage'}
          onClose={() => setViewing(null)}
        />
      )}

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

// The one-line capacity summary that rides in .phead__sub. A member (no can_view_all) only ever
// sees their OWN uploaded total — the plan limit is a workspace concern, so it is not shown to them.
function capacityLine(usage) {
  const used = usage.used_gb < 1 ? fmtBytes(usage.used_bytes) : `${usage.used_gb.toFixed(usage.used_gb < 10 ? 2 : 0)} GB`;
  if (!usage.can_view_all) return `${used} uploaded by you`;
  if (usage.unlimited) return `${used} used · unlimited`;
  return usage.included_gb != null ? `${used} of ${usage.included_gb} GB` : `${used} used`;
}

/* ── CAPACITY STRIP ───────────────────────────────────────────────────────────
   The rail's quota block, re-cut full width. Same grounded numbers (nothing new is
   invented) but the horizontal room turns the by-source legend from a static list
   into the file-source FILTER — the backend has always supported `source`, it just
   had nowhere to be driven from. Members without `can_view_all` see only their own
   uploaded total, so for them the strip is a single line with no plan bar.        */
function CapacityStrip({ usage, pct, usedGb, totalGb, source, onPickSource }) {
  if (!usage) return <div className="stg-cap stg-cap--load"><span className="skel" style={{ height: 14, width: 180, display: 'block' }} /></div>;

  const bySource = (usage.stats && usage.stats.by_source) || {};
  const segs = Object.entries(bySource).sort((a, b) => b[1].bytes - a[1].bytes);
  const barTotal = usage.limit_bytes || usage.used_bytes || 1;
  const showBar = usage.can_view_all && !usage.unlimited;
  const used = usedGb < 1 ? fmtBytes(usage.used_bytes) : `${usedGb.toFixed(usedGb < 10 ? 2 : 0)} GB`;

  return (
    <div className="stg-cap">
      <div className="stg-cap__lead">
        <span className="stg-cap__used num">{used}</span>
        <span className="stg-cap__of">
          {usage.can_view_all
            ? (usage.unlimited ? 'used · unlimited' : (totalGb != null ? `of ${totalGb} GB` : 'used'))
            : 'uploaded by you'}
        </span>
        {usage.can_view_all && usage.plan ? <span className="chip">{usage.plan}</span> : null}
        {usage.over_bytes > 0 ? (
          <span className="chip stg-cap__over">
            {usage.over_gb} GB over{usage.overage_per_gb ? ` · $${usage.overage_cost}` : ''}
          </span>
        ) : null}
      </div>

      {showBar && (
        <div className="stg-cap__bar" role="img"
             aria-label={`${_pctText(pct)}% of the plan's included storage used`}>
          {segs.length ? segs.map(([s, v]) => (
            <i key={s} style={{ width: `${Math.max(1.5, (v.bytes / barTotal) * 100)}%`, background: srcMeta(s).color }}
               title={`${srcMeta(s).label} · ${fmtBytes(v.bytes)}`} />
          )) : <i style={{ width: `${pct}%`, background: 'var(--accent)' }} />}
        </div>
      )}

      {segs.length > 0 && (
        <div className="stg-cap__legend">
          {segs.map(([s, v]) => {
            const on = source === s;
            return (
              <button key={s} type="button" aria-pressed={on}
                      className={`stg-cap__key${on ? ' stg-cap__key--on' : ''}`}
                      title={`${on ? 'Clear' : 'Show only'} ${srcMeta(s).label} · ${fmtBytes(v.bytes)}`}
                      onClick={() => onPickSource(on ? 'all' : s)}>
                <i style={{ background: srcMeta(s).color }} />
                <span>{srcMeta(s).label}</span>
                <b className="num">{v.count}</b>
              </button>
            );
          })}
          {source !== 'all' && (
            <button type="button" className="stg-cap__clear" onClick={() => onPickSource('all')}>Clear</button>
          )}
        </div>
      )}
    </div>
  );
}
// A few MB against a big plan is a real, non-zero amount — never round it to a flat "0".
function _pctText(p) {
  const n = Number(p) || 0;
  if (n <= 0) return '0';
  if (n < 0.1) return '<0.1';
  return String(n < 10 ? Math.round(n * 10) / 10 : Math.round(n));
}

// ── ONE inline-rename input, shared by the tree rail and the tile grid ────────
// Both surfaces used to hand-roll this with an inconsistent contract (the tree called
// onRename(id, value), the tile called onRename(value)). escRef makes Escape a TRUE
// client-side cancel: blur() fires onBlur synchronously, so without the flag Escape and
// Enter are the identical code path and Escape silently POSTs the old name back.
function RenameInput({ value, onCommit, onCancel, className = '' }) {
  const escRef = useRef(false);
  return (
    <input
      className={`input ${className}`} autoFocus defaultValue={value} aria-label="Folder name"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => {
        if (escRef.current) { escRef.current = false; onCancel(); return; }
        onCommit(e.target.value);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { escRef.current = true; e.currentTarget.blur(); }
      }}
    />
  );
}

// ── folder glyph — SOLID two-tone (back tab + front face) ──────────────────────
// Colour comes from --stg-folder / --stg-folder-back (storage.css), which are bound to --accent,
// so every folder follows the palette the user picks in Settings → Appearance. This is a bespoke
// SVG on purpose: atmos-ui's <Icon> renders `fill:none; stroke:currentColor` (a solid shape is
// structurally impossible through it) and has no `folder` name in its 60-icon set anyway.
function FolderGlyph({ size = 64, className = '' }) {
  return (
    <svg className={className} width={size} height={size * 0.8125} viewBox="0 0 64 52"
         fill="none" aria-hidden="true" role="img">
      {/* back tab — reads as the sheet behind the folder */}
      <path d="M2 9.5A3.5 3.5 0 0 1 5.5 6h14.7c.92 0 1.8.37 2.47 1.03l3.83 3.84c.66.66 1.55 1.03 2.48 1.03H58.5A3.5 3.5 0 0 1 62 15.4V24H2z"
            fill="var(--stg-folder-back)" />
      {/* front face */}
      <path d="M4.5 17.5h55A2.5 2.5 0 0 1 62 20v25.5a3.5 3.5 0 0 1-3.5 3.5h-53A3.5 3.5 0 0 1 2 45.5V20a2.5 2.5 0 0 1 2.5-2.5z"
            fill="var(--stg-folder)" />
    </svg>
  );
}

// ── folder tile — SQUARE, tinted ground, big centred solid glyph ──────────────
// Note the count is FLAT (list_items matches folder_id exactly, no recursion), so a parent
// holding a full subfolder honestly reads "Empty" rather than faking a rollup.
function FolderTile({ f, active, onOpen, onSelect, onDelete, onCtx, renaming, onStartRename, onRename, onCancelRename, canManage }) {
  const sub = f.count ? `${f.count} item${f.count === 1 ? '' : 's'}` : 'Empty';
  return (
    // SINGLE-click opens the folder. It used to need a double-click because the left rail's tree was
    // the single-click path; with the rail gone these tiles are the only way in, so a hidden
    // double-click would leave folders looking inert. Right-click still opens the context menu
    // (Information / Rename / Delete).
    <div className={`stg-ftile${active ? ' stg-ftile--active' : ''}`}
         onClick={renaming ? undefined : onOpen} onContextMenu={onCtx}
         role="button" tabIndex={0} aria-label={f.name} aria-selected={!!active}
         onKeyDown={(e) => { if (!renaming && e.key === 'Enter') onOpen(); }}>
      {canManage && (
        <div className="stg-ptile__acts">
          <button title="Rename" aria-label={`Rename ${f.name}`}
                  onClick={(e) => { e.stopPropagation(); onStartRename(); }}><Icon name="edit" size={13} /></button>
          <button title="Delete folder" aria-label={`Delete ${f.name}`}
                  onClick={(e) => { e.stopPropagation(); onDelete(); }}><Icon name="trash" size={13} /></button>
        </div>
      )}
      <span className="stg-ftile__glyph"><FolderGlyph size={64} /></span>
      {renaming ? (
        <RenameInput className="stg-ftile__input" value={f.name} onCommit={onRename} onCancel={onCancelRename} />
      ) : (
        <span className="stg-ftile__name" title={f.name}>{f.name}</span>
      )}
      <span className="stg-ftile__sub">{sub}</span>
    </div>
  );
}

// ── folder ROW (list layout) — compact one-line folder so the grid↔list toggle visibly
// reorganizes Home even when there are no loose files. Single-click navigates; right-click = menu.
function FolderRow({ f, active, onOpen, onCtx }) {
  const sub = f.count ? `${f.count} item${f.count === 1 ? '' : 's'}` : 'Empty';
  return (
    // single-click opens — see the note on FolderTile
    <div className={`stg-frow${active ? ' stg-frow--active' : ''}`} onClick={onOpen} onContextMenu={onCtx}
         role="button" tabIndex={0} aria-label={f.name}
         onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}>
      <FolderGlyph size={22} />
      <span className="stg-frow__name" title={f.name}>{f.name}</span>
      <span className="stg-frow__sub mono">{sub}</span>
    </div>
  );
}

// ── grid card ──
function FileCard({ it, active, onOpen, onView, onStar, onCtx }) {
  const sm = srcMeta(it.source);
  return (
    // No single-click panel: double-click (or Enter) previews; right-click opens the context menu.
    <div className={`ptile stg-ptile${active ? ' stg-ptile--active' : ''}`} onDoubleClick={onView} onContextMenu={onCtx} tabIndex={0}
         onKeyDown={(e) => { if (e.key === 'Enter') onView(); }}>
      {/* The source badge moved to the meta line as plain text — a floating chip here collided with the
          absolute hover View/Download buttons that occupy this same top-right corner. */}
      <div className="stg-ptile__top">
        <FileGlyph kind={it.file_kind} ext={it.ext} size={46} />
        <button className="stg-ptile__star" onClick={onStar} title={it.starred ? 'Unstar' : 'Star'}>
          <Icon name="star" size={15} style={it.starred ? { color: 'var(--accent)' } : undefined} />
        </button>
        <div className="stg-ptile__hover">
          <button onClick={(e) => { e.stopPropagation(); onView(); }} title="View"><Icon name="eye" size={15} /></button>
          <a href={storageDownloadUrl(it.id)} download={it.name} onClick={(e) => e.stopPropagation()} title="Download"><Icon name="arrowDn" size={15} /></a>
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
        <span className="stg-ptile__src">{sm.label}</span>
        <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{fmtBytes(it.size_bytes)} · {fmtWhen(it.created_at)}</span>
      </div>
    </div>
  );
}

// ── list row ──
function FileRow({ it, active, onOpen, onView, onStar, onDelete, onCtx }) {
  const sm = srcMeta(it.source);
  return (
    <div className={`stg-tbl__row${active ? ' stg-tbl__row--active' : ''}`} onDoubleClick={onView} onContextMenu={onCtx}>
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
        <a href={storageDownloadUrl(it.id)} download={it.name} onClick={(e) => e.stopPropagation()} title="Download"><Icon name="arrowDn" size={14} /></a>
        <button onClick={(e) => { e.stopPropagation(); onStar(e); }} title="Star"><Icon name="star" size={14} style={it.starred ? { color: 'var(--accent)' } : undefined} /></button>
        <button onClick={(e) => { e.stopPropagation(); onDelete(); }} title="Remove"><Icon name="trash" size={14} /></button>
      </div>
    </div>
  );
}

// ── inspector: FOLDER variant ────────────────────────────────────────────────
// Only fields the folder record actually carries (id · name · kind · auto · count · created_at).
// Nothing invented: there is no "shared with" ACL, no last-opened tracking, and no updated_at on
// a folder, so none of that is shown.
function FolderInspector({ f, onClose, onOpen, onRename, onDelete, canManage }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(f.name);
  useEffect(() => { setName(f.name); setEditing(false); }, [f.id, f.name]);
  return (
    <aside className="drail stg-inspector">
      <div className="drail__head">
        <span className="chip">{f.auto ? 'System folder' : 'Folder'}</span>
        <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} title="Close" />
      </div>
      <div className="stg-inspector__glyph"><FolderGlyph size={96} /></div>
      <div className="stg-inspector__name">
        {editing && canManage ? (
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
                 onBlur={() => { setEditing(false); if (name.trim() && name !== f.name) onRename(name.trim()); }}
                 onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(f.name); setEditing(false); } }} />
        ) : (
          <h3 onClick={canManage ? () => setEditing(true) : undefined}
              title={canManage ? 'Click to rename' : f.name}>{f.name}</h3>
        )}
      </div>
      <dl className="stg-dl">
        <dt>Kind</dt><dd>{f.auto ? 'Created automatically' : 'Folder'}</dd>
        {/* the count is FLAT — list_items matches folder_id exactly, it does not recurse */}
        <dt>Items</dt><dd className="mono">{f.count || 0} direct</dd>
        <dt>Created</dt><dd className="mono">{fmtWhen(f.created_at)}</dd>
      </dl>
      {f.auto && (
        <p className="faint" style={{ fontSize: 'var(--t-2xs)', lineHeight: 1.5, margin: '0 0 14px' }}>
          Files of this kind land here on their own. You can rename it — new files still arrive here.
        </p>
      )}
      <div className="row gap2">
        <Button size="sm" onClick={onOpen}>Open</Button>
        {canManage && <Button size="sm" variant="ghost" icon="edit" onClick={() => setEditing(true)}>Rename</Button>}
      </div>
      {canManage && (
        <div className="row gap2" style={{ marginTop: 8 }}>
          <Button size="sm" variant="danger" icon="trash" onClick={onDelete}>Delete folder</Button>
        </div>
      )}
    </aside>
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
        <a className="btn btn--sm" href={storageDownloadUrl(it.id)} download={it.name}><Icon name="arrowDn" size={14} /> Download</a>
      </div>
      <div className="row gap2" style={{ marginTop: 8 }}>
        <Button size="sm" variant="ghost" icon="star" onClick={onStar}>{it.starred ? 'Starred' : 'Star'}</Button>
        <Button size="sm" variant="danger" icon="trash" onClick={onDelete}>Remove</Button>
      </div>
    </aside>
  );
}

// ── empty state (atmos EmptyState) ──
// "Nothing matched" and "nothing exists" are different situations and get different copy + actions:
// offering "Upload a file" when a filter simply excluded everything sends the user the wrong way.
function StorageEmpty({ view, q, filtered, onClear, onUpload, onNavigate }) {
  if (q || filtered) {
    return (
      <AtmosEmpty icon="search" title="No files match">
        <p>
          {q ? <>Nothing here matches “{q}”{filtered ? ' with the current filters' : ''}.</>
             : 'No files match the current filters.'}
        </p>
        <div className="row gap2" style={{ marginTop: 12, justifyContent: 'center' }}>
          <Button variant="ghost" icon="x" onClick={onClear}>Clear filters</Button>
        </div>
      </AtmosEmpty>
    );
  }
  return (
    <AtmosEmpty
      icon="layers"
      title={view === 'starred' ? 'No starred files yet' : 'Your storage is empty'}
    >
      <p>{view === 'starred'
        ? 'Star a file from its card or the right-click menu and it will show up here.'
        : `Files land here automatically as you work — meeting recordings, files added to initiatives and pages,
           exported reports, chat attachments, and web scrapes all appear in their own folders. You can also add files directly.`}</p>
      <div className="row gap2" style={{ marginTop: 12, justifyContent: 'center' }}>
        <Button icon="upload" onClick={onUpload}>Upload a file</Button>
        {onNavigate && <Button variant="ghost" iconRight="arrowR" onClick={() => onNavigate('initiatives')}>Go to Initiatives</Button>}
      </div>
    </AtmosEmpty>
  );
}
