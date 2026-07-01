// Act task drawer — the full task/sub-bug detail: flow + status, transitions, assignee, dev-hours (with the
// confidence chip), blocked-by, the git panel + Verifying gate (CI / Sentry-window / QA Pass-Fail), the
// recursive sub-bug tree, comments, and the manual incoming-event controls (the OPEN data seam — drive a
// branch/PR/merge/Sentry event by hand until the live producer is wired).
import React, { useEffect, useState, useCallback } from 'react';
import { toast, confirmDialog } from '@/lib/notify';
import Dropdown from '@/components/ui/Dropdown';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { FLOW_META, STATUS_LABEL, PRIORITY_META, ActAvatar, isClosed, childrenOf, fmtDateTime } from './util';
import PeoplePicker from './PeoplePicker';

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
    <div className="act-detail">
      <div className="act-detail-bar">
        <button className="act-detail-back" onClick={onClose}><Ic k="back" size={15} /> Board</button>
        <span className="act-card-ref">{t.human_id || t.task_ref}</span>
        {t.kind === 'subbug' && <span className="act-chip act-chip--bug"><Ic k="bug" size={11} /> sub-bug</span>}
        <span className="act-chip" style={{ color: fm.color, borderColor: fm.color }}>{fm.label}</span>
        <span className={`act-status act-status--${t.status}${canceled ? ' act-status--cancel' : ''}`}>
          {canceled ? 'Canceled' : STATUS_LABEL[t.status]}</span>
      </div>

      <TitleEditor t={t} onChanged={onChanged} />

      {assignOpen && (
        <div className="act-detail-assignbar">
          <div className="act-detail-assignbar-h">
            <span className="act-detail-assignbar-t"><Ic k="user" size={13} /> Assign · best fit — click a teammate to preview their week &amp; overlaps, then assign</span>
            <button className="act-detail-assignbar-x" onClick={() => setAssignOpen(false)} aria-label="Close"><Ic k="x" size={15} /></button>
          </div>
          <PeoplePicker iid={iid} task={t} members={members} current={t.assignee?.id} onPick={pickAssignee} />
        </div>
      )}

      <div className="act-detail-grid">
        <div className="act-detail-main">
          {!canceled && legal.length > 0 && (
            <div className="act-dr-moves">
              {legal.map((to) => (
                <button key={to} className={`act-move${to === 'canceled' ? ' act-move--cancel' : to === 'done' ? ' act-move--done' : ''}`}
                  onClick={() => move(to)}>{to === 'canceled' ? 'Cancel' : `→ ${STATUS_LABEL[to]}`}</button>
              ))}
            </div>
          )}
          {!canceled && <FlagToggles t={t} onChanged={onChanged} />}

          <div className="act-detail-card"><Description t={t} onChanged={onChanged} /></div>

          {t.flow === 'tech' && t.code_analysis && t.code_analysis.status && t.code_analysis.status !== 'none' &&
            <div className="act-detail-card"><CodeAnalysisPanel ca={t.code_analysis} /></div>}
          {t.flow === 'tech' && <div className="act-detail-card"><GitPanel t={t} onChanged={onChanged} /></div>}
          {t.flow === 'tech' && t.status === 'verifying' && <div className="act-detail-card"><VerifyPanel t={t} onChanged={onChanged} /></div>}

          <div className="act-detail-card">
            <Section label={`Sub-bugs${kids.length ? ` · ${kids.length}` : ''}`}>
              <SubBugTree task={t} tasks={tasks} onChanged={onChanged} />
            </Section>
          </div>

          <div className="act-detail-card"><Comments t={t} /></div>
        </div>

        <aside className="act-detail-side">
          <div className="act-detail-props">
            <div className="act-detail-props-h">Details</div>
            <div className="act-detail-prop">
              <span className="act-detail-pk">Assignee</span>
              <button className={`act-detail-assignbtn${assignOpen ? ' on' : ''}`} onClick={() => setAssignOpen((x) => !x)}>
                {t.assignee?.id
                  ? <><ActAvatar person={t.assignee} size={18} /> <span className="act-detail-aname">{(t.assignee.name || '').split(' ')[0]}</span></>
                  : <span className="act-muted">Unassigned</span>}
                <Ic k="chevron" size={12} className={`act-detail-chev${assignOpen ? ' open' : ''}`} />
              </button>
            </div>
            <div className="act-detail-prop"><span className="act-detail-pk">Reporter</span><span className="act-detail-pv">{t.reporter?.name || '—'}</span></div>
            <div className="act-detail-prop"><span className="act-detail-pk">Priority</span>
              <span className="act-detail-pv" style={{ color: pm.color }} title="Inherited from the initiative (read-only)"><Ic k="flag" size={12} fill /> {pm.label}</span></div>
            {t.label && <div className="act-detail-prop"><span className="act-detail-pk">Label</span><span className="act-detail-pv">{t.label}</span></div>}
            {t.version && <div className="act-detail-prop"><span className="act-detail-pk">Version</span><span className="act-detail-pv">{t.version}</span></div>}
          </div>

          <div className="act-detail-props">
            <div className="act-detail-props-h">Estimate</div>
            <DevHours t={t} onChanged={onChanged} />
          </div>

          <div className="act-detail-props">
            <div className="act-detail-props-h">Dependencies</div>
            <BlockedBy t={t} tasks={tasks} onChanged={onChanged} />
          </div>

          <button className="act-del act-del--side" onClick={async () => {
            if (await confirmDialog('Delete this task and its sub-bugs?', { confirmLabel: 'Delete', danger: true })) {
              try { await api.deleteTask(t.id); onChanged(true); } catch (e) { toast(e.message); }
            }
          }}><Ic k="trash" size={14} /> Delete task</button>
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
      <textarea className="act-detail-desc" value={v} placeholder="Add a description — context, goal, acceptance…"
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
    <div className="act-dr-flags">
      <button className={`act-flagtog${flags.includes('blocked') ? ' on' : ''}`} onClick={() => toggle('blocked')}><Ic k="link" size={12} /> Blocked</button>
      <button className={`act-flagtog${flags.includes('blocked_in_progress') ? ' on' : ''}`} onClick={() => toggle('blocked_in_progress')}><Ic k="link" size={12} /> In progress but blocked</button>
    </div>
  );
}

function Section({ label, children }) {
  return <section className="act-dr-sec"><div className="act-dr-seclbl">{label}</div>{children}</section>;
}
function Field({ label, children }) {
  return <div className="act-dr-field"><span className="act-dr-fl">{label}</span><div className="act-dr-fv">{children}</div></div>;
}

// Technical-task code analysis: the grounded issues + the located code (file:line) the agent found, with an
// "analyzing…" state while the background pipeline runs.
function CodeAnalysisPanel({ ca }) {
  if (ca.status === 'analyzing') {
    return (
      <Section label="Code analysis">
        <div className="act-ca-analyzing"><span className="act-ca-spin" />
          {ca.retry_note || 'Analyzing the codebase to locate the work…'}</div>
        {ca.retry_note && <div className="act-ca-wait-sub">The provider is busy — staying idle and retrying automatically until it answers. No action needed.</div>}
      </Section>
    );
  }
  if (ca.status === 'failed') {
    return <Section label="Code analysis"><div className="act-muted">Analysis didn’t complete{ca.error ? ` (${ca.error})` : '.'}</div></Section>;
  }
  const issues = ca.grounded_issues || [];
  const located = ca.located || [];
  return (
    <Section label="Code analysis">
      {issues.length > 0 && (
        <Field label="Grounded issues">
          <ul className="act-ca-issues">{issues.map((g, i) => <li key={i}>{g}</li>)}</ul>
        </Field>
      )}
      {located.length > 0 && (
        <Field label="Located code">
          <div className="act-ca-loc">
            {located.map((l, i) => (
              <div key={i} className="act-ca-locrow">
                <code className="act-ca-file">{l.file}{l.line ? `:${l.line}` : ''}</code>
                {l.symbol ? <span className="act-ca-sym"> · {l.symbol}</span> : null}
                {l.why ? <span className="act-ca-why"> — {l.why}</span> : null}
              </div>
            ))}
          </div>
        </Field>
      )}
      {ca.summary && <Field label="Summary"><div className="act-ca-sum">{ca.summary}</div></Field>}
      {!issues.length && !located.length && !ca.summary && <div className="act-muted">No code located.</div>}
    </Section>
  );
}

function TitleEditor({ t, onChanged }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(t.title);
  useEffect(() => setV(t.title), [t.title, t.id]);
  if (!edit) return <h2 className="act-dr-title" onClick={() => setEdit(true)} title="Click to edit">{t.title}</h2>;
  return (
    <input className="act-dr-titlein" autoFocus value={v} onChange={(e) => setV(e.target.value)}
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
    <div className="act-hours">
      <div className="act-hours-row">
        <button className="act-step" onClick={() => setV((x) => Math.max(0, Number(x) - 1))}>−</button>
        <input className="act-hours-in" type="number" min="0" value={v}
          onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
        <span className="act-hours-u">hours</span>
        <button className="act-step" onClick={() => { setV((x) => Number(x) + 1); }}>+</button>
      </div>
      <div className={`act-hours-meta${meta.overridden ? ' you' : ''}`}>
        {meta.overridden ? 'You set this estimate' : (meta.label || 'Estimate')}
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
    <div className="act-blk">
      <div className="act-blk-chips">
        {(t.blocked_by || []).length === 0 && <span className="act-muted">Nothing blocking this task.</span>}
        {(t.blocked_by || []).map((b) => (
          <span key={b} className="act-blk-chip"><Ic k="link" size={11} /> {refOf(b)} · {titleOf(b).slice(0, 26)}
            <button onClick={() => set((t.blocked_by || []).filter((x) => x !== b))}><Ic k="x" size={11} /></button></span>
        ))}
      </div>
      <Dropdown value="" placeholder="+ Blocked by…" onChange={(id) => id && set([...(t.blocked_by || []), id])}
        options={sibs.map((s) => ({ value: s.id, label: `${s.task_ref} · ${s.title}` }))} />
    </div>
  );
}

function GitPanel({ t, onChanged }) {
  const g = t.git || {};
  const ev = async (kind, payload) => { try { const r = await api.hook(kind, { task_id: t.id, ref: t.task_ref, ...payload }); if (!r.ok) toast(r.reason || 'No match'); onChanged(); } catch (e) { toast(e.message); } };
  return (
    <Section label="Git & auto-state">
      <div className="act-git">
        {g.branch ? <div className="act-git-row"><Ic k="branch" size={13} /> {g.branch}</div>
          : <div className="act-muted">No git activity linked yet. Branch/PR with <b>{t.task_ref}</b> in the name to auto-link.</div>}
        {g.pr_url && <div className="act-git-row"><Ic k="link" size={13} /> PR {g.pr_state}</div>}
      </div>
      <div className="act-seam">
        <span className="act-seam-lbl">Simulate incoming events (data wire — open)</span>
        <div className="act-seam-btns">
          {t.status === 'todo' && <button onClick={() => ev('branch', { branch: `feat/${t.task_ref}` })}>Branch pushed</button>}
          {t.status === 'in_progress' && <button onClick={() => ev('pr_open', { pr_url: '#', pr_number: 1 })}>PR opened</button>}
          {t.status === 'in_review' && <button onClick={() => ev('pr_merge', { merge_sha: 'abc123' })}>PR merged</button>}
          {t.status === 'verifying' && <button className="act-seam-bug" onClick={() => ev('sentry', { title: 'Sentry error', tie: 'time' })}>Sentry fires</button>}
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
      <div className="act-gate">
        <GateRow label="CI" state={ciState === 'unknown' ? 'CI not connected — Sentry-only' : ciState}
          tone={ciState === 'pass' ? 'ok' : ciState === 'fail' ? 'bad' : 'wait'} />
        <GateRow label="Error window" state={g.sentry?.state === 'fired' ? 'errors fired' : g.sentry?.state === 'clean' ? 'clean' : `watching · until ${fmtDateTime(g.window_until)}`}
          tone={g.sentry?.state === 'fired' ? 'bad' : g.sentry?.state === 'clean' ? 'ok' : 'wait'} />
        {g.qa?.required && <GateRow label="QA" state={g.qa.result === 'pass' ? 'passed' : g.qa.result === 'fail' ? 'failed' : 'awaiting tester'}
          tone={g.qa.result === 'pass' ? 'ok' : g.qa.result === 'fail' ? 'bad' : 'wait'} />}
      </div>
      <div className="act-gate-acts">
        <button className="act-gate-pass" onClick={() => run({ ci: 'pass', sentry: 'clean', qa_result: g.qa?.required ? 'pass' : undefined })}>Mark clear → Done</button>
        <button className="act-gate-fail" onClick={() => run({ qa_result: 'fail' })}>QA Fail → bug</button>
        <button className="act-gate-recheck" onClick={() => run({})}>Recheck</button>
      </div>
    </Section>
  );
}
function GateRow({ label, state, tone }) {
  return <div className="act-gate-row"><span className={`act-gate-dot act-gate-dot--${tone}`} /><b>{label}</b><span>{state}</span></div>;
}

function SubBugTree({ task, tasks, onChanged }) {
  const kids = childrenOf(task.id, tasks);
  const fileBug = async () => { try { await api.fileBug(task.id, { reason: 'Reported from the drawer' }); onChanged(); toast('Sub-bug filed — parent bounced.'); } catch (e) { toast(e.message); } };
  return (
    <div className="act-subtree">
      {kids.length === 0 && <span className="act-muted">No sub-bugs. A regression in Verifying auto-files one here.</span>}
      {kids.map((k) => <BugNode key={k.id} node={k} tasks={tasks} depth={0} onChanged={onChanged} />)}
      {task.flow === 'tech' && <button className="act-addbug" onClick={fileBug}><Ic k="bug" size={13} /> File a bug</button>}
    </div>
  );
}
function BugNode({ node, tasks, depth, onChanged }) {
  const kids = childrenOf(node.id, tasks);
  return (
    <div className="act-bugnode" style={{ marginLeft: Math.min(depth, 4) * 14 }}>
      <span className="act-bugnode-row">
        <Ic k="bug" size={12} style={{ color: '#c0492b' }} />
        <span className="act-bugnode-ref">{node.task_ref}</span>
        <span className="act-bugnode-title">{node.title}</span>
        <span className={`act-status act-status--mini act-status--${node.status}`}>{isClosed(node) ? 'Done' : STATUS_LABEL[node.status]}</span>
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
    <Section label="Comments">
      <div className="act-cmts">
        {(list || []).map((c) => (
          <div key={c.id} className={`act-cmt${c.system ? ' act-cmt--sys' : ''}`}>
            <span className="act-cmt-author">{c.author?.name || 'Act'}</span>
            <span className="act-cmt-body">{c.body}</span>
          </div>
        ))}
        {list && list.length === 0 && <span className="act-muted">No comments yet.</span>}
      </div>
      <div className="act-cmt-add">
        <input value={v} onChange={(e) => setV(e.target.value)} placeholder="Add a comment…"
          onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button onClick={add}><Ic k="arrowR" size={14} /></button>
      </div>
    </Section>
  );
}
