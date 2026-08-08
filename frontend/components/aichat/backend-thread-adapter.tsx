"use client";

// DB persistence for the AI-chat section, wired to the platform's EXISTING
// chat-thread backend (server.py: /api/chat/threads[...]; ArcadeDB
// chat_conversations + chat_messages, per-user + per-workspace scoped via the
// session cookie — lib/apiFetch's fetch patch attaches it to the API origin).
//
// Two adapters, mirroring assistant-ui's cloud integration shape:
//  · RemoteThreadListAdapter  — the sidebar thread list (list/create/rename/delete
//    + AI title via the backend's own titler).
//  · ThreadHistoryAdapter     — per-thread message history. Each runtime message is
//    stored as one chat_messages row: `text` carries the plain text (feeds the
//    backend AI titler + search), and the schemaless `render` column carries the
//    full AI SDK storage envelope {id, parent_id, format, content} so reloads
//    rebuild the exact message tree (branches included). Rows without that
//    envelope (threads from the previous chat system) degrade to plain-text
//    messages so old conversations stay readable.

import { useMemo, useState } from "react";
import {
  useAui,
  type RemoteThreadListAdapter,
  type ThreadHistoryAdapter,
  type MessageFormatAdapter,
  type GenericThreadHistoryAdapter,
  type ThreadMessage,
} from "@assistant-ui/react";
import { createAssistantStream } from "assistant-stream";
import { toast } from "@/lib/notify";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
const ENVELOPE_KEY = "__aui";

/* Every stored-artifact id referenced anywhere in an encoded message.
   Deliberately a scan of the SERIALISED entry rather than a walk of `content.attachments[].content`:
   the encoded shape is the history format's business and has already changed once (attachments live
   beside `content`, not inside it, and `convertParts` drops `file` parts from the visible content),
   so a structural walk silently returns [] the next time it moves. The URL is the one thing that
   cannot change without breaking the previews themselves. Deduped, and capped so a pathological
   message can never turn one persist into an unbounded write. */
const ARTIFACT_URL_RE = /\/api\/storage\/item\/([^/"'\\?#]+)\//g;
function artifactIdsIn(content: unknown, cap = 24): string[] {
  let s = "";
  try {
    s = JSON.stringify(content ?? "");
  } catch {
    return [];
  }
  const out = new Set<string>();
  for (const m of s.matchAll(ARTIFACT_URL_RE)) {
    try {
      out.add(decodeURIComponent(m[1]!));
    } catch {
      out.add(m[1]!);
    }
    if (out.size >= cap) break;
  }
  return [...out];
}

type BackendThreadRow = {
  id: string;
  title?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

type BackendMessageRow = {
  id: string;
  role?: string;
  text?: string;
  investigation?: {
    [ENVELOPE_KEY]?: string;
    entry?: {
      id: string;
      parent_id: string | null;
      format: string;
      content: Record<string, unknown>;
    };
  } | null;
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!r.ok) throw new Error(`${path} → ${r.status}`);
  return (await r.json()) as T;
}

/** Plain text of a ThreadMessage / stored UIMessage (for the backend `text` column + titles). */
function textOf(parts: readonly { type: string; text?: string }[] | undefined): string {
  return (parts ?? [])
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join("\n");
}

const DEFAULT_TITLES = new Set(["new chat", ""]);

export function isDefaultTitle(title: string | null | undefined): boolean {
  return DEFAULT_TITLES.has((title ?? "").trim().toLowerCase());
}

export function useBackendThreadListAdapter(): RemoteThreadListAdapter {
  return useMemo<RemoteThreadListAdapter>(
    () => ({
      async list() {
        const rows = await api<BackendThreadRow[]>("/api/chat/threads");
        return {
          threads: rows.map((r) => ({
            status: "regular" as const,
            remoteId: r.id,
            title: r.title ?? undefined,
            lastMessageAt: r.updated_at ? new Date(r.updated_at) : undefined,
            externalId: undefined,
          })),
        };
      },

      async initialize() {
        // Deliberately NO client id: the runtime's local placeholder is a
        // "__LOCALID_…" marker, which must not become the durable identity —
        // the server mints a UUID and the RETURNED id is the remote identity.
        const created = await api<BackendThreadRow>("/api/chat/threads", {
          method: "POST",
          body: JSON.stringify({}),
        });
        return { remoteId: created.id, externalId: undefined };
      },

      async rename(remoteId, newTitle) {
        await api(`/api/chat/threads/${encodeURIComponent(remoteId)}`, {
          method: "PATCH",
          body: JSON.stringify({ title: newTitle }),
        });
      },

      // The backend has no archived state (the Archive menu item is removed).
      async archive() {},
      async unarchive() {},

      async delete(remoteId) {
        /* ⚠️ A FAILED DELETE IS OTHERWISE COMPLETELY SILENT. `useThreadListItemDelete` calls this
           without awaiting or catching, and the runtime's optimistic update ROLLS BACK on a
           rejection — so the thread vanishes for one frame and comes straight back, with nothing
           logged and nothing shown. Say it out loud; the throw is preserved so the rollback (which
           is correct — the row really is still there) still happens. */
        try {
          await api(`/api/chat/threads/${encodeURIComponent(remoteId)}`, {
            method: "DELETE",
          });
        } catch (e) {
          toast("Couldn't delete that chat — please try again.", { type: "error" });
          console.error("[chat] delete thread failed:", e);
          throw e;
        }
      },

      async generateTitle(remoteId, messages: readonly ThreadMessage[]) {
        const firstUser = messages.find((m) => m.role === "user");
        const seed = textOf(
          firstUser?.content as { type: string; text?: string }[],
        ).trim();
        let title = seed.slice(0, 60) || "New chat";
        if (seed) {
          try {
            // Re-POST with the SAME id + the first user message: the backend
            // AI-titles it (generate_thread_title) — its own create path — and
            // keeps the id, so this reuses the platform titler with no new API.
            const res = await api<BackendThreadRow>("/api/chat/threads", {
              method: "POST",
              body: JSON.stringify({ id: remoteId, title: seed }),
            });
            if (res.title) title = res.title;
          } catch {
            // Backend titler unavailable → persist the truncation instead.
            try {
              await api(`/api/chat/threads/${encodeURIComponent(remoteId)}`, {
                method: "PATCH",
                body: JSON.stringify({ title }),
              });
            } catch {
              /* keep the local title only */
            }
          }
        }
        return createAssistantStream((c) => {
          c.appendText(title);
        });
      },

      async fetch(threadId) {
        const rows = await api<BackendThreadRow[]>("/api/chat/threads");
        const r = rows.find((row) => row.id === threadId);
        if (!r) throw new Error(`Thread "${threadId}" not found.`);
        return {
          status: "regular" as const,
          remoteId: r.id,
          title: r.title ?? undefined,
          lastMessageAt: r.updated_at ? new Date(r.updated_at) : undefined,
          externalId: undefined,
        };
      },
    }),
    [],
  );
}

export function useBackendHistoryAdapter(): ThreadHistoryAdapter {
  const aui = useAui();
  const [adapter] = useState<ThreadHistoryAdapter>(() => ({
    // Legacy (format-less) surface — unused by useChatRuntime, which always goes
    // through withFormat; kept minimal to satisfy the interface.
    async load() {
      return { messages: [] };
    },
    async append() {},

    withFormat<TMessage, TStorage extends Record<string, unknown>>(
      fmt: MessageFormatAdapter<TMessage, TStorage>,
    ): GenericThreadHistoryAdapter<TMessage> {
      const remoteIdOf = () =>
        aui.threadListItem.source
          ? aui.threadListItem().getState().remoteId
          : undefined;
      return {
        async load() {
          const remoteId = remoteIdOf();
          if (!remoteId) return { messages: [] };
          let rows: BackendMessageRow[] = [];
          try {
            rows = await api<BackendMessageRow[]>(
              `/api/chat/threads/${encodeURIComponent(remoteId)}/messages`,
            );
          } catch (e) {
            console.warn("[aichat] history load failed:", e);
            return { messages: [] };
          }
          const messages: { parentId: string | null; message: TMessage }[] = [];
          let lastId: string | null = null;
          for (const row of rows) {
            // save_message json.dumps() the payload → it usually round-trips as a
            // JSON STRING; parse before reading the envelope.
            let env = row.investigation as BackendMessageRow["investigation"] | string;
            if (typeof env === "string") {
              try {
                env = JSON.parse(env) as BackendMessageRow["investigation"];
              } catch {
                env = null;
              }
            }
            if (env && env[ENVELOPE_KEY] === fmt.format && env.entry) {
              const item = fmt.decode(
                env.entry as Parameters<typeof fmt.decode>[0],
              );
              messages.push(item);
              lastId = env.entry.id;
            } else if ((row.text ?? "").trim()) {
              // Legacy row from the previous chat system → plain-text message.
              const legacy = {
                id: `legacy-${row.id}`,
                role: row.role === "assistant" ? "assistant" : "user",
                parts: [{ type: "text", text: row.text }],
              };
              messages.push({
                parentId: lastId,
                message: legacy as unknown as TMessage,
              });
              lastId = legacy.id;
            }
          }
          return { headId: lastId, messages };
        },

        async append(item) {
          try {
            const { remoteId } = await aui.threadListItem().initialize();
            const message = item.message as {
              role?: string;
              parts?: { type: string; text?: string }[];
            };
            const entry = {
              id: fmt.getId(item.message),
              parent_id: item.parentId,
              format: fmt.format,
              content: fmt.encode(item),
            };
            await api(
              `/api/chat/threads/${encodeURIComponent(remoteId)}/messages`,
              {
                method: "POST",
                body: JSON.stringify({
                  role: message.role === "user" ? "user" : "assistant",
                  text: textOf(message.parts),
                  render: { [ENVELOPE_KEY]: fmt.format, entry },
                  // THE ATTACHMENT BIND. A file is uploaded the moment it is PICKED, which is
                  // routinely before the thread exists — so the upload could only stamp `""` (see
                  // demo-runtime-provider). This is the first moment a real thread id is
                  // guaranteed (`initialize()` mints it), and `entry.content` is the exact payload
                  // being persisted, so the ids taken from it are precisely this message's files.
                  // The server re-stamps them; without it a thread's own attachments are
                  // unfindable by thread, which is what the "attach earlier files" picker and the
                  // initiative routing both scope on.
                  attachment_ids: artifactIdsIn(entry.content),
                }),
              },
            );
          } catch (e) {
            console.warn("[aichat] history append failed:", e);
          }
        },

        // The backend has no per-message update (only used for timing metadata
        // refreshes) — skipping it loses nothing user-visible.
        async update() {},
      };
    },
  }));
  return adapter;
}
