// Auth API client — talks to /api/auth/* on the backend. Every call sends the session cookie
// (credentials:'include'), which the httpOnly cookie auth depends on. Returns parsed JSON; throws
// an Error carrying the server's friendly `detail` on failure so the UI can show it inline.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      // A session response can contain the active workspace + its authorization snapshot. Never
      // reuse a prior account's /auth/me response after cookie identity changes.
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

export const authApi = {
  // Which social providers are configured on the backend → { google: bool }.
  async providers() {
    try { return await call('/api/auth/providers'); }
    catch { return { google: false }; }
  },
  // The backend endpoint that STARTS the Google flow. This is a full-page navigation (a redirect
  // flow), NOT a fetch — so we just point the browser at it.
  googleLoginUrl() {
    return `${API_BASE}/api/auth/google/login`;
  },
  // Returns the session payload {user, workspaces, active_workspace_id}, or null if not signed in.
  async me() {
    try {
      return await call('/api/auth/me');
    } catch (e) {
      if (e.status === 401) return null;
      throw e;
    }
  },
  signup(email, password, name) {
    return call('/api/auth/signup', { method: 'POST', body: { email, password, name } });
  },
  login(email, password) {
    return call('/api/auth/login', { method: 'POST', body: { email, password } });
  },
  logout() {
    return call('/api/auth/logout', { method: 'POST' });
  },
  forgot(email) {
    return call('/api/auth/forgot', { method: 'POST', body: { email } });
  },
  // Authenticated recovery/setup path. Google-only accounts use this to add a password without
  // being forced through a password confirmation they do not have.
  requestPasswordSetup() {
    return call('/api/auth/password-setup-link', { method: 'POST' });
  },
  reset(token, password) {
    return call('/api/auth/reset', { method: 'POST', body: { token, password } });
  },
  // Email verification via 6-digit OTP → returns the refreshed session payload (email_verified: true).
  verifyEmailCode(code) {
    return call('/api/auth/verify-email-code', { method: 'POST', body: { code } });
  },
  resendEmailCode() {
    return call('/api/auth/resend-verification-code', { method: 'POST' });
  },
  changePassword(current_password, new_password) {
    return call('/api/auth/change-password', { method: 'POST', body: { current_password, new_password } });
  },
  requestEmailChange(new_email, current_password) {
    return call('/api/auth/request-email-change', { method: 'POST', body: { new_email, current_password } });
  },
  confirmEmailChange(token) {
    return call('/api/auth/confirm-email-change', { method: 'POST', body: { token } });
  },
  requestEmailVerification() {
    return call('/api/auth/verify-email/request', { method: 'POST' });
  },
  verifyEmail(token) {
    return call('/api/auth/verify-email', { method: 'POST', body: { token } });
  },
  // Update the display name and/or avatar. Pass a string (name) or an object {name?, avatar?}.
  // Returns the refreshed session payload {user, workspaces, active_workspace_id}.
  updateProfile(fields) {
    const body = typeof fields === 'string' ? { name: fields } : (fields || {});
    return call('/api/auth/profile', { method: 'POST', body });
  },
  // Convenience: set just the cartoon-avatar id (e.g. 'a42'). '' clears it.
  updateAvatar(avatar) {
    return call('/api/auth/profile', { method: 'POST', body: { avatar } });
  },
  // Complete the post-plan profile-setup step (name + avatar + optional title/bio) and mark the
  // account onboarded. Returns the refreshed session payload (user.onboarded === true).
  onboard(fields) {
    return call('/api/auth/onboard', { method: 'POST', body: fields || {} });
  },
  // Active sessions for the 'login & security' panel → { sessions: [{id,label,ip,created_at,current}] }.
  listSessions() {
    return call('/api/auth/sessions');
  },
  revokeSession(sessionId) {
    return call(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  },
  revokeOtherSessions() {
    return call('/api/auth/sessions/revoke-others', { method: 'POST' });
  },
  // Permanently delete the account. Password identities supply their password; Google-only
  // identities use their live Google-authenticated session plus the explicit DELETE confirmation.
  deleteAccount({ password, confirmation }) {
    return call('/api/auth/account', { method: 'DELETE', body: { password: password || undefined, confirmation } });
  },
};

export default authApi;
