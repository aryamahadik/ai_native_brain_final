'use client';

/* PageComments — a slide-in right panel: discussion comments on a page (page-level, per-block,
   and per-PASSAGE), plus the page's backlinks ("Linked from"). Add / resolve / delete.

   Redesigned to the Activity-log editorial aesthetic (components/activity/ActivityLog.js): a quiet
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

export default function PageComments({ pid, onClose, onCount, onOpenPage, anchor }) {
  const [comments, setComments] = useState(null);
  const [backlinks, setBacklinks] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [mention, setMention] = useState(null);
  // the passage the user selected in the editor and is about to comment on (from the `anchor` prop)
  const [pendingQuote, setPendingQuote] = useState('');
  const [pendingBlock, setPendingBlock] = useState('');
  const taRef = useRef(null);

  // detect "@query" before the caret in the comment box → open the member picker
  const onDraftChange = (e) => {
    const v = e.target.value;
    setDraft(v); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(132, e.target.scrollHeight)}px`;
    const caret = e.target.selectionStart;
    const m = v.slice(0, caret).match(/(?:^|\s)@([\p{L}\p{N}_.'-]*)$/u);
    if (m) { const r = e.target.getBoundingClientRect(); setMention({ q: m[1], at: caret, start: caret - m[1].length - 1, rect: { bottom: r.top, left: r.left } }); }
    else setMention(null);
  };
  const pickMention = (member) => {
    const mm = mention;   // read from closure — never mutate inside a setState updater (StrictMode double-invokes)
    if (mm) {
      const ins = `@${member.name} `;
      setDraft((d) => d.slice(0, mm.start) + ins + d.slice(mm.at));
      setTimeout(() => taRef.current && taRef.current.focus(), 0);
    }
    setMention(null);
  };

  useEffect(() => {
    let live = true;
    listComments(pid).then((c) => { if (live) setComments(c); }).catch(() => live && setComments([]));
    listBacklinks(pid).then((b) => live && setBacklinks(b)).catch(() => {});
    return () => { live = false; };
  }, [pid]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new selection arrived from the editor → enter "comment on this passage" mode: pin the quoted
  // snippet above the composer and focus the box so the user can just type.
  useEffect(() => {
    if (anchor && anchor.quote) {
      setPendingQuote(anchor.quote);
      setPendingBlock(anchor.block_id || '');
      setTimeout(() => taRef.current && taRef.current.focus(), 0);
    }
  }, [anchor]);

  // Esc closes the panel (or the mention picker first, if it's open).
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

  const add = async () => {
    const t = draft.trim(); if (!t || busy) return;
    setBusy(true);
    const q = pendingQuote; const bid = pendingBlock;
    try {
      const c = await addComment(pid, t, bid || '', q || '');
      // optimistic merge so the anchored passage renders instantly even if the payload lags
      const row = { ...c, anchor_quote: c?.anchor_quote ?? (q || ''), block_id: c?.block_id ?? (bid || '') };
      setComments((prev) => [...(prev || []), row]);
      setDraft(''); setPendingQuote(''); setPendingBlock('');
      if (taRef.current) taRef.current.style.height = 'auto';
    } catch (e) { toast(e.message || 'Could not add comment', { type: 'error' }); }
    setBusy(false);
  };
  const toggleResolve = async (c) => {
    setComments((prev) => (prev || []).map((x) => (x.id === c.id ? { ...x, resolved: !x.resolved } : x)));
    try { await updateComment(c.id, { resolved: !c.resolved }); } catch { /* revert on next load */ }
  };
  const remove = async (c) => {
    setComments((prev) => (prev || []).filter((x) => x.id !== c.id));
    try { await deleteComment(c.id); } catch { /* keep */ }
  };
  const clearPending = () => { setPendingQuote(''); setPendingBlock(''); };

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

  // Portal to <body> so the panel escapes the editor's zoomed `.app` ancestor (app.css `.app{zoom:…}`),
  // which would otherwise push its right edge (the close button) off-screen (same fix as Floating.js).
  return createPortal(
    <div className="atmos-ui">
      {/* click-outside scrim — closes the panel */}
      <div aria-hidden="true" className="pc-scrim" onClick={onClose} />

      <aside role="dialog" aria-modal="true" aria-label="Comments" className="pc-panel">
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
                  ? 'No comments yet. Select a passage or start the discussion below.'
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

        <div className="pc-dock">
          {pendingQuote ? (
            <div className="pc-pending">
              <div className="pc-pending-body">
                <span className="pc-pending-label">Commenting on</span>
                <div className="pc-pending-q" title={pendingQuote}>“{pendingQuote}”</div>
              </div>
              <button type="button" className="pc-pending-x" onClick={clearPending} aria-label="Clear selected passage" title="Clear passage">
                <Icon name="x" size={14} />
              </button>
            </div>
          ) : null}

          <div className="pc-composer">
            <textarea
              ref={taRef}
              className="pc-ta"
              value={draft}
              placeholder={pendingQuote ? 'Comment on this passage… (@ to mention)' : 'Add a comment… (@ to mention)'}
              rows={1}
              onChange={onDraftChange}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } }}
            />
            <Button className="pc-send" variant="accent" size="sm" onClick={add} disabled={!draft.trim() || busy}>
              {busy ? '…' : 'Comment'}
            </Button>
          </div>
        </div>

        {mention && <MentionMenu state={mention} onPick={pickMention} onClose={() => setMention(null)} />}
      </aside>
    </div>,
    document.body
  );
}
