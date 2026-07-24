// Integrations + AI-Brain backend API (ArcadeDB-backed FastAPI server).
// (The chat thread/token-budget helpers that used to live here were removed with the
//  AI chat UI; these four power the Integrations section.)

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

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

export async function stopBrain() {
  try {
    const r = await fetch(`${API_BASE}/api/brain/stop`, { method: 'POST' });
    if (!r.ok) return { ok: false, message: `Backend returned HTTP ${r.status}` };
    return await r.json();
  } catch {
    return { ok: false, message: `Could not reach the backend at ${API_BASE}.` };
  }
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
