'use client';

import { memo, useMemo, useState, cloneElement } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import './ChatMarkdown.css';
import { safeHref } from '@/lib/safeHref';

// Premium markdown renderer for chat answers: full GFM (tables, lists, task lists,
// strikethrough, autolinks) + soft line breaks preserved (so a data lookup's single-newline
// lines don't collapse into a wall of text), themed inline code, code blocks with a language
// label + copy + syntax highlighting, and a DATA-AWARE record row: a line that names an
// integration record ("[jira/issues] … (10423) · 2026-04-25", "mixpanel/events – Checkout
// Failed – id – date") renders as a clean row with a colored integration badge, the title, and
// a muted id · date. Highlighting is deferred while streaming so long code stays smooth.

// ── record-row parsing ───────────────────────────────────────────────────────
const REC_HEAD = /^\[?\s*([a-z][a-z0-9_]*)\s*\/\s*([a-z][a-z0-9_]+)\s*\]?\s*[–—\-:|]*\s*(.*)$/i;
const DATE_RX = /(\d{4}[‑–\-]\d{2}[‑–\-]\d{2})\s*$/;
const TRAIL_SEP = /[–—\-·•|,(]+\s*$/;

function flattenText(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join('');
  if (node.props && node.props.children != null) return flattenText(node.props.children);
  return '';
}

function parseRecord(raw) {
  const m = (raw || '').trim().match(REC_HEAD);
  if (!m) return null;
  const integration = m[1].toLowerCase();
  const stream = m[2].toLowerCase();
  let rest = (m[3] || '').trim();
  let date = null;
  const dm = rest.match(DATE_RX);
  if (dm) { date = dm[1].replace(/[‑–]/g, '-'); rest = rest.slice(0, dm.index).trim(); }
  rest = rest.replace(TRAIL_SEP, '').trim();
  // trailing id — explicit "(10423)" / "– ID 10423" / a trailing id-like token (must hold a digit
  // so we never amputate a real title word like "promo")
  let id = null;
  let im = rest.match(/\(([^)]{2,})\)\s*$/);
  if (im) { id = im[1]; rest = rest.slice(0, im.index).trim(); }
  else {
    im = rest.match(/[–—\-]\s*(?:ID\s+)?([A-Za-z0-9]{4,})\s*$/i);
    if (im && /\d/.test(im[1])) { id = im[1]; rest = rest.slice(0, im.index).trim(); }
    else {                                   // a trailing hash / uuid / long numeric id token
      im = rest.match(/\s([A-Za-z0-9][A-Za-z0-9-]{7,})\s*$/);
      const tok = im && im[1];
      if (tok && ((tok.match(/\d/g) || []).length >= 3 || tok.includes('-'))) {
        id = tok; rest = rest.slice(0, im.index).trim().replace(TRAIL_SEP, '').trim();
      }
    }
  }
  rest = rest.replace(TRAIL_SEP, '').trim().replace(/^["“]\s*|\s*["”]$/g, '').trim();
  if (id && id.length > 14) id = id.slice(0, 10) + '…';      // truncate long uuids/hashes
  return { integration, stream, title: rest, id, date };
}

function intHue(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

// Make bare record lines into list items so list AND plain-line listings render uniformly as
// rows (without disturbing code fences, tables, headings, or existing lists).
function normalize(md) {
  if (!md) return '';
  const hasSlash = md.includes('/');
  const lines = md.split('\n');
  const out = [];
  let inFence = false;
  const lastNonEmpty = () => { for (let k = out.length - 1; k >= 0; k--) { if (out[k] !== undefined) return out[k]; } return ''; };
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (/^\s*```/.test(ln)) { inFence = !inFence; out.push(ln); continue; }
    if (inFence) { out.push(ln); continue; }          // never touch the inside of a code block
    const t = ln.trim();
    const isHeading = /^#{1,6}\s/.test(t);
    const isHr = /^(-{3,}|\*{3,}|_{3,})$/.test(t);     // a standalone divider line (not a table row)
    // BLOCK HYGIENE — the #1 cause of "messed up / run-together" output: a heading or divider with no
    // blank line before it. Without it, `text\n---` becomes a SETEXT heading (the text turns into a
    // header, the divider vanishes) and `text\n## H` can run on. Force a blank line before both.
    if ((isHeading || isHr) && out.length && (lastNonEmpty() || '').trim() !== '') out.push('');
    // record-row → list item (only when a path-like '/' exists, e.g. a data-lookup listing)
    if (hasSlash && t && !/^[-*+>#|]/.test(t) && !t.includes('|') && REC_HEAD.test(t) && parseRecord(t)) {
      out.push(ln.replace(/^(\s*)/, '$1- '));
    } else {
      out.push(ln);
    }
    // and a blank line AFTER a heading so the next block doesn't get absorbed into it
    if (isHeading) {
      const nxt = i + 1 < lines.length ? lines[i + 1] : '';
      if (nxt.trim() !== '' && !/^\s*```/.test(nxt)) out.push('');
    }
  }
  return out.join('\n');
}

function RecordRow({ rec }) {
  return (
    <span className="cw-rec">
      <span className="cw-rec-badge" style={{ '--ih': intHue(rec.integration) }}>
        {rec.integration}<span className="cw-rec-stream">/{rec.stream}</span>
      </span>
      <span className="cw-rec-main">
        <span className="cw-rec-title">{rec.title || ''}</span>
        {(rec.id || rec.date) && (
          <span className="cw-rec-meta">
            {rec.id ? <code className="cw-rec-id">{rec.id}</code> : null}
            {rec.date ? <span className="cw-rec-date">{rec.date}</span> : null}
          </span>
        )}
      </span>
    </span>
  );
}

function CopyButton({ value }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch { /* clipboard blocked — ignore */ }
  };
  return (
    <button type="button" className="cw-code-copy" onClick={copy} aria-label="Copy code">
      {copied ? (
        <>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m20 6-11 11-5-5" /></svg>
          Copied
        </>
      ) : (
        <>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
          Copy
        </>
      )}
    </button>
  );
}

function CodeBlock({ language, value, theme, highlight }) {
  const lang = (language || '').toLowerCase();
  return (
    <div className="cw-code">
      <div className="cw-code-head">
        <span className="cw-code-lang">{lang || 'text'}</span>
        <CopyButton value={value} />
      </div>
      {highlight ? (
        <SyntaxHighlighter
          language={lang || 'text'}
          style={theme === 'light' ? oneLight : oneDark}
          PreTag="div"
          customStyle={{ margin: 0, padding: '14px 16px', background: 'transparent', fontSize: '12.5px', lineHeight: 1.65, overflowX: 'auto' }}
          codeTagProps={{ style: { fontFamily: 'var(--font-mono)', fontSize: '12.5px' } }}
        >
          {value}
        </SyntaxHighlighter>
      ) : (
        <pre className="cw-code-plain"><code>{value}</code></pre>
      )}
    </div>
  );
}

// ── LEAN inline citations (Grok-style) ───────────────────────────────────────
// The model emits bracketed [n] markers mapping to the ordered read-source set. Instead of showing
// raw "[1][2][3]" clutter, we render each [n] (and any consecutive run) as ONE subtle source chip:
// a favicon + the site name (e.g. "Thurrott", "9to5Mac"), linking to the page. A run collapses to the
// first source + "+N". Falls back to the raw [n] text if no citation map is available (old messages).
function siteName(c) {
  let d = (c.domain || '').replace(/^www\./, '');
  if (!d && c.url) { try { d = new URL(c.url).hostname.replace(/^www\./, ''); } catch { /* keep */ } }
  const sld = (d.split('.')[0] || d || 'source').trim();
  return sld ? sld.charAt(0).toUpperCase() + sld.slice(1) : 'Source';
}

function CitationChip({ nums, cites }) {
  const items = nums.map((n) => cites.find((c) => c.n === n)).filter(Boolean);
  if (!items.length) return <>{nums.map((n) => `[${n}]`).join('')}</>;   // no map → keep raw markers
  const primary = items[0];
  const extra = items.length - 1;
  return (
    <a className="cw-cite" href={safeHref(primary.url)} target="_blank" rel="noopener noreferrer"
       title={primary.title || primary.url}>
      {primary.favicon
        ? <img className="cw-cite-fav" src={primary.favicon} alt="" loading="lazy"
               onError={(e) => { e.currentTarget.style.display = 'none'; }} />
        : <span className="cw-cite-dot" />}
      <span className="cw-cite-name">{siteName(primary)}</span>
      {extra > 0 ? <span className="cw-cite-more">+{extra}</span> : null}
    </a>
  );
}

// split a text string on runs of [n] markers → [text, <CitationChip/>, text, …]
const CITE_RUN = /\[\d{1,3}\](?:\s*\[\d{1,3}\])*/g;
function splitCites(str, cites, kb) {
  CITE_RUN.lastIndex = 0;
  const out = [];
  let last = 0, m, k = 0;
  while ((m = CITE_RUN.exec(str)) !== null) {
    if (m.index > last) out.push(str.slice(last, m.index));
    const nums = (m[0].match(/\d{1,3}/g) || []).map(Number);
    out.push(<CitationChip key={`${kb}-c${k++}`} nums={nums} cites={cites} />);
    last = m.index + m[0].length;
  }
  if (last < str.length) out.push(str.slice(last));
  return out.length ? out : [str];
}

// recursively walk rendered children: split string nodes on [n], recurse into inline elements
// (strong/em/a) — but never touch code (inline or block).
function injectCitations(children, cites, kb = 'ic') {
  if (!cites || !cites.length) return children;
  const arr = Array.isArray(children) ? children : [children];
  const out = [];
  arr.forEach((child, i) => {
    if (typeof child === 'string') {
      out.push(...splitCites(child, cites, `${kb}-${i}`));
    } else if (child && child.props && child.props.children != null) {
      const cls = String(child.props.className || '');
      if (cls.includes('icode') || cls.includes('cw-code') || cls.includes('cw-rec')) { out.push(child); return; }
      out.push(cloneElement(child, { key: child.key ?? `${kb}-e${i}` },
                            injectCitations(child.props.children, cites, `${kb}-${i}`)));
    } else {
      out.push(child);
    }
  });
  return out;
}

function buildComponents(theme, highlight, cites) {
  const ci = (children, kb) => injectCitations(children, cites, kb);
  return {
    p({ children, ...rest }) {
      return <p {...rest}>{ci(children, 'p')}</p>;
    },
    td({ children, ...rest }) {
      return <td {...rest}>{ci(children, 'td')}</td>;
    },
    pre({ children }) {
      const codeEl = Array.isArray(children) ? children[0] : children;
      const cls = codeEl?.props?.className || '';
      const match = /language-(\w+)/.exec(cls);
      const value = String(codeEl?.props?.children ?? '').replace(/\n$/, '');
      return <CodeBlock language={match ? match[1] : ''} value={value} theme={theme} highlight={highlight} />;
    },
    code({ children, ...rest }) {
      return <code className="cw-icode" {...rest}>{children}</code>;
    },
    a({ children, ...rest }) {
      return <a {...rest} target="_blank" rel="noopener noreferrer" className="cw-md-link">{children}</a>;
    },
    table({ children, ...rest }) {
      return <div className="cw-md-tablewrap"><table {...rest}>{children}</table></div>;
    },
    // a list item that is a "<integration>/<stream> … (id) · date" record → render as a premium row
    li({ children, node, ...rest }) {
      const rec = parseRecord(flattenText(children));
      if (rec) return <li className="cw-li-rec" {...rest}><RecordRow rec={rec} /></li>;
      return <li {...rest}>{ci(children, 'li')}</li>;
    },
  };
}

// Render-time safety net: strip any leaked tool-call markup a model emitted as TEXT (MiniMax's
// `]<]minimax[>[` separators + `<tool_call>…</tool_call>` blocks). These are NEVER legitimate prose, so
// removing them is safe; it mirrors the backend's _strip_tool_markup for the rare fragment that slips
// through live streaming before the loop's mid-stream detector catches it.
function stripLeak(t) {
  if (!t || (!t.includes(']<]') && !/<tool_call>/i.test(t) && !t.includes('【'))) return t || '';
  return t
    .replace(/\]<\]\w+\[>\[/g, '')                      // ]<]minimax[>[ separator artifact
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')  // a complete leaked tool-call block
    .replace(/<tool_call>[\s\S]*$/i, '')                // an unclosed (still-streaming) leaked block
    // leaked NATIVE citation-annotation glyphs (Nemotron/browser-tool style 【web_search†L1-L4】) — the
    // model is told to cite as a plain [n]; any 【…】 marker is never legitimate prose, so strip it so it
    // never renders as ugly literal text (belt-and-suspenders on top of the [n] prompt contract).
    .replace(/【[^】]*†[^】]*】/g, '')   // 【…†…】 annotation form
    .replace(/【[^】]*】/g, '')                    // any other 【…】 form
    .trimEnd();
}

function ChatMarkdown({ text, theme, streaming, citations }) {
  const components = useMemo(() => buildComponents(theme, !streaming, citations), [theme, streaming, citations]);
  const md = useMemo(() => normalize(stripLeak(text || '')), [text]);
  return (
    <div className="cw-md">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} components={components}>
        {md}
      </ReactMarkdown>
    </div>
  );
}

export default memo(ChatMarkdown);
