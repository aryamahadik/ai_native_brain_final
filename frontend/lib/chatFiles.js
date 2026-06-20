// Attachment text-extraction client. Uploads a file to /api/chat/extract, where the server runs
// Kreuzberg (v4) and returns the extracted plain text the chat model can read. Local + free — no
// paid cloud parser. Never throws: returns { ok:false, error } on any failure.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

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

export async function extractFile(file, signal, threadId = null) {
  const fd = new FormData();
  fd.append('file', file, file.name);
  if (threadId) fd.append('thread_id', threadId);   // so a file attached IN an investigation thread updates its initiative
  try {
    const r = await fetch(`${API_BASE}/api/chat/extract`, { method: 'POST', credentials: 'include', body: fd, signal });
    if (!r.ok) return { ok: false, name: file.name, error: `HTTP ${r.status}` };
    // { ok, name, text, chars, tokens, truncated, mime, engine, initiative_update? } | { ok:false, name, error }
    return await r.json();
  } catch (e) {
    return { ok: false, name: file.name, error: e?.message || 'upload failed' };
  }
}
