/* mentionRender — shared mention-chip rendering + caret helpers, used by both the page block editor
   and the database/table cells so a "@Member Name" token renders as an atomic avatar chip everywhere.
   The chip's VISIBLE text stays exactly "@Name" (avatar is a CSS background-image, no text node), so
   caret offsets + textContent remain 1:1 with the stored plain text. */
import { avatarSvgString } from '@/lib/avatars';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function mentionsHtml(text, members) {
  const t = text || '';
  if (!members || !members.length) return esc(t);
  const sorted = [...members].filter((m) => m && m.name).sort((a, b) => b.name.length - a.name.length);
  let html = ''; let i = 0;
  while (i < t.length) {
    if (t[i] === '@' && (i === 0 || /\s/.test(t[i - 1]))) {
      const rest = t.slice(i + 1);
      const m = sorted.find((mm) => rest.startsWith(mm.name) && (() => { const a = rest[mm.name.length]; return a === undefined || /[\s.,!?;:)]/.test(a); })());
      if (m) {
        const uri = `data:image/svg+xml;utf8,${encodeURIComponent(avatarSvgString(m.avatar, m.email || m.id))}`;
        const av = `<span class="pg-mc-av" style="background-image:url('${uri}')"></span>`;
        html += `<span class="pg-mc" contenteditable="false" data-uid="${esc(m.id)}" title="${esc(m.email || m.name)}">${av}<span class="pg-mc-nm">@${esc(m.name)}</span></span>`;
        i += 1 + m.name.length;
        continue;
      }
    }
    html += esc(t[i]); i += 1;
  }
  return html;
}

export function renderInto(el, text, members) {
  if (!el) return;
  const html = mentionsHtml(text, members);
  if (html.indexOf('pg-mc') === -1) { el.textContent = text || ''; } else { el.innerHTML = html; }
}

// caret offset (chars) of the collapsed selection within el — counts visible text (chips count as "@Name")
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
