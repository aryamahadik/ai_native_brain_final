/* ============================================================================
   LAUNCHES DATA — the backend seam for the Launches screen.
   ----------------------------------------------------------------------------
   Every post-ship outcome graph from every initiative's Measure phase, shown as
   green (improving) / red (regressing) line graphs. In the reference these are
   generated inline by measureGraphs(id) in app/js/data.js and attached to each
   initiative as `_measure`; here they live as typed mock data behind an async
   getter. To wire the real backend, replace ONLY the body of getLaunchMetrics()
   with a fetch() call — the Launches page that consumes it never changes.

   Example wiring:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getLaunchMetrics(): Promise<LaunchMetric[]> {
       const r = await fetch(`${API}/launch-metrics`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load launch metrics");
       return r.json();
     }
   ============================================================================ */

export type Impact = "High" | "Medium" | "Low";

/** A single post-ship outcome graph, joined to the initiative it shipped from. */
export interface LaunchMetric {
  /** Stable metric id (e.g. "i1a"). */
  id: string;
  /** Metric name, e.g. "Checkout failure rate". */
  label: string;
  /** Time series behind the sparkline (baseline → latest). */
  series: number[];
  /** Baseline reading label, e.g. "8.8%". */
  baseline: string;
  /** Current reading label, e.g. "3.1%". */
  current: string;
  /** Signed delta label, e.g. "−63%" / "+$1.42M". */
  delta: string;
  /** true = improving (green), false = regressing (red). */
  good: boolean;
  /** Ship marker, e.g. "W5". */
  shipped: string;
  /* ---- denormalised initiative context (the join in launches.js collect()) ---- */
  initId: string;
  initName: string;
  product: string;
  /** Owner member id — resolve via lib/data.ts memberName / getMember. */
  owner: string;
  impact: Impact;
}

/* ---- mock data (ported from app/js/data.js measureGraphs + initiatives) ---- */
/* initiative context, keyed by id — mirrors the state.initiatives rows the
   reference joins each Measure graph against. */
const INIT_CTX: Record<string, { name: string; product: string; owner: string; impact: Impact }> = {
  i1: { name: "Promo-code failures at checkout", product: "Checkout", owner: "al", impact: "High" },
  i2: { name: "Mobile sign-up drop after v2.3", product: "Onboarding", owner: "pk", impact: "High" },
  i3: { name: "Reduce Stripe involuntary churn", product: "Billing", owner: "jm", impact: "Medium" },
  i4: { name: "Datadog latency spike on cart API", product: "Cart API", owner: "al", impact: "Medium" },
  i5: { name: "Expand Mixpanel funnel coverage", product: "Analytics", owner: "dh", impact: "Low" },
  i6: { name: "SOC-2 audit log gaps", product: "Billing", owner: "sl", impact: "High" },
};

/* per-initiative Measure graphs — verbatim from measureGraphs(id). */
const GRAPHS: Record<string, Omit<LaunchMetric, "initId" | "initName" | "product" | "owner" | "impact">[]> = {
  i1: [
    { id: "i1a", label: "Checkout failure rate", series: [8.8, 8.6, 9.0, 7.1, 5.0, 3.9, 3.4, 3.1], baseline: "8.8%", current: "3.1%", delta: "−63%", good: true, shipped: "W5" },
    { id: "i1b", label: "Coupon p99 latency", series: [812, 790, 820, 540, 360, 330, 318, 312], baseline: "812ms", current: "312ms", delta: "−62%", good: true, shipped: "W5" },
    { id: "i1c", label: "Recovered revenue", series: [0, 40, 90, 320, 620, 950, 1240, 1420], baseline: "$0", current: "$1.42M", delta: "+$1.42M", good: true, shipped: "W5" },
  ],
  i2: [
    { id: "i2a", label: "iOS sign-up completion", series: [61, 60, 62, 64, 68, 71, 73, 74], baseline: "61%", current: "74%", delta: "+13pp", good: true, shipped: "W4" },
  ],
  i3: [
    { id: "i3a", label: "Retry recovery rate", series: [22, 23, 24, 28, 31, 33, 34, 36], baseline: "22%", current: "36%", delta: "+14pp", good: true, shipped: "W6" },
    { id: "i3b", label: "Involuntary churn", series: [4.2, 4.3, 4.1, 4.4, 4.3, 4.5, 4.4, 4.5], baseline: "4.2%", current: "4.5%", delta: "+0.3pp", good: false, shipped: "W6" },
  ],
  i4: [
    { id: "i4a", label: "Cart API p99", series: [240, 250, 262, 300, 410, 520, 610, 680], baseline: "240ms", current: "680ms", delta: "+183%", good: false, shipped: "W4" },
  ],
  i5: [
    { id: "i5a", label: "Funnel coverage", series: [54, 58, 63, 69, 74, 79, 83, 86], baseline: "54%", current: "86%", delta: "+32pp", good: true, shipped: "W2" },
  ],
  i6: [
    { id: "i6a", label: "Audit-log coverage", series: [72, 74, 78, 85, 91, 96, 98, 99], baseline: "72%", current: "99%", delta: "+27pp", good: true, shipped: "W3" },
  ],
};

/** All post-ship metrics, each flattened with its initiative context (the join
    launches.js does in collect()). Swap the body for fetch() to wire a backend. */
export async function getLaunchMetrics(): Promise<LaunchMetric[]> {
  const out: LaunchMetric[] = [];
  for (const initId of Object.keys(GRAPHS)) {
    const ctx = INIT_CTX[initId];
    if (!ctx) continue;
    for (const g of GRAPHS[initId]) {
      out.push({ ...g, initId, initName: ctx.name, product: ctx.product, owner: ctx.owner, impact: ctx.impact });
    }
  }
  return out;
}
