"use client";

import { useEffect, useRef, useState } from "react";
import {
  AssistantRuntimeProvider,
  useAssistantRuntime,
  useAui,
  useAuiState,
  useRemoteThreadListRuntime,
} from "@assistant-ui/react";
import {
  AssistantChatTransport,
  useAISDKRuntime,
} from "@assistant-ui/react-ai-sdk";
import { useChat } from "@ai-sdk/react";
import { isToolUIPart } from "ai";
import {
  isDefaultTitle,
  useBackendHistoryAdapter,
  useBackendThreadListAdapter,
} from "@/components/aichat/backend-thread-adapter";
import { createBackendAttachmentAdapter } from "@/components/aichat/backend-attachment-adapter";
import { toast } from "@/lib/notify";

/* These two tool calls are deliberately different from a provider tool that was cut off while
   running. `route.ts` writes their fully formed input and then ends the stream so the browser can
   collect a human choice in the docked wizard. They MUST stay `input-available` until that card
   calls `addResult()`; treating them as unfinished work erases the wizard the moment the stream
   reaches `ready`.

   The AI SDK can represent an unknown streamed tool as either `dynamic-tool` + `toolName` or a
   static `tool-<name>` part depending on the generic message type in play. Resolve both shapes so
   this guard cannot disappear after an SDK typing/runtime upgrade. Only this exact terminal-ready
   state is exempt: an `input-streaming` config call still means the stream was interrupted and is
   correctly finalized as an error. */
const PARKED_INTERACTIVE_TOOL_NAMES = new Set([
  "web_scrape_config",
  "investigation_scrape_config",
]);

function isIntentionallyParkedInteractiveTool(part: unknown): boolean {
  if (!part || typeof part !== "object") return false;
  const candidate = part as {
    state?: unknown;
    type?: unknown;
    toolName?: unknown;
  };
  if (candidate.state !== "input-available") return false;
  const toolName =
    typeof candidate.toolName === "string"
      ? candidate.toolName
      : typeof candidate.type === "string" && candidate.type.startsWith("tool-")
        ? candidate.type.slice("tool-".length)
        : "";
  return PARKED_INTERACTIVE_TOOL_NAMES.has(toolName);
}

// The chat runtime, DB-backed: threads + messages persist to the platform's
// existing /api/chat/threads backend (see backend-thread-adapter.tsx). This
// re-composes react-ai-sdk's useChatRuntime internals (useChat + AssistantChat
// Transport + useAISDKRuntime under useRemoteThreadListRuntime) with OUR thread
// list + history adapters instead of assistant-cloud.
function useBackendChatThreadRuntime() {
  const aui = useAui();
  const id = useAuiState((s) => s.threadListItem.id);
  // The USER'S timezone rides along on every turn. The server knows the correct INSTANT but not
  // where the user is, and without it the model has no idea what today is — which is why web
  // searches came back with 2024/2025 pages: with no date in context a model falls back to its
  // training cutoff. The route renders the current time in this zone (see DATE_CONTEXT), so the
  // date the model reasons with is the user's local one, never the server's.
  const [transport] = useState(
    () =>
      new AssistantChatTransport({
        api: "/api/aichat",
        headers: () => ({
          "x-client-timezone":
            (typeof Intl !== "undefined" &&
              Intl.DateTimeFormat().resolvedOptions().timeZone) ||
            "",
        }),
      }),
  );
  const chat = useChat({ id, transport });

  /* ── STOP MUST NOT THROW THE TURN AWAY ────────────────────────────────────────────────────────
     Pressing Stop while a tool call is in flight — which is exactly the multi-minute `render_html`
     wait — used to lose the ENTIRE assistant turn. Reload, or switch threads and come back, and the
     text, the reasoning and the tool cards were all gone. Four links, each read in the installed
     packages:
       1. on abort the AI SDK does NOT finalize in-flight tool parts (ai/dist/index.js:16961 returns
          early on AbortError), so the part stays `state:"input-streaming"` with no output;
       2. assistant-ui treats a tool-call part with no result as PENDING
          (external-message-converter.js:10);
       3. a message with a pending tool call gets status `requires-action` (auto-status.js);
       4. and `useExternalHistory` SKIPS any message that is not `complete`/`incomplete`
          (useExternalHistory.js:147) — so `backend-thread-adapter.append()` is never called and
          nothing is written.
     The same non-terminal part is also why the card span "Building the page…" forever: its status
     resolves to the message's `requires-action`, which is neither `running` nor `incomplete`, so the
     spinner branch matched permanently.

     The library already has this exact routine — `completePendingToolCalls` in
     useAISDKRuntime.js:116 — but it is wired only to the NEXT send, not to cancel. So run it when
     the run ENDS: a settled stream with a non-terminal tool part is a cancelled or cut tool call,
     and marking it errored is the truthful record AND the shape the library itself would write on
     the next message. On a normal completion there is nothing non-terminal, so this is a no-op.

     One intentional exception exists: the config-first web-scrape and investigation-gate tools
     are parked `input-available` questions, not unfinished provider work. Their form owns the
     eventual `addResult()`. Do not turn those into errors merely because the surrounding stream
     correctly ended. */
  useEffect(() => {
    if (chat.status !== "ready" && chat.status !== "error") return;
    chat.setMessages((messages) => {
      const last = messages.at(-1);
      if (last?.role !== "assistant") return messages;
      let changed = false;
      const parts = last.parts?.map((part) => {
        if (!isToolUIPart(part)) return part;
        if (part.state === "output-available" || part.state === "output-error") return part;
        if (isIntentionallyParkedInteractiveTool(part)) return part;
        changed = true;
        /* Shaped exactly like the library's own `completePendingToolCalls`: drop `approval` and
           supply `input`, which the `output-error` variant requires but an `input-streaming` part
           has not necessarily got yet. The cast is because that union is only expressible with the
           per-tool generics the runtime erases here. */
        const { approval: _approval, ...rest } = part as typeof part & { approval?: unknown };
        return {
          ...rest,
          input: (part as { input?: unknown }).input ?? {},
          state: "output-error",
          errorText: "Stopped before this finished.",
        } as unknown as typeof part;
      });
      if (!changed) return messages;
      return [...messages.slice(0, -1), { ...last, parts }];
    });
    // `chat` is a fresh object every render; keying on the status alone is what makes this fire
    // once per transition instead of on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.status]);
  const history = useBackendHistoryAdapter();
  // EVERY file type. Each pick is uploaded to /api/chat/attachment, which extracts its text
  // (PP-OCRv6 medium for images and scanned PDFs, MarkItDown for Office, Kreuzberg for the rest,
  // raw UTF-8 for source code) and keeps the original so the artifact panel can render it back.
  // See backend-attachment-adapter.ts for why the two library adapters could not work here: their
  // combined accept list excluded pdf/docx/code, and every model in the chain is text-only, so an
  // image part is rejected by the provider itself.
  //
  // THE THREAD ID MUST BE THE **REMOTE** ONE. `s.threadListItem.id` is the runtime's local handle,
  // and for a thread that has not been persisted yet that is a `__LOCALID_…` placeholder — the
  // history adapter is explicit that "the server mints a UUID and the RETURNED id is the remote
  // identity". The upload's thread_id is what `initiatives.find_by_thread` matches on to route a
  // file into the initiative a conversation produced, so a local placeholder would silently skip
  // that. Read the remote id the same way the history adapter does, and fall back to "" (the
  // endpoint treats an unknown thread as "no initiative", which is the correct behaviour for a
  // brand-new conversation).
  // …and `remoteId` IS NOT ENOUGH ON ITS OWN. Reading it before the thread has been persisted
  // yields the runtime's own `__LOCALID_…` handle rather than undefined, so the guard above passed
  // it straight through: VERIFIED against live data — every chat attachment row in ws_atmosphor was
  // stamped `chat_thread:__LOCALID_0pUpqTZ`, rows written the same day. A local handle is not a
  // thread id anywhere else in the system, so it made those files permanently unfindable by thread
  // (and silently skipped the initiative routing this comment describes). Reject it explicitly;
  // `backend-thread-adapter.append()` binds the real id the moment the thread is persisted.
  const threadIdRef = useRef<() => string>(() => "");
  threadIdRef.current = () => {
    try {
      const id = (aui.threadListItem.source ? aui.threadListItem().getState().remoteId : "") || "";
      return id.startsWith("__LOCALID_") ? "" : id;
    } catch {
      return "";   // the thread item is not mounted yet — no initiative to route to anyway
    }
  };
  const [attachments] = useState(() =>
    createBackendAttachmentAdapter({
      threadId: () => threadIdRef.current(),
      // The library's own failure paths are SILENT — the dropzone swallows into console.error and
      // ComposerAddAttachment neither awaits nor catches — so an unreadable file used to do
      // literally nothing visible. Say it out loud.
      onError: (message) => toast(message, { type: "error" }),
    }),
  );
  const runtime = useAISDKRuntime(chat, { adapters: { history, attachments } });
  transport.setRuntime(runtime);
  transport.__internal_setGetThreadListItem(() =>
    aui.threadListItem.source ? aui.threadListItem() : undefined,
  );
  return runtime;
}

// After a thread's first completed exchange, ask the adapter for a real title
// (the backend's own AI titler) — the runtime has no auto-trigger of its own.
function AutoThreadTitle() {
  const runtime = useAssistantRuntime();
  const titledRef = useRef<Set<string>>(new Set());
  const threadId = useAuiState((s) => s.threads.mainThreadId);
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const messageCount = useAuiState((s) => s.thread.messages.length);
  const title = useAuiState(
    (s) => s.threads.threadItems.find((t) => t.id === s.threads.mainThreadId)?.title,
  );

  useEffect(() => {
    if (!threadId || isRunning || messageCount < 2) return;
    if (!isDefaultTitle(title)) return;
    if (titledRef.current.has(threadId)) return;
    titledRef.current.add(threadId);
    runtime.threads.mainItem.generateTitle().catch(() => {
      titledRef.current.delete(threadId);
    });
  }, [threadId, isRunning, messageCount, title, runtime]);

  return null;
}

export function DemoRuntimeProvider({ children }: { children: React.ReactNode }) {
  const adapter = useBackendThreadListAdapter();
  const runtime = useRemoteThreadListRuntime({
    runtimeHook: useBackendChatThreadRuntime,
    adapter,
    allowNesting: true,
  });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <AutoThreadTitle />
      {children}
    </AssistantRuntimeProvider>
  );
}
