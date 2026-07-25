'use client';

/* PageHistory — a NON-MODAL slide-in right panel: premium version history for a page.
   No page dimming / no full-screen scrim — the panel simply docks on the right and the page stays
   fully visible behind it. Close via the header ✕ or Escape.

   THE PANEL LISTS VERSIONS ONLY — timing (relative, with the exact stamp on hover), the author's
   avatar + name, a "current" badge on the newest, and the +added / −removed tally of the selected
   one. It shows NO content, NO diff text and NO preview snippet.

   THE CONTENT DIFF IS RENDERED IN THE MAIN PAGE AREA. This component computes the N-vs-(N−1) diff
   and hands it UP via `onDiff` → PageEditor swaps the document body for the selected version with
   ADDED content on a soft green tint and REMOVED content on a soft red tint (struck). `onDiff(null)`
   fires on unmount, so closing the panel returns the page to its normal rendering with nothing left
   behind.

   Restoring re-saves the old blocks as a NEW current rev (itself undoable), then tells the editor to
   reload. Structurally mirrors PageComments.js. */
import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { listPageHistory, getPageRevision, restorePageRevision } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import { IconButton, Button, Icon } from '@/components/atmos-ui';
import { Avatar } from '@/lib/avatars';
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
// the EXACT stamp — shown only on hover (the row itself carries the relative time)
function exact(ts) {
  const d = toDate(ts); if (!d) return '';
  return d.toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
}

// ── the N-vs-(N-1) diff ──
// Match blocks by `id`. A block in `cur` but not `prev` = ADDED; in `prev` but not `cur` = REMOVED
// (spliced back at its previous position, between the surviving anchors around it); same id + different
// text = CHANGED (new content — rendered as ADDED/green, so the page only ever shows green or red);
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

export default function PageHistory({ pid, currentBlocks, onClose, onRestore, onDiff }) {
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

  const newestId = revs && revs[0] ? revs[0].id : null;

  // The diffed, position-merged block array + a per-block status lookup. MEMOISED on `diff` so its
  // identity is stable across renders — the `onDiff` effect below must not fire on every render (it
  // sets state in the parent, which would re-render us, which would rebuild the diff, forever).
  const built = useMemo(() => ((diff && diff.cur) ? buildDiff(diff.cur, diff.prev) : null), [diff]);

  // What the MAIN page area needs to render the highlighted version. Keyed on primitives (never on
  // `selRev`, whose identity churns on every 4s poll) so the parent isn't re-rendered for nothing.
  const selWhen = selRev ? selRev.updated_at : null;
  const selAuthor = (selRev && selRev.author && selRev.author.name) || '';
  const isCurrent = !!(sel && sel === newestId);
  const diffPayload = useMemo(() => (built ? {
    blocks: built.blocks,
    statusById: built.statusById,
    added: built.added, removed: built.removed, changed: built.changed,
    // pre-formatted here so the editor never needs its own copy of the time helpers
    label: selWhen ? `${dayLabel(selWhen)}, ${clock(selWhen)}` : '',
    exact: exact(selWhen), rel: rel(selWhen),
    author: selAuthor, isCurrent,
    comparable: !!(diff && diff.prev),
  } : null), [built, selWhen, selAuthor, isCurrent, diff]);

  // Publish the diff to the editor. A ref keeps a caller's inline lambda from re-firing the effect.
  const onDiffRef = useRef(onDiff);
  onDiffRef.current = onDiff;
  useEffect(() => {
    const fn = onDiffRef.current; if (!fn) return;
    // While the NEXT version is being fetched `diffPayload` is momentarily null. Don't publish that —
    // the page would flip back to the live editor and then to the diff again (a visible flicker). Only
    // a genuinely empty history clears the page while the panel is open.
    if (diffPayload) fn(diffPayload);
    else if (revs && revs.length === 0) fn(null);
  }, [diffPayload, revs]);
  // Panel closed → the page returns to normal. Nothing is left highlighted.
  useEffect(() => () => { const fn = onDiffRef.current; if (fn) fn(null); }, []);

  // Portal to <body> so the panel escapes the editor's zoomed `.app` ancestor (app.css `.app{zoom:…}`) —
  // otherwise a `position:fixed` element is laid out in the ZOOMED coordinate space and its right edge
  // (where the close button sits) is pushed off-screen (same fix as Floating.js).
  return createPortal(
    <div className="atmos-ui">
      {/* NON-MODAL: no scrim, no page dimming — the page stays fully visible behind the docked panel,
          which matters more than ever now that the diff itself is rendered ON the page. */}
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

        {/* ── the ONLY thing this panel shows: the versions and when they were saved ── */}
        <div className="pgh-list">
          {revs === null ? (
            <div className="pgh-empty">Loading…</div>
          ) : revs.length === 0 ? (
            <div className="pgh-empty">No history yet. Edits create versions.</div>
          ) : (
            revs.map((r) => {
              const on = sel === r.id;
              const who = (r.author && r.author.name) || 'Someone';
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSel(r.id)}
                  title={exact(r.updated_at)}
                  aria-current={on ? 'true' : undefined}
                  className={`pgh-row${on ? ' pgh-row--sel' : ''}`}
                >
                  <span className="pgh-row-av">
                    <Avatar id={r.author && r.author.avatar} seed={(r.author && (r.author.email || r.author.name)) || r.id} size={24} />
                  </span>
                  <span className="pgh-row-main">
                    <span className="pgh-row-top">
                      <span className="pgh-row-who">{who}</span>
                      {r.id === newestId ? <span className="pgh-cur">current</span> : null}
                    </span>
                    <span className="pgh-row-when">{dayLabel(r.updated_at)}, {clock(r.updated_at)}</span>
                  </span>
                  <span className="pgh-row-rel">
                    <span className="pgh-row-ago">{rel(r.updated_at)}</span>
                    {on && built && (built.added || built.removed) ? (
                      <span className="pgh-counts">
                        {built.added ? <span className="pgh-c pgh-c--add">+{built.added}</span> : null}
                        {built.removed ? <span className="pgh-c pgh-c--rem">−{built.removed}</span> : null}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* ── footer: what the colours on the page mean, then Restore ── */}
        <div className="pgh-foot">
          <span className="pgh-legend">
            <span className="pgh-lg"><i className="pgh-sw pgh-sw--add" />Added</span>
            <span className="pgh-lg"><i className="pgh-sw pgh-sw--rem" />Removed</span>
          </span>
          <Button variant="accent" size="sm" onClick={restore} disabled={!sel || busy}>
            {busy ? '…' : 'Restore this version'}
          </Button>
          <span className="pgh-note">
            Restoring saves this version as a new edit — the current one stays in history.
          </span>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
