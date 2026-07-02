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
    <></>
  );
}

export default function StorageFileBlock({ block, onChange, onNavigate }) {
  const hasFile = !!block.file_id;
  const [picking, setPicking] = useState(!hasFile);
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
    if (onChange) onChange(block.id, {
      file_id: it.id, name: it.name, mime: it.mime || '', file_kind: it.file_kind || 'file',
      ext: it.ext || '', source: it.source || '', size_bytes: it.size_bytes || 0,
    });
    setPicking(false);
  };

  if (picking) {
    return (
      <div  ref={pickRef}>
        <div ><span>📎</span> Attach a file from Storage</div>
        <input  autoFocus placeholder="Search your storage…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div >
          {items === null ? <div >Loading…</div>
            : items.length === 0 ? <div >No files yet. Upload one in the Storage section.</div>
              : items.map((it) => (
                <button type="button" key={it.id}  onClick={() => choose(it)}>
                  <Glyph kind={it.file_kind} ext={it.ext} size={26} />
                  <span >
                    <span >{it.name}</span>
                    <span >{SRC_LABEL[it.source] || it.source}{it.size_bytes ? ` · ${fmtBytes(it.size_bytes)}` : ''}</span>
                  </span>
                </button>
              ))}
        </div>
      </div>
    );
  }

  const item = {
    id: block.file_id, name: block.name || 'File', mime: block.mime || '', file_kind: block.file_kind || 'file',
    ext: block.ext || '', source: block.source || '', preview: '', has_content: true,
  };

  return (
    <div >
      <span ><Glyph kind={block.file_kind} ext={block.ext} size={36} /></span>
      <div >
        <div  title={block.name}>{block.name || 'Untitled file'}</div>
        <div >{SRC_LABEL[block.source] || block.source || 'File'}{block.size_bytes ? ` · ${fmtBytes(block.size_bytes)}` : ''}</div>
      </div>
      <div >
        <button type="button" onClick={() => setViewing(true)} title="View">View</button>
        <a href={storageDownloadUrl(block.file_id)} download={block.name} title="Download">Download</a>
        {onNavigate ? <button type="button" onClick={() => onNavigate('storage', block.file_id)} title="Open in Storage">Storage ↗</button> : null}
        {onChange ? <button type="button"  onClick={() => setPicking(true)} title="Replace">Change</button> : null}
      </div>
      {viewing && <FileViewer item={item} onClose={() => setViewing(false)}
                              onOpenInStorage={onNavigate ? () => onNavigate('storage', block.file_id) : null} />}
    </div>
  );
}
