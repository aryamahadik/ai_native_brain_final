'use client';

/* Notion-style single-page export — Markdown (.md), HTML (.html), and PDF (browser print-to-PDF).
   100% CLIENT-SIDE (zero server cost): it walks the page's block array (already in memory in the editor)
   and serializes it. Inline text is ALREADY stored as markdown marks (**bold** *italic* `code`
   [txt](url)), so Markdown export is near-passthrough; HTML converts those marks to tags. PDF reuses the
   HTML in a hidden iframe + window.print() — exactly Notion's "Print → Save as PDF", no Chromium/infra. */

import { downloadBlob } from '@/lib/tableExport';

function slug(s) {
  const v = String(s || 'page').trim().toLowerCase().replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '');
  return (v || 'page').slice(0, 80);
}
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// inline markdown → HTML (order matters: code first so ** inside `code` isn't parsed)
function inlineToHtml(s) {
  let t = esc(s || '');
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, txt, url) => `<a href="${esc(url)}" target="_blank" rel="noreferrer">${txt}</a>`);
  return t;
}

// resolve a database/table cell value (select/status/multi_select ids → names) — mirrors the editor's
// aiDatabaseCellText so exported tables show human-readable values, not raw option ids.
function dbCell(prop, val) {
  if (val === null || val === undefined) return '';
  const opts = Array.isArray(prop && prop.options) ? prop.options : [];
  const name = (id) => { const o = opts.find((x) => x.id === id || x.name === id); return o ? o.name : String(id); };
  if (prop && (prop.type === 'select' || prop.type === 'status')) return name(val);
  if (prop && prop.type === 'multi_select') return (Array.isArray(val) ? val : [val]).map(name).join(', ');
  if (Array.isArray(val)) return val.join(', ');
  if (typeof val === 'object') { try { return JSON.stringify(val); } catch { return ''; } }
  return String(val);
}

function tableMd(header, rows) {
  const h = Array.isArray(header) ? header : [];
  const cols = h.length || ((rows && rows[0] && rows[0].length) || 0);
  if (!cols) return [];
  const head = h.length ? h : Array.from({ length: cols }, (_, i) => `Col ${i + 1}`);
  const cell = (c) => String(c == null ? '' : c).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const line = (a) => `| ${a.map(cell).join(' | ')} |`;
  const out = [line(head), `| ${head.map(() => '---').join(' | ')} |`];
  (rows || []).forEach((r) => out.push(line(Array.isArray(r) ? r : [])));
  return out;
}
function databaseMd(b) {
  const props = Array.isArray(b.props) ? b.props : [];
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (!props.length) return [];
  const header = props.map((p) => p.name || p.id);
  const body = rows.map((r) => props.map((p) => dbCell(p, (r.cells || {})[p.id])));
  const out = [];
  if (b.dbtitle) out.push(`**${b.dbtitle}**`, '');
  return out.concat(tableMd(header, body));
}

// ── Markdown ──────────────────────────────────────────────────────────────────
export function blocksToMarkdown(blocks, { title, icon } = {}) {
  const out = [];
  if (title) out.push(`# ${icon ? icon + ' ' : ''}${title}`, '');
  let num = 0;
  (blocks || []).forEach((b) => {
    if (!b || !b.type) return;
    const t = b.type;
    const indent = '  '.repeat(Math.max(0, b.depth || 0));
    const text = b.text || '';
    if (t !== 'numbered_list_item') num = 0;
    switch (t) {
      case 'heading_1': out.push(`# ${text}`, ''); break;
      case 'heading_2': out.push(`## ${text}`, ''); break;
      case 'heading_3': out.push(`### ${text}`, ''); break;
      case 'bulleted_list_item': out.push(`${indent}- ${text}`); break;
      case 'numbered_list_item': num += 1; out.push(`${indent}${num}. ${text}`); break;
      case 'to_do': out.push(`${indent}- [${b.checked ? 'x' : ' '}] ${text}`); break;
      case 'toggle': out.push(`${indent}- ${text}`); break;
      case 'quote': out.push(`> ${text}`, ''); break;
      case 'callout': out.push(`> ${b.icon || '💡'} ${text}`, ''); break;
      case 'code': out.push('```' + (b.language || ''), text, '```', ''); break;
      case 'divider': out.push('---', ''); break;
      case 'equation': out.push('$$', b.latex || '', '$$', ''); break;
      case 'image': out.push(`![${b.caption || ''}](${b.url || ''})`, ''); break;
      case 'bookmark': out.push(`[${b.title || b.url || ''}](${b.url || ''})`, ''); break;
      case 'subpage': out.push(`- ${b.icon ? b.icon + ' ' : ''}${b.label || 'Untitled'}`); break;
      case 'storage_file': out.push(`- 📎 ${b.name || 'File'}`); break;
      case 'embed': case 'initiative_view': if (b.label) out.push(`> ${b.label}`, ''); break;
      case 'table': out.push(...tableMd(b.header, b.rows), ''); break;
      case 'database': out.push(...databaseMd(b), ''); break;
      case 'table_of_contents': break;   // derived from headings — skip in export
      case 'paragraph': default:
        out.push(text.trim() ? text : '');
    }
  });
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ── HTML ──────────────────────────────────────────────────────────────────────
const PRINT_CSS = `
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#1a1a1a;font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pg-export{max-width:820px;margin:0 auto;padding:48px 40px 80px}
.pg-export h1{font-size:32px;line-height:1.2;margin:0 0 24px;font-weight:700}
.pg-export h2{font-size:24px;margin:32px 0 8px;font-weight:650}
.pg-export h3{font-size:19px;margin:24px 0 6px;font-weight:600}
.pg-export h4{font-size:16px;margin:20px 0 6px;font-weight:600}
.pg-export p{margin:8px 0}
.pg-export ul,.pg-export ol{margin:8px 0;padding-left:26px}
.pg-export li{margin:3px 0}
.pg-export blockquote{margin:12px 0;padding:6px 0 6px 16px;border-left:3px solid #d9d9d6;color:#4a4a46}
.pg-export .callout{margin:12px 0;padding:12px 14px;background:#f5f4f1;border-radius:8px;display:flex;gap:10px}
.pg-export pre{margin:12px 0;padding:14px 16px;background:#f5f4f1;border-radius:8px;overflow:auto;font:13px/1.5 "SFMono-Regular",Menlo,Consolas,monospace;page-break-inside:avoid}
.pg-export code{background:#f0efeb;border-radius:4px;padding:1px 5px;font:0.9em "SFMono-Regular",Menlo,Consolas,monospace}
.pg-export pre code{background:none;padding:0}
.pg-export hr{border:0;border-top:1px solid #e4e3df;margin:24px 0}
.pg-export table{border-collapse:collapse;width:100%;margin:12px 0;font-size:14px;page-break-inside:avoid}
.pg-export th,.pg-export td{border:1px solid #e4e3df;padding:7px 10px;text-align:left;vertical-align:top}
.pg-export th{background:#f5f4f1;font-weight:600}
.pg-export figure{margin:16px 0;page-break-inside:avoid}
.pg-export img{max-width:100%;height:auto;border-radius:6px}
.pg-export figcaption{color:#6a6a66;font-size:13px;margin-top:6px}
.pg-export .todo{list-style:none;padding-left:0}
.pg-export a{color:#2f74e0;text-decoration:none}
@media print{.pg-export{padding:0}h2,h3,h4{page-break-after:avoid}}
`;

function blockHtml(b) {
  const t = b.type;
  const text = inlineToHtml(b.text || '');
  switch (t) {
    case 'heading_1': return `<h1>${text}</h1>`;
    case 'heading_2': return `<h2>${text}</h2>`;
    case 'heading_3': return `<h3>${text}</h3>`;
    case 'quote': return `<blockquote>${text}</blockquote>`;
    case 'callout': return `<div class="callout"><span>${esc(b.icon || '💡')}</span><span>${text}</span></div>`;
    case 'code': return `<pre><code>${esc(b.text || '')}</code></pre>`;
    case 'divider': return '<hr/>';
    case 'equation': return `<pre>${esc(b.latex || '')}</pre>`;
    case 'toggle': return `<p><strong>▸ </strong>${text}</p>`;
    case 'image': return b.url ? `<figure><img src="${esc(b.url)}" alt="${esc(b.caption || '')}"/>${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>` : '';
    case 'bookmark': return `<p><a href="${esc(b.url || '')}" target="_blank" rel="noreferrer">${esc(b.title || b.url || '')}</a></p>`;
    case 'subpage': return `<p>${esc(b.icon ? b.icon + ' ' : '')}${esc(b.label || 'Untitled')}</p>`;
    case 'storage_file': return `<p>📎 ${esc(b.name || 'File')}</p>`;
    case 'embed': case 'initiative_view': return b.label ? `<blockquote>${esc(b.label)}</blockquote>` : '';
    case 'table': return tableHtml(b.header, b.rows);
    case 'database': return databaseHtml(b);
    case 'table_of_contents': return '';
    case 'paragraph': default: return (b.text || '').trim() ? `<p>${text}</p>` : '';
  }
}
function tableHtml(header, rows) {
  const h = Array.isArray(header) ? header : [];
  const cols = h.length || ((rows && rows[0] && rows[0].length) || 0);
  if (!cols) return '';
  const head = (h.length ? h : Array.from({ length: cols }, (_, i) => `Col ${i + 1}`)).map((c) => `<th>${esc(c)}</th>`).join('');
  const body = (rows || []).map((r) => `<tr>${(Array.isArray(r) ? r : []).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
function databaseHtml(b) {
  const props = Array.isArray(b.props) ? b.props : [];
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (!props.length) return '';
  const head = props.map((p) => `<th>${esc(p.name || p.id)}</th>`).join('');
  const body = rows.map((r) => `<tr>${props.map((p) => `<td>${esc(dbCell(p, (r.cells || {})[p.id]))}</td>`).join('')}</tr>`).join('');
  const cap = b.dbtitle ? `<p><strong>${esc(b.dbtitle)}</strong></p>` : '';
  return `${cap}<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

export function blocksToHtml(blocks, { title, icon } = {}) {
  const arr = blocks || [];
  const parts = [];
  let i = 0;
  while (i < arr.length) {
    const b = arr[i];
    const t = b && b.type;
    if (t === 'bulleted_list_item' || t === 'numbered_list_item' || t === 'to_do') {
      const tag = t === 'numbered_list_item' ? 'ol' : 'ul';
      const cls = t === 'to_do' ? ' class="todo"' : '';
      const items = [];
      while (i < arr.length && arr[i].type === t) {
        const bb = arr[i];
        const box = t === 'to_do' ? `<input type="checkbox" disabled${bb.checked ? ' checked' : ''}/> ` : '';
        items.push(`<li>${box}${inlineToHtml(bb.text)}</li>`);
        i += 1;
      }
      parts.push(`<${tag}${cls}>${items.join('')}</${tag}>`);
      continue;
    }
    const html = blockHtml(b || {});
    if (html) parts.push(html);
    i += 1;
  }
  const heading = title ? `<h1>${icon ? esc(icon) + ' ' : ''}${esc(title)}</h1>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title || 'Page')}</title><style>${PRINT_CSS}</style></head><body><article class="pg-export">${heading}${parts.join('\n')}</article></body></html>`;
}

// ── downloads / print ───────────────────────────────────────────────────────────
export function exportPageMarkdown(blocks, meta) {
  downloadBlob(`${slug(meta && meta.title)}.md`, blocksToMarkdown(blocks, meta || {}), 'text/markdown;charset=utf-8');
}
export function exportPageHtml(blocks, meta) {
  downloadBlob(`${slug(meta && meta.title)}.html`, blocksToHtml(blocks, meta || {}), 'text/html;charset=utf-8');
}
// PDF = Notion's "Print → Save as PDF": render the export HTML in a hidden iframe and print it.
export function exportPagePdf(blocks, meta) {
  try {
    const html = blocksToHtml(blocks, meta || {});
    const iframe = document.createElement('iframe');
    Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
    document.body.appendChild(iframe);
    const run = () => {
      try { iframe.contentWindow.focus(); iframe.contentWindow.print(); } catch { /* ignore */ }
      setTimeout(() => { try { iframe.remove(); } catch { /* ignore */ } }, 1500);
    };
    const doc = iframe.contentWindow.document;
    doc.open(); doc.write(html); doc.close();
    iframe.onload = () => setTimeout(run, 350);
    setTimeout(() => { if (doc.readyState === 'complete') run(); }, 600);   // fallback if onload already fired
  } catch { /* ignore */ }
}
