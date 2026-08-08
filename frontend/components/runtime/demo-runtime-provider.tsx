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

  /* MINT THE THREAD WHILE THEY ARE STILL TYPING.
     `AssistantChatTransport.prepareSendMessagesRequest` awaits `threadListItem.initialize()`
     BEFORE the /api/aichat request body exists, and for a brand-new thread that `initialize()`
     is a real network round-trip: `POST /api/chat/threads` (backend-thread-adapter.tsx). So the
     very first message of a conversation waits for the backend to mint a thread, and only THEN
     starts the model call — with the composer already showing "Connecting…" for all of it.
     It is the ONE cost in this path that is uniquely first-message, which is exactly the shape
     of the reported symptom ("the FIRST query … got stuck at connecting").

     It is worst precisely when it is most visible: `POST /api/chat/threads` is a sync FastAPI
     route, and for ~108s after a deploy the boot-time torch warm competes with those for CPU
     (§0ay) — MEASURED, one GIL-bound thread inflates a single ArcadeDB round-trip 28.7x.

     `initialize()` is already MEMOISED by the runtime (RemoteThreadListThreadListRuntimeCore
     keeps `initializeTask` and hands the same promise to every later caller), so starting it
     early costs exactly one request — the same one — and the send path then awaits an
     already-resolved promise. Fire-and-forget on purpose: a failure here must not surface, it
     just leaves the send path to make the call itself, as it does today. */
  const primedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!id || primedRef.current === id) return;
    primedRef.current = id;
    try {
      if (aui.threadListItem.source) void aui.threadListItem().initialize()?.catch?.(() => {});
    } catch {
      /* the thread item is not mounted yet — the send path will initialize it as before */
    }
  }, [id, aui]);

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
