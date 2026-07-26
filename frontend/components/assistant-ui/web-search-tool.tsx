"use client";

/* Web-search timeline steps — the Claude/Grok-style UI for the router's `web_search`
   and `read_web_page` tools (app/api/aichat/route.ts). Registered as standalone tool
   UIs (base.tsx) but routed INTO the chain-of-thought so they flow with reasoning as
   one clean list of steps. Each step is a COLLAPSIBLE one-liner — the details (result
   rows / page excerpt) live behind the chevron so the stream stays tidy:

     🌐  Searched the web · jay patil duke              8 results  ⌄
        └ (expand) result rows: favicon · title (opens ↗) · domain
     📄  Read the page · anthropic.com · Claude Sonnet          ↗  ⌄
        └ (expand) page excerpt

   Each step pops in (aui-step-in keyframe). Grounded end-to-end: rows are EXACTLY the
   backend results (title/url/domain from /api/websearch, text from /api/webread). */

import { useEffect, useState } from "react";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { DotMatrix } from "@/components/assistant-ui/dot-matrix";
import {
  AlertTriangleIcon,
  BarChart3Icon,
  BrainIcon,
  CalculatorIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ClockIcon,
  CompassIcon,
  DatabaseIcon,
  ExternalLinkIcon,
  FilePenLineIcon,
  FilterIcon,
  FileTextIcon,
  GavelIcon,
  GlobeIcon,
  HashIcon,
  LightbulbIcon,
  ListIcon,
  type LucideIcon,
  NetworkIcon,
  RulerIcon,
  ScaleIcon,
  SearchIcon,
  Share2Icon,
  SparklesIcon,
  SplitIcon,
  TargetIcon,
  WaypointsIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/* ── shared bits ─────────────────────────────────────────────────────────── */

export function hostOf(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return (url || "").replace(/^https?:\/\/(www\.)?/, "").split("/")[0] || "";
  }
}

// The backend read errors are verbose/technical (SSRF-guard text, HTTP codes) — map
// them to a short human line so the timeline stays clean.
function friendlyReadError(err?: string): string {
  const e = (err || "").toLowerCase();
  if (!e) return "This page couldn't be read.";
  if (/login|sign in|requires? (a )?login|bot-protection|999|403/.test(e))
    return "This page is closed to automated reading (needs a login).";
  if (/non-public|rebinding|ssrf|peer ip|redirect/.test(e))
    return "This page couldn't be read (blocked redirect).";
  if (/too large|size cap/.test(e)) return "This page was too large to read.";
  if (/timeout|timed out/.test(e)) return "This page timed out.";
  if (/rate limit/.test(e)) return "Rate-limited — try again shortly.";
  return "This page couldn't be read.";
}

// ONE favicon path for the whole chat: the same-origin relay at app/api/favicon/route.js.
//
// It replaced a DuckDuckGo hotlink whose fallback could never fire: measured,
// icons.duckduckgo.com/ip3/<unknown>.ico answers 200 with a ZERO-BYTE text/plain body, so
// `onError` never runs and the user sees a broken-image glyph. The relay answers a BODY-LESS
// 404 on failure, which cannot decode, so onError is deterministic. Same-origin also means
// the browser never talks to a third party — the server fetches once and caches for a week.
//
// Fallback is a monogram tile with a hue derived from the domain, not a globe: a Grok-style
// grid of identical globes reads as broken, whereas a stable per-domain colour reads as a mark.
export function Favicon({ domain, size = 18 }: { domain: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  // The latch MUST reset when the domain changes. Not every call site keys this component by
  // domain (side-panel.tsx's source-detail header does not), so one failed site would otherwise
  // stick the letter tile on every site selected after it, even ones with a perfectly good logo.
  useEffect(() => { setFailed(false); }, [domain]);
  const px = `${size}px`;
  if (!domain || failed) {
    const clean = (domain || "?").replace(/^www\./, "");
    let h = 0;
    for (let i = 0; i < clean.length; i += 1) h = (h * 31 + clean.charCodeAt(i)) >>> 0;
    return (
      <span
        aria-hidden
        className="aui-ws-favicon aui-ws-favicon--fallback"
        style={
          {
            width: px,
            height: px,
            fontSize: `${size * 0.55}px`,
            "--mono-h": String(h % 360),
          } as React.CSSProperties
        }
      >
        {clean.charAt(0).toUpperCase() || "?"}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/favicon?domain=${encodeURIComponent(domain)}`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="aui-ws-favicon"
      style={{ width: px, height: px }}
    />
  );
}

type SearchResult = {
  title?: string;
  url?: string;
  snippet?: string;
  domain?: string;
};
type SearchOutput = { ok?: boolean; error?: string; results?: SearchResult[] };
type ReadOutput = {
  ok?: boolean;
  url?: string;
  title?: string;
  domain?: string;
  text?: string;
  error?: string;
};

// a shimmering label used while a step is still running
function LiveLabel({ text }: { text: string }) {
  return (
    <span className="relative inline-block leading-none">
      {text}
      <span aria-hidden className="shimmer aui-ws-shimmer">
        {text}
      </span>
    </span>
  );
}

/* ── web_search ──────────────────────────────────────────────────────────── */

export const WebSearchToolCard: ToolCallMessagePartComponent = ({
  args,
  result,
  status,
  isError,
}) => {
  const [open, setOpen] = useState(false);
  const running = status.type === "running" || status.type === "requires-action";
  const out = (result ?? {}) as SearchOutput;
  const errored = !running && (isError || out.ok === false);
  // web_search now takes an ARRAY of queries run in PARALLEL (one call, many angles);
  // still accept the legacy single `query` shape for older persisted turns.
  const a = (args ?? {}) as { queries?: string[]; query?: string };
  const queries = (a.queries?.length ? a.queries : a.query ? [a.query] : [])
    .map((q) => (q || "").trim())
    .filter(Boolean);
  const querySub = queries.join("  ·  ");
  const results = (out.results ?? []).filter((r) => r?.url);
  const count = results.length;
  const canOpen = !running && count > 0;

  return (
    <div data-slot="aui_web-search" className="aui-ws aui-step">
      <button
        type="button"
        onClick={() => canOpen && setOpen((o) => !o)}
        aria-expanded={open}
        disabled={!canOpen}
        className={cn("aui-ws-trigger", canOpen && "aui-ws-trigger--clickable")}
      >
        {running ? (
          <DotMatrix state="searching" aria-hidden className="aui-ws-ico size-4 shrink-0" />
        ) : errored ? (
          <AlertTriangleIcon className="text-destructive aui-ws-ico size-4 shrink-0" />
        ) : (
          <GlobeIcon className="aui-ws-ico size-4 shrink-0" />
        )}
        <span className="aui-ws-label">
          {running
            ? <LiveLabel text={queries.length > 1 ? `Searching the web · ${queries.length} queries` : "Searching the web"} />
            : "Searched the web"}
        </span>
        {!running && querySub && (
          <>
            <span className="aui-ws-sep">·</span>
            <span className="aui-ws-sub" title={querySub}>
              {querySub}
            </span>
          </>
        )}
        <span className="aui-ws-spacer" />
        {canOpen && (
          <>
            <span className="aui-ws-count">
              {count} result{count === 1 ? "" : "s"}
            </span>
            <ChevronDownIcon
              className={cn(
                "aui-ws-chevron size-3.5 shrink-0 transition-transform duration-200",
                open ? "rotate-0" : "-rotate-90",
              )}
            />
          </>
        )}
      </button>

      {errored && (
        <div className="aui-ws-note">
          {out.error || "No results were returned for this search."}
        </div>
      )}

      {open && count > 0 && (
        <ol className={cn("aui-ws-box", count > 5 && "aui-ws-box--scroll")}>
          {results.map((r, i) => {
            const domain = r.domain || hostOf(r.url);
            return (
              <li
                key={i}
                className="aui-ws-row animate-in fade-in-0 slide-in-from-top-1"
                style={{ animationDelay: `${Math.min(i, 10) * 28}ms` }}
              >
                <a
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="aui-ws-row-link group/wsrow"
                  title={r.title || r.url}
                >
                  <span className="aui-ws-row-fav">
                    <Favicon domain={domain} size={18} />
                  </span>
                  <span className="aui-ws-row-title">
                    {r.title || domain || r.url}
                  </span>
                  <span className="aui-ws-row-domain">{domain}</span>
                  <ExternalLinkIcon className="aui-ws-row-ext size-3" />
                </a>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

/* ── read_web_page ───────────────────────────────────────────────────────── */

export const ReadPageToolCard: ToolCallMessagePartComponent = ({
  args,
  result,
  status,
  isError,
}) => {
  const [open, setOpen] = useState(false);
  const running = status.type === "running" || status.type === "requires-action";
  const out = (result ?? {}) as ReadOutput & { pages?: ReadOutput[] };
  // read_web_page now reads MANY urls in PARALLEL and returns `pages`; the legacy
  // single-page shape is still accepted for older persisted turns.
  const pages: ReadOutput[] = out.pages?.length
    ? out.pages
    : out.url || out.text
      ? [out]
      : [];
  const a = (args ?? {}) as { urls?: string[]; url?: string };
  const argUrls = (a.urls?.length ? a.urls : a.url ? [a.url] : []).filter(Boolean);
  const errored = !running && (isError || (pages.length > 0 && pages.every((p) => p.ok === false)));

  // header identity: one page → its domain (+ title); many → "N pages · d1 · d2"
  const domains = (pages.length ? pages.map((p) => p.domain || hostOf(p.url)) : argUrls.map(hostOf))
    .filter(Boolean);
  const single = pages.length <= 1;
  const primary = pages[0];
  const headDomain = single ? domains[0] || "page" : `${domains.length} pages`;
  const readable = pages.filter((p) => (p.text || "").trim() && p.ok !== false);
  const hasBody = readable.length > 0 && !running;
  const openHref = single ? primary?.url || argUrls[0] : undefined;

  return (
    <div data-slot="aui_read-page" className="aui-ws aui-step">
      <div className="aui-ws-trigger aui-ws-trigger--read">
        <button
          type="button"
          onClick={() => hasBody && setOpen((o) => !o)}
          aria-expanded={open}
          disabled={!hasBody}
          className={cn(
            "aui-ws-trigger-main",
            hasBody && "aui-ws-trigger--clickable",
          )}
        >
          {running ? (
            <DotMatrix state="downloading" aria-hidden className="aui-ws-ico size-4 shrink-0" />
          ) : errored ? (
            <AlertTriangleIcon className="text-destructive aui-ws-ico size-4 shrink-0" />
          ) : single ? (
            <span className="aui-ws-ico aui-ws-readfav">
              <Favicon domain={domains[0] || ""} size={16} />
            </span>
          ) : (
            <FileTextIcon className="aui-ws-ico size-4 shrink-0" />
          )}
          <span className="aui-ws-label">
            {running ? (
              <LiveLabel
                text={argUrls.length > 1 ? `Reading ${argUrls.length} pages` : "Reading the page"}
              />
            ) : single ? (
              "Read the page"
            ) : (
              "Read the pages"
            )}
          </span>
          <span className="aui-ws-sep">·</span>
          <span className="aui-ws-sub aui-ws-sub--strong">
            {running ? domains.join(" · ") || headDomain : headDomain}
          </span>
          {!running && single && primary?.title && (
            <>
              <span className="aui-ws-sep aui-ws-sep--dim">·</span>
              <span className="aui-ws-sub">{primary.title}</span>
            </>
          )}
          {!running && !single && (
            <>
              <span className="aui-ws-sep aui-ws-sep--dim">·</span>
              <span className="aui-ws-sub">{domains.join(" · ")}</span>
            </>
          )}
        </button>
        <span className="aui-ws-actions">
          {openHref && !running && (
            <a
              href={openHref}
              target="_blank"
              rel="noopener noreferrer"
              className="aui-ws-open"
              title="Open page"
            >
              <ExternalLinkIcon className="size-3.5" />
            </a>
          )}
          {hasBody && (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="aui-ws-open"
              title={open ? "Hide excerpt" : "Show excerpt"}
            >
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform duration-200",
                  open ? "rotate-0" : "-rotate-90",
                )}
              />
            </button>
          )}
        </span>
      </div>

      {errored && (
        <div className="aui-ws-note">{friendlyReadError(primary?.error ?? out.error)}</div>
      )}
      {/* pages that failed inside an otherwise-ok parallel batch */}
      {!running && !errored &&
        pages
          .filter((p) => p.ok === false)
          .map((p, i) => (
            <div key={i} className="aui-ws-note">
              {(p.domain || hostOf(p.url)) + " — " + friendlyReadError(p.error)}
            </div>
          ))}

      {open && hasBody && (
        <div className="aui-ws-read-stack animate-in fade-in-0 slide-in-from-top-1 duration-200">
          {readable.map((p, i) => (
            <div key={i} className="aui-ws-read-body">
              <FileTextIcon className="aui-ws-read-body-icon size-3.5" />
              <div className="min-w-0">
                {!single && (
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="aui-ws-read-src"
                  >
                    {p.domain || hostOf(p.url)}
                    {p.title ? ` · ${p.title}` : ""}
                  </a>
                )}
                <p className="aui-ws-read-excerpt">{(p.text || "").trim()}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/* ── investigation_step (the deep-investigation RJR timeline) ─────────────────
   Each backend RJR stage (router · load · decompose · scope · jury · frontier ·
   hypothesize · debate · synthesize · …) is rendered as ONE collapsible step,
   IDENTICAL in style to the web-search steps (reuses the aui-ws-* grammar), so the
   investigation timeline is consistent with web search / page reads. The route
   (app/api/aichat/route.ts investigationResponse) drives it via synthesized
   tool-call chunks; this component reads {args:{title,icon,stage}, result:{title,cot}}.
   Running (input-streaming, no result) → spinner + shimmering title; done → the
   stage icon + done title + (expandable cot when there's more than the inline hint). */
const INV_ICONS: Record<string, LucideIcon> = {
  brain: BrainIcon,
  database: DatabaseIcon,
  gavel: GavelIcon,
  "file-pen": FilePenLineIcon,
  target: TargetIcon,
  network: NetworkIcon,
  ruler: RulerIcon,
  "scale-balanced": ScaleIcon,
  calculator: CalculatorIcon,
  "magnifying-glass": SearchIcon,
  "share-nodes": Share2Icon,
  lightbulb: LightbulbIcon,
  split: SplitIcon,
  "compass-expand": CompassIcon,
  "bar-chart": BarChart3Icon,
  clock: ClockIcon,
  globe: GlobeIcon,   // the external-web-signal stage ("what people say online")
  // brain/read/agentic/{tools,controller}.py vocabulary — every icon name the
  // agentic investigator actually emits (verified by grep, see task notes):
  check: CheckCircle2Icon,     // verify_claim
  count: HashIcon,             // judge_evidence / count_events — distinct from "calculator"
  doc: FileTextIcon,           // read_records
  funnel: FilterIcon,          // scope_topics
  graph: WaypointsIcon,        // expand_graph — distinct from "network" (share-nodes uses Share2)
  list: ListIcon,              // investigation_plan / timeline
  search: SearchIcon,          // search_kg — same mark as "magnifying-glass", different stage
  sparkle: SparklesIcon,       // hypothesize / finish_investigation (also the generic fallback)
};

const INV_INLINE = 84; // chars of cot shown inline before it moves behind the chevron

export const InvestigationStepCard: ToolCallMessagePartComponent = ({
  args,
  result,
  status,
  isError,
}) => {
  const [open, setOpen] = useState(false);
  const a = (args ?? {}) as { title?: string; icon?: string; stage?: string };
  const out = (result ?? {}) as { ok?: boolean; title?: string; cot?: string };
  // robust states: a manual-stream step has no `result` until tool-output-available,
  // so "done" keys off the result/complete, never a single status enum value.
  const done = result != null || status.type === "complete";
  const errored =
    status.type === "incomplete" || isError || (result != null && out.ok === false);
  const running = !done && !errored;
  const title = (done ? out.title : a.title) || a.title || "Investigating";
  const cot = (out.cot || "").trim();
  const Icon = INV_ICONS[a.icon || ""] || SparklesIcon;
  const shortCot =
    cot.length > INV_INLINE ? cot.slice(0, INV_INLINE).replace(/\s+\S*$/, "") + "…" : cot;
  const canOpen = !running && cot.length > INV_INLINE;

  return (
    <div data-slot="aui_investigation" className="aui-ws aui-step">
      <button
        type="button"
        onClick={() => canOpen && setOpen((o) => !o)}
        aria-expanded={open}
        disabled={!canOpen}
        className={cn("aui-ws-trigger", canOpen && "aui-ws-trigger--clickable")}
      >
        {running ? (
          <DotMatrix state="thinking" aria-hidden className="aui-ws-ico size-4 shrink-0" />
        ) : errored ? (
          <AlertTriangleIcon className="text-destructive aui-ws-ico size-4 shrink-0" />
        ) : (
          <Icon className="aui-ws-ico size-4 shrink-0" />
        )}
        <span className="aui-ws-label">
          {running ? <LiveLabel text={title} /> : title}
        </span>
        {!running && shortCot && (
          <>
            <span className="aui-ws-sep">·</span>
            <span className="aui-ws-sub">{shortCot}</span>
          </>
        )}
        <span className="aui-ws-spacer" />
        {canOpen && (
          <ChevronDownIcon
            className={cn(
              "aui-ws-chevron size-3.5 shrink-0 transition-transform duration-200",
              open ? "rotate-0" : "-rotate-90",
            )}
          />
        )}
      </button>

      {open && canOpen && (
        <div className="aui-ws-read-body animate-in fade-in-0 slide-in-from-top-1 duration-200">
          <FileTextIcon className="aui-ws-read-body-icon size-3.5" />
          <p className="aui-ws-read-excerpt aui-ws-read-excerpt--tall">{cot}</p>
        </div>
      )}
    </div>
  );
};
