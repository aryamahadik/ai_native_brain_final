'use client';

/*
  PageDatabase — a Notion-style INLINE DATABASE block for the Pages editor. Typed properties (columns):
  text · number · select · status · multi-select · date · checkbox · url · person. Table view with a
  per-column HEADER MENU (rename · change type · sort · hide · insert left/right · duplicate · delete),
  add row / add property, inline select/status option creation with colors. The block shape:
    { type:'database', dbtitle, view, props:[{id,name,type,options?}], rows:[{id,cells:{propId:value}}] }
  Patches flow up via onChange(block.id, patch). Hidden columns are a client-only display filter.
*/

import { useState, useRef, useEffect } from 'react';

const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 10)}`;

const PROP_TYPES = [
  { value: 'text', label: 'Text', icon: 'T' },
  { value: 'number', label: 'Number', icon: '#' },
  { value: 'select', label: 'Select', icon: '◉' },
  { value: 'status', label: 'Status', icon: '◐' },
  { value: 'multi_select', label: 'Multi-select', icon: '≡' },
  { value: 'date', label: 'Date', icon: '📅' },
  { value: 'checkbox', label: 'Checkbox', icon: '☑' },
  { value: 'url', label: 'URL', icon: '🔗' },
  { value: 'person', label: 'Person', icon: '👤' },
];
const TYPE_LABEL = Object.fromEntries(PROP_TYPES.map((t) => [t.value, t.label]));
const OPTION_COLORS = [
  { id: 'gray', hex: '#9aa0a6' }, { id: 'blue', hex: '#4c8bf5' }, { id: 'green', hex: '#33b679' },
  { id: 'purple', hex: '#a142f4' }, { id: 'pink', hex: '#e84f8e' }, { id: 'red', hex: '#e06055' },
  { id: 'orange', hex: '#f4924f' }, { id: 'yellow', hex: '#e6b800' }, { id: 'teal', hex: '#26a69a' },
];
const colorHex = (id) => (OPTION_COLORS.find((c) => c.id === id) || OPTION_COLORS[0]).hex;

function Caret() { return <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 6l4 4 4-4" /></svg>; }

// ── a select / status / multi-select cell with an inline option popover ───────────────────────────────
function OptionCell({ prop, value, multi, onSet, onAddOption }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const opts = prop.options || [];
  const selected = multi ? (Array.isArray(value) ? value : []) : (value ? [value] : []);
  const byId = Object.fromEntries(opts.map((o) => [o.id, o]));
  const toggle = (oid) => {
    if (multi) { const next = selected.includes(oid) ? selected.filter((x) => x !== oid) : [...selected, oid]; onSet(next); }
    else { onSet(oid); setOpen(false); }
  };
  const create = () => {
    const name = q.trim(); if (!name) return;
    const o = { id: uid('o'), name, color: OPTION_COLORS[opts.length % OPTION_COLORS.length].id };
    onAddOption(o);
    if (multi) onSet([...selected, o.id]); else { onSet(o.id); setOpen(false); }
    setQ('');
  };
  const filtered = opts.filter((o) => o.name.toLowerCase().includes(q.toLowerCase()));
  const exact = opts.some((o) => o.name.toLowerCase() === q.trim().toLowerCase());
  return (
    <div className="pgdb-cell pgdb-cell--opt" ref={ref}>
      <button type="button" className="pgdb-optcell-btn" onClick={() => setOpen((o) => !o)}>
        {selected.length ? selected.map((id) => byId[id] ? <span key={id} className="pgdb-pill" style={{ background: `${colorHex(byId[id].color)}28`, color: colorHex(byId[id].color) }}>{byId[id].name}</span> : null) : <span className="pgdb-empty">Empty</span>}
      </button>
      {open ? (
        <div className="pgdb-pop pgdb-optpop">
          <input className="pgdb-opt-search" autoFocus placeholder="Search or create…" value={q}
            onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && q.trim() && !exact) create(); }} />
          <div className="pgdb-opt-list">
            {filtered.map((o) => (
              <button type="button" key={o.id} className="pgdb-opt-row" onClick={() => toggle(o.id)}>
                <span className="pgdb-pill" style={{ background: `${colorHex(o.color)}28`, color: colorHex(o.color) }}>{o.name}</span>
                {selected.includes(o.id) ? <span className="pgdb-opt-check">✓</span> : null}
              </button>
            ))}
            {q.trim() && !exact ? <button type="button" className="pgdb-opt-create" onClick={create}>+ Create <span className="pgdb-pill" style={{ background: `${colorHex('gray')}28`, color: colorHex('gray') }}>{q.trim()}</span></button> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ── one body cell, rendered by property type ──────────────────────────────────────────────────────────
function Cell({ prop, value, onSet, onAddOption }) {
  const t = prop.type;
  if (t === 'checkbox') return <div className="pgdb-cell pgdb-cell--check"><input type="checkbox" checked={!!value} onChange={(e) => onSet(e.target.checked)} /></div>;
  if (t === 'number') return <input className="pgdb-cell pgdb-input" type="number" value={value ?? ''} onChange={(e) => onSet(e.target.value === '' ? '' : Number(e.target.value))} />;
  if (t === 'date') return <input className="pgdb-cell pgdb-input pgdb-date" type="date" value={value || ''} onChange={(e) => onSet(e.target.value)} />;
  if (t === 'url') return <input className="pgdb-cell pgdb-input" type="url" placeholder="https://…" value={value || ''} onChange={(e) => onSet(e.target.value)} />;
  if (t === 'select' || t === 'status') return <OptionCell prop={prop} value={value} onSet={onSet} onAddOption={onAddOption} />;
  if (t === 'multi_select') return <OptionCell prop={prop} value={value} multi onSet={onSet} onAddOption={onAddOption} />;
  // text / person
  return <input className="pgdb-cell pgdb-input" placeholder={t === 'person' ? 'Name' : ''} value={value || ''} onChange={(e) => onSet(e.target.value)} />;
}

// ── the column header menu (the Notion property menu from the screenshot) ──────────────────────────────
function ColMenu({ prop, onClose, onRename, onType, onSort, onHide, onInsert, onDuplicate, onDelete }) {
  const ref = useRef(null);
  const [typeOpen, setTypeOpen] = useState(false);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [onClose]);
  const Item = ({ ic, label, onClick, sub }) => (
    <button type="button" className="pgdb-menu-item" onClick={onClick}><span className="pgdb-menu-ic">{ic}</span><span className="pgdb-menu-lbl">{label}</span>{sub ? <span className="pgdb-menu-sub">›</span> : null}</button>
  );
  return (
    <div className="pgdb-pop pgdb-colmenu" ref={ref}>
      <input className="pgdb-colmenu-name" autoFocus value={prop.name} onChange={(e) => onRename(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onClose(); }} />
      <div className="pgdb-menu-sec">
        <button type="button" className="pgdb-menu-item" onClick={() => setTypeOpen((v) => !v)}><span className="pgdb-menu-ic">⇄</span><span className="pgdb-menu-lbl">Type</span><span className="pgdb-menu-cur">{TYPE_LABEL[prop.type]}</span><span className="pgdb-menu-sub">›</span></button>
        {typeOpen ? (
          <div className="pgdb-typegrid">
            {PROP_TYPES.map((t) => (
              <button type="button" key={t.value} className={`pgdb-type-opt${t.value === prop.type ? ' on' : ''}`} onClick={() => { onType(t.value); setTypeOpen(false); }}>
                <span className="pgdb-type-ic">{t.icon}</span>{t.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="pgdb-menu-div" />
      <Item ic="↑" label="Sort ascending" onClick={() => onSort('asc')} />
      <Item ic="↓" label="Sort descending" onClick={() => onSort('desc')} />
      <div className="pgdb-menu-div" />
      <Item ic="⇤" label="Insert left" onClick={() => onInsert(-1)} />
      <Item ic="⇥" label="Insert right" onClick={() => onInsert(1)} />
      <Item ic="⧉" label="Duplicate property" onClick={onDuplicate} />
      <Item ic="⊘" label="Hide in view" onClick={onHide} />
      <div className="pgdb-menu-div" />
      <button type="button" className="pgdb-menu-item pgdb-menu-del" onClick={onDelete}><span className="pgdb-menu-ic">🗑</span><span className="pgdb-menu-lbl">Delete property</span></button>
    </div>
  );
}

export default function PageDatabase({ block, onChange }) {
  const props = block.props && block.props.length ? block.props : [{ id: 'c_name', name: 'Name', type: 'text' }];
  const rows = block.rows || [];
  const [hidden, setHidden] = useState(() => new Set());          // client-only hidden columns
  const [sort, setSort] = useState(null);                          // { propId, dir }
  const [menuFor, setMenuFor] = useState(null);                    // open column menu prop id
  const [showHidden, setShowHidden] = useState(false);

  const patch = (p) => onChange(block.id, p);
  const setProps = (next) => patch({ props: next });
  const setRows = (next) => patch({ rows: next });

  const setCell = (rowId, propId, value) => setRows(rows.map((r) => (r.id === rowId ? { ...r, cells: { ...(r.cells || {}), [propId]: value } } : r)));
  const addOption = (propId, opt) => setProps(props.map((p) => (p.id === propId ? { ...p, options: [...(p.options || []), opt] } : p)));
  const renameProp = (propId, name) => setProps(props.map((p) => (p.id === propId ? { ...p, name } : p)));
  const changeType = (propId, type) => setProps(props.map((p) => (p.id === propId ? { ...p, type, ...(['select', 'status', 'multi_select'].includes(type) && !p.options ? { options: [] } : {}) } : p)));
  const addRow = () => setRows([...rows, { id: uid('r'), cells: {} }]);
  const delRow = (rowId) => setRows(rows.filter((r) => r.id !== rowId));
  const addProp = () => setProps([...props, { id: uid('c'), name: `Property ${props.length + 1}`, type: 'text' }]);
  const insertProp = (idx, dir) => {
    const np = { id: uid('c'), name: 'New property', type: 'text' };
    const at = dir < 0 ? idx : idx + 1;
    setProps([...props.slice(0, at), np, ...props.slice(at)]);
  };
  const duplicateProp = (idx) => {
    const src = props[idx]; const np = { ...src, id: uid('c'), name: `${src.name} copy`, options: src.options ? src.options.map((o) => ({ ...o })) : undefined };
    setProps([...props.slice(0, idx + 1), np, ...props.slice(idx + 1)]);
  };
  const deleteProp = (propId) => { if (props.length <= 1) return; setProps(props.filter((p) => p.id !== propId)); };

  const visibleProps = props.filter((p) => !hidden.has(p.id));
  let viewRows = rows;
  if (sort) {
    const sp = props.find((p) => p.id === sort.propId);
    viewRows = [...rows].sort((a, b) => {
      const av = (a.cells || {})[sort.propId]; const bv = (b.cells || {})[sort.propId];
      let cmp = 0;
      if (sp && sp.type === 'number') cmp = (Number(av) || 0) - (Number(bv) || 0);
      else cmp = String(av ?? '').localeCompare(String(bv ?? ''));
      return sort.dir === 'desc' ? -cmp : cmp;
    });
  }

  return (
    <div className="pgdb" onMouseDown={(e) => e.stopPropagation()}>
      <input className="pgdb-title" placeholder="Untitled database" value={block.dbtitle || ''} onChange={(e) => patch({ dbtitle: e.target.value })} />
      <div className="pgdb-toolbar">
        <span className="pgdb-count">{rows.length} {rows.length === 1 ? 'row' : 'rows'}</span>
        {hidden.size ? <button type="button" className="pgdb-tool" onClick={() => setShowHidden((v) => !v)}>{hidden.size} hidden</button> : null}
        {sort ? <button type="button" className="pgdb-tool pgdb-tool--on" onClick={() => setSort(null)}>Sorted ✕</button> : null}
      </div>
      <div className="pgdb-scroll">
        <table className="pgdb-table">
          <thead>
            <tr>
              {visibleProps.map((p, i) => (
                <th key={p.id} className="pgdb-th">
                  <button type="button" className="pgdb-th-btn" onClick={() => setMenuFor(menuFor === p.id ? null : p.id)}>
                    <span className="pgdb-th-name">{p.name}</span>
                    {sort && sort.propId === p.id ? <span className="pgdb-th-sort">{sort.dir === 'asc' ? '↑' : '↓'}</span> : null}
                    <span className="pgdb-th-caret"><Caret /></span>
                  </button>
                  {menuFor === p.id ? (
                    <ColMenu prop={p} onClose={() => setMenuFor(null)}
                      onRename={(name) => renameProp(p.id, name)}
                      onType={(t) => changeType(p.id, t)}
                      onSort={(dir) => { setSort({ propId: p.id, dir }); setMenuFor(null); }}
                      onHide={() => { setHidden((h) => new Set([...h, p.id])); setMenuFor(null); }}
                      onInsert={(dir) => { insertProp(props.indexOf(props.find((x) => x.id === p.id)), dir); setMenuFor(null); }}
                      onDuplicate={() => { duplicateProp(props.findIndex((x) => x.id === p.id)); setMenuFor(null); }}
                      onDelete={() => { deleteProp(p.id); setMenuFor(null); }} />
                  ) : null}
                </th>
              ))}
              <th className="pgdb-th pgdb-th-add"><button type="button" className="pgdb-addcol" onClick={addProp} title="Add property">+</button></th>
            </tr>
          </thead>
          <tbody>
            {viewRows.map((r) => (
              <tr key={r.id} className="pgdb-tr">
                {visibleProps.map((p) => (
                  <td key={p.id} className="pgdb-td">
                    <Cell prop={p} value={(r.cells || {})[p.id]} onSet={(v) => setCell(r.id, p.id, v)} onAddOption={(o) => addOption(p.id, o)} />
                  </td>
                ))}
                <td className="pgdb-td pgdb-td-row-x"><button type="button" className="pgdb-rowdel" onClick={() => delRow(r.id)} title="Delete row">×</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="pgdb-addrow" onClick={addRow}>+ New row</button>
      {showHidden && hidden.size ? (
        <div className="pgdb-hidden-bar">
          {[...hidden].map((id) => { const p = props.find((x) => x.id === id); return p ? <button type="button" key={id} className="pgdb-hidden-chip" onClick={() => setHidden((h) => { const n = new Set(h); n.delete(id); return n; })}>Show “{p.name}”</button> : null; })}
        </div>
      ) : null}
    </div>
  );
}
