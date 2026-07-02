'use client';
// Act task drawer — re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only
// presentation swapped). Adopts app3's ticket design language: `.tkt` grid, `.tkt-card`/`.tkt-sec`
// sections, `.tkt-props`/`.tkt-prop`/`.tkt-edit` detail rail, `.tkt-flow`, `.tkt-act` activity, and
// atmos primitives (Button/IconButton/Chip/Avatar/Menu/DatePicker). Scoped under `.atmos-ui`.
//
// The full task/sub-bug detail: transitions + status, assignee (inline fit-ranked PeoplePicker),
// dev-hours (with the confidence chip), blocked-by, the git panel + Verifying gate (CI / Sentry-window /
// QA Pass-Fail), the recursive sub-bug tree, comments, and the manual incoming-event controls (the OPEN
// data seam — drive a branch/PR/merge/Sentry event by hand until the live producer is wired).
import React, { useEffect, useState, useCallback } from 'react';
import { toast, confirmDialog } from '@/lib/notify';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { FLOW_META, STATUS_LABEL, PRIORITY_META, ActAvatar, isClosed, childrenOf, fmtDateTime } from './util';
import PeoplePicker from './PeoplePicker';
import { Button, IconButton, Chip, Icon, Select } from '@/components/atmos-ui';

const LEGAL = {
  tech: { todo: ['in_progress', 'canceled'], in_progress: ['in_review', 'todo', 'canceled'],
    in_review: ['merged', 'in_progress', 'canceled'], merged: ['verifying'], verifying: ['done', 'in_progress'], done: ['verifying'] },
  nontech: { todo: ['in_progress', 'canceled'], in_progress: ['done', 'todo', 'canceled'], done: ['in_progress'] },
  design: { todo: ['in_progress', 'canceled'], in_progress: ['in_review', 'todo', 'canceled'],
    in_review: ['approved', 'in_progress', 'canceled'], approved: ['done', 'in_review'], done: ['approved'] },
};

export default function TaskDrawer({ iid, task, tasks, members, onClose, onChanged }) {
  const t = task;
  const fm = FLOW_META[t.flow] || FLOW_META.tech;
  const pm = PRIORITY_META[t.priority] || PRIORITY_META.medium;
  const kids = childrenOf(t.id, tasks);
  const legal = (LEGAL[t.flow] || LEGAL.tech)[t.status] || [];
  const canceled = (t.cross_flags || []).includes('canceled');
  const [assignOpen, setAssignOpen] = useState(false);

  const move = async (to) => {
    if (to === 'canceled') {
      const ok = await confirmDialog('Cancel this task?', { confirmLabel: 'Cancel task', danger: true });
      if (!ok) return;
    }
    try {
      const r = await api.transitionTask(t.id, to);
      if (!r.ok) { toast((r.events || []).map((e) => e.reason).filter(Boolean)[0] || 'That move isn’t allowed.'); }
      onChanged();
    } catch (e) { toast(e.message); }
  };

  // Assign from the INLINE fit-ranked PeoplePicker (role-fit + real schedule/overlap) — not a plain dropdown.
  const pickAssignee = async (c) => {
    try { await api.updateTask(t.id, { assignee: c ? { id: c.id, name: c.name, email: c.email, avatar: c.avatar } : {} }); setAssignOpen(false); onChanged(); }
    catch (e) { toast(e.message); }
  };

  return (
    <div >
      <div >
        <Button variant="ghost" size="sm" icon="chevLeft" onClick={onClose}>Board</Button>
        <span  >{t.human_id || t.task_ref}</span>
        {t.kind === 'subbug' && <span  ><Ic k="bug" size={11} /> SUB-BUG</span>}
        <span  >{fm.label}</span>
        <span  />
        <span >
          <span   />
          {canceled ? 'Canceled' : STATUS_LABEL[t.status]}
        </span>
      </div>

      <TitleEditor t={t} onChanged={onChanged} />

      {assignOpen && (
        <div  >
          <div >
            <div  >
              <div ><Ic k="user" size={12} /> Assign · best fit</div>
              <IconButton variant="ghost" size="sm" icon="x" aria-label="Close" onClick={() => setAssignOpen(false)} />
            </div>
            <p  >
              Click a teammate to preview their week &amp; overlaps, then assign.
            </p>
            <PeoplePicker iid={iid} task={t} members={members} current={t.assignee?.id} onPick={pickAssignee} />
          </div>
        </div>
      )}

      <div >
        <div >
          {!canceled && legal.length > 0 && (
            <div  >
              {legal.map((to) => (
                <Button
                  key={to}
                  size="sm"
                  variant={to === 'done' ? 'accent' : to === 'canceled' ? 'ghost' : 'default'}
                  icon={to === 'canceled' ? undefined : 'arrowR'}
                  onClick={() => move(to)}
                >
                  {to === 'canceled' ? 'Cancel' : STATUS_LABEL[to]}
                </Button>
              ))}
            </div>
          )}
          {!canceled && <FlagToggles t={t} onChanged={onChanged} />}

          <div ><Description t={t} onChanged={onChanged} /></div>

          {t.flow === 'tech' && t.code_analysis && t.code_analysis.status && t.code_analysis.status !== 'none' &&
            <div ><CodeAnalysisPanel ca={t.code_analysis} /></div>}
          {t.flow === 'tech' && <div ><GitPanel t={t} onChanged={onChanged} /></div>}
          {t.flow === 'tech' && t.status === 'verifying' && <div ><VerifyPanel t={t} onChanged={onChanged} /></div>}

          <div >
            <Section label={`Sub-bugs${kids.length ? ` · ${kids.length}` : ''}`}>
              <SubBugTree task={t} tasks={tasks} onChanged={onChanged} />
            </Section>
          </div>

          <div ><Comments t={t} /></div>
        </div>

        <aside >
          <div >
            <div >Details</div>
            <div >
              <span ><Ic k="user" size={13} /> Assignee</span>
              <span >
                <button  onClick={() => setAssignOpen((x) => !x)}>
                  {t.assignee?.id
                    ? <><ActAvatar person={t.assignee} size={18} /> <span>{(t.assignee.name || '').split(' ')[0]}</span></>
                    : <span >Unassigned</span>}
                  <Icon name="chevDown" size={11} />
                </button>
              </span>
            </div>
            <div >
              <span ><Ic k="edit" size={13} /> Reporter</span>
              <span >{t.reporter?.name || <span >—</span>}</span>
            </div>
            <div >
              <span ><Ic k="flag" size={13} /> Priority</span>
              <span   title="Inherited from the initiative (read-only)">
                <span   /> {pm.label}
              </span>
            </div>
            {t.label && (
              <div >
                <span ><Ic k="dot" size={13} /> Label</span>
                <span ><span >{t.label}</span></span>
              </div>
            )}
            {t.version && (
              <div >
                <span ><Ic k="dot" size={13} /> Version</span>
                <span ><span >{t.version}</span></span>
              </div>
            )}
          </div>

          <div  >
            <div >Estimate</div>
            <DevHours t={t} onChanged={onChanged} />
          </div>

          <div  >
            <div >Dependencies</div>
            <BlockedBy t={t} tasks={tasks} onChanged={onChanged} />
          </div>

          <div >
            <Button
              size="sm"
              variant="danger"
              icon="trash"
              
              onClick={async () => {
                if (await confirmDialog('Delete this task and its sub-bugs?', { confirmLabel: 'Delete', danger: true })) {
                  try { await api.deleteTask(t.id); onChanged(true); } catch (e) { toast(e.message); }
                }
              }}
            >Delete task</Button>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Description({ t, onChanged }) {
  const [v, setV] = useState(t.description || '');
  useEffect(() => setV(t.description || ''), [t.description, t.id]);
  const save = async () => {
    if ((v || '') !== (t.description || '')) {
      try { await api.updateTask(t.id, { description: v }); onChanged(); } catch (e) { toast(e.message); }
    }
  };
  return (
    <Section label="Description">
      <textarea  value={v} placeholder="Add a description — context, goal, acceptance…"
        onChange={(e) => setV(e.target.value)} onBlur={save} />
    </Section>
  );
}

function FlagToggles({ t, onChanged }) {
  const flags = t.cross_flags || [];
  const toggle = async (flag) => {
    const next = flags.includes(flag) ? flags.filter((f) => f !== flag) : [...flags.filter((f) => f !== 'blocked' && f !== 'blocked_in_progress'), flag];
    try { await api.updateTask(t.id, { cross_flags: next }); onChanged(); } catch (e) { toast(e.message); }
  };
  return (
    <div  >
      <Button size="sm" variant={flags.includes('blocked') ? 'primary' : 'default'} icon="link" onClick={() => toggle('blocked')}>Blocked</Button>
      <Button size="sm" variant={flags.includes('blocked_in_progress') ? 'primary' : 'default'} icon="link" onClick={() => toggle('blocked_in_progress')}>In progress but blocked</Button>
    </div>
  );
}

function Section({ label, children }) {
  return <section ><div >{label}</div>{children}</section>;
}

// Technical-task code analysis: the grounded issues + the located code (file:line) the agent found, with an
// "analyzing…" state while the background pipeline runs.
function CodeAnalysisPanel({ ca }) {
  if (ca.status === 'analyzing') {
    return (
      <Section label="Code analysis">
        <div  >
          <Ic k="rings" size={14} />
          {ca.retry_note || 'Analyzing the codebase to locate the work…'}
        </div>
        {ca.retry_note && <div  >The provider is busy — staying idle and retrying automatically until it answers. No action needed.</div>}
      </Section>
    );
  }
  if (ca.status === 'failed') {
    return <Section label="Code analysis"><div  >Analysis didn’t complete{ca.error ? ` (${ca.error})` : '.'}</div></Section>;
  }
  const issues = ca.grounded_issues || [];
  const located = ca.located || [];
  return (
    <Section label="Code analysis">
      {issues.length > 0 && (
        <div >
          <div  >Grounded issues</div>
          <ul >{issues.map((g, i) => <li key={i}>{g}</li>)}</ul>
        </div>
      )}
      {located.length > 0 && (
        <div >
          <div  >Located code</div>
          <div >
            {located.map((l, i) => (
              <div key={i}  >
                <code >{l.file}{l.line ? `:${l.line}` : ''}</code>
                {l.symbol ? <span > · {l.symbol}</span> : null}
                {l.why ? <span > — {l.why}</span> : null}
              </div>
            ))}
          </div>
        </div>
      )}
      {ca.summary && (
        <div >
          <div  >Summary</div>
          <div >{ca.summary}</div>
        </div>
      )}
      {!issues.length && !located.length && !ca.summary && <div  >No code located.</div>}
    </Section>
  );
}

function TitleEditor({ t, onChanged }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(t.title);
  useEffect(() => setV(t.title), [t.title, t.id]);
  if (!edit) return <h2  onClick={() => setEdit(true)} title="Click to edit" >{t.title}</h2>;
  return (
    <input  autoFocus value={v} onChange={(e) => setV(e.target.value)}
      onBlur={async () => { setEdit(false); if (v.trim() && v !== t.title) { try { await api.updateTask(t.id, { title: v }); onChanged(); } catch { /* */ } } }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { setV(t.title); setEdit(false); } }} />
  );
}

function DevHours({ t, onChanged }) {
  const [v, setV] = useState(t.dev_hours || 0);
  useEffect(() => setV(t.dev_hours || 0), [t.dev_hours, t.id]);
  const meta = t.dev_hours_meta || {};
  const save = async () => { if (Number(v) !== t.dev_hours) { try { await api.updateTask(t.id, { dev_hours: Number(v) }); onChanged(); } catch (e) { toast(e.message); } } };
  return (
    <div >
      <div  >
        <IconButton variant="ghost" size="sm" icon="collapse" aria-label="Decrease" onClick={() => setV((x) => Math.max(0, Number(x) - 1))} />
        <input  type="number" min="0" value={v} 
          onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
        <span  >hours</span>
        <IconButton variant="ghost" size="sm" icon="plus" aria-label="Increase" onClick={() => { setV((x) => Number(x) + 1); }} />
      </div>
      <div  >
        {meta.overridden ? 'YOU SET THIS ESTIMATE' : (meta.label || 'ESTIMATE')}
      </div>
    </div>
  );
}

function BlockedBy({ t, tasks, onChanged }) {
  const sibs = tasks.filter((x) => x.id !== t.id && !(x.blocked_by || []).includes(t.id));
  const set = async (list) => { try { await api.setBlockedBy(t.id, list); onChanged(); } catch (e) { toast(e.message); } };
  const refOf = (id) => (tasks.find((x) => x.id === id) || {}).task_ref || id.slice(-5);
  const titleOf = (id) => (tasks.find((x) => x.id === id) || {}).title || '(external task)';
  return (
    <div >
      <div  >
        {(t.blocked_by || []).length === 0 && <span  >Nothing blocking this task.</span>}
        {(t.blocked_by || []).map((b) => (
          <Chip key={b} mono onClose={() => set((t.blocked_by || []).filter((x) => x !== b))}>
            <Ic k="link" size={11} /> {refOf(b)} · {titleOf(b).slice(0, 26)}
          </Chip>
        ))}
      </div>
      <Select value="" placeholder="+ Blocked by…" search onChange={(id) => id && set([...(t.blocked_by || []), id])}
        options={sibs.map((s) => ({ value: s.id, label: `${s.task_ref} · ${s.title}`, icon: 'flag' }))} />
    </div>
  );
}

function GitPanel({ t, onChanged }) {
  const g = t.git || {};
  const ev = async (kind, payload) => { try { const r = await api.hook(kind, { task_id: t.id, ref: t.task_ref, ...payload }); if (!r.ok) toast(r.reason || 'No match'); onChanged(); } catch (e) { toast(e.message); } };
  return (
    <Section label="Git & auto-state">
      <div  >
        {g.branch
          ? <div ><span ><Ic k="branch" size={12} /> Branch</span><div ><span ><span   />{g.branch}</span></div></div>
          : <div  >No git activity linked yet. Branch/PR with <b >{t.task_ref}</b> in the name to auto-link.</div>}
        {g.pr_url && <div ><span ><Ic k="link" size={12} /> Pull request</span><div ><span >PR {g.pr_state}</span></div></div>}
      </div>
      <div >
        <div  >Simulate incoming events (data wire — open)</div>
        <div  >
          {t.status === 'todo' && <Button size="sm" onClick={() => ev('branch', { branch: `feat/${t.task_ref}` })}>Branch pushed</Button>}
          {t.status === 'in_progress' && <Button size="sm" onClick={() => ev('pr_open', { pr_url: '#', pr_number: 1 })}>PR opened</Button>}
          {t.status === 'in_review' && <Button size="sm" onClick={() => ev('pr_merge', { merge_sha: 'abc123' })}>PR merged</Button>}
          {t.status === 'verifying' && <Button size="sm" variant="danger" onClick={() => ev('sentry', { title: 'Sentry error', tie: 'time' })}>Sentry fires</Button>}
        </div>
      </div>
    </Section>
  );
}

function VerifyPanel({ t, onChanged }) {
  const g = t.gate || {};
  const run = async (body) => { try { await api.verifyTask(t.id, body); onChanged(); } catch (e) { toast(e.message); } };
  const ciState = g.ci?.state || 'unknown';
  return (
    <Section label="Verifying gate">
      <div  >
        <GateRow label="CI" state={ciState === 'unknown' ? 'CI not connected — Sentry-only' : ciState}
          tone={ciState === 'pass' ? 'ok' : ciState === 'fail' ? 'bad' : 'wait'} />
        <GateRow label="Error window" state={g.sentry?.state === 'fired' ? 'errors fired' : g.sentry?.state === 'clean' ? 'clean' : `watching · until ${fmtDateTime(g.window_until)}`}
          tone={g.sentry?.state === 'fired' ? 'bad' : g.sentry?.state === 'clean' ? 'ok' : 'wait'} />
        {g.qa?.required && <GateRow label="QA" state={g.qa.result === 'pass' ? 'passed' : g.qa.result === 'fail' ? 'failed' : 'awaiting tester'}
          tone={g.qa.result === 'pass' ? 'ok' : g.qa.result === 'fail' ? 'bad' : 'wait'} />}
      </div>
      <div  >
        <Button size="sm" variant="accent" icon="check" onClick={() => run({ ci: 'pass', sentry: 'clean', qa_result: g.qa?.required ? 'pass' : undefined })}>Mark clear → Done</Button>
        <Button size="sm" variant="danger" icon="flag" onClick={() => run({ qa_result: 'fail' })}>QA Fail → bug</Button>
        <Button size="sm" icon="refresh" onClick={() => run({})}>Recheck</Button>
      </div>
    </Section>
  );
}
function GateRow({ label, state, tone }) {
  const c = tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : 'var(--warn)';
  return (
    <div  >
      <span   />
      <b  >{label}</b>
      <span  >{state}</span>
    </div>
  );
}

function SubBugTree({ task, tasks, onChanged }) {
  const kids = childrenOf(task.id, tasks);
  const fileBug = async () => { try { await api.fileBug(task.id, { reason: 'Reported from the drawer' }); onChanged(); toast('Sub-bug filed — parent bounced.'); } catch (e) { toast(e.message); } };
  return (
    <div >
      {kids.length === 0 && <span  >No sub-bugs. A regression in Verifying auto-files one here.</span>}
      {kids.map((k) => <BugNode key={k.id} node={k} tasks={tasks} depth={0} onChanged={onChanged} />)}
      {task.flow === 'tech' && <div ><Button size="sm" variant="ghost" icon={<Ic k="bug" size={13} />} onClick={fileBug}>File a bug</Button></div>}
    </div>
  );
}
function BugNode({ node, tasks, depth, onChanged }) {
  const kids = childrenOf(node.id, tasks);
  return (
    <div >
      <span >
        <span ><Ic k="bug" size={12} /></span>
        <span  >{node.task_ref}</span>
        <span >{node.title}</span>
        <span >{isClosed(node) ? 'Done' : STATUS_LABEL[node.status]}</span>
        {node.assignee?.id && <ActAvatar person={node.assignee} size={15} />}
      </span>
      {kids.map((k) => <BugNode key={k.id} node={k} tasks={tasks} depth={depth + 1} onChanged={onChanged} />)}
    </div>
  );
}

function Comments({ t }) {
  const [list, setList] = useState(null);
  const [v, setV] = useState('');
  const load = useCallback(() => { api.listComments(t.id).then((r) => setList(r.comments || [])).catch(() => setList([])); }, [t.id]);
  useEffect(() => { load(); }, [load]);
  const add = async () => { if (!v.trim()) return; try { await api.addComment(t.id, v); setV(''); load(); } catch (e) { toast(e.message); } };
  return (
    <>
      <div >Activity</div>
      <div >
        {(list || []).map((c) => (
          <div key={c.id} >
            <span >{c.author?.name ? <ActAvatar person={c.author} size={22} /> : <ActAvatar person={{ name: 'Act' }} size={22} />}</span>
            <div ><b >{c.author?.name || 'Act'}</b> {c.body}</div>
          </div>
        ))}
        {list && list.length === 0 && <span  >No comments yet.</span>}
      </div>
      <div >
        <input  value={v} onChange={(e) => setV(e.target.value)} placeholder="Add a comment…"
          onKeyDown={(e) => e.key === 'Enter' && add()} />
        <Button size="sm" variant="accent" icon="arrowR" onClick={add}>Send</Button>
      </div>
    </>
  );
}
