/* Pure helpers for the AI-web-scrape wizard's two new capabilities:
   (a) PASTE YOUR OWN URLs instead of searching, and (b) say IN PLAIN LANGUAGE what to extract.

   Everything here is a pure function with no React and no fetch, so it can be reasoned about (and
   tested) on its own rather than through the card. The card owns the network and the state; this
   file owns the *rules*.

   ⚠️ THE URL CHECKS BELOW ARE A UX AFFORDANCE, NOT A SECURITY CONTROL. The authority on whether a
   URL may be fetched is the server's SSRF gate (`security/net_guard.assert_public_url`), which does
   real DNS resolution and therefore sees things a browser regex never can — a public name that
   resolves into the private range, a redirect, an IDN homograph. This module exists so an obvious
   typo is caught before a round trip and so the user is told WHICH line is wrong; it must never be
   read as "these URLs are safe", and nothing here may ever be used to skip the server check. */

/* ── what to extract ───────────────────────────────────────────────────────────────────────────── */

/** One field of a derived extraction schema, exactly as `ai_web_scraper.derive_extraction_schema`
 *  emits it. `type` and `description` are optional on purpose: the model is asked for them, and a
 *  reply that omits one is still a usable schema, so the preview must render a field without them
 *  rather than dropping it (a dropped field is a field the user is never told about). */
export type SchemaField = {
  name: string;
  type?: string;
  description?: string;
};

export type ExtractSchema = {
  /** singular noun for one record — "pricing_tier", "job_posting". */
  item_name: string;
  fields: SchemaField[];
};

/** Example asks shown under the extraction box. Deliberately concrete and shaped like the thing the
 *  schema deriver is good at — a repeated record with a few stated fields — rather than a vague
 *  "summarise the page", which produces a schema nobody wanted. */
export const EXTRACTION_EXAMPLES: string[] = [
  "every pricing tier and what it includes",
  "each job title, location and salary",
  "product name, price and star rating",
];

/** The backend caps the derived schema (`SCRAPER_SCHEMA_MAX_FIELDS`, default 12). Mirrored here only
 *  so the preview can say "showing all N" honestly; the cap is enforced server-side, not here. */
export const SCHEMA_MAX_FIELDS = 12;

/** Accept a derived schema off the wire, or null.
 *
 *  Tolerant by design: it reads either the bare `{item_name, fields}` object or an envelope that
 *  carries it under `schema` / `extract_schema`, because the endpoint that returns it is being
 *  written alongside this card. A payload with no usable field is `null`, NOT an empty schema —
 *  `{}` means "extract normally" everywhere in the scraper, and an empty field list rendered as a
 *  preview would promise the user a table with no columns. */
export function normalizeSchema(payload: unknown): ExtractSchema | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const inner =
    (root.schema as Record<string, unknown> | undefined) ??
    (root.extract_schema as Record<string, unknown> | undefined) ??
    root;
  if (!inner || typeof inner !== "object") return null;

  const rawFields = (inner as Record<string, unknown>).fields;
  if (!Array.isArray(rawFields)) return null;

  const seen = new Set<string>();
  const fields: SchemaField[] = [];
  for (const f of rawFields) {
    if (!f || typeof f !== "object") continue;
    const rec = f as Record<string, unknown>;
    const name = String(rec.name ?? "").trim();
    // A nameless field cannot be rendered, cannot be matched to an extracted value, and cannot be
    // named in an error — it is not a field.
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const type = String(rec.type ?? "").trim();
    const description = String(rec.description ?? "").trim();
    fields.push({
      name,
      type: type || undefined,
      description: description || undefined,
    });
  }
  if (fields.length === 0) return null;

  const itemName = String((inner as Record<string, unknown>).item_name ?? "").trim();
  return { item_name: itemName || "item", fields };
}

/** `pricing_tier` → `pricing tier`. Used for headings only — the wire name is what the data is
 *  keyed by and is always shown verbatim in the field table. */
export function humanizeFieldName(name: string): string {
  return String(name || "").replace(/[_-]+/g, " ").trim();
}

/* ── pasted URLs ───────────────────────────────────────────────────────────────────────────────── */

/** One line of the paste box, after parsing. `raw` is what the user typed — kept so the row that
 *  reports a problem shows THEIR text, not our rewrite of it. */
export type UrlLine = {
  /** the user's own text for this line, trimmed */
  raw: string;
  /** the URL we would send; "" when the line could not be parsed */
  url: string;
  ok: boolean;
  /** why it was refused / adjusted — always specific, never "invalid input" */
  note?: string;
  /** true when we added a scheme the user didn't type; shown so the rewrite is never silent */
  normalized: boolean;
  /** set after a start attempt: the SERVER refused this one, with its reason */
  serverError?: string;
};

const MAX_URLS = 200;

/** Hostnames a browser can name but the server's SSRF gate will refuse. Listed so the row can say
 *  so up front instead of the user spending a round trip to find out. NOT a security boundary — the
 *  server decides; this only spares an obvious dead end. */
function privateHostNote(host: string): string | null {
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) {
    return "local addresses can't be scraped — the server only fetches public sites";
  }
  if (h === "[::1]" || h === "0.0.0.0") {
    return "loopback addresses can't be scraped — the server only fetches public sites";
  }
  // Dotted-quad literals in the private / link-local / loopback ranges.
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (
      a === 10 ||
      a === 127 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254)
    ) {
      return "private network addresses can't be scraped — the server only fetches public sites";
    }
  }
  return null;
}

/* A token that could plausibly be an address: it declares a scheme, or it has a dot with something
   on both sides. Used to pull the URLs out of a pasted SENTENCE without turning every other word
   into its own error row. */
const HAS_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const HAS_DOMAIN_DOT = /[^\s.,]\.[^\s.,]/;

/* Separators between pasted addresses: any newline, any semicolon, and a comma ONLY when it is
   followed by whitespace, the end, or the start of another URL.
   ⚠️ The comma lookahead is load-bearing, not fussiness — a comma is a legal path character and
   real URLs contain one (a maps link is `/@40.7,-74.0`). Splitting on every comma would tear that
   in half and report the user's own valid URL as two broken ones. */
const URL_SEPARATOR = /[\r\n;]+|,(?=\s|$)|,(?=[a-zA-Z][a-zA-Z0-9+.-]*:\/\/)/;

/** The address-shaped tokens on one pasted line.
 *
 *  A line holding several space-separated URLs yields all of them. A line holding a URL inside
 *  prose ("check out https://x.com/pricing") yields just the URL. A line holding NO address at all
 *  is returned WHOLE — reporting "not a valid web address" once against the text the user actually
 *  typed, instead of once per word, which is what makes the error list readable. */
function addressTokens(line: string): string[] {
  const t = line.trim();
  if (!t) return [];
  const toks = t.split(/\s+/).filter(Boolean);
  if (toks.length === 1) return toks;
  const urlish = toks.filter((x) => HAS_SCHEME.test(x) || HAS_DOMAIN_DOT.test(x));
  return urlish.length > 0 ? urlish : [t];
}

/** Split a paste box into one checked URL per address.
 *
 *  "Paste your URLs" is answered with a copied column, a copied CSV cell, and a copied sentence, so
 *  all three are read. Order is preserved, blanks are dropped silently (a blank line is not a
 *  mistake), and a duplicate is KEPT as a visible row that says it is a duplicate rather than
 *  vanishing — a URL you pasted and cannot find is worse than a URL that tells you it is already in
 *  the list. */
export function parseUrlList(text: string): UrlLine[] {
  const tokens = String(text || "")
    .split(URL_SEPARATOR)
    .flatMap((line) => addressTokens(line ?? ""));

  const out: UrlLine[] = [];
  const seen = new Set<string>();

  for (const raw of tokens) {
    if (out.length >= MAX_URLS) {
      out.push({
        raw,
        url: "",
        ok: false,
        normalized: false,
        note: `more than ${MAX_URLS} URLs — the rest were not read`,
      });
      break;
    }

    // A scheme we can't fetch is a distinct, nameable mistake — say which scheme.
    const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(raw)?.[1]?.toLowerCase();
    if (scheme && scheme !== "http" && scheme !== "https") {
      out.push({
        raw,
        url: "",
        ok: false,
        normalized: false,
        note: `only http and https can be scraped — this is ${scheme}:`,
      });
      continue;
    }

    const normalized = !scheme;
    let parsed: URL;
    try {
      parsed = new URL(normalized ? `https://${raw}` : raw);
    } catch {
      out.push({ raw, url: "", ok: false, normalized: false, note: "not a valid web address" });
      continue;
    }

    // ⚠️ ORDER MATTERS, and getting it wrong was a real defect: `localhost` has no dot, so the
    // dot-check below fired first and told the user "no domain in this address" about a host they
    // had spelled perfectly. A refusal whose REASON is wrong is barely better than a generic one —
    // the whole point of this list is to name the actual problem — so the specific verdict is
    // reached first and the structural one is the fallback.
    const priv = privateHostNote(parsed.hostname);
    if (priv) {
      out.push({ raw, url: "", ok: false, normalized: false, note: priv });
      continue;
    }

    // `new URL("https://notadomain")` parses happily, so the dot is what separates a real host from
    // a stray word someone pasted along with their links.
    if (!parsed.hostname || (!parsed.hostname.includes(".") && !parsed.hostname.startsWith("["))) {
      out.push({
        raw,
        url: "",
        ok: false,
        normalized: false,
        note: "no domain in this address",
      });
      continue;
    }

    const url = parsed.toString();
    if (seen.has(url)) {
      out.push({ raw, url, ok: false, normalized, note: "already in the list" });
      continue;
    }
    seen.add(url);
    out.push({
      raw,
      url,
      ok: true,
      normalized,
      note: normalized ? "read as https://" : undefined,
    });
  }

  return out;
}

/** The URLs actually worth sending. */
export function acceptedUrls(lines: UrlLine[]): string[] {
  return lines.filter((l) => l.ok).map((l) => l.url);
}

/* ── what the server said about them ───────────────────────────────────────────────────────────── */

export type UrlRejection = { url: string; reason: string };

const REASON_KEYS = ["reason", "error", "message", "detail", "why"] as const;

function reasonOf(rec: Record<string, unknown>): string {
  for (const k of REASON_KEYS) {
    const v = rec[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "refused by the server";
}

/** Pull per-URL refusals out of a `/api/webscrape/start` response.
 *
 *  Deliberately shape-tolerant. The requirement this serves is "name WHICH url failed and why,
 *  never a generic error", and the cost of guessing the response shape wrong is falling back to
 *  exactly the generic error we are trying to remove — so every plausible shape is read:
 *
 *      {rejected: [{url, reason}]}      {rejected: ["…"]}          {rejected_urls: [...]}
 *      {invalid_urls: [...]}            {url_errors: {url: why}}   {errors: [{url, error}]}
 *
 *  …plus the inverse: if the server reports only which URLs it ACCEPTED, anything we sent that is
 *  missing from that list was dropped, and saying "the server didn't accept this one" is still
 *  better than a whole-form error with no line named. */
export function normalizeRejections(payload: unknown, sent: string[] = []): UrlRejection[] {
  if (!payload || typeof payload !== "object") return [];
  const root = payload as Record<string, unknown>;
  const out: UrlRejection[] = [];
  const seen = new Set<string>();

  const push = (url: string, reason: string) => {
    const u = String(url || "").trim();
    if (!u || seen.has(u)) return;
    seen.add(u);
    out.push({ url: u, reason });
  };

  for (const key of ["rejected", "rejected_urls", "invalid_urls", "refused", "errors"]) {
    const v = root[key];
    if (Array.isArray(v)) {
      for (const entry of v) {
        if (typeof entry === "string") push(entry, "refused by the server");
        else if (entry && typeof entry === "object") {
          const rec = entry as Record<string, unknown>;
          const u = rec.url ?? rec.href ?? rec.link;
          if (typeof u === "string") push(u, reasonOf(rec));
        }
      }
    } else if (v && typeof v === "object") {
      // {rejected: {url: reason}}
      for (const [u, why] of Object.entries(v as Record<string, unknown>)) {
        push(u, typeof why === "string" && why.trim() ? why.trim() : "refused by the server");
      }
    }
  }

  const map = root.url_errors;
  if (map && typeof map === "object" && !Array.isArray(map)) {
    for (const [u, why] of Object.entries(map as Record<string, unknown>)) {
      push(u, typeof why === "string" && why.trim() ? why.trim() : "refused by the server");
    }
  }

  // The inverse reading — only when the server actually told us what it took, so a response that
  // simply doesn't mention URLs can never be misread as "all of them were dropped".
  const acc = root.accepted ?? root.accepted_urls ?? root.public_urls_used;
  if (out.length === 0 && Array.isArray(acc) && sent.length > 0) {
    const kept = new Set(acc.filter((x): x is string => typeof x === "string"));
    if (kept.size < sent.length) {
      for (const u of sent) if (!kept.has(u)) push(u, "the server did not accept this address");
    }
  }

  return out;
}

/* ── the extracted rows, for the result surface ────────────────────────────────────────────────── */

/** One item as the scraper emits it (`ai_web_scraper.envelope_item`). `fields` is the user's own
 *  requested payload and is present ONLY on a prompt-driven run — which is exactly what makes it
 *  the signal the panel keys on. */
export type ScrapeItem = {
  title?: string | null;
  text?: string | null;
  type?: string | null;
  date?: string | null;
  fields?: Record<string, unknown> | null;
  _url?: string | null;
};

/** Items that carry a custom payload. An empty `fields` object counts as none: the run was not
 *  prompt-driven, or that item's extraction produced nothing, and either way there is no column. */
export function itemsWithFields(items?: ScrapeItem[] | null): ScrapeItem[] {
  return (items ?? []).filter(
    (i) =>
      i &&
      i.fields &&
      typeof i.fields === "object" &&
      !Array.isArray(i.fields) &&
      Object.keys(i.fields).length > 0,
  );
}

/** Column order for the extracted-fields table.
 *
 *  The schema's own order first (it is the order the user was shown in the preview, so the table
 *  must not silently reorder it), then any key the extractor returned that the schema didn't name —
 *  appended rather than hidden, because a value that arrived and is not displayed is a value the
 *  user paid for and cannot see. */
export function fieldColumns(items: ScrapeItem[], schema?: ExtractSchema | null): string[] {
  const cols: string[] = [];
  const seen = new Set<string>();
  for (const f of schema?.fields ?? []) {
    if (f.name && !seen.has(f.name)) {
      seen.add(f.name);
      cols.push(f.name);
    }
  }
  for (const it of items) {
    for (const k of Object.keys(it.fields ?? {})) {
      if (!seen.has(k)) {
        seen.add(k);
        cols.push(k);
      }
    }
  }
  return cols;
}

/* ── the workspace's scrape allowance ──────────────────────────────────────────────────────────────
   `scraper_quota.py` puts a rolling-window ceiling on runs / pages / estimated-$ per workspace, and
   the server hands its state to the browser in TWO places:

     · `POST /api/webscrape/start` on a REFUSAL → `{ok:false, quota_blocked:true, error:<sentence>,
       quota:<state>}`, HTTP **200** (a plain dict — branch on `ok`, never on the status code).
     · `GET /api/webscrape/status` on every poll → `quota:<state>`, the CALLER's current usage.

   ⚠️ `degraded: true` MEANS THE NUMBERS ARE UNKNOWN, NOT THAT USAGE IS ZERO. The module fails OPEN
   on any database error or slowness and returns a ZEROED state carrying that flag — so a consumer
   that renders `used` without checking it prints "0 of 20 scrapes used" about a workspace whose
   usage it could not read. That is the §0ca C10 contract (a missing measurement and a measured zero
   must never render the same way), and it is why `summariseQuota` refuses to emit a single number
   when the flag is set. The server states the same rule at the `"quota"` key on /status.

   ⚠️ `remaining.*` IS `null` FOR "UNLIMITED", not 0 — a limit of 0 disables that ceiling entirely
   (`SCRAPER_QUOTA_RUNS=0` etc.). Coercing null to 0 would report an unlimited workspace as exhausted.

   Pure and exported for the same reason `summariseExhaust` is: so the rendering can be checked
   against a payload the server actually produced, rather than against a hand-copy of this logic. */

export type QuotaMetric = "runs" | "pages" | "usd";

export type ScrapeQuota = {
  enabled: boolean;
  /** true ⇒ every number below is UNKNOWN, not measured. Never render them. */
  degraded: boolean;
  window_hours: number;
  used: { runs: number; pages: number; usd: number };
  /** 0 on a metric means that ceiling is switched off. */
  limits: { runs: number; pages: number; usd: number };
  /** null on a metric means unlimited — NOT "none left". */
  remaining: { runs: number | null; pages: number | null; usd: number | null };
  blocked_by: QuotaMetric | null;
  reset_at: number | null;
  reset_at_iso: string | null;
};

/** How close to a ceiling counts as worth mentioning while nothing is wrong yet. A DISPLAY
 *  threshold only — enforcement is entirely server-side. Deliberately not zero: a line that only
 *  ever appears at the moment you are refused is a line that never helped anyone plan. */
export const QUOTA_LOW_FRACTION = 0.2;

const QUOTA_METRICS: QuotaMetric[] = ["runs", "pages", "usd"];

/** A finite, non-negative number, or null. ⚠️ `typeof true === "boolean"`, but `Number(true)` is 1 —
 *  so booleans are rejected explicitly, otherwise a writer emitting `runs: true` would render as the
 *  measurement "1". NaN / ±Infinity are rejected for the same reason: they are not counts. */
function qnum(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
  return v;
}

function qtriple(v: unknown, allowNull: boolean): Record<QuotaMetric, number | null> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const rec = v as Record<string, unknown>;
  const out = {} as Record<QuotaMetric, number | null>;
  for (const m of QUOTA_METRICS) {
    const raw = rec[m];
    if (allowNull && (raw === null || raw === undefined)) {
      out[m] = null;
      continue;
    }
    const n = qnum(raw);
    // A triple with an unreadable member is a triple we cannot reason about — reject the whole
    // state rather than substitute a zero for the one number we failed to read.
    if (n === null) return null;
    out[m] = n;
  }
  return out;
}

/** Read the quota state off a `/status` or `/start` payload, or null.
 *
 *  Tolerant about WHERE it sits (bare state, or under `quota`) and strict about WHAT it contains:
 *  a shape we cannot trust renders as absent, never as a reassuring zero. */
export function normalizeQuota(payload: unknown): ScrapeQuota | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const inner = (root.quota as Record<string, unknown> | undefined) ?? root;
  if (!inner || typeof inner !== "object" || Array.isArray(inner)) return null;
  // `used` + `limits` are the two the server always builds; their absence means this is not a
  // quota state at all (a /status payload with `quota: null`, or some other object entirely).
  const used = qtriple(inner.used, false);
  const limits = qtriple(inner.limits, false);
  if (!used || !limits) return null;
  const remaining = qtriple(inner.remaining, true) ?? { runs: null, pages: null, usd: null };

  const rawBlocked = inner.blocked_by;
  const blocked_by =
    typeof rawBlocked === "string" && (QUOTA_METRICS as string[]).includes(rawBlocked)
      ? (rawBlocked as QuotaMetric)
      : null;

  return {
    enabled: inner.enabled !== false,
    degraded: inner.degraded === true,
    window_hours: qnum(inner.window_hours) ?? 24,
    used: { runs: used.runs!, pages: used.pages!, usd: used.usd! },
    limits: { runs: limits.runs!, pages: limits.pages!, usd: limits.usd! },
    remaining,
    blocked_by,
    reset_at: qnum(inner.reset_at),
    reset_at_iso: typeof inner.reset_at_iso === "string" ? inner.reset_at_iso : null,
  };
}

/** `{ok:false, quota_blocked:true, …}` off a `/start` reply, or null.
 *
 *  ⚠️ KEYED ON THE EXPLICIT `quota_blocked` FLAG, never inferred from `blocked_by`. A workspace
 *  sitting exactly ON its ceiling carries `blocked_by` on every healthy `/status` poll too, so
 *  inferring would turn a running scrape into a phantom refusal. The backend sends this flag
 *  precisely so the client does not have to guess. */
export function readQuotaBlock(
  payload: unknown,
): { reason: string; quota: ScrapeQuota | null } | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  if (root.quota_blocked !== true) return null;
  const reason = typeof root.error === "string" ? root.error.trim() : "";
  return {
    // The server composes a complete, plain sentence naming the limit AND when it resets, and it is
    // rendered VERBATIM — re-deriving it here would risk contradicting the number that was enforced.
    // The fallback exists only so a flag with no sentence still says something true.
    reason: reason || "This workspace has used up its web-scrape allowance for now.",
    quota: normalizeQuota(root),
  };
}

const QUOTA_NOUN: Record<QuotaMetric, [string, string]> = {
  runs: ["scrape", "scrapes"],
  pages: ["page", "pages"],
  usd: ["", ""], // formatted as money, never pluralised
};

function quotaAmount(metric: QuotaMetric, n: number): string {
  if (metric === "usd") return `$${n.toFixed(2)}`;
  const [one, many] = QUOTA_NOUN[metric];
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** "20 of 20 scrapes" — the noun once, not twice. Naively pairing two `quotaAmount` calls reads
 *  "20 scrapes of 20 scrapes", which is the kind of wording that makes a real number look
 *  machine-generated and stops being read. */
function quotaRatio(metric: QuotaMetric, used: number, limit: number): string {
  if (metric === "usd") return `$${used.toFixed(2)} of $${limit.toFixed(2)}`;
  const [one, many] = QUOTA_NOUN[metric];
  return `${used.toLocaleString()} of ${limit.toLocaleString()} ${limit === 1 ? one : many}`;
}

/** "24 hours" / "hour" / "6 hours" — the window as the reason sentences phrase it. */
export function quotaWindowPhrase(hours: number): string {
  const h = Math.max(1, Math.round(hours || 0));
  return h === 1 ? "hour" : `${h} hours`;
}

/** "in about 3 hours" / "in 20 minutes" / "" when there is no usable reset time.
 *
 *  Takes `now` so it is pure and testable. Deliberately coarse: `reset_at` is a server epoch and the
 *  browser clock is not the server clock, so minute-precise phrasing would be false precision. */
export function quotaResetIn(resetAt: number | null, now: number = Date.now() / 1000): string {
  if (resetAt === null || !Number.isFinite(resetAt)) return "";
  const secs = resetAt - now;
  if (secs <= 60) return "shortly";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `in ${mins} minute${mins === 1 ? "" : "s"}`;
  const hrs = Math.round(secs / 3600);
  if (hrs < 48) return `in about ${hrs} hour${hrs === 1 ? "" : "s"}`;
  return `in about ${Math.round(hrs / 24)} days`;
}

/** What, if anything, to say about the allowance — or null for "say nothing".
 *
 *  Null is the common answer and that is deliberate. A permanent "2 of 20 scrapes used" tile on
 *  every scrape is noise that trains people to stop reading the panel; this speaks only when the
 *  allowance is about to change what the user can do, or when it could not be read at all. */
export function summariseQuota(
  q?: ScrapeQuota | null,
  now: number = Date.now() / 1000,
): { tone: "unknown" | "blocked" | "low"; head: string; sub: string } | null {
  if (!q || !q.enabled) return null;

  // UNKNOWN ≠ ZERO. The state is zero-filled when the read failed, so no number here is a
  // measurement and none of them may be printed.
  if (q.degraded) {
    return {
      tone: "unknown",
      head: "Scrape allowance couldn’t be read",
      sub: "Usage for this workspace is unknown right now, so this run isn’t being counted against a total anyone can see. Scraping still works.",
    };
  }

  if (q.blocked_by) {
    const m = q.blocked_by;
    const when = quotaResetIn(q.reset_at, now);
    return {
      tone: "blocked",
      head: `Scrape allowance used up · ${quotaRatio(m, q.used[m], q.limits[m])} in the last ${quotaWindowPhrase(q.window_hours)}`,
      sub: when
        ? `More becomes available ${when}. Runs already going are unaffected.`
        : "Runs already going are unaffected.",
    };
  }

  // Nothing is wrong — mention it only when a ceiling is close enough to matter. Metrics are
  // checked in the same fixed order the server refuses in, so the line names the limit that would
  // actually stop the next run.
  for (const m of QUOTA_METRICS) {
    const limit = q.limits[m];
    const left = q.remaining[m];
    if (!limit || left === null) continue; // ceiling switched off, or unlimited
    if (left > limit * QUOTA_LOW_FRACTION) continue;
    return {
      tone: "low",
      head: `${quotaAmount(m, left)} left of this workspace’s ${quotaAmount(m, limit)} per ${quotaWindowPhrase(q.window_hours)}`,
      // `reset_at` is only filled in once a ceiling is actually hit, so there is usually no
      // countdown to offer here — say what IS known rather than inventing one.
      sub: `${quotaAmount(m, q.used[m])} used so far in this window.`,
    };
  }
  return null;
}

/* ── the extracted rows, for the result surface (cont.) ────────────────────────────────────────── */

/** One cell. Renders a list as a comma-joined string and an object as compact JSON — never
 *  "[object Object]", which tells the reader nothing about data they asked to be collected. */
export function formatFieldValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map((x) => formatFieldValue(x)).filter(Boolean).join(", ");
  if (typeof v === "object") {
    try {
      return JSON.stringify(v);
    } catch {
      return "";
    }
  }
  if (typeof v === "boolean") return v ? "yes" : "no";
  return String(v);
}
