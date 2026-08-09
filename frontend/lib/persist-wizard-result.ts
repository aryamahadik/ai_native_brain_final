/* Durable result hand-off for the two client-owned chat wizards.

   A config-first route deliberately closes its stream after emitting a small, terminal tool
   output. That output is a durable marker, not the user's eventual choice. Once the person picks
   an option, the browser must patch THAT exact stored tool call rather than append another chat
   message or rely on assistant-ui's local-only `addResult()` update. */

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";

export type WizardToolName =
  | "web_scrape_config"
  | "investigation_scrape_config";

export type PendingWizardMarker<K extends WizardToolName = WizardToolName> = {
  pending: true;
  kind: K;
  version: 1;
};

type WizardResultReceipt = {
  ok?: unknown;
  error?: unknown;
  updated?: unknown;
};

/** True only for the exact route-owned durable marker. A generic `{pending:true}` result must
 * never revive a human-input UI: it could be an unrelated tool's data or a future tool contract. */
export function isPendingWizardMarker<K extends WizardToolName>(
  value: unknown,
  kind: K,
): value is PendingWizardMarker<K> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const marker = value as Record<string, unknown>;
  const keys = Object.keys(marker);
  return (
    keys.length === 3 &&
    keys.includes("pending") &&
    keys.includes("kind") &&
    keys.includes("version") &&
    marker.pending === true &&
    marker.kind === kind &&
    marker.version === 1
  );
}

/**
 * The tool cards are rendered once for every transcript message. Only the current terminal
 * assistant turn may own a live wizard: otherwise opening an old chat could dock a stale form,
 * and its later `addResult()` would target the current message instead of its historical card.
 */
export function isLatestAssistantTurn(state: unknown): boolean {
  if (!state || typeof state !== "object") return false;
  const root = state as {
    message?: { id?: unknown; index?: unknown; isLast?: unknown; role?: unknown };
    thread?: { messages?: unknown };
  };
  const message = root.message;
  if (!message || message.role !== "assistant") return false;
  if (message.isLast === true) return true;
  const messages = Array.isArray(root.thread?.messages) ? root.thread!.messages : [];
  if (messages.length === 0) return false;
  const last = messages[messages.length - 1] as { id?: unknown } | undefined;
  return (
    (typeof message.id === "string" && message.id.length > 0 && last?.id === message.id) ||
    (typeof message.index === "number" && message.index === messages.length - 1)
  );
}

export class WizardResultNotFoundError extends Error {
  constructor() {
    super("The saved wizard setup was not found. Start the scrape again from a new command.");
    this.name = "WizardResultNotFoundError";
  }
}

function errorMessage(data: unknown, fallback: string): string {
  if (data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string") {
    return (data as { error: string }).error || fallback;
  }
  return fallback;
}

/** Patch the exact persisted UIMessage tool part. A just-created thread can briefly race the
 * history write, so a bounded retry is intentional; it is not a blind retry of the user's scrape. */
export async function persistWizardToolResult({
  threadId,
  toolName,
  toolCallId,
  result,
}: {
  threadId: string;
  toolName: WizardToolName;
  toolCallId: string;
  result: Record<string, unknown>;
}): Promise<void> {
  const tid = (threadId || "").trim();
  const callId = (toolCallId || "").trim();
  if (!tid || !callId) {
    throw new Error("This chat is still being saved. Please wait a moment, then choose again.");
  }

  // The first request normally succeeds. Retry only a not-found response: that is the expected
  // short race where the assistant marker has rendered locally but its history row has not landed.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response: Response;
    let body: WizardResultReceipt | null = null;
    try {
      response = await fetch(
        `${API_BASE}/api/chat/threads/${encodeURIComponent(tid)}/wizard-tool-result`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            tool_name: toolName,
            tool_call_id: callId,
            result,
          }),
        },
      );
      body = (await response.json().catch(() => null)) as WizardResultReceipt | null;
    } catch {
      throw new Error("Couldn’t save this setup. Check your connection and try again.");
    }

    if (response.ok && body?.ok === true) return;
    const notFound = response.status === 404 || body?.error === "not_found";
    if (notFound && attempt < 2) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 140 * (attempt + 1));
      });
      continue;
    }
    if (notFound) throw new WizardResultNotFoundError();
    throw new Error(errorMessage(body, "Couldn’t save this setup. Please try again."));
  }
}
