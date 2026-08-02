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
import AiDotField from './AiDotField';
import { evalFormula, FORMULA_FUNCS } from './dbFormula';
import { dbAutofill } from '@/lib/pagesApi';
import { toast } from '@/lib/notify';
import { avatarSvgString, avatarImageUrl } from '@/lib/avatars';
import { loadMembers, cachedMembers } from './MentionMenu';
import MentionCell from './MentionCell';
import { Icon, Button, IconButton, Chip, Select } from '@/components/atmos-ui';

// avatar as a background-image (no text node — the inline SVG carries license metadata text we don't want in the cell)
// An uploaded photo or the AI's mark is a plain URL; only a generated character becomes a data-URI SVG.
const avatarBg = (id, seed) => {
  const url = avatarImageUrl(id, seed);
  if (url) return `url("${url.replace(/"/g, '%22')}")`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(avatarSvgString(id, seed))}")`;
};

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
      const PAD = 8;
      // Cap the panel to the ROOMIER side before placing it. Flipping alone is not enough: a menu taller
      // than the gap it flipped into still ran off the screen edge. Capped, it scrolls inside itself, so
      // `top` below can always be clamped to a fully-visible position.
      const room = Math.max(window.innerHeight - a.bottom - PAD - 4, a.top - PAD - 4);
      const fit = Math.max(160, Math.min(room, window.innerHeight - 2 * PAD));
      const h = Math.min(m.height, fit);
      let top = a.bottom + 4;
      if (top + h > window.innerHeight - PAD) top = Math.max(PAD, a.top - h - 4);
      let left = a.left;
      if (left + m.width > window.innerWidth - PAD) left = Math.max(PAD, window.innerWidth - m.width - PAD);
      // only constrain when it actually overflows — an unconditional overflow:auto would clip a menu's
      // own absolutely-positioned children (submenus, native option lists) that fit perfectly today
      const capped = m.height > fit ? { maxHeight: fit, overflowY: 'auto' } : null;
      setStyle({ position: 'fixed', top, left, opacity: 1, zIndex: 1000, ...capped });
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
// column types the AI may PROPOSE (mirrors the server's _PAGE_DB_TYPES) — everything else falls back to text.
const AI_COL_TYPES = new Set(['text', 'number', 'select', 'status', 'multi_select', 'date', 'checkbox', 'url', 'email', 'phone']);
const MAX_DB_COLS = 12;
// Fill-with-AI limits — MUST match pages/ai_table.py (MAX_ROWS / CONTEXT_ROWS). The row count comes from the
// user's REQUEST ("top 10 competitors" → 10), so this is the safety ceiling, not the expected number.
const MAX_AI_ROWS = 50;
const AI_CONTEXT_ROWS = 30;   // existing rows sent as context = the rows the AI can address in `updates`

// Fill-with-AI request. Kept local (not in lib/pagesApi) because it needs the FULL diff payload —
// `updates` / `delete_rows` / `replace_columns` — that the older rows+columns-only client dropped.
const PAGES_API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
async function dbGenerateDiff(body) {
  let res;
  try {
    res = await fetch(`${PAGES_API_BASE}/api/pages/db/generate`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch { throw new Error(`Could not reach the server at ${PAGES_API_BASE} — is it running?`); }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok || !data?.ok) throw new Error((data && (data.error || data.detail)) || 'AI table generation is unavailable');
  return {
    columns: Array.isArray(data.columns) ? data.columns : [],
    rows: Array.isArray(data.rows) ? data.rows : [],
    updates: Array.isArray(data.updates) ? data.updates : [],
    delete_rows: Array.isArray(data.delete_rows) ? data.delete_rows : [],
    replace_columns: !!data.replace_columns,
  };
}

// Does this row hold anything a user actually entered? Read the STORED cells, never the display text:
// `cellText` renders an unchecked checkbox as "No" and a created_time as a timestamp, so a brand-new
// blank row would read as "filled" and Fill-with-AI would treat an empty table as a populated one.
function rowHasContent(row, propList) {
  return Object.entries((row && row.cells) || {}).some(([pid, v]) => {
    const p = propList.find((x) => x.id === pid);
    if (!p || READONLY_TYPES.includes(p.type)) return false;
    if (v === null || v === undefined || v === '' || v === false) return false;
    return Array.isArray(v) ? v.length > 0 : true;
  });
}

// Build a database prop from an AI column definition (validated server-side; re-checked here).
function aiPropFromColumn(c, existing) {
  const name = String((c && c.name) || '').trim().slice(0, 120);
  if (!name) return null;
  const type = AI_COL_TYPES.has(c && c.type) ? c.type : (existing ? existing.type : 'text');
  const prop = { ...(existing || {}), id: existing ? existing.id : uid('c'), name, type };
  if (OPTION_TYPES.includes(type)) {
    const opts = [...(existing && existing.type === type ? (existing.options || []) : [])];
    for (const o of (Array.isArray(c && c.options) ? c.options : [])) {
      const on = String((typeof o === 'string' ? o : (o && o.name)) || '').trim().slice(0, 60);
      if (on && !opts.some((x) => x.name.toLowerCase() === on.toLowerCase())) {
        opts.push({ id: uid('o'), name: on, color: OPTION_COLORS[opts.length % OPTION_COLORS.length].id });
      }
    }
    prop.options = opts;
  } else {
    delete prop.options;
  }
  return prop;
}
const OPTION_COLORS = [
  { id: 'gray', hex: '#9aa0a6' }, { id: 'blue', hex: '#4c8bf5' }, { id: 'green', hex: '#33b679' },
  { id: 'purple', hex: '#a142f4' }, { id: 'pink', hex: '#e84f8e' }, { id: 'red', hex: '#e06055' },
  { id: 'orange', hex: '#f4924f' }, { id: 'yellow', hex: '#e6b800' }, { id: 'teal', hex: '#26a69a' },
];
const colorHex = (id) => (OPTION_COLORS.find((c) => c.id === id) || OPTION_COLORS[0]).hex;
const fmtDate = (s) => { if (!s) return ''; const d = new Date(s); return Number.isNaN(+d) ? s : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };

// ── value helpers ──
function optName(prop, id) { const o = (prop.options || []).find((x) => x.id === id); return o ? o.name : ''; }
// vars for a row's formula evaluation. Non-formula props are eager; FORMULA props are resolved lazily via a
// Proxy so a formula can reference ANOTHER formula's computed value (dependency order), with a cycle guard
// (a cyclic ref resolves to '' instead of recursing forever).
function formulaVars(props, row) {
  const base = {};
  const formulaByName = {};
  for (const p of props) {
    if (p.type === 'formula') { if (!(p.name in formulaByName)) formulaByName[p.name] = p; }
    else base[p.name] = displayVal(p, (row.cells || {})[p.id], row);
  }
  const cache = {};
  const stack = new Set();
  let proxy;
  const resolve = (name) => {
    if (name in base) return base[name];
    if (name in cache) return cache[name];
    const fp = formulaByName[name];
    if (!fp) return undefined;
    if (stack.has(name)) { cache[name] = ''; return ''; }   // cyclic reference → ''
    stack.add(name);
    let out;
    try { out = evalFormula(fp.formula, proxy); } catch { out = ''; }
    stack.delete(name);
    cache[name] = out;
    return out;
  };
  proxy = new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? resolve(key) : undefined) });
  return proxy;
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
  if (!prop) return '';   // guard: a deleted prop (e.g. still referenced by a stale group/sort/filter) must not crash
  if (prop.type === 'formula') return evalFormula(prop.formula, formulaVars(props, row));
  return displayVal(prop, (row.cells || {})[prop.id], row);
}
function cellText(prop, props, row) {
  if (!prop) return '';   // guard: never index into an undefined prop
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
const NUMERIC_OPS = ['eq', 'neq', 'gt', 'lt', 'gte', 'lte'];
function matchFilter(f, prop, props, row) {
  const v = computed(prop, props, row);
  const s = (Array.isArray(v) ? v.join(', ') : (v == null ? '' : String(v))).toLowerCase();
  const fv = String(f.value ?? '').toLowerCase();
  // numeric comparisons: an EMPTY cell is NOT 0 — exclude it (Number(null)===0 wrongly matched >-1 / <5 / =0 / ≤0)
  if (NUMERIC_OPS.includes(f.op)) {
    if (v == null || v === '' || (Array.isArray(v) && v.length === 0)) return false;
    const n = Number(v); const m = Number(f.value);
    if (!Number.isFinite(n)) return false;
    switch (f.op) {
      case 'eq': return n === m;
      case 'neq': return n !== m;
      case 'gt': return n > m;
      case 'lt': return n < m;
      case 'gte': return n >= m;
      case 'lte': return n <= m;
      default: return true;
    }
  }
  switch (f.op) {
    case 'contains': return s.includes(fv);
    case 'not_contains': return !s.includes(fv);
    case 'is': return s === fv;
    case 'is_not': return s !== fv;
    case 'empty': return s === '';
    case 'not_empty': return s !== '';
    case 'before': return new Date(v) < new Date(f.value);
    case 'after': return new Date(v) > new Date(f.value);
    case 'is_checked': return v === true;
    case 'is_unchecked': return v !== true;
    default: return true;
  }
}
// numeric coercion helper: number → itself, numeric string → number, everything else → null (not 0)
function numVal(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}
// the effective FILTER/SORT kind of a column. A formula column whose values are all numeric behaves as a
// NUMBER column (offers number ops, sorts numerically); otherwise text.
function effectiveKind(prop, props, rows) {
  if (prop.type !== 'formula') return kindOf(prop.type);
  let sawNum = false;
  for (const r of (rows || [])) {
    const v = computed(prop, props, r);
    if (v == null || v === '') continue;
    if (numVal(v) != null) sawNum = true; else return 'text';
  }
  return sawNum ? 'number' : 'text';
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

// coerce an AI-returned raw value into the STORED cell value for a prop's type. Creates & collects new
// select/status/multi-select options (matched/created by NAME) into `newOpts` (a mutable array shared across
// rows so a repeated name is reused, not duplicated). Returns undefined to SKIP (empty / invalid). Shared by
// AI Autofill (a column) and Fill-with-AI (the whole table) so both use IDENTICAL cell-writer logic.
function coerceCellValue(prop, v, newOpts) {
  if (v == null || v === '') return undefined;
  const t = prop.type;
  if (t === 'number') { const n = Number(v); return Number.isFinite(n) ? n : undefined; }
  if (t === 'checkbox') return typeof v === 'boolean' ? v : /true|yes|1|✓/i.test(String(v));
  if (t === 'date') { const s = String(v); const m = s.match(/^\d{4}-\d{2}-\d{2}/); return m ? m[0] : s; }
  if (t === 'select' || t === 'status') {
    const all = [...(prop.options || []), ...newOpts];
    let opt = all.find((o) => o.name.toLowerCase() === String(v).toLowerCase());
    if (!opt) { opt = { id: uid('o'), name: String(v).slice(0, 60), color: OPTION_COLORS[all.length % OPTION_COLORS.length].id }; newOpts.push(opt); }
    return opt.id;
  }
  if (t === 'multi_select') {
    const requested = Array.isArray(v) ? v : String(v).split(',').map((x) => x.trim()).filter(Boolean);
    const ids = [];
    for (const val of requested) {
      const all = [...(prop.options || []), ...newOpts];
      let opt = all.find((o) => o.name.toLowerCase() === String(val).toLowerCase());
      if (!opt) { opt = { id: uid('o'), name: String(val).slice(0, 60), color: OPTION_COLORS[all.length % OPTION_COLORS.length].id }; newOpts.push(opt); }
      if (!ids.includes(opt.id)) ids.push(opt.id);
    }
    return ids.length ? ids : undefined;
  }
  return v;   // text · url · email · phone · person(raw)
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

// ── NUMBER cell — keeps the RAW STRING while editing (so "0.5"/"-"/"1." don't collapse via an eager
// Number() on every keystroke); coerces to a Number only on blur/commit (empty → '', never NaN). ──
function NumberCell({ raw, onSet }) {
  const fromRaw = () => (raw == null || raw === '' ? '' : String(raw));
  const [local, setLocal] = useState(fromRaw);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setLocal(raw == null || raw === '' ? '' : String(raw)); }, [raw, editing]);
  const commit = () => {
    setEditing(false);
    const s = local.trim();
    if (s === '' || s === '-' || s === '.' || s === '-.') { onSet(''); return; }
    const n = Number(s);
    onSet(Number.isFinite(n) ? n : '');
  };
  return (
    <input className="input" style={{ border: 0, background: 'none', width: '100%' }} type="text" inputMode="decimal"
      value={editing ? local : fromRaw()}
      onFocus={() => { setEditing(true); setLocal(fromRaw()); }}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setLocal(fromRaw()); e.currentTarget.blur(); } }} />
  );
}

// ── TITLE editor — renders the CORRECT typed editor for the first column (bug: a plain text input wrote
// free text into a typed title cell — select/status/date/number/etc). String-ish types keep a styled
// input; everything else reuses the full <Cell> editor. ──
function TitleCell({ row, titleProp, props, onSet, onAddOption, inputStyle, placeholder = 'Untitled', autoFocus }) {
  const t = titleProp.type;
  if (t === 'text' || t === 'url' || t === 'email' || t === 'phone') {
    return <input className="input" style={inputStyle} value={(row.cells || {})[titleProp.id] || ''} placeholder={placeholder} autoFocus={autoFocus} type={t === 'email' ? 'email' : t === 'phone' ? 'tel' : t === 'url' ? 'url' : 'text'} onChange={(e) => onSet(e.target.value)} />;
  }
  return <Cell prop={titleProp} props={props} row={row} onSet={onSet} onAddOption={onAddOption} />;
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
  if (t === 'number') return <NumberCell raw={raw} onSet={onSet} />;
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
  chevron: 'chevRight', info: 'help', edit: 'edit', type: 'refresh', ai: 'ai', filter: 'filter', sort: 'arrowUp',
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
          {/* `pg-ta-sm` — same `.input` 32px-control trap as the AI boxes: rows={2} was rendering as one line */}
          <textarea className="input pg-ta-sm" style={{ width: '100%', fontFamily: 'var(--mono)', fontSize: 'var(--t-xs)' }} placeholder='e.g.  {Price} * {Qty}   ·   if({Done}, "✓", "")' value={prop.formula || ''} onChange={(e) => onPatch({ formula: e.target.value })} rows={2} />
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
  // hidden columns are PERSISTED on each prop (props[].hidden) so they survive reload/remount (was local state)
  const hidden = new Set(props.filter((p) => p.hidden).map((p) => p.id));
  const [menuFor, setMenuFor] = useState(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterAnchor, setFilterAnchor] = useState(null);
  const [busyAI, setBusyAI] = useState(null);
  const [genBusy, setGenBusy] = useState(false);
  const [openRowId, setOpenRowId] = useState(null);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [tool, setTool] = useState(null);        // open toolbar popover: 'sort' | 'props' | 'ai' | 'gen'
  const [toolAnchor, setToolAnchor] = useState(null);
  // always points at the LATEST block, so async commits (AI autofill / generate) merge against CURRENT state
  // instead of the pre-await render closure (prevents clobbering edits made during the request).
  const blockRef = useRef(block);
  blockRef.current = block;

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
  // duplicate a column AND copy the source column's cell VALUES into the new id (was an empty column: new id,
  // cells still keyed by the old id). Options keep their ids so copied option-id cells still resolve.
  const duplicateProp = (idx) => {
    const src = props[idx]; if (!src) return;
    const nid = uid('c');
    const np = { ...src, id: nid, name: `${src.name} copy`, hidden: false, options: src.options ? src.options.map((o) => ({ ...o })) : undefined };
    const nextProps = [...props.slice(0, idx + 1), np, ...props.slice(idx + 1)];
    const nextRows = rows.map((r) => (((r.cells || {})[src.id] !== undefined) ? { ...r, cells: { ...(r.cells || {}), [nid]: (r.cells || {})[src.id] } } : r));
    patch({ props: nextProps, rows: nextRows });
  };
  // delete a column AND clear every reference to it (group/board-group/sort/filter/calc) so nothing renders a
  // dangling prop id (which crashed the grouped table via cellText(undefined,…), and re-crashed on reload).
  const deleteProp = (propId) => {
    if (props.length <= 1) return;
    const idx = props.findIndex((p) => p.id === propId);
    const p = { props: props.filter((x) => x.id !== propId) };
    if (group === propId) p.group = null;
    if (block.boardGroup === propId) p.boardGroup = null;
    if (sorts.some((s) => s.propId === propId)) p.sorts = sorts.filter((s) => s.propId !== propId);
    if (filters.some((f) => f.propId === propId)) p.filters = filters.filter((f) => f.propId !== propId);
    if (calc[propId] != null) { const c = { ...calc }; delete c[propId]; p.calc = c; }
    if (freeze > 0 && idx >= 0 && idx < freeze) p.freeze = freeze - 1;   // keep the freeze boundary consistent
    patch(p);
    setMenuFor(null);
  };
  const setSort = (propId, dir) => patch({ sorts: [{ propId, dir }] });
  const setCalc = (propId, kind) => patch({ calc: { ...calc, [propId]: kind } });
  const addFilter = (propId) => { const p = props.find((x) => x.id === propId); if (!p) return; const k = effectiveKind(p, props, rows); patch({ filters: [...filters, { id: uid('f'), propId, op: OPS_BY_KIND[k][0], value: '' }] }); setFilterOpen(true); };
  const updFilter = (id, pp) => patch({ filters: filters.map((f) => (f.id === id ? { ...f, ...pp } : f)) });
  const delFilter = (id) => patch({ filters: filters.filter((f) => f.id !== id) });

  const runAutofill = async (prop) => {
    if (locked || busyAI) return;
    setBusyAI(prop.id); setMenuFor(null);
    try {
      const ctx = rows.map((r) => { const o = {}; for (const p of props) { if (p.id === prop.id) continue; o[p.name] = cellText(p, props, r); } return o; });
      const target = { name: prop.name, type: prop.type, options: prop.options || [] };
      const vals = await dbAutofill({ rows: ctx, target });
      // map pre-await ROW ID → returned value (rows may have been edited/added/removed during the request)
      const byId = {};
      rows.forEach((r, i) => { byId[r.id] = vals[i]; });
      // commit against the CURRENT block state (not the stale render closure) so we never clobber edits made
      // while the request was in flight.
      const live = blockRef.current || block;
      const liveProps = (live.props && live.props.length) ? live.props : props;
      const liveRows = live.rows || [];
      const curProp = liveProps.find((p) => p.id === prop.id);
      if (!curProp) { toast('Column was removed', { type: 'info' }); setBusyAI(null); return; }
      const newOpts = [];
      const nextRows = liveRows.map((r) => {
        if (!(r.id in byId)) return r;
        const cellVal = coerceCellValue(curProp, byId[r.id], newOpts);
        if (cellVal === undefined) return r;
        return { ...r, cells: { ...(r.cells || {}), [prop.id]: cellVal }, updated_at: nowISO() };
      });
      const patchObj = { rows: nextRows };
      if (newOpts.length) patchObj.props = liveProps.map((p) => (p.id === prop.id ? { ...p, options: [...(p.options || []), ...newOpts] } : p));   // only rewrite props when there ARE new options
      onChange(block.id, patchObj);
      toast(`AI filled "${prop.name}"`, { type: 'success' });
    } catch (e) { toast(e.message || 'AI autofill failed', { type: 'error' }); }
    setBusyAI(null);
  };

  // Fill-with-AI — ONE instruction drives the whole table. The server (pages/ai_table.py) returns a validated
  // DIFF, which we apply here:
  //   · GENERATE (the table holds no data — a freshly inserted block ships with PLACEHOLDER columns and blank
  //     rows): the model returns the FULL target schema, so both the COLUMNS and the ROW COUNT come from the
  //     request ("top 5 competitors with pricing and market share"). `replace_columns` swaps the placeholders
  //     out; a column whose NAME survives keeps its id (view config — sorts/filters/freeze — references it).
  //   · EDIT (populated): `columns` = columns that don't exist yet, `rows` = rows to APPEND, `updates` = cells
  //     to set on rows that ALREADY exist (this is what makes "add a column for founding year" fill that
  //     column rather than leave it blank), `delete_rows` = rows to drop. Cells the model didn't mention are
  //     never rewritten, so an edit preserves untouched data.
  // Every cell goes through the SAME writer AI Autofill uses (coerceCellValue → resolves/creates select
  // options by name), and we commit ONCE against CURRENT state (blockRef) so a concurrent edit is never
  // clobbered. Row references are resolved via the ids captured BEFORE the request, so a row edited or
  // removed mid-flight is simply skipped.
  const runGenerate = async (instruction) => {
    if (locked || genBusy) return;
    const inst = String(instruction || '').trim();
    if (!inst) return;
    setTool(null);        // close the instruction popup — the over-table loading animation takes over now
    setGenBusy(true);
    try {
      // snapshot the CURRENT table for the request (columns + the existing rows the AI may address)
      const snap = blockRef.current || block;
      const snapProps = (snap.props && snap.props.length) ? snap.props : props;
      const snapRows = snap.rows || [];
      // A row only counts as DATA when a cell actually holds something: a new database block ships with blank
      // placeholder rows, and treating those as data forced 'edit' mode — the AI then appended beneath two
      // empty rows and kept every placeholder column.
      const filled = snapRows.filter((r) => rowHasContent(r, snapProps));
      const hasData = filled.length > 0;
      const payloadProps = snapProps.map((p) => ({ name: p.name, type: p.type, options: (p.options || []).map((o) => ({ name: o.name })) }));
      // context rows IN ORDER — the server labels them 1..N as `#`, and `updates`/`delete_rows` come back
      // against those indices, so this array's order defines the mapping below.
      const ctxRows = hasData ? filled.slice(0, AI_CONTEXT_ROWS) : [];
      const ctxIds = ctxRows.map((r) => r.id);
      const payloadRows = ctxRows.map((r) => {
        const o = {};
        for (const p of snapProps) { const t = cellText(p, snapProps, r); if (t) o[p.name] = String(t).slice(0, 200); }
        return o;
      });
      // `count: 0` = the "you decide" sentinel — the server only forces a row count when the caller
      // names one. How many rows the answer needs is part of the answer (5 or 200, from the research);
      // an explicit number in the instruction still wins. MAX_AI_ROWS below is the safety ceiling.
      const res = await dbGenerateDiff({
        instruction: inst, columns: payloadProps, count: 0,
        mode: hasData ? 'edit' : 'generate', rows: payloadRows, row_count: filled.length,
      });
      const genRows = res.rows;
      const genCols = res.columns;
      if (!genRows.length && !genCols.length && !res.updates.length && !res.delete_rows.length) {
        toast('AI returned nothing to change', { type: 'info' }); setGenBusy(false); return;
      }

      // re-read live state at commit time (rows/cols may have changed during the request)
      const live = blockRef.current || block;
      const liveProps = (live.props && live.props.length) ? live.props : props;
      const liveRows = live.rows || [];
      const byName = new Map(liveProps.map((p) => [(p.name || '').trim().toLowerCase(), p]));

      // ── 1) COLUMNS ────────────────────────────────────────────────────────────────────────────────
      let mergedProps;
      let addedCols = 0;
      let droppedCols = 0;
      if (res.replace_columns && !hasData) {
        // the table holds no data → the returned list IS the schema. Reuse the matching existing prop
        // (same id keeps sorts/filters/freeze pointing somewhere real) and take the AI's type.
        const rebuilt = [];
        const keptIds = new Set();
        for (const c of genCols.slice(0, MAX_DB_COLS)) {
          const key = String((c && c.name) || '').trim().toLowerCase();
          const existing = byName.get(key);
          const p = aiPropFromColumn(c, existing);
          if (!p || rebuilt.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) continue;
          rebuilt.push(p);
          if (existing) keptIds.add(existing.id); else addedCols += 1;
        }
        // never leave the table with no columns — fall back to what is already there
        mergedProps = rebuilt.length ? rebuilt : liveProps;
        droppedCols = rebuilt.length ? liveProps.filter((p) => !keptIds.has(p.id)).length : 0;
      } else {
        // EDIT — append only columns that don't exist yet, capped at the table's column limit
        const newProps = [];
        for (const c of genCols) {
          const key = String((c && c.name) || '').trim().toLowerCase();
          if (!key || byName.has(key) || newProps.some((x) => x.name.toLowerCase() === key)) continue;
          if (liveProps.length + newProps.length >= MAX_DB_COLS) break;
          const p = aiPropFromColumn(c, null);
          if (p) newProps.push(p);
        }
        addedCols = newProps.length;
        mergedProps = [...liveProps, ...newProps];
      }
      const propByName = new Map(mergedProps.map((p) => [(p.name || '').trim().toLowerCase(), p]));

      // cells written across rows share one option bucket per prop, so a repeated option name is reused
      const newOptsByProp = {};
      const cellsFor = (obj) => {
        const cells = {};
        if (!obj || typeof obj !== 'object') return cells;
        for (const [name, raw] of Object.entries(obj)) {
          const p = propByName.get(String(name).trim().toLowerCase());
          if (!p || READONLY_TYPES.includes(p.type)) continue;
          const bucket = (newOptsByProp[p.id] = newOptsByProp[p.id] || []);
          const cv = coerceCellValue(p, raw, bucket);
          if (cv !== undefined) cells[p.id] = cv;
        }
        return cells;
      };

      // ── 2) ROWS TO APPEND ─────────────────────────────────────────────────────────────────────────
      const built = genRows.slice(0, MAX_AI_ROWS).map((gr) => (
        { id: uid('r'), cells: cellsFor(gr), created_at: nowISO(), updated_at: nowISO() }
      )).filter((r) => Object.keys(r.cells).length);

      // ── 3) UPDATES + DELETES against the rows that already exist (indices → the ids we captured) ───
      const updById = new Map();
      for (const u of res.updates) {
        const rid = ctxIds[Number(u.row) - 1];
        if (!rid) continue;
        const cells = cellsFor(u.cells);
        if (Object.keys(cells).length) updById.set(rid, { ...(updById.get(rid) || {}), ...cells });
      }
      const delIds = new Set(res.delete_rows.map((i) => ctxIds[Number(i) - 1]).filter(Boolean));

      // ── 4) COMMIT — one patch against CURRENT state ────────────────────────────────────────────────
      const finalProps = mergedProps.map((p) => ((newOptsByProp[p.id] && newOptsByProp[p.id].length)
        ? { ...p, options: [...(p.options || []), ...newOptsByProp[p.id]] } : p));
      // a GENERATE replaces the blank placeholder rows (but keeps one the user typed into WHILE the request
      // was in flight); an EDIT keeps every row it wasn't explicitly told to remove
      const baseRows = hasData
        ? liveRows.filter((r) => !delIds.has(r.id))
        : liveRows.filter((r) => rowHasContent(r, finalProps));
      const kept = baseRows.map((r) => (updById.has(r.id)
        ? { ...r, cells: { ...(r.cells || {}), ...updById.get(r.id) }, updated_at: nowISO() } : r));
      const nextRows = [...kept, ...built];
      if (!finalProps.length) { toast('AI returned an empty table — nothing changed', { type: 'error' }); setGenBusy(false); return; }
      onChange(block.id, { props: finalProps, rows: nextRows });

      const plural = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
      const parts = [];
      if (built.length) parts.push(`added ${plural(built.length, 'row')}`);
      if (addedCols) parts.push(`added ${plural(addedCols, 'column')}`);
      if (updById.size) parts.push(`updated ${plural(updById.size, 'row')}`);
      if (delIds.size) parts.push(`removed ${plural(delIds.size, 'row')}`);
      if (droppedCols) parts.push(`replaced ${plural(droppedCols, 'empty column')}`);
      toast(parts.length ? `AI ${parts.join(', ')}` : 'AI made no changes', { type: parts.length ? 'success' : 'info' });
    } catch (e) { toast(e.message || 'AI generation failed', { type: 'error' }); }
    setGenBusy(false);
  };

  // computed view rows: filter → sort
  let viewRows = rows.filter((r) => filters.every((f) => { const p = props.find((x) => x.id === f.propId); return p ? matchFilter(f, p, props, r) : true; }));
  if (search.trim()) { const sq = search.trim().toLowerCase(); viewRows = viewRows.filter((r) => props.some((p) => cellText(p, props, r).toLowerCase().includes(sq))); }
  if (sorts.length) {
    viewRows = [...viewRows].sort((a, b) => {
      for (const s of sorts) {
        const p = props.find((x) => x.id === s.propId); if (!p) continue;
        const av = computed(p, props, a); const bv = computed(p, props, b);
        const na = numVal(av); const nb = numVal(bv);
        // number columns, and formula columns whose BOTH values are numeric, sort NUMERICALLY (not lexically: 10<9)
        const numeric = p.type === 'number' || (p.type === 'formula' && na != null && nb != null);
        const cmp = numeric ? ((na ?? 0) - (nb ?? 0)) : String(av ?? '').localeCompare(String(bv ?? ''));
        if (cmp) return s.dir === 'desc' ? -cmp : cmp;
      }
      return 0;
    });
  }
  // hidden columns filtered out here; never collapse to zero columns (fall back to the first prop).
  const visibleProps = (() => { const v = props.filter((p) => !p.hidden); return v.length ? v : [props[0]]; })();
  const titleProp = props[0];
  const sortDir = (id) => { const s = sorts.find((x) => x.propId === id); return s ? s.dir : null; };

  const colMenuProps = (p, i) => ({
    prop: p, props, calcKind: calc[p.id], frozen: freeze > 0 && i < freeze,
    onClose: () => setMenuFor(null), onPatch: (pp) => patchProp(p.id, pp),
    onSort: (dir) => { setSort(p.id, dir); setMenuFor(null); },
    onHide: () => { if (visibleProps.length <= 1) return; patchProp(p.id, { hidden: true }); setMenuFor(null); },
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
            {filterOpen ? <Floating anchorEl={filterAnchor} onClose={() => setFilterOpen(false)}><FilterBar filters={filters} props={props} rows={rows} onAdd={addFilter} onUpd={updFilter} onDel={delFilter} /></Floating> : null}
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
            {tool === 'props' ? <Floating anchorEl={toolAnchor} onClose={() => setTool(null)}><PropsMenu props={props} hidden={hidden} onToggle={(id) => { const cur = props.find((x) => x.id === id); if (!cur) return; if (!cur.hidden && visibleProps.length <= 1) return; patchProp(id, { hidden: !cur.hidden }); }} /></Floating> : null}
          </div>
          <div style={{ position: 'relative' }}>
            <Button size="sm" variant="ghost" icon="ai" onClick={(e) => { setToolAnchor(e.currentTarget); setTool(tool === 'gen' ? null : 'gen'); }}>Fill with AI</Button>
            {tool === 'gen' ? <Floating anchorEl={toolAnchor} onClose={() => setTool(null)}><GenAiMenu hasData={rows.length > 0} onRun={runGenerate} onClose={() => setTool(null)} anchorEl={toolAnchor} /></Floating> : null}
          </div>
          <Button size="sm" variant="ghost" icon="plus" onClick={() => addRow()}>New</Button>
        </div>
      </div>

      {/* relative wrapper so the AI loading overlay covers ONLY the data area (table/board/gallery/list), not the page */}
      <div style={{ position: 'relative' }}>
        {view === 'table' ? (
          <TableView {...{ visibleProps, props, viewRows, group, calc, freeze, hidden, sortDir, menuFor, setMenuFor, colMenuProps, setCell, addOption, addRow, delRow, dupRow, addProp, busyAI, onOpenRow: setOpenRowId }} />
        ) : view === 'board' ? (
          <BoardView {...{ block, props, viewRows, titleProp, onChange, patch, addRow, setCell, addOption, onOpenRow: setOpenRowId }} />
        ) : view === 'gallery' ? (
          <CardsView grid {...{ props, viewRows, titleProp, setCell, addRow, addOption, onOpenRow: setOpenRowId }} />
        ) : (
          <CardsView {...{ props, viewRows, titleProp, setCell, addRow, addOption, onOpenRow: setOpenRowId }} />
        )}
        {/* AI is working ON THIS TABLE: a wave of tiny dots across the whole table box. NO visible
            text — the old overlay centred a labelled pill in the middle of the box regardless of its
            size. `label` is the screen-reader announcement only; it is never rendered. */}
        {(busyAI || genBusy) ? <AiDotField label={genBusy ? 'AI is working on this table' : 'AI is filling this column'} /> : null}
      </div>

      {openRowId ? <RowModal row={rows.find((r) => r.id === openRowId)} props={props} titleProp={titleProp} onClose={() => setOpenRowId(null)} onSetCell={(pid, v) => setCell(openRowId, pid, v)} onAddOption={addOption} /> : null}

      {hidden.size ? (
        <div className="row gap1 wrap" style={{ padding: '6px 10px', borderTop: '1px solid var(--hairline)' }}>
          <span className="faint" style={{ fontSize: 'var(--t-xs)', alignSelf: 'center' }}>Hidden</span>
          {[...hidden].map((id) => { const p = props.find((x) => x.id === id); return p ? <button type="button" key={id} className="chip" style={{ cursor: 'pointer' }} onClick={() => patchProp(id, { hidden: false })}>{`Show "${p.name}"`}</button> : null; })}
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
          <div className="grow"><TitleCell row={row} titleProp={titleProp} props={props} autoFocus inputStyle={{ width: '100%', border: 0, background: 'none', fontSize: 'var(--t-xl)', fontWeight: 600, padding: 0 }} onSet={(v) => onSetCell(titleProp.id, v)} onAddOption={(o) => onAddOption(titleProp.id, o)} /></div>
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

// AI loading overlay → <AiDotField> (see AiDotField.js). The labelled dot-pill that lived
// here is gone; the field covers the whole table box instead.

// ── Fill-with-AI popover — a NEAT instruction card: eyebrow · instruction textarea · a labeled "Rows" input
// row · a right-aligned Cancel/Generate button row (item 32; NO window.prompt). Rendered inside <Floating>,
// which is this file's centralized outside-click + Escape "rule" every transient popup inherits. The card ALSO
// carries its own document-mousedown + Escape dismissal (self-contained) — anchor-aware like Floating so
// clicking the "Fill with AI" trigger toggles cleanly instead of closing-then-reopening. ──
function GenAiMenu({ hasData = false, onRun, onClose, anchorEl }) {
  const cardRef = useRef(null);
  const [instruction, setInstruction] = useState('');
  const canRun = instruction.trim().length > 0;
  const submit = () => { if (canRun) onRun(instruction.trim()); };
  // outside-click → close + Escape → close, applied to this card directly. Excludes the trigger anchor so a
  // click on "Fill with AI" is a clean toggle (a close-then-reopen flicker otherwise).
  useEffect(() => {
    if (!onClose) return undefined;
    const onDown = (e) => { if (cardRef.current && !cardRef.current.contains(e.target) && !(anchorEl && anchorEl.contains(e.target))) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [onClose, anchorEl]);
  // one instruction box, behaviour ADAPTS to whether the table already has data: an empty table is GENERATED
  // fresh (the AI picks the columns AND how many rows the request implies); a populated one is EDITED as a
  // diff (add columns, append rows, fill cells on rows that already exist, remove rows).
  const title = hasData ? 'Edit table with AI' : 'Build a table with AI';
  const placeholder = hasData
    ? "Change the table — e.g. “add a column for founding year” or “add 3 more rows”…"
    : "Describe the table — e.g. “top 5 SaaS CRMs with price and rating”…";
  return (
    <div ref={cardRef} style={{ width: 352, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="row gap1" style={{ alignItems: 'center' }}>
        <Icon name="ai" size={13} />
        <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{title}</span>
      </div>
      {/* `.pg-ai-ta` (pages.css) undoes `.input`'s 32px control height — a rows={3} textarea was
          rendering as ONE line with no vertical padding. */}
      <textarea className="input pg-ai-ta" rows={3} autoFocus placeholder={placeholder} value={instruction}
        onChange={(e) => setInstruction(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }}
        style={{ width: '100%' }} />
      {/* Explanatory hint REMOVED on request (2026-07-26). The behaviour is unchanged and still
          works exactly as it did: there is no row-count control because how many rows the answer
          needs is part of the ANSWER, a number in the request still wins ("add 3 rows" / "top 10 …"),
          and untouched cells are kept. The copy just didn't need to be on screen to say so.
          (Both states of this line went — it is one element; the user only ever sees one of them.) */}
      <div className="row gap2" style={{ justifyContent: 'flex-end' }}>
        <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button size="sm" variant="accent" className="pg-ai-cta" icon="ai" disabled={!canRun} onClick={submit}>{hasData ? 'Update' : 'Generate'}</Button>
      </div>
    </div>
  );
}

// ── filter bar popover (rendered inside a Floating portal — outside-click handled there) ──
function FilterBar({ filters, props, rows, onAdd, onUpd, onDel }) {
  const [pick, setPick] = useState(false);
  return (
    <div style={{ minWidth: 280, padding: 10 }}>
      <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 6 }}>Filters</div>
      {filters.length === 0 ? <div className="faint" style={{ fontSize: 'var(--t-sm)', marginBottom: 8 }}>No filters yet</div> : null}
      {filters.map((f) => {
        const p = props.find((x) => x.id === f.propId); if (!p) return null;
        const ops = OPS_BY_KIND[effectiveKind(p, props, rows)];
        const needsVal = !['empty', 'not_empty', 'is_checked', 'is_unchecked'].includes(f.op);
        return (
          <div className="row gap2" key={f.id} style={{ marginBottom: 6 }}>
            <span className="chip" style={{ flex: 'none' }}>{p.name}</span>
            <Select sm value={f.op} onChange={(v) => onUpd(f.id, { op: v })}
              options={ops.map((o) => ({ value: o, label: OP_LABEL[o] }))} />
            {needsVal ? (OPTION_TYPES.includes(p.type)
              ? <Select sm value={f.value || ''} placeholder="…" onChange={(v) => onUpd(f.id, { value: v })}
                  options={(p.options || []).map((o) => ({ value: o.name, label: o.name }))} />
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
const FROZEN_COL_W = 200;
function TableView({ visibleProps, props, viewRows, group, calc, freeze, sortDir, menuFor, setMenuFor, colMenuProps, setCell, addOption, addRow, delRow, dupRow, addProp, busyAI, onOpenRow }) {
  const [colAnchor, setColAnchor] = useState(null);
  const groupProp = group ? props.find((p) => p.id === group) : null;
  // freeze = number of LEADING visible columns pinned. To make sticky `left` deterministic (and aligned across
  // grouped tables), frozen columns get a fixed width so their cumulative left offset needs no measurement.
  const colW = (i) => (visibleProps[i] && visibleProps[i].width) || FROZEN_COL_W;
  const frozenLeft = (i) => { let acc = 0; for (let j = 0; j < i; j += 1) acc += colW(j); return acc; };
  const frozenCell = (i, header) => (freeze > 0 && i < freeze ? {
    position: 'sticky', left: frozenLeft(i), zIndex: header ? 6 : 4, background: 'var(--fill)',
    width: colW(i), minWidth: colW(i), maxWidth: colW(i),
    boxShadow: i === freeze - 1 ? '1px 0 0 var(--hairline)' : undefined,
  } : null);
  const Header = () => (
    <thead><tr>
      {visibleProps.map((p, i) => (
        <th key={p.id} style={{ position: 'relative', ...(frozenCell(i, true) || {}) }}>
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
          <td key={p.id} style={frozenCell(i, false) || undefined}>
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
    <tfoot><tr>{visibleProps.map((p, i) => <td key={p.id} className="mono faint" style={{ fontSize: 'var(--t-xs)', ...(frozenCell(i, false) || {}) }}>{calc[p.id] && calc[p.id] !== 'none' ? <span>{aggregate(calc[p.id], p, props, viewRows)}<span style={{ marginLeft: 4 }}>{(AGGS.find((a) => a.id === calc[p.id]) || {}).label}</span></span> : null}</td>)}<td /></tr></tfoot>
  ) : null);

  // group only when the grouping prop still EXISTS (a deleted grouped column left a dangling id → guard it)
  const groups = (group && groupProp) ? (() => { const m = new Map(); for (const r of viewRows) { const k = cellText(groupProp, props, r) || '∅'; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m.entries()]; })() : null;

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
function BoardView({ block, props, viewRows, titleProp, patch, addRow, setCell, addOption }) {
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
          <div className="card card--fill" style={{ width: 240, flex: 'none', padding: 8 }} key={c.id || 'none'} onDragOver={(e) => e.preventDefault()} onDrop={() => {
            if (!drag) return;
            if (gp.type === 'multi_select') {
              // ADD the target group id to the row's multi-select (dedup) — don't replace the whole array (losing other selections)
              const dragRow = viewRows.find((r) => r.id === drag);
              const cur = Array.isArray(dragRow && dragRow.cells ? dragRow.cells[groupId] : null) ? dragRow.cells[groupId] : [];
              const next = c.id ? (cur.includes(c.id) ? cur : [...cur, c.id]) : [];   // dropping into "No X" clears the grouping
              setCell(drag, groupId, next);
            } else {
              setCell(drag, groupId, c.id);
            }
            setDrag(null);
          }}>
            <div className="row gap2 between" style={{ padding: '4px 4px 8px' }}>
              <span className="row gap1 strong"><span className="dot" style={{ background: colorHex(c.color) }} />{c.name}</span>
              <span className="mono faint">{cr.length}</span>
            </div>
            <div className="col gap2">
              {cr.map((r) => (
                <div className="card" style={{ padding: 10, cursor: 'grab' }} key={r.id} draggable onDragStart={() => setDrag(r.id)} onDragEnd={() => setDrag(null)}>
                  <div style={{ marginBottom: 6 }}><TitleCell row={r} titleProp={titleProp} props={props} inputStyle={{ border: 0, background: 'none', width: '100%', fontWeight: 500, padding: 0 }} onSet={(v) => setCell(r.id, titleProp.id, v)} onAddOption={(o) => addOption(titleProp.id, o)} /></div>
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
function CardsView({ grid, props, viewRows, titleProp, setCell, addRow, addOption, onOpenRow }) {
  const meta = (r) => props.filter((p) => p.id !== titleProp.id).slice(0, grid ? 5 : 6).map((p) => ({ p, t: cellText(p, props, r) })).filter((x) => x.t);
  return (
    <>
      <div className={grid ? 'row gap3 wrap' : 'col gap2'} style={{ padding: 12 }}>
        {viewRows.map((r) => (
          <div className="card" style={grid ? { width: 220, padding: 12 } : { padding: 12 }} key={r.id}>
            <div className="row gap1 between">
              <div className="grow"><TitleCell row={r} titleProp={titleProp} props={props} inputStyle={{ border: 0, background: 'none', fontWeight: 500, padding: 0, width: '100%' }} onSet={(v) => setCell(r.id, titleProp.id, v)} onAddOption={(o) => addOption && addOption(titleProp.id, o)} /></div>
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
