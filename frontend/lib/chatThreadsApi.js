// Chat-thread persistence client → ArcadeDB-backed FastAPI.
// 100% open-source / free path: threads + messages persist straight to ArcadeDB
// (chat_conversations / chat_messages). No LLM, no Anthropic, no paid API. The AI
// responder is NOT wired yet — this only saves what the user types (and is
// schema-ready for assistant replies later).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

// Returns the thread list on success (a real [] means "genuinely no threads"), or `null` on a
// transient FAILURE (backend restarting / unreachable / non-2xx) after retries. The distinction
// matters: a failed fetch must NOT be treated as "no chats" and wipe the sidebar — the data is safe
// in ArcadeDB, so the caller keeps what it has and retries. This is the fix for "chats vanish on a
// hard reload" — a Ctrl+Shift+R that lands while the server is momentarily down used to return [].
export async function listThreads({ retries = 4, backoff = 400 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetch(`${API_BASE}/api/chat/threads`);
      if (r.ok) return await r.json(); // [{ id, title, created_at, updated_at }] — even [] is authoritative
      // non-2xx (e.g. 502/503 while uvicorn reloads) → fall through to retry
    } catch { /* network error (backend down/restarting) → retry */ }
    if (attempt < retries) await new Promise((res) => setTimeout(res, backoff * (attempt + 1)));
  }
  return null; // exhausted retries → signal FAILURE, distinct from an empty list
}

// `id` (optional): when the caller already minted a local thread id (optimistic create), pass it so
// the SERVER row uses the SAME id — no duplicate, and the AI-named title can be patched in later.
export async function createThread(title, id) {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: title || 'New chat', id: id || null }),
    });
    if (!r.ok) return null;
    return await r.json(); // { id, title, created_at, updated_at }
  } catch { return null; }
}

export async function getThreadMessages(tid) {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads/${encodeURIComponent(tid)}/messages`);
    if (!r.ok) return [];
    return await r.json(); // [{ id, role, text, created_at, ... }] ordered oldest→newest
  } catch { return []; }
}

// Persists one message. RETRIES on failure — the server returns {ok:false} with HTTP 200 when a
// transient ArcadeDB 503 (concurrent write) drops the INSERT, so we must inspect the JSON `ok`, not
// just r.ok, and retry. This (plus the server-side retry) is why a user turn is no longer lost.
export async function addMessage(tid, role, text, render, attachments, { retries = 3, backoff = 300 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetch(`${API_BASE}/api/chat/threads/${encodeURIComponent(tid)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // `render` (assistant): the chat reasoning + lookup operation timeline, so the thinking
        // dropdown survives a thread reload. null for user turns / a plain reply.
        // `attachments` (user): file chips [{name, chars}] so they re-render on reload.
        body: JSON.stringify({ role, text, render: render || null, attachments: attachments || null }),
      });
      if (r.ok) {
        const j = await r.json().catch(() => null); // { ok, id }
        if (j && j.ok) return j;                     // genuinely persisted
        // else: server swallowed a transient DB error (ok:false) → fall through to retry
      }
    } catch { /* network error → retry */ }
    if (attempt < retries) await new Promise((res) => setTimeout(res, backoff * (attempt + 1)));
  }
  return null; // exhausted retries — not persisted
}

export async function deleteThread(tid) {
  try {
    await fetch(`${API_BASE}/api/chat/threads/${encodeURIComponent(tid)}`, { method: 'DELETE' });
  } catch { /* ignore */ }
}

// Rename a thread (the ⋯ menu → Rename). Optimistic on the client; this just persists it.
export async function renameThread(tid, title) {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads/${encodeURIComponent(tid)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    if (r.ok) return await r.json(); // { ok, id, title }
  } catch { /* ignore */ }
  return null;
}

// Delete specific messages (by DB id) from a thread — used by edit/regenerate to drop the
// superseded turns so they don't reload.
export async function deleteMessages(tid, ids) {
  if (!ids || !ids.length) return;
  try {
    await fetch(`${API_BASE}/api/chat/threads/${encodeURIComponent(tid)}/messages/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
  } catch { /* ignore */ }
}
