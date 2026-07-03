"use client";
/* ============================================================================
   CREATE TASK / BUG — the shared "New task" flow.
   Faithful React port of app/js/views/initiatives.js `createModal()`: an
   atmos-ui <Modal> with a Task / Bug segmented toggle at the top, then the full
   creation form. It is opened from BOTH the My-tasks board and an initiative's
   Act pane; the caller passes the initiative it should file into (or lets the
   modal default to the current pool) and receives the finished ticket back via
   onCreate.

   The toggle swaps a handful of fields between the two modes (exactly like the
   reference):
     • Task → "Type · workflow" + "Priority"
     • Bug  → "Severity"        + "Under task (optional)"
   Technical details only appear for techy drafts (a bug, or an Engineering task).

   Every interactive control is atmos-ui (Modal / Select / DatePicker / Menu /
   Avatar / Button) — NO native <select>. Static labels/rows use the real act.css
   .ntm* classes so the popup matches the vanilla create modal 1:1.

   NO setState during render: all setX run inside event handlers; the draft is
   reset from props inside an `open`-keyed effect, never in the render body.
   ============================================================================ */
import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import {
  Avatar, Button, DatePicker, FileBadge, Menu, Modal, Select, useToast,
  type MenuItem, type SelectOption,
} from "@/components/atmos-ui";
import {
  ATT_SAMPLES, INIS, INI_ORDER, LADDERS, PRIO, SEV_LABEL, SEV_PRI, TEAM, TYPE,
  aiOverviewFor, createTicket, iniKeyForId, memName, ticketsInIni,
  type IniKey, type NewTicketDraft, type Priority,
  type Severity, type TaskType, type Ticket,
} from "@/lib/data/tasks";

type CreateMode = "task" | "bug" | "subtask";

/* techy drafts (a bug, or an Engineering task) get the Technical details field. */
const isTechyDraft = (mode: CreateMode, type: TaskType) => mode === "bug" || type === "tech";

/* fresh draft — assignee / owner seed to the signed-in account (ME). A sub-task
   inherits its parent's workflow type; everything else starts on Engineering. */
function freshDraft(ini: IniKey, mode: CreateMode, parent: string | null = null, parentType: TaskType = "tech"): NewTicketDraft {
  // a sub-task inherits its parent's workflow, but "bug" isn't a task workflow —
  // a sub-task under a bug falls back to Engineering.
  const subType: TaskType = parentType === "bug" ? "tech" : parentType;
  return {
    mode, ini, title: "", type: mode === "subtask" ? subType : "tech",
    assignee: "al", owner: "al", pri: "P3", severity: "S2",
    est: 8, due: null, blockedBy: [], parent,
    overview: "", desc: "", acceptance: "", tech: "", attachments: [],
  };
}

export default function CreateTaskModal({
  open, onClose, initiativeId, defaultMode = "task", lockMode = false,
  parentId = null, parentType = "tech", pool, onCreate,
}: {
  open: boolean;
  onClose: () => void;
  /** real initiative id (lib/data.ts, e.g. "i1") this files into; omit on My tasks. */
  initiativeId?: string;
  defaultMode?: CreateMode;
  /** when true, HIDE the Task/Bug toggle and lock the modal to `defaultMode`. */
  lockMode?: boolean;
  /** parent ticket id the created item files under (sub-task / bug). */
  parentId?: string | null;
  /** the parent ticket's workflow type — a sub-task inherits it. */
  parentType?: TaskType;
  /** the live in-session pool, so new ids don't collide with session-created ones. */
  pool?: Ticket[];
  onCreate: (t: Ticket) => void;
}) {
  const toast = useToast();

  /* resolve the initiative the form files into. When opened from an initiative we
     lock to its IniKey; from My tasks it defaults to the first and stays editable. */
  const lockedKey = initiativeId ? iniKeyForId(initiativeId) : null;
  const startKey: IniKey = lockedKey ?? "A";

  const [d, setD] = useState<NewTicketDraft>(() => freshDraft(startKey, defaultMode, parentId, parentType));

  /* one shared Menu popover at a time (mirrors the reference's single popover). */
  const [menu, setMenu] = useState<{ el: HTMLElement; items: MenuItem[]; search?: boolean; placeholder?: string } | null>(null);
  const openMenu = (el: HTMLElement, items: MenuItem[], opt?: { search?: boolean; placeholder?: string }) =>
    setMenu({ el, items, search: opt?.search, placeholder: opt?.placeholder });

  /* reset the draft each time the modal opens (never during render). */
  useEffect(() => {
    if (open) { setD(freshDraft(startKey, defaultMode, parentId, parentType)); setMenu(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const patch = (p: Partial<NewTicketDraft>) => setD((prev) => ({ ...prev, ...p }));

  const subtask = d.mode === "subtask";
  const techy = isTechyDraft(d.mode, d.type);
  /* start stage + workflow name follow the draft's type ladder — a bug uses the
     bug ladder; a task/sub-task uses its type's ladder (a sub-task's is inherited
     from its parent). */
  const startStage = d.mode === "bug" ? LADDERS.bug[0].name : LADDERS[d.type][0].name;
  const wfName = d.mode === "bug" ? TYPE.bug.label : TYPE[d.type].label;

  /* ---- option sets for the Selects --------------------------------------------- */
  const typeOpts: SelectOption[] = (["tech", "design", "nontech"] as TaskType[]).map((k) => ({
    value: k, label: TYPE[k].label, sub: TYPE[k].short, dot: TYPE[k].color,
  }));
  const sevOpts: SelectOption[] = (["S1", "S2", "S3", "S4"] as Severity[]).map((s) => ({
    value: s, label: `${s} · ${SEV_LABEL[s]}`, dot: PRIO[SEV_PRI[s]].color,
  }));
  const priOpts: SelectOption[] = (["P1", "P2", "P3", "P4"] as Priority[]).map((p) => ({
    value: p, label: `${p} · ${PRIO[p].label}`, dot: PRIO[p].color,
  }));
  const memberOpts: SelectOption[] = TEAM.map((id) => ({ value: id, label: memName(id), avatar: memName(id) }));
  const iniOpts: SelectOption[] = INI_ORDER.map((k) => ({
    value: k, label: `${INIS[k].code} · ${INIS[k].name}`, dot: INIS[k].color,
  }));

  /* parent (bug only) + blocked-by menus, scoped to the chosen initiative. */
  const parentMenu = (el: HTMLElement) => {
    const pool = ticketsInIni(d.ini).filter((t) => !t.bug);
    openMenu(el, [
      { label: "None", selected: !d.parent, onClick: () => patch({ parent: null }) },
      { sep: true, label: "" },
      ...pool.map((o) => ({ label: o.title, sub: o.id, selected: d.parent === o.id, onClick: () => patch({ parent: o.id }) })),
    ], { search: true, placeholder: "Under task…" });
  };
  const blockMenu = (el: HTMLElement) => {
    const pool = ticketsInIni(d.ini).filter((t) => t.id !== d.parent);
    openMenu(el, [
      { label: "Nothing — not blocked", selected: !d.blockedBy.length, onClick: () => patch({ blockedBy: [] }) },
      { sep: true, label: "" },
      ...pool.map((o) => ({
        label: o.title, sub: o.id, icon: "flag", selected: d.blockedBy.includes(o.id),
        onClick: () => setD((prev) => ({
          ...prev,
          blockedBy: prev.blockedBy.includes(o.id) ? prev.blockedBy.filter((x) => x !== o.id) : [...prev.blockedBy, o.id],
        })),
      })),
    ], { search: true, placeholder: "Block on…" });
  };
  const attMenu = (el: HTMLElement) =>
    openMenu(el, ATT_SAMPLES.map((a) => ({
      label: a.name, sub: a.size, icon: "file",
      onClick: () => setD((prev) => ({ ...prev, attachments: [...prev.attachments, { ...a, by: "al" }] })),
    })), { placeholder: "Attach a file…" });

  const genOverview = () =>
    patch({ overview: aiOverviewFor({ title: d.title, type: d.type, ini: d.ini, bug: d.mode === "bug" }) });

  const removeAtt = (i: number) => setD((prev) => ({ ...prev, attachments: prev.attachments.filter((_, k) => k !== i) }));

  const create = () => {
    const t = createTicket(d, pool);
    onCreate(t);
    toast(`${t.id} created`, { kind: "success" });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow={`ACT · NEW ${d.mode === "bug" ? "BUG" : subtask ? "SUB-TASK" : "TASK"}`}
      title={d.mode === "bug" ? "File a bug" : subtask ? "Create a sub-task" : "Create a task"}
      wide
      footer={
        <>
          <Button pill onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill onClick={create}><Icon name="check" size={13} />Create</Button>
        </>
      }
    >
      <div className="ntm">
        {/* Task / Bug toggle — hidden when the mode is locked (sub-task / bug from a ticket). */}
        {!lockMode && (
          <div className="ntm-seg">
            <button className={d.mode === "task" ? "is-on" : ""} onClick={() => patch({ mode: "task" })}>
              <Icon name="check" size={12} />Task
            </button>
            <button className={d.mode === "bug" ? "is-on" : ""} onClick={() => patch({ mode: "bug" })}>
              <Icon name="flag" size={12} />Bug
            </button>
          </div>
        )}

        {/* Headline / Title */}
        <div className="ntm-f">
          <span className="ntm-k">{subtask ? "Headline" : "Title"}</span>
          <input className="input" placeholder={d.mode === "bug" ? "What broke?" : subtask ? "What's the sub-task?" : "What needs doing?"}
            value={d.title} onChange={(e) => patch({ title: e.target.value })} />
        </div>

        {/* field grid — hidden for a sub-task (headline / description / attachment only). */}
        {!subtask && (
        <div className="ntm-grid">
          {/* Initiative — only editable when opened from My tasks (no lock). */}
          {!lockedKey && (
            <div className="ntm-f">
              <span className="ntm-k">Initiative</span>
              <Select value={d.ini} onChange={(v) => patch({ ini: v as IniKey, parent: null, blockedBy: [] })}
                options={iniOpts} search />
            </div>
          )}

          {/* Severity [bug] / Type · workflow [task] */}
          {d.mode === "bug" ? (
            <div className="ntm-f">
              <span className="ntm-k">Severity</span>
              <Select value={d.severity} onChange={(v) => patch({ severity: v as Severity })} options={sevOpts} />
            </div>
          ) : (
            <div className="ntm-f">
              <span className="ntm-k">Type · workflow</span>
              <Select value={d.type} onChange={(v) => patch({ type: v as TaskType })} options={typeOpts} />
            </div>
          )}

          {/* Assignee */}
          <div className="ntm-f">
            <span className="ntm-k">Assignee</span>
            <Select value={d.assignee} onChange={(v) => patch({ assignee: v })} options={memberOpts} search />
          </div>

          {/* Priority [task] / Under task [bug] */}
          {d.mode === "bug" ? (
            <div className="ntm-f">
              <span className="ntm-k">Under task <span className="ntm-opt">optional</span></span>
              <button className="ntm-pick" onClick={(e) => parentMenu(e.currentTarget)}>
                <span>{d.parent ?? "None"}</span><Icon name="chevDown" size={12} />
              </button>
            </div>
          ) : (
            <div className="ntm-f">
              <span className="ntm-k">Priority</span>
              <Select value={d.pri} onChange={(v) => patch({ pri: v as Priority })} options={priOpts} />
            </div>
          )}

          {/* Owner */}
          <div className="ntm-f">
            <span className="ntm-k">Owner <span className="ntm-opt">optional</span></span>
            <Select value={d.owner} onChange={(v) => patch({ owner: v })} options={memberOpts} search />
          </div>

          {/* Due date */}
          <div className="ntm-f">
            <span className="ntm-k">Due date <span className="ntm-opt">optional</span></span>
            <DatePicker className="ntm-pick" value={d.due} placeholder="No date" onChange={(v) => patch({ due: v })} />
          </div>

          {/* Estimate */}
          <div className="ntm-f">
            <span className="ntm-k">Estimate</span>
            <span className="row gap1">
              <input className="input" style={{ width: 74 }} value={String(d.est)}
                onChange={(e) => patch({ est: Math.max(1, parseInt(e.target.value.replace(/[^0-9]/g, ""), 10) || 1) })} />h
            </span>
          </div>
        </div>
        )}

        {/* Blocked by (full width) — hidden for a sub-task. */}
        {!subtask && (
        <div className="ntm-f">
          <span className="ntm-k">Blocked by <span className="ntm-opt">optional</span></span>
          <button className="ntm-pick ntm-pick--full" onClick={(e) => blockMenu(e.currentTarget)}>
            <Icon name="link" size={13} />
            <span className={d.blockedBy.length ? "" : "faint"}>
              {d.blockedBy.length
                ? d.blockedBy.map((b) => { const bt = ticketsInIni(d.ini).find((x) => x.id === b); return bt ? `${bt.id} · ${bt.title}` : b; }).join(", ")
                : "Nothing — not blocked"}
            </span>
            <Icon name="chevDown" size={12} />
          </button>
        </div>
        )}

        {/* Overview · AI — hidden for a sub-task. */}
        {!subtask && (
        <div className="ntm-f">
          <span className="ntm-k row between">Overview · AI
            <button className="ntm-ai" onClick={genOverview}><Icon name="spark" size={12} />Generate</button>
          </span>
          <textarea className="input ntm-ta" placeholder="AI overview or your own…"
            value={d.overview} onChange={(e) => patch({ overview: e.target.value })} />
        </div>
        )}

        {/* Description */}
        <div className="ntm-f">
          <span className="ntm-k">Description</span>
          <textarea className="input ntm-ta" placeholder="Context, problem, goal…"
            value={d.desc} onChange={(e) => patch({ desc: e.target.value })} />
        </div>

        {/* Acceptance criteria — hidden for a sub-task. */}
        {!subtask && (
        <div className="ntm-f">
          <span className="ntm-k">Acceptance criteria</span>
          <textarea className="input ntm-ta" placeholder="When is this done?"
            value={d.acceptance} onChange={(e) => patch({ acceptance: e.target.value })} />
        </div>
        )}

        {/* Technical details (techy only — never on a sub-task) */}
        {techy && !subtask && (
          <div className="ntm-f">
            <span className="ntm-k">Technical details</span>
            <textarea className="input ntm-ta" placeholder="Approach, design, risks…"
              value={d.tech} onChange={(e) => patch({ tech: e.target.value })} />
          </div>
        )}

        {/* Attachments */}
        <div className="ntm-f">
          <span className="ntm-k row between">Attachments
            <button className="ntm-ai" onClick={(e) => attMenu(e.currentTarget)}><Icon name="upload" size={12} />Add file</button>
          </span>
          {d.attachments.length ? (
            <div className="tkt-atts">
              {d.attachments.map((a, i) => (
                <div key={i} className="tkt-att">
                  <span style={{ flex: "none" }}><FileBadge ext={a.ext} size={20} /></span>
                  <span className="tkt-att__n">{a.name}</span>
                  <span className="tkt-att__m mono">{a.size}</span>
                  <button className="tkt-att__x" onClick={() => removeAtt(i)}><Icon name="x" size={11} /></button>
                </div>
              ))}
            </div>
          ) : (
            <p className="faint" style={{ fontSize: "var(--t-xs)" }}>None yet.</p>
          )}
        </div>

        {/* start note */}
        <p className="faint" style={{ fontSize: "var(--t-xs)", lineHeight: 1.5 }}>
          Starts in <b className="strong">{startStage}</b> on the {wfName} workflow.
        </p>
      </div>

      {menu && (
        <Menu anchorEl={menu.el} open onClose={() => setMenu(null)}
          items={menu.items} search={menu.search} placeholder={menu.placeholder} />
      )}
    </Modal>
  );
}
