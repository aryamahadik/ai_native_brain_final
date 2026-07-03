"use client";
/* ============================================================================
   EXPANDED TICKET PAGE — the Act .tkt surface for a single ticket.
   Faithful React port of app/js/views/initiatives.js `ticketPage()` (+ its
   section helpers richSec / attachmentsHtml / subtasksHtml / activity, and the
   wireTicket interactions). Uses the real .tkt / .tkt-grid markup + act.css
   .tkt-* classes (imported globally) so a ticket looks identical wherever it is
   opened — My tasks (app/(app)/tasks/page.tsx) and Initiative · Act.

   A SUB-TASK (a child task, not a bug) renders a deliberately STRIPPED page —
   heading + a compact status control + DESCRIPTION + ATTACHMENTS only, no rail /
   dev box / activity (this is a divergence from the reference, which shows the
   full layout for every ticket). Bugs and top-level tickets get the full layout:

   LEFT  (.tkt-main):
     • blocked-by .tkt-banner (only when the ticket is blocked)
     • .tkt-card #1 — labelled richSec sections, each an eyebrow + textarea:
         OVERVIEW · AI (with a Generate button) · DESCRIPTION · ACCEPTANCE
         CRITERIA · TECHNICAL DETAILS (techy tickets only) · ATTACHMENTS
     • .tkt-card #2 — SUB-TASKS & BUGS (real child tickets: click opens the child,
         done is struck through; ＋ Sub-task / ＋ Bug popups, no inline add)
     • .tkt-activity — ACTIVITY (comment thread + add)

   RIGHT (.tkt-side, sticky): .tkt-props "Details" with .tkt-prop rows whose
     108px|1fr grid aligns every value column:
       Stage (Menu) · Assignee (Menu w/ member avatars) · Reporter ·
       Workflow · type (Menu) · Priority (Menu) · Estimate (input) ·
       Due (atmos-ui DatePicker) · Blocked by (Menu) · Labels (Menu)
     then a .tkt-acts block (Advance / Move-to + Cancel / Reopen).

   The grid is widened to `minmax(0,1fr) 320px` via an inline style on .tkt-grid.

   All editing lives in local React state (the ticket page is a working surface).
   Stage moves flow back through onMove(id, phase) so the caller's board/list/table
   stay in sync. No native <select> anywhere — Menu / DatePicker from atmos-ui only.

   NO setState during render: every setX runs inside an event handler or the
   tk.id-keyed resync effect. Derived values are computed inline during render.
   ============================================================================ */
import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import CreateTaskModal from "@/components/CreateTaskModal";
import {
  Avatar, DatePicker, FileBadge, Menu, useFileViewer, useToast, type MenuItem,
} from "@/components/atmos-ui";
import {
  INIS, LADDERS, PHASE, PRIO, TYPE, TEAM, LABEL_POOL, ATT_SAMPLES,
  memName, isDone, isTechy, stageOf, resolveBlockers, blockerCandidates,
  slugBranch, idNum,
  type Attachment, type Comment, type IniKey, type Phase, type Priority,
  type PullRequest, type TaskType, type Ticket,
} from "@/lib/data/tasks";

/* ------------------------------------------------------------------ atoms ---- */
function TypeChip({ type }: { type: TaskType }) {
  const ty = TYPE[type] || TYPE.tech;
  return <span className="tchip" style={{ ["--tc" as any]: ty.color }}>{ty.short}</span>;
}
function IniChip({ k, full }: { k: IniKey; full?: boolean }) {
  const x = INIS[k];
  return (
    <span className="spill" title={`${x.code} · ${x.name}`}>
      <span className="spill__dot" style={{ background: x.color }} />
      {x.code}{full ? ` · ${x.name}` : ""}
    </span>
  );
}

/* Labelled rich-text section (eyebrow + textarea). MODULE-SCOPE — must never be
   redefined inside the render, or its <textarea> remounts on every keystroke and
   loses focus (the editing surface would be untypable). */
function RichSec({ eyebrow, value, onChange, placeholder, action }: {
  eyebrow: string; value: string; onChange: (v: string) => void; placeholder: string; action?: React.ReactNode;
}) {
  return (
    <div className="tkt-sec">
      <div className="row between" style={{ alignItems: "center" }}>
        <div className="eyebrow">{eyebrow}</div>{action}
      </div>
      <textarea className="tkt-desc" value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/* ---------------------------------------------------------- TicketDetail ----- */
/* Props signature is FIXED — the initiative Act pane imports this unchanged:
   { tk, backLabel, onBack, onMove }. `backLabel` names the control that returns
   to the board (Board · List · Table on My tasks; "Act board" inside an initiative). */
export default function TicketDetail({
  tk, backLabel, onBack, onMove, subTickets = [], pool, onOpenTicket, onCreateChild,
}: {
  tk: Ticket;
  backLabel: string;
  onBack: () => void;
  onMove: (id: string, ph: Phase) => void;
  /** child tickets (sub-tasks + bugs) filed under this ticket — real tickets
      resolved from the container's pool (parent === tk.id). */
  subTickets?: Ticket[];
  /** the full container pool — passed to the create popup so new child ids don't
      collide with session-created ones. */
  pool?: Ticket[];
  /** open a child's own ticket page (the container owns navigation). */
  onOpenTicket?: (id: string) => void;
  /** a sub-task / bug created from the popups — bubbled to the container pool. */
  onCreateChild?: (t: Ticket) => void;
}) {
  const toast = useToast();
  const openFile = useFileViewer();

  /* ---- editable local state (the ticket page is a working surface) ----------
     Initialized lazily from `tk`; re-synced ONLY when a different ticket is
     deep-linked (tk.id change) via the effect below — never during render. */
  const [title, setTitle] = useState(tk.title);
  const [overview, setOverview] = useState(tk.overview);
  const [desc, setDesc] = useState(tk.desc || defaultDesc(tk));
  const [acceptance, setAcceptance] = useState(tk.acceptance);
  const [tech, setTech] = useState(tk.tech);
  const [attachments, setAttachments] = useState<Attachment[]>(tk.attachments);
  const [assignee, setAssignee] = useState(tk.assignee);
  const [reporter] = useState(tk.reporter);
  const [pri, setPri] = useState<Priority>(tk.pri);
  const [est, setEst] = useState(String(tk.est));
  const [due, setDue] = useState<string | null>(tk.due);
  const [labels, setLabels] = useState<string[]>(tk.labels);
  const [blockedBy, setBlockedBy] = useState<string[]>(tk.blockedBy);
  /* sub-tasks + bugs are REAL child tickets (the `subTickets` prop, resolved from
     the container pool) — no local checklist state. A row opens its own ticket
     page; its "done" is its stage being done (struck through in the list). */
  const [comments, setComments] = useState<Comment[]>(tk.comments);
  const [comment, setComment] = useState("");
  /* development metadata (techy tickets) — branch + pull-request state. */
  const [branch, setBranch] = useState<string | null>(tk.branch ?? null);
  const [prLink, setPrLink] = useState<PullRequest | null>(tk.pr ?? null);

  /* create-modal state — the "＋ Sub-task" / "＋ Bug" popups filed under this ticket. */
  const [createOpen, setCreateOpen] = useState<null | "subtask" | "bug">(null);

  /* one shared Menu anchor at a time (mirrors the reference's single popover). */
  const [menu, setMenu] = useState<{ el: HTMLElement; items: MenuItem[]; search?: boolean; placeholder?: string } | null>(null);
  const openMenu = (el: HTMLElement, items: MenuItem[], opt?: { search?: boolean; placeholder?: string }) =>
    setMenu({ el, items, search: opt?.search, placeholder: opt?.placeholder });

  /* resync all local state when the deep-linked ticket changes (not on every render). */
  useEffect(() => {
    setTitle(tk.title);
    setOverview(tk.overview);
    setDesc(tk.desc || defaultDesc(tk));
    setAcceptance(tk.acceptance);
    setTech(tk.tech);
    setAttachments(tk.attachments);
    setAssignee(tk.assignee);
    setPri(tk.pri);
    setEst(String(tk.est));
    setDue(tk.due);
    setLabels(tk.labels);
    setBlockedBy(tk.blockedBy);
    setComments(tk.comments);
    setComment("");
    setBranch(tk.branch ?? null);
    setPrLink(tk.pr ?? null);
    setMenu(null);
    setCreateOpen(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tk.id]);

  /* ---- derived (pure — safe in render) -------------------------------------- */
  const ladder = LADDERS[tk.type];
  const st = stageOf(tk);
  const nexts = ladder.slice(tk.si + 1);
  const done = isDone(tk);
  const techy = isTechy(tk);
  const pr = PRIO[pri] || PRIO.P3;
  const wfName = TYPE[tk.type].label;               // workflow name = the type's label
  const kind = tk.bug ? "BUG" : tk.parent ? "SUB-TASK" : "TASK";
  const subDone = subTickets.filter(isDone).length;

  const blockers = resolveBlockers(blockedBy);
  const openBlockers = blockers.filter((b) => b.open);

  /* ---- handlers (all setState lives here, never in render) ------------------- */
  const advance = (ph: Phase) => onMove(tk.id, ph);

  /* development actions (techy tickets) — each transitions the ticket's stage
     automatically, mirroring initiatives.js devMeta's data-dev wiring. Stage moves
     flow back through onMove so the caller's board/list/table stay in sync. */
  const linkBranch = () => {
    const b = branch || slugBranch(tk.id, title);
    setBranch(b);
    onMove(tk.id, "progress");
    toast("Branch linked · push detected → In Progress", { kind: "accent" });
  };
  const openPr = () => {
    if (!branch) setBranch(slugBranch(tk.id, title));
    const p: PullRequest = { num: 1200 + idNum(tk.id), state: "open" };
    setPrLink(p);
    onMove(tk.id, "review");
    toast(`PR #${p.num} opened → In Review`, { kind: "accent" });
  };
  const mergePr = () => {
    setPrLink((prev) => (prev ? { ...prev, state: "merged" } : { num: 1200 + idNum(tk.id), state: "merged" }));
    onMove(tk.id, "review");
    toast("Merged · CI + Sentry green → moved to verify automatically", { kind: "success" });
  };
  const qaPass = () => {
    onMove(tk.id, "done");
    toast(`${tk.id} verified → Done`, { kind: "success" });
  };
  const qaFail = () => {
    onMove(tk.id, "progress");
    toast("QA failed · bounced back for a fix", { kind: "danger" });
  };
  const copyBranch = () => {
    const b = branch || slugBranch(tk.id, title);
    try { navigator.clipboard?.writeText(b); } catch { /* clipboard unavailable */ }
    toast(`Copied ${b}`);
  };
  /* on create from the ＋ Sub-task / ＋ Bug popups: the child is a REAL ticket
     (parent === tk.id) — bubble it to the container pool so it shows in the list
     below and can be opened as its own page. (The modal itself toasts "created".) */
  const handleCreateChild = (child: Ticket) => {
    onCreateChild?.(child);
    setCreateOpen(null);
  };
  const sendComment = () => {
    const v = comment.trim();
    if (!v) return;
    setComments((prev) => [...prev, { by: "al", body: v, when: "just now" }]);
    setComment("");
    toast("Comment added", { kind: "success" });
  };
  const genOverview = () => {
    setOverview(
      `${done ? "Shipped work" : "Active work"} on the ${wfName} workflow for the ${INIS[tk.ini].name} initiative. ${desc.split(". ")[0]}.`
    );
    toast("AI overview generated", { kind: "accent" });
  };
  const addAttachment = (el: HTMLElement) =>
    openMenu(el, ATT_SAMPLES.map((a) => ({
      label: a.name, sub: a.size, icon: "file",
      onClick: () => { setAttachments((prev) => [...prev, { ...a, by: "al" }]); toast(`Attached ${a.name}`, { kind: "accent" }); },
    })), { placeholder: "Attach a file…" });

  /* ---- rail menus ----------------------------------------------------------- */
  const stageMenu = (el: HTMLElement) =>
    openMenu(el, ladder.map((s) => ({
      label: s.name, dot: PHASE[s.phase].color, selected: s.name === st.name,
      onClick: () => onMove(tk.id, s.phase),
    })));
  const assignMenu = (el: HTMLElement) =>
    openMenu(el, TEAM.map((id) => ({
      label: memName(id), avatar: memName(id), selected: id === assignee,
      onClick: () => { setAssignee(id); toast("Assigned to " + memName(id).split(" ")[0], { kind: "accent" }); },
    })), { search: true });
  const wfMenu = (el: HTMLElement) =>
    openMenu(el, (Object.keys(TYPE) as TaskType[]).map((k) => ({
      label: TYPE[k].label, sub: TYPE[k].short, dot: TYPE[k].color, selected: k === tk.type,
      onClick: () => toast("Workflow type is fixed on this board — recreate the ticket to change it"),
    })));
  const priMenu = (el: HTMLElement) =>
    openMenu(el, (["P1", "P2", "P3", "P4"] as Priority[]).map((p) => ({
      label: `${p} · ${PRIO[p].label}`, dot: PRIO[p].color, selected: p === pri,
      onClick: () => setPri(p),
    })));
  const blockMenu = (el: HTMLElement) =>
    openMenu(el, [
      { label: "None — clear blockers", selected: !blockedBy.length, onClick: () => { setBlockedBy([]); toast("Blockers cleared"); } },
      { sep: true, label: "" },
      ...blockerCandidates(tk).map((o) => ({
        label: o.title, sub: o.id, icon: "flag", selected: blockedBy.includes(o.id),
        onClick: () => setBlockedBy((prev) => prev.includes(o.id) ? prev.filter((x) => x !== o.id) : [...prev, o.id]),
      })),
    ], { search: true, placeholder: "Block on…" });
  const labelMenu = (el: HTMLElement) =>
    openMenu(el, LABEL_POOL.map((l) => ({
      label: l, selected: labels.includes(l),
      onClick: () => setLabels((prev) => prev.includes(l) ? prev.filter((x) => x !== l) : [...prev, l]),
    })), { search: true, placeholder: "Toggle label…" });

  /* ---- prop render helper ---------------------------------------------------- */
  const prop = (icon: string, label: string, val: React.ReactNode) => (
    <div className="tkt-prop">
      <span className="tkt-prop__k"><Icon name={icon} size={13} />{label}</span>
      <span className="tkt-prop__v">{val}</span>
    </div>
  );

  /* attachments section — shared by the full ticket and the minimal sub-task page. */
  const attachmentsSec = (
    <div className="tkt-sec">
      <div className="row between" style={{ alignItems: "center" }}>
        <div className="eyebrow">ATTACHMENTS{attachments.length ? ` · ${attachments.length}` : ""}</div>
        <button className="btn btn--sm btn--ghost" onClick={(e) => addAttachment(e.currentTarget)}>
          <Icon name="upload" size={12} />Add attachment
        </button>
      </div>
      {attachments.length ? (
        <div className="tkt-atts">
          {attachments.map((a, i) => (
            <div key={i} className="tkt-att"
              onClick={() => openFile({ name: a.name, ext: a.ext, size: a.size, by: a.by ? memName(a.by) : undefined })}>
              <FileBadge ext={a.ext} size={22} />
              <span className="tkt-att__n">{a.name}</span>
              <span className="tkt-att__m mono">{a.size}{a.by ? ` · ${memName(a.by).split(" ")[0]}` : ""}</span>
              <Icon name="arrowR" size={12} />
            </div>
          ))}
        </div>
      ) : (
        <p className="faint" style={{ fontSize: "var(--t-xs)", marginTop: 7 }}>
          No attachments — add a screenshot, log, spec or mockup.
        </p>
      )}
    </div>
  );

  /* A SUB-TASK (a child task, not a bug) gets a stripped-down page: heading,
     description and attachments only — plus a compact status control. No
     properties rail, no dev box, no activity/comments (per the spec). Bugs and
     top-level tickets keep the full layout below. */
  const isSubtask = tk.parent != null && !tk.bug;
  if (isSubtask) return (
    <div className="tkt fade-in">
      <div className="tkt-bar">
        <button className="btn btn--sm btn--ghost" onClick={onBack} style={{ paddingLeft: 6 }}>
          <Icon name="chevLeft" size={14} />{backLabel}
        </button>
        <span className="mono faint" style={{ fontSize: "var(--t-xs)" }}>{kind} · {tk.id}</span>
        {tk.parent && (
          <span className="faint" style={{ fontSize: "var(--t-xs)" }}>
            under <span className="chip chip--mono">{tk.parent}</span>
          </span>
        )}
        <span className="grow" />
        {/* status control — the ONLY metadata: change the sub-task's stage. */}
        <button className="spill" onClick={(e) => stageMenu(e.currentTarget)} title="Change status"
          style={{ cursor: "pointer", border: "1px solid var(--hairline)", background: "var(--bg-elev)" }}>
          <span className="spill__dot" style={{ background: PHASE[st.phase].color }} />{st.name}
          <Icon name="chevDown" size={11} />
        </button>
      </div>

      <input className="tkt-title" value={title} onChange={(e) => setTitle(e.target.value)} />

      <div className="tkt-main" style={{ maxWidth: 860 }}>
        <div className="tkt-card">
          <RichSec eyebrow="DESCRIPTION" value={desc} onChange={setDesc} placeholder="Add a description…" />
          {attachmentsSec}
        </div>
      </div>

      {menu && (
        <Menu anchorEl={menu.el} open onClose={() => setMenu(null)}
          items={menu.items} search={menu.search} placeholder={menu.placeholder} />
      )}
    </div>
  );

  return (
    <div className="tkt fade-in">
      {/* ---- top bar ---- */}
      <div className="tkt-bar">
        <button className="btn btn--sm btn--ghost" onClick={onBack} style={{ paddingLeft: 6 }}>
          <Icon name="chevLeft" size={14} />{backLabel}
        </button>
        <span className="mono faint" style={{ fontSize: "var(--t-xs)" }}>{kind} · {tk.id}</span>
        <TypeChip type={tk.type} />
        <span className="role-pill">{wfName}</span>
        {tk.parent && (
          <span className="faint" style={{ fontSize: "var(--t-xs)" }}>
            under <span className="chip chip--mono">{tk.parent}</span>
          </span>
        )}
        <span className="grow" />
        {done && (
          <span className="chip chip--mono" style={{ color: "var(--success)", borderColor: "var(--success)" }}>DONE</span>
        )}
      </div>

      {/* ---- editable title ---- */}
      <input className="tkt-title" value={title} onChange={(e) => setTitle(e.target.value)} />

      <div className="tkt-grid" style={{ gridTemplateColumns: "minmax(0,1fr) 320px" }}>
        {/* ============================ LEFT · main ============================ */}
        <div className="tkt-main">
          {openBlockers.length > 0 && (
            <div className="tkt-banner">
              <Icon name="link" size={14} />
              <div>
                Blocked by {openBlockers.map((b, i) => (
                  <span key={b.id}>{i > 0 ? ", " : ""}<b className="strong">{b.id}</b> · {b.title}</span>
                ))}
              </div>
            </div>
          )}

          {/* card #1 — overview / description / acceptance / technical / attachments */}
          <div className="tkt-card">
            <RichSec eyebrow="OVERVIEW · AI" value={overview} onChange={setOverview}
              placeholder="Generate an AI overview, or write your own…"
              action={
                <button className="btn btn--sm btn--ghost" onClick={genOverview}>
                  <Icon name="spark" size={12} />{overview ? "Regenerate" : "Generate with AI"}
                </button>
              } />
            <RichSec eyebrow="DESCRIPTION" value={desc} onChange={setDesc} placeholder="Add a description…" />
            <RichSec eyebrow="ACCEPTANCE CRITERIA" value={acceptance} onChange={setAcceptance}
              placeholder="When is this done? List the criteria…" />
            {techy && (
              <RichSec eyebrow="TECHNICAL DETAILS" value={tech} onChange={setTech}
                placeholder="Approach, design notes, risks…" />
            )}

            {/* attachments */}
            {attachmentsSec}
          </div>

          {/* card #2 — sub-tasks & bugs (real child tickets). A row opens its own
              ticket page; a done child is struck through. No inline add — the
              ＋ Sub-task / ＋ Bug popups create real tickets. */}
          <div className="tkt-card">
            <div className="tkt-sec">
              <div className="row between" style={{ alignItems: "center" }}>
                <div className="eyebrow">SUB-TASKS &amp; BUGS{subTickets.length ? ` · ${subDone}/${subTickets.length}` : ""}</div>
                <span className="row gap1">
                  <button className="btn btn--sm btn--ghost" onClick={() => setCreateOpen("subtask")}>
                    <Icon name="plus" size={12} />Sub-task
                  </button>
                  <button className="btn btn--sm btn--ghost" onClick={() => setCreateOpen("bug")}>
                    <Icon name="flag" size={12} />Bug
                  </button>
                </span>
              </div>
              {subTickets.length === 0 && (
                <p className="faint" style={{ fontSize: "var(--t-xs)", marginTop: 7 }}>No sub-tasks or bugs yet.</p>
              )}
              {subTickets.map((c) => {
                const cd = isDone(c);
                const cs = stageOf(c);
                return (
                  <div key={c.id} className="tkt-sub" role="button" tabIndex={0}
                    style={{ cursor: "pointer" }}
                    onClick={() => onOpenTicket?.(c.id)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpenTicket?.(c.id); } }}>
                    <span className="tkt-sub__ic" style={{ color: cd ? "var(--success)" : (c.bug ? "var(--danger)" : "var(--text-3)") }}>
                      <Icon name={cd ? "check" : c.bug ? "flag" : "node"} size={12} />
                    </span>
                    <span className="mono faint" style={{ fontSize: "var(--t-xs)", flex: "none" }}>{c.id}</span>
                    <span className="grow" style={cd ? { textDecoration: "line-through", color: "var(--text-3)" } : undefined}>
                      {c.title}
                    </span>
                    <span className="spill" style={{ flex: "none" }}>
                      <span className="spill__dot" style={{ background: PHASE[cs.phase].color }} />{cs.name}
                    </span>
                    <Icon name="chevRight" size={14} />
                  </div>
                );
              })}
            </div>
          </div>

          {/* activity / comments (flat, no card frame — matches reference .tkt-activity) */}
          <div className="tkt-activity">
            <div className="eyebrow">ACTIVITY</div>
            {comments.length === 0 && (
              <p className="faint" style={{ fontSize: "var(--t-xs)", marginTop: 7 }}>No comments yet — start the thread.</p>
            )}
            {comments.map((c, i) => (
              <div key={i} className="tkt-act">
                <span className="tkt-act__a"><Avatar name={memName(c.by)} size="sm" /></span>
                <div className="tkt-act__b">
                  <b className="strong">{memName(c.by).split(" ")[0]}</b> {c.body}
                  <div className="mono faint" style={{ fontSize: 9, marginTop: 2 }}>{c.when}</div>
                </div>
              </div>
            ))}
            <div className="tkt-cbar">
              <input className="tkt-input grow" placeholder="Add a comment…" value={comment}
                onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") sendComment(); }} />
              <button className="btn btn--sm btn--accent" onClick={sendComment}><Icon name="share" size={12} />Send</button>
            </div>
          </div>
        </div>

        {/* ============================ RIGHT · rail ============================ */}
        <aside className="tkt-side">
          <div className="tkt-props">
            <div className="tkt-props__h">Details</div>

            {/* Stage — per-type ladder via Menu → onMove */}
            {prop("check", "Stage", (
              <button className="tkt-edit" onClick={(e) => stageMenu(e.currentTarget)}>
                <span className="spill__dot" style={{ background: PHASE[st.phase].color }} />
                {st.name}<Icon name="chevDown" size={11} />
              </button>
            ))}

            {/* Assignee — Menu with member avatars */}
            {prop("users", "Assignee", (
              <button className="tkt-edit" onClick={(e) => assignMenu(e.currentTarget)}>
                <Avatar name={memName(assignee)} size="sm" />
                <span>{memName(assignee)}</span><Icon name="chevDown" size={11} />
              </button>
            ))}

            {/* Reporter — read-only (Atmos-auto or a member) */}
            {prop("edit", "Reporter", (
              reporter === "Atmos"
                ? <span className="faint" style={{ fontSize: "var(--t-sm)" }}>Atmos · auto</span>
                : <span className="row gap2">
                    <Avatar name={memName(reporter)} size="sm" />
                    <span style={{ fontSize: "var(--t-sm)" }}>{memName(reporter)}</span>
                  </span>
            ))}

            {/* Workflow · type — the "Type" dropdown the user asked for */}
            {prop("layers", "Workflow · type", (
              <button className="tkt-edit" onClick={(e) => wfMenu(e.currentTarget)}>
                <TypeChip type={tk.type} />
                <span style={{ fontSize: "var(--t-sm)" }}>{wfName}</span><Icon name="chevDown" size={11} />
              </button>
            ))}

            {/* Priority — Menu */}
            {prop("flag", "Priority", (
              <button className="tkt-edit" onClick={(e) => priMenu(e.currentTarget)}>
                <span className="prio__dot" style={{ background: pr.color }} />
                {pri} · {pr.label}<Icon name="chevDown" size={11} />
              </button>
            ))}

            {/* Estimate — inline input */}
            {prop("clock", "Estimate", (
              <span className="row gap1">
                <input className="tkt-input" value={est}
                  onChange={(e) => setEst(e.target.value.replace(/[^0-9]/g, ""))}
                  style={{ width: 54 }} />h
              </span>
            ))}

            {/* Due — atmos-ui DatePicker (month-grid popover dropdown) */}
            {prop("calendar", "Due", (
              <DatePicker className="tkt-edit" value={due}
                onChange={(v) => { setDue(v); toast(v ? "Due " + v : "Due date cleared", v ? { kind: "accent" } : undefined); }} />
            ))}

            {/* Blocked by — Menu */}
            {prop("link", "Blocked by", (
              <button className="tkt-edit" onClick={(e) => blockMenu(e.currentTarget)}>
                {blockedBy.length
                  ? blockedBy.map((id) => <span key={id} className="chip chip--mono">{id}</span>)
                  : <span className="faint" style={{ fontSize: "var(--t-sm)" }}>None</span>}
                <Icon name="chevDown" size={11} />
              </button>
            ))}

            {/* Labels — Menu (toggle) */}
            {prop("star", "Labels", (
              <button className="tkt-edit" onClick={(e) => labelMenu(e.currentTarget)}>
                {labels.length
                  ? labels.map((l) => <span key={l} className="lbl">{l}</span>)
                  : <span className="faint" style={{ fontSize: "var(--t-sm)" }}>Add</span>}
                <Icon name="chevDown" size={11} />
              </button>
            ))}
          </div>

          {/* DEV BOX — techy tickets only. Branch / PR / checks with an auto-
              transition note; each action moves the ticket's stage automatically. */}
          {techy && (
            <div className="tkt-props tkt-props--dev" style={{ marginTop: 12 }}>
              <div className="tkt-props__h">Development</div>
              <div className="dev-meta">
                <div className="dev-meta__row">
                  <span className="dev-meta__k"><Icon name="node" size={12} />Branch</span>
                  <span className="dev-meta__v">
                    {branch
                      ? <span className="dev-chip dev-chip--wrap"><span className="dev-chip__dot" style={{ background: "var(--accent)" }} />{branch}</span>
                      : <span className="faint">not linked</span>}
                  </span>
                </div>
                <div className="dev-meta__row">
                  <span className="dev-meta__k"><Icon name="link" size={12} />Pull request</span>
                  <span className="dev-meta__v">
                    {prLink
                      ? <span className="dev-chip"><span className="dev-chip__dot" style={{ background: prLink.state === "merged" ? "var(--success)" : "var(--accent)" }} />#{prLink.num} · {prLink.state}</span>
                      : <span className="faint">none</span>}
                  </span>
                </div>
                <div className="dev-meta__row">
                  <span className="dev-meta__k"><Icon name="check" size={12} />Checks</span>
                  <span className="dev-meta__v">
                    {prLink?.state === "merged"
                      ? <span className="dev-ok"><Icon name="check" size={11} />CI + Sentry · passing</span>
                      : prLink
                        ? <span className="faint">queued on merge</span>
                        : <span className="faint">—</span>}
                  </span>
                </div>
              </div>
              <div className="tkt-acts" style={{ margin: 0, padding: "12px 14px", borderTop: "1px solid var(--border)" }}>
                {done ? (
                  <span className="dev-done"><Icon name="check" size={13} />Shipped — closed</span>
                ) : !branch ? (
                  <>
                    <button className="btn btn--sm btn--primary" style={{ justifyContent: "center" }} onClick={linkBranch}>
                      <Icon name="node" size={13} />Link branch
                    </button>
                    <button className="btn btn--sm btn--ghost" style={{ justifyContent: "center" }} onClick={copyBranch}>
                      <Icon name="copy" size={12} />Copy name
                    </button>
                  </>
                ) : !prLink ? (
                  <button className="btn btn--sm btn--primary" style={{ justifyContent: "center" }} onClick={openPr}>
                    <Icon name="link" size={13} />Open pull request
                  </button>
                ) : prLink.state === "open" ? (
                  <button className="btn btn--sm btn--primary" style={{ justifyContent: "center" }} onClick={mergePr}>
                    <Icon name="check" size={13} />Merge PR
                  </button>
                ) : (
                  <>
                    <button className="btn btn--sm btn--primary" style={{ justifyContent: "center" }} onClick={qaPass}>
                      <Icon name="check" size={13} />QA pass → {ladder[ladder.length - 1].name}
                    </button>
                    <button className="btn btn--sm btn--danger" style={{ justifyContent: "center" }} onClick={qaFail}>
                      <Icon name="flag" size={13} />QA fail · file bug
                    </button>
                  </>
                )}
              </div>
              <p className="faint" style={{ fontSize: 9, lineHeight: 1.5, padding: "0 14px 12px", margin: 0 }}>
                Merging the PR or a passing check moves the task automatically — the
                board tracks branch and PR state without a manual stage change.
              </p>
            </div>
          )}

          {/* rail actions — Advance / Move to + Cancel / Reopen */}
          <div className="tkt-acts">
            {nexts.length ? (
              nexts.length > 1 ? (
                <button className="btn btn--sm btn--primary" style={{ justifyContent: "center" }}
                  onClick={(e) => openMenu(e.currentTarget, nexts.map((s) => ({
                    label: "Move to " + s.name, dot: PHASE[s.phase].color, onClick: () => advance(s.phase),
                  })))}>
                  <Icon name="arrowR" size={13} />Advance…
                </button>
              ) : (
                <button className="btn btn--sm btn--primary" style={{ justifyContent: "center" }}
                  onClick={() => advance(nexts[0].phase)}>
                  <Icon name="arrowR" size={13} />Move to {nexts[0].name}
                </button>
              )
            ) : (
              <button className="btn btn--sm" disabled style={{ justifyContent: "center" }}>
                <Icon name="check" size={13} />Final state
              </button>
            )}
            {done ? (
              <button className="btn btn--sm btn--ghost" style={{ justifyContent: "center" }}
                onClick={() => { onMove(tk.id, ladder[0].phase); toast(tk.id + " reopened", { kind: "accent" }); }}>
                Reopen
              </button>
            ) : (
              <button className="btn btn--sm btn--ghost" style={{ justifyContent: "center" }}
                onClick={() => toast(tk.id + " canceled")}>
                Cancel task
              </button>
            )}
          </div>
        </aside>
      </div>

      {menu && (
        <Menu anchorEl={menu.el} open onClose={() => setMenu(null)}
          items={menu.items} search={menu.search} placeholder={menu.placeholder} />
      )}

      {/* ＋ Sub-task / ＋ Bug create popups — locked to their mode, filed under this ticket. */}
      <CreateTaskModal
        open={createOpen !== null}
        key={createOpen ?? "none"}
        onClose={() => setCreateOpen(null)}
        defaultMode={createOpen ?? "subtask"}
        lockMode
        parentId={tk.id}
        parentType={tk.type}
        pool={pool}
        initiativeId={INIS[tk.ini].id}
        onCreate={handleCreateChild}
      />
    </div>
  );
}

/* auto-filled description when a ticket has none — mirrors initiatives.js defaultDesc. */
function defaultDesc(tk: Ticket): string {
  const ini = INIS[tk.ini];
  if (tk.bug) return `Auto-filed regression under ${ini.code} · ${ini.name}. Reproduce, fix and verify — closing it rolls up to the parent task.`;
  return `Part of the “${ini.name}” initiative. ${TYPE[tk.type].label} work, tracked on the ${TYPE[tk.type].label} workflow.`;
}
