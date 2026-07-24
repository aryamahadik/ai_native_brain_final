'use client';
/* ============================================================================
   RichText — a small, dependency-free WYSIWYG editor for the Act ticket's prose
   sections (OVERVIEW · DESCRIPTION · ACCEPTANCE CRITERIA · and the per-workflow
   notes section). Toolbar: text size (H1/H2/H3/Normal) · bold · italic ·
   strikethrough · inline code · bullet + numbered lists · quote · link · TABLE ·
   clear formatting. ⌘B / ⌘I work too.

   WHY MARKDOWN ON THE WIRE — this is the load-bearing decision. The ticket's
   `description` is already markdown EVERYWHERE else in the system: the board
   card's `cardDesc()` strips markdown to build its snippet, the backend appends
   its code-analysis receipt to the same string as markdown between HTML
   comment markers, and the AI regenerate path writes markdown. If this editor
   emitted HTML, every one of those would start rendering tags as text. So the
   editor is WYSIWYG for the human and the VALUE it emits is still markdown —
   nothing downstream changes, and the field stays hand-editable elsewhere.

     • `value`      → a markdown string (the exact string the textarea held)
     • `onChange`   → fires per keystroke with markdown
     • `onBlur`     → commit (the same contract the old <textarea> had)

   CARET SAFETY: the contentEditable's innerHTML is written ONLY when `value`
   changed OUTSIDE this editor (a different task, an AI regenerate). Echoing our
   own markdown back through mdToHtml on every keystroke would rebuild the DOM
   under the cursor and send the caret to the top on every character.
   ========================================================================== */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMenu } from '@/components/atmos-ui';

/* ── markdown → html ──────────────────────────────────────────────────────── */
/* `"` and `'` MUST be escaped, not just the angle brackets: the output is assigned via
   innerHTML and one of the substitutions below interpolates a captured URL into an
   href="…" attribute — an unescaped quote there closes the attribute and lets the rest of
   the link text become live markup (onmouseover=…). This field is written by teammates AND
   by the LLM overview/code-analysis paths, so the input is not trusted. */
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* Only ever emit a navigable scheme. `javascript:` / `data:` in an href execute on click,
   and markdown is a user-supplied string. Anything else becomes an inert '#'. */
const SAFE_URL = /^(?:https?:\/\/|mailto:|tel:|\/|#|\.\.?\/)/i;
const safeHref = (u) => (SAFE_URL.test(String(u || '').trim()) ? String(u).trim() : '#');

// A private-use sentinel: code spans are lifted out before the emphasis passes so their
// contents are never re-formatted, then put back. It must be a character that cannot occur
// in real prose — an ordinary marker like " 0 " would match a number the user typed.
const SENT = '\uE000';

function inlineMd(s) {
  const codes = [];
  let t = String(s == null ? '' : s).replace(/`([^`\n]+)`/g, (_m, c) => {
    codes.push(c); return `${SENT}${codes.length - 1}${SENT}`;
  });
  t = esc(t);
  t = t
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\n]+)_(?![_\w])/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, txt, url) => `<a href="${esc(safeHref(url))}">${txt}</a>`);
  return t.replace(new RegExp(`${SENT}(\\d+)${SENT}`, 'g'), (_m, i) => `<code>${esc(codes[Number(i)])}</code>`);
}

const BLOCK_START = /^(#{1,3}\s|>\s?|\s*[-*+]\s|\s*\d+[.)]\s|```|\s*\|)/;
const BULLET_RX = /^(\s*)[-*+]\s+(.*)$/;
const NUMBER_RX = /^(\s*)\d+[.)]\s+(.*)$/;
const isTableSep = (l) => !!l && /^\s*\|?[\s:|-]+$/.test(l) && l.includes('-') && l.includes('|');
const indentOf = (s) => String(s || '').replace(/\t/g, '  ').length;

/* Split a GFM table row on its UNESCAPED pipes. A naive `.split('|')` tears `x \| y` into two
   cells and permanently loses the character — and htmlToMd deliberately writes `\|` when a cell
   contains one, so the round trip would corrupt the table on every save. */
function rowCells(row) {
  const s = String(row == null ? '' : row).trim().replace(/^\|/, '');
  const out = [];
  let cur = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') { cur += '|'; i += 1; continue; }
    if (ch === '|') { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());          // a row ends with the "|" terminator → empty tail
  else if (!out.length) out.push('');
  return out;
}

/* Nested lists: markdown indents them, HTML nests them. Flattening here would silently destroy
   a sub-bulleted acceptance-criteria list the first time someone typed a character in it. */
function buildList(items, start, indent, ordered) {
  let html = ordered ? '<ol>' : '<ul>';
  let i = start;
  while (i < items.length && items[i].indent >= indent) {
    if (items[i].indent > indent) {
      const [sub, next] = buildList(items, i, items[i].indent, ordered);
      html = html.endsWith('</li>') ? `${html.slice(0, -5)}${sub}</li>` : html + sub;
      i = next;
      continue;
    }
    html += `<li>${inlineMd(items[i].text)}</li>`;
    i += 1;
  }
  return [`${html}${ordered ? '</ol>' : '</ul>'}`, i];
}

export function mdToHtml(md) {
  const src = String(md || '').replace(/\r\n?/g, '\n');
  if (!src.trim()) return '';
  const L = src.split('\n');
  const out = [];
  let i = 0;
  while (i < L.length) {
    const line = L[i];
    const fence = /^```(\w[\w+-]*)?/.exec(line);
    if (fence) {                                               // fenced code (keeps its language)
      const lang = fence[1] || '';
      const buf = []; i += 1;
      while (i < L.length && !/^```/.test(L[i])) { buf.push(L[i]); i += 1; }
      i += 1;
      out.push(`<pre${lang ? ` data-lang="${esc(lang)}"` : ''}>${esc(buf.join('\n')) || '<br>'}</pre>`);
      continue;
    }
    if (/^\s*\|/.test(line) && isTableSep(L[i + 1])) {          // GFM table
      const head = rowCells(line); i += 2;
      const body = [];
      while (i < L.length && /^\s*\|/.test(L[i])) { body.push(rowCells(L[i])); i += 1; }
      out.push(`<table><thead><tr>${head.map((h) => `<th>${inlineMd(h)}</th>`).join('')}</tr></thead>`
        + `<tbody>${body.map((r) => `<tr>${head.map((_c, k) => `<td>${inlineMd(r[k] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);                   // heading
    if (h) { out.push(`<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`); i += 1; continue; }
    if (/^>\s?/.test(line)) {                                   // quote
      const buf = [];
      while (i < L.length && /^>\s?/.test(L[i])) { buf.push(L[i].replace(/^>\s?/, '')); i += 1; }
      out.push(`<blockquote>${buf.map(inlineMd).join('<br>')}</blockquote>`);
      continue;
    }
    const bullet = BULLET_RX.test(line);
    if (bullet || NUMBER_RX.test(line)) {                       // list (nested-aware)
      const RX = bullet ? BULLET_RX : NUMBER_RX;
      const items = [];
      while (i < L.length) {
        const m = RX.exec(L[i]);
        if (!m) break;
        items.push({ indent: indentOf(m[1]), text: m[2] });
        i += 1;
      }
      out.push(buildList(items, 0, items[0].indent, !bullet)[0]);
      continue;
    }
    if (!line.trim()) { i += 1; continue; }
    const buf = [];                                             // paragraph
    while (i < L.length && L[i].trim() && !BLOCK_START.test(L[i])) { buf.push(L[i]); i += 1; }
    // PROGRESS GUARANTEE: a line can match BLOCK_START and still be consumed by no branch above
    // (e.g. a bare "|x", or a table whose separator row was clipped off by the backend's length
    // cap). Without this, `i` never advances and the whole tab locks up in an infinite loop the
    // next time the ticket is opened. Treat such a line as literal paragraph text and move on.
    if (!buf.length) { out.push(`<p>${inlineMd(L[i])}</p>`); i += 1; continue; }
    out.push(`<p>${buf.map(inlineMd).join('<br>')}</p>`);
  }
  return out.join('');
}

/* ── html → markdown ──────────────────────────────────────────────────────── */
// execCommand emits <b>/<i> when styleWithCSS is off, but a paste or an older engine can still
// produce styled spans — both shapes have to round-trip or formatting silently disappears on save.
const BOLD_RX = /font-weight\s*:\s*(bold|bolder|[6-9]00)/i;
const ITAL_RX = /font-style\s*:\s*italic/i;
const STRIKE_RX = /line-through/i;
const NBSP = /\u00a0/g;
const INLINE_TAGS = new Set(['b', 'i', 'em', 'strong', 'a', 'code', 'span', 'del', 's', 'u', 'br', 'font', 'mark', 'sub', 'sup']);
const isList = (n) => n && n.nodeType === 1 && (n.nodeName === 'UL' || n.nodeName === 'OL');

function inlineOf(node) {
  let s = '';
  node.childNodes.forEach((n) => {
    if (n.nodeType === 3) { s += (n.nodeValue || '').replace(NBSP, ' '); return; }
    if (n.nodeType !== 1) return;
    const tag = n.nodeName.toLowerCase();
    if (tag === 'br') { s += '\n'; return; }
    const style = (n.getAttribute && n.getAttribute('style')) || '';
    let inner = inlineOf(n);
    if (tag === 'code') { s += inner.trim() ? `\`${inner}\`` : inner; return; }
    if (tag === 'a') {
      const href = (n.getAttribute('href') || '').trim();
      s += href && href !== '#' ? `[${inner || href}](${href})` : inner;
      return;
    }
    // wrap OUTSIDE-IN so nested emphasis survives (**_x_**); a plain span passes straight through
    if (tag === 'del' || tag === 's' || tag === 'strike' || STRIKE_RX.test(style)) inner = inner.trim() ? `~~${inner}~~` : inner;
    if (tag === 'em' || tag === 'i' || ITAL_RX.test(style)) inner = inner.trim() ? `*${inner}*` : inner;
    if (tag === 'strong' || tag === 'b' || BOLD_RX.test(style)) inner = inner.trim() ? `**${inner}**` : inner;
    s += inner;
  });
  return s;
}

const oneLine = (el) => inlineOf(el).replace(/\n+/g, ' ').trim();

/* An <li>'s OWN text, excluding any list nested inside it (which is emitted separately, indented). */
function liText(li) {
  const clone = li.cloneNode(true);
  Array.from(clone.children).filter(isList).forEach((c) => clone.removeChild(c));
  return oneLine(clone);
}

function listToMd(el, out, depth) {
  const ordered = el.nodeName.toLowerCase() === 'ol';
  const pad = '  '.repeat(depth);
  let k = 1;
  Array.from(el.children).forEach((li) => {
    if (li.nodeName.toLowerCase() !== 'li') return;
    out.push(`${pad}${ordered ? `${k}.` : '-'} ${liText(li)}`);
    k += 1;
    Array.from(li.children).filter(isList).forEach((sub) => listToMd(sub, out, depth + 1));
  });
}

function blockOf(el, out) {
  const tag = el.nodeName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) {
    out.push(`${'#'.repeat(Math.min(3, Number(tag[1]) || 1))} ${oneLine(el)}`, '');
    return;
  }
  if (tag === 'ul' || tag === 'ol') { listToMd(el, out, 0); out.push(''); return; }
  if (tag === 'blockquote') {
    inlineOf(el).split('\n').forEach((l) => out.push(`> ${l}`));
    out.push('');
    return;
  }
  if (tag === 'pre') {
    const lang = (el.getAttribute && el.getAttribute('data-lang')) || '';
    out.push(`\`\`\`${lang}`, ...(el.textContent || '').split('\n'), '```', '');
    return;
  }
  if (tag === 'table') {
    const rows = Array.from(el.querySelectorAll('tr'));
    if (!rows.length) return;
    // a literal pipe inside a cell would end the column — escape it, exactly as GFM requires
    const cellsOf = (tr) => Array.from(tr.children).map((c) => oneLine(c).replace(/\|/g, '\\|'));
    const head = cellsOf(rows[0]);
    out.push(`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`);
    rows.slice(1).forEach((tr) => {
      const c = cellsOf(tr);
      out.push(`| ${head.map((_h, k) => c[k] || '').join(' | ')} |`);
    });
    out.push('');
    return;
  }
  if (tag === 'hr') { out.push('---', ''); return; }
  const lines = inlineOf(el).split('\n');            // p / div / anything else → a paragraph run
  if (lines.length === 1 && !lines[0].trim()) { out.push(''); return; }
  out.push(...lines, '');
}

export function htmlToMd(root) {
  if (!root) return '';
  const out = [];
  let run = '';                                       // top-level inline nodes accumulate into one paragraph
  const flush = () => { const t = run.trim(); run = ''; if (t) out.push(t, ''); };
  root.childNodes.forEach((n) => {
    if (n.nodeType === 3) { run += (n.nodeValue || '').replace(NBSP, ' '); return; }
    if (n.nodeType !== 1) return;
    const tag = n.nodeName.toLowerCase();
    if (INLINE_TAGS.has(tag)) {
      if (tag === 'br') { run += '\n'; return; }
      const holder = root.ownerDocument.createElement('div');
      holder.appendChild(n.cloneNode(true));
      run += inlineOf(holder);
      return;
    }
    flush();
    blockOf(n, out);
  });
  flush();
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/* ── toolbar glyphs ───────────────────────────────────────────────────────────
   Deliberately LOCAL, not `<Icon name="bold">`: the shared ATMOS_ICONS registry has no
   bold/italic/list/table/quote entries, and an unknown name there silently renders "⋯"
   (Icon.js falls back to `dots`), so every button would have looked identical. */
const Svg = ({ children, w = 15 }) => (
  <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const GLYPH = {
  bold: <span className="rte-g rte-g--b">B</span>,
  italic: <span className="rte-g rte-g--i">I</span>,
  strike: <span className="rte-g rte-g--s">S</span>,
  code: <span className="rte-g rte-g--c">{'</>'}</span>,
  ul: <Svg><line x1="9" y1="6" x2="20" y2="6" /><line x1="9" y1="12" x2="20" y2="12" /><line x1="9" y1="18" x2="20" y2="18" /><circle cx="4.5" cy="6" r="1.4" fill="currentColor" stroke="none" /><circle cx="4.5" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="4.5" cy="18" r="1.4" fill="currentColor" stroke="none" /></Svg>,
  ol: <Svg><line x1="10" y1="6" x2="20" y2="6" /><line x1="10" y1="12" x2="20" y2="12" /><line x1="10" y1="18" x2="20" y2="18" /><path d="M4 8V4l-1 .8" /><path d="M3 12.6c.9-.9 2-.4 2 .4 0 .9-2 1.6-2 3H5.4" /><path d="M3 16.6h2l-1.2 1.4A1 1 0 1 1 3 19.4" /></Svg>,
  quote: <Svg><path d="M8 7H5a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h1v1a2 2 0 0 1-2 2" /><path d="M19 7h-3a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h1v1a2 2 0 0 1-2 2" /></Svg>,
  link: <Svg><path d="M10 13a5 5 0 0 0 7.1 0l2.4-2.4a5 5 0 0 0-7.1-7.1L11 4.9" /><path d="M14 11a5 5 0 0 0-7.1 0l-2.4 2.4a5 5 0 0 0 7.1 7.1L13 19.1" /></Svg>,
  table: <Svg><rect x="3" y="4.5" width="18" height="15" rx="1.5" /><line x1="3" y1="9.5" x2="21" y2="9.5" /><line x1="3" y1="14.5" x2="21" y2="14.5" /><line x1="9" y1="4.5" x2="9" y2="19.5" /><line x1="15" y1="4.5" x2="15" y2="19.5" /></Svg>,
  clear: <Svg><path d="M4 7V5h13v2" /><path d="M9.5 5 7 19" /><path d="M5 16h6" /><line x1="15" y1="14" x2="21" y2="20" /><line x1="21" y1="14" x2="15" y2="20" /></Svg>,
  size: <span className="rte-g rte-g--aa">Aa</span>,
  caret: <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>,
};

/* MODULE SCOPE on purpose: declared inside the component, React would see a NEW component type on
   every keystroke and replace all nine toolbar DOM nodes — a re-render landing between mousedown
   and mouseup then swallows the click. */
function Btn({ g, title, on }) {
  return (
    <button type="button" className="rte-b" title={title} aria-label={title} tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()} onClick={on}>{GLYPH[g]}</button>
  );
}

const SIZES = [
  { id: 'p', label: 'Normal text', block: 'p' },
  { id: 'h1', label: 'Heading 1', block: 'h1' },
  { id: 'h2', label: 'Heading 2', block: 'h2' },
  { id: 'h3', label: 'Heading 3', block: 'h3' },
];

export default function RichText({ value, onChange, onBlur, placeholder, disabled, minHeight }) {
  const ref = useRef(null);
  const lastMd = useRef(null);                 // the markdown this editor last emitted
  const savedRange = useRef(null);             // the selection, kept alive across a menu/dialog
  const [empty, setEmpty] = useState(!String(value || '').trim());
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const openMenu = useMenu();

  // Write the DOM only for an EXTERNAL value change (task switch, AI regenerate) — see the header.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const v = String(value || '');
    if (lastMd.current !== null && v === lastMd.current) return;
    lastMd.current = v;
    el.innerHTML = mdToHtml(v);
    setEmpty(!v.trim());
  }, [value]);

  const emit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const md = htmlToMd(el);
    lastMd.current = md;
    setEmpty(!el.textContent.trim() && !el.querySelector('table, img, hr'));
    onChange && onChange(md);
  }, [onChange]);

  /* A floating Menu (and the link row) UNMOUNTS the trigger and takes focus, which collapses the
     selection — `formatBlock` would then retarget the FIRST block instead of the one the caret was
     in. Direct toolbar buttons dodge this with preventDefault on mousedown; anything that opens a
     surface has to save the Range and put it back. */
  const saveRange = () => {
    const sel = window.getSelection();
    const el = ref.current;
    if (!sel || !sel.rangeCount || !el) { savedRange.current = null; return; }
    const r = sel.getRangeAt(0);
    savedRange.current = el.contains(r.commonAncestorContainer) ? r.cloneRange() : null;
  };
  const restoreRange = () => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const r = savedRange.current;
    if (!r) return;
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(r);
  };

  const exec = (cmd, arg) => {
    restoreRange();
    // tags (<b>/<i>) round-trip to markdown far more reliably than styled spans
    try { document.execCommand('styleWithCSS', false, false); } catch { /* older engines */ }
    try { document.execCommand(cmd, false, arg); } catch { /* unsupported */ }
    emit();
  };
  const setBlock = (block) => exec('formatBlock', block);

  const insertHtml = (html) => {
    restoreRange();
    try { document.execCommand('insertHTML', false, html); }
    catch { if (ref.current) ref.current.insertAdjacentHTML('beforeend', html); }
    emit();
  };

  const wrapCode = () => {
    saveRange();
    const sel = window.getSelection();
    const text = sel && !sel.isCollapsed ? String(sel) : 'code';
    insertHtml(`<code>${esc(text)}</code>&nbsp;`);
  };

  const insertTable = (rows = 3, cols = 3) => {
    saveRange();
    const th = Array.from({ length: cols }, (_v, i) => `<th>Column ${i + 1}</th>`).join('');
    const tds = Array.from({ length: cols }, () => '<td><br></td>').join('');
    const body = Array.from({ length: Math.max(1, rows - 1) }, () => `<tr>${tds}</tr>`).join('');
    insertHtml(`<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table><p><br></p>`);
  };

  /* An IN-APP link row, not window.prompt — a native dialog breaks the visual language and, once
     the browser's "prevent additional dialogs" box is ticked, the button silently does nothing. */
  const openLink = () => { saveRange(); setLinkUrl(''); setLinkOpen(true); };
  const applyLink = () => {
    const url = safeHref(linkUrl);
    setLinkOpen(false);
    if (!linkUrl.trim() || url === '#') { setLinkUrl(''); return; }
    const r = savedRange.current;
    const collapsed = !r || r.collapsed;
    if (collapsed) insertHtml(`<a href="${esc(url)}">${esc(linkUrl.trim())}</a>&nbsp;`);
    else exec('createLink', url);
    setLinkUrl('');
  };

  const sizeMenu = (el) => {
    saveRange();
    openMenu(el, SIZES.map((s) => ({ label: s.label, onClick: () => setBlock(s.block) })));
  };

  const key = (e) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'b') { e.preventDefault(); saveRange(); exec('bold'); }
    else if (k === 'i') { e.preventDefault(); saveRange(); exec('italic'); }
  };

  // Paste as PLAIN text — a paste from Word/Notion otherwise drags a whole stylesheet into the field.
  const paste = (e) => {
    const t = (e.clipboardData || window.clipboardData).getData('text/plain');
    if (t == null) return;
    e.preventDefault();
    saveRange();
    insertHtml(esc(t).replace(/\n/g, '<br>'));
  };

  const tool = (fn) => () => { saveRange(); fn(); };

  return (
    <div className={`rte${disabled ? ' rte--ro' : ''}`}>
      {!disabled && (
        <div className="rte-bar" role="toolbar" aria-label="Text formatting">
          <button type="button" className="rte-b rte-b--wide" title="Text size" aria-label="Text size" tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()} onClick={(e) => sizeMenu(e.currentTarget)}>
            {GLYPH.size}{GLYPH.caret}
          </button>
          <span className="rte-sep" />
          <Btn g="bold" title="Bold  (⌘B)" on={tool(() => exec('bold'))} />
          <Btn g="italic" title="Italic  (⌘I)" on={tool(() => exec('italic'))} />
          <Btn g="strike" title="Strikethrough" on={tool(() => exec('strikeThrough'))} />
          <Btn g="code" title="Inline code" on={wrapCode} />
          <span className="rte-sep" />
          <Btn g="ul" title="Bulleted list" on={tool(() => exec('insertUnorderedList'))} />
          <Btn g="ol" title="Numbered list" on={tool(() => exec('insertOrderedList'))} />
          <Btn g="quote" title="Quote" on={tool(() => setBlock('blockquote'))} />
          <span className="rte-sep" />
          <Btn g="link" title="Insert link" on={openLink} />
          <Btn g="table" title="Insert table" on={() => insertTable(3, 3)} />
          <Btn g="clear" title="Clear formatting" on={tool(() => exec('removeFormat'))} />
        </div>
      )}
      {linkOpen && (
        <div className="rte-link" onMouseDown={(e) => e.preventDefault()}>
          <input
            className="rte-link__in" autoFocus value={linkUrl} placeholder="https://…"
            aria-label="Link URL" spellCheck={false}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); applyLink(); }
              if (e.key === 'Escape') { e.preventDefault(); setLinkOpen(false); setLinkUrl(''); }
            }}
          />
          <button type="button" className="rte-link__b" onClick={applyLink}>Add</button>
          <button type="button" className="rte-link__b rte-link__b--ghost"
            onClick={() => { setLinkOpen(false); setLinkUrl(''); }}>Cancel</button>
        </div>
      )}
      <div
        ref={ref}
        className={`rte-body${empty ? ' is-empty' : ''}`}
        style={minHeight ? { minHeight } : undefined}
        contentEditable={!disabled}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={placeholder || 'Rich text'}
        data-ph={placeholder || ''}
        spellCheck
        onInput={emit}
        onBlur={onBlur}
        onKeyUp={saveRange}
        onMouseUp={saveRange}
        onKeyDown={key}
        onPaste={paste}
      />
    </div>
  );
}
