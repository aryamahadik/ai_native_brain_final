'use client';

/* PageHistory — a slide-in right panel: Notion/Word-style version history for a page. A revision LIST
   (author · relative time · size) on the left + a read-only PREVIEW of the selected version on the
   right, with a Restore button. Restoring re-saves the old blocks as a NEW current rev (itself
   undoable), then tells the editor to reload. Structurally mirrors PageComments.js. */
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { listPageHistory, getPageRevision, restorePageRevision } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import UserAvatar from '@/components/UserAvatar';
import { IconButton, Button, Icon } from '@/components/atmos-ui';
import ReadonlyBlocks from './ReadonlyBlocks';

function rel(ts) {
  if (!ts) return '';
  const d = new Date(String(ts).replace(' ', 'T')); const s = (Date.now() - d.getTime()) / 1000;
  if (Number.isNaN(s)) return '';
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`; if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function kb(n) { return n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n || 0} B`; }

export default function PageHistory({ pid, currentBlocks, onClose, onRestore }) {
  const [revs, setRevs] = useState(null);
  const [sel, setSel] = useState(null);          // selected revision id
  const [preview, setPreview] = useState(null);  // { blocks, … }
  const [busy, setBusy] = useState(false);

  // LIVE history: poll every ~4s while the panel is open so new versions from collab materializes appear
  // without a page switch. The selected revision stays STABLE across refreshes — we only auto-select the
  // newest on the FIRST load (or if the current selection vanished), never yank the user off what they're
  // previewing (a revision row keeps its id when newer ones are added).
  useEffect(() => {
    let live = true;
    const load = () => listPageHistory(pid).then((r) => {
      if (!live) return;
      const rows = Array.isArray(r) ? r : [];
      setRevs(rows);
      setSel((cur) => (cur && rows.some((x) => x.id === cur)) ? cur : (rows[0] ? rows[0].id : null));
    }).catch(() => { if (live) setRevs((cur) => (cur === null ? [] : cur)); });
    load();
    const iv = setInterval(load, 4000);
    return () => { live = false; clearInterval(iv); };
  }, [pid]);

  // Esc closes the panel (a third way out, alongside the header ✕ and the scrim).
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose && onClose(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!sel) { setPreview(null); return undefined; }
    let live = true;
    getPageRevision(pid, sel).then((p) => live && setPreview(p)).catch(() => live && setPreview(null));
    return () => { live = false; };
  }, [pid, sel]);

  const restore = async () => {
    if (!sel || busy) return;
    setBusy(true);
    try { const res = await restorePageRevision(pid, sel); onRestore && onRestore(res); }
    catch (e) { toast(e.message || 'Could not restore this version', { type: 'error' }); }
    setBusy(false);
  };

  // block-level DIFF vs the live doc: mark blocks whose id is gone (removed) or whose text differs (changed)
  const curById = new Map((currentBlocks || []).map((b) => [b.id, b]));
  const diffStatus = (b) => {
    const c = curById.get(b.id);
    if (!c) return 'removed';
    if ((c.text || '') !== (b.text || '')) return 'changed';
    return 'same';
  };

  // Portal to <body> so the panel escapes the editor's zoomed `.app` ancestor (app.css `.app{zoom:…}`) —
  // otherwise a `position:fixed` element is laid out in the ZOOMED coordinate space and its right edge
  // (where the close button sits) is pushed off-screen (same fix as Floating.js).
  return createPortal(
    <div className="atmos-ui">
      {/* click-outside scrim — closes the panel */}
      <div aria-hidden="true" onClick={onClose}
        style={{ position: 'fixed', inset: 0, zIndex: 59, background: 'rgba(0,0,0,.28)' }} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Version history"
        className="card"
        style={{
          position: 'fixed', top: 0, right: 0, bottom: 0, width: 480, maxWidth: '96vw', zIndex: 60,
          display: 'flex', flexDirection: 'column', borderRadius: 0, borderTop: 0, borderRight: 0, borderBottom: 0,
          background: 'var(--canvas)', boxShadow: '-8px 0 24px rgba(0,0,0,.18)',
        }}
      >
      <div className="row gap2 between" style={{ padding: '14px 16px', borderBottom: '1px solid var(--hairline)', flex: 'none' }}>
        <span className="strong">Version history</span>
        <IconButton size="sm" variant="ghost" onClick={onClose} aria-label="Close version history" title="Close (Esc)"><Icon name="x" size={16} /></IconButton>
      </div>

      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {/* revision list */}
        <div className="col" style={{ width: 190, flex: 'none', overflowY: 'auto', borderRight: '1px solid var(--hairline)' }}>
          {revs === null ? (
            <div className="faint" style={{ padding: 14, fontSize: 'var(--t-sm)' }}>Loading…</div>
          ) : revs.length === 0 ? (
            <div className="faint" style={{ padding: 14, fontSize: 'var(--t-sm)' }}>No history yet. Edits create versions.</div>
          ) : (
            revs.map((r, i) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setSel(r.id)}
                className={`pg-vh-row${sel === r.id ? ' pg-vh-row--sel' : ''}`}
              >
                <div className="row gap2" style={{ alignItems: 'center' }}>
                  <UserAvatar user={{ id: r.author?.id, name: r.author?.name, email: r.author?.email, avatar: r.author?.avatar }} size={20} />
                  <span className="strong grow" style={{ fontSize: 'var(--t-xs)' }}>{r.author?.name || 'Someone'}</span>
                  {i === 0 ? <span className="pg-vh-cur mono">current</span> : null}
                </div>
                <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{rel(r.updated_at)} · {kb(r.size_bytes)}</span>
              </button>
            ))
          )}
        </div>

        {/* read-only preview + diff */}
        <div className="col" style={{ flex: 1, minWidth: 0, overflowY: 'auto', padding: '14px 16px' }}>
          {preview ? (
            <ReadonlyBlocks blocks={preview.blocks} diffStatus={diffStatus} />
          ) : (
            <div className="faint" style={{ fontSize: 'var(--t-sm)' }}>Select a version to preview.</div>
          )}
        </div>
      </div>

      <div className="row gap2 between" style={{ padding: '12px 16px', borderTop: '1px solid var(--hairline)', flex: 'none' }}>
        <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Restoring saves this version as a new edit — the current one stays in history.</span>
        <Button variant="accent" size="sm" onClick={restore} disabled={!sel || busy}>{busy ? '…' : 'Restore this version'}</Button>
      </div>
      </aside>
    </div>,
    document.body
  );
}
