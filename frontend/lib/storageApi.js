// Storage API — the per-workspace file registry (Setup → Storage). Workspace-scoped server-side via
// the auth cookie (the global apiFetch patch adds credentials). Metadata only — never uploads bytes.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function j(url, opts) {
  try {
    const r = await fetch(url, opts);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

// One page of files. {rows,total,page,page_size,total_pages,has_more}.
export async function listStorage({
  folderId = '', source = '', fileKind = '', starred = false, q = '',
  sort = 'recent', page = 1, pageSize = 60,
} = {}) {
  const p = new URLSearchParams();
  if (folderId) p.set('folder_id', folderId);
  if (source) p.set('source', source);
  if (fileKind) p.set('file_kind', fileKind);
  if (starred) p.set('starred', '1');
  if (q) p.set('q', q);
  p.set('sort', sort);
  p.set('page', String(page));
  p.set('page_size', String(pageSize));
  return (await j(`${API_BASE}/api/storage?${p.toString()}`)) ||
    { rows: [], total: 0, page: 1, total_pages: 1, has_more: false };
}

export async function listFolders() {
  const r = await j(`${API_BASE}/api/storage/folders`);
  return (r && r.folders) || [];
}

// Quota meter + breakdown. {used_bytes,used_gb,included_gb,limit_bytes,over_bytes,pct,overage_per_gb,overage_cost,plan,unlimited,stats}.
export async function getStorageUsage() {
  return (await j(`${API_BASE}/api/storage/usage`)) || null;
}

export async function getStorageItem(id) {
  const r = await j(`${API_BASE}/api/storage/item/${encodeURIComponent(id)}`);
  return (r && r.ok) ? r.item : null;
}

// Register a direct upload — METADATA ONLY (name/size/mime); bytes are never sent.
export async function registerUpload({ name, sizeBytes = 0, mime = '', preview = '', folderId = '' }) {
  return j(`${API_BASE}/api/storage/upload`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, size_bytes: sizeBytes, mime, preview, folder_id: folderId }),
  });
}

export async function createFolder(name, parentId = '') {
  return j(`${API_BASE}/api/storage/folders`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, parent_id: parentId }),
  });
}

export async function renameFolder(folderId, name) {
  return j(`${API_BASE}/api/storage/folders/${encodeURIComponent(folderId)}/rename`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export async function deleteFolder(folderId) {
  return j(`${API_BASE}/api/storage/folders/${encodeURIComponent(folderId)}`, { method: 'DELETE' });
}

export async function updateItem(id, patch) {
  return j(`${API_BASE}/api/storage/item/${encodeURIComponent(id)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export async function deleteItem(id) {
  return j(`${API_BASE}/api/storage/item/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
