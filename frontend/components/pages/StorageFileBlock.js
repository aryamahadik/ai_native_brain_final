'use client';

/*
  StorageFileBlock — attach a file FROM the Storage section into a Page (slash: "Storage file").
  EMPTY state  → a compact "Attach a file from Storage" trigger that opens a minimal FLOATING dropdown
                 (debounced storage search + recent files as FileThumb rows).
  ATTACHED     → the file card (View / Download / Open in Storage / Change). Stores only the reference
                 + light metadata on the block — never the bytes.
*/

import { useState, useEffect, useRef } from 'react';
import { listStorage, storageDownloadUrl } from '@/lib/storageApi';
import FileViewer from '../storage/FileViewer';
import FileThumb from '@/components/common/FileThumb';
import { toFileItem } from '@/components/common/fileRecord';
import { Button, Icon } from '@/components/atmos-ui';
import Floating from './Floating';
import './pagePickers.css';

const SRC_LABEL = {
  recording: 'Recording', initiative: 'Initiative', report: 'Report', chat: 'Chat',
  page: 'Page', scrape: 'Web scrape', upload: 'Upload',
};
function fmtBytes(n) {
  n = Number(n || 0);
  if (n <= 0) return '';
  const u = ['B', 'KB', 'MB', 'GB']; const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / Math.pow(1024, i);
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

export default function StorageFileBlock({ block, onChange, onNavigate, locked = false }) {
  const hasFile = !!block.file_id;
  const [pick, setPick] = useState(null);   // DOMRect anchor while the dropdown is open, else null
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  const [viewing, setViewing] = useState(false);
  const trigRef = useRef(null);
  const debRef = useRef(null);

  // load the picker list (debounced search) while the dropdown is open
  useEffect(() => {
    if (!pick) return undefined;
    let alive = true;
    if (debRef.current) clearTimeout(debRef.current);
    debRef.current = setTimeout(() => {
      listStorage({ q, pageSize: 40, sort: 'recent' })
        .then((r) => { if (alive) setItems(r.rows || []); })
        .catch(() => { if (alive) setItems([]); });
    }, 220);
    return () => { alive = false; clearTimeout(debRef.current); };
  }, [pick, q]);

  // outside-click / Escape close (portaled menu matched by class; trigger ref-checked)
  useEffect(() => {
    if (!pick) return undefined;
    const h = (e) => {
      if (e.target.closest && e.target.closest('.pgp-menu')) return;
      if (trigRef.current && trigRef.current.contains(e.target)) return;
      setPick(null);
    };
    const k = (e) => { if (e.key === 'Escape') setPick(null); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [pick]);

  const open = (el) => { if (!locked) setPick(pick ? null : (el || trigRef.current).getBoundingClientRect()); };
  const choose = (it) => {
    if (onChange && !locked) onChange(block.id, {
      file_id: it.id, name: it.name, mime: it.mime || '', file_kind: it.file_kind || 'file',
      ext: it.ext || '', source: it.source || '', size_bytes: it.size_bytes || 0,
    });
    setPick(null);
  };

  const dropdown = pick ? (
    <Floating anchor={pick} className="menu menu--search pgp-menu" zIndex={260} gap={4} onDismiss={() => setPick(null)}>
      <div className="menu__search">
        <Icon name="search" size={13} />
        <input className="menu__sinput" autoFocus placeholder="Search your storage…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="menu__list">
        {items === null ? <div className="menu__empty">Loading…</div>
          : items.length === 0 ? <div className="menu__empty">{q ? `No files match “${q}”.` : 'No files yet. Upload one in the Storage section.'}</div>
            : items.map((it) => (
              <button type="button" key={it.id} className="menu__item pgp-item" onClick={() => choose(it)}>
                <FileThumb it={it} size={26} />
                <span className="pgp-item-t">
                  <span className="pgp-item-name">{it.name}</span>
                  <span className="pgp-item-sub">{SRC_LABEL[it.source] || it.source || 'File'}{it.size_bytes ? ` · ${fmtBytes(it.size_bytes)}` : ''}</span>
                </span>
              </button>
            ))}
      </div>
    </Floating>
  ) : null;

  // ── EMPTY, read-only ──
  if (!hasFile && locked) return <div className="pgp-locked">No file attached.</div>;

  // ── EMPTY — the "attach a file" trigger ──
  if (!hasFile) {
    return (
      <>
        <button type="button" ref={trigRef} className="pgp-trigger" onClick={() => open()} title="Attach a file from Storage">
          <span className="pgp-trigger__ico"><Icon name="paperclip" size={15} /></span>
          <span className="pgp-trigger__t">
            <span className="pgp-trigger__title">Attach a file from Storage</span>
            <span className="pgp-trigger__hint">Reference a document, image or recording</span>
          </span>
          <span className="pgp-trigger__cta"><Icon name="plus" size={13} /></span>
        </button>
        {dropdown}
      </>
    );
  }

  // ── ATTACHED — the file card ──
  const item = { ...toFileItem(block, { id: block.file_id, name: block.name || 'File' }), source: block.source || '' };

  return (
    <>
      <div className="card card--fill row gap2" style={{ margin: '6px 0', padding: 12 }}>
        <FileThumb it={item} size={36} />
        <div className="col grow" style={{ minWidth: 0 }}>
          <div className="strong" style={{ fontSize: 'var(--t-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={block.name}>{block.name || 'Untitled file'}</div>
          <div className="faint" style={{ fontSize: 'var(--t-2xs)' }}>{SRC_LABEL[block.source] || block.source || 'File'}{block.size_bytes ? ` · ${fmtBytes(block.size_bytes)}` : ''}</div>
        </div>
        <div className="row gap1" style={{ flex: 'none' }}>
          <Button size="sm" variant="ghost" onClick={() => setViewing(true)} title="View">View</Button>
          <a className="btn btn--sm btn--ghost" href={storageDownloadUrl(block.file_id)} download={block.name} title="Download">Download</a>
          {onNavigate ? <Button size="sm" variant="ghost" onClick={() => onNavigate('storage', block.file_id)} title="Open in Storage">Storage ↗</Button> : null}
          {onChange && !locked ? <Button size="sm" variant="ghost" ref={trigRef} onClick={(e) => open(e.currentTarget)} title="Replace">Change</Button> : null}
        </div>
        {viewing && <FileViewer item={item} onClose={() => setViewing(false)}
                                onOpenInStorage={onNavigate ? () => onNavigate('storage', block.file_id) : null} />}
      </div>
      {dropdown}
    </>
  );
}
