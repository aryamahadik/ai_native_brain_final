'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { storageDownloadUrl, storageOfficePdfUrl, officePreviewReady } from '@/lib/storageApi';
import { isTextFamily, isOffice } from '@/components/common/fileRecord';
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
  // ONE text table, shared with FileThumb (components/common/fileRecord). The local 14-extension
  // list here was the narrowest of six copies, so .sh/.sql/.rb/.go/.toml/.jsonl/.ts/.tsx landed in
  // 'fallback' ("can't preview in the browser") even though the server serves them as text/plain.
  if (isTextFamily(ext, mime) || k === 'code') return 'text';
  // Office formats the backend converts to a real PDF (LibreOffice, /preview endpoint) — the
  // Google-Drive-style path: docx/xlsx/pptx render as a paginated document, not a text dump.
  if (isOffice(ext)) return 'office';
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

/* ─────────────────────────────────────────────────────────────────────────────
   IMAGE PREVIEW — the ORIGINAL bytes, at full colour, with real zoom + pan.

   `src` is /download?inline=1 — the stored file served untouched (no thumbnail,
   no downscale, no re-encode, embedded ICC preserved). The THUMBNAIL endpoint
   (an sRGB downscale) is deliberately never used here: it is a grid affordance,
   and rendering it in the full-screen viewer is what makes a photo read as dull
   and soft. Nothing in this subtree applies a colour-altering effect — no
   filter / opacity / blend / tint — and `image-rendering` stays `auto` so Chrome
   uses its high-quality resampler (`-webkit-optimize-contrast` is a NEAREST-ish
   hint that makes a downscaled photo look worse, not sharper).

   Two view modes, and the distinction is the actual quality fix:
     • FIT (default) — `max-width/height:100%`, ratio preserved, NEVER upscaled
       past 1:1. The stage does not scroll, so no scroll layer is promoted.
     • ZOOM — the <img> is given an explicit PIXEL width (`natural × scale`);
       the stage becomes the scroll container and drags to pan. Sizing in pixels
       (rather than a CSS `transform`) keeps the decode → resample path native
       and avoids promoting the image into a composited layer.
   A large photo shrunk to fit is, by definition, not full quality — so "100%"
   is one click (or a double-click) away, which is what "full-quality" means to
   someone inspecting an upload.
   ──────────────────────────────────────────────────────────────────────────── */
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;
const clampZoom = (z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

function ImagePreview({ src, name }) {
  const stageRef = useRef(null);
  const [nat, setNat] = useState(null);      // natural pixel size once decoded
  const [scale, setScale] = useState(null);  // null = FIT; a number = absolute scale (1 === 100%)
  const [fit, setFit] = useState(1);         // the scale FIT currently resolves to (for the % readout)
  const drag = useRef(null);

  // The scale a fit-to-stage render is actually showing, so the readout tells the truth about
  // whether the user is looking at real pixels. Recomputed on load and on resize.
  const measureFit = useCallback(() => {
    const st = stageRef.current;
    if (!st || !nat || !nat.w || !nat.h) return;
    const cs = getComputedStyle(st);
    const w = st.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = st.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (w > 0 && h > 0) setFit(Math.min(1, w / nat.w, h / nat.h));
  }, [nat]);

  useEffect(() => { measureFit(); }, [measureFit]);
  useEffect(() => {
    const st = stageRef.current;
    if (!st || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measureFit);
    ro.observe(st);
    return () => ro.disconnect();
  }, [measureFit]);

  // reset when the file changes
  useEffect(() => { setNat(null); setScale(null); }, [src]);

  // the scale actually on screen right now; mirrored into a ref so the native wheel listener can read
  // it without being torn down and re-bound on every zoom step.
  const shown = scale == null ? fit : scale;
  const shownRef = useRef(shown);
  shownRef.current = shown;

  // Zoom about the CENTRE of what's on screen, so the detail being inspected stays put. Anchored on
  // the FRACTION of the scrollable content at the viewport centre rather than on pixel maths, so it
  // needs to know nothing about the stage's padding or flex centring — and it works identically when
  // coming from FIT (content == viewport → fraction 0.5 → stays centred).
  const zoomTo = useCallback((next) => {
    const st = stageRef.current;
    const z = clampZoom(next);
    if (!st) { setScale(z); return; }
    const fx = (st.scrollLeft + st.clientWidth / 2) / Math.max(1, st.scrollWidth);
    const fy = (st.scrollTop + st.clientHeight / 2) / Math.max(1, st.scrollHeight);
    setScale(z);
    requestAnimationFrame(() => {
      const el = stageRef.current;
      if (!el) return;
      el.scrollLeft = fx * el.scrollWidth - el.clientWidth / 2;
      el.scrollTop = fy * el.scrollHeight - el.clientHeight / 2;
    });
  }, []);

  const zoomed = scale != null;
  // one gesture flips between "the whole thing" and "real pixels" — the two states people want
  const toggleActual = () => (zoomed ? setScale(null) : zoomTo(1));

  // grab-to-pan via native scroll (no transform → no compositing layer, no resample)
  const onPointerDown = (e) => {
    if (!zoomed || e.button !== 0) return;
    const st = stageRef.current;
    if (!st || (st.scrollWidth <= st.clientWidth && st.scrollHeight <= st.clientHeight)) return;
    drag.current = { x: e.clientX, y: e.clientY, l: st.scrollLeft, t: st.scrollTop };
    st.setPointerCapture(e.pointerId);
    st.classList.add('is-panning');
  };
  const onPointerMove = (e) => {
    const d = drag.current; const st = stageRef.current;
    if (!d || !st) return;
    st.scrollLeft = d.l - (e.clientX - d.x);
    st.scrollTop = d.t - (e.clientY - d.y);
  };
  const endPan = (e) => {
    const st = stageRef.current;
    if (!drag.current || !st) return;
    drag.current = null;
    try { st.releasePointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    st.classList.remove('is-panning');
  };

  // ⌘/ctrl + wheel zooms (the platform gesture — a trackpad pinch arrives as exactly this); a plain
  // wheel still scrolls a zoomed image. Bound NATIVELY with `passive:false`: React registers wheel
  // listeners as passive, so `preventDefault()` from an onWheel prop is ignored and the browser would
  // page-zoom the whole app instead.
  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      zoomTo(shownRef.current * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
    };
    st.addEventListener('wheel', onWheel, { passive: false });
    return () => st.removeEventListener('wheel', onWheel);
  }, [zoomTo]);

  const pct = Math.round(shown * 100);
  return (
    <>
      <div
        ref={stageRef}
        className={`stg-fv__stage${zoomed ? ' stg-fv__stage--zoom' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onDoubleClick={toggleActual}
      >
        <img
          src={src}
          alt={name}
          className={`stg-fv__img${zoomed ? ' stg-fv__img--zoom' : ''}`}
          draggable="false"
          decoding="async"
          onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          style={zoomed && nat ? { width: Math.round(nat.w * scale), height: Math.round(nat.h * scale) } : undefined}
        />
      </div>
      {/* only once the bytes have decoded — before that the natural size (and therefore the honest
          zoom percentage) isn't known, and a "100%" that isn't true is worse than no readout. */}
      {nat ? (
      <div className="stg-fv__zoombar" role="toolbar" aria-label="Image zoom">
        <span className="stg-fv__dims mono">{nat.w} × {nat.h}</span>
        <IconButton variant="ghost" size="sm" icon="minus" aria-label="Zoom out"
          disabled={shown <= ZOOM_MIN} onClick={() => zoomTo(shown / 1.25)} />
        <button type="button" className="stg-fv__pct mono" onClick={() => setScale(null)}
          title="Fit to window">{pct}%</button>
        <IconButton variant="ghost" size="sm" icon="plus" aria-label="Zoom in"
          disabled={shown >= ZOOM_MAX} onClick={() => zoomTo(shown * 1.25)} />
        <span className="stg-fv__zoomsep" aria-hidden="true" />
        <IconButton variant="ghost" size="sm" icon={zoomed ? 'fit' : 'expand'}
          aria-label={zoomed ? 'Fit to window' : 'Actual size (100%)'}
          title={zoomed ? 'Fit to window' : 'Actual size (100%)'} onClick={toggleActual} />
      </div>
      ) : null}
    </>
  );
}

export default function FileViewer({ item, onClose, onOpenInStorage, backLabel = 'Back' }) {
  const { host } = useAtmos();
  const [text, setText] = useState(null);
  const [textErr, setTextErr] = useState(false);
  // office → converted-PDF preview readiness: 'probing' | 'ready' | 'unavailable'.
  // The probe triggers the (disk-cached) LibreOffice conversion server-side, so the iframe that
  // follows loads instantly; `ready:false` (soffice missing / conversion failed) degrades to the
  // text-preview fallback instead of an ugly framed error page.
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
    // A dedicated JSON status route, NOT a HEAD on /preview. The old probe assumed "Starlette
    // serves HEAD on GET routes" — true for starlette.routing.Route, FALSE for FastAPI's APIRoute,
    // which registers only the methods it was given. So the probe got a router 405, `r.ok` was
    // false, and EVERY docx/xlsx/pptx reported "a rendered preview isn't available" even when the
    // conversion worked perfectly. The status route runs the same disk-cached conversion (so the
    // iframe's GET below is a cache hit) and answers in a few bytes.
    officePreviewReady(item.id)
      .then((ready) => { if (alive) setOffice(ready ? 'ready' : 'unavailable'); })
      .catch(() => { if (alive) setOffice('unavailable'); });
    return () => { alive = false; };
    /* eslint-disable-next-line */
  }, [item.id, kind]);

  let body;
  let bodyMod = '';
  if (kind === 'image') {
    // `inlineUrl` = /download?inline=1 → the ORIGINAL stored bytes, untouched. See ImagePreview.
    bodyMod = ' stg-fv__body--img';
    body = <ImagePreview src={inlineUrl} name={item.name} />;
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
