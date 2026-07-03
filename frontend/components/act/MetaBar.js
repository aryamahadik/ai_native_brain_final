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
    <div className="row gap3" style={{ alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderBottom: '1px solid var(--hairline)' }}>
      <PrioCell value={m.priority || 'medium'} onChange={(v) => save({ priority: v })} />
      <InlineCell icon="flag" label="Label" value={m.label} placeholder="add a label"
        onSave={(v) => save({ label: v })} />
      <InlineCell icon="share" label="Version" value={m.version} placeholder="v1.0"
        onSave={(v) => save({ version: v })} />
      <DateCell label="Target" value={m.target_date} onSave={(v) => save({ target_date: v })} />
      <div className="col" style={{ gap: 2 }}>
        <span className="row gap1 faint mono" style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', alignItems: 'center' }}>
          <Icon name="clock" size={12} /> Timebox</span>
        <span className="mono" style={{ fontSize: 'var(--t-sm)', color: tb.warn ? 'var(--warn)' : 'var(--text-2)' }} title={tb.warn_msg || ''}>
          {tb.days || 14}-day{tb.warn ? ' · over' : ''}</span>
      </div>
      <span className="grow" />
      <span className="row gap1 mono" style={{ alignItems: 'center', fontSize: 'var(--t-xs)', color: stateColor }}>
        <span className="dot" style={{ background: stateColor, width: 6, height: 6, borderRadius: '50%', display: 'inline-block' }} />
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
    <div className="col" ref={ref} style={{ position: 'relative', gap: 2 }}>
      <button type="button" className="col" style={{ gap: 2, background: 'none', border: 0, font: 'inherit', cursor: 'pointer', textAlign: 'left', padding: 0 }}
        onClick={() => setOpen((o) => !o)}>
        <span className="faint mono" style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em' }}>Priority</span>
        <span className="row gap1 mono" style={{ alignItems: 'center', fontSize: 'var(--t-sm)', color: pm.color }}>
          <Icon name="flag" size={12} /> {pm.label}</span>
      </button>
      {open && (
        <div className="card" style={{ position: 'absolute', top: '100%', left: 0, marginTop: 6, padding: 4, zIndex: 20, minWidth: 130 }}>
          {PRIOS.map((p) => {
            const x = PRIORITY_META[p];
            return (
              <button key={p} type="button"
                className="row gap2"
                style={{
                  width: '100%', alignItems: 'center', background: p === value ? 'var(--fill)' : 'none', border: 0,
                  font: 'inherit', fontSize: 'var(--t-sm)', color: x.color, padding: '7px 9px', cursor: 'pointer', textAlign: 'left',
                }}
                onClick={() => { onChange(p); setOpen(false); }}><Icon name="flag" size={12} /> {x.label}</button>
            );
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
    <div className="col" style={{ gap: 2 }}>
      <span className="row gap1 faint mono" style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', alignItems: 'center' }}>
        <Icon name={icon} size={12} /> {label}</span>
      {edit ? (
        <input className="input" autoFocus value={v} placeholder={placeholder}
          style={{ height: 24, fontSize: 'var(--t-sm)', padding: '0 6px' }}
          onChange={(e) => setV(e.target.value)} onBlur={() => { setEdit(false); if (v !== (value || '')) onSave(v); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { setV(value || ''); setEdit(false); } }} />
      ) : (
        <button type="button" className="mono"
          style={{ background: 'none', border: 0, font: 'inherit', fontSize: 'var(--t-sm)', color: 'var(--text)', cursor: 'pointer', padding: 0, textAlign: 'left' }}
          onClick={() => setEdit(true)}>
          {value || <span className="faint">{placeholder}</span>}</button>
      )}
    </div>
  );
}

function DateCell({ label, value, onSave }) {
  return (
    <div className="col" style={{ gap: 2 }}>
      <span className="row gap1 faint mono" style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', alignItems: 'center' }}>
        <Icon name="calendar" size={12} /> {label}</span>
      <label className="row gap1" style={{ position: 'relative', alignItems: 'center', cursor: 'pointer' }}>
        <span className="mono" style={{ fontSize: 'var(--t-sm)', color: value ? 'var(--text)' : 'var(--text-3)' }}>{value ? fmtDate(value) : 'set date'}</span>
        <input type="date" value={value || ''} onChange={(e) => onSave(e.target.value)}
          style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} />
      </label>
    </div>
  );
}
