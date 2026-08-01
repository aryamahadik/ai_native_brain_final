"use client";

/* The Sources strip under an assistant answer — the favicon stack + "N sources" chip that
   Grok / ChatGPT / Perplexity all converged on. Clicking it opens the source detail panel.

   Rendered ONCE per message from the aggregated `source` parts, not per part: individual
   source parts render nothing (base.tsx `case "source"`). Before this, the only way to see
   which sites an answer used was two clicks deep inside the collapsed "N tool calls" group. */

import { useMemo, type FC } from "react";
import { ChevronRightIcon } from "lucide-react";
import { useAuiState } from "@assistant-ui/react";
import { usePanel, type PanelSource } from "@/components/aichat/panel-store";
import { Favicon, hostOf } from "@/components/assistant-ui/web-search-tool";

/* eslint-disable @typescript-eslint/no-explicit-any */

// Collect the message's `source` parts into the panel's shape, deduped by URL.
// Exported so the citation pill resolves against the exact same list.
export function collectSources(parts: readonly any[] | undefined): PanelSource[] {
  const out: PanelSource[] = [];
  const seen = new Set<string>();
  for (const p of parts ?? []) {
    if (p?.type !== "source" || p?.sourceType !== "url") continue;
    const url: string = p.url;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const meta = (p.providerMetadata?.atmos ?? {}) as Record<string, unknown>;
    const domain = String(meta.domain || "") || hostOf(url);
    out.push({
      url,
      title: p.title || domain || url,
      domain,
      snippet: String(meta.snippet || ""),
      index: Number(meta.index) || out.length + 1,
      // Was this page actually OPENED, or only seen as a search snippet? The strip used to call
      // every encountered result a "source used for this answer".
      read: Boolean(meta.read),
      date: String(meta.date || "") || null,
      dateConfidence: String(meta.dateConfidence || "") || null,
    });
  }
  return out;
}

export const MessageSources: FC = () => {
  // `message.parts` (PartState[], carries status) — NOT `message.content`, which is the raw
  // ThreadAssistantMessagePart[] and is not interchangeable.
  const parts = useAuiState((s: any) => s.message.parts);
  const sources = useMemo(() => collectSources(parts), [parts]);
  if (sources.length === 0) return null;

  // one tile per DOMAIN in the stack (a 25-result answer over 8 sites shows 8, not 25)
  const domains: string[] = [];
  for (const s of sources) {
    if (s.domain && !domains.includes(s.domain)) domains.push(s.domain);
  }

  // Up to four marks, then a "+N" counter — a stack of eight overlapping favicons stops reading
  // as anything. The full list is one click away in the panel.
  const shown = domains.slice(0, 4);
  const rest = domains.length - shown.length;

  // "Read" is the honest count. Everything else was only SEEN as a search snippet, and calling
  // 72 unopened results "sources used for this answer" is how a single-snippet claim came to look
  // heavily sourced. Show the read count when we have one, and keep the rest as "found".
  const readN = sources.filter((s) => s.read).length;
  const label = readN > 0
    ? `${readN} read${sources.length > readN ? ` · ${sources.length - readN} found` : ""}`
    : `${sources.length} found`;
  const aria = readN > 0
    ? `Show sources: ${readN} page${readN === 1 ? "" : "s"} read` +
      (sources.length > readN ? `, ${sources.length - readN} more found in search but not opened` : "")
    : `Show the ${sources.length} search result${sources.length === 1 ? "" : "s"} found — none were opened`;

  return (
    <button
      type="button"
      className="aui-sources-strip"
      onClick={() => usePanel.getState().openSources(sources)}
      title={domains.join(" · ")}
      aria-label={aria}
    >
      <span className="aui-sources-stack">
        {shown.map((d) => (
          <span key={d} className="aui-sources-stack-item">
            <Favicon domain={d} size={14} />
          </span>
        ))}
        {rest > 0 && (
          <span className="aui-sources-stack-item aui-sources-more">+{rest}</span>
        )}
      </span>
      <span className="aui-sources-count">{label}</span>
      <ChevronRightIcon className="aui-sources-chev" aria-hidden />
    </button>
  );
};
