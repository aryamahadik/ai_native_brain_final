'use client';

/*
  StorageFileBlock — attach a file FROM the Storage section into a Page (slash: "Storage file").
  When no file is chosen it shows a searchable picker of the workspace's storage files. Once chosen it
  renders a compact file card with View (a universal Quick Look that previews any type inline), Download,
  and "Open in Storage" (deep-links to the Storage section, opening this file). Stores only the reference
  + light metadata on the block — never the bytes.
*/

import { useState, useEffect, useRef } from 'react';
import { listStorage, storageDownloadUrl } from '@/lib/storageApi';
import FileViewer from '../storage/FileViewer';
import { Icon, IconButton, Button } from '@/components/atmos-ui';

const KIND_TINT = {
  pdf: '#e8593f', doc: '#3b6fd6', sheet: '#1d9d63', slides: '#e0813a', image: '#9d7fd6',
  video: '#cf3b6e', audio: '#23b0a0', archive: '#9aa0a8', code: '#5b9bd5', file: '#8a8680',
};
const tint = (k) => KIND_TINT[k] || KIND_TINT.file;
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

function Glyph({ kind, ext, size = 34 }) {
  const c = tint(kind);
  return (
    <span
      className="row center"
      style={{ width: size, height: size, borderRadius: 'var(--r-sm)', background: `${c}1c`, color: c, flex: 'none' }}
    >
      <Icon name="file" size={Math.round(size * 0.5)} />
    </span>
  );
}

export default function StorageFileBlock({ block, onChange, onNavigate, locked = false }) {
  const hasFile = !!block.file_id;
  const [picking, setPicking] = useState(!hasFile && !locked);
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  const [viewing, setViewing] = useState(false);
  const pickRef = useRef(null);
  const debRef = useRef(null);

  // load the picker list (debounced search)
  useEffect(() => {
    if (!picking) return undefined;
    let alive = true;
    if (debRef.current) clearTimeout(debRef.current);
    debRef.current = setTimeout(() => {
      listStorage({ q, pageSize: 40, sort: 'recent' })
        .then((r) => { if (alive) setItems(r.rows || []); })
        .catch(() => { if (alive) setItems([]); });
    }, 220);
    return () => { alive = false; clearTimeout(debRef.current); };
  }, [picking, q]);

  // close the picker on outside click (only if already linked)
  useEffect(() => {
    if (!picking) return undefined;
    const h = (e) => { if (pickRef.current && !pickRef.current.contains(e.target) && hasFile) setPicking(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [picking, hasFile]);

  const choose = (it) => {
    if (!locked && onChange) onChange(block.id, {
      file_id: it.id, name: it.name, mime: it.mime || '', file_kind: it.file_kind || 'file',
      ext: it.ext || '', source: it.source || '', size_bytes: it.size_bytes || 0,
    });
    setPicking(false);
  };

  if (picking) {
    return (
      <div className="card card--fill" style={{ margin: '6px 0', padding: 10 }} ref={pickRef}>
        <div className="row gap2 strong" style={{ padding: '2px 4px 8px', fontSize: 'var(--t-sm)' }}><span>📎</span> Attach a file from Storage</div>
        <input className="input" style={{ width: '100%', marginBottom: 8 }} autoFocus placeholder="Search your storage…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="col gap1" style={{ maxHeight: 260, overflowY: 'auto' }}>
          {items === null ? <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '6px 4px' }}>Loading…</div>
            : items.length === 0 ? <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '6px 4px' }}>No files yet. Upload one in the Storage section.</div>
              : items.map((it) => (
                <button type="button" key={it.id} className="menu__item" style={{ height: 'auto', padding: '7px 9px' }} onClick={() => choose(it)}>
                  <Glyph kind={it.file_kind} ext={it.ext} size={26} />
                  <span className="col" style={{ minWidth: 0 }}>
                    <span className="menu__item-t" style={{ fontWeight: 500 }}>{it.name}</span>
                    <span className="menu__item-sub" style={{ fontFamily: 'var(--font)' }}>{SRC_LABEL[it.source] || it.source}{it.size_bytes ? ` · ${fmtBytes(it.size_bytes)}` : ''}</span>
                  </span>
                </button>
              ))}
        </div>
      </div>
    );
  }

  if (!hasFile && locked) return <div className="card card--fill faint" style={{ margin: '6px 0', padding: 12 }}>No file attached.</div>;

  const item = {
    id: block.file_id, name: block.name || 'File', mime: block.mime || '', file_kind: block.file_kind || 'file',
    ext: block.ext || '', source: block.source || '', preview: '', has_content: true,
  };

  return (
    <div className="card card--fill row gap2" style={{ margin: '6px 0', padding: 12 }}>
      <Glyph kind={block.file_kind} ext={block.ext} size={36} />
      <div className="col grow" style={{ minWidth: 0 }}>
        <div className="strong" style={{ fontSize: 'var(--t-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={block.name}>{block.name || 'Untitled file'}</div>
        <div className="faint" style={{ fontSize: 'var(--t-2xs)' }}>{SRC_LABEL[block.source] || block.source || 'File'}{block.size_bytes ? ` · ${fmtBytes(block.size_bytes)}` : ''}</div>
      </div>
      <div className="row gap1" style={{ flex: 'none' }}>
        <Button size="sm" variant="ghost" onClick={() => setViewing(true)} title="View">View</Button>
        <a className="btn btn--sm btn--ghost" href={storageDownloadUrl(block.file_id)} download={block.name} title="Download">Download</a>
        {onNavigate ? <Button size="sm" variant="ghost" onClick={() => onNavigate('storage', block.file_id)} title="Open in Storage">Storage ↗</Button> : null}
        {onChange && !locked ? <Button size="sm" variant="ghost" onClick={() => setPicking(true)} title="Replace">Change</Button> : null}
      </div>
      {viewing && <FileViewer item={item} onClose={() => setViewing(false)}
                              onOpenInStorage={onNavigate ? () => onNavigate('storage', block.file_id) : null} />}
    </div>
  );
}
