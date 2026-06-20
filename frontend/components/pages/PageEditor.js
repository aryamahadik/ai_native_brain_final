'use client';

/*
  PageEditor — a Notion-grade block editor. The block ARRAY is the source of truth (flat {id,type,text,…}
  + depth for nesting); each text block is its OWN contentEditable island (caret-safe). Features: markdown
  auto-format (# , - , 1. , [] , > , ```), inline bold/italic/code (Cmd+B/I/E + a selection toolbar), slash
  menu, turn-into, block actions (duplicate / move / color / delete), list & toggle nesting (Tab), drag-to-
  reorder, callout / toggle / image / bookmark / table blocks, cover + icon. Debounced, OCC-guarded autosave.
*/

import { useState, useEffect, useRef, useCallback, useLayoutEffect, memo } from 'react';
import { getPage, saveBlocks, updatePageMeta, uploadPageDoc } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import PageDatabase from './PageDatabase';
import EmbedBlock from './EmbedBlock';

// ── caret / selection helpers ──
const uid = () => 'b_' + Math.random().toString(36).slice(2, 11) + Date.now().toString(36).slice(-3);
function caretOffset(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.focusNode)) return 0;
  const r = sel.getRangeAt(0).cloneRange(); r.selectNodeContents(el); r.setEnd(sel.focusNode, sel.focusOffset);
  return r.toString().length;
}
function selRange(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return null;
  const r = sel.getRangeAt(0);
  const a = r.cloneRange(); a.selectNodeContents(el); a.setEnd(r.startContainer, r.startOffset);
  const b = r.cloneRange(); b.selectNodeContents(el); b.setEnd(r.endContainer, r.endOffset);
  return { start: a.toString().length, end: b.toString().length };
}
function setCaret(el, offset) {
  el.focus();
  const sel = window.getSelection(); const range = document.createRange();
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null); let acc = 0, tn;
  while ((tn = tw.nextNode())) {
    const len = tn.nodeValue.length;
    if (acc + len >= offset) { range.setStart(tn, Math.max(0, Math.min(len, offset - acc))); range.collapse(true); sel.removeAllRanges(); sel.addRange(range); return; }
    acc += len;
  }
  range.selectNodeContents(el); range.collapse(false); sel.removeAllRanges(); sel.addRange(range);
}

// ── block-type registry (slash menu + turn-into) ──
const TYPES = [
  { type: 'paragraph', label: 'Text', hint: 'Plain paragraph', icon: '¶' },
  { type: 'heading_1', label: 'Heading 1', hint: 'Big section heading', icon: 'H₁' },
  { type: 'heading_2', label: 'Heading 2', hint: 'Medium heading', icon: 'H₂' },
  { type: 'heading_3', label: 'Heading 3', hint: 'Small heading', icon: 'H₃' },
  { type: 'bulleted_list_item', label: 'Bulleted list', hint: 'A simple bullet', icon: '•' },
  { type: 'numbered_list_item', label: 'Numbered list', hint: 'An ordered list', icon: '1.' },
  { type: 'to_do', label: 'To-do', hint: 'A checkbox', icon: '☑' },
  { type: 'toggle', label: 'Toggle list', hint: 'Collapsible content', icon: '▸' },
  { type: 'quote', label: 'Quote', hint: 'Capture a quote', icon: '"' },
  { type: 'callout', label: 'Callout', hint: 'Make it stand out', icon: '💡' },
  { type: 'code', label: 'Code', hint: 'A code block', icon: '</>' },
  { type: 'database', label: 'Database', hint: 'Table with typed properties', icon: '🗃' },
  { type: 'table', label: 'Table', hint: 'A simple table', icon: '▦' },
  { type: 'image', label: 'Image', hint: 'Embed by URL', icon: '🖼' },
  { type: 'bookmark', label: 'Bookmark', hint: 'A link card', icon: '🔖' },
  { type: 'divider', label: 'Divider', hint: 'A visual separator', icon: '—' },
];
const PLACEHOLDER = {
  paragraph: "Type '/' for commands…", heading_1: 'Heading 1', heading_2: 'Heading 2', heading_3: 'Heading 3',
  bulleted_list_item: 'List', numbered_list_item: 'List', to_do: 'To-do', toggle: 'Toggle', quote: 'Quote',
  callout: 'Callout', code: 'Code',
};
const COLORS = [
  { key: '', label: 'Default', sw: 'var(--ink)' }, { key: 'gray', label: 'Gray', sw: '#8a8478' },
  { key: 'brown', label: 'Brown', sw: '#9b6b43' }, { key: 'red', label: 'Red', sw: '#c0492b' },
  { key: 'orange', label: 'Orange', sw: '#b8742f' }, { key: 'yellow', label: 'Yellow', sw: '#b8862f' },
  { key: 'green', label: 'Green', sw: '#2f9e6b' }, { key: 'blue', label: 'Blue', sw: '#3b7dd8' },
  { key: 'purple', label: 'Purple', sw: '#7a5bd8' }, { key: 'pink', label: 'Pink', sw: '#c0568f' },
];
const COLOR_HEX = { gray: '#8a8478', brown: '#9b6b43', red: '#c0492b', orange: '#b8742f', yellow: '#b8862f', green: '#2f9e6b', blue: '#3b7dd8', purple: '#7a5bd8', pink: '#c0568f' };

// markdown shortcuts at block start → {type, extra}
function mdShortcut(text) {
  const m = {
    '# ': { type: 'heading_1' }, '## ': { type: 'heading_2' }, '### ': { type: 'heading_3' },
    '- ': { type: 'bulleted_list_item' }, '* ': { type: 'bulleted_list_item' }, '+ ': { type: 'bulleted_list_item' },
    '[] ': { type: 'to_do' }, '[ ] ': { type: 'to_do' }, '[x] ': { type: 'to_do', checked: true },
    '> ': { type: 'quote' }, '" ': { type: 'quote' }, '``` ': { type: 'code' }, '/ ': null,
  };
  for (const k of Object.keys(m)) if (text === k && m[k]) return { prefix: k, ...m[k] };
  if (/^\d+\.\s$/.test(text)) return { prefix: text, type: 'numbered_list_item' };
  return null;
}

// ── one editable text island per block ──
const EditableText = memo(function EditableText({ block, n, ph, onChange, onEnter, onMerge, onArrow, onSlash, onIndent, onMd, onSelToolbar, registerEl }) {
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

  const wrap = (mark) => {
    const r = selRange(ref.current); if (!r) return;
    const t = ref.current.innerText;
    if (r.start === r.end) { const nt = t.slice(0, r.start) + mark + mark + t.slice(r.start); ref.current.textContent = nt; last.current = nt; onChange(block.id, { text: nt }); setCaret(ref.current, r.start + mark.length); }
    else { const nt = t.slice(0, r.start) + mark + t.slice(r.start, r.end) + mark + t.slice(r.end); ref.current.textContent = nt; last.current = nt; onChange(block.id, { text: nt }); setCaret(ref.current, r.end + mark.length * 2); }
  };

  const onInput = () => {
    const t = ref.current.innerText;
    const sc = mdShortcut(t);
    if (sc) { onMd(block.id, sc); onSlash(null); return; }   // markdown auto-format
    last.current = t; onChange(block.id, { text: t });
    onSlash(t.startsWith('/') ? { id: block.id, el: ref.current, q: t.slice(1) } : null);
  };
  const onKeyDown = (e) => {
    const meta = e.metaKey || e.ctrlKey;
    if (meta && (e.key === 'b' || e.key === 'i' || e.key === 'e')) { e.preventDefault(); wrap(e.key === 'b' ? '**' : e.key === 'i' ? '*' : '`'); return; }
    if (e.key === 'Tab') { e.preventDefault(); onIndent(block.id, e.shiftKey ? -1 : 1); return; }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault(); const t = ref.current.innerText; const off = caretOffset(ref.current);
      if (t.startsWith('/')) { onSlash(null); return; }
      onEnter(block.id, t.slice(0, off), t.slice(off));
    } else if (e.key === 'Backspace') {
      if (window.getSelection().isCollapsed && caretOffset(ref.current) === 0) { e.preventDefault(); onMerge(block.id); }
    } else if (e.key === 'ArrowUp' && caretOffset(ref.current) === 0) { onArrow(block.id, -1);
    } else if (e.key === 'ArrowDown' && caretOffset(ref.current) === (ref.current.innerText || '').length) { onArrow(block.id, 1);
    } else if (e.key === 'Escape') { onSlash(null); }
  };
  const color = block.color && COLOR_HEX[block.color];
  return (
    <div ref={ref} className={`pg-ce pg-ce--${block.type}`} contentEditable suppressContentEditableWarning spellCheck
      data-ph={n != null ? `${n}.` : (ph || PLACEHOLDER[block.type] || '')} role="textbox" style={color ? { color } : undefined}
      onInput={onInput} onKeyDown={onKeyDown} onMouseUp={() => onSelToolbar(block.id, ref.current)}
      onBlur={() => { onSlash(null); }} />
  );
});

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
        <thead><tr>
          {header.map((h, ci) => (<th key={ci}><input value={h} placeholder={`Col ${ci + 1}`} onChange={(e) => setHeader(ci, e.target.value)} />{cols > 1 && <button className="pg-table-del" title="Delete column" onClick={() => delCol(ci)}>×</button>}</th>))}
          <th className="pg-table-addcol"><button title="Add column" onClick={addCol}>+</button></th>
        </tr></thead>
        <tbody>
          {rows.map((r, ri) => (<tr key={ri}>{fix(r).map((c, ci) => (<td key={ci}><input value={c} onChange={(e) => setCell(ri, ci, e.target.value)} /></td>))}<td className="pg-table-delrow"><button title="Delete row" onClick={() => delRow(ri)}>×</button></td></tr>))}
        </tbody>
      </table>
      <button className="pg-table-addrow" onClick={addRow}>+ Add row</button>
    </div>
  );
}

function MediaBlock({ block, onChange }) {
  const [editing, setEditing] = useState(!block.url);
  const [val, setVal] = useState(block.url || '');
  if (editing) {
    return (
      <div className="pg-media-edit">
        <input className="pg-media-input" autoFocus value={val} placeholder={block.type === 'image' ? 'Paste an image URL…' : 'Paste a link…'}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { onChange(block.id, block.type === 'image' ? { url: val } : { url: val, title: val }); setEditing(false); } if (e.key === 'Escape') setEditing(false); }} />
        <button className="pg-media-btn" onClick={() => { onChange(block.id, block.type === 'image' ? { url: val } : { url: val, title: val }); setEditing(false); }}>Embed</button>
      </div>
    );
  }
  if (block.type === 'image') {
    return (
      <figure className="pg-img">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={block.url} alt={block.caption || ''} onClick={() => setEditing(true)} onError={(e) => { e.currentTarget.style.opacity = 0.4; }} />
        <figcaption><input value={block.caption || ''} placeholder="Add a caption…" onChange={(e) => onChange(block.id, { caption: e.target.value })} /></figcaption>
      </figure>
    );
  }
  let host = block.url; try { host = new URL(block.url).hostname.replace('www.', ''); } catch { /* keep */ }
  return (
    <a className="pg-bookmark" href={block.url} target="_blank" rel="noreferrer" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); setEditing(true); }}>
      <span className="pg-bookmark-title">{block.title || block.url}</span>
      <span className="pg-bookmark-host">{host}</span>
    </a>
  );
}

function BlockRow({ block, n, ph, drag, onChange, onEnter, onMerge, onArrow, onSlash, onIndent, onMd, onSelToolbar, onAction, onToggleCollapse, registerEl, canvas }) {
  const [menu, setMenu] = useState(null);   // null | 'main' | 'turn' | 'color'
  const text = <EditableText block={block} n={n} ph={ph} onChange={onChange} onEnter={onEnter} onMerge={onMerge} onArrow={onArrow} onSlash={onSlash} onIndent={onIndent} onMd={onMd} onSelToolbar={onSelToolbar} registerEl={registerEl} />;
  let body;
  if (block.type === 'divider') body = <div className="pg-divider" />;
  else if (block.type === 'database') body = <PageDatabase block={block} onChange={onChange} />;
  else if (block.type === 'embed') body = <EmbedBlock block={block} onChange={onChange} />;
  else if (block.type === 'table') body = <EditableTable block={block} onChange={onChange} />;
  else if (block.type === 'image' || block.type === 'bookmark') body = <MediaBlock block={block} onChange={onChange} />;
  else if (block.type === 'to_do') body = <div className="pg-todo"><input type="checkbox" checked={!!block.checked} onChange={(e) => onChange(block.id, { checked: e.target.checked })} /><div className={`pg-todo-text${block.checked ? ' done' : ''}`}>{text}</div></div>;
  else if (block.type === 'toggle') body = <div className="pg-toggle"><button className={`pg-toggle-tri${block.collapsed ? '' : ' open'}`} onClick={() => onToggleCollapse(block.id)} aria-label="Toggle">▸</button><div className="pg-toggle-text">{text}</div></div>;
  else if (block.type === 'callout') body = <div className="pg-callout" style={block.color && COLOR_HEX[block.color] ? { borderColor: `${COLOR_HEX[block.color]}55`, background: `${COLOR_HEX[block.color]}12` } : undefined}><button className="pg-callout-ic" onClick={() => onChange(block.id, { icon: nextIcon(block.icon) })} title="Change icon">{block.icon || '💡'}</button><div className="pg-callout-text">{text}</div></div>;
  else if (block.type === 'bulleted_list_item') body = <div className="pg-li"><span className="pg-li-mark">•</span>{text}</div>;
  else if (block.type === 'numbered_list_item') body = <div className="pg-li"><span className="pg-li-mark">{n}.</span>{text}</div>;
  else if (block.type === 'quote') body = <div className="pg-quote">{text}</div>;
  else if (block.type === 'code') body = <div className="pg-code">{text}</div>;
  else body = text;

  const pad = (block.depth || 0) * 24;
  return (
    <div className={`pg-block pg-block--${block.type}`} style={pad && !canvas ? { marginLeft: pad } : undefined}
      draggable={!canvas && drag.dragId === block.id}
      onDragOver={canvas ? undefined : (e) => { e.preventDefault(); drag.onOver(block.id); }}
      onDrop={canvas ? undefined : (e) => { e.preventDefault(); drag.onDrop(block.id); }}>
      <div className="pg-gutter">
        <button className="pg-add" title="Add block below" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'add'); }}>+</button>
        <button className="pg-handle-btn" title={canvas ? 'Block actions' : 'Drag to move · click for actions'}
          onMouseDown={() => { if (!canvas) drag.setDragId(block.id); }} onMouseUp={() => { if (!canvas) drag.setDragId(null); }}
          onClick={() => setMenu((m) => (m ? null : 'main'))} onBlur={() => setTimeout(() => setMenu(null), 160)}>⠿</button>
        {menu && (
          <div className="pg-menu">
            {menu === 'main' && (<>
              <button className="pg-menu-item" onMouseDown={(e) => { e.preventDefault(); setMenu('turn'); }}><span className="pg-menu-ic">⇄</span> Turn into <span className="pg-menu-arr">›</span></button>
              <button className="pg-menu-item" onMouseDown={(e) => { e.preventDefault(); setMenu('color'); }}><span className="pg-menu-ic">A</span> Color <span className="pg-menu-arr">›</span></button>
              <div className="pg-menu-sep" />
              <button className="pg-menu-item" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'duplicate'); setMenu(null); }}><span className="pg-menu-ic">⧉</span> Duplicate</button>
              <button className="pg-menu-item" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'up'); setMenu(null); }}><span className="pg-menu-ic">↑</span> Move up</button>
              <button className="pg-menu-item" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'down'); setMenu(null); }}><span className="pg-menu-ic">↓</span> Move down</button>
              <div className="pg-menu-sep" />
              <button className="pg-menu-item pg-menu-del" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'delete'); setMenu(null); }}><span className="pg-menu-ic">🗑</span> Delete</button>
            </>)}
            {menu === 'turn' && TYPES.map((t) => (<button key={t.type} className="pg-menu-item" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'turn', t.type); setMenu(null); }}><span className="pg-menu-ic">{t.icon}</span> {t.label}</button>))}
            {menu === 'color' && COLORS.map((c) => (<button key={c.key} className="pg-menu-item" onMouseDown={(e) => { e.preventDefault(); onChange(block.id, { color: c.key }); setMenu(null); }}><span className="pg-menu-sw" style={{ background: c.sw }} /> {c.label}</button>))}
          </div>
        )}
      </div>
      <div className="pg-block-body">{body}</div>
    </div>
  );
}

const ICONS = ['💡', '⚠️', '✅', '📌', 'ℹ️', '🔥', '⭐', '❓', '📝', '🚀'];
const nextIcon = (cur) => ICONS[(ICONS.indexOf(cur) + 1) % ICONS.length];

// ── FREE CANVAS layout — drag blocks ANYWHERE (x/y), resize width. Reuses BlockRow (canvas mode) so all
// editing / slash / turn-into / actions keep working; blocks are absolutely positioned cards on a canvas. ──
const CANVAS_NOOP_DRAG = { dragId: null, setDragId() {}, onOver() {}, onDrop() {} };
function CanvasLayout({ blocks, onChange, handlers }) {
  const canvasRef = useRef(null);
  const [drag, setDrag] = useState(null);   // { id, x, y, w } live during a move/resize
  const info = useRef(null);

  const begin = (e, b, mode) => {
    e.preventDefault(); e.stopPropagation();
    const rect = canvasRef.current.getBoundingClientRect();
    const x = b.x || 0, y = b.y || 0, w = b.w || 640;
    info.current = mode === 'move'
      ? { id: b.id, mode, offX: e.clientX - rect.left - x, offY: e.clientY - rect.top - y, x, y, w }
      : { id: b.id, mode, startX: e.clientX, w0: w, x, y, w };
    setDrag({ id: b.id, x, y, w });
    window.addEventListener('pointermove', onPM);
    window.addEventListener('pointerup', endPM);
  };
  const onPM = (e) => {
    const i = info.current; if (!i || !canvasRef.current) return;
    if (i.mode === 'move') {
      const rect = canvasRef.current.getBoundingClientRect();
      i.x = Math.max(0, Math.round((e.clientX - rect.left - i.offX) / 8) * 8);
      i.y = Math.max(0, Math.round((e.clientY - rect.top - i.offY) / 8) * 8);
    } else {
      i.w = Math.max(180, Math.min(1600, Math.round((i.w0 + (e.clientX - i.startX)) / 8) * 8));
    }
    setDrag({ id: i.id, x: i.x, y: i.y, w: i.w });
  };
  const endPM = () => {
    window.removeEventListener('pointermove', onPM);
    window.removeEventListener('pointerup', endPM);
    const i = info.current; info.current = null;
    if (i) onChange(i.id, i.mode === 'move' ? { x: i.x, y: i.y } : { w: i.w });
    setDrag(null);
  };

  let minH = 420;
  for (const b of blocks) { const y = (drag && drag.id === b.id ? drag.y : b.y) || 0; minH = Math.max(minH, y + 240); }

  return (
    <div className="pg-canvas" ref={canvasRef} style={{ minHeight: minH }}>
      {blocks.map((b) => {
        const live = drag && drag.id === b.id ? drag : null;
        const x = live ? live.x : (b.x || 0), y = live ? live.y : (b.y || 0), w = live ? live.w : (b.w || 640);
        return (
          <div key={b.id} className={`pg-cblock${live ? ' dragging' : ''}`} style={{ left: x, top: y, width: w }}>
            <button className="pg-cgrip" onPointerDown={(e) => begin(e, b, 'move')} title="Drag to move anywhere">⠿</button>
            <BlockRow block={b} n={null} canvas drag={CANVAS_NOOP_DRAG} onChange={onChange} {...handlers} />
            <span className="pg-cresize" onPointerDown={(e) => begin(e, b, 'resize')} title="Drag to resize width" />
          </div>
        );
      })}
    </div>
  );
}

function SlashMenu({ state, onPick, onClose }) {
  const q = (state.q || '').toLowerCase();
  const items = TYPES.filter((t) => !q || t.label.toLowerCase().includes(q) || t.type.includes(q));
  useEffect(() => { const h = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  if (!items.length) return null;
  const r = state.el.getBoundingClientRect();
  return (
    <div className="pg-slash" style={{ top: Math.min(r.bottom + 4, window.innerHeight - 320), left: r.left }}>
      {items.map((t) => (<button key={t.type} className="pg-slash-item" onMouseDown={(e) => { e.preventDefault(); onPick(state.id, t.type); }}><span className="pg-slash-ic">{t.icon}</span><span className="pg-slash-main"><span className="pg-slash-lbl">{t.label}</span><span className="pg-slash-hint">{t.hint}</span></span></button>))}
    </div>
  );
}

function SelToolbar({ tb, onMark }) {
  if (!tb) return null;
  return (
    <div className="pg-seltb" style={{ top: tb.top, left: tb.left }}>
      <button onMouseDown={(e) => { e.preventDefault(); onMark('**'); }}><b>B</b></button>
      <button onMouseDown={(e) => { e.preventDefault(); onMark('*'); }}><i>i</i></button>
      <button onMouseDown={(e) => { e.preventDefault(); onMark('`'); }} style={{ fontFamily: 'var(--font-mono)' }}>{'<>'}</button>
    </div>
  );
}

const EMOJIS = ['📄', '📝', '📌', '⭐', '🚀', '💡', '🔥', '📊', '🎯', '🧠', '📁', '✅', '⚙️', '🔍', '📈', '🗂️'];

export default function PageEditor({ pid, onMeta }) {
  const [page, setPage] = useState(null);
  const [err, setErr] = useState(null);
  const [blocks, setBlocks] = useState([]);
  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState('');
  const [cover, setCover] = useState('');
  const [slash, setSlash] = useState(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [coverEdit, setCoverEdit] = useState(false);
  const [saved, setSaved] = useState('saved');
  const [tb, setTb] = useState(null);   // selection toolbar
  const [dragId, setDragId] = useState(null);
  const [visibility, setVisibility] = useState('public');
  const [layout, setLayout] = useState('flow');   // 'flow' (linear) | 'canvas' (free positioning)
  const [importing, setImporting] = useState(false);
  const overId = useRef(null);
  const importRef = useRef(null);
  const layoutRef = useRef('flow');

  const revRef = useRef(0);
  const blockEls = useRef(new Map());
  const focusAfter = useRef(null);
  const saveTimer = useRef(null);
  const pendingBlocks = useRef(null);
  const metaTimer = useRef(null);

  useEffect(() => {
    let live = true; setPage(null); setErr(null); setSlash(null); setTb(null);
    getPage(pid).then((p) => {
      if (!live) return;
      setPage(p); setBlocks(p.blocks && p.blocks.length ? p.blocks : [{ id: uid(), type: 'paragraph', text: '' }]);
      setTitle(p.title || ''); setIcon(p.icon || ''); setCover(p.cover || ''); setVisibility(p.visibility || 'public');
      setLayout(p.layout || 'flow'); layoutRef.current = p.layout || 'flow';
      revRef.current = p.rev || 0; setSaved('saved');
    }).catch((e) => { if (live) setErr(e.message || 'Could not load the page'); });
    return () => { live = false; };
  }, [pid]);

  useLayoutEffect(() => {
    if (focusAfter.current) {
      const { id, caret } = focusAfter.current; const el = blockEls.current.get(id);
      if (el) { el.focus(); setCaret(el, caret != null ? caret : (el.innerText || '').length); }
      focusAfter.current = null;
    }
  });
  const registerEl = useCallback((id, el) => { if (el) blockEls.current.set(id, el); else blockEls.current.delete(id); }, []);

  const flush = useCallback(async () => {
    const toSave = pendingBlocks.current; if (!toSave) return; pendingBlocks.current = null; setSaved('saving');
    try {
      const res = await saveBlocks(pid, toSave, revRef.current);
      if (res?.conflict) { revRef.current = res.rev; setBlocks(res.blocks || []); setSaved('saved'); }
      else if (res?.ok) { revRef.current = res.rev; setSaved('saved'); }
      else setSaved('error');
    } catch { setSaved('error'); }
  }, [pid]);
  const queueSave = useCallback((next) => { pendingBlocks.current = next; setSaved('saving'); clearTimeout(saveTimer.current); saveTimer.current = setTimeout(flush, 350); }, [flush]);
  useEffect(() => () => { clearTimeout(saveTimer.current); if (pendingBlocks.current) flush(); }, [flush]);
  // CANVAS mode: every block must have x/y/w. Any block missing a position (new inserts, or all blocks the
  // first time you switch to canvas) is stacked below the lowest positioned one — so nothing piles at 0,0.
  const withCanvasPositions = useCallback((arr) => {
    let maxY = 0;
    for (const b of arr) if (typeof b.y === 'number') maxY = Math.max(maxY, b.y + 64);
    let cursor = maxY;
    return arr.map((b) => {
      if (typeof b.x === 'number' && typeof b.y === 'number') return (typeof b.w === 'number' ? b : { ...b, w: 640 });
      const placed = { ...b, x: 64, y: cursor, w: b.w || 640 };
      cursor += 72;
      return placed;
    });
  }, []);
  const commit = useCallback((updater) => {
    setBlocks((prev) => {
      let next = typeof updater === 'function' ? updater(prev) : updater;
      if (layoutRef.current === 'canvas') next = withCanvasPositions(next);
      queueSave(next); return next;
    });
  }, [queueSave, withCanvasPositions]);

  const setPageLayout = useCallback((mode) => {
    layoutRef.current = mode; setLayout(mode);
    updatePageMeta(pid, { layout: mode }).then((p) => onMeta && onMeta(p)).catch(() => {});
    commit((prev) => prev.slice());   // re-commit → blocks get positions on switch to canvas
  }, [commit, pid, onMeta]);

  const onChange = useCallback((id, patch) => commit((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b))), [commit]);

  const onMd = useCallback((id, sc) => {   // markdown auto-format
    commit((prev) => prev.map((b) => {
      if (b.id !== id) return b;
      const nb = { id: b.id, type: sc.type, text: '', depth: b.depth };
      if (sc.type === 'to_do') nb.checked = !!sc.checked;
      if (sc.type === 'toggle') nb.collapsed = false;
      if (sc.type === 'code') nb.language = '';
      if (sc.type === 'callout') nb.icon = '💡';
      return nb;
    }));
    setTimeout(() => { const el = blockEls.current.get(id); if (el) { el.textContent = ''; setCaret(el, 0); } }, 0);
  }, [commit]);

  const onEnter = useCallback((id, before, after) => {
    commit((prev) => {
      const i = prev.findIndex((b) => b.id === id); if (i < 0) return prev; const cur = prev[i];
      const carry = ['bulleted_list_item', 'numbered_list_item', 'to_do', 'toggle'].includes(cur.type);
      if (carry && !before && !after) { focusAfter.current = { id, caret: 0 }; return prev.map((b) => (b.id === id ? { ...b, type: 'paragraph', depth: undefined } : b)); }
      const nb = { id: uid(), type: carry && cur.type !== 'toggle' ? cur.type : 'paragraph', text: after, depth: cur.depth };
      if (nb.type === 'to_do') nb.checked = false;
      const arr = [...prev]; arr[i] = { ...cur, text: before }; arr.splice(i + 1, 0, nb);
      focusAfter.current = { id: nb.id, caret: 0 }; return arr;
    });
  }, [commit]);

  const onMerge = useCallback((id) => {
    commit((prev) => {
      const i = prev.findIndex((b) => b.id === id); if (i <= 0) return prev; const prevB = prev[i - 1];
      if (['divider', 'table', 'image', 'bookmark'].includes(prevB.type)) { focusAfter.current = { id, caret: 0 }; return prev.filter((_, j) => j !== i - 1); }
      const joinAt = (prevB.text || '').length; const arr = [...prev];
      arr[i - 1] = { ...prevB, text: (prevB.text || '') + (prev[i].text || '') }; arr.splice(i, 1);
      focusAfter.current = { id: prevB.id, caret: joinAt }; return arr;
    });
  }, [commit]);

  const onArrow = useCallback((id, dir) => {
    const i = blocks.findIndex((b) => b.id === id); const t = blocks[i + dir];
    if (t) { const el = blockEls.current.get(t.id); if (el) { el.focus(); setCaret(el, dir < 0 ? (el.innerText || '').length : 0); } }
  }, [blocks]);

  const onIndent = useCallback((id, dir) => {
    commit((prev) => prev.map((b) => (b.id === id ? { ...b, depth: Math.max(0, Math.min(6, (b.depth || 0) + dir)) } : b)));
    setTimeout(() => { const el = blockEls.current.get(id); if (el) setCaret(el, (el.innerText || '').length); }, 0);
  }, [commit]);

  const onToggleCollapse = useCallback((id) => commit((prev) => prev.map((b) => (b.id === id ? { ...b, collapsed: !b.collapsed } : b))), [commit]);

  const onAction = useCallback((id, action, arg) => {
    if (action === 'turn') {
      commit((prev) => prev.map((b) => {
        if (b.id !== id) return b;
        if (arg === 'table') return { id: b.id, type: 'table', header: ['', ''], rows: [['', ''], ['', '']] };
        if (arg === 'database') return { id: b.id, type: 'database', dbtitle: '', view: 'table',
          props: [{ id: 'c_name', name: 'Name', type: 'text' }, { id: `c_${Math.random().toString(36).slice(2, 8)}`, name: 'Status', type: 'status', options: [] }],
          rows: [{ id: `r_${Math.random().toString(36).slice(2, 9)}`, cells: {} }, { id: `r_${Math.random().toString(36).slice(2, 9)}`, cells: {} }] };
        if (arg === 'embed') return { id: b.id, type: 'embed', kind: 'initiative', ref_id: '', label: '', meta: {} };
        if (arg === 'divider') return { id: b.id, type: 'divider' };
        if (arg === 'image' || arg === 'bookmark') return { id: b.id, type: arg, url: '' };
        const nb = { id: b.id, type: arg, text: b.text || '', depth: b.depth };
        if (arg === 'to_do') nb.checked = false; if (arg === 'toggle') nb.collapsed = false;
        if (arg === 'code') nb.language = ''; if (arg === 'callout') nb.icon = '💡';
        return nb;
      }));
      if (!['divider', 'table', 'database', 'embed', 'image', 'bookmark'].includes(arg)) setTimeout(() => { const el = blockEls.current.get(id); if (el) setCaret(el, (el.innerText || '').length); }, 0);
      return;
    }
    commit((prev) => {
      const i = prev.findIndex((b) => b.id === id); if (i < 0) return prev; const arr = [...prev];
      if (action === 'delete') { if (arr.length <= 1) return [{ id: uid(), type: 'paragraph', text: '' }]; const fid = (arr[i - 1] || arr[i + 1] || {}).id; if (fid) focusAfter.current = { id: fid, caret: null }; return arr.filter((b) => b.id !== id); }
      if (action === 'duplicate') { const copy = { ...arr[i], id: uid() }; arr.splice(i + 1, 0, copy); focusAfter.current = { id: copy.id, caret: null }; return arr; }
      if (action === 'add') { const nb = { id: uid(), type: 'paragraph', text: '', depth: arr[i].depth }; arr.splice(i + 1, 0, nb); focusAfter.current = { id: nb.id, caret: 0 }; return arr; }
      if (action === 'up' && i > 0) { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; return arr; }
      if (action === 'down' && i < arr.length - 1) { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; return arr; }
      return arr;
    });
  }, [commit]);

  const onSlashPick = useCallback((id, type) => {
    setSlash(null);
    onAction(id, 'turn', type);
    if (['divider', 'image', 'bookmark', 'table', 'database', 'embed'].includes(type)) {
      // for non-text inserts, drop a fresh paragraph after so the user can keep typing
      commit((prev) => { const i = prev.findIndex((b) => b.id === id); if (i < 0) return prev; const arr = [...prev]; const para = { id: uid(), type: 'paragraph', text: '' }; arr.splice(i + 1, 0, para); focusAfter.current = { id: para.id, caret: 0 }; return arr; });
    } else {
      setTimeout(() => { const el = blockEls.current.get(id); if (el) { el.textContent = ''; setCaret(el, 0); } }, 0);
    }
  }, [onAction, commit]);

  const addAtEnd = useCallback(() => { const nb = { id: uid(), type: 'paragraph', text: '' }; focusAfter.current = { id: nb.id, caret: 0 }; commit((prev) => [...prev, nb]); }, [commit]);

  // selection toolbar
  const onSelToolbar = useCallback((id, el) => {
    const r = selRange(el);
    if (!r || r.start === r.end) { setTb(null); return; }
    const sel = window.getSelection(); if (!sel.rangeCount) { setTb(null); return; }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    setTb({ id, el, top: rect.top - 40, left: Math.max(8, rect.left) });
  }, []);
  const onMark = useCallback((mark) => {
    if (!tb) return; const el = tb.el; const r = selRange(el); if (!r) return; const t = el.innerText;
    const nt = r.start === r.end ? t.slice(0, r.start) + mark + mark + t.slice(r.start) : t.slice(0, r.start) + mark + t.slice(r.start, r.end) + mark + t.slice(r.end);
    el.textContent = nt; onChange(tb.id, { text: nt }); setCaret(el, r.end + mark.length * 2); setTb(null);
  }, [tb, onChange]);
  useEffect(() => { const h = () => { const s = window.getSelection(); if (!s || s.isCollapsed) setTb(null); }; document.addEventListener('selectionchange', h); return () => document.removeEventListener('selectionchange', h); }, []);

  // drag-reorder
  const dragApi = {
    dragId, setDragId,
    onOver: (id) => { overId.current = id; },
    onDrop: (targetId) => {
      const src = dragId; setDragId(null); if (!src || src === targetId) return;
      commit((prev) => { const from = prev.findIndex((b) => b.id === src); const to = prev.findIndex((b) => b.id === targetId); if (from < 0 || to < 0) return prev; const arr = [...prev]; const [m] = arr.splice(from, 1); arr.splice(to, 0, m); return arr; });
    },
  };

  const saveMeta = useCallback((patch) => { clearTimeout(metaTimer.current); metaTimer.current = setTimeout(() => { updatePageMeta(pid, patch).then((p) => onMeta && onMeta(p)).catch(() => {}); }, 400); }, [pid, onMeta]);

  const toggleVisibility = useCallback(() => {
    const next = visibility === 'private' ? 'public' : 'private';
    setVisibility(next); saveMeta({ visibility: next });
  }, [visibility, saveMeta]);

  const onImportFile = useCallback(async (e) => {
    const f = e.target.files && e.target.files[0]; if (e.target) e.target.value = '';
    if (!f) return;
    setImporting(true);
    try {
      const res = await uploadPageDoc(pid, f);
      if (res.blocks) { revRef.current = res.rev || revRef.current; setBlocks(res.blocks); }
      toast(`Imported ${res.name || 'document'}`, { type: 'success' });
    } catch (err2) { toast(err2.message || 'Could not import the document', { type: 'error' }); }
    setImporting(false);
  }, [pid]);

  if (err) return <div className="pg-editor"><div className="pg-err" role="alert">{err}</div></div>;
  if (!page) return <div className="pg-editor"><div className="pg-skel pg-skel--title" />{[...Array(4)].map((_, i) => <div key={i} className="pg-skel" />)}</div>;

  // compute toggle-collapsed hidden blocks
  const hidden = new Set(); let hideUnder = null;
  for (const b of blocks) {
    if (hideUnder != null) { if ((b.depth || 0) > hideUnder) { hidden.add(b.id); continue; } else hideUnder = null; }
    if (b.type === 'toggle' && b.collapsed) hideUnder = (b.depth || 0);
  }
  let num = 0;
  return (
    <div className="pg-editor">
      <div className="pg-saving">{saved === 'saving' ? 'Saving…' : saved === 'error' ? 'Save failed' : 'Saved'}</div>
      {cover ? (
        <div className="pg-cover" style={{ backgroundImage: `url(${cover})` }}>
          <button className="pg-cover-x" onClick={() => { setCover(''); saveMeta({ cover: '' }); }}>Remove cover</button>
        </div>
      ) : null}
      <div className="pg-doc">
        <div className="pg-titlebar">
          <button className="pg-icon" onClick={() => setEmojiOpen((v) => !v)} title="Page icon">{icon || '📄'}</button>
          {!cover && <button className="pg-addcover" onClick={() => setCoverEdit((v) => !v)}>＋ Add cover</button>}
          <button className={`pg-vis pg-vis--${visibility}`} onClick={toggleVisibility}
            title={visibility === 'private' ? 'Private — only you can see this page. Click to make it public.' : 'Public — everyone in the workspace can see this. Click to make it private.'}>
            {visibility === 'private' ? '🔒 Private' : '🌐 Public'}
          </button>
          <button className="pg-import" onClick={() => importRef.current && importRef.current.click()} disabled={importing} title="Import a document (PDF, Word, Excel, PowerPoint, CSV, HTML…) — converted to page content">
            {importing ? 'Importing…' : '⬆ Import doc'}
          </button>
          <button className={`pg-layout pg-layout--${layout}`} onClick={() => setPageLayout(layout === 'canvas' ? 'flow' : 'canvas')}
            title={layout === 'canvas' ? 'Free canvas — drag blocks anywhere. Click for the linear document layout.' : 'Linear document. Click for a FREE CANVAS where you drag blocks anywhere (left/right/top/bottom).'}>
            {layout === 'canvas' ? '⬚ Canvas' : '▤ Flow'}
          </button>
          <input ref={importRef} type="file" hidden accept=".pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.csv,.tsv,.html,.htm,.epub,.md,.txt,.json,.xml,.rtf,.odt" onChange={onImportFile} />
          {emojiOpen && (<div className="pg-emoji" onMouseLeave={() => setEmojiOpen(false)}>{EMOJIS.map((e) => <button key={e} onClick={() => { setIcon(e); setEmojiOpen(false); saveMeta({ icon: e }); }}>{e}</button>)}</div>)}
          {coverEdit && (<div className="pg-coveredit"><input autoFocus placeholder="Paste a cover image URL…" onKeyDown={(e) => { if (e.key === 'Enter') { setCover(e.target.value); saveMeta({ cover: e.target.value }); setCoverEdit(false); } if (e.key === 'Escape') setCoverEdit(false); }} /></div>)}
        </div>
        <input className="pg-title" value={title} placeholder="Untitled"
          onChange={(e) => { setTitle(e.target.value); saveMeta({ title: e.target.value }); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const el = blockEls.current.get(blocks[0]?.id); if (el) el.focus(); } }} />

        {layout === 'canvas' ? (
          <CanvasLayout blocks={blocks} onChange={onChange}
            handlers={{ onEnter, onMerge, onArrow, onSlash: setSlash, onIndent, onMd, onSelToolbar, onAction, onToggleCollapse, registerEl }} />
        ) : (
          <div className="pg-blocks">
            {blocks.map((b) => {
              if (b.type === 'numbered_list_item') num += 1; else num = 0;
              if (hidden.has(b.id)) return null;
              return (<BlockRow key={b.id} block={b} n={b.type === 'numbered_list_item' ? num : null}
                drag={dragApi} onChange={onChange} onEnter={onEnter} onMerge={onMerge} onArrow={onArrow}
                onSlash={setSlash} onIndent={onIndent} onMd={onMd} onSelToolbar={onSelToolbar}
                onAction={onAction} onToggleCollapse={onToggleCollapse} registerEl={registerEl} />);
            })}
          </div>
        )}
        <div className="pg-addspace" onClick={addAtEnd}>+ Add a block</div>
      </div>
      {slash && <SlashMenu state={slash} onPick={onSlashPick} onClose={() => setSlash(null)} />}
      <SelToolbar tb={tb} onMark={onMark} />
    </div>
  );
}
