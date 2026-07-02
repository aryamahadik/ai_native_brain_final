'use client';

/* PageComments — a slide-in right panel: discussion comments on a page (page-level + per-block),
   plus the page's backlinks ("Linked from"). Add / resolve / delete. */
import { useState, useEffect, useRef } from 'react';
import { listComments, addComment, updateComment, deleteComment, listBacklinks } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import MentionMenu from './MentionMenu';
import { Avatar } from '@/lib/avatars';
import UserAvatar from '@/components/UserAvatar';
import { IconButton, Button } from '@/components/atmos-ui';

function initials(name) { return (name || '?').trim().slice(0, 2).toUpperCase(); }
function rel(ts) {
  if (!ts) return '';
  const d = new Date(ts); const s = (Date.now() - d.getTime()) / 1000;
  if (Number.isNaN(s)) return '';
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`; if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export default function PageComments({ pid, onClose, onCount, onOpenPage }) {
  const [comments, setComments] = useState(null);
  const [backlinks, setBacklinks] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [mention, setMention] = useState(null);
  const taRef = useRef(null);

  // detect "@query" before the caret in the comment box → open the member picker
  const onDraftChange = (e) => {
    const v = e.target.value;
    setDraft(v); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(120, e.target.scrollHeight)}px`;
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

  // report the unresolved count to the parent AFTER render (never inside a setState updater)
  useEffect(() => { if (comments && onCount) onCount(comments.filter((x) => !x.resolved).length); }, [comments]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async () => {
    const t = draft.trim(); if (!t || busy) return;
    setBusy(true);
    try {
      const c = await addComment(pid, t);
      setComments((prev) => [...(prev || []), c]);
      setDraft(''); if (taRef.current) taRef.current.style.height = 'auto';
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

  const all = comments || [];
  const visible = all.filter((c) => showResolved || !c.resolved);
  const resolvedCount = all.filter((c) => c.resolved).length;

  return (
    <aside className="atmos-ui pg-comments" role="complementary" aria-label="Comments">
      <div className="pg-comments-hd">
        <span className="pg-comments-title">Comments</span>
        <IconButton icon="x" variant="ghost" size="sm" onClick={onClose} aria-label="Close" />
      </div>
      <div className="pg-comments-body">
        {comments === null ? (
          <div className="pg-comments-empty muted">Loading…</div>
        ) : visible.length === 0 ? (
          <div className="pg-comments-empty muted">No comments yet. Start the discussion below.</div>
        ) : (
          visible.map((c) => (
            <div key={c.id} className={`pg-comment${c.resolved ? ' resolved' : ''}`}>
              <div className="pg-comment-top">
                <UserAvatar user={{ id: c.author?.id, name: c.author?.name, email: c.author?.email, avatar: c.author?.avatar }} size={26} className="pg-comment-av" style={{ borderRadius: '50%' }} />
                <span className="pg-comment-author">{c.author?.name || 'Someone'}</span>
                <span className="pg-comment-time">{rel(c.created_at)}</span>
              </div>
              <div className="pg-comment-text">{c.text}</div>
              <div className="pg-comment-actions row gap1">
                <Button variant="ghost" size="sm" onClick={() => toggleResolve(c)}>{c.resolved ? 'Reopen' : 'Resolve'}</Button>
                <Button variant="danger" size="sm" className="pg-comment-del" onClick={() => remove(c)}>Delete</Button>
              </div>
            </div>
          ))
        )}
        {resolvedCount > 0 ? (
          <button className="pg-comments-showres mono" onClick={() => setShowResolved((v) => !v)}>{showResolved ? 'Hide' : 'Show'} {resolvedCount} resolved</button>
        ) : null}

        {backlinks.length > 0 ? (
          <div className="pg-backlinks">
            <div className="pg-backlinks-hd eyebrow">Linked from</div>
            {backlinks.map((b) => (
              <button key={b.id} className="pg-backlink" onClick={() => onOpenPage && onOpenPage(b.id)}>
                <span className="pg-backlink-ic">{b.icon || '📄'}</span>{b.title || 'Untitled'}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="pg-comments-compose">
        <textarea ref={taRef} className="pg-comments-input" value={draft} placeholder="Add a comment… (@ to mention)" rows={1}
          onChange={onDraftChange}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } }} />
        <Button variant="accent" className="pg-comments-send" onClick={add} disabled={!draft.trim() || busy}>{busy ? '…' : 'Comment'}</Button>
      </div>
      {mention && <MentionMenu state={mention} onPick={pickMention} onClose={() => setMention(null)} />}
    </aside>
  );
}
