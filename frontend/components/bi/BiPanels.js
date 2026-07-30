'use client';

/*
  BiPanels — the three surfaces of the builder: the DATA PANEL (what you can chart), the FIELD WELLS
  (how it's arranged), and the FILTER BAR.

  Drag-and-drop is native HTML5 DnD, deliberately: it needs no dependency, works with the existing
  zoom/portal layout, and a field is a tiny payload. Every well also accepts a CLICK path (the
  field's "+" menu) because drag-only builders are unusable on a trackpad and inaccessible by
  keyboard.

  A drop is COERCED, never rejected on role — dropping a text field into a measure well means
  "count of it", and that is what Power BI does. Rejecting the drop just makes the user feel wrong.
*/

import { useState, useMemo, useRef, useCallback } from 'react';
import { Icon } from '@/components/atmos-ui';
import { CHART_BY_ID, wellsFor, requirements } from './chartSpec';
import { ChartGlyph } from './ChartGlyph';

const KIND_ICON = { text: 'card', number: 'chart', date: 'calendar', boolean: 'check' };
const AGG_LABEL = {
  count: 'Count', count_distinct: 'Distinct count', sum: 'Sum',
  avg: 'Average', min: 'Min', max: 'Max',
};
const GRAINS = [['none', 'Exact'], ['year', 'Year'], ['month', 'Month'], ['day', 'Day'], ['hour', 'Hour']];

/* ── DATA PANEL ─────────────────────────────────────────────────────────────────────────────── */
export function DataPanel({ tables, table, onTable, onAdd, query, onQuery }) {
  const t = tables.find((x) => x.name === table);
  const fields = t?.fields || [];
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

  const FieldRow = ({ f }) => (
    <div
      className="bi-field"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-bi-field', JSON.stringify(f));
        e.dataTransfer.effectAllowed = 'copy';
      }}
      title={`${f.name}${f.sample ? ` · e.g. ${f.sample}` : ''}${f.distinct ? ` · ${f.distinct}${f.distinct_capped ? '+' : ''} values` : ''}`}
    >
      <span className={`bi-field__ico bi-field__ico--${f.kind}`}>
        <Icon name={KIND_ICON[f.kind] || 'card'} size={12} />
      </span>
      {/* A payload field's label is a PATH ("structured fields.reply count"), and the container is
          252px wide — so a plain ellipsis ate the only part that identifies the field, leaving a
          list of "structured fields.coun…" rows. Split it: the leaf gets the room and never
          truncates, the parent path shrinks away first. The full path is in the row's title. */}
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
      {f.source === 'json' ? <span className="bi-field__tag" title="From the JSON payload">json</span> : null}
      <button type="button" className="bi-field__add" title="Add to chart"
        onClick={() => onAdd(f)}><Icon name="plus" size={12} /></button>
    </div>
  );

  return (
    <aside className="bi-panel bi-panel--data">
      <div className="bi-panel__hd">Data</div>
      <select className="bi-select bi-select--table" value={table || ''}
        onChange={(e) => onTable(e.target.value)}>
        {tables.map((x) => (
          <option key={x.name} value={x.name}>
            {x.label} · {x.rows.toLocaleString()}
          </option>
        ))}
      </select>
      <div className="bi-search">
        <Icon name="search" size={12} />
        <input value={query} onChange={(e) => onQuery(e.target.value)}
          placeholder="Search fields · d: m:" spellCheck={false} />
        {query ? <button type="button" onClick={() => onQuery('')}><Icon name="x" size={11} /></button> : null}
      </div>
      <div className="bi-panel__scroll">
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
        {!dims.length && !meas.length ? <div className="bi-panel__none">No matching fields</div> : null}
      </div>
    </aside>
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

export function FieldWells({ type, wells, setWells, fieldsByName }) {
  const [over, setOver] = useState(null);
  const specs = wellsFor(type);

  const drop = useCallback((wellKey, wellKind, raw) => {
    let f;
    try { f = JSON.parse(raw); } catch { return; }
    setWells((prev) => {
      const cur = prev[wellKey] || [];
      const spec = specs.find((s) => s.key === wellKey && s.kind === wellKind) || { max: 1 };
      if (cur.some((c) => c.field === f.name)) return prev;
      // COERCE, never reject: a text field in a measure well becomes a count of it. Rejecting the
      // drop tells the user they did something wrong when the intent was obvious.
      const item = wellKind === 'measure'
        ? { field: f.name, agg: f.role === 'measure' ? 'sum' : 'count', label: f.label }
        : { field: f.name, grain: f.kind === 'date' ? 'day' : undefined, label: f.label };
      const next = spec.max === 1 ? [item] : [...cur, item].slice(0, spec.max || 6);
      return { ...prev, [wellKey]: next };
    });
  }, [setWells, specs]);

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

/* ── CHART TYPE PICKER ──────────────────────────────────────────────────────────────────────── */
export function TypePicker({ type, onType, wells, suggested }) {
  // A visualization GALLERY: a distinct mini chart mark over a micro-label, three across. Two earlier
  // cuts were both wrong. The first was 21 full-width labelled buttons eleven rows deep, which
  // dominated the panel and read as a settings dump. The second dropped the labels for a 6-across
  // icon grid — but the shared icon set has only nine chart-ish glyphs for these 21 types, so
  // "Stacked column" and "100% stacked" drew the SAME mark and the tiles were indistinguishable.
  // The fix was to draw the marks (ChartGlyph) rather than to drop the labels.
  return (
    <div className="bi-types">
      {Object.entries(CHART_TYPES_BY_FAMILY()).map(([family, list]) => (
        <div key={family} className="bi-types__grp">
          <div className="bi-types__lbl">{family}</div>
          <div className="bi-types__row">
            {list.map((c) => {
              const why = requirements(c.id, wells);
              const isSug = suggested?.[0] === c.id;
              return (
                <button key={c.id} type="button" aria-label={c.name} aria-pressed={type === c.id}
                  className={`bi-type${type === c.id ? ' bi-type--on' : ''}${why ? ' bi-type--off' : ''}${isSug ? ' bi-type--sug' : ''}`}
                  onClick={() => !why && onType(c.id)}
                  title={why ? `${c.name} — ${why}` : (isSug ? `${c.name} · recommended` : c.name)}>
                  <ChartGlyph id={c.id} size={17} />
                  <span className="bi-type__nm">{c.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="bi-types__hint">
        {CHART_BY_ID[type]?.name || ''}
        {suggested?.[0] && suggested[0] !== type
          ? <button type="button" className="bi-types__sug" onClick={() => onType(suggested[0])}>
              Use {CHART_BY_ID[suggested[0]].name}
            </button>
          : null}
      </div>
    </div>
  );
}

function CHART_TYPES_BY_FAMILY() {
  // built here rather than at module scope so the picker order always follows the registry
  const { CHART_TYPES } = require('./chartSpec');
  const out = {};
  for (const c of CHART_TYPES) (out[c.family] = out[c.family] || []).push(c);
  return out;
}

/* ── FILTER BAR ─────────────────────────────────────────────────────────────────────────────── */
export function FilterBar({ filters, setFilters, fieldsByName, onPickValues }) {
  if (!filters.length) return null;
  return (
    <div className="bi-filters">
      <span className="bi-filters__lbl"><Icon name="filter" size={12} /> Filters</span>
      {filters.map((f, i) => {
        const fd = fieldsByName[f.field] || {};
        const shown = Array.isArray(f.value) ? `${f.value.length} selected` : String(f.value ?? '');
        return (
          <span key={`${f.field}:${i}`} className={`bi-fchip${f.origin === 'crossfilter' ? ' bi-fchip--xf' : ''}`}>
            <button type="button" className="bi-fchip__m"
              onClick={() => onPickValues && onPickValues(f.field)}
              title={f.origin === 'crossfilter' ? 'From a chart click' : 'Edit values'}>
              {fd.label || f.field}
              <b>{f.op === 'in' ? 'is' : f.op}</b>
              {shown}
            </button>
            <button type="button" className="bi-fchip__x"
              onClick={() => setFilters(filters.filter((_, j) => j !== i))}><Icon name="x" size={10} /></button>
          </span>
        );
      })}
      <button type="button" className="bi-filters__clr" onClick={() => setFilters([])}>Clear all</button>
    </div>
  );
}
