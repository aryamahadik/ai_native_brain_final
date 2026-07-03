'use client';
// FieldSelector — the Airbyte-style field-enable tree, re-skinned onto atmos-ui
// (Path A: recursion / selection logic / onChange UNCHANGED, only presentation).
// Uses the app3 `.ig-field`/`.ig-check--on/--part`/`.ig-twirl`/`.ig-fill`/`.ig-fp__head/body`
// classes + atmos `Search`/`Chip`/`Icon`. Field names/types in mono; fill = accent bar.
import { useMemo, useState, useCallback } from 'react';
import { Search, Chip, Icon } from '@/components/atmos-ui';

// Recursively collect every selectable leaf+branch path under a field node.
function collectPaths(field, acc) {
  acc.push(field.path);
  (field.children || []).forEach((c) => collectPaths(c, acc));
  if (field.element?.children) field.element.children.forEach((c) => collectPaths(c, acc));
  return acc;
}
function allPaths(fields) {
  const acc = [];
  fields.forEach((f) => collectPaths(f, acc));
  return acc;
}

function Check({ state, onClick }) {
  return (
    <span className={`ig-check${state === 'on' ? ' ig-check--on' : state === 'partial' ? ' ig-check--part' : ''}`}
         onClick={(e) => { e.stopPropagation(); onClick(); }} role="checkbox"
         aria-checked={state === 'on'} tabIndex={0}
         onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onClick(); } }}>
      {state === 'on' && <Icon name="check" size={11} />}
      {state === 'partial' && <span className="ig-check__dash" />}
    </span>
  );
}

function FillBar({ rate }) {
  const pct = Math.round((rate || 0) * 100);
  const cls = pct === 0 ? 'ig-fill--zero' : pct < 40 ? 'ig-fill--low' : '';
  return <span className={`ig-fill ${cls}`} title={`${pct}% populated`}><i style={{ width: Math.max(pct, 3) + '%' }} /></span>;
}

// One field row + its (lazy-expandable) children. Pure-ish; selection via the path set.
function FieldRow({ field, depth, selected, onToggle, query, forceOpen }) {
  const [open, setOpen] = useState(depth < 1);
  const kids = field.children || field.element?.children || [];
  const hasKids = kids.length > 0;
  const descendants = useMemo(() => (hasKids ? collectPaths(field, []) : [field.path]), [field, hasKids]);

  // tri-state from the selection set
  const selCount = descendants.filter((p) => selected.has(p)).length;
  const state = selCount === 0 ? 'off' : selCount === descendants.length ? 'on' : 'partial';

  // search: show row if it or any descendant matches
  const q = (query || '').toLowerCase();
  const matches = !q || field.name.toLowerCase().includes(q) ||
    (field.description || '').toLowerCase().includes(q) ||
    descendants.some((p) => p.toLowerCase().includes(q));
  if (!matches) return null;
  const isOpen = forceOpen || open;

  return (
    <>
      <div className="ig-field" style={{ paddingLeft: 10 + depth * 18 }}>
        <Check state={state} onClick={() => onToggle(field, state !== 'on')} />
        <div className="ig-field__main">
          {hasKids ? (
            <span className={`ig-twirl${isOpen ? ' ig-twirl--open' : ''}`} onClick={() => setOpen((v) => !v)}><Icon name="chevRight" size={11} /></span>
          ) : <span style={{ width: 14, flex: 'none' }} />}
          <span className={`ig-fname${field.seen_in_data === false ? ' faint' : ''}`}>{field.name}</span>
          <span className="ig-ftype">{field.type}{field.element ? '[]' : ''}</span>
          {field.description && <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>— {field.description}</span>}
        </div>
        <div className="ig-fmeta">
          {field.is_id && <Chip mono>id</Chip>}
          {field.is_cursor && <Chip mono>cursor</Chip>}
          {field.seen_in_data === false
            ? <Chip mono title="Documented in the API schema but not seen in sampled data">doc</Chip>
            : <FillBar rate={field.fill_rate} />}
        </div>
      </div>
      {hasKids && isOpen && kids.map((c) => (
        <FieldRow key={c.path} field={c} depth={depth + 1} selected={selected}
                  onToggle={onToggle} query={query} forceOpen={forceOpen} />
      ))}
    </>
  );
}

/**
 * FieldSelector — the Airbyte-style field-enable tree for one stream.
 * props: schema {fields, field_count, ...}, value (string[] | null = all), onChange(paths|null).
 */
export default function FieldSelector({ schema, value, onChange }) {
  const [query, setQuery] = useState('');
  const fields = schema?.fields || [];
  const everyPath = useMemo(() => allPaths(fields), [fields]);
  // null value = "all fields"; materialize to a set for the tree
  const selected = useMemo(() => new Set(value === null || value === undefined ? everyPath : value),
    [value, everyPath]);

  const emit = useCallback((set) => {
    const arr = [...set];
    onChange(arr.length === everyPath.length ? null : arr);   // all → null (compact "all")
  }, [onChange, everyPath]);

  const onToggle = useCallback((field, turnOn) => {
    const next = new Set(selected);
    const paths = collectPaths(field, []);   // toggle the field + all its descendants
    paths.forEach((p) => (turnOn ? next.add(p) : next.delete(p)));
    // turning a child on implies its ancestors visible; turning off a child may unset parent — tri-state handles display
    emit(next);
  }, [selected, emit]);

  const selCount = everyPath.filter((p) => selected.has(p)).length;

  if (!fields.length) {
    return <p className="faint" style={{ padding: 14 }}>
      {schema?.total_records === 0
        ? 'No records stored for this stream yet — run a sync to discover its fields.'
        : 'No fields discovered.'}
    </p>;
  }

  return (
    <>
      <div className="ig-fp__head">
        <div>
          <div className="strong">{schema.display_name || schema.stream}</div>
          <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>
            <b className="strong">{selCount}</b> of {everyPath.length} fields selected · {schema.discovered_count} seen in data
            {schema.documented_unseen_count ? ` · ${schema.documented_unseen_count} documented` : ''}
            {schema.total_records ? ` · ${schema.total_records.toLocaleString()} records` : ''}
          </div>
        </div>
        <div className="row gap2">
          <Search value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search fields…" style={{ width: 160 }} />
          <button className="btn btn--ghost btn--sm" onClick={() => onChange(null)}>All</button>
          <button className="btn btn--ghost btn--sm" onClick={() => onChange([])}>None</button>
        </div>
      </div>
      <div className="ig-fp__body">
        {fields.map((f) => (
          <FieldRow key={f.path} field={f} depth={0} selected={selected}
                    onToggle={onToggle} query={query} forceOpen={!!query} />
        ))}
      </div>
      {schema.edge_cases?.length > 0 && (
        <details className="ig-notes">
          <summary>{schema.edge_cases.length} edge cases & gotchas for this stream</summary>
          <ul>{schema.edge_cases.slice(0, 12).map((e, i) => <li key={i}>{e}</li>)}</ul>
        </details>
      )}
    </>
  );
}
