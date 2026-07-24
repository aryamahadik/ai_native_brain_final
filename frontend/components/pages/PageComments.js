'use client';

/* PageComments — a NON-MODAL slide-in right panel: discussion comments on a page (page-level,
   per-block, and per-PASSAGE), plus the page's backlinks ("Linked from"). Add / resolve / delete.

   NON-MODAL by design: opening comments never dims or blocks the editor (there is no scrim). The
   user keeps selecting text in the editor to add more anchored comments while the panel stays open.
   The panel closes ONLY via the header ✕ or Escape (no click-outside-to-close).

   ANCHORED COMPOSE: when the `anchor` prop is set ({ block_id, quote, top }), a small floating
   compose card appears to the LEFT of the panel, vertically aligned to the selected line's row
   (Google-Docs style, clamped on-screen). When there is no anchor, the normal bottom dock composes
   a general comment.

   Styled to the Activity-log editorial aesthetic (components/activity/ActivityLog.js): a quiet
   monochrome feed — a thin thread rail behind small avatars, an "<Author> · time" line, muted body,
   and an optional quoted passage the comment refers to. See pageComments.css. */
import './pageComments.css';
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { listComments, addComment, updateComment, deleteComment, listBacklinks } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import MentionMenu from './MentionMenu';
import UserAvatar from '@/components/UserAvatar';
import { IconButton, Button, Icon } from '@/components/atmos-ui';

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

export default function PageComments({ pid, onClose, onCount, onOpenPage, anchor }) {
  const [comments, setComments] = useState(null);
  const [backlinks, setBacklinks] = useState([]);
  const [draft, setDraft] = useState('');          // bottom dock (general) compose
  const [aDraft, setADraft] = useState('');         // anchored (per-passage) compose
  const [pending, setPending] = useState(null);     // { block_id, quote, top } — anchored compose target
  const [busy, setBusy] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [mention, setMention] = useState(null);
  const taRef = useRef(null);   // bottom dock textarea
  const aRef = useRef(null);    // anchored card textarea

  // typing in the bottom dock
  const onDraftChange = (e) => {
    setDraft(e.target.value); autosize(e.target);
    const mm = detectMention(e.target); setMention(mm ? { ...mm, field: 'dock' } : null);
  };
  // typing in the anchored card
  const onADraftChange = (e) => {
    setADraft(e.target.value); autosize(e.target);
    const mm = detectMention(e.target); setMention(mm ? { ...mm, field: 'anchor' } : null);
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

  useEffect(() => {
    let live = true;
    listComments(pid).then((c) => { if (live) setComments(c); }).catch(() => live && setComments([]));
    listBacklinks(pid).then((b) => live && setBacklinks(b)).catch(() => {});
    return () => { live = false; };
  }, [pid]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new selection arrived from the editor → open the anchored compose card at that row and focus it.
  useEffect(() => {
    if (anchor && anchor.quote) {
      setPending({ block_id: anchor.block_id || '', quote: anchor.quote, top: anchor.top ?? null });
      setADraft('');
      setTimeout(() => aRef.current && aRef.current.focus(), 0);
    }
  }, [anchor]);

  // Esc closes the mention picker first if open, else closes the panel. (Cancel the anchored card
  // with its own ✕ — a non-modal panel keeps the editor selectable.)
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (mention) setMention(null); else onClose && onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mention, onClose]);

  // report the unresolved count to the parent AFTER render (never inside a setState updater)
  useEffect(() => { if (comments && onCount) onCount(comments.filter((x) => !x.resolved).length); }, [comments]); // eslint-disable-line react-hooks/exhaustive-deps

  // add a general (bottom-dock) comment
  const add = async () => {
    const t = draft.trim(); if (!t || busy) return;
    setBusy(true);
    try {
      const c = await addComment(pid, t, '', '');
      setComments((prev) => [...(prev || []), c]);
      setDraft('');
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
      setADraft(''); setPending(null);
    } catch (e) { toast(e.message || 'Could not add comment', { type: 'error' }); }
    setBusy(false);
  };
  const cancelAnchored = () => { setPending(null); setADraft(''); if (mention && mention.field === 'anchor') setMention(null); };

  const toggleResolve = async (c) => {
    setComments((prev) => (prev || []).map((x) => (x.id === c.id ? { ...x, resolved: !x.resolved } : x)));
    try { await updateComment(c.id, { resolved: !c.resolved }); } catch { /* revert on next load */ }
  };
  const remove = async (c) => {
    setComments((prev) => (prev || []).filter((x) => x.id !== c.id));
    try { await deleteComment(c.id); } catch { /* keep */ }
  };

  const all = comments || [];
  const visible = all.filter((c) => showResolved || !c.resolved);
  const unresolvedCount = all.filter((c) => !c.resolved).length;
  const resolvedCount = all.filter((c) => c.resolved).length;

  const CommentRow = (c) => (
    <div key={c.id} className={`pc-item${c.resolved ? ' pc-item--resolved' : ''}`}>
      <UserAvatar
        className="pc-av"
        user={{ id: c.author?.id, name: c.author?.name, email: c.author?.email, avatar: c.author?.avatar }}
        size={28} title={c.author?.name} avatarStyle={{ borderRadius: '50%' }}
      />
      <div className="pc-main">
        <div className="pc-line">
          <span className="pc-author">{c.author?.name || 'Someone'}</span>
          {c.resolved ? (
            <span className="pc-resolved-tag"><Icon name="check" size={11} />Resolved</span>
          ) : null}
          <span className="pc-time">{rel(c.created_at)}</span>
        </div>
        {c.anchor_quote ? (
          <div className="pc-quote" title={c.anchor_quote}>{c.anchor_quote}</div>
        ) : null}
        <div className="pc-text">{c.text}</div>
        <div className="pc-actions">
          <button type="button" className="pc-act pc-act--done" onClick={() => toggleResolve(c)}>
            {c.resolved ? (<><Icon name="reply" size={13} />Reopen</>) : (<><Icon name="check" size={13} />Done</>)}
          </button>
          <button type="button" className="pc-act pc-act--del" onClick={() => remove(c)} aria-label="Delete comment" title="Delete">
            <Icon name="trash" size={13} />
          </button>
        </div>
      </div>
    </div>
  );

  // the anchored card's vertical position — pin it to the selected line's viewport row, clamped
  // so the whole card stays on-screen; if the selection carried no `top`, sit it below the header.
  const anchoredTop = pending && pending.top != null ? Math.round(pending.top) : 92;
  const anchoredStyle = { top: `clamp(12px, ${anchoredTop}px, calc(100vh - 224px))` };

  // Portal to <body> so the panel + card escape the editor's zoomed `.app` ancestor (app.css
  // `.app{zoom:…}`), which would otherwise push their edges off-screen (same fix as Floating.js).
  // NOTE: there is deliberately NO scrim — the panel is non-modal and the editor stays interactive.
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

        <div className="pc-body">
          {comments === null ? (
            <div className="pc-muted">Loading…</div>
          ) : visible.length === 0 ? (
            <div className="pc-empty">
              <span className="pc-empty-ico"><Icon name="inbox" size={22} /></span>
              <div className="pc-empty-t">
                {all.length === 0
                  ? 'No comments yet. Select a passage in the editor to comment on it, or start the discussion below.'
                  : 'No open comments. Everything here is resolved.'}
              </div>
            </div>
          ) : (
            <div className="pc-thread">
              {visible.map((c) => CommentRow(c))}
            </div>
          )}

          {resolvedCount > 0 ? (
            <button type="button" className="pc-resolved-toggle" data-open={showResolved} onClick={() => setShowResolved((v) => !v)}>
              <Icon name="arrowR" size={12} />
              {showResolved ? 'Hide' : 'Show'} {resolvedCount} resolved
            </button>
          ) : null}

          {backlinks.length > 0 ? (
            <div className="pc-links">
              <div className="pc-eyebrow">Linked from</div>
              {backlinks.map((b) => (
                <button type="button" key={b.id} className="pc-link" onClick={() => onOpenPage && onOpenPage(b.id)}>
                  <span className="pc-link-ico">{b.icon || '📄'}</span>
                  <span className="pc-link-t">{b.title || 'Untitled'}</span>
                  <Icon name="arrowR" size={13} />
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* bottom dock — a general (un-anchored) comment */}
        <div className="pc-dock">
          <div className="pc-composer">
            <textarea
              ref={taRef}
              className="pc-ta"
              value={draft}
              placeholder="Add a comment… (@ to mention)"
              rows={1}
              onChange={onDraftChange}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } }}
            />
            <Button className="pc-send" variant="accent" size="sm" onClick={add} disabled={!draft.trim() || busy}>
              {busy ? '…' : 'Comment'}
            </Button>
          </div>
        </div>
      </aside>

      {/* anchored compose — floats just left of the panel, aligned to the selected line's row */}
      {pending ? (
        <div className="pc-anchored" style={anchoredStyle} role="dialog" aria-label="Comment on selection">
          <div className="pc-anchored-head">
            <span className="pc-anchored-label">Commenting on</span>
            <button type="button" className="pc-anchored-x" onClick={cancelAnchored} aria-label="Cancel comment" title="Cancel">
              <Icon name="x" size={13} />
            </button>
          </div>
          <div className="pc-anchored-q" title={pending.quote}>{pending.quote}</div>
          <textarea
            ref={aRef}
            className="pc-ta pc-anchored-ta"
            value={aDraft}
            placeholder="Add your comment… (@ to mention)"
            rows={2}
            autoFocus
            onChange={onADraftChange}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addAnchored(); } }}
          />
          <div className="pc-anchored-foot">
            <button type="button" className="pc-anchored-cancel" onClick={cancelAnchored}>Cancel</button>
            <Button className="pc-send" variant="accent" size="sm" onClick={addAnchored} disabled={!aDraft.trim() || busy}>
              {busy ? '…' : 'Comment'}
            </Button>
          </div>
        </div>
      ) : null}

      {mention && <MentionMenu state={mention} onPick={pickMention} onClose={() => setMention(null)} />}
    </div>,
    document.body
  );
}
