/* ============================================================================
   MY TASKS DATA — the backend seam for the My-tasks screen (Act board, per-person).
   Ported from app/js/views/tasks.js: the signed-in person's work across EVERY
   initiative, on the same surface as an initiative's Act board (Board · List ·
   Table). The distinguishing element is the Initiative column/chip.

   To wire the real backend, replace ONLY the bodies of the async getters below
   with fetch() calls — the Tasks page that consumes them never changes. Keep the
   return TYPES identical to your API's shapes.

   Example:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getMyTasks(): Promise<Ticket[]> {
       const r = await fetch(`${API}/me/tasks`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load tasks");
       return r.json();
     }
   ============================================================================ */

import { memberName } from "@/lib/data";

/* The signed-in account — this is MY tasks. Resolve name via lib/data memberName. */
export const ME = "al";

/* ---- team pool used by the ticket rail's Assignee / Reporter selects ---------- */
/* Kept in-module so the rail has a stable option set even when the real member API
   is swapped in; ids line up with lib/data.ts MEMBERS. `memberName(id)` resolves
   the display name from the shared member store (read-only import — never edited). */
export const TEAM: string[] = ["al", "ng", "pk", "jm", "sl", "dh"];
export const memName = (id: string): string => memberName(id);

/* ---- typed workflows: task TYPE + its display atoms --------------------------- */
export type TaskType = "tech" | "design" | "nontech" | "bug";
export interface TypeMeta {
  label: string;
  short: string;
  color: string;
}
export const TYPE: Record<TaskType, TypeMeta> = {
  tech: { label: "Engineering", short: "Tech", color: "#3b6ea5" },
  design: { label: "Design", short: "Design", color: "#7c5cc4" },
  nontech: { label: "Non-tech", short: "Non-tech", color: "#2f8e7a" },
  bug: { label: "Bug", short: "Bug", color: "#c0432f" },
};

/* ---- priority atoms ---------------------------------------------------------- */
export type Priority = "P1" | "P2" | "P3" | "P4";
export interface PrioMeta {
  label: string;
  color: string;
}
export const PRIO: Record<Priority, PrioMeta> = {
  P1: { label: "Urgent", color: "var(--danger)" },
  P2: { label: "High", color: "var(--warn)" },
  P3: { label: "Medium", color: "#3b6ea5" },
  P4: { label: "Low", color: "var(--text-3)" },
};

/* ---- universal phases = the board's default columns (flow left → right) ------- */
export type Phase = "todo" | "progress" | "review" | "done";
export interface PhaseMeta {
  key: Phase;
  label: string;
  color: string;
}
export const PHASE: Record<Phase, PhaseMeta> = {
  todo: { key: "todo", label: "To Do", color: "#9a948c" },
  progress: { key: "progress", label: "In Progress", color: "var(--accent)" },
  review: { key: "review", label: "In Review", color: "var(--info)" },
  done: { key: "done", label: "Done", color: "var(--success)" },
};
export const PHASE_ORDER: Phase[] = ["todo", "progress", "review", "done"];

/* ---- grouping dimensions offered by the board / list ------------------------- */
export type GroupKey = "phase" | "ini" | "type" | "pri";
export const GROUPS: Record<GroupKey, string> = {
  phase: "Stage",
  ini: "Initiative",
  type: "Type",
  pri: "Priority",
};

/* ---- per-type stage ladders (a ticket's stage = LADDERS[type][si]) ----------- */
export interface Stage {
  name: string;
  phase: Phase;
}
const st = (name: string, phase: Phase): Stage => ({ name, phase });
export const LADDERS: Record<TaskType, Stage[]> = {
  tech: [st("Backlog", "todo"), st("In Progress", "progress"), st("In Review", "review"), st("QA", "review"), st("Done", "done")],
  design: [st("Backlog", "todo"), st("Designing", "progress"), st("Review", "review"), st("Approved", "review"), st("Done", "done")],
  nontech: [st("To Do", "todo"), st("Drafting", "progress"), st("Review", "review"), st("Published", "done")],
  bug: [st("Triage", "todo"), st("Investigating", "progress"), st("Fixing", "progress"), st("Verifying", "review"), st("Closed", "done")],
};

/* ---- initiatives (each points at a REAL initiative in lib/data.ts) ------------ */
export type IniKey = "A" | "B" | "C" | "D";
export interface IniMeta {
  code: string;
  name: string;
  /** id of the real Initiative (lib/data.ts) whose Act board this row opens. */
  id: string;
  color: string;
}
export const INIS: Record<IniKey, IniMeta> = {
  A: { code: "INI-1", name: "Promo-code failures", id: "i1", color: "#5b8266" },
  B: { code: "INI-2", name: "Checkout latency", id: "i4", color: "#a8576e" },
  C: { code: "INI-3", name: "Mobile onboarding", id: "i2", color: "#4a7a9c" },
  D: { code: "INI-4", name: "Billing migration", id: "i3", color: "#9c7b4a" },
};
export const INI_ORDER: IniKey[] = ["A", "B", "C", "D"];

/* ---- sub-tasks + comments (the ticket page's checklist + activity feed) ------- */
export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}
export interface Comment {
  /** member id of the author (resolve via memName). */
  by: string;
  body: string;
  /** relative time label ("2h ago", "just now"). */
  when: string;
}

/* ---- development metadata (the techy ticket's "dev box") ---------------------- */
/* Branch / pull-request state powering the Development rail on techy tickets.
   Mirrors initiatives.js devMeta: linking a branch, opening a PR, merging, and
   passing QA each advance the ticket's stage automatically. */
export type PrState = "open" | "merged";
export interface PullRequest {
  /** PR number ("#1287"). */
  num: number;
  state: PrState;
}

/* ---- attachments (the ticket's ATTACHMENTS section) --------------------------- */
export interface Attachment {
  name: string;
  /** file extension → drives FileBadge (png / pdf / csv / fig / …). */
  ext: string;
  /** human-readable size ("420 KB"). */
  size?: string;
  /** member id of the uploader (resolve via memName), or omitted for Atmos. */
  by?: string;
}

/* label pool offered by the ticket rail's Labels dropdown (mirrors wireTicket). */
export const LABEL_POOL: string[] = ["checkout", "caching", "mobile", "billing", "infra", "copy", "a11y", "perf", "telemetry"];

/* sample attachments offered by "Add attachment" (mirrors ATT_SAMPLES). */
export const ATT_SAMPLES: Attachment[] = [
  { name: "burst-trace.har", ext: "json", size: "1.2 MB" },
  { name: "p99-latency.png", ext: "png", size: "240 KB" },
  { name: "repro-steps.md", ext: "md", size: "3 KB" },
  { name: "coupon-grammar.csv", ext: "csv", size: "18 KB" },
  { name: "redlines.fig", ext: "fig", size: "4.6 MB" },
];

/* ---- the ticket -------------------------------------------------------------- */
export interface Ticket {
  id: string;
  title: string;
  ini: IniKey;
  type: TaskType;
  /** stage index into LADDERS[type]. */
  si: number;
  pri: Priority;
  /** estimate in hours. */
  est: number;
  /** human-readable due label, or null. */
  due: string | null;
  bug: boolean;
  labels: string[];
  blocked: boolean;
  /** member id of the assignee. */
  assignee: string;
  /** member id of the reporter ("Atmos" for auto-filed). */
  reporter: string;
  /** longform description body (editable on the ticket page). */
  desc: string;
  /** AI overview — OVERVIEW · AI section (editable / generatable). */
  overview: string;
  /** acceptance criteria — ACCEPTANCE CRITERIA section. */
  acceptance: string;
  /** technical details — TECHNICAL DETAILS section (techy tickets only). */
  tech: string;
  /** files linked to the ticket — ATTACHMENTS section. */
  attachments: Attachment[];
  /** ids of tickets that block this one (Blocked by rail field). */
  blockedBy: string[];
  /** id of the parent ticket if this is a sub-task / bug, else null. */
  parent: string | null;
  /** true for a SUB-TASK (a child task) — it lives ONLY in its parent's
      SUB-TASKS & BUGS section and is excluded from the board/list/table. A child
      BUG is NOT a sub (it stays on the board), mirroring the reference `.sub`. */
  sub?: boolean;
  subtasks: Subtask[];
  comments: Comment[];
  /** severity of a bug (S1-S4), else null — drives the create form's Severity select. */
  severity?: Severity | null;
  /** linked git branch name (Development rail), or null when not yet linked. */
  branch?: string | null;
  /** the open / merged pull request (Development rail), or null. */
  pr?: PullRequest | null;
}

/* ---- bug severity atoms (the create form's Severity select) ------------------- */
export type Severity = "S1" | "S2" | "S3" | "S4";
export const SEV_LABEL: Record<Severity, string> = {
  S1: "Critical", S2: "Major", S3: "Minor", S4: "Trivial",
};
/** severity → the priority it maps a filed bug to (mirrors initiatives.js SEV). */
export const SEV_PRI: Record<Severity, Priority> = {
  S1: "P1", S2: "P2", S3: "P3", S4: "P4",
};
type TicketSeed = Partial<
  Pick<Ticket,
    "labels" | "blocked" | "assignee" | "reporter" | "desc" | "subtasks" | "comments" |
    "overview" | "acceptance" | "tech" | "attachments" | "blockedBy" | "parent" | "sub" |
    "severity" | "branch" | "pr"
  >
>;
const t = (
  id: string, title: string, ini: IniKey, type: TaskType, si: number,
  pri: Priority, est: number, due: string | null, o: TicketSeed = {}
): Ticket => ({
  id, title, ini, type, si, pri, est, due,
  bug: type === "bug", labels: o.labels || [], blocked: !!o.blocked,
  assignee: o.assignee || ME,
  reporter: o.reporter || (type === "bug" ? "sl" : "al"),
  desc: o.desc || "",
  overview: o.overview || "",
  acceptance: o.acceptance || "",
  tech: o.tech || "",
  attachments: o.attachments || [],
  blockedBy: o.blockedBy || [],
  parent: o.parent ?? null,
  sub: o.sub ?? false,
  subtasks: o.subtasks || [],
  comments: o.comments || [],
  severity: o.severity ?? (type === "bug" ? "S2" : null),
  branch: o.branch ?? null,
  pr: o.pr ?? null,
});

/* a ticket is "techy" (shows TECHNICAL DETAILS + the dev meta block) when it's a
   bug or an engineering task — mirrors initiatives.js isTechy. */
export const isTechy = (tk: Ticket): boolean => tk.bug || tk.type === "tech";
let SUB_SEQ = 0;
const sub = (title: string, done = false): Subtask => ({ id: `s${++SUB_SEQ}`, title, done });

/* ---- Alberto's real cross-initiative task pool (ported from tasks.js) --------- */
const TASKS: Ticket[] = [
  /* INI-1 · Promo-code failures */
  t("A-2", "Pre-warm validator pool", "A", "tech", 1, "P1", 24, "Jul 7", {
    labels: ["perf"], assignee: "al", reporter: "sl",
    branch: "a-2-pre-warm-validator-pool", pr: { num: 1287, state: "open" },
    desc: "Cold validator pods add ~600ms to the first promo-code check after a scale event. Pre-warm a small pool on deploy and on autoscale so the p99 stays under budget during bursts.",
    overview: "Cold-start latency on the coupon validator is the dominant contributor to promo-code failures during traffic bursts. Pre-warming a small pod pool on deploy and autoscale removes the first-request penalty and holds p99 under the checkout budget.",
    acceptance: "• p99 validator latency < 200ms during a 10x burst\n• No cold pods serving traffic after an autoscale event\n• Load test in CI covering the scale-from-zero window",
    tech: "Add a warm-up hook to the boot sequence that primes the JIT and connection pool. Size the standby pool from the autoscale signal (min 2, scale with target concurrency). Watch memory headroom on the smaller instance types.",
    attachments: [{ name: "burst-trace.har", ext: "json", size: "1.2 MB", by: "sl" }, { name: "p99-latency.png", ext: "png", size: "240 KB", by: "al" }],
    subtasks: [sub("Add warm-up hook to the validator boot sequence", true), sub("Wire pool size to autoscale signal"), sub("Load-test the burst scenario")],
    comments: [{ by: "sl", body: "Picked this up — the estimate looks about right.", when: "2h ago" }],
  }),
  t("A-4", "Coupon fuzz tests", "A", "tech", 0, "P3", 10, "Jul 13", {
    assignee: "ng", reporter: "al",
    desc: "Property-based fuzzing over the coupon grammar to catch the parsing edge cases that slipped past unit tests.",
    subtasks: [sub("Model the coupon grammar"), sub("Add the fuzz harness to CI")],
  }),
  t("A-7", "Migration changelog", "A", "nontech", 1, "P3", 12, "Jul 11", {
    assignee: "dh", reporter: "al",
    desc: "Customer-facing changelog for the promo-code migration — what changed, what to expect, and the rollback plan.",
  }),
  t("A-9", "Promo telemetry events", "A", "tech", 4, "P2", 8, "Jul 1", {
    labels: ["telemetry"], assignee: "al", reporter: "sl",
    branch: "a-9-promo-telemetry-events", pr: { num: 1271, state: "merged" },
    desc: "Emit structured events for every promo-code decision so we can measure the failure rate directly instead of inferring it.",
    subtasks: [sub("Define the event schema", true), sub("Instrument the validator", true), sub("Dashboard the new events", true)],
    comments: [{ by: "al", body: "Shipped — events flowing to the warehouse now.", when: "1d ago" }],
  }),
  /* INI-2 · Checkout latency */
  t("B-9", "Regression: tax rounding", "B", "bug", 1, "P1", 8, "Jul 3", {
    labels: ["checkout"], assignee: "ng", reporter: "sl", severity: "S1",
    branch: "b-9-regression-tax-rounding", pr: { num: 1293, state: "open" },
    desc: "Tax totals are off by a cent under burst load — looks like a rounding edge when concurrent line-item updates race.",
    overview: "Auto-filed regression. Tax totals drift by a cent when concurrent line-item updates race the rounding step. Reproduce under burst load, fix the rounding order, and add a regression test so the edge stays closed.",
    acceptance: "• Tax total is exact under 100 concurrent line-item updates\n• Regression test reproduces the old failure and now passes\n• No change to steady-state totals",
    tech: "The rounding is applied per line-item before the concurrent merge, so a lost update can double-round. Move rounding to a single point after the merge, or make the merge commutative on the un-rounded subtotal.",
    attachments: [{ name: "repro-steps.md", ext: "md", size: "3 KB", by: "ng" }],
    subtasks: [sub("Reproduce under concurrent load", true), sub("Fix the rounding order"), sub("Add a regression test")],
    comments: [{ by: "ng", body: "On it — looks like a rounding edge under burst load.", when: "2h ago" }],
  }),
  t("B-4", "Latency budget dashboard", "B", "tech", 2, "P2", 10, "Jul 5", {
    assignee: "sl", reporter: "al",
    desc: "A single dashboard that tracks the checkout latency budget by stage so regressions surface before they hit customers.",
    subtasks: [sub("Define per-stage budgets"), sub("Build the panel")],
  }),
  t("B-7", "Connection reuse audit", "B", "bug", 4, "P2", 6, "Jun 28", {
    assignee: "ng", reporter: "sl",
    desc: "Audit where we open fresh connections on the hot path instead of reusing pooled ones.",
  }),
  /* INI-3 · Mobile onboarding */
  t("C-1", "Onboarding skip-logic", "C", "tech", 0, "P2", 18, "Jul 14", {
    assignee: "al", reporter: "dh",
    desc: "Let returning users skip steps they've already completed so onboarding doesn't feel repetitive.",
    subtasks: [sub("Map the skippable steps"), sub("Persist completion state")],
  }),
  t("C-5", "Primer copy polish", "C", "design", 1, "P3", 6, "Jul 12", {
    assignee: "pk", reporter: "dh",
    desc: "Tighten the onboarding primer copy — shorter, warmer, and consistent with the new voice.",
  }),
  t("C-8", "Push-permission QA", "C", "tech", 3, "P3", 8, "Jul 9", {
    blocked: true, blockedBy: ["C-1"], assignee: "al", reporter: "sl",
    desc: "QA the push-permission prompt across OS versions once the skip-logic lands.",
    acceptance: "• Prompt verified on the last two major iOS and Android releases\n• No double-prompt after the skip-logic path\n• Screenshots attached for each OS version",
  }),
  t("C-2", "Empty-state illustrations", "C", "design", 0, "P4", 8, "Jul 16", {
    assignee: "pk", reporter: "pk",
    desc: "A small set of empty-state illustrations for the onboarding surfaces.",
  }),
  /* INI-4 · Billing migration */
  t("D-3", "Invoice backfill job", "D", "tech", 1, "P1", 16, "Jul 8", {
    assignee: "sl", reporter: "ng",
    desc: "Backfill historical invoices into the new billing store, idempotent and resumable.",
    subtasks: [sub("Write the resumable batch job", true), sub("Dry-run against staging"), sub("Reconcile totals")],
  }),
  t("D-6", "Dunning email copy", "D", "nontech", 2, "P3", 6, "Jul 10", {
    assignee: "dh", reporter: "ng",
    desc: "Rewrite the dunning email sequence to be clearer and less alarming while still recovering revenue.",
  }),
  t("D-2", "Billing states redlines", "D", "design", 3, "P2", 10, "Jul 6", {
    assignee: "pk", reporter: "ng",
    desc: "Redlines for every billing state — active, past-due, grace, suspended — with the exact spacing and tokens.",
  }),
  t("D-8", "Refund ledger reconcile", "D", "tech", 0, "P2", 14, "Jul 15", {
    blocked: true, blockedBy: ["D-3"], assignee: "sl", reporter: "ng",
    desc: "Reconcile the refund ledger against the payment processor before the cutover.",
    tech: "Pull the processor's settlement report, diff against the internal ledger, and flag any row that doesn't net to zero. Must run after the invoice backfill so the historical rows exist to reconcile against.",
  }),

  /* ---- sub-tasks + bugs (real child tickets, linked by `parent`) --------------
     These file UNDER a parent ticket and show in its SUB-TASKS & BUGS section.
     A SUB-TASK (`sub: true`) inherits the parent's workflow type and is excluded
     from the board/list/table — it lives only under its parent. A child BUG is a
     first-class ticket that DOES appear on the board (like the reference's BUG-1),
     as well as under its parent. Clicking any row opens its own ticket page. */
  t("A-11", "Document the pool-sizing heuristic", "A", "tech", 4, "P3", 3, "Jul 9", {
    parent: "A-2", sub: true, assignee: "al", reporter: "sl",
    desc: "Write up how the standby pool size is derived from the autoscale signal so on-call can tune it during an incident.",
  }),
  t("A-12", "Warm-up hook double-fires on redeploy", "A", "bug", 1, "P2", 4, "Jul 6", {
    parent: "A-2", severity: "S2", assignee: "sl", reporter: "ng",
    desc: "On a rolling redeploy the warm-up hook runs twice, briefly doubling pool memory before the old pods drain.",
    tech: "Guard the hook with a once-per-boot latch keyed on the deploy id so a rolling restart can't double-prime the pool.",
  }),
  t("D-11", "Reconcile totals against staging", "D", "tech", 1, "P3", 4, "Jul 9", {
    parent: "D-3", sub: true, assignee: "sl", reporter: "ng",
    desc: "After the dry-run, reconcile the backfilled invoice totals against the staging ledger and record any drift before the production run.",
  }),
];

/* ---- model helpers (pure — safe to call in render) ---------------------------- */
/** Find a ticket by id within a pool (the ticket rail resolves blockers / parent). */
export const findTicket = (pool: Ticket[], id: string): Ticket | undefined =>
  pool.find((t) => t.id === id);

/** Child tickets (sub-tasks + bugs) filed under a parent ticket id. Sub-tasks and
    bugs are REAL tickets (their own stage ladder / status), linked by `parent` —
    exactly like the reference's m.tasks.filter(x => x.parent === t.id). */
export const childrenOf = (pool: Ticket[], id: string): Ticket[] =>
  pool.filter((t) => t.parent === id);
export const stageOf = (tk: Ticket): Stage => {
  const L = LADDERS[tk.type];
  return L[Math.max(0, Math.min(tk.si, L.length - 1))];
};
export const phaseOf = (tk: Ticket): Phase => stageOf(tk).phase;
export const isDone = (tk: Ticket): boolean => phaseOf(tk) === "done";
/** stage index of the FIRST stage in `tk`'s ladder whose phase is `ph`. */
export const siForPhase = (tk: Ticket, ph: Phase): number => {
  const L = LADDERS[tk.type];
  const i = L.findIndex((s) => s.phase === ph);
  return i < 0 ? tk.si : i;
};

/* ---- KPI metric definitions (drive the clickable filter chips) --------------- */
export type MetricKey = "progress" | "review" | "bugs" | "done";
export const METRICS: Record<MetricKey, { label: string; test: (tk: Ticket) => boolean }> = {
  progress: { label: "In progress", test: (tk) => phaseOf(tk) === "progress" },
  review: { label: "In review", test: (tk) => phaseOf(tk) === "review" },
  bugs: { label: "Open bugs", test: (tk) => tk.bug && !isDone(tk) },
  done: { label: "Done", test: isDone },
};

export interface TaskCounts {
  total: number;
  done: number;
  progress: number;
  review: number;
  bugs: number;
  pct: number;
}
export function countTasks(list: Ticket[]): TaskCounts {
  const n = (f: (tk: Ticket) => boolean) => list.filter(f).length;
  const total = list.length;
  const done = n(isDone);
  return {
    total,
    done,
    progress: n((tk) => phaseOf(tk) === "progress"),
    review: n((tk) => phaseOf(tk) === "review"),
    bugs: n((tk) => tk.bug && !isDone(tk)),
    pct: total ? Math.round((done / total) * 100) : 0,
  };
}

/** Board sort: by phase, then priority, then id (mirrors tasks.js cmp). */
export function compareTickets(a: Ticket, b: Ticket): number {
  return (
    PHASE_ORDER.indexOf(phaseOf(a)) - PHASE_ORDER.indexOf(phaseOf(b)) ||
    (a.pri > b.pri ? 1 : a.pri < b.pri ? -1 : 0) ||
    (a.id > b.id ? 1 : -1)
  );
}

/* ---- initiative <-> IniKey mapping ------------------------------------------- */
/** Resolve the IniKey whose real initiative id (lib/data.ts) matches `iniId`. */
export const iniKeyForId = (iniId: string): IniKey | null =>
  (INI_ORDER.find((k) => INIS[k].id === iniId) ?? null);

/** Resolve blocker ids → {id,title,open} against the module pool (the ticket rail
    shows the blocked-by banner + chips). `open` = the blocker is not yet done. */
export interface BlockerRef { id: string; title: string; open: boolean }
export const resolveBlockers = (ids: string[]): BlockerRef[] =>
  ids.map((id) => {
    const b = TASKS.find((t) => t.id === id);
    return b ? { id: b.id, title: b.title, open: !isDone(b) } : { id, title: id, open: true };
  });
/** Every ticket in the same initiative as `tk` (candidate blockers for the rail). */
export const blockerCandidates = (tk: Ticket): Ticket[] =>
  TASKS.filter((t) => t.ini === tk.ini && t.id !== tk.id);
/** Candidate parent / blocker tickets scoped to one IniKey (the create form). */
export const ticketsInIni = (ini: IniKey): Ticket[] => TASKS.filter((t) => t.ini === ini);

/* ---- create helpers (the New task / File a bug flow — mirrors createModal) ---- */
/** kebab-case a branch name from an id + title (mirrors initiatives.js slug). */
export const slugBranch = (id: string, title: string): string =>
  `${id}-${title}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 46);
/** the id-number of a ticket (mirrors initiatives.js idNum). */
export const idNum = (id: string): number => parseInt(String(id).replace(/\D/g, ""), 10) || 0;
/** the next free ticket id for an initiative, unique across the LIVE pool (tasks
    AND bugs share one per-initiative number space, matching the seed — A-2, A-11,
    A-12…). Pass the in-session pool so ids created this session don't collide
    (two children created in a row must get distinct ids). */
export function nextTicketId(pool: Ticket[], ini: IniKey): string {
  const nums = pool.filter((t) => t.ini === ini).map((t) => idNum(t.id));
  const next = (nums.length ? Math.max(...nums) : 0) + 1;
  return `${ini}-${next}`;
}

/** Draft shape the CreateTaskModal collects before calling createTicket. */
export interface NewTicketDraft {
  mode: "task" | "bug" | "subtask";
  ini: IniKey;
  title: string;
  type: TaskType;
  assignee: string;
  owner: string;
  pri: Priority;
  severity: Severity;
  est: number;
  due: string | null;
  blockedBy: string[];
  parent: string | null;
  overview: string;
  desc: string;
  acceptance: string;
  tech: string;
  attachments: Attachment[];
}

/** Build a fully-hydrated Ticket from a create-form draft (mirrors createModal's
    mk() call). Bugs land in the bug ladder at Triage; tasks land at Backlog. The
    caller pushes the returned ticket into its in-session pool. */
export function createTicket(d: NewTicketDraft, pool: Ticket[] = TASKS): Ticket {
  const bug = d.mode === "bug";
  const subtask = d.mode === "subtask";
  /* a bug lands in the bug ladder; a sub-task inherits its PARENT's workflow type
     (d.type is seeded from the parent by the modal) and starts at that ladder's
     first stage; a task uses its chosen type. */
  const type: TaskType = bug ? "bug" : d.type;
  return {
    id: nextTicketId(pool, d.ini),
    title: d.title.trim() || (bug ? "Untitled bug" : subtask ? "Untitled sub-task" : "Untitled task"),
    ini: d.ini,
    type,
    si: 0,                                   // first stage of the type's ladder
    pri: bug ? SEV_PRI[d.severity] : d.pri,
    est: Math.max(1, d.est),
    due: d.due,
    bug,
    labels: [],
    blocked: d.blockedBy.length > 0,
    assignee: d.assignee,
    reporter: d.owner || d.assignee,
    desc: d.desc,
    overview: d.overview,
    acceptance: d.acceptance,
    tech: d.tech,
    attachments: d.attachments.slice(),
    blockedBy: d.blockedBy.slice(),
    parent: bug || subtask ? d.parent : null,
    sub: subtask,
    subtasks: [],
    comments: [],
    severity: bug ? d.severity : null,
    branch: null,
    pr: null,
  };
}

/** AI overview text for a draft (mirrors initiatives.js aiOverview). */
export function aiOverviewFor(d: { title: string; type: TaskType; ini: IniKey; bug: boolean }): string {
  const iniName = INIS[d.ini].name;
  if (d.bug)
    return `Regression report. This bug — “${d.title || "untitled"}” — was filed under the “${iniName}” initiative. Reproduce the failure, isolate the regressing change, fix and verify; closing it rolls up to the parent task.`;
  const wf = TYPE[d.type].label;
  return `This ${wf.toLowerCase()} task — “${d.title || "untitled"}” — supports the “${iniName}” initiative. Scope: deliver the change end-to-end on the ${wf} workflow. Define “done” by the acceptance criteria below, keep the estimate honest, and link a branch so the board tracks it automatically.`;
}

/* ---- getters (the backend seam — swap bodies for fetch) ---------------------- */
/** The signed-in person's whole cross-initiative task pool. */
export async function getMyTasks(): Promise<Ticket[]> {
  // swap for: fetch(`${API}/me/tasks`).then(r => r.json())
  return TASKS;
}
/** The tickets on ONE initiative's Act board, keyed by the real initiative id
    (lib/data.ts — e.g. "i1"). Returns [] if the initiative has no mapped board. */
export async function getInitiativeTickets(iniId: string): Promise<Ticket[]> {
  // swap for: fetch(`${API}/initiatives/${iniId}/tasks`).then(r => r.json())
  const key = iniKeyForId(iniId);
  return key ? TASKS.filter((t) => t.ini === key) : [];
}
/** A single ticket by id (used to expand a deep-linked ticket page). */
export async function getTicket(id: string): Promise<Ticket | undefined> {
  // swap for: fetch(`${API}/tasks/${id}`).then(r => r.json())
  return TASKS.find((t) => t.id === id);
}
/** The fully-hydrated ticket for the expanded ticket page — includes the rail
    metadata (assignee, reporter, labels), the description, sub-tasks and the
    comment thread. Same shape as Ticket; separate getter so the real backend can
    join in the heavier fields only when a ticket is actually opened. */
export async function getTicketDetail(id: string): Promise<Ticket | undefined> {
  // swap for: fetch(`${API}/tasks/${id}?expand=detail`).then(r => r.json())
  return TASKS.find((t) => t.id === id);
}
/** The typed workflows (task types + their stage ladders). */
export async function getWorkflows(): Promise<Record<TaskType, Stage[]>> {
  // swap for: fetch(`${API}/workflows`).then(r => r.json())
  return LADDERS;
}
