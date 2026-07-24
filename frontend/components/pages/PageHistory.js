'use client';

/* PageHistory — a NON-MODAL slide-in right panel: premium version history for a page.
   No page dimming / no full-screen scrim — the panel simply docks on the right and the page stays
   fully visible and interactive behind it. Close via the header ✕ or Escape.
   LEFT: an Activity-style vertical TIMELINE of versions (day-grouped, a quiet 1px rail threading
   through small author-avatar nodes, relative time + muted size, a "current" badge on the newest).
   RIGHT: the SELECTED version rendered read-only and DIFFED against the PREVIOUS (next-older) version —
   only TWO highlights: content ADDED in this version tinted green, content REMOVED (spliced back into
   position from the previous version) tinted red + struck. Nothing else is tinted. Restoring re-saves
   the old blocks as a NEW current rev (itself undoable), then tells the editor to reload.
   Structurally mirrors PageComments.js. */
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { listPageHistory, getPageRevision, restorePageRevision } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import UserAvatar from '@/components/UserAvatar';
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
function kb(n) { return n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n || 0} B`; }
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

  // day-group the revision list for the timeline (rows arrive newest-first, already ordered)
  const groups = [];
  if (revs) {
    let g = null;
    for (const r of revs) {
      const k = dayKey(r.updated_at);
      if (!g || g.key !== k) { g = { key: k, label: dayLabel(r.updated_at), rows: [] }; groups.push(g); }
      g.rows.push(r);
    }
  }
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
      <aside
        role="dialog"
        aria-modal="false"
        aria-label="Version history"
        className="card pgh-panel"
        style={{
          position: 'fixed', top: 0, right: 0, bottom: 0, width: 480, maxWidth: '96vw', zIndex: 60,
          borderRadius: 0, borderTop: 0, borderRight: 0, borderBottom: 0,
          background: 'var(--canvas)', boxShadow: '-8px 0 24px rgba(0,0,0,.18)',
        }}
      >
        <div className="pgh-head">
          <span className="pgh-head-t">Version history</span>
          <IconButton size="sm" variant="ghost" onClick={onClose} aria-label="Close version history" title="Close (Esc)">
            <Icon name="x" size={16} />
          </IconButton>
        </div>

        <div className="pgh-body">
          {/* ── left: version timeline ── */}
          <div className="pgh-tl">
            {revs === null ? (
              <div className="pgh-empty">Loading…</div>
            ) : revs.length === 0 ? (
              <div className="pgh-empty">No history yet. Edits create versions.</div>
            ) : (
              groups.map((g) => (
                <div key={g.key}>
                  <div className="pgh-tl-day">{g.label}</div>
                  <div className="pgh-tl-rows">
                    {g.rows.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSel(r.id)}
                        className={`pgh-row${sel === r.id ? ' pgh-row--sel' : ''}`}
                      >
                        <span className="pgh-node">
                          {/* plain avatar (no id) so the whole row is uniformly selectable */}
                          <UserAvatar
                            user={{ name: r.author?.name, email: r.author?.email, avatar: r.author?.avatar }}
                            size={22} showStatus={false} avatarStyle={{ borderRadius: '50%' }}
                          />
                        </span>
                        <span className="pgh-row-body">
                          <span className="pgh-row-top">
                            <span className="pgh-row-name">{r.author?.name || 'Someone'}</span>
                            {r.id === newestId ? <span className="pgh-cur">current</span> : null}
                          </span>
                          <span className="pgh-row-sub">
                            {rel(r.updated_at)}<span className="pgh-dot">·</span>{kb(r.size_bytes)}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* ── right: diffed read-only preview ── */}
          <div className="pgh-main">
            <div className="pgh-main-head">
              <span className="pgh-main-when">
                {selRev ? `${selRev.author?.name || 'Someone'} · ${rel(selRev.updated_at)}` : 'Version preview'}
              </span>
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
          </div>
        </div>

        <div className="pgh-foot">
          <span className="pgh-foot-note">Restoring saves this version as a new edit — the current one stays in history.</span>
          <Button variant="accent" size="sm" onClick={restore} disabled={!sel || busy}>{busy ? '…' : 'Restore this version'}</Button>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
