'use client';
/* ─────────────────────────────────────────────────────────────────────────────
   FileThumb — the UNIVERSAL real-content file thumbnail.

   Shows the file's ACTUAL content instead of a type placeholder, for any storage
   item shape ({id, name, ext, mime, file_kind, has_content, preview}):
     • image → backend-rendered sRGB raster (/thumbnail — PIL: EXIF-rotated,
       CMYK→RGB converted, LANCZOS downscale; fixes washed-out/colorless photos)
     • pdf   → backend-rendered first page (PyMuPDF)
     • video → the first frame via <video preload="metadata"> + a play badge
     • text-family (txt/md/csv/json/code…) → a mini paper sheet rendering the
       file's real extracted text (the `preview` field)
     • everything else (office/archive/audio/no-bytes) → the FileGlyph type mark
   A failed thumbnail request degrades to the glyph — never a broken image.
   Start: Storage (grid, list rows, inspector). Built section-agnostic so any
   surface holding a storage item can reuse it.
   ──────────────────────────────────────────────────────────────────────────── */
import { useState } from 'react';
import { storageDownloadUrl, storageThumbUrl } from '@/lib/storageApi';
import './filethumb.css';

// file_kind → tint (shared with the glyph's dog-eared sheet)
const KIND_TINT = {
  pdf: '#e8593f', doc: '#3b6fd6', sheet: '#1d9d63', slides: '#e0813a', image: '#9d7fd6',
  video: '#cf3b6e', audio: '#23b0a0', archive: '#9aa0a8', code: '#5b9bd5', file: '#8a8680',
};
export const kindTint = (k) => KIND_TINT[k] || KIND_TINT.file;

// Premium file-type mark — light-tinted sheet, folded corner, solid extension band.
// The FALLBACK for types whose content can't render (office/archive/audio/no bytes).
export function FileGlyph({ kind, ext, size = 40 }) {
  const c = kindTint(kind);
  const label = (ext || (kind && kind !== 'file' ? kind : '') || '').slice(0, 4).toUpperCase();
  const bw = Math.max(15, 6 + label.length * 5.4); // band width fits the label
  return (
    <svg className="fthumb__glyph" style={{ width: size, height: size, flex: 'none' }}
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

// office formats the backend renders to a first-page raster (LibreOffice→PDF→PNG, cached) —
// mirrors storage/extract.py OFFICE_EXTS. A failed render degrades text-sheet → glyph.
const OFFICE_EXTS = ['doc', 'docx', 'rtf', 'odt', 'ppt', 'pptx', 'odp', 'key', 'xls', 'xlsx', 'ods'];

export default function FileThumb({ it, className = '', glyphSize = 44 }) {
  const [err, setErr] = useState(false);
  const mime = (it.mime || '').toLowerCase();
  const kind = it.file_kind || 'file';
  const ext = (it.ext || '').toLowerCase();

  // svg never renders as itself (SEC-019 — the backend refuses it too); it falls to the glyph.
  const isImg = !err && it.has_content && ext !== 'svg' && mime !== 'image/svg+xml'
    && (kind === 'image' || mime.startsWith('image/'));
  const isPdf = !err && it.has_content
    && (kind === 'pdf' || ext === 'pdf' || mime.includes('pdf') || OFFICE_EXTS.includes(ext));
  const isVid = it.has_content && (kind === 'video' || mime.startsWith('video/'));
  const text = (it.preview || '').trim();
  const isDoc = !isImg && !isPdf && !isVid && text.length > 0;
  const media = isImg || isPdf || isVid || isDoc;

  let body;
  if (isImg || isPdf) {
    body = (
      <img
        className={`fthumb__img${isPdf ? ' fthumb__img--pdf' : ''}`}
        src={storageThumbUrl(it.id)}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setErr(true)}
      />
    );
  } else if (isVid) {
    body = (
      <>
        {/* #t=0.001 nudges Safari to actually paint the first frame on metadata load */}
        <video className="fthumb__vid" src={`${storageDownloadUrl(it.id, true)}#t=0.001`}
               preload="metadata" muted playsInline tabIndex={-1} aria-hidden="true" />
        <span className="fthumb__play" aria-hidden="true">
          <svg viewBox="0 0 12 12" width="10" height="10"><path d="M3 1.8v8.4L10 6z" fill="currentColor" /></svg>
        </span>
      </>
    );
  } else if (isDoc) {
    // the file's REAL text, typeset tiny on a paper sheet (matches the white PDF renders)
    body = <div className="fthumb__doc" aria-hidden="true">{text.slice(0, 420)}</div>;
  } else {
    body = <FileGlyph kind={kind} ext={ext} size={glyphSize} />;
  }

  return (
    <div className={`fthumb${media ? ' fthumb--media' : ''} ${className}`.trim()} aria-hidden="true">
      {body}
    </div>
  );
}
