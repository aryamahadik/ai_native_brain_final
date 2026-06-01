// Thread/message persistence API (ArcadeDB-backed FastAPI server).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function listThreads() {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads`);
    if (!r.ok) return [];
    return await r.json();
  } catch { return []; }
}

export async function getThreadMessages(id) {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads/${id}/messages`);
    if (!r.ok) return [];
    return await r.json();
  } catch { return []; }
}

export async function deleteThread(id) {
  try {
    await fetch(`${API_BASE}/api/chat/threads/${id}`, { method: 'DELETE' });
  } catch { /* ignore */ }
}

export async function getIntegrations() {
  try {
    const r = await fetch(`${API_BASE}/api/integrations`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

export async function runBrain() {
  try {
    const r = await fetch(`${API_BASE}/api/brain/run`, { method: 'POST' });
    if (!r.ok) return { ok: false, message: `Backend returned HTTP ${r.status}` };
    return await r.json();
  } catch {
    return { ok: false, message: `Could not reach the backend at ${API_BASE} — is server.py running?` };
  }
}

export async function getBrainStatus() {
  try {
    const r = await fetch(`${API_BASE}/api/brain/status`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

// One signal's full journey through the pipeline (random rich example if no id).
export async function getBrainTrace(signalId) {
  try {
    const url = signalId
      ? `${API_BASE}/api/brain/trace?signal_id=${encodeURIComponent(signalId)}`
      : `${API_BASE}/api/brain/trace`;
    const r = await fetch(url);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

export async function getTokenBudget(threadId) {
  try {
    const url = threadId
      ? `${API_BASE}/api/chat/token-budget?thread_id=${encodeURIComponent(threadId)}`
      : `${API_BASE}/api/chat/token-budget`;
    const r = await fetch(url);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
