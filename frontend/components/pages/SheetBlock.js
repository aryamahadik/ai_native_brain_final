'use client';

/*
  SheetBlock — the Pages `spreadsheet` block: a full Univer workbook living inside a page.

  The block itself stores ONLY `{sheet_id, title, height}`. The workbook lives in its own doc type
  (pages/sheets.py) because the block array is snapshotted into page_revisions, mirrored into the
  Yjs collab room, and shipped whole on every page open — a multi-MB workbook riding in there would
  be paid for on all three.

  This file is the SHELL: header (title · save state · fullscreen · height), the lifecycle states
  (creating / loading / unavailable / view-only), and lazy-loading the engine. The engine itself is
  ~10 MB of vendor code, so it is behind next/dynamic with `ssr: false` — required, not just an
  optimisation: Univer boots a canvas renderer against a live DOM node and cannot render on the
  server. It is also only fetched when a page actually contains a sheet, so the Pages bundle is
  unchanged for everyone else.

  FULLSCREEN keeps the SAME DOM node and only changes its CSS box. Re-parenting a mounted Univer
  container would tear the renderer down and lose in-flight edits.
*/

import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { Icon } from '@/components/atmos-ui';
import { createSheet, getSheet, renameSheet } from '@/lib/pagesApi';

// ssr:false — Univer needs the DOM. This is a client component, which is where next/dynamic allows it.
const UniverSheet = dynamic(() => import('./UniverSheet'), {
  ssr: false,
  loading: () => <div className="pg-sheet-load"><span className="pg-sheet-spin" />Loading the spreadsheet engine…</div>,
});

const DEFAULT_H = 460;
const MIN_H = 220;
const MAX_H = 1600;

const STATUS_TEXT = {
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'Saved',
  error: "Couldn't save — retrying",
  conflict: 'Changed elsewhere — reload the page',
};

export default function SheetBlock({ block, pid, onChange, locked = false }) {
  const [sheet, setSheet] = useState(null);       // {id,title,workbook,rev,can_edit}
  const [state, setState] = useState('init');     // init | creating | loading | ready | missing | error
  const [err, setErr] = useState('');
  const [status, setStatus] = useState('idle');
  const [full, setFull] = useState(false);
  const [dark, setDark] = useState(false);
  const [titleDraft, setTitleDraft] = useState(null);
  const wrapRef = useRef(null);
  const creatingRef = useRef(false);              // React 18 StrictMode double-invokes effects — this
                                                  // is what stops a block from minting TWO workbooks.

  const sheetId = block.sheet_id || '';
  const height = Math.max(MIN_H, Math.min(MAX_H, Number(block.height) || DEFAULT_H));

  // mirror the app theme (<html data-theme>) — the same signal AtmosProvider reads
  useEffect(() => {
    const read = () => setDark(document.documentElement.getAttribute('data-theme') === 'dark');
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);

  // ── resolve the block's sheet: create one on first render, else load it ──
  useEffect(() => {
    let alive = true;
    if (sheetId) {
      setState('loading');
      getSheet(sheetId)
        .then((s) => {
          if (!alive) return;
          if (!s) { setState('missing'); return; }
          setSheet(s);
          setState('ready');
        })
        .catch((e) => { if (alive) { setErr(String(e.message || e)); setState('error'); } });
      return () => { alive = false; };
    }
    // No sheet yet — this block was just inserted. Mint one and write the reference onto the block.
    if (locked || !pid || creatingRef.current) return () => { alive = false; };
    creatingRef.current = true;
    setState('creating');
    createSheet(pid, { title: block.title || '' })
      .then((s) => {
        // Write the reference UNCONDITIONALLY, even if this effect run was already torn down. React 18
        // StrictMode mounts → unmounts → remounts every effect in dev: the first run's `alive` is false
        // by the time this resolves, while the SECOND run is (correctly) blocked by `creatingRef` from
        // minting a duplicate workbook. Returning early here therefore created the sheet and then threw
        // its id away — the block saved with `sheet_id: ''` and the workbook was orphaned on the spot.
        // onChange on an unmounted block is harmless: the id simply matches nothing in the array.
        onChange(block.id, { sheet_id: s.id });
        if (!alive) return;
        setSheet(s);
        setState('ready');
      })
      .catch((e) => {
        if (!alive) return;
        creatingRef.current = false;              // let a retry through
        setErr(String(e.message || e));
        setState('error');
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetId, pid, locked]);

  // Escape leaves fullscreen; while it is on, the page behind must not scroll.
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setFull(false); } };
    document.addEventListener('keydown', onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey, true); document.body.style.overflow = prev; };
  }, [full]);

  // ── FULLSCREEN = fill the PAGES SECTION, never the whole app ──────────────────────────────────
  // Two problems with a plain `position:fixed; inset:0` here, and they compound:
  //  (1) it covers the master panel, which is not what "full screen" should mean inside a section;
  //  (2) `fixed` inside `.app { zoom: 1.125 }` resolves its coordinates in the ZOOMED space, so
  //      `inset:0` paints a box 1.125x the viewport — it spilled past every edge.
  // So the insets are computed from the section's real viewport rect and divided by the ancestor
  // zoom, which converts visual px back into the space `fixed` is actually interpreted in. Measured
  // self-referentially (visual/layout), so it is exact at any zoom and an identity at zoom 1.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    if (!full) {                       // leaving fullscreen: hand the box back to the CSS
      el.style.left = el.style.top = el.style.width = el.style.height = '';
      return undefined;
    }
    const place = () => {
      // the OUTERMOST `main.main` ancestor is the section shell — everything right of the master
      // panel. (The inner one excludes the Pages rail, which we deliberately allow covering.)
      let section = null;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (p.tagName === 'MAIN' && p.classList.contains('main')) section = p;
      }
      const host = el.parentElement;
      const z = host && host.offsetWidth ? (host.getBoundingClientRect().width / host.offsetWidth) : 1;
      const r = section ? section.getBoundingClientRect()
        : { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
      el.style.left = `${r.x / z}px`;
      el.style.top = `${r.y / z}px`;
      el.style.width = `${r.width / z}px`;
      el.style.height = `${r.height / z}px`;
    };
    place();
    window.addEventListener('resize', place);
    const ro = new ResizeObserver(place);
    // observe the section so a sidebar collapse / panel toggle re-places it
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.tagName === 'MAIN' && p.classList.contains('main')) { ro.observe(p); break; }
    }
    return () => { window.removeEventListener('resize', place); ro.disconnect(); };
  }, [full]);

  // Univer sizes to its container; a box change needs a resize tick to repaint at the new size.
  useEffect(() => {
    const t = setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
    return () => clearTimeout(t);
  }, [full, height]);

  // ── drag the bottom edge to resize (persisted on the block, like a column width) ──
  const onResize = useCallback((e) => {
    if (locked) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const move = (ev) => {
      const h = Math.max(MIN_H, Math.min(MAX_H, startH + (ev.clientY - startY)));
      if (wrapRef.current) wrapRef.current.style.setProperty('--pg-sheet-h', `${h}px`);
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const h = Math.max(MIN_H, Math.min(MAX_H, startH + (ev.clientY - startY)));
      onChange(block.id, { height: Math.round(h) });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [height, locked, onChange, block.id]);

  const commitTitle = useCallback(() => {
    const t = (titleDraft || '').trim();
    setTitleDraft(null);
    if (t === (block.title || '')) return;
    onChange(block.id, { title: t });
    if (sheet && sheet.id) renameSheet(sheet.id, t).catch(() => { /* the block title is the one users see */ });
  }, [titleDraft, block.title, block.id, onChange, sheet]);

  const canEdit = !locked && (sheet ? sheet.can_edit !== false : true);
  const label = block.title || sheet?.title || 'Spreadsheet';

  let body;
  if (state === 'creating') body = <div className="pg-sheet-load"><span className="pg-sheet-spin" />Creating the spreadsheet…</div>;
  else if (state === 'loading' || state === 'init') body = <div className="pg-sheet-load"><span className="pg-sheet-spin" />Loading…</div>;
  else if (state === 'missing') body = <div className="pg-sheet-fail">This spreadsheet is no longer available. It may have been deleted with the page it was created on.</div>;
  else if (state === 'error') body = <div className="pg-sheet-fail">{err || 'Could not open this spreadsheet.'}</div>;
  else if (sheet) {
    body = (
      <UniverSheet
        sheetId={sheet.id}
        initialWorkbook={sheet.workbook}
        initialRev={sheet.rev}
        editable={canEdit}
        darkMode={dark}
        onStatus={setStatus}
      />
    );
  }

  return (
    <div
      ref={wrapRef}
      className={`pg-sheet${full ? ' pg-sheet--full' : ''}`}
      style={{ '--pg-sheet-h': `${height}px` }}
      // NOTE: no stopPropagation here on purpose. The page's ⌘Z / ⌘+ bindings are CAPTURE-phase on
      // window/document, so a bubble-phase stop would not reach them anyway — and a capture-phase
      // one would break Univer's own shortcuts. `inEmbeddedSheet()` in PageEditor guards them
      // instead, at the handler that would otherwise hijack the key.
    >
      <div className="pg-sheet-bar">
        <span className="pg-sheet-ico" aria-hidden="true"><Icon name="grid" size={14} /></span>
        {titleDraft !== null ? (
          <input
            className="pg-sheet-title-in"
            value={titleDraft}
            autoFocus
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { e.preventDefault(); setTitleDraft(null); } }}
          />
        ) : (
          <button type="button" className="pg-sheet-title" disabled={!canEdit}
            onClick={() => canEdit && setTitleDraft(block.title || sheet?.title || '')}
            title={canEdit ? 'Rename' : undefined}>{label}</button>
        )}
        <span className="grow" />
        {!canEdit && state === 'ready' ? <span className="pg-sheet-tag">View only</span> : null}
        {status !== 'idle' && STATUS_TEXT[status] ? (
          <span className={`pg-sheet-state pg-sheet-state--${status}`}>{STATUS_TEXT[status]}</span>
        ) : null}
        <button type="button" className="pg-sheet-btn" onClick={() => setFull((f) => !f)}
          title={full ? 'Exit full screen (Esc)' : 'Full screen'}>
          <Icon name={full ? 'shrink' : 'expand'} size={14} />
        </button>
      </div>
      <div className="pg-sheet-body">{body}</div>
      {!full ? <div className="pg-sheet-grip" onPointerDown={onResize} title="Drag to resize" /> : null}
    </div>
  );
}
