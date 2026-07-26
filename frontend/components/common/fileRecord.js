'use client';
/* ─────────────────────────────────────────────────────────────────────────────
   fileRecord — normalize ANY surface's attachment record into the ONE shape
   <FileThumb> reads: {id, name, ext, mime, file_kind, has_content, preview}.

   Every section stores attachments differently (an Act task keeps {id,name,ext},
   live chat keeps {id,filename,content_type}, an initiative file keeps
   {id,name,excerpt} and no bytes at all). Rather than teach FileThumb five
   shapes, each call site passes its record through toFileItem().

   `file_kind` is DERIVED when absent — that derivation is load-bearing: a record
   carrying only `ext:'png'` would otherwise resolve to kind 'file' and render the
   glyph even though the image is one request away. Mirrors storage/store.py's
   _KIND_BY_EXT / _file_kind so the client and server agree on the type.
   ──────────────────────────────────────────────────────────────────────────── */

const KIND_BY_EXT = {
  pdf: 'pdf', doc: 'doc', docx: 'doc', txt: 'doc', md: 'doc', rtf: 'doc', odt: 'doc',
  csv: 'sheet', xls: 'sheet', xlsx: 'sheet', tsv: 'sheet', ods: 'sheet',
  ppt: 'slides', pptx: 'slides', key: 'slides', odp: 'slides',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image',
  heic: 'image', bmp: 'image', ico: 'image', tif: 'image', tiff: 'image', avif: 'image',
  mp4: 'video', mov: 'video', webm: 'video', mkv: 'video', avi: 'video', m4v: 'video',
  mp3: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', flac: 'audio',
  zip: 'archive', tar: 'archive', gz: 'archive', rar: 'archive', '7z': 'archive',
  json: 'code', js: 'code', ts: 'code', tsx: 'code', jsx: 'code', py: 'code', html: 'code',
  css: 'code', xml: 'code', yaml: 'code', yml: 'code', sh: 'code', sql: 'code', go: 'code',
  rb: 'code', java: 'code', c: 'code', h: 'code', cpp: 'code', rs: 'code', php: 'code',
};

// files whose CONTENT IS TEXT — they have no page to rasterize, so they render as a paper
// sheet (client-side off `preview`, else the backend typesets the real bytes).
const TEXT_EXT = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'ndjson', 'xml', 'yaml', 'yml',
  'toml', 'ini', 'cfg', 'conf', 'env', 'log', 'sql', 'js', 'jsx', 'ts', 'tsx', 'py', 'rb',
  'go', 'rs', 'java', 'kt', 'c', 'h', 'cc', 'cpp', 'cs', 'php', 'sh', 'bash', 'zsh', 'css',
  'scss', 'html', 'htm', 'svg', 'vue', 'svelte', 'r', 'pl', 'lua', 'diff', 'patch',
]);
const TEXT_MIME = new Set([
  'application/json', 'application/xml', 'application/x-ndjson', 'application/javascript',
  'application/x-yaml', 'application/yaml', 'application/sql', 'application/x-sh', 'image/svg+xml',
]);

export function extOf(name) {
  const n = String(name || '').trim();
  if (!n.includes('.') || n.endsWith('.')) return '';
  return n.split('.').pop().toLowerCase().slice(0, 12);
}

export function fileKindOf(ext, mime) {
  const e = String(ext || '').toLowerCase();
  if (e && KIND_BY_EXT[e]) return KIND_BY_EXT[e];
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m.startsWith('text/')) return 'doc';
  if (m.includes('pdf')) return 'pdf';
  if (m.includes('sheet') || m.includes('excel') || m.includes('csv')) return 'sheet';
  if (m.includes('presentation') || m.includes('powerpoint')) return 'slides';
  return 'file';
}

export function isTextFamily(ext, mime) {
  const m = String(mime || '').split(';')[0].trim().toLowerCase();
  return TEXT_EXT.has(String(ext || '').toLowerCase()) || m.startsWith('text/') || TEXT_MIME.has(m);
}

/* Office formats the BACKEND renders to a real PDF (LibreOffice → PDF → first page): the grid
   thumbnail rasterizes page 1, the viewer frames the whole converted document. Mirrors
   storage/extract.py OFFICE_EXTS. Lived as three drifting copies (FileThumb, FileViewer,
   assistant-ui) — one table so a type can never be previewable in the grid but not in the viewer. */
export const OFFICE_EXTS = [
  'doc', 'docx', 'rtf', 'odt', 'ppt', 'pptx', 'odp', 'key', 'xls', 'xlsx', 'ods',
];
const OFFICE_SET = new Set(OFFICE_EXTS);

export function isOffice(ext) {
  return OFFICE_SET.has(String(ext || '').toLowerCase());
}

/* An image we can render as ITSELF. svg is excluded everywhere by design (SEC-019 — it can carry
   inline script, and the backend refuses to serve it inline too); it falls to the text sheet. */
export function isImageFamily(ext, mime) {
  const e = String(ext || '').toLowerCase();
  const m = String(mime || '').split(';')[0].trim().toLowerCase();
  if (e === 'svg' || m === 'image/svg+xml') return false;
  return m.startsWith('image/') || KIND_BY_EXT[e] === 'image';
}

/* raw → the FileThumb shape.
   `has_content` defaults TRUE: a surface that doesn't track it (an Act attachment, a page
   block) still has real bytes behind its id, and a 404 degrades to the glyph via onError —
   defaulting false would silently kill every thumbnail that DOES exist. */
export function toFileItem(raw, over = {}) {
  const r = raw || {};
  const name = over.name || r.name || r.filename || r.label || r.title || '';
  const ext = String(over.ext || r.ext || extOf(name) || '').toLowerCase();
  const mime = over.mime || r.mime || r.content_type || r.mimeType || '';
  return {
    id: over.id != null ? over.id : (r.id || r.file_id || r.attachment_id || ''),
    name,
    ext,
    mime,
    // a stored kind of literally 'file' is the generic default, not knowledge — re-derive it
    file_kind: over.file_kind || (r.file_kind && r.file_kind !== 'file' ? r.file_kind : fileKindOf(ext, mime)),
    has_content: over.has_content != null ? over.has_content
      : (r.has_content != null ? r.has_content : true),
    preview: over.preview != null ? over.preview : (r.preview || r.excerpt || ''),
  };
}
