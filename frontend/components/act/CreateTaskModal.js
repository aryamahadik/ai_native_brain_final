'use client';
/* ============================================================================
   CREATE TASK / BUG — the shared "New task / New bug" flow.

   JS port of the atmos-react reference `CreateTaskModal.tsx`, wired to OUR real
   backend (lib/actApi `createTasks`) instead of the reference's mock store. Same
   JSX structure + same className names (act.css already styles every `.ntm*`),
   so it matches the reference 1:1. TypeScript types/generics stripped; the mock
   data reads (TYPE/PRIO/LADDERS/TEAM) are replaced with our flow atoms + the
   `members` list the caller passes in.

   FIELD MAPPING (reference Ticket → our task row):
     • mode task|bug  → kind:'task' | kind:'subbug'
     • type/workflow  → flow ('tech'|'design'|'nontech')  (a bug files on 'tech')
     • pri P1..P4     → priority critical|high|medium|low
     • est            → dev_hours
     • assignee (id)  → assignee (the member object, or {} for unassigned)
     • parent (bug)   → parent_id
     • blockedBy      → blocked_by
   On submit → createTasks(iid, [row]). NOTE: our backend cascades priority from
   the initiative (read-only on the task), so the Priority control is faithful UI
   but the server owns the final value.

   Every interactive control is atmos-ui (Modal / Select / Menu / Button / Icon)
   — NO native <select>. All setX runs inside handlers; the draft is reset from
   props inside an `open`-keyed effect, never in the render body.
   ============================================================================ */
import React, { useEffect, useRef, useState } from 'react';
import {
  Button, Icon, Modal, Select, useToast, useMenu,
} from '@/components/atmos-ui';
import { createTasks } from '@/lib/actApi';
import FileThumb from '@/components/common/FileThumb';
import PeoplePicker from './PeoplePicker';
import LocalFileThumb from '@/components/common/LocalFileThumb';
import { toFileItem } from '@/components/common/fileRecord';

/* ---- flow (task type) atoms — our three flows + the bug pseudo-type --------- */
const TYPE = {
  tech: { label: 'Engineering', short: 'Tech', color: '#3b6ea5' },
  design: { label: 'Design', short: 'Design', color: '#7c5cc4' },
  nontech: { label: 'Non-tech', short: 'Non-tech', color: '#2f8e7a' },
  bug: { label: 'Bug', short: 'Bug', color: '#c0432f' },
};

/* ---- priority atoms (reference P1..P4) + our value mapping ------------------ */
const PRIO = {
  P1: { label: 'Urgent', color: 'var(--danger)' },
  P2: { label: 'High', color: 'var(--warn)' },
  P3: { label: 'Medium', color: '#3b6ea5' },
  P4: { label: 'Low', color: 'var(--text-3)' },
};
// P1..P4 ↔ our priority strings
const PRI_TO_OURS = { P1: 'critical', P2: 'high', P3: 'medium', P4: 'low' };

/* ---- severity atoms (bug) — mapped onto a priority for the color dot -------- */
const SEV_LABEL = { S1: 'Critical', S2: 'Major', S3: 'Minor', S4: 'Trivial' };
const SEV_PRI = { S1: 'P1', S2: 'P2', S3: 'P3', S4: 'P4' };

/* ---- per-flow start-stage names (label only; the board owns the real ladder) */
const LADDER_START = {
  tech: 'Backlog',
  design: 'Backlog',
  nontech: 'To Do',
  bug: 'Triage',
};

/* techy drafts (a bug, or an Engineering task) get the Technical details field. */
const isTechyDraft = (mode, type) => mode === 'bug' || type === 'tech';

/* a local, grounded overview draft (matches the reference's aiOverviewFor mock — no server call). */
function aiOverviewFor({ title, type, mode }) {
  const t = (title || '').trim() || 'this item';
  if (mode === 'bug') {
    return `Bug: ${t}. Capture what broke, its user impact, and the exact steps to reproduce it, then `
      + `triage it on the Bug triage workflow so the right owner can fix and verify it.`;
  }
  const label = (TYPE[type] && TYPE[type].label) || 'Task';
  return `${label} task: ${t}. Define the work, the goal it moves, and how we'll know it's done, then `
    + `route it onto the ${label} workflow to start.`;
}
const fileExt = (name) => (String(name || '').split('.').pop() || '').toLowerCase().slice(0, 4);
const fmtSize = (b) => (b == null ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);

/* fresh draft — assignee/owner seed to the signed-in account (first member). */
function freshDraft(mode, parent = null) {
  return {
    mode, title: '', type: 'tech',
    assignee: '', owner: '', pri: 'P3', severity: 'S2',
    est: 8, blockedBy: [], parent,
    overview: '', desc: '', acceptance: '', tech: '', attachments: [],
  };
}

export default function CreateTaskModal({
  iid, open, onClose, kind = 'task', lockMode = false,
  parentId = null, members = [], tasks = [], workflow = null, workflows = [], onCreated,
}) {
  const toast = useToast();
  const openMenu = useMenu();
  const fileRef = useRef(null);

  const defaultMode = kind === 'bug' ? 'bug' : 'task';

  const [d, setD] = useState(() => freshDraft(defaultMode, parentId));
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);   // SYNC guard: `busy` state lags a render, so a fast 2nd/3rd click could double-fire before it flips

  /* reset the draft each time the modal opens (never during render). */
  useEffect(() => {
    if (open) {
      const seed = (members[0] && members[0].id) || '';
      setD({ ...freshDraft(defaultMode, parentId), assignee: seed, owner: seed });
      setBusy(false);
      busyRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const patch = (p) => setD((prev) => ({ ...prev, ...p }));

  /* Overview · AI — compose a grounded draft locally (no server call, like the reference). */
  const genOverview = () => patch({ overview: aiOverviewFor({ title: d.title, type: d.type, mode: d.mode }) });

  /* Attachments — real file picker; store lightweight metadata (name/size/ext) on the draft.
     `_file` keeps the picked File so the chip can show the file's REAL content before upload;
     it is draft-local (the create payload never carries `attachments`) and never serialized. */
  const addFiles = (files) => {
    const next = Array.from(files || []).map((f) => ({ name: f.name, size: f.size, ext: fileExt(f.name), _file: f }));
    if (next.length) setD((prev) => ({ ...prev, attachments: [...prev.attachments, ...next] }));
  };
  const removeAtt = (i) => setD((prev) => ({ ...prev, attachments: prev.attachments.filter((_, k) => k !== i) }));

  const techy = isTechyDraft(d.mode, d.type);
  /* the WORKFLOW this new task will land on: the current custom-tag board if one is selected, else the
     active workflow matching the chosen type (Engineering/Design/Content/Bug), else the current board.
     The task binds to it (workflow_id) and starts on its initial state. */
  const chosenType = d.mode === 'bug' ? 'bug' : d.type;
  const targetWf = (workflow && workflow.type === 'custom')
    ? workflow
    : ((workflows || []).find((w) => (w.type || '') === chosenType) || workflow || null);
  const wfInitialId = targetWf ? (targetWf.initial || (targetWf.stages && targetWf.stages[0] && targetWf.stages[0].id) || '') : '';
  const startStage = targetWf
    ? (((targetWf.stages || []).find((s) => s.id === wfInitialId) || {}).name || LADDER_START[d.type] || 'To Do')
    : (d.mode === 'bug' ? LADDER_START.bug : LADDER_START[d.type]);
  const wfName = targetWf ? targetWf.name : (d.mode === 'bug' ? TYPE.bug.label : TYPE[d.type].label);

  /* ---- option sets for the Selects ------------------------------------------ */
  const typeOpts = ['tech', 'design', 'nontech'].map((k) => ({
    value: k, label: TYPE[k].label, sub: TYPE[k].short, dot: TYPE[k].color,
  }));
  const sevOpts = ['S1', 'S2', 'S3', 'S4'].map((s) => ({
    value: s, label: `${s} · ${SEV_LABEL[s]}`, dot: PRIO[SEV_PRI[s]].color,
  }));
  const priOpts = ['P1', 'P2', 'P3', 'P4'].map((p) => ({
    value: p, label: `${p} · ${PRIO[p].label}`, dot: PRIO[p].color,
  }));
  const memberOpts = members.map((m) => ({
    value: m.id, label: m.name || m.email || m.id, avatarId: m.avatar, avatarSeed: m.email || m.name,
  }));

  /* parent (bug only) + blocked-by menus, scoped to this initiative's tasks. */
  const parentMenu = (el) => {
    const pool = tasks.filter((t) => t.kind !== 'subbug');
    openMenu(el, [
      { label: 'None', selected: !d.parent, onClick: () => patch({ parent: null }) },
      { sep: true, label: '' },
      ...pool.map((o) => ({
        label: o.title, sub: o.human_id || o.id, selected: d.parent === o.id,
        onClick: () => patch({ parent: o.id }),
      })),
    ], { search: true, placeholder: 'Under task…' });
  };
  const blockMenu = (el) => {
    const pool = tasks.filter((t) => t.id !== d.parent);
    openMenu(el, [
      { label: 'Nothing — not blocked', selected: !d.blockedBy.length, onClick: () => patch({ blockedBy: [] }) },
      { sep: true, label: '' },
      ...pool.map((o) => ({
        label: o.title, sub: o.human_id || o.id, icon: 'flag', selected: d.blockedBy.includes(o.id),
        onClick: () => setD((prev) => ({
          ...prev,
          blockedBy: prev.blockedBy.includes(o.id)
            ? prev.blockedBy.filter((x) => x !== o.id)
            : [...prev.blockedBy, o.id],
        })),
      })),
    ], { search: true, placeholder: 'Block on…' });
  };

  const create = async () => {
    const title = (d.title || '').trim();
    if (!title) { toast('Add a title first', { kind: 'warn' }); return; }
    if (busy || busyRef.current) return;   // ref is synchronous → the FIRST click latches, later clicks no-op
    busyRef.current = true;
    setBusy(true);
    // map the draft → our create row
    const isBug = d.mode === 'bug';
    const flow = isBug ? 'tech' : d.type;
    const priority = isBug ? PRI_TO_OURS[SEV_PRI[d.severity]] : PRI_TO_OURS[d.pri];
    const assigneeObj = members.find((m) => m.id === d.assignee) || null;
    const row = {
      title,
      flow,
      kind: isBug ? 'subbug' : (parentId ? 'subtask' : 'task'),
      priority,
      dev_hours: Math.max(1, Number(d.est) || 1),
      assignee: assigneeObj
        ? { id: assigneeObj.id, name: assigneeObj.name, email: assigneeObj.email, avatar: assigneeObj.avatar }
        : {},
      blocked_by: d.blockedBy,
      description: d.desc || d.overview || '',
    };
    if (isBug && d.parent) row.parent_id = d.parent;
    if (parentId) row.parent_id = parentId;
    // bind to the resolved workflow so the task lands on the right board's initial column.
    if (targetWf) { row.workflow_id = targetWf.id; if (wfInitialId) row.status = wfInitialId; }
    try {
      const r = await createTasks(iid, [row]);
      const created = (r && r.tasks) ? r.tasks.slice(-1)[0] : null;
      toast(`${(created && (created.human_id || created.id)) || 'Task'} created`, { kind: 'success' });
      onCreated && onCreated(created, r);
      onClose && onClose();
    } catch (e) {
      toast(e.message || 'Could not create', { kind: 'error' });
      setBusy(false);
      busyRef.current = false;
    }
  };

  // Under a parent the non-bug child IS a subtask (exactly what the backend now creates) — name it
  // that, instead of the generic "Create a task" that made the two child actions read identically.
  return (
    <Modal
      open={open}
      onClose={onClose}
      // item 4 — a shorter, curvier dialog. The base `.modal` forces min-height:400px and has NO
      // max-height (a tall form runs off-screen with nothing to scroll); `.modal--act-create` drops
      // the floor, caps the height to the viewport, gives the BODY the scroll, and rounds the corners.
      className="modal--act-create"
      eyebrow={`ACT · NEW ${d.mode === 'bug' ? 'BUG' : parentId ? 'SUBTASK' : 'TASK'}`}
      title={d.mode === 'bug' ? 'File a bug' : parentId ? 'Create a subtask' : 'Create a task'}
      width={560}
      footer={(
        <>
          <Button pill onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill disabled={busy} onClick={create}>
            <Icon name="check" size={13} />{busy ? 'Creating…' : 'Create'}
          </Button>
        </>
      )}
    >
      <div className="ntm">
        {/* Subtask / Bug toggle — hidden when the mode is locked.
            UNDER A PARENT the non-bug option creates a SUBTASK (kind:'subtask'), so it must say
            so: labelling it "Task" described a top-level ticket this flow cannot produce. */}
        {!lockMode && (
          <div className="ntm-seg">
            <button type="button" className={d.mode === 'task' ? 'is-on' : ''} onClick={() => patch({ mode: 'task' })}>
              <Icon name={parentId ? 'subtask' : 'check'} size={12} />{parentId ? 'Subtask' : 'Task'}
            </button>
            <button type="button" className={d.mode === 'bug' ? 'is-on' : ''} onClick={() => patch({ mode: 'bug' })}>
              <Icon name="flag" size={12} />Bug
            </button>
          </div>
        )}

        {/* Title */}
        <div className="ntm-f">
          <span className="ntm-k">Title</span>
          <input
            className="input"
            placeholder={d.mode === 'bug' ? 'What broke?' : parentId ? 'What part of the parent needs doing?' : 'What needs doing?'}
            value={d.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </div>

        {/* field grid */}
        <div className="ntm-grid">
          {/* Severity [bug] / Type · workflow [task] */}
          {d.mode === 'bug' ? (
            <div className="ntm-f">
              <span className="ntm-k">Severity</span>
              <Select value={d.severity} onChange={(v) => patch({ severity: v })} options={sevOpts} />
            </div>
          ) : (
            <div className="ntm-f">
              <span className="ntm-k">Type · workflow</span>
              <Select value={d.type} onChange={(v) => patch({ type: v })} options={typeOpts} />
            </div>
          )}

          {/* Assignee — AI fit-ranked picker (same /10 fit score as the Act board; NO schedule).
              Before a title exists we can't meaningfully rank, so a plain select is shown until then. */}
          <div className="ntm-f ntm-f--full">
            <span className="ntm-k">Assignee</span>
            {(d.title || '').trim() && (members || []).length > 0 ? (
              <PeoplePicker
                iid={iid}
                task={{ id: 'new-task', flow: (d.mode === 'bug' ? 'tech' : d.type),
                  dev_hours: Math.max(1, Number(d.est) || 1), title: d.title, description: d.desc || d.overview || '' }}
                members={members}
                current={d.assignee}
                onPick={(c) => patch({ assignee: c.id })}
              />
            ) : (
              <Select value={d.assignee} onChange={(v) => patch({ assignee: v })} options={memberOpts} search placeholder="Unassigned" />
            )}
          </div>

          {/* Priority [task] / Under task [bug] */}
          {d.mode === 'bug' ? (
            <div className="ntm-f">
              <span className="ntm-k">Under task <span className="ntm-opt">optional</span></span>
              <button type="button" className="ntm-pick" onClick={(e) => parentMenu(e.currentTarget)}>
                <span>{d.parent ? (tasks.find((t) => t.id === d.parent)?.human_id || d.parent) : 'None'}</span>
                <Icon name="chevDown" size={12} />
              </button>
            </div>
          ) : (
            <div className="ntm-f">
              <span className="ntm-k">Priority</span>
              <Select value={d.pri} onChange={(v) => patch({ pri: v })} options={priOpts} />
            </div>
          )}

          {/* Owner */}
          <div className="ntm-f">
            <span className="ntm-k">Owner <span className="ntm-opt">optional</span></span>
            <Select value={d.owner} onChange={(v) => patch({ owner: v })} options={memberOpts} search placeholder="Unassigned" />
          </div>

          {/* Estimate */}
          <div className="ntm-f">
            <span className="ntm-k">Estimate</span>
            <span className="row gap1">
              <input
                className="input"
                style={{ width: 74 }}
                value={String(d.est)}
                onChange={(e) => patch({ est: Math.max(1, parseInt(e.target.value.replace(/[^0-9]/g, ''), 10) || 1) })}
              />h
            </span>
          </div>
        </div>

        {/* Blocked by (full width) */}
        <div className="ntm-f">
          <span className="ntm-k">Blocked by <span className="ntm-opt">optional</span></span>
          <button type="button" className="ntm-pick ntm-pick--full" onClick={(e) => blockMenu(e.currentTarget)}>
            <Icon name="link" size={13} />
            <span className={d.blockedBy.length ? '' : 'faint'}>
              {d.blockedBy.length
                ? d.blockedBy.map((b) => { const bt = tasks.find((x) => x.id === b); return bt ? `${bt.human_id || bt.id} · ${bt.title}` : b; }).join(', ')
                : 'Nothing — not blocked'}
            </span>
            <Icon name="chevDown" size={12} />
          </button>
        </div>

        {/* Overview · AI — a Generate button drafts a grounded overview from the title/type. */}
        <div className="ntm-f">
          <span className="ntm-k row between">Overview · AI
            <button type="button" className="ntm-ai" onClick={genOverview}><Icon name="spark" size={12} />Generate</button>
          </span>
          <textarea
            className="input ntm-ta"
            placeholder="AI overview or your own…"
            value={d.overview}
            onChange={(e) => patch({ overview: e.target.value })}
          />
        </div>

        {/* Description */}
        <div className="ntm-f">
          <span className="ntm-k">Description</span>
          <textarea
            className="input ntm-ta"
            placeholder="Context, problem, goal…"
            value={d.desc}
            onChange={(e) => patch({ desc: e.target.value })}
          />
        </div>

        {/* Acceptance criteria */}
        <div className="ntm-f">
          <span className="ntm-k">Acceptance criteria</span>
          <textarea
            className="input ntm-ta"
            placeholder="When is this done?"
            value={d.acceptance}
            onChange={(e) => patch({ acceptance: e.target.value })}
          />
        </div>

        {/* Technical details (techy only) */}
        {techy && (
          <div className="ntm-f">
            <span className="ntm-k">Technical details</span>
            <textarea
              className="input ntm-ta"
              placeholder="Approach, design, risks…"
              value={d.tech}
              onChange={(e) => patch({ tech: e.target.value })}
            />
          </div>
        )}

        {/* Attachments */}
        <div className="ntm-f">
          <span className="ntm-k row between">Attachments
            <button type="button" className="ntm-ai" onClick={() => fileRef.current && fileRef.current.click()}>
              <Icon name="upload" size={12} />Add file
            </button>
          </span>
          <input ref={fileRef} type="file" multiple style={{ display: 'none' }}
            onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          {d.attachments.length ? (
            <div className="tkt-atts">
              {d.attachments.map((a, i) => (
                <div key={i} className="tkt-att">
                  {/* the picked file previews ITSELF (image/video frame/text sheet) — nothing
                      is uploaded yet, so there is no server thumbnail to ask for. */}
                  {a._file ? <LocalFileThumb file={a._file} size={20} />
                    : <FileThumb it={toFileItem(a)} size={20} />}
                  <span className="tkt-att__n">{a.name}</span>
                  <span className="tkt-att__m mono">{fmtSize(a.size)}</span>
                  <button type="button" className="tkt-att__x" onClick={() => removeAtt(i)}><Icon name="x" size={11} /></button>
                </div>
              ))}
            </div>
          ) : (
            <p className="faint" style={{ fontSize: 'var(--t-xs)' }}>None yet.</p>
          )}
        </div>

        {/* start note */}
        <p className="faint" style={{ fontSize: 'var(--t-xs)', lineHeight: 1.5 }}>
          Starts in <b className="strong">{startStage}</b> on the {wfName} workflow.
        </p>
      </div>
    </Modal>
  );
}
