// Act plan-settings bar — the initiative-level controls that CASCADE to every task: priority (hard-cascade,
// no per-task override), label, version (created on the initiative), target date (drives the red rollup), and
// the timebox indicator. Editing any cascading field re-stamps the children + recomputes the schedule.
// Re-skinned onto atmos-ui (Path A: all state/handlers/api calls UNCHANGED, only presentation swapped) — atmos
// Icon glyphs, token-driven colors (priority uses the categorical PRIORITY_META hue = allowed data color), a
// sharp-cornered priority popover, and the schedule-state signal reads via --danger/--warn/--success. The date
// control stays a native date input (NOT a <select>; preserves the exact YYYY-MM-DD value logic). Scoped under
// `.atmos-ui`.
import React, { useState, useRef, useEffect } from 'react';
import { toast } from '@/lib/notify';
import { Icon } from '@/components/atmos-ui';
import api from '@/lib/actApi';
import { PRIORITY_META, fmtDate } from './util';

const PRIOS = ['low', 'medium', 'high', 'critical'];

export default function MetaBar({ iid, meta, rollup, onChanged }) {
  const m = meta || {};
  const tb = m.timebox || {};
  const save = async (patch) => { try { await api.setActMeta(iid, patch); onChanged(); } catch (e) { toast(e.message); } };
  const rl = rollup || {};
  const stateColor = rl.state === 'red' ? 'var(--danger)' : rl.state === 'at_risk' ? 'var(--warn)' : 'var(--success)';

  return (
    <div className="atmos-ui act-metabar">
      <PrioCell value={m.priority || 'medium'} onChange={(v) => save({ priority: v })} />
      <InlineCell icon="flag" label="Label" value={m.label} placeholder="add a label"
        onSave={(v) => save({ label: v })} />
      <InlineCell icon="share" label="Version" value={m.version} placeholder="v1.0"
        onSave={(v) => save({ version: v })} />
      <DateCell label="Target" value={m.target_date} onSave={(v) => save({ target_date: v })} />
      <div className="act-mc act-mc--box">
        <span className="act-mc-lbl"><Icon name="clock" size={12} /> Timebox</span>
        <span className="act-mc-val mono" style={tb.warn ? { color: 'var(--warn)' } : undefined} title={tb.warn_msg || ''}>
          {tb.days || 14}-day{tb.warn ? ' · over' : ''}</span>
      </div>
      <span className="act-mb-spacer" />
      <span className="row gap2" style={{ alignItems: 'center', fontSize: 'var(--t-xs)', fontFamily: 'var(--mono)', color: stateColor }}>
        <span className="dot" style={{ background: stateColor }} />
        {rl.state === 'red' ? `${rl.overrun_days || 0}d late`
          : rl.state === 'at_risk' ? 'At risk' : 'On track'}
      </span>
    </div>
  );
}

function PrioCell({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, []);
  const pm = PRIORITY_META[value] || PRIORITY_META.medium;
  return (
    <div className="act-mc act-mc--prio" ref={ref}>
      <button className="act-mc-trigger" onClick={() => setOpen((o) => !o)}>
        <span className="act-mc-lbl">Priority</span>
        <span className="row gap1" style={{ alignItems: 'center', fontSize: 'var(--t-xs)', fontWeight: 500, color: pm.color }}>
          <Icon name="flag" size={12} /> {pm.label}</span>
      </button>
      {open && (
        <div className="act-prio-pop" style={{ borderRadius: 0 }}>
          {PRIOS.map((p) => {
            const x = PRIORITY_META[p];
            return <button key={p} className={`act-prio-opt${value === p ? ' on' : ''}`} style={{ color: x.color }}
              onClick={() => { onChange(p); setOpen(false); }}><Icon name="flag" size={12} /> {x.label}</button>;
          })}
        </div>
      )}
    </div>
  );
}

function InlineCell({ icon, label, value, placeholder, onSave }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(value || '');
  useEffect(() => setV(value || ''), [value]);
  return (
    <div className="act-mc">
      <span className="act-mc-lbl"><Icon name={icon} size={12} /> {label}</span>
      {edit ? (
        <input className="input act-mc-in" autoFocus value={v} placeholder={placeholder}
          onChange={(e) => setV(e.target.value)} onBlur={() => { setEdit(false); if (v !== (value || '')) onSave(v); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { setV(value || ''); setEdit(false); } }} />
      ) : (
        <button className="act-mc-val act-mc-val--edit" onClick={() => setEdit(true)}>
          {value || <span className="faint">{placeholder}</span>}</button>
      )}
    </div>
  );
}

function DateCell({ label, value, onSave }) {
  return (
    <div className="act-mc">
      <span className="act-mc-lbl"><Icon name="calendar" size={12} /> {label}</span>
      <label className="act-mc-date mono">
        <span className={value ? '' : 'faint'}>{value ? fmtDate(value) : 'set date'}</span>
        <input type="date" value={value || ''} onChange={(e) => onSave(e.target.value)} />
      </label>
    </div>
  );
}
