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
     then the DEVELOPMENT rail (tech tasks) and Cancel / Delete. Stage is the ONE
     control that moves a ticket — there is no separate "Move to <next>" button.

   Every control is wired to actApi: Stage/Move → transitionTask; Assignee →
   updateTask({assignee}); Estimate/Due/Labels → updateTask; Blocked by →
   setBlockedBy; comments → listComments/addComment; File a bug → opens the
   CreateTaskModal form (kind='bug', parented to this task) → createTasks;
   Cancel → transitionTask('canceled'); Description/Overview/Acceptance/Technical
   → updateTask (fields the backend doesn't persist are best-effort/local).

   NO setState during render: every setX runs in a handler or the t.id-keyed
   resync effect. Export signature is FIXED — ActTab imports this unchanged.
   ============================================================================ */
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { toast, confirmDialog } from '@/lib/notify';

import { Ic } from './icons';
import api from '@/lib/actApi';
import {
  FLOW_META, FLOW_COLUMNS, STATUS_LABEL, PRIORITY_META, ActAvatar,
  isClosed, childrenOf, fmtDate, fmtDateTime,
  wfColumns, wfAutoStates, wfNext, wfLabel, wfDoneStates,
} from './util';
import { Icon, useMenu, useDatePicker } from '@/components/atmos-ui';
import { back as navBack, previousEntry as navPrevious, useNavStack } from '@/lib/navStack';
import RichText from './RichText';
import { uploadWithProgress, storageDownloadUrl } from '@/lib/storageApi';
import FileThumb from '@/components/common/FileThumb';
import { toFileItem } from '@/components/common/fileRecord';
import { authApi } from '@/lib/authApi';
import CreateTaskModal from './CreateTaskModal';
import { openDataFilter, kgSignalIds } from '@/components/initiatives/dataLink';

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

/* the server's refusal codes for a workflow re-bind, in words a PM can act on. */
const WF_NOTE = {
  unknown_workflow: 'That workflow is no longer available on this product.',
  subbug_is_tech: 'A bug stays on an engineering workflow — it can’t move to Non-tech or Design.',
};

/* a task is "techy" (owns the git → PR → merge → Sentry pipeline) when it's tech ENGINE flow. */
const isTechy = (t) => t.flow === 'tech';

/* ── PER-WORKFLOW TICKET LAYOUT ────────────────────────────────────────────────────────────────
   A ticket is not one fixed form: which sections it shows is a property of the WORKFLOW governing
   it, so switching "Workflow · type" in the Details rail re-shapes the page (item 9). Keyed on the
   workflow's binding TAG (`type`) — the same key act/workflow_resolve binds tasks with — so a
   renamed built-in ("Content") or a product-authored workflow still resolves.

   `notes` re-LABELS the one free-form notes field the backend already persists (`tech`, 8000 chars):
   the same column reads as Technical details on an engineering ticket, Steps to reproduce on a bug,
   Design notes on a design ticket. No new backend field, no migration, nothing silently dropped —
   and the label change is journaled by the existing "technical notes" diff entry.
   `dev` additionally requires the tech ENGINE flow, because the Development panel is driven by
   git/Sentry data that only exists for it. */
const TICKET_LAYOUT = {
  tech: {
    acceptance: 'ACCEPTANCE CRITERIA', acceptancePh: 'When is this done? List the criteria…',
    notes: 'TECHNICAL DETAILS', notesPh: 'Approach, design notes, risks…', dev: true,
  },
  design: {
    acceptance: 'DESIGN ACCEPTANCE', acceptancePh: 'What must the final design satisfy? States, a11y, responsive…',
    notes: 'DESIGN NOTES', notesPh: 'Flows, states, handoff links, references…', dev: false,
  },
  bug: {
    acceptance: 'FIX VERIFICATION', acceptancePh: 'How do we prove it is fixed? The check that must pass…',
    notes: 'STEPS TO REPRODUCE', notesPh: '1. … 2. … — then expected vs actual', dev: true,
  },
  nontech: {
    acceptance: 'ACCEPTANCE CRITERIA', acceptancePh: 'When is this done? List the criteria…',
    notes: '', dev: false,
  },
  custom: {
    acceptance: 'ACCEPTANCE CRITERIA', acceptancePh: 'When is this done? List the criteria…',
    notes: 'NOTES', notesPh: 'Anything the team needs on this ticket…', dev: false,
  },
};
const layoutFor = (wf, t) => TICKET_LAYOUT[String((wf && wf.type) || t.flow || '').toLowerCase()]
  || TICKET_LAYOUT.custom;
// The backend uses comments only as an idempotent replacement boundary. They are implementation metadata, not
// task prose, so never make the user edit or even see them in the description editor.
const descriptionForEditor = (value) => String(value || '')
  .replace(/<!-- atmos:code-analysis:(?:start|end) -->\s*/g, '')
  .trim();

/* --------------------------------------------------------------------------- */
export default function TaskDrawer({ iid, task, tasks, members, workflow, workflows, backTo = null, onClose, onOpen, onChanged }) {
  const t = task;
  const wf = workflow || null;   // the WORKFLOW governing this task (its states = the stage ladder)
  const fm = FLOW_META[t.flow] || FLOW_META.tech;
  const pm = PRIORITY_META[t.priority] || PRIORITY_META.medium;
  // stage ladder + legal moves + auto columns derive from the workflow; fall back to the built-in maps.
  const ladder = wf ? wfColumns(wf) : (FLOW_COLUMNS[t.flow] || FLOW_COLUMNS.tech);
  const auto = wf ? wfAutoStates(wf) : (AUTO[t.flow] || new Set());
  const legal = wf ? wfNext(wf, t.status) : ((LEGAL[t.flow] || LEGAL.tech)[t.status] || []);
  const doneSet = wf ? wfDoneStates(wf) : new Set(['done']);
  const stLabel = (s) => (wf ? wfLabel(wf, s) : (STATUS_LABEL[s] || s));
  const isDoneState = (s) => doneSet.has(s);
  const canceled = (t.cross_flags || []).includes('canceled');
  const done = isDoneState(t.status);
  const techy = isTechy(t);
  const lay = layoutFor(wf, t);                       // which sections THIS workflow's ticket shows
  const showDev = lay.dev && techy;                   // the git/Sentry panel needs the tech engine flow
  const kids = childrenOf(t.id, tasks);
  const subDone = kids.filter(isClosed).length;
  const wfName = wf ? wf.name : fm.label;
  const kind = t.kind === 'subbug' ? 'SUB-BUG' : t.kind === 'subtask' ? 'SUBTASK' : 'TASK';

  const openMenu = useMenu();
  const openDate = useDatePicker();

  /* ---- editable local state (the ticket page is a working surface) ----------
     Initialized lazily from `t`; re-synced ONLY when a different task is
     deep-linked (t.id change) via the effect below — never during render. */
  const [title, setTitle] = useState(t.title || '');
  const [overview, setOverview] = useState(t.overview || '');
  const [desc, setDesc] = useState(descriptionForEditor(t.description));
  const [acceptance, setAcceptance] = useState(t.acceptance || '');
  const [tech, setTech] = useState(t.tech || '');
  const [est, setEst] = useState(String(t.dev_hours || 0));
  const [labels, setLabels] = useState(t.labels || []);
  const [bugOpen, setBugOpen] = useState(false);   // the "File a bug" create-modal (a real form popup)
  const [subtaskOpen, setSubtaskOpen] = useState(false);
  const [fitMap, setFitMap] = useState({});         // uid -> { fit, reason, basis }: AI profile-fit for THIS task
  // Code analysis runs off-request. Keep its latest task document locally so the ticket can expose real progress
  // without waiting for the whole Act cockpit to refresh or making the user close/reopen the task.
  const [analysisTask, setAnalysisTask] = useState(t);

  useEffect(() => {
    setTitle(t.title || '');
    setOverview(t.overview || '');
    setDesc(descriptionForEditor(t.description));
    setAcceptance(t.acceptance || '');
    setTech(t.tech || '');
    setEst(String(t.dev_hours || 0));
    setLabels(t.labels || []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.id]);

  useEffect(() => { setAnalysisTask(t); }, [t]);

  const analysisStatus = (analysisTask?.code_analysis || t.code_analysis || {}).status;
  useEffect(() => {
    if (!techy || analysisStatus !== 'analyzing') return undefined;
    let live = true;
    let timer = null;
    const poll = async () => {
      try {
        const out = await api.getTask(t.id);
        if (!live || !out?.task) return;
        setAnalysisTask(out.task);
        if ((out.task.code_analysis || {}).status !== 'analyzing') {
          // Surface the durable generated receipt immediately when the human has not edited this field during
          // the run. If they have, preserve their in-progress draft; the backend still safely merges both on save.
          setDesc((current) => current === descriptionForEditor(t.description)
            ? descriptionForEditor(out.task.description)
            : current);
          onChanged(); // refresh board/task counts once when the background worker reaches a terminal state
          return;
        }
      } catch {
        // Keep the last receipt visible; a temporary polling failure must not make an active analysis look failed.
      }
      if (live) timer = setTimeout(poll, 1800);
    };
    poll();
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [t.id, techy, analysisStatus, onChanged]);

  /* AI PROFILE-FIT — score every teammate's profile (role/title/bio) against THIS task's title +
     description, so the assignee dropdown shows a /10 confidence + reason (the same idea as the
     Initiatives correlation score). Best-effort + non-blocking; the dropdown still works without it. */
  useEffect(() => {
    let live = true;
    setFitMap({});
    const mem = members || [];
    if (!mem.length) return undefined;
    api.rankPeople(iid, { flow: t.flow, dev_hours: t.dev_hours, title: t.title, description: t.description }, mem)
      .then((r) => {
        if (!live) return;
        const map = {};
        (r?.candidates || []).forEach((c) => { if (c.id != null) map[c.id] = { fit: c.fit, reason: c.fit_reason, basis: c.fit_basis }; });
        setFitMap(map);
      })
      .catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iid, t.id, (members || []).length]);

  /* ---- persistence helper — best-effort updateTask, reload on success --------
     A REFUSED workflow re-bind still comes back `ok:true` (by design — every other field in the same
     patch did save), so `note` is the ONLY signal that the change didn't take. Surfacing it is what
     stops the Workflow row silently snapping back to its old value with no explanation. */
  const save = useCallback(async (patch) => {
    try {
      const r = await api.updateTask(t.id, patch);
      if (r && r.note) toast(WF_NOTE[r.note] || 'That change could not be applied.', { kind: 'warn' });
      // pass the fresh task up so the board patches it IMMEDIATELY (realtime config edits, no reload)
      onChanged(false, r && r.task);
    } catch (e) { toast(e.message); }
  }, [t.id, onChanged]);

  /* ---- stage / transition ----------------------------------------------------
     A normal move follows the flow. If it isn't a legal step (e.g. jumping a tech task straight to Done,
     skipping branch/merge/verify), we OFFER a manual override — "skip the normal flow?" — and force it.
     This is the escape hatch: you're never trapped in the dev ceremony; you can just track the task. */
  const move = async (to, force = false) => {
    if (to === 'canceled') {
      const ok = await confirmDialog('Cancel this task?', { confirmLabel: 'Cancel task', danger: true });
      if (!ok) return;
    }
    // MOVING STRAIGHT TO DONE IS HONOURED DIRECTLY — no confirmation (item 12). Marking a ticket done
    // is an explicit statement that the work is finished; the branch → merge → verify ceremony is the
    // AUTOMATED path, not a gate to argue with the person telling the board. `direct` only skips the
    // workflow's legality check server-side — its REAL guards (an open child bug, cancelation) still
    // apply and still surface as a toast. Same rule as dropping a card on the board's Done column.
    const direct = force || isDoneState(to);
    try {
      const r = await api.transitionTask(t.id, to, direct);
      if (!r.ok) {
        const illegal = (r.events || []).some((e) => e.kind === 'illegal');
        if (illegal && !direct) {
          const ok = await confirmDialog(`Skip the normal flow and move this task straight to “${stLabel(to)}”? (bypasses branch / merge / verification)`, { confirmLabel: `Skip → ${stLabel(to)}` });
          if (ok) return move(to, true);
          return;
        }
        toast((r.events || []).map((e) => e.reason).filter(Boolean)[0] || 'That move isn’t allowed.');
      }
      // pass the FRESH task up so the board + this drawer reflect the new stage INSTANTLY (the stage was
      // persisted on the backend but only showed after the next full refetch — the "stage doesn't change
      // until I edit the due date" bug). On a rejected move r.task is the unchanged task, which is correct.
      onChanged(false, r && r.task);
    } catch (e) { toast(e.message); }
  };

  /* Assignee + Reporter — clean searchable member dropdowns (floating menu, not inline), now RANKED by
     an AI profile→task fit score (/10 + reason) so the reporter sees who's the best fit before assigning. */
  const person = (c) => (c ? { id: c.id || c.user_id, name: c.name, email: c.email, avatar: c.avatar } : {});
  const pickAssignee = async (c) => {
    try { const r = await api.updateTask(t.id, { assignee: person(c) }); onChanged(false, r && r.task); } catch (e) { toast(e.message); }
  };
  const fitBand = (f) => (f >= 8 ? 'hi' : f >= 5 ? 'mid' : 'lo');   // matches .menu__item-score--hi/mid/lo
  const memberItems = (currentId, onPick, withUnassigned) => {
    // best-fit first when scores are in (unscored → bottom, but keeps a stable order otherwise)
    const ranked = [...(members || [])].sort((a, b) =>
      ((fitMap[b.id || b.user_id]?.fit) ?? -1) - ((fitMap[a.id || a.user_id]?.fit) ?? -1));
    return [
      ...(withUnassigned ? [{ label: 'Unassigned', icon: 'user', selected: !currentId, onClick: () => onPick(null) }] : []),
      ...ranked.map((m) => {
        const mid = m.id || m.user_id;
        const f = fitMap[mid];
        const item = {
          // sub = a REAL role/title only (never the email username — that read as noise & broke alignment)
          label: m.name || m.email || 'Member', sub: (m.title || m.role || '').trim() || undefined,
          avatarId: m.avatar, avatarSeed: m.email || m.name,
          selected: currentId === mid, onClick: () => onPick(m),
        };
        if (f && typeof f.fit === 'number') {
          item.score = Math.round(f.fit * 10);       // 0-100 → drives the bar
          item.scoreText = `${f.fit}/10`;            // the /10 readout (not "%")
          item.scoreBand = fitBand(f.fit);
          item.scoreTitle = `Profile fit ${f.fit}/10${f.reason ? ' — ' + f.reason : ''}`;
          item.hint = f.reason ? `Fit ${f.fit}/10 · ${f.reason}` : `Fit ${f.fit}/10`;
        }
        return item;
      }),
    ];
  };
  const assignMenu = (el) => openMenu(el, memberItems(t.assignee?.id, pickAssignee, true), { search: true, placeholder: 'Assign to…' });

  /* ---- rail menus ----------------------------------------------------------- */
  const stageMenu = (el) =>
    openMenu(el, ladder.map((s) => ({
      label: stLabel(s), dot: s === t.status ? fm.color : 'var(--text-3)', selected: s === t.status,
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

  /* ---- AI overview (server-generated via LLM) ------------------------------- */
  const [genBusy, setGenBusy] = useState(false);
  const genOverview = async () => {
    if (genBusy) return;
    setGenBusy(true);
    try {
      const r = await api.regenerateTask(t.id);
      if (r?.overview) { setOverview(r.overview); toast('AI overview generated', { kind: 'accent' }); }
      else { toast('Could not generate overview', { kind: 'warn' }); }
    } catch (e) { toast(e.message); }
    finally { setGenBusy(false); }
  };

  /* ---- section field commit (on blur) --------------------------------------- */
  const commit = (field, value, current) => { if ((value || '') !== (current || '')) save({ [field]: value }); };

  const blockedIds = t.blocked_by || [];
  const openBlockers = blockedIds
    .map((id) => tasks.find((x) => x.id === id))
    .filter((b) => b && !isClosed(b));

  /* attachments — grounded in t.attachments (no invented producer). */
  const attachments = t.attachments || [];

  /* BACK (item 13) — the previous place, never a hardcoded one.
     `backTo` is the ticket UNDERNEATH this one in Act's own stack (ActTab owns it), so the label
     tells the truth before the button is pressed: the parent ticket you drilled in from, else the
     board. Navigation prefers the BROWSER's Back when its previous entry is that same place — then
     this button and the browser's own Back are one action and can never disagree — and falls back
     to popping Act's stack when it isn't (a ticket deep-linked from My tasks, a hard load). */
  useNavStack();                                   // re-render when the stack moves (label freshness)
  const backLabel = backTo ? (backTo.human_id || backTo.task_ref || 'Parent') : 'Board';
  const goBack = () => {
    const prev = navPrevious();
    const wantSub = backTo ? `act/${backTo.id}` : 'act';
    if (prev && prev.section === 'initiatives' && prev.detailId === iid && String(prev.sub || '') === wantSub) {
      navBack(onClose); return;
    }
    onClose();
  };

  return (
    <div className="tkt fade-in">
      {/* ---- top bar / breadcrumb ---- */}
      <div className="tkt-bar">
        {/* BACK = wherever you actually came from (item 13). It walks the BROWSER history, so the
            in-app button and the browser's own Back are literally the same action and can never
            disagree: a sub-ticket opened from its parent returns to that parent, a ticket opened
            from the board returns to the board. `onClose` (pop Act's own stack → board) is the
            FALLBACK, used only when there is no previous in-app entry — i.e. this ticket URL was
            hard-loaded — which is exactly when "Board" is the right answer. */}
        <button className="btn btn--sm btn--ghost" onClick={goBack} style={{ paddingLeft: 6 }}
          title={`Back to ${backLabel}`}>
          <Icon name="chevLeft" size={14} />{backLabel}
        </button>
        <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{t.human_id || t.task_ref}</span>
        {t.kind === 'subbug' && (
          <span className="tchip" style={{ ['--tc']: 'var(--danger)' }}><Ic k="bug" size={11} /> SUB-BUG</span>
        )}
        {t.kind === 'subtask' && (
          <span className="tchip" style={{ ['--tc']: 'var(--accent)' }}><Icon name="subtask" size={11} /> SUBTASK</span>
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
          {canceled ? 'Canceled' : stLabel(t.status)}
        </span>
      </div>

      {/* ---- editable title ---- */}
      <input className="tkt-title" value={title} onChange={(e) => setTitle(e.target.value)}
        onBlur={() => commit('title', title.trim() || t.title, t.title)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} />

      {/* the rail's width lives in act.css (.tkt-grid) so one place owns it and the responsive
          stack below 1080px keeps working — an inline override here silently beat both. */}
      <div className="tkt-grid">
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
              /* the AI write takes seconds — say so IN the section (animated bar + line), not just
                 on the button, so it never looks like the click did nothing (item 10). */
              busy={genBusy}
              busyLabel={overview ? 'Rewriting the overview…' : 'Writing the overview…'}
              action={
                <button className="btn btn--sm btn--ghost" onClick={genOverview} disabled={genBusy}
                  aria-busy={genBusy ? 'true' : undefined}>
                  <Icon name={genBusy ? 'refresh' : 'ai'} size={12} className={genBusy ? 'spin' : undefined} />
                  {genBusy ? 'Generating…' : (overview ? 'Regenerate' : 'Generate with AI')}
                </button>
              } />
            <RichSec eyebrow="DESCRIPTION" value={desc} onChange={setDesc}
              onBlur={() => commit('description', desc, descriptionForEditor(t.description))}
              placeholder="Add a description — context, goal, acceptance…" />
            <RichSec eyebrow={lay.acceptance} value={acceptance} onChange={setAcceptance}
              onBlur={() => commit('acceptance', acceptance, t.acceptance)}
              placeholder={lay.acceptancePh} />
            {/* the 4th prose section is the WORKFLOW's — Technical details / Steps to reproduce /
                Design notes / Notes, or nothing at all on a non-tech ticket (item 9). One backend
                field (`tech`), relabelled per workflow: switching the workflow re-shapes the page
                without moving or dropping a single stored value. */}
            {lay.notes && (
              <RichSec eyebrow={lay.notes} value={tech} onChange={setTech}
                onBlur={() => commit('tech', tech, t.tech)}
                placeholder={lay.notesPh} />
            )}

            {techy && <CodeAnalysisPanel analysis={(analysisTask || t).code_analysis || {}} />}

            {/* attachments — REAL uploads (storage-backed) with live per-file progress */}
            <Attachments t={t} attachments={attachments} save={save} />
          </div>

          {/* card #2 — sub-tasks & bugs (real child tasks) */}
          <div className="tkt-card">
            <div className="tkt-sec">
              <div className="row between" style={{ alignItems: 'center' }}>
                <div className="eyebrow">SUB-TASKS &amp; BUGS{kids.length ? ` · ${subDone}/${kids.length}` : ''}</div>
                <div className="row gap1">
                  <button className="btn btn--sm btn--ghost" title="Create a subtask under this ticket"
                    onClick={() => setSubtaskOpen(true)}>
                    <Icon name="subtask" size={12} />Subtask
                  </button>
                  <button className="btn btn--sm btn--ghost" title="File a bug under this ticket"
                    onClick={() => setBugOpen(true)}>
                    <Ic k="bug" size={12} />Bug
                  </button>
                </div>
              </div>
              {kids.length === 0 && (
                <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 7 }}>
                  No sub-items. Add a sub-task to break down work, or file a bug for a regression.
                </p>
              )}
              {kids.map((c) => <SubBugRow key={c.id} node={c} tasks={tasks} depth={0} onOpen={onOpen} />)}
            </div>
          </div>

          {/* activity / comments */}
          <div className="tkt-activity">
            <Comments t={t} />
          </div>
        </div>

        {/* ============================ RIGHT · rail ============================ */}
        <aside className="tkt-side">
          {/* DETAILS — grouped, not a 9-row table. The old flat list with a hairline under every row
              read as a spreadsheet; four small groups (state · people · planning · links) let the eye
              land on the field it wants. Each value is ONE full-width control, so the click target is
              the whole row and every value starts on the same line. */}
          <div className="tkt-props">
            <div className="tkt-props__h"><Ic k="layers" size={12} />Details</div>

            <div className="tkt-props__grp">
              {/* Stage — the workflow's ladder via Menu → transitionTask */}
              <Prop icon="check" label="Stage" value={
                <button className="tkt-edit" onClick={(e) => stageMenu(e.currentTarget)}>
                  <span className="tkt-pill" style={{ ['--pc']: canceled ? 'var(--text-3)' : done ? 'var(--success)' : fm.color }}>
                    <span className="tkt-pill__dot" />{canceled ? 'Canceled' : stLabel(t.status)}
                  </span>
                  <Icon name="chevDown" size={11} />
                </button>
              } />

              {/* Workflow — swapping it re-binds the ticket AND re-shapes this page (item 9) */}
              <Prop icon="layers" label="Workflow" value={
                <button className="tkt-edit" disabled={!wf || !workflows || workflows.length < 2}
                  title={workflows && workflows.length > 1 ? 'Move this ticket to another workflow' : 'The only workflow on this product'}
                  onClick={(e) => {
                    if (!wf || !workflows || workflows.length < 2) return;
                    openMenu(e.currentTarget, workflows.map((w) => ({
                      label: w.name || w.type || 'Workflow',
                      sub: w.type,
                      dot: w.active ? 'var(--success)' : 'var(--text-3)',
                      selected: (wf.id || wf.type) === (w.id || w.type),
                      onClick: () => save({ workflow_id: w.id }),
                    })));
                  }}>
                  <span className="tchip" style={{ ['--tc']: fm.color }}>{fm.short || fm.label}</span>
                  <span className="tkt-edit__t">{wfName}</span>
                  {workflows && workflows.length > 1 && <Icon name="chevDown" size={11} />}
                </button>
              } />

              {/* Priority — read-only here (it cascades from the initiative's plan settings) */}
              <Prop icon="flag" label="Priority" value={
                <span className="tkt-edit tkt-edit--ro" title={priTitle}>
                  <span className="tkt-pill" style={{ ['--pc']: pm.color }}>
                    <span className="tkt-pill__dot" />{pm.label}
                  </span>
                </span>
              } />
            </div>

            <div className="tkt-props__grp">
              {/* Assignee — searchable, AI fit-ranked member dropdown */}
              <Prop icon="user" label="Assignee" value={
                <button className="tkt-edit" onClick={(e) => assignMenu(e.currentTarget)}>
                  {t.assignee?.id
                    ? <><ActAvatar person={t.assignee} size={20} /><span className="tkt-edit__t">{t.assignee.name || t.assignee.email}</span></>
                    : <><span className="tkt-edit__ph"><Icon name="user" size={12} /></span><span className="tkt-edit__t faint">Unassigned</span></>}
                  <Icon name="chevDown" size={11} />
                </button>
              } />

              {/* Reporter — the creator; read-only (the reporter assigns the Assignee above) */}
              <Prop icon="edit" label="Reporter" value={
                <span className="tkt-edit tkt-edit--ro">
                  {t.reporter?.id || t.reporter?.name
                    ? <><ActAvatar person={t.reporter} size={20} /><span className="tkt-edit__t">{t.reporter.name || t.reporter.email}</span></>
                    : <span className="tkt-edit__t faint">Not recorded</span>}
                </span>
              } />
            </div>

            <div className="tkt-props__grp">
              {/* Estimate — inline field → updateTask({dev_hours}) */}
              <Prop icon="clock" label="Estimate" value={
                <span className="tkt-num">
                  <input className="tkt-num__in" value={est} inputMode="numeric" aria-label="Estimate in hours"
                    onChange={(e) => setEst(e.target.value.replace(/[^0-9]/g, ''))}
                    onBlur={() => { if (Number(est) !== t.dev_hours) save({ dev_hours: Number(est) || 0 }); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} />
                  <span className="tkt-num__u">hours</span>
                </span>
              } />

              {/* Due — DatePicker → updateTask({due}) */}
              <Prop icon="calendar" label="Due" value={
                <button className="tkt-edit" onClick={(e) => dueBtn(e.currentTarget)}>
                  {t.due
                    ? <span className="tkt-edit__t">{fmtDate(t.due) || t.due}</span>
                    : <span className="tkt-edit__t faint">Add a date</span>}
                  <Icon name="chevDown" size={11} />
                </button>
              } />
            </div>

            <div className="tkt-props__grp">
              {/* Blocked by — Menu → setBlockedBy */}
              <Prop icon="link" label="Blocked by" value={
                <button className="tkt-edit" onClick={(e) => blockMenu(e.currentTarget)}>
                  <span className="tkt-edit__chips">
                    {blockedIds.length
                      ? blockedIds.map((id) => {
                          const b = tasks.find((x) => x.id === id) || {};
                          return <span key={id} className="chip chip--mono">{b.human_id || b.task_ref || id.slice(-5)}</span>;
                        })
                      : <span className="tkt-edit__t faint">Nothing</span>}
                  </span>
                  <Icon name="chevDown" size={11} />
                </button>
              } />

              {/* Labels — Menu (toggle) → updateTask({labels}) */}
              <Prop icon="star" label="Labels" value={
                <button className="tkt-edit" onClick={(e) => labelMenu(e.currentTarget)}>
                  <span className="tkt-edit__chips">
                    {labels.length
                      ? labels.map((l) => <span key={l} className="lbl">{l}</span>)
                      : <span className="tkt-edit__t faint">Add a label</span>}
                  </span>
                  <Icon name="chevDown" size={11} />
                </button>
              } />
            </div>
          </div>

          {/* DEV BOX — the git → PR → merge → verify → done pipeline + the REAL Sentry gate. Shown when
              the governing workflow calls for it AND the task is on the tech engine flow (the only one
              that has git/Sentry data behind it). */}
          {showDev && !canceled && <DevPanel t={t} tasks={tasks} onOpen={onOpen} onSkip={() => move('done')}
            onChanged={onChanged} />}

          {/* rail actions — Reopen + Delete.
              The "Move to <next>" / "Advance…" button that used to sit here is GONE (item 7): it was a
              third way to do what the Details rail's Stage row and the board's own status control
              already do, directly above and beside it. One control per job — Stage moves the ticket.

              "Cancel task" was REMOVED on request (2026-07-26). ⚠️ BE HONEST ABOUT WHAT THAT COSTS:
              this was the ONLY cancel affordance for a ticket governed by a real workflow. `canceled`
              is a CROSS-FLAG, not a workflow state, so `wfNext()` can never list it and the Stage
              control does not offer it; the board has no canceled column either. Only the built-in
              fallback ladder (`LEGAL`, used when no workflow resolves) still exposes it. So on the
              normal path a ticket can now be Deleted but not Cancelled — `move('canceled')` and the
              backend transition remain intact, so restoring the button is a one-line revert.
              REOPEN stays: an already-canceled ticket has no other way back. */}
          <div className="tkt-acts">
            {canceled ? (
              <button className="btn btn--sm btn--ghost" style={{ justifyContent: 'center' }}
                /* force=true: a ticket canceled from a LATE stage has no legal arrow back to the first
                   state, so an unforced Reopen was rejected as illegal and did nothing. Reopening is an
                   explicit human decision, exactly like dropping a card on Done. */
                onClick={() => move(ladder[0], true)}>Reopen</button>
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
      {subtaskOpen && (
        <CreateTaskModal
          open={subtaskOpen}
          onClose={() => setSubtaskOpen(false)}
          iid={iid}
          kind="task"
          parentId={t.id}
          members={members}
          tasks={tasks}
          workflow={wf}
          workflows={workflows}
          onCreated={() => { setSubtaskOpen(false); onChanged && onChanged(); }}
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

/* Labelled rich-text section (eyebrow + editor). MODULE-SCOPE so the editor never remounts on a
   keystroke (which would drop focus and the caret).
   The plain <textarea> is now a real formatting surface (item 3) — bold · italic · text size ·
   lists · quote · link · TABLE. It still reads and emits MARKDOWN, so the stored value, the board
   card's snippet, the AI regenerate path and the code-analysis append are all unchanged. */
/* `busy` renders the AI-write progress INSIDE the section (an indeterminate bar + a live line)
   rather than only on the trigger button — a multi-second LLM call with no in-place feedback
   reads as a dead click. Purely additive: without `busy` this renders exactly as before. */
function RichSec({ eyebrow, value, onChange, onBlur, placeholder, action, busy = false, busyLabel = 'Generating…' }) {
  return (
    <div className="tkt-sec">
      <div className="row between" style={{ alignItems: 'center' }}>
        <div className="eyebrow">{eyebrow}</div>{action}
      </div>
      {busy && (
        <div className="tkt-ai-busy" role="status" aria-live="polite">
          <span className="tkt-ai-busy__bar" aria-hidden="true"><i /></span>
          <span className="tkt-ai-busy__l">{busyLabel}</span>
        </div>
      )}
      <RichText value={value} onChange={onChange} onBlur={onBlur} placeholder={placeholder} />
    </div>
  );
}

/* One icon per PHASE of the code-analysis run (item 10) — the log used to be five identical accent
   dots, which said nothing about which step you were reading. The keys are the exact `kind` values
   the backend worker emits (act/api_routes `_append_event`): started · evidence · searching ·
   located · waiting · complete · failed. */
const LOG_STEP = {
  started: { icon: 'bolt', tone: 'run', title: 'Started' },
  evidence: { icon: 'target', tone: 'run', title: 'Grounded the focus areas' },
  searching: { icon: 'search', tone: 'run', title: 'Searching the repository' },
  located: { icon: 'node', tone: 'run', title: 'Located code references' },
  waiting: { icon: 'clock', tone: 'wait', title: 'Waiting out a rate limit' },
  complete: { icon: 'check', tone: 'ok', title: 'Complete' },
  failed: { icon: 'x', tone: 'bad', title: 'Failed' },
  _: { icon: 'dot', tone: 'run', title: 'Processing update' },
};

function CodeAnalysisPanel({ analysis }) {
  const ca = analysis || {};
  if (!ca.status && !(ca.log || []).length) return null;
  const status = ca.status || 'analyzing';
  const tone = status === 'done' ? 'ok' : status === 'failed' ? 'bad' : 'run';
  const label = status === 'done' ? 'Ready' : status === 'failed' ? 'Needs attention' : 'Analyzing';
  const log = Array.isArray(ca.log) ? ca.log : [];
  const locs = Array.isArray(ca.located) ? ca.located : [];
  const issues = Array.isArray(ca.grounded_issues) ? ca.grounded_issues : [];
  const issueLabel = (v) => typeof v === 'string' ? v : (v?.issue || v?.title || v?.statement || 'Grounded issue');
  return (
    <section className={`tkt-sec tkt-analysis tkt-analysis--${tone}`} aria-live={status === 'analyzing' ? 'polite' : undefined}>
      <div className="row between" style={{ alignItems: 'center', gap: 10 }}>
        <div className="eyebrow">AI CODEBASE ANALYSIS</div>
        <span className={`tkt-analysis__status tkt-analysis__status--${tone}`}>
          <span className="dot" />{label}
        </span>
      </div>
      <div className="tkt-analysis__meta">
        {ca.repository ? <span className="mono">{ca.repository}</span> : <span>Approved repository</span>}
        {ca.attempt > 1 ? <span>attempt {ca.attempt}</span> : null}
      </div>
      {ca.summary && <p className="tkt-analysis__summary">{ca.summary}</p>}
      {ca.retry_note && <p className="tkt-analysis__waiting">{ca.retry_note}</p>}
      {ca.error && <p className="tkt-analysis__error">{ca.error}</p>}
      {issues.length > 0 && (
        <div className="tkt-analysis__group">
          <span className="tkt-analysis__label">Grounded focus</span>
          <ul>{issues.slice(0, 6).map((issue, i) => <li key={i}>{issueLabel(issue)}</li>)}</ul>
        </div>
      )}
      {locs.length > 0 && (
        <div className="tkt-analysis__group">
          <span className="tkt-analysis__label">Located code</span>
          <div className="tkt-analysis__locations">
            {locs.slice(0, 8).map((loc, i) => (
              <div className="tkt-analysis__location" key={`${loc.file || 'location'}-${i}`}>
                <code>{loc.file || 'repository reference'}{loc.line ? `:${loc.line}` : ''}</code>
                <span>{loc.why || loc.symbol || 'Relevant implementation reference.'}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {log.length > 0 && (
        <div className="tkt-analysis__group tkt-analysis__logwrap">
          <span className="tkt-analysis__label">Processing log</span>
          <ol className="tkt-analysis__log">
            {log.slice(-8).map((entry, i) => {
              const st = LOG_STEP[entry.kind] || LOG_STEP._;
              return (
                <li key={`${entry.at || 'event'}-${i}`} className={`tkt-analysis__step--${st.tone}`}>
                  <span className="tkt-analysis__stepic" title={st.title}><Icon name={st.icon} size={12} /></span>
                  <span>{entry.message || entry.kind || 'Processing update'}</span>
                  {entry.at ? <time>{fmtDateTime(entry.at)}</time> : null}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}

/* ── ATTACHMENTS ──────────────────────────────────────────────────────────────────
   Files are REALLY uploaded now. The old block only built {name,size,ext} metadata — no bytes
   went anywhere — and then posted it under a key (`attachments`) the update endpoint's whitelist
   didn't accept, so the upload was a no-op twice over. Each file now goes to the workspace storage
   service (which owns the bytes + the download URL), and only the handle is stored on the ticket.

   Every in-flight file gets its OWN placeholder row with a live progress bar, so the upload is
   visible while it happens instead of the list blinking straight to the finished state. Progress is
   REAL (XHR upload events), not a fake timer — the bar tracks bytes actually on the wire, then sits
   at "Saving…" for the brief server-side store step, which XHR genuinely cannot measure. */
function Attachments({ t, attachments, save }) {
  const [queue, setQueue] = useState([]);      // [{key,name,size,ext,pct,phase,error}]
  const inputRef = useRef(null);
  const aliveRef = useRef(true);
  // The flag MUST be re-armed on (re)mount, not only cleared on unmount. React StrictMode (on in
  // dev, next.config.mjs) mounts → unmounts → REMOUNTS every component: the cleanup set this to
  // false and the second mount never set it back, so it stayed false for the component's whole
  // life. Every guarded update then no-opped — the progress bar never moved and the "uploading"
  // placeholder never cleared, which is why it sat there until you navigated away and back
  // (a real remount, with a fresh queue). Assign on the way IN, clear on the way OUT.
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);
  const upd = (key, patch) => {
    if (!aliveRef.current) return;
    setQueue((q) => q.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  };

  const doUpload = async (files) => {
    const picked = Array.from(files || []).filter(Boolean);
    if (!picked.length) return;
    const started = picked.map((f, i) => ({
      key: `${Date.now()}-${i}-${f.name}`,
      name: f.name,
      size: fmtBytes(f.size),
      ext: (f.name.split('.').pop() || '').toLowerCase(),
      pct: 0,
      phase: 'uploading',
      error: '',
    }));
    setQueue((q) => [...q, ...started]);
    const done = [];
    for (let i = 0; i < picked.length; i += 1) {
      const file = picked[i];
      const row = started[i];
      try {
        // eslint-disable-next-line no-await-in-loop
        const res = await uploadWithProgress(file, (pct) => upd(row.key, { pct }));
        if (res && res.ok && res.id) {
          upd(row.key, { pct: 100, phase: 'done' });
          done.push({
            id: res.id,
            name: file.name,
            size: row.size,
            ext: row.ext,
            url: storageDownloadUrl(res.id),
            uploaded_at: new Date().toISOString(),
          });
        } else {
          upd(row.key, { phase: 'error', error: 'Upload failed' });
        }
      } catch (e) {
        upd(row.key, { phase: 'error', error: (e && e.message) || 'Upload failed' });
      }
    }
    if (done.length) {
      // ONE save for the whole batch — `attachments` is a full-list replace, so saving per file
      // would race and the later write would clobber the earlier one's entry.
      await save({ attachments: [...attachments, ...done] });
      toast(`${done.length} file${done.length === 1 ? '' : 's'} attached`);
    }
    // clear the finished placeholders; a FAILED one stays so the user can see what didn't land
    if (aliveRef.current) {
      setTimeout(() => {
        if (aliveRef.current) setQueue((q) => q.filter((it) => it.phase === 'error'));
      }, 450);
    }
  };

  const pending = queue.length > 0;
  return (
    <div className="tkt-sec">
      <div className="row between" style={{ alignItems: 'center' }}>
        <div className="eyebrow">ATTACHMENTS{attachments.length ? ` · ${attachments.length}` : ''}</div>
        {pending && <span className="faint" style={{ fontSize: 'var(--t-2xs)' }}>Uploading…</span>}
      </div>
      <div className="tkt-dropzone"
        onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('tkt-dropzone--over'); }}
        onDragLeave={(e) => { e.currentTarget.classList.remove('tkt-dropzone--over'); }}
        onDrop={(e) => {
          e.preventDefault(); e.currentTarget.classList.remove('tkt-dropzone--over');
          doUpload(e.dataTransfer.files);
        }}>
        <input ref={inputRef} type="file" multiple style={{ display: 'none' }}
          onChange={(e) => { doUpload(e.target.files); e.target.value = ''; }} />
        {(attachments.length || pending) ? (
          <div className="tkt-atts">
            {attachments.map((a, i) => (
              <div key={a.id || `${a.name}-${i}`} className="tkt-att">
                {/* the attachment shows its OWN content (image / first page / text sheet); the
                    id is a real storage item, so the shared thumbnailer serves it. A teammate
                    without storage.view_all 404s on someone else's upload → glyph, by design. */}
                <FileThumb it={toFileItem(a)} size={22} />
                {a.id ? (
                  <a className="tkt-att__n tkt-att__link" href={a.url || storageDownloadUrl(a.id)}
                    target="_blank" rel="noreferrer" title={`Download ${a.name}`}>{a.name}</a>
                ) : (
                  <span className="tkt-att__n">{a.name}</span>
                )}
                <span className="tkt-att__m mono">{a.size || ''}</span>
                <button className="btn btn--icon btn--ghost" style={{ marginLeft: 'auto', padding: 2 }}
                  title="Remove attachment"
                  onClick={() => save({ attachments: attachments.filter((_, k) => k !== i) })}>
                  <Icon name="x" size={11} />
                </button>
              </div>
            ))}
            {queue.map((u) => (
              <div key={u.key} className={`tkt-att tkt-att--up${u.phase === 'error' ? ' tkt-att--err' : ''}`}>
                <span className="tkt-sub__ic">
                  {u.phase === 'error' ? <Icon name="x" size={14} /> : <span className="tkt-att__spin" />}
                </span>
                <span className="tkt-att__n">{u.name}</span>
                <span className="tkt-att__m mono">
                  {u.phase === 'error' ? u.error
                    : u.phase === 'done' ? 'Done'
                      : u.pct >= 100 ? 'Saving…' : `${u.pct}%`}
                </span>
                <span className="tkt-att__bar" aria-hidden="true">
                  <span className="tkt-att__bar-fill" style={{ width: `${u.phase === 'error' ? 100 : u.pct}%` }} />
                </span>
              </div>
            ))}
            <button className="btn btn--sm btn--ghost" style={{ marginTop: 6 }}
              onClick={() => inputRef.current && inputRef.current.click()}>
              <Icon name="plus" size={12} />Add file
            </button>
          </div>
        ) : (
          <div className="tkt-dropzone__empty" style={{ textAlign: 'center', padding: '16px 0', cursor: 'pointer' }}
            onClick={() => inputRef.current && inputRef.current.click()}>
            <p className="faint" style={{ fontSize: 'var(--t-xs)' }}>Drop files here, or click to browse</p>
          </div>
        )}
      </div>
    </div>
  );
}

function fmtBytes(n) {
  const b = Number(n) || 0;
  if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
  if (b > 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}

/* Sub-bug tree row (recursive) — real child tasks, read-only rows. */
function SubBugRow({ node, tasks, depth, onOpen }) {
  const kids = childrenOf(node.id, tasks);
  const closed = isClosed(node);
  return (
    <>
      <div className={`tkt-sub${onOpen ? ' tkt-sub--open' : ''}`} style={{ marginLeft: depth * 16 }}
        role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined}
        onClick={onOpen ? () => onOpen(node.id) : undefined}
        onKeyDown={onOpen ? (e) => { if (e.key === 'Enter') onOpen(node.id); } : undefined}>
        <span className="tkt-sub__ic" style={{
          color: closed ? 'var(--success)'
            : node.kind === 'subbug' ? 'var(--danger)'
              : node.kind === 'subtask' ? 'var(--accent)' : 'var(--text-3)',
        }}>
          {closed ? <Ic k="check" size={12} />
            : node.kind === 'subbug' ? <Ic k="bug" size={12} />
              : node.kind === 'subtask' ? <Icon name="subtask" size={12} />
                : <Ic k="dot" size={12} />}
        </span>
        <span className="mono faint" style={{ fontSize: 'var(--t-xs)', flex: 'none' }}>{node.human_id || node.task_ref}</span>
        <span className="grow" style={closed ? { textDecoration: 'line-through', color: 'var(--text-3)' } : undefined}>{node.title}</span>
        <span className="spill" style={{ flex: 'none' }}>
          <span className="spill__dot" style={{ background: closed ? 'var(--success)' : (FLOW_META[node.flow] || FLOW_META.tech).color }} />
          {closed ? 'Done' : STATUS_LABEL[node.status]}
        </span>
        {node.assignee?.id && <ActAvatar person={node.assignee} size={15} />}
      </div>
      {kids.map((k) => <SubBugRow key={k.id} node={k} tasks={tasks} depth={depth + 1} onOpen={onOpen} />)}
    </>
  );
}

/* ── DEVELOPMENT — branch→PR→merge→verify→done pipeline + the REAL Sentry verifying gate ──────────
   A readable, glanceable panel: a stepper, a one-line rollup, git links, the gate check-rows, a live
   soak countdown, and the matched-error cards from the Sentry attribution engine (act/sentry_gate). */
const DEV_LADDER = ['todo', 'in_progress', 'in_review', 'merged', 'verifying', 'done'];
const DEV_STEPS = [
  { key: 'branch', label: 'Branch', at: 'in_progress' },
  { key: 'pr', label: 'PR', at: 'in_review' },
  { key: 'merged', label: 'Merged', at: 'merged' },
  { key: 'verify', label: 'Verify', at: 'verifying' },
  { key: 'done', label: 'Done', at: 'done' },
];

function _tms(s) { if (!s) return 0; const d = new Date(s.length <= 10 ? `${s}T00:00:00` : s).getTime(); return isNaN(d) ? 0 : d; }
function _msLeft(g, now) { const e = _tms(g.window_until); return e ? Math.max(0, e - now) : 0; }
function _fmtLeft(ms) {
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60);
  if (h >= 1) return `${h}h ${m % 60}m`;
  if (m >= 1) return `${m}m`;
  return `${Math.max(0, Math.floor(ms / 1000))}s`;
}

function DevPanel({ t, tasks, onOpen, onSkip, onChanged }) {
  const g = t.gate || {}, sen = g.sentry || {}, git = t.git || {};
  const verifying = t.status === 'verifying';
  const [busy, setBusy] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [dlg, setDlg] = useState(false);

  // live 1s tick only while actively watching → the soak countdown stays honest without polling the server
  useEffect(() => {
    if (!verifying || sen.state !== 'watching') return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [verifying, sen.state]);

  // pull live GitHub state once when a branch exists but was never synced (drawer open)
  useEffect(() => {
    if (git.branch && !git.dev_synced_at && !git.demo) {
      setRefreshing(true);
      api.refreshGithub(t.id).then(() => onChanged()).catch(() => {}).finally(() => setRefreshing(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.id, git.branch]);

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); onChanged(); } catch (e) { toast(e.message); } finally { setBusy(''); }
  };
  const verify = (body) => run('verify', () => api.verifyTask(t.id, body));
  const scan = () => run('scan', () => api.sentryCheck(t.id));
  const refresh = () => run('refresh', () => api.refreshGithub(t.id));
  const merge = async () => {
    if (!(await confirmDialog(`Merge “${git.branch}” → ${git.base_branch || 'main'}? This merges the branch on GitHub and moves the task to Verifying.`, { confirmLabel: 'Merge' }))) return;
    run('merge', () => api.mergeBranch(t.id, {}));
  };

  return (
    <div className="tkt-props tkt-props--dev">
      <div className="tkt-props__h"><Ic k="branch" size={13} />Development</div>
      <DevStepper status={t.status} />
      <DevRollup t={t} now={now} />
      <DevRows t={t} tasks={tasks} onOpen={onOpen} onNewBranch={() => setDlg(true)} />
      {verifying && <GateBody t={t} now={now} onChanged={onChanged} />}
      <DevMaster t={t} busy={busy} refreshing={refreshing} merge={merge} verify={verify} scan={scan}
        refresh={refresh} onSkip={onSkip} onNewBranch={() => setDlg(true)} />
      <DemoSeam t={t} onChanged={onChanged} />
      {dlg && <CreateBranchDialog t={t} onClose={() => setDlg(false)} onChanged={onChanged} />}
    </div>
  );
}

/* premium minimal progress track — a hairline rail with refined nodes; the current node has a soft accent ring. */
function DevStepper({ status }) {
  const cur = DEV_LADDER.indexOf(status);
  return (
    <div className="dev-track">
      {DEV_STEPS.map((s, i) => {
        const idx = DEV_LADDER.indexOf(s.at);
        const state = cur > idx ? 'done' : cur === idx ? (s.at === 'done' ? 'done' : 'now') : 'todo';
        return (
          <React.Fragment key={s.key}>
            {i > 0 && <span className={`dev-seg${cur >= idx ? ' is-done' : ''}`} />}
            <div className={`dev-node dev-node--${state}`}>
              <span className="dev-node__dot">{state === 'done' ? <Ic k="check" size={9} /> : null}</span>
              <span className="dev-node__label">{s.label}</span>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}

function _rollup(t, now) {
  const g = t.gate || {}, sen = g.sentry || {}, sched = t.sched || {};
  // a regression bounced the task out of Verifying → say so + the next step (not the vague "not yet verified").
  if ((g.bounced || sched.cause?.kind === 'regression') && !['verifying', 'done'].includes(t.status)) {
    const ref = sched.cause?.child_ref;
    return { tone: 'bad', ic: 'warn', text: `Regression — fix bug${ref ? ` ${ref}` : ''}, then it re-verifies automatically` };
  }
  if (t.status === 'done') return { tone: 'ok', ic: 'check', text: 'Done — verified clean' };
  if (t.status !== 'verifying') return { tone: 'idle', ic: 'clock', text: 'Not yet in verification' };
  if (sen.state === 'fired') return { tone: 'bad', ic: 'warn', text: 'Regression detected — bug filed' };
  const review = (sen.candidates || []).filter((c) => c.tier === 'medium').length;
  if (review) return { tone: 'wait', ic: 'warn', text: `${review} possible error${review > 1 ? 's' : ''} to review` };
  if (sen.connected === false) return { tone: 'idle', ic: 'shield', text: 'Sentry not connected' };
  const left = _msLeft(g, now);
  if (sen.state === 'watching' && left > 0) return { tone: 'wait', ic: 'shield', text: `Watching for regressions · ${_fmtLeft(left)} left` };
  return { tone: 'ok', ic: 'check', text: 'No new errors — clear to ship' };
}
function DevRollup({ t, now }) {
  const r = _rollup(t, now);
  return <div className={`dev-roll dev-roll--${r.tone}`}><Ic k={r.ic} size={13} /><span>{r.text}</span></div>;
}

/* The ONE master action button + a ▾ dropdown holding every other action for the stage. GitHub-style
   split button — the primary is the obvious "move this forward", the caret reveals the rest. */
function DevMaster({ t, busy, refreshing, merge, verify, scan, refresh, onSkip, onNewBranch }) {
  const openMenu = useMenu();
  const g = t.git || {}, qa = (t.gate || {}).qa || {};
  const hasBranch = !!g.branch;
  const merged = g.pr_state === 'merged' || ['merged', 'verifying', 'done'].includes(t.status);
  const canMerge = hasBranch && !merged && ['in_progress', 'in_review', 'merged'].includes(t.status);
  const verifying = t.status === 'verifying';
  const done = t.status === 'done';

  // PRIMARY (master) action — one per stage
  let primary;
  if (done) primary = { label: 'Done', ic: 'check', disabled: true };
  else if (verifying) primary = { label: 'Mark clear → Done', ic: 'check', key: 'verify', on: () => verify({ ci: 'pass', sentry: 'clean', qa_result: qa.required ? 'pass' : undefined }) };
  else if (canMerge) primary = { label: `Merge → ${g.base_branch || 'main'}`, ic: 'merge', key: 'merge', on: merge };
  else if (!hasBranch) primary = { label: 'Create branch', ic: 'plusbranch', on: onNewBranch };
  else primary = { label: 'Skip → Done', ic: 'check', on: onSkip };

  // SECONDARY actions → the ▾ menu. Only the two verify-stage checks live here; status MOVES are NOT here
  // (they're in the details Stage dropdown, so no duplication).
  const sec = [];
  if (verifying) {
    sec.push({ label: refreshing ? 'Scanning…' : 'Scan Sentry now', icon: 'refresh', onClick: scan });
    sec.push({ label: 'Report a bug', icon: 'flag', onClick: () => verify({ qa_result: 'fail' }) });
  }

  return (
    <div className="dev-master">
      <button className="dev-master__btn" disabled={!!busy || primary.disabled} onClick={primary.on}>
        <Ic k={primary.ic} size={13} />{busy && busy === primary.key ? 'Working…' : primary.label}
      </button>
      {sec.length > 0 && (
        <button className="dev-master__more" disabled={!!busy} aria-label="More actions"
          onClick={(e) => openMenu(e.currentTarget, sec)}><Ic k="caret" size={14} /></button>
      )}
    </div>
  );
}

/* ── Jira "Development" rows: Open-in-tool · Create branch · N commits · N pull requests · N builds ─── */
function _rel(s) {
  if (!s) return '';
  const d = new Date(s).getTime(); if (isNaN(d)) return '';
  const sec = Math.floor((Date.now() - d) / 1000);
  if (sec < 60) return 'just now';
  const m = Math.floor(sec / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  const dd = Math.floor(h / 24); if (dd < 30) return `${dd}d ago`;
  const mo = Math.floor(dd / 30); if (mo < 12) return `${mo} month${mo === 1 ? '' : 's'} ago`;
  return `${Math.floor(mo / 12)}y ago`;
}
function _openTools(repoFull, branch) {
  if (!repoFull || !branch) return [];
  const b = encodeURIComponent(branch);
  return [
    { label: 'github.dev', url: `https://github.dev/${repoFull}/tree/${b}` },
    { label: 'VS Code (vscode.dev)', url: `https://vscode.dev/github/${repoFull}/tree/${b}` },
    { label: 'Codespaces', url: `https://codespaces.new/${repoFull}/tree/${b}` },
  ];
}
function _prBadge(prs) {
  if (prs.some((p) => p.state === 'open')) return 'open';
  if (prs.some((p) => p.merged || p.state === 'merged')) return 'merged';
  return 'closed';
}

function DevRows({ t, tasks, onOpen, onNewBranch }) {
  const g = t.git || {};
  const [pop, setPop] = useState('');
  const rootRef = useRef(null);
  const bugs = childrenOf(t.id, tasks || []).filter((k) => k.kind === 'subbug');
  const openBugs = bugs.filter((b) => !isClosed(b));
  // close an open row popover on any outside click (Open-in-tool / commits / PRs / bugs)
  useEffect(() => {
    if (!pop) return undefined;
    const onDoc = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setPop(''); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [pop]);
  const hasBranch = !!g.branch;
  const commits = g.commits || [];
  const prs = g.pull_requests || [];
  const checks = g.checks || {};
  const repoFull = g.repo_full_name || g.repo || '';

  if (!hasBranch) {
    return (
      <div className="dev-rows">
        <div className="dev-rows__hint dev-rows__hint--lead">Link a GitHub branch to <b className="strong">{t.task_ref}</b> to track its commits, PRs &amp; builds here — or skip it and just track the task. The button below is your one action.</div>
      </div>
    );
  }

  return (
    <div className="dev-rows" ref={rootRef}>
      {/* Open in coding tool */}
      <div className="dev-row">
        <Ic k="external" size={13} className="dev-row__ic" />
        <button className="dev-row__main" onClick={() => setPop(pop === 'open' ? '' : 'open')}>
          <span className="dev-row__label">Open in coding tool</span><Ic k="chevron" size={11} />
        </button>
        {pop === 'open' && (
          <div className="dev-pop">
            {_openTools(repoFull, g.branch).map((o) => (
              <a key={o.label} className="dev-pop__it" href={o.url} target="_blank" rel="noreferrer" onClick={() => setPop('')}>{o.label}</a>
            ))}
          </div>
        )}
      </div>

      {/* Branch */}
      <div className="dev-row">
        <Ic k="branch" size={13} className="dev-row__ic" />
        <a className="dev-row__main" href={g.branch_url || '#'} target="_blank" rel="noreferrer">
          <span className="dev-row__label mono">{g.branch}</span>
        </a>
        {g.demo && <span className="dev-row__badge dev-row__badge--closed">demo</span>}
      </div>

      {/* N commits */}
      <div className="dev-row">
        <Ic k="commit" size={13} className="dev-row__ic" />
        <button className="dev-row__main" onClick={() => commits.length && setPop(pop === 'commits' ? '' : 'commits')}>
          <span className="dev-row__label">{commits.length} commit{commits.length === 1 ? '' : 's'}</span>
          {commits[0]?.date && <span className="dev-row__sub">{_rel(commits[0].date)}</span>}
        </button>
        {pop === 'commits' && commits.length > 0 && (
          <div className="dev-pop">
            {commits.slice(0, 15).map((c, i) => (
              <a key={c.sha || i} className="dev-pop__it" href={c.url || '#'} target="_blank" rel="noreferrer">
                <span className="mono dev-pop__sha">{c.short || (c.sha || '').slice(0, 7)}</span>
                <span className="dev-pop__msg">{c.message}</span>
              </a>
            ))}
          </div>
        )}
      </div>

      {/* N pull requests + state */}
      <div className="dev-row">
        <Ic k="pr" size={13} className="dev-row__ic" />
        <button className="dev-row__main" onClick={() => prs.length && setPop(pop === 'prs' ? '' : 'prs')}>
          <span className="dev-row__label">{prs.length} pull request{prs.length === 1 ? '' : 's'}</span>
          {prs.length > 0 && <span className={`dev-row__badge dev-row__badge--${_prBadge(prs)}`}>{_prBadge(prs).toUpperCase()}</span>}
        </button>
        {pop === 'prs' && prs.length > 0 && (
          <div className="dev-pop">
            {prs.map((p) => (
              <a key={p.number} className="dev-pop__it" href={p.url || '#'} target="_blank" rel="noreferrer">
                <span className="mono dev-pop__sha">#{p.number}</span>
                <span className="dev-pop__msg">{p.title}</span>
                <span className={`dev-row__badge dev-row__badge--${p.state}`}>{(p.state || '').toUpperCase()}</span>
              </a>
            ))}
          </div>
        )}
      </div>

      {/* N builds failing + Fix */}
      {(checks.total > 0 || checks.failing > 0) && (
        <div className="dev-row">
          <Ic k="build" size={13} className="dev-row__ic" />
          <span className="dev-row__main">
            <span className={`dev-check__dot dev-check__dot--${checks.failing > 0 ? 'bad' : checks.pending ? 'wait' : 'ok'}`} />
            <span className="dev-row__label">{checks.failing > 0 ? `${checks.failing} build${checks.failing === 1 ? '' : 's'} failing`
              : checks.pending ? `${checks.pending} build${checks.pending === 1 ? '' : 's'} running` : 'All builds passing'}</span>
          </span>
          {checks.failing > 0 && checks.url && <a className="dev-row__fix" href={checks.url} target="_blank" rel="noreferrer"><Ic k="warn" size={11} />Fix</a>}
        </div>
      )}

      {/* N bugs — the regressions/bugs to fix (auto-filed by the Sentry gate + manual). Click → popover list. */}
      {bugs.length > 0 && (
        <div className="dev-row">
          <Ic k="bug" size={13} className="dev-row__ic" />
          <button className="dev-row__main" onClick={() => setPop(pop === 'bugs' ? '' : 'bugs')}>
            <span className={`dev-check__dot dev-check__dot--${openBugs.length > 0 ? 'bad' : 'ok'}`} />
            <span className="dev-row__label">{bugs.length} bug{bugs.length === 1 ? '' : 's'}</span>
            {openBugs.length > 0 && <span className="dev-row__badge dev-row__badge--fail">{openBugs.length} to fix</span>}
            <Ic k="chevron" size={11} />
          </button>
          {pop === 'bugs' && (
            <div className="dev-pop">
              {bugs.map((b) => (
                <button key={b.id} className="dev-pop__it" onClick={() => { setPop(''); onOpen && onOpen(b.id); }}>
                  <span className={`dev-check__dot dev-check__dot--${isClosed(b) ? 'ok' : 'bad'}`} style={{ flex: 'none' }} />
                  <span className="mono dev-pop__sha">{b.human_id || b.task_ref}</span>
                  <span className="dev-pop__msg">{b.title}</span>
                  <span className={`dev-row__badge dev-row__badge--${isClosed(b) ? 'merged' : 'open'}`}>{isClosed(b) ? 'FIXED' : (STATUS_LABEL[b.status] || 'OPEN')}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {g.demo && <div className="dev-empty" style={{ margin: '10px 14px 4px' }}><Ic k="external" size={14} /><span>Demo — connect GitHub with write access for live branch / commit / build data.</span></div>}
    </div>
  );
}

function CreateBranchDialog({ t, onClose, onChanged }) {
  const openMenu = useMenu();
  const g = t.git || {};
  const [repos, setRepos] = useState(null);
  const [repo, setRepo] = useState(g.repo_full_name || g.repo || '');
  const [base, setBase] = useState(g.base_branch || 'main');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    const kind = t.kind === 'subbug' ? 'bug' : 'feat';
    const ref = (t.task_ref || t.human_id || 'task').toLowerCase();
    const slug = (t.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
    setName(`${kind}/${ref}${slug ? `-${slug}` : ''}`);
    api.listRepos().then((r) => {
      setRepos(r.repos || []); setConnected(!!r.connected);
      if (!repo && (r.repos || []).length) { setRepo(r.repos[0].full_name); setBase(r.repos[0].default_branch || 'main'); }
    }).catch(() => setRepos([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickRepo = (el) => openMenu(el, (repos || []).map((r) => ({
    label: r.full_name, sub: `default: ${r.default_branch}`, selected: r.full_name === repo,
    onClick: () => { setRepo(r.full_name); setBase(r.default_branch || 'main'); },
  })), { search: true, placeholder: 'Search repositories…' });

  const create = async () => {
    setBusy(true);
    try {
      // the backend links an already-existing branch and returns ok:true, so a plain create covers both.
      const r = await api.createBranch(t.id, { repo_full_name: repo, branch_name: name, base_branch: base });
      if (!r.ok) { toast(r.error || 'Could not create the branch'); setBusy(false); return; }
      onChanged(); onClose();
    } catch (e) { toast(e.message); setBusy(false); }
  };

  return (
    <div className="dev-dlg-back" onClick={onClose}>
      <div className="dev-dlg" onClick={(e) => e.stopPropagation()}>
        <div className="dev-dlg__h"><Ic k="plusbranch" size={15} />Create branch</div>
        {!connected && <div className="dev-empty" style={{ margin: '0 0 10px' }}><Ic k="external" size={14} /><span>GitHub isn’t connected — this creates a <b className="strong">demo</b> branch. Connect GitHub for a real one.</span></div>}
        <label className="dev-dlg__l">Repository</label>
        <button className="dev-dlg__sel" onClick={(e) => pickRepo(e.currentTarget)}>
          <span className={repo ? 'mono' : 'faint'}>{repo || (repos === null ? 'Loading…' : 'Select a repository')}</span><Ic k="chevron" size={12} />
        </button>
        <label className="dev-dlg__l">Branch name</label>
        <input className="dev-dlg__in mono" value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
        <label className="dev-dlg__l">Create from</label>
        <input className="dev-dlg__in mono" value={base} onChange={(e) => setBase(e.target.value)} placeholder="main" spellCheck={false} />
        <div className="dev-dlg__acts">
          <button className="btn btn--sm btn--ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn--sm btn--accent" onClick={create} disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create branch'}</button>
        </div>
      </div>
    </div>
  );
}

function GateBody({ t, now, onChanged }) {
  const g = t.gate || {}, sen = g.sentry || {}, ci = g.ci || {}, qa = g.qa || {};
  const cands = sen.candidates || [];
  const notConnected = sen.connected === false;
  const left = _msLeft(g, now);

  const ciTxt = ci.state === 'unknown' ? 'Not connected — Sentry-only' : (ci.state || 'pending');
  const ciTone = ci.state === 'pass' ? 'ok' : ci.state === 'fail' ? 'bad' : ci.state === 'unknown' ? 'idle' : 'wait';
  const senTxt = notConnected ? 'Sentry not connected'
    : sen.state === 'fired' ? 'Regression filed'
    : sen.state === 'clean' ? 'No new errors'
    : left > 0 ? `Watching · ${_fmtLeft(left)} left` : 'Window elapsed — clear';
  const senTone = notConnected ? 'idle' : sen.state === 'fired' ? 'bad' : sen.state === 'clean' ? 'ok' : 'wait';

  return (
    <div className="dev-gate">
      <div className="dev-gate__h">Verification gate</div>
      <div className="dev-checks">
        <CheckRow ic="shield" name="CI" tone={ciTone} text={ciTxt} required />
        <CheckRow ic="warn" name="Error watch" tone={senTone} text={senTxt} required
          detail={sen.scanned_at ? `scanned ${fmtDateTime(sen.scanned_at)}` : ''} />
        {qa.required && <CheckRow ic="user" name="QA sign-off" tone={qa.result === 'pass' ? 'ok' : qa.result === 'fail' ? 'bad' : 'wait'}
          text={qa.result === 'pass' ? 'Passed' : qa.result === 'fail' ? 'Failed' : 'Awaiting tester'} required />}
      </div>

      {notConnected
        ? <div className="dev-empty"><Ic k="shield" size={14} /><span>Connect <b className="strong">Sentry</b> for this workspace to catch regressions automatically during the soak window.</span></div>
        : sen.state === 'watching' && left >= 0 && <SoakCard g={g} sen={sen} now={now} left={left} />}

      {cands.length > 0 && (
        <div className="dev-errs">
          <div className="dev-errs__h">{cands.length} matched error{cands.length > 1 ? 's' : ''}</div>
          {cands.map((c, i) => <ErrorCard key={c.signal_id || c.fingerprint || i} c={c} t={t} onChanged={onChanged} />)}
        </div>
      )}
    </div>
  );
}

function CheckRow({ ic, name, tone, text, detail, required }) {
  return (
    <div className="dev-check">
      <span className={`dev-check__dot dev-check__dot--${tone}`} />
      <Ic k={ic} size={12} />
      <b className="dev-check__name">{name}</b>
      {required && <span className="dev-check__req">required</span>}
      <span className="dev-check__txt">{text}{detail ? <span className="dev-check__det"> · {detail}</span> : null}</span>
    </div>
  );
}

function SoakCard({ g, sen, now, left }) {
  const start = _tms(sen.anchor_at || sen.merged_at || g.entered_at);
  const end = _tms(g.window_until);
  const total = end && start ? end - start : 0;
  const pct = total ? Math.max(0, Math.min(100, Math.round(((now - start) / total) * 100))) : 0;
  return (
    <div className="dev-soak">
      <div className="dev-soak__top">
        <Ic k="clock" size={13} /><b>Soak window</b>
        <span className="dev-soak__left">{left > 0 ? `${_fmtLeft(left)} left` : 'complete'}</span>
      </div>
      <div className="dev-soak__bar"><span className="dev-soak__fill" style={{ width: `${pct}%` }} /></div>
      <div className="dev-soak__hint">Auto-marks <b className="strong">Done</b> if it stays clean; a regression auto-files a bug &amp; bounces this task.</div>
    </div>
  );
}

function ErrorCard({ c, t, onChanged }) {
  const [busy, setBusy] = useState(false);
  const file = async () => {
    setBusy(true);
    try {
      await api.fileBug(t.id, { title: c.title, reason: `Filed from the Sentry gate — ${c.culprit || 'matched error'}.`, issue_url: c.permalink || '', tie: c.tie || 'time', fingerprint: c.fingerprint || '', sentry: c });
      onChanged();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const stats = [
    (c.total_count != null ? `${c.total_count} events` : (c.count != null ? `${c.count} events` : '')),
    (c.user_count ? `${c.user_count} users` : ''),
    (c.occurrences > 1 ? `${c.occurrences} occurrences` : ''),
  ].filter(Boolean).join(' · ');
  const tierClass = c.tier === 'medium' ? 'review' : c.tier === 'strong' ? 'strong' : 'weak';
  return (
    <div className={`dev-err dev-err--${tierClass}`}>
      <div className="dev-err__top">
        <span className="dev-err__ttl">{c.title || c.culprit || 'Error'}</span>
        <span className={`dev-pill dev-pill--${tierClass}`}>{Math.round((c.score || 0) * 100)}% {c.tier === 'medium' ? 'review' : c.tier}</span>
      </div>
      {(c.culprit || stats) && <div className="dev-err__meta">{c.culprit ? <code>{c.culprit}</code> : null}{c.culprit && stats ? ' · ' : ''}{stats}</div>}
      {(c.matched_keys || []).length > 0 && <div className="dev-err__sig">why: {(c.matched_keys || []).join(', ')}</div>}
      <div className="dev-err__foot">
        {c.permalink && <a className="dev-err__lnk" href={c.permalink} target="_blank" rel="noreferrer"><Ic k="link" size={11} />View in Sentry</a>}
        {kgSignalIds(c.signal_ids || []).length > 0 && (
          <button
            type="button"
            className="dev-err__lnk"
            style={{ background: 'none', border: 0, cursor: 'pointer', font: 'inherit' }}
            onClick={() => openDataFilter({ nodeIds: kgSignalIds(c.signal_ids || []), title: `Sentry · ${c.title || c.culprit || 'error'}` })}
          ><Ic k="link" size={11} />View in Data</button>
        )}
        {c.already_filed
          ? <span className="dev-err__filed"><Ic k="check" size={11} />Bug filed</span>
          : c.tier === 'medium' && <button className="btn btn--sm btn--danger" disabled={busy} onClick={file}><Ic k="bug" size={11} />{busy ? 'Filing…' : 'File as bug'}</button>}
      </div>
    </div>
  );
}

/* The DEMO seam — the original simulate-events buttons, collapsed. The real path is the Sentry gate above. */
function DemoSeam({ t, onChanged }) {
  const ev = async (kind, payload) => {
    try { const r = await api.hook(kind, { task_id: t.id, ref: t.task_ref, ...payload }); if (!r.ok) toast(r.reason || 'No match'); onChanged(); }
    catch (e) { toast(e.message); }
  };
  // A REAL branch means real GitHub owns the git lifecycle (Create branch / Merge → main). Showing the demo
  // git buttons (Branch pushed / PR opened / PR merged) alongside them = two merge paths = confusing. So with
  // a real branch, the demo seam ONLY offers "Simulate a Sentry error" — the one thing you can't do without
  // real error data. Without a real branch (GitHub not connected) it keeps the full git simulation.
  const realBranch = !!((t.git || {}).branch && !(t.git || {}).demo);
  const btns = [];
  if (!realBranch && t.status === 'todo') btns.push(['branch', { branch: `feat/${t.task_ref}` }, 'Branch pushed']);
  if (!realBranch && t.status === 'in_progress') btns.push(['pr_open', { pr_url: '#', pr_number: 1 }, 'PR opened']);
  if (!realBranch && t.status === 'in_review') btns.push(['pr_merge', { merge_sha: 'abc123' }, 'PR merged']);
  if (t.status === 'verifying') btns.push(['sentry', { title: 'Sentry error', tie: 'time' }, 'Simulate a Sentry error']);
  if (!btns.length) return null;
  return (
    <details className="dev-demo">
      <summary>{realBranch ? 'Testing · simulate a Sentry error (no real error data)' : 'Demo · simulate incoming git / Sentry events'}</summary>
      <div className="row gap2 wrap" style={{ padding: '4px 14px 12px' }}>
        {btns.map(([k, p, label]) => <button key={label} className="btn btn--sm" onClick={() => ev(k, p)}>{label}</button>)}
      </div>
    </details>
  );
}

/* ── ACTIVITY DIFF (item 6) ────────────────────────────────────────────────────────────────────
   Every "what changed" line the backend journals is one string in a fixed shape — `_diff_task_fields`
   in act/api_routes.py writes "<old> → <new>" for scalars and `_text_detail` writes “old” → “new”
   (or `cleared (was “old”)`) for prose. There are no separate old/new COLUMNS on activity_events, so
   the split happens here, on the ONE format our own backend produces.
   Split on the FIRST arrow: each side is clipped to 250 chars server-side, so a value that itself
   contains an arrow is the only ambiguity and the first occurrence is the correct read. When the
   line isn't a diff at all (a comment excerpt, an attachment name) we fall through and render it
   verbatim — never guess. */
const IS_CHANGE = /^act\.task_.*(_changed|_healed)$/;
const DIFF_ARROW = ' → ';
const unquote = (s) => String(s == null ? '' : s).trim()
  .replace(/^[“”"']+/, '').replace(/[“”"']+$/, '').trim();

function activityDiff(detail) {
  const d = String(detail || '');
  if (!d) return null;
  const i = d.indexOf(DIFF_ARROW);
  if (i >= 0) {
    const from = unquote(d.slice(0, i));
    const to = unquote(d.slice(i + DIFF_ARROW.length));
    return (from || to) ? { from, to } : null;
  }
  const cleared = /^cleared\s*\(\s*was\s*([\s\S]*?)\s*\)\s*$/i.exec(d);
  if (cleared) { const from = unquote(cleared[1]); return from ? { from, to: '' } : null; }
  return null;
}

function ActivityDiff({ diff }) {
  return (
    <div className="tkt-diff">
      <span className={`tkt-diff__v tkt-diff__v--old${diff.from ? '' : ' is-none'}`}>{diff.from || 'empty'}</span>
      <Icon name="arrowR" size={11} className="tkt-diff__arw" />
      <span className={`tkt-diff__v tkt-diff__v--new${diff.to ? '' : ' is-none'}`}>{diff.to || 'empty'}</span>
    </div>
  );
}

/* The emoji set offered on a comment — deliberately small (Slack/GitHub keep the quick bar short). */
const REACTIONS = ['👍', '🎉', '👀', '🚀', '❤️', '😄', '😕'];

/* One comment (root or reply) — body, reply affordance, and its reaction bar. */
function CommentRow({ c, t, me, depth, onReply, onReload, replying }) {
  const [picker, setPicker] = useState(false);
  const pickRef = useRef(null);
  // close the emoji picker on any outside click
  useEffect(() => {
    if (!picker) return undefined;
    const onDoc = (e) => { if (pickRef.current && !pickRef.current.contains(e.target)) setPicker(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [picker]);

  const reactions = (c.reactions && typeof c.reactions === 'object') ? c.reactions : {};
  const people = (c.reaction_people && typeof c.reaction_people === 'object') ? c.reaction_people : {};
  const react = async (emoji) => {
    setPicker(false);
    try { await api.reactToComment(t.id, c.id, emoji); onReload(); }
    catch (e) { toast((e && e.message) || 'Could not react'); }
  };
  const entries = Object.entries(reactions).filter(([, who]) => (who || []).length);

  return (
    <div className={`tkt-cmt${depth ? ' tkt-cmt--reply' : ''}`}>
      <span className="tkt-act__a">
        <ActAvatar person={c.author?.name ? c.author : { name: 'Act' }} size={depth ? 20 : 24} />
      </span>
      <div className="tkt-cmt__b">
        <div className="tkt-cmt__head">
          <b className="strong">{c.author?.name || 'Act'}</b>
          {c.created_at && <span className="mono faint tkt-cmt__ts">{fmtDateTime(c.created_at)}</span>}
        </div>
        <div className="tkt-cmt__body">{c.body}</div>

        <div className="tkt-cmt__foot">
          {entries.map(([emoji, who]) => {
            const mine = me && who.includes(me);
            const names = who.map((u) => (people[u] || {}).name || 'Someone');
            return (
              <button key={emoji} type="button"
                className={`tkt-rx${mine ? ' tkt-rx--mine' : ''}`}
                title={`${names.join(', ')} reacted with ${emoji}`}
                onClick={() => react(emoji)}>
                <span className="tkt-rx__e">{emoji}</span>
                <span className="tkt-rx__n">{who.length}</span>
              </button>
            );
          })}
          <span className="tkt-cmt__acts" ref={pickRef}>
            <button type="button" className="tkt-cmt__act" title="Add a reaction"
              onClick={() => setPicker((p) => !p)}>
              <Icon name="smile" size={13} />
            </button>
            {!depth && (
              <button type="button" className={`tkt-cmt__act${replying ? ' tkt-cmt__act--on' : ''}`}
                title="Reply to this comment" onClick={() => onReply(c.id)}>
                <Icon name="reply" size={13} />Reply
              </button>
            )}
            {picker && (
              <span className="tkt-rxpick">
                {REACTIONS.map((e) => (
                  <button key={e} type="button" className="tkt-rxpick__b" onClick={() => react(e)}>{e}</button>
                ))}
              </span>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

/* Activity — the ticket's comment thread (with per-comment replies + reactions) and its history log. */
function Comments({ t }) {
  const [tab, setTab] = useState('comments');
  const [list, setList] = useState(null);
  const [v, setV] = useState('');
  const [rv, setRv] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [activities, setActivities] = useState(null);
  const [me, setMe] = useState('');
  const load = useCallback(() => { api.listComments(t.id).then((r) => setList(r.comments || [])).catch(() => setList([])); }, [t.id]);
  const loadAct = useCallback(() => { api.getTaskActivity(t.id).then((r) => setActivities((r && (r.events || r.activity)) || [])).catch(() => setActivities([])); }, [t.id]);
  useEffect(() => { load(); }, [load]);
  // the signed-in user's id — needed to render the "you reacted" state on the reaction chips
  useEffect(() => {
    let alive = true;
    authApi.me()
      .then((u) => { if (alive) setMe(((u && (u.user || u)) || {}).id || ''); })
      .catch(() => { /* chips just lose their "mine" highlight */ });
    return () => { alive = false; };
  }, []);
  // Activity reloads whenever the ticket is EDITED too (onChanged bumps `t`), so an edit made while
  // the tab is open shows up without a manual refresh.
  useEffect(() => { if (tab === 'activity') loadAct(); }, [tab, loadAct, t.updated_at]);
  const add = async () => { if (!v.trim()) return; try { await api.addComment(t.id, v); setV(''); load(); } catch (e) { toast(e.message); } };
  const addReply = async () => { if (!rv.trim() || !replyTo) return; try { await api.addComment(t.id, rv, replyTo); setRv(''); setReplyTo(''); load(); } catch (e) { toast(e.message); } };
  const childrenOf = (parentId) => (list || []).filter((c) => c.parent_id === parentId);
  const roots = (list || []).filter((c) => !c.parent_id);
  return (
    <>
      <div className="row gap1" style={{ marginBottom: 8 }}>
        <button className={`btn btn--sm ${tab === 'comments' ? 'btn--accent' : 'btn--ghost'}`} onClick={() => setTab('comments')}>Comments ({list ? list.length : '…'})</button>
        <button className={`btn btn--sm ${tab === 'activity' ? 'btn--accent' : 'btn--ghost'}`} onClick={() => setTab('activity')}>Activity</button>
      </div>
      {tab === 'activity' ? (
        <>
          {activities === null && (
            <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 7 }}>Loading the history…</p>
          )}
          {activities && activities.length === 0 && (
            <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 7 }}>
              No activity yet — every change to this ticket is recorded here.
            </p>
          )}
          {(activities || []).map((a, i) => {
            // A change reads as an OLD → NEW pair: what it was in red, what it became in green
            // (item 6). Anything that isn't a diff (a comment excerpt, an attachment name) keeps
            // the old treatment — short inline, long in its own quoted block.
            // ONLY a real field change is a diff. `act.task_commented` journals the raw comment
            // body as `detail`, and "move this from To Do → In Progress" would otherwise render as
            // a struck-red / green pair. The action id is authoritative; the string is not.
            const diff = IS_CHANGE.test(a.action || '') ? activityDiff(a.detail) : null;
            const long = !diff && (a.detail || '').length > 60;
            return (
              <div key={a.id || i} className="tkt-act tkt-act--log">
                <span className="tkt-act__a"><ActAvatar person={a.actor?.name ? a.actor : { name: 'System' }} size={20} /></span>
                <div className="tkt-act__b" style={{ fontSize: 'var(--t-sm)' }}>
                  <b className="strong">{a.actor?.name || 'System'}</b> {a.title}
                  {a.detail && !diff && !long ? <span className="faint"> — {a.detail}</span> : null}
                  <span className="mono faint tkt-cmt__ts">{a.ts ? fmtDateTime(a.ts) : ''}</span>
                  {diff ? <ActivityDiff diff={diff} /> : null}
                  {a.detail && long ? <div className="tkt-act__detail">{a.detail}</div> : null}
                </div>
              </div>
            );
          })}
        </>
      ) : (
        <>
          {list && list.length === 0 && (
            <p className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 7 }}>No comments yet — start the thread.</p>
          )}
          {roots.map((c) => (
            <div key={c.id}>
              <CommentRow c={c} t={t} me={me} depth={0} replying={replyTo === c.id}
                onReply={(id) => { setReplyTo(replyTo === id ? '' : id); setRv(''); }} onReload={load} />
              {childrenOf(c.id).map((r) => (
                <CommentRow key={r.id} c={r} t={t} me={me} depth={1} onReply={() => {}} onReload={load} />
              ))}
              {replyTo === c.id && (
                <div className="tkt-cbar tkt-cbar--reply">
                  <input className="tkt-input grow" value={rv} onChange={(e) => setRv(e.target.value)}
                    placeholder={`Reply to ${c.author?.name || 'this comment'}…`} autoFocus
                    onKeyDown={(e) => { if (e.key === 'Enter') addReply(); if (e.key === 'Escape') { setReplyTo(''); setRv(''); } }} />
                  <button className="btn btn--sm btn--accent" onClick={addReply} disabled={!rv.trim()}>
                    <Icon name="reply" size={12} />Reply
                  </button>
                  <button className="btn btn--sm btn--ghost" onClick={() => { setReplyTo(''); setRv(''); }}>Cancel</button>
                </div>
              )}
            </div>
          ))}
          <div className="tkt-cbar">
            <input className="tkt-input grow" value={v} onChange={(e) => setV(e.target.value)} placeholder="Add a comment…"
              onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
            <button className="btn btn--sm btn--accent" onClick={add} disabled={!v.trim()}><Icon name="share" size={12} />Send</button>
          </div>
        </>
      )}
    </>
  );
}
