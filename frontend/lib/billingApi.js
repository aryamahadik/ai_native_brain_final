// Billing API client — /api/billing/*. Sends the session cookie (credentials:'include' via the
// global apiFetch patch). selectPlan() is the MOCK checkout (no Stripe yet): it just assigns the
// plan and returns the refreshed session payload {user, workspaces, active_workspace_id, billing}.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.message)) || `Request failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const billingApi = {
  // Selectable tier catalog (for the picker + upgrade modal).
  plans() { return call('/api/billing/plans'); },
  // Account plan + live usage + the full catalog (for the Plan & usage pane).
  summary() { return call('/api/billing/summary'); },
  // MOCK checkout: assign a plan → returns the refreshed session payload.
  selectPlan(plan) { return call('/api/billing/select', { method: 'POST', body: { plan } }); },
  // Owner-only: set a member's seat type ('chat' | 'power') in the active workspace.
  setSeatType(user_id, seat_type) {
    return call('/api/billing/members/seat-type', { method: 'POST', body: { user_id, seat_type } });
  },
};

export default billingApi;
