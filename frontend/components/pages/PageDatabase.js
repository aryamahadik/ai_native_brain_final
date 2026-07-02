'use client';

/*
  PageDatabase — a Notion-grade INLINE DATABASE for Pages. Views: Table · Board (Kanban) · Gallery · List.
  Property types: text · number · select · status · multi-select · date · checkbox · url · email · phone ·
  person · FORMULA (safe engine) · created/last-edited time. Column menu: edit · change type · AI autofill ·
  filter · sort · group · calculate (column footer) · freeze · hide · wrap · insert L/R · duplicate · delete.
  Plus a toolbar (filter bar, group, sort, view switcher). Block shape:
    { type:'database', dbtitle, view, props:[{id,name,type,options?,formula?,wrap?,width?}],
      rows:[{id,cells:{propId},created_at,updated_at}], filters[], sorts[], group, boardGroup, calc{}, freeze }
*/

import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { evalFormula, FORMULA_FUNCS } from './dbFormula';
import { dbAutofill } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import { avatarSvgString } from '@/lib/avatars';
import { loadMembers, cachedMembers } from './MentionMenu';
import MentionCell from './MentionCell';

// avatar as a background-image (no text node — the inline SVG carries license metadata text we don't want in the cell)
const avatarBg = (id, seed) => `url("data:image/svg+xml;utf8,${encodeURIComponent(avatarSvgString(id, seed))}")`;

// Floating — portals a popover to <body> and pins it to an anchor element, so it is NEVER clipped by the
// table's overflow:auto. Flips above / shifts left when it would overflow the viewport. Closes on outside
// click (excluding the anchor) + Escape.
function Floating({ anchorEl, onClose, children }) {
  const ref = useRef(null);
  const [style, setStyle] = useState({ position: 'fixed', top: -9999, left: -9999, opacity: 0, zIndex: 1000 });
  useLayoutEffect(() => {
    if (!anchorEl) return undefined;
    const place = () => {
      if (!ref.current || !anchorEl) return;
      const a = anchorEl.getBoundingClientRect();
      // a detached / not-yet-laid-out anchor reports an all-zero rect → don't pin the menu to (0,0); wait a frame
      if (a.width === 0 && a.height === 0 && a.top === 0 && a.left === 0) return;
      const m = ref.current.getBoundingClientRect();
      let top = a.bottom + 4;
      if (top + m.height > window.innerHeight - 8) top = Math.max(8, a.top - m.height - 4);
      let left = a.left;
      if (left + m.width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - m.width - 8);
      setStyle({ position: 'fixed', top, left, opacity: 1, zIndex: 1000 });
    };
    place();
    const raf = requestAnimationFrame(place);   // re-measure after paint (catches a late layout)
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [anchorEl]);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target) && anchorEl && !anchorEl.contains(e.target)) onClose(); };
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [anchorEl, onClose]);
  if (typeof document === 'undefined') return null;
  return createPortal(<div ref={ref}  >{children}</div>, document.body);
}

const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 10)}`;
const nowISO = () => new Date().toISOString();

const PROP_TYPES = [
  { value: 'text', label: 'Text', icon: 'T' }, { value: 'number', label: 'Number', icon: '#' },
  { value: 'select', label: 'Select', icon: '◉' }, { value: 'status', label: 'Status', icon: '◐' },
  { value: 'multi_select', label: 'Multi-select', icon: '≡' }, { value: 'date', label: 'Date', icon: '📅' },
  { value: 'person', label: 'Person', icon: '👤' }, { value: 'checkbox', label: 'Checkbox', icon: '☑' },
  { value: 'url', label: 'URL', icon: '🔗' }, { value: 'email', label: 'Email', icon: '✉' },
  { value: 'phone', label: 'Phone', icon: '☎' }, { value: 'formula', label: 'Formula', icon: 'ƒ' },
  { value: 'created_time', label: 'Created time', icon: '🕓' }, { value: 'last_edited_time', label: 'Last edited', icon: '✎' },
];
const TYPE_LABEL = Object.fromEntries(PROP_TYPES.map((t) => [t.value, t.label]));
const TYPE_ICON = Object.fromEntries(PROP_TYPES.map((t) => [t.value, t.icon]));
const OPTION_TYPES = ['select', 'status', 'multi_select'];
const READONLY_TYPES = ['formula', 'created_time', 'last_edited_time'];
const OPTION_COLORS = [
  { id: 'gray', hex: '#9aa0a6' }, { id: 'blue', hex: '#4c8bf5' }, { id: 'green', hex: '#33b679' },
  { id: 'purple', hex: '#a142f4' }, { id: 'pink', hex: '#e84f8e' }, { id: 'red', hex: '#e06055' },
  { id: 'orange', hex: '#f4924f' }, { id: 'yellow', hex: '#e6b800' }, { id: 'teal', hex: '#26a69a' },
];
const colorHex = (id) => (OPTION_COLORS.find((c) => c.id === id) || OPTION_COLORS[0]).hex;
const fmtDate = (s) => { if (!s) return ''; const d = new Date(s); return Number.isNaN(+d) ? s : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };

// ── value helpers ──
function optName(prop, id) { const o = (prop.options || []).find((x) => x.id === id); return o ? o.name : ''; }
function formulaVars(props, row) {
  const v = {};
  for (const p of props) {
    if (p.type === 'formula') continue;
    v[p.name] = displayVal(p, (row.cells || {})[p.id], row);
  }
  return v;
}
// the "logical" value used for formulas/filter/sort/group/aggregate (option ids → names, etc.)
function displayVal(prop, raw, row) {
  const t = prop.type;
  if (t === 'created_time') return row.created_at || '';
  if (t === 'last_edited_time') return row.updated_at || row.created_at || '';
  if (t === 'checkbox') return !!raw;
  if (t === 'number') return raw === '' || raw == null ? null : Number(raw);
  if (t === 'select' || t === 'status') return optName(prop, raw);
  if (t === 'multi_select') return (Array.isArray(raw) ? raw : []).map((id) => optName(prop, id));
  if (t === 'person') return (Array.isArray(raw) ? raw.map((x) => (x && x.name) || x).filter(Boolean).join(', ') : (raw || ''));
  return raw == null ? '' : raw;
}
function computed(prop, props, row) {
  if (prop.type === 'formula') return evalFormula(prop.formula, formulaVars(props, row));
  return displayVal(prop, (row.cells || {})[prop.id], row);
}
function cellText(prop, props, row) {
  const v = computed(prop, props, row);
  if (v == null) return '';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (prop.type === 'date' || prop.type === 'created_time' || prop.type === 'last_edited_time') return fmtDate(v);
  return String(v);
}

// ── filters / sorts / group ──
const OPS_BY_KIND = {
  text: ['contains', 'not_contains', 'is', 'is_not', 'empty', 'not_empty'],
  number: ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'empty', 'not_empty'],
  option: ['is', 'is_not', 'empty', 'not_empty'],
  multi: ['contains', 'not_contains', 'empty', 'not_empty'],
  date: ['is', 'before', 'after', 'empty', 'not_empty'],
  checkbox: ['is_checked', 'is_unchecked'],
};
const OP_LABEL = { contains: 'contains', not_contains: 'does not contain', is: 'is', is_not: 'is not', empty: 'is empty', not_empty: 'is not empty', eq: '=', neq: '≠', gt: '>', lt: '<', gte: '≥', lte: '≤', before: 'is before', after: 'is after', is_checked: 'is checked', is_unchecked: 'is unchecked' };
function kindOf(type) { if (type === 'number') return 'number'; if (OPTION_TYPES.includes(type)) return type === 'multi_select' ? 'multi' : 'option'; if (type === 'date' || type === 'created_time' || type === 'last_edited_time') return 'date'; if (type === 'checkbox') return 'checkbox'; return 'text'; }
function matchFilter(f, prop, props, row) {
  const v = computed(prop, props, row);
  const s = (Array.isArray(v) ? v.join(', ') : (v == null ? '' : String(v))).toLowerCase();
  const fv = String(f.value ?? '').toLowerCase();
  switch (f.op) {
    case 'contains': return s.includes(fv);
    case 'not_contains': return !s.includes(fv);
    case 'is': return s === fv;
    case 'is_not': return s !== fv;
    case 'empty': return s === '';
    case 'not_empty': return s !== '';
    case 'eq': return Number(v) === Number(f.value);
    case 'neq': return Number(v) !== Number(f.value);
    case 'gt': return Number(v) > Number(f.value);
    case 'lt': return Number(v) < Number(f.value);
    case 'gte': return Number(v) >= Number(f.value);
    case 'lte': return Number(v) <= Number(f.value);
    case 'before': return new Date(v) < new Date(f.value);
    case 'after': return new Date(v) > new Date(f.value);
    case 'is_checked': return v === true;
    case 'is_unchecked': return v !== true;
    default: return true;
  }
}

// ── aggregations (column footer) ──
const AGGS = [
  { id: 'none', label: 'None' }, { id: 'count', label: 'Count all' }, { id: 'filled', label: 'Not empty' },
  { id: 'empty', label: 'Empty' }, { id: 'unique', label: 'Unique' }, { id: 'pct_filled', label: '% not empty' },
  { id: 'sum', label: 'Sum' }, { id: 'avg', label: 'Average' }, { id: 'min', label: 'Min' }, { id: 'max', label: 'Max' },
  { id: 'median', label: 'Median' }, { id: 'range', label: 'Range' }, { id: 'checked', label: 'Checked' }, { id: 'pct_checked', label: '% checked' },
];
function aggregate(kind, prop, props, rows) {
  if (!kind || kind === 'none') return '';
  const vals = rows.map((r) => computed(prop, props, r));
  const texts = vals.map((v) => (Array.isArray(v) ? v.join(',') : (v == null ? '' : String(v))));
  const nonEmpty = texts.filter((t) => t !== '');
  const nums = vals.map((v) => Number(v)).filter((n) => Number.isFinite(n));
  const round = (n) => (Number.isInteger(n) ? n : Math.round(n * 100) / 100);
  switch (kind) {
    case 'count': return `${rows.length}`;
    case 'filled': return `${nonEmpty.length}`;
    case 'empty': return `${rows.length - nonEmpty.length}`;
    case 'unique': return `${new Set(nonEmpty).size}`;
    case 'pct_filled': return rows.length ? `${Math.round((nonEmpty.length / rows.length) * 100)}%` : '0%';
    case 'sum': return `${round(nums.reduce((a, b) => a + b, 0))}`;
    case 'avg': return nums.length ? `${round(nums.reduce((a, b) => a + b, 0) / nums.length)}` : '';
    case 'min': return nums.length ? `${Math.min(...nums)}` : '';
    case 'max': return nums.length ? `${Math.max(...nums)}` : '';
    case 'range': return nums.length ? `${round(Math.max(...nums) - Math.min(...nums))}` : '';
    case 'median': { if (!nums.length) return ''; const s = [...nums].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return `${round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2)}`; }
    case 'checked': return `${vals.filter((v) => v === true).length}`;
    case 'pct_checked': return rows.length ? `${Math.round((vals.filter((v) => v === true).length / rows.length) * 100)}%` : '0%';
    default: return '';
  }
}

function Caret() { return <></>; }

// ── select / status / multi-select editor cell (popover PORTALED so it never clips inside the table) ──
function OptionCell({ prop, value, multi, onSet, onAddOption, compact }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const btnRef = useRef(null);
  const opts = prop.options || [];
  const selected = multi ? (Array.isArray(value) ? value : []) : (value ? [value] : []);
  const byId = Object.fromEntries(opts.map((o) => [o.id, o]));
  const toggle = (oid) => { if (multi) { onSet(selected.includes(oid) ? selected.filter((x) => x !== oid) : [...selected, oid]); } else { onSet(oid); setOpen(false); } };
  const create = () => { const name = q.trim(); if (!name) return; const o = { id: uid('o'), name, color: OPTION_COLORS[opts.length % OPTION_COLORS.length].id }; onAddOption(o); if (multi) onSet([...selected, o.id]); else { onSet(o.id); setOpen(false); } setQ(''); };
  const filtered = opts.filter((o) => o.name.toLowerCase().includes(q.toLowerCase()));
  const exact = opts.some((o) => o.name.toLowerCase() === q.trim().toLowerCase());
  return (
    <div >
      <button ref={btnRef} type="button"  onClick={() => setOpen((o) => !o)}>
        {selected.length ? selected.map((id) => byId[id] ? <span key={id}  >{byId[id].name}</span> : null) : <span >Empty</span>}
      </button>
      {open ? (
        <Floating anchorEl={btnRef.current} onClose={() => setOpen(false)}>
          <div >
            <input  autoFocus placeholder="Search or create…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && q.trim() && !exact) create(); }} />
            <div >
              {filtered.map((o) => (<button type="button" key={o.id}  onClick={() => toggle(o.id)}><span  >{o.name}</span>{selected.includes(o.id) ? <span >✓</span> : null}</button>))}
              {q.trim() && !exact ? <button type="button"  onClick={create}>+ Create <span  >{q.trim()}</span></button> : null}
            </div>
          </div>
        </Floating>
      ) : null}
    </div>
  );
}

// ── one editable cell by type ──
function Cell({ prop, props, row, onSet, onAddOption, wrap }) {
  const t = prop.type;
  const raw = (row.cells || {})[prop.id];
  if (READONLY_TYPES.includes(t)) {
    const txt = cellText(prop, props, row);
    return <div >{txt || <span ></span>}</div>;
  }
  if (t === 'checkbox') return <div ><input type="checkbox" checked={!!raw} onChange={(e) => onSet(e.target.checked)} /></div>;
  if (t === 'number') return <input  type="number" value={raw ?? ''} onChange={(e) => onSet(e.target.value === '' ? '' : Number(e.target.value))} />;
  if (t === 'date') return <input  type="date" value={raw || ''} onChange={(e) => onSet(e.target.value)} />;
  if (t === 'url' || t === 'email' || t === 'phone') return <input  type={t === 'email' ? 'email' : t === 'phone' ? 'tel' : 'url'} placeholder={t === 'url' ? 'https://…' : t === 'email' ? 'name@…' : '+1…'} value={raw || ''} onChange={(e) => onSet(e.target.value)} />;
  if (t === 'select' || t === 'status') return <OptionCell prop={prop} value={raw} onSet={onSet} onAddOption={onAddOption} />;
  if (t === 'multi_select') return <OptionCell prop={prop} value={raw} multi onSet={onSet} onAddOption={onAddOption} />;
  if (t === 'person') return <PersonCell value={raw} onSet={onSet} />;
  // text cell — @-mention enabled, renders mentions as avatar chips (type @ to tag a workspace member)
  return <MentionCell  value={raw || ''} onChange={onSet} />;
}

// ── PERSON cell — tag workspace members (avatars + names), multi-select ──
function PersonCell({ value, onSet }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [members, setMembers] = useState(cachedMembers());
  const btnRef = useRef(null);
  useEffect(() => { let live = true; loadMembers().then((m) => { if (live) setMembers(m); }); return () => { live = false; }; }, []);
  const selected = Array.isArray(value) ? value : (value ? [{ id: value, name: value }] : []);
  const has = (id) => selected.some((s) => (s.id || s) === id);
  const toggle = (m) => { onSet(has(m.id) ? selected.filter((s) => (s.id || s) !== m.id) : [...selected, { id: m.id, name: m.name, avatar: m.avatar }]); };
  const filtered = members.filter((m) => !q || (m.name || '').toLowerCase().includes(q.toLowerCase()) || (m.email || '').toLowerCase().includes(q.toLowerCase()));
  return (
    <div >
      <button ref={btnRef} type="button"  onClick={() => setOpen((o) => !o)}>
        {selected.length ? selected.map((s, i) => (<span key={s.id || i} ><span   />{s.name || s}</span>)) : <span >Empty</span>}
      </button>
      {open ? (
        <Floating anchorEl={btnRef.current} onClose={() => setOpen(false)}>
          <div >
            <input  autoFocus placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)} />
            <div >
              {filtered.length ? filtered.map((m) => (
                <button type="button" key={m.id}  onClick={() => toggle(m)}>
                  <span   />
                  <span >{m.name}{m.is_me ? ' (you)' : ''}</span>
                  {has(m.id) ? <span >✓</span> : null}
                </button>
              )) : <div  >No members</div>}
            </div>
          </div>
        </Floating>
      ) : null}
    </div>
  );
}

// ── column header menu ──
// monochrome line icons matching Notion's property menu (rendered in the current text colour)
const MENU_ICONS = {
  chevron: <path d="M6 4l4 4-4 4" />,
  info: <><circle cx="8" cy="8" r="6.4" /><path d="M8 7.3v4M8 5.1h.01" /></>,
  edit: <><path d="M3 5h6M3 11h2.5M10.5 11H13" /><circle cx="11" cy="5" r="1.7" /><circle cx="7.5" cy="11" r="1.7" /></>,
  type: <><path d="M3 5.5h8M9 3.5l2 2-2 2M13 10.5H5M7 8.5l-2 2 2 2" /></>,
  ai: <path d="M8 2.4l1.25 3.3 3.3 1.25-3.3 1.25L8 11.6 6.75 8.2 3.45 6.95 6.75 5.7 8 2.4z" />,
  filter: <path d="M2.5 4h11l-4.2 4.7V13l-2.6-1.3V8.7L2.5 4z" />,
  sort: <><path d="M5 3.2v9.6M3.2 5l1.8-1.8L6.8 5M11 12.8V3.2M9.2 11l1.8 1.8 1.8-1.8" /></>,
  group: <><rect x="2.6" y="3" width="4.2" height="4.2" rx="1" /><rect x="9.2" y="3" width="4.2" height="4.2" rx="1" /><rect x="2.6" y="9" width="4.2" height="4.2" rx="1" /><rect x="9.2" y="9" width="4.2" height="4.2" rx="1" /></>,
  calc: <path d="M11.5 3H4l4 5-4 5h7.5" />,
  freeze: <><path d="M8 2v12M2.6 5l5.4 3 5.4-3M2.6 11l5.4-3 5.4 3" /></>,
  hide: <><path d="M2 2l12 12" /><path d="M6.3 6.4a2.3 2.3 0 003.2 3.2M3 8c1.2-1.7 3-3 5-3M13 8c-1 1.4-2.4 2.6-4 3" /></>,
  wrap: <><path d="M2.5 4.5h11M2.5 8h7.5a2.6 2.6 0 010 5.2H8M9.5 11.5L8 13.2l1.5 1.7" /></>,
  insLeft: <><path d="M4 3v10" /><path d="M13 8H7M9.5 5.5L7 8l2.5 2.5" /></>,
  insRight: <><path d="M12 3v10" /><path d="M3 8h6M6.5 5.5L9 8l-2.5 2.5" /></>,
  dup: <><rect x="5.2" y="5.2" width="7.5" height="7.5" rx="1.2" /><path d="M3.3 10.4V4.1a.8.8 0 01.8-.8h6.3" /></>,
  trash: <><path d="M3.2 4.7h9.6M6 4.7V3.4a.8.8 0 01.8-.8h2.4a.8.8 0 01.8.8v1.3M5 4.7l.5 8.2a.8.8 0 00.8.7h3.4a.8.8 0 00.8-.7l.5-8.2" /></>,
  search: <><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L13.5 13.5" /></>,
  settings: <><path d="M2.5 4.5h5M11 4.5h2.5M2.5 11.5h2.5M8.5 11.5h5" /><circle cx="9" cy="4.5" r="1.7" /><circle cx="6.5" cy="11.5" r="1.7" /></>,
  bolt: <path d="M8.5 1.5L3.5 9h4l-.5 5.5L12.5 7h-4l.5-5.5z" />,
  plus: <path d="M8 3.2v9.6M3.2 8h9.6" />,
};
function MI({ k }) {
  return <></>;
}

function ColMenu({ prop, props, onClose, onPatch, onSort, onHide, onInsert, onDuplicate, onDelete, onFilter, onGroup, onCalc, onFreeze, onAutofill, calcKind, frozen }) {
  const [pane, setPane] = useState(null);   // 'edit' | 'type' | 'calc' | 'sort'
  const calcLabel = (AGGS.find((a) => a.id === calcKind) || {}).label;
  const Item = ({ ic, label, onClick, arrow, cur, badge, danger }) => (
    <button type="button"  onClick={onClick}>
      <span ><MI k={ic} /></span>
      <span >{label}</span>
      {badge ? <span >{badge}</span> : null}
      {cur ? <span >{cur}</span> : null}
      {arrow ? <span ><MI k="chevron" /></span> : null}
    </button>
  );
  const optEditor = () => (
    <div >
      {prop.type === 'formula' ? (
        <>
          <textarea  placeholder='e.g.  {Price} * {Qty}   ·   if({Done}, "✓", "")' value={prop.formula || ''} onChange={(e) => onPatch({ formula: e.target.value })} rows={2} />
          <div >Refs: {props.filter((p) => p.id !== prop.id).slice(0, 5).map((p) => `{${p.name}}`).join('  ')} · {FORMULA_FUNCS.slice(0, 6).join(', ')}…</div>
        </>
      ) : OPTION_TYPES.includes(prop.type) ? (
        <div >
          <div >Options</div>
          {(prop.options || []).map((o) => (
            <div  key={o.id}>
              <button type="button"   onClick={() => { const next = OPTION_COLORS[(OPTION_COLORS.findIndex((c) => c.id === o.color) + 1) % OPTION_COLORS.length].id; onPatch({ options: prop.options.map((x) => (x.id === o.id ? { ...x, color: next } : x)) }); }} title="Change colour" />
              <input  value={o.name} onChange={(e) => onPatch({ options: prop.options.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)) })} />
              <button type="button"  onClick={() => onPatch({ options: prop.options.filter((x) => x.id !== o.id) })}>×</button>
            </div>
          ))}
          <button type="button"  onClick={() => onPatch({ options: [...(prop.options || []), { id: uid('o'), name: 'Option', color: OPTION_COLORS[(prop.options || []).length % OPTION_COLORS.length].id }] })}>+ Add option</button>
        </div>
      ) : (
        <div >No extra settings for this type.</div>
      )}
    </div>
  );
  return (
    <div >
      <div >
        <span >{TYPE_ICON[prop.type]}</span>
        <input  autoFocus value={prop.name} onChange={(e) => onPatch({ name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') onClose(); }} />
        <span  title={`${TYPE_LABEL[prop.type]} property`}><MI k="info" /></span>
      </div>
      <Item ic="edit" label="Edit property" arrow onClick={() => setPane(pane === 'edit' ? null : 'edit')} />
      {pane === 'edit' ? optEditor() : null}
      <Item ic="type" label="Change type" cur={TYPE_LABEL[prop.type]} arrow onClick={() => setPane(pane === 'type' ? null : 'type')} />
      {pane === 'type' ? (
        <div >
          {PROP_TYPES.map((t) => (<button type="button" key={t.value}  onClick={() => { onPatch({ type: t.value, ...(OPTION_TYPES.includes(t.value) && !prop.options ? { options: [] } : {}) }); setPane(null); }}><span >{t.icon}</span>{t.label}</button>))}
        </div>
      ) : null}
      <Item ic="ai" label="AI Autofill" badge="AI" arrow onClick={onAutofill} />
      <div  />
      <Item ic="filter" label="Filter" onClick={onFilter} />
      <Item ic="sort" label="Sort" arrow onClick={() => setPane(pane === 'sort' ? null : 'sort')} />
      {pane === 'sort' ? (
        <div >
          <button type="button"  onClick={() => onSort('asc')}>↑ Ascending</button>
          <button type="button"  onClick={() => onSort('desc')}>↓ Descending</button>
        </div>
      ) : null}
      <Item ic="group" label="Group" onClick={onGroup} />
      <Item ic="calc" label="Calculate" cur={calcLabel && calcLabel !== 'None' ? calcLabel : ''} arrow onClick={() => setPane(pane === 'calc' ? null : 'calc')} />
      {pane === 'calc' ? (<div >{AGGS.map((a) => (<button type="button" key={a.id}  onClick={() => { onCalc(a.id); setPane(null); }}>{a.label}</button>))}</div>) : null}
      <Item ic="freeze" label={frozen ? 'Unfreeze' : 'Freeze up to column'} onClick={onFreeze} />
      <Item ic="hide" label="Hide" onClick={onHide} />
      <Item ic="wrap" label={prop.wrap ? 'Unwrap content' : 'Wrap content'} onClick={() => onPatch({ wrap: !prop.wrap })} />
      <div  />
      <Item ic="insLeft" label="Insert left" onClick={() => onInsert(-1)} />
      <Item ic="insRight" label="Insert right" onClick={() => onInsert(1)} />
      <Item ic="dup" label="Duplicate property" onClick={onDuplicate} />
      <Item ic="trash" label="Delete property" danger onClick={onDelete} />
    </div>
  );
}

const VIEWS = [{ id: 'table', label: 'Table', icon: '▦' }, { id: 'board', label: 'Board', icon: '▤' }, { id: 'gallery', label: 'Gallery', icon: '▢' }, { id: 'list', label: 'List', icon: '☰' }];

export default function PageDatabase({ block, onChange }) {
  const props = block.props && block.props.length ? block.props : [{ id: 'c_name', name: 'Name', type: 'text' }];
  const rows = block.rows || [];
  const view = block.view || 'table';
  const filters = block.filters || [];
  const sorts = block.sorts || [];
  const calc = block.calc || {};
  const freeze = block.freeze || 0;
  const group = block.group || null;
  const [hidden, setHidden] = useState(() => new Set());
  const [menuFor, setMenuFor] = useState(null);
  const [showHidden, setShowHidden] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterAnchor, setFilterAnchor] = useState(null);
  const [viewMenu, setViewMenu] = useState(false);
  const [busyAI, setBusyAI] = useState(null);
  const [openRowId, setOpenRowId] = useState(null);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [tool, setTool] = useState(null);        // open toolbar popover: 'sort' | 'props' | 'ai' | 'new'
  const [toolAnchor, setToolAnchor] = useState(null);

  const patch = (p) => onChange(block.id, p);
  const setProps = (next) => patch({ props: next });
  const setRows = (next) => patch({ rows: next });
  const setCell = (rowId, propId, value) => setRows(rows.map((r) => (r.id === rowId ? { ...r, cells: { ...(r.cells || {}), [propId]: value }, updated_at: nowISO() } : r)));
  const addOption = (propId, opt) => setProps(props.map((p) => (p.id === propId ? { ...p, options: [...(p.options || []), opt] } : p)));
  const patchProp = (propId, pp) => setProps(props.map((p) => (p.id === propId ? { ...p, ...pp } : p)));
  const addRow = (preset) => setRows([...rows, { id: uid('r'), cells: preset || {}, created_at: nowISO(), updated_at: nowISO() }]);
  const delRow = (rowId) => { setRows(rows.filter((r) => r.id !== rowId)); setOpenRowId((c) => (c === rowId ? null : c)); };
  const dupRow = (rowId) => { const src = rows.find((r) => r.id === rowId); if (!src) return; const idx = rows.findIndex((r) => r.id === rowId); const np = { id: uid('r'), cells: { ...(src.cells || {}) }, created_at: nowISO(), updated_at: nowISO() }; setRows([...rows.slice(0, idx + 1), np, ...rows.slice(idx + 1)]); };
  const addProp = () => setProps([...props, { id: uid('c'), name: `Property ${props.length + 1}`, type: 'text' }]);
  const insertProp = (idx, dir) => { const np = { id: uid('c'), name: 'New property', type: 'text' }; const at = dir < 0 ? idx : idx + 1; setProps([...props.slice(0, at), np, ...props.slice(at)]); };
  const duplicateProp = (idx) => { const src = props[idx]; const np = { ...src, id: uid('c'), name: `${src.name} copy`, options: src.options ? src.options.map((o) => ({ ...o })) : undefined }; setProps([...props.slice(0, idx + 1), np, ...props.slice(idx + 1)]); };
  const deleteProp = (propId) => { if (props.length <= 1) return; setProps(props.filter((p) => p.id !== propId)); };
  const setSort = (propId, dir) => patch({ sorts: [{ propId, dir }] });
  const setCalc = (propId, kind) => patch({ calc: { ...calc, [propId]: kind } });
  const addFilter = (propId) => { const p = props.find((x) => x.id === propId); const k = kindOf(p.type); patch({ filters: [...filters, { id: uid('f'), propId, op: OPS_BY_KIND[k][0], value: '' }] }); setFilterOpen(true); };
  const updFilter = (id, pp) => patch({ filters: filters.map((f) => (f.id === id ? { ...f, ...pp } : f)) });
  const delFilter = (id) => patch({ filters: filters.filter((f) => f.id !== id) });

  const runAutofill = async (prop) => {
    setBusyAI(prop.id); setMenuFor(null);
    try {
      const ctx = rows.map((r) => { const o = {}; for (const p of props) { if (p.id === prop.id) continue; o[p.name] = cellText(p, props, r); } return o; });
      const target = { name: prop.name, type: prop.type, options: prop.options || [] };
      const vals = await dbAutofill({ rows: ctx, target });
      let curProps = props; const newOpts = [];
      const nextRows = rows.map((r, i) => {
        const v = vals[i]; if (v == null || v === '') return r;
        let cellVal = v;
        if (prop.type === 'number') cellVal = Number(v) || 0;
        else if (prop.type === 'checkbox') cellVal = /true|yes|1|✓/i.test(String(v));
        else if (prop.type === 'select' || prop.type === 'status') {
          const all = [...(prop.options || []), ...newOpts];
          let opt = all.find((o) => o.name.toLowerCase() === String(v).toLowerCase());
          if (!opt) { opt = { id: uid('o'), name: String(v).slice(0, 60), color: OPTION_COLORS[all.length % OPTION_COLORS.length].id }; newOpts.push(opt); }
          cellVal = opt.id;
        }
        return { ...r, cells: { ...(r.cells || {}), [prop.id]: cellVal }, updated_at: nowISO() };
      });
      if (newOpts.length) curProps = props.map((p) => (p.id === prop.id ? { ...p, options: [...(p.options || []), ...newOpts] } : p));
      onChange(block.id, { props: curProps, rows: nextRows });
      toast(`AI filled “${prop.name}”`, { type: 'success' });
    } catch (e) { toast(e.message || 'AI autofill failed', { type: 'error' }); }
    setBusyAI(null);
  };

  // computed view rows: filter → sort
  let viewRows = rows.filter((r) => filters.every((f) => { const p = props.find((x) => x.id === f.propId); return p ? matchFilter(f, p, props, r) : true; }));
  if (search.trim()) { const sq = search.trim().toLowerCase(); viewRows = viewRows.filter((r) => props.some((p) => cellText(p, props, r).toLowerCase().includes(sq))); }
  if (sorts.length) {
    viewRows = [...viewRows].sort((a, b) => {
      for (const s of sorts) { const p = props.find((x) => x.id === s.propId); if (!p) continue; const av = computed(p, props, a); const bv = computed(p, props, b); let cmp = (p.type === 'number') ? ((Number(av) || 0) - (Number(bv) || 0)) : String(av ?? '').localeCompare(String(bv ?? '')); if (cmp) return s.dir === 'desc' ? -cmp : cmp; }
      return 0;
    });
  }
  const visibleProps = props.filter((p) => !hidden.has(p.id));
  const titleProp = props[0];
  const sortDir = (id) => { const s = sorts.find((x) => x.propId === id); return s ? s.dir : null; };

  const colMenuProps = (p, i) => ({
    prop: p, props, calcKind: calc[p.id], frozen: freeze > 0 && i < freeze,
    onClose: () => setMenuFor(null), onPatch: (pp) => patchProp(p.id, pp),
    onSort: (dir) => { setSort(p.id, dir); setMenuFor(null); },
    onHide: () => { setHidden((h) => new Set([...h, p.id])); setMenuFor(null); },
    onInsert: (dir) => { insertProp(props.findIndex((x) => x.id === p.id), dir); setMenuFor(null); },
    onDuplicate: () => { duplicateProp(props.findIndex((x) => x.id === p.id)); setMenuFor(null); },
    onDelete: () => { deleteProp(p.id); setMenuFor(null); },
    onFilter: () => { addFilter(p.id); setMenuFor(null); },
    onGroup: () => { patch({ group: group === p.id ? null : p.id }); setMenuFor(null); },
    onCalc: (k) => setCalc(p.id, k),
    onFreeze: () => { patch({ freeze: freeze > 0 && i < freeze ? 0 : i + 1 }); setMenuFor(null); },
    onAutofill: () => runAutofill(p),
  });

  return (
    <div  onMouseDown={(e) => e.stopPropagation()}>
      <input  placeholder="Untitled" value={block.dbtitle || ''} onChange={(e) => patch({ dbtitle: e.target.value })} />
      <div >
        <div >
          {VIEWS.map((v) => (<button type="button" key={v.id}  onClick={() => patch({ view: v.id })} title={v.label}><span >{v.icon}</span>{v.label}</button>))}
        </div>
        <div >
          {group ? <button type="button"  onClick={() => patch({ group: null })}>◷ Grouped ✕</button> : null}
          {searchOpen ? <input  autoFocus placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => { if (!search) setSearchOpen(false); }} /> : null}
          <button type="button"  title="Search" onClick={() => setSearchOpen((v) => !v)}><MI k="search" /></button>
          <div >
            <button type="button"  title="Filter" onClick={(e) => { setFilterAnchor(e.currentTarget); setFilterOpen((v) => !v); }}><MI k="filter" />{filters.length ? <span >{filters.length}</span> : null}</button>
            {filterOpen ? <Floating anchorEl={filterAnchor} onClose={() => setFilterOpen(false)}><FilterBar filters={filters} props={props} onAdd={addFilter} onUpd={updFilter} onDel={delFilter} /></Floating> : null}
          </div>
          <div >
            <button type="button"  title="Sort" onClick={(e) => { setToolAnchor(e.currentTarget); setTool(tool === 'sort' ? null : 'sort'); }}><MI k="sort" /></button>
            {tool === 'sort' ? <Floating anchorEl={toolAnchor} onClose={() => setTool(null)}><SortMenu props={props} sorts={sorts} onSet={(s) => { patch({ sorts: s ? [s] : [] }); setTool(null); }} /></Floating> : null}
          </div>
          <button type="button"  title="Automations" onClick={() => toast('Automations are coming soon ⚡', { type: 'info' })}><MI k="bolt" /></button>
          <div >
            <button type="button"  title="AI autofill a column" onClick={(e) => { setToolAnchor(e.currentTarget); setTool(tool === 'ai' ? null : 'ai'); }}><MI k="ai" /></button>
            {tool === 'ai' ? <Floating anchorEl={toolAnchor} onClose={() => setTool(null)}><AiMenu props={props} onPick={(p) => { runAutofill(p); setTool(null); }} /></Floating> : null}
          </div>
          <div >
            <button type="button"  title="Properties" onClick={(e) => { setToolAnchor(e.currentTarget); setTool(tool === 'props' ? null : 'props'); }}><MI k="settings" /></button>
            {tool === 'props' ? <Floating anchorEl={toolAnchor} onClose={() => setTool(null)}><PropsMenu props={props} hidden={hidden} onToggle={(id) => setHidden((h) => { const n = new Set(h); if (n.has(id)) n.delete(id); else n.add(id); return n; })} /></Floating> : null}
          </div>
          <button type="button"  onClick={() => addRow()}><MI k="plus" /> New</button>
        </div>
      </div>

      {view === 'table' ? (
        <TableView {...{ visibleProps, props, viewRows, group, calc, freeze, hidden, sortDir, menuFor, setMenuFor, colMenuProps, setCell, addOption, addRow, delRow, dupRow, addProp, busyAI, onOpenRow: setOpenRowId }} />
      ) : view === 'board' ? (
        <BoardView {...{ block, props, viewRows, titleProp, onChange, patch, addRow, setCell, onOpenRow: setOpenRowId }} />
      ) : view === 'gallery' ? (
        <CardsView grid {...{ props, viewRows, titleProp, setCell, addRow, onOpenRow: setOpenRowId }} />
      ) : (
        <CardsView {...{ props, viewRows, titleProp, setCell, addRow, onOpenRow: setOpenRowId }} />
      )}

      {openRowId ? <RowModal row={rows.find((r) => r.id === openRowId)} props={props} titleProp={titleProp} onClose={() => setOpenRowId(null)} onSetCell={(pid, v) => setCell(openRowId, pid, v)} onAddOption={addOption} /> : null}

      {showHidden && hidden.size ? (<div >{[...hidden].map((id) => { const p = props.find((x) => x.id === id); return p ? <button type="button" key={id}  onClick={() => setHidden((h) => { const n = new Set(h); n.delete(id); return n; })}>Show “{p.name}”</button> : null; })}</div>) : null}
    </div>
  );
}

// ── ROW MODAL — open a record as a detail panel (Notion's "open as page") ──
function RowModal({ row, props, titleProp, onClose, onSetCell, onAddOption }) {
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  if (!row) return null;
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div  onMouseDown={onClose}>
      <div  onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div >
          <input  value={(row.cells || {})[titleProp.id] || ''} placeholder="Untitled" onChange={(e) => onSetCell(titleProp.id, e.target.value)} autoFocus />
          <button  onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div >
          {props.filter((p) => p.id !== titleProp.id).map((p) => (
            <div  key={p.id}>
              <span ><span >{TYPE_ICON[p.type]}</span>{p.name}</span>
              <div ><Cell prop={p} props={props} row={row} wrap onSet={(v) => onSetCell(p.id, v)} onAddOption={(o) => onAddOption(p.id, o)} /></div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ── filter bar popover (rendered inside a Floating portal — outside-click handled there) ──
function FilterBar({ filters, props, onAdd, onUpd, onDel }) {
  const [pick, setPick] = useState(false);
  return (
    <div >
      <div >Filters</div>
      {filters.length === 0 ? <div >No filters yet</div> : null}
      {filters.map((f) => { const p = props.find((x) => x.id === f.propId); if (!p) return null; const ops = OPS_BY_KIND[kindOf(p.type)]; const needsVal = !['empty', 'not_empty', 'is_checked', 'is_unchecked'].includes(f.op); return (
        <div  key={f.id}>
          <span >{p.name}</span>
          <select  value={f.op} onChange={(e) => onUpd(f.id, { op: e.target.value })}>{ops.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}</select>
          {needsVal ? (OPTION_TYPES.includes(p.type)
            ? <select  value={f.value || ''} onChange={(e) => onUpd(f.id, { value: e.target.value })}><option value="">…</option>{(p.options || []).map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}</select>
            : <input  type={p.type === 'number' ? 'number' : p.type === 'date' ? 'date' : 'text'} value={f.value || ''} onChange={(e) => onUpd(f.id, { value: e.target.value })} placeholder="value" />) : null}
          <button type="button"  onClick={() => onDel(f.id)}>×</button>
        </div>
      ); })}
      <div >
        <button type="button"  onClick={() => setPick((v) => !v)}>+ Add filter</button>
        {pick ? <div >{props.map((p) => <button type="button" key={p.id} onClick={() => { onAdd(p.id); setPick(false); }}><span >{TYPE_ICON[p.type]}</span>{p.name}</button>)}</div> : null}
      </div>
    </div>
  );
}

// ── toolbar popovers: Sort · Properties · AI autofill ──
function SortMenu({ props, sorts, onSet }) {
  const cur = sorts[0];
  return (
    <div >
      <div >Sort by</div>
      {props.map((p) => {
        const active = cur && cur.propId === p.id;
        return (
          <button type="button" key={p.id}  onClick={() => onSet(active && cur.dir === 'asc' ? { propId: p.id, dir: 'desc' } : active && cur.dir === 'desc' ? null : { propId: p.id, dir: 'asc' })}>
            <span >{TYPE_ICON[p.type]}</span>
            <span >{p.name}</span>
            {active ? <span >{cur.dir === 'asc' ? '↑ Asc' : '↓ Desc'}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
function PropsMenu({ props, hidden, onToggle }) {
  return (
    <div >
      <div >Properties</div>
      {props.map((p) => (
        <button type="button" key={p.id}  onClick={() => onToggle(p.id)}>
          <span >{TYPE_ICON[p.type]}</span>
          <span >{p.name}</span>
          <span ><MI k="hide" /></span>
        </button>
      ))}
    </div>
  );
}
function AiMenu({ props, onPick }) {
  const fillable = props.filter((p) => !READONLY_TYPES.includes(p.type));
  return (
    <div >
      <div >✦ AI — autofill a column</div>
      {fillable.length ? fillable.map((p) => (
        <button type="button" key={p.id}  onClick={() => onPick(p)}>
          <span >{TYPE_ICON[p.type]}</span><span >{p.name}</span>
        </button>
      )) : <div  >No fillable columns</div>}
    </div>
  );
}

// ── TABLE view ──
function TableView({ visibleProps, props, viewRows, group, calc, freeze, sortDir, menuFor, setMenuFor, colMenuProps, setCell, addOption, addRow, delRow, dupRow, addProp, busyAI, onOpenRow }) {
  const [colAnchor, setColAnchor] = useState(null);
  const groupProp = group ? props.find((p) => p.id === group) : null;
  const frozenLeft = (i) => { let l = 0; for (let k = 0; k < i && k < freeze; k += 1) l += (visibleProps[k].width || 168); return l; };
  const Header = () => (
    <thead><tr>
      {visibleProps.map((p, i) => {
        const isFroz = freeze > 0 && i < freeze;
        return (<th key={p.id}  >
          <button type="button"  onClick={(e) => { setColAnchor(e.currentTarget); setMenuFor(menuFor === p.id ? null : p.id); }}>
            <span >{TYPE_ICON[p.type]}</span><span >{p.name}</span>
            {busyAI === p.id ? <span  /> : null}
            {sortDir(p.id) ? <span >{sortDir(p.id) === 'asc' ? '↑' : '↓'}</span> : null}
            <span ><Caret /></span>
          </button>
          {menuFor === p.id ? <Floating anchorEl={colAnchor} onClose={() => setMenuFor(null)}><ColMenu {...colMenuProps(p, i)} /></Floating> : null}
        </th>);
      })}
      <th ><button type="button"  onClick={addProp} title="Add property">+</button></th>
    </tr></thead>
  );
  const Row = (r) => (
    <tr key={r.id} >
      {visibleProps.map((p, i) => { const isFroz = freeze > 0 && i < freeze; const isTitle = i === 0; return (
        <td key={p.id}  >
          <div >
            <Cell prop={p} props={props} row={r} wrap={p.wrap} onSet={(v) => setCell(r.id, p.id, v)} onAddOption={(o) => addOption(p.id, o)} />
            {isTitle ? <button type="button"  title="Open as page" onClick={() => onOpenRow(r.id)}><></></button> : null}
          </div>
        </td>
      ); })}
      <td >
        <div >
          <button type="button"  onClick={() => dupRow(r.id)} title="Duplicate row">⧉</button>
          <button type="button"  onClick={() => delRow(r.id)} title="Delete row">×</button>
        </div>
      </td>
    </tr>
  );
  const Footer = () => (Object.values(calc).some((v) => v && v !== 'none') ? (
    <tfoot><tr>{visibleProps.map((p) => <td key={p.id} >{calc[p.id] && calc[p.id] !== 'none' ? <span >{aggregate(calc[p.id], p, props, viewRows)}<span > {(AGGS.find((a) => a.id === calc[p.id]) || {}).label}</span></span> : null}</td>)}<td /></tr></tfoot>
  ) : null);

  const groups = group ? (() => { const m = new Map(); for (const r of viewRows) { const k = cellText(groupProp, props, r) || '∅'; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m.entries()]; })() : null;

  return (
    <>
      <div >
        {groups ? groups.map(([k, grows]) => (
          <div  key={k}>
            <div ><span >{k === '∅' ? 'No ' + groupProp.name : k}</span><span >{grows.length}</span></div>
            <table >{Header()}<tbody>{grows.map(Row)}</tbody></table>
          </div>
        )) : (
          <table >{Header()}<tbody>
            {viewRows.length ? viewRows.map(Row) : (
              <tr><td  colSpan={visibleProps.length + 1}>
                <div ><span >▦</span><span>No records yet</span><button type="button" onClick={() => addRow()}>+ Add a row</button></div>
              </td></tr>
            )}
          </tbody>{Footer()}</table>
        )}
      </div>
      <button type="button"  onClick={() => addRow()}>+ New row</button>
    </>
  );
}

// ── BOARD (Kanban) view — drag cards to change the group property ──
function BoardView({ block, props, viewRows, titleProp, patch, addRow, setCell }) {
  const groupId = block.boardGroup || (props.find((p) => p.type === 'status') || props.find((p) => p.type === 'select') || {}).id || null;
  const gp = props.find((p) => p.id === groupId);
  const [drag, setDrag] = useState(null);
  if (!gp || !OPTION_TYPES.includes(gp.type)) {
    return (<div >Board needs a <b>Select</b> or <b>Status</b> property. {props.length ? <button type="button"  onClick={() => { const np = { id: uid('c'), name: 'Status', type: 'status', options: [] }; patch({ props: [...props, np], boardGroup: np.id }); }}>+ Add Status</button> : null}</div>);
  }
  const cols = [...(gp.options || []).map((o) => ({ id: o.id, name: o.name, color: o.color })), { id: '', name: `No ${gp.name}`, color: 'gray' }];
  const cardOf = () => props.filter((p) => p.id !== titleProp.id && p.id !== groupId).slice(0, 4);
  return (
    <div >
      {cols.map((c) => {
        const cr = viewRows.filter((r) => (gp.type === 'multi_select' ? (Array.isArray((r.cells || {})[groupId]) ? (r.cells || {})[groupId].includes(c.id) : !c.id) : ((r.cells || {})[groupId] || '') === c.id));
        return (
          <div  key={c.id || 'none'} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag) { setCell(drag, groupId, gp.type === 'multi_select' ? (c.id ? [c.id] : []) : c.id); setDrag(null); } }}>
            <div ><span  >{c.name}</span><span >{cr.length}</span></div>
            <div >
              {cr.map((r) => (
                <div  key={r.id} draggable onDragStart={() => setDrag(r.id)} onDragEnd={() => setDrag(null)}>
                  <input  value={(r.cells || {})[titleProp.id] || ''} placeholder="Untitled" onChange={(e) => setCell(r.id, titleProp.id, e.target.value)} />
                  <div >{cardOf(r).map((p) => { const t = cellText(p, props, r); return t ? <span  key={p.id}>{t}</span> : null; })}</div>
                </div>
              ))}
              <button type="button"  onClick={() => addRow(c.id ? { [groupId]: gp.type === 'multi_select' ? [c.id] : c.id } : {})}>+ New</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── GALLERY / LIST view ──
function CardsView({ grid, props, viewRows, titleProp, setCell, addRow, onOpenRow }) {
  const meta = (r) => props.filter((p) => p.id !== titleProp.id).slice(0, grid ? 5 : 6).map((p) => ({ p, t: cellText(p, props, r) })).filter((x) => x.t);
  return (
    <>
      <div >
        {viewRows.map((r) => (
          <div  key={r.id}>
            <div >
              <input  value={(r.cells || {})[titleProp.id] || ''} placeholder="Untitled" onChange={(e) => setCell(r.id, titleProp.id, e.target.value)} />
              {onOpenRow ? <button type="button"  title="Open as page" onClick={() => onOpenRow(r.id)}><></></button> : null}
            </div>
            <div >{meta(r).map(({ p, t }) => <span  key={p.id}><span >{p.name}</span> {t}</span>)}</div>
          </div>
        ))}
      </div>
      <button type="button"  onClick={() => addRow()}>+ New row</button>
    </>
  );
}
