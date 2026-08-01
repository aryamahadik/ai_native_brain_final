// The AI chat's file-attachment client + file-type identification helpers.
//
//   uploadChatAttachment / getChatAttachment / deleteChatAttachment
//     talk to POST|GET|DELETE /api/chat/attachment (chat_artifacts.py): the file's bytes go up once,
//     the backend extracts its text (PP-OCRv6 medium for images and scanned PDFs, MarkItDown for
//     Office, Kreuzberg for the rest, raw UTF-8 for source code) and keeps the original in the
//     workspace's Storage registry so the chat can render it back.
//
//     WHY EXTRACT SERVER-SIDE AT ALL: every model in the chat's pinned fallback chain is TEXT-ONLY
//     (probed live — Fireworks deepseek-v4-flash answers HTTP 400 "This model does not support image
//     inputs"; both nemotron:free fallbacks answer 404 "No endpoints found that support image
//     input"). So the only way a model can read an attachment is as TEXT, and turning any file into
//     text is exactly what this endpoint does.
//
//   artifactUrls
//     the preview URLs for an uploaded attachment. They point at the EXISTING storage routes rather
//     than at anything new: /download?inline=1 serves the original bytes (image/pdf/text), /preview
//     serves the LibreOffice-converted PDF for Office files, /thumbnail serves a first-page raster.
//
//   fileKind / shortFileName
//     pure client helpers for the attachment chip's badge + label. No requests.
//
// (This module's upload client was deleted during the assistant-ui chat port when it briefly had no
// importers; the note that used to sit here said the server endpoint was "what the AI-chat
// document-processing work will call when that resumes". This is that.)

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

/* Same host resolution as lib/storageApi.js `fileBase()`: in a real deployment the API is served
   from the page's own origin (Caddy routes /api/* to FastAPI), and only local dev talks to :8000.
   Preview URLs must resolve the same way there or an <img>/<iframe> points at a dead host. */
function fileBase() {
  if (typeof window !== 'undefined') {
    const o = window.location.origin;
    if (o && !/localhost|127\.0\.0\.1/.test(o)) return o;
  }
  return API_BASE;
}

/** Upload ONE attachment and get back its extracted text + the id its preview is served from.
 *  Never throws for a file-level problem — the caller gets `{ok:false, error}` and can show it on the
 *  chip. Only a genuine network failure rejects. */
export async function uploadChatAttachment(file, threadId = '', { signal } = {}) {
  const body = new FormData();
  body.append('file', file, file.name);
  body.append('thread_id', threadId || '');
  // No Content-Type header: the browser must set the multipart boundary itself.
  // credentials:'include' is added by lib/apiFetch's fetch patch for the API origin.
  const r = await fetch(`${API_BASE}/api/chat/attachment`, { method: 'POST', body, signal });
  if (!r.ok) {
    // The endpoint answers 200 + {ok:false} for file-level problems, so a non-2xx here is a real
    // transport/auth failure and is worth naming rather than swallowing.
    return { ok: false, error: `upload failed (${r.status})` };
  }
  return r.json();
}

/** The artifact record again, by id — what the preview panel asks for after a reload, when the
 *  browser no longer holds the File and the message only carries the id. */
export async function getChatAttachment(id) {
  const r = await fetch(`${API_BASE}/api/chat/attachment/${encodeURIComponent(id)}`);
  if (!r.ok) return { ok: false, error: `not found (${r.status})` };
  return r.json();
}

/** Drop an attachment the user removed from the composer. Best-effort — a failure is not worth
 *  surfacing, the composer has already forgotten it. */
export async function deleteChatAttachment(id) {
  try {
    await fetch(`${API_BASE}/api/chat/attachment/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch { /* the row is orphaned in Storage at worst */ }
}

/* ── AI-DRAFTED PAGES ─────────────────────────────────────────────────────────────────────────
   The export runs from the CARD, not by dispatching a turn for the model to act on, so the button
   and its outcome stay in one place. Its durable memory lives on the SERVER (a page records the
   draft it came from) rather than in the tool result — the chat history adapter's `update()` is a
   no-op, so a locally-committed result would vanish on reload and the card would offer to export
   a page that already exists. */

/** The stored HTML document behind an artifact id — what the sandboxed frame renders. */
export async function getHtmlArtifact(aid) {
  if (!aid) return null;
  try {
    const r = await fetch(`${API_BASE}/api/pages/html-artifact/${encodeURIComponent(aid)}`);
    if (!r.ok) return null;
    const d = await r.json();
    return d?.ok && d.artifact ? d.artifact : null;
  } catch {
    return null;
  }
}

/** Create a real page that RENDERS this artifact. Idempotent on `draft_id`, like the block export. */
export async function exportHtmlPage({ artifact_id, title, draft_id }) {
  const r = await fetch(`${API_BASE}/api/pages/export-html`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifact_id, title, draft_id }),
  });
  if (!r.ok) return { ok: false, error: `export failed (${r.status})` };
  return r.json();
}

/** Has this draft already been exported? Returns the page, or null. */
export async function findExportedPage(draftId) {
  if (!draftId) return null;
  try {
    const r = await fetch(`${API_BASE}/api/pages/exported/${encodeURIComponent(draftId)}`);
    if (!r.ok) return null;
    const d = await r.json();
    return d?.ok && d.page?.id ? d.page : null;
  } catch {
    return null;
  }
}

/** Create the real page from an approved draft. Idempotent on `draft_id` server-side, so a
 *  double-click or a retry returns the page that already exists instead of a duplicate. */
export async function exportPageDraft({ draft_id, title, icon, markdown }) {
  const r = await fetch(`${API_BASE}/api/pages/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ draft_id, title, icon, markdown }),
  });
  if (!r.ok) return { ok: false, error: `export failed (${r.status})` };
  return r.json();
}

/** The files the user attached in a given thread — what the investigation gate's "include an
 *  earlier file?" picker lists. Metadata only; never bytes or extracted text. Returns [] on any
 *  failure: this is an enhancement to the gate, never a reason for it not to work. */
export async function listThreadFiles(threadId) {
  if (!threadId) return [];
  try {
    const r = await fetch(
      `${API_BASE}/api/chat/threads/${encodeURIComponent(threadId)}/files`,
    );
    if (!r.ok) return [];
    const d = await r.json();
    return Array.isArray(d?.files) ? d.files : [];
  } catch {
    return [];
  }
}

/** Preview URLs for an uploaded attachment (see the storage routes noted at the top). */
export function artifactUrls(id) {
  const b = `${fileBase()}/api/storage/item/${encodeURIComponent(id)}`;
  return { raw: `${b}/download?inline=1`, download: `${b}/download`, office: `${b}/preview`,
           officeStatus: `${b}/preview/status`, thumb: `${b}/thumbnail` };
}

/* ─────────────────────────────────────────────────────────────────────────────
   HOW THE RAW URL WILL ACTUALLY BE SERVED — a client mirror of
   `storage/api_routes.py::_inline_mode`, and the reason previews break.

   The panel decided WHAT to draw (`kind`, from the extension) while the server independently
   decided WHETHER it would serve those bytes inline (from the mime + name). When the two
   disagree the browser gets a 200 it cannot render:

     • .heic/.heif/.avif/.tif — `_IMAGE_EXT` (chat_artifacts.py) calls them images so the panel
       emitted an <img>, but `_IMG_EXT_MIME` (api_routes.py) DELIBERATELY omits them because no
       target browser decodes them. Result: `Content-Disposition: attachment` → a broken image.
       The bytes are fine; the answer is the server-rendered raster at `/thumbnail`.
     • .svg / .html — attachment-only BY DESIGN (SEC-019 stored-XSS). Never work around it.

   Returns 'self' (renders as its own type) | 'text' (served re-typed as text/plain) | 'none'
   (comes back as a download; do not point an <img>/<iframe> at it).
   Mirrors the server's ORDER exactly — svg/html hard-block, safe mime, image extension, media,
   then text-ish. Keep in sync with api_routes.py:157-191. */
const _INLINE_SAFE_MIME = new Set([
  'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp',
  'image/bmp', 'image/x-icon', 'image/vnd.microsoft.icon', 'application/pdf',
]);
const _INLINE_IMG_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico'];
const _INLINE_TEXT_MIME = new Set([
  'text/plain', 'text/markdown', 'text/x-markdown', 'text/csv', 'text/tab-separated-values',
  'application/json', 'text/json', 'application/x-ndjson',
  'application/x-yaml', 'application/yaml', 'text/yaml', 'text/x-yaml',
  'text/javascript', 'application/javascript', 'text/css',
  'text/x-python', 'application/xml', 'text/xml', 'text/x-log',
]);
const _INLINE_TEXT_EXT = ['.txt', '.md', '.csv', '.tsv', '.json', '.log', '.yaml', '.yml',
  '.xml', '.js', '.py', '.css', '.ini', '.conf', '.sql', '.sh'];

export function inlineRenderMode(name = '', mime = '') {
  const m = String(mime || '').split(';')[0].trim().toLowerCase();
  const n = String(name || '').toLowerCase();
  if (m === 'image/svg+xml' || m.startsWith('text/html')
      || /\.(html|htm|xhtml|svg)$/.test(n)) return 'none';
  if (_INLINE_SAFE_MIME.has(m)) return 'self';
  if (_INLINE_IMG_EXT.some((s) => n.endsWith(s))) return 'self';
  if (m.startsWith('video/') || m.startsWith('audio/')) return 'self';
  if (_INLINE_TEXT_MIME.has(m) || _INLINE_TEXT_EXT.some((s) => n.endsWith(s))) return 'text';
  return 'none';
}

/* Extensions whose PREVIEW is a real table rather than a wall of text. Kept separate from
   FILE_KINDS' badge categories: `.xlsx` is also a 'sheet' badge but is an Office binary that
   goes through the LibreOffice→PDF path, not this one. */
const _DELIMITED = { csv: ',', tsv: '\t' };
export function delimiterFor(ext) {
  return _DELIMITED[String(ext || '').toLowerCase()] || '';
}

/** Extensions previewed as RENDERED markdown rather than as source. */
export function isMarkdownExt(ext) {
  return ['md', 'markdown', 'mdown', 'mkd'].includes(String(ext || '').toLowerCase());
}

// Extension → [badge label, category]. Category drives the badge tint (code/doc/sheet/image/
// archive/text). Anything not listed falls back to its UPPERCASED extension (so EVERY file type is
// still identified) → category 'default'.
const FILE_KINDS = {
  // code / data
  json: ['JSON', 'code'], js: ['JS', 'code'], jsx: ['JSX', 'code'], ts: ['TS', 'code'], tsx: ['TSX', 'code'],
  py: ['PY', 'code'], rb: ['RB', 'code'], go: ['GO', 'code'], rs: ['RS', 'code'], java: ['JAVA', 'code'],
  c: ['C', 'code'], h: ['H', 'code'], cpp: ['CPP', 'code'], cc: ['CPP', 'code'], cs: ['CS', 'code'],
  php: ['PHP', 'code'], swift: ['SWIFT', 'code'], kt: ['KT', 'code'], r: ['R', 'code'], lua: ['LUA', 'code'],
  html: ['HTML', 'code'], htm: ['HTML', 'code'], css: ['CSS', 'code'], scss: ['SCSS', 'code'],
  xml: ['XML', 'code'], yaml: ['YAML', 'code'], yml: ['YAML', 'code'], toml: ['TOML', 'code'],
  ini: ['INI', 'code'], env: ['ENV', 'code'], sh: ['SH', 'code'], bash: ['SH', 'code'], sql: ['SQL', 'code'],
  ipynb: ['IPYNB', 'code'],
  // documents
  pdf: ['PDF', 'doc'], doc: ['DOC', 'doc'], docx: ['DOCX', 'doc'], rtf: ['RTF', 'doc'], odt: ['ODT', 'doc'],
  pages: ['PAGES', 'doc'], epub: ['EPUB', 'doc'], ppt: ['PPT', 'doc'], pptx: ['PPTX', 'doc'], key: ['KEY', 'doc'],
  // text
  txt: ['TXT', 'text'], text: ['TXT', 'text'], md: ['MD', 'text'], markdown: ['MD', 'text'],
  log: ['LOG', 'text'], rst: ['RST', 'text'],
  // spreadsheets
  csv: ['CSV', 'sheet'], tsv: ['TSV', 'sheet'], xls: ['XLS', 'sheet'], xlsx: ['XLSX', 'sheet'], ods: ['ODS', 'sheet'],
  // images
  png: ['PNG', 'image'], jpg: ['JPG', 'image'], jpeg: ['JPG', 'image'], gif: ['GIF', 'image'],
  webp: ['WEBP', 'image'], svg: ['SVG', 'image'], bmp: ['BMP', 'image'], tiff: ['TIFF', 'image'],
  heic: ['HEIC', 'image'], ico: ['ICO', 'image'], avif: ['AVIF', 'image'],
  // archives
  zip: ['ZIP', 'archive'], tar: ['TAR', 'archive'], gz: ['GZ', 'archive'], tgz: ['TGZ', 'archive'],
  rar: ['RAR', 'archive'], '7z': ['7Z', 'archive'],
};

// Shorten a long filename for display while keeping the extension visible (head + ellipsis + ext),
// e.g. "package-lock-very-long-name.json" → "package-lock-ver….json". Full name stays in the tooltip.
export function shortFileName(name, max = 24) {
  name = name || '';
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = (dot > 0 && name.length - dot <= 8) ? name.slice(dot) : '';
  const base = ext ? name.slice(0, name.length - ext.length) : name;
  const keep = Math.max(6, max - ext.length - 1);
  return `${base.slice(0, keep).trimEnd()}…${ext}`;
}

// Identify a file's type from its name (then mime as a fallback). Returns {label, category} —
// label is the short badge text (e.g. "JSON", "PDF"); category picks the badge colour.
export function fileKind(name, mime) {
  const ext = ((name || '').split('.').pop() || '').toLowerCase();
  if (name && name.includes('.') && FILE_KINDS[ext]) {
    return { label: FILE_KINDS[ext][0], category: FILE_KINDS[ext][1] };
  }
  const m = (mime || '').toLowerCase();
  if (m) {
    if (m.includes('pdf')) return { label: 'PDF', category: 'doc' };
    if (m.startsWith('image/')) return { label: (ext || 'img').toUpperCase(), category: 'image' };
    if (m.includes('json')) return { label: 'JSON', category: 'code' };
    if (m.includes('csv')) return { label: 'CSV', category: 'sheet' };
    if (m.includes('spreadsheet') || m.includes('excel')) return { label: (ext || 'xls').toUpperCase(), category: 'sheet' };
    if (m.includes('word') || m.includes('document')) return { label: (ext || 'doc').toUpperCase(), category: 'doc' };
    if (m.includes('zip') || m.includes('compress')) return { label: (ext || 'zip').toUpperCase(), category: 'archive' };
    if (m.startsWith('text/')) return { label: (ext || 'txt').toUpperCase(), category: 'text' };
  }
  return { label: (name && name.includes('.') && ext) ? ext.toUpperCase() : 'FILE', category: 'default' };
}

/** Attach a PAGE from the Pages section to the chat.
 *
 *  The server renders the page's blocks to markdown and stores it as an ORDINARY chat attachment
 *  (same Storage row, same record shape), so the caller gets back exactly what an upload returns and
 *  every consumer downstream — envelope, preview panel, reload, investigation lane — is unchanged.
 *  It is a SNAPSHOT of the page at this revision, not a live pointer: see the endpoint's docstring. */
export async function attachChatPage(pageId, threadId = '', { signal, draftId = '' } = {}) {
  const r = await fetch(`${API_BASE}/api/chat/attach-page`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // `draft_id` records WHICH generated document produced this page, so ticking the same AI draft
    // twice reuses the file instead of creating a second copy of the same document.
    body: JSON.stringify({ page_id: pageId, thread_id: threadId || '', draft_id: draftId || '' }),
    signal,
  });
  if (!r.ok) return { ok: false, error: `could not attach this page (${r.status})` };
  return r.json();
}

/** Attach a web page the AI BUILT (`render_html`) as a readable document.
 *  Separate from `attachChatPage` because the page renderer deliberately refuses to inline an
 *  artifact's markup — see the endpoint's own note. */
export async function attachChatArtifact({ artifact_id, thread_id = '', draft_id = '', title = '' }) {
  const r = await fetch(`${API_BASE}/api/chat/attach-artifact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifact_id, thread_id, draft_id, title }),
  });
  if (!r.ok) return { ok: false, error: `could not attach this document (${r.status})` };
  return r.json();
}

/** Every page the current user may see, for the attach picker. `/api/pages` already filters by the
 *  store's own `_can_see`, so a private page never reaches the list. */
export async function listAttachablePages() {
  try {
    const r = await fetch(`${API_BASE}/api/pages`);
    if (!r.ok) return { ok: false, pages: [] };
    return await r.json();
  } catch {
    return { ok: false, pages: [] };
  }
}
