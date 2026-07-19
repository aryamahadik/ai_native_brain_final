'use client';

import { useState, useEffect } from 'react';
import { storageDownloadUrl } from '@/lib/storageApi';
import { Button, IconButton, Icon } from '@/components/atmos-ui';

/* ─────────────────────────────────────────────────────────────────────────────
   FileViewer — a Quick Look modal that renders ANY attached document type inline:
   image · pdf (browser viewer) · video · audio · text/markdown/code/csv/json.
   Office + unviewable types fall back to the extracted text preview + a download.
   Shared by the Storage section and the Pages storage-file block.
   ──────────────────────────────────────────────────────────────────────────── */

function classify(it) {
  const k = it.file_kind || '';
  const ext = (it.ext || '').toLowerCase();
  const mime = (it.mime || '').toLowerCase();
  if (!it.has_content) return 'fallback';                       // no bytes stored → preview text only
  if (k === 'image' || mime.startsWith('image/')) return 'image';
  if (k === 'video' || mime.startsWith('video/')) return 'video';
  if (k === 'audio' || mime.startsWith('audio/')) return 'audio';
  if (k === 'pdf' || ext === 'pdf' || mime.includes('pdf')) return 'pdf';
  if (k === 'code' || k === 'doc' && ['txt', 'md', 'rtf'].includes(ext) || mime.startsWith('text/')
      || ['txt', 'md', 'csv', 'json', 'log', 'yaml', 'yml', 'html', 'xml', 'js', 'py', 'css', 'tsv'].includes(ext)) return 'text';
  return 'fallback';
}

export default function FileViewer({ item, onClose, onOpenInStorage }) {
  const [text, setText] = useState(null);
  const [textErr, setTextErr] = useState(false);
  const kind = classify(item);
  const inlineUrl = storageDownloadUrl(item.id, true);
  const dlUrl = storageDownloadUrl(item.id, false);

  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  useEffect(() => {
    if (kind !== 'text') return;
    let alive = true;
    fetch(inlineUrl).then((r) => (r.ok ? r.text() : Promise.reject()))
      .then((t) => { if (alive) setText(t); })
      .catch(() => { if (alive) setTextErr(true); });
    return () => { alive = false; };
    /* eslint-disable-next-line */
  }, [item.id, kind]);

  let body;
  if (kind === 'image') {
    body = (
      <div className="stg-fv__stage">
        <img src={inlineUrl} alt={item.name} className="stg-fv__img" />
      </div>
    );
  } else if (kind === 'pdf') {
    body = <iframe className="stg-fv__frame" src={inlineUrl} title={item.name} />;
  } else if (kind === 'video') {
    body = <video className="stg-fv__frame" src={inlineUrl} controls autoPlay />;
  } else if (kind === 'audio') {
    body = <div className="stg-fv__audio"><audio src={inlineUrl} controls autoPlay /></div>;
  } else if (kind === 'text') {
    body = textErr ? <div className="stg-fv__msg faint">Couldn’t load this file’s text.</div>
      : text == null ? <div className="stg-fv__msg faint">Loading…</div>
        : <pre className="stg-fv__pre mono">{text}</pre>;
  } else {
    body = (
      <div className="stg-fv__fallback">
        <div className="stg-fv__badge mono">{(item.ext || item.file_kind || 'file').toUpperCase().slice(0, 4)}</div>
        <p className="faint">{item.has_content
          ? 'This file type can’t preview in the browser — download it to open.'
          : 'This file’s content lives in its source section. Open it there for the full document.'}</p>
        {item.preview ? <div className="stg-fv__preview faint mono">{item.preview}</div> : null}
      </div>
    );
  }

  return (
    <div className="scrim stg-fv-scrim" onClick={onClose}>
      <div className="modal stg-fv" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <header className="modal__head stg-fv__head">
          <div className="strong" style={{ fontSize: 'var(--t-md)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.name}>{item.name}</div>
          <div className="row gap2">
            {onOpenInStorage ? <Button size="sm" variant="ghost" onClick={() => onOpenInStorage(item)} title="Open in Storage">Open in Storage</Button> : null}
            <Button size="sm" variant="ghost" onClick={() => window.open(inlineUrl, '_blank', 'noopener')} title="Open in new tab"><Icon name="link" size={14} /> Open in new tab</Button>
            <a className="btn btn--sm" href={dlUrl} download={item.name}><Icon name="upload" size={14} /> Download</a>
            <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} aria-label="Close" />
          </div>
        </header>
        <div className="stg-fv__body">{body}</div>
      </div>
    </div>
  );
}
