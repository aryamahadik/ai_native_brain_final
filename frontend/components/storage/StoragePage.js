'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  listStorage, listFolders, getStorageUsage, getStorageItem, getStorageItemResult,
  createFolder, renameFolder, deleteFolder, updateItem, deleteItem, duplicateItem, uploadWithProgress,
  storageDownloadUrl, downloadStorageItem,
} from '@/lib/storageApi';
import { toast, confirmDialog } from '@/lib/notify';
import { clearShellNav, setShellNav } from '@/lib/shellNav';
import { Button, IconButton, Icon, Select, Tabs, EmptyState as AtmosEmpty, Spinner, useMenu } from '@/components/atmos-ui';
import SectionFilter, { TopBarSearch } from '@/components/common/SectionFilter';
import FileThumb, { FileGlyph } from '@/components/common/FileThumb';
import FileViewer from './FileViewer';
import useMultiSelect, { isTypingTarget } from '@/lib/useMultiSelect';
import SelectionBar from '@/components/common/SelectionBar';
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

// (FileGlyph + the real-content thumbnail now live in components/common/FileThumb —
// shared universally by every surface that renders a stored file.)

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
  const [selected, setSelected] = useState(null);   // open item (Information drawer)
  const [picked, setPicked] = useState(null);       // single-click visual selection ('f:'-prefixed for folders)
  const [viewing, setViewing] = useState(null);     // item shown in the Quick Look viewer
  // The capacity strip is collapsed behind a small header toggle by default — most visits are
  // about files, not quota. The choice persists like the layout toggle does.
  const [capOpen, setCapOpen] = useState(() => {
    try { return localStorage.getItem('atmos_storage_usage_open') === '1'; } catch { return false; }
  });
  // Report the open file UP so the shell keeps /storage/:id in the URL (inbound is the openFileId prop).
  useEffect(() => { onOpenChange?.(viewing?.id || null); }, [viewing, onOpenChange]);
  // A bare folder id again — and it is SAFE now. The old value was {id, surface} because a root
  // folder rendered in BOTH the tree rail and the tile grid, so one id mounted TWO autoFocus inputs
  // in a single commit; they stole focus from each other and the blur handler committed/cancelled
  // before a keystroke landed. Removing the rail removes the second surface, so a folder can only
  // ever have one rename input. (If a second surface is ever added back, re-scope this.)
  const [renaming, setRenaming] = useState(null);
  // In-place FILE rename — {id, surface:'main'|'latest'}. A Home file can render in BOTH the
  // Latest-files strip and the Files section, so a bare id would mount TWO autoFocus inputs in
  // one commit (the exact focus-fight bug the folder rename had). Scoping by the surface the
  // context menu was opened from keeps it to exactly ONE input.
  const [renamingFile, setRenamingFile] = useState(null);
  // In-flight uploads, shown as ghost tiles (low opacity + a live progress bar) in the
  // CURRENT location the moment the user drops/picks files. [{key,name,ext,kind,pct,objUrl}]
  const [uploads, setUploads] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);
  const debRef = useRef(null);
  const reqRef = useRef(0);         // load sequence — only the NEWEST request may commit rows

  useEffect(() => {
    try { localStorage.setItem('atmos_storage_layout', layout); } catch { /* ignore */ }
  }, [layout]);
  useEffect(() => {
    try { localStorage.setItem('atmos_storage_usage_open', capOpen ? '1' : '0'); } catch { /* ignore */ }
  }, [capOpen]);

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
    setPicked(null);          // a selection from the previous location means nothing here
    setRenamingFile(null);    // …and so does a rename input aimed at a file that just left the screen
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
    // A SEARCH hunts the whole workspace, never just the folder you happen to be in — the old
    // behavior kept Home's `__root__` scope, so typing in the search bar only matched the loose
    // root files (usually ~0) and the box looked completely dead.
    const searching = !!(q || '').trim();
    if (view === 'starred') opts.starred = true;
    else if (!searching) {
      if (view === 'home') opts.folderId = '__root__';    // Home: loose files only — never files inside a folder
      else if (isFolderView) opts.folderId = view;
      // 'all' / 'recent' → no folder filter (every file, on purpose)
    }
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
    // a deep-link can point at a deleted file, or one this member may not see — say so instead of
    // opening nothing at all (getStorageItem collapses every non-2xx to null)
    getStorageItemResult(openFileId).then((r) => {
      if (!alive) return;
      if (r.ok) setViewing(r.item);
      else toast(r.status === 0 ? 'Could not reach the server' : 'That file is no longer available');
      onConsumeOpen && onConsumeOpen();
    });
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
  // Searching matches FOLDERS too (by name, across the whole tree — not just the current
  // location's children), so "find folder/files by typing" actually finds folders.
  const term = q.trim().toLowerCase();
  const visFolders = term
    ? folders.filter((f) => (f.name || '').toLowerCase().includes(term))
    : subFolders;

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
    // BARE id — the tile checks `renaming === f.id`; the old `{id, surface}` object never
    // matched, so the fresh folder's rename input silently never appeared.
    setRenaming(r.id);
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
  // Commit a FILE rename — ONE path for the in-place tile/row input AND the Information
  // panel: optimistic paint everywhere the file renders, roll back + say so if the server
  // rejects. `selected` is the fallback lookup so the info panel can still rename a file
  // whose row has scrolled out of the current location.
  const commitFileRename = async (id, name) => {
    setRenamingFile(null);
    const cur = rows.find((x) => x.id === id) || latest.find((x) => x.id === id)
      || (selected && !selected.__folder && selected.id === id ? selected : null);
    const n = (name || '').trim();
    if (!n || !cur || n === cur.name) return;   // no-op / Escape → zero writes
    const apply = (v) => {
      setRows((rs) => rs.map((r) => (r.id === id ? { ...r, name: v } : r)));
      setLatest((ls) => ls.map((r) => (r.id === id ? { ...r, name: v } : r)));
      setSelected((s) => (s && s.id === id ? { ...s, name: v } : s));
    };
    apply(n);
    const r = await updateItem(id, { name: n });
    if (!r.ok) { apply(cur.name); toast('Could not rename that file'); }
  };
  // The tiles are chromeless now (no hover star/view/download buttons) — the context menu is
  // the ONE home for every file action; double-click (or Enter) opens the file itself.
  // `surface` scopes the Rename input to the ONE surface the menu was opened from (a Home file
  // renders in both the Latest strip and the Files section — two autoFocus inputs would fight).
  const fileMenu = (it, surface) => [
    { label: 'Open', icon: 'eye', onClick: () => openViewer(it) },
    { label: 'Information', icon: 'panelRight', onClick: () => openItem(it) },
    { sep: true },
    { label: it.starred ? 'Unstar' : 'Star', icon: 'star', onClick: () => onStar(it) },
    { label: 'Copy link', icon: 'copy', onClick: () => navigator.clipboard.writeText(storageDownloadUrl(it.id)) },
    { label: 'Move to root', icon: 'move', onClick: () => onMoveToRoot(it) },
    { label: 'Rename', icon: 'edit', onClick: () => setRenamingFile({ id: it.id, surface: surface || 'main' }) },
    { label: 'Download', icon: 'arrowDn', onClick: () => downloadStorageItem(it.id, it.name) },
    { sep: true },
    { label: 'Delete', icon: 'trash', danger: true, onClick: () => onDelete(it) },
  ];
  const folderMenu = (f) => [
    { label: 'Open', icon: 'eye', onClick: () => onOpenFolder(f.id) },
    { label: 'Information', icon: 'panelRight', onClick: () => onSelectFolder(f) },
    ...(canManageFolders ? [
      { sep: true },
      // BARE id (the tile checks `renaming === f.id`) — the old {id,surface} object never matched
      { label: 'Rename', icon: 'edit', onClick: () => setRenaming(f.id) },
      { label: 'Delete folder', icon: 'trash', danger: true, onClick: () => onDeleteFolder(f) },
    ] : []),
  ];
  const onCtx = (e, node, isFolder, surface) => {
    e.preventDefault(); e.stopPropagation();
    openMenu(cursorAnchor(e), isFolder ? folderMenu(node) : fileMenu(node, surface));
  };
  const fileRenaming = (it, surface) =>
    !!renamingFile && renamingFile.id === it.id && renamingFile.surface === surface;

  // coarse client-side kind guess for the ghost tile's glyph (the server decides the real one)
  const guessKind = (f) => {
    const m = (f.type || '').toLowerCase();
    if (m.startsWith('image/')) return 'image';
    if (m.startsWith('video/')) return 'video';
    if (m.startsWith('audio/')) return 'audio';
    if (m.includes('pdf')) return 'pdf';
    if (m.startsWith('text/')) return 'doc';
    return 'file';
  };
  const extOf = (n) => {
    const s = String(n || '');
    return s.includes('.') && !s.endsWith('.') ? s.split('.').pop().toLowerCase().slice(0, 12) : '';
  };

  // upload real files (multipart, XHR with progress) — the file appears IMMEDIATELY as a ghost
  // tile in the current location (low opacity + a live progress bar; an image ghost previews the
  // actual local file), then resolves into the real row once the server has stored it.
  const doUpload = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const dest = isFolderView ? view : '';   // upload INTO the folder you have open (any folder)
    const ghosts = files.map((f, i) => ({
      key: `up_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
      name: f.name, ext: extOf(f.name), kind: guessKind(f), pct: 0, dest,
      objUrl: (f.type || '').startsWith('image/') ? URL.createObjectURL(f) : null,
    }));
    setUploads((u) => [...ghosts, ...u]);
    let over = 0;
    let failed = 0;
    await Promise.all(files.map(async (f, i) => {
      const g = ghosts[i];
      try {
        const r = await uploadWithProgress(f, (pct) => {
          setUploads((u) => u.map((x) => (x.key === g.key ? { ...x, pct } : x)));
        }, dest);
        if (r && r.over_cap) over += 1;
        // hold at 100% ("saving") until the refreshed rows land, so the tile never blinks out
        setUploads((u) => u.map((x) => (x.key === g.key ? { ...x, pct: 100 } : x)));
      } catch {
        failed += 1;
        setUploads((u) => u.filter((x) => x.key !== g.key));   // a failed ghost leaves at once
      }
    }));
    const okCount = files.length - failed;
    if (failed) toast(okCount ? `Added ${okCount} of ${files.length} files · ${failed} failed` : 'Upload failed');
    else toast(over ? `Added ${files.length} file${files.length > 1 ? 's' : ''} · ${over} too large to preview`
                    : `${files.length} file${files.length > 1 ? 's' : ''} added to storage`);
    await Promise.all([loadRows(1, false), loadUsage(), loadFolders()]);
    // the real rows are painted — retire this batch's ghosts + release the local previews
    const keys = new Set(ghosts.map((g) => g.key));
    setUploads((u) => u.filter((x) => !keys.has(x.key)));
    ghosts.forEach((g) => { if (g.objUrl) URL.revokeObjectURL(g.objUrl); });
  };
  const onDrop = (e) => {
    e.preventDefault(); setDragOver(false);
    if (e.dataTransfer && e.dataTransfer.files) doUpload(e.dataTransfer.files);
  };

  const totalGb = usage && usage.included_gb != null ? usage.included_gb : null;
  const usedGb = usage ? usage.used_gb : 0;
  const pct = usage ? Math.min(usage.pct || 0, 100) : 0;

  // ── MULTI-SELECT ────────────────────────────────────────────────────────────────────────────
  // Storage's only selection was `picked` — ONE id — so acting on several files was impossible.
  // `selOrder` is everything on screen in paint order (folders, then the file list, then any
  // Latest-strip file that isn't already in the list), which is what a shift-range must run over.
  // Folder ids carry the same `f:` prefix `picked` uses, so the two never collide.
  const selOrder = useMemo(() => {
    const out = visFolders.map((f) => `f:${f.id}`);
    const seen = new Set();
    for (const it of rows) { if (!seen.has(it.id)) { seen.add(it.id); out.push(it.id); } }
    for (const it of latest) { if (!seen.has(it.id)) { seen.add(it.id); out.push(it.id); } }
    return out;
  }, [visFolders, rows, latest]);
  const msel = useMultiSelect(selOrder);
  const [clip, setClip] = useState([]);        // ⌘C buffer — FILE ids (folders have no copy API)
  const [bulkBusy, setBulkBusy] = useState(false);
  const bodyRef = useRef(null);

  // A row click: a modifier is a SELECTION gesture and is swallowed; a plain click keeps the
  // existing single-pick behaviour (and drops any multi-selection, like Finder).
  const onPickRow = useCallback((id, e) => {
    if (e && (e.metaKey || e.ctrlKey || e.shiftKey)) { msel.onRow(id, e, selOrder); return true; }
    if (msel.count) msel.clear();
    setPicked(id);
    return false;
  }, [msel, selOrder]);

  const bulkDelete = useCallback(async () => {
    const ids = msel.ids;
    if (!ids.length || bulkBusy) return;
    const fileIds = ids.filter((i) => !i.startsWith('f:'));
    const folderIds = ids.filter((i) => i.startsWith('f:')).map((i) => i.slice(2));
    const ok = await confirmDialog(
      `Remove ${ids.length} item${ids.length > 1 ? 's' : ''} from your storage index?`
      + (folderIds.length ? ` ${folderIds.length} folder${folderIds.length > 1 ? 's are' : ' is'} included — the files inside are detached, not deleted.` : '')
      + ' The originals stay where they were created.',
      { title: 'Remove from storage?', confirmLabel: 'Remove', danger: true },
    );
    if (!ok) return;
    setBulkBusy(true);
    let failed = 0;
    for (const id of fileIds) { const r = await deleteItem(id); if (!r.ok) failed += 1; }
    for (const id of folderIds) { const r = await deleteFolder(id); if (!r.ok) failed += 1; }
    const goneFiles = new Set(fileIds);
    setRows((rs) => rs.filter((x) => !goneFiles.has(x.id)));
    setLatest((ls) => ls.filter((x) => !goneFiles.has(x.id)));
    if (selected && goneFiles.has(selected.id)) setSelected(null);
    setBulkBusy(false);
    msel.clear();
    loadUsage(); loadRows(1, false); loadFolders();
    if (failed) toast(`${failed} item${failed > 1 ? "s couldn't" : " couldn't"} be removed`);
    else toast(`Removed ${ids.length} item${ids.length > 1 ? 's' : ''}`);
  }, [msel, bulkBusy, selected, loadRows, loadFolders, loadUsage]);

  const bulkPaste = useCallback(async () => {
    if (!clip.length || bulkBusy) return;
    setBulkBusy(true);
    const dest = isFolderView ? view : '';      // paste into the folder you are standing in
    let failed = 0;
    for (const id of clip) { const r = await duplicateItem(id, dest); if (!r.ok) failed += 1; }
    setBulkBusy(false);
    loadRows(1, false); loadUsage();
    if (failed) toast(`${failed} file${failed > 1 ? 's' : ''} could not be copied`);
    else toast(`Pasted ${clip.length} file${clip.length > 1 ? 's' : ''}`);
  }, [clip, bulkBusy, isFolderView, view, loadRows, loadUsage]);

  const copySelection = useCallback(() => {
    const fileIds = msel.ids.filter((i) => !i.startsWith('f:'));
    if (!fileIds.length) { toast('Only files can be copied — folders have no copy action'); return; }
    setClip(fileIds);
    toast(`Copied ${fileIds.length} file${fileIds.length > 1 ? 's' : ''}`);
  }, [msel]);

  // ⌘A · ⌘C · ⌘V · Delete/Backspace · Escape — scoped to the file BODY, and skipped entirely while
  // the user is typing (the rename input, the search box), so a rename can never be eaten by a
  // bulk delete and ⌘A still selects text inside a field.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return undefined;
    const onKey = (e) => {
      if (isTypingTarget(e.target)) return;
      const meta = e.metaKey || e.ctrlKey;
      if (meta && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); msel.selectAll(selOrder); return; }
      if (meta && (e.key === 'c' || e.key === 'C')) { if (msel.count) { e.preventDefault(); copySelection(); } return; }
      if (meta && (e.key === 'v' || e.key === 'V')) { if (clip.length) { e.preventDefault(); bulkPaste(); } return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && msel.count) { e.preventDefault(); bulkDelete(); return; }
      if (e.key === 'Escape' && msel.count) { msel.clear(); }
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [msel, selOrder, clip, copySelection, bulkPaste, bulkDelete]);

  // The Information popup floats WITHOUT a scrim (the page stays live behind it, like the
  // macOS Get Info window), so Esc is the keyboard way out; the ✕ is the pointer way.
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
  // A ghost renders ONLY in the location its file is landing in (plus the flat all/recent views,
  // which show everything) — never in an unrelated folder the user wanders into mid-upload.
  const uploadsHere = uploads.filter((u) =>
    view === 'all' || view === 'recent' || (isFolderView ? u.dest === view : (isHome && u.dest === '')));

  return (
    <div className="view__pad view__pad--wide stg"
         onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
         onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
         onDrop={onDrop}>
      {/* Search lives in the breadcrumb bar — same as every other section. */}
      <TopBarSearch value={q} onChange={setQ} placeholder="Search files…" ariaLabel="Search files" />

      <div className="phead">
        <div className="phead__title">
          <h1>{heading}</h1>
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
          {/* the quota strip lives behind this toggle — most visits are about files, not usage */}
          <IconButton size="sm" variant="ghost" icon="db"
                      onClick={() => setCapOpen((v) => !v)}
                      title={capOpen ? 'Hide storage usage' : 'Show storage usage'}
                      aria-pressed={capOpen}
                      style={capOpen ? { color: 'var(--accent)' } : undefined} />
          {canManageFolders && <Button size="sm" variant="ghost" icon="plus" onClick={onNewFolder}>Folder</Button>}
          <Button size="sm" icon="upload" onClick={() => fileInputRef.current && fileInputRef.current.click()}>Upload</Button>
        </div>
      </div>

      {/* CAPACITY — collapsed by default behind the header toggle; hovering a colored segment
          of the bar shows THAT source's label · count · size (the old always-on legend is gone). */}
      {capOpen && <CapacityStrip usage={usage} pct={pct} usedGb={usedGb} totalGb={totalGb} />}

      {/* SCOPE — the rail's four smart views, now the page's tab strip, with the workspace's
          storage meter sitting at the end of the same row. The full breakdown is still behind the
          header toggle; this is the one number an admin wants without asking for it, and clicking it
          opens that breakdown, so the two are the same control at two levels of detail. */}
      <div className="stg-scoperow">
        <Tabs
          className="stg-scope"
          value={SMART_IDS.includes(view) ? view : ''}
          onChange={(v) => { setView(v); setSelected(null); }}
          tabs={SMART_VIEWS.map((v) => ({ value: v.id, label: v.label }))}
        />
        <StorageMeter usage={usage} pct={pct} usedGb={usedGb} totalGb={totalGb}
                      open={capOpen} onToggle={() => setCapOpen((v) => !v)} />
      </div>

      {/* Inside a folder the h1 above names it, and the breadcrumb bar carries the way back up
          (setShellNav supplies both the trail and a labelled Back), so the body needs no header. */}
      <div className="stg-body" ref={bodyRef} tabIndex={-1}>
        {/* FOLDERS — tile grid (grid mode) OR compact rows (list mode), so the layout toggle
            visibly reorganizes Home even when there are no loose files. Hidden while a source/kind
            filter is on: those filter FILES, so leaving folders up would imply they were filtered too. */}
        {visFolders.length > 0 && !filtered && (
            <section className="stg-section">
              <h3 className="stg-section__h">Folders <span className="mono faint">{visFolders.length}</span></h3>
              {layout === 'list' ? (
                <div className="stg-frows">
                  {visFolders.map((f) => (
                    <FolderRow key={f.id} f={f} onOpen={() => onOpenFolder(f.id)}
                               onPick={(e) => onPickRow(`f:${f.id}`, e)} selected={msel.isSel(`f:${f.id}`)}
                               active={picked === `f:${f.id}` || (!!selected && selected.__folder && selected.id === f.id)}
                               onCtx={(e) => onCtx(e, f, true)}
                               renaming={renaming === f.id}
                               onRename={(name) => commitRename(f.id, name)}
                               onCancelRename={cancelRename} />
                  ))}
                </div>
              ) : (
                <div className="stg-fgrid">
                  {visFolders.map((f) => (
                    <FolderTile key={f.id} f={f} onOpen={() => onOpenFolder(f.id)}
                                onPick={(e) => onPickRow(`f:${f.id}`, e)} selected={msel.isSel(`f:${f.id}`)}
                                active={picked === `f:${f.id}` || (!!selected && selected.__folder && selected.id === f.id)}
                                onCtx={(e) => onCtx(e, f, true)}
                                renaming={renaming === f.id}
                                onRename={(name) => commitRename(f.id, name)}
                                onCancelRename={cancelRename} />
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
                    <span>Name</span><span>Source</span><span className="td-right">Size</span><span className="td-right">Added</span>
                  </div>
                  {latest.map((it) => (
                    <FileRow key={`latest-${it.id}`} it={it}
                             active={picked === it.id || (selected && selected.id === it.id)}
                             onPick={(e) => onPickRow(it.id, e)} selected={msel.isSel(it.id)} onView={() => openViewer(it)}
                             renaming={fileRenaming(it, 'latest')}
                             onRename={(name) => commitFileRename(it.id, name)}
                             onCancelRename={() => setRenamingFile(null)}
                             onCtx={(e) => onCtx(e, it, false, 'latest')} />
                  ))}
                </div>
              ) : (
                <div className="stg-grid">
                  {latest.map((it) => (
                    <FileCard key={`latest-${it.id}`} it={it}
                              active={picked === it.id || (selected && selected.id === it.id)}
                              onPick={(e) => onPickRow(it.id, e)} selected={msel.isSel(it.id)} onView={() => openViewer(it)}
                              renaming={fileRenaming(it, 'latest')}
                              onRename={(name) => commitFileRename(it.id, name)}
                              onCancelRename={() => setRenamingFile(null)}
                              onCtx={(e) => onCtx(e, it, false, 'latest')} />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* FILES — only the current location's files (Home shows none unless a file is loose).
              In-flight uploads render as ghost tiles at the head of this section. */}
          {loading && !rows.length && !uploadsHere.length ? (
            <div className="stg-grid">{Array.from({ length: 8 }).map((_, i) => <span key={i} className="skel" style={{ height: 150, display: 'block' }} />)}</div>
          ) : (!rows.length && !uploadsHere.length) ? (
            (visFolders.length && !filtered) ? null
              : <StorageEmpty view={view} q={q} filtered={filtered}
                              onClear={() => { setSource('all'); setKind('all'); setQ(''); }}
                              onUpload={() => fileInputRef.current && fileInputRef.current.click()} onNavigate={onNavigate} />
          ) : (
            <section className="stg-section">
              {(visFolders.length > 0 && !filtered) && <h3 className="stg-section__h">Files <span className="mono faint">{total}</span></h3>}
              {layout === 'grid' ? (
                <div className="stg-grid">
                  {uploadsHere.map((u) => <UploadTile key={u.key} u={u} />)}
                  {rows.map((it) => (
                    <FileCard key={it.id} it={it}
                              active={picked === it.id || (selected && selected.id === it.id)}
                              onPick={(e) => onPickRow(it.id, e)} selected={msel.isSel(it.id)} onView={() => openViewer(it)}
                              renaming={fileRenaming(it, 'main')}
                              onRename={(name) => commitFileRename(it.id, name)}
                              onCancelRename={() => setRenamingFile(null)}
                              onCtx={(e) => onCtx(e, it, false, 'main')} />
                  ))}
                </div>
              ) : (
                <div className="tbl stg-tbl">
                  <div className="stg-tbl__head">
                    {/* "Added", not "Modified": this cell renders created_at, and updated_at is
                        only bumped by rename/move/star — it never sees a content edit. */}
                    <span>Name</span><span>Source</span><span className="td-right">Size</span><span className="td-right">Added</span>
                  </div>
                  {uploadsHere.map((u) => <UploadRow key={u.key} u={u} />)}
                  {rows.map((it) => (
                    <FileRow key={it.id} it={it}
                             active={picked === it.id || (selected && selected.id === it.id)}
                             onPick={(e) => onPickRow(it.id, e)} selected={msel.isSel(it.id)} onView={() => openViewer(it)}
                             renaming={fileRenaming(it, 'main')}
                             onRename={(name) => commitFileRename(it.id, name)}
                             onCancelRename={() => setRenamingFile(null)}
                             onCtx={(e) => onCtx(e, it, false, 'main')} />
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

      {/* ── INFORMATION — a movable Get-Info POPUP (no scrim: the page stays live behind it,
             and the panel drags anywhere by its header bar, like the macOS info window).
             ✕ or Esc dismisses; folder XOR file, never both. ── */}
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
                   onRename={(name) => commitFileRename(selected.id, name)} />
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

      <SelectionBar
        count={msel.count} clipCount={clip.length} noun="item" busy={bulkBusy}
        onCopy={copySelection} onPaste={bulkPaste} onDelete={bulkDelete}
        onClear={() => { msel.clear(); setClip([]); }}
      />

      {/* full-window drop overlay */}
      {dragOver && (
        <div className="stg-drop">
          <div className="stg-drop__card">
            <Icon name="upload" size={30} style={{ color: 'var(--accent)' }} />
            <div className="strong" style={{ fontSize: 'var(--t-lg)', marginTop: 10 }}>Drop to add to storage</div>
            <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 4 }}>Files upload into the current folder and appear the moment they land.</div>
          </div>
        </div>
      )}

      <input ref={fileInputRef} type="file" multiple hidden onChange={(e) => { doUpload(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

/* ── CAPACITY STRIP ───────────────────────────────────────────────────────────
   Collapsed by default behind the header's usage toggle. The always-on legend is
   gone — hovering a colored SEGMENT of the bar shows that source's label · count ·
   size in a floating tip anchored to the segment. Members without `can_view_all`
   see only their own uploaded total (a single line, no plan bar).                */
/* The always-visible usage figure — "3.2 GB of 50 GB" with a hairline bar.
   ADMINS ONLY, and that is the endpoint's own answer rather than a second opinion: `can_view_all` is
   true exactly when the caller may see the WHOLE workspace's usage and the plan limit. A member sees
   only what they uploaded themselves and has no plan number to be measured against, so a bar would be
   measuring them against nothing. Renders nothing at all until the figure arrives — a meter that
   flashes 0 of 50 GB on every visit reads as data loss.
   It is a button because it opens the full breakdown; the header toggle stays, so neither entry point
   is the only way in. */
function StorageMeter({ usage, pct, usedGb, totalGb, open, onToggle }) {
  if (!usage || !usage.can_view_all) return null;
  const used = usedGb < 1 ? fmtBytes(usage.used_bytes) : `${usedGb.toFixed(usedGb < 10 ? 2 : 0)} GB`;
  const cap = usage.unlimited ? '' : (totalGb != null ? `${totalGb} GB` : '');
  // Colour only where it means something: near the limit, and over it. Otherwise it is just a number.
  const tone = usage.over_bytes > 0 ? 'over' : (pct >= 85 ? 'warn' : '');
  return (
    <button
      type="button"
      className={`stg-meter${tone ? ` stg-meter--${tone}` : ''}`}
      onClick={onToggle}
      aria-expanded={!!open}
      title={cap ? `${used} of ${cap} used · click for the breakdown` : `${used} used · click for the breakdown`}
    >
      {cap ? (
        <span className="stg-meter__bar" aria-hidden="true">
          <span className="stg-meter__fill" style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }} />
        </span>
      ) : null}
      <span className="stg-meter__txt">
        <span className="num">{used}</span>
        <span className="stg-meter__of">{cap ? `of ${cap}` : 'used'}</span>
      </span>
    </button>
  );
}

function CapacityStrip({ usage, pct, usedGb, totalGb }) {
  const [tip, setTip] = useState(null);   // {label,color,count,bytes,x} — x rel. to the strip
  const wrapRef = useRef(null);
  if (!usage) return <div className="stg-cap stg-cap--load"><span className="skel" style={{ height: 14, width: 180, display: 'block' }} /></div>;

  const bySource = (usage.stats && usage.stats.by_source) || {};
  const segs = Object.entries(bySource).sort((a, b) => b[1].bytes - a[1].bytes);
  const barTotal = usage.limit_bytes || usage.used_bytes || 1;
  const showBar = usage.can_view_all && !usage.unlimited;
  const used = usedGb < 1 ? fmtBytes(usage.used_bytes) : `${usedGb.toFixed(usedGb < 10 ? 2 : 0)} GB`;

  const showTip = (e, s, v) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const r = e.currentTarget.getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    setTip({
      label: srcMeta(s).label, color: srcMeta(s).color, count: v.count, bytes: v.bytes,
      // clamp so a tiny edge segment can't push the tip outside the strip
      x: Math.min(Math.max(r.left + r.width / 2 - w.left, 70), w.width - 70),
    });
  };

  return (
    <div className="stg-cap" ref={wrapRef}>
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
            <i key={s}
               style={{ width: `${Math.max(1.5, (v.bytes / barTotal) * 100)}%`, background: srcMeta(s).color }}
               onMouseEnter={(e) => showTip(e, s, v)}
               onMouseLeave={() => setTip(null)} />
          )) : <i style={{ width: `${pct}%`, background: 'var(--accent)' }} />}
        </div>
      )}

      {tip && (
        <div className="stg-cap__tip" style={{ left: tip.x }} role="status">
          <i style={{ background: tip.color }} />
          <span>{tip.label}</span>
          <b className="num">{tip.count}</b>
          <span className="stg-cap__tipsize">{fmtBytes(tip.bytes)}</span>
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

// ── ONE inline-rename input, shared by every folder/file surface ─────────────
// escRef makes Escape a TRUE client-side cancel: blur() fires onBlur synchronously, so
// without the flag Escape and Enter are the identical code path and Escape silently POSTs
// the old name back. `selectBase` (files) selects only the name BEFORE the extension —
// the Finder convention — so typing replaces the name and the caret sits right on it.
function RenameInput({ value, onCommit, onCancel, className = '', selectBase = false }) {
  const escRef = useRef(false);
  return (
    <input
      className={`input ${className}`} autoFocus defaultValue={value} aria-label="Name"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onFocus={(e) => {
        if (selectBase) {
          const dot = e.target.value.lastIndexOf('.');
          if (dot > 0) { e.target.setSelectionRange(0, dot); return; }
        }
        e.target.select();
      }}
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

// ── folder tile — chromeless (no card border/background), big centred solid glyph ──
// Desktop convention: SINGLE-click selects (highlight), DOUBLE-click (or Enter) opens,
// right-click = the menu (Open / Information / Rename / Delete). The count is FLAT
// (list_items matches folder_id exactly, no recursion), so a parent holding a full
// subfolder honestly reads "Empty" rather than faking a rollup.
function FolderTile({ f, active, selected, onOpen, onPick, onCtx, renaming, onRename, onCancelRename }) {
  const sub = f.count ? `${f.count} item${f.count === 1 ? '' : 's'}` : 'Empty';
  return (
    <div className={`stg-ftile${active ? ' stg-ftile--active' : ''}${selected ? ' stg-sel' : ''}`}
         onClick={renaming ? undefined : onPick} onDoubleClick={renaming ? undefined : onOpen}
         onContextMenu={onCtx}
         role="button" tabIndex={0} aria-label={f.name} aria-selected={!!active}
         onKeyDown={(e) => { if (!renaming && e.key === 'Enter') onOpen(); }}>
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
// reorganizes Home even when there are no loose files. Click selects, double-click opens.
// Renaming support mirrors FolderTile — without it, the context menu's Rename set state this
// row never rendered, so renaming a folder in LIST layout silently did nothing.
function FolderRow({ f, active, selected, onOpen, onPick, onCtx, renaming, onRename, onCancelRename }) {
  const sub = f.count ? `${f.count} item${f.count === 1 ? '' : 's'}` : 'Empty';
  return (
    <div className={`stg-frow${active ? ' stg-frow--active' : ''}${selected ? ' stg-sel' : ''}`}
         onClick={renaming ? undefined : onPick} onDoubleClick={renaming ? undefined : onOpen}
         onContextMenu={onCtx}
         role="button" tabIndex={0} aria-label={f.name}
         onKeyDown={(e) => { if (!renaming && e.key === 'Enter') onOpen(); }}>
      <FolderGlyph size={22} />
      {renaming ? (
        <RenameInput className="stg-frow__input" value={f.name} onCommit={onRename} onCancel={onCancelRename} />
      ) : (
        <span className="stg-frow__name" title={f.name}>{f.name}</span>
      )}
      <span className="stg-frow__sub mono">{sub}</span>
    </div>
  );
}

// ── grid card — CHROMELESS Finder-style tile: the file's real content + its name, nothing
// else. Single-click selects, double-click (or Enter) opens, right-click = every action
// (Open / Information / Star / Copy link / Move / Rename / Download / Delete). The uploader,
// size and date live in Information now.
function FileCard({ it, active, selected, onPick, onView, onCtx, renaming, onRename, onCancelRename }) {
  return (
    <div className={`stg-file${active ? ' stg-file--active' : ''}${selected ? ' stg-sel' : ''}`}
         onClick={renaming ? undefined : onPick} onDoubleClick={renaming ? undefined : onView} onContextMenu={onCtx}
         role="button" tabIndex={0} aria-label={it.name} aria-selected={!!active}
         onKeyDown={(e) => { if (!renaming && e.key === 'Enter') onView(); }}>
      <div className="stg-file__thumb"><FileThumb it={it} glyphSize={46} /></div>
      {renaming ? (
        <RenameInput className="stg-file__input" value={it.name} selectBase onCommit={onRename} onCancel={onCancelRename} />
      ) : (
        <div className="stg-file__name" title={it.name}>{midTrunc(it.name, 34)}</div>
      )}
    </div>
  );
}

// ── in-flight upload ghost (grid) — the file shows the moment it's picked/dropped, at low
// opacity with a live progress bar along the bottom; an image previews the actual local file.
function UploadTile({ u }) {
  return (
    <div className="stg-file stg-file--up" aria-label={`Uploading ${u.name}`} aria-busy="true">
      <div className="stg-file__thumb">
        {u.objUrl ? (
          <div className="fthumb fthumb--media"><img className="fthumb__img" src={u.objUrl} alt="" draggable={false} /></div>
        ) : (
          <div className="fthumb"><FileGlyph kind={u.kind} ext={u.ext} size={46} /></div>
        )}
      </div>
      <div className="stg-file__name" title={u.name}>{midTrunc(u.name, 34)}</div>
      <div className="stg-file__prog" role="progressbar" aria-valuenow={u.pct} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: `${u.pct}%` }} />
      </div>
    </div>
  );
}

// ── in-flight upload ghost (list) ──
function UploadRow({ u }) {
  return (
    <div className="stg-tbl__row stg-tbl__row--up" aria-busy="true">
      <div className="stg-tbl__name">
        <span className="stg-row-thumb"><FileGlyph kind={u.kind} ext={u.ext} size={24} /></span>
        <div className="col" style={{ minWidth: 0 }}>
          <span title={u.name}>{midTrunc(u.name, 48)}</span>
          <span className="stg-row-prog"><i style={{ width: `${u.pct}%` }} /></span>
        </div>
      </div>
      <div className="faint" style={{ fontSize: 'var(--t-2xs)' }}>Uploading…</div>
      <div className="mono td-right faint num">{u.pct}%</div>
      <div />
    </div>
  );
}

// ── list row — real-content thumb + name; details stay tabular (that is what a list view is
// for), but the uploader avatar and the hover action buttons are gone: click selects,
// double-click opens, right-click has everything.
function FileRow({ it, active, selected, onPick, onView, onCtx, renaming, onRename, onCancelRename }) {
  const sm = srcMeta(it.source);
  return (
    <div className={`stg-tbl__row${active ? ' stg-tbl__row--active' : ''}${selected ? ' stg-sel' : ''}`}
         onClick={renaming ? undefined : onPick} onDoubleClick={renaming ? undefined : onView} onContextMenu={onCtx}
         role="button" tabIndex={0} aria-selected={!!active}
         onKeyDown={(e) => { if (!renaming && e.key === 'Enter') onView(); }}>
      <div className="stg-tbl__name">
        <span className="stg-row-thumb"><FileThumb it={it} glyphSize={24} /></span>
        {renaming ? (
          <RenameInput className="stg-row__input" value={it.name} selectBase onCommit={onRename} onCancel={onCancelRename} />
        ) : (
          <div className="col" style={{ minWidth: 0 }}>
            <span title={it.name}>{midTrunc(it.name, 48)}</span>
            {it.preview ? <small className="faint">{it.preview.slice(0, 70)}</small> : null}
          </div>
        )}
      </div>
      <div><span className="chip" style={{ '--chip-fg': sm.color }}>{it.source === 'recording' && <i className="dot dot--danger" style={{ marginRight: 4 }} />}{sm.label}</span></div>
      <div className="mono td-right">{fmtBytes(it.size_bytes)}</div>
      <div className="mono faint td-right">{fmtWhen(it.created_at)}</div>
    </div>
  );
}

// ── INFO POPUP shell — the Apple "Get Info" pattern ──────────────────────────
// A NARROW vertical panel that FLOATS over the page (no scrim — the page stays live behind
// it) and can be DRAGGED anywhere on screen by its header bar, exactly like the macOS info
// window. Esc or ✕ closes (the Esc listener lives on `selected` in StoragePage).
// ZOOM-AWARE drag: the panel renders inside `.app{zoom}`, which multiplies fixed-position
// coordinates, so pointer deltas (real viewport px) are divided by the effective scale
// (rect.width / offsetWidth) — otherwise the panel would outrun the cursor at zoom ≠ 1.
function InfoPopup({ chip, onClose, children }) {
  const ref = useRef(null);
  const startDrag = (e) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    // controls inside the bar (the ✕) must stay clickable, not start a drag
    if (e.target.closest('button, a, input, textarea, select')) return;
    const r = el.getBoundingClientRect();
    const scale = (r.width / el.offsetWidth) || 1;
    const start = { sx: e.clientX, sy: e.clientY, x: r.left / scale, y: r.top / scale };
    // switch from the right-anchored default to explicit left/top so movement sticks
    el.style.left = `${start.x}px`;
    el.style.top = `${start.y}px`;
    el.style.right = 'auto';
    el.classList.add('stg-info--drag');
    const move = (ev) => {
      const vw = window.innerWidth / scale;
      const vh = window.innerHeight / scale;
      const nx = start.x + (ev.clientX - start.sx) / scale;
      const ny = start.y + (ev.clientY - start.sy) / scale;
      // clamp so the panel can never be dragged fully off-screen
      el.style.left = `${Math.min(Math.max(nx, 8), Math.max(8, vw - el.offsetWidth - 8))}px`;
      el.style.top = `${Math.min(Math.max(ny, 8), Math.max(8, vh - 44))}px`;
      ev.preventDefault();
    };
    const up = () => {
      el.classList.remove('stg-info--drag');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  };
  return (
    <aside className="stg-info" ref={ref} role="dialog" aria-label="Information">
      <div className="stg-info__bar" onPointerDown={startDrag} title="Drag to move">
        <span className="stg-info__grip" aria-hidden="true"><i /><i /></span>
        {chip}
        <span className="stg-info__spring" />
        <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} title="Close" />
      </div>
      <div className="stg-info__body">{children}</div>
    </aside>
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
    <InfoPopup onClose={onClose} chip={<span className="chip">{f.auto ? 'System folder' : 'Folder'}</span>}>
      <div className="stg-inspector__glyph"><FolderGlyph size={96} /></div>
      <div className="stg-inspector__name">
        {editing && canManage ? (
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
                 onBlur={() => { setEditing(false); if (name.trim() && name !== f.name) onRename(name.trim()); }}
                 // stopPropagation so Escape cancels the EDIT without also closing the popup
                 // (the window Esc listener would otherwise see the same keydown)
                 onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(f.name); setEditing(false); } }} />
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
    </InfoPopup>
  );
}

// ── inspector: FILE variant ──
function Inspector({ it, onClose, onView, onStar, onDelete, onRename }) {
  const sm = srcMeta(it.source);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(it.name);
  useEffect(() => { setName(it.name); }, [it.id, it.name]);
  return (
    <InfoPopup onClose={onClose} chip={<span className="chip" style={{ '--chip-fg': sm.color }}>{sm.label}</span>}>
      <div className="stg-inspector__glyph stg-inspector__glyph--file">
        <FileThumb it={it} glyphSize={72} />
      </div>
      <div className="stg-inspector__name">
        {editing ? (
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
                 onBlur={() => { setEditing(false); if (name.trim() && name !== it.name) onRename(name.trim()); }}
                 // stopPropagation — Escape cancels the edit, not the whole popup (window listener)
                 onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(it.name); setEditing(false); } }} />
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
    </InfoPopup>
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
