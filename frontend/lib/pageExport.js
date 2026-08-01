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
/* Root-relative asset paths → absolute. Mirrors `pagesApi.pageAssetUrl`, which is what the EDITOR
   renders images through; kept as a tiny local copy rather than an import so this module stays
   dependency-light and safe to call from the synchronous clipboard path. Same rule: only a leading
   "/" is rewritten, so data:, blob: and already-absolute URLs pass through untouched. */
function absoluteAssetUrl(u) {
  const v = String(u || '');
  if (!v.startsWith('/')) return v;
  if (typeof window !== 'undefined' && window.location && window.location.origin) return `${window.location.origin}${v}`;
  return v;
}

/* ── WHERE IS THIS DOCUMENT GOING? ────────────────────────────────────────────────────────────────
   `.pdf` and `.html` are produced from the SAME `blocksToHtml` string; until now the only thing that
   distinguished them was `flattenArtifact`, smuggled through `extra.artifacts`. That left no way for
   a block to offer something on paper that it should not offer on the clipboard, which is exactly
   what a snapshot of an interactive block needs. `target` rides on the extras object, so no
   signature changes and `blocksBodyHtml(clean)` (the clipboard, which passes NO extras) is
   untouched — `isFile` is false there, so an export affordance can never end up on the clipboard. */
const isPdf = (x) => !!(x && x.target === 'pdf');
const isFile = (x) => !!(x && (x.target === 'pdf' || x.target === 'html'));

/* The APP's origin — where /pages/<id> and /initiative/<id> live. */
function appOrigin() {
  try {
    return (typeof window !== 'undefined' && window.location && window.location.origin) || '';
  } catch { return ''; }
}
/* The API's origin. Mirrors `storageApi.fileBase()`: in production the app and the API share one
   origin (Caddy proxies /api/*), so prefer the page's own and only fall back to the configured base
   in local dev, where they genuinely differ. Copied rather than imported for the same reason
   `absoluteAssetUrl` is — this module is loaded synchronously by the clipboard path. */
function apiOrigin() {
  const o = appOrigin();
  if (o && !/localhost|127\.0\.0\.1/.test(o)) return o;
  return process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
}
const pageUrl = (pid) => (pid && appOrigin() ? `${appOrigin()}/pages/${encodeURIComponent(pid)}` : '');
const initiativeUrl = (id) => (id && appOrigin() ? `${appOrigin()}/initiative/${encodeURIComponent(id)}` : '');
const storageFileUrl = (fid) => (fid ? `${apiOrigin()}/api/storage/item/${encodeURIComponent(fid)}/download` : '');
const artifactDownloadUrl = (aid) => (aid ? `${apiOrigin()}/api/pages/html-artifact/${encodeURIComponent(aid)}/download` : '');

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
export function blocksToMarkdown(blocks, { title, icon } = {}, extra) {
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
      /* The RESOLVED url, not the raw one. `resolveExtras` inlines page assets as data: URIs (and
         `imageHtml` has always used them); markdown was still emitting `b.url`, so an uploaded
         asset's root-relative `/api/pages/asset/…` was a broken image in every exported .md — it
         only resolved for a reader who happened to be logged into the app. */
      case 'image': {
        const src = (extra && extra.images && extra.images[b.url]) || absoluteAssetUrl(b.url || '');
        out.push(`![${b.caption || ''}](${src})`, '');
        break;
      }
      case 'bookmark': out.push(`[${b.title || b.url || ''}](${b.url || ''})`, ''); break;
      // A pointer block exports as a real markdown LINK when its target resolves — the reader of a
      // .md is usually somewhere else entirely, so "there is a child page" with no address is the
      // least useful thing it could say.
      case 'subpage': {
        const t = `${b.icon ? b.icon + ' ' : ''}${b.label || 'Untitled'}`;
        const u = pageUrl(b.page_id);
        out.push(u ? `- [${t}](${u})` : `- ${t}`);
        break;
      }
      case 'storage_file': {
        const u = storageFileUrl(b.file_id);
        out.push(u ? `- 📎 [${b.name || 'File'}](${u})` : `- 📎 ${b.name || 'File'}`);
        break;
      }
      // The workbook is a separate document (pages/sheets.py) and these exporters are synchronous
      // over the block array, so the cells are genuinely not reachable here. Emit a NAMED marker
      // rather than nothing — an export that silently drops a sheet reads as lost data.
      case 'spreadsheet': {
        // the real grid when the workbook was prefetched; the named marker only when it was not
        const wb = extra && extra.sheets && extra.sheets[b.sheet_id];
        const md = wb ? sheetMd(wb, b.title) : [];
        if (md.length) out.push(...md);
        else out.push(`- 𝚺 ${b.title || 'Spreadsheet'} *(spreadsheet — open the page to view)*`, '');
        break;
      }
      // Named, not inlined — markdown is pasted into other tools, and the artifact's markup does
      // not belong in someone's clipboard any more than it belongs in the PDF (see blockHtml).
      case 'html_artifact': {
        const dl = artifactDownloadUrl(b.artifact_id);
        const t = b.title || 'Web page';
        out.push(dl ? `- 🌐 [${t}](${dl}) *(interactive page — the link downloads the .html)*`
                    : `- 🌐 ${t} *(interactive page — open the page to view)*`, '');
        break;
      }
      /* An embed used to emit NOTHING AT ALL when it had no label — a block silently vanishing from
         an export is the worst outcome of the three (worse than a marker, worse than a broken link),
         because nothing tells the reader anything was ever there. */
      case 'embed': case 'initiative_view': {
        const t = b.label || (b.type === 'initiative_view' ? 'Initiative dashboard' : 'Linked item');
        const u = (b.kind || (b.type === 'initiative_view' ? 'initiative' : '')) === 'initiative'
          ? initiativeUrl(b.ref_id) : '';
        out.push(u ? `> [${t}](${u})` : `> ${t}`, '');
        break;
      }
      case 'table': out.push(...tableMd(b.header, b.rows), ''); break;
      case 'database': out.push(...databaseMd(b), ''); break;
      case 'table_of_contents': break;   // derived from headings — skip in export
      case 'paragraph': out.push(text.trim() ? text : ''); break;
      /* EVERY OTHER TYPE IS NAMED, NOT SWALLOWED. `paragraph` used to be the `default`, so a type
         with no case here (`synced`, `columns`, or anything added later) exported as an empty line
         and the block disappeared without a trace. `pages/render.py:337` already made exactly this
         fix for the chat-attachment renderer, and the two files are meant to agree. */
      default:
        out.push(text.trim() ? text : `*[unsupported block: ${b.type}]*`, '');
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
.pgx{max-width:var(--pgx-w,760px);margin:0 auto;padding:54px 40px 96px}
.pgx-cover{height:200px;border-radius:8px;margin:0 0 24px;background-size:cover;background-position:center;background-color:var(--x-fill)}
.pgx-head{margin:0 0 12px}
.pgx-icon{font-size:44px;line-height:1;margin-bottom:8px}
.pgx-title{font-size:34px;font-weight:600;letter-spacing:-.03em;line-height:1.2;color:var(--x-strong);margin:0}
.pgx-body{margin-top:8px}
/* MULTI-COLUMN ROWS — the side-by-side layout the user arranged in the editor.
   NOTE this comment lives INSIDE a JS template literal, so it must never use a backtick.
   The gap matches the editor's own column gutter so the proportions read the same on paper as on
   screen. min-width:0 is required on a flex child or a long word / wide table refuses to shrink and
   pushes the row past the page width. The row avoids breaking across pages where it can, and the
   columns stack on a narrow screen exactly like the editor does at its own 880px break — an .html
   file is a responsive document, not a fixed canvas. */
.pgx-row{display:flex;align-items:flex-start;gap:26px;margin:6px 0;page-break-inside:avoid;break-inside:avoid}
.pgx-col{min-width:0}
.pgx-col>*:first-child{margin-top:0}
@media (max-width:700px){.pgx-row{display:block}.pgx-col{margin-bottom:10px}}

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
/* SPREADSHEET — the workbook block rendered as its real grid. Deliberately tighter and more
   utilitarian than a content table: this is a sheet, so it reads as one. Cell styles (bold, colour,
   background, alignment) are written INLINE per cell from the workbook's own style table. */
.pgx-sheet-title{font-family:var(--x-mono);font-size:11px;letter-spacing:.04em;color:var(--x-t3);margin:14px 0 4px}
.pgx-sheet{font-size:12px}
.pgx-sheet caption.pgx-sheet-cap{caption-side:top;text-align:left;font-family:var(--x-mono);font-size:9.5px;text-transform:uppercase;letter-spacing:.1em;color:var(--x-t3);padding:0 0 5px}
.pgx-sheet td{padding:5px 9px;border:1px solid var(--x-hairline);vertical-align:top;white-space:pre-wrap}
.pgx-sheet-note{font-size:10.5px;margin-top:4px}
/* The links out of a snapshot (see the affordances helper). On screen and in the .html they are
   compact chips. ON PAPER the URL is printed underneath, because paper has no clickable anything —
   a PDF read on a screen keeps the link annotation AND shows the address, and a PDF that gets
   printed still tells the reader where to go. Never split a chip across a page break.
   NOTE: no backticks anywhere in this stylesheet — it lives inside a template literal. */
.pgx-aff{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 14px;page-break-inside:avoid;break-inside:avoid}
.pgx-aff-a{display:inline-flex;flex-direction:column;gap:1px;text-decoration:none;border:1px solid var(--x-border);border-radius:7px;padding:6px 11px;background:var(--x-fill)}
.pgx-aff-l{font-size:11.5px;font-weight:600;color:var(--x-accent)}
.pgx-aff-url{display:none;font-family:var(--x-mono);font-size:8.5px;color:var(--x-t3);word-break:break-all}
@media print{.pgx-aff-url{display:block}}
/* AI-AUTHORED WEB PAGE — rendered in its own sandboxed frame (see the html_artifact case). The
   frame reports its height, and the small listener at the end of the document applies it; the
   fallback height is what a frame gets if that message never arrives (e.g. a static document that
   fires no resize), so it is never a zero-height blank. */
.pgx-art{margin:14px 0;page-break-inside:avoid;break-inside:avoid}
.pgx-art-cap{font-family:var(--x-mono);font-size:11px;letter-spacing:.04em;color:var(--x-t3);margin-bottom:5px}
.pgx-art-f{display:block;width:100%;height:620px;border:1px solid var(--x-hairline);border-radius:8px;background:#fff}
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
/* An image block stores the URL the EDITOR renders through `pageAssetUrl` — and for an uploaded
   page asset that is a root-relative path like `/api/pages/asset/…`. Emitting it raw made the
   export look right in the print iframe (same origin) and show a BROKEN IMAGE in the downloaded
   .html, which resolves it against file://.
   So: prefer the data: URI the exporter inlined (see resolveExtras — that is what makes the file
   genuinely self-contained, as this module's header claims), else the absolute URL, and only fall
   back to the raw value for something already absolute. */
function imageHtml(b, extra) {
  if (!b.url) return '';
  const inlined = extra && extra.images && extra.images[b.url];
  const src = inlined || absoluteAssetUrl(b.url);
  const cap = b.caption ? `<figcaption class="pgx-cap">${esc(b.caption)}</figcaption>` : '';
  return `<figure class="pgx-fig"><img src="${esc(src)}" alt="${esc(b.caption || '')}"/>${cap}</figure>`;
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

/* ── THE WAY BACK OUT OF A SNAPSHOT ───────────────────────────────────────────────────────────────
   Some blocks cannot be a file. A PDF cannot run an interactive page, a `.md` cannot hold a live
   workbook, and neither can carry an uploaded file's bytes. Until now those blocks exported as a
   dead card with a decorative '›' or '↗' glyph and NO link anywhere in them — the reader could see
   that something existed and had no way to reach it. So the export carries the way BACK.

   Chrome turns an `<a href>` in THIS document into a real PDF link annotation, which is why
   `bookmarkHtml` and `tocHtml` already survive printing. §0bt's `ARTIFACT_FLATTEN` — which strips
   every href so an exported PDF cannot ship live navigation — is injected into the ARTIFACT's own
   `srcdoc` and runs inside that opaque-origin frame, so it never touches this document. The two
   coexist by construction: the artifact's own links stay dead, and this one deliberate link works.

   ⚠️ A `data:` href is NOT an option on paper. Acrobat blocks the Data URL scheme in link
   annotations, and Chrome refuses to navigate the top frame to a `data:` URL — so a PDF link must
   be `https://`. Inside the .html export the opposite is true (`download` + `data:` is exempt from
   that block and is the only thing that works offline from `file://`), which is why the two targets
   emit different controls rather than one shared one.

   A chip is dropped unless its URL actually resolves — a chat draft has no page yet, so
   `pageUrl('')` is empty and the "open the live page" chip simply does not appear. Never print a
   link that goes nowhere. */
function affordances(items, extra) {
  if (!isFile(extra)) return '';                       // never on the clipboard, never in markdown
  const live = (items || []).filter((i) => i && i.href && /^https?:\/\//i.test(i.href));
  if (!live.length) return '';
  const one = (i) => `<a class="pgx-aff-a" href="${esc(i.href)}"`
    + `${i.download ? ` download="${esc(i.download)}"` : ''} target="_blank" rel="noreferrer">`
    + `<span class="pgx-aff-l">${esc(i.label)}</span>`
    + `<span class="pgx-aff-url">${esc(i.href)}</span></a>`;
  return `<div class="pgx-aff">${live.map(one).join('')}</div>`;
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
function blockHtml(b, headings, extra) {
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
    case 'equation': {
      const l = (b.latex || '').trim();
      /* The editor renders equations with KaTeX (EquationBlock.js); exporting the raw LaTeX source
         showed the user "\\frac{a}{b}" where the page showed a fraction. `extra.math` holds the
         PRE-RENDERED MathML (see resolveExtras) — MathML is rendered natively by browsers, so it
         needs neither KaTeX's stylesheet nor its font files and the .html stays self-contained.
         Un-renderable or un-prefetched maths falls back to the source, which is still readable. */
      const mml = l && extra && extra.math && extra.math[l];
      if (mml) return `<div class="pgx-eq pgx-eq--math">${mml}</div>`;
      return `<div class="pgx-eq">${l ? esc(l) : '<span class="pgx-muted">Empty equation</span>'}</div>`;
    }
    case 'image': return imageHtml(b, extra);
    case 'bookmark': return bookmarkHtml(b);
    case 'table': return tableHtml(b);
    case 'database': return databaseHtml(b);
    case 'table_of_contents': return tocHtml(headings);
    /* A SUBPAGE IS A POINTER, so the export ships the pointer. It used to render a card with a
       decorative '›' and no href at all — the reader could see a child page existed and had no way
       to open it. */
    case 'subpage':
      return refCard(esc(b.icon || '📄'), b.label || 'Untitled', '', '›')
        + affordances([{ label: '↗ Open this page', href: pageUrl(b.page_id) }], extra);
    /* THE FILE'S BYTES ARE NOT IN THE DOCUMENT, so the link to them is. */
    case 'storage_file':
      return storageCard(b)
        + affordances([{ label: `⤓ Download ${b.name || 'the file'}`, href: storageFileUrl(b.file_id) }], extra);
    /* A SPREADSHEET IS NEVER FLATTENED INTO A FILE — in any format.
       A workbook exported as a grid of values is the worst of both worlds: it is large enough to
       dominate the document, and it is dead. No formulas, no recalculation, no sorting, bounded at
       an arbitrary 500x40, and silently stale from the moment it is written. What the reader
       actually needs from a snapshot is the way back to the live sheet, so that is all it carries.
       (`extra.sheets` is still prefetched by resolveExtras — harmless, and it keeps the markdown
       serializer, which the clipboard still uses, working unchanged.) */
    case 'spreadsheet':
      return refCard('𝚺', b.title || 'Spreadsheet', 'Spreadsheet — open the page to work with it', '')
        + affordances([{ label: '↗ Open the live spreadsheet', href: pageUrl(extra && extra.pageId) }], extra);
    /* AN HTML ARTIFACT EXPORTS AS AN INERT CARD — NEVER AS ITS MARKUP.
       `exportPagePdf` writes this string into a SAME-ORIGIN, UNSANDBOXED iframe and calls print();
       `exportPageHtml` downloads the same string as a .html file. Inlining the artifact there would
       execute its <script> at the app's own origin with full DOM / localStorage / authenticated-
       fetch access — the exact thing the sandboxed frame exists to prevent — and the downloaded
       file would be a self-contained phishing document wearing our branding, outside any CSP we
       control. The document is only ever safe inside HtmlArtifactFrame. Do not "improve" this. */
    case 'html_artifact': {
      /* THE DESIGN ITSELF, not a card — but ONLY inside a sandboxed frame.
         §0bq's rule is that the artifact's markup must never be INLINED into this document, because
         `exportPagePdf` renders this string in a SAME-ORIGIN, UNSANDBOXED iframe and `exportPageHtml`
         hands it to the user as a file: inlined <script> would run at the app's origin. A NESTED
         `sandbox="allow-scripts"` frame (no allow-same-origin) gets an OPAQUE origin — it cannot
         touch this document, its storage or its cookies — so the boundary that rule protects still
         holds while the user finally gets their page in the export. `srcdoc` carries the document
         with the same CSP meta the app applies (built in resolveExtras); nothing is fetched. */
      const doc = extra && extra.artifacts && extra.artifacts[b.artifact_id];
      /* THE HEADLINE ASK: a PDF renders the design but its buttons and links are flattened dead
         (§0bt — an exported document must not ship live navigation), and a PDF cannot run anything
         anyway. So the snapshot carries a real `https://` link annotation that hands the reader the
         working .html back. It has to be an https link: `data:` is blocked in PDF annotations by
         Acrobat and blocked for top-frame navigation by Chrome. On the .html target the same file
         is offered too, so a downloaded page is equally self-sufficient. */
      const aff = affordances([
        { label: '⤓ Download this page (.html)', href: artifactDownloadUrl(b.artifact_id) },
        { label: '↗ Open the live page', href: pageUrl(extra && extra.pageId) },
      ], extra);
      /* NOT IN A PDF. A print snapshot of a web page is a screenshot of one arbitrary scroll
         position, with every control flattened dead (see the link-flattening note) — it takes a
         whole page of paper to show something the reader cannot use. On paper the honest artifact is
         the card plus the link that hands them the working document. The .html export is a web page
         itself, so there the real thing still renders and runs. */
      if (!doc || isPdf(extra)) {
        return refCard('🌐', b.title || 'Web page',
                       'Interactive page — open it in Pages, or download it below', '') + aff;
      }
      const cap = b.title ? `<div class="pgx-art-cap">🌐 ${esc(b.title)}</div>` : '';
      return `<div class="pgx-art">${cap}<iframe class="pgx-art-f" sandbox="allow-scripts" loading="eager" title="${esc(b.title || 'Web page')}" srcdoc="${esc(doc)}"></iframe></div>${aff}`;
    }
    /* An embed points at something LIVE elsewhere in the workspace; the export ships the pointer.
       `kind` decides where — an initiative has its own detail route, anything else falls back to
       nothing rather than guessing a URL shape that may not exist. */
    case 'embed':
      return embedCard(b)
        + affordances([{
          label: '↗ Open in the workspace',
          href: (b.kind || 'initiative') === 'initiative' ? initiativeUrl(b.ref_id) : '',
        }], extra);
    /* A live KPI dashboard flattens to its title in ANY file — the counts are computed at read time.
       Saying so and linking to the real thing beats a card that silently claims nothing. */
    case 'initiative_view':
      return refCard('🎯', b.label || 'Initiative', 'Initiative dashboard · live counts', '')
        + affordances([{ label: '↗ Open the live dashboard', href: initiativeUrl(b.ref_id) }], extra);
    case 'paragraph': default:
      return (b.text || '').trim() ? `<p class="pgx-p">${text}</p>` : '<p class="pgx-p pgx-empty"></p>';
  }
}

// wrap a block's html with its depth indent + optional colour / background tint / alignment (the way
// PageEditor styles .pg-blockbody + the text island's inline colour). --blk-c is inherited by the
// content classes (which read var(--blk-c, <default>)) so a coloured heading/paragraph/etc. shows its ink.
/* ── SPREADSHEET → a real table ───────────────────────────────────────────────────────────────────
   The `spreadsheet` block stores only a `sheet_id`; the workbook itself lives in `page_sheets`
   (pages/sheets.py explains why it must not sit on the block). So the export used to emit a bare
   "open the page to view" card — the one thing the user singled out. The exporters now PREFETCH the
   workbook and hand it in via `extra.sheets`, and this turns it into the same grid the editor shows.

   The shape is Univer's own `IWorkbookData`, verified against @univerjs/core's type definitions
   rather than assumed:
     wb.sheetOrder: string[]                  – tab order
     wb.sheets[id]: { name, rowCount, columnCount, cellData, mergeData }
     cellData: { [row]: { [col]: cell } }     – NUMERIC-STRING keys, sparse
     cell:     { v, t, f, p, s }              – value · type · formula · rich text · style
     cell.s:   a key into wb.styles, or an inline style object
     style:    bl bold · it italic · ul/st decoration · cl/bg {rgb} · fs size · ht align (1|2|3)
   A formula cell carries its COMPUTED value in `v`, so exporting `v` is what the user sees — the
   formula text in `f` deliberately does not go in the cell. */
const SHEET_MAX_ROWS = 500;   // a spreadsheet can declare 1,000,000 rows; export what is USED, bounded
const SHEET_MAX_COLS = 40;

const HALIGN = { 1: 'left', 2: 'center', 3: 'right' };

function sheetCellText(c) {
  if (!c) return '';
  if (c.v !== undefined && c.v !== null && c.v !== '') return String(c.v);
  // rich text: the document body's dataStream holds the characters (\r\n are paragraph marks)
  const ds = c.p && c.p.body && c.p.body.dataStream;
  return ds ? String(ds).replace(/[\r\n]+$/, '') : '';
}
function sheetCellStyle(wb, c) {
  const s = c && c.s;
  if (!s) return '';
  const st = typeof s === 'string' ? ((wb && wb.styles) || {})[s] : s;
  if (!st || typeof st !== 'object') return '';
  const out = [];
  if (st.bl) out.push('font-weight:600');
  if (st.it) out.push('font-style:italic');
  const deco = [];
  if (st.ul && st.ul.s) deco.push('underline');
  if (st.st && st.st.s) deco.push('line-through');
  if (deco.length) out.push(`text-decoration:${deco.join(' ')}`);
  if (st.cl && st.cl.rgb) out.push(`color:${st.cl.rgb}`);
  if (st.bg && st.bg.rgb) out.push(`background:${st.bg.rgb}`);
  if (st.fs) out.push(`font-size:${Math.max(7, Math.min(36, Number(st.fs)))}px`);
  if (HALIGN[st.ht]) out.push(`text-align:${HALIGN[st.ht]}`);
  return out.join(';');
}

/* Which cells are actually used, and which are swallowed by a merge.
   Returns { rows, cols, span:Map<"r:c",{rs,cs}>, skip:Set<"r:c"> }. */
function sheetExtent(ws) {
  const cd = (ws && ws.cellData) || {};
  let maxR = -1;
  let maxC = -1;
  for (const rk of Object.keys(cd)) {
    const r = Number(rk);
    const row = cd[rk] || {};
    let rowHas = false;
    for (const ck of Object.keys(row)) {
      if (!sheetCellText(row[ck]) && !sheetCellStyle(null, row[ck])) continue;
      rowHas = true;
      if (Number(ck) > maxC) maxC = Number(ck);
    }
    if (rowHas && r > maxR) maxR = r;
  }
  const span = new Map();
  const skip = new Set();
  for (const m of (ws && ws.mergeData) || []) {
    if (!m) continue;
    const r0 = Number(m.startRow); const c0 = Number(m.startColumn);
    const r1 = Number(m.endRow); const c1 = Number(m.endColumn);
    if (![r0, c0, r1, c1].every(Number.isFinite)) continue;
    span.set(`${r0}:${c0}`, { rs: r1 - r0 + 1, cs: c1 - c0 + 1 });
    for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) if (r !== r0 || c !== c0) skip.add(`${r}:${c}`);
    if (r1 > maxR) maxR = r1;
    if (c1 > maxC) maxC = c1;
  }
  return {
    rows: Math.min(maxR + 1, SHEET_MAX_ROWS),
    cols: Math.min(maxC + 1, SHEET_MAX_COLS),
    truncated: (maxR + 1) > SHEET_MAX_ROWS || (maxC + 1) > SHEET_MAX_COLS,
    span,
    skip,
  };
}

function oneSheetHtml(wb, ws, hideCaption) {
  const ext = sheetExtent(ws);
  if (!ext.rows || !ext.cols) return '';
  const cd = ws.cellData || {};
  const body = [];
  for (let r = 0; r < ext.rows; r += 1) {
    const row = cd[String(r)] || {};
    const tds = [];
    for (let c = 0; c < ext.cols; c += 1) {
      if (ext.skip.has(`${r}:${c}`)) continue;
      const cell = row[String(c)];
      const sp = ext.span.get(`${r}:${c}`);
      const st = sheetCellStyle(wb, cell);
      const attrs = [
        sp && sp.cs > 1 ? ` colspan="${sp.cs}"` : '',
        sp && sp.rs > 1 ? ` rowspan="${sp.rs}"` : '',
        st ? ` style="${esc(st)}"` : '',
      ].join('');
      tds.push(`<td${attrs}>${esc(sheetCellText(cell))}</td>`);
    }
    body.push(`<tr>${tds.join('')}</tr>`);
  }
  // a single worksheet whose tab name just repeats the block's own title needs no caption
  const cap = (ws.name && !hideCaption) ? `<caption class="pgx-sheet-cap">${esc(ws.name)}</caption>` : '';
  const note = ext.truncated
    ? `<div class="pgx-muted pgx-sheet-note">Showing the first ${ext.rows} rows × ${ext.cols} columns.</div>`
    : '';
  return `<div class="pgx-tblwrap"><table class="pgx-tbl pgx-sheet">${cap}<tbody>${body.join('')}</tbody></table>${note}</div>`;
}

function sheetHtml(wb, title) {
  if (!wb || typeof wb !== 'object') return '';
  const sheets = wb.sheets || {};
  const order = Array.isArray(wb.sheetOrder) && wb.sheetOrder.length ? wb.sheetOrder : Object.keys(sheets);
  const list = order.map((id) => sheets[id]).filter(Boolean);
  const same = (n) => String(n || '').trim().toLowerCase() === String(title || '').trim().toLowerCase();
  const parts = list.map((ws) => oneSheetHtml(wb, ws, list.length === 1 && same(ws.name))).filter(Boolean);
  if (!parts.length) return '';
  const head = title ? `<div class="pgx-sheet-title">𝚺 ${esc(title)}</div>` : '';
  return `${head}${parts.join('')}`;
}

/* Markdown gets the same grid as a real table — one per worksheet, values only (markdown has no
   cell styling, and pretending otherwise would just add noise). */
function sheetMd(wb, title) {
  if (!wb || typeof wb !== 'object') return [];
  const sheets = wb.sheets || {};
  const order = Array.isArray(wb.sheetOrder) && wb.sheetOrder.length ? wb.sheetOrder : Object.keys(sheets);
  const out = [];
  if (title) out.push(`**𝚺 ${title}**`, '');
  for (const id of order) {
    const ws = sheets[id];
    if (!ws) continue;
    const ext = sheetExtent(ws);
    if (!ext.rows || !ext.cols) continue;
    const cd = ws.cellData || {};
    if (order.length > 1 && ws.name) out.push(`*${ws.name}*`, '');
    const grid = [];
    for (let r = 0; r < ext.rows; r += 1) {
      const row = cd[String(r)] || {};
      grid.push(Array.from({ length: ext.cols }, (_, c) => sheetCellText(row[String(c)])));
    }
    // the first row reads as the header — that is how a spreadsheet is almost always laid out
    out.push(...tableMd(grid[0], grid.slice(1)), '');
  }
  return out;
}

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
/* Group a flat block array into ROWS of COLUMNS — the SAME rule the editor renders by (PageEditor's
   render loop: "group consecutive blocks sharing a `row` id into horizontal rows; within a row,
   group by `col` into vertical COLUMNS"). The export walked the array FLAT before this, so a page
   the user had arranged side by side came back as one stacked list — the layout they built was
   simply absent from every .html, .pdf and .md they produced.
   ⚠️ This must stay in lockstep with that loop. If the two disagree the export stops looking like
   the page it came from, which is the one thing an export is for. */
export function groupRows(blocks) {
  const arr = Array.isArray(blocks) ? blocks : [];
  const rows = [];
  let cur = null;
  for (const b of arr) {
    if (!b) continue;
    const rid = b.row || null;
    if (rid && cur && cur.rid === rid) cur.items.push(b);
    else { cur = { rid: rid || `solo-${b.id || rows.length}`, items: [b] }; rows.push(cur); }
  }
  for (const row of rows) {
    const cols = [];
    const map = {};
    for (const b of row.items) {
      const key = b.col || b.id;
      if (!map[key]) { map[key] = { key, span: b.span || 1, items: [] }; cols.push(map[key]); }
      map[key].items.push(b);
    }
    row.cols = cols;
  }
  return rows;
}

/* ONE vertical run of blocks → HTML. Adjacent list items of the same type fold into a single
   <ul>/<ol>, which is why this cannot simply map over the array — and why it has to run PER COLUMN
   rather than over the whole page, or two lists sitting in different columns would merge into one. */
function blockSeqHtml(arr, headings, extra) {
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
    const html = blockHtml(b, headings, extra);
    if (html) parts.push(wrapBlock(b, html));
    i += 1;
  }
  return parts.join('\n');
}

export function blocksBodyHtml(blocks, extra) {
  const arr = blocks || [];
  const headings = collectHeadings(arr);   // the TOC is built from the WHOLE page, not per column
  const out = [];
  let run = [];   // consecutive FULL-WIDTH blocks, emitted as one sequence
  /* Full-width blocks are buffered rather than emitted row-by-row because `groupRows` gives every
     un-columned block its own row, and folding adjacent list items into a single <ul> has to see
     them TOGETHER. Emitting each row separately turned one five-item bullet list into five
     one-item lists — caught by a test, and it would have hit every ordinary page. */
  const flush = () => { if (run.length) { out.push(blockSeqHtml(run, headings, extra)); run = []; } };
  for (const row of groupRows(arr)) {
    if (row.cols.length <= 1) { run.push(...row.items); continue; }
    flush();
    // `span` is the column's width weight in the editor; carry it so a 2:1 split stays 2:1 on paper
    const cols = row.cols
      .map((c) => `<div class="pgx-col" style="flex:1 1 0">${blockSeqHtml(c.items, headings, extra)}</div>`)
      /* `flex:1` — EQUAL columns, because that is what the editor renders (PageEditor gives every
         .pg-col `flex: 1` and never reads `span`). Honouring `span` here made a span=2 block twice
         as wide in the export as it is on the page, i.e. the export stopped matching the page. */
      .join('');
    out.push(`<div class="pgx-row">${cols}</div>`);
  }
  flush();
  return out.join('\n');
}

export function blocksToHtml(blocks, { title, icon, cover } = {}, extra) {
  const body = blocksBodyHtml(blocks, extra);
  /* The exported document widens with the column count, exactly like the page (PageEditor's
     DOC_BASE_W + (maxCols-1) * DOC_COL_STEP). Pinned at one width, a 3-column layout that is
     1320px on screen was squeezed into 760px on paper — the columns survived but the proportions
     did not, which is the same failure as not exporting them at all. */
  const maxCols = groupRows(blocks || []).reduce((m, r) => Math.max(m, r.cols.length), 1);
  /* Size each artifact frame from the height it reports. Same message the app listens for, so a
     document sized by its own script is not clipped in the file or on paper. Added ONLY when there
     is an artifact, so an ordinary export stays script-free. */
  const artScript = (extra && extra.artifacts && Object.keys(extra.artifacts).length)
    ? '<script>addEventListener("message",function(e){var d=e.data;if(!d||d.__atmosArtifact!==1)return;'
      + 'var f=document.querySelectorAll(".pgx-art-f");for(var i=0;i<f.length;i++){if(f[i].contentWindow===e.source){'
      + 'f[i].style.height=Math.max(80,Math.min(4000,Number(d.height)||0))+"px";}}});<\/script>'
    : '';
  const docW = 760 + Math.max(0, maxCols - 1) * 300;
  const coverHtml = cover ? `<div class="pgx-cover" style="background-image:url('${esc(cover)}')"></div>` : '';
  /* A page icon is an emoji OR a reference (see components/pages/PageIcon.js). Printing the raw
     value would put the literal text "img:/api/pages/asset/…" at the top of the export, so an
     uploaded logo is rendered as a real <img> (absolutised, and inlined by resolveExtras when it
     could be fetched). A "logo:" workspace mark is DRAWN by a React component we cannot run here,
     so it is omitted rather than printed as its id — an absent icon reads better than a stray token. */
  let iconHtml = '';
  if (icon && icon.startsWith('img:')) {
    const raw = icon.slice(4);
    const src = (extra && extra.images && extra.images[raw]) || absoluteAssetUrl(raw);
    iconHtml = `<div class="pgx-icon"><img src="${esc(src)}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:8px;display:block"/></div>`;
  } else if (icon && !icon.startsWith('logo:')) {
    iconHtml = `<div class="pgx-icon">${esc(icon)}</div>`;
  }
  const head = `<header class="pgx-head">${iconHtml}<div class="pgx-title">${esc(title || 'Untitled')}</div></header>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title || 'Page')}</title><style>${PRINT_CSS}</style></head><body><article class="pgx" style="--pgx-w:${docW}px">${coverHtml}${head}<div class="pgx-body">${body}</div></article>${artScript}</body></html>`;
}

/* ── resolving what the blocks only REFERENCE ─────────────────────────────────────────────────────
   The serializers above are deliberately SYNCHRONOUS and pure — the block clipboard has to build
   both flavors inside a user gesture, so it cannot await anything. But some blocks store only a
   reference, and a faithful export has to go and get the thing. So the fetching happens HERE, once,
   before serializing, and is handed to the serializer as `extra`.

   Today that is spreadsheets (`sheet_id` → the workbook in page_sheets). Anything that needs the
   same treatment later belongs in this one function rather than deeper in the renderer.
   Never throws: a workbook that cannot be loaded simply isn't in the map, and that block falls back
   to the card it rendered before — a slow or failed fetch must not lose the user their export. */
const IMG_INLINE_MAX_BYTES = 4 * 1024 * 1024;   // per image; beyond this the URL is kept
const IMG_INLINE_MAX_COUNT = 40;                // a photo essay should not become a 200 MB file

/* PRINT/PDF ONLY — flatten the artifact into a SNAPSHOT.
   Chrome turns every <a href> into a CLICKABLE LINK ANNOTATION in the produced PDF (measured: a
   /URI action pointing at the artifact's own link), so an exported "document" shipped with live
   navigation inside it. `pointer-events` does NOT stop that — the annotation comes from the href —
   so the href has to go.
   Removing it naively would also change how the link LOOKS, because :link / :any-link selectors
   stop matching. So the computed colour and decoration are copied INLINE first: the page renders
   pixel-identically and simply is not clickable any more.
   Runs on a ladder AND on beforeprint (which fires inside the frame when the parent prints), so it
   still catches links the artifact's own script added after load. Scripts stay ENABLED — many
   artifacts build their layout in JS, and disabling them would export a blank page. */
const ARTIFACT_FLATTEN = '<style>@media print{*{cursor:default!important}}</style>'
  + '<scr' + 'ipt>(function(){'
  + 'function flat(){try{'
  + 'var a=document.querySelectorAll("a[href]");'
  + 'for(var i=0;i<a.length;i++){var el=a[i];try{var cs=getComputedStyle(el);'
  + 'el.style.color=cs.color;el.style.textDecoration=cs.textDecoration;el.style.cursor="default";}catch(e){}'
  + 'el.removeAttribute("href");el.removeAttribute("target");}'
  + '}catch(e){}}'
  + 'addEventListener("load",flat);addEventListener("beforeprint",flat);'
  + '[0,100,300,600].forEach(function(t){setTimeout(flat,t);});'
  + '})();</scr' + 'ipt>';

/* Appended just before </body> so it is the LAST thing to run — same placement the height reporter
   uses, and for the same reason. */
function flattenArtifact(doc) {
  const d = String(doc || '');
  const m = d.match(/<\/body\s*>/i);
  return m ? d.slice(0, m.index) + ARTIFACT_FLATTEN + d.slice(m.index) : d + ARTIFACT_FLATTEN;
}

// the asset URL behind an "img:" page icon, so it can be inlined with the rest of the pictures
const iconAssetUrl = (meta) => {
  const ic = (meta && meta.icon) || '';
  return typeof ic === 'string' && ic.startsWith('img:') ? ic.slice(4) : '';
};

async function resolveExtras(blocks, iconUrl = '', { staticArtifacts = false, target = '', pageId = '' } = {}) {
  const ids = [...new Set((blocks || [])
    .filter((b) => b && b.type === 'spreadsheet' && b.sheet_id)
    .map((b) => String(b.sheet_id)))];
  const imgs = [...new Set((blocks || [])
    .filter((b) => b && b.type === 'image' && b.url && !/^data:/i.test(String(b.url)))
    .map((b) => String(b.url))
    // the PAGE ICON is an image too when it is an uploaded logo — inline it like any other
    .concat(iconUrl && !/^data:/i.test(iconUrl) ? [iconUrl] : []))];
  const arts = [...new Set((blocks || [])
    .filter((b) => b && b.type === 'html_artifact' && b.artifact_id)
    .map((b) => String(b.artifact_id)))];
  const eqs = [...new Set((blocks || [])
    .filter((b) => b && b.type === 'equation' && String(b.latex || '').trim())
    .map((b) => String(b.latex).trim()))];
  if (!ids.length && !imgs.length && !eqs.length && !arts.length) return {};
  const sheets = {};
  const images = {};
  const math = {};
  const artifacts = {};
  try {
    const { getSheet } = await import('@/lib/pagesApi');
    await Promise.all(ids.map(async (id) => {
      try {
        const s = await getSheet(id);
        if (s && s.workbook && typeof s.workbook === 'object') sheets[id] = s.workbook;
      } catch { /* this one sheet stays a card */ }
    }));
  } catch { /* pagesApi unavailable → every sheet stays a card */ }
  /* Inline each image as a data: URI so the downloaded .html carries its own pictures — otherwise
     the file only renders while the reader happens to be logged into this workspace, which is not
     what "export" means. Bounded per image and fail-soft: anything too big, cross-origin, or simply
     unreachable keeps its absolute URL instead. */
  await Promise.all(imgs.slice(0, IMG_INLINE_MAX_COUNT).map(async (u) => {
    try {
      const res = await fetch(absoluteAssetUrl(u), { credentials: 'include' });
      if (!res.ok) return;
      const blob = await res.blob();
      if (!blob || blob.size > IMG_INLINE_MAX_BYTES || !/^image\//.test(blob.type || '')) return;
      images[u] = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = reject;
        fr.readAsDataURL(blob);
      });
    } catch { /* this one image keeps its URL */ }
  }));
  /* Typeset the maths to MathML. Imported dynamically so KaTeX never lands in the bundle of the
     SYNCHRONOUS clipboard path, which imports this module too. */
  if (eqs.length) {
    try {
      const katex = (await import('katex')).default;
      for (const l of eqs) {
        try { math[l] = katex.renderToString(l, { output: 'mathml', displayMode: true, throwOnError: false }); }
        catch { /* this one equation exports as its source */ }
      }
    } catch { /* katex unavailable → every equation exports as its source */ }
  }
  /* AI-authored web pages. The document is fetched and wrapped in the SAME policy the app renders it
     under (buildArtifactSrcDoc → the CSP meta + the height reporter), so the export embeds exactly
     what the page shows. See the html_artifact case in blockHtml for why this is safe. */
  if (arts.length) {
    try {
      const [{ getHtmlArtifact }, { buildArtifactSrcDoc }] = await Promise.all([
        import('@/lib/chatFiles'),
        import('@/components/common/HtmlArtifactFrame'),
      ]);
      await Promise.all(arts.map(async (aid) => {
        try {
          const a = await getHtmlArtifact(aid);
          if (a && a.html) {
            const built = buildArtifactSrcDoc(a.html);
            artifacts[aid] = staticArtifacts ? flattenArtifact(built) : built;
          }
        } catch { /* this one stays a card */ }
      }));
    } catch { /* unavailable → every artifact stays a card */ }
  }
  /* `target` + `pageId` ride out on the extras object rather than as new parameters, so
     `blocksToHtml`/`blocksBodyHtml`/`blockHtml` keep their signatures and the clipboard's
     positional `blocksBodyHtml(clean)` call is untouched — it passes no extras at all, which is
     exactly why an export-only affordance can never reach the clipboard. */
  return { sheets, images, math, artifacts, target, pageId: pageId || '' };
}

// ── downloads / print ─────────────────────────────────────────────────────────────
// All three are ASYNC because of resolveExtras above. Callers that do not await still work — the
// download/print fires when the data lands — but awaiting lets a caller show progress.
export async function exportPageMarkdown(blocks, meta) {
  // No `target` — markdown is plain text, so it can carry a link but not an affordance BAR.
  const extra = await resolveExtras(blocks, iconAssetUrl(meta), { pageId: meta && meta.pageId });
  downloadBlob(`${slug(meta && meta.title)}.md`, blocksToMarkdown(blocks, meta || {}, extra), 'text/markdown;charset=utf-8');
}
export async function exportPageHtml(blocks, meta) {
  const extra = await resolveExtras(blocks, iconAssetUrl(meta), { target: 'html', pageId: meta && meta.pageId });
  downloadBlob(`${slug(meta && meta.title)}.html`, blocksToHtml(blocks, meta || {}, extra), 'text/html;charset=utf-8');
}
// PDF = Notion's "Print → Save as PDF": render the EXACT SAME blocksToHtml() document (whose embedded
// @media-print rules give A4/Letter @page margins, print-color-adjust:exact and page-break avoidance) in a
// hidden iframe and print it. HTML file == PDF == on-screen page, because all three share one HTML string.
export async function exportPagePdf(blocks, meta) {
  try {
    // PDF is a printed SNAPSHOT, so the artifact is flattened; the .html download is a web
    // page and deliberately stays interactive.
    const extra = await resolveExtras(blocks, iconAssetUrl(meta),
                                      { staticArtifacts: true, target: 'pdf', pageId: meta && meta.pageId });
    const html = blocksToHtml(blocks, meta || {}, extra);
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
