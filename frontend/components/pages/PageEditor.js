'use client';

/*
  PageEditor — a focused Notion-style block editor. The block ARRAY is the source of truth (the same flat
  {id,type,text,…} shape our renderer already uses); each text block is its OWN contentEditable island
  (never one editable root) so the caret stays put. Autosave is debounced + optimistic-concurrency guarded
  (rev). Tables use controlled inputs. Built per the 15-agent Notion research (no heavyweight editor core).
*/

import { useState, useEffect, useRef, useCallback, useLayoutEffect, memo } from 'react';
import { getPage, saveBlocks, updatePageMeta } from '@/lib/pagesApi';

// ── helpers ──
const uid = () => 'b_' + Math.random().toString(36).slice(2, 11) + Date.now().toString(36).slice(-3);

function getCaretOffset(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.focusNode)) return 0;
  const r = sel.getRangeAt(0).cloneRange();
  r.selectNodeContents(el);
  r.setEnd(sel.focusNode, sel.focusOffset);
  return r.toString().length;
}
function setCaret(el, offset) {
  el.focus();
  const sel = window.getSelection();
  const range = document.createRange();
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
  let acc = 0, tn;
  while ((tn = tw.nextNode())) {
    const len = tn.nodeValue.length;
    if (acc + len >= offset) {
      range.setStart(tn, Math.max(0, Math.min(len, offset - acc)));
      range.collapse(true); sel.removeAllRanges(); sel.addRange(range); return;
    }
    acc += len;
  }
  range.selectNodeContents(el); range.collapse(false); sel.removeAllRanges(); sel.addRange(range);
}

// block-type registry (slash menu + turn-into)
const TYPES = [
  { type: 'paragraph', label: 'Text', hint: 'Plain paragraph', icon: '¶' },
  { type: 'heading_1', label: 'Heading 1', hint: 'Big section heading', icon: 'H₁' },
  { type: 'heading_2', label: 'Heading 2', hint: 'Medium heading', icon: 'H₂' },
  { type: 'heading_3', label: 'Heading 3', hint: 'Small heading', icon: 'H₃' },
  { type: 'bulleted_list_item', label: 'Bulleted list', hint: 'A simple bullet', icon: '•' },
  { type: 'numbered_list_item', label: 'Numbered list', hint: 'An ordered list', icon: '1.' },
  { type: 'to_do', label: 'To-do', hint: 'A checkbox', icon: '☑' },
  { type: 'quote', label: 'Quote', hint: 'Capture a quote', icon: '"' },
  { type: 'code', label: 'Code', hint: 'A code block', icon: '</>' },
  { type: 'divider', label: 'Divider', hint: 'A visual separator', icon: '—' },
  { type: 'table', label: 'Table', hint: 'A simple table', icon: '▦' },
];
const TYPE_LABEL = Object.fromEntries(TYPES.map((t) => [t.type, t.label]));
const PLACEHOLDER = {
  paragraph: "Type '/' for commands…", heading_1: 'Heading 1', heading_2: 'Heading 2', heading_3: 'Heading 3',
  bulleted_list_item: 'List', numbered_list_item: 'List', to_do: 'To-do', quote: 'Quote', code: 'Code',
};

// ── one editable text island per block ──
const EditableText = memo(function EditableText({ block, n, onChange, onEnter, onMerge, onArrow, onSlash, registerEl }) {
  const ref = useRef(null);
  const last = useRef(block.text || '');
  useEffect(() => {
    if (ref.current) { ref.current.textContent = block.text || ''; last.current = block.text || ''; registerEl(block.id, ref.current); }
    return () => registerEl(block.id, null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (ref.current && (block.text || '') !== last.current && document.activeElement !== ref.current) {
      ref.current.textContent = block.text || ''; last.current = block.text || '';
    }
  }, [block.text]);

  const onInput = () => {
    const t = ref.current.innerText.replace(/ /g, ' ');
    last.current = t;
    onChange(block.id, { text: t });
    onSlash(t.startsWith('/') ? { id: block.id, el: ref.current, q: t.slice(1) } : null);
  };
  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const t = ref.current.innerText; const off = getCaretOffset(ref.current);
      if (t.startsWith('/')) { onSlash(null); return; }
      onEnter(block.id, t.slice(0, off), t.slice(off));
    } else if (e.key === 'Backspace') {
      if (window.getSelection().isCollapsed && getCaretOffset(ref.current) === 0) { e.preventDefault(); onMerge(block.id); }
    } else if (e.key === 'ArrowUp' && getCaretOffset(ref.current) === 0) { onArrow(block.id, -1, e);
    } else if (e.key === 'ArrowDown' && getCaretOffset(ref.current) === (ref.current.innerText || '').length) { onArrow(block.id, 1, e);
    } else if (e.key === 'Escape') { onSlash(null); }
  };
  const cls = 'pg-ce pg-ce--' + block.type;
  return (
    <div ref={ref} className={cls} contentEditable suppressContentEditableWarning spellCheck
      data-ph={n != null ? `${n}.` : (PLACEHOLDER[block.type] || '')} role="textbox"
      onInput={onInput} onKeyDown={onKeyDown} onBlur={() => onSlash(null)} />
  );
});

// ── controlled-input table (avoids the contentEditable cursor class entirely) ──
function EditableTable({ block, onChange }) {
  const header = block.header && block.header.length ? block.header : ['', ''];
  const rows = block.rows && block.rows.length ? block.rows : [['', ''], ['', '']];
  const cols = header.length;
  const fix = (r) => { const c = [...r]; while (c.length < cols) c.push(''); return c.slice(0, cols); };
  const setHeader = (ci, v) => onChange(block.id, { header: header.map((h, i) => (i === ci ? v : h)) });
  const setCell = (ri, ci, v) => onChange(block.id, { rows: rows.map((r, i) => (i === ri ? fix(r).map((c, j) => (j === ci ? v : c)) : fix(r))) });
  const addRow = () => onChange(block.id, { rows: [...rows, header.map(() => '')] });
  const addCol = () => onChange(block.id, { header: [...header, ''], rows: rows.map((r) => [...fix(r), '']) });
  const delRow = (ri) => onChange(block.id, { rows: rows.filter((_, i) => i !== ri) });
  const delCol = (ci) => cols > 1 && onChange(block.id, { header: header.filter((_, i) => i !== ci), rows: rows.map((r) => fix(r).filter((_, i) => i !== ci)) });
  return (
    <div className="pg-table-wrap">
      <table className="pg-table">
        <thead>
          <tr>
            {header.map((h, ci) => (
              <th key={ci}>
                <input value={h} placeholder={`Col ${ci + 1}`} onChange={(e) => setHeader(ci, e.target.value)} />
                {cols > 1 && <button className="pg-table-del" title="Delete column" onClick={() => delCol(ci)}>×</button>}
              </th>
            ))}
            <th className="pg-table-addcol"><button title="Add column" onClick={addCol}>+</button></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri}>
              {fix(r).map((c, ci) => (
                <td key={ci}><input value={c} onChange={(e) => setCell(ri, ci, e.target.value)} /></td>
              ))}
              <td className="pg-table-delrow"><button title="Delete row" onClick={() => delRow(ri)}>×</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="pg-table-addrow" onClick={addRow}>+ Add row</button>
    </div>
  );
}

// a block row = a hover handle (turn-into) + the type-appropriate editable element
function BlockRow({ block, n, onChange, onEnter, onMerge, onArrow, onSlash, onTurn, onDelete, registerEl }) {
  const [menu, setMenu] = useState(false);
  const text = (
    <EditableText block={block} n={n} onChange={onChange} onEnter={onEnter} onMerge={onMerge} onArrow={onArrow} onSlash={onSlash} registerEl={registerEl} />
  );
  let body;
  if (block.type === 'divider') body = <div className="pg-divider" />;
  else if (block.type === 'table') body = <EditableTable block={block} onChange={onChange} />;
  else if (block.type === 'to_do') {
    body = (
      <div className="pg-todo">
        <input type="checkbox" checked={!!block.checked} onChange={(e) => onChange(block.id, { checked: e.target.checked })} />
        <div className={`pg-todo-text${block.checked ? ' done' : ''}`}>{text}</div>
      </div>
    );
  } else if (block.type === 'bulleted_list_item') body = <div className="pg-li pg-li--bullet"><span className="pg-li-mark">•</span>{text}</div>;
  else if (block.type === 'numbered_list_item') body = <div className="pg-li pg-li--num"><span className="pg-li-mark">{n}.</span>{text}</div>;
  else if (block.type === 'quote') body = <div className="pg-quote">{text}</div>;
  else if (block.type === 'code') body = <div className="pg-code">{text}</div>;
  else body = text;

  return (
    <div className={`pg-block pg-block--${block.type}`}>
      <div className="pg-handle">
        <button className="pg-handle-btn" title="Change type / delete" onClick={() => setMenu((v) => !v)} onBlur={() => setTimeout(() => setMenu(false), 150)}>⠿</button>
        {menu && (
          <div className="pg-turn">
            <div className="pg-turn-lbl">Turn into</div>
            {TYPES.map((t) => (
              <button key={t.type} className="pg-turn-item" onMouseDown={(e) => { e.preventDefault(); onTurn(block.id, t.type); setMenu(false); }}>
                <span className="pg-turn-ic">{t.icon}</span> {t.label}
              </button>
            ))}
            <div className="pg-turn-sep" />
            <button className="pg-turn-item pg-turn-del" onMouseDown={(e) => { e.preventDefault(); onDelete(block.id); setMenu(false); }}>🗑 Delete</button>
          </div>
        )}
      </div>
      <div className="pg-block-body">{body}</div>
    </div>
  );
}

// slash menu popup
function SlashMenu({ state, onPick, onClose }) {
  const q = (state.q || '').toLowerCase();
  const items = TYPES.filter((t) => !q || t.label.toLowerCase().includes(q) || t.type.includes(q));
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  if (!items.length) return null;
  const r = state.el.getBoundingClientRect();
  return (
    <div className="pg-slash" style={{ top: r.bottom + 4, left: r.left }}>
      {items.map((t) => (
        <button key={t.type} className="pg-slash-item" onMouseDown={(e) => { e.preventDefault(); onPick(state.id, t.type); }}>
          <span className="pg-slash-ic">{t.icon}</span>
          <span className="pg-slash-main"><span className="pg-slash-lbl">{t.label}</span><span className="pg-slash-hint">{t.hint}</span></span>
        </button>
      ))}
    </div>
  );
}

const EMOJIS = ['📄', '📝', '📌', '⭐', '🚀', '💡', '🔥', '📊', '🎯', '🧠', '📁', '✅', '⚙️', '🔍', '📈', '🗂️'];

export default function PageEditor({ pid, onMeta, onDeleted }) {
  const [page, setPage] = useState(null);   // null = loading
  const [err, setErr] = useState(null);
  const [blocks, setBlocks] = useState([]);
  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState('');
  const [slash, setSlash] = useState(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [saved, setSaved] = useState('saved');   // 'saved' | 'saving' | 'error'

  const revRef = useRef(0);
  const blockEls = useRef(new Map());
  const focusAfter = useRef(null);
  const saveTimer = useRef(null);
  const pendingBlocks = useRef(null);
  const metaTimer = useRef(null);

  // load
  useEffect(() => {
    let live = true;
    setPage(null); setErr(null); setSlash(null);
    getPage(pid).then((p) => {
      if (!live) return;
      setPage(p); setBlocks(p.blocks && p.blocks.length ? p.blocks : [{ id: uid(), type: 'paragraph', text: '' }]);
      setTitle(p.title || ''); setIcon(p.icon || ''); revRef.current = p.rev || 0; setSaved('saved');
    }).catch((e) => { if (live) setErr(e.message || 'Could not load the page'); });
    return () => { live = false; };
  }, [pid]);

  // focus management after structural ops (runs after the child text-sync effects — bottom-up)
  useLayoutEffect(() => {
    if (focusAfter.current) {
      const { id, caret } = focusAfter.current;
      const el = blockEls.current.get(id);
      if (el) { el.focus(); setCaret(el, caret != null ? caret : (el.innerText || '').length); }
      focusAfter.current = null;
    }
  });

  const registerEl = useCallback((id, el) => { if (el) blockEls.current.set(id, el); else blockEls.current.delete(id); }, []);

  // ── autosave (debounced, optimistic-concurrency) ──
  const flush = useCallback(async () => {
    const toSave = pendingBlocks.current;
    if (!toSave) return;
    pendingBlocks.current = null;
    setSaved('saving');
    try {
      const res = await saveBlocks(pid, toSave, revRef.current);
      if (res?.conflict) {            // a newer write won — reload to reconcile (rare; single-user)
        revRef.current = res.rev; setBlocks(res.blocks || []); setSaved('saved');
      } else if (res?.ok) {
        revRef.current = res.rev; setSaved('saved');
      } else setSaved('error');
    } catch { setSaved('error'); }
  }, [pid]);

  const queueSave = useCallback((next) => {
    pendingBlocks.current = next;
    setSaved('saving');
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 350);
  }, [flush]);

  // flush on unmount / page switch
  useEffect(() => () => { clearTimeout(saveTimer.current); if (pendingBlocks.current) flush(); }, [flush]);

  // commit a new blocks array → state + queue save
  const commit = useCallback((updater) => {
    setBlocks((prev) => { const next = typeof updater === 'function' ? updater(prev) : updater; queueSave(next); return next; });
  }, [queueSave]);

  // ── block ops ──
  const onChange = useCallback((id, patch) => {
    commit((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }, [commit]);

  const onEnter = useCallback((id, before, after) => {
    commit((prev) => {
      const i = prev.findIndex((b) => b.id === id);
      if (i < 0) return prev;
      const cur = prev[i];
      const carry = ['bulleted_list_item', 'numbered_list_item', 'to_do'].includes(cur.type);
      // empty list/to-do + Enter → exit the list (become a paragraph), don't create another item
      if (carry && !before && !after) {
        focusAfter.current = { id, caret: 0 };
        return prev.map((b) => (b.id === id ? { ...b, type: 'paragraph' } : b));
      }
      const nb = { id: uid(), type: carry ? cur.type : 'paragraph', text: after };
      if (nb.type === 'to_do') nb.checked = false;
      const arr = [...prev];
      arr[i] = { ...cur, text: before };
      arr.splice(i + 1, 0, nb);
      focusAfter.current = { id: nb.id, caret: 0 };
      return arr;
    });
  }, [commit]);

  const onMerge = useCallback((id) => {
    commit((prev) => {
      const i = prev.findIndex((b) => b.id === id);
      if (i <= 0) return prev;
      const prevB = prev[i - 1];
      if (prevB.type === 'divider' || prevB.type === 'table') {   // can't merge text into these → delete them
        focusAfter.current = { id, caret: 0 };
        return prev.filter((_, j) => j !== i - 1);
      }
      const joinAt = (prevB.text || '').length;
      const arr = [...prev];
      arr[i - 1] = { ...prevB, text: (prevB.text || '') + (prev[i].text || '') };
      arr.splice(i, 1);
      focusAfter.current = { id: prevB.id, caret: joinAt };
      return arr;
    });
  }, [commit]);

  const onArrow = useCallback((id, dir) => {
    const i = blocks.findIndex((b) => b.id === id);
    const t = blocks[i + dir];
    if (t) { const el = blockEls.current.get(t.id); if (el) { el.focus(); setCaret(el, dir < 0 ? (el.innerText || '').length : 0); } }
  }, [blocks]);

  const onTurn = useCallback((id, type) => {
    commit((prev) => prev.map((b) => {
      if (b.id !== id) return b;
      if (type === 'table') return { id: b.id, type, header: ['', ''], rows: [['', ''], ['', '']] };
      if (type === 'divider') return { id: b.id, type };
      const nb = { id: b.id, type, text: b.text || '' };
      if (type === 'to_do') nb.checked = false;
      if (type === 'code') nb.language = '';
      return nb;
    }));
    if (type !== 'divider' && type !== 'table') setTimeout(() => { const el = blockEls.current.get(id); if (el) setCaret(el, (el.innerText || '').length); }, 0);
  }, [commit]);

  const onDelete = useCallback((id) => {
    commit((prev) => {
      if (prev.length <= 1) return [{ id: uid(), type: 'paragraph', text: '' }];
      const i = prev.findIndex((b) => b.id === id);
      const focusId = (prev[i - 1] || prev[i + 1] || {}).id;
      if (focusId) focusAfter.current = { id: focusId, caret: null };
      return prev.filter((b) => b.id !== id);
    });
  }, [commit]);

  // slash menu pick
  const onSlashPick = useCallback((id, type) => {
    setSlash(null);
    if (type === 'table') { commit((prev) => prev.map((b) => (b.id === id ? { id, type, header: ['', ''], rows: [['', ''], ['', '']] } : b))); return; }
    if (type === 'divider') {
      commit((prev) => {
        const i = prev.findIndex((b) => b.id === id);
        const para = { id: uid(), type: 'paragraph', text: '' };
        focusAfter.current = { id: para.id, caret: 0 };
        const arr = prev.map((b) => (b.id === id ? { id, type: 'divider' } : b));
        arr.splice(i + 1, 0, para);
        return arr;
      });
      return;
    }
    commit((prev) => prev.map((b) => (b.id === id ? { ...b, type, text: '', ...(type === 'to_do' ? { checked: false } : {}) } : b)));
    setTimeout(() => { const el = blockEls.current.get(id); if (el) { el.textContent = ''; setCaret(el, 0); } }, 0);
  }, [commit]);

  // append a new paragraph at the end (the "click empty space to add" affordance)
  const addAtEnd = useCallback(() => {
    const nb = { id: uid(), type: 'paragraph', text: '' };
    focusAfter.current = { id: nb.id, caret: 0 };
    commit((prev) => [...prev, nb]);
  }, [commit]);

  // ── title / icon meta autosave ──
  const saveMeta = useCallback((patch) => {
    clearTimeout(metaTimer.current);
    metaTimer.current = setTimeout(() => {
      updatePageMeta(pid, patch).then((p) => onMeta && onMeta(p)).catch(() => {});
    }, 400);
  }, [pid, onMeta]);

  if (err) return <div className="pg-editor"><div className="pg-err" role="alert">{err}</div></div>;
  if (!page) return <div className="pg-editor"><div className="pg-skel pg-skel--title" />{[...Array(4)].map((_, i) => <div key={i} className="pg-skel" />)}</div>;

  let numCount = 0;
  return (
    <div className="pg-editor">
      <div className="pg-saving">{saved === 'saving' ? 'Saving…' : saved === 'error' ? 'Save failed' : 'Saved'}</div>
      <div className="pg-doc">
        <div className="pg-titlebar">
          <button className="pg-icon" onClick={() => setEmojiOpen((v) => !v)} title="Page icon">{icon || '📄'}</button>
          {emojiOpen && (
            <div className="pg-emoji" onMouseLeave={() => setEmojiOpen(false)}>
              {EMOJIS.map((e) => <button key={e} onClick={() => { setIcon(e); setEmojiOpen(false); saveMeta({ icon: e }); }}>{e}</button>)}
            </div>
          )}
        </div>
        <input className="pg-title" value={title} placeholder="Untitled"
          onChange={(e) => { setTitle(e.target.value); saveMeta({ title: e.target.value }); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const el = blockEls.current.get(blocks[0]?.id); if (el) el.focus(); } }} />

        <div className="pg-blocks">
          {blocks.map((b) => {
            if (b.type === 'numbered_list_item') numCount += 1; else numCount = 0;
            return (
              <BlockRow key={b.id} block={b} n={b.type === 'numbered_list_item' ? numCount : null}
                onChange={onChange} onEnter={onEnter} onMerge={onMerge} onArrow={onArrow}
                onSlash={setSlash} onTurn={onTurn} onDelete={onDelete} registerEl={registerEl} />
            );
          })}
        </div>
        <div className="pg-addspace" onClick={addAtEnd} title="Click to add a block">+ Add a block</div>
      </div>
      {slash && <SlashMenu state={slash} onPick={onSlashPick} onClose={() => setSlash(null)} />}
    </div>
  );
}
