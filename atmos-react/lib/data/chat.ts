/* ============================================================================
   CHAT DATA — the backend seam for the Chat (AI workspace) screen.
   Ported from app/js/views/chat.js (KIND registry, the seeded "gallery" threads,
   the per-step output visualizers, and provenance citations). Right now every
   getter returns mock data. To wire the real backend, replace ONLY the bodies of
   the async getters below with fetch() calls — the Chat page never changes.

   Example wiring:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getThreads(): Promise<ChatThread[]> {
       const r = await fetch(`${API}/chat/threads`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load chat threads");
       return r.json();
     }
   ============================================================================ */

/* ---------------------------------------------------------------- kinds ----
   Every tool the agent invokes renders as one step whose `kind` maps to a premium
   glyph + a backend-true tool name (mirrored from the tech-map vocabulary). */
export type StepKind =
  | "route" | "reason"
  | "lk_understand" | "lk_search" | "lk_count"
  | "web_query" | "web_sources" | "web_read" | "web_factcheck"
  | "deep_plan" | "deep_finding"
  | "code_search" | "code_read" | "code_bash" | "code_clone" | "code_trace"
  | "rjr" | "agent"
  | "scrape_search" | "scrape_target" | "scrape_confirm"
  | "memory_recall" | "memory_write"
  | "file_ocr" | "widget" | "elicit" | "skill" | "selfcheck" | "error";

/** Icon + backend tool name for each step kind (ported from chat.js KIND). */
export const KIND: Record<StepKind, { icon: string; name: string }> = {
  route:          { icon: "share",   name: "router" },
  reason:         { icon: "spark",   name: "reasoning" },
  lk_understand:  { icon: "filter",  name: "_understand" },
  lk_search:      { icon: "search",  name: "search_records" },
  lk_count:       { icon: "chart",   name: "count" },
  web_query:      { icon: "search",  name: "web_search" },
  web_sources:    { icon: "layers",  name: "sources" },
  web_read:       { icon: "file",    name: "read_page" },
  web_factcheck:  { icon: "check",   name: "fact_check" },
  deep_plan:      { icon: "layers",  name: "plan" },
  deep_finding:   { icon: "spark",   name: "finding" },
  code_search:    { icon: "search",  name: "grep" },
  code_read:      { icon: "file",    name: "read" },
  code_bash:      { icon: "bolt",    name: "run_bash" },
  code_clone:     { icon: "arrowDn", name: "clone_repo" },
  code_trace:     { icon: "share",   name: "trace" },
  rjr:            { icon: "share",   name: "rjr_stage" },
  agent:          { icon: "bolt",    name: "tool_call" },
  scrape_search:  { icon: "search",  name: "scrape_search" },
  scrape_target:  { icon: "file",    name: "target" },
  scrape_confirm: { icon: "globe",   name: "confirm_gate" },
  memory_recall:  { icon: "refresh", name: "memory_search" },
  memory_write:   { icon: "archive", name: "memory_write" },
  file_ocr:       { icon: "file",    name: "ocr_extract" },
  widget:         { icon: "grid",    name: "show_widget" },
  elicit:         { icon: "help",    name: "ask_user_input" },
  skill:          { icon: "file",    name: "read_skill" },
  selfcheck:      { icon: "refresh", name: "self_verify" },
  error:          { icon: "flag",    name: "tool_error" },
};

/* --------------------------------------------------------------- badges ---- */
export type Tone = "muted" | "good" | "warn" | "bad";
export interface StepBadge { txt: string; tone?: Tone; }
export interface CodeChip { txt: string; dot?: string; }
export type StepState = "run" | "done" | "wait" | "err";

/* -------------------------------------------------- per-step output boxes ---
   Each step kind gets its OWN way of showing its result. Discriminated on `type`. */
export type StepOut =
  | { type: "results" | "candidates"; label?: string; items: { title: string; dom: string }[] }
  | { type: "page"; dom: string; title?: string; quote: string }
  | { type: "filters"; items: { k: string; v: string }[] }
  | { type: "count"; v: string; l: string; note?: string }
  | { type: "recall"; items: { who: string; t: string; meta: string }[] }
  | { type: "matches"; items: { file: string; snip: string; dot?: string }[] }
  | { type: "code"; file: string; dot?: string; lines: { n: number; t: string }[] }
  | { type: "bash"; cmd: string; out?: string[]; exit?: number }
  | { type: "repo"; name: string; meta: string }
  | { type: "tree"; items: string[] }
  | { type: "plan"; items: string[] }
  | { type: "finding"; t: string; src?: string }
  | { type: "ocr"; label?: string; pages: number[][] }
  | { type: "bars"; label?: string; items: { l: string; pct: number; v: string }[] }
  | { type: "funnel"; from: string; to: string; l?: string }
  | { type: "hyps"; items: { t: string; c: string; tone?: Tone }[] }
  | { type: "claims"; items: { t: string; ok: boolean }[] }
  | { type: "checks"; items: string[] }
  | { type: "fact"; k: string; v: string }
  | { type: "err"; msg: string; note?: string };

/** Inline widget rendered by a `widget` step (KPIs + bar breakdown). */
export interface StepWidget {
  title: string;
  kpis?: { v: string; l: string }[];
  bars?: { l: string; pct: number; v: string }[];
}

/** One reasoning step in a trace. */
export interface Step {
  kind: StepKind;
  /** primary label (the step title). */
  t: string;
  /** a `— sub` suffix rendered muted next to the title. */
  sub?: string;
  /** the muted detail line under the title. */
  d?: string;
  /** monospace inline code chip next to the title. */
  chip?: CodeChip;
  badge?: StepBadge | StepBadge[];
  /** an amber "confirm/awaiting" gate label. */
  confirm?: string;
  /** settled state (defaults to done). */
  state?: StepState;
  /** ms this step took (rendered as N.Ns). */
  ms?: number;
  /** favicon source rows (used by web_sources). */
  srcs?: { dom: string }[];
  /** scope choices offered by an elicit step (groups of pill choices). */
  choices?: { label: string; sel?: boolean }[][];
  widget?: StepWidget;
  /** the typed output box for this step. */
  out?: StepOut;
}

/** A provenance citation attached to an answer (clickable → opens the file). */
export interface Citation { n: number; src: string; loc: string; }

/** One message in a thread. */
export interface ChatMessage {
  role: "user" | "assistant";
  /** user text (also the attachment caption). */
  text?: string;
  /** an attached file shown as a chip above the bubble. */
  attach?: { name: string; size: string };
  /** assistant answer markdown (**bold** + [n] citations). */
  answer?: string;
  /** the assistant's reasoning trace. */
  trace?: Step[];
  /** open the trace by default (assistant only). */
  open?: boolean;
  /** a paused turn keeps the trace live and shows no answer. */
  paused?: boolean;
  /** live-label for a paused turn's trace head. */
  liveLabel?: string;
  /** provenance citations backing this answer. */
  cites?: Citation[];
}

/** A chat thread (conversation). */
export interface ChatThread {
  id: string;
  title: string;
  when: string;
  pinned?: boolean;
  messages: ChatMessage[];
}

/* ------------------------------------------------------- composer options -- */
export interface Lane { k: string; label: string; icon: string; desc: string; }
export const LANES: Lane[] = [
  { k: "auto",        label: "Auto",        icon: "spark",  desc: "Atmos routes to the best lane" },
  { k: "chat",        label: "Chat",        icon: "spark",  desc: "Answer from model knowledge — no tools" },
  { k: "lookup",      label: "Lookup",      icon: "db",     desc: "A count or slice over connected data" },
  { k: "web",         label: "Web",         icon: "search", desc: "Live external facts — web search + read page" },
  { k: "investigate", label: "Investigate", icon: "share",  desc: "Deep root-cause over the knowledge graph" },
];
export const MODELS = ["Opus 4.8", "Sonnet 4.6", "Haiku 4.5"];
export const laneOf = (k: string): Lane => LANES.find((l) => l.k === k) || LANES[0];

/* ---------------------------------------------- right-rail static context -- */
export const CONNECTED_SOURCES: { name: string; when: string }[] = [
  { name: "Stripe", when: "2m" }, { name: "Sentry", when: "5m" },
  { name: "Zendesk", when: "12m" }, { name: "Notion", when: "1h" },
];
export const FOLLOWUPS: string[] = [
  "Draft remediation for Amberline §7.2",
  "Which initiative owns each fix?",
  "Compare to last quarter’s review",
];

/** Empty-state suggested prompts (question + tool trail). */
export const EMPTY_SUGGESTIONS: { q: string; trail: string }[] = [
  { q: "Any clauses in our vendor contracts that conflict with our standard terms?", trail: "web_search · read · analyze" },
  { q: "What drove the Q3 churn spike?", trail: "brain · analyze · reason" },
  { q: "Summarize open SOC-2 control gaps", trail: "read · synthesize" },
  { q: "Which initiatives are decision-ready?", trail: "brain · compute" },
];

/* ------------------------------------------------------- seeded threads -----
   A gallery conversation — one Q&A per tool/lane — so opening Chat shows the
   whole reasoning vocabulary (badges, code chips, source favicons, scope choices,
   inline widget, confirm-first gate, tool-error) at a glance. Expanded by default. */
const CITES: Citation[] = [
  { n: 1, src: "amberline_msa.pdf", loc: "p.14 · §7.2" },
  { n: 2, src: "sentry_release_v2.2.1V.json", loc: "release · 09:14" },
];

const THREADS: ChatThread[] = [
  {
    id: "cg", title: "Everything Atmos can do", when: "now", pinned: true,
    messages: [
      { role: "user", text: "How many Stripe disputes are still open?" },
      { role: "assistant", open: true, cites: CITES,
        answer: "**47** open Stripe disputes — 12 are past the evidence-submission window [1].",
        trace: [
          { kind: "route", t: "Standalone count over your data → fast lookup (no investigation)." },
          { kind: "lk_understand", t: "Parsed filters", sub: "integration=stripe · status=open", ms: 520,
            out: { type: "filters", items: [{ k: "integration", v: "stripe" }, { k: "status", v: "open" }, { k: "window", v: "QTD" }] } },
          { kind: "lk_search", t: "search_records · stripe", badge: { txt: "1,204 scanned", tone: "muted" }, ms: 1140 },
          { kind: "lk_count", t: "count(*) where status=open", badge: { txt: "47" }, ms: 680,
            out: { type: "count", v: "47", l: "open Stripe disputes", note: "12 past evidence window" } },
        ] },

      { role: "user", text: "What's the latest on the EU AI Act enforcement timeline?" },
      { role: "assistant", open: true,
        answer: "GPAI obligations apply **Aug 2025**; high-risk rules phase in by **Aug 2026** — fact-check softened one over-confident date.",
        trace: [
          { kind: "web_query", t: 'searching · "EU AI Act enforcement dates"', ms: 1200 },
          { kind: "web_sources", t: "found sources", badge: { txt: "8", tone: "muted" }, ms: 900,
            srcs: [{ dom: "ec.europa.eu" }, { dom: "reuters.com" }, { dom: "politico.eu" }],
            out: { type: "results", label: "8 results", items: [
              { title: "AI Act enforcement timeline — European Commission", dom: "ec.europa.eu" },
              { title: "EU sets phased AI Act deadlines", dom: "reuters.com" },
            ] } },
          { kind: "web_read", t: "read_page", chip: { txt: "digital-strategy.ec.europa.eu" }, ms: 1400,
            out: { type: "page", dom: "ec.europa.eu", title: "AI Act enforcement timeline",
              quote: "General-purpose AI obligations apply from 2 August 2025; high-risk system rules phase in by 2 August 2026." } },
          { kind: "web_read", t: "read_page", chip: { txt: "reuters.com" }, ms: 1250 },
          { kind: "web_factcheck", t: "fact-check vs sources", badge: [{ txt: "3 verified", tone: "good" }, { txt: "1 hedge", tone: "warn" }], ms: 760,
            out: { type: "claims", items: [
              { t: "GPAI obligations apply Aug 2025", ok: true },
              { t: "High-risk rules by Aug 2026", ok: true },
              { t: "All deadlines final", ok: false } ] } },
        ] },

      { role: "user", text: "Why did card declines spike Tuesday morning?" },
      { role: "assistant", open: true, cites: CITES,
        answer: "Primary cause: the `v2.2.1V` deploy at 09:14 shipped a tokenizer regression — declines led by that build version [2].",
        trace: [
          { kind: "route", t: 'Genuine causal "why" → escalate to the deep RJR investigator.' },
          { kind: "rjr", t: "R1 decompose", badge: { txt: "4 sub-qs", tone: "muted" }, ms: 1600,
            out: { type: "plan", items: ["What changed at spike onset?", "How far did the blast radius reach?", "Which initiative owns the fix?", "Is there a clean rollback?"] } },
          { kind: "rjr", t: "R4 PPR recall → jury", badge: { txt: "200 → 18", tone: "muted" }, ms: 2400,
            out: { type: "funnel", from: "200", to: "18", l: "nodes kept by jury" } },
          { kind: "rjr", t: "R8 hypothesize", badge: { txt: "3 causes", tone: "muted" }, ms: 1900,
            out: { type: "hyps", items: [
              { t: "v2.2.1V tokenizer regression", c: "0.86", tone: "good" },
              { t: "Processor-side BIN outage", c: "0.41", tone: "warn" },
              { t: "Fraud-rule false positives", c: "0.22", tone: "muted" } ] } },
          { kind: "agent", t: "R9 PM ⚔ Engineer debate", badge: { txt: "high", tone: "good" }, ms: 1500 },
          { kind: "web_factcheck", t: "R11 NLI gate", badge: { txt: "all claims grounded", tone: "good" }, ms: 900,
            out: { type: "checks", items: ["Primary cause ⊨ sentry release evidence", "Declines count ⊨ KG count"] } },
        ] },

      { role: "user", text: "Give me a dashboard of this week's support load." },
      { role: "assistant", open: true,
        answer: "**312** opened vs **284** resolved — billing is the top driver. Live dashboard above.",
        trace: [
          { kind: "agent", t: "kg_breakdown · zendesk by status, 7d", badge: { txt: "312 tickets", tone: "good" }, ms: 1200,
            out: { type: "bars", label: "Tickets by category · 7d", items: [
              { l: "Billing", pct: 72, v: "96" }, { l: "Auth", pct: 54, v: "71" }, { l: "Sync", pct: 38, v: "50" }, { l: "Other", pct: 22, v: "29" } ] } },
          { kind: "widget", t: "show_widget", sub: "spec(kpis + bars)", ms: 900, widget: {
            title: "Support load · last 7 days",
            kpis: [{ v: "312", l: "opened" }, { v: "284", l: "resolved" }, { v: "4.2h", l: "median TTR" }],
            bars: [{ l: "Billing", pct: 72, v: "96" }, { l: "Auth", pct: 54, v: "71" }, { l: "Sync", pct: 38, v: "50" }] } },
        ] },

      { role: "user", text: "Where do we mint the LiveKit access token?" },
      { role: "assistant", open: true,
        answer: "`meetings/livekit.py:42` — `access_token()` signs a PyJWT HS256 grant; called from the join + webhook paths.",
        trace: [
          { kind: "code_search", t: "Grep", chip: { txt: "access_token", dot: "#3776ab" }, badge: { txt: "3 matches", tone: "muted" }, ms: 700,
            out: { type: "matches", items: [
              { file: "meetings/livekit.py:42", dot: "#3776ab", snip: "def access_token(room, identity):" },
              { file: "meetings/webhook.py:19", dot: "#3776ab", snip: "tok = access_token(room, uid)" } ] } },
          { kind: "code_read", t: "Read", chip: { txt: "meetings/livekit.py:42", dot: "#3776ab" }, ms: 900,
            out: { type: "code", file: "meetings/livekit.py", dot: "#3776ab", lines: [
              { n: 42, t: "def access_token(room, identity):" },
              { n: 43, t: "    grant = VideoGrant(room=room, room_join=True)" },
              { n: 44, t: "    return jwt.encode(claims, KEY, 'HS256')" } ] } },
          { kind: "code_trace", t: "trace · callers of access_token()", badge: { txt: "2", tone: "muted" }, ms: 800,
            out: { type: "tree", items: ["join.connect() → access_token()", "webhook.verify() → access_token()"] } },
          { kind: "selfcheck", t: "self-verify · the right symbol, not the first name match?", badge: { txt: "confirmed", tone: "good" }, ms: 600,
            out: { type: "checks", items: ["Symbol resolves to imported module", "Call site is on the live join path"] } },
        ] },

      { role: "user", attach: { name: "invoice_Q2.pdf", size: "412 KB" }, text: "What's the total on this, and is it past due?" },
      { role: "assistant", open: true,
        answer: "Total is **$48,200**, due `2026-06-15` — **11 days past due** as of today.",
        trace: [
          { kind: "file_ocr", t: "PP-OCRv5 extract · 3 pages", badge: { txt: "41 blocks", tone: "muted" }, ms: 1500,
            out: { type: "ocr", label: "invoice_Q2.pdf · 3 pages", pages: [[90, 60, 80, 40], [70, 85, 50, 65], [55, 75, 45, 30]] } },
          { kind: "reason", t: "Reading the totals row + the due-date field.", ms: 700 },
        ] },

      { role: "user", text: "Remember that prod deploys are frozen until the SOC-2 audit clears." },
      { role: "assistant", open: true,
        answer: "Noted — I'll treat **prod deploys as frozen** until the SOC-2 audit clears, and flag any deploy ask against it.",
        trace: [
          { kind: "reason", t: "A standing policy — persist it so later turns honor it.", ms: 600 },
          { kind: "memory_write", t: "memory_write · deploy_policy", badge: { txt: "saved", tone: "good" }, ms: 700,
            out: { type: "fact", k: "deploy_policy", v: "Prod deploys frozen until the SOC-2 audit clears; flag any deploy ask against it." } },
        ] },

      { role: "user", text: "Scrape Acme's pricing page and break down the tiers." },
      { role: "assistant", open: true, paused: true, liveLabel: "Waiting for your OK to crawl…",
        trace: [
          { kind: "route", t: "Live crawl of an external site → scrape lane, gated behind explicit confirm." },
          { kind: "scrape_search", t: 'web_scrape_search · "acme pricing"', badge: { txt: "3 candidates", tone: "muted" }, ms: 900,
            out: { type: "candidates", items: [
              { title: "Pricing — Acme", dom: "acme.com" }, { title: "Acme plans & pricing", dom: "acme.com" }, { title: "Acme vs alternatives", dom: "g2.com" } ] } },
          { kind: "scrape_target", t: "target", chip: { txt: "acme.com/pricing" }, ms: 400 },
          { kind: "scrape_confirm", t: "Confirm before crawling", confirm: "confirm-first gate", state: "wait",
            d: "A scrape can never start in the same turn it searched — it pauses for an explicit go-ahead." },
        ] },

      { role: "user", text: "Pull the churn numbers." },
      { role: "assistant", open: true, paused: true, liveLabel: "Need a little scope…",
        trace: [
          { kind: "reason", t: '"Churn" is ambiguous — which segment + window? Ask rather than guess.', ms: 500 },
          { kind: "elicit", t: "ask_user_input · scope", confirm: "awaiting choice", state: "wait",
            choices: [
              [{ label: "Enterprise", sel: true }, { label: "SMB" }, { label: "All accounts" }],
              [{ label: "This month" }, { label: "Last 90 days", sel: true }, { label: "YTD" }] ] },
        ] },

      { role: "user", text: "How many Salesforce leads converted this quarter?" },
      { role: "assistant", open: true,
        answer: "I couldn't reach the Salesforce data just now, so I can't give a grounded count — never invents a number when a tool is down. Retry in a moment and I'll pull it.",
        trace: [
          { kind: "lk_understand", t: "Parsed filters", sub: "integration=salesforce · status=converted · window=QTD", ms: 520 },
          { kind: "agent", t: "kg_count · salesforce", badge: { txt: "[TOOL ERROR] worker unreachable", tone: "bad" }, state: "err", ms: 1200,
            out: { type: "err", msg: "kg_count · salesforce — worker unreachable (504)", note: "No fallback figure invented; the count is left out of the answer." } },
          { kind: "reason", t: "Tool failed — per the number protocol I won't guess a figure.", ms: 500 },
        ] },
    ],
  },
  {
    id: "amberline", title: "Amberline MSA review", when: "2h", pinned: true,
    messages: [
      { role: "user", text: "Any clauses in the Amberline MSA that conflict with our standard terms?" },
      { role: "assistant", open: false, cites: CITES,
        answer: "One material conflict: Amberline's liability cap in **§7.2** floors below our standard-terms minimum [1]. Everything else is within tolerance [2].",
        trace: [
          { kind: "file_ocr", t: "PP-OCRv5 extract · amberline_msa.pdf", badge: { txt: "88 blocks", tone: "muted" }, ms: 1600 },
          { kind: "deep_finding", t: "finding · §7.2 liability cap below floor", ms: 800,
            out: { type: "finding", t: "Cap = 3 months of fees; our floor is 12 months.", src: "amberline_msa.pdf · §7.2" } },
          { kind: "web_factcheck", t: "R11 NLI gate", badge: { txt: "all claims grounded", tone: "good" }, ms: 700 },
        ] },
    ],
  },
  {
    id: "churn", title: "Q3 churn root-cause", when: "yesterday",
    messages: [
      { role: "user", text: "What drove the Q3 churn spike?" },
      { role: "assistant", open: false, cites: CITES,
        answer: "The Q3 churn spike was **74% involuntary** — failed card charges rather than cancellations [1]. Retry timing explains most of it [2].",
        trace: [
          { kind: "route", t: 'Causal "why" over your data → deep investigator.' },
          { kind: "rjr", t: "R4 PPR recall → jury", badge: { txt: "180 → 14", tone: "muted" }, ms: 2100 },
          { kind: "agent", t: "R9 PM ⚔ Engineer debate", badge: { txt: "high", tone: "good" }, ms: 1400 },
        ] },
    ],
  },
];

/* ---- getters (the backend seam — swap bodies for fetch) ---- */

/** All chat threads. Swap for: fetch(`${API}/chat/threads`).then(r => r.json()) */
export async function getThreads(): Promise<ChatThread[]> {
  return THREADS;
}

/** One thread by id (falls back to the first). Swap for: fetch(`${API}/chat/threads/${id}`) */
export async function getThread(id?: string | null): Promise<ChatThread> {
  return THREADS.find((t) => t.id === id) || THREADS[0];
}

/** The provenance citation [n] on a thread's last answer (drives the citation drawer). */
export async function getCitation(threadId: string, n: number): Promise<Citation | undefined> {
  const t = THREADS.find((x) => x.id === threadId);
  if (!t) return undefined;
  let last: ChatMessage | undefined;
  t.messages.forEach((m) => { if (m.role === "assistant" && m.cites) last = m; });
  return last?.cites?.find((c) => c.n === n);
}

/** The last assistant answer's citations for the right-rail Provenance section. */
export function lastCitations(thread: ChatThread): Citation[] {
  let last: ChatMessage | undefined;
  thread.messages.forEach((m) => { if (m.role === "assistant" && m.cites) last = m; });
  return last?.cites || [];
}
