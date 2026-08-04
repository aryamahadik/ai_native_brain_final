// Act → PlanTable renders THREE surfaces, chosen by the `view` prop (ActTab switches):
//   • view="list"  → ActListView  — tasks grouped by phase (reference ActListView, .lst)
//   • view="table" → ActTableView — a flat ID/TASK/TYPE/ASSIGNEE/PRIORITY/STAGE/EST grid (.atbl)
//   • view="plan"  → the original build-plan editor (set hours / blocked-by / assignee, then Compute)
// List/Table rows click through to the existing TaskDrawer via onOpen(id). The plan editor keeps its
// live wiring (updateTask / setBlockedBy / schedule) unchanged.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from '@/lib/notify';
import { Table, Select, Chip, TaskChip, Button, Icon, useAtmos, useMenu, positionAnchored } from '@/components/atmos-ui';
import api from '@/lib/actApi';
import PeoplePicker from './PeoplePicker';
import {
  FLOW_META, PRIORITY_META, PHASE_META, PHASE_OF, PHASE_ORDER, priToTag,
  STATUS_LABEL, ActAvatar, isClosed,
  taskWorkflow, wfPhaseOf, wfLabel, phaseOfTask, isTaskClosed,
  wfMoveCheck, wfMoveMenuItems,
} from './util';
import { ActEmpty } from './BoardView';

// ---- shared Act atoms (reference ActTypeChip / ActPrioTag / ActStagePill) ------------------------
function ActTypeChip({ flow, bug }) {
  const meta = bug ? { short: 'Bug', color: '#c0432f' } : (FLOW_META[flow] || FLOW_META.tech);
  return <span className="tchip" style={{ '--tc': meta.color }}>{meta.short}</span>;
}
function ActPrioTag({ priority }) {
  const pr = PRIORITY_META[priority] || PRIORITY_META.medium;
  return (
    <span className="prio" title={`Priority · ${pr.label}`}>
      <span className="prio__dot" style={{ background: pr.color }} />{priToTag(priority)}
    </span>
  );
}
/* The stage cell. Read-only until it is given a way to move the task, at which point it becomes the
   SAME control the board card carries: a pill that opens the shared "move to…" menu. The list used to
   be the only surface where a stage could be seen but not changed, which meant switching to List
   silently cost you the ability to work.

   The workflow is resolved PER ROW (`taskWorkflow`), not taken from a board selection — a list is a
   cross-workflow surface, so each task's own state machine decides what it may do next. */
function ActStagePill({ t, wfBy, workflows, onMove, canEdit = true }) {
  const openMenu = useMenu();
  const w = taskWorkflow(t, wfBy, workflows);
  const ph = w ? wfPhaseOf(w, t.status) : PHASE_OF(t.status);
  const lbl = w ? wfLabel(w, t.status) : (STATUS_LABEL[t.status] || t.status);
  const dot = <span className="spill__dot" style={{ background: (PHASE_META[ph] || PHASE_META.progress).color }} />;

  // No mover wired in (the Table surface), no workflow resolved, or no permission → the old static pill.
  if (!onMove || !w || !canEdit) return <span className="spill">{dot}{lbl}</span>;
  return (
    <button type="button" className="spill spill--btn" title={`${lbl} — change stage`}
      onClick={(e) => {
        e.stopPropagation();          // the row itself opens the task drawer
        openMenu(e.currentTarget, wfMoveMenuItems(w, t.status, (to) => onMove(t, w, to)));
      }}>
      {dot}<span className="spill__t">{lbl}</span><Icon name="chevDown" size={10} />
    </button>
  );
}
const ActLabels = ({ labels }) => (labels && labels.length
  ? labels.map((l) => <span key={l} className="lbl">{l}</span>) : null);

const isBug = (t) => t.kind === 'subbug';
const isBlocked = (t) => (t.blocked_by || []).length > 0
  || (t.cross_flags || []).includes('blocked') || (t.cross_flags || []).includes('blocked_in_progress');

const PRI_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
// comparator bound to the workflows so phase ordering respects each task's own workflow.
const cmpBy = (wfBy, workflows) => (a, b) => (
  PHASE_ORDER.indexOf(phaseOfTask(a, wfBy, workflows)) - PHASE_ORDER.indexOf(phaseOfTask(b, wfBy, workflows))
  || (PRI_RANK[a.priority] ?? 2) - (PRI_RANK[b.priority] ?? 2)
  || ((a.human_id || a.id) > (b.human_id || b.id) ? 1 : -1)
);

/* "Compute schedule" is HIDDEN in the UI (2026-07-26, product decision) but deliberately kept
   alive end to end: the handler below, `lib/actApi.schedule`, and the backend
   `act/api_routes.act_schedule` route are all untouched, so flipping this one constant back to
   `true` restores the button exactly as it was. Do NOT delete the handler with the button. */
const SHOW_COMPUTE_SCHEDULE = false;

export default function PlanTable({
  iid, view = 'plan', tasks, allTasks, members, workflows, wfBy,
  canEdit = true, onChanged, onComputed, onOpen, onTransition,
}) {
  /* One mover for the whole surface: validate against the TASK'S OWN workflow, then hand the
     already-decided `force` to the same optimistic transition the board drives. */
  const move = onTransition
    ? (t, w, to) => {
      const v = wfMoveCheck(w, t.status, to);
      if (!v.ok) { if (v.reason) toast(v.reason); return; }
      onTransition(t.id, to, v.force);
    }
    : null;
  if (view === 'list') return <ActListView tasks={tasks} wfBy={wfBy} workflows={workflows} onOpen={onOpen} onMove={move} canEdit={canEdit} />;
  if (view === 'table') return <ActTableView tasks={tasks} wfBy={wfBy} workflows={workflows} onOpen={onOpen} onMove={move} canEdit={canEdit} />;
  return <PlanEditor iid={iid} tasks={allTasks || tasks} members={members} onChanged={onChanged} onComputed={onComputed} />;
}

// ---- LIST — grouped by phase (reference ActListView) --------------------------------------------
function ActListView({ tasks, wfBy, workflows, onOpen, onMove, canEdit }) {
  const top = tasks.filter((t) => !t.parent_id);
  if (!top.length) return <ActEmpty />;
  const groups = PHASE_ORDER
    .map((k) => [PHASE_META[k].label, top.filter((t) => phaseOfTask(t, wfBy, workflows) === k), PHASE_META[k].color])
    .filter((g) => g[1].length);
  return (
    <div className="lst">
      <div className="lst-head">
        <span className="lst-c-title">Task</span>
        <span className="lst-c-as">Assignee</span>
        <span className="lst-c-pri">Priority</span>
        <span className="lst-c-st">Stage</span>
        <span className="lst-c-est">Est</span>
        <span className="lst-c-due">Hours</span>
      </div>
      {groups.map((g, gi) => {
        const rows = g[1].slice().sort(cmpBy(wfBy, workflows));
        const doneN = rows.filter((t) => isTaskClosed(t, wfBy, workflows)).length;
        return (
          <div key={gi} className="lst-group">
            <div className="lst-group__h">
              <span className="lst-group__dot" style={{ background: g[2] }} />
              <span className="lst-group__t">{g[0]}</span>
              <span className="lst-group__n">{rows.length}</span>
              <span className="lst-group__pct faint mono">{doneN}/{rows.length} done</span>
            </div>
            {rows.map((t) => <ActListRow key={t.id} t={t} wfBy={wfBy} workflows={workflows} onOpen={onOpen} onMove={onMove} canEdit={canEdit} />)}
          </div>
        );
      })}
    </div>
  );
}
function ActListRow({ t, wfBy, workflows, onOpen, onMove, canEdit }) {
  const bug = isBug(t);
  return (
    <div className="lst-row" data-open={t.id} onClick={() => onOpen && onOpen(t.id)}>
      <span className="lst-c-title">
        <span className="lst-id">{t.human_id || t.task_ref || t.id}</span>
        <ActTypeChip flow={t.flow} bug={bug} />
        <span className={`lst-title ${isTaskClosed(t, wfBy, workflows) ? 'lst-title--done' : ''}`}>
          {bug && <><span className="kb-flag"><Icon name="flag" size={10} /></span>{' '}</>}
          {t.title}
        </span>
        {isBlocked(t) && <span className="lst-blk" title="Blocked"><Icon name="link" size={11} /></span>}
        <ActLabels labels={t.labels} />
      </span>
      <span className="lst-c-as">
        {t.assignee?.id
          ? <><ActAvatar person={t.assignee} size={18} /><span className="lst-as__n">{t.assignee.name}</span></>
          : <span className="faint" style={{ fontSize: 11 }}>Unassigned</span>}
      </span>
      <span className="lst-c-pri"><ActPrioTag priority={t.priority} /></span>
      <span className="lst-c-st"><ActStagePill t={t} wfBy={wfBy} workflows={workflows} onMove={onMove} canEdit={canEdit} /></span>
      <span className="lst-c-est mono">{t.dev_hours ? `${t.dev_hours}h` : '—'}</span>
      <span className="lst-c-due mono">{t.dev_hours ? `${t.dev_hours}h` : '—'}</span>
    </div>
  );
}

// ---- TABLE — flat grid (reference ActTableView) -------------------------------------------------
function ActTableView({ tasks, wfBy, workflows, onOpen, onMove, canEdit }) {
  const top = tasks.filter((t) => !t.parent_id);
  if (!top.length) return <ActEmpty />;
  const rows = top.slice().sort(cmpBy(wfBy, workflows));
  return (
    <div className="atbl">
      <table>
        <thead>
          <tr>
            <th>ID</th><th>Task</th><th>Type</th><th>Assignee</th>
            <th>Priority</th><th>Stage</th><th className="ar">Est</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const bug = isBug(t);
            return (
              <tr key={t.id} data-open={t.id} onClick={() => onOpen && onOpen(t.id)} style={{ cursor: 'pointer' }}>
                <td className="mono atbl-id">{t.human_id || t.task_ref || t.id}</td>
                <td className="atbl-t">
                  {bug && <><span className="kb-flag"><Icon name="flag" size={10} /></span>{' '}</>}
                  <span className={isTaskClosed(t, wfBy, workflows) ? 'lst-title--done' : ''}>{t.title}</span>
                </td>
                <td><ActTypeChip flow={t.flow} bug={bug} /></td>
                <td>
                  {t.assignee?.id
                    ? <span className="row gap1" style={{ alignItems: 'center' }}><ActAvatar person={t.assignee} size={18} /><span style={{ fontSize: 12 }}>{t.assignee.name}</span></span>
                    : <span className="faint" style={{ fontSize: 11 }}>Unassigned</span>}
                </td>
                <td><ActPrioTag priority={t.priority} /></td>
                <td><ActStagePill t={t} wfBy={wfBy} workflows={workflows} onMove={onMove} canEdit={canEdit} /></td>
                <td className="ar mono">{t.dev_hours ? `${t.dev_hours}h` : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---- PLAN EDITOR — the original build-plan grid (unchanged wiring) ------------------------------
/* The plan table's assignee popover.

   It used to be a `position:absolute` card inside the `<td>`. That is why it looked broken: the panel
   is ~260px wide and the ranked list is tall, so inside a scrolling table cell it was CLIPPED by the
   table's overflow, overlapped the rows underneath, and ran off the bottom of the pane with no way to
   reach the last teammate. It also had no height cap.

   This is the same contract every other overlay in the app uses (atmos-ui Menu): PORTAL to the
   unzoomed body host, `position:fixed`, self-zoom to the density, and place it with `positionAnchored`
   — which flips up/left near a viewport edge and clamps both axes. Portaling to `host` is required,
   not cosmetic: a fixed+zoomed element rendered inside `.app{zoom:var(--zoom)}` is double-zoomed, so
   the math would land it density× too far right. Re-anchors on scroll/resize so it stays glued to its
   trigger while the board scrolls underneath. */
function AssignPopover({ anchorEl, children }) {
  const ref = useRef(null);
  const { density, host } = useAtmos() || {};
  const z = density || 1;

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !anchorEl) return undefined;
    let frame = null;
    const place = () => {
      const rect = anchorEl.getBoundingClientRect?.();
      if (!rect) return;
      const { left, top } = positionAnchored(rect, node, { z, gap: 6 });
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    };
    place();
    const schedule = () => { if (frame) cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);      // capture → any scrolling ancestor
    window.visualViewport?.addEventListener('resize', schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.visualViewport?.removeEventListener('resize', schedule);
    };
  }, [anchorEl, z]);

  const tree = (
    <div ref={ref} className="card act-assign-pop"
      style={{
        position: 'fixed', left: -9999, top: -9999, zoom: z,
        zIndex: 'var(--z-pop, calc(var(--z-modal) + 2))',
        width: 292, padding: 10,
        // never taller than the viewport — the list scrolls INSIDE instead of running off the pane
        maxHeight: `calc((100vh - 24px) / ${z})`, overflowY: 'auto',
      }}>
      {children}
    </div>
  );
  return host ? createPortal(tree, host) : tree;
}

function PlanEditor({ iid, tasks, members, onChanged, onComputed }) {
  const [pickFor, setPickFor] = useState(null);
  const [busy, setBusy] = useState(false);
  const anchorRefs = useRef({});   // task id → its trigger element (the popover anchors to it)
  const top = tasks.filter((t) => !t.parent_id);

  // The assignee popover is an in-flow `.card`, not a Menu, so it has no scrim to click away on —
  // without this it could only be dismissed by re-clicking its own trigger or picking someone.
  useEffect(() => {
    if (!pickFor) return undefined;
    const onDown = (e) => { if (!e.target.closest('.act-assign-pop, .act-assign-btn')) setPickFor(null); };
    const onKey = (e) => { if (e.key === 'Escape') setPickFor(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [pickFor]);

  const setHours = async (tid, h) => { try { await api.updateTask(tid, { dev_hours: Number(h) || 0 }); onChanged(); } catch (e) { toast(e.message); } };
  const setAssignee = async (tid, m) => { try { await api.updateTask(tid, { assignee: m ? { id: m.id, name: m.name, email: m.email, avatar: m.avatar } : {} }); onChanged(); } catch (e) { toast(e.message); } };
  const setBlocked = async (tid, list) => { try { await api.setBlockedBy(tid, list); onChanged(); } catch (e) { toast(e.message); } };

  const compute = async () => {
    setBusy(true);
    try { const r = await api.schedule(iid); onComputed && onComputed(r); toast('Schedule computed.'); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };

  const totalHours = top.reduce((a, t) => a + (t.dev_hours || 0), 0);

  return (
    <div className="col gap3">
      <div className="row between" style={{ alignItems: 'center' }}>
        <span className="muted" style={{ fontSize: 'var(--t-sm)' }}>Plan the work — set hours, dependencies &amp; owners</span>
        {SHOW_COMPUTE_SCHEDULE && (
          <Button variant="accent" pill icon="chart" disabled={busy} onClick={compute}>{busy ? 'Computing…' : 'Compute schedule'}</Button>
        )}
      </div>
      <Table>
        <thead><tr><th>Task</th><th>Flow</th><th>Hours</th><th>Blocked by</th><th>Assignee</th></tr></thead>
        <tbody>
          {top.map((t) => {
            const fm = FLOW_META[t.flow] || FLOW_META.tech;
            const sibs = top.filter((x) => x.id !== t.id);
            const dhm = t.dev_hours_meta || {};
            return (
              <tr key={t.id}>
                <td>
                  <span className="mono faint" style={{ fontSize: 'var(--t-xs)', marginRight: 8 }}>{t.human_id || t.task_ref}</span>
                  <span>{t.title}</span>
                </td>
                <td><TaskChip color={fm.color}>{fm.label}</TaskChip></td>
                <td>
                  <span className="row gap1" style={{ alignItems: 'center' }}>
                    <input className="input mono" type="number" min="0" defaultValue={t.dev_hours || 0}
                      style={{ width: 52, height: 26, padding: '0 6px', fontSize: 'var(--t-sm)' }}
                      onBlur={(e) => setHours(t.id, e.target.value)} />
                    <span className="faint mono" style={{ fontSize: 10 }} title={dhm.label}>{dhm.overridden ? 'you' : `n=${dhm.n_similar ?? 0}`}</span>
                  </span>
                </td>
                <td>
                  <div className="row gap1" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    {(t.blocked_by || []).map((b) => {
                      const bt = tasks.find((x) => x.id === b);
                      return (
                        <Chip key={b} mono onClose={() => setBlocked(t.id, t.blocked_by.filter((x) => x !== b))}>
                          {bt?.task_ref || b.slice(-5)}
                        </Chip>
                      );
                    })}
                    <Select value="" placeholder="+ block" width={72} sm
                      onChange={(id) => id && setBlocked(t.id, [...(t.blocked_by || []), id])}
                      options={sibs.filter((s) => !(t.blocked_by || []).includes(s.id)).map((s) => ({ value: s.id, label: `${s.task_ref} ${s.title.slice(0, 20)}` }))} />
                  </div>
                </td>
                <td>
                  {/* A real control, not a bare <button>. It had no border, no padding and no hover,
                      so the browser's default focus ring was the ONLY thing that ever outlined it —
                      which is why it read as a broken input box after clicking. */}
                  <button type="button" ref={(el) => { anchorRefs.current[t.id] = el; }}
                    className={`act-assign-btn${pickFor === t.id ? ' is-open' : ''}`}
                    aria-haspopup="listbox" aria-expanded={pickFor === t.id}
                    onClick={() => setPickFor(pickFor === t.id ? null : t.id)}>
                    {t.assignee?.id
                      ? <><ActAvatar person={t.assignee} size={20} /><span className="act-assign-btn__n">{t.assignee.name}</span></>
                      : <><span className="act-assign-btn__ph"><Icon name="user" size={12} /></span><span className="act-assign-btn__n faint">Assign…</span></>}
                    <Icon name="chevDown" size={12} className="act-assign-btn__c" />
                  </button>
                  {pickFor === t.id && (
                    <AssignPopover anchorEl={anchorRefs.current[t.id]}>
                      <PeoplePicker iid={iid} task={t} members={members} current={t.assignee?.id}
                        onPick={(cnd) => { setAssignee(t.id, cnd); setPickFor(null); }} />
                      {t.assignee?.id && (
                        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8, borderTop: '1px solid var(--hairline)', paddingTop: 8 }}>
                          <button type="button" className="act-assign-clear"
                            onClick={() => { setAssignee(t.id, null); setPickFor(null); }}>Unassign</button>
                        </div>
                      )}
                    </AssignPopover>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <div className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>
        Total estimate: <b className="text" style={{ color: 'var(--text-strong)' }}>{totalHours}h</b> across {top.length} tasks
      </div>
    </div>
  );
}
