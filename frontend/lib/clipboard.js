'use client';

/*
  clipboard — write SEVERAL flavors to the system clipboard in one go.

  Why this exists at all: every other copy site in the app calls `navigator.clipboard.writeText`,
  which can carry exactly ONE flavor. Copying a page BLOCK has to carry three things at once —
  readable markdown for a plain-text target, real HTML for Word/Gmail/Docs, and a lossless payload
  so pasting back into a page rebuilds the block rather than its text — so it needs the multi-flavor
  `write()`. Nothing in the repo used it before this.

  TWO PATHS, deliberately, because the modern one is not always available:

   • `navigator.clipboard.write(ClipboardItem)` — preferred. Requires a SECURE CONTEXT, so the whole
     `navigator.clipboard` object is simply `undefined` when the dev server is reached over
     `http://192.168.x.x:3000` (LAN testing) — components/livechat/MessageItem.js documents the same
     trap. It also requires transient user activation, which is why the CALLER must build both
     strings synchronously inside its key/click handler and must not await anything first.

   • `execCommand('copy')` + a one-shot copy listener that fills both flavors. Works on any origin,
     in any browser. It needs a non-empty DOM selection to fire, so it stages one on a hidden node
     and puts the user's own selection back afterwards.

  The one-shot listener is bound on **window, capture phase**. That is load-bearing: the capture path
  is window → document → … , so it runs before any document-level `copy` handler (the Pages editor
  installs one) and `stopPropagation()` keeps this synthetic event from reaching it. Without that,
  a menu-driven copy would re-enter the editor's own copy handler.
*/

// Can the modern multi-flavor path even be attempted? (Secure context + browser support.)
export function canWriteRichClipboard() {
  return typeof navigator !== 'undefined'
    && !!navigator.clipboard && typeof navigator.clipboard.write === 'function'
    && typeof window !== 'undefined' && typeof window.ClipboardItem === 'function';
}

function legacyCopy(html, text) {
  if (typeof document === 'undefined') return false;
  const sel = window.getSelection();
  const saved = [];
  if (sel) for (let i = 0; i < sel.rangeCount; i += 1) saved.push(sel.getRangeAt(i).cloneRange());
  let ok = false;
  let host = null;
  const onCopy = (e) => {
    e.stopPropagation();   // window+capture → this synthetic event never reaches document listeners
    e.preventDefault();
    try {
      e.clipboardData.setData('text/html', html);
      e.clipboardData.setData('text/plain', text);
      ok = true;
    } catch { ok = false; }
  };
  try {
    host = document.createElement('div');
    host.setAttribute('contenteditable', 'true');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;white-space:pre;';
    host.textContent = text || ' ';                 // execCommand('copy') needs SOMETHING selected
    document.body.appendChild(host);
    const r = document.createRange(); r.selectNodeContents(host);
    if (sel) { sel.removeAllRanges(); sel.addRange(r); }
    window.addEventListener('copy', onCopy, true);
    document.execCommand('copy');
  } catch { ok = false; } finally {
    window.removeEventListener('copy', onCopy, true);
    if (host) { try { host.remove(); } catch { /* ignore */ } }
    // put the caller's own selection back — a copy must never move the caret
    if (sel) {
      try { sel.removeAllRanges(); for (const r of saved) sel.addRange(r); } catch { /* ignore */ }
    }
  }
  return ok;
}

/* Write `html` (text/html) and `text` (text/plain) as ONE clipboard entry.
   Returns true when the clipboard actually took it — callers use that to decide whether to toast a
   success or an error, rather than claiming a copy that never happened. Never throws. */
export async function writeClipboardRich(html, text) {
  const h = String(html == null ? '' : html);
  const t = String(text == null ? '' : text);
  if (typeof document === 'undefined') return false;
  if (canWriteRichClipboard()) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([h], { type: 'text/html' }),
        'text/plain': new Blob([t], { type: 'text/plain' }),
      })]);
      return true;
    } catch { /* denied / unsupported flavor / lost activation → fall through */ }
  }
  return legacyCopy(h, t);
}

export default { writeClipboardRich, canWriteRichClipboard };
