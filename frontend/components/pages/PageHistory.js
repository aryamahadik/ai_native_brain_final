'use client';

/* PageHistory — a NON-MODAL slide-in right panel: premium version history for a page.
   No page dimming / no full-screen scrim — the panel simply docks on the right and the page stays
   fully visible and interactive behind it. Close via the header ✕ or Escape.
   LEFT: a quiet vertical TIMELINE listing ONLY the versions' TIMING (day-grouped, a 1px rail through
   small dot nodes, relative time + an exact clock, a "current" badge on the newest). No author and no
   content preview in the sidebar — timing only.
   RIGHT: the SELECTED version rendered read-only and DIFFED against the PREVIOUS (next-older) version —
   only TWO highlights: content ADDED in this version gets a light GREEN background, content REMOVED
   (spliced back into position from the previous version) gets a light RED background + struck. Nothing
   else is tinted. Restoring re-saves the old blocks as a NEW current rev (itself undoable), then tells
   the editor to reload.
   Structurally mirrors PageComments.js. */
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { listPageHistory, getPageRevision, restorePageRevision } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import { IconButton, Button, Icon } from '@/components/atmos-ui';
import ReadonlyBlocks from './ReadonlyBlocks';
import './pageHistory.css';

// ── time helpers (UTC-aware, matching the Activity feed's convention) ──
function toDate(ts) {
  if (!ts) return null;
  let s = String(ts);
  s = s.includes('T') ? s : s.replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s += 'Z';   // treat naive server stamp as UTC
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}
function rel(ts) {
  const d = toDate(ts); if (!d) return '';
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 604800) return `${Math.round(s / 86400)}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function clock(ts) {
  const d = toDate(ts); if (!d) return '';
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function dayKey(ts) {
  const d = toDate(ts); if (!d) return 'x';
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString().slice(0, 10);
}
function dayLabel(ts) {
  const d = toDate(ts); if (!d) return 'Earlier';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((today - that) / 86400000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, {
    month: 'long', day: 'numeric',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}

// ── the N-vs-(N-1) diff ──
// Match blocks by `id`. A block in `cur` but not `prev` = ADDED; in `prev` but not `cur` = REMOVED
// (spliced back at its previous position, between the surviving anchors around it); same id + different
// text = CHANGED (new content — rendered as ADDED/green, so the pane only ever shows green or red);
// else SAME. With no predecessor (oldest version, or a failed fetch) everything is SAME.
function buildDiff(cur, prev) {
  const curBlocks = Array.isArray(cur?.blocks) ? cur.blocks : [];
  const prevBlocks = Array.isArray(prev?.blocks) ? prev.blocks : null;
  const statusById = new Map();

  if (!prevBlocks) {
    curBlocks.forEach((b) => statusById.set(b?.id, 'same'));
    return { blocks: curBlocks, statusById, added: 0, removed: 0, changed: 0 };
  }

  const prevById = new Map(prevBlocks.map((b) => [b?.id, b]));
  const curIds = new Set(curBlocks.map((b) => b?.id));
  const merged = [];
  let added = 0, removed = 0, changed = 0;
  let pi = 0;

  // emit every REMOVED prev-block that sits before `stopId` in the previous version
  const flushRemovedBefore = (stopId) => {
    while (pi < prevBlocks.length && prevBlocks[pi]?.id !== stopId) {
      const pb = prevBlocks[pi];
      if (!curIds.has(pb?.id)) { merged.push(pb); statusById.set(pb?.id, 'removed'); removed++; }
      pi++;
    }
  };

  for (const cb of curBlocks) {
    if (!prevById.has(cb?.id)) {
      merged.push(cb); statusById.set(cb?.id, 'added'); added++;
      continue;
    }
    flushRemovedBefore(cb?.id);                    // removals positioned just before this survivor
    const pb = prevById.get(cb?.id);
    const st = ((pb?.text || '') !== (cb?.text || '')) ? 'changed' : 'same';
    if (st === 'changed') changed++;
    merged.push(cb); statusById.set(cb?.id, st);
    if (pi < prevBlocks.length && prevBlocks[pi]?.id === cb?.id) pi++;
  }
  // trailing removals (anything deleted off the end)
  while (pi < prevBlocks.length) {
    const pb = prevBlocks[pi];
    if (!curIds.has(pb?.id)) { merged.push(pb); statusById.set(pb?.id, 'removed'); removed++; }
    pi++;
  }

  return { blocks: merged, statusById, added, removed, changed };
}

export default function PageHistory({ pid, currentBlocks, onClose, onRestore }) {
  const [revs, setRevs] = useState(null);
  const [sel, setSel] = useState(null);       // selected revision id
  const [diff, setDiff] = useState(null);     // { cur, prev } — the two versions being compared (null = loading)
  const [busy, setBusy] = useState(false);

  // LIVE history: poll every ~4s while the panel is open so new versions from collab appear without a
  // page switch. The selected revision stays STABLE across refreshes — we only auto-select the newest on
  // the FIRST load (or if the current selection vanished), never yanking the user off what they preview.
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

  // Esc closes the panel (alongside the header ✕). No scrim — the panel is non-modal.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose && onClose(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // resolve the selected row + its PREVIOUS (next-older) row. prevId is id-based, so it is STABLE across
  // the 4s poll (adding newer versions never changes an older row's predecessor) → no refetch storm.
  const selIdx = revs ? revs.findIndex((r) => r.id === sel) : -1;
  const selRev = selIdx >= 0 ? revs[selIdx] : null;
  const prevRow = (revs && selIdx >= 0 && selIdx + 1 < revs.length) ? revs[selIdx + 1] : null;
  const prevId = prevRow ? prevRow.id : null;

  // fetch BOTH the selected version and its predecessor, then diff. Robust to fetch failures.
  useEffect(() => {
    if (!sel) { setDiff(null); return undefined; }
    let live = true;
    setDiff(null); // loading
    Promise.all([
      getPageRevision(pid, sel).catch(() => null),
      prevId ? getPageRevision(pid, prevId).catch(() => null) : Promise.resolve(null),
    ]).then(([cur, prev]) => { if (live) setDiff({ cur, prev }); });
    return () => { live = false; };
  }, [pid, sel, prevId]);

  const restore = async () => {
    if (!sel || busy) return;
    setBusy(true);
    try { const res = await restorePageRevision(pid, sel); onRestore && onRestore(res); }
    catch (e) { toast(e.message || 'Could not restore this version', { type: 'error' }); }
    setBusy(false);
  };

  // (day GROUPING was dropped with the sidebar chrome — each row now carries its own full
  // "Today, 4:12 PM" time-frame label, which is the only thing the sidebar shows.)
  const newestId = revs && revs[0] ? revs[0].id : null;

  // the diffed, position-merged block array + a per-block status lookup for ReadonlyBlocks
  const built = (diff && diff.cur) ? buildDiff(diff.cur, diff.prev) : null;
  const diffStatus = built ? ((b) => built.statusById.get(b?.id) || 'same') : undefined;

  // Portal to <body> so the panel escapes the editor's zoomed `.app` ancestor (app.css `.app{zoom:…}`) —
  // otherwise a `position:fixed` element is laid out in the ZOOMED coordinate space and its right edge
  // (where the close button sits) is pushed off-screen (same fix as Floating.js).
  return createPortal(
    <div className="atmos-ui">
      {/* NON-MODAL: no scrim, no page dimming — the page stays fully visible behind the docked panel */}
      {/* A FLOATING CARD, like the Activity section's side card: gapped off the top/right/bottom
          screen edges, all four corners rounded, a full hairline frame. It used to opt OUT of the
          card treatment with `borderRadius: 0` + three zeroed borders pinned flush to the edges.
          Geometry comes from pages.css so the shell's space reservation reads the same numbers. */}
      <aside
        role="dialog"
        aria-modal="false"
        aria-label="Version history"
        className="card pgh-panel"
      >
        <div className="pgh-head">
          <span className="pgh-head-t">Version history</span>
          <IconButton size="sm" variant="ghost" onClick={onClose} aria-label="Close version history" title="Close (Esc)">
            <Icon name="x" size={16} />
          </IconButton>
        </div>

        <div className="pgh-body">
          {/* ── SIDEBAR: nothing but the TIME-FRAME rows + the Restore button. No author, no
                 avatar, no "current" chip, no rail/dot, no day headers, no preview. Every other
                 fact about the selected version now lives in the MAIN pane on the right. ── */}
          <div className="pgh-tl">
            <div className="pgh-tl-scroll">
              {revs === null ? (
                <div className="pgh-empty">Loading…</div>
              ) : revs.length === 0 ? (
                <div className="pgh-empty">No history yet. Edits create versions.</div>
              ) : (
                revs.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSel(r.id)}
                    className={`pgh-row${sel === r.id ? ' pgh-row--sel' : ''}`}
                  >
                    <span className="pgh-row-when">{dayLabel(r.updated_at)}, {clock(r.updated_at)}</span>
                  </button>
                ))
              )}
            </div>
            <div className="pgh-restore">
              <Button variant="accent" size="sm" onClick={restore} disabled={!sel || busy}>
                {busy ? '…' : 'Restore this version'}
              </Button>
            </div>
          </div>

          {/* ── right: everything ABOUT the version + the diffed read-only preview ── */}
          <div className="pgh-main">
            <div className="pgh-main-head">
              <div className="pgh-main-meta">
                <span className="pgh-main-when">
                  {selRev ? `${dayLabel(selRev.updated_at)}, ${clock(selRev.updated_at)}` : 'Version preview'}
                </span>
                {selRev ? (
                  <span className="pgh-main-sub">
                    {/* moved out of the sidebar: who saved it, how long ago, and whether it is
                        the version the page is currently on */}
                    <span className="pgh-main-who">{selRev.author?.name || 'Someone'}</span>
                    <span className="pgh-dot">·</span>
                    <span>{rel(selRev.updated_at)}</span>
                    {selRev.id === newestId ? <><span className="pgh-dot">·</span><span className="pgh-cur">current</span></> : null}
                    {built && (built.added || built.removed || built.changed) ? (
                      <>
                        <span className="pgh-dot">·</span>
                        <span className="pgh-counts">
                          {built.added ? <span className="pgh-c pgh-c--add">+{built.added}</span> : null}
                          {built.removed ? <span className="pgh-c pgh-c--rem">−{built.removed}</span> : null}
                          {built.changed ? <span className="pgh-c">{built.changed} changed</span> : null}
                        </span>
                      </>
                    ) : null}
                  </span>
                ) : null}
              </div>
              <span className="pgh-legend">
                <span className="pgh-lg"><i className="pgh-sw pgh-sw--add" />Added</span>
                <span className="pgh-lg"><i className="pgh-sw pgh-sw--rem" />Removed</span>
              </span>
            </div>
            <div className="pgh-doc">
              {!sel ? (
                <div className="pgh-empty">Select a version to preview.</div>
              ) : diff === null ? (
                <div className="pgh-empty">Loading…</div>
              ) : !diff.cur ? (
                <div className="pgh-empty">Couldn&apos;t load this version.</div>
              ) : (
                <>
                  {!prevId && (
                    <div className="pgh-hint">Earliest version — nothing earlier to compare against.</div>
                  )}
                  {prevId && !diff.prev && (
                    <div className="pgh-hint">Couldn&apos;t load the previous version — showing without highlights.</div>
                  )}
                  <ReadonlyBlocks blocks={built.blocks} diffStatus={diffStatus} />
                </>
              )}
            </div>
            <div className="pgh-main-foot">
              Restoring saves this version as a new edit — the current one stays in history.
            </div>
          </div>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
