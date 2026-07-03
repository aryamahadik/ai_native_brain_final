/* ============================================================================
   DATA (Knowledge surface) — the backend seam for the Data screen + graphs.
   Ported from app/js/views/data.js (Nodes + Scrapes) and app/js/views/graph.js
   (the standalone Validation-graph explorer). Every getter returns mock data
   today; to wire the real backend, replace ONLY the async getter bodies with a
   fetch() call — the page/Graph/Subnav components that consume them never change.

   Example:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getKnowledgeNodes(): Promise<KnowledgeNode[]> {
       const r = await fetch(`${API}/knowledge/nodes`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load nodes");
       return r.json();
     }
   ============================================================================ */

/* ------------------------------------------------------------- vocab ------- */
export type NodeType = "entity" | "signal" | "document" | "metric";
export type NodeStatus = "validated" | "review" | "stale" | "draft";

/** Type → dot colour (mirrors data.js TYPECOL). */
export const TYPE_COL: Record<NodeType, string> = {
  entity: "var(--accent)", signal: "var(--info)", document: "var(--success)", metric: "var(--warn)",
};
/** [key, label, colour] triples, in reference order. */
export const TYPES: [NodeType, string, string][] = [
  ["entity", "Entity", "var(--accent)"], ["signal", "Signal", "var(--info)"],
  ["document", "Document", "var(--success)"], ["metric", "Metric", "var(--warn)"],
];
export const STATUS: [NodeStatus, string, string][] = [
  ["validated", "Validated", "var(--success)"], ["review", "Needs review", "var(--warn)"],
  ["stale", "Stale", "var(--danger)"], ["draft", "Draft", "var(--text-2)"],
];
export const STATUS_MAP: Record<NodeStatus, [NodeStatus, string, string]> = {
  validated: STATUS[0], review: STATUS[1], stale: STATUS[2], draft: STATUS[3],
};
export const SRC = ["Stripe", "Sentry", "Zendesk", "Notion", "Datadog", "Mixpanel", "GitHub", "Linear"];
export const STEWARDS = ["Alberto Ruiz", "Mara Lin", "Priya Rao", "Devon Park"];
export const DOMAINS = ["Revenue", "Reliability", "Compliance", "Product"];
export const TAGS = ["checkout", "billing", "payments", "security", "infra", "compliance", "growth", "data"];
export const LANG = ["English", "Spanish", "German"];

/** A validated knowledge-graph node (the Nodes table row). */
export interface KnowledgeNode {
  id: string;
  label: string;
  type: NodeType;
  source: string;
  /** Grounding confidence, 0–1. */
  conf: number;
  /** Edge count into the rest of the graph. */
  conns: number;
  /** Age of last update, in hours. */
  uh: number;
  /** Human "updated N ago" label. */
  updated: string;
  status: NodeStatus;
  steward: string;
  domain: string;
  lang: string;
  tags: string[];
  pii: boolean;
  docs: number;
  verified: boolean;
}

/* ---- mock nodes (ported verbatim from data.js NODES generator) ---- */
const LABELS = [
  "Coupon validator", "Tax API", "Checkout session", "Apple Pay sheet", "Cart token",
  "Dunning policy", "Promo rule set", "Burst load window", "p99 latency", "Refund webhook",
  "SOC-2 CC7 control", "Audit log writer", "Session resume", "Edge cache", "Retry scheduler",
  "Sub-processor list", "Funnel step 3", "Card decline code", "Vendor MSA", "Standard terms v4",
];
const NODES: KnowledgeNode[] = LABELS.map((l, i) => {
  const uh = 1 + ((i * 37) % 600);
  const tags = [TAGS[i % TAGS.length], TAGS[(i * 5 + 2) % TAGS.length]].filter((v, ix, a) => a.indexOf(v) === ix);
  return {
    id: "KG-" + (2200 + i), label: l, type: TYPES[i % 4][0],
    source: SRC[i % SRC.length], conf: +(0.4 + (i % 6) * 0.1).toFixed(2),
    conns: 3 + ((i * 7) % 22), uh, updated: uh < 24 ? uh + "h" : Math.round(uh / 24) + "d",
    status: STATUS[i % STATUS.length][0], steward: STEWARDS[i % STEWARDS.length],
    domain: DOMAINS[(i * 3) % DOMAINS.length], lang: LANG[(i * 2) % LANG.length],
    tags, pii: i % 4 === 0, docs: i % 3, verified: i % 5 !== 0,
  };
});

/* ---- derived buckets used by the Confidence / Connectivity / Freshness facets ---- */
export const bConf = (n: KnowledgeNode) => (n.conf >= 0.7 ? "high" : n.conf < 0.5 ? "low" : "med");
export const bConns = (n: KnowledgeNode) => (n.conns >= 15 ? "hub" : n.conns >= 5 ? "conn" : "sparse");
export const bFresh = (n: KnowledgeNode) => (n.uh < 24 ? "today" : n.uh < 168 ? "week" : "old");

/* ============================================================================
   SCRAPES — external internet web-scraping jobs (NOT connector syncs).
   ============================================================================ */
export type ScrapeStatus = "ok" | "running" | "error";
/** Scrape status → [tone-token-suffix, label] (mirrors data.js SCST). */
export const SCST: Record<ScrapeStatus, [string, string]> = {
  ok: ["success", "Complete"], running: ["accent", "Crawling"], error: ["danger", "Blocked"],
};
export const STAGES = ["Queued", "Crawling", "Parsing", "Extracting", "Stored"];

export interface Extract { cols: string[]; rows: string[][]; }
/** Extracted-data samples keyed by scrape scope (the "data in a table" half). */
export const EXTRACTS: Record<string, Extract> = {
  pricing: { cols: ["Plan", "Price", "Billing", "Δ vs last"], rows: [["Starter", "$0", "—", "—"], ["Team", "$24/seat", "monthly", "+$4"], ["Business", "$59/seat", "monthly", "—"], ["Enterprise", "Custom", "—", "—"]] },
  reviews: { cols: ["Rating", "Title", "Author", "Date"], rows: [["★★★★★", "“Saved our launch”", "pm_dana", "Jun 18"], ["★★☆☆☆", "“Slow on big boards”", "ops_lee", "Jun 16"], ["★★★★☆", "“Great Gantt”", "founder_kit", "Jun 14"], ["★☆☆☆☆", "“Billing confusion”", "admin_rae", "Jun 12"]] },
  changelog: { cols: ["Version", "Title", "Type", "Date"], rows: [["v4.2", "AI task estimates", "Feature", "Jun 20"], ["v4.1", "SSO for Teams", "Security", "Jun 11"], ["v4.0", "New Gantt engine", "Major", "May 30"]] },
  mentions: { cols: ["Thread", "Sentiment", "Points", "When"], rows: [["“Best PM tool in 2026?”", "Mixed", "142", "2h"], ["“Switching off Rival”", "Positive", "88", "5h"], ["“Pricing got worse”", "Negative", "61", "9h"]] },
  jobs: { cols: ["Role", "Team", "Location", "Posted"], rows: [["Staff ML Engineer", "AI", "Remote", "Jun 22"], ["PMM, Competitive", "Marketing", "NYC", "Jun 19"], ["Head of Pricing", "Finance", "SF", "Jun 15"]] },
  company: { cols: ["Field", "Value"], rows: [["Total raised", "$140M"], ["Last round", "Series C · Apr 2026"], ["Headcount", "~480"], ["Investors", "Accel, ICONIQ"]] },
};

export interface Scrape {
  id: string; target: string; url: string; scope: string;
  /** EXTRACTS key. */
  ex: string;
  by: string; when: string; dur: string; pages: number; rows: number;
  status: ScrapeStatus; stage: number;
}
const SCRAPES: Scrape[] = [
  { id: "SCR-318", target: "competitor-pricing.com", url: "https://competitor-pricing.com/plans", scope: "Pricing & plans", ex: "pricing", by: "Schedule · daily", when: "6h", dur: "41s", pages: 12, rows: 86, status: "ok", stage: 5 },
  { id: "SCR-317", target: "g2.com", url: "https://g2.com/products/northwind-rival/reviews", scope: "Customer reviews", ex: "reviews", by: "Schedule · weekly", when: "1d", dur: "2m 18s", pages: 34, rows: 612, status: "ok", stage: 5 },
  { id: "SCR-316", target: "news.ycombinator.com", url: "https://news.ycombinator.com  (q=acme OR rival)", scope: "Brand & category mentions", ex: "mentions", by: "Schedule · hourly", when: "now", dur: "—", pages: 6, rows: 0, status: "running", stage: 1 },
  { id: "SCR-315", target: "rival-app.com", url: "https://rival-app.com/changelog", scope: "Product changelog", ex: "changelog", by: "Schedule · daily", when: "4h", dur: "12s", pages: 9, rows: 47, status: "ok", stage: 5 },
  { id: "SCR-314", target: "apps.apple.com", url: "https://apps.apple.com/us/app/rival/reviews", scope: "App Store reviews", ex: "reviews", by: "Schedule · daily", when: "3h", dur: "—", pages: 25, rows: 0, status: "error", stage: 1 },
  { id: "SCR-313", target: "reddit.com", url: "https://reddit.com/r/projectmanagement", scope: "Category discussion", ex: "mentions", by: "Alberto Ruiz", when: "5h", dur: "1m 04s", pages: 18, rows: 134, status: "ok", stage: 5 },
  { id: "SCR-312", target: "crunchbase.com", url: "https://crunchbase.com/organization/northwind-rival", scope: "Company & funding", ex: "company", by: "Schedule · weekly", when: "2d", dur: "9s", pages: 4, rows: 22, status: "ok", stage: 5 },
  { id: "SCR-311", target: "linkedin.com", url: "https://linkedin.com/jobs  (Northwind Rival)", scope: "Hiring signals", ex: "jobs", by: "Schedule · daily", when: "7h", dur: "1m 40s", pages: 30, rows: 210, status: "ok", stage: 5 },
  { id: "SCR-310", target: "trustpilot.com", url: "https://trustpilot.com/review/rival.com", scope: "Trust reviews", ex: "reviews", by: "Mara Lin", when: "1d", dur: "38s", pages: 11, rows: 156, status: "ok", stage: 5 },
];

/** Distinct scrape targets, first-seen order (drives the Targets subnav filter). */
export function scrapeTargets(): string[] {
  const seen = new Set<string>(); const out: string[] = [];
  SCRAPES.forEach((r) => { if (!seen.has(r.target)) { seen.add(r.target); out.push(r.target); } });
  return out;
}

/* ============================================================================
   VALIDATION GRAPH (standalone KG explorer, ported from graph.js).
   A single core "problem" node ringed by entities / live signals / KG nodes.
   ============================================================================ */
export type GraphKind = "core" | "entity" | "signal" | "kg";
export const GRAPH_COL: Record<GraphKind, string> = {
  core: "var(--ink-panel)", entity: "var(--accent)", signal: "var(--info)", kg: "var(--success)",
};
export interface GraphNode { id: string; label: string; kind: GraphKind; r?: number; }
/** Edges are [source-id, target-id] pairs. */
export type GraphEdge = [string, string];

const GRAPH_NODES: GraphNode[] = [
  { id: "core", label: "Checkout failures", kind: "core", r: 30 },
  { id: "n1", label: "Coupon validator", kind: "entity" }, { id: "n2", label: "Tax API", kind: "entity" },
  { id: "n3", label: "Edge cache", kind: "entity" }, { id: "n4", label: "Retry scheduler", kind: "entity" },
  { id: "s1", label: "Apple Pay drop", kind: "signal" }, { id: "s2", label: "Burst load", kind: "signal" },
  { id: "s3", label: "p99 latency", kind: "signal" }, { id: "s4", label: "Decline code", kind: "signal" },
  { id: "k1", label: "Session resume", kind: "kg" }, { id: "k2", label: "Cart token", kind: "kg" },
  { id: "k3", label: "Standard terms", kind: "kg" }, { id: "k4", label: "Funnel step 3", kind: "kg" },
];
const GRAPH_EDGES: GraphEdge[] = [
  ["core", "n1"], ["core", "n2"], ["core", "s1"], ["core", "s2"], ["core", "s3"],
  ["n1", "n3"], ["n1", "s2"], ["n2", "s3"], ["n2", "k1"], ["s1", "k2"],
  ["s2", "core"], ["n4", "n2"], ["s4", "n4"], ["k4", "s1"], ["k3", "n2"], ["n3", "s3"],
];

/* ============================================================================
   GETTERS (the backend seam — swap the bodies for fetch)
   ============================================================================ */

/** All validated knowledge-graph nodes. Swap for: fetch(`${API}/knowledge/nodes`). */
export async function getKnowledgeNodes(): Promise<KnowledgeNode[]> { return NODES; }
/** All external web-scraping jobs. Swap for: fetch(`${API}/scrapes`). */
export async function getScrapes(): Promise<Scrape[]> { return SCRAPES; }
/** Validation-graph nodes + edges. Swap for: fetch(`${API}/knowledge/graph`). */
export async function getValidationGraph(): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  return { nodes: GRAPH_NODES, edges: GRAPH_EDGES };
}
