'use client';

import { memo, useMemo, useState, cloneElement } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import './ChatMarkdown.css';
import { safeHref } from '@/lib/safeHref';

// Markdown renderer for chat answers — PLAIN and standard, like Claude / ChatGPT: full GFM
// (headings, bullets, numbered lists, tables, task lists, strikethrough, autolinks) + soft line
// breaks preserved (so a lookup's single-newline lines don't collapse into a wall of text), themed
// inline code, and code blocks with a language label + copy + syntax highlighting (deferred while
// streaming so long code stays smooth). The model decides its own structure; this file does NOT
// re-shape the model's prose into custom "blocks".
//
// DELIBERATELY REMOVED (2026-07-19): the "data-aware record row" — it pattern-matched ANY
// `word/word` line and rewrote it into a colored integration-badge block, so ordinary prose like
// "count/breakdown" was hijacked into a fake record card. Chat output must render as the model
// wrote it. Only genuine markdown hygiene (a blank line before a heading/divider) remains below.

function normalize(md) {
  if (!md) return '';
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
    out.push(ln);
    // and a blank line AFTER a heading so the next block doesn't get absorbed into it
    if (isHeading) {
      const nxt = i + 1 < lines.length ? lines[i + 1] : '';
      if (nxt.trim() !== '' && !/^\s*```/.test(nxt)) out.push('');
    }
  }
  return out.join('\n');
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
      if (cls.includes('icode') || cls.includes('cw-code')) { out.push(child); return; }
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
    li({ children, node, ...rest }) {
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
