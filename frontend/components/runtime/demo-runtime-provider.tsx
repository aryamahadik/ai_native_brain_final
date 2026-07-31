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
import {
  isDefaultTitle,
  useBackendHistoryAdapter,
  useBackendThreadListAdapter,
} from "@/components/aichat/backend-thread-adapter";
import { createBackendAttachmentAdapter } from "@/components/aichat/backend-attachment-adapter";
import { toast } from "@/lib/notify";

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
  const threadIdRef = useRef<() => string>(() => "");
  threadIdRef.current = () => {
    try {
      return (aui.threadListItem.source ? aui.threadListItem().getState().remoteId : "") || "";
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
