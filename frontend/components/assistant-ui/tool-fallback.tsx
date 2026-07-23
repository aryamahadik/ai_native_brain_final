"use client";

/* ToolFallback — the GPT-style tool-call card.
   The PRIMARY UI is a human status line ("Calling weather tool…" with a spinner +
   shimmer while running → "Called weather tool" with a check when done); the raw
   parameters + result live behind a chevron, collapsed by default. Handles every
   status: running (args still streaming or executing), complete, incomplete/error,
   requires-action. */

import { useState } from "react";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  LoaderIcon,
  WrenchIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

// Friendly, speakable names for known tools; anything else gets a readable
// fallback ("search_knowledge_base" → "search knowledge base tool").
const FRIENDLY_TOOL_NAMES: Record<string, string> = {
  get_weather: "weather tool",
  geocode_location: "geocoding tool",
  web_search: "web search",
  read_web_page: "web page reader",
  // the real workspace tool belt (app/api/aichat/route.ts)
  lookup_integration_data: "integration data lookup",
  lookup_platform_data: "platform data lookup",
  search_scraped_data: "scraped-data search",
  web_scrape_search: "web source search",
  web_scrape_start: "web scrape",
};

function friendlyToolName(toolName: string): string {
  if (FRIENDLY_TOOL_NAMES[toolName]) return FRIENDLY_TOOL_NAMES[toolName];
  const words = toolName.replace(/[_-]+/g, " ").trim();
  return /tool/i.test(words) ? words : `${words} tool`;
}

export const ToolFallback: ToolCallMessagePartComponent = ({
  toolName,
  argsText,
  result,
  status,
  isError,
}) => {
  const [open, setOpen] = useState(false);
  const friendly = friendlyToolName(toolName);

  const running = status.type === "running" || status.type === "requires-action";
  const failed =
    isError || (status.type === "incomplete" && status.reason === "error");
  const cancelled =
    status.type === "incomplete" && status.reason === "cancelled";

  const label = failed
    ? `${friendly[0].toUpperCase()}${friendly.slice(1)} failed`
    : cancelled
      ? `${friendly[0].toUpperCase()}${friendly.slice(1)} cancelled`
      : running
        ? `Calling ${friendly}…`
        : `Called ${friendly}`;

  return (
    <div data-slot="aui_tool-fallback" className="w-full text-sm">
      {/* status line — a GHOST row that mirrors the reasoning trigger exactly
          (same icon column at x0, same gap), so the chain of thought reads as one
          aligned stream: Reasoning ▸ / ✓ Called weather tool / Reasoning ▸ … */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="text-muted-foreground hover:text-foreground flex w-full cursor-pointer items-center gap-2 py-1.5 text-start transition-colors"
      >
        {running ? (
          <LoaderIcon className="size-4 shrink-0 animate-spin [animation-duration:0.6s]" />
        ) : failed || cancelled ? (
          <CircleAlertIcon className="text-destructive size-4 shrink-0" />
        ) : (
          <CheckIcon className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        )}
        <span className="relative inline-block min-w-0 flex-1 truncate leading-none">
          <span className="text-sm font-medium">{label}</span>
          {running && (
            <span
              aria-hidden
              className="shimmer pointer-events-none absolute inset-0 text-sm font-medium motion-reduce:animate-none"
            >
              {label}
            </span>
          )}
        </span>
        <span className="text-muted-foreground/70 flex shrink-0 items-center gap-1.5 font-mono text-xs">
          <WrenchIcon className="size-3" />
          {toolName}
        </span>
        <ChevronDownIcon
          className={cn(
            "size-3.5 shrink-0 transition-transform duration-200",
            open ? "rotate-0" : "-rotate-90",
          )}
        />
      </button>

      {/* details — a bordered panel INDENTED to the text column (ms-6, like the
          reasoning body's ps-6), shown only when expanded */}
      {open && (
        <div className="border-border/60 bg-muted/30 animate-in fade-in-0 slide-in-from-top-1 ms-6 mt-1 mb-1.5 rounded-lg border px-3 py-2 duration-150">
          {argsText ? (
            <div>
              <div className="text-muted-foreground/70 mb-1 text-[10px] font-medium tracking-wide uppercase">
                Parameters
              </div>
              <pre className="bg-background/60 overflow-auto rounded-md p-2 text-xs leading-relaxed">
                {argsText}
              </pre>
            </div>
          ) : null}
          {result !== undefined ? (
            <div className={argsText ? "mt-2" : undefined}>
              <div className="text-muted-foreground/70 mb-1 text-[10px] font-medium tracking-wide uppercase">
                Result
              </div>
              <pre className="bg-background/60 overflow-auto rounded-md p-2 text-xs leading-relaxed">
                {typeof result === "string"
                  ? result
                  : JSON.stringify(result, null, 2)}
              </pre>
            </div>
          ) : running ? (
            <div className="text-muted-foreground/70 text-xs italic">
              Waiting for the result…
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
