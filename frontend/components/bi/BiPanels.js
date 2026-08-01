'use client';

/*
  BiPanels — the surfaces of the builder: the DATA SOURCE picker (table -> tool -> field), the FIELD
  WELLS, the chart-type RAIL, and the FILTER BAR.

  THE TOOL DROPDOWN IS CORRECTNESS, NOT NAVIGATION. `signal_clean` is nineteen connected tools in one
  table whose payloads share key names, so an unscoped payload field like `structured_fields.status`
  returns 86% null with Stripe, Zendesk, Sentry and Confluence mashed onto one axis (measured on the
  live graph). Picking the tool first is what makes the second dropdown a list of THAT tool's own
  meta fields, and what makes the resulting numbers mean something. The backend marks each JSON field
  with the tools it was actually seen on (`integrations`); a real COLUMN carries no such key, which
  is the encoding for "belongs to every tool" — hence `fieldInScope` below treats a missing key as a
  pass, never as an empty set.

  Every dropdown here is the app's Select / Menu. A native select element is banned app-wide (it renders
  OS-side, so it ignores the theme and the app's zoom-density system).

  Drag-and-drop of a FIELD stays native HTML5 DnD — a tiny payload, no dependency, and deliberately a
  different system from the tile drag in BiCanvas (pointer events), so the two cannot collide. Every
  well also has a click path, because a drag-only builder is unusable on a trackpad and by keyboard.

  A drop is COERCED, never rejected on role — a text field in a measure well means "count of it",
  which is what Power BI does. Rejecting it just tells the user they were wrong when the intent was
  obvious.
*/

import { useState, useMemo, useCallback } from 'react';
import { Icon, Select, useMenu } from '@/components/atmos-ui';
import { getLogo } from '@/lib/integrationLogos';
import { CHART_TYPES, wellsFor, requirements } from './chartSpec';
import { ChartGlyph } from './ChartGlyph';

const KIND_ICON = { text: 'card', number: 'chart', date: 'calendar', boolean: 'check' };
const AGG_LABEL = {
  count: 'Count', count_distinct: 'Distinct count', sum: 'Sum',
  avg: 'Average', min: 'Min', max: 'Max',
};
// `minute` exists in the engine (bi/query.py GRAIN_LEN) and was the one grain the UI never offered.
const GRAINS = [['none', 'Exact'], ['year', 'Year'], ['month', 'Month'], ['day', 'Day'],
  ['hour', 'Hour'], ['minute', 'Minute']];

// The 15 operators bi/query.py::OPS accepts, with the two that take no value flagged.
export const FILTER_OPS = [
  ['eq', 'is'], ['ne', 'is not'], ['in', 'is one of'], ['nin', 'is not one of'],
  ['contains', 'contains'], ['not_contains', 'does not contain'],
  ['starts_with', 'starts with'], ['ends_with', 'ends with'],
  ['gt', '>'], ['gte', '≥'], ['lt', '<'], ['lte', '≤'],
  ['is_null', 'is blank'], ['not_null', 'is not blank'],
];
export const OP_LABEL = Object.fromEntries(FILTER_OPS);
export const VALUELESS_OPS = new Set(['is_null', 'not_null']);

/* A missing `integrations` key means "every tool" (a real column). An EMPTY list is never emitted by
   the backend, so `!f.integrations` can only mean the all-tools case — it can never silently hide a
   field that belongs to nothing. */
export function fieldInScope(f, integration) {
  return !integration || !f.integrations || f.integrations.includes(integration);
}

export const fieldLeaf = (f) => String(f?.label || f?.name || '').split('.').pop();

/* Field -> menu item. The LEAF is the identity (a payload path is mostly container names), the full
   path is the context, and `mixed_types` is surfaced because the same key can be a number on one
   tool and text on another — which is exactly what scoping to one tool resolves. */
function fieldItem(f, onPick, selected) {
  return {
    label: fieldLeaf(f),
    sub: `${f.label || f.name}${f.mixed_types ? ' · varies by tool' : ''}`,
    icon: KIND_ICON[f.kind] || 'card',
    selected,
    onClick: () => onPick(f),
  };
}

/* Measures first (that is what a chart usually needs next), separated from dimensions. Capped: the
   menu renders every row into the DOM and filters client-side, and signal_clean alone exposes ~380
   fields — the search box is the real navigation, the cap only bounds the initial paint. */
function fieldMenuItems(fields, onPick, { limit = 400 } = {}) {
  const meas = fields.filter((f) => f.role === 'measure');
  const dims = fields.filter((f) => f.role !== 'measure');
  const items = [];
  if (meas.length) items.push(...meas.slice(0, limit).map((f) => fieldItem(f, onPick)));
  if (meas.length && dims.length) items.push({ sep: true });
  if (dims.length) items.push(...dims.slice(0, limit).map((f) => fieldItem(f, onPick)));
  return items;
}

/* ── DATA SOURCE: table -> tool -> field ─────────────────────────────────────────────────────── */
export function DataPanel({ tables, table, onTable, scope, integration, onIntegration,
  fields, onAdd, query, onQuery }) {
  const q = (query || '').trim().toLowerCase();

  // `d:` / `m:` prefixes filter by role — the shortcut every BI field list has
  const { dims, meas } = useMemo(() => {
    let onlyRole = null;
    let term = q;
    if (q.startsWith('d:')) { onlyRole = 'dimension'; term = q.slice(2).trim(); }
    if (q.startsWith('m:')) { onlyRole = 'measure'; term = q.slice(2).trim(); }
    const match = (f) => (!term || f.name.toLowerCase().includes(term) || (f.label || '').toLowerCase().includes(term))
      && (!onlyRole || f.role === onlyRole);
    return {
      dims: fields.filter((f) => f.role === 'dimension' && match(f)),
      meas: fields.filter((f) => f.role === 'measure' && match(f)),
    };
  }, [fields, q]);

  const toolOptions = useMemo(() => {
    const vals = scope?.values || [];
    return [
      { value: '', label: 'All tools', icon: 'grid', sub: `${vals.length} connected` },
      ...vals.map((v) => ({
        value: v.value,
        // display names come from the BUNDLED logo catalogue, never the KG `integrations` table —
        // that table is empty in a real workspace, so a lookup there would render bare slugs
        label: getLogo(v.value)?.name || v.value,
        brand: v.value,
        sub: `${Number(v.count || 0).toLocaleString()} rows`,
      })),
    ];
  }, [scope]);

  const FieldRow = ({ f }) => (
    <div
      className="bi-field"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-bi-field', JSON.stringify(f));
        e.dataTransfer.effectAllowed = 'copy';
      }}
      title={`${f.name}${f.sample ? ` · e.g. ${f.sample}` : ''}${f.distinct ? ` · ${f.distinct}${f.distinct_capped ? '+' : ''} values` : ''}${f.mixed_types ? ' · type varies by tool' : ''}`}
    >
      <span className={`bi-field__ico bi-field__ico--${f.kind}`}>
        <Icon name={KIND_ICON[f.kind] || 'card'} size={12} />
      </span>
      {/* A payload field's label is a PATH ("structured fields.reply count") in a narrow panel — so a
          plain ellipsis ate the only part that identifies the field. Split it: the leaf gets the room
          and never truncates, the parent path shrinks away first. Full path is in the title. */}
      <span className="bi-field__nm">
        {(() => {
          const label = f.label || f.name || '';
          const cut = label.lastIndexOf('.');
          if (cut < 1) return label;
          return (
            <>
              <span className="bi-field__pre">{label.slice(0, cut)}</span>
              <span className="bi-field__leaf">{label.slice(cut + 1)}</span>
            </>
          );
        })()}
      </span>
      {f.source === 'json' ? <span className="bi-field__tag" title="From the JSON payload">meta</span> : null}
      <button type="button" className="bi-field__add" title="Add to chart"
        onClick={() => onAdd(f)}><Icon name="plus" size={12} /></button>
    </div>
  );

  return (
    <div className="bi-data">
      <Select className="bi-dd" width="100%" value={table || ''} onChange={onTable}
        placeholder="Choose a table" icon="db"
        options={tables.map((x) => ({
          value: x.name, label: x.label, icon: 'db', sub: `${x.rows.toLocaleString()} rows`,
        }))} />

      {scope ? (
        <Select className="bi-dd" width="100%" value={integration || ''} onChange={onIntegration}
          placeholder="All tools" icon="plug" searchPlaceholder="Search tools…"
          options={toolOptions} />
      ) : null}

      {/* The second dropdown the ask names explicitly: searchable, and showing only the fields the
          chosen tool actually publishes. Two deliberate details: `value` stays '' because this is a
          PICKER, not a selection (it keeps its prompt, and the same field can go into two wells);
          and it lists the FULL scoped set, not the list below it — the panel's search box narrows
          the drag list, and having it silently narrow this menu's own search would be baffling. */}
      <Select className="bi-dd" width="100%" value="" icon="layers"
        placeholder={integration ? `${getLogo(integration)?.name || integration} fields…` : 'Add a field…'}
        search searchPlaceholder="Search fields…"
        options={[...fields.filter((f) => f.role === 'measure'),
          ...fields.filter((f) => f.role !== 'measure')].slice(0, 400).map((f) => ({
          value: f.name,
          label: fieldLeaf(f),
          sub: f.label || f.name,
          icon: KIND_ICON[f.kind] || 'card',
        }))}
        onChange={(name) => { const f = fields.find((x) => x.name === name); if (f) onAdd(f); }} />

      <div className="bi-search">
        <Icon name="search" size={12} />
        <input value={query} onChange={(e) => onQuery(e.target.value)}
          placeholder="Search fields · d: m:" spellCheck={false} />
        {query ? <button type="button" onClick={() => onQuery('')}><Icon name="x" size={11} /></button> : null}
      </div>

      <div className="bi-data__list">
        {meas.length ? (
          <>
            <div className="bi-panel__grp">Measures<span>{meas.length}</span></div>
            {meas.map((f) => <FieldRow key={f.name} f={f} />)}
          </>
        ) : null}
        {dims.length ? (
          <>
            <div className="bi-panel__grp">Dimensions<span>{dims.length}</span></div>
            {dims.map((f) => <FieldRow key={f.name} f={f} />)}
          </>
        ) : null}
        {!dims.length && !meas.length ? (
          <div className="bi-panel__none">
            {integration ? 'No fields for this tool — try All tools' : 'No matching fields'}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ── FIELD WELLS ────────────────────────────────────────────────────────────────────────────── */
function Chip({ item, well, onChange, onRemove, fieldsByName }) {
  const [open, setOpen] = useState(false);
  const f = fieldsByName[item.field] || {};
  const isMeasure = well.kind === 'measure';
  const label = isMeasure
    ? `${AGG_LABEL[item.agg] || 'Count'} of ${f.label || item.field}`
    : (f.label || item.field) + (item.grain && item.grain !== 'none' ? ` · ${item.grain}` : '');
  const aggs = f.aggregations || ['count'];
  const canGrain = f.kind === 'date';

  return (
    <div className={`bi-chip${open ? ' bi-chip--open' : ''}`}>
      <button type="button" className="bi-chip__main"
        onClick={() => setOpen((o) => !o)}
        title={isMeasure ? 'Change aggregation' : (canGrain ? 'Change time grain' : item.field)}>
        <span className="bi-chip__t">{label}</span>
        {(isMeasure || canGrain) ? <Icon name="chevDown" size={11} /> : null}
      </button>
      <button type="button" className="bi-chip__x" onClick={onRemove} title="Remove">
        <Icon name="x" size={11} />
      </button>
      {open && (isMeasure || canGrain) ? (
        <div className="bi-chip__menu" onMouseLeave={() => setOpen(false)}>
          {isMeasure ? aggs.map((a) => (
            <button key={a} type="button" className={item.agg === a ? 'on' : undefined}
              onClick={() => { onChange({ ...item, agg: a }); setOpen(false); }}>
              {AGG_LABEL[a] || a}
            </button>
          )) : GRAINS.map(([g, lbl]) => (
            <button key={g} type="button" className={(item.grain || 'none') === g ? 'on' : undefined}
              onClick={() => { onChange({ ...item, grain: g }); setOpen(false); }}>{lbl}</button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function FieldWells({ type, wells, setWells, fieldsByName, fields = [], integration }) {
  const [over, setOver] = useState(null);
  const openMenu = useMenu();
  const specs = wellsFor(type);

  const put = useCallback((wellKey, wellKind, f) => {
    setWells((prev) => {
      const cur = prev[wellKey] || [];
      const spec = specs.find((s) => s.key === wellKey && s.kind === wellKind) || { max: 1 };
      if (cur.some((c) => c.field === f.name)) return prev;
      const item = wellKind === 'measure'
        ? { field: f.name, agg: f.role === 'measure' ? 'sum' : 'count', label: f.label }
        : { field: f.name, grain: f.kind === 'date' ? 'day' : undefined, label: f.label };
      const next = spec.max === 1 ? [item] : [...cur, item].slice(0, spec.max || 6);
      return { ...prev, [wellKey]: next };
    });
  }, [setWells, specs]);

  const drop = useCallback((wellKey, wellKind, raw) => {
    let f;
    try { f = JSON.parse(raw); } catch { return; }
    if (f && f.name) put(wellKey, wellKind, f);
  }, [put]);

  /* The tool -> field pair, INSIDE each well: the picker is already scoped to the chosen tool, so
     "X axis +" offers that tool's own meta fields and nothing else. */
  const pickInto = (e, w) => openMenu(e.currentTarget,
    fieldMenuItems(fields, (f) => put(w.key, w.kind, f)),
    { search: true, placeholder: integration ? `Search ${getLogo(integration)?.name || integration} fields…` : 'Search fields…' });

  return (
    <div className="bi-wells">
      {specs.map((w) => {
        const items = wells[w.key] || [];
        const full = w.max && items.length >= w.max;
        const key = `${w.key}:${w.kind}`;
        return (
          <div key={key}
            className={`bi-well${over === key ? ' bi-well--over' : ''}${full ? ' bi-well--full' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(key); }}
            onDragLeave={() => setOver((o) => (o === key ? null : o))}
            onDrop={(e) => {
              e.preventDefault(); setOver(null);
              drop(w.key, w.kind, e.dataTransfer.getData('application/x-bi-field'));
            }}>
            <div className="bi-well__hd">
              <span>{w.label}</span>
              <span className="bi-well__kind">{w.kind === 'measure' ? 'value' : 'group'}</span>
              <button type="button" className="bi-well__add" title={`Add a field to ${w.label}`}
                onClick={(e) => pickInto(e, w)}><Icon name="plus" size={11} /></button>
            </div>
            {items.length ? items.map((it, i) => (
              <Chip key={it.field} item={it} well={w} fieldsByName={fieldsByName}
                onChange={(nx) => setWells((p) => ({
                  ...p, [w.key]: (p[w.key] || []).map((x, j) => (j === i ? nx : x)),
                }))}
                onRemove={() => setWells((p) => ({
                  ...p, [w.key]: (p[w.key] || []).filter((_, j) => j !== i),
                }))} />
            )) : <div className="bi-well__ph">{w.hint}</div>}
          </div>
        );
      })}
    </div>
  );
}

/* ── CHART TYPE RAIL (left) ─────────────────────────────────────────────────────────────────── */
export function TypeRail({ type, onType, wells, suggested }) {
  /* Icon AND text on one row, in a narrow left rail. ChartGlyph, never atmos-ui Icon: the shared set
     has nine chart-ish glyphs for these twenty-one types, so "Stacked column" and "100% stacked" drew
     the SAME mark — the fix was to draw the marks, not to drop the labels.
     An ILLEGAL type stays visible and greyed with the reason in its tooltip rather than vanishing;
     a picker that teaches beats one whose options appear and disappear. */
  const byFamily = useMemo(() => {
    const out = {};
    for (const c of CHART_TYPES) (out[c.family] = out[c.family] || []).push(c);
    return out;
  }, []);
  return (
    <nav className="bi-typerail" aria-label="Chart type">
      {Object.entries(byFamily).map(([family, list]) => (
        <div key={family} className="bi-typerail__grp">
          <div className="bi-typerail__lbl">{family}</div>
          {list.map((c) => {
            const why = requirements(c.id, wells);
            const isSug = suggested?.[0] === c.id && c.id !== type;
            const cls = ['bi-trow', type === c.id && 'bi-trow--on', why && 'bi-trow--off',
              isSug && 'bi-trow--sug'].filter(Boolean).join(' ');
            return (
              <button key={c.id} type="button" aria-pressed={type === c.id} className={cls}
                onClick={() => !why && onType(c.id)}
                title={why ? `${c.name} — ${why}` : (isSug ? `${c.name} · recommended` : c.name)}>
                <ChartGlyph id={c.id} size={16} />
                <span className="bi-trow__nm">{c.name}</span>
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/* ── FILTER BAR ─────────────────────────────────────────────────────────────────────────────── */
/* `scope` is rendered but NOT part of `filters`. It is re-derived from the tool dropdown by
   buildSpec on every query, so letting it into the editable list would either duplicate the WHERE
   clause or let a delete silently re-mix nineteen tools onto one axis. Keeping it out also means the
   chip indices here line up 1:1 with the `filters` state the callbacks mutate. */
export function FilterBar({ filters, setFilters, scope, fieldsByName, fields = [], onPickValues }) {
  const openMenu = useMenu();

  const addFilter = (e) => openMenu(e.currentTarget,
    fieldMenuItems(fields.filter((f) => f.role === 'dimension' || f.kind !== 'number'),
      (f) => setFilters([...filters, { field: f.name, op: 'eq', value: '' }])),
    { search: true, placeholder: 'Filter on which field…' });

  const changeOp = (e, i) => openMenu(e.currentTarget,
    FILTER_OPS.map(([op, label]) => ({
      label, selected: filters[i].op === op,
      onClick: () => setFilters(filters.map((f, j) => (j === i
        ? { ...f, op, ...(VALUELESS_OPS.has(op) ? { value: null } : {}) } : f))),
    })), { search: false });

  return (
    <div className="bi-filters">
      <span className="bi-filters__lbl"><Icon name="filter" size={12} /> Filters</span>
      {scope ? (
        <span className="bi-fchip bi-fchip--scope" title="Scoped to this tool — change it in the tool dropdown">
          <span className="bi-fchip__m">
            <span className="bi-fchip__f">{getLogo(scope)?.name || scope}</span>
            <b>only</b>
          </span>
        </span>
      ) : null}
      {filters.map((f, i) => {
        const fd = fieldsByName[f.field] || {};
        const shown = Array.isArray(f.value) ? `${f.value.length} selected`
          : (f.value === '' || f.value == null ? 'any' : String(f.value));
        // A filter with no value yet is NOT applied to the query (see BiPage's `activeFilters`) —
        // `eq ''` would match nothing and blank the chart, which reads as a broken tool. Say so.
        const pending = !VALUELESS_OPS.has(f.op) && (f.value === '' || f.value == null);
        return (
          <span key={`${f.field}:${i}`}
            title={pending ? 'Pick a value — this filter is not applied yet' : undefined}
            className={`bi-fchip${f.origin === 'crossfilter' ? ' bi-fchip--xf' : ''}${pending ? ' bi-fchip--pending' : ''}`}>
            <span className="bi-fchip__m">
              <span className="bi-fchip__f">{fd.label ? fieldLeaf(fd) : f.field}</span>
              <button type="button" className="bi-fchip__op" onClick={(e) => changeOp(e, i)}
                title="Change operator">{OP_LABEL[f.op] || f.op}</button>
              {VALUELESS_OPS.has(f.op) ? null : (
                <button type="button" className="bi-fchip__v"
                  onClick={(e) => onPickValues && onPickValues(e.currentTarget, i)}
                  title={f.origin === 'crossfilter' ? 'From a chart click' : 'Choose a value'}>{shown}</button>
              )}
            </span>
            <button type="button" className="bi-fchip__x"
              onClick={() => setFilters(filters.filter((_, j) => j !== i))}><Icon name="x" size={10} /></button>
          </span>
        );
      })}
      <button type="button" className="bi-filters__add" onClick={addFilter}
        disabled={!fields.length}><Icon name="plus" size={11} /> Filter</button>
      {filters.length ? (
        <button type="button" className="bi-filters__clr" onClick={() => setFilters([])}>Clear all</button>
      ) : null}
    </div>
  );
}
