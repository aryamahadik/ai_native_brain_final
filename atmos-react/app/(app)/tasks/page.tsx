"use client";
/* ============================================================================
   MY TASKS — the signed-in person's work ACROSS every initiative.
   Faithful port of app/js/views/tasks.js: the SAME surface as an initiative's Act
   board (Board · List · Table, KPI strip, filter chips, type/priority/stage
   atoms — all the global .actx-/.kb-/.lst-/.atbl classes in act.css), but scoped
   to ONE person spanning ALL their initiatives. The distinguishing element is the
   Initiative column/chip. Clicking any task opens its ticket page (the Act .tkt
   surface) in place.

   Static markup → real atmosphor/act classes (phead, actx-*, kb-*, lst-*, atbl,
   tchip, prio, spill, tkt-*). Interactive → atmos-ui (Segmented, Menu, useToast).
   All inline color/spacing/type via var(--token) (literal px kept where the
   reference used px). The `ini` filter is shared with Subnav.tsx via useSearchParams.

   KANBAN DRAG-AND-DROP (mirrors tasks.js wire → bindBody): when the board is
   grouped by Stage, every .kb-card is draggable; the stage columns' .kb-col__body
   accept a drop (onDragOver preventDefault + onDrop → setPhase). Cards visibly
   move between columns and the change persists in the in-session pool. Dragging
   is disabled for the other groupings (Type/Priority/Initiative), exactly like
   the reference. Clicking a card still opens its ticket page.
   ============================================================================ */
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { Avatar, Button, Menu, Segmented, useToast, type MenuItem } from "@/components/atmos-ui";
import CreateTaskModal from "@/components/CreateTaskModal";
import { memberName } from "@/lib/data";
import {
  ME, TYPE, PRIO, PHASE, PHASE_ORDER, GROUPS, INIS, INI_ORDER, METRICS,
  compareTickets, countTasks, isDone, phaseOf, siForPhase, stageOf,
  type GroupKey, type IniKey, type MetricKey, type Phase, type Priority,
  type TaskType, type Ticket,
} from "@/lib/data/tasks";

/* seed pool — mock is synchronous; if you swap getMyTasks() for fetch(), lift into
   an effect and hold in state instead of this module-load resolve. */
import { getMyTasks } from "@/lib/data/tasks";
let SEED: Ticket[] = [];
getMyTasks().then((p) => (SEED = p));

type View = "board" | "list" | "table";
type Filters = { ini: string; type: string; pri: string; metric: string };

/* KPI accent colors (mirror tasks.js KPI_COLOR). */
const KPI_COLOR: Record<string, string> = {
  total: "var(--accent)", progress: "var(--accent)", review: "var(--info)",
  bugs: "var(--danger)", done: "var(--success)",
};

/* ------------------------------------------------------------------ atoms ---- */
function TypeChip({ type }: { type: TaskType }) {
  const ty = TYPE[type] || TYPE.tech;
  return <span className="tchip" style={{ ["--tc" as any]: ty.color }}>{ty.short}</span>;
}
function PrioTag({ p }: { p: Priority }) {
  const pr = PRIO[p] || PRIO.P3;
  return (
    <span className="prio" title={`Priority · ${pr.label}`}>
      <span className="prio__dot" style={{ background: pr.color }} />
      {p}
    </span>
  );
}
function StagePill({ tk }: { tk: Ticket }) {
  const s = stageOf(tk);
  return (
    <span className="spill">
      <span className="spill__dot" style={{ background: PHASE[s.phase].color }} />
      {s.name}
    </span>
  );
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
const Labels = ({ labels }: { labels: string[] }) =>
  labels.length ? <>{labels.map((l) => <span key={l} className="lbl">{l}</span>)}</> : null;

/* ============================================================================ */
export default function TasksPage() {
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  /* the pool is mutable in-session (stage moves update it), like the reference. */
  const [tasks, setTasks] = useState<Ticket[]>(() => SEED.slice());
  /* "New task" flow — the shared CreateTaskModal (Task / Bug picker inside). */
  const [createOpen, setCreateOpen] = useState(false);
  const addTicket = (t: Ticket) => setTasks((prev) => [...prev, t]);
  const [view, setView] = useState<View>("board");
  const [group, setGroup] = useState<GroupKey>("phase");
  const [q, setQ] = useState("");
  /* the `ini` filter is shared with the subnav through the URL; the rest are local. */
  const iniFilter = params.get("ini") || "";
  const [localF, setLocalF] = useState<Omit<Filters, "ini">>({ type: "", pri: "", metric: "" });
  const f: Filters = { ini: iniFilter, ...localF };

  const setIni = (k: string) => {
    const next = new URLSearchParams(params.toString());
    if (k) next.set("ini", k); else next.delete("ini");
    router.replace(`${pathname}?${next.toString()}`);
  };

  const me = memberName(ME);
  const c = useMemo(() => countTasks(tasks.filter((t) => !t.sub)), [tasks]); // KPIs count queue tickets, not sub-tasks

  /* FIX 2 — fill the pane: add `act-fill` to the ancestor <main class="main"> so
     act.css collapses the vacant top/left space (dbody padding:0, flex fill) and
     the board owns its own scroll. Removed on unmount so other pages scroll normally. */
  useEffect(() => {
    const m = document.querySelector(".main");
    m?.classList.add("act-fill");
    return () => m?.classList.remove("act-fill");
  }, []);

  const visible = useMemo(() => {
    const needle = q.toLowerCase();
    const met = f.metric ? METRICS[f.metric as MetricKey] : null;
    return tasks.filter((t) => {
      if (t.sub) return false; // sub-tasks live only under their parent, never in the queue (ref .sub)
      if (f.ini && t.ini !== f.ini) return false;
      if (f.type && t.type !== f.type) return false;
      if (f.pri && t.pri !== f.pri) return false;
      if (met && !met.test(t)) return false;
      if (needle && !t.title.toLowerCase().includes(needle) && !t.id.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [tasks, f.ini, f.type, f.pri, f.metric, q]);

  const anyFilter = !!(f.ini || f.type || f.pri || f.metric || q);
  const clearFilters = () => { setIni(""); setLocalF({ type: "", pri: "", metric: "" }); setQ(""); };

  /* move a ticket to a phase (click-to-move; DnD deferred — see file header). */
  const move = (id: string, ph: Phase) => {
    setTasks((prev) => prev.map((t) => {
      if (t.id !== id || phaseOf(t) === ph) return t;
      const moved = { ...t, si: siForPhase(t, ph) };
      toast(`${moved.id} → ${stageOf(moved).name}`, { kind: "success" });
      return moved;
    }));
  };

  /* FIX 2 — clicking a task in ANY view deep-links to its initiative's Act ticket
     page: /initiatives/<initiativeId>?phase=Act&ticket=<ticketId>. Each task carries
     its IniKey (t.ini); INIS maps that to the real initiative id (e.g. "i1"). */
  const openTicket = (id: string) => {
    const tk = tasks.find((t) => t.id === id);
    if (!tk) return;
    router.push(`/initiatives/${INIS[tk.ini].id}?phase=Act&ticket=${encodeURIComponent(id)}`);
  };

  return (
    <div className="view__pad view__pad--wide fade-in mt-page"
      style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1, paddingBottom: 0 }}>
      {/* page header */}
      <div className="phead" style={{ flex: "none" }}>
        <div className="phead__title">
          <div className="eyebrow">PER-PERSON QUEUE · ALL INITIATIVES</div>
          <h1>My tasks</h1>
          <div className="phead__sub">
            <Avatar name={me} size="sm" />
            <span className="strong">{me}</span>
            <span>·</span>
            <span className="num">{c.total}</span>
            <span>tasks across</span>
            <span className="num">{INI_ORDER.length}</span>
            <span>initiatives</span>
          </div>
        </div>
      </div>

      {/* Act surface — toolbar + KPI strip fill the pane; the body owns its scroll. */}
      <div className="actx mt-actx" style={{ flex: 1, minHeight: 0 }}>
        <Head
          view={view} setView={setView}
          group={group} setGroup={setGroup}
          f={f} setIni={setIni} setLocalF={setLocalF}
          q={q} setQ={setQ}
          anyFilter={anyFilter} clearFilters={clearFilters}
          c={c} pool={tasks}
          onNew={() => setCreateOpen(true)}
        />

        <div className="actx-body">
          {view === "list" ? (
            <ListView tickets={visible} group={group} onOpen={openTicket} />
          ) : view === "table" ? (
            <TableView tickets={visible} onOpen={openTicket} />
          ) : (
            <BoardView tickets={visible} group={group} onOpen={openTicket} onMove={move} />
          )}

          <p className="mt-foot">
            This is {me.split(" ")[0]}’s queue across every initiative, on the same board as Act.
            Switch <b>Board · List · Table</b>, regroup, or filter — every task carries its{" "}
            <b>initiative</b>. Open any task to act on it in its initiative’s Act board.
          </p>
        </div>
      </div>

      <CreateTaskModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        pool={tasks}
        onCreate={addTicket}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ HEAD ----- */
function Head({
  view, setView, group, setGroup, f, setIni, setLocalF, q, setQ,
  anyFilter, clearFilters, c, pool, onNew,
}: {
  view: View; setView: (v: View) => void;
  group: GroupKey; setGroup: (g: GroupKey) => void;
  f: Filters; setIni: (k: string) => void;
  setLocalF: React.Dispatch<React.SetStateAction<Omit<Filters, "ini">>>;
  q: string; setQ: (v: string) => void;
  anyFilter: boolean; clearFilters: () => void;
  c: ReturnType<typeof countTasks>; pool: Ticket[]; onNew: () => void;
}) {
  /* one shared Menu anchor at a time (matches the reference's single popover). */
  const [menu, setMenu] = useState<{ el: HTMLElement; items: MenuItem[]; search?: boolean } | null>(null);
  const openMenu = (el: HTMLElement, items: MenuItem[], search?: boolean) => setMenu({ el, items, search });

  const iniMenu = (el: HTMLElement) => openMenu(el, [
    { label: "All initiatives", selected: !f.ini, onClick: () => setIni("") },
    { sep: true, label: "" },
    ...INI_ORDER.map((k) => ({
      label: `${INIS[k].code} · ${INIS[k].name}`,
      sub: String(pool.filter((t) => t.ini === k).length),
      dot: INIS[k].color, selected: f.ini === k, onClick: () => setIni(k),
    })),
  ], true);

  const typeMenu = (el: HTMLElement) => openMenu(el, [
    { label: "All types", selected: !f.type, onClick: () => setLocalF((s) => ({ ...s, type: "" })) },
    { sep: true, label: "" },
    ...(Object.keys(TYPE) as TaskType[]).map((k) => ({
      label: TYPE[k].label, sub: String(pool.filter((t) => t.type === k).length),
      dot: TYPE[k].color, selected: f.type === k,
      onClick: () => setLocalF((s) => ({ ...s, type: k })),
    })),
  ]);

  const priMenu = (el: HTMLElement) => openMenu(el, [
    { label: "All priorities", selected: !f.pri, onClick: () => setLocalF((s) => ({ ...s, pri: "" })) },
    { sep: true, label: "" },
    ...(["P1", "P2", "P3", "P4"] as Priority[]).map((p) => ({
      label: `${p} · ${PRIO[p].label}`, dot: PRIO[p].color, selected: f.pri === p,
      onClick: () => setLocalF((s) => ({ ...s, pri: p })),
    })),
  ]);

  const metricMenu = (el: HTMLElement) => openMenu(el, [
    { label: "All tasks", selected: !f.metric, onClick: () => setLocalF((s) => ({ ...s, metric: "" })) },
    { sep: true, label: "" },
    ...(["progress", "review", "bugs", "done"] as MetricKey[]).map((mk) => ({
      label: METRICS[mk].label, selected: f.metric === mk,
      onClick: () => setLocalF((s) => ({ ...s, metric: mk })),
    })),
  ]);

  const groupMenu = (el: HTMLElement) => openMenu(el, (Object.keys(GROUPS) as GroupKey[]).map((k) => ({
    label: GROUPS[k], selected: group === k, onClick: () => setGroup(k),
  })));

  /* KPI cell → jump to a filtered List (mirrors tasks.js kpiCell click). */
  const kpiClick = (key: string) => {
    if (key === "total") { setLocalF((s) => ({ ...s, metric: "" })); setView("list"); return; }
    setLocalF((s) => ({ ...s, metric: s.metric === key ? "" : key }));
    setView("list");
  };

  const filterLabel = (key: "ini" | "type" | "pri") => {
    const v = f[key];
    if (!v) return key === "ini" ? "Initiative" : key === "type" ? "Type" : "Priority";
    return key === "ini" ? INIS[v as IniKey].code
      : key === "type" ? TYPE[v as TaskType].label
      : PRIO[v as Priority]?.label || v;
  };

  const kpiCell = (key: string, label: string, value: React.ReactNode) => {
    const on = key !== "total" && f.metric === key;
    return (
      <button type="button" className={`actx-kpi actx-kpi--btn ${on ? "is-on" : ""}`}
        data-kpi={key} style={{ ["--kc" as any]: KPI_COLOR[key] || "var(--text-strong)" }}
        title={`Show ${label.toLowerCase()} in a list`} onClick={() => kpiClick(key)}>
        <div className="actx-kpi__l">{label}</div>
        <div className="actx-kpi__v">{value}</div>
      </button>
    );
  };

  return (
    <div className="mt-head">
      <div className="actx-top">
        <div className="actx-views">
          <Segmented<View>
            value={view} onChange={setView}
            items={[
              { value: "board", label: <><Icon name="grid" size={13} />Board</> },
              { value: "list", label: <><Icon name="card" size={13} />List</> },
              { value: "table", label: <><Icon name="db" size={13} />Table</> },
            ]}
          />
        </div>
        <div className="actx-filters">
          {/* inline (NOT a nested component) so the button DOM stays stable and the
              menu anchor never goes stale → dropdown always opens under its button */}
          <button className={`actx-fbtn ${f.ini ? "is-on" : ""}`} data-filter="ini" onClick={(e) => iniMenu(e.currentTarget)}>
            {filterLabel("ini")}<Icon name="chevDown" size={10} />
          </button>
          <button className={`actx-fbtn ${f.type ? "is-on" : ""}`} data-filter="type" onClick={(e) => typeMenu(e.currentTarget)}>
            {filterLabel("type")}<Icon name="chevDown" size={10} />
          </button>
          <button className={`actx-fbtn ${f.pri ? "is-on" : ""}`} data-filter="pri" onClick={(e) => priMenu(e.currentTarget)}>
            {filterLabel("pri")}<Icon name="chevDown" size={10} />
          </button>
          {f.metric && (
            <button className="actx-fbtn is-on" data-filter="metric" onClick={(e) => metricMenu(e.currentTarget)}>
              <Icon name="filter" size={11} />{METRICS[f.metric as MetricKey].label}<Icon name="chevDown" size={10} />
            </button>
          )}
          <button className="actx-fbtn" data-group onClick={(e) => groupMenu(e.currentTarget)}>
            <Icon name="layers" size={12} />Group: {GROUPS[group] || "Stage"}<Icon name="chevDown" size={10} />
          </button>
          {anyFilter && (
            <button className="actx-fbtn actx-fbtn--clear" data-fclear onClick={clearFilters}>
              <Icon name="x" size={11} />Clear
            </button>
          )}
        </div>
        <div className="actx-search">
          <Icon name="search" size={13} />
          <input placeholder="Search tasks…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Button size="sm" variant="accent" onClick={onNew}>
          <Icon name="plus" size={13} />New task
        </Button>
      </div>

      <div className="actx-kpis">
        {kpiCell("total", "Tasks", c.total)}
        {kpiCell("progress", "In progress", c.progress)}
        {kpiCell("review", "In review", c.review)}
        {kpiCell("bugs", "Open bugs", c.bugs)}
        {kpiCell("done", "Done", `${c.done} / ${c.total}`)}
        <div className="actx-kpi actx-kpi--prog" style={{ flex: "none", maxWidth: 240 }}>
          <div className="actx-kpi__l">Completion</div>
          <div className="actx-progwrap">
            <div className="actx-prog"><span style={{ width: `${c.pct}%` }} /></div>
            <span className="actx-kpi__pct">{c.pct}%</span>
          </div>
        </div>
      </div>

      {menu && (
        <Menu anchorEl={menu.el} open onClose={() => setMenu(null)} items={menu.items} search={menu.search} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------- EMPTY STATE --- */
const EmptyState = () => (
  <div className="actx-empty">
    <div className="actx-empty__i"><Icon name="search" size={22} /></div>
    <h3>Nothing here</h3>
    <p className="muted">No tasks match — adjust filters or clear the search.</p>
  </div>
);

/* ------------------------------------------------------------------ BOARD ---- */
interface Col { id: string; head: React.ReactNode; items: Ticket[]; drop?: boolean }

function boardCols(tickets: Ticket[], group: GroupKey): Col[] {
  if (group === "ini")
    return INI_ORDER.map((k) => ({
      id: k,
      head: <span className="kb-col__t"><IniChip k={k} full /></span>,
      items: tickets.filter((t) => t.ini === k),
    }));
  if (group === "type")
    return (Object.keys(TYPE) as TaskType[]).map((k) => ({
      id: k,
      head: <><TypeChip type={k} /><span className="kb-col__t">{TYPE[k].label}</span></>,
      items: tickets.filter((t) => t.type === k),
    })).filter((col) => col.items.length);
  if (group === "pri")
    return (["P1", "P2", "P3", "P4"] as Priority[]).map((p) => ({
      id: p,
      head: <span className="kb-col__t"><span className="spill__dot" style={{ background: PRIO[p].color }} />{p} · {PRIO[p].label}</span>,
      items: tickets.filter((t) => t.pri === p),
    })).filter((col) => col.items.length);
  /* default: stage phases */
  return PHASE_ORDER.map((k) => ({
    id: k, drop: true,
    head: <span className="kb-col__t"><span className="spill__dot" style={{ background: PHASE[k].color }} />{PHASE[k].label}</span>,
    items: tickets.filter((t) => phaseOf(t) === k),
  }));
}

function BoardView({
  tickets, group, onOpen, onMove,
}: { tickets: Ticket[]; group: GroupKey; onOpen: (id: string) => void; onMove: (id: string, ph: Phase) => void }) {
  /* the ticket id currently being dragged, and the column being hovered over.
     `overCol` drives the .is-over drop-zone highlight (mirrors the reference). */
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);

  if (!tickets.length) return <EmptyState />;
  const byPhase = group === "phase";
  const cols = boardCols(tickets, group);

  const endDrag = () => { setDragId(null); setOverCol(null); };
  const dropOn = (ph: Phase) => { if (dragId) onMove(dragId, ph); endDrag(); };

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100%" }}>
      <div className="kb-cap">
        <span className="kb-cap__l">BOARD</span>
        <span className="kb-cap__n">{GROUPS[group] || "Stage"}</span>
        {byPhase
          ? <span className="faint" style={{ fontSize: 10 }}>drag cards between stages · stages flow left → right</span>
          : <span className="faint" style={{ fontSize: 10 }}>grouped by {(GROUPS[group] || "").toLowerCase()}</span>}
      </div>
      <div className="kb" style={{ flex: 1, minHeight: 0 }}>
        <div className="kb-cols" style={{ height: "100%" }}>
          {cols.map((col) => {
            const items = col.items.slice().sort(compareTickets);
            /* only the stage columns (col.drop) accept a drop, exactly like the reference. */
            const dropProps = col.drop
              ? {
                  onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (overCol !== col.id) setOverCol(col.id); },
                  onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverCol((c) => (c === col.id ? null : c)); },
                  onDrop: (e: React.DragEvent) => { e.preventDefault(); dropOn(col.id as Phase); },
                }
              : {};
            return (
              <div key={col.id} className="kb-col">
                <div className="kb-col__h">
                  {col.head}
                  <span className="kb-col__n">{items.length}</span>
                </div>
                <div className={`kb-col__body ${col.drop && overCol === col.id ? "is-over" : ""}`}
                  data-drop={col.drop ? col.id : undefined} {...dropProps}>
                  {items.length
                    ? items.map((t) => (
                      <BoardCard key={t.id} tk={t} group={group} byPhase={byPhase}
                        onOpen={onOpen}
                        dragging={dragId === t.id}
                        onDragStart={byPhase ? () => setDragId(t.id) : undefined}
                        onDragEnd={endDrag} />
                    ))
                    : <div className="kb-empty faint">—</div>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function BoardCard({
  tk, group, byPhase, onOpen, dragging, onDragStart, onDragEnd,
}: {
  tk: Ticket; group: GroupKey; byPhase: boolean;
  onOpen: (id: string) => void;
  dragging?: boolean;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}) {
  return (
    <div className={`kb-card ${dragging ? "is-drag" : ""}`} data-card={tk.id}
      draggable={byPhase || undefined}
      onDragStart={onDragStart ? (e) => { e.dataTransfer.setData("text/plain", tk.id); e.dataTransfer.effectAllowed = "move"; onDragStart(); } : undefined}
      onDragEnd={onDragEnd}
      onClick={(e) => { if ((e.target as HTMLElement).closest("button")) return; onOpen(tk.id); }}>
      <div className="kb-card__top">
        <span className="kb-card__id">{tk.id}</span>
        <TypeChip type={tk.type} />
        {tk.bug && <span className="kb-flag" title="Bug"><Icon name="flag" size={10} /></span>}
        {tk.blocked && <span className="kb-block" title="Blocked"><Icon name="link" size={10} /></span>}
        {group !== "ini" && <><span className="grow" /><IniChip k={tk.ini} /></>}
      </div>
      <div className={`kb-card__t ${isDone(tk) ? "lst-title--done" : ""}`}>{tk.title}</div>
      {tk.labels.length > 0 && (
        <div className="kb-card__labels"><Labels labels={tk.labels} /></div>
      )}
      <div className="kb-card__foot">
        <PrioTag p={tk.pri} />
        <span className="kb-card__est">{tk.est}h</span>
        <span className="grow" />
        {byPhase ? <span className="kb-card__due mono">{tk.due || "—"}</span> : <StagePill tk={tk} />}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- LIST ---- */
function listGroups(tickets: Ticket[], group: GroupKey): [React.ReactNode, Ticket[], string][] {
  if (group === "ini")
    return INI_ORDER.map((k) => [<IniChip key={k} k={k} full />, tickets.filter((t) => t.ini === k), INIS[k].color] as [React.ReactNode, Ticket[], string])
      .filter((g) => g[1].length);
  if (group === "type")
    return (Object.keys(TYPE) as TaskType[]).map((k) => [<span key={k}><TypeChip type={k} /> {TYPE[k].label}</span>, tickets.filter((t) => t.type === k), TYPE[k].color] as [React.ReactNode, Ticket[], string])
      .filter((g) => g[1].length);
  if (group === "pri")
    return (["P1", "P2", "P3", "P4"] as Priority[]).map((p) => [PRIO[p].label, tickets.filter((t) => t.pri === p), PRIO[p].color] as [React.ReactNode, Ticket[], string])
      .filter((g) => g[1].length);
  return PHASE_ORDER.map((k) => [PHASE[k].label, tickets.filter((t) => phaseOf(t) === k), PHASE[k].color] as [React.ReactNode, Ticket[], string])
    .filter((g) => g[1].length);
}

function ListView({ tickets, group, onOpen }: { tickets: Ticket[]; group: GroupKey; onOpen: (id: string) => void }) {
  if (!tickets.length) return <EmptyState />;
  const groups = listGroups(tickets, group);
  return (
    <div className="lst">
      <div className="lst-head">
        <span className="lst-c-title">Task</span>
        <span className="lst-c-as">Initiative</span>
        <span className="lst-c-pri">Priority</span>
        <span className="lst-c-st">Stage</span>
        <span className="lst-c-est">Est</span>
        <span className="lst-c-due">Due</span>
      </div>
      {groups.map((g, gi) => {
        const rows = g[1].slice().sort(compareTickets);
        const doneN = rows.filter(isDone).length;
        return (
          <div key={gi} className="lst-group">
            <div className="lst-group__h">
              <span className="lst-group__dot" style={{ background: g[2] }} />
              <span className="lst-group__t">{g[0]}</span>
              <span className="lst-group__n">{rows.length}</span>
              <span className="lst-group__pct faint mono">{doneN}/{rows.length} done</span>
            </div>
            {rows.map((t) => <ListRow key={t.id} tk={t} onOpen={onOpen} />)}
          </div>
        );
      })}
    </div>
  );
}

function ListRow({ tk, onOpen }: { tk: Ticket; onOpen: (id: string) => void }) {
  return (
    <div className="lst-row" data-open={tk.id} onClick={() => onOpen(tk.id)}>
      <span className="lst-c-title">
        <span className="lst-id">{tk.id}</span>
        <TypeChip type={tk.type} />
        <span className={`lst-title ${isDone(tk) ? "lst-title--done" : ""}`}>
          {tk.bug && <><span className="kb-flag"><Icon name="flag" size={10} /></span>{" "}</>}
          {tk.title}
        </span>
        {tk.blocked && <span className="lst-blk" title="Blocked"><Icon name="link" size={11} /></span>}
        <Labels labels={tk.labels} />
      </span>
      <span className="lst-c-as"><IniChip k={tk.ini} /></span>
      <span className="lst-c-pri"><PrioTag p={tk.pri} /></span>
      <span className="lst-c-st"><StagePill tk={tk} /></span>
      <span className="lst-c-est mono">{tk.est}h</span>
      <span className="lst-c-due mono">{tk.due || "—"}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ TABLE ---- */
function TableView({ tickets, onOpen }: { tickets: Ticket[]; onOpen: (id: string) => void }) {
  if (!tickets.length) return <EmptyState />;
  const rows = tickets.slice().sort(compareTickets);
  return (
    <div className="atbl">
      <table>
        <thead>
          <tr>
            <th>ID</th><th>Task</th><th>Initiative</th><th>Type</th>
            <th>Priority</th><th>Stage</th><th className="ar">Est</th><th className="ar">Due</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} data-open={t.id} onClick={() => onOpen(t.id)} style={{ cursor: "pointer" }}>
              <td className="mono atbl-id">{t.id}</td>
              <td className="atbl-t">
                {t.bug && <><span className="kb-flag"><Icon name="flag" size={10} /></span>{" "}</>}
                <span className={isDone(t) ? "lst-title--done" : ""}>{t.title}</span>
              </td>
              <td><IniChip k={t.ini} /></td>
              <td><TypeChip type={t.type} /></td>
              <td><PrioTag p={t.pri} /></td>
              <td><StagePill tk={t} /></td>
              <td className="ar mono">{t.est}h</td>
              <td className="ar mono">{t.due || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
