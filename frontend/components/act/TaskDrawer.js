'use client';
/* ============================================================================
   TASK DETAIL — the Act `.tkt` ticket page for a single task / sub-bug.
   Pixel-faithful port of the atmos-react reference `TicketDetail.tsx` onto our
   REAL backend (actApi) — same `.tkt` / `.tkt-grid` markup + act.css `.tkt-*`
   classes so the ticket looks identical wherever it's opened.

   LEFT (.tkt-main):
     • blocked-by .tkt-banner (only when the task is blocked)
     • .tkt-card #1 — labelled sections, each an eyebrow + textarea:
         OVERVIEW · AI (Generate with AI) · DESCRIPTION · ACCEPTANCE CRITERIA ·
         TECHNICAL DETAILS (tech tasks only) · ATTACHMENTS
     • .tkt-card #2 — SUB-TASKS & BUGS (real child tasks; "File a bug")
     • .tkt-activity — ACTIVITY (comment thread + add)

   RIGHT (.tkt-side, sticky): .tkt-props "Details" with .tkt-prop rows —
     Stage · Assignee (inline fit-ranked PeoplePicker) · Reporter ·
     Workflow · type · Priority · Estimate · Due · Blocked by · Labels —
     then the DEVELOPMENT rail (tech tasks) and a "Move to <next>" primary
     button + "Cancel task".

   Every control is wired to actApi: Stage/Move → transitionTask; Assignee →
   updateTask({assignee}); Estimate/Due/Labels → updateTask; Blocked by →
   setBlockedBy; comments → listComments/addComment; File a bug → opens the
   CreateTaskModal form (kind='bug', parented to this task) → createTasks;
   Cancel → transitionTask('canceled'); Description/Overview/Acceptance/Technical
   → updateTask (fields the backend doesn't persist are best-effort/local).

   NO setState during render: every setX runs in a handler or the t.id-keyed
   resync effect. Export signature is FIXED — ActTab imports this unchanged.
   ============================================================================ */
import React, { useEffect, useState, useCallback } from 'react';
import { toast, confirmDialog } from '@/lib/notify';
import { Ic } from './icons';
import api from '@/lib/actApi';
import {
  FLOW_META, FLOW_COLUMNS, STATUS_LABEL, PRIORITY_META, ActAvatar,
  isClosed, childrenOf, fmtDateTime,
} from './util';
import { Icon, useMenu, useDatePicker } from '@/components/atmos-ui';
import CreateTaskModal from './CreateTaskModal';

/* legal transitions per flow+status (the target statuses reachable from here). */
const LEGAL = {
  tech: {
    todo: ['in_progress', 'canceled'], in_progress: ['in_review', 'todo', 'canceled'],
    in_review: ['merged', 'in_progress', 'canceled'], merged: ['verifying'],
    verifying: ['done', 'in_progress'], done: ['verifying'],
  },
  nontech: {
    todo: ['in_progress', 'canceled'], in_progress: ['done', 'todo', 'canceled'], done: ['in_progress'],
  },
  design: {
    todo: ['in_progress', 'canceled'], in_progress: ['in_review', 'todo', 'canceled'],
    in_review: ['approved', 'in_progress', 'canceled'], approved: ['done', 'in_review'], done: ['approved'],
  },
};

/* columns that advance automatically off incoming git / Sentry signals. */
const AUTO = { tech: new Set(['in_progress', 'in_review', 'merged']) };

/* label pool offered by the ticket rail's Labels dropdown. */
const LABEL_POOL = ['checkout', 'caching', 'mobile', 'billing', 'infra', 'copy', 'a11y', 'perf', 'telemetry'];

/* a task is "techy" (shows TECHNICAL DETAILS + the dev box) when it's tech-flow. */
const isTechy = (t) => t.flow === 'tech';

/* --------------------------------------------------------------------------- */
export default function TaskDrawer({ iid, task, tasks, members, onClose, onChanged }) {
  const t = task;
  const fm = FLOW_META[t.flow] || FLOW_META.tech;
  const pm = PRIORITY_META[t.priority] || PRIORITY_META.medium;
  const ladder = FLOW_COLUMNS[t.flow] || FLOW_COLUMNS.tech;
  const auto = AUTO[t.flow] || new Set();
  const legal = (LEGAL[t.flow] || LEGAL.tech)[t.status] || [];
  const canceled = (t.cross_flags || []).includes('canceled');
  const done = t.status === 'done';
  const techy = isTechy(t);
  const kids = childrenOf(t.id, tasks);
  const subDone = kids.filter(isClosed).length;
  const wfName = fm.label;
  const kind = t.kind === 'subbug' ? 'SUB-BUG' : 'TASK';

  const openMenu = useMenu();
  const openDate = useDatePicker();

  /* ---- editable local state (the ticket page is a working surface) ----------
     Initialized lazily from `t`; re-synced ONLY when a different task is
     deep-linked (t.id change) via the effect below — never during render. */
  const [title, setTitle] = useState(t.title || '');
  const [overview, setOverview] = useState(t.overview || '');
  const [desc, setDesc] = useState(t.description || '');
  const [acceptance, setAcceptance] = useState(t.acceptance || '');
  const [tech, setTech] = useState(t.tech || '');
  const [est, setEst] = useState(String(t.dev_hours || 0));
  const [labels, setLabels] = useState(t.labels || []);
  const [bugOpen, setBugOpen] = useState(false);   // the "File a bug" create-modal (a real form popup)

  useEffect(() => {
    setTitle(t.title || '');
    setOverview(t.overview || '');
    setDesc(t.description || '');
    setAcceptance(t.acceptance || '');
    setTech(t.tech || '');
    setEst(String(t.dev_hours || 0));
    setLabels(t.labels || []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.id]);

  /* ---- persistence helper — best-effort updateTask, reload on success -------- */
  const save = useCallback(async (patch) => {
    try { await api.updateTask(t.id, patch); onChanged(); }
    catch (e) { toast(e.message); }
  }, [t.id, onChanged]);

  /* ---- stage / transition --------------------------------------------------- */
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

  /* Assignee + Reporter — clean searchable member dropdowns (floating menu, not inline). */
  const person = (c) => (c ? { id: c.id, name: c.name, email: c.email, avatar: c.avatar } : {});
  const pickAssignee = async (c) => {
    try { await api.updateTask(t.id, { assignee: person(c) }); onChanged(); } catch (e) { toast(e.message); }
  };
  const pickReporter = async (c) => {
    try { await api.updateTask(t.id, { reporter: person(c) }); onChanged(); } catch (e) { toast(e.message); }
  };
  const memberItems = (currentId, onPick, withUnassigned) => [
    ...(withUnassigned ? [{ label: 'Unassigned', icon: 'user', selected: !currentId, onClick: () => onPick(null) }] : []),
    ...(members || []).map((m) => ({
      label: m.name || m.email || 'Member', sub: m.email || m.role || m.title, avatar: m.avatar || m.name,
      selected: currentId === m.id, onClick: () => onPick(m),
    })),
  ];
  const assignMenu = (el) => openMenu(el, memberItems(t.assignee?.id, pickAssignee, true), { search: true, placeholder: 'Assign to…' });
  const reporterMenu = (el) => openMenu(el, memberItems(t.reporter?.id, pickReporter, false), { search: true, placeholder: 'Reporter…' });

  /* ---- rail menus ----------------------------------------------------------- */
  const stageMenu = (el) =>
    openMenu(el, ladder.map((s) => ({
      label: STATUS_LABEL[s], dot: s === t.status ? fm.color : 'var(--text-3)', selected: s === t.status,
      sub: auto.has(s) ? 'auto' : undefined,
      onClick: () => { if (s !== t.status) move(s); },
    })));

  const priTitle = 'Inherited from the initiative (read-only)';

  const blockerSibs = tasks.filter((x) => x.id !== t.id && !(x.blocked_by || []).includes(t.id));
  const blockMenu = (el) =>
    openMenu(el, [
      { label: 'None — clear blockers', selected: !(t.blocked_by || []).length, onClick: () => setBlocked([]) },
      { sep: true, label: '' },
      ...blockerSibs.map((o) => ({
        label: o.title, sub: o.human_id || o.task_ref, icon: 'flag', selected: (t.blocked_by || []).includes(o.id),
        onClick: () => setBlocked((t.blocked_by || []).includes(o.id)
          ? (t.blocked_by || []).filter((x) => x !== o.id)
          : [...(t.blocked_by || []), o.id]),
      })),
    ], { search: true, placeholder: 'Block on…' });
  const setBlocked = async (list) => {
    try { await api.setBlockedBy(t.id, list); onChanged(); } catch (e) { toast(e.message); }
  };

  const labelMenu = (el) =>
    openMenu(el, LABEL_POOL.map((l) => ({
      label: l, selected: labels.includes(l),
      onClick: () => {
        const next = labels.includes(l) ? labels.filter((x) => x !== l) : [...labels, l];
        setLabels(next); save({ labels: next });
      },
    })), { search: true, placeholder: 'Toggle label…' });

  const dueBtn = (el) =>
    openDate(el, {
      value: t.due || null,
      onPick: (v) => { save({ due: v }); toast(v ? 'Due ' + v : 'Due date cleared', v ? { kind: 'accent' } : undefined); },
    });

  /* ---- AI overview (grounded, local — no invented backend call) ------------- */
  const genOverview = () => {
    const first = (desc || '').split('. ')[0];
    const v = `${done ? 'Shipped' : 'Active'} work on the ${wfName} workflow.${first ? ' ' + first + '.' : ''}`;
    setOverview(v);
    save({ overview: v });
    toast('AI overview generated', { kind: 'accent' });
  };

  /* ---- section field commit (on blur) --------------------------------------- */
  const commit = (field, value, current) => { if ((value || '') !== (current || '')) save({ [field]: value }); };

  const blockedIds = t.blocked_by || [];
  const openBlockers = blockedIds
    .map((id) => tasks.find((x) => x.id === id))
    .filter((b) => b && !isClosed(b));

  /* attachments — grounded in t.attachments (no invented producer). */
  const attachments = t.attachments || [];

  return (
    <div className="tkt fade-in">
      {/* ---- top bar / breadcrumb ---- */}
      <div className="tkt-bar">
        <button className="btn btn--sm btn--ghost" onClick={onClose} style={{ paddingLeft: 6 }}>
          <Icon name="chevLeft" size={14} />Board
        </button>
        <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{t.human_id || t.task_ref}</span>
        {t.kind === 'subbug' && (
          <span className="tchip" style={{ ['--tc']: 'var(--danger)' }}><Ic k="bug" size={11} /> SUB-BUG</span>
        )}
        <span className="role-pill">{wfName}</span>
        {t.parent_id && (
          <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>
            under <span className="chip chip--mono">{(tasks.find((x) => x.id === t.parent_id) || {}).human_id || 'parent'}</span>
          </span>
        )}
        <span className="grow" />
        <span className="status">
          <span className="dot" style={{ background: canceled ? 'var(--text-3)' : done ? 'var(--success)' : fm.color }} />
          {canceled ? 'Canceled' : STATUS_LABEL[t.status]}
        </span>
      </div>

      {/* ---- editable title ---- */}
      <input className="tkt-title" value={title} onChange={(e) => setTitle(e.target.value)}
        onBlur={() => commit('title', title.trim() || t.title, t.title)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} />

      <div className="tkt-grid" style={{ gridTemplateColumns: 'minmax(0,1fr) 320px' }}>
        {/* ============================ LEFT · main ============================ */}
        <div className="tkt-main">
          {openBlockers.length > 0 && (
            <div className="tkt-banner">
              <Icon name="link" size={14} />
              <div>
                Blocked by {openBlockers.map((b, i) => (
                  <span key={b.id}>{i > 0 ? ', ' : ''}<b className="strong">{b.human_id || b.task_ref}</b> · {b.title}</span>
                ))}
              </div>
            </div>
          )}

          {/* card #1 — overview / description / acceptance / technical / attachments */}
          <div className="tkt-card">
            <RichSec eyebrow="OVERVIEW · AI" value={overview} onChange={setOverview}
              onBlur={() => commit('overview', overview, t.overview)}
              placeholder="Generate an AI overview, or write your own…"
              action={
                <button className="btn btn--sm btn--ghost" onClick={genOverview}>
                  <Icon name="ai" size={12} />{overview ? 'Regenerate' : 'Generate with AI'}
                </button>
              } />
            <RichSec eyebrow="DESCRIPTION" value={desc} onChange={setDesc}
              onBlur={() => commit('description', desc, t.description)}
              placeholder="Add a description — context, goal, acceptance…" />
            <RichSec eyebrow="ACCEPTANCE CRITERIA" value={acceptance} onChange={setAcceptance}
              onBlur={() => commit('acceptance', acceptance, t.acceptance)}
              placeholder="When is this done? List the criteria…" />
            {techy && (
              <RichSec eyebrow="TECHNICAL DETAILS" value={tech} onChange={setTech}
                onBlur={() => commit('tech', tech, t.tech)}
                placeholder="Approach, design notes, risks…" />
            )}

            {/* attachments */}
            <div className="tkt-sec">
              <div className="row between" style={{ alignItems: 'center' }}>
                <div className="eyebrow">ATTACHMENTS{attachments.length ? ` · ${attachments.length}` : ''}</div>
              </div>
              {attachments.length ? (
                <div className="tkt-atts">
                  {attachments.map((a, i) => (
                    <div key={i} className="tkt-att">
                      <span className="tkt-sub__ic"><Ic k="file" size={16} /></span>
                      <span className="tkt-att__n">{a.name}</span>
                      <span className="tkt-att__m mono">{a.size || ''}</span>
                      <Icon name="arrowR" size={12} />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 7 }}>
                  No attachments — a screenshot, log, spec or mockup can be linked here.
                </p>
              )}
            </div>
          </div>

          {/* card #2 — sub-tasks & bugs (real child tasks) */}
          <div className="tkt-card">
            <div className="tkt-sec">
              <div className="row between" style={{ alignItems: 'center' }}>
                <div className="eyebrow">SUB-TASKS &amp; BUGS{kids.length ? ` · ${subDone}/${kids.length}` : ''}</div>
                <button className="btn btn--sm btn--ghost" onClick={() => setBugOpen(true)}>
                  <Ic k="bug" size={12} />File a bug
                </button>
              </div>
              {kids.length === 0 && (
                <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 7 }}>
                  No sub-bugs. A regression in Verifying auto-files one here.
                </p>
              )}
              {kids.map((c) => <SubBugRow key={c.id} node={c} tasks={tasks} depth={0} />)}
            </div>
          </div>

          {/* activity / comments */}
          <div className="tkt-activity">
            <Comments t={t} />
          </div>
        </div>

        {/* ============================ RIGHT · rail ============================ */}
        <aside className="tkt-side">
          <div className="tkt-props">
            <div className="tkt-props__h">Details</div>

            {/* Stage — per-flow ladder via Menu → transitionTask */}
            <Prop icon="check" label="Stage" value={
              <button className="tkt-edit" onClick={(e) => stageMenu(e.currentTarget)}>
                <span className="spill__dot" style={{ background: canceled ? 'var(--text-3)' : done ? 'var(--success)' : fm.color }} />
                {canceled ? 'Canceled' : STATUS_LABEL[t.status]}<Icon name="chevDown" size={11} />
              </button>
            } />

            {/* Assignee — clean searchable member dropdown (floating) */}
            <Prop icon="user" label="Assignee" value={
              <button className="tkt-edit" onClick={(e) => assignMenu(e.currentTarget)}>
                {t.assignee?.id
                  ? <><ActAvatar person={t.assignee} size={18} /> <span>{(t.assignee.name || '').split(' ')[0]}</span></>
                  : <span className="faint">Unassigned</span>}
                <Icon name="chevDown" size={11} />
              </button>
            } />

            {/* Reporter — editable searchable member dropdown (defaults to the creator) */}
            <Prop icon="edit" label="Reporter" value={
              <button className="tkt-edit" onClick={(e) => reporterMenu(e.currentTarget)}>
                {t.reporter?.id || t.reporter?.name
                  ? <><ActAvatar person={t.reporter} size={18} /> <span>{(t.reporter.name || '').split(' ')[0]}</span></>
                  : <span className="faint">Unassigned</span>}
                <Icon name="chevDown" size={11} />
              </button>
            } />

            {/* Workflow · type — read-only (fixed on this board) */}
            <Prop icon="layers" label="Workflow · type" value={
              <span className="row gap2">
                <span className="tchip" style={{ ['--tc']: fm.color }}>{fm.label}</span>
                <span style={{ fontSize: 'var(--t-sm)' }}>{wfName}</span>
              </span>
            } />

            {/* Priority — read-only (inherited from the initiative) */}
            <Prop icon="flag" label="Priority" value={
              <span className="row gap1" title={priTitle}>
                <span className="prio__dot" style={{ background: pm.color }} />{pm.label}
              </span>
            } />

            {/* Estimate — inline input → updateTask({dev_hours}) */}
            <Prop icon="clock" label="Estimate" value={
              <span className="row gap1">
                <input className="tkt-input" value={est} style={{ width: 54 }}
                  onChange={(e) => setEst(e.target.value.replace(/[^0-9]/g, ''))}
                  onBlur={() => { if (Number(est) !== t.dev_hours) save({ dev_hours: Number(est) || 0 }); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} />h
              </span>
            } />

            {/* Due — DatePicker → updateTask({due}) */}
            <Prop icon="calendar" label="Due" value={
              <button className="tkt-edit" onClick={(e) => dueBtn(e.currentTarget)}>
                {t.due ? <span>{t.due}</span> : <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>Add date</span>}
                <Icon name="chevDown" size={11} />
              </button>
            } />

            {/* Blocked by — Menu → setBlockedBy */}
            <Prop icon="link" label="Blocked by" value={
              <button className="tkt-edit" onClick={(e) => blockMenu(e.currentTarget)}>
                {blockedIds.length
                  ? blockedIds.map((id) => {
                      const b = tasks.find((x) => x.id === id) || {};
                      return <span key={id} className="chip chip--mono">{b.human_id || b.task_ref || id.slice(-5)}</span>;
                    })
                  : <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>None</span>}
                <Icon name="chevDown" size={11} />
              </button>
            } />

            {/* Labels — Menu (toggle) → updateTask({labels}) */}
            <Prop icon="star" label="Labels" value={
              <button className="tkt-edit" onClick={(e) => labelMenu(e.currentTarget)}>
                {labels.length
                  ? labels.map((l) => <span key={l} className="lbl">{l}</span>)
                  : <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>Add</span>}
                <Icon name="chevDown" size={11} />
              </button>
            } />
          </div>

          {/* DEV BOX — tech tasks only. Git / auto-state + the Verifying gate. */}
          {techy && !canceled && <div className="tkt-props tkt-props--dev" style={{ marginTop: 12 }}>
            <div className="tkt-props__h">Development</div>
            <GitPanel t={t} onChanged={onChanged} />
            {t.status === 'verifying' && <VerifyPanel t={t} onChanged={onChanged} />}
          </div>}

          {/* rail actions — Move to <next> + Cancel / Reopen + Delete */}
          <div className="tkt-acts">
            {!canceled && (() => {
              const nexts = legal.filter((s) => s !== 'canceled');
              if (nexts.length === 1) {
                return (
                  <button className="btn btn--sm btn--primary" style={{ justifyContent: 'center' }}
                    onClick={() => move(nexts[0])}>
                    <Icon name="arrowR" size={13} />Move to {STATUS_LABEL[nexts[0]]}
                  </button>
                );
              }
              if (nexts.length > 1) {
                return (
                  <button className="btn btn--sm btn--primary" style={{ justifyContent: 'center' }}
                    onClick={(e) => openMenu(e.currentTarget, nexts.map((s) => ({
                      label: 'Move to ' + STATUS_LABEL[s], dot: s === 'done' ? 'var(--success)' : fm.color,
                      onClick: () => move(s),
                    })))}>
                    <Icon name="arrowR" size={13} />Advance…
                  </button>
                );
              }
              return (
                <button className="btn btn--sm" disabled style={{ justifyContent: 'center' }}>
                  <Icon name="check" size={13} />Final state
                </button>
              );
            })()}

            {canceled ? (
              <button className="btn btn--sm btn--ghost" style={{ justifyContent: 'center' }}
                onClick={() => move(ladder[0])}>Reopen</button>
            ) : legal.includes('canceled') ? (
              <button className="btn btn--sm btn--ghost" style={{ justifyContent: 'center' }}
                onClick={() => move('canceled')}>Cancel task</button>
            ) : null}

            <button className="btn btn--sm btn--danger" style={{ justifyContent: 'center' }}
              onClick={async () => {
                if (await confirmDialog('Delete this task and its sub-bugs?', { confirmLabel: 'Delete', danger: true })) {
                  try { await api.deleteTask(t.id); onChanged(true); } catch (e) { toast(e.message); }
                }
              }}>
              <Icon name="trash" size={13} />Delete task
            </button>
          </div>
        </aside>
      </div>

      {/* File a bug → the full create-bug FORM (popup), parented to this task. Opening a form (not the
          old one-shot auto-bounce) lets the user fill title/severity/details before it's filed. */}
      {bugOpen && (
        <CreateTaskModal
          open={bugOpen}
          onClose={() => setBugOpen(false)}
          iid={iid}
          kind="bug"
          parentId={t.id}
          members={members}
          tasks={tasks}
          onCreated={() => { setBugOpen(false); onChanged && onChanged(); }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ atoms ---- */

/* Details-rail row: 108px|1fr grid (icon + label · value). */
function Prop({ icon, label, value }) {
  return (
    <div className="tkt-prop">
      <span className="tkt-prop__k"><Ic k={icon} size={13} />{label}</span>
      <span className="tkt-prop__v">{value}</span>
    </div>
  );
}

/* Labelled rich-text section (eyebrow + textarea). MODULE-SCOPE so its <textarea>
   never remounts on a keystroke (which would drop focus). */
function RichSec({ eyebrow, value, onChange, onBlur, placeholder, action }) {
  return (
    <div className="tkt-sec">
      <div className="row between" style={{ alignItems: 'center' }}>
        <div className="eyebrow">{eyebrow}</div>{action}
      </div>
      <textarea className="tkt-desc" value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
    </div>
  );
}

/* Sub-bug tree row (recursive) — real child tasks, read-only rows. */
function SubBugRow({ node, tasks, depth }) {
  const kids = childrenOf(node.id, tasks);
  const closed = isClosed(node);
  return (
    <>
      <div className="tkt-sub" style={{ marginLeft: depth * 16 }}>
        <span className="tkt-sub__ic" style={{ color: closed ? 'var(--success)' : (node.kind === 'subbug' ? 'var(--danger)' : 'var(--text-3)') }}>
          <Ic k={closed ? 'check' : node.kind === 'subbug' ? 'bug' : 'dot'} size={12} />
        </span>
        <span className="mono faint" style={{ fontSize: 'var(--t-xs)', flex: 'none' }}>{node.human_id || node.task_ref}</span>
        <span className="grow" style={closed ? { textDecoration: 'line-through', color: 'var(--text-3)' } : undefined}>{node.title}</span>
        <span className="spill" style={{ flex: 'none' }}>
          <span className="spill__dot" style={{ background: closed ? 'var(--success)' : (FLOW_META[node.flow] || FLOW_META.tech).color }} />
          {closed ? 'Done' : STATUS_LABEL[node.status]}
        </span>
        {node.assignee?.id && <ActAvatar person={node.assignee} size={15} />}
      </div>
      {kids.map((k) => <SubBugRow key={k.id} node={k} tasks={tasks} depth={depth + 1} />)}
    </>
  );
}

/* Development · Git & auto-state — real t.git + the manual incoming-event seam. */
function GitPanel({ t, onChanged }) {
  const g = t.git || {};
  const ev = async (kind, payload) => {
    try { const r = await api.hook(kind, { task_id: t.id, ref: t.task_ref, ...payload }); if (!r.ok) toast(r.reason || 'No match'); onChanged(); }
    catch (e) { toast(e.message); }
  };
  return (
    <>
      <div className="dev-meta">
        {g.branch
          ? <div className="dev-meta__row">
              <span className="dev-meta__k"><Ic k="branch" size={12} />Branch</span>
              <span className="dev-meta__v"><span className="dev-chip dev-chip--wrap"><span className="dev-chip__dot" style={{ background: 'var(--accent)' }} />{g.branch}</span></span>
            </div>
          : <div className="dev-meta__row">
              <span className="dev-meta__k"><Ic k="branch" size={12} />Branch</span>
              <span className="dev-meta__v faint" style={{ fontSize: 'var(--t-xs)' }}>Branch/PR with <b className="strong">{t.task_ref}</b> in the name to auto-link.</span>
            </div>}
        {g.pr_url && (
          <div className="dev-meta__row">
            <span className="dev-meta__k"><Ic k="link" size={12} />Pull request</span>
            <span className="dev-meta__v"><span className="dev-chip"><span className="dev-chip__dot" style={{ background: g.pr_state === 'merged' ? 'var(--success)' : 'var(--accent)' }} />PR {g.pr_state}</span></span>
          </div>
        )}
      </div>
      <div className="tkt-acts" style={{ margin: 0, padding: '12px 14px', borderTop: '1px solid var(--border)' }}>
        <div className="mono faint" style={{ fontSize: 9.5, letterSpacing: '.08em', textTransform: 'uppercase', marginBottom: 2 }}>Simulate incoming events (data wire — open)</div>
        <div className="row gap2 wrap">
          {t.status === 'todo' && <button className="btn btn--sm" onClick={() => ev('branch', { branch: `feat/${t.task_ref}` })}>Branch pushed</button>}
          {t.status === 'in_progress' && <button className="btn btn--sm" onClick={() => ev('pr_open', { pr_url: '#', pr_number: 1 })}>PR opened</button>}
          {t.status === 'in_review' && <button className="btn btn--sm" onClick={() => ev('pr_merge', { merge_sha: 'abc123' })}>PR merged</button>}
          {t.status === 'verifying' && <button className="btn btn--sm btn--danger" onClick={() => ev('sentry', { title: 'Sentry error', tie: 'time' })}>Sentry fires</button>}
        </div>
      </div>
    </>
  );
}

/* Development · Verifying gate — CI / error-window / QA, driven by verifyTask. */
function VerifyPanel({ t, onChanged }) {
  const g = t.gate || {};
  const run = async (body) => { try { await api.verifyTask(t.id, body); onChanged(); } catch (e) { toast(e.message); } };
  const ciState = g.ci?.state || 'unknown';
  return (
    <div className="tkt-acts" style={{ margin: 0, padding: '12px 14px', borderTop: '1px solid var(--border)' }}>
      <div className="mono faint" style={{ fontSize: 9.5, letterSpacing: '.08em', textTransform: 'uppercase', marginBottom: 2 }}>Verifying gate</div>
      <div className="col gap2">
        <GateRow label="CI" state={ciState === 'unknown' ? 'CI not connected — Sentry-only' : ciState}
          tone={ciState === 'pass' ? 'ok' : ciState === 'fail' ? 'bad' : 'wait'} />
        <GateRow label="Error window" state={g.sentry?.state === 'fired' ? 'errors fired' : g.sentry?.state === 'clean' ? 'clean' : `watching · until ${fmtDateTime(g.window_until)}`}
          tone={g.sentry?.state === 'fired' ? 'bad' : g.sentry?.state === 'clean' ? 'ok' : 'wait'} />
        {g.qa?.required && <GateRow label="QA" state={g.qa.result === 'pass' ? 'passed' : g.qa.result === 'fail' ? 'failed' : 'awaiting tester'}
          tone={g.qa.result === 'pass' ? 'ok' : g.qa.result === 'fail' ? 'bad' : 'wait'} />}
      </div>
      <div className="row gap2 wrap" style={{ marginTop: 11 }}>
        <button className="btn btn--sm btn--accent" onClick={() => run({ ci: 'pass', sentry: 'clean', qa_result: g.qa?.required ? 'pass' : undefined })}><Icon name="check" size={12} />Mark clear → Done</button>
        <button className="btn btn--sm btn--danger" onClick={() => run({ qa_result: 'fail' })}><Icon name="flag" size={12} />QA Fail → bug</button>
        <button className="btn btn--sm" onClick={() => run({})}><Icon name="refresh" size={12} />Recheck</button>
      </div>
    </div>
  );
}
function GateRow({ label, state, tone }) {
  const c = tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : 'var(--warn)';
  return (
    <div className="row gap2" style={{ alignItems: 'center', fontSize: 'var(--t-sm)' }}>
      <span className="dot" style={{ background: c }} />
      <b className="strong" style={{ minWidth: 90 }}>{label}</b>
      <span className="muted">{state}</span>
    </div>
  );
}

/* Activity — comment thread + add (listComments / addComment). */
function Comments({ t }) {
  const [list, setList] = useState(null);
  const [v, setV] = useState('');
  const load = useCallback(() => { api.listComments(t.id).then((r) => setList(r.comments || [])).catch(() => setList([])); }, [t.id]);
  useEffect(() => { load(); }, [load]);
  const add = async () => { if (!v.trim()) return; try { await api.addComment(t.id, v); setV(''); load(); } catch (e) { toast(e.message); } };
  return (
    <>
      <div className="eyebrow">ACTIVITY</div>
      {list && list.length === 0 && (
        <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 7 }}>No comments yet — start the thread.</p>
      )}
      {(list || []).map((c) => (
        <div key={c.id} className="tkt-act">
          <span className="tkt-act__a">{c.author?.name ? <ActAvatar person={c.author} size={22} /> : <ActAvatar person={{ name: 'Act' }} size={22} />}</span>
          <div className="tkt-act__b"><b className="strong">{c.author?.name || 'Act'}</b> {c.body}</div>
        </div>
      ))}
      <div className="tkt-cbar">
        <input className="tkt-input grow" value={v} onChange={(e) => setV(e.target.value)} placeholder="Add a comment…"
          onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <button className="btn btn--sm btn--accent" onClick={add}><Icon name="share" size={12} />Send</button>
      </div>
    </>
  );
}
