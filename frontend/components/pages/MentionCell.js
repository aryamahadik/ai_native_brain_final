'use client';

/* MentionCell — a single-line contentEditable cell with @-mention that renders mentions as avatar CHIPS
   (same look as the page blocks). Drop-in for database/table text cells. value/onChange(string). The
   stored value stays PLAIN "@Name" text; chips are re-derived on render by matching workspace members. */
import { useRef, useEffect, useState } from 'react';
import MentionMenu, { loadMembers, cachedMembers } from './MentionMenu';
import { renderInto, caretOffset, setCaret } from './mentionRender';

export default function MentionCell({ value, onChange, className = '', style, placeholder = '' }) {
  const ref = useRef(null);
  const last = useRef(value || '');
  const [members, setMembers] = useState(cachedMembers());
  const [mention, setMention] = useState(null);

  useEffect(() => { let live = true; loadMembers().then((m) => { if (live) setMembers(m); }); return () => { live = false; }; }, []);
  useEffect(() => { if (ref.current) { renderInto(ref.current, value || '', members); last.current = value || ''; } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ref.current && (value || '') !== last.current && document.activeElement !== ref.current) { renderInto(ref.current, value || '', members); last.current = value || ''; } }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ref.current && document.activeElement !== ref.current) renderInto(ref.current, value || '', members); }, [members]); // eslint-disable-line react-hooks/exhaustive-deps

  const detect = () => {
    const t = ref.current.textContent; const off = caretOffset(ref.current);
    const m = t.slice(0, off).match(/(?:^|\s)@([\p{L}\p{N}_.'-]*)$/u);
    if (m) {
      let rect = null; const sel = window.getSelection();
      if (sel && sel.rangeCount) { const rr = sel.getRangeAt(0).getBoundingClientRect(); if (rr && (rr.left || rr.top)) rect = { bottom: rr.bottom, left: rr.left }; }
      if (!rect) { const er = ref.current.getBoundingClientRect(); rect = { bottom: er.bottom, left: er.left }; }
      setMention({ q: m[1], at: off, start: off - m[1].length - 1, rect });
    } else setMention(null);
  };
  const onInput = () => { const t = ref.current.textContent; last.current = t; onChange(t); detect(); };
  // insert OUTSIDE the setState updater (StrictMode double-invokes updaters → would dup the name)
  const pick = (member) => {
    const mm = mention;
    if (mm && ref.current) {
      const el = ref.current; const t = el.textContent;
      const start = Math.max(0, Math.min(mm.start, t.length)); const at = Math.max(start, Math.min(mm.at, t.length));
      const ins = `@${member.name} `; const nt = t.slice(0, start) + ins + t.slice(at);
      last.current = nt; onChange(nt); renderInto(el, nt, members.length ? members : [member]); setCaret(el, start + ins.length);
    }
    setMention(null);
  };

  return (
    <>
      <div ref={ref} contentEditable suppressContentEditableWarning role="textbox"
        className={className} style={style}
        data-ph={placeholder} spellCheck
        onInput={onInput}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') setMention(null); }}
        onBlur={() => setTimeout(() => setMention(null), 120)} />
      {mention && <MentionMenu state={mention} onPick={pick} onClose={() => setMention(null)} />}
    </>
  );
}
