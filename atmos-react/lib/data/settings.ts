/* ============================================================================
   lib/data/settings.ts — Settings mock, ported from app/js/views/settings.js.

   The reference keeps its whole account/workspace model inline (ME, SESSIONS,
   KEYS, the per-pane copy). Here it is lifted into typed interfaces + async
   getters so the Settings screen reads it exactly as it would read a real API.
   Swap each `return Promise.resolve(...)` body for a `fetch()` call when a
   backend exists — the return TYPES are the contract; the page never changes.

   Example wiring:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getAccount(): Promise<Account> {
       const r = await fetch(`${API}/settings/account`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load account");
       return r.json();
     }
   ============================================================================ */

/* ---- the signed-in account (settings.js ME) ---- */
export interface Account {
  name: string;
  role: string;
  email: string;
  workspace: string;
  plan: string;
  region: string;
  since: string;
}

/* ---- a device / browser signed in to the account (settings.js SESSIONS) ---- */
export interface Session {
  id: string;
  device: string; /* "MacBook Pro · Chrome" */
  location: string; /* "Madrid, ES" */
  when: string; /* "Active now" | "2 hours ago" */
  current: boolean; /* the device you're on */
  phone?: boolean; /* renders the card glyph instead of grid */
}

/* ---- a programmatic API key (settings.js KEYS) ---- */
export interface ApiKey {
  id: string;
  name: string; /* "Production" */
  token: string; /* masked — "atmos_live_••••8f2a" */
  meta: string; /* "Created 2 months ago · last used 4h ago" */
}

/* ---- the feature-nav sections (settings.js PANES + DESC) ---- */
export type PaneId =
  | "profile" | "appearance" | "workspace"
  | "notifications" | "security" | "api" | "workflows";

export interface Pane {
  id: PaneId;
  icon: string; /* Icon name */
  label: string;
  desc: string; /* page-header sub-line */
}

/* ============================================================================
   WORKFLOWS — the typed stage-ladder model the Act board consumes, moved here
   from the product Settings page. Ported from the reference workflow editor in
   app/js/views/initiatives.js (defaultWorkflows / templateLibrary /
   officialWorkflows) + the per-type LADDERS in app/js/views/tasks.js.

   A Workflow is one task TYPE with an ORDERED set of STAGES (the ladder). Each
   stage has a category (todo | active | done) that colors its dot the same way
   the Act board does (CAT in initiatives.js). The Settings → Workflows editor
   lets you add / rename / reorder / remove stages and add whole workflows.
   ---------------------------------------------------------------------------- */

/* task TYPE of a workflow (initiatives.js TYPE) */
export type WorkflowType = "tech" | "design" | "nontech" | "bug" | "custom";

/* stage category → dot color (initiatives.js CAT) */
export type StageCat = "todo" | "active" | "done";

export interface WorkflowStage {
  id: string;
  name: string; /* "Backlog" */
  cat: StageCat; /* colors the dot; done = terminal */
}

export interface Workflow {
  id: string;
  name: string; /* "Engineering" */
  type: WorkflowType; /* the task type this ladder serves */
  icon: string; /* Icon name for the row medallion */
  desc: string;
  stages: WorkflowStage[]; /* ordered ladder — the Act board flows these L→R */
}

/* type metadata (initiatives.js TYPE) — short label + dot color for the toggle */
export const WORKFLOW_TYPES: { value: WorkflowType; short: string; label: string; color: string }[] = [
  { value: "tech", short: "Tech", label: "Engineering", color: "#3b6ea5" },
  { value: "design", short: "Design", label: "Design", color: "#7c5cc4" },
  { value: "nontech", short: "Non-tech", label: "Non-tech", color: "#2f8e7a" },
  { value: "bug", short: "Bug", label: "Bug", color: "#c0432f" },
  { value: "custom", short: "Custom", label: "Custom", color: "#b8791f" },
];

/* stage-category dot colors (initiatives.js CAT) */
export const STAGE_CAT_COLORS: Record<StageCat, string> = {
  todo: "#9a948c",
  active: "var(--accent)",
  done: "var(--success)",
};

/* ============================================================================
   MOCK DATA (ported verbatim from settings.js)
   ============================================================================ */

const ACCOUNT: Account = {
  name: "Alberto Ruiz",
  role: "Product Manager",
  email: "alberto@acme.co",
  workspace: "Acme Capital · Diligence",
  plan: "Growth",
  region: "EU · Frankfurt",
  since: "Mar 2024",
};

const PANES: Pane[] = [
  { id: "profile", icon: "team", label: "Profile", desc: "Your personal details and regional preferences" },
  { id: "appearance", icon: "spark", label: "Appearance", desc: "Theme and display density" },
  { id: "workspace", icon: "grid", label: "Workspace", desc: "Workspace identity, automation and data residency" },
  { id: "workflows", icon: "layers", label: "Workflows", desc: "Typed stage ladders every initiative’s Act board follows" },
  { id: "notifications", icon: "bell", label: "Notifications", desc: "Choose what reaches your inbox" },
  { id: "security", icon: "settings", label: "Security", desc: "Authentication and the devices signed in" },
  { id: "api", icon: "bolt", label: "API keys", desc: "Programmatic access to your workspace" },
];

const SESSIONS: Session[] = [
  { id: "s1", device: "MacBook Pro · Chrome", location: "Madrid, ES", when: "Active now", current: true },
  { id: "s2", device: "iPhone 15 · Atmos app", location: "Madrid, ES", when: "2 hours ago", current: false, phone: true },
  { id: "s3", device: "Windows · Edge", location: "Lisbon, PT", when: "3 days ago", current: false },
];

const API_KEYS: ApiKey[] = [
  { id: "k1", name: "Production", token: "atmos_live_••••8f2a", meta: "Created 2 months ago · last used 4h ago" },
  { id: "k2", name: "Test", token: "atmos_test_••••11c0", meta: "Created 5 days ago · never used" },
];

/* ---- typed workflows (initiatives.js defaultWorkflows) ---- */
/* small helper: build an ordered ladder from [name, cat] tuples */
function ladder(rows: [string, StageCat][]): WorkflowStage[] {
  return rows.map(([name, cat], i) => ({ id: `s${i + 1}`, name, cat }));
}

const WORKFLOWS: Workflow[] = [
  {
    id: "eng", name: "Engineering", type: "tech", icon: "layers",
    desc: "Code work — branch to merge, gated by review and QA.",
    stages: ladder([
      ["Backlog", "todo"], ["In Progress", "active"], ["In Review", "active"],
      ["QA", "active"], ["Done", "done"],
    ]),
  },
  {
    id: "design", name: "Design", type: "design", icon: "spark",
    desc: "Design work — explore, review, approve, hand off.",
    stages: ladder([
      ["Backlog", "todo"], ["Designing", "active"], ["Review", "active"],
      ["Approved", "active"], ["Done", "done"],
    ]),
  },
  {
    id: "content", name: "Content", type: "nontech", icon: "file",
    desc: "Docs, comms and other non-engineering deliverables.",
    stages: ladder([
      ["To Do", "todo"], ["Drafting", "active"], ["Review", "active"], ["Published", "done"],
    ]),
  },
  {
    id: "bug", name: "Bug triage", type: "bug", icon: "flag",
    desc: "Defects — triage, investigate, fix, verify.",
    stages: ladder([
      ["Triage", "todo"], ["Investigating", "active"], ["Fixing", "active"],
      ["Verifying", "active"], ["Closed", "done"],
    ]),
  },
  {
    id: "cust", name: "Custom workflow", type: "custom", icon: "node",
    desc: "A branching flow flattened to a ladder — Intake, Review, then Done.",
    stages: ladder([
      ["Intake", "todo"], ["Review", "active"], ["Fast-track", "active"], ["Done", "done"],
    ]),
  },
];

/* ---- starter workflow templates (initiatives.js templateLibrary + officialWorkflows).
   Copied into the editor as a fully editable new workflow when picked. ---- */
export interface WorkflowTemplate {
  id: string;
  name: string;
  type: WorkflowType;
  icon: string;
  desc: string;
  official?: boolean;
  stages: WorkflowStage[];
}

const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  { id: "launch", name: "Marketing launch", type: "nontech", icon: "rocket", desc: "GTM / launch checklist.",
    stages: ladder([["Planned", "todo"], ["In Progress", "active"], ["Review", "active"], ["Scheduled", "active"], ["Live", "done"]]) },
  { id: "research", name: "Research", type: "custom", icon: "eye", desc: "Discovery, interviews and synthesis.",
    stages: ladder([["Queued", "todo"], ["Running", "active"], ["Synthesis", "active"], ["Shared", "done"]]) },
  { id: "data", name: "Data / Analytics", type: "tech", icon: "chart", desc: "Instrumentation, models and dashboards.",
    stages: ladder([["Backlog", "todo"], ["Building", "active"], ["Validating", "active"], ["Shipped", "done"]]) },
  { id: "ops", name: "Ops / Approvals", type: "nontech", icon: "check", desc: "Cross-functional approvals & rollout.",
    stages: ladder([["Requested", "todo"], ["In Review", "active"], ["Approved", "active"], ["Done", "done"]]) },
  { id: "off-ivda", name: "Atmos IVDA", type: "custom", icon: "target", official: true,
    desc: "The canonical Identify → Validate → Decide → Act flow Atmos is built around.",
    stages: ladder([["Identify", "todo"], ["Validate", "active"], ["Decide", "active"], ["Act", "active"], ["Shipped", "done"]]) },
  { id: "off-incident", name: "Incident response", type: "bug", icon: "flag", official: true,
    desc: "Official on-call playbook — detect, mitigate, resolve, then a required post-mortem.",
    stages: ladder([["Detected", "todo"], ["Mitigating", "active"], ["Resolved", "active"], ["Post-mortem", "done"]]) },
];

/* ---- select option sets used by the Profile / Workspace forms ---- */
export const TIMEZONES = ["(GMT+01:00) Madrid", "(GMT+00:00) London", "(GMT−5:00) New York"];
export const LANGUAGES = ["English (US)", "English (UK)", "Español", "Deutsch"];
export const DATE_FORMATS = ["31 Jan 2026", "Jan 31, 2026", "2026-01-31"];
export const WEEK_STARTS = ["Monday", "Sunday"];
export const DATA_REGIONS = ["EU · Frankfurt", "US · Virginia", "AP · Singapore"];

/* ============================================================================
   GETTERS — swap the bodies for fetch() when a backend exists.
   ============================================================================ */

export async function getAccount(): Promise<Account> {
  // return fetch(`${API}/settings/account`).then(r => r.json());
  return Promise.resolve(ACCOUNT);
}

export async function getPanes(): Promise<Pane[]> {
  // return fetch(`${API}/settings/panes`).then(r => r.json());
  return Promise.resolve(PANES);
}

export async function getSessions(): Promise<Session[]> {
  // return fetch(`${API}/settings/sessions`).then(r => r.json());
  return Promise.resolve(SESSIONS);
}

export async function getApiKeys(): Promise<ApiKey[]> {
  // return fetch(`${API}/settings/api-keys`).then(r => r.json());
  return Promise.resolve(API_KEYS);
}

export async function getWorkflows(): Promise<Workflow[]> {
  // return fetch(`${API}/settings/workflows`).then(r => r.json());
  // structuredClone so the editor mutates its own copy, not the module seed.
  return Promise.resolve(structuredClone(WORKFLOWS));
}

export async function getWorkflowTemplates(): Promise<WorkflowTemplate[]> {
  // return fetch(`${API}/settings/workflow-templates`).then(r => r.json());
  return Promise.resolve(structuredClone(WORKFLOW_TEMPLATES));
}
