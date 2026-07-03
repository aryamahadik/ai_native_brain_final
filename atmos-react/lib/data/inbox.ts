/* ============================================================================
   INBOX DATA — the backend seam for the Inbox (notification center) screen.
   ----------------------------------------------------------------------------
   Every notification has a `kind` that the system actually emits. Each kind drives
   its OWN reading-pane template in the Inbox page (the TYPES registry). Ported
   verbatim from the INBOX array in app/js/data.js — keep the taxonomy in sync with
   the TYPES registry in app/(app)/inbox/page.tsx.

   To wire the real backend, replace ONLY the body of getInbox() with a fetch()
   call — the Inbox page that consumes it never changes.

   Example wiring:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getInbox(): Promise<Notification[]> {
       const r = await fetch(`${API}/inbox`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load inbox");
       return r.json();
     }
   ============================================================================ */

/** The eight notification kinds the system emits — one reading template each. */
export type NotificationKind =
  | "meeting" | "mention" | "signal" | "decision"
  | "task" | "launch" | "integration" | "digest";

/** One captured meeting action item (meeting kind). */
export interface ActionItem { t: string; who: string; routed: boolean }
/** One digest rollup row (digest kind). */
export interface DigestStat { label: string; n: number; route: string; accent?: boolean }
/** A blocking Act ticket (task kind). */
export interface Blocker { code: string; name: string; who: string }
/** Meeting summary counts (meeting kind). */
export interface MeetingMeta { dur: string; actions: number; signals: number; decisions: number }

/** A single inbox notification. Shared fields carried by every kind, plus the
    kind-specific fields consumed only by that kind's reading template. */
export interface Notification {
  /* ---- shared ---- */
  id: string;
  kind: NotificationKind;
  title: string;
  from: string;
  when: string;
  unread: boolean;
  body: string;
  initiative: string | null;
  tags: string[];
  /* ---- optional shared ---- */
  code?: string;   // entity code shown in the reading header (e.g. "T4")
  who?: string;    // member id → face in the source lead
  tool?: string;   // brand logo in the source lead / integration hero
  /* ---- meeting ---- */
  meta?: MeetingMeta;
  actionItems?: ActionItem[];
  /* ---- mention ---- */
  thread?: string;
  quote?: string;
  /* ---- signal ---- */
  conf?: number;
  threshold?: number;
  ready?: boolean;
  solution?: string;
  /* ---- decision ---- */
  options?: number;
  /* ---- task ---- */
  status?: string;
  assignee?: string;
  due?: string;
  atrisk?: boolean;
  blocker?: Blocker;
  /* ---- launch ---- */
  metric?: string;
  series?: number[];
  delta?: string;
  good?: boolean;
  unit?: string;
  /* ---- integration ---- */
  detail?: string;
  /* ---- digest ---- */
  stats?: DigestStat[];
}

/* ---- mock data (ported verbatim from app/js/data.js INBOX — replace with API) ---- */
const INBOX: Notification[] = [
  /* MEETING — a captured meeting (notes / action items / signals). meta + actionItems. */
  { id: "m1", kind: "meeting", title: "Checkout incident review", from: "Nadia Gomez", when: "8m", unread: true,
    body: "Atmos captured this meeting and routed 2 of 3 action items into the active initiative.",
    initiative: "i1", tags: ["action items", "recording"],
    meta: { dur: "52m", actions: 3, signals: 2, decisions: 1 },
    actionItems: [
      { t: "Edge-cache the promo-rule set + keep a warm validator floor", who: "ng", routed: true },
      { t: "Load-test checkout at 4× the worst burst before ship", who: "sl", routed: true },
      { t: "Confirm Stripe webhook retry budget with finance", who: "al", routed: false },
    ] },
  /* MENTION — someone @mentioned or replied to you. thread + quote (the message). */
  { id: "m2", kind: "mention", title: "Sofia mentioned you in SOC-2 audit log gaps", from: "Sofia Lindqvist", when: "34m", unread: true,
    body: "You were tagged in a thread that needs an owner decision before Friday.",
    initiative: "i6", tags: ["mention"], thread: "soc2-audit", who: "sl",
    quote: "@alberto can you confirm the CC7 owner before Friday? The immutable-log gap is blocking the readiness sign-off." },
  /* SIGNAL — a confidence threshold crossed → decision-ready. conf + threshold + ready. */
  { id: "m4", kind: "signal", title: "Confidence crossed the decision threshold", from: "Atmos", when: "2h", unread: true,
    body: "“Expand Mixpanel funnel coverage” gathered enough corroborated evidence to decide.",
    initiative: "i5", tags: ["threshold", "decision-ready"],
    conf: 0.74, threshold: 0.7, ready: true, solution: "Expand Mixpanel funnel coverage" },
  /* TASK — an Act task assigned / blocked / at-risk on your Gantt. code + status + assignee + due + blocker. */
  { id: "m7", kind: "task", title: "T4 is at risk of missing its deadline", from: "Atmos · Act", when: "1h", unread: true,
    body: "A dependency slipped and pushed the scheduled finish past the committed date.",
    initiative: "i1", tags: ["act", "at-risk"],
    code: "T4", status: "In Progress", assignee: "ng", due: "Tue · D9", atrisk: true,
    blocker: { code: "T2", name: "Warm validator pool", who: "sl" } },
  /* DECISION — a solution is ready for your approval / sign-off. solution + conf + options. */
  { id: "m8", kind: "decision", title: "Decision ready: pick a checkout fix", from: "Atmos", when: "3h", unread: true,
    body: "Three candidate solutions were scored. The recommended one clears the bar — approve to spin up Act tasks.",
    initiative: "i1", tags: ["decision", "approval"],
    solution: "Edge-cache rule set + warm floor", conf: 0.78, options: 3 },
  /* LAUNCH — a post-ship Measure metric moved. metric + series + delta + good. */
  { id: "m9", kind: "launch", title: "Dunning recovery moved after ship", from: "Atmos · Measure", when: "4h", unread: false,
    body: "A metric on a shipped initiative crossed its baseline. Recovery rate is trending the right way.",
    initiative: "i3", tags: ["measure", "improving"],
    metric: "Involuntary-churn recovery", series: [12, 13, 15, 14, 18, 21, 24], delta: "+9.2pt", good: true, unit: "%" },
  /* INTEGRATION — a connected source changed health. tool + status + detail. */
  { id: "m10", kind: "integration", title: "Datadog sync failed", from: "Integrations", when: "5h", unread: false,
    body: "The metrics connector stopped returning data. New latency signals are paused until it reconnects.",
    initiative: null, tags: ["integration", "error"],
    tool: "Datadog", status: "error", detail: "API token expired · last sync 5h ago · 1 initiative affected" },
  /* MEETING (read) */
  { id: "m5", kind: "meeting", title: "Stripe dunning deep-dive", from: "James Mori", when: "6h", unread: false,
    body: "Recording and transcript are ready, with 4 captured signals routed for validation.",
    initiative: "i3", tags: ["recording", "transcript"],
    meta: { dur: "1h 04m", actions: 2, signals: 4, decisions: 0 },
    actionItems: [
      { t: "Tune retry timing windows for involuntary churn", who: "jm", routed: true },
      { t: "Flag tax-service jitter to the checkout initiative", who: "al", routed: true },
    ] },
  /* MENTION (read) */
  { id: "m6", kind: "mention", title: "Nadia replied in Datadog latency spike", from: "Nadia Gomez", when: "7h", unread: false,
    body: "A follow-up landed on a thread you’re watching.",
    initiative: "i4", tags: ["discussion"], thread: "eng", who: "ng",
    quote: "Re-ran the trace — it’s the tax API after all, not the validator pool. Reassigning the root cause." },
  /* DIGEST — the daily rollup. stats[] each {label, n, route}. */
  { id: "m11", kind: "digest", title: "Your daily digest", from: "Atmos", when: "9h", unread: false,
    body: "Here’s what moved across your workspace while you were away.",
    initiative: null, tags: ["digest"],
    stats: [
      { label: "New signals captured", n: 14, route: "/data" },
      { label: "Meetings auto-summarised", n: 3, route: "/calendar" },
      { label: "Decisions now ready", n: 2, route: "/initiatives" },
      { label: "Act tasks at risk", n: 1, route: "/tasks", accent: true },
    ] },
];

/* ---- getter (the backend seam — swap the body for fetch) ---- */
export async function getInbox(): Promise<Notification[]> {
  return INBOX;
}
