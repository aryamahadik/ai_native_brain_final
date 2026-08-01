"use client";

import "@assistant-ui/react-markdown/styles/dot.css";

import {
  type CodeHeaderProps,
  MarkdownTextPrimitive,
  unstable_memoizeMarkdownComponents as memoizeMarkdownComponents,
  useIsMarkdownCodeBlock,
} from "@assistant-ui/react-markdown";
import remarkGfm from "remark-gfm";
import { isValidElement, type FC, type ReactNode, memo, useMemo, useState } from "react";
import { CheckIcon, CopyIcon, FileTextIcon } from "lucide-react";
import { defaultUrlTransform } from "react-markdown";

import { TooltipIconButton } from "@/components/assistant-ui/tooltip-icon-button";
import { useAuiState } from "@assistant-ui/react";
import { usePanel } from "@/components/aichat/panel-store";
import { collectSources } from "@/components/assistant-ui/message-sources";
import { IntegrationLogo } from "@/components/assistant-ui/integration-logo";
import { Favicon, hostOf } from "@/components/assistant-ui/web-search-tool";
import { resolveSlug } from "@/lib/integrationLogos";
import { cn } from "@/lib/utils";

// The official assistant-ui registry markdown-text component (r.assistant-ui.com/
// markdown-text.json): per-element spacing rhythm, real list markers, rounded
// bordered tables, code blocks with a language header + copy button, and the
// streaming "●" dot cursor (dot.css). One deviation: the registry's `defer` prop
// does not exist in @assistant-ui/react-markdown 0.14.x, so it is omitted.
// react-markdown's default urlTransform allow-lists only http(s)/irc(s)/mailto/xmpp and
// otherwise SANITIZES THE HREF TO "" (see react-markdown/lib/index.js `defaultUrlTransform` /
// `safeProtocol`) — so the KG citation contract's `kg://node/<id>` scheme would silently lose
// its href before CitationLink ever sees it. Pass those straight through unchanged (it never
// leaves the app — CitationLink intercepts the click and never navigates), everything else
// keeps the normal safety sanitization.
function urlTransform(value: string): string {
  if (KG_NODE_HREF_RX.test(value)) return value;
  return defaultUrlTransform(value);
}

/* `smooth` defaults to true, and its animator commits React state on EVERY requestAnimationFrame
   that still has backlog. react-markdown is not memoized, so each commit re-parses the WHOLE
   growing string through the unified pipeline: measured 444 full re-parses for one 8,708-char
   answer (114 driven by the stream's own chunks, 330 by rAF), costing 0.40ms at 500 chars rising
   to 6.55ms at 8,708 — a couple of seconds of main-thread work spread across the reveal, before
   hast→JSX and reconciliation. The same component renders reasoning parts, which stream for a
   whole multi-minute investigation rather than five seconds.

   minCommitMs caps the commit rate without touching the animation: character-level smoothing is
   fully intact, the reveal just steps at ~30fps instead of racing the compositor. 33ms halves the
   rAF-driven commits (330 → 165). Deliberately NOT `smooth={false}` — that removes the writing
   animation the paced reveal exists to produce. */
const SMOOTH = { minCommitMs: 33 } as const;

const MarkdownTextImpl = () => {
  return (
    <MarkdownTextPrimitive
      remarkPlugins={[remarkGfm]}
      className="aui-md"
      components={defaultComponents}
      urlTransform={urlTransform}
      smooth={SMOOTH}
    />
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

/* CITATION PILL (G). The model already cites as `([techcrunch.com](https://…))`
   (see ROUTER_GUIDE), so rather than inventing a new `[N]` convention the model would have
   to comply with, we render the links it ALREADY emits: if a link's href matches one of this
   message's source parts, it becomes a pill carrying that site's real favicon + its index.
   Everything else stays an ordinary link.

   KG RECORD CITATIONS — the investigator's answer contract (see brain/read/agentic): every
   evidence reference is an ordinary markdown link `[<short human label>](kg://node/<node_id>)`.
   Plain markdown so it degrades gracefully anywhere; here the `kg://` scheme is intercepted and
   opens that record's full detail in the chat's right-hand side panel (reusing the exact same
   NodeDetailBody the Data section uses) instead of navigating — so a user never sees a raw
   node-id/uuid in the answer text, only a clickable label.

   Why the `a` override and nothing fancier: rehype-raw is not installed, so any injected raw
   HTML would render as escaped text, and GFM footnotes would need the model to reliably emit
   matching definition blocks. This path needs no new markdown machinery.

   MUST live at module scope and read state via useAuiState — defaultComponents is wrapped by
   memoizeMarkdownComponents, so a closure-captured prop would be frozen. */
const KG_NODE_HREF_RX = /^kg:\/\/node\/([^/?#\s]+)/i;

// Flatten a link's rendered children (usually plain text, but GFM can nest e.g. `**bold**`)
// into a plain string for aria-label/title — never render raw markup into those attributes.
function flattenChildrenText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenChildrenText).join("");
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode };
    return flattenChildrenText(props?.children);
  }
  return "";
}

/* A KG citation's label is written by the backend as `<source> · <verbatim slice>` (see
   brain/read/agentic/controller.py `_cite_label`), e.g. `jira · AT-338 promo code fails`.
   Split that leading source off and resolve it against the 18 bundled integration logos,
   so the pill can LEAD WITH THE BRAND MARK and drop the now-redundant word. `resolveSlug`
   returns null for anything that is not one of the 18 (`record`, `person`, an entity type,
   or a label with no source prefix at all) — those keep the plain text-only rendering,
   never a wrong or broken mark. The 32-char cap keeps a stray "·" mid-sentence from being
   mistaken for a source prefix. */
const CITE_SOURCE_RX = /^([^·\n]{1,32})·([\s\S]*)$/;

function citeSource(label: string): { slug: string; rest: string } | null {
  const m = CITE_SOURCE_RX.exec(label);
  if (m) {
    const slug = resolveSlug(m[1]!.trim());
    return slug ? { slug, rest: m[2]!.trim() || m[1]!.trim() } : null;
  }
  // `_cite_label`'s no-text branch emits the bare source with no separator. Resolve the
  // WHOLE label — `resolveSlug` squashes only whitespace/dots/dashes, so a real sentence
  // never matches one of the 18.
  const bare = resolveSlug(label.trim());
  return bare ? { slug: bare, rest: label.trim() } : null;
}

function normalizeUrl(u?: string): string {
  if (!u) return "";
  try {
    const x = new URL(u);
    x.hash = "";
    x.search = "";
    // Compare on HOST+PATH, dropping the scheme and a leading `www.`. The old form compared
    // `origin + pathname`, so http/https or www/non-www variants of the SAME page failed to match and
    // fell through to the broad domain fallback. Now that the fallback is (correctly) narrow, exact
    // matching has to absorb those benign variants itself or genuine citations would silently
    // downgrade to plain links.
    const host = x.hostname.replace(/^www\./i, "").toLowerCase();
    return (host + x.pathname).replace(/\/+$/, "").toLowerCase();
  } catch {
    return (u || "")
      .replace(/^https?:\/\//i, "")
      .replace(/^www\./i, "")
      .replace(/[#?].*$/, "")
      .replace(/\/+$/, "")
      .toLowerCase();
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const CitationLink: FC<React.ComponentProps<"a">> = ({ className, href, children, ...props }) => {
  const parts = useAuiState((s: any) => s.message?.parts);
  const sources = useMemo(() => collectSources(parts), [parts]);
  const hit = useMemo(() => {
    if (!href || sources.length === 0) return null;
    const n = normalizeUrl(href);
    // ① EXACT URL (normalized: scheme/host-case/`www.`/trailing slash/utm tail all tolerated).
    const exact = sources.find((s) => normalizeUrl(s.url) === n);
    if (exact) return exact;
    // ② HOST fallback — DELIBERATELY NARROW. It used to be `sources.find(s => s.domain === hostOf(href))`,
    // which certified ANY same-host source as the citation and then rendered the pill pointing at THAT
    // source (`href={hit.url}` below). So a model writing [nytimes.com](https://nytimes.com/2026/invented)
    // produced a numbered, favicon'd, aria-labelled citation that opened a REAL BUT DIFFERENT article —
    // a reader auditing the claim landed on a plausible page and could not detect the substitution.
    // That is worse than an uncited claim: it manufactures the appearance of verification.
    // A host match is now honoured ONLY when the model cited the SITE ITSELF (root/near-root path) and
    // exactly ONE source carries that host, so there is no ambiguity about what it referred to. A cited
    // DEEP PATH that matches nothing we retrieved is treated as unresolved and rendered as a plain link.
    const host = hostOf(href);
    if (!host) return null;
    let path = "";
    try {
      path = new URL(href, "https://x.invalid").pathname.replace(/\/+$/, "");
    } catch {
      path = "";
    }
    if (path !== "") return null;                       // a specific page we never retrieved → not a citation
    const sameHost = sources.filter((s) => s.domain && s.domain === host);
    return sameHost.length === 1 ? sameHost[0] : null;  // ambiguous host → unresolved, never guess
  }, [href, sources]);

  const kgMatch = href ? KG_NODE_HREF_RX.exec(href) : null;
  if (kgMatch) {
    const nodeId = decodeURIComponent(kgMatch[1]);
    const label = flattenChildrenText(children).trim();
    // the record's own integration leads the pill; unknown source → the generic doc icon
    const src = label ? citeSource(label) : null;
    return (
      <a
        className={cn("aui-md-cite aui-md-cite--kg", className)}
        href={href}
        role="button"
        aria-label={label ? `Open record: ${label}` : "Open record"}
        title={label || undefined}
        onClick={(e) => {
          e.preventDefault();
          usePanel.getState().openRecord(nodeId, label);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          usePanel.getState().openRecord(nodeId, label);
        }}
        {...props}
      >
        {/* Logo-only pill: a citation is a small clickable source mark, NOT inline prose —
            the record's own text (src.rest / children) lives in the title + record panel, so
            a long evidence slice can never read as a sentence continuation. */}
        {src ? (
          <IntegrationLogo name={src.slug} size={14} className="aui-md-cite-kg-logo" />
        ) : (
          <FileTextIcon className="aui-md-cite-kg-ico size-3" />
        )}
      </a>
    );
  }

  if (!hit) {
    return (
      <a
        className={cn(
          "aui-md-a text-primary hover:text-primary/80 underline underline-offset-2",
          className,
        )}
        href={href}
        // was missing: a citation click used to navigate the whole chat away in-tab
        target="_blank"
        rel="noopener noreferrer"
        {...props}
      >
        {children}
      </a>
    );
  }
  return (
    <a
      className={cn("aui-md-cite", className)}
      href={hit.url}
      target="_blank"
      rel="noopener noreferrer"
      role="doc-noteref"
      aria-label={`Source ${hit.index}: ${hit.domain} — ${hit.title}`}
      title={`${hit.domain} — ${hit.title}`}
      onClick={(e) => {
        e.preventDefault();
        usePanel.getState().openSources(sources, hit.url);
      }}
      {...props}
    >
      <Favicon domain={hit.domain} size={13} />
      <span className="aui-md-cite-n">{hit.index}</span>
    </a>
  );
};
/* eslint-enable @typescript-eslint/no-explicit-any */

const CodeHeader: FC<CodeHeaderProps> = ({ language, code }) => {
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const onCopy = () => {
    if (!code || isCopied) return;
    copyToClipboard(code);
  };

  return (
    <div className="aui-code-header-root border-border/50 bg-muted/50 mt-3 flex items-center justify-between rounded-t-xl border border-b-0 px-3.5 py-1.5 text-xs">
      <span className="aui-code-header-language text-muted-foreground font-medium lowercase">
        {language}
      </span>
      <TooltipIconButton tooltip="Copy" onClick={onCopy}>
        {!isCopied && (
          <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
        )}
        {isCopied && (
          <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
        )}
      </TooltipIconButton>
    </div>
  );
};

const useCopyToClipboard = ({
  copiedDuration = 3000,
}: {
  copiedDuration?: number;
} = {}) => {
  const [isCopied, setIsCopied] = useState<boolean>(false);

  const copyToClipboard = (value: string) => {
    if (!value || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }

    navigator.clipboard.writeText(value).then(
      () => {
        setIsCopied(true);
        setTimeout(() => setIsCopied(false), copiedDuration);
      },
      () => {},
    );
  };

  return { isCopied, copyToClipboard };
};

const defaultComponents = memoizeMarkdownComponents({
  h1: ({ className, ...props }) => (
    <h1
      className={cn(
        "aui-md-h1 mt-5 mb-2 scroll-m-20 text-xl font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h2: ({ className, ...props }) => (
    <h2
      className={cn(
        "aui-md-h2 mt-5 mb-2 scroll-m-20 text-lg font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h3: ({ className, ...props }) => (
    <h3
      className={cn(
        "aui-md-h3 mt-4 mb-1.5 scroll-m-20 text-base font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h4: ({ className, ...props }) => (
    <h4
      className={cn(
        "aui-md-h4 mt-3.5 mb-1 scroll-m-20 text-base font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h5: ({ className, ...props }) => (
    <h5
      className={cn(
        "aui-md-h5 mt-3 mb-1 text-sm font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h6: ({ className, ...props }) => (
    <h6
      className={cn(
        "aui-md-h6 mt-3 mb-1 text-sm font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  p: ({ className, ...props }) => (
    <p
      className={cn(
        "aui-md-p my-3 leading-relaxed first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  a: CitationLink,
  blockquote: ({ className, ...props }) => (
    <blockquote
      className={cn(
        "aui-md-blockquote border-muted-foreground/30 text-muted-foreground my-3 border-s-2 ps-4",
        className,
      )}
      {...props}
    />
  ),
  ul: ({ className, ...props }) => (
    <ul
      className={cn(
        "aui-md-ul marker:text-muted-foreground my-3 ms-5 list-disc [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }) => (
    <ol
      className={cn(
        "aui-md-ol marker:text-muted-foreground my-3 ms-5 list-decimal [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  hr: ({ className, ...props }) => (
    <hr
      className={cn("aui-md-hr border-muted-foreground/20 my-3", className)}
      {...props}
    />
  ),
  table: ({ className, ...props }) => (
    // Wrapped so a wide table scrolls horizontally instead of squishing its columns
    // (was `w-full overflow-y-auto` with no horizontal escape — see aichat.css .aui-md-table-wrap).
    <div className="aui-md-table-wrap">
      <table
        className={cn(
          "aui-md-table border-separate border-spacing-0",
          className,
        )}
        {...props}
      />
    </div>
  ),
  th: ({ className, ...props }) => (
    <th
      className={cn(
        "aui-md-th bg-muted px-3 py-1.5 text-start font-medium first:rounded-ss-lg last:rounded-se-lg [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  td: ({ className, ...props }) => (
    <td
      className={cn(
        "aui-md-td border-muted-foreground/20 border-s border-b px-3 py-1.5 text-start last:border-e [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  tr: ({ className, ...props }) => (
    <tr
      className={cn(
        "aui-md-tr m-0 border-b p-0 first:border-t [&:last-child>td:first-child]:rounded-es-lg [&:last-child>td:last-child]:rounded-ee-lg",
        className,
      )}
      {...props}
    />
  ),
  li: ({ className, ...props }) => (
    <li className={cn("aui-md-li leading-relaxed", className)} {...props} />
  ),
  strong: ({ className, ...props }) => (
    <strong
      className={cn("aui-md-strong font-semibold", className)}
      {...props}
    />
  ),
  sup: ({ className, ...props }) => (
    <sup
      className={cn("aui-md-sup [&>a]:text-xs [&>a]:no-underline", className)}
      {...props}
    />
  ),
  pre: ({ className, ...props }) => (
    <pre
      className={cn(
        "aui-md-pre border-border/50 bg-muted/30 overflow-x-auto rounded-t-none rounded-b-xl border border-t-0 p-3.5 text-[13px] leading-relaxed",
        className,
      )}
      {...props}
    />
  ),
  code: function Code({ className, ...props }) {
    const isCodeBlock = useIsMarkdownCodeBlock();
    return (
      <code
        className={cn(
          !isCodeBlock &&
            "aui-md-inline-code bg-muted rounded-md px-1.5 py-0.5 font-mono text-[0.85em]",
          className,
        )}
        {...props}
      />
    );
  },
  CodeHeader,
});
