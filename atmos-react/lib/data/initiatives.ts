/* ============================================================================
   INITIATIVES DATA — the backend seam for the Initiatives screen (list + the
   rich 5-phase detail workspace).
   ----------------------------------------------------------------------------
   Ported from app/js/data.js: the INITIATIVES rows plus the per-initiative
   detail generators (clusters, hypotheses, correlations, solutions, metrics,
   measure graphs, files). In the reference these are attached lazily onto each
   initiative object (it._clusters, it._hyp, it._sol, it._metrics, …); here they
   live as typed mock data behind async getters.

   To wire a real backend, replace ONLY the bodies of the async getters below
   with fetch() calls — the components that consume them never change. Keep the
   return TYPES identical to the API shapes.

   Example wiring:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getInitiativeDetail(id: string): Promise<InitiativeDetail | undefined> {
       const r = await fetch(`${API}/initiatives/${id}`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load initiative");
       return r.json();
     }

   NOTE: the shared @/lib/data getInitiatives/getInitiative return a slimmer
   Initiative shape; the reference list needs the richer row (type, category,
   signals, conf, updated, stale, impact), so the flat list rows live here as
   IniRow and are exposed via getInitiativeRows(). Detail is InitiativeDetail.
   ============================================================================ */

import { STAGES, type Stage } from "@/lib/data";

/* ---------------------------------------------------------------- types ---- */
export type IniType = "Problem" | "Opportunity";
export type Impact = "High" | "Medium" | "Low";

/** A flat list row for the .ini-tbl table + kanban. */
export interface IniRow {
  id: string;
  name: string;
  type: IniType;
  category: string;
  impact: Impact;
  product: string;
  stage: Stage;
  stageIdx: number;
  signals: number;
  conf: number;
  owner: string;
  assignee: string | null;
  updated: string;
  stale: boolean;
  archived: boolean;
  problem: string;
}

export interface Cluster {
  title: string;
  kind: "solution" | "statement";
  related: boolean;
  count: number;
  bars: number[];
  signals: string;
  severity: Impact;
  freq: string;
  trend: string;
  first: string;
  last: string;
}

export interface Hypothesis {
  t: string;
  conf: number;
  anchored: boolean;
  evidence: number;
  status: string;
  band: "high" | "mid" | "low";
  counter: number;
  signals: number;
  origin: string;
  rationale: string;
  chain: string[];
  factors: [string, number][];
}

export type AttachedType = "meeting" | "transcript" | "message" | "statement" | "file";
export interface Attached {
  type: AttachedType;
  label: string;
  mid?: string;
  by?: string;
  when: string;
}
export interface Correlation {
  a: string;
  b: string;
  r: number;
  src: string;
  records: number;
  when: string;
  phase: "pre" | "post";
  why: string;
  mech: string;
  mechHyp: string | null;
  attached: Attached[];
  rejected?: boolean;
}
/** many-to-many link: hypothesis index → supporting / against correlation indices. */
export type ValLink = Record<number, { for: number[]; against: number[] }>;

export interface SolutionImpact {
  metric: string;
  northstar: boolean;
  current: string;
  target: string;
  lift: string;
  dollars: string;
  conf: number;
  window: string;
  drill: DrillCtx;
}
export interface PlanTask {
  name: string;
  role: string;
  who: string;
  devDays: number;
  flow: "tech" | "design" | "nontech";
  means: string;
  subs: string[];
}
/** A signal attached to a solution candidate — worth verdict + relation + a "how" line
    and member sub-signals. Ported from the reference `incoming()` model (worth/relation/
    source/label/why) with sub-signals added. `worth`: green=worth-it, yellow=maybe,
    grey=neutral, red=not-worth-it. `relation`: aligns / contradicts / neither(=related). */
export interface AttachedSignal {
  id: string;
  source: "chat" | "transcript" | "meeting" | "file" | "page";
  label: string;
  worth: "green" | "yellow" | "grey" | "red";
  relation: "aligns" | "contradicts" | "neither";
  how: string;
  /** member sub-signals — the individual records that compose this attached signal. */
  subs: { by: string; label: string; when: string }[];
}
export interface Solution {
  t: string;
  current: boolean;
  effort: "S" | "M" | "L";
  signals: number;
  verdict: string;
  hyp: number | null;
  origin: string;
  detail: string;
  srcLabel?: string;
  aligns?: string;
  how?: string;
  outcome?: string;
  impact?: SolutionImpact;
  secondary?: { label: string; from: string; to: string }[];
  risks?: string[];
  team?: { role: string; count: number; who: string[] }[];
  plan?: PlanTask[];
  /** signals routed onto this solution — rendered as .signal-card cells on the solution page. */
  attachedSignals?: AttachedSignal[];
}

export interface DrillCtx { label: string; count: number; type: string }

export interface Metrics {
  northstar: { label: string; value: string; target: string; delta: string; bad: boolean; spark: number[]; drill: DrillCtx };
  internal: { label: string; value: string; delta: string; bad: boolean; spark: number[]; drill: DrillCtx }[];
  external: {
    label: string; value: number; delta: string; sources: string[];
    scraped: { site: string; handle: string; text: string; when: string; url: string }[];
    drill: DrillCtx;
  };
}

export interface MeasureGraph {
  id: string;
  label: string;
  series: number[];
  baseline: string;
  current: string;
  delta: string;
  good: boolean;
  shipped: string;
}

export interface IniFile { name: string; kind: string; size: string; by: string }

/** The full detail model for one initiative (row + all phase data). */
export interface InitiativeDetail extends IniRow {
  clusters: Cluster[];
  hypotheses: Hypothesis[];
  correlations: Correlation[];
  valLink: ValLink;
  solutions: Solution[];
  metrics: Metrics;
  measure: MeasureGraph[];
  files: IniFile[];
}

/* -------------------------------------------- detail generators (data.js) -- */
function clusters(): Cluster[] {
  return [
    { title: "Coupon validation timeouts", kind: "solution", related: true, count: 184, bars: [6, 9, 7, 12, 16, 14, 19], signals: "Sentry · Stripe · Support", severity: "High", freq: "~26 / day", trend: "+34%", first: "14d ago", last: "12m ago" },
    { title: "Apple Pay sheet dismissed", kind: "solution", related: true, count: 96, bars: [4, 5, 8, 6, 9, 11, 8], signals: "Mobile RUM · Session replay", severity: "Medium", freq: "~13 / day", trend: "+12%", first: "9d ago", last: "40m ago" },
    { title: "Tax line recompute jitter", kind: "solution", related: false, count: 41, bars: [3, 2, 4, 3, 5, 4, 6], signals: "Datadog APM", severity: "Low", freq: "~6 / day", trend: "+4%", first: "21d ago", last: "2h ago" },
    { title: "Users say checkout “feels slow” on mobile", kind: "statement", related: true, count: 73, bars: [5, 6, 5, 8, 7, 9, 8], signals: "Support · App reviews · NPS", severity: "Medium", freq: "~10 / day", trend: "+9%", first: "18d ago", last: "1h ago" },
    { title: "Promo banner blamed for confusion", kind: "statement", related: false, count: 28, bars: [2, 3, 2, 4, 3, 3, 5], signals: "Support · Twitter", severity: "Low", freq: "~4 / day", trend: "+2%", first: "11d ago", last: "5h ago" },
  ];
}

function hypotheses(): Hypothesis[] {
  return [
    { t: "Coupon service cold-starts exceed the 800ms checkout budget under burst load", conf: 0.78, anchored: true, evidence: 6, status: "Likely", band: "high", counter: 1, signals: 14, origin: "investigation",
      rationale: "Strong temporal and shared-entity grounding on the coupon validator across Datadog, Sentry, GitHub and Stripe. Failures cluster exactly where the validator pool scales from zero.",
      chain: ["Burst load", "validator cold-start", "exceeds 800ms budget", "checkout fails"],
      factors: [["Signal volume", 9], ["Cross-tool corroboration", 8], ["Temporal alignment", 7], ["Entity grounding", 9], ["Counter-evidence", 4]] },
    { t: "Third-party tax API jitter cascades into the payment step on mobile", conf: 0.52, anchored: false, evidence: 3, status: "Possible", band: "mid", counter: 1, signals: 9, origin: "investigation",
      rationale: "Moderate correlation between tax-API p99 and payment failures, concentrated on mobile during the same windows.",
      chain: ["Tax API jitter", "payment step delay", "mobile timeout"],
      factors: [["Signal volume", 6], ["Cross-tool corroboration", 5], ["Temporal alignment", 6], ["Entity grounding", 5], ["Counter-evidence", 5]] },
    { t: "Session resumption drops the cart token after backgrounding the app", conf: 0.34, anchored: false, evidence: 1, status: "Unlikely", band: "low", counter: 1, signals: 5, origin: "hypothesis",
      rationale: "Weak — only session-replay anecdotes, no cross-tool corroboration yet, and desktop is unaffected.",
      chain: ["App backgrounded", "session resume", "cart token lost"],
      factors: [["Signal volume", 3], ["Cross-tool corroboration", 2], ["Temporal alignment", 4], ["Entity grounding", 3], ["Counter-evidence", 6]] },
  ];
}

function correlations(): Correlation[] {
  return [
    { a: "Coupon validator cold-start", b: "Burst load window", r: 8.2, src: "Datadog · Sentry", records: 184, when: "2h", phase: "post",
      why: "Every p99 spike lands inside a scale-from-zero burst — the first request to a cold validator instance eats the cold-start, then latency settles. The two move together across 184 records with no lag.",
      mech: "strengthens", mechHyp: "Coupon validator cold-start under burst", attached: [
        { type: "meeting", mid: "mt1", label: "Checkout incident review", when: "3h" },
        { type: "transcript", label: "Eng standup — “validators cold-start under burst”", by: "ng", when: "2d" },
        { type: "message", label: "#checkout-incident: p99 spikes at scale-from-zero", by: "sl", when: "1d" },
        { type: "statement", label: "Datadog: 812ms p99 during the 14:02 burst", by: "system", when: "2h" },
        { type: "file", label: "Coupon load test results.csv", by: "sl", when: "5h" }] },
    { a: "Tax API jitter", b: "p99 latency spike", r: 6.4, src: "Datadog APM", records: 96, when: "4h", phase: "pre",
      why: "Tax-API p99 and checkout p99 rise in the same windows, concentrated on mobile. The relationship is real but partial — some spikes have no matching tax jitter, so it explains part of the latency, not all of it.",
      mech: "supports a rival", mechHyp: "Tax API jitter on mobile", attached: [
        { type: "meeting", mid: "mt3", label: "Stripe dunning deep-dive", when: "1d" },
        { type: "transcript", label: "Dunning deep-dive — tax API jitter noted", by: "jm", when: "1d" },
        { type: "statement", label: "Datadog APM: tax p99 1.2s during spikes", by: "system", when: "4h" },
        { type: "message", label: "#eng: tax service flaky on mobile", by: "ng", when: "3h" }] },
    { a: "Apple Pay sheet dismissed", b: "Session resume", r: 4.1, src: "Mobile RUM", records: 62, when: "40m", phase: "post",
      why: "Dismiss rate ticks up around session-resume, but the timing overlap is loose and the volume is low. Directional only — likely a separate minor issue rather than a driver of the checkout failures.",
      mech: "side-finding", mechHyp: null, attached: [
        { type: "message", label: "Session replay: token dropped on resume", by: "pk", when: "6h" },
        { type: "statement", label: "Mobile RUM: Apple Pay dismiss rate +12%", by: "system", when: "40m" }] },
    { a: "CDN region", b: "Failure timing", r: 1.2, src: "Edge logs", records: 14, when: "1d", phase: "pre",
      why: "Failures are spread evenly across regions — no edge node or geography over-indexes during the incident windows. This rules out a CDN/regional cause rather than supporting one.",
      mech: "weakens", mechHyp: "Regional / CDN routing fault", attached: [
        { type: "statement", label: "Edge logs: no regional link with failures", by: "system", when: "1d" }] },
    { a: "Fraud rules", b: "Decline codes", r: 0.8, src: "Stripe", records: 9, when: "1d", phase: "pre",
      why: "Decline-code mix is flat across the whole window — fraud-rule rejections don’t spike when checkout fails. The two are effectively independent, so this counters a fraud-engine hypothesis.",
      mech: "weakens", mechHyp: "Fraud-rule false declines", attached: [
        { type: "statement", label: "Stripe: declines flat across the window", by: "system", when: "1d" }] },
  ];
}

const VAL_LINK: ValLink = { 0: { for: [0, 1], against: [3] }, 1: { for: [1, 2], against: [4] }, 2: { for: [2], against: [] } };

function solutions(): Solution[] {
  return [
    { t: "Pre-warm coupon validators + cache the rule set at the edge", current: true, effort: "M", signals: 5, verdict: "worth it", hyp: 0, origin: "default",
      detail: "Keep a warm pool of validators and cache the rule set at the edge so the first request under burst doesn’t pay the cold-start penalty.",
      srcLabel: "Generated by Atmos from the anchored hypothesis",
      aligns: "The hypothesis blames coupon-service cold-starts blowing the 800ms budget under burst. Pre-warming validators and edge-caching the rule set removes that cold-start directly — it attacks the exact mechanism the hypothesis names, not a downstream symptom.",
      how: "Compile the promo rule set and push it to the edge cache, and keep a small always-warm pool of validator instances so the first request in a burst skips the cold start entirely. Invalidate the cache on any rule change.",
      outcome: "Coupon validation p99 stays under the 800ms checkout budget even under 4× burst load. Expected ≥60% drop in checkout failure rate and ~$1.4M/quarter revenue recovered.",
      impact: { metric: "Checkout success rate", northstar: true, current: "91.2%", target: "97.0%", lift: "+5.8pp", dollars: "$1.4M / qtr", conf: 0.78, window: "measured over 14 days post-ship", drill: { label: "Checkout success rate", count: 427, type: "metric" } },
      secondary: [{ label: "Coupon p99 latency", from: "812ms", to: "≤300ms" }, { label: "Checkout failure rate", from: "8.8%", to: "≤3.5%" }],
      risks: ["Stale edge cache if invalidation lags a rule change", "Warm pool adds ~$3k/mo infra"],
      team: [{ role: "Backend", count: 2, who: ["ng", "sl"] }, { role: "SRE", count: 1, who: ["sl"] }, { role: "QA", count: 1, who: ["jm"] }],
      plan: [
        { name: "Edge-cache the coupon rule set", role: "Backend", who: "ng", devDays: 6, flow: "tech", means: "Compile the promo rule set into a static artifact and push it to the CDN edge so the validator reads it locally instead of cold-calling the rules service on every request.", subs: ["Build the rule-set compiler", "Wire CDN distribution + signing", "Read-through fallback to origin on miss"] },
        { name: "Pre-warm the validator pool", role: "SRE", who: "sl", devDays: 4, flow: "tech", means: "Keep a small always-warm pool of validator instances so the first request in a burst skips the cold start. Autoscale ahead of predicted bursts.", subs: ["Min-instance floor + warmup probe", "Predictive scale-up on burst signal"] },
        { name: "Cache invalidation on rule change", role: "Backend", who: "ng", devDays: 3, flow: "tech", means: "Any change to a promo rule must purge and re-push the edge artifact within seconds, or checkout could honor a stale rule.", subs: ["Hook rule-save → purge", "Versioned artifact + staleness alarm"] },
        { name: "Load test @ 4× burst", role: "QA", who: "jm", devDays: 3, flow: "tech", means: "Prove p99 holds under 4× the worst observed burst before shipping — the bar the hypothesis sets.", subs: ["Replay the 14:02 burst at 4×", "Assert p99 ≤ 300ms gate in CI"] },
      ],
      attachedSignals: [
        { id: "IS1", source: "transcript", label: "Edge-cache cut p99 to 240ms in staging", relation: "aligns", worth: "green",
          how: "This directly measures the fix the anchored hypothesis predicts — p99 fell from 810ms to 240ms once the rule set was edge-cached. It’s in-production evidence, so it’s worth turning into a task on this solution.",
          subs: [{ by: "ng", label: "Staging run: p99 810ms → 240ms after edge-cache", when: "3h" }, { by: "sl", label: "Warm-pool floor held through the replayed burst", when: "5h" }] },
        { id: "IS2", source: "chat", label: "A few users still see slow checkout off-peak", relation: "neither", worth: "red",
          how: "Off-peak slowness doesn’t line up with the burst-load window the hypothesis blames, so it neither confirms nor refutes it. Low volume and likely a separate minor issue — review before acting.",
          subs: [{ by: "pk", label: "#support: 3 reports of slow checkout at 2am", when: "1d" }] },
      ] },
    { t: "Move tax recompute off the critical path (async confirm)", current: false, effort: "L", signals: 3, verdict: "worth it", hyp: 1, origin: "default",
      detail: "Decouple the flaky third-party tax call from the payment step by confirming tax asynchronously after authorization.",
      srcLabel: "Generated by Atmos from the anchored hypothesis",
      aligns: "The hypothesis is that third-party tax-API jitter cascades into the payment step on mobile. Moving tax recompute off the critical path means a slow or jittery tax call can no longer block payment — it severs the exact cascade the hypothesis describes.",
      how: "Authorize payment first, then recompute and confirm tax asynchronously. If the tax service is slow or jittery, the checkout no longer blocks on it; a follow-up job reconciles the final amount.",
      outcome: "The third-party tax API leaves the critical path, so its jitter can’t cascade into payment. Mobile timeouts during tax spikes are eliminated.",
      impact: { metric: "Mobile checkout timeout rate", northstar: false, current: "4.1%", target: "0.6%", lift: "-3.5pp", dollars: "$0.6M / qtr", conf: 0.62, window: "measured over 21 days post-ship", drill: { label: "Mobile timeout rate", count: 96, type: "metric" } },
      secondary: [{ label: "Tax API on critical path", from: "yes", to: "no" }, { label: "Payment auth p95", from: "1.4s", to: "≤700ms" }],
      risks: ["Async reconcile must be idempotent or amounts drift", "Edge case: tax > authorized amount needs re-auth"],
      team: [{ role: "Backend", count: 2, who: ["ng", "sl"] }, { role: "QA", count: 1, who: ["jm"] }],
      plan: [
        { name: "Authorize-first checkout refactor", role: "Backend", who: "ng", devDays: 8, flow: "tech", means: "Re-order the checkout so the card authorizes before tax is finalized — the structural change that takes tax off the blocking path.", subs: ["Split auth from capture", "Provisional-amount auth", "Feature-flag rollout"] },
        { name: "Async tax reconcile job", role: "Backend", who: "sl", devDays: 5, flow: "tech", means: "A background job recomputes the real tax after auth and captures the final amount, retrying around tax-service jitter.", subs: ["Reconcile worker + retry/backoff", "Capture-adjust on final amount"] },
        { name: "Idempotency + rollback safety", role: "Backend", who: "ng", devDays: 4, flow: "tech", means: "Guarantee a reconcile can run twice without double-charging, and roll back cleanly if tax exceeds the authorized amount.", subs: ["Idempotency keys", "Re-auth path for over-amount"] },
        { name: "Mobile regression suite", role: "QA", who: "jm", devDays: 3, flow: "tech", means: "Cover the new async states on mobile so the fix doesn’t introduce a worse failure than it removes.", subs: ["State-machine test matrix", "Chaos-test tax timeouts"] },
      ],
      attachedSignals: [
        { id: "IS3", source: "meeting", label: "Tax timeout is the real driver on mobile", relation: "aligns", worth: "green",
          how: "This points at the tax API, not the coupon validator — so it contradicts the anchored hypothesis but cleanly supports the tax-jitter hypothesis this solution is built on. It belongs here.",
          subs: [{ by: "jm", label: "Dunning deep-dive: tax p99 1.2s during spikes", when: "1d" }, { by: "ng", label: "#eng: tax service flaky on mobile only", when: "3h" }] },
      ] },
    { t: "Persist cart token to secure storage across app lifecycle", current: false, effort: "S", signals: 2, verdict: "maybe", hyp: 2, origin: "signal",
      detail: "Write the cart token to secure storage so backgrounding the app can’t drop it.",
      srcLabel: "Spun up from an incoming signal",
      aligns: "The hypothesis is that session resumption drops the cart token after the app is backgrounded. Persisting the token to OS secure storage and rehydrating it on resume keeps the token alive across the exact lifecycle event the hypothesis points to — though it stays lower-confidence until the session hypothesis is validated.",
      how: "Persist the cart token to the OS secure storage and rehydrate it on resume, so app lifecycle events (backgrounding, low-memory kills) can’t lose it.",
      outcome: "Carts survive backgrounding; token-loss failures on mobile are eliminated. Lower-confidence fix — gated on validating the session hypothesis first.",
      impact: { metric: "Token-loss failure rate", northstar: false, current: "1.2%", target: "0.1%", lift: "-1.1pp", dollars: "$0.3M / qtr", conf: 0.41, window: "gated on validating the session hypothesis", drill: { label: "Token-loss failures", count: 62, type: "signal" } },
      secondary: [{ label: "Carts surviving background", from: "88%", to: "99.5%" }],
      risks: ["Lower confidence — desktop is unaffected, so this may not be the main cause", "Secure-storage APIs differ iOS vs Android"],
      team: [{ role: "Mobile", count: 1, who: ["pk"] }, { role: "QA", count: 1, who: ["jm"] }],
      plan: [
        { name: "Secure-storage write on token issue", role: "Mobile", who: "pk", devDays: 3, flow: "tech", means: "Write the cart token to OS secure storage the moment it is issued, so a later background-kill can’t lose it.", subs: ["Keychain / Keystore wrapper", "Encrypt at rest"] },
        { name: "Rehydrate on resume", role: "Mobile", who: "pk", devDays: 2, flow: "tech", means: "On app resume, restore the token before any checkout call so the session continues seamlessly.", subs: ["Lifecycle resume hook", "Silent re-validate token"] },
        { name: "Lifecycle test matrix", role: "QA", who: "jm", devDays: 2, flow: "tech", means: "Exercise background / low-memory-kill / cold-resume across devices to confirm the cart actually survives.", subs: ["Backgrounding + OOM kill cases", "iOS + Android device grid"] },
      ],
      attachedSignals: [
        { id: "IS4", source: "page", label: "Session replay shows token dropped on resume", relation: "aligns", worth: "yellow",
          how: "Replay confirms the exact lifecycle event this solution targets — the token vanishes on resume after backgrounding. Directional only until the session hypothesis is validated, so treat as maybe.",
          subs: [{ by: "pk", label: "Replay: cart token null after 30s background", when: "6h" }] },
        { id: "IS5", source: "chat", label: "Refund-webhook race — probably noise", relation: "contradicts", worth: "red",
          how: "Webhook retries spiked but don’t correlate with the token-loss timing, so it contradicts this solution’s mechanism and the evidence is weak. Not worth pursuing here.",
          subs: [{ by: "sl", label: "#eng: webhook retries up, unrelated to carts", when: "1d" }] },
      ] },
  ];
}

function metrics(): Metrics {
  return {
    northstar: { label: "Checkout success rate", value: "91.2%", target: "97.0%", delta: "-5.8pp to target", bad: true, spark: [96, 95, 95, 94, 93, 92, 91], drill: { label: "Checkout success rate", count: 427, type: "metric" } },
    internal: [
      { label: "Checkout failure rate", value: "8.8%", delta: "+2.1pp", bad: true, spark: [5, 5, 6, 6, 7, 8, 9], drill: { label: "Checkout failures", count: 184, type: "signal" } },
      { label: "Coupon p99 latency", value: "812ms", delta: "+34%", bad: true, spark: [5, 6, 6, 8, 9, 12, 16], drill: { label: "Coupon p99 latency", count: 96, type: "metric" } },
      { label: "Mobile conversion", value: "2.4%", delta: "-0.5pp", bad: true, spark: [3, 3, 3, 3, 3, 3, 2], drill: { label: "Mobile conversion", count: 73, type: "metric" } },
      { label: "Promo redemption", value: "61%", delta: "-9pp", bad: true, spark: [70, 69, 68, 66, 64, 63, 61], drill: { label: "Promo redemption", count: 142, type: "metric" } },
    ],
    external: { label: "Negative web mentions", value: 128, delta: "+41 this week", sources: ["twitter", "reddit", "trustpilot"], scraped: [
      { site: "twitter", handle: "@dani_makes", text: "promo code just errors out every time on mobile checkout 😤", when: "2h", url: "https://twitter.com" },
      { site: "reddit", handle: "r/shopping", text: "“SAVE20 won’t apply at checkout” — anyone else? Third time this week.", when: "6h", url: "https://reddit.com" },
      { site: "trustpilot", handle: "★★ review", text: "Tried to use a discount code three times, payment kept failing. Gave up.", when: "1d", url: "https://trustpilot.com" },
      { site: "reddit", handle: "r/deals", text: "Their coupon engine is broken on iOS during sales. Works on desktop.", when: "1d", url: "https://reddit.com" },
    ], drill: { label: "Negative web mentions (scraped)", count: 128, type: "signal" } },
  };
}

function measureGraphs(id: string): MeasureGraph[] {
  const G: Record<string, MeasureGraph[]> = {
    i1: [
      { id: "i1a", label: "Checkout failure rate", series: [8.8, 8.6, 9.0, 7.1, 5.0, 3.9, 3.4, 3.1], baseline: "8.8%", current: "3.1%", delta: "−63%", good: true, shipped: "W5" },
      { id: "i1b", label: "Coupon p99 latency", series: [812, 790, 820, 540, 360, 330, 318, 312], baseline: "812ms", current: "312ms", delta: "−62%", good: true, shipped: "W5" },
      { id: "i1c", label: "Recovered revenue", series: [0, 40, 90, 320, 620, 950, 1240, 1420], baseline: "$0", current: "$1.42M", delta: "+$1.42M", good: true, shipped: "W5" },
    ],
    i2: [{ id: "i2a", label: "iOS sign-up completion", series: [61, 60, 62, 64, 68, 71, 73, 74], baseline: "61%", current: "74%", delta: "+13pp", good: true, shipped: "W4" }],
    i3: [
      { id: "i3a", label: "Retry recovery rate", series: [22, 23, 24, 28, 31, 33, 34, 36], baseline: "22%", current: "36%", delta: "+14pp", good: true, shipped: "W6" },
      { id: "i3b", label: "Involuntary churn", series: [4.2, 4.3, 4.1, 4.4, 4.3, 4.5, 4.4, 4.5], baseline: "4.2%", current: "4.5%", delta: "+0.3pp", good: false, shipped: "W6" },
    ],
    i4: [{ id: "i4a", label: "Cart API p99", series: [240, 250, 262, 300, 410, 520, 610, 680], baseline: "240ms", current: "680ms", delta: "+183%", good: false, shipped: "W4" }],
    i5: [{ id: "i5a", label: "Funnel coverage", series: [54, 58, 63, 69, 74, 79, 83, 86], baseline: "54%", current: "86%", delta: "+32pp", good: true, shipped: "W2" }],
    i6: [{ id: "i6a", label: "Audit-log coverage", series: [72, 74, 78, 85, 91, 96, 98, 99], baseline: "72%", current: "99%", delta: "+27pp", good: true, shipped: "W3" }],
  };
  return G[id] || [];
}

const FILES: IniFile[] = [
  { name: "Checkout incident timeline.pdf", kind: "pdf", size: "1.2 MB", by: "ng" },
  { name: "Coupon load test results.csv", kind: "csv", size: "88 KB", by: "sl" },
];

/* ------------------------------------------- initiative rows (data.js) ----- */
const RAW: Omit<IniRow, "stageIdx">[] = [
  { id: "i1", name: "Promo-code failures at checkout", type: "Problem", category: "Quick fix", impact: "High", product: "Checkout", stage: "Act", signals: 427, conf: 0.74, owner: "al", assignee: "ng", updated: "2h", stale: false, archived: false,
    problem: "A measurable share of checkout sessions fail when a promo code is applied — concentrated on mobile during traffic bursts. Revenue at risk is ~$2.3M/quarter." },
  { id: "i2", name: "Mobile sign-up drop after v2.3", type: "Problem", category: "Quality", impact: "High", product: "Onboarding", stage: "Validate", signals: 162, conf: 0.61, owner: "pk", assignee: "sl", updated: "5h", stale: false, archived: false,
    problem: "Sign-up completion dropped after the v2.3 release, isolated to iOS. The new permission prompt appears to interrupt the verification step." },
  { id: "i3", name: "Reduce Stripe involuntary churn", type: "Opportunity", category: "Cost saving", impact: "Medium", product: "Billing", stage: "Decide", signals: 96, conf: 0.56, owner: "jm", assignee: null, updated: "1d", stale: false, archived: false,
    problem: "Failed card charges drive avoidable churn. Smarter retry timing and pre-dunning notices could recover a meaningful fraction." },
  { id: "i4", name: "Datadog latency spike on cart API", type: "Problem", category: "Quality", impact: "Medium", product: "Cart API", stage: "Identify", signals: 53, conf: 0.42, owner: "al", assignee: "ng", updated: "3h", stale: true, archived: false,
    problem: "p99 latency on the cart API has crept up over two weeks. Source not yet isolated — could be a downstream dependency or a noisy-neighbor effect." },
  { id: "i5", name: "Expand Mixpanel funnel coverage", type: "Opportunity", category: "Growth", impact: "Low", product: "Analytics", stage: "Measure", signals: 38, conf: 0.81, owner: "dh", assignee: "pk", updated: "2d", stale: false, archived: false,
    problem: "Instrument the gaps in the activation funnel so future initiatives start from complete signal rather than guesswork." },
  { id: "i6", name: "SOC-2 audit log gaps", type: "Problem", category: "Compliance", impact: "High", product: "Billing", stage: "Validate", signals: 64, conf: 0.66, owner: "sl", assignee: "jm", updated: "6h", stale: false, archived: false,
    problem: "Several privileged actions are not captured in the immutable audit log, creating a gap against SOC-2 CC7 controls ahead of the renewal audit." },
  { id: "i7", name: "Legacy coupon engine deprecation", type: "Opportunity", category: "Cost saving", impact: "Low", product: "Checkout", stage: "Identify", signals: 12, conf: 0.29, owner: "al", assignee: null, updated: "4d", stale: false, archived: true,
    problem: "The v1 coupon engine is costly to maintain and overlaps with the new rules service. Candidate for sunset once parity is confirmed." },
];

const ROWS: IniRow[] = RAW.map((r) => ({ ...r, stageIdx: STAGES.indexOf(r.stage) }));

/* ---- getters (the backend seam — swap bodies for fetch) ---- */
/** Rich list rows for the .ini-tbl table + kanban (type/category/signals/conf/…). */
export async function getInitiativeRows(): Promise<IniRow[]> { return ROWS; }

/** The full 5-phase detail model for one initiative. */
export async function getInitiativeDetail(id: string): Promise<InitiativeDetail | undefined> {
  const row = ROWS.find((r) => r.id === id);
  if (!row) return undefined;
  return {
    ...row,
    clusters: clusters(),
    hypotheses: hypotheses(),
    correlations: correlations(),
    valLink: VAL_LINK,
    solutions: solutions(),
    metrics: metrics(),
    measure: measureGraphs(id),
    files: FILES,
  };
}

/* ---- shared render helpers (pure, safe in render) ---- */
export const iniCode = (id: string) => "INI-" + id.replace(/\D/g, "");
export const hypCode = (i: number) => "HYP-" + (i + 1);
export const solCode = (i: number) => "SOL-" + (i + 1);
