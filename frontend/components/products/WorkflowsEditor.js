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
import { toast, confirmDialog } from '@/lib/notify';
import { SegmentedControl, Button, IconButton, Select, Chip, Icon } from '@/components/atmos-ui';
import WorkflowCanvas from './WorkflowCanvas';
import './workflows.css';

export const WF_TYPE = {
  tech:    { label: 'Engineering', short: 'Tech',     color: 'var(--info)' },
  design:  { label: 'Design',      short: 'Design',   color: 'var(--text-2)' },
  nontech: { label: 'Non-tech',    short: 'Non-tech', color: 'var(--success)' },
  bug:     { label: 'Bug',         short: 'Bug',      color: 'var(--danger)' },
  custom:  { label: 'Custom',      short: 'Custom',   color: 'var(--warn)' },
};
const WF_CAT = { todo: 'var(--text-3)', active: 'var(--accent)', done: 'var(--success)' };
const rid = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}`;
const wfCopy = (tp) => {
  const map = {};
  const stages = (tp.stages || []).map((s) => {
    const ns = { id: rid('st'), name: s.name, cat: s.cat, role: s.role || '', x: s.x, y: s.y, next: [] };
    map[s.id] = ns.id; return ns;
  });
  const srcEdges = (tp.transitions && tp.transitions.length)
    ? tp.transitions
    : (tp.stages || []).flatMap((s) => (s.next || []).map((d) => ({ src: s.id, dst: d })));
  const transitions = [];
  srcEdges.forEach((e) => { const src = map[e.src], dst = map[e.dst]; if (src && dst) transitions.push({ id: `${src}__${dst}`, src, dst }); });
  stages.forEach((ns) => { ns.next = transitions.filter((e) => e.src === ns.id).map((e) => e.dst); });
  const initial = map[tp.initial] || (stages[0] && stages[0].id) || '';
  // a duplicate is a CUSTOM workflow — the tech tag is reserved for the locked official Engineering, so a
  // copy of it becomes a custom flow (the user can re-tag it Design/Content/Bug to swap that board).
  const type = (tp.type === 'tech') ? 'custom' : tp.type;
  const tag = (tp.type === 'tech') ? (tp.name || 'Custom') : (tp.tag || tp.name);
  return { id: rid('wf'), name: tp.name, type, tag, icon: tp.icon, desc: tp.desc,
    official: false, active: true, initial, stages, transitions };
};

/* a brand-new workflow — one node, ready for the canvas. */
const newBlankWf = () => {
  const sid = rid('st');
  return {
    id: rid('wf'), name: 'New workflow', type: 'custom', tag: 'New workflow', icon: 'share',
    desc: 'A custom flow.', official: false, active: true, initial: sid,
    stages: [{ id: sid, name: 'To Do', cat: 'todo', role: 'start', x: 90, y: 150, next: [] }],
    transitions: [],
  };
};
const st0 = (id, name, cat, nxt) => ({ id, name, cat, next: nxt || [] });
const linT = (stages) => { stages.forEach((s, i) => { s.next = i < stages.length - 1 ? [stages[i + 1].id] : []; }); return stages; };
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

// the four BUILT-IN tags are AI-populated + exclusive (exactly one active each — the official or a custom
// replacement). Any other tag (type 'custom') is a MANUAL board — the AI never generates tasks onto it.
const BUILTIN_TAGS = ['tech', 'design', 'nontech', 'bug'];
const isBuiltinTag = (w) => BUILTIN_TAGS.includes((w.type || '').toLowerCase());
// the OFFICIAL Engineering (tech) workflow is LOCKED — the git → PR → merge → Verifying-gate → auto-bug +
// Sentry engine is hardwired to its exact states, so it can't be edited or deleted. Everything else —
// including a user's own custom tech workflow — is fully editable/dynamic.
const isLocked = (w) => !!w.official && (w.type || '').toLowerCase() === 'tech';
const _bindKey = (w) => (isBuiltinTag(w) ? (w.type || '').toLowerCase() : `custom:${(w.tag || w.id || '').toLowerCase()}`);
const tagLabelOf = (w) => (WF_TYPE[w.type] || {}).label || w.tag || w.type;

export default function WorkflowsEditor({ product, onProductUpdated }) {
  const [wfs, setWfs] = useState(() => JSON.parse(JSON.stringify(product.workflows || [])));
  const [sub, setSub] = useState('flows');       // flows | official
  const [editing, setEditing] = useState(null);  // wf id open in the drag-to-connect canvas
  const [saveState, setSaveState] = useState(''); // '' | saving | saved | error
  useEffect(() => { setWfs(JSON.parse(JSON.stringify(product.workflows || []))); }, [product.id]); // eslint-disable-line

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

  const addLibrary = (tp) => { const copy = wfCopy(tp); mutate((next) => next.push(copy)); toast(`${tp.name} added — edit it on the canvas`, { type: 'success' }); setSub('flows'); setEditing(copy.id); };
  const createNew = () => { const w = newBlankWf(); mutate((next) => next.push(w)); setEditing(w.id); };
  /* the canvas hands back the whole edited workflow → swap it into the set + persist. */
  const onCanvasChange = (nextWf) => mutate((n) => { const i = n.findIndex((x) => x.id === nextWf.id); if (i >= 0) n[i] = nextWf; else n.push(nextWf); });
  /* SWAP — make THIS workflow the ACTIVE one for its tag; the others sharing the tag go inactive.
     For a BUILT-IN tag (Engineering/Design/Content/Bug) this REPLACES the official board and re-routes AI-
     generated tasks, so we confirm first. A custom tag is its own board — no replacement, just activate. */
  const applyActive = (wf) => mutate((n) => {
    const target = wfOf(n, wf.id); if (!target) return;
    const tk = _bindKey(target);
    n.forEach((w) => { if (_bindKey(w) === tk) w.active = (w.id === wf.id); });
    toast(`“${target.name}” is now the active ${tagLabelOf(target)} workflow`, { type: 'success' });
  });
  const setActive = async (wf) => {
    if ((wf.type || '').toLowerCase() === 'tech') {
      toast('Engineering is the protected git/Sentry flow — it can’t be swapped. Use Content, Design or Bug triage.', { type: 'warn' });
      return;
    }
    if (isBuiltinTag(wf)) {
      const label = tagLabelOf(wf);
      const prev = wfs.find((w) => w.id !== wf.id && _bindKey(w) === _bindKey(wf) && w.active !== false);
      const ok = await confirmDialog(
        `New ${label} tasks — including ones the AI generates from an investigation — will flow through “${wf.name}”, `
        + `and existing ${label} tasks are remapped onto it.${prev ? ` This replaces “${prev.name}”, which stays saved so you can switch back anytime.` : ''}`,
        { title: `Make “${wf.name}” the active ${label} workflow?`, confirmLabel: 'Make active' },
      );
      if (!ok) return;
    }
    applyActive(wf);
  };

  // custom workflows can be tagged Design / Content / Bug / Custom only — the Engineering (tech) tag is
  // RESERVED for the locked official Engineering (its git/Sentry/auto-bug engine can't be user-driven).
  const TYPE_OPTS = ['design', 'nontech', 'bug', 'custom'].map((tk) => ({ value: tk, label: WF_TYPE[tk].label, dot: WF_TYPE[tk].color }));
  const editingWf = editing ? wfOf(wfs, editing) : null;

  return (
    <div className="wfm">
      {editingWf && <WorkflowCanvas workflow={editingWf} official={isLocked(editingWf)} onChange={onCanvasChange} onClose={() => setEditing(null)} />}
      <div className="row gap3" style={{ alignItems: 'center', marginBottom: 16 }}>
        <SegmentedControl
          value={sub}
          onChange={setSub}
          options={[{ value: 'flows', label: 'Workflows' }, { value: 'official', label: 'Official' }]}
        />
        <span className="grow" />
        {saveState === 'saving' && <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>Saving…</span>}
        {saveState === 'saved' && <span className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--success)' }}>Saved ✓</span>}
        {saveState === 'error' && <span className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--danger)' }}>Save failed</span>}
      </div>

      {sub === 'official' && (
        <div className="col gap3">
          <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>Workflows <b className="strong">officially published by your company</b> — vetted, standard flows any team can adopt. Use one and it becomes a fully editable copy on the canvas.</p>
          {WF_OFFICIAL.map((tp) => (
            <WfCard key={tp.id} wf={tp} official action={
              <Button size="sm" icon="plus" onClick={() => addLibrary(tp)}>Use</Button>
            } />
          ))}
        </div>
      )}

      {sub === 'flows' && (
        <>
          <p className="faint" style={{ fontSize: 'var(--t-sm)', marginBottom: 12 }}>
            A workflow is the set of rules a task’s status flows through — its states become the board columns, its arrows the allowed moves. <b className="strong">Engineering is fixed</b> (its git → Sentry → auto-bug engine can’t change). <b className="strong">Design, Content and Bug</b> can be replaced with a custom workflow — <b className="strong">Set active</b> and the Act board follows its flow, with the AI routing its generated tasks there. A <b className="strong">custom tag</b> is a manual board — you add tasks yourself.
          </p>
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
                  {isLocked(wf)
                    ? <Chip mono>{WF_TYPE.tech.label}</Chip>
                    : (
                      <Select
                        sm
                        value={['design', 'nontech', 'bug', 'custom'].includes(wf.type) ? wf.type : 'custom'}
                        options={TYPE_OPTS}
                        onChange={(tk) => mutate((n) => { const w = wfOf(n, wf.id); w.type = tk; if (['design', 'nontech', 'bug'].includes(tk)) w.tag = WF_TYPE[tk].label; })}
                      />
                    )}
                  <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{(wf.stages || []).length} states</span>
                  {isBuiltinTag(wf)
                    ? <Chip mono>{tagLabelOf(wf)} · AI</Chip>
                    : <Chip mono>Manual</Chip>}
                  {/* Engineering (tech) is never swappable — only Content/Design/Bug (& custom tags) can be set active */}
                  {wf.active
                    ? <Chip mono accent><Icon name="check" size={11} /> Active</Chip>
                    : (isBuiltinTag(wf) && (wf.type || '').toLowerCase() !== 'tech')
                      ? <Button size="sm" variant="ghost" onClick={() => setActive(wf)}>Set active</Button>
                      : null}
                  {isLocked(wf)
                    ? <Chip mono><Icon name="lock" size={10} /> Locked</Chip>
                    : wf.official ? <Chip mono>Predefined</Chip> : null}
                  <span className="grow" />
                  <span className="row gap1">
                    <Button size="sm" icon={isLocked(wf) ? 'eye' : 'edit'} onClick={() => setEditing(wf.id)}>{isLocked(wf) ? 'View' : 'Edit'}</Button>
                    <IconButton variant="ghost" size="sm" icon="copy" title={isLocked(wf) ? 'Duplicate to a custom, editable copy' : 'Duplicate'}
                      onClick={() => { const c = { ...wfCopy(wf), name: `${wf.name} copy`, active: false }; mutate((n) => n.push(c)); toast(`“${wf.name}” copied — edit the copy on the canvas`, { type: 'success' }); setEditing(c.id); }} />
                    {/* the Engineering (tech) official is locked; every other workflow is deletable except the
                        always-present predefined defaults (Design/Content/Bug) */}
                    {!wf.official && (
                      <IconButton variant="ghost" size="sm" icon="trash" title="Delete"
                        onClick={() => {
                          if ((wfs.filter((x) => !x.official)).length <= 0) { toast('Nothing to delete'); return; }
                          mutate((n) => { const i = n.findIndex((x) => x.id === wf.id); n.splice(i, 1); });
                        }} />
                    )}
                  </span>
                </div>
                <p className="faint" style={{ fontSize: 'var(--t-xs)', margin: '8px 0 0', display: 'flex', gap: 5, alignItems: 'center' }}>
                  <Icon name={isLocked(wf) ? 'lock' : 'info'} size={11} />
                  {isLocked(wf)
                    ? 'Locked — the git → PR → merge → Verifying gate → auto-bug + Sentry engine is wired to these exact states, so Engineering can’t be edited or deleted. Duplicate it to build an editable custom flow.'
                    : (wf.type || '').toLowerCase() === 'tech'
                      ? 'Engineering is the protected git/Sentry flow and can’t be replaced — a tech-tagged workflow won’t govern engineering tasks. Retag it Content, Design or Bug to use it as a board.'
                      : !isBuiltinTag(wf)
                        ? 'Manual board — add tasks yourself; the AI won’t generate tasks here. Tag it Design/Content/Bug + Set active to have it govern that team’s board.'
                        : wf.active
                          ? `Editable — AI-generated ${tagLabelOf(wf)} tasks land on this board, and it’s the one shown in Act.`
                          : `Editable — Set active to make this the ${tagLabelOf(wf)} board; AI ${tagLabelOf(wf)} tasks route here.`}
                </p>
                <div onClick={() => setEditing(wf.id)} role="button" tabIndex={0} title="Open the canvas editor" style={{ marginTop: 12, cursor: 'pointer' }}>
                  <FlowDiagram wf={wf} />
                </div>
              </div>
            ))}
          </div>
          <div className="row gap2" style={{ marginTop: 14 }}>
            <Button icon="plus" variant="accent" onClick={createNew}>New workflow</Button>
          </div>
        </>
      )}
    </div>
  );
}
