// Integration field-selection + sync API client.
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function getJSON(url) {
  const r = await fetch(`${API_BASE}${url}`);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
async function postJSON(url, body) {
  const r = await fetch(`${API_BASE}${url}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

export const getCatalog = () => getJSON('/api/integrations/catalog');
export const getIntegrationDetail = (slug) => getJSON(`/api/integrations/${slug}`);
export const getStreamFields = (slug, stream, sample) =>
  getJSON(`/api/integrations/${slug}/streams/${stream}/fields${sample ? `?sample=${sample}` : ''}`);
export const saveStreamSelection = (slug, stream, body) =>
  postJSON(`/api/integrations/${slug}/streams/${stream}/selection`, body);
export const syncIntegration = (slug, body) =>
  postJSON(`/api/integrations/${slug}/sync`, body);
export const getSyncStatus = (slug) => getJSON(`/api/integrations/${slug}/sync/status`);

// connection lifecycle
export const connectIntegration = (slug, credentials, baseUrl) =>
  postJSON(`/api/integrations/${slug}/connect`, { credentials, base_url: baseUrl || null });
export const testConnection = (slug) => postJSON(`/api/integrations/${slug}/test`, {});
export const disconnectIntegration = (slug) => postJSON(`/api/integrations/${slug}/disconnect`, {});
export const purgeIntegrationData = (slug) => postJSON(`/api/integrations/${slug}/purge`, {});
// per-account privacy toggle: true = restrict this integration to my account only
export const setIntegrationVisibility = (slug, isPrivate) =>
  postJSON(`/api/integrations/${slug}/visibility`, { private: isPrivate });

// ── ETL detail tabs: Events · Settings · Permissions · Webhooks ──
export const getIntegrationEvents = (slug, { stream = '', search = '', page = 1, pageSize = 40 } = {}) =>
  getJSON(`/api/integrations/${slug}/events?stream=${encodeURIComponent(stream)}`
    + `&search=${encodeURIComponent(search)}&page=${page}&page_size=${pageSize}`);
export const saveIntegrationSettings = (slug, body) => postJSON(`/api/integrations/${slug}/settings`, body);
export const getIntegrationPermissions = (slug) => getJSON(`/api/integrations/${slug}/permissions`);
export const getIntegrationWebhook = (slug) => getJSON(`/api/integrations/${slug}/webhook`);
export const configIntegrationWebhook = (slug, body) => postJSON(`/api/integrations/${slug}/webhook`, body);
export const testIntegrationWebhook = (slug) => postJSON(`/api/integrations/${slug}/webhook/test`, {});

// ── demo TEMPLATE dataset (import a pre-built KG into this workspace — no AI Brain re-run) ──
// postJSON throws only the status; this variant surfaces the server's `detail` (e.g. the 409
// "workspace already has data" message) so the UI can show it.
async function postJSONDetail(url, body) {
  const r = await fetch(`${API_BASE}${url}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  let data = null;
  try { data = await r.json(); } catch { /* non-JSON body */ }
  if (!r.ok) { const e = new Error((data && data.detail) || `${r.status} ${url}`); e.status = r.status; throw e; }
  return data;
}
export const getTemplateCatalog = () => getJSON('/api/integrations/template/catalog');
export const loadTemplate = (name, force = false) => postJSONDetail('/api/integrations/template/load', { name, force });
export const getTemplateStatus = () => getJSON('/api/integrations/template/status');
