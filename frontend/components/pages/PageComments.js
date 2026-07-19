'use client';

/* PageComments — a slide-in right panel: discussion comments on a page (page-level + per-block),
   plus the page's backlinks ("Linked from"). Add / resolve / delete. */
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { listComments, addComment, updateComment, deleteComment, listBacklinks } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import MentionMenu from './MentionMenu';
import UserAvatar from '@/components/UserAvatar';
import { IconButton, Button, Icon } from '@/components/atmos-ui';

function initials(name) { return (name || '?').trim().slice(0, 2).toUpperCase(); }
function rel(ts) {
  if (!ts) return '';
  const d = new Date(String(ts).replace(' ', 'T')); const s = (Date.now() - d.getTime()) / 1000;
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

  // Portal to <body> so the panel escapes the editor's zoomed `.app` ancestor (app.css `.app{zoom:…}`),
  // which would otherwise push its right edge (the close button) off-screen (same fix as Floating.js).
  return createPortal(
    <div className="atmos-ui">
      {/* click-outside scrim — closes the panel */}
      <div aria-hidden="true" onClick={onClose}
        style={{ position: 'fixed', inset: 0, zIndex: 59, background: 'rgba(0,0,0,.28)' }} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Comments"
        className="card"
        style={{
          position: 'fixed', top: 0, right: 0, bottom: 0, width: 340, maxWidth: '96vw', zIndex: 60,
          display: 'flex', flexDirection: 'column', borderRadius: 0, borderTop: 0, borderRight: 0, borderBottom: 0,
          background: 'var(--canvas)', boxShadow: '-8px 0 24px rgba(0,0,0,.18)',
        }}
      >
      <div className="row gap2 between" style={{ padding: '14px 16px', borderBottom: '1px solid var(--hairline)', flex: 'none' }}>
        <span className="strong">Comments</span>
        <IconButton size="sm" variant="ghost" onClick={onClose} aria-label="Close comments" title="Close (Esc)"><Icon name="x" size={16} /></IconButton>
      </div>

      <div className="col gap3" style={{ flex: 1, overflowY: 'auto', padding: '14px 16px' }}>
        {comments === null ? (
          <div className="faint" style={{ fontSize: 'var(--t-sm)' }}>Loading…</div>
        ) : visible.length === 0 ? (
          <div className="faint" style={{ fontSize: 'var(--t-sm)' }}>No comments yet. Start the discussion below.</div>
        ) : (
          visible.map((c) => (
            <div key={c.id} className="card card--fill" style={{ padding: 12 }}>
              <div className="row gap2" style={{ marginBottom: 6 }}>
                <UserAvatar user={{ id: c.author?.id, name: c.author?.name, email: c.author?.email, avatar: c.author?.avatar }} size={26} />
                <span className="strong grow" style={{ fontSize: 'var(--t-sm)' }}>{c.author?.name || 'Someone'}</span>
                <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{rel(c.created_at)}</span>
              </div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text)', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{c.text}</div>
              <div className="row gap2" style={{ marginTop: 8 }}>
                <Button variant="ghost" size="sm" onClick={() => toggleResolve(c)}>{c.resolved ? 'Reopen' : 'Resolve'}</Button>
                <Button variant="danger" size="sm" onClick={() => remove(c)}>Delete</Button>
              </div>
            </div>
          ))
        )}
        {resolvedCount > 0 ? (
          <button type="button" className="faint" style={{ border: 0, background: 'none', cursor: 'pointer', fontSize: 'var(--t-xs)', textAlign: 'left' }} onClick={() => setShowResolved((v) => !v)}>
            {showResolved ? 'Hide' : 'Show'} {resolvedCount} resolved
          </button>
        ) : null}

        {backlinks.length > 0 ? (
          <div style={{ marginTop: 6, paddingTop: 12, borderTop: '1px solid var(--hairline)' }}>
            <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 6 }}>Linked from</div>
            <div className="col gap1">
              {backlinks.map((b) => (
                <button type="button" key={b.id} className="menu__item" onClick={() => onOpenPage && onOpenPage(b.id)}>
                  <span>{b.icon || '📄'}</span>
                  <span className="menu__item-t">{b.title || 'Untitled'}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div className="row gap2" style={{ padding: '12px 16px', borderTop: '1px solid var(--hairline)', flex: 'none', alignItems: 'flex-end', position: 'relative' }}>
        <textarea
          ref={taRef}
          className="input grow"
          style={{ resize: 'none', fontSize: 'var(--t-sm)', minHeight: 36 }}
          value={draft}
          placeholder="Add a comment… (@ to mention)"
          rows={1}
          onChange={onDraftChange}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } }}
        />
        <Button variant="accent" size="sm" onClick={add} disabled={!draft.trim() || busy}>{busy ? '…' : 'Comment'}</Button>
      </div>
      {mention && <MentionMenu state={mention} onPick={pickMention} onClose={() => setMention(null)} />}
      </aside>
    </div>,
    document.body
  );
}
