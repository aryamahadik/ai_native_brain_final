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

/** Preview URLs for an uploaded attachment (see the storage routes noted at the top). */
export function artifactUrls(id) {
  const b = `${fileBase()}/api/storage/item/${encodeURIComponent(id)}`;
  return { raw: `${b}/download?inline=1`, download: `${b}/download`, office: `${b}/preview`,
           officeStatus: `${b}/preview/status`, thumb: `${b}/thumbnail` };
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
