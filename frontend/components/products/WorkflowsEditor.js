'use client';

/* ============================================================================
   WORKFLOWS EDITOR — the per-product workflow manager (mapped 1:1 from the
   app-2 prototype), re-skinned onto atmos-ui (Path A: data/state/handlers
   UNCHANGED, only presentation swapped). Composes SegmentedControl (tabs),
   Button/IconButton (add/dup/del/new), Select (workflow type), Chip (type
   badge) + verbatim atmos `.wfm-*` classes; the SVG FlowDiagram is preserved,
   colors re-tokenized. Scoped under `.atmos-ui`.
   ----------------------------------------------------------------------------
   Three sub-tabs: Workflows (the inline editor — rename, type, state chips
   with kind-dot menus, add/remove states, duplicate/delete, flow diagram),
   Templates and Official (library cards; Add/Use copies one in as an editable
   flow). Every commit PERSISTS the whole set via POST /api/products/{id}/workflows
   and reports the fresh product back through onProductUpdated.
   ========================================================================== */

import { useEffect, useState } from 'react';
import { setProductWorkflows } from '@/lib/productsApi';
import { toast } from '@/lib/notify';
import { SegmentedControl, Button, IconButton, Select, Chip, Icon } from '@/components/atmos-ui';
import './workflows.css';

export const WF_TYPE = {
  tech:    { label: 'Engineering', short: 'Tech',     color: 'var(--info)' },
  design:  { label: 'Design',      short: 'Design',   color: 'var(--text-2)' },
  nontech: { label: 'Non-tech',    short: 'Non-tech', color: 'var(--success)' },
  bug:     { label: 'Bug',         short: 'Bug',      color: 'var(--danger)' },
  custom:  { label: 'Custom',      short: 'Custom',   color: 'var(--warn)' },
};
const WF_CAT = { todo: 'var(--text-3)', active: 'var(--accent)', done: 'var(--success)' };
const WF_CAT_LABEL = { todo: 'To do', active: 'Active', done: 'Done' };
const rid = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}`;
const wfStage = (name, cat) => ({ id: rid('st'), name, cat, next: [] });
const wfLin = (stages) => { stages.forEach((s, i) => { s.next = i < stages.length - 1 ? [stages[i + 1].id] : []; }); return stages; };
const wfCopy = (tp) => {
  const map = {};
  const stages = tp.stages.map((s) => { const ns = { id: rid('st'), name: s.name, cat: s.cat, next: [] }; map[s.id] = ns.id; return ns; });
  stages.forEach((ns, i) => { ns.next = (tp.stages[i].next || []).map((n) => map[n]).filter(Boolean); });
  return { id: rid('wf'), name: tp.name, type: tp.type, icon: tp.icon, desc: tp.desc, stages };
};
const st0 = (id, name, cat, nxt) => ({ id, name, cat, next: nxt || [] });
const linT = (stages) => { stages.forEach((s, i) => { s.next = i < stages.length - 1 ? [stages[i + 1].id] : []; }); return stages; };
const WF_TEMPLATES = [
  { id: 'launch', name: 'Marketing launch', type: 'nontech', icon: 'rocket', desc: 'GTM / launch checklist.',
    stages: linT([st0('planned', 'Planned', 'todo'), st0('progress', 'In Progress', 'active'), st0('review', 'Review', 'active'), st0('scheduled', 'Scheduled', 'active'), st0('live', 'Live', 'done')]) },
  { id: 'research', name: 'Research', type: 'custom', icon: 'eye', desc: 'Discovery, interviews and synthesis.',
    stages: linT([st0('queued', 'Queued', 'todo'), st0('running', 'Running', 'active'), st0('synthesis', 'Synthesis', 'active'), st0('shared', 'Shared', 'done')]) },
  { id: 'data', name: 'Data / Analytics', type: 'tech', icon: 'chart', desc: 'Instrumentation, models and dashboards.',
    stages: linT([st0('backlog', 'Backlog', 'todo'), st0('building', 'Building', 'active'), st0('validating', 'Validating', 'active'), st0('shipped', 'Shipped', 'done')]) },
  { id: 'ops', name: 'Ops / Approvals', type: 'nontech', icon: 'check', desc: 'Cross-functional approvals & rollout.',
    stages: linT([st0('requested', 'Requested', 'todo'), st0('inreview', 'In Review', 'active'), st0('approved', 'Approved', 'active'), st0('done', 'Done', 'done')]) },
];
const WF_OFFICIAL = [
  { id: 'off-ivda', name: 'Atmos IVDA', type: 'custom', icon: 'target', desc: 'The canonical Identify → Validate → Decide → Act flow Atmos is built around.',
    stages: linT([st0('identify', 'Identify', 'todo'), st0('validate', 'Validate', 'active'), st0('decide', 'Decide', 'active'), st0('act', 'Act', 'active'), st0('shipped', 'Shipped', 'done')]) },
  { id: 'off-eng', name: 'Engineering · review-gated', type: 'tech', icon: 'layers', desc: 'Company-standard engineering flow with mandatory review and QA gates.',
    stages: linT([st0('backlog', 'Backlog', 'todo'), st0('progress', 'In Progress', 'active'), st0('review', 'In Review', 'active'), st0('qa', 'QA', 'active'), st0('done', 'Done', 'done')]) },
  { id: 'off-incident', name: 'Incident response', type: 'bug', icon: 'warn', desc: 'Official on-call playbook — detect, mitigate, resolve, post-mortem.',
    stages: linT([st0('detected', 'Detected', 'todo'), st0('mitigating', 'Mitigating', 'active'), st0('resolved', 'Resolved', 'active'), st0('postmortem', 'Post-mortem', 'done')]) },
  { id: 'off-gtm', name: 'Go-to-market', type: 'nontech', icon: 'rocket', desc: 'Official launch flow with marketing & comms sign-off before going live.',
    stages: linT([st0('planned', 'Planned', 'todo'), st0('build', 'Build', 'active'), st0('signoff', 'Sign-off', 'active'), st0('scheduled', 'Scheduled', 'active'), st0('live', 'Live', 'done')]) },
];

/* rank-based flow diagram (port of the prototype's SVG renderer — bezier links, branch-aware) */
export function FlowDiagram({ wf }) {
  const stages = wf.stages || [];
  if (!stages.length) return <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '10px 0' }}>No states yet</div>;
  const rank = {};
  const dfs = (id, seen) => {
    if (rank[id] != null) return rank[id];
    if (seen.has(id)) return 0;
    seen.add(id);
    let r = 0;
    stages.forEach((p) => { if ((p.next || []).includes(id)) r = Math.max(r, dfs(p.id, seen) + 1); });
    seen.delete(id);
    rank[id] = r;
    return r;
  };
  stages.forEach((s) => dfs(s.id, new Set()));
  const cols = {};
  stages.forEach((s) => { const r = rank[s.id] || 0; (cols[r] = cols[r] || []).push(s); });
  const ranks = Object.keys(cols).map(Number).sort((a, b) => a - b);
  const NW = 120; const NH = 30; const GX = 44; const GY = 13;
  const pos = {}; let maxRows = 0;
  ranks.forEach((r, ci) => { cols[r].forEach((s, ri) => { pos[s.id] = { x: ci * (NW + GX), y: ri * (NH + GY) }; }); maxRows = Math.max(maxRows, cols[r].length); });
  const W = ranks.length * (NW + GX) - GX; const H = Math.max(NH, maxRows * (NH + GY) - GY);
  const mid = `fd-${wf.id}`;
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

  const links = [];
  stages.forEach((s) => {
    const p0 = pos[s.id];
    (s.next || []).forEach((nid) => {
      const p1 = pos[nid];
      if (!p0 || !p1) return;
      const x0 = p0.x + NW, y0 = p0.y + NH / 2;
      const x1 = p1.x, y1 = p1.y + NH / 2;
      const mx = (x0 + x1) / 2;
      links.push(<path key={`${s.id}-${nid}`} d={`M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1}`} className="wfm-fd__link" />);
    });
  });

  return (
    <div className="wfm-fd" style={{ overflowX: 'auto' }}>
      <svg width={W + 4} height={H + 4} viewBox={`-2 -2 ${W + 4} ${H + 4}`}>
        <defs>
          <marker id={mid} markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" className="wfm-fd__arrow" />
          </marker>
        </defs>
        <g>
          {links.map((l, i) => (
            <path key={i} d={l.props.d} className="wfm-fd__link" markerEnd={`url(#${mid})`} fill="none" />
          ))}
          {stages.map((s) => {
            const p = pos[s.id]; if (!p) return null;
            const col = WF_CAT[s.cat] || WF_CAT.active;
            return (
              <g key={s.id} transform={`translate(${p.x},${p.y})`}>
                <rect width={NW} height={NH} rx="4" className="wfm-fd__node" style={{ '--wfm-cat': col }} />
                <circle cx="10" cy={NH / 2} r="3" style={{ fill: col }} />
                <text x="20" y={NH / 2 + 4} className="wfm-fd__label">{clip(s.name, 15)}</text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

// atmos icon names (the library items carry app-2 sprite names — map any missing ones)
const WF_ICON = { rocket: 'rocket', eye: 'eye', chart: 'chart', check: 'check', target: 'target', layers: 'layers', warn: 'flag', share: 'share' };
const wfIcon = (n) => WF_ICON[n] || 'share';

function WfCard({ wf, action, official }) {
  const ty = WF_TYPE[wf.type] || WF_TYPE.custom;
  return (
    <div className="wfm-card">
      <div className="row gap2" style={{ alignItems: 'center' }}>
        <span className="wfm-card__icon"><Icon name={wfIcon(wf.icon)} size={16} /></span>
        <span className="strong">{wf.name}</span>
        <Chip mono>{ty.short}</Chip>
        {official && <Chip mono accent><Icon name="check" size={11} /> Official</Chip>}
        <span className="grow" />
        {action}
      </div>
      {wf.desc ? <p className="faint" style={{ fontSize: 'var(--t-sm)', margin: '8px 0 0' }}>{wf.desc}</p> : null}
      <div style={{ marginTop: 12 }}><FlowDiagram wf={wf} /></div>
    </div>
  );
}

export default function WorkflowsEditor({ product, onProductUpdated }) {
  const [wfs, setWfs] = useState(() => JSON.parse(JSON.stringify(product.workflows || [])));
  const [sub, setSub] = useState('flows');       // flows | templates | official
  const [dotMenu, setDotMenu] = useState('');    // `${wfId}|${stageId}` — the open cat picker
  const [saveState, setSaveState] = useState(''); // '' | saving | saved | error
  useEffect(() => { setWfs(JSON.parse(JSON.stringify(product.workflows || []))); }, [product.id]); // eslint-disable-line
  useEffect(() => {
    const close = () => setDotMenu('');
    if (dotMenu) { document.addEventListener('click', close); return () => document.removeEventListener('click', close); }
    return undefined;
  }, [dotMenu]);

  /* every commit persists the WHOLE set — the backend validates + returns the fresh product */
  const persist = async (next) => {
    setWfs(next);
    setSaveState('saving');
    try {
      const u = await setProductWorkflows(product.id, next);
      onProductUpdated && onProductUpdated(u);
      setSaveState('saved'); setTimeout(() => setSaveState(''), 1500);
    } catch (e) { setSaveState('error'); toast(e.message || 'Could not save workflows', { type: 'error' }); }
  };
  const mutate = (fn) => { const next = JSON.parse(JSON.stringify(wfs)); fn(next); persist(next); };
  const edit = (fn) => setWfs((cur) => { const next = JSON.parse(JSON.stringify(cur)); fn(next); return next; });
  const wfOf = (arr, id) => arr.find((x) => x.id === id);

  const addLibrary = (tp, label) => { mutate((next) => next.push(wfCopy(tp))); toast(`${tp.name} ${label}`, { type: 'success' }); setSub('flows'); };

  const TYPE_OPTS = Object.keys(WF_TYPE).map((tk) => ({ value: tk, label: WF_TYPE[tk].label, dot: WF_TYPE[tk].color }));

  return (
    <div className="wfm">
      <div className="row gap3" style={{ alignItems: 'center', marginBottom: 16 }}>
        <SegmentedControl
          value={sub}
          onChange={setSub}
          options={[{ value: 'flows', label: 'Workflows' }, { value: 'templates', label: 'Templates' }, { value: 'official', label: 'Official' }]}
        />
        <span className="grow" />
        {saveState === 'saving' && <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>Saving…</span>}
        {saveState === 'saved' && <span className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--success)' }}>Saved ✓</span>}
        {saveState === 'error' && <span className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--danger)' }}>Save failed</span>}
      </div>

      {sub === 'templates' && (
        <div className="col gap3">
          <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>Starter workflows you can drop into <b className="strong">{product.name}</b> — each is copied in as a fully editable flow.</p>
          {WF_TEMPLATES.map((tp) => (
            <WfCard key={tp.id} wf={tp} action={
              <Button size="sm" icon="plus" onClick={() => addLibrary(tp, 'added')}>Add</Button>
            } />
          ))}
        </div>
      )}

      {sub === 'official' && (
        <div className="col gap3">
          <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>Workflows <b className="strong">officially published by your company</b> — vetted, standard flows any team can adopt. Add one and it becomes a fully editable copy.</p>
          {WF_OFFICIAL.map((tp) => (
            <WfCard key={tp.id} wf={tp} official action={
              <Button size="sm" icon="plus" onClick={() => addLibrary(tp, 'adopted')}>Use</Button>
            } />
          ))}
        </div>
      )}

      {sub === 'flows' && (
        <>
          <div className="col gap3">
            {wfs.map((wf) => (
              <div key={wf.id} className="wfm-card">
                <div className="row gap2" style={{ alignItems: 'center' }}>
                  <span className="wfm-card__icon"><Icon name={wfIcon(wf.icon)} size={16} /></span>
                  <input
                    className="wfm-name-input"
                    value={wf.name}
                    onChange={(e) => edit((n) => { wfOf(n, wf.id).name = e.target.value; })}
                    onBlur={() => mutate((n) => { const w = wfOf(n, wf.id); w.name = (w.name || '').trim() || 'Workflow'; })}
                  />
                  <Select
                    sm
                    value={wf.type}
                    options={TYPE_OPTS}
                    onChange={(tk) => mutate((n) => { wfOf(n, wf.id).type = tk; })}
                  />
                  <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{wf.stages.length} states</span>
                  <span className="row gap1">
                    <IconButton variant="ghost" size="sm" icon="copy" title="Duplicate"
                      onClick={() => mutate((n) => { n.push({ ...wfCopy(wf), name: `${wf.name} copy` }); })} />
                    <IconButton variant="ghost" size="sm" icon="trash" title="Delete"
                      onClick={() => {
                        if (wfs.length <= 1) { toast('Keep at least one workflow'); return; }
                        mutate((n) => { const i = n.findIndex((x) => x.id === wf.id); n.splice(i, 1); });
                      }} />
                  </span>
                </div>
                <div className="wfm-states">
                  {wf.stages.map((s) => (
                    <span key={s.id} className="wfm-state">
                      <span className="wfm-state__dotwrap">
                        <button
                          type="button"
                          className="wfm-state__dot"
                          style={{ '--wfm-cat': WF_CAT[s.cat] || WF_CAT.active }}
                          title={`State kind: ${WF_CAT_LABEL[s.cat] || 'Active'}`}
                          onClick={(e) => { e.stopPropagation(); setDotMenu(dotMenu === `${wf.id}|${s.id}` ? '' : `${wf.id}|${s.id}`); }}
                        />
                        {dotMenu === `${wf.id}|${s.id}` && (
                          <span className="wfm-state__menu" onClick={(e) => e.stopPropagation()}>
                            {Object.keys(WF_CAT).map((cc) => (
                              <button key={cc} type="button" className="wfm-state__menuitem"
                                onClick={() => { setDotMenu(''); mutate((n) => { const ss = wfOf(n, wf.id).stages.find((x) => x.id === s.id); ss.cat = cc; }); }}>
                                <span className="wfm-state__dot wfm-state__dot--sm" style={{ '--wfm-cat': WF_CAT[cc] }} />{WF_CAT_LABEL[cc]}
                              </button>
                            ))}
                          </span>
                        )}
                      </span>
                      <input
                        className="wfm-state__input"
                        value={s.name}
                        size={Math.max(4, s.name.length)}
                        onChange={(e) => edit((n) => { const ss = wfOf(n, wf.id).stages.find((x) => x.id === s.id); ss.name = e.target.value; })}
                        onBlur={() => mutate((n) => { const ss = wfOf(n, wf.id).stages.find((x) => x.id === s.id); ss.name = (ss.name || '').trim() || 'State'; })}
                      />
                      <button
                        type="button"
                        className="wfm-state__x"
                        title="Remove state"
                        onClick={() => {
                          if (wf.stages.length <= 2) { toast('A workflow needs at least 2 states'); return; }
                          mutate((n) => { const w = wfOf(n, wf.id); const i = w.stages.findIndex((x) => x.id === s.id); w.stages.forEach((x) => { x.next = (x.next || []).filter((nx) => nx !== s.id); }); w.stages.splice(i, 1); wfLin(w.stages); });
                        }}
                      >
                        <Icon name="x" size={11} />
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    className="wfm-state__add"
                    onClick={() => mutate((n) => { const w = wfOf(n, wf.id); w.stages.splice(w.stages.length - 1, 0, wfStage('New state', 'active')); wfLin(w.stages); })}
                  >
                    <Icon name="plus" size={12} /> Add state
                  </button>
                </div>
                <div style={{ marginTop: 12 }}><FlowDiagram wf={wf} /></div>
              </div>
            ))}
          </div>
          <div className="row gap2" style={{ marginTop: 14 }}>
            <Button icon="plus" onClick={() => setSub('templates')}>Add from template</Button>
            <Button icon="plus" onClick={() => mutate((n) => { n.push({ id: rid('wf'), name: 'Custom workflow', type: 'custom', icon: 'share', desc: 'A custom flow.', stages: wfLin([wfStage('To Do', 'todo'), wfStage('In Progress', 'active'), wfStage('Done', 'done')]) }); })}>New workflow</Button>
          </div>
        </>
      )}
    </div>
  );
}
