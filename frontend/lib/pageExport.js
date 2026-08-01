'use client';

/* Notion-style single-page export — Markdown (.md), HTML (.html), and PDF (browser print-to-PDF).
   100% CLIENT-SIDE (zero server cost): it walks the page's block array (already in memory in the editor)
   and serializes it.

   The HTML export is a FAITHFUL, self-contained snapshot of the rendered page: it embeds a <style> block
   whose values are the app's real design tokens (tokens.css) HARDCODED to concrete light-theme values, so
   the file renders identically WITHOUT the app — a centered Notion-width document column, the icon + title
   at the top, an optional cover, and every block type (paragraph · heading 1/2/3 · lists · to-do · toggle ·
   quote · callout · code · divider · image · bookmark · table · database · equation · TOC · storage/subpage/
   embed/initiative reference cards) styled to match how PageEditor + pages.css/views.css draw it on screen.
   Inline marks (**bold** *italic* `code` ~~strike~~ [t](u)) are rendered with the SAME regex the editor's
   mentionRender uses, as real <strong>/<em>/<code>/<s>/<a>. Per-block color/background/align/depth honoured.

   PDF == HTML == the page: exportPagePdf writes the IDENTICAL blocksToHtml() document into a hidden iframe
   and calls print(). The embedded @media-print rules (A4/Letter @page margins, print-color-adjust:exact so
   backgrounds/colours survive, page-break-inside:avoid on cards/tables) are the ONLY thing that differs, and
   they only tune paging — so "Save as PDF" reproduces exactly what the HTML file (and the screen) shows. */

import { downloadBlob } from '@/lib/tableExport';

function slug(s) {
  const v = String(s || 'page').trim().toLowerCase().replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '');
  return (v || 'page').slice(0, 80);
}
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
// strip inline markdown markers (for TOC labels / bookmark host fallbacks) → plain visible text
function stripMarks(s) {
  let t = String(s == null ? '' : s);
  t = t.replace(/\[([^\]\n]+?)\]\(([^)\s\n]+?)\)/g, '$1');   // [txt](url) → txt
  t = t.replace(/\*\*([^\n*]+?)\*\*/g, '$1').replace(/~~([^\n~]+?)~~/g, '$1')
       .replace(/`([^\n`]+?)`/g, '$1').replace(/\*([^\n*]+?)\*/g, '$1');
  return t;
}

// ── per-block colour / background / alignment (mirrors PageEditor: COLOR_HEX text colour on the text
//    island, BG_HEX tint on the block body, align on the body). BG tints are the concrete rgba equivalents
//    of the app's color-mix(in oklab, <hex> ~15%, transparent). ────────────────────────────────────────
const COLOR_HEX = {
  gray: '#8a8478', brown: '#9b6b43', red: '#c0492b', orange: '#b8742f', yellow: '#b8862f',
  green: '#2f9e6b', blue: '#3b7dd8', purple: '#7a5bd8', pink: '#c0568f',
};
const BG_TINT = {
  gray: 'rgba(138,132,120,.15)', brown: 'rgba(155,107,67,.15)', red: 'rgba(192,73,43,.14)',
  orange: 'rgba(184,116,47,.15)', yellow: 'rgba(184,134,47,.16)', green: 'rgba(47,158,107,.15)',
  blue: 'rgba(59,125,216,.14)', purple: 'rgba(122,91,216,.14)', pink: 'rgba(192,86,143,.14)',
};
// A LOOKUP, so alignment is structurally as unforgeable as the two maps above. Mirrors the server's
// own whitelist (pages/store.py `_clean_block`: align ∈ left|center|right) — see wrapBlock.
const ALIGN_OK = { left: 'left', center: 'center', right: 'right' };

// ── INLINE MARKS → HTML — the SAME priority/regex as mentionRender.marksHtml (bold › strike › code ›
//    italic › link). An incomplete pair stays literal (matches nothing), exactly like the editor. Plain
//    segments + each mark's inner text are HTML-escaped; marks never nest (the editor's regex forbids it).
//    @mentions are stored in the raw text as literal "@Name" and render as that literal text here (the
//    export has no member roster to resolve chips), which is character-for-character the on-screen text. ──
const MARK_RE = /(\*\*([^\n*]+?)\*\*)|(~~([^\n~]+?)~~)|(`([^\n`]+?)`)|(\*([^\n*]+?)\*)|(\[([^\]\n]+?)\]\(([^)\s\n]+?)\))/g;
function inlineToHtml(s) {
  const t = String(s == null ? '' : s);
  let out = ''; let last = 0; let m;
  MARK_RE.lastIndex = 0;
  while ((m = MARK_RE.exec(t))) {
    if (m.index > last) out += esc(t.slice(last, m.index));
    if (m[1] != null) out += `<strong>${esc(m[2])}</strong>`;
    else if (m[3] != null) out += `<s>${esc(m[4])}</s>`;
    else if (m[5] != null) out += `<code>${esc(m[6])}</code>`;
    else if (m[7] != null) out += `<em>${esc(m[8])}</em>`;
    else if (m[9] != null) out += `<a href="${esc(m[11])}" target="_blank" rel="noreferrer">${esc(m[10])}</a>`;
    last = m.index + m[0].length;
  }
  if (last < t.length) out += esc(t.slice(last));
  return out;
}

// ── shared value helpers ───────────────────────────────────────────────────────
const SRC_LABEL = {
  recording: 'Recording', initiative: 'Initiative', report: 'Report', chat: 'Chat',
  page: 'Page', scrape: 'Web scrape', upload: 'Upload',
};
function fmtBytes(n) {
  n = Number(n || 0);
  if (n <= 0) return '';
  const u = ['B', 'KB', 'MB', 'GB']; const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / Math.pow(1024, i);
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
function fmtDate(s) {
  if (!s) return '';
  const d = new Date(s);
  return Number.isNaN(+d) ? String(s) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
// resolve a database/table cell value (select/status/multi_select ids → names) — mirrors the editor's
// aiDatabaseCellText so exported tables show human-readable values, not raw option ids. (Used by Markdown.)
function dbCell(prop, val) {
  if (val === null || val === undefined) return '';
  const opts = Array.isArray(prop && prop.options) ? prop.options : [];
  const name = (id) => { const o = opts.find((x) => x.id === id || x.name === id); return o ? o.name : String(id); };
  if (prop && (prop.type === 'select' || prop.type === 'status')) return name(val);
  if (prop && prop.type === 'multi_select') return (Array.isArray(val) ? val : [val]).map(name).join(', ');
  if (Array.isArray(val)) return val.map((x) => (x && typeof x === 'object' ? (x.name || x.id || '') : x)).filter(Boolean).join(', ');
  if (typeof val === 'object') { try { return JSON.stringify(val); } catch { return ''; } }
  return String(val);
}

// ── Markdown ──────────────────────────────────────────────────────────────────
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
export function blocksToMarkdown(blocks, { title, icon } = {}) {
  const out = [];
  if (title) out.push(`# ${icon ? icon + ' ' : ''}${title}`, '');
  let num = 0;
  (blocks || []).forEach((b) => {
    if (!b || !b.type) return;
    const t = b.type;
    const indent = '  '.repeat(Math.max(0, b.depth || 0));
    const text = b.text || '';   // raw text already carries **bold** *italic* `code` ~~strike~~ [t](u)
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
      // The workbook is a separate document (pages/sheets.py) and these exporters are synchronous
      // over the block array, so the cells are genuinely not reachable here. Emit a NAMED marker
      // rather than nothing — an export that silently drops a sheet reads as lost data.
      case 'spreadsheet': out.push(`- 𝚺 ${b.title || 'Spreadsheet'} *(spreadsheet — open the page to view)*`, ''); break;
      // Named, not inlined — markdown is pasted into other tools, and the artifact's markup does
      // not belong in someone's clipboard any more than it belongs in the PDF (see blockHtml).
      case 'html_artifact': out.push(`- 🌐 ${b.title || 'Web page'} *(interactive page — open the page to view)*`, ''); break;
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

// ── HTML ────────────────────────────────────────────────────────────────────────
// Concrete light-theme values lifted verbatim from tokens.css (the design contract) + the block typography
// from pages.css .doc-editable[data-btype] / views.css .doc*/.callout/.tbl. Self-contained: the file renders
// identically with no app CSS. --blk-c is the optional per-block text colour (set inline only when present).
const PRINT_CSS = `
:root{
  --x-sans:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;
  --x-mono:ui-monospace,'SF Mono',SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace;
  --x-text:#292929;--x-strong:#1b1815;--x-t2:#6c665e;--x-t3:#9a948c;
  --x-accent:#ff6300;--x-accent-weak:rgba(255,99,0,.12);--x-accent-line:rgba(255,99,0,.28);
  --x-fill:#f7f6f5;--x-fill2:#efece8;--x-hairline:rgba(34,23,11,.09);--x-border:#e7e3de;--x-frame:#d4d0ca;
  --x-code-bg:#f4f1ee;--x-success:#2f8e5e;--x-danger:#c0432f;
}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:#fff;color:var(--x-text);font-family:var(--x-sans);font-size:13.5px;line-height:1.5;letter-spacing:-.011em;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pgx{max-width:760px;margin:0 auto;padding:54px 40px 96px}
.pgx-cover{height:200px;border-radius:8px;margin:0 0 24px;background-size:cover;background-position:center;background-color:var(--x-fill)}
.pgx-head{margin:0 0 12px}
.pgx-icon{font-size:44px;line-height:1;margin-bottom:8px}
.pgx-title{font-size:34px;font-weight:600;letter-spacing:-.03em;line-height:1.2;color:var(--x-strong);margin:0}
.pgx-body{margin-top:8px}

/* per-block wrapper (depth indent · background tint · alignment · colour) */
.pgx-blk{margin:0}

/* text blocks */
.pgx-p{font-size:15px;line-height:1.75;color:var(--blk-c,var(--x-text));margin:2px 0}
.pgx-empty{min-height:1.35em}
.pgx-h1{font-size:28px;font-weight:600;letter-spacing:-.02em;line-height:1.25;margin:24px 0 2px;color:var(--blk-c,var(--x-strong))}
.pgx-h2{font-size:22px;font-weight:600;letter-spacing:-.015em;line-height:1.3;margin:18px 0 2px;color:var(--blk-c,var(--x-strong))}
.pgx-h3{font-size:18px;font-weight:600;line-height:1.35;margin:14px 0 2px;color:var(--blk-c,var(--x-strong))}

/* inline marks */
.pgx strong,.pgx b{font-weight:600;color:var(--x-strong)}
.pgx em,.pgx i{font-style:italic}
.pgx s{text-decoration:line-through}
.pgx a{color:var(--x-accent);text-decoration:underline;text-underline-offset:2px}
.pgx code{font-family:var(--x-mono);font-size:.88em;background:var(--x-fill);border:1px solid var(--x-hairline);border-radius:4px;padding:1px 5px}

/* lists */
.pgx-ul,.pgx-ol{font-size:15px;line-height:1.75;color:var(--x-text);margin:4px 0;padding-left:26px}
.pgx-ul>li,.pgx-ol>li{margin:2px 0}
.pgx-todo{list-style:none;margin:4px 0;padding-left:2px}
.pgx-todo>li{display:flex;align-items:flex-start;gap:8px;font-size:15px;line-height:1.75;margin:3px 0}
.pgx-check{flex:none;width:16px;height:16px;margin-top:4px;border:1.5px solid var(--x-frame);border-radius:4px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;line-height:1;color:#fff}
.pgx-check--on{background:var(--x-accent);border-color:var(--x-accent)}
.pgx-todo-done{color:var(--x-t3);text-decoration:line-through}

/* quote */
.pgx-quote{border-left:3px solid var(--x-strong);padding:2px 0 2px 16px;margin:14px 0;font-size:15px;color:var(--blk-c,var(--x-text))}

/* callout */
.pgx-callout{display:flex;gap:11px;background:var(--x-fill);border:1px solid var(--x-hairline);padding:13px 15px;border-radius:8px;margin:14px 0;font-size:13.5px;color:var(--blk-c,var(--x-text));line-height:1.6;page-break-inside:avoid}
.pgx-callout--accent{background:var(--x-accent-weak);border-color:var(--x-accent-line)}
.pgx-callout-i{flex:none;font-size:16px;line-height:1.4}
.pgx-callout-b{min-width:0}

/* code */
.pgx-code{position:relative;margin:10px 0;border:1px solid var(--x-hairline);border-radius:8px;background:var(--x-code-bg);page-break-inside:avoid}
.pgx-code pre{margin:0;padding:14px 16px;overflow-x:auto}
.pgx-code code{font-family:var(--x-mono);font-size:13px;line-height:1.65;background:none;border:0;padding:0;color:var(--blk-c,var(--x-text));white-space:pre-wrap;word-break:break-word;tab-size:2}
.pgx-code-lang{position:absolute;top:7px;right:11px;font-family:var(--x-mono);font-size:9px;letter-spacing:.08em;text-transform:uppercase;color:var(--x-t3)}

/* toggle */
.pgx-toggle{display:flex;gap:8px;align-items:flex-start;margin:2px 0}
.pgx-toggle-caret{flex:none;color:var(--x-t3);font-size:11px;line-height:1.75}
.pgx-toggle-b{font-size:15px;line-height:1.75;color:var(--blk-c,var(--x-text));min-width:0}

/* divider */
.pgx-divider{height:1px;background:var(--x-hairline);border:0;margin:22px 0}

/* equation */
.pgx-eq{margin:12px 0;padding:14px;text-align:center;font-family:var(--x-mono);font-size:14px;color:var(--x-text);background:var(--x-fill);border:1px solid var(--x-hairline);border-radius:8px;overflow-x:auto;page-break-inside:avoid}

/* image */
.pgx-fig{margin:16px 0;page-break-inside:avoid}
.pgx-fig img{max-width:100%;height:auto;border-radius:8px;border:1px solid var(--x-hairline);display:block}
.pgx-cap{margin-top:6px;font-size:11.5px;color:var(--x-t3)}

/* bookmark */
.pgx-bookmark{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:8px 0;padding:11px 14px;border:1px solid var(--x-border);border-radius:8px;text-decoration:none;color:var(--x-text);page-break-inside:avoid}
.pgx-bookmark-m{display:flex;flex-direction:column;gap:2px;min-width:0}
.pgx-bookmark-t{font-size:12.5px;color:var(--x-text)}
.pgx-bookmark-d{font-size:11.5px;color:var(--x-t3);line-height:1.45}
.pgx-bookmark-h{font-family:var(--x-mono);font-size:11.5px;color:var(--x-t3);white-space:nowrap}

/* reference cards (subpage · storage file · embed · initiative dashboard) */
.pgx-ref{display:flex;align-items:center;gap:10px;margin:8px 0;padding:11px 12px;border:1px solid var(--x-border);border-radius:8px;background:var(--x-fill);page-break-inside:avoid}
.pgx-ref-ico{flex:none;font-size:18px;line-height:1}
.pgx-ref-main{display:flex;flex-direction:column;min-width:0;gap:1px;flex:1}
.pgx-ref-t{font-size:12.5px;color:var(--x-strong);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pgx-ref-s{font-size:10.5px;color:var(--x-t3)}
.pgx-ref-cta{flex:none;color:var(--x-t3);font-size:14px}

/* tables (simple grid + database) */
.pgx-tblwrap{margin:12px 0;overflow-x:auto;page-break-inside:avoid}
.pgx-db-title{font-size:15px;font-weight:600;color:var(--x-strong);margin:0 0 6px}
.pgx-tbl{width:100%;border-collapse:collapse;font-size:12.5px;border:1px solid var(--x-hairline)}
.pgx-tbl thead th{font-family:var(--x-mono);font-size:9.5px;font-weight:600;text-transform:uppercase;letter-spacing:.1em;color:var(--x-t3);text-align:left;padding:9px 12px;border-bottom:1px solid var(--x-border);border-right:1px solid var(--x-hairline);background:var(--x-fill);white-space:nowrap;vertical-align:bottom}
.pgx-tbl thead th:last-child{border-right:0}
.pgx-tbl tbody td{padding:9px 12px;border-bottom:1px solid var(--x-hairline);border-right:1px solid var(--x-hairline);vertical-align:top;color:var(--x-text)}
.pgx-tbl tbody td:last-child{border-right:0}
.pgx-tbl tbody tr:last-child td{border-bottom:0}
.pgx-pill{display:inline-block;padding:1px 8px;border-radius:4px;font-size:11.5px;color:var(--x-strong);background:var(--x-fill2);margin:1px 3px 1px 0;white-space:nowrap}
.pgx-chip{display:inline-block;padding:1px 8px;border-radius:8px;border:1px solid var(--x-border);font-size:11.5px;color:var(--x-t2);margin:1px 3px 1px 0;white-space:nowrap}
.pgx-num{font-family:var(--x-mono)}

/* table of contents */
.pgx-toc{margin:12px 0;display:flex;flex-direction:column;gap:1px}
.pgx-toc-item{display:block;color:var(--x-t2);text-decoration:none;font-size:12.5px;padding:3px 0;line-height:1.4}
.pgx-toc-item:hover{color:var(--x-accent)}
.pgx-toc-l1{font-weight:500;color:var(--x-text);font-size:13px}
.pgx-toc-empty{color:var(--x-t3);font-size:12.5px}
.pgx-muted{color:var(--x-t3)}

@media print{
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  @page{margin:16mm 14mm}
  html,body{background:#fff}
  .pgx{max-width:none;margin:0;padding:0}
  .pgx-h1,.pgx-h2,.pgx-h3,.pgx-title{page-break-after:avoid}
  .pgx-callout,.pgx-code,.pgx-tblwrap,.pgx-fig,.pgx-ref,.pgx-eq,.pgx-bookmark,.pgx-cover{page-break-inside:avoid}
  .pgx-tbl tr{page-break-inside:avoid}
}
`;

// ── database cell rendering (colours / dates / checkboxes / people / pills) ──────
// option colour ids (PageDatabase.OPTION_COLORS) → hex, used to tint select/status/multi_select pills
const DB_OPTION_HEX = {
  gray: '#9aa0a6', blue: '#4c8bf5', green: '#33b679', purple: '#a142f4', pink: '#e84f8e',
  red: '#e06055', orange: '#f4924f', yellow: '#e6b800', teal: '#26a69a',
};
function optInfo(prop, id) {
  const o = (prop.options || []).find((x) => x.id === id || x.name === id);
  return o ? { name: o.name, color: o.color } : { name: String(id), color: 'gray' };
}
function pillHtml(name, colorId) {
  const hex = DB_OPTION_HEX[colorId] || DB_OPTION_HEX.gray;
  // a light tint of the option colour with dark ink (readable across every hue), like Notion's select pills;
  // color-mix degrades gracefully to the flat fill background on the rare renderer without it.
  return `<span class="pgx-pill" style="background:color-mix(in srgb, ${hex} 24%, #ffffff)">${esc(name)}</span>`;
}
function databaseCell(prop, row) {
  const t = prop.type;
  const raw = (row.cells || {})[prop.id];
  if (t === 'checkbox') { const on = !!raw; return `<span class="pgx-check${on ? ' pgx-check--on' : ''}">${on ? '✓' : ''}</span>`; }
  if (t === 'select' || t === 'status') { if (raw == null || raw === '') return ''; const o = optInfo(prop, raw); return pillHtml(o.name, o.color); }
  if (t === 'multi_select') { const ids = Array.isArray(raw) ? raw : (raw ? [raw] : []); return ids.map((id) => { const o = optInfo(prop, id); return pillHtml(o.name, o.color); }).join(' '); }
  if (t === 'date') return esc(fmtDate(raw));
  if (t === 'created_time') return esc(fmtDate(row.created_at));
  if (t === 'last_edited_time') return esc(fmtDate(row.updated_at || row.created_at));
  if (t === 'person') { const names = Array.isArray(raw) ? raw.map((x) => (x && x.name) || x).filter(Boolean) : (raw ? [raw] : []); return names.map((n) => `<span class="pgx-chip">${esc(String(n))}</span>`).join(' '); }
  if (t === 'number') return `<span class="pgx-num">${esc(raw == null || raw === '' ? '' : String(raw))}</span>`;
  if (t === 'formula') return '';   // formulas can't be evaluated without the editor's engine — leave blank
  return inlineToHtml(raw == null ? '' : String(raw));   // text/url/email/phone → inline marks + mentions
}
function databaseHtml(b) {
  const props = Array.isArray(b.props) ? b.props : [];
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (!props.length) return '';
  const cap = b.dbtitle ? `<div class="pgx-db-title">${esc(b.dbtitle)}</div>` : '';
  const head = props.map((p) => `<th>${esc(p.name || p.id || '')}</th>`).join('');
  const body = rows.map((r) => `<tr>${props.map((p) => `<td>${databaseCell(p, r)}</td>`).join('')}</tr>`).join('');
  return `<div class="pgx-tblwrap">${cap}<table class="pgx-tbl"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function tableHtml(b) {
  const h = Array.isArray(b.header) ? b.header : [];
  const rows = Array.isArray(b.rows) ? b.rows : [];
  const cols = h.length || ((rows[0] && rows[0].length) || 0);
  if (!cols) return '';
  const cap = b.dbtitle ? `<div class="pgx-db-title">${esc(b.dbtitle)}</div>` : '';
  const head = (h.length ? h : Array.from({ length: cols }, (_, i) => `Col ${i + 1}`)).map((c) => `<th>${inlineToHtml(c)}</th>`).join('');
  const body = rows.map((r) => `<tr>${(Array.isArray(r) ? r : []).map((c) => `<td>${inlineToHtml(c)}</td>`).join('')}</tr>`).join('');
  return `<div class="pgx-tblwrap">${cap}<table class="pgx-tbl"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// ── reference cards + media ──────────────────────────────────────────────────────
const HEADING_LEVEL = { heading_1: 1, heading_2: 2, heading_3: 3 };
function collectHeadings(arr) {
  const out = [];
  (arr || []).forEach((b) => {
    if (!b) return;
    const lvl = HEADING_LEVEL[b.type];
    const txt = lvl ? stripMarks(b.text).trim() : '';
    if (lvl && txt) out.push({ id: b.id, level: lvl, text: txt });
  });
  return out;
}
function tocHtml(headings) {
  if (!headings.length) return '<div class="pgx-toc-empty">Table of contents — add headings to populate</div>';
  const items = headings.map((h) =>
    `<a class="pgx-toc-item pgx-toc-l${h.level}" href="#pgx-h-${esc(h.id)}" style="padding-left:${(h.level - 1) * 16}px">${esc(h.text)}</a>`).join('');
  return `<nav class="pgx-toc" aria-label="Table of contents">${items}</nav>`;
}
function imageHtml(b) {
  if (!b.url) return '';
  const cap = b.caption ? `<figcaption class="pgx-cap">${esc(b.caption)}</figcaption>` : '';
  return `<figure class="pgx-fig"><img src="${esc(b.url)}" alt="${esc(b.caption || '')}"/>${cap}</figure>`;
}
function bookmarkHtml(b) {
  const url = b.url || '';
  if (!url) return '';
  let host = b.site || url; try { if (!b.site) host = new URL(url).hostname.replace('www.', ''); } catch { /* keep */ }
  // the unfurled description rides along when the block has one (a pre-metadata bookmark has none)
  const desc = b.description ? `<span class="pgx-bookmark-d">${esc(b.description)}</span>` : '';
  return `<a class="pgx-bookmark" href="${esc(url)}" target="_blank" rel="noreferrer"><span class="pgx-bookmark-m"><span class="pgx-bookmark-t">${esc(b.title || url)}</span>${desc}</span><span class="pgx-bookmark-h">${esc(host)}</span></a>`;
}
function refCard(ico, title, sub, cta) {
  return `<div class="pgx-ref"><span class="pgx-ref-ico">${ico}</span><span class="pgx-ref-main"><span class="pgx-ref-t">${esc(title)}</span>${sub ? `<span class="pgx-ref-s">${esc(sub)}</span>` : ''}</span>${cta ? `<span class="pgx-ref-cta">${cta}</span>` : ''}</div>`;
}
const EMBED_ICON = { initiative: '🎯', product: '📦' };
function embedCard(b) {
  const kind = b.kind || 'initiative';
  const ico = EMBED_ICON[kind] || '🔗';
  const kindLabel = kind ? kind[0].toUpperCase() + kind.slice(1) : 'Item';
  const sub = kindLabel + (b.meta && b.meta.sub ? ` · ${b.meta.sub}` : '');
  return refCard(ico, b.label || 'Linked item', sub, '↗');
}
function storageCard(b) {
  const sub = (SRC_LABEL[b.source] || b.source || 'File') + (b.size_bytes ? ` · ${fmtBytes(b.size_bytes)}` : '');
  return refCard('📎', b.name || 'Untitled file', sub, '');
}

// ── one block → HTML (element only; the wrapper adds depth/colour/bg/align) ──────
function blockHtml(b, headings) {
  const t = b.type;
  const text = inlineToHtml(b.text || '');
  switch (t) {
    case 'heading_1': return `<h1 id="pgx-h-${esc(b.id)}" class="pgx-h1">${text}</h1>`;
    case 'heading_2': return `<h2 id="pgx-h-${esc(b.id)}" class="pgx-h2">${text}</h2>`;
    case 'heading_3': return `<h3 id="pgx-h-${esc(b.id)}" class="pgx-h3">${text}</h3>`;
    case 'quote': return `<blockquote class="pgx-quote">${text}</blockquote>`;
    case 'callout': {
      const accent = b.color === 'blue' || b.color === 'accent';
      return `<div class="pgx-callout${accent ? ' pgx-callout--accent' : ''}"><span class="pgx-callout-i">${esc(b.icon || '💡')}</span><div class="pgx-callout-b">${text}</div></div>`;
    }
    case 'code': return `<div class="pgx-code"><span class="pgx-code-lang">${esc(b.language || 'code')}</span><pre><code>${esc(b.text || '')}</code></pre></div>`;
    case 'toggle': return `<div class="pgx-toggle"><span class="pgx-toggle-caret">▸</span><div class="pgx-toggle-b">${text}</div></div>`;
    case 'divider': return '<hr class="pgx-divider"/>';
    case 'equation': { const l = (b.latex || '').trim(); return `<div class="pgx-eq">${l ? esc(l) : '<span class="pgx-muted">Empty equation</span>'}</div>`; }
    case 'image': return imageHtml(b);
    case 'bookmark': return bookmarkHtml(b);
    case 'table': return tableHtml(b);
    case 'database': return databaseHtml(b);
    case 'table_of_contents': return tocHtml(headings);
    case 'subpage': return refCard(esc(b.icon || '📄'), b.label || 'Untitled', '', '›');
    case 'storage_file': return storageCard(b);
    case 'spreadsheet': return refCard('𝚺', b.title || 'Spreadsheet', 'Spreadsheet', '');
    /* AN HTML ARTIFACT EXPORTS AS AN INERT CARD — NEVER AS ITS MARKUP.
       `exportPagePdf` writes this string into a SAME-ORIGIN, UNSANDBOXED iframe and calls print();
       `exportPageHtml` downloads the same string as a .html file. Inlining the artifact there would
       execute its <script> at the app's own origin with full DOM / localStorage / authenticated-
       fetch access — the exact thing the sandboxed frame exists to prevent — and the downloaded
       file would be a self-contained phishing document wearing our branding, outside any CSP we
       control. The document is only ever safe inside HtmlArtifactFrame. Do not "improve" this. */
    case 'html_artifact': return refCard('🌐', b.title || 'Web page', 'Interactive page — open it in Pages to run it', '');
    case 'embed': return embedCard(b);
    case 'initiative_view': return refCard('🎯', b.label || 'Initiative', 'Initiative dashboard · live counts', '');
    case 'paragraph': default:
      return (b.text || '').trim() ? `<p class="pgx-p">${text}</p>` : '<p class="pgx-p pgx-empty"></p>';
  }
}

// wrap a block's html with its depth indent + optional colour / background tint / alignment (the way
// PageEditor styles .pg-blockbody + the text island's inline colour). --blk-c is inherited by the
// content classes (which read var(--blk-c, <default>)) so a coloured heading/paragraph/etc. shows its ink.
function wrapBlock(b, inner) {
  const st = [];
  const depth = Math.max(0, b.depth || 0);
  if (depth) st.push(`margin-left:${depth * 24}px`);
  const col = b.color && COLOR_HEX[b.color];
  if (col) st.push(`--blk-c:${col}`);
  const bg = b.bg && BG_TINT[b.bg];
  if (bg) st.push(`background:${bg};border-radius:6px;padding:3px 10px`);
  /* WHITELIST, never interpolate. `color`/`bg` are already safe because they are LOOKED UP in
     COLOR_HEX/BG_TINT and `depth` is coerced to a number — `align` was the one value written
     straight through, and `st` is joined into a double-quoted style="…" attribute with no escaping.
     A block whose align is `"><script>…` therefore closes the attribute and injects markup into a
     document that `exportPagePdf` writes into a SAME-ORIGIN, UNSANDBOXED iframe (full DOM,
     localStorage and authenticated-fetch access), that `exportPageHtml` hands the user as a file,
     and that `blocksBodyHtml` now also puts on the CLIPBOARD. The server whitelists align on save
     (pages/store.py:374) but this runs on the IN-MEMORY array, so a pasted block reaches it first. */
  const al = b.align && ALIGN_OK[b.align];
  if (al) st.push(`text-align:${al}`);
  const s = st.length ? ` style="${st.join(';')}"` : '';
  return `<div class="pgx-blk"${s}>${inner}</div>`;
}

// a run of same-type list items (grouped into one <ul>/<ol>/todo list, each item indented by its depth)
function listHtml(type, items) {
  const tag = type === 'numbered_list_item' ? 'ol' : 'ul';
  const cls = type === 'to_do' ? 'pgx-todo' : (tag === 'ol' ? 'pgx-ol' : 'pgx-ul');
  const lis = items.map((b) => {
    const st = [];
    const depth = Math.max(0, b.depth || 0);
    if (depth) st.push(`margin-left:${depth * 24}px`);
    const col = b.color && COLOR_HEX[b.color];
    if (col) st.push(`color:${col}`);
    const bg = b.bg && BG_TINT[b.bg];
    if (bg) st.push(`background:${bg};border-radius:6px;padding:1px 8px`);
    // SAME whitelist as wrapBlock, and it matters just as much here: a list item is rendered by
    // this function INSTEAD of wrapBlock (blocksBodyHtml calls listHtml directly), so this is a
    // second, independent path from a pasted block to a raw style="…" interpolation.
    const lal = b.align && ALIGN_OK[b.align];
    if (lal) st.push(`text-align:${lal}`);
    const s = st.length ? ` style="${st.join(';')}"` : '';
    if (type === 'to_do') {
      const box = `<span class="pgx-check${b.checked ? ' pgx-check--on' : ''}">${b.checked ? '✓' : ''}</span>`;
      const inner = b.checked ? `<span class="pgx-todo-done">${inlineToHtml(b.text)}</span>` : `<span>${inlineToHtml(b.text)}</span>`;
      return `<li${s}>${box}${inner}</li>`;
    }
    return `<li${s}>${inlineToHtml(b.text)}</li>`;
  }).join('');
  return `<${tag} class="${cls}">${lis}</${tag}>`;
}

/* The BODY of a page as HTML — the block loop on its own, with no <html>/<head>/<style> around it.
   Extracted so the block CLIPBOARD (components/pages/blockClipboard.js) can put real HTML on the
   text/html flavor without forking this renderer; `blocksToHtml` below is this plus the document
   shell, so the exported file, the printed PDF and a paste into Word all come from ONE serializer.
   The markup is semantic (real <h1>/<ul>/<blockquote>/<pre><code>/<table>) and carries only inline
   styles (wrapBlock), which is exactly what survives a paste into an app that has none of our CSS. */
export function blocksBodyHtml(blocks) {
  const arr = blocks || [];
  const headings = collectHeadings(arr);
  const parts = [];
  let i = 0;
  while (i < arr.length) {
    const b = arr[i] || {};
    const t = b.type;
    if (t === 'bulleted_list_item' || t === 'numbered_list_item' || t === 'to_do') {
      const items = [];
      while (i < arr.length && arr[i] && arr[i].type === t) { items.push(arr[i]); i += 1; }
      parts.push(listHtml(t, items));
      continue;
    }
    const html = blockHtml(b, headings);
    if (html) parts.push(wrapBlock(b, html));
    i += 1;
  }
  return parts.join('\n');
}

export function blocksToHtml(blocks, { title, icon, cover } = {}) {
  const body = blocksBodyHtml(blocks);
  const coverHtml = cover ? `<div class="pgx-cover" style="background-image:url('${esc(cover)}')"></div>` : '';
  const head = `<header class="pgx-head">${icon ? `<div class="pgx-icon">${esc(icon)}</div>` : ''}<div class="pgx-title">${esc(title || 'Untitled')}</div></header>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title || 'Page')}</title><style>${PRINT_CSS}</style></head><body><article class="pgx">${coverHtml}${head}<div class="pgx-body">${body}</div></article></body></html>`;
}

// ── downloads / print ─────────────────────────────────────────────────────────────
export function exportPageMarkdown(blocks, meta) {
  downloadBlob(`${slug(meta && meta.title)}.md`, blocksToMarkdown(blocks, meta || {}), 'text/markdown;charset=utf-8');
}
export function exportPageHtml(blocks, meta) {
  downloadBlob(`${slug(meta && meta.title)}.html`, blocksToHtml(blocks, meta || {}), 'text/html;charset=utf-8');
}
// PDF = Notion's "Print → Save as PDF": render the EXACT SAME blocksToHtml() document (whose embedded
// @media-print rules give A4/Letter @page margins, print-color-adjust:exact and page-break avoidance) in a
// hidden iframe and print it. HTML file == PDF == on-screen page, because all three share one HTML string.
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
