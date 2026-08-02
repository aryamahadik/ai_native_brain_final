import { avatarSvgString, avatarImageUrl } from '@/lib/avatars';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ── INLINE RICH RENDERING (Notion-style) ──────────────────────────────────────────────────────────
// The block's `text` stays a FLAT string with literal markdown markers (**bold**, *italic*, `code`,
// ~~strike~~, [label](url)) + literal "@Name" mentions — this is the source of truth the whole editor,
// autosave and (optional) collab layer operate on. We render it RICH: the marker characters become
// zero-width hidden `<span class="pg-mk">` and the content is wrapped in styled tags, while mentions
// render as chips. CRUCIAL INVARIANT: the produced DOM's textContent is CHARACTER-FOR-CHARACTER equal
// to the raw string (hidden markers still count, chips render their literal "@Name"). So every caret /
// selection / offset helper (which counts visible text = raw text) keeps working with ZERO changes —
// the markers are merely invisible, not removed. Typing the closing marker of a pair "snaps" it to
// styled because the editor re-renders on input; an incomplete pair renders literally until closed.

// The mention chip's avatar is THE canonical app avatar (`lib/avatars`) — the same SVG the <Avatar>
// component paints in the master panel / team / settings. Two rules make it agree with them:
//   • SEED — `email || name || id`, byte-for-byte what <UserAvatar> uses. A member with no stored
//     `avatar` id gets a SEED-DERIVED one, so seeding a mention on the opaque member UUID (the old
//     behaviour) resolved a DIFFERENT character than every other surface — and 25 of the 100 catalog
//     ids are the "genmoji" tier (funEmoji / bigSmile), so a mismatched seed showed an EMOJI FACE
//     where the rest of the app showed that person's real illustrated avatar. Seed parity fixes it.
//   • Painted as a background-image, never inline <svg>: a DiceBear SVG carries <metadata> TEXT, and
//     inlining it would add that text to the chip's textContent — breaking the character-for-character
//     invariant every caret/offset helper below depends on.
const avatarSeed = (m) => m.email || m.name || m.id;

// One URL per resolved avatar. `renderInto` runs on EVERY keystroke in the editor and a generated
// avatar SVG is 5–18 KB, so re-encoding per chip per keypress is real cost; the value is immutable
// per key. An UPLOADED PHOTO (`ph:<hex>`) resolves to its served URL instead of a generated SVG —
// exactly what <Avatar> paints — so a teammate who uploaded a picture is mentioned with that picture.
const _uriCache = new Map();
function avatarUri(m) {
  const key = `${m.avatar || ''}|${avatarSeed(m)}`;
  let uri = _uriCache.get(key);
  if (uri === undefined) {
    try {
      // an uploaded photo OR the AI's mark is a real image URL; everything else is a generated SVG
      uri = avatarImageUrl(m.avatar, avatarSeed(m))
        || `data:image/svg+xml;utf8,${encodeURIComponent(avatarSvgString(m.avatar, avatarSeed(m)))}`;
    } catch { uri = ''; }   // never let an avatar failure take the whole block's rendering down
    _uriCache.set(key, uri);
  }
  return uri;
}

// Render a mention chip. Its DOM textContent MUST equal the raw "@Name" (avatar span carries no text).
function chipHtml(m) {
  // `encodeURIComponent` does NOT escape a quote, so escape both before the URL goes inside a CSS
  // url('…') that itself lives in an HTML style="…" attribute — one apostrophe in a future avatar
  // style would otherwise terminate the CSS string and silently blank every chip.
  const uri = avatarUri(m).replace(/'/g, '%27').replace(/"/g, '%22');
  // The always-light backing + hairline ring mirror <Avatar>'s own box, so the character never floats
  // on the near-black dark-theme canvas and the chip reads identically to every other avatar surface.
  const bg = uri ? `background-image:url('${uri}');` : '';
  const av = `<span class="pg-mc-av" style="${bg}background-color:#fff;box-shadow:inset 0 0 0 1px rgba(0,0,0,.06)"></span>`;
  return `<span class="pg-mc" contenteditable="false" data-uid="${esc(m.id)}" title="${esc(m.email || m.name)}">${av}<span class="pg-mc-nm">@${esc(m.name)}</span></span>`;
}

// A hidden marker span — present in textContent (so offsets stay 1:1 with raw) but visually zero-width.
const mk = (s) => `<span class="pg-mk" data-mk="1">${esc(s)}</span>`;

// Plain text → @mention chips only. Every raw char appears exactly once in the output's textContent.
function mentionsInner(text, sorted) {
  const t = text || '';
  if (!sorted || !sorted.length) return esc(t);
  let html = ''; let i = 0;
  while (i < t.length) {
    if (t[i] === '@' && (i === 0 || /\s/.test(t[i - 1]))) {
      const rest = t.slice(i + 1);
      const m = sorted.find((mm) => rest.startsWith(mm.name) && (() => { const a = rest[mm.name.length]; return a === undefined || /[\s.,!?;:)]/.test(a); })());
      if (m) { html += chipHtml(m); i += 1 + m.name.length; continue; }
    }
    html += esc(t[i]); i += 1;
  }
  return html;
}

// Complete, well-formed inline-mark pairs only (priority: bold › strike › code › italic › link). An
// incomplete pair (e.g. "**bol") matches nothing and stays literal text until closed — so it never
// hides a marker the user is still typing. Content excludes its own delimiter + newlines.
const MARK_RE = /(\*\*([^\n*]+?)\*\*)|(~~([^\n~]+?)~~)|(`([^\n`]+?)`)|(\*([^\n*]+?)\*)|(\[([^\]\n]+?)\]\(([^)\s\n]+?)\))/g;

function marksHtml(text, sorted) {
  const t = text || '';
  let out = ''; let last = 0; MARK_RE.lastIndex = 0; let m;
  while ((m = MARK_RE.exec(t))) {
    if (m.index > last) out += mentionsInner(t.slice(last, m.index), sorted);
    if (m[1] != null) out += mk('**') + `<strong>${mentionsInner(m[2], sorted)}</strong>` + mk('**');
    else if (m[3] != null) out += mk('~~') + `<s>${mentionsInner(m[4], sorted)}</s>` + mk('~~');
    else if (m[5] != null) out += mk('`') + `<code>${mentionsInner(m[6], sorted)}</code>` + mk('`');
    else if (m[7] != null) out += mk('*') + `<em>${mentionsInner(m[8], sorted)}</em>` + mk('*');
    else if (m[9] != null) out += mk('[') + `<a class="pg-lnk" href="${esc(m[11])}" target="_blank" rel="noreferrer">${mentionsInner(m[10], sorted)}</a>` + mk(']') + mk('(') + mk(m[11]) + mk(')');
    last = m.index + m[0].length;
  }
  if (last < t.length) out += mentionsInner(t.slice(last), sorted);
  return out;
}

// Kept for back-compat (callers that only want mention chips). Now delegates to the rich renderer so
// marks + mentions render everywhere the same way.
export function mentionsHtml(text, members) {
  const sorted = (members && members.length) ? [...members].filter((m) => m && m.name).sort((a, b) => b.name.length - a.name.length) : [];
  return marksHtml(text, sorted);
}

export function renderInto(el, text, members, plain = false) {
  if (!el) return;
  // `plain` blocks (a code block) render their raw characters verbatim — no mark styling, no @mention
  // chips — so backticks/asterisks/`[..](..)` show literally as code should. textContent stays == raw.
  if (plain) { if (el.textContent !== (text || '')) el.textContent = text || ''; return; }
  const sorted = (members && members.length) ? [...members].filter((m) => m && m.name).sort((a, b) => b.name.length - a.name.length) : [];
  const html = marksHtml(text, sorted);
  const bare = esc(text || '');
  // fast path: nothing to style/chip → set textContent (cheaper, and avoids innerHTML churn that would
  // reset a stable caret during plain typing). Only writes when it actually differs.
  if (html === bare) { if (el.textContent !== (text || '')) el.textContent = text || ''; return; }
  el.innerHTML = html;
}

// caret offset (chars) of the collapsed selection within el — counts visible text (chips count as "@Name",
// hidden markers count too, so this remains an offset into the RAW string).
export function caretOffset(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.focusNode)) return (el.textContent || '').length;
  const r = sel.getRangeAt(0).cloneRange(); r.selectNodeContents(el); r.setEnd(sel.focusNode, sel.focusOffset);
  return r.toString().length;
}

export function setCaret(el, offset) {
  el.focus();
  const sel = window.getSelection(); const range = document.createRange();
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null); let acc = 0; let tn;
  while ((tn = tw.nextNode())) {
    const len = tn.nodeValue.length;
    if (acc + len >= offset) { range.setStart(tn, Math.max(0, Math.min(len, offset - acc))); range.collapse(true); sel.removeAllRanges(); sel.addRange(range); return; }
    acc += len;
  }
  range.selectNodeContents(el); range.collapse(false); sel.removeAllRanges(); sel.addRange(range);
}
