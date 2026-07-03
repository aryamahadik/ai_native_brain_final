/* ============================================================================
   INTEGRATIONS DATA — the backend seam for the Integrations screen.
   ----------------------------------------------------------------------------
   Faithful port of the catalog + auth schemas + per-stream field schemas that
   live inline in app/js/views/integrations.js. In the reference these are module
   constants (APPS, AUTH_FIELDS, STREAM_FIELDS, PRODUCTS, PRODUCT_COVERAGE …);
   here they're typed and exposed behind async getters so the UI never touches
   a literal. To wire a real backend, replace ONLY the getter bodies with fetch()
   — the page/subnav that consume them never change.

   Example wiring:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getIntegrations(): Promise<Integration[]> {
       const r = await fetch(`${API}/integrations`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load integrations");
       return r.json();
     }
   ============================================================================ */

/* ---------------------------------------------------------------- types ---- */
export type AuthType =
  | "api_key" | "api_secret_key" | "pat" | "basic_token" | "oauth2" | "api_app_key";

export type ConnStatus = "connected" | "not_connected";

/** One row of the catalog grid (ported from mk() in integrations.js). */
export interface Integration {
  slug: string;
  name: string;
  category: string;
  description: string;
  auth_type: AuthType;
  stream_count: number;
  raw_count: number;
  has_credentials: boolean;
  status: ConnStatus;
  streamNames: string[];
}

/** One credential input in the connect modal (AUTH_FIELDS). */
export interface AuthField {
  key: string;
  label: string;
  secret: boolean;
  placeholder?: string;
}

/** Setup-guide copy for the connect modal (SETUP_DOCS). */
export interface SetupDoc {
  tagline: string;
  steps: string[];
  fieldHelp?: Record<string, string>;
  note?: string;
  setupUrl?: string;
}

/** A discovered schema field, possibly nested (STREAM_FIELDS / streamSchema). */
export interface SchemaField {
  name: string;
  type: string;
  fill_rate: number;
  path?: string;
  is_id?: boolean;
  is_cursor?: boolean;
  seen_in_data?: boolean;
  description?: string;
  children?: SchemaField[];
  element?: { type: string; children: SchemaField[] };
}

/** Resolved schema for one stream (streamSchema()). */
export interface StreamSchema {
  stream: string;
  display_name: string;
  fields: SchemaField[];
  discovered_count: number;
  documented_unseen_count: number;
  total_records: number;
  curated_field_count: number;
  edge_cases: string[];
}

/** A stream row inside a connection detail (buildDetail streams[]). */
export interface DetailStream {
  stream: string;
  display_name: string;
  total_records: number;
  curated_field_count: number;
  default_selected: boolean;
  endpoint: string;
  selection: { enabled: boolean; selected_fields: string[] | null };
}

/** A single sync run in the activity list / chart (mockRuns()). */
export interface SyncRun {
  id: string;
  status: "success" | "failed";
  records_total: number;
  dry_run: boolean;
  started_at: string;
}

/** The connection working state (buildDetail().connection). */
export interface Connection {
  has_credentials: boolean;
  status: ConnStatus;
  last_sync_at: string | null;
  last_test_at: string | null;
  last_test_status: "live" | null;
}

/** Full detail workspace payload for one integration (buildDetail()). */
export interface IntegrationDetail {
  name: string;
  slug: string;
  category: string;
  dlt_source: string;
  api_base_url: string;
  auth_type: AuthType;
  auth_fields: AuthField[];
  docs_url: string;
  description: string;
  streams: DetailStream[];
  connection: Connection;
  runs: SyncRun[];
  eventsToday: number;
  uptime: number | null;
}

export interface Product { id: string; name: string; area: string; color: string }
export type Coverage = Record<string, "enabled" | "disabled">;

/* ------------------------------------------------------------- catalog ---- */
function mk(
  slug: string, name: string, category: string, description: string,
  auth_type: AuthType, stream_count: number, raw_count: number,
  streamNames: string[], connected = true,
): Integration {
  return {
    slug, name, category, description, auth_type, stream_count, raw_count, streamNames,
    has_credentials: connected,
    status: connected ? "connected" : "not_connected",
  };
}

const APPS: Integration[] = [
  mk("amplitude", "Amplitude", "Analytics", "Product analytics events, charts & cohorts.", "api_key", 4, 28100, ["events", "users", "cohorts", "charts"]),
  mk("mixpanel", "Mixpanel", "Analytics", "Behavioral event tracking & funnels.", "api_secret_key", 5, 31250, ["events", "engage", "funnels", "retention", "annotations"]),
  mk("posthog", "PostHog", "Analytics", "Product analytics, session replay, persons.", "api_key", 4, 15400, ["events", "persons", "cohorts", "feature_flags"]),
  mk("github", "GitHub", "Dev", "Repos, commits, issues & pull requests.", "pat", 6, 9870, ["repos", "commits", "issues", "pull_requests", "releases", "workflow_runs"]),
  mk("gitlab", "GitLab", "Dev", "Projects, merge requests, pipelines.", "pat", 5, 4120, ["projects", "merge_requests", "pipelines", "commits", "issues"], false),
  mk("jira", "Jira", "Issue Tracking", "Issues, sprints, boards & worklogs.", "basic_token", 5, 11260, ["issues", "sprints", "boards", "projects", "worklogs"]),
  mk("linear", "Linear", "Issue Tracking", "Issues, cycles, projects & teams.", "api_key", 4, 3340, ["issues", "cycles", "projects", "teams"]),
  mk("sentry", "Sentry", "Observability", "Error & performance monitoring.", "pat", 3, 8160, ["issues", "events", "releases"]),
  mk("datadog", "Datadog", "Observability", "Metrics, monitors, SLOs & logs.", "api_app_key", 5, 21900, ["monitors", "slos", "events", "metrics", "dashboards"]),
  mk("stripe", "Stripe", "Payments", "Charges, customers, subscriptions & invoices.", "api_secret_key", 6, 12480, ["charges", "customers", "subscriptions", "invoices", "refunds", "disputes"]),
  mk("zendesk", "Zendesk", "Support", "Support tickets, users & metrics.", "basic_token", 5, 7430, ["tickets", "ticket_metrics", "users", "organizations", "satisfaction_ratings"]),
  mk("intercom", "Intercom", "Support", "Conversations, contacts & companies.", "pat", 4, 6210, ["conversations", "contacts", "companies", "tickets"], false),
  mk("slack", "Slack", "Collaboration", "Messages, channels & users.", "oauth2", 5, 18640, ["messages", "channels", "users", "reactions", "files"]),
  mk("notion", "Notion", "Collaboration", "Pages, databases & blocks.", "pat", 3, 2980, ["pages", "databases", "blocks"]),
  mk("confluence", "Confluence", "Collaboration", "Spaces, pages & comments.", "basic_token", 4, 3760, ["spaces", "pages", "comments", "attachments"], false),
  mk("figma", "Figma", "Design", "Files, comments & components.", "pat", 3, 1540, ["files", "comments", "components"]),
  mk("salesforce", "Salesforce", "CRM", "Accounts, opportunities, leads & cases.", "oauth2", 6, 9120, ["accounts", "opportunities", "leads", "contacts", "cases", "tasks"], false),
  mk("hubspot", "HubSpot", "CRM", "Contacts, deals, companies & tickets.", "api_key", 5, 8470, ["contacts", "deals", "companies", "tickets", "engagements"]),
];

export const CAT_ORDER = ["Analytics", "Dev", "Issue Tracking", "Observability", "Payments", "Support", "Collaboration", "Design", "CRM"];

export const AUTH_FIELDS: Record<AuthType, AuthField[]> = {
  api_key: [{ key: "api_key", label: "API key", secret: true, placeholder: "sk_..." }],
  api_secret_key: [{ key: "secret_key", label: "Secret key", secret: true, placeholder: "sk_live_..." }],
  pat: [{ key: "access_token", label: "Personal access token", secret: true, placeholder: "ghp_..." }],
  basic_token: [{ key: "email", label: "Account email", secret: false, placeholder: "you@company.com" }, { key: "api_token", label: "API token", secret: true }],
  oauth2: [{ key: "client_id", label: "Client ID", secret: false }, { key: "client_secret", label: "Client secret", secret: true }],
  api_app_key: [{ key: "api_key", label: "API key", secret: true }, { key: "app_key", label: "Application key", secret: true }],
};

export const AUTH_LABEL: Record<AuthType, string> = {
  api_key: "API key", api_secret_key: "API secret key", pat: "Personal access token",
  basic_token: "Basic (email + token)", oauth2: "OAuth 2.0", api_app_key: "API + app key",
};

const API_BASE: Record<string, string> = {
  stripe: "https://api.stripe.com/v1", github: "https://api.github.com",
  jira: "https://acme.atlassian.net/rest/api/3", slack: "https://slack.com/api",
  datadog: "https://api.datadoghq.com/api/v1",
};

export const SETUP_DOCS: Record<string, SetupDoc> = {
  stripe: {
    tagline: "Connect your Stripe account to sync charges, customers & subscriptions.",
    steps: ["Open the Stripe Dashboard → Developers → API keys.", "Create a restricted key with read access to Charges, Customers, Subscriptions.", "Paste the secret key below — it never leaves this connection."],
    fieldHelp: { secret_key: "Starts with sk_live_ (or sk_test_ for test mode)." },
    note: "Use a restricted read-only key — never your default secret key.",
    setupUrl: "https://dashboard.stripe.com/apikeys",
  },
  github: {
    tagline: "Sync repos, commits, issues & PRs from your org.",
    steps: ["GitHub → Settings → Developer settings → Personal access tokens (fine-grained).", "Grant repo, issues and pull-request read scopes.", "Paste the token below."],
    fieldHelp: { access_token: "Fine-grained PAT starting with github_pat_ or classic ghp_." },
    setupUrl: "https://github.com/settings/tokens",
  },
  jira: {
    tagline: "Sync issues, sprints and boards from your Jira site.",
    steps: ["Atlassian → Account settings → Security → API tokens → Create.", "Use the email of the account that owns the token.", "Paste both below."],
    fieldHelp: { email: "The Atlassian account email tied to the token.", api_token: "Created at id.atlassian.com/manage/api-tokens." },
    setupUrl: "https://id.atlassian.com/manage/api-tokens",
  },
};

/* ---------------------------------------------------- per-stream schemas ---- */
function f(name: string, type: string, fill_rate: number, opts: Partial<SchemaField> = {}): SchemaField {
  return { name, type, fill_rate, ...opts };
}

const STREAM_FIELDS: Record<string, SchemaField[]> = {
  charges: [
    f("amount", "number", 1.0), f("currency", "string", 1.0), f("status", "string", 1.0), f("paid", "boolean", 1.0),
    f("customer", "object", 0.97, { children: [f("id", "string", 0.97), f("email", "string", 0.91), f("name", "string", 0.74)] }),
    f("payment_method_details", "object", 0.96, { children: [f("type", "string", 0.96), f("card", "object", 0.93, { children: [f("brand", "string", 0.93), f("last4", "string", 0.93)] })] }),
    f("metadata", "object", 0.55, { seen_in_data: false, children: [f("order_id", "string", 0.40), f("promo_code", "string", 0.22)] }),
    f("description", "string", 0.61), f("refunded", "boolean", 1.0),
  ],
  issues: [
    f("key", "string", 1.0), f("summary", "string", 1.0), f("status", "string", 1.0), f("priority", "string", 0.96),
    f("assignee", "object", 0.71, { children: [f("displayName", "string", 0.71), f("emailAddress", "string", 0.34)] }),
    f("labels", "array", 0.58, { element: { type: "string", children: [] } }), f("resolution", "string", 0.43), f("story_points", "number", 0.29, { seen_in_data: false }),
  ],
  events: [
    f("event_name", "string", 1.0), f("user_id", "string", 0.97), f("session_id", "string", 0.88),
    f("properties", "object", 0.92, { children: [f("platform", "string", 0.92), f("app_version", "string", 0.86), f("country", "string", 0.71)] }),
    f("amount", "number", 0.31), f("insert_id", "string", 1.0),
  ],
  tickets: [
    f("subject", "string", 1.0), f("status", "string", 1.0), f("priority", "string", 0.82),
    f("requester", "object", 0.99, { children: [f("id", "string", 0.99), f("email", "string", 0.95)] }),
    f("tags", "array", 0.66, { element: { type: "string", children: [] } }), f("satisfaction_rating", "string", 0.18, { seen_in_data: false }),
  ],
  commits: [
    f("sha", "string", 1.0, { is_id: true }), f("message", "string", 1.0),
    f("author", "object", 0.98, { children: [f("name", "string", 0.98), f("email", "string", 0.93)] }),
    f("files_changed", "number", 0.81), f("additions", "number", 0.81), f("deletions", "number", 0.81),
  ],
  messages: [
    f("text", "string", 0.93), f("channel", "string", 1.0), f("user", "string", 0.99), f("ts", "string", 1.0, { is_cursor: true }),
    f("reactions", "array", 0.34, { element: { type: "object", children: [f("name", "string", 0.34), f("count", "number", 0.34)] } }),
  ],
};

const EDGE_CASES: Record<string, string[]> = {
  charges: ["amount is in the smallest currency unit (cents) — divide by 100 for USD.", "metadata.promo_code is documented but only ~22% populated.", "disputes are a separate stream, not nested."],
  issues: ["key is the stable external id; id changes on project move.", "story_points is documented in the schema but absent from sampled data.", "custom fields appear as customfield_NNNNN."],
  events: ["insert_id dedups re-sent events.", "properties is a free-form bag — projected as dot-paths.", "amount only on Purchase / charge events."],
};

/* ---------------------------------------------------------------- util ---- */
export function titleCase(s: string): string {
  return (s || "").replace(/(^|[\s_-])\w/g, (m) => m.toUpperCase()).replace(/[_-]/g, " ").trim();
}
export function isConnected(it: { has_credentials: boolean; status: ConnStatus }): boolean {
  return it.has_credentials || it.status === "connected";
}
export function catRank(c: string): number {
  const i = CAT_ORDER.indexOf(c || "");
  return i === -1 ? 99 : i;
}

/** Recursively stamp dot-path onto every field + descendant. */
function stamp(field: SchemaField, prefix: string): void {
  field.path = prefix ? prefix + "." + field.name : field.name;
  (field.children || []).forEach((c) => stamp(c, field.path!));
  if (field.element?.children) field.element.children.forEach((c) => stamp(c, field.path!));
}
function countPaths(fields: SchemaField[]): number {
  let n = 0;
  const walk = (arr: SchemaField[]) => arr.forEach((x) => {
    n++;
    if (x.children) walk(x.children);
    if (x.element?.children) walk(x.element.children);
  });
  walk(fields);
  return n;
}

/** Resolve the discovered schema for a stream (verbatim streamSchema()). */
export function streamSchema(stream: string, records: number): StreamSchema {
  const base = [f("id", "string", 1.0, { is_id: true }), f("created_at", "datetime", 0.99, { is_cursor: true })];
  const extra = STREAM_FIELDS[stream] || [f("name", "string", 0.94), f("status", "string", 0.88), f("updated_at", "datetime", 0.97)];
  const fields = base.concat(extra);
  fields.forEach((x) => stamp(x, ""));
  return {
    stream,
    display_name: titleCase(stream.replace(/_/g, " ")),
    fields,
    discovered_count: countPaths(fields) - 1,
    documented_unseen_count: 1,
    total_records: records,
    curated_field_count: countPaths(fields),
    edge_cases: EDGE_CASES[stream] || ["Cursor field advances on every sync; deletes are not captured (append-only).", "Nested objects are flattened with dot-paths when projected."],
  };
}

/* ---------------------------------------------------------- products ---- */
export const PRODUCTS: Product[] = [
  { id: "p1", name: "Checkout", area: "Commerce", color: "#1863dc" },
  { id: "p2", name: "Mobile App", area: "Growth", color: "#1d7a48" },
  { id: "p3", name: "Billing", area: "Revenue", color: "#7856ff" },
  { id: "p4", name: "Onboarding", area: "Activation", color: "#ff7a59" },
];
export const PRODUCT_COVERAGE: Record<string, Coverage> = {
  stripe: { p1: "enabled", p3: "enabled" }, jira: { p1: "enabled" }, sentry: { p1: "enabled", p2: "disabled" },
  amplitude: { p2: "enabled", p4: "enabled" }, mixpanel: { p1: "enabled", p2: "enabled" },
};

/* ---------------------------------------------------------- builders ---- */
function mockRuns(slug: string, n = 10): SyncRun[] {
  const out: SyncRun[] = [], now = Date.now();
  for (let i = 0; i < n; i++) {
    const dayAgo = i * 1.3 + Math.random() * 0.5, fail = Math.random() < 0.12;
    out.push({
      id: slug + "-r" + i,
      status: fail ? "failed" : "success",
      records_total: fail ? 0 : Math.round(200 + Math.random() * 1400),
      dry_run: i % 5 === 3,
      started_at: new Date(now - dayAgo * 86400000).toISOString(),
    });
  }
  return out;
}

/** Build the full detail workspace payload for one integration (buildDetail()). */
export function buildDetail(it: Integration): IntegrationDetail {
  const names = it.streamNames.length ? it.streamNames : ["records"];
  const streams: DetailStream[] = names.map((st, i) => {
    const recs = i === 0
      ? Math.round(it.raw_count * 0.5)
      : Math.round(it.raw_count * (0.4 / Math.max(1, names.length - 1)));
    return {
      stream: st,
      display_name: titleCase(st),
      total_records: recs,
      curated_field_count: STREAM_FIELDS[st] ? STREAM_FIELDS[st].length + 2 : 5,
      default_selected: i < 3,
      endpoint: "/" + st,
      selection: { enabled: i < 3, selected_fields: null },
    };
  });
  return {
    name: it.name, slug: it.slug, category: it.category, dlt_source: it.slug,
    api_base_url: API_BASE[it.slug] || "https://api." + it.slug + ".com/v1",
    auth_type: it.auth_type, auth_fields: AUTH_FIELDS[it.auth_type] || AUTH_FIELDS.api_key,
    docs_url: "https://docs." + it.slug + ".com",
    description: it.description + " This connection syncs the selected streams into integration_raw, where the brain dedups, embeds and routes them.",
    streams,
    connection: {
      has_credentials: it.has_credentials,
      status: it.status,
      last_sync_at: it.has_credentials ? new Date(Date.now() - Math.random() * 8 * 3600e3).toISOString() : null,
      last_test_at: it.has_credentials ? new Date(Date.now() - Math.random() * 30 * 3600e3).toISOString() : null,
      last_test_status: it.has_credentials ? "live" : null,
    },
    runs: it.has_credentials ? mockRuns(it.slug) : [],
    eventsToday: it.has_credentials ? Math.round(40 + Math.random() * 900) : 0,
    uptime: it.has_credentials ? 99.4 + Math.random() * 0.55 : null,
  };
}

/* ------------------------------------------------- getters (backend seam) ---- */
/** The catalog grid rows. Swap the body for fetch() to wire a backend. */
export async function getIntegrations(): Promise<Integration[]> {
  return APPS;
}
/** One integration by slug. Swap for fetch(`${API}/integrations/${slug}`). */
export async function getIntegration(slug: string): Promise<Integration | undefined> {
  return APPS.find((a) => a.slug === slug);
}
