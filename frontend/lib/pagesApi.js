// Pages API client — user-authored Notion-like pages (block tree stored in ArcadeDB, per-workspace).
// A page = { id, title, icon, parent_id, order, rev, created_at, updated_at }; get_page adds blocks[].

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body = null } = {}) {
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
    const detail = (data && (data.detail || data.error)) || `Request failed (${res.status})`;
    throw new Error(detail);
  }
  return data;
}

export async function listPages() {
  const d = await call('/api/pages');
  return (d && d.pages) || [];
}

export async function createPage({ title = '', icon = '', parent_id = null, visibility = 'private' } = {}) {
  const d = await call('/api/pages', { method: 'POST', body: { title, icon, parent_id, visibility } });
  if (!d?.ok || !d.page) throw new Error(d?.error || 'Could not create the page');
  return d.page;
}

// Upload a document → server converts (MarkItDown) → appends as Notion blocks. Returns { ok, blocks, rev }.
export async function uploadPageDoc(pid, file) {
  const fd = new FormData();
  fd.append('file', file);
  let res;
  try {
    res = await fetch(`${API_BASE}/api/pages/${encodeURIComponent(pid)}/upload`, { method: 'POST', credentials: 'include', body: fd });
  } catch {
    throw new Error('Could not reach the server.');
  }
  let data = null; try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok || !data?.ok) throw new Error((data && (data.error || data.detail)) || 'Could not import the document');
  return data;
}

export async function getPage(pid) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}`);
  if (!d?.ok || !d.page) throw new Error(d?.error || 'Could not load the page');
  return d.page;
}

export async function updatePageMeta(pid, patch) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}`, { method: 'POST', body: patch });
  if (!d?.ok || !d.page) throw new Error(d?.error || 'Could not update the page');
  return d.page;
}

// Save the whole block array. Returns { ok, rev, blocks } | { conflict, rev, blocks }.
export async function saveBlocks(pid, blocks, rev) {
  return call(`/api/pages/${encodeURIComponent(pid)}/blocks`, { method: 'POST', body: { blocks, rev } });
}

export async function deletePage(pid) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}`, { method: 'DELETE' });
  if (!d?.ok) throw new Error(d?.error || 'Could not delete the page');
  return true;
}

export default { listPages, createPage, getPage, updatePageMeta, saveBlocks, deletePage };
