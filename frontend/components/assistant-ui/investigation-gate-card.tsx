"use client";

/* PRE-INVESTIGATION GATE — parked by route.ts `investigationScrapeGateResponse` for the
   `:command[investigation]` lane. Before the investigation runs, it asks the PM whether to ALSO
   pull in external web data (what people are saying online), then orchestrates the whole flow
   client-side:

     NO  → dispatch `:command[investigation-run] <query>` (runs the investigation directly).
     YES → collect an editable scrape SEARCH QUERY + pages/depth → run /webscrape/search +
           /start → open the live scrape panel → WATCH /webscrape/status until the scrape is
           terminal AND its data has been ingested into the workspace KG → dispatch
           `:command[investigation-run-ext] <query>` (runs the investigation WITH external data).

   Like the scrape config + the split question, the interactive form DOCKS above the composer
   (base.tsx <DockedQuestions/>) so EVERY AI→user question lives on the text bar, not stranded up
   the transcript where a streaming reply pushes it off screen. The tool part owns the COMMITTED
   record (what a reloaded thread renders) and hands the live form to the dock while it's open.
   It dispatches the follow-up turn via `aui.thread().append(...)` (the app's send-a-turn primitive). */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { useAui, useAuiState } from "@assistant-ui/react";
import {
  CheckIcon, GlobeIcon, LoaderIcon, PaperclipIcon, PanelRightOpenIcon, PlayIcon, SearchIcon,
  SparklesIcon, XIcon,
} from "lucide-react";
import { usePanel } from "@/components/aichat/panel-store";
import { useDockQuestion } from "@/components/aichat/dock-question-store";
import { Favicon, hostOf } from "@/components/assistant-ui/web-search-tool";
import { cn } from "@/lib/utils";
import {
  attachChatArtifact, attachChatPage, exportPageDraft, findExportedPage, listThreadFiles,
} from "@/lib/chatFiles";
import { readQuotaBlock } from "@/lib/scrapeWizard";
import {
  isLatestAssistantTurn,
  isPendingWizardMarker,
  persistWizardToolResult,
} from "@/lib/persist-wizard-result";

/** One file the user attached in this thread (GET /api/chat/threads/{tid}/files). */
type ThreadFile = {
  id: string; name: string; ext?: string; mime?: string; kind?: string; chars?: number;
  /** where an already-stored file came from (server-provided) */
  page_id?: string; draft_id?: string;
  /** set only on CLIENT-derived rows: a document the AI wrote in this thread that is not a file YET.
   *  Ticking one materializes it — see `materializeGenerated`. */
  generated?: { kind: "page" | "html"; draftId: string; title: string; icon?: string;
                markdown?: string; artifactId?: string };
};

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";

// EXACT backend values (see scrape-config-card.tsx): `med`, never "medium".
const DEPTHS = [
  { id: "low", label: "Quick", hint: "6 angles" },
  { id: "med", label: "Standard", hint: "20 angles" },
  { id: "high", label: "Deep", hint: "no cap" },
] as const;
const PAGES = [
  { id: 2, label: "2" },
  { id: 5, label: "5" },
  { id: 10, label: "10" },
  { id: "all" as const, label: "All" },
];
type Depth = (typeof DEPTHS)[number]["id"];
type Pages = (typeof PAGES)[number]["id"];

// how long to wait for the scrape + its KG ingest before investigating anyway (best-effort)
const MAX_WAIT_MS = 10 * 60 * 1000;
const POLL_MS = 2500;

type GateArgs = { query?: string };
type GateResult = {
  /** Exact durable-open marker emitted by the config-first route. */
  pending?: boolean;
  kind?: string;
  version?: number;
  /** A terminal transport/setup failure. Kept separate from `stopped`: stopped is a deliberate
   * user choice with an actionable connected-data path; an error must never look like that choice. */
  error?: string;
  /** `stopped` = the scrape ended without finishing (user pressed Stop, or another scrape replaced
   *  it). Deliberately NOT the same as `internal`: nothing was investigated, and the committed card
   *  offers the investigation as a choice rather than making it silently. */
  choice?: "internal" | "external" | "dismissed" | "stopped";
  external?: boolean;
  scrape_query?: string;
  note?: string;
  /** carried so the COMMITTED transcript card can re-open the live panel after the dock is gone */
  scrape_id?: string | null;
  seeds?: string[];
  /** The scrape is RUNNING and the investigation has not been dispatched yet. Committed the moment
   *  the scrape starts, so the gate's tool call is never result-less again — see the note on
   *  `startExternal`. The committed card resumes the watch from this. */
  watching?: boolean;
};

/* Dispatched-once guard, keyed by scrape id. The committed card re-mounts every time its thread is
   opened, and each mount would otherwise fire another investigation for the same scrape. Module
   scope (not state) precisely because it must survive that remount. */
const DISPATCHED = new Set<string>();
/* ...and a DURABLE copy of it. The in-memory Set dies with the page, and the committed card
   re-mounts and re-polls on every reload, thread switch and section navigation — so after a reload
   the guard was empty, the watch resumed, saw the scrape already finished, and dispatched the
   investigation AGAIN. Nothing was clicked. An investigation is minutes of model work, so a guard
   that forgets is not a guard; it has to outlive the page.

   Keyed by scrape id, so a genuinely NEW scrape (new id) still investigates, and a user who
   explicitly re-runs is unaffected — this only suppresses the AUTOMATIC dispatch for a scrape that
   already produced one. Bounded so it cannot grow without limit. */
const DISPATCH_KEY = "atmos.scrapeInvestigated";

function dispatchedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(DISPATCH_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function alreadyDispatched(id: string): boolean {
  return DISPATCHED.has(id) || dispatchedIds().includes(id);
}

function markDispatched(id: string): void {
  DISPATCHED.add(id);
  try {
    const next = dispatchedIds().filter((x) => x !== id);
    next.push(id);
    window.localStorage.setItem(DISPATCH_KEY, JSON.stringify(next.slice(-200)));
  } catch {
    /* private mode / quota — the in-memory Set still covers this page */
  }
}

/* The row of REAL website logos for the sites a scrape is touching, plus an explicit
   "open the live panel" affordance. Two jobs in one control:
     · item 1 — the sources under the message show each site's ACTUAL logo (via the same
       same-origin /api/favicon relay the rest of the chat uses), not a placeholder tile;
     · item 2 — closing the side panel used to be one-way. Clicking anywhere on the card
       re-opens it, so the live scrape is always one click away from the transcript.
   A missing run id is deliberately NOT reopenable. Passing `null` used to make the panel poll a
   process-wide "latest scrape" endpoint, which can show an unrelated run after reload. */
function ScrapeSourcesRow({
  seeds, query, scrapeId, label = "Show live progress",
}: {
  seeds: string[]; query: string; scrapeId: string | null; label?: string;
}) {
  const canOpen = typeof scrapeId === "string" && scrapeId.trim().length > 0;
  const hosts: string[] = [];
  for (const u of seeds) {
    const h = hostOf(u);
    if (h && !hosts.includes(h)) hosts.push(h);
  }
  return (
    <button
      type="button"
      className="aui-inv-gate-sources"
      disabled={!canOpen}
      onClick={() => {
        if (canOpen) usePanel.getState().openScrape(query, scrapeId, seeds);
      }}
      title={canOpen ? "Open the live scrape panel" : "This older scrape has no secure run ID"}
    >
      {hosts.length > 0 && (
        <span className="aui-sources-stack">
          {hosts.slice(0, 6).map((h) => (
            <span key={h} className="aui-sources-stack-item">
              <Favicon domain={h} size={16} />
            </span>
          ))}
        </span>
      )}
      {hosts.length > 0 && (
        <span className="aui-sources-count">
          {hosts.length} source{hosts.length === 1 ? "" : "s"}
        </span>
      )}
      <span className="aui-inv-gate-sources-open">
        <PanelRightOpenIcon className="size-3.5" /> {canOpen ? label : "Archived setup"}
      </span>
    </button>
  );
}

function Seg<T extends string | number>({
  options, value, onChange, disabled,
}: {
  options: readonly { id: T; label: string; hint?: string }[];
  value: T; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <div className="aui-scrape-seg" role="group">
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          disabled={disabled}
          aria-pressed={value === o.id}
          className={cn("aui-scrape-seg-btn", value === o.id && "is-on")}
          onClick={() => onChange(o.id)}
        >
          <span>{o.label}</span>
          {o.hint && <span className="aui-scrape-seg-hint">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ── THE FILE LIST IS FETCHED BEFORE THE CARD OPENS, NOT AFTER ────────────────────────────────────
 *
 * The gate asks two things — "include the files you already uploaded?" and "also pull in external web
 * data?" — and they used to arrive separately. The card mounted immediately with the web question,
 * `listThreadFiles` resolved a couple of seconds later, and the file list then appeared ABOVE it,
 * shoving the web question down the screen. A question that moves while you are reading it is worse
 * than a question that takes a moment to arrive: the user has already started answering the thing
 * that just jumped.
 *
 * So the whole card is composed before any of it is shown. This hook does the fetch, and the tool
 * part holds the dock closed until it settles — one mount, everything present, and the dock's
 * slide-in plays over the finished card instead of over an empty box that fills in afterwards.
 *
 * It ALWAYS settles. A thread with no real id yet (the runtime's `__LOCALID_` handle) has nothing to
 * look up; `listThreadFiles` swallows its own errors and returns []; and a request that simply never
 * comes back is capped, because a hung fetch must degrade to "no file picker" and never to "the
 * investigation can't be started". */
const FILES_TIMEOUT_MS = 6000;

function useThreadFiles(threadId: string, query: string) {
  const [state, setState] = useState<{ files: ThreadFile[]; picked: Set<string>; ready: boolean }>(
    { files: [], picked: new Set(), ready: false },
  );

  useEffect(() => {
    // No real thread id → nothing to fetch, and nothing to wait for.
    if (!threadId || threadId.startsWith("__LOCALID_")) {
      setState({ files: [], picked: new Set(), ready: true });
      return undefined;
    }
    let ok = true;
    const settle = (files: ThreadFile[]) => {
      if (!ok) return;
      /* PRE-TICK THE FILES ON THIS VERY TURN. `route.ts::withoutAttachments` rewrites each attachment
         envelope to `[attached: <name>]` before the query reaches us, so the query text names exactly
         the files the user attached to the message that opened this gate. They plainly meant those
         for this investigation — asking them to tick a box they just filled in is friction. Older
         files in the thread stay unticked, which is the actual question being asked. */
      const named = [...query.matchAll(/\[attached:\s*([^\]]+)\]/g)].map((m) => m[1]!.trim());
      const picked = new Set<string>(
        named.length
          ? files
              .filter((x) => named.some((n) => n && x.name.startsWith(n.replace(/\.{3}$/, ""))))
              .map((x) => x.id)
          : [],
      );
      setState({ files, picked, ready: true });
    };

    const cap = window.setTimeout(() => settle([]), FILES_TIMEOUT_MS);
    listThreadFiles(threadId)
      .then((f) => { window.clearTimeout(cap); settle(f); })
      .catch(() => { window.clearTimeout(cap); settle([]); });

    return () => { ok = false; window.clearTimeout(cap); };
  }, [threadId, query]);

  return state;
}

/** The thread this turn belongs to. `remoteId` is the persisted id the backend knows; the local
 *  handle is the fallback (and is what the file lookup correctly declines to use). */
/* ── DOCUMENTS THE AI WROTE IN THIS THREAD ───────────────────────────────────────────────────────
   The picker listed only files the USER uploaded, so a page or a web page the assistant had just
   written — often the most relevant thing in the conversation — could not be fed to the
   investigation at all.

   THEY ARE READ FROM THE TRANSCRIPT, not from the server, and that is forced: `draft_page` writes
   NOTHING by design (its whole safety property is that you can ask for ten revisions and there is
   never anything to clean up), so there is no row to list. The tool call itself is the only record,
   and the runtime already holds it — `result.markdown` for a page, `result.artifact_id` for a
   rendered document.

   NOTHING IS PERSISTED HERE. A draft the user does not tick stays exactly as unwritten as before;
   only ticking one materializes it (see `materializeGenerated`). */
function useGeneratedDocs(active: boolean): ThreadFile[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const msgs = useAuiState((s: any) => (active ? s.thread?.messages : undefined));
  return useMemo(() => {
    if (!active) return [];
    const out: ThreadFile[] = [];
    const seen = new Set<string>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const m of ((msgs ?? []) as any[])) {
      if (m?.role !== "assistant") continue;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const p of ((m.parts ?? []) as any[])) {
        if (p?.type !== "tool-call" || !p.toolCallId || !p.result?.ok) continue;
        if (seen.has(p.toolCallId)) continue;
        const title = String(p.result.title || "Untitled");
        if (p.toolName === "draft_page" && p.result.markdown) {
          seen.add(p.toolCallId);
          out.push({
            id: `gen:${p.toolCallId}`, name: `${title}.md`, ext: "md", mime: "text/markdown",
            kind: "page", chars: String(p.result.markdown).length,
            generated: { kind: "page", draftId: p.toolCallId, title,
                         icon: p.result.icon || "", markdown: String(p.result.markdown) },
          });
        } else if (
          (p.toolName === "render_html" || p.toolName === "build_report" ||
            p.toolName === "build_document" || p.toolName === "build_diagram") &&
          p.result.artifact_id
        ) {
          seen.add(p.toolCallId);
          out.push({
            id: `gen:${p.toolCallId}`, name: `${title}.html`, ext: "html", mime: "text/html",
            kind: "text", chars: Number(p.result.bytes) || 0,
            generated: { kind: "html", draftId: p.toolCallId, title,
                         artifactId: String(p.result.artifact_id) },
          });
        }
      }
    }
    // newest first — the thing they just asked for is the thing they mean
    return out.reverse();
  }, [active, msgs]);
}

/** Turn a ticked generated doc into a real, attachable file — and ONLY then.
 *
 *  IDEMPOTENT, because the server already keys both halves on the draft's tool-call id: exporting a
 *  page uses `pages.source_draft_id`, so a second export resolves to the same page, and the attach
 *  records `draft_id` so a file for that draft can be recognised on the next open. Ticking the same
 *  draft twice therefore reuses what exists instead of creating a second copy of one document.
 *
 *  Returns the storage id to hand the investigation, or "" — a failure here must lose the document,
 *  never the investigation. */
async function materializeGenerated(f: ThreadFile, threadId: string): Promise<string> {
  const g = f.generated;
  if (!g) return f.id;
  try {
    if (g.kind === "html") {
      const r = await attachChatArtifact({
        artifact_id: g.artifactId || "", thread_id: threadId, draft_id: g.draftId, title: g.title,
      });
      return (r && r.ok && r.id) ? String(r.id) : "";
    }
    // A PAGE: create it in Codex first (the user asked for it to be saved), then attach that page.
    // `findExportedPage` is what makes a re-tick reuse the page the earlier tick created.
    let pageId = "";
    const already = await findExportedPage(g.draftId).catch(() => null);
    if (already && already.id) pageId = String(already.id);
    if (!pageId) {
      const ex = await exportPageDraft({
        draft_id: g.draftId, title: g.title, icon: g.icon || "", markdown: g.markdown || "",
      });
      if (ex && ex.ok && ex.page && ex.page.id) pageId = String(ex.page.id);
    }
    if (!pageId) return "";
    const at = await attachChatPage(pageId, threadId, { draftId: g.draftId });
    return (at && at.ok && at.id) ? String(at.id) : "";
  } catch {
    return "";
  }
}

function useThreadId(): string {
  return useAuiState((s: any) => {
    const it = s.threads?.threadItems?.find((t: any) => t.id === s.threads?.mainThreadId);
    const id = String((it?.remoteId as string) || (it?.id as string) || "");
    return id.startsWith("__LOCALID_") ? "" : id;
  });
}

/* THE LIVE FORM — mounted once at the dock (keyed by tool-call id) so it keeps its own draft +
   async progress state while it runs. Owns all the orchestration; commits via `addResult`. */
export function InvestigationGateForm({
  query,
  addResult,
  files,
  initialPicked,
}: {
  query: string;
  /** Resolves true only after this exact gate decision is durable and reflected locally. */
  addResult: (r: GateResult) => Promise<boolean>;
  /** Resolved BEFORE this form is mounted (see `useThreadFiles`) so the card paints complete on its
   *  first frame instead of growing a file list two seconds in. */
  files: ThreadFile[];
  initialPicked: Set<string>;
}) {
  const aui = useAui();
  /* WHICH CONVERSATION THIS SCRAPE BELONGS TO. Sent on every scrape call so the server can key the
     job (and the pending wizard) to this thread. Without it a scrape started here and one started
     in another conversation share the server's single notion of "the" scrape — which is exactly how
     starting one abandoned the other and made this gate re-ask a question already answered. */
  const threadId = useThreadId();
  const openScrape = usePanel((s) => s.openScrape);

  const [expanded, setExpanded] = useState(false); // YES chosen → show scrape config
  const [scrapeQuery, setScrapeQuery] = useState(query);
  const [depth, setDepth] = useState<Depth>("med");
  const [pages, setPages] = useState<Pages>(5);
  const [phase, setPhase] = useState<"idle" | "searching" | "scraping" | "ingesting" | "launching">("idle");
  const [err, setErr] = useState<string | null>(null);
  // Kept in STATE, not as locals of startExternal: the progress card needs them to re-open the
  // side panel (item 2), and the committed result carries them so the frozen transcript card can
  // too, long after this form has unmounted.
  const [sid, setSid] = useState<string | null>(null);
  const [seeds, setSeeds] = useState<string[]>([]);
  /* ── FILES THE USER ALREADY UPLOADED IN THIS THREAD ────────────────────────────────────────
     Offered here, on the SAME card as the external-data question, and not on a card of its own:
     the composer dock is a strict singleton (`dock-question-store`), so a second question opened
     for the same turn would silently EVICT this one and the user would answer neither.

     The list arrives as a PROP, already resolved — the tool part fetches it and holds the dock shut
     until it settles, so this card has never existed in a half-drawn state. Only the ticks are local
     state, because those are the user's answer. An empty list renders nothing at all: a thread with
     no attachments must not grow an empty section. */
  const [picked, setPicked] = useState<Set<string>>(initialPicked);
  const toggleFile = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // Order follows the LIST the user is looking at, not Set insertion order, so the documents reach
  // the investigator in the order they appear on screen.
  /* THE TICKED DOCUMENTS, as storage ids the investigation can read.
     A generated doc has no id yet — this is the moment it becomes real: the page is created in Codex
     and attached, or the rendered document is attached directly. Deliberately at RUN time and only
     for what was ticked, so `draft_page`'s "writes nothing until you ask" property survives intact
     for every draft the user left alone.
     One that fails to materialize is DROPPED, not fatal: losing a document is recoverable, losing
     the investigation the user just asked for is not. */
  const pickedIds = async (): Promise<string[]> => {
    const chosen = files.filter((f) => picked.has(f.id));
    const out: string[] = [];
    for (const f of chosen) {
      if (!f.generated) { out.push(f.id); continue; }
      const id = await materializeGenerated(f, threadId);
      if (id) out.push(id);
    }
    return out;
  };

  const fired = useRef(false);
  // The scrape watcher is a plain async loop, so it OUTLIVES this component: switching threads
  // unmounts the form but the loop keeps polling and then calls `aui.thread().append(...)`, which
  // targets whatever thread is CURRENT — i.e. an abandoned gate would start an investigation inside
  // a conversation that never asked for one (and cancel that thread's own pending tool call, which
  // is what looked like "my new scrape got stopped"). This is the loop's kill switch.
  const alive = useRef(true);
  // RE-ARM IN THE BODY, not just clear in the cleanup. `reactStrictMode` is on, so in dev React
  // runs mount → cleanup → mount; a cleanup-only version leaves this false after the second mount
  // and silently disables everything below it — the gate would never dispatch anything at all.
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // dispatch the actual investigation turn (renders the "Investigation" chip + the RJR timeline).
  // NOTE on the duplicate-question bug: this appends a SECOND role:"user" message that re-states the
  // query so the backend (route.ts `lastUserText` + `parseCommand`) parses it into the
  // `investigation-run`/`investigation-run-ext` lane — the user already saw their question once, in
  // the bubble that produced this gate, so this dispatch must not render as a visible second copy of
  // it. `metadata.custom.hidden` rides through unchanged (role stays "user") and is read by the
  // transcript renderer (base.tsx `ThreadPrimitive.Messages`) to skip drawing this bubble.
  const runInvestigation = async (external: boolean) => {
    // NEVER dispatch from an unmounted gate — `append` has no thread of its own and would land the
    // turn in whatever conversation is open now. Losing an abandoned investigation is correct;
    // starting one in someone else's thread is not.
    if (!alive.current) return;
    const name = external ? "investigation-run-ext" : "investigation-run";
    // The chosen documents ride along as a second directive (see route.ts FILES_DIRECTIVE). The
    // backend reads their text BEFORE the graph and folds them into the result-cache key, so the
    // same question with a different document set is genuinely a different run.
    const ids = await pickedIds();
    if (!alive.current) return;              // materializing is async — re-check before dispatching
    const filesPart = ids.length ? `:files[${ids.join(",")}] ` : "";
    try {
      aui.thread().append({
        content: [{ type: "text", text: `:command[Investigation]{name=${name}} ${filesPart}${query}` }],
        runConfig: aui.composer().getState().runConfig,
        metadata: { custom: { hidden: true } },
      });
    } catch {
      /* if append is unavailable the frozen card still tells the user what happened */
    }
  };

  /* The scrape ended without delivering data (stopped, superseded, no sources, wouldn't start).
     ONE exit for all of them: commit a `stopped` result explaining what happened and start NOTHING.
     The frozen card then offers the internal investigation as an explicit one-click choice, so the
     turn is never a dead end and never silently becomes something the user didn't ask for. */
  const stopHere = async (
    note: string,
    seedsLocal: string[] = [],
    sidLocal: string | null = null,
  ): Promise<boolean> => {
    if (!alive.current) return false;  // an abandoned gate commits nothing, same rule as dispatching
    setPhase("idle");
    fired.current = false;
    return addResult({
      choice: "stopped", external: false, note,
      scrape_query: scrapeQuery, scrape_id: sidLocal, seeds: seedsLocal,
    });
  };

  const chooseInternal = async () => {
    if (fired.current) return;
    fired.current = true;
    if (await addResult({ choice: "internal", external: false })) {
      void runInvestigation(false);
    } else if (alive.current) {
      fired.current = false;
      setErr("Couldn’t save that choice. Please try again.");
    }
  };

  // YES → wait for the scrape + its KG ingest, then investigate WITH external data.
  // `sidLocal`/`seedsLocal` are passed in (not read from state) because the caller has just
  // computed them — a state setter in the same tick would not be visible here yet.
  const watchThenInvestigate = async (sidLocal: string | null, seedsLocal: string[]) => {
    const sid = sidLocal;
    const t0 = Date.now();
    setPhase("scraping");
    // force the KG ingest even if the SCRAPE_TO_KG flag is off (explicit=true) once terminal
    let forcedIngest = false;
    let lost = 0;                      // consecutive polls where the server showed us nothing
    while (Date.now() - t0 < MAX_WAIT_MS) {
      await sleep(POLL_MS);
      if (!alive.current) return;      // gate abandoned — stop polling, dispatch nothing
      let st: Record<string, unknown> = {};
      try {
        // Poll OUR run. Without the id this asked for "the" scrape and got whichever started last,
        // which is what made a second conversation's scrape look like this one being replaced.
        const qs = new URLSearchParams();
        if (sid) qs.set("scrape_id", sid);
        if (threadId) qs.set("thread_id", threadId);
        st = await fetch(`${API_BASE}/api/webscrape/status?${qs.toString()}`, {
          credentials: "include",
        }).then((r) => r.json());
      } catch {
        continue; // ride over a blip
      }
      if (!alive.current) return;      // the fetch is an await too — the gate may be gone by now
      // A concurrent scrape (another conversation) took the process-global slot, which means OURS
      // is no longer running. That is not a finished scrape — do NOT fall through and investigate,
      // or starting a scrape in one thread silently launches an investigation in another.
      if (sid && st.scrape_id && st.scrape_id !== sid) {
        await stopHere("Another web scrape replaced this one, so it didn't finish.",
                       seedsLocal ?? [], sidLocal ?? null);
        return;
      }
      const scrapeStatus = String(st.status || "");
      // STOP MEANS STOP. `stopped` is the user pressing Stop in the live panel (server sets it
      // before returning). It is TERMINAL but it is not SUCCESS, and the old code lumped the two
      // together as `status !== "running"` — so pressing Stop ingested the partial pages and
      // immediately launched the investigation, which is the opposite of what Stop means.
      if (scrapeStatus === "stopped") {
        await stopHere("You stopped the web scrape, so no investigation was started.",
                       seedsLocal ?? [], sidLocal ?? null);
        return;
      }
      const kg = (st.kg_ingest || {}) as Record<string, unknown>;
      const kgStatus = String(kg.status || "");
      // `idle` means the server can no longer attribute this scrape to us — the ownership check
      // FAILS CLOSED (server.py `_scrape_owned_by_caller`) and that branch omits `kg_ingest`
      // entirely. Waiting on a KG status that will never arrive burned the full 10-minute budget
      // before investigating. A couple of consecutive idles is enough to stop watching.
      if (!scrapeStatus || scrapeStatus === "idle") {
        lost += 1;
        if (lost >= 3) break;
        continue;
      }
      lost = 0;
      const scrapeTerminal = scrapeStatus !== "running";
      if (scrapeTerminal && !forcedIngest) {
        forcedIngest = true;
        setPhase("ingesting");
        try {
          const ingestQs = new URLSearchParams();
          if (sid) ingestQs.set("scrape_id", sid);
          if (threadId) ingestQs.set("thread_id", threadId);
          // Never omit the scope: a bare ingest endpoint is allowed to target the workspace's
          // newest run, which is not necessarily the scrape this gate just watched.
          if (ingestQs.has("scrape_id") && ingestQs.has("thread_id")) {
            await fetch(`${API_BASE}/api/webscrape/ingest?${ingestQs.toString()}`, {
              method: "POST",
              credentials: "include",
            });
          }
        } catch { /* best-effort */ }
      }
      if (scrapeTerminal && (kgStatus === "complete" || kgStatus === "error") && !kg.queued) break;
    }
    setPhase("launching");
    if (!(await addResult({
      choice: "external", external: true, scrape_query: scrapeQuery,
      scrape_id: sidLocal ?? null, seeds: seedsLocal ?? [],
    }))) return;
    void runInvestigation(true);
  };

  /* ADOPT AN ALREADY-RUNNING SCRAPE instead of silently dropping the external data.
     The gate's tool call is persisted with NO result while it is open, so a reload re-docks a
     FRESH form at "idle" and asks again. Pressing "Scrape & investigate" then hit the server's
     "a scrape is already running — stop it first" guard, and the old code treated that as a
     failure and quietly ran an INTERNAL-ONLY investigation — while the external scrape it was
     waiting for was still going. The user asked for external data and a scrape was in flight;
     the right move is to wait for THAT one.
     Deliberately NOT done on mount: a scrape running in a DIFFERENT conversation is none of this
     gate's business, and adopting it would turn an unasked question into a silent wait. This only
     fires after the user has explicitly chosen "yes". */
  const adoptRunning = async (): Promise<boolean> => {
    try {
      const st = await fetch(
        `${API_BASE}/api/webscrape/status?thread_id=${encodeURIComponent(threadId)}`,
        { credentials: "include" },
      ).then((r) => r.json());
      if (String(st?.status || "") !== "running") return false;
      const id = typeof st?.scrape_id === "string" && st.scrape_id.trim()
        ? st.scrape_id.trim()
        : null;
      // The panel never receives `null`: that used to be interpreted as "latest scrape", which
      // can surface an unrelated completed run. A same-thread scrape is only adoptable once its
      // exact server id is present.
      if (!id) return false;
      setSid(id);
      if (st?.query) setScrapeQuery(String(st.query));
      openScrape(String(st?.query || scrapeQuery || query), id, []);
      await watchThenInvestigate(id, []);
      return true;
    } catch {
      return false;
    }
  };

  const startExternal = async () => {
    if (fired.current) return;
    const q = (scrapeQuery || query).trim();
    if (!q) { setErr("Enter what to search the web for."); return; }
    if (!threadId) {
      setErr("This chat is still being saved. Please wait a moment, then start the web scrape.");
      return;
    }
    fired.current = true;
    setErr(null);
    setPhase("searching");
    try {
      const s = await fetch(`${API_BASE}/api/webscrape/search`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ query: q, intensity: depth, keywords: [], max_pages: pages, thread_id: threadId }),
      }).then((r) => r.json());
      const seeds: string[] = s?.public_urls ?? [];
      if ((!s?.ok && !s?.cached) || seeds.length === 0) {
        // NO SOURCES. This used to quietly start an internal-only investigation. Asking for web
        // data and getting an investigation you didn't ask for — with no scrape — is exactly the
        // silent hand-over the user objected to. Say what happened and let them press the button.
        setErr(null);
        await stopHere("No external sources were found for that search, so nothing was scraped.", seeds);
        return;
      }
      const started = await fetch(`${API_BASE}/api/webscrape/start`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ query: q, max_pages: pages, intensity: depth, match_keywords: [], public_urls: seeds, thread_id: threadId }),
      }).then((r) => r.json());
      if (!started?.ok) {
        /* OUT OF ALLOWANCE — checked FIRST, and it does not open the panel. The two lines below
           open the live-progress panel on the assumption that a refusal means "someone else's run
           has the slot, go watch it"; a quota refusal means NO run exists and none will, so a
           panel would sit there showing an idle scrape that is never going to start. The server's
           sentence already names the limit and when it resets, so it is carried verbatim into the
           frozen card, which then offers the internal-only investigation as an explicit choice. */
        const blocked = readQuotaBlock(started);
        if (blocked) {
          await stopHere(`${blocked.reason} Nothing was scraped.`, seeds);
          return;
        }
        // A scrape is ALREADY RUNNING (the common case after a reload) → wait for that one rather
        // than throwing away the external data the user just asked for.
        setSeeds(seeds);
        if (await adoptRunning()) return;
        // Genuinely couldn't start — and nothing is running to adopt. Do NOT fall through to an
        // investigation the user didn't ask for; report it and let them choose.
        await stopHere(started?.error || "The web scrape couldn't be started, so nothing was scraped.", seeds);
        return;
      }
      const startedId = typeof started?.scrape_id === "string" && started.scrape_id.trim()
        ? started.scrape_id.trim()
        : "";
      if (!startedId) {
        await stopHere("The scrape server did not return a run ID, so live progress was not opened.", seeds);
        return;
      }
      setSid(startedId);
      setSeeds(seeds);
      openScrape(q, startedId, seeds);
      /* COMMIT NOW, WATCH FROM THE PERSISTED CARD.
         The route parks a durable `{pending:true, kind:"investigation_scrape_config"}` marker so
         the dock can reopen after a reload. Committing a real choice (here: external + watching)
         replaces that marker; without it, leaving mid-scrape and returning would re-ask "also pull
         in external web data?" for a scrape already running. The COMMITTED card owns the watch and
         remounts whenever the thread is opened, so the watch RESUMES instead of dying with the form. */
      const committed = await addResult({
        choice: "external", external: true, watching: true,
        scrape_query: q, scrape_id: startedId, seeds,
      });
      if (!committed && alive.current) {
        // The scrape has started; do not let a second click race it. Keep the panel visible and
        // make the missing durable receipt explicit instead.
        setPhase("idle");
        setErr("The scrape started, but this setup could not be saved. Keep this chat open while it runs.");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Scrape setup failed";
      await stopHere(`${msg} — nothing was scraped.`, []);
    }
  };

  // ── running the scrape → concise progress (the live panel shows the detail) ──
  if (phase !== "idle") {
    const label = phase === "searching" ? "Finding external sources…"
      : phase === "scraping" ? "Scraping the web — I'll investigate the moment it lands…"
      : phase === "ingesting" ? "Adding what people are saying into your knowledge graph…"
      : "Starting the investigation…";
    return (
      <div className="aui-scrape-card aui-scrape-card--form">
        <div className="aui-scrape-head">
          <GlobeIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">External web data · <b>{scrapeQuery || query}</b></span>
        </div>
        <div className="aui-inv-gate-wait">
          <LoaderIcon className="size-3.5 animate-spin" /> {label}
        </div>
        {/* the sites, with their REAL logos — and the way back into the live panel once closed */}
        <ScrapeSourcesRow seeds={seeds} query={scrapeQuery || query} scrapeId={sid} />
      </div>
    );
  }

  // ── the gate itself ──────────────────────────────────────────────────────────
  return (
    <div className="aui-scrape-card aui-scrape-card--form">
      <div className="aui-scrape-head">
        <SparklesIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">Investigate · <b>{query}</b></span>
      </div>

      {/* The files already in this conversation. Shown ABOVE the web question because it is the
          cheaper, more certain source: the user put these here themselves. Rendered only when the
          thread actually has some. */}
      {!expanded && files.length > 0 && (
        <div className="aui-gate-files">
          <p className="aui-inv-gate-q aui-gate-files-q">
            {picked.size > 0 && picked.size === files.length
              ? files.length === 1
                ? "Reading this file as part of the investigation:"
                : "Reading these files as part of the investigation:"
              : `${files.length === 1 ? "There is a document" : `There are ${files.length} documents`} in this chat — include ${files.length === 1 ? "it" : "any of them"} in the investigation?`}
          </p>
          <ul className="aui-gate-filelist">
            {files.map((f) => {
              const on = picked.has(f.id);
              return (
                <li key={f.id}>
                  <button
                    type="button"
                    className={cn("aui-gate-file", on && "aui-gate-file--on")}
                    onClick={() => toggleFile(f.id)}
                    aria-pressed={on}
                  >
                    <span className={cn("aui-gate-file-box", on && "aui-gate-file-box--on")} aria-hidden="true">
                      {on ? <CheckIcon className="size-2.5" /> : null}
                    </span>
                    {/* A document the AI wrote is not an upload, and saying so matters: ticking it
                        also SAVES it to Codex, which is a side effect the user should see coming. */}
                    {f.generated
                      ? <SparklesIcon className="size-3 shrink-0 opacity-60" />
                      : <PaperclipIcon className="size-3 shrink-0 opacity-60" />}
                    <span className="aui-gate-file-name">{f.name}</span>
                    {f.generated ? (
                      <span className="aui-gate-file-meta">
                        {f.generated.kind === "html" ? "built here" : "written here"} · saves to Codex
                      </span>
                    ) : f.chars ? (
                      <span className="aui-gate-file-meta">{f.chars.toLocaleString()} chars</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {!expanded ? (
        <>
          <p className="aui-inv-gate-q">
            Also pull in <b>external web data</b> — what people are saying about this online — so the
            investigation sees the whole product picture?
          </p>
          <div className="aui-inv-gate-actions">
            <button type="button" className="aui-scrape-open" onClick={chooseInternal}>
              No, just my data
            </button>
            <button type="button" className="aui-scrape-start" onClick={() => setExpanded(true)}>
              <GlobeIcon className="size-3.5" /> Yes, add web data
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="aui-scrape-row">
            <span className="aui-scrape-label">Search the web for</span>
            <div className="aui-inv-gate-input">
              <SearchIcon className="size-3.5" />
              <input
                value={scrapeQuery}
                onChange={(e) => setScrapeQuery(e.target.value)}
                placeholder="e.g. Jiffy Shirts reviews"
                aria-label="Web search query"
              />
            </div>
          </div>
          <div className="aui-scrape-row">
            <span className="aui-scrape-label">Pages per site</span>
            <Seg options={PAGES} value={pages} onChange={setPages} />
          </div>
          <div className="aui-scrape-row">
            <span className="aui-scrape-label">Search depth</span>
            <Seg options={DEPTHS} value={depth} onChange={setDepth} />
          </div>
          {err && <div className="aui-scrape-err">{err}</div>}
          <div className="aui-scrape-foot">
            <button type="button" className="aui-inv-gate-back" onClick={() => setExpanded(false)}>
              <XIcon className="size-3" /> Back
            </button>
            <button type="button" className="aui-scrape-start" onClick={startExternal}>
              <PlayIcon className="size-3.5" /> Scrape &amp; investigate
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* THE RESUMING WATCH — rendered by the COMMITTED card while its scrape is still running.
   This is the piece that makes a scrape survive leaving the conversation. The watch used to live in
   the dock FORM, which unmounts the moment you switch threads: the run kept going server-side but
   nothing was waiting for it, and because the tool call still had no result the form re-docked and
   asked "also pull in external web data?" all over again. Now the result is committed as soon as
   the scrape starts and this component owns the wait. It re-mounts every time the thread is opened,
   so it simply picks the watch back up — and it polls by scrape_id, so two conversations watching
   two different runs never see each other's. */
function ExternalWatch({
  query, scrapeQuery, scrapeId, seeds, onSettled,
}: {
  query: string; scrapeQuery: string; scrapeId: string; seeds: string[];
  onSettled?: () => void;
}) {
  const aui = useAui();
  const threadId = useThreadId();
  const [phase, setPhase] =
    useState<"scraping" | "ingesting" | "launching" | "gaveup">("scraping");
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    // Already dispatched in this session (a remount, or the other tab) → show the done state and
    // do not fire a second investigation for the same scrape.
    if (alreadyDispatched(scrapeId)) { setPhase("launching"); return () => { alive.current = false; }; }
    // A persisted card must not revive into an unscoped watcher. A missing real thread id means
    // this browser has not restored the chat identity yet; waiting is safer than inspecting the
    // process-wide latest scrape and possibly launching an investigation from it.
    if (!threadId) { setPhase("gaveup"); return () => { alive.current = false; }; }
    setPhase("scraping");

    (async () => {
      const t0 = Date.now();
      let forcedIngest = false;
      let lost = 0;
      /* ONLY A LANDED SCRAPE MAY DISPATCH. The loop used to fall through to the dispatch from every
         exit, including two that mean "I have no evidence the data arrived": the server losing track
         of the scrape (idle x3, ~7.5s after mount), and the ten-minute timeout. A forgotten scrape id
         returns idle from the fail-closed ownership check, so a stale card opened in a fresh browser
         profile would launch a full investigation seconds after mount with nothing clicked. "I waited
         ten minutes" and "the server can no longer attribute this" are not "the data landed", and they
         are exactly the states where an automatic, expensive dispatch is least justified. */
      let landed = false;
      while (Date.now() - t0 < MAX_WAIT_MS) {
        await sleep(POLL_MS);
        if (!alive.current) return;                 // left the thread — the run continues, we stop watching
        let st: Record<string, unknown> = {};
        try {
          const qs = new URLSearchParams({ scrape_id: scrapeId, thread_id: threadId });
          st = await fetch(`${API_BASE}/api/webscrape/status?${qs.toString()}`, {
            credentials: "include",
          }).then((r) => r.json());
        } catch { continue; }
        if (!alive.current) return;
        const status = String(st.status || "");
        if (status === "stopped") return;           // the user stopped it; nothing to investigate
        const kg = (st.kg_ingest || {}) as Record<string, unknown>;
        const kgStatus = String(kg.status || "");
        if (!status || status === "idle") {
          lost += 1;
          if (lost >= 3) {                          // server can no longer attribute it to us
            if (alive.current) setPhase("gaveup");  // …so say so; never investigate on a guess
            return;
          }
          continue;
        }
        lost = 0;
        const terminal = status !== "running";
        if (terminal && !forcedIngest) {
          forcedIngest = true;
          setPhase("ingesting");
          try {
            const qs = new URLSearchParams({ scrape_id: scrapeId, thread_id: threadId });
            await fetch(`${API_BASE}/api/webscrape/ingest?${qs.toString()}`, {
              method: "POST",
              credentials: "include",
            });
          } catch { /* best-effort */ }
        }
        if (terminal && (kgStatus === "complete" || kgStatus === "error") && !kg.queued) {
          landed = true;
          break;
        }
      }
      if (!landed) {                                // the while-condition expired: ten minutes, no data
        if (alive.current) setPhase("gaveup");
        return;
      }
      // Marked BEFORE the append, so a reload mid-dispatch cannot double-fire.
      if (!alive.current || alreadyDispatched(scrapeId)) return;
      markDispatched(scrapeId);
      setPhase("launching");
      /* Clear the flag that makes this card re-mount its watcher. `watching` was written once at
         scrape start and never cleared, so the committed card spawned a fresh poll on every thread
         open, navigation and reload — forever. ORDER IS LOAD-BEARING: assistant-ui's tool-output
         write mutates only the LAST message, and this card stops being last the instant the append
         below lands, so committing afterwards writes to the wrong message and is silently lost. */
      try { onSettled?.(); } catch { /* the dispatch still proceeds */ }
      try {
        aui.thread().append({
          content: [{ type: "text", text: `:command[Investigation]{name=investigation-run-ext} ${query}` }],
          runConfig: aui.composer().getState().runConfig,
          metadata: { custom: { hidden: true } },
        });
      } catch { /* the card still records what happened */ }
    })();

    return () => { alive.current = false; };
  }, [scrapeId, query, threadId, aui]);

  /* A silent give-up used to leave "I'll investigate the moment it lands…" spinning forever, which
     is worse than the old behaviour: it promises something that is no longer going to happen. Say
     what actually happened instead. */
  const gaveUp = phase === "gaveup";
  const label = gaveUp
    ? "Lost track of this scrape, so I did not start an investigation on a guess."
    : phase === "ingesting"
      ? "Adding what people are saying into your knowledge graph…"
      : phase === "launching" ? "Starting the investigation…"
        : "Scraping the web — I'll investigate the moment it lands…";

  return (
    <div className="aui-scrape-card aui-scrape-card--extdone">
      <div className="aui-scrape-head">
        <GlobeIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          External web data · <b>{scrapeQuery || query}</b>
        </span>
      </div>
      <div className="aui-inv-gate-wait">
        {gaveUp ? null : <LoaderIcon className="size-3.5 animate-spin" />} {label}
      </div>
      <ScrapeSourcesRow seeds={seeds} query={scrapeQuery || query} scrapeId={scrapeId} />
    </div>
  );
}

/* The frozen card for a scrape that was STOPPED before it finished. Its one action dispatches the
   investigation on connected data only — an explicit choice, made by the user, after the fact. */
function StoppedGateCard({
  query, note, seeds, scrapeQuery, scrapeId,
}: {
  query: string;
  note?: string;
  seeds: string[];
  scrapeQuery: string;
  scrapeId: string | null;
}) {
  const aui = useAui();
  const [sent, setSent] = useState(false);
  const run = () => {
    if (sent) return;
    setSent(true);
    try {
      aui.thread().append({
        content: [{ type: "text", text: `:command[Investigation]{name=investigation-run} ${query}` }],
        runConfig: aui.composer().getState().runConfig,
        metadata: { custom: { hidden: true } },
      });
    } catch { /* the card still records what happened */ }
  };
  return (
    <div className="aui-scrape-card aui-scrape-card--extdone">
      <div className="aui-scrape-head">
        <XIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          Web scrape stopped · <b>{query}</b>
        </span>
      </div>
      <p className="aui-inv-gate-q">{note || "The web scrape was stopped, so no investigation was started."}</p>
      {seeds.length > 0 && (
        <ScrapeSourcesRow seeds={seeds} query={scrapeQuery} scrapeId={scrapeId} label="Open the scrape" />
      )}
      <div className="aui-inv-gate-actions">
        <button type="button" className="aui-scrape-open" onClick={run} disabled={sent}>
          {sent ? "Starting…" : "Investigate on my data"}
        </button>
      </div>
    </div>
  );
}

/* THE TOOL PART — owns the COMMITTED record (what a reloaded thread renders) and, while the
   question is still open, hands the live form to the dock above the composer instead of drawing
   it inline. A one-line marker keeps the transcript honest about what was asked. */
export const InvestigationScrapeConfigCard: ToolCallMessagePartComponent<GateArgs, GateResult> = ({
  toolCallId, args, result, status, isError, addResult,
}) => {
  const query = (args?.query || "").trim();
  const threadId = useThreadId();
  const isLatestTurn = useAuiState((s: unknown) => isLatestAssistantTurn(s));
  const openAsk = useDockQuestion((s) => s.open);
  const closeAsk = useDockQuestion((s) => s.close);
  const marker = isPendingWizardMarker(result, "investigation_scrape_config");
  const looksPending = !!result && typeof result === "object" && result.pending === true;
  // Keep the legacy no-result form usable during a rolling deploy, but apply the same latest-turn
  // boundary. A historical card must never take over the current composer's dock.
  const legacyPending = !result && status?.type !== "incomplete";
  const pending = isLatestTurn && (marker || legacyPending);

  // `addResult` is a fresh closure every render — keep it in a ref and hand the dock a STABLE
  // wrapper so the form isn't re-registered on every unrelated render. Persist a durable-marker
  // choice BEFORE changing the local UI part (same contract as scrape-config-card); the SDK's
  // addResult is void, and the form awaits Promise<boolean>.
  const addResultRef = useRef(addResult);
  addResultRef.current = addResult;
  const durableRef = useRef(marker);
  if (marker) durableRef.current = true;
  const commitContextRef = useRef({
    threadId,
    isLatestTurn,
    durable: durableRef.current,
  });
  commitContextRef.current = { threadId, isLatestTurn, durable: durableRef.current };
  const commit = useCallback(async (r: GateResult): Promise<boolean> => {
    let ctx = commitContextRef.current;
    if (!ctx.isLatestTurn) return false;
    if (ctx.durable) {
      try {
        await persistWizardToolResult({
          threadId: ctx.threadId,
          toolName: "investigation_scrape_config",
          toolCallId,
          result: r as Record<string, unknown>,
        });
      } catch {
        return false;
      }
    }
    // The network await above gives the user time to switch threads or send another turn.
    // In that case the durable record is already correct, but touching local state would be wrong.
    ctx = commitContextRef.current;
    if (!ctx.isLatestTurn) return false;
    addResultRef.current(r);
    return true;
  }, [toolCallId]);

  /* COMPOSE THE CARD, THEN OPEN IT. The attachment list is fetched HERE rather than inside the form
     so that the dock opens exactly once, with every question already on it. Opening first and
     filling in afterwards is what made the file list shove the web question down the screen a couple
     of seconds after the user had started reading it. `ready` is guaranteed to arrive (see
     `useThreadFiles`), so this can delay the card but never withhold it. */
  const { files, picked, ready } = useThreadFiles(pending ? threadId : "", query);
  /* ...plus the documents the AI WROTE in this thread. Merged here rather than inside the fetch
     because they come from the transcript, not the server — and de-duplicated against the stored
     files by `draft_id`, so a draft that was already exported and attached appears ONCE, as the real
     file, not twice as "the file" and "the draft". */
  const generated = useGeneratedDocs(!!pending);
  const allFiles = useMemo(() => {
    const have = new Set(files.map((f) => f.draft_id).filter(Boolean) as string[]);
    return [...files, ...generated.filter((g) => !have.has(g.generated!.draftId))];
  }, [files, generated]);
  useEffect(() => {
    if (!pending || !ready) return;
    openAsk({
      id: toolCallId,
      render: () => (
        <InvestigationGateForm
          key={toolCallId}
          query={query}
          addResult={commit}
          files={allFiles}
          initialPicked={picked}
        />
      ),
    });
    return () => closeAsk(toolCallId);
  }, [pending, ready, allFiles, picked, toolCallId, query, commit, openAsk, closeAsk]);

  // A marker only has authority while it is the active turn. It remains in historic transcript
  // storage deliberately, so show an honest inert receipt rather than reopening a stale wizard.
  if (looksPending && !marker) {
    return (
      <div className="aui-scrape-card aui-scrape-card--muted">
        <SparklesIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          This investigation setup is no longer active. Start a new investigation to configure it.
        </span>
      </div>
    );
  }
  if (marker && !pending) {
    return (
      <div className="aui-scrape-card aui-scrape-card--muted">
        <SparklesIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          This investigation setup is no longer active. Start a new investigation to configure it.
        </span>
      </div>
    );
  }

  // ── committed / frozen (a reloaded thread renders this) ──────────────────────
  // The durable open marker is truthy but NOT a user choice — never render it as
  // "Investigating on your connected data" or the dock never opens.
  if (result && !marker) {
    /* Like the standalone scrape wizard, SDK `output-error` becomes a truthy result object.
       It cannot be rendered as “Investigating on your connected data”: that promises work which
       never started and hides the actual interruption. */
    if (isError || result.error) {
      return (
        <div className="aui-scrape-card aui-scrape-card--err">
          <XIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {result.error || "The investigation setup was interrupted before it could open."}
          </span>
        </div>
      );
    }
    // STOPPED — the scrape ended without finishing. Nothing ran, and this says so plainly rather
    // than quietly investigating anyway. The button is the ONLY path from here, so the user is
    // never stuck with a dead card after pressing Stop.
    if (result.choice === "stopped") {
      return (
        <StoppedGateCard
          query={query}
          note={result.note}
          seeds={result.seeds ?? []}
          scrapeQuery={result.scrape_query || query}
          scrapeId={result.scrape_id ?? null}
        />
      );
    }
    const ext = result.external;
    // An EXTERNAL run keeps its way back into the scrape panel (item 2) — the dock form that
    // owned it is long gone by the time the answer lands, so without this the panel could only
    // ever be opened once. Rendered as a column so the sources row sits under the summary line.
    if (!ext) {
      return (
        <div className="aui-scrape-card aui-scrape-card--muted">
          <SparklesIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {result.note || <>Investigating <b>{query}</b> on your connected data</>}
          </span>
        </div>
      );
    }
    // `--extdone` is a BLOCK card (not the flex row `--done` uses) so the sources row can sit
    // under the summary line rather than being squeezed onto it.
    if (result.watching && result.scrape_id) {
      return (
        <ExternalWatch
          query={query}
          scrapeQuery={result.scrape_query || query}
          scrapeId={result.scrape_id}
          seeds={result.seeds ?? []}
          // retire the watcher on the RESULT, so a reload does not spawn a fresh poll forever
          onSettled={() => commit({ ...result, watching: false })}
        />
      );
    }
    return (
      <div className="aui-scrape-card aui-scrape-card--extdone">
        <div className="aui-scrape-head">
          <GlobeIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            Investigating <b>{query}</b> with external web data
            {result.scrape_query ? <> · scraped “{result.scrape_query}”</> : null}
          </span>
        </div>
        <ScrapeSourcesRow
          seeds={result.seeds ?? []}
          query={result.scrape_query || query}
          scrapeId={result.scrape_id ?? null}
          label="Open the scrape"
        />
      </div>
    );
  }

  // the runtime cancels a pending tool call when the user types a new message — quiet dismissal
  if (status?.type === "incomplete") {
    return <div className="aui-scrape-card aui-scrape-card--muted">Investigation setup dismissed.</div>;
  }

  // Still open — the form is at the dock. A one-line marker keeps the transcript honest, including
  // during the brief moment before the card is composed: pointing at options that are not on screen
  // yet would be the same "it says one thing and shows another" the staggered card had.
  return (
    <div className="aui-scrape-card aui-scrape-card--muted">
      {ready ? <SparklesIcon className="size-4 shrink-0" /> : <LoaderIcon className="size-4 shrink-0 animate-spin" />}
      <span className="min-w-0 flex-1 truncate">
        Investigate · <b>{query || "your question"}</b>
        {ready ? " — choose below." : " — getting your options ready…"}
      </span>
    </div>
  );
};
