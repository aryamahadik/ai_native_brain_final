import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from '@/lib/notify';
import { Button, IconButton, Select, Icon, Skeleton, EmptyState } from '@/components/atmos-ui';
import api from '@/lib/actApi';
import { FLOW_META } from './util';
import './buildwizard.css';

const FLOW_OPTS = [
  { value: 'tech', label: 'Tech', dot: FLOW_META.tech.color },
  { value: 'nontech', label: 'Non-tech', dot: FLOW_META.nontech.color },
  { value: 'design', label: 'Design', dot: FLOW_META.design.color },
];

// An in-place editable line that grows with its content — the title/description read as typeset
// copy instead of form fields, but stay fully editable. `single` blocks the newline on a title.
function AutoText({ value, onChange, single, ...rest }) {
  const ref = useRef(null);
  const fit = (el) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } };
  useLayoutEffect(() => { fit(ref.current); }, [value]);
  return (
    <textarea
      ref={ref} rows={1} value={value || ''}
      onChange={(e) => { onChange(e.target.value); fit(e.target); }}
      onKeyDown={single ? (e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } } : undefined}
      {...rest}
    />
  );
}

export default function BuildWizard({ iid, solution, onCreated }) {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);   // SYNC guard — `busy` state lags a render, so a fast 2nd click double-created the whole task set
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    api.draftTasks(iid).then((r) => {
      if (!live) return;
      setRows((r.tasks || []).map((t, i) => ({ ...t, _k: i })));
    }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [iid]);

  const upd = (k, patch) => setRows((rs) => rs.map((r) => (r._k === k ? { ...r, ...patch } : r)));
  const del = (k) => setRows((rs) => rs.filter((r) => r._k !== k));
  const add = () => setRows((rs) => [...rs, { _k: `n${Date.now()}`, title: '', flow: 'tech', dev_hours: 8, rationale: '', description: '' }]);

  const create = async () => {
    // SYNC guard FIRST — the FIRST click latches; any 2nd/3rd click before React re-renders is a no-op.
    // This is what stops the whole task set being created TWICE (the T1-T6 duplicate).
    if (busy || busyRef.current) return;
    const clean = (rows || []).filter((r) => (r.title || '').trim());
    if (!clean.length) { toast('Add at least one task.'); return; }
    busyRef.current = true;
    setBusy(true);
    try {
      // Codebase is OPTIONAL now (a tech task creates fine without a repo — analysis just won't run).
      // So this is a soft, non-blocking heads-up, never a hard stop.
      if (clean.some((r) => r.flow === 'tech')) {
        try {
          const ready = await api.codebaseReadiness();
          if (!ready?.repo) toast('No codebase connected — technical tasks are created without code analysis.', { type: 'warn' });
        } catch { /* non-blocking */ }
      }
      const r = await api.createTasks(iid, clean);
      onCreated(r.tasks || []);   // navigates/reloads → this component unmounts, so no busy-reset needed on success
    } catch (e) {
      toast(e.message);
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (err) return (
    <div className="card card--pad">
      <EmptyState icon="flag" title="Couldn’t plan the tasks">
        <Button variant="ghost" size="sm" icon="refresh" onClick={() => location.reload()}>Retry</Button>
        {' '}or add tasks by hand.
      </EmptyState>
    </div>
  );

  if (!rows) {
    return (
      <div className="bwz" style={{ padding: '8px 0' }}>
        <div className="bwz-head__id">
          <span className="eyebrow eyebrow--accent"><Icon name="ai" size={13} /> AI TASK PLAN</span>
          <h3 className="h3 bwz-head__t row gap2" style={{ alignItems: 'center' }}>
            <Icon name="refresh" size={16} className="spin" /> Analysing your solution &amp; the investigation…
          </h3>
          <p className="muted" style={{ fontSize: 'var(--t-sm)' }}>Breaking the chosen solution into the right set of tasks.</p>
        </div>
        <div className="bwz-list">{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={96} />)}</div>
      </div>
    );
  }

  const named = rows.filter((r) => (r.title || '').trim());
  const n = named.length;
  const techN = named.filter((r) => r.flow === 'tech').length;
  const statement = (solution || {}).statement || '';

  return (
    <div className="bwz">
      <div className="bwz-head">
        <div className="bwz-head__id">
          <span className="eyebrow eyebrow--accent"><Icon name="ai" size={13} /> AI TASK PLAN</span>
          <h3 className="h3 bwz-head__t">{n} task{n === 1 ? '' : 's'} for your solution</h3>
        </div>
        {statement && (
          <div className="bwz-sol">
            <span className="bwz-sol__l">Chosen solution</span>
            <p className="bwz-sol__t">{statement}</p>
          </div>
        )}
      </div>

      <div className="bwz-list">
        {rows.map((r, i) => {
          const fm = FLOW_META[r.flow] || FLOW_META.tech;
          // rationale is the AI's "why this area" — shown only when it adds something the description doesn't
          const why = (r.rationale || '').trim();
          const desc = (r.description || '').trim();
          return (
            <div key={r._k} className="bwz-card" style={{ '--flow': fm.color }}>
              <div className="bwz-card__body">
                <div className="bwz-card__top">
                  <span className="bwz-card__n">{String(i + 1).padStart(2, '0')}</span>
                  <IconButton className="bwz-card__del" variant="ghost" size="sm" icon="trash"
                    aria-label="Remove task" onClick={() => del(r._k)} />
                </div>
                <AutoText className="bwz-title" single value={r.title} placeholder="Task title…"
                  aria-label="Task title" onChange={(v) => upd(r._k, { title: v })} />
                <AutoText className="bwz-desc" value={r.description} placeholder="Add a short description…"
                  aria-label="Task description" onChange={(v) => upd(r._k, { description: v })} />
                {why && why !== desc && (
                  <div className="bwz-why">
                    <span className="bwz-why__l">Why</span>
                    <span className="bwz-why__t">{why}</span>
                  </div>
                )}
              </div>
              <div className="bwz-meta">
                <Select value={r.flow} options={FLOW_OPTS} onChange={(v) => upd(r._k, { flow: v })} width={116} sm />
                {r.flow === 'tech' && (
                  <span className="bwz-chip"><Icon name="layers" size={11} /> analyses code</span>
                )}
                <span className="bwz-chip">
                  <Icon name="clock" size={11} /> <span className="bwz-chip__n">{r.dev_hours || 0}h</span> estimate
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bwz-foot">
        <Button variant="ghost" size="sm" icon="plus" onClick={add}>Add task</Button>
        <div className="bwz-foot__r">
          {techN > 0 && (
            <span className="bwz-foot__note">
              {techN} technical task{techN === 1 ? '' : 's'} will analyse the approved workspace codebase
            </span>
          )}
          <Button variant="accent" pill iconRight="arrowR" disabled={busy} onClick={create}>
            {busy ? 'Creating…' : `Create ${n} task${n === 1 ? '' : 's'}`}
          </Button>
        </div>
      </div>
    </div>
  );
}
