'use client';

/* PageComments — a NON-MODAL slide-in right panel: Google-Docs-style ALIGNED comments on a page.

   NON-MODAL by design: opening comments never dims or blocks the editor (there is no scrim). The
   user keeps selecting text in the editor to add more anchored comments while the panel stays open.
   The panel closes ONLY via the header ✕ or Escape (no click-outside-to-close).

   ALIGNED LAYOUT (the core idea): comments are NOT a plain top-to-bottom list. Each comment card is
   positioned vertically aligned to the ROW of the text it's anchored to, computed live from
   `getAnchorRect(block_id, quote)` (viewport coords). A stacking pass sorts by (anchorTop, anchorLeft)
   and places each card at max(anchorTop, prevBottom + gap) so cards never overlap yet keep reading
   order. We re-layout on mount, on any editor scroll (capture-phase window scroll), and on resize.
   Comments whose block is gone / general (block_id empty) drop into a small "General" group pinned to
   the bottom.

   CLICK-TO-HIGHLIGHT: clicking a card calls `onHighlightAnchor({block_id, quote})` → the editor
   highlights that exact passage in YELLOW, and KEEPS it lit while the card stays selected. Every exit
   path clears it with `onHighlightAnchor(null)`: clicking the card again (deselect), cancelling or
   submitting the anchored compose, and unmounting (the panel closing).

   COMPOSE IN THE SIDEBAR: when the `anchor` prop is set ({block_id, quote, top}) a compose card
   appears INSIDE the panel, slotted into the aligned layout at the anchor's row, showing the quoted
   passage and an auto-focused textarea. Submit → addComment(pid, text, block_id, quote). A general
   (un-anchored) comment can still be composed in the bottom dock.

   See pageComments.css. Tokens-only, light + dark, subtle radii, the ONE accent (orange). */
import './pageComments.css';
import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { listComments, addComment, updateComment, deleteComment, listBacklinks } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import MentionMenu from './MentionMenu';
import UserAvatar from '@/components/UserAvatar';
import { IconButton, Button, Icon } from '@/components/atmos-ui';

const GAP = 10;       // vertical gap kept between stacked cards
const TOP_PAD = 10;   // inset from the top of the lane

function rel(ts) {
  if (!ts) return '';
  const d = new Date(String(ts).replace(' ', 'T')); const s = (Date.now() - d.getTime()) / 1000;
  if (Number.isNaN(s)) return '';
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`; if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const autosize = (el) => { if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(132, el.scrollHeight)}px`; };
// find "@query" immediately before the caret → the payload the MentionMenu positions from
function detectMention(el) {
  const v = el.value; const caret = el.selectionStart;
  const m = v.slice(0, caret).match(/(?:^|\s)@([\p{L}\p{N}_.'-]*)$/u);
  if (!m) return null;
  const r = el.getBoundingClientRect();
  return { q: m[1], at: caret, start: caret - m[1].length - 1, rect: { bottom: r.top, left: r.left } };
}

// shallow-compare two {key: top} maps so re-layout never loops on identical output
function sameLayout(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a); const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) { if (!(k in b)) return false; if (Math.abs((a[k] || 0) - (b[k] || 0)) > 0.5) return false; }
  return true;
}

export default function PageComments({ pid, onClose, onCount, onOpenPage, anchor, refreshKey = 0, getBlockRect, getAnchorRect, onHighlightAnchor }) {
  const [comments, setComments] = useState(null);
  const [backlinks, setBacklinks] = useState([]);
  const [draft, setDraft] = useState('');          // general (un-anchored) compose
  const [composing, setComposing] = useState(false); // is the general composer open? (off by default)
  const [aDraft, setADraft] = useState('');         // anchored (per-passage) compose
  const [pending, setPending] = useState(null);     // { block_id, quote, top } — anchored compose target
  const [busy, setBusy] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [mention, setMention] = useState(null);
  const [activeId, setActiveId] = useState(null);   // the card currently highlighted in the editor
  const [layout, setLayout] = useState({});         // key → computed top (px, relative to the lane)

  const taRef = useRef(null);              // bottom dock textarea
  const aRef = useRef(null);               // anchored card textarea
  const laneRef = useRef(null);            // the positioning canvas the aligned cards live in
  const cardRefs = useRef({});             // key → card element (for height measurement)
  const setCardRef = (key) => (el) => { if (el) cardRefs.current[key] = el; else delete cardRefs.current[key]; };

  // the panel can only align when the editor wired up the rect getters; otherwise fall back to a list
  const canAlign = !!(getAnchorRect || getBlockRect);

  // ONE entry point for the editor's yellow anchor highlight. `highlight(null)` clears it — the editor
  // keeps it lit until told otherwise, so every exit path (deselect, cancel a compose, submit, close the
  // panel) has to say so. Held in a ref as well, so the unmount cleanup can't capture a stale prop.
  const hlRef = useRef(onHighlightAnchor);
  hlRef.current = onHighlightAnchor;
  const highlight = useCallback((a) => {
    const fn = hlRef.current; if (!fn) return;
    try { fn(a || null); } catch { /* ignore */ }
  }, []);
  // panel closed → the document must not stay highlighted
  useEffect(() => () => { const fn = hlRef.current; if (fn) { try { fn(null); } catch { /* ignore */ } } }, []);

  const all = comments || [];
  const visible = all.filter((c) => showResolved || !c.resolved);
  const unresolvedCount = all.filter((c) => !c.resolved).length;
  const resolvedCount = all.filter((c) => c.resolved).length;

  // keep the pieces relayout() needs in refs so it stays a stable callback (listeners never re-bind)
  const stateRef = useRef({});
  stateRef.current = { visible, pending, getAnchorRect, getBlockRect, canAlign };

  const rectFor = (bid, quote) => {
    const { getAnchorRect: ga, getBlockRect: gb } = stateRef.current;
    if (!bid) return null;
    let r = null;
    try { r = ga ? ga(bid, quote) : null; } catch { r = null; }
    if (!r) { try { r = gb ? gb(bid) : null; } catch { r = null; } }
    return r || null;
  };

  // THE STACKING PASS. Measure each card's height (live DOM), read each anchor's live viewport rect,
  // sort anchored cards by (top, left), place each at max(anchorTop, prevBottom + gap). Un-anchored /
  // block-gone cards drop into a group pinned to the bottom of the lane.
  const relayout = useCallback(() => {
    const { visible: vis, pending: pend, canAlign: ca } = stateRef.current;
    const lane = laneRef.current;
    if (!ca || !lane) return;
    const laneRect = lane.getBoundingClientRect();
    const laneTop = laneRect.top;
    const laneH = lane.clientHeight;

    const items = [];
    if (pend) {
      const r = rectFor(pend.block_id, pend.quote);
      const el = cardRefs.current['__compose'];
      items.push({ key: '__compose', top: r ? r.top - laneTop : null, left: r ? r.left : Infinity, h: el ? el.offsetHeight : 150 });
    }
    for (const c of vis) {
      const r = c.block_id ? rectFor(c.block_id, c.anchor_quote) : null;
      const el = cardRefs.current[c.id];
      items.push({ key: c.id, top: r ? r.top - laneTop : null, left: r ? r.left : Infinity, h: el ? el.offsetHeight : 72 });
    }

    const anchored = items.filter((i) => i.top != null);
    const unanchored = items.filter((i) => i.top == null);
    anchored.sort((a, b) => (a.top - b.top) || (a.left - b.left));

    const next = {};
    let cursor = TOP_PAD;
    for (const it of anchored) {
      const y = Math.max(it.top, cursor);   // never above its row; never overlapping the card before it
      next[it.key] = y;
      cursor = y + it.h + GAP;
    }
    // General group: if there are anchored cards, pin the group to the bottom of the lane; otherwise
    // (a page with only general comments) just flow it from the top so it doesn't clump oddly.
    if (unanchored.length) {
      const uh = unanchored.reduce((s, it) => s + it.h, 0) + GAP * (unanchored.length - 1);
      let y = anchored.length ? Math.max(cursor + 6, laneH - uh - TOP_PAD) : TOP_PAD;
      for (const it of unanchored) { next[it.key] = y; y += it.h + GAP; }
    }

    setLayout((prev) => (sameLayout(prev, next) ? prev : next));
  }, []); // reads everything from refs → stable

  // typing in the bottom dock
  const onDraftChange = (e) => {
    setDraft(e.target.value); autosize(e.target);
    const mm = detectMention(e.target); setMention(mm ? { ...mm, field: 'dock' } : null);
  };
  // typing in the anchored card — grows the textarea → re-run the stacking pass so cards below shift
  const onADraftChange = (e) => {
    setADraft(e.target.value); autosize(e.target);
    const mm = detectMention(e.target); setMention(mm ? { ...mm, field: 'anchor' } : null);
    requestAnimationFrame(relayout);
  };
  const pickMention = (member) => {
    const mm = mention;   // read from closure — never mutate inside a setState updater (StrictMode double-invokes)
    if (mm) {
      const ins = `@${member.name} `;
      if (mm.field === 'anchor') {
        setADraft((d) => d.slice(0, mm.start) + ins + d.slice(mm.at));
        setTimeout(() => aRef.current && aRef.current.focus(), 0);
      } else {
        setDraft((d) => d.slice(0, mm.start) + ins + d.slice(mm.at));
        setTimeout(() => taRef.current && taRef.current.focus(), 0);
      }
    }
    setMention(null);
  };

  // `refreshKey` bumps when the editor's save reported pruned comments (their anchored passage was fully
  // deleted) — re-fetch so the open panel drops those cards immediately instead of on the next mount.
  useEffect(() => {
    let live = true;
    listComments(pid).then((c) => { if (live) setComments(c); }).catch(() => live && setComments([]));
    listBacklinks(pid).then((b) => live && setBacklinks(b)).catch(() => {});
    return () => { live = false; };
  }, [pid, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new selection arrived from the editor → open the anchored compose IN the sidebar at that row,
  // focus it, and highlight the passage in the editor.
  useEffect(() => {
    if (anchor && anchor.quote) {
      setPending({ block_id: anchor.block_id || '', quote: anchor.quote, top: anchor.top ?? null });
      setADraft('');
      setActiveId(null);                       // the compose owns the highlight now, not a card
      setTimeout(() => aRef.current && aRef.current.focus(), 0);
      if (anchor.block_id) highlight({ block_id: anchor.block_id, quote: anchor.quote });
    }
  }, [anchor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc closes the mention picker first, then the anchored compose if open, else closes the panel.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (mention) setMention(null);
      else if (pending) { setPending(null); setADraft(''); highlight(null); }
      else if (composing) { setComposing(false); setDraft(''); }
      else onClose && onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mention, pending, composing, onClose]);

  // report the unresolved count to the parent AFTER render (never inside a setState updater)
  useEffect(() => { if (comments && onCount) onCount(comments.filter((x) => !x.resolved).length); }, [comments]); // eslint-disable-line react-hooks/exhaustive-deps

  // RE-LAYOUT triggers ────────────────────────────────────────────────────────
  // a signature of the visible set + pending + resolved-toggle → re-stack whenever the card set changes
  const sig = `${(comments || []).map((c) => `${c.id}:${c.resolved ? 1 : 0}`).join(',')}|${pending ? pending.block_id + '§' + pending.quote : ''}|${showResolved ? 1 : 0}`;
  useLayoutEffect(() => {
    if (!canAlign) return;
    relayout();
    const id = requestAnimationFrame(relayout);   // a second pass catches late height (avatar image, fonts)
    return () => cancelAnimationFrame(id);
  }, [sig, canAlign, relayout]);

  // ANY editor scroll (capture-phase, since scroll doesn't bubble) or a resize → re-stack, rAF-throttled.
  useEffect(() => {
    if (!canAlign) return;
    let raf = 0;
    const on = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; relayout(); }); };
    window.addEventListener('scroll', on, true);
    window.addEventListener('resize', on);
    return () => { window.removeEventListener('scroll', on, true); window.removeEventListener('resize', on); if (raf) cancelAnimationFrame(raf); };
  }, [canAlign, relayout]);

  // add a general (bottom-dock) comment
  const add = async () => {
    const t = draft.trim(); if (!t || busy) return;
    setBusy(true);
    try {
      const c = await addComment(pid, t, '', '');
      setComments((prev) => [...(prev || []), c]);
      setDraft('');
      setComposing(false);                       // collapse again — the panel is a reading surface
      if (taRef.current) taRef.current.style.height = 'auto';
    } catch (e) { toast(e.message || 'Could not add comment', { type: 'error' }); }
    setBusy(false);
  };
  // add an anchored (per-passage) comment
  const addAnchored = async () => {
    const t = aDraft.trim(); if (!t || busy || !pending) return;
    setBusy(true);
    const bid = pending.block_id; const q = pending.quote;
    try {
      const c = await addComment(pid, t, bid || '', q || '');
      // optimistic merge so the anchored passage renders instantly even if the payload lags
      const row = { ...c, anchor_quote: c?.anchor_quote ?? (q || ''), block_id: c?.block_id ?? (bid || '') };
      setComments((prev) => [...(prev || []), row]);
      setADraft(''); setPending(null); highlight(null);
    } catch (e) { toast(e.message || 'Could not add comment', { type: 'error' }); }
    setBusy(false);
  };
  const cancelAnchored = () => { setPending(null); setADraft(''); highlight(null); if (mention && mention.field === 'anchor') setMention(null); };

  const toggleResolve = async (c) => {
    setComments((prev) => (prev || []).map((x) => (x.id === c.id ? { ...x, resolved: !x.resolved } : x)));
    try { await updateComment(c.id, { resolved: !c.resolved }); } catch { /* revert on next load */ }
  };
  const remove = async (c) => {
    setComments((prev) => (prev || []).filter((x) => x.id !== c.id));
    if (activeId === c.id) { setActiveId(null); highlight(null); }   // don't leave its passage lit
    try { await deleteComment(c.id); } catch { /* keep */ }
  };

  // Click a card (anywhere except an action button) → highlight the anchored passage YELLOW in the
  // editor, and KEEP it lit while this card stays selected. Clicking it again deselects and clears.
  const onCardClick = (c) => {
    if (!c.block_id) return;
    const off = activeId === c.id;                 // second click on the same card = deselect
    setActiveId(off ? null : c.id);
    highlight(off ? null : { block_id: c.block_id, quote: c.anchor_quote });
  };

  // ── a comment card ─────────────────────────────────────────────────────────
  const renderCard = (c) => {
    const top = layout[c.id];
    const style = canAlign
      ? { top: top != null ? top : 0, visibility: top != null ? 'visible' : 'hidden' }
      : undefined;
    const clickable = !!c.block_id;
    return (
      <div
        key={c.id}
        ref={setCardRef(c.id)}
        className={`pc-card${canAlign ? ' pc-card--pos' : ''}${c.resolved ? ' pc-card--resolved' : ''}${activeId === c.id ? ' pc-card--active' : ''}${clickable ? ' pc-card--link' : ''}`}
        style={style}
        onClick={clickable ? () => onCardClick(c) : undefined}
        role={clickable ? 'button' : undefined}
        tabIndex={clickable ? 0 : undefined}
        onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCardClick(c); } } : undefined}
      >
        <div className="pc-line">
          <UserAvatar
            className="pc-av"
            user={{ id: c.author?.id, name: c.author?.name, email: c.author?.email, avatar: c.author?.avatar }}
            size={22} title={c.author?.name} avatarStyle={{ borderRadius: '50%' }}
          />
          <span className="pc-author">{c.author?.name || 'Someone'}</span>
          {c.resolved ? <span className="pc-resolved-tag"><Icon name="check" size={11} />Resolved</span> : null}
          <span className="pc-time">{rel(c.created_at)}</span>
        </div>
        {c.anchor_quote ? <div className="pc-quote" title={c.anchor_quote}>{c.anchor_quote}</div> : null}
        <div className="pc-text">{c.text}</div>
        <div className="pc-actions">
          <button type="button" className="pc-act pc-act--done" onClick={(e) => { e.stopPropagation(); toggleResolve(c); }}>
            {c.resolved ? (<><Icon name="reply" size={13} />Reopen</>) : (<><Icon name="check" size={13} />Done</>)}
          </button>
          <button type="button" className="pc-act pc-act--del" onClick={(e) => { e.stopPropagation(); remove(c); }} aria-label="Delete comment" title="Delete">
            <Icon name="trash" size={13} />
          </button>
        </div>
      </div>
    );
  };

  // ── the anchored compose card (slotted into the aligned layout) ──────────────
  const renderCompose = () => {
    if (!pending) return null;
    const top = layout['__compose'];
    const style = canAlign
      ? { top: top != null ? top : 0, visibility: top != null ? 'visible' : 'hidden', zIndex: 6 }
      : undefined;
    return (
      <div ref={setCardRef('__compose')} className={`pc-card pc-card--compose${canAlign ? ' pc-card--pos' : ''}`} style={style} role="dialog" aria-label="Comment on selection">
        <div className="pc-cc-head">
          <span className="pc-cc-label">New comment</span>
          <button type="button" className="pc-cc-x" onClick={cancelAnchored} aria-label="Cancel comment" title="Cancel">
            <Icon name="x" size={13} />
          </button>
        </div>
        {pending.quote ? <div className="pc-quote" title={pending.quote}>{pending.quote}</div> : null}
        <textarea
          ref={aRef}
          className="pc-ta pc-cc-ta"
          value={aDraft}
          placeholder="Add your comment… (@ to mention)"
          rows={2}
          autoFocus
          onChange={onADraftChange}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addAnchored(); } }}
        />
        <div className="pc-cc-foot">
          <button type="button" className="pc-cc-cancel" onClick={cancelAnchored}>Cancel</button>
          <Button className="pc-send" variant="accent" size="sm" onClick={addAnchored} disabled={!aDraft.trim() || busy}>
            {busy ? '…' : 'Comment'}
          </Button>
        </div>
      </div>
    );
  };

  const isEmpty = comments !== null && visible.length === 0 && !pending;

  // Portal to <body> so the panel escapes the editor's zoomed `.app` ancestor (app.css `.app{zoom:…}`),
  // which would otherwise push its edge off-screen (same fix as Floating.js). No scrim — non-modal.
  return createPortal(
    <div className="atmos-ui pc-root">
      <aside aria-label="Comments" className="pc-panel">
        <div className="pc-head">
          <span className="pc-head-title">Comments</span>
          {unresolvedCount > 0 ? <span className="pc-count">{unresolvedCount}</span> : null}
          <span className="pc-head-spacer" />
          <IconButton size="sm" variant="ghost" onClick={onClose} aria-label="Close comments" title="Close (Esc)">
            <Icon name="x" size={16} />
          </IconButton>
        </div>

        {/* the aligned lane — the positioning canvas for every comment + the anchored compose card */}
        <div className={`pc-lane${canAlign ? ' pc-lane--aligned' : ''}`} ref={laneRef}>
          {comments === null ? (
            <div className="pc-state pc-muted">Loading…</div>
          ) : isEmpty ? (
            <div className="pc-state pc-empty">
              <span className="pc-empty-ico"><Icon name="inbox" size={22} /></span>
              <div className="pc-empty-t">
                {all.length === 0
                  ? 'No comments yet. Select a passage in the editor to comment on it, or use “Add a comment” below.'
                  : 'No open comments. Everything here is resolved.'}
              </div>
            </div>
          ) : (
            <>
              {renderCompose()}
              {visible.map((c) => renderCard(c))}
            </>
          )}
        </div>

        {/* footer strip — resolved toggle, backlinks, and the general (un-anchored) composer */}
        <div className="pc-foot">
          {resolvedCount > 0 ? (
            <button type="button" className="pc-resolved-toggle" data-open={showResolved} onClick={() => setShowResolved((v) => !v)}>
              <Icon name="arrowR" size={12} />
              {showResolved ? 'Hide' : 'Show'} {resolvedCount} resolved
            </button>
          ) : null}

          {backlinks.length > 0 ? (
            <div className="pc-links">
              <div className="pc-eyebrow">Linked from</div>
              <div className="pc-links-scroll">
                {backlinks.map((b) => (
                  <button type="button" key={b.id} className="pc-link" onClick={() => onOpenPage && onOpenPage(b.id)}>
                    <span className="pc-link-ico">{b.icon || '📄'}</span>
                    <span className="pc-link-t">{b.title || 'Untitled'}</span>
                    <Icon name="arrowR" size={13} />
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* The general composer is NOT parked open at the bottom of the panel. It opens from
              this affordance and closes again on cancel/submit, so the panel is a reading surface
              by default instead of permanently reserving space for an empty box + button. */}
          {composing ? (
            <div className="pc-composer-wrap">
              <textarea
                ref={taRef}
                className="pc-ta"
                value={draft}
                placeholder="Add a general comment… (@ to mention)"
                rows={2}
                autoFocus
                onChange={onDraftChange}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); }
                  if (e.key === 'Escape') { e.stopPropagation(); setComposing(false); setDraft(''); setMention(null); }
                }}
              />
              <div className="pc-composer-acts">
                <button type="button" className="pc-composer-cancel" onClick={() => { setComposing(false); setDraft(''); setMention(null); }}>Cancel</button>
                <Button className="pc-send" variant="accent" size="sm" onClick={add} disabled={!draft.trim() || busy}>
                  {busy ? '…' : 'Comment'}
                </Button>
              </div>
            </div>
          ) : (
            <button type="button" className="pc-add" onClick={() => setComposing(true)}>
              <Icon name="plus" size={13} />Add a comment
            </button>
          )}
        </div>
      </aside>

      {mention && <MentionMenu state={mention} onPick={pickMention} onClose={() => setMention(null)} />}
    </div>,
    document.body
  );
}
