"use client";

/* The AI-web-scraping CONFIG WIZARD — the card the `:command[ai webscraping]` lane parks in
   the thread. Nothing is scraped until the user presses Start.

   Why the card, and not a model tool call: this lane is a hand-written stream (route.ts
   webScrapeResponse), so there is no agent to pause. assistant-ui's human-in-the-loop
   (`humanTool`) would need @assistant-ui/next + its compiler, client-side tool registration
   and `sendAutomaticallyWhen` — none of which this app has, and an uncompiled humanTool()
   throws at runtime. A parked tool part whose UI owns the fetches is simpler and works today.

   The card calls /api/webscrape/search then /start itself, records the outcome with
   addResult() (which freezes it and persists into the thread), and opens the live panel.

   ── TWO CAPABILITIES ON TOP OF THAT ──────────────────────────────────────────────────────────
   1. SOURCE: "Search the web" (the original behaviour) or "I have URLs" — a paste box. In URL
      mode /search is never called; the pasted list IS the seed list, sent as `public_urls`, the
      field that has always meant "preset URLs, skip searching".
   2. WHAT TO EXTRACT: a plain-language instruction. When one is typed, the card asks the server
      to derive a field schema and shows it — name, type, description — BEFORE the run starts, so
      the user sees exactly what will be collected before anything is spent. Leave it blank and
      the flow is byte-for-byte the one that shipped: one screen, one Start button, no extra call.

   ⚠️ A PASTED URL IS UNTRUSTED INPUT. The client checks in lib/scrapeWizard are a typo-catcher and
   a way to name the offending line; the authority is the server's SSRF gate, which does real DNS.
   Nothing here skips it, and a server refusal is rendered per URL rather than as one dead end. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuiState, type ToolCallMessagePartComponent } from "@assistant-ui/react";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ClockIcon,
  GlobeIcon,
  LinkIcon,
  LoaderIcon,
  PlayIcon,
  PanelRightOpenIcon,
  SparklesIcon,
} from "lucide-react";
import { usePanel } from "@/components/aichat/panel-store";
import { useDockQuestion } from "@/components/aichat/dock-question-store";
import { cn } from "@/lib/utils";
import {
  EXTRACTION_EXAMPLES,
  acceptedUrls,
  humanizeFieldName,
  normalizeRejections,
  normalizeSchema,
  parseUrlList,
  readQuotaBlock,
  summariseQuota,
  type ExtractSchema,
  type UrlLine,
} from "@/lib/scrapeWizard";
import {
  isLatestAssistantTurn,
  isPendingWizardMarker,
  persistWizardToolResult,
} from "@/lib/persist-wizard-result";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";

// EXACT backend values. `med` — NOT "medium": ai_web_scraper INTENSITY_CAPS is
// {none:1, low:6, med:20, high:None} and an unrecognised string silently degrades to low.
// Angles = ai_web_scraper INTENSITY_CAPS; sites = INTENSITY_URL_CAPS (the seed budget, which is what
// actually decides how long a scrape runs at ~15-20s per page per site). Keep both in sync with those.
const DEPTHS = [
  { id: "low", label: "Quick", hint: "6 angles · 40 sites" },
  { id: "med", label: "Standard", hint: "20 angles · 120 sites" },
  { id: "high", label: "Deep", hint: "30+ angles · no cap" },
] as const;

// Pages PER SEED SITE (not a total). The backend clamps to 1..50 and maps "all" → 50.
const PAGES = [
  { id: 2, label: "2" },
  { id: 5, label: "5" },
  { id: 10, label: "10" },
  { id: "all" as const, label: "All" },
];

// Where the seed URLs come from. `search` is the default, so an untouched card behaves exactly as
// it always has — this row adds a choice, it does not change one.
const MODES = [
  { id: "search" as const, label: "Search the web" },
  { id: "urls" as const, label: "I have URLs" },
];

type Depth = (typeof DEPTHS)[number]["id"];
type Pages = (typeof PAGES)[number]["id"];
type Mode = (typeof MODES)[number]["id"];

type CfgArgs = { query?: string };
type CfgResult = {
  /** Exact durable-open marker emitted by the config-first chat route. This is a terminal tool
   * result for history purposes, but remains a live client-owned question until it is replaced. */
  pending?: boolean;
  kind?: string;
  version?: number;
  ok?: boolean;
  error?: string | null;
  scrape_id?: string | null;
  /** The chat that owns this run. Kept with the card so its summary is an auditable, scoped
   *  record rather than a pointer to whichever workspace scrape happened most recently. */
  thread_id?: string | null;
  intensity?: string;
  max_pages?: number | string;
  sources?: number;
  seeds?: string[];
  /** which source the seeds came from — absent on a record written before this existed */
  mode?: Mode;
  /** the plain-language ask, when the run was prompt-driven */
  prompt?: string;
  /** the schema that was previewed and confirmed, so the frozen card can say what it collected */
  schema?: ExtractSchema | null;
  /** URLs the SERVER refused, each with its own reason — kept in the record so the transcript
   *  still explains why 5 pasted URLs became 3 sources long after the form is gone */
  rejected?: { url: string; reason: string }[];
  /** set when the run was refused by the workspace's rolling scrape QUOTA rather than by a fault.
   *  Kept in the record so a reloaded thread still says "you were out of allowance", not the
   *  generic "the scrape could not start" that reads as something broken. */
  quota_blocked?: boolean;
  /** the allowance line that went with it — a fact, so it survives the form */
  quota_detail?: string;
};

/** The backend creates the durable thread on the user turn that opened this wizard. A local
 * placeholder is deliberately NOT a scrape scope: sending it would make the API fall back to its
 * legacy process-wide job and reopen somebody else's result. */
function useRemoteThreadId(): string {
  return useAuiState((s: any) => {
    const item = s.threads?.threadItems?.find((t: any) => t.id === s.threads?.mainThreadId);
    const id = String(item?.remoteId || item?.id || "");
    return id.startsWith("__LOCALID_") ? "" : id;
  });
}

/* ── A QUOTA REFUSAL IS NOT AN ERROR ───────────────────────────────────────────────────────────────
   Everything else that can stop a start here is a fault or a fixable mistake: no sources, a bad
   URL, a scrape already running. Those belong in the red box, because the answer is "change
   something and press Start again".

   Being out of allowance is categorically different. Nothing is broken, nothing the user can edit
   will help, and pressing Start again will fail identically until the window rolls — so rendering
   it in the same red box as a transient failure invites exactly the retry that cannot work. It gets
   its own treatment: the server's own sentence (which already names the limit and when it resets)
   plus the structured numbers underneath. */
function QuotaBlock({ reason, detail }: { reason: string; detail?: string }) {
  return (
    <div className="aui-scrape-quota" role="status">
      <div className="aui-scrape-quota-head">
        <ClockIcon className="size-3.5 shrink-0" />
        <span>Out of scrape allowance</span>
      </div>
      {/* VERBATIM. The backend composes this sentence specifically to be shown to a person and it
          already carries the limit and the reset time; paraphrasing it here would risk stating a
          different number from the one that was actually enforced. */}
      <p className="aui-scrape-quota-why">{reason}</p>
      {detail && <p className="aui-scrape-quota-sub">{detail}</p>}
    </div>
  );
}

function Seg<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: readonly { id: T; label: string; hint?: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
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

/* ── THE PASTED-URL LIST ──────────────────────────────────────────────────────────────────────────
   One row per URL with its own verdict. A form-level "some URLs are invalid" is exactly the error
   this list exists to replace: with five pasted lines it tells the user nothing about which one to
   fix. Every row therefore carries its OWN reason, whether it came from the client parse (a typo, a
   `ftp:` scheme, a duplicate) or from the server's refusal after Start. */
function UrlList({ lines }: { lines: UrlLine[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="aui-scrape-urls">
      {lines.map((l, i) => {
        const bad = !l.ok || !!l.serverError;
        const reason = l.serverError || l.note;
        return (
          <li
            key={`${i}-${l.raw}`}
            className={cn("aui-scrape-url", bad && "aui-scrape-url--bad")}
          >
            <span className="aui-scrape-url-ico" aria-hidden="true">
              {bad ? <AlertCircleIcon className="size-3" /> : <CheckIcon className="size-3" />}
            </span>
            <span className="aui-scrape-url-text" title={l.url || l.raw}>
              {l.raw}
            </span>
            {reason && <span className="aui-scrape-url-why">{reason}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/* ── THE FIELD PREVIEW ────────────────────────────────────────────────────────────────────────────
   The params-preview step: the user reads the exact field list the run will collect, then confirms
   or goes back and rewords. Shown only when an extraction instruction was typed. */
function SchemaPreview({ schema }: { schema: ExtractSchema }) {
  return (
    <div className="aui-scrape-schema">
      <div className="aui-scrape-schema-head">
        <span className="aui-scrape-schema-item">{humanizeFieldName(schema.item_name)}</span>
        <span className="aui-scrape-schema-n">
          {schema.fields.length} field{schema.fields.length === 1 ? "" : "s"}
        </span>
      </div>
      <ul className="aui-scrape-schema-list">
        {schema.fields.map((f) => (
          <li key={f.name} className="aui-scrape-schema-row">
            <span className="aui-scrape-schema-name">{f.name}</span>
            {f.type && <span className="aui-scrape-schema-type">{f.type}</span>}
            {f.description && <span className="aui-scrape-schema-desc">{f.description}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* THE LIVE FORM. Split out of the card so it can be rendered at the DOCK (directly above
   the composer) while the tool part itself stays in the thread holding the committed
   answer. It owns its own draft state, so it is mounted exactly once — the dock keys it
   by tool-call id, which resets the draft when a new scrape is asked for. */
export function ScrapeConfigForm({
  query,
  addResult,
  className,
}: {
  query: string;
  /** Resolves true only after this exact wizard choice is durable and reflected locally. */
  addResult: (result: CfgResult) => Promise<boolean>;
  className?: string;
}) {
  const threadId = useRemoteThreadId();
  const [mode, setMode] = useState<Mode>("search");
  const [depth, setDepth] = useState<Depth>("med");
  const [pages, setPages] = useState<Pages>(5);
  const [urlText, setUrlText] = useState("");
  const [prompt, setPrompt] = useState("");
  // "setup" is the whole card when nothing is typed into the extraction box; "schema" is the
  // confirm-what-will-be-collected step and is only ever reached from a non-empty instruction.
  const [step, setStep] = useState<"setup" | "schema">("setup");
  const [schema, setSchema] = useState<ExtractSchema | null>(null);
  // Set when the server could derive nothing (or has no /schema route at all). Held SEPARATELY from
  // `err`: it is not a failure of the scrape, it is "I can't show you the fields first" — and the
  // run is still perfectly startable, so it must not read as a dead end.
  const [schemaNote, setSchemaNote] = useState<string | null>(null);
  const [deriving, setDeriving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Held SEPARATELY from `err` for the reason QuotaBlock exists: this is not a fault and retrying
  // will not clear it, so it must not render as one.
  const [quota, setQuota] = useState<{ reason: string; detail?: string } | null>(null);
  // Per-URL server refusals, merged into the parsed list for display.
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  // reactStrictMode double-invokes in dev and lib/apiFetch only dedupes GETs — latch so a
  // double click (or a double effect) can never fire two /start POSTs.
  const fired = useRef(false);

  const openPanel = usePanel((s) => s.openScrape);

  const parsed = useMemo(() => parseUrlList(urlText), [urlText]);
  const lines = useMemo<UrlLine[]>(
    () => parsed.map((l) => (l.url && serverErrors[l.url] ? { ...l, serverError: serverErrors[l.url] } : l)),
    [parsed, serverErrors],
  );
  const urls = useMemo(() => acceptedUrls(parsed), [parsed]);
  const badCount = parsed.filter((l) => !l.ok).length;
  const ask = prompt.trim();

  /* ⚠️ EDITING THE ASK INVALIDATES THE PREVIEW. A schema derived from the OLD wording is no longer
     what this card is promising, and two bad things follow from keeping it: the user could Back →
     reword → Start and get the fields they were shown for a sentence they no longer have, or Back →
     CLEAR the box and ship an `extract_schema` with no ask behind it at all. So any keystroke drops
     it and the preview has to be earned again — it costs one cheap call and it is the one thing
     this step is for. */
  const editAsk = (v: string) => {
    setPrompt(v);
    setSchema(null);
    setSchemaNote(null);
  };

  /* Derive the field schema. A missing route (404/405) is NOT an error the user caused, and is the
     shape a server that predates prompt extraction returns — so it is reported as "can't preview
     here" with the run still startable, never as a failure. What must NOT happen is starting a
     prompt-driven run silently against a server that will ignore the prompt: that is why this step
     exists at all, and why its outcome is always stated. */
  const derive = async () => {
    setDeriving(true);
    setErr(null);
    setSchemaNote(null);
    try {
      const r = await fetch(`${API_BASE}/api/webscrape/schema`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ prompt: ask, query, thread_id: threadId }),
      });
      if (r.status === 404 || r.status === 405) {
        setSchema(null);
        setSchemaNote(
          "This server can't preview the fields yet — it will scrape with the default extraction.",
        );
      } else {
        const j = await r.json().catch(() => null);
        const s = normalizeSchema(j);
        /* ⚠️ `supported:false` MEANS THE SCHEMA WOULD BE ACCEPTED AND IGNORED. The server probes its
           own scraper's signature for whether this build can carry a pinned schema down to every
           page; a build that cannot would take the field list, extract normally, and report
           success — the silent-success shape this whole surface exists to remove. So a schema that
           cannot be applied is NOT previewed as though it will be: it degrades to the same honest
           note as no schema at all. Only `false` triggers this, never a missing key — a server that
           predates the flag is not making a claim either way. */
        const unsupported =
          j && typeof j === "object" && (j as { supported?: boolean }).supported === false;
        if (s && !unsupported) {
          setSchema(s);
        } else if (unsupported) {
          setSchema(null);
          setSchemaNote(
            "This server can’t pin a custom field list yet, so it will scrape with the default extraction.",
          );
        } else {
          setSchema(null);
          setSchemaNote(
            (j && typeof j === "object" && typeof (j as { error?: string }).error === "string"
              ? (j as { error: string }).error
              : "") ||
              "Couldn't turn that into a field list. Reword it, or start anyway and the page will be read normally.",
          );
        }
      }
    } catch {
      setSchema(null);
      setSchemaNote(
        "Couldn't reach the server to preview the fields — you can start anyway and it will be read normally.",
      );
    }
    setDeriving(false);
    setStep("schema");
  };

  const start = async () => {
    if (fired.current) return;
    // A web scrape must be tied to the conversation that requested it. Waiting a beat for a
    // brand-new chat to receive its real remote id is safer than silently starting a process-wide
    // scrape whose panel can resolve to an unrelated historical result.
    if (!threadId) {
      setErr("This chat is still being saved. Please wait a moment, then start the scrape.");
      return;
    }
    fired.current = true;
    setBusy(true);
    setErr(null);
    setQuota(null);
    setServerErrors({});
    try {
      let seeds: string[];

      if (mode === "urls") {
        // NO /search. The pasted list IS the seed list — searching would replace the user's own
        // sources with ones we chose, which is the opposite of what they asked for.
        seeds = urls;
        if (seeds.length === 0) {
          const msg = "Add at least one URL to scrape.";
          setErr(msg);
          fired.current = false;
          setBusy(false);
          return;
        }
      } else {
        const s = await fetch(`${API_BASE}/api/webscrape/search`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            query,
            intensity: depth,
            keywords: [],
            max_pages: pages,
            thread_id: threadId,
          }),
        }).then((r) => r.json());

        seeds = s?.public_urls ?? [];
        if ((!s?.ok && !s?.cached) || seeds.length === 0) {
          const msg = s?.error || `No scrapeable public sources found for “${query}”.`;
          setErr(msg);
          fired.current = false;
          setBusy(false);
          await addResult({ ok: false, error: msg });
          return;
        }
      }

      const started = await fetch(`${API_BASE}/api/webscrape/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          query,
          max_pages: pages,
          intensity: depth,
          match_keywords: [],
          public_urls: seeds,
          thread_id: threadId,
          // Additive, and ignored by a backend that doesn't know them (pydantic drops unknown
          // fields). `manual_urls` lets the server tell a user-pasted list apart from a searched
          // one — which is what lets it report a per-URL refusal instead of just starting short.
          ...(mode === "urls" ? { manual_urls: seeds } : {}),
          ...(ask ? { extraction_prompt: ask } : {}),
          ...(schema ? { extract_schema: schema } : {}),
        }),
      }).then((r) => r.json());

      const rejected = normalizeRejections(started, seeds);

      /* OUT OF ALLOWANCE — handled BEFORE the generic failure path, because that path's whole
         shape is wrong here. It marks the offending lines and deliberately leaves the card
         unfrozen so the user can fix them and press Start again; there is nothing to fix here and
         Start cannot succeed until the window rolls, which is hours away. So this one DOES commit:
         the transcript keeps an honest "refused — out of allowance", and asking again is a fresh
         `/ai-webscraping` command rather than a button that is guaranteed to fail. */
      const blocked = readQuotaBlock(started);
      if (blocked) {
        const s = summariseQuota(blocked.quota);
        // `head` only, never `sub` — `sub` restates the reset, which the server's sentence above
        // has already said in better words.
        const detail = s && s.tone === "blocked" ? s.head : undefined;
        setQuota({ reason: blocked.reason, detail });
        setStep("setup");
        setBusy(false);
        await addResult({ ok: false, error: blocked.reason, quota_blocked: true, quota_detail: detail });
        return;
      }

      if (!started?.ok) {
        // Name the lines, not the form. A server that refused specific URLs gets those URLs
        // marked; only a failure with no URL attached falls back to a message about the run.
        if (rejected.length > 0) {
          setServerErrors(Object.fromEntries(rejected.map((r) => [r.url, r.reason])));
          // …and go back to where that list IS. Saying "see below" on the field-preview step, which
          // has no URL list on it, points the user at nothing.
          setStep("setup");
        }
        const msg =
          started?.error ||
          (rejected.length > 0
            ? `The server refused ${rejected.length} of the ${seeds.length} URL${seeds.length === 1 ? "" : "s"} — see below.`
            : "The scrape could not start.");
        setErr(msg);
        fired.current = false;
        setBusy(false);
        // A refusal that named the offending URLs is not a dead end — the user can fix the list and
        // press Start again — so the tool part is only frozen when there is nothing left to fix.
        if (rejected.length === 0) await addResult({ ok: false, error: msg });
        return;
      }

      // Never open the panel with `null`: the old panel implementation interpreted that as
      // "show the latest scrape", which is how a new Jiffy request displayed an old low/2-page
      // run. A successful /start is only actionable when it gives this client a concrete run id.
      const scrapeId =
        typeof started?.scrape_id === "string" && started.scrape_id.trim()
          ? started.scrape_id.trim()
          : "";
      if (!scrapeId) {
        const msg = "The scrape server did not return a run ID, so live progress was not opened. Please start it again.";
        setErr(msg);
        fired.current = false;
        setBusy(false);
        await addResult({ ok: false, error: msg, thread_id: threadId });
        return;
      }

      // The server is the authority for aliases and caps (`all` becomes the configured maximum,
      // and only `med` is a valid Standard depth). Preserve its echoed values in the completed
      // card so the summary can never claim 5/Standard while the worker received 2/Quick.
      const acceptedPages =
        typeof started?.max_pages === "number" || typeof started?.max_pages === "string"
          ? started.max_pages
          : pages;
      const acceptedIntensity =
        typeof started?.intensity === "string" && started.intensity.trim()
          ? started.intensity.trim()
          : depth;
      const used = Math.max(0, seeds.length - rejected.length);
      const committed = await addResult({
        ok: true,
        error: null,
        scrape_id: scrapeId,
        thread_id: threadId,
        intensity: acceptedIntensity,
        max_pages: acceptedPages,
        sources: mode === "urls" ? used : seeds.length,
        seeds: seeds.slice(0, 60),
        mode,
        ...(ask ? { prompt: ask } : {}),
        ...(schema ? { schema } : {}),
        ...(rejected.length > 0 ? { rejected } : {}),
      });
      openPanel(query, scrapeId, seeds);
      if (!committed) {
        // The worker is already running, so hide neither the real panel nor the fact that the
        // durable chat receipt failed. Keep the latch armed: retrying Start would create a second
        // scrape while the first one is still live.
        setBusy(false);
        setErr("The scrape started, but its setup could not be saved. Keep this chat open while it runs.");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "The scrape could not start.";
      setErr(msg);
      fired.current = false;
      setBusy(false);
    }
  };

  // ── the field-preview step ───────────────────────────────────────────────────
  if (step === "schema") {
    return (
      <div className={cn("aui-scrape-card aui-scrape-card--form", className)}>
        <div className="aui-scrape-head">
          <SparklesIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {schema ? "Fields this scrape will collect" : "What to extract"}
          </span>
        </div>

        <p className="aui-scrape-ask">“{ask}”</p>

        {schema ? (
          <SchemaPreview schema={schema} />
        ) : (
          <div className="aui-scrape-warn">{schemaNote}</div>
        )}

        {quota && <QuotaBlock reason={quota.reason} detail={quota.detail} />}
        {err && <div className="aui-scrape-err">{err}</div>}

        <div className="aui-scrape-foot">
          <button
            type="button"
            className="aui-scrape-back"
            onClick={() => setStep("setup")}
            disabled={busy}
          >
            <ArrowLeftIcon className="size-3" /> Back
          </button>
          <button type="button" className="aui-scrape-start" onClick={start} disabled={busy}>
            {busy ? (
              <>
                <LoaderIcon className="size-3.5 animate-spin" />{" "}
                {mode === "urls" ? "Starting…" : "Finding sources…"}
              </>
            ) : (
              <>
                <PlayIcon className="size-3.5" /> {schema ? "Start scrape" : "Start anyway"}
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  // ── the setup step ───────────────────────────────────────────────────────────
  const primaryLabel = ask ? "Preview fields" : "Start scrape";
  const working = busy || deriving;

  return (
    <div className={cn("aui-scrape-card aui-scrape-card--form", className)}>
      <div className="aui-scrape-head">
        <GlobeIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          AI web scrape · <b>{query || "your topic"}</b>
        </span>
      </div>

      <div className="aui-scrape-row">
        <span className="aui-scrape-label">Sources</span>
        <Seg options={MODES} value={mode} onChange={setMode} disabled={working} />
      </div>

      {mode === "urls" ? (
        <div className="aui-scrape-row aui-scrape-row--stack">
          <span className="aui-scrape-label">URLs to scrape</span>
          <div className="aui-scrape-field">
            <textarea
              className="aui-scrape-ta"
              rows={3}
              value={urlText}
              disabled={working}
              onChange={(e) => setUrlText(e.target.value)}
              placeholder={"https://example.com/pricing\nhttps://example.com/careers"}
              aria-label="URLs to scrape, one per line"
              spellCheck={false}
            />
            <UrlList lines={lines} />
            {urls.length > 0 && (
              <div className="aui-scrape-hint">
                {urls.length} URL{urls.length === 1 ? "" : "s"} ready
                {badCount > 0 ? ` · ${badCount} skipped` : ""} · each is checked by the server
                before it is fetched
              </div>
            )}
          </div>
        </div>
      ) : null}

      <div className="aui-scrape-row">
        <span className="aui-scrape-label">Pages per site</span>
        <Seg options={PAGES} value={pages} onChange={setPages} disabled={working} />
      </div>

      {/* Depth only means anything when we are the one finding the sites. With a pasted list there
          is nothing to search, so showing a search-breadth control would be a lie. */}
      {mode === "search" && (
        <div className="aui-scrape-row">
          <span className="aui-scrape-label">Search depth</span>
          <Seg options={DEPTHS} value={depth} onChange={setDepth} disabled={working} />
        </div>
      )}

      <div className="aui-scrape-row aui-scrape-row--stack">
        <span className="aui-scrape-label">
          What to extract
          <span className="aui-scrape-label-opt">optional</span>
        </span>
        <div className="aui-scrape-field">
          <textarea
            className="aui-scrape-ta"
            rows={2}
            value={prompt}
            disabled={working}
            onChange={(e) => editAsk(e.target.value)}
            placeholder="Leave blank to pull out the usual — reviews, ratings and key points."
            aria-label="What to extract from each page"
          />
          <div className="aui-scrape-examples">
            {EXTRACTION_EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                className="aui-scrape-example"
                disabled={working}
                onClick={() => editAsk(ex)}
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      </div>

      {quota && <QuotaBlock reason={quota.reason} detail={quota.detail} />}
      {err && <div className="aui-scrape-err">{err}</div>}

      <div className="aui-scrape-foot">
        <span className="aui-scrape-note">
          {!threadId
            ? "Saving this chat before a thread-scoped scrape can start…"
            : mode === "urls"
            ? "Only public pages are fetched — every URL is checked server-side first."
            : "Public sources only — API-gated platforms are skipped automatically."}
        </span>
        <button
          type="button"
          className="aui-scrape-start"
          onClick={ask ? derive : start}
          disabled={working || !threadId || (mode === "urls" && urls.length === 0)}
        >
          {deriving ? (
            <>
              <LoaderIcon className="size-3.5 animate-spin" /> Working out the fields…
            </>
          ) : busy ? (
            <>
              <LoaderIcon className="size-3.5 animate-spin" />{" "}
              {mode === "urls" ? "Starting…" : "Finding sources…"}
            </>
          ) : ask ? (
            <>
              {primaryLabel} <ArrowRightIcon className="size-3.5" />
            </>
          ) : (
            <>
              <PlayIcon className="size-3.5" /> {primaryLabel}
            </>
          )}
        </button>
      </div>
    </div>
  );
}

/* THE TOOL PART. It owns the COMMITTED record (what a reloaded thread renders) and, while
   the question is still open, hands it to the dock above the composer instead of drawing
   it here — a question you are meant to answer belongs next to the thing you answer with,
   not stranded up the transcript where a streaming reply can push it off screen. */
export const ScrapeConfigCard: ToolCallMessagePartComponent<CfgArgs, CfgResult> = ({
  toolCallId,
  args,
  result,
  status,
  isError,
  addResult,
}) => {
  const query = (args?.query || "").trim();
  const threadId = useRemoteThreadId();
  const isLatestTurn = useAuiState((s: unknown) => isLatestAssistantTurn(s));
  const openPanel = usePanel((s) => s.openScrape);
  const openAsk = useDockQuestion((s) => s.open);
  const closeAsk = useDockQuestion((s) => s.close);
  const marker = isPendingWizardMarker(result, "web_scrape_config");
  const looksPending = !!result && typeof result === "object" && result.pending === true;
  // Keep the legacy no-result form usable during a rolling deploy, but apply the same latest-turn
  // boundary. A historical card must never take over the current composer's dock.
  const legacyPending = !result && status?.type !== "incomplete";
  const pending = isLatestTurn && (marker || legacyPending);

  // `addResult` is a fresh closure every render, so it can't be an effect dependency
  // without re-docking on every keystroke elsewhere in the app. Keep it in a ref and hand
  // the store a STABLE wrapper — the dock always calls through to the current one. The wrapper
  // persists a durable-marker choice BEFORE changing the local UI part, then rechecks that this
  // is still the newest assistant turn; `addResult()` otherwise targets the current last message.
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
  const commit = useCallback(async (r: CfgResult): Promise<boolean> => {
    let ctx = commitContextRef.current;
    if (!ctx.isLatestTurn) return false;
    if (ctx.durable) {
      try {
        await persistWizardToolResult({
          threadId: ctx.threadId,
          toolName: "web_scrape_config",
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

  useEffect(() => {
    if (!pending) return;
    openAsk({
      id: toolCallId,
      render: () => <ScrapeConfigForm key={toolCallId} query={query} addResult={commit} />,
    });
    return () => closeAsk(toolCallId);
  }, [pending, toolCallId, query, commit, openAsk, closeAsk]);

  // A marker only has authority while it is the active turn. It remains in historic transcript
  // storage deliberately, so show an honest inert receipt rather than reopening a stale wizard.
  if (looksPending && !marker) {
    return (
      <div className="aui-scrape-card aui-scrape-card--muted">
        <GlobeIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">This scrape setup is no longer active. Start a new AI web scrape to configure it.</span>
      </div>
    );
  }
  if (marker && !pending) {
    return (
      <div className="aui-scrape-card aui-scrape-card--muted">
        <GlobeIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">This scrape setup is no longer active. Start a new AI web scrape to configure it.</span>
      </div>
    );
  }

  // ── committed: this is what a reloaded thread renders ────────────────────────
  if (result && !marker) {
    const depthLabel =
      DEPTHS.find((d) => d.id === result.intensity)?.label ?? result.intensity ?? "Standard";
    /* An SDK `output-error` is converted to a truthy `{ error }` result. Do not mistake that
       transport-level error for the browser having successfully started a scrape: doing so used
       to paint the generic “Scraping … 5 pages/site” receipt with no wizard and no run ID. */
    const failed = isError || result.ok === false || !!result.error;
    if (failed) {
      /* A refusal for ALLOWANCE keeps its own shape in the transcript too, and loses the "Open
         panel" button with it: there is no run to open, and offering a live-progress panel for a
         scrape that was never started is the confident-looking-nothing this whole surface avoids. */
      if (result.quota_blocked) {
        return (
          <div className="aui-scrape-card aui-scrape-card--donex">
            <QuotaBlock
              reason={result.error || "This workspace has used up its web-scrape allowance for now."}
              detail={result.quota_detail}
            />
          </div>
        );
      }
      return (
        <div className="aui-scrape-card aui-scrape-card--err">
          <GlobeIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {result.error || "The scrape could not start."}
          </span>
        </div>
      );
    }
    const scrapeId = typeof result.scrape_id === "string" && result.scrape_id.trim()
      ? result.scrape_id.trim()
      : "";
    const canOpenProgress = !!scrapeId;
    const fromUrls = result.mode === "urls";
    const rejected = result.rejected ?? [];
    // A record written before these fields existed has none of them, so every extra line below is
    // conditional and the old one-line card is byte-for-byte unchanged.
    const extras = !!result.prompt || rejected.length > 0;
    const summaryRow = (
      <>
        {fromUrls ? (
          <LinkIcon className="size-4 shrink-0" />
        ) : (
          <GlobeIcon className="size-4 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate">
          Scraping <b>{query}</b> · {String(result.max_pages ?? 5)} pages/site
          {fromUrls ? "" : ` · ${depthLabel}`}
          {result.sources
            ? ` · ${result.sources} ${fromUrls ? "URL" : "source"}${result.sources === 1 ? "" : "s"}`
            : ""}
        </span>
        {canOpenProgress ? (
          <button
            type="button"
            className="aui-scrape-open"
            onClick={() => openPanel(query, scrapeId, result.seeds ?? [])}
          >
            <PanelRightOpenIcon className="size-3.5" /> Show live progress
          </button>
        ) : (
          <span className="aui-scrape-open" title="Older scrape records without a run ID cannot be reopened safely.">
            Archived setup
          </span>
        )}
      </>
    );

    // The original single-row card, untouched, whenever there is nothing extra to say.
    if (!extras) {
      return <div className="aui-scrape-card aui-scrape-card--done">{summaryRow}</div>;
    }

    return (
      <div className="aui-scrape-card aui-scrape-card--donex">
        <div className="aui-scrape-head">{summaryRow}</div>

        {result.prompt && (
          <div className="aui-scrape-donerow">
            <SparklesIcon className="size-3 shrink-0" />
            <span className="min-w-0">
              Extracting <b>{humanizeFieldName(result.schema?.item_name || "items")}</b>
              {result.schema?.fields?.length
                ? ` · ${result.schema.fields.map((f) => f.name).join(", ")}`
                : ` · “${result.prompt}”`}
            </span>
          </div>
        )}

        {/* The refusals outlive the form: a run that started with 3 of 5 pasted URLs must keep
            saying which two were dropped and why, long after the input is gone. */}
        {rejected.length > 0 && (
          <div className="aui-scrape-donerow aui-scrape-donerow--warn">
            <AlertCircleIcon className="size-3 shrink-0" />
            <span className="min-w-0">
              {rejected.length} URL{rejected.length === 1 ? " was" : "s were"} not scraped —{" "}
              {rejected.map((r) => `${r.url} (${r.reason})`).join("; ")}
            </span>
          </div>
        )}
      </div>
    );
  }

  // The runtime cancels pending tool calls when the user sends a new message; that is a
  // dismissal, not an error, so it must not render as one.
  if (status?.type === "incomplete") {
    return <div className="aui-scrape-card aui-scrape-card--muted">Scrape setup dismissed.</div>;
  }

  // Still open — the form is at the dock (base.tsx <DockedQuestions/>, above the composer). A
  // one-line marker keeps the transcript honest about what was asked without duplicating the controls.
  return (
    <div className="aui-scrape-card aui-scrape-card--muted">
      <GlobeIcon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        AI web scrape · <b>{query || "your topic"}</b> — set it up below.
      </span>
    </div>
  );
};
