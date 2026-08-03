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

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";

type ScrapeStatus = {
  ok?: boolean;
  status?: string;
  query?: string;
  scrape_id?: string;
  error?: string | null;
  logs?: string[];
  kg_ingest?: { status?: string; phase?: string; received_items?: number } | null;
};
type ScrapeResult = {
  ok?: boolean;
  status?: string;
  source?: string;
  page_count?: number;
  item_count?: number;
  query?: string;
  /** every page fetched so far — server.py `/api/webscrape/result` already returns this */
  pages?: { url?: string }[];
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

function ScrapeBody() {
  // The panel is opened FOR a specific scrape (panel-store carries its id), so it must poll THAT
  // one. Polling the bare endpoint returned whichever run started most recently — so opening the
  // panel for one conversation's scrape could show another's progress, and its Stop would have
  // stopped the wrong job.
  const { query, seeds, scrapeId } = usePanel();
  // '' when the panel was opened without an id (a reload, or the Sources page) — the server
  // then falls back to the newest run, which is the behaviour that surface has always had.
  const idQS = scrapeId ? `?scrape_id=${encodeURIComponent(scrapeId)}` : "";
  const [status, setStatus] = useState<ScrapeStatus | null>(null);
  const [result, setResult] = useState<ScrapeResult | null>(null);
  const [stopping, setStopping] = useState(false);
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
    const tick = async () => {
      if (!alive) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        timer = setTimeout(tick, 4000);
        return;
      }
      try {
        const [st, rs] = await Promise.all([
          fetch(`${API_BASE}/api/webscrape/status${idQS}`).then((r) => r.json()),
          fetch(`${API_BASE}/api/webscrape/result${idQS}`).then((r) => r.json()),
        ]);
        if (!alive) return;
        setStatus(st);
        setResult(rs);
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
  }, [idQS]);

  const logs = status?.logs ?? [];
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);

  const running = status?.status === "running";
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
    for (const p of result?.pages ?? []) {
      const h = hostOf(p?.url);
      if (h) m.set(h, (m.get(h) ?? 0) + 1);
    }
    return [...m.entries()];
  }, [seeds, result?.pages]);

  const stop = async () => {
    setStopping(true);
    try {
      const r = await fetch(`${API_BASE}/api/webscrape/stop${idQS}`, { method: "POST" }).then((x) =>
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
            {query || status?.query || "Web scrape"}
          </div>
          <div className="aui-panel-sub">
            <StatusPill status={status?.status} />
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
            <b>{result?.page_count ?? 0}</b>
            <span>pages scraped</span>
          </div>
          <div>
            <b>{result?.item_count ?? 0}</b>
            <span>items extracted</span>
          </div>
          <div>
            <b>{liveHosts.length || seeds.length || 0}</b>
            <span>sources</span>
          </div>
        </div>

        {/* the not-owner /status branch omits kg_ingest entirely → always optional-chain */}
        {status?.kg_ingest?.status && (
          <div className="aui-panel-kg">
            Knowledge graph: {status.kg_ingest.phase || status.kg_ingest.status}
            {typeof status.kg_ingest.received_items === "number"
              ? ` · ${status.kg_ingest.received_items} items`
              : ""}
          </div>
        )}
        {status?.error && <div className="aui-panel-err">{status.error}</div>}
        {status?.status === "stopped" && (
          <div className="aui-panel-note">
            Stopped — the {result?.page_count ?? 0} pages already scraped are kept.
          </div>
        )}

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
