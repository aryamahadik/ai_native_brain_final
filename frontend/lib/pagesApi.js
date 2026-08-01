// Pages API client — user-authored Notion-like pages (block tree stored in ArcadeDB, per-workspace).
// A page = { id, title, icon, parent_id, order, rev, created_at, updated_at }; get_page adds blocks[].

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

// Absolutize an asset path the API returns RELATIVE (today: a page's cover image,
// `/api/pages/{pid}/cover-image/{iid}`).
//
// This is load-bearing in dev: the app runs on :3000 and the API on :8000, and Next has no
// rewrite proxying /api/* — so a bare `/api/...` in an <img src> or a background-image resolves
// against the Next origin, which serves nothing for it. Every uploaded page cover was therefore
// dead. In PRODUCTION the app and API share one origin (Caddy proxies /api/*), so prefer the
// page's OWN origin there: that way a mis-baked NEXT_PUBLIC_API_BASE (e.g. the localhost default
// when the bundle was built without the env) can never break an image.
// Mirrors `storageApi.fileBase()` / `livechatApi.fileUrl()`, which already solve this exact split.
export function pageAssetUrl(url) {
  const u = String(url || '');
  if (!u || !u.startsWith('/')) return u;           // '' , a data:/blob: URI, or an absolute URL
  if (typeof window !== 'undefined') {
    const o = window.location.origin;
    if (o && !/localhost|127\.0\.0\.1/.test(o)) return `${o}${u}`;
  }
  return `${API_BASE}${u}`;
}

async function call(path, { method = 'GET', body = null, keepalive = false } = {}) {
  let res;
  const payload = body ? JSON.stringify(body) : undefined;
  // `keepalive` lets a request outlive the page (the sheet's last-second autosave on tab close).
  // The spec caps a keepalive body at 64 KB and REJECTS a larger one, so a big workbook falls back
  // to a normal request — which still completes on a visibilitychange, just not on a hard close.
  const ka = keepalive && payload !== undefined && payload.length <= 60000;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      keepalive: ka || undefined,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: payload,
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

export async function createPage({ title = '', icon = '', parent_id = null, visibility = 'private', is_folder = false } = {}) {
  const d = await call('/api/pages', { method: 'POST', body: { title, icon, parent_id, visibility, is_folder } });
  if (!d?.ok || !d.page) throw new Error(d?.error || 'Could not create the page');
  return d.page;
}

// Find (or create) the pinned per-workspace Transcript folder.
export async function getTranscriptFolder() {
  const d = await call('/api/pages/transcript-folder');
  if (!d?.ok || !d.folder) throw new Error(d?.error || 'Could not load the Transcript folder');
  return d.folder;
}

// Find (or create) the pinned per-workspace Initiatives folder (holds initiative dashboard pages).
export async function getInitiativesFolder() {
  const d = await call('/api/pages/initiatives-folder');
  if (!d?.ok || !d.folder) throw new Error(d?.error || 'Could not load the Initiatives folder');
  return d.folder;
}

// Move a page/folder under a new parent (null = root). Returns the fresh page meta.
export async function movePage(pid, parent_id) {
  return updatePageMeta(pid, { parent_id: parent_id || null });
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

// ── version history ──
export async function listPageHistory(pid) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}/history`);
  return (d && d.revisions) || [];
}
export async function getPageRevision(pid, rev) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}/history/${encodeURIComponent(rev)}`);
  if (!d?.ok || !d.revision) throw new Error(d?.error || 'Could not load this version');
  return d.revision;
}
export async function restorePageRevision(pid, rev) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}/restore/${encodeURIComponent(rev)}`, { method: 'POST' });
  if (!d?.ok) throw new Error(d?.error || 'Could not restore this version');
  return d;   // { ok, rev, blocks, restored_from, restored_rev }
}

// AI Autofill a database column from each row's other cells. Returns string[] (one per row).
export async function dbAutofill({ rows, target, instruction = '' }) {
  const d = await call('/api/pages/db/autofill', { method: 'POST', body: { rows, target, instruction } });
  if (!d?.ok) throw new Error(d?.error || 'AI autofill failed');
  return d.values || [];
}

// AI-generate OR EDIT a table/database from a natural-language instruction. `props` = the CURRENT columns
// [{name,type,options?}]. `mode` = 'generate' (empty table → the model may propose columns) | 'edit'
// (populated table → append rows / add columns) | 'auto'. `sample_rows` = [{ "<Col Name>": "text" }] gives
// the model edit context. Returns { rows:[{ "<Column Name>": nativeValue }], columns:[{name,type,options:[{name}]}] }
// where `columns` are NEW columns to create (the frontend merges them by name before writing rows).
export async function dbGenerate({ instruction = '', props = [], count = 5, mode = 'auto', sample_rows = [], row_count = 0 }) {
  const d = await call('/api/pages/db/generate', {
    method: 'POST',
    body: { columns: props, instruction, count, mode, sample_rows, row_count },
  });
  if (!d?.ok) throw new Error(d?.error || 'AI table generation is unavailable');
  return { rows: Array.isArray(d.rows) ? d.rows : [], columns: Array.isArray(d.columns) ? d.columns : [] };
}

// Inline AI writing assistant — rewrite/summarize/continue/fix/translate/generate a block. `block_type`
// tunes the prompt per block (a heading, code block, list item, callout … get different treatment).
export async function pageAi({ action = 'improve', text = '', instruction = '', context = '', block_type = '' }) {
  const d = await call('/api/pages/ai', { method: 'POST', body: { action, text, instruction, context, block_type } });
  if (!d?.ok) throw new Error(d?.error || 'AI is unavailable');
  return d.text || '';
}

// Upload a page COVER image (multipart). Returns a servable inline URL (also sets the page cover meta).
export async function uploadPageCover(pid, file) {
  const fd = new FormData();
  fd.append('file', file);
  let res;
  try {
    res = await fetch(`${API_BASE}/api/pages/${encodeURIComponent(pid)}/cover`, { method: 'POST', credentials: 'include', body: fd });
  } catch {
    throw new Error('Could not reach the server.');
  }
  let data = null; try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok || !data?.ok || !data.url) throw new Error((data && (data.error || data.detail)) || 'Could not upload the cover image');
  return data.url;
}

// ── comments ──
export async function listComments(pid) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}/comments`);
  return (d && d.comments) || [];
}
export async function addComment(pid, text, block_id = '', quote = '') {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}/comments`, { method: 'POST', body: { text, block_id, quote } });
  if (!d?.ok) throw new Error(d?.error || 'Could not add comment');
  return d.comment;
}
export async function updateComment(cid, patch) {
  const d = await call(`/api/pages/comments/${encodeURIComponent(cid)}`, { method: 'POST', body: patch });
  if (!d?.ok) throw new Error(d?.error || 'Could not update comment');
  return d.comment;
}
export async function deleteComment(cid) {
  const d = await call(`/api/pages/comments/${encodeURIComponent(cid)}`, { method: 'DELETE' });
  return !!d?.ok;
}
export async function listBacklinks(pid) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}/backlinks`);
  return (d && d.backlinks) || [];
}

export async function deletePage(pid) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}`, { method: 'DELETE' });
  if (!d?.ok) throw new Error(d?.error || 'Could not delete the page');
  return true;
}

// Copy a page (or a folder + everything inside it) — the backend for ⌘C / ⌘V in the rail.
// `parentId` '' / null = the tree root. Returns the new page.
export async function duplicatePage(pid, parentId = '') {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}/duplicate`, { method: 'POST', body: { parent_id: parentId || '' } });
  if (!d?.ok) throw new Error(d?.error || 'Could not copy the page');
  return d.page;
}

// Tag this page to one or more initiatives — the WHOLE page is sent to each as a signal (correlated +
// classified + attached, the same flow as a live-chat tag). `iids` = initiative id strings. Returns {ok,tagged}.
export async function tagPageToInitiatives(pid, iids) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}/tag-initiatives`, { method: 'POST', body: { iids } });
  if (!d?.ok) throw new Error(d?.error || 'Could not tag the page to initiatives');
  return d;
}

/* Link metadata for the BOOKMARK block: {ok, embed:{url,title,description,site,image}|null}.
   The server fetch is SSRF-guarded + rate-limited; it degrades to embed:null rather than erroring,
   so the caller should always be able to fall back to a plain `{url, title:url}` card. */
export async function unfurlUrl(url) {
  try {
    const d = await call(`/api/pages/unfurl?url=${encodeURIComponent(url || '')}`);
    return (d && d.embed) || null;
  } catch { return null; }
}

/* ── SPREADSHEET blocks (Univer workbooks) ────────────────────────────────────────────────────────
   The workbook is NOT part of the block array — the block carries only `sheet_id` and these calls
   move the bytes (pages/sheets.py explains why: page revisions, the Yjs relay and the page-open
   payload would otherwise each carry a multi-MB blob). Every call is gated server-side on the
   PARENT page's permissions, so there is no client-side permission logic to keep in sync. */

// Mint a workbook for `pid`. Returns {id, page_id, title, workbook, rev}. The caller writes `id`
// onto the block as `sheet_id` — that reference is what makes the sheet reachable at all.
export async function createSheet(pid, { title = '', workbook = null } = {}) {
  const d = await call(`/api/pages/${encodeURIComponent(pid)}/sheets`, { method: 'POST', body: { title, workbook } });
  if (!d?.ok) throw new Error(d?.error === 'too_many_sheets' ? 'This page already has the maximum number of sheets.' : (d?.error || 'Could not create the sheet'));
  return d.sheet;
}

// Load one workbook: {id, page_id, title, workbook, rev, can_edit}. `null` when it no longer exists
// (a dangling block reference — the block renders its "unavailable" state rather than an error).
export async function getSheet(sid) {
  const d = await call(`/api/pages/sheets/${encodeURIComponent(sid)}`);
  if (!d?.ok) {
    if (d?.error === 'not_found') return null;
    throw new Error(d?.error || 'Could not load the sheet');
  }
  return d.sheet;
}

/* Give THIS page its own copy of an HTML artifact, and return the new id ('' if it could not be
   copied — the caller then leaves the block artifact-less rather than pointing it at someone
   else's document). Exactly the `createSheet` contract, and for the same reason: an html_artifact
   block carries a REFERENCE to a page-scoped, cascade-deleted row, so a copy/paste between pages
   that shared it would render an empty frame the moment the source page was deleted. */
export async function cloneHtmlArtifact(aid, pid) {
  try {
    const d = await call(`/api/pages/html-artifact/${encodeURIComponent(aid)}/clone`, { method: 'POST', body: { page_id: pid } });
    return (d && d.ok && d.id) ? d.id : '';
  } catch { return ''; }
}

// Autosave one workbook. `rev` is the optimistic-concurrency token (same contract as saveBlocks):
// a stale token comes back as {conflict:true, rev, workbook} instead of clobbering a newer edit.
export async function saveSheet(sid, workbook, { rev = null, title = null, keepalive = false } = {}) {
  return call(`/api/pages/sheets/${encodeURIComponent(sid)}`, { method: 'POST', body: { workbook, rev, title }, keepalive });
}

export async function renameSheet(sid, title) {
  const d = await call(`/api/pages/sheets/${encodeURIComponent(sid)}/rename`, { method: 'POST', body: { title } });
  if (!d?.ok) throw new Error(d?.error || 'Could not rename the sheet');
  return d;
}

export default { listPages, createPage, getPage, updatePageMeta, saveBlocks, deletePage, tagPageToInitiatives, unfurlUrl, createSheet, getSheet, saveSheet, renameSheet };
