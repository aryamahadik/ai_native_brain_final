/* ============================================================================
   lib/data/help.ts — Help & docs content model
   Ported verbatim from app/js/views/help.js (CATS + DOCS). Typed interfaces +
   async getters so the page reads data the way it eventually will over the wire.

   TO GO LIVE: swap each getter body for a fetch(). The shapes below already match
   what a docs API would return, e.g.
       const res = await fetch(`/api/docs/${id}`); return res.json();
   The static objects stay as the local/offline fallback and the type source.
   ============================================================================ */

/* ── block model ─────────────────────────────────────────────────────────────
   Each block is a tuple whose first element is its kind. This mirrors the
   reference's `['h2', '…']` shape exactly so the renderer can switch on b[0]. */
export type Heading2Block = ["h2", string];
export type Heading3Block = ["h3", string];
export type ParagraphBlock = ["p", string];
export type QuoteBlock = ["quote", string];
export type ListBlock = ["list", string[]];
export type ColsBlock = ["cols", [string, string][]];
export type CalloutKind = "info" | "tip" | "warn" | "accent";
export type CalloutBlock = ["callout", CalloutKind, string];
export type StepsBlock = ["steps", [string, string][]];
/** param row: [name, type, required, description] */
export type ParamRow = [string, string, boolean, string];
export type ParamsBlock = ["params", ParamRow[]];
export type CodeBlock = ["code", string, string]; // ["code", lang, source]

export type DocBlock =
  | Heading2Block | Heading3Block | ParagraphBlock | QuoteBlock
  | ListBlock | ColsBlock | CalloutBlock | StepsBlock | ParamsBlock | CodeBlock;

export interface HelpCategory {
  id: string;
  icon: string;
  label: string;
  items: string[];
}

export interface HelpDoc {
  cat: string;
  title: string;
  updated: string;
  read: string;
  lede: string;
  blocks: DocBlock[];
}

/* ── categories (subnav tree order) ─────────────────────────────────────────── */
export const CATS: HelpCategory[] = [
  { id: "start", icon: "rocket", label: "Getting started", items: ["introduction", "quickstart"] },
  { id: "concepts", icon: "target", label: "Core concepts", items: ["workflow", "confidence", "hypotheses"] },
  { id: "sources", icon: "layers", label: "Sources & data", items: ["connecting", "sync"] },
  { id: "api", icon: "bolt", label: "API & webhooks", items: ["auth", "initiatives-api", "webhooks"] },
  { id: "billing", icon: "card", label: "Billing", items: ["usage"] },
];

/* ── documents ──────────────────────────────────────────────────────────────── */
export const DOCS: Record<string, HelpDoc> = {
  introduction: {
    cat: "Getting started", title: "Introduction", updated: "Jun 24", read: "4 min",
    lede: "Atmos turns the raw signal from your tools into grounded, decision-ready initiatives. This is the map of how the pieces fit together.",
    blocks: [
      ["p", "Atmos connects to the places your customers, your data, and your team already talk — support tickets, calls, scrapes, warehouses — and clusters that noise into candidate **problems**. Each problem becomes an initiative you can move through a single, opinionated workflow until it is ready to act on."],
      ["callout", "accent", "New here? The fastest path is the [[quickstart|Quickstart]] — connect one source and watch your first initiative form in under five minutes."],
      ["h2", "How it fits together"],
      ["p", "Three layers do the work. Sources bring signal in, the workflow grounds it, and the API lets you wire the result into the rest of your stack."],
      ["steps", [
        ["Connect a source", "Point Atmos at a tool or dataset. Signals start flowing within minutes — see [[connecting|Connecting a source]]."],
        ["Let it cluster", "Incoming signals are grouped into candidate initiatives. Open one to begin grounding it."],
        ["Run the workflow", "Move the initiative through Identify → Validate → Decide → Act. Confidence rises as evidence accumulates."],
        ["Act with confidence", "At a confidence of 0.70 the initiative turns decision-ready and routes into Act."],
      ]],
      ["h2", "Core concepts"],
      ["cols", [
        ["Initiative", "The unit of work in Atmos — a candidate problem moving through the IVDA workflow toward a decision."],
        ["Signal", "A single piece of evidence (a ticket, a call moment, a row) attached to one or more initiatives."],
        ["Confidence", "A grounding score from 0 to 1 across an initiative’s hypotheses. Decision-ready at ≥ 0.70."],
        ["Hypothesis", "A proposed explanation for the problem, anchored once evidence supports it."],
      ]],
      ["h2", "Where to go next"],
      ["list", [
        "Read [[workflow|The IVDA workflow]] to understand each phase.",
        "Learn what the [[confidence|confidence score]] actually measures.",
        "Wire Atmos into your stack with the [[auth|API]].",
      ]],
    ],
  },

  quickstart: {
    cat: "Getting started", title: "Quickstart", updated: "Jun 24", read: "5 min",
    lede: "Connect a source, watch an initiative form, and ground it to decision-ready — end to end, in about five minutes.",
    blocks: [
      ["callout", "info", "You’ll need a workspace and at least one connectable tool. No API key is required for this walkthrough."],
      ["h2", "Connect your first source"],
      ["steps", [
        ["Open Sources", "From the sidebar, go to Data → Sources and choose Add source."],
        ["Pick a connector", "Select a tool (e.g. Zendesk) or paste a URL pattern for a web scrape."],
        ["Authorize & schedule", "Grant access and set a sync schedule. The first sync starts immediately."],
      ]],
      ["h2", "Watch an initiative form"],
      ["p", "As signals land, Atmos clusters them. Within a minute or two you’ll see candidate initiatives appear under **Initiatives** with a starting confidence score."],
      ["callout", "tip", "Sort by confidence to find the initiatives closest to decision-ready first."],
      ["h2", "Ground it to decision-ready"],
      ["steps", [
        ["Identify", "Confirm the cluster is a real problem and not noise."],
        ["Validate", "Anchor the hypothesis you believe explains it; supporting and counter-evidence tables fill in."],
        ["Decide", "Review the generated solution candidates and pick one."],
        ["Act", "Atmos opens the work in the Act cockpit once confidence clears 0.70."],
      ]],
      ["p", "That’s the full loop. Everything after this is depth — read [[workflow|the workflow]] next."],
    ],
  },

  workflow: {
    cat: "Core concepts", title: "The IVDA workflow", updated: "Jun 20", read: "6 min",
    lede: "Every initiative moves through four phases — Identify, Validate, Decide, Act. The workflow is opinionated on purpose: it forces grounding before action.",
    blocks: [
      ["h2", "Identify"],
      ["p", "Atmos clusters incoming signals into a candidate problem. In Identify you confirm the cluster is real — checking severity, frequency, trend, and the first-to-last span of the signal."],
      ["h2", "Validate"],
      ["p", "You propose hypotheses and anchor the one you believe explains the problem. Each hypothesis accumulates **supporting** and **counter** evidence, drawn as correlation tables. Correlations are many-to-many — one correlation can back several hypotheses and is tagged `SHARED ×N` where it repeats."],
      ["callout", "info", "Only an anchored hypothesis drives the solution candidates generated in Decide."],
      ["h2", "Decide"],
      ["p", "Atmos generates solution candidates from the anchored hypothesis. Each candidate carries attached signals, an impact estimate, and the tasks it would create in Act."],
      ["h2", "Act"],
      ["p", "The chosen solution opens in the Act cockpit — a ticket panel beside a Gantt with a full color-state machine. A break never reaches Done with an open child; the schedule re-verifies first."],
      ["quote", "Grounding before action. The workflow refuses to let an ungrounded initiative reach Act."],
    ],
  },

  confidence: {
    cat: "Core concepts", title: "Confidence scoring", updated: "Jun 18", read: "4 min",
    lede: "Confidence is a single number from 0 to 1 that tells you how grounded an initiative is. It turns decision-ready at 0.70.",
    blocks: [
      ["p", "The score is a weighted roll-up across an initiative’s hypotheses and their evidence. It is deliberately conservative — it rises only when independent signals agree."],
      ["h2", "What goes into it"],
      ["p", "Five factors are scored out of 10 and combined:"],
      ["params", [
        ["signal_volume", "factor", false, "How much evidence is attached. More independent signals raise the floor."],
        ["cross_tool", "factor", false, "Whether the same finding shows up across different sources."],
        ["temporal", "factor", false, "Whether evidence aligns in time with the problem."],
        ["entity", "factor", false, "How well signals ground to real entities (accounts, regions, builds)."],
        ["counter", "factor", false, "Counter-evidence pulls the score down — by design."],
      ]],
      ["callout", "accent", "At a confidence of **0.70** the initiative turns orange and is marked decision-ready. Below that, Act stays locked."],
      ["h2", "Reading the gauge"],
      ["p", "The half-gauge in an initiative’s rail shows the base score plus any boost from a strongly anchored hypothesis. A grey arc is exploratory; an orange arc is decision-ready."],
    ],
  },

  hypotheses: {
    cat: "Core concepts", title: "Hypotheses & evidence", updated: "Jun 18", read: "5 min",
    lede: "A hypothesis is a proposed explanation for a problem. Evidence either supports it or argues against it — and the same correlation can do both across different hypotheses.",
    blocks: [
      ["h2", "Anchoring"],
      ["p", "In Validate you anchor the hypothesis you believe explains the problem. Anchoring is a commitment: it drives the solution candidates in Decide and weights the confidence roll-up."],
      ["h2", "Supporting vs counter evidence"],
      ["p", "Each hypothesis page shows two correlation tables — supporting and counter. A correlation can appear under several hypotheses; where it does, it’s tagged `SHARED ×N` so you never double-count it."],
      ["callout", "tip", "A strong hypothesis isn’t the one with the most supporting evidence — it’s the one whose counter-evidence is weakest."],
      ["h2", "Worth verdicts"],
      ["p", "Attached signals carry a worth verdict — worth-it, maybe, neutral, or not-worth-it — and a relation: aligns, contradicts, or related. The verdict colors the signal card so you can scan a page and see where the weight sits."],
    ],
  },

  connecting: {
    cat: "Sources & data", title: "Connecting a source", updated: "Jun 15", read: "4 min",
    lede: "Sources are how signal enters Atmos. Connect a tool, a warehouse, or a web scrape, set a schedule, and let it sync.",
    blocks: [
      ["h2", "Connector types"],
      ["list", [
        "**Tools** — support desks, call platforms, product analytics (OAuth).",
        "**Warehouses** — Postgres, BigQuery, Snowflake (read-only credentials).",
        "**Web scrapes** — a URL pattern plus a crawl schedule.",
      ]],
      ["h2", "Add a web scrape"],
      ["steps", [
        ["Define the pattern", "Give a URL pattern, e.g. a docs site or a review page."],
        ["Set a schedule", "Hourly, daily, or weekly. The first run starts on save."],
        ["Map fields", "Tell Atmos which parts of the page become signal fields."],
      ]],
      ["callout", "info", "Once connected, the source runs the sync lifecycle on every schedule tick — see [[sync|the sync lifecycle]]."],
    ],
  },

  sync: {
    cat: "Sources & data", title: "The sync lifecycle", updated: "Jun 15", read: "3 min",
    lede: "Every sync moves through five deterministic stages. You can watch any source progress through them in real time.",
    blocks: [
      ["p", "The lifecycle is the same for every connector, so a stuck sync is always diagnosable by which stage it’s in."],
      ["steps", [
        ["Queued", "The sync is scheduled and waiting for a worker."],
        ["Extracting", "Raw records are pulled from the source."],
        ["Transforming", "Records are normalized into Atmos signal fields."],
        ["Loading", "Signals are written and attached to candidate initiatives."],
        ["Synced", "The run is complete; the next run is scheduled."],
      ]],
      ["callout", "warn", "A sync stuck in **Extracting** usually means an auth token expired. Re-authorize the source to clear it."],
    ],
  },

  auth: {
    cat: "API & webhooks", title: "Authentication", updated: "Jun 22", read: "3 min",
    lede: "The Atmos API uses bearer tokens. Create a key in Settings, pass it as an Authorization header, and you’re in.",
    blocks: [
      ["h2", "Create a key"],
      ["p", "Go to **Settings → API keys** and create a key. Live keys are prefixed `atmos_live_`; test keys are prefixed `atmos_test_`. Treat them like passwords — they’re shown once."],
      ["h2", "Make a request"],
      ["p", "Pass the key as a bearer token on every request. All endpoints are under `https://api.atmos.io/v1`."],
      ["code", "bash", 'curl https://api.atmos.io/v1/initiatives \\\n  -H "Authorization: Bearer atmos_live_xxx" \\\n  -H "Content-Type: application/json"'],
      ["callout", "warn", "Never embed a live key in client-side code. Use a server-side proxy or a test key for anything that ships to a browser."],
      ["h2", "A successful response"],
      ["code", "json", '{\n  "object": "list",\n  "data": [\n    { "id": "init_8fK2", "title": "Promo-code failures", "confidence": 0.74 }\n  ],\n  "has_more": false\n}'],
    ],
  },

  "initiatives-api": {
    cat: "API & webhooks", title: "Initiatives API", updated: "Jun 22", read: "5 min",
    lede: "Read, filter, and create initiatives programmatically. Every field you see in the app is available over the API.",
    blocks: [
      ["h2", "List initiatives"],
      ["code", "http", "GET /v1/initiatives"],
      ["p", "Returns a paginated list. Filter with the query parameters below."],
      ["params", [
        ["phase", "string", false, "One of identify, validate, decide, act. Filters by current phase."],
        ["min_confidence", "number", false, "Only return initiatives at or above this confidence (0–1)."],
        ["limit", "integer", false, "Page size, 1–100. Defaults to 25."],
        ["starting_after", "string", false, "Cursor — the id of the last object on the previous page."],
      ]],
      ["h2", "Create an initiative"],
      ["code", "http", "POST /v1/initiatives"],
      ["params", [
        ["title", "string", true, "Human-readable name for the initiative."],
        ["source_id", "string", true, "The source whose signals seed this initiative."],
        ["hypothesis", "string", false, "An optional starting hypothesis to anchor."],
      ]],
      ["code", "bash", 'curl https://api.atmos.io/v1/initiatives \\\n  -H "Authorization: Bearer atmos_live_xxx" \\\n  -d title="Checkout latency spike" \\\n  -d source_id="src_92a"'],
      ["callout", "info", "Creating an initiative over the API starts it in **Identify** — the same as one Atmos clusters on its own."],
    ],
  },

  webhooks: {
    cat: "API & webhooks", title: "Webhooks", updated: "Jun 22", read: "4 min",
    lede: "Subscribe to events and Atmos will POST them to your endpoint as they happen — no polling required.",
    blocks: [
      ["h2", "Events"],
      ["params", [
        ["initiative.created", "event", false, "A new initiative was clustered or created via the API."],
        ["initiative.decision_ready", "event", false, "An initiative crossed confidence 0.70."],
        ["source.sync_failed", "event", false, "A source sync errored mid-lifecycle."],
      ]],
      ["h2", "The payload"],
      ["code", "json", '{\n  "id": "evt_3kQ",\n  "type": "initiative.decision_ready",\n  "data": {\n    "id": "init_8fK2",\n    "confidence": 0.71\n  }\n}'],
      ["h2", "Verify the signature"],
      ["p", "Every delivery is signed with your endpoint’s secret in the `Atmos-Signature` header. Compute an HMAC-SHA256 of the raw body and compare — reject anything that doesn’t match."],
      ["callout", "warn", "Always verify the signature before trusting a webhook. An unverified endpoint is a spoofing risk."],
    ],
  },

  usage: {
    cat: "Billing", title: "Seats & usage", updated: "Jun 10", read: "3 min",
    lede: "Plans are priced on two things: how many people use Atmos, and how much signal flows through it.",
    blocks: [
      ["h2", "What counts"],
      ["list", [
        "**Seats** — each member with workspace access.",
        "**Signal volume** — total signals ingested across all sources per cycle.",
      ]],
      ["p", "Both meters live in **Billing → Usage this cycle**. Bars stay neutral until you cross 80% of an allowance, then turn amber."],
      ["callout", "tip", "Pause low-value sources before a renewal to keep signal volume under your plan’s ceiling."],
      ["p", "Need a custom volume or SSO? [[#|Contact sales]] from the Billing page."],
    ],
  },
};

/* flat traversal order for prev/next paging — same reduce as the reference. */
export const ORDER: string[] = CATS.reduce<string[]>((a, c) => a.concat(c.items), []);

/* ── getters (fetch()-swap ready) ────────────────────────────────────────────── */

/** All categories in nav order. Swap for `await fetch('/api/docs/categories')`. */
export async function getCategories(): Promise<HelpCategory[]> {
  // return (await fetch("/api/docs/categories")).json();
  return CATS;
}

/** All docs keyed by id. Swap for `await fetch('/api/docs')`. */
export async function getDocs(): Promise<Record<string, HelpDoc>> {
  // return (await fetch("/api/docs")).json();
  return DOCS;
}

/** One doc by id; falls back to Introduction, matching the reference `doc()`.
    Swap for `await fetch(`/api/docs/${id}`)`. */
export async function getDoc(id: string): Promise<HelpDoc> {
  // return (await fetch(`/api/docs/${id}`)).json();
  return DOCS[id] || DOCS.introduction;
}

/** The flat prev/next traversal order. */
export async function getOrder(): Promise<string[]> {
  // return (await fetch("/api/docs/order")).json();
  return ORDER;
}
