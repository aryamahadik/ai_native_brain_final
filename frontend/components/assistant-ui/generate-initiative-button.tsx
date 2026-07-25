"use client";

/* "Generate initiative" — appears in the assistant action bar ONLY on a message that is
   an investigation answer (detected by the presence of an `investigation_step` tool-call
   part — the reliable signal the deep-investigation lane (route.ts `investigationResponse`)
   leaves behind; see base.tsx `cotGroupBy`, which routes that same tool name).

   WHY THIS RE-RUNS THE INVESTIGATION (read before "simplifying"): the backend endpoint
   this wires — `POST /api/initiatives` → `initiatives.create_from_investigation` — needs
   the investigation's full structured `result` (subgraph, hypotheses, events, tracking
   metric, …), not just the rendered answer text. The chat lane that produces this message
   (`app/api/aichat/route.ts investigationResponse`) calls `/api/investigate` with
   `ephemeral:true` specifically so NOTHING is persisted for the chat lane (no case file,
   no duplicate thread) — so that full result exists only transiently inside route.ts and
   is never sent to the browser (only the plain-text answer streams down). Rather than
   editing route.ts (out of scope here — another agent owns it) to smuggle the result out,
   this button re-issues the SAME investigation directly from the client (mirroring
   route.ts's own fetch+SSE-parse of `/api/investigate`) to obtain a fresh, real `result`
   object, then posts THAT to `/api/initiatives`. The backend's own extensive per-stage
   caching (README §0k/§0l) means a repeat of the same query is materially cheaper than a
   cold run, and the endpoint is idempotent per thread (`initiatives.find_by_thread`) — a
   second click (or a reload) that lands on "exists" is treated as success, not an error. */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  unstable_defaultDirectiveFormatter,
  useAuiState,
} from "@assistant-ui/react";
import {
  AlertTriangleIcon,
  ExternalLinkIcon,
  Loader2Icon,
  RocketIcon,
} from "lucide-react";
import { TooltipIconButton } from "@/components/assistant-ui/tooltip-icon-button";
import { createInitiative } from "@/lib/initiativesApi";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";

type InvestigateEvent = {
  type?: string;
  result?: Record<string, unknown>;
  message?: string;
};

/** Reads the `/api/investigate` NDJSON-over-SSE stream (same wire format route.ts's
 *  `investigationResponse` already parses) and resolves the complete result payload. */
async function runInvestigationForResult(
  query: string,
  threadId: string | undefined,
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  const resp = await fetch(`${API_BASE}/api/investigate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      ephemeral: true, // never touch chat persistence — this call only needs the result
      ...(threadId ? { thread_id: threadId } : {}),
    }),
    signal,
  });
  if (!resp.ok || !resp.body) {
    let msg = `The investigation could not start (${resp.status}).`;
    try {
      const j = (await resp.json()) as { detail?: string; message?: string };
      msg = j?.detail || j?.message || msg;
    } catch {
      /* body wasn't JSON — keep the status message */
    }
    throw new Error(msg);
  }

  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let result: Record<string, unknown> | null = null;
  let errMsg = "";

  outer: while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of frame.split("\n")) {
        if (!line.startsWith("data:")) continue;
        let ev: InvestigateEvent;
        try {
          ev = JSON.parse(line.slice(5));
        } catch {
          continue;
        }
        if (ev.type === "answer_ready" || ev.type === "final") {
          result = ev.result ?? result;
          if (ev.type === "final") {
            try {
              await reader.cancel();
            } catch {
              /* ignore */
            }
            break outer;
          }
        } else if (ev.type === "error") {
          errMsg = ev.message || "The investigation failed.";
          try {
            await reader.cancel();
          } catch {
            /* ignore */
          }
          break outer;
        }
      }
    }
  }

  if (!result && errMsg) throw new Error(errMsg);
  return result;
}

/** The question this investigation answered, recovered from the nearest preceding user
 *  turn and stripped of its `:command[...]{name=...}` directive prefix (the slash-command
 *  chip syntax — see directive-text.tsx / route.ts `parseCommand`, same format). */
function useInvestigationQuestion(): string {
  return useAuiState((s) => {
    const idx = s.message.index;
    const msgs = s.thread.messages;
    for (let i = idx - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (!m || m.role !== "user") continue;
      const raw = (m.content ?? [])
        .filter(
          (p): p is { type: "text"; text: string } =>
            p.type === "text" && typeof (p as { text?: unknown }).text === "string",
        )
        .map((p) => p.text)
        .join(" ")
        .trim();
      if (!raw) continue;
      const segments = unstable_defaultDirectiveFormatter.parse(raw);
      const stripped = segments
        .map((seg) => (seg.kind === "text" ? seg.text : ""))
        .join("")
        .trim();
      return stripped || raw;
    }
    return "";
  });
}

type Status = "idle" | "loading" | "done" | "error";

export function GenerateInitiativeButton() {
  const isInvestigation = useAuiState((s) =>
    s.message.role === "assistant" &&
    s.message.content.some((p) => p.type === "tool-call" && p.toolName === "investigation_step"),
  );
  const isRunning = useAuiState((s) => s.message.status?.type === "running");
  const messageId = useAuiState((s) => s.message.id);
  const remoteId = useAuiState(
    (s) => s.threads.threadItems.find((t) => t.id === s.threads.mainThreadId)?.remoteId,
  );
  const question = useInvestigationQuestion();

  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [initiative, setInitiative] = useState<{ id: string; name: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const openInitiative = useCallback((id: string) => {
    window.dispatchEvent(new CustomEvent("atmos-open-initiative", { detail: { id } }));
  }, []);

  const handleClick = useCallback(async () => {
    if (status === "loading") return;
    if (initiative) {
      openInitiative(initiative.id);
      return;
    }
    if (!question) {
      setStatus("error");
      setError("Couldn't find the original question for this investigation.");
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("loading");
    setError(null);
    try {
      const result = await runInvestigationForResult(question, remoteId, controller.signal);
      if (!result) throw new Error("The investigation didn't return a usable result.");
      const created = await createInitiative({ result, thread_id: remoteId, message_id: messageId });
      setInitiative({ id: created.id, name: created.name || "" });
      setStatus("done");
      openInitiative(created.id);
    } catch (e) {
      if (controller.signal.aborted) return;
      const err = e as { code?: string; existing?: { id?: string; name?: string }; message?: string };
      if (err?.code === "exists" && err.existing?.id) {
        setInitiative({ id: err.existing.id, name: err.existing.name || "" });
        setStatus("done");
        openInitiative(err.existing.id);
        return;
      }
      setError(err?.message || "Could not create the initiative.");
      setStatus("error");
    }
  }, [status, initiative, question, remoteId, messageId, openInitiative]);

  if (!isInvestigation || isRunning) return null;

  if (status === "loading") {
    return (
      <TooltipIconButton
        tooltip="Generating the initiative — re-running this investigation for fresh data, this can take a minute…"
        disabled
      >
        <Loader2Icon className="animate-spin" />
      </TooltipIconButton>
    );
  }
  if (status === "done" && initiative) {
    return (
      <TooltipIconButton
        tooltip={initiative.name ? `Open “${initiative.name}”` : "Open the initiative"}
        onClick={handleClick}
      >
        <ExternalLinkIcon />
      </TooltipIconButton>
    );
  }
  if (status === "error") {
    return (
      <TooltipIconButton
        tooltip={`${error || "Could not create the initiative."} Click to retry.`}
        onClick={handleClick}
      >
        <AlertTriangleIcon />
      </TooltipIconButton>
    );
  }
  return (
    <TooltipIconButton tooltip="Generate initiative from this investigation" onClick={handleClick}>
      <RocketIcon />
    </TooltipIconButton>
  );
}
