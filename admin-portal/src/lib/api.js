// Thin API client for the Vernais admin backend. Local Vite development proxies /api to FastAPI, so
// the portal is one simple same-origin app at localhost:5173. Set VITE_ADMIN_API only when a
// deployed portal must intentionally call a separate HTTPS API origin.

export const API_BASE = (import.meta.env.VITE_ADMIN_API || '').replace(/\/$/, '')

async function req(method, path, body) {
  const opts = {
    method,
    credentials: 'include',
    headers: {},
  }
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json'
    opts.body = JSON.stringify(body)
  }
  let res
  try {
    res = await fetch(API_BASE + path, opts)
  } catch (e) {
    throw new ApiError(0, 'Network error — is the backend running on ' + API_BASE + '?')
  }
  let data = null
  const text = await res.text()
  if (text) {
    try { data = JSON.parse(text) } catch { data = { detail: text } }
  }
  if (!res.ok) {
    throw new ApiError(res.status, (data && (data.detail || data.message)) || `Request failed (${res.status})`, data)
  }
  return data
}

// Fetch a CSV export as a blob (respects the session cookie) and trigger a download.
async function downloadCsv(path, filename) {
  let res
  try {
    res = await fetch(API_BASE + path, { credentials: 'include' })
  } catch (e) {
    throw new ApiError(0, 'Network error — is the backend running?')
  }
  if (!res.ok) {
    let detail = `Export failed (${res.status})`
    try { const j = await res.json(); detail = j.detail || detail } catch {}
    throw new ApiError(res.status, detail)
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return { ok: true }
}

export class ApiError extends Error {
  constructor(status, message, data) {
    super(message)
    this.status = status
    this.data = data
  }
}

const qs = (params) => {
  const u = new URLSearchParams()
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') u.set(k, v)
  })
  const s = u.toString()
  return s ? `?${s}` : ''
}

export const api = {
  // ── auth (reuses the main app's auth) ──
  login: (email, password) => req('POST', '/api/auth/login', { email, password }),
  logout: () => req('POST', '/api/auth/logout'),
  me: () => req('GET', '/api/admin/me'),

  // ── overview ──
  overview: () => req('GET', '/api/admin/overview'),
  operations: () => req('GET', '/api/admin/operations'),
  usage: (params) => req('GET', '/api/admin/usage' + qs(params)),
  integrations: () => req('GET', '/api/admin/integrations'),

  // ── users ──
  users: (params) => req('GET', '/api/admin/users' + qs(params)),
  user: (id) => req('GET', `/api/admin/users/${id}`),
  updateProfile: (id, body) => req('POST', `/api/admin/users/${id}/profile`, body),
  setStatus: (id, body) => req('POST', `/api/admin/users/${id}/status`, body),
  deleteUser: (id, body) => req('DELETE', `/api/admin/users/${id}`, body),
  revokeSessions: (id) => req('POST', `/api/admin/users/${id}/revoke-sessions`),
  resetLink: (id) => req('POST', `/api/admin/users/${id}/reset-link`),
  setPlan: (id, body) => req('POST', `/api/admin/users/${id}/plan`, body),
  setDiscount: (id, body) => req('POST', `/api/admin/users/${id}/discount`, body),
  clearDiscount: (id) => req('DELETE', `/api/admin/users/${id}/discount`),
  setLimits: (id, body) => req('POST', `/api/admin/users/${id}/limits`, body),
  setFeatures: (id, body) => req('POST', `/api/admin/users/${id}/features`, body),
  grantCredits: (id, body) => req('POST', `/api/admin/users/${id}/credits`, body),
  addNote: (id, body) => req('POST', `/api/admin/users/${id}/notes`, body),
  deleteNote: (id, noteId) => req('DELETE', `/api/admin/users/${id}/notes/${noteId}`),
  setTags: (id, tags) => req('POST', `/api/admin/users/${id}/tags`, { tags }),
  setAdmin: (id, body) => req('POST', `/api/admin/users/${id}/admin`, body),
  impersonate: (id) => req('POST', `/api/admin/users/${id}/impersonate`),

  // ── plans ──
  plans: () => req('GET', '/api/admin/plans'),
  setPlanOverride: (key, patch) => req('POST', `/api/admin/plans/${key}`, { patch }),
  resetPlanOverride: (key) => req('DELETE', `/api/admin/plans/${key}`),

  // ── bulk + export ──
  bulkUsers: (body) => req('POST', '/api/admin/users/bulk', body),
  exportUsers: (params) => downloadCsv('/api/admin/export/users' + qs(params), 'vernais-users.csv'),

  // ── companies / organizations ──
  companies: (params) => req('GET', '/api/admin/companies' + qs(params)),
  company: (id) => req('GET', `/api/admin/companies/${id}`),

  // ── workspaces ──
  workspaces: (params) => req('GET', '/api/admin/workspaces' + qs(params)),
  workspace: (id) => req('GET', `/api/admin/workspaces/${id}`),

  // ── admins / roles ──
  admins: () => req('GET', '/api/admin/admins'),

  // ── audit ──
  audit: (params) => req('GET', '/api/admin/audit' + qs(params)),

  // ── broadcast email ──
  emails: (p) => req('GET', '/api/admin/emails' + qs(p)),
  emailAudienceOptions: () => req('GET', '/api/admin/emails/audience-options'),
  // POST because the filter payload is a nested object — it reads, it does not mutate.
  emailAudience: (audience) => req('POST', '/api/admin/emails/audience', { audience }),
  emailRecipients: (body) => req('POST', '/api/admin/emails/recipients', body),
  emailTemplates: () => req('GET', '/api/admin/email-templates'),
  previewEmailTemplate: (html) => req('POST', '/api/admin/email-templates/preview', { html }),
  saveEmailTemplate: (body) => req('POST', '/api/admin/email-templates', body),
  deleteEmailTemplate: (id) => req('DELETE', `/api/admin/email-templates/${id}`),
  emailCampaign: (id) => req('GET', `/api/admin/emails/${id}`),
  sendEmailCampaign: (body) => req('POST', '/api/admin/emails', body),
  stopEmailCampaign: (id) => req('POST', `/api/admin/emails/${id}/stop`),
  resumeEmailCampaign: (id) => req('POST', `/api/admin/emails/${id}/resume`),

  // ── announcements ──
  announcements: () => req('GET', '/api/admin/announcements'),
  createAnnouncement: (body) => req('POST', '/api/admin/announcements', body),
  toggleAnnouncement: (id) => req('POST', `/api/admin/announcements/${id}/toggle`),
  deleteAnnouncement: (id) => req('DELETE', `/api/admin/announcements/${id}`),

  // ── access codes (gate the sign-in page) ──
  accessCodes: () => req('GET', '/api/admin/access-codes'),
  createAccessCode: (body) => req('POST', '/api/admin/access-codes', body),
  revokeAccessCode: (id, reason) => req('DELETE', `/api/admin/access-codes/${id}`, { reason }),

  // ── settings ──
  settings: () => req('GET', '/api/admin/settings'),
  setSetting: (key, value) => req('POST', '/api/admin/settings', { key, value }),
}
