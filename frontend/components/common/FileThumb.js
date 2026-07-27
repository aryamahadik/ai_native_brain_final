'use client';
/* ─────────────────────────────────────────────────────────────────────────────
   FileThumb — the UNIVERSAL real-content file thumbnail.

   Shows the file's ACTUAL content instead of a type placeholder, for any file
   record ({id, name, ext, mime, file_kind, has_content, preview}):
     • image → backend-rendered sRGB raster (/thumbnail — PIL: EXIF-rotated,
       CMYK→RGB converted, LANCZOS downscale; fixes washed-out/colorless photos)
     • pdf/office → backend-rendered first page (PyMuPDF / LibreOffice→PDF)
     • video → the first frame via <video preload="metadata"> + a play badge
     • text-family (txt/md/csv/json/code…) → a mini paper sheet: the file's own
       extracted text when the record carries it (`preview` — free, no request),
       otherwise the backend typesets the real bytes (/thumbnail text sheet)
     • everything else (archive/audio/no bytes at all) → the FileGlyph type mark
   A failed thumbnail request degrades to the glyph — never a broken image.

   SECTION-AGNOSTIC: a surface whose files are NOT storage items passes its own
   `thumbUrl`/`mediaUrl` resolvers (live chat serves /api/livechat/files/{id}/
   thumbnail) and normalizes its record with `toFileItem` (./fileRecord).
   ──────────────────────────────────────────────────────────────────────────── */
import { useEffect, useState } from 'react';
import { storageDownloadUrl, storageThumbUrl } from '@/lib/storageApi';
import { isTextFamily, isOffice, isImageFamily } from './fileRecord';
import './filethumb.css';

// file_kind → tint (shared with the glyph's dog-eared sheet)
const KIND_TINT = {
  pdf: '#e8593f', doc: '#3b6fd6', sheet: '#1d9d63', slides: '#e0813a', image: '#9d7fd6',
  video: '#cf3b6e', audio: '#23b0a0', archive: '#9aa0a8', code: '#5b9bd5', file: '#8a8680',
};
export const kindTint = (k) => KIND_TINT[k] || KIND_TINT.file;

// Premium file-type mark — light-tinted sheet, folded corner, solid extension band.
// The LAST-RESORT fallback for files whose content genuinely can't render (archive/audio,
// or no bytes and no extracted text anywhere).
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

// the paper sheet has to read as a DOCUMENT at 14px and as real prose at 160px — one font size
// can't do both, so the box picks a tier (see filethumb.css) instead of an inline font hack.
const sizeTier = (px) => (!px ? '' : px < 26 ? ' fthumb--xs' : px < 46 ? ' fthumb--sm' : '');

/* THE ORIGINAL IMAGE, NOT OUR RASTER, ONCE THE BOX IS BIG ENOUGH (2026-07-26).
   `/thumbnail` is a raster WE encode: capped long edge, re-compressed, and — for a wide-gamut
   source — converted into sRGB. That conversion CLIPS: measured on a real Display-P3 profile,
   (230,20,60) lands on (251,0,51), i.e. channels pinned at the gamut rail, which is the "dull,
   colour stripped" image being reported. It is not fixable by choosing a better rendering intent:
   P3 and AdobeRGB are matrix-shaper profiles with no perceptual table, so littlecms falls back to
   colorimetric clipping whatever intent is asked for.

   The fix is to stop re-encoding at all where it matters. For an IMAGE in a reasonably large box
   we now point at the ORIGINAL bytes (`/download?inline=1`, served untouched with its embedded
   profile) and let the BROWSER colour-manage and downscale it — no clipping, no re-compression,
   full resolution. Small boxes (grid tiles, list rows, chips) keep the cheap cached raster, where
   the difference is invisible and a multi-MB original per row would not be.

   `_ORIGINAL_MIN_PX` is the crossover. Anything at or above it is a surface the user reads AS the
   image (the Storage inspector hero, a page file block, an attachment card). */
const _ORIGINAL_MIN_PX = 120;

const defaultThumbUrl = (it) => (it.id ? storageThumbUrl(it.id) : '');
const defaultMediaUrl = (it) => (it.id ? storageDownloadUrl(it.id, true) : '');

export default function FileThumb({
  it, className = '', glyphSize = 44, size = 0, radius,
  thumbUrl = defaultThumbUrl, mediaUrl = defaultMediaUrl, style,
  /** force the original (true) or the raster (false); default = decide from `size` */
  original,
}) {
  const [err, setErr] = useState(false);
  const mime = (it.mime || '').toLowerCase();
  const kind = it.file_kind || 'file';
  const ext = (it.ext || '').toLowerCase();
  const tUrl = thumbUrl(it) || '';
  // a host can swap the RECORD without remounting (the page block's "Change" button) — a stale
  // failure from the previous file would otherwise glyph the new one forever
  useEffect(() => { setErr(false); }, [tUrl]);

  // `has_content` means "the registry row carries the bytes". It is NOT the same as "the backend
  // can render a thumbnail": a row registered with only a `content_ref` (a report, say) has no
  // bytes yet is fully reproducible server-side. Gating on it meant those files could never even
  // ATTEMPT a thumbnail. Try the request instead — `onError` already degrades to the glyph, which
  // is exactly the outcome the old gate was hard-coding.
  const canRaster = it.has_content || !!it.content_ref;
  // svg never renders as itself (SEC-019 — the backend refuses it too); it falls to the text sheet.
  const isImg = !err && canRaster && !!tUrl && (isImageFamily(ext, mime) || kind === 'image')
    && ext !== 'svg' && mime !== 'image/svg+xml';
  const isPdf = !err && canRaster && !!tUrl
    && (kind === 'pdf' || ext === 'pdf' || mime.includes('pdf') || isOffice(ext));
  const isVid = !err && it.has_content && !!mediaUrl(it) && (kind === 'video' || mime.startsWith('video/'));
  const text = (it.preview || '').trim();
  // an extracted preview is free (no request) and always wins; a record that holds BYTES but no
  // extracted text (a live-chat attachment) gets the backend's typeset sheet instead.
  const isDoc = !isImg && !isPdf && !isVid && text.length > 0;
  const isRasterDoc = !err && !isImg && !isPdf && !isVid && !isDoc
    && it.has_content && !!tUrl && isTextFamily(ext, mime);
  const media = isImg || isPdf || isVid || isDoc || isRasterDoc;

  // An IMAGE in a big box shows the ORIGINAL (full colour + full resolution); everything else,
  // and every small box, keeps the cached raster. `onError` still degrades to the glyph, and a
  // record with no bytes of its own (a report, resolved server-side) can only use the raster.
  const wantOriginal = isImg && it.has_content
    && (original === undefined ? (size || glyphSize) >= _ORIGINAL_MIN_PX : !!original);
  const imgSrc = wantOriginal ? (mediaUrl(it) || tUrl) : tUrl;

  let body;
  if (isImg || isPdf || isRasterDoc) {
    body = (
      <img
        className={`fthumb__img${isImg ? '' : ' fthumb__img--pdf'}`}
        src={imgSrc}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setErr(true)}
      />
    );
  } else if (isVid) {
    body = (
      <>
        {/* #t=0.001 nudges Safari to actually paint the first frame on metadata load; a route
            that only serves the file as a download (live chat) can refuse to decode it, so the
            error surfaces as the glyph rather than an empty black box */}
        <video className="fthumb__vid" src={`${mediaUrl(it)}#t=0.001`}
               preload="metadata" muted playsInline tabIndex={-1} aria-hidden="true"
               onError={() => setErr(true)} />
        <span className="fthumb__play" aria-hidden="true">
          <svg viewBox="0 0 12 12" width="10" height="10"><path d="M3 1.8v8.4L10 6z" fill="currentColor" /></svg>
        </span>
      </>
    );
  } else if (isDoc) {
    // the file's REAL text, typeset tiny on a paper sheet (matches the white PDF renders)
    body = <div className="fthumb__doc" aria-hidden="true">{text.slice(0, 420)}</div>;
  } else {
    body = <FileGlyph kind={kind} ext={ext} size={size ? Math.round(size * 0.92) : glyphSize} />;
  }

  // `size` gives the box a definite square in a flex row (a list cell, a chip); without it the
  // wrapper fills whatever box the host already reserved (a grid tile, the inspector hero).
  const box = size
    ? { width: size, height: size, borderRadius: radius == null ? Math.max(4, Math.round(size * 0.2)) : radius, ...style }
    : (radius == null ? style : { borderRadius: radius, ...style });

  return (
    // the tier falls back to `glyphSize` when no explicit `size` is given: the three Storage call
    // sites size their box that way, so the sheet was rendering at the 160px font inside a 24px
    // list cell — unreadable mush. glyphSize tracks the box closely enough to pick the right tier.
    <div className={`fthumb${media ? ' fthumb--media' : ''}${size ? ' fthumb--fixed' : ''}${sizeTier(size || glyphSize)} ${className}`.trim()}
         style={box} aria-hidden="true">
      {body}
    </div>
  );
}
