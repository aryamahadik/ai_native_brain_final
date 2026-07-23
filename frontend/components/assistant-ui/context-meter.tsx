"use client";

// Claude-style context meter for the chat composer — REAL token counts from the
// platform's existing `POST /api/chat/tokens` endpoint (Mistral tokenizer +
// per-model context windows in chat_meta.py; nothing re-counted client-side).
// A small ring next to the model picker; hover = the full breakdown (system /
// conversation / memory / reserve / free).
import { useEffect, useState } from "react";
import { useAui, useAuiState } from "@assistant-ui/react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useModelStore } from "@/components/aichat/model-store";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";

type MeterCategory = { key: string; label: string; tokens: number; color: string };
type Meter = {
  used: number;
  context: number;
  reserve: number;
  free: number;
  pct: number;
  tokenizer: string;
  categories: MeterCategory[];
};

function fmtTok(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}K`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function ContextMeter() {
  const modelId = useModelStore((s) => s.modelId);
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const remoteId = useAuiState(
    (s) =>
      s.threads.threadItems.find((t) => t.id === s.threads.mainThreadId)
        ?.remoteId,
  );
  const aui = useAui();
  // Signature of the conversation — refetch when a turn settles or the thread
  // switches, never per streamed token.
  const msgSig = useAuiState(
    (s) => `${s.threads.mainThreadId}:${s.thread.messages.length}`,
  );

  const [meter, setMeter] = useState<Meter | null>(null);

  useEffect(() => {
    if (isRunning) return;
    const timer = setTimeout(async () => {
      try {
        const messages = aui
          .thread()
          .getState()
          .messages.map((m) => ({
            role: m.role,
            content: m.content
              .filter(
                (p): p is { type: "text" | "reasoning"; text: string } =>
                  (p.type === "text" || p.type === "reasoning") &&
                  typeof (p as { text?: unknown }).text === "string",
              )
              .map((p) => p.text)
              .join("\n"),
          }));
        const r = await fetch(`${API_BASE}/api/chat/tokens`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages,
            model: modelId,
            thread_id: remoteId ?? null,
          }),
        });
        if (r.ok) setMeter((await r.json()) as Meter);
      } catch {
        /* meter is decorative — never break the chat */
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [msgSig, modelId, remoteId, isRunning, aui]);

  if (!meter) return null;

  const pct = Math.min(100, meter.pct);
  const R = 7;
  const C = 2 * Math.PI * R;
  const ringColor =
    pct >= 90 ? "#e5484d" : pct >= 70 ? "#e5a13d" : "var(--aui-muted-foreground)";

  return (
    <Popover>
      <PopoverTrigger asChild>
        {/* size-7 circle — the exact geometry of the send/mic buttons beside it,
            so the hover background aligns with theirs. Click opens the panel. */}
        <button
          type="button"
          aria-label={`Context used: ${fmtTok(meter.used)} of ${fmtTok(meter.context)} tokens (${meter.pct}%)`}
          className="text-muted-foreground hover:bg-accent hover:text-accent-foreground data-[state=open]:bg-accent flex size-7 items-center justify-center rounded-full transition-colors"
        >
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
            <circle
              cx="9"
              cy="9"
              r={R}
              fill="none"
              stroke="var(--aui-border)"
              strokeWidth="2.5"
            />
            <circle
              cx="9"
              cy="9"
              r={R}
              fill="none"
              stroke={ringColor}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={`${(pct / 100) * C} ${C}`}
              transform="rotate(-90 9 9)"
            />
          </svg>
        </button>
      </PopoverTrigger>
      {/* Theme-adaptive card (popover surface — light card in light theme, dark in dark). */}
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        className="w-auto rounded-xl px-3 py-2.5 shadow-md border-border/60"
      >
        <div className="flex flex-col gap-1.5 text-xs">
          <div className="font-medium">
            Context · {fmtTok(meter.used)} / {fmtTok(meter.context)} ({meter.pct}
            %)
          </div>
          {meter.categories.map((c) => (
            <div key={c.key} className="flex items-center justify-between gap-6">
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="inline-block size-2 rounded-full"
                  style={{ background: c.color }}
                />
                {c.label}
              </span>
              <span className="tabular-nums opacity-80">{fmtTok(c.tokens)}</span>
            </div>
          ))}
          <div className="mt-0.5 opacity-60">
            {meter.tokenizer === "mistral"
              ? "Mistral tokenizer · live counts"
              : "Estimated counts"}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
