"use client";

/* STATIC DOCUMENT RENDERERS for the chat's right-hand panel.
 *
 * The panel used to render exactly five things — image, pdf, office, video, audio — and then fall
 * off the end of the if-chain with NO document element at all. Since `text` is the extractor's
 * universal fallback kind, that silently covered every .txt/.md/.csv/.json/.xml/.log, every source
 * file, `.svg`, archives, `.epub`, `.ipynb`: you got a filename and the extracted-text receipt, and
 * nothing that looked like the file. These are the missing renderers.
 *
 * STATIC is the operative word, and it is why these do not live in components/pages/: nothing here
 * takes focus, mounts an editor, opens a websocket, or writes anything. That makes them safe to
 * mount inside a side panel — and reusable for previewing a document the AI has drafted but not
 * yet committed anywhere.
 *
 * SAFETY: `react-markdown` does not render raw HTML unless `rehype-raw` is installed, and it is
 * not. So markdown from a file (or from a model) cannot inject markup. Do not add rehype-raw here.
 */

import { memo, useMemo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "@/lib/utils";

/* ── delimited text → rows ─────────────────────────────────────────────────────────────────────
   A real parser, not `split(",")`: a quoted field may contain the delimiter, a newline, or an
   escaped quote (`""`), and every one of those appears in exported spreadsheets constantly. A
   naive split turns one such row into garbage columns and silently misaligns everything below it. */
export function parseDelimited(text: string, delim: string, maxRows = 500): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === "") quoted = true;
    else if (c === delim) endField();
    else if (c === "\n") {
      endRow();
      if (rows.length >= maxRows) return rows;
    } else field += c;
  }
  if (field !== "" || row.length) endRow();
  // A trailing newline yields one empty final row — drop it rather than render a blank line.
  if (rows.length && rows[rows.length - 1]!.length === 1 && rows[rows.length - 1]![0] === "") rows.pop();
  return rows;
}

/** A csv/tsv rendered as an actual table. First row is treated as the header — near-universally
 *  true for exports, and a wrong guess costs one bolded row, not correctness. */
export const TablePreview = memo(function TablePreview({
  text,
  delim,
  maxRows = 500,
}: {
  text: string;
  delim: string;
  maxRows?: number;
}) {
  const rows = useMemo(() => parseDelimited(text, delim, maxRows + 1), [text, delim, maxRows]);
  if (!rows.length) return <div className="aui-panel-empty">This file has no rows.</div>;
  const [head, ...body] = rows;
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0);
  return (
    <div className="aui-art-tablewrap">
      <table className="aui-art-table">
        <thead>
          <tr>
            {Array.from({ length: cols }, (_, i) => (
              <th key={i}>{head![i] ?? ""}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((r, ri) => (
            <tr key={ri}>
              {Array.from({ length: cols }, (_, i) => (
                <td key={i}>{r[i] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});

/** Source / plain text with line numbers. Indentation is meaning in code, so the gutter is a
 *  separate non-selectable column — copying the pane must yield the code, not "1  import os". */
export const CodePreview = memo(function CodePreview({
  text,
  maxLines = 4000,
}: {
  text: string;
  maxLines?: number;
}) {
  const lines = useMemo(() => String(text || "").split("\n").slice(0, maxLines), [text, maxLines]);
  if (!lines.length || (lines.length === 1 && !lines[0])) {
    return <div className="aui-panel-empty">This file is empty.</div>;
  }
  return (
    <div className="aui-art-code">
      <div className="aui-art-code-gut" aria-hidden="true">
        {lines.map((_, i) => (
          <span key={i}>{i + 1}</span>
        ))}
      </div>
      <pre className="aui-art-code-src">{lines.join("\n")}</pre>
    </div>
  );
});

/* ── markdown ──────────────────────────────────────────────────────────────────────────────────
   A LOCAL component map, deliberately not the one in markdown-text.tsx: that map's `a` is
   `CitationLink`, which reads the surrounding assistant MESSAGE through `useAuiState`. There is no
   message here (a panel body, and later a model-drafted page), so reusing it would either throw or
   silently resolve citations against the wrong turn. Same class names, so the same CSS applies. */
const MD_COMPONENTS = {
  h1: ({ className, ...p }: React.ComponentProps<"h1">) => (
    <h1 className={cn("aui-md-h1 mt-5 mb-2 text-xl font-semibold first:mt-0 last:mb-0", className)} {...p} />
  ),
  h2: ({ className, ...p }: React.ComponentProps<"h2">) => (
    <h2 className={cn("aui-md-h2 mt-5 mb-2 text-lg font-semibold first:mt-0 last:mb-0", className)} {...p} />
  ),
  h3: ({ className, ...p }: React.ComponentProps<"h3">) => (
    <h3 className={cn("aui-md-h3 mt-4 mb-1.5 text-base font-semibold first:mt-0 last:mb-0", className)} {...p} />
  ),
  h4: ({ className, ...p }: React.ComponentProps<"h4">) => (
    <h4 className={cn("aui-md-h4 mt-3.5 mb-1 text-base font-medium first:mt-0 last:mb-0", className)} {...p} />
  ),
  p: ({ className, ...p }: React.ComponentProps<"p">) => (
    <p className={cn("aui-md-p my-3 leading-relaxed first:mt-0 last:mb-0", className)} {...p} />
  ),
  a: ({ className, ...p }: React.ComponentProps<"a">) => (
    <a
      className={cn("aui-md-a text-primary underline underline-offset-2", className)}
      target="_blank"
      rel="noopener noreferrer"
      {...p}
    />
  ),
  blockquote: ({ className, ...p }: React.ComponentProps<"blockquote">) => (
    <blockquote
      className={cn("aui-md-blockquote border-muted-foreground/30 text-muted-foreground my-3 border-s-2 ps-4", className)}
      {...p}
    />
  ),
  ul: ({ className, ...p }: React.ComponentProps<"ul">) => (
    <ul className={cn("aui-md-ul marker:text-muted-foreground my-3 ms-5 list-disc [&>li]:mt-1", className)} {...p} />
  ),
  ol: ({ className, ...p }: React.ComponentProps<"ol">) => (
    <ol className={cn("aui-md-ol marker:text-muted-foreground my-3 ms-5 list-decimal [&>li]:mt-1", className)} {...p} />
  ),
  li: ({ className, ...p }: React.ComponentProps<"li">) => (
    <li className={cn("aui-md-li leading-relaxed", className)} {...p} />
  ),
  hr: ({ className, ...p }: React.ComponentProps<"hr">) => (
    <hr className={cn("aui-md-hr border-muted-foreground/20 my-3", className)} {...p} />
  ),
  strong: ({ className, ...p }: React.ComponentProps<"strong">) => (
    <strong className={cn("aui-md-strong font-semibold", className)} {...p} />
  ),
  table: ({ className, ...p }: React.ComponentProps<"table">) => (
    <div className="aui-md-table-wrap">
      <table className={cn("aui-md-table border-separate border-spacing-0", className)} {...p} />
    </div>
  ),
  th: ({ className, ...p }: React.ComponentProps<"th">) => (
    <th className={cn("aui-md-th bg-muted px-3 py-1.5 text-start font-medium", className)} {...p} />
  ),
  td: ({ className, ...p }: React.ComponentProps<"td">) => (
    <td className={cn("aui-md-td border-muted-foreground/20 border-s border-b px-3 py-1.5 text-start last:border-e", className)} {...p} />
  ),
  pre: ({ className, ...p }: React.ComponentProps<"pre">) => (
    <pre className={cn("aui-md-pre border-border/50 bg-muted/30 overflow-x-auto rounded-xl border p-3 text-[12px] leading-relaxed", className)} {...p} />
  ),
  code: ({ className, ...p }: React.ComponentProps<"code">) => (
    <code className={cn("aui-md-inline-code", className)} {...p} />
  ),
};

/** Rendered markdown from an arbitrary string — a file's contents, or a block the AI drafted. */
export const StaticMarkdown = memo(function StaticMarkdown({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  return (
    <div className={cn("aui-md", className)}>
      <Markdown remarkPlugins={[remarkGfm]} components={MD_COMPONENTS}>
        {String(text || "")}
      </Markdown>
    </div>
  );
});

/* ── PAGE BLOCKS ───────────────────────────────────────────────────────────────────────────────
   A preview of a page the AI has drafted but NOT created.

   WHY NOT REUSE THE PAGES RENDERERS. Two exist and neither survives this context:
   • `components/pages/PageEditor.js` is the live editor. Its blocks mount imperative DOM
     (`mentionRender` writes `el.innerHTML` outside React), register focus refs into a Map owned by
     the list, fetch on mount (`initiative_view`, `bookmark` unfurls) — and `SheetBlock` POSTs
     `createSheet(pageId)` when `sheet_id` is empty, i.e. rendering a DRAFT spreadsheet would mint a
     real database row. A preview must not be able to write anything.
   • `components/pages/ReadonlyBlocks.js` is dependency-light but styled with APP tokens and bare
     elements, and inside `.auic` the chat's scoped preflight (`aichat.css`: `.auic ol, .auic ul {
     list-style:none }`, `.auic h1..h6 { font-size: inherit }`) strips its bullets, numbers and
     heading sizes. It would render, wrongly, and look broken.

   So this is a third renderer, deliberately: pure, `--aui-*`-tokened, correct in both themes, and
   covering exactly the types `pages/authoring.py` can produce. Anything else renders as a labelled
   placeholder rather than silently vanishing — a preview that hides a block is worse than one that
   admits it. */

export type PreviewBlock = {
  id: string;
  type: string;
  text?: string;
  checked?: boolean;
  language?: string;
  icon?: string;
  depth?: number;
  header?: string[];
  rows?: string[][];
};

/** Block text carries markdown MARKERS (`**bold**`, `` `code` ``, `[a](b)`) — that is the editor's
 *  own in-block format (`components/pages/inlineText.js`), not something added for the preview. So
 *  it is rendered as inline markdown. `StaticMarkdown` wraps in a `<p>`; for a heading or a list
 *  item we want the marks without the paragraph, hence the unwrapping `p` override. */
const INLINE_COMPONENTS = { ...MD_COMPONENTS, p: ({ children }: React.ComponentProps<"p">) => <>{children}</> };

const Inline = memo(function Inline({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={INLINE_COMPONENTS}>
      {text}
    </Markdown>
  );
});

const INDENT_PX = 22;

function BlockView({ b }: { b: PreviewBlock }) {
  const pad = b.depth ? { paddingInlineStart: b.depth * INDENT_PX } : undefined;
  const t = b.type;

  if (t === "divider") return <hr className="pgp-hr" />;

  if (t === "heading_1") return <h1 className="pgp-h1"><Inline text={b.text} /></h1>;
  if (t === "heading_2") return <h2 className="pgp-h2"><Inline text={b.text} /></h2>;
  if (t === "heading_3") return <h3 className="pgp-h3"><Inline text={b.text} /></h3>;

  if (t === "bulleted_list_item")
    return (
      <div className="pgp-li" style={pad}>
        <span className="pgp-bullet" aria-hidden="true">•</span>
        <span><Inline text={b.text} /></span>
      </div>
    );

  if (t === "numbered_list_item")
    // The ordinal is intentionally a static marker rather than a computed count: numbering in the
    // real editor is derived across the whole array by the list owner, and inventing a different
    // number here would make the preview disagree with the page it creates.
    return (
      <div className="pgp-li" style={pad}>
        <span className="pgp-bullet pgp-num" aria-hidden="true">1.</span>
        <span><Inline text={b.text} /></span>
      </div>
    );

  if (t === "to_do")
    return (
      <div className="pgp-li" style={pad}>
        <span className={cn("pgp-check", b.checked && "pgp-check--on")} aria-hidden="true">
          {b.checked ? "✓" : ""}
        </span>
        <span className={cn(b.checked && "pgp-done")}><Inline text={b.text} /></span>
      </div>
    );

  if (t === "toggle")
    return (
      <details className="pgp-toggle" style={pad} open>
        <summary><Inline text={b.text} /></summary>
      </details>
    );

  if (t === "quote")
    return <blockquote className="pgp-quote"><Inline text={b.text} /></blockquote>;

  if (t === "callout")
    return (
      <div className="pgp-callout">
        <span className="pgp-callout-ico" aria-hidden="true">{b.icon || "💡"}</span>
        <div><Inline text={b.text} /></div>
      </div>
    );

  if (t === "code")
    return (
      <div className="pgp-code">
        {b.language ? <div className="pgp-code-lang">{b.language}</div> : null}
        <pre>{b.text || ""}</pre>
      </div>
    );

  if (t === "table") {
    const header = b.header || [];
    const rows = b.rows || [];
    const cols = Math.max(header.length, ...rows.map((r) => r.length), 1);
    // Cells carry inline MARKERS like every other block's text, and the Pages editor renders them
    // (MentionCell → renderInto). So the preview has to as well, or a bold cell would read
    // `**GLM-5.2**` here and bold on the created page — and this preview's whole promise is that it
    // shows what export will write.
    return (
      <div className="aui-art-tablewrap pgp-tablewrap">
        <table className="aui-art-table">
          <thead>
            <tr>
              {Array.from({ length: cols }, (_, i) => (
                <th key={i}><Inline text={header[i] ?? ""} /></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>
                {Array.from({ length: cols }, (_, i) => (
                  <td key={i}><Inline text={r[i] ?? ""} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (t === "paragraph")
    return b.text ? <p className="pgp-p"><Inline text={b.text} /></p> : <p className="pgp-spacer" />;

  // Not authorable by the model today (image, embed, database, spreadsheet…). Named rather than
  // dropped, so a preview can never quietly differ from the page that gets created.
  return <div className="pgp-unknown">{t.replace(/_/g, " ")} block</div>;
}

export const BlocksPreview = memo(function BlocksPreview({
  blocks,
  title,
  icon,
}: {
  blocks: PreviewBlock[];
  title?: string;
  icon?: string;
}) {
  return (
    <div className="pgp">
      {(title || icon) && (
        <div className="pgp-head">
          {icon ? <span className="pgp-icon" aria-hidden="true">{icon}</span> : null}
          <h1 className="pgp-title">{title || "Untitled"}</h1>
        </div>
      )}
      {blocks.map((b) => (
        <BlockView key={b.id} b={b} />
      ))}
    </div>
  );
});
