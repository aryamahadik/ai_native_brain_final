'use client';

/* Reusable client-side table export — CSV · JSON · true .xlsx. Zero server cost: it serializes an
   in-memory row array the user already sees (so the export exactly matches the active filters/search).
   .xlsx uses SheetJS, DYNAMICALLY imported so the library never enters the main bundle — it loads only
   when the user actually picks Excel. `columns` = [{ key, label }]. */

export function downloadBlob(filename, content, mime) {
  try {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  } catch { /* ignore — a download failure must never throw into the UI */ }
}

// Robustly download a SERVER file: fetch WITH credentials → blob → save. Unlike a raw <a href download>
// (a top-level navigation that breaks to "site can't be reached" when the build-time API_BASE isn't the
// page origin, and silently drops `download` cross-origin), this carries the session cookie, works via
// CORS, and throws a clean error on failure. Falls back to opening the URL if fetch is blocked.
export async function downloadUrl(url, filename) {
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const blob = await res.blob();
    downloadBlob(filename || 'download', blob);
  } catch (e) {
    // last resort: open in a new tab (same-origin only — never a cross-origin navigation)
    try { window.open(url, '_blank', 'noopener'); } catch { /* ignore */ }
    throw e;
  }
}

function cellStr(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return String(v); } }
  return String(v);
}
function csvEsc(v) {
  const s = cellStr(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function rowsToCsv(rows, columns) {
  const head = columns.map((c) => csvEsc(c.label)).join(',');
  const body = (rows || []).map((r) => columns.map((c) => csvEsc(r[c.key])).join(',')).join('\r\n');
  return '﻿' + head + '\r\n' + body;   // UTF-8 BOM so Excel opens accents correctly
}

export function rowsToJson(rows, columns) {
  const out = (rows || []).map((r) => {
    const o = {};
    columns.forEach((c) => { o[c.key] = (r[c.key] === undefined ? null : r[c.key]); });
    return o;
  });
  return JSON.stringify(out, null, 2);
}

export function exportCsv(rows, columns, filename) {
  downloadBlob(filename, rowsToCsv(rows, columns), 'text/csv;charset=utf-8');
}
export function exportJson(rows, columns, filename) {
  downloadBlob(filename, rowsToJson(rows, columns), 'application/json');
}
export async function exportXlsx(rows, columns, filename, sheet = 'Data') {
  const XLSX = await import('xlsx');
  const aoa = [columns.map((c) => c.label)].concat(
    (rows || []).map((r) => columns.map((c) => {
      const v = r[c.key];
      if (v === null || v === undefined) return '';
      return (typeof v === 'object') ? JSON.stringify(v) : v;
    })),
  );
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet);
  XLSX.writeFile(wb, filename);
}

// Derive columns from a row array's keys (for tables without a fixed column spec). `drop` hides keys.
export function columnsFromRows(rows, drop = []) {
  const keys = [];
  const seen = new Set();
  (rows || []).slice(0, 200).forEach((r) => Object.keys(r || {}).forEach((k) => {
    if (!seen.has(k) && !drop.includes(k)) { seen.add(k); keys.push(k); }
  }));
  return keys.map((k) => ({ key: k, label: k }));
}

// A ready-made {CSV, Excel, JSON} menu-item list for useMenu, wired to the three exporters above.
export function exportMenuItems(getRows, columns, baseName) {
  const stamp = () => { try { return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'); } catch { return 'export'; } };
  const name = (ext) => `${baseName}-${stamp()}.${ext}`;
  // `getRows` may be ASYNC: a server-paginated table only holds one page, so it re-fetches the
  // whole filtered set at export time. `await` is a no-op for the callers that return an array
  // directly, so both shapes work through the same path.
  return [
    { label: 'CSV (.csv)', icon: 'file', onClick: async () => exportCsv((await getRows()) || [], columns, name('csv')) },
    { label: 'Excel (.xlsx)', icon: 'grid', onClick: async () => exportXlsx((await getRows()) || [], columns, name('xlsx')) },
    { label: 'JSON (.json)', icon: 'code', onClick: async () => exportJson((await getRows()) || [], columns, name('json')) },
  ];
}
