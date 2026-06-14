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
export const saveBulkSelection = (slug, body) =>
  postJSON(`/api/integrations/${slug}/selection`, body);
export const syncIntegration = (slug, body) =>
  postJSON(`/api/integrations/${slug}/sync`, body);
export const getSyncStatus = (slug) => getJSON(`/api/integrations/${slug}/sync/status`);

// connection lifecycle
export const connectIntegration = (slug, credentials, baseUrl) =>
  postJSON(`/api/integrations/${slug}/connect`, { credentials, base_url: baseUrl || null });
export const testConnection = (slug) => postJSON(`/api/integrations/${slug}/test`, {});
export const disconnectIntegration = (slug) => postJSON(`/api/integrations/${slug}/disconnect`, {});
export const purgeIntegrationData = (slug) => postJSON(`/api/integrations/${slug}/purge`, {});
