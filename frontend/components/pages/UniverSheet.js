'use client';

/*
  UniverSheet — the actual Univer spreadsheet instance. CLIENT-ONLY by construction: it boots a
  canvas renderer against a live DOM node, so SheetBlock loads it through next/dynamic with
  { ssr: false }. Nothing else in the app may import this module directly.

  It owns exactly two things: the Univer lifecycle (create once per sheet id, dispose on unmount)
  and the AUTOSAVE loop. Everything else — permissions, the block chrome, the fullscreen shell —
  belongs to SheetBlock.

  AUTOSAVE. Univer emits a CommandExecuted event for every command it runs, at three levels
  (COMMAND orchestrates, OPERATION changes view state like the selection, MUTATION changes the
  DOCUMENT). Only MUTATIONs are real edits, so scrolling and clicking around never mark the sheet
  dirty. A dirty flag then debounces into one `fWorkbook.save()` + POST.

  CONCURRENCY. The save carries the server's `rev` as an optimistic-concurrency token, the same
  contract `saveBlocks` uses. A stale token comes back as a CONFLICT and we STOP autosaving and
  surface it, rather than resolving it silently — the loser of a silent resolve is somebody's work.

  Two lifecycle traps this handles explicitly:
   • disableAutoFocus — without it Univer grabs focus on mount and steals the caret out of the page
     editor's contenteditable the instant a sheet appears on screen.
   • flush-on-unmount — the debounce window is ~1.2s, so navigating away right after typing would
     otherwise drop the last edit. `beforeunload` covers a tab close (keepalive fetch), and the
     unmount path flushes synchronously into the same call.
*/

import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { createUniver, LocaleType, mergeLocales, CommandType } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import UniverPresetSheetsCoreEnUS from '@univerjs/preset-sheets-core/locales/en-US';
import { saveSheet } from '@/lib/pagesApi';
import '@univerjs/preset-sheets-core/lib/index.css';

const SAVE_DEBOUNCE_MS = 1200;

export default function UniverSheet({
  sheetId,
  initialWorkbook,
  initialRev,
  editable = true,
  darkMode = false,
  onStatus,          // (status) => void — 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict'
  onReady,
}) {
  const hostRef = useRef(null);
  const apiRef = useRef(null);          // FUniver
  const univerRef = useRef(null);       // Univer (for dispose)
  const revRef = useRef(initialRev || 0);
  const dirtyRef = useRef(false);
  const timerRef = useRef(null);
  const savingRef = useRef(false);
  const haltedRef = useRef(false);      // a conflict/fatal error stops the loop for good
  // The initial snapshot is read ONCE at boot. Holding it in a ref keeps a parent re-render (which
  // hands us a new object identity for the same data) from tearing down a live spreadsheet.
  const bootRef = useRef({ workbook: initialWorkbook, rev: initialRev, editable });
  const [fatal, setFatal] = useState('');

  const status = useCallback((s) => { if (onStatus) onStatus(s); }, [onStatus]);

  // ── THE ZOOM FIX (root cause of the mis-clicks, the offset cell editor and the clipped canvas) ──
  // The app shell renders inside `.app { zoom: var(--zoom) }` (1.125 by default) and the page editor
  // adds its own `.doc { zoom: userZoom * fit }`. Univer is a CANVAS grid: it sizes its canvas from
  // the host's LAYOUT width but reads pointer positions — and positions its DOM cell-editor overlay —
  // from `getBoundingClientRect()`, which returns VISUAL px. Under zoom those two spaces differ by
  // exactly the zoom factor, so every canvas↔DOM conversion is scaled a second time:
  //   MEASURED: host layout 823px, painted 925.5px → scale 1.1245. Clicking column B selected C, and
  //   the cell editor floated ~one cell down-right of the selection, the error growing with distance.
  // Univer has no concept of an ancestor `zoom`, so the fix is to remove the discrepancy: give the
  // host `zoom: 1/scale` so its own subtree renders at an effective scale of 1.0 and layout px ==
  // visual px again. `zoom` compounds multiplicatively, so this exactly cancels ANY ancestor chain.
  // MEASURED after: layout 925 / visual 925.5 → scale 1.0005, and the box occupies the SAME visual
  // area as before (a counter-zoom with width:100% re-resolves the percentage in the scaled space —
  // do NOT also compensate the width, that overshoots to 1040px).
  const syncZoomFix = useCallback(() => {
    const host = hostRef.current;
    const box = host && host.parentElement;      // measure the PARENT: it is not counter-zoomed itself
    if (!box || !box.offsetWidth) return false;
    const scale = box.getBoundingClientRect().width / box.offsetWidth;
    if (!Number.isFinite(scale) || scale <= 0) return false;
    const next = 1 / scale;
    const cur = parseFloat(host.style.zoom || '1') || 1;
    if (Math.abs(cur - next) < 0.0005) return false;
    host.style.zoom = String(next);
    return true;                                  // changed → the caller re-measures Univer
  }, []);

  // ── the one save path (debounced, on unmount, and on tab close all funnel here) ──
  const flush = useCallback(async ({ keepalive = false } = {}) => {
    if (haltedRef.current || savingRef.current || !dirtyRef.current) return;
    const api = apiRef.current;
    if (!api) return;
    let snapshot = null;
    try {
      const wb = api.getActiveWorkbook();
      snapshot = wb ? wb.save() : null;
    } catch (e) {
      console.error('[sheet] snapshot failed', e);
      return;
    }
    if (!snapshot) return;
    dirtyRef.current = false;           // cleared BEFORE the await: an edit during the request
    savingRef.current = true;           // re-dirties it and schedules another pass.
    status('saving');
    try {
      const res = await saveSheet(sheetId, snapshot, { rev: revRef.current, keepalive });
      if (res && res.conflict) {
        haltedRef.current = true;
        status('conflict');
        return;
      }
      if (res && res.ok) {
        revRef.current = res.rev;
        status(dirtyRef.current ? 'dirty' : 'saved');
      } else {
        dirtyRef.current = true;        // put it back — this edit is NOT persisted
        status('error');
      }
    } catch (e) {
      dirtyRef.current = true;
      status('error');
      console.error('[sheet] save failed', e);
    } finally {
      savingRef.current = false;
      if (dirtyRef.current && !haltedRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => flush(), SAVE_DEBOUNCE_MS);
      }
    }
  }, [sheetId, status]);

  const markDirty = useCallback(() => {
    if (haltedRef.current || !bootRef.current.editable) return;
    dirtyRef.current = true;
    status('dirty');
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => flush(), SAVE_DEBOUNCE_MS);
  }, [flush, status]);

  // Apply the counter-zoom BEFORE Univer boots (a layout effect runs ahead of the boot effect below),
  // so its very first canvas measurement already happens in a 1:1 space, and keep it in sync after:
  // the shell density, the page's own ⌘+/− zoom and the side-panel auto-fit can all change it live.
  useLayoutEffect(() => {
    const host = hostRef.current;
    const box = host && host.parentElement;
    if (!box) return undefined;
    const apply = () => { if (syncZoomFix()) window.dispatchEvent(new Event('resize')); };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(box);
    // `.doc`'s zoom is an inline style and the shell's `--zoom` lives on <html>; neither changes the
    // observed box in a way ResizeObserver is guaranteed to report, so watch the attributes too.
    const mo = new MutationObserver(apply);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    const doc = box.closest('.doc');
    if (doc) mo.observe(doc, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', apply);
    return () => { ro.disconnect(); mo.disconnect(); window.removeEventListener('resize', apply); };
  }, [syncZoomFix]);

  // ── boot Univer (once per sheet id) ──
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    syncZoomFix();                       // belt-and-braces: never boot into a zoomed coordinate space
    let disposed = false;
    let evt = null;
    const boot = bootRef.current;
    try {
      const { univer, univerAPI } = createUniver({
        locale: LocaleType.EN_US,
        locales: { [LocaleType.EN_US]: mergeLocales(UniverPresetSheetsCoreEnUS) },
        darkMode: !!darkMode,
        presets: [UniverSheetsCorePreset({
          container: host,
          // Never steal the caret from the page editor when a sheet scrolls into view / mounts.
          disableAutoFocus: true,
          footer: true,
          formulaBar: true,
        })],
      });
      if (disposed) { try { univer.dispose(); } catch { /* ignore */ } return undefined; }
      univerRef.current = univer;
      apiRef.current = univerAPI;

      const wb = univerAPI.createWorkbook(
        boot.workbook && Object.keys(boot.workbook).length ? boot.workbook : {},
      );
      if (!boot.editable && wb && wb.setEditable) { try { wb.setEditable(false); } catch { /* ignore */ } }

      // Only DOCUMENT mutations count as edits — an OPERATION (selection move, scroll) must not
      // mark the sheet dirty or every glance at a sheet would write to the database.
      evt = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (cmd) => {
        if (cmd && cmd.type === CommandType.MUTATION) markDirty();
      });
      if (onReady) onReady(univerAPI);
    } catch (e) {
      console.error('[sheet] Univer failed to start', e);
      setFatal(String((e && e.message) || e));
    }
    return () => {
      disposed = true;
      clearTimeout(timerRef.current);
      // Flush the debounce window before tearing down, or the last ~1.2s of typing is lost. The
      // request outlives this component on purpose.
      if (dirtyRef.current && !haltedRef.current) { try { flush(); } catch { /* ignore */ } }
      try { if (evt) evt.dispose(); } catch { /* ignore */ }
      try { if (apiRef.current) apiRef.current.dispose(); } catch { /* ignore */ }
      apiRef.current = null;
      univerRef.current = null;
    };
    // sheetId only: darkMode/editable are applied by the effects below WITHOUT a costly re-create.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetId]);

  // theme follows the app's <html data-theme> without rebuilding the instance
  useEffect(() => {
    const api = apiRef.current;
    if (api && api.toggleDarkMode) { try { api.toggleDarkMode(!!darkMode); } catch { /* ignore */ } }
  }, [darkMode]);

  // permission can change under a live sheet (the page owner flips it to view-only / locks it)
  useEffect(() => {
    bootRef.current.editable = editable;
    const api = apiRef.current;
    try {
      const wb = api && api.getActiveWorkbook();
      if (wb && wb.setEditable) wb.setEditable(!!editable);
    } catch { /* ignore */ }
  }, [editable]);

  // a tab close skips React unmount entirely — keepalive is the only thing that survives it
  useEffect(() => {
    const onLeave = () => { if (dirtyRef.current) flush({ keepalive: true }); };
    window.addEventListener('beforeunload', onLeave);
    document.addEventListener('visibilitychange', () => { if (document.hidden) onLeave(); });
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [flush]);

  if (fatal) {
    return <div className="pg-sheet-fail">This spreadsheet could not start. {fatal}</div>;
  }
  return <div className="pg-sheet-canvas" ref={hostRef} />;
}
