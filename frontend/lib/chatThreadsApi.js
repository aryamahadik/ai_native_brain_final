// Chat-thread persistence client → ArcadeDB-backed FastAPI.
// 100% open-source / free path: threads + messages persist straight to ArcadeDB
// (chat_conversations / chat_messages). No LLM, no Anthropic, no paid API. The AI
// responder is NOT wired yet — this only saves what the user types (and is
// schema-ready for assistant replies later).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function listThreads() {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads`);
    if (!r.ok) return [];
    return await r.json(); // [{ id, title, created_at, updated_at }]
  } catch { return []; }
}

export async function createThread(title) {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: title || 'New chat' }),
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

export async function addMessage(tid, role, text, render) {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads/${encodeURIComponent(tid)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `render` (assistant): the chat reasoning + lookup operation timeline, so the thinking
      // dropdown survives a thread reload. null for user turns / a plain reply.
      body: JSON.stringify({ role, text, render: render || null }),
    });
    if (!r.ok) return null;
    return await r.json(); // { ok, id }
  } catch { return null; }
}

export async function deleteThread(tid) {
  try {
    await fetch(`${API_BASE}/api/chat/threads/${encodeURIComponent(tid)}`, { method: 'DELETE' });
  } catch { /* ignore */ }
}
