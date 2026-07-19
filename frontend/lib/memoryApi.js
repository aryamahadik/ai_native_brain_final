// Memory API client — /api/memory/*. What the AI has learned about you, per workspace + per member
// (the backend resolves both from the session, so there is nothing to pass here).
//
// The edit is a POST, not a PATCH: the backend's hardened CORS allow_methods has no PATCH, and a
// rejected preflight surfaces in the browser as an opaque "Failed to fetch" rather than a status.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.message)) || `Request failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;   // 422 = the identity guard refused the text; the pane shows `detail`.
    throw err;
  }
  return data;
}

export const memoryApi = {
  list: () => call('/api/memory/facts'),
  edit: (id, text) => call(`/api/memory/facts/${encodeURIComponent(id)}`, { method: 'POST', body: { text } }),
  remove: (id) => call(`/api/memory/facts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clear: () => call('/api/memory/facts', { method: 'DELETE' }),
};

export default memoryApi;
