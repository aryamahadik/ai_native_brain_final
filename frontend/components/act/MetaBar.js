// Act plan-settings bar — the initiative-level controls that CASCADE to every task: priority (hard-cascade,
// no per-task override), label, version (created on the initiative), target date (drives the red rollup), and
// the timebox indicator. Editing any cascading field re-stamps the children + recomputes the schedule.
import React, { useState, useRef, useEffect } from 'react';
import { toast } from '@/lib/notify';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { PRIORITY_META, fmtDate } from './util';

const PRIOS = ['low', 'medium', 'high', 'critical'];

export default function MetaBar({ iid, meta, rollup, onChanged }) {
  const m = meta || {};
  const tb = m.timebox || {};
  const save = async (patch) => { try { await api.setActMeta(iid, patch); onChanged(); } catch (e) { toast(e.message); } };

  return (
    <div className="act-metabar">
      <PrioCell value={m.priority || 'medium'} onChange={(v) => save({ priority: v })} />
      <InlineCell icon="flag" label="Label" value={m.label} placeholder="add a label"
        onSave={(v) => save({ label: v })} />
      <InlineCell icon="branch" label="Version" value={m.version} placeholder="v1.0"
        onSave={(v) => save({ version: v })} />
      <DateCell label="Target" value={m.target_date} onSave={(v) => save({ target_date: v })} />
      <div className="act-mc act-mc--box">
        <span className="act-mc-lbl"><Ic k="clock" size={12} /> Timebox</span>
        <span className={`act-mc-val${tb.warn ? ' act-mc-val--warn' : ''}`} title={tb.warn_msg || ''}>
          {tb.days || 14}-day{tb.warn ? ' · over' : ''}</span>
      </div>
      <span className="act-mb-spacer" />
      <span className={`act-sched act-sched--${(rollup || {}).state || 'on_track'}`}>
        <span className="act-sched-dot" />
        {(rollup || {}).state === 'red' ? `${rollup.overrun_days || 0}d late`
          : (rollup || {}).state === 'at_risk' ? 'At risk' : 'On track'}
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
        <span className="act-prio-val" style={{ color: pm.color }}><Ic k="flag" size={12} fill /> {pm.label}</span>
      </button>
      {open && (
        <div className="act-prio-pop">
          {PRIOS.map((p) => {
            const x = PRIORITY_META[p];
            return <button key={p} className={`act-prio-opt${value === p ? ' on' : ''}`} style={{ color: x.color }}
              onClick={() => { onChange(p); setOpen(false); }}><Ic k="flag" size={12} fill /> {x.label}</button>;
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
      <span className="act-mc-lbl"><Ic k={icon} size={12} /> {label}</span>
      {edit ? (
        <input className="act-mc-in" autoFocus value={v} placeholder={placeholder}
          onChange={(e) => setV(e.target.value)} onBlur={() => { setEdit(false); if (v !== (value || '')) onSave(v); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { setV(value || ''); setEdit(false); } }} />
      ) : (
        <button className="act-mc-val act-mc-val--edit" onClick={() => setEdit(true)}>
          {value || <span className="act-mc-ph">{placeholder}</span>}</button>
      )}
    </div>
  );
}

function DateCell({ label, value, onSave }) {
  return (
    <div className="act-mc">
      <span className="act-mc-lbl"><Ic k="calendar" size={12} /> {label}</span>
      <label className="act-mc-date">
        <span className={value ? '' : 'act-mc-ph'}>{value ? fmtDate(value) : 'set date'}</span>
        <input type="date" value={value || ''} onChange={(e) => onSave(e.target.value)} />
      </label>
    </div>
  );
}
