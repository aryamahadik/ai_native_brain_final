'use client';

/*
  blockClipboard — the Pages BLOCK clipboard: whole blocks in, whole blocks out.

  Copying a block has to satisfy three different consumers at once, so a copy writes THREE things:

    text/plain  markdown (blocksToMarkdown) — what a terminal, a code editor or Slack receives.
    text/html   the page's real HTML (blocksBodyHtml) — semantic <h1>/<ul>/<blockquote>/<pre>/<table>
                with only inline styles, which is what survives a paste into Word / Gmail / Docs.
    the payload the EXACT block JSON, base64'd into a `data-atmos-page-blocks` attribute on the
                html flavor's wrapper. Markdown is lossy for real block types (a toggle exports as
                "- x" and a callout as "> 💡 x" — pageExport.js:145/147 — both of which re-parse as
                something else), so without this a copy→paste inside the app would quietly downgrade
                the block. Smuggling it in the html flavor is the only way to carry structured data
                through a SYSTEM clipboard that only speaks a handful of MIME types.

  PASTE reads them in that order of fidelity: our payload → exact blocks; otherwise the plain text is
  parsed as markdown (mirroring the server's initiatives/files.py::markdown_to_blocks, so a page
  built by pasting looks like one built by importing). Foreign HTML is deliberately NOT parsed —
  text/plain is predictable and every source provides it.

  WHAT A PASTE MAY NOT CARRY OVER — each of these is a real failure, not a nicety:
    id            a duplicate block id is silently destructive: collab's Room.blocks() keeps the
                  FIRST of a duplicate pair and drops the later one (pages/collab.py:167-186), so the
                  paste vanishes on the next materialize; it also collides as a React key, overwrites
                  the blockEls entry, and makes the copy inherit the original's comments.
    row/col/span  a block carrying a column identity it is no longer adjacent to splits that row into
                  two groups with the SAME React key (PageEditor renders key={row.rid}), and
                  normalizeSpans cannot fix it because it counts columns across the whole array.
    ai            'page_summary' shifts summaryEnd(); 'page_actions' re-arms the page-AI "delete my
                  previous section and every consecutive to_do after it" pass onto foreign content.
    collapsed     a pasted collapsed toggle HIDES every following block deeper than it.
    sheet_id      a REFERENCE to a page_sheets row. Two blocks on one workbook both mount with the
                  same rev, the second autosave comes back {conflict:true}, and that block parks
                  permanently on "Changed elsewhere — reload the page". The caller resolves this
                  (PageEditor clones the workbook); this module only guarantees it is never shared.
    artifact_id   the same, for a page_html_artifacts row. These are PAGE-SCOPED and cascade-deleted
                  with their page (html_artifacts.delete_for_pages), so a block pasted into another
                  page and left pointing at the SOURCE page's row renders an empty frame the moment
                  that page is deleted — and an edit to either writes through to both.
                  `store.duplicate_page` already remaps it for exactly this reason
                  (html_artifacts.clone_for_page); a copy/paste has to do the same.

  WHAT IT DOES CARRY OVER, on purpose: `file_id` (storage_file), `ref_id` (embed / initiative_view)
  and `page_id` (subpage) are references to rows this block does not own and that are genuinely
  shared or workspace-scoped — copying the reference is the correct semantics (a link), and cloning
  would double-count a file's quota or fork a document that is meant to be one thing.
  The test for the difference is ownership, not type: if deleting the SOURCE page would destroy the
  row, the reference must be re-pointed; otherwise it must not.
  A database's internal ids (props/options/rows/filters) are BLOCK-scoped, so they are kept exactly:
  re-minting a prop id without a total 7-site remap makes the server drop every cell keyed by the
  old id (pages/store.py builds valid_ids from props and silently discards the rest).
*/

import { blocksToMarkdown, blocksBodyHtml } from '@/lib/pageExport';

// The attribute the lossless payload rides on. A `data-*` attribute survives the round trip through
// the system clipboard (this is how Docs/Notion carry their own structure); base64 is [A-Za-z0-9+/=]
// so it needs no escaping inside a double-quoted attribute.
export const BLOCKS_ATTR = 'data-atmos-page-blocks';

// Mirror of pages/store.py BLOCK_TYPES. An unrecognised type is coerced to "paragraph" server-side
// and every field except `text` is dropped WITHOUT an error, so a pasted block whose type this app
// does not know must be normalised here, where we can still say what happened.
export const BLOCK_TYPES = new Set([
  'paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item',
  'numbered_list_item', 'to_do', 'toggle', 'quote', 'callout', 'code', 'divider',
  'table', 'image', 'bookmark', 'database', 'embed',
  'equation', 'table_of_contents', 'subpage', 'synced', 'columns',
  'initiative_view', 'storage_file', 'spreadsheet', 'html_artifact',
]);

/* TWO caps, because copying and pasting are not the same risk — one cap for both is what made a
   CUT destructive. COPY carries the user's OWN page, whose real bound is the page cap; truncating
   there silently loses their blocks, and on a cut it DELETES what it never carried. PASTE parses
   FOREIGN text, where an enormous run is a mistake rather than an intent. */
// The block alignments the app actually has — mirrors pages/store.py `_clean_block`. See the use.
export const ALIGN_VALUES = new Set(['left', 'center', 'right']);
const MAX_COPY_BLOCKS = 5000;        // mirrors pages/store.py `_MAX_BLOCKS` + PageEditor MAX_PAGE_BLOCKS
const MAX_PASTE_BLOCKS = 1000;       // a foreign markdown paste this large is a mistake, not an intent
const MAX_PAYLOAD_CHARS = 3_000_000; // ~3 MB of JSON — beyond this ship readable HTML only
const MAX_DEPTH = 6;                 // PageEditor's own indent clamp

/* ── payload encoding ─────────────────────────────────────────────────────────────────────────── */
function utf8ToB64(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  const CHUNK = 0x8000;                        // String.fromCharCode blows the stack on a big array
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}
function b64ToUtf8(s) {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const deepCopy = (v) => {
  try { return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)); }
  catch { try { return JSON.parse(JSON.stringify(v)); } catch { return null; } }
};

/* Drop anything that is not a block object and DEEP-COPY the rest. The copy matters: a clipboard
   payload outlives its source and is pasted N times, so a shallow copy would hand every paste the
   same `rows`/`props`/`header`/`meta` arrays to share. */
export function normalizeBlockPayload(raw, max = MAX_PASTE_BLOCKS) {
  const arr = Array.isArray(raw) ? raw : [];
  const cap = Math.max(1, Number(max) || MAX_PASTE_BLOCKS);
  const out = [];
  for (const b of arr) {
    if (!b || typeof b !== 'object' || Array.isArray(b) || typeof b.type !== 'string') continue;
    const c = deepCopy(b);
    if (c) out.push(c);
    if (out.length >= cap) break;
  }
  return out;
}

/* The last thing THIS tab copied. A belt for clipboards that only carry text/plain (some clipboard
   managers, some remote-desktop bridges): if the plain text coming back is byte-identical to what we
   wrote, it is our own copy and the exact blocks are still in memory. Never used to override a real
   payload, and it can only ever resurrect the user's own most recent copy. */
let lastCopied = null;   // { text, blocks }

/* Build both clipboard flavors for `blocks`. Synchronous by design — the caller has to hand these
   to the clipboard inside the same user gesture (see lib/clipboard.js). */
export function blocksToClipboardParts(blocks) {
  const clean = normalizeBlockPayload(blocks, MAX_COPY_BLOCKS);
  const text = blocksToMarkdown(clean).replace(/\s+$/, '');
  const body = blocksBodyHtml(clean);
  let attr = '';
  try {
    const json = JSON.stringify(clean);
    if (json.length <= MAX_PAYLOAD_CHARS) attr = ` ${BLOCKS_ATTR}="${utf8ToB64(json)}"`;
  } catch { /* unserialisable → the readable flavors still go, the paste just re-parses markdown */ }
  const html = `<meta charset="utf-8"><div${attr}>${body}</div>`;
  lastCopied = { text, blocks: clean };
  /* `ids` is WHAT WAS ACTUALLY WRITTEN, not what was asked for. A cut must delete exactly this and
     never its own input: those two lists differing is precisely how a cut over the cap destroyed
     blocks it had not carried. Returning it makes "never delete more than you copied" structural
     rather than something the caller has to remember. */
  return { html, text, count: clean.length, ids: clean.map((b) => b && b.id).filter(Boolean) };
}

/* Read blocks back out of a clipboard payload. Returns null when this clipboard did not come from a
   page — the caller then falls back to markdown. */
export function readBlocksFromClipboard(html, text) {
  if (html && typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const node = doc.querySelector(`[${BLOCKS_ATTR}]`);
      if (node) {
        const parsed = JSON.parse(b64ToUtf8(node.getAttribute(BLOCKS_ATTR) || ''));
        // OUR OWN payload, so it gets the copy cap: a 2,000-block copy has to paste back whole.
        // The real bound on a paste is the page cap, which PageEditor enforces before it splices.
        const blocks = normalizeBlockPayload(parsed, MAX_COPY_BLOCKS);
        if (blocks.length) return blocks;
      }
    } catch { /* corrupt / truncated payload → treat it as foreign content */ }
  }
  /* …and only when the clipboard carries NO html flavor, which is the case this belt was written
     for (clipboard managers / remote-desktop bridges that relay text/plain only). A browser-made
     text/html flavor is proof the copy came from an ordinary text selection — and for a plain
     paragraph the block's markdown IS its raw text, so without this guard, copying the same
     sentence as TEXT and pasting it mid-line rebuilt it as a whole BLOCK instead. */
  if (!html && text && lastCopied && lastCopied.text && text === lastCopied.text) return normalizeBlockPayload(lastCopied.blocks, MAX_COPY_BLOCKS);
  return null;
}

/* ── markdown → blocks (foreign text) ─────────────────────────────────────────────────────────────
   Mirrors initiatives/files.py::markdown_to_blocks — the parser the document-import route already
   uses — so a page built by pasting looks like one built by importing the same file. Two deliberate
   differences, both because this parses a CLIPBOARD rather than an extracted document:
     • ONE BLOCK PER LINE, not "fold consecutive lines into a paragraph". blocksToMarkdown writes
       adjacent paragraph blocks as adjacent lines with no blank between them, so folding would merge
       them; and pasting a list of things (the common case) must not become one run-on paragraph.
     • leading indentation becomes `depth` (2 spaces per level), so nesting survives the round trip.
   Emits blocks WITHOUT ids — prepareBlocksForInsert mints them. */
const MD_FENCE = /^\s*```(.*)$/;
const MD_TABLE_ROW = /^\s*\|(.+)\|\s*$/;
const MD_TABLE_SEP = /^\s*\|?\s*:?-{2,}.*$/;
const MD_HR = /^\s*([-*_])\1{2,}\s*$/;
const MD_HEADING = /^(#{1,6})\s+(.*)$/;
const MD_TODO = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/;
const MD_BULLET = /^(\s*)[-*+]\s+(.*)$/;
const MD_NUMBERED = /^(\s*)\d+[.)]\s+(.*)$/;
const MD_QUOTE = /^>\s?(.*)$/;

const mdDepth = (lead) => Math.max(0, Math.min(MAX_DEPTH, Math.floor(String(lead || '').replace(/\t/g, '  ').length / 2)));
/* Split a markdown table row on UNESCAPED pipes. `blocksToMarkdown` escapes a pipe inside a cell
   (pageExport.js `.replace(/\|/g, '\\|')`) and GitHub/ChatGPT tables do the same, so a naive
   split('|') invents a phantom column and leaves a stray backslash in the cell before it — a table
   exported and pasted back gained a column every time. Hand-rolled rather than a `(?<!\\)`
   lookbehind so there is no engine-support question. */
const splitRow = (line) => {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);   // an ESCAPED trailing pipe is content
  const cells = [];
  let cur = '';
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i += 1; continue; }
    if (s[i] === '|') { cells.push(cur); cur = ''; continue; }
    cur += s[i];
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
};

export function markdownToBlocks(text) {
  const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length && out.length < MAX_PASTE_BLOCKS) {
    const line = lines[i];

    const fence = MD_FENCE.exec(line);
    if (fence) {
      const lang = (fence[1] || '').trim();
      const buf = [];
      i += 1;
      while (i < lines.length && !MD_FENCE.test(lines[i])) { buf.push(lines[i]); i += 1; }
      i += 1;                                                        // consume the closing fence
      out.push({ type: 'code', language: lang, text: buf.join('\n') });
      continue;
    }

    if (MD_TABLE_ROW.test(line) && i + 1 < lines.length && MD_TABLE_SEP.test(lines[i + 1])) {
      const header = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && MD_TABLE_ROW.test(lines[i])) { rows.push(splitRow(lines[i])); i += 1; }
      out.push({ type: 'table', header: header.slice(0, 12), rows: rows.slice(0, 300).map((r) => r.slice(0, 12)) });
      continue;
    }

    if (!line.trim()) { i += 1; continue; }                          // blank lines separate, never emit

    if (MD_HR.test(line)) { out.push({ type: 'divider' }); i += 1; continue; }

    let m = MD_HEADING.exec(line);
    if (m) { out.push({ type: `heading_${Math.min(m[1].length, 3)}`, text: m[2].trim() }); i += 1; continue; }

    m = MD_TODO.exec(line);                                          // BEFORE the bullet rule, which also matches it
    if (m) { out.push({ type: 'to_do', checked: m[2].toLowerCase() === 'x', text: m[3].trim(), depth: mdDepth(m[1]) }); i += 1; continue; }

    m = MD_BULLET.exec(line);
    if (m) { out.push({ type: 'bulleted_list_item', text: m[2].trim(), depth: mdDepth(m[1]) }); i += 1; continue; }

    m = MD_NUMBERED.exec(line);
    if (m) { out.push({ type: 'numbered_list_item', text: m[2].trim(), depth: mdDepth(m[1]) }); i += 1; continue; }

    m = MD_QUOTE.exec(line);
    if (m) { out.push({ type: 'quote', text: m[1].trim() }); i += 1; continue; }

    out.push({ type: 'paragraph', text: line.trim() });
    i += 1;
  }
  return out;
}

/* ── insertion ────────────────────────────────────────────────────────────────────────────────────
   Turn a payload into blocks that are safe to splice into THIS document. STRICTLY 1:1 with its input
   (same length, same order), so a caller can walk both arrays together — PageEditor relies on that to
   resolve each spreadsheet block's workbook against its source. `uid` is the editor's own id minter. */
export function prepareBlocksForInsert(blocks, { uid, baseDepth = 0 } = {}) {
  const arr = Array.isArray(blocks) ? blocks : [];
  if (!arr.length) return [];
  const depthOf = (b) => Math.max(0, Number(b && b.depth) || 0);
  const floor = Math.min(...arr.map(depthOf));
  return arr.map((b) => {
    const out = { ...b };
    out.id = typeof uid === 'function' ? uid() : `b_${Math.random().toString(36).slice(2, 11)}${Date.now().toString(36).slice(-3)}`;
    if (!BLOCK_TYPES.has(out.type)) out.type = 'paragraph';
    // keep the RELATIVE nesting of the copied run, re-based on where it lands
    const d = Math.max(0, Math.min(MAX_DEPTH, (depthOf(b) - floor) + Math.max(0, baseDepth)));
    if (d) out.depth = d; else delete out.depth;
    delete out.row; delete out.col; delete out.span;    // never inherit a column identity
    delete out.ai;                                      // never inherit page-AI provenance
    if (out.type === 'toggle') out.collapsed = false;   // a collapsed toggle would hide what follows
    if (out.type === 'spreadsheet') out.sheet_id = '';  // the caller re-points this; never share one
    if (out.type === 'html_artifact') out.artifact_id = '';   // …and the same for an artifact, below
    // A clipboard payload is UNTRUSTED — any page can put one on the system clipboard. `align` is
    // the one block field that reaches a raw style="…" interpolation (pageExport wrapBlock), so a
    // crafted value can break out of the attribute. wrapBlock now whitelists it too; this keeps the
    // value from entering the document in the first place. Mirrors pages/store.py's own set.
    if (out.align && !ALIGN_VALUES.has(out.align)) delete out.align;
    return out;
  });
}

/* Which blocks hold a reference to an OWNED, page-scoped document that has to be re-pointed before
   the run can be inserted? Two types qualify, and both for the identical reason: `page_sheets` and
   `page_html_artifacts` rows belong to ONE page and are cascade-deleted with it, so sharing the
   reference leaves the copy broken the moment the source page goes (and, for a sheet, permanently
   conflicted while it lives). `pages/store.py::duplicate_page` remaps BOTH for the same reason.
   Everything else a block references — file_id, ref_id, page_id — is genuinely shared or
   workspace-scoped, so copying the reference is the correct semantics (a link).
   Each returns an array ALIGNED 1:1 with its input, which is what lets the caller zip it against
   `prepareBlocksForInsert`'s output. */
export const sheetSourceIds = (blocks) => (Array.isArray(blocks) ? blocks : [])
  .map((b) => (b && b.type === 'spreadsheet' ? String(b.sheet_id || '') : ''));
export const artifactSourceIds = (blocks) => (Array.isArray(blocks) ? blocks : [])
  .map((b) => (b && b.type === 'html_artifact' ? String(b.artifact_id || '') : ''));

export default {
  BLOCKS_ATTR, BLOCK_TYPES, normalizeBlockPayload, blocksToClipboardParts,
  readBlocksFromClipboard, markdownToBlocks, prepareBlocksForInsert, sheetSourceIds,
  artifactSourceIds,
};
