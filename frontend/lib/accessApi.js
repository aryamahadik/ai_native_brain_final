// Access-code client — the invite-only gate. A signed-in but unverified account redeems a single-use
// admin code ONCE to permanently authorize its email; the endpoint returns the refreshed session
// payload (now code_verified) so the gate advances. Mirrors authApi.js's call() helper.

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
    err.status = res.status;
    throw err;
  }
  return data;
}

export const accessApi = {
  // POST { code } (authenticated) → redeems the code for the signed-in user; resolves to the refreshed
  // session payload (user.code_verified === true). Throws with the server's `detail` on an invalid code.
  verifyCode(code) {
    return call('/api/access/verify-code', { method: 'POST', body: { code } });
  },
};

export default accessApi;
