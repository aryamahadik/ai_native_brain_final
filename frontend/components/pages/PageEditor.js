'use client';

/*
  PageEditor — a Notion-grade block editor. The block ARRAY is the source of truth (flat {id,type,text,…}
  + depth for nesting); each text block is its OWN contentEditable island (caret-safe). Features: markdown
  auto-format (# , - , 1. , [] , > , ```), inline bold/italic/code (Cmd+B/I/E + a selection toolbar), slash
  menu, turn-into, block actions (duplicate / move / color / delete), list & toggle nesting (Tab), drag-to-
  reorder, callout / toggle / image / bookmark / table blocks, cover + icon. Debounced, OCC-guarded autosave.
*/

import { useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo, memo, createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import Floating from './Floating';
import AiDotField from './AiDotField';
import { getPage, saveBlocks, updatePageMeta, uploadPageDoc, uploadPageCover, pageAi, listComments, tagPageToInitiatives, pageAssetUrl, unfurlUrl, getSheet, createSheet, cloneHtmlArtifact } from '@/lib/pagesApi';
import { listInitiatives, onInitiativesChanged } from '@/lib/initiativesApi';
import { toast, toastLoading } from '@/lib/notify';
import PageDatabase from './PageDatabase';
import EmbedBlock from './EmbedBlock';
import InitiativeView from './InitiativeView';
import StorageFileBlock from './StorageFileBlock';
import SheetBlock from './SheetBlock';
import HtmlBlock from './HtmlBlock';
import EquationBlock from './EquationBlock';
import TocBlock from './TocBlock';
import PageComments from './PageComments';
import PageHistory from './PageHistory';
import ReadonlyBlocks from './ReadonlyBlocks';
import { exportPageHtml, exportPagePdf } from '@/lib/pageExport';
import { writeClipboardRich } from '@/lib/clipboard';
import {
  blocksToClipboardParts, readBlocksFromClipboard, markdownToBlocks,
  prepareBlocksForInsert, sheetSourceIds, artifactSourceIds, normalizeBlockPayload,
} from './blockClipboard';
import EmojiPicker from './EmojiPicker';
import PageIcon from './PageIcon';
import MentionMenu, { loadMembers, cachedMembers } from './MentionMenu';
import MentionCell from './MentionCell';
import { renderInto } from './mentionRender';
import { stripMarks } from './inlineText';
import { Button, IconButton, Chip, Icon, useMenu } from '@/components/atmos-ui';
import { Avatar } from '@/lib/avatars';

// LIVE MULTIPLAYER build flag. COLLAB_AVAILABLE = is collaboration compiled into this deployment? Default
// OFF → byte-identical to today (the dynamic import below is never reached, no WebSocket opens, no yjs is
// loaded, the "can edit" share level still works as a plain permission via REST). Turn the BUILD on with
// NEXT_PUBLIC_PAGES_COLLAB=1 (the backend PAGES_COLLAB=1 must ALSO be set to go live). Whether a GIVEN page
// is actually co-edited is the per-page owner setting (the ⋯ "Workspace can edit · live collaboration"
// share level → the page's `collab` flag), NOT a per-user toggle.
const COLLAB_AVAILABLE = process.env.NEXT_PUBLIC_PAGES_COLLAB !== '0';
// Mirrors pages/collab.py WRITING_DECAY_SEC — how long after their last edit someone still reads as
// "writing". Kept slightly LONGER than the server's window so the two can never disagree in the
// direction that matters: the ring fading a moment late is invisible, fading early looks broken.
const WRITING_DECAY_MS = 7000;

/* ── CSS Custom Highlight API styling — injected at RUNTIME, deliberately not in a .css file ──────
   `::highlight()` is standard CSS (it is how the Custom Highlight API is styled, and it is the whole
   point of using that API here: highlighting a comment's passage without mutating the contentEditable).
   But Turbopack's CSS parser REJECTS it outright —
       ./components/pages/pageComments.css:279:28  Parsing CSS source code failed
       'highlight' is not recognized as a valid pseudo-element.
   — and a CSS parse error is FATAL, so it did not merely drop this one rule: it took the ENTIRE APP
   down with an HTTP 500 on every route (verified against the running dev server), and would fail
   `next build` the same way. Injecting the rules at runtime keeps the appearance byte-identical, is
   gated by the very same `CSS.highlights` feature-detect the highlight code already relies on, and
   can never break a build again. Browsers without the API simply never get these rules and fall back
   to the `.pg-anchor-hl` block wash, exactly as before. */
let _pgHlStylesInstalled = false;
function installCommentHighlightStyles() {
  if (_pgHlStylesInstalled || typeof document === 'undefined') return;
  try {
    if (!(window.CSS && CSS.highlights)) return;   // no API → the .pg-anchor-hl fallback covers it
    _pgHlStylesInstalled = true;
    const el = document.createElement('style');
    el.setAttribute('data-atmos', 'pg-comment-highlight');
    // Order matters and mirrors the original stylesheets: the pages.css base first (incl. its dark
    // override), then the .pg-editor-pad rules that outranked it, then the color-mix upgrade.
    el.textContent = [
      '::highlight(pg-comment-hl){background-color:#ffe37a;color:inherit;}',
      'html[data-theme="dark"] ::highlight(pg-comment-hl),:root[data-theme="dark"] ::highlight(pg-comment-hl){background-color:#6b5a1e;color:inherit;}',
      '.pg-editor-pad ::highlight(pg-comment-hl){background-color:#f8e6a8;color:inherit;}',
      '.pg-editor-pad ::highlight(pg-comment-hl){background-color:color-mix(in oklab, var(--canvas, var(--bg)), #f5c518 26%);color:inherit;}',
    ].join('\n');
    document.head.appendChild(el);
  } catch { /* styling is cosmetic — never let it break the editor */ }
}

// Give page-level AI the actual document, not only paragraph blocks. A summary or
// action-item extraction must see simple tables, inline databases, equations and
// linked content too; otherwise its answer silently omits the page's most useful data.
function aiCellText(value) {
  if (Array.isArray(value)) return value.map((item) => (item && typeof item === 'object' ? (item.name || item.id || '') : item)).filter(Boolean).join(', ');
  if (value && typeof value === 'object') return value.name || value.label || '';
  return value == null ? '' : String(value);
}
function aiDatabaseCellText(prop, value) {
  if (['select', 'status', 'multi_select'].includes(prop?.type)) {
    const names = Object.fromEntries((prop.options || []).map((option) => [option.id, option.name]));
    const resolve = (item) => names[item] || item;
    return Array.isArray(value) ? value.map(resolve).filter(Boolean).join(', ') : resolve(value || '');
  }
  return aiCellText(value);
}
function aiBlockText(block) {
  if (!block || typeof block !== 'object') return '';
  const text = stripMarks(block.text || '').trim();
  if (text) return text;
  if (block.type === 'table') {
    const lines = [block.header || [], ...(block.rows || [])].map((row) => (Array.isArray(row) ? row.map(aiCellText).join(' | ') : '')).filter(Boolean);
    return lines.length ? `Table${block.dbtitle ? `: ${block.dbtitle}` : ''}\n${lines.join('\n')}` : '';
  }
  if (block.type === 'database') {
    const props = Array.isArray(block.props) ? block.props : [];
    const heading = props.map((prop) => prop.name || 'Property').join(' | ');
    const rows = (block.rows || []).slice(0, 250).map((row) => props.map((prop) => aiDatabaseCellText(prop, (row.cells || {})[prop.id])).join(' | '));
    const lines = [heading, ...rows].filter((line) => line && line.replace(/\|/g, '').trim());
    return lines.length ? `Database${block.dbtitle ? `: ${block.dbtitle}` : ''}\n${lines.join('\n')}` : '';
  }
  if (block.type === 'equation') return block.latex ? `Equation: ${block.latex}` : '';
  if (block.type === 'bookmark') return [block.title, block.url].filter(Boolean).join(' — ');
  if (block.type === 'image') return block.caption || '';
  if (block.type === 'embed' || block.type === 'initiative_view') return block.label || '';
  if (block.type === 'storage_file') return block.name || '';
  // The workbook lives outside the block (pages/sheets.py), so only its label is reachable here —
  // the AI context gets the sheet's NAME, never fabricated cell values.
  if (block.type === 'spreadsheet') return block.title ? `Spreadsheet: ${block.title}` : 'Spreadsheet';
  if (block.type === 'html_artifact') return block.title ? `Web page: ${block.title}` : 'Web page';
  return '';
}
function pageAiText(blocks, limit = 24000) {
  const joined = (blocks || []).map(aiBlockText).filter(Boolean).join('\n\n');
  if (joined.length <= limit) return joined;
  const cut = joined.lastIndexOf(' ', limit);
  return `${joined.slice(0, cut > limit * 0.75 ? cut : limit).trim()}\n\n[Document truncated for this request]`;
}
function nearbyPageAiText(blocks, blockId) {
  const index = Math.max(0, (blocks || []).findIndex((block) => block.id === blockId));
  const nearby = [...(blocks || []).slice(Math.max(0, index - 3), index), ...(blocks || []).slice(index + 1, index + 4)];
  return pageAiText(nearby, 4000);
}

// ── caret / selection helpers ──
const uid = () => 'b_' + Math.random().toString(36).slice(2, 11) + Date.now().toString(36).slice(-3);
function caretOffset(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.focusNode)) return 0;
  const r = sel.getRangeAt(0).cloneRange(); r.selectNodeContents(el); r.setEnd(sel.focusNode, sel.focusOffset);
  return r.toString().length;
}
function selRange(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return null;
  const r = sel.getRangeAt(0);
  const a = r.cloneRange(); a.selectNodeContents(el); a.setEnd(r.startContainer, r.startOffset);
  const b = r.cloneRange(); b.selectNodeContents(el); b.setEnd(r.endContainer, r.endOffset);
  return { start: a.toString().length, end: b.toString().length };
}
function setCaret(el, offset) {
  el.focus();
  const sel = window.getSelection(); const range = document.createRange();
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null); let acc = 0, tn;
  while ((tn = tw.nextNode())) {
    const len = tn.nodeValue.length;
    if (acc + len >= offset) { range.setStart(tn, Math.max(0, Math.min(len, offset - acc))); range.collapse(true); sel.removeAllRanges(); sel.addRange(range); return; }
    acc += len;
  }
  range.selectNodeContents(el); range.collapse(false); sel.removeAllRanges(); sel.addRange(range);
}
// select the visible-text range [start,end) inside el (offsets in the raw/visible-text space, hidden
// markers counted) — used by the selection toolbar to keep the text selected after applying a mark.
function setSelection(el, start, end) {
  el.focus();
  const sel = window.getSelection(); const range = document.createRange();
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null); let acc = 0; let tn; let sSet = false;
  while ((tn = tw.nextNode())) {
    const len = tn.nodeValue.length;
    if (!sSet && acc + len >= start) { range.setStart(tn, Math.max(0, Math.min(len, start - acc))); sSet = true; }
    if (acc + len >= end) { range.setEnd(tn, Math.max(0, Math.min(len, end - acc))); sel.removeAllRanges(); sel.addRange(range); return; }
    acc += len;
  }
  if (sSet) { range.setEnd(el, el.childNodes.length); sel.removeAllRanges(); sel.addRange(range); }
}
// real caret position (falls back to the block's own rect) — used to anchor the slash/mention popovers.
// `x` mirrors `left` (a real DOMRect carries both) since <Floating> reads `anchor.x` for its horizontal clamp.
function caretRect(el) {
  const sel = window.getSelection();
  if (sel && sel.rangeCount && el.contains(sel.focusNode)) {
    const rr = sel.getRangeAt(0).getBoundingClientRect();
    if (rr && (rr.left || rr.top || rr.bottom)) return { top: rr.top, bottom: rr.bottom, left: rr.left, x: rr.left };
  }
  const er = el.getBoundingClientRect();
  return { top: er.top, bottom: er.bottom, left: er.left, x: er.left };
}

// ── remote-cursor geometry (Google-Docs-style overlay) ──
// The block's DOM text is 1:1 with its raw Y.Text string — mention chips render their literal "@Name" text,
// inline marks (**bold** / `code`) render literally in the editable — so a Y.Text char index maps EXACTLY to
// a visible-text-node char offset. This mirrors setCaret's TreeWalker so forward (caret→index) and reverse
// (index→DOM) agree.
function domPointAtOffset(el, index) {
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null); let acc = 0; let tn; let lastTn = null;
  while ((tn = tw.nextNode())) {
    const len = tn.nodeValue.length;
    if (acc + len >= index) return { node: tn, offset: Math.max(0, Math.min(len, index - acc)) };
    acc += len; lastTn = tn;
  }
  if (lastTn) return { node: lastTn, offset: lastTn.nodeValue.length };
  return { node: el, offset: 0 };                 // empty block → measure the block box
}
// On-screen rect of a caret at char `index` inside a block element. Probes an adjacent char when a collapsed
// range yields a zero rect (common at node boundaries), and falls back to the block's own box for an empty
// block or a non-text position.
function caretRectAt(el, index) {
  try {
    const idx = index == null ? (el.textContent || '').length : Math.max(0, index);
    const { node, offset } = domPointAtOffset(el, idx);
    if (!node || node.nodeType !== Node.TEXT_NODE) {
      const br = el.getBoundingClientRect();
      return { left: br.left, top: br.top + 2, height: Math.max(14, Math.min((br.height || 20) - 4, 22)) };
    }
    const range = document.createRange();
    range.setStart(node, offset); range.setEnd(node, offset);
    // A COLLAPSED range's rect is engine-inconsistent: some return all-zero, others a VALID left/top with
    // height:0. Keep whatever real column the collapsed rect DID give us (so the caret stays exactly at the
    // typing position) and probe a neighbour char only to recover a missing HEIGHT — never discard a good
    // left by falling back to the block box (that was the 'remote caret stuck at the left edge' bug).
    let rect = range.getBoundingClientRect();
    const cLeft = rect && (rect.left || rect.top) ? rect.left : null;   // real caret column, if the engine gave one
    const cTop = rect && (rect.left || rect.top) ? rect.top : null;
    if (!rect || !rect.height) {                                       // no usable height → probe for one
      const len = node.nodeValue.length;
      let p = null;
      if (offset < len) { range.setStart(node, offset); range.setEnd(node, offset + 1); const r2 = range.getBoundingClientRect(); if (r2 && r2.height) p = { left: r2.left, top: r2.top, height: r2.height }; }
      if (!p && offset > 0) { range.setStart(node, offset - 1); range.setEnd(node, offset); const r3 = range.getBoundingClientRect(); if (r3 && r3.height) p = { left: r3.right, top: r3.top, height: r3.height }; }
      if (p) rect = { left: cLeft != null ? cLeft : p.left, top: cTop != null ? cTop : p.top, height: p.height };
    }
    if (!rect || !rect.height) { const br = el.getBoundingClientRect(); return { left: cLeft != null ? cLeft : br.left, top: cTop != null ? cTop : br.top + 2, height: 18 }; }
    return { left: rect.left, top: rect.top, height: rect.height };
  } catch { return null; }
}

// A thin, pointer-events:none OVERLAY of every peer's caret (a colored line + a name label). It NEVER touches
// the editable DOM — carets are absolutely positioned via transform inside the blocks container. Elements are
// keyed+reused by clientID (created on first sight, removed when the client drops out of the awareness set).
function RemoteCursorsLayer({ cursors, blockEls, containerRef, layoutTick }) {
  const layerRef = useRef(null);
  const caretsRef = useRef(new Map());   // clientID -> { wrap, line, label }
  const [resizeN, setResizeN] = useState(0);
  useEffect(() => {
    const on = () => setResizeN((n) => n + 1);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  useLayoutEffect(() => {
    const raf = requestAnimationFrame(() => {
      const layer = layerRef.current; const cont = containerRef.current;
      if (!layer || !cont) return;
      const contRect = cont.getBoundingClientRect();
      // The editor lives inside `.app { zoom: var(--zoom) }` (≈0.8). getBoundingClientRect() returns
      // ZOOM-SCALED (visual) coordinates, but a child element's CSS `transform: translate()` is applied in
      // its own PRE-zoom layout space — so a raw visual delta gets zoomed a SECOND time, throwing the caret
      // off by (1-zoom)×distance (measured: up to ~120-190px to the left the further right you type). Divide
      // every visual delta + the height by the effective zoom to convert back to layout px. Self-measuring
      // (visual width / layout width) so it's exact for any zoom AND a perfect no-op at zoom=1. This is the
      // Google-Docs/Excel-grade calibration fix.
      const zoom = cont.offsetWidth > 0 ? (contRect.width / cont.offsetWidth) : 1;
      const carets = caretsRef.current; const seen = new Set();
      for (const c of (cursors || [])) {
        if (!c || c.clientID == null || !c.cursor || !c.cursor.blockId) continue;
        const el = blockEls.current.get(c.cursor.blockId);
        if (!el) continue;
        const rect = caretRectAt(el, c.cursor.pos);
        if (!rect) continue;
        seen.add(c.clientID);
        let node = carets.get(c.clientID);
        if (!node) {
          const wrap = document.createElement('div'); wrap.className = 'pg-remote-caret';
          const line = document.createElement('div'); line.className = 'pg-remote-caret__line';
          const label = document.createElement('div'); label.className = 'pg-remote-caret__label';
          wrap.appendChild(line); wrap.appendChild(label); layer.appendChild(wrap);
          node = { wrap, line, label }; carets.set(c.clientID, node);
        }
        node.wrap.style.setProperty('--c', (c.user && c.user.color) || 'var(--accent)');
        const name = (c.user && c.user.name) || 'Someone';
        if (node.label.textContent !== name) node.label.textContent = name;
        const localLeft = (rect.left - contRect.left) / zoom;
        const localTop = (rect.top - contRect.top) / zoom;
        node.wrap.style.transform = `translate(${Math.round(localLeft)}px, ${Math.round(localTop)}px)`;
        node.wrap.style.height = `${Math.round(rect.height / zoom)}px`;
        // keep the name label fully on-screen: flip it BELOW the caret when there isn't room above
        // (top row), and RIGHT-ALIGN it when it would overflow the container's right edge.
        node.wrap.classList.toggle('pg-remote-caret--below', localTop < 18);
        const lw = node.label.offsetWidth || 0;
        node.wrap.classList.toggle('pg-remote-caret--left', (localLeft + lw) > (cont.clientWidth - 2));
      }
      for (const [cid, node] of carets) {
        if (!seen.has(cid)) { try { node.wrap.remove(); } catch { /* ignore */ } carets.delete(cid); }
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [cursors, layoutTick, resizeN, containerRef, blockEls]);
  useEffect(() => () => { const c = caretsRef.current; for (const [, node] of c) { try { node.wrap.remove(); } catch { /* ignore */ } } c.clear(); }, []);
  return <div ref={layerRef} className="pg-remote-cursor-layer" aria-hidden="true" />;
}

// ── block-type registry (slash menu + turn-into) ──
const TYPES = [
  { type: 'paragraph', label: 'Text', hint: 'Plain paragraph', icon: '¶' },
  { type: 'heading_1', label: 'Heading 1', hint: 'Big section heading', icon: 'H₁' },
  { type: 'heading_2', label: 'Heading 2', hint: 'Medium heading', icon: 'H₂' },
  { type: 'heading_3', label: 'Heading 3', hint: 'Small heading', icon: 'H₃' },
  { type: 'bulleted_list_item', label: 'Bulleted list', hint: 'A simple bullet', icon: '•' },
  { type: 'numbered_list_item', label: 'Numbered list', hint: 'An ordered list', icon: '1.' },
  { type: 'to_do', label: 'To-do', hint: 'A checkbox', icon: '☑' },
  { type: 'toggle', label: 'Toggle list', hint: 'Collapsible content', icon: '▸' },
  { type: 'quote', label: 'Quote', hint: 'Capture a quote', icon: '"' },
  { type: 'callout', label: 'Callout', hint: 'Make it stand out', icon: '💡' },
  { type: 'code', label: 'Code', hint: 'A code block', icon: '</>' },
  { type: 'subpage', label: 'Sub-page', hint: 'A nested page inside this one', icon: '📑' },
  { type: 'database', label: 'Table', hint: 'Database — properties, views, filters, formulas', icon: '🗃' },
  { type: 'table', label: 'Simple grid', hint: 'Lightweight rows & columns — no properties', icon: '▦' },
  { type: 'spreadsheet', label: 'Spreadsheet', hint: 'A real spreadsheet — formulas, formatting, multiple tabs', icon: '𝚺' },
  { type: 'table_of_contents', label: 'Table of contents', hint: 'Auto-linked from your headings', icon: '☰' },
  { type: 'equation', label: 'Equation', hint: 'Math / LaTeX block', icon: 'ƒ' },
  { type: 'image', label: 'Image', hint: 'Embed by URL', icon: '🖼' },
  { type: 'bookmark', label: 'Bookmark', hint: 'A link card', icon: '🔖' },
  { type: 'divider', label: 'Divider', hint: 'A visual separator', icon: '—' },
  // ── link a real product entity (inserts a card + a SCOPED picker for that kind only) ──
  { type: 'embed:initiative', label: 'Initiative', hint: 'Link an initiative', icon: '🎯' },
  { type: 'embed:product', label: 'Product', hint: 'Link a product', icon: '📦' },
  // ── map a full initiative dashboard (live counts-by-category, scale-safe) ──
  { type: 'initiative_view', label: 'Initiative dashboard', hint: 'Map an initiative — live counts by category', icon: '📊' },
  // ── attach a file from the Storage section (view inline · download · open in Storage) ──
  { type: 'storage_file', label: 'Storage file', hint: 'Attach a file from your Storage', icon: '📎' },
  // ── tag the WHOLE page to an initiative as a captured signal (not a block — opens the picker) ──
  { type: 'tag:initiatives', label: 'Send page to initiative', hint: 'Tag this whole page to an initiative as a signal', icon: '🎯' },
];
// AI writing-assistant actions (block menu / selection toolbar → Ask AI). "Generate with AI" is ALWAYS
// the first option (per the design ask). The rest are tuned PER BLOCK TYPE by aiActionsFor().
const AI_GENERATE = { id: 'generate', label: 'Generate with AI…', icon: '✦' };
const AI_ACTIONS = [
  AI_GENERATE,
  { id: 'improve', label: 'Improve writing', icon: '✨' }, { id: 'fix', label: 'Fix grammar', icon: '✓' },
  { id: 'shorten', label: 'Make shorter', icon: '⤡' }, { id: 'lengthen', label: 'Make longer', icon: '⤢' },
  { id: 'summarize', label: 'Summarize', icon: '≣' }, { id: 'simplify', label: 'Simplify', icon: '◎' },
  { id: 'continue', label: 'Continue writing', icon: '⟶' },
];
// The AI action set shown for a given block type — only relevant actions appear (item: AI must be tuned
// per block type). "Generate with AI" is first everywhere; the backend also tunes the prompt by block_type.
function aiActionsFor(type) {
  const pick = (ids, relabel = {}) => [AI_GENERATE, ...AI_ACTIONS.filter((a) => a.id !== 'generate' && ids.includes(a.id)).map((a) => (relabel[a.id] ? { ...a, label: relabel[a.id] } : a))];
  if (type === 'code') return pick(['improve', 'fix', 'continue'], { improve: 'Improve code', fix: 'Fix / debug', continue: 'Add more code' });
  if (['heading_1', 'heading_2', 'heading_3'].includes(type)) return pick(['improve', 'fix', 'shorten'], { improve: 'Improve heading' });
  if (['bulleted_list_item', 'numbered_list_item', 'to_do'].includes(type)) return pick(['improve', 'fix', 'continue', 'summarize'], { continue: 'Add more items' });
  if (type === 'quote' || type === 'callout') return pick(['improve', 'fix', 'shorten', 'simplify']);
  return AI_ACTIONS;   // paragraph & default → full set
}
// text-compatible turn-into targets shown in the selection toolbar
const SEL_TURN = [
  { type: 'paragraph', label: 'Text', icon: '¶' }, { type: 'heading_1', label: 'Heading 1', icon: 'H₁' },
  { type: 'heading_2', label: 'Heading 2', icon: 'H₂' }, { type: 'heading_3', label: 'Heading 3', icon: 'H₃' },
  { type: 'bulleted_list_item', label: 'Bulleted list', icon: '•' }, { type: 'numbered_list_item', label: 'Numbered', icon: '1.' },
  { type: 'to_do', label: 'To-do', icon: '☑' }, { type: 'quote', label: 'Quote', icon: '"' },
  { type: 'callout', label: 'Callout', icon: '💡' }, { type: 'code', label: 'Code', icon: '</>' },
];
// What the running-AI placeholder says. Most actions rewrite the block IN PLACE — only `continue`
// adds a new paragraph below — so the wording must not imply new content below.
const AI_BUSY_LABEL = {
  generate: 'Generating…', improve: 'Improving this text…', fix: 'Fixing the grammar…', shorten: 'Making this shorter…',
  lengthen: 'Making this longer…', summarize: 'Summarizing this text…', simplify: 'Simplifying this text…',
  continue: 'Continuing — the new paragraph lands here…',
};
// Actions that CREATE content rather than rewriting a block in place. For those the dot field must NOT
// veil the source block (the AI isn't changing it) — it renders as its own BLANK row on the line above
// the block it was generated from, i.e. where the new content is about to appear. Everything else keeps
// the in-place overlay, which is correct: that box IS the one being rewritten.
const AI_ADDS = new Set(['generate', 'continue']);
// Where the "send page to initiative" dropdown opens when there is no caret rect to anchor it to.
// MODULE-LEVEL on purpose: as an inline object literal it was a NEW identity on every render, which
// re-ran <Floating>'s layout effect on every keystroke in its search box and re-armed the 180ms
// outside-click `ready` guard — so clicking away often did nothing.
const TAG_FALLBACK_ANCHOR = { top: 130, bottom: 130, left: 220, x: 220 };
// The PAGE-level AI lane (`pageAiBusy`). These are accessible labels only — the indicator itself is
// the dot field over the affected box and shows no text (see AiDotField.js).
const PAGE_AI_LABEL = {
  summarize: 'Summarizing the page',
  actions: 'Extracting action items',
};
// Index of the first block that is NOT part of the AI summary section — i.e. where "Extract action
// items" inserts, so its output lands directly BELOW the summary and ABOVE everything else. Returns 0
// when there is no summary (→ the very top). The `ai` marker is persisted (pages/store.py), but the
// icon test still recognises a summary written before that field existed.
function summaryEnd(arr) {
  let i = 0;
  while (i < arr.length && (arr[i].ai === 'page_summary' || (i === 0 && arr[i].type === 'callout' && arr[i].icon === '📝'))) i += 1;
  return i;
}
const NON_TEXT_TYPES = ['divider', 'table', 'database', 'embed', 'initiative_view', 'storage_file', 'image', 'bookmark', 'equation', 'table_of_contents', 'subpage', 'spreadsheet', 'html_artifact'];
// Mirrors pages/store.py `_MAX_BLOCKS`. The server TRUNCATES the tail of the array past this, so a
// paste that would cross it is refused here instead — silently losing the bottom of someone's page
// to make room for a paste is the worse failure.
const MAX_PAGE_BLOCKS = 5000;
/* CONTENT WIDTH. A page is a DOCUMENT, so it reads as a centred column — `.doc` is
   `max-width:720px; margin:0 auto` in views.css and that is the intended measure. Each additional
   SIDE-BY-SIDE column then buys `DOC_COL_STEP` more, so columns keep a usable width instead of
   being squeezed into the same 720. The container's own box caps the result, so the layout can
   never exceed the space available — columns share the row rather than spilling out of it. */
const DOC_BASE_W = 720;
const DOC_COL_STEP = 300;
const isNonText = (t) => NON_TEXT_TYPES.includes(t) || (typeof t === 'string' && t.startsWith('embed:'));
const PLACEHOLDER = {
  paragraph: "Type '/' for commands…", heading_1: 'Heading 1', heading_2: 'Heading 2', heading_3: 'Heading 3',
  bulleted_list_item: 'List', numbered_list_item: 'List', to_do: 'To-do', toggle: 'Toggle', quote: 'Quote',
  callout: 'Callout', code: 'Code',
};
const COLORS = [
  { key: '', label: 'Default', sw: 'var(--ink)' }, { key: 'gray', label: 'Gray', sw: '#8a8478' },
  { key: 'brown', label: 'Brown', sw: '#9b6b43' }, { key: 'red', label: 'Red', sw: '#c0492b' },
  { key: 'orange', label: 'Orange', sw: '#b8742f' }, { key: 'yellow', label: 'Yellow', sw: '#b8862f' },
  { key: 'green', label: 'Green', sw: '#2f9e6b' }, { key: 'blue', label: 'Blue', sw: '#3b7dd8' },
  { key: 'purple', label: 'Purple', sw: '#7a5bd8' }, { key: 'pink', label: 'Pink', sw: '#c0568f' },
];
const COLOR_HEX = { gray: '#8a8478', brown: '#9b6b43', red: '#c0492b', orange: '#b8742f', yellow: '#b8862f', green: '#2f9e6b', blue: '#3b7dd8', purple: '#7a5bd8', pink: '#c0568f' };
// soft background tints (Notion-style "Background") — stored on block.bg, applied to the block body wrapper
const BG_COLORS = [
  { key: '', label: 'None', sw: 'transparent' }, { key: 'gray', label: 'Gray' }, { key: 'brown', label: 'Brown' },
  { key: 'red', label: 'Red' }, { key: 'orange', label: 'Orange' }, { key: 'yellow', label: 'Yellow' },
  { key: 'green', label: 'Green' }, { key: 'blue', label: 'Blue' }, { key: 'purple', label: 'Purple' }, { key: 'pink', label: 'Pink' },
];
const BG_HEX = {
  gray: 'color-mix(in oklab, #8a8478 15%, transparent)', brown: 'color-mix(in oklab, #9b6b43 15%, transparent)',
  red: 'color-mix(in oklab, #c0492b 14%, transparent)', orange: 'color-mix(in oklab, #b8742f 15%, transparent)',
  yellow: 'color-mix(in oklab, #b8862f 16%, transparent)', green: 'color-mix(in oklab, #2f9e6b 15%, transparent)',
  blue: 'color-mix(in oklab, #3b7dd8 14%, transparent)', purple: 'color-mix(in oklab, #7a5bd8 14%, transparent)',
  pink: 'color-mix(in oklab, #c0568f 14%, transparent)',
};
// which block types can take a text/background color (text-bearing blocks only) — the Color control is
// hidden for the rest (dividers, tables, images, embeds, …) so it never appears where it does nothing.
const COLORABLE = ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'to_do', 'toggle', 'quote', 'callout', 'code'];
const isColorable = (t) => COLORABLE.includes(t);

// ── block CONVERSION MATRIX (item: only offer turn-into targets that make sense for this block; every
// listed transition is handled by onAction('turn', …)). Text-family blocks convert freely among
// themselves (text carries over) plus a divider; non-text blocks offer only their few sensible targets
// (each handled) — turning into a fresh type just blanks the content, so we never offer a broken option.
const TEXT_FAMILY = ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'to_do', 'toggle', 'quote', 'callout', 'code'];
const NONTEXT_TURN = {
  table: ['database', 'paragraph'], database: ['table', 'paragraph'],
  image: ['bookmark', 'paragraph'], bookmark: ['image', 'paragraph'],
  equation: ['code', 'paragraph'], divider: ['paragraph'], table_of_contents: ['paragraph'],
  storage_file: ['paragraph'], embed: ['paragraph'], initiative_view: ['paragraph'], subpage: ['paragraph'],
  // Deliberately NOT table/database: those hold their data on the block, a spreadsheet holds it in
  // its own workbook row, so any "convert" between them would be a lossy re-import, not a turn.
  spreadsheet: ['paragraph'],
};
function TURN_MENU(type) {
  const meta = TYPES.find((x) => x.type === type) || null;
  const metaOf = (t) => TYPES.find((x) => x.type === t) || { type: t, label: t.replace(/_/g, ' '), icon: '¶' };
  if (TEXT_FAMILY.includes(type)) return [...TEXT_FAMILY.filter((t) => t !== type), 'divider'].map(metaOf);
  const targets = NONTEXT_TURN[type] || ['paragraph'];
  return targets.map(metaOf).filter((m) => m.type !== type || m !== meta);
}

// markdown shortcuts at block start → {type, extra}
function mdShortcut(text) {
  const m = {
    '# ': { type: 'heading_1' }, '## ': { type: 'heading_2' }, '### ': { type: 'heading_3' },
    '- ': { type: 'bulleted_list_item' }, '* ': { type: 'bulleted_list_item' }, '+ ': { type: 'bulleted_list_item' },
    '[] ': { type: 'to_do' }, '[ ] ': { type: 'to_do' }, '[x] ': { type: 'to_do', checked: true },
    '> ': { type: 'quote' }, '" ': { type: 'quote' }, '``` ': { type: 'code' }, '/ ': null,
  };
  for (const k of Object.keys(m)) if (text === k && m[k]) return { prefix: k, ...m[k] };
  if (/^\d+\.\s$/.test(text)) return { prefix: text, type: 'numbered_list_item' };
  return null;
}

// Collab caret helpers ({ rel, idx } → stable relative-position on a block's Y.Text) or null when live
// collaboration is off. Provided by PageEditor; consumed by every EditableText island. null value ⇒ the
// focused-block remote-merge branch below is inert, so the flag-off editing path is byte-identical.
const CollabCaretCtx = createContext(null);

// ── one editable text island per block ──
const EditableText = memo(function EditableText({ block, n, ph, locked, members, onChange, onEnter, onMerge, onArrow, onSlash, onIndent, onMd, onSelToolbar, onMention, registerEl }) {
  const ref = useRef(null);
  const last = useRef(block.text || '');
  const composing = useRef(false);   // IME composition in flight → don't re-render mid-compose
  const plain = block.type === 'code';   // code blocks render raw (no inline-mark styling / mentions)
  const collabCaret = useContext(CollabCaretCtx);
  const caretRel = useRef(null);   // the local caret as a Y.Text relative position, captured while typing
  // Snapshot the local caret as a CRDT relative position so it can survive a concurrent remote merge into
  // this same block (relpos re-resolves to the right offset even after a peer inserts/deletes before it).
  const snapCaret = () => {
    if (collabCaret && ref.current && document.activeElement === ref.current) {
      try { caretRel.current = collabCaret.rel(block.id, caretOffset(ref.current)); } catch { /* ignore */ }
    }
  };
  // Register the DOM node via a REF CALLBACK — it fires during the commit phase, BEFORE any layout
  // effect — so the parent's "focus the block created by Enter" layout effect always finds the freshly
  // created block's element. (Registering in a passive useEffect ran AFTER the parent focused → the
  // element was missing → the caret never moved to the new line. This is the fix for that.)
  const setRef = useCallback((node) => { ref.current = node; registerEl(block.id, node || null); }, [block.id, registerEl]);
  // initial paint in a LAYOUT effect (runs after the ref callback attaches the node, before the parent focuses)
  useLayoutEffect(() => {
    if (ref.current) { renderInto(ref.current, block.text || '', members, plain); last.current = block.text || ''; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // LIVE REMOTE REPAINT (the fix for "a peer's edit only shows after switching pages and back"): this island's
  // DOM is contentEditable — React never rewrites its text; only these effects do. A LOCAL edit already sets
  // `last.current` in onInput, so this effect never fires for it. It fires ONLY when block.text changed from a
  // REMOTE source (the CRDT merge), so:
  //   • block NOT focused → repaint (a peer's edit appears live). `renderInto` keeps mention chips.
  //   • block IS focused + collab on → a peer merged into the block the local user is typing in. ADOPT the
  //     merged text (so the next keystroke can't overwrite the peer's chars — the old data-loss bug) and
  //     re-anchor the caret to its character via the relative position (zero drift).
  //   • block IS focused + collab off → leave the DOM (no remote source can reach a focused block).
  useLayoutEffect(() => {
    if (!ref.current || (block.text || '') === last.current) return;
    const focused = document.activeElement === ref.current;
    if (!focused) {
      renderInto(ref.current, block.text || '', members, plain); last.current = block.text || '';
    } else if (collabCaret) {
      const off = collabCaret.idx(block.id, caretRel.current);
      renderInto(ref.current, block.text || '', members, plain); last.current = block.text || '';
      if (off != null) { try { setCaret(ref.current, off); caretRel.current = collabCaret.rel(block.id, off); } catch { /* ignore */ } }
    } else {
      // The FOCUSED block's text diverged from what its DOM shows because of a LOCAL, non-typing mutation
      // that reached it: an Enter mid-text SPLIT (the block becomes the "before" half), an UNDO/REDO, or an
      // AI rewrite. Repaint it and keep the caret at a sane offset (clamped to the new length). Without this
      // the DOM keeps the stale text and the next keystroke re-commits it (duplicating content / undoing the
      // undo). Normal typing never reaches here — onInput keeps last.current == block.text so we early-return.
      let prevOff = null; try { prevOff = caretOffset(ref.current); } catch { /* ignore */ }
      renderInto(ref.current, block.text || '', members, plain); last.current = block.text || '';
      const len = (ref.current.textContent || '').length;
      try { setCaret(ref.current, prevOff == null ? len : Math.min(prevOff, len)); } catch { /* ignore */ }
    }
  }, [block.text]); // eslint-disable-line react-hooks/exhaustive-deps
  // re-render mention chips once the member list loads (only when this block isn't being edited)
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) renderInto(ref.current, block.text || '', members, plain);
  }, [members]); // eslint-disable-line react-hooks/exhaustive-deps

  const wrap = (mark) => {
    const r = selRange(ref.current); if (!r) return;
    const t = ref.current.textContent;   // === raw string (hidden markers are counted)
    if (r.start === r.end) { const nt = t.slice(0, r.start) + mark + mark + t.slice(r.start); renderInto(ref.current, nt, members, plain); last.current = nt; onChange(block.id, { text: nt }); setCaret(ref.current, r.start + mark.length); }
    else { const nt = t.slice(0, r.start) + mark + t.slice(r.start, r.end) + mark + t.slice(r.end); renderInto(ref.current, nt, members, plain); last.current = nt; onChange(block.id, { text: nt }); setCaret(ref.current, r.end + mark.length * 2); }
  };

  const onInput = () => {
    const t = ref.current.textContent;
    const sc = mdShortcut(t);
    if (sc) { onMd(block.id, sc); onSlash(null); return; }   // markdown auto-format
    last.current = t; onChange(block.id, { text: t }); snapCaret();
    // Live inline-mark render: when the text contains marker chars, a completed pair (**x**, `x`, *x*,
    // ~~x~~, [t](u)) should snap to styled without showing the markers. renderInto keeps textContent
    // 1:1 with `t` so the caret offset is stable; restore it after the repaint. Guarded on composition
    // (IME) and gated on marker chars so plain paragraphs never re-render.
    if (!plain && !composing.current && /[*`~[]/.test(t)) {
      const off = caretOffset(ref.current);
      renderInto(ref.current, t, members, false);
      setCaret(ref.current, off);
    }
    onSlash(t.startsWith('/') ? { id: block.id, el: ref.current, q: t.slice(1), rect: caretRect(ref.current) } : null);
    // @-mention detection: an @ at the start or after whitespace, followed by an in-progress name
    if (onMention) {
      const off = caretOffset(ref.current);
      const m = t.slice(0, off).match(/(?:^|\s)@([\p{L}\p{N}_.'-]*)$/u);
      if (m) onMention({ id: block.id, q: m[1], at: off, start: off - m[1].length - 1, rect: caretRect(ref.current) });
      else onMention(null);
    }
  };
  const onKeyDown = (e) => {
    const meta = e.metaKey || e.ctrlKey;
    if (meta && (e.key === 'b' || e.key === 'i' || e.key === 'e')) { e.preventDefault(); wrap(e.key === 'b' ? '**' : e.key === 'i' ? '*' : '`'); return; }
    if (e.key === 'Tab') { e.preventDefault(); onIndent(block.id, e.shiftKey ? -1 : 1); return; }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault(); const t = ref.current.textContent; const off = caretOffset(ref.current);
      if (t.startsWith('/')) { onSlash(null); return; }
      onEnter(block.id, t.slice(0, off), t.slice(off));
    } else if (e.key === 'Backspace') {
      if (window.getSelection().isCollapsed && caretOffset(ref.current) === 0) { e.preventDefault(); onMerge(block.id); }
    } else if (e.key === 'ArrowUp' && caretOffset(ref.current) === 0) { onArrow(block.id, -1);
    } else if (e.key === 'ArrowDown' && caretOffset(ref.current) === (ref.current.textContent || '').length) { onArrow(block.id, 1);
    } else if (e.key === 'Escape') { onSlash(null); }
  };
  const color = block.color && COLOR_HEX[block.color];
  return (
    <div ref={setRef} className="doc-editable" contentEditable={!locked} suppressContentEditableWarning spellCheck
      data-ph={locked ? '' : (n != null ? `${n}.` : (ph || PLACEHOLDER[block.type] || ''))} data-btype={block.type} role="textbox"
      style={{ outline: 'none', color: color || undefined }}
      onInput={locked ? undefined : onInput} onKeyDown={locked ? undefined : onKeyDown}
      onKeyUp={locked ? undefined : snapCaret}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; onInput(); }}
      onMouseUp={locked ? undefined : () => { onSelToolbar(block.id, ref.current); snapCaret(); }}
      onBlur={() => { onSlash(null); if (onMention) setTimeout(() => onMention(null), 120); }} />
  );
});

function EditableTable({ block, onChange }) {
  const header = block.header && block.header.length ? block.header : ['', ''];
  const rows = block.rows && block.rows.length ? block.rows : [['', ''], ['', '']];
  const cols = header.length;
  const fix = (r) => { const c = [...r]; while (c.length < cols) c.push(''); return c.slice(0, cols); };
  const setHeader = (ci, v) => onChange(block.id, { header: header.map((h, i) => (i === ci ? v : h)) });
  const setCell = (ri, ci, v) => onChange(block.id, { rows: rows.map((r, i) => (i === ri ? fix(r).map((c, j) => (j === ci ? v : c)) : fix(r))) });
  const addRow = () => onChange(block.id, { rows: [...rows, header.map(() => '')] });
  const addCol = () => onChange(block.id, { header: [...header, ''], rows: rows.map((r) => [...fix(r), '']) });
  const delRow = (ri) => onChange(block.id, { rows: rows.filter((_, i) => i !== ri) });
  const delCol = (ci) => cols > 1 && onChange(block.id, { header: header.filter((_, i) => i !== ci), rows: rows.map((r) => fix(r).filter((_, i) => i !== ci)) });
  const rnd = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}`;
  const convert = () => {
    const props = header.map((h, i) => ({ id: i === 0 ? 'c_name' : rnd('c'), name: h || `Column ${i + 1}`, type: 'text' }));
    const drows = rows.map((r) => ({ id: rnd('r'), cells: Object.fromEntries(props.map((c, i) => [c.id, fix(r)[i] || ''])), created_at: new Date().toISOString(), updated_at: new Date().toISOString() }));
    onChange(block.id, { type: 'database', dbtitle: block.dbtitle || '', view: 'table', props, rows: drows, header: undefined });
  };
  return (
    <div className="col gap2" style={{ margin: '6px 0' }}>
      <table className="tbl tbl--card">
        <thead><tr>
          {header.map((h, ci) => (<th key={ci} style={{ position: 'relative' }}><input className="input" style={{ height: 28, fontSize: 'var(--t-sm)' }} value={h} placeholder={`Col ${ci + 1}`} onChange={(e) => setHeader(ci, e.target.value)} />{cols > 1 && <button type="button" className="muted" style={{ marginLeft: 6, border: 0, background: 'none', cursor: 'pointer' }} title="Delete column" onClick={() => delCol(ci)}>×</button>}</th>))}
          <th style={{ width: 32 }}><button type="button" className="muted" style={{ border: 0, background: 'none', cursor: 'pointer' }} title="Add column" onClick={addCol}>+</button></th>
        </tr></thead>
        <tbody>
          {rows.map((r, ri) => (<tr key={ri}>{fix(r).map((c, ci) => (<td key={ci}><MentionCell className="input" style={{ height: 28, fontSize: 'var(--t-sm)' }} value={c} onChange={(v) => setCell(ri, ci, v)} /></td>))}<td style={{ width: 32 }}><button type="button" className="muted" style={{ border: 0, background: 'none', cursor: 'pointer' }} title="Delete row" onClick={() => delRow(ri)}>×</button></td></tr>))}
        </tbody>
      </table>
      <div className="row gap2">
        <Button variant="ghost" size="sm" onClick={addRow}>+ Add row</Button>
        <Button variant="ghost" size="sm" onClick={convert} title="Upgrade to a database — typed properties, views, filters, formulas">⇗ Convert to database</Button>
      </div>
    </div>
  );
}

function MediaBlock({ block, onChange, locked = false }) {
  const [editing, setEditing] = useState(!block.url && !locked);
  const [val, setVal] = useState(block.url || '');
  if (editing) {
    return (
      <div className="row gap2" style={{ margin: '6px 0' }}>
        <input className="input grow" autoFocus value={val} disabled={locked} placeholder="Paste an image URL…"
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { onChange(block.id, { url: val }); setEditing(false); } if (e.key === 'Escape') setEditing(false); }} />
        <Button size="sm" variant="accent" disabled={locked} onClick={() => { if (locked) return; onChange(block.id, { url: val }); setEditing(false); }}>Embed</Button>
      </div>
    );
  }
  return (
    <figure style={{ margin: '10px 0' }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={block.url} alt={block.caption || ''} style={{ maxWidth: '100%', borderRadius: 'var(--r)', border: '1px solid var(--hairline)' }} />
      <figcaption><input className="input" disabled={locked} style={{ marginTop: 6, border: 0, background: 'none', fontSize: 'var(--t-xs)', color: 'var(--text-3)' }} value={block.caption || ''} placeholder="Add a caption…" onChange={(e) => onChange(block.id, { caption: e.target.value })} /></figcaption>
    </figure>
  );
}

// The bookmark url is USER-SUPPLIED and the card is rendered as a live link (and an <img>) for every
// workspace member, so gate both by scheme — a `javascript:`/`data:text-html` href must never become
// clickable, and only a real image source may be painted.
const safeLinkHref = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '');
const safeImgSrc = (u) => (/^(https?:\/\/|data:image\/)/i.test(String(u || '')) ? String(u) : '');
const urlHost = (u) => { try { return new URL(u).hostname.replace('www.', ''); } catch { return String(u || ''); } };

/* BookmarkBlock — a REAL link card (was a styled URL string that a plain click could not even open:
   the old renderer preventDefault'ed the anchor to enter edit mode, so only ⌘-click followed the link).
   Now: the whole card is a genuine <a target="_blank"> and editing moved to its own explicit button.
   The metadata (title · description · site · preview image) comes from GET /api/pages/unfurl, which
   degrades to null — so a blocked/offline host still lands as the plain {url, title:url} card this
   block has always produced, and every already-saved bookmark (title === url, no metadata) renders. */
function BookmarkBlock({ block, onChange, locked = false }) {
  const [editing, setEditing] = useState(!block.url && !locked);
  const [val, setVal] = useState(block.url || '');
  const [busy, setBusy] = useState(false);
  const [icoBad, setIcoBad] = useState(false);

  const commitUrl = async () => {
    const raw = String(val || '').trim();
    if (!raw) { setEditing(false); return; }
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;   // "example.com" is a link too
    setBusy(true);
    const meta = await unfurlUrl(url);   // never throws — returns null when the fetch is refused
    setBusy(false);
    onChange(block.id, {
      url: (meta && meta.url) || url,
      title: (meta && meta.title) || url,
      description: (meta && meta.description) || '',
      site: (meta && meta.site) || urlHost(url),
      favicon: (meta && meta.favicon) || '',
      image: (meta && meta.image) || '',
    });
    setIcoBad(false);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="row gap2" style={{ margin: '6px 0' }}>
        <input className="input grow" autoFocus value={val} disabled={locked || busy} placeholder="Paste a link…"
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') commitUrl(); if (e.key === 'Escape') setEditing(false); }} />
        <Button size="sm" variant="accent" disabled={locked || busy} onClick={() => { if (!locked) commitUrl(); }}>{busy ? 'Loading…' : 'Embed'}</Button>
      </div>
    );
  }

  const href = safeLinkHref(block.url);
  const host = block.site || urlHost(block.url);
  // No favicon in the stored metadata → fall back to the SITE'S OWN /favicon.ico (never a third-party
  // favicon proxy, which would leak every bookmarked host to it). onError hides it when the site has none.
  const ico = safeImgSrc(block.favicon) || (href ? `${new URL(href).origin}/favicon.ico` : '');
  const img = safeImgSrc(block.image);
  const title = block.title || block.url || '';
  return (
    <div className="pg-bm">
      <a className="pg-bm__link" href={href || undefined} target="_blank" rel="noreferrer noopener"
        title={block.url || ''} aria-disabled={href ? undefined : true}>
        <span className="pg-bm__main">
          <span className="pg-bm__t">{title}</span>
          {block.description ? <span className="pg-bm__d">{block.description}</span> : null}
          <span className="pg-bm__foot">
            {ico && !icoBad
              /* eslint-disable-next-line @next/next/no-img-element */
              ? <img className="pg-bm__ico" src={ico} alt="" onError={() => setIcoBad(true)} />
              : null}
            <span className="pg-bm__host mono">{host}</span>
          </span>
        </span>
        {img
          /* eslint-disable-next-line @next/next/no-img-element */
          ? <img className="pg-bm__img" src={img} alt="" />
          : null}
      </a>
      {!locked ? (
        <button type="button" className="pg-bm__edit" title="Change the link"
          onClick={() => { setVal(block.url || ''); setEditing(true); }}>
          <Icon name="edit" size={12} />
        </button>
      ) : null}
    </div>
  );
}

function SubpageBlock({ block, onOpenPage }) {
  return (
    <button type="button" className="row gap2" style={{ margin: '6px 0', padding: '9px 10px', border: '1px solid var(--hairline)', borderRadius: 'var(--r)', background: 'var(--fill)', width: '100%', textAlign: 'left', cursor: 'pointer' }} onClick={() => block.page_id && onOpenPage && onOpenPage(block.page_id)}>
      <span style={{ fontSize: 16 }}>{block.icon || '📄'}</span>
      <span className="grow" style={{ fontSize: 'var(--t-sm)' }}>{block.label || 'Untitled'}</span>
      <span className="faint">›</span>
    </button>
  );
}

// A compact 3×3 dot-grid drag grip (replaces the single dots icon). The dots are EQUALLY spaced
// horizontally and vertically (identical 2.5 gaps), small, so it reads as a clean "grab to move" grip.
function DotGrid({ size = 11 }) {
  const p = [1.5, 4, 6.5];   // same coordinates on both axes → equal H and V spacing
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" aria-hidden="true" style={{ display: 'block' }}>
      {p.map((cy) => p.map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="0.9" fill="currentColor" />))}
    </svg>
  );
}

// "AI is working" = <AiDotField> (a wave of tiny dots spread over the box being changed). The old
// labelled pill that lived here is gone — see AiDotField.js.

function BlockRow({ block, n, ph, drag, onChange, onEnter, onMerge, onArrow, onSlash, onIndent, onMd, onSelToolbar, onMention, members, onAction, onCopy, onExport, onToggleCollapse, registerEl, dragging, onMoveStart, dragMovedRef, headings, onJump, onAi, onAiGen, aiBusy, locked, onOpenPage, onNavigate, pid }) {
  const [menu, setMenu] = useState(null);   // null | 'main' | 'turn' | 'color' | 'ai'
  const [menuRect, setMenuRect] = useState(null);   // fixed-position anchor for the block menu (escapes column/gutter clipping)
  const text = <EditableText block={block} n={n} ph={ph} locked={locked} members={members} onChange={onChange} onEnter={onEnter} onMerge={onMerge} onArrow={onArrow} onSlash={onSlash} onIndent={onIndent} onMd={onMd} onSelToolbar={onSelToolbar} onMention={onMention} registerEl={registerEl} />;
  let body;
  if (block.type === 'divider') body = <hr className="doc__divider" />;
  else if (block.type === 'database') body = <PageDatabase block={block} onChange={onChange} locked={locked} />;
  else if (block.type === 'embed') body = <EmbedBlock block={block} onChange={locked ? undefined : onChange} locked={locked} />;
  else if (block.type === 'initiative_view') body = <InitiativeView block={block} onChange={locked ? undefined : onChange} locked={locked} />;
  else if (block.type === 'storage_file') body = <StorageFileBlock block={block} onChange={locked ? undefined : onChange} onNavigate={onNavigate} locked={locked} />;
  else if (block.type === 'spreadsheet') body = <SheetBlock block={block} pid={pid} onChange={onChange} locked={locked} />;
  else if (block.type === 'html_artifact') body = <HtmlBlock block={block} />;
  else if (block.type === 'subpage') body = <SubpageBlock block={block} onOpenPage={onOpenPage} />;
  else if (block.type === 'equation') body = <EquationBlock block={block} onChange={onChange} locked={locked} />;
  else if (block.type === 'table_of_contents') body = <TocBlock headings={headings} onJump={onJump} />;
  else if (block.type === 'table') body = <fieldset disabled={locked} style={{ border: 0, minWidth: 0, margin: 0, padding: 0 }}><EditableTable block={block} onChange={onChange} /></fieldset>;
  else if (block.type === 'image') body = <MediaBlock block={block} onChange={onChange} locked={locked} />;
  else if (block.type === 'bookmark') body = <BookmarkBlock block={block} onChange={onChange} locked={locked} />;
  else if (block.type === 'to_do') body = <div className="row gap2" style={{ alignItems: 'flex-start' }}><input type="checkbox" disabled={locked} style={{ marginTop: 6 }} checked={!!block.checked} onChange={(e) => onChange(block.id, { checked: e.target.checked })} /><div className="grow" style={block.checked ? { color: 'var(--text-3)', textDecoration: 'line-through' } : undefined}>{text}</div></div>;
  else if (block.type === 'toggle') body = (
    <div className="pg-toggle row gap2" style={{ alignItems: 'flex-start' }}>
      <button type="button" className="pg-toggle-caret" disabled={locked} aria-label={block.collapsed ? 'Expand' : 'Collapse'}
        style={{ transform: block.collapsed ? 'none' : 'rotate(90deg)' }}
        onMouseDown={(e) => { e.preventDefault(); if (!locked) onToggleCollapse(block.id); }}><Icon name="chevRight" size={13} /></button>
      <div className="grow">{text}</div>
    </div>
  );
  else if (block.type === 'callout') body = <div className={`callout${block.color === 'blue' || block.color === 'accent' ? ' callout--accent' : ''}`}><button type="button" disabled={locked} className="callout__i" style={{ border: 0, background: 'none', cursor: locked ? 'default' : 'pointer', padding: 0 }} onClick={() => onChange(block.id, { icon: nextIcon(block.icon) })} title="Change icon">{block.icon || '💡'}</button><div className="grow">{text}</div></div>;
  else if (block.type === 'bulleted_list_item') body = <div className="row gap2" style={{ alignItems: 'flex-start' }}><span className="faint pg-bullet" style={{ marginTop: 2 }}>•</span><div className="grow">{text}</div></div>;
  else if (block.type === 'numbered_list_item') body = <div className="row gap2" style={{ alignItems: 'flex-start' }}><span className="mono faint pg-bullet" style={{ marginTop: 2 }}>{n}.</span><div className="grow">{text}</div></div>;
  else if (block.type === 'quote') body = <div className="doc__quote">{text}</div>;
  else if (block.type === 'code') body = (
    <div className="pg-code">
      <span className="pg-code__lang">{block.language || 'code'}</span>
      {text}
    </div>
  );
  else body = text;

  const pad = (block.depth || 0) * 24;
  // The block menu is anchored via <Floating> — PORTALED to <body> so it escapes the
  // .doc__handle's hover-opacity (which used to make the menu translucent → content
  // bled through), the .app zoom-density ancestor (app.css `.app{zoom:...}`, which
  // mis-scales a plain position:fixed popover left nested inside it), and any gutter
  // clipping — and measured against its OWN real height so it flips above / clamps
  // horizontally instead of running off the bottom/edge of the screen. All the
  // onMouseDown/onAction/setMenu handlers are unchanged, so every item still fires.
  const blockMenu = menu && menuRect ? (
    <Floating anchor={menuRect} className="menu pg-block-menu" zIndex={320} gap={6} onDismiss={() => setMenu(null)}
      onMouseDown={(e) => e.preventDefault()} style={{ minWidth: 208, maxHeight: 340, overflowY: 'auto' }}>
      {menu === 'main' && (<>
        {!NON_TEXT_TYPES.includes(block.type) ? <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); setMenu('ai'); }}><span>✦</span><span className="menu__item-t">Ask AI</span><span className="faint">›</span></div> : null}
        <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); setMenu('turn'); }}><span>⇄</span><span className="menu__item-t">Turn into</span><span className="faint">›</span></div>
        {isColorable(block.type) ? <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); setMenu('color'); }}><span>A</span><span className="menu__item-t">Color</span><span className="faint">›</span></div> : null}
        <div className="menu__sep" />
        {/* Copy the WHOLE block to the system clipboard — the block, not the text inside it. Pasting
            it back into a page rebuilds the block; pasting it anywhere else gives readable
            markdown/HTML. Offered for every type, and (unlike everything below it) NOT gated on
            `locked`: reading a page you may only view is allowed. */}
        <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); setMenu(null); onCopy && onCopy(block.id); }}><span>⧉</span><span className="menu__item-t">Copy block</span><span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>⌘C</span></div>
        {/* Export THIS block on its own — the same three serializers the page ⋯ menu uses, so one
            block leaves as the same document a whole page would. Like Copy, not gated on `locked`. */}
        <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); setMenu('export'); }}><span>↧</span><span className="menu__item-t">Export block</span><span className="faint">›</span></div>
        <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'duplicate'); setMenu(null); }}><span>⧉</span><span className="menu__item-t">Duplicate</span></div>
        <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'up'); setMenu(null); }}><span>↑</span><span className="menu__item-t">Move up</span></div>
        <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'down'); setMenu(null); }}><span>↓</span><span className="menu__item-t">Move down</span></div>
        {block.row ? <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onChange(block.id, { row: undefined, span: undefined, col: undefined }); setMenu(null); }}><span>⤺</span><span className="menu__item-t">Full width</span></div> : null}
        <div className="menu__sep" />
        <div className="menu__item menu__item--danger" role="button" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'delete'); setMenu(null); }}><span>🗑</span><span className="menu__item-t">Delete</span></div>
      </>)}
      {menu === 'export' && (<>
        <div className="menu__group">Export this block</div>
        <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); setMenu(null); onExport && onExport(block.id, 'html'); }}><span>🌐</span><span className="menu__item-t">HTML (.html)</span></div>
        <div className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); setMenu(null); onExport && onExport(block.id, 'pdf'); }}><span>📄</span><span className="menu__item-t">PDF (print)</span></div>
      </>)}
      {menu === 'ai' && (<>
        <div className="menu__group" style={{ fontFamily: 'var(--mono)', fontSize: 9, textTransform: 'uppercase', letterSpacing: '.1em', color: 'var(--text-3)', padding: '6px 9px 2px' }}>✦ AI assistant</div>
        {aiActionsFor(block.type).map((a) => (<div key={a.id} className="menu__item" role="button" aria-disabled={!!aiBusy} onMouseDown={(e) => { e.preventDefault(); setMenu(null); if (a.id === 'generate') { onAiGen && onAiGen(block.id); } else { onAi(block.id, a.id); } }}><span>{a.icon}</span><span className="menu__item-t">{a.label}</span></div>))}
      </>)}
      {menu === 'turn' && TURN_MENU(block.type).map((t) => (<div key={t.type} className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'turn', t.type); setMenu(null); }}><span style={{ width: 20, textAlign: 'center', flex: 'none' }}>{t.icon}</span><span className="menu__item-t">{t.label}</span>{t.type === block.type ? <span className="menu__item-ck"><Icon name="check" size={12} /></span> : null}</div>))}
      {menu === 'color' && (<>
        <div className="menu__group pg-cgroup">Text color</div>
        {COLORS.map((c) => (<div key={c.key} className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onChange(block.id, { color: c.key }); setMenu(null); }}><span style={{ width: 14, height: 14, borderRadius: '50%', background: c.sw, display: 'inline-block', flex: 'none', border: c.key === '' ? '1px solid var(--hairline)' : undefined }} /><span className="menu__item-t">{c.label}</span>{(block.color || '') === c.key ? <span className="menu__item-ck"><Icon name="check" size={12} /></span> : null}</div>))}
        <div className="menu__sep" />
        <div className="menu__group pg-cgroup">Background</div>
        {BG_COLORS.map((c) => (<div key={`bg${c.key}`} className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onChange(block.id, { bg: c.key }); setMenu(null); }}><span style={{ width: 14, height: 14, borderRadius: 4, background: c.key ? (BG_HEX[c.key] || 'transparent') : 'transparent', border: '1px solid var(--hairline)', display: 'inline-block', flex: 'none' }} /><span className="menu__item-t">{c.label}</span>{(block.bg || '') === c.key ? <span className="menu__item-ck"><Icon name="check" size={12} /></span> : null}</div>))}
      </>)}
    </Floating>
  ) : null;
  const bg = block.bg && BG_HEX[block.bg];
  return (
    <div className="doc__row" style={{ paddingLeft: pad, opacity: dragging ? 0.4 : undefined, transition: 'opacity var(--d1)' }}>
      <span className="doc__handle pg-gutter">
        {!locked && <>
        <button type="button" className="pg-gutter-btn" title="Add block below" onMouseDown={(e) => { e.preventDefault(); onAction(block.id, 'add'); }}><Icon name="plus" size={15} /></button>
        <button type="button" className="pg-gutter-btn pg-gutter-btn--grab" title="Drag to move · click for actions"
          onPointerDown={(e) => { if (onMoveStart) onMoveStart(e); }}
          onClick={(e) => { if (dragMovedRef && dragMovedRef.current) { dragMovedRef.current = false; return; } setMenuRect(e.currentTarget.getBoundingClientRect()); setMenu((m) => (m ? null : 'main')); }}
          onBlur={() => setTimeout(() => setMenu(null), 160)}><DotGrid /></button>
        {blockMenu}
        </>}
      </span>
      {/* `pg-blockbody` is `position:relative` (pages.css) so the AI dot field can cover exactly
          THIS block — the box the AI is rewriting — instead of sitting under it as a chip. */}
      <div className="pg-blockbody" style={{ minWidth: 0, textAlign: block.align || undefined, background: bg || undefined, borderRadius: bg ? 'var(--r-sm)' : undefined, padding: bg ? '3px 10px' : undefined }}>
        {body}
        {/* `aiBusy` arrives as the action STRING. An ADD action paints its own blank row instead (see
            the aiRowEl placeholder in the render loop), so the source block is never veiled twice. */}
        {aiBusy && !AI_ADDS.has(aiBusy) ? <AiDotField label={AI_BUSY_LABEL[aiBusy] || 'Working…'} /> : null}
      </div>
    </div>
  );
}

const ICONS = ['💡', '⚠️', '✅', '📌', 'ℹ️', '🔥', '⭐', '❓', '📝', '🚀'];
const nextIcon = (cur) => ICONS[(ICONS.indexOf(cur) + 1) % ICONS.length];

/* Is this keystroke happening inside an embedded spreadsheet?
   The page's ⌘Z / ⌘+ / ⌘− bindings are CAPTURE-phase on window/document, so they fire BEFORE the
   spreadsheet ever sees the key — which would make ⌘Z undo the page's block array while the user
   is undoing a cell edit, and ⌘+ zoom the page instead of the grid. The child cannot defend itself
   (a bubble-phase stopPropagation is too late for capture, and a capture-phase one would break
   Univer's OWN shortcuts), so the guard belongs here, on the handlers that would hijack.
   `[class*="univer"]` is checked too because Univer PORTALS its cell editor and menus to <body>,
   outside `.pg-sheet` — activeElement is then not a descendant of the block at all. */
function inEmbeddedSheet(e) {
  const hit = (el) => !!(el && el.closest && (el.closest('.pg-sheet') || el.closest('[class*="univer"]')));
  return hit(e && e.target) || hit(typeof document !== 'undefined' ? document.activeElement : null);
}

/* Is this element some OTHER editing surface than a block's own text island?
   A page holds many of them and every one must keep its native ⌘A / ⌘C / ⌘V: the page title, the
   cover-URL box, simple-table headers, database cells and their title, the equation textarea, the
   sheet title, the comment composer, the slash/mention search boxes, the "Generate with AI" prompt.
   Univer additionally PORTALS its cell editor to <body>, where it is identified by id, not class —
   `inEmbeddedSheet`'s `.pg-sheet` / `[class*="univer"]` selectors do not see it there, so the two
   id/attribute selectors below are the ones that actually protect a spreadsheet cell. */
function inForeignEditor(el) {
  if (!el || !el.closest) return false;
  if (el.closest('input,textarea,select')) return true;
  if (el.closest('[data-u-comp],[id^="__editor_"]')) return true;         // Univer, portaled to <body>
  if (el.closest('.menu,.pg-seltb,.pg-aigen,.pc-root,.pgh-panel')) return true;   // popovers + side panels
  // Any OTHER contentEditable — chiefly MentionCell (database / simple-table cells), which shares
  // `role="textbox"` and `isContentEditable` with a block island and is only told apart by the class
  // `.doc-editable`, which EditableText emits at exactly one site.
  const ce = el.closest('[contenteditable="true"],[contenteditable=""]');
  return !!(ce && !ce.classList.contains('doc-editable'));
}


function SlashMenu({ state, onPick, onClose }) {
  const q = (state.q || '').toLowerCase();
  const items = TYPES.filter((t) => !q || t.label.toLowerCase().includes(q) || t.type.includes(q));
  useEffect(() => { const h = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  if (!items.length) return null;
  const r = state.rect || state.el.getBoundingClientRect();
  // Anchored via <Floating> — PORTALED to <body> (escapes the .app zoom-density ancestor, see
  // app.css `.app{zoom:...}`, which mis-scales a position:fixed popover left nested inside it) and
  // measured against its OWN real height so it flips above / clamps instead of running off-screen.
  return (
    /* WHY THIS IS NOT `useMenu`, unlike every other Pages menu.
       A slash menu filters from what the user is typing IN THE DOCUMENT — the query lives in the
       block, not in the popover — and the imperative primitive opens with a fixed item list and its
       own search box, which would fight that. It also needs `onMouseDown` + preventDefault so the
       text selection and caret survive the click, which a generic menu item does not do.
       So it keeps its own behaviour and adopts the primitive's MARKUP instead: the same emoji
       visual, `.menu__item-t` for the label and `.menu__item-sub` for the hint, so it reads as the
       same control rather than a look-alike with hand-rolled spans. */
    <Floating anchor={r} className="menu" zIndex={1100} gap={6} onDismiss={onClose} style={{ minWidth: 260, maxHeight: 320, overflowY: 'auto' }}>
      {items.map((t) => (
        <div key={t.type} className="menu__item" role="button"
             onMouseDown={(e) => { e.preventDefault(); onPick(state.id, t.type); }}>
          <span className="menu__emoji" aria-hidden="true"
                style={{ fontSize: 14, lineHeight: 1, width: 14, textAlign: 'center', flex: 'none' }}>{t.icon}</span>
          <span className="menu__item-t">{t.label}</span>
          {t.hint ? <span className="menu__item-sub">{t.hint}</span> : null}
        </div>
      ))}
    </Floating>
  );
}

// The Notion-style selection toolbar: turn-into · bold/italic/strike/code · link · color · align ·
// comment · Ask AI. Buttons use onMouseDown+preventDefault so the text selection is never lost; the
// selection ops act on the STORED range (tb.start/end) so a submenu stealing focus is harmless.
function SelToolbar({ tb, block, onMark, onTurn, onColor, onAlign, onLink, onComment, onAi }) {
  const [sub, setSub] = useState(null);   // 'turn' | 'color' | 'align' | 'link' | 'ai'
  const [linkVal, setLinkVal] = useState('');
  const barRef = useRef(null);
  // {top,left,up} — measured placement. `up` flips the submenus above the bar when the bar itself
  // is sitting low enough that a 300px-tall submenu would run off the bottom of the screen.
  const [pos, setPos] = useState(null);
  const key = tb ? `${tb.id}:${tb.start}:${tb.end}` : '';
  useEffect(() => { setSub(null); setLinkVal(''); }, [key]);

  // MEASURED placement, portaled to <body>. Previously this was a bare `position:fixed` div rendered
  // INSIDE `.app{zoom:var(--zoom)}` — so its viewport-px coords were re-scaled by the zoom — and its
  // clamp assumed a 46px × 360px toolbar instead of measuring the real one. Now: portal (escapes the
  // zoom, like every other Pages popover), real offsetWidth/Height, prefer ABOVE the selection,
  // drop below only when there is genuinely no room, and clamp both axes.
  const selTop = tb ? tb.selTop : 0;
  const selLeft = tb ? tb.left : 0;
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el || !tb) { setPos(null); return undefined; }
    const place = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      const vw = window.innerWidth, vh = window.innerHeight, pad = 8;
      let top = selTop - h - 8;                                   // above the selection (preferred)
      if (top < pad) top = selTop + 24;                           // no room → just below the line
      top = Math.max(pad, Math.min(top, vh - h - pad));
      const left = Math.max(pad, Math.min(selLeft, vw - w - pad));
      setPos({ top, left, up: top + h + 310 > vh });              // 310 ≈ the tallest submenu + gap
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', place);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', place); };
  }, [tb, selTop, selLeft, sub]);

  if (!tb) return null;
  const type = block ? block.type : 'paragraph';
  const cur = SEL_TURN.find((t) => t.type === type) || SEL_TURN[0];
  const aiActions = aiActionsFor(type);
  const B = (props) => <button type="button" className="pg-seltb__b" onMouseDown={(e) => e.preventDefault()} {...props} />;
  return createPortal(
    <div className="atmos-ui" style={{ position: 'fixed', inset: 0, zIndex: 320, pointerEvents: 'none' }}>
    <div ref={barRef} className={`pg-seltb${pos && pos.up ? ' pg-seltb--up' : ''}`}
      style={{ position: 'fixed', top: pos ? pos.top : -9999, left: pos ? pos.left : -9999, visibility: pos ? 'visible' : 'hidden', pointerEvents: 'auto' }}
      onMouseDown={(e) => e.preventDefault()}>
      <B className="pg-seltb__b pg-seltb__turn" title="Turn into" onClick={() => setSub((s) => (s === 'turn' ? null : 'turn'))}><span className="pg-seltb__ico">{cur.icon}</span>{cur.label}<span className="pg-seltb__caret">▾</span></B>
      <span className="pg-seltb__sep" />
      <B title="Bold (⌘B)" onClick={() => onMark('**')}><b>B</b></B>
      <B title="Italic (⌘I)" onClick={() => onMark('*')}><i style={{ fontFamily: 'Georgia, serif' }}>i</i></B>
      <B title="Strikethrough" onClick={() => onMark('~~')}><s>S</s></B>
      <B className="pg-seltb__b pg-seltb__mono" title="Inline code (⌘E)" onClick={() => onMark('`')}>{'<>'}</B>
      <B title="Link" onClick={() => setSub((s) => (s === 'link' ? null : 'link'))}><Icon name="link" size={13} /></B>
      <span className="pg-seltb__sep" />
      <B className="pg-seltb__b pg-seltb__color" title="Color" onClick={() => setSub((s) => (s === 'color' ? null : 'color'))}><span style={{ borderBottom: `2px solid ${block && block.color ? (COLOR_HEX[block.color] || 'currentColor') : 'currentColor'}`, lineHeight: 1 }}>A</span><span className="pg-seltb__caret">▾</span></B>
      <B title="Align" onClick={() => setSub((s) => (s === 'align' ? null : 'align'))}><span style={{ fontSize: 14, lineHeight: 1 }}>≣</span><span className="pg-seltb__caret">▾</span></B>
      <span className="pg-seltb__sep" />
      <B title="Comment on selection" onClick={onComment}><span style={{ fontSize: 13 }}>💬</span></B>
      <B className="pg-seltb__b pg-seltb__ai" title="Ask AI" onClick={() => setSub((s) => (s === 'ai' ? null : 'ai'))}><Icon name="ai" size={13} />AI</B>

      {sub === 'turn' && (
        <div className="pg-seltb__menu menu">
          {SEL_TURN.map((t) => (<div key={t.type} className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onTurn(t.type); }}><span style={{ width: 20, textAlign: 'center', flex: 'none' }}>{t.icon}</span><span className="menu__item-t">{t.label}</span>{t.type === type ? <span className="menu__item-ck"><Icon name="check" size={12} /></span> : null}</div>))}
        </div>
      )}
      {sub === 'color' && (
        <div className="pg-seltb__menu menu">
          {COLORS.map((c) => (<div key={c.key} className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onColor(c.key); }}><span style={{ width: 14, height: 14, borderRadius: '50%', background: c.sw, display: 'inline-block', flex: 'none' }} /><span className="menu__item-t">{c.label}</span>{(block && (block.color || '')) === c.key ? <span className="menu__item-ck"><Icon name="check" size={12} /></span> : null}</div>))}
        </div>
      )}
      {sub === 'align' && (
        <div className="pg-seltb__menu menu">
          {[['', 'Left'], ['center', 'Center'], ['right', 'Right']].map(([v, l]) => (<div key={v || 'left'} className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onAlign(v); }}><span className="menu__item-t">{l}</span>{((block && block.align) || '') === v ? <span className="menu__item-ck"><Icon name="check" size={12} /></span> : null}</div>))}
        </div>
      )}
      {sub === 'ai' && (
        <div className="pg-seltb__menu menu">
          {aiActions.map((a) => (<div key={a.id} className="menu__item" role="button" onMouseDown={(e) => { e.preventDefault(); onAi(a.id); }}><span style={{ width: 18, textAlign: 'center', flex: 'none' }}>{a.icon}</span><span className="menu__item-t">{a.label}</span></div>))}
        </div>
      )}
      {sub === 'link' && (
        <div className="pg-seltb__menu menu" style={{ padding: 8 }}>
          <input className="input" autoFocus placeholder="Paste a link, press Enter" value={linkVal} style={{ width: 220 }}
            onMouseDown={(e) => e.stopPropagation()}
            onChange={(e) => setLinkVal(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const u = linkVal.trim(); if (u) onLink(u); } if (e.key === 'Escape') setSub(null); }} />
        </div>
      )}
    </div>
    </div>,
    document.body,
  );
}

// The "Generate with AI" inline prompt — a small floating input anchored to the block. Enter / Generate
// runs pageAi(action:'generate') and writes the result into the block. No browser popups.
function AiGenPrompt({ state, onSubmit, onClose }) {
  const [v, setV] = useState('');
  if (!state || !state.rect) return null;
  return (
    <Floating anchor={state.rect} className="menu pg-aigen" zIndex={1200} gap={6} onDismiss={onClose} style={{ padding: 12, minWidth: 360, maxWidth: 440 }}>
      <div className="row gap2" style={{ marginBottom: 8, fontSize: 'var(--t-xs)', color: 'var(--accent)', fontWeight: 600 }}><Icon name="ai" size={13} /> Generate with AI</div>
      {/* A TEXTAREA, not a one-line input: `.input` is a 32px control, so an instruction longer than a
          few words scrolled sideways inside it. `.pg-ai-ta` (pages.css) gives it real height. ⌘/Ctrl+Enter
          submits — matching the table's Fill-with-AI box — and plain Enter now writes a newline. */}
      <textarea className="input pg-ai-ta" rows={3} autoFocus placeholder="Describe what to write…" value={v} onChange={(e) => setV(e.target.value)} style={{ width: '100%' }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit(v.trim()); } if (e.key === 'Escape') onClose(); }} />
      <div className="row gap2" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
        <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button size="sm" variant="accent" className="pg-ai-cta" disabled={!v.trim()} onClick={() => onSubmit(v.trim())}>Generate</Button>
      </div>
    </Floating>
  );
}

export default function PageEditor({ pid, onMeta, crumbs, onOpenCrumb, onAddSubpage, onCreateChild, onNavigate }) {
  const [page, setPage] = useState(null);
  const [err, setErr] = useState(null);
  const [blocks, setBlocks] = useState([]);
  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState('');
  const [cover, setCover] = useState('');
  const [slash, setSlash] = useState(null);
  const [mention, setMention] = useState(null);
  const [members, setMembers] = useState(cachedMembers());
  const [emojiOpen, setEmojiOpen] = useState(null);
  const [iconWorkspace, setIconWorkspace] = useState(null);   // {logo,slug,name} for the picker's company-logo option   // { top, bottom, left, x } anchor rect while the page-icon picker is open
  const emojiClosedAt = useRef(0);                    // see the icon button's onClick — makes it a real toggle
  const closeEmoji = useCallback(() => { emojiClosedAt.current = Date.now(); setEmojiOpen(null); }, []);
  const [coverEdit, setCoverEdit] = useState(false);
  const [saved, setSaved] = useState('saved');
  const [tb, setTb] = useState(null);   // selection toolbar
  // ── WHOLE-BLOCK selection ──────────────────────────────────────────────────────────────────────
  // The ids currently selected AS BLOCKS (⌘A escalation · a drag across blocks · shift-click), as
  // opposed to a text range inside one block. This is what ⌘C/⌘X/⌘V and Delete act on, and what the
  // accent wash paints. Focus deliberately STAYS in the block island the user came from, so the
  // browser still fires copy/cut/paste there and no hidden focus-catcher is needed.
  const [selIds, setSelIds] = useState([]);
  const [dragId, setDragId] = useState(null);
  const [visibility, setVisibility] = useState('public');
  const [canManage, setCanManage] = useState(true);   // only the page's creator may change sharing / lock
  const [lockField, setLockField] = useState(false);  // the owner's "Lock page" freeze (read-only for all)
  const [collab, setCollab] = useState(false);        // public page: the workspace may EDIT together (live)
  const [verified, setVerified] = useState(false);
  const [aiBusy, setAiBusy] = useState(null);     // { id, action } of the block currently being AI-processed
  // WHERE the AI placeholder ROW renders: { beforeId } (the line above that block) | { atTop } | { atEnd }.
  // null = no placeholder row (an in-place rewrite veils its own block instead).
  const [aiRow, setAiRow] = useState(null);
  const [showComments, setShowComments] = useState(false);
  const [commentAnchor, setCommentAnchor] = useState(null);   // { block_id, quote } when commenting on a selection
  const [showHistory, setShowHistory] = useState(false);
  // The version-history DIFF, published up by <PageHistory> ({blocks, statusById, label, …}). While it
  // is set the document body renders that version read-only with the changed regions tinted, INSTEAD of
  // the editable blocks. PageHistory pushes `null` on unmount, so closing the panel restores the normal
  // page with nothing left behind — no residual class, no inline style.
  const [histDiff, setHistDiff] = useState(null);
  const [commentCount, setCommentCount] = useState(0);
  // bumped when a save reports that comments were pruned (their anchored text was fully deleted) → the
  // count and the open panel both re-fetch instead of showing cards that no longer exist
  const [commentsTick, setCommentsTick] = useState(0);
  const [coverBusy, setCoverBusy] = useState(false);
  const coverFileRef = useRef(null);

  /* Escape closes the cover picker from ANYWHERE while it is open. It was bound only to the URL
     input's own onKeyDown, so it stopped working the instant focus moved to the Upload button —
     which is exactly when a user who has changed their mind reaches for it. */
  useEffect(() => {
    if (!coverEdit) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setCoverEdit(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [coverEdit]);

  // ── PAGE ZOOM + SIDE-PANEL FIT ────────────────────────────────────────────────────────────────
  // `zoom` is the user's own setting (⌘+ / ⌘- / ⌘0 and the % control top-right). `fit` is an
  // AUTOMATIC scale-down applied while a side panel is docked, so the document keeps fitting the
  // card that just got narrower instead of spilling past its right edge. The two multiply, and the
  // product is written onto `.doc` as CSS `zoom` (not `transform`) so the flow, the caret geometry
  // and the scroll height all stay correct. Nested `zoom` multiplies cleanly with the shell's own
  // `.app{zoom}` — the Data graph already relies on that.
  const padRef = useRef(null);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(1);
  const baseWRef = useRef(0);              // pad width with NO panel open — the fit reference
  const [zoomMenu, setZoomMenu] = useState(null);
  const openPanel = showHistory ? 'history' : showComments ? 'comments' : null;

  // Tell the shell WHICH panel is open so the main card can reserve exactly its width (pages.css).
  // The panels are `position:fixed` portals on <body> — deliberately, so they escape `.app{zoom}` —
  // which is why nothing in the layout knew about them and they simply painted over the page.
  useEffect(() => {
    const app = padRef.current && padRef.current.closest('.app');
    if (!app) return undefined;
    if (openPanel) app.setAttribute('data-pg-panel', openPanel);
    else app.removeAttribute('data-pg-panel');
    return () => app.removeAttribute('data-pg-panel');
  }, [openPanel]);

  // AUTO FIT. Measure the editor pad: with no panel open that width is the baseline; with one open
  // the ratio of the two IS the scale that keeps the same content inside the narrower card. Clamped
  // so the page can never become unreadable. Deriving it from the PAD (never from the document's own
  // scrollWidth) keeps it non-circular — the measurement can't be changed by the zoom it produces.
  useEffect(() => {
    const el = padRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth;
      if (!w) return;
      if (!openPanel) { baseWRef.current = w; setFit(1); return; }
      const base = baseWRef.current || w;
      setFit(Math.max(0.7, Math.min(1, w / base)));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    return () => { if (ro) ro.disconnect(); };
  }, [openPanel]);

  const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
  const stepZoom = useCallback((dir) => {
    setZoom((z) => {
      if (dir === 0) return 1;
      const i = ZOOM_STEPS.findIndex((s) => Math.abs(s - z) < 0.001);
      const at = i >= 0 ? i : ZOOM_STEPS.reduce((b, s, k) => (Math.abs(s - z) < Math.abs(ZOOM_STEPS[b] - z) ? k : b), 0);
      return ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, at + dir))];
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ⌘/Ctrl + = · - · 0 — capture phase (same pattern as the undo/redo binding) so it wins before a
  // block's own handler, and preventDefault stops the BROWSER zooming the whole app instead.
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (inEmbeddedSheet(e)) return;      // the grid owns its own zoom
      const k = e.key;
      if (k === '=' || k === '+') { e.preventDefault(); stepZoom(1); }
      else if (k === '-' || k === '_') { e.preventDefault(); stepZoom(-1); }
      else if (k === '0') { e.preventDefault(); stepZoom(0); }
    };
    // window, not the pad: the shortcut must work wherever focus sits while a page is open (the
    // rail, the title, the body). PageEditor only mounts inside the Pages section, so this cannot
    // hijack ⌘+/− anywhere else in the app.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [stepZoom]);
  const hlBlockRef = useRef(null);   // the block currently washed yellow for the selected comment (fallback path)
  const hist = useRef({ past: [], future: [], lastT: 0 });   // block-array undo/redo history (Ctrl/Cmd+Z)
  const blocksStateRef = useRef([]);   // latest committed blocks (read synchronously by undo/redo)
  // Synchronous mirrors for the document-level clipboard/keyboard handlers. They are assigned during
  // render (the same pattern `applyRemoteRef` uses below) so the listeners can stay bound once and
  // still read the current value — re-registering them on every keystroke would be the alternative.
  const selRef = useRef([]);            // the live block selection
  const visibleIdsRef = useRef([]);     // rendered block order, minus anything a collapsed toggle hides
  const selAnchorRef = useRef(null);    // the fixed end of a shift-extended block range
  const clipBusyRef = useRef(false);    // one clipboard write at a time (⌘C autorepeat)
  // `onAction` (Duplicate) is defined above insertBlocks, so it reaches it through this ref rather
  // than forcing either callback to be redeclared when the other's dependencies change.
  const insertBlocksRef = useRef(null);
  selRef.current = selIds;
  const [importing, setImporting] = useState(false);
  const overId = useRef(null);
  const importRef = useRef(null);

  const revRef = useRef(0);
  const blockEls = useRef(new Map());
  const focusAfter = useRef(null);
  const pickAfter = useRef(null);   // block id whose type-picker the gutter "+" should open once it paints
  const saveTimer = useRef(null);
  const pendingBlocks = useRef(null);
  const saveRetry = useRef(0);     // consecutive transient-save failures → exponential backoff (survives the dev-reload race)
  const openTagRef = useRef(null); // bridges the '/initiatives' slash command (defined above) to openTagPicker (defined below)
  const metaTimer = useRef(null);

  // ── live multiplayer (all inert unless collabOn) ──
  const collabRef = useRef(null);        // the bound provider handle { applyLocalBlocks, setCursor, destroy, connected }
  const collabActiveRef = useRef(false); // true once the room is synced → collab (not REST) is the writer
  const applyRemoteRef = useRef(null);   // latest caret-preserving remote-apply closure (the mount effect calls this)
  const applyRemoteMetaRef = useRef(null);   // latest remote page-metadata apply closure (title/icon/cover/visibility)
  const selfConnRef = useRef(null);      // this connection's server-assigned id (to exclude self from presence)
  const [presence, setPresence] = useState([]);   // [{conn,user,block,color}] of everyone in the page room
  const [remoteCursors, setRemoteCursors] = useState([]);   // [{clientID,user:{name,color},cursor:{blockId,pos}}] peers' exact carets
  // ── SHARING model (page-level, owner-controlled) — the single source of the confusion the ⋯ menu now
  // resolves. A page is one of three levels: Private (only you) · Workspace can view (read-only for
  // others) · Workspace can edit (live collaboration). `collab` is the "can edit" flag for a public page.
  //   • collabOn      → bind the live room (only for a "can edit" page, and only when the build supports it).
  //   • canEditShare  → may the CURRENT user edit? owner always (unless locked); others only when can-edit.
  //   • locked        → the effective editing-disabled flag used EVERYWHERE below = the owner's Lock freeze
  //                     OR "you don't have edit permission" (view-only). One derived value → every existing
  //                     `locked` guard/prop respects sharing automatically.
  const collabOn = COLLAB_AVAILABLE && visibility === 'public' && collab;
  /* PRESENCE connects on ANY page the viewer can open — that is the whole fix for "a
     view-only reader never appears". The server admits them read-only and refuses their
     `update` frames, so connecting grants no edit rights; `collabOn` above still gates
     the CRDT editing behaviour. */
  const presenceOn = COLLAB_AVAILABLE && !!pid;
  /* The writing flag expires on its own. `presenceTick` re-renders once while anyone is marked
     writing, so the ring drops back to "here" without needing another frame from the server. It
     stops ticking the moment nobody is writing, so an idle page costs nothing. */
  const [presenceTick, setPresenceTick] = useState(0);
  const presenceNow = Date.now();
  const anyWriting = presence.some((u) => u && u.writing);
  useEffect(() => {
    if (!anyWriting) return undefined;
    const t = setTimeout(() => setPresenceTick((n) => n + 1), WRITING_DECAY_MS);
    return () => clearTimeout(t);
  }, [anyWriting, presence, presenceTick]);
  const canEditShare = canManage || (visibility === 'public' && collab);
  const locked = lockField || !canEditShare;
  // Caret helpers handed to every EditableText island via context so a focused block can re-anchor its caret
  // after a concurrent remote merge. Stable identity (recreated only when collabOn flips) → no per-keystroke
  // re-renders; null when collab is off → the flag-off editing path stays byte-identical.
  const collabCaretValue = useMemo(() => (collabOn ? {
    rel: (id, i) => (collabRef.current ? collabRef.current.caretRel(id, i) : null),
    idx: (id, r) => (collabRef.current ? collabRef.current.caretIndex(id, r) : null),
  } : null), [collabOn]);
  // the current share level (drives the ⋯ Share control); 'restricted' pages (meeting transcripts) are shown
  // as a read-only note rather than the 3-way picker.
  const shareLevel = visibility === 'private' ? 'private'
    : visibility === 'restricted' ? 'restricted'
    : (collab ? 'edit' : 'view');

  useEffect(() => {
    let live = true; setPage(null); setErr(null); setSlash(null); setTb(null);
    getPage(pid).then((p) => {
      if (!live) return;
      setPage(p); setBlocks(p.blocks && p.blocks.length ? p.blocks : [{ id: uid(), type: 'paragraph', text: '' }]);
      setTitle(p.title || ''); setIcon(p.icon || ''); setCover(p.cover || ''); setVisibility(p.visibility || 'public');
      setCanManage(p.can_manage !== false);
      setLockField(!!p.locked); setCollab(!!p.collab); setVerified(!!p.verified);
      revRef.current = p.rev || 0; setSaved('saved');
    }).catch((e) => { if (live) setErr(e.message || 'Could not load the page'); });
    setShowComments(false); setShowHistory(false);
    return () => { live = false; };
  }, [pid]);

  // the unresolved-comment badge — its OWN effect so a prune (commentsTick) re-reads the count without
  // re-fetching the whole page
  useEffect(() => {
    let live = true;
    listComments(pid).then((c) => { if (live) setCommentCount(c.filter((x) => !x.resolved).length); }).catch(() => {});
    return () => { live = false; };
  }, [pid, commentsTick]);

  useLayoutEffect(() => {
    if (focusAfter.current) {
      const { id, caret } = focusAfter.current; const el = blockEls.current.get(id);
      if (el) { el.focus(); setCaret(el, caret != null ? caret : (el.textContent || '').length); }
      focusAfter.current = null;
    }
    // The gutter "+" inserts an empty paragraph and then opens the block-type picker on it (Notion's
    // behaviour, and what the picker is FOR — before this, "+" left you an empty line and you still
    // had to know to type "/"). It has to happen here, after the paint: the new block has no DOM
    // node — and therefore no rect to anchor the popover to — until it has rendered.
    if (pickAfter.current) {
      const id = pickAfter.current; const el = blockEls.current.get(id);
      pickAfter.current = null;
      if (el) setSlash({ id, el, q: '', rect: el.getBoundingClientRect() });
    }
  });
  const registerEl = useCallback((id, el) => { if (el) blockEls.current.set(id, el); else blockEls.current.delete(id); }, []);

  // workspace members (for @mention chips) — loaded once, shared with the mention menu via the module cache
  useEffect(() => { let live = true; loadMembers().then((m) => { if (live && m && m.length) setMembers(m); }); return () => { live = false; }; }, []);

  // ── live multiplayer wiring (all guarded by collabOn → completely inert when the build flag or the ⋯ toggle is off) ──
  // REMOTE apply: adopt the merged block array WHOLESALE — including the block the local user is typing in.
  // The CRDT merge is authoritative (it already contains the local edits, applied to the Y.Text on every
  // keystroke), so adopting it can never drop a peer's characters. EditableText's repaint effect re-renders
  // the focused block's DOM to the merged text and re-anchors the caret via a relative position, so the
  // local caret stays glued to its character with zero drift and zero lost text (was: keep-local-for-focused,
  // which stranded the peer's merged chars in the DOM and let the next keystroke overwrite them).
  // Reassigned every render so the once-bound provider always calls the latest closure.
  applyRemoteRef.current = (remoteBlocks) => {
    // Mirror the server's persist-time dedupe-by-id (pages/collab.py Room.blocks): a >grace reconnect that
    // re-merges an evicted client's old CRDT lineage can transiently carry duplicate block ids in the LIVE
    // Doc; keep the FIRST occurrence so React doesn't hit duplicate-key collisions and the view matches the
    // persisted page. Deterministic (same rule as the server) → all peers converge to the same deduped view.
    // A no-op in the normal (no-dup) case.
    if (Array.isArray(remoteBlocks)) {
      const seen = new Set(); const out = [];
      for (const b of remoteBlocks) { const k = b && b.id; if (k != null && seen.has(k)) continue; if (k != null) seen.add(k); out.push(b); }
      setBlocks(out);
    } else { setBlocks(remoteBlocks); }
  };

  // REMOTE meta apply: a peer changed page title / icon / cover. Meta lives OUTSIDE the shared Y.Doc, so it
  // arrives as a plain relayed 't:meta' frame (not a CRDT update). ONLY title/icon/cover are adopted —
  // owner-only settings (visibility/collab/locked/verified) are intentionally NOT live-relayed (the server
  // drops them; they carry no authorization over the socket) and propagate via the authoritative REST path.
  // Reassigned every render so the once-bound provider calls the latest closure. Inert when collab is off.
  applyRemoteMetaRef.current = (m) => {
    if (!m || typeof m !== 'object') return;
    if (typeof m.title === 'string') setTitle(m.title);
    if (typeof m.icon === 'string') setIcon(m.icon);
    if (typeof m.cover === 'string') setCover(m.cover);
  };

  // Bind / unbind the page collaboration room. The dynamic import means yjs + the provider load ONLY when
  // the flag is on AND this effect runs — when off, nothing is imported and no WebSocket opens.
  useEffect(() => {
    // `presenceOn`, not `collabOn`: a view-only reader has to CONNECT to appear in the roster. The
    // server admits them read-only and drops any `update` they send, so this grants no edit rights.
    if (!presenceOn) return undefined;
    let handle = null; let disposed = false;
    import('@/lib/pagesCollab').then((mod) => {
      if (disposed) return;
      handle = mod.bindPageCollab(pid, {
        onBlocks: (rb) => { if (applyRemoteRef.current) applyRemoteRef.current(rb); },
        onPresence: (list, self) => {
          if (self) selfConnRef.current = self;
          // Stamp arrival time: the server announces when someone STARTS writing but has no timer to
          // announce that they stopped, so the flag decays here instead. A server-side timer would be
          // one more thing to keep alive per room for a purely cosmetic signal.
          const now = Date.now();
          setPresence((Array.isArray(list) ? list : []).map((u) => ({ ...u, _at: now })));
        },
        onAwareness: (list) => setRemoteCursors(Array.isArray(list) ? list : []),
        onMeta: (m) => { if (applyRemoteMetaRef.current) applyRemoteMetaRef.current(m); },
        onStatus: (connected) => {
          const wasActive = collabActiveRef.current;
          collabActiveRef.current = !!connected;
          if (connected) {
            // Edits made in the pre-sync window went to the REST path (React state), NOT the Y.Doc, and
            // the just-applied server seed overwrote them in React. Re-apply those pending blocks into the
            // shared doc AND React so nothing is lost and everyone converges to them.
            const pend = pendingBlocks.current;
            pendingBlocks.current = null; clearTimeout(saveTimer.current); setSaved('saved');
            if (pend && collabRef.current) {
              try { collabRef.current.applyLocalBlocks(pend); setBlocks(pend); } catch { /* ignore */ }
            }
          } else {
            // Collab was the writer: the server room bumped `rev` on each materialize (save_blocks rev=None),
            // but our revRef never followed. Drop it so the FIRST REST autosave after collab skips OCC instead
            // of a stale-rev conflict that would adopt server blocks and silently discard the just-typed edit.
            // Our local `blocks` are already current (remote applies kept them in sync), so a no-OCC write of
            // them + the new edit is correct; flush then re-seeds revRef from the server's response.
            if (wasActive) revRef.current = null;
            setPresence([]);
          }
        },
      });
      collabRef.current = handle;
    }).catch(() => { /* provider unavailable → stays on the REST autosave path */ });
    return () => {
      disposed = true;
      try { handle && handle.destroy(); } catch { /* ignore */ }
      // If collab was the active writer, the server rev has advanced past our revRef → drop it here too
      // (synchronously, before the async WS onclose) so the next REST save skips OCC instead of a stale-rev
      // conflict that would discard the edit the user types right after toggling collab off.
      if (collabActiveRef.current) revRef.current = null;
      collabRef.current = null; collabActiveRef.current = false; selfConnRef.current = null; setPresence([]); setRemoteCursors([]);
    };
  }, [pid, presenceOn]);   // the room is bound for PRESENCE; the ⋯ share level only changes who may write

  // Report the local caret's block + CHARACTER OFFSET to the room so peers get a precise remote cursor
  // (plus the coarse "someone is here" block highlight). The offset is the visible-text char count (== the
  // raw Y.Text index, see caretRectAt). Throttled ~60ms — awareness fires on every keystroke/arrow otherwise.
  useEffect(() => {
    if (!collabOn) return undefined;
    let lastT = 0; let timer = null;
    const doReport = () => {
      const h = collabRef.current; if (!h) return;
      const el = typeof document !== 'undefined' ? document.activeElement : null;
      let bid = null;
      if (el) { for (const [id, node] of blockEls.current) { if (node === el) { bid = id; break; } } }
      let off = null;
      if (bid && el) { try { off = caretOffset(el); } catch { off = null; } }
      try { h.setCursor(bid, off); } catch { /* ignore */ }
    };
    const report = () => {
      const now = Date.now();
      if (now - lastT >= 60) { lastT = now; doReport(); }
      else if (!timer) { timer = setTimeout(() => { timer = null; lastT = Date.now(); doReport(); }, 60 - (now - lastT)); }
    };
    document.addEventListener('selectionchange', report);
    window.addEventListener('focusin', report);
    return () => {
      document.removeEventListener('selectionchange', report); window.removeEventListener('focusin', report);
      if (timer) clearTimeout(timer);
    };
  }, [collabOn]);

  const flush = useCallback(async () => {
    const toSave = pendingBlocks.current; if (!toSave) return true; pendingBlocks.current = null; setSaved('saving');
    try {
      const res = await saveBlocks(pid, toSave, revRef.current);
      if (res?.conflict) { revRef.current = res.rev; saveRetry.current = 0; if (!pendingBlocks.current) { pendingBlocks.current = toSave; clearTimeout(saveTimer.current); saveTimer.current = setTimeout(flush, 350); setSaved('saving'); } return false; }
      if (res?.ok) {
        revRef.current = res.rev; setSaved('saved'); saveRetry.current = 0;
        // the server dropped comment(s) whose anchored passage this save deleted → refresh the panel/count
        if (res.pruned_comments && res.pruned_comments.length) setCommentsTick((t) => t + 1);
        return true;
      }
      setSaved('error');   // backend REJECTED (e.g. forbidden) — a real, non-transient error; don't retry-loop
      return false;
    } catch {
      // Transient failure: the server was momentarily unreachable (the dev hot-reload race / a network blip).
      // Don't lose the edit — re-queue it (unless a NEWER edit already superseded it) and retry with backoff so
      // autosave self-heals instead of stranding the user on "Save failed".
      if (!pendingBlocks.current) pendingBlocks.current = toSave;
      saveRetry.current = Math.min(saveRetry.current + 1, 8);
      setSaved('saving');
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(flush, Math.min(500 * saveRetry.current, 5000));
      return false;
    }
  }, [pid]);
  const queueSave = useCallback((next) => { pendingBlocks.current = next; setSaved('saving'); clearTimeout(saveTimer.current); saveTimer.current = setTimeout(flush, 350); }, [flush]);
  useEffect(() => () => { clearTimeout(saveTimer.current); if (pendingBlocks.current) flush(); }, [flush]);
  // TWO-WRITER LOCKOUT: when collab is connected, the server room materializes the block array
  // (save_blocks) — so the client must NOT also POST via the REST autosave, or the two fight on `rev`.
  // `applyLocalBlocks` pushes the edit into the shared Y.Doc instead. `collabActiveRef.current` is true
  // ONLY after a successful WS sync (which only happens when collabOn is on) and is reset to false on
  // toggle-off / disconnect / WS-down — so when collab is off / not yet synced / down, the exact original
  // queueSave path runs (byte-identical). A diff-push failure falls back to REST so an edit is never lost.
  const commit = useCallback((updater) => {
    setBlocks((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next !== prev) {
        // record undo history — coalesce a burst of edits (within 500ms) into ONE undo step by snapshotting
        // only the state at the burst START. A new commit clears the redo stack.
        const h = hist.current; const t = Date.now();
        if (!(h.past.length && (t - h.lastT) < 500)) { h.past.push(prev); if (h.past.length > 150) h.past.shift(); h.future = []; }
        h.lastT = t;
      }
      if (collabActiveRef.current && collabRef.current) {
        try { collabRef.current.applyLocalBlocks(next, prev); } catch { queueSave(next); }
      } else {
        queueSave(next);
      }
      return next;
    });
  }, [queueSave]);
  // keep a synchronous mirror of the latest blocks for undo/redo
  useEffect(() => { blocksStateRef.current = blocks; }, [blocks]);
  // apply a history snapshot without recording it (undo/redo target); persists like a normal edit
  const applyHistoryBlocks = useCallback((snap) => {
    setBlocks(snap);
    if (collabActiveRef.current && collabRef.current) { try { collabRef.current.applyLocalBlocks(snap); } catch { queueSave(snap); } }
    else queueSave(snap);
  }, [queueSave]);
  const doUndo = useCallback(() => {
    const h = hist.current; if (!h.past.length) return;
    const cur = blocksStateRef.current; const snap = h.past.pop();
    h.future.push(cur); h.lastT = 0; applyHistoryBlocks(snap);
  }, [applyHistoryBlocks]);
  const doRedo = useCallback(() => {
    const h = hist.current; if (!h.future.length) return;
    const cur = blocksStateRef.current; const snap = h.future.pop();
    h.past.push(cur); h.lastT = 0; applyHistoryBlocks(snap);
  }, [applyHistoryBlocks]);
  // Ctrl/Cmd+Z = undo · Ctrl/Cmd+Shift+Z or Ctrl+Y = redo (block-level; native contentEditable undo only
  // undoes text within one island, so we own the document-wide undo). Only fires when the focus is inside
  // this editor (or nowhere), so it never hijacks another section's inputs.
  useEffect(() => {
    if (locked) return undefined;
    const onKey = (e) => {
      const meta = e.metaKey || e.ctrlKey; if (!meta) return;
      const k = e.key.toLowerCase();
      const isUndo = k === 'z' && !e.shiftKey;
      const isRedo = (k === 'z' && e.shiftKey) || (e.ctrlKey && k === 'y');
      if (!isUndo && !isRedo) return;
      // inside a spreadsheet, ⌘Z means "undo my cell edit" — Univer owns its own history stack
      if (inEmbeddedSheet(e)) return;
      // viewing a past version → the editable blocks are unmounted, so an undo would mutate a document
      // the user cannot see. (`blocksRef.current` is null then, which the guard below would wave through.)
      if (histDiff) return;
      const root = blocksRef.current; const ae = document.activeElement;
      if (root && !(root.contains(ae) || ae === document.body || ae == null)) return;
      e.preventDefault();
      if (isRedo) doRedo(); else doUndo();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [doUndo, doRedo, locked, histDiff]);

  // Restore a version → adopt the restore's fresh blocks + rev (drop any in-flight autosave so it can't
  // clobber the restore with a stale rev). Mirrors the uploadPageDoc adopt path.
  const onRestoreVersion = useCallback((res) => {
    pendingBlocks.current = null; clearTimeout(saveTimer.current);
    if (res?.blocks) {
      setBlocks(res.blocks);
      // COLLAB: a restore adopts a WHOLESALE new block array. When the room is synced, push it into the
      // shared Y.Doc so every collaborator converges IMMEDIATELY (and a rejoin re-seeds from the updated
      // room) without the local user having to type — AND so the room's now-current Doc can't overwrite the
      // restored DB on its next materialize. Inert when collab is off/not-synced (the REST rev below owns
      // that path, byte-identical). reconcile() handles an all-ids-changed wholesale replace.
      if (collabActiveRef.current && collabRef.current) {
        try { collabRef.current.applyLocalBlocks(res.blocks); } catch { /* stays on REST */ }
      }
    }
    if (res?.rev != null) revRef.current = res.rev;
    setSaved('saved'); setShowHistory(false); setHistDiff(null);
    toast('Version restored', { type: 'success' });
  }, []);

  const blocksRef = useRef(null);
  const [drop, setDrop] = useState(null);          // { id, zone:'left'|'right'|'top'|'bottom' }
  const dragInfo = useRef(null);
  const dropRef = useRef(null);
  const dragMovedRef = useRef(false);

  const normalizeSpans = useCallback((arr) => {
    const colsByRow = {};   // row → set of distinct column keys (a column may hold several STACKED blocks)
    for (const b of arr) if (b.row) (colsByRow[b.row] = colsByRow[b.row] || new Set()).add(b.col || b.id);
    return arr.map((b) => {
      if (!b.row) { if (b.span == null && b.col == null) return b; const { span, col, ...r } = b; return r; }
      const nCols = (colsByRow[b.row] || new Set()).size;
      if (nCols <= 1) { const { row, span, col, ...r } = b; return r; }   // single column → back to full width
      return b.span === 1 ? b : { ...b, span: 1 };                        // equal-width columns
    });
  }, []);

  const applyDrop = useCallback((srcId, targetId, zone) => {
    commit((prev) => {
      const arr = prev.slice();
      const si = arr.findIndex((b) => b.id === srcId); if (si < 0) return prev;
      const [src] = arr.splice(si, 1);
      const ti = arr.findIndex((b) => b.id === targetId); if (ti < 0) return prev;
      const tgt = arr[ti];
      const rnd = () => Math.random().toString(36).slice(2, 9);
      const colKey = (b) => (b && (b.col || b.id));
      if (zone === 'left' || zone === 'right') {
        // a NEW column beside the target's column
        let rowId = tgt.row;
        if (!rowId) { rowId = `row_${rnd()}`; arr[ti] = { ...tgt, row: rowId, col: tgt.id, span: 1 }; }
        const cur = arr[ti]; const tCol = colKey(cur);
        let s = ti; while (s > 0 && arr[s - 1].row === rowId && colKey(arr[s - 1]) === tCol) s -= 1;
        let en = ti; while (en < arr.length - 1 && arr[en + 1].row === rowId && colKey(arr[en + 1]) === tCol) en += 1;
        arr.splice(zone === 'left' ? s : en + 1, 0, { ...src, row: rowId, col: `col_${rnd()}`, span: 1 });
      } else if (tgt.row) {
        // STACK within the target's column (above/below the target block), same row + col
        const cid = colKey(tgt);
        if (!tgt.col) arr[ti] = { ...tgt, col: cid };
        const { span, ...rest } = src;
        arr.splice(zone === 'top' ? ti : ti + 1, 0, { ...rest, row: tgt.row, col: cid });
      } else {
        // target is full-width → a plain full-width reorder
        const { row, col, span, ...solo } = src;
        arr.splice(zone === 'top' ? ti : ti + 1, 0, solo);
      }
      return normalizeSpans(arr);
    });
  }, [commit, normalizeSpans]);

  const onColMove = useCallback((e) => {
    const inf = dragInfo.current; const cont = blocksRef.current; if (!inf || !cont) return;
    if (!inf.moved && Math.hypot(e.clientX - inf.sx, e.clientY - inf.sy) < 4) return;
    if (!inf.moved) { inf.moved = true; dragMovedRef.current = true; setDragId(inf.id); }
    // Find the drop target. Prefer the column directly under the cursor (X+Y); but if the cursor is in a
    // row's vertical band yet horizontally OUTSIDE the columns (i.e. in the page's left/right PADDING — the
    // natural place you drag to make a side column), fall back to the nearest column in that row. Without
    // this, dropping on the far right of the page hit empty padding → no target → "rejected".
    // Resolve the drop target in 3 levels: the ROW under the cursor (Y band) → the COLUMN under the cursor
    // (X) → the BLOCK in that column nearest the cursor (Y). left/right = a NEW column (uses the COLUMN's X
    // edges); top/bottom = STACK within the column / reorder (uses the BLOCK's Y, so dropping below a block
    // lands under it inside its column — the fix for "can't drop under the right table, goes bottom-left").
    let colEl = null, colR = null, rowFallbackCol = null;
    for (const rowEl of cont.querySelectorAll(':scope > .pg-row')) {
      const rr = rowEl.getBoundingClientRect();
      if (rr.height < 1 || e.clientY < rr.top || e.clientY > rr.bottom) continue;
      for (const el of rowEl.querySelectorAll(':scope > .pg-col')) {
        const cr = el.getBoundingClientRect();
        if (cr.width < 1) continue;
        if (e.clientX >= cr.left && e.clientX <= cr.right) { colEl = el; colR = cr; break; }
        const d = Math.min(Math.abs(e.clientX - cr.left), Math.abs(e.clientX - cr.right));
        if (!rowFallbackCol || d < rowFallbackCol.d) rowFallbackCol = { el, cr, d };
      }
      break;
    }
    if (!colEl && rowFallbackCol) { colEl = rowFallbackCol.el; colR = rowFallbackCol.cr; }
    if (!colEl) { dropRef.current = null; setDrop(null); return; }
    let blkEl = null, blkR = null, best = Infinity;          // the block in the column nearest the cursor Y
    for (const bel of colEl.querySelectorAll(':scope > .pg-colitem')) {
      if (bel.dataset.bid === inf.id) continue;
      const br = bel.getBoundingClientRect();
      if (br.height < 1) continue;
      if (e.clientY >= br.top && e.clientY <= br.bottom) { blkEl = bel; blkR = br; break; }
      const d = e.clientY < br.top ? br.top - e.clientY : e.clientY - br.bottom;
      if (d < best) { best = d; blkEl = bel; blkR = br; }
    }
    if (!blkEl) { dropRef.current = null; setDrop(null); return; }
    // ZONE: reorder (top/bottom) is the DEFAULT across the WHOLE width of the row, so even a short block gets a
    // clear full-width line wherever the cursor is along its row; top vs bottom is decided by the block's vertical
    // MIDPOINT (robust for tiny blocks + when the cursor sits just outside the box). A NEW COLUMN (left/right) is
    // only the deliberate gesture of dragging to the column's TRUE left/right edge — a small fixed margin, capped
    // for narrow (already multi-column) columns so reorder-within-column still works. (Fixes: short block only
    // showed a line when dragging far right, because the old wide rx 0.18/0.82 bands mapped the vertical-middle
    // band to left/right new-column.)
    const edge = Math.min(48, colR.width * 0.25);
    const mid = blkR.top + blkR.height / 2;
    const zone = e.clientX > colR.right - edge ? 'right'
      : e.clientX < colR.left + edge ? 'left'
      : (e.clientY < mid ? 'top' : 'bottom');
    const d = { id: blkEl.dataset.bid, zone }; dropRef.current = d; setDrop(d);
  }, []);
  const endColMove = useCallback(() => {
    window.removeEventListener('pointermove', onColMove); window.removeEventListener('pointerup', endColMove);
    const inf = dragInfo.current; const d = dropRef.current; dragInfo.current = null; dropRef.current = null;
    setDragId(null); setDrop(null);
    if (inf && inf.moved && d && d.id && d.id !== inf.id) applyDrop(inf.id, d.id, d.zone);
  }, [onColMove, applyDrop]);
  const startColMove = useCallback((e, block) => {
    dragInfo.current = { id: block.id, sx: e.clientX, sy: e.clientY, moved: false };
    dragMovedRef.current = false;
    window.addEventListener('pointermove', onColMove); window.addEventListener('pointerup', endColMove);
  }, [onColMove, endColMove]);

  const onChange = useCallback((id, patch) => {
    if (locked) return;
    commit((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }, [commit, locked]);

  const onMd = useCallback((id, sc) => {   // markdown auto-format
    if (locked) return;
    commit((prev) => prev.map((b) => {
      if (b.id !== id) return b;
      const nb = { id: b.id, type: sc.type, text: '', depth: b.depth };
      if (sc.type === 'to_do') nb.checked = !!sc.checked;
      if (sc.type === 'toggle') nb.collapsed = false;
      if (sc.type === 'code') nb.language = '';
      if (sc.type === 'callout') nb.icon = '💡';
      return nb;
    }));
    setTimeout(() => { const el = blockEls.current.get(id); if (el) { el.textContent = ''; setCaret(el, 0); } }, 0);
  }, [commit, locked]);

  // NOTE (React 18 StrictMode): every id below is minted BEFORE commit(), never inside the updater.
  // A setState updater must be PURE — StrictMode invokes it TWICE in dev and keeps only one result,
  // so `uid()` inside it produced two different ids while `focusAfter`/`pickAfter` kept the DISCARDED
  // one. The ref then pointed at a block that never rendered: the caret silently failed to move after
  // Enter / "+" / duplicate in dev. Proven from the console — add logged b_way7… then b_2n6l…, and
  // the effect looked up b_2n6l… against a map holding b_way7….
  const onEnter = useCallback((id, before, after) => {
    if (locked) return;
    const nid = uid();
    commit((prev) => {
      const i = prev.findIndex((b) => b.id === id); if (i < 0) return prev; const cur = prev[i];
      const listy = ['bulleted_list_item', 'numbered_list_item', 'to_do'].includes(cur.type);
      // Enter on an EMPTY list item exits the list (→ a plain paragraph at the same depth).
      if (listy && !before && !after) { focusAfter.current = { id, caret: 0 }; return prev.map((b) => (b.id === id ? { ...b, type: 'paragraph' } : b)); }
      let nb;
      if (cur.type === 'toggle') {
        // Enter inside a toggle creates its first CHILD (a paragraph indented one level) — this is the
        // collapsible content under the toggle heading. Subsequent children stay at that depth.
        nb = { id: nid, type: 'paragraph', text: after, depth: (cur.depth || 0) + 1 };
      } else {
        nb = { id: nid, type: listy ? cur.type : 'paragraph', text: after, depth: cur.depth };
        if (nb.type === 'to_do') nb.checked = false;
      }
      // auto-expand a collapsed toggle when adding its first child, else the child is in the hidden set →
      // never rendered → not registered → the caret can't move to it.
      const arr = [...prev]; arr[i] = cur.type === 'toggle' ? { ...cur, text: before, collapsed: false } : { ...cur, text: before }; arr.splice(i + 1, 0, nb);
      focusAfter.current = { id: nb.id, caret: 0 }; return arr;
    });
  }, [commit, locked]);

  const onMerge = useCallback((id) => {
    if (locked) return;
    commit((prev) => {
      const i = prev.findIndex((b) => b.id === id); if (i <= 0) return prev; const prevB = prev[i - 1];
      if (isNonText(prevB.type)) {
        // a non-text block sits above: NEVER text-join (that used to swallow this paragraph's text into the
        // non-text block's ignored `.text` and delete the paragraph). Delete a trivial block on backspace;
        // for a data block (table/database/embed/…) do nothing so nothing is lost.
        if (['divider', 'image', 'bookmark'].includes(prevB.type)) { focusAfter.current = { id, caret: 0 }; return prev.filter((_, j) => j !== i - 1); }
        return prev;
      }
      const joinAt = (prevB.text || '').length; const arr = [...prev];
      arr[i - 1] = { ...prevB, text: (prevB.text || '') + (prev[i].text || '') }; arr.splice(i, 1);
      focusAfter.current = { id: prevB.id, caret: joinAt }; return arr;
    });
  }, [commit, locked]);

  const onArrow = useCallback((id, dir) => {
    const i = blocks.findIndex((b) => b.id === id); const t = blocks[i + dir];
    if (t) { const el = blockEls.current.get(t.id); if (el) { el.focus(); setCaret(el, dir < 0 ? (el.textContent || '').length : 0); } }
  }, [blocks]);

  const onIndent = useCallback((id, dir) => {
    if (locked) return;
    commit((prev) => prev.map((b) => (b.id === id ? { ...b, depth: Math.max(0, Math.min(6, (b.depth || 0) + dir)) } : b)));
    setTimeout(() => { const el = blockEls.current.get(id); if (el) setCaret(el, (el.textContent || '').length); }, 0);
  }, [commit, locked]);

  const onToggleCollapse = useCallback((id) => {
    if (locked) return;
    commit((prev) => prev.map((b) => (b.id === id ? { ...b, collapsed: !b.collapsed } : b)));
  }, [commit, locked]);

  const insertSubpage = useCallback(async (id) => {
    if (locked) return;
    if (!onCreateChild) { toast('Sub-pages are available from the page list', { type: 'info' }); return; }
    const child = await onCreateChild('');
    if (!child) return;
    commit((prev) => prev.map((b) => (b.id === id ? { id: b.id, type: 'subpage', page_id: child.id, label: child.title || 'Untitled', icon: child.icon || '📄' } : b)));
  }, [onCreateChild, commit, locked]);

  const onAction = useCallback((id, action, arg) => {
    if (locked) return;
    if (action === 'turn') {
      if (arg === 'subpage') { insertSubpage(id); return; }
      commit((prev) => prev.map((b) => {
        if (b.id !== id) return b;
        if (arg === 'table') return { id: b.id, type: 'table', header: ['', ''], rows: [['', ''], ['', '']] };
        if (arg === 'database') return { id: b.id, type: 'database', dbtitle: '', view: 'table',
          props: [{ id: 'c_name', name: 'Name', type: 'text' }, { id: `c_${Math.random().toString(36).slice(2, 8)}`, name: 'Status', type: 'status', options: [] }],
          rows: [{ id: `r_${Math.random().toString(36).slice(2, 9)}`, cells: {} }, { id: `r_${Math.random().toString(36).slice(2, 9)}`, cells: {} }] };
        if (arg === 'embed') return { id: b.id, type: 'embed', kind: 'initiative', ref_id: '', label: '', meta: {} };
        if (typeof arg === 'string' && arg.startsWith('embed:')) return { id: b.id, type: 'embed', kind: arg.slice(6), ref_id: '', label: '', meta: {} };
        if (arg === 'initiative_view') return { id: b.id, type: 'initiative_view', ref_id: '', label: '' };
        if (arg === 'storage_file') return { id: b.id, type: 'storage_file', file_id: '', name: '' };
        if (arg === 'equation') return { id: b.id, type: 'equation', latex: '' };
        if (arg === 'table_of_contents') return { id: b.id, type: 'table_of_contents' };
        if (arg === 'divider') return { id: b.id, type: 'divider' };
        if (arg === 'image' || arg === 'bookmark') return { id: b.id, type: arg, url: '' };
        // No sheet_id yet — SheetBlock mints the workbook on mount and writes the reference back.
        if (arg === 'spreadsheet') return { id: b.id, type: 'spreadsheet', sheet_id: '', title: '' };
        const nb = { id: b.id, type: arg, text: b.text || '', depth: b.depth };
        if (b.color) nb.color = b.color; if (b.bg) nb.bg = b.bg; if (b.align) nb.align = b.align;   // carry formatting across a text→text turn
        if (arg === 'to_do') nb.checked = false; if (arg === 'toggle') nb.collapsed = false;
        if (arg === 'code') nb.language = ''; if (arg === 'callout') nb.icon = '💡';
        return nb;
      }));
      if (!isNonText(arg)) setTimeout(() => { const el = blockEls.current.get(id); if (el) setCaret(el, (el.textContent || '').length); }, 0);
      return;
    }
    // Duplicate goes through the same path as a paste, which is what makes the copy INDEPENDENT of
    // its original: a deep copy (not `{...block}`, which would leave a duplicated table sharing the
    // source's `rows`/`props` arrays), its own workbook for a spreadsheet (a shared `sheet_id` leaves
    // both blocks permanently conflicted), and no inherited page-AI provenance marker.
    if (action === 'duplicate') {
      const srcBlock = blocksStateRef.current.find((b) => b.id === id);
      if (srcBlock && insertBlocksRef.current) insertBlocksRef.current([srcBlock], { atId: id });
      return;
    }
    const nid = uid();          // minted OUTSIDE the updater — see the StrictMode note on onEnter
    commit((prev) => {
      const i = prev.findIndex((b) => b.id === id); if (i < 0) return prev; const arr = [...prev];
      if (action === 'delete') { if (arr.length <= 1) return [{ id: uid(), type: 'paragraph', text: '' }]; const fid = (arr[i - 1] || arr[i + 1] || {}).id; if (fid) focusAfter.current = { id: fid, caret: null }; return arr.filter((b) => b.id !== id); }
      if (action === 'add') { const nb = { id: nid, type: 'paragraph', text: '', depth: arr[i].depth }; arr.splice(i + 1, 0, nb); focusAfter.current = { id: nb.id, caret: 0 }; pickAfter.current = nb.id; return arr; }
      if (action === 'up' && i > 0) { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; return arr; }
      if (action === 'down' && i < arr.length - 1) { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; return arr; }
      return arr;
    });
  }, [commit, insertSubpage, locked]);

  const onSlashPick = useCallback((id, type) => {
    if (locked) return;
    setSlash(null);
    if (type === 'tag:initiatives') {                 // '/initiatives' → tag the WHOLE page to an initiative (a captured signal)
      const el0 = blockEls.current.get(id);
      const r0 = el0 ? caretRect(el0) : null;          // anchor the picker at the CARET (where the user is)
      commit((prev) => prev.map((b) => (b.id === id ? { ...b, text: '' } : b)));   // wipe the typed "/initiatives" (repaint effect re-focuses)
      if (openTagRef.current) openTagRef.current(r0);
      return;
    }
    onAction(id, 'turn', type);
    if (isNonText(type)) {
      // for non-text inserts, drop a fresh paragraph after so the user can keep typing
      const pid2 = uid();
      commit((prev) => { const i = prev.findIndex((b) => b.id === id); if (i < 0) return prev; const arr = [...prev]; const para = { id: pid2, type: 'paragraph', text: '' }; arr.splice(i + 1, 0, para); focusAfter.current = { id: para.id, caret: 0 }; return arr; });
    } else {
      setTimeout(() => { const el = blockEls.current.get(id); if (el) { el.textContent = ''; setCaret(el, 0); } }, 0);
    }
  }, [onAction, commit, locked]);

  /* The workspace mark, fetched the FIRST time the icon picker opens (never on page load - only the
     picker's company-logo option needs it). A failure simply hides that option. */
  useEffect(() => {
    if (!emojiOpen || iconWorkspace) return undefined;
    let dead = false;
    (async () => {
      try {
        const { me } = await import('@/lib/authApi');
        const sess = await me();
        const ws = (sess && Array.isArray(sess.workspaces))
          ? (sess.workspaces.find((w) => w.id === sess.active_workspace_id) || sess.workspaces[0])
          : null;
        if (!dead && ws) setIconWorkspace({ logo: ws.logo, slug: ws.slug, name: ws.name });
      } catch { /* the company-logo option just will not appear */ }
    })();
    return () => { dead = true; };
  }, [emojiOpen, iconWorkspace]);

  const addAtEnd = useCallback(() => { if (locked) return; const nb = { id: uid(), type: 'paragraph', text: '' }; focusAfter.current = { id: nb.id, caret: 0 }; commit((prev) => [...prev, nb]); }, [commit, locked]);

  /* ═══ WHOLE-BLOCK SELECTION + CLIPBOARD ═════════════════════════════════════════════════════════
     ⌘A escalates (the block's text → the block → every block); ⌘C/⌘X/⌘V then act on BLOCKS, so a copy
     carries the block itself — its type, checkbox state, colour, table rows, code language — and not
     just the characters inside it. The same operations are on the block's ⋯ menu and the page's ⋯ menu
     for anyone who does not reach for a shortcut.

     Scope: every handler below resolves WHERE the keystroke happened and returns untouched unless it
     landed inside this page's block container. That is load-bearing — the Pages RAIL binds its own
     ⌘A/⌘C/⌘V/Delete/Escape for multi-selecting pages (PagesPage.js), an embedded spreadsheet owns all
     of them inside the grid, and every other field on the page (title, table cells, database cells,
     the equation box, the comment composer) must keep its native behaviour. */

  const blockIdOfEl = useCallback((el) => {
    const host = el && el.closest ? el.closest('[data-bid]') : null;
    return host ? host.getAttribute('data-bid') : null;
  }, []);
  const focusedIsland = useCallback(() => {
    const ae = typeof document !== 'undefined' ? document.activeElement : null;
    return ae && ae.classList && ae.classList.contains('doc-editable') ? ae : null;
  }, []);
  const clearBlockSel = useCallback(() => { selAnchorRef.current = null; setSelIds((p) => (p.length ? [] : p)); }, []);
  /* A selection ACTS on what a collapsed toggle is hiding, even though the selection was built from
     the VISIBLE order. Selecting a folded toggle plainly means its contents too: without this,
     ⌘A + Delete removed the toggle and left its children behind as orphans at a depth whose parent
     no longer exists, and ⌘A + ⌘C copied strictly less than "Copy page" did on the same document.
     Returns ids in DOCUMENT order with no duplicates (a child can sit under two nested toggles). */
  const expandHidden = useCallback((ids) => {
    const want = new Set(ids || []);
    if (!want.size) return [];
    const arr = blocksStateRef.current;
    const add = new Set();
    for (let i = 0; i < arr.length; i += 1) {
      const b = arr[i];
      if (!want.has(b.id) || b.type !== 'toggle' || !b.collapsed) continue;
      const d = b.depth || 0;
      for (let j = i + 1; j < arr.length && (arr[j].depth || 0) > d; j += 1) add.add(arr[j].id);
    }
    if (!add.size) return arr.filter((b) => want.has(b.id)).map((b) => b.id);
    return arr.filter((b) => want.has(b.id) || add.has(b.id)).map((b) => b.id);
  }, []);

  // ids → the actual blocks, in DOCUMENT order (a selection can be built in any order)
  const orderedSelection = useCallback((ids) => {
    const want = new Set(expandHidden(ids));
    return want.size ? blocksStateRef.current.filter((b) => want.has(b.id)) : [];
  }, [expandHidden]);

  /* Which blocks does the live DOM selection touch? Each block is its own contentEditable host, so a
     drag across several of them produces a native range that cannot be edited coherently — Notion
     treats that gesture as a BLOCK selection and so do we. Tested against `.pg-colitem`, which exists
     for every block type (a divider or an image has no text island to intersect). */
  const blocksInDomSelection = useCallback(() => {
    const root = blocksRef.current;
    if (!root || typeof window === 'undefined') return [];
    const s = window.getSelection();
    if (!s || s.rangeCount === 0 || s.isCollapsed) return [];
    const range = s.getRangeAt(0);
    const hit = new Set();
    for (const el of root.querySelectorAll('.pg-colitem[data-bid]')) {
      let on = false;
      try { on = range.intersectsNode(el); } catch { on = false; }
      if (on) hit.add(el.getAttribute('data-bid'));
    }
    return visibleIdsRef.current.filter((id) => hit.has(id));
  }, []);

  // ── copy / cut ──
  const copyBlocks = useCallback(async (ids, { cut = false } = {}) => {
    if (clipBusyRef.current) return false;
    const picked = orderedSelection(ids);
    if (!picked.length) return false;
    // Build BOTH flavors synchronously: navigator.clipboard.write() needs the transient user
    // activation of the keystroke/click we are inside, and an await before it would spend it.
    // `copiedIds` is what the clipboard ACTUALLY took, which is not always what was asked for.
    const { html, text, count, ids: copiedIds } = blocksToClipboardParts(picked);
    clipBusyRef.current = true;
    let ok = false;
    try { ok = await writeClipboardRich(html, text); } finally { clipBusyRef.current = false; }
    if (!ok) { toast('Could not reach the clipboard', { type: 'error' }); return false; }
    const noun = `${count} block${count === 1 ? '' : 's'}`;
    // A CUT DELETES ONLY WHAT IT CARRIED. Cutting `ids` (the request) rather than `copiedIds` (the
    // result) is how a selection past the clipboard cap destroyed the blocks it had not copied.
    if (cut && !locked) { deleteBlocksRef.current(copiedIds); toast(`Cut ${noun}`, { type: 'success' }); }
    else toast(`Copied ${noun}`, { type: 'success' });
    // Say so when the two differ, rather than reporting a whole-page copy that was partial.
    if (count < picked.length) toast(`Only the first ${count} blocks fit on the clipboard`, { type: 'error' });
    return true;
  }, [orderedSelection, locked]);
  const copyOneBlock = useCallback((id) => { copyBlocks([id]); }, [copyBlocks]);

  /* Export ONE block as its own document, through the SAME three serializers the whole page uses —
     so a single block leaves looking exactly like it does inside the page.
     Two things a single-block export has to get right, both mirroring what the editor shows:
       • a COLLAPSED TOGGLE is exported with the blocks it is hiding (expandHidden), because on
         screen those ARE its contents — exporting the summary line alone would drop the body.
       • the block's COLUMN identity is stripped, so a block that lives in a 3-column row does not
         export as a lone 33%-wide column floating on the page.
     If the user has a multi-block selection and this block is part of it, the selection wins —
     picking Export from one block's menu while several are highlighted plainly means those. */
  const exportOneBlock = useCallback(async (id, fmt) => {
    const sel = selRef.current;
    const ids = (sel.length && sel.includes(id)) ? sel : [id];
    const picked = orderedSelection(ids).map(({ row, col, span, ...rest }) => rest);
    if (!picked.length) return;
    const first = picked[0] || {};
    const label = String(first.text || first.title || first.label || first.type || 'block')
      .replace(/[*_`~]/g, '').trim().slice(0, 60) || 'block';
    // `pageId` so a single exported block that only POINTS at something live (a spreadsheet, an
    // html artifact, a subpage) can still carry the link back to the page it came from.
    const meta = { title: label, pageId: pid };
    // awaited: the exporters PREFETCH any referenced workbook, so announcing success synchronously
    // would toast before the file exists (and before a failed fetch could fall back to the card)
    // Markdown is deliberately NOT offered: it cannot express a column layout, a spreadsheet or a
    // web-page block, so it silently loses exactly the content people export a page for.
    if (fmt === 'html') { await exportPageHtml(picked, meta); toast('Exported as HTML', { type: 'success' }); }
    else await exportPagePdf(picked, meta);
  }, [orderedSelection, pid]);
  const copyWholePage = useCallback(() => { copyBlocks(blocksStateRef.current.map((b) => b.id)); }, [copyBlocks]);

  // ── delete a set of blocks ──
  const deleteBlocks = useCallback((ids) => {
    if (locked) return;
    // deleting a folded toggle takes its hidden children with it — see expandHidden
    const want = new Set(expandHidden(ids)); if (!want.size) return;
    hist.current.lastT = 0;   // a block delete is its own undo step, never folded into typing
    const nid = uid();
    commit((prev) => {
      const keep = prev.filter((b) => !want.has(b.id));
      if (!keep.length) { focusAfter.current = { id: nid, caret: 0 }; return [{ id: nid, type: 'paragraph', text: '' }]; }
      const at = prev.findIndex((b) => want.has(b.id));
      // put the caret on the block just above the deleted run, else the one just below
      const before = at > 0 ? prev.slice(0, at).reverse().find((b) => !want.has(b.id)) : null;
      const after = prev.slice(at).find((b) => !want.has(b.id));
      const focus = (before || after || {}).id;
      if (focus) focusAfter.current = { id: focus, caret: null };
      // removing blocks can leave a row with one column left — normalizeSpans returns it to full width
      return normalizeSpans(keep);
    });
    clearBlockSel();
  }, [commit, locked, normalizeSpans, clearBlockSel]);
  // copyBlocks is defined above deleteBlocks (cut needs it) — bridge them through a ref rather than
  // reordering, so neither callback has to be redefined when the other's deps change.
  const deleteBlocksRef = useRef(deleteBlocks);
  deleteBlocksRef.current = deleteBlocks;

  /* A spreadsheet block holds a REFERENCE to a `page_sheets` row, not the workbook. Copying that
     reference verbatim would leave two blocks editing one document: both mount at the same rev, the
     second autosave comes back {conflict:true} and that block parks forever on "Changed elsewhere".
     So a copy gets its own workbook, seeded from the source's snapshot — the same thing duplicating a
     whole page does server-side. A failure returns '' (a fresh empty grid), never the source id. */
  const cloneSheetRef = useCallback(async (sheetId) => {
    try {
      const src = await getSheet(sheetId);
      if (!src) return '';
      const made = await createSheet(pid, { title: src.title || '', workbook: src.workbook || {} });
      return (made && made.id) || '';
    } catch { return ''; }
  }, [pid]);

  /* Splice a run of blocks into the document. `replaceIds` swaps out a block selection; `atId` lands
     after that block (or in its place when it is an empty text placeholder and `overEmpty` is set —
     the paste-into-a-blank-line case). Everything that must not be inherited is stripped by
     prepareBlocksForInsert; this function owns the two things that depend on the DESTINATION: the
     spreadsheet workbook clone, and the column identity. */
  const insertBlocks = useCallback(async (payload, { replaceIds = null, atId = null, overEmpty = false } = {}) => {
    if (locked) return false;
    // DEEP-copy first. The payload may be live blocks from this very document (Duplicate) or a
    // clipboard entry about to be pasted several times — either way the copy must not share the
    // source's `rows` / `props` / `header` / `meta` arrays with it.
    const src = normalizeBlockPayload(payload);
    if (!src.length) return false;
    const cur = blocksStateRef.current;
    const anchor = (replaceIds && replaceIds.length ? cur.find((b) => replaceIds.includes(b.id)) : null)
      || (atId ? cur.find((b) => b.id === atId) : null);
    if (cur.length + src.length > MAX_PAGE_BLOCKS) {
      toast('This page is at its block limit — nothing was pasted', { type: 'error' });
      return false;
    }
    const prepared = prepareBlocksForInsert(src, { uid, baseDepth: anchor ? (anchor.depth || 0) : 0 });
    /* Re-point every OWNED document BEFORE the array is committed, so no block is ever briefly
       pointed at the source's row (SheetBlock would mint a stray workbook for a blank one, and a
       committed-then-fixed artifact reference would be visible to a collaborator in between).
       Both kinds are page-scoped and cascade-deleted with their page, so a copy must own its own —
       the same remap `pages/store.py::duplicate_page` does. A failure leaves the reference EMPTY
       (a blank block), never pointed at the source: a broken copy is better than one that edits,
       or is destroyed by, someone else's page. */
    const sheetSrc = sheetSourceIds(src);
    const artSrc = artifactSourceIds(src);
    for (let i = 0; i < prepared.length; i += 1) {
      if (prepared[i].type === 'spreadsheet' && sheetSrc[i]) {
        prepared[i].sheet_id = await cloneSheetRef(sheetSrc[i]);   // eslint-disable-line no-await-in-loop
      } else if (prepared[i].type === 'html_artifact' && artSrc[i]) {
        prepared[i].artifact_id = await cloneHtmlArtifact(artSrc[i], pid);   // eslint-disable-line no-await-in-loop
      }
    }
    const lastText = [...prepared].reverse().find((b) => !isNonText(b.type));
    hist.current.lastT = 0;
    const replace = replaceIds && replaceIds.length ? new Set(replaceIds) : null;
    commit((prev) => {
      let rest; let at;
      if (replace) {
        const first = prev.findIndex((b) => replace.has(b.id));
        rest = prev.filter((b) => !replace.has(b.id));
        // nothing before `first` is selected, so it indexes `rest` unchanged
        at = first < 0 ? rest.length : first;
      } else if (atId) {
        const ti = prev.findIndex((b) => b.id === atId);
        if (ti < 0) { rest = prev.slice(); at = prev.length; } else {
          const blank = overEmpty && !isNonText(prev[ti].type) && !String(prev[ti].text || '').trim();
          rest = prev.slice();
          if (blank) { rest.splice(ti, 1); at = ti; } else at = ti + 1;
        }
      } else { rest = prev.slice(); at = prev.length; }
      let run = prepared;
      // Landing a ROWLESS block inside a multi-column row would split that row into two groups with
      // the SAME React key (rows are grouped by scanning for adjacent, equal `row` ids). Adopt the
      // anchor's row + column instead — the rule applyDrop already uses when a drag lands in a column.
      if (anchor && anchor.row) {
        const cid = anchor.col || anchor.id;
        rest = rest.map((b) => (b.id === anchor.id && !b.col ? { ...b, col: cid } : b));
        run = prepared.map((b) => ({ ...b, row: anchor.row, col: cid }));
      }
      return normalizeSpans([...rest.slice(0, at), ...run, ...rest.slice(at)]);
    });
    if (lastText) focusAfter.current = { id: lastText.id, caret: null };
    clearBlockSel();
    return true;
    // `pid` is listed explicitly: the artifact clone reads it directly, and inheriting it only
    // through cloneSheetRef's identity would be a stale-closure bug waiting for someone to reorder.
  }, [commit, locked, normalizeSpans, clearBlockSel, cloneSheetRef, pid]);
  insertBlocksRef.current = insertBlocks;

  // Replace a block selection with plain typed text (typing while blocks are selected acts on the
  // selection — otherwise the keystroke would silently edit whichever island still holds focus).
  const replaceSelectionWithText = useCallback((ch) => {
    if (locked) return;
    const want = new Set(selRef.current); if (!want.size) return;
    hist.current.lastT = 0;
    const nid = uid();
    commit((prev) => {
      const at = prev.findIndex((b) => want.has(b.id));
      if (at < 0) return prev;
      const nb = { id: nid, type: 'paragraph', text: ch || '' };
      if (prev[at].depth) nb.depth = prev[at].depth;
      /* Inherit the replaced block's COLUMN identity — the same rule insertBlocks applies. A rowless
         block spliced into a multi-column row splits it into two groups carrying the SAME `row` id,
         which the render loop (which groups by scanning for ADJACENT equal ids) emits as two
         siblings with an identical React key. normalizeSpans cannot repair that: it counts distinct
         columns across the whole array, sees the row is still 2 wide, and keeps both. */
      if (prev[at].row) { nb.row = prev[at].row; nb.col = prev[at].col || prev[at].id; }
      const before = prev.slice(0, at);                                  // `at` is the FIRST selected index
      const after = prev.slice(at + 1).filter((b) => !want.has(b.id));
      focusAfter.current = { id: nid, caret: (ch || '').length };
      return normalizeSpans([...before, nb, ...after]);
    });
    clearBlockSel();
  }, [commit, locked, normalizeSpans, clearBlockSel]);

  const indentBlocks = useCallback((ids, dir) => {
    if (locked) return;
    const want = new Set(ids || []); if (!want.size) return;
    commit((prev) => prev.map((b) => (want.has(b.id) ? { ...b, depth: Math.max(0, Math.min(6, (b.depth || 0) + dir)) } : b)));
  }, [commit, locked]);

  // Insert plain characters at the caret inside the focused island (a single-line paste — the block
  // stays one block). Mirrors what onMark/onMentionPick do: repaint the island, commit the text, and
  // put the caret after what was inserted.
  const insertTextAtCaret = useCallback((raw) => {
    if (locked || !raw) return false;
    const el = focusedIsland(); if (!el) return false;
    const id = blockIdOfEl(el); if (!id) return false;
    const block = blocksStateRef.current.find((b) => b.id === id);
    const t = el.textContent || '';
    const r = selRange(el) || { start: t.length, end: t.length };
    const s = Math.min(r.start, r.end); const e = Math.max(r.start, r.end);
    const nt = t.slice(0, s) + raw + t.slice(e);
    renderInto(el, nt, members, (block && block.type) === 'code');
    onChange(id, { text: nt });
    setCaret(el, s + raw.length);
    return true;
  }, [locked, focusedIsland, blockIdOfEl, onChange, members]);

  // ── selection geometry (shift-extend · arrow-collapse) ──
  const selectRangeTo = useCallback((toId) => {
    const all = visibleIdsRef.current;
    const cur = selRef.current;
    const anchor = (selAnchorRef.current && all.includes(selAnchorRef.current)) ? selAnchorRef.current : cur[0];
    const ai = all.indexOf(anchor); const ti = all.indexOf(toId);
    if (ai < 0 || ti < 0) return;
    selAnchorRef.current = anchor;
    setSelIds(all.slice(Math.min(ai, ti), Math.max(ai, ti) + 1));
  }, []);
  const extendSelection = useCallback((dir) => {
    const all = visibleIdsRef.current; const cur = selRef.current;
    if (!all.length || !cur.length) return;
    const anchor = (selAnchorRef.current && all.includes(selAnchorRef.current)) ? selAnchorRef.current : cur[0];
    const ai = all.indexOf(anchor); if (ai < 0) return;
    const idxs = cur.map((id) => all.indexOf(id)).filter((i) => i >= 0).sort((a, b) => a - b);
    if (!idxs.length) return;
    const head = idxs[0] === ai ? idxs[idxs.length - 1] : idxs[0];       // the end that is NOT the anchor
    selectRangeTo(all[Math.max(0, Math.min(all.length - 1, head + dir))]);
  }, [selectRangeTo]);
  const collapseSelection = useCallback((dir) => {
    const all = visibleIdsRef.current;
    const idxs = selRef.current.map((id) => all.indexOf(id)).filter((i) => i >= 0).sort((a, b) => a - b);
    clearBlockSel();
    if (!idxs.length) return;
    const at = dir > 0 ? Math.min(all.length - 1, idxs[idxs.length - 1] + 1) : Math.max(0, idxs[0] - 1);
    const el = blockEls.current.get(all[at]);
    if (el) { el.focus(); setCaret(el, dir > 0 ? 0 : (el.textContent || '').length); }
  }, [clearBlockSel]);

  /* Does this event belong to us? Returns the resolved island (or null for a non-text block) when the
     keystroke landed inside this page's blocks, and `false` when it did not. */
  const ownsEvent = useCallback((e) => {
    if (histDiff) return false;                       // viewing a past version — the editable tree is gone
    const root = blocksRef.current; if (!root) return false;
    if (inEmbeddedSheet(e)) return false;             // the embedded grid owns its own clipboard
    const ae = typeof document !== 'undefined' ? document.activeElement : null;
    let host = (ae && ae !== document.body) ? ae : null;
    if (!host) {                                      // a click-drag selection leaves focus on <body>
      const s = window.getSelection();
      const n = s && s.rangeCount ? s.anchorNode : null;
      host = n ? (n.nodeType === 1 ? n : n.parentElement) : null;
    }
    if (!host || host.nodeType !== 1 || !host.closest) return false;
    if (!root.contains(host)) return false;           // the rail, the title, a portaled popover → theirs
    if (inForeignEditor(host)) return false;
    const bid = host.closest('[data-bid]');
    return { island: host.closest('.doc-editable'), blockId: bid ? bid.getAttribute('data-bid') : null };
  }, [histDiff]);

  // ── the keyboard model ──
  useEffect(() => {
    const isFullySelected = (el) => {
      const len = (el.textContent || '').length;
      const r = selRange(el);
      if (!r) return len === 0;
      return r.start === 0 && r.end === len;
    };
    const onKey = (e) => {
      const ctx = ownsEvent(e); if (!ctx) return;
      const island = ctx.island;
      const sel = selRef.current;
      const meta = e.metaKey || e.ctrlKey;
      /* CLAIM the key: prevent the browser's default AND stop it reaching React's bubble-phase
         handlers. `stopPropagation` is load-bearing, not tidiness — focus deliberately stays in the
         block island, so without it the still-focused EditableText.onKeyDown ALSO handled the key
         and applied it a second time (one Tab press indented TWO levels, each through its own
         commit). This listener is on document/capture, so stopping here is before React dispatches. */
      const claim = () => { e.preventDefault(); e.stopPropagation(); };

      // ⌘A — escalate. First press selects the text you are writing (the browser already does that,
      // so it is deliberately NOT intercepted); pressing it again selects the BLOCK; again, the page.
      if (meta && !e.altKey && (e.key === 'a' || e.key === 'A')) {
        const all = visibleIdsRef.current;
        if (sel.length) {
          claim();
          if (sel.length < all.length) { selAnchorRef.current = all[0]; setSelIds(all); }
          return;
        }
        /* No text island — a divider, an image, or the ⋯ gutter button holding focus. That is still
           a block, and stage 2 means THIS block; jumping straight to the whole page skipped a step
           the user never asked for. Only a genuinely unresolvable target selects everything. */
        if (!island) {
          claim();
          if (ctx.blockId) { selAnchorRef.current = ctx.blockId; setSelIds([ctx.blockId]); }
          else { selAnchorRef.current = all[0]; setSelIds(all); }
          return;
        }
        if (!isFullySelected(island)) return;                    // stage 1 — leave it to the browser
        const id = blockIdOfEl(island); if (!id) return;
        claim(); selAnchorRef.current = id; setSelIds([id]);
        return;
      }

      // ⌘C / ⌘X — on the selected blocks, or (with a collapsed caret and nothing selected) on the
      // block the caret sits in. A real text selection inside one block still copies as text.
      if (meta && !e.altKey && (e.key === 'c' || e.key === 'C' || e.key === 'x' || e.key === 'X')) {
        const cut = e.key === 'x' || e.key === 'X';
        if (cut && locked) return;
        if (sel.length) { claim(); copyBlocks(sel, { cut }); return; }
        if (!island) {                                           // a non-text block still copies itself
          if (!ctx.blockId) return;
          claim(); copyBlocks([ctx.blockId], { cut });
          return;
        }
        const r = selRange(island);
        if (r && r.start !== r.end) return;                      // text is selected → native copy/cut
        const id = blockIdOfEl(island); if (!id) return;
        claim(); copyBlocks([id], { cut });
        return;
      }

      if (!sel.length) return;                                   // everything below acts on a selection

      if (e.key === 'Escape') { claim(); clearBlockSel(); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { claim(); deleteBlocks(sel); return; }
      if (e.key === 'Tab') { claim(); indentBlocks(sel, e.shiftKey ? -1 : 1); return; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        claim();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        if (e.shiftKey) extendSelection(dir); else collapseSelection(dir);
        return;
      }
      if (meta || e.altKey) return;                              // ⌘Z / ⌘B / ⌘V … keep their meaning
      // A printable key or Enter replaces the selection, which is what the user is acting on. Without
      // this the keystroke would land in whichever island still holds focus, invisibly.
      if (e.key === 'Enter' || (e.key.length === 1 && !e.repeat)) {
        claim();
        replaceSelectionWithText(e.key === 'Enter' ? '' : e.key);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [ownsEvent, blockIdOfEl, copyBlocks, deleteBlocks, indentBlocks, extendSelection, collapseSelection, replaceSelectionWithText, clearBlockSel, locked]);

  // ── the clipboard events ──
  // ⌘C/⌘X are already answered in keydown (deterministic, and it does not depend on the browser
  // choosing to fire a copy event for an empty selection). These listeners cover the paths keydown
  // cannot see: the browser's own Edit ▸ Copy / right-click ▸ Copy, and a drag-selection that spans
  // several blocks. Paste can ONLY be done here — reading the clipboard any other way needs a
  // permission prompt, while the paste event hands us the data for free.
  useEffect(() => {
    const writeInto = (e, ids) => {
      const picked = orderedSelection(ids);
      if (!picked.length) return false;
      const { html, text } = blocksToClipboardParts(picked);
      try {
        e.clipboardData.setData('text/html', html);
        e.clipboardData.setData('text/plain', text);
        e.preventDefault();
        return true;
      } catch { return false; }
    };
    const targetIds = () => {
      if (selRef.current.length) return selRef.current;
      const spanned = blocksInDomSelection();
      return spanned.length > 1 ? spanned : [];     // one block = an ordinary text copy, leave it native
    };
    const onCopyEv = (e) => { if (!ownsEvent(e)) return; const ids = targetIds(); if (ids.length) writeInto(e, ids); };
    const onCutEv = (e) => {
      if (locked || !ownsEvent(e)) return;
      const ids = targetIds(); if (!ids.length) return;
      if (writeInto(e, ids)) deleteBlocks(ids);
    };
    const onPasteEv = (e) => {
      if (locked) return;
      const ctx = ownsEvent(e); if (!ctx) return;
      const dt = e.clipboardData; if (!dt) return;
      const html = dt.getData('text/html') || '';
      const text = dt.getData('text/plain') || '';
      const sel = selRef.current;
      const island = ctx.island;
      const atId = ctx.blockId;          // the block the caret is in — an island, or a non-text block

      const blocksIn = readBlocksFromClipboard(html, text);
      if (blocksIn && blocksIn.length) {           // our own payload → rebuild the blocks exactly
        e.preventDefault();
        insertBlocks(blocksIn, { replaceIds: sel.length ? sel : null, atId, overEmpty: true });
        return;
      }
      if (!text) return;                           // an image / file paste — nothing to do with blocks
      e.preventDefault();
      if (sel.length) { insertBlocks(markdownToBlocks(text), { replaceIds: sel }); return; }
      if (!island) { insertBlocks(markdownToBlocks(text), { atId }); return; }   // e.g. focus on an image block
      const block = blocksStateRef.current.find((b) => b.id === atId);
      // A code block takes the characters verbatim — newlines and all — never re-parsed as markdown.
      if (block && block.type === 'code') { insertTextAtCaret(text); return; }
      const parsed = markdownToBlocks(text);
      // One plain line stays text: it belongs at the caret, inside the sentence being written. (The
      // RAW text, not the parsed copy, so leading/trailing spacing survives.)
      if (!parsed.length || (parsed.length === 1 && parsed[0].type === 'paragraph' && !/\n/.test(text))) {
        insertTextAtCaret(text);
        return;
      }
      insertBlocks(parsed, { atId, overEmpty: true });
    };
    document.addEventListener('copy', onCopyEv, true);
    document.addEventListener('cut', onCutEv, true);
    document.addEventListener('paste', onPasteEv, true);
    return () => {
      document.removeEventListener('copy', onCopyEv, true);
      document.removeEventListener('cut', onCutEv, true);
      document.removeEventListener('paste', onPasteEv, true);
    };
  }, [ownsEvent, orderedSelection, blocksInDomSelection, blockIdOfEl, deleteBlocks, insertBlocks, insertTextAtCaret, locked]);

  // Pointer: a plain click anywhere in the document drops the block selection; shift-click extends it;
  // and a drag that ended across several blocks BECOMES one (the native cross-host range is left in
  // place so a browser-menu Copy still has something to fire on).
  const onBlocksMouseDown = useCallback((e) => {
    if (!selRef.current.length) return;
    if (e.shiftKey) {
      const id = blockIdOfEl(e.target);
      if (id) { e.preventDefault(); selectRangeTo(id); return; }
    }
    clearBlockSel();
  }, [blockIdOfEl, selectRangeTo, clearBlockSel]);
  const onBlocksMouseUp = useCallback(() => {
    if (selRef.current.length) return;
    const ids = blocksInDomSelection();
    if (ids.length > 1) { selAnchorRef.current = ids[0]; setSelIds(ids); }
  }, [blocksInDomSelection]);
  /* A block selection must not outlive the user's attention, and the reason is DESTRUCTIVE rather
     than cosmetic. `ownsEvent` falls back to the live DOM selection whenever focus sits on <body>,
     and the native range is deliberately left alive underneath a block selection (so a browser-menu
     Copy still has something to fire on) — so after clicking away from the editor, a printable
     keystroke still resolved INTO this page and `replaceSelectionWithText` deleted the selected
     blocks. Clearing on any interaction outside the block container closes that, and also stops the
     accent wash sitting over blocks that no shortcut still acts on.
     `onBlocksMouseDown` already owns clicks INSIDE; the popovers are excluded because acting on the
     selection from the block/page ⋯ menu is not the user leaving it. */
  useEffect(() => {
    if (!selIds.length) return undefined;
    const outside = (t) => {
      const root = blocksRef.current;
      if (!root || !t || !t.closest) return false;
      if (root.contains(t)) return false;
      return !t.closest('.menu,.pg-seltb,.pg-aigen');
    };
    const onDown = (e) => { if (outside(e.target)) clearBlockSel(); };
    const onFocusIn = (e) => { if (outside(e.target)) clearBlockSel(); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
    };
  }, [selIds.length, clearBlockSel]);

  // A selection that outlived its blocks (undo, a remote edit, a version restore) must not keep
  // painting rows that are gone.
  useEffect(() => {
    setSelIds((prev) => {
      if (!prev.length) return prev;
      const live = new Set(blocks.map((b) => b.id));
      const next = prev.filter((id) => live.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [blocks]);
  useEffect(() => { if (locked) clearBlockSel(); }, [locked, clearBlockSel]);

  // ── selection toolbar (Notion-style: turn-into · marks · link · color · align · comment · AI) ──
  const onSelToolbar = useCallback((id, el) => {
    const r = selRange(el);
    if (!r || r.start === r.end) { setTb(null); return; }
    const sel = window.getSelection(); if (!sel.rangeCount) { setTb(null); return; }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const raw = (el.textContent || '').slice(r.start, r.end);
    setTb({ id, el, top: rect.top - 46, left: Math.max(8, rect.left), selTop: rect.top, start: r.start, end: r.end, text: raw });
  }, []);
  // apply an inline mark to the STORED selection range and keep it selected (marks can be chained even
  // after a submenu steals focus — we never re-read the live selection).
  const onMark = useCallback((mark) => {
    if (locked || !tb) return; const el = tb.el; const t = el.textContent;
    const s = tb.start; const e = Math.max(tb.start, tb.end); if (s === e) return;
    const nt = t.slice(0, s) + mark + t.slice(s, e) + mark + t.slice(e);
    renderInto(el, nt, members); onChange(tb.id, { text: nt });
    const ns = s + mark.length; const ne = e + mark.length;
    setSelection(el, ns, ne); setTb((prev) => (prev ? { ...prev, start: ns, end: ne, text: t.slice(s, e) } : prev));
  }, [tb, onChange, locked, members]);
  // wrap the STORED selection as a link [text](url)
  const onLinkSel = useCallback((url) => {
    if (locked || !tb || !url) return; const el = tb.el; const t = el.textContent;
    const s = tb.start; const e = Math.max(tb.start, tb.end); if (s === e) return;
    const nt = `${t.slice(0, s)}[${t.slice(s, e)}](${url})${t.slice(e)}`;
    renderInto(el, nt, members); onChange(tb.id, { text: nt }); setTb(null);
  }, [tb, onChange, locked, members]);
  const onTurnSel = useCallback((type) => { if (!tb) return; onAction(tb.id, 'turn', type); setTb(null); }, [tb, onAction]);
  const onColorSel = useCallback((color) => { if (!tb) return; onChange(tb.id, { color }); }, [tb, onChange]);
  const onAlignSel = useCallback((align) => { if (!tb) return; onChange(tb.id, { align: align || undefined }); setTb(null); }, [tb, onChange]);
  const onCommentSel = useCallback(() => {
    if (!tb) return;
    setCommentAnchor({ block_id: tb.id, quote: stripMarks(tb.text || '').slice(0, 600), top: tb.selTop || null });
    setShowHistory(false); setShowComments(true); setTb(null);
  }, [tb]);
  // — comment-panel bridge (item: aligned comments + click-to-highlight) —
  // the live viewport rect of a block, so the comments sidebar can position each comment on the row of
  // the text it's anchored to.
  const getBlockRect = useCallback((id) => { const el = blockEls.current.get(id); return el ? el.getBoundingClientRect() : null; }, []);
  // the live rect of the exact quoted PASSAGE inside its block (top = the row to align the comment to,
  // left = the horizontal position, so same-row comments can be ordered left→right). Falls back to the
  // block rect when the quote can't be located.
  const getAnchorRect = useCallback((id, quote) => {
    const el = blockEls.current.get(id); if (!el) return null;
    const q = stripMarks(quote || '').trim();
    if (q) {
      const text = el.textContent || ''; const idx = text.indexOf(q);
      if (idx >= 0) {
        try {
          const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
          let acc = 0; let tn; let sN = null; let sO = 0; let eN = null; let eO = 0; const end = idx + q.length;
          while ((tn = tw.nextNode())) { const len = tn.nodeValue.length; if (sN == null && acc + len > idx) { sN = tn; sO = idx - acc; } if (acc + len >= end) { eN = tn; eO = end - acc; break; } acc += len; }
          if (sN && eN) { const r = document.createRange(); r.setStart(sN, sO); r.setEnd(eN, eO); const rr = r.getBoundingClientRect(); if (rr && (rr.top || rr.left)) return rr; }
        } catch { /* fall through */ }
      }
    }
    return el.getBoundingClientRect();
  }, []);
  // Selecting a comment highlights the exact passage it was added on, in YELLOW, in the editor — and it
  // STAYS lit while that comment is selected. `highlightAnchor(null)` (or an anchor with no block) clears
  // it, which is what the comments panel calls on deselect and on close, so nothing is ever left behind.
  const clearAnchorHighlight = useCallback(() => {
    try { if (typeof window !== 'undefined' && window.CSS && CSS.highlights) CSS.highlights.delete('pg-comment-hl'); } catch { /* ignore */ }
    if (hlBlockRef.current) { try { hlBlockRef.current.classList.remove('pg-anchor-hl'); } catch { /* ignore */ } hlBlockRef.current = null; }
  }, []);
  const highlightAnchor = useCallback((anchor) => {
    clearAnchorHighlight();                                  // one highlight at a time
    if (!anchor || !anchor.block_id) return;                 // null → just clear
    const el = blockEls.current.get(anchor.block_id); if (!el) return;
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { /* ignore */ }
    const quote = stripMarks(anchor.quote || '').trim();
    // Prefer the CSS Custom Highlight API (no DOM mutation → never disturbs the contentEditable)
    if (quote && typeof window !== 'undefined' && window.CSS && CSS.highlights && typeof Highlight !== 'undefined') {
      installCommentHighlightStyles();                       // idempotent; see the note at module scope
      const text = el.textContent || ''; const idx = text.indexOf(quote);
      if (idx >= 0) {
        try {
          const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
          let acc = 0; let tn; let sN = null; let sO = 0; let eN = null; let eO = 0; const end = idx + quote.length;
          while ((tn = tw.nextNode())) {
            const len = tn.nodeValue.length;
            if (sN == null && acc + len > idx) { sN = tn; sO = idx - acc; }
            if (acc + len >= end) { eN = tn; eO = end - acc; break; }
            acc += len;
          }
          if (sN && eN) {
            const range = document.createRange(); range.setStart(sN, sO); range.setEnd(eN, eO);
            CSS.highlights.set('pg-comment-hl', new Highlight(range)); return;
          }
        } catch { /* fall through to the block wash */ }
      }
    }
    el.classList.add('pg-anchor-hl'); hlBlockRef.current = el;   // fallback: wash the whole block yellow
  }, [clearAnchorHighlight]);
  useEffect(() => () => clearAnchorHighlight(), [clearAnchorHighlight]);
  useEffect(() => { const h = () => { const ae = document.activeElement; if (ae && ae.closest && ae.closest('.pg-seltb')) return; const s = window.getSelection(); if (!s || s.isCollapsed) setTb(null); }; document.addEventListener('selectionchange', h); return () => document.removeEventListener('selectionchange', h); }, []);

  // drag-reorder
  const dragApi = {
    dragId, setDragId,
    onOver: (id) => { overId.current = id; },
    onDrop: (targetId) => {
      const src = dragId; setDragId(null); if (!src || src === targetId) return;
      commit((prev) => { const from = prev.findIndex((b) => b.id === src); const to = prev.findIndex((b) => b.id === targetId); if (from < 0 || to < 0) return prev; const arr = [...prev]; const [m] = arr.splice(from, 1); arr.splice(to, 0, m); return arr; });
    },
  };

  const saveMeta = useCallback((patch) => {
    clearTimeout(metaTimer.current);
    metaTimer.current = setTimeout(() => {
      // Broadcast the metadata change to live collaborators (title/icon/cover/visibility) — meta is NOT in
      // the shared Y.Doc, so without this a peer wouldn't see it until they reload. Guarded on collab, so
      // this is completely INERT when collaboration is off / not synced (byte-identical to before). Debounced
      // inside the same metaTimer as the REST persist so per-keystroke title edits don't flood the socket.
      if (collabActiveRef.current && collabRef.current) {
        try { collabRef.current.sendMeta(patch); } catch { /* ignore */ }
      }
      updatePageMeta(pid, patch).then((p) => onMeta && onMeta(p)).catch(() => {});
    }, 400);
  }, [pid, onMeta]);

  // ── Tag this page to initiative(s): the whole page is sent to each as a signal (correlate + classify + attach) ──
  const [tagOpen, setTagOpen] = useState(false);
  const [tagAnchor, setTagAnchor] = useState(null);  // floating-dropdown anchor rect
  const [tagInits, setTagInits] = useState(null);   // null = loading
  const [tagQ, setTagQ] = useState('');
  const [tagSel, setTagSel] = useState([]);          // selected initiative ids
  const [tagBusy, setTagBusy] = useState(false);
  const openTagPicker = useCallback((anchor) => {
    setTagAnchor(anchor || null); setTagOpen(true); setTagSel([]); setTagQ('');
    // ALWAYS refetch on open. The old `if (tagInits === null)` guard cached the list for the
    // lifetime of the editor, so a deleted initiative stayed selectable after the first open.
    listInitiatives().then((r) => setTagInits((r.items || []).filter((i) => !i.archived)))
      .catch(() => setTagInits((prev) => prev || []));
  }, []);
  openTagRef.current = openTagPicker;   // keep the slash-command bridge pointing at the latest opener
  const sendPageToInitiatives = useCallback(async () => {
    if (tagBusy || !tagSel.length) return;
    setTagBusy(true);
    // Pressing Send CLOSES the dropdown, always — on the happy path, on a save conflict and on a
    // failure alike. A stuck-open menu is not an error surface; the toasts below are.
    setTagOpen(false);
    try {
      // Never classify an older page snapshot.  The most recent content lives in
      // the editor's debounced save queue, so persist it before the server reads
      // the page for the initiative signal.
      clearTimeout(saveTimer.current);
      if (!(await flush())) {
        toast('Save this page before sending it to an initiative.', { type: 'error' });
        return;
      }
      // A STICKY progress toast: the attach runs a classification pass that takes tens of seconds,
      // and until now the UI said nothing at all between click and result.
      const prog = toastLoading(`Attaching this page to ${tagSel.length} initiative${tagSel.length === 1 ? '' : 's'}…`);
      const res = await tagPageToInitiatives(pid, tagSel);
      const n = res.tagged ?? tagSel.length;
      if (n > 0) {
        const pending = (res.results || []).filter((item) => item?.classification_state === 'pending_retry').length;
        const partial = n < tagSel.length;
        prog.success(`${partial ? `Sent this page to ${n} of ${tagSel.length} initiatives` : `Sent this page to ${n} initiative${n === 1 ? '' : 's'}`}${pending ? ` — ${pending} classification${pending === 1 ? '' : 's'} will retry automatically.` : partial ? ' — retry the remaining destination.' : ' — it is now a captured signal.'}`);
      } else {
        prog.error('The page could not be added — please try again.');
      }
    } catch (e) { toast(e.message || 'Could not tag the page.', { type: 'error' }); }
    finally { setTagBusy(false); setTagSel([]); }
  }, [pid, tagSel, tagBusy, flush]);

  // Set the page's SHARE level (one control, three levels). Private = only you · view = workspace can view
  // (read-only for others) · edit = workspace can edit together (live collaboration). Maps to the stored
  // visibility ('private'|'public') + the collab flag; owner-only + persisted in one meta write.
  const setShareLevel = useCallback((level) => {
    if (!canManage) return;
    const vis = level === 'private' ? 'private' : 'public';
    const col = level === 'edit';
    setVisibility(vis); setCollab(col); saveMeta({ visibility: vis, collab: col });
    toast(level === 'private' ? 'Now private — only you' : level === 'edit' ? 'Live collaboration on — the workspace can edit together' : 'Shared — the workspace can view', { type: 'info' });
  }, [saveMeta, canManage]);

  const toggleLocked = useCallback(() => {
    if (!canManage) return;
    setLockField((v) => { const n = !v; saveMeta({ locked: n }); toast(n ? 'Page locked — editing disabled' : 'Page unlocked', { type: 'info' }); return n; });
  }, [saveMeta, canManage]);
  const toggleVerified = useCallback(() => {
    if (!canManage) return;
    setVerified((v) => { const n = !v; saveMeta({ verified: n }); return n; });
  }, [saveMeta, canManage]);

  // ── inline AI writing assistant — rewrite / continue / GENERATE a block's text in place ──
  // Tuned PER BLOCK TYPE via `block_type` (the backend gives a heading, code block, list, callout etc.
  // a different prompt). `generate` writes fresh content into an (often empty) block from an instruction.
  const [aiGen, setAiGen] = useState(null);   // { id, rect } → the "Generate with AI" inline prompt
  const onAi = useCallback(async (id, action, instruction = '') => {
    if (locked || aiBusy) return;
    const b = blocks.find((x) => x.id === id); if (!b) return;
    if (action !== 'generate' && !String(b.text || '').trim()) { toast('Write some text first', { type: 'info' }); return; }
    setAiBusy({ id, action });
    // An ADD action shows a BLANK placeholder row on the line above this block. (If that block is
    // hidden inside a collapsed toggle the render loop falls the row back to the top — see aiRowAt.)
    setAiRow(AI_ADDS.has(action) ? { beforeId: id } : null);
    try {
      const ctx = nearbyPageAiText(blocks, id);
      const out = await pageAi({ action, text: b.text || '', instruction, context: ctx, block_type: b.type });
      if (out) {
        if (action === 'continue') {
          // append as a NEW paragraph after the block
          commit((prev) => { const i = prev.findIndex((x) => x.id === id); if (i < 0) return prev; const arr = [...prev]; const nb = { id: uid(), type: 'paragraph', text: out }; arr.splice(i + 1, 0, nb); return arr; });
        } else {
          const el = blockEls.current.get(id); if (el) renderInto(el, out, members);
          onChange(id, { text: out });
        }
        toast('AI updated the text', { type: 'success' });
      }
    } catch (e) { toast(e.message || 'AI is unavailable', { type: 'error' }); }
    // both indicators clear on EVERY exit path (a throw above is already caught) — a stranded
    // placeholder row would sit on the page forever
    setAiBusy(null); setAiRow(null);
  }, [blocks, commit, onChange, locked, aiBusy, members]);
  // open the "Generate with AI" inline prompt anchored to a block (or run immediately with an instruction)
  const openAiGen = useCallback((id) => {
    const el = blockEls.current.get(id); const rect = el ? el.getBoundingClientRect() : null;
    setAiGen({ id, rect: rect ? { top: rect.top, bottom: rect.bottom, left: rect.left, x: rect.left } : null });
  }, []);
  const runAiGen = useCallback((instruction) => {
    const g = aiGen; setAiGen(null);
    if (g && g.id) onAi(g.id, 'generate', instruction || '');
  }, [aiGen, onAi]);

  // jump to a heading block (TOC) — scroll it into view + focus
  const onJump = useCallback((id) => { const el = blockEls.current.get(id); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus(); } }, []);

  // insert an @mention (replaces the "@query" being typed with "@Name ", rendered as an avatar chip).
  // Side effects MUST be outside setState — React StrictMode double-invokes updaters, which would mutate
  // the DOM twice (dup the name). Bounds are guarded against any stale offset.
  const onMentionPick = useCallback((member) => {
    const m = mention;
    if (m && member && member.name) {
      const el = blockEls.current.get(m.id);
      if (el) {
        const t = el.textContent;
        const start = Math.max(0, Math.min(m.start, t.length));
        const at = Math.max(start, Math.min(m.at, t.length));
        const insert = `@${member.name} `;
        const nt = t.slice(0, start) + insert + t.slice(at);
        onChange(m.id, { text: nt });
        renderInto(el, nt, members.length ? members : [member]);
        setCaret(el, start + insert.length);
      }
    }
    setMention(null);
  }, [mention, onChange, members]);

  // ── page-level AI — summarize the whole page or extract action items ──
  const [pageAiBusy, setPageAiBusy] = useState(false);
  // The ⋯ toolbar dropdown (all page actions). It holds ~20 rows, so as an `position:absolute;
  // top:100%` child it ran straight off the bottom of the screen with no flip and no clamp — and
  // being inside `.app{zoom}` it was mis-placed too. It now carries an anchor RECT and renders via
  // <Floating> (portal + flip + viewport clamp + its own outside-click/Escape dismissal), which is
  // why the bespoke mousedown listener below is gone.
  const openDropdown = useMenu();   // the app's ONE menu primitive (flip, zoom, single-open, search)
  const runPageAi = useCallback(async (kind) => {
    if (locked || pageAiBusy) return;
    setPageAiBusy(kind);
    // The page lane also paints a BLANK row where its output lands (summary → the very top; action
    // items → directly under the summary), instead of veiling the whole document.
    setAiRow(kind === 'summarize' ? { atTop: true } : { atSummaryEnd: true });
    try {
      const text = pageAiText(blocks);
      if (!text.trim()) { toast('Write some content first', { type: 'info' }); return; }
      if (kind === 'summarize') {
        const out = await pageAi({ action: 'summarize', text });
        commit((prev) => [{ id: uid(), type: 'callout', icon: '📝', text: out, color: 'blue', ai: 'page_summary' }, ...prev]);
        toast('Summary added at the top', { type: 'success' });
      } else if (kind === 'actions') {
        const out = await pageAi({ action: 'custom', instruction: 'Extract the concrete action items as a plain list, one item per line, no numbering or bullet characters.', text });
        const items = out.split('\n').map((l) => l.replace(/^[-*\d.)\s]+/, '').trim()).filter(Boolean).slice(0, 20);
        if (!items.length) { toast('No action items found', { type: 'info' }); }
        else {
          const underSummary = summaryEnd(blocks) > 0;
          // Action items belong DIRECTLY BELOW the summary section and ABOVE the rest of the page (they
          // used to be appended at the very bottom). Re-running replaces the previous AI section rather
          // than stacking a second one. Never mutate `prev` — StrictMode double-invokes the updater.
          commit((prev) => {
            const arr = [...prev];
            // ONLY our own marked section is replaced — matching on the heading TEXT would delete an
            // "Action items" heading (and the to-dos under it) that the user wrote themselves.
            const h = arr.findIndex((b) => b.type === 'heading_3' && b.ai === 'page_actions');
            if (h >= 0) { let e2 = h + 1; while (e2 < arr.length && arr[e2].type === 'to_do') e2 += 1; arr.splice(h, e2 - h); }
            const at = summaryEnd(arr);
            arr.splice(at, 0, { id: uid(), type: 'heading_3', text: 'Action items', ai: 'page_actions' },
              ...items.map((t) => ({ id: uid(), type: 'to_do', text: t, checked: false })));
            return arr;
          });
          toast(`${items.length} action item${items.length === 1 ? '' : 's'} added ${underSummary ? 'below the summary' : 'at the top'}`, { type: 'success' });
        }
      }
    } catch (e) { toast(e.message || 'AI is unavailable', { type: 'error' }); }
    // `finally` — the empty-page guard above returns EARLY, and it must not strand the busy flag or the
    // placeholder row on the page.
    finally { setPageAiBusy(false); setAiRow(null); }
  }, [blocks, commit, locked, pageAiBusy]);

  const wordCount = blocks.reduce((s, b) => s + (b.text ? stripMarks(b.text).trim().split(/\s+/).filter(Boolean).length : 0), 0);

  /* Which blocks a collapsed toggle is hiding. Computed HERE — above the loading/error early returns
     — because it is a hook and because the block-selection handlers need the same answer the render
     uses: "select all blocks" must mean the blocks you can actually see, and an arrow key must not
     step into a block that is folded away. `visibleIdsRef` is the synchronous copy those
     document-level listeners read. */
  const hidden = useMemo(() => {
    const out = new Set(); let hideUnder = null;
    for (const b of blocks) {
      if (hideUnder != null) { if ((b.depth || 0) > hideUnder) { out.add(b.id); continue; } hideUnder = null; }
      if (b.type === 'toggle' && b.collapsed) hideUnder = (b.depth || 0);
    }
    return out;
  }, [blocks]);
  visibleIdsRef.current = blocks.filter((b) => !hidden.has(b.id)).map((b) => b.id);
  const selSet = useMemo(() => new Set(selIds), [selIds]);

  const onImportFile = useCallback(async (e) => {
    if (locked) return;
    const f = e.target.files && e.target.files[0]; if (e.target) e.target.value = '';
    if (!f) return;
    setImporting(true);
    try {
      const res = await uploadPageDoc(pid, f);
      if (res.blocks) {
        pendingBlocks.current = null; clearTimeout(saveTimer.current); revRef.current = res.rev || revRef.current; setBlocks(res.blocks); setSaved('saved');
        // COLLAB: an import REPLACES the whole block array. When the room is synced, push it into the shared
        // Y.Doc so collaborators converge immediately (and a rejoin sees it) without the local user typing,
        // and the room can't overwrite the import on materialize. Inert when collab is off/not-synced.
        if (collabActiveRef.current && collabRef.current) {
          try { collabRef.current.applyLocalBlocks(res.blocks); } catch { /* stays on REST */ }
        }
      }
      toast(`Imported ${res.name || 'document'}`, { type: 'success' });
    } catch (err2) { toast(err2.message || 'Could not import the document', { type: 'error' }); }
    setImporting(false);
  }, [pid, locked]);

  // upload a cover IMAGE file (item: cover can be uploaded, not just linked). Reuses the workspace storage
  // + a page-scoped inline URL, then sets the cover meta so it renders for anyone who can view the page.
  const onCoverFile = useCallback(async (e) => {
    if (locked) return;
    const f = e.target.files && e.target.files[0]; if (e.target) e.target.value = '';
    if (!f) return;
    setCoverBusy(true);
    try {
      const url = await uploadPageCover(pid, f);
      setCover(url); setCoverEdit(false);
      if (collabActiveRef.current && collabRef.current) { try { collabRef.current.sendMeta({ cover: url }); } catch { /* ignore */ } }
      if (onMeta) { try { onMeta({ id: pid, cover: url }); } catch { /* ignore */ } }
      toast('Cover updated', { type: 'success' });
    } catch (err3) { toast(err3.message || 'Could not upload the cover image', { type: 'error' }); }
    setCoverBusy(false);
  }, [pid, locked, onMeta]);

  if (err) return <div className="view__pad" style={{ marginInline: 'auto' }}><div role="alert" style={{ padding: '10px 14px', borderRadius: 'var(--r)', background: 'var(--danger-weak)', border: '1px solid var(--danger)', color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>{err}</div></div>;
  if (!page) return <div className="view__pad" style={{ paddingTop: 18, marginInline: 'auto' }}><span className="skel" style={{ height: 40, width: 240, marginBottom: 20 }} />{[...Array(4)].map((_, i) => <span key={i} className="skel" style={{ height: 22, marginBottom: 10 }} />)}</div>;

  // (`hidden` — the blocks a collapsed toggle folds away — is computed above the early returns,
  //  because the block-selection handlers need the same visible-order answer this render uses.)
  // headings → table-of-contents entries (level 1-3)
  const headings = blocks
    .filter((b) => ['heading_1', 'heading_2', 'heading_3'].includes(b.type) && (b.text || '').trim())
    .map((b) => ({ id: b.id, level: Number(b.type.slice(-1)), text: b.text }));
  // group consecutive blocks sharing a `row` id into horizontal rows; within a row, group by `col` into
  // vertical COLUMNS (a column may STACK several blocks; a block with no col = its own single-block column).
  let num = 0;
  const rows = [];
  let curRow = null;
  for (const b of blocks) {
    if (hidden.has(b.id)) continue;
    if (b.type === 'numbered_list_item') num += 1; else num = 0;
    const item = { b, n: b.type === 'numbered_list_item' ? num : null };
    const rid = b.row || null;
    if (rid && curRow && curRow.rid === rid) curRow.items.push(item);
    else { curRow = { rid: rid || `solo-${b.id}`, items: [item] }; rows.push(curRow); }
  }
  for (const row of rows) {
    const cols = []; const map = {};
    for (const it of row.items) {
      const key = it.b.col || it.b.id;
      if (!map[key]) { map[key] = { key, span: it.b.span || 1, items: [] }; cols.push(map[key]); }
      map[key].items.push(it);
    }
    row.cols = cols;
  }
  /* How wide this page is allowed to get. Driven by the WIDEST row, so adding one pair of columns
     anywhere widens the document rather than squeezing that row alone — and a page that is all
     prose stays at the reading measure. This replaced a flat `maxWidth:'none'`, which stretched a
     single column of body text to the whole window (measured: 1804px at a 1920 viewport, ~200
     characters a line). */
  const maxCols = rows.reduce((m, r) => Math.max(m, (r.cols || []).length), 1);
  const docMaxW = DOC_BASE_W + Math.max(0, maxCols - 1) * DOC_COL_STEP;

  // a drag is in flight → EVERY droppable block paints its area (not just the hovered one)
  const dragging = dragId != null;

  // ── AI PLACEHOLDER ROW ──────────────────────────────────────────────────────────────────────────
  // The AI indicator for content the AI is ADDING renders as its own BLANK row, on the line ABOVE the
  // block it was generated from — never as a veil over the source block (which the AI isn't changing).
  // Resolve WHICH visible block it sits above here, so a target hidden inside a collapsed toggle (its
  // id never appears in `rows`) falls back to the top instead of silently dropping the indicator.
  const aiRowLabel = PAGE_AI_LABEL[pageAiBusy] || AI_BUSY_LABEL[aiBusy?.action] || 'AI is working';
  // a plain ELEMENT, not an inline component: a component declared in the render body is a new type on
  // every render, which would remount AiDotField (and restart its measured grid) each time
  const aiRowEl = (
    <div className="doc__row pg-ai-row">
      <div className="pg-blockbody pg-ai-rowbody"><AiDotField label={aiRowLabel} /></div>
    </div>
  );
  // 'actions' lands directly under the summary section → its placeholder sits above the first block that
  // is NOT part of the summary; with no summary that is block 0, i.e. the top.
  let aiRowBefore = aiRow?.beforeId || null;
  const aiSumEnd = aiRow?.atSummaryEnd ? summaryEnd(blocks) : -1;
  if (aiSumEnd >= 0) aiRowBefore = (blocks[aiSumEnd] || {}).id || null;
  if (aiRowBefore && !blocks.some((b) => b.id === aiRowBefore && !hidden.has(b.id))) aiRowBefore = null;
  const aiRowAtEnd = !!aiRow && !aiRowBefore && aiSumEnd >= blocks.length;   // the whole page IS the summary
  const aiRowAtTop = !!aiRow && !aiRowBefore && !aiRowAtEnd;
  /* ── WHO IS ON THIS PAGE ───────────────────────────────────────────────────────────────────────
     THREE THINGS WERE WRONG. (1) The list was filtered to `collabOn`, so on a view-only page — where
     the room now exists precisely so readers can be seen — it was always empty. (2) The local user was
     removed, so you never saw yourself on someone else's page and had no way to tell whether you were
     even connected. (3) The dedupe ran AFTER the self-filter, so your own second tab came back as a
     stranger.
     Now: dedupe FIRST by user id, keep everyone, and mark which entry is you. A person writing in two
     tabs is one person, and `writing` wins across their connections. */
  const presenceAvatars = [];
  const seenPresence = new Map();
  for (const u of (presenceOn ? presence : [])) {
    if (!u || !u.conn) continue;
    const uid = (u.user && u.user.id) || u.conn;
    const mine = u.conn === selfConnRef.current;
    const prev = seenPresence.get(uid);
    if (prev) {
      // same human, second connection — merge rather than list them twice
      prev.writing = prev.writing || (!!u.writing && (presenceNow - (u._at || 0)) < WRITING_DECAY_MS);
      prev.isMe = prev.isMe || mine;
      continue;
    }
    const entry = { ...u, isMe: mine, writing: !!u.writing && (presenceNow - (u._at || 0)) < WRITING_DECAY_MS };
    seenPresence.set(uid, entry);
    presenceAvatars.push(entry);
  }
  // You first — it is the one entry the reader is looking for to know they are connected.
  presenceAvatars.sort((a, z) => (z.isMe ? 1 : 0) - (a.isMe ? 1 : 0));
  return (
    <div ref={padRef} className="view__pad view__pad--wide pg-editor-pad" style={{ paddingTop: 18 }}>
      <div className="row gap2" style={{ marginBottom: 8 }}>
        {verified ? <Chip mono title="This page is marked verified">✔ Verified</Chip> : null}
        {lockField ? <Chip mono title="This page is locked (read-only) — unlock it from the ⋯ menu">🔒 Locked</Chip> : null}
        {!lockField && !canEditShare ? <Chip mono title="You can view this page. The owner hasn’t shared it for editing.">👁 View only</Chip> : null}
        {collabOn && canEditShare ? <span className="pg-live" title="Live collaboration is on — edits sync in real time"><span className="pg-live__dot" aria-hidden="true" />Live</span> : null}
        {wordCount > 0 ? <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{wordCount} word{wordCount === 1 ? '' : 's'}</span> : null}
        <span className="grow" />
        <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{saved === 'saving' ? 'Saving…' : saved === 'error' ? 'Save failed' : 'Saved'}</span>
        {/* ZOOM — top-right corner, OUTSIDE `.doc`, so the control itself never scales with the
            page it controls. Shows the live %, opens a stepper + presets. */}
        <button
          type="button" className="pg-zoombtn mono"
          title={`Page zoom — ⌘+ / ⌘− / ⌘0${fit < 1 ? ` · auto-fitted to ${Math.round(fit * 100)}% for the open panel` : ''}`}
          aria-label="Page zoom"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setZoomMenu((m) => (m ? null : { top: r.top, bottom: r.bottom, x: r.right - 190 }));
          }}
        >
          {Math.round(zoom * fit * 100)}%
        </button>
        {zoomMenu ? (
          <Floating anchor={zoomMenu} className="menu pg-zoom-menu" role="menu" zIndex={330} gap={4}
            onDismiss={() => setZoomMenu(null)} style={{ minWidth: 190 }}>
            <div className="pg-zoom-row">
              <button type="button" className="pg-zoom-step" title="Zoom out (⌘−)" onClick={() => stepZoom(-1)}>−</button>
              <span className="pg-zoom-val mono">{Math.round(zoom * 100)}%</span>
              <button type="button" className="pg-zoom-step" title="Zoom in (⌘+)" onClick={() => stepZoom(1)}>+</button>
            </div>
            <div className="menu__sep" />
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => (
              <div key={z} className="menu__item" role="button" onClick={() => { setZoom(z); setZoomMenu(null); }}>
                <span className="menu__item-t">{Math.round(z * 100)}%</span>
                {Math.abs(zoom - z) < 0.001 ? <span className="menu__item-ck"><Icon name="check" size={12} /></span> : null}
              </div>
            ))}
            <div className="menu__sep" />
            <div className="menu__item" role="button" onClick={() => { setZoom(1); setZoomMenu(null); }}>
              <span className="menu__item-t">Reset to 100%</span><span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>⌘0</span>
            </div>
            {fit < 1 ? (
              <div className="pg-zoom-note faint">
                Auto-fitted to {Math.round(fit * 100)}% while the side panel is open, so the page still fits the card.
              </div>
            ) : null}
          </Floating>
        ) : null}
      </div>
      {/* PAGE CHROME — deliberately OUTSIDE `.doc`. `.doc` is now a CENTRED, width-limited reading
          column, so anything inside it right-aligns to the column edge — which put the ⋯ menu in the
          middle of the screen instead of the far right. This row is chrome, not document content, so
          it spans the pad and its right-hand group lands directly under the "Saved" indicator above. */}
      <div className="row gap2 pg-toolbar" style={{ marginTop: -2, marginBottom: 4, flexWrap: 'wrap', alignItems: 'center' }}>
        {/* The label follows the state — a button that still says "Add cover" while the picker is
            already open gives the user no clue that clicking it again is the way back. */}
        {!cover ? (
          <Button variant="ghost" size="sm" icon={<span>🖼</span>} onClick={() => setCoverEdit((v) => !v)}
                  disabled={locked} aria-expanded={coverEdit}
                  title={coverEdit ? 'Close the cover picker' : 'Add a cover image'}>
            {coverEdit ? 'Cancel' : 'Add cover'}
          </Button>
        ) : <span aria-hidden="true" />}
        <div className="row gap2" style={{ marginLeft: 'auto', flexWrap: 'wrap', alignItems: 'center' }}>
          {/* live collaborators currently in this page (presence avatars, colored to match their cursors) */}
          {presenceOn && presenceAvatars.length ? (
            <span className="pg-collab-avatars"
                  title={presenceAvatars.map((u) => `${u.isMe ? 'You' : ((u.user && u.user.name) || 'Someone')}${u.writing ? ' — writing' : u.can_write === false ? ' — viewing' : ''}`).join('\n')}>
              {presenceAvatars.slice(0, 5).map((u) => (
                /* WRITING vs VIEWING, told apart properly. Every peer used to get the same hard 2px
                   ring in a random palette colour — including a red that read as an error badge — so
                   the ring said only "a person", which the avatar already said. Now the ring is a
                   soft tint of the person's own colour, and only someone ACTIVELY WRITING gets the
                   full-strength ring plus a quiet pulse. Nothing moves on a page where nobody is
                   typing. */
                <span key={u.conn}
                      className={`pg-collab-av${u.writing ? ' pg-collab-av--writing' : ''}${u.isMe ? ' pg-collab-av--me' : ''}`}
                      style={{ '--pgu': u.color || 'var(--accent)' }}
                      title={`${u.isMe ? 'You' : ((u.user && u.user.name) || 'Someone')}${u.writing ? ' — writing now' : u.can_write === false ? ' — viewing' : ' — here'}`}>
                  <Avatar id={u.user && u.user.avatar} seed={(u.user && (u.user.email || u.user.name)) || u.conn} size={22} />
                </span>
              ))}
              {presenceAvatars.length > 5 ? <span className="pg-collab-more">+{presenceAvatars.length - 5}</span> : null}
            </span>
          ) : null}
          {/* who created this page */}
          {page?.owner?.name ? (
            <span className="pg-creator" title={`Created by ${page.owner.name}`}>
              <Avatar id={(members.find((m) => String(m.id) === String(page.owner.id)) || {}).avatar || page.owner.avatar} seed={page.owner.email || page.owner.name} size={22} />
              <span className="pg-creator__nm">{page.owner.name}</span>
            </span>
          ) : null}
          {/* all page actions folded into a ⋯ menu */}
          {/* THE APP'S ONE MENU PRIMITIVE. This was a hand-built <Floating> popover: it right-aligned
              itself by guessing its own width (`r.right - 220`), did not flip when the page is
              scrolled near the bottom, ignored the shell's ambient zoom, and could sit open at the
              same time as another menu. The primitive handles all four, and gets a search box for
              free once the list is this long. */}
          <IconButton variant="ghost" size="sm" title={pageAiBusy ? 'AI is working…' : 'Page actions'} aria-label="Page actions"
            onClick={(e) => {
              const aiOff = !!(locked || pageAiBusy);
              const items = [
                { label: 'Summarize page', emoji: '\ud83d\udcdd', disabled: aiOff, onClick: () => runPageAi('summarize') },
                { label: 'Extract action items', emoji: '\u2705', disabled: aiOff, onClick: () => runPageAi('actions') },
                { sep: true },
                // the two side panels are mutually exclusive — they dock in the SAME slot, and the
                // history diff replaces the document body the comments rail aligns itself to
                { label: `Comments${commentCount > 0 ? ` \u00b7 ${commentCount}` : ''}`, emoji: '\ud83d\udcac',
                  onClick: () => { setCommentAnchor(null); setShowHistory(false); setShowComments((v) => !v); } },
                { label: 'Version history', emoji: '\ud83d\udd58', onClick: () => { setShowComments(false); setShowHistory(true); } },
                { sep: true },
                { label: verified ? 'Verified' : 'Mark verified', emoji: '\u2714', selected: verified,
                  disabled: !canManage, onClick: toggleVerified },
                { label: lockField ? 'Locked (read-only)' : 'Lock page', emoji: lockField ? '\ud83d\udd12' : '\ud83d\udd13',
                  selected: !!lockField, disabled: !canManage, onClick: toggleLocked },
                { sep: true },
              ];
              // SHARE — one control, three levels. A restricted page's audience is set by whatever
              // shared it (a meeting), so it is stated rather than offered.
              if (shareLevel === 'restricted') {
                items.push({ label: 'Shared with attendees', emoji: '\ud83d\udc65', disabled: true });
              } else {
                for (const o of [
                  { key: 'private', emoji: '\ud83d\udd12', label: 'Private \u2014 only you' },
                  { key: 'view', emoji: '\ud83c\udf10', label: 'Workspace can view' },
                  { key: 'edit', emoji: '\ud83d\udc65', label: COLLAB_AVAILABLE ? 'Workspace can edit \u00b7 live collaboration' : 'Workspace can edit' },
                ]) {
                  items.push({
                    label: o.label, emoji: o.emoji, selected: shareLevel === o.key, disabled: !canManage,
                    hint: !canManage ? 'Only the page\u2019s creator can change sharing.' : undefined,
                    onClick: () => setShareLevel(o.key),
                  });
                }
              }
              items.push({ sep: true });
              items.push({ label: importing ? 'Importing\u2026' : 'Import document', emoji: '\u2b06',
                           disabled: importing || locked,
                           onClick: () => importRef.current && importRef.current.click() });
              items.push({ sep: true });
              // EXPORT — client-side, so it works on a view-only or locked page too.
              items.push({ label: 'Copy page', emoji: '\u29c9', sub: '\u2318A \u2318C', onClick: copyWholePage });
              items.push({ label: 'HTML (.html)', emoji: '\ud83c\udf10',
                           onClick: async () => { await exportPageHtml(blocks, { title, icon, cover, pageId: pid }); toast('Exported as HTML', { type: 'success' }); } });
              items.push({ label: 'PDF (print)', emoji: '\ud83d\udcc4',
                           onClick: () => exportPagePdf(blocks, { title, icon, cover, pageId: pid }) });
              openDropdown(e.currentTarget, items, { placeholder: 'Search actions' });
            }}>
            {/* keep the glyph MOUNTED while the page AI runs (just dimmed) — swapping in a text
                ellipsis changed the button's intrinsic size and made the toolbar jump */}
            <Icon name="dots" size={16} style={pageAiBusy ? { opacity: 0.45 } : undefined} />
          </IconButton>
          <input ref={importRef} type="file" hidden accept=".pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.csv,.tsv,.html,.htm,.epub,.md,.txt,.json,.xml,.rtf,.odt" onChange={onImportFile} />
        </div>
        {coverEdit && (
          <div className="row gap2" style={{ width: '100%', flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
            <Button size="sm" variant="ghost" icon={<span>⬆</span>} disabled={locked || coverBusy} onClick={() => coverFileRef.current && coverFileRef.current.click()}>{coverBusy ? 'Uploading…' : 'Upload image'}</Button>
            <input className="input grow" style={{ minWidth: 160 }} autoFocus disabled={locked} placeholder="…or paste an image URL and press Enter" onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { const v = e.target.value.trim(); if (v) { setCover(v); saveMeta({ cover: v }); } setCoverEdit(false); } if (e.key === 'Escape') setCoverEdit(false); }} />
            {/* AN EXPLICIT WAY OUT. Opening this row with no cover chosen left the user stuck: the
                only exits were Escape (which is bound to the URL input, so it dies the moment focus
                moves to the Upload button) and re-clicking a button still labelled "Add cover",
                which does not read as "cancel". A picker you cannot close is worse than one you
                cannot open. The document-level Escape below covers the same exit from anywhere. */}
            <Button size="sm" variant="ghost" onClick={() => setCoverEdit(false)}>Cancel</Button>
            <input ref={coverFileRef} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={onCoverFile} />
          </div>
        )}
      </div>
      <div className="doc fade-in pg-doc" style={{ maxWidth: docMaxW, zoom: zoom * fit }}>
        {cover ? (
          <div style={{ position: 'relative', height: 160, borderRadius: 'var(--r)', overflow: 'hidden', margin: '0 0 18px', backgroundImage: `url(${pageAssetUrl(cover)})`, backgroundSize: 'cover', backgroundPosition: 'center' }}>
            <div className="row gap2" style={{ position: 'absolute', right: 10, bottom: 10 }}>
              <Button size="sm" disabled={locked} onClick={() => setCoverEdit((v) => !v)}>Change cover</Button>
              <Button size="sm" disabled={locked} onClick={() => { setCover(''); saveMeta({ cover: '' }); }}>Remove</Button>
            </div>
          </div>
        ) : null}


        {tagOpen && (
          <Floating anchor={tagAnchor || TAG_FALLBACK_ANCHOR} className="menu menu--search piv-railpick pg-tag-dd" zIndex={1200} gap={6} onDismiss={() => setTagOpen(false)}>
            <div className="menu__search"><Icon name="target" size={13} /><input className="menu__sinput" autoFocus placeholder="Send page to an initiative…" value={tagQ} onChange={(e) => setTagQ(e.target.value)} /></div>
            <div className="menu__list">
              {tagInits === null ? (
                <div className="menu__item muted" style={{ cursor: 'default' }}>Loading…</div>
              ) : (() => {
                const qq = tagQ.trim().toLowerCase();
                // match the CODE as well as the name — the code (IN-12) is what a PM actually types
                const opts = (tagInits || []).filter((i) => !qq
                  || `${i.name || ''} ${i.human_id || ''}`.toLowerCase().includes(qq)).slice(0, 60);
                if (!opts.length) return <div className="menu__item muted" style={{ cursor: 'default' }}>{tagInits.length ? 'No match.' : 'No initiatives yet.'}</div>;
                return opts.map((i) => {
                  const on = tagSel.includes(i.id);
                  return (
                    <div key={i.id} className="menu__item" role="button" onClick={() => setTagSel((s) => (on ? s.filter((x) => x !== i.id) : [...s, i.id]))}>
                      <span style={{ width: 14, flex: 'none', color: 'var(--accent)' }}>{on ? <Icon name="check" size={12} /> : ''}</span>
                      {/* code FIRST — it is the identifier a PM refers to; mirrors livechat Composer */}
                      <span className="menu__item-t pg-initrow">
                        {i.human_id ? <span className="pg-initrow__code">{i.human_id}</span> : null}
                        <span className="pg-initrow__nm">{i.name || 'Untitled initiative'}</span>
                      </span>
                      {i.stage ? <span className="chip chip--mono">{i.stage}</span> : null}
                    </div>
                  );
                });
              })()}
            </div>
            <div className="row gap2 between" style={{ padding: '8px 10px', borderTop: '1px solid var(--hairline)' }}>
              <span className="muted" style={{ fontSize: 'var(--t-xs)' }}>{tagSel.length} selected</span>
              <span className="row gap2">
                <Button size="sm" variant="ghost" onClick={() => setTagOpen(false)}>Cancel</Button>
                <Button size="sm" variant="accent" onClick={sendPageToInitiatives} disabled={tagBusy || !tagSel.length}>{tagBusy ? 'Sending…' : 'Send'}</Button>
              </span>
            </div>
          </Floating>
        )}

        <div className="row gap2" style={{ alignItems: 'center', marginBottom: 4 }}>
          <button type="button" disabled={locked} className="doc__icon" style={{ border: 0, background: 'none', cursor: locked ? 'default' : 'pointer', padding: 0 }} title="Page icon"
            onClick={(e) => {
              // Clicking the icon while the picker is OPEN already dismissed it on mousedown (both
              // Floating and EmojiPicker listen for that), so a plain toggle here would re-open it on
              // the very next click event and the button could never shut it. Ignore a re-open that
              // lands right after a dismiss instead.
              if (Date.now() - emojiClosedAt.current < 300) return;
              const r = e.currentTarget.getBoundingClientRect();
              setEmojiOpen({ top: r.top, bottom: r.bottom, left: r.left, x: r.left });
            }}><PageIcon icon={icon} size={46} seed={iconWorkspace && (iconWorkspace.slug || iconWorkspace.name)} /></button>
          {/* The ~400px picker used to render INLINE as a bare `.menu` (position:fixed with no top/left),
              so it took its static position inside the doubly-zoomed `.doc` and ran straight off the
              bottom of the screen. <Floating> is the collision-aware positioner every other Pages popover
              already uses — it portals to <body> (escaping both zooms), flips above when there is no room
              below, clamps both axes and caps its height. Mirrors PagesPage's identical picker. */}
          {emojiOpen && (
            <Floating anchor={emojiOpen} zIndex={1200} gap={6} onDismiss={closeEmoji}>
              <EmojiPicker
                onPick={(e2) => { setIcon(e2); setEmojiOpen(null); saveMeta({ icon: e2 }); }}
                onRemove={() => { setIcon(''); setEmojiOpen(null); saveMeta({ icon: '' }); }}
                /* An uploaded icon is stored as a page ASSET through the same endpoint a cover
                   uses, so it inherits the page's own permissions and lifecycle. */
                onUpload={(file) => uploadPageCover(pid, file)}
                workspace={iconWorkspace}
                onClose={closeEmoji} />
            </Floating>
          )}
        </div>
        <input className="h1" readOnly={locked} style={{ border: 0, background: 'none', width: '100%', padding: 0, outline: 'none', fontFamily: 'inherit' }} value={title} placeholder="Untitled"
          onChange={(e) => { setTitle(e.target.value); saveMeta({ title: e.target.value }); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const el = blockEls.current.get(blocks[0]?.id); if (el) el.focus(); } }} />

        {/* ── VERSION HISTORY: the diff renders HERE, in the page itself, not in the side panel.
               The selected version's real content is rendered read-only with ADDED regions on a soft
               green wash and REMOVED regions on a soft red wash + struck (`.pgh-diff*`, pageHistory.css
               — which is loaded because <PageHistory> is mounted whenever `histDiff` is set). Closing
               the panel clears `histDiff`, this whole subtree unmounts and the page is normal again. ── */}
        {histDiff ? (
          <div className="pgh-inline">
            <div className="pgh-inline-bar">
              <span className="pgh-inline-t">{histDiff.label || 'Selected version'}</span>
              <span className="pgh-inline-sub" title={histDiff.exact || undefined}>
                {histDiff.author ? <span>{histDiff.author}</span> : null}
                {histDiff.author && histDiff.rel ? <span className="pgh-inline-dot">·</span> : null}
                {histDiff.rel ? <span>{histDiff.rel}</span> : null}
                {histDiff.isCurrent ? <><span className="pgh-inline-dot">·</span><span className="pgh-cur">current</span></> : null}
              </span>
              <span className="pgh-inline-sp" />
              {histDiff.comparable ? (
                <span className="pgh-counts">
                  {histDiff.added ? <span className="pgh-c pgh-c--add">+{histDiff.added}</span> : null}
                  {histDiff.removed ? <span className="pgh-c pgh-c--rem">−{histDiff.removed}</span> : null}
                  {!histDiff.added && !histDiff.removed ? <span className="pgh-inline-sub">No block changes</span> : null}
                </span>
              ) : (
                <span className="pgh-inline-sub">Earliest version — nothing earlier to compare against</span>
              )}
            </div>
            <div className="pgh-inline-doc">
              <ReadonlyBlocks blocks={histDiff.blocks} diffStatus={(b) => histDiff.statusById.get(b?.id) || 'same'} />
            </div>
          </div>
        ) : (
        <>
        <CollabCaretCtx.Provider value={collabCaretValue}>
        {/* `pg-blocks--sel` mutes the native text selection + caret while whole blocks are selected:
            the browser range is deliberately left alive (so a browser-menu Copy still fires on it),
            but it must not read as "you are editing this text". */}
        <div style={{ marginTop: 10, position: 'relative' }} ref={blocksRef}
          className={`pg-blocks${selIds.length ? ' pg-blocks--sel' : ''}`}
          onMouseDown={onBlocksMouseDown} onMouseUp={onBlocksMouseUp}>
          {collabOn ? <RemoteCursorsLayer cursors={remoteCursors} blockEls={blockEls} containerRef={blocksRef} layoutTick={blocks} /> : null}
          {/* The AI indicator is a BLANK ROW where the new content will land (see aiRowEl above) — it used
              to be one dot field stretched over the WHOLE document even though summarize inserts a
              single callout at the top and action items go under it. */}
          {aiRowAtTop ? aiRowEl : null}
          {/* The column gap + align-items live in CSS (`.pg-row--cols`), not inline here: the gap has
              to clear the gutter handle, and a hard-coded inline `gap` silently OVERRODE the
              stylesheet — so the two could disagree with no way to tell from either file. */}
          {rows.map((row) => (
            <div className={`pg-row row${row.cols.length > 1 ? ' pg-row--cols wrap' : ''}`} key={row.rid}>
              {row.cols.map((col) => (
                <div className="pg-col" data-colkey={col.key} style={row.cols.length > 1 ? { flex: 1, minWidth: 0 } : { width: '100%' }} key={col.key}>
                  {col.items.map(({ b, n }) => {
                    const dz = drop && drop.id === b.id ? drop.zone : null;
                    const isSrc = dragId === b.id;
                    // Live SIZE preview: a left/right drop normally ADDS a column to this row, so the dragged
                    // block ends up with 1/(nCols+1) of the ROW — i.e. nCols/(nCols+1) of THIS item's width,
                    // and the ghost visibly narrows as the row gains columns (50% beside a full-width block,
                    // 67% of a half-width one, …). EXCEPTION: applyDrop splices the source OUT before it
                    // re-inserts, so when the source is already a LONE column of THIS row the row loses a
                    // column and immediately regains one — the count is unchanged and the block keeps the
                    // target's current width (a pure within-row rearrange). top/bottom never changes width.
                    const srcColGone = dragging
                      && row.cols.some((c) => c.items.length === 1 && c.items[0].b.id === dragId);
                    const nAfter = row.cols.length + (srcColGone ? 0 : 1);
                    const ghostW = dz === 'left' || dz === 'right'
                      ? `${(100 * row.cols.length) / nAfter}%` : undefined;
                    return (
                      <div className={`pg-colitem${dz ? ' pg-colitem--target' : ''}${selSet.has(b.id) ? ' pg-colitem--sel' : ''}`} data-bid={b.id} key={b.id}>
                        {/* the AI placeholder sits on the line ABOVE this block — inside the col item so
                            the map keeps ONE keyed root; it carries no data-bid, so drag/drop ignores it */}
                        {aiRowBefore === b.id ? aiRowEl : null}
                        {dragging && !isSrc ? <span className="pg-dropzone" aria-hidden="true" /> : null}
                        {dz ? <span className={`pg-dropghost pg-dropghost--${dz}`} aria-hidden="true" style={ghostW ? { width: ghostW } : undefined} /> : null}
                        {dz ? <span className={`pg-dropline pg-dropline--${dz}`} aria-hidden="true" /> : null}
                        <BlockRow block={b} n={n} drag={dragApi} dragging={isSrc}
                          onMoveStart={(e) => startColMove(e, b)} dragMovedRef={dragMovedRef}
                          onChange={onChange} onEnter={onEnter} onMerge={onMerge} onArrow={onArrow}
                          onSlash={setSlash} onIndent={onIndent} onMd={onMd} onSelToolbar={onSelToolbar} onMention={setMention} members={members}
                          onAction={onAction} onCopy={copyOneBlock} onExport={exportOneBlock} onToggleCollapse={onToggleCollapse} registerEl={registerEl}
                          headings={headings} onJump={onJump} onAi={onAi} onAiGen={openAiGen} aiBusy={aiBusy && aiBusy.id === b.id ? (aiBusy.action || 'improve') : null} locked={locked} onOpenPage={onOpenCrumb} onNavigate={onNavigate} pid={pid} />
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
          {aiRowAtEnd ? aiRowEl : null}
        </div>
        </CollabCaretCtx.Provider>
        {!locked ? (
          <div className="doc__row row gap2 faint" style={{ marginTop: 10, fontSize: 'var(--t-sm)', cursor: 'text' }} onClick={addAtEnd}>
            <span style={{ opacity: 0.6, display: 'flex' }}><Icon name="plus" size={14} /></span>
            Type / for blocks, or just write…
          </div>
        ) : null}
        </>
        )}
      </div>
      {slash && <SlashMenu state={slash} onPick={onSlashPick} onClose={() => setSlash(null)} />}
      {aiGen && <AiGenPrompt state={aiGen} onSubmit={runAiGen} onClose={() => setAiGen(null)} />}
      {mention && <MentionMenu state={mention} onPick={onMentionPick} onClose={() => setMention(null)} />}
      <SelToolbar tb={tb} block={tb ? blocks.find((b) => b.id === tb.id) : null}
        onMark={onMark} onTurn={onTurnSel} onColor={onColorSel} onAlign={onAlignSel}
        onLink={onLinkSel} onComment={onCommentSel}
        onAi={(action) => { const id = tb && tb.id; setTb(null); if (!id) return; if (action === 'generate') openAiGen(id); else onAi(id, action); }} />
      {showComments ? <PageComments pid={pid} anchor={commentAnchor} refreshKey={commentsTick} getBlockRect={getBlockRect} getAnchorRect={getAnchorRect} onHighlightAnchor={highlightAnchor} onClose={() => { setShowComments(false); setCommentAnchor(null); }} onCount={setCommentCount} onOpenPage={onOpenCrumb} /> : null}
      {showHistory ? <PageHistory pid={pid} currentBlocks={blocks} onDiff={setHistDiff} onClose={() => { setShowHistory(false); setHistDiff(null); }} onRestore={onRestoreVersion} /> : null}
    </div>
  );
}
