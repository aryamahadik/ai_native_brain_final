"use client";

import { useEffect, useRef, useState } from "react";
import {
  AssistantRuntimeProvider,
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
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
  // Accept images AND text-based files (.txt/.md/.json/.csv…) — the model can read text
  // files as content; both render through the premium File card / attachment chip.
  const [attachments] = useState(
    () =>
      new CompositeAttachmentAdapter([
        new SimpleImageAttachmentAdapter(),
        new SimpleTextAttachmentAdapter(),
      ]),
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
