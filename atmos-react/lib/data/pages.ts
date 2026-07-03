/* ============================================================================
   PAGES DATA — Notion-like docs (ported from app/js/views/pages.js).
   The doc tree (subnav) + each rendered document's block list.

   Backend seam: every getter below returns mock data today. To wire a real
   backend, replace ONLY the getter BODIES with fetch() calls — component code
   that consumes them never changes. Keep the return TYPES identical to your
   API shapes.

     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getPageTree(): Promise<PageTreeItem[]> {
       const r = await fetch(`${API}/pages/tree`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load page tree");
       return r.json();
     }
   ============================================================================ */

/* ---- block model (a Notion-style document is a list of typed blocks) ---- */
export type DocBlock =
  | { type: "p"; text: string }
  | { type: "h2"; text: string }
  | { type: "callout"; emoji: string; text: string; accent?: boolean }
  | { type: "check"; text: string; done: boolean }
  | { type: "quote"; text: string }
  | { type: "divider" }
  | { type: "toggle"; summary: string; body: string }
  | { type: "cols"; cols: { head: string; body: string }[] };

export interface PageDoc {
  id: string;
  title: string;
  icon: string;
  crumb: string;
  by: string; // member id
  when: string; // "edited <when> ago"
  blocks: DocBlock[];
}

export interface PageTreeItem {
  id: string;
  icon: string;
  label: string;
  depth: number;
}

/* ---- mock data (ported from app/js/views/pages.js — replace with API) ---- */
const TREE: PageTreeItem[] = [
  { id: "runbook", icon: "file", label: "Checkout incident runbook", depth: 0 },
  { id: "postmortem", icon: "file", label: "Q3 postmortem", depth: 1 },
  { id: "standards", icon: "file", label: "Engineering standards", depth: 0 },
  { id: "terms", icon: "file", label: "Standard contract terms v4", depth: 1 },
  { id: "onboarding", icon: "file", label: "Team onboarding", depth: 0 },
];

const DOCS: Record<string, PageDoc> = {
  runbook: {
    id: "runbook",
    title: "Checkout incident runbook",
    icon: "🚨",
    crumb: "Engineering / Runbooks",
    by: "ng",
    when: "2h",
    blocks: [
      { type: "p", text: "This runbook covers the first 30 minutes of a checkout reliability incident. It is linked to the live initiative, so signals captured here route automatically." },
      { type: "callout", emoji: "⚠️", text: "If failure rate exceeds 2% for 5 minutes, page the on-call and open an initiative in the Act phase." },
      { type: "h2", text: "First responders" },
      { type: "check", text: "Confirm the spike in the Throughput dashboard", done: true },
      { type: "check", text: "Check coupon validator p99 in Datadog", done: true },
      { type: "check", text: "Verify Stripe webhook retry rate", done: false },
      { type: "check", text: "Post status in #checkout-incident", done: false },
      { type: "h2", text: "Known causes" },
      {
        type: "cols",
        cols: [
          { head: "Most likely", body: "Coupon validator cold-starts under burst load. Edge-caching the rule set mitigates it." },
          { head: "Watch for", body: "Tax API jitter cascading into the payment step on mobile." },
        ],
      },
      { type: "quote", text: "A break never reaches Done with an open child — the schedule re-verifies first." },
      { type: "toggle", summary: "Escalation contacts", body: "On-call rotation in PagerDuty · #checkout-incident · eng-leads@acme.co. Sev-1 pages the VP after 20 minutes." },
      { type: "divider" },
      { type: "p", text: "See the linked Validate graph for grounded correlations between this incident and its root causes." },
    ],
  },
  terms: {
    id: "terms",
    title: "Standard contract terms v4",
    icon: "📄",
    crumb: "Legal / Templates",
    by: "al",
    when: "5d",
    blocks: [
      { type: "h2", text: "Liability" },
      { type: "p", text: "Provider liability shall not be capped below the fees paid in the preceding twelve (12) months. Any vendor MSA capping below this floor must be flagged." },
      { type: "callout", emoji: "🔎", text: "Atmos cross-references every vendor contract against this document during diligence." },
      { type: "h2", text: "Data processing" },
      { type: "p", text: "All sub-processors must be disclosed with a 30-day notice window for changes." },
      { type: "toggle", summary: "Revision history", body: "v4 added the 12-month liability floor (was 3 months in v3). Approved by Legal on 12 May." },
    ],
  },
};

/* ---- getters (the backend seam — swap bodies for fetch) ---- */
export async function getPageTree(): Promise<PageTreeItem[]> {
  return TREE;
}
export async function getPageDoc(id: string): Promise<PageDoc> {
  return DOCS[id] || DOCS.runbook;
}

/* synchronous helpers (safe: static maps) for render defaults */
export const DEFAULT_PAGE = "runbook";
export const pageTree = (): PageTreeItem[] => TREE;
export const pageDoc = (id: string): PageDoc => DOCS[id] || DOCS.runbook;
