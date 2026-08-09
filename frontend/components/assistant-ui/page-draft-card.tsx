"use client";

/* THE DRAFTED-PAGE CARD — what `draft_page` / `export_page` render in the transcript.
 *
 * The draft is a PREVIEW, not a page: `draft_page` writes nothing, so the user can ask for as many
 * revisions as they like and there is never anything to clean up. Each revision is a fresh
 * `draft_page` call, so each gets its own card, and the newest one owns the side panel.
 *
 * EXPORT RUNS ON THIS CARD, IN PLACE — one control, one state, one place to look.
 *
 * It first dispatched a hidden turn for the model to act on, which read badly: the button sat at
 * the top of the message and the model's confirmation card landed at the BOTTOM, under the prose
 * and two reasoning blocks, with both spinning at once. One click, two progress indicators, a
 * screen apart.
 *
 * The reason that indirection existed was persistence — `backend-thread-adapter.update()` is a
 * deliberate no-op, so a result committed with `addResult` never reaches the database and the card
 * would forget on reload. That is solved properly instead: the SERVER records which draft produced
 * which page, so `findExportedPage(toolCallId)` re-derives the truth on every mount, and the same
 * key makes the export idempotent — a double-click, a retry, or the user separately typing
 * "export it" all resolve to the one page.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type FC } from "react";
import {
  useAuiState,
  type ToolCallMessagePartComponent,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { CodeIcon, FileTextIcon, Loader2Icon, ExternalLinkIcon, CheckIcon, DownloadIcon } from "lucide-react";
import { exportPageMarkdown, exportPageHtml, exportPagePdf } from "@/lib/pageExport";

import { DotMatrix } from "@/components/assistant-ui/dot-matrix";
import { usePanel, type DraftBlock } from "@/components/aichat/panel-store";
import {
  exportHtmlPage,
  exportPageDraft,
  findExportedPage,
  getHtmlArtifact,
} from "@/lib/chatFiles";
import { cn } from "@/lib/utils";

type ExportedPage = { id: string; title?: string; icon?: string };

/* The three formats Pages itself exports. Kept in this order deliberately — PDF is what people mean
   by "download this", and it is the one the user named. */
const DOWNLOAD_FORMATS = [
  { id: "pdf", label: "PDF (print)", icon: "📄" },
  { id: "html", label: "HTML (.html)", icon: "🌐" },
  { id: "md", label: "Markdown (.md)", icon: "📝" },
] as const;

/* OPEN THE PAGE WITHOUT RELOADING THE APP.
 *
 * This was `href="/?section=pages&page=<id>"`, which was wrong twice over. It is a real browser
 * navigation, so the entire app tore down and booted again — session, workspace, the keep-alive Live
 * chat, every warm model — to move between two sections of the SAME single-page shell. And nothing
 * has ever read `?section=` or `?page=`: the URL⇆section sync is PATHNAME-based (`lib/appRoutes`
 * `stateFromPath`), so once that reload finished the user was dropped on the default section with the
 * page not opened at all. The reload was the visible half of the bug; landing nowhere was the rest.
 *
 * So the href is now the page's REAL, shareable path — `/pages/<id>` is exactly what `stateFromPath`
 * parses into `{ section: 'pages', detailId }`, which the shell already honours on a hard load — and
 * that keeps ⌘-click, middle-click and "copy link address" behaving like any other link. A plain
 * left-click is intercepted and handed to the shell's existing `atmos-open-page` deep link
 * (`AppShell` listens, sets `pageDeepLink`, switches to Pages, `PagesPage` opens it), which is the
 * same event the Inbox uses to open a meeting transcript. Instant, and no state is lost. */
const pageHref = (id: string) => `/pages/${encodeURIComponent(id)}`;

const OpenPageLink: FC<{ id: string }> = ({ id }) => (
  <a
    className="aui-pgcard-btn aui-pgcard-btn--go"
    href={pageHref(id)}
    onClick={(e) => {
      // A modified click means the user asked for a new tab/window — let the browser do its job.
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      try {
        window.dispatchEvent(new CustomEvent("atmos-open-page", { detail: { id } }));
      } catch {
        window.location.assign(pageHref(id));   // no CustomEvent → the href still works
      }
    }}
  >
    Open page <ExternalLinkIcon className="size-3" />
  </a>
);

/* WHERE THE CARD RENDERS. A tool part renders where it was CALLED, which put the card in the middle
 * of the answer — the model says "let me draft a page", the card appears, then it writes its summary
 * BELOW the card. So the Export button sat above prose that was still telling you to press it.
 *
 * So the inline tool part renders only its live generation row while it is running. The finished
 * card is still drawn once, after all of the message's text, by `PageDraftFooter`. This preserves
 * the conclusion-card placement while giving long artifact work an immediate, tool-bound signal. */

type DraftResult = {
  ok?: boolean;
  title?: string;
  icon?: string;
  blocks?: DraftBlock[];
  markdown?: string;
  stats?: { blocks?: number; types?: string[] };
  error?: string;
};

/** A friendly name per block type, for the "what's in it" line. Only the types
 *  `pages/authoring.py` can produce — anything else falls back to its own name. */
const TYPE_LABEL: Record<string, [string, string]> = {
  heading_1: ["heading", "headings"],
  heading_2: ["heading", "headings"],
  heading_3: ["heading", "headings"],
  paragraph: ["paragraph", "paragraphs"],
  bulleted_list_item: ["bullet", "bullets"],
  numbered_list_item: ["list item", "list items"],
  to_do: ["task", "tasks"],
  toggle: ["toggle", "toggles"],
  quote: ["quote", "quotes"],
  callout: ["callout", "callouts"],
  code: ["code block", "code blocks"],
  divider: ["divider", "dividers"],
  table: ["table", "tables"],
};

function summarise(blocks: DraftBlock[]): string {
  const counts = new Map<string, number>();
  for (const b of blocks) {
    // headings of any level read as one thing to a person
    const key = b.type.startsWith("heading_") ? "heading_1" : b.type;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const parts: string[] = [];
  for (const [t, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    if (t === "paragraph" || t === "divider") continue;   // structural noise, not worth naming
    const [one, many] = TYPE_LABEL[t] || [t.replace(/_/g, " "), `${t.replace(/_/g, " ")}s`];
    parts.push(`${n} ${n === 1 ? one : many}`);
    if (parts.length === 3) break;
  }
  return parts.join(" · ");
}

type CardProps = {
  toolCallId: string;
  result?: unknown;
  status?: { type?: string };
  /** True only when this instance watched the turn finish — see the auto-open effects. */
  autoOpen?: boolean;
};

const PageDraftBody = ({ toolCallId, result, status, autoOpen }: CardProps) => {
  const r = (result ?? {}) as DraftResult;
  const blocks = r.blocks ?? [];
  const openDraft = usePanel((s) => s.openPageDraft);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [page, setPage] = useState<ExportedPage | null>(null);
  const [checking, setChecking] = useState(true);
  const [dlOpen, setDlOpen] = useState(false);

  /* Serialize the draft with the Pages exporters. `meta` carries the same title/icon the page would
     get, so the file's heading matches the page's. PDF opens the print dialog rather than writing a
     file — that is the browser's own "Save as PDF", exactly what Pages does. */
  const downloadAs = useCallback(
    (fmt: (typeof DOWNLOAD_FORMATS)[number]["id"]) => {
      if (!blocks.length) return;
      const meta = { title: r.title || "Untitled", icon: r.icon };
      if (fmt === "md") exportPageMarkdown(blocks, meta);
      else if (fmt === "html") exportPageHtml(blocks, meta);
      else exportPagePdf(blocks, meta);
    },
    [blocks, r.title, r.icon],
  );

  // click-away: a menu that only closes by re-clicking its own button feels broken
  useEffect(() => {
    if (!dlOpen) return undefined;
    const close = () => setDlOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [dlOpen]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /* Did this exact draft already produce a page? Asked on every mount, because that is the ONLY
     durable record: `backend-thread-adapter.update()` is a no-op, so a result this card committed
     locally never reaches the database, and after a reload the card would otherwise offer to
     export a page that already exists. */
  useEffect(() => {
    if (!toolCallId) {
      setChecking(false);
      return undefined;
    }
    let ok = true;
    findExportedPage(toolCallId)
      .then((p) => {
        if (!ok) return;
        if (p) setPage(p);
        setChecking(false);
      })
      .catch(() => {
        if (ok) setChecking(false);
      });
    return () => {
      ok = false;
    };
  }, [toolCallId]);

  /* Open the preview automatically the FIRST time this draft resolves — the whole point is to see
     it — but only ever for this card. Guarded on `pageDraftId` so re-rendering an OLD card (a
     scroll, a reload, a later revision arriving) can never yank the panel back to a stale draft. */
  /* ⚠️ ONLY WHEN THIS INSTANCE WATCHED THE TURN FINISH. `PageDraftFooter` renders once per assistant
     message, so OPENING A THREAD mounts one of these for every historical page in it — each fires
     this effect, each re-downloads its artifact, and whichever resolves last yanks the side panel
     open on an arbitrary old page. `announced` does not help: it is per-instance, and on a reload
     every instance is new. `autoOpen` is true only when the component saw `running` flip to done,
     which is exactly "this page was just built", and is never true for history. */
  const announced = useRef(false);
  useEffect(() => {
    if (!autoOpen || announced.current || !r.ok || !blocks.length) return;
    announced.current = true;
    openDraft({ id: toolCallId, title: r.title || "Untitled", icon: r.icon, blocks });
  }, [autoOpen, r.ok, r.title, r.icon, blocks, toolCallId, openDraft]);

  /* ⚠️ `running` IS NOT THE ONLY NON-TERMINAL STATE, and assuming it was is why a stopped page
     span "Building the page…" forever. `PageDraftFooter` already returns before this body while the
     message is running, so the `running` arm here is dead — and the real case it was matching was a
     STOPPED tool call, whose part status resolves to the message's `requires-action`: not `running`,
     not `incomplete`, no result. Spinner, permanently, until the user sent another message.
     The finalizer in demo-runtime-provider now marks such parts `output-error`, so this falls
     through to the real "couldn't build" card below; keeping the spinner arm would only bring the
     hang back if anything ever left a part non-terminal again. */
  if (!result && status?.type === "running") {
    return (
      <div className="aui-pgcard">
        <DotMatrix state="streaming" aria-hidden className="size-4 shrink-0" />
        <span className="aui-pgcard-title">Writing the page…</span>
      </div>
    );
  }

  if (!r.ok) {
    return (
      <div className="aui-pgcard aui-pgcard--err">
        <FileTextIcon className="size-3.5" />
        <span className="aui-pgcard-title">Couldn’t draft the page</span>
        {r.error ? <span className="aui-pgcard-sub">{r.error}</span> : null}
      </div>
    );
  }

  /* EXPORT HAPPENS IN PLACE, on this card.
     It used to dispatch a hidden turn so the model would call `export_page` — which persisted
     nicely but read terribly: the button sat at the top of the message, the model's confirmation
     card landed at the BOTTOM below the prose and two reasoning blocks, and both spun at once, so
     one click produced two progress indicators a screen apart. A commit belongs where the button
     is. The state survives a reload because the SERVER remembers which draft produced which page
     (`/api/pages/exported/{draft_id}`) — not because the card kept a local flag, which the history
     adapter's no-op `update()` would have thrown away. */
  const exportIt = async () => {
    if (!alive.current || sent || page) return;
    setSent(true);
    setErr(null);
    try {
      const d = await exportPageDraft({
        draft_id: toolCallId,
        title: r.title || "Untitled",
        icon: r.icon || "",
        markdown: r.markdown || "",
      });
      if (!alive.current) return;
      if (d?.ok && d.page?.id) setPage(d.page);
      else setErr(d?.error || "Couldn’t create the page.");
    } catch {
      if (alive.current) setErr("Couldn’t reach the server.");
    } finally {
      if (alive.current) setSent(false);
    }
  };

  return (
    <div className={cn("aui-pgcard", page && "aui-pgcard--done")}>
      {page ? (
        <CheckIcon className="size-3.5 aui-pgcard-ico" />
      ) : (
        <FileTextIcon className="size-3.5 aui-pgcard-ico" />
      )}
      <div className="aui-pgcard-main">
        <div className="aui-pgcard-title">
          {r.icon ? <span aria-hidden="true">{r.icon} </span> : null}
          {r.title || "Untitled"}
        </div>
        <div className="aui-pgcard-sub">
          {err ? (
            <span className="aui-pgcard-errtext">{err}</span>
          ) : page ? (
            "Created in Pages"
          ) : (
            <>
              Draft · {blocks.length} block{blocks.length === 1 ? "" : "s"}
              {summarise(blocks) ? ` · ${summarise(blocks)}` : ""}
            </>
          )}
        </div>
      </div>
      <button
        type="button"
        className="aui-pgcard-btn"
        onClick={() =>
          openDraft({ id: toolCallId, title: r.title || "Untitled", icon: r.icon, blocks })
        }
      >
        Preview
      </button>
      {/* DOWNLOAD — the drafted document as a file, without having to send it to Pages first.
          It runs the SAME serializers Pages itself exports with (lib/pageExport), on the SAME block
          array the preview renders, so the downloaded .pdf/.html/.md is byte-for-byte the document
          this draft would become as a page. That is the point: one renderer, so the file the user
          gets and the page they could create can never drift apart. */}
      {/* stopPropagation is load-bearing: the click-away listener below runs on document mousedown,
          which fires BEFORE this menu's own click — without it, choosing a format would close the
          menu and the click would never land, and re-clicking the button would close-then-reopen. */}
      <div className="aui-pgcard-dl" onMouseDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="aui-pgcard-btn"
          aria-haspopup="menu"
          aria-expanded={dlOpen}
          onClick={() => setDlOpen((v) => !v)}
          disabled={!blocks.length}
        >
          <DownloadIcon className="size-3" /> Download
        </button>
        {dlOpen ? (
          <div className="aui-pgcard-dlmenu" role="menu">
            {DOWNLOAD_FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="menuitem"
                className="aui-pgcard-dlitem"
                onClick={() => { setDlOpen(false); downloadAs(f.id); }}
              >
                <span aria-hidden="true">{f.icon}</span> {f.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {page ? (
        <OpenPageLink id={page.id} />
      ) : (
        <button
          type="button"
          className="aui-pgcard-btn aui-pgcard-btn--go"
          onClick={exportIt}
          disabled={sent || checking}
        >
          {sent ? <Loader2Icon className="size-3 animate-spin" /> : null}
          {sent ? "Creating…" : err ? "Try again" : "Export to Pages"}
        </button>
      )}
    </div>
  );
};

type ExportResult = { ok?: boolean; page?: { id?: string; title?: string; icon?: string }; error?: string };

export const PageExportCard: ToolCallMessagePartComponent = ({ result, status }) => {
  const r = (result ?? {}) as ExportResult;
  /* Same narrowing as the two bodies above. This card IS rendered inline while running, so the
     `running` arm is real here — but `!result && !== "incomplete"` also matched a STOPPED tool
     call (status `requires-action`) and span forever. A cancelled part now carries an error
     result, so the running test alone is both sufficient and correct. */
  if (!result && status?.type === "running") {
    return (
      <div className="aui-pgcard">
        <DotMatrix state="streaming" aria-hidden className="size-4 shrink-0" />
        <span className="aui-pgcard-title">Creating the page…</span>
      </div>
    );
  }
  if (!r.ok) {
    return (
      <div className="aui-pgcard aui-pgcard--err">
        <FileTextIcon className="size-3.5" />
        <span className="aui-pgcard-title">Couldn’t create the page</span>
        {r.error ? <span className="aui-pgcard-sub">{r.error}</span> : null}
      </div>
    );
  }
  const pid = r.page?.id || "";
  return (
    <div className="aui-pgcard aui-pgcard--done">
      <CheckIcon className="size-3.5 aui-pgcard-ico" />
      <div className="aui-pgcard-main">
        <div className="aui-pgcard-title">
          {r.page?.icon ? <span aria-hidden="true">{r.page.icon} </span> : null}
          {r.page?.title || "Untitled"}
        </div>
        <div className="aui-pgcard-sub">Created in Pages</div>
      </div>
      {pid ? <OpenPageLink id={pid} /> : null}
    </div>
  );
};

type HtmlResult = {
  ok?: boolean; artifact_id?: string; title?: string; bytes?: number; error?: string;
  receipt?: {
    source_chars?: number; source_total_chars?: number | null; source_truncated?: boolean;
    nodes?: number; lanes?: number; headings?: number;
  };
};

/** A model-authored HTML document: preview it, or turn it into a real page.
 *  Same shape as the page card — export runs IN PLACE and its durable memory is server-side. */
const HtmlArtifactBody = ({ toolCallId, result, status, autoOpen }: CardProps) => {
  const r = (result ?? {}) as HtmlResult;
  const openHtml = usePanel((s) => s.openHtml);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [page, setPage] = useState<ExportedPage | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    if (!toolCallId) return undefined;
    let ok = true;
    findExportedPage(toolCallId).then((p) => { if (ok && p) setPage(p); }).catch(() => {});
    return () => { ok = false; };
  }, [toolCallId]);

  /* Fetch the document and show it. The tool result carries only metadata ON PURPOSE — the HTML
     must never ride back into the model's context, where a 100 KB page is ~30k tokens replayed on
     every later turn — so the bytes are fetched here, once, when there is something to show. */
  const show = useCallback(async () => {
    if (!r.artifact_id) return;
    setPreviewErr(null);
    try {
      const a = await getHtmlArtifact(r.artifact_id);
      if (!a?.html) throw new Error("empty artifact");
      if (alive.current) {
        openHtml({ id: toolCallId, title: r.title || a.title || "Preview", html: a.html });
      }
    } catch {
      // This used to fail silently, leaving a successful card whose Preview button appeared dead.
      // Keep export errors separate so a transient preview fetch does not imply the artifact itself
      // cannot be exported or regenerated.
      if (alive.current) setPreviewErr("Couldn’t open the preview. Try again.");
    }
  }, [r.artifact_id, r.title, toolCallId, openHtml]);

  /* ⚠️ ONLY WHEN THIS INSTANCE WATCHED THE TURN FINISH. `PageDraftFooter` renders once per assistant
     message, so OPENING A THREAD mounts one of these for every historical page in it — each fires
     this effect, each re-downloads its artifact, and whichever resolves last yanks the side panel
     open on an arbitrary old page. `announced` does not help: it is per-instance, and on a reload
     every instance is new. `autoOpen` is true only when the component saw `running` flip to done,
     which is exactly "this page was just built", and is never true for history. */
  const announced = useRef(false);
  useEffect(() => {
    if (!autoOpen || announced.current || !r.ok || !r.artifact_id) return;
    announced.current = true;
    void show();
  }, [autoOpen, r.ok, r.artifact_id, show]);

  /* ⚠️ `running` IS NOT THE ONLY NON-TERMINAL STATE, and assuming it was is why a stopped page
     span "Building the page…" forever. `PageDraftFooter` already returns before this body while the
     message is running, so the `running` arm here is dead — and the real case it was matching was a
     STOPPED tool call, whose part status resolves to the message's `requires-action`: not `running`,
     not `incomplete`, no result. Spinner, permanently, until the user sent another message.
     The finalizer in demo-runtime-provider now marks such parts `output-error`, so this falls
     through to the real "couldn't build" card below; keeping the spinner arm would only bring the
     hang back if anything ever left a part non-terminal again. */
  if (!result && status?.type === "running") {
    return (
      <div className="aui-pgcard">
        <DotMatrix state="streaming" aria-hidden className="size-4 shrink-0" />
        <span className="aui-pgcard-title">Building the page…</span>
      </div>
    );
  }
  if (!r.ok) {
    return (
      <div className="aui-pgcard aui-pgcard--err">
        <CodeIcon className="size-3.5" />
        <span className="aui-pgcard-title">Couldn’t build the page</span>
        {r.error ? <span className="aui-pgcard-sub">{r.error}</span> : null}
      </div>
    );
  }

  const exportIt = async () => {
    if (!alive.current || sent || page || !r.artifact_id) return;
    setSent(true);
    setErr(null);
    try {
      const d = await exportHtmlPage({
        artifact_id: r.artifact_id,
        title: r.title || "Untitled",
        draft_id: toolCallId,
      });
      if (!alive.current) return;
      if (d?.ok && d.page?.id) setPage(d.page);
      else setErr(d?.error || "Couldn’t create the page.");
    } catch {
      if (alive.current) setErr("Couldn’t reach the server.");
    } finally {
      if (alive.current) setSent(false);
    }
  };

  const kb = r.bytes ? `${Math.max(1, Math.round(r.bytes / 1024))} KB` : "";
  /* The reading proof: the renderer stores the attached source's own numbers in the receipt, so
     the card can say "it read YOUR document" instead of reading like a canned page. No invented
     figures — only fields the backend actually reported. */
  const rc = r.receipt ?? {};
  const rcChars = rc.source_chars ?? rc.source_total_chars ?? 0;
  const rcLine = rcChars > 0
    ? `Read ${rcChars.toLocaleString("en-US")} chars${rc.nodes ? ` · ${rc.nodes} stages` : ""}${rc.lanes ? ` · ${rc.lanes} lanes` : ""}${rc.headings && !rc.nodes ? ` · ${rc.headings} sections` : ""}${rc.source_truncated ? " · truncated for render" : ""}`
    : "";
  return (
    <div className={cn("aui-pgcard", page && "aui-pgcard--done")}>
      {page ? <CheckIcon className="size-3.5 aui-pgcard-ico" /> : <CodeIcon className="size-3.5 aui-pgcard-ico" />}
      <div className="aui-pgcard-main">
        <div className="aui-pgcard-title">{r.title || "Untitled"}</div>
        <div className="aui-pgcard-sub">
          {err ? <span className="aui-pgcard-errtext">{err}</span>
            : previewErr ? <span className="aui-pgcard-errtext">{previewErr}</span>
            : page ? "Created in Pages"
            : `Web page${kb ? ` · ${kb}` : ""} · runs isolated${rcLine ? ` · ${rcLine}` : ""}`}
        </div>
      </div>
      <button type="button" className="aui-pgcard-btn" onClick={() => void show()}>
        {previewErr ? "Try preview" : "Preview"}
      </button>
      {page ? (
        <OpenPageLink id={page.id} />
      ) : (
        <button type="button" className="aui-pgcard-btn aui-pgcard-btn--go" onClick={exportIt} disabled={sent}>
          {sent ? <Loader2Icon className="size-3 animate-spin" /> : null}
          {sent ? "Creating…" : err ? "Try again" : "Export to Pages"}
        </button>
      )}
    </div>
  );
};

/* ── THE "IT IS STILL WORKING" INDICATOR ────────────────────────────────────────────────────────
 *
 * THE DEAD AIR, AND WHY IT IS STRUCTURAL. When the model writes a document it does not write it into
 * the reply — it writes it into a TOOL ARGUMENT (`draft_page`'s markdown, `render_html`'s html). The
 * SDK streams those argument bytes as `tool-input-delta` frames, which produce no reasoning part and
 * no text part, so every surface the user watches for signs of life goes still: reasoning stops
 * mid-thought, no new prose appears, and the transcript sits frozen for as long as the document takes
 * — then the whole thing lands at once. Nothing is wrong; there is simply no part of the UI whose job
 * it is to say so. That gap grows with the document, so it is worst exactly when reassurance matters
 * most.
 *
 * ONE REGISTRY, NOT A SPECIAL CASE. This was previously hard-coded to `render_html` alone, on the
 * reasoning that a page draft is small and finishes quickly. That does not hold: a PRD, a spec or a
 * set of meeting notes is a large markdown argument and stalls exactly the same way. So every tool
 * whose ARGUMENT is the document is listed here with its own wording, and adding a future one is a
 * single line rather than another branch.
 *
 * `export_page` is deliberately ABSENT. It renders its own card inline, which already shows
 * "Creating the page…" while it runs — listing it here would put two spinners on screen for one
 * action, which is the exact mistake the Export button's own history records. */
const GENERATING: Record<string, { verb: string; detail: string; serverSide?: boolean }> = {
  render_html: { verb: "Building the page", detail: "writing the document" },
  // Narrative argument only — charts are filled server-side — but the model still streams a
  // large JSON blob into the tool call, so the turn goes quiet the same way as render_html.
  build_report: { verb: "Building the report", detail: "writing the narrative" },
  // Source stays server-side; this phase means the deterministic renderer is reading and
  // typesetting it, not that the model is streaming another long document argument.
  build_document: { verb: "Preparing the document", detail: "reading and typesetting the source", serverSide: true },
  // A source-derived SVG map starts as a tool part before the renderer reads the attachment, so
  // this is the first thing a person sees for an architecture request — never a frozen reasoning
  // paragraph while a model is still deciding how to write SVG.
  build_diagram: { verb: "Creating the architecture diagram", detail: "mapping source stages", serverSide: true },
  draft_page: { verb: "Writing the page", detail: "drafting the content" },
};

/** How much of the document has arrived. Rendered from the part's own `argsText`, which the AI-SDK
 *  converter grows on every `tool-input-delta`, so this is the real payload — not a simulated bar. */
function sizeLabel(chars: number): string {
  return chars < 1024 ? `${chars} characters` : `${(chars / 1024).toFixed(1)} KB`;
}

type ArtifactGenerationPhase = "preparing" | "writing" | "rendering" | "validating";

type ArtifactActivity = {
  phase: ArtifactGenerationPhase;
  elapsedSeconds: number;
  chars: number;
};

const ARTIFACT_PHASES: Record<ArtifactGenerationPhase, { label: string; dot: "connecting" | "streaming" | "syncing" | "loading" }> = {
  preparing: { label: "Prepare", dot: "connecting" },
  writing: { label: "Write", dot: "streaming" },
  rendering: { label: "Render", dot: "syncing" },
  validating: { label: "Validate", dot: "loading" },
};

function elapsedLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/**
 * A CSS animation alone cannot prove that a request still has a living owner: it keeps animating
 * even if the renderer has crashed. This hook gives the row a real, visible heartbeat and changes
 * language only when the tool's own streamed argument makes that change defensible.
 *
 * - raw `render_html` / `draft_page`: bytes in `argsText` mean the model is writing;
 * - source-derived artifacts: the direct route has already handed the source to the server, so it
 *   advances from prepare to render instead of claiming that the model is typing it;
 * - a quiet raw argument becomes "rendering" then "validating", never a stale byte counter.
 */
function useArtifactActivity({
  active,
  activityKey,
  chars,
  serverSide,
}: {
  active: boolean;
  activityKey: string;
  chars: number;
  serverSide?: boolean;
}): ArtifactActivity {
  const startedAt = useRef<number | null>(null);
  const lastProgressAt = useRef<number | null>(null);
  const lastChars = useRef(chars);
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!active) {
      startedAt.current = null;
      lastProgressAt.current = null;
      lastChars.current = chars;
      setNow(0);
      return undefined;
    }
    const stamp = Date.now();
    startedAt.current = stamp;
    lastProgressAt.current = stamp;
    lastChars.current = chars;
    setNow(stamp);
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active, activityKey]);

  useEffect(() => {
    if (!active || chars === lastChars.current) return;
    lastChars.current = chars;
    const stamp = Date.now();
    lastProgressAt.current = stamp;
    setNow(stamp);
  }, [active, chars]);

  const started = startedAt.current ?? now;
  const progressed = lastProgressAt.current ?? started;
  const elapsedSeconds = started && now ? Math.max(0, Math.floor((now - started) / 1_000)) : 0;
  const quietFor = progressed && now ? Math.max(0, now - progressed) : 0;
  let phase: ArtifactGenerationPhase;
  if (serverSide) {
    phase = elapsedSeconds === 0 ? "preparing" : elapsedSeconds < 4 ? "rendering" : "validating";
  } else if (chars === 0) {
    phase = "preparing";
  } else if (quietFor < 1_500) {
    phase = "writing";
  } else if (quietFor < 4_000) {
    phase = "rendering";
  } else {
    phase = "validating";
  }
  return { phase, elapsedSeconds, chars };
}

function ArtifactGenerationRow({
  toolCallId,
  toolName,
  argsText = "",
  intentOnly = false,
}: {
  toolCallId: string;
  toolName?: string;
  argsText?: string;
  /** There is an explicit HTML request but the provider has not produced a tool part yet. */
  intentOnly?: boolean;
}) {
  const config = toolName ? GENERATING[toolName] : undefined;
  const verb = config?.verb || "Preparing the HTML artifact";
  const chars = argsText.length;
  const activity = useArtifactActivity({
    active: true,
    activityKey: toolCallId,
    chars,
    serverSide: intentOnly || config?.serverSide,
  });
  // Before a tool exists we know only that the request is waiting to enter the renderer. Do not
  // paint fabricated render/validate milestones just because the provider is taking a long time.
  const phase = intentOnly ? "preparing" : activity.phase;
  const { elapsedSeconds } = activity;
  const phaseInfo = ARTIFACT_PHASES[phase];
  const stages = config?.serverSide || intentOnly
    ? ["Prepare", "Render", "Validate"]
    : ["Prepare", "Write", "Validate"];
  const phaseStage = phase === "preparing" ? 0 : phase === "writing" || phase === "rendering" ? 1 : 2;
  const statusText = intentOnly
    ? "Waiting for the artifact renderer to start"
    : phase === "writing"
      ? `${chars > 0 ? `${sizeLabel(chars)} received` : config?.detail || "receiving the document"}`
      : phase === "rendering"
        ? config?.serverSide ? "Rendering the complete source" : "Rendering the preview"
        : phase === "validating"
          ? "Saving and validating the artifact"
          : config?.detail || "Starting the artifact renderer";

  return (
    <div
      data-slot="artifact-generation-progress"
      data-phase={phase}
      className="aui-gen aui-gen--artifact"
      role="status"
      aria-live="polite"
    >
      <DotMatrix
        state={phaseInfo.dot}
        label={`${verb}: ${statusText}`}
        className="aui-gen-dm aui-gen-dm--artifact size-4 shrink-0"
      />
      <div className="aui-gen-copy">
        <div className="aui-gen-topline">
          <span className="aui-gen-label">{verb}</span>
          <span className="aui-gen-elapsed" aria-hidden>{elapsedLabel(elapsedSeconds)}</span>
        </div>
        <div className="aui-gen-detail">{statusText}</div>
        <div className="aui-gen-stages" aria-hidden>
          {stages.map((stage, index) => (
            <span
              key={stage}
              className={cn(
                "aui-gen-stage",
                index < phaseStage && "is-complete",
                index === phaseStage && "is-active",
              )}
            >
              {stage}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Does the user explicitly expect a rendered artifact, rather than an HTML explanation/code sample? */
const ARTIFACT_INTENT_RX = /(?:\b(?:generate|gen(?:erate)?|create|make|build|design|render|convert|turn|visuali[sz]e)\b[^\n]{0,100}\b(?:html|web\s*(?:page|site)?|artifact|dashboard|diagram|flowchart|architecture)\b|\b(?:html|web\s*(?:page|site)?|artifact|dashboard|diagram|flowchart|architecture)\b[^\n]{0,100}\b(?:generate|gen(?:erate)?|create|make|build|design|render|convert|turn|visuali[sz]e)\b|\b(?:beautiful|interactive|polished|comprehensive)\s+(?:html|web\s*(?:page|site)?|artifact|dashboard|diagram)\b)/i;

function textFromMessage(message: any): string { // eslint-disable-line @typescript-eslint/no-explicit-any
  const parts = message?.content || message?.parts || [];
  return parts
    .filter((part: any) => part?.type === "text" && typeof part.text === "string") // eslint-disable-line @typescript-eslint/no-explicit-any
    .map((part: any) => part.text) // eslint-disable-line @typescript-eslint/no-explicit-any
    .join(" ");
}

/**
 * Shows the first truthful state immediately when a person explicitly asked for HTML but a provider
 * is still thinking before it emits a tool-call. Once the actual artifact part arrives this hides,
 * handing off to that part's richer row. This is what closes the screenshot's "reasoning ended and
 * now the page is frozen" gap without pretending a page is already being written.
 */
export const ArtifactIntentIndicator: FC = () => {
  const running = useAuiState((s: any) => s.message?.status?.type === "running"); // eslint-disable-line @typescript-eslint/no-explicit-any
  const parts = useAuiState((s: any) => s.message?.parts || []); // eslint-disable-line @typescript-eslint/no-explicit-any
  const request = useAuiState((s: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const messages = s.thread?.messages || [];
    const before = Math.min(Number(s.message?.index ?? messages.length), messages.length);
    for (let i = before - 1; i >= 0; i--) {
      if (messages[i]?.role === "user") return textFromMessage(messages[i]);
    }
    return "";
  });
  const hasArtifactTool = parts.some(
    (part: any) => part?.type === "tool-call" && Boolean(GENERATING[part.toolName]), // eslint-disable-line @typescript-eslint/no-explicit-any
  );

  if (!running || hasArtifactTool || !ARTIFACT_INTENT_RX.test(request)) return null;
  return <ArtifactGenerationRow toolCallId="artifact-intent" intentOnly />;
};

function ArtifactToolProgress({
  toolCallId,
  toolName,
  argsText,
  result,
  status,
}: ToolCallMessagePartProps) {
  if (!GENERATING[toolName] || result !== undefined || status.type !== "running") return null;
  return <ArtifactGenerationRow toolCallId={toolCallId} toolName={toolName} argsText={argsText} />;
}

/* The live row belongs to the TOOL PART, not the message footer. That makes it appear as soon as
 * the route emits `tool-input-start` — before a backend renderer or a large native argument can
 * leave a dead-looking gap. The footer still owns the final preview card so it remains last. */
export const HtmlArtifactCard: ToolCallMessagePartComponent = ArtifactToolProgress;
export const PageDraftCard: ToolCallMessagePartComponent = ArtifactToolProgress;

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The drafted-page card, rendered ONCE per message after all of its text.
 *  Shows the LATEST draft in the message: a model that revises within one turn calls `draft_page`
 *  twice, and only the newest draft is the one being offered. */
export const PageDraftFooter: FC = () => {
  const parts = useAuiState((s: any) => s.message?.parts);
  /* HELD BACK UNTIL THE MESSAGE IS DONE. The footer always renders after every part, so the card is
     structurally last — but while the reply is still streaming, "last" keeps moving: the card
     appeared under the model's first sentence and then got pushed down by each new paragraph, so
     mid-stream it read as sitting in the middle of the answer again. The card is the CONCLUSION of
     the turn, so it waits for the turn. Only `running` is suppressed — a stopped or errored message
     still shows the draft it managed to produce, rather than silently swallowing it. */
  const running = useAuiState((s: any) => s.message?.status?.type === "running");
  /* HTML TAKES PRECEDENCE. A turn can produce both (the model drafts a page AND renders it), and
     both cards would fight over the one side panel — whichever mounted first would win the auto-
     open, non-deterministically. The rendered document is the thing the user asked to SEE, so it
     wins outright and only one card is drawn. */
  const last = useMemo(() => {
    const list: any[] = parts ?? [];
    let page = null;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      if (p?.type !== "tool-call" || !p.toolCallId) continue;
      // Server-rendered reports/documents store the same sandboxed HTML artifact as render_html.
      if (
        p.toolName === "render_html" || p.toolName === "build_report" ||
        p.toolName === "build_document" || p.toolName === "build_diagram"
      ) {
        return { part: p, html: true };
      }
      if (p.toolName === "draft_page" && !page) page = p;
    }
    return page ? { part: page, html: false } : null;
  }, [parts]);

  // Latched, never reset: "this instance was mounted while the turn was still going".
  const sawRunning = useRef(false);
  if (running) sawRunning.current = true;

  /* Before a provider emits a native artifact tool there is otherwise no visible evidence that an
     explicitly requested HTML artifact is being prepared. The sentinel is replaced by the real
     tool-bound row the instant that tool exists. Keeping it in this footer places it after the
     reasoning/timeline without widening the chat shell's responsibility. */
  const intent = <ArtifactIntentIndicator />;
  if (!last) return intent;
  /* The final preview card is still held until the message ends — while a reply is streaming,
     "last" keeps moving and a conclusion card would jump through the answer. The liveness row now
     comes directly from the active tool part (and the intent sentinel covers the earlier no-tool
     interval), so returning null here cannot create dead air. */
  if (running) return intent;
  const { part, html } = last;
  return (
    <>
      {intent}
      {html ? (
        <HtmlArtifactBody toolCallId={part.toolCallId} result={part.result} status={part.status}
                          autoOpen={sawRunning.current} />
      ) : (
        <PageDraftBody toolCallId={part.toolCallId} result={part.result} status={part.status}
                       autoOpen={sawRunning.current} />
      )}
    </>
  );
};
/* eslint-enable @typescript-eslint/no-explicit-any */
