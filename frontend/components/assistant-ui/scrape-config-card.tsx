"use client";

/* The AI-web-scraping CONFIG WIZARD — the card the `:command[ai webscraping]` lane parks in
   the thread. Nothing is scraped until the user presses Start.

   Why the card, and not a model tool call: this lane is a hand-written stream (route.ts
   webScrapeResponse), so there is no agent to pause. assistant-ui's human-in-the-loop
   (`humanTool`) would need @assistant-ui/next + its compiler, client-side tool registration
   and `sendAutomaticallyWhen` — none of which this app has, and an uncompiled humanTool()
   throws at runtime. A parked tool part whose UI owns the fetches is simpler and works today.

   The card calls /api/webscrape/search then /start itself, records the outcome with
   addResult() (which freezes it and persists into the thread), and opens the live panel. */

import { useCallback, useEffect, useRef, useState } from "react";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { GlobeIcon, LoaderIcon, PlayIcon, PanelRightOpenIcon } from "lucide-react";
import { usePanel } from "@/components/aichat/panel-store";
import { useScrapeAsk } from "@/components/aichat/scrape-dock-store";
import { cn } from "@/lib/utils";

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

type Depth = (typeof DEPTHS)[number]["id"];
type Pages = (typeof PAGES)[number]["id"];

type CfgArgs = { query?: string };
type CfgResult = {
  ok?: boolean;
  error?: string | null;
  scrape_id?: string | null;
  intensity?: string;
  max_pages?: number | string;
  sources?: number;
  seeds?: string[];
};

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
  addResult: (result: CfgResult) => void;
  className?: string;
}) {
  const [depth, setDepth] = useState<Depth>("med");
  const [pages, setPages] = useState<Pages>(5);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // reactStrictMode double-invokes in dev and lib/apiFetch only dedupes GETs — latch so a
  // double click (or a double effect) can never fire two /start POSTs.
  const fired = useRef(false);

  const openPanel = usePanel((s) => s.openScrape);

  const start = async () => {
    if (fired.current) return;
    fired.current = true;
    setBusy(true);
    setErr(null);
    try {
      const s = await fetch(`${API_BASE}/api/webscrape/search`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, intensity: depth, keywords: [], max_pages: pages }),
      }).then((r) => r.json());

      const seeds: string[] = s?.public_urls ?? [];
      if ((!s?.ok && !s?.cached) || seeds.length === 0) {
        const msg = s?.error || `No scrapeable public sources found for “${query}”.`;
        setErr(msg);
        fired.current = false;
        setBusy(false);
        addResult({ ok: false, error: msg });
        return;
      }

      const started = await fetch(`${API_BASE}/api/webscrape/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          max_pages: pages,
          intensity: depth,
          match_keywords: [],
          public_urls: seeds,
        }),
      }).then((r) => r.json());

      if (!started?.ok) {
        const msg = started?.error || "The scrape could not start.";
        setErr(msg);
        fired.current = false;
        setBusy(false);
        addResult({ ok: false, error: msg });
        return;
      }

      addResult({
        ok: true,
        error: null,
        scrape_id: started.scrape_id ?? null,
        intensity: depth,
        max_pages: pages,
        sources: seeds.length,
        seeds: seeds.slice(0, 60),
      });
      openPanel(query, started.scrape_id ?? null, seeds);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "The scrape could not start.";
      setErr(msg);
      fired.current = false;
      setBusy(false);
    }
  };

  // ── the live form ────────────────────────────────────────────────────────────
  return (
    <div className={cn("aui-scrape-card aui-scrape-card--form", className)}>
      <div className="aui-scrape-head">
        <GlobeIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          AI web scrape · <b>{query || "your topic"}</b>
        </span>
      </div>

      <div className="aui-scrape-row">
        <span className="aui-scrape-label">Pages per site</span>
        <Seg options={PAGES} value={pages} onChange={setPages} disabled={busy} />
      </div>
      <div className="aui-scrape-row">
        <span className="aui-scrape-label">Search depth</span>
        <Seg options={DEPTHS} value={depth} onChange={setDepth} disabled={busy} />
      </div>

      {err && <div className="aui-scrape-err">{err}</div>}

      <div className="aui-scrape-foot">
        <span className="aui-scrape-note">
          Public sources only — API-gated platforms are skipped automatically.
        </span>
        <button type="button" className="aui-scrape-start" onClick={start} disabled={busy}>
          {busy ? (
            <>
              <LoaderIcon className="size-3.5 animate-spin" /> Finding sources…
            </>
          ) : (
            <>
              <PlayIcon className="size-3.5" /> Start scrape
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
  addResult,
}) => {
  const query = (args?.query || "").trim();
  const openPanel = usePanel((s) => s.openScrape);
  const openAsk = useScrapeAsk((s) => s.open);
  const closeAsk = useScrapeAsk((s) => s.close);

  // `addResult` is a fresh closure every render, so it can't be an effect dependency
  // without re-docking on every keystroke elsewhere in the app. Keep it in a ref and hand
  // the store a STABLE wrapper — the dock always calls through to the current one.
  const addResultRef = useRef(addResult);
  addResultRef.current = addResult;
  const commit = useCallback((r: unknown) => addResultRef.current(r as CfgResult), []);

  const pending = !result && status?.type !== "incomplete";
  useEffect(() => {
    if (!pending) return;
    openAsk({ id: toolCallId, query, addResult: commit });
    return () => closeAsk(toolCallId);
  }, [pending, toolCallId, query, commit, openAsk, closeAsk]);

  // ── committed: this is what a reloaded thread renders ────────────────────────
  if (result) {
    const depthLabel =
      DEPTHS.find((d) => d.id === result.intensity)?.label ?? result.intensity ?? "Standard";
    if (result.ok === false) {
      return (
        <div className="aui-scrape-card aui-scrape-card--err">
          <GlobeIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {result.error || "The scrape could not start."}
          </span>
          <button
            type="button"
            className="aui-scrape-open"
            onClick={() => openPanel(query, null)}
          >
            <PanelRightOpenIcon className="size-3.5" /> Open panel
          </button>
        </div>
      );
    }
    return (
      <div className="aui-scrape-card aui-scrape-card--done">
        <GlobeIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          Scraping <b>{query}</b> · {String(result.max_pages ?? 5)} pages/site · {depthLabel}
          {result.sources ? ` · ${result.sources} sources` : ""}
        </span>
        <button
          type="button"
          className="aui-scrape-open"
          onClick={() => openPanel(query, result.scrape_id ?? null, result.seeds ?? [])}
        >
          <PanelRightOpenIcon className="size-3.5" /> Show live progress
        </button>
      </div>
    );
  }

  // The runtime cancels pending tool calls when the user sends a new message; that is a
  // dismissal, not an error, so it must not render as one.
  if (status?.type === "incomplete") {
    return <div className="aui-scrape-card aui-scrape-card--muted">Scrape setup dismissed.</div>;
  }

  // Still open — the form is at the dock. A one-line marker keeps the transcript honest
  // about what was asked without duplicating the controls.
  return (
    <div className="aui-scrape-card aui-scrape-card--muted">
      <GlobeIcon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        AI web scrape · <b>{query || "your topic"}</b> — set it up below.
      </span>
    </div>
  );
};

/* THE DOCK — rendered by the thread footer, directly above the composer. */
export function ScrapeConfigDock() {
  const ask = useScrapeAsk((s) => s.ask);
  if (!ask) return null;
  return (
    <div className="aui-scrape-dock">
      {/* keyed by tool-call id: a second scrape request starts from a clean draft rather
          than inheriting the previous one's pages/depth */}
      <ScrapeConfigForm key={ask.id} query={ask.query} addResult={ask.addResult} />
    </div>
  );
}
