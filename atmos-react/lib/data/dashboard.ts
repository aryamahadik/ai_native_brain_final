/* ============================================================================
   DASHBOARD DATA — the backend seam for the Dashboard (Overview) screen.
   Ported from the inline mock arrays in app/js/views/dashboard.js (THROUGHPUT,
   ACTIVITY) plus the small derived rollups the Overview board renders (source
   sync health, "where time goes"). Decision-ready initiatives are NOT mocked
   here — they come from the shared initiatives store via getInitiatives().

   To wire the real backend, replace ONLY the bodies of the async getters below
   with fetch() calls — the Dashboard page that consumes them never changes.
   ============================================================================ */

/** One throughput column: [processed total, baseline segment]. */
export type ThroughputCol = { processed: number; baseline: number };

/** Semantic dot colour for an activity row ("" = neutral). */
export type ActivityDot = "success" | "accent" | "warn" | "";

export interface ActivityItem {
  /** Dot tone; "" renders the neutral ink dot. */
  dot: ActivityDot;
  /** Event text. */
  t: string;
  /** Relative timestamp label (rendered as "<when> ago"). */
  when: string;
}

/** Source-connector sync health row. */
export interface SourceHealth {
  /** Source name — resolves to a real favicon via <BrandLogo>. */
  name: string;
  status: "healthy" | "syncing";
}

/** "Where time goes" phase-time breakdown row. */
export interface PhaseTime {
  phase: string;
  pct: number;
}

/* ---- mock data (ported from app/js/views/dashboard.js — replace with API) ---- */
const THROUGHPUT: ThroughputCol[] = [
  { processed: 42, baseline: 18 },
  { processed: 48, baseline: 20 },
  { processed: 40, baseline: 22 },
  { processed: 55, baseline: 19 },
  { processed: 62, baseline: 24 },
  { processed: 70, baseline: 22 },
  { processed: 83, baseline: 26 },
  { processed: 96, baseline: 28 },
];

const ACTIVITY: ActivityItem[] = [
  { dot: "success", t: "Q3 review passed all checks", when: "2m" },
  { dot: "accent", t: "Amberline source connected", when: "22m" },
  { dot: "warn", t: "3 covenants flagged for review", when: "1h" },
  { dot: "success", t: "“Expand Mixpanel” crossed 0.80 confidence", when: "2h" },
  { dot: "", t: "Vintage 2021 dataset archived", when: "4h" },
  { dot: "accent", t: "Edge cache shipped to staging", when: "5h" },
];

const SOURCE_HEALTH: SourceHealth[] = [
  { name: "Stripe", status: "healthy" },
  { name: "Sentry", status: "healthy" },
  { name: "Zendesk", status: "healthy" },
  { name: "Notion", status: "syncing" },
];

const PHASE_TIME: PhaseTime[] = [
  { phase: "Validate", pct: 38 },
  { phase: "Act", pct: 31 },
  { phase: "Identify", pct: 18 },
  { phase: "Decide", pct: 13 },
];

/* ---- getters (the backend seam — swap bodies for fetch) ---- */

/** Weekly throughput bars. Swap for: fetch(`${API}/dashboard/throughput`).then(r => r.json()) */
export async function getThroughput(): Promise<ThroughputCol[]> {
  return THROUGHPUT;
}

/** Recent activity feed. Swap for: fetch(`${API}/dashboard/activity`).then(r => r.json()) */
export async function getRecentActivity(): Promise<ActivityItem[]> {
  return ACTIVITY;
}

/** Source connector sync health. Swap for: fetch(`${API}/dashboard/sources`).then(r => r.json()) */
export async function getSourceHealth(): Promise<SourceHealth[]> {
  return SOURCE_HEALTH;
}

/** Time-allocation-by-phase breakdown. Swap for: fetch(`${API}/dashboard/time`).then(r => r.json()) */
export async function getPhaseTime(): Promise<PhaseTime[]> {
  return PHASE_TIME;
}
