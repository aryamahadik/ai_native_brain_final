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

// Status-preserving variant for MUTATIONS. `j` collapses every non-2xx into null, which makes a
// 403 (no storage.view_all — the folder endpoints require it) indistinguishable from a write that
// simply didn't take, so the UI silently reverted with no message. Merges the body so callers keep
// reading r.id / r.error, and adds r.status so the caller can say WHY it failed.
async function jx(url, opts) {
  try {
    const r = await fetch(url, opts);
    let body = null;
    try { body = await r.json(); } catch { body = null; }
    return { ...(body || {}), ok: r.ok && (body ? body.ok !== false : true), status: r.status };
  } catch { return { ok: false, status: 0 }; }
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

// Status-preserving detail read. `getStorageItem` collapses a 401/403/404 into null, which is why a
// deep-link to a file the caller can't see (or that was deleted) opened nothing at all, silently.
// {item, ok, status} — the caller can say WHY instead of showing a stale row.
export async function getStorageItemResult(id) {
  const r = await jx(`${API_BASE}/api/storage/item/${encodeURIComponent(id)}`);
  return { ok: !!(r && r.ok && r.item), status: r ? r.status : 0, item: (r && r.item) || null };
}

// Is the server-side office→PDF conversion available for this item? Resolves true/false, never throws.
// Deliberately a GET on a tiny JSON route: FastAPI's APIRoute does NOT serve HEAD for a @app.get
// route (it registers only the declared methods), so the old `fetch(preview, {method:'HEAD'})` probe
// got a 405 and reported EVERY office document as un-previewable.
export async function officePreviewReady(id) {
  const r = await j(`${API_BASE}/api/storage/item/${encodeURIComponent(id)}/preview/status`);
  return !!(r && r.ready);
}

// Upload a real file (multipart) — the bytes are stored (capped) so it can be viewed + downloaded.
export async function uploadFile(file, folderId = '') {
  try {
    const fd = new FormData();
    fd.append('file', file);
    if (folderId) fd.append('folder_id', folderId);
    const r = await fetch(`${API_BASE}/api/storage/upload`, { method: 'POST', body: fd });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

// Upload a real file and REPORT PROGRESS while it goes.
//
// fetch() cannot report upload progress (no request-body stream events in browsers), so a UI that
// needs a live bar has to use XHR — that is the whole reason this exists alongside uploadFile().
// `onProgress(pct)` fires with 0-100 for the bytes actually put on the wire; once the body is sent,
// the server still has to store it, and that phase is genuinely unmeasurable from here — callers
// should show an indeterminate "saving" state at 100 rather than pretend it is finished.
// withCredentials is REQUIRED: the app and API are different origins in dev, and unlike fetch (which
// the global apiFetch patch fixes up) XHR sends no cookie by default -> every upload would 401.
export function uploadWithProgress(file, onProgress, folderId = '') {
  return new Promise((resolve, reject) => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (folderId) fd.append('folder_id', folderId);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/api/storage/upload`);
      xhr.withCredentials = true;
      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
        };
      }
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) { reject(new Error(`Upload failed (${xhr.status})`)); return; }
        try { resolve(JSON.parse(xhr.responseText)); }
        catch { reject(new Error('Bad upload response')); }
      };
      xhr.onerror = () => reject(new Error('Network error'));
      xhr.onabort = () => reject(new Error('Upload canceled'));
      xhr.send(fd);
    } catch (e) { reject(e); }
  });
}

// URL to view (inline=1) or download (inline=0) a file's bytes.
// In PRODUCTION the app + API share the domain (Caddy proxies /api/* on the page's own origin), so use a
// SAME-ORIGIN URL for file bytes — this way a mis-baked NEXT_PUBLIC_API_BASE (e.g. the localhost default
// when the bundle was built without the env) can NEVER break downloads/previews ("site can't be reached").
// Only in local dev (page on localhost) do we fall back to the cross-port API_BASE.
function fileBase() {
  if (typeof window !== 'undefined') {
    const o = window.location.origin;
    if (o && !/localhost|127\.0\.0\.1/.test(o)) return o;
  }
  return API_BASE;
}
export function storageDownloadUrl(id, inline = false) {
  return `${fileBase()}/api/storage/item/${encodeURIComponent(id)}/download${inline ? '?inline=1' : ''}`;
}

// A small server-rendered raster of the file's REAL content (image → sRGB downscale,
// pdf/office → first page). 404s for types without a renderable thumbnail — callers degrade.
export function storageThumbUrl(id) {
  return `${fileBase()}/api/storage/item/${encodeURIComponent(id)}/thumbnail`;
}

// An OFFICE document (docx/xlsx/pptx/doc/rtf/odt…) rendered to PDF server-side (LibreOffice,
// disk-cached). The FileViewer shows it in the same iframe the native-PDF path uses. 404 when
// the type isn't an office doc or the conversion isn't available — callers degrade to text.
export function storageOfficePdfUrl(id) {
  return `${fileBase()}/api/storage/item/${encodeURIComponent(id)}/preview`;
}

// Robust download: fetch-with-cookie → blob → save (NOT a raw <a href>, which navigates to the URL and
// drops `download` / shows "site can't be reached" on any origin mismatch). Throws on failure.
export async function downloadStorageItem(id, name) {
  const { downloadUrl } = await import('@/lib/tableExport');
  await downloadUrl(storageDownloadUrl(id), name || 'download');
}

// Folder + item mutations go through `jx` — they must be able to report a 403/500 to the user.
export async function createFolder(name, parentId = '') {
  return jx(`${API_BASE}/api/storage/folders`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, parent_id: parentId }),
  });
}

export async function renameFolder(folderId, name) {
  return jx(`${API_BASE}/api/storage/folders/${encodeURIComponent(folderId)}/rename`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export async function deleteFolder(folderId) {
  return jx(`${API_BASE}/api/storage/folders/${encodeURIComponent(folderId)}`, { method: 'DELETE' });
}

export async function updateItem(id, patch) {
  return jx(`${API_BASE}/api/storage/item/${encodeURIComponent(id)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export async function deleteItem(id) {
  return jx(`${API_BASE}/api/storage/item/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// Copy a file (⌘C / ⌘V). `folderId` null = keep the source's folder; '' = the workspace root.
export async function duplicateItem(id, folderId = null) {
  return jx(`${API_BASE}/api/storage/item/${encodeURIComponent(id)}/duplicate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(folderId === null ? {} : { folder_id: folderId }),
  });
}
