'use client';

import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { storageDownloadUrl, storageOfficePdfUrl } from '@/lib/storageApi';
import { Button, IconButton, Icon, Spinner, useAtmos } from '@/components/atmos-ui';

/* ─────────────────────────────────────────────────────────────────────────────
   FileViewer — a FULL-SCREEN Quick Look that renders ANY attached document type:
   image · pdf (browser viewer) · video · audio · text/markdown/code/csv/json.
   Office + unviewable types fall back to the extracted text preview + a download.
   Shared by the Storage section and the Pages storage-file block.

   It is PORTALED into the un-zoomed `#atmos-overlay-root` and self-zoomed to the
   app density — the same trick every atmos-ui overlay uses. Rendered inline it
   inherited `.app{zoom}`, and because its `100vw/100vh` size ignored that zoom the
   panel overflowed ~25% on wide monitors and pushed Close / Open-in-new-tab off
   the right edge. Sizing is now `inset:0` (see storage.css), which IS zoom-safe.
   The header carries its own Back + Close: the TopBar back button lives at
   z-index 200 and can never surface under this z-index-500 surface.
   ──────────────────────────────────────────────────────────────────────────── */

// Office formats the backend converts to a real PDF (LibreOffice, /preview endpoint) — the
// Google-Drive-style path: docx/xlsx/pptx render as a paginated document, not a text dump.
const OFFICE_EXTS = ['doc', 'docx', 'rtf', 'odt', 'ppt', 'pptx', 'odp', 'key', 'xls', 'xlsx', 'ods'];

function classify(it) {
  const k = it.file_kind || '';
  const ext = (it.ext || '').toLowerCase();
  const mime = (it.mime || '').toLowerCase();
  // `has_content` = "the registry row carries the bytes". A row registered with only a
  // `content_ref` (a report, say) has none but IS reproducible server-side, and /download now
  // resolves it. Treating "no bytes" as "unviewable" is what turned a real 414 KB PDF into the
  // "content lives in its source section" card. Try to render; the per-kind paths already degrade.
  if (!it.has_content && !it.content_ref) return 'fallback';    // genuinely nothing to serve
  if (k === 'image' || mime.startsWith('image/')) return 'image';
  if (k === 'video' || mime.startsWith('video/')) return 'video';
  if (k === 'audio' || mime.startsWith('audio/')) return 'audio';
  if (k === 'pdf' || ext === 'pdf' || mime.includes('pdf')) return 'pdf';
  if (['txt', 'md', 'csv', 'json', 'log', 'yaml', 'yml', 'html', 'xml', 'js', 'py', 'css', 'tsv'].includes(ext)
      || mime.startsWith('text/') || k === 'code') return 'text';
  if (OFFICE_EXTS.includes(ext)) return 'office';               // → server-converted PDF preview
  return 'fallback';
}

/* Mirrors `storage/api_routes.py::_inline_mode` — whether the RAW file URL renders in a browser tab
   at all. Types outside it come back `Content-Disposition: attachment`, so "Open in new tab" would
   silently start a download instead of showing the file; we hide the action for those and leave
   Download (which is what actually happens) as the only offer. html/svg are attachment-only BY
   DESIGN (SEC-019 stored-XSS) — that is a backend guarantee to respect here, not to work around. */
const _INLINE_EXT = ['txt', 'md', 'csv', 'tsv', 'json', 'log', 'yaml', 'yml',
  'xml', 'js', 'py', 'css', 'ini', 'conf', 'sql', 'sh'];
/* EXACT mime values, mirroring the server's `_INLINE_AS_TEXT_MIME`. Deliberately not a substring
   test: every OOXML type (docx/xlsx/pptx) contains "openxml", so an `includes('xml')` check would
   wrongly offer the action for Office files the server always sends as an attachment. */
const _INLINE_MIME = new Set([
  'text/plain', 'text/markdown', 'text/x-markdown', 'text/csv', 'text/tab-separated-values',
  'application/json', 'text/json', 'application/x-ndjson',
  'application/x-yaml', 'application/yaml', 'text/yaml', 'text/x-yaml',
  'text/javascript', 'application/javascript', 'text/css',
  'text/x-python', 'application/xml', 'text/xml', 'text/x-log',
]);

function canOpenInline(it) {
  const ext = (it.ext || '').toLowerCase();
  const mime = (it.mime || '').toLowerCase().split(';')[0].trim();
  const name = (it.name || '').toLowerCase();
  if (mime === 'image/svg+xml' || mime.startsWith('text/html')
      || ['html', 'htm', 'xhtml', 'svg'].includes(ext)
      || /\.(html|htm|xhtml|svg)$/.test(name)) return false;   // never inline (SEC-019)
  if (!it.has_content && !it.content_ref) return true;         // no bytes → served as the text preview
  if (mime.startsWith('image/') || mime.startsWith('video/') || mime.startsWith('audio/')) return true;
  if (mime === 'application/pdf') return true;
  return _INLINE_MIME.has(mime) || _INLINE_EXT.includes(ext);
}

export default function FileViewer({ item, onClose, onOpenInStorage, backLabel = 'Back' }) {
  const { host } = useAtmos();
  const [text, setText] = useState(null);
  const [textErr, setTextErr] = useState(false);
  // office → converted-PDF preview readiness: 'probing' | 'ready' | 'unavailable'.
  // The HEAD probe triggers the (cached) LibreOffice conversion server-side, so the iframe
  // that follows loads instantly; a 404 (soffice missing / conversion failed) degrades to
  // the text-preview fallback instead of an ugly framed error page.
  const [office, setOffice] = useState('probing');
  const kind = classify(item);
  const inlineOk = canOpenInline(item);
  const inlineUrl = storageDownloadUrl(item.id, true);
  const dlUrl = storageDownloadUrl(item.id, false);
  const officeUrl = storageOfficePdfUrl(item.id);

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

  useEffect(() => {
    if (kind !== 'office') return;
    let alive = true;
    setOffice('probing');
    // HEAD runs the same handler (Starlette serves HEAD on GET routes) → warms the conversion
    // cache without downloading the PDF twice; the iframe's GET is then a disk-cache hit.
    fetch(officeUrl, { method: 'HEAD' })
      .then((r) => { if (alive) setOffice(r.ok ? 'ready' : 'unavailable'); })
      .catch(() => { if (alive) setOffice('unavailable'); });
    return () => { alive = false; };
    /* eslint-disable-next-line */
  }, [item.id, kind]);

  let body;
  let bodyMod = '';
  if (kind === 'image') {
    // Full-resolution ORIGINAL bytes: `inlineUrl` = /download?inline=1, which the backend serves as
    // the stored file untouched (no thumbnail, no downscale, no re-encode — the embedded ICC profile
    // is preserved). The stage below promotes NO GPU compositing layer (no transform / opacity<1 /
    // filter / will-change / overflow-scroll), and the body gets `--img` to drop its scroll layer, so
    // Chrome paints the image on the COLOUR-MANAGED ROOT COMPOSITOR. That is the fix for the "dull /
    // not-HD colour" bug: a wide-gamut (Display-P3 / embedded-ICC) <img> inside a composited layer is
    // clamped to a flat sRGB; on the root layer it keeps its true gamut. The <img> carries zero
    // colour-altering effects.
    bodyMod = ' stg-fv__body--img';
    body = (
      <div className="stg-fv__stage">
        <img src={inlineUrl} alt={item.name} className="stg-fv__img" draggable="false" />
      </div>
    );
  } else if (kind === 'pdf') {
    body = <iframe className="stg-fv__frame" src={inlineUrl} title={item.name} />;
  } else if (kind === 'office') {
    // docx/xlsx/pptx… → the server-converted PDF in the same frame the native-PDF path uses.
    body = office === 'ready'
      ? <iframe className="stg-fv__frame" src={officeUrl} title={item.name} />
      : office === 'probing'
        ? (
          <div className="stg-fv__msg faint" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Spinner size={15} /> Preparing preview…
          </div>
        )
        : (
          <div className="stg-fv__fallback">
            <div className="stg-fv__badge mono">{(item.ext || 'doc').toUpperCase().slice(0, 4)}</div>
            <p className="faint">A rendered preview isn’t available for this file — download it to open.</p>
            {item.preview ? <div className="stg-fv__preview faint mono">{item.preview}</div> : null}
          </div>
        );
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
        <p className="faint">{(item.has_content || item.content_ref)
          ? 'This file type can’t preview in the browser — download it to open.'
          : 'This file’s content lives in its source section. Open it there for the full document.'}</p>
        {item.preview ? <div className="stg-fv__preview faint mono">{item.preview}</div> : null}
      </div>
    );
  }

  if (!host) return null;

  // NO `zoom: density` on the surface below — a zoom'd ancestor promotes the <img> to a composite layer
  // that Chrome paints clamped to sRGB (the "dull colours" bug). It's a full-bleed inset:0 overlay portaled
  // outside the app's zoom, so native 1× is correct and keeps images full-gamut.
  return createPortal(
    <div className="stg-fv" role="dialog" aria-modal="true" aria-label={`Preview of ${item.name}`}>
      <header className="stg-fv__head">
        <div className="stg-fv__lead">
          <Button size="sm" variant="ghost" onClick={onClose} title={`Back to ${backLabel}`}>
            <Icon name="chevLeft" size={14} /> {backLabel}
          </Button>
          <span className="stg-fv__sep" aria-hidden="true" />
          <div className="stg-fv__name strong" title={item.name}>{item.name}</div>
        </div>
        <div className="row gap2 stg-fv__acts">
          {onOpenInStorage ? <Button size="sm" variant="ghost" onClick={() => onOpenInStorage(item)} title="Open in Storage">Open in Storage</Button> : null}
          {/* opens the RAW file URL so the browser renders it full-page in its own tab. Hidden for
              types the server may only send as an attachment — the button would just download. */}
          {inlineOk ? (
            <Button size="sm" variant="ghost" onClick={() => window.open(inlineUrl, '_blank', 'noopener')} title="Open the raw file in a new browser tab"><Icon name="expand" size={14} /> Open in new tab</Button>
          ) : null}
          <a className="btn btn--sm" href={dlUrl} download={item.name}><Icon name="upload" size={14} /> Download</a>
          <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} aria-label="Close preview" />
        </div>
      </header>
      <div className={`stg-fv__body${bodyMod}`}>{body}</div>
    </div>,
    host,
  );
}
