import React, { useEffect, useState } from 'react';
import { toast } from '@/lib/notify';
import { Button, IconButton, Select, Icon, Skeleton, EmptyState } from '@/components/atmos-ui';
import api from '@/lib/actApi';
import { FLOW_META } from './util';

const FLOW_OPTS = [
  { value: 'tech', label: 'Tech', dot: FLOW_META.tech.color },
  { value: 'nontech', label: 'Non-tech', dot: FLOW_META.nontech.color },
  { value: 'design', label: 'Design', dot: FLOW_META.design.color },
];

export default function BuildWizard({ iid, solution, onCreated }) {
  const [rows, setRows] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    api.draftTasks(iid).then((r) => {
      if (!live) return;
      setRows((r.tasks || []).map((t, i) => ({ ...t, _k: i })));
      setNote(r.note || '');
    }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [iid]);

  const upd = (k, patch) => setRows((rs) => rs.map((r) => (r._k === k ? { ...r, ...patch } : r)));
  const del = (k) => setRows((rs) => rs.filter((r) => r._k !== k));
  const add = () => setRows((rs) => [...rs, { _k: `n${Date.now()}`, title: '', flow: 'tech', dev_hours: 8, rationale: '', description: '' }]);

  const create = async () => {
    const clean = (rows || []).filter((r) => (r.title || '').trim());
    if (!clean.length) { toast('Add at least one task.'); return; }
    const hasTech = clean.some((r) => r.flow === 'tech');
    if (hasTech) {
      try {
        const ready = await api.codebaseReadiness();
        if (!ready?.repo) {
          toast('Choose the GitHub repository in Settings → Codebase before creating technical tasks.', { type: 'error' });
          window.dispatchEvent(new CustomEvent('atmos-open-settings', { detail: { category: 'codebase' } }));
          return;
        }
      } catch (e) {
        toast(e.message || 'You do not have access to the workspace codebase.', { type: 'error' });
        return;
      }
    }
    setBusy(true);
    try { const r = await api.createTasks(iid, clean); onCreated(r.tasks || []); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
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
      <div className="col gap3" style={{ padding: '24px 0' }}>
        <div className="col gap1">
          <span className="eyebrow eyebrow--accent"><Icon name="ai" size={13} /> AI TASK PLAN</span>
          <h3 className="h3 row gap2" style={{ alignItems: 'center' }}><Icon name="refresh" size={16} className="spin" /> Analysing your solution &amp; the investigation…</h3>
          <p className="muted" style={{ fontSize: 'var(--t-sm)' }}>Breaking the chosen solution into the right set of tasks.</p>
        </div>
        <div className="col gap2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={64} />)}</div>
      </div>
    );
  }

  const n = rows.filter((r) => (r.title || '').trim()).length;
  const techN = rows.filter((r) => r.flow === 'tech' && (r.title || '').trim()).length;

  return (
    <div className="col gap3">
      <div className="col gap1">
        <span className="eyebrow eyebrow--accent"><Icon name="ai" size={13} /> AI TASK PLAN</span>
        <h3 className="h3">{n} task{n === 1 ? '' : 's'} for your solution</h3>
        <p className="muted" style={{ fontSize: 'var(--t-sm)' }}>{(solution || {}).statement || 'the chosen solution'}</p>
        {note && <p className="faint" style={{ fontSize: 'var(--t-xs)' }}>{note}</p>}
      </div>

      <div className="col gap2">
        {rows.map((r) => {
          const fm = FLOW_META[r.flow] || FLOW_META.tech;
          return (
            <div key={r._k} className="card card--pad col gap2" style={{ borderLeft: `3px solid ${fm.color}` }}>
              <div className="row gap2" style={{ alignItems: 'center' }}>
                <Select value={r.flow} options={FLOW_OPTS} onChange={(v) => upd(r._k, { flow: v })} width={116} sm />
                {r.flow === 'tech' && <span className="faint mono" style={{ fontSize: 10, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="layers" size={11} /> analyses code</span>}
                <span className="faint mono" style={{ fontSize: 10, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="clock" size={11} /> {r.dev_hours || 0}h</span>
                <span className="grow" />
                <IconButton variant="ghost" size="sm" icon="trash" aria-label="Remove task" onClick={() => del(r._k)} />
              </div>
              <input className="input" style={{ fontSize: 'var(--t-sm)' }} value={r.title} placeholder="Task title…"
                onChange={(e) => upd(r._k, { title: e.target.value })} />
              {(r.description || r.rationale) && (
                <p className="faint" style={{ fontSize: 'var(--t-xs)' }}>{r.description || r.rationale}</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="row between" style={{ alignItems: 'center' }}>
        <Button variant="ghost" size="sm" icon="plus" onClick={add}>Add task</Button>
        <div className="row gap3" style={{ alignItems: 'center' }}>
          {techN > 0 && <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{techN} technical task{techN === 1 ? '' : 's'} will analyse the approved workspace codebase</span>}
          <Button variant="accent" pill iconRight="arrowR" disabled={busy} onClick={create}>{busy ? 'Creating…' : `Create ${n} task${n === 1 ? '' : 's'}`}</Button>
        </div>
      </div>
    </div>
  );
}
