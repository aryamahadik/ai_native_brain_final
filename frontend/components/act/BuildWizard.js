// Act task-plan review (Move to Act): the AI decomposes the chosen solution — using the investigation metadata —
// into the RIGHT set of typed tasks (variable count, tech/design/nontech). The PM reviews/edits/removes/adds, then
// creates them; technical tasks then analyse the codebase. Clean, premium, one card per task.
//
// Re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only presentation swapped). Adopts the app3
// design language: `.eyebrow`/`.eyebrow--accent`, Thinking/Skeleton loading, merged `.au-list` box + hairline
// rows, atmos Select/Input/IconButton/Button/Icon, mono instruments, one-accent CTA. Scoped under `.atmos-ui`;
// structural containers kept in act.css.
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
    setBusy(true);
    try { const r = await api.createTasks(iid, clean); onCreated(r.tasks || []); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };

  if (err) return (
    <div className="atmos-ui">
      <EmptyState icon="flag" title="Couldn’t plan the tasks">
        <Button variant="ghost" size="sm" icon="refresh" onClick={() => location.reload()}>Retry</Button>
        {' '}or add tasks by hand.
      </EmptyState>
    </div>
  );

  if (!rows) {
    return (
      <div className="atmos-ui act-build">
        <div className="act-build-head">
          <span className="eyebrow eyebrow--accent"><Icon name="spark" size={13} /> AI TASK PLAN</span>
          <h3 className="strong row gap2" style={{ fontSize: 'var(--t-h3)', fontWeight: 500 }}><Icon name="refresh" size={16} className="spin" /> Analysing your solution &amp; the investigation…</h3>
          <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>Breaking the chosen solution into the right set of tasks.</p>
        </div>
        <div className="au-list act-build-list">{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={64} style={{ margin: 12 }} />)}</div>
      </div>
    );
  }

  const n = rows.filter((r) => (r.title || '').trim()).length;
  const techN = rows.filter((r) => r.flow === 'tech' && (r.title || '').trim()).length;

  return (
    <div className="atmos-ui act-build">
      <div className="act-build-head">
        <span className="eyebrow eyebrow--accent"><Icon name="spark" size={13} /> AI TASK PLAN</span>
        <h3 className="strong" style={{ fontSize: 'var(--t-h3)', fontWeight: 500 }}>{n} task{n === 1 ? '' : 's'} for your solution</h3>
        <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>{(solution || {}).statement || 'the chosen solution'}</p>
        {note && <p className="muted" style={{ fontSize: 'var(--t-sm)', marginTop: 6 }}>{note}</p>}
      </div>

      <div className="au-list act-build-list">
        {rows.map((r) => {
          const fm = FLOW_META[r.flow] || FLOW_META.tech;
          return (
            <div key={r._k} className="act-build-card" style={{ position: 'relative', padding: '14px 16px' }}>
              <span className="act-build-edge" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, background: fm.color }} />
              <div className="act-build-row1 row gap2" style={{ alignItems: 'center' }}>
                <Select value={r.flow} options={FLOW_OPTS} onChange={(v) => upd(r._k, { flow: v })} width={116} sm />
                {r.flow === 'tech' && <span className="mono faint row gap1" style={{ fontSize: 'var(--t-micro)' }}><Icon name="layers" size={11} /> analyses code</span>}
                <span className="mono faint row gap1" style={{ fontSize: 'var(--t-micro)' }}><Icon name="clock" size={11} /> {r.dev_hours || 0}h</span>
                <span style={{ flex: 1 }} />
                <IconButton variant="ghost" size="sm" icon="trash" aria-label="Remove task" onClick={() => del(r._k)} />
              </div>
              <input className="input" style={{ marginTop: 8, width: '100%' }} value={r.title} placeholder="Task title…"
                onChange={(e) => upd(r._k, { title: e.target.value })} />
              {(r.description || r.rationale) && (
                <p className="muted" style={{ fontSize: 'var(--t-xs)', marginTop: 8, lineHeight: 1.6 }}>{r.description || r.rationale}</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="act-build-foot row" style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
        <Button variant="ghost" size="sm" icon="plus" onClick={add}>Add task</Button>
        <div className="act-build-foot-r row gap3" style={{ alignItems: 'center' }}>
          {techN > 0 && <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{techN} technical task{techN === 1 ? '' : 's'} will analyse the codebase</span>}
          <Button variant="accent" pill iconRight="arrowR" disabled={busy} onClick={create}>{busy ? 'Creating…' : `Create ${n} task${n === 1 ? '' : 's'}`}</Button>
        </div>
      </div>
    </div>
  );
}
