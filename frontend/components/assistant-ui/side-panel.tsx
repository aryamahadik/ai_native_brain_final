"use client";

/* The chat's ONE right-docked side panel. Four contents share the mount:
     kind="scrape"   → live scrape detail: status, pages/items scraped, current source,
                       the log feed, the seed list, and a STOP button.
     kind="sources"  → Grok-style source detail: a tile list plus the selected source's
                       full title/domain/snippet/URL.
     kind="record"   → a KG record's full detail (opened from an investigation citation),
                       reusing the Data section's own NodeDetailBody so it matches exactly.
     kind="artifact" → an ATTACHED FILE: the document itself (image / pdf / office / media)
                       plus the exact text the model was given for it. Opened by clicking an
                       attachment chip. See ArtifactBody.

   RIGHT, not left: the left slot in base.tsx is already the thread-list rail, and Grok /
   ChatGPT / Perplexity all dock sources on the right. One mount = one animation contract.

   Motion reuses the app's global rail-in-right / rail-out-right KEYFRAMES only — never the
   `.split__rail` class, whose unlayered app CSS would beat every Tailwind utility here and
   drag the app palette into the chat's own token set. */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GlobeIcon,
  Loader2Icon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useAuiState } from "@assistant-ui/react";
import { EXIT_MS, reducedMotion } from "@/lib/motion";
import { usePanel, type PanelKind } from "@/components/aichat/panel-store";
import { Favicon, hostOf } from "@/components/assistant-ui/web-search-tool";
import { cn } from "@/lib/utils";
import { useResizable, ResizeHandle, RAIL_WIDTH_PREFIX } from "@/lib/useResizable";
import { getGraphNode } from "@/lib/graphApi";
import { cleanLabel, detailKind } from "@/lib/kgNode";
import NodeDetailBody from "@/components/data/NodeDetailBody";
import HtmlArtifactFrame from "@/components/common/HtmlArtifactFrame";
import {
  artifactUrls,
  getChatAttachment,
  inlineRenderMode,
  delimiterFor,
  isMarkdownExt,
} from "@/lib/chatFiles";
import {
  BlocksPreview,
  CodePreview,
  StaticMarkdown,
  TablePreview,
} from "@/components/aichat/doc-preview";
import {
  fieldColumns,
  formatFieldValue,
  humanizeFieldName,
  itemsWithFields,
  normalizeQuota,
  normalizeSchema,
  summariseQuota,
  type ExtractSchema,
  type ScrapeItem,
  type ScrapeQuota,
} from "@/lib/scrapeWizard";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";

/* THE COST LEDGER, as `ai_web_scraper.py::llm_ledger()` serialises it into `<output>_status.json`
   and the server re-serves on /api/webscrape/status. Every field is optional on purpose:

     · a run from BEFORE the ledger existed has no `llm` key at all;
     · the not-owner /status branch omits it deliberately (it reveals nothing) — the same
       discipline `kg_ingest` already gets here;
     · the server returns null while the status file is missing (it is only written on the first
       URL outcome) or mid-write (it is rewritten non-atomically, so a poll can land on truncated
       JSON).

   All three are "no data", never "zero cost", and the render path must tell them apart. */
type ScrapeLlmJob = {
  calls?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  usd?: number;
  seconds?: number;
  errors?: number;
};
type ScrapeLlm = ScrapeLlmJob & { by_job?: Record<string, ScrapeLlmJob> | null };
/* HOW THE RUN FETCHED, as server.py `_scrape_clearance_receipt` validates it out of the same
   `<output>_status.json` the cost ledger comes from.

   The server has ALREADY rejected every shape it could not trust — both counts must be present
   non-negative integers and their sum must be > 0 — and it derives `pages` itself rather than
   trusting the writer, so the three numbers below can never fail to add up. What arrives here is
   therefore either a receipt or `null`, on exactly the same terms as `llm`: a run predating the
   instrumentation, the fail-closed not-owner branch, and a poll landing on a mid-write sidecar all
   answer `null`, and all three mean "no data" — never "the clearance tier did nothing". */
type ScrapeClearance = {
  /** pages served by the clearance tier — a cookie replay over curl_cffi, no browser launched */
  cheap: number;
  /** pages served by the browser */
  browser: number;
  /** cheap + browser, derived server-side */
  pages: number;
  /** a clearance was held but could not serve (re-challenge / transport); those pages are counted
   *  in `browser` — this is the reason, not a third bucket */
  declined?: number;
  /** domains that earned a clearance during the run */
  domains?: number;
  /** measured, not modelled — see the contract in `_scrape_clearance_receipt` */
  seconds_saved?: number;
};
/* WHAT DYNAMIC PAGINATION RECOVERED, as server.py `_scrape_exhaust_receipt` validates it out of the
   same `<output>_status.json` as the two receipts above.

   A load-more or infinite-scroll list used to yield only its first screen — the scraper detected
   the kind and then reported "cannot follow automatically", because by the time the page was
   classified the browser had already left it. P7 drives those lists to exhaustion in place, and
   this is the receipt for it.

   ⚠️ `capped` IS NOT OPTIONAL, and that is the point of this type. It says how many pages stopped on
   a budget (item / wall-clock / DOM-size / step cap) INSTEAD of reaching the end of the list, so a
   receipt carrying `items: 118` with `capped: 1` is telling you 118 is a FLOOR, not the whole list.
   The server refuses to emit the receipt at all rather than default this to 0, so the render path
   below never has to decide what a missing `capped` means — it cannot arrive. Null here means "no
   data" on exactly the same terms as `llm` and `clearance`: a run predating the instrumentation,
   the fail-closed not-owner branch, or a poll landing on a mid-write sidecar. */
type ScrapeExhaust = {
  /** pages where exhaustion actually did work (it issued at least one click or scroll) */
  pages: number;
  /** DISTINCT item identities recovered across those pages — NOT a node count. A virtualised list
   *  recycles its nodes, so 50 items can live behind 8 of them and a node count would report 8. */
  items: number;
  /** how many of `pages` stopped on a cap rather than reaching the end. > 0 ⇒ `items` is a floor. */
  capped: number;
  /** total clicks + scrolls issued */
  steps?: number;
  /** pages of each kind; the server emits only keys from its allowlist, so this cannot carry an
   *  unexpected string into the DOM */
  kinds?: Partial<Record<"load_more" | "infinite_scroll", number>> | null;
  /** pages where the JSON endpoint behind the list was discovered. A COUNT and never the URL —
   *  those query strings routinely carry a session token (see the contract server-side). */
  endpoints?: number;
  /** of those, how many carried a page/offset/cursor parameter and could be paged directly */
  walkable?: number;
};
/* WHAT WAS REMOVED BEFORE IT WAS COUNTED, as server.py `_scrape_dedup_receipt` validates it out of
   that same sidecar. The exact mirror of `ScrapeExhaust`: that one says the list held MORE than the
   number on screen, this one says the number on screen is SMALLER than what was collected.

   Both matter for the same reason — "items extracted" is the headline stat, and both of these
   silently change what it means. The scraper has always logged the drop; nothing read it, so the
   browser only ever saw the post-dedup total. */
type ScrapeDedup = {
  /** items the dedup index examined across the run */
  items_seen: number;
  /** of those, how many were near-duplicates of something already collected and never persisted */
  duplicates_dropped: number;
  /** the SimHash Hamming distance at which two items were treated as the same thing */
  hamming_threshold?: number;
  /** where the drops happened; server-side capped, allowlisted and sorted */
  by_domain?: Record<string, number> | null;
};
/* What robots.txt told the run NOT to fetch. Counts only — `record_robots_refusal` deliberately
   keeps host names out of the ledger that leaves the scraper process, so this type cannot name
   them either. A genuine zero IS meaningful here ("every source was crawlable") and is rendered;
   absent means the run predates the receipt. See `_scrape_compliance_receipt`. */
type ScrapeCompliance = { robots_refused?: number; robots_domains?: number };
/* How often the deterministic next-page reader RAISED. Unlike every other receipt in this file a
   non-zero value only ever means "we have a bug": the reader's blanket `except` falls through to
   "this page has no next page", so the crawl stops that domain at page 1 and the run reports
   complete. See `_scrape_pagination_faults`. */
type ScrapePaginationFaults = { count?: number; kinds?: Record<string, number>; urls?: string[] };
type ScrapeStatus = {
  ok?: boolean;
  status?: string;
  query?: string;
  scrape_id?: string;
  thread_id?: string;
  /** Server-accepted run settings. These take precedence over the initial form selection. */
  intensity?: string;
  max_pages?: number | string;
  error?: string | null;
  logs?: string[];
  kg_ingest?: {
    status?: string; phase?: string; received_items?: number;
    /* How many scraped rows the admission gate kept OUT of the graph. `null`/absent means the
       stage has not run — NOT that nothing was held back, which is why it is optional rather
       than defaulted to 0. See `_scrape_held_back` in server.py. */
    held_back?: { count?: number; too_short?: number; off_topic?: number } | null;
  } | null;
  llm?: ScrapeLlm | null;
  clearance?: ScrapeClearance | null;
  exhaust?: ScrapeExhaust | null;
  dedup?: ScrapeDedup | null;
  compliance?: ScrapeCompliance | null;
  pagination_faults?: ScrapePaginationFaults | null;
  /** THE CALLER'S workspace allowance — NOT a receipt for this run, which is why it is resolved
   *  from the request rather than from the job. Null when quotas are off or the caller cannot be
   *  attributed. ⚠️ It carries `degraded`; see `summariseQuota`, which refuses to print a number
   *  when that is set, because the state is zero-filled on a failed read. */
  quota?: unknown;
  /** The field schema a PROMPT-DRIVEN run was pinned to, when the server records one. Optional in
   *  the strongest sense: the table below never depends on it — it is read only to ORDER and NAME
   *  the columns, which the items themselves can already supply. A run whose status carries no
   *  schema still renders its extracted fields. */
  extract_schema?: unknown;
  schema?: unknown;
};
type ScrapeResult = {
  ok?: boolean;
  status?: string;
  /** Exact identity returned by the API. The panel refuses a response for any other run. */
  scrape_id?: string;
  thread_id?: string;
  source?: string;
  page_count?: number;
  item_count?: number;
  query?: string;
  /** The actual server-accepted configuration, not an optimistic client-side label. */
  intensity?: string;
  max_pages?: number | string;
  /** every page fetched so far — server.py `/api/webscrape/result` already returns this */
  pages?: ScrapePage[];
  /** the flattened item list `/api/webscrape/result` already returns alongside `pages`. On a
   *  prompt-driven run each item carries the user's own requested payload in `fields`. */
  items?: ScrapeItem[];
  extract_schema?: unknown;
  compliance?: ScrapeCompliance | null;
  pagination_faults?: ScrapePaginationFaults | null;
};
/* One fetched page. `data` is the extractor's own output for it, VERBATIM: the scraper appends
   `{url, index, parent_url, data: result_json}` (ai_web_scraper.py:2614-2619, and its
   captcha-bypass twin at :2513-2519) and `/api/webscrape/result` re-serves the output file
   unparsed (server.py:24269-24274), so nothing between the extractor and this type touches it.

   That is why per-page extraction provenance needed NO backend work: `_extraction` is written
   inside `result_json` and therefore already crosses the wire. Typed as an open record because it
   is genuinely open — the model returns a free-form object on the non-deterministic path. */
type ScrapePage = {
  url?: string;
  data?: Record<string, unknown> | null;
};

// The scraper narrates the site it is on; there is no dedicated field for it.
function currentSource(logs: string[] | undefined): string {
  for (let i = (logs?.length ?? 0) - 1; i >= 0; i -= 1) {
    const m = logs![i].match(/(?:Navigating\s*→|🌐\s*Processing:)\s*(\S+)/);
    if (m) return hostOf(m[1]) || m[1];
  }
  return "";
}

function StatusPill({ status }: { status?: string }) {
  const s = (status || "idle").toLowerCase();
  return (
    <span className={cn("aui-panel-pill", `aui-panel-pill--${s}`)}>
      {s === "running" && <Loader2Icon className="size-3 animate-spin" />}
      {s}
    </span>
  );
}

function scrapeConfigLabel(status: ScrapeStatus | null, result: ScrapeResult | null): string {
  const pages = status?.max_pages ?? result?.max_pages;
  const intensity = String(status?.intensity ?? result?.intensity ?? "").toLowerCase();
  const depth = intensity === "low" ? "Quick" : intensity === "med" || intensity === "medium"
    ? "Standard" : intensity === "high" ? "Deep" : "";
  const parts: string[] = [];
  // ⚠️ A NON-POSITIVE VALUE IS "UNKNOWN", NEVER A SETTING. `_scrape_max_pages` clamps to >= 1, so
  // "0 pages/site" is not a configuration the product can produce — yet it is what this badge
  // rendered, and it reads as a claim that no pages were permitted, which is the one thing it cannot
  // mean. The server now resolves this from the run's own sidecar (`_scrape_pages_per_site`); this
  // guard is the second line of defence, so a stale or restored payload shows no badge rather than a
  // false one. `"all"` is a real, valid setting and passes through.
  const asNum = typeof pages === "number" ? pages : Number.parseInt(String(pages ?? ""), 10);
  const usable = typeof pages === "string" && !/^\d+$/.test(pages.trim())
    ? pages.trim().length > 0
    : Number.isFinite(asNum) && asNum > 0;
  if (pages !== undefined && pages !== null && pages !== "" && usable) {
    parts.push(`${String(pages)} page${String(pages) === "1" ? "" : "s"}/site`);
  }
  if (depth) parts.push(depth);
  return parts.join(" · ");
}

/* ── THE COST RECEIPT ─────────────────────────────────────────────────────────────────────────────
   A scrape is not one model call — ONE model does FIVE different jobs in it (search-query
   expansion, URL relevance filtering, content extraction, block diagnosis, pagination), and until
   the ledger landed none of that was attributable: a spend spike had no owner and every "this will
   cut cost by X%" claim was arithmetic on a guessed token profile. So this shows the total AND the
   per-job split, because the SPLIT is the actionable half — a single number tells you nothing about
   which of the five to attack.

   ⚠️ THE DOLLARS ARE AN ESTIMATE, THE TOKENS ARE NOT. `usd` is computed in the scraper from
   SCRAPER_PRICE_IN/_OUT — env-overridable LIST prices, not an invoice — so every money figure here
   is marked ≈ and carries a tooltip saying so. Never render it as "spent".

   ⚠️ `seconds` is CUMULATIVE MODEL WALL-CLOCK summed per call, and calls run concurrently, so it is
   routinely LARGER than the run's elapsed time. It is labelled "model time" for that reason and
   must never be presented as run duration. */

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** 4 dp under a dollar, 2 dp above. A scrape usually costs cents, and 2 dp would print every one of
    them as "$0.00" — a real cost silently rounded away to a number that reads as free. */
function fmtUsd(u: number) {
  if (u <= 0) return "$0";
  if (u < 0.0001) return "<$0.0001";
  return u < 1 ? `$${u.toFixed(4)}` : `$${u.toFixed(2)}`;
}
/** Per-item cost — the interesting digits sit further right, and the same never-round-to-zero rule
    applies with more force (a per-item figure is almost always < $0.001). */
function fmtUsdFine(u: number) {
  if (u <= 0) return "$0";
  if (u < 0.000001) return "<$0.000001";
  return u < 0.01 ? `$${u.toFixed(6)}` : `$${u.toFixed(4)}`;
}
function fmtTok(t: number) {
  if (t >= 1_000_000) return `${(t / 1_000_000).toFixed(t < 10_000_000 ? 1 : 0)}M`;
  if (t >= 1000) return `${Math.round(t / 1000)}k`;
  return String(t);
}
function fmtDur(s: number) {
  if (s <= 0) return "";
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s - m * 60)}s`;
}

/* Friendly names for the jobs the scraper labels today. This is a LOOKUP, never the render list:
   `by_job` is setdefault-populated server-side, so a job appears only once it has actually fired,
   and a sixth job added to the scraper later must surface here with NO frontend change. An unknown
   key therefore renders its raw label — identifiable and greppable — rather than being dropped. */
const JOB_LABEL: Record<string, string> = {
  extract: "Content extraction",
  url_filter: "URL relevance filter",
  query_variations: "Search-query expansion",
  block_diagnosis: "Block diagnosis",
  pagination_resolve: "Pagination",
};

function ScrapeCost({ llm, items }: { llm: ScrapeLlm | null; items: number }) {
  const calls = num(llm?.calls);
  // NO LEDGER, OR NO CALL YET → render nothing at all. Not an empty row, not "$0.00": a run that
  // predates the ledger and a run that genuinely cost nothing are different facts, and a zero here
  // would assert the second while meaning the first. The panel must look exactly as it always has.
  if (!llm || calls <= 0) return null;

  const usd = num(llm.usd);
  const tok = num(llm.prompt_tokens) + num(llm.completion_tokens);
  const errors = num(llm.errors);
  const modelTime = fmtDur(num(llm.seconds));

  const jobs = Object.entries(llm.by_job ?? {})
    .map(([key, v]) => ({
      key,
      calls: num(v?.calls),
      inTok: num(v?.prompt_tokens),
      outTok: num(v?.completion_tokens),
      usd: num(v?.usd),
      errors: num(v?.errors),
    }))
    // Sorted by cost descending — the SAME ordering the scraper's own console receipt uses, so the
    // terminal and this panel never disagree about which job is the expensive one. The extra
    // tie-breaks keep the order stable across polls when several jobs cost about nothing.
    .sort((a, b) => b.usd - a.usd || b.calls - a.calls || a.key.localeCompare(b.key));

  const bits = [
    `${calls.toLocaleString()} model call${calls === 1 ? "" : "s"}`,
    tok > 0 ? `${fmtTok(tok)} tokens` : "",
    // GUARDED: item_count is 0 for most of a run's life, and dividing by it would render $Infinity.
    items > 0 ? `≈${fmtUsdFine(usd / items)} / item` : "",
    modelTime ? `${modelTime} model time` : "",
    errors > 0 ? `${errors} failed call${errors === 1 ? "" : "s"}` : "",
  ].filter(Boolean);

  return (
    <details className="aui-panel-cost">
      <summary>
        <span className="aui-panel-cost-top">
          <span className="aui-panel-cost-label">Model cost</span>
          <span
            className="aui-panel-cost-usd"
            title="Estimated from list token prices — the token counts are measured, the dollar figure is a convenience."
          >
            ≈{fmtUsd(usd)}
          </span>
        </span>
        <span className="aui-panel-cost-sub">{bits.join(" · ")}</span>
      </summary>

      {jobs.length > 0 && (
        <div className="aui-panel-cost-jobs">
          {jobs.map((j) => {
            // Share is only meaningful against a non-zero total; an all-error run records calls with
            // zero tokens, and "0%" on every row would be noise dressed as information.
            const share = usd > 0 ? (j.usd / usd) * 100 : null;
            return (
              <div className="aui-panel-cost-job" key={j.key}>
                <span className="aui-panel-cost-job-name" title={j.key}>
                  {JOB_LABEL[j.key] ?? j.key}
                </span>
                <span className="aui-panel-cost-job-usd">≈{fmtUsd(j.usd)}</span>
                {share !== null && (
                  <span className="aui-panel-cost-job-pct">
                    {share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`}
                  </span>
                )}
                <span className="aui-panel-cost-job-meta">
                  {j.calls.toLocaleString()} call{j.calls === 1 ? "" : "s"} · {fmtTok(j.inTok)} in ·{" "}
                  {fmtTok(j.outTok)} out
                  {j.errors > 0 && (
                    // A job burning tokens on failures is the single most actionable thing this
                    // table can show, so it gets its own colour rather than blending into the meta.
                    <span className="aui-panel-cost-job-err"> · {j.errors} failed</span>
                  )}
                </span>
                {share !== null && (
                  <span className="aui-panel-cost-bar" aria-hidden="true">
                    {/* floored at a hairline so a real-but-tiny slice is still visible */}
                    <span style={{ width: `${Math.min(100, Math.max(share, share > 0 ? 1.5 : 0))}%` }} />
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </details>
  );
}

/* ── HOW EACH PAGE WAS READ ───────────────────────────────────────────────────────────────────────
   The cost ledger above says what the run SPENT. This says what it DIDN'T: pages the extractor read
   straight from the page's own machine-readable markup never reached the model at all, and that is
   the single largest lever on this scraper's bill (the extract job is ~98% of its model spend).
   A total alone cannot show it — a run that got cheaper and a run that simply scraped fewer pages
   look identical — so the ratio is the thing worth rendering.

   ⚠️ READ PRESENCE, NEVER EQUALITY. `_extraction` is written at exactly ONE site in
   ai_web_scraper.py (:1124) and only on the deterministic path, so "the key is there" IS the
   signal. Matching its literal value would be a trap: it has ALREADY changed once, from "jsonld" to
   "structured", between two reads of the same file while this component was being written. A
   literal match would then have silently reported every page as model-read — a WRONG cost claim,
   which is far worse than no claim. Hence: any value counts as model-free, with one explicit escape
   hatch below so a future `_extraction:"model"` is counted correctly rather than inverted. */
const MODEL_EXTRACTION = new Set(["model", "llm", "ai", "mistral", "gpt"]);

/* Cosmetic only — the count never depends on this map. An unrecognised mode renders its raw token,
   so a newly-added extractor is identifiable and greppable on screen instead of silently dropped.
   `jsonld` is kept so scrapes recorded under the older name still read in English. */
const EXTRACTION_LABEL: Record<string, string> = {
  structured: "the page's own structured markup",
  jsonld: "the page's own structured markup",
  microdata: "the page's own structured markup",
  rss: "a feed",
};

/** Split the fetched pages by how they were read. Pure and exported so it can be tested against a
    payload produced by the real scraper, rather than a hand-copy of this logic drifting beside it. */
export function classifyExtraction(pages?: ScrapePage[] | null) {
  let free = 0;
  let model = 0;
  let unknown = 0;
  const modes = new Map<string, number>();
  for (const p of pages ?? []) {
    const d = p?.data;
    // A page we cannot classify is counted as NEITHER. Folding it into "model" would inflate the
    // model side on no evidence; folding it into "free" would overstate the saving. It is held out
    // of the denominator and reported separately, so the two numbers shown always add up.
    if (!d || typeof d !== "object") {
      unknown += 1;
      continue;
    }
    const raw = (d as Record<string, unknown>)._extraction;
    const mode = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!mode || MODEL_EXTRACTION.has(mode)) {
      model += 1;
      continue;
    }
    free += 1;
    modes.set(mode, (modes.get(mode) ?? 0) + 1);
  }
  return { free, model, unknown, known: free + model, modes: [...modes.entries()] };
}

function ExtractionSplit({ pages }: { pages?: ScrapePage[] }) {
  const { free, model, unknown, known, modes } = useMemo(
    () => classifyExtraction(pages),
    [pages],
  );

  /* THE DEGRADE GATE. `free === 0` covers two situations the payload CANNOT tell apart: a scrape
     recorded before provenance existed, and one where the deterministic path simply never fired.
     Rendering "0 of 40 read without a model call" would assert the second while possibly meaning
     the first, so nothing renders and this panel is byte-identical to how it has always looked —
     which also covers the `/result` KG-history branch, whose `pages` is always `[]`
     (server.py:24239). Provenance present ⇒ the split is provable ⇒ show it. */
  if (free <= 0) return null;

  const pct = known > 0 ? (free / known) * 100 : 0;
  const pctText = pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`;
  const labelFor = (m: string) => EXTRACTION_LABEL[m] ?? m;
  const from =
    modes.length === 1
      ? labelFor(modes[0][0])
      : modes.map(([m, n]) => `${labelFor(m)} (${n})`).join(", ");

  const sub = [
    `read from ${from}`,
    model > 0 ? `${model} page${model === 1 ? "" : "s"} needed the model` : "",
    // The scraper's own log for this path calls it "~1 extract call" saved per page, so this is its
    // wording, not a new claim — and it keeps the ≈ the rest of the cost surface uses, because a
    // retried page could have cost more than one.
    `≈${free} extract call${free === 1 ? "" : "s"} avoided`,
    // Says WHY they are out of the count rather than just labelling them "unclassified": the
    // denominator above excludes them, so the reader is owed the reason the numbers don't sum.
    unknown > 0 ? `${unknown} page${unknown === 1 ? "" : "s"} carried no extraction record` : "",
  ].filter(Boolean);

  return (
    <div className="aui-panel-extract">
      <div className="aui-panel-extract-top">
        <span className="aui-panel-extract-head">
          {model === 0
            ? `All ${known} page${known === 1 ? "" : "s"} read without a model call`
            : `${free} of ${known} pages read without a model call`}
        </span>
        <span className="aui-panel-extract-pct">{pctText}</span>
      </div>
      {/* Decorative: every number it encodes is already in the text above and below it. */}
      <span className="aui-panel-extract-bar" aria-hidden="true">
        <span style={{ width: `${Math.min(100, Math.max(pct, 1.5))}%` }} />
      </span>
      <div className="aui-panel-extract-sub">{sub.join(" · ")}</div>
    </div>
  );
}

/* ── HOW EACH PAGE WAS FETCHED ────────────────────────────────────────────────────────────────────
   The block above says how each page was READ. This says how it was FETCHED, and it is the other
   half of the same argument: once a domain hands us a challenge clearance, the rest of its pages
   are a cookie replay over curl_cffi instead of a browser navigation. Measured live, that is
   2.45s → 0.11s on the same domain — a 22x difference the user has no way to see, because a run
   that got faster and a run that simply scraped fewer pages produce the identical page count.

   ⚠️ THE DEGRADE GATE IS `receipt == null`, NOT `cheap === 0` — and that is deliberately UNLIKE
   `ExtractionSplit` above, which cannot tell "no provenance recorded" from "the fast path never
   fired" and so must hide both. Here the server has already separated them: it returns null for
   every no-data case and a validated receipt otherwise. So `cheap: 0` is a MEASURED zero and it
   renders — "0 of 9 pages served without a browser" is a true and useful sentence, and collapsing
   it into silence would be the same C10 error in the other direction.

   The numbers are the server's; nothing is recomputed here. */

/** The rendered form of a clearance receipt, or null when there is nothing to claim. Pure and
    exported so it can be tested against a payload the server actually produced, rather than a
    hand-copy of this logic drifting beside it (the same discipline `classifyExtraction` gets). */
export function summariseClearance(c?: ScrapeClearance | null) {
  if (!c) return null;
  const cheap = num(c.cheap);
  const browser = num(c.browser);
  const pages = cheap + browser;
  // Belt to the server's braces. It already rejects these, but this component must never divide by
  // zero or print a ratio out of a payload it did not verify itself.
  if (pages <= 0 || cheap < 0 || browser < 0) return null;

  const pct = (cheap / pages) * 100;
  const sub = [
    browser > 0
      ? `${browser} page${browser === 1 ? "" : "s"} needed the browser`
      : "the browser was never launched after the first clearance",
    // Says WHY a page fell back rather than leaving the reader to assume the tier simply was not
    // tried: a declined page IS counted in `browser`, so without this the two numbers look unrelated.
    num(c.declined) > 0
      ? `${num(c.declined)} fell back on a re-challenge`
      : "",
    num(c.domains) > 0
      ? `${num(c.domains)} domain${num(c.domains) === 1 ? "" : "s"} cleared`
      : "",
    // ≈ because it is a per-domain mean differenced against each cheap fetch, not a stopwatch on a
    // counterfactual — the same honesty marker the cost surface uses for its estimated dollars.
    num(c.seconds_saved) > 0 ? `≈${fmtDur(num(c.seconds_saved))} saved` : "",
  ].filter(Boolean);

  return {
    cheap,
    browser,
    pages,
    pct,
    head:
      browser === 0
        ? `All ${pages} page${pages === 1 ? "" : "s"} served without a browser`
        : `${cheap} of ${pages} pages served without a browser`,
    pctText: pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`,
    sub: sub.join(" · "),
  };
}

/* ── WHY THE PAGE COUNT IS WHAT IT IS ─────────────────────────────────────────────────────────────
   Every other receipt in this file explains what the run COLLECTED. This one explains what it did
   NOT, and it exists because "I chose 10 pages per site and got one page from a site with twenty"
   was unanswerable from this panel. Three genuinely different causes produced identical-looking
   output, and the panel showed a bare domain with no badge for all three:

     · the publisher DISALLOWS us — measured on trustpilot.com and reddit.com, both serving
       `User-agent: * / Disallow: /`, i.e. 3 of one run's 22 domains could never be fetched at all.
       Compliance, not a failure, and the reader is owed the distinction.
     · the next-page READER FAULTED — its blanket `except` returns "this page has no next page", so
       the crawl stops at page 1 and reports complete. A bug wearing a plausible verdict.
     · the page was fetched and yielded NOTHING — which used to be erased from the run file
       entirely, taking 20 of 31 pages with it and leaving a 100%-clean-looking crawl.

   Renders nothing when there is nothing to say, so a healthy run is byte-identical to before.
   ⚠️ It deliberately does NOT show "0 refused / 0 faults" on an otherwise clean run: a card that
   appears on every run to say nothing happened is noise, and noise is what stops the real one being
   read. When the card is already up for one reason, a clean reading on another IS shown — that is
   the reading that makes a low page count trustworthy rather than suspicious. */
export function summariseReach(
  compliance?: ScrapeCompliance | null,
  faults?: ScrapePaginationFaults | null,
  pages?: ScrapePage[] | null,
) {
  const refused = num(compliance?.robots_refused);
  const refusedSites = num(compliance?.robots_domains);
  const faulted = num(faults?.count);
  // An empty page is EVIDENCE and is now preserved in the run file, so it can finally be counted.
  // `_empty_reason` separates "the user's own exclusions removed these" from "the extractor found
  // nothing" — two facts a single "empty" count would merge into an accusation.
  let emptyExtract = 0;
  let emptyExcluded = 0;
  for (const p of pages ?? []) {
    const d = p?.data as Record<string, unknown> | null | undefined;
    if (!d || typeof d !== "object") continue;
    const items = Array.isArray((d as { items?: unknown }).items)
      ? ((d as { items: unknown[] }).items)
      : null;
    if (items === null || items.length > 0) continue;
    if ((d as { _empty_reason?: unknown })._empty_reason === "excluded_by_user_exclusions") emptyExcluded += 1;
    else emptyExtract += 1;
  }
  if (refused <= 0 && faulted <= 0 && emptyExtract <= 0 && emptyExcluded <= 0) return null;

  const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const lines: { key: string; text: string; tone: "info" | "warn" }[] = [];
  if (refused > 0) {
    lines.push({
      key: "robots",
      tone: "info",
      text: `${pl(refused, "URL", "URLs")}${refusedSites > 0 ? ` across ${pl(refusedSites, "site", "sites")}` : ""}`
        + " excluded by robots.txt — those publishers disallow our crawler. Compliance, not a failure;"
        + " they were skipped before they could use up a page budget.",
    });
  }
  if (faulted > 0) {
    lines.push({
      key: "faults",
      tone: "warn",
      text: `the next-page reader faulted on ${pl(faulted, "page", "pages")} — those sites may hold`
        + " more pages than were fetched. This is a bug on our side, not a property of the site.",
    });
  } else if (lines.length > 0) {
    lines.push({
      key: "faults-clean",
      tone: "info",
      text: "the next-page reader ran clean on every page, so the pages-per-site counts above are"
        + " what the sites actually offered.",
    });
  }
  if (emptyExtract > 0) {
    lines.push({
      key: "empty",
      tone: "warn",
      text: `${pl(emptyExtract, "page", "pages")} fetched but yielded no items — the page was`
        + " reached and read, and nothing extractable was found on it.",
    });
  }
  if (emptyExcluded > 0) {
    lines.push({
      key: "excluded",
      tone: "info",
      text: `${pl(emptyExcluded, "page", "pages")} emptied by your own exclusion terms.`,
    });
  }
  return { head: "Why the page count is what it is", lines };
}

function CrawlReach({
  compliance, faults, pages,
}: {
  compliance?: ScrapeCompliance | null;
  faults?: ScrapePaginationFaults | null;
  pages?: ScrapePage[] | null;
}) {
  const s = useMemo(() => summariseReach(compliance, faults, pages), [compliance, faults, pages]);
  if (!s) return null;
  return (
    <div className="aui-panel-extract aui-panel-tier">
      <div className="aui-panel-extract-top">
        <span className="aui-panel-extract-head">{s.head}</span>
      </div>
      {s.lines.map((l) => (
        <div key={l.key} className="aui-panel-extract-sub" data-tone={l.tone}>{l.text}</div>
      ))}
    </div>
  );
}

function ClearanceSplit({ clearance }: { clearance?: ScrapeClearance | null }) {
  const s = useMemo(() => summariseClearance(clearance), [clearance]);
  if (!s) return null;
  return (
    /* Same visual family as the extraction note above — one-line panel facts sitting under the
       stats — so it borrows those classes wholesale rather than duplicating their values into a
       second block that can drift. `aui-panel-tier` carries only the deltas. */
    <div className="aui-panel-extract aui-panel-tier">
      <div className="aui-panel-extract-top">
        <span className="aui-panel-extract-head">{s.head}</span>
        <span className="aui-panel-extract-pct">{s.pctText}</span>
      </div>
      {/* Decorative: every number it encodes is already in the text above and below it.
          The 1.5% floor keeps a tiny-but-real share visible — but it is floored only ABOVE zero,
          because this block (unlike the one above) does render a measured zero, and a sliver of
          bar under "0 of 9" would draw a share that was measured not to exist. */}
      <span className="aui-panel-extract-bar" aria-hidden="true">
        <span style={{ width: s.pct <= 0 ? "0%" : `${Math.min(100, Math.max(s.pct, 1.5))}%` }} />
      </span>
      <div className="aui-panel-extract-sub">{s.sub}</div>
    </div>
  );
}

/* ── WHAT DYNAMIC PAGINATION RECOVERED ────────────────────────────────────────────────────────────
   The two blocks above are about pages. This one is about what was INSIDE them, and it is the only
   receipt here that can change a number the user already believes.

   A load-more or infinite-scroll list used to give up its first screen and nothing else, and the
   run reported that as a completed page — so "8 items" and "8 items, and there were 50" were
   indistinguishable. Measured on the fixture corpus, exhausting the list takes 10 → 40 items on an
   infinite feed, and 50 items out of a virtualised list that never had more than 8 nodes in the DOM
   at once. That difference is invisible in a page count, which is exactly why it gets a line.

   ⚠️ THE CAP WARNING IS THE POINT OF THIS BLOCK, not a decoration on it. `capped > 0` means at
   least one list stopped on a budget instead of on the end of the list, so the item count is a
   FLOOR. Rendering that number bare would be the failure this whole rebuild keeps closing — a
   truncated result presented as a complete one. The server refuses to send a receipt that cannot
   answer the question (`capped` is required there, never defaulted to 0), so by the time it reaches
   this function the honest answer always exists.

   ⚠️ AND NO BAR, unlike both siblings. Their bars encode a real proportion — cheap of total, markup
   of total. There is no denominator here: nothing knows how long the list actually was, which is
   the entire reason `capped` has to be stated in words. A bar would have to be drawn from
   capped/pages, i.e. a progress bar that fills up as the news gets worse. */

/** The rendered form of an exhaust receipt, or null when there is nothing to claim. Pure and
    exported for the same reason `summariseClearance` is: so it can be tested against a payload the
    server actually produced rather than a hand-copy of this logic drifting beside it. */
export function summariseExhaust(e?: ScrapeExhaust | null) {
  if (!e) return null;
  const pages = num(e.pages);
  const items = num(e.items);
  const capped = num(e.capped);
  // Belt to the server's braces — it rejects all of these, but this component must never print a
  // count out of a payload it did not check itself.
  if (pages <= 0 || items < 0 || capped < 0 || capped > pages) return null;

  const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const kinds = e.kinds ?? {};
  const detail = [
    // Named in the user's language, not the probe's enum.
    num(kinds.load_more) > 0 ? `${num(kinds.load_more)} load-more` : "",
    num(kinds.infinite_scroll) > 0 ? `${num(kinds.infinite_scroll)} infinite-scroll` : "",
    num(e.steps) > 0 ? pl(num(e.steps), "step", "steps") : "",
    // Says the endpoint was FOUND, never what it was: the URL carries session tokens and stays
    // server-side (see `_scrape_exhaust_receipt`). "walkable" is the part worth surfacing anyway —
    // it means the rest of the list can be paged without a browser at all.
    num(e.endpoints) > 0
      ? `${pl(num(e.endpoints), "list endpoint", "list endpoints")} found${
          num(e.walkable) > 0 ? ` (${num(e.walkable)} pageable directly)` : ""
        }`
      : "",
  ].filter(Boolean);

  return {
    pages,
    items,
    capped,
    // "recovered" and not "found": these are items the run would NOT have had without exhausting
    // the list, which is the fact being reported.
    head: `${pl(pages, "page", "pages")} exhausted · ${pl(items, "item", "items")} recovered`,
    sub: detail.join(" · "),
    /* Present ⇔ the count is a floor. Worded so it survives being read alone, because on a narrow
       rail this is the line that wraps. "every list" (not "all N lists") when nothing finished,
       because that is the case where the total is least knowable and the plainest phrasing is the
       one that says so. */
    warn:
      capped > 0
        ? `${
            capped === pages && pages > 1
              ? "every list"
              : `${capped} ${capped === 1 ? "list" : "lists"}`
          } hit a limit before the end — ${items} is a floor, not the total`
        : "",
  };
}

function ExhaustSplit({ exhaust }: { exhaust?: ScrapeExhaust | null }) {
  const s = useMemo(() => summariseExhaust(exhaust), [exhaust]);
  if (!s) return null;
  return (
    /* Wears the sibling classes so the four receipts read as one group; `aui-panel-exhaust` carries
       only the deltas (no bar, and the warning row). */
    <div className="aui-panel-extract aui-panel-tier aui-panel-exhaust">
      <div className="aui-panel-extract-top">
        <span className="aui-panel-extract-head">{s.head}</span>
      </div>
      {s.sub && <div className="aui-panel-extract-sub">{s.sub}</div>}
      {/* Not `aria-hidden`, and not colour alone: the triangle is real text and the sentence states
          the consequence, so the warning survives a screen reader and a monochrome display. */}
      {s.warn && (
        <div className="aui-panel-exhaust-warn" role="status">
          <span aria-hidden="true">⚠</span> {s.warn}
        </div>
      )}
    </div>
  );
}

/* ── WHAT WAS DROPPED BEFORE IT WAS COUNTED ───────────────────────────────────────────────────────
   The mirror of the block above, and it belongs next to it for exactly that reason: `ExhaustSplit`
   says the real list was LONGER than the number on screen, this says the collected set was.

   ⚠️ A MEASURED ZERO RENDERS AS NOTHING, and that is a deliberate choice rather than an oversight.
   "0 duplicates dropped" is a true statement about a run and a completely uninteresting one — it is
   the default outcome, and printing it on every scrape would bury the case that matters. What must
   never happen is the inverse: an UNREADABLE receipt rendering as "0 dropped", which asserts
   something nobody measured. The server closes that off by returning the whole receipt as absent
   when any required field is unreadable, so by the time it arrives here a zero is a real zero.

   No bar, on the same grounds as `ExhaustSplit`: `dropped/seen` is a proportion, but drawing it
   would make a well-behaved crawl of a repetitive site look like a problem. The threshold is stated
   instead, because "how similar did two things have to be" is the only question a reader has. */
/** Exported for the same reason `summariseExhaust` and `summariseClearance` are: so the rendering
 *  can be checked against a payload the server actually produced rather than a hand-copy of it. */
export function summariseDedup(d?: ScrapeDedup | null) {
  if (!d) return null;
  const seen = num(d.items_seen);
  const dropped = num(d.duplicates_dropped);
  if (dropped <= 0 || seen <= 0 || dropped > seen) return null;
  const top = Object.entries(d.by_domain ?? {})
    .slice(0, 3)
    .map(([h, n]) => `${h} ${n}`)
    .join(" · ");
  return {
    head: `${dropped.toLocaleString()} near-duplicate ${dropped === 1 ? "item" : "items"} dropped of ${seen.toLocaleString()} collected`,
    sub: [
      top,
      typeof d.hamming_threshold === "number"
        ? `matched within ${d.hamming_threshold} bits`
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

function DedupSplit({ dedup }: { dedup?: ScrapeDedup | null }) {
  const s = useMemo(() => summariseDedup(dedup), [dedup]);
  if (!s) return null;
  return (
    <div className="aui-panel-extract aui-panel-tier aui-panel-exhaust">
      <div className="aui-panel-extract-top">
        <span className="aui-panel-extract-head">{s.head}</span>
      </div>
      {s.sub && <div className="aui-panel-extract-sub">{s.sub}</div>}
    </div>
  );
}

/* ── THE WORKSPACE'S REMAINING ALLOWANCE ──────────────────────────────────────────────────────────
   The odd one out here, and placed apart from the four receipts for that reason: everything above
   is a fact about THIS run, and this is workspace state that decides whether there can be a NEXT
   one. The server resolves it from the CALLER, not from the job.

   ⚠️ IT IS SILENT ALMOST ALWAYS, BY DESIGN. `summariseQuota` returns null when quotas are off and
   when the workspace is comfortably under every ceiling, which is the normal case — a permanent
   "2 of 20 scrapes used" line on every panel is noise that teaches people to stop reading it. It
   speaks in exactly three situations: the allowance is spent, a ceiling is close, or the numbers
   could not be READ — and that third one prints no number at all, because the state is zero-filled
   on a failed read and "0 of 20 used" would be a fabricated measurement. */
function QuotaLine({ quota }: { quota?: ScrapeQuota | null }) {
  const s = useMemo(() => summariseQuota(quota), [quota]);
  if (!s) return null;
  return (
    <div
      className={cn(
        "aui-panel-quota",
        s.tone === "blocked" && "aui-panel-quota--blocked",
        s.tone === "unknown" && "aui-panel-quota--unknown",
      )}
      role="status"
    >
      <span className="aui-panel-quota-head">{s.head}</span>
      <span className="aui-panel-quota-sub">{s.sub}</span>
    </div>
  );
}

/* ── WHAT A PROMPT-DRIVEN RUN ACTUALLY COLLECTED ──────────────────────────────────────────────────
   When the user said in plain language what to pull out, the answer is a TABLE — rows of the thing
   they asked for, with their own columns. Rendering it as the prose line every other scrape item
   uses would throw away the entire point of asking: the whole reason to name `monthly_price` is to
   be able to read the prices down a column and compare them.

   ⚠️ THE DEGRADE GATE, same discipline as ExtractionSplit above. `fields` is written by
   `ai_web_scraper.envelope_item` and ONLY on the prompt-driven path, so its presence IS the signal
   that this run was prompt-driven — nothing here needs the server to declare it. No item carries a
   payload ⇒ nothing renders ⇒ an ordinary scrape's panel is byte-identical to how it has always
   looked. That also covers the `/result` KG-history branch, whose items are rebuilt from
   `structured_fields` and carry no `fields` key (server.py `_persisted_workspace_scrapes`). */
const FIELD_ROWS_SHOWN = 40;

function ExtractedFields({
  items,
  schema,
}: {
  items?: ScrapeItem[] | null;
  schema?: ExtractSchema | null;
}) {
  const rows = useMemo(() => itemsWithFields(items), [items]);
  const cols = useMemo(() => fieldColumns(rows, schema), [rows, schema]);

  if (rows.length === 0 || cols.length === 0) return null;

  // The item name comes from the schema when the server recorded one, else from the items' own
  // `type` (which envelope_item sets to the schema's item_name) — so the heading is right either
  // way, and falls back to a neutral word rather than inventing a label.
  const itemName = schema?.item_name || rows.find((r) => r.type)?.type || "";
  const shown = rows.slice(0, FIELD_ROWS_SHOWN);

  return (
    <>
      <div className="aui-panel-sec">
        Extracted{itemName ? ` ${humanizeFieldName(String(itemName))}` : " fields"}
        <span className="aui-panel-sec-n">
          {rows.length} row{rows.length === 1 ? "" : "s"}
        </span>
      </div>
      <div className="aui-panel-fields">
        <table className="aui-panel-fields-table">
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c} scope="col" title={c}>
                  {humanizeFieldName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={`${i}-${r._url ?? ""}`}>
                {cols.map((c) => {
                  const v = formatFieldValue((r.fields ?? {})[c]);
                  return (
                    <td key={c} title={v || undefined}>
                      {/* An empty cell is left EMPTY, not filled with a dash or a "n/a": the page
                          did not state this field, and a placeholder reads as data. */}
                      {v}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > shown.length && (
        <div className="aui-panel-fields-more">
          Showing the first {shown.length} of {rows.length} — all of them are in the knowledge graph.
        </div>
      )}
    </>
  );
}

function ScrapeBody() {
  // The panel is opened FOR a specific scrape (panel-store carries its id), so it must poll THAT
  // one. Polling the bare endpoint returned whichever run started most recently — so opening the
  // panel for one conversation's scrape could show another's progress, and its Stop would have
  // stopped the wrong job.
  const { query, seeds, scrapeId } = usePanel();
  const threadId = useAuiState((s: any) => {
    const item = s.threads?.threadItems?.find((t: any) => t.id === s.threads?.mainThreadId);
    const id = String(item?.remoteId || item?.id || "");
    return id.startsWith("__LOCALID_") ? "" : id;
  });
  // A bare /status or /result request is intentionally forbidden here. Those legacy endpoints
  // fall back to a workspace's newest job, which made one chat's "Jiffy shirts" panel show an
  // unrelated completed run. Every live panel request carries BOTH immutable identities.
  const scopeQS = useMemo(() => {
    if (!scrapeId || !threadId) return "";
    const qs = new URLSearchParams({ scrape_id: scrapeId, thread_id: threadId });
    return `?${qs.toString()}`;
  }, [scrapeId, threadId]);
  const scopeKey = `${threadId}:${scrapeId || ""}`;
  const canPoll = !!scopeQS;
  const [status, setStatus] = useState<ScrapeStatus | null>(null);
  const [result, setResult] = useState<ScrapeResult | null>(null);
  // A response is only rendered while it belongs to the panel's CURRENT scope. This prevents one
  // paint of the previous scrape's stats when a user opens a fresh run before its first poll lands.
  const [loadedScope, setLoadedScope] = useState("");
  const [stopping, setStopping] = useState(false);
  // THE LEDGER IS HELD SEPARATELY FROM `status`, and STICKILY. Its source file is rewritten
  // non-atomically on every URL outcome, so a poll landing mid-write reads truncated JSON and the
  // server answers `llm: null` — and a `status` restart (or the fail-closed ownership branch) omits
  // it too. Reading it straight off `status` would make the whole cost block blink out and back on
  // a healthy run. Keeping the last good value means a transient never un-tells the user something
  // true; a genuinely absent ledger stays null and renders nothing.
  const [llm, setLlm] = useState<ScrapeLlm | null>(null);
  // Sticky for the SAME reason, out of the SAME file: a mid-write poll blanks both receipts at
  // once, and letting the fetch-tier line blink out mid-run would un-tell the user something true.
  const [clearance, setClearance] = useState<ScrapeClearance | null>(null);
  // Sticky on the SAME grounds, out of the SAME file. It matters a little more here than for its
  // siblings: this receipt is the one carrying the cap warning, and a mid-write poll blanking it
  // would briefly un-say "the list may hold more" — the one sentence that must not flicker.
  const [exhaust, setExhaust] = useState<ScrapeExhaust | null>(null);
  // Sticky out of the SAME sidecar, for the SAME reason as its three siblings above.
  const [dedup, setDedup] = useState<ScrapeDedup | null>(null);
  // Sticky out of the SAME sidecar, same reason again — and these two are the pair that explain a
  // LOW PAGE COUNT, which is the question a reader actually arrives with when a 10-pages/site run
  // returns one page from a site they know has twenty.
  const [compliance, setCompliance] = useState<ScrapeCompliance | null>(null);
  const [pagFaults, setPagFaults] = useState<ScrapePaginationFaults | null>(null);
  /* NOT out of the sidecar — this one is read from the database per poll, and it is kept only
     because the fail-closed not-owner branch omits it entirely (as it omits every other receipt),
     which would blink the line out mid-run. Every poll that HAS a reading overwrites, so a stale
     value can never outlive a fresher one: the allowance genuinely changes as runs complete, and
     pinning the first reading would leave a "low" warning up after the window had rolled. */
  const [quota, setQuota] = useState<ScrapeQuota | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  // Self-rescheduling setTimeout, NOT setInterval: a slow response can then never stack
  // requests. `alive` guards every setState after unmount. The terminal-status early return
  // is what stops an eternal poll on a finished scrape. And the visibility gate matters
  // because the shell hides the chat with display:none, which pauses PAINT but not JS —
  // without it this would hammer the backend from every other section of the app.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let idles = 0;                       // consecutive polls that showed nothing running
    const IDLE_RETRIES = 12;             // ≈1 min of slow retries before giving up
    setStatus(null);
    setResult(null);
    setLoadedScope("");
    // The sticky ledger belongs to ONE run: re-opening the panel for a different scrape must not
    // keep showing the previous run's cost until the new one has made its first model call.
    setLlm(null);
    setClearance(null);
    setExhaust(null);
    setDedup(null);
    setCompliance(null);
    setPagFaults(null);
    // Not reset: the allowance belongs to the WORKSPACE, not to the run being watched, so it is
    // still true across a switch from one scrape's panel to another's.
    // Do not "helpfully" omit an unavailable id. The backend's backwards-compatible bare
    // endpoint means omission is a request for unrelated global history, not a harmless no-op.
    if (!scopeQS || !scrapeId) return;
    const tick = async () => {
      if (!alive) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        timer = setTimeout(tick, 4000);
        return;
      }
      try {
        const [st, rs] = await Promise.all([
          fetch(`${API_BASE}/api/webscrape/status${scopeQS}`, { credentials: "include" }).then((r) => r.json()),
          fetch(`${API_BASE}/api/webscrape/result${scopeQS}`, { credentials: "include" }).then((r) => r.json()),
        ]);
        if (!alive) return;
        // Fail closed if a backend/proxy ever returns a different run. Rendering it would turn a
        // wrong but plausible result into apparent evidence for this user's request.
        if (String(st?.scrape_id || "") !== scrapeId) {
          setStatus({
            status: "error",
            error: "The server did not return this scrape's run ID, so its progress was not shown.",
          });
          setResult(null);
          setLoadedScope(scopeKey);
          return;
        }
        if (rs?.scrape_id && String(rs.scrape_id) !== scrapeId) {
          setStatus({
            status: "error",
            error: "The server returned a different scrape, so its progress was not shown.",
          });
          setResult(null);
          setLoadedScope(scopeKey);
          return;
        }
        setStatus(st);
        setResult(rs);
        setLoadedScope(scopeKey);
        // Advance the ledger only on a real reading. `calls > 0` is the gate that keeps a
        // freshly-started run (ledger present, nothing called yet) from flashing an empty receipt.
        if (st?.llm && num(st.llm.calls) > 0) setLlm(st.llm as ScrapeLlm);
        // No `> 0` gate needed here, unlike the ledger above: the server only ever emits this key
        // once at least one page has been fetched, so its mere presence IS the real reading.
        if (st?.clearance) setClearance(st.clearance as ScrapeClearance);
        // Same terms as `clearance`: the server only emits this key once a page has actually been
        // driven to exhaustion (it requires `pages > 0`), so its presence IS the real reading.
        if (st?.exhaust) setExhaust(st.exhaust as ScrapeExhaust);
        // Same terms again: the server drops the whole receipt rather than emit an unreadable one,
        // so its presence IS the real reading.
        if (st?.dedup) setDedup(st.dedup as ScrapeDedup);
        if (st?.compliance) setCompliance(st.compliance as ScrapeCompliance);
        if (st?.pagination_faults) setPagFaults(st.pagination_faults as ScrapePaginationFaults);
        // Validated here rather than trusted, exactly like the four above — `normalizeQuota`
        // returns null for any shape it cannot stand behind, so a bad payload shows nothing
        // instead of a plausible-looking allowance.
        const qn = normalizeQuota(st?.quota);
        if (qn) setQuota(qn);
        // Only a TERMINAL status ends the poll. `idle` does NOT mean finished — the server answers
        // `{status:"idle"}` whenever it can't attribute the caller to the scrape's owning workspace
        // (`_scrape_owned_by_caller` fails CLOSED), and it also resets to idle across a restart
        // before `_webscrape_restore` re-attaches. Treating that as terminal is what made a live
        // scrape look permanently dead: one such response and this effect ([] deps) never re-armed.
        //
        // But `idle` is ALSO the honest answer for "nothing is running", so retrying can't be
        // unlimited: `/webscrape/result` falls through to `_persisted_workspace_scrapes`, a 5000-row
        // KG scan, on every call. Give it a bounded number of slow retries, then stop.
        const s = String(st?.status || "");
        if (s === "done" || s === "stopped" || s === "error") return;
        if (s !== "running") {
          idles += 1;
          if (idles > IDLE_RETRIES) return;   // genuinely nothing to watch → stop scanning
          timer = setTimeout(tick, 5000);     // lost sight of it → keep watching, just slower
          return;
        }
        idles = 0;
      } catch {
        /* ride over a blip and keep polling */
      }
      timer = setTimeout(tick, 2000);
    };
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // Keyed on the scrape being watched: re-opening the panel for a DIFFERENT run has to re-arm the
    // poll, or it keeps asking about the first one forever (the deps were [] when there could only
    // ever be one scrape). The idle-retry reasoning above is unchanged.
  }, [scopeQS, scrapeId, scopeKey]);

  const scopedStatus = loadedScope === scopeKey ? status : null;
  const scopedResult = loadedScope === scopeKey ? result : null;

  const logs = scopedStatus?.logs ?? [];
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);

  const running = scopedStatus?.status === "running";
  const here = currentSource(logs);

  /* The sites being scraped, keyed by DOMAIN so one site paginated 6 deep is one row with its
     real logo and a page count — not six near-identical URL rows. Seeds give the list the
     moment the scrape starts (before any page lands); `result.pages` then fills in what has
     actually been fetched, and surfaces any site the crawl reached that wasn't a seed. */
  const liveHosts = useMemo(() => {
    const m = new Map<string, number>();
    for (const u of seeds) {
      const h = hostOf(u);
      if (h) m.set(h, m.get(h) ?? 0);
    }
    for (const p of scopedResult?.pages ?? []) {
      const h = hostOf(p?.url);
      if (h) m.set(h, (m.get(h) ?? 0) + 1);
    }
    return [...m.entries()];
  }, [seeds, scopedResult?.pages]);

  /* The pinned extraction schema, read from wherever the server happens to record it. Purely
     cosmetic — it orders and names the columns; the table renders from the items alone if it is
     absent, which is what keeps this working against a server that records nothing. */
  const extractSchema = useMemo(
    () =>
      normalizeSchema(scopedStatus?.extract_schema) ??
      normalizeSchema(scopedStatus?.schema) ??
      normalizeSchema(scopedResult?.extract_schema),
    [scopedStatus?.extract_schema, scopedStatus?.schema, scopedResult?.extract_schema],
  );

  const stop = async () => {
    if (!scopeQS) return;
    setStopping(true);
    try {
      const r = await fetch(`${API_BASE}/api/webscrape/stop${scopeQS}`, {
        method: "POST",
        credentials: "include",
      }).then((x) =>
        x.json(),
      );
      // The backend sets status:"stopped" BEFORE returning, so the next poll is
      // authoritative; only un-stick the button if it refused outright.
      if (!r?.ok) setStopping(false);
    } catch {
      setStopping(false);
    }
  };

  return (
    <>
      <div className="aui-panel-head">
        <div className="min-w-0 flex-1">
          <div className="aui-panel-title" id="aui-panel-title">
            {query || scopedStatus?.query || "Web scrape"}
          </div>
          <div className="aui-panel-sub">
            <StatusPill status={scopedStatus?.status} />
            {scrapeConfigLabel(scopedStatus, scopedResult) && (
              <span>· {scrapeConfigLabel(scopedStatus, scopedResult)}</span>
            )}
            {here && <span className="truncate">· {here}</span>}
          </div>
        </div>
        {running && (
          <button
            type="button"
            className="aui-panel-stop"
            onClick={stop}
            disabled={stopping}
            title="Stop the scrape (partial results are kept)"
          >
            <SquareIcon className="size-3" fill="currentColor" />
            {stopping ? "Stopping…" : "Stop"}
          </button>
        )}
        <button
          type="button"
          className="aui-panel-x"
          aria-label="Close panel"
          onClick={() => usePanel.getState().close()}
        >
          <XIcon className="size-4" />
        </button>
      </div>

      <div className="aui-side-panel-body">
        <div className="aui-panel-stats">
          <div>
            <b>{scopedResult?.page_count ?? 0}</b>
            <span>pages scraped</span>
          </div>
          <div>
            <b>{scopedResult?.item_count ?? 0}</b>
            <span>items extracted</span>
          </div>
          <div>
            <b>{liveHosts.length || seeds.length || 0}</b>
            <span>sources</span>
          </div>
        </div>

        {/* What the scrape actually cost. Renders NOTHING unless the run carries a ledger, so a
            pre-ledger run is byte-identical to before. Deliberately NOT a fourth stat tile: the
            three above are measured COUNTS and this is a list-price ESTIMATE, and giving an
            estimate the same 17px headline rank as three ground-truth facts would misrepresent it.
            It sits with them, one step down, marked ≈, and opens into the per-job split. */}
        <ScrapeCost llm={llm} items={num(scopedResult?.item_count)} />

        {/* …and what it avoided spending. Deliberately a SIBLING of the cost card, not a row inside
            it: `ScrapeCost` returns null when the run made zero model calls, and a run where EVERY
            page was read from markup is exactly the run where "no model call" matters most. Nesting
            it would have hidden the best result the feature can produce. */}
        <ExtractionSplit pages={scopedResult?.pages} />

        {/* …and how it fetched them. A THIRD sibling rather than a row inside either card above:
            it is a fact about the FETCH, not about the model bill, and the run where it matters
            most — every page after the first served by a cookie replay — is exactly the run where
            `ScrapeCost` may have returned null and taken this down with it. Renders nothing until
            the run's sidecar carries the receipt, so a scrape without it is byte-identical to
            before: this block does not exist. */}
        <ClearanceSplit clearance={clearance} />

        {/* …and why the page count is what it is. A FIFTH sibling, and the one a reader arrives
            looking for when a site they know has twenty pages returned one. Renders nothing when
            every source was crawlable, the reader never faulted and no page came back empty. */}
        <CrawlReach compliance={compliance} faults={pagFaults} pages={scopedResult?.pages} />

        {/* …and what dynamic pagination pulled out of the pages once they were open. A FOURTH
            sibling, for the same reason the third is one: it is a fact about the ITEMS, not about
            the bill or the fetch, and the run where it matters most is a cheap markup-read crawl
            where both cards above may have returned null. Renders nothing until the run's sidecar
            carries the receipt, so a scrape without it is byte-identical to before. */}
        <ExhaustSplit exhaust={exhaust} />

        {/* …and its mirror: what was thrown away before it was counted. A FIFTH sibling on the
            same reasoning — `capped` and `duplicates_dropped` are the two facts that change what
            "items extracted" in the stat row above actually means, and one of them was already
            shown while the other was written to the sidecar and read by nobody. */}
        <DedupSplit dedup={dedup} />

        {/* the not-owner /status branch omits kg_ingest entirely → always optional-chain */}
        {scopedStatus?.kg_ingest?.status && (
          <div className="aui-panel-kg">
            Knowledge graph: {scopedStatus.kg_ingest.phase || scopedStatus.kg_ingest.status}
            {typeof scopedStatus.kg_ingest.received_items === "number"
              ? ` · ${scopedStatus.kg_ingest.received_items} items`
              : ""}
            {/* ⚠️ THE ONE NUMBER THAT EXPLAINS A GAP THE USER WOULD OTHERWISE FIND ALONE. The line
                above counts what the scrape COLLECTED; the admission gate can keep some of it out
                of the graph, and until now nothing said so — the Sources tab showed 174, the Data
                section held 124, and the difference was recorded only in a `review_queue` table no
                endpoint reads. Silent when nothing was held back, and absent (not "0") when the
                stage has not run, so an unmeasured value never reads as a measured one. */}
            {typeof scopedStatus.kg_ingest.held_back?.count === "number"
              && scopedStatus.kg_ingest.held_back.count > 0
              ? ` · ${scopedStatus.kg_ingest.held_back.count} held back (not in Data)`
              : ""}
          </div>
        )}
        {/* Below the run's own receipts on purpose: this is not about the scrape being watched, it
            is about whether there can be another one. Silent unless it has something to say. */}
        <QuotaLine quota={quota} />

        {!canPoll && (
          <div className="aui-panel-err">
            Live progress needs this chat's run ID. Start a new scrape from the setup card.
          </div>
        )}
        {scopedStatus?.error && <div className="aui-panel-err">{scopedStatus.error}</div>}
        {scopedStatus?.status === "stopped" && (
          <div className="aui-panel-note">
            Stopped — the {scopedResult?.page_count ?? 0} pages already scraped are kept.
          </div>
        )}

        {/* ABOVE the activity log deliberately: on a prompt-driven run this IS the result, and the
            log is the receipt for how it was obtained. Renders nothing on an ordinary scrape. */}
        <ExtractedFields items={scopedResult?.items} schema={extractSchema} />

        <div className="aui-panel-sec">Activity</div>
        <div className="aui-scrape-log" ref={logRef}>
          {logs.length === 0 ? (
            <div className="aui-panel-empty">Waiting for the first page…</div>
          ) : (
            logs.slice(-400).map((l, i) => (
              <div key={`${i}-${l.slice(0, 24)}`} className="aui-scrape-log-line">
                {l}
              </div>
            ))
          )}
        </div>

        {liveHosts.length > 0 && (
          <>
            <div className="aui-panel-sec">Sources being scraped</div>
            <ul className="aui-panel-seeds">
              {liveHosts.slice(0, 60).map(([h, pages]) => (
                <li key={h}>
                  <Favicon domain={h} size={14} />
                  <span className="truncate">{h}</span>
                  {pages > 0 && (
                    <span className="aui-panel-seed-n">
                      {pages} page{pages === 1 ? "" : "s"}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

function SourcesBody() {
  const { sources, activeUrl } = usePanel();
  const active = useMemo(
    () => sources.find((s) => s.url === activeUrl) ?? sources[0],
    [sources, activeUrl],
  );

  return (
    <>
      <div className="aui-panel-head">
        <div className="min-w-0 flex-1">
          <div className="aui-panel-title" id="aui-panel-title">
            Sources
          </div>
          <div className="aui-panel-sub">
            {sources.length} site{sources.length === 1 ? "" : "s"} used for this answer
          </div>
        </div>
        <button
          type="button"
          className="aui-panel-x"
          aria-label="Close panel"
          onClick={() => usePanel.getState().close()}
        >
          <XIcon className="size-4" />
        </button>
      </div>

      <div className="aui-side-panel-body">
        {active && (
          <div className="aui-src-detail">
            <div className="aui-src-detail-top">
              <Favicon domain={active.domain} size={28} />
              <div className="min-w-0">
                <div className="aui-src-detail-title">{active.title}</div>
                <div className="aui-src-detail-domain">{active.domain}</div>
              </div>
            </div>
            {active.snippet && <p className="aui-src-detail-snip">{active.snippet}</p>}
            <a
              className="aui-src-open"
              href={active.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLinkIcon className="size-3.5" /> Open in new tab
            </a>
            <div className="aui-src-detail-url">{active.url}</div>
          </div>
        )}

        <div className="aui-panel-sec">All sources</div>
        <ul className="aui-src-list">
          {sources.map((s) => (
            <li key={s.url}>
              <button
                type="button"
                className={cn("aui-src-tile", s.url === active?.url && "is-on")}
                onClick={() => usePanel.getState().openSources(sources, s.url)}
              >
                <span className="aui-src-idx">{s.index}</span>
                <Favicon domain={s.domain} size={16} />
                <span className="min-w-0 flex-1">
                  <span className="aui-src-tile-title">{s.title}</span>
                  <span className="aui-src-tile-domain">{s.domain}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/* ── ARTIFACT ─────────────────────────────────────────────────────────────────────────────────────
   An attached file, shown as ITSELF plus the exact text the model was given for it.

   Two panes, and the second one is the point. A preview that only rendered the document would leave
   the interesting question — "what did the AI actually read from this?" — unanswerable, and for an
   OCR'd screenshot or a converted spreadsheet that is precisely what you want to check. So the panel
   shows the file, and then the extracted text with its engine and character count named.

   Nothing here is a new rendering stack. The ladder is ported from `components/storage/FileViewer.js`
   (the app's real file viewer) but the COMPONENT is not reused: it portals itself into
   `#atmos-overlay-root`, outside `.auic`, and is styled with the app's own tokens — dropping it in
   here would drag the app palette into the chat's token set. The bytes come from the storage routes
   that already serve every other file in the product. */

type ArtifactRec = {
  ok?: boolean;
  name?: string;
  mime?: string;
  /** the extension the SERVER resolved (chat_artifacts `_record`) — trusted over re-splitting
      the display name, which can be truncated or carry a dot in a folder-ish label */
  ext?: string;
  kind?: string;
  size_bytes?: number;
  text?: string;
  chars?: number;
  engine?: string;
  has_text?: boolean;
  has_bytes?: boolean;
  note?: string;
  error?: string;
  /** how much of `chars` this response actually carries — the stored copy is capped shorter */
  shown_chars?: number;
  text_truncated?: boolean;
};

// The complete set chat_files.py can assign (grep `engine, mime =` there). Kept identical to
// components/initiatives/FilesView.js. The `vision` / `vision+ppocr` keys are retained ONLY to
// label attachments STORED before 2026-08-02 — the pipeline cannot emit them any more.
const ENGINE_LABEL: Record<string, string> = {
  ppocr: "PP-OCRv6 medium (OCR)",
  pypdf: "pypdf (PDF text layer)",
  markitdown: "MarkItDown",
  kreuzberg: "Kreuzberg",
  text: "read as text",
  "vision+ppocr": "AI vision + OCR (retired)",
  vision: "AI vision (retired)",
};

function prettyBytes(n: number | undefined) {
  const b = Number(n || 0);
  if (!b) return "";
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
  return `${(b / (1024 * 1024)).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function ArtifactBody() {
  const { artifactId, artifactName, artifactMime } = usePanel();
  const [rec, setRec] = useState<ArtifactRec | null>(null);
  const [loading, setLoading] = useState(true);
  // office → converted-PDF readiness: 'probing' | 'ready' | 'unavailable'. Probing FIRST triggers the
  // disk-cached LibreOffice conversion server-side, so the iframe that follows is a cache hit rather
  // than a long blank frame. MUST be the dedicated /preview/status route, never a HEAD on /preview —
  // FastAPI's APIRoute registers only the methods it was given, so a HEAD probe gets a 405.
  const [office, setOffice] = useState<"probing" | "ready" | "unavailable">("probing");
  const urls = useMemo(() => (artifactId ? artifactUrls(artifactId) : null), [artifactId]);

  useEffect(() => {
    let alive = true;
    setRec(null);
    setLoading(true);
    if (!artifactId) {
      setLoading(false);
      return undefined;
    }
    getChatAttachment(artifactId)
      .then((d: ArtifactRec) => {
        if (!alive) return;
        setRec(d);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setRec({ ok: false, error: "Couldn't load this file." });
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [artifactId]);

  const kind = rec?.kind || "";
  useEffect(() => {
    if (kind !== "office" || !artifactId || !urls) {
      setOffice("probing");
      return undefined;
    }
    let alive = true;
    setOffice("probing");
    fetch(urls.officeStatus)
      .then((r) => (r.ok ? r.json() : { ready: false }))
      .then((d) => {
        if (alive) setOffice(d?.ready ? "ready" : "unavailable");
      })
      .catch(() => {
        if (alive) setOffice("unavailable");
      });
    return () => {
      alive = false;
    };
  }, [kind, artifactId, urls]);

  const name = rec?.name || artifactName || "Attachment";
  const mime = rec?.mime || artifactMime || "";
  const text = rec?.text || "";

  /* ── the DOCUMENT BODY for everything that isn't image/pdf/office/media ──────────────────────
     Two sources, and the difference matters. The raw bytes are the FILE; `rec.text` is what the
     extractor produced and is hard-capped at 60,000 chars by `storage.register`. So when the
     server is willing to serve the bytes as text we fetch them (the whole file, correctly), and
     otherwise we fall back to the extracted text — which is still the right preview for e.g. an
     .svg (its source) and costs no extra request. */
  const ext = useMemo(() => {
    const n = (rec?.ext || "").toLowerCase();
    if (n) return n;
    const b = name.toLowerCase();
    return b.includes(".") && !b.endsWith(".") ? b.split(".").pop()! : "";
  }, [rec?.ext, name]);
  const delim = delimiterFor(ext);
  const inline = useMemo(() => inlineRenderMode(name, mime), [name, mime]);
  const [body, setBody] = useState<string | null>(null);
  const [bodyState, setBodyState] = useState<"idle" | "loading" | "done">("idle");

  const needsBody = !!urls && rec?.has_bytes !== false && !!rec
    && !["image", "pdf", "office", "video", "audio"].includes(kind);

  useEffect(() => {
    setBody(null);
    setBodyState("idle");
    if (!needsBody || !urls) return undefined;
    if (inline !== "text") {
      // The server would send this as a download; don't ask for it. The extracted text is the
      // best available rendering.
      if (text) setBody(text);
      return undefined;
    }
    let alive = true;
    setBodyState("loading");
    fetch(urls.raw)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => {
        if (!alive) return;
        setBody(t);
        setBodyState("done");
      })
      .catch(() => {
        if (!alive) return;
        // Network/authz failure on the bytes — the extracted text still renders the file.
        setBody(text || null);
        setBodyState("done");
      });
    return () => {
      alive = false;
    };
  }, [needsBody, urls, inline, text]);
  const sub = [
    prettyBytes(rec?.size_bytes),
    rec?.chars ? `${rec.chars.toLocaleString()} chars read` : "",
    rec?.engine ? ENGINE_LABEL[rec.engine] || rec.engine : "",
  ]
    .filter(Boolean)
    .join(" · ");

  let doc: React.ReactNode = null;
  if (!urls || rec?.has_bytes === false) {
    // The text still exists — only the bytes were not kept (over the Storage blob cap, or Storage
    // disabled). Say which, rather than showing a broken frame.
    doc = null;
  } else if (kind === "image") {
    // `inline === 'self'` means the SERVER will hand these bytes back as their own image type.
    // When it won't — .heic/.heif/.avif/.tif, which no target browser decodes and which
    // `_IMG_EXT_MIME` therefore omits on purpose — pointing an <img> at the raw URL yields the
    // classic broken-image icon on a perfectly good file. The server already rasters those to a
    // real jpeg/png at /thumbnail; use it. `onError` covers the rest: any other reason the raw
    // bytes fail to decode falls back to the same raster instead of a broken tile.
    doc = (
      <img
        className="aui-art-img"
        src={inline === "self" ? urls.raw : urls.thumb}
        alt={name}
        onError={(e) => {
          const el = e.currentTarget;
          if (el.dataset.fellBack === "1") return;
          el.dataset.fellBack = "1";
          el.src = urls.thumb;
        }}
      />
    );
  } else if (kind === "pdf") {
    doc = <iframe className="aui-art-frame" src={urls.raw} title={name} />;
  } else if (kind === "office") {
    doc =
      office === "ready" ? (
        <iframe className="aui-art-frame" src={urls.office} title={name} />
      ) : office === "probing" ? (
        <div className="aui-panel-empty aui-art-msg">
          <Loader2Icon className="size-3.5 animate-spin" /> Preparing preview…
        </div>
      ) : (
        <div className="aui-panel-empty aui-art-msg">
          No rendered preview for this file — its text is below.
        </div>
      );
  } else if (kind === "video") {
    doc = <video className="aui-art-frame" src={urls.raw} controls />;
  } else if (kind === "audio") {
    doc = <audio className="aui-art-audio" src={urls.raw} controls />;
  } else if (body !== null) {
    // EVERY remaining file — `text` is the extractor's universal fallback kind, so this arm is
    // .txt/.md/.csv/.tsv/.json/.xml/.log, all source code, .svg, and anything unrecognised. It used
    // to fall off the end of this chain with no document element at all.
    doc =
      delim ? (
        <TablePreview text={body} delim={delim} />
      ) : isMarkdownExt(ext) ? (
        <div className="aui-art-doc">
          <StaticMarkdown text={body} />
        </div>
      ) : (
        <CodePreview text={body} />
      );
  } else if (bodyState === "loading") {
    doc = (
      <div className="aui-panel-empty aui-art-msg">
        <Loader2Icon className="size-3.5 animate-spin" /> Loading preview…
      </div>
    );
  } else {
    // Honest, and specific about WHY. `.svg`/`.html` are attachment-only by design (SEC-019:
    // either can carry script that would run in our origin), and an archive or unknown binary has
    // nothing to render. The extracted text below is still the real answer for those.
    doc = (
      <div className="aui-panel-empty aui-art-msg">
        {["svg", "html", "htm", "xhtml"].includes(ext)
          ? "This file type isn’t rendered for safety — its text is below."
          : "No visual preview for this file type — its text is below."}
      </div>
    );
  }

  return (
    <>
      <div className="aui-panel-head">
        <div className="min-w-0 flex-1">
          <div className="aui-panel-title" id="aui-panel-title" title={name}>
            {name}
          </div>
          <div className="aui-panel-sub">
            <span className="truncate">{loading ? "Loading…" : sub || mime || "File"}</span>
          </div>
        </div>
        {urls && rec?.has_bytes !== false && (
          <a
            className="aui-panel-stop aui-art-dl"
            href={urls.download}
            download={name}
            title="Download the original file"
          >
            <DownloadIcon className="size-3" />
            Download
          </a>
        )}
        <button
          type="button"
          className="aui-panel-x"
          aria-label="Close panel"
          onClick={() => usePanel.getState().close()}
        >
          <XIcon className="size-4" />
        </button>
      </div>

      <div className="aui-side-panel-body">
        {rec?.ok === false ? (
          <div className="aui-panel-err">{rec.error || "Couldn't load this file."}</div>
        ) : null}

        {doc ? <div className="aui-art-stage">{doc}</div> : null}

        <div className="aui-panel-sec">
          <FileTextIcon className="size-3" /> What the AI read
        </div>
        {loading ? (
          <div className="aui-panel-empty">Loading…</div>
        ) : text ? (
          <>
            {/* Say so when this is not the whole thing. The panel's promise is "what the AI read",
                and the stored copy is capped shorter than the extraction the model received — a
                silently shortened transcript under that heading would be a lie. */}
            {rec?.text_truncated && (
              <div className="aui-panel-note">
                Showing the first {(rec.shown_chars ?? 0).toLocaleString()} of{" "}
                {(rec.chars ?? 0).toLocaleString()} characters. The model received all of them; only
                the stored copy shown here is capped.
              </div>
            )}
            <pre className="aui-art-text">{text}</pre>
          </>
        ) : (
          <div className="aui-panel-note">
            {rec?.note || "No readable text could be extracted from this file."}
          </div>
        )}
      </div>
    </>
  );
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function RecordBody() {
  const { recordId, recordLabel } = usePanel();
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Re-fetch whenever the citation (or an in-panel neighbor click) changes the target node.
  // `alive` guards a setState landing after the id has already moved on — chasing neighbors
  // fast enough to fire two fetches is the exact case this exists for.
  useEffect(() => {
    let alive = true;
    setDetail(null);
    setLoading(true);
    if (!recordId) {
      setLoading(false);
      return undefined;
    }
    getGraphNode(recordId).then((d) => {
      if (!alive) return;
      setDetail(d);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [recordId]);

  const title = cleanLabel(detail?.node?.label) || recordLabel || "Record";
  const sub = detailKind(detail, loading);

  return (
    <>
      <div className="aui-panel-head">
        <div className="min-w-0 flex-1">
          <div className="aui-panel-title" id="aui-panel-title">
            {title}
          </div>
          <div className="aui-panel-sub">
            <span className="truncate">{sub}</span>
          </div>
        </div>
        <button
          type="button"
          className="aui-panel-x"
          aria-label="Close panel"
          onClick={() => usePanel.getState().close()}
        >
          <XIcon className="size-4" />
        </button>
      </div>

      <div className="aui-side-panel-body">
        <NodeDetailBody
          detail={detail}
          loading={loading}
          onNavigate={(e: { id?: string; label?: string }) =>
            e?.id && usePanel.getState().openRecord(e.id, e.label)
          }
        />
      </div>
    </>
  );
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* One entry per PanelKind. Typed as Record<PanelKind, …> so adding a kind to the union without
   adding its body is a COMPILE error instead of a blank panel. */
/* A MODEL-AUTHORED HTML DOCUMENT, rendered live. Everything about the isolation lives in
   HtmlArtifactFrame — this body only supplies the chrome around it, which is deliberately OUTSIDE
   the frame so the document can never paint over its own provenance label. */
function HtmlBody() {
  const { htmlTitle, htmlDoc } = usePanel();
  return (
    <>
      <div className="aui-panel-head">
        <div className="min-w-0 flex-1">
          <div className="aui-panel-title" id="aui-panel-title" title={htmlTitle}>
            {htmlTitle || "Preview"}
          </div>
          <div className="aui-panel-sub">
            <span className="truncate">Live preview · runs isolated, offline</span>
          </div>
        </div>
        <button
          type="button"
          className="aui-panel-x"
          aria-label="Close panel"
          onClick={() => usePanel.getState().close()}
        >
          <XIcon className="size-4" />
        </button>
      </div>
      <div className="aui-side-panel-body">
        <HtmlArtifactFrame html={htmlDoc} title={htmlTitle || "Preview"} autoRun />
      </div>
    </>
  );
}

/* THE DRAFTED PAGE. Read-only by construction: `pageBlocks` is plain data the store already holds,
   and `BlocksPreview` is a pure renderer — no editor, no refs, no fetch, and critically no path
   that can mint a `page_sheets` row the way a live `SheetBlock` does. "Export to Pages" lives on
   the CARD in the transcript, not here: the export is a commit, and a commit belongs next to the
   conversation that produced it, where its result is visible in the message history. */
function PageDraftBody() {
  const { pageTitle, pageIcon, pageBlocks } = usePanel();
  return (
    <>
      <div className="aui-panel-head">
        <div className="min-w-0 flex-1">
          <div className="aui-panel-title" id="aui-panel-title" title={pageTitle}>
            {pageTitle || "Untitled page"}
          </div>
          <div className="aui-panel-sub">
            <span className="truncate">
              Draft preview · {pageBlocks.length} block{pageBlocks.length === 1 ? "" : "s"} · not created yet
            </span>
          </div>
        </div>
        <button
          type="button"
          className="aui-panel-x"
          aria-label="Close panel"
          onClick={() => usePanel.getState().close()}
        >
          <XIcon className="size-4" />
        </button>
      </div>
      <div className="aui-side-panel-body">
        {pageBlocks.length ? (
          <BlocksPreview blocks={pageBlocks} title={pageTitle} icon={pageIcon} />
        ) : (
          <div className="aui-panel-empty">This draft has no content yet.</div>
        )}
      </div>
    </>
  );
}

const PANEL_BODIES: Record<PanelKind, () => React.ReactNode> = {
  scrape: () => <ScrapeBody />,
  sources: () => <SourcesBody />,
  record: () => <RecordBody />,
  artifact: () => <ArtifactBody />,
  page: () => <PageDraftBody />,
  html: () => <HtmlBody />,
};

export function SidePanel() {
  const open = usePanel((s) => s.open);
  const kind = usePanel((s) => s.kind);

  // THE PANEL BELONGS TO A THREAD. It is ONE global (zustand) mount shared by every conversation and
  // it carried no owner — so opening a preview in thread A and switching to thread B left A's
  // artifact docked beside B's messages, reading as if it belonged to B. Reported exactly that way.
  // The REMOTE id is the right identity, not `threadListItem.id`: the latter is the runtime's local
  // handle and is a `__LOCALID_…` placeholder until the thread is persisted (the same trap §0bo hit
  // when stamping chat attachments), so keying on it would fire a spurious close on every new chat.
  const activeThread = useAuiState(
    (s: any) =>
      s.threads?.threadItems?.find((t: any) => t.id === s.threads?.mainThreadId)?.remoteId ?? null,
  );
  useEffect(() => {
    usePanel.getState().syncThread(activeThread || null);
  }, [activeThread]);

  // flag → animate → unmount.
  //
  // `mounted` is a SEPARATE state from `open`, and that separation is the whole trick: React
  // renders before it runs effects, so gating the return on `open || leaving` would unmount
  // the panel on the very render where open flips false — the exit effect would then set
  // `leaving` on an element that no longer exists and no animation would ever play. (The
  // livechat rail avoids this because its PARENT holds it mounted; here the component owns
  // its own lifetime, so it has to hold itself.) `mounted` only goes false on the timer.
  const [leaving, setLeaving] = useState(false);
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      setLeaving(false);
      return undefined;
    }
    if (!mounted) return undefined;          // was never open — nothing to animate out
    if (reducedMotion()) {
      setMounted(false);
      return undefined;
    }
    setLeaving(true);
    const t = setTimeout(() => {
      setLeaving(false);
      setMounted(false);
    }, EXIT_MS);
    return () => clearTimeout(t);
    // `mounted` is read but deliberately not a dep: re-running on its own change would
    // restart the exit timer mid-flight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const headRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open && headRef.current) headRef.current.focus();
  }, [open, kind]);

  /* This is a RIGHT-docked panel, so its grip goes on the LEFT edge — the hook derives that
     from `side`. 340 is the CSS default in aichat.css; the floor keeps a source tile and its
     domain on one line, the ceiling stops the rail crowding out the thread it annotates
     (the thread column is flex-1 and shrinks to match). `position:relative` is set here rather
     than in aichat.css because the grip pins to this element; the panel already declares
     `will-change:transform`, so it is a containing block either way and nothing re-stacks.

     AN ARTIFACT GETS ITS OWN WIDTH. A source list reads fine at 340px; a PDF page or a
     spreadsheet does not — so the artifact kind persists under a different key with a wider
     default and ceiling, and the two never overwrite each other. */
  // A DRAFTED PAGE is a document too — it wants the document width, not the source-list width, and
  // its own key so resizing a page preview does not resize the file previews (and vice versa).
  const railCfg =
    kind === "artifact"
      ? { storageKey: "chat-side-panel-artifact", defaultWidth: 520, min: 320, max: 900 }
      : kind === "page"
        ? { storageKey: "chat-side-panel-page", defaultWidth: 560, min: 340, max: 900 }
        : kind === "html"
          // A rendered web page needs the most room of any panel body, and its OWN key so resizing
          // a preview never resizes the file/page rails (sharing a key makes two rails fight).
          ? { storageKey: "chat-side-panel-html", defaultWidth: 680, min: 360, max: 1100 }
        : { storageKey: "chat-side-panel", defaultWidth: 340, min: 280, max: 640 };
  const rail = useResizable({
    ...railCfg, side: "right", label: "Resize the detail panel",
  });

  /* The hook's own restore effect applies a stored width when the key changes, but does nothing
     when the new key has never been dragged — so the first artifact would open at whatever width
     the sources rail was left at. Apply the kind's default in exactly that case. */
  const setRailWidth = rail.setWidth;
  useEffect(() => {
    if (typeof window === "undefined") return;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(RAIL_WIDTH_PREFIX + railCfg.storageKey);
    } catch {
      /* private mode — the default is the right answer anyway */
    }
    if (stored == null) setRailWidth(railCfg.defaultWidth);
    // Keyed on the storage key alone: the other config values are derived from it, and depending on
    // the whole object would re-run on every render (it is a fresh literal each time).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [railCfg.storageKey]);

  // Hooks must run on every render, so the early return sits BELOW them.
  if (!mounted || !kind) return null;

  return (
    <aside
      ref={headRef}
      tabIndex={-1}
      className="aui-side-panel"
      style={{ width: rail.width, position: "relative" }}
      data-leaving={leaving ? "1" : undefined}
      role="dialog"
      aria-labelledby="aui-panel-title"
      /* deliberately NOT aria-modal and no focus trap — the thread stays usable */
    >
      {/* An explicit map, not a ternary chain. `sources` used to be the FALL-THROUGH arm, so adding a
          kind and forgetting to extend the chain rendered an empty sources body rather than failing —
          a silent wrong answer. Every kind now names its own component and an unknown one renders
          nothing at all, which is visible. */}
      {PANEL_BODIES[kind]?.() ?? null}
      <ResizeHandle {...rail.handleProps} />
    </aside>
  );
}

export function PanelEmptyIcon() {
  return <GlobeIcon className="size-4" />;
}
