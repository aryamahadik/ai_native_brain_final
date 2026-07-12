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
import { Icon, Button, IconButton, Chip } from '@/components/atmos-ui';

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
  return createPortal(
    <div ref={ref} className="menu" style={style}>{children}</div>,
    document.body,
  );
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

// ── select / status / multi-select editor cell (popover PORTALED so it never clips inside the table) ──
function OptionCell({ prop, value, multi, onSet, onAddOption }) {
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
    <div style={{ width: '100%' }}>
      <button ref={btnRef} type="button" className="row gap1 wrap" style={{ width: '100%', minHeight: 26, padding: '3px 4px', border: 0, background: 'none', cursor: 'pointer', textAlign: 'left' }} onClick={() => setOpen((o) => !o)}>
        {selected.length ? selected.map((id) => (byId[id] ? (
          <span key={id} className="chip" style={{ background: `${colorHex(byId[id].color)}22`, borderColor: `${colorHex(byId[id].color)}55`, color: 'var(--text)' }}>{byId[id].name}</span>
        ) : null)) : <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>Empty</span>}
      </button>
      {open ? (
        <Floating anchorEl={btnRef.current} onClose={() => setOpen(false)}>
          <div style={{ minWidth: 220, padding: 6 }}>
            <input className="input" autoFocus placeholder="Search or create…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && q.trim() && !exact) create(); }} style={{ marginBottom: 6 }} />
            <div className="col gap1" style={{ maxHeight: 220, overflowY: 'auto' }}>
              {filtered.map((o) => (
                <button type="button" key={o.id} className="menu__item" onClick={() => toggle(o.id)}>
                  <span className="dot" style={{ background: colorHex(o.color) }} />
                  <span className="menu__item-t">{o.name}</span>
                  {selected.includes(o.id) ? <Icon name="check" size={13} /> : null}
                </button>
              ))}
              {q.trim() && !exact ? <button type="button" className="menu__item" onClick={create}>+ Create <span className="strong">{q.trim()}</span></button> : null}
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
    return <div className="mono faint" style={{ fontSize: 'var(--t-xs)', padding: '3px 4px' }}>{txt || <span>—</span>}</div>;
  }
  if (t === 'checkbox') return <div style={{ padding: '3px 4px' }}><input type="checkbox" checked={!!raw} onChange={(e) => onSet(e.target.checked)} /></div>;
  if (t === 'number') return <input className="input" style={{ border: 0, background: 'none', width: '100%' }} type="number" value={raw ?? ''} onChange={(e) => onSet(e.target.value === '' ? '' : Number(e.target.value))} />;
  if (t === 'date') return <input className="input" style={{ border: 0, background: 'none', width: '100%' }} type="date" value={raw || ''} onChange={(e) => onSet(e.target.value)} />;
  if (t === 'url' || t === 'email' || t === 'phone') return <input className="input" style={{ border: 0, background: 'none', width: '100%' }} type={t === 'email' ? 'email' : t === 'phone' ? 'tel' : 'url'} placeholder={t === 'url' ? 'https://…' : t === 'email' ? 'name@…' : '+1…'} value={raw || ''} onChange={(e) => onSet(e.target.value)} />;
  if (t === 'select' || t === 'status') return <OptionCell prop={prop} value={raw} onSet={onSet} onAddOption={onAddOption} />;
  if (t === 'multi_select') return <OptionCell prop={prop} value={raw} multi onSet={onSet} onAddOption={onAddOption} />;
  if (t === 'person') return <PersonCell value={raw} onSet={onSet} />;
  // text cell — @-mention enabled, renders mentions as avatar chips (type @ to tag a workspace member)
  return <MentionCell className="input" style={{ border: 0, background: 'none', width: '100%', whiteSpace: wrap ? 'pre-wrap' : 'nowrap' }} value={raw || ''} onChange={onSet} />;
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
    <div style={{ width: '100%' }}>
      <button ref={btnRef} type="button" className="row gap1 wrap" style={{ width: '100%', minHeight: 26, padding: '3px 4px', border: 0, background: 'none', cursor: 'pointer', textAlign: 'left' }} onClick={() => setOpen((o) => !o)}>
        {selected.length ? selected.map((s, i) => (
          <span key={s.id || i} className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 15, height: 15, borderRadius: '50%', backgroundImage: avatarBg(s.avatar, s.id || s.name), backgroundSize: 'cover', flex: 'none' }} />
            {s.name || s}
          </span>
        )) : <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>Empty</span>}
      </button>
      {open ? (
        <Floating anchorEl={btnRef.current} onClose={() => setOpen(false)}>
          <div style={{ minWidth: 232, padding: 6 }}>
            <input className="input" autoFocus placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 6 }} />
            <div className="col gap1" style={{ maxHeight: 240, overflowY: 'auto' }}>
              {filtered.length ? filtered.map((m) => (
                <button type="button" key={m.id} className="menu__item" onClick={() => toggle(m)}>
                  <span style={{ width: 20, height: 20, borderRadius: '50%', backgroundImage: avatarBg(m.avatar, m.email || m.id), backgroundSize: 'cover', flex: 'none' }} />
                  <span className="menu__item-t">{m.name}{m.is_me ? ' (you)' : ''}</span>
                  {has(m.id) ? <Icon name="check" size={13} /> : null}
                </button>
              )) : <div className="faint" style={{ padding: '10px 8px', fontSize: 'var(--t-sm)' }}>No members</div>}
            </div>
          </div>
        </Floating>
      ) : null}
    </div>
  );
}

// ── column header menu ──
function MI({ k }) {
  return <Icon name={ICON_MAP[k] || 'dots'} size={13} />;
}
const ICON_MAP = {
  chevron: 'chevRight', info: 'help', edit: 'edit', type: 'refresh', ai: 'spark', filter: 'filter', sort: 'arrowUp',
  group: 'grid', calc: 'chart', freeze: 'flag', hide: 'eye', wrap: 'move', insLeft: 'arrowR', insRight: 'arrowR',
  dup: 'copy', trash: 'trash', search: 'search', settings: 'settings', bolt: 'bolt', plus: 'plus',
};

function ColMenu({ prop, props, onClose, onPatch, onSort, onHide, onInsert, onDuplicate, onDelete, onFilter, onGroup, onCalc, onFreeze, onAutofill, calcKind, frozen }) {
  const [pane, setPane] = useState(null);   // 'edit' | 'type' | 'calc' | 'sort'
  const calcLabel = (AGGS.find((a) => a.id === calcKind) || {}).label;
  const Item = ({ ic, label, onClick, arrow, cur, badge, danger }) => (
    <button type="button" className={`menu__item${danger ? ' menu__item--danger' : ''}`} onClick={onClick}>
      <MI k={ic} />
      <span className="menu__item-t">{label}</span>
      {badge ? <span className="chip chip--mono chip--accent" style={{ fontSize: 9 }}>{badge}</span> : null}
      {cur ? <span className="menu__item-sub">{cur}</span> : null}
      {arrow ? <MI k="chevron" /> : null}
    </button>
  );
  const optEditor = () => (
    <div style={{ padding: '4px 9px 8px' }}>
      {prop.type === 'formula' ? (
        <>
          <textarea className="input" style={{ width: '100%', fontFamily: 'var(--mono)', fontSize: 'var(--t-xs)' }} placeholder='e.g.  {Price} * {Qty}   ·   if({Done}, "✓", "")' value={prop.formula || ''} onChange={(e) => onPatch({ formula: e.target.value })} rows={2} />
          <div className="faint" style={{ fontSize: 9, marginTop: 4 }}>Refs: {props.filter((p) => p.id !== prop.id).slice(0, 5).map((p) => `{${p.name}}`).join('  ')} · {FORMULA_FUNCS.slice(0, 6).join(', ')}…</div>
        </>
      ) : OPTION_TYPES.includes(prop.type) ? (
        <div className="col gap1">
          <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em' }}>Options</div>
          {(prop.options || []).map((o) => (
            <div className="row gap1" key={o.id}>
              <button type="button" title="Change colour" style={{ width: 14, height: 14, borderRadius: '50%', border: 0, background: colorHex(o.color), cursor: 'pointer', flex: 'none' }}
                onClick={() => { const next = OPTION_COLORS[(OPTION_COLORS.findIndex((c) => c.id === o.color) + 1) % OPTION_COLORS.length].id; onPatch({ options: prop.options.map((x) => (x.id === o.id ? { ...x, color: next } : x)) }); }} />
              <input className="input" style={{ flex: 1, height: 26, fontSize: 'var(--t-sm)' }} value={o.name} onChange={(e) => onPatch({ options: prop.options.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)) })} />
              <button type="button" className="faint" style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => onPatch({ options: prop.options.filter((x) => x.id !== o.id) })}>×</button>
            </div>
          ))}
          <button type="button" className="menu__item" onClick={() => onPatch({ options: [...(prop.options || []), { id: uid('o'), name: 'Option', color: OPTION_COLORS[(prop.options || []).length % OPTION_COLORS.length].id }] })}>+ Add option</button>
        </div>
      ) : (
        <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>No extra settings for this type.</div>
      )}
    </div>
  );
  return (
    <div style={{ minWidth: 236, maxHeight: 420, overflowY: 'auto', padding: 5 }}>
      <div className="row gap2" style={{ padding: '6px 9px' }}>
        <span className="faint">{TYPE_ICON[prop.type]}</span>
        <input className="input" style={{ flex: 1, border: 0, background: 'none', fontWeight: 600, padding: 0 }} autoFocus value={prop.name} onChange={(e) => onPatch({ name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') onClose(); }} />
        <span className="faint" title={`${TYPE_LABEL[prop.type]} property`}><MI k="info" /></span>
      </div>
      <Item ic="edit" label="Edit property" arrow onClick={() => setPane(pane === 'edit' ? null : 'edit')} />
      {pane === 'edit' ? optEditor() : null}
      <Item ic="type" label="Change type" cur={TYPE_LABEL[prop.type]} arrow onClick={() => setPane(pane === 'type' ? null : 'type')} />
      {pane === 'type' ? (
        <div className="col gap1" style={{ padding: '4px 9px 8px', maxHeight: 200, overflowY: 'auto' }}>
          {PROP_TYPES.map((t) => (<button type="button" key={t.value} className="menu__item" onClick={() => { onPatch({ type: t.value, ...(OPTION_TYPES.includes(t.value) && !prop.options ? { options: [] } : {}) }); setPane(null); }}><span className="faint">{t.icon}</span><span className="menu__item-t">{t.label}</span></button>))}
        </div>
      ) : null}
      <Item ic="ai" label="AI Autofill" badge="AI" arrow onClick={onAutofill} />
      <div className="menu__sep" />
      <Item ic="filter" label="Filter" onClick={onFilter} />
      <Item ic="sort" label="Sort" arrow onClick={() => setPane(pane === 'sort' ? null : 'sort')} />
      {pane === 'sort' ? (
        <div className="col gap1" style={{ padding: '4px 9px 8px' }}>
          <button type="button" className="menu__item" onClick={() => onSort('asc')}>↑ Ascending</button>
          <button type="button" className="menu__item" onClick={() => onSort('desc')}>↓ Descending</button>
        </div>
      ) : null}
      <Item ic="group" label="Group" onClick={onGroup} />
      <Item ic="calc" label="Calculate" cur={calcLabel && calcLabel !== 'None' ? calcLabel : ''} arrow onClick={() => setPane(pane === 'calc' ? null : 'calc')} />
      {pane === 'calc' ? (<div className="col gap1" style={{ padding: '4px 9px 8px', maxHeight: 200, overflowY: 'auto' }}>{AGGS.map((a) => (<button type="button" key={a.id} className="menu__item" onClick={() => { onCalc(a.id); setPane(null); }}>{a.label}</button>))}</div>) : null}
      <Item ic="freeze" label={frozen ? 'Unfreeze' : 'Freeze up to column'} onClick={onFreeze} />
      <Item ic="hide" label="Hide" onClick={onHide} />
      <Item ic="wrap" label={prop.wrap ? 'Unwrap content' : 'Wrap content'} onClick={() => onPatch({ wrap: !prop.wrap })} />
      <div className="menu__sep" />
      <Item ic="insLeft" label="Insert left" onClick={() => onInsert(-1)} />
      <Item ic="insRight" label="Insert right" onClick={() => onInsert(1)} />
      <Item ic="dup" label="Duplicate property" onClick={onDuplicate} />
      <Item ic="trash" label="Delete property" danger onClick={onDelete} />
    </div>
  );
}

const VIEWS = [{ id: 'table', label: 'Table', icon: '▦' }, { id: 'board', label: 'Board', icon: '▤' }, { id: 'gallery', label: 'Gallery', icon: '▢' }, { id: 'list', label: 'List', icon: '☰' }];

export default function PageDatabase({ block, onChange, locked = false }) {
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
    if (locked || busyAI) return;
    setBusyAI(prop.id); setMenuFor(null);
    try {
      const ctx = rows.map((r) => { const o = {}; for (const p of props) { if (p.id === prop.id) continue; o[p.name] = cellText(p, props, r); } return o; });
      const target = { name: prop.name, type: prop.type, options: prop.options || [] };
      const vals = await dbAutofill({ rows: ctx, target });
      let curProps = props; const newOpts = [];
      const nextRows = rows.map((r, i) => {
        const v = vals[i]; if (v == null || v === '') return r;
        let cellVal = v;
        if (prop.type === 'number') {
          const number = Number(v);
          if (!Number.isFinite(number)) return r;
          cellVal = number;
        } else if (prop.type === 'checkbox') cellVal = typeof v === 'boolean' ? v : /true|yes|1|✓/i.test(String(v));
        else if (prop.type === 'select' || prop.type === 'status') {
          const all = [...(prop.options || []), ...newOpts];
          let opt = all.find((o) => o.name.toLowerCase() === String(v).toLowerCase());
          if (!opt) { opt = { id: uid('o'), name: String(v).slice(0, 60), color: OPTION_COLORS[all.length % OPTION_COLORS.length].id }; newOpts.push(opt); }
          cellVal = opt.id;
        } else if (prop.type === 'multi_select') {
          const requested = Array.isArray(v) ? v : String(v).split(',').map((part) => part.trim()).filter(Boolean);
          const ids = [];
          for (const value of requested) {
            const all = [...(prop.options || []), ...newOpts];
            let opt = all.find((o) => o.name.toLowerCase() === String(value).toLowerCase());
            if (!opt) {
              opt = { id: uid('o'), name: String(value).slice(0, 60), color: OPTION_COLORS[all.length % OPTION_COLORS.length].id };
              newOpts.push(opt);
            }
            if (!ids.includes(opt.id)) ids.push(opt.id);
          }
          cellVal = ids;
        }
        return { ...r, cells: { ...(r.cells || {}), [prop.id]: cellVal }, updated_at: nowISO() };
      });
      if (newOpts.length) curProps = props.map((p) => (p.id === prop.id ? { ...p, options: [...(p.options || []), ...newOpts] } : p));
      onChange(block.id, { props: curProps, rows: nextRows });
      toast(`AI filled "${prop.name}"`, { type: 'success' });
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
    <fieldset disabled={locked} aria-label={locked ? 'Locked database' : undefined} style={{ border: 0, minWidth: 0, margin: 0, padding: 0 }}>
    <div className="card card--fill" style={{ margin: '14px 0', overflow: 'visible', opacity: locked ? 0.72 : 1 }} onMouseDown={(e) => e.stopPropagation()}>
      <input className="input" style={{ border: 0, background: 'none', fontSize: 'var(--t-lg)', fontWeight: 600, padding: '12px 14px 4px', width: '100%' }} placeholder="Untitled" value={block.dbtitle || ''} onChange={(e) => patch({ dbtitle: e.target.value })} />
      <div className="row gap2 between wrap" style={{ padding: '6px 10px', borderBottom: '1px solid var(--hairline)' }}>
        <div className="row gap1">
          {VIEWS.map((v) => (
            <button type="button" key={v.id} className={`chip${view === v.id ? ' chip--active' : ''}`} style={{ cursor: 'pointer', border: view === v.id ? undefined : '1px solid transparent' }} onClick={() => patch({ view: v.id })} title={v.label}>
              <span>{v.icon}</span>{v.label}
            </button>
          ))}
        </div>
        <div className="row gap1">
          {group ? <button type="button" className="chip" style={{ cursor: 'pointer' }} onClick={() => patch({ group: null })}>◷ Grouped ✕</button> : null}
          {searchOpen ? <input className="input" style={{ height: 28, width: 150 }} autoFocus placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => { if (!search) setSearchOpen(false); }} /> : null}
          <IconButton size="sm" variant="ghost" title="Search" onClick={() => setSearchOpen((v) => !v)}><MI k="search" /></IconButton>
          <div style={{ position: 'relative' }}>
            <IconButton size="sm" variant="ghost" title="Filter" onClick={(e) => { setFilterAnchor(e.currentTarget); setFilterOpen((v) => !v); }}>
              <MI k="filter" />{filters.length ? <span className="chip chip--mono" style={{ position: 'absolute', top: -4, right: -4, fontSize: 8, padding: '0 4px' }}>{filters.length}</span> : null}
            </IconButton>
            {filterOpen ? <Floating anchorEl={filterAnchor} onClose={() => setFilterOpen(false)}><FilterBar filters={filters} props={props} onAdd={addFilter} onUpd={updFilter} onDel={delFilter} /></Floating> : null}
          </div>
          <div style={{ position: 'relative' }}>
            <IconButton size="sm" variant="ghost" title="Sort" onClick={(e) => { setToolAnchor(e.currentTarget); setTool(tool === 'sort' ? null : 'sort'); }}><MI k="sort" /></IconButton>
            {tool === 'sort' ? <Floating anchorEl={toolAnchor} onClose={() => setTool(null)}><SortMenu props={props} sorts={sorts} onSet={(s) => { patch({ sorts: s ? [s] : [] }); setTool(null); }} /></Floating> : null}
          </div>
          <IconButton size="sm" variant="ghost" title="Automations" onClick={() => toast('Automations are coming soon ⚡', { type: 'info' })}><MI k="bolt" /></IconButton>
          <div style={{ position: 'relative' }}>
            <IconButton size="sm" variant="ghost" title="AI autofill a column" onClick={(e) => { setToolAnchor(e.currentTarget); setTool(tool === 'ai' ? null : 'ai'); }}><MI k="ai" /></IconButton>
            {tool === 'ai' ? <Floating anchorEl={toolAnchor} onClose={() => setTool(null)}><AiMenu props={props} onPick={(p) => { runAutofill(p); setTool(null); }} /></Floating> : null}
          </div>
          <div style={{ position: 'relative' }}>
            <IconButton size="sm" variant="ghost" title="Properties" onClick={(e) => { setToolAnchor(e.currentTarget); setTool(tool === 'props' ? null : 'props'); }}><MI k="settings" /></IconButton>
            {tool === 'props' ? <Floating anchorEl={toolAnchor} onClose={() => setTool(null)}><PropsMenu props={props} hidden={hidden} onToggle={(id) => setHidden((h) => { const n = new Set(h); if (n.has(id)) n.delete(id); else n.add(id); return n; })} /></Floating> : null}
          </div>
          <Button size="sm" variant="ghost" icon="plus" onClick={() => addRow()}>New</Button>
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

      {showHidden && hidden.size ? (
        <div className="row gap1 wrap" style={{ padding: '6px 10px' }}>
          {[...hidden].map((id) => { const p = props.find((x) => x.id === id); return p ? <button type="button" key={id} className="chip" style={{ cursor: 'pointer' }} onClick={() => setHidden((h) => { const n = new Set(h); n.delete(id); return n; })}>Show "{p.name}"</button> : null; })}
        </div>
      ) : null}
    </div>
    </fieldset>
  );
}

// ── ROW MODAL — open a record as a detail panel (Notion's "open as page") ──
function RowModal({ row, props, titleProp, onClose, onSetCell, onAddOption }) {
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  if (!row) return null;
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="modal-scrim" style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 1200, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '6vh' }} onMouseDown={onClose}>
      <div className="modal" style={{ width: 560, maxHeight: '86vh', overflowY: 'auto' }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="row gap2 between" style={{ padding: '14px 18px', borderBottom: '1px solid var(--hairline)' }}>
          <input className="input" style={{ flex: 1, border: 0, background: 'none', fontSize: 'var(--t-xl)', fontWeight: 600, padding: 0 }} value={(row.cells || {})[titleProp.id] || ''} placeholder="Untitled" onChange={(e) => onSetCell(titleProp.id, e.target.value)} autoFocus />
          <IconButton size="sm" variant="ghost" onClick={onClose} aria-label="Close"><Icon name="x" size={15} /></IconButton>
        </div>
        <div className="col gap2" style={{ padding: '14px 18px' }}>
          {props.filter((p) => p.id !== titleProp.id).map((p) => (
            <div className="row gap3" key={p.id} style={{ alignItems: 'flex-start' }}>
              <span className="faint row gap1" style={{ width: 128, flex: 'none', fontSize: 'var(--t-xs)', marginTop: 6 }}><span>{TYPE_ICON[p.type]}</span>{p.name}</span>
              <div className="grow"><Cell prop={p} props={props} row={row} wrap onSet={(v) => onSetCell(p.id, v)} onAddOption={(o) => onAddOption(p.id, o)} /></div>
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
    <div style={{ minWidth: 280, padding: 10 }}>
      <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 6 }}>Filters</div>
      {filters.length === 0 ? <div className="faint" style={{ fontSize: 'var(--t-sm)', marginBottom: 8 }}>No filters yet</div> : null}
      {filters.map((f) => {
        const p = props.find((x) => x.id === f.propId); if (!p) return null;
        const ops = OPS_BY_KIND[kindOf(p.type)];
        const needsVal = !['empty', 'not_empty', 'is_checked', 'is_unchecked'].includes(f.op);
        return (
          <div className="row gap2" key={f.id} style={{ marginBottom: 6 }}>
            <span className="chip" style={{ flex: 'none' }}>{p.name}</span>
            <select className="input" style={{ height: 28, fontSize: 'var(--t-xs)' }} value={f.op} onChange={(e) => onUpd(f.id, { op: e.target.value })}>{ops.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}</select>
            {needsVal ? (OPTION_TYPES.includes(p.type)
              ? <select className="input" style={{ height: 28, fontSize: 'var(--t-xs)' }} value={f.value || ''} onChange={(e) => onUpd(f.id, { value: e.target.value })}><option value="">…</option>{(p.options || []).map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}</select>
              : <input className="input" style={{ height: 28, fontSize: 'var(--t-xs)' }} type={p.type === 'number' ? 'number' : p.type === 'date' ? 'date' : 'text'} value={f.value || ''} onChange={(e) => onUpd(f.id, { value: e.target.value })} placeholder="value" />) : null}
            <button type="button" className="faint" style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => onDel(f.id)}>×</button>
          </div>
        );
      })}
      <div style={{ position: 'relative' }}>
        <button type="button" className="menu__item" onClick={() => setPick((v) => !v)}>+ Add filter</button>
        {pick ? <div className="col gap1" style={{ marginTop: 4, maxHeight: 200, overflowY: 'auto' }}>{props.map((p) => <button type="button" className="menu__item" key={p.id} onClick={() => { onAdd(p.id); setPick(false); }}><span className="faint">{TYPE_ICON[p.type]}</span>{p.name}</button>)}</div> : null}
      </div>
    </div>
  );
}

// ── toolbar popovers: Sort · Properties · AI autofill ──
function SortMenu({ props, sorts, onSet }) {
  const cur = sorts[0];
  return (
    <div style={{ minWidth: 200, padding: 5 }}>
      <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', padding: '4px 9px' }}>Sort by</div>
      {props.map((p) => {
        const active = cur && cur.propId === p.id;
        return (
          <button type="button" key={p.id} className="menu__item" onClick={() => onSet(active && cur.dir === 'asc' ? { propId: p.id, dir: 'desc' } : active && cur.dir === 'desc' ? null : { propId: p.id, dir: 'asc' })}>
            <span className="faint">{TYPE_ICON[p.type]}</span>
            <span className="menu__item-t">{p.name}</span>
            {active ? <span className="menu__item-sub">{cur.dir === 'asc' ? '↑ Asc' : '↓ Desc'}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
function PropsMenu({ props, hidden, onToggle }) {
  return (
    <div style={{ minWidth: 200, padding: 5 }}>
      <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', padding: '4px 9px' }}>Properties</div>
      {props.map((p) => (
        <button type="button" key={p.id} className="menu__item" onClick={() => onToggle(p.id)}>
          <span className="faint">{TYPE_ICON[p.type]}</span>
          <span className="menu__item-t">{p.name}</span>
          <span className={hidden.has(p.id) ? 'faint' : ''}><Icon name="eye" size={13} /></span>
        </button>
      ))}
    </div>
  );
}
function AiMenu({ props, onPick }) {
  const fillable = props.filter((p) => !READONLY_TYPES.includes(p.type));
  return (
    <div style={{ minWidth: 200, padding: 5 }}>
      <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', padding: '4px 9px' }}>✦ AI — autofill a column</div>
      {fillable.length ? fillable.map((p) => (
        <button type="button" key={p.id} className="menu__item" onClick={() => onPick(p)}>
          <span className="faint">{TYPE_ICON[p.type]}</span><span className="menu__item-t">{p.name}</span>
        </button>
      )) : <div className="faint" style={{ padding: '8px 9px', fontSize: 'var(--t-sm)' }}>No fillable columns</div>}
    </div>
  );
}

// ── TABLE view ──
function TableView({ visibleProps, props, viewRows, group, calc, freeze, sortDir, menuFor, setMenuFor, colMenuProps, setCell, addOption, addRow, delRow, dupRow, addProp, busyAI, onOpenRow }) {
  const [colAnchor, setColAnchor] = useState(null);
  const groupProp = group ? props.find((p) => p.id === group) : null;
  const Header = () => (
    <thead><tr>
      {visibleProps.map((p, i) => (
        <th key={p.id} style={{ position: 'relative' }}>
          <button type="button" className="row gap1" style={{ border: 0, background: 'none', cursor: 'pointer', width: '100%', textAlign: 'left', padding: '9px 10px' }} onClick={(e) => { setColAnchor(e.currentTarget); setMenuFor(menuFor === p.id ? null : p.id); }}>
            <span className="faint">{TYPE_ICON[p.type]}</span><span className="grow">{p.name}</span>
            {busyAI === p.id ? <span className="mono faint" style={{ fontSize: 9 }}>…</span> : null}
            {sortDir(p.id) ? <span className="faint">{sortDir(p.id) === 'asc' ? '↑' : '↓'}</span> : null}
          </button>
          {menuFor === p.id ? <Floating anchorEl={colAnchor} onClose={() => setMenuFor(null)}><ColMenu {...colMenuProps(p, i)} /></Floating> : null}
        </th>
      ))}
      <th style={{ width: 36 }}><button type="button" className="faint" style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={addProp} title="Add property">+</button></th>
    </tr></thead>
  );
  const Row = (r) => (
    <tr key={r.id} className="group" style={{ position: 'relative' }}>
      {visibleProps.map((p, i) => {
        const isTitle = i === 0;
        return (
          <td key={p.id}>
            <div className="row gap1" style={{ position: 'relative' }}>
              <div className="grow"><Cell prop={p} props={props} row={r} wrap={p.wrap} onSet={(v) => setCell(r.id, p.id, v)} onAddOption={(o) => addOption(p.id, o)} /></div>
              {isTitle ? <IconButton size="sm" variant="ghost" title="Open as page" onClick={() => onOpenRow(r.id)}><Icon name="arrowUp" size={12} style={{ transform: 'rotate(45deg)' }} /></IconButton> : null}
            </div>
          </td>
        );
      })}
      <td style={{ width: 36 }}>
        <div className="row gap1">
          <button type="button" className="faint" style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => dupRow(r.id)} title="Duplicate row">⧉</button>
          <button type="button" className="faint" style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => delRow(r.id)} title="Delete row">×</button>
        </div>
      </td>
    </tr>
  );
  const Footer = () => (Object.values(calc).some((v) => v && v !== 'none') ? (
    <tfoot><tr>{visibleProps.map((p) => <td key={p.id} className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{calc[p.id] && calc[p.id] !== 'none' ? <span>{aggregate(calc[p.id], p, props, viewRows)}<span style={{ marginLeft: 4 }}>{(AGGS.find((a) => a.id === calc[p.id]) || {}).label}</span></span> : null}</td>)}<td /></tr></tfoot>
  ) : null);

  const groups = group ? (() => { const m = new Map(); for (const r of viewRows) { const k = cellText(groupProp, props, r) || '∅'; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m.entries()]; })() : null;

  return (
    <>
      <div style={{ overflowX: 'auto' }}>
        {groups ? groups.map(([k, grows]) => (
          <div key={k} style={{ marginBottom: 10 }}>
            <div className="row gap2" style={{ padding: '10px 12px' }}><span className="strong">{k === '∅' ? 'No ' + groupProp.name : k}</span><span className="mono faint">{grows.length}</span></div>
            <table className="tbl">{Header()}<tbody>{grows.map(Row)}</tbody></table>
          </div>
        )) : (
          <table className="tbl">{Header()}<tbody>
            {viewRows.length ? viewRows.map(Row) : (
              <tr><td style={{ textAlign: 'center', padding: '30px 12px' }} colSpan={visibleProps.length + 1}>
                <div className="col gap2 center faint"><span style={{ fontSize: 22 }}>▦</span><span>No records yet</span><button type="button" className="menu__item" onClick={() => addRow()}>+ Add a row</button></div>
              </td></tr>
            )}
          </tbody>{Footer()}</table>
        )}
      </div>
      <button type="button" className="menu__item" style={{ margin: '4px 10px 8px' }} onClick={() => addRow()}>+ New row</button>
    </>
  );
}

// ── BOARD (Kanban) view — drag cards to change the group property ──
function BoardView({ block, props, viewRows, titleProp, patch, addRow, setCell }) {
  const groupId = block.boardGroup || (props.find((p) => p.type === 'status') || props.find((p) => p.type === 'select') || {}).id || null;
  const gp = props.find((p) => p.id === groupId);
  const [drag, setDrag] = useState(null);
  if (!gp || !OPTION_TYPES.includes(gp.type)) {
    return (
      <div className="faint" style={{ padding: '30px 16px', textAlign: 'center' }}>
        Board needs a <b>Select</b> or <b>Status</b> property.{' '}
        {props.length ? <button type="button" className="chip" style={{ cursor: 'pointer' }} onClick={() => { const np = { id: uid('c'), name: 'Status', type: 'status', options: [] }; patch({ props: [...props, np], boardGroup: np.id }); }}>+ Add Status</button> : null}
      </div>
    );
  }
  const cols = [...(gp.options || []).map((o) => ({ id: o.id, name: o.name, color: o.color })), { id: '', name: `No ${gp.name}`, color: 'gray' }];
  const cardOf = () => props.filter((p) => p.id !== titleProp.id && p.id !== groupId).slice(0, 4);
  return (
    <div className="row gap3" style={{ padding: '12px', alignItems: 'flex-start', overflowX: 'auto' }}>
      {cols.map((c) => {
        const cr = viewRows.filter((r) => (gp.type === 'multi_select' ? (Array.isArray((r.cells || {})[groupId]) ? (r.cells || {})[groupId].includes(c.id) : !c.id) : ((r.cells || {})[groupId] || '') === c.id));
        return (
          <div className="card card--fill" style={{ width: 240, flex: 'none', padding: 8 }} key={c.id || 'none'} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag) { setCell(drag, groupId, gp.type === 'multi_select' ? (c.id ? [c.id] : []) : c.id); setDrag(null); } }}>
            <div className="row gap2 between" style={{ padding: '4px 4px 8px' }}>
              <span className="row gap1 strong"><span className="dot" style={{ background: colorHex(c.color) }} />{c.name}</span>
              <span className="mono faint">{cr.length}</span>
            </div>
            <div className="col gap2">
              {cr.map((r) => (
                <div className="card" style={{ padding: 10, cursor: 'grab' }} key={r.id} draggable onDragStart={() => setDrag(r.id)} onDragEnd={() => setDrag(null)}>
                  <input className="input" style={{ border: 0, background: 'none', width: '100%', fontWeight: 500, padding: 0, marginBottom: 6 }} value={(r.cells || {})[titleProp.id] || ''} placeholder="Untitled" onChange={(e) => setCell(r.id, titleProp.id, e.target.value)} />
                  <div className="row gap1 wrap">{cardOf(r).map((p) => { const t = cellText(p, props, r); return t ? <span className="chip" key={p.id}>{t}</span> : null; })}</div>
                </div>
              ))}
              <button type="button" className="menu__item" onClick={() => addRow(c.id ? { [groupId]: gp.type === 'multi_select' ? [c.id] : c.id } : {})}>+ New</button>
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
      <div className={grid ? 'row gap3 wrap' : 'col gap2'} style={{ padding: 12 }}>
        {viewRows.map((r) => (
          <div className="card" style={grid ? { width: 220, padding: 12 } : { padding: 12 }} key={r.id}>
            <div className="row gap1 between">
              <input className="input" style={{ border: 0, background: 'none', fontWeight: 500, padding: 0, flex: 1 }} value={(r.cells || {})[titleProp.id] || ''} placeholder="Untitled" onChange={(e) => setCell(r.id, titleProp.id, e.target.value)} />
              {onOpenRow ? <IconButton size="sm" variant="ghost" title="Open as page" onClick={() => onOpenRow(r.id)}><Icon name="arrowUp" size={12} style={{ transform: 'rotate(45deg)' }} /></IconButton> : null}
            </div>
            <div className="col gap1" style={{ marginTop: 6 }}>{meta(r).map(({ p, t }) => <span className="faint" style={{ fontSize: 'var(--t-xs)' }} key={p.id}><span className="strong" style={{ color: 'var(--text-2)' }}>{p.name}</span> {t}</span>)}</div>
          </div>
        ))}
      </div>
      <button type="button" className="menu__item" style={{ margin: '0 12px 10px' }} onClick={() => addRow()}>+ New row</button>
    </>
  );
}
